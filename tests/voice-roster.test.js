// Team voice client logic that does not need a browser: the pure roster plan
// (who to mesh with, who offers), the mic-live rule, settings/bindings rows,
// and the peer lifecycle against fake RTCPeerConnections. The real mic path
// (getUserMedia, echo, two-headset audio) cannot run in CI: it needs the
// owner's Chrome test listed in docs/CONTRACT.md 4.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planVoicePeers, diffVoicePeers, micLiveOf, createVoiceChat, VOICE_PEER_CAP,
} from '../client/src/voice/voiceChat.js';
import { DEFAULT_BINDINGS, ACTION_IDS, cleanBindings } from '../client/src/core/bindings.js';
import { createSettings } from '../client/src/core/settings.js';
import { SETTING_ROWS, SETTINGS_CATEGORIES, visibleRows } from '../client/src/ui/shell/settingsModel.js';

const P = (id, team, isBot = false) => ({ id, team, isBot });

test('the roster plan meshes same-team humans only, and the lower id offers', () => {
  const roster = [P(1, 1), P(2, 1), P(3, 2), P(4, 1), P(5, 1, true), P(6, 0)];
  const mine = planVoicePeers(roster, 2);
  assert.equal(mine.tooMany, false);
  assert.equal(mine.teamHumans, 3, 'bots and enemies do not count toward the cap');
  assert.deepEqual(mine.peers, [1, 4]);
  assert.deepEqual(mine.initiate, [4], 'id 2 offers to a higher id, awaits the lower id\'s offer');
});

test('past the cap there is no mesh at all (tooMany); exactly at the cap is fine', () => {
  const atCap = Array.from({ length: VOICE_PEER_CAP }, (_, i) => P(i + 1, 1));
  assert.equal(planVoicePeers(atCap, 1).tooMany, false);
  assert.equal(planVoicePeers(atCap, 1).peers.length, VOICE_PEER_CAP - 1);
  const over = [...atCap, P(VOICE_PEER_CAP + 1, 1)];
  const plan = planVoicePeers(over, 1);
  assert.equal(plan.tooMany, true);
  assert.deepEqual(plan.peers, []);
  assert.equal(plan.teamHumans, VOICE_PEER_CAP + 1);
});

test('Deathmatch (team 0 for everyone) plans against the whole room, capped the same', () => {
  const roster = [P(1, 0), P(2, 0), P(3, 0)];
  assert.deepEqual(planVoicePeers(roster, 3).peers, [1, 2]);
  assert.deepEqual(planVoicePeers(roster, 99).peers, [], 'not in the roster: no peers');
});

test('roster diffs connect only newcomers and disconnect only departures', () => {
  assert.deepEqual(diffVoicePeers([1, 4], [4, 7]), { connect: [7], disconnect: [1] });
  assert.deepEqual(diffVoicePeers([1, 4], [1, 4]), { connect: [], disconnect: [] });
  assert.deepEqual(diffVoicePeers([], [3]), { connect: [3], disconnect: [] });
});

test('mic-live: master toggle gates everything, PTT gates unless open-mic', () => {
  assert.equal(micLiveOf({ enabled: false, openMic: true, pttHeld: true }), false);
  assert.equal(micLiveOf({ enabled: true, openMic: false, pttHeld: false }), false);
  assert.equal(micLiveOf({ enabled: true, openMic: false, pttHeld: true }), true);
  assert.equal(micLiveOf({ enabled: true, openMic: true, pttHeld: false }), true);
});

test('bindings: voice is KeyB push-to-talk and B was free', () => {
  assert.ok(ACTION_IDS.includes('voice'));
  assert.deepEqual(DEFAULT_BINDINGS.voice, ['KeyB']);
  for (const [action, codes] of Object.entries(DEFAULT_BINDINGS)) {
    if (action !== 'voice') assert.ok(!codes.includes('KeyB'), `${action} must not also hold KeyB by default`);
  }
  assert.deepEqual(cleanBindings({}).voice, ['KeyB'], 'an old profile gains the default');
  assert.deepEqual(cleanBindings({ voice: [] }).voice, [], 'an emptied slot stays empty');
});

// ---- peer lifecycle against fakes (no real media) ---------------------------

