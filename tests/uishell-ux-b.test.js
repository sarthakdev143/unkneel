// UX journey, stream B (docs/UX-JOURNEY.md B1-B11): the shell's menu, panels and notices.
// One test per item, against the real screens under a counting fake DOM (the CSS imports are
// stubbed) and against the style sheets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createEventBus, EV } from '../shared/events.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';
import { UNLOCK_BY_ID } from '../shared/progression.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';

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
  const shell = css('client/src/ui/shell/shell.css');
  const body = rule(shell, '.sh-toasts');
  assert.match(body, /bottom:/, 'anchored to the bottom');
  assert.equal(/\btop:/.test(body), false, 'not at the top, where they cover headers');
  assert.match(body, /left:\s*50%|justify-content:\s*center|align-items:\s*center|margin:\s*0 auto/, 'centred');
  const { INVITE_NOTES, REFRESH_HINT } = await import('../client/src/ui/shell/copy.js');
  for (const [reach, text] of Object.entries(INVITE_NOTES)) {
    assert.ok(text.length <= 64, `${reach} is one short line (${text.length})`);
    assert.equal(/README|tunnel|server/i.test(text), false, `${reach} sends nobody to the README`);
  }
  assert.ok(REFRESH_HINT.length <= 120, `the 40 Hz hint is short (${REFRESH_HINT.length})`);
  assert.ok(REFRESH_HINT.includes('40 Hz') && REFRESH_HINT.includes('60 Hz'));
  await withDom(async ({ dom, flush }) => {
    const { createToasts } = await import('../client/src/ui/shell/toasts.js');
    const host = dom.document.createElement('div');
    const toasts = createToasts(host);
    const stack = host.children[0];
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
test('B2: the pointer moves the one selection, the caption and the focus like the keyboard', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    const items = all(screen.el, 'sh-mi');
    assert.ok(items.length >= 6);
    const selected = () => items.filter((i) => i.classList.contains('is-sel'));
    assert.deepEqual(selected().map((i) => i.dataset.caption), [items[0].dataset.caption], 'PLAY starts selected, alone');
    const caption = all(screen.el, 'sh-menu__caption')[0];
    const priv = items[1];
    priv.fire('pointerenter');
    assert.deepEqual(selected(), [priv], 'one selection after the pointer moved');
    assert.equal(caption.textContent, priv.dataset.caption);
    assert.equal(dom.document.activeElement, priv, 'Enter now activates what the pointer is on');
    items[0].fire('focus');
    assert.deepEqual(selected(), [items[0]], 'the keyboard moves it back');
    assert.equal(caption.textContent, items[0].dataset.caption);
    const menu = css('client/src/ui/shell/menu.css');
    // The white ring is the selection's alone: no hover or focus ring of its own.
    assert.equal(/\.sh-mi\b[^{,]*:hover[^{]*\{[^}]*box-shadow:\s*(?!none)/.test(menu), false, 'no hover ring of its own');
    assert.equal(/\.sh-mi\b[^{,]*:focus-visible[^{]*\{[^}]*box-shadow:\s*(?!none)/.test(menu), false, 'no focus ring of its own');
    assert.match(menu, /\.sh-util\.sh-mi:not\(:disabled\)\.is-sel\s*\{[^}]*box-shadow/);
    assert.match(css('client/src/ui/styles/components.css'), /\.bl-card\.is-sel::after\s*\{[^}]*box-shadow/, 'a card wears the ring of its selection');
  });
});

// ------------------------------------------------------------------- B3 ---
test('B3: with sign-in not configured the menu never mentions the server', opts, async () => {
  const { homeView } = await import('../client/src/ui/shell/model.js');
  const unset = { google: '', support: '' };
  const view = homeView({ profile: GUEST, config: unset, status: 'guest', callsign: 'Vik' });
  assert.equal(view.banner, null);
  assert.equal(view.guestLine, true);
  assert.equal(homeView({ profile: GUEST, config: { google: 'g', support: '' }, status: 'guest', callsign: 'Vik' }).guestLine, false);
  assert.equal(homeView({ profile: { ...GUEST, kind: 'account' }, config: unset, status: 'account', callsign: 'Vik' }).guestLine, false);
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: unset });
    const text = dom.textOf(screen.el);
    assert.equal(/not set up|on this server|sign-in is not/i.test(text), false, text);
    const line = all(screen.el, 'sh-side__guestline')[0];
    assert.ok(line && !line.classList.contains('is-hidden'));
    assert.equal(line.textContent, 'Playing as a guest. Progress is saved on this device.');
  });
});

