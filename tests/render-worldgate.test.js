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

test('world gate: hidden, a few warm-up frames, then nothing; a world load warms again; shown draws at once', () => {
  const gate = createWorldGate();
  gate.setVisible(false);
  let drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'only the warm-up frames after hiding');
  assert.ok(WORLD_WARM_FRAMES >= 1 && WORLD_WARM_FRAMES <= 3);
  gate.warm();
  drawn = 0;
  for (let i = 0; i < 30; i++) drawn += gate.frame() ? 1 : 0;
  assert.equal(drawn, WORLD_WARM_FRAMES, 'a new world or preset uploads its textures and buffers while hidden');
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

test('engine: render() skips every pass on a hidden frame, keeps the preview and reads 0 draws', () => {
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
  assert.match(hidden, /stats\.drawCalls = stats\.triangles = stats\.shadowCalls = stats\.shadowTriangles = stats\.lensCalls = stats\.lensTriangles = 0;/);
  assert.match(hidden, /preview\.render\(/, 'the preview stage still draws');
});

test('engine: auto quality steps presets and compiles neighbours only where autoQuality.js says (safe points, CONTRACT 9.4)', () => {
  const src = source('client/src/render/index.js');
  const update = block(src, 'update(dt, frame) {');
  // The engine tells it whether this frame is a safe point...
  assert.match(update, /const safe = isSafePoint\(building, frame\?\.state, ctx\.game\?\.getLocalView\?\.\(\)\);/);
  assert.match(update, /autoq\.update\(dt, \{ counted: !building, safe,/);
  // ...and the neighbour compile has one caller: the controller's verdict (none on start, WORLD_LOADED or a step).
  const calls = src.split('precompileNeighbours(').length - 1;
  assert.equal(calls, 2, 'its definition and one call');
  assert.match(update, /if \(out\.precompile\) precompileNeighbours\(\);/);
  // An auto step applies the preset the controller chose, keeping the governor's ratio for it.
  const step = block(update, 'if (out.preset) {');
  assert.match(step, /presetName = out\.preset;\s*applyQuality\(true, false\);/);
  assert.equal(src.split('applyQuality(true, false)').length - 1, 1, 'nowhere else');
  // WORLD_LOADED asks for a compile at the next safe point instead of compiling.
  assert.match(src, /ctx\.events\.on\(EV\.WORLD_LOADED, \(\) => \{\s*worldGate\.warm\(\);\s*autoq\.invalidate\(\);\s*\}\)/);
});
