// The Controls panel's key capture (client/src/ui/shell/panelControls.js) against a minimal
// stand-in DOM: just enough elements for the panel to render its rows and for a slot to be
// clicked, plus a window that delivers the capture's wheel events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../shared/events.js';

function listeners() {
  const map = new Map();
  return {
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      map.set(type, (map.get(type) || []).filter((f) => f !== fn));
    },
    fire(type, event = {}) {
      const e = { type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {}, ...event };
      for (const fn of [...(map.get(type) || [])]) fn(e);
      return e;
    },
  };
}

function element(tag) {
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    attributes: {},
    textContent: '',
    isConnected: true,
    style: { setProperty() {} },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, on = !classes.has(n)) => (on ? classes.add(n) : classes.delete(n), on),
    },
    get className() {
      return [...classes].join(' ');
    },
    set className(value) {
      classes.clear();
      for (const n of String(value).split(/\s+/)) if (n) classes.add(n);
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value);
    },
    append(...kids) {
      for (const k of kids) el.children.push(typeof k === 'string' ? { textContent: k, children: [] } : k);
    },
    replaceChildren(...kids) {
      el.children = [];
      el.append(...kids);
    },
    ...listeners(),
  };
  return el;
}

function install() {
  const win = listeners();
  globalThis.document = { createElement: element, createElementNS: (ns, tag) => element(tag), activeElement: null };
  globalThis.window = win;
  return win;
}

function find(root, cls) {
  if (root.classList?.contains(cls)) return root;
  for (const k of root.children || []) {
    const hit = find(k, cls);
    if (hit) return hit;
  }
  return null;
}

test('capture: a sideways scroll (deltaY 0) binds nothing; wheel up and down bind their own direction', async () => {
  const win = install();
  try {
    const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
    const bound = [];
    const rows = [{ action: 'jump', label: 'Jump', note: '', group: 'move', rebindable: true, codes: ['Space'], keys: ['Space'], alsoOn: [] }];
    const ctx = {
      events: createEventBus(),
      input: {
        getBindings: () => rows,
        setBinding: (action, index, code) => (bound.push([action, index, code]), []),
        isBindableCode: () => true,
        keyLabel: (code) => code,
        clearBinding() {},
        resetBindings() {},
      },
    };
    const panel = createControlsPanel(ctx, { closePanel() {} });
    panel.show();
    const capture = () => {
      const slot = find(panel.el, 'sh-keys__slot');
      assert.ok(slot, 'the jump row has a key slot');
      slot.fire('click');
      assert.ok(slot.classList.contains('is-capturing'), 'waiting for a key');
      return slot;
    };
    const slot = capture();
    const sideways = win.fire('wheel', { deltaX: 40, deltaY: 0 });
    assert.deepEqual(bound, [], 'a horizontal tilt or sideways swipe is no wheel direction the game ever reads');
    assert.ok(slot.classList.contains('is-capturing'), 'still waiting for a key');
    assert.equal(sideways.defaultPrevented, true, 'and it does not scroll the panel meanwhile');
    win.fire('wheel', { deltaY: -120 });
    assert.deepEqual(bound, [['jump', 0, 'WheelUp']]);
    capture();
    win.fire('wheel', { deltaY: 120 });
    assert.deepEqual(bound, [['jump', 0, 'WheelUp'], ['jump', 0, 'WheelDown']]);
    win.fire('wheel', { deltaY: 120 });
    assert.equal(bound.length, 2, 'the capture is over');
    panel.dispose();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('tabs: a vertical strip (the pages’ category lists) also steps with Up / Down; a plain one does not', async () => {
  install();
  try {
    const { tabs } = await import('../client/src/ui/shell/controls.js');
    const items = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }];
    const picked = [];
    const sounds = [];
    const hadCustomEvent = 'CustomEvent' in globalThis;
    if (!hadCustomEvent) globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
    const strip = tabs({ items, value: 'a', vertical: true, onChange: (id) => picked.push(id) });
    strip.el.dispatchEvent = (e) => sounds.push(e.detail);
    assert.ok(strip.el.classList.contains('bl-tabs--vertical'));
    assert.equal(strip.el.attributes['aria-orientation'], 'vertical');
    assert.equal(strip.el.fire('keydown', { key: 'ArrowDown' }).defaultPrevented, true);
    assert.equal(strip.value, 'b');
    strip.el.fire('keydown', { key: 'ArrowUp' });
    strip.el.fire('keydown', { key: 'ArrowUp' });
    assert.equal(strip.value, 'c', 'Up from the first wraps to the last, as Left does');
    strip.el.fire('keydown', { key: 'ArrowRight' });
    assert.equal(strip.value, 'a', 'Left / Right still step');
    assert.deepEqual(picked, ['b', 'a', 'c', 'a']);
    assert.deepEqual(sounds, ['toggle', 'toggle', 'toggle', 'toggle']);
    const plain = tabs({ items, value: 'a' });
    assert.equal(plain.el.classList.contains('bl-tabs--vertical'), false);
    assert.equal(plain.el.fire('keydown', { key: 'ArrowDown' }).defaultPrevented, false, 'Down is left to the shell (it walks the panel)');
    assert.equal(plain.value, 'a');
    if (!hadCustomEvent) delete globalThis.CustomEvent;
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('layout: the lean rows sit at the top of the Combat column, not in Movement (the panel fits 1366 x 657)', async () => {
  install();
  try {
    const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
    const { ACTIONS, DEFAULT_BINDINGS } = await import('../client/src/core/bindings.js');
    const rows = ACTIONS.map((a) => ({ action: a.action, label: a.label, note: a.note || '', group: a.group, rebindable: true, codes: DEFAULT_BINDINGS[a.action], keys: DEFAULT_BINDINGS[a.action], alsoOn: [] }));
    const ctx = { events: createEventBus(), input: { getBindings: () => rows, setBinding: () => [], isBindableCode: () => true, keyLabel: (c) => c, clearBinding() {}, resetBindings() {} } };
    const panel = createControlsPanel(ctx, { closePanel() {} });
    panel.show();
    const text = (n) => (n.textContent || '') + (n.children || []).map(text).join('');
    const all = (root, cls, out = []) => {
      if (root.classList?.contains(cls)) out.push(root);
      for (const k of root.children || []) all(k, cls, out);
      return out;
    };
    const columns = all(panel.el, 'sh-keys__col');
    assert.equal(columns.length, 4);
    const sections = columns.map((col) => all(col, 'sh-keys__group').map((g) => ({ title: text(all(g, 'sh-kicker')[0]), rows: all(g, 'sh-keys__name').map(text) })));
    assert.ok(!sections[0][0].rows.some((r) => /Lean/.test(r)), `Movement holds no lean row: ${sections[0][0].rows}`);
    assert.equal(sections[1].length, 1);
    assert.equal(sections[1][0].title, 'Combat');
    assert.deepEqual(sections[1][0].rows.slice(0, 3), ['Lean left', 'Lean right', 'Fire'], 'peek, then fire');
    // No column holds more rows than the tallest the four-column layout was sized for (8).
    for (const col of sections) assert.ok(col.reduce((n, s) => n + s.rows.length, 0) <= 8, JSON.stringify(col));
    panel.dispose();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});
