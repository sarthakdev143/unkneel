// The knife's New first-person choreography (CONTRACT 9.8 "The knife's motion", 2026-11-23): the
// right hand cutting through space on smooth arcs instead of jumping between eased keys.
//
// - One curve per attack, keyed in the sim's own seconds (contact on meleeParams(kind).strikeDelay)
//   and run through a C2 spline in time: a cubic spline through the keys (continuous position,
//   velocity and acceleration, the curve of least bending), whose first and last pieces are quintic
//   so that it leaves and reaches rest with no speed and no acceleration. Nothing jumps: no key
//   starts at a speed its last one did not have, and the jerk stays bounded.
// - The blade turns through the same spline: its direction, and its roll about itself as one angle
//   (so the wrist can turn the edge over through half a turn without the frame collapsing).
// - The slashes cut ACROSS the view: the grip keeps within a few centimetres of one depth, the
//   point leads along the screen, and the edge leads the way the hand goes. The forehand (high right
//   to low left) and the backhand (low left to high right) are the same arc either way, on the same
//   timing: a small wind-back, the cut through the middle of the view at the strike, a follow-through
//   that slows on screen, and a settle that turns the wrist over ready for the next cut.
// - Each swing runs on past the sim's swingTime (its tail, while the knife is idle) to the time the
//   next held swing begins: a held FIRE is one flowing chain, forehand into backhand into forehand,
//   with no stop at the hold. If no swing comes, a forehand's knife goes home from its finish.
// - The heavy attack (ADS) is an overhand stab: the knife rises up the right of the view and hangs a
//   beat at the top, then the arm drives down and in, the wrist turning the point down onto the
//   target; the blade levers down in the wound and comes back up into the hold along a slow curve.
//   It goes down and into the view, never at the lens.
// - The whole of it is a chunk of its own (with hitStop.js): the viewmodel imports it as the page
//   boots, after the first load, and hands it to core/knifeStyle.js (setNewKnife); it imports
//   nothing of the rig's, so nothing of the rig's is split out of the first load for it.
// - Any cut from one motion into another (a swing begun while the knife is still on its way home, a
//   throw) is blended by inertia: the drawn knife keeps its own position and speed and eases onto
//   the new motion (createKnifeInertia), instead of freezing and fading.

import * as THREE from 'three';
import { MELEE_KIND } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';
export { createSoftStop, SOFT_STOP, softStopSeconds } from './hitStop.js';

/** A frame copied (mathx.js frameCopy, inlined: this chunk imports nothing of the rig's). */
const frameCopy = (dst, src) => {
  dst.p.copy(src.p);
  dst.q.copy(src.q);
  return dst;
};

const SL = meleeParams(MELEE_KIND.SLASH);
const ST = meleeParams(MELEE_KIND.STAB);
const QK = meleeParams(MELEE_KIND.QUICK);

// ------------------------------------------------------------------ spline ---
/**
 * The roll of the blade about itself is measured from this direction: square to every way the blade
 * points in these motions (forward, up, to the left: within 30 degrees of square), so the measure
 * never turns fast however the blade swings.
 */
const ROLL_REF = new THREE.Vector3(0.42, -0.35, -0.55).normalize();
const CHANNELS = 7; // grip x y z, blade x y z, roll
const _b = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _s = new THREE.Vector3();
const _x = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** The two directions square to blade `b` (unit) that its roll is measured in. */
function rollBasis(b, e1, e2) {
  e1.copy(ROLL_REF).addScaledVector(b, -ROLL_REF.dot(b)).normalize();
  e2.crossVectors(b, e1);
}

/** Quintic Hermite coefficients of one piece of length h: position, velocity and acceleration at both ends. */
function quintic(out, o, h, p0, v0, a0, p1, v1, a1) {
  const h2 = h * h;
  const h3 = h2 * h;
  out[o] = p0;
  out[o + 1] = v0;
  out[o + 2] = a0 / 2;
  out[o + 3] = (20 * (p1 - p0) - (8 * v1 + 12 * v0) * h - (3 * a0 - a1) * h2) / (2 * h3);
  out[o + 4] = (30 * (p0 - p1) + (14 * v1 + 16 * v0) * h + (3 * a0 - 2 * a1) * h2) / (2 * h3 * h);
  out[o + 5] = (12 * (p1 - p0) - 6 * (v1 + v0) * h - (a0 - a1) * h2) / (2 * h3 * h2);
}

