// ctx.input against fake window / document objects: button mapping, the press
// latch, toggle options, input modes and which UI actions fire in which mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput, LOCK_ANSWER_MS, LOCK_COOLDOWN_MS, LOCK_SETTLE_MS } from '../client/src/core/input.js';
import { createTouchControls } from '../client/src/input/touchControls.js';
import { createFakeDom } from './support/fakeDom.js';
import { wireFullscreen } from '../client/src/core/fullscreen.js';
import { ACTION_IDS, bindingConflicts, cleanBindings, cycleSlot, DEFAULT_BINDINGS, defaultBindings } from '../client/src/core/bindings.js';
import { EV, createEventBus } from '../shared/events.js';
import { BUTTON, KNIFE_SLOT } from '../shared/constants.js';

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

function harness({ state = 'live', autoplay = false, touch, coarsePointer = false, settings = {}, game } = {}) {
  const win = target();
  win.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' && coarsePointer });
  win.navigator = { getGamepads: () => [] };
  const doc = Object.assign(target(), { pointerLockElement: null, exitPointerLock() { doc.pointerLockElement = null; doc.fire('pointerlockchange'); } });
  const canvas = Object.assign(target(), { requests: 0, requestPointerLock() { canvas.requests++; } });
  const events = createEventBus();
  const values = { adsToggle: false, crouchToggle: false, muted: false, ...settings };
  const ctx = {
    events,
    params: { autoplay, ...(touch === undefined ? {} : { touch }) },
    ...(game ? { game } : {}),
    dom: { canvas },
    app: { state, getState: () => ctx.app.state },
    settings: { get: (k) => values[k], set: (k, v) => (values[k] = v) },
  };
  const actions = [];
  const locks = [];
  events.on(EV.INPUT_ACTION, (p) => actions.push(`${p.action}:${p.down}`));
  events.on(EV.POINTER_LOCK, (p) => locks.push(p.locked));
  const input = createInput({ ctx, win, doc });
  const lock = () => {
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange');
  };
  const key = (code, extra) => win.fire('keydown', { code, target: {}, ...extra });
  const up = (code) => win.fire('keyup', { code, target: {} });
  return { win, doc, canvas, ctx, events, input, actions, locks, lock, key, up, values };
}

test('focus loss clears the toggle latches and the pending look (CRITIQUE 13.7)', () => {
  const h = harness({ settings: { crouchToggle: true } });
  h.lock();
  h.key('KeyC');
  h.up('KeyC');
  h.doc.fire('mousemove', { movementX: 30, movementY: 0 });
  assert.ok(h.input.getButtons() & BUTTON.CROUCH, 'crouch latched on');
  assert.equal(h.input.consumeLook({ dx: 0, dy: 0 }).dx, 30, 'the look is pending');
  h.win.fire('blur');
  assert.ok(!(h.input.getButtons() & BUTTON.CROUCH), 'the crouch latch does not survive the blur');
  assert.equal(h.input.consumeLook({ dx: 0, dy: 0 }).dx, 0, 'the pending look does not survive the blur');
});

test('the page hidden without a blur gets the same cleanup (CRITIQUE 13.7)', () => {
  const h = harness({ settings: { crouchToggle: true } });
  h.lock();
  h.key('KeyC');
  h.up('KeyC');
  assert.ok(h.input.getButtons() & BUTTON.CROUCH, 'crouch latched on');
  h.doc.visibilityState = 'hidden';
  h.doc.fire('visibilitychange');
  assert.ok(!(h.input.getButtons() & BUTTON.CROUCH), 'hidden clears the latch like a blur');
});

test('visibility hidden clears every toggle latch, swallowed fire and pending look; visible does not resurrect them (CRITIQUE 13.7)', () => {
  const h = harness({ settings: { adsToggle: true, crouchToggle: true, leanToggle: true } });
  h.lock();
  h.ctx.viewmodel = { inspecting: false, isInspecting() { return this.inspecting; }, cancelInspect() { this.inspecting = false; } };
  const tap = (code) => {
    h.key(code);
    h.up(code);
  };
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  h.win.fire('mouseup', { button: 2 });
  tap('KeyC');
  tap('KeyQ');
  assert.equal(h.input.getButtons(), BUTTON.ADS | BUTTON.CROUCH | BUTTON.LEAN_LEFT, 'aim, crouch and lean latched');
  h.ctx.viewmodel.inspecting = true;
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'the fire press that cancels the inspect is swallowed');
  assert.equal(h.ctx.viewmodel.inspecting, false);
  h.doc.fire('mousemove', { movementX: 12, movementY: 0 });
  h.doc.visibilityState = 'hidden';
  h.doc.fire('visibilitychange');
  assert.equal(h.input.getButtons(), 0, 'hidden clears aim, crouch, lean and the swallowed fire');
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 }, 'and the pending look');
  h.doc.visibilityState = 'visible';
  h.doc.fire('visibilitychange');
  assert.equal(h.input.getButtons(), 0, 'visible again resurrects nothing');
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.ok(h.input.getButtons() & BUTTON.FIRE, 'fire works again after focus returns');
  h.win.fire('mouseup', { button: 0 });
});

test('a pad toggle held across focus loss stays quiet until released (CRITIQUE 13.7)', () => {
  const h = harness({ settings: { adsToggle: true, gamepadSensitivity: 1 } });
  const pad = standardPad({ down: [6] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.ok(h.input.getButtons() & BUTTON.ADS, 'LT toggles aim on');
  h.doc.visibilityState = 'hidden';
  h.doc.fire('visibilitychange');
  assert.ok(!(h.input.getButtons() & BUTTON.ADS), 'hidden clears the pad latch');
  h.input.update({ dt: 1 / 60 });
  assert.ok(!(h.input.getButtons() & BUTTON.ADS), 'the held trigger stays quiet while hidden');
  h.doc.visibilityState = 'visible';
  h.doc.fire('visibilitychange');
  h.input.update({ dt: 1 / 60 });
  assert.ok(!(h.input.getButtons() & BUTTON.ADS), 'visible again does not resurrect it');
  pad.buttons[6] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  pad.buttons[6] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.input.getButtons() & BUTTON.ADS, 'a fresh press after release toggles aim again');
});

test('a touch toggle does not survive the page hidden, and visible does not resurrect it (CRITIQUE 13.7)', () => {
  const h = harness({ touch: true, settings: { crouchToggle: true } });
  h.input.setTouchButton('crouch', true, 1);
  h.input.setTouchButton('crouch', false, 1);
  assert.equal(h.input.getMode(), 'game');
  assert.ok(h.input.getButtons() & BUTTON.CROUCH, 'crouch latched on from the touch button');
  h.doc.visibilityState = 'hidden';
  h.doc.fire('visibilitychange');
  assert.ok(!(h.input.getButtons() & BUTTON.CROUCH), 'hidden clears the touch latch');
  h.doc.visibilityState = 'visible';
  h.doc.fire('visibilitychange');
  assert.ok(!(h.input.getButtons() & BUTTON.CROUCH), 'visible again does not resurrect it');
});

test('the touch layer drops held pointers when the page is hidden (CRITIQUE 13.7)', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  const doc = dom.document;
  const listeners = {};
  doc.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  doc.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); };
  doc.fire = (type) => { for (const fn of listeners[type] || []) fn({ type }); };
  doc.hidden = false;
  globalThis.document = doc;
  globalThis.window = { innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
  const buttons = [];
  const moves = [];
  const app = { ownerDocument: doc };
  const hud = {
    root: doc.createElement('div'),
    ctx: {
      dom: { app },
      app: { getState: () => 'live' },
      settings: { get: () => 64 },
      input: { isTouchEnabled: () => true, getMode: () => 'game', setTouchButton: (...a) => buttons.push(a), addTouchLook() {}, setTouchMove: (...a) => moves.push(a) },
    },
  };
  const controls = createTouchControls(hud);
  try {
    controls.update();
    const walk = (node, out = []) => {
      out.push(node);
      for (const child of node.children || []) if (child.nodeType === 1) walk(child, out);
      return out;
    };
    const root = walk(hud.root).find((n) => n.classList?.contains('hud-touch'));
    const button = walk(root).find((n) => n.getAttribute?.('data-touch-action') === 'crouch');
    button.closest = (sel) => (sel === '[data-touch-action]' ? button : null);
    root.fire('pointerdown', { target: button, pointerId: 1, clientX: 10, clientY: 10 });
    assert.deepEqual(buttons.at(-1), ['crouch', true, 1], 'the touch button went down');
    doc.hidden = true;
    doc.fire('visibilitychange');
    assert.deepEqual(buttons.at(-1), ['crouch', false, 1], 'hidden releases the held touch button');
    assert.deepEqual(moves.at(-1), [0, 0, false], 'and the joystick');
    assert.equal(button.getAttribute('aria-pressed'), 'false', 'and the button is not left shown pressed');
  } finally {
    controls.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('the mode is game only in a match with the pointer locked (or autoplay) and no panel or chat', () => {
  const h = harness();
  assert.equal(h.input.getMode(), 'ui');
  h.lock();
  assert.equal(h.input.getMode(), 'game');
  assert.deepEqual(h.locks, [true]);
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  assert.equal(h.input.getMode(), 'ui', 'a blocking panel takes the input');
  assert.equal(h.doc.pointerLockElement, null, 'and releases the pointer');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  h.lock();
  h.events.emit(EV.UI_CHAT_OPEN, { open: true, team: false });
  assert.equal(h.input.getMode(), 'chat');
  h.events.emit(EV.UI_CHAT_OPEN, { open: false, team: false });
  h.ctx.app.state = 'lobby';
  h.input.update({});
  assert.equal(h.input.getMode(), 'ui');
  const auto = harness({ autoplay: true });
  auto.input.update({});
  assert.equal(auto.input.getMode(), 'game', 'autoplay needs no pointer lock');
});

test('keys and mouse buttons map to BUTTON bits and are prevented in game mode', () => {
  const h = harness();
  h.lock();
  const e = h.key('KeyW');
  assert.equal(e.defaultPrevented, true);
  h.key('ShiftLeft');
  h.key('Space');
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.input.getButtons(), BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.JUMP | BUTTON.FIRE);
  h.up('KeyW');
  h.up('Space');
  h.win.fire('mouseup', { button: 0 });
  assert.equal(h.input.getButtons(), BUTTON.SPRINT);
  h.key('KeyC');
  h.key('KeyR');
  h.key('KeyG');
  h.key('KeyF');
  h.key('KeyV');
  assert.equal(h.input.getButtons(), BUTTON.SPRINT | BUTTON.CROUCH | BUTTON.RELOAD | BUTTON.LETHAL | BUTTON.TACTICAL | BUTTON.MELEE);
});

test('a tap shorter than a frame is latched for exactly one read', () => {
  const h = harness();
  h.lock();
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  h.win.fire('mouseup', { button: 0 });
  assert.equal(h.input.getButtons(), BUTTON.FIRE, 'the click is not lost');
  assert.equal(h.input.getButtons(), 0, 'and the next cmd sees it released');
});

test('outside game mode nothing is reported and nothing is prevented', () => {
  const h = harness();
  const e = h.key('KeyW');
  assert.equal(e.defaultPrevented, false);
  h.key('Tab');
  // Esc is the one key that still acts in a match before the first click: it opens pause (A3,
  // tests/ux-input). Everything else waits for the lock.
  h.key('KeyR');
  assert.equal(h.input.getButtons(), 0);
  assert.deepEqual(h.input.consumeLook({ dx: 1, dy: 1 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 });
  assert.deepEqual(h.actions, []);
});

test('input can be blocked for an ad and resumes without leaking held input', () => {
  const h = harness();
  h.lock();
  h.key('KeyW');
  assert.equal(h.input.getButtons(), BUTTON.FORWARD);
  h.input.setBlocked(true);
  assert.equal(h.input.getMode(), 'ui');
  assert.equal(h.input.getButtons(), 0);
  h.key('Space');
  assert.equal(h.input.getButtons(), 0);
  h.input.setBlocked(false);
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getButtons(), 0, 'keys held before or during the ad are discarded');
  h.key('KeyW');
  assert.equal(h.input.getButtons(), BUTTON.FORWARD);
});

test('key events from text fields or already handled by the UI are ignored', () => {
  const h = harness();
  h.lock();
  h.key('KeyW', { target: { tagName: 'INPUT' } });
  h.key('KeyA', { defaultPrevented: true });
  h.key('KeyD', { target: { tagName: 'div', isContentEditable: true } });
  assert.equal(h.input.getButtons(), 0);
});

test('UI actions: down edges in game mode, the scoreboard release always', () => {
  const h = harness();
  h.lock();
  h.key('Tab');
  h.key('Tab', { repeat: true });
  assert.equal(h.input.isDown('scoreboard'), true);
  h.key('Enter');
  h.key('KeyU');
  h.key('KeyL');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'loadout', blocking: true });
  h.up('Tab');
  assert.deepEqual(h.actions, ['scoreboard:true', 'chat_all:true', 'chat_team:true', 'loadout:true', 'scoreboard:false']);
  assert.equal(h.input.isDown('scoreboard'), false);
});

test('Esc opens pause only when the browser is not about to drop the pointer lock', () => {
  const locked = harness();
  locked.lock();
  locked.key('Escape');
  assert.deepEqual(locked.actions, [], 'the pointerlockchange path owns this case');
  const auto = harness({ autoplay: true });
  auto.input.update({});
  auto.key('Escape');
  assert.deepEqual(auto.actions, ['pause:true']);
});

test('weapon slot: 1, 2, X and the wheel; game code can reset it', () => {
  const h = harness();
  h.lock();
  h.key('Digit2');
  assert.equal(h.input.getDesiredSlot(), 1);
  h.key('KeyX');
  assert.equal(h.input.getDesiredSlot(), 0);
  h.canvas.fire('wheel', { deltaY: 100, target: h.canvas });
  assert.equal(h.input.getDesiredSlot(), 1);
  h.input.setDesiredSlot(0);
  assert.equal(h.input.getDesiredSlot(), 0);
});

test('toggle aim and crouch are latches that sprint, death and leaving game mode clear', () => {
  const h = harness({ settings: { adsToggle: true, crouchToggle: true } });
  h.lock();
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  h.win.fire('mouseup', { button: 2 });
  h.key('KeyC');
  h.up('KeyC');
  assert.equal(h.input.getButtons(), BUTTON.ADS | BUTTON.CROUCH, 'both stay on after release');
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  h.win.fire('mouseup', { button: 2 });
  assert.equal(h.input.getButtons(), BUTTON.CROUCH, 'a second press toggles aim off');
  h.key('ShiftLeft');
  assert.equal(h.input.getButtons(), BUTTON.SPRINT, 'sprint clears the latches');
  h.up('ShiftLeft');
  h.key('KeyC');
  h.up('KeyC');
  h.events.emit(EV.LOCAL_DIED, {});
  assert.equal(h.input.getButtons(), 0);
});

