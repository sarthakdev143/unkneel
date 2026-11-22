// What the hands and the weapon's parts do: the idle hold, holster and draw,
// the manual bolt and pump cycles, the quick knife swing and the grenade
// throw, and the knife as weapon 3 (its draw flip, hold, slash, stab and the
// finisher of a kill). Reloads live in reloads.js. Every pose here is a pure
// function of the sampled state timers (sample.js); the cross-fade of
// choreo.js covers the frames where one action cuts into another. Every action
// starts from the idle hold and returns to it by itself.

import * as THREE from 'three';
import { RELOAD, EQUIP_PHASE, THROW_WINDUP, THROW_RECOVER, MELEE_KIND } from '../../../shared/constants.js';
import { meleeBaseParams } from '../../../shared/weapons.js';
import { ACT } from './sample.js';
import { createKit, createSlot, setHand, gripOn, heldLocal, holdProp } from './choreo.js';
import { POSES, P, blendPose } from './fingerPoses.js';
import { FORE_LEN } from './armSpec.js';
import { EASE, applyEase, evalTrack, evalScalar, smooth, ramp, easeIn, easeOutBack, easeOutCubic, bump, frame, frameCopy, frameMul, frameToLocal, quatFromFingersPalm, quatFromYXZ, DEG } from './mathx.js';
import { boltPulse, triggerPulse } from './recoil.js';
import { reloadPre, reloadPost, reloadKey } from './reloads.js';
import { LOCK_BACK, KNIFE_TUNE, tuningFor } from './tuning.js';

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const track = new Float32Array(12);
/** The quick swing's knife (left hand). */
const quickKnife = frame();

