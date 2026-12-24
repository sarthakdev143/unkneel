// Screens v4 "clean" (CONTRACT 7.1, 9.12, 9.13): the pieces Home's tiles open (the Challenges and
// Private room dialogs), the identity slots (one logo mark, one wordmark, one icon set, one motif
// variable) and the pure helpers behind them. Home itself is pinned in uishell-home-lobby, the
// Debrief in uishell-postmatch-debrief, boot in boot-splash and core-app.
import { canStubCss } from './support/cssStub.js';
import { createSessionKind, TRAINING_FAILED } from '../client/src/core/sessionKind.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { homeStatus, dailyLeft, challengeGroups, HOME_STATUS_GRACE_MS, TRAINING_OPEN_MS } from '../client/src/ui/shell/model.js';
import { brandMarkup, inlineBrand, BRAND_SLOTS } from '../tools/brandSlots.mjs';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const DAY = 24 * 3600e3;
const NOW = Date.UTC(2026, 10, 21, 12, 0);
const PROFILE = {
  kind: 'guest',
  name: 'Vik',
  level: 3,
  xp: 900,
  challenges: [
    { id: 'd1', period: 'daily', label: 'Get 25 kills', progress: 17, target: 25, xp: 600, done: false, endsAt: NOW + DAY / 2 },
    { id: 'd2', period: 'daily', label: 'Win 2 matches', progress: 2, target: 2, xp: 800, done: true, endsAt: NOW + DAY / 2 },
    { id: 'd3', period: 'daily', label: 'Get 8 headshots', progress: 0, target: 8, xp: 700, done: false, endsAt: NOW + DAY / 2 },
    { id: 'w1', period: 'weekly', label: 'Get 150 kills', progress: 3, target: 150, xp: 3000, done: false, endsAt: NOW + 3 * DAY + 4 * 3600e3 },
  ],
};

// ------------------------------------------------------------- helpers ---
test('homeStatus: words only when something is wrong; a connection gets a grace before it is a problem', () => {
  const v = (online, text, tone = 'warn') => ({ online, text, tone });
  assert.equal(homeStatus({ view: v(true, 'Online', 'good'), offline: false, sinceShow: 1e9 }), '');
  assert.equal(homeStatus({ view: v(false, 'Connecting'), offline: false, sinceShow: HOME_STATUS_GRACE_MS - 1 }), '', 'the first moment says nothing');
  assert.equal(homeStatus({ view: v(false, 'Connecting'), offline: false, sinceShow: HOME_STATUS_GRACE_MS }), 'Connecting to the server…');
  assert.equal(homeStatus({ view: v(false, 'Reconnecting'), offline: false, sinceShow: 0 }), 'Reconnecting…');
  assert.equal(homeStatus({ view: v(false, 'No connection', 'danger'), offline: false, sinceShow: 0 }), 'Server unreachable. Trying again…');
  assert.equal(homeStatus({ view: v(false, 'Network unavailable', 'danger'), offline: false, sinceShow: 0 }), 'Network unavailable. Reload the page to try again.');
  // firstrun-1: an offline page is Training's (Home's tile reloads into it): its Home shows for a moment while the
  // range opens, and said "Offline. Rooms need a server." to a player who had just pressed Training.
  assert.equal(homeStatus({ view: v(false, 'Offline mode', 'idle'), offline: true, sinceShow: 0 }), 'Opening Training…');
  // Review: only while it is opening. Home still up TRAINING_OPEN_MS later means it did not: say so, never a stuck line.
  assert.equal(homeStatus({ view: v(false, 'Offline mode', 'idle'), offline: true, sinceShow: TRAINING_OPEN_MS - 1 }), 'Opening Training…');
  assert.equal(homeStatus({ view: v(false, 'Offline mode', 'idle'), offline: true, sinceShow: TRAINING_OPEN_MS }), TRAINING_FAILED);
  assert.equal(TRAINING_FAILED, 'Training did not open. Try again.', 'one line for it, Home\'s and the toast\'s');
  assert.ok(TRAINING_OPEN_MS >= 10000 && TRAINING_OPEN_MS <= 20000);
});