/** The ADS rising edges the sim sees over a run of cmds (`buttons & ~prevButtons`, CONTRACT 5.3). */
function adsEdges(cmds) {
  let prev = 0;
  let edges = 0;
  for (const b of cmds) {
    if (b & BUTTON.ADS & ~prev) edges++;
    prev = b;
  }
  return edges;
}

test('toggle aim with the knife out: every right-click is a stab edge; held follows the button', () => {
  const h = harness({ settings: { adsToggle: true } });
  h.lock();
  h.key('Digit3');
  h.up('Digit3');
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT);
  const cmds = [];
  for (let i = 0; i < 3; i++) {
    h.win.fire('mousedown', { button: 2, target: h.canvas });
    h.win.fire('mouseup', { button: 2 });
    cmds.push(h.input.getButtons(), h.input.getButtons());
  }
  assert.deepEqual(cmds.map((b) => b & BUTTON.ADS), [BUTTON.ADS, 0, BUTTON.ADS, 0, BUTTON.ADS, 0], 'one cmd each, never latched');
  assert.equal(adsEdges(cmds), 3, 'three right-clicks, three stabs');
  // Held down: the bit follows the button, as with hold-to-aim.
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  const held = [h.input.getButtons(), h.input.getButtons(), h.input.getButtons()];
  h.win.fire('mouseup', { button: 2 });
  held.push(h.input.getButtons());
  assert.deepEqual(held.map((b) => b & BUTTON.ADS), [BUTTON.ADS, BUTTON.ADS, BUTTON.ADS, 0]);
});

test('toggle aim latched on a gun does not follow the player onto the knife, nor back onto a gun', () => {
  const h = harness({ settings: { adsToggle: true } });
  h.lock();
  const click = () => {
    h.win.fire('mousedown', { button: 2, target: h.canvas });
    h.win.fire('mouseup', { button: 2 });
  };
  click();
  const cmds = [h.input.getButtons(), h.input.getButtons()];
  assert.deepEqual(cmds.map((b) => b & BUTTON.ADS), [BUTTON.ADS, BUTTON.ADS], 'aim latched on the gun');
  // 3, then one right-click: that click is a stab edge, not the click that lets go of the latch.
  h.key('Digit3');
  h.up('Digit3');
  cmds.push(h.input.getButtons());
  assert.equal(cmds[2] & BUTTON.ADS, 0, 'drawing the knife lets go of the aim');
  click();
  cmds.push(h.input.getButtons(), h.input.getButtons());
  assert.deepEqual(cmds.slice(3).map((b) => b & BUTTON.ADS), [BUTTON.ADS, 0]);
  assert.equal(adsEdges(cmds), 2, 'the aim on the gun, then the first right-click on the knife stabs');
  // Aim latched, 3, then straight back to 1: the gun comes up unaimed.
  const g = harness({ settings: { adsToggle: true } });
  g.lock();
  g.win.fire('mousedown', { button: 2, target: g.canvas });
  g.win.fire('mouseup', { button: 2 });
  assert.equal(g.input.getButtons() & BUTTON.ADS, BUTTON.ADS);
  g.key('Digit3');
  g.up('Digit3');
  g.key('Digit1');
  g.up('Digit1');
  assert.deepEqual([g.input.getButtons() & BUTTON.ADS, g.input.getButtons() & BUTTON.ADS], [0, 0], 'back on the gun: not aiming');
  // Back on the gun the toggle works as before: one click on, one click off.
  g.win.fire('mousedown', { button: 2, target: g.canvas });
  g.win.fire('mouseup', { button: 2 });
  assert.deepEqual([g.input.getButtons() & BUTTON.ADS, g.input.getButtons() & BUTTON.ADS], [BUTTON.ADS, BUTTON.ADS], 'latched on');
  g.win.fire('mousedown', { button: 2, target: g.canvas });
  g.win.fire('mouseup', { button: 2 });
  assert.equal(g.input.getButtons() & BUTTON.ADS, 0, 'latched off');
  // A switch between the two guns keeps the latch (only the knife lets go of it).
  g.win.fire('mousedown', { button: 2, target: g.canvas });
  g.win.fire('mouseup', { button: 2 });
  g.key('Digit2');
  g.up('Digit2');
  assert.equal(g.input.getButtons() & BUTTON.ADS, BUTTON.ADS, 'gun to gun: still aiming');
});

test('a slot reset on death or spawn puts the sidearm behind X, not the knife', () => {
  const h = harness();
  h.lock();
  const press = (code) => {
    h.key(code);
    h.up(code);
  };
  press('Digit3');
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, 'died with the knife out');
  h.input.resetSlots();
  assert.equal(h.input.getDesiredSlot(), 0, 'the primary');
  press('KeyX');
  assert.equal(h.input.getDesiredSlot(), 1, 'X after the respawn: the sidearm');
  press('KeyX');
  assert.equal(h.input.getDesiredSlot(), 0);
});

test('mouse look is reported in counts only while locked', () => {
  const h = harness();
  h.doc.fire('mousemove', { movementX: 5, movementY: 3 });
  h.lock();
  h.doc.fire('mousemove', { movementX: 10, movementY: -4 });
  h.doc.fire('mousemove', { movementX: 2, movementY: 1 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 12, dy: -3, mouseDx: 12, mouseDy: -3 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 });
});

test('a click on the canvas in a match captures the pointer and is not a shot', () => {
  const h = harness();
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.canvas.requests, 1);
  h.lock();
  assert.equal(h.input.getButtons(), 0);
  h.ctx.app.state = 'menu';
  h.doc.exitPointerLock();
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.canvas.requests, 1, 'no capture outside a match');
});

test('mute has no key by default (polish 3: M is the map in many shooters); a key bound to it toggles the muted setting; the dev override replaces the devices', () => {
  const plain = harness();
  plain.lock();
  plain.key('KeyM');
  assert.equal(plain.values.muted, false, 'M does nothing by default');
  assert.equal(plain.input.keyFor('mute'), '', 'and the HUD names no key for it');
  const h = harness({ settings: { bindings: { mute: ['KeyM'] } } });
  h.lock();
  h.key('KeyM');
  assert.equal(h.values.muted, true, 'bound by the player: M mutes');
  h.input.setOverride(() => ({ buttons: BUTTON.FORWARD | BUTTON.FIRE, dx: 7, dy: 0, slot: 1 }));
  h.input.update({});
  assert.equal(h.input.getButtons(), BUTTON.FORWARD | BUTTON.FIRE);
  assert.equal(h.input.getDesiredSlot(), 1);
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 7, dy: 0, mouseDx: 7, mouseDy: 0 });
  assert.ok(h.input.getBindings().some((b) => b.action === 'fire' && b.keys.includes('LMB')));
});

test('POINTER_LOCK is emitted only when the lock state really changes', () => {
  const h = harness();
  h.doc.fire('pointerlockerror');
  assert.deepEqual(h.locks, [], 'a refused request while unlocked is not a lost lock');
  h.lock();
  h.doc.fire('pointerlockchange');
  assert.deepEqual(h.locks, [true], 'a repeated change event is not announced twice');
  h.doc.exitPointerLock();
  assert.deepEqual(h.locks, [true, false]);
  h.doc.fire('pointerlockerror');
  assert.deepEqual(h.locks, [true, false], 'the refused re-lock after Resume must not look like another loss');
  assert.equal(h.input.isPointerLocked(), false);
  h.input.dispose();
});

test('tap to sprint: one press holds sprint while moving forward; stopping, aiming or firing ends it', () => {
  const h = harness();
  h.lock();
  h.key('KeyW');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.input.getButtons();
  assert.equal(h.input.getButtons() & BUTTON.SPRINT, BUTTON.SPRINT, 'still sprinting after the key is released');
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  h.win.fire('mouseup', { button: 2 });
  h.input.getButtons();
  assert.equal(h.input.getButtons() & BUTTON.SPRINT, 0, 'aiming ends it');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.up('KeyW');
  h.input.getButtons();
  h.key('KeyW');
  assert.equal(h.input.getButtons() & BUTTON.SPRINT, 0, 'stopping ends it');
  const hold = harness({ settings: { sprintToggle: false } });
  hold.lock();
  hold.key('KeyW');
  hold.key('ShiftLeft');
  hold.up('ShiftLeft');
  hold.input.getButtons();
  assert.equal(hold.input.getButtons() & BUTTON.SPRINT, 0, 'hold mode: released means walking');
});

test('tactical sprint: a second sprint press while sprinting, or a double tap held in hold mode, adds TAC_SPRINT', () => {
  const RUN = BUTTON.SPRINT | BUTTON.TAC_SPRINT;
  const h = harness();
  h.lock();
  h.key('KeyW');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.input.getButtons();
  assert.equal(h.input.getButtons() & RUN, BUTTON.SPRINT, 'one press: a plain sprint');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.input.getButtons();
  assert.equal(h.input.getButtons() & RUN, RUN, 'a second press: tactical');
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  h.win.fire('mouseup', { button: 2 });
  h.input.getButtons();
  assert.equal(h.input.getButtons() & RUN, 0, 'aiming ends both');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.input.getButtons();
  assert.equal(h.input.getButtons() & RUN, BUTTON.SPRINT, 'the next sprint starts plain again');
  const hold = harness({ settings: { sprintToggle: false } });
  hold.lock();
  hold.key('KeyW');
  hold.key('ShiftLeft');
  hold.input.getButtons();
  assert.equal(hold.input.getButtons() & RUN, BUTTON.SPRINT, 'hold mode: held is a sprint');
  hold.up('ShiftLeft');
  hold.key('ShiftLeft');
  hold.input.getButtons();
  assert.equal(hold.input.getButtons() & RUN, RUN, 'hold mode: a double tap, held, is tactical');
  hold.up('ShiftLeft');
  hold.input.getButtons();
  assert.equal(hold.input.getButtons() & RUN, 0, 'released: walking');
});

test('tactical sprint: asking again while TAC_SPRINT is already sent lets go of it for one cmd (a fresh press)', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const h = harness();
  h.lock();
  h.key('KeyW');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  h.input.getButtons();
  assert.equal(h.input.getButtons() & TAC, TAC, 'tactical');
  // The charge ran out; the sim needs a new press edge to start the next one.
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  const seen = [h.input.getButtons(), h.input.getButtons(), h.input.getButtons()].map((b) => b & (TAC | BUTTON.SPRINT));
  assert.deepEqual(seen, [BUTTON.SPRINT, BUTTON.SPRINT | TAC, BUTTON.SPRINT | TAC], 'a one-cmd gap, the sprint held through it');
  const hold = harness({ settings: { sprintToggle: false } });
  hold.lock();
  hold.key('KeyW');
  hold.key('ShiftLeft');
  hold.up('ShiftLeft');
  hold.key('ShiftLeft');
  assert.equal(hold.input.getButtons() & TAC, TAC);
  hold.up('ShiftLeft');
  hold.key('ShiftLeft');
  const again = [hold.input.getButtons(), hold.input.getButtons()].map((b) => b & TAC);
  assert.deepEqual(again, [0, TAC], 'hold mode: a new double tap is a new press');
  // Asked again right after that gap: the last cmd already let go, so the next one is the press.
  hold.up('ShiftLeft');
  hold.key('ShiftLeft');
  hold.input.getButtons();
  hold.up('ShiftLeft');
  hold.key('ShiftLeft');
  assert.deepEqual([hold.input.getButtons(), hold.input.getButtons()].map((b) => b & TAC), [TAC, TAC]);
});

test('tactical sprint follows the predicted state: no cut while it runs, a lost request is pressed again, a spent one ends', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const h = harness();
  const st = { sprinting: true, tacSprinting: false, stamina: 1 };
  h.ctx.game = { getLocalState: () => st };
  h.lock();
  h.key('KeyW');
  const tap = () => {
    h.key('ShiftLeft');
    h.up('ShiftLeft');
  };
  const cmds = (n) => Array.from({ length: n }, () => h.input.getButtons() & TAC);
  tap();
  h.input.getButtons();
  tap(); // tactical
  assert.deepEqual(cmds(1), [TAC]);
  st.tacSprinting = true;
  // (a) A press while it runs: nothing changes (no one-cmd gap that would cut it).
  tap();
  assert.deepEqual(cmds(3), [TAC, TAC, TAC], 'no gap mid tactical sprint');
  // It runs dry: the bit drops and stays down while the sprint goes on.
  st.tacSprinting = false;
  st.stamina = 0;
  assert.deepEqual(cmds(1), [0], 'a spent tactical sprint lets go of the bit');
  st.stamina = 1;
  assert.deepEqual(cmds(4), [0, 0, 0, 0], 'and never presses it again by itself');
  // (b) Asked for in the air (not a sprinting tick): the press is lost, so it is made again on landing.
  st.sprinting = false;
  tap();
  assert.deepEqual(cmds(3), [TAC, TAC, TAC], 'held while airborne');
  st.sprinting = true;
  assert.deepEqual(cmds(2), [0, TAC], 'landed: let go once, then a fresh press');
  st.tacSprinting = true; // the sim took it
  assert.deepEqual(cmds(3), [TAC, TAC, TAC]);
  // Asked for with too little stamina on a sprinting tick: the sim refuses it, and it is dropped
  // (not started by itself later when the stamina comes back).
  st.tacSprinting = false;
  st.stamina = 0.2;
  assert.deepEqual(cmds(1), [0], 'the spent one lets go');
  tap();
  assert.deepEqual(cmds(1), [TAC], 'the request is sent');
  assert.deepEqual(cmds(1), [0], 'refused on a sprinting tick: dropped');
  st.stamina = 1;
  assert.deepEqual(cmds(4), [0, 0, 0, 0], 'never starts by itself');
  h.input.dispose?.();
});

test('tactical sprint: a request made while winded is dropped, not fired when the wind comes back', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const h = harness();
  // Sprinting on a tapped sprint (the default), then the pool runs dry (CONTRACT 5.2 rule 13).
  const st = { sprinting: true, tacSprinting: false, stamina: 0.5, winded: false };
  h.ctx.game = { getLocalState: () => st };
  h.lock();
  h.key('KeyW');
  const tap = () => {
    h.key('ShiftLeft');
    h.up('ShiftLeft');
  };
  const cmds = (n) => Array.from({ length: n }, () => h.input.getButtons() & TAC);
  tap();
  h.input.getButtons();
  Object.assign(st, { sprinting: false, stamina: 0, winded: true });
  // "Why did my sprint stop?": a tap while winded is a tactical request. It is refused at once.
  tap();
  assert.deepEqual(cmds(3), [0, 0, 0], 'no TAC_SPRINT while winded');
  // The wind comes back at 30% and the latched sprint resumes: the old request must not fire.
  Object.assign(st, { sprinting: true, stamina: 0.3, winded: false });
  assert.deepEqual(cmds(6), [0, 0, 0, 0, 0, 0], 'no tactical sprint by itself after the recovery');
  assert.ok((h.input.getButtons() & BUTTON.SPRINT) !== 0, 'the plain sprint is still on');
  // A fresh request on a sprinting tick still works.
  tap();
  assert.deepEqual(cmds(1), [TAC]);
  h.input.dispose?.();
});

