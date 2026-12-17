// All rooms plus the single loop that ticks every running match (CONTRACT
// 6.1). Also the entry point of every room request: create, join, Quick Play,
// leave, and the routing of in-room messages.

import { TICK_MS, ERR, PHASE, QUICK_PLAY_MODES } from '../shared/constants.js';
import {
  C2S, S2C, sanitizeName, normalizeRoomCode, normalizeSquadCode, generateRoomCode, defaultRoomSettings, applyRoomSettings,
} from '../shared/protocol.js';
import { availableMapIds, defaultMapId, selectableMaps } from '../shared/maps/index.js';
import { createMapBag } from './mapBag.js';
import { serverNow } from './clock.js';
import { SILENT_LOG } from './log.js';
import { RequestBudget } from './limits.js';
import { Room, rejoinKey, MAX_SPECTATORS } from './room.js';
import { relayVoice } from './voiceRelay.js';
import { buyVending } from './modes/zombies.js';
import { pickMatch, BOT_RATING } from './accounts/rating.js';
import { fromPortal } from './accounts/funnel.js';

export const MAX_ROOMS = 64;
/** Rooms one remote address may have open at once (addresses the server cannot tell apart are not counted). */
export const MAX_ROOMS_PER_ADDRESS = 4;
/** On a full server a lobby nobody has touched for this long makes way for a new room. */
export const RECLAIM_QUIET_MS = 120000;
/**
 * Newcomers' guided matches running at once on the server (6.1): past the cap a newcomer gets a
 * fresh room of their own with the recruit clamp instead (quickPlay), never a seat in somebody
 * else's public match. A guided room's slot is free the moment its match ends.
 */
export const MAX_GUIDED_ROOMS = 2;
const QUICK_PLAY_BOTS = 7;
const PING_REFRESH_MS = 2000;
const SLOW_TICK_MS = 500;
/** A match whose step throws this many times in a row is stopped. */
const MAX_STEP_FAILURES = 10;
/** Room creation limits: [rooms, window ms] per connection and per remote address. */
const CREATE_PER_CONNECTION = [4, 30000];
const CREATE_PER_ADDRESS = [12, 60000];
/** Join attempts (by code or through Quick Play), same shape. A whole party arriving from one address fits. */
const JOIN_PER_CONNECTION = [5, 30000];
const JOIN_PER_ADDRESS = [16, 60000];
const PUMP_INTERVAL_MS = 4;

/**
 * The manager's default random source (room codes and match seeds): the host CSPRNG
 * (`crypto.getRandomValues`, the same source shared/protocol.js draws its room-code indexes from;
 * its helper is not exported there, hence this local twin), never `Math.random`. Tests inject a
 * seeded `random` through the constructor instead.
 * @returns {number} uniform in [0, 1)
 */
function cryptoFloat() {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('RoomManager: no crypto.getRandomValues available');
  const buf = new Uint32Array(1);
  c.getRandomValues(buf);
  return buf[0] / 0x100000000;
}

