// The buy board on the client (CONTRACT 6.9): what the board shows for the ledger the server sent,
// and what a press asks for. The board never works the price out itself: it shows the cost the
// server will charge (the item's price less what was paid for the item in that slot in this buy
// phase), it marks the kit the player carries, and it disables what the balance cannot cover.
import { readFileSync } from 'node:fs';
import { canStubCss } from './support/cssStub.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { MODE_IDS, PHASE } from '../shared/constants.js';
import { hasEconomy, kitPanelFor, priceOf, START_CREDITS } from '../shared/economy.js';
import { WEAPONS } from '../shared/weapons.js';
import { statNumbers } from '../client/src/ui/shell/arsenalModel.js';
import { installDom, textOf } from './support/v3dom.js';
import { emOf } from './support/archivo.js';
import { parseSheet, computed } from './support/cssCascade.js';

const { createBuyPanel } = canStubCss ? await import('../client/src/ui/shell/panelBuy.js') : { createBuyPanel: null };

let dom = null;
after(() => dom?.restore?.());

/** What the board must print for `n` Scrap: thousands separated (CRITIQUE 19.14), an oracle of its own. */
const money = (n) => n.toLocaleString('en-US');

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

test('the board shows the balance and the loss streak the server sent', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 2450, lossStreak: 2, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  assert.equal(textOf(byClass(panel.el, 'sh-buy__amount')[0]), '2,450 Scrap', 'the balance is the server\'s');
  assert.match(textOf(byClass(panel.el, 'sh-buy__streak')[0]), /2 rounds lost in a row/, 'the loss streak is the server\'s');
});

test('a row shows the cost the server will charge: the price less what was paid for that slot', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  // The player carries the Vesper and paid 1700 for the slot: the KR-7 they do not carry costs
  // nothing to swap back to (the 1700 is already paid), and a dearer gun costs only the difference.
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'vesper', secondary: 'p9', tactical: 'flash' }, paid: { primary: 1700, secondary: 0, tactical: 0 } });
  const rows = byClass(panel.el, 'sh-buy__item');
  const kr7 = rows.find((r) => r.dataset.id === 'buy-primary-kr7');
  const warden = rows.find((r) => r.dataset.id === 'buy-primary-warden');
  const costOf = (row) => textOf(byClass(row, 'sh-buy__cost')[0]);
  assert.equal(costOf(kr7), '0 Scrap', 'the gun the slot already paid for costs nothing to swap to');
  assert.equal(costOf(warden), `${money(priceOf('primary', 'warden') - 1700)} Scrap`, 'a dearer gun costs only the difference');
});

test('a swap that costs less says so: the difference comes back', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'warden', secondary: 'p9', tactical: 'flash' }, paid: { primary: 2400, secondary: 0, tactical: 0 } });
  const vesper = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-vesper');
  assert.equal(textOf(byClass(vesper, 'sh-buy__cost')[0]), `+${money(2400 - priceOf('primary', 'vesper'))} Scrap`, 'the board says the difference comes back');
});

test('the kit the player carries is marked, and a row the balance cannot cover is shut', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('a weapon card shows its shared-def stats, and the difference against the gun in its slot', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('the stats leave the carried and the shut rows as they were', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('the board says what the cards now show', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('a swap row shows the full price of the item it buys alongside the difference', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'vesper', secondary: 'p9', tactical: 'flash' }, paid: { primary: 1700, secondary: 0, tactical: 0 } });
  const warden = buyRow(panel, 'buy-primary-warden');
  assert.equal(priceLineOf(warden), `Full price ${money(priceOf('primary', 'warden'))} Scrap`, 'a dearer swap names the full price of the gun');
  const kr7 = buyRow(panel, 'buy-primary-kr7');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), '0 Scrap', 'the live line stays the swap difference');
  assert.equal(priceLineOf(kr7), `Full price ${money(priceOf('primary', 'kr7'))} Scrap`, 'even a swap that costs nothing names the full price');
});