function fakeTrack() {
  return {
    kind: 'audio', enabled: true, stopped: false,
    stop() { this.stopped = true; },
  };
}
class FakePC {
  constructor(config) {
    FakePC.instances.push(this);
    this.config = config;
    this.localDescription = null;
    this.remoteDescription = null;
    this.tracks = [];
    this.ice = [];
    this.closed = false;
    this.iceConnectionState = 'new';
    this.connectionState = 'new';
    this.onicecandidate = null;
    this.onicecandidateerror = null;
    this.oniceconnectionstatechange = null;
    this.onconnectionstatechange = null;
    this.ontrack = null;
  }
  addTrack(t) { this.tracks.push(t); }
  async createOffer() { return { type: 'offer', sdp: 'fake-offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'fake-answer' }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) { this.remoteDescription = d; }
  async addIceCandidate(c) { this.ice.push(c); }
  close() { this.closed = true; }
}
FakePC.instances = [];

function fakeAudioCtx() {
  const analyser = {
    fftSize: 2048,
    getByteTimeDomainData(arr) { arr.fill(140); }, // clearly above the speaking RMS bar
  };
  return { createAnalyser: () => analyser, createMediaStreamSource: () => ({ connect() {} }) };
}

function makeSide(id, roster, extra = {}) {
  const sent = [];
  const elements = [];
  const track = fakeTrack();
  const stream = { getTracks: () => [track] };
  const states = [];
  const errors = [];
  const voice = createVoiceChat({
    send: (kind, to, data) => sent.push({ kind, to, data }),
    mediaDevices: { getUserMedia: async () => stream },
    PeerConnection: FakePC,
    document: {
      createElement: () => {
        const el = { srcObject: null, autoplay: false, played: false, removed: false, play() { this.played = true; return Promise.resolve(); }, remove() { this.removed = true; } };
        elements.push(el);
        return el;
      },
    },
    createAudioContext: fakeAudioCtx,
    onState: (s) => states.push(s),
    onError: (where, err) => errors.push({ where, err }),
    ...extra,
  });
  return { id, sent, elements, track, voice, states, errors, roster };
}

test('two enabled sides negotiate: lower id offers, answers flow, audio attaches, speaking polls', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const A = makeSide(1, roster);
  const B = makeSide(2, roster);
  // Wire A -> B and B -> A through the shape of S2C.VOICE.
  const pump = async (from, to) => {
    for (const m of from.sent.splice(0)) await to.voice.handleSignal({ from: from.id, kind: m.kind, data: m.data });
  };
  assert.equal(await A.voice.enable(), true);
  assert.equal(await B.voice.enable(), true);
  A.voice.setRoster(roster, 1);
  B.voice.setRoster(roster, 2);
  await new Promise((r) => setImmediate(r)); // connect() offers on a microtask, like a real PC
  await pump(A, B); // the offer
  await pump(B, A); // the answer
  await new Promise((r) => setImmediate(r));
  assert.ok(A.sent.length === 0 && B.sent.length === 0, 'no offer loop');
  assert.equal(FakePC.instances.length, 2, 'one peer connection each');
  const [pcA, pcB] = FakePC.instances;
  assert.equal(pcA.remoteDescription?.type, 'answer');
  assert.equal(pcB.remoteDescription?.type, 'offer');
  // No TURN configured: today's STUN-only path, and a clean mesh reports no ICE errors (10.12).
  assert.deepEqual(pcA.config.iceServers, [{ urls: 'stun:stun.l.google.com:19302' }]);
  assert.deepEqual(A.errors, []);
  // A remote stream arriving plays through its own audio element.
  const remote = { getTracks: () => [] };
  pcA.ontrack({ streams: [remote] });
  assert.ok(A.elements.some((e) => e.srcObject === remote && e.played));
  // Speaking poll reads the analyser of the remote stream.
  assert.deepEqual(A.voice.pollSpeaking(), [2]);
  assert.equal(A.voice.micLive(), false, 'PTT default: mic muted until the key is held');
  A.voice.setPushToTalk(true);
  assert.equal(A.voice.micLive(), true);
  assert.equal(A.track.enabled, true);
  A.voice.setPushToTalk(false);
  assert.equal(A.track.enabled, false);
});

test('voice output: a supplied sink is positioned from the peer pose, follows it on the speaking poll, and disconnects on leave', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  let pose = { x: 3, y: 1.4, z: -2 };
  const sinks = [];
  const A = makeSide(1, roster, {
    createVoiceSink: (stream) => {
      const sink = {
        stream,
        positions: [],
        disconnected: false,
        analyser: { fftSize: 2048, getByteTimeDomainData(arr) { arr.fill(140); } },
        setPosition(x, y, z) { this.positions.push([x, y, z]); },
        disconnect() { this.disconnected = true; },
      };
      sinks.push(sink);
      return sink;
    },
    getPeerPose: () => pose,
  });
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  const pc = FakePC.instances[0];
  assert.ok(pc, 'the peer connection exists');
  const remote = { getTracks: () => [] };
  pc.ontrack({ streams: [remote] });
  assert.equal(sinks.length, 1, 'one sink for the remote stream');
  assert.equal(sinks[0].stream, remote);
  assert.deepEqual(sinks[0].positions, [[3, 1.4, -2]], 'positioned at the peer pose on attach');
  assert.equal(A.elements.length, 0, 'no fallback audio element while the sink carries the stream');
  pose = { x: -1, y: 1.4, z: 4 };
  assert.deepEqual(A.voice.pollSpeaking(), [2], 'the sink analyser still drives speaking detection');
  assert.deepEqual(sinks[0].positions.at(-1), [-1, 1.4, 4], 'the poll follows the peer');
  await A.voice.handleSignal({ from: 2, kind: 'leave', data: null });
  assert.equal(sinks[0].disconnected, true, 'leave disconnects the sink');
});

