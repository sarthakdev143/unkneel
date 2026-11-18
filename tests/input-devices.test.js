import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON } from '../shared/constants.js';
import { parseParams } from '../client/src/core/params.js';
import { curveAxis, gamepadFrame, joystickVector, touchLookDelta } from '../client/src/input/math.js';

test('virtual joystick removes the deadzone, clamps its vector, and sprints past 90%', () => {
  assert.deepEqual(joystickVector(5, 5, 100), { x: 0, y: 0, magnitude: 0, sprint: false });
  const walking = joystickVector(50, 0, 100);
  assert.ok(Math.abs(walking.x - (0.5 - 0.12) / 0.88) < 1e-9);
  assert.deepEqual(joystickVector(200, 0, 100), { x: 1, y: 0, magnitude: 1, sprint: true });
  assert.equal(joystickVector(89, 0, 100).sprint, false);
});

test('touch drag produces scaled look deltas in screen coordinates', () => {
  assert.deepEqual(touchLookDelta(12, -7, 1.5), { dx: 18, dy: -10.5 });
});

test('gamepad axis curve applies a deadzone and clamps out-of-range axes', () => {
  assert.equal(curveAxis(0.1), 0);
  assert.equal(curveAxis(2), 1);
  assert.equal(curveAxis(-2), -1);
  assert.ok(Math.abs(curveAxis(0.5) - ((0.5 - 0.18) / (1 - 0.18)) ** 2) < 1e-9);
  assert.ok(curveAxis(0.5) > 0 && curveAxis(0.5) < 0.5);
});

test('standard gamepad mapping produces accepted button bits and UI actions', () => {
  const pad = {
    axes: [-0.8, -0.8, 0.55, -0.4],
    buttons: Array.from({ length: 17 }, (_, i) => {
      const pressed = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].includes(i);
      return { pressed, value: pressed ? 1 : 0 };
    }),
  };
  const mapped = gamepadFrame(pad);
  assert.equal(mapped.buttons,
      BUTTON.FORWARD | BUTTON.LEFT | BUTTON.JUMP | BUTTON.ADS | BUTTON.RELOAD | BUTTON.SPRINT |
      BUTTON.FIRE | BUTTON.MELEE | BUTTON.LETHAL | BUTTON.TACTICAL | BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT);
  assert.deepEqual(mapped.actions, { swap: true, scoreboard: true, pause: true });
  assert.ok(mapped.lookX > 0 && mapped.lookY < 0);
});

test('touch mode query overrides the coarse-pointer default', () => {
  assert.equal(parseParams('').touch, null);
  assert.equal(parseParams('?touch=1').touch, true);
  assert.equal(parseParams('?touch=0').touch, false);
});