export class RoomManager {
  /**
   * @param {{now?: () => number, bots?: any, log?: import('./log.js').Logger, random?: () => number, matchSeed?: (() => number)|null, pvsCull?: boolean}} [opts]
   *   bots = the module loaded at boot, or null; random seeds room codes (tests inject a seeded one);
   *   matchSeed, when given, seeds each match (tests: the same seed replays the same match);
   *   pvsCull is read from PVS_CULL here, once: the DO host passes its [vars] value explicitly
   *   (fps-server/src/GameRoom.js), Node reads process.env at boot
   */
  constructor({ now = serverNow, bots = null, log = SILENT_LOG, random = cryptoFloat, accounts = null, matchSeed = null, pvsCull = process.env.PVS_CULL === '1' } = {}) {
    this.now = now;
    this.bots = bots;
    /** Every match this manager creates culls snapshots by PVS (server/match.js stores it). */
    this.pvsCull = !!pvsCull;
    this.log = log;
    this.random = random;
    /** Tests only: a deterministic match seed. Production draws a fresh cryptographic one per match. */
    this.matchSeed = matchSeed;
    /** The accounts service (server/accounts, CONTRACT 6.7), or null. */
    this.accounts = accounts;
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    this.loopTime = now();
    this._timer = null;
    this._lastPingRefresh = this.loopTime;
    this._lastSlowTick = this.loopTime;
    this._creations = new RequestBudget(CREATE_PER_CONNECTION, CREATE_PER_ADDRESS);
    this._joins = new RequestBudget(JOIN_PER_CONNECTION, JOIN_PER_ADDRESS);
    /** Set while a request is handled when it ran into one of those budgets (handle() reports it as a violation). */
    this._overBudget = false;
    /** Every healthy competitive map is dealt once per shuffled cycle. */
    this._mapBag = createMapBag(this.random, () => selectableMaps().map((m) => m.id));
  }

  get size() {
    return this.rooms.size;
  }

  /** @param {string} code @returns {Room|null} */
  get(code) {
    return this.rooms.get(code) || null;
  }

  _newRoom(settings) {
    let code = generateRoomCode(this.random);
    while (this.rooms.has(code)) code = generateRoomCode(this.random);
    const room = new Room(this, code, settings);
    this.rooms.set(code, room);
    return room;
  }

  /** @param {Room} room */
  destroyRoom(room) {
    if (this.rooms.get(room.code) !== room) return;
    this.rooms.delete(room.code);
    room.destroy();
    this.log.info(`room ${room.code} closed (${this.rooms.size} open)`);
  }

  /** Server shutdown: every room goes at once. */
  destroyAll() {
    for (const room of [...this.rooms.values()]) this.destroyRoom(room);
  }

  /**
   * May this connection open one more room? Checks the rooms its address
   * already has open, the creation rate and the room cap (on a full server an
   * abandoned lobby makes way); sends the error itself.
   * Guided rooms are counted apart (MAX_GUIDED_ROOMS for the whole server): they never use up an address's
   * MAX_ROOMS_PER_ADDRESS, and opening one is not limited by it.
   * @param {boolean} [quiet] a newcomer's guided (or fresh recruit) room, which has a fallback (ordinary Quick Play): a refusal sends
   *   nothing and counts no violation, and a full server is a refusal (no lobby is reclaimed for it)
   * @returns {boolean} false after an `error` was sent (quiet: false, nothing sent)
   */
  _mayCreate(conn, quiet = false) {
    if (conn.ip && !quiet) {
      let open = 0;
      for (const room of this.rooms.values()) if (room.ownerIp === conn.ip && !room.hostsGuided && !room.guidedNext) open++;
      if (open >= MAX_ROOMS_PER_ADDRESS) {
        conn.error(ERR.NOT_ALLOWED, `Your network already has ${MAX_ROOMS_PER_ADDRESS} rooms open on this server. Join one of them, or close one first.`);
        return false;
      }
    }
    if (quiet && this.rooms.size >= MAX_ROOMS) return false;
    if (!this._creations.take(conn, this.now())) {
      if (quiet) return false;
      conn.error(ERR.RATE_LIMIT, 'Too many rooms created. Wait a moment.');
      this._overBudget = true;
      return false;
    }
    if (this.rooms.size >= MAX_ROOMS && !this._reclaim()) {
      conn.error(ERR.SERVER_FULL);
      return false;
    }
    return true;
  }

  /**
   * The server is full: close the lobby that has been quiet the longest, if
   * one has been quiet long enough to count as abandoned. A room in a match,
   * between Quick Play matches or with anybody active is never touched.
   * @returns {boolean} true when a room was closed
   */
  _reclaim() {
    const now = this.now();
    let pick = null;
    for (const room of this.rooms.values()) {
      if (room.phase !== 'lobby' || now - room.lastActivityAt < RECLAIM_QUIET_MS) continue;
      if (!pick || room.lastActivityAt < pick.lastActivityAt) pick = room;
    }
    if (!pick) return false;
    pick.evictAll('idle', 'the server is full and this lobby was the quietest');
    return true;
  }

