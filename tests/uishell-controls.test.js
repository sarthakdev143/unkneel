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
// (The four-column layout test is gone: B12 made the page one category at a time; tests/uishell-ux-b.test.js pins the grouping.)
