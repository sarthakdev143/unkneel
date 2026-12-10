// The economy (CONTRACT 6.9): the credits a player earns round by round and spends in the
// pre-round, on the kit they carry into the round. The prices and the rules are one table
// (shared/economy.js), read by the client (the board shows the prices) and by the server
// (the server charges them). This is the server's half of it: the ledger on a MatchPlayer,
// the pay at the end of a round, the buy in the pre-round and the bots' own shopping.

import { BUY_SLOTS, DEFUSE_KIT_ID, DEFUSE_KIT_PRICE, KILL_CREDITS, START_CREDITS, capCredits, itemsFor, priceOf, purchase, roundCredit } from '../shared/economy.js';
import { hash3 } from '../shared/math.js';
import { ERR } from '../shared/constants.js';
import { sanitizeLoadout } from '../shared/loadouts.js';
import { S2C } from '../shared/protocol.js';

/**
 * The ledger a player carries into a match (CONTRACT 6.9): the balance, the loss streak, what
 * was paid for the kit in the buy phase in play, and the match's kill total when the round in
 * play opened.
 * @returns {{credits: number, lossStreak: number, paid: {primary: number, secondary: number, tactical: number}, hasDefuseKit: boolean, roundKillsBase: number}}
 */
export function createLedger() {
  return {
    credits: START_CREDITS,
    lossStreak: 0,
    /** Slot -> the credits paid for the item in that slot in this buy phase (0 for the kit the player brought). */
    paid: { primary: 0, secondary: 0, tactical: 0 },
    /** The defuse kit bought this buy phase (6.10): the server's flag; the buyer's own ledger
     *  (ledgerOf, PROTOCOL 38) tells that player alone it is carried, so the board can mark it. */
    hasDefuseKit: false,
    /** The player's match kill total when the round in play opened: the round's kills are the difference. */
    roundKillsBase: 0,
  };
}

/**
 * The ledger as it goes on the wire (CONTRACT 6.9): the balance, the loss streak, the kit the
 * player carries, what was paid for each slot in this buy phase, and whether the defuse kit is
 * carried (PROTOCOL 38: the buy board's Utility row reads Carried from it, never from its own guess).
 * @param {any} p a MatchPlayer
 * @returns {{credits: number, lossStreak: number, loadout: object, paid: {primary: number, secondary: number, tactical: number}, hasDefuseKit: boolean}}
 */
export function ledgerOf(p) {
  return {
    credits: p.credits,
    lossStreak: p.lossStreak,
    loadout: sanitizeLoadout(p.room.loadout),
    paid: { primary: p.paid.primary || 0, secondary: p.paid.secondary || 0, tactical: p.paid.tactical || 0 },
    hasDefuseKit: p.hasDefuseKit === true,
  };
}

/**
 * Tell a player its ledger, and that player alone (CONTRACT 6.9): a bot has no socket and is
 * told nothing, and the room is never told.
 * @param {any} p a MatchPlayer
 */
export function sendLedger(p) {
  const conn = p.room.conn;
  if (!conn) return;
  conn.sendMsg(S2C.ECONOMY, ledgerOf(p));
}

/**
 * Tell every human its ledger (CONTRACT 6.9): the round's pay, and the buy phase opening. A bot
 * has no socket and is told nothing.
 * @param {import('./match.js').Match} match
 */
export function sendLedgers(match) {
  for (const p of match.players.values()) {
    if (p.room.isBot) continue;
    sendLedger(p);
  }
}

/**
 * The purchase a player makes (CONTRACT 6.9): what it costs, what is left in the balance, and the
 * kit that comes with it. The cost is the new item's price less what was paid for the item in that
 * slot in this buy phase, so a swap that costs less refunds the difference and no sequence of
 * purchases can mint credits. A purchase of the item already in that slot changes nothing and is not
 * charged. The balance and the kit move together, here, in one place.
 * @param {any} p the MatchPlayer
 * @param {string} slot @param {string} id
 * @returns {{ok: boolean, code?: string, message?: string, credits?: number, loadout?: object, unchanged?: boolean}}
 */
export function buyItem(p, slot, id) {
  // The defuse kit (6.10): a one-off utility, not a loadout slot. Buying it flags the holder for
  // this buy phase and charges the price once; the loadout is untouched (`unchanged`, so the room
  // does not re-equip the player for a purchase that changed no gun).
  if (slot === 'utility') {
    if (id !== DEFUSE_KIT_ID) return { ok: false, code: ERR.BAD_MESSAGE, message: 'That item cannot be bought.' };
    const loadout = sanitizeLoadout(p.room.loadout);
    if (p.hasDefuseKit) return { ok: true, credits: p.credits, loadout, unchanged: true };
    const kit = purchase(p.credits, DEFUSE_KIT_PRICE, 0);
    if (!kit.ok) return { ok: false, code: ERR.NOT_ALLOWED, message: 'Not enough credits.' };
    p.credits = kit.credits;
    p.hasDefuseKit = true;
    return { ok: true, credits: p.credits, loadout, unchanged: true };
  }
  const price = priceOf(slot, id);
  if (price < 0) return { ok: false, code: ERR.BAD_MESSAGE, message: 'That item cannot be bought.' };
  const loadout = sanitizeLoadout(p.room.loadout);
  // The item already in that slot: nothing changes and nothing is charged.
  if (loadout[slot] === id) return { ok: true, credits: p.credits, loadout, unchanged: true };
  const result = purchase(p.credits, price, p.paid[slot] || 0);
  if (!result.ok) return { ok: false, code: ERR.NOT_ALLOWED, message: 'Not enough credits.' };
  p.credits = result.credits;
  // What was paid for the item in that slot in this buy phase: the new item's own price.
  p.paid[slot] = price;
  loadout[slot] = id;
  p.room.loadout = loadout;
  return { ok: true, credits: p.credits, loadout };
}