// ------------------------------------------------------------------- B4 ---
// B4 once explained the peek & fire access line. Every bit of gameplay is free since 2026-11-20:
// the line is gone, and the only money on the menu is an optional donation, said plainly.
test('B4: no access line under the chip; the footer support link says it is optional and gives only a cosmetic badge', opts, async () => {
  const { SUPPORT_LINK, SUPPORT_NOTE, supportLine } = await import('../client/src/ui/shell/copy.js');
  const menu = css('client/src/ui/shell/menu.css');
  assert.equal(/\.sh-mid__access\b/.test(menu), false, 'no access line styles');
  assert.match(rule(menu, '.sh-side__supportnote'), /--bl-color-text-3/, 'the note in the quiet tone');
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: 'https://buymeacoffee.com/x', dev: false } });
    assert.equal(all(screen.el, 'sh-mid__access').length, 0);
    assert.equal(/peek|days|unlock|locked/i.test(dom.textOf(all(screen.el, 'sh-mid')[0])), false, 'nothing about access by the chip');
    const link = all(screen.el, 'sh-side__support')[0];
    assert.ok(link && !link.classList.contains('is-hidden'));
    assert.equal(link.getAttribute('href'), 'https://buymeacoffee.com/x');
    assert.equal(all(link, 'sh-side__supportlabel')[0].textContent, `${SUPPORT_LINK}:`);
    assert.equal(all(link, 'sh-side__supportnote')[0].textContent, SUPPORT_NOTE);
    assert.equal(link.getAttribute('aria-label'), supportLine());
    const unset = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    assert.ok(all(unset.screen.el, 'sh-side__support')[0].classList.contains('is-hidden'), 'hidden without a page');
  });
});

// ------------------------------------------------------------------- B5 ---
test('B5: loadout has an EQUIP button by the weapon name and one way out, DONE', opts, async () => {
  const { equipButtonState } = await import('../client/src/ui/shell/model.js');
  assert.deepEqual(equipButtonState(false), { label: 'Equip', disabled: false });
  assert.deepEqual(equipButtonState(true), { label: 'Equipped', disabled: true });
  await withDom(async ({ dom }) => {
    const { createLoadoutPanel } = await import('../client/src/ui/shell/panelLoadout.js');
    const events = createEventBus();
    const sets = [];
    events.on(EV.UI_SET_LOADOUT, (p) => sets.push(p.loadout));
    let loadout = null;
    events.on(EV.UI_SET_LOADOUT, (p) => {
      loadout = p.loadout;
    });
    const ctx = { events, settings: { get: () => undefined }, game: { getLoadout: () => loadout, getProfile: () => null, getAccountConfig: () => null }, app: { isInMatch: () => false } };
    const panel = createLoadoutPanel(ctx, { closePanel() {} });
    panel.show();
    const text = dom.textOf(panel.el);
    assert.equal(/click to equip/i.test(text), false);
    const equip = all(panel.el, 'sh-loadout__equip')[0];
    assert.ok(equip, 'the EQUIP button exists');
    assert.equal(equip.tagName, 'BUTTON');
    assert.equal(equip.textContent, 'Equipped', 'the shown weapon is the equipped one');
    assert.equal(equip.disabled, true);
    const other = all(panel.el, 'sh-arm').find((a) => a.dataset.shown !== 'true' && a.attributes['aria-pressed'] === 'false');
    other.fire('focus');
    assert.equal(equip.textContent, 'Equip');
    assert.equal(equip.disabled, false);
    equip.fire('click');
    assert.equal(sets.length, 1, 'clicking EQUIP equips the weapon on show');
    assert.equal(equip.textContent, 'Equipped');
    assert.equal(equip.disabled, true);
    assert.equal(all(panel.el, 'sh-hint').length, 0, 'no separate [ESC] CLOSE hint');
    const done = all(panel.el, 'bl-btn--primary').find((b) => /Done/.test(b.textContent));
    assert.ok(done && /Esc/.test(done.textContent), 'DONE carries the Esc hint');
    panel.dispose();
  });
});

