// The buy board on the client (CONTRACT 6.9): what the board shows for the ledger the server sent,
// and what a press asks for. The board never works the price out itself: it shows the cost the
// server will charge (the item's price less what was paid for the item in that slot in this buy
// phase), it marks the kit the player carries, and it disables what the balance cannot cover.
import { canStubCss } from './support/cssStub.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { MODE_IDS, PHASE } from '../shared/constants.js';
import { hasEconomy, kitPanelFor, priceOf, START_CREDITS } from '../shared/economy.js';
import { WEAPONS } from '../shared/weapons.js';
import { statNumbers } from '../client/src/ui/shell/arsenalModel.js';
import { installDom, textOf } from './support/v3dom.js';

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

// Critique 10.11: the board showed a name, a picture and a price, never a number. A weapon card
// carries the same real stats the Arsenal's bars carry (arsenalModel.js statNumbers), and the
// difference against the gun in that slot, so a swap can be judged before it is bought.
const CARD_STATS = ['damage', 'range', 'fireRate'];
const cardStats = (row) => byClass(row, 'sh-buy__stat').map((el) => ({ key: el.dataset.stat, text: textOf(el), sign: byClass(el, 'sh-buy__delta')[0]?.dataset.sign }));
/** What the Arsenal's own formatter says a card should read. */
const expectedStats = (id, base) => statNumbers(WEAPONS[id], base ? WEAPONS[base] : null)
  .filter((n) => CARD_STATS.includes(n.key))
  .map((n) => ({ key: n.key, text: `${n.text}${n.delta}`, sign: n.sign }));

test('a weapon card shows its shared-def stats, and the difference against the gun in its slot', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const eco = { credits: 4000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } };
  const { panel } = board(eco);
  const row = (id) => byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === id);
  assert.deepEqual(cardStats(row('buy-primary-warden')), expectedStats('warden', 'kr7'), 'the Warden reads its own damage, range and rate, and what it adds or gives up against the KR-7');
  assert.deepEqual(cardStats(row('buy-primary-kr7')), expectedStats('kr7', 'kr7'), 'the gun in the slot reads its own numbers, with no difference against itself');
  assert.deepEqual(cardStats(row('buy-secondary-p9')), expectedStats('p9', 'p9'), 'a sidearm reads its own numbers against the sidearm in its slot');
  // The gear has no weapon def: no stat line to show.
  assert.equal(byClass(row('buy-tactical-flash'), 'sh-buy__stat').length, 0, 'a tactical carries no weapon stat line');
});

test('the stats leave the carried and the shut rows as they were', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  // The balance covers the KR-7 but not the Warden: the shut row keeps its refusal and its numbers.
  const { panel, asked } = board({ credits: 300, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const row = (id) => byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === id);
  const kr7 = row('buy-primary-kr7');
  assert.ok(kr7.classList.contains('is-mine'), 'the carried gun is still marked');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), 'CARRIED', 'and still says CARRIED');
  assert.equal(kr7.disabled, true, 'and still cannot be pressed');
  const warden = row('buy-primary-warden');
  assert.ok(warden.classList.contains('is-poor'), 'the gun the balance cannot cover still steps back');
  assert.equal(warden.disabled, true, 'and still cannot be pressed');
  assert.ok(cardStats(warden).length > 0, 'a shut card still says what it would buy');
  warden.click();
  assert.equal(asked.length, 0, 'and a press on it still asks for nothing');
});

test('the board says what the cards now show', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const note = textOf(byClass(panel.el, 'sh-buy__note')[0]);
  assert.match(note, /damage/i, 'the note names the stats the cards carry');
  assert.match(note, /fire rate/i, 'and the third of them');
});

// Every card names its full price as well as the live cost (the swap difference, the refund or
// CARRIED): a swap or refund line alone never says what the item itself costs.
const buyRow = (panel, id) => byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === id);
const priceLineOf = (row) => {
  const el = byClass(row, 'sh-buy__price')[0];
  return el ? textOf(el) : null;
};

test('a swap row shows the full price of the item it buys alongside the difference', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'vesper', secondary: 'p9', tactical: 'flash' }, paid: { primary: 1700, secondary: 0, tactical: 0 } });
  const warden = buyRow(panel, 'buy-primary-warden');
  assert.equal(priceLineOf(warden), `Full price ${priceOf('primary', 'warden')} Scrap`, 'a dearer swap names the full price of the gun');
  const kr7 = buyRow(panel, 'buy-primary-kr7');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), '0 Scrap', 'the live line stays the swap difference');
  assert.equal(priceLineOf(kr7), `Full price ${priceOf('primary', 'kr7')} Scrap`, 'even a swap that costs nothing names the full price');
});

test('a refund row still shows the full price of the item it buys', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'warden', secondary: 'p9', tactical: 'flash' }, paid: { primary: 2400, secondary: 0, tactical: 0 } });
  const vesper = buyRow(panel, 'buy-primary-vesper');
  assert.equal(textOf(byClass(vesper, 'sh-buy__cost')[0]), `+${2400 - priceOf('primary', 'vesper')} Scrap`, 'the live line is the refund');
  assert.equal(priceLineOf(vesper), `Full price ${priceOf('primary', 'vesper')} Scrap`, 'the refund row still names the full price');
});

test('a carried row says CARRIED and still names the full price', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const kr7 = buyRow(panel, 'buy-primary-kr7');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), 'CARRIED', 'the live line stays CARRIED');
  assert.equal(priceLineOf(kr7), `Full price ${priceOf('primary', 'kr7')} Scrap`, 'a carried gun still names its full price');
});

test('a carried defuse kit says CARRIED and names its full price', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 }, hasDefuseKit: true });
  const kit = buyRow(panel, 'buy-utility-defusekit');
  assert.equal(textOf(byClass(kit, 'sh-buy__cost')[0]), 'CARRIED', 'the live line stays CARRIED');
  assert.equal(priceLineOf(kit), `Full price ${priceOf('utility', 'defusekit')} Scrap`, 'the carried kit still names its full price');
});

test('an unowned kit or a plain full-price purchase carries no secondary price line', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const kit = buyRow(panel, 'buy-utility-defusekit');
  assert.equal(textOf(byClass(kit, 'sh-buy__cost')[0]), `${priceOf('utility', 'defusekit')} Scrap`, 'the live line is already the full price');
  assert.equal(priceLineOf(kit), '', 'no second line repeats the full price');
  const warden = buyRow(panel, 'buy-primary-warden');
  assert.equal(textOf(byClass(warden, 'sh-buy__cost')[0]), `${priceOf('primary', 'warden')} Scrap`, 'a plain purchase shows the full price on the live line');
  assert.equal(priceLineOf(warden), '', 'and no secondary line either');
});

test('the board note says each card shows its full price and what a swap costs or returns', { skip: !canStubCss }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const note = textOf(byClass(panel.el, 'sh-buy__note')[0]);
  assert.match(note, /full price/i, 'the note names the full price');
  assert.match(note, /swap costs or returns/i, 'and what a swap costs or returns');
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
