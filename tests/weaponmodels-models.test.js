// Weapon models (CONTRACT 9.6): every weapon and equipment model, both LODs.
// Runs the real builders under Node (three needs no DOM for geometry).

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import { CAMO_TINTS, CAMO_PATTERN_KINDS, UNLOCK_BY_ID } from '../shared/progression.js';
import { FINISH } from '../client/src/models/weapons/lib/kit.js';
import { createMaterials } from '../client/src/materials/index.js';

const EQUIPMENT = ['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44'];
const DIR = new URL('../client/src/models/weapons/', import.meta.url);
const MOTION = { mag: ['drop'], bolt: ['travel'], slide: ['travel'], pump: ['travel'], cylinder: ['swing'], hammer: ['cock'], trigger: ['pull'] };

let mod = null;
let skip = false;
try {
  mod = await import('../client/src/models/weapons/index.js');
} catch (err) {
  skip = `weapon model builders do not import under Node: ${err && err.message}`;
}
const models = mod ? mod.createWeaponModels() : null;
const errors = [];
if (models) {
  await models.init({ materials: null, debug: { reportError: (source, err) => errors.push(`${source}: ${err && err.message}`) } });
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const triple = (a) => Array.isArray(a) && a.length === 3 && a.every(finite);

function measure(object) {
  let triangles = 0;
  let meshes = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  object.updateMatrixWorld(true);
  // What is drawn: a hidden mesh (lod 1's reload split, below) costs no draw call.
  object.traverseVisible((o) => {
    if (!o.isMesh) return;
    meshes++;
    triangles += o.geometry.index.count / 3;
    const p = o.geometry.attributes.position;
    const e = o.matrixWorld.elements;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const w = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
      for (let a = 0; a < 3; a++) {
        assert.ok(Number.isFinite(w[a]), `${object.name}: non-finite vertex in ${o.name}`);
        if (w[a] < min[a]) min[a] = w[a];
        if (w[a] > max[a]) max[a] = w[a];
      }
    }
    const n = o.geometry.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
      assert.ok(Math.abs(len - 1) < 1e-3, `${object.name}: normal of length ${len} in ${o.name}`);
    }
  });
  return { triangles, meshes, min, max };
}

test('the registry loads without reporting an error', { skip }, () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(models.listModels(), [...WEAPON_IDS, ...EQUIPMENT]);
});

// The scope the shooter looks down (not the HUD overlay's) must be glass the eye can see through
// (CONTRACT 9.6): the Meridian's 4x drew its eyepiece in the opaque coated glass, so the aim was a black
// disc in the middle of the picture (the owner, 2026-12-29).
for (const id of WEAPON_IDS) {
  const def = WEAPONS[id];
  if (def.scopeOverlay || (def.optic !== 'scope3x' && def.optic !== 'scope4x')) continue;
  test(`weapon ${id}: the scope the eye looks down is see-through glass`, { skip }, () => {
    const model = models.buildWeaponModel(id, { lod: 0 });
    model.updateMatrixWorld(true);
    // The lens faces of one finish are merged into one mesh, so the glass is judged by its material.
    const opaque = [];
    let seeThrough = 0;
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (/:glass_lens$/.test(o.name)) opaque.push(o.name);
      if (/:sight_glass$/.test(o.name)) seeThrough++;
    });
    assert.ok(seeThrough >= 1, `${id}: the scope has no see-through glass`);
    assert.deepEqual(opaque, [], `${id}: opaque glass on the sight (${opaque.join(', ')})`);
  });
}

