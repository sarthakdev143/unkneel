// Loadout v4, the Arsenal Board (CONTRACT 9.12): every choice visible as a picture card, one click
// equips and saves, hover or focus previews, the finish strip beside the gun, the frag and the knife
// as "Always" tiles. The panel runs on the small DOM of tests/support/v3dom.js with keys.js
// listening as the shell does (window, capture phase), so a key takes the real path; a pad's d-pad
// and B are untrusted keydowns on the focused element and pad A an untrusted click (core/input.js).
// The browser run is tools/loadout-v4-check.mjs.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, WEAPONS } from '../shared/weapons.js';
import { LOADOUT_SLOT_DEFAULTS } from '../shared/loadouts.js';
import { PHASE, TEAM } from '../shared/constants.js';
import { installDom, textOf, focusName } from './support/v3dom.js';
import { parseSheet, computed, sheetAt, textAt } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      loadout: await import('../client/src/ui/shell/panelLoadout.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      fixtures: await import('../client/dev/shellFixtures.js'),
      model: await import('../client/src/ui/shell/model.js'),
    }
  : null;
const css = (rel) => sheetAt(new URL(`../${rel}`, import.meta.url));
// Tier 5.5: the shared column rides gentle.css's tail (after the profile tail).
const columnSlice = () => {
  const raw = readFileSync(new URL('../client/src/ui/shell/gentle.css', import.meta.url), 'utf8');
  const s = css('client/src/ui/shell/gentle.css');
  return s.slice(raw.slice(0, raw.indexOf('/* The shared column (merged from column.css, Tier 5.5):')).replace(/\/\*[\s\S]*?\*\//g, '').length);
};

// Declaration pins that a built element's cascaded value can judge are driven through the harness
// element + cssCascade (the DS339 hud-widgets / DS344 living-plate / DS352 touch-controls pattern):
// the element must stand in its real ancestors and state for the value to read, and a @media block's
// rules are sliced into a sheet of their own (after the base sheet, as the cascade resolves them)
// where the pin is about that layout. What stays a pin says so where it stands: sheet-wide censuses,
// rules under :root[data-input='touch'] / ::before / ::after / @container (the cascade helper never
// matches those), and shipped text files (the phosphor licence, the dispose order in panelLoadout.js).
const loadoutText = css('client/src/ui/shell/loadout.css');
const loadoutRules = parseSheet(loadoutText);
const hudPanelsRules = parseSheet(css('client/src/ui/hud/hudPanels.css'));
/** Ancestor chain (root first) of a harness node, as cssCascade nodes. */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean) });
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);
/** The base sheet plus the rules inside the first `@media <condition>` block (a held screen). */
function mediaRules(condition) {
  const at = loadoutText.indexOf(`@media ${condition}`);
  assert.ok(at >= 0, `a ${condition} block`);
  const open = loadoutText.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < loadoutText.length; i++) {
    if (loadoutText[i] === '{') depth++;
    else if (loadoutText[i] === '}' && --depth === 0) return [...loadoutRules, ...parseSheet(loadoutText.slice(open + 1, i))];
  }
  throw new Error(`unclosed ${condition} block`);
}

const KIT = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };

/**
 * The panel open, keys.js listening. Default: a fresh guest at level 1 on a server without sign-in
 * (the live game today), the default kit in use.
 */
