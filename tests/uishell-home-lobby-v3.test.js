// Home and Lobby v3 "gentle" (approved by the owner on 2026-11-20; CONTRACT 9.12): the Pause's
// language (a short text column, hairlines, one muted brass tick) over the drone flyover. These
// tests pin what the screens do and how a keyboard and a gamepad move through them. The arrows run
// the real path a browser takes: keys.js on window in the capture phase, then the screen's own
// capture handler, then the focused control; a pad's d-pad and B arrive as the same keydowns on the
// focused element (core/input.js dispatchMenuKey), and pad A clicks a focused button. A small DOM
// stands in for the browser, with the few CSS rules that hide things (is-hidden, the closed code
// boxes, the closed match setup) so the walk skips what a player cannot see. The real browser run
// is tools/nav-check-home-lobby.mjs.
import { canStubCss } from './support/cssStub.js';
import { createSessionKind, TRAINING_FAILED } from '../client/src/core/sessionKind.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT, botLoadout } from '../shared/loadouts.js';
import { TEAM, MODE_IDS } from '../shared/constants.js';
import { modeBrief, TRAINING_OPEN_MS } from '../client/src/ui/shell/model.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      menu: await import('../client/src/ui/shell/screenMenu.js'),
      homeMode: await import('../client/src/ui/shell/homeMode.js'),
      callsign: await import('../client/src/ui/shell/callsign.js'),
      lobby: await import('../client/src/ui/shell/screenLobby.js'),
      roster: await import('../client/src/ui/shell/lobbyRoster.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      model: await import('../client/src/ui/shell/model.js'),
    }
  : null;
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');

// ------------------------------------------------------------ a small DOM ---
class FakeElement {}

/** One compound selector (tag, .class, [attr], [attr="v"], [attr~="v"], :disabled, :not(...)). */
function matchCompound(node, sel) {
  const nots = [];
  let rest = sel.trim().replace(/:not\(([^)]*)\)/g, (_, inner) => {
    nots.push(inner);
    return '';
  });
  let wantDisabled = false;
  rest = rest.replace(/:disabled/g, () => {
    wantDisabled = true;
    return '';
  });
  const tag = rest.match(/^[a-zA-Z][\w-]*/);
  if (tag && node.tagName !== tag[0].toUpperCase()) return false;
  for (const c of rest.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!node.classList.contains(c[1])) return false;
  for (const a of rest.matchAll(/\[([\w-]+)(?:(~?=)"([^"]*)")?\]/g)) {
    const v = node.getAttribute(a[1]);
    if (v === null) return false;
    if (a[2] === '=' && v !== a[3]) return false;
    if (a[2] === '~=' && !v.split(/\s+/).includes(a[3])) return false;
  }
  if (wantDisabled && !node.disabled) return false;
  for (const n of nots) if (matchCompound(node, n)) return false;
  return true;
}
function matchList(node, selector) {
  for (const part of selector.split(',')) {
    assert.ok(!/\S\s+\S/.test(part.trim().replace(/\[[^\]]*\]|\([^)]*\)/g, '')), `no descendant selectors in this DOM: ${selector}`);
    if (matchCompound(node, part)) return true;
  }
  return false;
}
const dataKey = (name) => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function installDom() {
  const timers = [];
  const doc = { activeElement: null, hidden: false, addEventListener() {}, removeEventListener() {} };
  const windowListeners = [];
  /** The CSS that hides things on these screens, for offsetParent (what focusables() reads). */
  function hiddenByCss(n) {
    const parent = n.parentElement;
    if (n.classList.contains('is-hidden')) return true;
    if (n.classList.contains('sh-menu__joinrow') && parent && !parent.classList.contains('is-open')) return true;
    if (n.classList.contains('sh-lobby__setup') && parent && !parent.classList.contains('is-setup')) return true;
    if (n.classList.contains('sh-lobby__menu') && parent && parent.classList.contains('is-setup')) return true;
    if (n.classList.contains('sh-menu__joinbtn') && n.disabled) return true;
    return false;
  }
  function element(tag) {
    const listeners = [];
    const classes = new Set();
    const attrs = {};
    let tabIndex = null;
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentElement: null,
      dataset: {},
      style: { setProperty(k, v) { this[k] = v; } },
      value: '',
      disabled: false,
      type: '',
      title: '',
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      get className() {
        return [...classes].join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v).split(/\s+/)) if (c) classes.add(c);
      },
      classList: {
        add: (...n) => n.forEach((c) => classes.add(c)),
        remove: (...n) => n.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle(c, on = !classes.has(c)) {
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      get tabIndex() {
        return tabIndex ?? (node.tagName === 'BUTTON' || node.tagName === 'INPUT' ? 0 : -1);
      },
      set tabIndex(v) {
        tabIndex = Number(v);
        attrs.tabindex = String(v);
      },
      get textContent() {
        return node.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
      },
      set textContent(v) {
        node.children.length = 0;
        if (v !== '') node.children.push({ nodeType: 3, data: String(v), parentElement: node });
      },
      get childElementCount() {
        return node.children.filter((c) => c.nodeType === 1).length;
      },
      get firstElementChild() {
        return node.children.find((c) => c.nodeType === 1) || null;
      },
      get firstChild() {
        return node.children[0] || null;
      },
      setAttribute(name, value) {
        if (name === 'class') node.className = value;
        else if (name === 'tabindex') node.tabIndex = value;
        else attrs[name] = String(value);
      },
      getAttribute(name) {
        if (name.startsWith('data-')) {
          const v = node.dataset[dataKey(name)];
          return v === undefined ? null : String(v);
        }
        if (name === 'disabled') return node.disabled ? '' : null;
        return name in attrs ? attrs[name] : null;
      },
      removeAttribute(name) {
        if (name === 'disabled') node.disabled = false;
        delete attrs[name];
      },
      addEventListener(type, fn, capture) {
        listeners.push({ type, fn, capture: capture === true || capture?.capture === true });
      },
      removeEventListener(type, fn) {
        const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
        if (i >= 0) listeners.splice(i, 1);
      },
      _run(e, phase) {
        for (const l of listeners.slice()) {
          if (l.type !== e.type) continue;
          if (phase === 'capture' && !l.capture) continue;
          if (phase === 'bubble' && l.capture) continue;
          e.currentTarget = node;
          l.fn(e);
        }
      },
      append(...kids) {
        for (const kid of kids) {
          if (kid == null || kid === false) continue;
          const k = typeof kid === 'string' ? { nodeType: 3, data: kid, parentElement: null } : kid;
          k.parentElement?._drop?.(k);
          k.parentElement = node;
          node.children.push(k);
        }
      },
      _drop(kid) {
        const i = node.children.indexOf(kid);
        if (i >= 0) node.children.splice(i, 1);
      },
      replaceChildren(...kids) {
        for (const k of node.children) if (k.nodeType === 1) k.parentElement = null;
        node.children.length = 0;
        node.append(...kids);
      },
      remove() {
        node.parentElement?._drop(node);
        node.parentElement = null;
      },
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === node) return true;
        return false;
      },
      compareDocumentPosition(other) {
        const order = [];
        let root = node;
        while (root.parentElement) root = root.parentElement;
        const walk = (n) => {
          order.push(n);
          for (const c of n.children) if (c.nodeType === 1) walk(c);
        };
        walk(root);
        return order.indexOf(other) > order.indexOf(node) ? 4 : 2;
      },
      matches: (selector) => matchList(node, selector),
      closest(selector) {
        for (let n = node; n; n = n.parentElement) if (matchList(n, selector)) return n;
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.nodeType !== 1) continue;
            if (matchList(c, selector)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector: (selector) => node.querySelectorAll(selector)[0] || null,
      get offsetParent() {
        for (let n = node; n; n = n.parentElement) if (hiddenByCss(n)) return null;
        return {};
      },
      getClientRects: () => [],
      focus() {
        if (doc.activeElement === node || node.offsetParent === null || node.disabled) return;
        const old = doc.activeElement;
        doc.activeElement = node;
        if (old) {
          dispatch(old, 'blur', {}, false);
          dispatch(old, 'focusout', {}, true);
        }
        dispatch(node, 'focus', {}, false);
        dispatch(node, 'focusin', {}, true);
      },
      blur() {
        if (doc.activeElement !== node) return;
        doc.activeElement = null;
        dispatch(node, 'blur', {}, false);
      },
      click() {
        if (node.disabled) return;
        dispatch(node, 'click', { button: 0 }, true);
      },
      /** Test helper: this node's own listeners only. */
      fire(type, init = {}) {
        return dispatch(node, type, init, false);
      },
    };
    Object.setPrototypeOf(node, FakeElement.prototype);
    return node;
  }
  /** A browser's dispatch: window capture, the ancestors' capture, the target, the ancestors' bubble. */
  function dispatch(target, type, init, bubbles) {
    const e = {
      type,
      target,
      key: '',
      button: 0,
      repeat: false,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        e.defaultPrevented = true;
      },
      stopPropagation() {
        e.stopped = true;
      },
      ...init,
    };
    const path = [];
    for (let n = target.parentElement; n; n = n.parentElement) path.unshift(n);
    if (bubbles) for (const l of windowListeners.filter((x) => x.type === type && x.capture)) if (!e.stopped) l.fn(e);
    if (bubbles) for (const n of path) if (!e.stopped) n._run(e, 'capture');
    if (!e.stopped) target._run(e, 'all');
    if (bubbles) for (const n of path.slice().reverse()) if (!e.stopped) n._run(e, 'bubble');
    return e;
  }
  doc.createElement = element;
  doc.createElementNS = (_ns, tag) => element(tag);
  doc.createTextNode = (t) => ({ nodeType: 3, data: t });
  const saved = {};
  for (const k of ['document', 'window', 'Element', 'Image', 'location', 'requestAnimationFrame', 'setTimeout', 'clearTimeout', 'CustomEvent']) saved[k] = globalThis[k];
  globalThis.document = doc;
  globalThis.Element = FakeElement;
  globalThis.window = {
    addEventListener: (type, fn, capture) => windowListeners.push({ type, fn, capture: capture === true }),
    removeEventListener: (type, fn) => {
      const i = windowListeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) windowListeners.splice(i, 1);
    },
  };
  globalThis.Image = class {
    set src(v) {
      this._src = v;
    }
  };
  globalThis.location = { hostname: 'play.example', origin: 'https://play.example', pathname: '/' };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.setTimeout = (fn) => {
    timers.push(fn);
    return timers.length;
  };
  globalThis.clearTimeout = () => {};
  globalThis.CustomEvent = class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  /** A key on the focused element, as a keyboard or core/input.js dispatchMenuKey sends it; Enter
   * or Space on a focused button presses it, as a browser does (pad A clicks it directly). */
  function press(key, init = {}) {
    const target = doc.activeElement;
    assert.ok(target, `something has the focus before ${key}`);
    const e = dispatch(target, 'keydown', { key, code: key, ...init }, true);
    if (!e.defaultPrevented && (key === 'Enter' || key === ' ') && target.tagName === 'BUTTON') target.click();
    return e;
  }
  return {
    doc,
    press,
    flush() {
      while (timers.length) timers.shift()();
    },
    restore() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    },
  };
}