test('dailyLeft and challengeGroups: today\'s unfinished count; today\'s three and this week\'s, each with when it resets', () => {
  assert.equal(dailyLeft(PROFILE), 2);
  assert.equal(dailyLeft(null), 0);
  const groups = challengeGroups(PROFILE, NOW);
  assert.deepEqual(groups.map((g) => [g.period, g.title, g.resets, g.rows.length]), [
    ['daily', 'Today', 'Resets in 12h 0m', 3],
    ['weekly', 'This week', 'Ends in 3d 4h', 1],
  ]);
  assert.deepEqual(challengeGroups(null, NOW), []);
  // A group whose period has ended is gone (the server pushes the new one at 00:00 UTC): never "Resets in now".
  assert.deepEqual(challengeGroups(PROFILE, NOW + DAY / 2).map((g) => g.period), ['weekly']);
  assert.deepEqual(challengeGroups({ ...PROFILE, challenges: PROFILE.challenges.slice(0, 1) }, NOW).map((g) => g.period), ['daily'], 'no weeklies: one group');
});

// ----------------------------------------------------------- the dialogs ---
async function withPanel(factory, { profile = PROFILE, status = 'open', offline = false } = {}, fn) {
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  const toasts = [];
  const store = { callsign: 'Vik' };
  for (const ev of [EV.UI_CREATE_ROOM, EV.UI_JOIN_ROOM, EV.UI_SET_SETTING]) events.on(ev, (p) => sent.push([ev, p]));
  const net = { status };
  const ctx = { events, settings: { get: (k) => store[k] }, params: { offline }, session: createSessionKind({ offline }), net: { getStatus: () => net.status }, game: { getProfile: () => profile } };
  let closed = 0;
  const panel = factory(ctx, { closePanel: () => closed++, toast: (t, k) => toasts.push([t, k]), sound() {} });
  dom.doc.body.append(panel.el);
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    panel.focusTarget().focus();
    await fn({ dom, panel, q, sent, toasts, net, store, events, closed: () => closed });
  } finally {
    panel.dispose();
    dom.restore();
  }
}

test('Challenges dialog: today\'s three and this week\'s, each a row with its progress and XP; a done one is checked; empty without a profile', opts, async () => {
  const { createChallengesPanel } = await import('../client/src/ui/shell/panelChallenges.js');
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await withPanel(createChallengesPanel, {}, ({ q, panel }) => {
      const groups = panel.el.querySelectorAll('.sh-chl__group');
      assert.equal(groups.length, 2);
      assert.equal(textOf(groups[0].querySelector('.sh-chl__head')), 'TodayResets in 12h 0m');
      // The challenges (the daily set row under them: its own test).
      const rows = groups[0].querySelectorAll('.sh-chl__row:not(.sh-chl__set)');
      assert.deepEqual(rows.map((r) => textOf(r.querySelector('.sh-chl__name'))), ['Get 25 kills', 'Win 2 matches', 'Get 8 headshots']);
      assert.equal(textOf(rows[0].querySelector('.sh-chl__count')), '17 / 25');
      assert.equal(textOf(rows[0].querySelector('.sh-chl__xp')), '+600 XP');
      assert.equal(rows[0].querySelector('.sh-chl__fill').style.transform, 'scaleX(0.680)');
      assert.ok(rows[1].classList.contains('is-done'));
      assert.equal(textOf(rows[1].querySelector('.sh-chl__count')), 'Done');
      // Polish 1: progress, never a checkbox. An open challenge has no box to tick; a check mark only
      // when it is done, beside "Done".
      for (const r of rows) assert.equal(r.querySelector('.sh-chl__mark'), null, 'no checkbox');
      assert.equal(rows[0].querySelector('svg'), null, 'an open challenge: its count and its bar, no mark');
      assert.ok(rows[1].querySelector('.sh-chl__count svg'), 'done: a check mark beside "Done"');
      assert.equal(rows[1].querySelector('.sh-chl__fill').style.transform, 'scaleX(1.000)', 'and a full bar');
      assert.equal(textOf(groups[1].querySelector('.sh-chl__head')), 'This weekEnds in 3d 4h');
      assert.ok(q('.sh-chl__empty').classList.contains('is-hidden'));
    });
    await withPanel(createChallengesPanel, { profile: null }, ({ q }) => {
      assert.equal(q('.sh-chl__empty').classList.contains('is-hidden'), false, 'no profile yet: one line says why');
    });
  } finally {
    Date.now = realNow;
  }
});

