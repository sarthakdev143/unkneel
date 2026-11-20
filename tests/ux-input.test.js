// UX journey, stream A (docs/UX-JOURNEY.md A1, A3): which device is driving, as the HUD and the
// shell see it (ctx.input.getDevice() and <html data-input>), and Esc in a match before the
// first click. CONTRACT 7.7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../client/src/core/input.js';
import { EV, createEventBus } from '../shared/events.js';

function target() {
  const handlers = {};
  return {
    addEventListener: (type, fn) => (handlers[type] = handlers[type] || []).push(fn),
    removeEventListener: (type, fn) => (handlers[type] = (handlers[type] || []).filter((f) => f !== fn)),
    fire(type, event = {}) {
      const e = { type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...event };
      for (const fn of handlers[type] || []) fn(e);
      return e;
    },
  };
}

function harness({ state = 'live', coarse = false, touch } = {}) {
  const win = target();
  win.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' && coarse });
  win.navigator = { getGamepads: () => [] };
  const doc = Object.assign(target(), { pointerLockElement: null, documentElement: { dataset: {} } });
  const canvas = Object.assign(target(), { requests: 0, requestPointerLock() { canvas.requests++; } });
  const events = createEventBus();
  const values = {};
  const ctx = {
    events,
    params: touch === undefined ? {} : { touch },
    dom: { canvas },
    app: { state, getState: () => ctx.app.state },
    settings: { get: (k) => values[k], set: (k, v) => (values[k] = v) },
  };
  const actions = [];
  events.on(EV.INPUT_ACTION, (p) => actions.push(`${p.action}:${p.down}`));
  const input = createInput({ ctx, win, doc });
  const key = (code, extra) => win.fire('keydown', { code, target: {}, ...extra });
  const lock = () => {
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange');
  };
  return { win, doc, canvas, ctx, events, input, actions, key, lock, root: doc.documentElement };
}

test('A1: a touch screen is presumed touch until a key or a real mouse says otherwise', () => {
  const phone = harness({ coarse: true });
  assert.equal(phone.input.getDevice(), 'touch', 'a phone before any input: no lock prompt, no key caps');
  assert.equal(phone.root.dataset.input, 'touch', 'the document says so for the stylesheets');
  assert.equal(phone.input.getMode(), 'ui', 'the presumption does not start play: the first touch does (7.7)');
  const desk = harness({ coarse: false });
  assert.equal(desk.input.getDevice(), 'kbm');
  assert.equal(desk.root.dataset.input, 'kbm');
  const forcedOff = harness({ coarse: true, touch: false });
  assert.equal(forcedOff.input.getDevice(), 'kbm', '?touch=0: never touch');
  phone.input.dispose();
  desk.input.dispose();
  forcedOff.input.dispose();
});

test('A1: a tap with no drag makes touch the device, so the match plays without a lock', () => {
  const h = harness({ coarse: true });
  // A key first: the tablet's keyboard was used, so the mouse rules hold.
  h.key('KeyW');
  assert.equal(h.input.getDevice(), 'kbm');
  assert.equal(h.root.dataset.input, 'kbm');
  // One finger on the look zone, no movement: a pointerdown and a pointerup, nothing else.
  h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 3 });
  h.win.fire('pointerup', { pointerType: 'touch', pointerId: 3 });
  assert.equal(h.input.getDevice(), 'touch');
  assert.equal(h.root.dataset.input, 'touch');
  assert.equal(h.input.getMode(), 'game', 'touch plays without the pointer lock');
  h.input.dispose();
});

test('A1: a pen counts as touch; a mouse pointer does not', () => {
  const h = harness({ coarse: true });
  h.key('KeyW');
  h.win.fire('pointerdown', { pointerType: 'mouse', pointerId: 1 });
  assert.equal(h.input.getDevice(), 'kbm');
  h.win.fire('pointerdown', { pointerType: 'pen', pointerId: 2 });
  assert.equal(h.input.getDevice(), 'touch');
  h.input.dispose();
});

