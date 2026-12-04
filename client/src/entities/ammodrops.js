// Ammo boxes dropped by a kill. One instanced can, spun and bobbed together: at
// most one draw, and none when the match has no boxes. The program is compiled at
// init, not on the first drop.

import * as THREE from 'three';

const CAP = 16;
const OLIVE = 0xd8c25a;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0);
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

export function createAmmoDrops() {
  const geo = new THREE.BoxGeometry(0.5, 0.3, 0.36);
  const mat = new THREE.MeshBasicMaterial({ color: OLIVE, toneMapped: false });
  const cans = new THREE.InstancedMesh(geo, mat, CAP);
  cans.frustumCulled = false;
  cans.count = 0;
  cans.visible = false;
  const object = new THREE.Group();
  object.name = 'ammodrops';
  object.add(cans);
  object.visible = false;

  /** @type {Array<{id:number, x:number, y:number, z:number}>} */
  const boxes = [];
  let spin = 0;

  function remove(id) {
    const i = boxes.findIndex((b) => b.id === id);
    if (i >= 0) boxes.splice(i, 1);
  }

  return {
    object,
    spawn(ev) {
      if (boxes.some((b) => b.id === ev.id)) return;
      if (boxes.length >= CAP) boxes.shift();
      boxes.push({ id: ev.id, x: ev.x, y: ev.y, z: ev.z });
    },
    remove,
    clear() {
      boxes.length = 0;
      cans.count = 0;
      cans.visible = false;
      object.visible = false;
    },
    /** One instance drawn, so init can compile the program before a box exists. */
    prime() {
      _m.identity();
      cans.setMatrixAt(0, _m);
      cans.count = 1;
      cans.visible = true;
      object.visible = true;
      cans.instanceMatrix.needsUpdate = true;
    },
    /** @param {number} dt seconds */
    update(dt) {
      spin += dt * 1.1;
      _e.y = spin;
      _q.setFromEuler(_e);
      // The can is 0.3 m tall on a centre 0.12 m above the floor: 0.03 m lifts its base clear of it.
      const bob = 0.03 + Math.sin(spin * 1.6) * 0.02;
      let n = 0;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        _p.set(b.x, b.y + bob, b.z);
        _m.compose(_p, _q, _s);
        cans.setMatrixAt(n++, _m);
      }
      cans.count = n;
      cans.visible = n > 0;
      object.visible = n > 0;
      if (n > 0) cans.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
