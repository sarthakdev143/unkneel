// ctx.materials (CONTRACT 9.5): catalogue coverage and the caching, warmup and
// fallback rules. Runs under plain Node: textures are typed arrays, no canvas
// and no WebGL are needed. Every file in client/src/materials/surfaces/ is
// loaded and generated here, so a new surface is gated by this test.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import * as THREE from 'three';
import { SURFACE_IDS, isSurfaceId, resolveTint } from '../shared/materials.js';
import { UNLOCK_BY_ID } from '../shared/progression.js';
import { createMaterials } from '../client/src/materials/index.js';
import { applyShaderFeatures } from '../client/src/materials/shader.js';
import { camoLook, camoKindIndex } from '../client/src/materials/camo.js';

const SURFACE_DIR = new URL('../client/src/materials/surfaces/', import.meta.url);
const FILES = readdirSync(SURFACE_DIR).filter((f) => f.endsWith('.js') && f !== 'README-FORMAT.js');
const CONTRACT_FINISHES = [
  'gunmetal', 'steel_worn', 'steel_bright', 'anodized', 'polymer', 'rubber', 'brass', 'wood_stock', 'glass_lens',
  'emissive', 'fabric', 'webbing', 'leather', 'skin', 'paint', 'plastic', 'foliage',
];

/** Loaders for the real surface files, the way the Vite glob provides them in the browser. */
function fileLoaders() {
  const loaders = {};
  for (const f of FILES) loaders[`./surfaces/${f}`] = () => import(new URL(f, SURFACE_DIR).href);
  return loaders;
}

/** `options` is passed through as the same object, so a test can change options.textureSize later. */
async function make(options = {}, errors = []) {
  if (options.textureSize === undefined) options.textureSize = 128;
  const materials = createMaterials(options);
  await materials.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} } });
  return materials;
}

/**
 * How the wrap edge compares with the sharpest transition inside the texture:
 * the mean byte difference between the last and the first line, divided by the
 * largest mean difference between any two neighbouring lines. A tiling texture
 * scores about 1 or less (its edge is just another line pair, even when a
 * mortar joint or a plank gap sits on it); a seam scores far above.
 */
function seamRatio(bytes, size, channels, vertical) {
  const at = (line, i, c) => (vertical ? bytes[(line * size + i) * channels + c] : bytes[(i * size + line) * channels + c]);
  const lineDiff = (a, b) => {
    let sum = 0;
    for (let i = 0; i < size; i++) for (let c = 0; c < channels; c++) sum += Math.abs(at(a, i, c) - at(b, i, c));
    return sum / (size * channels);
  };
  let sharpest = 0.5;
  for (let j = 0; j < size - 1; j++) sharpest = Math.max(sharpest, lineDiff(j, j + 1));
  return lineDiff(size - 1, 0) / sharpest;
}

test('the seam metric tells a tiling texture from one with a seam', () => {
  const size = 64;
  const ramp = new Uint8Array(size * size);
  const wave = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      ramp[y * size + x] = x * 3;
      wave[y * size + x] = 128 + 100 * Math.sin((x / size) * Math.PI * 2) * Math.cos((y / size) * Math.PI * 4);
    }
  }
  assert.ok(seamRatio(ramp, size, 1, false) > 10);
  assert.ok(seamRatio(wave, size, 1, false) < 1.3 && seamRatio(wave, size, 1, true) < 1.3);
});

test('every surface file is named after a catalogue surface', () => {
  for (const f of FILES) assert.ok(isSurfaceId(f.replace(/\.js$/, '')), `surfaces/${f} is not a surface id of shared/materials.js`);
});

