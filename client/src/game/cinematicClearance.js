// Keeps the menu camera out of the scenery (CONTRACT 7.6). A map lists shots,
// not a flight plan: the way from one shot to the next may lead through a
// wall, a roof, a parked truck. Given the densely sampled path and the map's
// solids this file works out how far every sample has to be lifted so that
// the whole flight has open air around it, as the lowest smooth profile that
// does: the camera rises ahead of an obstacle like a drone would, passes
// over it and settles back onto the authored line.
//
// What cannot be cleared within LIFT_MAX (a mast, a shot buried in a wall) is
// reported as blocked; the path then cuts instead of flying that stretch.
// Pure: no DOM, no ctx.

import { SOLID } from '../../../shared/constants.js';

/** Metres of open air the camera keeps on every side. */
export const CLEARANCE = 0.6;
/** The camera never climbs further than this above its authored line: beyond it a cut reads better than a climb. */
export const LIFT_MAX = 14;
/** Rise over run of the climbs and descents the lift adds wherever there is room for them. */
const GENTLE_SLOPE = 0.5;
/** The steepest it gets: only next to a shot, to still arrive on the shot as authored. */
const SHOT_SLOPE = 1.8;
/** Samples of the box blur (applied twice) that rounds the profile. */
const BLUR = 1;
/** A dip in the lift shorter than twice this many samples is not flown: the camera holds its height across it. */
const BRIDGE = 8;
const MAX_PASSES = 80;
const EPS = 1e-3;

/**
 * Is this solid something the camera would be seen clipping through? Drawn
 * geometry (walls, roofs, trim: bullets pass trim, the eye does not), and the
 * collision of something drawn (props, ramps). Invisible barriers are not.
 * @param {{flags:number}} solid
 */
export function isVisibleSolid(solid) {
  if (solid.flags & SOLID.CLIP) return false; // a player clip is never drawn
  return (solid.flags & SOLID.NO_RENDER) === 0 || (solid.flags & (SOLID.PROP | SOLID.STEP)) !== 0;
}

/**
 * The boxes of everything visible, flattened for the scans below.
 * @param {ReadonlyArray<{min:number[], max:number[], flags:number}>} solids
 * @returns {Float64Array} six numbers per box: min x, y, z, max x, y, z
 */
export function visibleBoxes(solids) {
  const boxes = [];
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s && s.min && s.max && isVisibleSolid(s)) boxes.push(s.min[0], s.min[1], s.min[2], s.max[0], s.max[1], s.max[2]);
  }
  return Float64Array.from(boxes);
}

/** Does the cube of half-size `r` around a point touch any of the boxes? */
export function boxesTouch(boxes, x, y, z, r) {
  for (let b = 0; b < boxes.length; b += 6) {
    if (boxes[b] < x + r && boxes[b + 3] > x - r && boxes[b + 2] < z + r && boxes[b + 5] > z - r && boxes[b + 1] < y + r && boxes[b + 4] > y - r) return true;
  }
  return false;
}

/**
 * For every stretch of a closed path (sample k to sample k + 1) the height
 * spans of everything visible within `radius` of it, seen from above.
 * @param {Float64Array} boxes from visibleBoxes
 * @param {Float64Array} xs @param {Float64Array} zs sample positions
 * @param {number} count
 * @param {number} [radius]
 * @returns {{start: Int32Array, spans: Float64Array}} stretch k owns spans[start[k] .. start[k + 1]) as (bottom, top) pairs
 */
export function buildColumns(boxes, xs, zs, count, radius = CLEARANCE) {
  const start = new Int32Array(count + 1);
  const spans = [];
  for (let k = 0; k < count; k++) {
    const k1 = k + 1 === count ? 0 : k + 1;
    const x0 = Math.min(xs[k], xs[k1]) - radius;
    const x1 = Math.max(xs[k], xs[k1]) + radius;
    const z0 = Math.min(zs[k], zs[k1]) - radius;
    const z1 = Math.max(zs[k], zs[k1]) + radius;
    start[k] = spans.length;
    for (let b = 0; b < boxes.length; b += 6) {
      if (boxes[b] < x1 && boxes[b + 3] > x0 && boxes[b + 2] < z1 && boxes[b + 5] > z0) spans.push(boxes[b + 1], boxes[b + 4]);
    }
  }
  start[count] = spans.length;
  return { start, spans: Float64Array.from(spans) };
}

/** How far the height range lo..hi has to move up to leave everything in column k (0 = it is free). */
export function raise(columns, k, lo, hi) {
  const { start, spans } = columns;
  const from = start[k];
  const to = start[k + 1];
  let d = 0;
  for (let again = true; again; ) {
    again = false;
    for (let i = from; i < to; i += 2) {
      if (spans[i] < hi + d && spans[i + 1] > lo + d) {
        d = spans[i + 1] - lo + EPS;
        again = true;
      }
    }
  }
  return d;
}

