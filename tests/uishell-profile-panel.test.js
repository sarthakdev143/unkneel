// Profile v3 "gentle" (owner-approved 2026-11-20; CONTRACT 9.12): the callsign is the title and Career
// shows first; Unlocks (one kind at a time, and the level road) and Invite open in the same place; the
// support link is one quiet line in the foot. The panel runs on the small DOM of tests/support/v3dom.js
// with keys.js listening as the shell does; a pad's d-pad and B are untrusted keydowns on the focused
// element and pad A an untrusted click (core/input.js). The browser run is tools/nav-check-screens-v3.mjs.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf, focusName } from './support/v3dom.js';
import { uiScale } from '../client/src/ui/shell/model.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      profile: await import('../client/src/ui/shell/panelProfile.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      shell: await import('../client/src/ui/shell/index.js'),
      fixtures: await import('../client/dev/shellFixtures.js'),
    }
  : null;
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// Tier 5.5: gentle.css carries plain gentle, then the profile tail, then the shared column
// at EOF. profileSlice ends at the column banner so column rules can never leak into the
// profile censuses (and vice versa); columnSlice is the merged column.css verbatim.
const COLUMN_BANNER = '/* The shared column (merged from column.css, Tier 5.5):';
// The delimiters must be found in the RAW sheet: css() strips comments, banner included.
const rawGentle = () => readFileSync(new URL('../client/src/ui/shell/gentle.css', import.meta.url), 'utf8');
const profileSlice = () => {
  const raw = rawGentle();
  const s = css('client/src/ui/shell/gentle.css');
  const a = s.indexOf('.sh-modal.sh-prof');
  const b = raw.slice(0, raw.indexOf(COLUMN_BANNER)).replace(/\/\*[\s\S]*?\*\//g, '').length;
  return b > a ? s.slice(a, b) : s.slice(a);
};
const columnSlice = () => {
  const raw = rawGentle();
  const s = css('client/src/ui/shell/gentle.css');
  return s.slice(raw.slice(0, raw.indexOf(COLUMN_BANNER)).replace(/\/\*[\s\S]*?\*\//g, '').length);
};

/** The panel open on a fixture profile (Vik, level 37, Sentinel, a 6-day streak, Cobalt and Aurora). */
async function withProfile({ profile = { level: 37, frac: 0.35, equipped: { camo: 'cobalt', card: 'card_aurora', title: 't_warden' }, streakDays: 6, weekly: [96, 6] }, config = { google: 'g', support: 'https://buymeacoffee.com/x' }, portal = null, name = 'Vik' } = {}, fn) {
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_EQUIP, EV.UI_SIGN_OUT, EV.UI_SET_SETTING]) events.on(ev, (p) => sent.push([ev, p]));
  let prof = profile === null ? null : mod.fixtures.makeProfile(profile);
  // Mirrors account.js's setProfile: replace the mirror, then the PROFILE notify a push would make.
  const ctx = { events, portal, settings: { get: () => name }, game: { getProfile: () => prof, setProfile: (p) => { prof = p; events.emit(EV.PROFILE, { profile: p }); }, getAccountConfig: () => config } };
  const opened = [];
  const toasts = [];
  let closed = 0;
  const panel = mod.profile.createProfilePanel(ctx, { closePanel: () => closed++, openPanel: (p) => opened.push(p), toast: (text, kind, ms) => toasts.push([text, kind, ms]) });
  dom.doc.body.append(panel.el);
  // Esc goes the shell's own way (index.js escapePanel): the panel first, else the shell closes it,
  // which hides it and takes the focus out of it (inert, then gone), as a browser blurs the field.
  const closeByShell = () => {
    closed++;
    panel.hide();
    const at = dom.doc.activeElement;
    if (at && panel.el.contains(at)) at.blur();
  };
  const keys = mod.keys.createKeys({ roots: [panel.el], scope: () => panel.el, onEscape: (e) => mod.shell.escapePanel(panel, e, closeByShell), onMove() {} });
  keys.setActive(true);
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    panel.focusTarget().focus();
    await fn({ dom, panel, sent, q, opened, toasts, closed: () => closed, profile: prof, liveProfile: () => prof, events });
  } finally {
    keys.dispose();
    panel.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const page = (q, id) => q(`.sh-prof__page[data-page="${id}"]`);

test('profile card (firstrun-2): the profile glyph on the card for every callsign, never a letter (as Home and the lobby)', opts, async () => {
  for (const name of ['Operator-9755', 'Vik', 'Sam']) {
    await withProfile({ name }, async ({ q }) => {
      assert.equal(textOf(q('.sh-prof__callsign')), name);
      assert.equal(textOf(q('.sh-prof__card')), '', name + ': no letter');
      assert.ok(q('.sh-prof__card .sh-avatar__mark'), name + ': the glyph on the card');
    });
  }
});

test('profile v3: the callsign is the title, who you are on one hairline, Career first (six figures, this week)', opts, async () => {
  await withProfile({}, async ({ dom, q }) => {
    assert.equal(textOf(q('.sh-prof__callsign')), 'Vik');
    assert.equal(textOf(q('.sh-prof__card')), '', 'the glyph, never a letter (firstrun-2)');
    assert.ok(q('.sh-prof__card').classList.contains('sh-card--card_aurora'), 'the equipped card');
    assert.equal(textOf(q('.sh-prof__who')), 'Level 37 · Sentinel · Day 6 streak (log in daily; two missed days reset it)');
    // The streak's bonus, said in words (a finger and a pad have no tooltip), and in the tooltip as on Home.
    assert.match(textOf(q('.sh-prof__xp')), /^[\d,]+ \/ [\d,]+ XP · \+500 XP streak bonus today$/);
    assert.equal(q('.sh-prof__who').title, 'Day 6 streak: log in daily to keep it (one missed day keeps it, two in a row reset it to day 1) · +500 XP on your first match today');
    assert.equal(focusName(dom), 'Career', 'the page opens on CAREER');
    assert.ok(shown(page(q, 'career')));
    assert.equal(shown(page(q, 'unlocks')), false, 'Unlocks waits behind its door');
    assert.equal(shown(page(q, 'invite')), false, 'so does Invite');
    const stats = [...q('.sh-prof__stats').querySelectorAll('.sh-prof__stat')].map((s) => textOf(s));
    assert.deepEqual(stats, ['64Matches', '31 (48.4%)Wins', '1.26K/D', '31.5%Accuracy', '257 (21.6%)Headshots', 'KR-7Favourite weapon']);
    assert.equal(q('.sh-prof__week').querySelectorAll('.sh-chal').length, 2);
    assert.equal(textOf(q('.sh-prof__signed')), 'Signed in with Google');
    assert.match(textOf(q('.sh-prof__support')), /^Support the game: optional, gives a cosmetic Supporter badge/);
  });
});

test('profile v3: the menu selects its page as the focus walks it; Enter (or Right) goes into Unlocks and Invite; Esc (pad B) comes back', opts, async () => {
  await withProfile({}, async ({ dom, q }) => {
    dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Unlocks');
    assert.ok(shown(page(q, 'unlocks')), 'the line selects its page');
    assert.equal(shown(page(q, 'career')), false);
    dom.press('Enter');
    assert.ok(dom.doc.activeElement.classList.contains('sh-prof__kind'), 'into the kinds');
    assert.equal(dom.doc.activeElement.dataset.kind, 'camo');
    assert.ok(q('.sh-prof__item[data-page="unlocks"]').classList.contains('is-open'), 'its line keeps the tick');
    dom.pad('Escape');
    assert.equal(focusName(dom), 'Unlocks', 'B comes back to the line');
    dom.pad('ArrowDown');
    assert.equal(focusName(dom), 'Invite');
    dom.pad('ArrowRight');
    assert.equal(focusName(dom), 'Copy', 'Right goes into Invite, onto COPY');
    dom.press('Escape');
    assert.equal(focusName(dom), 'Invite');
  });
});

test('profile v3 unlocks: one kind at a time; Left / Right walk the kinds; Down goes into the tiles, four to a row; an owned one equips; a locked one keeps the focus', opts, async () => {
  await withProfile({}, async ({ dom, q, sent }) => {
    dom.press('ArrowDown');
    dom.press('Enter');
    const grids = () => [...q('.sh-prof__page[data-page="unlocks"]').querySelectorAll('.sh-prof__grid')].filter(shown);
    assert.equal(grids().length, 1, 'one kind at a time');
    assert.equal(grids()[0].dataset.kind, 'camo');
    dom.press('ArrowRight');
    assert.equal(grids()[0].dataset.kind, 'card', 'Right shows player cards');
    dom.press('ArrowLeft');
    dom.press('ArrowDown');
    const tiles = [...grids()[0].children];
    assert.ok(dom.doc.activeElement === tiles[0], 'Down goes into the tiles');
    dom.press('ArrowDown');
    assert.ok(dom.doc.activeElement === tiles[4], 'Down moves by a row of four');
    dom.press('ArrowRight');
    assert.equal(dom.doc.activeElement.dataset.id, tiles[5].dataset.id);
    dom.padA();
    assert.deepEqual(sent, [[EV.UI_EQUIP, { kind: 'camo', id: tiles[5].dataset.id }]], 'an owned camo equips');
    // Ember (level 32) is owned at 37; Jade (level 40) is locked: it keeps the focus and says so.
    const locked = tiles.find((t) => t.dataset.state === 'locked');
    assert.ok(locked, 'a locked camo at level 37');
    locked.focus();
    assert.ok(dom.doc.activeElement === locked, 'a locked tile keeps the focus');
    assert.equal(locked.getAttribute('aria-disabled'), 'true');
    assert.match(textOf(locked.querySelector('.sh-utile__note')), /^Level \d+$/);
    dom.padA();
    assert.equal(sent.length, 1, 'a locked one equips nothing');
    // Up from the first row comes back to the kinds; Left at a row's start to the line.
    tiles[1].focus();
    dom.press('ArrowUp');
    assert.equal(dom.doc.activeElement.dataset.kind, 'camo');
    dom.press('ArrowDown');
    dom.press('ArrowLeft');
    assert.equal(focusName(dom), 'Unlocks');
  });
});

test('profile v3: the level road is a kind of its own: the next levels, what each brings and the XP to it', opts, async () => {
  await withProfile({}, async ({ dom, q }) => {
    dom.press('ArrowDown');
    dom.press('Enter');
    for (let i = 0; i < 5; i++) dom.press('ArrowRight');
    assert.equal(dom.doc.activeElement.dataset.kind, 'road');
    const road = q('.sh-prof__road');
    assert.ok(shown(road));
    const stops = road.querySelectorAll('.sh-prof__stop');
    assert.ok(stops.length >= 1 && stops.length <= 4, `${stops.length} stops`);
    assert.match(textOf(stops[0]), /^Level \d+.+[\d,]+ XP$/);
  });
});

test('profile v3 invite: the link, COPY, WhatsApp and X are buttons the pad reaches; the share buttons open their link', opts, async () => {
  await withProfile({}, async ({ dom, q }) => {
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    dom.press('Enter');
    assert.equal(textOf(q('.sh-prof__url')), 'https://play.example/r/K7M2QX');
    assert.equal(q('.sh-prof__page[data-page="invite"]').querySelectorAll('input').length, 0, 'no text field to trap the d-pad');
    dom.pad('ArrowDown');
    assert.equal(focusName(dom), 'WhatsApp');
    dom.padA();
    assert.match(dom.opened[0][0], /^https:\/\/wa\.me\//);
    dom.pad('ArrowRight');
    assert.equal(focusName(dom), 'X');
    dom.padA();
    assert.match(dom.opened[1][0], /^https:\/\/x\.com\//);
    dom.pad('ArrowUp');
    assert.equal(focusName(dom), 'Copy');
  });
});

test('profile v3: Down from the last line reaches the support link (a button); SIGN OUT for an account, SIGN IN for a guest', opts, async () => {
  await withProfile({}, async ({ dom, q, sent }) => {
    for (let i = 0; i < 3; i++) dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Change callsign', 'the name is edited here (v4)');
    dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Sign out');
    dom.press('ArrowDown');
    assert.ok(dom.doc.activeElement === q('.sh-prof__support'), 'the support link');
    dom.padA();
    assert.equal(dom.opened[0][0], 'https://buymeacoffee.com/x');
    dom.press('ArrowUp');
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_SIGN_OUT, {}]]);
  });
  await withProfile({ profile: { kind: 'guest', level: 6, streakDays: 2 }, config: { google: 'g', support: '' } }, async ({ dom, q, opened }) => {
    assert.equal(textOf(q('.sh-prof__who')), 'Level 6 · Guest · Day 2 streak (log in daily; two missed days reset it)');
  });
  // A guest wears a title as an account does: the header shows it.
  await withProfile({ profile: { kind: 'guest', level: 6, streakDays: 2, equipped: { camo: 'stock', card: 'card_basic', title: 't_rifleman' } }, config: { google: 'g', support: '' } }, async ({ q }) => {
    assert.equal(textOf(q('.sh-prof__who')), 'Level 6 · Rifleman · Day 2 streak (log in daily; two missed days reset it)');
  });
  await withProfile({ profile: { kind: 'guest', level: 6, streakDays: 2 }, config: { google: 'g', support: '' } }, async ({ dom, q, opened }) => {
    assert.equal(shown(q('.sh-prof__signout')), false);
    assert.equal(shown(q('.sh-prof__support')), false, 'no support page: no link');
    for (let i = 0; i < 4; i++) dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Sign in');
    dom.padA();
    assert.deepEqual(opened, ['signin']);
    assert.equal(textOf(q('.sh-prof__signed')), 'Playing as a guest: progress is kept on this browser');
  });
  // Sign-in not set up: no SIGN IN, and the notes say where progress lives.
  await withProfile({ profile: { kind: 'guest', level: 6 }, config: { google: '', support: '' } }, async ({ q }) => {
    assert.equal(shown(q('.sh-prof__signin')), false);
    assert.equal(textOf(q('.sh-prof__unlocknote')), 'Press an unlocked camo, card or title to equip it.', 'a guest equips by its level too; no sign-in to offer');
  });
});

test('profile v3 keys: Tab follows the screen; at the menu Esc is the shell\'s (Back)', opts, async () => {
  await withProfile({}, async ({ dom, panel }) => {
    const tabs = [];
    for (let i = 0; i < 5; i++) {
      dom.press('Tab');
      tabs.push(focusName(dom));
    }
    // Each line selects its page as it takes the focus, so Tab then goes on into the page on show.
    assert.deepEqual(tabs, ['Unlocks', 'Invite', 'Change callsign', 'Sign out', 'Copy']);
    dom.press('Escape');
    assert.equal(focusName(dom), 'Invite', 'Esc in a page comes back to its line');
    assert.equal(panel.onEscape(), false, 'Esc on the menu closes the page (the shell)');
  });
});

test('profile v4: CHANGE CALLSIGN turns the title into a field; Enter saves a good name, a bad one says the rule, Esc keeps the old one', opts, async () => {
  await withProfile({}, async ({ dom, q, sent }) => {
    const field = q('.sh-prof__namefield');
    assert.equal(shown(field), false, 'no field until asked for');
    q('.sh-prof__rename').focus();
    dom.press('Enter');
    assert.ok(dom.doc.activeElement === field, 'the field takes the focus');
    assert.equal(field.value, 'Vik', 'with the name in use');
    assert.equal(shown(q('.sh-prof__callsign')), false, 'in the title\'s place');
    // A name the rules refuse: the rule, in words, and nothing saved.
    field.value = '!';
    field.fire('input');
    dom.press('Enter');
    assert.equal(shown(q('.sh-prof__namenote')), true);
    assert.match(textOf(q('.sh-prof__namenote')), /^A callsign is 2 to 16 letters/);
    // Esc keeps the old one and gives the focus back to the line.
    dom.press('Escape');
    assert.equal(shown(field), false);
    assert.equal(textOf(q('.sh-prof__callsign')), 'Vik');
    assert.ok(dom.doc.activeElement === q('.sh-prof__rename'));
    // A good one is saved (the callsign every room request carries).
    dom.press('Enter');
    field.value = 'Raven';
    field.fire('input');
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_SET_SETTING, { key: 'callsign', value: 'Raven' }]], 'saved once, the bad one never');
    assert.equal(shown(field), false, 'the title is back');
    // Polish 1: a quiet confirmation, then it goes by itself.
    const note = q('.sh-prof__namenote');
    assert.equal(shown(note), true, 'Enter says it is saved');
    assert.equal(textOf(note), 'Callsign saved');
    assert.ok(note.classList.contains('is-saved') && !field.classList.contains('is-invalid'), 'in the quiet ink, not the error red');
    assert.equal(note.getAttribute('role'), 'status', 'and a screen reader hears it');
    dom.flush();
    assert.equal(shown(note), false, 'gone after a moment');
    // The page's tab keeps its marker: CAREER is still the page on show.
    assert.ok(q('.sh-prof__item[data-page="career"]').classList.contains('is-open'));
  });
});

