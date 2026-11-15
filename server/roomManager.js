// All rooms plus the single loop that ticks every running match (CONTRACT
// 6.1). Also the entry point of every room request: create, join, Quick Play,
// leave, and the routing of in-room messages.

import { TICK_MS, ERR, PHASE } from '../shared/constants.js';
import {
  C2S, sanitizeName, normalizeRoomCode, generateRoomCode, defaultRoomSettings, applyRoomSettings,
} from '../shared/protocol.js';
import { availableMapIds, defaultMapId } from '../shared/maps/index.js';
import { serverNow } from './clock.js';
import { SILENT_LOG } from './log.js';
import { RequestBudget } from './limits.js';
import { Room } from './room.js';

export const MAX_ROOMS = 64;
/** Rooms one remote address may have open at once (addresses the server cannot tell apart are not counted). */
export const MAX_ROOMS_PER_ADDRESS = 4;
/** On a full server a lobby nobody has touched for this long makes way for a new room. */
export const RECLAIM_QUIET_MS = 120000;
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

export class RoomManager {
  /**
   * @param {{now?: () => number, bots?: any, log?: import('./log.js').Logger, random?: () => number}} [opts]
   *   bots = the module loaded at boot, or null; random seeds matches and room codes (tests inject a seeded one)
   */
  constructor({ now = serverNow, bots = null, log = SILENT_LOG, random = Math.random, accounts = null } = {}) {
    this.now = now;
    this.bots = bots;
    this.log = log;
    this.random = random;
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
   * @returns {boolean} false after an `error` was sent
   */
  _mayCreate(conn) {
    if (conn.ip) {
      let open = 0;
      for (const room of this.rooms.values()) if (room.ownerIp === conn.ip) open++;
      if (open >= MAX_ROOMS_PER_ADDRESS) {
        conn.error(ERR.NOT_ALLOWED, `Your network already has ${MAX_ROOMS_PER_ADDRESS} rooms open on this server. Join one of them, or close one first.`);
        return false;
      }
    }
    if (!this._creations.take(conn, this.now())) {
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
      if (room.phase !== 'lobby' || room.autoStartAt || now - room.lastActivityAt < RECLAIM_QUIET_MS) continue;
      if (!pick || room.lastActivityAt < pick.lastActivityAt) pick = room;
    }
    if (!pick) return false;
    pick.evictAll('idle', 'the server is full and this lobby was the quietest');
    return true;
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
    const refusal = room.joinError(conn);
    if (refusal) return conn.error(refusal.code, refusal.message);
    if (!room.addHuman(conn, name, msg.loadout)) return conn.error(ERR.ROOM_FULL);
    return room;
  }

  /**
   * Quick Play: the public room with the most humans that can seat one more,
   * taking a room that is playing (the newcomer is in the match at once)
   * before one that is on its end screen or between matches; when no public
   * room has a seat, a fresh one with bots whose match starts immediately.
   * @returns {Room|undefined}
   */
  quickPlay(conn, msg) {
    if (conn.roomCode) return conn.error(ERR.ALREADY_IN_ROOM);
    const name = sanitizeName(msg.name);
    if (!name) return conn.error(ERR.NAME_INVALID);
    if (!this._mayJoin(conn)) return undefined;
    let best = null;
    let bestRank = -1;
    for (const room of this.rooms.values()) {
      if (!room.settings.isPublic || !room.hasHumanSlot() || room.joinError(conn)) continue;
      // A room sitting in its lobby waits for its host (rooms never start by
      // themselves): Quick Play must never park a player there, it opens a
      // fresh room that plays at once instead.
      if (!room.match) continue;
      // Playing now beats a room on its end screen (the newcomer plays the next match).
      const playing = !room.match.ended && room.match.phase !== PHASE.POST;
      const rank = (playing ? 200 : 100) + room.humanCount();
      if (rank > bestRank) {
        best = room;
        bestRank = rank;
      }
    }
    if (best && best.addHuman(conn, name, msg.loadout)) return best;
    if (!this._mayCreate(conn)) return undefined;
    const room = this._newRoom({ ...defaultRoomSettings(defaultMapId()), botCount: QUICK_PLAY_BOTS, isPublic: true });
    room.autoStart = true;
    room.ownerIp = conn.ip || '';
    this.log.info(`room ${room.code} opened by "${name}" through Quick Play (${this.rooms.size} open)`);
    const record = room.addHuman(conn, name, msg.loadout);
    if (record) {
      const err = room.startMatch(record.id);
      if (err) conn.error(err.code, err.message);
    }
    return room;
  }

  /**
   * PLAY AGAIN: in a room, Room.playAgain (counted like opening a room, since a public room
   * restarts for everyone); out of any room, a Quick Play.
   */
  _playAgain(conn, msg) {
    const room = conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (!room) {
      this.quickPlay(conn, msg);
      return;
    }
    if (!this._creations.take(conn, this.now())) {
      conn.error(ERR.RATE_LIMIT, 'Too many requests. Wait a moment.');
      this._overBudget = true;
      return;
    }
    room.touch();
    if (msg.loadout) room.setLoadout(conn.playerId, msg.loadout);
    const err = room.playAgain(conn.playerId);
    if (err) conn.error(err.code, err.message);
  }

  /** A socket's lobby card changed (sign-in, equip): re-send its room. */
  refreshPlayer(conn) {
    const room = conn && conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (room && !room.destroyed) room.broadcastState();
  }

  /** Leave the current room (also called when a socket closes). */
  leave(conn) {
    const room = conn.roomCode ? this.rooms.get(conn.roomCode) : null;
    if (!room) {
      conn.roomCode = null;
      conn.playerId = 0;
      conn.pingGrace = null;
      return;
    }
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
        this.leave(conn);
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
      // Input that is still in flight after leaving is not an error worth a toast.
      if (msg.t !== C2S.INPUT && msg.t !== C2S.LOADED) conn.error(ERR.NOT_IN_ROOM);
      return true;
    }
    const id = conn.playerId;
    let err = null;
    if (msg.t !== C2S.INPUT) room.touch();
    switch (msg.t) {
      case C2S.INPUT:
        return !room.match || room.match.onInput(id, msg.cmds);
      case C2S.SET_TEAM:
        err = room.setTeam(id, msg.team);
        break;
      case C2S.SET_LOADOUT:
        err = room.setLoadout(id, msg.loadout);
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
      case C2S.CHAT:
        err = room.chat(id, msg.text, msg.team);
        break;
      case C2S.LOADED:
        // A stray LOADED (a player sitting the match out, L5) changes nothing and sends nothing.
        if (room.match && room.players.get(id)?.loaded === false && room.match.onLoaded(id)) room.broadcastState();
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
        if (!match) continue;
        try {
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

  /** Twice a second: room housekeeping, and every two seconds the lobby ping refresh. */
  _slowTick(now) {
    const refreshPings = now - this._lastPingRefresh >= PING_REFRESH_MS;
    if (refreshPings) this._lastPingRefresh = now;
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