/**
 * A C2 spline in time through `y` at knots `T`, at rest (no speed, no acceleration) at both ends:
 * the clamped cubic spline inside, quintic first and last pieces. Writes 6 coefficients per piece
 * (local time from the piece's knot) at `out[(piece * CHANNELS + ch) * 6]`.
 */
function splineChannel(out, ch, T, y) {
  const n = T.length;
  const h = [];
  for (let i = 0; i + 1 < n; i++) h.push(T[i + 1] - T[i]);
  // Clamped cubic spline: second derivatives M (Thomas algorithm).
  const a = new Float64Array(n);
  const bd = new Float64Array(n);
  const c = new Float64Array(n);
  const d = new Float64Array(n);
  bd[0] = 2 * h[0];
  c[0] = h[0];
  d[0] = (6 * (y[1] - y[0])) / h[0];
  for (let i = 1; i + 1 < n; i++) {
    a[i] = h[i - 1];
    bd[i] = 2 * (h[i - 1] + h[i]);
    c[i] = h[i];
    d[i] = 6 * ((y[i + 1] - y[i]) / h[i] - (y[i] - y[i - 1]) / h[i - 1]);
  }
  a[n - 1] = h[n - 2];
  bd[n - 1] = 2 * h[n - 2];
  d[n - 1] = (-6 * (y[n - 1] - y[n - 2])) / h[n - 2];
  for (let i = 1; i < n; i++) {
    const w = a[i] / bd[i - 1];
    bd[i] -= w * c[i - 1];
    d[i] -= w * d[i - 1];
  }
  const M = new Float64Array(n);
  M[n - 1] = d[n - 1] / bd[n - 1];
  for (let i = n - 2; i >= 0; i--) M[i] = (d[i] - c[i] * M[i + 1]) / bd[i];
  const v = new Float64Array(n);
  for (let i = 0; i + 1 < n; i++) v[i] = (y[i + 1] - y[i]) / h[i] - (h[i] * (2 * M[i] + M[i + 1])) / 6;
  v[0] = 0;
  v[n - 1] = 0;
  for (let i = 0; i + 1 < n; i++) {
    const o = (i * CHANNELS + ch) * 6;
    const first = i === 0;
    const last = i === n - 2;
    if (first || last) {
      quintic(out, o, h[i], y[i], v[i], first ? 0 : M[i], y[i + 1], v[i + 1], last ? 0 : M[i + 1]);
    } else {
      out[o] = y[i];
      out[o + 1] = v[i];
      out[o + 2] = M[i] / 2;
      out[o + 3] = (M[i + 1] - M[i]) / (6 * h[i]);
      out[o + 4] = 0;
      out[o + 5] = 0;
    }
  }
}

/**
 * Compile a motion: rows [t, grip x y z, blade direction x y z, where the edge faces x y z]. The
 * edge is the knife's -Y (its spine +Y), made square to the blade; the roll about the blade is
 * unwrapped key to key (the shorter way round), so the wrist turns the edge over smoothly.
 */
export function compileArc(rows) {
  const n = rows.length;
  const T = rows.map((r) => r[0]);
  const Y = Array.from({ length: CHANNELS }, () => new Float64Array(n));
  let prev = null;
  rows.forEach((r, i) => {
    _b.set(r[4], r[5], r[6]).normalize();
    rollBasis(_b, _e1, _e2);
    _s.set(-r[7], -r[8], -r[9]);
    _s.addScaledVector(_b, -_s.dot(_b)).normalize();
    let th = Math.atan2(_s.dot(_e2), _s.dot(_e1));
    if (prev !== null) {
      while (th - prev > Math.PI) th -= 2 * Math.PI;
      while (th - prev < -Math.PI) th += 2 * Math.PI;
    }
    prev = th;
    const vals = [r[1], r[2], r[3], _b.x, _b.y, _b.z, th];
    for (let c = 0; c < CHANNELS; c++) Y[c][i] = vals[c];
  });
  const coef = new Float64Array((n - 1) * CHANNELS * 6);
  for (let c = 0; c < CHANNELS; c++) splineChannel(coef, c, T, Y[c]);
  return { T: Float64Array.from(T), coef, end: T[n - 1] };
}