  /** Guided matches running now (their rooms' match not over): at most MAX_GUIDED_ROOMS. */
  _guidedRunning() {
    let n = 0;
    for (const room of this.rooms.values()) if (room.openMatch()?.guided) n++;
    return n;
  }

  /** Join-attempt rate limit; sends the error itself. @returns {boolean} true when the attempt may go on */
  _mayJoin(conn) {
    if (this._joins.take(conn, this.now())) return true;
    conn.error(ERR.RATE_LIMIT, 'Too many join attempts. Wait a moment.');
    this._overBudget = true;
    return false;
  }

  /** @returns {Room|undefined} the new room, or undefined after sending an `error` */
  create(conn, msg) {
    if (conn.roomCode) return conn.error(ERR.ALREADY_IN_ROOM);
    const name = sanitizeName(msg.name);
    if (!name) return conn.error(ERR.NAME_INVALID);
    const result = applyRoomSettings(defaultRoomSettings(defaultMapId()), msg.settings || {}, availableMapIds());
    if (!result.ok) return conn.error(ERR.BAD_SETTINGS, `Invalid room settings (${result.error}).`);
    if (result.settings.mode === 'zombies' && process.env.ENABLE_GRAVEYARD !== '1') return conn.error(ERR.NOT_ALLOWED, 'Graveyard is not enabled on this server.');
    if (!this._mayCreate(conn)) return undefined;
    const room = this._newRoom(result.settings);
    room.ownerIp = conn.ip || '';
    this.log.info(`room ${room.code} opened by "${name}" (${result.settings.mode} on ${result.settings.mapId}, ${result.settings.isPublic ? 'public' : 'private'}; ${this.rooms.size} open)`);
    room.addHuman(conn, name, msg.loadout);
    return room;
  }

  /** @returns {Room|undefined} */
  join(conn, msg) {
    if (conn.roomCode) return conn.error(ERR.ALREADY_IN_ROOM);
    const name = sanitizeName(msg.name);
    if (!name) return conn.error(ERR.NAME_INVALID);
    // Every attempt counts, found or not: hopping in and out of a room and guessing codes are both throttled.
    if (!this._mayJoin(conn)) return undefined;
    const code = normalizeRoomCode(msg.code);
    const room = code ? this.rooms.get(code) : null;
    if (!room) return conn.error(ERR.ROOM_NOT_FOUND);
    // A same-identity rejoin (Tier 2.6): the held seat rebinds before any full/bar refusal —
    // the seat was never released, so nothing about it can refuse.
    const held = room.findSuspended(rejoinKey(conn));
    if (held) {
      room.rebind(held, conn);
      return room;
    }
    // Spectating (Tier 2.6): outside the playing cap, inside its own — every other refusal
    // (barred, guided, finished) still applies exactly as for a player.
    if (msg.spectator === true) {
      const refusal = room.joinError(conn);
      if (refusal && refusal.code !== ERR.ROOM_FULL) return conn.error(refusal.code, refusal.message);
      // Public rooms take watchers only up to the pre-round. Past it (openMatch is LOADING..LIVE;
      // POST is finished and refused by joinError above) a bodiless viewer gets every PVS row, so
      // a code holder could watch the match unseen. Private rooms stay open to their code holders.
      const match = room.openMatch();
      if (room.settings.isPublic && match && match.phase > PHASE.PREROUND) {
        return conn.error(ERR.NOT_ALLOWED, 'Spectating is closed while this public match is live. Join as a player or wait for the next match.');
      }
      if (room.spectatorCount() >= MAX_SPECTATORS) return conn.error(ERR.NOT_ALLOWED, 'Spectator seats are full in this room.');
      if (!room.addHuman(conn, name, msg.loadout, { spectator: true })) return conn.error(ERR.ROOM_FULL);
      return room;
    }
    const refusal = room.joinError(conn);
    if (refusal) return conn.error(refusal.code, refusal.message);
    if (!room.addHuman(conn, name, msg.loadout)) return conn.error(ERR.ROOM_FULL);
    return room;
  }