const textOf = (n) => (n.nodeType === 3 ? n.data : n.children.map(textOf).join(''));
const all = (root, cls) => root.querySelectorAll(`.${cls}`);
const one = (root, cls) => root.querySelector(`.${cls}`);
/** The control that has the focus, named the way a player would say it. */
const name = (dom) => {
  const a = dom.doc.activeElement;
  if (!a) return 'none';
  return a.dataset.id || a.getAttribute('aria-label') || textOf(a.querySelector('.sh-lobby__label') || a) || a.className;
};
/** Identity, never deep equality, on DOM nodes: a failing deepEqual would print the whole tree. */
const focused = (dom, el, msg = 'the focus') => assert.ok(dom.doc.activeElement === el, `${msg} (the focus is on ${name(dom)})`);

/** Runs `fn` with the DOM, keys.js listening on window for `screen`, and the timers in hand. */
async function withScreen(make, fn) {
  const dom = installDom();
  try {
    const built = make();
    const keys = mod.keys.createKeys({ roots: [built.screen.el], scope: () => built.screen.el, onEscape: () => built.screen.onEscape?.() || false, onMove() {} });
    keys.setActive(true);
    built.screen.show();
    await fn({ ...built, dom });
    keys.dispose();
    built.screen.dispose();
  } finally {
    dom.restore();
  }
}

// ------------------------------------------------------------------ home ---
const DAY = 24 * 3600e3;
const GUEST = {
  kind: 'guest', name: 'Vik', level: 14, xp: 0, owned: [], equipped: {}, streak: { days: 4, bonusXp: 300 }, supporter: false, loadoutSlots: 1,
  challenges: [
    { id: 'd1', period: 'daily', label: 'Get 25 kills', progress: 17, target: 25, xp: 600, done: false, endsAt: Date.now() + DAY / 2 },
    { id: 'd2', period: 'daily', label: 'Win 2 matches', progress: 0, target: 2, xp: 800, done: false, endsAt: Date.now() + DAY / 2 },
    { id: 'w1', period: 'weekly', label: 'Get 150 kills', progress: 3, target: 150, xp: 3000, done: false, endsAt: Date.now() + DAY },
  ],
};
function homeFixture({ profile = GUEST, status = 'open', config = { google: '', support: 'https://buymeacoffee.com/x' }, callsign = 'Vik' } = {}) {
  return () => {
    const events = createEventBus();
    const opened = [];
    const sent = [];
    for (const ev of [EV.UI_QUICK_PLAY, EV.UI_CREATE_ROOM, EV.UI_JOIN_ROOM, EV.UI_SET_SETTING]) events.on(ev, (p) => sent.push([ev, p]));
    const ctx = {
      events,
      settings: { get: (k) => (k === 'callsign' ? callsign : undefined) },
      params: {},
      net: { getStatus: () => status, getPing: () => 24 },
      input: { getBindings: () => [] },
      game: { getProfile: () => profile, getAccountConfig: () => config, getAccountStatus: () => ({ status: 'guest' }) },
    };
    const shell = { sound() {}, toast() {}, openPanel: (p) => opened.push(p), isJoinDismissed: () => false, getPanel: () => null };
    const screen = mod.menu.createMenuScreen(ctx, shell);
    return { screen, events, opened, sent };
  };
}
const item = (screen, id) => screen.el.querySelector(`[data-id="${id}"]`);

/** Home v4 "clean" (CONTRACT 9.12): a Home whose server status can change under it. */
function homeV4({ profile = GUEST, config = { google: '', support: 'https://buymeacoffee.com/x' }, callsign = 'Vik', status = 'open' } = {}) {
  const net = { status };
  const store = { callsign };
  return () => {
    // The fixture's ctx, with a live status and a callsign that a setting really changes.
    const events = createEventBus();
    const opened = [];
    const sent = [];
    for (const ev of [EV.UI_QUICK_PLAY, EV.UI_CREATE_ROOM, EV.UI_JOIN_ROOM, EV.UI_SET_SETTING, EV.UI_TRAINING]) events.on(ev, (p) => sent.push([ev, p]));
    events.on(EV.UI_SET_SETTING, (p) => {
      store[p.key] = p.value;
    });
    const ctx = {
      events,
      settings: { get: (k) => store[k] },
      params: {},
      session: createSessionKind({}),
      net: { getStatus: () => net.status, getPing: () => 24 },
      input: { getBindings: () => [] },
      game: { getProfile: () => profile, getAccountConfig: () => config, getAccountStatus: () => ({ status: 'guest' }), getLoadout: () => store.loadout || null },
    };
    const sounds = [];
    const shell = { sound: (id) => sounds.push(id), toast() {}, openPanel: (p) => opened.push(p), isJoinDismissed: () => false, getPanel: () => null };
    const screen = mod.menu.createMenuScreen(ctx, shell);
    return { screen, events, opened, sent, net, store, ctx, sounds };
  };
}
/** What a player can read on the screen: every text that is not hidden. */
function visibleText(node) {
  if (node.nodeType === 3) return node.data;
  if (node.classList?.contains('is-hidden') || node.hidden) return '';
  return node.children.map(visibleText).join(' ');
}

test('home v4: eight things: the logo, the chip and the gear, PLAY (the one filled button: the mode it plays and the way to change it), four tiles; nothing else', opts, async () => {
  await withScreen(homeV4(), ({ screen }) => {
    const logo = one(screen.el, 'sh-logo');
    assert.equal(logo.getAttribute('aria-label'), 'UNKNEEL');
    assert.deepEqual(all(logo, 'sh-logo__mark').concat(all(logo, 'sh-logo__word')).map((i) => i.getAttribute('src')), ['./brand/logo-mark.svg', './brand/wordmark.svg'], 'the two identity slots');
    const buttons = screen.el.querySelectorAll('button').filter((b) => !b.classList.contains('is-hidden'));
    assert.deepEqual(buttons.map((b) => b.dataset.id), ['play', 'modes', 'loadout', 'challenges', 'private', 'training', 'squad', 'profile', 'settings'], 'PLAY and the mode tag in its corner, the grid, the squad line under it, then the corner (Tab order too)');
    // One pool per mode (2026-12-06), one picker (2026-12-07): the modes live in the picker, not in a row.
    assert.equal(screen.el.querySelector('[data-id="tdm"]'), null, 'no TEAM DEATHMATCH button of its own: the picker holds every mode');
    assert.equal(screen.el.querySelector('.sh-home__modes'), null, 'and no row of labels under PLAY any more');
    assert.equal(all(screen.el, 'sh-fill').length, 1, 'one filled button');
    assert.ok(item(screen, 'play').classList.contains('sh-fill'), 'and it is PLAY');
    for (const id of ['loadout', 'challenges', 'private', 'training', 'profile', 'settings']) assert.ok(item(screen, id).classList.contains('sh-tile'), `${id} is a tile`);
    assert.equal(textOf(one(item(screen, 'play'), 'sh-fill__label')), 'Play');
    // firstmin-1: the corner of PLAY's card read TEAM DEATHMATCH while its line said Rise. The card's tag is
    // the mode PLAY plays, CLASSIC; and it is a button of its own: the way to change it (the mode picker).
    const tag = one(screen.el, 'sh-home__mode');
    assert.ok(tag, 'PLAY carries its mode\'s tag');
    assert.equal(tag.tagName, 'BUTTON', 'a button of its own (a button inside a button is not a thing)');
    assert.equal(tag.dataset.id, 'modes', 'the picker it opens');
    assert.ok(tag.parentElement.classList.contains('sh-home__playwrap'), 'it lives in PLAY\'s block');
    assert.equal(textOf(tag), 'Classic', 'it names the mode PLAY plays');
    assert.equal(tag.querySelectorAll('svg').length, 2, 'with the mode\'s glyph and the caret that says it opens');
    assert.doesNotMatch(textOf(item(screen, 'play')), /deathmatch/i, 'never TEAM DEATHMATCH on PLAY');
    assert.equal(textOf(one(item(screen, 'play'), 'sh-fill__sub')), 'Quick match', 'one line inside PLAY, under its tag');
    assert.equal(mod.menu.PLAY_LINE, 'Quick match');
    // The line while a match is found names the mode it is finding (the mode tag test below reads it).
    assert.ok(item(screen, 'cancel').classList.contains('is-hidden'), 'the ✕ only while a match is found');
    assert.equal(textOf(one(item(screen, 'profile'), 'sh-home__name')), 'Vik');
    assert.equal(textOf(one(item(screen, 'profile'), 'sh-emblem__n')), '14', 'the level emblem');
    assert.ok(one(screen.el, 'sh-home__status').classList.contains('is-hidden'), 'nothing is wrong: no status line');
    const words = visibleText(screen.el);
    for (const gone of [/up to 12/i, /Join a public/, /\bv\d+\.\d/, /\d+ ms/, /\[Enter\]/, /Next/, /Daily/, /Guest/, /streak/i, /Enter a callsign/, /New mode/i])
      assert.doesNotMatch(words, gone, `cut from Home: ${gone}`);
    // progression (2026-11-29): XP is said once, in the next unlock pull under the chip, never anywhere else.
    assert.equal(words.match(/\bXP\b/g)?.length, 1, 'one XP: the pull');
    assert.match(textOf(one(screen.el, 'sh-home__pulltext')), /^[\d,]+ XP to /);
    assert.equal(screen.el.querySelectorAll('input').length, 0, 'no callsign field on Home');
    for (const gone of ['sh-menu__kicker', 'sh-menu__playsub', 'sh-menu__daily', 'sh-menu__foot', 'sh-me__xp', 'sh-mid__callsign']) assert.equal(all(screen.el, gone).length, 0, gone);
  });
});

