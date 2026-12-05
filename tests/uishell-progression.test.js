// progression (2026-11-29), the shell's side: the "next unlock" pull (Home and the Debrief), Home's
// CHALLENGES tile (today's three and the time to the reset), the daily set row of the Challenges
// panel, and the Debrief's unlock reveal (its own chunk): which unlock it shows, its art, and EQUIP,
// which sets it for the next match in one press and says so only once the server has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { ERR } from '../shared/constants.js';
import { totalXpFor, DAILY_SET_XP, UNLOCK_BY_ID } from '../shared/progression.js';
import { unlockPull, dailyTile } from '../client/src/ui/shell/model.js';
import { installDom, textOf } from './support/v3dom.js';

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
const reveal = canStubCss ? await import('../client/src/ui/shell/unlockReveal.js') : null;
const { dailySet } = canStubCss ? await import('../client/src/ui/shell/panelChallenges.js') : {};

const HOUR = 3600e3;
const NOW = Date.UTC(2026, 10, 29, 14, 48);
const MIDNIGHT = Date.UTC(2026, 10, 30);
const day = (id, progress, target, done = progress >= target) => ({ id, period: 'daily', label: id, progress, target, xp: 600, done, endsAt: MIDNIGHT });

// ----------------------------------------------------------------- the pull ---

test('unlockPull: "N XP to <the next unlock>", a bar from the last unlock\'s level to the next one\'s, never a computed reward', () => {
  // Level 7 has the Pointman title; level 8 the Hazard Stripe card.
  const xp = totalXpFor(7) + 300;
  const p = unlockPull(xp);
  assert.equal(p.unlock.id, 'card_stripes');
  assert.equal(p.xp, totalXpFor(8) - xp);
  assert.equal(p.text, `${p.xp.toLocaleString('en-US')} XP to Hazard Stripe card`);
  assert.ok(Math.abs(p.fraction - 300 / (totalXpFor(8) - totalXpFor(7))) < 1e-9, 'from level 7 (the last unlock) to level 8');
  // Level 41 unlocks nothing: the bar runs from 40 (Jade camo) to 42 (Commander).
  const q = unlockPull(totalXpFor(41));
  assert.equal(q.unlock.id, 't_commander');
  assert.ok(Math.abs(q.fraction - (totalXpFor(41) - totalXpFor(40)) / (totalXpFor(42) - totalXpFor(40))) < 1e-9);
  assert.equal(unlockPull(0).unlock.id, 't_rifleman', 'a new player: level 2 brings the Rifleman title');
  assert.equal(unlockPull(0).text, '800 XP to Rifleman title');
  assert.equal(unlockPull(totalXpFor(100)), null, 'every unlock is yours: nothing to pull');
  // A slot names itself ("Loadout slot 2"), with no noun after it.
  assert.equal(unlockPull(totalXpFor(4) + 10).text.endsWith('XP to Loadout slot 2'), true);
});

// ------------------------------------------------------------- Home's tile ---

test('dailyTile: one bar per daily (its progress), how many are left and the time to the 00:00 UTC reset', () => {
  const p = { challenges: [day('a', 17, 25), day('b', 2, 2), day('c', 0, 8), { id: 'w', period: 'weekly', progress: 1, target: 10, done: false, endsAt: MIDNIGHT + 4 * 24 * HOUR }] };
  const t = dailyTile(p, NOW);
  assert.deepEqual(t.fills, [17 / 25, 1, 0]);
  assert.deepEqual(t.done, [false, true, false]);
  assert.equal(t.left, 2);
  assert.equal(t.line, '2 left · 9h 12m');
  assert.equal(t.aria, 'Challenges: 2 of 3 left today, new ones in 9h 12m');
  const all = dailyTile({ challenges: [day('a', 25, 25), day('b', 2, 2), day('c', 8, 8)] }, NOW);
  assert.equal(all.line, 'All done · 9h 12m');
  assert.equal(all.left, 0);
  assert.equal(dailyTile(null, NOW), null, 'nothing before the server answers');
  // Past 00:00 UTC the profile's three are yesterday's: nothing (the server pushes the new day), never "now".
  assert.equal(dailyTile(p, MIDNIGHT), null);
  assert.equal(dailyTile(p, MIDNIGHT + 60000), null);
  assert.equal(dailyTile({ challenges: [] }, NOW), null);
});