test('Private room dialog: CREATE ROOM (its one filled button) and a code with JOIN; both wait for the server; a bad code and a refusal say why', opts, async () => {
  const { createRoomPanel } = await import('../client/src/ui/shell/panelRoom.js');
  await withPanel(createRoomPanel, {}, ({ q, panel, sent, toasts, dom }) => {
    assert.equal(panel.el.querySelectorAll('.sh-fill').length, 1, 'one filled button');
    assert.ok(dom.doc.activeElement === q('.sh-room__create'), 'the dialog opens on CREATE ROOM');
    const join = q('.sh-room__join');
    const code = q('.sh-room__code');
    assert.equal(join.disabled, true, 'JOIN waits for a whole code');
    code.value = 'k7m2p';
    code.fire('input');
    panel.update();
    assert.equal(code.value, 'K7M2P', 'the code is cleaned as it is typed');
    assert.equal(join.disabled, false);
    join.click();
    assert.deepEqual(sent.at(-1), [EV.UI_JOIN_ROOM, { code: 'K7M2P', name: 'Vik' }]);
  });
  await withPanel(createRoomPanel, {}, ({ q, sent }) => {
    q('.sh-room__create').click();
    assert.deepEqual(sent.at(-1), [EV.UI_CREATE_ROOM, { name: 'Vik', settings: { mode: 'tdm' } }], 'a new private room plays the mode this browser chose, Classic to begin with (its host can pick another)');
    assert.equal(q('.sh-room__create').disabled, true, 'one request at a time');
  });
  await withPanel(createRoomPanel, { status: 'connecting' }, ({ q, net, panel }) => {
    assert.equal(q('.sh-room__create').disabled, true, 'no server: nothing to create');
    assert.equal(textOf(q('.sh-room__note')), 'Waiting for the server.');
    net.status = 'open';
    panel.update();
    assert.equal(q('.sh-room__create').disabled, false);
    assert.equal(textOf(q('.sh-room__note')), '');
  });
});

test('Private room dialog: a short code says the rule; a refusal is marked and toasted; a nameless player gets a callsign that is saved', opts, async () => {
  const { createRoomPanel } = await import('../client/src/ui/shell/panelRoom.js');
  const { visitCallsign } = await import('../client/src/ui/shell/callsign.js');
  await withPanel(createRoomPanel, {}, ({ q, panel, toasts, dom, events, sent }) => {
    const code = q('.sh-room__code');
    code.value = 'k7m';
    code.fire('input');
    code.focus();
    dom.press('Enter');
    assert.equal(textOf(q('.sh-room__note')), 'Room codes are 5 characters.');
    assert.ok(code.classList.contains('is-invalid'));
    assert.equal(sent.length, 0, 'nothing sent');
    code.value = 'K7M2P';
    code.fire('input');
    panel.update();
    q('.sh-room__join').click();
    events.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
    assert.equal(textOf(q('.sh-room__note')), 'No room with that code.');
    assert.ok(code.classList.contains('is-invalid'));
    assert.deepEqual(toasts, [['No room with that code.', 'error']]);
    panel.update();
    assert.equal(q('.sh-room__join').disabled, false, 'JOIN can be pressed again');
  });
  await withPanel(createRoomPanel, { profile: null }, ({ q, sent, store }) => {
    store.callsign = '';
    q('.sh-room__create').click();
    const [set, create] = sent;
    assert.equal(set[0], EV.UI_SET_SETTING);
    assert.match(set[1].value, /^Operator-\d{4}$/);
    assert.deepEqual(create, [EV.UI_CREATE_ROOM, { name: set[1].value, settings: { mode: 'tdm' } }]);
    assert.equal(set[1].value, visitCallsign(), 'the name Home\'s chip shows, never a second one');
  });
});

