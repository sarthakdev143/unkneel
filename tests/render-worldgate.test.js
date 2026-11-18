// The world is not drawn behind an opaque shell screen (shared/screens.js, client/src/render/worldGate.js,
// CONTRACT 9.4 setWorldVisible, 9.12): which screens cover the canvas, what each app state shows,
// and the engine's gate (warm-up frames after a world load while hidden, back at once when shown).
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
