// In-process harness for the server tests and benchmarks: a RoomManager on a
// synthetic clock with stand-in connections, no sockets. Production code never
// imports this file.

import { RoomManager } from './roomManager.js';
import { encode, decode, createSnapshotReader, C2S, S2C } from '../shared/protocol.js';
import { TICK_MS } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

let nextFakeId = 1;

/**
 * A Connection stand-in with the public surface rooms use (each with its own
 * id, like a real one). Everything sent to it is kept; `take()` returns the
 * decoded messages since the last call, the snapshots rebuilt by the socket's
 * own reader (`reader.ack()` is what its input acknowledges).
 */
export function fakeConn(ip = '') {
  const conn = {
    id: nextFakeId++, ip, name: '', roomCode: null, playerId: 0, rtt: 12, frames: [], errors: [], cursor: 0, closed: 0, identity: null, sessionProfileId: 0,
    snapSeq: 0, reader: createSnapshotReader(),
    send(str) {
      conn.frames.push(str);
    },
    sendMsg(type, fields) {
      conn.frames.push(encode(type, fields));
    },
    error(code, message) {
      conn.errors.push({ code, message });
    },
    close(code) {
      conn.closed = code || 1000;
    },
    take() {
      const out = [];
      for (let i = conn.cursor; i < conn.frames.length; i++) out.push(decode(conn.frames[i], conn.reader));
      conn.cursor = conn.frames.length;
      return out;
    },
  };
  return conn;
}

/**
 * A scripted client on top of a fakeConn: remembers what the server told it
 * and produces one cmd per tick from its `buttons` / `yaw` / `pitch` / `slot`.
 */
function createClient(manager, name) {
  const conn = fakeConn();
  // With accounts, every scripted client says hello as a new guest first (6.7).
  if (manager.accounts) manager.accounts.bindHello(conn);
  const c = {
    conn, name, seq: 0, ack: 0, self: null, players: [], events: [], order: [], snapshots: 0, time: 0, tick: 0, phase: -1, round: 0,
    scores: null, teamScores: [0, 0], smokes: [], projectiles: [], room: null, match: null, result: null, chat: [], kicked: null,
    /** Every economy message the server sent it, in order (the balance, the streak, the kit and what it paid for each slot). */
    economy: [],
    progress: null, profile: null, ticks: [], levels: [], sets: 0,
    /** Every idleWarning's `ms`, in order (0: lifted). */
    idle: [],
    buttons: 0, yaw: 0, pitch: 0, slot: 0, sending: true,
    /** What its input acknowledges instead of its own reader's newest frame (a test's link of its own); null = the reader. */
    ackFrom: null,
    get id() {
      return conn.playerId;
    },
    send(type, fields) {
      return manager.handle(conn, { t: type, ...fields });
    },
    /** Take in everything the server sent since the last call. */
    drain() {
      for (const msg of conn.take()) {
        if (!msg) throw new Error('the server sent a frame that does not decode');
        c.order.push(msg.t);
        switch (msg.t) {
          case S2C.SNAPSHOT: {
            const snap = msg.snap;
            c.snapshots++;
            c.self = snap.self;
            c.ack = snap.ack;
            c.time = snap.time;
            c.tick = snap.tick;
            c.phase = snap.phase;
            c.players = snap.players;
            c.smokes = snap.smokes;
            c.projectiles = snap.projectiles;
            c.teamScores = snap.teamScores;
            c.round = snap.round;
            if (snap.scores) c.scores = snap.scores;
            for (const ev of snap.events) c.events.push(ev);
            break;
          }
          case S2C.ROOM_STATE:
            c.room = msg.room;
            break;
          case S2C.MATCH_START:
            c.match = msg.match;
            break;
          case S2C.MATCH_END:
            c.result = msg.result;
            break;
          case S2C.CHAT:
            c.chat.push(msg);
            break;
          case S2C.KICKED:
            c.kicked = msg.reason;
            break;
          case S2C.IDLE_WARNING:
            c.idle.push(msg.ms);
            break;
          case S2C.ECONOMY:
            c.economy.push(msg);
            break;
          case S2C.PROGRESS:
            c.progress = msg.progress;
            break;
          case S2C.PROFILE:
            c.profile = msg.profile;
            break;
          case S2C.CHALLENGE:
            if (msg.tick) c.ticks.push(msg.tick);
            if (msg.level) c.levels.push(msg.level);
            if (msg.setComplete) c.sets += 1;
            break;
          default:
        }
      }
    },
  };
  return c;
}

/**
 * @param {Object} [opts]
 * @param {number} [opts.humans] scripted clients; the first creates the room, the rest join
 * @param {object} [opts.settings] room settings patch (default: testrange, TDM, no bots)
 * @param {any} [opts.bots] bots module (null = bots stand still)
 * @param {boolean} [opts.start] start the match and report everyone loaded (default true)
 * @param {number} [opts.seed] seeds room codes, bot names and the match: the same seed replays the same match
 * @param {any} [opts.accounts] an accounts service (server/accounts/testkit.js testAccounts): every client is bound as a guest
 */