  /**
   * The public match Quick Play seats a player in, among those that are loading, in their pre-round
   * or live and have a seat for this connection: the one whose humans' average hidden rating is
   * closest to this player's (in RATING.BAND steps), then the one with the most humans playing it
   * (players still on a summary in that room do not count), then the oldest (rating.js pickMatch).
   * With no rating known it is the most humans, as before. Never a room in its lobby (it waits for a
   * host), on its summary (its match is over), or playing a newcomer's guided match. Nobody waits for
   * a closer match: any seat is better than none.
   * Each Quick Play pool keeps to itself: one per mode (6.4), so a mode's seats are only in that
   * mode's matches.
   * @param {any} conn @param {Room|null} [skip] a room not to consider (the one being left)
   * @param {string} [pool] the mode of the pool: 'tdm' (Classic) unless the caller asks for another
   * @returns {Room|null}
   */
  _openPublicMatch(conn, skip = null, pool = 'tdm') {
    const rooms = [];
    const candidates = [];
    const squad = normalizeSquadCode(conn.squad);
    for (const room of this.rooms.values()) {
      const match = room.openMatch();
      if (room === skip || !room.settings.isPublic || !match || match.guided || !room.hasHumanSlot() || room.joinError(conn)) continue;
      // One pool per mode (2026-12-06): a mode's pool seats nobody in another mode's match.
      if (room.settings.mode !== pool) continue;
      rooms.push(room);
      // A squad match (6.1): flagged with this squad when it was opened, or a human in it carries
      // the code on their connection. pickMatch prefers it over every closer-rated stranger match.
      const squadMate = !!squad && (room.squad === squad || [...room.players.values()].some((p) => !p.isBot && p.conn && normalizeSquadCode(p.conn.squad) === squad));
      candidates.push({ avg: room.humanRating(), humans: room.playingCount(), squad: squadMate });
    }
    const at = pickMatch(candidates, conn.skill ? conn.skill.rating : null);
    return at >= 0 ? rooms[at] : null;
  }

  /**
   * The squad code a Quick Play / PLAY AGAIN carries (6.1), kept on the connection for the session
   * (`conn.squad`): a valid code replaces the kept one, an absent field keeps it (PLAY AGAIN from a
   * summary sends none), and garbage is ignored, never fatal.
   * @param {any} conn @param {any} msg @returns {string|null} the connection's squad code
   */
  _squad(conn, msg) {
    if (msg && msg.squad !== undefined) {
      const code = normalizeSquadCode(msg.squad);
      if (code) conn.squad = code;
    }
    conn.squad = normalizeSquadCode(conn.squad);
    return conn.squad;
  }

  /** A shuffled competitive map, avoiding the map just played when another is healthy. */
  _quickPlayMap(avoid = '') {
    return this._mapBag.draw(avoid) || defaultMapId();
  }

