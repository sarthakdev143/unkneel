// Reload choreography, keyed by absolute time into the reload so it stays in
// step with the simulation (CONTRACT 9.8): the magazine leaves before
// `reloadAmmoAt` and is seated exactly at it; on an empty reload the bolt,
// charging handle or slide is worked between `reloadEmptyAmmoAt` and
// `reloadEmptyTime`. The hand-fed weapons (shotgun shells, the revolver's
// speed loader) are in reloadsHand.js.

import * as THREE from 'three';
import { RELOAD } from '../../../shared/constants.js';
import { setHand } from './choreo.js';
import { EASE, evalTrack, evalScalar, bump, ramp, smooth, frame, frameMul, frameBlend } from './mathx.js';
import { handPre, handPost } from './reloadsHand.js';
import { LOCK_BACK } from './tuning.js';

const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const vals = new Float32Array(4);
const magLocal = frame();
const magOut = frame();
const magAway = frame();

/**
 * The timeline of a magazine reload for one weapon definition: magazine,
 * hands, bolt and gun-pose tracks in seconds from the start of the reload.
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @param {boolean} empty the magazine ran dry (the longer `reloadEmpty*` timings apply)
 */
export function reloadPlan(def, empty) {
  const style = def.reloadStyle;
  const T = empty ? def.reloadEmptyTime : def.reloadTime;
  const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
  const D = T - A;
  const pistol = style === 'mag_pistol';
  const box = style === 'belt_box';
  const boltGun = style === 'mag_bolt';
  const pullLen = box ? 0.17 : pistol ? 0.1 : 0.135;
  // Where the magazine goes to be swapped, just under the frame (camera space).
  const away = pistol ? [-0.1, -0.42, -0.26] : box ? [-0.14, -0.33, -0.3] : [-0.2, -0.46, -0.24];
  const plan = { T, A, D, pistol, box, boltGun, empty, away };

  // ---- the magazine: metres out along `drop`, tilt in degrees, 0..1 toward the pouch ----
  if (pistol) {
    // Thumbed free: the empty magazine falls clear; the fresh one comes up in the hand.
    plan.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.09 * A, 0, 0, 0, EASE.LIN],
      [0.3 * A, 0.5, 14, 0, EASE.IN],
      [0.32 * A, pullLen, 0, 1, EASE.LIN],
      [0.5 * A, pullLen, -6, 1, EASE.LIN],
      [0.82 * A, pullLen, -4, 0, EASE.IO],
      [0.86 * A, pullLen * 0.9, 0, 0, EASE.LIN],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    plan.magHidden = [0.24 * A, 0.5 * A];
  } else if (box) {
    // The ammunition box: unhooked and carried down out of the frame, a fresh one straight
    // back up (under the frame for well under a second), then rocked onto its mount.
    plan.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.22 * A, 0, 0, 0, EASE.LIN],
      [0.33 * A, pullLen * 0.6, 6, 0, EASE.IN],
      [0.45 * A, pullLen, 22, 1, EASE.IO],
      [0.53 * A, pullLen, 16, 1, EASE.LIN],
      [0.63 * A, pullLen * 0.75, 15, 0.06, EASE.IO],
      [0.76 * A, pullLen * 0.55, 9, 0, EASE.IO],
      [0.9 * A, pullLen * 0.3, -3, 0, EASE.IO],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    plan.magHidden = [0.43 * A, 0.56 * A];
  } else {
    const a = [0.25, 0.36, 0.36, 0.5, 0.62, 0.83, 0.87];
    plan.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [a[0] * A, 0, 0, 0, EASE.LIN],
      [a[1] * A, pullLen, 10, 0, EASE.IN],
      [a[3] * A, pullLen, 22, 1, EASE.IO],
      [a[4] * A, pullLen, 16, 1, EASE.LIN],
      [a[5] * A, pullLen * 0.92, 8, 0, EASE.IO],
      [a[6] * A, pullLen * 0.85, 0, 0, EASE.IO],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    plan.magHidden = [(a[3] - 0.02) * A, (a[4] + 0.03) * A];
  }
  // A heavy gun sags at the muzzle while only the firing hand holds it: [from, to] seconds.
  plan.sag = box ? [0.2 * A, 0.94 * A] : null;

  // ---- the support hand ----
  const hand = [];
  if (pistol) {
    hand.push([0.06 * A, 0.3 * A, 'lowL', EASE.IO, -0.04, -0.02, 0.02]);
    hand.push([0.4 * A, 0.46 * A, 'mag', EASE.IO, 0, 0, 0]);
  } else {
    hand.push([0.1 * A, (box ? 0.22 : 0.24) * A, 'mag', EASE.IO, -0.03, -0.03, 0.02]);
  }
  if (!empty || boltGun || pistol) {
    // Back to the fore-end (the LMG's feed cover gets a slap on the way). An empty pistol only needs its slide dropped.
    const to = boltGun && empty ? 0.3 : box ? 0.3 : 0.6;
    hand.push([A + (boltGun ? 0.05 : 0.09) * D, A + to * D, box ? 'cover' : 'gripL', box ? EASE.IN : EASE.IO, -0.03, box ? 0.05 : -0.02, 0.02]);
    if (box) hand.push([A + 0.42 * D, A + 0.86 * D, 'gripL', EASE.IO, -0.04, -0.02, 0.01]);
  } else if (box) {
    hand.push([A + 0.04 * D, A + 0.2 * D, 'cover', EASE.IN, -0.03, 0.05, 0.02]);
    hand.push([A + 0.34 * D, A + 0.5 * D, 'bolt', EASE.IO, -0.03, -0.01, 0.02]);
    hand.push([A + 0.7 * D, A + 0.92 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
  } else {
    hand.push([A + 0.05 * D, A + 0.31 * D, 'bolt', EASE.IO, -0.03, -0.01, 0.02]);
    hand.push([A + 0.57 * D, A + 0.88 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
  }
  plan.hand = hand;

  // ---- bolt / slide on an empty reload: locked open, drawn fully back, let go ----
  plan.bolt = null;
  plan.right = null;
  plan.lift = null;
  if (empty && boltGun) {
    // Manual bolt, worked by the firing hand once the magazine is in.
    plan.right = [
      [A + 0.12 * D, A + 0.3 * D, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
      [A + 0.82 * D, A + 0.97 * D, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
    ];
    plan.lift = [
      [0, 0, EASE.LIN],
      [A + 0.3 * D, 0, EASE.LIN],
      [A + 0.38 * D, 1, EASE.OUT],
      [A + 0.72 * D, 1, EASE.LIN],
      [A + 0.8 * D, 0, EASE.IN],
    ];
    plan.bolt = [
      [0, 0, EASE.LIN],
      [A + 0.38 * D, 0, EASE.LIN],
      [A + 0.52 * D, 1, EASE.OUT],
      [A + 0.58 * D, 1, EASE.LIN],
      [A + 0.72 * D, 0, EASE.SNAP],
    ];
    plan.boltDone = A + 0.72 * D;
  } else if (empty && pistol) {
    // The firing thumb drops the slide stop: the slide runs home on the fresh magazine.
    plan.bolt = [
      [0, LOCK_BACK, EASE.LIN],
      [A + 0.36 * D, LOCK_BACK, EASE.LIN],
      [A + 0.41 * D, 0, EASE.SNAP],
    ];
    plan.boltDone = A + 0.41 * D;
  } else if (empty) {
    const p0 = box ? 0.52 : 0.33;
    const p1 = box ? 0.64 : 0.47;
    const rel = box ? 0.67 : 0.51;
    plan.bolt = [
      [0, LOCK_BACK, EASE.LIN],
      [A + p0 * D, LOCK_BACK, EASE.LIN],
      [A + p1 * D, 1, EASE.OUT],
      [A + rel * D, 1, EASE.LIN],
      [A + (rel + 0.04) * D, 0, EASE.SNAP],
    ];
    plan.boltDone = A + (rel + 0.04) * D;
  }

  // ---- the gun: 0..1 into the reload pose, and (bolt guns) over onto the bolt side ----
  const outAt = empty ? (boltGun ? 0.1 : box ? 0.72 : pistol ? 0.5 : 0.62) : box ? 0.5 : 0.18;
  const outEnd = empty && boltGun ? 0.26 : 0.97;
  plan.gunW = [
    [0, 0, EASE.LIN],
    [(pistol ? 0.14 : 0.17) * A, 1, EASE.IO],
    [A + outAt * D, 1, EASE.LIN],
    [A + outEnd * D, 0, EASE.IO],
  ];
  plan.boltW =
    empty && boltGun
      ? [
          [0, 0, EASE.LIN],
          [A + 0.1 * D, 0, EASE.LIN],
          [A + 0.27 * D, 1, EASE.IO],
          [A + 0.82 * D, 1, EASE.LIN],
          [A + 0.98 * D, 0, EASE.IO],
        ]
      : null;
  plan.slap = box ? A + (empty ? 0.2 : 0.3) * D : -1;
  return plan;
}

function planFor(w, empty) {
  if (!w.reloadPlans) w.reloadPlans = [null, null];
  const i = empty ? 1 : 0;
  if (!w.reloadPlans[i]) w.reloadPlans[i] = reloadPlan(w.def, empty);
  return w.reloadPlans[i];
}

const isMagStyle = (def) => def.reloadType === 'mag' && def.reloadStyle !== 'cylinder';

/** Pass 1 of a reload: the gun's pose and the parts the reload drives. */
export function reloadPre(S, w, ap) {
  if (!isMagStyle(S.def)) {
    handPre(S, w, ap);
    return;
  }
  const plan = planFor(w, S.reloadEmpty);
  const t = S.reloadT;
  const g = ap.gun;
  const pose = w.tune.reload;
  const gw = evalScalar(plan.gunW, t);
  for (let i = 0; i < 3; i++) {
    g[i] = pose.p[i] * gw;
    g[i + 3] = pose.r[i] * gw;
  }
  if (plan.boltW) {
    // Cant over onto the bolt side for the firing hand (the pose of the manual cycle).
    const bw = evalScalar(plan.boltW, t);
    g[0] += -0.05 * bw;
    g[1] += 0.04 * bw;
    g[2] += -0.07 * bw;
    g[3] += 4 * bw;
    g[4] += 7 * bw;
    g[5] += 24 * bw;
  }
  // Accents: the tug of the magazine leaving, the thump of the fresh one, the bolt going home.
  const A = plan.A;
  const tug = bump(ramp(t, 0.24 * A, 0.42 * A), 0.3);
  const seat = bump(ramp(t, A - 0.03, A + 0.16), 0.2);
  g[1] += -0.007 * tug + 0.011 * seat;
  g[3] += -1.2 * tug + 2.2 * seat;
  g[5] += 2.5 * tug - 2 * seat;
  if (plan.boltDone) {
    const home = bump(ramp(t, plan.boltDone - 0.02, plan.boltDone + 0.16), 0.2);
    g[2] += -0.01 * home;
    g[3] += -1.6 * home;
  }
  if (plan.slap > 0) {
    const slap = bump(ramp(t, plan.slap - 0.02, plan.slap + 0.2), 0.2);
    g[1] += -0.014 * slap;
    g[3] += -3 * slap;
  }
  if (plan.sag) {
    // Eight kilos on one wrist: the muzzle drops when the support hand leaves and is hauled
    // back up as the fresh box takes the weight.
    const span = plan.sag[1] - plan.sag[0];
    const sag = smooth(ramp(t, plan.sag[0], plan.sag[0] + span * 0.22)) * (1 - smooth(ramp(t, plan.sag[1] - span * 0.3, plan.sag[1])));
    const heave = bump(ramp(t, plan.sag[1] - span * 0.42, plan.sag[1] - span * 0.1), 0.5);
    g[1] += -0.008 * sag + 0.006 * heave;
    g[3] += -3 * sag + 1.5 * heave;
    g[5] += -3 * sag;
  }
  if (plan.bolt) ap.parts.bolt = evalScalar(plan.bolt, t);
  if (plan.lift) ap.parts.boltLift = evalScalar(plan.lift, t);
  ap.adsKeep = 1;
}

/** Pass 2 of a reload: the magazine's flight and the hands. */
export function reloadPost(S, w, gun, ap, kit) {
  if (!isMagStyle(S.def)) {
    handPost(S, w, gun, ap, kit);
    return;
  }
  const plan = planFor(w, S.reloadEmpty);
  const t = S.reloadT;
  const mag = w.parts.mag;
  if (mag && w.rest.mag) {
    evalTrack(plan.mag, t, vals, 3);
    const rest = w.rest.mag;
    const drop = mag.userData.drop || [0, -1, 0];
    // Pulled out along the well, tipped forward as it clears.
    magLocal.p.set(rest.p.x + drop[0] * vals[0], rest.p.y + drop[1] * vals[0], rest.p.z + drop[2] * vals[0]);
    magLocal.q.copy(rest.q).multiply(_q.setFromAxisAngle(_axis.set(1, 0, 0), (vals[1] * Math.PI) / 180));
    frameMul(magOut, gun, magLocal);
    if (vals[2] > 0) {
      magAway.p.set(plan.away[0], plan.away[1], plan.away[2]);
      magAway.q.copy(magOut.q).multiply(_q.setFromAxisAngle(_axis.set(1, 0, 0), 0.5));
      frameBlend(magOut, magOut, magAway, vals[2]);
    }
    ap.mag.visible = !(t > plan.magHidden[0] && t < plan.magHidden[1]);
    // The magazine that ran dry leaves empty; the cartridges belong to the fresh one.
    if (S.reloadEmpty) ap.mag.rounds = t >= plan.magHidden[0];
    // The hand reads the magazine's node: put it there before the hands resolve.
    w.placePart('mag', gun, magOut);
  }
  setHand(ap, 1, kit.seq('gripL', plan.hand, t));
  setHand(ap, 0, plan.right ? kit.seq('gripR', plan.right, t) : kit.target('gripR'));
}

/** Cross-fade identity of the reload in progress: distinct per phase and per empty / tactical variant. */
export function reloadKey(S) {
  if (S.reloadPhase === RELOAD.MAG) return S.reloadEmpty ? 21 : 20;
  return 30 + S.reloadPhase;
}
