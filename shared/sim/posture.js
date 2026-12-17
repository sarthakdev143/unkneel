// hitbox-pose (CONTRACT 5.5, 6.4): where a crouch-walking or sliding body carries its head, as one state the
// server and every client step the same way. A crouch-walk leans the head 17 to 30 cm ahead of the feet axis
// (sideways too when strafing) and 8 to 11 cm over the crouched head height; a slide sits it back on the hip,
// 32 cm behind and 18 cm under. The head hit sphere (rayVsPlayer, zoneCenter) moves by this offset and the
// animator holds the drawn head on it, so a shot at the visible head of a crouch-walker or a slider is a head shot.
//
// The state steps only on snapshot ticks, from exactly what a snapshot row carries: the PFLAG bits, the position
// in whole centimetres (qPos) and the facing in milliradians (qAng); the velocity is the difference from the
// previous step. The server steps it on the rows it sends (Match.step, under the snapshot condition), a client on
// the rows it receives (interp.js push), so both reach the same numbers: WebSocket delivery is ordered and reliable.
// A client that starts watching a player mid-life (it joined, or the player died and its body was
// culled before the respawn) seeds the state from its first two rows: the pose the second row's stance
// and speed hold. A row withheld by PVS culling is not a reset: the next row steps across the gap by
// the elapsed ticks, as the server stepped every snapshot in between (CONTRACT 5.5).
// Plain arithmetic, Math.sqrt and detSinCos only (identical on every engine); allocation-free.

import { PFLAG, MOVE, DT, SNAPSHOT_EVERY } from '../constants.js';
import { detSinCos } from '../math.js';

/**
 * Metres per second the offset moves toward a crouch-walk's lean and back out of it: as close to the drawn lean's
 * own timing as one rate each way gets (it comes in over ~0.3 to 0.5 s and goes with the kneel's step, 0.35 to
 * 0.9 s after a stop by direction; tests/characters-hitbox-pose measures the hips the difference costs).
 */
export const POSTURE_RATE_IN = 0.6;
export const POSTURE_RATE_OUT = 0.3;
/** ...into a slide's pose (the drawn slide blends in over ~0.15 s), and out of it (the body is up in ~0.1 s). */
export const POSTURE_RATE_SLIDE = 2.0;
export const POSTURE_RATE_SLIDE_OUT = 5.0;
/**
 * Steps after a slide (30 Hz): the offset comes out of the slide's pose at POSTURE_RATE_SLIDE_OUT to the crouch the
 * body comes up into, leaning over its feet with no kneel yet (POSTURE_SETTLE, for POSTURE_SLIDE_HOLD steps), then
 * goes where the stance and speed take it at POSTURE_RATE_AFTER.
 */
export const POSTURE_SLIDE_STEPS = 30;
export const POSTURE_RATE_AFTER = 0.5;
export const POSTURE_SLIDE_HOLD = 8;
/** The crouch a slide comes up into, leaning over its feet (main: ~22 cm ahead and 9 cm up, 0.15 to 0.3 s after). */
export const POSTURE_SETTLE = Object.freeze([0.22, 0.01, 0.09]);
/** Speeds (m/s) over which the crouch-walk's lean comes in (smoothstep). */
export const POSTURE_V0 = 0.3;
export const POSTURE_V1 = 0.9;
/** The slide's head, body frame (m): ahead, right, up. */
export const POSTURE_SLIDE = Object.freeze([-0.32, 0, -0.18]);

const _sc = new Float64Array(2);
const _t = new Float64Array(3);

/**
 * @typedef {{ahead:number, right:number, up:number, qx:number, qz:number, tick:number, slid:number, rows:number}} Posture
 * ahead / right / up: the head offset in the body frame (m); qx, qz (cm) and tick: the last row stepped on;
 * slid: steps left at the slide's rate; rows: rows seen since the last reset (0, 1, 2+).
 */
/** @returns {Posture} */
export function createPosture() {
  return { ahead: 0, right: 0, up: 0, qx: 0, qz: 0, tick: -1, slid: 0, rows: 0 };
}

/** @param {Posture} p */
export function resetPosture(p) {
  p.ahead = 0;
  p.right = 0;
  p.up = 0;
  p.tick = -1;
  p.slid = 0;
  p.rows = 0;
}

function smooth(a, b, x) {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
}

/**
 * The offset a stance holds (body frame, into _t): a slide's pose; a crouch on the ground, the
 * crouch-walk's lean for the body-frame velocity (vf ahead, vr right; main's settled lean, by direction and
 * speed, coming in over POSTURE_V0..V1); anything else none.
 */
function target(flags, vf, vr) {
  _t[0] = 0;
  _t[1] = 0;
  _t[2] = 0;
  if ((flags & PFLAG.ALIVE) === 0) return;
  if ((flags & PFLAG.SLIDING) !== 0) {
    _t[0] = POSTURE_SLIDE[0];
    _t[1] = POSTURE_SLIDE[1];
    _t[2] = POSTURE_SLIDE[2];
    return;
  }
  if ((flags & PFLAG.CROUCHED) === 0 || (flags & PFLAG.ON_GROUND) === 0) return;
  let v = Math.sqrt(vf * vf + vr * vr);
  const cf = v > 1e-6 ? vf / v : 1;
  const cr = v > 1e-6 ? vr / v : 0;
  if (v > MOVE.CROUCH_SPEED) v = MOVE.CROUCH_SPEED;
  const w = smooth(POSTURE_V0, POSTURE_V1, v);
  if (w === 0) return;
  const side = smooth(0.45, 1.05, v);
  const ex = v > 1 ? v - 1 : 0;
  const acf = cf < 0 ? -cf : cf;
  _t[0] = w * (0.272 - 0.095 * side * (1 - acf) + 0.018 * cf * ex);
  _t[1] = w * (0.012 + side * 0.195 * cr * (cf >= 0 ? 1 - 0.28 * cf : 1 + 2.07 * cf));
  _t[2] = w * (0.097 - 0.009 * cf * ex);
}

