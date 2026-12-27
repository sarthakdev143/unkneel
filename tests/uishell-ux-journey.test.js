// UX journey, stream B (docs/UX-JOURNEY.md B1-B11): the shell's menu, panels and notices.
// One test per item, against the real screens under a counting fake DOM (the CSS imports are
// stubbed) and against the style sheets.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeDom } from './support/fakeDom.js';
import { installDom, textOf } from './support/v3dom.js';
import { createEventBus, EV } from '../shared/events.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';
import { UNLOCK_BY_ID } from '../shared/progression.js';
import { makeProgress } from '../client/dev/shellFixtures.js';
import { computed, rulesAt } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

const css = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function rule(sheet, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = sheet.match(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

/** A fake DOM with the bits the shell screens read (dataset, value, a tick-driven clock). */
function withDom(run) {
  const saved = { document: globalThis.document, window: globalThis.window, performance: globalThis.performance, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  const dom = createFakeDom();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = make(tag);
    el.dataset = {};
    el.value = '';
    el.title = '';
    const append = el.append;
    el.append = (...kids) => append(...kids.map((k) => (typeof k === 'string' ? dom.document.createTextNode(k) : k)));
    el.replaceChildren = (...kids) => {
      el.children.length = 0;
      el.append(...kids);
    };
    el.dispatchEvent = () => true;
    el.replaceWith = (next) => {
      const parent = el.parentElement;
      if (!parent) return;
      parent.children.splice(parent.children.indexOf(el), 1, next);
      next.parentElement = parent;
      el.parentElement = null;
    };
    const props = {};
    el.style = {
      setProperty: (name, value) => {
        props[name] = String(value);
      },
      getPropertyValue: (name) => props[name] || '',
      removeProperty: (name) => {
        delete props[name];
      },
    };
    return el;
  };
  globalThis.location = { origin: 'http://localhost:3000', hostname: 'localhost' };
  globalThis.Image = class {
    set src(value) {
      this._src = value;
    }
    get src() {
      return this._src;
    }
  };
  dom.document.createElementNS = (ns, tag) => dom.document.createElement(tag);
  globalThis.document = dom.document;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const timers = new Map();
  let nextTimer = 0;
  globalThis.performance = { now: () => 0 };
  globalThis.setTimeout = (fn) => (timers.set(++nextTimer, fn), nextTimer);
  globalThis.clearTimeout = (id) => timers.delete(id);
  const flush = () => {
    const pending = [...timers.values()];
    timers.clear();
    for (const fn of pending) fn();
  };
  const restore = () => {
    delete globalThis.Image;
    delete globalThis.location;
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.performance = saved.performance;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
  };
  return Promise.resolve(run({ dom, flush })).finally(restore);
}

/** Ancestor chain (root first) of a fake-DOM node, as cssCascade nodes. */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) chain.unshift({ tag: n.tagName, classes: (n._class || n.className || '').split(/\s+/).filter(Boolean) });
  return chain;
}

function all(root, cls, out = []) {
  if (root.nodeType === 1 && root.classList.contains(cls)) out.push(root);
  for (const k of root.children || []) all(k, cls, out);
  return out;
}

const GUEST = { kind: 'guest', name: 'Vik', level: 3, xp: 900, into: 100, need: 400, owned: [], equipped: {}, challenges: [], streak: { days: 0, bonusXp: 0 }, supporter: false, loadoutSlots: 1 };
const BINDINGS = [
  { action: 'leanLeft', label: 'Lean left', group: 'move', rebindable: true, codes: ['KeyQ'], keys: ['Q'], alsoOn: [] },
  { action: 'leanRight', label: 'Lean right', group: 'move', rebindable: true, codes: ['KeyE'], keys: ['E'], alsoOn: [] },
];

async function menuFixture({ config, profile = GUEST } = {}) {
  const { createMenuScreen } = await import('../client/src/ui/shell/screenMenu.js');
  const events = createEventBus();
  const ctx = {
    events,
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    net: { getStatus: () => 'open', getPing: () => 20 },
    input: { getBindings: () => BINDINGS },
    game: { getProfile: () => profile, getAccountConfig: () => config, getAccountStatus: () => ({ status: 'guest' }) },
  };
  const shell = { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false };
  const screen = createMenuScreen(ctx, shell);
  screen.show();
  return { screen, ctx, events };
}

