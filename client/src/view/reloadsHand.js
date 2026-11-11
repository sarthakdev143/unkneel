// The two hand-fed reloads. Shotgun: shell by shell through the loading port
// (`port` anchor), each shell entering exactly at `shellAmmoAt` of its loop,
// with a pump rack to finish an empty reload. Revolver: cylinder out, the
// empties punched out with the ejector rod, six rounds dropped in with a
// speed loader on the `load` anchor exactly at `reloadAmmoAt`, cylinder
// snapped shut.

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
    weight = 1 - smooth(ramp(u, 0.02, S.reloadEmpty ? 0.4 : 0.92));
    if (S.reloadEmpty) {
      // Chamber the first shell: rack the pump.
      const pump = evalScalar(RACK, u);
      ap.parts.pump = pump;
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

const RACK = [
  [0, 0, EASE.LIN],
  [0.42, 0, EASE.LIN],
  [0.6, 1, EASE.IO],
  [0.66, 1, EASE.LIN],
  [0.8, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];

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
// Seconds for a 1.9 s reloadAmmoAt (scaled to the real one): x, y, z, pitch, yaw, roll.
const CYL_GUN = [
  [0, 0, 0, 0, 0, 0, 0, EASE.LIN],
  [0.22, -0.03, 0.04, 0.0, 12, 12, 26, EASE.IO],
  [0.4, -0.03, 0.04, 0.0, 12, 12, 26, EASE.LIN],
  [0.6, -0.04, 0.08, 0.02, 62, 10, 20, EASE.IO],
  [0.74, -0.04, 0.08, 0.02, 62, 10, 20, EASE.LIN],
  // Muzzle still high: the chambers open down toward the support hand coming up with the loader.
  [0.98, -0.035, 0.07, -0.03, 34, 10, 30, EASE.IO],
  [1.9, -0.035, 0.07, -0.03, 34, 10, 30, EASE.LIN],
  [2.14, -0.03, 0.05, -0.02, 20, 10, 20, EASE.IO],
  [2.3, -0.02, 0.03, 0.0, -4, 4, -8, EASE.IN],
  [2.56, 0, 0, 0, 0, 0, 0, EASE.IO],
];
const CYL_SWING = [
  [0, 0, EASE.LIN],
  [0.2, 0, EASE.LIN],
  [0.38, 1, EASE.OUT],
  [2.16, 1, EASE.LIN],
  [2.3, 0, EASE.SNAP],
];

/** When the palm hits the ejector rod (in the 1.9 s timeline): the top of the slap. */
const EJECT_AT = 0.65;

function cylinderScale(def) {
  return def.reloadAmmoAt / 1.9;
}

function cylinderPre(S, w, ap) {
  const k = cylinderScale(S.def);
  const t = S.reloadT / k;
  evalTrack(CYL_GUN, t, g6, 6);
  for (let i = 0; i < 6; i++) ap.gun[i] += g6[i];
  // The ejector rod gets a slap: the gun drops and the cylinder spins.
  const tap = bump(ramp(t, 0.6, 0.78), 0.3);
  ap.gun[1] += -0.02 * tap;
  ap.gun[3] += -5 * tap;
  ap.parts.swing = evalScalar(CYL_SWING, t);
  ap.parts.spin = smooth(ramp(t, 0.6, 0.95)) * Math.PI * 1.5;
  // The ejector stroke clears the chambers; they stay empty until the loader's rounds are in.
  ap.chambered = t < EJECT_AT || t >= 1.9;
  // Their open mouths show until the loader comes down over them.
  ap.bores = !ap.chambered && t < 1.62;
  ap.ejectT = t >= EJECT_AT && t < 1.9 ? (t - EJECT_AT) * k : -1;
  // The loader seats the rounds with a small push.
  const seat = bump(ramp(t, 1.84, 2.02), 0.3);
  ap.gun[1] += -0.006 * seat;
  ap.gun[3] += -2 * seat;
  ap.adsKeep = 1;
}

function cylinderPost(S, w, gun, ap, kit) {
  const k = cylinderScale(S.def);
  const t = S.reloadT / k;
  setHand(ap, 0, kit.target('gripR'));
  const support = kit.target('gripL');
  const cradle = kit.target('cyl');
  const low = kit.target('lowL');
  low.pose.set(POSES.pinch);
  w.nodeFrame('load', gun, anchor);
  local.q.identity();
  local.p.set(0, 0, 0.075);
  frameMul(obj, anchor, local);
  const approach = handOn(kit.slot(), obj, LOADER_GRIP);
  local.p.set(0, 0, 0.003);
  frameMul(obj, anchor, local);
  const home = handOn(kit.slot(), obj, LOADER_GRIP);
  const out = kit.slot();
  let held = false;
  if (t < 0.72) kit.blend(out, support, cradle, smooth(ramp(t, 0.02, 0.24)), -0.02, -0.02, 0.01);
  else if (t < 1.2) kit.blend(out, cradle, low, smooth(ramp(t, 0.72, 1.0)), -0.04, -0.02, 0.03);
  else if (t < 1.62) {
    kit.blend(out, low, approach, smooth(ramp(t, 1.2, 1.6)), -0.03, 0.03, 0.04);
    held = true;
  } else if (t < 1.9) {
    kit.blend(out, approach, home, ramp(t, 1.64, 1.9) ** 2);
    held = true;
  } else if (t < 2.16) {
    // The empty loader comes away and is dropped out of sight.
    local.p.set(0, 0, 0.05);
    frameMul(obj, anchor, local);
    const clear = handOn(kit.slot(), obj, LOADER_GRIP);
    if (t < 1.98) kit.blend(out, home, clear, smooth(ramp(t, 1.9, 1.98)));
    else kit.blend(out, clear, low, smooth(ramp(t, 1.98, 2.16)), -0.03, -0.02, 0.03);
    held = t < 2.1;
    ap.prop.bare = true;
  } else {
    kit.blend(out, low, support, smooth(ramp(t, 2.2, 2.54)), -0.04, -0.01, 0.02);
  }
  if (held) holdProp(ap, 'speedloader_44', 1, LOADER_LOCAL, t > 1.3);
  setHand(ap, 1, out);
}

export function handPre(S, w, ap) {
  if (S.def.reloadType === 'shell') shellPre(S, w, ap);
  else cylinderPre(S, w, ap);
}

export function handPost(S, w, gun, ap, kit) {
  if (S.def.reloadType === 'shell') shellPost(S, w, gun, ap, kit);
  else cylinderPost(S, w, gun, ap, kit);
}