test('a nameless player has one generated callsign a visit: Home\'s chip, the Private room and Profile all use it', opts, async () => {
  const { visitCallsign } = await import('../client/src/ui/shell/callsign.js');
  const { createProfilePanel } = await import('../client/src/ui/shell/panelProfile.js');
  const name = visitCallsign();
  assert.match(name, /^Operator-\d{4}$/);
  assert.equal(visitCallsign(), name, 'the same name every time it is asked for');
  // Home's chip shows it (uishell-home-lobby) and the Private room saves it (the test above).
  await withPanel(createProfilePanel, { profile: null }, ({ panel, store }) => {
    store.callsign = '';
    panel.show();
    assert.equal(textOf(panel.el.querySelector('.sh-prof__callsign')), name, 'Profile names the player the same');
  });
});

test('Private room dialog keys: Up / Down walk CREATE ROOM, the field and JOIN, out of the field too', opts, async () => {
  const { createRoomPanel } = await import('../client/src/ui/shell/panelRoom.js');
  await withPanel(createRoomPanel, {}, ({ q, dom, panel }) => {
    const code = q('.sh-room__code');
    code.value = 'K7M2P';
    code.fire('input');
    panel.update();
    dom.press('ArrowDown');
    assert.ok(dom.doc.activeElement === code, 'into the field');
    dom.press('ArrowDown');
    assert.ok(dom.doc.activeElement === q('.sh-room__join'), 'out of it to JOIN');
    dom.press('ArrowUp');
    dom.press('ArrowUp');
    assert.ok(dom.doc.activeElement === q('.sh-room__create'));
  });
});

