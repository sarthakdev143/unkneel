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
    mapping: 'standard',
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
  // Buttons 8 (Back) and 10 (L3) are both down, so the Back+L3 interact chord rides along, as does
  // Back+D-pad-up chat (12): chords co-fire their partner actions, the loadout chord's own rule.
  assert.deepEqual(mapped.actions, { swap: true, scoreboard: true, pause: true, spectateNext: false, ping: false, interact: true, loadout: true, chat_all: true, chat_team: true, voice: false, zoomIn: false, zoomOut: false });
  assert.ok(mapped.lookX > 0 && mapped.lookY < 0);
});

test('touch mode query overrides the coarse-pointer default', () => {
  assert.equal(parseParams('').touch, null);
  assert.equal(parseParams('?touch=1').touch, true);
  assert.equal(parseParams('?touch=0').touch, false);
});

test('only a standard-mapped pad is read, so a resting pedal cannot spin the view', () => {
  const axes = [-1, -1, -1, -1];
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  const throttle = gamepadFrame({ mapping: '', axes, buttons });
  assert.equal(throttle.buttons, 0);
  assert.equal(throttle.lookX, 0);
  assert.equal(throttle.lookY, 0);
  assert.equal(throttle.moveX, 0);
  const flight = gamepadFrame({ mapping: 'xr-standard', axes, buttons });
  assert.equal(flight.lookX, 0);
  assert.equal(flight.lookY, 0);
  const standard = gamepadFrame({ mapping: 'standard', axes: [0, 0, 0.5, 0], buttons });
  assert.ok(standard.lookX > 0);
});

test('each stick uses a radial deadzone, so a diagonal inside the per-axis deadzone still moves', () => {
  // 0.15 on each axis is inside the 0.18 per-axis deadzone and would be dropped.
  // The radial magnitude is about 0.212, outside it.
  const pad = {
    mapping: 'standard',
    axes: [0.15, 0.15, 0.08, 0.08],
    buttons: [],
  };
  const mapped = gamepadFrame(pad);
  assert.ok(mapped.moveX > 0 && mapped.moveY > 0, `move ${mapped.moveX}, ${mapped.moveY}`);
  const axial = Math.hypot(mapped.moveX, mapped.moveY);
  const mag = Math.hypot(0.15, 0.15);
  const expect = ((Math.min(1, mag) - 0.18) / 0.82) ** 2;
  assert.ok(Math.abs(axial - expect) < 1e-9, `radial length ${axial} vs ${expect}`);
  assert.equal(mapped.lookX, 0, 'a look diagonal inside 0.12 stays at rest');
  assert.equal(mapped.lookY, 0);
});

test('gamepad D-pad left is spectateNext (button 14, free on the standard mapping); D-pad right is ping (button 15)', () => {
  const padWith = (pressedIdx) => ({
    mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === pressedIdx, value: i === pressedIdx ? 1 : 0 })),
  });
  assert.equal(gamepadFrame(padWith(14)).actions.spectateNext, true, 'D-pad left cycles the spectate target');
  assert.equal(gamepadFrame(padWith(14)).buttons, 0, 'and sets no movement/weapon bit (lean is the bumpers, LB/RB)');
  assert.equal(gamepadFrame(padWith(15)).actions.spectateNext, false, 'D-pad right is not spectateNext');
  assert.equal(gamepadFrame(padWith(15)).actions.ping, true, 'D-pad right sends the contextual ping');
  assert.equal(gamepadFrame(padWith(15)).buttons, 0, 'and sets no movement/weapon bit');
  assert.equal(gamepadFrame(padWith(14)).actions.ping, false, 'D-pad left is not ping');
  assert.equal(gamepadFrame(padWith(-1)).actions.spectateNext, false, 'released: no spectateNext');
  assert.equal(gamepadFrame(padWith(-1)).actions.ping, false, 'released: no ping');
  assert.equal(gamepadFrame({ mapping: '', axes: [0, 0, 0, 0], buttons: padWith(14).buttons }).actions.spectateNext, false, 'a non-standard pad contributes nothing');
});

test('gamepadFrame takes one deadzone per stick, so a player can widen or narrow it', () => {
  const pad = { mapping: 'standard', axes: [0.25, 0, 0.15, 0], buttons: [] };
  const custom = gamepadFrame(pad, { move: 0.3, look: 0.2 });
  assert.equal(custom.moveX, 0, 'inside a 0.3 move deadzone: no movement');
  assert.equal(custom.moveY, 0);
  assert.equal(custom.lookX, 0, 'inside a 0.2 look deadzone: no look');
  assert.equal(custom.lookY, 0);
  const narrow = gamepadFrame(pad, { move: 0.2, look: 0.1 });
  assert.ok(narrow.moveX > 0 && narrow.lookX > 0, 'the same stick passes a narrower deadzone');
});

test('gamepadFrame without a second argument keeps the 0.18 move and 0.12 look deadzones', () => {
  const pad = { mapping: 'standard', axes: [0.25, 0, 0.5, 0], buttons: [] };
  const base = { ...gamepadFrame(pad) };
  assert.ok(Math.abs(base.moveX - ((0.25 - 0.18) / 0.82) ** 2) < 1e-9, `move ${base.moveX}`);
  assert.ok(Math.abs(base.lookX - ((0.5 - 0.12) / 0.88) ** 2) < 1e-9, `look ${base.lookX}`);
  assert.deepEqual({ ...gamepadFrame(pad, { move: 0.18, look: 0.12 }) }, base, 'an explicit 0.18 / 0.12 is the same frame');
});

test('a deadzone that is not a number falls back, and an extreme one stays in a safe range', () => {
  const pad = { mapping: 'standard', axes: [0.25, 0, 0.5, 0], buttons: [] };
  const base = { ...gamepadFrame(pad) };
  assert.deepEqual({ ...gamepadFrame(pad, { move: NaN, look: NaN }) }, base, 'NaN: the defaults');
  assert.deepEqual({ ...gamepadFrame(pad, { move: undefined, look: '0.2' }) }, base, 'missing, or not a number: the defaults');
  assert.deepEqual({ ...gamepadFrame(pad, null) }, base, 'no object at all: the defaults');
  const clamped = gamepadFrame({ mapping: 'standard', axes: [0.95, 0, 0.95, 0], buttons: [] }, { move: 5, look: 5 });
  assert.ok(Number.isFinite(clamped.moveX) && clamped.moveX > 0, `a 0.9 deadzone still divides (${clamped.moveX})`);
  assert.ok(Number.isFinite(clamped.lookX) && clamped.lookX > 0);
  const open = gamepadFrame({ mapping: 'standard', axes: [0.02, 0, 0, 0], buttons: [] }, { move: -1 });
  assert.ok(open.moveX > 0, 'a negative deadzone is 0: any movement counts');
});

test('gamepadFrame reuses one result object', () => {
  const pad = { mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] };
  assert.equal(gamepadFrame(pad), gamepadFrame(pad));
});