// ------------------------------------------------------------------ cycle ---
// Pump: fractions of cycleTime. The casing leaves when the cycle starts, so the stroke opens at once.
const PUMP = [
  [0, 0, EASE.LIN],
  [0.05, 0, EASE.LIN],
  [0.3, 1, EASE.IO],
  [0.46, 1, EASE.LIN],
  [0.7, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];
// Manual bolt, fractions of cycleTime: lift, pull, pause, push, lock down.
const BOLT_LIFT = [
  [0, 0, EASE.LIN],
  [0.1, 1, EASE.OUT],
  [0.53, 1, EASE.LIN],
  [0.63, 0, EASE.IN],
  [1, 0, EASE.LIN],
];
const BOLT_PULL = [
  [0, 0, EASE.LIN],
  [0.09, 0, EASE.LIN],
  [0.27, 1, EASE.OUT],
  [0.35, 1, EASE.LIN],
  [0.53, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];

/** 0..1 fraction of the manual cycle (after the post-shot delay), or -1. */
function cycleFraction(S) {
  if (S.cycleT < 0) return -1;
  const x = S.cycleT - S.def.cycleDelay;
  return x <= 0 ? 0 : Math.min(1, x / S.def.cycleTime);
}

// ------------------------------------------------------------------ knife ---
// The quick melee from a gun (V), in the left hand. Track seconds: knife grip position, blade
// direction, spine direction (camera space). A forward-grip slash. The hand drops under the frame
// for the knife while the gun goes down, comes up at the left edge with the blade standing out of
// the fist and sweeps left to right, edge leading. The track is played on the quick melee's own
// clock (quickTrackTime): the blade crosses the centre exactly as the strike lands
// (meleeParams(QUICK).strikeDelay), and the gun is back at swingTime.
const KNIFE = [
  [0, -0.26, -0.4, -0.3, -0.4, 0.75, -0.5, -0.7, -0.2, 0.68, EASE.LIN],
  [0.09, -0.3, -0.36, -0.32, -0.5, 0.75, -0.4, -0.7, -0.2, 0.68, EASE.LIN],
  [0.13, -0.3, -0.09, -0.42, -0.6, 0.75, -0.3, -0.7, -0.2, 0.68, EASE.OUT],
  [0.165, -0.09, -0.1, -0.48, -0.25, 0.85, -0.47, -0.8, -0.05, 0.6, EASE.IN],
  [0.21, 0.12, -0.13, -0.48, 0.25, 0.75, -0.6, -0.85, 0.2, 0.45, EASE.LIN],
  [0.27, 0.26, -0.19, -0.41, 0.7, 0.45, -0.55, -0.6, 0.6, 0.5, EASE.OUT],
  [0.36, 0.14, -0.42, -0.32, 0.6, 0, -0.8, -0.5, 0.6, 0.6, EASE.IO],
  [0.43, -0.1, -0.46, -0.26, 0.6, 0, -0.8, -0.5, 0.6, 0.6, EASE.IO],
];
/** The knife is out of sight (under the frame) before and after these times; the gun is down between them. */
const KNIFE_DOWN = 0.085;
const KNIFE_UP = 0.385;
/** Track seconds at which the support hand leaves the knife for the fore-end, and the gun and hand are home. */
const KNIFE_REGRIP = 0.4;
const KNIFE_END = 0.54;
// The gun drops out of the frame for the swing and comes back after it: x, y, z, pitch, yaw, roll.
const KNIFE_GUN = [
  [0, 0, 0, 0, 0, 0, 0, EASE.LIN],
  [KNIFE_DOWN, 0.07, -0.3, 0.09, -34, -14, -30, EASE.IO],
  [KNIFE_UP, 0.07, -0.3, 0.09, -34, -14, -30, EASE.LIN],
  [KNIFE_END, 0, 0, 0, 0, 0, 0, EASE.IO],
];
/** Left hand on the knife, blade out of the thumb side: fingers toward the edge, palm toward the knife's +X. */
const KNIFE_HAND = { at: [0, 0, 0], fingers: [0, -1, 0], palm: [1, 0, 0], contact: [0.004, -0.032, -0.074] };
const KNIFE_LOCAL = heldLocal(frame(), 1, KNIFE_HAND);

/** The quick swing's knife frame at track time `tt` (camera space). */
function quickKnifeAt(tt, out) {
  evalTrack(KNIFE, tt, track, 9);
  // Knife frame: model -Z is the blade, +Y the spine.
  _z.set(-track[3], -track[4], -track[5]).normalize();
  _y.set(track[6], track[7], track[8]);
  _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  out.q.setFromRotationMatrix(_m);
  out.p.set(track[0], track[1], track[2]);
  return out;
}
/** Track second at which the quick swing's point crosses the middle of the view, found once. */
const QUICK_CROSS = (() => {
  const f = frame();
  const tip = new THREE.Vector3();
  let prev = -1;
  for (let tt = 0.1; tt < 0.35; tt += 0.0005) {
    const x = tip.set(0, 0.003, -0.236).applyQuaternion(quickKnifeAt(tt, f).q).add(f.p).x;
    if (prev < 0 && x >= 0) return tt;
    prev = x;
  }
  return 0.19;
})();
const QUICK = meleeBaseParams(MELEE_KIND.QUICK);
/** Swing time of the quick melee -> its track's time: the crossing on the strike, the end on swingTime. */
function quickTrackTime(t) {
  if (t <= QUICK.strikeDelay) return t * (QUICK_CROSS / QUICK.strikeDelay);
  return QUICK_CROSS + (t - QUICK.strikeDelay) * ((KNIFE_END - QUICK_CROSS) / (QUICK.swingTime - QUICK.strikeDelay));
}
/**
 * The knife of the quick melee from a gun (left hand) at `t` seconds of its swing (camera space).
 * @param {number} t @param {import('./mathx.js').Frame} out
 */
export function quickKnifeFrame(t, out) {
  return quickKnifeAt(quickTrackTime(t), out);
}

// ------------------------------------------------------------------ throw ---
// Right wrist: position, finger direction, palm direction (camera space). The whole throw
// reads inside the frame: the grenade comes up in the palm at the lower right, is cocked
// back to the upper right with the palm forward, and leaves over the top of the view.
const COOK = [0.17, -0.13, -0.38, 0.0, 0.86, -0.5, -0.8, 0.22, 0.38];
const WIND = [0.2, 0.0, -0.32, 0.12, 0.9, 0.42, -0.25, 0.42, -0.87];
const RELEASE = [0.13, -0.015, -0.41, 0, 0.5, -0.87, -0.1, -0.75, -0.65];
const FOLLOW = [0.09, -0.23, -0.48, -0.1, -0.35, -0.93, -0.2, -0.9, 0.3];
/** The gun held down out of the frame by the support hand while the other one throws. */
const THROW_GUN = [-0.05, -0.26, 0.07, -30, 20, 24];
/** Seconds for the gun to drop out of the frame, and for the hand to come up with the grenade. */
const FETCH = 0.08;
const RAISE = 0.2;
/** The grenade in the palm, fuze up beside the thumb (hand-bone frame). */
const GRENADE_LOCAL = frame();
GRENADE_LOCAL.p.set(0.004, -0.047, -0.07);
GRENADE_LOCAL.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

// -------------------------------------------------------- the knife in hand ---
// Weapon 3. The right hand holds the knife in a hammer grip, the blade out of
// the thumb side and tipped a little toward the fingers (the way a fist closes
// on a handle across the palm); the left hand waits at the belt, out of sight.
// Every key below is the knife's frame in camera space, written as where its
// grip is, where its blade points and where its spine faces:
//   [t, px, py, pz, bx, by, bz, sx, sy, sz, ease, path]
// compiled once to a position and a quaternion. Between keys the grip runs on
// a Catmull-Rom curve through them (a swing is an arc, not a polyline), or a
// straight line into a key marked STRAIGHT (a thrust), and the blade turns by
// slerp, both on the ease of the key arrived at. The attack
// tracks are keyed in the sim's own seconds: each reaches its contact pose at
// meleeParams(kind).strikeDelay, the moment the sim strikes (the timer reads
// cooldown - strikeDelay there), and is back in the hold at swingTime. They are the knife's own
// (meleeBaseParams): a Training variant's swing is mapped onto them (knifeTrackTime, sample.js).

/** `path` of a key: the grip comes into it on a straight line instead of the curve. */
const STRAIGHT = 1;
const GRIP_R = { at: [0, 0, 0], fingers: [0, -0.94, -0.34], palm: [-1, 0, 0], contact: [0.004, -0.032, -0.074] };
const KNIFE_LOCAL_R = heldLocal(frame(), 0, GRIP_R);
/** Points of the knife model (origin at the grip, blade toward -Z, edge down): the point of the blade, and where the trail's inner edge is (7 cm in: a thin crescent along the edge's path). */
export const KNIFE_TIP = Object.freeze([0, 0.003, -0.236]);
export const KNIFE_TRAIL_INNER = Object.freeze([0, -0.003, -0.165]);

/** The ready hold: low at the right, the blade standing up and forward toward the middle, the edge out. */
const HOLD = [0.15, -0.186, -0.38, -0.4, 0.74, -0.54, 0.45, 0.52, 0.73];
/** The grip of the hold: what the motion layers and the stance poses turn the knife about (index.js). */
export const KNIFE_PIVOT = Object.freeze(HOLD.slice(0, 3));
/** A pose relative to the hold: offsets of the grip, then the blade and spine directions. */
const near = (dx, dy, dz, b, s) => [HOLD[0] + dx, HOLD[1] + dy, HOLD[2] + dz, ...(b || HOLD.slice(3, 6)), ...(s || HOLD.slice(6, 9))];

const SL = meleeBaseParams(MELEE_KIND.SLASH);
const ST = meleeBaseParams(MELEE_KIND.STAB);
const QK = QUICK;

/**
 * The draw (0..1 of MELEE.drawTime): up from under the frame at the right, the knife turning over
 * once in the opened fingers on the way (KNIFE_SPIN), caught with a small dip, settled in the hold.
 */
const KNIFE_DRAW_KEYS = [
  [0, ...near(0.09, -0.33, 0.13, [-0.15, 0.9, -0.4], [0.5, 0.35, 0.8]), EASE.LIN],
  // Up a little above the hold, the blade upright and its flat to the eye while it turns over.
  [0.42, ...near(-0.025, 0.04, -0.01, [-0.2, 0.95, -0.25], [0.3, 0.3, 0.9]), EASE.OUT],
  // Caught: a small dip as the fingers close on it.
  [0.72, ...near(0.003, -0.008, 0.002), EASE.IO],
  [1, ...HOLD, EASE.IO],
];
/** Turn of the knife about its own blade during the draw (radians over 0..1 of the draw). */
const SPIN_FROM = 0.04;
const SPIN_TO = 0.64;
/** The holster (0..1 of MELEE.holsterTime): down and away under the frame. */
const KNIFE_HOLSTER_KEYS = [
  [0, ...HOLD, EASE.LIN],
  [1, ...near(0.08, -0.32, 0.14, [-0.15, 0.9, -0.4], [0.5, 0.35, 0.8]), EASE.IN],
];
/**
 * Where the forehand finishes, and the backhand starts: low in the middle-left of the view, the
 * blade up and toward the left, the edge turned to the right for the cut back. The knife waits
 * here KNIFE_REST_HOLD after a forehand (the next slash of a chain starts from it), then goes
 * home to the hold by KNIFE_REST_END (createKnifeRest keeps that clock: S.restT).
 */
const REST_L = [-0.05, -0.175, -0.38, -0.4, 0.8, -0.45, 0.71, 0.58, 0.4];
/** Seconds after a forehand ends that the knife waits in its finish, and by which it is home. */
export const KNIFE_REST_HOLD = 0.14;
export const KNIFE_REST_END = 0.4;
/**
 * The forehand slash: a fast diagonal, high right to low left, the edge leading. A short cock up
 * to the right (anticipation, decelerating into it), the cut accelerating through the middle of
 * the view at the strike, then a follow-through that decelerates on screen (the knife never
 * leaves the frame) and settles in its finish at the lower left, ready to cut back.
 */
const KNIFE_SLASH_KEYS = [
  [0, ...HOLD, EASE.LIN],
  // the cock: up and back to the right, decelerating into it
  [SL.strikeDelay * 0.5, 0.18, -0.07, -0.34, -0.05, 0.92, -0.38, 0.85, 0.1, 0.5, EASE.OUT],
  // the cut: accelerating all the way to the strike, through the middle of the view
  [SL.strikeDelay, 0.06, -0.075, -0.38, -0.5, 0.25, -0.83, 0.7, 0.65, -0.1, EASE.SNAP],
  // the follow-through: carried on to the lower left and slowing down, on screen
  [SL.strikeDelay + 0.07, -0.14, -0.15, -0.37, -0.88, 0.05, -0.47, 0.39, -0.5, -0.78, EASE.OUT],
  // the finish: the blade comes back up, ready to cut back
  [SL.swingTime, ...REST_L, EASE.IO],
];
/**
 * The backhand slash, the answer to a forehand in a chain: from the forehand's finish a short
 * cock down and further left, the wrist turned over, the cut rising through the middle of the
 * view at the strike, left to right, the edge leading; a follow-through up at the right that
 * decelerates on screen, then down into the hold.
 */
const KNIFE_BACKHAND_KEYS = [
  [0, ...REST_L, EASE.LIN],
  // the cock: down and further left, the blade laid over to the left
  [SL.strikeDelay * 0.5, -0.11, -0.175, -0.37, -0.8, 0.2, -0.56, 0.41, -0.49, -0.77, EASE.OUT],
  // the cut: rising through the middle of the view to the right
  [SL.strikeDelay, 0.03, -0.09, -0.39, 0.25, 0.6, -0.76, 0.95, 0, 0.31, EASE.SNAP],
  // the follow-through: up at the right, slowing down, on screen
  [SL.strikeDelay + 0.07, 0.17, -0.06, -0.36, 0.45, 0.75, -0.48, 0.73, 0, 0.68, EASE.OUT],
  [SL.swingTime, ...HOLD, EASE.IO],
];
/**
 * The stab, a thrust to the crosshair: the knife turns to point at the target and draws back low
 * at the right (a heavy, slow wind-up the player can see), a short coil, then the arm drives out
 * to the middle of the view, accelerating all the way to full reach at the strike, the blade
 * pointing into the view with its point on the crosshair; it sinks a little further, is snapped
 * back out, and settles in the hold.
 */
const STAB_SET = [-0.33, 0.45, -0.83, 0.63, -0.43, 0.46];
const STAB_LOW = [-0.32, 0.2, -0.93, 0.18, -0.95, -0.27];
const STAB_IN = [-0.207, 0.22, -0.953, 0.82, -0.49, -0.29];
const KNIFE_STAB_KEYS = [
  [0, ...HOLD, EASE.LIN],
  [ST.strikeDelay * 0.375, 0.16, -0.18, -0.37, ...STAB_SET, EASE.IO],
  [ST.strikeDelay * 0.72, 0.175, -0.13, -0.29, ...STAB_LOW, EASE.OUT],
  [ST.strikeDelay * 0.86, 0.18, -0.136, -0.28, ...STAB_LOW, EASE.IO],
  // Straight from the coil to the target (STRAIGHT): the point is fastest as it arrives.
  [ST.strikeDelay, 0.05, -0.065, -0.5, ...STAB_IN, EASE.IN, STRAIGHT],
  [ST.strikeDelay + 0.035, 0.0459, -0.0606, -0.519, ...STAB_IN, EASE.OUT],
  [ST.strikeDelay + 0.12, 0.155, -0.16, -0.33, ...STAB_SET, EASE.OUT],
  [ST.swingTime, ...HOLD, EASE.BACK],
];
/**
 * The finisher of a kill, on its own clock from the confirmation (index.js): a beat of its own at
 * the bottom middle of the view, taken over from whatever the swing is doing and handed back to
 * it. The knife goes to the wound (the point into the view, just under the crosshair), the blade
 * turns hard in it and holds, then is pulled back out toward the body, untwisting. Rows: [t,
 * grip xyz, blade direction, ease]; the blade keeps the roll it had at the attack's contact (it
 * is swung onto each direction, never rolled), so the one turn the player sees is FINISH_TWIST
 * (degrees about the blade). FINISH_IN and FINISH_OUT: seconds to take over, and to hand back.
 */
const KNIFE_FINISH_KEYS = [
  [0, 0.055, -0.13, -0.43, -0.2, 0.4, -0.9, EASE.LIN],
  [0.17, 0.052, -0.126, -0.44, -0.2, 0.4, -0.9, EASE.OUT],
  [0.32, 0.12, -0.18, -0.33, -0.25, 0.4, -0.88, EASE.IO],
  [0.42, 0.13, -0.185, -0.33, -0.25, 0.4, -0.88, EASE.IO],
];
const FINISH_TWIST = [
  [0, 0, EASE.LIN],
  [0.09, 82, EASE.OUT],
  [0.17, 88, EASE.IO],
  [0.32, 25, EASE.IO],
  [0.42, 0, EASE.IO],
];
/** The share of the wrist's twist (FINISH_TWIST) the blade also turns about its own length. */
const FINISH_BLADE_TURN = 0.45;
const FINISH_IN = 0.06;
const FINISH_OUT = 0.26;
export const KNIFE_FINISH_TIME = KNIFE_FINISH_KEYS[KNIFE_FINISH_KEYS.length - 1][0];

/**
 * The swing time at which each attack makes contact: its strikeDelay (the quick melee with the
 * knife in the hands is the slash, played on the quick melee's clock).
 */
export const KNIFE_CONTACT = Object.freeze({
  [MELEE_KIND.QUICK]: QK.strikeDelay,
  [MELEE_KIND.SLASH]: SL.strikeDelay,
  [MELEE_KIND.STAB]: ST.strikeDelay,
});
/** Seconds of each attack (sim clock) during which the blade leaves a trail: its fastest frames, round the contact. */
const TRAIL_WINDOW = {
  [MELEE_KIND.SLASH]: [SL.strikeDelay - 0.02, SL.strikeDelay + 0.02],
  [MELEE_KIND.STAB]: [ST.strikeDelay - 0.025, ST.strikeDelay + 0.015],
};

const _kx = new THREE.Vector3();
const _ky = new THREE.Vector3();
const _kz = new THREE.Vector3();
const _km = new THREE.Matrix4();
function compileKnife(rows) {
  return rows.map((r) => {
    _kz.set(-r[4], -r[5], -r[6]).normalize();
    _ky.set(r[7], r[8], r[9]);
    _ky.addScaledVector(_kz, -_ky.dot(_kz)).normalize();
    _kx.crossVectors(_ky, _kz);
    _km.makeBasis(_kx, _ky, _kz);
    const f = frame();
    f.p.set(r[1], r[2], r[3]);
    f.q.setFromRotationMatrix(_km);
    return { t: r[0], p: f.p, q: f.q, ease: r[10] ?? EASE.LIN, straight: r[11] === STRAIGHT };
  });
}
const KNIFE_HOLD = compileKnife([[0, ...HOLD]])[0];
const KNIFE_DRAW = compileKnife(KNIFE_DRAW_KEYS);
const KNIFE_HOLSTER = compileKnife(KNIFE_HOLSTER_KEYS);
const KNIFE_SLASH = compileKnife(KNIFE_SLASH_KEYS);
const KNIFE_BACKHAND = compileKnife(KNIFE_BACKHAND_KEYS);
const KNIFE_STAB = compileKnife(KNIFE_STAB_KEYS);
/** After a forehand: its finish, held, then home (S.restT seconds since the forehand ended). */
const KNIFE_REST = compileKnife([
  [0, ...REST_L],
  [KNIFE_REST_HOLD, ...REST_L, EASE.LIN],
  [KNIFE_REST_END, ...HOLD, EASE.IO],
]);

const _fb = new THREE.Vector3();
const _fd = new THREE.Vector3();
const _fs = new THREE.Quaternion();
/** The finisher for an attack whose contact key is `contact`: its rows, the blade swung (never rolled) from the contact's. */
function compileFinish(contact) {
  _fb.set(0, 0, -1).applyQuaternion(contact.q);
  return KNIFE_FINISH_KEYS.map((r) => {
    const f = frame();
    f.p.set(r[1], r[2], r[3]);
    _fs.setFromUnitVectors(_fb, _fd.set(r[4], r[5], r[6]).normalize());
    f.q.multiplyQuaternions(_fs, contact.q);
    return { t: r[0], p: f.p, q: f.q, ease: r[7], straight: false };
  });
}
const contactKey = (track, t) => track.find((k) => Math.abs(k.t - t) < 1e-9);
const KNIFE_FINISH_SLASH = compileFinish(contactKey(KNIFE_SLASH, SL.strikeDelay));
const KNIFE_FINISH_BACK = compileFinish(contactKey(KNIFE_BACKHAND, SL.strikeDelay));
const KNIFE_FINISH_STAB = compileFinish(contactKey(KNIFE_STAB, ST.strikeDelay));

/** One axis of a centripetal Catmull-Rom segment p1 -> p2 (Barry-Goldman), at knot `t` of t0..t3. */
function cr1(p0, p1, p2, p3, t0, t1, t2, t3, t) {
  const a1 = ((t1 - t) * p0 + (t - t0) * p1) / (t1 - t0);
  const a2 = ((t2 - t) * p1 + (t - t1) * p2) / (t2 - t1);
  const a3 = ((t3 - t) * p2 + (t - t2) * p3) / (t3 - t2);
  const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
  const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
  return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
}
const _p0 = new THREE.Vector3();
const _p3 = new THREE.Vector3();
/**
 * Centripetal Catmull-Rom through p1 -> p2 at u (0..1; an overshooting ease extrapolates the
 * same curve). Centripetal, so a short key next to a long one (a thrust's last centimetres)
 * neither overshoots nor loops. A missing neighbour (prev / next null) is mirrored.
 */
function catmull(out, prev, p1, p2, next, u) {
  const p0 = prev ? prev : _p0.copy(p1).multiplyScalar(2).sub(p2);
  const p3 = next ? next : _p3.copy(p2).multiplyScalar(2).sub(p1);
  const t1 = Math.max(1e-4, Math.sqrt(p1.distanceTo(p0)));
  const t2 = t1 + Math.max(1e-4, Math.sqrt(p2.distanceTo(p1)));
  const t3 = t2 + Math.max(1e-4, Math.sqrt(p3.distanceTo(p2)));
  const t = t1 + u * (t2 - t1);
  out.set(
    cr1(p0.x, p1.x, p2.x, p3.x, 0, t1, t2, t3, t),
    cr1(p0.y, p1.y, p2.y, p3.y, 0, t1, t2, t3, t),
    cr1(p0.z, p1.z, p2.z, p3.z, 0, t1, t2, t3, t),
  );
  return out;
}

/** The knife's frame on a compiled track at `t`. */
function evalKnife(track, t, out) {
  const n = track.length;
  if (t <= track[0].t) return frameCopy(out, track[0]);
  if (t >= track[n - 1].t) return frameCopy(out, track[n - 1]);
  let k = 1;
  while (k < n - 1 && track[k].t <= t) k++;
  const a = track[k - 1];
  const b = track[k];
  const u = applyEase(b.ease, (t - a.t) / (b.t - a.t));
  if (b.straight) out.p.lerpVectors(a.p, b.p, u);
  else catmull(out.p, k >= 2 ? track[k - 2].p : null, a.p, b.p, k + 1 < n ? track[k + 1].p : null, u);
  out.q.slerpQuaternions(a.q, b.q, u);
  return out;
}

/** Swing time -> time on the attack's track: the quick melee plays the slash on its own clock, contact on contact. */
function knifeTrackTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK) return t;
  if (t <= QK.strikeDelay) return t * (SL.strikeDelay / QK.strikeDelay);
  return SL.strikeDelay + (t - QK.strikeDelay) * ((SL.swingTime - SL.strikeDelay) / (QK.swingTime - QK.strikeDelay));
}
/** The inverse: track time -> swing time. */
function knifeSwingTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK) return t;
  if (t <= SL.strikeDelay) return t * (QK.strikeDelay / SL.strikeDelay);
  return QK.strikeDelay + (t - SL.strikeDelay) * ((QK.swingTime - QK.strikeDelay) / (SL.swingTime - SL.strikeDelay));
}

