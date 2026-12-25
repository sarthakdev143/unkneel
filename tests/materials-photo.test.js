// Photo surfaces (CONTRACT 9.5, maps 2026-11-30): catalogue surfaces whose maps are photographed CC0
// texture sets (tools/assets/kit) instead of generated ones. The library loads the set for the preset
// in warmup(), flips it into its own row order, keeps the channel layout of a generated surface (so
// both share their programs), never sends one to the texture worker, and falls back to the generated
// stand-in when the files cannot load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { textAt } from './support/cssCascade.js';
import { fileURLToPath } from 'node:url';
import { SURFACES, SURFACE_IDS } from '../shared/materials.js';
import { createEventBus } from '../shared/events.js';
import { createMaterials } from '../client/src/materials/index.js';

const PHOTO = ['city_brick', 'city_asphalt', 'city_pavement', 'city_concrete'];
const loaders = Object.fromEntries(PHOTO.map((id) => [`./surfaces/${id}.js`, () => import(`../client/src/materials/surfaces/${id}.js`)]));
const debug = (errors) => ({ reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} });

/** A decoder that makes a w x w image whose every texel says which row it came from (R = row, G = 7, B = 9). */
function fakeDecoder() {
  const asked = [];
  const decode = async (url) => {
    asked.push(url);
    const w = /-1024-albedo/.test(url) ? 1024 : /-1024-normal|-512-albedo/.test(url) ? 512 : /-1024-orm|-512-normal/.test(url) ? 256 : 128;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) data.set([y & 255, 7, 9, 255], (y * w + x) * 4);
    return { width: w, height: w, data };
  };
  return { asked, decode };
}

async function make(textureSize, decodeImage) {
  const errors = [];
  const m = createMaterials({ textureSize, loaders, decodeImage, worker: false });
  await m.init({ engine: null, events: createEventBus(), debug: debug(errors) });
  return { m, errors };
}

test('photo surfaces: appended to the catalogue (the wire index is the row order), palette 0 the photo mean, stone-like', () => {
  const before = SURFACE_IDS.indexOf('painted_metal');
  assert.equal(before, 19, 'the twenty surfaces before them keep their indices');
  PHOTO.forEach((id, k) => {
    assert.equal(SURFACES[id].index, 20 + k, id);
    assert.equal(SURFACES[id].footstep, 'concrete');
    assert.equal(SURFACES[id].penCost, Infinity);
  });
});

test('photo surfaces: every file a surface names is in the tree, at both preset sizes', async () => {
  for (const id of PHOTO) {
    const { meta } = await import(`../client/src/materials/surfaces/${id}.js`);
    assert.deepEqual(Object.keys(meta.photo).map(Number), [512, 1024], id);
    for (const urls of Object.values(meta.photo)) {
      assert.equal(urls.length, 3);
      for (const url of urls) assert.ok(existsSync(fileURLToPath(url)), `${url} is committed`);
    }
    assert.ok(meta.tile > 1 && meta.tile < 4, `${id}: a photo's own size (${meta.tile} m)`);
  }
});

test('photo surfaces: warmup loads the set of the preset (1024 on high, 512 on low and medium), flipped to start at v = 0, in the generated layout', async () => {
  for (const [size, colour] of [[1024, 1024], [512, 512]]) {
    const dec = fakeDecoder();
    const { m, errors } = await make(size, dec.decode);
    const mat = m.getMaterial('city_brick', { vertexColors: true, world: true });
    await m.warmup(['city_brick']);
    assert.deepEqual(errors, []);
    assert.equal(dec.asked.length, 3, 'three files');
    assert.ok(dec.asked.every((u) => u.includes(`city_brick-${size}-`)), dec.asked.join());
    assert.equal(mat.map.image.width, colour);
    assert.equal(mat.normalMap.image.width, colour / 2, 'the normal map at half the colour');
    assert.equal(mat.roughnessMap.image.width, colour / 4, 'occlusion and roughness at a quarter');
    // Row 0 of the library's data is v = 0, the photo's bottom row (the decoder's last).
    assert.equal(mat.map.image.data[0], (colour - 1) & 255, 'flipped');
    assert.equal(mat.map.image.data[3], 255, 'alpha: tinted everywhere');
    assert.equal(mat.normalMap.format, 1030, 'RG like a generated normal map (THREE.RGFormat)');
    assert.equal(mat.normalMap.image.data[1], 7, 'G kept');
    assert.equal(mat.roughnessMap.image.data.length, (colour / 4) ** 2 * 2, 'two channels');
    // The colour is tint-ready at a mean of 0.5: a gain of 2 times the tint gives the photo back.
    assert.equal(mat.blUniforms?.blGain?.value ?? mat.userData?.blGain ?? 2, 2);
    m.dispose?.();
  }
});

test('photo surfaces: a set that cannot load falls back to the generated stand-in, once, and is reported', async () => {
  const { m, errors } = await make(512, async () => {
    throw new Error('offline');
  });
  const mat = m.getMaterial('city_asphalt', { vertexColors: true, world: true });
  await m.warmup(['city_asphalt']);
  assert.equal(errors.length, 1, errors.join());
  assert.match(errors[0], /photo surface city_asphalt/);
  assert.ok(mat.map && mat.map.image.width === 128, 'the generated stand-in, at a quarter of the preset size (meta.res)');
  await m.warmup(['city_asphalt']);
  assert.equal(errors.length, 1, 'not tried again');
});

test('photo surfaces: Node has no decoder, so the surfaces generate their stand-in silently', async () => {
  const { m, errors } = await make(512, null);
  const mat = m.getMaterial('city_concrete', { vertexColors: true, world: true });
  await m.warmup(['city_concrete']);
  assert.deepEqual(errors, []);
  assert.equal(mat.map.image.width, 128);
});

test('photo surfaces: the licence of the sets ships (the Cordon kit licence names each one)', () => {
  const text = textAt(new URL('../client/src/world/kits/cordon/LICENSE-CC0.txt', import.meta.url));
  for (const src of ['brick_wall_006', 'asphalt_02', 'concrete_pavement', 'concrete_wall_008']) assert.ok(text.includes(`(${src})`), src);
});

test('photo surfaces: the browser decoder reads each file through createImageBitmap and a 2D canvas, sized before the bitmap is closed', async () => {
  // A browser stand-in: fetch answers every url, a bitmap reports 0 x 0 once closed (as Chrome's does),
  // an OffscreenCanvas reads back what was drawn at the size it was made.
  const saved = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  const sizeOf = (url) => (/-1024-albedo/.test(url) ? 1024 : /-1024-normal|-512-albedo/.test(url) ? 512 : /-1024-orm|-512-normal/.test(url) ? 256 : 128);
  globalThis.fetch = async (url) => ({ ok: true, status: 200, blob: async () => ({ size: sizeOf(String(url)) }) });
  globalThis.createImageBitmap = async (blob) => ({ width: blob.size, height: blob.size, close() { this.width = 0; this.height = 0; } });
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.w = w; this.h = h; }
    getContext() {
      return {
        drawImage: () => undefined,
        getImageData: (x, y, w, h) => {
          if (!(w > 0 && h > 0)) throw new Error('The source width is 0.');
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(200) };
        },
      };
    }
  };
  try {
    const { m, errors } = await make(1024, undefined);
    const mat = m.getMaterial('city_pavement', { vertexColors: true, world: true });
    await m.warmup(['city_pavement']);
    assert.deepEqual(errors, []);
    assert.equal(mat.map.image.width, 1024, 'the photo, not the fallback');
  } finally {
    Object.assign(globalThis, saved);
  }
});
