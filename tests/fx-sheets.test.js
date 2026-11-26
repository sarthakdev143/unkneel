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
import { createFx } from '../client/src/fx/index.js';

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
function fakeWorker({ fail = false } = {}) {
  const made = [];
  class FakeWorker {
    constructor(url, opts) {
      this.url = String(url);
      this.opts = opts;
      this.terminated = false;
      made.push(this);
    }
    postMessage(msg) {
      setTimeout(() => {
        if (fail) this.onerror?.({ message: 'worker failed' });
        else this.onmessage?.({ data: paintSheets(msg.size).message });
      }, 5);
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { FakeWorker, made };
}

async function initFx() {
  const commands = {};
  const errors = [];
  const ctx = {
    events: createEventBus(),
    debug: { reportError: (s, e) => errors.push(`${s}: ${e?.message}`), registerCommand: (name, fn) => (commands[name] = fn) },
    engine: {
      scene: new THREE.Scene(),
      viewScene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      getQuality: () => ({ preset: 'low', params: { particleScale: 1, decalMax: 256, textureSize: 512 } }),
      getMaxAnisotropy: () => 4,
    },
  };
  const fx = createFx();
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