/**
 * Seconds of the swing (sim clock) during which the blade of attack `kind` leaves a trail.
 * @param {number} kind @param {0|1} edge 0: from, 1: to
 */
export function knifeTrailWindow(kind, edge) {
  const w = TRAIL_WINDOW[kind === MELEE_KIND.STAB ? MELEE_KIND.STAB : MELEE_KIND.SLASH];
  return knifeSwingTime(kind, w[edge]);
}

/** Radians the knife has turned about its blade in the fingers at `u` of the draw. */
function drawSpin(u) {
  return Math.PI * 2 * easeOutCubic(ramp(u, SPIN_FROM, SPIN_TO));
}

const _fq = new THREE.Quaternion();
const _finish = frame();
const _twist = frame();
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const AXIS_X = new THREE.Vector3(1, 0, 0);
/** The hand in the knife's frame (inverse of KNIFE_LOCAL_R): the wrist, its +Z the forearm. */
const HAND_IN_KNIFE = frameToLocal(frame(), KNIFE_LOCAL_R, frame());
/**
 * Take the knife frame over into the finisher at `finT`: blended into its pose over FINISH_IN,
 * handed back to the swing from FINISH_OUT, all of it scaled by `amp` (a finisher cut short by
 * the next swing fades out instead of jumping).
 */
