// Settings and Controls v3 (panelSettings.js, panelControls.js) under a small stand-in DOM: the
// levels, the keys a keyboard and a pad send, the device rows and the key capture. The same
// behaviour is checked in a real browser by tools/settings-nav-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createEventBus, EV } from '../shared/events.js';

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
    if (before && before.dispatchEvent) before.dispatchEvent(evt('focusout', { relatedTarget: this }));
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
  addEventListener() {},
  removeEventListener() {},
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
  const ctx = { events, settings: { get: (k) => values[k] }, app: { getState: () => over.state || 'live' }, game: over.game, input: { isTouchEnabled: () => false, getDevice: () => 'kbm', ...over.input }, audio: { play() {} } };
  return { ctx, values, set };
}
const shell = { closePanel() {}, toast() {} };

// ------------------------------------------------------------------- Settings ---
test('settings: categories first; Enter opens one on its essential; Left / Right step it; Esc steps back, then lets the page close', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, set } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.focusTarget().focus();
  assert.equal(active(), 'graphics');
  assert.match(panel.el.textContent, /Match in progress/);
  key('ArrowDown');
  key('ArrowDown');
  assert.equal(active(), 'mouse', 'Down walks the categories');
  key('ArrowUp', { isTrusted: false });
  assert.equal(active(), 'sound', 'and the d-pad does the same');
  key('ArrowUp');
  globalThis.document.activeElement.click();
  assert.equal(active(), 'quality', 'A (a click) opens Graphics on Quality');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['quality', 'low'], 'Right steps the value');
  key('ArrowLeft', { isTrusted: false });
  assert.deepEqual(set.at(-1), ['quality', 'auto'], 'd-pad Left steps it back');
  const fov = panel.el.querySelector('[data-key="fov"]');
  assert.equal(fov.hidden, true, 'Field of view waits behind More options');
  key('ArrowDown');
  assert.equal(active(), 'more');
  globalThis.document.activeElement.click();
  assert.equal(fov.hidden, false, 'More options opens it in place');
  assert.equal(active(), 'more', 'the focus stays on the line that opened it');
  key('ArrowDown');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['fov', 104]);
  assert.equal(panel.onEscape(), true, 'Esc steps back a level');
  assert.equal(active(), 'graphics', 'onto the category it came from');
  assert.equal(panel.onEscape(), false, 'on the categories Esc is the shell\'s: it closes the page');
  panel.hide();
  panel.dispose();
});

test('settings: the gamepad row shows only while a pad is present; sub-rows only while their switch is on', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  const panel = createSettingsPanel(ctx, shell);
  panel.show();
  panel.openCategory('mouse');
  panel.el.querySelector('[data-more="mouse"]').click();
  const pad = panel.el.querySelector('[data-key="gamepadSensitivity"]');
  assert.equal(pad.hidden, true);
  assert.equal(panel.el.querySelector('[data-key="touchSensitivity"]').hidden, true);
  win.fire('gamepadconnected', { gamepad: { index: 3 } });
  assert.equal(pad.hidden, false, 'a pad comes: its row shows');
  win.fire('gamepaddisconnected', { gamepad: { index: 3 } });
  assert.equal(pad.hidden, true, 'and goes with it');
  panel.openCategory('crosshair');
  panel.el.querySelector('[data-more="crosshair"]').click();
  const dotSize = panel.el.querySelector('[data-key="crosshairDotSize"]');
  assert.equal(dotSize.hidden, true, 'the dot is off');
  panel.el.querySelector('[data-key="crosshairDot"]').click();
  assert.equal(dotSize.hidden, false, 'Centre dot on: Dot size under it');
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
    assert.equal(values.crosshairColor, 'red', 'standing on it sets nothing');
    key('ArrowLeft');
    assert.equal(panel.el.querySelector('[data-key="crosshairColor"]').querySelector('.is-custom').classList.contains('is-cur'), false);
    panel.hide();
    panel.dispose();
  }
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

test('controls: the summary first; Customise keys waits for a key; the wheel binds its direction, a sideways scroll nothing', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.focusTarget().focus();
  assert.equal(active(), 'custom', 'Customise keys is selected first');
  assert.match(panel.el.textContent, /Default keys/);
  globalThis.document.activeElement.click();
  assert.equal(active(), 'move', 'it opens on Move');
  panel.el.querySelector('[data-row="jump"]').focus();
  globalThis.document.activeElement.click();
  assert.ok(panel.el.querySelector('.sh-gentle__key--listen'), 'waiting: "Press a key…"');
  const sideways = win.fire('wheel', { deltaX: 40, deltaY: 0 });
  assert.deepEqual(bound, [], 'a horizontal tilt is no direction the game reads');
  assert.equal(sideways.defaultPrevented, true, 'and it does not scroll the page meanwhile');
  win.fire('wheel', { deltaY: -120 });
  assert.deepEqual(bound, [['jump', 0, 'WheelUp']]);
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'done waiting');
  assert.equal(active(), 'jump', 'the focus stays on the row');
  panel.hide();
  panel.dispose();
});