async function withBoard({ profile = { kind: 'guest', level: 1 }, config = { google: '', support: '' }, loadout: start = KIT, inMatch = false, state = 'menu', models = null, characters = null, alive = true, phase = PHASE.LIVE, offline = false } = {}, fn) {
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  let loadout = { ...start };
  events.on(EV.UI_SET_LOADOUT, (p) => {
    sent.push([EV.UI_SET_LOADOUT, p.loadout]);
    loadout = p.loadout;
    events.emit(EV.LOADOUT_CHANGED, { loadout, pending: inMatch });
  });
  for (const ev of [EV.UI_EQUIP, EV.UI_SAVE_LOADOUT]) events.on(ev, (p) => sent.push([ev, p]));
  const sounds = [];
  events.on(EV.UI_SOUND, (p) => sounds.push(p));
  const prof = profile === null ? null : mod.fixtures.makeProfile(profile);
  /** The spawn swap window's ms left, as game.getSpawnSwap() says it (a test moves it with `setSwap`). */
  let swap = 0;
  const ctx = {
    events,
    settings: { get: () => undefined },
    game: { getLoadout: () => loadout, getProfile: () => prof, getAccountConfig: () => config, getLocalView: () => ({ active: inMatch, alive }), getPhase: () => (inMatch ? phase : -1), getSpawnSwap: () => swap },
    session: { offline },
    app: { isInMatch: () => inMatch, getState: () => state },
    engine: { getQuality: () => null },
    weaponModels: models,
    characters,
    debug: { reportError() {} },
  };
  let closed = 0;
  const slots = mod.model.createSlotModel();
  slots.sync(prof, loadout);
  const panel = mod.loadout.createLoadoutPanel(ctx, {
    closePanel: (byUser) => {
      closed++;
      sent.push(['close', byUser]);
    },
    closeAll: (byUser) => {
      closed++;
      sent.push(['closeAll', byUser]);
    },
    loadoutSlots: slots,
  });
  dom.doc.body.append(panel.el);
  const keys = mod.keys.createKeys({ roots: [panel.el], scope: () => panel.el, onEscape: () => panel.onEscape?.() || false, onMove() {} });
  keys.setActive(true);
  const q = (sel) => panel.el.querySelector(sel);
  const qa = (sel) => [...panel.el.querySelectorAll(sel)];
  try {
    panel.show();
    panel.focusTarget().focus();
    // A change made elsewhere (the server's echo, another device): the game's kit first, then the event.
    const setKit = (l) => {
      loadout = { ...l };
      events.emit(EV.LOADOUT_CHANGED, { loadout, pending: false });
    };
    const setSwap = (ms) => {
      swap = ms;
    };
    await fn({ dom, panel, sent, sounds, q, qa, events, setKit, setSwap, closed: () => closed, loadout: () => loadout, profile: prof });
  } finally {
    keys.dispose();
    panel.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const card = (q, id) => q(`.sh-card[data-id="${id}"]`);

test('arsenal: every choice is a picture card on one screen: eight primaries, three sidearms, two tacticals; the frag and the knife as Always tiles', opts, async () => {
  await withBoard({}, async ({ q, qa }) => {
    const primaries = qa('.sh-arsenal__row[data-row="primary"] .sh-card');
    assert.deepEqual(primaries.map((c) => c.dataset.id), [...PRIMARY_IDS]);
    assert.deepEqual(primaries.map((c) => textOf(c.querySelector('.sh-card__sub'))), ['Assault', 'Marksman', 'CQB', 'Breacher', 'Recon', 'Support', 'Precision', 'Sweeper'], 'the role is each card\'s subtitle');
    assert.equal(textOf(card(q, 'longbow').querySelector('.sh-card__class')), 'Sniper rifle', 'the class in small caps (CSS), on the card, no hover needed');
    assert.equal(textOf(card(q, 'longbow').querySelector('.sh-card__short')), 'Sniper', 'and short, for the narrow card of a phone');
    assert.equal(textOf(card(q, 'longbow').querySelector('.sh-card__name')), 'Longbow .338');
    for (const c of primaries) assert.equal(c.querySelector('img.sh-card__img').getAttribute('src'), `./art/arsenal/${c.dataset.id}.webp`, 'an engine-baked picture');
    assert.deepEqual(qa('.sh-arsenal__group[data-group="secondary"] .sh-card').map((c) => c.dataset.id), [...SECONDARY_IDS]);
    assert.deepEqual(qa('.sh-arsenal__group[data-group="tactical"] .sh-card').map((c) => c.dataset.id), [...TACTICAL_IDS]);
    for (const id of [...SECONDARY_IDS, ...TACTICAL_IDS]) assert.equal(card(q, id).querySelector('img.sh-card__img').getAttribute('src'), `./art/arsenal/${id}.webp`, `${id}: an engine-baked render, not an icon`);
    const tiles = qa('.sh-arsenal__group[data-group="always"] .sh-always');
    assert.deepEqual(tiles.map((t) => textOf(t.querySelector('.sh-always__name'))), ['Frag ×1', 'Knife']);
    for (const t of tiles) {
      assert.notEqual(t.tagName, 'BUTTON', 'not a choice');
      assert.equal(t.querySelector('img.sh-always__img').getAttribute('src'), `./art/arsenal/${t.dataset.id}.webp`, 'an engine-baked render');
      // Carried by everyone, not locked: no padlock, nothing to press (a lock read as "locked").
      assert.equal(t.querySelector('.sh-always__lock, .ph-lock-simple, svg'), null, 'no lock');
      assert.equal(t.querySelector('button'), null, 'nothing to press');
      assert.equal(t.tabIndex < 0, true, 'not a focus stop');
    }
    assert.deepEqual(qa('.sh-arsenal__label').map(textOf), ['Primary', 'Sidearm', 'Tactical', 'Always']);
  });
});

test('arsenal: every glyph is a Phosphor icon (one family, one weight); no hand-drawn icon on the board', opts, async () => {
  await withBoard({}, async ({ panel }) => {
    const svgs = [...panel.el.querySelectorAll('svg')];
    assert.ok(svgs.length > 0);
    // The recoil-pattern chart is data, not a glyph: the one non-Phosphor svg, and only inside
    // its .sh-arsenal__pattern cell — a hand-drawn glyph cannot escape the family check by
    // borrowing the chart's class name elsewhere on the board.
    const chartSvgs = [...panel.el.querySelectorAll('.sh-arsenal__pattern svg')];
    assert.equal(chartSvgs.length, 1, 'exactly one chart svg, in the pattern cell');
    for (const svg of svgs) {
      const isChart = chartSvgs.includes(svg) && svg.classList.contains('sh-arsenal__pattern-svg');
      assert.ok(svg.classList.contains('sh-ph') || isChart, svg.className);
    }
  });
  // One copy, where the build ships it (client/public is copied as is): licenses/phosphor.txt.
  // Kept as a pin: a shipped licence text has no element or seam that can judge its contents.
  const licence = readFileSync(new URL('../client/public/licenses/phosphor.txt', import.meta.url), 'utf8');
  assert.match(licence, /MIT License/);
  assert.match(licence, /Phosphor Icons/);
});

test('arsenal: what was cut stays cut (presets, the camo row, "Loadout slot", Done, Equipped / In use, the always-carried footer, key hints)', opts, async () => {
  await withBoard({}, async ({ panel }) => {
    const all = textOf(panel.el);
    for (const gone of ['Presets', 'Custom', 'Loadout slot', 'Done', 'Equipped', 'In use', 'Always carried', '[Esc]', 'Finish']) assert.equal(all.includes(gone), false, gone);
    // The old camo row stays cut: the one strip of swatches (its head says Camo since firstrun-2) is all there is.
    assert.equal(panel.el.querySelectorAll('.sh-arsenal__swatches').length, 1);
    assert.equal(all.split('Camo').length - 1, 1, 'Camo is said once, over the strip');
    assert.equal(panel.el.querySelectorAll('.sh-v3__foot').length, 0);
  });
});

test('arsenal: the kit in use is lit (accent frame and check), the page opens on it, the hero shows it with four bars and their real numbers', opts, async () => {
  await withBoard({}, async ({ dom, q, qa }) => {
    const on = qa('.sh-card.is-on').map((c) => c.dataset.id);
    assert.deepEqual(on, ['kr7', 'p9', 'flash']);
    for (const id of on) assert.equal(card(q, id).getAttribute('aria-pressed'), 'true');
    assert.equal(card(q, 'longbow').getAttribute('aria-pressed'), 'false');
    assert.equal(focusName(dom), 'kr7', 'the page opens on the primary in use');
    assert.equal(textOf(q('.sh-arsenal__name')), 'KR-7');
    assert.equal(textOf(q('.sh-arsenal__class')), 'Assault rifle · Mid range');
    assert.deepEqual(qa('.sh-bar').map((b) => textOf(b.querySelector('.sh-bar__label'))), ['Damage', 'Range', 'Fire rate', 'Mobility']);
    // Beside each bar its real number (the shared weapon data), never the bar's 0-100.
    const num = (b, sel) => textOf(b.querySelector(sel));
    assert.deepEqual(qa('.sh-bar').map((b) => num(b, '.sh-bar__value')), ['Body 30 · Head 45', '25 m', '720 RPM', '100%']);
    assert.deepEqual(qa('.sh-bar').map((b) => num(b, '.sh-bar__delta')), ['', '', '', ''], 'the gun in use: no difference');
    for (const [key, v] of Object.entries(WEAPONS.kr7.ui)) assert.equal(new RegExp(`\\b${v}\\b`).test(textOf(q('.sh-arsenal__bars'))), false, `no ${key} 0-100 (${v}) on the surface`);
    assert.equal(shown(q('.sh-arsenal__details')), false, 'the raw numbers wait behind DETAILS');
  });
});

test('arsenal: "use the sniper" is one click on the Longbow card: it equips and saves at once, the sidearm and tactical untouched, the page stays', opts, async () => {
  await withBoard({}, async ({ dom, q, sent, sounds, closed }) => {
    dom.tap(card(q, 'longbow'));
    assert.deepEqual(sent, [[EV.UI_SET_LOADOUT, { primary: 'longbow', secondary: 'p9', tactical: 'flash' }]]);
    assert.ok(card(q, 'longbow').classList.contains('is-on'));
    assert.equal(card(q, 'kr7').classList.contains('is-on'), false);
    assert.equal(closed(), 0, 'no bounce back: the board stays');
    assert.deepEqual(sounds.filter((s) => s.id === 'equip'), [{ id: 'equip', item: 'longbow' }], 'the Longbow\'s own bolt');
    assert.equal(card(q, 'longbow').dataset.sound, 'none', 'no second, generic click sound');
    assert.ok(card(q, 'longbow').querySelector('.sh-card__frame').classList.contains('is-drawing'), 'the accent frame draws on');
    assert.equal(textOf(q('.sh-arsenal__name')), 'Longbow .338');
    // A sidearm and a tactical change only their own slot.
    dom.tap(card(q, 'judge'));
    dom.tap(card(q, 'smoke'));
    assert.deepEqual(sent.slice(1), [[EV.UI_SET_LOADOUT, { primary: 'longbow', secondary: 'judge', tactical: 'flash' }], [EV.UI_SET_LOADOUT, { primary: 'longbow', secondary: 'judge', tactical: 'smoke' }]]);
    // The card in use again: nothing to change, nothing sent.
    dom.tap(card(q, 'smoke'));
    assert.equal(sent.length, 3);
  });
});

test('arsenal: hover (a mouse) and focus preview without equipping: the hero and the bars show the gain and the loss against the one in use', opts, async () => {
  await withBoard({}, async ({ dom, q, qa, sent }) => {
    card(q, 'longbow').fire('pointerenter', { pointerType: 'mouse' });
    assert.equal(textOf(q('.sh-arsenal__name')), 'Longbow .338');
    const damage = qa('.sh-bar').find((b) => b.dataset.stat === 'damage');
    const rate = qa('.sh-bar').find((b) => b.dataset.stat === 'fireRate');
    assert.equal(damage.dataset.gain, '0.45');
    assert.equal(rate.dataset.loss, '0.60');
    // The numbers too: the Longbow's own, and the difference in green / red.
    const delta = (b) => b.querySelector('.sh-bar__delta');
    assert.equal(textOf(damage.querySelector('.sh-bar__value')), 'Body 110 · Head 220');
    assert.deepEqual([textOf(delta(damage)), delta(damage).dataset.sign], ['+80', 'gain']);
    assert.deepEqual([textOf(delta(rate)), delta(rate).dataset.sign], ['\u2212675 RPM', 'loss']);
    card(q, 'longbow').fire('pointerleave', { pointerType: 'mouse' });
    assert.equal(textOf(q('.sh-arsenal__name')), 'KR-7', 'leaving puts the one in use back');
    assert.equal(damage.dataset.gain, '0.00');
    assert.deepEqual([textOf(delta(damage)), delta(damage).dataset.sign], ['', '']);
    assert.equal(textOf(damage.querySelector('.sh-bar__value')), 'Body 30 · Head 45');
    // A finger has no hover: a touch pointer previews nothing (a tap equips).
    card(q, 'hammer').fire('pointerenter', { pointerType: 'touch' });
    assert.equal(textOf(q('.sh-arsenal__name')), 'KR-7');
    // The keys: Right walks the primaries, each previewed.
    dom.press('ArrowRight');
    assert.equal(focusName(dom), 'warden');
    assert.equal(textOf(q('.sh-arsenal__name')), 'Warden-H');
    assert.deepEqual(sent, [], 'previewing never equips');
    // A sidearm previews against the sidearm in use.
    card(q, 'judge').focus();
    assert.equal(textOf(q('.sh-arsenal__name')), 'Judge .44');
    assert.equal(qa('.sh-bar').find((b) => b.dataset.stat === 'damage').dataset.gain, ((WEAPONS.judge.ui.damage - WEAPONS.p9.ui.damage) / 100).toFixed(2));
  });
});

test('arsenal keys: arrows walk the grid (rows of unequal length), Enter and pad A equip, 1 / 2 / 3 switch tabs, Esc (pad B) goes back', opts, async () => {
  const profile = { level: 16, equipped: { camo: 'arctic', card: 'card_dusk', title: 't_vanguard' } };
  await withBoard({ profile, config: { google: 'g', support: '' } }, async ({ dom, panel, q, sent }) => {
    dom.press('ArrowLeft');
    assert.equal(focusName(dom), 'kr7', 'the row stops at its first card');
    for (let i = 0; i < 7; i++) dom.pad('ArrowRight');
    assert.equal(focusName(dom), 'cinder', 'and at its last');
    dom.pad('ArrowDown');
    assert.ok(['smoke', 'flash'].includes(focusName(dom)), `down from the Meridian lands under it (${focusName(dom)})`);
    dom.press('ArrowUp');
    assert.ok(PRIMARY_IDS.includes(focusName(dom)), 'and back up');
    card(q, 'longbow').focus();
    dom.press('Enter');
    assert.deepEqual(sent.at(-1), [EV.UI_SET_LOADOUT, { primary: 'longbow', secondary: 'p9', tactical: 'flash' }]);
    card(q, 'hammer').focus();
    dom.padA();
    assert.equal(sent.at(-1)[1].primary, 'hammer');
    // Slot 2 holds the fixture's saved Recon kit: 2 puts it in use.
    const before = sent.length;
    dom.press('2');
    assert.deepEqual(sent.slice(before).filter(([ev]) => ev === EV.UI_SET_LOADOUT).map(([, l]) => l.primary), ['longbow']);
    assert.equal(q('.sh-tab[data-slot="1"]').getAttribute('aria-selected'), 'true');
    assert.equal(panel.onEscape(), false, 'Esc is the shell\'s: it closes the page');
  });
});

test('arsenal tabs: a fresh player sees one live tab and two locked ones (lock, "Level 5" / "Level 15"); a press on a locked one says when it opens and changes nothing', opts, async () => {
  await withBoard({}, async ({ dom, q, qa, sent }) => {
    const tabs = qa('.sh-tab');
    assert.equal(tabs.length, 3);
    assert.deepEqual(tabs.map((t) => textOf(t.querySelector('.sh-tab__num'))), ['1', '2', '3']);
    assert.deepEqual(tabs.map((t) => textOf(t.querySelector('.sh-tab__name'))), ['KR-7', 'Locked', 'Locked'], 'the number and its primary; a shut tab names no gun');
    assert.equal(tabs[0].getAttribute('aria-label'), 'Loadout 1 · KR-7');
    assert.equal(qa('.sh-tab__role').length, 0, 'no role names');
    assert.deepEqual(tabs.map((t) => t.querySelector('img.sh-tab__img').getAttribute('src')), ['./art/arsenal/kr7.webp', './art/arsenal/vesper.webp', './art/arsenal/longbow.webp']);
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true', 'the selected tab is the kit you take into the match');
    assert.deepEqual(tabs.map((t) => t.getAttribute('aria-disabled')), ['false', 'true', 'true']);
    assert.deepEqual(tabs.slice(1).map((t) => textOf(t.querySelector('.sh-tab__tag'))), ['Level 5', 'Level 15']);
    assert.ok(tabs[1].querySelector('.sh-tab__lock'), 'a lock');
    dom.tap(tabs[2]);
    assert.equal(textOf(q('.sh-arsenal__note')), 'Unlocks at level 15');
    dom.press('2');
    assert.equal(textOf(q('.sh-arsenal__note')), 'Unlocks at level 5');
    assert.deepEqual(sent, [], 'nothing changes');
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
  });
});

test('arsenal tabs: an account switches slots; an empty slot puts its default in use (3 Recon) and saves it there', opts, async () => {
  const profile = { level: 16, equipped: { camo: 'arctic', card: 'card_dusk', title: 't_vanguard' } };
  await withBoard({ profile, config: { google: 'g', support: '' } }, async ({ dom, q, sent, profile: prof }) => {
    prof.loadouts = [prof.loadouts[0]];
    dom.tap(q('.sh-tab[data-slot="2"]'));
    assert.deepEqual(sent.filter(([ev]) => ev === EV.UI_SET_LOADOUT).map(([, l]) => l), [{ ...LOADOUT_SLOT_DEFAULTS[2] }]);
    assert.ok(card(q, 'longbow').classList.contains('is-on'));
    assert.equal(textOf(q('.sh-tab[data-slot="2"] .sh-tab__name')), 'Longbow .338');
  });
});

test('arsenal finish: level 1 starts on Stock, Browse camo opens twelve swatches with locks and levels', opts, async () => {
  await withBoard({}, async ({ dom, q, qa }) => {
    const browse = q('.sh-arsenal__browse');
    assert.ok(shown(browse));
    assert.match(textOf(browse), /Browse camo/);
    assert.equal(browse.getAttribute('aria-expanded'), 'false');
    assert.equal(textOf(q('.sh-arsenal__finishname')), 'Stock');
    assert.ok(!shown(q('.sh-arsenal__swatches')));
    dom.pad('ArrowUp');
    dom.pad('ArrowRight');
    assert.equal(dom.doc.activeElement, browse);
    dom.padA();
    assert.equal(browse.getAttribute('aria-expanded'), 'true');
    assert.ok(shown(q('.sh-arsenal__swatches')));
    assert.equal(dom.doc.activeElement, q('.sh-sw[data-id="stock"]'));
    // firstrun-2: a camo is a camo wherever a player reads it ("finish" was jargon, and RISE's finish is a kill).
    assert.equal(textOf(q('.sh-arsenal__finishhead')), 'Camo · All weapons');
    assert.equal(q('.sh-arsenal__finish').getAttribute('aria-label'), 'Camo');
    const sw = qa('.sh-sw');
    assert.equal(sw.length, 12);
    assert.equal(sw[0].dataset.id, 'stock');
    assert.equal(sw[0].dataset.state, 'equipped');
    assert.ok(sw[0].querySelector('.sh-sw__mark--check'), 'framed with a check');
    for (const s of sw.slice(1)) {
      assert.equal(s.dataset.state, 'locked', s.dataset.id);
      assert.ok(s.querySelector('.sh-sw__mark--lock'), `${s.dataset.id}: a lock`);
      assert.match(textOf(s.querySelector('.sh-sw__tag')), /^\d+$/, `${s.dataset.id}: its level under it, no hover needed`);
      assert.equal(s.getAttribute('aria-disabled'), 'true');
      assert.equal(s.tagName, 'BUTTON', 'it still takes a press (and the focus)');
      assert.match(s.querySelector('img').getAttribute('src'), /^\.\/art\/arsenal\/finish-[a-z]+\.webp$/);
    }
    assert.equal(textOf(q('.sh-arsenal__finishcap')), '', 'no sign-in on this server: nothing to say');
  });
});

test('arsenal finish: a press on a locked swatch tries it on the gun and says "Unlocks at level N" right there; it never equips; the try-on ends with the page', opts, async () => {
  const builds = [];
  const models = { buildWeaponModel: (id, o) => (builds.push([id, o.camo]), null), buildEquipmentModel: () => null };
  await withBoard({ models }, async ({ dom, panel, q, sent }) => {
    builds.length = 0;
    const browse = q('.sh-arsenal__browse');
    dom.tap(browse);
    dom.tap(q('.sh-sw[data-id="cobalt"]'));
    assert.deepEqual(sent, [], 'never equips');
    assert.equal(textOf(q('.sh-arsenal__finishnote')), 'Cobalt: Unlocks at level 24');
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'cobalt', 'the gun wears it to try');
    assert.deepEqual(builds.at(-1), ['kr7', 'cobalt']);
    dom.tap(browse);
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'stock');
    assert.equal(textOf(q('.sh-arsenal__finishnote')), '');
    assert.equal(dom.doc.activeElement, browse);
    assert.deepEqual(sent, []);
    dom.press('Enter');
    dom.tap(q('.sh-sw[data-id="cobalt"]'));
    panel.hide();
    panel.show();
    assert.equal(browse.getAttribute('aria-expanded'), 'false');
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'stock', 'not remembered');
  });
});