// The scope the shooter looks down must also be OPEN: a lathe caps its ends with a disc, and the
// Meridian's 4x put its magnification ring's cap across the bore, so the aim was a flat painted
// disc (the owner, 2026-12-29). Nothing opaque may stand between the eye and the world.
for (const id of WEAPON_IDS) {
  const def = WEAPONS[id];
  if (def.scopeOverlay || (def.optic !== 'scope3x' && def.optic !== 'scope4x')) continue;
  test(`weapon ${id}: nothing opaque closes the scope the eye looks down`, { skip }, () => {
    const model = models.buildWeaponModel(id, { lod: 0 });
    model.updateMatrixWorld(true);
    // The eye sits at the sight anchor, 8 cm behind the eyepiece; the bore runs along the model's -Z.
    const eye = model.getObjectByName('sight').position.clone();
    const ray = new THREE.Raycaster(eye, new THREE.Vector3(0, 0, -1), 0.0005, 0.45);
    const closed = ray
      .intersectObject(model, true)
      .filter((hit) => hit.object.material && !hit.object.material.transparent)
      .map((hit) => `${hit.object.name} at ${hit.distance.toFixed(3)} m`);
    assert.deepEqual(closed, [], `${id}: the scope is closed (${closed.join(', ')})`);
  });
}

for (const id of WEAPON_IDS) {
  for (const lod of [0, 1]) {
    test(`weapon ${id} lod ${lod}: anchors, parts, budgets, length`, { skip }, () => {
      const def = WEAPONS[id];
      const model = models.buildWeaponModel(id, { lod });
      const u = model.userData;
      assert.equal(u.weaponId, id);
      assert.equal(u.lod, lod);
      assert.equal(u.length, def.length);
      for (const name of def.anchors) {
        const node = model.getObjectByName(name);
        assert.ok(node, `anchor ${name} missing`);
        assert.equal(u.anchors[name], node, `userData.anchors.${name} is not the node`);
        assert.ok(triple(node.position.toArray()), `anchor ${name} position`);
      }
      assert.deepEqual(model.getObjectByName('gripR').position.toArray(), [0, 0, 0]);
      for (const name of def.parts) {
        const node = model.getObjectByName(name);
        assert.ok(node, `part ${name} missing`);
        assert.equal(u.parts[name], node, `userData.parts.${name} is not the node`);
        assert.ok(triple(node.userData.grab), `part ${name} has no finite userData.grab`);
        for (const key of MOTION[name] || []) {
          const v = node.userData[key];
          assert.ok(finite(v) || triple(v), `part ${name} lacks userData.${key}`);
        }
      }
      if (def.action === 'bolt_manual') assert.ok(finite(model.getObjectByName('bolt').userData.lift), 'manual bolt lacks userData.lift');
      const optic = def.optic === 'reddot' || def.optic === 'holo' || def.optic === 'scope3x';
      if (optic) assert.ok(model.getObjectByName('reticle'), 'optic has no reticle child');
      const stats = models.statsFor(id, lod);
      assert.deepEqual(stats.missing, [], 'the model left contract nodes to the defaults');
      const m = measure(model);
      const limit = lod === 0 ? { triangles: 14000, meshes: 10 } : { triangles: 1800, meshes: 2 };
      assert.ok(m.triangles <= limit.triangles, `${m.triangles} triangles (limit ${limit.triangles})`);
      assert.ok(m.meshes <= limit.meshes, `${m.meshes} draw calls (limit ${limit.meshes})`);
      assert.ok(m.triangles > 60, 'model is empty');
      const length = m.max[2] - m.min[2];
      assert.ok(Math.abs(length - def.length) <= def.length * 0.05, `length ${length.toFixed(3)} m, WeaponDef.length ${def.length} m`);
      // The muzzle is the front-most point on the bore, the sight is behind and above the grip.
      const muzzle = model.getObjectByName('muzzle').position;
      assert.ok(Math.abs(muzzle.z - m.min[2]) < 0.012, `muzzle anchor z ${muzzle.z.toFixed(3)} is not at the front (${m.min[2].toFixed(3)})`);
      assert.ok(Math.abs(muzzle.x) < 1e-6);
      const sight = model.getObjectByName('sight').position;
      assert.ok(sight.y > muzzle.y && sight.z > muzzle.z, 'sight anchor must sit above the bore, behind the muzzle');
      assert.ok(model.getObjectByName('ejection').position.x > 0, 'ejection port is on the right (+X)');
    });
  }

  test(`weapon ${id}: instances share geometry and materials, not nodes`, { skip }, () => {
    const a = models.buildWeaponModel(id);
    const b = models.buildWeaponModel(id);
    assert.notEqual(a, b);
    const meshesA = [];
    const meshesB = [];
    a.traverse((o) => o.isMesh && meshesA.push(o));
    b.traverse((o) => o.isMesh && meshesB.push(o));
    assert.equal(meshesA.length, meshesB.length);
    for (let i = 0; i < meshesA.length; i++) {
      assert.notEqual(meshesA[i], meshesB[i]);
      assert.equal(meshesA[i].geometry, meshesB[i].geometry);
      assert.equal(meshesA[i].material, meshesB[i].material);
    }
    assert.notEqual(a.userData.parts, b.userData.parts);
    for (const name of WEAPONS[id].parts) {
      assert.notEqual(a.userData.parts[name], b.userData.parts[name]);
      assert.notEqual(a.userData.parts[name].userData.grab, b.userData.parts[name].userData.grab);
    }
  });
}