/**
 * The kills a player scored inside the round in play (CONTRACT 6.9): the match's kill total less
 * the total it stood at when the round opened. Only Demolition has an economy (6.9), and its round
 * pay counts the kills the round saw.
 * @param {import('./match.js').Match} match @param {any} p a MatchPlayer
 * @returns {number}
 */
export function roundKills(match, p) {
  return Math.max(0, (p.score.kills || 0) - (p.roundKillsBase || 0));
}

/**
 * Whether a player took the round that has just ended (CONTRACT 6.9): the side that took it,
 * or the player that took it. A drawn round was won by nobody.
 * @param {any} p a MatchPlayer @param {{team: number, id: number, draw: boolean}} winner
 * @returns {boolean}
 */
function wonRound(p, winner) {
  if (!winner || winner.draw) return false;
  if (winner.id && winner.id === p.id) return true;
  if (winner.team) {
    // The side the player fought the round on: the body it holds, or the roster's side for a
    // player that has not loaded yet.
    const team = p.hasEntity ? p.state.team : p.room.team;
    if (team === winner.team) return true;
  }
  return false;
}

/**
 * The pay for the round that has just ended (CONTRACT 6.9): the round's outcome, the loss
 * streak it makes or breaks, and the kills scored in it. The balance never goes past
 * CREDIT_CAP: the excess is lost, not banked.
 * @param {import('./match.js').Match} match @param {{team: number, id: number, draw: boolean}} winner
 */
export function payRound(match, winner) {
  for (const p of match.players.values()) {
    const won = wonRound(p, winner);
    p.lossStreak = won ? 0 : (p.lossStreak || 0) + 1;
    const pay = roundCredit(won, p.lossStreak) + KILL_CREDITS * roundKills(match, p);
    p.credits = capCredits((p.credits || 0) + pay);
  }
}

/**
 * A buy phase opens (CONTRACT 6.9): what was paid for the kit in the last buy phase is
 * forgotten - the kit you carry into a round is worth nothing back - and the round's kills
 * are counted from here.
 * @param {import('./match.js').Match} match
 */
export function openBuyPhase(match) {
  for (const p of match.players.values()) {
    p.paid = { primary: 0, secondary: 0, tactical: 0 };
    // The defuse kit is bought per buy phase (6.9): an unpurchased one does not carry over.
    p.hasDefuseKit = false;
    p.roundKillsBase = p.score.kills || 0;
  }
}

/**
 * The item a bot buys in a slot: the affordable one a deterministic hash of the bot's id, the
 * round's number and the slot's place picks among. A pure function of its arguments, so the
 * same bot buys the same kit in the same round - and no Math.random anywhere.
 * @param {number} playerId @param {number} round @param {number} slotIndex
 * @param {Array<{id: string, price: number}>} candidates the items the bot can afford
 * @returns {{id: string, price: number}|null}
 */
export function botPick(playerId, round, slotIndex, candidates) {
  if (candidates.length === 0) return null;
  return candidates[hash3(playerId, round, slotIndex) % candidates.length];
}

/**
 * The bots buy too (CONTRACT 6.9): at the break the server buys each bot the sidearm and the
 * tactical it can afford - each the affordable item a deterministic hash picks among. It is bought
 * as a player buys: the same cost rule and the same paid map. The kit goes to the bot's room
 * record, so the next spawn carries it.
 *
 * A bot never trades its **primary**: the gun the roster gives it is the gun it plays with, and
 * a bot that re-rolled it every round would not be the same fighter from one round to the next
 * (a bot with a rifle in one round and a sniper in the next fights two different fights).
 * @param {any} p the bot's MatchPlayer @param {number} round the round the kit is bought for
 */
export function buyBotKit(p, round) {
  for (let i = 0; i < BUY_SLOTS.length; i++) {
    const slot = BUY_SLOTS[i];
    // The primary is the bot's own: it is never traded (see above).
    if (slot === 'primary') continue;
    const paid = p.paid[slot] || 0;
    // What it can afford is the rule's own answer, not the rule written again here.
    const affordable = itemsFor(slot).filter((it) => purchase(p.credits, it.price, paid).ok);
    const pick = botPick(p.id, round, i, affordable);
    if (!pick) continue;
    // The purchase is the server's own: the same price, the same cost rule, the same paid map.
    buyItem(p, slot, pick.id);
  }
}