test('every surface id resolves to a cached, fully mapped material', async () => {
  const errors = [];
  const m = await make({ loaders: fileLoaders() }, errors);
  assert.deepEqual(m.listSurfaces(), [...SURFACE_IDS]);
  for (const id of SURFACE_IDS) {
    const mat = m.getMaterial(id);
    assert.ok(mat.isMeshStandardMaterial, `${id}: not a MeshStandardMaterial`);
    assert.equal(mat.name, `surface:${id}`);
    assert.ok(mat.map && mat.normalMap && mat.roughnessMap, `${id}: missing a texture`);
    assert.equal(mat.map.image.width, mat.map.image.height);
    assert.equal(mat, m.getMaterial(id), `${id}: getMaterial is not cached`);
    assert.equal(mat.color.getHex(), resolveTint(id), `${id}: default tint is palette entry 0`);
    assert.notEqual(mat, m.getMaterial(id, { vertexColors: true }));
    const world = m.getMaterial(id, { vertexColors: true, world: true });
    assert.equal(world, m.getMaterial(id, { vertexColors: true, world: true }));
    assert.equal(world.vertexColors, true);
    assert.equal(world.map, mat.map, `${id}: materials of one surface share its textures`);
    assert.ok(m.getTileSize(id) > 0.2 && m.getTileSize(id) <= 8, `${id}: tile size`);
    const impact = m.getImpactColor(id);
    assert.ok(Number.isInteger(impact) && impact > 0 && impact <= 0xffffff, `${id}: impact colour`);
    assert.ok(Number.isInteger(m.getImpactColor(id, 2)));
  }
  assert.deepEqual(errors, []);
  m.dispose();
});

test('surface files generate, tile and stay tint-ready', async () => {
  const errors = [];
  // 512 is the smallest size the game uses (QualityParams.textureSize on low / medium).
  const m = await make({ loaders: fileLoaders(), textureSize: 512 }, errors);
  for (const f of FILES) {
    const id = f.replace(/\.js$/, '');
    const rec = m.dev.surface(id);
    assert.equal(m.dev.source(id), 'file', `${id}: its file was not used`);
    assert.equal(rec.failed, false, `${id}: generator failed`);
    const { map, normal, orm } = rec.textures;
    const size = map.image.width;
    assert.ok(rec.mean > 0.55 && rec.mean < 0.9, `${id}: mean linear luminance of the tinted albedo is ${rec.mean.toFixed(3)}, keep it near 0.75`);
    for (const [name, tex, channels] of [['albedo', map, 4], ['normal', normal, 2], ['orm', orm, orm.image.data.length / (orm.image.width * orm.image.width)]]) {
      const s = tex.image.width;
      for (const vertical of [false, true]) {
        const ratio = seamRatio(tex.image.data, s, channels, vertical);
        assert.ok(ratio < 1.3, `${id}: ${name} does not tile ${vertical ? 'vertically' : 'horizontally'} (its edge is ${ratio.toFixed(2)} x sharper than anything inside it)`);
      }
    }
    assert.equal(normal.image.width, size);
    // Roughness (green) must vary and stay physical.
    const data = orm.image.data;
    const ch = data.length / (orm.image.width * orm.image.width);
    let lo = 255;
    let hi = 0;
    for (let o = 1; o < data.length; o += ch) {
      if (data[o] < lo) lo = data[o];
      if (data[o] > hi) hi = data[o];
    }
    assert.ok(lo >= 8, `${id}: roughness reaches ${lo}/255 (mirror-smooth)`);
    assert.ok(hi - lo >= 20, `${id}: roughness barely varies (${lo}..${hi})`);
  }
  assert.deepEqual(errors, []);
  m.dispose();
});

test('every finish id resolves and is cached per options', async () => {
  const errors = [];
  const m = await make({}, errors);
  assert.deepEqual(m.listFinishes(), CONTRACT_FINISHES);
  for (const id of CONTRACT_FINISHES) {
    const mat = m.getFinish(id);
    assert.ok(mat.isMeshStandardMaterial, `${id}: not a standard / physical material`);
    assert.equal(mat.name, `finish:${id}`);
    assert.equal(mat, m.getFinish(id));
    assert.notEqual(mat, m.getFinish(id, { tint: 0x8a7a5c }));
    assert.notEqual(mat, m.getFinish(id, { wear: 0.9 }));
  }
  assert.ok(m.getFinish('glass_lens').isMeshPhysicalMaterial);
  assert.equal(m.getFinish('emissive', { tint: 0x33ff66, intensity: 5 }).emissiveIntensity, 5);
  assert.equal(m.getFinish('emissive', { tint: 0x33ff66 }).emissive.getHex(), 0x33ff66);
  assert.equal(m.getFinish('polymer', { tint: 0x8a7a5c }).color.getHex(), 0x8a7a5c);
  assert.ok(m.getFinish('foliage').map, 'foliage has its leaf card');
  assert.ok(m.getFinish('foliage').alphaTest > 0);
  assert.equal(m.getFinish('gunmetal').clone().blFeatures.kind, 'finish', 'a clone keeps the shader features');
  assert.deepEqual(errors, []);
  m.dispose();
});