test('push-to-talk releases on mouseup, but only after the last bound button is up', () => {
  const h = harness();
  h.input.setBinding('voice', 1, 'Mouse3');
  h.lock();
  h.win.fire('mousedown', { button: 3, target: h.canvas });
  h.win.fire('mouseup', { button: 3 });
  assert.deepEqual(h.actions, ['voice:true', 'voice:false']);

  h.win.fire('mousedown', { button: 3, target: h.canvas });
  h.key('KeyB');
  h.win.fire('mouseup', { button: 3 });
  assert.equal(h.actions.at(-1), 'voice:true');
  h.up('KeyB');
  assert.equal(h.actions.at(-1), 'voice:false');
});

test('push-to-talk releases on the last touch and on input teardown', () => {
  const h = harness({ touch: true });
  h.input.setTouchButton('voice', true, 1);
  h.input.setTouchButton('voice', true, 2);
  h.input.setTouchButton('voice', false, 1);
  assert.deepEqual(h.actions, ['voice:true']);
  h.input.setTouchButton('voice', false, 2);
  assert.deepEqual(h.actions, ['voice:true', 'voice:false']);
  h.input.setTouchButton('voice', true, 3);
  h.input.dispose();
  assert.deepEqual(h.actions, ['voice:true', 'voice:false', 'voice:true', 'voice:false']);
});

test('push-to-talk cannot latch on a wheel pulse or a binding change', () => {
  const h = harness({ settings: { bindings: { voice: ['KeyB', 'WheelUp'] } } });
  h.lock();
  h.canvas.fire('wheel', { deltaY: -100, target: h.canvas });
  assert.deepEqual(h.actions, []);
  h.input.setBinding('voice', 0, 'WheelDown');
  assert.equal(h.input.keyFor('voice'), 'B');
  h.key('KeyB');
  h.input.setBinding('voice', 0, 'Mouse4');
  assert.deepEqual(h.actions, ['voice:true', 'voice:false']);
});

test('rebinding: keys, the wheel and defaults', () => {
  const h = harness();
  h.ctx.settings.set = (k, v) => {
    h.values[k] = v;
    h.events.emit(EV.SETTINGS_CHANGED, { key: k, value: v });
  };
  h.lock();
  // The wheel steps through the weapons (down: next).
  h.canvas.fire('wheel', { deltaY: 100, target: h.canvas });
  assert.equal(h.input.getDesiredSlot(), 1);
  const taken = h.input.setBinding('jump', 0, 'KeyC');
  assert.deepEqual(taken, ['crouch'], 'C is also on crouch');
  assert.equal(h.input.keyFor('jump'), 'C');
  assert.equal(h.input.keyFor('crouch'), 'C', 'crouch keeps C');
  h.key('KeyC');
  assert.equal(h.input.getButtons(), BUTTON.JUMP | BUTTON.CROUCH);
  h.up('KeyC');
  h.input.setBinding('melee', 1, 'Mouse3');
  h.win.fire('mousedown', { button: 3, target: h.canvas });
  assert.equal(h.input.getButtons() & BUTTON.MELEE, BUTTON.MELEE, 'a side mouse button can melee');
  h.win.fire('mouseup', { button: 3 });
  assert.equal(h.input.setBinding('jump', 0, 'Escape').length, 0, 'Esc stays the pause key');
  assert.equal(h.input.keyFor('jump'), 'C');
  h.input.resetBindings();
  assert.equal(h.input.keyFor('crouch'), 'C');
  assert.equal(h.input.keyFor('jump'), 'Space');
  assert.ok(!h.input.getBindings().some((b) => b.codes.includes('ControlLeft')), 'Ctrl is never a default (Ctrl+W closes the tab)');
});

test('rebinding: a key may serve two actions; both fire, both rows warn', () => {
  const h = harness();
  h.lock();
  const also = h.input.setBinding('jump', 1, 'KeyR');
  assert.deepEqual(also, ['reload']);
  const rows = h.input.getBindings();
  assert.ok(rows.find((b) => b.action === 'reload').codes.includes('KeyR'));
  assert.ok(rows.find((b) => b.action === 'jump').codes.includes('KeyR'));
  assert.deepEqual(rows.find((b) => b.action === 'jump').alsoOn, ['Reload']);
  assert.deepEqual(rows.find((b) => b.action === 'reload').alsoOn, ['Jump']);
  assert.deepEqual(rows.find((b) => b.action === 'fire').alsoOn, []);
  h.key('KeyR');
  const b = h.input.getButtons();
  assert.equal(b & BUTTON.RELOAD, BUTTON.RELOAD);
  assert.equal(b & BUTTON.JUMP, BUTTON.JUMP);
  const current = Object.fromEntries(rows.filter((r) => r.rebindable).map((r) => [r.action, r.codes]));
  assert.deepEqual(bindingConflicts(current), { jump: ['reload'], reload: ['jump'] });
});

test('clearBinding leaves an action with no key; its row says so', () => {
  const h = harness();
  h.input.clearBinding('melee', 0);
  h.input.clearBinding('melee', 0);
  const row = h.input.getBindings().find((r) => r.action === 'melee');
  assert.deepEqual(row.codes, []);
  assert.deepEqual(row.keys, []);
  assert.equal(h.input.keyFor('melee'), '');
});

test('the wheel: up and down are separate keys', () => {
  const h = harness();
  h.lock();
  const d = defaultBindings();
  assert.deepEqual([d.nextWeapon, d.prevWeapon, d.swap], [['WheelDown'], ['WheelUp'], ['KeyX']]);
  h.canvas.fire('wheel', { deltaY: -120, target: h.canvas });
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, 'wheel up is previous: 0 wraps to the knife');
  h.canvas.fire('wheel', { deltaY: -120, target: h.canvas });
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, 'a second event inside WHEEL_GAP_MS changes nothing');
  const d2 = harness();
  d2.lock();
  d2.canvas.fire('wheel', { deltaY: 120, target: d2.canvas });
  assert.equal(d2.input.getDesiredSlot(), 1, 'wheel down is next');
  // WheelUp and WheelDown are told apart: reading only WheelUp as reload leaves WheelDown on next weapon.
  const r = harness();
  r.lock();
  r.input.setBinding('reload', 1, 'WheelUp');
  r.canvas.fire('wheel', { deltaY: -120, target: r.canvas });
  assert.equal(r.input.getButtons() & BUTTON.RELOAD, BUTTON.RELOAD, 'WheelUp can be bound to reload');
  const r2 = harness();
  r2.lock();
  r2.input.setBinding('reload', 1, 'WheelUp');
  r2.canvas.fire('wheel', { deltaY: 120, target: r2.canvas });
  assert.equal(r2.input.getDesiredSlot(), 1);
  assert.equal(r2.input.getButtons() & BUTTON.RELOAD, 0, 'WheelDown does not reload');
});

test('3 draws the knife; next and previous cycle primary, sidearm, knife; X returns to the last one', () => {
  const h = harness();
  h.lock();
  const press = (code) => {
    h.key(code);
    h.up(code);
  };
  assert.deepEqual(defaultBindings().weapon3, ['Digit3']);
  const row = h.input.getBindings().find((r) => r.action === 'weapon3');
  assert.deepEqual([row.label, row.group, row.keys], ['Knife', 'combat', ['3']]);
  press('Digit3');
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, '3 draws the knife');
  press('KeyX');
  assert.equal(h.input.getDesiredSlot(), 0, 'X: back to the primary it came from');
  press('KeyX');
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, 'X again: the knife');
  // Next and previous on keys too (the wheel keeps a gap between two changes).
  h.input.setBinding('nextWeapon', 1, 'KeyN');
  h.input.setBinding('prevWeapon', 1, 'KeyB');
  press('Digit1');
  const walk = (code) => [0, 1, 2, 3].map(() => (press(code), h.input.getDesiredSlot()));
  assert.deepEqual(walk('KeyN'), [1, KNIFE_SLOT, 0, 1], 'next: primary, sidearm, knife, primary');
  assert.deepEqual(walk('KeyB'), [0, KNIFE_SLOT, 1, 0], 'previous: the other way round');
  press('KeyX');
  assert.equal(h.input.getDesiredSlot(), 1, 'X after cycling: the slot held just before');
  press('Digit3');
  h.canvas.fire('wheel', { deltaY: 120, target: h.canvas });
  assert.equal(h.input.getDesiredSlot(), 0, 'wheel down from the knife wraps to the primary');
  // Game code and the dev override may ask for the knife; anything else is the primary (cmdSlot).
  for (const [asked, slot] of [[KNIFE_SLOT, KNIFE_SLOT], [1, 1], [7, 0], [-1, 0], ['2', 0], [null, 0]]) {
    h.input.setDesiredSlot(asked);
    assert.equal(h.input.getDesiredSlot(), slot, `setDesiredSlot(${asked})`);
  }
  let overrideSlot = KNIFE_SLOT;
  h.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: overrideSlot }));
  h.input.update({});
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT, 'the override reaches the knife');
  overrideSlot = 5;
  h.input.update({});
  assert.equal(h.input.getDesiredSlot(), 0, 'an override slot out of range is the primary');
});

test('the mouse held down is FIRE in every cmd until it is let go, whatever is in the hands (the knife repeats its slash on it)', () => {
  const h = harness();
  h.lock();
  h.key('Digit3');
  h.up('Digit3');
  assert.equal(h.input.getDesiredSlot(), KNIFE_SLOT);
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  for (let i = 0; i < 5; i++) assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE, `cmd ${i}: held`);
  h.win.fire('mouseup', { button: 0 });
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'let go');
});

test('swap is the last slot used', () => {
  const h = harness();
  h.lock();
  h.key('Digit2');
  h.key('KeyX');
  h.up('KeyX');
  assert.equal(h.input.getDesiredSlot(), 0);
  h.key('KeyX');
  assert.equal(h.input.getDesiredSlot(), 1);
});

test('stored bindings with the old Wheel code migrate: on swap it is dropped; elsewhere the keyboard keys stay and the wheel fills what is left', () => {
  // swap (the old default): the Wheel goes, swap moves to X (lean took Q) and next / previous weapon get the wheel.
  const m = cleanBindings({ swap: ['KeyQ', 'Wheel'] });
  assert.deepEqual([m.swap, m.nextWeapon, m.prevWeapon], [['KeyX'], ['WheelDown'], ['WheelUp']]);
  const q = cleanBindings({ swap: ['Wheel'] });
  assert.deepEqual([q.swap, q.nextWeapon, q.prevWeapon], [[], ['WheelDown'], ['WheelUp']]);
  // A custom Wheel never costs a keyboard key: the action's other keys first, in their stored order, then
  // WheelDown and WheelUp in the slots left (two keys per action). WheelDown first, the CS wheel-jump convention.
  const j = cleanBindings({ jump: ['Wheel'] });
  assert.deepEqual([j.jump, j.nextWeapon, j.prevWeapon], [['WheelDown', 'WheelUp'], [], []]);
  const b = cleanBindings({ jump: ['Space', 'Wheel'] });
  assert.deepEqual([b.jump, b.nextWeapon, b.prevWeapon], [['Space', 'WheelDown'], [], []], 'Space stays; next / previous weapon get no wheel, WheelUp free or not');
  assert.deepEqual(cleanBindings({ jump: ['Wheel', 'Space'] }).jump, ['Space', 'WheelDown'], 'the keyboard key comes first whatever the stored order');
  assert.deepEqual(cleanBindings({ jump: ['KeyX', 'Wheel', 'Space'] }).jump, ['KeyX', 'Space'], 'two keyboard keys: the wheel finds no slot');
  assert.deepEqual(cleanBindings({ jump: ['Wheel', 'WheelUp'] }).jump, ['WheelUp', 'WheelDown'], 'no direction twice');
  // A custom Wheel on one action withholds the wheel defaults from both, even next to a swap Wheel.
  const two = cleanBindings({ swap: ['KeyQ', 'Wheel'], crouch: ['KeyC', 'Wheel'] });
  assert.deepEqual([two.swap, two.crouch, two.nextWeapon, two.prevWeapon], [['KeyX'], ['KeyC', 'WheelDown'], [], []]);
  // Without a custom Wheel only the direction another action already holds is withheld.
  const r = cleanBindings({ reload: ['KeyR', 'WheelUp'] });
  assert.deepEqual([r.reload, r.nextWeapon, r.prevWeapon], [['KeyR', 'WheelUp'], ['WheelDown'], []]);
  // A stored next / previous weapon is the player's own: kept as stored, a shared key and an empty list included.
  const s = cleanBindings({ jump: ['Wheel'], nextWeapon: ['WheelDown'], prevWeapon: [] });
  assert.deepEqual([s.jump, s.nextWeapon, s.prevWeapon], [['WheelDown', 'WheelUp'], ['WheelDown'], []]);
  // setBinding / clearBinding clean the full object again: a second pass changes nothing.
  for (const v of [m, q, j, b, two, r, s]) assert.deepEqual(cleanBindings(v), v);
  assert.deepEqual(cleanBindings({ jump: ['WheelUp'] }).jump, ['WheelUp']);
  // In the game: Space and wheel down jump; wheel up does nothing (no weapon change either).
  const h = harness({ settings: { bindings: { jump: ['Space', 'Wheel'] } } });
  h.lock();
  h.canvas.fire('wheel', { deltaY: 120, target: h.canvas });
  assert.equal(h.input.getButtons() & BUTTON.JUMP, BUTTON.JUMP, 'wheel down jumps');
  assert.equal(h.input.getDesiredSlot(), 0, 'and changes no weapon');
  h.key('Space');
  assert.equal(h.input.getButtons() & BUTTON.JUMP, BUTTON.JUMP, 'Space still jumps');
  h.up('Space');
  h.input.getButtons();
  const u = harness({ settings: { bindings: { jump: ['Space', 'Wheel'] } } });
  u.lock();
  u.canvas.fire('wheel', { deltaY: -120, target: u.canvas });
  assert.deepEqual([u.input.getButtons() & BUTTON.JUMP, u.input.getDesiredSlot()], [0, 0], 'wheel up: unbound');
});

test('stored bindings from before the knife get weapon3 = Digit3, unless Digit3 already does something else', () => {
  assert.deepEqual(cleanBindings({ weapon1: ['Digit1'] }).weapon3, ['Digit3']);
  // A profile that already put Digit3 on another action keeps it there alone: weapon3 is left unbound
  // ("Not bound"; the wheel still reaches the knife), so one press never also starts a switch.
  const m = cleanBindings({ tactical: ['Digit3'] });
  assert.deepEqual([m.tactical, m.weapon3], [['Digit3'], []]);
  assert.deepEqual(bindingConflicts(m), {});
  assert.deepEqual(cleanBindings(m), m, 'a second pass changes nothing');
  // A stored weapon3 is the player's own: kept even on a shared key; an empty one stays empty.
  const both = cleanBindings({ jump: ['Digit3'], weapon3: ['Digit3'] });
  assert.deepEqual([both.jump, both.weapon3], [['Digit3'], ['Digit3']]);
  assert.deepEqual(bindingConflicts(both), { jump: ['weapon3'], weapon3: ['jump'] });
  assert.deepEqual(cleanBindings({ weapon3: [] }).weapon3, []);
  assert.deepEqual(bindingConflicts(null), {}, 'no bindings, no conflicts');
  // In the game: 3 throws the tactical and stays on the gun.
  const h = harness({ settings: { bindings: { tactical: ['Digit3'] } } });
  h.lock();
  h.key('Digit3');
  assert.equal(h.input.getButtons() & BUTTON.TACTICAL, BUTTON.TACTICAL);
  assert.equal(h.input.getDesiredSlot(), 0, 'no switch to the knife');
  assert.deepEqual(h.input.getBindings().find((r) => r.action === 'weapon3').codes, []);
});