// Guest prune honesty (critique 7.2): a guest whose play is worth keeping is told where it lives, and
// that signing in keeps it everywhere. A fresh guest (nothing earned), an account and a degraded view
// (nothing is saved at all) are not told this.
test('home v4: a guest with progress gets one warning line under the grid; a fresh guest and an account get none; a degraded view is told progress is not being saved (7.3)', opts, async () => {
  const stats = { matches: 3, wins: 1, kills: 9, deaths: 7, assists: 2, headshots: 1, shots: 90, hits: 30, favWeapon: 'kr7' };
  const played = { ...GUEST, xp: 2400, heldXp: 0, stats, degraded: false };
  const withSignin = (profile, google = 'client-id.apps.googleusercontent.com') => homeV4({ profile, config: { google, support: '' } });
  await withScreen(withSignin(played), ({ screen }) => {
    assert.match(visibleText(screen.el), /Guest progress lives on this device — sign in to keep it everywhere/);
  });
  await withScreen(withSignin({ ...played, xp: 0, stats: { ...stats, matches: 1 } }), ({ screen }) => {
    assert.match(visibleText(screen.el), /Guest progress lives on this device — sign in to keep it everywhere/, 'a match alone is progress worth keeping');
  });
  await withScreen(withSignin({ ...played, xp: 0, stats: { ...stats, matches: 0 }, heldXp: 600 }), ({ screen }) => {
    assert.match(visibleText(screen.el), /Guest progress lives on this device — sign in to keep it everywhere/, 'so is held XP');
  });
  await withScreen(withSignin(played, ''), ({ screen }) => {
    const words = visibleText(screen.el);
    assert.match(words, /Guest progress lives on this device/);
    assert.doesNotMatch(words, /sign in/, 'sign-in is not set up: never offers it');
  });
  await withScreen(withSignin(GUEST), ({ screen }) => {
    assert.doesNotMatch(visibleText(screen.el), /Guest progress/, 'a fresh guest has nothing to lose yet');
  });
  await withScreen(withSignin({ ...played, kind: 'account' }), ({ screen }) => {
    assert.doesNotMatch(visibleText(screen.el), /Guest progress/, 'an account is kept by the server');
  });
  await withScreen(withSignin({ ...played, degraded: true }), ({ screen }) => {
    const words = visibleText(screen.el);
    assert.doesNotMatch(words, /Guest progress/, 'a degraded view keeps nothing: never promises the device keeps it');
    assert.match(words, /Progress is not being saved right now/, 'instead it says so plainly (7.3: never a silent demotion)');
  });
  await withScreen(withSignin({ ...played, kind: 'account', degraded: true }), ({ screen }) => {
    assert.match(visibleText(screen.el), /Progress is not being saved right now/, 'an account on a failing store hears it too');
  });
});

// firstrun-1: "Your screen is at 40 Hz…" was a toast low in the middle, over the Training tile, in the
// first 10 s, every week (the owner's screen is 40 Hz). Now a quiet line of Home's own under the profile chip.
test('home v4: a 40 Hz screen gets one plain line under the profile chip, once ever; no toast over the tiles', opts, async () => {
  const saved = globalThis.localStorage;
  const store = new Map();
  try {
    globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
    for (const round of [1, 2]) {
      const frames = [];
      let t = 0;
      const later = [];
      const make = homeV4();
      // Inside the fake DOM (installDom sets its own clock): the screen's frame clock a steady 25 ms (a
      // 40 Hz panel), its settle delay and the line's time kept for the test to run.
      await withScreen(() => {
        globalThis.requestAnimationFrame = (cb) => frames.push(cb);
        globalThis.setTimeout = (fn, ms) => {
          if (ms >= 5000 && ms <= 15000) later.push(fn);
          return 0;
        };
        return make();
      }, ({ screen }) => {
        const corner = one(screen.el, 'sh-home__corner');
        const note = one(screen.el, 'sh-home__screen');
        assert.ok(corner.contains(note), 'in the corner, under the chip and the gear');
        assert.ok(note.hidden, 'nothing measured yet');
        later.shift()?.();
        for (let i = 0; i < 200 && frames.length; i++) frames.shift()((t += 25));
        if (round === 1) {
          assert.equal(note.hidden, false, 'measured at 40 Hz: shown');
          assert.match(textOf(note), /power-saving/);
          assert.ok(store.get('bl.refreshHintShown'), 'remembered');
          later.shift()?.();
          assert.equal(note.hidden, true, 'gone after its time');
        } else {
          assert.equal(note.hidden, true, 'once ever: never again');
        }
      });
    }
  } finally {
    globalThis.localStorage = saved;
  }
  const css = readFileSync(new URL('../client/src/ui/shell/menu.css', import.meta.url), 'utf8');
  const rule = css.match(/\.sh-home__screen \{[^}]*\}/)?.[0] || '';
  assert.match(rule, /position: absolute/);
  assert.match(rule, /top: calc\(100% \+/, 'under the chip');
  assert.match(rule, /right: 0/, 'its right edge on the corner\'s');
  const src = readFileSync(new URL('../client/src/ui/shell/screenMenu.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /toast\(REFRESH_HINT/, 'no toast');
});

test('home v4: LOADOUT shows the primary (its silhouette and name); CHALLENGES carries today\'s count; both follow what changes', opts, async () => {
  await withScreen(homeV4(), ({ screen, events, store }) => {
    const loadout = item(screen, 'loadout');
    assert.equal(textOf(one(loadout, 'sh-home__gun')), 'KR-7', 'the default primary before there is a kit');
    assert.match(one(loadout, 'sh-home__render').getAttribute('src'), /art\/arsenal\/kr7\.webp$/, 'the engine render of the gun, never an icon');
    store.loadout = { ...DEFAULT_LOADOUT, primary: 'longbow' };
    events.emit(EV.LOADOUT_CHANGED, {});
    assert.equal(textOf(one(loadout, 'sh-home__gun')), 'Longbow .338');
    // progression: today's dailies as bars (the weekly one is not one of them) and the time to the reset.
    const tile = item(screen, 'challenges');
    assert.match(textOf(one(tile, 'sh-home__dayline')), /^2 left · \d+h \d+m$/, 'two of today\'s challenges left, and when new ones come');
    const bars = all(tile, 'sh-home__day');
    assert.deepEqual(bars.map((b) => b.classList.contains('is-hidden')), [false, false, true], 'one bar a daily');
    assert.equal(bars[0].firstChild.style.transform, 'scaleX(0.680)', '17 of 25');
    assert.match(tile.getAttribute('aria-label'), /^Challenges: 2 of 2 left today, new ones in /);
  });
  const allDone = { ...GUEST, challenges: GUEST.challenges.map((c) => ({ ...c, done: true })) };
  await withScreen(homeV4({ profile: allDone }), ({ screen }) => {
    const tile = item(screen, 'challenges');
    assert.match(textOf(one(tile, 'sh-home__dayline')), /^All done · /, 'all done, and when new ones come');
    assert.ok(all(tile, 'sh-home__day').slice(0, 2).every((b) => b.classList.contains('is-done')));
  });
  await withScreen(homeV4({ profile: null }), ({ screen }) => {
    assert.ok(one(item(screen, 'challenges'), 'sh-home__dayline').classList.contains('is-hidden'), 'no profile: no line');
    assert.ok(one(screen.el, 'sh-home__pull').classList.contains('is-hidden'), 'no profile: no pull');
    assert.ok(one(item(screen, 'profile'), 'sh-emblem').classList.contains('is-hidden'), 'no profile: no level');
  });
});

test('home v4: every door is one press: PLAY, Loadout, Challenges, Private room, Training, Profile, Settings', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, sent, opened }) => {
    for (const id of ['loadout', 'challenges', 'private', 'profile', 'settings']) {
      item(screen, id).focus();
      dom.press('Enter');
    }
    assert.deepEqual(opened, ['loadout', 'challenges', 'room', 'profile', 'settings']);
    let went = '';
    globalThis.location.assign = (url) => {
      went = url;
    };
    item(screen, 'training').focus();
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_TRAINING, {}], 'Training opens in the page (7.1)');
    assert.equal(went, '', 'never a page load');
    item(screen, 'play').focus();
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_QUICK_PLAY, { name: 'Vik', mode: 'tdm' }], 'PLAY plays the chosen mode: Classic to begin with');
  });
});

test('home v4: TRAINING waits while a match is being found and while Training opens (one press, one range); Home says it is opening', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, sent, ctx }) => {
    const training = item(screen, 'training');
    assert.equal(training.disabled, false);
    item(screen, 'play').focus();
    dom.press('Enter');
    screen.update();
    assert.equal(training.disabled, true, 'one thing at a time: a match is being found');
    dom.press('Escape');
    screen.update();
    assert.equal(training.disabled, false, 'the search cancelled');
    training.click();
    assert.deepEqual(sent.at(-1), [EV.UI_TRAINING, {}]);
    // The app makes the session offline (7.1): Home stays up until the range's loading screen.
    ctx.session.begin({ training: true });
    screen.update();
    assert.equal(training.disabled, true, 'a second press opens nothing more');
    assert.equal(item(screen, 'play').disabled, true, 'nor does PLAY go out meanwhile');
    assert.equal(textOf(one(screen.el, 'sh-home__status')), 'Opening Training…');
    ctx.session.end();
    screen.update();
    assert.equal(training.disabled, false, 'back (left, or it did not open)');
    assert.equal(item(screen, 'play').disabled, false);
  });
});

