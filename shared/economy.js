// The economy (CONTRACT 6.9): the credits a player earns round by round and spends in the pre-round,
// on the kit they carry into the round. One table, read by the client (the board shows the prices)
// and by the server (the server charges them): a price that lives in two places is a price that will
// be wrong in one of them.

import { PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS } from './weapons.js';
import { MODE } from './constants.js';

/** The one name the currency carries everywhere it is shown (Tier 0.5): every balance, cost and
 *  price line reads the number with this after it, so the name can never drift between panels.
 *  One constant, never free text: the varying strings are the numbers, not the word. */
export const SCRAP = 'Scrap';
/** The credits a player starts a match with. */
export const START_CREDITS = 800;
/** The credits a kill scored in a round is worth. */
export const KILL_CREDITS = 200;
/** The credits a won round is worth. */
export const ROUND_WIN_CREDITS = 3000;
/** The credits a lost round is worth. */
export const ROUND_LOSS_CREDITS = 1900;
/** The credits a lost round is worth after two or three losses in a row. */
export const ROUND_STREAK_CREDITS = 2400;
/** The credits a lost round is worth after four or more losses in a row. */
export const ROUND_STREAK_LONG_CREDITS = 2900;
/** A loss streak of this many rounds (this one counted) pays the long bonus. */
export const STREAK_LONG = 4;
/** The balance never goes past this: the excess is lost, not banked. */
export const CREDIT_CAP = 9000;

/**
 * The balance never goes past the cap (CONTRACT 6.9): the excess is lost, not banked. One place,
 * so a purchase and a round's pay cannot disagree about it.
 * @param {number} credits
 * @returns {number}
 */
export function capCredits(credits) {
  return Math.min(CREDIT_CAP, credits);
}

/**
 * The slots the buy board sells, in the order it shows them: the loadout's three, plus `utility`
 * for the one-off purchases (the defuse kit, 6.9) that are no part of a loadout. The kit is bought
 * per buy phase and flagged on the player server-side; it never enters a loadout.
 */
export const BUY_SLOTS = Object.freeze(['primary', 'secondary', 'tactical', 'utility']);
/** The defuse kit's id and price (Valorant's 400): holders defuse in DEFUSE_KIT_MS, not DEFUSE_MS. */
export const DEFUSE_KIT_ID = 'defusekit';
export const DEFUSE_KIT_PRICE = 400;

/**
 * What every item costs. The P9 is free: it is the sidearm every operator has, and a sidearm that
 * cost credits would be a tax on being caught without a gun. The frag grenade and the knife are always
 * carried and are never sold.
 */
export const PRICES = Object.freeze({
  // the primaries
  vesper: 1600,
  kr7: 1700,
  hammer: 1800,
  cinder: 2000,
  meridian: 2200,
  warden: 2400,
  longbow: 2700,
  bulwark: 2900,
  // the sidearms
  p9: 0,
  mantis: 1300,
  judge: 1400,
  // the tacticals
  flash: 250,
  smoke: 300,
  // the utility: the defuse kit (6.10), holders defuse at DEFUSE_KIT_MS
  defusekit: DEFUSE_KIT_PRICE,
});

/**
 * Whether a mode has an economy: **Demolition alone** (6.9). Its rounds are the ones a balance is
 * paid for and spent in; the three continuous modes - Classic, Deathmatch and Stronghold - have no
 * credits, no buy phase and no round pay.
 * @param {string} mode
 * @returns {boolean}
 */
export function hasEconomy(mode) {
  return mode === MODE.DEMOLITION;
}

/**
 * Which board the kit key opens (CONTRACT 6.9): in an economy match the kit is bought, not chosen,
 * so the key opens the buy board; everywhere else it opens the Arsenal. Training (an offline session)
 * has no economy at all - the range is the Arsenal's, as it always was.
 * @param {string} mode @param {boolean} [offline] an offline session (Training)
 * @returns {'buy'|'loadout'}
 */
export function kitPanelFor(mode, offline = false) {
  return hasEconomy(mode) && !offline ? 'buy' : 'loadout';
}

/**
 * The price of an item in a slot, or -1 when the item is not sold in that slot.
 * @param {string} slot @param {string} id
 * @returns {number}
 */
export function priceOf(slot, id) {
  if (typeof id !== 'string') return -1;
  // Only the table's own keys are prices: an inherited name ('constructor') is not an item.
  if (!Object.prototype.hasOwnProperty.call(PRICES, id)) return -1;
  const price = PRICES[id];
  if (slot === 'primary') return PRIMARY_IDS.includes(/** @type {import('./types.js').WeaponId} */ (id)) ? price : -1;
  if (slot === 'secondary') return SECONDARY_IDS.includes(/** @type {import('./types.js').WeaponId} */ (id)) ? price : -1;
  if (slot === 'tactical') return TACTICAL_IDS.includes(id) ? price : -1;
  if (slot === 'utility') return id === DEFUSE_KIT_ID ? price : -1;
  return -1;
}

/**
 * The items a slot sells, cheapest first (the board's column).
 * @param {string} slot
 * @returns {Array<{id: string, price: number}>}
 */
export function itemsFor(slot) {
  const ids = slot === 'primary' ? PRIMARY_IDS : slot === 'secondary' ? SECONDARY_IDS : slot === 'tactical' ? TACTICAL_IDS : slot === 'utility' ? [DEFUSE_KIT_ID] : [];
  const out = [];
  for (const id of ids) {
    const price = priceOf(slot, id);
    if (price >= 0) out.push({ id, price });
  }
  out.sort((a, b) => a.price - b.price || (a.id < b.id ? -1 : 1));
  return out;
}

/**
 * The credits a round is worth: the round's outcome, and the loss streak that pays better the longer
 * it runs.
 * @param {boolean} won whether the round was won
 * @param {number} streak the losses in a row, this one counted
 * @returns {number}
 */
export function roundCredit(won, streak) {
  if (won) return ROUND_WIN_CREDITS;
  const s = Math.max(0, Number(streak) || 0);
  if (s >= STREAK_LONG) return ROUND_STREAK_LONG_CREDITS;
  if (s >= 2) return ROUND_STREAK_CREDITS;
  return ROUND_LOSS_CREDITS;
}

/**
 * What a purchase does to a balance. The cost is the new item's price less what was paid for the item
 * it replaces **in this buy phase**: a swap that costs less refunds the difference, and the balance and
 * the kit move together, so no sequence of purchases can mint credits.
 *
 * @param {number} credits the balance now
 * @param {number} price the new item's price
 * @param {number} paid what was paid for the item in that slot in this buy phase
 * @returns {{ok: boolean, credits: number, cost: number}} the cost is the rule's own number (a
 * negative cost is the refund a cheaper swap gives back)
 */
export function purchase(credits, price, paid) {
  // The balance is a number: a player without a ledger is a player with no credits.
  const balance = Number.isFinite(credits) ? credits : 0;
  const cost = price - Math.max(0, paid || 0);
  if (cost > balance) return { ok: false, credits: balance, cost };
  return { ok: true, credits: capCredits(balance - cost), cost };
}
