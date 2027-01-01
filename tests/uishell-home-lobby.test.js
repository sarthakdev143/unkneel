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
import { installDom as v3installDom, textOf } from './support/v3dom.js';
import { createSessionKind, TRAINING_FAILED } from '../client/src/core/sessionKind.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSheet, computed } from './support/cssCascade.js';
import { createShellGame } from './support/shellGame.js';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT, botLoadout } from '../shared/loadouts.js';
import { TEAM, MODE_IDS } from '../shared/constants.js';
import { modeBrief, TRAINING_OPEN_MS, uiScale } from '../client/src/ui/shell/model.js';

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

// Declaration pins a built element's cascaded value can judge are driven through cssCascade on
// the real built screen (the DS339 pattern, as in uishell-postmatch-report): the refresh-hint
// line's anchoring and the mode tag's phone height are read off elements stood in their real
// ancestors and state, @media blocks sliced after the base sheet. Kept pins say so where they
// stand: whole-sheet censuses, pseudo-element / :focus / :root rules the cascade never matches,
// @media conditions themselves (mediaRules asserts the header), and the lobby hints band's
// viewport geometry (@media conditions a stood element cannot judge).
const brandText = read('client/src/ui/shell/brand.css');
const menuText = read('client/src/ui/shell/menu.css');
/** The sheets in load order: screenMenu imports brand.css, then menu.css. */
const HOME_RULES = [...parseSheet(brandText), ...parseSheet(menuText)];
/** Ancestor chain (root first) of a harness node, as cssCascade nodes (data-* attrs included). */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
  }
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);
/** The body of the block whose header starts with `head`. */
function block(text, head) {
  const at = text.indexOf(head);
  assert.ok(at >= 0, head);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed block');
}
/** The base sheet plus the rules inside the first block whose header starts with `head`. */
function mediaRules(text, head) {
  const body = block(text, head);
  return [...parseSheet(text), ...parseSheet(body.slice(body.indexOf('{') + 1))];
}

// ------------------------------------------------------------ a small DOM ---
// tests/support/v3dom.js, with the CSS that hides things on these screens, for offsetParent (what
// focusables() reads): the closed join row, the closed match setup, a disabled join button.
function hiddenByCss(n) {
  const parent = n.parentElement;
  if (n.classList.contains('sh-menu__joinrow') && parent && !parent.classList.contains('is-open')) return true;
  if (n.classList.contains('sh-lobby__setup') && parent && !parent.classList.contains('is-setup')) return true;
  if (n.classList.contains('sh-lobby__menu') && parent && parent.classList.contains('is-setup')) return true;
  if (n.classList.contains('sh-menu__joinbtn') && n.disabled) return true;
  return false;
}
const installDom = () => v3installDom({ hiddenBy: hiddenByCss });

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
    const toasts = [];
    const shell = { sound: (id) => sounds.push(id), toast: (...args) => toasts.push(args), openPanel: (p) => opened.push(p), isJoinDismissed: () => false, getPanel: () => null };
    const screen = mod.menu.createMenuScreen(ctx, shell);
    return { screen, events, opened, sent, net, store, ctx, sounds, toasts };
  };
}
/** What a player can read on the screen: every text that is not hidden. */
function visibleText(node) {
  if (node.nodeType === 3) return node.data;
  if (node.classList?.contains('is-hidden') || node.hidden) return '';
  return node.children.map(visibleText).join(' ');
}