// ------------------------------------------------------------------- B1 ---
test('B1: toasts sit at the bottom centre, are short, and can be cleared', opts, async () => {
  // The stack's seat is judged on the built stack's cascaded values (below, once it exists).
  const { INVITE_NOTES, REFRESH_HINT } = await import('../client/src/ui/shell/copy.js');
  for (const [reach, text] of Object.entries(INVITE_NOTES)) {
    assert.ok(text.length <= 64, `${reach} is one short line (${text.length})`);
    assert.equal(/README|tunnel|server/i.test(text), false, `${reach} sends nobody to the README`);
  }
  assert.ok(REFRESH_HINT.length <= 120, `the 40 Hz hint is short (${REFRESH_HINT.length})`);
  // Home's own line under the chip since firstrun-1 (no toast), in plain words: what to do, no jargon first.
  assert.ok(REFRESH_HINT.includes('60 Hz') && !REFRESH_HINT.includes('fps'), '"60 Hz" on one line (a no-break space)');
  await withDom(async ({ dom, flush }) => {
    const { createToasts } = await import('../client/src/ui/shell/toasts.js');
    const host = dom.document.createElement('div');
    const toasts = createToasts(host);
    const stack = host.children[0];
    // The built stack's cascaded seat (shell.css through the cascade seam): bottom centre, never top.
    const toastRules = rulesAt(new URL('../client/src/ui/shell/shell.css', import.meta.url));
    const chain = chainOf(stack);
    assert.ok(computed(toastRules, chain, 'bottom'), 'anchored to the bottom');
    assert.equal(computed(toastRules, chain, 'top'), '', 'not at the top, where they cover headers');
    assert.ok(
      computed(toastRules, chain, 'left') === '50%'
        || computed(toastRules, chain, 'justify-content') === 'center'
        || computed(toastRules, chain, 'align-items') === 'center'
        || /^0\s+auto\b/.test(computed(toastRules, chain, 'margin')),
      'centred',
    );
    toasts.push('Invite link copied.');
    toasts.push('Another one.', 'warn');
    assert.equal(stack.children.length, 2);
    assert.equal(typeof toasts.clear, 'function');
    toasts.clear();
    flush();
    assert.equal(stack.children.length, 0, 'clear() empties the stack');
    toasts.push('After the clear.');
    assert.equal(stack.children.length, 1, 'and the stack still works');
  });
});

// ------------------------------------------------------------------- B2 ---
test('B2: the pointer moves the focus like the keyboard (one selection); every control says what it is', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    const buttons = screen.el.querySelectorAll('button').filter((b) => !b.classList.contains('is-hidden'));
    assert.ok(buttons.length >= 7);
    const tile = buttons.find((b) => b.dataset.id === 'private');
    tile.fire('pointerenter');
    assert.equal(dom.document.activeElement, tile, 'Enter now activates what the pointer is on');
    // Every control has a name a screen reader can say: its words, or an aria-label (the gear, the ✕).
    for (const b of buttons) assert.ok(dom.textOf(b).trim() || b.getAttribute('aria-label'), `${b.dataset.id} is named`);
    const brand = css('client/src/ui/shell/brand.css');
    // The selection is drawn by the tile itself (the accent frame), not a browser ring.
    assert.match(brand, /\.sh-tile:focus::after,[^{]*\{[^}]*transform:\s*scale\(1\)/, 'the selection fills the notch with the brass tick');
  });
});

// ------------------------------------------------------------------- B3 ---
test('B3: Home never mentions the server or sign-in while all is well, configured or not', opts, async () => {
  // B3's claim: nothing to fix, nothing said. A played guest is told sign-in keeps progress
  // everywhere (the later guest-honesty line, pinned in uishell-home-lobby.test.js) — that guest is
  // not "all is well", so B3 runs on an account and a fresh guest, who get no such line.
  const profiles = [
    { ...GUEST, kind: 'account' },
    { ...GUEST, xp: 0, heldXp: 0, stats: { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, favWeapon: '' } },
  ];
  for (const config of [{ google: '', support: '' }, { google: 'g', support: '' }]) {
    for (const profile of profiles) {
      await withDom(async ({ dom }) => {
        const { screen } = await menuFixture({ config, profile });
        const text = dom.textOf(screen.el);
        assert.equal(/server|sign[ -]?in|guest|device|browser/i.test(text), false, text);
      });
    }
  }
  const { homeStatus } = await import('../client/src/ui/shell/model.js');
  assert.equal(homeStatus({ view: { online: true, tone: 'good', text: 'Online' }, offline: false, sinceShow: 9e9 }), '');
});

