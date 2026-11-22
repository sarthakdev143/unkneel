// Snapshot building (CONTRACT 4.5, 6.3 step 9). Everything every recipient shares (the public
// player rows, projectiles, smokes, scores and the encoded events) is packed ONCE per snapshot;
// per recipient only its own full state is packed, and its frame is written as a delta against
// the newest frame it acknowledged (`p.snapAck`, from its input) that is still in its history.
// What a client rebuilds is exactly the full frame of protocol 14 (tests/server-snapshot.test.js
// holds the two together).

import { TICK_RATE } from '../shared/constants.js';
import {
  packPlayerState, packPublicFromState, packSmoke, packScoreRow, encodeEvents, writeSnapshot, SNAPSHOT_HISTORY,
} from '../shared/protocol.js';
import { ByteWriter } from '../shared/wire.js';
import { playerFlags } from '../shared/playerState.js';

/** Scores travel when a row changed and at least this often (ping refresh). */
const SCORES_EVERY_TICKS = TICK_RATE;
/** @type {number[]} */
const NO_ROWS = Object.freeze([]);
/** Reused for every frame: what it wrote is copied out (toBytes) before it is sent. */
const _w = new ByteWriter(2048);

/** Refresh every ScoreRow's ping from its connection. */
export function refreshPings(match) {
  for (const p of match.players.values()) p.score.ping = p.room.conn ? Math.round(p.room.conn.rtt) || 0 : 0;
}

/** @returns {import('../shared/types.js').ScoreRow[]} fresh copies (MatchInfo, tests) */
export function scoreRows(match) {
  refreshPings(match);
  const rows = [];
  for (const p of match.players.values()) rows.push({ ...p.score });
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
  for (let i = 0; i < order.length; i++) {
    const row = packScoreRow(order[i].score);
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
export function sendSnapshots(match) {
  const time = match.time;
  const order = match.order;
  let humans = 0;
  for (let i = 0; i < order.length; i++) if (order[i].room.conn) humans++;
  if (humans > 0) {
    const tick = match.tick;
    const t = Math.round(time);
    const timeLeft = match.phaseEndsAt > 0 ? Math.max(0, Math.round(match.phaseEndsAt - time)) : 0;
    // Shared by every recipient (and by their histories: never changed once built).
    const players = [];
    for (let i = 0; i < order.length; i++) {
      const p = order[i];
      if (!p.hasEntity) continue;
      const row = packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil));
      for (let c = 0; c < row.length; c++) players.push(row[c]);
    }
    const projectiles = projectileRows(match);
    const smokes = smokeRows(match);
    const fresh = updateScores(match);
    const scores = match.scoreTable;
    const events = encodeEvents(match.events, tick);
    for (let k = 0; k < order.length; k++) {
      const p = order[k];
      const conn = p.room.conn;
      if (!conn) continue;
      if (p.snapConn !== conn) {
        // A history belongs to one socket: its frame numbers mean nothing on another.
        p.snapConn = conn;
        p.snapHist.fill(null);
        p.snapAck = 0;
      }
      const seq = (conn.snapSeq = (conn.snapSeq || 0) + 1);
      const base = baselineFor(p, seq);
      const frame = {
        seq, tick, time: t, ack: p.hasEntity ? p.state.lastSeq : 0, phase: match.phase, timeLeft, scoreA: match.teamScores[0], scoreB: match.teamScores[1],
        fresh, self: p.hasEntity ? packPlayerState(p.state) : null, players, skip: p.id, projectiles, smokes, scores,
      };
      _w.reset();
      writeSnapshot(_w, frame, base, events);
      // A copy per recipient: a socket may still hold the bytes it was given when the writer is reused.
      conn.send(_w.toBytes());
      p.snapHist[seq % SNAPSHOT_HISTORY] = frame;
    }
  }
  match.events.length = 0;
}
