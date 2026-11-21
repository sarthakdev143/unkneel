// Loadout v3 "gentle" (owner-approved 2026-11-20; CONTRACT 9.12): the kit is the menu and the weapon is
// the picture; a slot's choices, the specs, the camos and the presets come only when asked for. The
// panel runs on the small DOM of tests/support/v3dom.js with keys.js listening as the shell does
// (window, capture phase), so a key takes the real path; a pad's d-pad and B are untrusted keydowns
// on the focused element and pad A an untrusted click (core/input.js). The browser run is
// tools/nav-check-screens-v3.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { PRIMARY_IDS, WEAPONS } from '../shared/weapons.js';
import { installDom, textOf, focusName } from './support/v3dom.js';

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
const mod = canStubCss
  ? {
      loadout: await import('../client/src/ui/shell/panelLoadout.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
      model: await import('../client/src/ui/shell/model.js'),
    }
  : null;
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The panel open on a fixture account (level 16, slot 2's Recon kit, Arctic), keys.js listening. */
async function withLoadout({ profile = { level: 16, equipped: { camo: 'arctic', card: 'card_dusk', title: 't_vanguard' } }, config = { google: 'g', support: '' } } = {}, fn) {
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  let loadout = { primary: 'longbow', secondary: 'judge', tactical: 'smoke' };
  events.on(EV.UI_SET_LOADOUT, (p) => {
    sent.push([EV.UI_SET_LOADOUT, p.loadout]);
    loadout = p.loadout;
    events.emit(EV.LOADOUT_CHANGED, { loadout, pending: false });
  });
  for (const ev of [EV.UI_EQUIP, EV.UI_SAVE_LOADOUT]) events.on(ev, (p) => sent.push([ev, p]));
  const prof = profile === null ? null : mod.fixtures.makeProfile(profile);
  const ctx = {
    events,
    settings: { get: () => undefined },
    game: { getLoadout: () => loadout, getProfile: () => prof, getAccountConfig: () => config },
    app: { isInMatch: () => false },
    engine: { getQuality: () => null },
  };
  let closed = 0;
  const slots = mod.model.createSlotModel();
  // The account's slot 2 holds the kit in use (the fixture's second loadout).
  slots.sync(prof, loadout);
  const panel = mod.loadout.createLoadoutPanel(ctx, { closePanel: () => closed++, loadoutSlots: slots });
  dom.doc.body.append(panel.el);
  const keys = mod.keys.createKeys({ roots: [panel.el], scope: () => panel.el, onEscape: () => panel.onEscape?.() || false, onMove() {} });
  keys.setActive(true);
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    panel.focusTarget().focus();
    await fn({ dom, panel, sent, q, closed: () => closed, loadout: () => loadout, profile: prof });
  } finally {
    keys.dispose();
    panel.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const kitLine = (q, key) => q(`.sh-kit[data-kit="${key}"]`);

test('loadout v3: the kit first (Primary, Sidearm, Tactical, Camo, Presets, Done), the primary as the picture, nothing else yet', opts, async () => {
  await withLoadout({}, async ({ dom, panel, q }) => {
    const lines = [...q('.sh-loadout__kit').querySelectorAll('button')].map((b) => textOf(b));
    assert.deepEqual(lines, ['PrimaryLongbow .338', 'SidearmJudge .44', 'TacticalSmoke Grenade', 'CamoArctic', 'PresetsRecon', 'Done']);
    assert.equal(focusName(dom), 'Longbow .338', 'the page opens on PRIMARY');
    assert.equal(textOf(q('.sh-loadout__name')), 'Longbow .338', 'the selected weapon is the picture');
    assert.equal(textOf(q('.sh-loadout__tags')).toLowerCase(), '.338 · bolt · 8x scope');
    assert.equal(shown(q('.sh-loadout__list')), false, 'the choices wait');
    assert.equal(shown(q('.sh-loadout__camos')), false, 'the camos wait');
    assert.equal(shown(q('.sh-loadout__presets')), false, 'the presets wait');
    assert.equal(q('.sh-loadout__stats').classList.contains('has-specs'), false, 'the specs wait');
    assert.equal(panel.el.querySelectorAll('.sh-statbar').length, 5, 'five bars');
    // The picture follows the kit line: Down to SIDEARM shows the sidearm.
    dom.press('ArrowDown');
    assert.equal(textOf(q('.sh-loadout__name')), 'Judge .44');
  });
});

test('loadout v3: Enter on PRIMARY lists the primaries; a row is previewed against the one equipped with its specs; a press equips it and comes back', opts, async () => {
  await withLoadout({}, async ({ dom, panel, q, sent }) => {
    dom.press('Enter');
    assert.equal(panel.el.dataset.view, 'primary');
    assert.equal(shown(q('.sh-loadout__kit')), false, 'the list takes the kit\'s place');
    const rows = [...q('.sh-loadout__list').querySelectorAll('.sh-arm')].filter(shown);
    assert.deepEqual(rows.map((r) => r.dataset.id), [...PRIMARY_IDS]);
    assert.equal(focusName(dom), 'longbow', 'the focus on the one equipped');
    assert.equal(textOf(q('.sh-arm[data-id="longbow"] .sh-vi__v')), 'Equipped');
    dom.pad('ArrowUp');
    assert.equal(focusName(dom), PRIMARY_IDS[PRIMARY_IDS.indexOf('longbow') - 1]);
    const id = dom.doc.activeElement.dataset.id;
    assert.equal(textOf(q('.sh-loadout__name')), WEAPONS[id].name, 'inspected');
    assert.equal(textOf(q('.sh-loadout__vs')), 'vs equipped');
    assert.ok(q('.sh-loadout__stats').classList.contains('has-specs'), 'its specs show');
    assert.ok([...panel.el.querySelectorAll('.sh-statbar__delta')].some((d) => textOf(d) !== ''), 'deltas against the equipped one');
    dom.padA();
    assert.deepEqual(sent, [[EV.UI_SET_LOADOUT, { primary: id, secondary: 'judge', tactical: 'smoke' }]]);
    assert.equal(panel.el.dataset.view, 'kit', 'back to the kit');
    assert.ok(dom.doc.activeElement === kitLine(q, 'primary'), 'on its line');
    assert.equal(textOf(kitLine(q, 'primary').querySelector('.sh-vi__label')), WEAPONS[id].name);
    assert.equal(textOf(kitLine(q, 'presets').querySelector('.sh-vi__label')), 'Custom');
  });
});

test('loadout v3: Esc (pad B), Left and BACK leave a list without changing anything; at the kit Esc is the shell\'s (Done)', opts, async () => {
  await withLoadout({}, async ({ dom, panel, q, sent }) => {
    dom.press('ArrowDown');
    dom.press('Enter');
    assert.equal(panel.el.dataset.view, 'secondary');
    dom.pad('Escape');
    assert.equal(panel.el.dataset.view, 'kit');
    assert.ok(dom.doc.activeElement === kitLine(q, 'secondary'), 'B comes back to SIDEARM');
    dom.press('ArrowRight');
    assert.equal(panel.el.dataset.view, 'secondary', 'Right opens a kit line too');
    dom.press('ArrowLeft');
    assert.equal(panel.el.dataset.view, 'kit', 'Left goes back');
    dom.press('Enter');
    for (let i = 0; i < 4; i++) dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Back', 'the walk stops on BACK');
    dom.press('Enter');
    assert.equal(panel.el.dataset.view, 'kit');
    assert.deepEqual(sent, [], 'nothing changed');
    assert.equal(panel.onEscape(), false, 'at the kit, Esc closes the page (the shell)');
  });
});

test('loadout v3: CAMO opens the camo row under the bars; Left / Right walk it; an owned one equips; a locked one says what it takes', opts, async () => {
  await withLoadout({}, async ({ dom, panel, q, sent }) => {
    for (let i = 0; i < 3; i++) dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Arctic');
    dom.press('Enter');
    assert.equal(panel.el.dataset.view, 'camo');
    assert.ok(shown(q('.sh-loadout__camos')));
    assert.ok(shown(q('.sh-loadout__kit')), 'the kit stays');
    assert.ok(kitLine(q, 'camo').classList.contains('is-open'), 'its line keeps the tick');
    assert.equal(focusName(dom), 'arctic', 'the focus on the equipped camo');
    dom.pad('ArrowLeft');
    assert.equal(focusName(dom), 'slate');
    dom.padA();
    assert.deepEqual(sent, [[EV.UI_EQUIP, { kind: 'camo', id: 'slate' }]]);
    for (let i = 0; i < 2; i++) dom.press('ArrowRight');
    assert.equal(focusName(dom), 'crimson', 'a locked camo takes the focus');
    assert.equal(textOf(q('.sh-loadout__why')), 'Crimson: Level 18');
    dom.press('Enter');
    assert.equal(sent.length, 1, 'a locked camo is not equipped');
    dom.press('ArrowUp');
    assert.equal(panel.el.dataset.view, 'kit');
    assert.ok(dom.doc.activeElement === kitLine(q, 'camo'), 'Up comes back to CAMO');
  });
});

test('loadout v3: PRESETS lists the presets with the one in use; each says what it is for; a press puts it in use', opts, async () => {
  await withLoadout({}, async ({ dom, panel, q, sent }) => {
    for (let i = 0; i < 4; i++) dom.press('ArrowDown');
    dom.press('Enter');
    assert.equal(panel.el.dataset.view, 'presets');
    assert.equal(focusName(dom), 'recon', 'on the one in use');
    assert.equal(textOf(q('.sh-preset[data-id="recon"] .sh-vi__v')), 'In use');
    assert.equal(textOf(q('.sh-loadout__why')), 'One round at a time, from far away.');
    dom.press('ArrowUp');
    assert.equal(focusName(dom), 'marksman');
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_SET_LOADOUT, { primary: 'warden', secondary: 'p9', tactical: 'smoke' }]]);
    assert.equal(panel.el.dataset.view, 'kit');
    assert.ok(dom.doc.activeElement === kitLine(q, 'presets'));
    assert.equal(textOf(kitLine(q, 'presets').querySelector('.sh-vi__label')), 'Marksman');
  });
});

