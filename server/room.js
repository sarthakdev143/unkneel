// One room: roster, host, settings, teams, bots, chat and the match lifecycle
// (CONTRACT 4.2, 6.1). Request methods return null on success or
// { code, message } for the caller to send as an `error`.

import { MAX_PLAYERS, TEAM, PHASE, ERR } from '../shared/constants.js';
import { S2C, encode, applyRoomSettings, sanitizeChat } from '../shared/protocol.js';
import { sanitizeLoadout } from '../shared/loadouts.js';
import { availableMapIds, getMap, isMapAvailable, selectableMaps } from '../shared/maps/index.js';
import { resetForSpawn } from '../shared/playerState.js';
import { Match } from './match.js';
import { buildMatchReport } from './matchReport.js';
import { IdPool, BarList, JoinNotices } from './roomAccess.js';
import { botToRemove, balanceBots, syncBots } from './roomBots.js';
import { leanAllowed } from './entitlements.js';
import { tdm } from './modes/tdm.js';
import { ffa } from './modes/ffa.js';
import { gungame } from './modes/gungame.js';
import { killconfirmed } from './modes/killconfirmed.js';

/** Unanswered pings (2 s apart) tolerated from a player in a room, and while it loads a match map. */
const ROOM_PING_MISSES = 15;
const LOADING_PING_MISSES = 30;

const MODES = { tdm, ffa, gungame, killconfirmed };
/**
 * Kept for callers that schedule a start themselves; rooms no longer start a
 * match on their own after one ends (players found that surprising).
 */