  /**
   * Quick Play: straight into a public match that is loading, in its pre-round or live and has a
   * seat; when there is none, a fresh public room with bots whose match starts at once. Either way
   * the first `roomState` the player gets already says `match`, then `matchStart` (no lobby).
   * A profile the server knows is new (`conn.skill.matches` 0: no counted match yet) gets the guided
   * first match instead: a fresh room of its own, recruit bots only (6.1). The mode asked for is
   * honoured: a newcomer who picked Demolition gets a guided Demolition room, never a silent
   * Classic. Past the guided cap the newcomer still gets a fresh room of their own, recruit-clamped
   * but not guided (no guided slot held, others may join it), never a seat in somebody else's match.
   * `msg.mode` picks the pool (one per mode, 6.4): the mode asked for is that mode's own pool; no
   * mode (an older client) is the Classic pool.
   * @returns {Room|undefined}
   */
  quickPlay(conn, msg) {
    if (conn.roomCode) return conn.error(ERR.ALREADY_IN_ROOM);
    const name = sanitizeName(msg.name);
    if (!name) return conn.error(ERR.NAME_INVALID);
    if (!this._mayJoin(conn)) return undefined;
    this._squad(conn, msg);
    // The pool is the mode asked for; no mode (an older client) is Classic (CONTRACT 4.2).
    const requested = QUICK_PLAY_MODES.includes(msg.mode) ? msg.mode : 'tdm';
    const newcomer = !!conn.skill && conn.skill.matches === 0;
    const pool = requested;
    if (newcomer) {
      if (this._guidedRunning() < MAX_GUIDED_ROOMS) {
        // Its own guided room when one can be opened; a null (the cap was reached in the meantime, the
        // creation budget, a full server: nothing sent) falls through to the fresh recruit room below.
        const guided = this._openQuickRoom(conn, name, msg.loadout, '', true, pool);
        if (guided !== null) return guided;
      }
      // Guided full: a fresh recruit-clamped room of their own instead of a public seat, so the
      // recruit-only guarantee holds past the cap. Only when even that cannot be opened (nothing
      // sent, quiet) does ordinary Quick Play seat them, rather than strand them.
      const fresh = this._openQuickRoom(conn, name, msg.loadout, '', false, pool, true);
      if (fresh !== null) return fresh;
    }
    const best = this._openPublicMatch(conn, null, pool);
    if (best && best.addHuman(conn, name, msg.loadout)) return best;
    return this._openQuickRoom(conn, name, msg.loadout, '', false, pool);
  }

  /**
   * A new public room with QUICK_PLAY_BOTS bots, its match started at once. A match that cannot
   * start leaves nobody seated: the room closes again and the player gets the error.
   * @param {string} [avoid] the map the player just played
   * @param {boolean} [guided] a new profile's guided first match, still on the shared shuffled rotation
   * @param {string} [pool] the mode of the new room, with that mode's default score limit
   * @param {boolean} [recruit] a newcomer's fresh room past the guided cap: recruit bots forced (the
   *   room setting, and the rating the bots are aimed from clamped while they are seated), but no
   *   guided flag, so it holds no guided slot and others may join it
   * @returns {Room|undefined|null} null: a guided/recruit room that could not be opened, nothing sent (the caller falls back)
   */
  _openQuickRoom(conn, name, loadout, avoid = '', guided = false, pool = 'tdm', recruit = false) {
    const quiet = guided || recruit;
    if (!this._mayCreate(conn, quiet)) return quiet ? null : undefined;
    // Every Quick Play room, guided first matches included, draws its map from the shared
    // shuffled bag (CONTRACT 4.2): a failed start returns the draw below. Graveyard has one map
    // and is private and botless, so it is resolved by applyRoomSettings (the lobby's rules) and
    // spends no competitive draw; every pool gets its mode's score and time defaults there too.
    const drawn = pool === 'zombies' ? null : this._quickPlayMap(avoid);
    const patch = pool === 'zombies'
      ? { mode: pool }
      : { mapId: drawn, mode: pool, botCount: QUICK_PLAY_BOTS, isPublic: true };
    if (recruit) patch.botDifficulty = 'recruit';
    const result = applyRoomSettings(defaultRoomSettings(defaultMapId()), patch, availableMapIds());
    if (!result.ok) {
      if (drawn) this._mapBag.putBack(drawn);
      conn.error(result.error.startsWith('mapId') ? ERR.MAP_UNAVAILABLE : ERR.BAD_SETTINGS, `Invalid room settings (${result.error}).`);
      return quiet ? null : undefined;
    }
    const room = this._newRoom(result.settings);
    room.quickPlay = true;
    // Flagged with the opener's squad (6.1) so followers land in this room, whoever opens it.
    room.squad = normalizeSquadCode(conn.squad);
    room.guidedNext = guided;
    room.ownerIp = conn.ip || '';
    this.log.info(`room ${room.code} opened by "${name}" through Quick Play (${this.rooms.size} open)`);
    // The recruit clamp without the guided flag: while the newcomer is seated and the bots are aimed
    // (startMatch), their rating reads at most the recruit mark, whatever a merge left behind it;
    // restored the moment the match is seated (their real rating is never written).
    const skill = recruit && conn.skill ? conn.skill : null;
    let record;
    let err;
    if (skill) conn.skill = { ...skill, rating: Math.min(skill.rating, BOT_RATING.recruit) };
    try {
      record = room.addHuman(conn, name, loadout, { starting: true });
      err = record ? room.startMatch(record.id) : { code: ERR.SERVER_FULL, message: undefined };
    } finally {
      if (skill) conn.skill = skill;
    }
    if (err) {
      if (drawn) this._mapBag.putBack(drawn);
      if (record) room.removePlayer(record.id, 'left');
      if (!room.destroyed) this.destroyRoom(room);
      conn.error(err.code, err.message);
      return undefined;
    }
    return room;
  }