function addFinisher(out, finT, amp, kind, side) {
  const w = amp * smooth(finT / FINISH_IN) * (1 - smooth(ramp(finT, FINISH_OUT, KNIFE_FINISH_TIME)));
  if (w <= 0) return out;
  evalKnife(kind === MELEE_KIND.STAB ? KNIFE_FINISH_STAB : side === 1 ? KNIFE_FINISH_BACK : KNIFE_FINISH_SLASH, finT, _finish);
  // The twist is the wrist's: the knife turns about the forearm (the hand's own Z through the
  // wrist), so the fist and the blade turn while the arm stays where it is.
  frameMul(_twist, _finish, HAND_IN_KNIFE);
  // A backhand's wrist turns the other way.
  const turn = (side === 1 && kind !== MELEE_KIND.STAB ? -1 : 1) * evalScalar(FINISH_TWIST, finT) * DEG;
  _twist.q.multiply(_fq.setFromAxisAngle(AXIS_Z, turn));
  frameMul(_finish, _twist, KNIFE_LOCAL_R);
  // ...and the blade turns in the wound about its own length too, a share of the wrist's turn.
  _finish.q.multiply(_fq.setFromAxisAngle(AXIS_Z, FINISH_BLADE_TURN * turn));
  out.p.lerp(_finish.p, w);
  out.q.slerp(_finish.q, w);
  return out;
}

