// Snapshot building (CONTRACT 4.5, 6.3 step 9). Everything every recipient shares (the public
// player rows, projectiles, smokes, scores and the encoded events) is packed ONCE per snapshot;
// per recipient only its own full state is packed, and its frame is written as a delta against
// the newest frame it acknowledged (`p.snapAck`, from its input) that is still in its history.
// What a client rebuilds is exactly the full frame of protocol 16 (tests/server-snapshot.test.js
// holds the two together).

import { TICK_RATE, PERK_BIT } from '../shared/constants.js';
import {
  packPlayerState, packPublicFromState, packSmoke, packScoreRow, packBombInfo, encodeEvents, writeSnapshot, packZombies, SNAPSHOT_HISTORY, PLAYER_STATE_WIRE_LENGTH,
} from '../shared/protocol.js';
import { bombInfo } from './bomb.js';
import { canSeePlayer, canSeeZombie, clearPvsTarget } from './pvs.js';
import { waveInfoOf, ensureSurvival, survivorRow } from './modes/zombies.js';
import { dirFromAngles, detSinCos } from '../shared/math.js';
import { ByteWriter } from '../shared/wire.js';
import { playerFlags } from '../shared/playerState.js';
import { stepPosture, resetPosture } from '../shared/sim/posture.js';

/** Scores travel when a row changed and at least this often (ping refresh). */
const SCORES_EVERY_TICKS = TICK_RATE;
/** @type {number[]} */
const NO_ROWS = Object.freeze([]);
/** Reused for every frame: what it wrote is copied out before it is sent. */
const _w = new ByteWriter(2048);
/**
 * The shared player tables of a match's last snapshots, reused in turn: a recipient's history reaches
 * SNAPSHOT_HISTORY snapshots back (one frame per snapshot), so one more table than that is never
 * written over while a history still names it. Nothing the history keeps is made per frame: a frame
 * kept for a second would outlive the young generation and pile up as old garbage.
 */
const TABLES = SNAPSHOT_HISTORY + 1;

/** A frame record with room for a self. */
function frameRecord() {
  return {
    seq: 0, tick: 0, time: 0, ack: 0, phase: 0, timeLeft: 0, scoreA: 0, scoreB: 0, round: 0, fresh: false,
    self: null, selfBuf: new Float64Array(PLAYER_STATE_WIRE_LENGTH), players: NO_ROWS, skip: -1, projectiles: NO_ROWS, smokes: NO_ROWS, scores: NO_ROWS, bomb: null, revives: null, control: null, zombies: null,
  };
}
/** The frame being written (its history slot may hold its own baseline: it is copied in afterwards). */
const _cur = frameRecord();

function keep(slot, f) {
  slot.seq = f.seq;
  slot.tick = f.tick;
  slot.time = f.time;
  slot.ack = f.ack;
  slot.phase = f.phase;
  slot.timeLeft = f.timeLeft;
  slot.scoreA = f.scoreA;
  slot.scoreB = f.scoreB;
  slot.round = f.round;
  slot.fresh = f.fresh;
  if (f.self) {
    slot.selfBuf.set(f.self);
    slot.self = slot.selfBuf;
  } else {
    slot.self = null;
  }
  slot.players = f.players;
  slot.skip = f.skip;
  slot.projectiles = f.projectiles;
  slot.smokes = f.smokes;
  slot.scores = f.scores;
  slot.bomb = f.bomb;
  slot.revives = f.revives;
  slot.control = f.control;
  slot.zombies = f.zombies;
}

const _aim = { x: 0, y: 0, z: 0 };
const _eye = { x: 0, y: 0, z: 0 };

/** The per-recipient Graveyard block (protocol 40): relevance-filtered actors, clouds,
 *  rockets and cues from the view survivor's viewpoint; never shared between recipients. */