const _val = new Float64Array(CHANNELS);
/** The knife's frame (grip, and the model's turn: -Z the blade, +Y the spine) on motion `arc` at `t` seconds. */
export function evalArc(arc, t, out) {
  // A motion in parts (the slash's): each at rest where it meets the next.
  if (arc.parts) return evalArc(t < arc.at[0] ? arc.parts[0] : t < arc.at[1] ? arc.parts[1] : arc.parts[2], t, out);
  const T = arc.T;
  const n = T.length;
  const tc = t <= T[0] ? T[0] : t >= T[n - 1] ? T[n - 1] : t;
  let k = 0;
  while (k < n - 2 && tc >= T[k + 1]) k++;
  const u = tc - T[k];
  for (let c = 0; c < CHANNELS; c++) {
    const o = (k * CHANNELS + c) * 6;
    const cf = arc.coef;
    _val[c] = cf[o] + u * (cf[o + 1] + u * (cf[o + 2] + u * (cf[o + 3] + u * (cf[o + 4] + u * cf[o + 5]))));
  }
  out.p.set(_val[0], _val[1], _val[2]);
  _b.set(_val[3], _val[4], _val[5]).normalize();
  rollBasis(_b, _e1, _e2);
  // The spine: the roll's way round the blade.
  _s.copy(_e1).multiplyScalar(Math.cos(_val[6])).addScaledVector(_e2, Math.sin(_val[6]));
  // Model axes: +Z = -blade, +Y = spine, +X = Y x Z.
  _b.negate();
  _x.crossVectors(_s, _b);
  _m.makeBasis(_x, _s, _b);
  out.q.setFromRotationMatrix(_m);
  return out;
}

// ------------------------------------------------------------------ poses ---
// Camera space (metres): +X right, +Y up, the view looks down -Z. At the knife's depth (0.38 m) the
// frame is about ±0.35 m wide and ±0.2 m high. Rows: [t, grip, blade direction, edge faces].

/** The ready hold: the knife's own (actions.js HOLD), low at the right, the blade up and toward the middle. */
const HOLD_P = [0.15, -0.186, -0.38];
const HOLD_B = [-0.4, 0.74, -0.54];
const HOLD_E = [-0.45, -0.52, -0.73];
/** Where the forehand finishes and the backhand starts: low at the left, the blade up, the edge turned to the right for the cut back. */
const FIN_P = [-0.07, -0.178, -0.38];
const FIN_B = [-0.5, 0.72, -0.48];
const FIN_E = [0.25, 0.65, 0.72];
/** Seconds of the slash's motion past its swingTime: its tail runs on to where the next held slash begins (the slash's cooldown) and a little more. */
export const ARC_TAIL = SL.cooldown - SL.swingTime + 0.02;
const SLASH_END = SL.swingTime + ARC_TAIL;

/**
 * The forehand, high right to low left: a small wind-back up to the right (anticipation), the cut
 * through the middle of the view at the strike, the edge leading, a follow-through that slows down
 * at the lower left, then the wrist turns over (the edge through "toward you", which keeps the
 * forearm low and away from the eye) into the finish, ready to cut back.
 */
const FOREHAND = [
  [0, ...HOLD_P, ...HOLD_B, ...HOLD_E],
  [0.05, 0.205, -0.1, -0.372, 0.05, 0.86, -0.51, -0.85, -0.2, -0.5],
  [SL.strikeDelay, 0.035, -0.082, -0.395, -0.62, 0.35, -0.7, -0.97, -0.25, 0],
  [0.165, -0.125, -0.15, -0.386, -0.85, 0.08, -0.52, -0.44, -0.64, 0.63],
  [0.26, -0.115, -0.174, -0.381, -0.7, 0.5, -0.5, -0.58, 0, 0.81],
  [SL.swingTime, -0.08, -0.178, -0.38, -0.54, 0.7, -0.48, -0.17, 0.46, 0.87],
  [SLASH_END, ...FIN_P, ...FIN_B, ...FIN_E],
];
/**
 * The backhand, its mirror: from the forehand's finish a small wind-back down to the left, the cut
 * rising through the middle of the view to the right at the strike, the edge leading, a
 * follow-through that slows at the upper right, then down into the hold as the wrist turns back the
 * way it came.
 */
