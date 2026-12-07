// The two hand-fed reloads. Shotgun: shell by shell through the loading port
// (`port` anchor), each shell entering exactly at `shellAmmoAt` of its loop,
// with a pump rack to finish an empty reload. Revolver: cylinder out, the
// empties punched out with the ejector rod, six rounds dropped in with a
// speed loader on the `load` anchor exactly at `reloadAmmoAt`, cylinder
// snapped shut.

import * as THREE from 'three';
import { RELOAD } from '../../../shared/constants.js';
import { setHand, gripOn, heldLocal, holdProp } from './choreo.js';
import { POSES } from './fingerPoses.js';
import { EASE, evalTrack, evalScalar, smooth, ramp, bump, frame, frameMul, frameCopy } from './mathx.js';

const local = frame();
const obj = frame();
const anchor = frame();
const g6 = new Float32Array(6);

/** Support hand on a shell: thumb behind the brass, fingers along the hull. */
const SHELL_GRIP = { at: [0, -0.004, 0.012], fingers: [0.15, 0.2, -0.97], palm: [0.35, 0.94, 0], contact: 'pinch' };
/** Support hand on the speed loader's knob. */
const LOADER_GRIP = { at: [0, 0, 0.026], fingers: [0.1, 0.15, -0.98], palm: [0.5, 0.85, 0.1], contact: 'pinch' };
/** The ejector rod's tip in the cylinder's frame: on its axis, ahead of the front face (judge.js). */
const ROD_TIP = -0.075;
/** The props in the hand bone that holds them. */
const SHELL_LOCAL = heldLocal(frame(), 1, SHELL_GRIP);
const LOADER_LOCAL = heldLocal(frame(), 1, LOADER_GRIP);

/** Hand frame holding a prop whose frame is `prop` (camera space). */
function handOn(out, prop, grip) {
  gripOn(out, prop, 1, grip.at, grip.fingers, grip.palm, grip.contact);
  out.pose.set(POSES.pinch);
  return out;
}

// ---------------------------------------------------------------- shotgun ---

function shellPre(S, w, ap) {
  const def = S.def;
  const pose = w.tune.reload;
  const g = ap.gun;
  let weight = 1;
  let nudge = 0;
  if (S.reloadPhase === RELOAD.SHELL_START) {
    weight = smooth(ramp(S.reloadT, 0, def.reloadStartTime * 0.82));
  } else if (S.reloadPhase === RELOAD.SHELL_LOOP) {
    nudge = bump(ramp(S.reloadT, def.shellAmmoAt - 0.05, def.shellAmmoAt + 0.14), 0.3);
  } else {
    const E = S.reloadEmpty ? def.reloadEndEmptyTime : def.reloadEndTime;
    const u = S.reloadT / E;
    // An empty close keeps a third of the roll through the rack, so the fore-end's stroke is seen
    // across the line of sight rather than along it, then settles into the hold.
    weight = S.reloadEmpty ? 1 - 0.65 * smooth(ramp(u, 0.02, 0.4)) - 0.35 * smooth(ramp(u, RACK_SLAM, 0.98)) : 1 - smooth(ramp(u, 0.02, 0.92));
    if (S.reloadEmpty) {
      // Chamber the first shell: work the gun's own action - the pump's fore-end, or the
      // semi-automatic's bolt carrier (a semi-automatic's action is worked by the gun, not by
      // the hand, so the carrier runs and the fore-end stays where it is).
      const pump = evalScalar(RACK, u);
      ap.parts[def.action === 'pump' ? 'pump' : 'bolt'] = pump;
      const slam = bump(ramp(u, 0.74, 0.96), 0.25);
      g[2] += 0.014 * pump - 0.008 * slam;
      g[3] += -2.2 * pump + 1.4 * slam;
      g[5] += 3.5 * pump;
    }
  }
  for (let i = 0; i < 3; i++) {
    g[i] += pose.p[i] * weight;
    g[i + 3] += pose.r[i] * weight;
  }
  // A shell going home pushes the gun up and back a touch.
  g[1] += 0.006 * nudge;
  g[2] += 0.006 * nudge;
  g[3] += 1.2 * nudge;
  ap.adsKeep = 1;
}

