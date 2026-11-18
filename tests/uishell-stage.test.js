// The loadout panel's 3D stage as the panel manages it (client/src/ui/shell/stageHost.js), against a
// fake stage module: a lost WebGL context, a stage module that loads after the panel closed, the
// stage outliving the page's fade, kept through a match, and its settings from the quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStageHost } from '../client/src/ui/shell/stageHost.js';

/** A stage module whose loads resolve when the test says so. */
function fakeModule() {
  const made = [];
  const pending = [];
  const mod = {
    createPreviewStage(host, opts) {
      const stage = {
        host,
        opts,
        sets: [],
        renders: 0,
        disposed: false,
        set(object) {
          this.sets.push(object);
        },
        render() {
          this.renders++;
        },
        dispose() {
          this.disposed = true;
        },
      };
      made.push(stage);
      return stage;
    },
  };
  return {
    made,
    load: () => new Promise((resolve) => pending.push(() => resolve(mod))),
    /** Resolves every load asked for so far, then lets the promise callbacks run. */
    async flush() {
      for (const resolve of pending.splice(0)) resolve();
      await new Promise((r) => setImmediate(r));
    },
  };
}

/** Timers that run when the test says so. */
function fakeTimers() {
  const queue = new Map();
  let id = 0;
  return {
    set(fn, ms) {
      queue.set(++id, { fn, ms });
      return id;
    },
    clear(handle) {
      queue.delete(handle);
    },
    run() {
      const due = [...queue.values()];
      queue.clear();
      for (const t of due) t.fn();
    },
    get size() {
      return queue.size;
    },
  };
}

function setup(over = {}) {
  const mod = fakeModule();
  const timers = fakeTimers();
  const state = { quality: { preset: 'medium' }, dpr: 2, inMatch: false, empty: null, errors: [] };
  const hostEl = { tag: 'viewport' };
  const host = createStageHost({
    host: hostEl,
    load: mod.load,
    quality: () => state.quality,
    dpr: () => state.dpr,
    inMatch: () => state.inMatch,
    onEmpty: (on) => {
      state.empty = on;
    },
    report: (err) => state.errors.push(err),
    timers,
    ...over,
  });
  return { mod, timers, state, host, hostEl };
}

test('a lost WebGL context drops the stage; the next show makes a new one and shows the weapon again', async () => {
  const { mod, host, timers } = setup();
  host.show();
  host.set('kr7');
  await mod.flush();
  assert.equal(mod.made.length, 1);
  const first = mod.made[0];
  assert.deepEqual(first.sets, ['kr7']);
  assert.equal(typeof first.opts.onLost, 'function', 'the stage is told whom to warn');
  first.opts.onLost();
  assert.equal(first.disposed, true, 'the dead stage is let go at once');
  host.render(0.016, 0.5);
  assert.equal(first.renders, 0, 'nothing renders into a lost context');
  host.set('warden');
  await mod.flush();
  assert.equal(mod.made.length, 1, 'not remade while the panel stays open (the GPU may still be resetting)');
  host.hide();
  timers.run();
  host.show();
  host.set('warden');
  await mod.flush();
  assert.equal(mod.made.length, 2, 'the next show makes a new stage');
  assert.deepEqual(mod.made[1].sets, ['warden']);
  host.render(0.016, 0.5);
  assert.equal(mod.made[1].renders, 1);
});

test('a warning from a stage that was already replaced changes nothing', async () => {
  const { mod, host, timers } = setup();
  host.show();
  host.set('kr7');
  await mod.flush();
  const first = mod.made[0];
  first.opts.onLost();
  host.hide();
  timers.run();
  host.show();
  host.set('kr7');
  await mod.flush();
  first.opts.onLost();
  assert.equal(mod.made[1].disposed, false);
});

test('closed before the stage module has loaded: no stage (and no WebGL context) is made', async () => {
  const { mod, host } = setup();
  host.show();
  host.set('kr7');
  host.hide();
  await mod.flush();
  assert.equal(mod.made.length, 0);
  host.show();
  host.set('kr7');
  await mod.flush();
  assert.equal(mod.made.length, 1, 'opened again: made then');
});

test('outside a match the stage is freed only once the page has faded, and not if the page came back', async () => {
  const { mod, host, timers } = setup();
  host.show();
  host.set('kr7');
  await mod.flush();
  const stage = mod.made[0];
  host.hide();
  assert.equal(stage.disposed, false, 'the weapon stays while the page fades out');
  assert.deepEqual(stage.sets, ['kr7'], 'and is not taken off the stage');
  assert.equal(timers.size, 1);
  host.show();
  assert.equal(timers.size, 0, 'opened again within the fade: the stage is kept');
  host.hide();
  timers.run();
  assert.equal(stage.disposed, true);
});

test('over a match the stage is kept between opens (emptied after the fade) and freed when the match ends', async () => {
  const { mod, host, timers, state } = setup();
  state.inMatch = true;
  host.show();
  host.set('kr7');
  await mod.flush();
  const stage = mod.made[0];
  host.hide();
  timers.run();
  assert.equal(stage.disposed, false);
  assert.deepEqual(stage.sets, ['kr7', null], 'emptied once the page is gone');
  host.show();
  host.set('longbow');
  await mod.flush();
  assert.equal(mod.made.length, 1, 'the same stage (and its environment) again');
  assert.deepEqual(stage.sets.at(-1), 'longbow');
  host.release();
  assert.equal(stage.disposed, false, 'not while it is on screen');
  host.hide();
  host.release();
  assert.equal(stage.disposed, true);
});

test('the stage is made with the caps of the quality in use, and remade when they change', async () => {
  const { mod, host, timers, state } = setup();
  state.quality = { preset: 'low', auto: true };
  host.show();
  host.set('kr7');
  await mod.flush();
  assert.deepEqual(
    { pixelRatio: mod.made[0].opts.pixelRatio, antialias: mod.made[0].opts.antialias, env: mod.made[0].opts.env },
    { pixelRatio: 1, antialias: false, env: 'fill' },
  );
  state.inMatch = true;
  host.hide();
  timers.run();
  state.quality = { preset: 'high' };
  host.show();
  host.set('kr7');
  await mod.flush();
  assert.equal(mod.made[0].disposed, true, 'new caps: the old stage goes');
  assert.deepEqual(
    { pixelRatio: mod.made[1].opts.pixelRatio, antialias: mod.made[1].opts.antialias, env: mod.made[1].opts.env },
    { pixelRatio: 1.5, antialias: true, env: 'fill' },
    'high over a match: 1.5 px, multisampled, but no PMREM on a live frame',
  );
});

test('a stage module that fails to load leaves the window empty and reports it', async () => {
  const errors = [];
  const empties = [];
  const host = createStageHost({
    host: {},
    load: () => Promise.reject(new Error('offline')),
    quality: () => null,
    inMatch: () => false,
    onEmpty: (on) => empties.push(on),
    report: (err) => errors.push(err.message),
    timers: fakeTimers(),
  });
  host.show();
  host.set('kr7');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(errors, ['offline']);
  assert.deepEqual(empties, [true]);
});