test('home v4: nine things: the logo, the chip and the gear, PLAY (the one filled button: the mode it plays and the way to change it), four tiles, the squad chip; nothing else', opts, async () => {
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
      }, ({ screen, toasts }) => {
        const corner = one(screen.el, 'sh-home__corner');
        const note = one(screen.el, 'sh-home__screen');
        assert.ok(corner.contains(note), 'in the corner, under the chip and the gear');
        // Its anchoring, judged on the built line: absolute in the corner, under the chip,
        // its right edge on the corner's.
        assert.equal(cssOn(HOME_RULES, note, 'position'), 'absolute');
        assert.match(cssOn(HOME_RULES, note, 'top'), /^calc\(100% \+/, 'under the chip');
        assert.equal(cssOn(HOME_RULES, note, 'right'), '0', 'its right edge on the corner\'s');
        assert.ok(note.hidden, 'nothing measured yet');
        later.shift()?.();
        for (let i = 0; i < 200 && frames.length; i++) frames.shift()((t += 25));
        assert.deepEqual(toasts, [], 'no toast over the tiles: the line is all it says');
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
  let skew = 0;
  const make = homeV4();
  // Inside the DOM (v3dom installs its own clock on performance): skew it for this test's own clock.
  await withScreen(() => {
    const real = performance.now.bind(performance);
    performance.now = () => real() + skew;
    return make();
  }, ({ screen, dom, sent, ctx, events }) => {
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

test('home v4: the squad chip is off the arrow walk, the arrows leave it (Up to the grid, Down holds) and hover focuses it', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom }) => {
    const squad = item(screen, 'squad');
    const training = item(screen, 'training');
    // The edges hold where they always did, never stepping onto the chip.
    training.focus();
    dom.press('ArrowDown');
    assert.equal(name(dom), 'training', 'Down from the grid holds; the chip stays off the arrow walk');
    item(screen, 'settings').focus();
    dom.press('ArrowDown');
    assert.equal(name(dom), 'play', 'Down from the corner enters PLAY, never the chip');
    training.focus();
    dom.press('ArrowRight');
    assert.equal(name(dom), 'training', 'Right from the last column holds, never the chip');
    // Tab reaches it (it is a button); from it the arrows leave upward, and hold on the bottom edge.
    squad.focus();
    dom.press('ArrowUp');
    assert.equal(name(dom), 'private', 'Up from the chip: the grid above it');
    squad.focus();
    dom.press('ArrowDown');
    assert.equal(name(dom), 'squad', 'Down from the chip: holds at the bottom edge');
    squad.focus();
    dom.press('ArrowRight');
    assert.equal(name(dom), 'squad', 'Right: holds too');
    squad.focus();
    dom.press('ArrowLeft');
    assert.equal(name(dom), 'squad', 'Left: holds too');
    // Hovering it moves the focus like every other control.
    item(screen, 'play').focus();
    squad.fire('pointerenter');
    assert.equal(name(dom), 'squad', 'hovering the chip focuses it');
  });
});

const tick = () => new Promise((r) => setImmediate(r));

test('home v4: the squad chip copies the invite link; a refused or missing clipboard shows the link instead and never says copied', opts, async () => {
  // Copied: the label says so, and the URL is the page's own address with the squad code.
  const copied = [];
  await withScreen(homeV4(), async ({ screen, toasts }) => {
    globalThis.navigator = { clipboard: { writeText: (u) => (copied.push(u), Promise.resolve()) } };
    const chip = item(screen, 'squad');
    const code = textOf(one(chip, 'sh-home__squadlabel')).replace(/^Squad /, '');
    assert.match(code, /^[A-Z0-9]{5}$/, 'the chip names the squad code');
    chip.click();
    await tick();
    assert.equal(textOf(one(chip, 'sh-home__squadlabel')), 'Squad link copied');
    assert.deepEqual(copied, [`https://play.example/?squad=${code}`]);
    assert.deepEqual(toasts, [], 'no toast when the clipboard took it');
  });
  // A refused write (permissions, not a secure context): the link is shown, the label never claims copied.
  await withScreen(homeV4(), async ({ screen, toasts }) => {
    globalThis.navigator = { clipboard: { writeText: () => Promise.reject(new Error('denied')) } };
    const chip = item(screen, 'squad');
    const code = textOf(one(chip, 'sh-home__squadlabel')).replace(/^Squad /, '');
    chip.click();
    await tick();
    assert.equal(textOf(one(chip, 'sh-home__squadlabel')), `Squad ${code}`, 'a refused write never says copied');
    assert.deepEqual(toasts, [[`Share this link: https://play.example/?squad=${code}`, 'info', 12000]], 'the link carries the URL');
  });
  // No clipboard at all (an insecure LAN origin): the same manual fallback.
  await withScreen(homeV4(), async ({ screen, toasts }) => {
    globalThis.navigator = {};
    const chip = item(screen, 'squad');
    const code = textOf(one(chip, 'sh-home__squadlabel')).replace(/^Squad /, '');
    chip.click();
    await tick();
    assert.equal(textOf(one(chip, 'sh-home__squadlabel')), `Squad ${code}`, 'no clipboard never says copied');
    assert.deepEqual(toasts, [[`Share this link: https://play.example/?squad=${code}`, 'info', 12000]], 'the link is shown instead');
  });
});

test('home v4: on localhost the squad link points at the network address the server reports, like the lobby invite', opts, async () => {
  const savedFetch = globalThis.fetch;
  try {
    const asked = [];
    const copied = [];
    await withScreen(() => {
      globalThis.location = { hostname: '127.0.0.1', origin: 'http://127.0.0.1:3000', pathname: '/' };
      globalThis.fetch = (url) => {
        asked.push(url);
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ lan: ['http://192.168.1.6:3000'] }) });
      };
      globalThis.navigator = { clipboard: { writeText: (u) => (copied.push(u), Promise.resolve()) } };
      return homeV4()();
    }, async ({ screen }) => {
      assert.deepEqual(asked, ['/lan.json'], 'the server is asked where the network reaches it, ahead of the click');
      await tick();
      const chip = item(screen, 'squad');
      const code = textOf(one(chip, 'sh-home__squadlabel')).replace(/^Squad /, '');
      chip.click();
      await tick();
      assert.deepEqual(copied, [`http://192.168.1.6:3000/?squad=${code}`], 'never the loopback address: a friend cannot open it');
      assert.equal(textOf(one(chip, 'sh-home__squadlabel')), 'Squad link copied');
    });
  } finally {
    globalThis.fetch = savedFetch;
  }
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