  /**
   * PLAY AGAIN. Out of any room: a Quick Play. On a public summary: this player alone moves on, and
   * keeps their rivals where it can: the room's own next match when it is under way; else another
   * public match with a seat; else the room's next match starts now, with the bots (nobody else on
   * their summary is moved). In a private room: not the summary's action (BACK TO ROOM is).
   */
  _playAgain(conn, msg) {
    // PLAY AGAIN keeps the squad (6.1): a code it carries replaces the kept one; none keeps it, so
    // the group reforms in this room's next match or in a mate's public match below.
    this._squad(conn, msg);
    const room = conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (!room) {
      this.quickPlay(conn, msg);
      return;
    }
    const id = conn.playerId;
    const record = room.players.get(id);
    if (!room.settings.isPublic) {
      conn.error(ERR.NOT_ALLOWED, 'Use Back to room: the host starts the next match from the room.');
      return;
    }
    // Already back in a match (a repeated press): nothing to do.
    if (!record || !record.onSummary) return;
    if (!this._mayJoin(conn)) return;
    room.touch(id);
    const name = sanitizeName(msg.name) || record.name;
    const loadout = msg.loadout || record.loadout;
    if (!room.openMatch()) {
      // PLAY AGAIN stays in the pool it was played in (a Demolition summary finds another Demolition match).
      const pool = QUICK_PLAY_MODES.includes(room.settings.mode) ? room.settings.mode : 'tdm';
      const other = this._openPublicMatch(conn, room, pool);
      if (other) {
        const played = room.settings.mapId;
        room.removePlayer(id, 'left');
        if (other.addHuman(conn, name, loadout)) return;
        this._openQuickRoom(conn, name, loadout, played, false, pool);
        return;
      }
    }
    if (msg.loadout) room.setLoadout(id, msg.loadout);
    const err = room.playNext(id);
    if (err) conn.error(err.code, err.message);
  }

  /** A socket's lobby card changed (sign-in, equip): re-send its room. */
  refreshPlayer(conn) {
    const room = conn && conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (room && !room.destroyed) room.broadcastState();
  }

  /**
   * Leave the current room. A dropped socket mid-match holds its seat for a same-identity
   * rejoin (Tier 2.6, room.suspend) unless `force` — an explicit leave, an abuse strike.
   * @param {any} conn @param {boolean} [force]
   */
  leave(conn, force = false) {
    const room = conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (!room) {
      conn.roomCode = null;
      conn.playerId = 0;
      conn.pingGrace = null;
      return;
    }
    if (!force && room.suspend(conn)) return;
    room.removePlayer(conn.playerId, 'left');
  }

