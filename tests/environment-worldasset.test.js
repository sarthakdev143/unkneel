// The build-time world assets (CONTRACT 9.7, client/src/world/worldAsset.js, tools/worldAssets.mjs):
// the static mesh and light bake the build ships must be, bit for bit, what buildMap's code path
// makes; a key that does not match, a missing manifest or a late download leaves the code path on.

import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { loadMap, registerMap } from '../shared/maps/index.js';
import { createEnvironment } from '../client/src/world/index.js';
import { buildTrimSolids } from '../client/src/world/worldTrim.js';
import { createSlicer } from '../client/src/world/util.js';
import { decodeWorldLight, decodeWorldMesh, encodeWorldLight, encodeWorldMesh, lightKey, loadWorldAsset, meshKey } from '../client/src/world/assetCodec.js';
import { meshWorld, readManifest, worldSurfaces } from '../client/src/world/worldAsset.js';
import { worldAssetLoader } from '../client/src/world/index.js';
import { buildWorldAssets, libraryTileSize, presetRays, sourceFiles, sourceHash } from '../tools/worldAssets.mjs';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUALITY } from '../client/src/render/quality.js';

/** buildMap's ray count without an engine (DEFAULT_BAKE_RAYS in world/index.js). */
const NODE_RAYS = 16;

const sameBits = (a, b, what) => {
  assert.equal(a.constructor, b.constructor, `${what}: array type`);
  assert.equal(a.length, b.length, `${what}: length`);
  assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), `${what}: bits differ`);
};

/** The world meshes of a build, by name, with every attribute and the index. */
function worldGeometry(handle) {
  const out = new Map();
  for (const o of handle.group.children) {
    if (!o.name.startsWith('world:')) continue;
    const g = o.geometry;
    const attrs = {};
    for (const [name, attr] of Object.entries(g.attributes)) attrs[name] = attr.array;
    out.set(o.name, { attrs, index: g.index.array, material: o.material.name, castShadow: o.castShadow });
  }
  return out;
}

/**
 * One environment for every build (its prop models are made once): the asset loader and the
 * library's tile sizes are swapped between builds.
 */