test('a disabled side never opens the mic and ignores offers; disable stops tracks and says leave', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const A = makeSide(1, roster);
  const B = makeSide(2, roster);
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  const offer = A.sent.find((m) => m.kind === 'offer');
  assert.ok(offer, 'the enabled side offered');
  await B.voice.handleSignal({ from: 1, kind: offer.kind, data: offer.data });
  assert.equal(FakePC.instances.length, 1, 'the disabled side built no peer connection');
  assert.deepEqual(B.sent, [], 'and answered nothing');
  const pc = FakePC.instances[0];
  A.voice.disable();
  assert.ok(A.track.stopped, 'disable stops the mic track');
  assert.ok(pc.closed, 'and closes the peer connection');
  assert.ok(A.sent.some((m) => m.kind === 'leave' && m.to === 2), 'the peer is told to drop us');
});

test('settings: voice rows default off and sit in Sound, open-mic under the master toggle', () => {
  const s = createSettings({ storage: null });
  assert.equal(s.get('voice'), false);
  assert.equal(s.get('voiceOpenMic'), false);
  s.set('voice', 'yes');
  assert.equal(s.get('voice'), false, 'junk does not open the mic setting');
  s.set('voice', true);
  assert.equal(s.get('voice'), true);
  const sound = SETTINGS_CATEGORIES.find((c) => c.id === 'sound');
  assert.ok(sound.rows.includes('voice') && sound.rows.includes('voiceOpenMic'));
  assert.equal(SETTING_ROWS.voiceOpenMic.parent, 'voice');
  const shown = (voiceOn) => visibleRows('sound', { devices: {}, get: (k) => (k === 'voice' ? voiceOn : false), platformProvides: null }).map((r) => r.key);
  assert.ok(!shown(false).includes('voiceOpenMic'), 'open-mic hides while voice is off');
  assert.ok(shown(true).includes('voiceOpenMic'));
});

// ---- reachability: TURN-ready ICE config and reported ICE failures (10.12) --

test('voice ICE config defaults to the public STUN server only (unchanged)', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const A = makeSide(1, roster);
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(FakePC.instances[0].config.iceServers, [{ urls: 'stun:stun.l.google.com:19302' }]);
});

test('configured TURN entries are appended after STUN', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const turn = [{ urls: 'turn:relay.example:3478', username: 'u', credential: 'c' }];
  const A = makeSide(1, roster, { turn });
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(FakePC.instances[0].config.iceServers, [{ urls: 'stun:stun.l.google.com:19302' }, ...turn]);
});

test('ICE candidate failures reach the error channel and never throw into the voice path', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const A = makeSide(1, roster);
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  const pc = FakePC.instances[0];
  assert.doesNotThrow(() => pc.onicecandidateerror({ errorCode: 701, errorText: 'no relay' }));
  assert.equal(A.errors[0]?.where, 'ice.candidate');
  // A candidate the browser refuses is reported, not swallowed, and signalling still resolves.
  await A.voice.handleSignal({ from: 2, kind: 'answer', data: { type: 'answer', sdp: 'fake-answer' } });
  const boom = new Error('addIceCandidate refused');
  pc.addIceCandidate = async () => { throw boom; };
  await A.voice.handleSignal({ from: 2, kind: 'ice', data: { candidate: 'x' } });
  assert.ok(A.errors.some((e) => e.where === 'ice' && e.err === boom));
});