/** The track of an attack: the stab, or the slash on the side of the chain it is (`side` 1: the backhand). */
const attackTrack = (kind, side) => (kind === MELEE_KIND.STAB ? KNIFE_STAB : side === 1 ? KNIFE_BACKHAND : KNIFE_SLASH);

const _biteQ = new THREE.Quaternion();
/** How much the blade quivers in the target (rad, about the grip) at the peak of a hit-stop's bite: the point shivers a centimetre. */
const BITE_TURN = 2.5 * DEG;

/**
 * The frame of the knife as the hand holds it (camera space, before the motion layers): the hold
 * (or the forehand's finish going home, S.restT), the draw and holster, an attack at `S.meleeT`
 * on its side (S.side), the quiver of a hit-stop (S.bite), plus the finisher while it plays. The
 * draw's turn in the fingers is not in it (knifeFrame).
 */
function knifeHeld(S, out) {
  switch (S.act) {
    case ACT.DRAW:
      evalKnife(KNIFE_DRAW, S.switchU, out);
      break;
    case ACT.HOLSTER:
      evalKnife(KNIFE_HOLSTER, S.switchU, out);
      break;
    case ACT.MELEE:
      evalKnife(attackTrack(S.meleeKind, S.side), knifeTrackTime(S.meleeKind, S.meleeT), out);
      break;
    default:
      if (S.act === ACT.IDLE && S.restT >= 0) evalKnife(KNIFE_REST, S.restT, out);
      else frameCopy(out, KNIFE_HOLD);
  }
  // The blade is held in the target and shivers there: a turn about the grip (the fist holds still).
  if (S.bite) out.q.multiply(_biteQ.setFromAxisAngle(AXIS_X, BITE_TURN * S.bite));
  if (S.finT >= 0 && S.finT < KNIFE_FINISH_TIME) addFinisher(out, S.finT, S.finAmp ?? 1, S.meleeKind, S.side);
  return out;
}

const _spin = new THREE.Quaternion();
/**
 * The knife model's frame (camera space, before the motion layers) for a sample of the knife in
 * the hands: what the rig draws, the draw's turn in the fingers included.
 * @param {ReturnType<typeof import('./sample.js').createSample>} S @param {import('./mathx.js').Frame} out
 */
export function knifeFrame(S, out) {
  knifeHeld(S, out);
  if (S.act === ACT.DRAW) out.q.multiply(_spin.setFromAxisAngle(AXIS_Z, drawSpin(S.switchU)));
  return out;
}

/** The knife model's frame and the right hand's (camera space, before the motion layers). */
export function knifePose(S, outKnife, outHand) {
  knifeHeld(S, outKnife);
  gripOn(outHand, outKnife, 0, GRIP_R.at, GRIP_R.fingers, GRIP_R.palm, GRIP_R.contact);
  if (S.act === ACT.DRAW) outKnife.q.multiply(_spin.setFromAxisAngle(AXIS_Z, drawSpin(S.switchU)));
  return outKnife;
}

const _blade = frame();
/**
 * The point of the blade and the trail's inner edge at swing time `t` of the running attack (the
 * finisher as it is now), through the motion transform `xf` (null: none): the rig samples the
 * blade between its frames with this so a fast cut is a curve, not a polygon.
 * @param {ReturnType<typeof import('./sample.js').createSample>} S
 * @param {number} t @param {import('./mathx.js').Frame|null} xf @param {THREE.Vector3} tip @param {THREE.Vector3} inner
 */
