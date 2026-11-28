// The decal atlas painted off the main thread (world/decalWorker.js, CONTRACT 9.7, home-smooth): its
// canvas work was 90-230 ms of rasterisation per cell slice in Home's backdrop build. The page packs
// the cells and hands them (each with a plain description of its painter) to a worker that paints them
// on an OffscreenCanvas with the page's own code (decalPaint.js); the page paints them itself, in
// slices as before, when there is no such worker, when it never starts, or when it fails. Under Node
// with recording fakes: a 2D context, the document, a Worker and the worker's scope.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecalAtlas, spawnDecalPainter, dropDecalPainter, loadPainter } from '../client/src/world/decalAtlas.js';
import { PAINT_OFF_START_MS } from '../client/src/world/decalPainter.js';

// The paint worker's client is a chunk the page asks for as a build starts: in before every test here.
await loadPainter();
import { paintAtlas, painterOf, FONT } from '../client/src/world/decalPaint.js';
import { DECAL_ART } from '../client/src/world/decalArt.js';
import { createSlicer } from '../client/src/world/util.js';
import { createDecalLayer } from '../client/src/world/decals.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A 2D context that records what is drawn; its pixels are a function of everything drawn so far. */
function fakeContext(log) {
  const gradient = () => ({ addColorStop: (...a) => log.push(['stop', ...a]) });
  const ctx = new Proxy(
    {},
    {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'measureText') return (t) => ({ width: String(t).length * 10 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient') return (...a) => (log.push([key, ...a]), gradient());
        if (key === 'getImageData') {
          return (x, y, w, h) => {
            log.push(['getImageData', x, y, w, h]);
            const data = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < data.length; i++) data[i] = (log.length * 31 + i * 7) & 255;
            return { data };
          };
        }
        if (key === 'letterSpacing') return target.letterSpacing ?? '0px';
        return (...a) => log.push([key, ...a]);
      },
      set(target, key, value) {
        log.push(['set', key, typeof value === 'object' ? 'gradient' : value]);
        target[key] = value;
        return true;
      },
      has: (target, key) => key === 'letterSpacing' || key in target,
    },
  );
  return ctx;
}

/** A page document whose canvases are fakeContext()s writing to `log`. */
function fakeDocument(log) {
  const made = [];
  return {
    made,
    createElement: (tag) => {
      const canvas = { tag, width: 0, height: 0, getContext: () => fakeContext(log) };
      made.push(canvas);
      return canvas;
    },
    fonts: { load: async () => [] },
  };
}

/** An atlas with one cell of every kind. */
function fill(atlas) {
  atlas.white();
  atlas.text('BAY 4', 'stencil', 5, 0.3);
  atlas.text('NO ENTRY', 'plain', 6, 0.2);
  atlas.text('ROZE', 'spray', 3, 0.4);
  atlas.poster('LOST DOG', 2);
  for (const kind of ['oil_stain', 'graffiti', 'road_dash']) atlas.cell(`${kind}:0`, DECAL_ART[kind].w, DECAL_ART[kind].h, { k: 'art', kind }, 7919);
}

