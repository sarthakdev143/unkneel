// Upper body: spine, head, the weapon's frame and both arms.
//
// The weapon is placed first, in model space: its sight line passes through
// the eye and points exactly along the view pitch (CONTRACT 9.9: "pitch through
// the spine"; the spine takes half of it, the weapon all of it). Then both
// hands are solved onto it with two-bone IK: the right on the grip (`handR`
// meets the weapon origin), the left on the model's `gripL` anchor, slid back
// along the fore-end when the arm is too short. Finally the weapon's local
// transform under `handR` absorbs whatever the arm could not reach, so the
// muzzle direction is exact in every pose.
//
// The knife (weapon 3) has no sight line: knifeFrame() poses it from the chest
// (HOLD.knife), a swing of it (Gestures.strike*) takes that frame over, and the
// left hand stays off it ('free' support).
//
// update() is a chain of short steps that share their numbers through fields
// and the scratch arrays of pose.js: a float passed to (or returned from) a
// function the optimiser does not inline is boxed, and this runs for every
// soldier every frame.

import * as THREE from 'three';
import { B, LEN, ANCHORS } from './rig.js';
import { solveLimb, ANG, quatYXZ, BLEND, slerpBy, lerpBy, lerp, decay } from './pose.js';
import { holdOf, HOLD, knifeQuat } from './holdPoses.js';
import { HANG_WRIST, HANG_ROT } from './idle.js';
import { LEAN_HIP_SHIFT } from './locomotion.js';
import { MOVE } from '../../../../shared/constants.js';
import { leanAmount, leanRoll } from '../../../../shared/pose.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _u = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _pole = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _last = new THREE.Vector3();
const _side = new THREE.Vector3();
const IDENT = new THREE.Quaternion();
/**
 * How fast the elbow may swing about the shoulder-wrist line (m/s): the pole of the arm IK follows
 * the hand's rotation, and where it passes close to that line its plane turns fast (the Longbow's
 * empty reload, leaning left, threw the elbow 14.6 cm in one frame). 1.8 m/s is 3 cm a 60 fps frame;
 * slower swings are not touched. Only while a reload owns the arms (swingLimit): a throw or a melee
 * swings the arm round outside, and held to this the elbow would cross the head.
 */
const ELBOW_SWING = 1.8;
const ONE = new THREE.Vector3(1, 1, 1);

const anchorRow = (name) => ANCHORS.find((row) => row[0] === name);
const A_R_POS = new THREE.Vector3(...anchorRow('handR')[2]);
const A_L_POS = new THREE.Vector3(...anchorRow('handL')[2]);
const A_R = new THREE.Quaternion().setFromEuler(new THREE.Euler(...anchorRow('handR')[3]));
const A_L = new THREE.Quaternion().setFromEuler(new THREE.Euler(...anchorRow('handL')[3]));
const A_R_INV = A_R.clone().conjugate();
const A_L_INV = A_L.clone().conjugate();
/** Palm centre in the left hand bone's frame. */
const PALM_L = new THREE.Vector3(0.014, -0.072, 0.004);
/** Right eye in the head bone's frame. */
const EYE = new THREE.Vector3(0.032, 0.073, -0.088);
/** The head anchor (rig.js ANCHORS 'head') in the head bone's frame: what a lean must carry. */
const HEAD_ANCHOR = new THREE.Vector3(0, 0.085, -0.008);
/** The spine's share of a full lean's sideways reach (the hips do the rest, locomotion.js). */
const LEAN_SPINE_REACH = MOVE.LEAN_DIST - LEAN_HIP_SHIFT;
/** Left hand under a fore-end: fingers forward and across, heel of the hand low (weapon space). */
const Q_GUARD = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.32, Math.PI / 2 + 0.16, 'YXZ'));
/** Left hand wrapped round the firing hand of a pistol. */
const Q_WRAP = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.15, 0.12, 0.1, 'YXZ'));
const WRAP_POS = new THREE.Vector3(-0.03, -0.045, 0.004);
/** Left arm swinging free (pistol sprint): hand rotation in the chest frame. */
const Q_FREE = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0, -0.15));
/** Where the elbow is guessed to be along the hand's own axis. */
const ELBOW_GUESS = new THREE.Vector3(0, LEN.lowerArm, 0);
/** Reach of an arm with the elbow still slightly bent, plus what the clavicle adds. */
const MAX_REACH = (LEN.upperArm + LEN.lowerArm) * 0.985 + 0.03;
/** Reach of the support arm with a relaxed bend in the elbow. */
const EASY_REACH = (LEN.upperArm + LEN.lowerArm) * 0.965 + 0.03;
/** The knife hold's weapon-frame rotation in the knife frame. */
const Q_KNIFE = knifeQuat(HOLD.knife.forearm, HOLD.knife.thumb);
/** Share of the view pitch the knife frame adds to the chest's own (which already has half of it). */
const KNIFE_PITCH = 0.2;
/** The stage idle never points a muzzle lower than this above the soldier's feet (metres). */
const IDLE_MUZZLE_CLEAR = 0.2;