// ------------------------------------------------------- identity slots ---
test('identity slots: one logo mark and one wordmark; boot inlines the mark, Home draws both, the build copies the mark to favicon.svg', opts, async () => {
  assert.deepEqual(BRAND_SLOTS, ['logo-mark', 'wordmark']);
  for (const slot of BRAND_SLOTS) {
    assert.ok(existsSync(new URL(`../client/public/brand/${slot}.svg`, import.meta.url)), `${slot}.svg is in client/public/brand`);
    const svg = brandMarkup(slot);
    assert.match(svg, /^<svg [^>]*viewBox=/);
    assert.doesNotMatch(svg, /<text|font-family/, 'outlines, never type: no font is needed');
    assert.doesNotMatch(svg, /<!--/, 'no comments inlined');
  }
  const html = read('client/index.html');
  const out = inlineBrand(html);
  assert.notEqual(out, html, 'the boot splash names its slots');
  assert.ok(out.includes(brandMarkup('logo-mark')), 'and the plugin inlines the mark');
  assert.ok(out.includes(brandMarkup('wordmark')), 'and the wordmark');
  assert.doesNotMatch(out, /<!--brand:/);
  assert.equal(existsSync(new URL('../client/public/favicon.svg', import.meta.url)), false, 'the favicon is built from the mark, never a second file');
  // The build's own output: the plugin really filled both slots in the page a browser gets and emitted
  // the favicon from the mark. dist/ is gitignored, so a checkout without a build checks only the plugin
  // above (this build is current: dist/index.html is newer than index.html's last commit and the brand
  // files, and its inlined mark is the current logo-mark.svg).
  const distIndex = new URL('../dist/index.html', import.meta.url);
  if (existsSync(distIndex)) {
    const built = readFileSync(distIndex, 'utf8');
    assert.doesNotMatch(built, /<!--brand:/, 'no slot is left in the built page');
    assert.ok(built.includes(brandMarkup('logo-mark')), 'the built boot splash draws the mark inline');
    assert.ok(built.includes(brandMarkup('wordmark')), 'and the wordmark');
    assert.equal(readFileSync(new URL('../dist/favicon.svg', import.meta.url), 'utf8'), readFileSync(new URL('../client/public/brand/logo-mark.svg', import.meta.url), 'utf8'), 'the build writes the favicon from the mark');
  }
  // Home's logo: the two slots, as the images screenMenu's logo() builds (the one place Home makes it).
  const { logo } = await import('../client/src/ui/shell/screenMenu.js');
  const dom = installDom();
  try {
    const mark = logo();
    assert.equal(mark.getAttribute('aria-label'), 'UNKNEEL', 'one image for a screen reader');
    assert.deepEqual(mark.querySelectorAll('img').map((i) => i.getAttribute('src')), ['./brand/logo-mark.svg', './brand/wordmark.svg'], 'the mark and the wordmark');
    assert.deepEqual(mark.querySelectorAll('img').map((i) => i.className), ['sh-logo__mark', 'sh-logo__word'], 'themed, and never a second logo');
  } finally {
    dom.restore();
  }
  // One icon module, one weight: every glyph renders as one filled Phosphor path, and the shipped
  // licence is the record of which weight those paths are (bold). No stroke, no second weight module.
  const { PHOSPHOR, UI_ICONS, uiIcon } = await import('../client/src/ui/shell/phosphor.js');
  const iconDom = installDom();
  try {
    for (const name of ['loadout', 'challenges', 'room', 'training', 'settings', 'profile']) {
      const svg = uiIcon(name);
      assert.ok(svg.classList.contains('sh-ph') && svg.classList.contains('sh-ui-icon'), `the ${name} glyph`);
      assert.equal(svg.getAttribute('viewBox'), '0 0 256 256', 'Phosphor\'s grid');
      const path = svg.querySelector('path');
      assert.equal(path.getAttribute('d'), PHOSPHOR[UI_ICONS[name]], `${name}: the module's own path data`);
      assert.equal(path.getAttribute('fill'), 'currentColor', 'filled in the text colour');
      assert.equal(path.getAttribute('stroke'), null, 'no stroke weight');
    }
  } finally {
    iconDom.restore();
  }
  const licence = read('client/public/licenses/phosphor.txt');
  assert.match(licence, /bold weight/, 'one weight, bold');
  for (const f of ['client/src/ui/shell/iconSet.js', 'client/src/ui/shell/LICENSE-phosphor.txt']) assert.equal(existsSync(new URL(`../${f}`, import.meta.url)), false, `one module, one licence: ${f} is gone`);
  // The one --sh-motif variable (declared once, the notch polygon, its consumers) is pinned in
  // uishell-home-lobby's clean-language test — not repeated here.
});

// Kept as a pin: a sheet-wide absence (no other sheet styles .sh-tile). A cascaded read judges
// only elements stood in it, so it cannot say no other sheet reuses the name.
test('one tile: only brand.css styles the .sh-tile primitive (Home, the dialogs, the Debrief); no other sheet reuses the name', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../client/src/ui/shell/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.css') && f !== 'brand.css')) {
    const sheet = readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(sheet, /\.sh-tile(?![\w-])|\.sh-tile__/, `${file} styles .sh-tile (the brand primitive)`);
  }
});

// progression (2026-11-29): under today's three, the daily set: what all three pay, and done once they are.
test('Challenges dialog: the daily set row: "All three" and its +1,000 XP under today\'s; done when all three are', opts, async () => {
  const { createChallengesPanel } = await import('../client/src/ui/shell/panelChallenges.js');
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await withPanel(createChallengesPanel, {}, ({ panel }) => {
      const today = panel.el.querySelectorAll('.sh-chl__group')[0];
      const set = today.querySelector('.sh-chl__set');
      assert.ok(set, 'the set row in today\'s group');
      assert.equal(textOf(set.querySelector('.sh-chl__name')), 'All three');
      assert.equal(textOf(set.querySelector('.sh-chl__count')), '2 to go');
      assert.equal(textOf(set.querySelector('.sh-chl__xp')), '+1,000 XP');
      assert.equal(set.classList.contains('is-done'), false);
      assert.equal(panel.el.querySelectorAll('.sh-chl__group')[1].querySelector('.sh-chl__set'), null, 'never in the week\'s');
    });
    const all = { ...PROFILE, challenges: PROFILE.challenges.map((c) => (c.period === 'daily' ? { ...c, done: true, progress: c.target } : c)) };
    await withPanel(createChallengesPanel, { profile: all }, ({ panel }) => {
      const set = panel.el.querySelector('.sh-chl__set');
      assert.ok(set.classList.contains('is-done'));
      assert.equal(textOf(set.querySelector('.sh-chl__count')), 'Done');
    });
  } finally {
    Date.now = realNow;
  }
});