test('home v4: Esc (pad B) steps back from whatever Home waits on, with the ✕\'s sound: a match being found (its cancel) or Training opening (LEAVE TRAINING)', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, events, ctx, sounds }) => {
    const cancels = [];
    const leaves = [];
    events.on(EV.UI_CANCEL_QUICK_PLAY, () => cancels.push(1));
    events.on(EV.UI_LEAVE_ROOM, () => leaves.push(1));
    // Nothing pending: Esc is not Home's.
    assert.equal(screen.onEscape(), false);
    // A search.
    item(screen, 'play').click();
    assert.equal('finding' in screen.el.dataset, true);
    sounds.length = 0;
    dom.press('Escape');
    assert.deepEqual([cancels.length, leaves.length], [1, 0], 'Esc cancels the search');
    assert.equal('finding' in screen.el.dataset, false);
    assert.deepEqual(sounds, ['back'], 'with the ✕\'s sound');
    // Training opening.
    ctx.session.begin({ training: true });
    screen.update();
    sounds.length = 0;
    dom.press('Escape');
    assert.deepEqual([cancels.length, leaves.length], [1, 1], 'Esc leaves the opening Training, never a search cancel');
    assert.deepEqual(sounds, ['back'], 'with the same sound');
    ctx.session.end();
    screen.update();
    assert.equal(screen.onEscape(), false, 'nothing pending again');
  });
});

test('home v4: TRAINING pressed after a while on Home says it is opening (its own clock, not Home\'s); it says when it did not; the ✕ or Esc steps back out', opts, async () => {
  const real = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => real() + skew;
  try {
    await withScreen(homeV4(), ({ screen, dom, sent, ctx, events }) => {
      const left = [];
      events.on(EV.UI_LEAVE_ROOM, () => left.push(1));
      const line = () => textOf(one(screen.el, 'sh-home__status'));
      const cancel = item(screen, 'cancel');
      assert.ok(cancel.classList.contains('is-hidden'));
      // Twenty seconds on Home, then TRAINING (the app makes the session offline, 7.1).
      skew = 20000;
      screen.update();
      item(screen, 'training').click();
      assert.deepEqual(sent.at(-1), [EV.UI_TRAINING, {}]);
      ctx.session.begin({ training: true });
      screen.update();
      assert.equal(line(), 'Opening Training…', 'never "did not open" for a press made a while after Home showed');
      assert.ok(!cancel.classList.contains('is-hidden'), 'a ✕ to step back while it opens');
      skew += TRAINING_OPEN_MS - 1000;
      screen.update();
      assert.equal(line(), 'Opening Training…');
      skew += 2000;
      screen.update();
      assert.equal(line(), TRAINING_FAILED, 'still up after TRAINING_OPEN_MS of its own: it did not open');
      // Esc (a pad's B) steps back out: the app's LEAVE TRAINING.
      dom.press('Escape');
      assert.equal(left.length, 1, 'Esc leaves the opening Training');
      cancel.click();
      assert.equal(left.length, 2, 'and so does the ✕');
      ctx.session.end();
      screen.update();
      assert.equal(line(), '');
      assert.ok(cancel.classList.contains('is-hidden'));
      // Pressed again much later: its own clock again.
      skew += 60000;
      screen.update();
      ctx.session.begin({ training: true });
      screen.update();
      assert.equal(line(), 'Opening Training…');
      ctx.session.end();
    });
  } finally {
    delete performance.now;
  }
});

test('home v4: the mode tag in PLAY\'s corner opens the picker; while a match is found it keeps its place, disabled, PLAY\'s line names the mode, and the ✕ gives the focus back', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, sent, opened }) => {
    const tag = item(screen, 'modes');
    const sub = () => textOf(one(item(screen, 'play'), 'sh-fill__sub'));
    assert.ok(!tag.classList.contains('is-hidden'));
    assert.equal(tag.getAttribute('aria-label'), 'Game mode: Classic', 'it names the mode it opens');
    tag.focus();
    dom.press('Enter');
    assert.deepEqual(opened, ['modes'], 'the picker opens');
    // PLAY plays the chosen mode: Classic to begin with.
    item(screen, 'play').focus();
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_QUICK_PLAY, { name: 'Vik', mode: 'tdm' }], 'the Classic pool');
    // Never display: none (that would collapse the card): menu.css hides it by visibility, and only in
    // the card's corner, where the ✕ stands while a match is found.
    assert.ok(!tag.classList.contains('is-hidden'), 'finding: the tag keeps its place');
    assert.equal(tag.disabled, true, 'and is disabled: one search at a time');
    assert.equal(sub(), 'Classic · Quick match', 'PLAY\'s line says which match is being found');
    assert.ok(!item(screen, 'cancel').classList.contains('is-hidden'));
    assert.equal(name(dom), 'cancel', 'the ✕ has the focus');
    const asked = sent.length;
    tag.click();
    assert.equal(sent.length, asked, 'a press on the tag while a match is found asks for nothing');
    dom.press('Enter');
    assert.equal(sub(), 'Quick match', 'PLAY\'s own line is back');
    assert.equal(tag.disabled, false);
    assert.equal(name(dom), 'play', 'the focus goes back to the button that started the search (Enter, Enter, Enter is never a mode, a cancel, then PLAY)');
  });
  await withScreen(homeV4(), ({ screen, dom }) => {
    item(screen, 'play').focus();
    dom.press('Enter');
    dom.press('Escape');
    assert.equal(name(dom), 'play', 'Esc (pad B) gives it back too');
  });
});

test('home v4: the mode tag sits in PLAY\'s corner: Right from PLAY reaches it, Left comes back, and the grid is under', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom }) => {
    const play = item(screen, 'play');
    const tag = item(screen, 'modes');
    play.focus();
    dom.press('ArrowRight');
    assert.equal(dom.doc.activeElement, tag, 'Right: the tag in PLAY\'s corner');
    dom.press('ArrowLeft');
    assert.equal(dom.doc.activeElement, play, 'Left: PLAY again');
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, item(screen, 'loadout'), 'Down from PLAY: the grid');
    tag.focus();
    dom.press('ArrowUp');
    assert.equal(dom.doc.activeElement, item(screen, 'profile'), 'Up from the tag: the chip');
    tag.focus();
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, item(screen, 'loadout'), 'Down from the tag: the grid too');
  });
});

test('home v4: PLAY\'s corner names the mode it plays, and it follows the picker at once', opts, async () => {
  await withScreen(homeV4(), ({ screen }) => {
    const tag = item(screen, 'modes');
    assert.equal(textOf(one(tag, 'sh-home__modeword')), 'Classic', 'the chosen mode to begin with');
    // The mode the picker chose (homeMode.js tells whoever shows it): the corner follows at once.
    mod.homeMode.writeHomeMode('ffa');
    assert.equal(textOf(one(tag, 'sh-home__modeword')), 'Deathmatch', "PLAY's corner follows");
    assert.equal(tag.getAttribute('aria-label'), 'Game mode: Deathmatch', 'and so does its own name');
    mod.homeMode.writeHomeMode('tdm');
  });
});

test('home v4: a nameless player sees a generated callsign in the chip; it is saved only when it is used, never over a profile\'s name', opts, async () => {
  await withScreen(homeV4({ callsign: '', profile: null }), ({ screen, dom, sent }) => {
    const shown = textOf(one(item(screen, 'profile'), 'sh-home__name'));
    assert.match(shown, /^Operator-\d{4}$/, 'the chip shows a callsign');
    assert.equal(shown, mod.callsign.visitCallsign(), 'the visit\'s one generated name (callsign.js)');
    assert.equal(sent.length, 0, 'nothing is saved at show');
    item(screen, 'play').focus();
    dom.press('Enter');
    assert.deepEqual(sent[0], [EV.UI_SET_SETTING, { key: 'callsign', value: shown }], 'PLAY saves the name the chip showed');
    assert.deepEqual(sent[1], [EV.UI_QUICK_PLAY, { name: shown, mode: 'tdm' }]);
  });
  await withScreen(homeV4({ callsign: '', profile: { ...GUEST, name: 'Raven' } }), ({ screen, sent, events }) => {
    assert.equal(textOf(one(item(screen, 'profile'), 'sh-home__name')), 'Raven', 'a returning player on a new browser keeps their name');
    events.emit(EV.PROFILE, { profile: { ...GUEST, name: 'Raven' } });
    assert.deepEqual(sent, [[EV.UI_SET_SETTING, { key: 'callsign', value: 'Raven' }]], 'the profile\'s name, never a made-up one');
  });
});

test('home v4 keys and pad: the screen opens on PLAY; the arrows walk it as drawn; no trap', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom }) => {
    assert.equal(name(dom), 'play', 'first focus on PLAY');
    const walk = [];
    for (const k of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowRight']) {
      dom.press(k);
      walk.push(name(dom));
    }
    assert.deepEqual(walk, ['loadout', 'challenges', 'training', 'private', 'loadout', 'play', 'profile', 'settings', 'play', 'loadout', 'challenges']);
    // The edges hold (and say nothing moved): Down from the last row, Right from the last column.
    dom.press('ArrowDown');
    assert.equal(name(dom), 'training', 'Down from the row above: the last row');
    dom.press('ArrowDown');
    assert.equal(name(dom), 'training', 'Down from the last row: it holds');
    dom.press('ArrowRight');
    assert.equal(name(dom), 'training', 'Right from the last column: it holds');
    // Esc (pad B) on Home with nothing to cancel is not the screen's.
    assert.equal(screen.onEscape(), false);
  });
});

