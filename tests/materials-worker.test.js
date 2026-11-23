// Texture generation in genWorker.js (CONTRACT 9.5): the worker makes, byte for byte, what the
// library makes on the main thread for the same request, whatever its scratch pool held before;
// warmup sends everything to the worker and falls back to the main thread when it cannot help.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGenerator } from '../client/src/materials/genWorker.js';
import { createSurfaceStore } from '../client/src/materials/library.js';
import { createFinishStore } from '../client/src/materials/finishes.js';
import { FINISH_PACKS } from '../client/src/materials/finishPacks.js';
import { createFieldPool } from '../client/src/materials/texkit/index.js';
import { createMaterials } from '../client/src/materials/index.js';
import { SURFACE_IDS } from '../shared/materials.js';

const DIR = fileURLToPath(new URL('../client/src/materials/surfaces/', import.meta.url));
const loaders = {};
for (const f of readdirSync(DIR)) if (f.endsWith('.js') && f !== 'README-FORMAT.js') loaders[`./surfaces/${f}`] = () => import(pathToFileURL(join(DIR, f)).href);

const bytesOf = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
function sameResult(a, b, what) {
  const keys = Object.keys(a).sort();
  assert.deepEqual(Object.keys(b).sort(), keys, `${what}: fields`);
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (ArrayBuffer.isView(x)) assert.ok(bytesOf(x).equals(bytesOf(y)), `${what}.${k} differs`);
    else if (Array.isArray(x)) {
      assert.equal(y.length, x.length, `${what}.${k} length`);
      x.forEach((m, i) => sameResult(m, y[i], `${what}.${k}[${i}]`));
    } else assert.ok(Object.is(x, y), `${what}.${k}: ${x} vs ${y}`);
  }
}

/** A pool whose free lists hold garbage of every field size a generation asks for. */
function dirtyPool() {
  const pool = createFieldPool();
  for (let s = 8; s <= 1024; s *= 2) {
    for (const n of [s * s, s, s * s * 4]) {
      for (let k = 0; k < 6; k++) pool.release(new Float32Array(n).fill(k % 2 ? NaN : 7.5));
    }
  }
  return pool;
}

test('every surface: the worker makes the bytes the library makes on the main thread, from a dirty scratch pool', async () => {
  const report = (source, err) => assert.fail(`${source}: ${err}`);
  const store = createSurfaceStore({ textureSize: () => 128, anisotropy: () => 1, pool: dirtyPool(), report, loaders });
  await store.loadDefs();
  const generate = createGenerator({ loaders });
  for (const id of SURFACE_IDS) {
    const rec = store.record(id);
    const ask = store.workerRequest(rec);
    assert.ok(ask, `${id}: nothing to ask for`);
    const here = store.startJob(rec).finish();
    assert.equal(here.error, null, `${id}: ${here.error}`);
    const there = await generate(ask.req);
    sameResult(here.result, there.result, id);
  }
});

test('every finish pack: the worker makes the bytes the finish store makes', async () => {
  const store = createFinishStore({ textureSize: () => 512, anisotropy: () => 1, pool: dirtyPool(), report: () => {}, swayUniforms: {}, camoLite: () => false });
  const generate = createGenerator({ loaders });
  for (const name of Object.keys(FINISH_PACKS)) {
    const rec = store.packRecord(name);
    const ask = store.workerRequest(rec);
    const here = store.startJob(rec).finish();
    assert.equal(here.error, null);
    sameResult(here.result, (await generate(ask.req)).result, name);
  }
});

/** A worker stand-in on a message channel: genWorker.js's generator, asynchronous like a worker. */
function fakeWorker(generate, log, { fail = false } = {}) {
  const w = {
    onmessage: null,
    onerror: null,
    postMessage(req) {
      log.push(req.kind === 'surface' ? req.id : `pack:${req.name}`);
      setTimeout(async () => {
        if (fail) return w.onerror?.({ message: 'boom', preventDefault() {} });
        try {
          const { result, ms } = await generate(req);
          w.onmessage?.({ data: { seq: req.seq, ok: true, result, ms } });
        } catch (err) {
          w.onmessage?.({ data: { seq: req.seq, ok: false, error: String(err) } });
        }
      }, 1);
    },
    terminate() {},
  };
  return w;
}

test('warmup hands its work to the worker and installs the same textures; a failed worker leaves the main thread to it', async () => {
  const ids = ['concrete', 'metal_plate', 'finish:paint'];
  const reference = createMaterials({ loaders, textureSize: 128, worker: false });
  await reference.init(null);
  await reference.warmup(ids);
  const log = [];
  const generate = createGenerator({ loaders });
  const viaWorker = createMaterials({ loaders, textureSize: 128, worker: () => fakeWorker(generate, log) });
  await viaWorker.init(null);
  await viaWorker.warmup(ids);
  assert.deepEqual(log.sort(), ['concrete', 'metal_plate', 'pack:metal'].sort());
  for (const id of ['concrete', 'metal_plate']) {
    const a = reference.dev.surface(id).textures;
    const b = viaWorker.dev.surface(id).textures;
    for (const k of ['map', 'normal', 'orm']) assert.ok(bytesOf(a[k].image.data).equals(bytesOf(b[k].image.data)), `${id} ${k}`);
  }
  // Nothing left to make: a second warm-up asks the worker for nothing.
  log.length = 0;
  await viaWorker.warmup(ids);
  assert.deepEqual(log, []);

  const errors = [];
  const broken = createMaterials({ loaders, textureSize: 128, worker: () => fakeWorker(generate, [], { fail: true }) });
  await broken.init({ debug: { reportError: (source) => errors.push(source), registerCommand() {} } });
  await broken.warmup(['concrete']);
  const c = broken.dev.surface('concrete').textures;
  assert.ok(bytesOf(c.map.image.data).equals(bytesOf(reference.dev.surface('concrete').textures.map.image.data)));
  assert.ok(errors.includes('materials: texture worker'));
  for (const m of [reference, viaWorker, broken]) m.dispose();
});

test('a material made while the worker has its textures carries stand-ins of the same kinds, swapped in place for the real ones', async () => {
  const generate = createGenerator({ loaders });
  const materials = createMaterials({ loaders, textureSize: 128, worker: () => fakeWorker(generate, []) });
  await materials.init(null);
  // The worker's client is a chunk of its own: the first warm-up loads it (boot's, in the game).
  await materials.warmup([]);
  const warming = materials.warmup(['metal_plate', 'concrete']);
  // Asked for before the worker answered: no generation here, 1 × 1 stand-ins.
  const mat = materials.getMaterial('metal_plate', { vertexColors: true, world: true });
  assert.equal(mat.map.image.width, 1);
  assert.ok(mat.normalMap && mat.roughnessMap && mat.aoMap && mat.metalnessMap, 'a metal surface has every map, as it will');
  const key = mat.customProgramCacheKey();
  const version = mat.version;
  const standIn = mat.map;
  await warming;
  assert.equal(mat.map.image.width, 64, 'metal_plate is half resolution');
  assert.notEqual(mat.map, standIn);
  assert.ok(mat.metalnessMap === mat.roughnessMap);
  // Same program: no new key, no needsUpdate.
  assert.equal(mat.customProgramCacheKey(), key);
  assert.equal(mat.version, version);
  const reference = createMaterials({ loaders, textureSize: 128, worker: false });
  await reference.init(null);
  const ref = reference.getMaterial('metal_plate', { vertexColors: true, world: true });
  assert.ok(bytesOf(mat.map.image.data).equals(bytesOf(ref.map.image.data)));
  materials.dispose();
  reference.dispose();
});
