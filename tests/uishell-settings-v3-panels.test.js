// Settings and Controls v3 (panelSettings.js, panelControls.js) under a small stand-in DOM: the
// levels, the keys a keyboard and a pad send, the device rows, the typed value, the reset mark and
// the key capture. The same behaviour is checked in a real browser by tools/settings-nav-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createEventBus, EV } from '../shared/events.js';
import { createSettings } from '../client/src/core/settings.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

// ------------------------------------------------------------ the stand-in DOM ---
class FakeNode {
  constructor() {
    this.parentElement = null;
    this.listeners = new Map();
  }
  addEventListener(type, fn, o) {
    const capture = o === true || !!o?.capture;
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ fn, capture });
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((l) => l.fn !== fn));
  }
}
class FakeText extends FakeNode {
  constructor(text) {
    super();
    this.nodeType = 3;
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.attributes = {};
    this.dataset = {};
    this.hidden = false;
    this.classes = new Set();
    const props = {};
    this.style = { setProperty: (k, v) => (props[k] = String(v)), getPropertyValue: (k) => props[k] || '', removeProperty: (k) => delete props[k] };
    const el = this;
    this.classList = {
      add: (...n) => n.forEach((c) => el.classes.add(c)),
      remove: (...n) => n.forEach((c) => el.classes.delete(c)),
      contains: (c) => el.classes.has(c),
      toggle: (c, on = !el.classes.has(c)) => (on ? el.classes.add(c) : el.classes.delete(c), on),
    };
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.offsetTop = 0;
    this.offsetHeight = 0;
    this.offsetWidth = 0;
    this.isConnected = true;
  }
  get className() {
    return [...this.classes].join(' ');
  }
  set className(v) {
    this.classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '') this.append(String(v));
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
    if (k === 'class') this.className = v;
  }
  getAttribute(k) {
    return k in this.attributes ? this.attributes[k] : null;
  }
  removeAttribute(k) {
    delete this.attributes[k];
  }
  hasAttribute(k) {
    return k in this.attributes;
  }
  append(...kids) {
    for (const k of kids) {
      const node = typeof k === 'string' ? new FakeText(k) : k;
      if (node.parentElement) node.parentElement.childNodes = node.parentElement.childNodes.filter((n) => n !== node);
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...kids) {
    for (const n of this.childNodes) n.parentElement = null;
    this.childNodes = [];
    this.append(...kids);
  }
  remove() {
    if (this.parentElement) this.parentElement.childNodes = this.parentElement.childNodes.filter((n) => n !== this);
    this.parentElement = null;
  }
  contains(other) {
    for (let n = other; n; n = n.parentElement) if (n === this) return true;
    return false;
  }
  /** One simple selector: tag, .class, [attr] or [attr="v"]. */
  matchesOne(sel) {
    sel = sel.trim();
    const attr = sel.match(/^\[([\w-]+)(?:~?="([^"]*)")?\]$/);
    if (attr) {
      const [, name, want] = attr;
      if (name === 'hidden') return this.hidden === true;
      const v = name.startsWith('data-') ? this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : this.attributes[name];
      return v !== undefined && (want === undefined || v.split(/\s+/).includes(want));
    }
    if (sel.startsWith('.')) return sel.slice(1).split('.').every((c) => this.classes.has(c));
    return this.tagName === sel.toUpperCase();
  }
  matches(sel) {
    return sel.split(',').some((s) => this.matchesOne(s));
  }
  closest(sel) {
    for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n;
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  getClientRects() {
    return [];
  }
  dispatchEvent(e) {
    if (!e.target) Object.defineProperty(e, 'target', { value: this, configurable: true });
    const path = [];
    for (let n = this; n; n = n.parentElement) path.push(n);
    path.push(globalThis.window);
    const run = (node, capture) => {
      for (const l of [...(node.listeners.get(e.type) || [])]) if (l.capture === capture || node === this) l.fn(e);
    };
    for (const node of [...path].reverse()) {
      if (e.__stopped) break;
      if (node !== this) run(node, true);
    }
    if (!e.__stopped) run(this, false);
    if (e.bubbles !== false) for (const node of path.slice(1)) {
      if (e.__stopped) break;
      run(node, false);
    }
    return !e.defaultPrevented;
  }
  focus() {
    const before = globalThis.document.activeElement;
    if (before === this) return;
    globalThis.document.activeElement = this;
    // As a browser: blur and focusout on the one losing it, then focus and focusin (blur and focus do not bubble).
    if (before && before.dispatchEvent) {
      before.dispatchEvent(evt('blur', { relatedTarget: this, bubbles: false }));
      before.dispatchEvent(evt('focusout', { relatedTarget: this }));
    }
    this.dispatchEvent(evt('focus', { relatedTarget: before, bubbles: false }));
    this.dispatchEvent(evt('focusin', { relatedTarget: before }));
  }
  blur() {
    if (globalThis.document.activeElement === this) globalThis.document.activeElement = null;
  }
  click() {
    this.dispatchEvent(evt('click', { detail: 0 }));
  }
}
function evt(type, props = {}) {
  const e = { type, bubbles: true, isTrusted: true, defaultPrevented: false, __stopped: false, ...props };
  e.preventDefault = () => (e.defaultPrevented = true);
  e.stopPropagation = () => (e.__stopped = true);
  return e;
}
class FakeWindow extends FakeNode {
  fire(type, props = {}) {
    const e = evt(type, props);
    for (const l of [...(this.listeners.get(type) || [])]) l.fn(e);
    return e;
  }
}

const win = new FakeWindow();
globalThis.window = win;
globalThis.Element = FakeElement;
globalThis.document = {
  activeElement: null,
  hidden: false,
  createElement: (tag) => {
    const el = new FakeElement(tag);
    // A video that plays (the page's own flyover, livingPlate.js).
    if (el.tagName === 'VIDEO') Object.assign(el, { play: () => Promise.resolve(), pause() {}, load() {} });
    return el;
  },
  createElementNS: (ns, tag) => new FakeElement(tag),
  createTextNode: (t) => new FakeText(t),
  __listeners: new Map(),
  addEventListener(type, fn) {
    if (!this.__listeners.has(type)) this.__listeners.set(type, new Set());
    this.__listeners.get(type).add(fn);
  },
  removeEventListener(type, fn) {
    this.__listeners.get(type)?.delete(fn);
  },
  __fire(type) {
    for (const fn of [...(this.__listeners.get(type) || [])]) fn({ type });
  },
};
globalThis.Image = class {
  set src(v) {
    this._src = v;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!('CustomEvent' in globalThis)) globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

/** A key press on the focused element, as a real key or (isTrusted false) as core/input's d-pad sends it. */
const key = (k, more = {}) => (globalThis.document.activeElement || win).dispatchEvent(evt('keydown', { key: k, code: k, ...more }));
const active = () => {
  const a = globalThis.document.activeElement;
  return a?.dataset?.key || a?.dataset?.row || a?.dataset?.id || (a?.dataset?.more ? 'more' : '') || a?.getAttribute?.('aria-label') || '';
};

/** The defaults core/settings.js holds. */
const DEFAULTS = createSettings({}).defaults;
/** A settings store that answers UI_SET_SETTING as core/settings does. */
function makeCtx(over = {}) {
  const events = createEventBus();
  const values = {
    quality: 'auto', fov: 103, volMaster: 0.8, sensitivity: 1, adsSensitivity: 1, invertY: false, gamepadSensitivity: 1, touchSensitivity: 1,
    crosshairStyle: 'auto', crosshairColor: 'white', crosshairOutline: true, crosshairDot: false, hudSize: 'medium', adsToggle: false,
    crouchToggle: false, leanToggle: false, sprintToggle: true, loadout: { primary: 'kr7' }, ...over.values,
  };
  const set = [];
  events.on(EV.UI_SET_SETTING, (p) => {
    set.push([p.key, p.value]);
    values[p.key] = p.value;
    events.emit(EV.SETTINGS_CHANGED, { key: p.key, value: p.value });
  });
  const ctx = { events, settings: { get: (k) => values[k], defaults: DEFAULTS }, app: { getState: () => over.state || 'live' }, game: over.game, input: { isTouchEnabled: () => false, getDevice: () => 'kbm', ...over.input }, audio: { play() {} } };
  return { ctx, values, set };
}
const shell = { closePanel() {}, toast() {} };


// ------------------------------------------------------------------- Settings ---
const tip = (panel) => panel.el.querySelector('.sh-gentle__tip').textContent;

test('settings: categories first; a click opens one on all its rows (no fold); Left / Right step; Esc steps back, then lets the page close', opts, async (t) => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, set } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  t.after(() => { panel.hide(); panel.dispose(); });
  panel.show();
  panel.focusTarget().focus();
  assert.equal(active(), 'graphics');
  assert.match(panel.el.textContent, /Match in progress/);
  assert.equal(panel.el.querySelectorAll('.sh-gentle__item').filter((i) => i.dataset.id !== 'reset').length, 7, 'seven categories');
  key('ArrowDown');
  key('ArrowDown');
  assert.equal(active(), 'mouse', 'Down walks the categories');
  assert.match(tip(panel), /Mouse sensitivity, aim sensitivity/, 'a category says what it holds as it is selected');
  key('ArrowUp', { isTrusted: false });
  assert.equal(active(), 'sound', 'and the d-pad does the same');
  key('ArrowUp');
  globalThis.document.activeElement.click();
  assert.equal(active(), 'quality', 'A (a click) opens Graphics on Quality');
  assert.match(tip(panel), /next map load/, 'the selected row explains itself in the tip');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['quality', 'low'], 'Right steps the value');
  key('ArrowLeft', { isTrusted: false });
  assert.deepEqual(set.at(-1), ['quality', 'auto'], 'd-pad Left steps it back');
  const fov = panel.el.querySelector('[data-key="fov"]');
  assert.equal(fov.hidden, false, 'Field of view stands under Quality: nothing waits behind a fold');
  assert.equal(panel.el.querySelector('[data-more]'), null, 'there is no More options line');
  key('ArrowDown');
  assert.equal(active(), 'fpsCap', 'the frame-rate cap row stands under Quality (M2)');
  key('ArrowDown');
  assert.equal(active(), 'fov');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['fov', 104]);
  assert.equal(panel.onEscape(), true, 'Esc steps back a level');
  assert.equal(active(), 'graphics', 'onto the category it came from');
  assert.equal(panel.onEscape(), false, 'on the categories Esc is the shell\'s: it closes the page');
  panel.hide();
  panel.dispose();
});