test('home v4: the status line shows only when something is wrong; PLAY waits for the server with the focus on a tile, and gets it back', opts, async () => {
  await withScreen(homeV4({ status: 'closed' }), ({ screen, dom, net }) => {
    const status = one(screen.el, 'sh-home__status');
    assert.equal(status.classList.contains('is-hidden'), false);
    assert.equal(textOf(status), 'Server unreachable. Trying again…');
    assert.equal(item(screen, 'play').disabled, true, 'PLAY waits for the server');
    assert.equal(name(dom), 'loadout', 'the focus waits on the first tile (a disabled PLAY cannot hold it)');
    net.status = 'open';
    screen.update();
    assert.ok(status.classList.contains('is-hidden'), 'the server answered: the line goes');
    assert.equal(item(screen, 'play').disabled, false);
    assert.equal(name(dom), 'play', 'and PLAY has the focus back');
  });
  await withScreen(homeV4({ status: 'connecting' }), ({ screen }) => {
    assert.ok(one(screen.el, 'sh-home__status').classList.contains('is-hidden'), 'the first moment of a connection is not a problem');
    assert.equal(item(screen, 'play').disabled, true);
  });
});

test('home v4: PLAY reads FINDING MATCH with the time and a ✕ in its corner (never a lobby); the ✕, Esc and a refusal bring PLAY back', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, sent, events }) => {
    const cancels = [];
    events.on(EV.UI_CANCEL_QUICK_PLAY, () => cancels.push(1));
    const label = () => textOf(one(item(screen, 'play'), 'sh-fill__label'));
    item(screen, 'play').focus();
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_QUICK_PLAY, { name: 'Vik', mode: 'tdm' }]);
    assert.equal('finding' in screen.el.dataset, true);
    assert.equal(label(), 'Finding match');
    assert.equal(textOf(one(screen.el, 'sh-home__clock')), '0:00', 'with the time it has taken');
    assert.equal(textOf(one(item(screen, 'play'), 'sh-fill__sub')), 'Classic · Quick match', 'PLAY\'s line: the match being found, Classic');
    assert.equal(item(screen, 'modes').disabled, true, 'the mode tag waits too');
    assert.ok(!item(screen, 'modes').classList.contains('is-hidden'), 'and keeps its place');
    assert.equal(item(screen, 'play').disabled, true, 'one search at a time');
    assert.equal(item(screen, 'private').disabled, true, 'and no room request beside it');
    assert.equal(item(screen, 'cancel').classList.contains('is-hidden'), false);
    assert.notEqual(item(screen, 'cancel').parentElement, item(screen, 'play'), 'the ✕ is a button of its own, never inside PLAY');
    assert.equal(name(dom), 'cancel', 'the ✕ has the focus');
    dom.press('Enter');
    assert.equal(cancels.length, 1);
    assert.equal(label(), 'Play');
    assert.equal(name(dom), 'play', 'the focus back on PLAY, which started it');
    assert.equal(item(screen, 'play').disabled, false);
    assert.equal(item(screen, 'private').disabled, false);
    item(screen, 'play').focus();
    dom.press('Enter');
    dom.press('Escape');
    assert.equal(cancels.length, 2, 'Esc (pad B) is the cancel');
    item(screen, 'play').focus();
    dom.press('Enter');
    events.emit(EV.NET_ERROR, { code: 'SERVER_FULL', message: 'full' });
    assert.equal(label(), 'Play', 'a refusal brings PLAY back');
    assert.equal(cancels.length, 2, 'a refusal needs no cancel');
  });
});

test('home v4: an Enter (or Space) held on PLAY never flips PLAY and the ✕: one QUICK_PLAY, no cancel', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, sent, events }) => {
    const cancels = [];
    events.on(EV.UI_CANCEL_QUICK_PLAY, () => cancels.push(1));
    item(screen, 'play').focus();
    dom.press('Enter');
    for (let i = 0; i < 12; i++) assert.equal(dom.press('Enter', { repeat: true }).defaultPrevented, true, 'a repeat is swallowed');
    assert.equal(sent.filter(([ev]) => ev === EV.UI_QUICK_PLAY).length, 1, 'one request');
    assert.equal(cancels.length, 0, 'the held key never cancels');
    dom.press(' ', { repeat: true });
    assert.equal(cancels.length, 0);
    dom.press('Enter');
    assert.equal(cancels.length, 1, 'a fresh press does');
  });
  await withScreen(homeV4(), ({ screen, dom, sent }) => {
    item(screen, 'play').focus();
    dom.press('Enter', { repeat: true });
    assert.equal(sent.filter(([ev]) => ev === EV.UI_QUICK_PLAY).length, 0, 'an Enter held from elsewhere never presses PLAY');
  });
});

test('the clean language: square shapes with one notch, hairlines, no glass, no teal; one filled button a screen; motion by transform and opacity', () => {
  const brand = css('client/src/ui/shell/brand.css');
  // The approved motif: one 45 degree notch, top left; S 6, M 10, L 14; declared once.
  assert.equal((brand.match(/--sh-motif:/g) || []).length, 1, 'the corner motif is one variable, declared once');
  assert.match(brand, /--sh-motif:\s*polygon\(var\(--sh-notch\) 0, 100% 0, 100% 100%, 0 100%, 0 var\(--sh-notch\)\)/, 'the notch is the top-left corner');
  assert.match(brand, /--sh-notch-s:\s*calc\(6 \* var\(--u\)\);\s*--sh-notch-m:\s*calc\(10 \* var\(--u\)\);\s*--sh-notch-l:\s*calc\(14 \* var\(--u\)\)/);
  assert.match(brand, /\.sh-fill\s*\{[^}]*clip-path:\s*var\(--sh-motif\)/);
  assert.match(brand, /\.sh-tile::before\s*\{[^}]*clip-path:\s*var\(--sh-motif\)/, 'a tile\'s ground is cut; the tile is not, so its notch can hold the tick');
  // Selection fills the notch with a brass tick.
  assert.match(brand, /\.sh-tile::after\s*\{[^}]*width:\s*var\(--sh-notch\);[^}]*background:\s*var\(--sh-accent\);[^}]*clip-path:\s*polygon\(0 0, 100% 0, 0 100%\)/);
  assert.match(brand, /\.sh-tile:focus::after,[^{]*\{[^}]*transform:\s*scale\(1\)/);
  assert.match(brand, /--sh-accent:\s*#c9a66b/, 'the brass of the shipped tokens');
  for (const rel of ['client/src/ui/shell/brand.css', 'client/src/ui/shell/menu.css', 'client/src/ui/shell/challenges.css', 'client/src/ui/shell/lobby.css', 'client/src/ui/shell/lobbyRoster.css']) {
    const sheet = css(rel);
    assert.doesNotMatch(sheet, /backdrop-filter/, `${rel}: no glass`);
    assert.doesNotMatch(sheet, /--bl-color-(tile|accent|cta|panel)/, `${rel}: no old tiles, no teal, no white slab`);
    for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.ok(['0', '50%'].includes(m[1].trim()), `${rel}: no rounded corners (${m[1]})`);
    assert.doesNotMatch(sheet, /#4fe0bf|79,\s*224,\s*191/i, `${rel}: no teal`);
    for (const m of sheet.matchAll(/transition:\s*([^;]+);/g)) {
      for (const prop of m[1].split(',').map((p) => p.trim().split(/\s+/)[0])) assert.ok(['none', 'opacity', 'transform', 'visibility', 'color', 'border-color', 'outline-color'].includes(prop), `${rel}: transition of ${prop}`);
    }
    assert.doesNotMatch(sheet, /box-shadow:[^;]*\d+px\s+\d+px\s+\d+px/, `${rel}: no drop shadows`);
  }
  // Home: PLAY is the title role; nothing else on it is.
  const menu = css('client/src/ui/shell/menu.css');
  assert.equal((menu.match(/var\(--bl-size-title\)/g) || []).length, 0, 'Home sets no title itself (the filled button does)');
  assert.match(brand, /\.sh-fill__label\s*\{[^}]*font-size:\s*var\(--bl-size-title\)/);
  // Touch on its side: PLAY by the right thumb, the grid on the left.
  assert.match(menu, /@media \(orientation: landscape\) and \(max-height: 560px\), \(orientation: landscape\) and \(pointer: coarse\)\s*\{[\s\S]*?\.sh-home__playwrap\s*\{[^}]*grid-column:\s*2[^}]*justify-self:\s*end/);
  const lobby = css('client/src/ui/shell/lobby.css');
  assert.match(lobby, /--sh-l-accent:\s*#c9a66b/);
  assert.match(lobby, /\.sh-lobby__map\s*\{[^}]*font-size:\s*var\(--bl-size-title\)/);
  assert.equal((lobby.match(/var\(--bl-size-title\)/g) || []).length, 1, 'one title in the Lobby');
  assert.match(lobby, /\.sh-lobby__setup\s*\{[^}]*display:\s*none/);
  assert.match(lobby, /\.sh-set:focus \.sh-set__step\s*\{[^}]*display:\s*inline/);
  assert.match(lobby, /:root\[data-input='touch'\] \.sh-set__step\s*\{[^}]*display:\s*inline/);
  assert.match(lobby, /\.sh-lobby__side\s*\{[^}]*left:\s*max\(calc\(var\(--sh-l-edge\) \+ var\(--sh-l-col\) \+ 48 \* var\(--u\)\)/);
  const roster = css('client/src/ui/shell/lobbyRoster.css');
  assert.match(roster, /\.sh-roster__kick\s*\{[^}]*opacity:\s*0/);
  assert.match(roster, /\.sh-roster__kick:focus\s*\{[^}]*opacity:\s*1/);
  assert.match(roster, /:root\[data-input='touch'\] \.sh-roster__kick\s*\{[^}]*opacity:\s*1/);
});

// ----------------------------------------------------------------- lobby ---
const MAPS = [
  { id: 'drydock', name: 'Drydock' },
  { id: 'sandhaven', name: 'Sandhaven' },
  { id: 'railyard', name: 'Railyard' },
];
function room(mode = 'tdm') {
  return {
    code: 'K7M2Q',
    hostId: 1,
    phase: 'lobby',
    maxPlayers: 12,
    settings: { mapId: 'drydock', mode, scoreLimit: mode === 'ffa' ? 25 : 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic: false },
    players: [
      { id: 1, name: 'Vik', team: TEAM.ALPHA, isBot: false, isHost: true, ping: 24, loaded: true, ready: false, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false, loadout: DEFAULT_LOADOUT },
      { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: false, isHost: false, ping: 112, loaded: true, ready: true, level: 37, title: 'Warden', card: 'card_aurora', supporter: true, loadout: DEFAULT_LOADOUT },
      { id: 3, name: 'Marlow', team: TEAM.ALPHA, isBot: true, isHost: false, ping: 0, loaded: true, ready: false, level: 0, title: '', card: 'card_basic', supporter: false, loadout: botLoadout(3) },
    ].map((p) => (mode === 'tdm' || mode === 'bomb' ? p : { ...p, team: TEAM.NONE })),
  };
}
function lobbyFixture({ host = true, mode = 'tdm', ending = false, onSummary = [], portal = null, toasts = [], graveyard = false } = {}) {
  return () => {
    const events = createEventBus();
    const r = room(mode);
    if (!host) {
      r.hostId = 2;
      r.players[0].isHost = false;
      r.players[1].isHost = true;
    }
    if (ending) r.phase = 'match';
    for (const p of r.players) p.onSummary = onSummary.includes(p.id);
    const game = {
      room: r,
      getRoom: () => game.room,
      getLocalId: () => 1,
      getPlayerName: (id) => game.room.players.find((p) => p.id === id)?.name || '',
      isHost: () => game.room.hostId === 1,
      getMatch: () => null,
      getLoadout: () => DEFAULT_LOADOUT,
      getProfile: () => null,
      getSelectableMaps: () => MAPS,
    };
    const sent = [];
    for (const ev of [EV.UI_START_MATCH, EV.UI_SET_READY, EV.UI_PLAY_AGAIN, EV.UI_UPDATE_ROOM_SETTINGS, EV.UI_LEAVE_ROOM, EV.UI_KICK, EV.UI_SET_TEAM]) events.on(ev, (p) => sent.push([ev, p]));
    const opened = [];
    const ctx = { events, game, net: { getWelcome: () => ({ graveyard }) }, settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) }, portal };
    const shell = { toast: (text) => toasts.push(text), sound() {}, openPanel: (p) => opened.push(p), getPanel: () => null };
    const screen = mod.lobby.createLobbyScreen(ctx, shell);
    return { screen, events, game, sent, opened };
  };
}
const lobbyItem = (screen, label) => all(screen.el, 'sh-lobby__item').find((b) => textOf(one(b, 'sh-lobby__label')) === label);
const shown = (n) => n.offsetParent !== null;

test('lobby v3: one column (the room, the map, the rules, the code), then the menu with the room\'s action on top', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen }) => {
    const col = one(screen.el, 'sh-lobby__col');
    assert.equal(col.dataset.nav, 'v');
    assert.equal(textOf(one(col, 'sh-lobby__title')), 'Private room');
    assert.equal(textOf(one(col, 'sh-lobby__hostchip')), 'You are the host');
    assert.equal(textOf(one(col, 'sh-lobby__map')), 'Drydock');
    assert.equal(textOf(one(col, 'sh-lobby__terms')), 'Classic · First to 50 kills · 10 min');
    assert.equal(textOf(one(col, 'sh-lobby__extra')), '1 bot · Regular · Private');
    assert.equal(textOf(one(col, 'sh-lobby__brief')), modeBrief('tdm'));
    assert.equal(textOf(one(col, 'sh-lobby__code')), 'K7M2Q');
    const menu = one(col, 'sh-lobby__menu');
    const lines = all(menu, 'sh-lobby__item').filter(shown).map((b) => textOf(one(b, 'sh-lobby__label')));
    assert.deepEqual(lines, ['Start match', 'Match setup', 'Loadout', 'Settings', 'Controls', 'Leave room']);
    assert.equal(textOf(one(menu, 'sh-lobby__status')), 'Everyone is ready', 'Rook, the one other player, is ready');
    assert.equal(all(menu, 'sh-lobby__seat').length, 12, 'a tick a seat');
    assert.deepEqual(['ready', 'waiting', 'bot', 'open'].map((k) => all(menu, 'sh-lobby__seat').filter((s) => s.classList.contains(`is-${k}`)).length), [2, 0, 1, 9], 'the host and Rook ready, the bot, nine open seats');
    assert.equal(textOf(one(lobbyItem(screen, 'Loadout'), 'sh-lobby__value')), 'KR-7 · P9 · Flashbang · Stock');
    assert.ok(!shown(one(col, 'sh-lobby__setup')), 'the setup stays closed until asked for');
    assert.equal(screen.el.querySelectorAll('.bl-plate').length + screen.el.querySelectorAll('.bl-cta').length + screen.el.querySelectorAll('.bl-card').length, 0, 'no plates, no white slab, no cards');
  });
  await withScreen(lobbyFixture({ host: false }), ({ screen, dom, sent }) => {
    assert.equal(textOf(one(screen.el, 'sh-lobby__hostchip')), 'Host: Rook');
    const lines = all(one(screen.el, 'sh-lobby__menu'), 'sh-lobby__item').filter(shown).map((b) => textOf(one(b, 'sh-lobby__label')));
    assert.deepEqual(lines, ['Ready up', 'Loadout', 'Settings', 'Controls', 'Leave room'], 'READY in START\'s place; no setup for a guest');
    assert.equal(name(dom), 'Ready up', 'the room opens on READY');
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_SET_READY, { ready: true }]);
  });
});