test('arsenal finish: an account presses an owned swatch: it is equipped for every weapon (UI_EQUIP) and the gun wears it at once', opts, async () => {
  const profile = { level: 16, equipped: { camo: 'arctic', card: 'card_dusk', title: 't_vanguard' } };
  await withBoard({ profile, config: { google: 'g', support: '' } }, async ({ dom, q, sent }) => {
    assert.equal(q('.sh-sw[data-id="arctic"]').dataset.state, 'equipped');
    assert.ok(shown(q('.sh-arsenal__swatches')), 'owned choices are one click away');
    assert.equal(textOf(q('.sh-arsenal__finishcap')), '');
    dom.tap(q('.sh-sw[data-id="slate"]'));
    assert.deepEqual(sent, [[EV.UI_EQUIP, { kind: 'camo', id: 'slate' }]]);
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'slate');
    dom.tap(q('.sh-sw[data-id="ember"]'));
    assert.equal(sent.length, 1, 'locked at level 16');
    assert.equal(textOf(q('.sh-arsenal__finishnote')), 'Ember: Unlocks at level 32');
  });
});

test('arsenal finish: a guest wears a finish its level unlocked with one click, as an account does; sign-in, where it is set up, is one quiet line', opts, async () => {
  await withBoard({ profile: { kind: 'guest', level: 6 }, config: { google: '', support: '' } }, async ({ dom, q, sent }) => {
    const sand = q('.sh-sw[data-id="sand"]');
    assert.equal(sand.dataset.state, 'owned');
    assert.equal(sand.getAttribute('aria-disabled'), 'false');
    dom.tap(sand);
    assert.deepEqual(sent, [[EV.UI_EQUIP, { kind: 'camo', id: 'sand' }]]);
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'sand', 'the gun wears it at once');
    assert.equal(textOf(q('.sh-arsenal__finishcap')), '');
    assert.doesNotMatch(textOf(q('.sh-arsenal__finish')), /account/);
  });
  await withBoard({ profile: { kind: 'guest', level: 6, equipped: { camo: 'olive', card: 'card_basic', title: '' } }, config: { google: 'g', support: '' } }, async ({ q }) => {
    assert.equal(textOf(q('.sh-arsenal__finishcap')), 'Sign in to keep your progress on any device');
    assert.equal(q('.sh-sw[data-id="olive"]').dataset.state, 'equipped');
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'olive', 'the gun of a guest wears its finish');
  });
});

