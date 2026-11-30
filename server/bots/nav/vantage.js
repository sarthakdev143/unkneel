// Points of interest worked out from the finished grid: where a bot may roam
// to, which of those places are upstairs, and the vantage points worth holding
// (a long view in one direction with something solid close by). Last stage of
// the sliced build.

import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { yawFromDir } from '../../../shared/math.js';
import { storeyOf, ZONE_SIZE } from './grid.js';

const RAYS = 16;
const VIEW_MAX = 60;
const EYE = 1.5;
/** A vantage must see at least this far down its best sector. */
const MIN_VIEW = 14;
const MAX_VANTAGES = 56;
/** About this many clusters are scanned for vantage quality. */
const CANDIDATES = 420;

const _hit = createRayHit();
const _dist = new Float64Array(RAYS);
const RAY_X = new Float64Array(RAYS);
const RAY_Z = new Float64Array(RAYS);
for (let i = 0; i < RAYS; i++) {
  const a = (i / RAYS) * Math.PI * 2;
  RAY_X[i] = Math.cos(a);
  RAY_Z[i] = Math.sin(a);
}

/**
 * @param {import('./build.js').NavBuilder} builder
 * @returns {boolean} true when the stage is complete
 */
export function buildVantageStage(builder) {
  const grid = builder.grid;
  if (!builder.sub) builder.sub = { listing: true, at: 0, roam: [], upper: [], cursor: 0, stride: 1, best: new Map() };
  const sub = builder.sub;
  if (sub.listing) {
    // Where a bot may be sent: main-component clusters with standing room and space around them.
    const end = Math.min(grid.clusterCount, sub.at + 512);
    for (let c = sub.at; c < end; c++) {
      if (!grid.cMain[c] || grid.cCrouch[c] || grid.cClear[c] < 2) continue;
      sub.roam.push(c);
      if (storeyOf(grid.cY[c]) > 0) sub.upper.push(c);
    }
    sub.at = end;
    if (end < grid.clusterCount) return false;
    grid.roamClusters = Int32Array.from(sub.roam);
    grid.upperClusters = Int32Array.from(sub.upper);
    sub.stride = Math.max(1, Math.floor(sub.roam.length / CANDIDATES));
    sub.roam = sub.upper = null;
    sub.listing = false;
    return false;
  }
  const roam = grid.roamClusters;
  const world = builder.world;
  // One place per call: sixteen long rays are the most a slice should be asked for in one go.
  let budget = 1;
  while (sub.cursor < roam.length && budget-- > 0) {
    const c = roam[sub.cursor];
    sub.cursor += sub.stride;
    const node = grid.cNode[c];
    const x = grid.nodeX(node);
    const y = grid.nodeY[node];
    const z = grid.nodeZ(node);
    let nearest = VIEW_MAX;
    for (let i = 0; i < RAYS; i++) {
      const d = world.raycast(x, y + EYE, z, RAY_X[i], 0, RAY_Z[i], VIEW_MAX, RAY.BULLET, _hit) ? _hit.t : VIEW_MAX;
      _dist[i] = d;
      if (d < nearest) nearest = d;
    }
    // Something to stand against: a wall within reach, or a ledge / wall on the grid.
    if (nearest > 2.2 && grid.clear[node] > 5) continue;
    let bestView = 0;
    let bestRay = 0;
    for (let i = 0; i < RAYS; i++) {
      const view = (_dist[(i + RAYS - 1) % RAYS] + _dist[i] * 2 + _dist[(i + 1) % RAYS]) * 0.25;
      if (view > bestView) {
        bestView = view;
        bestRay = i;
      }
    }
    if (bestView < MIN_VIEW) continue;
    const storey = storeyOf(y);
    const score = bestView + storey * 9;
    const key = grid.cZone[c];
    const old = sub.best.get(key);
    if (old && old.score >= score) continue;
    sub.best.set(key, { node, x, y, z, yaw: yawFromDir(RAY_X[bestRay], RAY_Z[bestRay]), view: bestView, storey, score });
  }
  if (sub.cursor < roam.length) return false;
  const list = [...sub.best.values()].sort((a, b) => b.score - a.score || a.node - b.node);
  // Keep vantages apart so a team spreads over them.
  const kept = [];
  for (const v of list) {
    if (kept.length >= MAX_VANTAGES) break;
    let close = false;
    for (const k of kept) {
      if (k.storey === v.storey && (k.x - v.x) ** 2 + (k.z - v.z) ** 2 < (ZONE_SIZE * 0.7) ** 2) close = true;
    }
    if (!close) kept.push(v);
  }
  grid.vantages = kept;
  // The fewer high places a map has, the more each of them is worth holding.
  let up = 0;
  for (const v of kept) if (v.storey > 0) up++;
  grid.highGround = up > 0 ? Math.min(4.5, Math.max(1.6, 2 * Math.sqrt((kept.length - up) / up / 2.5))) : 1;
  return true;
}
