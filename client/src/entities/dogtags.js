// Kill Confirmed dog tags. Two instanced plates (friendly blue, hostile red),
// one geometry, spun and bobbed together. At most two draws, and none when
// the match has no tags. Shaders are compiled at init, not on the first drop.

import * as THREE from 'three';

const CAP = 16;
const FRIENDLY = 0x4fa8ff;
const HOSTILE = 0xff5a4e;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0.42, 0, 0);
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

export function createDogTags() {
  const geo = new THREE.BoxGeometry(0.22, 0.32, 0.025);
  const friendlyMat = new THREE.MeshBasicMaterial({ color: FRIENDLY, toneMapped: false });
  const hostileMat = new THREE.MeshBasicMaterial({ color: HOSTILE, toneMapped: false });
  const friendly = new THREE.InstancedMesh(geo, friendlyMat, CAP);
  const hostile = new THREE.InstancedMesh(geo, hostileMat, CAP);
  friendly.frustumCulled = false;
  hostile.frustumCulled = false;
  friendly.count = 0;
  hostile.count = 0;
  friendly.visible = false;
  hostile.visible = false;
  const object = new THREE.Group();
  object.name = 'dogtags';
  object.add(friendly, hostile);
  object.visible = false;

  /** @type {Array<{id:number, x:number, y:number, z:number, team:number}>} */
  const tags = [];
  let spin = 0;

  function remove(id) {
    const i = tags.findIndex((t) => t.id === id);
    if (i >= 0) tags.splice(i, 1);
  }

  return {
    object,
    spawn(ev) {
      if (tags.some((t) => t.id === ev.id)) return;
      if (tags.length >= CAP) tags.shift();
      tags.push({ id: ev.id, x: ev.x, y: ev.y, z: ev.z, team: ev.team });
    },
    remove,
    clear() {
      tags.length = 0;
      friendly.count = 0;
      hostile.count = 0;
      friendly.visible = false;
      hostile.visible = false;
      object.visible = false;
    },
    /** One instance of each tint, so init can compile both programs before a tag exists. */
    prime() {
      _m.identity();
      friendly.setMatrixAt(0, _m);
      hostile.setMatrixAt(0, _m);
      friendly.count = 1;
      hostile.count = 1;
      friendly.visible = true;
      hostile.visible = true;
      object.visible = true;
      friendly.instanceMatrix.needsUpdate = true;
      hostile.instanceMatrix.needsUpdate = true;
    },
    /**
     * @param {number} dt seconds
     * @param {number} localTeam the viewer's team; a tag of that team is the one they can deny
     */
    update(dt, localTeam) {
      spin += dt * 1.3;
      _e.y = spin;
      _q.setFromEuler(_e);
      const bob = Math.sin(spin * 1.7) * 0.05;
      let fi = 0;
      let hi = 0;
      for (let i = 0; i < tags.length; i++) {
        const t = tags[i];
        _p.set(t.x, t.y + bob + Math.sin(spin * 1.7 + t.id) * 0.02, t.z);
        _m.compose(_p, _q, _s);
        const mine = localTeam > 0 && t.team === localTeam;
        if (mine) {
          if (fi < CAP) friendly.setMatrixAt(fi++, _m);
        } else if (hi < CAP) hostile.setMatrixAt(hi++, _m);
      }
      friendly.count = fi;
      hostile.count = hi;
      friendly.visible = fi > 0;
      hostile.visible = hi > 0;
      object.visible = fi + hi > 0;
      if (fi > 0) friendly.instanceMatrix.needsUpdate = true;
      if (hi > 0) hostile.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      friendlyMat.dispose();
      hostileMat.dispose();
    },
  };
}