export function knifeBlade(S, t, xf, tip, inner) {
  const keep = S.meleeT;
  S.meleeT = t;
  knifeHeld(S, _blade);
  S.meleeT = keep;
  if (xf) frameMul(_blade, xf, _blade);
  tip.fromArray(KNIFE_TIP).applyQuaternion(_blade.q).add(_blade.p);
  inner.fromArray(KNIFE_TRAIL_INNER).applyQuaternion(_blade.q).add(_blade.p);
}

/** Action keys of the knife (cross-fade, choreo.js) start here: far above any gun's (index * 100 + act). */
const KNIFE_KEY = 10000;

const _elbowDir = new THREE.Vector3();
const _handBack = new THREE.Vector3();
/**
 * Where the right forearm aims while the hand holds the knife: mostly along the back of the hand
 * (a wrist that stays nearly straight whatever the blade does), pulled toward the tuned elbow so
 * the arm always leaves the view through its lower right corner.
 * @param {{p: THREE.Vector3, q: THREE.Quaternion}} hand @param {THREE.Vector3} out
 */
export function knifeElbow(hand, out) {
  _elbowDir.fromArray(KNIFE_TUNE.elbows[0]).sub(hand.p).normalize();
  _handBack.set(0, 0, 1).applyQuaternion(hand.q);
  _elbowDir.addScaledVector(_handBack, 1.45).normalize();
  return out.copy(hand.p).addScaledVector(_elbowDir, FORE_LEN);
}

function vecFrame(out, v, o) {
  out.p.set(v[o], v[o + 1], v[o + 2]);
  quatFromFingersPalm(out.q, v[o + 3], v[o + 4], v[o + 5], v[o + 6], v[o + 7], v[o + 8]);
  return out;
}

/**
 * The clock of the forehand's finish (S.restT): from the frame a forehand slash (or V with the
 * knife on that side) is over, while the knife stays idle, until it is home (KNIFE_REST_END).
 * Anything else the hands do ends it. View only: the sim's knife is simply idle.
 */
export function createKnifeRest() {
  let end = -1;
  let swung = false;
  let forehand = false;
  return {
    /** Before the knife is posed: `clock` is the view's animation clock (seconds). */
    update(S, clock) {
      if (!S.knife || S.act !== ACT.IDLE) {
        if (S.knife && S.act === ACT.MELEE) {
          swung = true;
          forehand = S.meleeKind !== MELEE_KIND.STAB && S.side !== 1;
        } else swung = false;
        end = -1;
        S.restT = -1;
        return S;
      }
      if (swung) {
        swung = false;
        end = forehand ? clock : -1;
      }
      if (end >= 0 && clock - end >= KNIFE_REST_END) end = -1;
      S.restT = end >= 0 ? Math.max(0, clock - end) : -1;
      return S;
    },
    reset() {
      end = -1;
      swung = false;
    },
  };
}

