// The stage's depth of field (CONTRACT 9.4 setFocus): the post chain on a recording renderer.
// Off, the final pass is origin/main's program byte for byte and nothing else runs; on, a
// variant compiled at init runs behind a background-only blur chain of its own; a strength of
// 0 is off. No WebGL context is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { QUALITY, DETAIL, QUALITY_PRESETS } from '../client/src/render/quality.js';
import { createPost } from '../client/src/render/post.js';
import { createFocusEase, FOCUS_FADE_S } from '../client/src/render/focus.js';
import { createEngine } from '../client/src/render/index.js';

// SMAAPass (high, ultra) builds its lookup textures from images; Node has no Image.
globalThis.Image ??= class {};

/** sha256 of the final pass and the full-screen vertex shader at origin/main 35af083 (before the depth of field). */
const MAIN_FINAL = '2fe06b0b39b4e471dce1ae6022073972b209218b3fc377c0de734a5981217b07';
const MAIN_VERTEX = 'fd9841edca138a55a46a5cc4b6185e393fb08ca82fa91b0dba3ce0151464bd24';
const sha = (s) => createHash('sha256').update(s).digest('hex');

function postRenderer(hdr) {
  const log = [];
  const compiled = [];
  let current = null;
  return {
    log,
    compiled,
    autoClear: false,
    extensions: { has: (name) => hdr && (name === 'EXT_color_buffer_float' || name === 'EXT_color_buffer_half_float') },
    setRenderTarget(t) {
      current = t;
    },
    getRenderTarget: () => current,
    clear() {},
    setClearColor() {},
    getClearColor: (c) => c,
    getClearAlpha: () => 1,
    render(object) {
      log.push({ target: current, material: object.material });
    },
    compileAsync(group) {
      compiled.push({ target: current, materials: group.children.map((m) => m.material) });
      return Promise.resolve();
    },
  };
}

const LOOK = { exposure: 1, balance: new THREE.Vector3(1, 1, 1), contrast: 1, saturation: 1, splitTone: 0, vignette: 0.3 };
const fx = (over = {}) => ({ damage: 0, desaturation: 0, flash: 0, afterimage: 0, shock: 0, blur: 0, suppression: 0, capture: false, ...over });
const camera = new THREE.PerspectiveCamera(40, 1366 / 657, 0.05, 800);
const FOCUS = { distance: 5, range: 4, strength: 1 };
const isFinal = (e) => e.material?.name?.startsWith('engine-final');
const finalOf = (r) => r.log.filter(isFinal).at(-1).material;
const trace = (r) => r.log.map((e) => `${e.material?.name}>${e.target?.texture?.name ?? 'canvas'}`);

function setup(preset, hdr) {
  const r = postRenderer(hdr);
  const post = createPost(r);
  post.configure(QUALITY[preset], DETAIL[preset]);
  post.setSize(1366, 657);
  return { r, post };
}

/** The defines main's final pass has for this preset (post.js getFinalMaterial). */
function mainDefines(preset, hdr) {
  const p = QUALITY[preset];
  const d = DETAIL[preset];
  const defines = {};
  if (p.aa !== 'smaa') defines.AA_FXAA = '';
  if (hdr && p.ao && d.aoSlices > 0) defines.USE_AO = '';
  if (hdr && p.bloom && d.bloomMips > 0) defines.USE_BLOOM = '';
  if (p.grain) defines.USE_GRAIN = '';
  return defines;
}

test('depth of field off: every preset draws origin/main\'s final program byte for byte, and no pass of the depth of field', () => {
  for (const hdr of [true, false]) {
    for (const preset of QUALITY_PRESETS) {
      const { r, post } = setup(preset, hdr);
      post.render(camera, LOOK, fx(), 0);
      const m = finalOf(r);
      assert.equal(sha(m.fragmentShader), MAIN_FINAL, `${preset} hdr ${hdr}: the final fragment shader`);
      assert.equal(sha(m.vertexShader), MAIN_VERTEX);
      assert.deepEqual(m.defines, mainDefines(preset, hdr), `${preset} hdr ${hdr}: the defines`);
      assert.ok(!r.log.some((e) => /dof/.test(e.material?.name || '') || /dof/.test(e.target?.texture?.name || '')), `${preset}: zero cost off`);
      post.dispose();
    }
  }
});

test('depth of field on: a variant compiled at init, behind a background-only blur chain of its own; strength 0 and null draw exactly what off draws', async () => {
  for (const hdr of [true, false]) {
    for (const preset of QUALITY_PRESETS) {
      const at = `${preset} hdr ${hdr}`;
      const { r, post } = setup(preset, hdr);
      await post.precompile();
      const compiled = new Set(r.compiled.flatMap((c) => c.materials));
      post.render(camera, LOOK, fx(), 0);
      const off = trace(r);
      const offFinal = finalOf(r);

      r.log.length = 0;
      post.setFocus(FOCUS);
      post.render(camera, LOOK, fx(), 0);
      const dofDraws = r.log.filter((e) => /engine-dof/.test(e.target?.texture?.name || ''));
      assert.deepEqual(dofDraws.map((e) => [e.material.name, e.target.width, e.target.height]), [
        ['engine-dof-prefilter', 683, 328],
        ['engine-dof-down', 341, 164],
        ['engine-dof-down', 170, 82],
      ], `${at}: scene -> 1/2 (weighted by the circle of confusion) -> 1/4 -> 1/8`);
      for (const e of dofDraws) {
        assert.ok(compiled.has(e.material), `${at}: ${e.material.name} compiled at init`);
        assert.equal(e.target.texture.type, hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, `${at}: the scene's precision`);
      }
      const m = finalOf(r);
      assert.notEqual(m, offFinal);
      assert.ok(compiled.has(m), `${at}: the final variant ${m.name} was compiled at init`);
      assert.deepEqual(m.defines, offFinal.defines, `${at}: the same defines`);
      assert.notEqual(m.fragmentShader, offFinal.fragmentShader);
      assert.ok(m.fragmentShader.includes('focusCoc'));

      // The pause blur (the shell's, under panels and after a match) still has soft[2] to itself.
      r.log.length = 0;
      post.render(camera, LOOK, fx({ blur: 1 }), 0);
      const soft2 = r.log.find((e) => e.target?.texture?.name === 'engine-soft-2');
      assert.ok(soft2, `${at}: the pause blur runs`);
      assert.equal(finalOf(r).uniforms.tBlur.value, soft2.target.texture, `${at}: and the final pass reads it`);
      assert.ok(r.log.some((e) => e.target?.texture?.name === 'engine-dof-2'), `${at}: alongside the depth of field`);

      for (const none of [{ ...FOCUS, strength: 0 }, null]) {
        r.log.length = 0;
        post.setFocus(none);
        post.render(camera, LOOK, fx(), 0);
        assert.deepEqual(trace(r), off, `${at}: ${JSON.stringify(none)} draws what off draws`);
        assert.equal(finalOf(r), offFinal);
      }
      post.dispose();
    }
  }
});

