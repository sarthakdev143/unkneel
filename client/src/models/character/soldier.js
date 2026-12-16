// buildSoldier (CONTRACT 9.9): one rigid-skinned mesh on a 24-bone skeleton,
// the four anchors of 2.4, the held weapon and the procedural animator.
//
//   object (Group, feet centre, faces -Z)
//   ├─ mesh (SkinnedMesh, 1 draw call)
//   └─ pelvis ─ spine1 ─ spine2 ─ spine3 ─ neck ─ head            (+ anchor `head`)
//        │                           ├─ clavicleL ─ upperArmL ─ [elbowL] lowerArmL ─ handL   (+ anchor `handL`)
//        │                           ├─ clavicleR ─ upperArmR ─ [elbowR] lowerArmR ─ handR   (+ anchor `handR` ─ weapon)
//        │                           └─ anchor `chest`
//        ├─ upperLegL ─ [kneeL] lowerLegL ─ footL
//        └─ upperLegR ─ [kneeR] lowerLegR ─ footR

import * as THREE from 'three';
import { BONE_COUNT, BONE_NAMES, BONE_PARENT, BIND, REST, ANCHORS } from './rig.js';
import { soldierGeometry, SOLDIER_BOX } from './soldierMesh.js';
import { createAnimator } from './animator.js';
import { createBlobShadow } from './blobShadow.js';
import { scanSoldier } from './scanSoldier.js';
import { createScanMaterial, setScanTextures, setScanTeam } from './scanMaterial.js';

const IDENTITY = new THREE.Matrix4();

/**
 * Shared services of every soldier built by one characters module.
 * @typedef {object} SoldierEnv
 * @property {any} ctx
 * @property {ReturnType<import('./kitMaterial.js').createKitMaterials>} materials
 * @property {ReturnType<import('./weaponRack.js').createWeaponRack>} weapons
 */

/**
 * @param {SoldierEnv} env
 * @param {{team: 0|1|2, lod?: 0|1, weaponId?: string}} opts
 */
export function createSoldier(env, opts) {
  let team = opts.team === 1 || opts.team === 2 ? opts.team : 0;
  let lod = opts.lod === 1 ? 1 : 0;

  const object = new THREE.Group();
  object.name = 'soldier';

  // The realistic scan when it is loaded (scanSoldier.js), else the procedural mesh. They need
  // different inverse bind matrices, so skeleton, mesh and material are chosen together.
  const scan = scanSoldier();

  /** @type {THREE.Bone[]} */
  const bones = [];
  const inverses = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const bone = new THREE.Bone();
    bone.name = BONE_NAMES[i];
    bone.position.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]);
    bone.updateMatrix();
    // The animator writes bone.matrix itself, once per frame.
    bone.matrixAutoUpdate = false;
    bones.push(bone);
    inverses.push(scan ? scan.inverses[i].clone() : new THREE.Matrix4().makeTranslation(-BIND[i * 3], -BIND[i * 3 + 1], -BIND[i * 3 + 2]));
    if (BONE_PARENT[i] >= 0) bones[BONE_PARENT[i]].add(bone);
  }
  object.add(bones[0]);

  /** @type {Record<string, THREE.Object3D>} */
  const anchors = {};
  for (const [name, bone, pos, rot] of ANCHORS) {
    const a = new THREE.Object3D();
    a.name = name;
    a.position.set(pos[0], pos[1], pos[2]);
    a.rotation.set(rot[0], rot[1], rot[2]);
    a.updateMatrix();
    a.matrixAutoUpdate = false;
    bones[bone].add(a);
    anchors[name] = a;
  }

  const material = scan ? createScanMaterial(scan.textures[lod], team) : env.materials.create();
  const geometryFor = () => (scan ? scan.geometries[lod] : soldierGeometry(lod, team));
  const mesh = new THREE.SkinnedMesh(geometryFor(), material);
  mesh.name = 'soldier-body';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.bind(new THREE.Skeleton(bones, inverses), IDENTITY);
  // Skinned bounds are expensive to compute; the animator keeps this sphere on the pelvis instead.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
  mesh.boundingBox = new THREE.Box3(new THREE.Vector3(...SOLDIER_BOX.min), new THREE.Vector3(...SOLDIER_BOX.max));
  object.add(mesh);

  // Blob contact shadow (9.4, Tier 2.5b): grounds the feet where the sun map cannot reach.
  const blob = createBlobShadow(0.55);
  object.add(blob);

  const soldier = {
    object,
    mesh,
    blob,
    bones,
    anchors,
    material,
    env,
    /** @type {any} */
    animator: null,
    /** Scratch slot for the manager that owns this soldier. */
    userData: false,
    get team() {
      return team;
    },
    get lod() {
      return lod;
    },
    /** Is this soldier wearing the scan (true) or the procedural mesh? */
    scan: !!scan,
    setTeam(next) {
      const t = next === 1 || next === 2 ? next : 0;
      if (t === team) return;
      team = t;
      if (scan) setScanTeam(material, team);
      else mesh.geometry = geometryFor();
    },
    setLod(next) {
      const l = next === 1 ? 1 : 0;
      if (l === lod) return;
      lod = l;
      mesh.geometry = geometryFor();
      if (scan) setScanTextures(material, scan.textures[lod]);
    },
    /**
     * Enemy highlight (kitMaterial.js ENEMY_GLOW): an edge glow and fill of this colour and a lift
     * of the body out of the shade; strength 0 turns it off. `far` 0..1 is its distance shape.
     */
    setHighlight(r, g, b, strength, far = 0) {
      material.userData.kitRim.value.set(r, g, b, strength > 0 ? strength : 0);
      material.userData.kitRimFar.value = far > 0 ? (far < 1 ? far : 1) : 0;
    },
    /** 1 = solid, 0 = gone (screen-space dissolve, see kitMaterial.js). */
    setFade(f) {
      material.userData.kitFade.value = f;
      mesh.castShadow = f > 0.6;
      blob.visible = f > 0.6;
    },
    dispose() {
      soldier.animator?.dispose();
      object.removeFromParent();
      mesh.skeleton.dispose();
      if (scan) material.dispose();
      else env.materials.release(material);
    },
  };
  soldier.animator = createAnimator(soldier);
  if (opts.weaponId) soldier.animator.setWeapon(opts.weaponId);
  soldier.animator.reset();
  return soldier;
}