test('a refund row still shows the full price of the item it buys', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 4000, lossStreak: 0, loadout: { primary: 'warden', secondary: 'p9', tactical: 'flash' }, paid: { primary: 2400, secondary: 0, tactical: 0 } });
  const vesper = buyRow(panel, 'buy-primary-vesper');
  assert.equal(textOf(byClass(vesper, 'sh-buy__cost')[0]), `+${money(2400 - priceOf('primary', 'vesper'))} Scrap`, 'the live line is the refund');
  assert.equal(priceLineOf(vesper), `Full price ${money(priceOf('primary', 'vesper'))} Scrap`, 'the refund row still names the full price');
});

test('a carried row says CARRIED and still names the full price', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const kr7 = buyRow(panel, 'buy-primary-kr7');
  assert.equal(textOf(byClass(kr7, 'sh-buy__cost')[0]), 'CARRIED', 'the live line stays CARRIED');
  assert.equal(priceLineOf(kr7), `Full price ${money(priceOf('primary', 'kr7'))} Scrap`, 'a carried gun still names its full price');
});

test('a carried defuse kit says CARRIED and names its full price', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 }, hasDefuseKit: true });
  const kit = buyRow(panel, 'buy-utility-defusekit');
  assert.equal(textOf(byClass(kit, 'sh-buy__cost')[0]), 'CARRIED', 'the live line stays CARRIED');
  assert.equal(priceLineOf(kit), `Full price ${money(priceOf('utility', 'defusekit'))} Scrap`, 'the carried kit still names its full price');
});

test('an unowned kit or a plain full-price purchase carries no secondary price line', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const kit = buyRow(panel, 'buy-utility-defusekit');
  assert.equal(textOf(byClass(kit, 'sh-buy__cost')[0]), `${money(priceOf('utility', 'defusekit'))} Scrap`, 'the live line is already the full price');
  assert.equal(priceLineOf(kit), '', 'no second line repeats the full price');
  const warden = buyRow(panel, 'buy-primary-warden');
  assert.equal(textOf(byClass(warden, 'sh-buy__cost')[0]), `${money(priceOf('primary', 'warden'))} Scrap`, 'a plain purchase shows the full price on the live line');
  assert.equal(priceLineOf(warden), '', 'and no secondary line either');
});

test('the board note says each card shows its full price and what a swap costs or returns', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const note = textOf(byClass(panel.el, 'sh-buy__note')[0]);
  assert.match(note, /full price/i, 'the note names the full price');
  assert.match(note, /swap costs or returns/i, 'and what a swap costs or returns');
});

test('the defuse kit the ledger says is carried reads Carried and cannot be pressed again', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('a press asks the server: the slot and the item, and nothing else', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel, asked } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  const warden = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-warden');
  warden.click();
  assert.deepEqual(asked, [{ slot: 'primary', id: 'warden' }], 'the board asks; it does not decide');
});

test('outside the buy phase the board says so and nothing can be pressed', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel, asked } = board({ credits: 3000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } }, { phase: 2 });
  assert.match(textOf(byClass(panel.el, 'sh-buy__note')[0]), /buy phase is over/, 'the board says the phase is over');
  const warden = byClass(panel.el, 'sh-buy__item').find((r) => r.dataset.id === 'buy-primary-warden');
  assert.equal(warden.disabled, true, 'nothing can be pressed');
  warden.click();
  assert.equal(asked.length, 0, 'and nothing is asked for');
});

test('a match with no economy says so', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board(null);
  assert.match(textOf(byClass(panel.el, 'sh-buy__note')[0]), /no economy/, 'the board says there is none');
});

test('the board is pressable exactly when the server would take the purchase', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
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

test('the balance the player starts with is the one the board shows first', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  dom = dom || installDom();
  const { panel } = board({ credits: START_CREDITS, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } });
  assert.equal(textOf(byClass(panel.el, 'sh-buy__amount')[0]), `${money(START_CREDITS)} Scrap`);
  // The width the price-line arithmetic below measures: the dialog frame's own property, as built.
  assert.equal(byClass(panel.el, 'sh-dialog')[0].style.getPropertyValue('--sh-dialog-w'), '920', 'the buy board asks for 920 u before falling back to the viewport');
});

