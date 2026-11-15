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

const atRest = (o) => o.position.x === 0 && o.position.y === 0 && o.position.z === 0 && o.quaternion.x === 0 && o.quaternion.y === 0 && o.quaternion.z === 0 && o.scale.x === 1 && o.scale.y === 1 && o.scale.z === 1;

/** Can these geometries be appended to one another: indexed, plain (not interleaved) attributes of the same layout, no groups or morphs? */
function sameLayout(list) {
  const first = list[0].geometry;
  const names = Object.keys(first.attributes).sort();
  for (const o of list) {
    const g = o.geometry;
    if (!g.index || g.groups.length || Object.keys(g.morphAttributes).length) return null;
    const own = Object.keys(g.attributes).sort();
    if (own.join() !== names.join()) return null;
    for (const name of names) {
      const a = g.attributes[name];
      const b = first.attributes[name];
      if (a.isInterleavedBufferAttribute || a.itemSize !== b.itemSize || a.normalized !== b.normalized || a.array.constructor !== b.array.constructor || a.array.length !== a.count * a.itemSize) return null;
    }
  }
  return names;
}

/** What a finish's twin copies from it on a change (the library points fresh maps into its finishes as they are generated). */
const TWIN_MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'alphaMap'];
/** @type {WeakMap<THREE.Material, THREE.Material>} each finish's copy for skinned drawing, shared by every rig */
const TWINS = new WeakMap();

/** Copy what a finish has now into its twin when it changed (a map pointed in, a property set). */
function syncTwin(src, twin) {
  let changed = twin.userData.twinOf !== src.version || twin.roughness !== src.roughness || twin.metalness !== src.metalness;
  for (let i = 0; i < TWIN_MAPS.length && !changed; i++) if (twin[TWIN_MAPS[i]] !== src[TWIN_MAPS[i]]) changed = true;
  if (!changed) return;
  const name = twin.name;
  twin.copy(src);
  twin.name = name;
  twin.userData.twinOf = src.version;
  twin.needsUpdate = true;
}

/**
 * The material a merged (skinned) mesh draws with: a copy of the finish, made once and shared by
 * every rig, so a finish that also draws plain meshes (the magazine, the rounds) is never drawn
 * skinned and plain in one frame (three re-derives the program at each such switch). A copy keeps
 * the library's shader extensions and shares their uniforms (materials/shader.js copy()).
 */
function twinOf(src) {
  let twin = TWINS.get(src);
  if (!twin) {
    twin = src.clone();
    twin.name = `${src.name || 'material'}:skinned`;
    twin.userData.twinOf = src.version;
    TWINS.set(src, twin);
  }
  syncTwin(src, twin);
  return twin;
}

/**
 * One draw call per material. A kit model is one mesh per (node, finish), so a moving part in the
 * body's finish (the revolver's cylinder in gunmetal, its hammer and trigger in worn steel, the
 * shotgun's pump in polymer, a trigger) was a draw call of its own. Here the meshes that share a
 * material become one SkinnedMesh, each piece bound rigidly to the node it sat on (the model, or
 * its part): every part still moves on its own, and every vertex keeps its own coordinates (the
 * finishes' object-space triplanar detail reads them), so nothing on screen changes. All the merged
 * meshes of a rig share one skeleton (one bone texture upload a frame) and draw with their finish's
 * twin (twinOf).
 * Left alone: `keep` (the magazine, hidden and handed about whole, and what cull() hides),
 * see-through and ordered meshes, and anything that is not a plain kit mesh at rest on its node.
 * @param {THREE.Object3D} model @param {Record<string, THREE.Object3D>} parts @param {Set<THREE.Object3D>} keep
 * @returns {{mesh: THREE.SkinnedMesh, source: THREE.Material, pieces: {node: THREE.Object3D, source: THREE.Mesh, first: number, count: number}[]}[]}
 */
