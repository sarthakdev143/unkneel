// The currency's one name (CRITIQUE Tier 0.5): every balance, cost and price line reads
// the number with shared/economy.js's SCRAP after it, so the word can never drift between
// panels — and no `$` currency formatting remains anywhere a player reads a balance.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCRAP } from '../shared/economy.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

test('SCRAP is the one currency name, and the vending refusal carries it', opts, async () => {
  const { REFUSAL_TEXT } = await import('../client/src/ui/shell/panelVending.js');
  assert.equal(SCRAP, 'Scrap');
  assert.equal(REFUSAL_TEXT.funds, `Not enough ${SCRAP}.`);
});

test('the mode briefs name the currency through SCRAP (no second spelling)', opts, async () => {
  const { modeBrief } = await import('../client/src/ui/shell/model.js');
  assert.ok(modeBrief('zombies').includes(`spend your ${SCRAP} at the vending machines`), 'Graveyard brief');
  assert.ok(modeBrief('bomb').includes(`The ${SCRAP} you earn buys the kit`), 'Demolition brief');
});

test('no panel formats a balance with a $ sign', opts, async () => {
  const { REFUSAL_TEXT } = await import('../client/src/ui/shell/panelVending.js');
  const { modeBrief } = await import('../client/src/ui/shell/model.js');
  // The rendered strings the constant feeds: the refusal above and the briefs are the
  // importable seams; the buy board's lines are asserted in tests/client-economy.test.js
  // (its `money` oracle prints the same thousands-separated number, never a symbol).
  for (const s of [REFUSAL_TEXT.funds, modeBrief('zombies'), modeBrief('bomb')]) {
    assert.equal(s.includes('$'), false, `no $ in: ${s.slice(0, 48)}…`);
  }
});
