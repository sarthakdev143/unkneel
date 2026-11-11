// The menu / loading camera path (CONTRACT 7.6): a closed centripetal
// Catmull-Rom spline through the shots of `mapDef.cinematic`, flown as one
// slow, continuous drift. Pure: no DOM, no ctx.
//
// Position. Centripetal parameterisation never loops or overshoots between
// unevenly spaced shots, which a uniform spline does. The spline is sampled
// every half metre and, when the map's solids are supplied, lifted over
// whatever stands between two shots (cinematicClearance.js): the camera never
// passes through or within arm's reach of anything visible. A stretch that
// cannot be cleared is not flown at all: the camera cuts to the next shot.
//
// Orientation. Each shot's own yaw and pitch are interpolated (shortest way
// round, without overshoot), not a look-at point: a camera that tracks a
// moving point whips round whenever its path passes close to that point.
//
// Pace. Time is spent in proportion to distance flown plus angle turned, so
// neither a long dolly nor a wide pan rushes, and the turn rate has a ceiling.

import { clamp, lerp, wrapAngle, yawFromDir, pitchFromDir } from '../../../shared/math.js';
import { CLEARANCE, visibleBoxes, buildColumns, solveLifts } from './cinematicClearance.js';
import { solveSidesteps } from './cinematicSidestep.js';

/** @typedef {import('../../../shared/types.js').CameraShot} CameraShot */
/** @typedef {{x:number, y:number, z:number, yaw:number, pitch:number}} CameraPose */

/** Metres between samples of the path; less than twice the clearance, so the checked boxes overlap. */
const SAMPLE_SPACING = 0.5;
const MIN_LEG_SAMPLES = 8;
const MAX_LEG_SAMPLES = 240;
/** Metres per second the camera drifts at when it is not turning. */
const DRIFT_SPEED = 2.8;
/** Metres of travel one radian of turning costs: at DRIFT_SPEED the view turns at most about 11 degrees a second. */
const TURN_COST = 13;
/** Samples of the box blur (applied twice) that evens out changes of pace. */
const PACE_BLUR = 5;
/** A metre of climb or descent takes as long as this many metres of level flight. */
const VERTICAL_COST = 2;
const MIN_LOOP_S = 40;
const MAX_LOOP_S = 100;
/** The view never tips up or down more steeply than about this (radians, approached smoothly). */
const PITCH_LIMIT = 0.85;
/** A lifted camera tilts down as if its subject were at least this far away. */
const SUBJECT_MIN = 8;
/** The spline may swing wide between two shots; it is eased back before it comes this close to the edge of the map. */
const EDGE_MARGIN = 0.75;
const EDGE_KNEE = 1;
/** A leg that ends in a cut is shown for at least this many metres' worth of time. */
const CUT_MIN_RUN = 5;

function dist3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** `v` kept inside lo..hi: unchanged until EDGE_KNEE short of a limit, then approaching it smoothly, never reaching it. */
function softLimit(v, lo, hi) {
  if (!(hi - lo > 2 * EDGE_KNEE)) return v;
  if (v > hi - EDGE_KNEE) return hi - EDGE_KNEE * Math.exp((hi - EDGE_KNEE - v) / EDGE_KNEE);
  if (v < lo + EDGE_KNEE) return lo + EDGE_KNEE * Math.exp((v - lo - EDGE_KNEE) / EDGE_KNEE);
  return v;
}

/** One axis of a non-uniform Catmull-Rom segment between p1 (at t1) and p2 (at t2). */
function axis(p0, p1, p2, p3, t0, t1, t2, t3, t) {
  const a1 = ((t1 - t) * p0 + (t - t0) * p1) / (t1 - t0);
  const a2 = ((t2 - t) * p1 + (t - t1) * p2) / (t2 - t1);
  const a3 = ((t3 - t) * p2 + (t - t2) * p3) / (t3 - t2);
  const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
  const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
  return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
}

/**
 * Point on the centripetal Catmull-Rom segment from `p1` to `p2`.
 * @param {number[]} p0 @param {number[]} p1 @param {number[]} p2 @param {number[]} p3 [x, y, z] control points
 * @param {number} u 0..1 along the segment
 * @param {{x:number, y:number, z:number}} out
 */