// -------------------------------------------------------- sign-in dialog ---
/**
 * The sign-in dialog on the house DOM. `config` and `status` are mutable: the panel re-reads them
 * through ctx.game on every paint (and on ACCOUNT_STATUS). Pass `game: null` for no game module at
 * all, or a whole `game` stub to omit one getter. `connect: false` leaves the panel out of the
 * document (the shell fading it out).
 */
async function withSignin(opts = {}, fn) {
  const { config = { google: 'g.preview', support: '' }, status = { status: 'guest', error: '' }, connect = true } = opts;
  const { createSigninPanel } = await import('../client/src/ui/shell/panelSignin.js');
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_SIGN_IN]) events.on(ev, (p) => sent.push([ev, p]));
  const state = { config, status };
  const ctx = {
    events,
    game: Object.hasOwn(opts, 'game') ? opts.game : { getAccountConfig: () => state.config, getAccountStatus: () => state.status },
  };
  const closed = [];
  const toasts = [];
  const shell = { closePanel: (byUser) => closed.push(byUser), toast: (text, kind) => toasts.push([text, kind]) };
  const panel = createSigninPanel(ctx, shell);
  if (connect) dom.doc.body.append(panel.el);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    panel.dispose();
  };
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    await fn({ dom, panel, q, dialog: q('.sh-dialog'), statusLine: q('.sh-signin__status'), events, sent, closed, toasts, state, dispose });
  } finally {
    dispose();
    dom.restore();
  }
}

test('Sign in dialog: what signing in gives, Google\'s own button where set up, and the credential goes out as UI_SIGN_IN', opts, async () => {
  await withSignin({}, async ({ panel, q, dialog, sent, closed, dom }) => {
    assert.equal(dialog.getAttribute('aria-label'), 'Sign in with Google');
    assert.equal(textOf(q('.sh-dialog__title')), 'Sign in with Google');
    assert.equal(textOf(q('.sh-kicker')), 'Account');
    assert.match(textOf(q('.sh-dialog__sub')), /^Optional, and free\. Playing as a guest keeps your progress on this browser\.$/);
    const benefits = q('.sh-signin__benefits').querySelectorAll('li');
    assert.deepEqual(benefits.map((li) => textOf(li)), [
      'Keep your level, XP and stats on any device',
      'Your camos, cards and titles on every device',
      'Daily and weekly challenges count',
    ]);
    for (const li of benefits) assert.ok(li.querySelector('.sh-signin__benefiticon svg.sh-icon path'), 'each benefit has its icon');
    const button = q('.sh-signin__google .sh-gbtn__fake');
    assert.ok(button, 'the preview client id draws the lookalike Google button');
    assert.match(textOf(button), /Sign in with Google$/);
    assert.equal(textOf(q('.sh-signin__status')), '', 'no status while nothing is happening');
    assert.equal(dialog.classList.contains('is-busy'), false);
    assert.equal(q('.sh-signin__status').classList.contains('is-error'), false);
    panel.hide();
    assert.ok(panel.el.isConnected, 'hide is a no-op: the shell owns the fade');
    // A second paint with the same config keeps the same button (never remounts it under the cursor).
    panel.update();
    assert.equal(q('.sh-signin__google .sh-gbtn__fake'), button, 'same button on update');
    // Google's callback: the credential leaves as UI_SIGN_IN.
    dom.tap(button);
    assert.deepEqual(sent, [[EV.UI_SIGN_IN, { credential: 'preview.credential' }]]);
    // The dialog's own close button closes through the shell as a user action.
    dom.tap(q('.sh-dialog__close'));
    assert.deepEqual(closed, [true]);
  });
});