test('home v4: the store-outage notice (SAVE_DOWN) never cancels a search; only a room refusal brings PLAY back (LOW-3)', opts, async () => {
  await withScreen(homeV4(), ({ screen, dom, events }) => {
    const label = () => textOf(one(item(screen, 'play'), 'sh-fill__label'));
    item(screen, 'play').focus();
    dom.press('Enter');
    assert.equal('finding' in screen.el.dataset, true, 'PLAY is finding a match');
    events.emit(EV.NET_ERROR, { code: 'SAVE_DOWN', message: 'Progress is not being saved right now.' });
    assert.equal('finding' in screen.el.dataset, true, 'the unsolicited notice keeps the search: still finding');
    assert.equal(label(), 'Finding match', 'PLAY still reads as searching');
    events.emit(EV.NET_ERROR, { code: 'SERVER_FULL', message: 'full' });
    assert.equal(label(), 'Play', 'a real refusal still brings PLAY back');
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
  // Kept as pins: whole-sheet censuses (no banned property in ANY rule, declared-once counts,
  // exactly one title size), pseudo-element / :focus / :root[data-input] rules the cascade
  // never matches, and an @media header — a cascaded read judges only elements stood in it.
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
  for (const rel of ['client/src/ui/shell/brand.css', 'client/src/ui/shell/menu.css', 'client/src/ui/shell/challenges.css', 'client/src/ui/shell/lobby.css']) { // roster rules ride lobby.css's tail (Tier 5.5)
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
  const roster = lobby.slice(lobby.indexOf('.sh-roster {')); // Tier 5.5 tail slice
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
      { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: false, isHost: false, ping: 112, loaded: true, ready: true, level: 37, title: 'Sentinel', card: 'card_aurora', supporter: true, loadout: DEFAULT_LOADOUT },
      { id: 3, name: 'Marlow', team: TEAM.ALPHA, isBot: true, isHost: false, ping: 0, loaded: true, ready: false, level: 0, title: '', card: 'card_basic', supporter: false, loadout: botLoadout(3) },
    ].map((p) => (mode === 'tdm' || mode === 'bomb' ? p : { ...p, team: TEAM.NONE })),
  };
}
function lobbyFixture({ host = true, mode = 'tdm', ending = false, onSummary = [], portal = null, toasts = [], graveyard = false, settingsValues = {}, botsJoining = false } = {}) {
  return () => {
    const events = createEventBus();
    const r = room(mode);
    if (!host) {
      r.hostId = 2;
      r.players[0].isHost = false;
      r.players[1].isHost = true;
    }
    if (ending) r.phase = 'match';
    r.botsJoining = botsJoining;
    for (const p of r.players) p.onSummary = onSummary.includes(p.id);
    const game = createShellGame({ room: r, maps: MAPS });
    const sent = [];
    for (const ev of [EV.UI_START_MATCH, EV.UI_SET_READY, EV.UI_PLAY_AGAIN, EV.UI_UPDATE_ROOM_SETTINGS, EV.UI_LEAVE_ROOM, EV.UI_KICK, EV.UI_SET_TEAM]) events.on(ev, (p) => sent.push([ev, p]));
    const opened = [];
    const ctx = { events, game, net: { getWelcome: () => ({ graveyard }) }, settings: { get: (k) => (k === 'callsign' ? 'Vik' : settingsValues[k]) }, portal };
    const shell = { toast: (text) => toasts.push(text), sound() {}, openPanel: (p) => opened.push(p), getPanel: () => null };
    const screen = mod.lobby.createLobbyScreen(ctx, shell);
    return { screen, events, game, sent, opened, settingsValues };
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
    assert.ok(!textOf(one(col, 'sh-lobby__extra')).includes('joining'), 'no bots-joining suffix while the grid is ready');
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

  // Critic 3.5: while the server's nav grid warms up and the bots hold at spawn, the room's bots line
  // says so; the roomState flip to ready takes it away.
  await withScreen(lobbyFixture({ ending: true, botsJoining: true }), ({ screen, game, events }) => {
    const extra = one(screen.el, 'sh-lobby__extra');
    assert.equal(textOf(extra), '1 bot · Regular · Private · Bots joining…', 'the warm-up is said on the bots line');
    game.room.botsJoining = false;
    events.emit(EV.ROOM_STATE, { room: game.room, you: 1 });
    assert.equal(textOf(extra), '1 bot · Regular · Private', 'ready: the line is gone');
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
    const game = createShellGame({ room: room(), isHost: () => true, maps: MAPS, nameOf: () => 'Vik' });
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
    assert.ok(dom.doc.activeElement.classList.contains('sh-lobby__voicelinkfield'), 'Up from START: the host\'s voice link field (it stands between the voice row and the menu)');
    dom.press('ArrowUp');
    assert.ok(dom.doc.activeElement.classList.contains('sh-lobby__micbtn'), 'Up again: the voice row\'s Mic button (the row stands between the room line and the menu)');
    dom.press('ArrowDown');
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

test('lobby: the mic button says what the mic is doing, from the same voice state the HUD reads (off, on, PTT, refused, too many)', opts, async () => {
  const settingsValues = { voice: false, voiceOpenMic: false };
  await withScreen(lobbyFixture({ settingsValues }), ({ screen, events }) => {
    const mic = one(screen.el, 'sh-lobby__micbtn');
    const label = () => textOf(mic);
    assert.equal(label(), 'Mic: OFF', 'the setting is off');
    // The player turns Team voice on (the browser has not answered the permission yet).
    settingsValues.voice = true;
    events.emit(EV.SETTINGS_CHANGED, { key: 'voice', value: true });
    assert.equal(label(), 'Mic: ON', 'on, with nothing reported yet');
    events.emit(EV.VOICE_STATE, { enabled: true, micLive: true, tooMany: false, speaking: [], names: {} });
    assert.equal(label(), 'Mic: ON', 'the mic is open');
    events.emit(EV.VOICE_STATE, { enabled: true, micLive: false, tooMany: false, speaking: [], names: {} });
    assert.equal(label(), 'Mic: PTT', 'push to talk, not held');
    // Refused: the setting still asks for the mic, so the button must not read OFF (it did, until 2026-12-18).
    events.emit(EV.VOICE_STATE, { enabled: false, micLive: false, tooMany: false, speaking: [], names: {}, error: 'Microphone access was refused.' });
    assert.equal(label(), 'Mic: Unavailable');
    assert.match(mic.title || '', /refused/, 'the reason is on the button');
    settingsValues.voiceOpenMic = true;
    events.emit(EV.SETTINGS_CHANGED, { key: 'voiceOpenMic', value: true });
    assert.equal(label(), 'Mic: Unavailable', 'a later settings change does not put the old lie back');
    // Past the cap the mesh is refused: the HUD says so, and so does this button (it said Mic: ON).
    events.emit(EV.VOICE_STATE, { enabled: true, micLive: true, tooMany: true, speaking: [], names: {} });
    assert.equal(label(), 'Too many speakers');
    assert.ok(mic.classList.contains('is-on'), 'voice is on, it just cannot mesh');
    settingsValues.voice = false;
    events.emit(EV.SETTINGS_CHANGED, { key: 'voice', value: false });
    assert.equal(label(), 'Mic: OFF');
    assert.equal(mic.classList.contains('is-on'), false);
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

test('lobby setup: a Graveyard room offers only rows it can edit, and says No bots; switching back brings the competitive rows', opts, async () => {
  await withScreen(lobbyFixture({ graveyard: true }), ({ screen, game, events, dom }) => {
    const row = (key) => all(screen.el, 'sh-set').find((r) => r.dataset.key === key);
    const shownRows = () => all(screen.el, 'sh-set').filter((r) => !r.classList.contains('is-hidden')).map((r) => r.dataset.key);
    game.room.settings = { mapId: 'graveyard', mode: 'zombies', scoreLimit: 0, timeLimit: 0, botCount: 0, botDifficulty: 'regular', isPublic: false };
    game.room.players = game.room.players.filter((p) => !p.isBot);
    events.emit(EV.ROOM_STATE, {});
    for (const key of ['mapId', 'scoreLimit', 'timeLimit', 'botCount', 'botDifficulty', 'isPublic']) {
      assert.ok(row(key).classList.contains('is-hidden'), `no ${key} picker in Graveyard: the server fixes or ignores it`);
    }
    assert.deepEqual(shownRows(), [], 'Graveyard setup offers no editable row: the mode strip switches out');
    assert.equal(textOf(one(screen.el, 'sh-lobby__extra')), 'No bots · Private');
    lobbyItem(screen, 'Match setup').focus();
    dom.press('Enter');
    assert.equal(textOf(dom.doc.activeElement), 'Done', 'the only visible control takes the focus, never a hidden row');
    dom.press('Escape');
    game.room.settings = room('tdm').settings;
    events.emit(EV.ROOM_STATE, {});
    assert.deepEqual(shownRows(), ['mapId', 'scoreLimit', 'timeLimit', 'botCount', 'botDifficulty', 'isPublic'], 'a competitive room offers its rows again');
    assert.ok(!row('botCount').classList.contains('is-hidden'), 'a competitive room offers Bots again');
    assert.ok(!row('botDifficulty').classList.contains('is-hidden'), 'and Bot skill');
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

test('home v4: on a phone, upright or on its side, the mode tag is a thumb\'s target (44 px, whatever the shell\'s scale)', opts, async () => {
  await withScreen(homeV4(), ({ screen }) => {
    const tag = one(screen.el, 'sh-home__mode');
    assert.ok(tag, 'PLAY\'s corner carries its mode tag');
    const blocks = [
      '@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse) {',
      '@media (max-width: 700px) and (orientation: portrait) {',
    ];
    for (const head of blocks) {
      // Each @media block sliced after the base sheet and judged on the built tag (block()
      // asserts the condition header itself, the kept pin): 44 px beats the base height.
      assert.equal(cssOn(mediaRules(menuText, head), tag, 'height'), '44px', `${head} sizes the mode tag`);
    }
  });
});

// ------------------------------------------- lobby hints band (short/wide) ---
// Where the foot shows (wider than 1000 px, at least 541 px tall, no touch driving) the column must
// clear the key hints at 1024 x 600, 1280 x 600 and 1366 x 768, and never clip its first line at the
// band's 541 px edge. The geometry is read from the sheets (media queries included) at those sizes.
// Kept as pins: that viewport geometry over @media conditions is what no stood element and no
// cascade read (the seam leaves @media out) can judge.
function mediaHoldsAt(query, w, h) {
  return query.split(',').some((part) => {
    const feats = [...part.matchAll(/\(([a-z-]+):\s*([a-z0-9.]+)\)/g)];
    if (feats.length === 0) return true;
    return feats.every(([, name, raw]) => {
      const v = parseFloat(raw);
      if (name === 'min-width') return w >= v;
      if (name === 'max-width') return w <= v;
      if (name === 'min-height') return h >= v;
      if (name === 'max-height') return h <= v;
      return false;
    });
  });
}
/** Rules of a sheet as {selectors, decls, media} in source order (one level of @media). */
function sheetRules(text) {
  const out = [];
  const closeOf = (from) => {
    let depth = 0;
    for (let j = from; j < text.length; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}' && --depth === 0) return j;
    }
    return text.length;
  };
  const add = (body, media) => {
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decls = [];
      for (const d of m[2].split(';')) {
        const at = d.indexOf(':');
        if (at > 0) decls.push([d.slice(0, at).trim(), d.slice(at + 1).trim()]);
      }
      out.push({ selectors: m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')), decls, media });
    }
  };
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    if (head.startsWith('@media')) {
      const end = closeOf(open);
      add(text.slice(open + 1, end), head.slice(6).trim());
      i = end + 1;
    } else if (head.startsWith('@')) {
      i = closeOf(open) + 1;
    } else {
      const close = text.indexOf('}', open);
      add(text.slice(i, close + 1), '');
      i = close + 1;
    }
  }
  return out;
}
function selectorHits(sel, target, touch) {
  if (target === 'col') return sel === '.sh-lobby__col' || (!touch && sel === ":root:not([data-input='touch']) .sh-lobby__col");
  if (target === 'foot') return sel === '.sh-lobby__foot' || (touch && sel === ":root[data-input='touch'] .sh-lobby__foot");
  return sel === '.sh-hint';
}
function effectiveDecls(sheet, target, w, h, touch = false) {
  const out = [];
  for (const r of sheet) {
    if (r.media && !mediaHoldsAt(r.media, w, h)) continue;
    if (r.selectors.some((s) => selectorHits(s, target, touch))) out.push(...r.decls);
  }
  return out;
}
function splitTopLevel(value) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ' ' && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function lengthPx(raw, env) {
  const expr = raw
    .replace(/var\(--u\)/g, String(env.u))
    .replace(/var\(--bl-size-label\)/g, String(env.label))
    .replace(/var\(--bl-leading-line\)/g, String(env.leading))
    .replace(/calc\(/g, '(');
  const v = Function(`"use strict"; return (${expr});`)();
  assert.ok(Number.isFinite(v), `${raw} is a length`);
  return v;
}
function resolvedRule(sheet, target, w, h, touch, env) {
  const st = { display: target === 'col' ? 'flex' : 'block' };
  for (const [prop, raw] of effectiveDecls(sheet, target, w, h, touch)) {
    if (prop === 'padding') {
      const p = splitTopLevel(raw).map((v) => lengthPx(v, env));
      const [t, r, b] = p.length === 1 ? [p[0], p[0], p[0]] : p.length === 2 ? [p[0], p[1], p[0]] : [p[0], p[1], p[2]];
      st.paddingTop = t;
      st.paddingBottom = b;
    } else if (prop === 'padding-bottom') st.paddingBottom = lengthPx(raw, env);
    else if (prop === 'bottom') st.bottom = lengthPx(raw, env);
    else if (['display', 'justify-content', 'overflow-y'].includes(prop)) st[prop] = raw;
  }
  return st;
}
function lobbyHintsLayout(w, h, contentH, touch = false) {
  const lobby = sheetRules(css('client/src/ui/shell/lobby.css'));
  const shell = sheetRules(css('client/src/ui/shell/shell.css'));
  const tokenRoot = sheetRules(css('shared/ui/tokens.css')).find((r) => r.selectors.includes(':root'));
  const token = (name) => tokenRoot.decls.find(([k]) => k === name)?.[1];
  const labelBase = Number(/^([\d.]+)px$/.exec(token('--bl-size-label'))[1]);
  const leading = Number(token('--bl-leading-line'));
  const k = uiScale(w, h);
  const env = { u: k, label: labelBase * k, leading };
  // The hint's own line box is the foot's height: the hint uses the label role and its leading.
  const hintDecls = effectiveDecls(shell, 'hint', w, h, touch);
  const hintProp = (p) => hintDecls.filter(([k]) => k === p).at(-1)?.[1];
  assert.equal(hintProp('font-size'), 'var(--bl-size-label)');
  assert.equal(hintProp('line-height'), 'var(--bl-leading-line)');
  const col = resolvedRule(lobby, 'col', w, h, touch, env);
  const foot = resolvedRule(lobby, 'foot', w, h, touch, env);
  const footHeight = env.label * leading;
  const footTop = h - foot.bottom - footHeight;
  const colBottom = col.bottom || 0;
  const boxBottom = h - colBottom;
  const inner = boxBottom - col.paddingTop - col.paddingBottom;
  const justify = col['justify-content'] || 'center';
  const alignStart = justify === 'safe center' || justify === 'flex-start' || justify === 'start';
  let top;
  let bottom;
  let visibleBottom;
  if (contentH <= inner) {
    top = col.paddingTop + (inner - contentH) / 2;
    bottom = top + contentH;
    visibleBottom = bottom;
  } else if (col['overflow-y'] === 'auto') {
    top = alignStart ? col.paddingTop : col.paddingTop + (inner - contentH) / 2;
    bottom = top + contentH;
    // The scroll box ends at the column's bottom edge: overflowing content is clipped there.
    visibleBottom = Math.min(bottom, boxBottom);
  } else {
    top = col.paddingTop + (alignStart ? 0 : (inner - contentH) / 2);
    bottom = top + contentH;
    visibleBottom = bottom;
  }
  return { k, col, foot, footVisible: foot.display !== 'none', footBottom: foot.bottom, footHeight, footTop, top, bottom, visibleBottom };
}

test('lobby short/wide band: the column clears the key hints at 1024 x 600, 1280 x 600 and 1366 x 768, and does not clip its top at 541 px', () => {
  // Worst content heights from the measured band: the column is taller than a 600 px short window
  // (608), and at 1366 x 768 a long brief (677 to 697) reaches the hints (the 697 one overlapped by 9).
  // The column's bottom edge now reserves the band itself, so an overflowing column scrolls inside its
  // own box instead of painting over the foot (the 697 case overflows the 683.6 px inner height).
  const cases = [
    [1024, 600, 608],
    [1280, 600, 608],
    [1280, 541, 608],
    [1366, 768, 677],
    [1366, 768, 697],
  ];
  for (const [w, h, C] of cases) {
    const g = lobbyHintsLayout(w, h, C);
    assert.equal(g.footVisible, true, `${w} x ${h}: the hints show`);
    const reserve = g.col.bottom;
    assert.ok(Math.abs(reserve - (g.footBottom + g.footHeight + 16 * g.k)) < 1e-6, `${w} x ${h}: the column ends above the foot's band (${g.footBottom} + ${g.footHeight} + 16)`);
    assert.ok(g.top >= -1e-6, `${w} x ${h}: no top clip (top ${g.top.toFixed(1)})`);
    assert.ok(g.visibleBottom <= g.footTop + 1e-6, `${w} x ${h}: column visible bottom ${g.visibleBottom.toFixed(1)} clears foot top ${g.footTop.toFixed(1)}`);
  }
});

test('lobby short/wide band: compact, phone and touch windows keep the hints hidden and the band untouched', () => {
  const lobby = sheetRules(css('client/src/ui/shell/lobby.css'));
  const tokenRoot = sheetRules(css('shared/ui/tokens.css')).find((r) => r.selectors.includes(':root'));
  const token = (name) => tokenRoot.decls.find(([k]) => k === name)?.[1];
  const envAt = (w, h, touch) => {
    const k = uiScale(w, h);
    return { u: k, label: Number(/^([\d.]+)px$/.exec(token('--bl-size-label'))[1]) * k, leading: Number(token('--bl-leading-line')) };
  };
  for (const [w, h] of [[907, 510], [821, 462], [900, 650], [412, 915]]) {
    const foot = resolvedRule(lobby, 'foot', w, h, false, envAt(w, h));
    assert.equal(foot.display, 'none', `${w} x ${h}: no foot, so no band`);
  }
  const compactCol = resolvedRule(lobby, 'col', 907, 510, false, envAt(907, 510));
  assert.equal(compactCol['justify-content'], 'flex-start', 'compact window keeps its top-aligned scroll');
  assert.equal(compactCol.paddingBottom, 10, 'compact padding untouched');
  const touchFoot = resolvedRule(lobby, 'foot', 1280, 600, true, envAt(1280, 600));
  assert.equal(touchFoot.display, 'none', 'touch hides the foot');
  const touchCol = resolvedRule(lobby, 'col', 1280, 600, true, envAt(1280, 600));
  assert.equal(touchCol['justify-content'], 'center', 'touch is not in the hints band');
  assert.equal(touchCol.paddingBottom, 40, 'touch keeps the short tier padding');
});