async function withGlobals(globals, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(globals)) {
    saved[k] = globalThis[k];
    globalThis[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
}

/** A Worker that answers as decalWorker.js does, painting with paintAtlas on a recording context. */
function fakeWorker({ starts = true, fails = false, slowMs = 5, log = [], startsAfterMs = 1 } = {}) {
  const made = [];
  class FakeWorker {
    constructor(url) {
      this.url = String(url);
      this.posted = [];
      this.terminated = false;
      made.push(this);
    }
    postMessage(m) {
      this.posted.push(m);
      if (!starts) return;
      // As decalWorker.js: its first message, whatever it is, is answered with started; a paint, with the pixels.
      if (this.posted.length === 1) setTimeout(() => this.onmessage?.({ data: { started: true } }), startsAfterMs);
      if (m.type !== 'paint') return;
      setTimeout(() => {
        if (this.terminated) return;
        if (fails) return this.onmessage?.({ data: { error: 'no fonts in this worker' } });
        const data = paintAtlas(fakeContext(log), m.cells, m.size);
        this.onmessage?.({ data: { data, ms: { font: 3, fontWait: 0, paint: 9 } } });
      }, slowMs);
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { FakeWorker, made };
}

/** A build's sliced paint (decals.js): start, then settle; the texture, or null (disposed) when the build went. */
async function sliced(atlas, slicer, isCancelled) {
  const started = atlas.start(isCancelled);
  if (!started) return null;
  if (await started.settle(slicer)) return started.texture;
  started.texture.dispose();
  return null;
}

test('every cell kind has a painter from its plain description, and the descriptions cross a structured clone', () => {
  const atlas = createDecalAtlas({ size: 256, anisotropy: 1, worker: false });
  fill(atlas);
  for (const kind of Object.keys(DECAL_ART)) assert.equal(typeof painterOf({ k: 'art', kind }), 'function', kind);
  for (const desc of [{ k: 'text', text: 'A', style: 'stencil' }, { k: 'poster', text: 'B' }, { k: 'white' }]) assert.equal(typeof painterOf(desc), 'function', desc.k);
  assert.equal(painterOf({ k: 'art', kind: 'nope' }), null);
  assert.equal(painterOf(null), null);
  assert.match(FONT, /^"Barlow Condensed"/);
});

test('the worker paints the atlas exactly as the page does: the same drawing, in the same order, the same pixels', async () => {
  const pageLog = [];
  const page = await withGlobals({ document: fakeDocument(pageLog) }, async () => {
    const atlas = createDecalAtlas({ size: 256, anisotropy: 1, worker: false });
    fill(atlas);
    const tex = await sliced(atlas, createSlicer(() => false, 1000));
    return { data: tex.image.data, cells: atlas };
  });
  const workerLog = [];
  const { FakeWorker, made } = fakeWorker({ log: workerLog });
  const off = await withGlobals({ document: fakeDocument([]), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 256, anisotropy: 1 });
    fill(atlas);
    const tex = await sliced(atlas, createSlicer(() => false, 1000));
    return { data: tex.image.data };
  });
  assert.equal(made.length, 1, 'one worker');
  const msg = made[0].posted.find((p) => p.type === 'paint');
  assert.equal(msg.size, 256);
  assert.equal(msg.cells.length, 8);
  assert.ok(msg.cells.every((c) => c.desc && typeof c.desc.k === 'string'), 'each cell goes with its description');
  assert.match(msg.font, /barlow-condensed-latin-700-normal\.woff2$/, 'the worker loads the lettering face itself');
  assert.doesNotThrow(() => structuredClone(msg), 'the message crosses to the worker');
  assert.ok(pageLog.length > 100, 'the page drew');
  assert.deepEqual(workerLog, pageLog, 'the same calls, in the same order');
  assert.deepEqual(off.data, page.data, 'the same pixels');
});

test('off the main thread the page draws nothing; with no worker, one that never starts, or one that fails, it paints the atlas itself', async () => {
  for (const [label, opts] of [['ok', {}], ['slow, but started', { slowMs: 150 }], ['never starts', { starts: false }], ['fails', { fails: true }]]) {
    const pageLog = [];
    const doc = fakeDocument(pageLog);
    const { FakeWorker, made } = fakeWorker(opts);
    const tex = await withGlobals({ document: doc, Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
      const atlas = createDecalAtlas({ size: 128, anisotropy: 1, workerStartMs: 40 });
      fill(atlas);
      return sliced(atlas, createSlicer(() => false, 1000));
    });
    assert.ok(tex && tex.image.data.length === 128 * 128 * 4, `${label}: an atlas`);
    assert.equal(made[0].terminated, true, `${label}: the worker is let go`);
    if (label === 'ok' || label === 'slow, but started') assert.equal(pageLog.filter((l) => l[0] === 'getImageData').length, 0, `${label}: the page painted nothing`);
    else assert.ok(pageLog.filter((l) => l[0] === 'getImageData').length === 8, `${label}: the page painted every cell`);
  }
  // No OffscreenCanvas: the page's slices, and no worker at all.
  const { FakeWorker, made } = fakeWorker();
  const pageLog = [];
  await withGlobals({ document: fakeDocument(pageLog), Worker: FakeWorker, OffscreenCanvas: undefined }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    fill(atlas);
    assert.ok(await sliced(atlas, createSlicer(() => false, 1000)));
  });
  assert.equal(made.length, 0);
  assert.ok(pageLog.length > 0);
  assert.ok(PAINT_OFF_START_MS >= 1000 && PAINT_OFF_START_MS <= 10000);
});

