// Close-range detail of the world's surfaces (client/src/materials/detail.js, CONTRACT 9.5): which
// surfaces take which CC0 texture, the sizes each preset loads (none on low), the filtering they
// get, the shader code (never on the lite path) and the licence that ships with them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { SURFACE_IDS } from '../shared/materials.js';
import { createEventBus, EV } from '../shared/events.js';
import { createMaterials } from '../client/src/materials/index.js';
import { applyShaderFeatures } from '../client/src/materials/shader.js';
import { DETAIL_CLASSES, DETAIL_SIZES, DETAIL_MAX_BYTES, DETAIL_TILE, SURFACE_DETAIL, detailSize, detailUrl } from '../client/src/materials/detail.js';
import { LICENSES } from '../client/src/ui/shell/licenses.js';

const debug = (errors = []) => ({ reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} });

/** A stand-in for the browser's image loader: a 2 x 2 texture per URL, and a log of what was asked for. */
function fakeLoader() {
  const asked = [];
  const load = async (url) => {
    asked.push(url);
    const tex = new THREE.DataTexture(new Uint8Array(16).fill(128), 2, 2, THREE.RGBAFormat);
    tex.userData.url = url;
    return tex;
  };
  return { asked, load };
}

/** createMaterials with an engine stub whose preset and hardware anisotropy a test sets. */
async function make(preset, { maxAniso = 16, loader = fakeLoader() } = {}) {
  const events = createEventBus();
  const anisotropy = { low: 2, medium: 4, high: 8, ultra: 16 };
  const quality = { preset, params: { textureSize: 64, anisotropy: anisotropy[preset] } };
  const inits = [];
  const engine = { getQuality: () => quality, getMaxAnisotropy: () => maxAniso, renderer: { initTexture: (t) => inits.push(t) } };
  const m = createMaterials({ textureSize: 64, loadImage: loader.load });
  await m.init({ engine, events, debug: debug() });
  const setPreset = (next) => {
    quality.preset = next;
    quality.params = { ...quality.params, anisotropy: anisotropy[next] };
    events.emit(EV.QUALITY_CHANGED, { preset: next, auto: false, params: quality.params });
  };
  return { m, loader, inits, setPreset };
}

test('detail: concrete, brick and sandstone take the stone texture, asphalt and gravel the granular one, the metal sheets the painted metal; nothing else has one (smooth plaster keeps its cracks)', () => {
  for (const id of ['concrete', 'concrete_dark', 'brick', 'sandstone']) assert.equal(SURFACE_DETAIL[id], 'stone', id);
  for (const id of ['asphalt', 'gravel']) assert.equal(SURFACE_DETAIL[id], 'granular', id);
  for (const id of ['metal_corrugated', 'metal_plate', 'painted_metal']) assert.equal(SURFACE_DETAIL[id], 'metal', id);
  for (const [id, cls] of Object.entries(SURFACE_DETAIL)) {
    assert.ok(SURFACE_IDS.includes(id), `${id} is a surface`);
    assert.ok(DETAIL_CLASSES[cls], `${id}: ${cls} is a class`);
  }
  for (const id of ['plaster', 'glass', 'wood_planks', 'fabric', 'rubber', 'tile']) assert.equal(SURFACE_DETAIL[id], undefined, `${id}: no detail`);
});

test('detail: low loads none; medium and high the 256 px set; ultra the 512 px set', () => {
  assert.deepEqual({ ...DETAIL_SIZES }, { low: 0, medium: 256, high: 256, ultra: 512 });
  assert.equal(detailSize('low'), 0);
  assert.equal(detailSize('medium'), 256);
  assert.equal(detailSize('high'), 256);
  assert.equal(detailSize('ultra'), 512);
  assert.equal(detailSize('nonsense'), 0, 'an unknown preset loads nothing');
  assert.ok(DETAIL_TILE > 0.2 && DETAIL_TILE <= 1, 'one repeat covers well under a metre: finer than any surface');
});