test('settings: no row grows when selected; Mouse & Aim opens on both sensitivities; device rows with their device; sub-rows with their switch', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  const shown = () => panel.el.querySelectorAll('.sh-gentle__row').filter((r) => !r.hidden).map((r) => r.dataset.key);
  assert.deepEqual(shown().slice(0, 2), ['sensitivity', 'adsSensitivity'], 'aim sensitivity is on the first view');
  assert.equal(panel.el.querySelectorAll('.sh-gentle__row .sh-gentle__why').length, 0, 'no explanation line inside a row');
  const pad = panel.el.querySelector('[data-key="gamepadSensitivity"]');
  assert.equal(pad.hidden, true);
  assert.equal(panel.el.querySelector('[data-key="touchSensitivity"]').hidden, true);
  win.fire('gamepadconnected', { gamepad: { index: 3 } });
  assert.equal(pad.hidden, false, 'a pad comes: its row shows');
  win.fire('gamepaddisconnected', { gamepad: { index: 3 } });
  assert.equal(pad.hidden, true, 'and goes with it');
  panel.openCategory('crosshair');
  assert.equal(panel.el.querySelector('[data-key="crosshairStyle"]').querySelectorAll('.sh-gentle__tile').length, 10, 'all ten styles on the line');
  assert.equal(panel.el.querySelector('.sh-gentle__tile--door'), null, 'no "+4"');
  assert.equal(panel.el.querySelector('[data-key="crosshairStyle"]').querySelector('.sh-gentle__tiles').querySelectorAll('svg').length, 0, 'the figures are images, not ten inline SVGs to lay out on the click');
  assert.equal(panel.el.querySelector('[data-key="crosshairStyle"]').querySelectorAll('.sh-gentle__ico').length, 9, 'nine figures beside Auto');
  const dotSize = panel.el.querySelector('[data-key="crosshairDotSize"]');
  assert.equal(dotSize.hidden, true, 'the dot is off');
  panel.el.querySelector('[data-key="crosshairDot"]').click();
  assert.equal(dotSize.hidden, false, 'Centre dot on: Dot size under it');
  panel.hide();
  panel.dispose();
});

test('settings: dragging the sensitivity line sets the value under the pointer, on its log curve and 0.05 steps', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { SETTING_ROWS, sliderFraction } = await import('../client/src/ui/shell/settingsModel.js');
  const { ctx, values } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  const track = panel.el.querySelector('[data-key="sensitivity"]').querySelector('.sh-gentle__sl');
  track.getBoundingClientRect = () => ({ left: 100, top: 0, right: 300, bottom: 28, width: 200, height: 28 });
  track.setPointerCapture = () => {};
  const at = (x) => track.dispatchEvent(evt('pointerdown', { clientX: x, pointerId: 1 }));
  at(200);
  assert.equal(values.sensitivity, 1, 'the middle of the line is 1.00');
  at(100 + Math.round(sliderFraction(SETTING_ROWS.sensitivity, 1.3) * 200));
  assert.equal(values.sensitivity, 1.3, '1.30 has a whole pixel of its own');
  at(226);
  assert.ok(values.sensitivity < 2, `26 px past the middle is ${values.sensitivity}, not 2.75`);
  track.dispatchEvent(evt('pointermove', { clientX: 90 }));
  await sleep(30);
  assert.equal(values.sensitivity, 0.1, 'past the start: the minimum');
  track.dispatchEvent(evt('pointerup', {}));
  track.dispatchEvent(evt('pointermove', { clientX: 250 }));
  await sleep(30);
  assert.equal(values.sensitivity, 0.1, 'the drag ends with the press');
  panel.hide();
  panel.dispose();
});