test('defaults: every action disjoint (fullscreen unbound, spectateNext on N, tactical keeps F), no shared keys except the quiet zoom/cycle pairs', () => {
  assert.deepEqual(bindingConflicts(defaultBindings()), {}, 'no two actions share a default key outside sharesQuietly');
  assert.deepEqual(DEFAULT_BINDINGS.fullscreen, [], 'fullscreen has no key: auto-fullscreen on match start is the primary path');
  assert.deepEqual(DEFAULT_BINDINGS.spectateNext, ['KeyN']);
  assert.deepEqual(DEFAULT_BINDINGS.tactical, ['KeyF'], 'F stays the tactical (flashbang)');
  assert.ok(ACTION_IDS.includes('fullscreen') && ACTION_IDS.includes('spectateNext'), 'the new actions are in ACTION_IDS, so the disjoint check covers them');
});

test('stored profile migration: fullscreen comes in unbound; spectateNext takes N only when N is free', () => {
  const m = cleanBindings({ weapon1: ['Digit1'] });
  assert.deepEqual([m.fullscreen, m.spectateNext], [[], ['KeyN']], 'a profile saved before both actions');
  assert.deepEqual(cleanBindings(m), m, 'a second pass changes nothing');
  // N already doing something else in the stored profile: spectateNext stays unbound, never a silent conflict.
  assert.deepEqual(cleanBindings({ mute: ['KeyN'] }).spectateNext, []);
  assert.deepEqual(cleanBindings({ reload: ['KeyN'] }).spectateNext, []);
  // The player's own lists are kept: an empty spectateNext stays empty, a bound fullscreen stays bound.
  assert.deepEqual(cleanBindings({ spectateNext: [] }).spectateNext, []);
  assert.deepEqual(cleanBindings({ fullscreen: ['KeyB'] }).fullscreen, ['KeyB']);
});

test('fullscreen and spectateNext ride INPUT_ACTION like the other ui actions; F alone never toggles fullscreen', () => {
  const h = harness({ settings: { bindings: { fullscreen: ['KeyB'] } } });
  h.lock();
  h.key('KeyF');
  assert.deepEqual(h.actions.filter((a) => a.startsWith('fullscreen')), [], 'F is tactical only, never fullscreen');
  assert.equal(h.input.getButtons() & BUTTON.TACTICAL, BUTTON.TACTICAL, 'F still throws the tactical');
  h.up('KeyF');
  h.key('KeyB');
  assert.ok(h.actions.includes('fullscreen:true'), 'the bound fullscreen key emits the action');
  h.up('KeyB');
  h.key('KeyN');
  assert.ok(h.actions.includes('spectateNext:true'), 'the default spectateNext key emits the action');
});

test('inspect: combat action on KeyI by default, routed like loadout, never a sim bit', () => {
  const d = defaultBindings();
  assert.deepEqual(d.inspect, ['KeyI', 'KeyY'], 'KeyI/KeyY are free in DEFAULT_BINDINGS and are inspect\'s defaults');
  assert.deepEqual(bindingConflicts(d), {}, 'no conflict: the disjoint-defaults pin still holds');
  const def = ACTION_IDS.includes('inspect');
  assert.equal(def, true, 'inspect is in ACTION_IDS');
  const h = harness();
  h.lock();
  h.key('KeyI');
  assert.ok(h.actions.includes('inspect:true'), 'the inspect key emits INPUT_ACTION');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'inspect itself carries no BUTTON bit');
  assert.equal(h.input.getButtons(), 0, 'and no other bit either: the server never sees inspect');
  // A profile saved before inspect existed gets KeyI only while it is free.
  assert.deepEqual(cleanBindings({ weapon1: ['Digit1'] }).inspect, ['KeyI', 'KeyY'], 'a profile from before inspect gets both defaults while they are free');
  assert.deepEqual(cleanBindings({ reload: ['KeyI'] }).inspect, [], 'KeyI already taken: inspect stays unbound, never a silent conflict');
  assert.deepEqual(cleanBindings({ inspect: [] }).inspect, [], 'the player\'s own empty list is kept');
});

test('inspect: fire is suppressed while inspecting (the cancelling press does not shoot), ADS cancels and aims', () => {
  const h = harness();
  const vm = {
    inspecting: true,
    cancels: 0,
    isInspecting() { return this.inspecting; },
    cancelInspect() { this.cancels++; this.inspecting = false; },
  };
  h.ctx.viewmodel = vm;
  h.lock();
  // Holding fire through the inspect: no FIRE bit reaches a cmd.
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(vm.cancels, 1, 'the fire press cancels the inspect');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'the cancelling press is swallowed, not a shot');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'still held: still no shot until re-pressed');
  h.win.fire('mouseup', { button: 0 });
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE, 'a fresh press after the cancel fires normally');
  h.win.fire('mouseup', { button: 0 });
  // ADS also cancels, and the aim itself goes through.
  vm.inspecting = true;
  h.win.fire('mousedown', { button: 2, target: h.canvas });
  assert.equal(vm.inspecting, false, 'the ADS press cancels the inspect');
  assert.equal(h.input.getButtons() & BUTTON.ADS, BUTTON.ADS, 'aiming still works on that press');
  h.win.fire('mouseup', { button: 2 });
});

test('fullscreen rides the fullscreen action, never a hardcoded key: F asks nothing, the action toggles it', async () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const h = harness();
  h.doc.documentElement = { requestFullscreen: async () => { h.doc.asked++; h.doc.fullscreenElement = h.doc.documentElement; } };
  h.doc.exitFullscreen = async () => { h.doc.fullscreenElement = null; };
  h.doc.asked = 0;
  const fs = wireFullscreen({ events: h.events, settings: h.ctx.settings, doc: h.doc });
  h.lock();
  h.key('KeyF');
  await tick();
  assert.equal(h.doc.asked, 0, 'F is the tactical only: the browser is never asked to go fullscreen');
  assert.equal(h.actions.filter((a) => a.startsWith('fullscreen')).length, 0, 'F emits no fullscreen action');
  assert.equal(h.input.getButtons() & BUTTON.TACTICAL, BUTTON.TACTICAL, 'F still throws the tactical');
  h.up('KeyF');
  // The action (never a key of its own) drives the request: fullscreen toggles on, then off.
  h.events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: true });
  await tick();
  assert.equal(h.doc.asked, 1, 'the fullscreen action asked the browser');
  assert.equal(fs.isOn(), true);
  h.key('KeyF');
  await tick();
  assert.equal(fs.isOn(), true, 'F does not toggle it back');
  h.up('KeyF');
  h.events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: true });
  await tick();
  assert.equal(fs.isOn(), false, 'the action pressed again leaves fullscreen');
  fs.dispose();
});

test('a portal that owns fullscreen (CrazyGames) is never asked and never told to bind a key', async () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const toasts = [];
  const h = harness();
  h.doc.documentElement = { requestFullscreen: async () => { h.doc.asked++; h.doc.fullscreenElement = h.doc.documentElement; } };
  h.doc.exitFullscreen = async () => { h.doc.fullscreenElement = null; };
  h.doc.asked = 0;
  h.events.on(EV.TOAST, (p) => toasts.push(p));
  const fs = wireFullscreen({ events: h.events, settings: h.ctx.settings, doc: h.doc, portal: { name: 'crazygames' } });
  // The match-start ask rides the click that starts the match: on the portal it is the portal's ask, not the game's.
  h.events.emit(EV.UI_QUICK_PLAY);
  h.events.emit(EV.UI_START_MATCH);
  await tick();
  assert.equal(h.doc.asked, 0, 'CrazyGames provides fullscreen itself (PORTALS: no game-requested fullscreen): the game never asks there');
  // The live hint tells the player to bind a key the portal ignores: on the portal it is a contradiction, never said.
  h.events.emit(EV.APP_STATE, { state: 'live' });
  await tick();
  assert.deepEqual(toasts, [], 'and never toasts the bind hint');
  // The control: off the portal, the same events ask and toast exactly as before. The ask is refused
  // (the browser said no): the page stays windowed, so the live hint is the honest case it exists for.
  const h2 = harness();
  h2.doc.documentElement = { requestFullscreen: async () => { h2.doc.asked++; } };
  h2.doc.asked = 0;
  h2.events.on(EV.TOAST, (p) => toasts.push(p));
  const fs2 = wireFullscreen({ events: h2.events, settings: h2.ctx.settings, doc: h2.doc });
  h2.events.emit(EV.UI_QUICK_PLAY);
  await tick();
  assert.equal(h2.doc.asked, 1, 'off the portal, the match-start ask still rides the click');
  h2.events.emit(EV.APP_STATE, { state: 'live' });
  await tick();
  assert.equal(toasts.length, 1, 'and the live hint still says the bind once');
  fs.dispose();
  fs2.dispose();
});

test('cycleSlot wraps', () => {
  assert.equal(cycleSlot(0, 1, 2), 1);
  assert.equal(cycleSlot(1, 1, 2), 0);
  assert.equal(cycleSlot(0, -1, 2), 1);
  assert.equal(cycleSlot(0, -1, 3), 2);
});

// -------------------------------------------------------------------- lean ---
const LEAN_L = BUTTON.LEAN_LEFT;
const LEAN_R = BUTTON.LEAN_RIGHT;
const LEANS = LEAN_L | LEAN_R;

test('lean: Q and E hold the lean bits, X is swap', () => {
  const d = defaultBindings();
  assert.deepEqual([d.leanLeft, d.leanRight, d.swap], [['KeyQ'], ['KeyE'], ['KeyX']]);
  const h = harness();
  h.lock();
  const rows = h.input.getBindings();
  const row = (action) => rows.find((r) => r.action === action);
  assert.deepEqual([row('leanLeft').label, row('leanLeft').group, row('leanLeft').keys], ['Lean left', 'move', ['Q']]);
  assert.deepEqual([row('leanRight').label, row('leanRight').keys], ['Lean right', ['E']]);
  h.key('KeyQ');
  assert.equal(h.input.getButtons() & LEANS, LEAN_L, 'Q held: lean left');
  assert.equal(h.input.getButtons() & LEANS, LEAN_L, 'held, it stays');
  h.up('KeyQ');
  assert.equal(h.input.getButtons() & LEANS, 0, 'let go: no lean');
  h.key('KeyE');
  assert.equal(h.input.getButtons() & LEANS, LEAN_R, 'E held: lean right');
  h.up('KeyE');
  h.key('Digit2');
  h.up('Digit2');
  h.key('KeyX');
  h.up('KeyX');
  assert.equal(h.input.getDesiredSlot(), 0, 'X goes back to the weapon before');
});

test('lean toggle: a press latches a side, the same key comes back, the other switches; sprint, death and leaving game mode clear it, a jump does not', () => {
  const h = harness({ settings: { leanToggle: true } });
  h.lock();
  const tap = (code) => {
    h.key(code);
    h.up(code);
  };
  const lean = () => h.input.getButtons() & LEANS;
  tap('KeyQ');
  assert.deepEqual([lean(), lean()], [LEAN_L, LEAN_L], 'latched after the release');
  tap('KeyQ');
  assert.equal(lean(), 0, 'the same key comes back to the centre');
  tap('KeyQ');
  tap('KeyE');
  assert.deepEqual([lean(), lean()], [LEAN_R, LEAN_R], 'the other key switches sides');
  // A key held down in toggle mode adds nothing: the latch decides.
  h.key('KeyQ');
  assert.equal(lean(), LEAN_L, 'Q pressed and held: switched to the left');
  h.input.getButtons();
  assert.equal(lean(), LEAN_L);
  h.up('KeyQ');
  assert.equal(lean(), LEAN_L, 'let go: still latched');
  h.key('ShiftLeft');
  assert.equal(lean(), 0, 'a sprint press clears it');
  h.up('ShiftLeft');
  tap('KeyE');
  assert.equal(lean(), LEAN_R);
  h.events.emit(EV.LOCAL_DIED, {});
  assert.equal(lean(), 0, 'death clears it');
  tap('KeyE');
  assert.equal(lean(), LEAN_R);
  h.events.emit(EV.UI_PANEL_CHANGED, { blocking: true });
  assert.equal(h.input.getMode(), 'ui');
  h.events.emit(EV.UI_PANEL_CHANGED, { blocking: false });
  h.lock();
  assert.equal(h.input.getMode(), 'game');
  assert.equal(lean(), 0, 'leaving game mode clears it');
  tap('KeyE');
  tap('Space');
  assert.deepEqual([lean(), lean()], [LEAN_R, LEAN_R], 'a jump keeps it');
});

test('lean and sprint: a lean press ends tap-sprint and a pending tactical request', () => {
  const h = harness();
  h.lock();
  h.key('KeyW');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  assert.ok(h.input.getButtons() & BUTTON.SPRINT, 'tap-sprint on');
  h.key('ShiftLeft');
  h.up('ShiftLeft');
  assert.ok(h.input.getButtons() & BUTTON.TAC_SPRINT, 'a tactical request pending');
  h.key('KeyQ');
  const b = h.input.getButtons();
  assert.equal(b & (BUTTON.SPRINT | BUTTON.TAC_SPRINT), 0, 'the lean press ends both');
  assert.equal(b & LEANS, LEAN_L);
  h.up('KeyQ');
  assert.equal(h.input.getButtons() & BUTTON.SPRINT, 0, 'and the sprint stays off');
});

test('lean is free: a press always leans, whatever the game module has, and no lock hint exists', () => {
  // A game that still answered an old access question is not asked: peek & fire is free (2026-11-20).
  const h = harness({ game: { canLean: () => false } });
  h.lock();
  h.key('KeyQ');
  assert.equal(h.input.getButtons() & LEANS, LEAN_L, 'held: leans');
  h.up('KeyQ');
  assert.equal('LEAN_LOCKED' in EV, false);
  const t = harness({ settings: { leanToggle: true }, game: { canLean: () => false } });
  t.lock();
  t.key('KeyE');
  t.up('KeyE');
  assert.deepEqual([t.input.getButtons() & LEANS, t.input.getButtons() & LEANS], [LEAN_R, LEAN_R], 'toggle: latched');
});