export const AUTO_START_MS = 8000;
/** A lobby nobody has touched for this long is closed and its players sent back to the menu. */
export const LOBBY_IDLE_MS = 15 * 60000;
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
    /** @type {Map<number, any>} id -> { id, name, team, isBot, loadout, conn, loaded } (+ private: seat, quiet) */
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
    /** Quick Play rooms keep playing without waiting for a host. */
    this.autoStart = false;
    this.autoStartAt = 0;
    this.matchesPlayed = 0;
    /** Consecutive failed match steps (RoomManager.pump stops a match that keeps throwing). */
    this.stepFailures = 0;
    this.stepErrorLogged = false;
    this.destroyed = false;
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

  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot) n++;
    return n;
  }

  /** "2 humans, 5 bots" for the log. */
  _census() {
    const humans = this.humanCount();
    const bots = this.players.size - humans;
    return `${humans} human${humans === 1 ? '' : 's'}, ${bots} bot${bots === 1 ? '' : 's'}`;
  }

  /** True when another human can be seated (a free slot, or a bot that can make room) and an id is left. */
  hasHumanSlot() {
    return !this.destroyed && this.ids.available > 0 && this.humanCount() < MAX_PLAYERS;
  }

  /**
   * Why this connection cannot be seated right now, in words the player can
   * act on; null when `addHuman` will succeed.
   * @param {import('./connection.js').Connection} conn
   * @returns {{code: string, message?: string}|null}
   */
  joinError(conn) {
    if (this.bars.isBarred(conn, this.now())) return fail(ERR.NOT_ALLOWED, 'The host removed you from this room. Try again in a few minutes.');
    if (this.humanCount() >= MAX_PLAYERS) return fail(ERR.ROOM_FULL);
    // Only a match with hundreds of arrivals gets here; the ids come back when it ends.
    if (this.ids.available === 0) return fail(ERR.NOT_ALLOWED, 'This room takes no new players until its match ends.');
    return null;
  }

  /** Somebody in the room did something: the lobby is not abandoned. */
  touch() {
    this.lastActivityAt = this.now();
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
    // A player sitting the running match out is not on its field (the bots fill in for them).
    for (const p of this.players.values()) if (p.team === team && !p.sittingOut) n++;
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
   * @returns {any|null} the new player record, or null when the room cannot seat this
   *   connection (full of humans; `joinError` gives the other reasons)
   */
  addHuman(conn, name, loadout) {
    const now = this.now();
    if (this.destroyed || this.ids.available === 0 || this.bars.isBarred(conn, now)) return null;
    if (this.players.size >= MAX_PLAYERS) {
      const bot = botToRemove(this);
      if (!bot) return null;
      this.drop(bot.id);
    }
    const first = this.players.size === 0 && !this.hostId;
    // A connection that hops in and out is announced once, not every time.
    const announce = !first && this.notices.announce(conn, now);
    const record = {
      id: this.ids.take(), name: this.uniqueName(name), team: TEAM.NONE, isBot: false, loadout: sanitizeLoadout(loadout), conn, loaded: false,
      seat: this.seats++, quiet: !first && !announce,
    };
    this.players.set(record.id, record);
    record.team = this.mode.assignTeam(this, record);
    conn.roomCode = this.code;
    conn.playerId = record.id;
    conn.name = record.name;
    // A player in a room is not dropped for a frozen page as quickly as a bare
    // socket: 30 s, and 60 s while loading a match map.
    conn.pingGrace = () => (this.phase === 'match' && !record.loaded ? LOADING_PING_MISSES : ROOM_PING_MISSES);
    if (!this.hostId) this.hostId = record.id;
    this.lastActivityAt = now;
    this.syncBots();
    // Into a running match before the roster goes out: addPlayer freezes the newcomer's peek & fire
    // access (accounts), so the roomState.lean it is sent is the value runCmd masks with.
    const match = this.openMatch();
    if (match) match.addPlayer(record);
    this.broadcastState();
    if (match) conn.sendMsg(S2C.MATCH_START, { match: match.getInfo() });
    if (announce) this.systemChat(`${record.name} joined`);
    if (!first) this._tellSchedule(conn, now);
    this.log(`"${record.name}" joined as #${record.id} (${this._census()})`);
    return record;
  }

  /** A newcomer who cannot play yet is told what it is waiting for. */
  _tellSchedule(conn, now) {
    let text = '';
    if (this.match && this.match.phase === PHASE.POST) {
      const left = Math.max(0, this.match.phaseEndsAt - this.match.time);
      text = `The match is ending (${Math.max(1, Math.ceil(left / 1000))} s): you will play the next one`;
    } else if (!this.match && this.autoStartAt > now) {
      text = `Next match starts in ${Math.max(1, Math.ceil((this.autoStartAt - now) / 1000))} seconds`;
    }
    if (text) conn.sendMsg(S2C.CHAT, { from: 0, name: '', team: false, text, time: now });
  }

  /**
   * @param {number} id
   * @param {'left'|'host'|'idle'|'server'|'bot'} [reason] host / idle / server tell the player it was kicked
   */
  removePlayer(id, reason = 'left') {
    const record = this.players.get(id);
    if (!record) return;
    this.drop(id);
    if (record.conn) {
      record.conn.roomCode = null;
      record.conn.playerId = 0;
      record.conn.pingGrace = null;
      record.conn.leanFrozen = null;
      if (reason === 'host' || reason === 'idle' || reason === 'server') record.conn.sendMsg(S2C.KICKED, { reason });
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
      // The human who has been in the room longest (the lowest id, as long as ids are not being recycled).
      let next = null;
      for (const p of this.players.values()) if (!p.isBot && (!next || p.seat < next.seat)) next = p;
      this.hostId = next.id;
      this.systemChat(`${next.name} is now the host`);
      this.log(`"${next.name}" is now the host`);
    }
    this.syncBots();
    this.broadcastState();
  }

  // ----------------------------------------------------------- requests ---
  setTeam(id, team) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'Teams are locked during a match.');
    if (!this.mode.hasTeams) return fail(ERR.NOT_ALLOWED, 'This mode has no teams.');
    record.team = team === TEAM.ALPHA || team === TEAM.BRAVO ? team : this.mode.assignTeam(this, record);
    balanceBots(this);
    this.broadcastState();
    return null;
  }

  setLoadout(id, loadout) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    // Gun Game ignores the lobby gun once the match exists: the ladder is the loadout.
    if (this.settings.mode === 'gungame' && this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'Gun Game chooses the weapon.');
    record.loadout = sanitizeLoadout(loadout);
    const match = this.match;
    const mp = match?.players.get(id);
    // The loadout can still be changed during the pre-round: re-equip in place.
    if (mp && mp.hasEntity && mp.state.alive && match.phase === PHASE.PREROUND) {
      const s = mp.state;
      resetForSpawn(s, s.x, s.y, s.z, s.yaw, record.loadout);
      mp.spawnedAt = match.time;
      match.emitSpawn(mp);
    }
    this.broadcastState();
    return null;
  }

  updateSettings(id, patch) {
    if (id !== this.hostId) return fail(ERR.NOT_HOST);
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'Settings are locked during a match.');
    const result = applyRoomSettings(this.settings, patch, availableMapIds());
    if (!result.ok) return fail(result.error.startsWith('mapId') ? ERR.MAP_UNAVAILABLE : ERR.BAD_SETTINGS, `Invalid room settings (${result.error}).`);
    const modeChanged = result.settings.mode !== this.settings.mode;
    this.settings = result.settings;
    if (!this.settings.isPublic) this.autoStartAt = 0;
    if (modeChanged) this._reassignTeams();
    this.syncBots();
    this.broadcastState();
    return null;
  }

  /** A mode change: no teams outside TDM, alternating teams (in id order) in TDM. */
  _reassignTeams() {
    const list = [...this.players.values()].sort(byId);
    const teams = this.mode.hasTeams;
    for (let i = 0; i < list.length; i++) list[i].team = !teams ? TEAM.NONE : i % 2 === 0 ? TEAM.ALPHA : TEAM.BRAVO;
  }

  startMatch(id) {
    if (id !== this.hostId) return fail(ERR.NOT_HOST);
    // The host who starts a match plays it, whatever they cancelled on the end screen before (L3).
    const host = this.players.get(id);
    if (host) host.sitOutNext = false;
    // "Play again" from the end screen: the finished match is closed at once
    // and the next one starts, instead of waiting out the results countdown.
    if (this.phase === 'match' && this.match && this.match.phase === PHASE.POST) {
      this._toLobby();
      this._rotateQuickPlayMap();
      return this._begin();
    }
    if (this.phase !== 'lobby') return fail(ERR.NOT_ALLOWED, 'A match is already running.');
    return this._begin();
  }

  /**
   * Ready for the next match: in the lobby, or on the end screen. Cleared for everyone when a match starts.
   * On a public room's end screen, not ready means "not this time": the player sits the next
   * match out (the Cancel of the auto-requeue, I5) and stays in the room's lobby while it plays;
   * ready again takes it back.
   * @param {number} id @param {boolean} ready
   */
  setReady(id, ready) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    const onEndScreen = this.phase === 'match' && this.match && this.match.phase === PHASE.POST;
    // While a match loads or plays, a ready / not ready can only have raced the start (a Cancel on the
    // end screen, L2; a READY UP in a private room, m5): the player is simply in that match, or already
    // sits it out. Nothing to change, nothing to send, no error toast.
    if (this.phase !== 'lobby' && !onEndScreen) return null;
    record.ready = !!ready;
    if (onEndScreen && this.settings.isPublic) record.sitOutNext = !ready;
    this.broadcastState();
    return null;
  }

  /**
   * PLAY AGAIN from the end screen or the lobby. A public room starts its next match at once
   * for everyone in it, whoever asks (the first request wins; while a match loads or plays it
   * changes nothing). In a private room the host starts it; anyone else becomes ready.
   * @param {number} id
   */
  playAgain(id) {
    const record = this.players.get(id);
    if (!record) return fail(ERR.NOT_IN_ROOM);
    record.sitOutNext = false;
    if (record.sittingOut) return this._joinRunning(record);
    if (this.settings.isPublic) {
      const onEndScreen = this.phase === 'match' && this.match && this.match.phase === PHASE.POST;
      if (onEndScreen) {
        this._toLobby();
        this._rotateQuickPlayMap();
      } else if (this.phase !== 'lobby') {
        return null;
      }
      return this._begin();
    }
    if (id === this.hostId) return this.startMatch(id);
    return this.setReady(id, true);
  }

  /**
   * A player who sat this match out joins it, like a newcomer: seated now (`matchStart` to them);
   * on its end screen, they simply play the next one.
   * @param {any} record
   */
  _joinRunning(record) {
    record.sittingOut = false;
    const match = this.openMatch();
    if (match) match.addPlayer(record);
    this.broadcastState();
    if (match && record.conn) record.conn.sendMsg(S2C.MATCH_START, { match: match.getInfo() });
    return null;
  }

  /** The room is back in its lobby by itself: nobody sits anything out any more. */
  _clearSitOut() {
    for (const p of this.players.values()) {
      p.sitOutNext = false;
      p.sittingOut = false;
    }
  }

  /** Quick Play rooms move on to the next map between matches. */
  _rotateQuickPlayMap() {
    if (!this.autoStart || !this.settings.isPublic) return;
    const maps = selectableMaps().map((m) => m.id);
    if (maps.length > 1) this.settings = { ...this.settings, mapId: maps[(maps.indexOf(this.settings.mapId) + 1) % maps.length] };
  }

  /** Create the match and send everyone into it. */
  _begin() {
    if (!isMapAvailable(this.settings.mapId)) return fail(ERR.MAP_UNAVAILABLE);
    this.syncBots();
    let match;
    try {
      match = new Match(this, {
        mapDef: getMap(this.settings.mapId),
        settings: this.settings,
        seed: (this.manager.random() * 0xffffffff) >>> 0,
        startTime: this.manager.loopTime,
        bots: this.manager.bots,
      });
    } catch (err) {
      this.logError(`could not start a match on ${this.settings.mapId}`, err);
      return fail(ERR.MAP_UNAVAILABLE);
    }
    for (const p of this.players.values()) {
      p.loaded = !!p.isBot;
      p.ready = false;
      // Who cancelled the requeue on the end screen sits this one out (I5), once.
      p.sittingOut = !p.isBot && !!p.sitOutNext;
      p.sitOutNext = false;
    }
    this.match = match;
    this.phase = 'match';
    this.autoStartAt = 0;
    this.stepFailures = 0;
    this.stepErrorLogged = false;
    this.matchesPlayed++;
    for (const p of [...this.players.values()].sort(byId)) if (!p.sittingOut) match.addPlayer(p);
    this.broadcastState();
    const start = encode(S2C.MATCH_START, { match: match.getInfo() });
    for (const p of this.players.values()) if (p.conn && !p.sittingOut) p.conn.send(start);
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
        sittingOut: !!p.sittingOut,
      };
    });
    return { code: this.code, hostId: this.hostId, phase: this.phase, settings: { ...this.settings }, players, maxPlayers: MAX_PLAYERS };
  }

  /** @param {string} str an encoded frame for every human */
  broadcast(str) {
    for (const p of this.players.values()) if (p.conn) p.conn.send(str);
  }

  /** `roomState` to every human: the room is serialised once, only `you` differs. */
  broadcastState() {
    const head = `{"t":"${S2C.ROOM_STATE}","room":${JSON.stringify(this.getState())},"you":`;
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      p.sentPing = Math.round(p.conn.rtt) || 0;
      // Per recipient: may this human lean (server/entitlements.js)? Its prediction masks the same bits.
      p.conn.send(`${head}${p.id},"lean":${leanAllowed(p)}}`);
    }
  }

  // ---------------------------------------------------------- lifecycle ---
  /** Back to the lobby with the same players and settings. */
  _toLobby() {
    this.match?.dispose();
    this.match = null;
    this.phase = 'lobby';
    // Nothing refers to the players who left during that match any more.
    this.ids.releaseHeld();
    this.lastActivityAt = this.now();
    for (const p of this.players.values()) {
      p.loaded = false;
      // Peek & fire is frozen per match: back in the lobby it is the live access again (6.7).
      if (p.conn) p.conn.leanFrozen = null;
    }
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

  /** Called by the match when its post-match time is over. */
  onMatchEnded() {
    this._toLobby();
    this._clearSitOut();
    // Quick Play rooms rotate through the maps, but the next match never
    // starts by itself: players come back to the lobby and the host starts
    // it (or uses Play Again on the end screen).
    this._rotateQuickPlayMap();
    this.broadcastState();
  }

  /** The match loop keeps failing: stop the match instead of the server. */
  abortMatch() {
    if (!this.match) return;
    this.log(`match #${this.match.matchId} stopped after repeated errors`);
    this._toLobby();
    this._clearSitOut();
    this.systemChat('The match was stopped by a server error');
    this.broadcastState();
  }

  /**
   * Slow housekeeping from the RoomManager (twice a second, never per tick):
   * the Quick Play auto-start, closing an abandoned lobby, and bot
   * rebalancing during a match.
   * @param {number} now server ms
   */
  tickSlow(now) {
    if (this.phase === 'lobby') {
      if (this.autoStartAt) {
        if (now < this.autoStartAt) return;
        this.autoStartAt = 0;
        const err = this._begin();
        if (err) this.systemChat('The next match could not be started');
      } else if (now - this.lastActivityAt >= LOBBY_IDLE_MS) {
        this.evictAll('idle', 'nobody touched the lobby for a long time');
      }
    } else if (this.openMatch() && balanceBots(this)) {
      // Not on the end screen: the roster of a finished match stays as the result shows it,
      // and the teams are levelled when the room returns to the lobby.
      this.broadcastState();
    }
  }

  /**
   * Send every human back to the menu and close the room (an abandoned
   * lobby, or one that makes way on a full server).
   * @param {'idle'|'server'} reason what the players are told (`kicked`)
   * @param {string} why for the log
   */
  evictAll(reason, why) {
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      p.conn.roomCode = null;
      p.conn.playerId = 0;
      p.conn.pingGrace = null;
      p.conn.leanFrozen = null;
      p.conn.sendMsg(S2C.KICKED, { reason });
    }
    this.log(`closing (${why})`);
    this.manager.destroyRoom(this);
  }

  destroy() {
    this.destroyed = true;
    this.autoStartAt = 0;
    this.match?.dispose();
    this.match = null;
    this.players.clear();
  }
}
