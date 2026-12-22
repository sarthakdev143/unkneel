// Team voice chat (CONTRACT 4.2 `voice`, PROTOCOL 38): a full WebRTC mesh between the
// humans of one team, signalling through the game socket (`voice` frames), media direct
// peer-to-peer — the server never hears a byte of audio and there is no media server to
// run. Loaded lazily on the first enable of the Team voice setting (an `import()` in
// game/session.js), never at boot and never in the first-load bundle.
//
// Privacy rules, in code: the microphone opens only inside `enable()` (the settings
// toggle); there is no recording anywhere; while live, the HUD mic dot is driven by
// `micLive()` state events. Push-to-talk is the default transmission gate.

import { VOICE_PEER_CAP } from '../../../shared/constants.js';

export { VOICE_PEER_CAP };

const ICE_SERVERS = Object.freeze([{ urls: 'stun:stun.l.google.com:19302' }]);
/** RMS (0..1) of an AnalyserNode's time-domain bytes above which a peer counts as speaking. */
const SPEAKING_RMS = 0.02;
const SPEAKING_POLL_MS = 200;

/**
 * The mesh plan for a roster: same-team humans only, and only while the team fits the cap.
 * The lower player id offers, the higher waits — one offer per pair, no glare.
 * @param {Array<{id:number, team:number, isBot:boolean}>} players
 * @param {number} selfId
 * @returns {{peers:number[], initiate:number[], tooMany:boolean, teamHumans:number}}
 */
export function planVoicePeers(players, selfId, roomVoice = false) {
  const list = players || [];
  const me = list.find((p) => p.id === selfId);
  if (!me) return { peers: [], initiate: [], tooMany: false, teamHumans: 0 };
  const cap = roomVoice ? 12 : VOICE_PEER_CAP;
  const teamHumans = list.filter((p) => !p.isBot && (roomVoice || p.team === me.team)).length;
  if (teamHumans > cap) return { peers: [], initiate: [], tooMany: true, teamHumans };
  const peers = list.filter((p) => !p.isBot && (roomVoice || p.team === me.team) && p.id !== selfId).map((p) => p.id).sort((a, b) => a - b);
  return { peers, initiate: peers.filter((id) => selfId < id), tooMany: false, teamHumans };
}

/**
 * @param {number[]} prev @param {number[]} next
 * @returns {{connect:number[], disconnect:number[]}}
 */
export function diffVoicePeers(prev, next) {
  const was = new Set(prev || []);
  const is = new Set(next || []);
  return {
    connect: [...is].filter((id) => !was.has(id)),
    disconnect: [...was].filter((id) => !is.has(id)),
  };
}

/**
 * Whether the microphone track should be live right now.
 * @param {{enabled:boolean, openMic:boolean, pttHeld:boolean}} s @returns {boolean}
 */
export function micLiveOf({ enabled, openMic, pttHeld }) {
  return !!enabled && (!!openMic || !!pttHeld);
}

/** RMS level of one analyser's latest frame, 0..1 (silence is 128 in byte time-domain data). */
function analyserRms(analyser) {
  if (!analyser || typeof analyser.getByteTimeDomainData !== 'function') return 0;
  const buf = new Uint8Array(analyser.fftSize || 2048);
  analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / buf.length);
}

/**
 * One voice session. Every browser touchpoint is injectable (tests drive it with fakes);
 * defaults come from the real globals, read lazily so importing this in Node is harmless.
 * @param {object} [deps]
 * @param {(kind:string, to:number, data:any) => void} [deps.send] relay one signalling frame
 * @param {any} [deps.mediaDevices]
 * @param {any} [deps.PeerConnection]
 * @param {any} [deps.document]
 * @param {(stream:any) => any} [deps.createVoiceSink] game-graph voice output for a remote stream
 *   (analyser + setPosition + disconnect); absent/null = the audio-element fallback (CRITIQUE 14.15)
 * @param {(id:number) => {x:number,y:number,z:number}|null} [deps.getPeerPose] a peer's world pose for its sink
 * @param {() => any} [deps.createAudioContext] fallback analyser source; null/absent = no speaking poll
 * @param {(state:{enabled:boolean, micLive:boolean, tooMany:boolean, error:string|null}) => void} [deps.onState]
 * @param {(speaking:number[]) => void} [deps.onSpeaking]
 * @param {any} [deps.iceServers]
 * @param {any[]} [deps.turn] TURN relay entries appended to the public STUN server; absent/empty = STUN-only (the shipped default)
 * @param {(where:string, err:any) => void} [deps.onError] ICE, peer-setup and failed-connection reports, for logging; never thrown (10.12)
 */