test('arsenal tabs: a guest at level 6 switches to its second loadout like an account (its default, CQB, then saved on its row)', opts, async () => {
  await withBoard({ profile: { kind: 'guest', level: 6 }, config: { google: '', support: '' } }, async ({ dom, q, sent }) => {
    const two = q('.sh-tab[data-slot="1"]');
    assert.equal(two.getAttribute('aria-disabled'), 'false');
    dom.tap(two);
    assert.deepEqual(sent.filter(([ev]) => ev === EV.UI_SET_LOADOUT).map(([, l]) => l.primary), ['vesper']);
    assert.equal(two.getAttribute('aria-selected'), 'true');
    assert.equal(q('.sh-tab[data-slot="2"]').getAttribute('aria-disabled'), 'true', 'the third opens at level 15');
  });
});

test('arsenal: DETAILS shows the rest of the numbers in place of the bars, closed by default and on every visit', opts, async () => {
  await withBoard({}, async ({ dom, panel, q }) => {
    const btn = q('.sh-arsenal__detailsbtn');
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    dom.tap(btn);
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.ok(shown(q('.sh-arsenal__details')));
    assert.equal(shown(q('.sh-arsenal__bars')), false, 'in place of the bars');
    const rows = Object.fromEntries([...q('.sh-arsenal__details').querySelectorAll('.sh-arsenal__detail')].map((r) => [textOf(r.querySelector('dt')), textOf(r.querySelector('dd'))]));
    assert.deepEqual(Object.keys(rows), ['Magazine', 'Falloff', 'Aim time', 'Reload', 'Recoil'], 'what the bars do not say');
    assert.equal(rows.Falloff, '30 → 22 by 60 m');
    panel.hide();
    panel.show();
    assert.equal(q('.sh-arsenal__detailsbtn').getAttribute('aria-expanded'), 'false', 'not remembered');
  });
});