export function centripetalPoint(p0, p1, p2, p3, u, out) {
  // Knot spacing is the square root of the chord length; coincident points get a tiny spacing.
  const t0 = 0;
  const t1 = t0 + Math.max(Math.sqrt(dist3(p0, p1)), 1e-3);
  const t2 = t1 + Math.max(Math.sqrt(dist3(p1, p2)), 1e-3);
  const t3 = t2 + Math.max(Math.sqrt(dist3(p2, p3)), 1e-3);
  const t = t1 + (t2 - t1) * clamp(u, 0, 1);
  out.x = axis(p0[0], p1[0], p2[0], p3[0], t0, t1, t2, t3, t);
  out.y = axis(p0[1], p1[1], p2[1], p3[1], t0, t1, t2, t3, t);
  out.z = axis(p0[2], p1[2], p2[2], p3[2], t0, t1, t2, t3, t);
  return out;
}

/**
 * Slope at a knot for a cubic that never overshoots its keys (Fritsch-Carlson):
 * zero at a turning point, else the weighted harmonic mean of the two secants.
 * @param {number} d0 secant slope before the knot @param {number} d1 after it
 * @param {number} h0 length of the interval before @param {number} h1 after
 */
function knotSlope(d0, d1, h0, h1) {
  if (d0 * d1 <= 0) return 0;
  const w0 = 2 * h1 + h0;
  const w1 = h1 + 2 * h0;
  return (w0 + w1) / (w0 / d0 + w1 / d1);
}

/** Cubic Hermite from `a` (slope `ma`) to `a + delta` (slope `mb`), slopes per unit of u. */
function hermite(a, delta, ma, mb, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return a + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * delta + (u3 - u2) * mb;
}

function staticPath(shot, yaw, pitch) {
  return {
    duration: MIN_LOOP_S,
    length: 0,
    lifts: [0],
    cuts: 0,
    detours: 0,
    sample(phase, out) {
      out.x = shot.pos[0];
      out.y = shot.pos[1];
      out.z = shot.pos[2];
      out.yaw = yaw;
      out.pitch = pitch;
      return true;
    },
  };
}

/**
 * @param {ReadonlyArray<CameraShot>} shots at least 2 for a moving path
 * @param {object} [opts]
 * @param {ReadonlyArray<{min:number[], max:number[], flags:number}>} [opts.solids] `mapDef.solids`: the path is
 *   lifted over (or cut around) whatever of it is visible. Without it the path is flown exactly as authored.
 * @param {{min:number[], max:number[]}} [opts.bounds] `mapDef.bounds`: the path stays inside them (x and z)
 * @returns {{duration:number, length:number, lifts:number[], cuts:number, detours:number, sample(phase:number, out:CameraPose): boolean}|null}
 *   `lifts[i]` = the most leg i (shot i to shot i + 1) is raised, metres; `cuts` = legs that end in a cut;
 *   `detours` = tall, narrow obstacles passed beside instead of over
 */