// --- The card foot's price lines: one line, and wide enough for the longest copy ---------------
// The base declarations are judged on the built board through cssCascade (the DS339 pattern, as
// in uishell-home-lobby): the elements stood in their real ancestors, buy.css before shell.css
// (panelBuy imports buy.css; the shell frame loads shell.css). Kept as pins, and say so where
// they stand: the @media (max-width: 700px) phone rules (the cascade helper never matches @media:
// parseSheet skips @-blocks), and the :root design tokens (the helper has no :root to read them
// on, and a var() value is never resolved — so the token numbers stay sheet reads). The card
// arithmetic itself is a text-layout measurement either way.
const sheet = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the first rule for a selector, as a Map. */
function ruleDecls(css, selector) {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `${selector} has a rule`);
  const open = css.indexOf('{', at);
  const body = css.slice(open + 1, css.indexOf('}', open));
  return new Map(body.split(';').map((d) => d.split(':')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
}
/** The declarations of the first rule for a selector inside a media block (the sheet's last). */
function mediaDecls(css, query, selector) {
  const at = css.indexOf(`@media ${query}`);
  assert.ok(at >= 0, `@media ${query} has a block`);
  return ruleDecls(css.slice(at), selector);
}
const uUnit = (v) => Number(/calc\((\d+) \* var\(--u\)\)/.exec(v)[1]);
const uUnits = (v) => [...v.matchAll(/calc\((\d+) \* var\(--u\)\)/g)].map((m) => Number(m[1]));
const buyText = readFileSync(new URL('../client/src/ui/shell/buy.css', import.meta.url), 'utf8');
const shellText = readFileSync(new URL('../client/src/ui/shell/shell.css', import.meta.url), 'utf8');
/** The sheets in load order: panelBuy imports buy.css; the shell frame brings shell.css. */
const BUY_RULES = [...parseSheet(buyText), ...parseSheet(shellText)];
/** Ancestor chain (the modal first) of a harness element, as cssCascade nodes (data-* attrs included). */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
    if (n.classList?.contains('sh-modal')) break;
  }
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (el, prop) => computed(BUY_RULES, chainOf(el), prop);
/** The built board (one economy, the pre-round) whose elements the cascade reads judge. */
function buyBoard() {
  dom = dom || installDom();
  return board({ credits: 4000, lossStreak: 0, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, paid: { primary: 0, secondary: 0, tactical: 0 } }).panel;
}

// Archivo variable font (wdth 62, wght 600) advance widths in em (tests/support/archivo.js) for the
// longest price lines: "Full price 2,900 Scrap" (6.862 em = 82.34 px at 12 px) and "+2,900 Scrap" (4.307 em).