/** The rack of an empty close, in fractions of `reloadEndEmptyTime`: back, held, slammed forward at RACK_SLAM. */
const RACK_SLAM = 0.8;
const RACK = [
  [0, 0, EASE.LIN],
  [0.42, 0, EASE.LIN],
  [0.6, 1, EASE.IO],
  [0.66, 1, EASE.LIN],
  [RACK_SLAM, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];

/**
 * The pump beat of a shell gun's close: the rack's forward slam, in seconds into SHELL_END.
 * Only an empty reload racks (a round must be chambered); a tactical close has none.
 * @param {import('../../../shared/types.js').WeaponDef} def @param {boolean} empty
 * @returns {Array<{id: 'pump', t: number}>}
 */
export function shellEndBeats(def, empty) {
  return empty ? [{ id: 'pump', t: RACK_SLAM * def.reloadEndEmptyTime }] : [];
}

function shellPost(S, w, gun, ap, kit) {
  const def = S.def;
  setHand(ap, 0, kit.target('gripR'));
  const pump = kit.target('gripL');
  const low = kit.target('lowL');
  low.pose.set(POSES.pinch);
  const out = kit.slot();
  if (S.reloadPhase === RELOAD.SHELL_START) {
    kit.blend(out, pump, low, smooth(ramp(S.reloadT, 0.04, def.reloadStartTime * 0.84)), -0.05, -0.03, 0.03);
  } else if (S.reloadPhase === RELOAD.SHELL_LOOP) {
    const t = S.reloadT;
    const at = def.shellAmmoAt;
    // Shell frames on the port: lined up behind it, then pushed home along its axis.
    w.nodeFrame('port', gun, anchor);
    local.q.identity();
    local.p.set(0, -0.006, 0.062);
    frameMul(obj, anchor, local);
    const approach = handOn(kit.slot(), obj, SHELL_GRIP);
    local.p.set(0, 0, -0.03);
    frameMul(obj, anchor, local);
    const home = handOn(kit.slot(), obj, SHELL_GRIP);
    const reach = at * 0.6;
    if (t < reach) kit.blend(out, low, approach, smooth(t / reach), -0.02, 0.03, 0.03);
    else if (t < at) kit.blend(out, approach, home, ((t - reach) / (at - reach)) ** 2);
    else {
      // Back for the next shell, or onto the pump when this was the last one.
      const last = S.ammo >= def.magSize || S.reserve <= 0;
      kit.blend(out, home, last ? pump : low, smooth(ramp(t, at + 0.02, def.shellTime - 0.01)), -0.03, last ? -0.03 : -0.02, 0.03);
    }
    // The shell is in the fingers from the pouch (it appears while the hand is still under the frame) until it is through the gate.
    if (t < at) holdProp(ap, 'shell_12g', 1, SHELL_LOCAL, t > reach * 0.4);
  } else {
    frameCopy(out, pump);
    out.pose.set(pump.pose);
  }
  setHand(ap, 1, out);
}

// --------------------------------------------------------------- revolver ---
// The tables below are in "design seconds": 1.9 s to the insert and 0.7 s after it (the
// judge's own A and D). A design time s <= 1.9 plays at s / 1.9 * A, a later one at
// A + (s - 1.9) / 0.7 * D, so the loader seats on the insert tick whatever the timings.
// The beats: the cylinder out (CYL_OUT), the support thumb drives the ejector rod home
// (EJECT_AT) with the muzzle up so the empties fall clear, the gun turns the chambers to the
// hand coming up with a speed loader, the rounds go in on A (the insert tick), a twist lets
// them go and the empty loader is dropped, and the wrist flicks the cylinder shut (CYL_SHUT).
const CYL_A = 1.9;
const CYL_D = 0.7;

/** A and D of a revolver reload (no allocation: these run every frame). */
const cylA = (def, empty) => (empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt);
const cylD = (def, empty) => (empty ? def.reloadEmptyTime : def.reloadTime) - cylA(def, empty);
/** Real seconds into the reload -> design seconds. */
function toDesign(t, A, D) {
  return t <= A ? (t / A) * CYL_A : CYL_A + ((t - A) / D) * CYL_D;
}
/** Design seconds -> real seconds into the reload. */
function toReal(s, A, D) {
  return s <= CYL_A ? (s / CYL_A) * A : A + ((s - CYL_A) / CYL_D) * D;
}

// x, y, z, pitch, yaw, roll.
const CYL_GUN = [
  [0, 0, 0, 0, 0, 0, 0, EASE.LIN],
  // Anticipation: a small dip and counter-turn before the gun comes over.
  [0.08, 0.003, -0.008, 0.004, -3, -2, -5, EASE.IO],
  // Over to the support hand, the cylinder swinging out toward it.
  [0.26, -0.035, 0.035, 0, 14, 16, 32, EASE.IO],
  // Muzzle up for the ejector: the empties fall out of the chambers.
  [0.44, -0.045, 0.05, 0.01, 42, 14, 24, EASE.IO],
  [0.66, -0.045, 0.05, 0.01, 44, 14, 24, EASE.LIN],
  // Turned down and over for the loader: the open chambers face the hand coming up.
  [0.98, -0.05, 0.06, -0.05, 22, 26, 60, EASE.IO],
  [1.9, -0.05, 0.06, -0.05, 18, 28, 60, EASE.LIN],
  [2.1, -0.035, 0.03, 0, 8, 14, 34, EASE.IO],
  // The flick: the wrist rolls the gun back the other way as the cylinder snaps shut...
  [2.26, -0.012, 0.012, 0, -3, 4, -12, EASE.IN],
  // ...and it settles into the hold with a little overshoot.
  [2.56, 0, 0, 0, 0, 0, 0, EASE.BACK],
];
const CYL_SWING = [
  [0, 0, EASE.LIN],
  [0.12, 0, EASE.LIN],
  [0.27, 1, EASE.OUT],
  [2.17, 1, EASE.LIN],
  [2.21, 0, EASE.SNAP],
];

/** When the support thumb has driven the ejector rod home (design seconds): the empties leave. */
const EJECT_AT = 0.56;
/** The thumb's stroke on the rod: from its tip toward the rear of the gun (metres). */
const ROD_STROKE = 0.018;
/** Design seconds: the cylinder is fully out, and shut again (read off the swing's keys). */
const CYL_OUT = CYL_SWING.find((k) => k[1] === 1)[0];
const CYL_SHUT = CYL_SWING[CYL_SWING.length - 1][0];
/** The loader's twist after the insert (design seconds) and how far it turns; then it is let go. */
const TWIST_END = CYL_A + 0.1 * CYL_D;
const TWIST = (35 * Math.PI) / 180;
/** Design seconds: the loader comes into the hand at the belt (out of sight), and nose-first into the chambers. */
const LOADER_SHOWN = 0.88;
const LOADER_START = 1.4;
/** Seconds the dropped loader falls before it is hidden (out of the frame by then). */
export const LOADER_FALL = 0.34;
/** The cylinder's spin from the ejector stroke: four chambers round, so they line up with the loader again. */
const SPIN = (4 * Math.PI) / 3;

/**
 * The moments of a revolver reload a sound belongs to (seconds into the reload), sorted:
 * the cylinder out, the ejector stroke, the loader in on the insert tick, the cylinder shut.
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @param {boolean} [empty] the cylinder ran dry (the `reloadEmpty*` timings)
 * @returns {Array<{id: string, t: number}>}
 */
export function cylinderBeats(def, empty = false) {
  const A = cylA(def, empty);
  const D = cylD(def, empty);
  return [
    { id: 'cyl_open', t: toReal(CYL_OUT, A, D) },
    { id: 'cyl_eject', t: toReal(EJECT_AT, A, D) },
    { id: 'cyl_load', t: A },
    { id: 'cyl_close', t: toReal(CYL_SHUT, A, D) },
  ];
}

/**
 * Seconds into a revolver reload at which its other moments happen, for the rig and its tests:
 * the empties leave (spentCases.js flies them), the loader is shown in the hand at the belt, it
 * is let go after its twist (and falls for LOADER_FALL), and the cylinder is shut.
 * @param {import('../../../shared/types.js').WeaponDef} def @param {boolean} [empty]
 */
export function cylinderTimes(def, empty = false) {
  const A = cylA(def, empty);
  const D = cylD(def, empty);
  return { eject: toReal(EJECT_AT, A, D), loaderShown: toReal(LOADER_SHOWN, A, D), loaderDrop: toReal(TWIST_END, A, D), shut: toReal(CYL_SHUT, A, D) };
}

function cylinderPre(S, w, ap) {
  const A = cylA(S.def, S.reloadEmpty);
  const D = cylD(S.def, S.reloadEmpty);
  const t = toDesign(S.reloadT, A, D);
  evalTrack(CYL_GUN, t, g6, 6);
  for (let i = 0; i < 6; i++) ap.gun[i] += g6[i];
  // The thumb drives the rod home: the gun gives a little under it and the cylinder spins on.
  const push = bump(ramp(t, EJECT_AT - 0.06, EJECT_AT + 0.14), 0.3);
  ap.gun[1] += -0.012 * push;
  ap.gun[3] += -4 * push;
  ap.parts.swing = evalScalar(CYL_SWING, t);
  ap.parts.spin = smooth(ramp(t, EJECT_AT - 0.04, 0.86)) * SPIN;
  // The ejector stroke clears the chambers; they stay empty until the loader's rounds are in.
  ap.chambered = t < EJECT_AT || t >= CYL_A;
  // Their open mouths show until the loader is over them.
  ap.bores = !ap.chambered && t < 1.78;
  ap.ejectT = t >= EJECT_AT && t < CYL_A ? S.reloadT - toReal(EJECT_AT, A, D) : -1;
  // The loader drives the rounds home with a push.
  const seat = bump(ramp(t, 1.84, 2.02), 0.3);
  ap.gun[1] += -0.008 * seat;
  ap.gun[3] += -2.5 * seat;
  // The snap of the flick as the cylinder latches.
  const shut = toReal(CYL_SHUT, A, D);
  ap.gun[5] += -14 * bump(ramp(S.reloadT, shut - 0.05, shut + 0.12), 0.35);
  ap.adsKeep = 1;
}

/** The support hand cradling the swung-out cylinder from below-left (cylinder frame, gun's orientation). */
const CRADLE_GRIP = { at: [-0.012, -0.026, 0.004], fingers: [0.85, 0.1, -0.52], palm: [0.25, 0.95, 0.22], contact: 'palm' };
/** ...and pushing it shut from its left side. */
const SHUT_GRIP = { at: [-0.028, -0.006, 0.006], fingers: [0.1, 0.6, -0.79], palm: [0.97, 0.05, 0.16], contact: 'fingers' };
/** The support thumb on the ejector rod's tip (the cylinder's frame, its axis +Z toward the rear). */
const ROD_THUMB = { at: [0, 0, 0], fingers: [0.25, -0.3, -0.92], palm: [0.95, 0.15, 0.21], contact: 'thumbPad' };

const cyl = frame();
const dropFrom = frame();
const _down = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _spinQ = new THREE.Quaternion();
let dropLatched = false;
/** The rig frame the loader's drop was last posed on (S.frame): a gap means a new drop. */
let dropStamp = -1;

function cylinderPost(S, w, gun, ap, kit) {
  const A = cylA(S.def, S.reloadEmpty);
  const D = cylD(S.def, S.reloadEmpty);
  const t = toDesign(S.reloadT, A, D);
  setHand(ap, 0, kit.target('gripR'));
  const support = kit.target('gripL');
  const low = kit.target('lowL');
  low.pose.set(POSES.pinch);
  // The cylinder's place (it swings out; its spin is no business of the hand's).
  w.nodeFrame('cylinder', gun, cyl);
  cyl.q.copy(gun.q);
  const cradle = kit.slot();
  gripOn(cradle, cyl, 1, CRADLE_GRIP.at, CRADLE_GRIP.fingers, CRADLE_GRIP.palm, CRADLE_GRIP.contact);
  cradle.pose.set(POSES.guard);
  // The rod's tip, and the thumb on it, pushed home along the axis.
  local.q.identity();
  local.p.set(0, 0, ROD_TIP);
  frameMul(obj, cyl, local);
  const rod = kit.slot();
  gripOn(rod, obj, 1, ROD_THUMB.at, ROD_THUMB.fingers, ROD_THUMB.palm, ROD_THUMB.contact);
  rod.pose.set(POSES.guard);
  local.p.set(0, 0, ROD_TIP + ROD_STROKE);
  frameMul(obj, cyl, local);
  const pushed = kit.slot();
  gripOn(pushed, obj, 1, ROD_THUMB.at, ROD_THUMB.fingers, ROD_THUMB.palm, ROD_THUMB.contact);
  pushed.pose.set(POSES.guard);
  // The loader lined up behind the chambers, nose in, and home.
  w.nodeFrame('load', gun, anchor);
  local.q.identity();
  local.p.set(0, 0, 0.075);
  frameMul(obj, anchor, local);
  const approach = handOn(kit.slot(), obj, LOADER_GRIP);
  local.p.set(0, 0, 0.026);
  frameMul(obj, anchor, local);
  const start = handOn(kit.slot(), obj, LOADER_GRIP);
  local.p.set(0, 0, 0.003);
  frameMul(obj, anchor, local);
  const home = handOn(kit.slot(), obj, LOADER_GRIP);
  const out = kit.slot();
  let held = false;
  if (t < 0.36) kit.blend(out, support, cradle, smooth(ramp(t, 0.02, 0.16)), -0.02, -0.02, 0.01);
  // Up the cylinder to the rod, then the thumb drives it home: fastest at the end of the stroke.
  else if (t < 0.5) kit.blend(out, cradle, rod, smooth(ramp(t, 0.36, 0.5)), -0.01, 0.01, 0.01);
  else if (t < 0.62) kit.blend(out, rod, pushed, ramp(t, 0.5, EJECT_AT) ** 2);
  // Down to the belt for a loader while the gun turns its chambers over...
  else if (t < LOADER_SHOWN) kit.blend(out, pushed, low, smooth(ramp(t, 0.62, 0.84)), -0.04, -0.02, 0.03);
  else if (t < LOADER_START) {
    // ...and up with it, lined up behind the chambers.
    kit.blend(out, low, approach, smooth(ramp(t, LOADER_SHOWN, LOADER_START - 0.02)), -0.03, 0.03, 0.04);
    held = true;
  } else if (t < CYL_A) {
    // Nose in, then pushed home on the insert tick.
    if (t < 1.7) kit.blend(out, approach, start, smooth(ramp(t, LOADER_START, 1.7)));
    else kit.blend(out, start, home, ramp(t, 1.7, CYL_A) ** 2);
    held = true;
  } else if (t < TWIST_END) {
    // The loader is twisted to let its rounds go (about the chamber axis, -Z of the `load` anchor).
    const turn = -TWIST * smooth(ramp(t, CYL_A, TWIST_END));
    local.q.set(0, 0, Math.sin(turn / 2), Math.cos(turn / 2));
    local.p.set(0, 0, 0.003);
    frameMul(obj, anchor, local);
    handOn(out, obj, LOADER_GRIP);
    local.q.identity();
    held = true;
    ap.prop.bare = true;
  } else {
    // Let go: the loader falls away, the hand goes to the cylinder's side, pushes it shut, and home.
    const shut = kit.slot();
    gripOn(shut, cyl, 1, SHUT_GRIP.at, SHUT_GRIP.fingers, SHUT_GRIP.palm, SHUT_GRIP.contact);
    shut.pose.set(POSES.flat);
    local.q.set(0, 0, Math.sin(-TWIST / 2), Math.cos(-TWIST / 2));
    local.p.set(0, 0, 0.003);
    frameMul(obj, anchor, local);
    const twisted = handOn(kit.slot(), obj, LOADER_GRIP);
    local.q.identity();
    if (t < CYL_SHUT) kit.blend(out, twisted, shut, smooth(ramp(t, TWIST_END, CYL_SHUT - 0.02)), -0.02, 0, 0.02);
    else kit.blend(out, shut, support, smooth(ramp(t, CYL_SHUT + 0.02, 2.5)), -0.03, -0.01, 0.02);
    // The empty loader, let go where the twist left it.
    dropLoader(S, A, D, ap, twisted);
  }
  if (held) {
    dropLatched = false;
    holdProp(ap, 'speedloader_44', 1, LOADER_LOCAL, t > LOADER_SHOWN);
  }
  setHand(ap, 1, out);
}

/**
 * The empty loader let go after its twist: it falls free from where the hand let it go, in
 * closed form from the seconds since (its frame latched, like the dropped magazine's,
 * reloads.js), tumbling, and is hidden once it has fallen out of the frame (LOADER_FALL).
 */
function dropLoader(S, A, D, ap, hand) {
  const u = S.reloadT - toReal(TWIST_END, A, D);
  if (u < 0 || u >= LOADER_FALL) {
    dropLatched = false;
    return;
  }
  if (!dropLatched || dropStamp !== S.frame - 1) {
    frameMul(dropFrom, hand, LOADER_LOCAL);
    dropLatched = true;
  }
  dropStamp = S.frame;
  const prop = ap.prop;
  prop.id = 'speedloader_44';
  prop.hand = -1;
  prop.visible = true;
  prop.bare = true;
  _down.set(0, -Math.cos(S.pitch), Math.sin(S.pitch));
  prop.frame.p.copy(dropFrom.p).addScaledVector(_down, 0.25 * u + 4.9 * u * u);
  // Out to the left, clear of the hand going to the cylinder.
  prop.frame.p.x -= 0.45 * u;
  prop.frame.q.copy(dropFrom.q).multiply(_spinQ.setFromAxisAngle(_axis.set(1, 0, 0), 7 * u));
}

export function handPre(S, w, ap) {
  if (S.def.reloadType === 'shell') shellPre(S, w, ap);
  else cylinderPre(S, w, ap);
}

export function handPost(S, w, gun, ap, kit) {
  if (S.def.reloadType === 'shell') shellPost(S, w, gun, ap, kit);
  else cylinderPost(S, w, gun, ap, kit);
}
