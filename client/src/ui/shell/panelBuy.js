// The buy board (CONTRACT 6.9): the kit a player buys with the credits they earned, in the buy
// phase (the pre-round). The prices are one table with the server's (shared/economy.js), and the
// board shows the cost the server will charge: the item's price less what was paid for the item in
// that slot in this buy phase. So a swap that costs less says so (a refund), a swap that costs more
// says only the difference, and the item the player carries is marked; the full price sits under
// that line whenever it is not already the full price. The server decides: a press asks, and the
// balance that comes back is the server's, never this board's.
//
// It is a panel of its own (a chunk, like the other panels): over a match the pointer is locked, and
// only a panel gives the mouse back for the click.

import './buy.css';
import { EV } from '../../../../shared/events.js';
import { PHASE } from '../../../../shared/constants.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { BUY_SLOTS, CREDIT_CAP, SCRAP, itemsFor, purchase } from '../../../../shared/economy.js';
import { h, setText, setClass } from './dom.js';
import { dialog } from './frame.js';
import { button } from './controls.js';
import { armClick } from './menuNav.js';
import { createGlyph } from '../hud/glyphs.js';
import { statNumbers } from './arsenalModel.js';
import { formatXp } from '../num.js';

/** The stats a weapon card carries, in the Arsenal's order (arsenalModel.js statNumbers); mobility stays there. */
const CARD_STATS = Object.freeze(['damage', 'range', 'fireRate']);
/** The board's columns, in the order the kit has them (the last is the one-off utility, 6.9). */
const SLOT_TITLE = Object.freeze({ primary: 'Primary', secondary: 'Sidearm', tactical: 'Tactical', utility: 'Utility' });
/** The tactical's short name: the full one ("Smoke Grenade") is too long for a row. */
const TACTICAL_NAME = Object.freeze({ flash: 'Flash', smoke: 'Smoke' });

function glyphIdOf(slot, id) {
  if (slot === 'utility') return 'shield';
  return id;
}

/** What an item is called on the board. */
function nameOf(slot, id) {
  if (slot === 'utility') return id === 'defusekit' ? 'Defuse kit' : id;
  if (slot === 'tactical') return TACTICAL_NAME[id] || EQUIPMENT[id]?.name || id;
  return WEAPONS[id]?.name || id;
}