test('arsenal: DETAILS previews the recoil pattern — origin plus one point a shot, gone for a tactical', opts, async () => {
  await withBoard({}, async ({ dom, q }) => {
    const btn = q('.sh-arsenal__detailsbtn');
    dom.tap(btn);
    const pattern = q('.sh-arsenal__pattern');
    assert.ok(pattern, 'the pattern preview exists');
    assert.ok(shown(pattern), 'it shows with DETAILS open');
    const line = pattern.querySelector('.sh-arsenal__pattern-line');
    assert.ok(line, 'the trace line exists');
    const points = String(line.getAttribute('points')).trim().split(/\s+/).filter(Boolean);
    assert.equal(points.length, 17, 'origin plus the KR-7 burst of sixteen');
    const chart = pattern.querySelector('svg');
    const [, , width, height] = chart.getAttribute('viewBox').split(' ').map(Number);
    for (const pt of points) {
      const [x, y] = pt.split(',').map(Number);
      assert.ok(x >= 0 && x <= width && y >= 0 && y <= height, `${pt} inside the chart box`);
    }
    assert.equal(textOf(pattern.querySelector('.sh-arsenal__pattern-label')), 'Recoil pattern');
    const caption = () => Array.from(q('.sh-arsenal__pattern-caption').children, textOf);
    assert.deepEqual(caption(), ['16 shots', 'Hip fire']);
    card(q, 'longbow').fire('pointerenter', { pointerType: 'mouse' });
    assert.deepEqual(caption(), ['First shot', 'Hip fire'], 'the bolt-action rifle has a single-shot preview');
    assert.equal(q('.sh-arsenal__pattern-line').getAttribute('points').trim().split(/\s+/).length, 2);
    // A tactical bursts nothing: hovering one clears the preview, the details stay open.
    card(q, 'smoke').fire('pointerenter', { pointerType: 'mouse' });
    assert.match(textOf(q('.sh-arsenal__name')), /Smoke/);
    assert.equal(q('.sh-arsenal__pattern'), null, 'no pattern for a tactical');
    assert.ok(shown(q('.sh-arsenal__details')), 'the details stay open');
  });
});

test('arsenal: ‹ HOME is a real back button; over a room it says Room; in a match Back', opts, async () => {
  await withBoard({}, async ({ dom, q, closed }) => {
    assert.equal(textOf(q('.sh-arsenal__back')), 'Home');
    dom.tap(q('.sh-arsenal__back'));
    assert.equal(closed(), 1);
  });
  await withBoard({ state: 'lobby' }, async ({ q }) => assert.equal(textOf(q('.sh-arsenal__back')), 'Room'));
  await withBoard({ inMatch: true, state: 'live' }, async ({ q }) => assert.equal(textOf(q('.sh-arsenal__back')), 'Back'));
});

test('arsenal in a match: the same board without the 3D gun and the finish strip, and "Applies at next spawn"', opts, async () => {
  await withBoard({ inMatch: true, state: 'live' }, async ({ dom, panel, q, sent }) => {
    assert.ok(panel.el.classList.contains('sh-arsenal--match'));
    assert.equal(shown(q('.sh-arsenal__stage')), false);
    assert.equal(shown(q('.sh-arsenal__finish')), false);
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies at next spawn');
    dom.tap(card(q, 'vesper'));
    assert.deepEqual(sent, [[EV.UI_SET_LOADOUT, { primary: 'vesper', secondary: 'p9', tactical: 'flash' }]]);
    assert.ok(card(q, 'vesper').classList.contains('is-on'));
  });
});

test('arsenal in the spawn swap window: "Applies now · 4" counting down; a pick closes every panel by the click (the gun is in the hands); the line flips when the window closes', opts, async () => {
  await withBoard({ inMatch: true, state: 'live' }, async ({ dom, panel, q, sent, setSwap }) => {
    setSwap(3400);
    panel.show();
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies now · 4');
    setSwap(2900);
    panel.update(0.016);
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies now · 3', 'it follows the window while the board is up');
    dom.tap(card(q, 'longbow'));
    assert.deepEqual(sent.map(([k]) => k), [EV.UI_SET_LOADOUT, 'closeAll'], 'the pick first, then every panel closes (from the Pause too)');
    assert.equal(sent[1][1], true, 'closed by the player: the click takes the mouse back');
  });
  await withBoard({ inMatch: true, state: 'live' }, async ({ dom, panel, q, sent, setSwap }) => {
    setSwap(1200);
    panel.show();
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies now · 2');
    // The window runs out (or a shot, or damage) while the board is up: the line says so, and a pick waits.
    setSwap(0);
    panel.update(0.016);
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies at next spawn');
    dom.tap(card(q, 'vesper'));
    assert.deepEqual(sent.map(([k]) => k), [EV.UI_SET_LOADOUT], 'next life: the board stays');
  });
});

test('arsenal over the pre-round and in Training: "Applies now" (the living player is re-equipped at once), and a pick stays on the board', opts, async () => {
  await withBoard({ inMatch: true, state: 'preround', phase: PHASE.PREROUND }, async ({ dom, q, sent }) => {
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies now');
    dom.tap(card(q, 'longbow'));
    assert.deepEqual(sent.map(([k]) => k), [EV.UI_SET_LOADOUT]);
  });
  await withBoard({ inMatch: true, state: 'live', offline: true }, async ({ q }) => {
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies now');
  });
  await withBoard({ inMatch: true, state: 'live', alive: false }, async ({ q, setSwap, panel }) => {
    setSwap(3000);
    panel.update(0.016);
    assert.equal(textOf(q('.sh-arsenal__note')), 'Pick a weapon to respawn with it', 'dead comes first');
  });
});

test('boardPick: dead, the spawn swap window, the pre-round and Training, else the next spawn', opts, () => {
  const at = (o) => mod.model.boardPick({ dead: false, phase: PHASE.LIVE, offline: false, swapLeft: 0, ...o });
  assert.equal(at({ dead: true, swapLeft: 3000 }), 'dead');
  assert.equal(at({ swapLeft: 3000 }), 'swap');
  assert.equal(at({ swapLeft: 3000, offline: true }), 'swap');
  assert.equal(at({}), 'next');
  assert.equal(at({ phase: PHASE.PREROUND }), 'now');
  assert.equal(at({ phase: PHASE.PREROUND, swapLeft: 3000 }), 'now', 'the pre-round keeps its own rule');
  assert.equal(at({ offline: true }), 'now');
});

test('arsenal: a change made elsewhere (the server, another slot) relights the cards', opts, async () => {
  await withBoard({}, async ({ q, setKit }) => {
    setKit({ primary: 'bulwark', secondary: 'judge', tactical: 'smoke' });
    assert.ok(card(q, 'bulwark').classList.contains('is-on'));
    assert.ok(card(q, 'judge').classList.contains('is-on'));
    assert.ok(card(q, 'smoke').classList.contains('is-on'));
  });
});

