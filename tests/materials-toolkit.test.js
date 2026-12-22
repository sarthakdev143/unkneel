// The procedural texture toolkit behind ctx.materials: tileable by
// construction, deterministic, sliced, and fast enough for the 120 ms budget
// of CONTRACT 9.5. Also runs the worked example of surfaces/README-FORMAT.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createToolkit, createFieldPool } from '../client/src/materials/texkit/index.js';
import { bakeMaps, bakeNormal } from '../client/src/materials/bake.js';
import { createJob, createScheduler, SLICE_MS } from '../client/src/materials/scheduler.js';
import * as example from '../client/src/materials/surfaces/README-FORMAT.js';

const SURFACE_DIR = new URL('../client/src/materials/surfaces/', import.meta.url);

/** Run a sliced operator or generator to completion. */
function drain(it) {
  const iterator = it[Symbol.iterator] ? it[Symbol.iterator]() : it;
  let r = iterator.next();
  while (!r.done) r = iterator.next();
  return r.value;
}

/** Median of a non-empty sample list. */
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Largest jump across the wrap edge relative to the largest jump between neighbours (1 = seamless). */
function fieldSeam(f, S) {
  let seam = 0;
  let inner = 1e-6;
  for (let i = 0; i < S; i++) {
    seam = Math.max(seam, Math.abs(f[i * S] - f[i * S + S - 1]), Math.abs(f[i] - f[(S - 1) * S + i]));
    for (let j = 0; j < S - 1; j++) inner = Math.max(inner, Math.abs(f[i * S + j] - f[i * S + j + 1]), Math.abs(f[j * S + i] - f[(j + 1) * S + i]));
  }
  return seam / inner;
}

test('noise and layout operators wrap at the edges', () => {
  const S = 128;
  const { tk } = createToolkit({ size: S, tile: 2, seed: 'tile-test' });
  const a = tk.field();
  drain(tk.fbm(a, { freq: 3, octaves: 5, seed: 1 }));
  assert.ok(fieldSeam(a, S) <= 1.05, 'fbm');
  const b = tk.field();
  drain(tk.fbm(b, { freq: 2, freqY: 16, octaves: 3, mode: 'ridged', seed: 2 }));
  assert.ok(fieldSeam(b, S) <= 1.05, 'stretched ridged fbm');
  const f1 = tk.field();
  const edge = tk.field();
  drain(tk.worley({ f1, edge }, { cells: 9, seed: 3 }));
  assert.ok(fieldSeam(f1, S) <= 1.05, 'worley f1');
  assert.ok(fieldSeam(edge, S) <= 1.3, 'worley edge');
  const blurred = tk.field();
  const white = tk.field();
  drain(tk.white(white, { seed: 4 }));
  drain(tk.blur(blurred, white, 5, 2));
  assert.ok(fieldSeam(blurred, S) <= 1.05, 'blur');
  const warped = tk.field();
  drain(tk.warp(warped, a, b, a, 6));
  assert.ok(fieldSeam(warped, S) <= 1.3, 'warp');
  const run = tk.field();
  const dots = tk.field();
  tk.disc(dots, 3, 2, 4, 1, tk.BLEND.MAX);
  drain(tk.streak(run, dots, { length: 40 }));
  assert.ok(run[(S - 4) * S + 3] > 0.3, 'a streak that starts at the bottom edge continues from the top');
  const e = tk.field();
  drain(tk.tiles({ edge: e }, { cols: 4, rows: 8, stagger: 0.5 }));
  assert.ok(fieldSeam(e, S) <= 1.05, 'tiles');
  const stats = tk.stats(a);
  assert.ok(stats.min < -0.2 && stats.max > 0.2 && Math.abs(stats.mean) < 0.2, 'fbm spans about -1..1 around 0');
});

test('generation is deterministic', () => {
  const run = () => {
    const { tk } = createToolkit({ size: 64, tile: 4, seed: 'same' });
    const baked = drain((function* () {
      const maps = yield* example.generate(tk, {});
      return yield* bakeMaps(tk, maps, example.meta);
    })());
    return baked;
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.albedo, b.albedo);
  assert.deepEqual(a.normal, b.normal);
  assert.deepEqual(a.orm, b.orm);
});

test('the worked example of README-FORMAT.js bakes to valid, tileable maps', () => {
  const S = 512;
  const kit = createToolkit({ size: S, tile: example.meta.tile, seed: 'example', pool: createFieldPool() });
  const baked = drain((function* () {
    const maps = yield* example.generate(kit.tk, {});
    kit.assertStarted();
    return yield* bakeMaps(kit.tk, maps, example.meta);
  })());
  kit.release();
  assert.equal(baked.albedo.length, S * S * 4);
  assert.equal(baked.normal.length, S * S * 2);
  assert.equal(baked.orm.length, (S / 2) * (S / 2) * 2);
  assert.ok(baked.mean > 0.55 && baked.mean < 0.9, `mean ${baked.mean}`);
  assert.ok(Math.abs(baked.gain * baked.mean - 1) < 1e-6);
  let untinted = 0;
  for (let o = 3; o < baked.albedo.length; o += 4) if (baked.albedo[o] < 128) untinted++;
  assert.ok(untinted > 10, 'the rust of the example is untinted (alpha below half)');
});

