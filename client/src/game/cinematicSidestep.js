// Sideways detours for the menu camera. Something much taller than it is wide
// (a crane leg, a mast, a lamp post) standing on the authored line is passed
// beside, not climbed: a step of a metre to one side is a far smaller move than
// a rise of six. Walls and buildings are too wide to qualify and are left to
// the lift (cinematicClearance.js), which also checks whatever this file
// returns: a detour can only make the flight nicer, never unsafe.
// Pure: no DOM, no ctx.

import { CLEARANCE, raise, boxesTouch } from './cinematicClearance.js';

/** An obstacle the camera would have to climb at least this far is worth going round... */
const TALL = 2.5;
/** ...if it blocks no more than this many metres of the flight (a wall is not a mast)... */
const RUN_MAX = 6;
/** ...and a step of at most this many metres to one side clears it. */
const SIDE_MAX = 2.5;
const SIDE_STEP = 0.25;
/** The room the detour keeps: the clearance plus the spacing of the samples, so the lift agrees that it is clear. */
const ROOM = CLEARANCE + 0.5;
/** Samples either side of the obstacle that are moved by the full step. */
const MARGIN = 2;
/** Sideways metres per metre flown: the detour swings out and back gently. */
const SWING = 0.45;
/** Samples of the box blur (applied twice) that rounds the swing. */
const BLUR = 2;
/** The path stays this far inside the bounds of the map. */
const EDGE = 0.75;

function blur(src, count) {
  const out = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    let sum = 0;
    for (let j = -BLUR; j <= BLUR; j++) sum += src[(k + j + count * BLUR) % count];
    out[k] = sum / (2 * BLUR + 1);
  }
  return out;
}

/**
 * The smooth swing for the steps asked for in `want` (all of one sign, given as magnitudes):
 * never less than asked, ramping in and out at SWING, back to zero at every shot.
 */
function swing(want, run, count, shots) {
  const reach = 2 * BLUR;
  const e = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    let m = 0;
    for (let j = -reach; j <= reach; j++) m = Math.max(m, want[(k + j + count * reach) % count]);
    e[k] = m;
  }
  const cap = new Float64Array(count).fill(Infinity);
  for (let i = 0; i < shots.length; i++) for (let j = -reach; j <= reach; j++) cap[(shots[i] + j + count) % count] = 0;
  for (let i = 0; i < 2 * count; i++) {
    const k = i % count;
    const k1 = (k + 1) % count;
    e[k1] = Math.max(e[k1], e[k] - SWING * run[k]);
    cap[k1] = Math.min(cap[k1], cap[k] + SWING * run[k]);
  }
  for (let i = 2 * count; i > 0; i--) {
    const k = i % count;
    const k0 = (k - 1 + count) % count;
    e[k0] = Math.max(e[k0], e[k] - SWING * run[k0]);
    cap[k0] = Math.min(cap[k0], cap[k] + SWING * run[k0]);
  }
  for (let k = 0; k < count; k++) e[k] = Math.min(e[k], cap[k]);
  return blur(blur(e, count), count);
}

/**
 * @param {Float64Array} boxes from visibleBoxes
 * @param {{start: Int32Array, spans: Float64Array}} columns from buildColumns, for the samples as they are
 * @param {Float64Array} xs @param {Float64Array} ys @param {Float64Array} zs the samples of the closed path
 * @param {number} count
 * @param {ArrayLike<number>} shots sample index of every shot (they are never moved)
 * @param {{min:number[], max:number[]}|null} bounds
 * @returns {{dx: Float64Array, dz: Float64Array, detours: number}|null} what to add to each sample, or null when nothing is worth stepping round
 */