test('a failed ICE/connection state reports once per peer, never on transient states or teardown', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1), P(3, 1)];
  const A = makeSide(1, roster);
  await A.voice.enable();
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  const [pc2, pc3] = FakePC.instances;
  assert.ok(pc2 && pc3, 'one peer connection per peer');
  for (const state of ['new', 'checking', 'connected', 'completed', 'disconnected', 'closed']) {
    pc2.iceConnectionState = state;
    pc2.connectionState = state;
    pc2.oniceconnectionstatechange();
    pc2.onconnectionstatechange();
  }
  assert.deepEqual(A.errors, [], 'transient and routine states report nothing');
  assert.equal(pc2.closed, false, 'no teardown on transient states');
  // ICE failed: one report; the same peer's connectionState failure and repeats add none.
  pc2.iceConnectionState = 'failed';
  pc2.oniceconnectionstatechange();
  pc2.oniceconnectionstatechange();
  pc2.connectionState = 'failed';
  pc2.onconnectionstatechange();
  assert.equal(A.errors.length, 1);
  assert.equal(A.errors[0].where, 'ice.state');
  assert.equal(pc2.closed, false, 'a failed pair is reported, not torn down');
  // Per peer: another peer's failure still reports its own.
  pc3.connectionState = 'failed';
  pc3.onconnectionstatechange();
  assert.equal(A.errors.length, 2);
  assert.equal(A.errors[1].where, 'connection.state');
  // A failed pair still takes the normal cleanup path.
  A.voice.disable();
  assert.equal(pc2.closed, true);
  assert.equal(A.errors.length, 2, 'closing on disable reports nothing');
});

test('a peer setup failure is reported, not thrown: enable() and signalling still resolve', async () => {
  FakePC.instances.length = 0;
  class FlakyPC extends FakePC {
    async createOffer() { throw new Error('setup failed'); }
  }
  const roster = [P(1, 1), P(2, 1)];
  const A = makeSide(1, roster, { PeerConnection: FlakyPC });
  assert.equal(await A.voice.enable(), true);
  A.voice.setRoster(roster, 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(A.errors[0]?.where, 'connect');
  assert.match(A.errors[0].err.message, /setup failed/);
});

// ---- dispose during an in-flight enable (CRITIQUE 24.3 residual) -----------

test('a dispose while getUserMedia is pending: the late mic is stopped, no mesh, no enabled state', async () => {
  FakePC.instances.length = 0;
  const roster = [P(1, 1), P(2, 1)];
  const prompts = []; // one deferred getUserMedia settlement per enable() call
  const mediaDevices = { getUserMedia: () => new Promise((res, rej) => prompts.push({ res, rej })) };
  const first = fakeTrack();
  const A = makeSide(1, roster, { mediaDevices });
  A.voice.setRoster(roster, 1);
  const enabling = A.voice.enable(); // the mic prompt is up
  assert.equal(prompts.length, 1, 'getUserMedia is in flight');
  A.voice.disable(); // the session is disposed under it
  prompts.shift().res({ getTracks: () => [first] });
  assert.equal(await enabling, false, 'enable() bails once the prompt settles');
  assert.ok(first.stopped, 'the mic that arrived after dispose is stopped, not left open');
  assert.equal(FakePC.instances.length, 0, 'no peer connection on a disposed session');
  assert.equal(A.voice.isEnabled(), false);
  assert.ok(!A.states.some((s) => s.enabled), 'no state ever said enabled');
  // A prompt refused after a dispose reports nothing on the dead session either.
  const refusing = A.voice.enable();
  assert.equal(prompts.length, 1, 'the refusing prompt is up');
  A.voice.disable();
  const statesBefore = A.states.length;
  prompts.shift().rej({ name: 'NotAllowedError' });
  assert.equal(await refusing, false, 'a refusal after dispose still bails');
  assert.equal(A.states.length, statesBefore, 'no error state is emitted on a disposed session');
  // The flag is per flight, not a latch: a later, deliberate enable still opens the mic.
  const again = A.voice.enable();
  assert.equal(prompts.length, 1, 'the second prompt is up');
  prompts.shift().res({ getTracks: () => [fakeTrack()] });
  assert.equal(await again, true);
  A.voice.disable();
});

test('a dispose while a peer connect is in flight: no more peers, no poll, enable() reports no success', async () => {
  FakePC.instances.length = 0;
  let releaseOffer;
  class SlowPC extends FakePC {
    async createOffer() { return new Promise((r) => { releaseOffer = r; }); }
  }
  const roster = [P(1, 1), P(2, 1), P(3, 1)];
  const starts = []; // speaking-poll intervals started (deps.setInterval)
  const A = makeSide(1, roster, {
    PeerConnection: SlowPC,
    setInterval: (fn, ms) => { starts.push(ms); return 1; },
    clearInterval: () => {},
  });
  A.voice.setRoster(roster, 1);
  const enabling = A.voice.enable();
  await new Promise((r) => setImmediate(r)); // getUserMedia resolves, connect(2) awaits its offer
  assert.equal(FakePC.instances.length, 1, 'the first peer connection is up and offering');
  A.voice.disable(); // the session is disposed mid-mesh
  releaseOffer({ type: 'offer', sdp: 'fake-offer' });
  assert.equal(await enabling, false, 'enable() does not report success after dispose');
  assert.equal(FakePC.instances.length, 1, 'the second peer never connects');
  assert.deepEqual(starts, [], 'no speaking poll starts after dispose');
});
