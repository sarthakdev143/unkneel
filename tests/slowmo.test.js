// The slow-motion beat (CONTRACT 7.5 "The outcome moment"): the world bends time for the outcome's
// card and runs on. client/src/game/slowmo.js is the shape of that beat: pure, with no clock of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SLOWMO, SLOWMO_LENGTH, timeScaleAt, slowAmountAt } from '../client/src/game/slowmo.js';

test('the beat: the time comes down, holds, and comes back', () => {
  assert.equal(timeScaleAt(0), 1, 'at rest the world runs at its own speed');
  assert.equal(timeScaleAt(-1), 1, 'and before the beat');
  assert.equal(timeScaleAt(SLOWMO.IN), SLOWMO.RATE, 'the time is fully down after IN');
  assert.equal(timeScaleAt(SLOWMO.IN + SLOWMO.HOLD), SLOWMO.RATE, 'and it holds');
  assert.equal(timeScaleAt(SLOWMO_LENGTH), 1, 'and the world runs on again');
  assert.equal(timeScaleAt(SLOWMO_LENGTH + 10), 1, 'and stays that way');
});

test('the bend never steps, never rises above the rate and never leaves the beat', () => {
  let last = 1;
  for (let t = 0; t <= SLOWMO_LENGTH + 0.5; t += 1 / 120) {
    const s = timeScaleAt(t);
    assert.ok(s >= SLOWMO.RATE - 1e-9 && s <= 1 + 1e-9, `the rate stays between RATE and 1 (${s} at ${t})`);
    if (t <= SLOWMO.IN + SLOWMO.HOLD) assert.ok(s <= last + 1e-9, 'it only comes down while it is coming down');
    last = s;
  }
  assert.equal(SLOWMO_LENGTH, SLOWMO.IN + SLOWMO.HOLD + SLOWMO.OUT, 'the beat is the three parts of it');
  const mid = SLOWMO.IN + SLOWMO.HOLD + SLOWMO.OUT / 2;
  assert.ok(timeScaleAt(mid) > SLOWMO.RATE && timeScaleAt(mid) < 1, 'half way back, the time is between the rate and real speed');
});

test('the amount of the bend: 0 at rest, 1 at the bottom, and it is the rate own bend', () => {
  assert.equal(slowAmountAt(0), 0);
  assert.equal(slowAmountAt(SLOWMO.IN), 1);
  assert.equal(slowAmountAt(SLOWMO_LENGTH), 0);
  for (const t of [0.1, 0.5, 1.2, 2.0]) {
    const a = slowAmountAt(t);
    assert.ok(a >= 0 && a <= 1, 'the amount is between 0 and 1');
    assert.ok(Math.abs(a - (1 - timeScaleAt(t)) / (1 - SLOWMO.RATE)) < 1e-9, 'the amount follows the rate');
  }
});