export function solveSidesteps(boxes, columns, xs, ys, zs, count, shots, bounds) {
  // Where the line runs into something tall.
  const tall = new Uint8Array(count);
  let any = false;
  for (let k = 0; k < count; k++) {
    if (raise(columns, k, ys[k] - CLEARANCE, ys[k] + CLEARANCE) > TALL) {
      tall[k] = 1;
      tall[k + 1 === count ? 0 : k + 1] = 1;
      any = true;
    }
  }
  if (!any) return null;
  // The level direction to the LEFT of the flight at every sample, and the metres between samples.
  const nx = new Float64Array(count);
  const nz = new Float64Array(count);
  const run = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const k0 = (k - 1 + count) % count;
    const k1 = (k + 1) % count;
    const fx = xs[k1] - xs[k0];
    const fz = zs[k1] - zs[k0];
    const len = Math.sqrt(fx * fx + fz * fz) || 1;
    nx[k] = fz / len;
    nz[k] = -fx / len;
    run[k] = Math.sqrt((xs[k1] - xs[k]) ** 2 + (zs[k1] - zs[k]) ** 2);
  }
  const inside = (x, z) => !bounds || (x > bounds.min[0] + EDGE && x < bounds.max[0] - EDGE && z > bounds.min[2] + EDGE && z < bounds.max[2] - EDGE);
  const free = (k, step) => {
    const x = xs[k] + nx[k] * step;
    const z = zs[k] + nz[k] * step;
    return inside(x, z) && !boxesTouch(boxes, x, ys[k], z, ROOM);
  };

  // One detour per run of blocked samples that is short enough to be a mast and not a wall.
  /** @type {Array<{from:number, length:number, step:number}>} */
  const detours = [];
  let first = 0;
  while (first < count && tall[first]) first++;
  if (first === count) return null;
  for (let i = 1; i <= count; i++) {
    const k = (first + i) % count;
    if (!tall[k] || tall[(k - 1 + count) % count]) continue;
    let length = 0;
    let metres = 0;
    while (tall[(k + length) % count]) {
      metres += run[(k + length) % count];
      length += 1;
    }
    if (metres > RUN_MAX) continue;
    const from = k - MARGIN;
    const span = length + 2 * MARGIN;
    let step = 0;
    for (let size = SIDE_STEP; size <= SIDE_MAX && step === 0; size += SIDE_STEP) {
      for (const side of [1, -1]) {
        let clear = true;
        for (let j = 0; j < span && clear; j++) clear = free((from + j + count) % count, side * size);
        if (clear) {
          step = side * size;
          break;
        }
      }
    }
    if (step !== 0) detours.push({ from, length: span, step });
  }

  // All or nothing: a detour whose swing does not come out clear (too near a shot to reach its
  // step, or swinging into something else) is dropped, and that obstacle is climbed after all.
  const offset = new Float64Array(count);
  for (let round = 0; round <= detours.length; round++) {
    const left = new Float64Array(count);
    const right = new Float64Array(count);
    let live = 0;
    for (const d of detours) {
      if (d.step === 0) continue;
      live += 1;
      for (let j = 0; j < d.length; j++) (d.step > 0 ? left : right)[(d.from + j + count) % count] = Math.abs(d.step);
    }
    if (live === 0) return null;
    const l = swing(left, run, count, shots);
    const r = swing(right, run, count, shots);
    for (let k = 0; k < count; k++) offset[k] = l[k] - r[k];
    let dropped = false;
    for (const d of detours) {
      if (d.step === 0) continue;
      // Its whole swing: outwards from the obstacle for as long as the samples are moved its way.
      let ok = true;
      const moved = (k) => (d.step > 0 ? offset[k] > 0.02 : offset[k] < -0.02);
      for (let j = 0; j < d.length && ok; j++) ok = free((d.from + j + count) % count, offset[(d.from + j + count) % count]) && Math.abs(offset[(d.from + j + count) % count]) > Math.abs(d.step) - 0.05;
      for (let j = 1; j < count && ok; j++) {
        const k = (d.from - j + count * 2) % count;
        if (!moved(k)) break;
        ok = free(k, offset[k]);
      }
      for (let j = 0; j < count && ok; j++) {
        const k = (d.from + d.length + j) % count;
        if (!moved(k)) break;
        ok = free(k, offset[k]);
      }
      if (!ok) {
        d.step = 0;
        dropped = true;
      }
    }
    if (!dropped) break;
  }
  const dx = new Float64Array(count);
  const dz = new Float64Array(count);
  let kept = 0;
  for (const d of detours) if (d.step !== 0) kept += 1;
  if (kept === 0) return null;
  for (let k = 0; k < count; k++) {
    dx[k] = nx[k] * offset[k];
    dz[k] = nz[k] * offset[k];
  }
  return { dx, dz, detours: kept };
}
