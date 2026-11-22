// Shared machinery of the hand choreography: the pose an action produces each
// frame (`ActionPose`), a small toolkit that resolves hand targets (grips on
// the weapon, free points in camera space, things held) into frames and blends
// between them, and the cross-fade that hides the seam when one action cuts
// into another (a cancelled reload, a switch in the middle of a pump).

import * as THREE from 'three';
import { CONTACT } from './handGeo.js';
import { POSE_SIZE, POSES, blendPose } from './fingerPoses.js';
import { frame, frameCopy, frameBlend, frameMul, frameToLocal, quatFromFingersPalm, applyEase, ramp, smooth } from './mathx.js';
import { FREE } from './tuning.js';

const _v = new THREE.Vector3();

/** @typedef {{p: THREE.Vector3, q: THREE.Quaternion, pose: Float32Array}} HandSlot */

export function createSlot() {
  return { p: new THREE.Vector3(), q: new THREE.Quaternion(), pose: new Float32Array(POSE_SIZE) };
}

export function createActionPose() {
  return {
    /** Additive pose of the gun at the hip: x, y, z in metres, then pitch, yaw, roll in degrees. */
    gun: new Float32Array(6),
    /** Share of `gun` that survives while fully aiming. */
    adsKeep: 0.15,
    /** Final hand frames (camera space) and finger poses: [right, left]. */
    hands: [createSlot(), createSlot()],
    parts: {
      /** 0..1 of the bolt's / slide's travel. */
      bolt: 0,
      /** 0..1 of the manual bolt's lift. */
      boltLift: 0,
      /** 0..1 of the pump's travel. */
      pump: 0,
      /** 0..1 of the cylinder's swing-out. */
      swing: 0,
      /** Extra cylinder rotation in radians (on top of the per-shot indexing). */
      spin: 0,
      /** 0..1 of the hammer's cock and of the trigger's pull. */
      hammer: 0,
      trigger: 0,
      /** 0..1 of the LMG feed cover's opening (a model-only part, CONTRACT 9.6). */
      cover: 0,
    },
    /**
     * The magazine is hidden while it is out of sight being swapped for a fresh
     * one; `rounds` says whether it has cartridges in it (the top rounds of a
     * magazine, the belt of an ammunition box).
     */
    mag: { visible: true, rounds: true },
    /** The weapon has dropped below the frame (knife swing, throw): it is not drawn. */
    gunHidden: false,
    /** Revolver: cartridges sit in the chambers (false between the ejector stroke and the fresh rounds seating). */
    chambered: true,
    /** Revolver: the open mouths of the empty chambers can be seen. */
    bores: false,
    /** Revolver: seconds since the ejector stroke threw the empties out, -1 when none are in the air. */
    ejectT: -1,
    /**
     * A loose prop (shell, speed loader, grenade, knife). A held prop names the
     * hand (`hand` 0 / 1) and its frame in that hand bone (`local`): the rig
     * places it from the hand's final frame, so it can never leave the fist.
     * `frame` is the result in camera space. A `solo` prop is only drawn while
     * the weapon is not (they take turns in the frame and in the draw budget).
     */
    prop: { id: '', visible: false, bare: false, solo: false, hand: -1, local: frame(), frame: frame() },
  };
}

export function resetActionPose(ap) {
  ap.gun.fill(0);
  ap.adsKeep = 0.15;
  const p = ap.parts;
  p.bolt = p.boltLift = p.pump = p.swing = p.spin = p.hammer = p.trigger = p.cover = 0;
  ap.mag.visible = true;
  ap.mag.rounds = true;
  ap.gunHidden = false;
  ap.chambered = true;
  ap.bores = false;
  ap.ejectT = -1;
  ap.prop.id = '';
  ap.prop.visible = false;
  ap.prop.bare = false;
  ap.prop.solo = false;
  ap.prop.hand = -1;
  return ap;
}

/** Free hand targets of tuning.js, resolved to hand-bone frames in camera space. */
const freeFrames = new Map();
function freeFrame(name) {
  let f = freeFrames.get(name);
  if (f) return f;
  const spec = FREE[name];
  if (!spec) return null;
  f = createSlot();
  quatFromFingersPalm(f.q, spec.fingers[0], spec.fingers[1], spec.fingers[2], spec.palm[0], spec.palm[1], spec.palm[2]);
  f.p.set(spec.p[0], spec.p[1], spec.p[2]);
  f.pose.set(POSES[spec.pose] || POSES.relaxed);
  freeFrames.set(name, f);
  return f;
}

/**
 * Hand frame that puts a contact point of the hand on a point of a held
 * object. `obj` is the object's frame in camera space; the grip is given in
 * the object's own space.
 */
export function gripOn(out, obj, side, at, fingers, palm, contact) {
  quatFromFingersPalm(out.q, fingers[0], fingers[1], fingers[2], palm[0], palm[1], palm[2]);
  const c = typeof contact === 'string' ? CONTACT[contact] : contact;
  _v.set(side === 1 ? -c[0] : c[0], c[1], c[2]).applyQuaternion(out.q);
  out.p.set(at[0], at[1], at[2]).sub(_v);
  return frameMul(out, obj, out);
}

const _grip = frame();
const _identity = frame();
/**
 * The frame of a held object in the hand bone that holds it with the given
 * grip (the inverse of gripOn): written once into `out` when a grip is defined.
 */
export function heldLocal(out, side, grip) {
  gripOn(_grip, _identity, side, grip.at, grip.fingers, grip.palm, grip.contact);
  return frameToLocal(out, _grip, _identity);
}

/** Put a prop in a hand of the action pose: `local` is its frame in that hand bone. */
export function holdProp(ap, id, side, local, visible) {
  const prop = ap.prop;
  prop.id = id;
  prop.hand = side;
  prop.visible = visible;
  frameCopy(prop.local, local);
}