test('the normal map follows the height field with its physical depth', () => {
  const S = 64;
  const { tk } = createToolkit({ size: S, tile: 1, seed: 1 });
  const h = tk.field();
  // A ridge along y at x = S / 2: rising for x < S / 2, falling after.
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = 1 - Math.abs(x - S / 2) / (S / 2);
  const n = drain(bakeNormal(tk, h, 0.01, 1));
  const left = n[(10 * S + 16) * 2];
  const right = n[(10 * S + 48) * 2];
  assert.ok(left < 128 && right > 128, `normal x tilts away from the ridge (${left}, ${right})`);
  assert.ok(Math.abs(n[(10 * S + 16) * 2 + 1] - 128) <= 1, 'no tilt along the ridge');
  // slope = 0.01 m per 0.5 m = 0.02: x = -0.02 / sqrt(1 + 0.0004) -> 128 - 2.55
  assert.ok(Math.abs(left - (128 - 127.5 * 0.02)) <= 1.01, `slope is physical (${left})`);
  const flat = drain(bakeNormal(tk, null, 0.01, 1));
  assert.ok(flat.every((v) => v === 128));
});

test('a sliced operator called without yield* is caught by name', () => {
  const kit = createToolkit({ size: 32, tile: 1, seed: 1 });
  function* bad() {
    const f = kit.tk.field();
    kit.tk.blur(f, f, 2);
    yield;
    return f;
  }
  const job = createJob('bad', bad(), kit.assertStarted).finish();
  assert.ok(job.error instanceof Error);
  assert.match(job.error.message, /tk\.blur.*yield\*/);
});

test('the scheduler slices a job and a job can be finished synchronously at any time', async () => {
  const scheduler = createScheduler();
  let hops = 0;
  function* work(n) {
    for (let i = 0; i < n; i++) {
      const t = performance.now();
      while (performance.now() - t < 1.5) Math.sqrt(i);
      yield;
    }
    return n;
  }
  const job = createJob('a', work(16));
  await scheduler.run(job, () => hops++);
  assert.equal(job.result, 16);
  assert.ok(hops >= 3, `16 steps of 1.5 ms are spread over several slices of ${SLICE_MS} ms (got ${hops})`);
  const second = createJob('b', work(40));
  const pending = scheduler.run(second);
  second.finish();
  await pending;
  assert.equal(second.result, 40);
  assert.equal(scheduler.idle(), true);
  scheduler.dispose();
});

test('surface generators stay inside the CPU budget (relative to a reference operator)', async (t) => {
  const S = 512;
  const LIMIT = 16;
  const pool = createFieldPool();
  // Reference: a 5-octave fbm costs about 11 ms at 1024 on a desktop core, so the
  // 120 ms budget is about 11 references. Both are timed here, interleaved, and
  // only the ratio is judged: it does not depend on how fast or busy the machine is.
  const ref = createToolkit({ size: S, tile: 4, seed: 'ref', pool });
  const scratch = ref.tk.field();
  const clock = (fn) => {
    const t0 = performance.now();
    fn();
    return performance.now() - t0;
  };
  const reference = () => clock(() => drain(ref.tk.fbm(scratch, { freq: 4, octaves: 5 })));
  for (let i = 0; i < 3; i++) reference();
  const files = readdirSync(SURFACE_DIR).filter((f) => f.endsWith('.js') && f !== 'README-FORMAT.js');
  for (const f of files) {
    const mod = await import(new URL(f, SURFACE_DIR).href);
    const meta = { ormRes: 0.5, depth: 0.002, normalStrength: 1, ao: 1, aoRadius: 0.02, ...mod.meta };
    let steps = 0;
    const generate = () => clock(() => {
      const kit = createToolkit({ size: S, tile: meta.tile, seed: f, pool });
      const job = createJob(f, (function* () {
        const maps = yield* mod.generate(kit.tk, { id: f, size: S, tile: meta.tile, texel: meta.tile / S, meta });
        return yield* bakeMaps(kit.tk, maps, meta);
      })(), kit.assertStarted).finish();
      kit.release();
      if (job.error) throw job.error;
      steps = job.steps;
    });
    // Judge the median of several interleaved pairs: a busy machine can stall a single
    // run, while a generator that is consistently slow cannot hide behind its best run.
    const ratios = [];
    for (let i = 0; i < 8 && (i < 3 || median(ratios) > LIMIT * 0.6); i++) {
      const unit = median([reference(), reference(), reference()]);
      ratios.push(generate() / unit);
    }
    const ratio = median(ratios);
    t.diagnostic(`${f}: ${ratio.toFixed(1)} reference units (median of ${ratios.length}), ${steps} steps`);
    assert.ok(ratio < LIMIT, `${f}: ${ratio.toFixed(1)} reference units (120 ms at 1024 is about 11; the limit here is ${LIMIT})`);
    assert.ok(steps >= 12, `${f}: only ${steps} yield points, so warmup cannot slice it`);
  }
});
