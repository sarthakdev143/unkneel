// The buy board on the client (CONTRACT 6.9): what the board shows for the ledger the server sent,
// and what a press asks for. The board never works the price out itself: it shows the cost the
// server will charge (the item's price less what was paid for the item in that slot in this buy
// phase), it marks the kit the player carries, and it disables what the balance cannot cover.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { MODE_IDS, PHASE } from '../shared/constants.js';
import { hasEconomy, kitPanelFor, priceOf, START_CREDITS } from '../shared/economy.js';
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
const { createBuyPanel } = canStubCss ? await import('../client/src/ui/shell/panelBuy.js') : { createBuyPanel: null };

let dom = null;
after(() => dom?.restore?.());

/** Every element with a class, in the order they were built. */
function byClass(root, cls) {
  const out = [];
  const walk = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (n.classList && n.classList.contains(cls)) out.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(root);
  return out;
}

/** The board, over a ledger the test holds. */
function board(economy, { phase = PHASE.PREROUND, spawnSwap = 0, view = null } = {}) {
  const bus = createEventBus();
  const asked = [];
  bus.on(EV.UI_BUY, (p) => asked.push(p));
  const ctx = {
    events: bus,
    game: {
      getEconomy: () => economy,
      getPhase: () => phase,
      getMatch: () => ({ mode: 'tdm' }),
      getSpawnSwap: () => spawnSwap,
      getLocalView: () => view,
    },
  };
  const closed = [];
  const shell = { closePanel: (why) => closed.push(why) };
  const panel = createBuyPanel(ctx, shell);
  panel.show();
  return { panel, asked, closed, bus };
}

test('the board shows the balance and the loss streak the server sent', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 2450, lossStreak: 2, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  assert.equal(textOf(byClass(panel.el, 'sh-buy__amount')[0]), '2450 Scrap', 'the balance is the server\'s');
  assert.match(textOf(byClass(panel.el, 'sh-buy__streak')[0]), /2 rounds lost in a row/, 'the loss streak is the server\'s');
});

test('a row shows the cost the server will charge: the price less what was paid for that slot', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  // The player carries the Vesper and paid 1700 for the slot: the KR-7 they do not carry costs
  // nothing to swap back to (the 1700 is already paid), and a dearer gun costs only the difference.
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'vesper', secondary: 'p9', tactical: 'flash' }, paid: { primary: 1700, secondary: 0, tactical: 0 } });
  const rows = byClass(panel.el, 'sh-buy__item');
  const kr7 = rows.find((r) => r.dataset.id === 'buy-primary-kr7');
  const warden = rows.find((r) => r.dataset.id === 'buy-primary-warden');
  const costOf = (row) => textOf(byClass(row, 'sh-buy__cost')[0]);
  assert.equal(costOf(kr7), '0 Scrap', 'the gun the slot already paid for costs nothing to swap to');
  assert.equal(costOf(warden), `${priceOf('primary', 'warden') - 1700} Scrap`, 'a dearer gun costs only the difference');
});

test('a swap that costs less says so: the difference comes back', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'warden', secondary: 'p9', tactical: 'flash' }, paid: { primary: 2400, secondary: 0, tactical: 0 } });
  const vesper = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-vesper');
  assert.equal(textOf(byClass(vesper, 'sh-buy__cost')[0]), `+${2400 - priceOf('primary', 'vesper')} Scrap`, 'the board says the difference comes back');
});

test('the kit the player carries is marked, and a row the balance cannot cover is shut', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  // The player carries the KR-7 and the Smoke; the balance covers a Flash but not a Warden.
  const { panel } = board({ credits: 300, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'smoke' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const rows = byClass(panel.el, 'sh-buy__item');
  const kr7 = rows.find((r) => r.dataset.id === 'buy-primary-kr7');
  const warden = rows.find((r) => r.dataset.id === 'buy-primary-warden');
  const flash = rows.find((r) => r.dataset.id === 'buy-tactical-flash');
  assert.ok(kr7.classList.contains('is-mine'), 'the kit the player carries is marked');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), 'CARRIED');
  assert.ok(warden.classList.contains('is-poor'), 'a gun the balance cannot cover steps back');
  assert.equal(warden.disabled, true, 'and cannot be pressed');
  assert.equal(flash.disabled, false, 'a tactical the balance covers can be pressed');
});