async function makeEnv(tileSize) {
  const errors = [];
  const state = { loader: null, tileSize };
  const env = createEnvironment({ loadWorldAsset: (m, rays, opts) => state.loader(m, rays, opts) });
  env.init({
    debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.stack) || err}`), registerCommand() {} },
    // The library's tile sizes (as the browser has them); no textures, so every material falls back.
    materials: { getTileSize: (id) => state.tileSize(id), getMaterial: () => null, getFinish: () => null },
  });
  await env.dev.ready();
  return { env, errors, state };
}

const decode = (asset, rays) => ({ mesh: decodeWorldMesh(gunzipSync(asset.mesh)), light: decodeWorldLight(gunzipSync(asset.light[rays])), fetchMs: 0 });

test('the presets bake with the ray counts the build makes light files for', async () => {
  const rays = await presetRays();
  for (const q of Object.values(QUALITY)) assert.ok(rays.includes(q.aoBakeSamples));
  assert.ok(rays.includes(NODE_RAYS));
});

test('trim: a clipped window is barred, a plain window is not', () => {
  const mk = (clip) => buildTrimSolids({ solids: [], openings: [{ kind: 'window', axis: 'x', x: 0, y: 2, z: 0, width: 3, height: 1.4, thickness: 0.25, surface: 'brick', frame: 'metal_plate', ...(clip ? { clip: true } : {}) }] });
  const bars = (trims) => trims.filter((b) => b.max[0] - b.min[0] < 0.1 && Math.abs(b.min[1] - 1.3) < 1e-6 && Math.abs(b.max[1] - 2.7) < 1e-6);
  assert.ok(bars(mk(true)).length >= 5, 'clipped pane carries bars a player can read at a glance');
  assert.equal(bars(mk(false)).length, 0, 'plain pane carries none');
});

test('a mesh and a light survive the container bit for bit (drydock)', async () => {
  const mapDef = await loadMap('drydock');
  const tileSize = await libraryTileSize();
  const trims = buildTrimSolids(mapDef);
  const mesh = await meshWorld(mapDef, trims, tileSize, createSlicer(() => false, 1e12));
  const key = meshKey(mapDef, worldSurfaces(mapDef, trims), tileSize);
  const back = decodeWorldMesh(encodeWorldMesh(mesh, key));
  assert.equal(back.key, key);
  assert.equal(back.samples.count, mesh.samples.count);
  assert.deepEqual(back.stats, mesh.stats);
  assert.deepEqual([...back.batches.keys()], [...mesh.batches.keys()]);
  for (const [k, b] of mesh.batches) {
    const m = b.mesh;
    const d = back.batches.get(k).mesh;
    assert.equal(back.batches.get(k).surface, b.surface);
    assert.equal(d.count, m.count);
    assert.equal(d.indexCount, m.indexCount);
    sameBits(d.position, m.position.subarray(0, m.count * 3), `${k} position`);
    sameBits(d.normal, m.normal.subarray(0, m.count * 3), `${k} normal`);
    sameBits(d.color, m.color.subarray(0, m.count * 3), `${k} color`);
    sameBits(d.uv, m.uv.subarray(0, m.count * 2), `${k} uv`);
    sameBits(d.sample, m.sample.subarray(0, m.count), `${k} sample`);
    sameBits(d.index, m.index.subarray(0, m.indexCount), `${k} index`);
  }
  // Light: odd floats (NaN payloads aside) come back as the same bits.
  const values = new Float32Array([0, 1, 0.123456789, 4, 1e-30, 0.07, -0, 3.999999]);
  const light = decodeWorldLight(encodeWorldLight(values, 4, 8, 'k'));
  assert.equal(light.rays, 8);
  sameBits(light.values, values, 'light');
});

test('buildMap from the build-time asset draws the same world, bit for bit, as the code path; any other asset is refused (testrange)', async () => {
  const mapDef = await loadMap('testrange');
  const tileSize = await libraryTileSize();
  const [asset] = await buildWorldAssets({ maps: ['testrange'], rays: [8, NODE_RAYS], cacheDir: null });
  const { env, errors, state } = await makeEnv(tileSize);
  const asked = [];
  const build = async (loader) => {
    state.loader = loader;
    const handle = await env.buildMap(mapDef);
    assert.ok(handle);
    return { geometry: worldGeometry(handle), stats: handle.stats, asset: env.dev.stats().asset };
  };
  const code = await build(async () => null);
  assert.equal(code.asset, 'unavailable');
  const fast = await build(async (m, rays) => {
    asked.push([m.id, rays]);
    return decode(asset, NODE_RAYS);
  });
  assert.deepEqual(asked, [['testrange', NODE_RAYS]]);
  assert.equal(fast.asset, 'used');
  assert.ok(code.geometry.size > 0);
  assert.deepEqual([...fast.geometry.keys()], [...code.geometry.keys()]);
  for (const [name, x] of code.geometry) {
    const y = fast.geometry.get(name);
    assert.equal(y.material, x.material, `${name} material`);
    assert.equal(y.castShadow, x.castShadow);
    assert.deepEqual(Object.keys(y.attrs).sort(), Object.keys(x.attrs).sort(), `${name} attributes`);
    for (const k of Object.keys(x.attrs)) sameBits(y.attrs[k], x.attrs[k], `${name} ${k}`);
    sameBits(y.index, x.index, `${name} index`);
  }
  // The rest of the map (props, decals, cables, backdrop) is built the same way either way.
  assert.equal(fast.stats.triangles, code.stats.triangles);
  assert.equal(fast.stats.meshes, code.stats.meshes);

  // Baked with 8 rays; this build bakes with 16.
  assert.equal((await build(async () => decode(asset, 8))).asset, 'stale');
  // A surface file that failed to load leaves the generic tile, and other UVs.
  state.tileSize = (id) => (id === 'concrete' ? 3 : tileSize(id));
  assert.equal((await build(async () => decode(asset, NODE_RAYS))).asset, 'stale');
  state.tileSize = tileSize;
  // A loader that throws, or a download that is not there when the mesher is due.
  assert.equal(
    (await build(async () => {
      throw new Error('offline');
    })).asset,
    'unavailable',
  );
  let lateOpts = null;
  assert.equal(
    (await build((m, rays, opts) => {
      lateOpts = opts;
      assert.equal(opts.wanted(), true, 'wanted while the build waits for it');
      return new Promise(() => {});
    })).asset,
    'late',
  );
  assert.equal(lateOpts.wanted(), false, 'a late file is not wanted any more: the loader decodes nothing');
  assert.deepEqual(errors, []);
  env.dispose();

  // The keys name what the asset depends on.
  const trims = buildTrimSolids(mapDef);
  const k = meshKey(mapDef, worldSurfaces(mapDef, trims), tileSize);
  assert.match(k, new RegExp(`:${mapDef.hash >>> 0}:`));
  assert.notEqual(lightKey(k, 8, 0), lightKey(k, 12, 0));
  assert.notEqual(lightKey(k, 8, 0), lightKey(k, 8, 0.3));
});

test('the browser loader: the manifest names both files or nothing is fetched; a broken file is null', async () => {
  assert.equal(readManifest(undefined), null);
  const doc = (content) => ({ querySelector: () => ({ getAttribute: () => content }) });
  assert.equal(readManifest(doc('not json')), null);
  assert.equal(readManifest(doc(JSON.stringify({ format: 99, maps: {} }))), null);
  const manifest = readManifest(doc(JSON.stringify({ format: 1, maps: { testrange: { mesh: '/m.bin', light: { 8: '/l8.bin' } } } })));
  assert.ok(manifest);
  const fetched = [];
  const fetchBytes = async (url) => {
    fetched.push(url);
    return new Uint8Array([1, 2, 3]);
  };
  // No light file for 16 rays: nothing fetched.
  assert.equal(await loadWorldAsset({ id: 'testrange' }, 16, { manifest, fetchBytes }), null);
  assert.deepEqual(fetched, []);
  // Both named, but not world assets: null, never a throw.
  assert.equal(await loadWorldAsset({ id: 'testrange' }, 8, { manifest, fetchBytes }), null);
  assert.deepEqual(fetched.sort(), ['/l8.bin', '/m.bin']);
  assert.equal(await loadWorldAsset({ id: 'drydock' }, 8, { manifest, fetchBytes }), null);
});

test('the asset cache key does not need a node_modules beside the sources (a worktree whose node_modules is elsewhere)', () => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const bare = mkdtempSync(join(tmpdir(), 'unkneel-worldkey-'));
  try {
    // Exactly the files the key reads, and no node_modules.
    for (const f of sourceFiles(root)) cpSync(f, join(bare, relative(root, f)));
    assert.equal(sourceHash([8, 16], bare), sourceHash([8, 16], root), 'the same sources, the same key');
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test('a warm-up that never finishes cannot strand a load: the map goes in after the cap, and it is reported', async () => {
  const mapDef = await loadMap('testrange');
  const tileSize = await libraryTileSize();
  const errors = [];
  const env = createEnvironment({ loadWorldAsset: null, warmWaitMs: 400 });
  env.init({
    debug: { reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} },
    materials: { getTileSize: tileSize, getMaterial: () => null, getFinish: () => null, warmup: () => new Promise(() => {}) },
  });
  await env.dev.ready();
  const handle = await env.buildMap(mapDef);
  assert.ok(handle, 'built');
  assert.ok(errors.some((e) => /materials\.warmup/.test(e) && /400 ms/.test(e)), errors.join(' | '));
  env.dispose();
});

test('the browser loader decodes nothing once the build has dropped the files', async () => {
  const [asset] = await buildWorldAssets({ maps: ['testrange'], rays: [8], cacheDir: null });
  const manifest = { format: 1, maps: { testrange: { mesh: '/m', light: { 8: '/l' } } } };
  const fetchBytes = async (url) => gunzipSync(url === '/m' ? asset.mesh : asset.light[8]);
  const used = await loadWorldAsset({ id: 'testrange' }, 8, { manifest, fetchBytes, wanted: () => true });
  assert.ok(used && used.mesh.batches.size > 0 && typeof used.decodeMs === 'number');
  assert.equal(await loadWorldAsset({ id: 'testrange' }, 8, { manifest, fetchBytes, wanted: () => false }), null);
});

test('the world asset downloads start at once: they never wait for the codec chunk, only the decoding does (firstmin-2)', async () => {
  // A slow codec chunk (2.7 s once) held the request back and nearly cost a match load its 1.5 s window.
  const [asset] = await buildWorldAssets({ maps: ['testrange'], rays: [8], cacheDir: null });
  const manifest = { format: 1, maps: { testrange: { mesh: '/m', light: { 8: '/l' } } } };
  const fetched = [];
  const fetchBytes = async (url) => {
    fetched.push(url);
    return gunzipSync(url === '/m' ? asset.mesh : asset.light[8]);
  };
  let codecAsked = 0;
  let codecArrives = () => {};
  const codecChunk = new Promise((resolve) => (codecArrives = resolve));
  const load = worldAssetLoader(() => {
    codecAsked++;
    return codecChunk;
  });
  const result = load({ id: 'testrange' }, 8, { manifest, fetchBytes, wanted: () => true });
  // Both requests are out in the same task as the call, the codec chunk still on its way.
  assert.deepEqual(fetched.sort(), ['/l', '/m']);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(codecAsked, 1, 'the codec is asked for once the files are in');
  codecArrives(await import('../client/src/world/assetCodec.js'));
  const used = await result;
  assert.ok(used && used.mesh.batches.size > 0 && used.light.count === used.mesh.samples.count, 'decoded once the codec came');
  assert.equal(typeof used.fetchMs, 'number');
  assert.equal(typeof used.decodeMs, 'number');
  // No files for this map: no request, and no codec needed.
  fetched.length = 0;
  codecAsked = 0;
  assert.equal(await load({ id: 'drydock' }, 8, { manifest, fetchBytes }), null);
  assert.deepEqual(fetched, []);
  assert.equal(codecAsked, 0);
});

/** An environment whose mesher chunk import is scripted: `fails` failures, then the real module. */
async function mesherEnv(tileSize, loader, fails) {
  const errors = [];
  const imports = [];
  let labels = [];
  const env = createEnvironment({
    loadWorldAsset: loader,
    mesherRetryMs: 20,
    importMesher: () => {
      imports.push(labels[labels.length - 1] || '');
      if (imports.length <= fails) return Promise.reject(new Error('chunk fetch failed'));
      return import('../client/src/world/staticWorld.js');
    },
  });
  env.init({
    debug: { reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} },
    materials: { getTileSize: tileSize, getMaterial: () => null, getFinish: () => null },
  });
  await env.dev.ready();
  const build = (mapDef) =>
    env.buildMap(mapDef, {
      onProgress: (f, label) => {
        if (labels[labels.length - 1] !== label) labels.push(label);
      },
    });
  return { env, errors, imports, build, reset: () => (labels = []) };
}

test('the asset misses and the mesher chunk fails once: asked for at once, retried, and the map builds', async () => {
  const mapDef = await loadMap('testrange');
  const tileSize = await libraryTileSize();
  const m = await mesherEnv(tileSize, async () => null, 1);
  const handle = await m.build(mapDef);
  assert.ok(handle && handle.group.children.some((o) => o.name.startsWith('world:')), 'the world is there');
  assert.equal(m.env.dev.stats().asset, 'unavailable');
  assert.equal(m.imports.length, 2, 'one failure, one retry');
  // Asked for the moment the asset was known to be missing, not when the mesher was due.
  assert.equal(m.imports[0], 'Generating materials');
  m.env.dispose();
});

test('the mesher chunk fails twice: the build rejects WORLD_UNAVAILABLE (no world-less match), and a later build tries again', async () => {
  const mapDef = await loadMap('testrange');
  const tileSize = await libraryTileSize();
  const m = await mesherEnv(tileSize, async () => null, 2);
  await assert.rejects(m.build(mapDef), (err) => err.code === 'WORLD_UNAVAILABLE');
  assert.equal(m.env.current, null);
  assert.equal(m.imports.length, 2);
  const again = await m.build(mapDef);
  assert.ok(again, 'the next load imports it afresh');
  m.env.dispose();
});

test('a cancelled build stops waiting for its textures and its final compile at once, and drops its textures still queued in the workers (load-2 review)', async (t) => {
  // CrazyGames' early world superseded by another map: that map's build must not sit behind it (the
  // texture wait was up to 20 s, the final compile 4 s).
  const mapDef = await loadMap('testrange');
  const tileSize = await libraryTileSize();
  const attempt = async (stage) => {
    let cancelled = false;
    let cancelledAt = 0;
    const cancel = () => {
      cancelled = true;
      cancelledAt = performance.now();
    };
    let dropped = 0;
    let warmOpts = null;
    const env = createEnvironment({ loadWorldAsset: null });
    env.init({
      debug: { reportError() {}, registerCommand() {} },
      materials: {
        getTileSize: tileSize,
        getMaterial: () => null,
        getFinish: () => null,
        warmup: (ids, progress, opts) => {
          warmOpts = opts;
          return stage === 'textures' ? new Promise(() => {}) : Promise.resolve();
        },
        dropQueued: () => dropped++,
      },
      engine: {
        scene: { add: () => (stage === 'compile' ? cancel() : undefined) },
        precompile: () => new Promise(() => {}),
      },
    });
    await env.dev.ready();
    const handle = await env.buildMap(mapDef, {
      isCancelled: () => cancelled,
      onProgress: (f, label) => {
        if (stage === 'textures' && label === 'Dressing the set' && f >= 0.96 && !cancelled) cancel();
      },
    });
    const waited = performance.now() - cancelledAt;
    assert.equal(handle, null, `${stage}: cancelled`);
    assert.ok(typeof warmOpts?.isCancelled === 'function' && warmOpts.isCancelled() === true, `${stage}: the warm-up is told it is cancelled`);
    assert.ok(dropped >= 1, `${stage}: the workers' queue is dropped`);
    assert.ok(cancelledAt > 0, `${stage}: the build was cancelled`);
    env.dispose();
    return waited;
  };
  for (const stage of ['textures', 'compile']) {
    let waited = await attempt(stage);
    // A starved timer callback can delay the cancel poll past the bound while the behaviour is right;
    // a real regression fails both runs. The 1000 ms bound is unchanged.
    if (waited >= 1000) {
      t.diagnostic(`${stage}: cancel to end over the 1000 ms bound (${Math.round(waited)} ms), measured again`);
      waited = await attempt(stage);
    }
    assert.ok(waited < 1000, `${stage}: ${Math.round(waited)} ms from the cancel to the end`);
  }
});

// The production asset build must fail loudly (naming the map) when a map it would ship does not
// build; initMaps({build:true}) only marks it unavailable, so without this guard vite build stays
// green while that map quietly ships no assets. These run last: they poison their registered ids
// for the rest of this process.
test('buildWorldAssets: a requested map that fails to build throws naming that map', async () => {
  registerMap({ id: 'unit_broken_world', name: 'Broken World', devOnly: true }, () => {
    throw new Error('boom-build');
  });
  await assert.rejects(buildWorldAssets({ maps: ['unit_broken_world'], rays: [8], cacheDir: null }), (err) => {
    assert.match(err.message, /world assets: maps failed to build: unit_broken_world: boom-build/);
    return true;
  });
});

test('buildWorldAssets: a full catalogue build fails naming a catalogue map that fails to build', async () => {
  registerMap({ id: 'cordon', name: 'Cordon', devOnly: false }, () => {
    throw new Error('cordon-boom');
  });
  await assert.rejects(buildWorldAssets({ rays: [8], cacheDir: null }), (err) => {
    assert.match(err.message, /world assets: maps failed to build: cordon: cordon-boom/);
    return true;
  });
});