export class UpperBody {
  constructor() {
    this.G = new THREE.Vector3();
    this.Qw = new THREE.Quaternion();
    this.aimQ = new THREE.Quaternion();
    this.eye = new THREE.Vector3();
    this.chest = new THREE.Vector3();
    this.support = new THREE.Vector3();
    this.supportQ = new THREE.Quaternion();
    this.wristL = new THREE.Vector3();
    this.wristR = new THREE.Vector3();
    this.handQL = new THREE.Quaternion();
    this.handQR = new THREE.Quaternion();
    this.sprintW = 0;
    this.switchW = 0;
    // Shared by the steps of one update:
    this.aimW = 0;
    this.lowerW = 0;
    this.viewPitch = 0;
    this.cyc = 0;
    this.run = 0;
    /** @type {import('./holdPoses.js').HoldPose} */
    this.hold = holdOf(null);
    /** Frame handed to Gestures.hands(). */
    this.frame = { G: this.G, Qw: this.Qw, chest: this.chest, chestQ: null, aimQ: this.aimQ, weapon: null, anchorInvL: A_L_INV };
    this.weaponPos = new THREE.Vector3();
    this.weaponQuat = new THREE.Quaternion();
    /** The knife frame: the chest's rotation plus KNIFE_PITCH of the view pitch. */
    this.knifeQ = new THREE.Quaternion();
    /** Peek & fire: the lumbar roll that carries the head over (solved per frame) and the head's own roll. */
    this.leanSpine = 0;
    this.leanHead = 0;
    this.headAt = new THREE.Vector3();
    /** Each arm's elbow plane last frame (the IK pole across the reach, model space); `poleFresh` snaps both. */
    this.poleL = new THREE.Vector3(-1, 0, 0);
    this.poleR = new THREE.Vector3(1, 0, 0);
    this.poleFresh = true;
    /** The swing limit runs this frame: a reload owns the arms (and no throw, cook or melee does). */
    this.swingLimit = false;
    this.dt = 0.5;
    /** The stage idle (idle.js) of this frame and its weight. */
    this.idle = null;
    this.idleW = 0;
  }

  reset() {
    this.sprintW = 0;
    this.switchW = 0;
    this.poleFresh = true;
  }

  /**
   * @param {number} dt
   * @param {any} S animator state
   * @param {import('./pose.js').Pose} pose pelvis and legs already solved
   * @param {import('./locomotion.js').Locomotion} loco
   * @param {import('./gestures.js').Gestures} g
   * @param {any} weapon weapon record of weaponRack.buildWeapon, or null
   */
  update(dt, S, pose, loco, g, weapon) {
    this.hold = holdOf(weapon?.def);
    this.dt = dt;
    this.idle = S.idle || null;
    this.idleW = this.idle && this.idle.def ? this.idle.w : 0;
    // Only a reload (or its hand easing back) has its elbow swing limited: a throw, a cook or a
    // melee swings the arm round outside, and the limit would hold the elbow across the head.
    this.swingLimit = (g.reloadW > 0.01 || g.releaseT >= 0) && !(g.throwT >= 0 || g.cook > 0.05 || g.meleeT >= 0);
    this.cyc = loco.phase * Math.PI * 2;
    this.run = loco.run;
    const sprintTarget = S.sprint > 0.5 && loco.run > 0.5 && !g.busy && S.air < 0.5 ? 1 : 0;
    this.sprintW = lerp(sprintTarget, this.sprintW, decay(sprintTarget ? 9 : 14, dt));
    this.switchW = lerp(S.switching ? 1 : 0, this.switchW, decay(12, dt));
    this.aimW = S.aim * (1 - this.sprintW);
    this.lowerW = Math.max(g.lowerW, this.switchW) * (1 - this.sprintW * 0.5);
    this.viewPitch = Math.max(-1.35, Math.min(1.35, S.pitch));

    // Peek & fire: the head rolls the first-person roll; the spine bends until the drawn head sits
    // on the leaned eye (leanOffset: the hips already carry LEAN_HIP_SHIFT of it).
    const lean = S.lean || 0;
    this.leanHead = leanRoll(lean);
    this.leanSpine = 0;
    this.spine(S, pose, loco, g);
    this.head(pose, g);
    if (lean !== 0) this.leanSpineSolve(S, pose, loco, g, leanAmount(lean));
    if (this.hold.knife) this.knifeFrame(pose, g);
    else {
      this.aimFrame(g, weapon);
      if (this.idleW > 0.001) this.idleFrame(pose, weapon);
    }
    this.otherFrames(pose, g);
    this.handTargets(pose, g, weapon);
    this.freeHands(pose, g);
    this.solveArm(pose, 1, this.wristR, this.handQR);
    this.solveArm(pose, -1, this.wristL, this.handQL);
    this.poleFresh = false;
    this.placeWeapon(pose, weapon);
  }