test('profile v4: leaving the callsign field (blur) with a refused name says the rule instead of dropping it in silence (CRITIQUE 13.10)', opts, async () => {
  await withProfile({}, async ({ dom, q, sent }) => {
    const field = q('.sh-prof__namefield');
    const note = q('.sh-prof__namenote');
    q('.sh-prof__rename').focus();
    dom.press('Enter');
    assert.ok(dom.doc.activeElement === field, 'the field takes the focus');
    field.value = '!';
    field.fire('input');
    field.fire('blur');
    assert.equal(shown(field), false, 'the field closes on blur');
    assert.equal(textOf(q('.sh-prof__callsign')), 'Vik', 'the old name stands');
    assert.deepEqual(sent, [], 'nothing saved');
    assert.equal(shown(note), true, 'the rule is said on blur, not dropped in silence');
    assert.match(textOf(note), /^A callsign is 2 to 16 letters/);
    assert.ok(!note.classList.contains('is-saved'), 'the error line, not the saved one');
    // A cleared field just reverts, with no scolding (model.js: empty is not an invalid name).
    q('.sh-prof__rename').focus();
    dom.press('Enter');
    field.value = '';
    field.fire('input');
    field.fire('blur');
    assert.equal(shown(field), false, 'the field closes');
    assert.equal(shown(note), false, 'a cleared field reverts quietly');
    assert.equal(textOf(q('.sh-prof__callsign')), 'Vik');
    assert.deepEqual(sent, [], 'still nothing saved');
  });
});

