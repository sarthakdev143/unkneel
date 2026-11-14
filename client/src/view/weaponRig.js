// One weapon as the rig holds it: the lod 0 model, its anchors and animatable
// parts, the precomputed hand grips of `tuning.js`, and helpers to pose the
// parts. Everything is expressed in "gun space" (the model's own frame); the
// rig multiplies by the gun's frame in camera space.

import * as THREE from 'three';
import { WEAPONS } from '../../../shared/weapons.js';
import { CONTACT } from './handGeo.js';
import { POSES } from './fingerPoses.js';
import { frame, frameMul, frameToLocal, quatFromFingersPalm } from './mathx.js';
import { tuningFor } from './tuning.js';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** A dark, shaped stand-in for when the weapon models module is missing altogether. */
function standIn(def) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x26282b, roughness: 0.6, metalness: 0.3 });
  const len = def.length;
  const pistol = def.holdPose === 'pistol';
  const front = pistol ? -len * 0.8 : -len * 0.66;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, -front + 0.04, 10), mat);
  body.rotation.x = Math.PI / 2;
  body.position.set(0, 0.05, front / 2 + 0.02);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.1, 8), mat);
  grip.rotation.x = 0.3;
  grip.position.set(0, -0.045, 0.012);
  g.add(body, grip);
  const anchors = {};
  const place = (name, x, y, z) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(x, y, z);
    g.add(o);
    anchors[name] = o;
  };
  place('muzzle', 0, 0.05, front);
  place('ejection', 0.02, 0.055, front * 0.25);
  place('sight', 0, 0.09, 0.08);
  place('gripR', 0, 0, 0);
  place('gripL', 0, pistol ? -0.02 : 0.025, pistol ? -0.07 : front * 0.55);
  if (def.anchors.includes('port')) place('port', 0, 0.01, -0.12);
  if (def.anchors.includes('load')) place('load', -0.03, 0.01, -0.02);
  const parts = {};
  for (const name of def.parts) {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(0, 0.05, front * 0.2);
    o.userData = { grab: [0, 0, 0], travel: 0.05, lift: 1, drop: [0, -1, 0], swing: [-0.03, -0.02, 0], cock: 0.7, pull: 0.3 };
    g.add(o);
    parts[name] = o;
  }
  g.userData = { weaponId: def.id, lod: 0, length: len, anchors, parts, standin: true };
  return g;
}

/**
 * @param {any} ctx
 * @param {string} id weapon id
 * @param {string} [camo] the local player's equipped camo
 */
