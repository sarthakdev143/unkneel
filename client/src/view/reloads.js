// Reload choreography, keyed by absolute time into the reload so it stays in
// step with the simulation (CONTRACT 9.8): the magazine leaves before
// `reloadAmmoAt` and is seated exactly at it; on an empty reload the bolt,
// charging handle or slide is worked between `reloadEmptyAmmoAt` and
// `reloadEmptyTime` (the bolt-action rifle opens its bolt before the
// magazine comes out and closes it after the fresh one is in, so its bolt
// is back across the insert). Each gun's plan is built in reloadPlans.js; this file
// plays it. The hand-fed weapons (shotgun shells, the revolver's speed
// loader) are in reloadsHand.js.

import * as THREE from 'three';
import { RELOAD } from '../../../shared/constants.js';
import { setHand } from './choreo.js';
import { evalTrack, evalScalar, bump, ramp, smooth, frame, frameMul, frameBlend } from './mathx.js';
import { handPre, handPost } from './reloadsHand.js';
import { reloadPlan } from './reloadPlans.js';
import { P } from './fingerPoses.js';

export { reloadPlan };

const DEG = Math.PI / 180;

const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _q2 = new THREE.Quaternion();
const _axis2 = new THREE.Vector3();
const vals = new Float32Array(4);
const magLocal = frame();
const magOut = frame();
const magAway = frame();
const _down = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** Gravity (m/s²) and how a dropped magazine leaves the well: speed along it (m/s), sideways drift (m/s), tumble (rad/s). */
const G = 9.81;
const FALL_V0 = 0.75;
const FALL_SIDE = 0.12;
const FALL_TUMBLE = 5.5;
const FALL_ROLL = 2.2;

/**
 * The magazine let go out of the well: in closed form from the seconds since the drop `u`, from
 * its seated frame as it was at the drop (latched on the rig, like the revolver's empties:
 * spentCases.js), so it falls clear of the gun's own motion. It leaves along the well, gravity
 * takes it (view pitch says which way is down in camera space), and it tumbles base first.
 */
function magFall(w, gun, u, pitch, frameNo, out) {
  let f = w.magFall;
  if (!f) f = w.magFall = { latched: false, stamp: -1, from: frame(), dir: new THREE.Vector3() };
  // Latched on the frame before, or this is a new drop (another reload, a frame that came late).
  if (!f.latched || f.stamp !== frameNo - 1) {
    const rest = w.rest.mag;
    magLocal.p.copy(rest.p);
    magLocal.q.copy(rest.q);
    frameMul(f.from, gun, magLocal);
    const drop = w.parts.mag.userData.drop || [0, -1, 0];
    f.dir.set(drop[0], drop[1], drop[2]).applyQuaternion(gun.q);
    f.latched = true;
  }
  f.stamp = frameNo;
  _down.set(0, -Math.cos(pitch), Math.sin(pitch));
  out.p.copy(f.from.p).addScaledVector(f.dir, FALL_V0 * u).addScaledVector(_down, 0.5 * G * u * u);
  // A little out to the left, away from the firing hand.
  _dir.set(-1, 0, 0);
  out.p.addScaledVector(_dir, FALL_SIDE * u);
  out.q.copy(f.from.q).multiply(_q.setFromAxisAngle(_axis.set(1, 0, 0), -FALL_TUMBLE * u)).multiply(_q2.setFromAxisAngle(_axis2.set(0, 0, 1), FALL_ROLL * u));
  return out;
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
  if (plan.rackW) {
    // The pistol's rack pose (empty): instead of the reload pose, never on top of it.
    const rw = evalScalar(plan.rackW, t);
    const rp = w.tune.rack;
    for (let i = 0; i < 3; i++) {
      g[i] += rp.p[i] * rw;
      g[i + 3] += rp.r[i] * rw;
    }
  }
  if (plan.antic) {
    // Anticipation: the gun dips and turns in a touch before it comes up into the pose.
    const a = bump(ramp(t, plan.antic[0], plan.antic[1]), 0.45);
    g[1] -= 0.008 * a;
    g[3] -= 3 * a;
    g[5] += 3 * a;
  }
  if (plan.boltW) {
    // Cant over onto the bolt side for the firing hand (the pose of the manual cycle).
    const bw = evalScalar(plan.boltW, t);
    g[0] += -0.05 * bw;
    g[1] += 0.01 * bw;
    g[2] += -0.13 * bw;
    g[3] += 4 * bw;
    g[4] += 7 * bw;
    g[5] += 24 * bw;
  }
  // Accents: the jerk of the magazine leaving (`strip`), the thump of the fresh one, the bolt going home.
  const A = plan.A;
  const strip = bump(ramp(t, plan.strip[0], plan.strip[1]), 0.3);
  const seat = bump(ramp(t, A - 0.03, A + 0.16), 0.2) * plan.seatKick;
  g[1] += -0.007 * strip + 0.011 * seat;
  g[3] += -1.2 * strip + 2.2 * seat;
  g[5] += 2.5 * strip - 2 * seat;
  if (plan.tugTest) {
    // The hand tugs the seated magazine to check the latch; the gun comes down with it.
    const tug = bump(ramp(t, plan.tugTest[0], plan.tugTest[1]), 0.4);
    g[1] += -0.005 * tug;
    g[3] += -1.5 * tug;
  }
  if (plan.boltDone) {
    const home = bump(ramp(t, plan.boltDone - 0.02, plan.boltDone + 0.16), 0.2) * plan.homeKick;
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
  if (plan.cover) {
    // The feed cover: while it stands open the gun comes down and out a little, muzzle up, so the
    // raised cover leans away from the eye and the hand on it is not a whole arm across the view.
    const cv = evalScalar(plan.cover, t);
    ap.parts.cover = cv;
    g[1] += -0.06 * cv;
    g[2] += -0.05 * cv;
    g[3] += 5 * cv;
  }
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
  if (mag && w.rest.mag && plan.fall >= 0 && t >= plan.fall && t < plan.fallEnd) {
    // Let go: it falls free (the hands are elsewhere).
    magFall(w, gun, t - plan.fall, S.pitch, S.frame, magOut);
    if (S.reloadEmpty) ap.mag.rounds = false;
    w.placePart('mag', gun, magOut);
  } else if (mag && w.rest.mag) {
    if (w.magFall) w.magFall.latched = false;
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
  if (plan.thumb) {
    // The firing thumb presses the magazine release or the slide stop.
    const th = evalScalar(plan.thumb, t);
    const pose = ap.hands[0].pose;
    pose[P.T_MCP] += 25 * DEG * th;
    pose[P.T_IP] += 35 * DEG * th;
  }
}

/** Cross-fade identity of the reload in progress: distinct per phase and per empty / tactical variant. */
export function reloadKey(S) {
  if (S.reloadPhase === RELOAD.MAG) return S.reloadEmpty ? 21 : 20;
  return 30 + S.reloadPhase;
}