function zombiesBlock(match, recipient) {
  const horde = match.horde;
  if (match.mode.id !== 'zombies' || !horde || !match.zombies) return null;
  let viewId = 0;
  let viewer = null;
  if (recipient.hasEntity && recipient.state.alive) {
    viewId = recipient.id;
    viewer = recipient;
  } else {
    for (const p of match.order) {
      if (p.room.isBot || !p.hasEntity || !p.state.alive || p.state.downed) continue;
      if (!viewer || p.id < viewer.id) viewer = p;
    }
    if (viewer) viewId = viewer.id;
  }
  const survivors = [];
  for (const p of match.order) {
    // Spectators are not survivors: the wire cap is 4 (maxPlayers) and a spectator row would
    // overflow it, malforming the whole zombies block for every recipient.
    if (p.room.isBot || p.room.spectator) continue;
    ensureSurvival(p);
    survivors.push(survivorRow(p));
  }
  survivors.sort((x, y) => x.id - y.id);
  const enemies = [];
  const clouds = [];
  const rockets = [];
  const cues = [];
  if (viewer) {
    const vs = viewer.state;
    dirFromAngles(_aim, vs.yaw, vs.pitch);
    _eye.x = vs.x;
    _eye.y = vs.y + 1.62;
    _eye.z = vs.z;
    const uv = (vs.perks & PERK_BIT.UV_LIGHT) !== 0;
  if (horde.shotReveals.size > 256) {
    for (const [k, until] of horde.shotReveals) if (until <= match.time) horde.shotReveals.delete(k);
  }
    for (const a of horde.actors) {
      if (!a.active || !a.alive || !canSeeZombie(match, viewer, a)) continue;
      let flags = a.flags;
      if (a.kind === 'phantom') {
        // A shot reveal (2.5 m / 120 ms, matchPlayers) lifts the veil for anyone, UV or not;
        // the UV cone is the standing reveal and needs the perk.
        const shotReveal = (horde.shotReveals.get(`${a.id}:${viewer.id}`) || 0) > match.time;
        if (shotReveal) flags |= 64;
        else if (uv) {
          const dx = a.x - _eye.x;
          const dy = a.y + a.height * 0.62 - _eye.y;
          const dz = a.z - _eye.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 30 && dist > 0.01 && (dx * _aim.x + dy * _aim.y + dz * _aim.z) / dist > 0.9135 &&
            match.world.lineOfSight(_eye.x, _eye.y, _eye.z, a.x, a.y + a.height * 0.62, a.z)) flags |= 64;
        }
      }
      // Bit 4 is Hellfire's burn (client embers); the rest of the flags byte is the actor's own.
      if (a.burnUntil > match.time) flags |= 4;
      enemies.push({ id: a.id, zombieKind: a.kind, x: a.x, y: a.y, z: a.z, yaw: a.yaw, hp: Math.max(0, Math.ceil(a.hp)), flags, actionUntil: a.actionUntil || 0 });
    }
    enemies.sort((x, y) => x.id - y.id);
    // Relevance (M15 review): 22 m, sight for rockets and non-global cues; the wire caps
    // (clouds 18, rockets 8, cues 64 — protocol.js readRows) are never exceeded.
    for (const c of horde.clouds) {
      const dx = c.x - vs.x;
      const dy = c.y - vs.y;
      const dz = c.z - vs.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= 484) clouds.push({ id: c.id, x: c.x, y: c.y, z: c.z, until: c.until, _d2: d2 });
    }
    clouds.sort((a, b) => a._d2 - b._d2);
    for (const c of clouds.slice(0, 18)) delete c._d2;
    clouds.length = Math.min(clouds.length, 18);
    for (const r of horde.rockets) {
      const dx = r.x - vs.x;
      const dy = r.y - vs.y;
      const dz = r.z - vs.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= 484 && match.world.lineOfSight(_eye.x, _eye.y, _eye.z, r.x, r.y, r.z))
        rockets.push({ id: r.id, owner: r.owner, x: r.x, y: r.y, z: r.z, _d2: d2 });
    }
    rockets.sort((a, b) => a._d2 - b._d2);
    for (const r of rockets.slice(0, 8)) delete r._d2;
    rockets.length = Math.min(rockets.length, 8);
    const globalCue = (cue) => cue.entity === 0 && cue.x === 0 && cue.y === 0 && cue.z === 0;
    for (const cue of horde.cues) {
      if (globalCue(cue)) { cues.push(cue); continue; }
      const dx = cue.x - vs.x;
      const dy = cue.y - vs.y;
      const dz = cue.z - vs.z;
      if (dx * dx + dy * dy + dz * dz <= 484 &&
        match.world.lineOfSight(_eye.x, _eye.y, _eye.z, cue.x, cue.y, cue.z)) cues.push(cue);
    }
    if (cues.length > 64) {
      // Own and global cues first, then the newest — coalesce, never overflow the wire cap.
      const own = cues.filter((c) => c.by === recipient.id && !globalCue(c));
      const glob = cues.filter(globalCue);
      const rest = cues.filter((c) => c.by !== recipient.id && !globalCue(c)).sort((a, b) => b.id - a.id);
      const picked = [...own.slice(-64)];
      for (const c of [...glob, ...rest]) {
        if (picked.length >= 64) break;
        if (!picked.includes(c)) picked.push(c);
      }
      picked.sort((a, b) => a.id - b.id);
      cues.length = 0;
      cues.push(...picked);
    }
  }
  return packZombies({ waveInfo: waveInfoOf(match), viewId, survivors, enemies, clouds, rockets, cues });
}