test('a build gone while the worker paints gets no atlas, and the worker is stopped', async () => {
  let gone = false;
  const { FakeWorker, made } = fakeWorker({ slowMs: 400 });
  const tex = await withGlobals({ document: fakeDocument([]), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    fill(atlas);
    const pending = sliced(atlas, createSlicer(() => gone, 1000), () => gone);
    await wait(60);
    gone = true;
    return pending;
  });
  assert.equal(tex, null);
  assert.equal(made[0].terminated, true);
});

test('decalWorker.js says it started, loads the face, paints on an OffscreenCanvas and sends the pixels back without a copy; without fonts it says so', async () => {
  const posted = [];
  const faces = [];
  class FakeFontFace {
    constructor(family, src, desc) {
      this.family = family;
      this.src = src;
      this.desc = desc;
    }
    async load() {
      return this;
    }
  }
  const self = { postMessage: (m, transfer) => posted.push({ m, transfer }), fonts: { add: (f) => faces.push(f) } };
  const atlas = createDecalAtlas({ size: 64, anisotropy: 1, worker: false });
  atlas.white();
  atlas.text('A1', 'plain', 2, 0.2);
  await withGlobals({ self, FontFace: FakeFontFace, OffscreenCanvas: class { getContext() { return fakeContext([]); } } }, async () => {
    await import(`../client/src/world/decalWorker.js?scope=${Date.now()}`);
    const cells = [
      { key: 'white', desc: { k: 'white' }, x: 3, y: 3, w: 12, h: 12, pw: 12, ph: 12, seed: 1 },
      { key: 'text', desc: { k: 'text', text: 'A1', style: 'plain' }, x: 20, y: 3, w: 40, h: 40, pw: 30, ph: 30, seed: 2 },
    ];
    // Spawned ahead: the face first (answered with started at once), the paint later.
    await self.onmessage({ data: { type: 'font', font: '/assets/barlow.woff2' } });
    assert.deepEqual(posted.map((p) => p.m), [{ started: true }]);
    assert.equal(faces.length, 1, 'the face loads on the first message that names it');
    await self.onmessage({ data: { type: 'paint', size: 64, scratchW: 46, scratchH: 46, font: '/assets/barlow.woff2', cells } });
    assert.equal(faces.length, 1, 'once');
    assert.equal(posted.filter((p) => p.m.started).length, 1, 'started said once');
    const sent = posted[1];
    assert.equal(faces[0].family, 'Barlow Condensed');
    assert.equal(faces[0].desc.weight, '700');
    assert.ok(sent.m.data instanceof Uint8Array && sent.m.data.length === 64 * 64 * 4);
    assert.deepEqual(sent.transfer, [sent.m.data.buffer], 'transferred');
    assert.deepEqual(Object.keys(sent.m.ms).sort(), ['font', 'fontWait', 'paint'], 'with its own timings');
    // A worker without fonts (a fresh one): it starts, and says it cannot.
    posted.length = 0;
    self.fonts = null;
    await import(`../client/src/world/decalWorker.js?scope=nofonts${Date.now()}`);
    await self.onmessage({ data: { type: 'paint', size: 64, scratchW: 46, scratchH: 46, font: '/assets/barlow.woff2', cells } });
    assert.deepEqual(posted.map((p) => Object.keys(p.m)[0]), ['started', 'error']);
  });
});

test('spawned ahead (prewarm), the worker loads the face before the atlas is asked for and paints it (no second worker); unused, release lets it go; the build says where the atlas was painted', async () => {
  const { FakeWorker, made } = fakeWorker();
  await withGlobals({ document: fakeDocument([]), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    atlas.prewarm();
    assert.equal(made.length, 1, 'spawned');
    assert.deepEqual(made[0].posted.map((m) => m.type), ['font'], 'told its face at once');
    assert.match(made[0].posted[0].font, /barlow-condensed-latin-700-normal\.woff2$/);
    atlas.prewarm();
    assert.equal(made.length, 1, 'once');
    fill(atlas);
    await wait(10);
    const tex = await sliced(atlas, createSlicer(() => false, 1000));
    assert.ok(tex);
    assert.equal(made.length, 1, 'the same worker painted it');
    assert.deepEqual(made[0].posted.map((m) => m.type), ['font', 'paint']);
    assert.equal(made[0].terminated, true);
    assert.equal(atlas.paintInfo.where, 'worker');
    assert.ok(atlas.paintInfo.ms.start >= 0 && atlas.paintInfo.ms.paint === 9 && atlas.paintInfo.ms.wait >= 0, JSON.stringify(atlas.paintInfo));
    // Unused: let go.
    const spare = createDecalAtlas({ size: 128, anisotropy: 1 });
    spare.prewarm();
    spare.release();
    assert.equal(made[1].terminated, true);
  });
  // On the page: it says so.
  await withGlobals({ document: fakeDocument([]), Worker: undefined, OffscreenCanvas: undefined }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    atlas.prewarm();
    fill(atlas);
    await sliced(atlas, createSlicer(() => false, 1000));
    assert.equal(atlas.paintInfo.where, 'page');
  });
});

