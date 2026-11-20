// Shell fixes from the UI review: viewport scrolling, callsign on the menu,
// join refusals, loadout deltas, and the controls clear affordance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEventBus } from '../shared/events.js';
import { EV } from '../shared/events.js';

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
  assert.equal(/mask-image:/.test(ruleBody(panels, '.sh-settings__body')), false, 'settings must not fade the last row once it is scrolled into view');
  assert.equal(/mask-image:/.test(ruleBody(profile, '.sh-prof__pages')), false, 'profile must not fade the last row once it is scrolled into view');
  assert.match(ruleBody(shell, '.sh-dialog--page .sh-dialog__body'), /overflow:\s*hidden/);
  assert.match(ruleBody(shell, '.sh-modal .sh-dialog'), /min-height:\s*0/);
});

test('home menu: the peek line is muted (B4), the next unlock leads the track, the challenges sit on a plate', () => {
  const menu = sheet('client/src/ui/shell/menu.css');
  const good = ruleBody(menu, ".sh-mid__access[data-tone='good']");
  assert.equal(/--bl-color-accent|--bl-color-good/.test(good), false, 'muted, not the accent or green');
  assert.match(ruleBody(menu, '.sh-mid__access'), /--bl-color-text-dim/);
  // The next unlock is the first stop of the level track, lit in the accent (B6).
  assert.match(ruleBody(menu, '.sh-stop.is-next .sh-stop__name'), /--bl-color-accent/);
  const chal = ruleBody(menu, '.sh-menu .sh-side__chal');
  assert.match(chal, /background:/);
  assert.equal(/backdrop-filter/.test(chal), false);
  // The caption is one quiet footer line: a long one is cut, it never moves the layout.
  assert.match(ruleBody(menu, '.sh-menu__caption'), /white-space:\s*nowrap/);
  assert.match(ruleBody(menu, '.sh-menu__caption'), /text-overflow:\s*ellipsis/);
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

test('unlockNote and leanUnlockLine: no sign-in copy when Google is not configured', async () => {
  const { unlockNote } = await import('../client/src/ui/shell/model.js');
  const { leanUnlockLine } = await import('../client/src/ui/hud/hints.js');
  assert.equal(unlockNote('held', 5), 'Sign in to keep');
  assert.equal(unlockNote('held', 5, { google: 'g' }), 'Sign in to keep');
  assert.equal(unlockNote('locked', 12, { google: 'g' }), 'Level 12');
  assert.equal(unlockNote('held', 5, { google: '' }), 'Progress is kept on this browser');
  assert.equal(unlockNote('locked', 12, { google: '' }), 'Unlocks at level 12');
  assert.equal(unlockNote('equipped', 1, { google: '' }), 'Equipped');
  assert.equal(leanUnlockLine({ kind: 'guest' }), 'Sign in with Google for 30 days free');
  assert.equal(leanUnlockLine({ kind: 'guest' }, { google: '' }), 'Progress is kept on this browser');
  assert.equal(leanUnlockLine({ kind: 'account' }, { google: '' }), 'Unlock it from the pause menu: invite friends, watch ads or support the game');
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
    const menu = sheet('client/src/ui/shell/screenMenu.js');
    const panel = sheet('client/src/ui/shell/panelJoin.js');
    assert.match(menu, /createMenuJoinFeedback/);
    assert.match(panel, /joinFieldError/);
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

test('controls: the empty second key is "Add a second key", and a filled key has a clear control', async () => {
  install();
  try {
    const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
    const rows = [{ action: 'jump', label: 'Jump', note: '', group: 'move', rebindable: true, codes: ['Space'], keys: ['Space'], alsoOn: [] }];
    const ctx = {
      events: createEventBus(),
      input: { getBindings: () => rows, setBinding: () => [], isBindableCode: () => true, keyLabel: (c) => c, clearBinding() {}, resetBindings() {} },
    };
    const panel = createControlsPanel(ctx, { closePanel() {} });
    panel.show();
    const slots = all(panel.el, 'sh-keys__slot');
    const empty = slots.find((s) => s.classList.contains('is-empty'));
    assert.ok(empty, 'the second slot is the empty one');
    assert.equal(empty.getAttribute('aria-label'), 'Add a second key');
    assert.equal(empty.title, 'Add a second key');
    const remove = all(panel.el, 'sh-keys__remove')[0];
    assert.ok(remove);
    assert.equal(remove.getAttribute('aria-label'), 'Remove Space from Jump');
    assert.equal(remove.textContent, '×');
    panel.dispose();
  } finally {
    delete globalThis.document;
    delete globalThis.window;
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