test('precompiling every preset\'s final pass leaves no SMAA target allocated on a preset without SMAA', async () => {
  for (const hdr of [true, false]) {
    for (const preset of QUALITY_PRESETS) {
      const { r, post } = setup(preset, hdr);
      const pending = post.precompile();
      const ldrCompiles = r.compiled.filter((c) => c.target?.texture?.name === 'engine-ldr');
      let freed = 0;
      for (const c of ldrCompiles) c.target.addEventListener('dispose', () => (freed += 1));
      await pending;
      const smaa = QUALITY[preset].aa === 'smaa';
      if (hdr) assert.equal(ldrCompiles.length, 0, `${preset}: an HDR GPU compiles the SMAA input pass against an HDR target of the same output (as main did)`);
      else if (!smaa) assert.ok(ldrCompiles.length > 0 && freed >= 1, `${preset}: the 8-bit SMAA input target bound for the compile is freed again`);
      else assert.equal(freed, 0, `${preset}: an SMAA preset keeps it`);
      post.dispose();
    }
  }
});

test('depth of field: its targets are freed when it goes off and come back when it is on again', () => {
  const { r, post } = setup('medium', true);
  post.setFocus(FOCUS);
  post.render(camera, LOOK, fx(), 0);
  const targets = [...new Set(r.log.map((e) => e.target).filter((t) => /engine-dof/.test(t?.texture?.name || '')))];
  assert.equal(targets.length, 3);
  let freed = 0;
  for (const t of targets) t.addEventListener('dispose', () => (freed += 1));
  post.setFocus({ ...FOCUS, distance: 7 });
  post.render(camera, LOOK, fx(), 0);
  assert.equal(freed, 0, 'a change of focus keeps them');
  post.setFocus(null);
  post.render(camera, LOOK, fx(), 0);
  assert.equal(freed, 3, 'off: the memory goes back');
  r.log.length = 0;
  post.setFocus(FOCUS);
  post.render(camera, LOOK, fx(), 0);
  assert.equal(r.log.filter((e) => targets.includes(e.target)).length, 3, 'on again: the same targets, reallocated on use');
  post.dispose();
});

test('focus ease: in and out over FOCUS_FADE_S, the distance follows without popping, junk is no focus', () => {
  const ease = createFocusEase();
  assert.equal(ease.update(0.016), null, 'nothing set: off');
  ease.set({ distance: 5, range: 3, strength: 0.8 });
  let f = ease.update(FOCUS_FADE_S / 2);
  assert.ok(f && Math.abs(f.strength - 0.4) < 1e-9, `half way in: ${f?.strength}`);
  assert.deepEqual([f.distance, f.range], [5, 3], 'coming from off it takes the new distance at once');
  f = ease.update(FOCUS_FADE_S);
  assert.equal(f.strength, 0.8);
  // A new distance glides there; the strength stays.
  ease.set({ distance: 9, range: 3, strength: 0.8 });
  let last = 5;
  for (let i = 0; i < 120; i++) {
    f = ease.update(1 / 60);
    assert.ok(f.distance >= last && f.distance - last < 0.25, `no jump: ${last} -> ${f.distance}`);
    last = f.distance;
  }
  assert.ok(Math.abs(f.distance - 9) < 0.01, `arrived: ${f.distance}`);
  ease.set(null);
  f = ease.update(FOCUS_FADE_S / 4);
  assert.ok(Math.abs(f.strength - 0.6) < 1e-9, 'fading out at the same rate');
  assert.equal(ease.update(FOCUS_FADE_S), null, 'and then off');
  for (const junk of [{ distance: -1, range: 2, strength: 1 }, { distance: 5, range: 0, strength: 1 }, { distance: NaN, range: 2, strength: 1 }, { distance: 5, range: 2 }, 'near']) {
    ease.set(junk);
    assert.equal(ease.update(1), null, JSON.stringify(junk));
  }
  ease.set({ distance: 5, range: 2, strength: 0 });
  assert.equal(ease.update(1), null, 'strength 0 is off');
  ease.set({ distance: 5, range: 2, strength: 7 });
  assert.equal(ease.update(1).strength, 1, 'strength is held to 0..1');
});

test('engine.setFocus exists before init and never throws', () => {
  const engine = createEngine();
  assert.equal(typeof engine.setFocus, 'function');
  engine.setFocus({ distance: 5, range: 3, strength: 1 });
  engine.setFocus(null);
  engine.setFocus('junk');
});