/** Flat revive rows [id, downBy, bleedEndsAt, reviveBy, reviveMs, blocked] for the recipient's own downed teammates, or null. */
function reviveRows(match, recipient) {
  const team = recipient.state.team;
  if (!team) return null;
  let out = null;
  for (const p of match.order) {
    if (!p.hasEntity || !p.state.alive || !p.state.downed || p.state.team !== team) continue;
    (out ||= []).push(p.id, p.downBy || 0, Math.round(p.bleedAt || 0), p.reviveBy || 0, Math.floor(p.reviveMs || 0), p.reviveBlocked ? 1 : 0);
  }
  return out;
}

/** Refresh every ScoreRow's ping from its connection. */
export function refreshPings(match) {
  for (const p of match.players.values()) p.score.ping = p.room.conn ? Math.round(p.room.conn.rtt) || 0 : 0;
}

/** @returns {import('../shared/types.js').ScoreRow[]} fresh copies (MatchInfo, tests) */
export function scoreRows(match) {
  refreshPings(match);
  const rows = [];
  // The row's score is the kill points, unless the mode has a scoreOf of its own (none of the four has).
  const scoreOf = match.mode.scoreOf;
  for (const p of match.players.values()) rows.push(scoreOf ? { ...p.score, score: scoreOf(p) } : { ...p.score });
  return rows;
}

function projectileRows(match) {
  const list = match.projectiles;
  if (list.length === 0) return NO_ROWS;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    out.push(p.id, p.kindIndex, Math.round(p.x * 100), Math.round(p.y * 100), Math.round(p.z * 100), p.owner);
  }
  return out;
}

function smokeRows(match) {
  // Clouds change only when one pops or expires: the same table (and so a 1-byte delta) until then.
  if (match.smokesDirty) {
    const list = match.smokes;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const row = packSmoke(list[i]);
      for (let c = 0; c < row.length; c++) out.push(row[c]);
    }
    match.smokeRows = out.length ? out : NO_ROWS;
    match.smokesDirty = false;
  }
  return match.smokeRows;
}

/**
 * The score table, and whether it travels as fresh this snapshot (a row changed since the last
 * snapshot, or a second has passed: the ping refresh). Between fresh ones the table stays as it was.
 * @returns {boolean}
 */
