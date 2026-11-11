// Third-person weapons and equipment for the soldiers: the LOD 1 models of
// ctx.weaponModels (CONTRACT 9.6), with a local stand-in when that module is
// missing or throws, so a soldier is never empty-handed.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS } from '../../../../shared/weapons.js';

/** Default anchors by hold class when a model lacks one: [gripL, sight, muzzleY]. */
const CLASS_SHAPE = Object.freeze({
  rifle: { gripL: [0, 0.012, -0.34], sight: [0, 0.088, 0.06], bore: 0.05, stock: 0.26 },
  smg: { gripL: [0, 0.01, -0.22], sight: [0, 0.086, 0.07], bore: 0.05, stock: 0.22 },
  shotgun: { gripL: [0, 0.018, -0.36], sight: [0, 0.075, 0.08], bore: 0.05, stock: 0.3 },
  sniper: { gripL: [0, 0.01, -0.34], sight: [0, 0.1, 0.02], bore: 0.055, stock: 0.32 },
  lmg: { gripL: [0, 0.0, -0.36], sight: [0, 0.095, 0.07], bore: 0.055, stock: 0.28 },
  pistol: { gripL: [0, -0.03, -0.08], sight: [0, 0.045, 0.1], bore: 0.03, stock: 0 },
});

function shadows(object) {
  object.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

function anchor(parent, name, p) {
  const a = new THREE.Object3D();
  a.name = name;
  a.position.set(p[0], p[1], p[2]);
  parent.add(a);
  return a;
}

/** @param {any} ctx */
export function createWeaponRack(ctx) {
  /** @type {THREE.MeshStandardMaterial|null} */
  let standinMaterial = null;
  /** @type {Map<string, THREE.BufferGeometry>} */
  const standins = new Map();

  function material() {
    if (!standinMaterial) standinMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHex(0x26282b), roughness: 0.55, metalness: 0.35 });
    return standinMaterial;
  }

  function part(w, h, d, x, y, z) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    return g;
  }

  /** A shaped block-out of the weapon: receiver, barrel, stock, grip, magazine. */
  function standinWeapon(id) {
    const def = WEAPONS[id];
    const shape = CLASS_SHAPE[def.holdPose] || CLASS_SHAPE.rifle;
    let geometry = standins.get(id);
    const front = def.length - shape.stock;
    if (!geometry) {
      const parts = [part(0.03, 0.09, 0.028, 0, -0.045, 0.012)];
      if (def.holdPose === 'pistol') {
        parts.push(part(0.028, 0.034, def.length, 0, shape.bore, -def.length / 2 + 0.03));
      } else {
        parts.push(part(0.05, 0.075, front * 0.45, 0, shape.bore - 0.006, -front * 0.2));
        const barrel = new THREE.CylinderGeometry(0.011, 0.011, front * 0.62, 8);
        barrel.rotateX(Math.PI / 2);
        barrel.translate(0, shape.bore, -front * 0.69);
        parts.push(barrel);
        parts.push(part(0.042, 0.05, front * 0.32, 0, shape.bore - 0.004, -front * 0.52));
        parts.push(part(0.036, 0.1, shape.stock, 0, shape.bore - 0.03, shape.stock / 2 + 0.02));
        parts.push(part(0.026, 0.13, 0.05, 0, -0.07, -0.1));
      }
      geometry = mergeGeometries(parts.map((g) => g.toNonIndexed()));
      for (const g of parts) g.dispose();
      standins.set(id, geometry);
    }
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, material()));
    const anchors = {
      muzzle: anchor(group, 'muzzle', [0, shape.bore, def.holdPose === 'pistol' ? -def.length + 0.03 : -front]),
      gripR: anchor(group, 'gripR', [0, 0, 0]),
      gripL: anchor(group, 'gripL', shape.gripL),
      sight: anchor(group, 'sight', shape.sight),
      ejection: anchor(group, 'ejection', [0.03, shape.bore, -0.05]),
    };
    group.userData = { weaponId: id, lod: 1, length: def.length, anchors, parts: {}, standin: true };
    return group;
  }

  function standinEquipment(kind) {
    const key = `equip:${kind}`;
    let geometry = standins.get(key);
    if (!geometry) {
      if (kind === 'knife') {
        geometry = mergeGeometries([part(0.022, 0.03, 0.11, 0, 0, 0.045), part(0.004, 0.028, 0.16, 0, 0.002, -0.09)].map((g) => g.toNonIndexed()));
      } else {
        const body = kind === 'frag' ? new THREE.SphereGeometry(0.033, 10, 8) : new THREE.CylinderGeometry(0.027, 0.027, 0.1, 10);
        const fuse = new THREE.CylinderGeometry(0.012, 0.014, 0.03, 8);
        fuse.translate(0, kind === 'frag' ? 0.04 : 0.062, 0);
        geometry = mergeGeometries([body.toNonIndexed(), fuse.toNonIndexed()]);
      }
      standins.set(key, geometry);
    }
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, material()));
    group.userData = { standin: true };
    return group;
  }

  /**
   * A fresh third-person weapon with every anchor the animator reads.
   * @param {string} id weapon id
   * @returns {{object: THREE.Group, anchors: Record<string, THREE.Object3D>, parts: Record<string, THREE.Object3D>, def: any, shape: any}|null}
   */
  function buildWeapon(id) {
    const def = WEAPONS[id];
    if (!def) return null;
    let object = null;
    try {
      object = ctx?.weaponModels?.buildWeaponModel?.(id, { lod: 1 }) || null;
    } catch (err) {
      ctx?.debug?.reportError?.('characters', err);
    }
    if (!object) object = standinWeapon(id);
    const shape = CLASS_SHAPE[def.holdPose] || CLASS_SHAPE.rifle;
    const found = object.userData?.anchors || {};
    const anchors = {};
    for (const name of ['muzzle', 'gripL', 'sight']) {
      anchors[name] = found[name] || object.getObjectByName(name) || anchor(object, name, name === 'muzzle' ? [0, shape.bore, -(def.length - shape.stock)] : shape[name]);
    }
    shadows(object);
    return { object, anchors, parts: object.userData?.parts || {}, def, shape };
  }

  /**
   * @param {'frag'|'flash'|'smoke'|'knife'} kind
   * @returns {THREE.Group}
   */
  function buildEquipment(kind) {
    let object = null;
    try {
      object = ctx?.weaponModels?.buildEquipmentModel?.(kind, { lod: 1 }) || null;
    } catch (err) {
      ctx?.debug?.reportError?.('characters', err);
    }
    if (!object) object = standinEquipment(kind);
    shadows(object);
    return object;
  }

  return {
    buildWeapon,
    buildEquipment,
    dispose() {
      for (const g of standins.values()) g.dispose();
      standins.clear();
      standinMaterial?.dispose();
      standinMaterial = null;
    },
  };
}