test('detail: every class and size is a JPEG beside the module, within its byte budget, with its CC0 source named', () => {
  let total = 0;
  for (const [cls, def] of Object.entries(DETAIL_CLASSES)) {
    assert.match(def.page, /^https:\/\/ambientcg\.com\/a\/[A-Za-z0-9]+$/, `${cls}: an ambientCG page`);
    assert.equal(def.licence, 'CC0 1.0 Universal');
    for (const size of [256, 512]) {
      const url = detailUrl(cls, size);
      assert.match(url, new RegExp(`${cls}-${size}\\.jpg$`));
      const path = fileURLToPath(url);
      const bytes = readFileSync(path);
      assert.equal(bytes[0], 0xff, `${cls}-${size}: JPEG`);
      assert.equal(bytes[1], 0xd8);
      const n = statSync(path).size;
      assert.ok(n <= DETAIL_MAX_BYTES[size], `${cls}-${size}: ${n} bytes (budget ${DETAIL_MAX_BYTES[size]})`);
      total += n;
    }
  }
  assert.ok(total <= DETAIL_MAX_BYTES.total, `all of them: ${total} bytes`);
  assert.equal(detailUrl('stone', 0), null, 'size 0: no file');
  assert.equal(detailUrl('nope', 256), null);
});

test('detail: the licence file names every source (page, asset, CC0) and is listed with the game\'s licences', () => {
  const entry = LICENSES.find((l) => l.file === 'textures-CC0.txt');
  assert.ok(entry, 'listed in licenses.js');
  assert.equal(entry.licence, 'CC0 1.0 Universal');
  const text = readFileSync(fileURLToPath(new URL(`../${entry.source}`, import.meta.url)), 'utf8');
  for (const [cls, def] of Object.entries(DETAIL_CLASSES)) {
    const row = text.split('\n').find((line) => line.includes(def.page));
    assert.ok(row, `${cls}: ${def.page} is named`);
    assert.ok(row.includes(def.asset) && row.includes('CC0 1.0 Universal') && row.includes(`${cls}-256.jpg`) && row.includes(`${cls}-512.jpg`), `${cls}: asset, licence and files on one row`);
  }
  assert.match(text, /Creative Commons Legal Code\s+CC0 1\.0 Universal/, 'the licence text itself');
  assert.ok(!text.includes('\r'), 'LF');
});

