// One room: roster, host, settings, teams, bots, chat and the match lifecycle
// (CONTRACT 4.2, 6.1). Request methods return null on success or
// { code, message } for the caller to send as an `error`.
//
// Nothing here moves a player on a timer: when a match ends, everyone who
// played it is on their summary (`onSummary`) until they choose. A private room
// is back in its lobby at once; a public one keeps its finished match until one
// of its players plays again. A player on their summary is never put into a
// match by anybody else.

import { maxPlayersFor, TEAM, PHASE, ERR, SUMMARY_IDLE_MS } from '../shared/constants.js';
import { S2C, encode, applyRoomSettings, sanitizeChat } from '../shared/protocol.js';
import { sanitizeLoadout } from '../shared/loadouts.js';
import { availableMapIds, getMap, isMapAvailable, selectableMaps } from '../shared/maps/index.js';
import { createMapBag } from './mapBag.js';
import { resetForSpawn, reequipInPlace } from '../shared/playerState.js';
import { swapOpen } from './spawnSwap.js';
import { hasEconomy } from '../shared/economy.js';
import { buyItem, sendLedger } from './economy.js';
import { Match } from './match.js';
import { rebaseCmdQueue } from '../shared/cmdQueue.js';
import { resolveContextPing } from './matchPlayers.js';
import { buildMatchReport } from './matchReport.js';
import { IdPool, BarList, JoinNotices } from './roomAccess.js';
import { botToRemove, balanceBots, syncBots } from './roomBots.js';
import { classic } from './modes/classic.js';
import { deathmatch } from './modes/deathmatch.js';
import { demolition } from './modes/demolition.js';
import { stronghold } from './modes/stronghold.js';
import { zombies } from './modes/zombies.js';
import { meanRating } from './accounts/rating.js';
import { randomInt } from 'node:crypto';

/** Unanswered pings (2 s apart) tolerated from a player in a room, and while it loads a match map. */
const ROOM_PING_MISSES = 15;
const LOADING_PING_MISSES = 30;

const MODES = { tdm: classic, ffa: deathmatch, bomb: demolition, sitehold: stronghold, zombies };
/** A lobby nobody has touched for this long is closed and its players sent back to the menu. */
export const LOBBY_IDLE_MS = 15 * 60000;
/** How long a dropped socket's seat is held mid-match for a same-identity rejoin (Tier 2.6). */
export const REJOIN_GRACE_MS = 45000;
/** Spectator seats beyond the playing cap (Tier 2.6): watchers, never bodies. */
export const MAX_SPECTATORS = 4;

/**
 * The rejoin key of a socket's bound identity (accounts Identity: an account by profile id,
 * else the guest id its token proved), or null when the socket has no identity to prove.
 * @param {any} conn
 * @returns {string|null}
 */
export function rejoinKey(conn) {
  const id = conn && conn.identity;
  if (!id) return null;
  if (id.profileId > 0) return `a:${id.profileId}`;
  return id.guestId ? `g:${id.guestId}` : null;
}
const fail = (code, message) => ({ code, message });
/** Lobby cards (6.7): a bot shows no level; a human without an account record is a level-1 guest. */
const BOT_CARD = Object.freeze({ level: 0, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: false });
const HUMAN_CARD = Object.freeze({ level: 1, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true });
const byId = (a, b) => a.id - b.id;

export class Room {
  /**
   * @param {import('./roomManager.js').RoomManager} manager
   * @param {string} code
   * @param {import('../shared/types.js').RoomSettings} settings
   */
  constructor(manager, code, settings) {
    this.manager = manager;
    this.code = code;
    this.hostId = 0;
    /** @type {'lobby'|'match'} */
    this.phase = 'lobby';
    this.settings = settings;
    /**
     * @type {Map<number, any>} id -> { id, name, team, isBot, loadout, conn, loaded, ready, onSummary }
     *   (+ private: seat, quiet, activeAt, summaryAt)
     */
    this.players = new Map();
    /** Arrival counter: the host's successor is whoever has been here longest. */
    this.seats = 0;
    /** @type {Match|null} */
    this.match = null;
    this.ids = new IdPool();
    this.bars = new BarList();
    this.notices = new JoinNotices();
    /** Counted address of whoever opened the room ('' = not counted). */
    this.ownerIp = '';
    /** Server ms of the last request from anyone in the room (joins and lobby actions, not match input). */
    this.lastActivityAt = manager.now();
    this.botNameCursor = Math.floor(manager.random() * 1000);
    /** Opened by Quick Play: its next match moves on to the next map, and its matches are matchmade (6.1, 6.5). */
    this.quickPlay = false;
    this._mapBag = createMapBag(manager.random, () => selectableMaps().map((m) => m.id));
    this._mapBag.reset(settings.mapId);
    /** The squad code this room was opened with (6.1), or null: Quick Play seats that squad here first. */
    this.squad = null;
    /** Set by the RoomManager for a new profile's first Quick Play: the next match is guided (taken by _begin). */
    this.guidedNext = false;
    this.matchesPlayed = 0;
    /** Consecutive failed match steps (RoomManager.pump stops a match that keeps throwing). */
    this.stepFailures = 0;
    this.stepErrorLogged = false;
    this.destroyed = false;
    /** The `botsJoining` value the last roomState broadcast carried; tickSlow re-sends once when it flips. */
    this._botsJoiningSent = false;
  }