test('stored bindings from before lean: swap leaves Q only when it was the old default and X is free; the leans take Q and E unless taken', () => {
  const rows = [
    [{ swap: ['KeyQ'] }, ['KeyX'], ['KeyQ'], ['KeyE']],
    [{ swap: ['KeyQ', 'Wheel'] }, ['KeyX'], ['KeyQ'], ['KeyE']],
    [{ swap: ['KeyG'], lethal: ['KeyH'] }, ['KeyG'], ['KeyQ'], ['KeyE']],
    [{ swap: ['KeyQ'], melee: ['KeyX'] }, ['KeyQ'], [], ['KeyE']],
    [{ swap: ['KeyQ'], reload: ['KeyR', 'KeyE'] }, ['KeyX'], ['KeyQ'], []],
    [{ leanLeft: [], swap: ['KeyQ'] }, ['KeyQ'], [], ['KeyE']],
  ];
  for (const [stored, swap, leanLeft, leanRight] of rows) {
    const m = cleanBindings(stored);
    assert.deepEqual([m.swap, m.leanLeft, m.leanRight], [swap, leanLeft, leanRight], JSON.stringify(stored));
    assert.deepEqual(cleanBindings(m), m, `${JSON.stringify(stored)}: a second pass changes nothing`);
  }
  // A full profile saved before lean (the old defaults) moves swap to X and gets Q / E, with no conflict.
  const old = defaultBindings();
  delete old.leanLeft;
  delete old.leanRight;
  old.swap = ['KeyQ'];
  const m = cleanBindings(old);
  assert.deepEqual([m.swap, m.leanLeft, m.leanRight], [['KeyX'], ['KeyQ'], ['KeyE']]);
  assert.deepEqual(bindingConflicts(m), {});
});

test('zoom: the wheel zooms while scoped and keeps the weapon; otherwise it switches as before', () => {
  const wheel = (h, deltaY) => h.canvas.fire('wheel', { deltaY, target: h.canvas });
  const zoomHarness = (scoped) => {
    const asked = [];
    const h = harness({ game: { stepScopeZoom: (d) => (asked.push(d), scoped) } });
    h.lock();
    return { h, asked };
  };
  let z = zoomHarness(true);
  wheel(z.h, -120);
  assert.deepEqual(z.asked, [1]);
  assert.equal(z.h.input.getDesiredSlot(), 0, 'scoped wheel up zooms in and keeps the weapon');
  z = zoomHarness(true);
  wheel(z.h, 120);
  assert.deepEqual(z.asked, [-1]);
  assert.equal(z.h.input.getDesiredSlot(), 0, 'scoped wheel down zooms out and keeps the weapon');
  z = zoomHarness(false);
  wheel(z.h, -120);
  assert.deepEqual(z.asked, [1]);
  assert.equal(z.h.input.getDesiredSlot(), KNIFE_SLOT, 'not scoped: previous weapon as before');
  const bare = harness();
  bare.lock();
  wheel(bare, 120);
  assert.equal(bare.input.getDesiredSlot(), 1, 'no ctx.game: next weapon, nothing throws');
  z = zoomHarness(true);
  z.h.input.setBinding('zoomIn', 1, 'KeyZ');
  z.h.key('KeyZ');
  assert.deepEqual(z.asked, [1], 'a key bound to zoom in asks the same way');
});

test('zoom defaults share the wheel with weapon cycling without a warning', () => {
  const d = defaultBindings();
  assert.deepEqual([d.zoomIn, d.zoomOut], [['WheelUp'], ['WheelDown']]);
  assert.deepEqual(bindingConflicts(d), {});
  const b = defaultBindings();
  b.jump = ['WheelUp'];
  assert.deepEqual(bindingConflicts(b), { jump: ['prevWeapon', 'zoomIn'], prevWeapon: ['jump'], zoomIn: ['jump'] });
});

test('stored bindings from before zoom: the wheel, unless the wheel already does something else', () => {
  const cases = [
    [{ nextWeapon: ['WheelDown'], prevWeapon: ['WheelUp'] }, ['WheelUp'], ['WheelDown']],
    [{ jump: ['Space', 'Wheel'] }, [], []],
    [{ reload: ['KeyR', 'WheelUp'] }, [], ['WheelDown']],
    [{ zoomIn: [] }, [], undefined],
  ];
  for (const [stored, zin, zout] of cases) {
    const c = cleanBindings(stored);
    assert.deepEqual(c.zoomIn, zin, JSON.stringify(stored));
    if (zout) assert.deepEqual(c.zoomOut, zout, JSON.stringify(stored));
    assert.deepEqual(cleanBindings(c), c, 'a second pass changes nothing');
  }
});

test('zoom dispatch: a zoom that is taken skips the slot actions on the same key, mouse button or wheel, and nothing else', () => {
  const scoped = (result = true) => {
    const asked = [];
    const h = harness({ game: { stepScopeZoom: (d) => (asked.push(d), result) } });
    h.lock();
    return { h, asked };
  };
  // mousedown: Mouse3 zoomIn + weapon1
  let z = scoped();
  z.h.input.setBinding('zoomIn', 1, 'Mouse3');
  z.h.input.setBinding('weapon1', 1, 'Mouse3');
  z.h.input.setDesiredSlot(1);
  z.h.win.fire('mousedown', { button: 3, target: z.h.canvas });
  assert.deepEqual(z.asked, [1]);
  assert.equal(z.h.input.getDesiredSlot(), 1, 'the mouse button zoomed and did not draw the primary');
  // keydown: KeyZ zoomIn + weapon2
  z = scoped();
  z.h.input.setBinding('zoomIn', 1, 'KeyZ');
  z.h.input.setBinding('weapon2', 1, 'KeyZ');
  z.h.key('KeyZ');
  assert.deepEqual(z.asked, [1]);
  assert.equal(z.h.input.getDesiredSlot(), 0, 'the key zoomed and did not draw the sidearm');
  // Not taken: the slot action fires.
  z = scoped(false);
  z.h.input.setBinding('zoomIn', 1, 'KeyZ');
  z.h.input.setBinding('weapon2', 1, 'KeyZ');
  z.h.key('KeyZ');
  assert.equal(z.h.input.getDesiredSlot(), 1, 'a zoom that is not taken leaves the key to the weapon');
  // A non-slot action on a zoomed code still fires.
  z = scoped();
  z.h.input.setBinding('zoomIn', 1, 'KeyZ');
  z.h.input.setBinding('reload', 1, 'KeyZ');
  z.h.key('KeyZ');
  assert.equal(z.h.input.getButtons() & BUTTON.RELOAD, BUTTON.RELOAD, 'reload still fires');
  assert.equal(z.h.input.getDesiredSlot(), 0);
  // Only a true taken-press counts: a truthy non-boolean does not skip the slot actions.
  for (const truthy of [1, 'yes', {}]) {
    z = scoped(truthy);
    z.h.input.setBinding('zoomIn', 1, 'KeyZ');
    z.h.input.setBinding('weapon2', 1, 'KeyZ');
    z.h.key('KeyZ');
    assert.equal(z.h.input.getDesiredSlot(), 1, `stepScopeZoom returning ${JSON.stringify(truthy)} is not a taken press`);
  }
});

test('touch movement, look and actions enter the same predicted BUTTON and look path', () => {
  const h = harness({ touch: true, settings: { touchSensitivity: 1.5 } });
  h.input.update({});
  assert.equal(h.input.getMode(), 'ui', 'touch is available, and a touch makes it the last-used device');
  h.input.setTouchMove(-0.8, -0.95, true);
  assert.equal(h.input.getMode(), 'game');
  h.input.setTouchButton('fire', true, 1);
  h.input.setTouchButton('tactical', true, 2);
  assert.equal(h.input.getButtons(), BUTTON.FORWARD | BUTTON.LEFT | BUTTON.SPRINT | BUTTON.FIRE | BUTTON.TACTICAL);
  h.input.addTouchLook(8, -4);
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 12, dy: -6, mouseDx: 0, mouseDy: 0 });
  h.input.setTouchButton('fire', false, 1);
  h.input.setTouchMove(0, 0, false);
  assert.equal(h.input.getButtons() & (BUTTON.FORWARD | BUTTON.LEFT | BUTTON.SPRINT | BUTTON.FIRE), 0);
});

test('look deltas remember which part was the mouse, so the mouse sensitivity never scales touch or pad (CRITIQUE 10.1)', () => {
  // Mouse: every count is mouse.
  const m = harness();
  m.lock();
  m.doc.fire('mousemove', { movementX: 12, movementY: -6 });
  assert.deepEqual(m.input.consumeLook({ dx: 0, dy: 0 }), { dx: 12, dy: -6, mouseDx: 12, mouseDy: -6 });
  assert.deepEqual(m.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 }, 'and the tag resets with the deltas');
  // Touch: the drag is look, but none of it is mouse.
  const t = harness({ touch: true, settings: { touchSensitivity: 1.5 } });
  t.input.update({});
  t.input.setTouchMove(-0.8, -0.95, true);
  t.input.addTouchLook(8, -4);
  assert.deepEqual(t.input.consumeLook({ dx: 0, dy: 0 }), { dx: 12, dy: -6, mouseDx: 0, mouseDy: 0 });
  // Gamepad: the right stick is look, but none of it is mouse.
  const p = harness({ settings: { gamepadSensitivity: 1 } });
  const pad = standardPad({ down: [7], axes: [0, 0, 1, 0] });
  p.win.navigator.getGamepads = () => [pad];
  p.input.update({ dt: 1 / 60 });
  assert.equal(p.input.getMode(), 'game');
  const look = p.input.consumeLook({ dx: 0, dy: 0 });
  assert.ok(look.dx > 0, `the stick looks (${look.dx})`);
  assert.equal(look.mouseDx, 0, 'and none of it is mouse');
  assert.equal(look.mouseDy, 0);
});

test('coarse pointer enables touch controls and touch=0 forces them off', () => {
  const coarse = harness({ coarsePointer: true });
  coarse.input.update({});
  assert.equal(coarse.input.isTouchEnabled(), true);
  assert.equal(coarse.input.getMode(), 'ui', 'a coarse pointer does not take the mouse until a touch');
  coarse.input.setTouchButton('fire', true, 1);
  assert.equal(coarse.input.getMode(), 'game');
  const forcedOff = harness({ coarsePointer: true, touch: false });
  forcedOff.input.update({});
  assert.equal(forcedOff.input.isTouchEnabled(), false);
  assert.equal(forcedOff.input.getMode(), 'ui');
  forcedOff.input.setTouchButton('fire', true, 1);
  assert.equal(forcedOff.input.getMode(), 'ui', 'touch=0 never lets a touch take the pointer');
});

test('a connected gamepad feeds held bits, weapon swap, scoreboard edges and pause', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const down = new Set([0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const pad = {
    index: 0, connected: true, mapping: 'standard', axes: [-0.8, -0.8, 0.55, -0.4],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.has(i), value: down.has(i) ? 1 : 0 })),
  };
  h.win.navigator.getGamepads = () => [pad];
  h.win.fire('gamepadconnected', { gamepad: { index: 0 } });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getDesiredSlot(), 1, 'Y swaps to the previous weapon');
  assert.equal(h.input.getButtons(),
    BUTTON.FORWARD | BUTTON.LEFT | BUTTON.JUMP | BUTTON.ADS | BUTTON.RELOAD | BUTTON.SPRINT |
      BUTTON.FIRE | BUTTON.MELEE | BUTTON.LETHAL | BUTTON.TACTICAL | BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT);
  const look = h.input.consumeLook({ dx: 0, dy: 0 });
  // Radial deadzone on (0.55, -0.4), then the same dt * 900 * sensitivity the poll applies.
  const mag = Math.hypot(0.55, 0.4);
  const scaled = ((mag - 0.12) / 0.88) ** 2;
  const k = scaled / mag;
  assert.ok(Math.abs(look.dx - 0.55 * k * 15) < 1e-9, `look dx ${look.dx}`);
  assert.ok(Math.abs(look.dy - -0.4 * k * 15) < 1e-9, `look dy ${look.dy}`);
  assert.ok(h.input.isDown('scoreboard'));
  // Back(8)+Y(3) held together is the loadout chord (b1081a7b): its edge rides along.
  assert.deepEqual(h.actions, ['scoreboard:true', 'pause:true', 'interact:true', 'loadout:true', 'chat_all:true', 'chat_team:true']);
  down.delete(8);
  down.delete(9);
  pad.buttons = pad.buttons.map((button, i) => ({ pressed: down.has(i), value: down.has(i) ? 1 : 0 }));
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.isDown('scoreboard'), false);
  assert.deepEqual(h.actions, ['scoreboard:true', 'pause:true', 'interact:true', 'loadout:true', 'chat_all:true', 'chat_team:true', 'scoreboard:false']);
});

test('pad interact and chat moved off button 16 onto Back chords; existing pad actions unchanged (CRITIQUE 10.2)', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const pad = standardPad({ down: [16] });
  h.win.navigator.getGamepads = () => [pad];
  h.win.fire('gamepadconnected', { gamepad: { index: 0 } });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.deepEqual(h.actions, [], 'button 16 (home) drives nothing: no interact, no chat');
  assert.equal(h.input.isDown('interact'), false);
  // Same-mechanism chords on Back: interact and chat, each co-firing Back's held scoreboard
  // exactly as the loadout chord always has.
  pad.buttons[16] = { pressed: false, value: 0 };
  pad.buttons[8] = { pressed: true, value: 1 };
  pad.buttons[10] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('interact:true'), 'Back+L3 emits interact');
  assert.equal(h.input.isDown('interact'), true, 'and it is held while the chord is held');
  pad.buttons[10] = { pressed: false, value: 0 };
  pad.buttons[12] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('chat_all:true'), 'Back+D-pad up emits chat_all');
  assert.ok(h.actions.includes('scoreboard:true'), 'Back alone (held for the chords) still shows the scoreboard');
  assert.equal(h.input.isDown('interact'), false, 'releasing L3 releases interact');
  // The partner buttons keep their own actions: L3 alone sprints, D-pad up alone throws the lethal,
  // and Back+Y is still the loadout chord.
  pad.buttons[8] = { pressed: false, value: 0 };
  pad.buttons[12] = { pressed: false, value: 0 };
  pad.buttons[10] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.input.getButtons() & BUTTON.SPRINT, 'L3 alone: sprint');
  pad.buttons[10] = { pressed: false, value: 0 };
  pad.buttons[12] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.input.getButtons() & BUTTON.LETHAL, 'D-pad up alone: lethal');
  pad.buttons[12] = { pressed: false, value: 0 };
  pad.buttons[8] = { pressed: true, value: 1 };
  pad.buttons[3] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('loadout:true'), 'Back+Y still opens loadout');
});