/**
 * Step the state on one snapshot row.
 * @param {Posture} p
 * @param {number} tick the snapshot's sim tick
 * @param {number} flags the row's PFLAG bits
 * @param {number} qx the row's x in whole cm (qPos)
 * @param {number} qz the row's z in whole cm
 * @param {number} qyaw the row's yaw in whole mrad (qAng)
 * @param {boolean} [seed] a watcher that came in mid-life: take the second row's held pose at once
 */
export function stepPosture(p, tick, flags, qx, qz, qyaw, seed = false) {
  if ((flags & PFLAG.ALIVE) === 0) {
    resetPosture(p);
    return;
  }
  if (p.rows === 0 || tick <= p.tick) {
    // the first row (or a clock that did not advance): nothing to take a velocity from yet. A gap in the rows
    // (a PVS cull: the recipient got no rows for a while) is not a reset: the velocity below is the mean
    // over the gap, which holds the pose the body kept in between (CONTRACT 5.5).
    if (p.rows === 0 && (flags & PFLAG.SLIDING) !== 0 && seed) {
      p.ahead = POSTURE_SLIDE[0];
      p.right = POSTURE_SLIDE[1];
      p.up = POSTURE_SLIDE[2];
    }
    p.qx = qx;
    p.qz = qz;
    p.tick = tick;
    p.rows = 1;
    return;
  }
  const dt = (tick - p.tick) * DT;
  const vx = (qx - p.qx) / 100 / dt;
  const vz = (qz - p.qz) / 100 / dt;
  detSinCos(qyaw / 1000, _sc);
  // body frame: ahead = (-sin, -cos), right = (cos, -sin)
  const vf = -_sc[0] * vx - _sc[1] * vz;
  const vr = _sc[1] * vx - _sc[0] * vz;
  target(flags, vf, vr);
  // a gap holds several snapshot steps: the slide's countdown runs down across the missed ones as on the server
  const steps = Math.max(1, Math.floor((tick - p.tick) / SNAPSHOT_EVERY));
  if ((flags & PFLAG.SLIDING) === 0 && p.slid > 0 && steps > 1) p.slid = Math.max(0, p.slid - (steps - 1));
  // out of a slide the body comes up into a crouch leaning over its feet (no kneel yet) for POSTURE_SLIDE_HOLD steps
  if ((flags & PFLAG.SLIDING) === 0 && p.slid > POSTURE_SLIDE_STEPS - POSTURE_SLIDE_HOLD && (flags & PFLAG.CROUCHED) !== 0) {
    _t[0] = POSTURE_SETTLE[0];
    _t[1] = POSTURE_SETTLE[1];
    _t[2] = POSTURE_SETTLE[2];
  }
  if ((flags & PFLAG.SLIDING) !== 0) p.slid = POSTURE_SLIDE_STEPS;
  if (seed && p.rows === 1) {
    p.ahead = _t[0];
    p.right = _t[1];
    p.up = _t[2];
  } else {
    const da = _t[0] - p.ahead;
    const dr = _t[1] - p.right;
    const du = _t[2] - p.up;
    const len = Math.sqrt(da * da + dr * dr + du * du);
    let rate;
    if ((flags & PFLAG.SLIDING) !== 0) rate = POSTURE_RATE_SLIDE;
    else if (p.slid > 0 && p.up < -0.02) rate = POSTURE_RATE_SLIDE_OUT;
    else if (p.slid > 0) rate = POSTURE_RATE_AFTER;
    else {
      const tl = _t[0] * _t[0] + _t[1] * _t[1] + _t[2] * _t[2];
      const ol = p.ahead * p.ahead + p.right * p.right + p.up * p.up;
      rate = tl >= ol ? POSTURE_RATE_IN : POSTURE_RATE_OUT;
    }
    // the first step out of a slide holds (the drawn body leaves the slide's pose a snapshot after the sim does)
    const first = (flags & PFLAG.SLIDING) === 0 && p.slid === POSTURE_SLIDE_STEPS;
    const k = first ? 0 : len > rate * dt ? (rate * dt) / len : 1;
    p.ahead += da * k;
    p.right += dr * k;
    p.up += du * k;
  }
  if ((flags & PFLAG.SLIDING) === 0 && p.slid > 0) p.slid--;
  p.qx = qx;
  p.qz = qz;
  p.tick = tick;
  p.rows = 2;
}

/**
 * The head offset in the world for a facing: out.x / y / z (m). Body frame ahead = (-sin yaw, -cos yaw),
 * right = (cos yaw, -sin yaw).
 * @param {{x:number, y:number, z:number}} out
 * @param {number} ahead @param {number} right @param {number} up
 * @param {number} yaw
 */
export function postureOffset(out, ahead, right, up, yaw) {
  if (ahead === 0 && right === 0 && up === 0) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }
  detSinCos(yaw, _sc);
  out.x = -_sc[0] * ahead + _sc[1] * right;
  out.y = up;
  out.z = -_sc[1] * ahead - _sc[0] * right;
  return out;
}