test('lobby: a panel still open over the room (Profile from the end screen) keeps the focus; START never takes it behind the panel', opts, async () => {
  const dom = installDom();
  try {
    const events = createEventBus();
    const game = { room: room(), getRoom: () => game.room, getLocalId: () => 1, getPlayerName: () => 'Vik', isHost: () => true, getMatch: () => null, getLoadout: () => DEFAULT_LOADOUT, getProfile: () => null, getSelectableMaps: () => MAPS };
    const panelButton = dom.doc.createElement('button');
    const screen = mod.lobby.createLobbyScreen({ events, game, settings: { get: () => 'Vik' }, portal: null }, { toast() {}, sound() {}, openPanel() {}, getPanel: () => 'profile' });
    panelButton.focus();
    screen.show();
    assert.ok(dom.doc.activeElement === panelButton, `the panel keeps the focus (not ${name(dom)})`);
    screen.dispose();
  } finally {
    dom.restore();
  }
});

test('lobby keys and pad: the room opens on START; Up reaches the invite link; Right the teams; Down from the teams the chat field, which Up and Esc leave', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen, dom, sent }) => {
    assert.equal(name(dom), 'Start match', 'the main action has the focus (and the tick)');
    assert.ok(lobbyItem(screen, 'Start match').dataset.navFirst !== undefined, 'and is the view\'s first control');
    dom.press('ArrowUp');
    assert.ok(dom.doc.activeElement.classList.contains('sh-lobby__micbtn'), 'Up from START: the voice row\'s Mic button (the row stands between the room line and the menu)');
    dom.press('ArrowDown');
    const walk = [];
    for (let i = 0; i < 5; i++) {
      dom.press('ArrowDown');
      walk.push(name(dom));
    }
    assert.deepEqual(walk, ['Match setup', 'Loadout', 'Settings', 'Controls', 'Leave room']);
    // Over to the teams and back.
    dom.press('ArrowRight');
    const first = dom.doc.activeElement;
    assert.ok(one(screen.el, 'sh-lobby__side').contains(first), 'Right goes over to the teams');
    assert.equal(first.classList.contains('sh-roster__kick'), false, 'never onto a remove (×): Right then A must not remove a player');
    dom.press('ArrowRight');
    assert.equal(textOf(dom.doc.activeElement), 'Join Unbowed', 'Right again: the other team, on its Join button');
    dom.press('ArrowLeft');
    focused(dom, first, 'Left: back to the first team');
    dom.press('ArrowLeft');
    assert.equal(name(dom), 'Leave room', 'Left comes back to the line the column had');
    // Down through the teams reaches the chat field; Up leaves it; Esc goes back to the column.
    dom.press('ArrowRight');
    const field = one(screen.el, 'sh-chat__field');
    for (let i = 0; i < 20 && dom.doc.activeElement !== field; i++) dom.press('ArrowDown');
    focused(dom, field, 'the chat field is at the end of the right side\'s walk');
    assert.equal(dom.press('ArrowLeft').defaultPrevented, false, 'its caret keeps Left');
    dom.press('ArrowDown');
    assert.equal(name(dom), 'Send message', 'Down leaves it for its send key');
    dom.press('ArrowUp');
    focused(dom, field, 'Up from the send key: the field again');
    dom.press('ArrowUp');
    assert.ok(dom.doc.activeElement !== field, 'Up leaves it');
    field.focus();
    dom.press('Escape');
    assert.ok(one(screen.el, 'sh-lobby__col').contains(dom.doc.activeElement), 'Esc (pad B) goes back to the column');
    // Esc on the column does nothing at all: it never leaves the room.
    lobbyItem(screen, 'Start match').focus();
    dom.press('Escape');
    assert.equal(sent.filter(([ev]) => ev === EV.UI_LEAVE_ROOM).length, 0);
    assert.equal(name(dom), 'Start match');
  });
});