test('start(): the atlas comes back at once, blank, with every cell placed, and the build goes on; settle() puts the worker\'s pixels in (the page\'s own when it cannot, none when the build is gone)', async () => {
  // The page's pixels, for the comparison.
  const page = await withGlobals({ document: fakeDocument([]) }, async () => {
    const atlas = createDecalAtlas({ size: 256, anisotropy: 1, worker: false });
    fill(atlas);
    return (await sliced(atlas, createSlicer(() => false, 1000))).image.data;
  });
  const { FakeWorker, made } = fakeWorker({ slowMs: 60 });
  await withGlobals({ document: fakeDocument([]), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 256, anisotropy: 1 });
    fill(atlas);
    const started = atlas.start();
    assert.ok(started.texture.isDataTexture);
    assert.ok(started.texture.image.data.every((v) => v === 0), 'blank while the worker paints');
    const cell = atlas.white();
    assert.ok(atlas.uv(cell).every((v) => v > 0 && v < 1), 'every cell has its place already');
    assert.equal(made.length, 1);
    const version = started.texture.version;
    assert.equal(await started.settle(createSlicer(() => false, 1000)), true);
    assert.deepEqual(started.texture.image.data, page, 'the worker\'s pixels, the same as the page\'s');
    assert.ok(started.texture.version > version, 'and the texture uploads them');
    assert.equal(atlas.paintInfo.where, 'worker');
  });
  // A worker that fails: settle paints on the page.
  const failing = fakeWorker({ fails: true });
  const log = [];
  await withGlobals({ document: fakeDocument(log), Worker: failing.FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 256, anisotropy: 1 });
    fill(atlas);
    const started = atlas.start();
    assert.equal(await started.settle(createSlicer(() => false, 1000)), true);
    assert.equal(log.filter((l) => l[0] === 'getImageData').length, 8, 'the page painted every cell');
    assert.equal(atlas.paintInfo.where, 'page');
  });
  // The build gone while the worker paints.
  let gone = false;
  const slow = fakeWorker({ slowMs: 400 });
  await withGlobals({ document: fakeDocument([]), Worker: slow.FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    fill(atlas);
    const started = atlas.start(() => gone);
    gone = true;
    assert.equal(await started.settle(createSlicer(() => gone, 1000)), false);
    assert.equal(slow.made[0].terminated, true);
  });
});

test('spawnDecalPainter(): a worker spawned as the build starts is the one the next atlas takes', async () => {
  const { FakeWorker, made } = fakeWorker();
  await withGlobals({ document: fakeDocument([]), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    spawnDecalPainter();
    spawnDecalPainter();
    // Its client (a chunk of its own) comes in first.
    await wait(0);
    assert.equal(made.length, 1, 'one spare');
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1 });
    atlas.prewarm();
    assert.equal(made.length, 1, 'taken, not a second one');
    fill(atlas);
    assert.ok(await sliced(atlas, createSlicer(() => false, 1000)));
    assert.equal(made[0].posted.filter((m) => m.type === 'paint').length, 1, 'the spare painted it');
    spawnDecalPainter();
    await wait(0);
    dropDecalPainter();
    assert.equal(made[1].terminated, true, 'dropped');
    // Dropped as it is asked for: nothing is left running.
    spawnDecalPainter();
    dropDecalPainter();
    await wait(0);
    assert.ok(made.slice(2).every((w) => w.terminated), 'none left running');
  });
});