export function createVoiceChat(deps = {}) {
  const rawSend = deps.send || (() => {});
  let roomVoice = false;
  let lastPlayers = [];
  const send = (kind, to, data) => rawSend(kind, to, roomVoice && data && typeof data === 'object' ? { ...data, scope: 'room' } : data);
  const mediaDevices = deps.mediaDevices || globalThis.navigator?.mediaDevices;
  const PeerConnection = deps.PeerConnection || globalThis.RTCPeerConnection;
  const doc = deps.document || globalThis.document;
  const makeAudioContext = deps.createAudioContext || (() => {
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    return Ctor ? new Ctor() : null;
  });
  const turn = Array.isArray(deps.turn) ? deps.turn : [];
  const iceServers = deps.iceServers || (turn.length ? [...ICE_SERVERS, ...turn] : ICE_SERVERS);
  const report = (where, err) => { try { deps.onError?.(where, err); } catch { /* a failing reporter never breaks voice */ } };
  const setTimer = deps.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval || ((id) => clearInterval(id));

  let enabled = false;
  let openMic = false;
  let pttHeld = false;
  // disable() during an in-flight enable(): the continuation must not open the mic on a
  // disposed session (CRITIQUE 24.3). Cleared at the start of each enable — it marks that
  // flight only, so a later deliberate toggle still opens the microphone.
  let disposed = false;
  // Session teardown (dispose()) is permanent, unlike the per-flight flag above: never
  // cleared, so no later enable() — however it is reached — can open the microphone.
  let dead = false;
  let stream = null;
  let track = null;
  let selfId = 0;
  let plan = { peers: [], initiate: [], tooMany: false, teamHumans: 0 };
  /** @type {Map<number, {pc:any, audio:any, analyser:any, sink:any, pendingIce:any[], failureReported:boolean}>} */
  const peers = new Map();
  let audioCtx = null;
  let pollTimer = null;
  let lastSpeaking = '';

  function state(error = null) {
    deps.onState?.({ enabled, micLive: micLiveOf({ enabled, openMic, pttHeld }), tooMany: plan.tooMany, error });
  }
  function applyMic() {
    if (track) track.enabled = micLiveOf({ enabled, openMic, pttHeld });
  }

  /** Start the speaking poll once there is an analyser source to poll (a sink or the fallback context). */
  function ensurePoll() {
    if (!pollTimer && (audioCtx || typeof deps.createVoiceSink === 'function')) {
      pollTimer = setTimer(() => pollSpeaking(), SPEAKING_POLL_MS);
      pollTimer?.unref?.();
    }
  }

  /** Place a peer's voice sink at its world pose, when the caller can say where it stands. */
  function placePeer(id, entry) {
    if (!entry.sink?.setPosition || typeof deps.getPeerPose !== 'function') return;
    try {
      const pose = deps.getPeerPose(id);
      if (pose) entry.sink.setPosition(pose.x, pose.y, pose.z);
    } catch (err) {
      report('sink.pose', err);
    }
  }

  function attachAudio(id, entry, remoteStream) {
    if (!remoteStream) return;
    // Game-graph output first (CRITIQUE 14.15): the sink carries the audible path into the game
    // master chain and tap-analyses the same source, so mute/volume govern voice like any sound
    // and the peer stands where they stand. The element below is only the unavailable-graph fallback.
    if (!entry.sink && typeof deps.createVoiceSink === 'function') {
      try {
        entry.sink = deps.createVoiceSink(remoteStream) || null;
      } catch (err) {
        report('sink.attach', err);
        entry.sink = null;
      }
    }
    if (entry.sink) {
      entry.analyser = entry.sink.analyser || entry.analyser;
      placePeer(id, entry);
      ensurePoll();
      return;
    }
    if (!entry.audio && doc?.createElement) {
      const el = doc.createElement('audio');
      el.autoplay = true;
      entry.audio = el;
    }
    if (entry.audio) {
      entry.audio.srcObject = remoteStream;
      try {
        const played = entry.audio.play?.();
        played?.catch?.(() => {}); // autoplay policies: the enable click is the gesture; a refusal just waits
      } catch { /* heard on the next track event */ }
    }
    if (!audioCtx) {
      try { audioCtx = makeAudioContext(); } catch { audioCtx = null; }
      ensurePoll();
    }
    if (!entry.analyser && audioCtx?.createMediaStreamSource && audioCtx?.createAnalyser) {
      try {
        entry.analyser = audioCtx.createAnalyser();
        audioCtx.createMediaStreamSource(remoteStream).connect(entry.analyser);
      } catch { entry.analyser = null; }
    }
  }

  /** Open one peer connection (and its mic track) to `id`, offering if we are the lower id. */
  async function connect(id) {
    if (!enabled || peers.has(id) || !PeerConnection || !stream) return;
    const pc = new PeerConnection({ iceServers });
    const entry = { pc, audio: null, analyser: null, sink: null, pendingIce: [], failureReported: false };
    peers.set(id, entry);
    for (const t of stream.getTracks()) pc.addTrack(t, stream);
    pc.ontrack = (e) => attachAudio(id, entry, e.streams?.[0]);
    pc.onicecandidate = (e) => { if (e.candidate) send('ice', id, e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); };
    pc.onicecandidateerror = (e) => report('ice.candidate', e);
    // A dead pair (NAT blocked STUN, no TURN) says so once; transient states and normal closes do not.
    const onFail = (where, state) => {
      if (state !== 'failed' || entry.failureReported) return;
      entry.failureReported = true;
      report(where, new Error(`voice peer ${id}: ${state}`));
    };
    pc.oniceconnectionstatechange = () => onFail('ice.state', pc.iceConnectionState);
    pc.onconnectionstatechange = () => onFail('connection.state', pc.connectionState);
    try {
      if (selfId && selfId < id) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send('offer', id, pc.localDescription || offer);
      }
    } catch (err) {
      report('connect', err);
    }
  }

  function dropPeer(id, tell) {
    const entry = peers.get(id);
    if (!entry) return;
    peers.delete(id);
    if (tell) send('leave', id, null);
    try { entry.sink?.disconnect?.(); } catch { /* gone anyway */ }
    try { entry.audio?.remove?.(); } catch { /* gone anyway */ }
    try { entry.pc.close(); } catch { /* already closed */ }
  }

  /** Who is speaking right now (analyser RMS over the bar), ascending ids. */
  function pollSpeaking() {
    const speaking = [];
    for (const [id, entry] of peers) {
      placePeer(id, entry);
      if (analyserRms(entry.analyser) > SPEAKING_RMS) speaking.push(id);
    }
    speaking.sort((a, b) => a - b);
    const key = speaking.join(',');
    if (key !== lastSpeaking) {
      lastSpeaking = key;
      deps.onSpeaking?.(speaking);
    }
    return speaking;
  }

  /** The teardown itself: leave every peer, close the mesh, stop the mic. Shared by disable and dispose. */
  function stop() {
    disposed = true;
    for (const id of [...peers.keys()]) dropPeer(id, true);
    enabled = false;
    if (pollTimer) { clearTimer(pollTimer); pollTimer = null; }
    for (const t of stream?.getTracks() || []) { try { t.stop(); } catch { /* stopped */ } }
    stream = null;
    track = null;
    try { audioCtx?.close?.(); } catch { /* gone */ }
    audioCtx = null;
    lastSpeaking = '';
    state();
  }

  return {
    /**
     * Opens the microphone (the one place getUserMedia is called) and meshes with the
     * current roster plan. False when the browser has no mic / RTCPeerConnection or the
     * user refused (state carries the error and nothing is left open), when the
     * session was disposed while the prompt was up: the late tracks are stopped and
     * no state is emitted — disable() already reported off — and false silently, no
     * state at all, once the session is torn down (dispose, CRITIQUE 24.3).
     * @returns {Promise<boolean>}
     */
    async enable() {
      if (dead) return false; // the session is gone for good: no mic, no state, ever
      if (enabled) return true;
      if (!mediaDevices?.getUserMedia || !PeerConnection) {
        state('Voice chat is not available in this browser.');
        return false;
      }
      disposed = false;
      try {
        stream = await mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (err) {
        if (disposed) return false; // the session went away while the prompt was up
        state(err?.name === 'NotAllowedError' ? 'Microphone access was refused.' : 'No microphone is available.');
        return false;
      }
      // A dispose while the prompt was up: stop the mic that arrived late and stay off —
      // disable() ran before `stream` was assigned, so nothing has stopped these tracks.
      if (disposed) {
        for (const t of stream?.getTracks() || []) { try { t.stop(); } catch { /* stopped */ } }
        stream = null;
        return false;
      }
      track = stream.getTracks().find((t) => t.kind === 'audio') || stream.getTracks()[0] || null;
      enabled = true;
      // The fallback analyser context is made only when the game graph has no sink to tap
      // (attachAudio lazily), so the normal path never opens a second audible context.
      try { audioCtx = typeof deps.createVoiceSink === 'function' ? null : makeAudioContext(); } catch { audioCtx = null; }
      applyMic();
      state();
      for (const id of plan.peers) {
        await connect(id);
        if (disposed) return false; // disable() landed mid-mesh: no more peers, no poll
      }
      ensurePoll();
      return true;
    },

    /** Sends `leave` to every peer, closes the mesh and stops the microphone track. The user's
     *  toggle: a later deliberate enable() still opens the microphone. */
    disable: stop,

    /**
     * Session teardown (session.dispose): like disable, but permanently — no later enable()
     * can open the microphone (CRITIQUE 24.3), only a fresh voice chat of a new session may.
     */
    dispose() {
      dead = true;
      stop();
    },

    /**
     * The room roster changed: re-plan the mesh. Past the cap every peer connection is
     * torn down and state says tooMany (the UI shows "too many speakers").
     * @param {Array<{id:number, team:number, isBot:boolean}>} players @param {number} you
     */
    setRoster(players, you) {
      lastPlayers = players || [];
      selfId = you || 0;
      const next = planVoicePeers(lastPlayers, selfId, roomVoice);
      const { connect: added, disconnect: removed } = diffVoicePeers(plan.peers, next.peers);
      plan = next;
      for (const id of removed) dropPeer(id, true);
      if (enabled) for (const id of added) void connect(id);
      state();
    },

    /** @param {boolean} on true = Room Voice (all humans in private room), false = Team Voice */
    setRoomVoice(on) {
      const nextMode = !!on;
      if (roomVoice === nextMode) return;
      roomVoice = nextMode;
      this.setRoster(lastPlayers, selfId);
    },

    /** One relayed S2C.VOICE frame. Unknown/disabled/non-peer senders are ignored. */
    async handleSignal(msg) {
      if (!msg || typeof msg.from !== 'number') return;
      const { from, kind, data } = msg;
      if (kind === 'leave') { dropPeer(from, false); return; }
      if (!enabled || !plan.peers.includes(from)) return;
      if (kind === 'ice') {
        const entry = peers.get(from);
        if (!entry) return;
        if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data).catch((err) => report('ice', err));
        else entry.pendingIce.push(data); // ICE can beat the answer; it waits for the description
        return;
      }
      if (kind === 'offer') {
        if (!peers.has(from)) await connect(from);
        const entry = peers.get(from);
        if (!entry) return;
        try {
          await entry.pc.setRemoteDescription(data);
          for (const ice of entry.pendingIce.splice(0)) await entry.pc.addIceCandidate(ice).catch((err) => report('ice', err));
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          send('answer', from, entry.pc.localDescription || answer);
        } catch (err) {
          report('offer', err); // a broken pair degrades to no audio; other peers are unaffected
        }
        return;
      }
      if (kind === 'answer') {
        const entry = peers.get(from);
        if (!entry) return;
        try {
          await entry.pc.setRemoteDescription(data);
          for (const ice of entry.pendingIce.splice(0)) await entry.pc.addIceCandidate(ice).catch((err) => report('ice', err));
        } catch (err) {
          report('answer', err);
        }
      }
    },

    /** @param {boolean} on open-mic (the settings row) or push-to-talk */
    setOpenMic(on) {
      openMic = !!on;
      applyMic();
      state();
    },
    /** @param {boolean} held the `voice` binding is down */
    setPushToTalk(held) {
      pttHeld = !!held;
      applyMic();
      state();
    },
    isEnabled: () => enabled,
    micLive: () => micLiveOf({ enabled, openMic, pttHeld }),
    /** The current plan (peers/tooMany), for callers that render voice state. */
    getPlan: () => ({ ...plan, peers: [...plan.peers] }),
    pollSpeaking,
  };
}
