// What the bots of one match share. Each side (a team, or in free-for-all
// every bot on its own) keeps a board: which lane zones its members are
// already routed through (so the next route goes elsewhere), where members
// died lately (so routes bend around a killing lane), what its members have
// called out, who holds which vantage point, and (RISE) which member is
// finishing which downed enemy. One thing is shared by
// everyone, as it is for players through the minimap: a firing weapon gives
// its position away for a couple of seconds.

import { MINIMAP_FIRE_PING, isTeamMode } from '../../shared/constants.js';

const MAX_ID = 256;
/** A call-out or a minimap ping older than this (ms) is no longer worth walking toward. */
const SIGHT_FRESH_MS = 7000;
const PING_FRESH_MS = MINIMAP_FIRE_PING * 1000 + 3000;
/** How long a sighting or a ping stays worth something as "they were around there a while ago". */
const STALE_MS = 45000;
const DANGER_DECAY_MS = 2000;
const DANGER_KEEP = 0.86;
const DANGER_MAX = 4;
/** RISE: a member's claim on finishing a downed enemy lapses this long (ms) after it last picked that enemy. */
export const FINISH_CLAIM_MS = 700;
/** RISE: a member this many metres nearer to the downed enemy than the claim's holder takes the claim over. */
export const FINISH_STEAL = 5;

class Side {
  constructor(zoneCount) {
    this.traffic = new Float32Array(zoneCount);
    this.danger = new Float32Array(zoneCount);
    this.decayAt = 0;
    /** Call-outs: where a member last saw each enemy, and when. */
    this.sightAt = new Float64Array(MAX_ID);
    this.sightX = new Float32Array(MAX_ID);
    this.sightY = new Float32Array(MAX_ID);
    this.sightZ = new Float32Array(MAX_ID);
    /** Members already heading for each called-out enemy. */
    this.responders = new Uint8Array(MAX_ID);
    /** Vantage index -> bot id holding or walking to it. */
    this.holds = new Map();
    /** Members pushing down each lane (lanes.js LANE.*: north, middle, south) right now. */
    this.lanePush = new Uint8Array(3);
    this.lastKillKey = -1;
    /** RISE: the member finishing each downed enemy (0 = nobody), when it last picked it, and how far off it was. */
    this.finisher = new Uint16Array(MAX_ID);
    this.finisherAt = new Float64Array(MAX_ID);
    this.finisherD = new Float32Array(MAX_ID);
  }

  /**
   * RISE: may this member finish this downed enemy? Yes when nobody holds the claim, when the holder
   * has not picked it for FINISH_CLAIM_MS (it died, went down, turned to someone else), or when this
   * member is FINISH_STEAL nearer than the holder was. Read-only: claimFinish takes it once picked.
   */
  mayFinish(enemyId, botId, dist, now) {
    if (enemyId <= 0 || enemyId >= MAX_ID) return true;
    const holder = this.finisher[enemyId];
    return holder === 0 || holder === botId || now - this.finisherAt[enemyId] > FINISH_CLAIM_MS || dist < this.finisherD[enemyId] - FINISH_STEAL;
  }

  /** RISE: this member is finishing this downed enemy (said again on every pick of it). */
  claimFinish(enemyId, botId, dist, now) {
    if (enemyId <= 0 || enemyId >= MAX_ID) return;
    this.finisher[enemyId] = botId;
    this.finisherAt[enemyId] = now;
    this.finisherD[enemyId] = dist;
  }

  /** RISE: this member has stopped finishing this downed enemy (it picked something else). */
  releaseFinish(enemyId, botId) {
    if (enemyId > 0 && enemyId < MAX_ID && this.finisher[enemyId] === botId) this.finisher[enemyId] = 0;
  }

  /** A member sees an enemy. */
  callOut(enemyId, x, y, z, now) {
    if (enemyId <= 0 || enemyId >= MAX_ID) return;
    this.sightAt[enemyId] = now;
    this.sightX[enemyId] = x;
    this.sightY[enemyId] = y;
    this.sightZ[enemyId] = z;
  }

  /** A member died there. Every brain of the side reports the same kill; it counts once. */
  death(zone, key) {
    if (key === this.lastKillKey) return;
    this.lastKillKey = key;
    if (zone >= 0 && zone < this.danger.length) this.danger[zone] = Math.min(DANGER_MAX, this.danger[zone] + 1);
  }

  tick(now) {
    if (now - this.decayAt < DANGER_DECAY_MS) return;
    this.decayAt = now;
    const d = this.danger;
    for (let i = 0; i < d.length; i++) if (d[i] > 0) d[i] = d[i] < 0.05 ? 0 : d[i] * DANGER_KEEP;
  }