test('settings: a drag applies at most one value a frame (the latest), measures the line once per press, and its last move counts at release', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, values, set } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  const track = panel.el.querySelector('[data-key="sensitivity"]').querySelector('.sh-gentle__sl');
  let measured = 0;
  track.getBoundingClientRect = () => (measured++, { left: 100, top: 0, right: 300, bottom: 28, width: 200, height: 28 });
  track.setPointerCapture = () => {};
  track.dispatchEvent(evt('pointerdown', { clientX: 200, pointerId: 1 }));
  const n0 = set.length;
  for (let x = 201; x <= 240; x += 1) track.dispatchEvent(evt('pointermove', { clientX: x }));
  assert.equal(set.length, n0, 'forty moves in one frame set nothing yet');
  await sleep(30);
  assert.equal(set.length, n0 + 1, 'then one value, once the frame comes');
  const after240 = values.sensitivity;
  assert.ok(after240 > 1, 'the latest position counts');
  for (let x = 239; x >= 150; x -= 1) track.dispatchEvent(evt('pointermove', { clientX: x }));
  track.dispatchEvent(evt('pointerup', {}));
  assert.ok(values.sensitivity < 1, 'the release applies the last move at once');
  const n1 = set.length;
  await sleep(30);
  assert.equal(set.length, n1, 'and nothing is left to apply after it');
  assert.equal(measured, 1, 'the line is measured once per press, never while its value redraws it');
  panel.hide();
  panel.dispose();
});

test('settings: after the page opens, the categories are built in idle time, so opening one builds nothing on the click', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = controlsCtx(await bindingRows());
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  await sleep(400);
  const doc = globalThis.document;
  const make = doc.createElement;
  let made = 0;
  doc.createElement = (tag) => (made++, make(tag));
  try {
    panel.openCategory('crosshair');
    assert.equal(made, 0, 'the thirteen Crosshair rows were already built');
    panel.openCategory('controls');
    assert.ok(made < 150, `the key list was built too (${made} new elements: its keys repainted, not its rows)`);
  } finally {
    doc.createElement = make;
  }
  assert.ok(panel.el.querySelector('[data-row="reload"]'), 'and it shows');
  panel.hide();
  panel.dispose();
});

test('settings: a slider\'s number is typed: a click on it (or Enter) opens one field over it; Enter sets, Esc cancels; keys stay in the field; a pad never opens it', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  let device = 'kbm';
  const { ctx, values, set } = makeCtx({ input: { getDevice: () => device } });
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  const row = panel.el.querySelector('[data-key="sensitivity"]');
  const field = panel.el.querySelector('.sh-gentle__valfield');
  assert.equal(field.hidden, true);
  assert.notEqual(field.parentElement, row, 'the field is a sibling of the rows, never inside a row button');
  row.querySelector('.sh-gentle__val').dispatchEvent(evt('click', { detail: 1 }));
  assert.equal(field.hidden, false, 'a click on the number opens the field');
  assert.equal(globalThis.document.activeElement, field, 'focused, to type in');
  assert.equal(field.value, '1.00');
  assert.ok(row.querySelector('.sh-gentle__val').classList.contains('is-typing'), 'the number steps aside: nothing moves');
  field.value = '1.3';
  const digit = key('3');
  const typed = evt('keydown', { key: '3', code: 'Digit3' });
  field.dispatchEvent(typed);
  assert.equal(typed.__stopped, true, 'a digit typed here never reaches the game (weapon 3)');
  void digit;
  key('Enter');
  assert.equal(values.sensitivity, 1.3, 'Enter sets the typed value');
  assert.equal(field.hidden, true);
  assert.equal(active(), 'sensitivity', 'and returns to the row');
  // Nonsense stays in the field, marked; Esc cancels it.
  row.click();
  assert.equal(field.hidden, false, 'Enter on the row (a click with no detail) opens it too');
  field.value = 'fast';
  key('Enter');
  assert.equal(field.hidden, false, 'not a number: the field stays');
  assert.ok(field.classList.contains('is-invalid'));
  // A valid number then Esc: cancelled, not set (a commit on Esc would set 2.5).
  field.value = '2.5';
  const n = set.length;
  assert.equal(panel.onEscape(), true, 'Esc closes the field first');
  assert.equal(field.hidden, true);
  assert.equal(set.length, n, 'and sets nothing, even a valid number');
  assert.equal(values.sensitivity, 1.3);
  assert.equal(active(), 'sensitivity');
  // A pad has no keys to type with: its A on the row opens nothing.
  device = 'gamepad';
  row.click();
  assert.equal(field.hidden, true, 'pad A does not open the field');
  // Blur commits (a click elsewhere).
  device = 'kbm';
  row.querySelector('.sh-gentle__val').dispatchEvent(evt('click', { detail: 1 }));
  field.value = '0.8';
  panel.el.querySelector('[data-key="adsSensitivity"]').focus();
  assert.equal(values.sensitivity, 0.8, 'leaving the field keeps what was typed');
  assert.equal(field.hidden, true);
  panel.hide();
  panel.dispose();
});

test('settings: a stored value off its slider grid (2.73) is drawn where it is and never written back', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, set } = makeCtx({ values: { sensitivity: 2.73, adsSensitivity: 0.83, fov: 97.5 } });
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  panel.openCategory('graphics');
  panel.openCategory('mouse');
  await sleep(400);
  assert.deepEqual(set, [], 'opening, drawing and the idle build write nothing');
  assert.equal(panel.el.querySelector('[data-key="sensitivity"]').querySelector('.sh-gentle__val').textContent, '2.73', 'shown as stored');
  panel.hide();
  panel.dispose();
});

test('settings: a row away from its default shows its reset mark; the mark, Backspace or pad Y puts it back; a row at its default shows none', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, values, set } = makeCtx({ values: { sensitivity: 1.3, quality: 'low' } });
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  const mark = (k) => panel.el.querySelector(`[data-key="${k}"]`).querySelector('.sh-gentle__reset');
  assert.equal(mark('sensitivity').classList.contains('is-default'), false, '1.30 is not the default: the mark shows');
  assert.equal(mark('adsSensitivity').classList.contains('is-default'), true, 'at its default: no mark');
  assert.match(mark('sensitivity').title, /1\.00/, 'it names the default');
  mark('sensitivity').dispatchEvent(evt('click', { detail: 1 }));
  assert.equal(values.sensitivity, 1, 'a click on the mark puts it back');
  assert.equal(mark('sensitivity').classList.contains('is-default'), true, 'and the mark goes');
  const n = set.length;
  panel.el.querySelector('[data-key="adsSensitivity"]').focus();
  key('Backspace');
  assert.equal(set.length, n, 'at its default, Backspace does nothing');
  panel.openCategory('graphics');
  key('Backspace');
  assert.equal(values.quality, 'auto', 'Backspace on the selected row puts it back');
  // Pad Y: polled while a pad is present.
  values.fov = 90;
  ctx.events.emit(EV.SETTINGS_CHANGED, { key: 'fov', value: 90 });
  panel.el.querySelector('[data-key="fov"]').focus();
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let pressed = false;
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [{ connected: true, buttons: [0, 1, 2, 3].map((i) => ({ pressed: i === 3 && pressed })) }] }, configurable: true });
  try {
    pressed = true;
    panel.update(1 / 60);
    assert.equal(values.fov, 90, 'no pad known yet: the page does not read one every frame');
    pressed = false;
    win.fire('gamepadconnected', { gamepad: { index: 0 } });
    panel.update(1 / 60);
    assert.equal(values.fov, 90, 'nothing while Y is up');
    pressed = true;
    panel.update(1 / 60);
    assert.equal(values.fov, DEFAULTS.fov, 'pad Y puts the selected row back');
    win.fire('gamepaddisconnected', { gamepad: { index: 0 } });
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    else delete globalThis.navigator;
  }
  panel.hide();
  panel.dispose();
});

