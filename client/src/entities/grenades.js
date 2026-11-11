// Grenades in flight (CONTRACT 9.9): one pooled equipment model per entry of
// ctx.game.getProjectiles(), tumbling about the axis its velocity gives it. An
// entry that leaves the list is released the same frame.

import * as THREE from 'three';

const _axis = new THREE.Vector3();
const _spin = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * @param {{ctx: any, weapons: ReturnType<import('../models/character/weaponRack.js').createWeaponRack>}} env
 */
export function createGrenades(env) {
  /** @type {Map<number, {id: number, model: THREE.Object3D, kind: string, seen: number}>} */
  const live = new Map();
  /** The same entries as an array: swept every frame without allocating. */
  const entries = [];
  /** @type {Map<string, THREE.Object3D[]>} */
  const free = new Map();
  let frame = 0;

  function acquire(kind) {
    const spare = free.get(kind);
    if (spare && spare.length) return spare.pop();
    const model = env.weapons.buildEquipment(kind);
    model.name = `grenade-${kind}`;
    return model;
  }

  function release(entry) {
    entry.model.removeFromParent();
    let spare = free.get(entry.kind);
    if (!spare) free.set(entry.kind, (spare = []));
    spare.push(entry.model);
    live.delete(entry.id);
    const at = entries.indexOf(entry);
    if (at >= 0) entries.splice(at, 1);
  }

  return {
    /** @param {number} dt */
    update(dt) {
      const scene = env.ctx.engine?.scene;
      const projectiles = env.ctx.game?.getProjectiles?.();
      frame++;
      if (scene && projectiles) {
        for (let i = 0; i < projectiles.length; i++) {
          const p = projectiles[i];
          let entry = live.get(p.id);
          if (entry && entry.kind !== p.kind) {
            release(entry);
            entry = undefined;
          }
          if (!entry) {
            entry = { id: p.id, model: acquire(p.kind), kind: p.kind, seen: frame };
            // Every grenade starts at its own attitude.
            entry.model.quaternion.setFromAxisAngle(_axis.set(0.3, 0.2, 0.93).normalize(), (Math.abs(p.id) * 2.399) % 6.283);
            live.set(p.id, entry);
            entries.push(entry);
            scene.add(entry.model);
          }
          entry.seen = frame;
          const model = entry.model;
          model.position.set(p.x, p.y, p.z);
          const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
          if (speed > 0.35) {
            // Tumble forward about the horizontal axis across the flight path (rolling when on the ground).
            _axis.set(p.vx, 0, p.vz);
            if (_axis.lengthSq() < 1e-4) _axis.set(1, 0, 0);
            _axis.normalize().cross(UP).negate();
            _spin.setFromAxisAngle(_axis, Math.min(40, 4 + speed * 1.6) * dt);
            model.quaternion.premultiply(_spin);
          }
        }
      }
      for (let i = entries.length - 1; i >= 0; i--) if (entries[i].seen !== frame) release(entries[i]);
    },
    clear() {
      for (let i = entries.length - 1; i >= 0; i--) release(entries[i]);
    },
    count: () => entries.length,
    dispose() {
      for (const entry of entries) entry.model.removeFromParent();
      entries.length = 0;
      live.clear();
      free.clear();
    },
  };
}
