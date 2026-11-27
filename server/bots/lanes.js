// Which way a push goes. A map's lanes are the thirds of its width across the
// line from one team's spawn to the other's: north, middle and south (the
// bot audit's lanes). Left to the planner, a long push takes the shortest way,
// and the shortest way between two spawns is down the middle, so the middle
// lane got nearly twice its share of the bots' time and the outer lanes half
// theirs. Now each long push is given a lane when it starts, as a squad
// leader would hand it out: the outer lanes more often than the middle, and a
// lane the side already has members pushing down less often. An outer lane's
// push walks to a waypoint in that lane first (a roomy place on the ground
// part-way along the map, between the bot and its goal), then on to its own
// goal; the lane is the push's for as long as it lasts (errands.js startPush).
// A short push, or a waypoint that would be a long detour, goes the direct way.

import { storeyOf } from './nav/grid.js';

export const LANE = Object.freeze({ NORTH: 0, MIDDLE: 1, SOUTH: 2 });
/** How often a push is sent down each lane, before the side's crowding: the middle is the planner's own way. */
export const LANE_BASE = Object.freeze([1, 0.6, 1]);
/** Each member of the side already pushing down a lane divides that lane's weight by 1 + LANE_CROWD. */
export const LANE_CROWD = 1;
/** A push shorter than this (metres, straight) goes the direct way... */
export const LANE_MIN_PUSH = 30;
/** ...and so does one covering less than this share of the spawn-to-spawn line. */
export const LANE_MIN_SPAN = 0.25;
/** A waypoint is taken only if going by it is at most LANE_DETOUR times the direct distance, plus LANE_DETOUR_ADD m. */
export const LANE_DETOUR = 1.5;
export const LANE_DETOUR_ADD = 8;
/** A lane's waypoint counts as passed this near (metres): the push goes on to its own goal without stopping there. */
export const VIA_REACH = 5;
/** Waypoints lie this far along the spawn-to-spawn line (0 = a team's spawn, 1 = the other's)... */
const VIA_U = [0.25, 0.75];
/** ...in the core of their lane (shares of the map's width): clear of the edges, and of the middle lane. */
const VIA_CORE = [[0.04, 0.27], [0.4, 0.6], [0.73, 0.96]];
/**
 * The waypoint lies between these shares of the way from the bot to its goal along the line: in the later part of
 * the push, so it walks most of the way down its lane and comes at its goal (often a fight) from the lane side.
 */
export const VIA_FROM = 0.45;
export const VIA_TO = 0.88;

/** @type {WeakMap<object, object|null>} */
const CACHE = new WeakMap();

/**
 * A map's lanes, worked out once per grid (null when the map has no two team spawns far apart, or the grid is not ready).
 * @param {import('./nav/grid.js').NavGrid} grid
 * @param {import('../../shared/types.js').BotMatchApi} api
 * @returns {{ax:number, az:number, ux:number, uz:number, len:number, wmin:number, wspan:number, via:Int32Array[], viaU:Float32Array[]}|null}
 */
export function laneGeometry(grid, api) {
  if (!grid.ready) return null;
  if (CACHE.has(grid)) return CACHE.get(grid);
  const geo = buildGeometry(grid, centre(api.spawns(1)), centre(api.spawns(2)));
  CACHE.set(grid, geo);
  return geo;
}

/** The lanes of a grid between two spawn centres (exported for the tests). */
export function buildGeometry(grid, a, b) {
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len < 20) return null;
  const geo = { ax: a.x, az: a.z, ux: dx / len, uz: dz / len, len, wmin: Infinity, wspan: 0, via: [], viaU: [] };
  let wmax = -Infinity;
  for (let c = 0; c < grid.clusterCount; c++) {
    if (!grid.cMain[c]) continue;
    const w = lateral(geo, grid.cX[c], grid.cZ[c]);
    if (w < geo.wmin) geo.wmin = w;
    if (w > wmax) wmax = w;
  }
  geo.wspan = wmax - geo.wmin;
  if (!(geo.wspan > 9)) return null;
  for (let l = 0; l < 3; l++) {
    const ids = [];
    const us = [];
    const roam = grid.roamClusters;
    for (let i = 0; i < roam.length; i++) {
      const c = roam[i];
      if (storeyOf(grid.cY[c]) !== 0) continue;
      const u = progress(geo, grid.cX[c], grid.cZ[c]);
      const f = (lateral(geo, grid.cX[c], grid.cZ[c]) - geo.wmin) / geo.wspan;
      if (u < VIA_U[0] || u > VIA_U[1] || f < VIA_CORE[l][0] || f > VIA_CORE[l][1]) continue;
      ids.push(c);
      us.push(u);
    }
    geo.via.push(Int32Array.from(ids));
    geo.viaU.push(Float32Array.from(us));
  }
  return geo;
}