test('settings: the keyboard reaches the custom colour after the presets; a pad stops at the last preset', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  for (const device of ['kbm', 'gamepad']) {
    const { ctx, values } = makeCtx({ values: { crosshairColor: 'red' }, input: { getDevice: () => device } });
    const panel = createSettingsPanel(ctx, shell);
    panel.show();
    panel.openCategory('crosshair');
    panel.el.querySelector('[data-key="crosshairColor"]').focus();
    key('ArrowRight');
    const onCustom = panel.el.querySelector('[data-key="crosshairColor"]').querySelector('.is-custom').classList.contains('is-cur');
    assert.equal(onCustom, device === 'kbm', `${device}: Right from the last preset`);
    if (device === 'kbm') assert.match(tip(panel), /Any colour/, 'the tip says what Enter does there');
    assert.equal(values.crosshairColor, 'red', 'standing on it sets nothing');
    key('ArrowLeft');
    assert.equal(panel.el.querySelector('[data-key="crosshairColor"]').querySelector('.is-custom').classList.contains('is-cur'), false);
    panel.hide();
    panel.dispose();
  }
});

test('settings: Reset takes two presses, the first a click that arms it, the second the confirm that resets; it says it resets the keys too', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  let resets = 0;
  ctx.events.on(EV.UI_RESET_SETTINGS, () => resets++);
  const toasts = [];
  const panel = createSettingsPanel(ctx, { closePanel() {}, toast: (t) => toasts.push(t) });
  panel.show();
  const reset = panel.el.querySelector('[data-id="reset"]');
  reset.focus();
  assert.match(tip(panel), /keys/i, 'selected, it says the keys reset too');
  reset.click();
  assert.equal(resets, 0, 'the first press only arms it');
  assert.equal(reset.dataset.sound, 'click', 'and sounds a click, as before');
  assert.match(reset.textContent, /Press again to reset/);
  reset.click();
  assert.equal(resets, 1, 'the second press resets');
  assert.equal(reset.dataset.sound, 'confirm', 'with the confirm sound');
  assert.match(toasts.at(-1), /keys/i);
  await sleep(5);
  panel.hide();
  panel.dispose();
});

test('settings: the custom swatch opens the colour picker, by a click or Enter on it; while a pad drives it never does', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  for (const device of ['kbm', 'gamepad']) {
    const { ctx } = makeCtx({ values: { crosshairColor: 'red' }, input: { getDevice: () => device } });
    const panel = createSettingsPanel(ctx, shell);
    panel.show();
    panel.openCategory('crosshair');
    let opened = 0;
    panel.el.querySelector('.sh-gentle__picker').showPicker = () => opened++;
    const row = panel.el.querySelector('[data-key="crosshairColor"]');
    row.focus();
    row.querySelector('.is-custom').dispatchEvent(evt('click', { detail: 1 }));
    key('ArrowRight');
    row.click();
    assert.equal(opened, device === 'kbm' ? 2 : 0, device);
    panel.hide();
    panel.dispose();
  }
});

test('settings: in a match the HUD preview shows the match: the score, the clock, the gun in the hands and its live ammo and kit', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const state = { slot: 0, weapons: ['vesper', 'p9'], ammo: [17, 12], reserve: [64, 36], lethalCount: 0, tacticalCount: 1 };
  const game = { getMatch: () => ({ mode: 'tdm', scoreLimit: 50 }), getTeamScores: () => [3, 5], getPhaseTimeLeft: () => 61000, getLocalState: () => state, getLocalView: () => ({ weaponId: 'vesper' }) };
  const { ctx } = makeCtx({ game });
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('hud');
  const hud = () => panel.el.querySelector('.sh-gentle__hud').textContent;
  for (const bit of ['3', '5', '1:01', 'First to 50', 'Vesper-9', '17', '/ 64']) assert.ok(hud().includes(bit), `${bit} in "${hud()}"`);
  state.ammo = [9, 12];
  for (let i = 0; i < 15; i += 1) panel.update(1 / 60);
  assert.ok(hud().includes('9'), 'the magazine follows the match');
  assert.ok(!hud().includes('17'));
  panel.hide();
  panel.dispose();
});

// ------------------------------------------------------------------- Controls ---
async function bindingRows(over = {}) {
  const { ACTIONS, DEFAULT_BINDINGS } = await import('../client/src/core/bindings.js');
  const rows = ACTIONS.map((a) => ({ action: a.action, label: a.label, note: a.note || '', group: a.group, rebindable: true, codes: (over[a.action] || DEFAULT_BINDINGS[a.action]).slice(), keys: (over[a.action] || DEFAULT_BINDINGS[a.action]).slice(), alsoOn: over.alsoOn?.[a.action] || [] }));
  rows.splice(4, 0, { action: 'look', label: 'Look', note: '', group: 'move', rebindable: false, codes: [], keys: ['Mouse'], alsoOn: [] });
  rows.push({ action: 'pause', label: 'Pause', note: '', group: 'ui', rebindable: false, codes: ['Escape'], keys: ['Esc'], alsoOn: [] });
  return rows;
}
function controlsCtx(rows, more = {}) {
  const bound = [];
  const resets = { n: 0 };
  const { ctx, set } = makeCtx({
    ...more,
    input: {
      getBindings: () => rows,
      setBinding: (action, index, code) => (bound.push([action, index, code]), []),
      isBindableCode: () => true,
      keyLabel: (c) => c,
      clearBinding: (action, index) => bound.push([action, index, null]),
      resetBindings: () => resets.n++,
    },
  });
  return { ctx, set, bound, resets };
}
/** A pointer click on an element (detail 1), the way a mouse delivers it: the row takes the press first. */
function pointerClick(el) {
  el.dispatchEvent(evt('pointerdown', { button: 0 }));
  el.dispatchEvent(evt('click', { detail: 1 }));
}

test('controls: one list, grouped, Combat first and Reload its third line; one click on a key waits for the next; the wheel binds its direction, a sideways scroll nothing', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.focusTarget().focus();
  assert.equal(active(), 'fire', 'it opens on the list itself, on Fire');
  assert.doesNotMatch(panel.el.textContent, /Default keys|Customise keys/, 'no read-only summary, no second level');
  assert.deepEqual(panel.el.querySelectorAll('.sh-gentle__group').map((g) => g.textContent), ['Combat', 'Movement', 'Weapons', 'Interface', 'Hold or toggle']);
  const keyRows = panel.el.querySelectorAll('.sh-gentle__row--key').map((r) => r.dataset.row);
  assert.deepEqual(keyRows.slice(0, 3), ['fire', 'ads', 'reload'], 'Reload is the third line');
  const reload = panel.el.querySelector('[data-row="reload"]');
  assert.deepEqual(reload.querySelectorAll('.sh-gentle__key').map((k) => k.textContent), ['KeyR', '+'], 'its key, and the open second slot in its place');
  pointerClick(reload.querySelector('.sh-gentle__key'));
  assert.ok(reload.querySelector('.sh-gentle__key--listen'), 'one click on the key: "Press a key…"');
  assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /A key, a mouse button or the wheel/);
  const sideways = win.fire('wheel', { deltaX: 40, deltaY: 0 });
  assert.deepEqual(bound, [], 'a horizontal tilt is no direction the game reads');
  assert.equal(sideways.defaultPrevented, true, 'and it does not scroll the page meanwhile');
  win.fire('wheel', { deltaY: -120 });
  assert.deepEqual(bound, [['reload', 0, 'WheelUp']]);
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'done waiting');
  assert.equal(active(), 'reload', 'the focus stays on the row');
  assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /Reload: WheelUp\./, 'the tip says what happened');
  panel.hide();
  panel.dispose();
});