test('the card foot keeps its price lines on one line and they fit the narrowest card at every tier', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  const panel = buyBoard();
  const tokensCss = sheet('../shared/ui/tokens.css');
  const dialogDesign = 920; // driven on the fake DOM in the balance test above (--sh-dialog-w)
  const botEl = byClass(panel.el, 'sh-buy__bot')[0];
  assert.equal(cssOn(botEl, 'flex-direction'), 'column', 'the live cost and the full price stack');
  assert.equal(cssOn(botEl, 'min-width'), '0', 'the foot may shrink with the card');
  const costEl = byClass(panel.el, 'sh-buy__cost')[0];
  const priceEl = byClass(panel.el, 'sh-buy__price')[0];
  assert.equal(cssOn(costEl, 'white-space'), 'nowrap', 'the cost never wraps');
  assert.equal(cssOn(priceEl, 'white-space'), 'nowrap', 'the full price never wraps');
  assert.equal(cssOn(priceEl, 'font-size'), 'var(--bl-size-label)', 'the full price is at the label size');
  assert.equal(cssOn(priceEl, 'font-stretch'), 'var(--bl-width-num)', 'and the condensed numeral width');
  // An empty price line is hidden by its own :empty rule — a pseudo-class the cascade never
  // matches, so a cascaded read cannot judge it; the base rule sets no display at all, which is
  // what lets the desktop board show the line. Kept as a pin (the one empty-state hiding).
  assert.equal(cssOn(priceEl, 'display'), '', 'the desktop board still shows the full price line (its empty state is the :empty pin)');

  const root = ruleDecls(tokensCss, ':root');
  assert.equal(root.get('--bl-width-num'), '62%', 'figures are 62% wide');
  assert.equal(root.get('--bl-weight-label'), '600', 'labels are 600');
  assert.equal(root.get('--bl-weight-num'), '600', 'figures are 600');
  const labelPx = Number(/(\d+)px/.exec(root.get('--bl-size-label'))[1]);
  const modalPad = Number(/(\d+)px/.exec(root.get('--bl-space-6'))[1]);
  assert.equal(cssOn(panel.el, 'padding'), 'var(--bl-space-6)', 'the modal frames the dialog with space-6');
  assert.match(cssOn(byClass(panel.el, 'sh-dialog')[0], 'width'), /min\(100%, calc\(var\(--sh-dialog-w, 560\) \* var\(--u\)\)\)/, 'the dialog is min(100%, its width token)');

  const bodyPad = uUnits(cssOn(byClass(panel.el, 'sh-dialog__body')[0], 'padding'))[0];
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__cols')[0], 'grid-template-columns'), '3fr 2fr 1fr');
  const colsGap = uUnit(cssOn(byClass(panel.el, 'sh-buy__cols')[0], 'gap'));
  const listGap = uUnit(cssOn(byClass(panel.el, 'sh-buy__list')[0], 'gap'));
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__list--primary')[0], 'grid-template-columns'), 'repeat(4, minmax(0, 1fr))');
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__list--secondary')[0], 'grid-template-columns'), 'repeat(3, minmax(0, 1fr))');
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__list--tactical')[0], 'grid-template-columns'), 'repeat(2, minmax(0, 1fr))');
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__list--utility')[0], 'grid-template-columns'), 'minmax(0, 1fr)');
  const cardPad = uUnits(cssOn(byClass(panel.el, 'sh-buy__item')[0], 'padding'))[1];
  assert.equal(cssOn(byClass(panel.el, 'sh-buy__col--primary')[0], 'grid-column'), '1 / -1');

  const pricePx = emOf('Full price 2,900 Scrap') * labelPx;
  const costPx = emOf('+2,900 Scrap') * labelPx;
  assert.ok(pricePx > costPx, 'the full price line is the wider one');
  // The shell's compact frames run at --sh-k 1, so --u is 1 px; the dialog is the modal's content
  // box or 920 u, whichever is narrower, and the body, column gaps, card padding and list gaps
  // come from buy.css.
  const cardWidths = (viewport) => {
    const dialog = Math.min(viewport - 2 * modalPad, dialogDesign);
    const width = dialog - 2 * bodyPad;
    const colsWidth = width - 2 * colsGap;
    return {
      primary: (width - 3 * listGap) / 4,
      secondary: (colsWidth * (3 / 6) - 2 * listGap) / 3,
      tactical: (colsWidth * (2 / 6) - listGap) / 2,
      utility: colsWidth * (1 / 6),
    };
  };
  for (const [name, viewport] of [['design 1440x960', 1440], ['compact 907x510', 907], ['compact 821x462', 821]]) {
    const cards = cardWidths(viewport);
    const narrowest = Math.min(...Object.values(cards)) - 2 * cardPad;
    assert.ok(narrowest >= pricePx, `${name}: the full price (${pricePx.toFixed(2)} px) fits the narrowest card content box (${narrowest.toFixed(2)} px)`);
    assert.ok(narrowest >= costPx, `${name}: the live cost (${costPx.toFixed(2)} px) fits the narrowest card content box (${narrowest.toFixed(2)} px)`);
  }
  // At the compact rule's 760 x 540 floor the price line still stays inside the card's box, taking
  // about 3.3 px of the 10 px left padding rather than crossing the card edge.
  const floorCard = Math.min(...Object.values(cardWidths(760)));
  assert.ok(floorCard - cardPad >= pricePx, `compact 760x540: the full price (${pricePx.toFixed(2)} px) stays inside the card box (${floorCard.toFixed(2)} px)`);
});

