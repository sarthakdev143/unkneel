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
import { PFLAG, MELEE_KIND, MOVE, DT, SNAPSHOT_EVERY } from '../../../../shared/constants.js';
import { WEAPONS, MELEE } from '../../../../shared/weapons.js';
import { createRayHit } from '../../../../shared/sim/world.js';
import { B } from './rig.js';
import { Pose, smooth, ANG, quatYXZ } from './pose.js';
import { Locomotion } from './locomotion.js';
import { UpperBody } from './upperBody.js';
import { Gestures } from './gestures.js';
import { Death } from './death.js';
import { holdOf } from './holdPoses.js';

const TAU = Math.PI * 2;
const AIM_HOLD = 1.1; // seconds the weapon stays up after the last shot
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
/** hitbox-sync: ticks of crouchT the sim has done, on average, at the snapshot that first shows a new stance. */
const STANCE_LEAD = (1 + SNAPSHOT_EVERY) / 2;
/** hitbox-sync: seconds past a snapshot at which the sim, on average, has started toward the next one's stance. */
const STANCE_EARLY = ((SNAPSHOT_EVERY - 1) / 2) * DT;
/**
 * Seconds a soldier keeps its weapon's reload split (lod 1's magazine as a mesh of its own,
 * weaponRack.js) after a reload ends: a reload straight after does not swap the meshes back and
 * forth. The swap itself is invisible (the magazine is seated at both ends).
 */