test('controls: a pad never binds a key: B cancels, the d-pad cancels and moves on; Esc cancels before the page closes', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.focusTarget().focus();
  globalThis.document.activeElement.click();
  assert.ok(panel.el.querySelector('.sh-gentle__key--listen'), 'pad A (a click with no detail) waits for the key the arrows stand on');
  win.fire('keydown', { key: 'ArrowDown', code: 'ArrowDown', isTrusted: false, target: globalThis.document.activeElement });
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'the d-pad stopped the wait');
  assert.deepEqual(bound, [], 'and bound nothing');
  globalThis.document.activeElement.click();
  win.fire('keydown', { key: 'KeyK', code: 'KeyK', target: globalThis.document.activeElement });
  assert.deepEqual(bound, [['fire', 0, 'KeyK']], 'a real key binds');
  globalThis.document.activeElement.click();
  assert.equal(panel.onEscape(), true, 'Esc while waiting is the page\'s');
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'it cancels the wait');
  assert.equal(panel.onEscape(), false, 'then the page closes (one level: nothing to step back to)');
  panel.hide();
  panel.dispose();
});

test('controls: a key that does two things turns brass on its rows and dots its groups; hold or toggle, in the list, writes its settings', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows({ reload: ['KeyR', 'KeyX'], alsoOn: { reload: ['Switch weapon'], swap: ['Reload'] } });
  const { ctx, set } = controlsCtx(rows);
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  const dots = panel.el.querySelectorAll('.sh-gentle__group').filter((g) => !g.children.at(-1).hidden).map((g) => g.textContent);
  assert.deepEqual(dots.sort(), ['Combat', 'Weapons']);
  const reload = panel.el.querySelector('[data-row="reload"]');
  assert.deepEqual(reload.querySelectorAll('.sh-gentle__key--warn').map((k) => k.textContent), ['KeyX']);
  reload.focus();
  assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /KeyX also triggers Switch weapon\./);
  panel.el.querySelector('[data-key="adsToggle"]').focus();
  assert.equal(active(), 'adsToggle');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['adsToggle', true]);
  panel.hide();
  panel.dispose();
});

test('controls: Reset to defaults asks first; Reset resets the keys, Cancel changes nothing', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, resets } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  const line = panel.el.querySelector('[data-id="reset"]');
  line.focus();
  line.click();
  assert.match(line.textContent, /Reset all keys\?/);
  assert.equal(resets.n, 0, 'asking resets nothing');
  key('ArrowRight');
  line.click();
  assert.equal(resets.n, 0, 'Cancel changes nothing');
  assert.doesNotMatch(line.textContent, /Reset all keys\?/);
  line.click();
  line.click();
  assert.equal(resets.n, 1, 'Reset resets the keys');
  panel.hide();
  panel.dispose();
});

test('controls: a mouse button binds, once the press that started the wait is past (120 ms)', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  const row = panel.el.querySelector('[data-row="jump"]');
  row.focus();
  row.click();
  win.fire('mousedown', { button: 2, target: row });
  assert.deepEqual(bound, [], 'the press that started the wait is not bound');
  await sleep(140);
  const e = win.fire('mousedown', { button: 2, target: row });
  assert.deepEqual(bound, [['jump', 0, 'Mouse2']]);
  assert.equal(e.defaultPrevented, true);
  panel.hide();
  panel.dispose();
});

test('settings: its Controls category is the same key list: Reload is two clicks and a key away; Esc stops the wait, then steps back', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.focusTarget().focus();
  pointerClick(panel.el.querySelector('[data-id="controls"]'));
  assert.match(panel.el.textContent, /Settings/);
  assert.equal(active(), 'fire', 'the list, on Fire');
  pointerClick(panel.el.querySelector('[data-row="reload"]').querySelector('.sh-gentle__key'));
  assert.ok(panel.el.querySelector('.sh-gentle__key--listen'), 'waiting for the key');
  win.fire('keydown', { key: 'f', code: 'KeyF', target: globalThis.document.activeElement });
  assert.deepEqual(bound, [['reload', 0, 'KeyF']], 'click Controls, click R, press F');
  key('ArrowDown');
  assert.equal(active(), 'melee', 'the list takes its own arrows');
  pointerClick(panel.el.querySelector('[data-row="reload"]').querySelector('.sh-gentle__key'));
  assert.equal(panel.onEscape(), true);
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'Esc stops the wait first');
  assert.equal(panel.onEscape(), true, 'then steps back');
  assert.equal(active(), 'controls', 'to the category it came from');
  panel.hide();
  panel.dispose();
});

test('settings and controls: the page flies its own loop over the menu and lets it go when it closes', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows();
  for (const [name, make] of [['settings', () => createSettingsPanel(makeCtx({ state: 'menu' }).ctx, shell)], ['controls', () => createControlsPanel(controlsCtx(rows, { state: 'menu' }).ctx, shell)]]) {
    const panel = make();
    panel.show();
    await sleep(400);
    const fly = panel.el.querySelector('.sh-flyover');
    assert.equal(fly.querySelectorAll('video').length, 1, `${name}: the flyover plays`);
    panel.hide();
    await sleep(1000);
    assert.equal(fly.querySelectorAll('video').length, 0, `${name}: and goes with the page`);
    panel.dispose();
  }
});

test('settings and controls: opened over a playing flyover, the page holds that frame until its own flyover plays (no cut to black)', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows();
  const doc = globalThis.document;
  const make = doc.createElement;
  const drawn = [];
  const video = { videoWidth: 1920, videoHeight: 1080 };
  doc.createElement = (tag) => {
    const el = make(tag);
    if (el.tagName === 'CANVAS') el.getContext = () => ({ drawImage: (...a) => drawn.push(a) });
    return el;
  };
  let playing = true;
  doc.querySelector = (sel) => (playing && /\.sh-flyover\.is-on > video\.is-on/.test(sel) ? video : null);
  try {
    for (const [name, make2] of [['settings', () => createSettingsPanel(makeCtx({ state: 'menu' }).ctx, shell)], ['controls', () => createControlsPanel(controlsCtx(rows, { state: 'menu' }).ctx, shell)]]) {
      drawn.length = 0;
      playing = true;
      const panel = make2();
      panel.show();
      const hold = panel.el.querySelector('.sh-gentle__hold');
      assert.equal(hold.hidden, false, `${name}: the screen's frame is held`);
      assert.equal(drawn.length, 1, `${name}: drawn once, as the page opens`);
      assert.equal(drawn[0][0], video);
      assert.deepEqual([hold.width, hold.height], [960, 540], 'at most 960 wide, the video\'s shape');
      panel.hide();
      playing = false;
      panel.show();
      assert.equal(hold.hidden, true, `${name}: with no flyover playing under it, nothing is held`);
      panel.hide();
      panel.dispose();
    }
  } finally {
    doc.createElement = make;
    delete doc.querySelector;
  }
});