export function createHarness({ humans = 2, settings = {}, bots = null, start = true, seed = 20261111, accounts = null } = {}) {
  const clock = { t: 5000 };
  const manager = new RoomManager({ now: () => clock.t, bots, random: mulberry32(seed), accounts, matchSeed: () => seed >>> 0 });
  if (accounts) accounts.onIdentityChanged = (conn) => manager.refreshPlayer(conn);
  // Keep the clock a hair ahead of the loop so every simulated tick steps exactly once
  // (adding 1000 / 60 repeatedly does not land on the same doubles as the loop's own sum).
  clock.t += 0.01;
  /** @type {ReturnType<typeof createClient>[]} */
  const clients = [];
  /** The room's last match: a private room is back in its lobby (no match) the tick its match ends. */
  let lastMatch = null;
  const h = {
    manager, clock, clients,
    /** @type {import('./room.js').Room} */
    room: /** @type {any} */ (null),
    /** The room's match, or once it has ended in a private room, that finished match (its result and phase). */
    get match() {
      if (h.room.match) lastMatch = h.room.match;
      return h.room.match || lastMatch;
    },
    /** MatchPlayer of a client. */
    player(c) {
      return h.match.players.get(c.id);
    },
    /**
     * A purchase (CONTRACT 6.9): in an economy match the kit is bought, not chosen, so a test that
     * wants a specific gun buys it. The credits it spends are set first: a test is not a match.
     * @param {any} c the client @param {string} slot @param {string} id
     */
    buy(c, slot, id) {
      h.player(c).credits = 5000;
      c.send(C2S.BUY, { slot, id });
      h.drain();
    },
    /** The whole kit, bought slot by slot (the price of each, at the server's own rule). */
    buyKit(c, loadout) {
      for (const slot of ['primary', 'secondary', 'tactical']) h.buy(c, slot, loadout[slot]);
    },
    /**
     * The kit, chosen (CONTRACT 4.2 `setLoadout`): in the modes without an economy the kit is chosen,
     * not bought - a change in the pre-round or in the spawn swap window re-equips the player where it
     * stands, at once.
     * @param {any} c the client @param {any} loadout the kit
     */
    chooseKit(c, loadout) {
      c.send(C2S.SET_LOADOUT, { loadout });
      h.drain();
    },
    drain() {
      for (const c of clients) c.drain();
    },
    /** Add one more scripted client to the room (join in progress when a match runs). */
    join(name, { loaded = true } = {}) {
      const c = createClient(manager, name);
      c.send(C2S.JOIN_ROOM, { code: h.room.code, name });
      clients.push(c);
      if (loaded && h.room.match) c.send(C2S.LOADED);
      c.drain();
      return c;
    },
    /** One server tick: every client with a body sends one cmd, then the loop runs. */
    tick() {
      if (h.room?.match) lastMatch = h.room.match;
      clock.t += TICK_MS;
      for (let i = 0; i < clients.length; i++) {
        const c = clients[i];
        if (!c.sending || !c.conn.roomCode || !c.self) continue;
        c.seq += 1;
        manager.handle(c.conn, { t: C2S.INPUT, cmds: [{ seq: c.seq, buttons: c.buttons, yaw: c.yaw, pitch: c.pitch, slot: c.slot, rt: Math.round(c.time) }], ack: c.ackFrom ? c.ackFrom() : c.conn.reader.ack() });
      }
      manager.pump(clock.t);
      h.drain();
    },
    /** Advance simulated time. */
    run(seconds) {
      const ticks = Math.round((seconds * 1000) / TICK_MS);
      for (let i = 0; i < ticks; i++) h.tick();
    },
    /** Run until `done()` is true; throws after `limit` simulated seconds. */
    runUntil(done, limit = 30) {
      const ticks = Math.round((limit * 1000) / TICK_MS);
      for (let i = 0; i < ticks; i++) {
        if (done()) return;
        h.tick();
      }
      if (!done()) throw new Error(`condition not reached within ${limit} simulated seconds`);
    },
  };

  const first = createClient(manager, 'Alpha One');
  clients.push(first);
  first.send(C2S.CREATE_ROOM, { name: first.name, settings: { mapId: 'testrange', botCount: 0, mode: 'tdm', ...settings } });
  h.room = /** @type {any} */ (manager.get(first.conn.roomCode));
  if (!h.room) throw new Error(`the room was not created: ${JSON.stringify(first.conn.errors)}`);
  const names = ['Bravo One', 'Alpha Two', 'Bravo Two', 'Alpha Three', 'Bravo Three', 'Alpha Four', 'Bravo Four', 'Alpha Five', 'Bravo Five', 'Alpha Six', 'Bravo Six'];
  for (let i = 1; i < humans; i++) {
    const c = createClient(manager, names[i - 1]);
    c.send(C2S.JOIN_ROOM, { code: h.room.code, name: c.name });
    clients.push(c);
  }
  if (start) {
    first.send(C2S.START_MATCH);
    for (const c of clients) c.send(C2S.LOADED);
  }
  h.drain();
  return h;
}