test('pad team chat and voice ride Back chords (DS351): Back+D-pad down chat_team, held Back+D-pad left voice PTT; partners, button 16 and the old chords unchanged', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const pad = standardPad({ down: [16] });
  h.win.navigator.getGamepads = () => [pad];
  h.win.fire('gamepadconnected', { gamepad: { index: 0 } });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.deepEqual(h.actions, [], 'button 16 (home) still drives nothing: no chat_team, no voice');
  // Back+D-pad down: chat_team edge; the partner keeps TACTICAL and Back keeps the scoreboard.
  pad.buttons[16] = { pressed: false, value: 0 };
  pad.buttons[8] = { pressed: true, value: 1 };
  pad.buttons[13] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('chat_team:true'), 'Back+D-pad down emits chat_team');
  assert.ok(h.actions.includes('scoreboard:true'), 'Back still shows the scoreboard under the chord');
  assert.ok(h.input.getButtons() & BUTTON.TACTICAL, 'partner keeps its own action: D-pad down is TACTICAL, co-fired here');
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.actions.filter((a) => a === 'chat_team:true').length, 1, 'held: one press, not a stream');
  // Voice: Back+D-pad left held is a push-to-talk level: voice:true once while held, voice:false on release.
  pad.buttons[13] = { pressed: false, value: 0 };
  pad.buttons[14] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('voice:true'), 'Back+D-pad left opens push-to-talk');
  assert.equal(h.input.isDown('voice'), true, 'voice reads held while the chord is held');
  assert.ok(h.actions.includes('spectateNext:true'), 'partner co-fires spectateNext once (its consumer ignores it while alive)');
  h.input.update({ dt: 1 / 60 });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.actions.filter((a) => a === 'voice:true').length, 1, 'the held chord does not re-press push-to-talk');
  assert.equal(h.actions.filter((a) => a === 'spectateNext:true').length, 1, 'nor repeat the partner action');
  pad.buttons[14] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.deepEqual(h.actions.filter((a) => a === 'voice:false'), ['voice:false'], 'releasing the chord releases push-to-talk');
  assert.equal(h.input.isDown('voice'), false);
  // Partners alone keep their own actions and fire neither chord action.
  pad.buttons[8] = { pressed: false, value: 0 };
  pad.buttons[13] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.input.getButtons() & BUTTON.TACTICAL, 'D-pad down alone: tactical');
  assert.equal(h.actions.filter((a) => a === 'chat_team:true').length, 1, 'no new chat_team without Back');
  pad.buttons[13] = { pressed: false, value: 0 };
  pad.buttons[14] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.actions.filter((a) => a === 'spectateNext:true').length, 2, 'D-pad left alone: spectateNext still fires');
  assert.equal(h.actions.filter((a) => a === 'voice:true').length, 1, 'and no push-to-talk without Back');
  // The DS323 chords are unchanged.
  pad.buttons[14] = { pressed: false, value: 0 };
  pad.buttons[8] = { pressed: true, value: 1 };
  pad.buttons[10] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('interact:true'), 'Back+L3 interact unchanged');
  pad.buttons[10] = { pressed: false, value: 0 };
  pad.buttons[3] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.ok(h.actions.includes('loadout:true'), 'Back+Y loadout unchanged');
});

test('gamepad D-pad left rides spectateNext like the key does (and releases cleanly)', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const pad = {
    index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 14, value: i === 14 ? 1 : 0 })),
  };
  h.win.navigator.getGamepads = () => [pad];
  h.win.fire('gamepadconnected', { gamepad: { index: 0 } });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.ok(h.actions.includes('spectateNext:true'), 'D-pad left emits the spectateNext action');
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.actions.filter((a) => a === 'spectateNext:true').length, 1, 'held: one press, not a stream');
  pad.buttons = pad.buttons.map((b, i) => ({ pressed: false, value: 0 }));
  h.input.update({ dt: 1 / 60 });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.isDown('spectateNext'), false, 'released cleanly');
  pad.buttons = pad.buttons.map((b, i) => ({ pressed: i === 14, value: i === 14 ? 1 : 0 }));
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.actions.filter((a) => a === 'spectateNext:true').length, 2, 'a second press cycles again');
});

test('a gamepad button press activates input even if connection notification was missed', () => {
  const h = harness();
  h.win.navigator.getGamepads = () => [{
    index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 7, value: i === 7 ? 1 : 0 })),
  }];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE);
});

/** A standard pad. `down` is the button indexes that are held. */
function standardPad({ index = 0, axes = [0, 0, 0, 0], down = [], mapping = 'standard', connected = true } = {}) {
  const held = new Set(down);
  return {
    index, mapping, connected, axes: axes.slice(),
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.has(i), value: held.has(i) ? 1 : 0 })),
  };
}

test('a gamepad press yields to the mouse: Esc, Resume, then a canvas click locks and look works', () => {
  const h = harness();
  const pad = standardPad({ down: [7] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game', 'the trigger makes the gamepad the last-used device');
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game', 'releasing the button leaves the gamepad in charge');
  h.key('Escape');
  assert.ok(h.actions.includes('pause:true'), 'Esc still opens pause from an unlocked gamepad match');
  assert.equal(h.input.getMode(), 'ui', 'the key hands the match back to the mouse');
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  assert.equal(h.canvas.requests, 1, 'Resume asks for the pointer lock again');
  h.doc.fire('pointerlockerror'); // the browser said no (one press, one request: the next press asks anew)
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.canvas.requests, 2, 'the canvas click asks for the lock');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'that click is not a shot');
  h.lock();
  h.doc.fire('mousemove', { movementX: 4, movementY: -3 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 4, dy: -3, mouseDx: 4, mouseDy: -3 });
});

test('connecting a pad does nothing until a button or a stick passes the engage threshold', () => {
  const h = harness();
  h.win.navigator.getGamepads = () => [standardPad()];
  h.win.fire('gamepadconnected', { gamepad: { index: 0, mapping: 'standard' } });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'ui');
  // 0.4 is past the 0.12 look deadzone and short of the 0.5 switch threshold.
  h.win.navigator.getGamepads = () => [standardPad({ axes: [0, 0, 0.4, 0] })];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'ui', 'a stick inside 0.5 does not make the gamepad the device');
  h.win.navigator.getGamepads = () => [standardPad({ axes: [0.3, 0.3, 0, 0] })];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'ui', 'the engage check is radial, and 0.3/0.3 is still inside 0.5');
  h.win.navigator.getGamepads = () => [standardPad({ axes: [0.4, 0.4, 0, 0] })];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game', 'a stick past 0.5 makes the gamepad the device');
});

test('a stick resting outside the look deadzone does not take the device back from the mouse', () => withClock(({ advance }) => {
  const h = harness();
  h.lock();
  h.win.navigator.getGamepads = () => [standardPad({ axes: [0, 0, 0.15, 0] })];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game', 'the lock is still held');
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 }, '0.15 does not look while the mouse is the device');
  // The browser ate Esc. No keydown. The resting stick must not steal Resume.
  h.doc.pointerLockElement = null;
  h.doc.fire('pointerlockchange');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.input.update({ dt: 1 / 60 });
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  const before = h.canvas.requests;
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  advance(LOCK_COOLDOWN_MS); // the browser's exit cooldown (7.7)
  assert.equal(h.canvas.requests - before, 1, 'Resume still asks for the pointer lock');
}));

test('once a pad is the device, look still uses the 0.12 deadzone', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const pad = standardPad({ down: [7], axes: [0, 0, 0.15, 0] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  const look = h.input.consumeLook({ dx: 0, dy: 0 });
  assert.ok(look.dx > 0, `a right stick at 0.15 still looks (${look.dx})`);
});

test('the look deadzone comes from settings: 0.15 rests inside a 0.2 look deadzone', () => {
  const h = harness({ settings: { gamepadSensitivity: 1, gamepadDeadzoneLook: 0.2 } });
  const pad = standardPad({ down: [7], axes: [0, 0, 0.15, 0] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 }, 'the stick is still');
});

test('the move deadzone comes from settings: 0.25 sets no movement bit inside a 0.3 deadzone', () => {
  const pad = standardPad({ down: [7], axes: [0.25, 0, 0, 0] });
  const wide = harness({ settings: { gamepadDeadzoneMove: 0.3 } });
  wide.win.navigator.getGamepads = () => [pad];
  wide.input.update({ dt: 1 / 60 });
  assert.equal(wide.input.getMode(), 'game');
  assert.equal(wide.input.getButtons() & BUTTON.RIGHT, 0, 'inside the deadzone');
  const dflt = harness();
  dflt.win.navigator.getGamepads = () => [pad];
  dflt.input.update({ dt: 1 / 60 });
  assert.equal(dflt.input.getButtons() & BUTTON.RIGHT, BUTTON.RIGHT, 'the default 0.18 still moves');
});

test('a pad used in the menu does not jump or crouch until that button is released', () => {
  const h = harness();
  const resume = {
    clicks: 0,
    matches: (sel) => sel === 'button',
    click() {
      this.clicks++;
      h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    },
  };
  h.doc.activeElement = resume;
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  const pad = standardPad({ down: [0] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(resume.clicks, 1, 'A clicks the focused button');
  assert.equal(h.input.getButtons() & BUTTON.JUMP, 0);
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getButtons() & BUTTON.JUMP, 0, 'A is still the press that clicked Resume');
  pad.buttons[0] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.JUMP, 0);
  pad.buttons[0] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.JUMP, BUTTON.JUMP, 'a new press jumps');

  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  const menu = {
    matches: () => false,
    dispatchEvent(e) {
      if (e.key === 'Escape') h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    },
  };
  h.doc.activeElement = menu;
  h.win.KeyboardEvent = function KeyboardEvent(type, init) { Object.assign(this, init || {}); };
  pad.buttons[0] = { pressed: false, value: 0 };
  pad.buttons[1] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getButtons() & BUTTON.CROUCH, 0, 'B is still the press that left the menu');
  pad.buttons[1] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  pad.buttons[1] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.CROUCH, BUTTON.CROUCH);
});

test('in a shell screen the bumpers page: LB sends PageUp, RB PageDown, once a press (the Match report\'s tabs), never a lean there', () => {
  const h = harness();
  h.ctx.app.state = 'postmatch';
  const keys = [];
  h.doc.activeElement = { matches: () => false, dispatchEvent(e) { keys.push(e.key); } };
  h.win.KeyboardEvent = function KeyboardEvent(type, init) { Object.assign(this, init || {}); };
  const pad = standardPad({ down: [5] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'ui');
  assert.deepEqual(keys, ['PageDown'], 'RB');
  h.input.update({ dt: 1 / 60 });
  assert.deepEqual(keys, ['PageDown'], 'held: once');
  pad.buttons[5] = { pressed: false, value: 0 };
  pad.buttons[4] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.deepEqual(keys, ['PageDown', 'PageUp'], 'LB');
  h.input.update({ dt: 1 / 60 });
  assert.deepEqual(keys, ['PageDown', 'PageUp'], 'LB held: once');
  assert.equal(h.input.getButtons() & (BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT), 0, 'no lean in a menu');
});

test('a mouse click hands a locked pad back when the browser ate Esc', () => withClock(({ advance }) => {
  const h = harness();
  const pad = standardPad({ down: [7] });
  h.win.navigator.getGamepads = () => [pad];
  h.lock();
  h.input.update({ dt: 1 / 60 });
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  // Esc dropped the lock. The key never reached the page, so only the mouse can hand it back.
  h.doc.pointerLockElement = null;
  h.doc.fire('pointerlockchange');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.input.update({ dt: 1 / 60 });
  h.win.fire('mousedown', { button: 0, target: { tagName: 'BUTTON' } });
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  const before = h.canvas.requests;
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  advance(LOCK_COOLDOWN_MS); // the browser's exit cooldown (7.7)
  assert.equal(h.canvas.requests - before, 1, 'Resume asks for the lock after the click');
  h.lock();
  h.doc.fire('mousemove', { movementX: 9, movementY: -2 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 9, dy: -2, mouseDx: 9, mouseDy: -2 });
}));

test('a mouse move hands a locked pad back when the browser ate Esc', () => withClock(({ advance }) => {
  const h = harness();
  const pad = standardPad({ down: [7] });
  h.win.navigator.getGamepads = () => [pad];
  h.lock();
  h.input.update({ dt: 1 / 60 });
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  // Still locked: the mouse looks, and that movement is what takes the device back.
  h.doc.fire('mousemove', { movementX: 6, movementY: 1 });
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 6, dy: 1, mouseDx: 6, mouseDy: 1 });
  h.doc.pointerLockElement = null;
  h.doc.fire('pointerlockchange');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.input.update({ dt: 1 / 60 });
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  const before = h.canvas.requests;
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  advance(LOCK_COOLDOWN_MS); // the browser's exit cooldown (7.7)
  assert.equal(h.canvas.requests - before, 1, 'Resume asks for the lock after the move');
}));

test('buttons held when an ad ends wait for a release', () => {
  const h = harness();
  h.lock();
  const pad = standardPad();
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  h.input.setBlocked(true);
  pad.buttons[0] = { pressed: true, value: 1 };
  pad.buttons[9] = { pressed: true, value: 1 };
  pad.buttons[12] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  h.input.update({ dt: 1 / 60 });
  h.input.setBlocked(false);
  h.input.update({ dt: 1 / 60 });
  const held = h.input.getButtons();
  assert.equal(held & BUTTON.JUMP, 0, 'A held through the ad is not a jump');
  assert.equal(held & BUTTON.LETHAL, 0, 'd-pad up held through the ad is not a grenade');
  assert.deepEqual(h.actions, [], 'Start held through the ad is not a pause');
  pad.buttons[0] = { pressed: false, value: 0 };
  pad.buttons[9] = { pressed: false, value: 0 };
  pad.buttons[12] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.JUMP, 0);
  pad.buttons[0] = { pressed: true, value: 1 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.JUMP, BUTTON.JUMP, 'a new press after the release jumps');
});

test('a finger on Resume does not hand the phone to the mouse', () => {
  const h = harness({ touch: true });
  h.input.setTouchButton('fire', true, 1);
  h.input.setTouchButton('fire', false, 1);
  assert.equal(h.input.getMode(), 'game');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 1 });
  h.win.fire('pointerup', { pointerType: 'touch', pointerId: 1 });
  h.doc.fire('mousemove', { movementX: 2, movementY: 1 });
  h.win.fire('mousedown', { button: 0, target: { tagName: 'BUTTON' } });
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  assert.equal(h.canvas.requests, 0, 'the compatibility click does not ask for the lock');
  h.input.update({});
  assert.equal(h.input.getMode(), 'game', 'touch is still the last-used device');
});

test('a mouse event marked firesTouchEvents does not take over from touch', () => {
  const h = harness({ touch: true });
  h.input.setTouchButton('fire', true, 1);
  h.input.update({});
  h.win.fire('mousedown', {
    button: 0,
    target: h.canvas,
    sourceCapabilities: { firesTouchEvents: true },
  });
  h.events.emit(EV.UI_REQUEST_POINTER_LOCK);
  assert.equal(h.canvas.requests, 0);
  assert.equal(h.input.getMode(), 'game');
});

test('a real mouse click after the touch guard asks for the lock', async () => {
  const h = harness({ touch: true });
  h.input.setTouchButton('fire', true, 1);
  h.input.setTouchButton('fire', false, 1);
  h.win.fire('pointerup', { pointerType: 'touch' });
  await new Promise((resolve) => setTimeout(resolve, 850));
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.canvas.requests, 1, 'after the guard, a mouse click locks');
});