  /** Add (+1) or remove (-1) a route's lane zones from the traffic count. */
  route(zones, count, sign) {
    const t = this.traffic;
    for (let i = 0; i < count; i++) {
      const z = zones[i];
      const v = t[z] + sign;
      t[z] = v < 0 ? 0 : v;
    }
  }
}

export class Board {
  /** @param {import('./nav/grid.js').NavGrid} grid */
  constructor(grid) {
    this.grid = grid;
    /** @type {Map<number, Side>} */
    this.sides = new Map();
    /** Minimap pings: where each player last fired, and when. */
    this.pingAt = new Float64Array(MAX_ID);
    this.pingX = new Float32Array(MAX_ID);
    this.pingY = new Float32Array(MAX_ID);
    this.pingZ = new Float32Array(MAX_ID);
  }

  /**
   * The board of a bot's side.
   * @param {string} mode 'tdm' | 'ffa' @param {number} team @param {number} botId
   */
  side(mode, team, botId) {
    const key = isTeamMode(mode) && team > 0 ? team : 1000 + botId;
    let side = this.sides.get(key);
    if (!side) {
      side = new Side(this.grid.zoneCount);
      this.sides.set(key, side);
    }
    return side;
  }

  ping(id, x, y, z, now) {
    if (id <= 0 || id >= MAX_ID) return;
    this.pingAt[id] = now;
    this.pingX[id] = x;
    this.pingY[id] = y;
    this.pingZ[id] = z;
  }
}

/** @type {WeakMap<object, Board>} */
const BOARDS = new WeakMap();

/**
 * The board of a match (keyed by its BotMatchApi object).
 * @param {import('../../shared/types.js').BotMatchApi} api
 * @param {import('./nav/grid.js').NavGrid} grid
 */
export function getBoard(api, grid) {
  let board = BOARDS.get(api);
  if (!board) {
    board = new Board(grid);
    BOARDS.set(api, board);
  }
  return board;
}

const _intel = { id: 0, x: 0, y: 0, z: 0, age: 0 };

/**
 * The best lead a bot has on where an enemy is: a call-out from its side or a
 * minimap ping, the closest fresh one. Leads that enough team-mates are
 * already answering are left to them, and a downed enemy (RISE) is no lead:
 * one member finishes it, the rest have no business walking up to it.
 * @param {Board} board @param {Side} side
 * @param {import('../../shared/types.js').BotMatchApi} api
 * @param {import('../../shared/types.js').BotPlayerView[]} players this think's BotMatchApi.players()
 * @param {number} botId @param {{x:number, y:number, z:number}} me @param {number} now
 * @param {number} maxResponders
 * @param {boolean} [stale] also take old news (up to three quarters of a minute): where to start looking, not where to aim
 * @returns {{id:number, x:number, y:number, z:number, age:number}|null} reused object
 */
export function bestLead(board, side, api, players, botId, me, now, maxResponders, stale = false) {
  const sightFresh = stale ? STALE_MS : SIGHT_FRESH_MS;
  const pingFresh = stale ? STALE_MS : PING_FRESH_MS;
  let best = 0;
  let bestScore = Infinity;
  let bx = 0;
  let by = 0;
  let bz = 0;
  let bAge = 0;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const pid = p.id;
    if (pid >= MAX_ID || !p.alive || p.downed || !api.isEnemy(botId, pid)) continue;
    let at = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    if (side.sightAt[pid] > 0 && now - side.sightAt[pid] < sightFresh) {
      at = side.sightAt[pid];
      x = side.sightX[pid];
      y = side.sightY[pid];
      z = side.sightZ[pid];
    }
    if (board.pingAt[pid] > at && now - board.pingAt[pid] < pingFresh) {
      at = board.pingAt[pid];
      x = board.pingX[pid];
      y = board.pingY[pid];
      z = board.pingZ[pid];
    }
    if (at === 0 || side.responders[pid] >= maxResponders) continue;
    const dx = x - me.x;
    const dz = z - me.z;
    const score = Math.sqrt(dx * dx + dz * dz) + (now - at) * 0.004;
    if (score < bestScore) {
      bestScore = score;
      best = pid;
      bx = x;
      by = y;
      bz = z;
      bAge = now - at;
    }
  }
  if (!best) return null;
  _intel.id = best;
  _intel.x = bx;
  _intel.y = by;
  _intel.z = bz;
  _intel.age = bAge;
  return _intel;
}