test('lobby: the host\'s match setup opens in place; a row steps with Left / Right and Enter; Esc (pad B) or Done closes it', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen, dom, sent, game, events }) => {
    lobbyItem(screen, 'Match setup').focus();
    dom.press('Enter');
    const col = one(screen.el, 'sh-lobby__col');
    assert.ok(col.classList.contains('is-setup'));
    assert.ok(!shown(one(col, 'sh-lobby__menu')), 'in place of the menu');
    const rows = all(col, 'sh-set');
    assert.deepEqual(rows.map((r) => textOf(one(r, 'sh-set__label'))), ['Map', 'Kills to win', 'Rounds', 'Time limit', 'Bots', 'Bot skill', 'Visibility'], 'the limit row says what it counts, and Demolition\'s own rounds row is in the list');
    assert.deepEqual(rows.filter(shown).map((r) => textOf(one(r, 'sh-set__label'))), ['Map', 'Kills to win', 'Time limit', 'Bots', 'Bot skill', 'Visibility'], 'in Classic the rounds row is out of sight: it is Demolition\'s own');
    focused(dom, rows[0], 'the first row has the focus');
    assert.equal(rows[0].getAttribute('aria-label'), 'Map: Drydock');
    const updates = () => sent.filter(([ev]) => ev === EV.UI_UPDATE_ROOM_SETTINGS).map(([, p]) => p.settings);
    dom.press('ArrowRight');
    assert.deepEqual(updates(), [{ mapId: 'sandhaven' }], 'Right steps the value: one update a step');
    dom.press('ArrowLeft');
    dom.press('ArrowLeft');
    assert.deepEqual(updates().length, 2, 'it stops at the first value (no wrap on the arrows)');
    for (let i = 0; i < 3; i++) dom.press('ArrowDown');
    assert.equal(textOf(one(dom.doc.activeElement, 'sh-set__label')), 'Bots');
    dom.press('Enter');
    assert.deepEqual(updates().at(-1), { botCount: 2 }, 'Enter (pad A) steps it on');
    // Two quick steps are two, though the server's echo of the first is still on its way.
    dom.press('ArrowRight');
    events.emit(EV.ROOM_STATE, {});
    assert.equal(textOf(one(dom.doc.activeElement, 'sh-set__value')), '3', 'the held edit shows until the server catches up');
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    assert.equal(textOf(dom.doc.activeElement), 'Done');
    dom.press('Escape');
    assert.equal(col.classList.contains('is-setup'), false, 'Esc closes it');
    assert.equal(name(dom), 'Match setup', 'and gives the focus back to its line');
    dom.press('Enter');
    all(col, 'sh-set').at(-1).focus();
    dom.press('ArrowDown');
    dom.press('Enter');
    assert.equal(col.classList.contains('is-setup'), false, 'Done closes it too');
    // Enter on the last value goes round to the first.
    dom.press('Enter');
    const vis = all(col, 'sh-set').at(-1);
    vis.focus();
    dom.press('Enter');
    dom.press('Enter');
    assert.deepEqual(updates().slice(-2), [{ isPublic: true }, { isPublic: false }]);
    // The host hands over: the setup closes and the focus goes to the room's action.
    game.room.hostId = 2;
    events.emit(EV.ROOM_STATE, {});
    assert.equal(col.classList.contains('is-setup'), false);
    assert.equal(name(dom), 'Ready up');
  });
});

test('lobby setup: every offered mode in picker order; Demolition counts rounds instead of score', opts, async () => {
  await withScreen(lobbyFixture({ graveyard: true }), ({ screen }) => {
    const plates = all(screen.el, 'sh-modesel__plate');
    assert.deepEqual(plates.map((x) => x.dataset.id), ['mode-tdm', 'mode-ffa', 'mode-bomb', 'mode-sitehold', 'mode-zombies']);
  });
  await withScreen(lobbyFixture(), ({ screen, game, events }) => {
    // Demolition (6.10) is the one mode played in rounds: its limit counts the rounds won and is
    // derived from the room's own rounds, so the limit row is out of sight and the rounds row is in.
    game.room.settings.mode = 'bomb';
    game.room.settings.scoreLimit = 3;
    events.emit(EV.ROOM_STATE, {});
    const score = all(screen.el, 'sh-set').find((r) => r.dataset.key === 'scoreLimit');
    assert.ok(score.classList.contains('is-hidden'), 'no limit row: the rounds decide it');
    const rounds = all(screen.el, 'sh-set').find((r) => r.dataset.key === 'rounds');
    assert.ok(!rounds.classList.contains('is-hidden'), 'the rounds row is there');
    assert.equal(textOf(one(screen.el, 'sh-lobby__terms')), 'Demolition · First to 3 rounds · 10 min');
  });
});

test('lobby: one press chooses an offered mode; a guest sees no strip', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen, sent }) => {
    const plates = all(screen.el, 'sh-modesel__plate');
    assert.deepEqual(plates.map((x) => x.dataset.id), ['mode-tdm', 'mode-ffa', 'mode-bomb', 'mode-sitehold'], 'no Graveyard without the welcome flag');
    const lit = plates.filter((x) => x.classList.contains('is-sel'));
    assert.equal(lit.length, 1, 'one mode is lit');
    assert.equal(lit[0].dataset.id, 'mode-tdm', 'the room\'s own mode is lit');
    const updates = () => sent.filter(([ev]) => ev === EV.UI_UPDATE_ROOM_SETTINGS).map(([, p]) => p.settings);
    plates.find((x) => x.dataset.id === 'mode-sitehold').fire('click');
    assert.deepEqual(updates(), [{ mode: 'sitehold' }], 'one press is one settings update');
    assert.ok(plates.find((x) => x.dataset.id === 'mode-sitehold').classList.contains('is-sel'), 'the pressed plate is lit');
  });
  await withScreen(lobbyFixture({ host: false }), ({ screen }) => {
    assert.ok(!shown(one(screen.el, 'sh-lobby__modeblock')), 'a guest cannot change the mode: no strip');
  });
});

test('lobby: a match this client is not in yet stands in place of START (its matchStart is on the way); no JOIN MATCH, no sitting out', opts, async () => {
  await withScreen(lobbyFixture({ host: false, ending: true }), ({ screen, dom }) => {
    const lines = all(one(screen.el, 'sh-lobby__menu'), 'sh-lobby__item').filter(shown).map((b) => textOf(one(b, 'sh-lobby__label')));
    assert.deepEqual(lines, ['Loadout', 'Settings', 'Controls', 'Leave room']);
    assert.equal(textOf(one(screen.el, 'sh-lobby__endingtitle')), 'Match in progress');
    assert.equal(textOf(one(screen.el, 'sh-lobby__endingnote')), 'Your room is playing. You join its match in a moment.');
    assert.equal(all(screen.el, 'sh-lobby__join').length, 0, 'no JOIN MATCH');
    assert.equal(name(dom), 'Loadout', 'with nothing to start, the room opens on Loadout, never Leave room');
  });
  await withScreen(lobbyFixture(), ({ screen, dom, game, events }) => {
    lobbyItem(screen, 'Match setup').focus();
    dom.press('Enter');
    game.room.phase = 'match';
    events.emit(EV.ROOM_STATE, {});
    assert.equal(one(screen.el, 'sh-lobby__col').classList.contains('is-setup'), false, 'the setup closes when the room plays');
    assert.ok(!shown(lobbyItem(screen, 'Match setup')));
    assert.equal(name(dom), 'Loadout');
  });
});

test('lobby teams: hairline lists, your team friendly and theirs hostile, JOIN <TEAM>, the host\'s × on every other row (bots too), invite rows', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen, sent }) => {
    const groups = all(screen.el, 'sh-roster__group');
    assert.equal(groups.length, 2);
    assert.ok(groups[0].classList.contains('is-mine') && groups[1].classList.contains('is-theirs'));
    assert.equal(textOf(one(groups[0], 'sh-roster__grouphead')), 'CrownYour team2 / 6');
    const join = one(groups[1], 'sh-roster__join');
    assert.equal(textOf(join), 'Join Unbowed');
    join.click();
    assert.deepEqual(sent.at(-1), [EV.UI_SET_TEAM, { team: TEAM.BRAVO }]);
    const kicks = all(screen.el, 'sh-roster__kick');
    assert.deepEqual(kicks.map((k) => k.getAttribute('aria-label')), ['Remove Marlow', 'Remove Rook'], 'every row but your own, bots included');
    kicks[0].click();
    assert.deepEqual(sent.at(-1), [EV.UI_KICK, { id: 3 }]);
    const rook = all(screen.el, 'sh-roster__row').find((r) => textOf(one(r, 'sh-roster__nametext')) === 'Rook');
    assert.equal(all(rook, 'sh-roster__supporter').length, 1, 'the Supporter mark');
    assert.equal(textOf(one(rook, 'sh-roster__sub')), 'ReadyLvl 37112 ms');
    assert.equal(one(rook, 'sh-ping').dataset.level, '2', 'a slow ping is marked');
    assert.ok(all(screen.el, 'sh-roster__invite').length > 0);
    for (const n of all(screen.el, 'sh-roster__row')) assert.equal(n.classList.contains('bl-plate'), false);
  });
  await withScreen(lobbyFixture({ mode: 'ffa', host: false }), ({ screen }) => {
    const body = one(screen.el, 'sh-roster');
    assert.ok(body.classList.contains('is-one'), 'one list over both columns');
    assert.equal(textOf(one(body, 'sh-roster__team')), 'Operators');
    assert.equal(one(body, 'sh-roster__rows').style['--sh-roster-rows'], '3', 'as many rows down each column as it takes');
    assert.equal(all(screen.el, 'sh-roster__kick').length, 0, 'only the host removes');
    assert.equal(all(screen.el, 'sh-roster__join').length, 0);
  });
});

// ------------------------------------------------------------------- CSS ---
test('lobby: a held Enter (auto-repeat from Home\'s Private room) never presses the room\'s action; a fresh press does', opts, async () => {
  await withScreen(lobbyFixture(), ({ dom, sent }) => {
    assert.equal(name(dom), 'Start match');
    const starts = () => sent.filter(([ev]) => ev === EV.UI_START_MATCH).length;
    for (let i = 0; i < 5; i++) assert.equal(dom.press('Enter', { repeat: true }).defaultPrevented, true, 'a repeat is swallowed');
    dom.press(' ', { repeat: true });
    assert.equal(starts(), 0, 'Enter held through the round trip starts nothing');
    dom.press('Enter');
    assert.equal(starts(), 1, 'a fresh press after the room shows starts the match');
  });
  await withScreen(lobbyFixture({ host: false }), ({ dom, sent }) => {
    assert.equal(name(dom), 'Ready up');
    dom.press('Enter', { repeat: true });
    assert.equal(sent.filter(([ev]) => ev === EV.UI_SET_READY).length, 0, 'READY too');
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_SET_READY, { ready: true }]);
  });
});