test('dailySet: the bonus all three pay, and whether today\'s is done', opts, () => {
  assert.deepEqual(dailySet({ challenges: [day('a', 1, 25), day('b', 2, 2), day('c', 0, 8)] }), { xp: DAILY_SET_XP, done: false, left: 2 });
  assert.deepEqual(dailySet({ challenges: [day('a', 25, 25), day('b', 2, 2), day('c', 8, 8)] }), { xp: DAILY_SET_XP, done: true, left: 0 });
  assert.equal(dailySet(null), null);
});

// --------------------------------------------------------------- the reveal ---

test('reveal pick: the unlock worth seeing first (camo, card, slot, title, badge), and how many more', opts, () => {
  assert.equal(reveal.revealPick([]), null);
  assert.equal(reveal.revealPick(['nonsense']), null);
  assert.deepEqual(reveal.revealPick(['t_operator', 'slot_2']), { unlock: UNLOCK_BY_ID.slot_2, more: 1 });
  assert.deepEqual(reveal.revealPick(['t_pointman', 'olive', 'card_stripes']), { unlock: UNLOCK_BY_ID.olive, more: 2 });
  assert.equal(reveal.revealAction(UNLOCK_BY_ID.olive), 'equip');
  assert.equal(reveal.revealAction(UNLOCK_BY_ID.card_topo), 'equip');
  assert.equal(reveal.revealAction(UNLOCK_BY_ID.t_operator), 'equip');
  assert.equal(reveal.revealAction(UNLOCK_BY_ID.slot_2), 'loadout');
  assert.equal(reveal.revealAction(UNLOCK_BY_ID.badge_10), '');
  assert.equal(reveal.revealKind(UNLOCK_BY_ID.olive), 'Camo');
  assert.equal(reveal.revealKind(UNLOCK_BY_ID.slot_2), 'Loadout');
});

/** The reveal on its own, with a bus, a profile the test changes and the sounds and panels it asked for. */
function revealFixture({ ids = ['olive', 't_pointman'], equipped = { camo: 'stock', card: 'card_basic', title: '' }, primary = 'warden' } = {}) {
  const events = createEventBus();
  const sent = [];
  events.on(EV.UI_EQUIP, (p) => sent.push(p));
  let profile = { kind: 'guest', equipped: { ...equipped }, owned: [] };
  let now = 1000;
  const opened = [];
  const sounds = [];
  const ctx = { events, game: { getProfile: () => profile, getLoadout: () => ({ primary, secondary: 'p9', tactical: 'flash' }) }, settings: { get: () => null } };
  const r = reveal.createUnlockReveal({ ctx, openPanel: (p) => opened.push(p), sound: (id) => sounds.push(id), base: './', now: () => now });
  r.set({ unlocked: ids });
  return {
    r, events, sent, opened, sounds,
    setProfile(next) {
      profile = next;
      events.emit(EV.PROFILE, { profile });
    },
    at(ms) {
      now = ms;
      r.update();
    },
  };
}

test('reveal: a camo shows on the gun in use (its engine render under the finish), with its name, kind, "+1 more" and EQUIP', opts, () => {
  const dom = installDom();
  try {
    const f = revealFixture();
    const el = f.r.el;
    assert.equal(textOf(el.querySelector('.sh-rv__kicker')), 'Unlocked');
    assert.equal(textOf(el.querySelector('.sh-rv__name')), 'Olive Drab');
    assert.equal(textOf(el.querySelector('.sh-rv__more')), 'Camo · +1 more', 'its kind, and what else came');
    const gun = el.querySelector('.sh-rv__gun');
    assert.ok(gun, 'the gun');
    assert.equal(gun.querySelector('img').getAttribute('src'), './art/arsenal/warden.webp', 'the gun in use, as the engine renders it');
    assert.match(gun.querySelector('.sh-rv__paint').style.backgroundImage, /finish-olive\.webp/, 'painted with the finish the engine bakes');
    const button = el.querySelector('.sh-rv__equip');
    assert.equal(textOf(button), 'Equip');
    assert.equal(button.disabled, false);
  } finally {
    dom.restore();
  }
});

