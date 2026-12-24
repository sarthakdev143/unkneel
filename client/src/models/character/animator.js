// SoldierAnimator (CONTRACT 9.9): fully procedural, allocation-free per frame.
//
//   setPose(view)  copy the interpolated view (position, angles, velocity, flags, weapon)
//   update(dt)     smooth the inputs, run locomotion -> upper body -> gestures (or the
//                  death fall), write the bone matrices and the culling sphere
//   fire / reload / melee / throwEquip / flinch / die / setWeapon / reset
//
// Layers, bottom to top: pelvis and legs (locomotion.js), spine / head / weapon
// frame / arm IK (upperBody.js), one-shot actions (gestures.js), death (death.js).
//
// What is held is the view's weaponId: a gun, or 'knife' (weapon 3, held in the
// right hand on its own one-handed hold). A swing starts from whichever comes
// first of the flags (PFLAG.MELEE, PFLAG.STAB) and the strike event (melee(kind)),
// and the other one pairs with it (gestures.js).

import * as THREE from 'three';
import { PFLAG, MELEE_KIND } from '../../../../shared/constants.js';
import { MELEE } from '../../../../shared/weapons.js';
import { createRayHit } from '../../../../shared/sim/world.js';
import { B } from './rig.js';
import { Pose, smooth, ANG, quatYXZ } from './pose.js';
import { Locomotion } from './locomotion.js';
import { UpperBody } from './upperBody.js';
import { Gestures } from './gestures.js';
import { Death } from './death.js';
import { holdOf } from './holdPoses.js';
import { createHeldWeapon } from './heldWeapon.js';
import { createInputSmoothing } from './inputSmoothing.js';

const TAU = Math.PI * 2;
/**
 * Seconds a death takes to leave the living pose: every bone's local rotation goes along the slerp
 * from the pose at die() to the fall's own, smooth(t / DEATH_BLEND) of the way, the pelvis along
 * the line (updateDead), so nothing pops on the first dead frame.
 */
export const DEATH_BLEND = 0.24;
/** The `head` anchor in the head bone's frame (rig.js ANCHORS): the point the hit test is held to. */
const HEAD_ANCHOR_Y = 0.085;
const HEAD_ANCHOR_Z = -0.008;
const _head = new THREE.Vector3();
/** The reload split's hold lives with the held weapon (heldWeapon.js); re-exported here (CONTRACT 9.9). */
export { RELOAD_SPLIT_HOLD } from './heldWeapon.js';
const GRAVITY = 14;
/** What the flags say of a swing: none, a cut (the quick melee, or the knife's slash), a stab. */
const SWING_NONE = 0;
const SWING_CUT = 1;
const SWING_STAB = 2;
const swingOf = (flags) => (flags & PFLAG.MELEE ? (flags & PFLAG.STAB ? SWING_STAB : SWING_CUT) : SWING_NONE);
const _q = new THREE.Quaternion();
const _root = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _e = new THREE.Euler();
const ONE = new THREE.Vector3(1, 1, 1);