  /**
   * The lumbar roll of a lean (`a` = leanAmount): the head anchor must move LEAN_SPINE_REACH · a
   * sideways (model +X is the soldier's right) on top of what the hips moved it. A first guess
   * from the lever SPINE1 → head anchor, then one secant correction (the neck and the head's own
   * roll make it not quite a rigid arc). Most of the bend is in the lowest joint: the lowest pivot
   * drops the head least for the same reach.
   */
  leanSpineSolve(S, pose, loco, g, a) {
    const want = LEAN_SPINE_REACH * a;
    const x0 = this.headAnchorX(pose);
    // The upper body turns about the forward axis at SPINE1: the lever is in the X-Y plane.
    const sp = pose.mp[B.SPINE1];
    const lx = this.headAt.x - sp.x;
    const ly = this.headAt.y - sp.y;
    const lever = Math.sqrt(lx * lx + ly * ly) || 0.5;
    const s = want / lever;
    // A negative roll carries the top of the spine toward +X.
    let t = -Math.asin(s > 0.9 ? 0.9 : s < -0.9 ? -0.9 : s);
    this.leanSpine = t;
    this.spine(S, pose, loco, g);
    this.head(pose, g);
    const got = this.headAnchorX(pose) - x0;
    if (got * want > 1e-6) {
      t *= want / got;
      this.leanSpine = t < -1 ? -1 : t > 1 ? 1 : t;
      this.spine(S, pose, loco, g);
      this.head(pose, g);
    }
  }

  /** The head anchor's model-space x (its position is left in this.headAt). */
  headAnchorX(pose) {
    this.headAt.copy(HEAD_ANCHOR).applyQuaternion(pose.mq[B.HEAD]).add(pose.mp[B.HEAD]);
    return this.headAt.x;
  }