test('controls: while a pad is present, each row shows its fixed pad button before its keys; without one, none', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  const pad = (id) => panel.el.querySelector(`[data-row="${id}"]`).querySelector('.sh-gentle__pad').textContent;
  const list = panel.el.querySelector('.sh-gentle__keylist');
  assert.equal(list.classList.contains('has-pad'), false);
  assert.equal(pad('reload'), '', 'no pad: no pad buttons');
  win.fire('gamepadconnected', { gamepad: { index: 1 } });
  assert.equal(list.classList.contains('has-pad'), true, 'a pad comes: its buttons show');
  assert.deepEqual(['forward', 'jump', 'crouch', 'sprint', 'ads', 'fire', 'reload', 'leanLeft', 'leanRight', 'look', 'pause', 'weapon1'].map(pad), ['Left stick', 'A', 'B', 'L3', 'LT', 'RT', 'X', 'LB', 'RB', 'Right stick', 'Start', '']);
  win.fire('gamepaddisconnected', { gamepad: { index: 1 } });
  assert.equal(list.classList.contains('has-pad'), false, 'and go with it');
  assert.equal(pad('reload'), '');
  panel.hide();
  panel.dispose();
});

test('settings: a preview comes in one frame after its rows, so a first open never lays out and draws both at once', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('crosshair');
  const xp = panel.el.querySelector('.sh-gentle__xp');
  assert.equal(xp.hidden, true, 'the rows first');
  await sleep(30);
  assert.equal(xp.hidden, false, 'the preview the next frame');
  panel.openCategory('mouse');
  assert.equal(xp.hidden, true, 'and it goes with its category');
  panel.openCategory('crosshair');
  panel.openCategory('graphics');
  await sleep(30);
  assert.equal(xp.hidden, true, 'a frame that comes after the category changed shows nothing');
  panel.hide();
  panel.dispose();
});

test('settings: a level and its head fade in again without a forced layout (two names of one fade, swapped)', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  const tipEl = panel.el.querySelector('.sh-gentle__tip');
  const head = panel.el.querySelector('.sh-gentle__head');
  let reads = 0;
  for (const el of [tipEl, head]) Object.defineProperty(el, 'offsetWidth', { get: () => (reads++, 0), configurable: true });
  panel.openCategory('graphics');
  const first = tipEl.classList.contains('is-new') ? 'is-new' : 'is-new2';
  panel.onEscape();
  const second = tipEl.classList.contains('is-new') ? 'is-new' : 'is-new2';
  assert.notEqual(first, second, 'each level swaps the fade\'s name, which replays it');
  assert.ok(head.classList.contains('is-new') || head.classList.contains('is-new2'));
  assert.equal(reads, 0, 'no layout is read to replay it');
  panel.hide();
  panel.dispose();
});

test('settings (v4): CONTROLS is a category of Settings (Home has one door, the gear), never a second line; About · version · Licences at the foot, Licences a line the arrows and the pad reach', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { LICENSES_PAGE } = await import('../client/src/ui/shell/licenses.js');
  const { ctx } = controlsCtx(await bindingRows(), { state: 'menu' });
  const opened = [];
  const panel = createSettingsPanel(ctx, { ...shell, openPanel: (p) => opened.push(p) });
  panel.show();
  panel.focusTarget().focus();
  assert.equal(panel.el.querySelectorAll('[data-id="controls"]').length, 1, 'one Controls line');
  for (let i = 0; i < 3; i++) key('ArrowDown');
  assert.equal(active(), 'controls', 'after Graphics, Sound and Mouse & Aim');
  globalThis.document.activeElement.click();
  assert.deepEqual(opened, [], 'it opens in Settings, not as another page');
  assert.equal(active(), 'fire', 'on the key list');
  panel.onEscape();
  assert.equal(active(), 'controls');
  for (let i = 0; i < 3; i++) key('ArrowDown');
  assert.equal(active(), 'access');
  key('ArrowDown');
  assert.equal(active(), 'reset', 'then the reset');
  key('ArrowDown', { isTrusted: false });
  assert.equal(active(), 'licences', 'then Licences: the d-pad reaches it');
  key('ArrowDown');
  assert.equal(active(), 'licences', 'the last line');
  key('ArrowUp');
  assert.equal(active(), 'reset');
  key('ArrowDown');
  const about = panel.el.querySelector('.sh-gentle__about');
  assert.match(about.textContent, /^About · v\d+\.\d+\.\d+ · Licences$/);
  assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /licences/i, 'selected, it says what it opens');
  // Enter, a click or pad A (a click on the focused button) opens the page beside the game in a new tab.
  const tabs = [];
  const open = globalThis.window.open;
  globalThis.window.open = (url, target) => (tabs.push([url, target]), { opener: {} });
  try {
    globalThis.document.activeElement.click();
    assert.deepEqual(tabs, [[LICENSES_PAGE, '_blank']]);
    assert.equal(LICENSES_PAGE, 'licenses/index.html', 'page-relative (a portal serves the game under a path)');
    // A tab refused (a pad alone is no user activation): the tip gives the address.
    globalThis.window.open = () => null;
    globalThis.document.activeElement.click();
    assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /licenses\/index\.html/);
  } finally {
    globalThis.window.open = open;
  }
  panel.hide();
  panel.dispose();
});

// A drag ends however the press ends: Esc, the page closing, the page hidden, a lost capture, a move with no button.
async function midDrag(key, cat, values = {}) {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const made = makeCtx({ state: 'menu', values });
  const panel = createSettingsPanel(made.ctx, shell);
  panel.show();
  panel.openCategory(cat);
  const track = () => panel.el.querySelector(`[data-key="${key}"]`).querySelector('.sh-gentle__sl');
  const t = track();
  t.getBoundingClientRect = () => ({ left: 100, top: 0, right: 300, bottom: 28, width: 200, height: 28 });
  t.setPointerCapture = () => {};
  t.dispatchEvent(evt('pointerdown', { clientX: 200, pointerId: 1, buttons: 1 }));
  return { panel, track: t, ...made };
}
// A move over the line with the button still down (the worst case: only the end of the drag protects it).
const hover = async (t, x) => {
  t.dispatchEvent(evt('pointermove', { clientX: x, buttons: 1 }));
  await sleep(30);
};

test('settings: Esc in the middle of a drag ends it: a later hover over the line changes nothing (every slider)', opts, async () => {
  for (const [key, cat] of [['sensitivity', 'mouse'], ['volMaster', 'sound'], ['fov', 'graphics'], ['crosshairSize', 'crosshair']]) {
    const { panel, track, values } = await midDrag(key, cat);
    const held = values[key];
    assert.equal(panel.onEscape(), true, `${key}: Esc steps back while the button is still down`);
    await hover(track, 290);
    assert.equal(values[key], held, `${key}: a move after Esc moves nothing`);
    panel.openCategory(cat);
    await hover(track, 290);
    assert.equal(values[key], held, `${key}: hovering the line after Esc moves nothing`);
    panel.hide();
    panel.dispose();
  }
});