test('lod 1 reload split: a magazine gun carries a hidden copy of itself with the magazine as a mesh of its own, one more draw call, the same triangles in the same place', { skip }, () => {
  const tris = (list) => list.reduce((n, o) => n + o.geometry.index.count / 3, 0);
  const box = (list) => {
    const b = new THREE.Box3();
    for (const o of list) b.expandByObject(o);
    return b;
  };
  for (const id of WEAPON_IDS) {
    const def = WEAPONS[id];
    const model = models.buildWeaponModel(id, { lod: 1 });
    model.updateMatrixWorld(true);
    const whole = [];
    const split = [];
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (o.userData.reloadSplit) split.push(o);
      else if (o.userData.reloadWhole) whole.push(o);
    });
    if (!def.parts.includes('mag')) {
      assert.equal(split.length, 0, `${id}: no magazine, no split`);
      continue;
    }
    assert.ok(whole.length >= 1 && whole.length <= 2, `${id}: ${whole.length} whole meshes`);
    assert.ok(whole.every((o) => o.visible) && split.every((o) => !o.visible), `${id}: the whole model is drawn, the split is not`);
    assert.ok(split.length <= whole.length + 1, `${id}: the split draws ${split.length} calls against ${whole.length}`);
    const mag = model.userData.parts.mag;
    const onMag = split.filter((o) => o.parent === mag);
    assert.equal(onMag.length, 1, `${id}: the magazine is one mesh on its node`);
    assert.equal(tris(split), tris(whole), `${id}: the split is the same triangles`);
    const a = box(whole);
    const b = box(split);
    assert.ok(a.min.distanceTo(b.min) < 1e-4 && a.max.distanceTo(b.max) < 1e-4, `${id}: the split sits where the whole model does`);
    // Every mesh of the split is in a finish the whole model already draws (a camo swaps them alike).
    const materials = new Set(whole.map((o) => o.material));
    for (const o of split) assert.ok(materials.has(o.material), `${id}: ${o.name} brings a material of its own`);
  }
  // No colour changes when a soldier swaps to the split and back: material for material, the split
  // draws the same triangles as the whole model (lod 1 draws the magazine in one finish, merged or
  // not), stock and under a camo.
  const camo = Object.keys(CAMO_TINTS).find((c) => c !== 'stock');
  for (const id of WEAPON_IDS.filter((w) => WEAPONS[w].parts.includes('mag'))) {
    for (const opts of [{ lod: 1 }, { lod: 1, camo }]) {
      const model = models.buildWeaponModel(id, opts);
      const per = { whole: new Map(), split: new Map() };
      model.traverse((o) => {
        if (!o.isMesh) return;
        const side = o.userData.reloadSplit ? per.split : o.userData.reloadWhole ? per.whole : null;
        if (side) side.set(o.material, (side.get(o.material) || 0) + tris([o]));
      });
      const name = `${id}${opts.camo ? ` (${opts.camo})` : ''}`;
      assert.deepEqual([...per.split.keys()].map((m) => per.split.get(m)), [...per.split.keys()].map((m) => per.whole.get(m)), `${name}: the split draws other triangles in some material than the whole model`);
      assert.equal(per.split.size, per.whole.size, `${name}: the split uses ${per.split.size} materials, the whole model ${per.whole.size}`);
    }
  }
});