const BACKHAND = [
  [0, ...FIN_P, ...FIN_B, ...FIN_E],
  [0.05, -0.1, -0.19, -0.372, -0.62, 0.55, -0.56, 0.29, 0.82, 0.49],
  [SL.strikeDelay, 0.03, -0.095, -0.395, -0.35, 0.62, -0.7, 0.57, 0.74, 0.37],
  [0.165, 0.19, -0.072, -0.386, 0.05, 0.86, -0.52, 0.71, 0.33, 0.62],
  [0.26, 0.18, -0.15, -0.381, -0.25, 0.8, -0.55, -0.62, 0.3, 0.72],
  [SL.swingTime, 0.155, -0.183, -0.38, -0.38, 0.75, -0.54, -0.92, -0.33, 0.19],
  [SLASH_END, ...HOLD_P, ...HOLD_B, ...HOLD_E],
];
/** Seconds of the stab's motion past its swingTime (its tail into the hold). */
const STAB_TAIL = 0.12;
const STAB_END = ST.swingTime + STAB_TAIL;
/**
 * The heavy attack, an overhand stab: the knife rises up the right of the view, lifted and cocked (a
 * wind-up the player sees), hangs a beat at the top, then the arm drives down and in to the middle
 * of the view, the wrist turning the point down onto the target, at the strike; the blade levers on
 * down in the wound, is drawn out, and comes back up into the hold along a slow curve.
 */
const STAB = [
  [0, ...HOLD_P, ...HOLD_B, ...HOLD_E],
  [0.09, 0.168, -0.07, -0.362, -0.38, 0.8, -0.46, -0.4, -0.45, -0.8],
  [0.17, 0.18, 0.045, -0.345, -0.3, 0.66, -0.69, -0.35, -0.5, -0.8],
  [0.2, 0.184, 0.055, -0.342, -0.3, 0.58, -0.76, -0.35, -0.6, -0.72],
  [ST.strikeDelay, 0.06, 0.025, -0.42, -0.25, -0.2, -0.95, -0.3, -0.9, 0.3],
  [0.31, 0.042, -0.005, -0.443, -0.25, -0.36, -0.9, -0.3, -0.85, 0.4],
  [0.45, 0.092, -0.085, -0.41, -0.33, 0.1, -0.94, -0.4, -0.9, 0.1],
  [ST.swingTime, 0.147, -0.18, -0.382, -0.4, 0.7, -0.58, -0.45, -0.55, -0.7],
  [STAB_END, ...HOLD_P, ...HOLD_B, ...HOLD_E],
];
/**
 * A forehand's knife waits in its finish until the chain's window is over (game/knifeChain.js
 * CHAIN_WINDOW, the slash's cooldown and 0.15 s: a slash begun inside it is the backhand, and starts
 * from there), then goes home over ARC_HOME: seconds after its tail.
 */
export const ARC_WAIT = Math.max(0, SL.cooldown + 0.15 - SL.swingTime - ARC_TAIL);
export const ARC_HOME = 0.3;
const HOME = [
  [0, ...FIN_P, ...FIN_B, ...FIN_E],
  [ARC_HOME, ...HOLD_P, ...HOLD_B, ...HOLD_E],
];

/**
 * The slash's clock (2026-11-24: it must read at 30-40 fps). Its keys are the poses above, the path
 * unchanged; its timing is a weighted blow in three motions, each a C2 spline at rest at both ends:
 *   load     the hold (or the finish) to the cock, by SLASH_COCK, then a hang there to SLASH_HANG;
 *   drive    the cock through the contact (on strikeDelay, at full speed, the edge leading) to the
 *            end of the follow-through, at rest by SLASH_STOP: the cut spans 4 frames at 30 fps;
 *   recover  through the wrist's turn (its key half way) and the swingTime key to the finish (or the
 *            hold) by the end of the tail.
 */
