// The room and match mirror (CONTRACT 7.3, 8.2, 8.3, 8.6): server messages ->
// game state and NET / FLOW events, UI intents -> protocol messages, and the
// leave sequence. Snapshot-derived state (scores, smokes, sweeps, phase) is
// applied whatever the app is doing; only the bus events are held back while
// the app state is `loading`.

import { EV } from '../../../shared/events.js';
import { PHASE, ERR, MODE } from '../../../shared/constants.js';
import { C2S, S2C, encode } from '../../../shared/protocol.js';
import { sanitizeLoadout } from '../../../shared/loadouts.js';
import { smokeAge } from '../../../shared/ballistics.js';
import { readSquadCode } from '../core/squad.js';

/** The refusals that answer a room request (Home's search ends on these and no other error, LOW-3). */
export const ROOM_REFUSALS = new Set([ERR.NAME_INVALID, ERR.ROOM_NOT_FOUND, ERR.ROOM_FULL, ERR.ALREADY_IN_ROOM, ERR.SERVER_FULL, ERR.RATE_LIMIT, ERR.NOT_ALLOWED, ERR.MAP_UNAVAILABLE, ERR.BAD_SETTINGS]);

/** @param {any} g shared game state (see game/index.js) */
export function createSession(g) {
  const ctx = g.ctx;
  const bus = g.events;
  const offs = [];
  let disposed = false;
  let lastCountdown = -1;
  let vendingRequestSeq = 0;
  let vendingPending = null;

  /**
   * Room requests (create, join, Quick Play) sent and answered so far. The server answers each, in
   * order, with its room (a first `roomState`) or a refusal (`error`). Answers up to `dropUpTo`
   * belong to requests cancelled from Home: such a room is left at once, unseen (its `roomState` and
   * `matchStart` are dropped), while a request sent after the cancel still gets its own room.
   */
  let sentRequests = 0;
  let answeredRequests = 0;
  /** Every room request this page sent (never reset): a portal's own Quick Play never follows the player's (9.14). */
  let requestsThisPage = 0;
  let dropUpTo = 0;
  /** A held seat's rebind (the joinRoom the reconnect sends, 7.2) is out: its roomState answers it, or a refusal ends it. */
  let rebinding = false;
  /**
   * A lost connection answers nothing any more: the requests still unanswered are gone with it, and no longer
   * count as this page's either (a launch's own Quick Play may then be asked again, 9.14).
   */
  function forgetRequests() {
    requestsThisPage -= Math.max(0, sentRequests - answeredRequests);
    sentRequests = answeredRequests = dropUpTo = 0;
  }
  /** The room this client last left by itself, and its id there: a broadcast from it still in flight is not a join. */
  let leftCode = '';
  let leftYou = 0;
  const send = (type, fields) => (g.offline ? false : ctx.net?.send(encode(type, fields)));

  // Team voice (PROTOCOL 38, client/src/voice/voiceChat.js): the chunk is imported on the
  // first enable of the Team voice setting only — never at boot, never in the first load.
  // The microphone opens only inside that module's enable(); a portal page never enables it
  // (the portal may forbid the mic, and its chat rules own player text there).
  let voice = null;
  let voiceLoading = null;
  /** @type {number[]} ids speaking right now (the module's analyser poll) */
  let voiceSpeaking = [];
  let voiceTooMany = false;
  let voiceScope = 'team';
  function emitVoiceState(extra = {}) {
    bus.emit(EV.VOICE_STATE, {
      enabled: !!voice?.isEnabled(),
      micLive: !!voice?.micLive(),
      tooMany: voiceTooMany,
      scope: voiceScope,
      speaking: voiceSpeaking,
      names: Object.fromEntries((g.room?.players || []).filter((p) => voiceSpeaking.includes(p.id)).map((p) => [p.id, p.name])),
      ...extra,
    });
  }
  async function ensureVoice() {
    if (voice) return voice;
    voiceLoading ||= import('../voice/voiceChat.js').then((m) => {
      // A dispose while the chunk was in flight: never create voice (nor open its mic) after.
      if (disposed) return null;
      voice = m.createVoiceChat({
        send: (kind, to, data) => send(C2S.VOICE, { kind, to, data }),
        // Remote voices play through the game graph (CRITIQUE 14.15): master mute/volume govern
        // them, and each peer is panned at the pose interp last drew for them.
        createVoiceSink: (stream) => ctx.audio?.attachVoiceStream?.(stream) || null,
        getPeerPose: (id) => {
          const v = g.getRemotePlayer?.(id) || g.remotes?.get?.(id);
          return v && v.alive ? { x: v.x, y: v.y + 1.4, z: v.z } : null;
        },
        // ICE/setup failures are logged, never thrown; no TURN credentials exist yet, so ICE stays STUN-only.
        onError: (where, err) => ctx.debug?.reportError?.(`voice.${where}`, err),
        onState: (s) => {
          if (s.enabled && s.tooMany && !voiceTooMany) bus.emit(EV.TOAST, { text: 'Too many speakers for team voice.', kind: 'warn' });
          voiceTooMany = s.tooMany;
          if (s.error) bus.emit(EV.TOAST, { text: s.error, kind: 'warn' });
          emitVoiceState({ error: s.error });
        },
        onSpeaking: (ids) => {
          voiceSpeaking = ids;
          emitVoiceState();
        },
      });
      voice.setOpenMic(ctx.settings.get('voiceOpenMic') === true);
      voice.setRoomVoice(voiceScope === 'room' && g.room?.settings?.isPublic === false);
      if (g.room) voice.setRoster(g.room.players, g.you);
      return voice;
    }).catch(() => null);
    return voiceLoading;
  }
  async function setVoiceEnabled(want) {
    if (!want) {
      voice?.disable();
      voiceSpeaking = [];
      voiceTooMany = false;
      emitVoiceState();
      return;
    }
    if (g.offline || ctx.portal?.framed) {
      bus.emit(EV.TOAST, { text: ctx.portal?.framed ? 'Team voice is not available on this platform.' : 'Team voice needs a connection to the server.', kind: 'warn' });
      return;
    }
    const v = await ensureVoice();
    if (v) await v.enable();
  }
  function voiceRoster(players, you) {
    if (g.room?.settings?.isPublic && voiceScope === 'room') {
      voiceScope = 'team';
      voice?.setRoomVoice(false);
    }
    voice?.setRoster(players, you);
  }
  g.setVoiceScope = (scope) => {
    const next = scope === 'room' && g.room?.settings?.isPublic === false ? 'room' : 'team';
    if (voiceScope === next) return;
    voiceScope = next;
    voice?.setRoomVoice(voiceScope === 'room');
    emitVoiceState();
  };
  g.getVoiceScope = () => voiceScope;
  const pingPoint = { x: 0, y: 0, z: 0 };
  /** Player-written text as this page shows it: a portal's filter (9.14), else as it came. */
  const portalText = (text) => (typeof ctx.portal?.filterText === 'function' ? ctx.portal.filterText(text) : text);
  /**
   * The respawn held while the local player is dead and the loadout board is up (CONTRACT 9.12): one
   * place decides it, and only a change is sent. The server (or the offline authority) clears its
   * side at the spawn, so the mirror is reset there and when the match ends.
   */
  let boardUp = false;
  let holding = false;
  function syncHold() {
    const want = boardUp && g.localDead && !!g.match;
    if (want === holding) return;
    holding = want;
    if (g.offline) g.authority?.holdRespawn?.(want);
    else if (g.room) send(C2S.HOLD_RESPAWN, { on: want });
  }
  const sortScores = (rows) => rows.slice().sort((a, b) => b.score - a.score || a.id - b.id);
  const findIn = (list, id) => {
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  };

  function resetMatchState() {
    holding = false;
    g.spawnSwap.reset();
    g.match = null;
    g.result = null;
    g.phase = -1;
    g.phaseEndsAt = 0;
    g.round = 0;
    g.teamScores = [0, 0];
    g.scores = [];
    g.smokes = [];
    g.sweeps = [];
    g.bounty = 0;
    g.contextPings.length = 0;
    g.applyBomb?.(null);
    g.applySite?.(null);
    g.applyZombies?.(null);
    vendingRequestSeq = 0;
    vendingPending = null;
    g.suspended = false;
    rebinding = false;
    g.deathInfo = null;
    g.economy = null;
    g.localDead = false;
    g.localSpawned = false;
    g.spawnPending = false;
    g.local.reset();
    g.remotes.reset();
    g.grenades.reset();
    lastCountdown = -1;
  }

  /**
   * The local player stops being in a room (CONTRACT 8.6): state first, then
   * MATCH_CLOSED if a match was active, then ROOM_LEFT. A lost connection only
   * emits ROOM_LEFT: the NET_STATUS row of the app state machine owns that path.
   * @param {'left'|'kicked'|'disconnected'} reason
   * @param {string} [kick] for `kicked`: the server's reason (`host`, `idle`, `server`, `summary`)
   */
  function leave(reason, kick) {
    const matchWasActive = ctx.app.isInMatch();
    const hadRoom = !!g.room;
    if (reason === 'left' && g.room) {
      leftCode = g.room.code;
      leftYou = g.you;
    }
    // A lost connection answers nothing any more: whatever was asked is gone with it.
    if (reason === 'disconnected') forgetRequests();
    g.room = null;
    g.you = 0;
    voiceRoster([], 0);
    resetMatchState();
    if (reason !== 'disconnected' && matchWasActive) bus.emit(EV.MATCH_CLOSED, {});
    if (hadRoom) bus.emit(EV.ROOM_LEFT, kick ? { reason, kick } : { reason });
  }

  // ------------------------------------------------------------------ room ---
  function onRoomState(msg) {
    // In Training (9.3) a server room is never this client's: only a request's answer is counted.
    const prev = g.offline ? null : g.room;
    const room = msg.room;
    // Callsigns are free text: a portal page shows them through its filter, as it shows chat.
    if (ctx.portal?.filterText && Array.isArray(room?.players)) for (const p of room.players) if (p) p.name = portalText(p.name);
    if (!prev) {
      // A broadcast from the room this client just left (the same id there: a new join gets a new one).
      if (room.code === leftCode && msg.you === leftYou) return;
      if (answeredRequests < sentRequests) {
        answeredRequests++;
        if (answeredRequests <= dropUpTo) {
          // The answer to a cancelled Quick Play: never joined (the server was told to leave it).
          leftCode = room.code;
          leftYou = msg.you;
          return;
        }
      }
      if (g.offline) return;
      leftCode = '';
    }
    // PLAY AGAIN moved this player to another public match: a new room, announced as one. The summary
    // stays up until that match's `matchStart` replaces it.
    const switched = !!prev && prev.code !== room.code;
    g.room = room;
    g.you = msg.you;
    if (!prev || switched) {
      bus.emit(EV.ROOM_JOINED, { room, you: g.you });
    } else {
      for (const p of room.players) {
        if (!findIn(prev.players, p.id)) bus.emit(EV.PLAYER_JOINED, { id: p.id, name: p.name, team: p.team, isBot: p.isBot });
      }
      for (const p of prev.players) {
        if (!findIn(room.players, p.id)) bus.emit(EV.PLAYER_LEFT, { id: p.id, name: p.name, isBot: p.isBot });
      }
      if (prev.hostId !== room.hostId) bus.emit(EV.HOST_CHANGED, { id: room.hostId, name: g.getPlayerName(room.hostId), isYou: room.hostId === g.you });
    }
    bus.emit(EV.ROOM_STATE, { room, you: g.you });
    voiceRoster(room.players, g.you);
    // The room is in its lobby while a match is known here. With a result held (the summary) it closes
    // only once the server says this player is back in the room (their own BACK TO ROOM): nothing else
    // ever takes a player off their summary. Without one (the match was stopped), it closes at once.
    if (g.match && room.phase === 'lobby' && !switched && !(g.result && findIn(room.players, g.you)?.onSummary)) {
      resetMatchState();
      bus.emit(EV.MATCH_CLOSED, {});
    }
  }

  // ----------------------------------------------------------------- match ---
  function beginMatch(m) {
    // Play of the Match still playing (7.5) gives way first: its MATCH_END (and the Debrief) before the new match.
    g.killcam?.flush?.();
    resetMatchState();
    g.match = m;
    g.phase = m.phase;
    g.phaseEndsAt = m.phaseEndsAt;
    g.teamScores = m.teamScores || [0, 0];
    g.scores = sortScores(m.scores || []);
    m.scores = g.scores;
    g.sweeps = (m.sweeps || []).slice();
    m.sweeps = g.sweeps;
    g.bounty = Number.isInteger(m.bounty) && m.bounty > 0 ? m.bounty : 0;
    // A joiner (or a fresh match) starts from the server's bomb as it is now (protocol 32).
    g.applyBomb?.(m.bomb || null);
    // And from the server's hill as it is now (protocol 33).
    g.applySite?.(m.site || null);
    // Always announced, also while loading: a newer match supersedes the load in progress (CONTRACT 7.1).
    bus.emit(EV.MATCH_INCOMING, { match: m });
  }

  function onMatchEnd(msg) {
    if (!g.match) return;
    const r = msg.result;
    g.result = r;
    if (g.silent()) return;
    let outcome = 'defeat';
    if (r.draw) outcome = 'draw';
    // Deathmatch (6.4) names its winner; the other three name a side.
    else if (r.mode === MODE.DEATHMATCH ? r.winnerId === g.you : r.winnerTeam === g.getTeamOf(g.you)) outcome = 'victory';
    const announce = () => bus.emit(EV.MATCH_END, { result: r, outcome });
    // The end-of-match moment (7.5): the outcome is known now, so its music and its hit start here, under the
    // replay that leads to the Debrief. MATCH_END still comes when the replay is over (the Debrief).
    bus.emit(EV.MATCH_RESULT, { result: r, outcome });
    // Play of the Match (7.5): when this client holds the match's moment it plays first, and MATCH_END (the Debrief)
    // comes when it is over; else at once. `g.result` is held either way (the summary's rule).
    if (g.killcam?.matchEnd) g.killcam.matchEnd(r, announce, outcome);
    else announce();
  }

  /** Diff a SmokeState list against the known clouds -> SMOKE_START / SMOKE_END. */
  function applySmokes(list, time) {
    const emit = !g.silent();
    const known = g.smokes;
    if (emit) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!findIn(known, s.id)) bus.emit(EV.SMOKE_START, { id: s.id, x: s.x, y: s.y, z: s.z, radius: s.radius, until: s.until, age: Math.max(0, smokeAge(s, time)) });
      }
      for (let i = 0; i < known.length; i++) if (!findIn(list, known[i].id)) bus.emit(EV.SMOKE_END, { id: known[i].id });
    }
    g.smokes = list;
  }

  function setScores(rows, teamScores) {
    const m = g.match;
    if (!m) return;
    if (rows) {
      g.scores = sortScores(rows);
      m.scores = g.scores;
    }
    g.teamScores = teamScores;
    m.teamScores = teamScores;
    if (!g.silent()) bus.emit(EV.SCORE_CHANGED, { teamScores: g.teamScores, scores: g.scores });
  }

  /** Does a snapshot carry the local player's own spawn or death? */
  function touchesLocalLife(snap) {
    const events = snap.events;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if ((ev.type === 'spawn' && ev.id === g.you) || (ev.type === 'kill' && ev.victim === g.you)) return true;
    }
    return false;
  }

  /**
   * @param {import('../../../shared/types.js').Snapshot} snap
   * @param {number} recvAt estimated server ms at which it arrived (0 = clock not synced)
   * @param {boolean} newest false when a newer snapshot is drained in this same frame
   */
  function onSnapshot(snap, recvAt, newest) {
    const m = g.match;
    if (!m) return;
    const emit = !g.silent();
    g.remotes.push(snap, recvAt);
    // The killcam's recorder (7.5): every snapshot, before its events (a local kill starts it).
    g.killcam?.record(snap);
    const prevPhase = g.phase;
    g.phase = snap.phase;
    g.phaseEndsAt = snap.timeLeft > 0 ? snap.time + snap.timeLeft : 0;
    // The round in play (6.8): the frame carries it, and it is 0 in a mode that is not played in rounds.
    g.round = snap.round || 0;
    m.phase = g.phase;
    m.phaseEndsAt = g.phaseEndsAt;
    m.tick = snap.tick;
    m.serverTime = snap.time;
    // Self first, so the spawn and kill handlers already see the authoritative state. After a
    // hitch several snapshots are drained in one frame: only the newest self matters then (the
    // older ones are superseded), unless one of them carries the local player's spawn or death.
    if (snap.self && (newest || !g.local.hasEntity() || touchesLocalLife(snap))) g.local.reconcile(snap.self, snap.ack);
    if (snap.self) g.spawnSwap.afterSnapshot();
    for (let i = 0; i < snap.events.length; i++) {
      try {
        g.handleServerEvent(snap.events[i], snap);
      } catch (err) {
        ctx.debug.reportError('game.event', err);
      }
    }
    // The bomb (protocol 32): the snapshot's is the truth this tick, after the instant events.
    if (snap.bomb) g.applyBomb?.(snap.bomb, g.round);
    // Revive rows (protocol 39): complete every frame; an offline snapshot without the block keeps event-seeded state.
    if (Array.isArray(snap.revives)) g.applyRevives?.(snap.revives);
    if (snap.control !== undefined) g.applyControl?.(snap.control);
    if (snap.zombies !== undefined) g.applyZombies?.(snap.zombies, emit);
    if (snap.smokes.length > 0 || g.smokes.length > 0) applySmokes(snap.smokes, snap.time);
    const scoreChanged = snap.teamScores[0] !== g.teamScores[0] || snap.teamScores[1] !== g.teamScores[1];
    if (snap.scores || scoreChanged) setScores(snap.scores, snap.teamScores);
    if (emit && prevPhase !== g.phase) bus.emit(EV.PHASE_CHANGED, { phase: g.phase, prev: prevPhase, endsAt: g.phaseEndsAt });
  }

  /** COUNTDOWN: 10..1 before LIVE, 10..1 before the time limit. */
  function countdown() {
    if (!g.match || g.silent() || (g.phase !== PHASE.PREROUND && g.phase !== PHASE.LIVE) || g.phaseEndsAt <= 0) return;
    const left = g.phaseEndsAt - g.now();
    const seconds = Math.ceil(left / 1000);
    const limit = 10;
    if (left > 0 && seconds <= limit) {
      if (seconds !== lastCountdown) {
        lastCountdown = seconds;
        bus.emit(EV.COUNTDOWN, { seconds, final: g.phase === PHASE.LIVE });
      }
    } else if (seconds > limit) {
      lastCountdown = -1;
    }
  }

  // -------------------------------------------------------------- messages ---
  /** @param {any} msg a decoded server message @param {boolean} [newest] for snapshots: no newer one follows in this frame */
  function handleMessage(msg, newest = true) {
    // In Training (its socket stays up) the server's room and match frames are not this client's (9.3):
    // a room's answer and an error go the usual way (counted there), a system line is still heard.
    if (g.offline && msg.t !== S2C.ROOM_STATE && msg.t !== S2C.ERROR && (msg.t !== S2C.CHAT || msg.from)) return undefined;
    switch (msg.t) {
      case S2C.ROOM_STATE:
        // A room answer (the rebind's or an ordinary join's): the room is this client's again.
        rebinding = false;
        return onRoomState(msg);
      case S2C.MATCH_START:
        // A match of a room this client is not in (a cancelled Quick Play, a room it just left) is not its own.
        if (!g.room) return undefined;
        return beginMatch(msg.match);
      case S2C.SNAPSHOT:
        return onSnapshot(msg.snap, msg.recvAt || 0, newest);
      case S2C.MATCH_END:
        return onMatchEnd(msg);
      case S2C.CHAT:
        // A portal page (9.14): player lines only while its chat is on, through its filter.
        if (msg.from !== 0 && ctx.portal?.chatEnabled?.() === false) return undefined;
        return bus.emit(EV.CHAT, {
          from: msg.from, name: portalText(msg.name), text: portalText(msg.text), teamOnly: !!msg.team,
          relation: msg.from === 0 ? 'system' : msg.from === g.you ? 'self' : g.isEnemy(msg.from) ? 'hostile' : 'friendly',
        });
      case S2C.ERROR:
        // A held seat's rebind refused (the room is gone, or the seat was not held and the join was
        // refused): the hold ends and the stale room and match go; the app keeps the disconnected
        // overlay, whose Return to menu is the way out (7.2).
        if (rebinding && ROOM_REFUSALS.has(msg.code)) leave('disconnected');
        // A refused room request: that answer came, no room is coming from it. In Training it was one
        // cancelled as Training began: nothing to say over the range.
        if ((!g.room || g.offline) && answeredRequests < sentRequests && ROOM_REFUSALS.has(msg.code)) {
          answeredRequests++;
          if (g.offline) return undefined;
        }
        return bus.emit(EV.NET_ERROR, { code: msg.code, message: msg.message });
      case S2C.KICKED:
        return leave('kicked', msg.reason);
      case S2C.ECONOMY:
        // The economy (6.9): the balance, the loss streak, the kit and what was paid for each slot
        // in this buy phase. The server's own numbers: the board shows them, it never works them out.
        g.economy = {
          credits: Number(msg.credits) || 0,
          lossStreak: Number(msg.lossStreak) || 0,
          loadout: msg.loadout || null,
          paid: msg.paid || null,
          hasDefuseKit: msg.hasDefuseKit === true,
        };
        if (!g.silent()) bus.emit(EV.ECONOMY, g.economy);
        return undefined;
      case S2C.SPAWN_SWAP:
        // The spawn swap window (4.3): opened at a spawn, the answer to a change made in it, or closed (0).
        if (g.match) g.spawnSwap.message(Number.isFinite(msg.ms) && msg.ms > 0 ? msg.ms : 0);
        return undefined;
      case S2C.CONTEXT_PING: {
        // The server resolved and clamped it (4.5); the marker, minimap and line poll the list.
        // `at` is this frame's clock, the same one the HUD ages the ping by.
        if (!g.match || !Number.isFinite(msg.x) || !Number.isFinite(msg.y) || !Number.isFinite(msg.z)) return undefined;
        g.contextPings.push({
          by: msg.by | 0, name: typeof msg.name === 'string' ? msg.name : '', x: msg.x, y: msg.y, z: msg.z,
          kind: ['enemy', 'revive', 'defend', 'loot'].includes(msg.kind) ? msg.kind : 'point',
          at: ctx.debug?.frame?.now || performance.now(),
        });
        if (g.contextPings.length > 16) g.contextPings.shift();
        return undefined;
      }
      case S2C.VENDING_RESULT: {
        // Private acknowledgement: forward to the shell; the pending slot clears only on an exact match.
        if (vendingPending && msg.matchId === vendingPending.matchId && msg.requestId === vendingPending.requestId) vendingPending = null;
        bus.emit(EV.VENDING_RESULT, msg);
        return undefined;
      }
      case S2C.VOICE:
        // Team voice signalling (PROTOCOL 38): to the lazy voice module if it is loaded;
        // before the first enable there is no peer to signal with, so it is dropped.
        void voice?.handleSignal(msg);
        return undefined;
      case S2C.IDLE_WARNING:
        // The idle kick is IDLE_WARN_MS away (ms 0: lifted by a move). Only for a match this client is in.
        if (!g.match) return undefined;
        return bus.emit(EV.IDLE_WARNING, { ms: Number.isFinite(msg.ms) && msg.ms > 0 ? msg.ms : 0 });
      default:
        return undefined;
    }
  }

  // --------------------------------------------------------------- intents ---
  function wire() {
    const on = (name, fn) => offs.push(bus.on(name, fn));
    const saveName = (name) => ctx.settings.set('callsign', name);
    /** A room request that went out: one more answer to come (a cancel made before it never touches it). */
    const request = (type, fields) => {
      if (send(type, fields) === false) return;
      sentRequests++;
      requestsThisPage++;
    };
    // CrazyGames' launch Quick Play, sent by the boot before this session existed (7.1): one of this page's.
    if (ctx.app?.launchQuickPlaySent?.()) {
      sentRequests++;
      requestsThisPage++;
    }
    // Its room can be drained before CrazyGames' chunk (the filter) is in: the platform's settings are said as
    // it installs, and the roster is filtered then (filtering twice changes nothing).
    const settingsOff = ctx.portal?.onSettingsChange?.(() => {
      for (const p of g.room?.players || []) if (p) p.name = portalText(p.name);
    });
    if (settingsOff) offs.push(settingsOff);
    // Team voice (PROTOCOL 38): the setting is the only door to the microphone; a persisted
    // on is honoured at wire-up, and push-to-talk rides INPUT_ACTION like the scoreboard's hold.
    on(EV.SETTINGS_CHANGED, (p) => {
      if (!p) return;
      if (p.key === 'voice') void setVoiceEnabled(p.value === true);
      else if (p.key === 'voiceOpenMic') voice?.setOpenMic(p.value === true);
    });
    on(EV.INPUT_ACTION, (p) => {
      if (p?.action === 'voice') voice?.setPushToTalk(!!p.down);
    });
    if (ctx.settings.get('voice') === true) void setVoiceEnabled(true);
    on(EV.UI_CREATE_ROOM, (p) => {
      saveName(p.name);
      request(C2S.CREATE_ROOM, { name: p.name, loadout: g.getLoadout(), settings: p.settings || {} });
    });
    on(EV.UI_JOIN_ROOM, (p) => {
      saveName(p.name);
      request(C2S.JOIN_ROOM, { code: p.code, name: p.name, loadout: g.getLoadout(), ...(p.spectator === true ? { spectator: true } : {}) });
    });
    on(EV.UI_QUICK_PLAY, (p) => {
      saveName(p.name);
      // PLAY sends the mode the player chose on Home (4.2); the server's own PLAY pool takes it when
      // the client sends none.
      // This browser's squad (6.1) rides along when it has one, so friends sharing the code are
      // seated together; the payload's own squad, if any, wins.
      request(C2S.QUICK_PLAY, { name: p.name, loadout: g.getLoadout(), mode: p.mode, squad: p.squad || readSquadCode() || undefined });
    });
    // Home's Cancel while a Quick Play is being answered: leave whatever room it lands in, unseen.
    on(EV.UI_CANCEL_QUICK_PLAY, () => {
      if (g.offline) return;
      send(C2S.LEAVE_ROOM);
      // Every request asked so far is cancelled; one asked after this gets its own room.
      dropUpTo = sentRequests;
      if (g.room) leave('left');
    });
    on(EV.UI_LEAVE_ROOM, () => {
      if (!g.room) return;
      send(C2S.LEAVE_ROOM);
      leave('left');
    });
    // A private room's summary: back to the room as it is now (its lobby, or into its running match).
    on(EV.UI_BACK_TO_ROOM, () => {
      if (g.room) send(C2S.BACK_TO_ROOM);
    });
    on(EV.UI_SET_TEAM, (p) => send(C2S.SET_TEAM, { team: p.team }));
    // The buy board (6.9): a press asks the server, which decides what it costs and says the balance.
    on(EV.UI_BUY, (p) => send(C2S.BUY, { slot: p.slot, id: p.id }));
    // Vending (Graveyard): one outstanding request per match; the server decides every grant.
    on(EV.UI_VENDING_BUY, (p) => {
      if (!g.match || vendingPending || !p || typeof p.machineId !== 'string' || typeof p.itemId !== 'string') return;
      const requestId = ++vendingRequestSeq;
      vendingPending = { matchId: g.match.matchId, requestId };
      send(C2S.VENDING_BUY, { matchId: g.match.matchId, requestId, machineId: p.machineId, itemId: p.itemId });
    });
    on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => send(C2S.UPDATE_SETTINGS, { settings: p.settings }));
    on(EV.UI_START_MATCH, () => send(C2S.START_MATCH));
    on(EV.UI_KICK, (p) => send(C2S.KICK, { id: p.id }));
    on(EV.UI_CHAT_SEND, (p) => {
      if (ctx.portal?.chatEnabled?.() === false) return;
      send(C2S.CHAT, { text: portalText(p.text), team: !!p.team });
    });
    // The ping key (input's `ping` action): the crosshair point goes to the server, which clamps
    // it and relays it to the team. Offline (Training) there is no team to tell: nothing sends.
    on(EV.INPUT_ACTION, (p) => {
      if (!p || p.action !== 'ping' || !p.down || g.offline) return;
      const point = g.getPingPoint?.(pingPoint);
      if (!point) return;
      const cm = (v) => Math.round(v * 100) / 100;
      send(C2S.CONTEXT_PING, { x: cm(point.x), y: cm(point.y), z: cm(point.z) });
    });
    on(EV.UI_PANEL_CHANGED, (p) => {
      boardUp = !!p && p.panel === 'loadout';
      syncHold();
    });
    on(EV.LOCAL_DIED, () => {
      g.spawnSwap.reset();
      syncHold();
    });
    // The spawn swap window ends with the first shot, throw or swing of the life, and with damage
    // taken or dealt (the server closes it too, and says so; here it goes without waiting for that).
    const shut = () => g.spawnSwap.close();
    on(EV.LOCAL_FIRE, shut);
    on(EV.LOCAL_MELEE, (p) => p?.stage === 'start' && shut());
    on(EV.LOCAL_EQUIP, (p) => p?.stage === 'throw' && shut());
    on(EV.LOCAL_DAMAGED, shut);
    on(EV.HIT_DEALT, shut);
    on(EV.LOCAL_SPAWNED, () => {
      holding = false;
      syncHold();
    });
    on(EV.UI_SET_LOADOUT, (p) => {
      const loadout = sanitizeLoadout(p.loadout);
      ctx.settings.set('loadout', loadout);
      if (g.room) send(C2S.SET_LOADOUT, { loadout });
      const has = g.local.hasEntity();
      // Offline the living player is re-equipped on the spot, like a pre-round change.
      const reequip = !!g.authority && has && g.local.cur.alive;
      // In the spawn swap window the server re-equips the living player at once (4.2), and answers.
      const swap = !reequip && has && g.local.cur.alive && g.phase === PHASE.LIVE && g.spawnSwap.left() > 0;
      const pending = !reequip && !swap && has && (!g.local.cur.alive || g.phase === PHASE.LIVE);
      if (swap) g.spawnSwap.pick(loadout);
      bus.emit(EV.LOADOUT_CHANGED, { loadout, pending });
      if (reequip) g.authority.spawnLocal(true);
    });
    on(EV.MATCH_READY, () => {
      // Offline the local spawn waits for the first frame of the match (the app may still be `loading` right now).
      if (g.authority) g.spawnPending = true;
      else send(C2S.LOADED);
    });
    on(EV.NET_STATUS, (p) => {
      if (p.status === 'closed') {
        rebinding = false;
        // Mid-match an involuntary drop holds the seat for a rejoin (Tier 2.6): room and match
        // state stay, and the reconnect below rebinds the same seat by identity. The server
        // releases the hold after its grace when nobody comes back; an intentional close and
        // every non-match room keep the leave path. Training's room is its own either way.
        if (g.room && g.match && !g.offline && !p.intentional) {
          g.suspended = true;
          return;
        }
        // With a room or not (a request still on its way, the boot's launch Quick Play): the socket's requests go
        // with it.
        if (g.room && !g.offline) leave('disconnected');
        else forgetRequests();
        return;
      }
      if (p.status === 'open' && g.suspended && g.room && !g.offline) {
        // Reconnecting: ask to rebind the held seat (sent without request accounting — the
        // roomState that answers it has a previous room, which never counted as an answer).
        // The server rebinds by identity when the seat is still held; past the grace this is
        // an ordinary join (in progress, or the refusal the error path already speaks).
        g.suspended = false;
        rebinding = send(C2S.JOIN_ROOM, { code: g.room.code, name: g.getPlayerName?.(g.you), loadout: g.getLoadout() }) !== false;
      }
    });
    on(EV.VISIBILITY, (p) => {
      if (!p.hidden) g.local.dropBacklog();
    });
  }

  return {
    wire,
    getRequestCount: () => requestsThisPage,
    dispose() {
      disposed = true;
      voice?.dispose(); // permanent: no fresh enable() may open the mic after the session is gone
      for (const off of offs) off();
      offs.length = 0;
    },
    handleMessage,
    leave,
    beginMatch,
    /** Mid-match socket lost, seat held for a rejoin (Tier 2.6): the app may offer the way back. */
    isSuspended: () => !!g.suspended,
    /** Give up the held match (the disconnected overlay's way back to the menu): the server
     *  releases the seat when its grace expires — the socket is gone either way. */
    cancelRejoin() {
      if (!g.suspended) return;
      g.suspended = false;
      leave('disconnected');
    },
    /** Training begins (9.3): a room request still unanswered is cancelled, as Home's CANCEL does. */
    cancelRequests() {
      if (answeredRequests >= sentRequests) return;
      ctx.net?.send(encode(C2S.LEAVE_ROOM));
      dropUpTo = sentRequests;
    },
    applySmokes,
    setScores,
    countdown,
    /** Offline: the fabricated room (ROOM_JOINED, ROOM_STATE) and its LIVE match (MATCH_INCOMING). */
    beginOffline(room, you, match) {
      g.room = room;
      g.you = you;
      bus.emit(EV.ROOM_JOINED, { room, you });
      bus.emit(EV.ROOM_STATE, { room, you });
      beginMatch(match);
    },
  };
}