test('Sign in dialog: ACCOUNT_STATUS paints signing-in and the refusal reason; an error waits while busy, and a missing game says it is waiting for the server', opts, async () => {
  await withSignin({}, async ({ panel, q, dialog, statusLine, events, state }) => {
    state.status = { status: 'signing-in', error: '' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'signing-in', error: '' });
    assert.ok(dialog.classList.contains('is-busy'));
    assert.equal(textOf(statusLine), 'Signing in…');
    assert.equal(statusLine.classList.contains('is-error'), false);
    // A held error is not shown over an in-flight attempt.
    state.status = { status: 'signing-in', error: 'The sign-in was refused.' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'signing-in', error: 'The sign-in was refused.' });
    assert.equal(textOf(statusLine), 'Signing in…');
    assert.equal(statusLine.classList.contains('is-error'), false, 'error waits for the attempt to end');
    // Refusal: the reason replaces "Signing in…" and is marked as an error.
    state.status = { status: 'guest', error: 'That sign-in expired. Try again.' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'guest', error: 'That sign-in expired. Try again.' });
    assert.equal(dialog.classList.contains('is-busy'), false);
    assert.equal(textOf(statusLine), 'That sign-in expired. Try again.');
    assert.ok(statusLine.classList.contains('is-error'));
    // Cleared on the next paint.
    state.status = { status: 'guest', error: '' };
    panel.update();
    assert.equal(textOf(statusLine), '');
    assert.equal(statusLine.classList.contains('is-error'), false);
    assert.equal(q('.sh-signin__google .sh-gbtn__fake') !== null, true);
  });
  // No game module at all (and no config): the button is off and the line says it is waiting.
  await withSignin({ game: null }, async ({ q, dialog, statusLine }) => {
    assert.equal(textOf(q('.sh-signin__google')), 'Sign-in is not set up on this server');
    assert.equal(textOf(statusLine), "Can't reach the server yet. Check your connection, then reopen this window.");
    assert.equal(dialog.classList.contains('is-busy'), false);
    assert.equal(statusLine.classList.contains('is-error'), false);
  });
  // The server's status getter is missing, or returns null: treated as offline, never a throw.
  await withSignin({ game: { getAccountConfig: () => ({ google: 'g.preview' }) } }, async ({ q, statusLine }) => {
    assert.ok(q('.sh-signin__google .sh-gbtn__fake'));
    assert.equal(textOf(statusLine), '');
  });
  await withSignin({ game: { getAccountConfig: () => ({ google: 'g.preview' }), getAccountStatus: () => null } }, async ({ q, statusLine }) => {
    assert.ok(q('.sh-signin__google .sh-gbtn__fake'));
    assert.equal(textOf(statusLine), '');
  });
  // No config getter: same as no config (waiting for the server), even when the status getter exists.
  await withSignin({ game: { getAccountStatus: () => ({ status: 'guest', error: '' }) } }, async ({ q, statusLine }) => {
    assert.equal(textOf(q('.sh-signin__google')), 'Sign-in is not set up on this server');
    assert.equal(textOf(statusLine), "Can't reach the server yet. Check your connection, then reopen this window.");
  });
});