// ------------------------------------------------------------------- B4 ---
// B4 once explained the peek & fire access line. Every bit of gameplay is free since 2026-11-20:
// the line is gone, and the only money on the menu is an optional donation, said plainly.
test('B4: no access line by the name; Home carries no money (the optional support link is in the Profile foot)', opts, async () => {
  const menu = css('client/src/ui/shell/menu.css');
  assert.equal(/\.sh-mid__access\b/.test(menu), false, 'no access line styles');
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: 'https://buymeacoffee.com/x', dev: false } });
    assert.equal(all(screen.el, 'sh-mid__access').length, 0);
    assert.equal(/peek|days|unlock|locked/i.test(dom.textOf(all(screen.el, 'sh-home__chip')[0])), false, 'nothing about access by the name');
    assert.equal(/support|coffee|donat/i.test(dom.textOf(screen.el)), false, 'nothing about money on Home');
  });
  const panelDom = installDom();
  try {
    const { createProfilePanel } = await import('../client/src/ui/shell/panelProfile.js');
    const { makeProfile } = await import('../client/dev/shellFixtures.js');
    const { SUPPORT_LINK, SUPPORT_NOTE } = await import('../client/src/ui/shell/copy.js');
    const config = { google: 'g', support: 'https://buymeacoffee.com/x' };
    const panel = createProfilePanel({
      events: createEventBus(),
      settings: { get: () => 'Vik' },
      game: { getProfile: () => makeProfile({}), getAccountConfig: () => config },
    }, { closePanel() {}, openPanel() {}, toast() {} });
    panelDom.doc.body.append(panel.el);
    panel.show();
    const support = panel.el.querySelector('.sh-prof__support');
    assert.ok(support && panel.el.querySelector('.sh-prof__foot').contains(support), 'the support link lives in the Profile foot');
    assert.equal(support.hidden, false, 'shown when the server has a support page');
    assert.equal(textOf(support), `${SUPPORT_LINK}: ${SUPPORT_NOTE}`, 'said plainly, with no pressure');
    panelDom.tap(support);
    assert.deepEqual(panelDom.opened, [[config.support, '_blank']], 'the one way out opens the optional support page');
    panel.dispose();
  } finally {
    panelDom.restore();
  }
});

// ------------------------------------------------------------------- B5 ---
// B5 (an EQUIP by the weapon's name, one way out) is the Arsenal Board's now (CONTRACT 9.12): a press
// on a card equips it, the kit in use is lit (a state, not the word "Equipped"), and ‹ HOME (Esc) is
// the one way out. tests/uishell-loadout-board.test.js pins it.
test('B5: the loadout has one way out, ‹ HOME, and the kit in use is lit', opts, async () => {
  const { equipButtonState } = await import('../client/src/ui/shell/model.js');
  assert.deepEqual(equipButtonState(false), { label: 'Equip', disabled: false });
  assert.deepEqual(equipButtonState(true), { label: 'Equipped', disabled: true });
  const dom = installDom();
  try {
    const { createLoadoutPanel } = await import('../client/src/ui/shell/panelLoadout.js');
    const { makeProfile } = await import('../client/dev/shellFixtures.js');
    const loadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
    const ctx = {
      events: createEventBus(),
      settings: { get: () => undefined },
      game: { getLoadout: () => loadout, getProfile: () => makeProfile({ kind: 'guest', level: 1 }), getAccountConfig: () => ({ google: '', support: '' }), getLocalView: () => ({ active: false, alive: true }), getPhase: () => -1, getSpawnSwap: () => 0 },
      session: { offline: false },
      app: { isInMatch: () => false, getState: () => 'menu' },
      engine: { getQuality: () => null },
      weaponModels: null,
      debug: { reportError() {} },
    };
    const closed = [];
    const panel = createLoadoutPanel(ctx, { closePanel: (...args) => closed.push(args) });
    dom.doc.body.append(panel.el);
    panel.show();
    assert.deepEqual([...panel.el.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id), ['kr7', 'p9', 'flash'], 'the kit in use is lit');
    const back = panel.el.querySelector('.sh-arsenal__back');
    assert.equal(textOf(back), 'Home', 'the one way out is ‹ HOME');
    dom.tap(back);
    assert.deepEqual(closed, [[true]], '‹ HOME closes the page as the user');
    assert.doesNotMatch(textOf(panel.el), /\bDone\b/, 'no DONE');
    panel.dispose();
  } finally {
    dom.restore();
  }
});