test('a build no longer Home\'s when its atlas is packed (worker() false at start) has the page paint it: the worker spawned ahead for it and the build\'s spare are let go, none is made', async () => {
  const { FakeWorker, made } = fakeWorker();
  const log = [];
  let homeStill = true;
  await withGlobals({ document: fakeDocument(log), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1, worker: () => homeStill });
    atlas.prewarm();
    assert.equal(made.length, 1, 'spawned ahead while still Home\'s');
    spawnDecalPainter();
    await wait(0);
    assert.equal(made.length, 2, 'and a spare');
    // A match load takes the build over.
    homeStill = false;
    fill(atlas);
    const tex = await sliced(atlas, createSlicer(() => false, 1000));
    assert.ok(tex && tex.image.data.length === 128 * 128 * 4, 'an atlas');
    assert.equal(made.length, 2, 'no worker made for it');
    assert.ok(made.every((w) => w.terminated), 'both let go');
    assert.equal(made[0].posted.filter((m) => m.type === 'paint').length, 0, 'nothing asked of them');
    assert.equal(log.filter((l) => l[0] === 'getImageData').length, 8, 'the page painted every cell');
    assert.equal(atlas.paintInfo.where, 'page');
    // Taken over before its props: nothing is spawned ahead either.
    const late = createDecalAtlas({ size: 128, anisotropy: 1, worker: () => false });
    late.prewarm();
    assert.equal(made.length, 2);
  });
});

test('a worker spawned ahead that is slow to start is not given up on before anything is asked of it: its start clock runs from the paint\'s request', async () => {
  const { FakeWorker, made } = fakeWorker({ startsAfterMs: 120 });
  const log = [];
  await withGlobals({ document: fakeDocument(log), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const atlas = createDecalAtlas({ size: 128, anisotropy: 1, workerStartMs: 100 });
    atlas.prewarm();
    // Longer than its start clock, before the atlas is asked for.
    await wait(110);
    fill(atlas);
    const started = atlas.start();
    assert.equal(await started.settle(createSlicer(() => false, 1000)), true);
    assert.equal(atlas.paintInfo.where, 'worker', 'painted by the worker, not given up on');
    assert.equal(made.length, 1);
    assert.equal(log.filter((l) => l[0] === 'getImageData').length, 0);
  });
});

test('without a worker the layer paints its atlas before it makes its meshes, where the build always painted it; with one it goes on and settle() puts the pixels in (home-salvage: painted behind the last steps of the build, the build of a match load was 0.3-0.5 s longer)', async () => {
  const decals = [
    { kind: 'oil_stain', pos: [0, 0, 0], normal: [0, 1, 0], rot: 0, size: [1, 1], color: -1, seed: 3 },
    { kind: 'stencil_text', pos: [2, 1, 0], normal: [0, 0, 1], rot: 0, size: [1.2, 0.3], color: -1, text: 'BAY 4', seed: 5 },
  ];
  const reads = (log) => log.filter((l) => l[0] === 'getImageData').length;
  // On the page (off Home, or a Home build a match load took over).
  const log = [];
  await withGlobals({ document: fakeDocument(log), Worker: undefined, OffscreenCanvas: undefined }, async () => {
    const layer = createDecalLayer({ textureSize: 512, anisotropy: 1, baker: null, report: () => {}, worker: false });
    layer.addMapDecals(decals);
    const part = await layer.build(createSlicer(() => false, 1000));
    assert.ok(part, 'built');
    const painted = reads(log);
    assert.ok(painted >= 2, `painted before build() returned (${painted} cells read back)`);
    assert.ok(part.objects.length > 0);
    assert.equal(await part.settle(createSlicer(() => false, 1000)), true);
    assert.equal(reads(log), painted, 'settle() paints nothing more: it was painted once');
    assert.equal(part.stats.paint.where, 'page');
  });
  // Off the thread: build() returns before the pixels.
  const { FakeWorker, made } = fakeWorker({ slowMs: 60 });
  const off = [];
  await withGlobals({ document: fakeDocument(off), Worker: FakeWorker, OffscreenCanvas: class {} }, async () => {
    const layer = createDecalLayer({ textureSize: 512, anisotropy: 1, baker: null, report: () => {} });
    layer.addMapDecals(decals);
    const part = await layer.build(createSlicer(() => false, 1000));
    assert.ok(part);
    assert.equal(made.length, 1);
    assert.equal(part.objects[0].material.map.image.data.some((v) => v !== 0), false, 'blank while the worker paints');
    assert.equal(await part.settle(createSlicer(() => false, 1000)), true);
    assert.equal(reads(off), 0, 'the page painted nothing');
    assert.equal(part.stats.paint.where, 'worker');
  });
});