test('camo finishes (opts.camo): camo-capable materials share one program with stock, carry the pattern as uniforms and the mean as their colour; cached per camo, an unknown camo is stock', async () => {
  const errors = [];
  const m = await make({}, errors);
  const coat = { tint: 0x2f3236, wear: 0.22, roughness: 0.58 };
  const plain = m.getFinish('paint', coat);
  const stock = m.getFinish('paint', { ...coat, camo: 'stock' });
  const olive = m.getFinish('paint', { ...coat, camo: 'olive' });
  const olivePoly = m.getFinish('polymer', { camo: 'olive' });
  const gilded = m.getFinish('paint', { ...coat, camo: 'gilded' });
  assert.notEqual(stock, plain, 'a camo-capable coat is its own material');
  assert.equal(plain.blFeatures.camo, undefined, 'other finishes stay plain (no camo code)');
  assert.notEqual(plain.customProgramCacheKey(), stock.customProgramCacheKey());
  for (const mat of [olive, olivePoly, gilded]) {
    assert.equal(mat.blFeatures.camo, true);
    assert.equal(mat.customProgramCacheKey(), stock.customProgramCacheKey(), `${mat.name}: one program for stock and every camo`);
    assert.equal(mat.type, stock.type);
    assert.ok(mat.normalMap && mat.roughnessMap && !mat.map, `${mat.name}: the same texture slots as stock`);
  }
  assert.equal(stock.blUniforms.blCamo.value.x, 0, 'stock draws the finish');
  assert.equal(stock.color.getHex(), coat.tint);
  assert.equal(olive.blUniforms.blCamo.value.x, camoKindIndex('woodland'));
  assert.equal(olive.blUniforms.blCamoC0.value.getHex(), UNLOCK_BY_ID.olive.palette[0]);
  assert.equal(olive.blUniforms.blCamoC3.value.getHex(), UNLOCK_BY_ID.olive.palette[3]);
  assert.equal(olive.color.getHex(), UNLOCK_BY_ID.olive.tint, 'the colour is the camo mean: the fade target and the fallback');
  assert.equal(olivePoly.color.getHex(), UNLOCK_BY_ID.olive.tint);
  assert.ok(olive.blUniforms.blCamo.value.y > 1 / 0.07 && olive.blUniforms.blCamo.value.y < 1 / 0.02, 'a blotch is 2-7 cm');
  // A three-colour palette repeats its last colour.
  const ember = m.getFinish('polymer', { camo: 'ember' });
  assert.equal(ember.blUniforms.blCamoC3.value.getHex(), UNLOCK_BY_ID.ember.palette[2]);
  // Premium metal: polished whatever the finish under it; a light base is plating (metallic), a dark
  // one deep lacquer (a near-black metal reflects nothing); its edges wear to its brightest colour.
  assert.equal(gilded.blUniforms.blCamo.value.x, camoKindIndex('metal'));
  assert.equal(gilded.metalness, 1);
  assert.ok(gilded.roughness < olive.roughness, 'polished');
  const apex = m.getFinish('polymer', { camo: 'apex' });
  assert.equal(apex.metalness, 0, 'black lacquer');
  assert.ok(apex.roughness < gilded.roughness, 'glossier than the plating');
  assert.equal(new THREE.Color(...apex.blUniforms.blWearColor.value.toArray().slice(0, 3)).getHex(), UNLOCK_BY_ID.apex.palette[2], 'edges wear to gold');
  assert.equal(olive.metalness, plain.metalness, 'a painted camo keeps the coat');
  // Cached per camo; an unknown camo is stock (the cache stays bounded by the camo list).
  assert.equal(m.getFinish('paint', { ...coat, camo: 'olive' }), olive);
  assert.equal(m.getFinish('paint', { ...coat, camo: 'nope' }), stock);
  const freed = new Set();
  for (const mat of [stock, olive, olivePoly, gilded, ember]) mat.addEventListener('dispose', () => freed.add(mat));
  assert.deepEqual(errors, []);
  m.dispose();
  assert.equal(freed.size, 5, 'dispose frees every camo material');
});