function updateScores(match) {
  if (!match.scoresDirty && match.tick - match.lastScoresTick < SCORES_EVERY_TICKS) return false;
  refreshPings(match);
  match.scoresDirty = false;
  match.lastScoresTick = match.tick;
  const order = match.order;
  const out = [];
  // The row's score is the kill points, unless the mode has a scoreOf of its own (none of the four has).
  const scoreOf = match.mode.scoreOf;
  for (let i = 0; i < order.length; i++) {
    const score = scoreOf ? { ...order[i].score, score: scoreOf(order[i]) } : order[i].score;
    const row = packScoreRow(score);
    for (let c = 0; c < row.length; c++) out.push(row[c]);
  }
  match.scoreTable = out.length ? out : NO_ROWS;
  return order.length > 0;
}

/**
 * The baseline for a recipient: the frame its last ack names, if that frame went to this very
 * connection in this match and is still in its history. Anything else (0, never sent, sent to an
 * earlier socket or match, evicted, a future or non-integer number) means a full frame.
 */
function baselineFor(p, seq) {
  const ack = p.snapAck;
  if (!(ack > 0 && ack < seq && seq - ack <= SNAPSHOT_HISTORY)) return null;
  const entry = p.snapHist[ack % SNAPSHOT_HISTORY];
  return entry && entry.seq === ack ? entry : null;
}

/**
 * Build one snapshot frame per human and send it, then clear the event list.
 * @param {import('./match.js').Match} match
 */
/**
 * hitbox-pose: step every body's posture on the row a snapshot carries this tick (whether anyone is listening),
 * exactly as each client steps it on the row it receives (shared/sim/posture.js).
 * @param {import('./match.js').Match} match
 */
export function stepPostures(match) {
  const time = match.time;
  for (const p of match.players.values()) {
    if (!p.posture) continue;
    if (!p.hasEntity) {
      resetPosture(p.posture);
      continue;
    }
    const row = packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil));
    // seeded on its first two rows after a (re)spawn, as a client is
    stepPosture(p.posture, match.tick, row[1], row[2], row[4], row[5], true);
  }
}

/**
 * Whose eyes decide what `recipient` may be sent. Its own, plus (a dead player in a team mode)
 * every living teammate's: the client spectates one of them (ui/hud/spectate.js), so any of
 * them seeing an enemy must let it through or the spectated view is culled to scraps.
 * @param {any} match @param {any} recipient @returns {any[]}
 */
function pvsViewers(match, recipient) {
  if (!recipient.hasEntity || recipient.state.alive || !match.mode.hasTeams) return [recipient];
  const viewers = [recipient];
  for (const p of match.order) {
    if (p !== recipient && p.hasEntity && p.state.alive && p.state.team === recipient.state.team) viewers.push(p);
  }
  return viewers;
}

/** The ids the row loop just let through to this recipient: its own verdicts, never a second cast. */
const _visible = new Set();
// A shot heard through a wall (CONTRACT 4.5) is reported from the centre of the 15° bearing sector
// that holds its true direction, at the midpoint of the band its true range falls in: 4 m, 12 m,
// 24 m, 48 m, 80 m and beyond. The bands double, so the report is useful at every range and coarse
// at all of them (at most 7.5° and half a band out).
const SHOT_SECTOR = Math.PI / 12;
const SHOT_BAND_EDGES = [8, 16, 32, 64];
const SHOT_BAND_MID = [4, 12, 24, 48, 80];
const _sinCos = new Float64Array(2);
const _coarse = { x: 0, y: 0, z: 0 };

/**
 * Where a hidden shot is reported from: the recipient's own height, one band away on its sector's
 * centre bearing. @returns {{x: number, y: number, z: number}} a reused point
 */
