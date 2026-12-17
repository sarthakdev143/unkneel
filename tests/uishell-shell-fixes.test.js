// Shell fixes from the UI review: viewport scrolling, callsign on the menu,
// join refusals, loadout deltas, and the controls clear affordance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEventBus } from '../shared/events.js';
import { EV } from '../shared/events.js';
import { canStubCss } from './support/cssStub.js';
import { installDom } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

function sheet(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

test('dialogs: one scroll rule, a fade only while more is below, no permanent mask', () => {
  const shell = sheet('client/src/ui/shell/shell.css');
  const panels = sheet('client/src/ui/shell/panels.css');
  const profile = sheet('client/src/ui/shell/profile.css');
  assert.match(shell, /\.sh-scroll\b/);
  const scroll = ruleBody(shell, '.sh-scroll');
  assert.match(scroll, /overflow-y:\s*auto/);
  assert.match(scroll, /scrollbar-width:\s*thin/);
  const fade = ruleBody(shell, '.sh-scroll.is-more');
  assert.match(fade, /mask-image:/);
  // Settings v3 fades an edge of its rows' window only while a row is cut there (gentle.css is-clip-b).
  const gentle = sheet('client/src/ui/shell/gentle.css');
  assert.equal(/mask-image:/.test(ruleBody(gentle, '.sh-gentle__win')), false, 'settings must not fade the last row once it is scrolled into view');
  assert.match(ruleBody(gentle, '.sh-gentle__win.is-clip-b'), /mask-image:/);
  assert.equal(/mask-image:/.test(ruleBody(profile, '.sh-prof__pages')), false, 'profile must not fade the last row once it is scrolled into view');
  assert.match(ruleBody(shell, '.sh-dialog--page .sh-dialog__body'), /overflow:\s*hidden/);
  assert.match(ruleBody(shell, '.sh-modal .sh-dialog'), /min-height:\s*0/);
});

test('home menu (v4): the challenges are a dialog of their own; a long name gives way, the count and the XP never wrap', () => {
  const chal = sheet('client/src/ui/shell/challenges.css');
  // The name column gives way (min-width 0); the figures beside it stay on their one line.
  assert.match(ruleBody(chal, '.sh-chl__name'), /min-width:\s*0/);
  // No checkbox (polish 1): nothing in the sheet draws an empty square on a row; the bar shows progress.
  assert.doesNotMatch(chal, /\.sh-chl__mark/, 'no mark column, no box');
  assert.match(ruleBody(chal, '.sh-chl__bar'), /height:\s*calc\(3 \* var\(--u\)\)/, 'a bar you can see');
  assert.match(chal, /\.sh-chl__count,\s*\.sh-chl__xp\s*\{[^}]*white-space:\s*nowrap/);
  assert.equal(/backdrop-filter/.test(chal), false, 'no glass');
  // Home itself shows only a count (the badge), never the list, and no next unlock.
  const menu = sheet('client/src/ui/shell/menu.css');
  assert.equal(/sh-daily|sh-me__next/.test(menu), false);
});

// (UX journey B6: the clear x now shows on the hovered or focused row and always on touch;
// tests/uishell-ux-b.test.js pins that. Hover-free it is still reachable by keyboard: a focused row shows it.)

function listeners() {
  const map = new Map();
  return {
    addEventListener(type, fn, options) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
      void options;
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
    tagName: String(tag).toUpperCase(),
    children: [],
    dataset: {},
    attributes: {},
    textContent: '',
    value: '',
    title: '',
    disabled: false,
    isConnected: true,
    scrollHeight: 0,
    clientHeight: 0,
    scrollTop: 0,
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
      if (name === 'title') el.title = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attributes, name) ? el.attributes[name] : null;
    },
    append(...kids) {
      for (const k of kids) el.children.push(typeof k === 'string' ? { textContent: k, children: [] } : k);
    },
    replaceChildren(...kids) {
      el.children = [];
      el.append(...kids);
    },
    replaceWith() {},
    focus() {},
    setPointerCapture(id) {
      el.captured = id;
    },
    ...listeners(),
  };
  return el;
}

