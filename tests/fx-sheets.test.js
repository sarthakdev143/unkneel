// fx's two procedural sheets (the sprite atlas and the bullet-hole sheet) are painted in a worker
// (fx/sheetWorker.js), so their per-pixel work leaves the main thread while the boot and the world
// build go on (load-2, CONTRACT 9.10). The worker paints exactly what the main thread would; without a
// worker, or with one that fails, fx paints them itself in slices as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHash } from 'node:crypto';
import { createEventBus } from '../shared/events.js';
import { createSpriteAtlas } from '../client/src/fx/atlas.js';
import { createDecalAtlas } from '../client/src/fx/decalAtlas.js';
import { paintSheets } from '../client/src/fx/sheetWorker.js';
import { createFx, prepare, SHEET_WORKER_MS } from '../client/src/fx/index.js';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('the worker paints the sheets byte for byte as the main thread does (512 and 1024 px)', () => {
  for (const size of [512, 1024]) {
    const { message, transfer } = paintSheets(size);
    const atlas = createSpriteAtlas(size);
    const decal = createDecalAtlas(size);
    assert.equal(message.atlas.size, size);
    assert.equal(hash(message.atlas.data), hash(atlas.data), `sprite atlas ${size}`);
    assert.deepEqual([...message.atlas.cells], [...atlas.cells], `cells ${size}`);
    assert.equal(message.decal.size, size);
    assert.equal(hash(message.decal.data), hash(decal.data), `decal sheet ${size}`);
    // The pixel buffers go back without a copy.
    assert.ok(transfer.includes(message.atlas.data.buffer) && transfer.includes(message.decal.data.buffer));
  }
});

