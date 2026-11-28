// The world is not drawn behind an opaque shell screen (shared/screens.js, client/src/render/worldGate.js,
// CONTRACT 9.4 setWorldVisible, 9.12): which screens cover the canvas, what each app state shows,
// and the engine's gate (warm-up frames after a world load while hidden, back at once when shown).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OPAQUE_SCREENS, worldVisibleUnder, worldVisibleInState } from '../shared/screens.js';
import { createWorldGate, WORLD_WARM_FRAMES } from '../client/src/render/worldGate.js';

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

// The two ends of the signal, pinned in their sources: the shell's root screens do not load in Node
// (their modules import CSS), and render() needs a WebGL context.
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

test('the shell tells the engine on every root screen change, after the new screen is up, and shows the world when it goes', () => {
  const src = source('client/src/ui/shell/index.js');
  assert.match(src, /import \{ worldVisibleUnder \} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/screens\.js';/);
  const show = block(src, 'function showScreen(name) {');
  const call = show.indexOf('ctx.engine?.setWorldVisible?.(worldVisibleUnder(screen ? name : null));');
  assert.ok(call > 0, 'showScreen passes worldVisibleUnder(the screen now up) to the engine');
  assert.ok(call > show.indexOf('screen = next;'), 'after the new screen replaced the old one');
  assert.ok(call > show.indexOf('if (next === screen) return;'), 'and only when the screen changed');
  assert.match(block(src, 'dispose() {'), /ctx\.engine\?\.setWorldVisible\?\.\(true\);/, 'a disposed shell leaves the world shown');
});

test('engine: a world built during a match load is not warm-drawn (the app state says so): prepareScenes does it', () => {
  const src = source('client/src/render/index.js');
  const handler = src.slice(src.indexOf('ctx.events.on(EV.WORLD_LOADED, () => {'), src.indexOf('ctx.events.on(EV.SETTINGS_CHANGED'));
  assert.ok(handler.includes("worldGate.loaded(ctx.app?.getState?.() === 'loading');"), 'WORLD_LOADED tells the gate whether a match is loading');
  assert.ok(block(src, 'setWorldVisible(visible) {').includes('worldGate.setVisible(visible, !!ctx.app?.isLoadingWorld?.());'), 'hiding tells the gate whether a world is being built');
  assert.equal(handler.includes('worldGate.warm()'), false);
});

test('engine: render() skips every pass on a hidden frame, keeps the preview and reads 0 draws', () => {
  const src = source('client/src/render/index.js');
  assert.match(block(src, 'update(dt, frame) {'), /drawWorld = worldGate\.frame\(programs\.linking\(\)\);/, 'update() asks the gate once per frame, saying whether a program links');
  const render = block(src, 'render(dt, frame) {');
  const hidden = block(render, 'if (!drawWorld) {');
  const passes = ['renderer.setRenderTarget(', 'renderer.render(', 'post.render(', 'gpuTimer?.beginFrame('];
  const firstPass = Math.min(...passes.map((s) => render.indexOf(s)).filter((i) => i >= 0));
  assert.ok(render.indexOf('if (!drawWorld) {') < firstPass, 'the hidden check comes before any pass');
  assert.match(hidden, /\n\s*return;\s*\}$/, 'and returns');
  for (const pass of ['renderer.render(', 'renderer.setRenderTarget(', 'post.render(', 'lensPass', 'shadowMap', 'gpuTimer']) {
    assert.equal(hidden.includes(pass), false, `no ${pass} on a hidden frame`);
  }
  assert.match(hidden, /stats\.drawCalls = stats\.triangles = stats\.shadowCalls = stats\.shadowTriangles = stats\.lensCalls = stats\.lensTriangles = 0;/);
  assert.match(hidden, /preview\.render\(/, 'the preview stage still draws');
});

test('world gate: a world whose programs are still being prepared is not warm-drawn until they are (home-smooth); a shown world, or a match\'s warmFrames, never waits', async () => {
  // The first warm frame of Home's backdrop compiled and linked its shadow pass and first-used its
  // programs in the frame: 300-400 ms (GLES2 GetProgramiv waits). The engine prepares them through the
  // program queue and holds the warm frames until that is done.
  const gate = createWorldGate();
  gate.setVisible(false, true);
  let end;
  const prepared = gate.prepare(new Promise((r) => (end = r)));
  gate.loaded(false);
  let drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0, 'held: no warm frame');
  end(true);
  await prepared;
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'released: its warm frames, once');
  // A match joined in progress asks for frames behind the loading screen: a hold never keeps them.
  gate.prepare(new Promise(() => {}));
  const warmed = gate.warmFrames(2);
  assert.equal(gate.frame(), true);
  assert.equal(gate.frame(), true);
  assert.equal(await warmed, true);
  // Shown, the world draws whatever is held.
  gate.setVisible(true);
  assert.equal(gate.frame(), true);
});