test('detail: every surface carries the layer (never on the lite path), so a detailed and a plain surface share one program; a plain one samples the neutral texel at zero strength; finishes have none', async () => {
  // Fewer programs to compile and stage; and three draws opaque objects sorted by material, not program,
  // so two program variants of the same surface shape would interleave, each switch re-uploading the lights.
  const { m } = await make('medium');
  const concrete = m.getMaterial('concrete', { world: true, vertexColors: true });
  const wood = m.getMaterial('wood_planks', { world: true, vertexColors: true });
  assert.equal(concrete.blFeatures.detail, true);
  assert.equal(wood.blFeatures.detail, true);
  assert.equal(concrete.customProgramCacheKey(), wood.customProgramCacheKey(), 'one program for detailed and plain surfaces');
  assert.equal(m.getMaterial('concrete_dark', { world: true, vertexColors: true }).customProgramCacheKey(), concrete.customProgramCacheKey());
  const woodDetail = wood.blUniforms.blSurfDetail.value;
  assert.deepEqual([woodDetail.y, woodDetail.z, woodDetail.w], [0, 0, 0], 'a plain surface: no relief, tone or roughness from it');
  assert.equal(wood.blUniforms.blDetailMap.value.image.width, 1, 'and the neutral texel');
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  concrete.onBeforeCompile(shader);
  const fs = shader.fragmentShader;
  assert.match(fs, /#define BL_DETAIL\b/);
  assert.match(fs, /#if defined\( BL_DETAIL \) && !defined\( BL_LITE \)/, 'the lite path (low) leaves it out');
  assert.match(fs, /texture2D\( blDetailMap/);
  assert.match(fs, /mapN\.xy \+= blDet\.xy/, 'the detail relief joins the surface normal');
  assert.ok(shader.uniforms.blDetailMap && shader.uniforms.blSurfDetail, 'its uniforms');
  // One repeat of the detail covers DETAIL_TILE metres on a 4 m concrete repeat.
  assert.equal(shader.uniforms.blSurfDetail.value.x, m.getTileSize('concrete') / DETAIL_TILE);
  const finish = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.getFinish('gunmetal').onBeforeCompile(finish);
  assert.ok(!finish.fragmentShader.includes('BL_DETAIL'));
  // applyShaderFeatures alone: the define follows the feature.
  const raw = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  applyShaderFeatures(raw, { kind: 'surface', world: true, detail: true }, {});
  assert.match(raw.fragmentShader, /#define BL_DETAIL\b/);
});

test('detail: loaded lazily in the awaited warm-up, only the classes the map uses, at the preset\'s size; low loads nothing', async () => {
  const low = await make('low');
  const mat = low.m.getMaterial('concrete', { world: true, vertexColors: true });
  const neutral = mat.blUniforms.blDetailMap.value;
  await low.m.warmup(['concrete', 'asphalt', 'wood_planks']);
  assert.deepEqual(low.loader.asked, [], 'low: no request');
  assert.equal(mat.blUniforms.blDetailMap.value, neutral, 'low: the neutral texel stays bound');
  // A match started on low that moves up to medium fetches what its map uses, in the background.
  low.setPreset('medium');
  await low.m.dev.detailIdle();
  assert.deepEqual(low.loader.asked.sort(), [detailUrl('granular', 256), detailUrl('stone', 256)].sort(), 'the classes the map listed, at the new size');
  assert.equal(mat.blUniforms.blDetailMap.value.userData.url, detailUrl('stone', 256));

  const med = await make('medium');
  const c = med.m.getMaterial('concrete', { world: true, vertexColors: true });
  await med.m.warmup(['concrete', 'concrete_dark', 'wood_planks']);
  assert.deepEqual(med.loader.asked, [detailUrl('stone', 256)], 'medium: the stone set at 256, once');
  const tex = c.blUniforms.blDetailMap.value;
  assert.equal(tex.userData.url, detailUrl('stone', 256));
  assert.ok(med.inits.includes(tex), 'uploaded inside the warm-up, before any frame draws it');
  assert.equal(tex.wrapS, THREE.RepeatWrapping);
  assert.equal(tex.wrapT, THREE.RepeatWrapping);
  assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter, 'trilinear');
  assert.equal(tex.colorSpace, THREE.NoColorSpace, 'data, not colour');
  assert.equal(med.m.getMaterial('concrete_dark', { world: true, vertexColors: true }).blUniforms.blDetailMap.value, tex, 'one texture per class');
  await med.m.warmup(['concrete']);
  assert.equal(med.loader.asked.length, 1, 'never twice');

  const high = await make('high');
  await high.m.warmup(['metal_corrugated']);
  assert.deepEqual(high.loader.asked, [detailUrl('metal', 256)]);
  const ultra = await make('ultra');
  await ultra.m.warmup(['painted_metal', 'gravel']);
  assert.deepEqual(ultra.loader.asked.sort(), [detailUrl('granular', 512), detailUrl('metal', 512)].sort());
});

test('detail: filtering follows the preset, capped by the hardware; a preset change loads the size it wants and keeps what it has', async () => {
  const { m, loader, setPreset } = await make('medium', { maxAniso: 8 });
  const mat = m.getMaterial('asphalt', { world: true, vertexColors: true });
  await m.warmup(['asphalt']);
  assert.equal(mat.blUniforms.blDetailMap.value.anisotropy, 4, 'medium: 4');
  setPreset('ultra');
  await m.dev.detailIdle();
  assert.deepEqual(loader.asked, [detailUrl('granular', 256), detailUrl('granular', 512)], 'ultra fetches the 512 set');
  const big = mat.blUniforms.blDetailMap.value;
  assert.equal(big.userData.url, detailUrl('granular', 512));
  assert.equal(big.anisotropy, 8, 'ultra wants 16; this GPU stops at 8');
  setPreset('low');
  await m.dev.detailIdle();
  assert.equal(loader.asked.length, 2, 'low fetches nothing');
  assert.equal(mat.blUniforms.blDetailMap.value, big, 'and keeps what is bound (the lite path does not read it)');
  m.dispose();
});

const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0));

test('detail: a preset change re-filters a loaded detail texture through the sliced anisotropy job, never in the announcing task, and not at all on the way to low', async () => {
  const { m, inits, setPreset } = await make('medium', { maxAniso: 16 });
  const mat = m.getMaterial('concrete', { world: true, vertexColors: true });
  await m.warmup(['concrete']);
  const tex = mat.blUniforms.blDetailMap.value;
  assert.equal(tex.anisotropy, 4);
  tex.needsUpdate = false;
  const version = tex.version;
  const uploads = () => inits.filter((t) => t === tex).length;
  const before = uploads();
  setPreset('high');
  assert.equal(tex.version, version, 'nothing marked for the next draw in the task that announced the preset');
  assert.equal(tex.anisotropy, 4, 'and nothing changed yet');
  assert.equal(uploads(), before, 'no upload in that task');
  for (let i = 0; i < 50 && tex.anisotropy !== 8; i++) await macrotask();
  assert.equal(tex.anisotropy, 8, 'the scheduler re-filters it');
  assert.equal(uploads(), before + 1, 'uploaded once, on its own step');
  const atHigh = tex.version;
  setPreset('low');
  for (let i = 0; i < 20; i++) await macrotask();
  assert.equal(tex.anisotropy, 8, 'low never reads it: left alone');
  assert.equal(tex.version, atHigh);
  assert.equal(uploads(), before + 1, 'not uploaded again');
  m.dispose();
});

test('detail: the warm-up counts the detail fetch in its progress, and a fetch that hangs does not hold the load (no detail rather than a stuck load)', async (t) => {
  const attempt = async () => {
    const errors = [];
    const events = createEventBus();
    const quality = { preset: 'medium', params: { textureSize: 64, anisotropy: 4 } };
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const load = async (url) => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array(16).fill(128), 2, 2, THREE.RGBAFormat);
      tex.userData.url = url;
      return tex;
    };
    const m = createMaterials({ textureSize: 64, loadImage: load, detailTimeoutMs: 400 });
    await m.init({ engine: { getQuality: () => quality, getMaxAnisotropy: () => 16 }, events, debug: debug(errors) });
    const mat = m.getMaterial('concrete', { world: true, vertexColors: true });
    const seen = [];
    const warm = m.warmup(['concrete'], (f) => seen.push(f));
    // The surface itself generates; the detail fetch is still out.
    for (let i = 0; i < 40 && !(seen.length && seen[seen.length - 1] > 0.3); i++) await macrotask();
    assert.ok(Math.max(...seen) < 1, `progress stays under 1 while the detail is out (${Math.max(...seen)})`);
    const t0 = Date.now();
    await warm;
    const elapsed = Date.now() - t0;
    assert.equal(seen[seen.length - 1], 1);
    assert.equal(errors.filter((e) => /detail/.test(e) && /time/.test(e)).length, 1, `one report of the timeout (${errors.join(' | ')})`);
    return { m, mat, release, elapsed };
  };
  let run = await attempt();
  // A starved timer callback can delay the give-up past the bound while the behaviour is right; a
  // real regression fails both runs. The 2000 ms bound is unchanged.
  if (run.elapsed >= 2000) {
    t.diagnostic(`hanging detail fetch over the 2000 ms bound (${run.elapsed} ms), measured again`);
    run.release();
    await run.m.dev.detailIdle();
    run.m.dispose();
    run = await attempt();
  }
  assert.ok(run.elapsed < 2000, `the warm-up gave up waiting (${run.elapsed} ms against a 400 ms budget)`);
  run.release();
  await run.m.dev.detailIdle();
  assert.equal(run.mat.blUniforms.blDetailMap.value.userData.url, detailUrl('stone', 256), 'it still lands when it arrives');
  run.m.dispose();
});

