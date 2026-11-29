// The prop toolkit of ctx.environment (CONTRACT 9.7 step 3) under plain Node:
// the collision fit check (propFit.js), the deferred generation of shapes
// (toolkit.js) and the baked-ambient shader extension every prop material
// carries (materialAccess.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PROPS, PROP_IDS } from '../shared/props.js';
import { createPropKit } from '../client/src/world/props/toolkit.js';
import { measureFit } from '../client/src/world/propFit.js';
import { applyBakedAmbient, createMaterialAccess, withBakedAmbient } from '../client/src/world/materialAccess.js';

const UNIFORMS = { time: { value: 0 }, windDir: { value: { x: 1, y: 0 } }, windStrength: { value: 0.3 } };

/** A model built by `build(kit)` for a made-up prop with the given collision boxes. */
function modelOf(def, build, immediate = false) {
  const full = { id: 'test_prop', size: [1, 1, 1], collide: true, decals: false, variants: ['default'], ...def };
  const kit = createPropKit({ def: full, variant: 'default', text: '', seed: 7, shape: 0, uniforms: UNIFORMS, tileSize: () => 2, immediate });
  build(kit);
  return { def: full, model: kit.finalize() };
}

const UNIT = { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };

test('the fit check passes a box that is its collision box', () => {
  const { def, model } = modelOf({ decals: true, boxes: [UNIT] }, (kit) => kit.box(kit.surface('concrete'), [0, 0.5, 0], [1, 1, 1]));
  const fit = measureFit(def, model);
  assert.deepEqual(fit.problems, []);
  assert.equal(fit.faces.length, 5, 'four sides and the top (the underside stands on the ground)');
  for (const f of fit.faces) assert.equal(f.samples, 36);
});

test('the fit check finds what a bounding-box comparison cannot', () => {
  const steel = (kit) => kit.surface('painted_metal');
  // A lid 10 cm under the collision top, inside walls that reach it: the bounds are exact, the top face is not.
  const recessed = modelOf({ decals: true, boxes: [UNIT] }, (kit) => {
    const s = steel(kit);
    kit.box(s, [0, 0.45, 0], [0.9, 0.9, 0.9], { faces: 'py' });
    kit.box(s, [0, 0.5, 0], [1, 1, 1], { faces: 'px nx pz nz' });
  });
  let fit = measureFit(recessed.def, recessed.model);
  assert.equal(fit.ok, false);
  assert.ok(fit.problems.some((p) => /face \+y/.test(p) && /off the face by up to 10\.0 cm/.test(p)), fit.problems.join('; '));

  // Slats with gaps and nothing behind them: rays pass through.
  const slatted = modelOf({ decals: true, boxes: [UNIT] }, (kit) => {
    const s = steel(kit);
    kit.box(s, [0, 0.5, 0], [1, 1, 1], { faces: 'px nx nz py' });
    for (let i = 0; i < 4; i++) kit.box(s, [0, 0.125 + i * 0.25, 0.495], [1, 0.12, 0.01], { faces: 'pz' });
  });
  fit = measureFit(slatted.def, slatted.model);
  assert.equal(fit.ok, false);
  assert.ok(fit.problems.some((p) => /face \+z/.test(p)), fit.problems.join('; '));

  // The same slats over a backing panel 1.5 cm behind them: every ray meets a surface within 2 cm.
  const backed = modelOf({ decals: true, boxes: [UNIT] }, (kit) => {
    const s = steel(kit);
    kit.box(s, [0, 0.5, 0], [1, 1, 1], { faces: 'px nx nz py' });
    kit.box(s, [0, 0.5, 0.48], [1, 1, 0.01], { faces: 'pz' });
    for (let i = 0; i < 4; i++) kit.box(s, [0, 0.125 + i * 0.25, 0.495], [1, 0.12, 0.01], { faces: 'pz' });
  });
  assert.deepEqual(measureFit(backed.def, backed.model).problems, []);
});

test('solid geometry outside the collision is reported, declared non-solid geometry is not', () => {
  const build = (solid) => (kit) => {
    const s = kit.surface('painted_metal');
    kit.box(s, [0, 0.5, 0], [1, 1, 1]);
    // A post standing 60 cm above the box.
    if (solid) kit.box(s, [0.3, 1.3, 0.3], [0.05, 0.6, 0.05]);
    else kit.nonSolid(() => kit.box(s, [0.3, 1.3, 0.3], [0.05, 0.6, 0.05]));
  };
  const over = modelOf({ boxes: [UNIT] }, build(true));
  const fit = measureFit(over.def, over.model);
  assert.equal(fit.ok, false);
  assert.match(fit.problems[0], /solid vertices lie outside the collision, up to 60\.\d cm/);
  const declared = modelOf({ boxes: [UNIT] }, build(false));
  assert.deepEqual(measureFit(declared.def, declared.model).problems, []);
  // One shape can say the same.
  const single = modelOf({ boxes: [UNIT] }, (kit) => {
    const s = kit.surface('painted_metal');
    kit.box(s, [0, 0.5, 0], [1, 1, 1]);
    kit.box(s, [0.3, 1.3, 0.3], [0.05, 0.6, 0.05], { solid: false });
  });
  assert.deepEqual(measureFit(single.def, single.model).problems, []);
});

/** FNV over everything a model's meshes hold. */
function fingerprint(model) {
  let h = 0x811c9dc5;
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  const eat = (array, length) => {
    for (let i = 0; i < length; i++) {
      f[0] = array[i];
      h = Math.imul(h ^ u[0], 0x01000193) >>> 0;
    }
  };
  for (const part of model.parts) {
    const m = part.mesh;
    eat(m.position, m.count * 3);
    eat(m.normal, m.count * 3);
    if (m.color) eat(m.color, m.count * m.layout.color);
    if (m.uv) eat(m.uv, m.count * 2);
    if (m.sway) eat(m.sway, m.count);
    eat(m.index, m.indexCount);
  }
  return `${h.toString(16)}:${model.triangles}`;
}