// B6, B7, B9 and B12 (the old Settings and Controls pages) are covered for v3 by
// tests/uishell-settings-v3.test.js and tools/settings-nav-check.mjs.

// ------------------------------------------------------------------- B8 ---
test('B8: the home screen has no Esc hint', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    const hints = all(screen.el, 'sh-hint').map((n) => dom.textOf(n));
    assert.equal(hints.some((t) => /esc/i.test(t)), false, hints.join(' | '));
    assert.ok(hints.length >= 2, 'the arrow and Enter hints stay');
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
  const result = { matchId: 7, mode: 'tdm', mapId: 'drydock', reason: 'score', durationMs: 512000, returnAt: 60000, teamScores: [50, 42], mvpId: 1, rows: [{ id: 1, name: 'Vik', team: 1, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: 'end' },
    input: { getBindings: () => [] },
    game: { getResult: () => result, getLocalId: () => 1, getPlayer: () => null, getPlayerName: () => 'Vik', getRoom: () => ({ settings: { isPublic: false }, players: [{ id: 1, ready: false, sittingOut: false }] }), isHost: () => true, getServerTime: () => 0, getProgress: () => progress, getProfile: () => null, getAccountConfig: () => config },
    portal: { name: 'test', commercialBreak: () => null },
  };
  const screen = createPostmatchScreen(ctx, { sound() {} });
  screen.show();
  screen.update();
  return screen;
}

test('B11: an unlock row shows the full name, its kind and NEW; the guest line appears once, in its own box', opts, async () => {
  await withDom(async ({ dom }) => {
    const screen = await postmatch({ google: '', support: '' });
    const tiles = all(screen.el, 'sh-utile');
    assert.equal(tiles.length, 2);
    const point = tiles.find((t) => t.dataset.id === 't_pointman');
    assert.equal(all(point, 'sh-utile__name')[0].textContent, UNLOCK_BY_ID.t_pointman.name, 'the full name');
    assert.equal(all(point, 'sh-utile__kind')[0].textContent, 'Title');
    assert.equal(all(point, 'sh-utile__note')[0].textContent, 'Held');
    const text = dom.textOf(screen.el);
    assert.equal((text.match(/progress is kept on this browser/gi) || []).length, 1, 'once');
    const guest = all(screen.el, 'sh-rw__guest')[0];
    assert.match(dom.textOf(guest), /progress is kept on this browser/i);
    screen.dispose();
    const sheet = css('client/src/ui/shell/postmatch.css');
    assert.equal(/text-overflow:\s*ellipsis/.test(rule(sheet, '.sh-post .sh-rw__unlockrow .sh-utile__name')), false, 'the name is never cut');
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
    assert.equal(all(plain.el, 'sh-utile__note')[0].textContent, 'Progress is kept on this browser', 'other lists keep their notes');
  });
});

// ------------------------------------------------------- review fixes ---
test('fix: a hover over a menu item never takes the focus out of a text field', opts, async () => {
  await withDom(async ({ dom }) => {
    const { screen } = await menuFixture({ config: { google: 'g', support: '', dev: false } });
    const items = all(screen.el, 'sh-mi');
    const field = all(screen.el, 'sh-mid__callsign')[0];
    field.focus();
    assert.equal(dom.document.activeElement, field);
    items[1].fire('pointerenter');
    assert.equal(dom.document.activeElement, field, 'the typing goes on in the field');
    assert.equal(items[1].classList.contains('is-sel'), true, 'but the marker and caption follow the pointer');
    assert.equal(all(screen.el, 'sh-menu__caption')[0].textContent, items[1].dataset.caption);
    items[0].focus();
    items[2].fire('pointerenter');
    assert.equal(dom.document.activeElement, items[2], 'from a button the focus still follows');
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

test('fix: at phone width the menu chip lines sit left with the chip', () => {
  const menu = css('client/src/ui/shell/menu.css');
  assert.match(menu, /@media \(max-width: 700px\)[\s\S]*\.sh-mid__foot\s*\{[^}]*align-items:\s*flex-start/);
});
