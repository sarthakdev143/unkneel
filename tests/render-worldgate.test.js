// The world is not drawn behind an opaque shell screen (shared/screens.js, client/src/render/worldGate.js,
// CONTRACT 9.4 setWorldVisible, 9.12): which screens cover the canvas, what each app state shows,
// and the engine's gate (warm-up frames after a world load while hidden, back at once when shown).
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OPAQUE_SCREENS, worldVisibleUnder, worldVisibleInState } from '../shared/screens.js';
import { createWorldGate, WORLD_WARM_FRAMES } from '../client/src/render/worldGate.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

test('screens: menu, lobby, loading and post-match cover the canvas; a match and the disconnected overlay do not', () => {
  assert.deepEqual([...OPAQUE_SCREENS].sort(), ['loading', 'lobby', 'menu', 'postmatch']);
  for (const screen of ['menu', 'lobby', 'loading', 'postmatch']) assert.equal(worldVisibleUnder(screen), false, screen);
  for (const screen of [null, undefined, 'disconnected', 'nonsense']) assert.equal(worldVisibleUnder(screen), true, String(screen));
});

test('screens: the world per app state (the shell shows the screen named after the state, none in a match)', () => {
  const want = { boot: true, menu: false, lobby: false, loading: false, preround: true, live: true, postmatch: false, disconnected: true };
  for (const [state, visible] of Object.entries(want)) assert.equal(worldVisibleInState(state), visible, state);
});

test('world gate: drawn every frame while visible', () => {
  const gate = createWorldGate();
  assert.equal(gate.visible, true);
  for (let i = 0; i < 10; i++) assert.equal(gate.frame(), true);
});

test('world gate: hidden while a first world is still being built, nothing is drawn (no world to upload; the sky and the post chain would only link synchronously)', () => {
  // load-2: at the CrazyGames menu (its world building since the boot) these frames linked the sky, the
  // final pass and the motes in the frame, 660 ms on the HD 4000, holding up the connection; the match's
  // warm-up compiles them anyway.
  const gate = createWorldGate();
  gate.setVisible(false, true);
  let drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0);
  // A world built while a match loads is not drawn either: prepareScenes compiles and draws it behind
  // the loading screen, and a warm frame before it would link its programs in the frame.
  gate.loaded(true);
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0);
  // Shown, then hidden again (the match is over): its world is warm-drawn behind the screen.
  gate.setVisible(true);
  assert.equal(gate.frame(), true);
  gate.setVisible(false);
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES);

  // Hidden with no world and none building (the site's Home, its backdrop not started yet): the warm
  // frames draw as before, so the sky and the post chain link there and not when the backdrop comes in
  // under an interactive Home.
  const home = createWorldGate();
  home.setVisible(false, false);
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += home.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES);
});

test('world gate: hidden, a few warm-up frames, then nothing; a world load warms again; shown draws at once', () => {
  const gate = createWorldGate();
  // The menu's backdrop world: loaded behind the menu, outside a match load.
  gate.loaded(false);
  gate.setVisible(false);
  let drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'only the warm-up frames after hiding');
  assert.ok(WORLD_WARM_FRAMES >= 1 && WORLD_WARM_FRAMES <= 3);
  gate.warm();
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'a preset uploads its textures and buffers while hidden');
  gate.loaded(false);
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'a new world (outside a match load) too');
  gate.setVisible(true);
  assert.equal(gate.frame(), true);
  // Repeating the same value changes nothing (no second warm-up).
  gate.setVisible(true);
  gate.setVisible(false);
  gate.setVisible(false);
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES);
  // Anything not a boolean false counts as visible.
  gate.setVisible(undefined);
  assert.equal(gate.visible, true);
});

/** A promise that must settle within a second (never a hung test). */
const within = (p) => Promise.race([p, new Promise((_, fail) => setTimeout(() => fail(new Error('never resolved')), 1000))]);

test('world gate: warmFrames(n) draws n frames behind the screen and resolves once they are drawn (a match joined in progress, before MATCH_READY)', async () => {
  const gate = createWorldGate();
  gate.loaded(true);
  gate.setVisible(false);
  for (let i = 0; i < 5; i++) gate.frame();
  let done = false;
  const warm = gate.warmFrames(2).then(() => (done = true));
  assert.equal(gate.frame(), true, 'drawn behind the screen');
  await Promise.resolve();
  assert.equal(done, false, 'one of two');
  assert.equal(gate.frame(), true);
  await within(warm);
  assert.equal(done, true);
  assert.equal(gate.frame(), false, 'then hidden again');
  // Shown, frames draw anyway: it resolves after as many.
  gate.setVisible(true);
  let shown = false;
  const p = gate.warmFrames(1).then(() => (shown = true));
  gate.frame();
  await within(p);
  assert.equal(shown, true);
});