test('profile polish 1: the action lines (Change callsign, Sign out, Sign in) never take the page tab\'s marker', () => {
  const sheet = profileSlice();
  // Focused (a key, or the mouse over it: a line takes the focus on pointermove), an action line shows
  // its wash and full ink but never the brass tick; the tab of the page on show keeps the tick.
  assert.match(sheet, /\.sh-prof__menu \.sh-vi--quiet:focus::before\s*\{[^}]*opacity:\s*0/);
  assert.match(sheet, /\.sh-prof__menu:has\(\.sh-vi--quiet:focus\) \.sh-vi\.is-open::before[^{]*\{[^}]*opacity:\s*1/);
  assert.match(sheet, /\.sh-prof__namenote\.is-saved\s*\{[^}]*color:\s*var\(--sh-v-ink-2\)/);
});

test('profile v3 sheet: no plates, no teal, no glass; four sizes; one scrolling column below 1000 px', () => {
  const sheet = profileSlice();
  // No glass: the shared challenge card's blur is switched off here.
  for (const m of sheet.matchAll(/backdrop-filter:\s*([^;]+);/g)) assert.equal(m[1].trim(), 'none', 'no glass');
  assert.doesNotMatch(sheet, /--bl-color-(accent|tile|cta|good)\b/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0', 'no rounded plates');
  const sizes = new Set([...(sheet + columnSlice()).matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.ok(sizes.size <= 4, [...sizes].join(', '));
  assert.match(sheet, /@media \(max-width: 999px\)\s*\{\s*\.sh-modal\.sh-prof\s*\{[^}]*overflow-y:\s*auto/);
});

// A finger needs a 44 px target (the shell's floor, mobile.css): while touch drives the shell
// (<html data-input>, core/input), Profile's own buttons never go under it. The desktop keeps its
// dense heights: the touch rules raise the floor and never set a height.
test('profile touch floors: every tap target is 44 u or more while touch drives; the desktop heights stay', () => {
  const sheet = profileSlice();
  const v3 = columnSlice();
  const touch = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].includes("data-input='touch'"))
    .map((m) => ({ sel: m[1].replace(/\s+/g, ' ').trim(), body: m[2] }));
  const rule = (sel) => touch.find((r) => r.sel.split(',').some((s) => s.trim() === sel))?.body || '';
  assert.ok(touch.length > 0, 'the Profile sheet carries the touch floor');
  for (const sel of [":root[data-input='touch'] .sh-prof .sh-vi", ":root[data-input='touch'] .sh-prof .sh-v3__foot", ":root[data-input='touch'] .sh-prof__nextreward"]) {
    assert.match(rule(sel), /min-height:\s*calc\(44 \* var\(--u\)\)/, sel);
  }
  for (const sel of [":root[data-input='touch'] .sh-prof__kind", ":root[data-input='touch'] .sh-prof__act", ":root[data-input='touch'] .sh-prof__support"]) {
    assert.match(rule(sel), /min-height:\s*calc\(44 \* var\(--u\)\)/, sel);
    assert.match(rule(sel), /min-width:\s*calc\(44 \* var\(--u\)\)/, `${sel}: a word is narrower than a thumb`);
  }
  // Touch only, and only Profile's foot: the shared v3 foot is a button here (Loadout has none).
  assert.doesNotMatch(sheet, /:root\[data-input='touch'\] \.sh-v3__foot/, 'scoped under .sh-prof');
  for (const r of touch) assert.doesNotMatch(r.body, /(^|[^-])height:/, `${r.sel}: the floor only, never a height`);
  // The desktop base, untouched: a line 42 u (36 u under 700 px of height), a quiet line 32 u.
  assert.match(v3, /--sh-v-row:\s*calc\(42 \* var\(--u\)\)/);
  assert.match(v3, /\.sh-vi--quiet\s*\{[^}]*height:\s*calc\(32 \* var\(--u\)\)/);
  assert.match(sheet, /@media \(max-height: 700px\)\s*\{\s*\.sh-prof \.sh-vi\s*\{[^}]*height:\s*calc\(36 \* var\(--u\)\)/);
  const nonTouch = sheet.replace(/([^{}]+)\{([^{}]*)\}/g, (all, sel) => (sel.includes("data-input='touch'") ? '' : all));
  assert.doesNotMatch(nonTouch, /min-(?:height|width):\s*calc\(44/, 'the 44 floor lives in the touch rules alone');
});

test('profile sheet (firstrun-2): below 1000 px the BACK foot is fixed to the window, on a band of shade under the column', () => {
  // coldeyes-4 111: at 907 x 510 the only BACK stood at y 779 of a 510 px frame, with nothing saying the page scrolls.
  const sheet = profileSlice();
  const narrow = sheet.slice(sheet.indexOf('@media (max-width: 999px)'));
  const rules = [...narrow.matchAll(/\.sh-prof \.sh-v3__foot\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const last = rules.at(-1) || '';
  assert.match(last, /position:\s*fixed/, 'in view however far the column scrolls, on the window');
  assert.match(last, /left:\s*0;[^}]*right:\s*0;/, 'to the window\'s edges');
  assert.match(last, /bottom:\s*calc\(-28 \* var\(--u\)\)/, 'its last 28 u past the window\'s bottom edge');
  assert.match(last, /padding:[^;]*calc\(40 \* var\(--u\)\)/, 'its band runs on under that gap');
  assert.match(last, /background:/, 'on its own shade, so what scrolls under it never shows through its words');
  // The column ends where the band begins: a sticky band sat inside the scrollport, so the lines below
  // the fold scrolled under it and reached it at rest (uxaudit profile/portal 907 x 510: the Career
  // stat label "K/D" 22 x 9 px behind BACK's "[Esc]"). The reserve is the band's box (22 u + a 12 u
  // label at 1.2 + 40 u) less the 28 u that hangs past the window.
  const band = 22 + 12 * 1.2 + 40;
  const modal = narrow.match(/\.sh-modal\.sh-prof\s*\{([^}]*)\}/)?.[1] || '';
  const reserve = Number(/bottom:\s*calc\(([\d.]+) \* var\(--u\)\)/.exec(modal)?.[1]);
  assert.ok(Math.abs(reserve - (band - 28)) < 1e-6, `the scroller stops ${band - 28} u up, clear of the ${band - 28} u band in view`);
  assert.ok(band - 28 >= 48.4, 'the whole visible band is reserved');
  assert.match(modal, /padding:\s*calc\(28 \* var\(--u\)\)/, 'and the column keeps its 28 u gutter, so the last line ends 28 u above the band');
  // Wider than a phone the page is one frame again: no reserve, the foot where the column puts it.
  assert.doesNotMatch(sheet.replace(narrow, ''), /bottom:\s*calc\(48\.4 \* var\(--u\)\)/);
});

// uxaudit profile/portal + profile/landscape (run 50202478520): "cut: sh-prof__statvalue.sh-num '0' by
// sh-modal.sh-modal--profile" was a below-fold row of the scrolling narrow column, blamed vertically by
// the old two-axis clip check (4b65c7b1). The geometry itself fits: at every narrow viewport the two
// minmax(0, 1fr) stat columns and their contents stay inside the modal's inner width.
test('profile narrow stats: the two-column career figures fit the modal inner width at 907, 915 and 412 (uxaudit cut)', () => {
  const sheet = profileSlice();
  const shell = css('client/src/ui/shell/shell.css');
  const narrow = sheet.slice(sheet.indexOf('@media (max-width: 999px)'));
  const phone = narrow.slice(narrow.indexOf('@media (max-width: 700px)'));
  const short = sheet.slice(sheet.indexOf('@media (max-height: 700px)'));
  const num = (re, text, what) => {
    const m = re.exec(text);
    assert.ok(m, `gentle.css profile tail: ${what}`);
    return Number(m[1]);
  };
  const edgePx = num(/\.sh-modal\.sh-prof\s*\{[^}]*--sh-v-edge:\s*calc\((\d+) \* var\(--u\)\)/, narrow, 'narrow edge');
  const edgePhone = num(/\.sh-modal\.sh-prof\s*\{[^}]*--sh-v-edge:\s*calc\((\d+) \* var\(--u\)\)/, phone, 'phone edge');
  const stats = /\.sh-prof__stats\s*\{([^}]*)\}/.exec(narrow)?.[1] || '';
  const cols = num(/grid-template-columns:\s*repeat\((\d+),\s*minmax\(0,\s*1fr\)\)/, stats, 'narrow stat columns');
  assert.equal(cols, 2, 'two minmax(0, 1fr) columns on a narrow window');
  const gap = num(/gap:\s*0\s+calc\((\d+) \* var\(--u\)\)/, stats, 'narrow stat gap');
  const stat = /\.sh-prof__stat\s*\{([^}]*)\}/.exec(sheet)?.[1] || '';
  const pad = /padding:\s*calc\((\d+) \* var\(--u\)\)\s+calc\((\d+) \* var\(--u\)\)/.exec(stat);
  assert.ok(pad, 'gentle.css profile tail: stat cell padding');
  const padX = Number(pad[2]);
  assert.match(stat, /border:\s*1px\s+solid/, 'stat cell has a 1 px side border');
  const shortStat = /\.sh-prof__stat\s*\{([^}]*)\}/.exec(short)?.[1] || '';
  assert.match(shortStat, /padding:\s*calc\([^;]+\)\s+0\s+calc\([^;]+\)/, 'short windows drop the stat cell side padding');
  const itemPx = num(/--bl-size-item:\s*calc\((\d+)px \* var\(--sh-k\)\)/, shell, 'item type size');
  // A three-digit figure with a parenthesised share (~6 em at the condensed display width): leave headroom.
  const room = itemPx * 8;
  const cases = [
    ['portal', 907, 510],
    ['landscape', 915, 412],
    ['portrait', 412, 915],
  ];
  for (const [name, width, height] of cases) {
    const k = uiScale(width, height);
    assert.equal(k, 1, `${name}: shell scale`);
    const edge = (width <= 700 ? edgePhone : edgePx) * k;
    const inner = width - 2 * edge;
    const col = (inner - gap * k * (cols - 1)) / cols;
    const side = height <= 700 ? 0 : padX * k;
    const content = col - 2 * side - 2; // 1 px border each side; the 2 px top border is vertical
    assert.ok(col > 0, `${name}: stat column has width (${col.toFixed(1)} px)`);
    assert.ok(content >= room, `${name}: ${content.toFixed(1)} px inside a stat cell fits a ${room} px figure`);
    assert.ok(cols * col + gap * k * (cols - 1) <= inner + 1e-6, `${name}: the stats row stays inside the ${inner} px modal inner width`);
  }
});

test('profile v4: Esc in the callsign field (the shell\'s own Esc) drops the edit and keeps the old name; only the next Esc closes Profile', opts, async () => {
  await withProfile({}, async ({ dom, q, sent, closed }) => {
    const field = q('.sh-prof__namefield');
    q('.sh-prof__rename').focus();
    dom.press('Enter');
    assert.ok(dom.doc.activeElement === field);
    field.value = 'Raven';
    field.fire('input');
    dom.press('Escape');
    assert.deepEqual(sent, [], 'nothing saved');
    assert.equal(closed(), 0, 'Profile stays open');
    assert.equal(shown(field), false, 'the field is gone');
    assert.equal(textOf(q('.sh-prof__callsign')), 'Vik', 'the old name');
    assert.ok(dom.doc.activeElement === q('.sh-prof__rename'), 'the focus back on the line');
    dom.press('Escape');
    assert.equal(closed(), 1, 'the next Esc closes Profile');
    assert.deepEqual(sent, [], 'and still saves nothing');
  });
});

test('profile polish 1: a long callsign is shown whole, scaled down to its column, never cut to "OPERATOR-21…"', opts, () => {
  const { callsignFit } = mod.profile;
  assert.equal(callsignFit(200, 290), 1, 'a name that fits keeps the title size');
  assert.equal(callsignFit(290, 290), 1);
  assert.ok(Math.abs(callsignFit(340, 290) - 288 / 340) < 1e-3, 'OPERATOR-2106 at a 110 % zoom: a little smaller, whole');
  assert.ok(callsignFit(340, 290) * 340 <= 288, 'a pixel spare: no ellipsis at the last pixel');
  assert.ok(Math.abs(callsignFit(600, 290) - 288 / 600) < 1e-3, 'sixteen Ws: about half');
  assert.equal(callsignFit(2000, 290), 0.4, 'never under 0.4 of the title');
  assert.equal(callsignFit(100, 0), 1, 'nothing laid out yet (a test, a hidden page): no change');
  const sheet = profileSlice();
  assert.match(sheet, /\.sh-prof__callsign\s*\{[^}]*zoom:\s*var\(--sh-name-fit, 1\)/, 'the fit scales the title as a whole (no fifth type size)');
});

test('profile polish 1: the callsign is fitted again when the window changes size', opts, async () => {
  await withProfile({}, async ({ q, events }) => {
    const title = q('.sh-prof__callsign');
    assert.equal(title.style.getPropertyValue('--sh-name-fit'), '', 'Vik fits: no scale');
    // The window narrows: the same name no longer fits its column.
    title.scrollWidth = 600;
    title.clientWidth = 290;
    events.emit(EV.RESIZE, { width: 900, height: 600 });
    assert.equal(title.style.getPropertyValue('--sh-name-fit'), String(callsignFitOf(600, 290)));
    // Wide again: back to the title size.
    title.scrollWidth = 200;
    events.emit(EV.RESIZE, { width: 1600, height: 900 });
    assert.equal(title.style.getPropertyValue('--sh-name-fit'), '');
  });
});
const callsignFitOf = (need, room) => mod.profile.callsignFit(need, room);

test('profile on CrazyGames (9.14): no Invite page (its link leads off the platform), no sign-in, no support link', opts, async () => {
  await withProfile({ config: { google: '', support: '' }, portal: { name: 'crazygames' } }, async ({ q }) => {
    const items = [...q('.sh-prof__menu').querySelectorAll('.sh-prof__item')].filter(shown).map((el) => textOf(el));
    assert.deepEqual(items, ['Career', 'Unlocks'], 'Career and Unlocks only');
    assert.equal(shown(q('.sh-prof__signin')), false);
    assert.equal(shown(q('.sh-prof__support')), false);
  });
  await withProfile({}, async ({ q }) => {
    const items = [...q('.sh-prof__menu').querySelectorAll('.sh-prof__item')].filter(shown).map((el) => textOf(el));
    assert.deepEqual(items, ['Career', 'Unlocks', 'Invite'], 'the normal site keeps its Invite page');
  });
});

// Polish 4 (CONTRACT 9.12): a press on a tile says what it did, through the shell's sounds (the
// tile's data-sound, set in its handler): an equip confirm, a locked or held tile error.
test('profile polish 4: an owned tile equips with confirm; a locked one says error; each press one sound', opts, async () => {
  const { createSounds } = await import('../client/src/ui/shell/sounds.js');
  await withProfile({}, async ({ dom, panel, sent, q, events }) => {
    const ids = [];
    events.on(EV.UI_SOUND, (p) => p.id !== 'hover' && ids.push(p.id));
    const sounds = createSounds({ events }, [panel.el]);
    try {
      dom.press('ArrowDown');
      dom.press('Enter');
      const grid = [...q('.sh-prof__page[data-page="unlocks"]').querySelectorAll('.sh-prof__grid')].find((g) => !g.hidden);
      const tiles = [...grid.children];
      const owned = tiles.find((t) => t.dataset.state === 'owned');
      const locked = tiles.find((t) => t.dataset.state === 'locked');
      assert.ok(owned && locked);
      ids.length = 0;
      dom.tap(locked);
      assert.deepEqual(ids, ['error'], 'locked: error, once');
      assert.equal(sent.length, 0);
      ids.length = 0;
      dom.tap(owned);
      assert.deepEqual(sent.map(([ev]) => ev), [EV.UI_EQUIP]);
      assert.deepEqual(ids, ['confirm'], 'an equip: confirm, once');
      // Pad A presses the same way.
      locked.focus();
      ids.length = 0;
      dom.padA();
      assert.deepEqual(ids, ['error']);
    } finally {
      sounds.dispose();
    }
  });
});

// The column's pieces (gentle.css tail, CONTRACT 9.12) are Profile's own code: a line that takes
// the focus on pointermove, the XP hairline, the BACK foot, and the focused control kept inside
// the one scrolling column below 1000 px wide (gentle tail; a phone, a short window).
test('profile column: a line takes the focus on pointermove; the XP hairline fills; BACK closes; the focus stays in view', opts, async () => {
  await withProfile({}, async ({ dom, panel, q, profile: prof, closed }) => {
    const { bar } = mod.profile;
    const xp = bar('sh-prof__bar');
    assert.equal(xp.el.className, 'sh-v3__bar sh-prof__bar');
    assert.equal(xp.el.getAttribute('aria-hidden'), 'true');
    const fill = xp.el.querySelector('i');
    xp.set(0.5);
    assert.equal(fill.style.transform, 'scaleX(0.5000)', 'the fill scales on X only');
    xp.set(0.5004);
    assert.equal(fill.style.transform, 'scaleX(0.5000)', 'a change too small to see writes nothing');
    xp.set(1.7);
    assert.equal(fill.style.transform, 'scaleX(1.0000)', 'never past its end');
    xp.set(-1);
    assert.equal(fill.style.transform, 'scaleX(0.0000)', 'nor before its start');
    const unlocks = q('.sh-prof__item[data-page="unlocks"]');
    assert.equal(focusName(dom), 'Career');
    unlocks.fire('pointermove');
    assert.equal(focusName(dom), 'Unlocks', 'the pointer moves the focus: the one brass tick for mouse and keys');
    assert.ok(shown(page(q, 'unlocks')), 'and its page opens');
    assert.equal(q('.sh-prof__bar i').style.transform, `scaleX(${(prof.into / prof.need).toFixed(4)})`, 'the XP on the hairline');
    // The foot: "[Esc] Back", the chevron a finger sees in its place, the shell's back sound, a click closes.
    const back = q('.sh-v3__foot');
    assert.equal(back.tagName, 'BUTTON');
    assert.equal(textOf(back.querySelector('b')), '[Esc]');
    assert.equal(back.querySelector('i.sh-v3__chev').getAttribute('aria-hidden'), 'true');
    assert.equal(textOf(back.querySelector('span')), 'Back');
    assert.equal(back.dataset.sound, 'back');
    back.click();
    assert.equal(closed(), 1, 'BACK closes the page');
    // The scrolling column: the focused control stands inside it, 48 clear of its edges (scrollTop only).
    const scroller = panel.el;
    scroller.scrollHeight = 600;
    scroller.clientHeight = 300;
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 });
    const target = q('.sh-prof__support');
    target.getBoundingClientRect = () => ({ left: 0, top: 500, right: 200, bottom: 530, width: 200, height: 30 });
    const saved = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
    try {
      target.focus();
      assert.equal(scroller.scrollTop, 278, '500 down to the 48 gutter under a 300 px window');
    } finally {
      if (saved === undefined) delete globalThis.getComputedStyle;
      else globalThis.getComputedStyle = saved;
    }
  });
});