function coarseOrigin(ex, ez, rx, ry, rz) {
  const dx = ex - rx;
  const dz = ez - rz;
  const dist = Math.sqrt(dx * dx + dz * dz);
  let band = SHOT_BAND_MID[SHOT_BAND_MID.length - 1];
  for (let b = 0; b < SHOT_BAND_EDGES.length; b++) {
    if (dist < SHOT_BAND_EDGES[b]) {
      band = SHOT_BAND_MID[b];
      break;
    }
  }
  const sector = Math.min(23, Math.max(0, Math.floor((Math.atan2(dx, dz) + Math.PI) / SHOT_SECTOR)));
  detSinCos((sector + 0.5) * SHOT_SECTOR - Math.PI, _sinCos);
  _coarse.x = rx + _sinCos[0] * band;
  _coarse.y = ry + 1.5;
  _coarse.z = rz + _sinCos[1] * band;
  return _coarse;
}

/**
 * The events one recipient may be sent (CONTRACT 4.5). An actor-bound event is whole only for a
 * recipient involved in it or able to see its actor: a hidden shot keeps its id, weapon and seq and
 * loses its origin and its pellet ends (the origin becomes a bearing sector at the true distance
 * band); a hidden hit, spawn or melee is withheld; a kill always arrives (the killfeed and the dead
 * mark are global) with its coordinates zeroed unless killer and victim are both visible. World
 * events (explosions, bounces, props, ammo, the bomb) are whole for everyone.
 * @param {any} match @param {any} recipient @param {Set<number>} visible @returns {any[]|null} null = every event whole
 */
function filterEvents(match, recipient, visible) {
  // The row fallbacks (a recipient with no body, a match with no world) send every row: they send
  // every event too, rather than culling on a visibility that was never worked out.
  if (!recipient.hasEntity || !match.world) return null;
  const events = match.events;
  const me = recipient.id;
  const rx = recipient.state.x;
  const ry = recipient.state.y;
  const rz = recipient.state.z;
  const out = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    switch (e.type) {
      case 'fire': {
        if (e.id === me || visible.has(e.id)) {
          out.push(e);
          break;
        }
        // A copy: the bot brains and every other recipient read the same event object.
        const o = coarseOrigin(e.ox, e.oz, rx, ry, rz);
        out.push({ ...e, ox: o.x, oy: o.y, oz: o.z, ends: [] });
        break;
      }
      case 'hit':
        // Never a hidden attacker's: the event carries its shot origin (sx, sy, sz).
        if (e.attacker === me || e.victim === me || visible.has(e.attacker)) out.push(e);
        break;
      case 'kill':
        // ids, assists and score always (the feed and the dead mark are global); the victim's fall
        // point, the killer's bearing and its health only when both are in sight.
        if (e.killer === me || e.victim === me || (visible.has(e.killer) && visible.has(e.victim))) out.push(e);
        else out.push({ ...e, x: 0, y: 0, z: 0, dx: 0, dz: 0, dist: 0, killerHp: 0 });
        break;
      case 'spawn':
        if (e.id === me || visible.has(e.id)) out.push(e);
        break;
      case 'melee':
        if (e.id === me || e.victim === me || visible.has(e.id)) out.push(e);
        break;
      default:
        out.push(e);
    }
  }
  return out;
}