export function createWeaponRig(ctx, id, camo = 'stock') {
  const def = WEAPONS[id];
  const tune = tuningFor(id);
  let model = null;
  try {
    model = ctx?.weaponModels?.buildWeaponModel?.(id, { lod: 0, camo }) || null;
  } catch (err) {
    ctx?.debug?.reportError?.('viewmodel', err);
  }
  if (!model || !model.userData || !model.userData.anchors) model = standIn(def);
  model.name = `viewmodel-weapon:${id}`;
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  const anchors = model.userData.anchors || {};
  const parts = model.userData.parts || {};

  /** Rest (closed / inserted) local frames of the parts. */
  const rest = {};
  for (const name in parts) rest[name] = { p: parts[name].position.clone(), q: parts[name].quaternion.clone() };

  const node = (name) => anchors[name] || parts[name] || null;

  // Meshes that are only drawn while they can be seen: the cartridges at the top of a
  // magazine (inside the well while it is seated; the belt of an ammunition box always
  // shows), the case heads in a revolver's chambers, the collimated reticle of an optic.
  const meshesOf = (part, word) => (part ? part.children.filter((c) => c.isMesh && c.name.includes(word)) : []);
  const magRounds = meshesOf(parts.mag, 'brass');
  const cylinderRounds = meshesOf(parts.cylinder, 'brass');
  const reticle = model.getObjectByName('reticle') || null;
  const beltFed = def.reloadStyle === 'belt_box';

  // The gun's frame in camera space that puts the sight anchor on the sight line of the eye,
  // looking down -Z: the anchor itself (CONTRACT 2.4), pushed out along that line by `adsPush`
  // for weapons that are aimed at arm's length.
  const ads = frame();
  const sight = anchors.sight;
  if (sight) {
    ads.q.copy(sight.quaternion).invert();
    ads.p.copy(sight.position).applyQuaternion(ads.q).negate();
    ads.p.z -= tune.adsPush || 0;
  }

  /**
   * Resolve a grip of the tuning table into a hand-bone frame in the space of
   * its node (an anchor or part), plus the finger pose.
   */
  function resolveGrip(spec, side) {
    const n = node(spec.node);
    const local = frame();
    const f = spec.fingers;
    const p = spec.palm;
    quatFromFingersPalm(local.q, f[0], f[1], f[2], p[0], p[1], p[2]);
    if (spec.twist) local.q.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), spec.twist));
    const c = typeof spec.contact === 'string' ? CONTACT[spec.contact] : spec.contact || CONTACT.palm;
    const at = spec.at || [0, 0, 0];
    const grab = spec.grab && n && Array.isArray(n.userData.grab) ? n.userData.grab : [0, 0, 0];
    // The contact point is authored on the right hand; the left hand mirrors x.
    _v.set(side === 1 ? -c[0] : c[0], c[1], c[2]).applyQuaternion(local.q);
    local.p.set(at[0] + grab[0], at[1] + grab[1], at[2] + grab[2]).sub(_v);
    return { node: n, name: spec.node, local, pose: typeof spec.pose === 'string' ? POSES[spec.pose] || POSES.relaxed : spec.pose || POSES.relaxed };
  }

  /** @type {Record<string, ReturnType<typeof resolveGrip>>} */
  const grips = {};
  for (const name in tune.grips) {
    const spec = tune.grips[name];
    grips[name] = resolveGrip(spec, spec.side);
  }

  const nodeLocal = frame();
  return {
    id,
    def,
    tune,
    model,
    anchors,
    parts,
    rest,
    ads,
    grips,
    cylinderRounds,
    /**
     * Hide what cannot be seen this frame.
     * @param {{rounds: boolean}} mag the magazine has cartridges in it
     * @param {boolean} chambered the revolver's chambers are loaded
     * @param {number} adsT 0..1 onto the sight line
     */
    cull(mag, chambered, adsT) {
      if (magRounds.length) {
        const show = mag.rounds && (beltFed || parts.mag.position.distanceToSquared(rest.mag.p) > 4e-6);
        for (let i = 0; i < magRounds.length; i++) magRounds[i].visible = show;
      }
      for (let i = 0; i < cylinderRounds.length; i++) cylinderRounds[i].visible = chambered;
      // A collimated dot only exists for an eye near the optic's axis.
      if (reticle) reticle.visible = adsT > 0.5;
    },
    /** Undo cull() (the dev harness looks at the whole model). */
    uncull() {
      for (const m of magRounds) m.visible = true;
      for (const m of cylinderRounds) m.visible = true;
      if (reticle) reticle.visible = true;
    },
    /** Camera-space frame of an anchor or part: `gun` x its current local transform. @returns {boolean} */
    nodeFrame(name, gun, out) {
      const n = node(name);
      if (!n) {
        out.p.copy(gun.p);
        out.q.copy(gun.q);
        return false;
      }
      nodeLocal.p.copy(n.position);
      nodeLocal.q.copy(n.quaternion);
      frameMul(out, gun, nodeLocal);
      return true;
    },
    /** Camera-space hand frame of a named grip for the gun frame `gun`. @returns {Float32Array|null} its finger pose */
    gripFrame(name, gun, out) {
      const g = grips[name];
      if (!g) return null;
      if (g.node) {
        nodeLocal.p.copy(g.node.position);
        nodeLocal.q.copy(g.node.quaternion);
        frameMul(out, gun, nodeLocal);
        frameMul(out, out, g.local);
      } else {
        frameMul(out, gun, g.local);
      }
      return g.pose;
    },
    /** Put every part back in its rest pose. */
    resetParts() {
      for (const name in parts) {
        parts[name].position.copy(rest[name].p);
        parts[name].quaternion.copy(rest[name].q);
        parts[name].visible = true;
      }
    },
    /** Give a part the local transform that puts it at `cam` (camera space) for the gun frame `gun`. */
    placePart(name, gun, cam) {
      const part = parts[name];
      if (!part) return;
      frameToLocal(nodeLocal, gun, cam);
      part.position.copy(nodeLocal.p);
      part.quaternion.copy(nodeLocal.q);
    },
    /**
     * Pose the mechanical parts from 0..1 values (CONTRACT 9.6 motion table).
     * @param {{bolt: number, boltLift: number, pump: number, swing: number, spin: number, hammer: number, trigger: number, cover?: number}} v
     */
    applyParts(v) {
      const cover = parts.cover;
      // The LMG's feed cover (model-only): turned about its hinge (local X), rear edge up, by `open` radians.
      if (cover) cover.quaternion.copy(rest.cover.q).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), -(cover.userData.open || 0) * (v.cover || 0)));
      const bolt = parts.bolt || parts.slide;
      if (bolt) {
        const r = rest[bolt.name];
        const u = bolt.userData;
        bolt.position.z = r.p.z + (u.travel || 0) * v.bolt;
        if (u.lift) bolt.quaternion.copy(r.q).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), u.lift * v.boltLift));
      }
      if (parts.pump) parts.pump.position.z = rest.pump.p.z + (parts.pump.userData.travel || 0) * v.pump;
      const cyl = parts.cylinder;
      if (cyl) {
        const sw = cyl.userData.swing || [0, 0, 0];
        cyl.position.set(rest.cylinder.p.x + sw[0] * v.swing, rest.cylinder.p.y + sw[1] * v.swing, rest.cylinder.p.z + sw[2] * v.swing);
        cyl.quaternion.copy(rest.cylinder.q).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), v.spin));
      }
      if (parts.hammer) parts.hammer.quaternion.copy(rest.hammer.q).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), (parts.hammer.userData.cock || 0) * v.hammer));
      if (parts.trigger) parts.trigger.quaternion.copy(rest.trigger.q).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), (parts.trigger.userData.pull || 0) * v.trigger));
    },
    dispose() {
      model.removeFromParent();
    },
  };
}