// --- The board on a phone: every card keeps a thumb-sized width --------------------------------
test('on a phone the sections stack and every card keeps a 44 px thumb target', { skip: !canStubCss ? 'node:module registerHooks is not available in this Node version' : false }, () => {
  const buyCss = sheet('../client/src/ui/shell/buy.css');
  const tokensCss = sheet('../shared/ui/tokens.css');
  const query = '(max-width: 700px)';
  // The desktop tracks are judged on the built board in the test above; here the @media phone
  // rules stay pins (the cascade helper never matches @media), and the widths read the base
  // values off the built board as well.
  const colsEl = byClass(buyBoard().el, 'sh-buy__cols')[0];
  assert.equal(cssOn(colsEl, 'grid-template-columns'), '3fr 2fr 1fr', 'the desktop board keeps its three tracks');
  assert.equal(mediaDecls(buyCss, query, '.sh-buy__cols').get('grid-template-columns'), 'minmax(0, 1fr)', 'on a phone the three section tracks stack');
  assert.equal(mediaDecls(buyCss, query, '.sh-modal--buy .sh-dialog__body').get('overflow-x'), 'auto', 'a board wider than the body scrolls sideways instead of shrinking its cards');
  // The secondary full-price line (82.34 px, nowrap) cannot fit a phone card's 24-47 px content box:
  // hidden here so it never crosses the card edge onto the neighbouring card.
  assert.equal(mediaDecls(buyCss, query, '.sh-buy__price').get('display'), 'none', 'on a phone the secondary full-price line is hidden');
  // Each list keeps its column count over a u floor, so a narrow body grows the cards down to the
  // floor and only then scrolls.
  const floorOf = (selector, count) => {
    const value = mediaDecls(buyCss, query, selector).get('grid-template-columns');
    const m = new RegExp(`^repeat\\(${count}, minmax\\(calc\\((\\d+) \\* var\\(--u\\)\\), 1fr\\)\\)$`).exec(value);
    assert.ok(m, `${selector} keeps ${count} tracks over a u floor (${value})`);
    return Number(m[1]);
  };
  const minPrimary = floorOf('.sh-buy__list--primary', 4);
  const minSecondary = floorOf('.sh-buy__list--secondary', 3);
  const minTactical = floorOf('.sh-buy__list--tactical', 2);
  for (const [name, min] of [['primary', minPrimary], ['secondary', minSecondary], ['tactical', minTactical]]) {
    assert.ok(min >= 44, `the ${name} floor is ${min} u, at least the 44 px thumb target`);
  }

  // The same boxes the price test measures: the modal frames the dialog with space-6, the body
  // padding, gaps and card tracks come from buy.css, and --u is 1 px at a phone's scale.
  const modalPad = Number(/(\d+)px/.exec(ruleDecls(tokensCss, ':root').get('--bl-space-6'))[1]);
  const bodyPad = uUnits(cssOn(byClass(buyBoard().el, 'sh-dialog__body')[0], 'padding'))[0];
  const listGap = uUnit(cssOn(byClass(buyBoard().el, 'sh-buy__list')[0], 'gap'));
  const cardWidths = (viewport) => {
    const dialog = Math.min(viewport - 2 * modalPad, 920);
    const section = dialog - 2 * bodyPad;
    return {
      primary: Math.max((section - 3 * listGap) / 4, minPrimary),
      secondary: Math.max((section - 2 * listGap) / 3, minSecondary),
      tactical: Math.max((section - listGap) / 2, minTactical),
      utility: section,
    };
  };
  for (const viewport of [320, 390, 412]) {
    for (const [slot, width] of Object.entries(cardWidths(viewport))) {
      assert.ok(width >= 44, `${viewport} px wide: a ${slot} card is ${width.toFixed(2)} px, over the 44 px thumb target`);
    }
  }
});