test('reveal: EQUIP sends UI_EQUIP once, says Equipping, then Equipped only when the profile wears it; a refusal gives the button back', opts, () => {
  const dom = installDom();
  try {
    const f = revealFixture();
    const button = f.r.el.querySelector('.sh-rv__equip');
    button.click();
    button.click();
    // Even a press that reached it anyway (a stale enabled state): still one request on its way.
    button.disabled = false;
    button.click();
    assert.deepEqual(f.sent, [{ kind: 'camo', id: 'olive' }], 'one press, one request');
    assert.equal(textOf(button), 'Equipping');
    assert.equal(button.disabled, true);
    // Another profile push that does not wear it yet: still on its way.
    f.setProfile({ kind: 'guest', equipped: { camo: 'stock' }, owned: ['olive'] });
    assert.equal(textOf(button), 'Equipping');
    f.setProfile({ kind: 'guest', equipped: { camo: 'olive' }, owned: ['olive'] });
    assert.equal(textOf(button), 'Equipped');
    assert.equal(button.disabled, true);
    assert.ok(f.r.el.classList.contains('is-equipped'));
    // A refusal (the server's error) while on its way: the button is back, and says why.
    const g = revealFixture();
    const b2 = g.r.el.querySelector('.sh-rv__equip');
    b2.click();
    g.events.emit(EV.NET_ERROR, { code: ERR.RATE_LIMIT, message: 'Too many changes. Wait a moment.' });
    assert.equal(textOf(b2), 'Equip');
    assert.equal(b2.disabled, false);
    assert.equal(textOf(g.r.el.querySelector('.sh-rv__note')), "Couldn't equip. Try again.");
    // No answer at all: back after REVEAL_EQUIP_MS.
    const k = revealFixture();
    const b3 = k.r.el.querySelector('.sh-rv__equip');
    k.at(1000);
    b3.click();
    k.at(1000 + reveal.REVEAL_EQUIP_MS + 1);
    assert.equal(textOf(b3), 'Equip');
  } finally {
    dom.restore();
  }
});

test('reveal: already worn reads Equipped; a slot opens Loadout; a badge has no button; a card and a title equip their kind', opts, () => {
  const dom = installDom();
  try {
    const worn = revealFixture({ equipped: { camo: 'olive' } });
    assert.equal(textOf(worn.r.el.querySelector('.sh-rv__equip')), 'Equipped');
    const slot = revealFixture({ ids: ['slot_2', 't_operator'] });
    const sb = slot.r.el.querySelector('.sh-rv__equip');
    assert.equal(textOf(sb), 'Set up');
    sb.click();
    assert.deepEqual(slot.opened, ['loadout']);
    assert.deepEqual(slot.sent, []);
    assert.equal(textOf(slot.r.el.querySelector('.sh-rv__name')), 'Loadout slot 2');
    const badge = revealFixture({ ids: ['badge_10'] });
    assert.equal(badge.r.el.querySelector('.sh-rv__equip').hidden, true);
    const card = revealFixture({ ids: ['card_stripes'] });
    card.r.el.querySelector('.sh-rv__equip').click();
    assert.deepEqual(card.sent, [{ kind: 'card', id: 'card_stripes' }]);
    assert.ok(card.r.el.querySelector('.sh-card--card_stripes'), 'the card itself is the picture');
    const title = revealFixture({ ids: ['t_pointman'] });
    title.r.el.querySelector('.sh-rv__equip').click();
    assert.deepEqual(title.sent, [{ kind: 'title', id: 't_pointman' }]);
    assert.equal(textOf(title.r.el.querySelector('.sh-rv__plate')), 'Pointman');
  } finally {
    dom.restore();
  }
});