  /** Spine: half of the view pitch, the chest squared (or bladed) to the aim over whatever the hips do. */
  spine(S, pose, loco, g) {
    const sprintW = this.sprintW;
    const iw = this.idleW;
    const idle = this.idle;
    // On the stage the chest turns most of the way back to the front (the style keeps a share of the blade).
    const blade = this.hold.blade * (1 - sprintW) * (1 - this.lowerW * 0.5) * (1 - S.slide * 0.5) * (1 - iw * (1 - (iw > 0 ? idle.def.blade : 1)));
    // The stage idle breathes on its own seed; the plain breath is on the clock alone (every soldier in step).
    const breath = Math.sin(S.time * 1.7) * 0.012 * (1 - this.run * 0.5) * (1 - iw) + (iw > 0 ? idle.breath * 0.016 * iw : 0);
    // Sprinting drives the shoulders against the hips; otherwise the chest stays square to the aim.
    const counter = lerp(0.95, 0.35, sprintW);
    const yaw = -(loco.hipYaw + loco.twist * counter) + blade + g.torsoYaw - loco.twist * sprintW * 0.6;
    const pitch =
      this.viewPitch * 0.5 * (1 - sprintW * 0.6) -
      breath +
      g.kick * 0.012 +
      g.flinchP * 0.5 +
      g.torsoPitch -
      S.crouch * (1 - S.slide) * lerp(0.14, 0.06, loco.kneel) -
      // Weight forward behind the weapon when standing (less of it standing easy on the stage).
      0.07 * (1 - S.crouch) * (1 - sprintW) * (1 - S.slide) * (1 - 0.6 * iw);
    // The idle's hips roll over the standing leg; the spine takes most of it back, the shoulders stay level.
    const roll = -loco.roll * 0.8 + g.flinchR * 0.5 + 0.2 * S.slide - loco.idleRoll * 0.85;
    // Shares: 0.3 in the lumbar joint, 0.35 in each of the two above it.
    ANG[0] = pitch * 0.3;
    ANG[1] = yaw * 0.3;
    ANG[2] = roll * 0.3;
    quatYXZ(pose.lq[B.SPINE1]);
    if (this.leanSpine !== 0) {
      // A lean turns the whole upper body about the soldier's forward axis (model Z) at the lumbar
      // joint, so its forward stoop is kept and the head only moves sideways and down.
      ANG[0] = 0;
      ANG[1] = 0;
      ANG[2] = this.leanSpine;
      quatYXZ(_q2);
      const hips = pose.mq[B.PELVIS];
      _q.copy(hips).conjugate().multiply(_q2).multiply(hips);
      pose.lq[B.SPINE1].premultiply(_q);
    }
    ANG[0] = pitch * 0.35;
    ANG[1] = yaw * 0.35;
    ANG[2] = roll * 0.35;
    quatYXZ(pose.lq[B.SPINE2]);
    pose.lq[B.SPINE3].copy(pose.lq[B.SPINE2]);
    pose.fkRange(B.SPINE1, B.SPINE3);
    this.chest.copy(pose.mp[B.SPINE3]);
    this.frame.chestQ = pose.mq[B.SPINE3];
  }

  /** Head: looks along the view; rolls onto the stock when aiming a long gun. */
  head(pose, g) {
    const sprintW = this.sprintW;
    const iw = this.idleW;
    ANG[0] = this.viewPitch * lerp(0.92, 0.4, sprintW) + sprintW * 0.1 + g.flinchP * 0.4 + (iw > 0 ? this.idle.headPitch * iw : 0);
    // On the stage the head glances about (idle.js), from wherever the chest faces.
    ANG[1] = g.torsoYaw * 0.3 + (iw > 0 ? this.idle.headYaw * iw : 0);
    // A lean rolls the head by the first-person roll (leanRoll), as the local camera does.
    ANG[2] = this.hold.cheek * this.aimW + g.flinchR * 0.6 + this.leanHead;
    quatYXZ(_q);
    _q2.copy(pose.mq[B.SPINE3]).conjugate().multiply(_q);
    pose.lq[B.NECK].copy(IDENT);
    BLEND[0] = 0.45;
    slerpBy(pose.lq[B.NECK], _q2);
    pose.fk(B.NECK);
    pose.lq[B.HEAD].copy(pose.mq[B.NECK]).conjugate().multiply(_q);
    pose.fk(B.HEAD);
    this.eye.copy(EYE).applyQuaternion(pose.mq[B.HEAD]).add(pose.mp[B.HEAD]);
  }

  /** The weapon aimed: sight anchor on the eye line at a third-person eye relief, lowered when not aiming. */
  aimFrame(g, weapon) {
    const hold = this.hold;
    const run = this.run;
    const cyc = this.cyc;
    // A lean cants the weapon with the head; the roll is about the barrel, so it still points along the view.
    ANG[0] = this.viewPitch;
    ANG[1] = 0;
    ANG[2] = this.leanHead;
    quatYXZ(this.aimQ);
    const sight = weapon ? weapon.anchors.sight.position : null;
    const ready = 1 - this.aimW;
    // Recoil shoves the weapon back and lifts the muzzle; the stride makes it bob.
    _v.x = hold.eye[0] - (sight ? sight.x : 0) + hold.ready[0] * ready + Math.sin(cyc) * 0.006 * run;
    _v.y = hold.eye[1] - (sight ? sight.y : 0.1) + hold.ready[1] * ready + g.kick * 0.004 + Math.sin(cyc * 2 + 0.8) * 0.006 * run;
    _v.z = hold.eye[2] - (sight ? sight.z : 0.05) - hold.relief + hold.ready[2] * ready + g.kick * 0.022;
    this.G.copy(_v).applyQuaternion(this.aimQ).add(this.eye);
    ANG[0] = g.kick * 0.03;
    ANG[1] = Math.sin(cyc) * 0.012 * run;
    ANG[2] = hold.readyRoll * ready;
    quatYXZ(_q);
    this.Qw.copy(this.aimQ).multiply(_q);
  }