function install() {
  globalThis.document = { createElement: element, createElementNS: (ns, tag) => element(tag), activeElement: null };
  globalThis.window = listeners();
}

function all(root, cls, out = []) {
  if (root.classList?.contains(cls)) out.push(root);
  for (const k of root.children || []) all(k, cls, out);
  return out;
}

test('bindScrollFade: the fade is on only while more content sits below the fold', async () => {
  install();
  try {
    const { bindScrollFade } = await import('../client/src/ui/shell/frame.js');
    assert.equal(typeof bindScrollFade, 'function');
    const el = element('div');
    el.scrollHeight = 400;
    el.clientHeight = 100;
    el.scrollTop = 0;
    const fade = bindScrollFade(el);
    assert.equal(el.classList.contains('sh-scroll'), true);
    assert.equal(el.classList.contains('is-more'), true);
    el.scrollTop = 298;
    el.fire('scroll');
    assert.equal(el.classList.contains('is-more'), false, 'the last row is fully visible at the end');
    el.scrollTop = 0;
    fade.sync();
    assert.equal(el.classList.contains('is-more'), true);
    // A few pixels of leftover padding is not a hidden row: the 28px fade would
    // dim a panel that already fits. A real row (the pause menu's LEAVE MATCH) still fades.
    el.scrollHeight = 108;
    el.clientHeight = 100;
    el.scrollTop = 0;
    fade.sync();
    assert.equal(el.classList.contains('is-more'), false);
    el.scrollHeight = 134;
    fade.sync();
    assert.equal(el.classList.contains('is-more'), true);
    fade.dispose();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('callsign: an empty field becomes Operator-NNNN; a typed invalid name is the only scold', async () => {
  const { callsignForRoom, callsignEditInvalid } = await import('../client/src/ui/shell/model.js');
  assert.equal(callsignForRoom('Vik', () => 0.0412), 'Vik');
  assert.equal(callsignForRoom('', () => 0.0412), 'Operator-0412');
  assert.equal(callsignForRoom('   ', () => 0.0412), 'Operator-0412');
  assert.equal(callsignEditInvalid(''), false);
  assert.equal(callsignEditInvalid('   '), false);
  assert.equal(callsignEditInvalid('Vik'), false);
  assert.equal(callsignEditInvalid('a'), true, 'typed, too short: validate on edit or submit');
});

test('unlockNote: no sign-in copy when Google is not configured', async () => {
  const { unlockNote } = await import('../client/src/ui/shell/model.js');
  // Held is a guest with no row yet (I1): its first match keeps its picks, with or without sign-in.
  for (const config of [undefined, { google: 'g' }, { google: '' }]) assert.equal(unlockNote('held', 5, config), 'Play a match to wear it');
  assert.equal(unlockNote('locked', 12, { google: 'g' }), 'Level 12');
  assert.equal(unlockNote('locked', 12, { google: '' }), 'Unlocks at level 12');
  assert.equal(unlockNote('equipped', 1, { google: '' }), 'Equipped');
});

test('stat deltas: labelled vs equipped, and blank when the preview is the equipped item', async () => {
  const { statDeltaText, statCompareLabel } = await import('../client/src/ui/shell/model.js');
  assert.equal(statDeltaText(34), '+34');
  assert.equal(statDeltaText(-20), '−20');
  assert.equal(statDeltaText(0), '');
  assert.equal(statCompareLabel([0, 0, 0]), '');
  assert.equal(statCompareLabel([34, -20, 0]), 'vs equipped');
});

test('joinFieldError: the room refusals, and nothing else', async () => {
  const { joinFieldError } = await import('../client/src/ui/shell/model.js');
  assert.equal(joinFieldError({ code: 'ROOM_NOT_FOUND', message: 'No room with that code.' }), 'No room with that code.');
  assert.equal(joinFieldError({ code: 'ROOM_FULL', message: 'That room is full.' }), 'That room is full.');
  assert.equal(joinFieldError({ code: 'NAME_INVALID', message: 'That callsign is not allowed.' }), 'That callsign is not allowed.');
  assert.equal(joinFieldError({ code: 'NOT_ALLOWED', message: 'Preview only.' }), null);
  assert.equal(joinFieldError({ code: 'VERSION', message: 'Update.' }), null);
  assert.equal(joinFieldError(null), null);
});

test('menu join row: NET_ERROR marks the code, writes the note and toasts', async () => {
  install();
  try {
    const { createMenuJoinFeedback } = await import('../client/src/ui/shell/menuJoin.js');
    const events = createEventBus();
    const code = element('input');
    const note = element('p');
    const toasts = [];
    const off = createMenuJoinFeedback(events, { code, note, toast: (...args) => toasts.push(args) });
    events.emit(EV.NET_ERROR, { code: 'NOT_ALLOWED', message: 'Preview only.' });
    assert.equal(note.textContent, '');
    assert.deepEqual(toasts, []);
    events.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
    assert.equal(code.classList.contains('is-invalid'), true);
    assert.equal(note.classList.contains('is-invalid'), true);
    assert.equal(note.textContent, 'No room with that code.');
    assert.deepEqual(toasts, [['No room with that code.', 'error']]);
    off();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('join panel: NET_ERROR shows the message by the field, toasts it, and the button can be pressed again', async () => {
  install();
  try {
    const { createJoinPanel } = await import('../client/src/ui/shell/panelJoin.js');
    const events = createEventBus();
    const toasts = [];
    const ctx = {
      events,
      params: { room: 'ZZZZZ', offline: false },
      settings: { get: () => 'Vik' },
      net: { getStatus: () => 'open' },
    };
    const panel = createJoinPanel(ctx, {
      closePanel() {},
      dismissJoin() {},
      sound() {},
      toast: (...args) => toasts.push(args),
    });
    panel.show();
    const joinBtn = all(panel.el, 'bl-btn--primary').find((b) => /Join room/.test((b.textContent || '') + (b.children || []).map((c) => c.textContent || '').join('')));
    assert.ok(joinBtn, 'the join button is there');
    joinBtn.fire('click');
    events.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
    const note = all(panel.el, 'sh-join__note')[0];
    assert.equal(note.textContent, 'No room with that code.');
    assert.equal(note.classList.contains('is-invalid'), true);
    assert.equal(joinBtn.disabled, false);
    assert.deepEqual(toasts, [['No room with that code.', 'error']]);
    panel.dispose();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('private room panel: a refused join code marks the field, writes the note and toasts', opts, async () => {
  const dom = installDom();
  try {
    const { createRoomPanel } = await import('../client/src/ui/shell/panelRoom.js');
    const events = createEventBus();
    const toasts = [];
    const view = createRoomPanel({
      events,
      params: {},
      settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined), set() {} },
      game: { getSelectableMaps: () => [] },
      net: { getWelcome: () => ({}), getStatus: () => 'open' },
      session: { offline: false },
      debug: { reportError() {} },
    }, { closePanel() {}, sound() {}, toast: (...args) => toasts.push(args) });
    dom.doc.body.append(view.el);
    view.show();
    events.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
    assert.equal(view.el.querySelector('.sh-room__code').classList.contains('is-invalid'), true);
    const note = view.el.querySelector('.sh-room__note');
    assert.equal(note.classList.contains('is-invalid'), true);
    assert.equal(note.textContent, 'No room with that code.');
    assert.deepEqual(toasts, [['No room with that code.', 'error']]);
    view.dispose();
  } finally {
    dom.restore();
  }
});

test('armClick: pointerdown captures the pointer so the first press activates', async () => {
  install();
  try {
    const { armClick } = await import('../client/src/ui/shell/menuNav.js');
    const el = element('button');
    const hits = [];
    armClick(el, () => hits.push('click'));
    el.fire('pointerdown', { button: 0, pointerId: 4 });
    assert.equal(el.captured, 4);
    el.fire('click', { button: 0 });
    assert.deepEqual(hits, ['click']);
    el.disabled = true;
    el.fire('click', { button: 0 });
    assert.deepEqual(hits, ['click'], 'a disabled item does not activate');
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});