/** The centre of a spawn list, or null. */
function centre(list) {
  if (!list || list.length === 0) return null;
  let x = 0;
  let z = 0;
  for (let i = 0; i < list.length; i++) {
    x += list[i].x;
    z += list[i].z;
  }
  return { x: x / list.length, z: z / list.length };
}

function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/** Metres across the spawn-to-spawn line (growing toward the south lane). */
function lateral(geo, x, z) {
  return (z - geo.az) * geo.ux - (x - geo.ax) * geo.uz;
}

/** How far along the spawn-to-spawn line a point is: 0 at team 1's spawn centre, 1 at team 2's. */
export function progress(geo, x, z) {
  return ((x - geo.ax) * geo.ux + (z - geo.az) * geo.uz) / geo.len;
}

/** The lane a point is in (LANE.*). */
export function laneAt(geo, x, z) {
  const f = (lateral(geo, x, z) - geo.wmin) / geo.wspan;
  return f < 1 / 3 ? LANE.NORTH : f < 2 / 3 ? LANE.MIDDLE : LANE.SOUTH;
}

/** Is a push's waypoint passed: within VIA_REACH of it, and in its lane (not cutting the corner from the middle)? */
export function viaPassed(geo, x, z, viaX, viaZ, lane) {
  return dist2(x, z, viaX, viaZ) < VIA_REACH * VIA_REACH && (!geo || laneAt(geo, x, z) === lane);
}

/**
 * The lane for a new push of a side: drawn by lot, LANE_BASE weighted, each lane's lot divided by
 * 1 + LANE_CROWD for every member of the side already pushing down it.
 * @param {Uint8Array|number[]} pushing members of the side pushing down each lane
 * @param {() => number} rnd
 */
export function pickLane(pushing, rnd) {
  const w0 = LANE_BASE[0] / (1 + LANE_CROWD * pushing[0]);
  const w1 = LANE_BASE[1] / (1 + LANE_CROWD * pushing[1]);
  const w2 = LANE_BASE[2] / (1 + LANE_CROWD * pushing[2]);
  const r = rnd() * (w0 + w1 + w2);
  return r < w0 ? LANE.NORTH : r < w0 + w1 ? LANE.MIDDLE : LANE.SOUTH;
}

/**
 * A waypoint for a push from (x, z) to (gx, gz) down `lane`: the entry node of a roam cluster of that lane that lies
 * between VIA_FROM and VIA_TO of the way from the one to the other along the spawn-to-spawn line, drawn by lot (a different place each push); -1 for the direct
 * way (the middle lane, a short push, or no waypoint that is not a long detour).
 */
export function laneVia(geo, grid, x, z, gx, gz, lane, rnd) {
  if (!geo || lane === LANE.MIDDLE || lane < 0) return -1;
  const direct = Math.sqrt(dist2(x, z, gx, gz));
  if (direct < LANE_MIN_PUSH) return -1;
  const u0 = progress(geo, x, z);
  const u1 = progress(geo, gx, gz);
  const span = Math.abs(u1 - u0);
  if (span < LANE_MIN_SPAN) return -1;
  const lo = Math.min(u0 + (u1 - u0) * VIA_FROM, u0 + (u1 - u0) * VIA_TO);
  const hi = Math.max(u0 + (u1 - u0) * VIA_FROM, u0 + (u1 - u0) * VIA_TO);
  const ids = geo.via[lane];
  const us = geo.viaU[lane];
  // The candidates in range, then a few draws among them for one that is no long detour.
  let first = -1;
  let count = 0;
  for (let i = 0; i < ids.length; i++) {
    if (us[i] < lo || us[i] > hi) continue;
    if (first < 0) first = i;
    count++;
  }
  if (count === 0) return -1;
  const most = direct * LANE_DETOUR + LANE_DETOUR_ADD;
  for (let tries = 0; tries < 6; tries++) {
    let k = Math.floor(rnd() * count);
    let i = first;
    for (;; i++) {
      if (us[i] < lo || us[i] > hi) continue;
      if (k-- === 0) break;
    }
    const c = ids[i];
    const via = Math.sqrt(dist2(x, z, grid.cX[c], grid.cZ[c])) + Math.sqrt(dist2(grid.cX[c], grid.cZ[c], gx, gz));
    if (via <= most) return grid.cNode[c];
  }
  return -1;
}