test('settings: closing the page in the middle of a drag ends it; so do the page going hidden, a lost capture and a move with no button', opts, async () => {
  {
    const { panel, track, values } = await midDrag('sensitivity', 'mouse');
    const held = values.sensitivity;
    panel.hide();
    await hover(track, 290);
    assert.equal(values.sensitivity, held, 'closed mid-drag: a move after it moves nothing');
    panel.show();
    panel.openCategory('mouse');
    await hover(track, 290);
    assert.equal(values.sensitivity, held, 'closed mid-drag: a later hover moves nothing');
    panel.hide();
    panel.dispose();
  }
  {
    const { panel, track, values } = await midDrag('volMaster', 'sound');
    const held = values.volMaster;
    globalThis.document.hidden = true;
    globalThis.document.__fire?.('visibilitychange');
    globalThis.document.hidden = false;
    await hover(track, 290);
    assert.equal(values.volMaster, held, 'the page hidden mid-drag ends it');
    panel.hide();
    panel.dispose();
  }
  {
    const { panel, track, values } = await midDrag('fov', 'graphics');
    const held = values.fov;
    track.dispatchEvent(evt('lostpointercapture', { pointerId: 1 }));
    await hover(track, 290);
    assert.equal(values.fov, held, 'a lost capture ends it');
    panel.hide();
    panel.dispose();
  }
  {
    const { panel, track, values } = await midDrag('sensitivity', 'mouse');
    const held = values.sensitivity;
    track.dispatchEvent(evt('pointermove', { clientX: 290, buttons: 0 }));
    await sleep(30);
    assert.equal(values.sensitivity, held, 'a move with no button held ends it and sets nothing');
    track.dispatchEvent(evt('pointermove', { clientX: 280, buttons: 1 }));
    await sleep(30);
    assert.equal(values.sensitivity, held, 'and it stays ended');
    panel.hide();
    panel.dispose();
  }
});

// ------------------------------------------------------------- polish 4 ---
// The page's sounds as the shell plays them (sounds.js on the page, keys.js on window as the shell
// runs it): each press says one sound. CONTRACT 9.12 "Micro-interactions, pass 2".
async function heard(panel, ctx) {
  const { createSounds } = await import('../client/src/ui/shell/sounds.js');
  const { createKeys } = await import('../client/src/ui/shell/keys.js');
  const ids = [];
  ctx.events.on(EV.UI_SOUND, (p) => ids.push(p.id));
  const sounds = createSounds(ctx, [panel.el]);
  const keys = createKeys({ roots: [panel.el], scope: () => panel.el, onEscape: () => panel.onEscape(), onMove() {} });
  keys.setActive(true);
  return {
    ids,
    /** What was said since the last call, hovers left out. */
    take() {
      const out = ids.filter((s) => s !== 'hover');
      ids.length = 0;
      return out;
    },
    dispose() {
      keys.dispose();
      sounds.dispose();
    },
  };
}
/** The key rows as core keeps them: a bind or a clear changes the row and says so (SETTINGS_CHANGED). */
function liveControlsCtx(rows) {
  const bound = [];
  const { ctx } = makeCtx({ input: {} });
  const changed = () => ctx.events.emit(EV.SETTINGS_CHANGED, { key: 'bindings', value: {} });
  ctx.input = {
    getBindings: () => rows,
    setBinding: (action, index, code) => {
      bound.push([action, index, code]);
      const r = rows.find((x) => x.action === action);
      r.codes[index] = code;
      r.keys[index] = code;
      changed();
      return [];
    },
    isBindableCode: (c) => c !== 'F12',
    keyLabel: (c) => c,
    clearBinding: (action, index) => {
      bound.push([action, index, null]);
      const r = rows.find((x) => x.action === action);
      r.codes.splice(index, 1);
      r.keys.splice(index, 1);
      changed();
    },
    resetBindings() {},
  };
  return { ctx, bound };
}

test('polish 4 settings: the reset mark says one click, on a choice row and on a slider (its own data-sound is none)', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, values } = makeCtx({ values: { quality: 'low', sensitivity: 1.3 } });
  const panel = createSettingsPanel(ctx, shell);
  const s = await heard(panel, ctx);
  try {
    panel.show();
    panel.openCategory('graphics');
    const mark = (k) => panel.el.querySelector(`[data-key="${k}"]`).querySelector('.sh-gentle__reset');
    assert.equal(mark('quality').dataset.sound, 'none');
    s.take();
    mark('quality').dispatchEvent(evt('click', { detail: 1 }));
    assert.equal(values.quality, 'auto', 'put back');
    assert.deepEqual(s.take(), ['click'], 'Quality: one click, never the row\'s toggle and never two');
    panel.openCategory('mouse');
    s.take();
    mark('sensitivity').dispatchEvent(evt('click', { detail: 1 }));
    assert.equal(values.sensitivity, 1);
    assert.deepEqual(s.take(), ['click'], 'a slider: one click');
    values.fov = 90;
    ctx.events.emit(EV.SETTINGS_CHANGED, { key: 'fov', value: 90 });
    panel.openCategory('graphics');
    panel.el.querySelector('[data-key="fov"]').focus();
    s.take();
    key('Backspace');
    assert.deepEqual(s.take(), ['click'], 'Backspace says it too, once');
  } finally {
    s.dispose();
    panel.hide();
    panel.dispose();
  }
});

test('polish 4 settings: a changed pick draws its underline on (is-draw) once; a first paint and a category opened again draw nothing', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx({ values: { hudSize: 'medium' } });
  const panel = createSettingsPanel(ctx, shell);
  try {
    panel.show();
    panel.openCategory('hud');
    const row = panel.el.querySelector('[data-key="hudSize"]');
    const picks = () => row.querySelectorAll('.sh-gentle__opt');
    const drawn = () => panel.el.querySelectorAll('.sh-gentle__opt').filter((o) => o.classList.contains('is-draw')).map((o) => o.textContent);
    assert.deepEqual(drawn(), [], 'the first paint draws nothing');
    assert.ok(picks()[1].classList.contains('is-pick'));
    picks()[2].dispatchEvent(evt('click', { detail: 1 }));
    assert.ok(picks()[2].classList.contains('is-pick'), 'Large picked');
    assert.deepEqual(drawn(), ['Large'], 'its underline draws on, the others do not');
    key('ArrowLeft');
    assert.deepEqual(drawn(), ['Medium'], 'a step draws the new pick, and only it');
    panel.openCategory('graphics');
    panel.openCategory('hud');
    assert.deepEqual(drawn(), [], 'opening the category again draws nothing');
  } finally {
    panel.hide();
    panel.dispose();
  }
});

/**
 * A mouse press as a browser sends it: pointerdown and mousedown on `el`, the release (pointerup on the
 * window), then what the release brings: a click (the left button) or the context menu (the right; Chrome
 * on Windows sends it after the release). `then` is where that lands (a repainted key's row). Returns
 * whether that last event was left alone (not default-prevented). A tick later the selection has painted.
 */
async function mousePress(el, { button = 0, then = el } = {}) {
  el.dispatchEvent(evt('pointerdown', { button }));
  el.dispatchEvent(evt('mousedown', { button }));
  win.fire('pointerup', { button });
  const open = then.dispatchEvent(evt(button === 2 ? 'contextmenu' : 'click', { button, detail: 1 }));
  await sleep(0);
  return open;
}

