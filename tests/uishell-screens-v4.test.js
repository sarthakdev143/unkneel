// Screens v4 "clean" (CONTRACT 7.1, 9.12, 9.13): the pieces Home's tiles open (the Challenges and
// Private room dialogs), the identity slots (one logo mark, one wordmark, one icon set, one motif
// variable) and the pure helpers behind them. Home itself is pinned in uishell-home-lobby-v3, the
// Debrief in uishell-postmatch-v3, boot in boot-splash and core-app.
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
  // Home's chip shows it (uishell-home-lobby-v3) and the Private room saves it (the test above).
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
  assert.match(read('client/src/ui/shell/brand.css'), /--sh-motif:/);
});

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
