// The GPU timer loader (client/src/render/gpuTimerLoader.js): the lazy chunk behind
// `engine.gpu on` / engine.loadGpuTimer. Its seam is the deps object the engine passes:
// a fake renderer (only its presence is read) and a fake GL context the real timer is
// built on, so no import injection is needed: the loader imports ./gpuTimer.js itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGpuTimerLoader } from '../client/src/render/gpuTimerLoader.js';

/** A GL context just complete enough for createGpuTimer: one extension object, queries counted. */
function fakeGl({ fail = false } = {}) {
  const state = { created: 0, deleted: 0, open: null };
  const gl = {
    TIME_ELAPSED_EXT: 0x88bf,
    GPU_DISJOINT_EXT: 0x8fbb,
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,
    getExtension: (name) => {
      if (fail) throw new Error('no extension today');
      return name === 'EXT_disjoint_timer_query_webgl2' ? { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb } : null;
    },
    createQuery: () => {
      state.created += 1;
      return { ended: false };
    },
    deleteQuery: () => {
      state.deleted += 1;
    },
    beginQuery: (target, q) => {
      state.open = q;
    },
    endQuery: () => {
      if (state.open) state.open.ended = true;
      state.open = null;
    },
    getQueryParameter: (q, pname) => (pname === 0x8867 ? q.ended : 1e6),
    getParameter: () => 0,
  };
  return { gl, state };
}

test('gpuTimerLoader: loads its chunk once, hands out the one timer, forwards frame calls, disposes', async () => {
  const { gl, state } = fakeGl();
  const loader = createGpuTimerLoader({ getRenderer: () => ({}), getGl: () => gl, isDisposed: () => false });
  assert.equal(loader.get(), null, 'no timer before the first ask');
  loader.beginFrame();
  loader.mark('world');
  loader.endFrame();
  assert.equal(state.created, 0, 'marks before the load reach no query');

  const timer = await loader.load();
  assert.ok(timer, 'the first ask loads the chunk and builds the timer');
  assert.equal(timer.supported, true);
  assert.equal(loader.get(), timer, 'get() hands out the loaded timer (engine.gpu reads it)');
  assert.equal(await loader.load(), timer, 'a second ask is the same timer, not a second chunk');

  timer.enable(true);
  loader.beginFrame();
  loader.mark('shadow');
  loader.mark('world');
  loader.endFrame();
  assert.ok(state.created >= 1, 'marks after the load are forwarded to the timer');

  loader.dispose();
  assert.equal(loader.get(), null, 'dispose clears the timer');
});

test('gpuTimerLoader: no renderer, disposed and a failed build resolve null and are not cached', async () => {
  let renderer = null;
  let disposed = false;
  let glState = fakeGl();
  const loader = createGpuTimerLoader({ getRenderer: () => renderer, getGl: () => glState.gl, isDisposed: () => disposed });

  assert.equal(await loader.load(), null, 'asked before the renderer existed: null');
  assert.equal(loader.get(), null);

  renderer = {};
  const timer = await loader.load();
  assert.ok(timer, 'the null was not cached: a later ask loads for real');
  assert.equal(loader.get(), timer);
  loader.dispose();

  disposed = true;
  assert.equal(await loader.load(), null, 'asked after disposal: null');
  disposed = false;

  glState = fakeGl({ fail: true });
  assert.equal(await loader.load(), null, 'a timer that cannot be built is a failed load, never a rejection');
  assert.equal(loader.get(), null);

  glState = fakeGl();
  assert.ok(await loader.load(), 'the failure was not cached either');
  loader.dispose();
});