export function sendSnapshots(match) {
  const time = match.time;
  const order = match.order;
  let humans = 0;
  for (let i = 0; i < order.length; i++) if (order[i].room.conn) humans++;
  if (humans > 0) {
    const tick = match.tick;
    const t = Math.round(time);
    const timeLeft = match.phaseEndsAt > 0 ? Math.max(0, Math.round(match.phaseEndsAt - time)) : 0;
    // Shared by every recipient (and by their histories, which reach TABLES - 1 snapshots back).
    // Under PVS cull nothing reads it: each recipient's own filtered table is packed in the loop
    // below, so building this one only to drop it is a row per player per snapshot thrown away.
    // (The per-recipient gate below keeps its own copy of the condition: tests/fps-server-drift
    // pins that exact line as the switch the DO host hands down.)
    let players = NO_ROWS;
    if (!(match.pvsCull || process.env.PVS_CULL === '1')) {
      if (!match.snapTables) match.snapTables = Array.from({ length: TABLES }, () => []);
      players = match.snapTables[(match.snapCount = (match.snapCount || 0) + 1) % TABLES];
      players.length = 0;
      for (let i = 0; i < order.length; i++) {
        const p = order[i];
        if (!p.hasEntity) continue;
        const row = packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil));
        for (let c = 0; c < row.length; c++) players.push(row[c]);
      }
    }
    const projectiles = projectileRows(match);
    const smokes = smokeRows(match);
    const fresh = updateScores(match);
    const scores = match.scoreTable;
    const info = bombInfo(match);
    const bomb = info ? packBombInfo(info) : null;
    const events = encodeEvents(match.events, tick);
    for (let k = 0; k < order.length; k++) {
      const p = order[k];
      const conn = p.room.conn;
      if (!conn) continue;
      if (p.snapConn !== conn) {
        clearPvsTarget(match, p);
        // A history belongs to one socket: its frame numbers mean nothing on another.
        p.snapConn = conn;
        for (const slot of p.snapHist) if (slot) slot.seq = 0;
        p.snapAck = 0;
      }
      const seq = (conn.snapSeq = (conn.snapSeq || 0) + 1);
      const base = baselineFor(p, seq);
      const f = _cur;
      f.seq = seq;
      f.tick = tick;
      f.time = t;
      f.ack = p.hasEntity ? p.state.lastSeq : 0;
      f.phase = match.phase;
      f.timeLeft = timeLeft;
      f.scoreA = match.teamScores[0];
      f.scoreB = match.teamScores[1];
      f.round = match.round;
      f.fresh = fresh;
      // A spectator's self is its never-spawned state (alive false): the client spectates
      // through the same dead-view path as a fallen player, with no body of its own.
      if (p.hasEntity || p.room.spectator) {
        f.selfBuf.set(packPlayerState(p.state));
        f.self = f.selfBuf;
      } else {
        f.self = null;
      }
      // The events of this frame: the shared encoding, unless the cull filtered this recipient's.
      let frameEvents = events;
      if (match.pvsCull || process.env.PVS_CULL === '1') {
        if (!p.visTables) p.visTables = Array.from({ length: TABLES }, () => []);
        const vis = p.visTables[seq % TABLES];
        vis.length = 0;
        const viewers = pvsViewers(match, p);
        _visible.clear();
        for (let i = 0; i < order.length; i++) {
          const target = order[i];
          if (!target.hasEntity || target === p) continue;
          if (!viewers.some((v) => canSeePlayer(match, v, target))) continue;
          _visible.add(target.id);
          const row = packPublicFromState(target.state, playerFlags(target.state, time < target.firingUntil));
          for (let c = 0; c < row.length; c++) vis.push(row[c]);
        }
        f.players = vis;
        // The events ride every frame: filter this recipient's from the verdicts just made and
        // encode them into the shared writer here, so the frame written below carries them before
        // the next recipient overwrites that view.
        if (match.events.length) frameEvents = encodeEvents(filterEvents(match, p, _visible) || match.events, tick);
      } else {
        f.players = players;
      }
      f.skip = p.id;
      f.projectiles = projectiles;
      f.smokes = smokes;
      f.scores = scores;
      f.bomb = bomb;
      f.revives = reviveRows(match, p);
      f.control = match.mode.id === 'sitehold'
        ? (match.siteControl?.contested ? 3 : match.siteControl?.holder || 0)
        : null;
      f.zombies = zombiesBlock(match, p);
      _w.reset();
      writeSnapshot(_w, f, base, frameEvents);
      // A copy per recipient (a socket may still hold the bytes it was given), from Node's pooled slabs.
      const bytes = Buffer.allocUnsafe(_w.len);
      bytes.set(_w.buf.subarray(0, _w.len));
      conn.send(bytes);
      const at = seq % SNAPSHOT_HISTORY;
      keep(p.snapHist[at] || (p.snapHist[at] = frameRecord()), f);
    }
    if (match.horde) match.horde.cues.length = 0;
  }
  match.events.length = 0;
}