  /**
   * The knife (HOLD.knife): the grip out in front of the chest, the blade up and forward, in the
   * knife frame (the chest plus a share of the view pitch, so the knife rises and drops with the
   * look); a swing of it (Gestures.strikePos / strikeQ, same frame) takes the frame over.
   */
  knifeFrame(pose, g) {
    const hold = this.hold;
    const run = this.run;
    const cyc = this.cyc;
    // The gestures that work in the view's frame (the grenade throw) still need it.
    ANG[0] = this.viewPitch;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(this.aimQ);
    ANG[0] = this.viewPitch * KNIFE_PITCH;
    quatYXZ(this.knifeQ).premultiply(pose.mq[B.SPINE3]);
    // The fist bobs with the stride.
    _v.x = hold.grip[0] + Math.sin(cyc) * 0.008 * run;
    _v.y = hold.grip[1] + Math.sin(cyc * 2 + 0.8) * 0.01 * run;
    _v.z = hold.grip[2];
    this.G.copy(_v).applyQuaternion(this.knifeQ).add(this.chest);
    this.Qw.copy(this.knifeQ).multiply(Q_KNIFE);
    if (g.strikeW > 0.001) {
      _v.copy(g.strikePos).applyQuaternion(this.knifeQ).add(this.chest);
      _q.copy(this.knifeQ).multiply(g.strikeQ);
      BLEND[0] = g.strikeW;
      lerpBy(this.G, _v);
      slerpBy(this.Qw, _q);
    }
  }

  /**
   * The stage idle's hold (idle.js IDLE_STYLES): the grip and the gun's rotation in the chest
   * frame, so the gun rides the chest as it breathes and shifts; blended in by the idle's weight.
   */
  idleFrame(pose, weapon) {
    const def = this.idle.def;
    const chestQ = pose.mq[B.SPINE3];
    _v.set(def.grip[0], def.grip[1], def.grip[2]).applyQuaternion(chestQ).add(this.chest);
    // A long barrel pointed down from a low grip would reach the ground: the muzzle stays a hand
    // above it (the Longbow held at the side), whatever the style asks.
    let pitch = def.rot[0];
    const reach = weapon ? -weapon.anchors.muzzle.position.z : 0;
    if (reach > 0.05) {
      const k = (_v.y - IDLE_MUZZLE_CLEAR) / reach;
      const lowest = -Math.asin(k > 1 ? 1 : k < 0 ? 0 : k);
      if (pitch < lowest) pitch = lowest;
    }
    ANG[0] = pitch;
    ANG[1] = def.rot[1];
    ANG[2] = def.rot[2];
    quatYXZ(_q);
    _q.premultiply(chestQ);
    BLEND[0] = this.idleW;
    lerpBy(this.G, _v);
    slerpBy(this.Qw, _q);
  }

  /** Blend toward the reload posture, the lowered weapon and the sprint carry. */
  otherFrames(pose, g) {
    const hold = this.hold;
    const G = this.G;
    const Qw = this.Qw;
    const chestQ = pose.mq[B.SPINE3];
    if (g.reloadW > 0.001) {
      // Weapon drawn in, muzzle up, rolled so the left hand finds the magazine well.
      const pistol = hold.support === 'wrap';
      if (pistol) _v.set(-0.02, -0.1, 0.16);
      else _v.set(0, -0.1, 0.05);
      _v.applyQuaternion(this.aimQ).add(G);
      // (A revolver's reload adds its muzzle-up and the closing flick: Gestures reloadPitch / reloadRoll.)
      ANG[0] = this.viewPitch * 0.5 + (pistol ? 0.5 : 0.3) + g.reloadPitch;
      ANG[1] = pistol ? 0.25 : 0.12;
      ANG[2] = (pistol ? 0.5 : 0.42) + g.reloadRoll;
      quatYXZ(_q);
      BLEND[0] = g.reloadW;
      lerpBy(G, _v);
      slerpBy(Qw, _q);
    }
    if (this.lowerW > 0.001) {
      // Switching, or the left hand is busy with a knife or grenade.
      const deep = this.switchW;
      _v.x = lerp(0.2, 0.17, deep);
      _v.y = lerp(-0.2, -0.34, deep);
      _v.z = lerp(-0.2, -0.12, deep);
      _v.applyQuaternion(chestQ).add(this.chest);
      ANG[0] = lerp(-0.45, -1.05, deep);
      ANG[1] = lerp(0.25, 0.3, deep);
      ANG[2] = 0.1;
      quatYXZ(_q);
      _q.premultiply(chestQ);
      BLEND[0] = this.lowerW;
      lerpBy(G, _v);
      slerpBy(Qw, _q);
    }
    if (this.sprintW > 0.001) {
      // Across the chest, pumping with the stride.
      const swing = Math.sin(this.cyc + 0.6);
      const one = hold.oneHandSprint;
      _v.x = hold.carry[0] + (one ? 0 : swing * 0.03);
      _v.y = hold.carry[1] + Math.abs(swing) * 0.015;
      _v.z = hold.carry[2] + (one ? swing * 0.14 : 0);
      _v.applyQuaternion(chestQ).add(this.chest);
      ANG[0] = hold.carryRot[0] + (one ? swing * 0.35 : 0);
      ANG[1] = hold.carryRot[1] + swing * 0.07;
      ANG[2] = hold.carryRot[2];
      quatYXZ(_q);
      _q.premultiply(chestQ);
      BLEND[0] = this.sprintW;
      lerpBy(G, _v);
      slerpBy(Qw, _q);
    }
  }