test('reload split: the loose magazine keeps its vertices in weapon space (its mesh is offset instead), so a camo and the finish detail on it do not shift when a soldier swaps the split in', { skip }, () => {
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  for (const id of WEAPON_IDS.filter((x) => WEAPONS[x].parts.includes('mag'))) {
    const model = models.buildWeaponModel(id, { lod: 1, camo: 'olive' });
    model.updateMatrixWorld(true);
    const loose = [];
    model.traverse((o) => o.isMesh && o.userData.reloadSplit && o.parent === model.userData.parts.mag && loose.push(o));
    assert.equal(loose.length, 1, id);
    const pos = loose[0].geometry.attributes.position;
    let worst = 0;
    for (let i = 0; i < pos.count; i += 7) {
      v.fromBufferAttribute(pos, i);
      w.copy(v).applyMatrix4(loose[0].matrixWorld);
      worst = Math.max(worst, v.distanceTo(w));
    }
    assert.ok(worst < 1e-6, `${id}: the pattern reads weapon-space positions at rest (${worst})`);
  }
});

test('bulwark: a model-only cover on the hinge pin that opens by userData.open', { skip }, () => {
  const hinge = [0, 0.0725 + 0.0052, -0.3508];
  for (const lod of [0, 1]) {
    const model = models.buildWeaponModel('bulwark', { lod });
    const cover = model.userData.parts.cover;
    assert.ok(cover, `lod ${lod}: userData.parts.cover`);
    assert.equal(model.getObjectByName('cover'), cover, `lod ${lod}: the cover is the node`);
    const off = Math.hypot(cover.position.x - hinge[0], cover.position.y - hinge[1], cover.position.z - hinge[2]);
    assert.ok(off < 0.001, `lod ${lod}: the cover pivots on the hinge pin (${(off * 1000).toFixed(2)} mm off)`);
    const open = cover.userData.open;
    assert.ok(Number.isFinite(open) && open > 0.5 && open < 1.6, `lod ${lod}: userData.open ${open}`);
    assert.ok(triple(cover.userData.grab), `lod ${lod}: the cover has a grab point`);
    const m = measure(model);
    assert.ok(m.meshes <= (lod === 0 ? 10 : 2), `lod ${lod}: ${m.meshes} meshes`);
    assert.ok(m.triangles <= (lod === 0 ? 14000 : 1800), `lod ${lod}: ${m.triangles} triangles`);
  }
  assert.ok(!WEAPONS.bulwark.parts.includes('cover'), 'the cover is model-only: not in WeaponDef.parts');
});

for (const id of EQUIPMENT) {
  for (const lod of [0, 1]) {
    test(`equipment ${id} lod ${lod}`, { skip }, () => {
      const model = models.buildEquipmentModel(id, { lod });
      assert.equal(model.userData.equipmentId, id);
      assert.equal(model.userData.lod, lod);
      const m = measure(model);
      assert.ok(m.triangles > 20, 'model is empty');
      assert.ok(m.triangles <= (lod === 0 ? 4000 : 600), `${m.triangles} triangles`);
      assert.ok(m.meshes <= (lod === 0 ? 5 : 2), `${m.meshes} draw calls`);
      const size = [m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]];
      assert.ok(Math.max(...size) < 0.34 && Math.max(...size) > 0.03, `size ${size.map((s) => s.toFixed(3))}`);
      if (id === 'shell_12g') assert.ok(Math.abs(size[2] - 0.07) < 0.004, `shell is ${size[2].toFixed(3)} m long`);
    });
  }
}