test('controls: a pad never binds a key: B cancels, the d-pad cancels and moves on; Esc cancels before it steps back', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, bound } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.openCustom();
  globalThis.document.activeElement.click();
  assert.ok(panel.el.querySelector('.sh-gentle__key--listen'));
  win.fire('keydown', { key: 'ArrowDown', code: 'ArrowDown', isTrusted: false, target: globalThis.document.activeElement });
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'the d-pad stopped the wait');
  assert.deepEqual(bound, [], 'and bound nothing');
  globalThis.document.activeElement.click();
  win.fire('keydown', { key: 'KeyK', code: 'KeyK', target: globalThis.document.activeElement });
  assert.deepEqual(bound, [['forward', 0, 'KeyK']], 'a real key binds');
  globalThis.document.activeElement.click();
  assert.equal(panel.onEscape(), true, 'Esc while waiting is the page\'s');
  assert.equal(panel.el.querySelector('.sh-gentle__key--listen'), null, 'it cancels the wait');
  assert.equal(panel.onEscape(), true, 'then steps back to the summary');
  assert.equal(active(), 'custom');
  assert.equal(panel.onEscape(), false, 'then the page closes');
  panel.hide();
  panel.dispose();
});

test('controls: a key that does two things turns brass on its rows and dots its categories; hold or toggle writes its settings', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const rows = await bindingRows({ reload: ['KeyR', 'KeyX'], alsoOn: { reload: ['Switch weapon'], swap: ['Reload'] } });
  const { ctx, set } = controlsCtx(rows);
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.openCustom();
  const dots = panel.el.querySelectorAll('.sh-gentle__tab').filter((t) => !t.children.at(-1).hidden).map((t) => t.dataset.tab);
  assert.deepEqual(dots.sort(), ['combat', 'weapons']);
  panel.setTab('combat');
  const reload = panel.el.querySelector('[data-row="reload"]');
  assert.deepEqual(reload.querySelectorAll('.sh-gentle__key--warn').map((k) => k.textContent), ['KeyX']);
  reload.focus();
  assert.match(reload.querySelector('.sh-gentle__why').textContent, /KeyX also triggers Switch weapon\./);
  panel.onEscape();
  panel.openHold();
  assert.equal(active(), 'adsToggle');
  key('ArrowRight');
  assert.deepEqual(set.at(-1), ['adsToggle', true]);
  panel.hide();
  panel.dispose();
});

// ------------------------------------------------------------ review fixes ---
test('settings: Reset takes two presses, the first a click that arms it, the second the confirm that resets; it says it resets the keys too', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx();
  let resets = 0;
  ctx.events.on(EV.UI_RESET_SETTINGS, () => resets++);
  const toasts = [];
  const panel = createSettingsPanel(ctx, { closePanel() {}, toast: (t) => toasts.push(t) });
  panel.show();
  const reset = panel.el.querySelector('[data-id="reset"]');
  reset.click();
  assert.equal(resets, 0, 'the first press only arms it');
  assert.equal(reset.dataset.sound, 'click', 'and sounds a click, as before');
  assert.match(reset.textContent, /Press again to reset/);
  reset.click();
  assert.equal(resets, 1, 'the second press resets');
  assert.equal(reset.dataset.sound, 'confirm', 'with the confirm sound');
  assert.match(panel.el.querySelector('.sh-gentle__why--item').textContent, /keys/i, 'the line says the keys reset too');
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

test('controls: Reset to defaults asks first; Reset resets the keys, Cancel changes nothing', opts, async () => {
  const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
  const { ctx, resets } = controlsCtx(await bindingRows());
  const panel = createControlsPanel(ctx, shell);
  panel.show();
  panel.openCustom();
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
  panel.openCustom();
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

test('settings (v4): CONTROLS is a line of Settings after the categories (Home has one door, the gear); About and the version at the foot', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx } = makeCtx({ state: 'menu' });
  const opened = [];
  const panel = createSettingsPanel(ctx, { ...shell, openPanel: (p) => opened.push(p) });
  panel.show();
  panel.focusTarget().focus();
  for (let i = 0; i < 6; i++) key('ArrowDown');
  assert.equal(active(), 'controls', 'after the six categories');
  globalThis.document.activeElement.click();
  assert.deepEqual(opened, ['controls']);
  key('ArrowDown');
  assert.equal(active(), 'reset', 'then the reset');
  const about = panel.el.querySelector('.sh-gentle__about');
  assert.ok(about, 'an About line');
  assert.match(about.textContent, /^About · v\d+\.\d+\.\d+ · Licences$/);
  // The licences of what the game bundles (the icons, the fonts), served beside the game.
  const link = about.querySelector('a');
  assert.ok(link, 'a link to the licences');
  assert.equal(link.textContent, 'Licences');
  assert.equal(link.getAttribute('href'), 'licenses/index.html', 'page-relative (a portal serves the game under a path)');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.match(link.getAttribute('rel') || '', /noopener/);
  panel.hide();
  panel.dispose();
});