// B6, B7, B9 and B12 (the old Settings and Controls pages) are covered for v3 by
// tests/uishell-settings-model.test.js and tools/settings-nav-check.mjs.

// ------------------------------------------------------------------- B8 ---
test('B8: the home screen has no key hints at all (v4: not even [Enter] Select)', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    assert.equal(all(screen.el, 'sh-hint').length, 0);
    assert.equal(/\[(Enter|Esc)\]/i.test(dom.textOf(screen.el)), false);
  });
});

// ------------------------------------------------------------------ B10 ---
test('B10: the loading title fits every map name', opts, async () => {
  const { titleFit } = await import('../client/src/ui/shell/model.js');
  assert.equal(titleFit('Drydock'), 8, 'short names keep the base size');
  assert.equal(titleFit('PROVING GROUND'), 14);
  assert.equal(titleFit('  Test Range '), 10);
  // The Archivo title role (48 px at 62%, +0.03em): a capital and its tracking take under 0.48em
  // (measured in Chrome on 2026-11-21: TEST RANGE 220 px, DRYDOCK 176 px, PROVING GROUND 322 px).
  // One size for every name: on a 360 px phone a long name breaks between its words, so the longest
  // word must fit the line (the screen less its margins).
  const sheet = css('client/src/ui/shell/loading.css');
  const body = rule(sheet, '.sh-loading__map');
  assert.match(body, /font-size:\s*var\(--bl-size-title\)/);
  assert.match(body, /font-stretch:\s*var\(--bl-width-title\)/);
  assert.match(body, /white-space:\s*normal/, 'a long name may break between its words');
  const word = Math.max(...MAP_IDS.flatMap((id) => getMapMeta(id).name.trim().split(/\s+/).map((w) => w.length)));
  assert.ok(word * 48 * 0.48 <= 0.86 * 360, `the longest word (${word} letters) fits a phone's line`);
  await withDom(async () => {
    const { createLoadingScreen } = await import('../client/src/ui/shell/screenLoading.js');
    const events = createEventBus();
    const lengths = [];
    let mapId = MAP_IDS[0];
    const ctx = { events, game: { getMatch: () => ({ mapId, mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000 }) } };
    const screen = createLoadingScreen(ctx);
    const title = all(screen.el, 'sh-loading__map')[0];
    for (const id of MAP_IDS) {
      mapId = id;
      screen.show();
      const n = Number(title.style.getPropertyValue('--sh-n'));
      assert.equal(n, titleFit(getMapMeta(id).name), id);
      lengths.push(n);
    }
    assert.ok(lengths.length >= 4);
    screen.dispose();
  });
});