  /** Where the wrists go: the right on the grip, the left on the fore-end (or wrapped round a pistol). */
  handTargets(pose, g, weapon) {
    const G = this.G;
    const Qw = this.Qw;
    // Right hand: `handR` on the weapon origin. If that is beyond the arm (a pistol
    // held high at full stretch), the weapon comes in toward the shoulder.
    this.handQR.copy(Qw).multiply(A_R_INV);
    this.wristR.copy(A_R_POS).applyQuaternion(this.handQR).negate().add(G);
    pose.lq[B.CLAV_R].identity();
    pose.fk(B.CLAV_R);
    pose.place(B.UPARM_R);
    _u.subVectors(pose.mp[B.UPARM_R], this.wristR);
    const reach = Math.sqrt(_u.x * _u.x + _u.y * _u.y + _u.z * _u.z);
    if (reach > MAX_REACH) {
      const k = (reach - MAX_REACH) / reach;
      G.x += _u.x * k;
      G.y += _u.y * k;
      G.z += _u.z * k;
      this.wristR.x += _u.x * k;
      this.wristR.y += _u.y * k;
      this.wristR.z += _u.z * k;
    }
    const hold = this.hold;
    if (hold.support === 'wrap') {
      this.supportQ.copy(Qw).multiply(Q_WRAP);
      this.support.copy(WRAP_POS).applyQuaternion(Qw).add(G);
    } else if (hold.support === 'free') {
      // One-handed (the knife): the left hand waits at the belt, in front of the hip, off the weapon.
      const chestQ = pose.mq[B.SPINE3];
      ANG[0] = hold.guardRot[0];
      ANG[1] = hold.guardRot[1];
      ANG[2] = hold.guardRot[2];
      quatYXZ(_q);
      this.supportQ.copy(chestQ).multiply(_q);
      _v.x = hold.guard[0];
      _v.y = hold.guard[1] + Math.abs(Math.sin(this.cyc)) * 0.012 * this.run;
      _v.z = hold.guard[2];
      this.support.copy(_v).applyQuaternion(chestQ).add(this.chest);
    } else {
      this.supportQ.copy(Qw).multiply(Q_GUARD);
      if (weapon) _v.copy(weapon.anchors.gripL.position);
      else _v.set(0, 0.02, -0.3);
      _v.z += g.partTravel;
      _v.y -= 0.004;
      this.support.copy(_v).applyQuaternion(Qw).add(G);
      // Too far for a comfortably bent arm (long fore-end, squared shoulders): the hand slides
      // back along the fore-end, a little on a pump (it has to stay on it), never onto the magazine well.
      pose.lq[B.CLAV_L].identity();
      pose.fk(B.CLAV_L);
      pose.place(B.UPARM_L);
      const shoulder = pose.mp[B.UPARM_L];
      let room = weapon && weapon.def.action === 'pump' ? 0.04 : 0.11;
      for (let i = 0; i < 2; i++) {
        this.wristL.copy(PALM_L).applyQuaternion(this.supportQ).negate().add(this.support);
        const dx = this.wristL.x - shoulder.x;
        const dy = this.wristL.y - shoulder.y;
        const dz = this.wristL.z - shoulder.z;
        const over = Math.sqrt(dx * dx + dy * dy + dz * dz) - EASY_REACH;
        if (over <= 0) break;
        const back = Math.min(room, -0.17 - _v.z, over * 1.3);
        if (back <= 0) break;
        _v.z += back;
        room -= back;
        this.support.copy(_v).applyQuaternion(Qw).add(G);
      }
    }
    this.frame.weapon = weapon;
    g.hands(this.frame);
    this.handQL.copy(this.supportQ);
    this.wristL.copy(PALM_L).applyQuaternion(this.handQL).negate().add(this.support);
  }

