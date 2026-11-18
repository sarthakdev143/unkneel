// The room and match mirror (CONTRACT 7.3, 8.2, 8.3, 8.6): server messages ->
// game state and NET / FLOW events, UI intents -> protocol messages, and the
// leave sequence. Snapshot-derived state (scores, smokes, sweeps, phase) is
// applied whatever the app is doing; only the bus events are held back while
// the app state is `loading`.

import { EV } from '../../../shared/events.js';
import { PHASE } from '../../../shared/constants.js';
import { C2S, S2C, encode } from '../../../shared/protocol.js';
import { sanitizeLoadout } from '../../../shared/loadouts.js';
import { smokeAge } from '../../../shared/ballistics.js';

/** @param {any} g shared game state (see game/index.js) */
export function createSession(g) {
  const ctx = g.ctx;
  const bus = g.events;
  const offs = [];
  let lastCountdown = -1;

  const send = (type, fields) => (g.offline ? false : ctx.net?.send(encode(type, fields)));
  const sortScores = (rows) => rows.slice().sort((a, b) => b.score - a.score || a.id - b.id);
  const findIn = (list, id) => {
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  };

  function resetMatchState() {
    g.match = null;
    g.result = null;
    g.phase = -1;
    g.phaseEndsAt = 0;
    g.teamScores = [0, 0];
    g.scores = [];
    g.smokes = [];
    g.sweeps = [];
    g.deathInfo = null;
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
   */
  function leave(reason) {
    const matchWasActive = ctx.app.isInMatch();
    const hadRoom = !!g.room;
    g.room = null;
    g.you = 0;
    g.leanAllowed = true; // the next room says again
    resetMatchState();
    if (reason !== 'disconnected' && matchWasActive) bus.emit(EV.MATCH_CLOSED, {});
    if (hadRoom) bus.emit(EV.ROOM_LEFT, { reason });
  }

  // ------------------------------------------------------------------ room ---
  function onRoomState(msg) {
    const prev = g.room;
    const room = msg.room;
    g.room = room;
    g.you = msg.you;
    // Peek & fire access, per recipient (an absent field means allowed).
    g.leanAllowed = msg.lean !== false;
    if (!prev) {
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
    // Back in the lobby while a match was known here, or the room moved on to a match this player
    // sits out (they cancelled the public requeue, I5): that match is over for this client.
    if (g.match && (room.phase === 'lobby' || !!findIn(room.players, g.you)?.sittingOut)) {
      resetMatchState();
      bus.emit(EV.MATCH_CLOSED, {});
    }
  }

  // ----------------------------------------------------------------- match ---
  function beginMatch(m) {
    resetMatchState();
    g.match = m;
    g.phase = m.phase;
    g.phaseEndsAt = m.phaseEndsAt;
    g.teamScores = m.teamScores || [0, 0];
    g.scores = sortScores(m.scores || []);
    m.scores = g.scores;
    g.sweeps = (m.sweeps || []).slice();
    m.sweeps = g.sweeps;
    if (!Array.isArray(m.tags)) m.tags = [];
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
    else if ((r.mode === 'ffa' || r.mode === 'gungame') ? r.winnerId === g.you : r.winnerTeam === g.getTeamOf(g.you)) outcome = 'victory';
    bus.emit(EV.MATCH_END, { result: r, outcome });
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
    const prevPhase = g.phase;
    g.phase = snap.phase;
    g.phaseEndsAt = snap.timeLeft > 0 ? snap.time + snap.timeLeft : 0;
    m.phase = g.phase;
    m.phaseEndsAt = g.phaseEndsAt;
    m.tick = snap.tick;
    m.serverTime = snap.time;
    // Self first, so the spawn and kill handlers already see the authoritative state. After a
    // hitch several snapshots are drained in one frame: only the newest self matters then (the
    // older ones are superseded), unless one of them carries the local player's spawn or death.
    if (snap.self && (newest || !g.local.hasEntity() || touchesLocalLife(snap))) g.local.reconcile(snap.self, snap.ack);
    for (let i = 0; i < snap.events.length; i++) {
      try {
        g.handleServerEvent(snap.events[i], snap);
      } catch (err) {
        ctx.debug.reportError('game.event', err);
      }
    }
    if (snap.smokes.length > 0 || g.smokes.length > 0) applySmokes(snap.smokes, snap.time);
    const scoreChanged = snap.teamScores[0] !== g.teamScores[0] || snap.teamScores[1] !== g.teamScores[1];
    if (snap.scores || scoreChanged) setScores(snap.scores, snap.teamScores);
    if (emit && prevPhase !== g.phase) bus.emit(EV.PHASE_CHANGED, { phase: g.phase, prev: prevPhase, endsAt: g.phaseEndsAt });
  }

  /** COUNTDOWN: 5..1 before LIVE, 10..1 before the time limit. */
  function countdown() {
    if (!g.match || g.silent() || (g.phase !== PHASE.PREROUND && g.phase !== PHASE.LIVE) || g.phaseEndsAt <= 0) return;
    const left = g.phaseEndsAt - g.now();
    const seconds = Math.ceil(left / 1000);
    const limit = g.phase === PHASE.PREROUND ? 5 : 10;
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
    switch (msg.t) {
      case S2C.ROOM_STATE:
        return onRoomState(msg);
      case S2C.MATCH_START:
        return beginMatch(msg.match);
      case S2C.SNAPSHOT:
        return onSnapshot(msg.snap, msg.recvAt || 0, newest);
      case S2C.MATCH_END:
        return onMatchEnd(msg);
      case S2C.CHAT:
        return bus.emit(EV.CHAT, {
          from: msg.from, name: msg.name, text: msg.text, teamOnly: !!msg.team,
          relation: msg.from === 0 ? 'system' : msg.from === g.you ? 'self' : g.isEnemy(msg.from) ? 'hostile' : 'friendly',
        });
      case S2C.ERROR:
        return bus.emit(EV.NET_ERROR, { code: msg.code, message: msg.message });
      case S2C.KICKED:
        return leave('kicked');
      default:
        return undefined;
    }
  }

  // --------------------------------------------------------------- intents ---
  function wire() {
    const on = (name, fn) => offs.push(bus.on(name, fn));
    const saveName = (name) => ctx.settings.set('callsign', name);
    on(EV.UI_CREATE_ROOM, (p) => {
      saveName(p.name);
      send(C2S.CREATE_ROOM, { name: p.name, loadout: g.getLoadout(), settings: p.settings || {} });
    });
    on(EV.UI_JOIN_ROOM, (p) => {
      saveName(p.name);
      send(C2S.JOIN_ROOM, { code: p.code, name: p.name, loadout: g.getLoadout() });
    });
    on(EV.UI_QUICK_PLAY, (p) => {
      saveName(p.name);
      send(C2S.QUICK_PLAY, { name: p.name, loadout: g.getLoadout() });
    });
    on(EV.UI_LEAVE_ROOM, () => {
      if (!g.room) return;
      send(C2S.LEAVE_ROOM);
      leave('left');
    });
    on(EV.UI_SET_TEAM, (p) => send(C2S.SET_TEAM, { team: p.team }));
    on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => send(C2S.UPDATE_SETTINGS, { settings: p.settings }));
    on(EV.UI_START_MATCH, () => send(C2S.START_MATCH));
    on(EV.UI_KICK, (p) => send(C2S.KICK, { id: p.id }));
    on(EV.UI_CHAT_SEND, (p) => send(C2S.CHAT, { text: p.text, team: !!p.team }));
    on(EV.UI_SET_LOADOUT, (p) => {
      const loadout = sanitizeLoadout(p.loadout);
      ctx.settings.set('loadout', loadout);
      if (g.room) send(C2S.SET_LOADOUT, { loadout });
      const has = g.local.hasEntity();
      // Offline the living player is re-equipped on the spot, like a pre-round change.
      const reequip = !!g.authority && has && g.local.cur.alive;
      const pending = !reequip && has && (!g.local.cur.alive || g.phase === PHASE.LIVE);
      bus.emit(EV.LOADOUT_CHANGED, { loadout, pending });
      if (reequip) g.authority.spawnLocal(true);
    });
    on(EV.MATCH_READY, () => {
      // Offline the local spawn waits for the first frame of the match (the app may still be `loading` right now).
      if (g.authority) g.spawnPending = true;
      else send(C2S.LOADED);
    });
    on(EV.NET_STATUS, (p) => {
      if (p.status === 'closed' && g.room && !g.offline) leave('disconnected');
    });
    on(EV.VISIBILITY, (p) => {
      if (!p.hidden) g.local.dropBacklog();
    });
  }

  return {
    wire,
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
    },
    handleMessage,
    leave,
    beginMatch,
    applySmokes,
    setScores,
    countdown,
    /** Offline: the fabricated room (ROOM_JOINED, ROOM_STATE) and its LIVE match (MATCH_INCOMING). */
    beginOffline(room, you, match) {
      g.room = room;
      g.you = you;
      g.leanAllowed = true;
      bus.emit(EV.ROOM_JOINED, { room, you });
      bus.emit(EV.ROOM_STATE, { room, you });
      beginMatch(match);
    },
  };
}
