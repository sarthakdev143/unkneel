// The economy's table (CONTRACT 6.9): the prices the board shows and the server charges, the round's
// pay and the refund rule. These are the rules both sides read, so they are pinned here as
// properties: a price that lives in two places is a price that will be wrong in one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUY_SLOTS,
  CREDIT_CAP,
  KILL_CREDITS,
  PRICES,
  ROUND_LOSS_CREDITS,
  ROUND_STREAK_CREDITS,
  ROUND_STREAK_LONG_CREDITS,
  ROUND_WIN_CREDITS,
  START_CREDITS,
  STREAK_LONG,
  hasEconomy,
  itemsFor,
  priceOf,
  purchase,
  roundCredit,
} from '../shared/economy.js';
import { PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS } from '../shared/weapons.js';
import { MODE_IDS, ROUND_MODES } from '../shared/constants.js';

test('every item a kit can hold has a price, and no slot sells an item it cannot hold', () => {
  for (const [slot, ids] of [['primary', PRIMARY_IDS], ['secondary', SECONDARY_IDS], ['tactical', TACTICAL_IDS]]) {
    for (const id of ids) {
      const price = priceOf(slot, id);
      assert.ok(price >= 0, `${slot} ${id} is sold`);
    }
    // A gun is not sold in a slot it cannot go in, and the table never prices a phantom.
    for (const id of Object.keys(PRICES)) {
      const inThisSlot = priceOf(slot, id) >= 0;
      const inAnySlot = BUY_SLOTS.some((s) => priceOf(s, id) >= 0);
      assert.ok(inAnySlot, `${id} is sold somewhere`);
      assert.equal(inThisSlot, ids.includes(id), `${id} in the ${slot} slot`);
    }
  }
});

test('a name the table does not own is not an item, whatever the object inherits', () => {
  for (const slot of BUY_SLOTS) {
    for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty', '']) {
      assert.equal(priceOf(slot, id), -1, `${id} is not sold`);
    }
  }
});

test('the free sidearm is free and every other item costs something', () => {
  assert.equal(priceOf('secondary', 'p9'), 0, 'the P9 is the sidearm every operator has');
  for (const id of Object.keys(PRICES)) {
    if (id === 'p9') continue;
    assert.ok(PRICES[id] > 0, `${id} costs credits`);
  }
});

test('a slot lists its own items, cheapest first', () => {
  for (const slot of BUY_SLOTS) {
    const items = itemsFor(slot);
    assert.ok(items.length > 0, `${slot} sells something`);
    for (let i = 1; i < items.length; i++) assert.ok(items[i - 1].price <= items[i].price, 'cheapest first');
    for (const item of items) assert.equal(item.price, priceOf(slot, item.id), 'the list and the price agree');
  }
});

test('the round\'s pay: a win pays the most, a loss pays less, and a streak pays more the longer it runs', () => {
  assert.equal(roundCredit(true, 0), ROUND_WIN_CREDITS);
  assert.equal(roundCredit(true, 9), ROUND_WIN_CREDITS, 'a win pays the same whatever came before');
  assert.equal(roundCredit(false, 1), ROUND_LOSS_CREDITS);
  assert.equal(roundCredit(false, 2), ROUND_STREAK_CREDITS);
  assert.equal(roundCredit(false, STREAK_LONG), ROUND_STREAK_LONG_CREDITS);
  assert.equal(roundCredit(false, STREAK_LONG + 5), ROUND_STREAK_LONG_CREDITS, 'the bonus stops at its cap');
  // A streak never pays less than the round before it.
  let last = 0;
  for (let streak = 1; streak <= 10; streak++) {
    const credit = roundCredit(false, streak);
    assert.ok(credit >= last, `streak ${streak} pays at least the round before`);
    last = credit;
  }
});

test('the purchase costs the difference, and a swap that costs less refunds it', () => {
  // Buying into an empty slot (nothing paid for it yet) costs the full price.
  const first = purchase(3000, 1700, 0);
  assert.equal(first.ok, true);
  assert.equal(first.cost, 1700);
  assert.equal(first.credits, 1300);
  // Swapping to a cheaper gun refunds the difference: the cost is negative and the balance goes up.
  const down = purchase(1300, 1600, 1700);
  assert.equal(down.ok, true);
  assert.equal(down.cost, -100, 'a cheaper swap costs less than nothing: it gives the difference back');
  assert.equal(down.credits, 1400, 'the balance goes up by the refund');
  // A purchase the balance cannot cover changes nothing.
  const tooDear = purchase(100, 1700, 0);
  assert.equal(tooDear.ok, false);
  assert.equal(tooDear.credits, 100, 'the balance is untouched');
});

test('the balance never goes below zero and never above the cap', () => {
  const broke = purchase(0, 1700, 0);
  assert.equal(broke.ok, false);
  assert.equal(broke.credits, 0);
  const capped = purchase(CREDIT_CAP, 1700, 0);
  assert.equal(capped.credits, Math.min(CREDIT_CAP, CREDIT_CAP - 1700));
  // A refund at the cap is lost, never banked above it.
  const over = purchase(CREDIT_CAP, 0, 500);
  assert.equal(over.credits, CREDIT_CAP, 'the cap holds');
});

test('the economy is in the modes played in rounds, and nowhere else', () => {
  for (const mode of MODE_IDS) assert.equal(hasEconomy(mode), ROUND_MODES.includes(mode), mode);
});

test('the constants are the numbers the contract names', () => {
  assert.equal(START_CREDITS, 800);
  assert.equal(KILL_CREDITS, 200);
  assert.equal(ROUND_WIN_CREDITS, 3000);
  assert.equal(ROUND_LOSS_CREDITS, 1900);
  assert.equal(ROUND_STREAK_CREDITS, 2400);
  assert.equal(ROUND_STREAK_LONG_CREDITS, 2900);
  assert.equal(CREDIT_CAP, 9000);
});