export const SLASH_COCK = 0.12;
export const SLASH_HANG = 0.14;
export const SLASH_STOP = 0.28;
function slashTrack(rows) {
  const k = (i) => rows[i].slice(1);
  return {
    parts: [
      compileArc([[0, ...k(0)], [SLASH_COCK, ...k(1)]]),
      compileArc([[SLASH_HANG, ...k(1)], [SL.strikeDelay, ...k(2)], [SLASH_STOP, ...k(3)]]),
      compileArc([[SLASH_STOP, ...k(3)], [(SLASH_STOP + SL.swingTime) / 2, ...k(4)], [SL.swingTime, ...k(5)], [SLASH_END, ...k(6)]]),
    ],
    at: [SLASH_HANG, SLASH_STOP],
    end: SLASH_END,
  };
}
export const ARC_FOREHAND = slashTrack(FOREHAND);
export const ARC_BACKHAND = slashTrack(BACKHAND);
export const ARC_STAB = compileArc(STAB);
const ARC_HOME_TRACK = compileArc(HOME);
/** The hold as a frame. */
const ARC_HOLD = evalArc(compileArc([[0, ...HOLD_P, ...HOLD_B, ...HOLD_E], [1, ...HOLD_P, ...HOLD_B, ...HOLD_E]]), 0, { p: new THREE.Vector3(), q: new THREE.Quaternion() });

/** Seconds of the swing (sim clock) during which the New blade leaves its trail: the cut, round the contact. */
export const ARC_TRAIL = Object.freeze({
  [MELEE_KIND.SLASH]: [SL.strikeDelay - 0.04, SL.strikeDelay + 0.06],
  [MELEE_KIND.STAB]: [ST.strikeDelay - 0.035, ST.strikeDelay + 0.02],
});

/**
 * V with the knife in the hands is the slash on V's clock: contact on contact, its swingTime on the
 * slash's, then 1:1 through the tail. The map is a monotone cubic through those points whose rate
 * never jumps (a rate that jumped would jump the knife's speed).
 */
// V's wind-up is shorter than the slash's (0.14 s against 0.2): the slash's load and hang take the
// hurry (the knife comes to rest at the hang's end, so the rate may change there unseen), and its
// drive runs at its own speed into the contact.
const V_HANG = QK.strikeDelay - (SL.strikeDelay - SLASH_HANG);
const V_KNOTS = [
  [0, 0, (2 * SLASH_HANG) / V_HANG - 1],
  [V_HANG, SLASH_HANG, 1],
  [QK.strikeDelay, SL.strikeDelay, 1],
  [QK.swingTime, SL.swingTime, 1],
];
function hermite(x0, y0, m0, x1, y1, m1, x) {
  const h = x1 - x0;
  const u = (x - x0) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * m1;
}
/** Swing time -> time on the attack's motion (V with the knife in the hands: the slash's, on V's clock). */
export function arcTrackTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK) return t;
  if (t <= 0) return t;
  if (t >= QK.swingTime) return SL.swingTime + (t - QK.swingTime);
  let k = 0;
  while (k < V_KNOTS.length - 2 && t >= V_KNOTS[k + 1][0]) k++;
  const a = V_KNOTS[k];
  const b = V_KNOTS[k + 1];
  return hermite(a[0], a[1], a[2], b[0], b[1], b[2], t);
}
/** The inverse of arcTrackTime. */
export function arcSwingTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK || t <= 0) return t;
  if (t >= SL.swingTime) return QK.swingTime + (t - SL.swingTime);
  let lo = 0;
  let hi = QK.swingTime;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (arcTrackTime(kind, mid) < t) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** The motion of an attack: the stab, or the slash on its side (1: the backhand). */
export function arcTrack(kind, side) {
  return kind === MELEE_KIND.STAB ? ARC_STAB : side === 1 ? ARC_BACKHAND : ARC_FOREHAND;
}

/**
 * The New knife as the hand holds it (camera space, before the motion layers): an attack at
 * `S.meleeT`, or, idle, the tail of the last one (S.arcRestT seconds after it ended, S.arcRestKind,
 * S.arcRestSide) and a forehand's way home; else the hold.
 * @returns {boolean} false: not the New knife's to pose (the draw, the holster, a throw)
 */
export function arcHeld(S, attacking, idle, out) {
  if (attacking) {
    evalArc(arcTrack(S.meleeKind, S.side), arcTrackTime(S.meleeKind, S.meleeT), out);
    return true;
  }
  if (!idle) return false;
  const r = S.arcRestT;
  if (r >= 0) {
    const stab = S.arcRestKind === MELEE_KIND.STAB;
    const track = arcTrack(S.arcRestKind, S.arcRestSide);
    const swingEnd = stab ? ST.swingTime : SL.swingTime;
    const tail = track.end - swingEnd;
    if (r < tail || stab || S.arcRestSide === 1) evalArc(track, swingEnd + r, out);
    else evalArc(ARC_HOME_TRACK, r - tail - ARC_WAIT, out);
    return true;
  }
  frameCopy(out, ARC_HOLD);
  return true;
}