test('arsenal preview: the stage is draggable with a quiet "Drag to rotate" hint, a grab cursor and touch-action pan-y; an empty stage takes no pointer', opts, async () => {
  await withBoard({}, async ({ q }) => {
    const stage = q('.sh-arsenal__stage');
    const hint = stage.querySelector('.sh-arsenal__hint');
    assert.ok(hint, 'the hint lives inside the stage');
    assert.equal(textOf(hint), 'Drag to rotate');
    assert.equal(cssOn(loadoutRules, stage, 'pointer-events'), 'auto', 'the stage receives the pointer');
    assert.equal(cssOn(loadoutRules, stage, 'touch-action'), 'pan-y', 'a touch drag keeps vertical page scroll');
    assert.equal(cssOn(loadoutRules, stage, 'cursor'), 'grab');
    assert.equal(cssOn(loadoutRules, stage, 'user-select'), 'none');
    stage.classList.add('is-dragging');
    assert.equal(cssOn(loadoutRules, stage, 'cursor'), 'grabbing');
    stage.classList.remove('is-dragging');
    stage.classList.add('is-empty');
    assert.equal(cssOn(loadoutRules, stage, 'pointer-events'), 'none');
    assert.equal(cssOn(loadoutRules, stage, 'cursor'), 'default');
    assert.equal(cssOn(loadoutRules, hint, 'display'), 'none', 'no hint on an empty stage');
    stage.classList.remove('is-empty');
    assert.equal(cssOn(loadoutRules, hint, 'pointer-events'), 'none');
    assert.equal(cssOn(loadoutRules, hint, 'font-size'), 'var(--bl-size-label)', 'existing label type token');
    assert.equal(cssOn(loadoutRules, hint, 'color'), 'var(--sh-v-ink-3)', 'existing quiet ink, never an accent tile');
    assert.equal(cssOn(loadoutRules, hint, 'border-radius'), '', 'no plate');
    assert.equal(cssOn(loadoutRules, hint, 'backdrop-filter'), '', 'no glass');
  });
});