test('camo shader: the camo feature defines BL_CAMO and draws the pattern first in the finish chunk, before the lite / full split, with its footprint taken outside any branch', () => {
  const run = (features) => {
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    applyShaderFeatures(shader, features, camoLook('olive').uniforms);
    return shader;
  };
  const camo = run({ kind: 'finish', triplanar: true, camo: true });
  const fs = camo.fragmentShader;
  assert.ok(fs.includes('#define BL_CAMO'));
  assert.ok(camo.uniforms.blCamo && camo.uniforms.blCamoC0 && camo.uniforms.blCamoC3);
  const apply = fs.indexOf('blCamoColor( diffuseColor.rgb');
  assert.ok(apply > 0, 'the pattern is applied');
  assert.ok(apply < fs.indexOf('#ifdef BL_LITE\nfloat roughnessFactor'), 'before the lite split: both paths draw it');
  assert.ok(fs.lastIndexOf('fwidth( vBlObjPos )', apply) > fs.lastIndexOf('{', apply - 120), 'footprint taken at the call site');
  const body = fs.slice(fs.indexOf('vec3 blCamoColor('), fs.indexOf('#endif', fs.indexOf('vec3 blCamoColor(')));
  assert.ok(!/fwidth|dFdx|dFdy/.test(body), 'no derivatives inside the pattern branches');
  for (const kind of [1, 2, 3, 4]) assert.ok(body.includes(`kind < ${kind}.5`), `kind ${kind} has its branch`);
  assert.ok(/metalnessFactor = mix\( metalnessFactor, 1\.0, blCamoVein \)[\s\S]*metalnessFactor = mix\( metalnessFactor, blWear\.w/.test(fs), 'premium veins are metal, before the edge wear');
  assert.ok(fs.includes('roughnessFactor = mix( roughnessFactor, 0.2, blCamoVein )'), 'and polished');
  const plain = run({ kind: 'finish', triplanar: true });
  assert.ok(!plain.fragmentShader.includes('#define BL_CAMO'));
});

test('unknown ids fall back and are reported, never thrown', async () => {
  const errors = [];
  const m = await make({}, errors);
  const mat = m.getMaterial('no_such_surface');
  assert.equal(mat, m.getMaterial('concrete'));
  assert.ok(m.getFinish('no_such_finish').isMeshStandardMaterial);
  assert.ok(m.getTileSize('no_such_surface') > 0);
  assert.ok(Number.isInteger(m.getImpactColor('no_such_surface')));
  assert.equal(errors.length, 2);
  m.dispose();
});

test('a surface without a file, or with a broken one, gets the generic generator', async () => {
  const errors = [];
  const loaders = {
    './surfaces/brick.js': async () => ({ meta: { tile: 3.3 }, *generate() { throw new Error('boom'); } }),
    './surfaces/sand.js': async () => { throw new Error('syntax error in file'); },
    './surfaces/tile.js': async () => ({ meta: { tile: 1.5 } }),
    './surfaces/gravel.js': async () => ({ meta: { tile: 2 }, *generate(tk) { const f = tk.field(); tk.fbm(f, { freq: 4 }); return { albedo: tk.rgba() }; } }),
    './surfaces/not_a_surface.js': async () => ({ *generate() {} }),
  };
  const m = await make({ loaders }, errors);
  for (const id of ['brick', 'sand', 'tile', 'gravel', 'plaster']) {
    const mat = m.getMaterial(id);
    assert.ok(mat.map && mat.normalMap && mat.roughnessMap, `${id}: no fallback textures`);
    assert.ok(mat.map.image.width >= 32, `${id}: fallback is textured, not flat`);
  }
  assert.equal(m.getTileSize('brick'), 3.3, 'a failed generator keeps the tile size its file declared');
  assert.ok(errors.some((e) => e.includes('brick') && e.includes('boom')));
  assert.ok(errors.some((e) => e.includes('sand')));
  assert.ok(errors.some((e) => e.includes('tile') && e.includes('generate')));
  assert.ok(errors.some((e) => e.includes('gravel') && e.includes('yield*')), 'a sliced operator called without yield* is named');
  m.dispose();
});

test('warmup is time-sliced, reports progress and swaps textures in place on a size change', async () => {
  const options = { textureSize: 512, loaders: fileLoaders() };
  const m = await make(options);
  const ids = ['concrete', 'brick', 'sand', 'finish:gunmetal', 'finish:fabric', 'finish:foliage'];
  const seen = [];
  await m.warmup(ids, (f) => seen.push(f));
  assert.equal(seen[0], 0);
  assert.equal(seen[seen.length - 1], 1);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1] - 1e-9, 'progress never goes back');
  assert.ok(seen.length > 6, 'progress is reported while generating');

  const wall = m.getMaterial('concrete', { vertexColors: true, world: true });
  const plain = m.getMaterial('concrete');
  const gun = m.getFinish('gunmetal');
  const before = { map: wall.map, normal: gun.normalMap };
  assert.equal(wall.map.image.width, 512);
  assert.equal(gun.normalMap.image.width, 256);

  // Same size: nothing is regenerated.
  await m.warmup(ids);
  assert.equal(wall.map, before.map);

  // The quality changed: the next warmup regenerates and re-points the SAME material objects.
  options.textureSize = 1024;
  assert.equal(m.getMaterial('concrete'), plain);
  assert.equal(plain.map.image.width, 512, 'nothing changes until warmup runs');
  await m.warmup(ids);
  assert.equal(m.getMaterial('concrete', { vertexColors: true, world: true }), wall);
  assert.equal(wall.map.image.width, 1024);
  assert.equal(m.getMaterial('sand').map.image.width, 512, 'a half-resolution surface follows at half the size');
  assert.equal(gun.normalMap.image.width, 512);
  assert.equal(plain.map, wall.map);
  assert.notEqual(wall.map, before.map);
  assert.notEqual(gun.normalMap, before.normal);
  assert.equal(m.getFinish('gunmetal'), gun);

  // Overlapping warmups and a cold synchronous call in the middle all agree.
  options.textureSize = 512;
  const a = m.warmup(['asphalt', 'wood_planks']);
  const b = m.warmup(['asphalt']);
  const cold = m.getMaterial('asphalt');
  await Promise.all([a, b]);
  assert.equal(cold, m.getMaterial('asphalt'));
  assert.equal(cold.map.image.width, 512);
  assert.equal(m.getMaterial('wood_planks').map.image.width, 512);
  await m.warmup(['asphalt', 42, null, 'finish:nope'], () => { throw new Error('a throwing progress callback must not break warmup'); });
  m.dispose();
});