// The shell's end of the signal, on the shell itself: which screens cover the canvas, and when the
// engine is told (the state changes, not every frame; after the new screen is up).
test('the shell tells the engine on every root screen change, after the new screen is up, and shows the world when it goes', opts, async () => {
  const { installDom } = await import('./support/v3dom.js');
  const { EV, createEventBus } = await import('../shared/events.js');
  const { createShell } = await import('../client/src/ui/shell/index.js');
  const dom = installDom();
  const events = createEventBus();
  let state = 'menu';
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  // What the engine is told, and what stood on screen at that moment.
  const told = [];
  const host = () => shellLayer.querySelector('.sh-screens');
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError() {}, registerCommand() {} },
    settings: { get: () => undefined },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => false },
    game: {
      getRoom: () => null, getLocalId: () => 1, getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => null, getMatch: () => null, getResult: () => null, getPhase: () => 0,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0],
      getPhaseTimeLeft: () => 0,
    },
    engine: {
      setWorldVisible: (visible) => told.push({ visible, screens: host().children.map((c) => c.className) }),
    },
    net: { getStatus: () => 'open', getPing: () => 20 },
  };
  const shell = createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    // Home: the world is hidden, and Home is already up when the engine hears it.
    assert.equal(told.length, 1);
    assert.equal(told[0].visible, false);
    assert.ok(told[0].screens.some((c) => c.includes('sh-menu')), `Home is up: ${told[0].screens}`);
    // The same state again is the same screen: nothing to say.
    go('menu');
    assert.equal(told.length, 1, 'only a screen change tells the engine');
    // A match: the world is drawn, nothing over it.
    go('live');
    assert.equal(told.at(-1).visible, true);
    // A match load: hidden, and the loading screen is already up.
    go('loading');
    assert.equal(told.at(-1).visible, false);
    assert.ok(told.at(-1).screens.some((c) => c.includes('sh-loading')), `the loading screen is up: ${told.at(-1).screens}`);
    // The end screen covers the canvas too.
    go('postmatch');
    assert.equal(told.at(-1).visible, false);
    assert.ok(told.at(-1).screens.some((c) => c.includes('sh-post')), `the end screen is up: ${told.at(-1).screens}`);
    // A disposed shell leaves the world shown (the next shell, or a bare canvas, draws it).
    shell.dispose();
    assert.deepEqual(told.at(-1), { visible: true, screens: told.at(-1).screens });
  } finally {
    shell.dispose();
    dom.restore();
  }
});

// The engine's end of the signal, pinned in its source: render() needs a WebGL context and
// createEngine() only exposes its members before init (tests/engine-render), so the gate's inputs at
// a world load and a hidden frame are unobservable here without a production hook. The two tests
// below are source pins, not executed frames: a renderer seam on init() would make them behavioural.
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
/** The text of a block in `src`: from `head` to the closing brace at the head's indent. */
function block(src, head) {
  const at = src.indexOf(head);
  assert.ok(at >= 0, `${head} not found`);
  const indent = src.slice(src.lastIndexOf('\n', at) + 1, at);
  const end = src.indexOf(`\n${indent}}`, at);
  assert.ok(end > at, `${head}: no closing brace`);
  return src.slice(at, end + indent.length + 2);
}

test('engine source pin (not executed: init() needs a WebGL context): a world built during a match load is not warm-drawn, and prepareScenes owns the warm-up', () => {
  const src = source('client/src/render/index.js');
  const handler = src.slice(src.indexOf('ctx.events.on(EV.WORLD_LOADED, () => {'), src.indexOf('ctx.events.on(EV.SETTINGS_CHANGED'));
  assert.ok(handler.includes("worldGate.loaded(ctx.app?.getState?.() === 'loading');"), 'WORLD_LOADED tells the gate whether a match is loading');
  assert.ok(block(src, 'setWorldVisible(visible) {').includes('worldGate.setVisible(visible, !!ctx.app?.isLoadingWorld?.());'), 'hiding tells the gate whether a world is being built');
  assert.equal(handler.includes('worldGate.warm()'), false);
});

test('engine source pin (not executed: no renderer exists in Node, so render() is never called): a hidden frame returns before every pass, keeps the preview and reads 0 draws', () => {
  const src = source('client/src/render/index.js');
  assert.match(block(src, 'update(dt, frame) {'), /drawWorld = worldGate\.frame\(\);/, 'update() asks the gate once per frame');
  const render = block(src, 'render(dt, frame) {');
  const hidden = block(render, 'if (!drawWorld) {');
  const passes = ['renderer.setRenderTarget(', 'renderer.render(', 'post.render(', 'gpuTimer?.beginFrame('];
  const firstPass = Math.min(...passes.map((s) => render.indexOf(s)).filter((i) => i >= 0));
  assert.ok(render.indexOf('if (!drawWorld) {') < firstPass, 'the hidden check comes before any pass');
  assert.match(hidden, /\n\s*return;\s*\}$/, 'and returns');
  for (const pass of ['renderer.render(', 'renderer.setRenderTarget(', 'post.render(', 'lensPass', 'shadowMap', 'gpuTimer']) {
    assert.equal(hidden.includes(pass), false, `no ${pass} on a hidden frame`);
  }
  // DS356: the zeroing moved with the probe (render/passProbe.js clearCounts); pin both halves.
  assert.match(hidden, /passProbe\.clearCounts\(\);/, 'the hidden frame clears the probe counts (reads 0 draws)');
  assert.match(source('client/src/render/passProbe.js'), /stats\.drawCalls = stats\.triangles = stats\.shadowCalls = stats\.shadowTriangles = stats\.lensCalls = stats\.lensTriangles = 0;/, 'clearCounts zeroes every gated count');
  assert.match(hidden, /preview\.render\(/, 'the preview stage still draws');
});