  /**
   * Route one decoded, validated client message (everything except hello / ping).
   * @returns {boolean} false when the message counts as an abuse violation: an input
   *   sequence gap, or a room / join request beyond its rate limit (the `error` for
   *   those was already sent)
   */
  handle(conn, msg) {
    switch (msg.t) {
      case C2S.CREATE_ROOM:
      case C2S.JOIN_ROOM:
      case C2S.QUICK_PLAY:
        this._overBudget = false;
        if (msg.t === C2S.CREATE_ROOM) this.create(conn, msg);
        else if (msg.t === C2S.JOIN_ROOM) this.join(conn, msg);
        else this.quickPlay(conn, msg);
        return !this._overBudget;
      case C2S.LEAVE_ROOM:
        this.leave(conn, true);
        return true;
      case C2S.EQUIP:
      case C2S.SAVE_LOADOUT: {
        // Account requests: they work in a room and outside one (the profile screen).
        const accounts = this.accounts;
        const err = !accounts
          ? { code: ERR.NOT_ALLOWED, message: 'Accounts are not available on this server.' }
          : msg.t === C2S.EQUIP
            ? accounts.equip(conn.identity, msg.kind, msg.id)
            : accounts.saveLoadout(conn.identity, msg.slot, msg.loadout);
        if (err) conn.error(err.code, err.message);
        return true;
      }
      case C2S.PLAY_AGAIN:
        this._overBudget = false;
        this._playAgain(conn, msg);
        return !this._overBudget;
      default:
    }
    const room = conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (!room) {
      // Input (or a respawn hold) still in flight after leaving is not an error worth a toast.
      if (msg.t !== C2S.INPUT && msg.t !== C2S.LOADED && msg.t !== C2S.HOLD_RESPAWN) conn.error(ERR.NOT_IN_ROOM);
      return true;
    }
    const id = conn.playerId;
    let err = null;
    if (msg.t !== C2S.INPUT) room.touch(id);
    switch (msg.t) {
      case C2S.INPUT:
        return !room.match || room.match.onInput(id, msg.cmds, msg.ack);
      case C2S.SET_TEAM:
        err = room.setTeam(id, msg.team);
        break;
      case C2S.SET_LOADOUT:
        err = room.setLoadout(id, msg.loadout);
        break;
      case C2S.BUY:
        err = room.buy(id, msg.slot, msg.id);
        break;
      case C2S.HOLD_RESPAWN:
        room.holdRespawn(id, msg.on);
        break;
      case C2S.UPDATE_SETTINGS:
        err = room.updateSettings(id, msg.settings);
        break;
      case C2S.START_MATCH:
        err = room.startMatch(id);
        break;
      case C2S.KICK:
        err = room.kick(id, msg.id);
        break;
      case C2S.SET_READY:
        err = room.setReady(id, msg.ready);
        break;
      case C2S.BACK_TO_ROOM:
        err = room.backToRoom(id);
        break;
      case C2S.CHAT:
        err = room.chat(id, msg.text, msg.team);
        break;
      case C2S.CONTEXT_PING:
        err = room.contextPing(id, msg.x, msg.y, msg.z);
        break;
      case C2S.VOICE: {
        // Team voice signalling (PROTOCOL 38): relayed to the named teammate only, by the
        // rules in voiceRelay.js (same team, the 6-human mesh cap, silent stale targets).
        const roomVoice = !room.settings.isPublic && msg.data?.scope === 'room';
        const relay = relayVoice(room.players, id, msg, roomVoice);
        if (relay?.toId) room.players.get(relay.toId)?.conn?.sendMsg(S2C.VOICE, { from: id, kind: msg.kind, data: msg.data ?? null });
        else if (relay?.error) err = relay.error;
        break;
      }
      case C2S.VENDING_BUY: {
        const match = room.match;
        const p = match && match.mode.id === 'zombies' ? match.players.get(id) : null;
        const res = p && match.mode.id === 'zombies'
          ? buyVending(match, p, msg, conn)
          : { matchId: msg.matchId, requestId: msg.requestId, code: 'state', granted: '', scrap: 0 };
        conn.sendMsg(S2C.VENDING_RESULT, res);
        break;
      }
      case C2S.LOADED:
        // A stray LOADED (from a player who is not in the match, L5) changes nothing and sends nothing.
        if (room.match && room.players.get(id)?.loaded === false && room.match.onLoaded(id)) {
          room.broadcastState();
          // In the match now: the funnel's first or second start (6.7 "Funnel counters").
          if (this.accounts) this.accounts.noteMatchStart(conn);
        }
        break;
      default:
        conn.error(ERR.BAD_MESSAGE);
    }
    if (err) conn.error(err.code, err.message);
    return true;
  }