// ------------------------------------------------------------------ B11 ---
async function postmatch(config) {
  const { createPostmatchScreen } = await import('../client/src/ui/shell/screenPostmatch.js');
  const events = createEventBus();
  const progress = makeProgress({ kind: 'guest', level: 5, frac: 0.9, kills: 30, won: true });
  progress.unlocked = ['t_pointman', 'olive'];
  const result = { matchId: 7, mode: 'tdm', mapId: 'drydock', reason: 'score', durationMs: 512000, teamScores: [50, 42], mvpId: 1, rows: [{ id: 1, name: 'Vik', team: 1, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: 'end' },
    input: { getBindings: () => [] },
    game: { getResult: () => result, getLocalId: () => 1, getPlayer: () => null, getPlayerName: () => 'Vik', getRoom: () => ({ settings: { isPublic: false }, players: [{ id: 1, ready: false, onSummary: true }] }), isHost: () => true, getServerTime: () => 0, getProgress: () => progress, getProfile: () => null, getAccountConfig: () => config },
    portal: { name: 'test', commercialBreak: () => null },
  };
  const screen = createPostmatchScreen(ctx, { sound() {} });
  screen.show();
  screen.update();
  return screen;
}

test('B11 (v4): the Debrief names the first unlock in full with its kind on one line, "+N more" for the rest; no "Held", no contradicting lines', opts, async () => {
  const { unlockLine } = await import('../client/src/ui/shell/model.js');
  assert.equal(unlockLine(['t_pointman']), `Unlocked: ${UNLOCK_BY_ID.t_pointman.name} title`);
  assert.equal(unlockLine(['card_dusk', 'olive']), `Unlocked: ${UNLOCK_BY_ID.card_dusk.name} player card +1 more`);
  assert.equal(unlockLine(['slot_2']), 'Unlocked: Loadout slot 2');
  assert.equal(unlockLine(['olive']), `Unlocked: ${UNLOCK_BY_ID.olive.name} camo`, 'a camo is a camo wherever a player reads it (firstrun-2: "finish" was jargon)');
  assert.equal(unlockLine(['sand']), 'Unlocked: Sand camo', 'coldeyes-4 039 and 085 read "Sand finish"');
  assert.equal(unlockLine([]), '');
  await withDom(async ({ dom }) => {
    const screen = await postmatch({ google: '', support: '' });
    const text = dom.textOf(screen.el);
    assert.doesNotMatch(text, /Held|either way|kept on this browser/i, 'no sign-in copy where sign-in is not set up');
    screen.dispose();
  });
});

test('B11: a tile in the post-match list says EQUIPPED for an equipped unlock', opts, async () => {
  await withDom(async () => {
    const { unlockTile } = await import('../client/src/ui/shell/progressKit.js');
    const tile = unlockTile({ status: true });
    tile.update(UNLOCK_BY_ID.olive, 'equipped', null);
    assert.equal(all(tile.el, 'sh-utile__note')[0].textContent, 'Equipped');
    tile.update(UNLOCK_BY_ID.olive, 'owned', null);
    assert.equal(all(tile.el, 'sh-utile__note')[0].textContent, 'New');
    tile.update(UNLOCK_BY_ID.olive, 'held', { google: '' });
    assert.equal(all(tile.el, 'sh-utile__note')[0].textContent, 'Held');
    const plain = unlockTile();
    plain.update(UNLOCK_BY_ID.olive, 'held', { google: '' });
    assert.equal(all(plain.el, 'sh-utile__note')[0].textContent, 'Play a match to wear it', 'a guest with no row yet (I1): the Profile says what it takes');
    plain.update(UNLOCK_BY_ID.t_recruit, 'held', { google: 'g' });
    assert.equal(all(plain.el, 'sh-utile__note')[0].textContent, 'Play a match to wear it', 'with or without sign-in');
  });
});

// ------------------------------------------------------- review fixes ---
test('fix: Home has no text field, so a hover always moves the focus (the room code is typed in its dialog)', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    assert.equal(screen.el.querySelectorAll('input').length, 0);
    const [a, b] = all(screen.el, 'sh-home__tile');
    a.fire('pointerenter');
    assert.equal(dom.document.activeElement, a);
    b.fire('pointerenter');
    assert.equal(dom.document.activeElement, b, 'the focus follows the pointer');
  });
});

test('fix: a held unlock reads HELD, not NEW', opts, async () => {
  const { unlockTile } = await import('../client/src/ui/shell/progressKit.js');
  await withDom(async () => {
    const tile = unlockTile({ status: true });
    tile.update(UNLOCK_BY_ID.olive, 'held', { google: 'g' });
    assert.equal(all(tile.el, 'sh-utile__note')[0].textContent, 'Held');
  });
});

test('fix: at phone width the chip keeps the name (the wordmark gives way, the name is cut with an ellipsis)', () => {
  const menu = css('client/src/ui/shell/menu.css');
  assert.match(menu, /@media \(max-width: 700px\) and \(orientation: portrait\)[\s\S]*\.sh-home__logo \.sh-logo__word\s*\{[^}]*display:\s*none/);
  assert.match(menu, /\.sh-home__name\s*\{[^}]*text-overflow:\s*ellipsis/);
});
