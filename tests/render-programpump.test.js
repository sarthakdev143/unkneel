// The program pump (client/src/render/programPump.js): the timer that steps the
// program queue when no frame has for a second (boot awaits precompiles before
// the loop starts, a hidden tab). Its seams are the deps object the engine
// passes: the queue, the disposed/context-lost flags and the clock/timer as
// injected values, so the loop is driven tick by tick under Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProgramPump } from '../client/src/render/programPump.js';
import { LOADING_BUDGET_MS } from '../client/src/render/programQueue.js';

/** A pump on a fake queue, a mutable clock and a queue of scheduled ticks. */
function fakePump(initial = {}) {
  const calls = { setLimit: [], steps: 0 };
  const queue = [];
  const state = { now: 0, busy: true, disposed: false, contextLost: false, ...initial };
  const pump = createProgramPump({
    programs: {
      busy: () => state.busy,
      setLimit: (limit, budget) => calls.setLimit.push([limit, budget]),
      step: () => { calls.steps += 1; },
    },
    isDisposed: () => state.disposed,
    isContextLost: () => state.contextLost,
    now: () => state.now,
    schedule: (fn) => queue.push(fn),
  });
  const tick = () => {
    const fn = queue.shift();
    assert.ok(fn, 'a tick is scheduled');
    fn();
  };
  return { pump, calls, queue, state, tick };
}

test('programPump: steps the queue only once a second has passed without a frame', () => {
  const { pump, calls, queue, state, tick } = fakePump();
  pump.stepped(); // a frame at t=0 stepped the queue
  pump.pump();
  assert.equal(queue.length, 1, 'pump schedules its first tick');

  state.now = 999;
  tick();
  assert.equal(calls.steps, 0, 'a recent frame still protects the queue');
  assert.deepEqual(calls.setLimit, []);
  assert.equal(queue.length, 1, 'the tick reschedules itself while busy');

  state.now = 1000;
  tick();
  assert.equal(calls.steps, 0, 'exactly PUMP_AFTER_MS is not yet idle (strictly over)');

  state.now = 1001;
  tick();
  assert.equal(calls.steps, 1, 'over a second without a frame: the timer steps the queue');
  assert.deepEqual(calls.setLimit, [[Infinity, LOADING_BUDGET_MS]], 'with no link limit (no frame to protect)');
});

test('programPump: before any frame, the queue is idle since forever and steps at once', () => {
  const { pump, calls, tick } = fakePump();
  pump.pump();
  tick();
  assert.equal(calls.steps, 1);
});

test('programPump: a lost context holds the step but keeps the loop alive', () => {
  const { pump, calls, queue, state, tick } = fakePump({ contextLost: true });
  pump.pump();
  tick();
  assert.equal(calls.steps, 0, 'nothing links against a lost context');
  assert.equal(queue.length, 1, 'the loop continues for the restore');

  state.contextLost = false;
  tick();
  assert.equal(calls.steps, 1, 'and steps once the context is back');
});

test('programPump: one loop at a time, and it stops when the queue drains or the engine is disposed', () => {
  const { pump, calls, queue, state, tick } = fakePump();
  pump.pump();
  pump.pump();
  pump.pump();
  assert.equal(queue.length, 1, 'repeated pump() calls arm a single loop');

  state.busy = false;
  tick();
  assert.equal(calls.steps, 0, 'a drained queue is not stepped');
  assert.equal(queue.length, 0, 'and the loop stops rescheduling');

  state.busy = true;
  pump.pump();
  assert.equal(queue.length, 1, 'pump() arms a fresh loop after the old one stopped');

  state.disposed = true;
  tick();
  assert.equal(calls.steps, 0, 'a disposed engine steps nothing');
  assert.equal(queue.length, 0, 'and its loop stops');
});