  /**
   * Advance every running match to `now`. A stall drops the backlog: time is
   * skipped, ticks are not, so no match clock ever lags the server clock by a
   * tick (invariant: 0 <= now - match.time < TICK_MS after every pump).
   * @param {number} [now] server ms (tests drive this with synthetic times)
   */
  pump(now = this.now()) {
    if (now - this.loopTime > 5 * TICK_MS) this.loopTime = now - 5 * TICK_MS;
    while (now - this.loopTime >= TICK_MS) {
      this.loopTime += TICK_MS;
      for (const room of this.rooms.values()) {
        const match = room.match;
        // A finished match (a public summary) is never stepped: nothing in it moves any more.
        if (!match || match.ended) continue;
        try {
          // The other half of the spectator gate: a public pre-round that ends this tick closes
          // its watcher seats before the live snapshot goes out, so the fail-open spectator feed
          // cannot outlive it.
          if (match.phase === PHASE.PREROUND && this.loopTime >= match.phaseEndsAt) room.closeSpectators();
          match.step(this.loopTime);
          room.stepFailures = 0;
        } catch (err) {
          // One line per match for the first failure, never one per tick.
          if (!room.stepErrorLogged) {
            room.stepErrorLogged = true;
            room.logError(`match #${match.matchId} step failed`, err);
          }
          if (++room.stepFailures >= MAX_STEP_FAILURES) room.abortMatch();
        }
      }
    }
    if (now - this._lastSlowTick >= SLOW_TICK_MS) {
      this._lastSlowTick = now;
      this._slowTick(now);
    }
  }

  /** Twice a second: room housekeeping, the day's peak of players, and every two seconds the lobby ping refresh. */
  _slowTick(now) {
    const refreshPings = now - this._lastPingRefresh >= PING_REFRESH_MS;
    if (refreshPings) this._lastPingRefresh = now;
    if (this.accounts) {
      // The funnel's peaks: every human seated in a room, and those on CrazyGames sockets (6.7).
      let humans = 0;
      let portal = 0;
      for (const room of this.rooms.values()) {
        for (const p of room.players.values()) {
          if (p.isBot) continue;
          humans++;
          if (fromPortal(p.conn)) portal++;
        }
      }
      this.accounts.notePlayers(humans, portal);
    }
    for (const room of this.rooms.values()) {
      try {
        room.tickSlow(now);
        if (!refreshPings || room.destroyed || room.phase !== 'lobby') continue;
        // Only re-send the lobby when a displayed ping actually moved.
        let changed = false;
        for (const p of room.players.values()) {
          if (p.conn && Math.abs((Math.round(p.conn.rtt) || 0) - (p.sentPing || 0)) >= 5) changed = true;
        }
        if (changed) room.broadcastState();
      } catch (err) {
        room.logError('housekeeping failed', err);
      }
    }
    if (refreshPings) {
      this._creations.prune(now);
      this._joins.prune(now);
    }
  }

  start() {
    if (this._timer) return;
    this.loopTime = this.now();
    this._timer = setInterval(() => this.pump(), PUMP_INTERVAL_MS);
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}