test('Sign in dialog: the Google slot follows the server config: remounts on a different client id, says when sign-in is off, never twice for the same id', opts, async () => {
  await withSignin({ config: { google: 'one.preview', support: '' } }, async ({ q, events, state, statusLine }) => {
    const slot = q('.sh-signin__google');
    const first = slot.querySelector('.sh-gbtn__fake');
    assert.ok(first);
    // Repainting with the same id keeps the same button (no remount).
    events.emit(EV.ACCOUNT_STATUS, { status: 'guest', error: '' });
    assert.equal(slot.querySelector('.sh-gbtn__fake'), first);
    // A different client id remounts it once (old button gone).
    state.config = { google: 'two.preview', support: '' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'guest', error: '' });
    const second = slot.querySelector('.sh-gbtn__fake');
    assert.ok(second && second !== first, 'new button for a new client id');
    assert.equal(slot.querySelectorAll('.sh-gbtn__fake').length, 1, 'the old one is unmounted');
    assert.equal(slot.querySelector('.sh-gbtn__note'), null);
    // Sign-in off (empty google): the note says so, no button.
    state.config = { google: '', support: '' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'guest', error: '' });
    assert.equal(slot.querySelector('.sh-gbtn__fake'), null);
    const note = slot.querySelector('.sh-gbtn__note');
    assert.equal(textOf(note), 'Sign-in is not set up on this server');
    assert.equal(note.classList.contains('is-error'), false);
    assert.equal(textOf(statusLine), '', 'the server answered; there is nothing to wait for');
    // Still no config (same empty client id): the note is not remounted and the line waits.
    state.config = null;
    events.emit(EV.ACCOUNT_STATUS, { status: 'offline', error: '' });
    assert.equal(slot.querySelector('.sh-gbtn__note'), note, 'same empty client id: no remount');
    assert.equal(textOf(statusLine), "Can't reach the server yet. Check your connection, then reopen this window.");
    // Back on with another id: the button returns in place of the note.
    state.config = { google: 'three.preview', support: '' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'guest', error: '' });
    assert.equal(slot.querySelector('.sh-gbtn__note'), null);
    assert.ok(slot.querySelector('.sh-gbtn__fake'));
    assert.equal(textOf(statusLine), '');
  });
});

test('Sign in dialog: only an account PROFILE on a mounted panel closes it and toasts; guests, no profile and a detached panel do nothing', opts, async () => {
  await withSignin({}, async ({ events, closed, toasts }) => {
    events.emit(EV.PROFILE, { profile: null });
    events.emit(EV.PROFILE, { profile: { kind: 'guest', name: 'Vik' } });
    assert.deepEqual(closed, []);
    assert.deepEqual(toasts, []);
    events.emit(EV.PROFILE, { profile: { kind: 'account', name: 'Ann' } });
    assert.deepEqual(closed, [false], 'the shell closes the panel without taking it as the user\'s close');
    assert.deepEqual(toasts, [['Signed in as Ann. Your progress is saved.', 'info']]);
  });
  // An account PROFILE for a panel already out of the document (the shell faded it) stays quiet.
  await withSignin({ connect: false }, async ({ panel, events, closed, toasts }) => {
    assert.equal(panel.el.isConnected, false);
    events.emit(EV.PROFILE, { profile: { kind: 'account', name: 'Ann' } });
    assert.deepEqual(closed, []);
    assert.deepEqual(toasts, []);
  });
});

test('Sign in dialog: dispose unsubscribes ACCOUNT_STATUS and PROFILE and unmounts the Google button', opts, async () => {
  await withSignin({}, async ({ q, events, state, sent, closed, toasts, dispose }) => {
    assert.ok(q('.sh-signin__google .sh-gbtn__fake'));
    dispose();
    assert.equal(q('.sh-signin__google .sh-gbtn__fake'), null, 'button unmounted');
    assert.equal(q('.sh-signin__google').children.length, 0);
    state.status = { status: 'signing-in', error: 'Late refusal.' };
    events.emit(EV.ACCOUNT_STATUS, { status: 'signing-in', error: 'Late refusal.' });
    assert.equal(textOf(q('.sh-signin__status')), '', 'no repaint after dispose');
    events.emit(EV.PROFILE, { profile: { kind: 'account', name: 'Ann' } });
    assert.deepEqual(closed, [], 'no close after dispose');
    assert.deepEqual(toasts, [], 'no toast after dispose');
    assert.deepEqual(sent, [], 'UI_SIGN_IN was never emitted');
  });
});