export const RELOAD_SPLIT_HOLD = 0.5;
/** Rate (1/s) at which the velocity the legs read follows the view's (exponential smoothing). */
const VELOCITY_RATE = 40;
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
  let fresh = true;
  let wasGround = true;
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

  /** @type {any} weapon record of weaponRack.buildWeapon */
  let weapon = null;
  let weaponId = '';
  /** The equipped camo of whoever this soldier is (setCamo). */
  let camo = 'stock';
  let knife = null;
  let grenade = null;
  let loader = null;
  let grenadeKind = '';
  let partsDirty = false;
  /** The reload split is shown (RELOAD_SPLIT_HOLD); `splitHold` counts down after a reload. */
  let splitOn = false;
  let splitHold = 0;

  // Death state that lives outside the pose.
  const D = { yaw: 0.5, groundY: 0.5, hasGround: false, tiltX: 0.5, tiltZ: 0.5, fallVel: 0.5 };
  const drop = { active: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), rest: new THREE.Quaternion(), from: new THREE.Quaternion(), t: 0, landed: false };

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

  function freeze(node) {
    node.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  function restoreParts() {
    if (!weapon || !partsDirty) return;
    for (const name in weapon.rest) {
      const part = weapon.parts[name];
      part.position.copy(weapon.rest[name]);
      part.visible = true;
      part.updateMatrix();
    }
    partsDirty = false;
  }

  /**
   * What the hands hold: a gun, the knife ('knife'), or nothing (anything else, '' included:
   * never whatever was held before, which matters to a soldier reused from the pool).
   */
  function setWeapon(id) {
    const next = id === MELEE.id || WEAPONS[id] ? id : '';
    if (next === weaponId) return;
    weaponId = next;
    if (weapon) weapon.object.removeFromParent();
    weapon = next ? env.weapons.buildWeapon(next, camo) : null;
    partsDirty = false;
    // A new weapon is built whole.
    splitOn = false;
    splitHold = 0;
    drop.active = false;
    if (!weapon) return;
    weapon.rest = {};
    for (const name of ['mag', 'pump', 'bolt']) if (weapon.parts[name]) weapon.rest[name] = weapon.parts[name].position.clone();
    freeze(weapon.object);
    anchors.handR.add(weapon.object);
  }

  /** The owner's camo (read at its spawn): a gun in the hands is rebuilt in it. @param {string} next */
  function setCamo(next) {
    const c = next || 'stock';
    if (c === camo) return;
    camo = c;
    if (!weaponId) return;
    const held = weaponId;
    weaponId = '';
    setWeapon(held);
  }

  function attachment(kind) {
    const model = env.weapons.buildEquipment(kind);
    freeze(model);
    model.visible = false;
    anchors.handL.add(model);
    return model;
  }

  function applyParts() {
    if (!weapon) return;
    const mag = weapon.parts.mag;
    if (mag && weapon.rest.mag) {
      if (g.magW > 0 || partsDirty) {
        mag.position.copy(g.magPos).multiplyScalar(g.magW).add(weapon.rest.mag);
        mag.visible = !g.magHidden;
        mag.updateMatrix();
        partsDirty = true;
      }
    }
    const moving = g.cycleKind === 'pump' ? weapon.parts.pump : weapon.parts.bolt;
    const rest = g.cycleKind === 'pump' ? weapon.rest.pump : weapon.rest.bolt;
    if (moving && rest && (g.partTravel !== 0 || partsDirty)) {
      moving.position.copy(rest);
      moving.position.z += g.partTravel;
      moving.updateMatrix();
      partsDirty = true;
    }
    if (g.magW <= 0 && g.partTravel === 0 && g.reloadT < 0 && g.cycleT < 0 && partsDirty) restoreParts();
  }

  /** Show the weapon's reload split (lod 1: the magazine a mesh of its own, one draw call more) or the whole model. */
  function showSplit(on) {
    if (on === splitOn) return;
    splitOn = on;
    const split = weapon?.split;
    if (!split) return;
    for (let i = 0; i < split.whole.length; i++) split.whole[i].visible = !on;
    for (let i = 0; i < split.split.length; i++) split.split[i].visible = on;
  }

  /** While a reload runs and RELOAD_SPLIT_HOLD after it, the magazine can leave the gun. */
  function updateSplit(dt) {
    if (g.reloadT >= 0) splitHold = RELOAD_SPLIT_HOLD;
    else if (splitHold > 0) splitHold -= dt;
    showSplit(splitHold > 0);
  }

  function applyAttachments() {
    if (g.showKnife && !knife) knife = attachment('knife');
    if (knife) knife.visible = g.showKnife;
    if (g.showGrenade && (!grenade || grenadeKind !== g.equipKind)) {
      grenade?.removeFromParent();
      grenadeKind = g.equipKind;
      grenade = attachment(grenadeKind);
    }
    if (grenade) grenade.visible = g.showGrenade;
    // A revolver's speed loader, from the belt into the cylinder: made the first time it is needed.
    // A hand-sized prop for about 0.6 s: it casts no shadow, so it adds no shadow-pass draw calls.
    if (g.showLoader && !loader) {
      loader = attachment('speedloader_44');
      loader.traverse((o) => {
        o.castShadow = false;
      });
    }
    if (loader) loader.visible = g.showLoader;
  }

  function smoothInputs(dt) {
    const flags = S.flags;
    const c = Math.cos(S.yaw);
    const s = Math.sin(S.yaw);
    const tx = S.vx * c - S.vz * s;
    const tz = S.vx * s + S.vz * c;
    const onGround = (flags & PFLAG.ON_GROUND) !== 0;
    const sliding = (flags & PFLAG.SLIDING) !== 0;
    // A step or a kerb clears ON_GROUND for a frame or two; that is not a jump.
    S.airTime = onGround ? 0 : S.airTime + dt;
    S.sliding = sliding;
    // (A jump or a real drop is not a kerb: it shows in the vertical speed at once.)
    const airborne = !onGround && !sliding && (S.airTime > 0.07 || S.vy > 2.5 || S.vy < -3.5);
    S.airborne = airborne;
    if (!onGround) S.fallSpeed = Math.max(0, -S.vy);
    if (onGround && !wasGround && S.fallSpeed > 1.5) loco.land(S.fallSpeed);
    if (onGround) S.fallSpeed = 0;
    wasGround = onGround || !airborne;
    S.fireClock += dt;
    const downed = (flags & PFLAG.DOWNED) !== 0;
    // On the knees the sidearm is always up: there is nothing else left to do.
    const aiming = (flags & (PFLAG.ADS | PFLAG.FIRING)) !== 0 || S.fireClock < AIM_HOLD || downed;
    if (fresh) {
      S.down = downed ? 1 : 0;
      S.reviving = S.revivingTo;
      S.mvx = tx;
      S.mvz = tz;
      S.crouch = flags & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      S.crouchIn = S.crouch;
      S.crouchTo = S.crouch;
      S.sprint = flags & PFLAG.SPRINTING ? 1 : 0;
      S.slide = sliding ? 1 : 0;
      S.slideIn = S.slide;
      S.air = airborne ? 1 : 0;
      S.aim = aiming ? 1 : 0;
      S.dyaw = 0;
    } else {
      // Exponential smoothing written out (no helper calls: nothing here may box a float).
      const fast = Math.exp(-16 * dt);
      const mid = Math.exp(-13 * dt);
      const vel = Math.exp(-VELOCITY_RATE * dt);
      S.mvx = tx + (S.mvx - tx) * vel;
      S.mvz = tz + (S.mvz - tz) * vel;
      // hitbox-sync: the stance follows the sim's crouchT exactly (movement.js blendCrouch: 1 / CROUCH_TIME
      // per second toward the flag), so the drawn body goes down and up with the server's hit zones.
      const stage = Math.exp(-24 * dt);
      // The sim's crouchT starts moving on the tick the stance changes, somewhere in the SNAPSHOT_EVERY ticks before
      // the snapshot that first shows it. Drawn from the older snapshot of the pair, the stance would start 1 to 2
      // ticks late; so once the drawn moment is STANCE_EARLY past the older snapshot and the next one shows another
      // stance, the ramp starts toward it from where the sim is on average (flagsAge - STANCE_EARLY along). A flip
      // seen only in `flags` (no next snapshot) starts STANCE_LEAD ticks along (the sim's average by then). A view
      // without snapshot timing (the preview, the local body: no hit spheres to meet) ramps from its flip, no lead.
      const now = flags & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      const next = S.flagsNext & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      const timed = S.flagsAge !== undefined;
      const age = !timed ? 0 : S.flagsAge < SNAPSHOT_EVERY * DT ? S.flagsAge : SNAPSHOT_EVERY * DT;
      const ahead = timed && next !== now && age > STANCE_EARLY;
      const crouch = ahead ? next : now;
      let step = dt;
      if (timed && crouch !== S.crouchTo) step = ahead ? age - STANCE_EARLY : STANCE_LEAD * DT + age;
      const ramp = step / MOVE.CROUCH_TIME;
      S.crouchTo = crouch;
      S.crouch = crouch > S.crouch ? (S.crouch + ramp < crouch ? S.crouch + ramp : crouch) : S.crouch - ramp > crouch ? S.crouch - ramp : crouch;
      S.crouchIn = S.crouch;
      const sprint = flags & PFLAG.SPRINTING ? 1 : 0;
      S.sprint = sprint + (S.sprint - sprint) * Math.exp(-9 * dt);
      const slide = sliding ? 1 : 0;
      S.slideIn = slide + (S.slideIn - slide) * stage;
      S.slide = S.slideIn + (S.slide - S.slideIn) * stage;
      const air = airborne ? 1 : 0;
      S.air = air + (S.air - air) * Math.exp((airborne ? -12 : -22) * dt);
      const aim = aiming ? 1 : 0;
      S.aim = aim + (S.aim - aim) * (aiming ? fast : Math.exp(-7 * dt));
      const down = downed ? 1 : 0;
      // Going down is instant (the server hitbox is prone from the down tick; easing it left
      // the drawn head up to 21.8 cm off its sphere — hitbox-sync). Getting up eases out.
      S.down = downed ? 1 : down + (S.down - down) * Math.exp(-14 * dt);
      const revive = S.revivingTo;
      S.reviving = revive + (S.reviving - revive) * Math.exp(-(revive > S.reviving ? 10 : 14) * dt);
      let turned = (S.yaw - S.prevYaw) % TAU;
      if (turned > Math.PI) turned -= TAU;
      else if (turned < -Math.PI) turned += TAU;
      S.dyaw = turned;
    }
    S.prevYaw = S.yaw;
    // (Math.hypot is a generic builtin: it boxes its arguments and its result.)
    S.speed = Math.sqrt(S.mvx * S.mvx + S.mvz * S.mvz);
    S.switching = (flags & PFLAG.SWITCHING) !== 0;
    gestureFlags.reloading = (flags & PFLAG.RELOADING) !== 0;
    gestureFlags.equip = (flags & PFLAG.EQUIP) !== 0;
    gestureFlags.melee = (flags & PFLAG.MELEE) !== 0;
    gestureFlags.reviving = S.revivingTo > 0.5;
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
    if (fresh) {
      loco.reset(S.crouch > 0.5 && S.speed < 0.3 && S.air < 0.5 && S.slide < 0.5);
      upper.reset();
    }
    g.advance(dt, gestureFlags);
    loco.update(dt, S, pose);
    upper.update(dt, S, pose, loco, g, weapon);
    headToHitbox();
    applyParts();
    updateSplit(dt);
    applyAttachments();
    fresh = false;
  }

  function updateDrop(dt) {
    if (!drop.active || !weapon) return;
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
    weapon.object.matrix.compose(drop.pos, drop.quat, ONE);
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
    if (knife) knife.visible = false;
    if (grenade) grenade.visible = false;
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
      fresh = true;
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
      if (view.weaponId && view.weaponId !== weaponId) setWeapon(view.weaponId);
      if (death.active) return;
      // A swing on the flags from its first tick: a stab, else the knife's slash or the quick
      // melee (the strike event then tells a V with the knife out from a slash).
      const swing = swingOf(S.flags);
      if (swing !== S.swing) {
        S.swing = swing;
        const held = weaponId === MELEE.id;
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
      g.fire(weapon?.def, holdOf(weapon?.def));
    },
    reload(empty) {
      // (The knife has nothing to reload.)
      if (!death.active && weapon && !weapon.def.melee) g.reload(empty, weapon.def);
    },
    /**
     * A swing's strike (EV.MELEE): `kind` is MELEE_KIND.* (anything else: the quick melee). It
     * pairs with the swing the flags already started, or starts one they did not show.
     * @param {number} [kind]
     */
    melee(kind) {
      if (death.active) return;
      g.meleeStruck(kind === MELEE_KIND.SLASH || kind === MELEE_KIND.STAB ? kind : MELEE_KIND.QUICK, weaponId === MELEE.id);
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
      splitHold = 0;
      showSplit(false);
      if (weapon) {
        // The weapon leaves the hand: it falls where it was and comes to rest on its side.
        drop.active = true;
        drop.landed = false;
        drop.t = 0;
        drop.pos.copy(upper.G);
        drop.from.copy(upper.Qw);
        drop.quat.copy(upper.Qw);
        drop.vel.set(mx * 0.9 + (Math.random() - 0.5) * 0.6, 0.6, mz * 0.9 + (Math.random() - 0.5) * 0.6);
        drop.rest.setFromEuler(_e.set(0, Math.random() * TAU, (Math.random() < 0.5 ? -1 : 1) * Math.PI * 0.5, 'YXZ'));
        object.add(weapon.object);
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
      fresh = true;
      S.fireClock = 99;
      S.airTime = 0;
      // A swing already showing on the last view is not started part way.
      S.swing = swingOf(S.flags);
      wasGround = true;
      g.reset();
      restoreParts();
      splitHold = 0;
      showSplit(false);
      if (drop.active && weapon) anchors.handR.add(weapon.object);
      drop.active = false;
      updateAlive(0);
      pose.apply(bones);
    },
    dispose() {
      weapon?.object.removeFromParent();
      knife?.removeFromParent();
      grenade?.removeFromParent();
      loader?.removeFromParent();
      weapon = null;
    },
    // ---- private surface for the characters module (not part of CONTRACT 9.9) ----
    getMuzzle: () => weapon?.anchors.muzzle || anchors.handR,
    getWeaponObject: () => weapon?.object || null,
    /** Detach the dropped weapon of a corpse (the manager caps how many lie around). */
    removeWeapon() {
      weapon?.object.removeFromParent();
      weapon = null;
      weaponId = '';
      drop.active = false;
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
      if (!drop.active || !weapon) return;
      _v.copy(drop.pos);
      _v.y -= amount;
      weapon.object.matrix.compose(_v, drop.quat, ONE);
    },
  };
  return animator;
}