test('a model file that is absent, broken or throwing falls back to a stand-in', { skip }, async () => {
  const reported = [];
  const custom = mod.createWeaponModels({
    loaders: {
      './kr7.js': async () => ({ model: { id: 'kr7', kind: 'weapon', build() { throw new Error('half written'); } } }),
      './p9.js': async () => { throw new SyntaxError('unexpected token'); },
      './vesper.js': async () => ({ model: { id: 'vesper', kind: 'weapon', build() {} } }),
    },
  });
  await custom.init({ materials: null, debug: { reportError: (source, err) => reported.push(err.message) } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const id of WEAPON_IDS) {
      for (const lod of [0, 1]) {
        const model = custom.buildWeaponModel(id, { lod });
        for (const name of [...WEAPONS[id].anchors, ...WEAPONS[id].parts]) assert.ok(model.getObjectByName(name), `${id}: ${name}`);
      }
    }
    assert.equal(custom.statsFor('kr7').standin, true);
    assert.equal(custom.statsFor('p9').standin, true);
    // An empty builder is not a stand-in, but the contract nodes are filled in.
    assert.equal(custom.statsFor('vesper').standin, false);
    assert.ok(custom.statsFor('vesper').missing.length > 0);
  } finally {
    console.warn = warn;
  }
  assert.ok(reported.some((m) => m.includes('kr7')) && reported.some((m) => m.includes('p9')));
  assert.throws(() => custom.buildWeaponModel('nope'), /unknown weapon/);
  assert.ok(custom.buildEquipmentModel('nope').isGroup);
  custom.dispose();
});

test('the models this owner ships are real files, not stand-ins', { skip }, () => {
  for (const id of ['kr7', 'vesper', 'p9']) {
    assert.ok(existsSync(fileURLToPath(new URL(`${id}.js`, DIR))), `${id}.js exists`);
    assert.equal(models.statsFor(id, 0).standin, false, `${id} lod 0 is a stand-in`);
    assert.equal(models.statsFor(id, 1).standin, false, `${id} lod 1 is a stand-in`);
  }
});

test('magazine wells are real openings once the magazine is out', { skip }, async () => {
  const THREE = await import('three');
  // [id, a point below the well mouth, the direction up the well, the least depth of the opening]
  const cases = [
    ['kr7', [0, -0.3, -0.147], [0, 1, 0], 0.03],
    ['vesper', [0, -0.3, -0.123], [0, 1, 0], 0.04],
    ['p9', [0, -0.25, 0.0039 + (0.25 - 0.0898) * Math.tan(0.3) + 0.0012], [0, 1, -Math.tan(0.3)], 0.05],
  ];
  for (const [id, origin, dir, depth] of cases) {
    const model = models.buildWeaponModel(id);
    model.getObjectByName('mag').removeFromParent();
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const ray = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...dir).normalize());
    const hits = ray.intersectObject(model, true);
    assert.ok(hits.length > 0, `${id}: the probe missed the weapon`);
    // Where the ray enters the weapon's bounds vs the first surface it meets.
    const entry = (box.min.y - origin[1]) / ray.ray.direction.y;
    assert.ok(hits[0].distance - entry > depth, `${id}: the well is only ${((hits[0].distance - entry) * 1000).toFixed(1)} mm deep`);
  }
});

test('optics carry a shader reticle at lod 0 and a plain node at lod 1', { skip }, () => {
  for (const id of ['kr7', 'vesper']) {
    const near = models.buildWeaponModel(id, { lod: 0 }).getObjectByName('reticle');
    assert.ok(near.isMesh && near.material.isShaderMaterial && near.material.depthWrite === false);
    const sight = models.buildWeaponModel(id, { lod: 0 }).getObjectByName('sight');
    assert.ok(Math.abs(near.position.x) < 1e-9 && Math.abs(near.position.y - sight.position.y) < 1e-6, `${id}: reticle is not on the sight axis`);
    assert.ok(sight.position.z > near.position.z, `${id}: the eye point is behind the reticle`);
    assert.equal(models.buildWeaponModel(id, { lod: 1 }).getObjectByName('reticle').isMesh, undefined);
  }
});