/** @param {ReturnType<import('./soldier.js').createSoldier>} soldier */
export function createAnimator(soldier) {
  const { object, bones, anchors, mesh, env } = soldier;
  object.rotation.order = 'YXZ';
  const pose = new Pose();
  const from = new Pose();
  const loco = new Locomotion();
  const upper = new UpperBody();
  const g = new Gestures();
  const death = new Death();

  /** Smoothed inputs shared by the layers. */
  const S = {
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND,
    // Peek & fire: the view's lean (already interpolated), -1 left .. 1 right.
    lean: 0,
    time: 0, mvx: 0, mvz: 0, speed: 0, dyaw: 0, crouch: 0, crouchIn: 0, crouchTo: 0, flagsAge: /** @type {number|undefined} */ (undefined), flagsNext: 0, posed: false, poseAhead: 0, poseRight: 0, poseUp: 0, sprint: 0, slide: 0, slideIn: 0, sliding: false, air: 0, airborne: false, aim: 0, switching: false,
    /** Teammate revive (6.4): 0..1, on the knees (PFLAG.DOWNED), smoothed. */
    down: 0,
    /** Channelling a downed teammate (6.4): the view's `reviving`, smoothed (the pose the gestures take). */
    reviving: 0,
    revivingTo: 0,
    /** This update's time was cut to 0.1 s (a hitch): locomotion.rootStep. */
    capped: false,
    // Timers and memories live here, not in closure variables: a float in a closure slot is
    // re-boxed on every write, a float in an object field is updated in place.
    prevYaw: 0.5, fireClock: 99.5, airTime: 0.5, fallSpeed: 0.5,
    /** The swing the last view's flags showed (SWING_*): a change to a swing starts one. */
    swing: SWING_NONE,
  };
  S.prevYaw = 0;
  S.airTime = 0;
  S.fallSpeed = 0;
  const gestureFlags = { reloading: false, equip: false, melee: false, reviving: false };
  const groundHit = createRayHit();
  // Feet find the real ground (stairs, ramps, kerbs) through the collision world, one ray per footfall.
  loco.probe = (out) => {
    const world = env.ctx?.world;
    if (!world) return;
    const c = Math.cos(S.yaw);
    const s = Math.sin(S.yaw);
    const mx = out.probeX;
    const mz = out.probeZ;
    try {
      if (!world.groundAt(S.x + mx * c + mz * s, S.y + 0.55, S.z - mx * s + mz * c, 1.15, groundHit)) return;
    } catch {
      return;
    }
    const d = groundHit.y - S.y;
    // A drop beyond a step is an edge, not a stair: keep the foot level with the body.
    if (d > -0.5 && d < 0.5) out.ground = d;
  };

  // Death state that lives outside the pose.
  const D = { yaw: 0.5, groundY: 0.5, hasGround: false, tiltX: 0.5, tiltZ: 0.5, fallVel: 0.5 };
  const drop = { active: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), rest: new THREE.Quaternion(), from: new THREE.Quaternion(), t: 0, landed: false };

  /** What the hands hold (heldWeapon.js): the built gun, its moving parts and the attachments; the animator drives it and reads the gun back. */
  const heldWeapon = createHeldWeapon({ anchors, env, g, drop });
  const { setWeapon, setCamo, applyParts, updateSplit, applyAttachments, restoreParts, clearSplit } = heldWeapon;

  /** The smoothed view inputs (inputSmoothing.js): the animator reads fresh back for the spawn snap. */
  const inputSmoothing = createInputSmoothing({ S, loco, gestureFlags });
  const { smoothInputs } = inputSmoothing;

  /**
   * Root orientation from the angles in ANG (order 'YXZ', the order of object.rotation). The
   * quaternion and the euler are written together, component by component: letting three.js
   * derive one from the other goes through its matrix-to-euler code, which boxes floats, once
   * per soldier per frame.
   */
  function orientRoot() {
    quatYXZ(_root);
    const q = object.quaternion;
    q._x = _root._x;
    q._y = _root._y;
    q._z = _root._z;
    q._w = _root._w;
    const r = object.rotation;
    r._x = ANG[0];
    r._y = ANG[1];
    r._z = ANG[2];
  }

  /**
   * hitbox-sync: where the drawn head (the `head` anchor) sits on the pelvis this frame; next frame locomotion
   * puts it on the server's head sphere from there (locomotion.js HEAD_TOL).
   */
  function headToHitbox() {
    _head.set(0, HEAD_ANCHOR_Y, HEAD_ANCHOR_Z).applyQuaternion(pose.mq[B.HEAD]).add(pose.mp[B.HEAD]);
    loco.headRelY = _head.y - pose.mp[B.PELVIS].y;
    loco.headRelZ = _head.z - pose.mp[B.PELVIS].z;
    loco.headRelX = _head.x - pose.mp[B.PELVIS].x;
  }

  function updateAlive(dt) {
    smoothInputs(dt);
    if (inputSmoothing.fresh) {
      loco.reset(S.crouch > 0.5 && S.speed < 0.3 && S.air < 0.5 && S.slide < 0.5);
      upper.reset();
    }
    g.advance(dt, gestureFlags);
    loco.update(dt, S, pose);
    upper.update(dt, S, pose, loco, g, heldWeapon.weapon);
    headToHitbox();
    applyParts();
    updateSplit(dt);
    applyAttachments();
    inputSmoothing.fresh = false;
  }

  function updateDrop(dt) {
    if (!drop.active || !heldWeapon.weapon) return;
    if (!drop.landed) {
      drop.t += dt;
      drop.vel.y -= GRAVITY * dt;
      drop.pos.addScaledVector(drop.vel, dt);
      const k = Math.min(1, drop.t / 0.45);
      drop.quat.copy(drop.from).slerp(drop.rest, smooth(k));
      if (drop.pos.y <= 0.035) {
        drop.pos.y = 0.035;
        drop.landed = true;
        drop.quat.copy(drop.rest);
      }
    }
    heldWeapon.weapon.object.matrix.compose(drop.pos, drop.quat, ONE);
  }

  function updateDead(dt) {
    death.update(dt, pose);
    const blend = smooth(death.t / DEATH_BLEND);
    if (blend < 1) {
      for (let i = 0; i < bones.length; i++) pose.lq[i].copy(_q.copy(from.lq[i]).slerp(pose.lq[i], blend));
      pose.pelvis.lerpVectors(from.pelvis, pose.pelvis, blend);
    }
    // The body turns into its fall, comes down to the ground it died over, and lies along its slope.
    const turn = smooth(death.t / 0.35);
    const settle = smooth(death.t / death.duration);
    ANG[0] = D.tiltX * settle;
    ANG[1] = D.yaw + death.yawOffset * turn;
    ANG[2] = D.tiltZ * settle;
    orientRoot();
    if (D.hasGround && object.position.y > D.groundY) {
      D.fallVel += 20 * dt;
      object.position.y = Math.max(D.groundY, object.position.y - D.fallVel * dt);
    }
    updateDrop(dt);
    if (heldWeapon.knife) heldWeapon.knife.visible = false;
    if (heldWeapon.grenade) heldWeapon.grenade.visible = false;
  }

  /** Times healPose() had to step in (dev and tests: 0 in normal play). */
  let heals = 0;

  /** Every local rotation and the hips are finite numbers (x - x is 0 only for a finite x). */
  function poseFinite() {
    let sum = pose.pelvis.x + pose.pelvis.y + pose.pelvis.z;
    for (let i = 0; i < bones.length; i++) {
      const q = pose.lq[i];
      sum += q._x + q._y + q._z + q._w;
    }
    return sum - sum === 0;
  }

  /**
   * A non-finite number got into the pose (a NaN view, say) and would stay in every filter it feeds
   * until the respawn: the living state starts over from the view, as after a respawn, and whatever
   * is still not finite (the view itself is not) is put at rest for this frame.
   */
  function healPose() {
    heals++;
    if (!death.active) {
      inputSmoothing.fresh = true;
      g.reset();
      updateAlive(0);
    }
    for (let i = 0; i < bones.length; i++) {
      const q = pose.lq[i];
      const sum = q._x + q._y + q._z + q._w;
      if (sum - sum !== 0) q.identity();
    }
    const p = pose.pelvis;
    const sum = p.x + p.y + p.z;
    if (sum - sum !== 0) p.set(0, 1, 0);
  }

  const animator = {
    /** @param {any} view anything with RemotePlayerView's pose fields (velocity optional) */
    setPose(view) {
      S.x = view.x;
      S.y = view.y;
      S.z = view.z;
      S.yaw = view.yaw;
      S.pitch = view.pitch || 0;
      S.vx = view.vx || 0;
      S.vy = view.vy || 0;
      S.vz = view.vz || 0;
      S.lean = view.lean || 0;
      S.revivingTo = view.reviving ? 1 : 0;
      S.flagsAge = view.flagsAge;
      S.flagsNext = view.flagsNext === undefined ? S.flags : view.flagsNext;
      // hitbox-pose: the head's posture offset of a remote view (undefined elsewhere: none, and the walk keeps its own pose)
      S.posed = view.poseAhead !== undefined;
      S.poseAhead = view.poseAhead || 0;
      S.poseRight = view.poseRight || 0;
      S.poseUp = view.poseUp || 0;
      S.flags = view.flags === undefined ? PFLAG.ALIVE | PFLAG.ON_GROUND : view.flags;
      if (view.weaponId && view.weaponId !== heldWeapon.weaponId) setWeapon(view.weaponId);
      if (death.active) return;
      // A swing on the flags from its first tick: a stab, else the knife's slash or the quick
      // melee (the strike event then tells a V with the knife out from a slash).
      const swing = swingOf(S.flags);
      if (swing !== S.swing) {
        S.swing = swing;
        const held = heldWeapon.weaponId === MELEE.id;
        if (swing !== SWING_NONE) g.meleeSeen(swing === SWING_STAB ? MELEE_KIND.STAB : held ? MELEE_KIND.SLASH : MELEE_KIND.QUICK, held);
      }
      object.position.x = S.x;
      object.position.y = S.y;
      object.position.z = S.z;
      // Yaw only; written through the scratch so the angle is never boxed.
      ANG[0] = 0;
      ANG[1] = S.yaw;
      ANG[2] = 0;
      orientRoot();
    },
    update(dt) {
      // Out-of-range steps re-enter with a constant, so `dt` below is always the caller's own
      // (already boxed) number and is handed down the layers without being boxed again.
      if (dt > 0.1) {
        // A hitch: the locomotion holds the root to its velocity more tightly on this frame (rootStep).
        S.capped = true;
        animator.update(0.1);
        S.capped = false;
        return undefined;
      }
      if (!(dt >= 0)) return animator.update(0);
      S.time += dt;
      if (death.active) updateDead(dt);
      else updateAlive(dt);
      if (!poseFinite()) healPose();
      pose.apply(bones);
      // Culling sphere rides on the pelvis (the mesh sits at the soldier's origin).
      mesh.boundingSphere.center.copy(pose.pelvis);
      return undefined;
    },
    fire() {
      if (death.active) return;
      S.fireClock = 0;
      g.fire(heldWeapon.weapon?.def, holdOf(heldWeapon.weapon?.def));
    },
    reload(empty) {
      // (The knife has nothing to reload.)
      if (!death.active && heldWeapon.weapon && !heldWeapon.weapon.def.melee) g.reload(empty, heldWeapon.weapon.def);
    },
    /**
     * A swing's strike (EV.MELEE): `kind` is MELEE_KIND.* (anything else: the quick melee). It
     * pairs with the swing the flags already started, or starts one they did not show.
     * @param {number} [kind]
     */
    melee(kind) {
      if (death.active) return;
      g.meleeStruck(kind === MELEE_KIND.SLASH || kind === MELEE_KIND.STAB ? kind : MELEE_KIND.QUICK, heldWeapon.weaponId === MELEE.id);
    },
    throwEquip(kind) {
      if (!death.active) g.throwEquip(kind);
    },
    /** @param {number} dx @param {number} dz world direction the hit travelled @param {number} [strength] 1 a bullet's */
    flinch(dx, dz, strength = 1) {
      if (death.active) return;
      const len = Math.hypot(dx, dz);
      const c = Math.cos(S.yaw);
      const s = Math.sin(S.yaw);
      if (len > 1e-4) g.flinch((dx * c - dz * s) / len, (dx * s + dz * c) / len, strength);
      else g.flinch(0, 0, strength);
    },
    /**
     * @param {number} dx @param {number} dz world direction the body is thrown along
     * @param {boolean} headshot
     * @param {{blocked?: boolean, variant?: string, mirror?: boolean}} [opts] private: no room to fall / forced variant (previews)
     */
    die(dx, dz, headshot, opts) {
      if (death.active) return;
      const c = Math.cos(S.yaw);
      const s = Math.sin(S.yaw);
      let mx = dx * c - dz * s;
      let mz = dx * s + dz * c;
      const len = Math.hypot(mx, mz);
      if (len < 1e-4) {
        mx = 0;
        mz = 1;
      } else {
        mx /= len;
        mz /= len;
      }
      let variant = Math.abs(mz) >= Math.abs(mx) ? (mz > 0 ? 'back' : 'front') : 'side';
      let mirror = variant === 'side' ? mx < 0 : Math.random() < 0.5;
      if (opts?.blocked || (!opts?.variant && Math.random() < 0.16)) {
        variant = 'crumple';
        mirror = Math.random() < 0.5;
      }
      if (opts?.variant) {
        variant = opts.variant;
        if (opts.mirror !== undefined) mirror = opts.mirror;
      }
      from.copy(pose);
      death.start(variant, mirror, Math.random, pose, !!headshot);
      death.yawOffset =
        opts?.variant || variant === 'crumple' ? 0 : variant === 'back' ? Math.atan2(mx, mz) : variant === 'front' ? Math.atan2(-mx, -mz) : mirror ? Math.atan2(mz, -mx) : Math.atan2(-mz, mx);
      D.yaw = S.yaw;
      D.fallVel = 0;
      D.tiltX = 0;
      D.tiltZ = 0;
      restoreParts();
      g.reset();
      // The dropped gun is the whole model.
      clearSplit();
      if (heldWeapon.weapon) {
        // The weapon leaves the hand: it falls where it was and comes to rest on its side.
        drop.active = true;
        drop.landed = false;
        drop.t = 0;
        drop.pos.copy(upper.G);
        drop.from.copy(upper.Qw);
        drop.quat.copy(upper.Qw);
        drop.vel.set(mx * 0.9 + (Math.random() - 0.5) * 0.6, 0.6, mz * 0.9 + (Math.random() - 0.5) * 0.6);
        drop.rest.setFromEuler(_e.set(0, Math.random() * TAU, (Math.random() < 0.5 ? -1 : 1) * Math.PI * 0.5, 'YXZ'));
        object.add(heldWeapon.weapon.object);
      }
    },
    /**
     * Private (corpses): the ground under the body and its slope along the fall.
     * @param {number} y world height of the ground under the soldier
     * @param {number} slope rise per metre along the direction of the fall
     */
    setGround(y, slope) {
      D.groundY = y;
      D.hasGround = true;
      const tilt = Math.max(-0.5, Math.min(0.5, Math.atan(slope || 0)));
      D.tiltX = death.axis === 'z' ? -death.sign * tilt : 0;
      D.tiltZ = death.axis === 'x' ? death.sign * tilt : 0;
    },
    setWeapon,
    setCamo,
    /** Back to a living, neutral state (respawn, pooled reuse). The next update snaps to the view. */
    reset() {
      death.active = false;
      D.hasGround = false;
      inputSmoothing.fresh = true;
      S.fireClock = 99;
      S.airTime = 0;
      // A swing already showing on the last view is not started part way.
      S.swing = swingOf(S.flags);
      inputSmoothing.wasGround = true;
      g.reset();
      restoreParts();
      clearSplit();
      if (drop.active && heldWeapon.weapon) anchors.handR.add(heldWeapon.weapon.object);
      drop.active = false;
      updateAlive(0);
      pose.apply(bones);
    },
    dispose() {
      heldWeapon.dispose();
    },
    // ---- private surface for the characters module (not part of CONTRACT 9.9) ----
    getMuzzle: () => heldWeapon.weapon?.anchors.muzzle || anchors.handR,
    getWeaponObject: () => heldWeapon.weapon?.object || null,
    /** Detach the dropped weapon of a corpse (the manager caps how many lie around). */
    removeWeapon() {
      heldWeapon.removeWeapon();
    },
    get dead() {
      return death.active;
    },
    get deathDone() {
      return death.active && death.done;
    },
    /** How many frames the pose came out non-finite and was healed (healPose): 0 in normal play. */
    get heals() {
      return heals;
    },
    death,
    loco,
    pose,
    state: S,
    /** Head centre in the soldier's frame (name tags). */
    headModel(out) {
      return out.set(0, 0.085, -0.008).applyQuaternion(pose.mq[B.HEAD]).add(pose.mp[B.HEAD]);
    },
    /** Sink the dropped weapon into the ground while its corpse fades (shared materials cannot fade). */
    sinkWeapon(amount) {
      if (!drop.active || !heldWeapon.weapon) return;
      _v.copy(drop.pos);
      _v.y -= amount;
      heldWeapon.weapon.object.matrix.compose(_v, drop.quat, ONE);
    },
  };
  return animator;
}