test('polish 4 controls: a bound key says confirm and its new cap settles in once; a reserved key says error; Backspace clearing says click; Esc stopping the wait says back, once', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows();
  const { ctx, bound } = liveControlsCtx(rows);
  const panel = createControlsPanel(ctx, shell);
  const s = await heard(panel, ctx);
  try {
    panel.show();
    panel.focusTarget().focus();
    const reload = () => panel.el.querySelector('[data-row="reload"]');
    const caps = () => reload().querySelectorAll('.sh-gentle__key');
    await mousePress(caps()[0]);
    assert.ok(reload().querySelector('.sh-gentle__key--listen'));
    assert.deepEqual(s.take(), ['click'], 'the press that starts the wait: its click (the row repaints the key pressed)');
    win.fire('keydown', { key: 'j', code: 'KeyJ', target: globalThis.document.activeElement });
    assert.deepEqual(bound.at(-1), ['reload', 0, 'KeyJ']);
    assert.deepEqual(s.take(), ['confirm'], 'bound: confirm');
    assert.equal(caps()[0].textContent, 'KeyJ');
    assert.deepEqual(caps().map((c) => c.classList.contains('is-set')), [true, false], 'the new cap settles in, the other does not');
    key('ArrowDown');
    assert.equal(active(), 'melee');
    key('ArrowUp');
    assert.equal(active(), 'reload');
    assert.deepEqual(caps().map((c) => c.classList.contains('is-set')), [false, false], 'painted again: no replay');
    await mousePress(caps()[0]);
    s.take();
    win.fire('keydown', { key: 'F12', code: 'F12', target: globalThis.document.activeElement });
    assert.deepEqual(s.take(), ['error'], 'a reserved key: error');
    assert.match(panel.el.querySelector('.sh-gentle__tip').textContent, /That key is reserved\./);
    assert.deepEqual(caps().map((c) => c.classList.contains('is-set')), [false, false], 'nothing bound, nothing settles');
    await mousePress(caps()[0]);
    s.take();
    win.fire('keydown', { key: 'Backspace', code: 'Backspace', target: globalThis.document.activeElement });
    assert.deepEqual(bound.at(-1), ['reload', 0, null], 'cleared');
    assert.deepEqual(s.take(), ['click'], 'Backspace clearing the wait: click');
    await mousePress(caps()[0]);
    s.take();
    key('Escape');
    assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'Esc stops the wait');
    assert.deepEqual(s.take(), ['back'], 'with back, once (keys.js takes Esc before the wait does)');
    // Backspace on a selected key, without waiting: the same click.
    panel.el.querySelector('[data-row="fire"]').focus();
    const n = bound.length;
    key('Backspace');
    assert.equal(bound.length, n + 1, 'the selected key cleared');
    assert.deepEqual(s.take(), ['click']);
    // Hold or toggle: a changed pick draws its underline on, as Settings' choices do; a first paint does not.
    const hold = panel.el.querySelector('[data-key="adsToggle"]');
    const drawn = () => hold.querySelectorAll('.sh-gentle__opt').filter((o) => o.classList.contains('is-draw')).map((o) => o.textContent);
    assert.deepEqual(drawn(), []);
    hold.focus();
    key('ArrowRight');
    assert.deepEqual(drawn(), ['Toggle']);
    assert.deepEqual(s.take(), ['toggle']);
  } finally {
    s.dispose();
    panel.hide();
    panel.dispose();
  }
});

test('polish 4 controls: a mouse button bound takes the rest of its press with it: no context menu, no click that waits again or says click; a pad\'s A and the next press are untouched', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows();
  const { ctx, bound } = liveControlsCtx(rows);
  const panel = createControlsPanel(ctx, shell);
  const s = await heard(panel, ctx);
  const listening = () => !!panel.el.querySelector('.sh-gentle__key--listen');
  const row = (id) => panel.el.querySelector(`[data-row="${id}"]`);
  const cap = (id) => row(id).querySelector('.sh-gentle__key');
  try {
    panel.show();
    panel.focusTarget().focus();
    // The right button: Chrome on Windows sends contextmenu after the release, once the wait is over.
    await mousePress(cap('reload'));
    await sleep(140);
    s.take();
    const menu = await mousePress(cap('reload'), { button: 2, then: row('reload') });
    assert.deepEqual(bound.at(-1), ['reload', 0, 'Mouse2']);
    assert.equal(menu, false, 'the context menu that follows the release is refused');
    assert.deepEqual(s.take(), ['confirm']);
    // The left button: the click that follows the release reaches the row (a browser that sends it to
    // what the key's row still holds), which knows the key pressed: it must not wait again.
    await mousePress(cap('melee'));
    await sleep(140);
    s.take();
    const click = await mousePress(cap('melee'), { then: row('melee') });
    assert.deepEqual(bound.at(-1), ['melee', 0, 'Mouse0']);
    assert.equal(click, false, 'its click is taken');
    assert.equal(listening(), false, 'it does not wait again');
    assert.deepEqual(s.take(), ['confirm'], 'one confirm, no click after it');
    // A pad's A (an untrusted click, detail 0) is never swallowed: it starts a wait.
    row('melee').focus();
    row('melee').click();
    assert.equal(listening(), true, 'pad A waits');
    key('Escape');
    assert.equal(listening(), false);
    // The next press ends the guard: what follows it is the page's.
    await mousePress(cap('reload'));
    assert.equal(listening(), true, 'a new press starts a new wait');
    await sleep(140);
    await mousePress(cap('reload'), { button: 2, then: row('reload') });
    win.fire('keydown', { key: 'a', code: 'KeyA' });
    assert.equal(row('reload').dispatchEvent(evt('contextmenu', { button: 2 })), true, 'after the next key press the page is the page again');
    // A press in the tip (Cancel, Clear): the tip cancels pointerdown, so a browser sends no mousedown
    // after it; the pointerdown alone ends the guard, and the tip's word works.
    await mousePress(cap('reload'));
    await sleep(140);
    await mousePress(cap('reload'), { button: 2, then: row('reload') });
    assert.deepEqual(bound.at(-1), ['reload', 0, 'Mouse2']);
    row('reload').focus();
    row('reload').click();
    assert.equal(listening(), true, 'pad A waits again (the guard still up)');
    s.take();
    const cancel = panel.el.querySelector('[data-capact="cancel"]');
    assert.ok(cancel, 'the tip offers Cancel');
    cancel.dispatchEvent(evt('pointerdown', { button: 0 }));
    const tipClick = cancel.dispatchEvent(evt('click', { detail: 1, button: 0 }));
    assert.equal(tipClick, true, "the click on Cancel is the page's");
    assert.equal(listening(), false, 'Cancel stops the wait');
    assert.deepEqual(s.take(), ['back'], 'with its back');
    // Hiding the page drops a guard still up.
    await mousePress(cap('reload'));
    await sleep(140);
    await mousePress(cap('reload'), { button: 2, then: row('reload') });
    assert.ok((win.listeners.get('contextmenu') || []).length > 0, 'the guard is up');
    panel.hide();
    for (const type of ['click', 'auxclick', 'contextmenu']) assert.equal((win.listeners.get(type) || []).length, 0, `${type}: no window listener left`);
  } finally {
    s.dispose();
    panel.hide();
    panel.dispose();
  }
});