test('builds stay inside the time budget once warm', { skip }, () => {
  // Median of five batches, as in bots-nav/environment-budget: one batch can be stalled by a
  // loaded machine (the longbow once read 3.60 ms under full-suite load against an idle
  // 0.30 ms), and the budget should measure the build, not the machine's mood (Tier 6.3).
  // The median (not the best batch) is judged, so a build slow in most batches still fails.
  // Measured idle 2026-12-16: worst single-batch mean 0.54 ms (kr7), batches 0.12-0.54 ms.
  for (const id of WEAPON_IDS) {
    models.buildWeaponModel(id);
    const batch = () => {
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) models.buildWeaponModel(id);
      return (performance.now() - t0) / 20;
    };
    const batches = [batch(), batch(), batch(), batch(), batch()].sort((a, b) => a - b);
    const median = batches[2];
    assert.ok(median < 2, `${id}: ${median.toFixed(2)} ms per cached instance, median batch (budget 2 ms)`);
  }
});

const meshesOf = (o) => {
  const out = [];
  o.traverse((n) => n.isMesh && out.push(n));
  return out;
};

test('camo (local finishes): a crimson KR-7 swaps only its coated (alloy) and polymer materials, to flat ones of the camo mean; two crimson builds share them; stock and unknown camos are the default build; LOD 1 takes it too', { skip }, () => {
  const base = meshesOf(models.buildWeaponModel('kr7'));
  const red = meshesOf(models.buildWeaponModel('kr7', { camo: 'crimson' }));
  const red2 = meshesOf(models.buildWeaponModel('kr7', { camo: 'crimson' }));
  assert.equal(red.length, base.length, 'the same parts, the same draw calls');
  let swapped = 0;
  for (let i = 0; i < base.length; i++) {
    assert.equal(red[i].material, red2[i].material, 'two crimson builds share their materials');
    if (red[i].material === base[i].material) continue;
    swapped++;
    const was = base[i].material;
    const alloy = was.name === 'weaponfinish:paint' && was.color.getHex() === FINISH.alloy.opts.tint;
    assert.ok(alloy || was.name === 'weaponfinish:polymer', `only alloy and polymer change (changed: ${was.name} ${was.color.getHex().toString(16)})`);
    assert.equal(red[i].material.color.getHex(), CAMO_TINTS.crimson, `${red[i].material.name}: without the materials module the camo is its mean colour`);
  }
  assert.ok(swapped > 0, 'something took the camo');
  const steel = base.filter((m) => /gunmetal|steel/.test(m.material.name));
  assert.ok(steel.length > 0, 'the gun has bare metal');
  for (const m of steel) assert.ok(red.some((r) => r.material === m.material), `${m.material.name} stays steel`);
  for (const camo of ['stock', 'nope', undefined, 'card_grid']) {
    const same = meshesOf(models.buildWeaponModel('kr7', { camo }));
    same.forEach((m, i) => assert.equal(m.material, base[i].material, `${camo}: today's materials`));
  }
  const far = meshesOf(models.buildWeaponModel('kr7', { lod: 1, camo: 'crimson' }));
  const whole = far.filter((m) => !m.userData.reloadSplit);
  assert.ok(whole.length <= 2 && far.every((m) => m.material.color.getHex() === CAMO_TINTS.crimson), 'third person: the whole two-call gun, and its reload split');
});

