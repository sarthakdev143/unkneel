// The first-person arms' materials (client/src/view/arms.js, CONTRACT 9.8): two draw calls, the
// sleeve and the knit cuff in the woven fabric, the glove and its moulded parts in synthetic
// leather; the glove a step lighter than the kit colour, its guards near black.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TEAM_KIT } from '../shared/constants.js';
import { createMaterials } from '../client/src/materials/index.js';
import { createArms } from '../client/src/view/arms.js';
import { buildArm, SLOT } from '../client/src/view/handGeo.js';

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

async function arms() {
  const materials = createMaterials({ textureSize: 64, loaders: {} });
  await materials.init({ debug: { reportError() {}, registerCommand() {} } });
  const a = createArms({ materials, debug: { reportError: (s, e) => assert.fail(`${s}: ${e && e.message}`) } });
  let mesh = null;
  a.object.traverse((o) => {
    if (o.isSkinnedMesh) mesh = o;
  });
  return { a, mesh, materials };
}

test('arms: two materials and two draw calls: woven fabric, then synthetic leather', async () => {
  const { a, mesh, materials } = await arms();
  assert.ok(mesh, 'one skinned mesh');
  assert.equal(mesh.material.length, 2);
  assert.equal(mesh.geometry.groups.length, 2, 'one group (draw call) per material');
  assert.equal(mesh.material[0].name, 'viewmodel:fabric');
  assert.equal(mesh.material[1].name, 'viewmodel:leather');
  assert.ok(mesh.material.every((m) => m.vertexColors), 'the colour comes from the mesh');
  a.dispose();
  materials.dispose();
});

test('arms: the sleeve and the knit cuff are cloth; the hand, the fingers, the thumb and the guards are leather', () => {
  const lb = buildArm();
  const slotsOf = (m) => {
    const set = new Set();
    for (const i of lb.tris[m]) set.add(lb.slot[i]);
    return set;
  };
  const cloth = slotsOf(0);
  const leather = slotsOf(1);
  for (const s of [SLOT.SLEEVE, SLOT.HEM, SLOT.ARMBAND, SLOT.CUFF, SLOT.STRAP]) assert.ok(cloth.has(s) && !leather.has(s), `slot ${s} is cloth`);
  for (const s of [SLOT.GLOVE, SLOT.RUBBER]) assert.ok(leather.has(s) && !cloth.has(s), `slot ${s} is leather`);
});

test('arms: the glove is a step lighter than its kit colour and its moulded guards are darker than the glove, for every team', async () => {
  const { a, mesh, materials } = await arms();
  const lb = buildArm();
  const color = mesh.geometry.attributes.color;
  const c = new THREE.Color();
  for (const team of [0, 1, 2]) {
    a.setTeam(team);
    // Mean colour per slot, divided by the baked shade (the slot colour itself).
    const sum = {};
    for (let i = 0; i < lb.vertexCount; i++) {
      const s = lb.slot[i];
      const k = lb.shade[i] || 1;
      sum[s] ??= [0, 0];
      sum[s][0] += lum(color.getX(i), color.getY(i), color.getZ(i)) / k;
      sum[s][1] += 1;
    }
    const mean = (s) => sum[s][0] / sum[s][1];
    c.setHex(TEAM_KIT[team].glove);
    assert.ok(mean(SLOT.GLOVE) > 1.5 * lum(c.r, c.g, c.b), `team ${team}: the glove is lighter than the kit colour`);
    assert.ok(mean(SLOT.RUBBER) < 0.75 * mean(SLOT.GLOVE), `team ${team}: the guards are darker than the glove`);
  }
  a.dispose();
  materials.dispose();
});