/**
 * The clock of the New knife's tail (S.arcRestT): seconds since the last attack with the knife in
 * the hands ended while the knife stays idle, until its tail (and a forehand's way home) is over;
 * which attack it was (S.arcRestKind, S.arcRestSide). Anything else the hands do ends it.
 */
export function createArcRest() {
  let end = -1;
  let swung = false;
  let kind = MELEE_KIND.SLASH;
  let side = 0;
  /** The view clock at which the running swing reaches its swingTime (its drawn clock runs 1:1 there). */
  let endAt = -1;
  return {
    /** Before the knife is posed: `clock` is the view's animation clock (seconds). */
    update(S, clock) {
      if (!S.knife || S.act !== 0) {
        if (S.knife && S.act === 5) {
          swung = true;
          kind = S.meleeKind;
          side = S.side;
          endAt = clock + Math.max(0, meleeParams(kind).swingTime - S.meleeT);
        } else swung = false;
        end = -1;
        S.arcRestT = -1;
        return S;
      }
      if (swung) {
        // The tail runs from the instant the swing ended, between this frame and the last.
        swung = false;
        end = Math.min(clock, endAt);
      }
      const stab = kind === MELEE_KIND.STAB;
      const span = stab ? STAB_TAIL : side === 1 ? ARC_TAIL : ARC_TAIL + ARC_WAIT + ARC_HOME;
      if (end >= 0 && clock - end >= span) end = -1;
      S.arcRestT = end >= 0 ? Math.max(0, clock - end) : -1;
      S.arcRestKind = kind === MELEE_KIND.QUICK ? MELEE_KIND.SLASH : kind;
      S.arcRestSide = side;
      return S;
    },
    reset() {
      end = -1;
      swung = false;
    },
  };
}

// ---------------------------------------------------------------- inertia ---
/** Seconds an inertial blend takes to hand the drawn knife over to the new motion. */
export const ARC_BLEND = 0.14;
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _w = new THREE.Vector3();

/** Rotation vector (axis * angle) of a unit quaternion. */
function logQuat(q, out) {
  const w = Math.min(1, Math.max(-1, q.w));
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  const angle = 2 * Math.acos(Math.abs(w));
  if (s < 1e-9) return out.set(0, 0, 0);
  const sign = w < 0 ? -1 : 1;
  return out.set(q.x, q.y, q.z).multiplyScalar((sign * angle) / s);
}
function expQuat(v, out) {
  const a = v.length();
  if (a < 1e-12) return out.set(0, 0, 0, 1);
  const s = Math.sin(a / 2) / a;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a / 2));
}
const _c1 = new THREE.Vector3();
const _c2 = new THREE.Vector3();
/** v := J(r)^-1 v, J the left Jacobian of the rotation exp(r) (so that d/dt exp(r) turns at J(r) r'). */
function jinv(r, v) {
  const th = r.length();
  if (th < 1e-6) return v;
  _c1.crossVectors(r, v);
  _c2.crossVectors(r, _c1);
  const k = 1 / (th * th) - (1 + Math.cos(th)) / (2 * th * Math.sin(th));
  return v.addScaledVector(_c1, -0.5).addScaledVector(_c2, k);
}
/** The quintic that starts at x0 with speed v0 and acceleration a0 and is at rest at 0 by T: its value at t. */
function decay(x0, v0, a0, T, t) {
  if (t >= T) return 0;
  const T2 = T * T;
  const T3 = T2 * T;
  const c3 = (-20 * x0 - 12 * v0 * T - 3 * a0 * T2) / (2 * T3);
  const c4 = (30 * x0 + 16 * v0 * T + 3 * a0 * T2) / (2 * T3 * T);
  const c5 = (-12 * x0 - 6 * v0 * T - a0 * T2) / (2 * T3 * T2);
  return x0 + t * (v0 + t * (a0 / 2 + t * (c3 + t * (c4 + t * c5))));
}
/** A drawn hand's acceleration is read from its last frames; no more than this is carried over (m/s², rad/s²: a frame of a hitch reads as noise). */
const ACC_MAX = 80;
const ALPHA_MAX = 300;