test('a lock granted after the match is left or the press is no longer wanted is let go at once', async () => {
  for (const change of ['postmatch', 'pad', 'touch', 'blocked', 'chat']) {
    const h = harness(change === 'touch' ? { touch: true } : {});
    let grant = () => {};
    h.canvas.requestPointerLock = () => {
      h.canvas.requests++;
      return new Promise((resolve) => {
        grant = () => {
          h.lock();
          resolve();
        };
      });
    };
    let exits = 0;
    const exit = h.doc.exitPointerLock;
    h.doc.exitPointerLock = () => {
      exits++;
      exit();
    };
    const press = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 1, `${change}: sent`);
    if (change === 'postmatch') {
      h.ctx.app.state = 'postmatch';
      h.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
      h.input.exitPointerLock(); // the app's release: not locked yet, so a no-op
    }
    if (change === 'pad') {
      h.win.navigator.getGamepads = () => [standardPad({ down: [7] })];
      h.input.update({ dt: 1 / 60 });
    }
    if (change === 'touch') h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 1 });
    if (change === 'blocked') h.input.setBlocked(true);
    if (change === 'chat') h.events.emit(EV.UI_CHAT_OPEN, { open: true, team: false });
    grant();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(exits, 1, `${change}: let go`);
    assert.equal(h.doc.pointerLockElement, null, `${change}: no stale lock`);
    assert.equal(await press, false, `${change}: the press did not resume`);
  }
});

test('an ad break drops gamepad and touch input, including menu keys and Start', () => {
  const h = harness({ touch: true });
  const seen = { clicks: 0, keys: [] };
  h.doc.activeElement = {
    matches: () => true,
    click() { seen.clicks++; },
    dispatchEvent(e) { seen.keys.push(e.key); },
  };
  h.win.KeyboardEvent = function KeyboardEvent(type, init) { Object.assign(this, init || {}); };
  const pad = standardPad({ down: [0, 1, 9, 12] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.setBlocked(true);
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'ui');
  assert.equal(h.input.getButtons(), 0);
  assert.equal(seen.clicks, 0, 'A does not click while an ad is up');
  assert.deepEqual(seen.keys, [], 'B and the d-pad do not type into the shell');
  assert.deepEqual(h.actions, [], 'Start does not pause');
  h.input.setTouchMove(-1, -1, true);
  h.input.setTouchButton('fire', true, 4);
  h.input.addTouchLook(12, -6);
  assert.equal(h.input.getButtons(), 0);
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 });
  h.input.setBlocked(false);
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & (BUTTON.FORWARD | BUTTON.FIRE), 0, 'a touch during the ad does not leak out');
});

test('a pad in a later slot is used, including when slot 0 is null', () => {
  const h = harness();
  const pad = standardPad({ index: 1, down: [7] });
  let iterated = false;
  const list = {
    length: 2,
    0: null,
    1: pad,
    [Symbol.iterator]() {
      iterated = true;
      return [][Symbol.iterator]();
    },
  };
  h.win.navigator.getGamepads = () => list;
  h.input.update({ dt: 1 / 60 });
  assert.equal(iterated, false, 'the poll indexes the list instead of copying it');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE);
  list[0] = { index: 0, connected: false, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] };
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE, 'a dead slot in front does not drop the live pad');
});

test('gamepad polling with no pad does not walk the list as an array', () => {
  const h = harness();
  let iterated = false;
  h.win.navigator.getGamepads = () => ({
    length: 0,
    [Symbol.iterator]() {
      iterated = true;
      return [][Symbol.iterator]();
    },
  });
  h.input.update({ dt: 1 / 60 });
  assert.equal(iterated, false);
  assert.equal(h.input.getMode(), 'ui');
});

// The owner (2026-11-21): "resume match is difficult". Measured headed with a real OS-level Esc
// (2026-11-22): Chrome refuses a new lock for a fixed time after the player leaves one with Esc, and
// the old code asked inside that time, was refused, asked again in plain form (two requests a click)
// and closed the pause, so "CLICK TO RESUME" came up and control came back only on a later retry
// or a third click. Now a press inside the cooldown sends nothing until the cooldown ends, then
// exactly one request, made with the press's own (still fresh) activation.

/** A fake clock and timers for the lock tests: performance.now, setTimeout, clearTimeout. */
function withClock(fn) {
  const saved = { performance: globalThis.performance, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const box = { clock: 5000 };
  const timers = [];
  globalThis.performance = { now: () => box.clock };
  globalThis.setTimeout = (cb, ms) => {
    timers.push({ cb, at: box.clock + (ms || 0), done: false });
    return timers.length;
  };
  globalThis.clearTimeout = (id) => {
    if (timers[id - 1]) timers[id - 1].done = true;
  };
  const advance = (ms) => {
    box.clock += ms;
    for (const t of timers) {
      if (!t.done && t.at <= box.clock) {
        t.done = true;
        t.cb();
      }
    }
  };
  const flush = () => new Promise((r) => saved.setTimeout(r, 0));
  return Promise.resolve()
    .then(() => fn({ box, advance, flush, pending: () => timers.filter((t) => !t.done).length }))
    .finally(() => Object.assign(globalThis, saved));
}

const named = (name) => Object.assign(new Error(name), { name });

/**
 * Chrome, as measured: a lock asked for within `cooldown` ms of the player's own exit (Esc) is
 * refused; `raw: false` is a platform without raw mouse input (unadjustedMovement), refused as
 * NotSupportedError. Every request is recorded.
 */
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

function chromeLock(h, box, { cooldown = LOCK_COOLDOWN_MS - 20, raw = true } = {}) {
  h.win.navigator.userAgent = CHROME_UA;
  let userExitAt = -Infinity;
  const sent = [];
  h.canvas.requestPointerLock = (opts) => {
    h.canvas.requests++;
    sent.push({ at: box.clock, raw: !!(opts && opts.unadjustedMovement) });
    if (opts && opts.unadjustedMovement && !raw) return Promise.reject(named('NotSupportedError'));
    if (box.clock - userExitAt < cooldown) return Promise.reject(named('SecurityError'));
    h.lock();
    return Promise.resolve();
  };
  return {
    sent,
    /** The click that first took the mouse: a request, granted (core learns the browser answers with a promise). Not counted. */
    play() {
      h.input.requestPointerLock();
      assert.equal(h.doc.pointerLockElement, h.canvas, 'playing');
      h.canvas.requests = 0;
      sent.length = 0;
    },
    /** The player's Esc: the browser drops the lock (the page sees no key). */
    esc() {
      h.doc.pointerLockElement = null;
      userExitAt = box.clock;
      h.doc.fire('pointerlockchange');
    },
  };
}

test('RESUME inside the exit cooldown: nothing is sent until it ends, then exactly one request, which locks', () =>
  withClock(async ({ box, advance, flush }) => {
    const h = harness();
    const chrome = chromeLock(h, box);
    chrome.play();
    chrome.esc();
    const unlockedAt = box.clock;
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    advance(200);
    // RESUME: the pause stays up while the lock is asked for (the shell closes it on the grant).
    const press = h.input.requestPointerLock();
    assert.equal(typeof press?.then, 'function', 'the caller hears how it ended');
    assert.equal(h.input.isLockPending(), true);
    assert.equal(h.canvas.requests, 0, 'nothing is asked inside the cooldown: a refusal only costs');
    // A second press while it waits asks nothing more: one press, one request.
    assert.equal(h.input.requestPointerLock(), press);
    advance(unlockedAt + LOCK_COOLDOWN_MS - 1 - box.clock);
    assert.equal(h.canvas.requests, 0, 'not a millisecond early');
    advance(1);
    assert.equal(h.canvas.requests, 1, 'one request when the cooldown ends');
    assert.deepEqual(chrome.sent.map((s) => s.raw), [true], 'raw mouse input asked for');
    await flush();
    assert.equal(await press, true, 'granted');
    assert.equal(h.doc.pointerLockElement, h.canvas);
    assert.equal(h.input.isLockPending(), false);
    assert.equal(h.input.getMode(), 'ui', 'the pause is still up: no input reaches the game until it closes');
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    assert.equal(h.input.getMode(), 'game');
    assert.equal(h.doc.pointerLockElement, h.canvas, 'closing the pause keeps the lock');
    advance(5000);
    assert.equal(h.canvas.requests, 1, 'and nothing more is ever sent for that press');
  }));

test('outside the cooldown the press asks at once; a refusal is one request and is not chased', () =>
  withClock(async ({ box, advance, flush }) => {
    const h = harness();
    const chrome = chromeLock(h, box);
    chrome.play();
    chrome.esc();
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    advance(LOCK_COOLDOWN_MS + 500);
    const late = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 1, 'past the cooldown: asked inside the press itself');
    await flush();
    assert.equal(await late, true);
    // A refusal for any other reason (a browser that says no): one request, settled false, no retry.
    const h2 = harness();
    h2.canvas.requestPointerLock = () => {
      h2.canvas.requests++;
      return Promise.reject(named('SecurityError'));
    };
    const refused = h2.input.requestPointerLock();
    await flush();
    assert.equal(await refused, false, 'the caller hears the refusal');
    assert.equal(h2.input.isLockPending(), false);
    advance(10000);
    await flush();
    assert.equal(h2.canvas.requests, 1, 'one request a press: no plain-form second request, no retries');
    // The next press is a new request.
    h2.input.requestPointerLock();
    assert.equal(h2.canvas.requests, 2);
  }));

test('a platform without raw mouse input: the press locks in plain form, and plain is used from then on', () =>
  withClock(async ({ box, flush }) => {
    const h = harness();
    const chrome = chromeLock(h, box, { raw: false });
    const press = h.input.requestPointerLock();
    await flush();
    assert.equal(await press, true, 'one press still locks');
    assert.deepEqual(chrome.sent.map((s) => s.raw), [true, false], 'NotSupportedError is not a refusal of the lock: the plain form is the press\'s one real request');
    h.input.exitPointerLock(); // the game lets go (a panel): no cooldown
    const again = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 3, 'asked at once, in plain form');
    await flush();
    assert.equal(await again, true);
    assert.deepEqual(chrome.sent.map((s) => s.raw), [true, false, false], 'remembered: one request a press from then on');
  }));

test('a browser whose requestPointerLock returns nothing: pointerlockchange or pointerlockerror settles the press', () =>
  withClock(async ({ flush }) => {
    const h = harness();
    const granted = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 1);
    h.lock();
    assert.equal(await granted, true);
    h.input.exitPointerLock();
    const refused = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 2, 'our own exit: no cooldown, asked at once');
    h.doc.fire('pointerlockerror');
    await flush();
    assert.equal(await refused, false);
    assert.equal(h.input.isLockPending(), false);
  }));

test('the cooldown follows only the player\'s own exit: a lock the game released (a panel opening) is asked for again at once', () =>
  withClock(async ({ box, advance, flush }) => {
    const h = harness();
    chromeLock(h, box).play();
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'loadout', blocking: true });
    assert.equal(h.doc.pointerLockElement, null, 'the board frees the mouse');
    advance(100);
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    h.events.emit(EV.UI_REQUEST_POINTER_LOCK, {});
    assert.equal(h.canvas.requests, 1, 'no wait: the browser grants a lock the page itself released');
    await flush();
    assert.equal(h.doc.pointerLockElement, h.canvas);
  }));

test('a browser whose requestPointerLock returns no promise (Firefox, Safari) is never made to wait: it grants only inside the press', () =>
  withClock(async () => {
    const h = harness();
    h.input.requestPointerLock();
    h.lock();
    // The browser drops the lock (Esc): a press right after asks at once, from inside the press.
    h.doc.pointerLockElement = null;
    h.doc.fire('pointerlockchange');
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 2, 'no deferral: a request from a timer would be refused there');
  }));

test('a press waiting for the cooldown is dropped when the panel changes, chat opens or the match ends: nothing is sent', () =>
  withClock(async ({ box, advance, flush }) => {
    for (const change of ['settings', 'chat', 'postmatch', 'pad', 'blocked']) {
      const h = harness();
      const chrome = chromeLock(h, box);
      chrome.play();
      chrome.esc();
      h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
      advance(200);
      const press = h.input.requestPointerLock();
      if (change === 'settings') h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'settings', blocking: true });
      if (change === 'chat') h.events.emit(EV.UI_CHAT_OPEN, { open: true, team: false });
      if (change === 'postmatch') {
        h.ctx.app.state = 'postmatch';
        h.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
      }
      if (change === 'pad') {
        h.win.navigator.getGamepads = () => [standardPad({ down: [0] })];
        h.input.update({ dt: 1 / 60 });
      }
      if (change === 'blocked') h.input.setBlocked(true);
      assert.equal(h.input.isLockPending(), false, `${change}: dropped at once`);
      await flush();
      assert.equal(await press, false, `${change}: the press is over`);
      advance(LOCK_COOLDOWN_MS * 2);
      await flush();
      assert.equal(h.canvas.requests, 0, `${change}: no lock is forced`);
    }
  }));

test('the lock click is never a shot: the canvas click, the prompt\'s click and a press as the lock lands', () =>
  withClock(async ({ box, advance, flush }) => {
    // Click to play on the canvas: the press asks; the lock lands while the button is still down.
    const h = harness();
    chromeLock(h, box);
    h.win.fire('mousedown', { button: 0, target: h.canvas });
    assert.equal(h.canvas.requests, 1);
    await flush();
    assert.equal(h.input.getMode(), 'game');
    h.win.fire('mouseup', { button: 0 });
    assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'the click that took the mouse');
    // A double click: its second press lands as the lock does. Still the lock click.
    advance(LOCK_SETTLE_MS - 1);
    h.win.fire('mousedown', { button: 0, target: h.canvas });
    h.win.fire('mouseup', { button: 0 });
    assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, `a press within ${LOCK_SETTLE_MS} ms of the grant`);
    advance(1);
    h.win.fire('mousedown', { button: 0, target: h.canvas });
    h.win.fire('mouseup', { button: 0 });
    assert.equal(h.input.getButtons() & BUTTON.FIRE, BUTTON.FIRE, 'after that a click is a shot');
    // RESUME after Esc: an impatient second click on "Resuming…" lands just after the deferred grant.
    const r = harness();
    const chrome = chromeLock(r, box);
    chrome.play();
    chrome.esc();
    r.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    advance(200);
    r.input.requestPointerLock();
    advance(LOCK_COOLDOWN_MS);
    await flush();
    r.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    advance(30);
    r.win.fire('mousedown', { button: 0, target: r.canvas });
    r.win.fire('mouseup', { button: 0 });
    assert.equal(r.input.getButtons() & BUTTON.FIRE, 0, 'the second click on RESUME is not a shot');
    // The HUD's "Click to resume" prompt (its own click asks): no shot either.
    const p = harness();
    chromeLock(p, box);
    p.win.fire('mousedown', { button: 0, target: { className: 'hud-resume' } });
    p.events.emit(EV.UI_REQUEST_POINTER_LOCK, {});
    await flush();
    p.win.fire('mouseup', { button: 0 });
    assert.equal(p.input.getMode(), 'game');
    assert.equal(p.input.getButtons() & BUTTON.FIRE, 0);
  }));