test('lobby chat: Enter in the field sends to the room and clears it; an empty one sends nothing; the send key sends too', opts, async () => {
  await withScreen(lobbyFixture(), ({ screen, dom, events }) => {
    const chats = [];
    events.on(EV.UI_CHAT_SEND, (p) => chats.push(p));
    const field = one(screen.el, 'sh-chat__field');
    field.focus();
    field.value = '   ';
    dom.press('Enter');
    assert.deepEqual(chats, [], 'nothing to send');
    field.value = 'first to 50, sort your loadouts';
    dom.press('Enter');
    assert.deepEqual(chats, [{ text: 'first to 50, sort your loadouts', team: false }]);
    assert.equal(field.value, '', 'the field is cleared');
    field.value = 'gg';
    one(screen.el, 'sh-chat__send').click();
    assert.deepEqual(chats.at(-1), { text: 'gg', team: false });
    // A line from the room shows in the log, the empty note goes.
    events.emit(EV.CHAT, { from: 2, name: 'Rook', text: 'ready', teamOnly: false, relation: 'hostile' });
    const lines = all(screen.el, 'sh-chat__line');
    assert.equal(textOf(lines.at(-1)), 'Rookready');
    assert.equal(all(screen.el, 'sh-chat__empty').length, 0);
  });
});

test('lobby on CrazyGames (9.14): its chat setting hides the room chat and brings it back; no link off the platform', opts, async () => {
  let chat = false;
  const listeners = new Set();
  const portal = {
    name: 'crazygames',
    chatEnabled: () => chat,
    onSettingsChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    inviteLink: () => null,
  };
  const toasts = [];
  await withScreen(lobbyFixture({ portal, toasts }), ({ screen, game }) => {
    const section = one(screen.el, 'sh-lobby__chat');
    assert.equal(section.hidden, true, 'chat off on CrazyGames: no room chat');
    chat = true;
    for (const fn of [...listeners]) fn({ chat: true, muteAudio: false });
    assert.equal(section.hidden, false, 'turned on there: it is back at once');
    // The SDK gave no invite link: the room's code is said, never this site's own address.
    one(screen.el, 'sh-lobby__copy').click();
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], new RegExp(game.room.code));
    assert.doesNotMatch(toasts[0], /https?:/);
  });
  assert.equal(listeners.size, 0, 'the screen lets go of the platform when it is disposed');
});

// ------------------------------------------------------------ match flow ---
test('lobby: the room shows who is back from the results ("On results"); the host\'s line counts them, they are not asked for READY', opts, async () => {
  await withScreen(lobbyFixture({ onSummary: [2] }), ({ screen }) => {
    const rook = all(screen.el, 'sh-roster__row').find((r) => textOf(one(r, 'sh-roster__nametext')) === 'Rook');
    assert.match(textOf(one(rook, 'sh-roster__sub')), /^On results/, 'Rook is still on the results');
    assert.doesNotMatch(textOf(one(rook, 'sh-roster__sub')), /Ready/, 'not ready while away');
    assert.match(textOf(one(screen.el, 'sh-lobby__status')), /· 1 on results$/);
  });
  await withScreen(lobbyFixture(), ({ screen }) => {
    assert.doesNotMatch(textOf(one(screen.el, 'sh-lobby__status')), /on results/, 'nobody away: nothing said');
  });
});

test('lobby setup: Visibility is locked while anyone is still on the results (their way back stays BACK TO ROOM), and says so', opts, async () => {
  await withScreen(lobbyFixture({ onSummary: [2] }), ({ screen }) => {
    const vis = screen.el.querySelector('.sh-set[data-key="isPublic"]');
    assert.equal(vis.disabled, true, 'locked');
    assert.match(vis.title, /back from the results/i, 'and says why');
    assert.equal(screen.el.querySelector('.sh-set[data-key="botCount"]').disabled, false, 'the rest stays free');
  });
  await withScreen(lobbyFixture(), ({ screen }) => {
    const vis = screen.el.querySelector('.sh-set[data-key="isPublic"]');
    assert.equal(vis.disabled, false);
    assert.equal(vis.title || '', '');
  });
});

test('home v4: the chip wears the equipped player card, a guest\'s as an account\'s (guests equip cards); no card and no profile: the profile glyph', opts, async () => {
  const avatar = (screen) => one(item(screen, 'profile'), 'sh-home__avatar');
  await withScreen(homeV4({ profile: { ...GUEST, equipped: { card: 'card_dusk' } } }), ({ screen }) => {
    assert.ok(avatar(screen).classList.contains('sh-card--card_dusk'), 'the guest\'s own card');
    assert.equal(avatar(screen).classList.contains('is-guest'), false, 'not the glyph');
    assert.ok(one(avatar(screen), 'sh-avatar__mark'), 'the profile glyph on it (firstrun-2 review: never a letter)');
    assert.equal(textOf(avatar(screen)), '', 'no letter');
  });
  await withScreen(homeV4({ profile: { ...GUEST, kind: 'account', equipped: {} } }), ({ screen }) => {
    assert.ok(avatar(screen).classList.contains('sh-card--card_basic'), 'an account without one: the basic card');
    assert.equal(avatar(screen).classList.contains('is-guest'), false);
  });
  await withScreen(homeV4({ profile: GUEST }), ({ screen }) => {
    assert.ok(avatar(screen).classList.contains('is-guest'), 'a guest who wears no card: the glyph');
  });
  await withScreen(homeV4({ profile: null }), ({ screen }) => {
    assert.ok(avatar(screen).classList.contains('is-guest'), 'no profile yet: the glyph');
  });
});

test('home: a tier promotion shows one "Promoted: <Tier>" line once; first sight, degraded and null profiles are silent', opts, async () => {
  const saved = globalThis.localStorage;
  const store = new Map();
  try {
    globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
    const profile = { ...GUEST, tier: 'Regular', nextTier: 'Veteran' };
    await withScreen(homeV4({ profile }), ({ screen, events }) => {
      const line = one(screen.el, 'sh-home__promote');
      assert.ok(line, 'the promotion line exists near the pull line');
      assert.ok(line.classList.contains('is-hidden'), 'first sight ever: no line');
      assert.equal(store.get('bl.lastTier'), 'Regular', 'first sight is remembered silently');
      Object.assign(profile, { tier: 'Veteran', nextTier: 'Apex' });
      events.emit(EV.PROFILE, { profile });
      assert.equal(line.classList.contains('is-hidden'), false, 'a higher tier: the line shows');
      assert.equal(textOf(line), 'Promoted: Veteran', 'the tier name exactly as the chip shows it');
      assert.equal(store.get('bl.lastTier'), 'Veteran', 'the new tier is remembered at once');
      events.emit(EV.PROFILE, { profile });
      assert.equal(all(screen.el, 'sh-home__promote').length, 1, 'one line, never a second');
      assert.equal(textOf(line), 'Promoted: Veteran');
      Object.assign(profile, { tier: 'Apex', nextTier: null, degraded: true });
      events.emit(EV.PROFILE, { profile });
      assert.equal(store.get('bl.lastTier'), 'Veteran', 'degraded: nothing persisted');
      assert.equal(textOf(line), 'Promoted: Veteran', 'degraded: no new line');
      Object.assign(profile, { degraded: false, tier: 'Regular', nextTier: 'Veteran' });
      events.emit(EV.PROFILE, { profile });
      assert.equal(store.get('bl.lastTier'), 'Regular', 'a demotion is remembered');
      assert.ok(line.classList.contains('is-hidden'), 'a demotion shows no line');
    });
    const savedTier = store.get('bl.lastTier');
    await withScreen(homeV4({ profile: null }), ({ screen }) => {
      const line = one(screen.el, 'sh-home__promote');
      assert.ok(line.classList.contains('is-hidden'), 'no profile: no line');
      assert.equal(store.get('bl.lastTier'), savedTier, 'no profile: nothing persisted');
    });
  } finally {
    globalThis.localStorage = saved;
  }
});

test('home chip (firstrun-2): the avatar is always the profile glyph on its card, never a letter (an "O" read as a zero; a letter beside a glyph made named players look like guests), and the level says LV', opts, async () => {
  const chip = (screen) => item(screen, 'profile');
  const avatar = (screen) => one(chip(screen), 'sh-home__avatar');
  for (const callsign of ['Operator-1072', 'Vik', 'Sam', 'Gabe', 'Ben']) {
    await withScreen(homeV4({ profile: { ...GUEST, equipped: { card: 'card_dusk' } }, callsign }), ({ screen }) => {
      assert.ok(avatar(screen).classList.contains('sh-card--card_dusk'), callsign + ': still its card');
      assert.ok(one(avatar(screen), 'sh-avatar__mark'), callsign + ': the profile glyph on it');
      assert.equal(textOf(avatar(screen)), '', callsign + ': no letter');
      assert.equal(textOf(one(chip(screen), 'sh-home__lv')), 'LV', 'the level box says what it is');
      assert.equal(textOf(one(chip(screen), 'sh-emblem__n')), '14');
    });
  }
  assert.equal(mod.model.avatarInitial, undefined, 'no letter rule left');
});

test('home v4: on a phone, upright or on its side, the mode tag is a thumb\'s target (44 px, whatever the shell\'s scale)', () => {
  const sheet = css('client/src/ui/shell/menu.css');
  const blocks = [
    '@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse) {',
    '@media (max-width: 700px) and (orientation: portrait) {',
  ];
  for (const head of blocks) {
    const at = sheet.indexOf(head);
    assert.ok(at >= 0, head);
    const body = sheet.slice(at, sheet.indexOf('\n}\n', at));
    const rule = body.match(/\.sh-home__mode \{([^}]*)\}/);
    assert.ok(rule, `${head} sizes the mode tag in PLAY's corner`);
    assert.match(rule[1], /height: 44px;/);
  }
});