test('engine: the backdrop\'s programs are prepared through the program queue, and the warm frames wait for them on Home, never in a match load', () => {
  const src = source('client/src/render/index.js');
  const prepare = block(src, 'prepareWorld(root) {');
  assert.match(prepare, /addUnits\(root, camera, world, presetName, list, new Set\(\), shadowWorld, /, 'units of the preset in force, with the shadow pass\'s');
  assert.match(prepare, /const done = programs\.run\(list\);/);
  assert.match(prepare, /return worldGate\.prepare\(done\)/, 'the gate holds the warm frames until it is done');
  assert.match(prepare, /\.\.\.uploadUnits\(root, \{\s*uploaded: worldUploaded,\s*maxBytes: UPLOAD_UNIT_BYTES,/, 'and every object\'s buffers and textures, a few a unit');
  assert.match(prepare, /uploadAhead\(renderer, objects, world, camera\)/);
  assert.match(prepare, /if \(frameState === 'loading'\) return engine\.precompile\(root\);/, 'behind a match\'s loading screen, compiled as any build there');
  assert.match(prepare, /list\.push\(\(\) => \(renderer && !contextLost \? renderer\.info\.programs\.slice\(\) : \[\]\)\)/, 'and last every program, first used at a step\'s start (boot\'s ones too)');
  const update = block(src, 'update(dt, frame) {');
  assert.match(update, /if \(loading\) worldGate\.cool\(\);/, 'a match load drops Home\'s warm frames and what its preparations had still to do');
  assert.match(update, /programs\.setLimit\(loading \|\| !worldGate\.visible \? Infinity : LINKS_IN_FLIGHT, loading \? LOADING_BUDGET_MS : COMPILE_BUDGET_MS, loading\);/, 'links in parallel behind any screen hiding the world; only behind the loading screen is there no frame to protect');
});

test('world gate: prepare(done) holds the warm frames until every preparation has settled, then they come (home-smooth review)', async () => {
  const gate = createWorldGate();
  gate.setVisible(false);
  gate.loaded(false);
  let endA;
  let endB;
  const a = gate.prepare(new Promise((r) => (endA = r)));
  const b = gate.prepare(new Promise((r) => (endB = r)));
  let drawn = 0;
  for (let i = 0; i < 10; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0, 'held while both prepare');
  endA(true);
  await a;
  for (let i = 0; i < 10; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0, 'still held: one preparation runs');
  endB(true);
  assert.equal(await b, true, 'prepare passes the result on');
  for (let i = 0; i < 10; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'released: the warm frames come');
});

test('world gate: warm frames wait while any program links or waits for its first use (frame(busy)); a match\'s warmFrames does not', async () => {
  const gate = createWorldGate();
  gate.setVisible(false);
  gate.loaded(false);
  let drawn = 0;
  for (let i = 0; i < 10; i++) drawn += gate.frame(true) ? 1 : 0;
  assert.equal(drawn, 0, 'busy: none');
  for (let i = 0; i < 10; i++) drawn += gate.frame(false) ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'then they come');
  const warmed = gate.warmFrames(1);
  assert.equal(gate.frame(true), true, 'a match joined in progress gets its frame');
  assert.equal(await warmed, true);
  gate.setVisible(true);
  assert.equal(gate.frame(true), true, 'a shown world always draws');
});

test('world gate: a match load (cool) drops the warm frames still to come, and drops what the preparations had still to do; a match\'s warmFrames is kept', async () => {
  // Home's held warm frames, released when PLAY was pressed, drew the world before its programs had
  // linked: 5.7 s at low, 12 s at high on the HD 4000 (home-smooth review).
  const gate = createWorldGate();
  gate.setVisible(false);
  gate.loaded(false);
  let dropped = 0;
  let end;
  const run = Object.assign(new Promise((r) => (end = r)), { drop: () => (dropped += 1) });
  const prepared = gate.prepare(run);
  gate.cool();
  assert.equal(dropped, 1, 'the preparation runs nothing more');
  end(true);
  await prepared;
  let drawn = 0;
  for (let i = 0; i < 10; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, 0, 'no warm frame after the hold goes');
  const warmed = gate.warmFrames(2);
  gate.cool();
  assert.equal(gate.frame(), true, 'warmFrames survives a cool');
  assert.equal(gate.frame(), true);
  assert.equal(await warmed, true);
});