  /** The RoomManager's clock (serverNow unless a test injected one). */
  now() {
    return this.manager.now();
  }

  get mode() {
    return MODES[this.settings.mode] || tdm;
  }

  /** One lifecycle line in the server log. */
  log(message) {
    this.manager.log?.info(`room ${this.code}: ${message}`);
  }

  logError(message, err) {
    if (this.manager.log) this.manager.log.error(`room ${this.code}: ${message}`, err);
    else console.error(`[room ${this.code}] ${message}`, err);
  }

  /** @returns {any[]} the human records */
  humans() {
    const out = [];
    for (const p of this.players.values()) if (!p.isBot) out.push(p);
    return out;
  }

  /** Playing humans: spectators watch from outside the cap and are not counted here. */
  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot && !p.spectator) n++;
    return n;
  }

  spectatorCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.spectator) n++;
    return n;
  }

  /** The humans back in the room (not on a summary): in a running match, those who play it. */
  playingCount() {
    return this.humanCount() - this.awayCount();
  }

  /**
   * The average hidden rating of the humans back in the room (not on a summary) whose rating the server
   * knows (`conn.skill`, 6.7); null when it knows none.
   * @returns {number|null}
   */
  humanRating() {
    const list = [];
    for (const p of this.players.values()) if (!p.isBot && !p.onSummary && p.conn && p.conn.skill) list.push(p.conn.skill.rating);
    return meanRating(list);
  }

  /** The humans still on a summary. */
  awayCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot && p.onSummary) n++;
    return n;
  }

  /** "2 humans, 5 bots" for the log. */
  _census() {
    const humans = this.humanCount();
    const bots = this.players.size - humans;
    return `${humans} human${humans === 1 ? '' : 's'}, ${bots} bot${bots === 1 ? '' : 's'}`;
  }

  /**
   * The room is playing, or is on the end screen of, a newcomer's guided match. Such a room is counted
   * apart from its address's rooms (RoomManager), and nobody joins it by its code.
   */
  get hostsGuided() {
    return !!this.match && this.match.guided;
  }

  /** How many players this room seats: the mode's own shape (five a side is ten players, 6.10). */
  maxPlayers() {
    return maxPlayersFor(this.settings.mode);
  }

  /** True when another human can be seated (a free slot, or a bot that can make room) and an id is left. */
  hasHumanSlot() {
    return !this.destroyed && !this.finished && this.ids.available > 0 && this.humanCount() < this.maxPlayers();
  }

  /**
   * A public room whose match is over and that has not started another: its players are on their
   * summaries. Nobody can join it; its next match starts when one of them plays again.
   */
  get finished() {
    return this.phase === 'match' && !!this.match && this.match.phase === PHASE.POST;
  }

  /**
   * Why this connection cannot be seated right now, in words the player can
   * act on; null when `addHuman` will succeed.
   * @param {import('./connection.js').Connection} conn
   * @returns {{code: string, message?: string}|null}
   */
  joinError(conn) {
    if (this.bars.isBarred(conn, this.now())) return fail(ERR.NOT_ALLOWED, 'The host removed you from this room. Try again in a few minutes.');
    if (this.finished) return fail(ERR.NOT_ALLOWED, 'That match has ended. Press Play to find another.');
    if (this.openMatch()?.guided) return fail(ERR.NOT_ALLOWED, "That's a new player's first match. Press Play to find another.");
    if (this.humanCount() >= this.maxPlayers()) return fail(ERR.ROOM_FULL);
    // Only a match with hundreds of arrivals gets here; the ids come back when it ends.
    if (this.ids.available === 0) return fail(ERR.NOT_ALLOWED, 'This room takes no new players until its match ends.');
    return null;
  }

  /**
   * Somebody in the room did something: the lobby is not abandoned, and that player is not idle on
   * a summary. @param {number} [id] who
   */
  touch(id = 0) {
    const now = this.now();
    this.lastActivityAt = now;
    const p = id ? this.players.get(id) : null;
    if (p) p.activeAt = now;
  }

  // ------------------------------------------------------------- roster ---
  uniqueName(name) {
    const taken = new Set();
    for (const p of this.players.values()) taken.add(p.name.toLowerCase());
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; n < 100; n++) {
      const candidate = `${name.slice(0, 13)} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return name;
  }

  teamSize(team) {
    let n = 0;
    // A player on their summary is not on the field (the bots fill in for them).
    for (const p of this.players.values()) if (p.team === team && !p.onSummary) n++;
    return n;
  }

  /** The running match while it still takes players (not during the end screen). */
  openMatch() {
    return this.match && !this.match.ended && this.match.phase !== PHASE.POST ? this.match : null;
  }

  /** Take a player out of the roster and the match; its id goes back to the pool. */
  drop(id) {
    if (!this.players.delete(id)) return;
    // An id the running match has seen stays out of circulation until that match is over.
    const seen = !!this.match && this.match.players.has(id);
    this.match?.removePlayer(id);
    this.ids.release(id, seen);
  }

  /**
   * @param {import('./connection.js').Connection} conn
   * @param {string} name a sanitised callsign
   * @param {any} loadout
   * @param {{starting?: boolean}} [opts] starting: the caller starts the room's first match at once
   *   and the room goes out then (a Quick Play never sees a lobby on its way in)
   * @returns {any|null} the new player record, or null when the room cannot seat this
   *   connection (full of humans; `joinError` gives the other reasons)
   */
  addHuman(conn, name, loadout, { starting = false, spectator = false } = {}) {
    const now = this.now();
    if (this.destroyed || this.finished || this.ids.available === 0 || this.bars.isBarred(conn, now)) return null;
    if (!spectator && this.players.size - this.spectatorCount() >= this.maxPlayers()) {
      const bot = botToRemove(this);
      if (!bot) return null;
      this.drop(bot.id);
    }
    const first = this.players.size === 0 && !this.hostId;
    // A connection that hops in and out is announced once, not every time.
    const announce = !first && this.notices.announce(conn, now);
    const record = {
      id: this.ids.take(), name: this.uniqueName(name), team: TEAM.NONE, isBot: false, spectator: !!spectator, loadout: sanitizeLoadout(loadout), conn, loaded: false,
      ready: false, onSummary: false, seat: this.seats++, quiet: !first && !announce, activeAt: now, summaryAt: 0, goneAt: 0, identityKey: null,
    };
    this.players.set(record.id, record);
    record.team = spectator ? TEAM.NONE : this.mode.assignTeam(this, record);
    conn.roomCode = this.code;
    conn.playerId = record.id;
    conn.name = record.name;
    // A player in a room is not dropped for a frozen page as quickly as a bare
    // socket: 30 s, and 60 s while loading a match map.
    conn.pingGrace = () => (this.phase === 'match' && !record.loaded ? LOADING_PING_MISSES : ROOM_PING_MISSES);
    if (!this.hostId) this.hostId = record.id;
    this.lastActivityAt = now;
    this.syncBots();
    // Seated in a running match first; then the roster goes out, and the match start after it.
    const match = this.openMatch();
    if (match) match.addPlayer(record);
    if (!starting) this.broadcastState();
    if (match) conn.sendMsg(S2C.MATCH_START, { match: match.getInfo() });
    if (announce) this.systemChat(`${record.name} joined`);
    this.log(`"${record.name}" joined as #${record.id} (${this._census()})`);
    return record;
  }

  /**
   * @param {number} id
   * @param {'left'|'host'|'idle'|'server'|'summary'|'bot'} [reason] host / idle / server / summary tell the
   *   player it was sent away (summary: left on a public summary for SUMMARY_IDLE_MS)
   */
  removePlayer(id, reason = 'left') {
    const record = this.players.get(id);
    if (!record) return;
    this.drop(id);
    if (record.conn) {
      record.conn.roomCode = null;
      record.conn.playerId = 0;
      record.conn.pingGrace = null;
      if (reason === 'host' || reason === 'idle' || reason === 'server' || reason === 'summary') record.conn.sendMsg(S2C.KICKED, { reason });
    }
    if (!record.isBot) this.log(`"${record.name}" ${reason === 'left' ? 'left' : `removed (${reason})`}`);
    if (this.humanCount() === 0) {
      this.manager.destroyRoom(this);
      return;
    }
    if (!record.isBot) {
      if (reason === 'host') this.systemChat(`${record.name} was removed by the host`);
      else if (reason === 'idle') this.systemChat(`${record.name} was removed for inactivity`);
      else if (!record.quiet) this.systemChat(`${record.name} left`);
    }
    if (id === this.hostId) {
      // The human who has been in the room longest (the lowest id, as long as ids are not being
      // recycled), preferring one who is back in it: a host still on a summary cannot start anything.
      let next = null;
      const better = (p) => !next || (!!next.onSummary !== !!p.onSummary ? !p.onSummary : p.seat < next.seat);
      for (const p of this.players.values()) if (!p.isBot && better(p)) next = p;
      this.hostId = next.id;
      this.systemChat(`${next.name} is now the host`);
      this.log(`"${next.name}" is now the host`);
    }
    if (!record.isBot) this._stopIfDeserted();
    this.syncBots();
    this.broadcastState();
  }

  /**
   * A public match closes the watcher seats its loading or pre-round took (the seat gate in
   * RoomManager.join refuses new ones from LIVE on): a bodiless viewer is fed every PVS row, so a
   * code holder must not be able to sit one out once the match is live. A private room keeps its
   * watchers. Removed the way any seat the server takes is told.
   */
  closeSpectators() {
    if (!this.settings.isPublic) return;
    for (const p of [...this.players.values()]) {
      if (this.destroyed) return;
      if (p.spectator) this.removePlayer(p.id, 'server');
    }
  }

  /**
   * A socket dropped mid-match (Tier 2.6): the seat is held — roster place, team and match
   * entity — for REJOIN_GRACE_MS, so the client's automatic reconnect can rebind the same
   * identity to it (findSuspended/rebind) instead of dumping the player to the menu. Only a
   * running match with a provable identity holds; lobby seats, summary seats and explicit
   * leaves (the manager forces those) release at once. The held entity idles (no socket, no
   * input) until it is rebound or the grace expires in tickSlow.
   * @param {any} conn @returns {boolean} whether the seat was held
   */
  suspend(conn) {
    const record = this.players.get(conn.playerId);
    if (!record || record.isBot || record.onSummary || !this.openMatch()) return false;
    const key = rejoinKey(conn);
    if (!key) return false;
    record.identityKey = key;
    record.goneAt = this.now();
    record.conn = null;
    conn.roomCode = null;
    conn.playerId = 0;
    conn.pingGrace = null;
    this.log(`"${record.name}" dropped — seat held for a rejoin`);
    return true;
  }

  /** The held seat of an identity in this room's running match, if any (Tier 2.6). */
  findSuspended(key) {
    if (!key || !this.openMatch()) return null;
    for (const p of this.players.values()) {
      if (!p.isBot && p.goneAt > 0 && p.identityKey === key) return p;
    }
    return null;
  }

  /** Rebind a held seat to a reconnected socket (Tier 2.6): same id, team and match entity. */
  rebind(record, conn) {
    record.conn = conn;
    record.goneAt = 0;
    record.identityKey = null;
    conn.roomCode = this.code;
    conn.playerId = record.id;
    conn.pingGrace = () => (this.phase === 'match' && !record.loaded ? LOADING_PING_MISSES : ROOM_PING_MISSES);
    this.lastActivityAt = this.now();
    this.broadcastState();
    const match = this.openMatch();
    if (match) {
      // A rebind proves the player is back: restart its idle clock (and lift any warning),
      // or the stale stamp from before the drop removes it seconds after it rejoins.
      const mp = match.players.get(record.id);
      if (mp) {
        // INPUT in flight on the dead socket is lost, but the client's seq has
        // already advanced past it: re-base the queue on this identity-proven
        // rebind or every later input gaps and the rejoined player is abuse-
        // closed for an honest drop (crowd CI 50575590350 player 3).
        rebaseCmdQueue(mp.cmdQueue);
        mp.lastInputChangeAt = match.time;
        if (mp.idleWarned) { mp.idleWarned = false; conn.sendMsg(S2C.IDLE_WARNING, { ms: 0 }); }
      }
      conn.sendMsg(S2C.MATCH_START, { match: match.getInfo() });
    }
    this.systemChat(`${record.name} rejoined`);
    this.log(`"${record.name}" rejoined as #${record.id}`);
    return record;
  }

  /**
   * A running match none of whose humans is left in it (the others are on their summaries) is played
   * by nobody: it stops instead of running bots for nobody to its time limit. It has no result and
   * sends nothing to the players on their summaries; a public room is finished again (its next match
   * starts on a PLAY AGAIN), a private one is back in its lobby.
   */
  _stopIfDeserted() {
    const match = this.openMatch();
    if (!match) return;
    for (const p of match.players.values()) if (!p.room.isBot) return;
    this.log(`match #${match.matchId} stopped: nobody is playing it`);
    if (this.settings.isPublic) {
      match.phase = PHASE.POST;
      match.finish();
    } else {
      this._toLobby();
    }
  }

  // ----------------------------------------------------------- requests ---
  setTeam(id, team) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    if (record.spectator) return fail(ERR.NOT_ALLOWED, 'Spectators do not pick a team.');
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'Teams are locked during a match.');
    if (!this.mode.hasTeams) return fail(ERR.NOT_ALLOWED, 'This mode has no teams.');
    if (this.mode.id !== 'zombies' && (team === TEAM.ALPHA || team === TEAM.BRAVO) && team !== record.team) {
      // Human balance cap (Tier 2.6): a pick may not leave the humans more than one apart —
      // no stacking a fuller side in the lobby. Bots re-balance after an allowed move.
      const other = team === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
      let mine = 0;
      let theirs = 0;
      for (const p of this.players.values()) {
        if (p === record || p.isBot || p.onSummary) continue;
        if (p.team === team) mine++;
        else if (p.team === other) theirs++;
      }
      if (mine + 1 > theirs + 1) return fail(ERR.NOT_ALLOWED, 'That side already has more players — teams stay within one of each other.');
    }
    record.team = this.mode.id === 'zombies' ? TEAM.ALPHA
      : team === TEAM.ALPHA || team === TEAM.BRAVO ? team : this.mode.assignTeam(this, record);
    balanceBots(this);
    this.broadcastState();
    return null;
  }

  setLoadout(id, loadout) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    // The kit is chosen in the lobby (the kit the player brings into the match) and nowhere else.
    // The economy (6.9): in an economy mode it is bought, not chosen - only a purchase changes it
    // once the match runs.
    //
    // The mode the match runs, not the room's setting: in a match the two are the same (the settings
    // are locked while a match runs), but the match is the authority on what is being played.
    const mode = this.match?.mode.id || this.settings.mode;
    if (hasEconomy(mode) && this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'The kit is bought, not chosen.');
    record.loadout = sanitizeLoadout(loadout);
    const match = this.match;
    const mp = match?.players.get(id);
    // The kit can still be chosen during the pre-round: re-equip in place.
    if (mp && mp.hasEntity && mp.state.alive && match.phase === PHASE.PREROUND) {
      const s = mp.state;
      resetForSpawn(s, s.x, s.y, s.z, s.yaw, record.loadout);
      mp.spawnedAt = match.time;
      match.emitSpawn(mp);
    } else if (mp && mp.hasEntity && mp.state.alive && match.phase === PHASE.LIVE) {
      // The spawn swap (CONTRACT 4.2): in the first SPAWN_SWAP_MS of a life the change re-equips the
      // body where it stands, at once (no spawn, no new protection, the window's end unmoved); after
      // that it waits for the next spawn. The sender is told which: the time still left, or 0.
      if (swapOpen(match, mp)) {
        reequipInPlace(mp.state, record.loadout);
        record.conn?.sendMsg(S2C.SPAWN_SWAP, { ms: Math.max(1, Math.ceil(mp.swapUntil - match.time)) });
      } else {
        mp.swapUntil = 0;
        record.conn?.sendMsg(S2C.SPAWN_SWAP, { ms: 0 });
      }
    }
    this.broadcastState();
    return null;
  }

  /**
   * A purchase (CONTRACT 6.9): the pre-round is the buy phase. The item must be sold in that slot and
   * the balance must cover the difference between its price and what was paid for the item in that slot
   * in this buy phase - a swap that costs less refunds the difference. The balance and the kit move
   * together, so no sequence of purchases can mint credits, and the player is re-equipped where it
   * stands: everyone sees the new gun before the round opens.
   * @param {number} id @param {string} slot @param {string} itemId
   */
  buy(id, slot, itemId) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    const match = this.match;
    if (!match) return fail(ERR.NOT_ALLOWED, 'There is no match running.');
    if (!hasEconomy(match.mode.id)) return fail(ERR.NOT_ALLOWED, 'This mode has no economy.');
    const mp = match.players.get(id);
    if (!mp) return fail(ERR.NOT_IN_ROOM);
    // The buy window (6.9): the pre-round is the buy phase, the first seconds of a life are a
    // quick buy (the spawn swap window, which a loadout change used to own), and a dead player's
    // board is the kit for the life they are waiting for.
    const inPreRound = match.phase === PHASE.PREROUND;
    const swapping = !inPreRound && mp.hasEntity && mp.state.alive && swapOpen(match, mp);
    // A dead player's board is the kit for the life they are waiting for: while the round is live.
    const dead = !inPreRound && !swapping && match.phase === PHASE.LIVE && mp.hasEntity && !mp.state.alive;
    if (!inPreRound && !swapping && !dead) return fail(ERR.NOT_ALLOWED, 'The buy phase is over.');
    const result = buyItem(mp, slot, itemId);
    if (!result.ok) return fail(result.code, result.message);
    // The item already in that slot changes nothing: nothing is re-equipped and nothing is charged.
    if (!result.unchanged && mp.hasEntity && mp.state.alive) {
      if (swapping) {
        // In the swap window the kit changes where it stands, at once (the path a loadout change takes).
        reequipInPlace(mp.state, result.loadout);
      } else {
        const s = mp.state;
        resetForSpawn(s, s.x, s.y, s.z, s.yaw, result.loadout);
        mp.spawnedAt = match.time;
        match.emitSpawn(mp);
      }
    }
    sendLedger(mp);
    return null;
  }

  /**
   * A dead player on the loadout board holds its respawn (CONTRACT 9.12): honoured only while that
   * player is dead in a match, cleared at its spawn, and never past
   * RESPAWN_HOLD_MAX after the death (stepRegenAndRespawn). Anything else is ignored, without an error.
   * @param {number} id @param {boolean} on
   */
  holdRespawn(id, on) {
    const mp = this.match?.players.get(id);
    if (!mp || !mp.hasEntity) return;
    mp.holdRespawn = on === true && !mp.state.alive;
  }

  updateSettings(id, patch) {
    if (id !== this.hostId) return fail(ERR.NOT_HOST);
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'Settings are locked during a match.');
    const result = applyRoomSettings(this.settings, patch, availableMapIds());
    if (!result.ok) return fail(result.error.startsWith('mapId') ? ERR.MAP_UNAVAILABLE : ERR.BAD_SETTINGS, `Invalid room settings (${result.error}).`);
    if (result.settings.mode === 'zombies' && process.env.ENABLE_GRAVEYARD !== '1') return fail(ERR.NOT_ALLOWED, 'Graveyard is not enabled on this server.');
    // A public room has no BACK TO ROOM: the room keeps its kind while anyone is still on a summary
    // of it, so their way back stays the one their summary offers.
    if (result.settings.isPublic !== this.settings.isPublic && this.awayCount() > 0) {
      return fail(ERR.NOT_ALLOWED, 'Visibility can change once everyone is back from the results.');
    }
    const modeChanged = result.settings.mode !== this.settings.mode;
    this.settings = result.settings;
    if (modeChanged) this._reassignTeams();
    this.syncBots();
    this.broadcastState();
    return null;
  }

  /** A mode change: teams off in FFA; otherwise toss the first human, alternate, then add bots. */
  _reassignTeams() {
    const list = [...this.players.values()].sort(byId);
    if (this.mode.id === 'zombies') {
      for (const p of list) p.team = TEAM.ALPHA;
      return;
    }
    if (!this.mode.hasTeams) {
      for (const p of list) p.team = TEAM.NONE;
      return;
    }
    const humans = list.filter((p) => !p.isBot);
    const bots = list.filter((p) => p.isBot);
    const first = humans.length > 0 && this.manager.random() < 0.5 ? TEAM.ALPHA : TEAM.BRAVO;
    let a = 0;
    let b = 0;
    for (const p of humans) {
      p.team = (a + b) % 2 === 0 ? first : first === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
      if (p.team === TEAM.ALPHA) a++;
      else b++;
    }
    for (const p of bots) {
      p.team = a <= b ? TEAM.ALPHA : TEAM.BRAVO;
      if (p.team === TEAM.ALPHA) a++;
      else b++;
    }
  }

  /**
   * START (the host, from the lobby). The match takes every human who is back in the room, ready or
   * not; a player still on their summary stays there, out of it (BACK TO ROOM joins it later).
   */
  startMatch(id) {
    if (id !== this.hostId) return fail(ERR.NOT_HOST);
    if (this.finished) return fail(ERR.NOT_ALLOWED, 'This match is over. Press Play again for the next one.');
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'A match is already running.');
    // The host who starts a match plays it.
    const host = this.players.get(id);
    if (host) host.onSummary = false;
    return this._begin();
  }

  /**
   * READY / READY UP in the lobby: a word to the host, cleared for everyone when a match starts.
   * Anywhere else (a request that raced the start, m5; a summary) it changes nothing and sends nothing.
   * @param {number} id @param {boolean} ready
   */
  setReady(id, ready) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    if (this.phase !== 'lobby' || record.onSummary) return null;
    record.ready = !!ready;
    this.broadcastState();
    return null;
  }

  /**
   * BACK TO ROOM from a private room's summary: the player is back in the room as it is now, in its
   * lobby or, while the room plays a match, in that match (joining it like a newcomer).
   * @param {number} id
   */
  backToRoom(id) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    if (this.settings.isPublic) return fail(ERR.NOT_ALLOWED, 'A public match has no room to go back to. Press Play again.');
    if (!record.onSummary) return null;
    record.onSummary = false;
    this._joinRunning(record);
    return null;
  }

  /**
   * PLAY AGAIN in a public room, once the RoomManager found no better place: a player on their
   * summary joins the room's next match if it is under way, or starts it (with the bots, and without
   * anybody still on their summary). @param {number} id
   */
  playNext(id) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    if (!record.onSummary) return null;
    if (this.openMatch()) {
      record.onSummary = false;
      this._joinRunning(record);
      return null;
    }
    if (!this.finished) return null;
    record.onSummary = false;
    const mapId = this.settings.mapId;
    this._rotateQuickPlayMap();
    const err = this._begin();
    if (err) {
      // Nothing started: the draw is returned and this player stays on the summary.
      if (this.quickPlay) this._mapBag.putBack(this.settings.mapId);
      record.onSummary = true;
      this.settings = { ...this.settings, mapId };
    }
    return err;
  }

  /**
   * A player back from their summary (BACK TO ROOM, or PLAY AGAIN into the room's next match while it
   * runs): seated in the running match like a newcomer (`matchStart` to them); the room is re-sent.
   * @param {any} record
   */
  _joinRunning(record) {
    const match = this.openMatch();
    if (match) match.addPlayer(record);
    this.broadcastState();
    if (match && record.conn) record.conn.sendMsg(S2C.MATCH_START, { match: match.getInfo() });
  }

  /** Quick Play rooms deal their next shuffled map between matches. */
  _rotateQuickPlayMap() {
    if (!this.quickPlay) return;
    const mapId = this._mapBag.draw(this.settings.mapId);
    if (mapId) this.settings = { ...this.settings, mapId };
  }

  /** Create the match and send everyone who is back in the room into it (a finished match it replaces goes). */
  _begin() {
    if (this.settings.mode === 'zombies' && process.env.ENABLE_GRAVEYARD !== '1') return fail(ERR.NOT_ALLOWED, 'Graveyard is not enabled on this server.');
    if (!isMapAvailable(this.settings.mapId)) return fail(ERR.MAP_UNAVAILABLE);
    let match;
    // A guided match is one match: the room's next one is an ordinary matchmade match.
    const guided = this.guidedNext;
    this.guidedNext = false;
    try {
      match = new Match(this, {
        mapDef: getMap(this.settings.mapId),
        settings: this.settings,
        seed: this.manager.matchSeed ? this.manager.matchSeed() : randomInt(0, 0x100000000),
        startTime: this.manager.loopTime,
        bots: this.manager.bots,
        matchmade: this.quickPlay && this.settings.isPublic,
        guided,
        // A room Quick Play just opened: its first match may have the short pre-round.
        quickStart: this.quickPlay && this.matchesPlayed === 0,
        pvsCull: this.manager.pvsCull,
      });
    } catch (err) {
      this.logError(`could not start a match on ${this.settings.mapId}`, err);
      return fail(ERR.MAP_UNAVAILABLE);
    }
    // A finished match this one replaces (a public room's next match) goes now.
    if (this.match) this._closeMatch();
    this.syncBots();
    for (const p of this.players.values()) {
      p.loaded = !!p.isBot;
      p.ready = false;
    }
    this.match = match;
    this.phase = 'match';
    this.stepFailures = 0;
    this.stepErrorLogged = false;
    this.matchesPlayed++;
    for (const p of [...this.players.values()].sort(byId)) if (!p.onSummary) match.addPlayer(p);
    this.broadcastState();
    const start = encode(S2C.MATCH_START, { match: match.getInfo() });
    for (const p of this.players.values()) if (p.conn && !p.onSummary) p.conn.send(start);
    this.log(`match #${match.matchId} started (${this.settings.mode} on ${this.settings.mapId}, ${this._census()})`);
    return null;
  }

  kick(id, targetId) {
    if (id !== this.hostId) return fail(ERR.NOT_HOST);
    const target = this.players.get(targetId);
    if (!target) return fail(ERR.NOT_ALLOWED, 'That player is not in the room.');
    if (targetId === id) return fail(ERR.NOT_ALLOWED, 'The host cannot be removed.');
    if (target.isBot) {
      // Kicking a bot means "one bot fewer", or the roster would just refill.
      this.settings = { ...this.settings, botCount: Math.max(0, Math.min(this.settings.botCount, this.players.size - this.humanCount()) - 1) };
      this.removePlayer(targetId, 'bot');
    } else {
      // The removal sticks: the same connection or address cannot walk straight back in.
      if (target.conn) this.bars.bar(target.conn, this.now());
      this.removePlayer(targetId, 'host');
    }
    return null;
  }

  chat(id, text, team) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    const clean = sanitizeChat(text);
    if (!clean) return null;
    const teamOnly = !!team && this.mode.hasTeams;
    const frame = encode(S2C.CHAT, { from: id, name: record.name, team: teamOnly, text: clean, time: this.now() });
    for (const p of this.players.values()) {
      if (p.conn && (!teamOnly || p.team === record.team)) p.conn.send(frame);
    }
    return null;
  }

  /**
   * The contextual ping (4.5): relayed to the sender's team only (the sender included, so the
   * pinger sees their own marker), the point and kind resolved by the match server-side. In a
   * mode without teams every record carries team 0, so the relay reaches everyone there.
   */
  contextPing(id, x, y, z) {
    const record = this.players.get(id);
    if (!record || !this.match) return null;
    const ping = resolveContextPing(this.match, id, x, y, z);
    if (!ping) return null;
    const frame = encode(S2C.CONTEXT_PING, { by: id, name: record.name, x: ping.x, y: ping.y, z: ping.z, kind: ping.kind });
    const selfOnly = !this.mode.hasTeams;
    for (const p of this.players.values()) {
      if (p.conn && (p.id === id || (!selfOnly && p.team === record.team))) p.conn.send(frame);
    }
    return null;
  }

  /** A system line ("Rook joined") for everyone. */
  systemChat(text) {
    this.broadcast(encode(S2C.CHAT, { from: 0, name: '', team: false, text, time: this.now() }));
  }

  // --------------------------------------------------------------- bots ---
  /** Add / remove bots until the roster matches the settings (roomBots.js). */
  syncBots() {
    syncBots(this);
  }

  // -------------------------------------------------------------- state ---
  /** @returns {import('../shared/types.js').RoomState} */
  getState() {
    const inMatch = this.phase === 'match';
    const players = [...this.players.values()].sort(byId).map((p) => {
      const c = p.isBot ? BOT_CARD : (p.conn && p.conn.cosmetics) || HUMAN_CARD;
      return {
        id: p.id, name: p.name, team: p.team, isBot: p.isBot, isHost: p.id === this.hostId, loadout: p.loadout,
        ping: p.conn ? Math.round(p.conn.rtt) || 0 : 0, loaded: !!p.loaded && inMatch,
        level: c.level, title: c.title, card: c.card, camo: c.camo, supporter: c.supporter, guest: c.guest, ready: !!p.ready,
        onSummary: !!p.onSummary, spectator: !!p.spectator,
      };
    });
    return {
      code: this.code, hostId: this.hostId, phase: this.phase, settings: { ...this.settings }, players, maxPlayers: this.maxPlayers(),
      botsJoining: this.phase === 'match' && !!this.match?.botsJoining(),
    };
  }

  /** @param {string} str an encoded frame for every human */
  broadcast(str) {
    for (const p of this.players.values()) if (p.conn) p.conn.send(str);
  }

  /** `roomState` to every human: the room is serialised once, only `you` differs. */
  broadcastState() {
    const state = this.getState();
    this._botsJoiningSent = state.botsJoining;
    const head = `{"t":"${S2C.ROOM_STATE}","room":${JSON.stringify(state)},"you":`;
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      p.sentPing = Math.round(p.conn.rtt) || 0;
      p.conn.send(`${head}${p.id}}`);
    }
  }

  // ---------------------------------------------------------- lifecycle ---
  /** The match goes, and what it held: the ids of the players who left during it. */
  _closeMatch() {
    this.match?.dispose();
    this.match = null;
    // Nothing refers to the players who left during that match any more.
    this.ids.releaseHeld();
    for (const p of this.players.values()) p.loaded = false;
  }

  /** Back to the lobby with the same players and settings. */
  _toLobby() {
    this._closeMatch();
    this.phase = 'lobby';
    this.lastActivityAt = this.now();
    this.syncBots();
  }

  /**
   * Called by the match on the tick it enters POST, after `matchEnd` went out: the report is
   * frozen now (before anyone leaves the end screen) and recorded after the tick, so a slow or
   * failing store never delays the loop (6.7).
   * @param {Match} match
   */
  onMatchResult(match) {
    const accounts = this.manager.accounts;
    if (!accounts) return;
    let report;
    try {
      report = buildMatchReport(match, accounts.wallNow());
    } catch (err) {
      this.logError(`match #${match.matchId}: the report failed`, err);
      return;
    }
    setImmediate(() => {
      try {
        accounts.recordMatch(report);
      } catch (err) {
        this.logError(`match #${match.matchId}: recording failed`, err);
      }
    });
  }

  /**
   * Called by the match on the tick it enters POST, after `matchEnd` went to its players: everyone
   * who played it is on their summary now, until they choose (CONTRACT 4.2). The match is not stepped
   * again. A private room is back in its lobby at once (each player's summary is their own view over
   * it); a public room keeps the finished match until one of its players plays again.
   * @param {Match} match
   */
  onMatchFinished(match) {
    if (this.match !== match || this.destroyed) return;
    const now = this.now();
    for (const mp of match.players.values()) {
      const record = mp.room;
      if (record.isBot || this.players.get(record.id) !== record) continue;
      record.onSummary = true;
      record.summaryAt = now;
    }
    if (this.settings.isPublic) {
      // Kept for its result, its phase and its ground: the brains and bodies go now (Match.finish).
      match.finish();
      this.lastActivityAt = now;
    } else {
      // finish() first: the match stays readable for the summary a private room keeps (6.4a, 6.8).
      match.finish();
      this._toLobby();
    }
    this.broadcastState();
  }

  /** The match loop keeps failing: stop the match instead of the server. */
  abortMatch() {
    if (!this.match) return;
    this.log(`match #${this.match.matchId} stopped after repeated errors`);
    // A public match has no lobby to fall back to: its players go Home.
    if (this.settings.isPublic) {
      this.evictAll('server', 'its match kept failing');
      return;
    }
    this._toLobby();
    this.systemChat('The match was stopped by a server error');
    this.broadcastState();
  }

  /**
   * Slow housekeeping from the RoomManager (twice a second, never per tick): closing an abandoned
   * lobby, sending Home a player left on a public summary, and bot rebalancing during a match.
   * @param {number} now server ms
   */
  tickSlow(now) {
    if (this.settings.isPublic) this._summaryCap(now);
    if (this.destroyed) return;
    // Held seats expire (Tier 2.6): past their grace, or at once once no match is running.
    for (const p of [...this.players.values()]) {
      if (p.isBot || !(p.goneAt > 0)) continue;
      if (this.openMatch() && now - p.goneAt < REJOIN_GRACE_MS) continue;
      this.log(`"${p.name}" did not return — seat released`);
      this.removePlayer(p.id, 'left');
      if (this.destroyed) return;
    }
    if (this.phase === 'lobby') {
      if (now - this.lastActivityAt >= LOBBY_IDLE_MS) this.evictAll('idle', 'nobody touched the lobby for a long time');
    } else if (this.openMatch()) {
      // Not while finished: the roster of a finished match stays as its result shows it.
      const balanced = balanceBots(this);
      // The nav warm-up landing is a state transition: re-send roomState once for the flip.
      if (!!this.match?.botsJoining() !== this._botsJoiningSent || balanced) this.broadcastState();
    }
  }

  /**
   * The safety cap of a public summary: a player who has been on theirs for SUMMARY_IDLE_MS without
   * a request is sent Home (`kicked` reason `summary`, a quiet notice).
   * @param {number} now
   */
  _summaryCap(now) {
    let idle = null;
    for (const p of this.players.values()) {
      if (p.isBot || !p.onSummary || now - Math.max(p.summaryAt, p.activeAt) < SUMMARY_IDLE_MS) continue;
      (idle ||= []).push(p.id);
    }
    if (!idle) return;
    for (const id of idle) {
      if (this.destroyed) return;
      this.log(`"${this.players.get(id)?.name}" sent Home after ${SUMMARY_IDLE_MS / 60000} minutes on the summary`);
      this.removePlayer(id, 'summary');
    }
  }

  /**
   * Send every human back to the menu and close the room (an abandoned lobby, one that makes way on
   * a full server, or a public match that kept failing).
   * @param {'idle'|'server'} reason what the players are told (`kicked`)
   * @param {string} why for the log
   */
  evictAll(reason, why) {
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      p.conn.roomCode = null;
      p.conn.playerId = 0;
      p.conn.pingGrace = null;
      p.conn.sendMsg(S2C.KICKED, { reason });
    }
    this.log(`closing (${why})`);
    this.manager.destroyRoom(this);
  }

  destroy() {
    this.destroyed = true;
    this.match?.dispose();
    this.match = null;
    this.players.clear();
  }
}