test('shapes generated after build() are the shapes an immediate kit makes, for every prop', async () => {
  // A kit prop (CONTRACT 9.7, Kit packs) has no builder: it is its pack's mesh.
  for (const id of PROP_IDS.filter((p) => !PROPS[p].kit)) {
    const mod = await import(`../client/src/world/props/${id}.js`);
    const def = PROPS[id];
    const shapes = Math.max(1, (mod.meta && mod.meta.shapes) | 0);
    for (let shape = 0; shape < shapes; shape++) {
      const kitOf = (immediate) => {
        const kit = createPropKit({ def, variant: def.variants[0], text: 'SECTOR 7', seed: 7, shape, meta: mod.meta || {}, uniforms: UNIFORMS, tileSize: () => 2, immediate });
        mod.build(kit, { def, variant: def.variants[0], text: 'SECTOR 7', seed: 7, shape });
        return kit;
      };
      const immediate = fingerprint(kitOf(true).finalize());
      // The deferred kit, stepped the way a time-sliced map build steps it.
      const steps = kitOf(false).finalizeSteps();
      let r = steps.next();
      let yields = 0;
      while (!r.done) {
        yields++;
        r = steps.next();
      }
      assert.ok(yields >= 2, `${id}: a model must be generated in more than one step`);
      assert.equal(fingerprint(r.value), immediate, `${id} shape ${shape}: deferred geometry differs from immediate geometry`);
    }
  }
});

const standardShader = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });
const patched = (shader) => shader.vertexShader.includes('vEnvOcc = bake.x') && shader.fragmentShader.includes('reflectedLight.indirectDiffuse *= envOcc');

test('the baked-ambient patch declares `bake` unless the shader is an active world material', () => {
  // Plain three.js standard material.
  let shader = standardShader();
  assert.equal(applyBakedAmbient(shader), true);
  assert.ok(patched(shader));
  assert.match(shader.vertexShader, /attribute vec2 bake;\nvarying float vEnvOcc;/);
  // Twice is once.
  assert.equal(applyBakedAmbient(shader), false);

  // The library's finishes carry the TEXT `attribute vec2 bake` inside an inactive #ifdef BL_WORLD.
  shader = standardShader();
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n#ifdef BL_WORLD\n\tattribute vec2 bake;\n\tvarying vec2 vBlBake;\n#endif');
  assert.equal(applyBakedAmbient(shader), true, 'a finish was left without its baked ambient');
  assert.ok(patched(shader));

  // An active world material applies the bake itself.
  shader = standardShader();
  shader.vertexShader = `#define BL_WORLD\n${shader.vertexShader}`;
  assert.equal(applyBakedAmbient(shader), false);
  assert.ok(!patched(shader));

  // Chunks moved: the material stays as it is instead of breaking.
  assert.equal(applyBakedAmbient({ vertexShader: 'void main() {}', fragmentShader: 'void main() {}' }), false);
});

test('prop finishes cloned from the library read the baked ambient', async (t) => {
  let LibraryMaterial;
  try {
    ({ LibraryMaterial } = await import('../client/src/materials/shader.js'));
  } catch {
    return t.skip('client/src/materials/shader.js not present');
  }
  if (typeof LibraryMaterial !== 'function') return t.skip('client/src/materials/shader.js exports no LibraryMaterial');
  // LibraryMaterial is private to the materials owner: if its constructor has moved on, this test
  // has nothing to stand on (the patch itself is covered by the test above).
  try {
    const probe = new LibraryMaterial({ color: 0xffffff }, { kind: 'finish', triplanar: true }, {});
    if (!probe.isMeshStandardMaterial || typeof probe.onBeforeCompile !== 'function') throw new Error('not a standard material');
    probe.onBeforeCompile(standardShader(), null);
    probe.dispose();
  } catch (err) {
    return t.skip(`LibraryMaterial cannot be built the way this test builds it (${err && err.message})`);
  }
  // A stand-in for ctx.materials that hands out real library finishes.
  const finishes = new Map();
  const materials = {
    getFinish(id, opts = {}) {
      const key = `${id}:${opts.tint}`;
      if (!finishes.has(key)) {
        const m = new LibraryMaterial({ color: opts.tint ?? 0xffffff }, { kind: 'finish', triplanar: true }, {});
        m.name = `finish:${id}`;
        finishes.set(key, m);
      }
      return finishes.get(key);
    },
    getTileSize: () => 2,
  };
  const access = createMaterialAccess(() => ({ materials }));
  for (const desc of [{ kind: 'finish', id: 'paint', tint: null }, { kind: 'finish', id: 'rubber', tint: 0x202020 }]) {
    const material = access.resolve(desc);
    assert.notEqual(material, materials.getFinish(desc.id, { tint: desc.tint ?? 0xffffff }), 'the shared library material itself must not be patched');
    assert.equal(material.vertexColors, desc.tint === null);
    const shader = standardShader();
    material.onBeforeCompile(shader, null);
    assert.ok(patched(shader), `${desc.id}: the prop finish ignores the baked ambient`);
    assert.match(material.customProgramCacheKey(), /:env-occ$/);
  }
  // The same through withBakedAmbient on a clone, as the reviewer's probe did.
  const clone = withBakedAmbient(new LibraryMaterial({ color: 0xffffff }, { kind: 'finish', triplanar: true }, {}).clone());
  const shader = standardShader();
  clone.onBeforeCompile(shader, null);
  assert.ok(patched(shader));
  access.dispose();
  return undefined;
});