export function createCinematicPath(shots, opts = {}) {
  const list = (shots || []).filter((s) => s && Array.isArray(s.pos) && Array.isArray(s.look));
  const n = list.length;
  if (n === 0) return null;
  const pos = list.map((s) => s.pos);
  const at = (i) => pos[((i % n) + n) % n];

  // The view each shot was authored with.
  const shotYaw = new Float64Array(n + 1);
  const shotPitch = new Float64Array(n + 1);
  const shotReach = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const dx = list[i].look[0] - pos[i][0];
    const dy = list[i].look[1] - pos[i][1];
    const dz = list[i].look[2] - pos[i][2];
    const flat = dx * dx + dz * dz;
    const yaw = flat > 1e-9 ? yawFromDir(dx, dz) : i > 0 ? shotYaw[i - 1] : 0;
    // Unwrapped: each shot is reached the short way round from the one before.
    shotYaw[i] = i > 0 ? shotYaw[i - 1] + wrapAngle(yaw - shotYaw[i - 1]) : yaw;
    shotPitch[i] = flat + dy * dy > 1e-9 ? pitchFromDir(dx, dy, dz) : 0;
    shotReach[i] = Math.sqrt(flat + dy * dy);
  }
  if (n === 1) return staticPath(list[0], shotYaw[0], shotPitch[0]);
  // Entry n is shot 0 again, one loop later (the view may have turned a whole circle on the way).
  shotYaw[n] = shotYaw[n - 1] + wrapAngle(shotYaw[0] - shotYaw[n - 1]);
  shotPitch[n] = shotPitch[0];
  shotReach[n] = shotReach[0];
  const winding = shotYaw[n] - shotYaw[0];

  // ---------------------------------------------------------- samples ---
  const scratch = { x: 0, y: 0, z: 0 };
  const legSamples = new Int32Array(n);
  const legStart = new Int32Array(n + 1);
  const legLength = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let len = 0;
    let px = pos[i][0];
    let py = pos[i][1];
    let pz = pos[i][2];
    for (let j = 1; j <= 16; j++) {
      centripetalPoint(at(i - 1), at(i), at(i + 1), at(i + 2), j / 16, scratch);
      len += Math.sqrt((scratch.x - px) * (scratch.x - px) + (scratch.y - py) * (scratch.y - py) + (scratch.z - pz) * (scratch.z - pz));
      px = scratch.x;
      py = scratch.y;
      pz = scratch.z;
    }
    legLength[i] = len;
    legSamples[i] = clamp(Math.ceil(len / SAMPLE_SPACING), MIN_LEG_SAMPLES, MAX_LEG_SAMPLES);
    legStart[i + 1] = legStart[i] + legSamples[i];
  }
  const total = legStart[n];
  const bounds = opts.bounds && Array.isArray(opts.bounds.min) && Array.isArray(opts.bounds.max) ? opts.bounds : null;
  const leg = new Int32Array(total);
  const along = new Float64Array(total);
  const bx = new Float64Array(total);
  const by = new Float64Array(total);
  const bz = new Float64Array(total);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < legSamples[i]; j++) {
      const k = legStart[i] + j;
      leg[k] = i;
      along[k] = j / legSamples[i];
      centripetalPoint(at(i - 1), at(i), at(i + 1), at(i + 2), along[k], scratch);
      bx[k] = bounds ? softLimit(scratch.x, bounds.min[0] + EDGE_MARGIN, bounds.max[0] - EDGE_MARGIN) : scratch.x;
      by[k] = scratch.y;
      bz[k] = bounds ? softLimit(scratch.z, bounds.min[2] + EDGE_MARGIN, bounds.max[2] - EDGE_MARGIN) : scratch.z;
    }
  }

  // ------------------------------------------------------------ lifts ---
  let lift = new Float64Array(total);
  let blocked = null;
  let detours = 0;
  if (opts.solids && opts.solids.length > 0) {
    const boxes = visibleBoxes(opts.solids);
    const shotSamples = legStart.subarray(0, n);
    let columns = buildColumns(boxes, bx, bz, total, CLEARANCE);
    // Round what is tall and narrow, then over whatever is still in the way.
    const side = solveSidesteps(boxes, columns, bx, by, bz, total, shotSamples, bounds);
    if (side) {
      for (let k = 0; k < total; k++) {
        bx[k] += side.dx[k];
        bz[k] += side.dz[k];
      }
      detours = side.detours;
      columns = buildColumns(boxes, bx, bz, total, CLEARANCE);
    }
    const run = new Float64Array(total);
    for (let k = 0; k < total; k++) {
      const k1 = k + 1 === total ? 0 : k + 1;
      run[k] = Math.sqrt((bx[k1] - bx[k]) * (bx[k1] - bx[k]) + (bz[k1] - bz[k]) * (bz[k1] - bz[k]));
    }
    const solved = solveLifts(by, run, columns, total, shotSamples, CLEARANCE);
    lift = solved.lift;
    blocked = solved.blocked;
  }
  const lifts = new Array(n).fill(0);
  for (let k = 0; k < total; k++) if (lift[k] > lifts[leg[k]]) lifts[leg[k]] = lift[k];

  // ------------------------------------------------------ orientation ---
  // The view is a cubic in the position spline's own knot parameter (the square root of the chord,
  // as in centripetalPoint), with a slope at every shot that both legs share: the rate of turn
  // is then as continuous along the path as the direction of flight is.
  const yawSlope = new Float64Array(n + 1);
  const pitchSlope = new Float64Array(n + 1);
  const span = (i) => Math.max(Math.sqrt(dist3(at(i), at(i + 1))), 1e-3);
  for (let i = 0; i < n; i++) {
    const h0 = span(i - 1);
    const h1 = span(i);
    const before = i > 0 ? i - 1 : n - 1;
    yawSlope[i] = knotSlope((shotYaw[before + 1] - shotYaw[before]) / h0, (shotYaw[i + 1] - shotYaw[i]) / h1, h0, h1);
    pitchSlope[i] = knotSlope((shotPitch[before + 1] - shotPitch[before]) / h0, (shotPitch[i + 1] - shotPitch[i]) / h1, h0, h1);
  }
  yawSlope[n] = yawSlope[0];
  pitchSlope[n] = pitchSlope[0];

  // ------------------------------------------------- the final table ---
  // Samples in flight order; a leg with a blocked stretch keeps only its start and ends in a cut.
  const xs = [];
  const ys = [];
  const zs = [];
  const yaws = [];
  const pitches = [];
  const legOf = [];
  /** jump[k] = 1: the camera cuts from sample k to sample k + 1 instead of flying. */
  const jump = [];
  /** hold[k] > 0: the camera rests on sample k (a repeat of the one before) for this much path length. */
  const hold = [];
  let cuts = 0;
  const add = (k) => {
    const i = leg[k];
    const u = along[k];
    const h = span(i);
    let pitch = hermite(shotPitch[i], shotPitch[i + 1] - shotPitch[i], pitchSlope[i] * h, pitchSlope[i + 1] * h, u);
    if (lift[k] > 0) {
      // Craned up, the camera keeps its subject in frame.
      const reach = Math.max(lerp(shotReach[i], shotReach[i + 1], u), SUBJECT_MIN);
      pitch = Math.atan2(reach * Math.sin(pitch) - lift[k], reach * Math.cos(pitch));
    }
    xs.push(bx[k]);
    ys.push(by[k] + lift[k]);
    zs.push(bz[k]);
    yaws.push(hermite(shotYaw[i], shotYaw[i + 1] - shotYaw[i], yawSlope[i] * h, yawSlope[i + 1] * h, u));
    pitches.push(PITCH_LIMIT * Math.tanh(pitch / PITCH_LIMIT));
    legOf.push(i);
    jump.push(0);
    hold.push(0);
  };
  for (let i = 0; i < n; i++) {
    let end = legStart[i + 1];
    if (blocked) {
      for (let k = legStart[i]; k < legStart[i + 1]; k++) {
        if (blocked[k]) {
          end = k + 1;
          break;
        }
      }
    }
    const first = xs.length;
    for (let k = legStart[i]; k < end; k++) add(k);
    if (end < legStart[i + 1] || (blocked && blocked[end - 1])) {
      // What is left of the leg is too short to be a shot of its own: rest on it before the cut.
      let flown = 0;
      for (let k = first + 1; k < xs.length; k++) flown += Math.sqrt((xs[k] - xs[k - 1]) ** 2 + (ys[k] - ys[k - 1]) ** 2 + (zs[k] - zs[k - 1]) ** 2);
      if (flown < CUT_MIN_RUN) {
        add(end - 1);
        hold[hold.length - 1] = CUT_MIN_RUN - flown;
      }
      jump[jump.length - 1] = 1;
      cuts += 1;
    }
  }
  const count = xs.length;
  const X = Float64Array.from(xs);
  const Y = Float64Array.from(ys);
  const Z = Float64Array.from(zs);
  const YAW = Float64Array.from(yaws);
  const PITCH = Float64Array.from(pitches);

  // ------------------------------------------------------------- pace ---
  // cost[k] = the share of the loop spent between sample k and k + 1, in metres of path length:
  // distance flown (height counted VERTICAL_COST times, so a crane move is unhurried) plus the turn.
  const cost = new Float64Array(count);
  const move = new Float64Array(count);
  /** Path length per metre flown (1 = level and not turning); 0 marks an interval whose cost is not derived from it. */
  const slow = new Float64Array(count);
  let travel = 0;
  for (let k = 0; k < count; k++) {
    const k1 = k + 1 === count ? 0 : k + 1;
    if (jump[k]) continue;
    if (hold[k1] > 0) {
      cost[k] = hold[k1];
      travel += cost[k];
      continue;
    }
    const flat = (X[k1] - X[k]) ** 2 + (Z[k1] - Z[k]) ** 2;
    const dy = Y[k1] - Y[k];
    move[k] = Math.sqrt(flat + dy * dy);
    const dYaw = (YAW[k1] + (k1 === 0 ? winding : 0) - YAW[k]) * Math.cos((PITCH[k] + PITCH[k1]) / 2);
    const dPitch = PITCH[k1] - PITCH[k];
    cost[k] = Math.sqrt(flat + VERTICAL_COST * VERTICAL_COST * dy * dy) + TURN_COST * Math.sqrt(dYaw * dYaw + dPitch * dPitch);
    travel += cost[k];
    if (n === 2) {
      // A there-and-back dolly: an even pace would reverse abruptly at both ends, while the
      // spline's own parameter eases in and out of them.
      cost[k] = 1 / legSamples[legOf[k]];
    } else if (move[k] > 1e-4) {
      slow[k] = cost[k] / move[k];
    }
  }
  // Ease every change of pace: blur the slowness, then turn it back into path length per interval.
  for (let pass = 0; pass < 2; pass++) {
    const src = Float64Array.from(slow);
    for (let k = 0; k < count; k++) {
      if (src[k] === 0) continue;
      let sum = 0;
      let seen = 0;
      for (let j = -PACE_BLUR; j <= PACE_BLUR; j++) {
        const v = src[(k + j + count * PACE_BLUR) % count];
        if (v > 0) {
          sum += v;
          seen += 1;
        }
      }
      slow[k] = sum / seen;
    }
  }
  const table = new Float64Array(count + 1);
  for (let k = 0; k < count; k++) {
    if (slow[k] > 0) cost[k] = slow[k] * move[k];
    table[k + 1] = table[k] + cost[k];
  }
  const tableEnd = table[count];

  // ------------------------------------------------------- velocities ---
  // The rate of change of every channel at every sample, per metre of path length, from its
  // neighbours on the time axis: the camera's velocity is continuous however unevenly the
  // samples are spaced in time.
  const resting = (k) => hold[k] > 0 || hold[k + 1 === count ? 0 : k + 1] > 0;
  function rates(a, turn) {
    const m = new Float64Array(count);
    for (let k = 0; k < count; k++) {
      if (resting(k)) continue;
      const k0 = k === 0 ? count - 1 : k - 1;
      const k1 = k + 1 === count ? 0 : k + 1;
      const h0 = cost[k0];
      const h1 = cost[k];
      const d0 = h0 > 1e-9 ? (a[k] - a[k0] + (k === 0 ? turn : 0)) / h0 : 0;
      const d1 = h1 > 1e-9 ? (a[k1] - a[k] + (k1 === 0 ? turn : 0)) / h1 : 0;
      // Next to a cut the curve ends: nothing is borrowed from the far side.
      if (jump[k0] || h0 <= 1e-9) m[k] = jump[k] ? 0 : d1;
      else if (jump[k] || h1 <= 1e-9) m[k] = d0;
      else m[k] = (d0 * h1 + d1 * h0) / (h0 + h1);
    }
    return m;
  }
  const VX = rates(X, 0);
  const VY = rates(Y, 0);
  const VZ = rates(Z, 0);
  const VYAW = rates(YAW, winding);
  const VPITCH = rates(PITCH, 0);

  return {
    /** Seconds one loop takes. */
    duration: clamp(travel / DRIFT_SPEED, MIN_LOOP_S, MAX_LOOP_S),
    /** Metres of path length in one loop: distance flown plus the cost of turning. */
    length: travel,
    lifts,
    cuts,
    /** Obstacles the path steps round sideways instead of climbing. */
    detours,
    /**
     * @param {number} phase position in the loop, any real (wraps at 1)
     * @param {CameraPose} out
     * @returns {boolean} true (`out` is filled)
     */
    sample(phase, out) {
      const target = (phase - Math.floor(phase)) * tableEnd;
      let lo = 0;
      let hi = count;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (table[mid] <= target) lo = mid;
        else hi = mid;
      }
      const h = table[lo + 1] - table[lo];
      const t = h > 0 ? (target - table[lo]) / h : 0;
      const hi1 = lo + 1 === count ? 0 : lo + 1;
      out.x = hermite(X[lo], X[hi1] - X[lo], VX[lo] * h, VX[hi1] * h, t);
      out.y = hermite(Y[lo], Y[hi1] - Y[lo], VY[lo] * h, VY[hi1] * h, t);
      out.z = hermite(Z[lo], Z[hi1] - Z[lo], VZ[lo] * h, VZ[hi1] * h, t);
      out.yaw = wrapAngle(hermite(YAW[lo], YAW[hi1] - YAW[lo] + (hi1 === 0 ? winding : 0), VYAW[lo] * h, VYAW[hi1] * h, t));
      out.pitch = hermite(PITCH[lo], PITCH[hi1] - PITCH[lo], VPITCH[lo] * h, VPITCH[hi1] * h, t);
      return true;
    },
  };
}
