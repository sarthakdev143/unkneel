// Assembles the soldier into one rigid-skinned vertex stream per LOD and hands
// out one BufferGeometry per team kit. The kits share every attribute except
// `color`, so two teams cost one set of vertex buffers plus two colour buffers.

import * as THREE from 'three';
import { MeshKit } from './meshKit.js';
import { buildTorso, buildLegs, buildArms, buildHead } from './body.js';
import { buildHeadGear, buildCarrier, buildBelt, buildLimbGear } from './gear.js';
import { kitColors } from './palette.js';

/** Bounds of the soldier in any living pose, in the soldier's own frame. */
export const SOLDIER_BOX = Object.freeze({ min: [-0.6, -0.05, -0.95], max: [0.6, 1.92, 0.6] });

/** @type {Map<number, any>} lod -> shared attributes */
const templates = new Map();
/** @type {Map<string, THREE.BufferGeometry>} `${lod}:${team}` -> geometry */
const geometries = new Map();

function template(lod) {
  let t = templates.get(lod);
  if (t) return t;
  const k = new MeshKit(lod);
  buildTorso(k);
  buildLegs(k);
  buildArms(k);
  buildHead(k);
  buildHeadGear(k);
  buildCarrier(k);
  buildBelt(k);
  buildLimbGear(k);

  const count = k.pos.length / 3;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndex[i * 4] = k.bone[i];
    skinWeight[i * 4] = 255;
  }
  const surf = new Uint8Array(count * 4);
  for (let i = 0; i < surf.length; i++) surf[i] = Math.round(Math.min(1, Math.max(0, k.surf[i])) * 255);
  t = {
    count,
    triangles: k.idx.length / 3,
    slots: Uint8Array.from(k.slot),
    shades: Float32Array.from(k.shade),
    position: new THREE.BufferAttribute(Float32Array.from(k.pos), 3),
    normal: new THREE.BufferAttribute(k.normals(), 3),
    skinIndex: new THREE.BufferAttribute(skinIndex, 4),
    skinWeight: new THREE.BufferAttribute(skinWeight, 4, true),
    surf: new THREE.BufferAttribute(surf, 4, true),
    index: new THREE.BufferAttribute(count > 65535 ? Uint32Array.from(k.idx) : Uint16Array.from(k.idx), 1),
  };
  templates.set(lod, t);
  return t;
}

/**
 * The shared geometry of one LOD in one team kit.
 * @param {0|1} lod
 * @param {0|1|2} team
 */
export function soldierGeometry(lod, team) {
  const key = `${lod}:${team}`;
  let g = geometries.get(key);
  if (g) return g;
  const t = template(lod);
  g = new THREE.BufferGeometry();
  g.setIndex(t.index);
  g.setAttribute('position', t.position);
  g.setAttribute('normal', t.normal);
  g.setAttribute('skinIndex', t.skinIndex);
  g.setAttribute('skinWeight', t.skinWeight);
  g.setAttribute('surf', t.surf);
  g.setAttribute('color', new THREE.BufferAttribute(kitColors(t.slots, t.shades, team), 3));
  g.boundingBox = new THREE.Box3(new THREE.Vector3(...SOLDIER_BOX.min), new THREE.Vector3(...SOLDIER_BOX.max));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.45);
  g.userData = { lod, team, triangles: t.triangles, vertices: t.count };
  geometries.set(key, g);
  return g;
}

/** Triangle and vertex counts of a LOD (builds it if needed). */
export function soldierStats(lod) {
  const t = template(lod);
  return { triangles: t.triangles, vertices: t.count };
}

/** Free every GPU buffer (app teardown). */
export function disposeSoldierGeometry() {
  for (const g of geometries.values()) g.dispose();
  geometries.clear();
  templates.clear();
}