test('arsenal sheet: no plates, no glass, square corners; four type sizes; motion is transform and opacity only; phone layouts', opts, async () => {
  // Kept as a pin: sheet-wide censuses (no glass, no accent tiles, square corners on every rule,
  // four type sizes across two sheets, transitions and keyframes moving by nothing but transform
  // and opacity) have no per-element value a cascaded read could judge. The snap-scroll below is
  // judged on the built strip instead.
  const sheet = css('client/src/ui/shell/loadout.css');
  assert.doesNotMatch(sheet, /backdrop-filter/);
  assert.doesNotMatch(sheet, /--bl-color-(accent|tile|cta)\b/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0', 'no rounded plates');
  const sizes = new Set([...(sheet + columnSlice()).matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.ok(sizes.size <= 4, [...sizes].join(', '));
  for (const m of sheet.matchAll(/transition:\s*([^;]+);/g)) for (const part of m[1].split(',')) assert.match(part.trim(), /^(opacity|transform|color|border-color|outline-color|background-color|none)\b/, part);
  for (const m of sheet.matchAll(/@keyframes [\w-]+\s*\{([\s\S]*?\}\s*)\}/g)) assert.doesNotMatch(m[1], /\b(width|height|left|top|right|bottom|margin|padding)\s*:/, 'keyframes move by transform');
  assert.match(sheet, /@media[^{]*max-height:\s*600px/, 'a phone held sideways: the split board');
  assert.match(sheet, /@media[^{]*max-width:\s*760px/, 'a phone held upright: the stacked board');
  await withBoard({}, async ({ q }) => {
    const cards = q('.sh-arsenal__row[data-row="primary"] .sh-arsenal__cards');
    assert.ok(cards, 'the primaries strip');
    const chain = chainOf(cards);
    chain.find((n) => n.classes.includes('sh-arsenal__row')).attrs = { 'data-row': 'primary' };
    assert.equal(computed(mediaRules('(max-width: 760px) and (min-height: 601px)'), chain, 'scroll-snap-type'), 'x mandatory', 'the primaries snap-scroll on a phone held upright');
  });
});

test('arsenal sheet: under a finger HOME, DETAILS, BROWSE, the tabs and a swatch are 44 u, and a 44-wide swatch always fits', opts, async () => {
  const sheet = loadoutText;
  // Kept as pins: the touch floors hang off :root[data-input='touch'], which the cascade helper
  // never matches (a state it cannot have), so they are read off the parsed declarations; the
  // desktop heights and the two phone layouts below are judged on the built controls instead.
  // Every touch rule, as the selectors of its list and its declarations.
  const touch = [...sheet.matchAll(/:root\[data-input='touch'\]([^{]*)\{([^}]*)\}/g)]
    .map(([, sels, decls]) => [sels.split(',').map((s) => s.trim().replace(/^:root\[data-input='touch'\]\s*/, '')), decls]);
  const touchDecls = (sel) => {
    const hit = touch.find(([sels]) => sels.includes(sel));
    assert.ok(hit, `${sel} has a touch rule`);
    return hit[1];
  };
  for (const sel of ['.sh-arsenal__back', '.sh-arsenal__detailsbtn', '.sh-arsenal__browse', '.sh-tab']) {
    assert.match(touchDecls(sel), /min-height:\s*calc\(44 \* var\(--u\)\)/, `${sel}: a finger's 44 u`);
  }
  assert.match(touchDecls('.sh-sw'), /min-width:\s*calc\(44 \* var\(--u\)\)/, 'a swatch is 44 u wide under a finger');
  await withBoard({}, async ({ q }) => {
    // The dense desktop heights are still there: the floor raises them, it never replaces them.
    for (const [sel, height] of [['.sh-arsenal__back', 36], ['.sh-arsenal__detailsbtn', 26], ['.sh-arsenal__browse', 40], ['.sh-tab', 52]]) {
      assert.equal(cssOn(loadoutRules, q(sel), 'height'), `calc(${height} * var(--u))`, `${sel}: its desktop ${height} u`);
      assert.equal(cssOn(loadoutRules, q(sel), 'min-height'), '', `${sel}: no floor without a finger`);
    }
    // A 44-wide swatch always fits. Upright, the strip scrolls sideways: twelve of them (12 x 44 + 11 x 8
    // gaps = 616 u) are wider than a 412 px phone, so the last ones wait off the edge.
    const stripEl = q('.sh-arsenal__swatches');
    const upright = mediaRules('(max-width: 760px) and (min-height: 601px)');
    assert.equal(cssOn(upright, stripEl, 'display'), 'flex', 'the upright strip');
    assert.equal(cssOn(upright, stripEl, 'overflow-x'), 'auto', 'the upright strip scrolls: 616 u of swatches never fit a phone');
    // On its side the finishes are a twelve-column grid (under 44 a track below about 604 px of
    // width: 12 x 44 + 11 x 4 gaps + 2 x 16 edge); a finger refits it below instead.
    assert.equal(cssOn(mediaRules('(max-height: 600px)'), stripEl, 'grid-template-columns'), 'repeat(12, minmax(0, 1fr))', 'the side grid is twelve to a row');
  });
  // Kept as pins: only a finger refits it, only on its side — :root[data-input='touch'] inside a
  // @media block, which the cascade helper cannot resolve together.
  assert.match(sheet, /@media \(max-height: 600px\) \{\s*:root\[data-input='touch'\] \.sh-arsenal__swatches/, 'only a finger refits it, only on its side');
  assert.match(touchDecls('.sh-arsenal__swatches'), /repeat\(auto-fit, minmax\(calc\(44 \* var\(--u\)\), 1fr\)\)/, 'the tracks are never under 44 u');
});

test('arsenal sheet: a card too narrow for its class says the short word, never a cut one (the card asks its own width)', opts, async () => {
  await withBoard({}, async ({ q }) => {
    assert.equal(cssOn(loadoutRules, card(q, 'kr7'), 'container-type'), 'inline-size', 'the card is a container, so it can ask how wide it is');
  });
  // Kept as a pin: @container blocks are left out by the cascade helper, and the 10.05em threshold
  // is a measured width (tools/board-width-check.mjs) no cascaded read can judge.
  const sheet = loadoutText;
  const rule = sheet.match(/@container\s*\(max-width:\s*([\d.]+)em\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(rule, 'a rule for a card that cannot hold its class');
  // The class is the longest line on a card ("LIGHT MACHINE GUN" is 122.6 u at the label size) and the
  // room a card has for it is its content less the room the brass check keeps (18 u): 140.6 u of
  // content, which is 10.05 em at the card's 14 u type (measured, tools/board-width-check.mjs).
  assert.equal(Number(rule[1]), 10.05, 'the width a card needs to hold the longest class');
  assert.match(rule[2], /\.sh-card__class\s*\{\s*display:\s*none\s*;/, 'the full class gives way');
  assert.match(rule[2], /\.sh-card__short\s*\{\s*display:\s*block\s*;/, 'the short class takes its place');
});

test('arsenal sheet: the identity notch, one 45° cut on the top-left of every card, tab, button and badge (S 6, M 10, L 14), a brass tick in a selected one', opts, async () => {
  await withBoard({}, async ({ q, qa }) => {
    for (const [el, selector, size] of [
      [card(q, 'kr7'), '.sh-card', 14],
      [qa('.sh-always')[0], '.sh-always', 10],
      [q('.sh-arsenal__back'), '.sh-arsenal__back', 10],
      [q('.sh-tab'), '.sh-tab', 6],
      [q('.sh-arsenal__detailsbtn'), '.sh-arsenal__detailsbtn', 6],
      [q('.sh-sw__chip'), '.sh-sw__chip', 6],
    ]) assert.equal(cssOn(loadoutRules, el, '--notch'), `calc(${size} * var(--u))`, `${selector}: notch ${size}`);
  });
  // Kept as a pin: the cut and the brass tick live on ::before / ::after, which the cascade helper
  // never matches, so they are read off the parsed declarations.
  const sheet = loadoutText;
  // Every top-level rule's declarations, by each selector of its list (media queries left out).
  const top = sheet.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const decls = new Map();
  for (const m of top.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const sel of m[1].split(',')) decls.set(sel.trim(), `${decls.get(sel.trim()) || ''}${m[2]}`);
  const rule = (selector) => decls.get(selector) || '';
  for (const selector of ['.sh-card', '.sh-always', '.sh-arsenal__back', '.sh-tab', '.sh-arsenal__detailsbtn', '.sh-sw__chip']) {
    assert.match(rule(`${selector}::before`), /clip-path:\s*polygon\(var\(--notch\) 0, 100% 0, 100% 100%, 0 100%, 0 var\(--notch\)\)/, `${selector}: cut on its top-left corner`);
  }
  for (const selector of ['.sh-card.is-on::after', '.sh-tab.is-on::after', ".sh-sw[data-state='equipped'] .sh-sw__chip::after"]) {
    assert.match(rule(selector), /background:\s*var\(--sh-v-accent\)/, `${selector}: brass`);
    assert.match(rule(selector), /clip-path:\s*polygon\(0 0, 100% 0, 0 100%\)/, `${selector}: a tick in the notch`);
  }
});

test('the death card door to the board reads as a button at first sight: a framed, notched "Change loadout"', () => {
  const sheet = css('client/src/ui/hud/hudPanels.css');
  const door = [{ tag: 'div', classes: ['hud-death'] }, { tag: 'button', classes: ['hud-death__loadout'] }];
  assert.equal(computed(hudPanelsRules, door, '--notch'), 'calc(var(--hud-px) * 10)');
  // With the mouse captured (or a pad) it is a key prompt: no frame, no pointer, the key as every key
  // hint shows one, "[L] LOADOUT" (polish 1: one key style everywhere; no boxed cap).
  const prompt = [{ tag: 'div', classes: ['hud-death'] }, { tag: 'button', classes: ['hud-death__loadout', 'is-prompt'] }];
  assert.equal(computed(hudPanelsRules, prompt, 'pointer-events'), 'none');
  assert.equal(computed(hudPanelsRules, [...prompt, { tag: 'span', classes: ['hud-key'] }], 'border'), '', 'the key prompt carries no boxed cap');
  // Kept as a pin: the frame is a ::before layer, which the cascade helper never matches.
  const before = sheet.match(/\.hud-death__loadout::before\s*\{([^}]*)\}/);
  assert.ok(before, 'a frame layer');
  assert.match(before[1], /border:\s*1px solid var\(--edge\)/);
  assert.match(before[1], /clip-path:\s*polygon\(var\(--notch\) 0, 100% 0, 100% 100%, 0 100%, 0 var\(--notch\)\)/);
  assert.match(sheet, /\.hud-death__loadout\.is-prompt::before\s*\{[^}]*display:\s*none/);
});

test('arsenal while dead (the respawn held): a card goes out, then the board closes by the click (the spawn follows); a tab only switches; the line says so', opts, async () => {
  await withBoard({ inMatch: true, state: 'live', alive: false, profile: { kind: 'guest', level: 6 } }, async ({ dom, q, sent }) => {
    assert.equal(textOf(q('.sh-arsenal__note')), 'Pick a weapon to respawn with it');
    dom.tap(q('.sh-tab[data-slot="1"]'));
    assert.equal(sent.filter(([k]) => k === 'close').length, 0, 'a tab switches the kit; the board stays');
    sent.length = 0;
    dom.tap(card(q, 'longbow'));
    assert.deepEqual(sent.map(([k]) => k), [EV.UI_SET_LOADOUT, 'close'], 'the pick first, then the close');
    assert.equal(sent[1][1], true, 'closed by the player: the click takes the mouse back');
  });
  // Alive (the Pause, the pre-round): a pick stays on the board, as before.
  await withBoard({ inMatch: true, state: 'live', alive: true }, async ({ dom, q, sent }) => {
    assert.equal(textOf(q('.sh-arsenal__note')), 'Applies at next spawn');
    dom.tap(card(q, 'longbow'));
    assert.deepEqual(sent.map(([k]) => k), [EV.UI_SET_LOADOUT]);
  });
  // Home: no match, nothing closes.
  await withBoard({}, async ({ dom, q, sent }) => {
    dom.tap(card(q, 'longbow'));
    assert.equal(sent.filter(([k]) => k === 'close').length, 0);
  });
  // The shell's own closing of the board on a real respawn, when the pre-round goes live, and
  // closeScope's all-panels close while dead are covered behaviourally in tests/uishell-wiring.test.js.
});

/** A fake characters manager (the soldier preview's body): counts builds, weapon and camo changes and releases. */
function fakeCharacters({ throws = false } = {}) {
  const calls = { build: [], weapon: [], camo: [], disposed: 0 };
  const object = { userData: {}, name: 'soldier' };
  const animator = {
    setWeapon: (id) => calls.weapon.push(id),
    setCamo: (id) => calls.camo.push(id),
  };
  const characters = {
    buildSoldier(opts) {
      calls.build.push(opts);
      if (throws) throw new Error('no body');
      return { object, animator, dispose: () => calls.disposed++ };
    },
  };
  return { calls, object, characters };
}

test('arsenal preview: guns turn the one cached soldier, equipment keeps its model, and camo try-on reaches the soldier', opts, async () => {
  const chars = fakeCharacters();
  const models = {
    buildWeaponModel: (id, o) => {
      models.guns.push([id, o]);
      return { name: `gun:${id}` };
    },
    buildEquipmentModel: (id, o) => {
      models.gear.push([id, o]);
      return { name: `gear:${id}` };
    },
    guns: [],
    gear: [],
  };
  await withBoard({ characters: chars.characters, models }, async ({ dom, panel, q }) => {
    // The panel opens on the primary in use: the soldier is built lazily, once, on that first show.
    assert.equal(chars.calls.build.length, 1);
    assert.deepEqual(chars.calls.build[0], { team: TEAM.ALPHA, lod: 1, weaponId: 'kr7' });
    assert.deepEqual(chars.calls.weapon, ['kr7']);
    assert.deepEqual(chars.calls.camo, ['stock']);
    assert.deepEqual(models.guns, [], 'a gun previews on the soldier, not the gun-only model');
    // Hovering other guns changes the soldier's weapon; nothing builds again.
    card(q, 'longbow').fire('pointerenter', { pointerType: 'mouse' });
    card(q, 'judge').fire('pointerenter', { pointerType: 'mouse' });
    assert.equal(chars.calls.build.length, 1, 'one body for every gun hover');
    assert.deepEqual(chars.calls.weapon, ['kr7', 'longbow', 'judge']);
    assert.deepEqual(models.guns, []);
    // Equipment keeps the gun-only model path (equipment model, not the soldier).
    card(q, 'smoke').fire('pointerenter', { pointerType: 'mouse' });
    assert.deepEqual(models.gear, [['smoke', { lod: 0 }]]);
    assert.deepEqual(chars.calls.weapon, ['kr7', 'longbow', 'judge'], 'gear does not touch the soldier');
    // Try a locked camo on: the gun in the hero (the primary) wears it on the soldier too.
    card(q, 'smoke').fire('pointerleave', { pointerType: 'mouse' });
    dom.tap(q('.sh-arsenal__browse'));
    dom.tap(q('.sh-sw[data-id="cobalt"]'));
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'cobalt');
    assert.equal(chars.calls.camo.at(-1), 'cobalt', 'the soldier wears the camo tried on');
    assert.equal(chars.calls.weapon.at(-1), 'kr7');
    // Closing the camo strip drops the try-on: the soldier goes back to the worn camo, no new body.
    dom.tap(q('.sh-arsenal__browse'));
    assert.equal(q('.sh-arsenal__hero').dataset.finish, 'stock');
    assert.equal(chars.calls.camo.at(-1), 'stock');
    assert.equal(chars.calls.build.length, 1);
    // The cached soldier stays across hide/show and release; nothing builds again.
    const weaponsBefore = chars.calls.weapon.length;
    panel.hide();
    panel.show();
    panel.release();
    assert.equal(chars.calls.build.length, 1);
    assert.equal(chars.calls.weapon.length, weaponsBefore + 1, 'shown again on the same body');
    assert.equal(chars.calls.disposed, 0, 'not released until the panel is disposed');
    panel.dispose();
    assert.equal(chars.calls.disposed, 1);
    panel.dispose();
    assert.equal(chars.calls.disposed, 1, 'disposed exactly once');
  });
});

test('arsenal preview: without buildSoldier (or when it throws) guns fall back to the weapon model, and a throw is not retried', opts, async () => {
  const makeModels = () => ({
    guns: [],
    buildWeaponModel(id, o) {
      this.guns.push([id, o]);
      return { name: `gun:${id}` };
    },
    buildEquipmentModel: () => null,
  });
  // No characters manager at all (a test, a stripped boot): the gun-only model still shows, no throw.
  const absent = makeModels();
  await withBoard({ models: absent }, async ({ q }) => {
    card(q, 'longbow').fire('pointerenter', { pointerType: 'mouse' });
    assert.ok(absent.guns.some(([id, o]) => id === 'kr7' && o.camo === 'stock'));
    assert.ok(absent.guns.some(([id]) => id === 'longbow'));
  });
  // A manager whose buildSoldier throws: falls back to the gun-only model without throwing, and
  // remembers not to retry the body on every later hover.
  const chars = fakeCharacters({ throws: true });
  const broken = makeModels();
  await withBoard({ characters: chars.characters, models: broken }, async ({ dom, q }) => {
    assert.equal(chars.calls.build.length, 1, 'the failed build was tried once');
    card(q, 'longbow').fire('pointerenter', { pointerType: 'mouse' });
    card(q, 'longbow').fire('pointerleave', { pointerType: 'mouse' });
    card(q, 'judge').focus();
    dom.tap(q('.sh-arsenal__browse'));
    dom.tap(q('.sh-sw[data-id="cobalt"]'));
    assert.equal(chars.calls.build.length, 1, 'no retry on later hovers or camo changes');
    assert.ok(broken.guns.some(([id, o]) => id === 'longbow' && o.camo === 'stock'));
    assert.ok(broken.guns.some(([id, o]) => id === 'judge' && o.camo === 'stock'));
    assert.ok(broken.guns.some(([id, o]) => id === 'kr7' && o.camo === 'cobalt'));
    assert.equal(chars.calls.disposed, 0, 'nothing built, nothing to dispose');
  });
});

test('arsenal dispose: the stage is let go first, then the cached soldier once', async () => {
  const chars = fakeCharacters();
  await withBoard({ characters: chars.characters }, async ({ panel }) => {
    panel.hide();
    panel.release();
    assert.equal(chars.calls.disposed, 0, 'kept across hide and release');
  });
  assert.equal(chars.calls.disposed, 1, 'withBoard disposes the panel once');
  // The order is kept as a pin: the stage is an internal lazy WebGL host with no injection seam,
  // so stage-before-soldier is only observable in the source (the counts above are driven).
  const src = textAt(new URL('../client/src/ui/shell/panelLoadout.js', import.meta.url));
  const at = src.indexOf('dispose() {', src.indexOf('return {'));
  const stageAt = src.indexOf('stage.dispose()', at);
  const soldierAt = src.indexOf('soldierPreview?.dispose()', at);
  assert.ok(at >= 0 && stageAt > at, 'dispose calls stage.dispose()');
  assert.ok(soldierAt > stageAt, 'stage.dispose() before soldierPreview?.dispose()');
  assert.equal(src.indexOf('soldierPreview?.dispose()', soldierAt + 1), -1, 'soldier disposed in one place');
});

test('arsenal column: the focused control stands inside the scrolling board, 48 clear of its edges (scrollTop only)', opts, async () => {
  await withBoard({}, async ({ q }) => {
    const scroller = q('.sh-arsenal__board');
    scroller.scrollHeight = 600;
    scroller.clientHeight = 300;
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 });
    const target = q('.sh-arsenal__back');
    target.getBoundingClientRect = () => ({ left: 0, top: 500, right: 200, bottom: 530, width: 200, height: 30 });
    const saved = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
    try {
      target.focus();
      assert.equal(scroller.scrollTop, 278, '500 up to the 48 gutter under a 300 px window');
    } finally {
      if (saved === undefined) delete globalThis.getComputedStyle;
      else globalThis.getComputedStyle = saved;
    }
  });
});