/** A Worker as the browser makes one, running the real sheet painter on a later task. */
function fakeWorker({ fail = false, silent = false, slowMs = 5 } = {}) {
  const made = [];
  class FakeWorker {
    constructor(url, opts) {
      this.url = String(url);
      this.opts = opts;
      this.terminated = false;
      made.push(this);
    }
    postMessage(msg) {
      (this.posted ||= []).push(msg);
      if (silent) return;
      // As the real one: it says it has started, then paints.
      if (!fail) setTimeout(() => this.onmessage?.({ data: { started: true } }), 1);
      setTimeout(() => {
        if (fail) this.onerror?.({ message: 'worker failed' });
        else this.onmessage?.({ data: paintSheets(msg.size).message });
      }, slowMs);
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { FakeWorker, made };
}

function fxCtx(textureSize = 512) {
  const commands = {};
  const errors = [];
  return {
    commands,
    errors,
    events: createEventBus(),
    debug: { reportError: (s, e) => errors.push(`${s}: ${e?.message}`), registerCommand: (name, fn) => (commands[name] = fn) },
    engine: {
      scene: new THREE.Scene(),
      viewScene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      getQuality: () => ({ preset: textureSize <= 512 ? 'low' : 'high', params: { particleScale: 1, decalMax: 256, textureSize } }),
      getMaxAnisotropy: () => 4,
    },
  };
}

async function initFx(opts, ctx = fxCtx()) {
  const { commands, errors } = ctx;
  const fx = createFx(opts);
  await fx.init(ctx);
  return { fx, stats: () => commands['fx.stats'](), errors };
}

test('fx paints its sheets in a worker when there is one, and the texture holds the worker\'s pixels', async () => {
  const saved = globalThis.Worker;
  const { FakeWorker, made } = fakeWorker();
  globalThis.Worker = FakeWorker;
  try {
    const { stats, errors } = await initFx();
    assert.equal(made.length, 1, 'one worker');
    assert.equal(made[0].opts?.type, 'module');
    assert.match(made[0].url, /sheetWorker/);
    assert.equal(made[0].terminated, true, 'let go once it answered');
    assert.equal(stats().sheets, 'worker');
    assert.deepEqual(errors, []);
  } finally {
    globalThis.Worker = saved;
  }
});

test('without a worker, or when it fails, fx paints the sheets itself (in slices, as before)', async () => {
  const saved = globalThis.Worker;
  try {
    delete globalThis.Worker;
    assert.equal((await initFx()).stats().sheets, 'main');
    const { FakeWorker } = fakeWorker({ fail: true });
    globalThis.Worker = FakeWorker;
    const failed = await initFx();
    assert.equal(failed.stats().sheets, 'main');
  } finally {
    globalThis.Worker = saved;
  }
});

test('a sheet worker that never answers holds the boot at most SHEET_WORKER_MS (4 s at most), then fx paints the sheets itself', async () => {
  // load-2 review: it was 15 s, all of it the boot's.
  assert.ok(SHEET_WORKER_MS >= 3000 && SHEET_WORKER_MS <= 4000, String(SHEET_WORKER_MS));
  const saved = globalThis.Worker;
  const { FakeWorker, made } = fakeWorker({ silent: true });
  globalThis.Worker = FakeWorker;
  try {
    const t0 = performance.now();
    const { stats } = await initFx({ sheetWorkerMs: 60 });
    assert.ok(performance.now() - t0 < 3000);
    assert.equal(stats().sheets, 'main');
    assert.equal(made[0].terminated, true, 'the silent worker is let go');
  } finally {
    globalThis.Worker = saved;
  }
});

test('a sheet worker that has started is waited for past SHEET_WORKER_MS (a slow machine): its sheets, not a second painting', async () => {
  const saved = globalThis.Worker;
  const { FakeWorker } = fakeWorker({ slowMs: 200 });
  globalThis.Worker = FakeWorker;
  try {
    const { stats } = await initFx({ sheetWorkerMs: 60 });
    assert.equal(stats().sheets, 'worker');
  } finally {
    globalThis.Worker = saved;
  }
});

test('the worker says it has started before it paints (so a slow machine is told from a silent worker)', async () => {
  const posted = [];
  const had = globalThis.self;
  globalThis.self = { postMessage: (m) => posted.push(m) };
  try {
    // A fresh instance of the module in a worker-like scope.
    await import('../client/src/fx/sheetWorker.js?in-worker');
    globalThis.self.onmessage({ data: { size: 512 } });
    assert.deepEqual(posted[0], { started: true });
    assert.equal(posted[1]?.atlas?.size, 512);
  } finally {
    globalThis.self = had;
  }
});

test('prepare(ctx) (the app calls it once the engine is up, before the init of fx: coldstart) starts the sheets; init takes them: one worker, one painting', async () => {
  const saved = globalThis.Worker;
  const { FakeWorker, made } = fakeWorker({ slowMs: 30 });
  globalThis.Worker = FakeWorker;
  try {
    const ctx = fxCtx(512);
    prepare(ctx);
    assert.equal(made.length, 1, 'the worker is made by prepare, before init');
    assert.deepEqual(made[0].posted, [{ size: 512 }], 'asked for the size of the preset');
    const { stats, errors } = await initFx(undefined, ctx);
    assert.equal(made.length, 1, 'init made no second worker');
    assert.equal(stats().sheets, 'worker');
    assert.deepEqual(errors, []);
    // Taken once: a later fx (a new instance) paints its own.
    await initFx(undefined, fxCtx(512));
    assert.equal(made.length, 2);
  } finally {
    globalThis.Worker = saved;
  }
});

test('sheets prepared at another size are not used (the preset changed before init): init paints its own size; a prepared worker that fails falls back to the main thread', async () => {
  const saved = globalThis.Worker;
  try {
    const { FakeWorker, made } = fakeWorker({ slowMs: 5 });
    globalThis.Worker = FakeWorker;
    prepare(fxCtx(1024));
    const { stats } = await initFx(undefined, fxCtx(512));
    assert.equal(made.length, 2, 'a second worker, at 512 px');
    assert.deepEqual(made[1].posted, [{ size: 512 }]);
    assert.equal(stats().sheets, 'worker');
    const failing = fakeWorker({ fail: true });
    globalThis.Worker = failing.FakeWorker;
    prepare(fxCtx(512));
    assert.equal((await initFx(undefined, fxCtx(512))).stats().sheets, 'main');
  } finally {
    globalThis.Worker = saved;
  }
});

test('prepare without an engine, or without workers, does nothing (init paints as before)', async () => {
  const saved = globalThis.Worker;
  try {
    delete globalThis.Worker;
    prepare({});
    prepare(fxCtx(512));
    assert.equal((await initFx()).stats().sheets, 'main');
  } finally {
    globalThis.Worker = saved;
  }
});