export function createActions() {
  const kit = createKit();

  /** Parts that move by themselves: the self-loading action, the manual cycle, trigger and hammer. */
  function autoParts(S, recoil, ap) {
    const def = S.def;
    const parts = ap.parts;
    if (def.action === 'bolt' || def.action === 'slide') {
      parts.bolt = boltPulse(recoil.shotAge, def.fireInterval);
      // Locked open on an empty magazine, unless the gun has no hold-open (its bolt closes on the last round).
      if (S.ammo === 0 && S.reloadPhase === RELOAD.NONE && tuningFor(def.id).holdOpen !== false) parts.bolt = Math.max(parts.bolt, LOCK_BACK);
    }
    const c = cycleFraction(S);
    if (c >= 0) {
      if (def.action === 'pump') parts.pump = evalScalar(PUMP, c);
      else if (def.action === 'bolt_manual') {
        parts.boltLift = evalScalar(BOLT_LIFT, c);
        parts.bolt = evalScalar(BOLT_PULL, c);
      }
    }
    parts.trigger = triggerPulse(Math.min(recoil.shotAge, recoil.dryAge));
    // A magazine that has run dry shows no cartridges (reloads say when the fresh one is in the hand).
    ap.mag.rounds = S.ammo > 0;
    if (def.action === 'cylinder') {
      // The cylinder indexes one chamber after each shot; the hammer rebounds.
      parts.spin = recoil.shotAge < 0.12 ? smooth(recoil.shotAge / 0.12) * (Math.PI / 3) : 0;
      parts.hammer = 0.3 * bump(recoil.shotAge / 0.14, 0.3);
    }
  }

  /** Pass 1: the gun's additive pose and any part an action drives itself. */
  function pre(S, w, ap) {
    const g = ap.gun;
    const handgun = w.tune.handgun;
    switch (S.act) {
      case ACT.HOLSTER: {
        const e = easeIn(S.switchU);
        g[0] = 0.02 * e;
        g[1] = (handgun ? -0.24 : -0.27) * e;
        g[2] = (handgun ? 0.1 : 0.06) * e;
        g[3] = (handgun ? -40 : -30) * e;
        g[4] = -6 * e;
        g[5] = -14 * e;
        ap.adsKeep = 1;
        break;
      }
      case ACT.DRAW: {
        const e = 1 - easeOutBack(S.switchU, 1.1);
        g[0] = 0.03 * e;
        g[1] = (handgun ? -0.22 : -0.28) * e;
        g[2] = (handgun ? 0.12 : 0.08) * e;
        g[3] = (handgun ? -36 : 24) * e;
        g[4] = (handgun ? 0 : -8) * e;
        g[5] = -18 * e;
        ap.adsKeep = 1;
        break;
      }
      case ACT.CYCLE: {
        const c = cycleFraction(S);
        if (S.def.action === 'pump') {
          // The stroke drags the gun back, the return shoves it forward.
          const back = ap.parts.pump;
          const slam = bump(ramp(c, 0.66, 0.9), 0.25);
          g[2] = 0.014 * back - 0.008 * slam;
          g[1] = -0.006 * back;
          g[3] = -2.2 * back + 1.4 * slam;
          g[5] = 3.5 * back;
          ap.adsKeep = 0.45;
        } else {
          // Cant the rifle over and bring it across so the bolt comes up into view under the hand.
          const tilt = smooth(ramp(S.cycleT, 0.02, S.def.cycleDelay + 0.04)) * (1 - smooth(ramp(c, 0.62, 0.95)));
          const pull = ap.parts.bolt;
          g[0] = -0.05 * tilt;
          g[1] = 0.04 * tilt;
          g[2] = -0.07 * tilt + 0.014 * pull;
          g[3] = 4 * tilt - 1.5 * pull;
          g[4] = 7 * tilt;
          g[5] = 24 * tilt;
          ap.adsKeep = 0.3;
        }
        break;
      }
      case ACT.MELEE: {
        const tt = quickTrackTime(S.meleeT);
        evalTrack(KNIFE_GUN, tt, g, 6);
        ap.gunHidden = tt >= KNIFE_DOWN && tt <= KNIFE_UP;
        ap.adsKeep = 1;
        break;
      }
      case ACT.EQUIP: {
        const lower = equipLower(S);
        for (let i = 0; i < 6; i++) g[i] = THROW_GUN[i] * lower;
        ap.gunHidden = lower >= 0.999;
        ap.adsKeep = 1;
        break;
      }
      case ACT.RELOAD:
        reloadPre(S, w, ap);
        break;
      default:
    }
  }

  /** Seconds since the hand left the gun for the equipment (a frag keeps cooking through the wind-up). */
  function equipSince(S) {
    return Math.max(S.cookT, S.equipT);
  }

  /** How far the gun is lowered for a throw: 0..1 (1 = below the frame). */
  function equipLower(S) {
    if (S.equipPhase === EQUIP_PHASE.RECOVER) return 1 - smooth(ramp(S.equipT, THROW_RECOVER * 0.3, THROW_RECOVER * 0.96));
    return smooth(equipSince(S) / FETCH);
  }

  function meleeHands(S, ap) {
    // On the quick melee's own clock: the blade crosses the centre on the strike.
    const t = quickTrackTime(S.meleeT);
    quickKnifeAt(t, quickKnife);
    const held = kit.slot();
    gripOn(held, quickKnife, 1, KNIFE_HAND.at, KNIFE_HAND.fingers, KNIFE_HAND.palm, KNIFE_HAND.contact);
    held.pose.set(POSES.fist);
    const guard = kit.target('gripL');
    const out = kit.slot();
    if (t < KNIFE_REGRIP) kit.blend(out, guard, held, smooth(ramp(t, 0, KNIFE_DOWN)), -0.05, -0.05, 0.02);
    else kit.blend(out, held, guard, smooth(ramp(t, KNIFE_REGRIP, KNIFE_END)), -0.04, -0.03, 0);
    setHand(ap, 1, out);
    setHand(ap, 0, kit.target('gripR'));
    // In the fist from the moment the hand is under the frame until it is under it again.
    holdProp(ap, 'knife', 1, KNIFE_LOCAL, t > KNIFE_DOWN && t < KNIFE_UP - 0.01);
    ap.prop.solo = true;
  }

  const a = createSlot();
  const b = createSlot();
  /** @param {ReturnType<typeof createSlot>|null} [rest] where the throwing hand starts (the gun's grip when not given) */
  function equipHands(S, ap, rest = null) {
    const since = equipSince(S);
    const grip = rest || kit.target('gripR');
    const cook = vecFrame(kit.slot(), COOK, 0);
    cook.pose.set(POSES.ball);
    // Down with the gun to the pouch, up again with the grenade: the dip keeps the hand under the frame while it appears.
    const raised = kit.blend(kit.slot(), grip, cook, smooth(since / RAISE), 0.02, -0.07, 0.04);
    const out = kit.slot();
    let holding = true;
    if (S.equipPhase === EQUIP_PHASE.COOK) {
      out.p.copy(raised.p);
      out.q.copy(raised.q);
      out.pose.set(raised.pose);
      // The fuse is burning: a tremor that grows as it runs down.
      const urgency = Math.min(1, S.cookT / 3) ** 2;
      out.p.x += Math.sin(S.cookT * 47) * 0.0012 * urgency;
      out.p.y += Math.sin(S.cookT * 39 + 1) * 0.0012 * urgency;
    } else if (S.equipPhase === EQUIP_PHASE.WINDUP) {
      const u = S.equipT / THROW_WINDUP;
      vecFrame(a, WIND, 0);
      a.pose.set(POSES.ball);
      vecFrame(b, RELEASE, 0);
      b.pose.set(POSES.ball);
      // A throw without a cook starts with the hand still on the grip: it stays under the frame
      // until the grenade is in it, then whips up.
      const lead = (0.7 * Math.max(0, FETCH - (since - S.equipT))) / THROW_WINDUP;
      if (u < 0.6) kit.blend(out, raised, a, smooth(ramp(u, lead, 0.6)), 0.02, 0.02, 0.02);
      else kit.blend(out, a, b, easeIn((u - 0.6) / 0.4), 0, 0.035, 0);
    } else {
      holding = false;
      const u = S.equipT / THROW_RECOVER;
      vecFrame(a, RELEASE, 0);
      a.pose.set(POSES.open);
      vecFrame(b, FOLLOW, 0);
      b.pose.set(POSES.relaxed);
      if (u < 0.26) kit.blend(out, a, b, 1 - (1 - u / 0.26) ** 2, 0, 0, -0.02);
      else kit.blend(out, b, grip, smooth(ramp(u, 0.26, 0.94)), 0.04, -0.03, 0.03);
    }
    setHand(ap, 0, out);
    setHand(ap, 1, kit.target('gripL'));
    // In the palm once the gun is down, until it leaves the hand at the end of the wind-up.
    holdProp(ap, S.equipId, 0, GRENADE_LOCAL, holding && since >= FETCH);
    ap.prop.solo = true;
  }

  /** Pass 2: hands, magazine and loose props, once the gun's frame is final. */
  function post(S, w, gun, ap, recoil) {
    kit.begin(w, gun);
    switch (S.act) {
      case ACT.DRAW: {
        // The support hand finds the fore-end as the weapon comes up.
        setHand(ap, 0, kit.target('gripR'));
        const join = smooth(ramp(S.switchU, w.tune.handgun ? 0.45 : 0.3, w.tune.handgun ? 0.9 : 0.78));
        setHand(ap, 1, kit.blend(kit.slot(), kit.target('lowL'), kit.target('gripL'), join, -0.03, 0.02, 0));
        break;
      }
      case ACT.CYCLE:
        if (S.def.action === 'bolt_manual') {
          const d = S.def.cycleDelay;
          const X = S.def.cycleTime;
          const keys = cycleKeys(d, X);
          setHand(ap, 0, kit.seq('gripR', keys, S.cycleT));
          setHand(ap, 1, kit.target('gripL'));
        } else {
          setHand(ap, 0, kit.target('gripR'));
          setHand(ap, 1, kit.target('gripL'));
        }
        break;
      case ACT.MELEE:
        meleeHands(S, ap);
        break;
      case ACT.EQUIP:
        equipHands(S, ap);
        break;
      case ACT.RELOAD:
        reloadPost(S, w, gun, ap, kit);
        break;
      default:
        setHand(ap, 0, kit.target('gripR'));
        setHand(ap, 1, kit.target('gripL'));
    }
    // The trigger finger follows the trigger while the firing hand is on the grip.
    if (S.act === ACT.IDLE || S.act === ACT.HOLSTER || S.act === ACT.DRAW || (S.act === ACT.CYCLE && S.def.action === 'pump')) {
      const pull = triggerPulse(Math.min(recoil.shotAge, recoil.dryAge));
      ap.hands[0].pose[P.FINGER + 2] += 0.16 * pull;
      ap.hands[0].pose[P.FINGER + 3] += 0.1 * pull;
    }
  }

  // ---------------------------------------------------------------- the knife ---
  const held = frame();
  const lowered = frame();
  const spinLocal = frame();
  const identity = frame();
  const _lq = new THREE.Quaternion();
  /** The knife hold taken down under the frame (0..1), for a throw with the knife out. */
  function lowerHold(out, k) {
    frameCopy(out, KNIFE_HOLD);
    if (k <= 0) return out;
    out.p.x += 0.07 * k;
    out.p.y -= 0.3 * k;
    out.p.z += 0.12 * k;
    out.q.premultiply(quatFromYXZ(_lq, -40 * DEG * k, -10 * DEG * k, -20 * DEG * k));
    return out;
  }

  /**
   * The knife in the hands (weapon 3): both hands and the knife for any state the knife can be in.
   * `xf` is the motion layers and stance as one camera-space transform applied to the knife's
   * frame (null: none). Nothing of a gun is drawn.
   * @param {ReturnType<typeof import('./sample.js').createSample>} S
   * @param {ReturnType<typeof import('./choreo.js').createActionPose>} ap
   * @param {import('./mathx.js').Frame|null} xf
   */
  function knife(S, ap, xf) {
    kit.begin(null, identity);
    ap.gunHidden = true;
    ap.adsKeep = 1;
    if (S.act === ACT.EQUIP) {
      knifeEquip(S, ap, xf);
      return;
    }
    knifeHeld(S, held);
    if (xf) frameMul(held, xf, held);
    const hand = kit.slot();
    gripOn(hand, held, 0, GRIP_R.at, GRIP_R.fingers, GRIP_R.palm, GRIP_R.contact);
    hand.pose.set(POSES.fist);
    frameCopy(spinLocal, KNIFE_LOCAL_R);
    if (S.act === ACT.DRAW) {
      // The fingers open while the knife turns over in them and close on it as it comes round.
      const open = smooth(ramp(S.switchU, 0.02, 0.14)) * (1 - smooth(ramp(S.switchU, SPIN_TO - 0.1, SPIN_TO + 0.04)));
      blendPose(hand.pose, POSES.fist, POSES.relaxed, 0.7 * open);
      spinLocal.q.multiply(_spin.setFromAxisAngle(AXIS_Z, drawSpin(S.switchU)));
    }
    setHand(ap, 0, hand);
    setHand(ap, 1, kit.target('lowL'));
    holdProp(ap, 'knife', 0, spinLocal, true);
  }

  /** A grenade thrown with the knife out: the knife goes down with the hand, the grenade comes up in it, the knife comes back. */
  function knifeEquip(S, ap, xf) {
    const since = equipSince(S);
    const recover = S.equipPhase === EQUIP_PHASE.RECOVER;
    const u = recover ? S.equipT / THROW_RECOVER : 0;
    // Under the frame for the fetch; back up only once the hand has found the knife again.
    const lower = recover ? 1 - smooth(ramp(u, 0.55, 0.96)) : smooth(since / FETCH);
    lowerHold(lowered, lower);
    if (xf) frameMul(lowered, xf, lowered);
    const rest = kit.slot();
    gripOn(rest, lowered, 0, GRIP_R.at, GRIP_R.fingers, GRIP_R.palm, GRIP_R.contact);
    rest.pose.set(POSES.fist);
    if (!recover) {
      equipHands(S, ap, rest);
      setHand(ap, 1, kit.target('lowL'));
      if (since < FETCH) holdProp(ap, 'knife', 0, KNIFE_LOCAL_R, true);
      return;
    }
    vecFrame(a, RELEASE, 0);
    a.pose.set(POSES.open);
    vecFrame(b, FOLLOW, 0);
    b.pose.set(POSES.relaxed);
    const out = kit.slot();
    if (u < 0.26) kit.blend(out, a, b, 1 - (1 - u / 0.26) ** 2, 0, 0, -0.02);
    else kit.blend(out, b, rest, smooth(ramp(u, 0.26, 0.55)), 0.04, -0.05, 0.03);
    setHand(ap, 0, out);
    setHand(ap, 1, kit.target('lowL'));
    holdProp(ap, 'knife', 0, KNIFE_LOCAL_R, u >= 0.55);
  }

  let cycleKeyCache = null;
  let cycleKeyFor = -1;
  /** Firing hand to the bolt knob during the post-shot delay, back to the grip once the bolt is locked. */
  function cycleKeys(d, X) {
    const sig = d * 1000 + X;
    if (cycleKeyFor !== sig) {
      cycleKeyFor = sig;
      cycleKeyCache = [
        [0.03, d + 0.01, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
        [d + X * 0.66, d + X * 0.93, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
      ];
    }
    return cycleKeyCache;
  }

  /**
   * Identity of the running action, for the cross-fade (a number: nothing is
   * allocated per frame). The manual cycle leaves the idle hold and returns to
   * it by itself, so it shares the idle key: a shot never starts a fade.
   */
  function key(S) {
    // The knife: each act and each attack. The finisher is no action of its own: it blends itself
    // in and out (and fades out when the next swing cuts it short), so its rise is never blunted.
    if (S.knife) return KNIFE_KEY + S.act * 10 + (S.act === ACT.MELEE ? S.meleeKind + 3 * S.side : 0);
    const act = S.act === ACT.CYCLE ? ACT.IDLE : S.act;
    return S.def.index * 100 + (act === ACT.RELOAD ? reloadKey(S) : act);
  }

  /** The idle hold, the pose every action starts from and returns to (a manual cycle is in it until the hand or the action moves). */
  function atRest(S) {
    if (S.knife) return S.act === ACT.IDLE && S.finT < 0 && S.restT < 0;
    return S.act === ACT.IDLE || (S.act === ACT.CYCLE && S.cycleT < 0.02);
  }

  return { autoParts, pre, post, knife, key, atRest };
}
