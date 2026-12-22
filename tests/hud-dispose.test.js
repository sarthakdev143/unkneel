// HUD dispose vs lazy widget chunks (CRITIQUE 24.3 residual): every lazy widget chunk
// (lane, killcam, bounty, medals, bomb, site, revive, and revive's own zombies chunk) runs
// its add() in an import continuation. A dispose while that import is in flight must not
// add the widget, build its DOM, or register its listeners.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { MODE } from '../shared/constants.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createPlainMockGame } from '../client/src/ui/hud/dev/plainMockGame.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createHud } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null };

function harness() {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.getComputedStyle = dom.getComputedStyle;
  const keyListeners = new Set();
  globalThis.window = {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener: (type, fn) => type === 'keydown' && keyListeners.add(fn),
    removeEventListener: (type, fn) => type === 'keydown' && keyListeners.delete(fn),
  };
  const events = createEventBus();
  const errors = [];
  const game = createPlainMockGame();
  const layer = dom.document.createElement('div');
  const values = { showPing: true, showFps: false, fov: 90 };
  const env = { appState: 'live', mode: 'game', panel: null };
  const ctx = {
    events,
    game,
    params: {},
    session: createSessionKind({}),
    debug: {
      frame: { now: 10000, dt: 0.016 },
      reportError: (source, err) => errors.push(`${source}: ${err && err.stack ? err.stack : err}`),
      registerCommand: () => {},
    },
    dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => env.appState },
    input: { getMode: () => env.mode, isPointerLocked: () => true },
    settings: { get: (key) => values[key], set(key, value) { values[key] = value; } },
    net: { getPing: () => 31 },
    shell: { getPanel: () => env.panel },
    viewmodel: { getSway: (out) => out },
    engine: null,
  };
  const hud = createHud();
  hud.init(ctx);
  const root = layer.children[0];
  return {
    dom, ctx, events, game, hud, env, layer, root, errors, keyListeners,
    emit: (name, payload) => events.emit(name, payload),
    frames(n = 1) {
      for (let i = 0; i < n; i++) {
        ctx.debug.frame.now += 16;
        game.serverTime += 16;
        hud.update(0.016, ctx.debug.frame);
      }
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('dispose while the lane chunk is in flight adds no progression widgets, DOM or listeners', opts, async () => {
  const h = harness();
  const root = h.root;
  const p = h.hud.loadLane();
  h.hud.dispose();
  const writes = { ...h.dom.writes };
  const inputListeners = h.events.listenerCount(EV.INPUT_ACTION);
  await p;
  assert.ok(!h.dom.byClass(root, 'hud-lvl'), 'level stamp never built');
  assert.ok(!h.dom.byClass(root, 'hud-ptoast'), 'progress toast never built');
  assert.equal(h.events.listenerCount(EV.INPUT_ACTION), inputListeners, 'no lane listeners registered');
  assert.deepEqual(h.dom.writes, writes, 'no DOM written after dispose');
  assert.deepEqual(h.errors, []);
});

test('dispose while the bounty and medals chunks are in flight adds neither', opts, async () => {
  const h = harness();
  const root = h.root;
  const p = Promise.all([h.hud.loadBounty(), h.hud.loadMedals()]);
  h.hud.dispose();
  const writes = { ...h.dom.writes };
  const listeners = {
    bounty: h.events.listenerCount(EV.BOUNTY),
    kill: h.events.listenerCount(EV.KILL),
    died: h.events.listenerCount(EV.LOCAL_DIED),
  };
  await p;
  assert.ok(!h.dom.byClass(root, 'hud-wanted'), 'bounty line never built');
  assert.ok(!h.dom.byClass(root, 'hud-stamp'), 'medal stamp never built');
  assert.equal(h.events.listenerCount(EV.BOUNTY), listeners.bounty, 'no bounty listener registered');
  assert.equal(h.events.listenerCount(EV.KILL), listeners.kill, 'no medal KILL listener registered');
  assert.equal(h.events.listenerCount(EV.LOCAL_DIED), listeners.died, 'no medal death listener registered');
  assert.deepEqual(h.dom.writes, writes, 'no DOM written after dispose');
  assert.deepEqual(h.errors, []);
});

test('dispose while the online MATCH_INCOMING chunks are in flight adds no killcam, revive, bounty or medals', opts, async () => {
  const h = harness();
  const root = h.root;
  h.emit(EV.MATCH_INCOMING, { match: { ...h.game.match, mode: MODE.CLASSIC } });
  // Bounty and medals expose their loader promises: awaiting them flushes the import continuations.
  const p = Promise.all([h.hud.loadBounty(), h.hud.loadMedals()]);
  h.hud.dispose();
  const writes = { ...h.dom.writes };
  const keyListeners = h.keyListeners.size;
  const listeners = {
    kill: h.events.listenerCount(EV.KILL),
    bounty: h.events.listenerCount(EV.BOUNTY),
  };
  await p;
  await tick();
  assert.ok(!h.dom.byClass(root, 'hud-kc'), 'killcam frame never built');
  assert.ok(!h.dom.byClass(root, 'hud-revive'), 'revive panel never built');
  assert.ok(!h.dom.byClass(root, 'hud-wanted'), 'bounty line never built');
  assert.ok(!h.dom.byClass(root, 'hud-stamp'), 'medal stamp never built');
  assert.equal(h.keyListeners.size, keyListeners, 'no killcam key listener added');
  assert.equal(h.events.listenerCount(EV.KILL), listeners.kill, 'no medal KILL listener registered');
  assert.equal(h.events.listenerCount(EV.BOUNTY), listeners.bounty, 'no bounty listener registered');
  assert.deepEqual(h.dom.writes, writes, 'no DOM written after dispose');
  assert.deepEqual(h.errors, []);
});

test('dispose while the bomb and site chunks are in flight adds neither', opts, async () => {
  for (const [mode, cls] of [[MODE.DEMOLITION, 'hud-bomb'], [MODE.STRONGHOLD, 'hud-site']]) {
    const h = harness();
    const root = h.root;
    h.emit(EV.MATCH_INCOMING, { match: { ...h.game.match, mode } });
    const p = Promise.all([h.hud.loadBounty(), h.hud.loadMedals()]);
    h.hud.dispose();
    const writes = { ...h.dom.writes };
    await p;
    await tick();
    assert.ok(!h.dom.byClass(root, cls), `${mode}: ${cls} never built`);
    assert.deepEqual(h.dom.writes, writes, `${mode}: no DOM written after dispose`);
    assert.deepEqual(h.errors, []);
  }
});

// The harness's own reuse pattern (hud-widgets A5): one hud instance, dispose→init. `init()`
// clears `disposed`, so a chunk in flight across that seam must be told apart by generation,
// and the loader promises (they persist across init) must not strand the new incarnation
// without its widgets.

test('a lane chunk in flight across dispose→init adds nothing to the new incarnation', opts, async () => {
  const h = harness();
  const p = h.hud.loadLane();
  h.hud.dispose();
  h.hud.init(h.ctx);
  const root = h.layer.children[0];
  const writes = { ...h.dom.writes };
  const listeners = h.events.listenerCount(EV.INPUT_ACTION);
  await p;
  await tick();
  assert.ok(!h.dom.byClass(root, 'hud-lvl'), 'no stale level stamp on the new incarnation');
  assert.ok(!h.dom.byClass(root, 'hud-ptoast'), 'no stale progress toast on the new incarnation');
  assert.equal(h.events.listenerCount(EV.INPUT_ACTION), listeners, 'no stale lane listener registered');
  assert.deepEqual(h.dom.writes, writes, 'no DOM written after the re-init');
  assert.deepEqual(h.errors, []);
});

test('after dispose→init the lane loads again and lands exactly once', opts, async () => {
  const h = harness();
  const old = h.hud.loadLane(); // asked for by the incarnation being torn down
  h.hud.dispose();
  h.hud.init(h.ctx);
  const fresh = h.hud.loadLane(); // the new incarnation asks for itself
  await Promise.all([old, fresh]);
  await tick();
  const root = h.layer.children[0];
  assert.equal(root.querySelectorAll('.hud-lvl').length, 1, 'exactly one level stamp');
  assert.equal(root.querySelectorAll('.hud-ptoast').length, 1, 'exactly one progress toast');
  assert.deepEqual(h.errors, []);
});

test('a zombies chunk in flight across dispose→init lands on neither incarnation, and the new one still gets it once', opts, async () => {
  const h = harness();
  h.hud.onMatchStart({ ...h.game.match, mode: MODE.CLASSIC });
  const first = h.layer.children[0];
  for (let i = 0; i < 200 && !h.dom.byClass(first, 'hud-revive'); i++) await tick();
  assert.ok(h.dom.byClass(first, 'hud-revive'), 'the revive widget is up before the snapshot');
  h.game.getZombiesState = () => ({
    waveInfo: { wave: 1, remaining: 8, bossHp: 0, bossMaxHp: 0 },
    survivors: [{ id: 1, scrap: 0 }],
  });
  h.frames(1); // revive.update starts the zombies chunk import
  h.hud.dispose();
  h.hud.init(h.ctx);
  h.hud.onMatchStart({ ...h.game.match, mode: MODE.CLASSIC });
  const root = h.layer.children[0];
  await tick();
  await tick();
  await tick();
  assert.equal(root.querySelectorAll('.hud-zombies').length, 0, 'the stale zombies chunk did not land on the new incarnation');
  for (let i = 0; i < 200 && !h.dom.byClass(root, 'hud-revive'); i++) await tick();
  h.frames(1); // the new revive widget asks for the chunk itself
  await tick();
  await tick();
  assert.equal(root.querySelectorAll('.hud-zombies').length, 1, 'the new incarnation gets exactly one zombies plate');
  assert.deepEqual(h.errors, []);
});

// --- dispose → init reuse (the A5 pattern in tests/hud-widgets.test.js: one createHud()
// instance, disposed and re-inited). The second incarnation must re-add the eager widgets
// exactly once, hold the same bus listener counts as the first (not double), and still be
// able to land the lazy chunks it had already loaded in the first incarnation.

const REUSE_EVENTS = [
  EV.RESIZE, EV.FLASHED, EV.LOCAL_DIED, EV.LOCAL_SPAWNED, EV.QUALITY_CHANGED,
  EV.INPUT_ACTION, EV.MATCH_END, EV.MATCH_INCOMING, EV.LEVEL_UP, EV.CHALLENGE_TICK,
  EV.POINTER_LOCK, EV.UI_PANEL_CHANGED, EV.SETTINGS_CHANGED,
];
const EAGER_CLASSES = ['hud-hints', 'hud-compass', 'hud-pop'];
const countIn = (root) => Object.fromEntries(EAGER_CLASSES.map((c) => [c, root.querySelectorAll(`.${c}`).length]));

test('dispose → init reuse: eager widgets re-added exactly once and bus listeners not doubled', opts, () => {
  const h = harness();
  const firstDom = countIn(h.root);
  const firstListeners = REUSE_EVENTS.map((e) => h.events.listenerCount(e));
  assert.ok(firstDom['hud-hints'] > 0, 'first incarnation built its eager widgets');
  assert.ok(firstListeners.some((n) => n > 0), 'first incarnation registered bus listeners');
  const writes0 = h.dom.total();
  h.frames(1);
  const firstFrameWrites = h.dom.total() - writes0;

  h.hud.dispose();
  assert.equal(h.layer.children.length, 0, 'dispose removes the root');
  assert.deepEqual(REUSE_EVENTS.map((e) => h.events.listenerCount(e)), REUSE_EVENTS.map(() => 0), 'dispose releases every bus listener');

  h.hud.init(h.ctx);
  assert.equal(h.layer.children.length, 1, 'exactly one root after re-init');
  const secondDom = countIn(h.layer.children[0]);
  assert.deepEqual(secondDom, firstDom, 'eager widgets re-added exactly once');
  assert.deepEqual(REUSE_EVENTS.map((e) => h.events.listenerCount(e)), firstListeners, 'listener counts equal the first incarnation (no accumulation)');
  const writes1 = h.dom.total();
  h.frames(1);
  assert.equal(h.dom.total() - writes1, firstFrameWrites, 'the second incarnation updates exactly the same amount of DOM as the first');
  assert.deepEqual(h.errors, []);
});

test('dispose → init reuse: a lazy chunk already loaded in the first incarnation still lands on the second', opts, async () => {
  const h = harness();
  await h.hud.loadLane();
  assert.ok(h.dom.byClass(h.root, 'hud-lvl'), 'first incarnation built the lane widget');

  h.hud.dispose();
  h.hud.init(h.ctx);
  const root2 = h.layer.children[0];
  await h.hud.loadLane();
  await tick();
  assert.ok(h.dom.byClass(root2, 'hud-lvl'), 'second incarnation builds the lane widget');
  assert.equal(root2.querySelectorAll('.hud-lvl').length, 1, 'exactly one lane widget, no duplicate');
  assert.deepEqual(h.errors, []);
});

test('dispose while the revive zombies chunk is in flight adds no zombies widget, DOM or listeners', opts, async () => {
  const h = harness();
  const root = h.root;
  h.hud.onMatchStart({ ...h.game.match, mode: MODE.CLASSIC });
  for (let i = 0; i < 200 && !h.dom.byClass(root, 'hud-revive'); i++) await tick();
  assert.ok(h.dom.byClass(root, 'hud-revive'), 'revive widget is mounted before the Graveyard snapshot');
  h.game.getZombiesState = () => ({
    waveInfo: { wave: 1, remaining: 8, bossHp: 0, bossMaxHp: 0 },
    survivors: [{ id: 1, scrap: 0 }],
  });
  h.frames(1); // revive.update starts the zombies chunk import
  h.hud.dispose();
  const writes = { ...h.dom.writes };
  const listeners = {
    cue: h.events.listenerCount(EV.ZOMBIE_CUE),
    input: h.events.listenerCount(EV.INPUT_ACTION),
  };
  await tick();
  await tick();
  assert.ok(!h.dom.byClass(root, 'hud-zombies'), 'zombies plate never built');
  assert.equal(h.events.listenerCount(EV.ZOMBIE_CUE), listeners.cue, 'no zombies cue listener registered');
  assert.equal(h.events.listenerCount(EV.INPUT_ACTION), listeners.input, 'no zombies interact listener registered');
  assert.deepEqual(h.dom.writes, writes, 'no DOM written after dispose');
  assert.deepEqual(h.errors, []);
});