// Prestige (CONTRACT 6.7 "Prestige"): the opt-in POST /api/auth/prestige, offered only at level 100
// (the server's 409 is the authority; the gate here is courtesy). Microtasks only, as the fake DOM
// owns the timers (uishell-profile-leaderboard.test.js's tick).
const tickPrestige = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
/** Stub fetch: records every call; `prestigeRes` answers the prestige POST, the boards answer empty. */
async function withPrestigeFetch(prestigeRes, fn) {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url) === '/api/auth/prestige') return prestigeRes;
    return { ok: true, status: 200, json: async () => ({ entries: [] }) };
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('profile prestige (6.7): no Prestige line below level 100; at 100 it stands beside the level count', opts, async () => {
  await withProfile({}, async ({ q }) => {
    assert.equal(shown(q('.sh-prof__prestige')), false, 'level 37: no line (hidden, as Sign in / Sign out hide)');
    assert.equal(q('.sh-prof__prestige').hidden, true);
  });
  await withProfile({ profile: { level: 100 } }, async ({ q, profile: prof, events }) => {
    assert.equal(shown(q('.sh-prof__prestige')), true, 'level 100: the line is there');
    assert.equal(textOf(q('.sh-prof__prestige')), 'Prestige', 'no count before the first prestige');
    prof.prestige = 2;
    events.emit(EV.PROFILE, {});
    assert.equal(textOf(q('.sh-prof__prestige')), 'Prestige 2', 'the count rides beside it, as in the who-line');
    assert.match(textOf(q('.sh-prof__who')), /Level 100 · Prestige 2/);
  });
});