  /** Hands that have left the weapon: a gesture's own target, the free arm of a pistol sprint, the bolt hand. */
  freeHands(pose, g) {
    if (this.idleW > 0.001 && this.idle.def.support === 'hang' && !this.hold.knife) {
      // The stage idle's free arm: hanging at the left side, the hand relaxed.
      const chestQ = pose.mq[B.SPINE3];
      _v.set(HANG_WRIST[0], HANG_WRIST[1] + this.idle.breath * 0.003, HANG_WRIST[2]).applyQuaternion(chestQ).add(this.chest);
      ANG[0] = HANG_ROT[0];
      ANG[1] = HANG_ROT[1];
      ANG[2] = HANG_ROT[2];
      quatYXZ(_q);
      _q.premultiply(chestQ);
      BLEND[0] = this.idleW * (1 - g.leftW);
      lerpBy(this.wristL, _v);
      slerpBy(this.handQL, _q);
    }
    if (g.leftW > 0.001) {
      // A gesture owns the hand: its own point of the hand goes to its own target.
      _v.copy(g.leftAnchor ? A_L_POS : PALM_L).applyQuaternion(g.leftQuat).negate().add(g.leftPos);
      BLEND[0] = g.leftW;
      lerpBy(this.wristL, _v);
      slerpBy(this.handQL, g.leftQuat);
    }
    if (this.sprintW > 0.001 && this.hold.oneHandSprint) {
      // Free arm swinging against the legs.
      const swing = Math.sin(this.cyc + 0.6);
      _v.x = -0.26;
      _v.y = -0.3 + Math.abs(swing) * 0.03;
      _v.z = -0.1 - swing * 0.2;
      _v.applyQuaternion(pose.mq[B.SPINE3]).add(this.chest);
      _q.copy(pose.mq[B.SPINE3]).multiply(Q_FREE);
      BLEND[0] = this.sprintW * (1 - g.leftW);
      lerpBy(this.wristL, _v);
      slerpBy(this.handQL, _q);
    }
    if (g.rightW > 0.001) {
      // Working the bolt: the hand leaves the grip, the weapon stays where it is.
      _v.copy(A_R_POS).applyQuaternion(this.handQR).negate().add(g.rightPos);
      BLEND[0] = g.rightW;
      lerpBy(this.wristR, _v);
    }
  }

  /** Clavicle, two-bone IK and forearm twist of one arm; `handQ` is the hand's model-space rotation. */
  solveArm(pose, side, wrist, handQ) {
    const right = side > 0;
    const clav = right ? B.CLAV_R : B.CLAV_L;
    const upper = right ? B.UPARM_R : B.UPARM_L;
    const elbow = right ? B.ELBOW_R : B.ELBOW_L;
    const lower = right ? B.LOARM_R : B.LOARM_L;
    const hand = right ? B.HAND_R : B.HAND_L;
    // Clavicle: protract and lift toward the reach (chest frame).
    pose.lq[clav].identity();
    pose.fk(clav);
    pose.place(upper);
    _u.subVectors(wrist, pose.mp[upper]).applyQuaternion(_q.copy(pose.mq[B.SPINE3]).conjugate());
    const fwd = Math.max(0, Math.min(1, (-_u.z - 0.12) / 0.4));
    const up = Math.max(-0.2, Math.min(1, (_u.y + 0.02) / 0.35));
    ANG[0] = 0;
    ANG[1] = side * fwd * 0.3;
    // (The stage idle's breath lifts both shoulders a little.)
    ANG[2] = side * up * 0.2 + (this.idleW > 0 ? side * this.idle.breath * 0.02 * this.idleW : 0);
    quatYXZ(pose.lq[clav]);
    pose.fk(clav);
    pose.place(upper);

    // Elbow: down and out; it follows the forearm line of the hand so the wrist is not broken.
    _pole.copy(ELBOW_GUESS).applyQuaternion(handQ).add(wrist).sub(pose.mp[upper]);
    _w.x = side * lerp(0.5, 0.75, this.sprintW);
    _w.y = -1;
    _w.z = 0.35;
    _w.applyQuaternion(pose.mq[B.SPINE2]);
    const len = Math.sqrt(_pole.x * _pole.x + _pole.y * _pole.y + _pole.z * _pole.z) || 1;
    _pole.x = (_pole.x / len) * 0.55 + _w.x;
    _pole.y = (_pole.y / len) * 0.55 + _w.y;
    _pole.z = (_pole.z / len) * 0.55 + _w.z;
    this.limitSwing(pose.mp[upper], wrist, right ? this.poleR : this.poleL);
    solveLimb(pose, upper, elbow, lower, hand, wrist, _pole, true);
    // Half of the hand's twist about the forearm goes into the forearm itself.
    pose.mq[hand].copy(handQ);
    _q.copy(pose.mq[lower]).conjugate().multiply(handQ);
    const tw = Math.atan2(_q.y, _q.w) * 2;
    ANG[0] = 0;
    ANG[1] = (tw > Math.PI ? tw - Math.PI * 2 : tw < -Math.PI ? tw + Math.PI * 2 : tw) * 0.5;
    ANG[2] = 0;
    pose.mq[lower].multiply(quatYXZ(_q));
    pose.toLocal(upper);
    pose.toLocal(elbow);
    pose.toLocal(lower);
    pose.toLocal(hand);
  }