/**
 * Inertialization of the hands (one per hand): when the knife's motion changes to another (`key`),
 * the difference between where the drawn hand would be had its motion gone on and where the new
 * motion starts, with the drawn speed and acceleration (the new motion starts at rest), are carried
 * over and decay to nothing over ARC_BLEND: a quintic, so position, speed and acceleration go on
 * without a jump.
 */
export function createKnifeInertia() {
  const last = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  const vel = new THREE.Vector3();
  const acc = new THREE.Vector3();
  const omega = new THREE.Vector3();
  const alpha = new THREE.Vector3();
  const offP = new THREE.Vector3();
  const offV = new THREE.Vector3();
  const offA = new THREE.Vector3();
  const offR = new THREE.Vector3();
  const offW = new THREE.Vector3();
  const offAl = new THREE.Vector3();
  const nv = new THREE.Vector3();
  const nw = new THREE.Vector3();
  let key = -1;
  /** Frames seen since the last reset: speed needs two, acceleration three. */
  let seen = 0;
  let t = ARC_BLEND;
  return {
    /**
     * @param {{p: THREE.Vector3, q: THREE.Quaternion}} hand the hand as the new motion has it; drawn in place
     * @param {number} k the motion's key @param {boolean} blend a change of key is a cut to blend
     * @param {number} dt seconds of this frame @param {boolean} [active] false: only follow the hand (the Old knife), never move it
     */
    apply(hand, k, blend, dt, active = true) {
      if (!active) t = ARC_BLEND;
      else if (seen > 0 && k !== key && blend) {
        const a = seen > 2 ? 1 : 0;
        // Where the drawn hand would be now had its own motion gone on, against where the new one is.
        offP.copy(last.p).addScaledVector(vel, dt).addScaledVector(acc, 0.5 * a * dt * dt).sub(hand.p);
        offV.copy(vel).addScaledVector(acc, a * dt);
        offA.copy(acc).multiplyScalar(a);
        _w.copy(omega).multiplyScalar(dt).addScaledVector(alpha, 0.5 * a * dt * dt);
        _q.multiplyQuaternions(expQuat(_w, _q), last.q);
        _qi.copy(hand.q).invert();
        logQuat(_q.multiply(_qi), offR);
        // The offset turns as exp(r): its rates are the drawn turn's through the inverse Jacobian of
        // exp at r (a large offset turns otherwise than its vector's rate says).
        jinv(offR, offW.copy(omega).addScaledVector(alpha, a * dt));
        jinv(offR, offAl.copy(alpha).multiplyScalar(a));
        t = 0;
      } else if (seen > 0) t = Math.min(ARC_BLEND, t + dt);
      key = k;
      if (seen > 0 && t < ARC_BLEND) {
        hand.p.x += decay(offP.x, offV.x, offA.x, ARC_BLEND, t);
        hand.p.y += decay(offP.y, offV.y, offA.y, ARC_BLEND, t);
        hand.p.z += decay(offP.z, offV.z, offA.z, ARC_BLEND, t);
        _w.set(decay(offR.x, offW.x, offAl.x, ARC_BLEND, t), decay(offR.y, offW.y, offAl.y, ARC_BLEND, t), decay(offR.z, offW.z, offAl.z, ARC_BLEND, t));
        hand.q.premultiply(expQuat(_w, _q));
      }
      if (seen > 0 && dt > 1e-6) {
        nv.copy(hand.p).sub(last.p).divideScalar(dt);
        _qi.copy(last.q).invert();
        logQuat(_q.multiplyQuaternions(hand.q, _qi), nw).divideScalar(dt);
        if (seen > 1) {
          acc.copy(nv).sub(vel).divideScalar(dt).clampLength(0, ACC_MAX);
          alpha.copy(nw).sub(omega).divideScalar(dt).clampLength(0, ALPHA_MAX);
        }
        vel.copy(nv);
        omega.copy(nw);
      }
      frameCopy(last, hand);
      seen = Math.min(seen + 1, 3);
      return hand;
    },
    reset() {
      seen = 0;
      key = -1;
      t = ARC_BLEND;
      vel.set(0, 0, 0);
      acc.set(0, 0, 0);
      omega.set(0, 0, 0);
      alpha.set(0, 0, 0);
    },
  };
}