test('the defuse kit the ledger says is carried reads Carried and cannot be pressed again', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel, asked } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 }, hasDefuseKit: true });
  const kit = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-utility-defusekit');
  assert.ok(kit, 'the utility row exists');
  assert.equal(textOf(byClass(kit, 'sh-buy__cost')[0]), 'CARRIED', 'a carried defuse kit says CARRIED (Wave1 F4 display gap)');
  assert.ok(kit.classList.contains('is-mine'), 'and is marked as carried');
  assert.equal(kit.disabled, true, 'and cannot be pressed again');
  kit.click();
  assert.equal(asked.length, 0, 'nothing is asked for');
  const notYet = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const kitRow = byClass(notYet.panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-utility-defusekit');
  assert.equal(textOf(byClass(kitRow, 'sh-buy__cost')[0]), '400 Scrap', 'no kit carried: the price shows');
  assert.equal(kitRow.disabled, false, 'and it can be bought');
});

test('a press asks the server: the slot and the item, and nothing else', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel, asked } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const warden = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-warden');
  warden.click();
  assert.deepEqual(asked, [{ slot: 'primary', id: 'warden' }], 'the board asks; it does not decide');
});

test('outside the buy phase the board says so and nothing can be pressed', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel, asked } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } }, { phase: 2 });
  assert.match(textOf(byClass(panel.el, 'sh-buy__note')[0]), /buy phase is over/, 'the board says the phase is over');
  const warden = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-warden');
  assert.equal(warden.disabled, true, 'nothing can be pressed');
  warden.click();
  assert.equal(asked.length, 0, 'and nothing is asked for');
});

test('a match with no economy says so', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board(null);
  assert.match(textOf(byClass(panel.el, 'sh-buy__note')[0]), /no economy/, 'the board says there is none');
});

test('the board is pressable exactly when the server would take the purchase', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const eco = { credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } };
  const warden = (panel) => byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-warden');
  // The pre-round is the buy phase.
  assert.equal(warden(board(eco, { phase: PHASE.PREROUND }).panel).disabled, false, 'the pre-round buys');
  // A dead player's board is the kit for the life they are waiting for.
  assert.equal(warden(board(eco, { phase: PHASE.LIVE, view: { active: true, alive: false } }).panel).disabled, false, 'a dead player buys for the life it waits for');
  // The quick buy: the first seconds of a life.
  assert.equal(warden(board(eco, { phase: PHASE.LIVE, view: { active: true, alive: true }, spawnSwap: 3000 }).panel).disabled, false, 'the spawn swap window is a quick buy');
  // A living player in a live round, outside the swap window, is not in a buy phase.
  assert.equal(warden(board(eco, { phase: PHASE.LIVE, view: { active: true, alive: true } }).panel).disabled, true, 'a living player in a live round buys nothing');
  // The match is over: there is no next round to buy for.
  assert.equal(warden(board(eco, { phase: PHASE.POST, view: { active: true, alive: false } }).panel).disabled, true, 'a finished match buys nothing');
});

test('the kit key opens the buy board in an economy match and the Arsenal everywhere else', () => {
  for (const mode of MODE_IDS) {
    assert.equal(kitPanelFor(mode), hasEconomy(mode) ? 'buy' : 'loadout', mode);
  }
  assert.equal(kitPanelFor('bomb'), 'buy', 'Demolition buys its kit');
  assert.equal(kitPanelFor('tdm'), 'loadout', 'Classic chooses it in the Arsenal');
  assert.equal(kitPanelFor('ffa'), 'loadout', 'Deathmatch chooses it in the Arsenal');
  assert.equal(kitPanelFor('sitehold'), 'loadout', 'Stronghold chooses it in the Arsenal');
});

test('the balance the player starts with is the one the board shows first', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: START_CREDITS, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  assert.equal(textOf(byClass(panel.el, 'sh-buy__amount')[0]), `${START_CREDITS} Scrap`);
});