test('a material handed out before the surface files loaded is upgraded in place', async () => {
  const errors = [];
  const m = createMaterials({ textureSize: 128, loaders: fileLoaders() });
  // No init yet: the generic generator answers, synchronously.
  const early = m.getMaterial('brick', { vertexColors: true });
  const genericMap = early.map;
  assert.ok(genericMap && genericMap.image.width === 128);
  await m.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} } });
  assert.equal(m.getMaterial('brick', { vertexColors: true }), early);
  assert.equal(early.map, genericMap, 'nothing changes outside warmup');
  await m.warmup(['brick']);
  assert.equal(m.dev.source('brick'), 'file');
  assert.notEqual(early.map, genericMap, 'the same material now shows the real surface');
  assert.equal(m.getTileSize('brick'), 3.6);
  assert.deepEqual(errors, []);
  m.dispose();
});

test('texture memory at 1024 stays inside the 120 MB budget with everything loaded', async () => {
  const m = await make({ textureSize: 1024, loaders: fileLoaders() });
  const mip = 4 / 3;
  let bytes = 0;
  for (const id of SURFACE_IDS) {
    const meta = m.dev.meta(id);
    const size = 1024 * (meta.res ?? 1);
    const orm = size * (meta.ormRes ?? 0.5);
    bytes += (size * size * 4 + size * size * 2 + orm * orm * (meta.metal ? 4 : 2)) * mip;
  }
  // Five detail packs (RG normal + RGBA mask at 512), the leaf card and the macro noise.
  bytes += (5 * 512 * 512 * 6 + 512 * 512 * 4 + 256 * 256 * 4) * mip;
  assert.ok(bytes < 120 * 1048576, `all 20 surfaces and every finish: ${(bytes / 1048576).toFixed(1)} MB (CONTRACT 9.5 allows 120)`);
  // The estimate above is what a generated record really reports.
  const rec = m.dev.surface('sand');
  const meta = m.dev.meta('sand');
  const size = 1024 * meta.res;
  assert.equal(rec.size, size);
  assert.ok(Math.abs(rec.bytes - (size * size * 6 + (size / 2) * (size / 2) * 2) * mip) < 16);
  m.dispose();
});