test('A1: a tablet with a real mouse: a click after the touch guard hands the device back', async () => {
  const h = harness({ coarse: true });
  h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 1 });
  h.win.fire('pointerup', { pointerType: 'touch', pointerId: 1 });
  assert.equal(h.input.getDevice(), 'touch');
  // The browser's compatibility click right after the tap is not the mouse.
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.input.getDevice(), 'touch');
  await new Promise((resolve) => setTimeout(resolve, 850));
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.input.getDevice(), 'kbm', 'a real click: the mouse is back, and so is the lock prompt');
  assert.equal(h.root.dataset.input, 'kbm');
  assert.equal(h.canvas.requests, 1);
  h.input.dispose();
});

test('A1: a mouse movement on a presumed-touch screen is keyboard and mouse', () => {
  const h = harness({ coarse: true });
  h.doc.fire('mousemove', { movementX: 3, movementY: 0 });
  assert.equal(h.input.getDevice(), 'kbm');
  h.input.dispose();
});

test('A1: a touch on a non-touch build (touch=0) changes nothing', () => {
  const h = harness({ coarse: true, touch: false });
  h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 1 });
  assert.equal(h.input.getDevice(), 'kbm');
  assert.equal(h.input.getMode(), 'ui');
  h.input.dispose();
});

test('A1: during an ad break a touch does not change the device', () => {
  const h = harness({ coarse: false, touch: true });
  h.key('KeyW');
  h.input.setBlocked(true);
  h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 1 });
  assert.equal(h.input.getDevice(), 'kbm');
  h.input.dispose();
});

test('A3: Esc in a match before the first click opens pause', () => {
  const h = harness();
  assert.equal(h.input.getMode(), 'ui', 'not locked yet');
  h.key('Escape');
  assert.deepEqual(h.actions, ['pause:true']);
  // The pause panel is up: Esc is the shell's (it closes the panel), never ours as well.
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.key('Escape');
  assert.deepEqual(h.actions, ['pause:true']);
  h.input.dispose();
});

test('A3: a held Esc opens pause once; chat, the lobby and a held lock leave it alone', () => {
  const h = harness();
  h.key('Escape');
  h.key('Escape', { repeat: true });
  assert.deepEqual(h.actions, ['pause:true'], 'auto-repeat is not a second press');
  const chat = harness();
  chat.events.emit(EV.UI_CHAT_OPEN, { open: true, team: false });
  chat.key('Escape');
  assert.deepEqual(chat.actions, [], 'chat takes its own Esc');
  const lobby = harness({ state: 'lobby' });
  lobby.key('Escape');
  assert.deepEqual(lobby.actions, [], 'outside a match Esc belongs to the shell');
  const locked = harness();
  locked.lock();
  locked.key('Escape');
  assert.deepEqual(locked.actions, [], 'locked: the browser drops the lock and POINTER_LOCK opens pause');
  for (const x of [h, chat, lobby, locked]) x.input.dispose();
});

test('A8: isDown tells the HUD a movement is held in play, keys or the joystick (the pre-round holds the player still)', () => {
  const h = harness();
  h.key('KeyW');
  assert.equal(h.input.isDown('forward'), false, 'unlocked: the key moves nothing yet');
  h.win.fire('keyup', { code: 'KeyW', target: {} });
  h.lock();
  h.key('KeyW');
  assert.equal(h.input.isDown('forward'), true);
  h.win.fire('keyup', { code: 'KeyW', target: {} });
  assert.equal(h.input.isDown('forward'), false);
  const t = harness({ touch: true });
  t.input.setTouchMove(-0.9, 0, false);
  assert.equal(t.input.isDown('left'), true, 'the joystick counts');
  t.input.setTouchMove(0, 0, false);
  assert.equal(t.input.isDown('left'), false);
  for (const x of [h, t]) x.input.dispose();
});

test('dispose clears the device mark it put on the document', () => {
  const h = harness({ coarse: true });
  assert.equal(h.root.dataset.input, 'touch');
  h.input.dispose();
  assert.equal('input' in h.root.dataset, false);
});