test('profile prestige (6.7): a press POSTs like sign-in (account.js post) and re-renders from the server profile', opts, async () => {
  // The mocked answer carries 5, though the panel held 1: only the server's number may show.
  let answer = null;
  await withPrestigeFetch({ ok: true, status: 200, json: async () => ({ ok: true, profile: answer }) }, async (calls) => {
    await withProfile({ profile: { level: 100 } }, async ({ q, profile: prof, liveProfile, toasts }) => {
      prof.prestige = 1;
      answer = { ...prof, prestige: 5 };
      q('.sh-prof__prestige').click();
      await tickPrestige();
      const hit = calls.find(([url]) => url === '/api/auth/prestige');
      assert.ok(hit, 'the press POSTed to /api/auth/prestige');
      assert.equal(hit[1].method, 'POST');
      assert.equal(hit[1].credentials, 'same-origin', 'the session cookie rides, as account.js post sends it');
      assert.equal(hit[1].headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(hit[1].body), {}, 'an account sends no guest token');
      assert.match(textOf(q('.sh-prof__who')), /Level 100 · Prestige 5/, 're-rendered from the returned profile, never incremented locally');
      assert.equal(textOf(q('.sh-prof__prestige')), 'Prestige 5');
      assert.equal(liveProfile(), answer, 'the game mirror itself holds the answer: Home/lobby getProfile() is fresh with no PROFILE push');
      assert.deepEqual(toasts.filter(([, kind]) => kind === 'error'), [], 'no error said');
    });
  });
});

test('profile prestige (6.7): a 409 surfaces the server message through shell.toast and changes nothing', opts, async () => {
  await withPrestigeFetch({ ok: false, status: 409, json: async () => ({ error: 'prestige', message: 'Prestige unlocks at level 100.' }) }, async (calls) => {
    await withProfile({ profile: { level: 100 } }, async ({ q, profile: prof, toasts, events }) => {
      prof.prestige = 3;
      events.emit(EV.PROFILE, {});
      assert.equal(textOf(q('.sh-prof__prestige')), 'Prestige 3');
      q('.sh-prof__prestige').click();
      await tickPrestige();
      assert.ok(calls.some(([url]) => url === '/api/auth/prestige'));
      assert.deepEqual(toasts, [['Prestige unlocks at level 100.', 'error', undefined]], 'the server words, through the panel notice path');
      assert.equal(textOf(q('.sh-prof__prestige')), 'Prestige 3', 'the refused press invents no count');
    });
  });
});