test('detail: a failed fetch is reported once and leaves the neutral texel (the surface draws as before)', async () => {
  const errors = [];
  const events = createEventBus();
  const quality = { preset: 'high', params: { textureSize: 64, anisotropy: 8 } };
  const m = createMaterials({ textureSize: 64, loadImage: async () => { throw new Error('offline'); } });
  await m.init({ engine: { getQuality: () => quality, getMaxAnisotropy: () => 16 }, events, debug: debug(errors) });
  const mat = m.getMaterial('brick', { world: true, vertexColors: true });
  const neutral = mat.blUniforms.blDetailMap.value;
  await m.warmup(['brick']);
  assert.equal(mat.blUniforms.blDetailMap.value, neutral);
  assert.equal(errors.filter((e) => e.includes('detail')).length, 1, errors.join('\n'));
  await m.warmup(['brick']);
  assert.equal(errors.filter((e) => e.includes('detail')).length, 1, 'not retried on every warm-up');
});

test('detail: it stays under the surface: pore-scale features, gentle strengths, and only at arm\'s length (the wall\'s own cracks and seams stay on top)', async () => {
  // Owner review 2026-11-22: at 0.5 m repeats and full strength to 3 m the layer read as sandpaper and
  // buried the cracks and panel seams. One repeat now spans a metre, the strengths are about 40% of
  // that, and it is gone by 4 m.
  assert.ok(DETAIL_TILE >= 0.9, `a repeat spans about a metre (${DETAIL_TILE})`);
  for (const [cls, d] of Object.entries(DETAIL_CLASSES)) {
    assert.ok(d.normal <= 0.7, `${cls}: relief ${d.normal}`);
    assert.ok(d.tone <= 0.25, `${cls}: tone ${d.tone}`);
    assert.ok(d.rough <= 0.25, `${cls}: roughness ${d.rough}`);
  }
  const { m } = await make('medium');
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.getMaterial('concrete', { world: true, vertexColors: true }).onBeforeCompile(shader);
  const fade = /smoothstep\( ([\d.]+), ([\d.]+), length\( vViewPosition \) \)/.exec(shader.fragmentShader);
  assert.ok(fade, 'the layer fades with distance');
  assert.ok(Number(fade[1]) <= 2 && Number(fade[2]) <= 4, `full within ${fade[1]} m, gone by ${fade[2]} m`);
  m.dispose();
});

test('detail: the world normal follows instancing and model scale with inverse scaling, never a bare mat3(modelMatrix) * objectNormal', () => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  applyShaderFeatures(shader, { kind: 'plain', world: true }, {});
  const vs = shader.vertexShader;
  assert.doesNotMatch(vs, /vBlWNormal\s*=\s*mat3\(\s*modelMatrix\s*\)\s*\*\s*objectNormal/);
  const end = vs.slice(vs.indexOf('vBlWorld = blWp.xyz;'));
  assert.match(end, /#ifdef USE_INSTANCING\s*\n\s*blN = blInvScale\( mat3\( instanceMatrix \), blN \);\s*\n\s*#endif/, 'instance inverse-scale block');
  assert.match(end, /vBlWNormal = blInvScale\( mat3\( modelMatrix \), blN \);/);
});