test('loadout v3: the slot row: Up from PRIMARY reaches the slot in use, Left / Right walk it, a shut slot says why, Down comes back', opts, async () => {
  await withLoadout({}, async ({ dom, q, sent }) => {
    dom.press('ArrowUp');
    const tabs = [...q('.sh-loadout__slots').querySelectorAll('.sh-slot')];
    assert.ok(dom.doc.activeElement === tabs[1], 'the slot in use (slot 2)');
    assert.ok(tabs[1].classList.contains('is-active'));
    dom.pad('ArrowRight');
    assert.ok(dom.doc.activeElement === tabs[2], 'slot 3 (open from level 15)');
    dom.pad('ArrowLeft');
    dom.pad('ArrowLeft');
    assert.ok(dom.doc.activeElement === tabs[0]);
    dom.padA();
    assert.deepEqual(sent.map((s) => s[0]), [EV.UI_SET_LOADOUT], 'picking slot 1 puts its saved kit in use');
    assert.deepEqual(sent[0][1], { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
    dom.press('ArrowDown');
    assert.ok(dom.doc.activeElement === kitLine(q, 'primary'), 'Down comes back to the kit');
  });
  // A guest at level 6: slot 2 is held (sign in to keep it), slot 3 is locked. Both take the focus.
  await withLoadout({ profile: { kind: 'guest', level: 6 } }, async ({ dom, q, sent }) => {
    dom.press('ArrowUp');
    dom.press('ArrowRight');
    const tabs = [...q('.sh-loadout__slots').querySelectorAll('.sh-slot')];
    assert.ok(dom.doc.activeElement === tabs[1]);
    assert.equal(tabs[1].getAttribute('aria-disabled'), 'true');
    assert.equal(textOf(q('.sh-loadout__why')), 'Sign in to keep');
    dom.press('ArrowRight');
    assert.equal(textOf(q('.sh-loadout__why')), 'Level 15');
    dom.press('Enter');
    assert.deepEqual(sent, [], 'a shut slot is not picked');
  });
});

test('loadout v3 keys: Tab follows the screen (the slots, the kit, Done, the foot); the d-pad walks the kit and stops at its ends', opts, async () => {
  await withLoadout({}, async ({ dom, q }) => {
    const walk = [];
    for (let i = 0; i < 7; i++) {
      dom.pad('ArrowDown');
      walk.push(focusName(dom));
    }
    assert.deepEqual(walk, ['Judge .44', 'Smoke Grenade', 'Arctic', 'Recon', 'Done', 'Done', 'Done']);
    dom.doc.activeElement.blur();
    q('.sh-slot').focus();
    const tabs = [];
    for (let i = 0; i < 9; i++) {
      dom.press('Tab');
      tabs.push(dom.doc.activeElement.className.split(' ').find((c) => /^sh-(slot|kit|loadout__done|v3__foot)$/.test(c)) || focusName(dom));
    }
    assert.deepEqual(tabs, ['sh-slot', 'sh-slot', 'sh-kit', 'sh-kit', 'sh-kit', 'sh-kit', 'sh-kit', 'sh-loadout__done', 'sh-v3__foot']);
  });
});

test('loadout v3: a tactical shows its specs and how it behaves (no bars)', opts, async () => {
  await withLoadout({}, async ({ dom, q }) => {
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    assert.equal(textOf(q('.sh-loadout__name')), 'Smoke Grenade');
    const stats = q('.sh-loadout__stats');
    assert.ok(stats.classList.contains('is-equipment'));
    assert.ok(stats.classList.contains('has-specs'));
    assert.ok(q('.sh-loadout__notes').querySelectorAll('li').length >= 2);
  });
});

test('loadout v3 sheet: no plates, no teal, no glass; four sizes; one scrolling column below 1000 px', () => {
  const sheet = css('client/src/ui/shell/loadout.css');
  assert.doesNotMatch(sheet, /backdrop-filter/);
  assert.doesNotMatch(sheet, /--bl-color-(accent|tile|cta)\b/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0', 'no rounded plates');
  const sizes = new Set([...(sheet + css('client/src/ui/shell/v3.css')).matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.ok(sizes.size <= 4, [...sizes].join(', '));
  assert.match(sheet, /@media \(max-width: 999px\)\s*\{\s*\.sh-modal\.sh-loadout\s*\{[^}]*overflow-y:\s*auto/);
});