export function createBuyPanel(ctx, shell) {
  /** slot -> id -> the row and what it shows. */
  const rows = new Map();
  const creditsEl = h('div.sh-buy__amount');
  const streakEl = h('div.sh-buy__streak');
  const noteEl = h('div.sh-buy__note');
  const columns = [];

  for (const slot of BUY_SLOTS) {
    const list = h(`div.sh-buy__list.sh-buy__list--${slot}`);
    const col = h(`div.sh-buy__col.sh-buy__col--${slot}`, null, [h('div.sh-buy__coltitle', { text: SLOT_TITLE[slot] }), list]);
    columns.push(col);
    const byId = new Map();
    rows.set(slot, byId);
    for (const item of itemsFor(slot)) {
      const cost = h('span.sh-buy__cost');
      const priceLine = h('span.sh-buy__price');
      const glyph = createGlyph(glyphIdOf(slot, item.id), 'sh-buy__glyph');
      // A weapon's real numbers, the same ones the Arsenal's bars read (arsenalModel.js statNumbers);
      // gear has no weapon def, so a tactical or the kit carries no stat line.
      const def = WEAPONS[item.id];
      const stats = !def ? [] : CARD_STATS.map((key) => {
        const value = h('span.sh-buy__statv');
        const delta = h('span.sh-buy__delta', { data: { sign: '' } });
        return { key, el: h('span.sh-buy__stat', { data: { stat: key } }, [value, delta]), value, delta };
      });
      const row = h('button.sh-buy__item', {
        type: 'button',
        data: { id: `buy-${slot}-${item.id}`, sound: 'click' },
      }, [
        h('div.sh-buy__top', null, [h('span.sh-buy__name', { text: nameOf(slot, item.id) })]),
        h('div.sh-buy__art', null, [glyph]),
        stats.length ? h('div.sh-buy__stats', null, stats.map((s) => s.el)) : null,
        h('div.sh-buy__bot', null, [cost, priceLine]),
      ]);
      armClick(row, () => buy(slot, item.id));
      list.append(row);
      byId.set(item.id, { el: row, cost, priceLine, price: item.price, def, stats });
    }
  }

  /** The ledger the server last sent: the balance, the loss streak, the kit and what it paid for each slot. */
  const economy = () => ctx.game?.getEconomy?.() || null;
  /**
   * The buy window (6.9): the pre-round (the buy phase), the spawn swap window (the quick buy - the
   * first seconds of a life, where the kit can still change at once, for a price), or a dead player's
   * board (the kit for the life they are waiting for). A purchase outside the window is refused by
   * the server.
   */
  const inBuyPhase = () => {
    const phase = ctx.game?.getPhase?.();
    if (phase === PHASE.PREROUND) return true;
    // The quick buy: the first seconds of a life, where the kit can still change at once, for a price.
    if ((ctx.game?.getSpawnSwap?.() || 0) > 0) return true;
    // A dead player's board is the kit for the life they are waiting for, and only while the round
    // is live: the server's own window (6.9), read the same way here, so the board never offers a
    // purchase the server would refuse.
    const view = ctx.game?.getLocalView?.();
    return phase === PHASE.LIVE && !!view?.active && !view.alive;
  };

  /**
   * Buy an item: the board asks, the server decides. The balance that comes back in the next
   * economy message is what the board then shows.
   */
  function buy(slot, id) {
    const eco = economy();
    if (!eco) return;
    const row = rows.get(slot)?.get(id);
    if (!row || row.el.disabled) return;
    ctx.events.emit(EV.UI_BUY, { slot, id });
  }

  /** What each row says and whether it can be pressed. */
  function sync() {
    const eco = economy();
    const buyable = inBuyPhase();
    setText(creditsEl, eco ? `${formatXp(eco.credits)} ${SCRAP}` : `-- ${SCRAP}`);
    const streak = eco && eco.lossStreak > 0 ? `${eco.lossStreak} round${eco.lossStreak === 1 ? '' : 's'} lost in a row` : '';
    const capped = eco && eco.credits >= CREDIT_CAP ? 'at cap, excess lost' : '';
    setText(streakEl, [streak, capped].filter(Boolean).join(' \u00b7 '));
    setText(noteEl, !eco ? 'This match has no economy.' : buyable ? 'Press a card to buy or swap: each shows its full price and what the swap costs or returns, with damage, range and fire rate. Equipped gear is highlighted.' : 'The buy phase is over: the next one opens with the break.');
    setClass(noteEl, 'is-over', !!eco && !buyable);
    for (const [slot, byId] of rows) {
      const loadout = eco?.loadout || null;
      const paid = eco?.paid?.[slot] ?? 0;
      for (const [id, row] of byId) {
        // The defuse kit is no loadout slot (6.9/6.10): carried comes from the ledger's own flag
        // (PROTOCOL 38), and a carried kit reads Carried and cannot be pressed again (the server
        // would no-op it anyway).
        const mine = slot === 'utility' ? !!eco?.hasDefuseKit : !!loadout && loadout[slot] === id;
        // The cost is the rule's own number (the server charges by it): a swap that costs less
        // gives the difference back, and the balance must cover what is left.
        const buy = eco ? purchase(eco.credits, row.price, paid) : null;
        const cost = buy ? buy.cost : row.price;
        const can = !!buy && buy.ok;
        setText(row.cost, mine ? 'CARRIED' : cost < 0 ? `+${formatXp(-cost)} ${SCRAP}` : `${formatXp(cost)} ${SCRAP}`);
        // The full price under the live line, except when that line already is the full price (empty
        // is hidden by CSS :empty).
        setText(row.priceLine, mine || cost !== row.price ? `Full price ${formatXp(row.price)} ${SCRAP}` : '');
        setClass(row.el, 'is-mine', mine);
        setClass(row.el, 'is-poor', !mine && !can);
        row.el.disabled = !eco || mine || !buyable || !can;
        // What the gun does, and what it adds or gives up against the one in its slot (the Arsenal's
        // own numbers, arsenalModel.js statNumbers): the same def the server shoots with.
        if (row.def) {
          const nums = Object.fromEntries(statNumbers(row.def, WEAPONS[loadout?.[slot]]).map((n) => [n.key, n]));
          for (const s of row.stats) {
            setText(s.value, nums[s.key].text);
            setText(s.delta, nums[s.key].delta);
            s.delta.dataset.sign = nums[s.key].sign;
          }
        }
      }
    }
  }

  const view = dialog({
    name: 'buy',
    kicker: 'Buy phase',
    title: 'Combat preparation',
    width: 920,
    body: [
      h('div.sh-buy__cols', null, columns),
      noteEl,
    ],
    foot: [
      h('div.sh-buy__footleft', null, [
        h('div.sh-buy__credits', null, [h('div.sh-buy__label', { text: 'Balance' }), creditsEl]),
        streakEl,
      ]),
      button('Back to the match', { variant: 'ghost', sound: 'back', onClick: () => shell.closePanel(true) }),
    ],
    onClose: () => shell.closePanel(true),
  });

  const off = ctx.events.on(EV.ECONOMY, sync);

  return {
    el: view.el,
    focusTarget: () => view.el.querySelector('.sh-buy__item:not(:disabled)') || view.el,
    show() {
      sync();
    },
    hide() {},
    update: sync,
    dispose: off,
  };
}
