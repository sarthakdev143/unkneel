// Snapshot building (CONTRACT 4.5, 6.3 step 9). Everything every recipient
// shares (public player rows, projectiles, smokes, events, scores) is packed
// and serialised ONCE per snapshot into reused buffers; per recipient only
// its own full state is packed and the frame is put together from the
// prepared pieces. The result is byte-identical to encodeSnapshotPacked of
// shared/protocol.js (tests/server-snapshot.test.js holds the two together).

import { TICK_RATE } from '../shared/constants.js';
import {
  HOT, packPlayerState, packPublicFromState, packProjectile, packSmoke, packScoreRow, packEvent,
} from '../shared/protocol.js';
import { playerFlags } from '../shared/playerState.js';

/** Scores travel when a row changed and at least this often (ping refresh). */
const SCORES_EVERY_TICKS = TICK_RATE;
const EMPTY = '[]';

// Reused across snapshots and matches (the loop is single-threaded).
/** @type {number[]} */
const _rowIds = [];
/** @type {string[]} */
const _rowJson = [];
const _proj = { id: 0, kind: 0, x: 0, y: 0, z: 0, owner: 0 };

function jsonList(parts, count) {
  if (count === 0) return EMPTY;
  let s = `[${parts[0]}`;
  for (let i = 1; i < count; i++) s += `,${parts[i]}`;
  return `${s}]`;
}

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

function projectilesJson(match) {
  const list = match.projectiles;
  if (list.length === 0) return EMPTY;
  let s = '';
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    _proj.id = p.id;
    _proj.kind = p.kindIndex;
    _proj.x = p.x;
    _proj.y = p.y;
    _proj.z = p.z;
    _proj.owner = p.owner;
    s += (i === 0 ? '[' : ',') + JSON.stringify(packProjectile(_proj));
  }
  return `${s}]`;
}

function smokesJson(match) {
  // Clouds change only when one pops or expires: keep the serialised list between snapshots.
  if (match.smokesDirty) {
    const list = match.smokes;
    let s = EMPTY;
    if (list.length > 0) {
      s = '';
      for (let i = 0; i < list.length; i++) s += (i === 0 ? '[' : ',') + JSON.stringify(packSmoke(list[i]));
      s += ']';
    }
    match.smokesJson = s;
    match.smokesDirty = false;
  }
  return match.smokesJson;
}

function eventsJson(match) {
  const list = match.events;
  if (list.length === 0) return EMPTY;
  let s = '';
  for (let i = 0; i < list.length; i++) s += (i === 0 ? '[' : ',') + JSON.stringify(packEvent(list[i], match.tick));
  return `${s}]`;
}

function scoresJson(match) {
  if (!match.scoresDirty && match.tick - match.lastScoresTick < SCORES_EVERY_TICKS) return '0';
  refreshPings(match);
  match.scoresDirty = false;
  match.lastScoresTick = match.tick;
  const order = match.order;
  if (order.length === 0) return '0';
  let s = '';
  for (let i = 0; i < order.length; i++) s += (i === 0 ? '[' : ',') + JSON.stringify(packScoreRow(order[i].score));
  return `${s}]`;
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
  let rows = 0;
  if (humans > 0) {
    const head = `[${HOT.SNAPSHOT},${match.tick},${Math.round(time)},`;
    const timeLeft = match.phaseEndsAt > 0 ? Math.max(0, Math.round(match.phaseEndsAt - time)) : 0;
    const mid = `,${match.phase},${timeLeft},${match.teamScores[0]},${match.teamScores[1]},`;
    for (let i = 0; i < order.length; i++) {
      const p = order[i];
      if (!p.hasEntity) continue;
      _rowIds[rows] = p.id;
      _rowJson[rows] = JSON.stringify(packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil)));
      rows++;
    }
    const all = jsonList(_rowJson, rows);
    const tail = `,${projectilesJson(match)},${smokesJson(match)},${eventsJson(match)},${scoresJson(match)}]`;
    for (let k = 0; k < order.length; k++) {
      const p = order[k];
      const conn = p.room.conn;
      if (!conn) continue;
      if (!p.hasEntity) {
        // Still loading: no own state yet, everybody else is "other".
        conn.send(`${head}0${mid}0,${all}${tail}`);
        continue;
      }
      let others = '';
      let n = 0;
      for (let i = 0; i < rows; i++) {
        if (_rowIds[i] === p.id) continue;
        others += (n++ === 0 ? '[' : ',') + _rowJson[i];
      }
      others = n === 0 ? EMPTY : `${others}]`;
      conn.send(`${head}${p.state.lastSeq}${mid}${JSON.stringify(packPlayerState(p.state))},${others}${tail}`);
    }
  }
  for (let i = 0; i < rows; i++) _rowJson[i] = '';
  match.events.length = 0;
}