export function createKit() {
  /** @type {HandSlot[]} */
  const pool = [];
  for (let i = 0; i < 24; i++) pool.push(createSlot());
  let used = 0;
  let w = null;
  let gun = null;

  const kit = {
    begin(weaponRig, gunFrame) {
      w = weaponRig;
      gun = gunFrame;
      used = 0;
    },
    /** A scratch slot, valid until the next begin(). */
    slot() {
      const s = pool[used % pool.length];
      used++;
      return s;
    },
    /**
     * Resolve a hand target by name: a grip of the weapon in hand (follows its
     * anchor or part), else a free camera-space target.
     * @returns {HandSlot}
     */
    target(name) {
      const s = kit.slot();
      const pose = w ? w.gripFrame(name, gun, s) : null;
      if (pose) {
        s.pose.set(pose);
        return s;
      }
      const f = freeFrame(name);
      if (f) {
        frameCopy(s, f);
        s.pose.set(f.pose);
      } else {
        frameCopy(s, gun);
        s.pose.set(POSES.relaxed);
      }
      return s;
    },
    /** out = a -> b by u, lifted along an arc (camera space, metres) at mid-travel. */
    blend(out, a, b, u, ax = 0, ay = 0, az = 0) {
      frameBlend(out, a, b, u);
      const h = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
      out.p.x += ax * h;
      out.p.y += ay * h;
      out.p.z += az * h;
      blendPose(out.pose, a.pose, b.pose, smooth(u));
      return out;
    },
    /**
     * A hand that visits targets in turn. `keys` rows are
     * `[t0, t1, target, ease, arcX, arcY, arcZ]`: the hand leaves for `target`
     * at t0, arrives at t1 and stays (following it if it moves) until the next
     * row starts.
     * @param {string} start target held before the first row
     * @param {ReadonlyArray<ReadonlyArray<any>>} keys
     * @param {number} t
     * @returns {HandSlot}
     */
    seq(start, keys, t) {
      let i = -1;
      while (i + 1 < keys.length && keys[i + 1][0] <= t) i++;
      if (i < 0) return kit.target(start);
      const key = keys[i];
      const to = kit.target(key[2]);
      const u = applyEase(key[3] || 0, ramp(t, key[0], key[1]));
      if (u >= 1) return to;
      const from = kit.target(i > 0 ? keys[i - 1][2] : start);
      return kit.blend(kit.slot(), from, to, u, key[4] || 0, key[5] || 0, key[6] || 0);
    },
  };
  return kit;
}

/** Copy a resolved slot into a hand of the action pose. */
export function setHand(ap, side, s) {
  const h = ap.hands[side];
  h.p.copy(s.p);
  h.q.copy(s.q);
  h.pose.set(s.pose);
}

/**
 * Cross-fade of the action layer. Whenever the action key changes, the last
 * pose that was shown fades into the new action's pose over `FADE` seconds.
 * The hands being faded from are kept in GUN space, so they ride on the weapon
 * through whatever the recoil and the motion layers do to it meanwhile: a hand
 * that was on the gun stays on the gun.
 */
export function createCrossFade() {
  const FADE = 0.13;
  const from = createActionPose();
  const last = createActionPose();
  const held = frame();
  let key = -1;
  let rest = true;
  let t = FADE;
  let primed = false;

  return {
    reset() {
      primed = false;
      key = -1;
      rest = true;
      t = FADE;
    },
    /**
     * Note the action running this frame. A change starts a fade from the last
     * shown pose, unless the rig was in the idle hold on the frame before:
     * every action starts from that hold by itself, so only a cut out of a
     * running action (a cancelled reload, a switch in mid-pump) has a seam to
     * cover.
     * @param {number} actionKey
     * @param {boolean} atRest the rig is in the idle hold this frame
     */
    mark(actionKey, atRest) {
      if (actionKey !== key) {
        if (primed && !rest) {
          from.gun.set(last.gun);
          for (let s = 0; s < 2; s++) {
            frameCopy(from.hands[s], last.hands[s]);
            from.hands[s].pose.set(last.hands[s].pose);
          }
          t = 0;
        }
        key = actionKey;
      }
      rest = atRest;
    },
    /**
     * The action that just began starts exactly where the last one left the hands (the knife's
     * backhand from the forehand's finish): nothing to cover, so no fade that would blunt it.
     */
    settle() {
      t = FADE;
    },
    /** 0..1: how much of the previous action's pose is still mixed in. */
    weight(dt) {
      t = Math.min(FADE, t + dt);
      return 1 - smooth(t / FADE);
    },
    /** Blend the gun offset toward the pose being faded from. */
    fadeGun(ap, wgt) {
      if (wgt <= 0) return;
      for (let i = 0; i < 6; i++) ap.gun[i] += (from.gun[i] - ap.gun[i]) * wgt;
    },
    /**
     * Blend the hands toward the pose being faded from, then remember what is shown.
     * @param {ReturnType<typeof createActionPose>} ap
     * @param {number} wgt
     * @param {import('./mathx.js').Frame} gun the weapon's frame this frame (camera space)
     */
    fadeHands(ap, wgt, gun) {
      for (let s = 0; s < 2; s++) {
        const h = ap.hands[s];
        if (wgt > 0) {
          const f = from.hands[s];
          frameMul(held, gun, f);
          h.p.lerp(held.p, wgt);
          h.q.slerp(held.q, wgt);
          blendPose(h.pose, h.pose, f.pose, wgt);
        }
        frameToLocal(last.hands[s], gun, h);
        last.hands[s].pose.set(h.pose);
      }
      last.gun.set(ap.gun);
      primed = true;
    },
  };
}