function mergeByMaterial(model, parts, keep) {
  const nodes = new Set([model, ...Object.values(parts)]);
  /** @type {Map<THREE.Material, THREE.Mesh[]>} */
  const groups = new Map();
  model.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || keep.has(o) || !nodes.has(o.parent) || !atRest(o)) return;
    const m = o.material;
    if (!m || Array.isArray(m) || m.transparent || o.renderOrder !== 0) return;
    let list = groups.get(m);
    if (!list) groups.set(m, (list = []));
    list.push(o);
  });
  const merges = [];
  const bones = [];
  for (const [material, list] of groups) {
    if (list.length < 2) continue;
    const names = sameLayout(list);
    if (!names) continue;
    for (const o of list) if (!bones.includes(o.parent)) bones.push(o.parent);
    merges.push({ material, list, names });
  }
  if (!merges.length) return [];
  // Bind pose = each node's own frame: a vertex goes through its node's world matrix and back
  // through the mesh's (attached), so a mesh may sit anywhere under the model.
  const skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
  const out = [];
  for (const { material, list, names } of merges) {
    let vertices = 0;
    let indices = 0;
    for (const o of list) {
      vertices += o.geometry.attributes.position.count;
      indices += o.geometry.index.count;
    }
    const geometry = new THREE.BufferGeometry();
    for (const name of names) {
      const a = list[0].geometry.attributes[name];
      const array = new a.array.constructor(vertices * a.itemSize);
      let at = 0;
      for (const o of list) {
        array.set(o.geometry.attributes[name].array, at);
        at += o.geometry.attributes[name].array.length;
      }
      geometry.setAttribute(name, new THREE.BufferAttribute(array, a.itemSize, a.normalized));
    }
    const skinIndex = new Uint16Array(vertices * 4);
    const skinWeight = new Float32Array(vertices * 4);
    const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    const pieces = [];
    let first = 0;
    let at = 0;
    for (const o of list) {
      const count = o.geometry.attributes.position.count;
      const bone = bones.indexOf(o.parent);
      for (let i = first; i < first + count; i++) {
        skinIndex[i * 4] = bone;
        skinWeight[i * 4] = 1;
      }
      const src = o.geometry.index.array;
      for (let i = 0; i < src.length; i++) index[at + i] = src[i] + first;
      at += src.length;
      pieces.push({ node: o.parent, source: o, first, count });
      first += count;
    }
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.SkinnedMesh(geometry, twinOf(material));
    mesh.name = `merged:${list.map((o) => `${o.parent === model ? 'body' : o.parent.name}`).join('+')}`;
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.pieces = pieces;
    for (const o of list) o.removeFromParent();
    model.add(mesh);
    out.push({ mesh, source: material, pieces });
  }
  return out;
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
  // The revolver's cylinder body (its chamber face; spentCases.js lays the empty mouths on it),
  // found before the merge below takes it into the gunmetal mesh.
  const cylinderBody = parts.cylinder ? parts.cylinder.children.find((c) => c.isMesh && !c.name.includes('brass')) || null : null;
  const keep = new Set([...magRounds, ...cylinderRounds]);
  if (reticle) keep.add(reticle);
  parts.mag?.traverse((o) => keep.add(o));
  const merged = mergeByMaterial(model, parts, keep);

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
    cylinderBody,
    /** The meshes drawn as one per material (mergeByMaterial), with the pieces each is made of. */
    merged,
    /** Each frame: the merged meshes' material twins take what their finishes have now. */
    syncMaterials() {
      for (let i = 0; i < merged.length; i++) syncTwin(merged[i].source, merged[i].mesh.material);
    },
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
      // The merged geometry and the skeleton are this rig's own (the pieces' geometry is the model
      // template's, the twins are shared by every rig).
      for (const { mesh } of merged) mesh.geometry.dispose();
      if (merged.length) merged[0].mesh.skeleton.dispose();
    },
  };
}