function blur(src, count) {
  const out = new Float64Array(count);
  const width = 2 * BLUR + 1;
  for (let k = 0; k < count; k++) {
    let sum = 0;
    for (let j = -BLUR; j <= BLUR; j++) sum += src[(k + j + count) % count];
    out[k] = sum / width;
  }
  return out;
}

/** Running maximum (or minimum) over `reach` samples either side, round the loop. */
function spread(src, count, reach, pickMax) {
  const out = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    let m = src[k];
    for (let j = -reach; j <= reach; j++) {
      const v = src[(k + j + count * reach) % count];
      if (pickMax ? v > m : v < m) m = v;
    }
    out[k] = m;
  }
  return out;
}

/** The lowest profile above `src` whose slope never exceeds `slope` (a ramp up to and down from every rise). */
function ramps(src, run, count, slope) {
  const e = Float64Array.from(src);
  // Twice round the loop each way, so a ramp can wrap past the first sample.
  for (let i = 0; i < 2 * count; i++) {
    const k = i % count;
    const k1 = (k + 1) % count;
    e[k1] = Math.max(e[k1], e[k] - slope * run[k]);
  }
  for (let i = 2 * count; i > 0; i--) {
    const k = i % count;
    const k0 = (k - 1 + count) % count;
    e[k0] = Math.max(e[k0], e[k] - slope * run[k0]);
  }
  return e;
}

/**
 * The smooth profile flown for the requirement `need` (it is nowhere below it). Away from the
 * shots it is the comfortable one: gentle ramps, short dips bridged. At a shot it comes down as
 * far as the requirement lets it, steeply if it has to, so the authored framing is kept
 * wherever the scenery leaves room for it.
 * @param {Float64Array} need @param {Float64Array} run horizontal metres from sample k to k + 1
 * @param {number} count @param {ArrayLike<number>} shots sample index of every shot
 */
function envelope(need, run, count, shots) {
  // Widened by the reach of the smoothing, so smoothing cannot dip under a requirement.
  const hard = spread(need, count, 2 * BLUR, true);
  const lowest = ramps(hard, run, count, SHOT_SLOPE);
  const bridged = spread(spread(hard, count, BRIDGE, true), count, BRIDGE, false);
  const comfortable = ramps(bridged, run, count, GENTLE_SLOPE);
  // How high the profile may be near a shot: its lowest there, opening upwards with distance.
  const cap = new Float64Array(count).fill(Infinity);
  for (let i = 0; i < shots.length; i++) {
    for (let j = -2 * BLUR; j <= 2 * BLUR; j++) {
      const k = (shots[i] + j + count) % count;
      cap[k] = Math.min(cap[k], lowest[shots[i]]);
    }
  }
  for (let i = 0; i < 2 * count; i++) {
    const k = i % count;
    const k1 = (k + 1) % count;
    cap[k1] = Math.min(cap[k1], cap[k] + SHOT_SLOPE * run[k]);
  }
  for (let i = 2 * count; i > 0; i--) {
    const k = i % count;
    const k0 = (k - 1 + count) % count;
    cap[k0] = Math.min(cap[k0], cap[k] + SHOT_SLOPE * run[k0]);
  }
  const e = new Float64Array(count);
  for (let k = 0; k < count; k++) e[k] = Math.max(lowest[k], Math.min(comfortable[k], cap[k]));
  return blur(blur(e, count), count);
}

/**
 * @param {Float64Array} baseY authored height of each sample
 * @param {Float64Array} run horizontal metres from sample k to k + 1 (closed)
 * @param {{start: Int32Array, spans: Float64Array}} columns from buildColumns
 * @param {number} count
 * @param {ArrayLike<number>} shots sample index of every shot (the profile comes back down to them)
 * @param {number} [radius]
 * @returns {{lift: Float64Array, blocked: Uint8Array}} metres to add to each sample; blocked[k] = 1 when the
 *   stretch from sample k to k + 1 cannot be flown at any permitted height
 */
export function solveLifts(baseY, run, columns, count, shots, radius = CLEARANCE) {
  const need = new Float64Array(count);
  const blocked = new Uint8Array(count);
  let lift = new Float64Array(count);
  for (let pass = 0; pass <= MAX_PASSES; pass++) {
    let dirty = false;
    for (let k = 0; k < count; k++) {
      if (blocked[k]) continue;
      const k1 = k + 1 === count ? 0 : k + 1;
      const ya = baseY[k] + lift[k];
      const yb = baseY[k1] + lift[k1];
      const d = raise(columns, k, Math.min(ya, yb) - radius, Math.max(ya, yb) + radius);
      if (d <= 0) continue;
      if (pass === MAX_PASSES || lift[k] + d > LIFT_MAX || lift[k1] + d > LIFT_MAX) {
        blocked[k] = 1;
        continue;
      }
      need[k] = Math.max(need[k], lift[k] + d);
      need[k1] = Math.max(need[k1], lift[k1] + d);
      dirty = true;
    }
    if (!dirty) break;
    lift = envelope(need, run, count, shots);
  }
  return { lift, blocked };
}
