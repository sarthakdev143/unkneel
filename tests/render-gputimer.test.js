// GPU time per pass (client/src/render/gpuTimer.js) on a fake WebGL2 context: the timer is
// a dev / benchmark tool (`engine.gpu on`, tools/bench-gpu.mjs). It must never block on a
// result, drop frames whose queries a disjoint event spoiled, and attribute each pass's time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGpuTimer, GPU_PASSES } from '../client/src/render/gpuTimer.js';

const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;
const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;

/** A WebGL2 context whose timer queries finish `latency` polls after they end, with scripted durations. */
function fakeGl({ ext = true, latency = 2 } = {}) {
  const state = { open: null, created: 0, deleted: 0, blockingReads: 0, disjoint: false, polls: 0, durations: [] };
  const gl = {
    QUERY_RESULT,
    QUERY_RESULT_AVAILABLE,
    getExtension: (name) => (ext && name === 'EXT_disjoint_timer_query_webgl2' ? { TIME_ELAPSED_EXT: TIME_ELAPSED, GPU_DISJOINT_EXT: GPU_DISJOINT } : null),
    createQuery() {
      state.created += 1;
      return { ns: 0, endedAt: -1 };
    },
    deleteQuery() {
      state.deleted += 1;
    },
    beginQuery(target, q) {
      assert.equal(target, TIME_ELAPSED);
      assert.equal(state.open, null, 'only one timer query open at a time');
      state.open = q;
      q.ns = (state.durations.shift() ?? 1) * 1e6;
    },
    endQuery(target) {
      assert.equal(target, TIME_ELAPSED);
      assert.ok(state.open, 'endQuery with a query open');
      state.open.endedAt = state.polls;
      state.open = null;
    },
    getQueryParameter(q, pname) {
      const ready = q.endedAt >= 0 && state.polls - q.endedAt >= latency;
      if (pname === QUERY_RESULT_AVAILABLE) return ready;
      if (!ready) state.blockingReads += 1;
      return q.ns;
    },
    getParameter(pname) {
      if (pname === GPU_DISJOINT) {
        const d = state.disjoint;
        state.disjoint = false;
        return d;
      }
      return 0;
    },
  };
  return { gl, state };
}

/** One frame: the passes in order with their durations in ms. */
function frame(timer, state, passes) {
  state.polls += 1;
  state.durations.length = 0;
  timer.beginFrame();
  for (const [name, ms] of passes) {
    state.durations.push(ms);
    timer.mark(name);
  }
  timer.endFrame();
}

test('gpu timer: unsupported without the extension, and every call is then a no-op', () => {
  const { gl } = fakeGl({ ext: false });
  const timer = createGpuTimer(gl);
  assert.equal(timer.supported, false);
  timer.enable(true);
  timer.beginFrame();
  timer.mark('world');
  timer.endFrame();
  assert.equal(timer.read().frames, 0);
});

test('gpu timer: off until enabled; then each pass is timed and attributed', () => {
  const { gl, state } = fakeGl();
  const timer = createGpuTimer(gl);
  assert.equal(timer.supported, true);
  frame(timer, state, [['world', 5]]);
  assert.equal(state.created, 0, 'nothing is queried while off');
  timer.enable(true);
  for (let i = 0; i < 20; i++) frame(timer, state, [['shadow', 2], ['world', 6], ['view', 1], ['post', 1.5]]);
  // Results arrive a few frames late: poll a few more frames.
  for (let i = 0; i < 4; i++) frame(timer, state, []);
  const r = timer.read();
  assert.ok(r.frames >= 18, `frames ${r.frames}`);
  assert.equal(r.passes.shadow.median, 2);
  assert.equal(r.passes.world.median, 6);
  assert.equal(r.passes.view.median, 1);
  assert.equal(r.passes.post.median, 1.5);
  assert.equal(r.passes.lens.median, 0, 'a pass that never ran reads 0');
  assert.equal(r.total.median, 10.5);
  assert.ok(Math.abs(timer.recent - 10.5) < 1e-9, 'the smoothed recent total');
  assert.equal(state.blockingReads, 0, 'never reads a result before it is available');
  for (const name of GPU_PASSES) assert.ok(name in r.passes);
});

test('gpu timer: a pass marked twice in a frame adds up; the ring skips frames rather than block', () => {
  const { gl, state } = fakeGl({ latency: 50 });
  const timer = createGpuTimer(gl, { ring: 4 });
  timer.enable(true);
  for (let i = 0; i < 10; i++) frame(timer, state, [['world', 3], ['post', 1], ['world', 2]]);
  assert.equal(state.blockingReads, 0);
  assert.ok(timer.read().skipped >= 6, 'frames beyond the ring are skipped while results are pending');
  for (let i = 0; i < 60; i++) frame(timer, state, []);
  const r = timer.read();
  assert.equal(r.passes.world.median, 5);
  assert.equal(r.passes.post.median, 1);
});

test('gpu timer: a disjoint event drops the frames in flight; reset clears the samples', () => {
  const { gl, state } = fakeGl();
  const timer = createGpuTimer(gl);
  timer.enable(true);
  for (let i = 0; i < 6; i++) frame(timer, state, [['world', 4]]);
  state.disjoint = true;
  for (let i = 0; i < 6; i++) frame(timer, state, [['world', 4]]);
  const r = timer.read();
  assert.ok(r.disjoint >= 1);
  timer.reset();
  assert.equal(timer.recent, 0);
  assert.equal(timer.read().frames, 0);
  timer.enable(false);
  assert.equal(state.open, null, 'disabling never leaves a query open');
});

test('gpu timer: percentiles over the kept window', () => {
  const { gl, state } = fakeGl({ latency: 1 });
  const timer = createGpuTimer(gl);
  timer.enable(true);
  for (let i = 1; i <= 100; i++) frame(timer, state, [['world', i]]);
  for (let i = 0; i < 3; i++) frame(timer, state, []);
  const r = timer.read();
  assert.equal(r.frames, 100);
  assert.equal(r.passes.world.mean, 50.5);
  assert.ok(r.passes.world.p90 >= 89 && r.passes.world.p90 <= 91, `p90 ${r.passes.world.p90}`);
});
