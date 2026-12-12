import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, DT } from '../shared/constants.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { stepMovement } from '../shared/sim/movement.js';
import { createPlayerState, createInputCmd, createSimOut, resetSimOut, resetForSpawn } from '../shared/playerState.js';

function makeWorld(solids) {
  return new CollisionWorld({
    id: 'test-traversal',
    bounds: { min: [-20, -2, -20], max: [20, 20, 20] },
    solids: [
      { min: [-20, -1, -20], max: [20, 0, 20], surface: 'concrete', kind: 'floor' },
      ...solids,
    ],
  });
}

test('holding Space while moving forward into a chest-high crate climbs onto it', () => {
  const world = makeWorld([
    { min: [-2, 0, -2.5], max: [2, 1.3, -0.8], surface: 'wood', kind: 'box' },
  ]);
  const state = createPlayerState(1);
  resetForSpawn(state, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  state.prevButtons = 0;
  const cmd = createInputCmd();
  const out = createSimOut();
  cmd.buttons = BUTTON.FORWARD | BUTTON.JUMP;
  let mantled = false;
  for (let i = 0; i < 40; i++) {
    resetSimOut(out);
    stepMovement(state, cmd, world, DT, out);
    state.prevButtons = cmd.buttons;
    if (state.mantleTimer > 0) mantled = true;
  }
  assert.ok(mantled, 'expected hold-Space mantle to trigger');
  assert.ok(state.y >= 1.25, `expected player on top of crate (y >= 1.25), got ${state.y}`);
});

test('double-Space near a thin barrier vaults over to the far side', () => {
  const world = makeWorld([
    { min: [-3, 0, -1.6], max: [3, 1.2, -1.2], surface: 'concrete', kind: 'wall' },
  ]);
  const state = createPlayerState(1);
  resetForSpawn(state, 0, 0, -0.2, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  state.prevButtons = 0;
  const cmd = createInputCmd();
  const out = createSimOut();

  // First Space press -> jump
  cmd.buttons = BUTTON.FORWARD | BUTTON.JUMP;
  resetSimOut(out);
  stepMovement(state, cmd, world, DT, out);
  state.prevButtons = cmd.buttons;
  assert.equal(out.jumped, true);

  // Release Space for 3 ticks while approaching
  cmd.buttons = BUTTON.FORWARD;
  for (let i = 0; i < 3; i++) {
    resetSimOut(out);
    stepMovement(state, cmd, world, DT, out);
    state.prevButtons = cmd.buttons;
  }

  // Second Space press -> vault over the thin barrier
  cmd.buttons = BUTTON.FORWARD | BUTTON.JUMP;
  let vaulted = false;
  for (let i = 0; i < 45; i++) {
    resetSimOut(out);
    stepMovement(state, cmd, world, DT, out);
    state.prevButtons = cmd.buttons;
    if (state.mantleTimer > 0) vaulted = true;
    cmd.buttons = BUTTON.FORWARD;
  }
  assert.ok(vaulted, 'expected double-Space barrier vault to trigger');
  assert.ok(state.z < -1.6, `expected player past the barrier (z < -1.6), got ${state.z}`);
});