// Home -> in control in one click: the press of PLAY (or PLAY AGAIN) is still a fresh user activation
// when a quick load ends, so the match takes the pointer by itself; a slow load leaves the one
// "Click to play" for the round going live.
test('entering a match: the press that asked for it takes the pointer when it is still a fresh activation', () => {
  const h = harness({ state: 'loading' });
  h.win.navigator.userActivation = { isActive: true };
  h.ctx.app.state = 'preround';
  h.events.emit(EV.APP_STATE, { state: 'preround', prev: 'loading' });
  assert.equal(h.canvas.requests, 1, 'the PLAY press still counts: the lock is asked for');
  // Within the match (preround -> live) it is never asked again by the state alone.
  h.ctx.app.state = 'live';
  h.events.emit(EV.APP_STATE, { state: 'live', prev: 'preround' });
  assert.equal(h.canvas.requests, 1);
  // A stale activation (a slow load): nothing, the HUD's click-to-play does it.
  const slow = harness({ state: 'loading' });
  slow.win.navigator.userActivation = { isActive: false };
  slow.ctx.app.state = 'preround';
  slow.events.emit(EV.APP_STATE, { state: 'preround', prev: 'loading' });
  assert.equal(slow.canvas.requests, 0);
  // Touch and a pad never take a lock.
  const pad = harness({ state: 'loading', coarsePointer: true, touch: true });
  pad.win.navigator.userActivation = { isActive: true };
  pad.ctx.app.state = 'preround';
  pad.events.emit(EV.APP_STATE, { state: 'preround', prev: 'loading' });
  assert.equal(pad.canvas.requests, 0, 'touch: no lock');
});

// Hardening after review (2026-11-22): a promise that never answers, the raw refusal's error event,
// Chromium only, a lock lost to a focus change, and the release of a grant nobody wants any more.
const SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

/** Resolves after `n` microtask turns, then runs fn: Chrome's later event or grant. */
function later(n, fn) {
  let p = Promise.resolve();
  for (let i = 0; i < n; i++) p = p.then(() => {});
  return p.then(fn);
}

test('a lock promise that never settles: the press is over after LOCK_ANSWER_MS (RESUME ready again), and the next press asks anew', () =>
  withClock(async ({ box, advance }) => {
    const h = harness();
    chromeLock(h, box).play();
    h.input.exitPointerLock(); // the game let go: no cooldown
    h.canvas.requestPointerLock = () => {
      h.canvas.requests++;
      return new Promise(() => {});
    };
    const press = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 1);
    advance(LOCK_ANSWER_MS - 1);
    assert.equal(h.input.isLockPending(), true, 'still waiting for the browser');
    advance(1);
    assert.equal(h.input.isLockPending(), false, 'no answer is a refusal');
    assert.equal(await press, false);
    h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 2, 'the next press is a new request');
  }));

test('Chrome without raw mouse input: the raw refusal\'s pointerlockerror (queued after the rejection) does not end the plain request', () =>
  withClock(async ({ box, flush }) => {
    const h = harness();
    chromeLock(h, box);
    h.canvas.requestPointerLock = (opts) => {
      h.canvas.requests++;
      if (opts && opts.unadjustedMovement) {
        later(2, () => h.doc.fire('pointerlockerror'));
        return Promise.reject(named('NotSupportedError'));
      }
      return later(5, () => h.lock());
    };
    const press = h.input.requestPointerLock();
    for (let i = 0; i < 4; i++) await flush();
    assert.equal(h.canvas.requests, 2, 'raw, then the plain form');
    assert.equal(await press, true, 'the plain request locks: the stale error event changed nothing');
  }));

test('the cooldown wait is Chromium\'s only: Safari answering with a promise asks at once; a Chromium brand without the UA string waits', () =>
  withClock(async ({ box }) => {
    const s = harness();
    const safari = chromeLock(s, box);
    s.win.navigator.userAgent = SAFARI_UA;
    safari.play();
    safari.esc();
    s.input.requestPointerLock();
    assert.equal(s.canvas.requests, 1, 'Safari: asked inside the press');
    const c = harness();
    const chromium = chromeLock(c, box);
    c.win.navigator.userAgent = 'Mozilla/5.0';
    c.win.navigator.userAgentData = { brands: [{ brand: 'Chromium', version: '158' }, { brand: 'Brave', version: '158' }] };
    chromium.play();
    chromium.esc();
    c.input.requestPointerLock();
    assert.equal(c.canvas.requests, 0, 'Chromium (by its brands): waits for the cooldown');
  }));

test('a lock lost to a focus change starts no wait (measured: Chrome grants at once after one); an Esc still does', () =>
  withClock(async ({ box, advance }) => {
    // The window blurs with the unlock (alt-tab, another window).
    const b = harness();
    const blurred = chromeLock(b, box);
    blurred.play();
    blurred.esc();
    advance(30);
    b.win.fire('blur');
    b.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    b.input.requestPointerLock();
    assert.equal(b.canvas.requests, 1, 'blurred with the unlock: asked at once');
    // The page has no focus when the lock goes.
    const f = harness();
    const unfocused = chromeLock(f, box);
    unfocused.play();
    f.doc.hasFocus = () => false;
    unfocused.esc();
    f.input.requestPointerLock();
    assert.equal(f.canvas.requests, 1, 'no focus at the unlock: asked at once');
    // The player's Esc: the page keeps its focus and nothing blurs.
    const e = harness();
    const esc = chromeLock(e, box);
    esc.play();
    e.doc.hasFocus = () => true;
    esc.esc();
    advance(400);
    e.win.fire('blur'); // a blur long after the Esc changes nothing
    e.input.requestPointerLock();
    assert.equal(e.canvas.requests, 0, 'the Esc: waits for the cooldown');
  }));

test('a lock granted after the player opened another panel is let go at once (the game\'s own exit: no wait after it)', () =>
  withClock(async ({ box, flush }) => {
    const h = harness();
    chromeLock(h, box).play();
    h.input.exitPointerLock();
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
    let grant = () => {};
    h.canvas.requestPointerLock = () => {
      h.canvas.requests++;
      return new Promise((resolve) => {
        grant = () => {
          h.lock();
          resolve();
        };
      });
    };
    let exits = 0;
    const exit = h.doc.exitPointerLock;
    h.doc.exitPointerLock = () => {
      exits++;
      exit();
    };
    const press = h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 1, 'sent over the pause');
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'settings', blocking: true });
    grant();
    await flush();
    assert.equal(exits, 1, 'let go');
    assert.equal(h.doc.pointerLockElement, null, 'Settings keeps its cursor');
    assert.equal(await press, false, 'the press did not resume');
    h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
    h.canvas.requestPointerLock = () => {
      h.canvas.requests++;
      h.lock();
      return Promise.resolve();
    };
    h.input.requestPointerLock();
    assert.equal(h.canvas.requests, 2, 'asked at once: the game let go, not the player');
  }));

test('the death-card board: opening it frees the mouse; after it closes, the click that takes the mouse back is not a shot', () => {
  const h = harness();
  h.lock();
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'loadout', blocking: true });
  assert.equal(h.doc.pointerLockElement, null, 'the board gets a free cursor');
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  const before = h.canvas.requests;
  h.win.fire('mousedown', { button: 0, target: h.canvas });
  assert.equal(h.canvas.requests, before + 1, 'the next click into the game asks for the lock');
  h.lock(); // granted while the button is still down
  assert.equal(h.input.getMode(), 'game');
  assert.equal(h.input.getButtons() & BUTTON.FIRE, 0, 'and is not a shot');
});

test('GAME_INPUT: game-mode key, touch button edge and touch look emit; ui keys, unlocked kbm and repeats do not', () => {
  const menu = harness({ state: 'menu' });
  const menuInputs = [];
  menu.events.on(EV.GAME_INPUT, () => menuInputs.push(1));
  menu.key('KeyW');
  assert.equal(menu.input.getMode(), 'ui');
  assert.equal(menuInputs.length, 0, 'ui-mode keydown emits no GAME_INPUT');

  const h = harness();
  const inputs = [];
  h.events.on(EV.GAME_INPUT, () => inputs.push(1));
  assert.equal(h.input.getMode(), 'ui');
  h.key('KeyW');
  assert.equal(inputs.length, 0, 'unlocked kbm keydown emits no GAME_INPUT');
  h.up('KeyW');
  h.lock();
  assert.equal(h.input.getMode(), 'game');
  h.key('Space', { repeat: true });
  assert.equal(inputs.length, 0, 'a repeated key emits no GAME_INPUT');
  h.key('KeyW');
  assert.equal(inputs.length, 1, 'a fresh game-mode key emits');
  h.up('KeyW');
  h.key('KeyW');
  assert.equal(inputs.length, 2, 'and the next press emits again');

  const touch = harness({ touch: true });
  const touchInputs = [];
  touch.events.on(EV.GAME_INPUT, () => touchInputs.push(1));
  touch.input.setTouchButton('fire', true, 1);
  assert.equal(touch.input.getMode(), 'game');
  assert.equal(touchInputs.length, 1, 'touch-button rising edge emits');
  touch.input.setTouchButton('fire', true, 1);
  touch.input.setTouchButton('fire', true, 2);
  assert.equal(touchInputs.length, 1, 'a held touch does not emit again');
  touch.input.setTouchButton('fire', false, 1);
  touch.input.setTouchButton('fire', false, 2);
  assert.equal(touchInputs.length, 1, 'releasing emits nothing');
  touch.input.setTouchButton('fire', true, 1);
  assert.equal(touchInputs.length, 2, 'the next touch press emits again');
  touch.input.setTouchButton('fire', false, 1);

  const look = harness({ touch: true, settings: { touchSensitivity: 1 } });
  const lookInputs = [];
  look.events.on(EV.GAME_INPUT, () => lookInputs.push(1));
  look.input.addTouchLook(0, 0);
  assert.equal(lookInputs.length, 0, 'no look delta emits nothing');
  look.input.addTouchLook(8, -4);
  assert.equal(look.input.getMode(), 'game');
  assert.equal(lookInputs.length, 1, 'touch look-only emits');
  look.input.addTouchLook(-2, 0);
  assert.equal(lookInputs.length, 2);
  assert.deepEqual(look.input.consumeLook({ dx: 0, dy: 0 }), { dx: 6, dy: -4, mouseDx: 0, mouseDy: 0 });

  const menuLook = harness({ touch: true, state: 'menu' });
  const menuLookInputs = [];
  menuLook.events.on(EV.GAME_INPUT, () => menuLookInputs.push(1));
  menuLook.input.addTouchLook(8, -4);
  assert.equal(menuLook.input.getMode(), 'ui');
  assert.equal(menuLookInputs.length, 0, 'ui-mode touch look emits no GAME_INPUT');
});

test('GAME_INPUT: gamepad button edges and stick look emit; held buttons, resting sticks and menu input do not', () => {
  const h = harness({ settings: { gamepadSensitivity: 1 } });
  const inputs = [];
  h.events.on(EV.GAME_INPUT, () => inputs.push(1));
  const pad = standardPad({ down: [7] });
  h.win.navigator.getGamepads = () => [pad];
  h.input.update({ dt: 1 / 60 });
  assert.equal(h.input.getMode(), 'game');
  assert.equal(inputs.length, 1, 'the fire button edge emits once');
  h.input.update({ dt: 1 / 60 });
  assert.equal(inputs.length, 1, 'a held button does not emit again');
  pad.buttons[7] = { pressed: false, value: 0 };
  h.input.update({ dt: 1 / 60 });
  assert.equal(inputs.length, 1, 'releasing emits nothing');
  pad.axes[2] = 0.6;
  h.input.update({ dt: 1 / 60 });
  assert.equal(inputs.length, 2, 'stick look past the deadzone emits');
  pad.axes[2] = 0;
  h.input.update({ dt: 1 / 60 });
  assert.equal(inputs.length, 2, 'a resting stick emits nothing');

  const menu = harness({ state: 'menu' });
  const menuInputs = [];
  menu.events.on(EV.GAME_INPUT, () => menuInputs.push(1));
  const menuPad = standardPad({ down: [7], axes: [0, 0, 0.8, 0] });
  menu.win.navigator.getGamepads = () => [menuPad];
  menu.input.update({ dt: 1 / 60 });
  assert.equal(menu.input.getMode(), 'ui');
  assert.equal(menuInputs.length, 0, 'pad input outside game mode emits no GAME_INPUT');
});

test('GAME_INPUT: locked mouse look emits once per move with a delta; unlocked moves, zero deltas and other modes do not', () => {
  const h = harness();
  const inputs = [];
  h.events.on(EV.GAME_INPUT, () => inputs.push(1));
  h.doc.fire('mousemove', { movementX: 4, movementY: 0 });
  assert.equal(inputs.length, 0, 'an unlocked move is no game input');
  h.lock();
  assert.equal(inputs.length, 0, 'the lock grant itself is no game input');
  h.doc.fire('mousemove', { movementX: 0, movementY: 0 });
  assert.equal(inputs.length, 0, 'a move with no delta emits nothing');
  h.doc.fire('mousemove', { movementX: 10, movementY: -4 });
  assert.equal(inputs.length, 1, 'locked mouse look emits');
  h.doc.fire('mousemove', { movementX: 2, movementY: 1 });
  assert.equal(inputs.length, 2, 'every move with a delta emits');
  assert.deepEqual(h.input.consumeLook({ dx: 0, dy: 0 }), { dx: 12, dy: -3, mouseDx: 12, mouseDy: -3 });
  h.events.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  assert.equal(h.input.getMode(), 'ui');
  h.doc.fire('mousemove', { movementX: 5, movementY: 0 });
  assert.equal(inputs.length, 2, 'a blocking panel takes the input: no GAME_INPUT');
});

test('GAME_INPUT: the wheel re-reads the input mode: after touch hands the device to an unlocked mouse it presses nothing', () => {
  const h = harness({ touch: true });
  const inputs = [];
  h.events.on(EV.GAME_INPUT, () => inputs.push(1));
  h.input.addTouchLook(8, -4);
  assert.equal(h.input.getMode(), 'game', 'touch plays in a match without a lock');
  assert.equal(inputs.length, 1, 'the touch look emitted');
  // A real mouse moves: the device is kbm now, unlocked, so the game mode is stale until re-read.
  h.doc.fire('mousemove', { movementX: 3, movementY: 0 });
  h.canvas.fire('wheel', { deltaY: -120, target: h.canvas });
  assert.equal(inputs.length, 1, 'the wheel in ui mode presses nothing and emits no GAME_INPUT');
  assert.equal(h.input.getDesiredSlot(), 0, 'and it does not switch the weapon');
  assert.equal(h.input.getMode(), 'ui', 'the wheel refreshed the mode (refreshMode, as every sibling handler does)');
});
