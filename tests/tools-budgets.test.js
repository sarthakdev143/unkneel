// tools/lib/budgets.mjs (Tier 6.2): CONTRACT 9.4's preset-high budgets as data, and the
// breach check bench-gpu asserts against. The numbers are the contract's, not picked here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAW_BUDGETS, budgetBreaches } from '../tools/lib/budgets.mjs';

test('budgets: the CONTRACT 9.4 high-preset numbers', () => {
  assert.deepEqual({ ...DRAW_BUDGETS }, { drawCalls: 250, drawCallsMax: 250, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000 });
});

test('budgets: breaches name the map, the field and both numbers; numbers at the limit pass', () => {
  const table = {
    'drydock|base': { drawCalls: 250, drawCallsMax: 250, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000 },
    'sandhaven|base': { drawCalls: 251, drawCallsMax: 260, triangles: 100, shadowCalls: 150, shadowTriangles: 350001 },
  };
  assert.deepEqual(budgetBreaches(table), [
    'sandhaven|base: drawCalls 251 > 250',
    'sandhaven|base: drawCallsMax 260 > 250',
    'sandhaven|base: shadowTriangles 350001 > 350000',
  ], 'the per-view maximum is gated too, not just the median (critic MEDIUM)');
});

test('budgets: an unmeasured entry is a breach, not a pass', () => {
  const breaches = budgetBreaches({ 'cordon|base': { drawCalls: NaN, drawCallsMax: 0, triangles: 10, shadowCalls: 0, shadowTriangles: 0 } });
  assert.equal(breaches.length, 1);
  assert.match(breaches[0], /cordon\|base: drawCalls unmeasured/);
});