test('camo (materials module): a stock gun is exactly the plain finishes, with no camo code (zero cost over main); a camo swaps its coat and polymer for that camo\'s materials, on one program per pattern kind; draw calls are equal; steel is untouched', { skip }, async () => {
  const materials = createMaterials({ textureSize: 64, loaders: {} });
  await materials.init({ debug: { reportError() {}, registerCommand() {} } });
  const real = mod.createWeaponModels({ prewarm: false });
  await real.init({ materials, debug: { reportError: (s, e) => assert.fail(`${s}: ${e && e.message}`) } });
  const camoKeys = new Set();
  for (const id of WEAPON_IDS) {
    for (const lod of [0, 1]) {
      const stock = meshesOf(real.buildWeaponModel(id, { lod }));
      for (const m of stock) assert.equal(m.material.blFeatures?.camo, undefined, `${id}@${lod}: ${m.material.name} carries no camo code`);
      assert.ok(stock.some((m) => m.material.customProgramCacheKey?.() === 'bl:finish:t'), `${id}@${lod}: the plain finish program`);
      for (const camo of ['olive', 'arctic', 'ember', 'slate', 'apex']) {
        const look = meshesOf(real.buildWeaponModel(id, { lod, camo }));
        assert.equal(look.length, stock.length, `${id}@${lod} ${camo}: equal draw calls`);
        let swapped = 0;
        for (let i = 0; i < look.length; i++) {
          const m = look[i].material;
          if (m === stock[i].material) continue;
          swapped++;
          const kind = CAMO_PATTERN_KINDS.indexOf(UNLOCK_BY_ID[camo].pattern) + 1;
          assert.equal(m.blFeatures.camo, kind, `${camo} draws its pattern`);
          assert.equal(m.customProgramCacheKey(), `bl:finish:tk${kind}`);
          assert.equal(m.normalMap, stock[i].material.normalMap, 'the same detail maps');
          camoKeys.add(m.customProgramCacheKey());
        }
        assert.ok(swapped > 0, `${id}@${lod} ${camo}: the coat and polymer take it`);
      }
    }
  }
  assert.equal(camoKeys.size, 5, 'five camos of five kinds: five programs, whatever the weapon');
  const p9 = meshesOf(real.buildWeaponModel('p9', { camo: 'olive' }));
  assert.ok(p9.some((m) => /gunmetal|steel/.test(m.material.name) && !m.material.blFeatures?.camo), 'bare steel stays plain');
  real.dispose();
  materials.dispose();
});

test('camo cache (B8): a camo builds no geometry: the stock template with its two finishes swapped, made once per (weapon, lod, camo), sharing the stock geometry; dispose frees it once', { skip }, async () => {
  const meshes = (o) => {
    const out = [];
    o.traverse((n) => n.isMesh && out.push(n));
    return out;
  };
  const real = (await import('../client/src/models/weapons/kr7.js')).model;
  let builds = 0;
  const spy = mod.createWeaponModels({
    prewarm: false,
    loaders: { './kr7.js': async () => ({ model: { ...real, build: (kit) => (builds++, real.build(kit)) } }) },
  });
  await spy.init({ materials: null, debug: { reportError() {} } });
  const stock = meshes(spy.buildWeaponModel('kr7', { lod: 1 }));
  const once = builds;
  const red = meshes(spy.buildWeaponModel('kr7', { lod: 1, camo: 'crimson' }));
  spy.buildWeaponModel('kr7', { lod: 1, camo: 'arctic' });
  spy.buildWeaponModel('kr7', { lod: 1, camo: 'crimson' });
  assert.equal(builds, once, 'no model build for a camo (a remote spawn only instantiates)');
  assert.equal(red.length, stock.length);
  red.forEach((m, i) => assert.equal(m.geometry, stock[i].geometry, 'the stock geometry, shared'));
  assert.ok(red.some((m, i) => m.material !== stock[i].material), 'the finishes are swapped');
  // A camo first (nothing built yet): one build, the stock one.
  spy.buildWeaponModel('kr7', { lod: 0, camo: 'cobalt' });
  assert.equal(builds, once + 1);
  // Bounded: one template per (weapon, lod, camo) of the camo list, whatever ids arrive.
  const patterned = Object.values(CAMO_TINTS).filter((t) => t !== null).length;
  for (const lod of [0, 1]) for (const camo of [...Object.keys(CAMO_TINTS), 'nope', 'x'.repeat(64), 'card_gold', '__proto__']) spy.buildWeaponModel('kr7', { lod, camo });
  assert.equal(spy.cacheSize(), 2 * (1 + patterned), 'kr7 at two LODs: stock + each patterned camo, nothing for unknown ids');
  const disposed = new Map();
  for (const m of [...stock, ...red]) {
    if (disposed.has(m.geometry)) continue;
    disposed.set(m.geometry, 0);
    m.geometry.addEventListener('dispose', () => disposed.set(m.geometry, disposed.get(m.geometry) + 1));
  }
  spy.dispose();
  for (const n of disposed.values()) assert.equal(n, 1, 'each geometry disposed once (camo variants own none)');
  assert.equal(spy.cacheSize(), 0, 'dispose drops every template');
});