  /**
   * The elbow's plane (the pole `_pole` taken across the shoulder-wrist line) turns toward where
   * it wants to be no faster than ELBOW_SWING carries the elbow; `last` is that arm's plane of the
   * last frame and becomes this frame's. `_pole` leaves as the unit pole solveLimb is given.
   */
  limitSwing(shoulder, wrist, last) {
    const ax = wrist.x - shoulder.x;
    const ay = wrist.y - shoulder.y;
    const az = wrist.z - shoulder.z;
    const d = Math.sqrt(ax * ax + ay * ay + az * az);
    if (d < 1e-5) return;
    _axis.set(ax / d, ay / d, az / d);
    _pole.addScaledVector(_axis, -_axis.dot(_pole));
    const pl = _pole.length();
    // (Along the reach line the pole means nothing: solveLimb picks its own.)
    if (pl < 1e-6) return;
    _pole.multiplyScalar(1 / pl);
    if (!this.poleFresh && this.swingLimit) {
      _last.copy(last).addScaledVector(_axis, -_axis.dot(last));
      const ll = _last.length();
      if (ll > 1e-6) {
        _last.multiplyScalar(1 / ll);
        const c = _last.dot(_pole);
        const turn = Math.acos(c > 1 ? 1 : c < -1 ? -1 : c);
        // The elbow sits `bend` off the reach line (solveLimb's triangle): a turn of the plane moves it bend × turn.
        const u = LEN.upperArm;
        const l = LEN.lowerArm;
        const dc = d > (u + l) * 0.998 ? (u + l) * 0.998 : d < u - l + 0.02 ? u - l + 0.02 : d;
        const along = (u * u - l * l + dc * dc) / (2 * dc);
        const bend = Math.sqrt(Math.max(0, u * u - along * along));
        const most = (ELBOW_SWING * this.dt) / (bend > 0.02 ? bend : 0.02);
        if (turn > most) {
          // Rotate last frame's plane toward this one's about the reach line, by `most`.
          _side.crossVectors(_axis, _last);
          const toward = _side.dot(_pole) < 0 ? -Math.sin(most) : Math.sin(most);
          _pole.copy(_last).multiplyScalar(Math.cos(most)).addScaledVector(_side, toward);
        }
      }
    }
    last.copy(_pole);
  }

  /** The weapon's local transform under `handR` makes up the difference between the hand and (G, Qw). */
  placeWeapon(pose, weapon) {
    _q.copy(pose.mq[B.HAND_R]).multiply(A_R);
    _v.copy(A_R_POS).applyQuaternion(pose.mq[B.HAND_R]).add(pose.mp[B.HAND_R]);
    _q2.copy(_q).conjugate();
    this.weaponPos.copy(this.G).sub(_v).applyQuaternion(_q2);
    this.weaponQuat.copy(_q2).multiply(this.Qw);
    if (weapon) weapon.object.matrix.compose(this.weaponPos, this.weaponQuat, ONE);
  }
}
