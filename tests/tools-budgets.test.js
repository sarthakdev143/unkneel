// tools/lib/budgets.mjs (Tier 6.2, DS349): CONTRACT 9.4's draw budgets as data, and the
// breach check bench-gpu asserts against. The high numbers are the contract's, not picked
// here; low/medium reuse them by the derivation in budgets.mjs's header (authored preset
// construction bounds draw cost at <= high), and CI's budgets legs run exactly the
// budgeted presets — pinned below so a leg and its ceilings cannot drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUDGETED_PRESETS, DRAW_BUDGETS, PRESET_DRAW_BUDGETS, budgetBreaches, presetBreaches } from '../tools/lib/budgets.mjs';

const AT_HIGH_LIMIT = { drawCalls: 250, drawCallsMax: 261, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000, viewCalls: 12 };

test('budgets: the CONTRACT 9.4 high-preset numbers', () => {
  assert.deepEqual({ ...DRAW_BUDGETS }, AT_HIGH_LIMIT);
});

test('budgets: low and medium carry the high ceilings, and exactly the budgeted presets exist (DS349)', () => {
  assert.deepEqual([...BUDGETED_PRESETS], ['low', 'medium', 'high']);
  assert.deepEqual(Object.keys(PRESET_DRAW_BUDGETS).sort(), [...BUDGETED_PRESETS].sort());
  for (const preset of BUDGETED_PRESETS) {
    assert.deepEqual({ ...PRESET_DRAW_BUDGETS[preset] }, AT_HIGH_LIMIT, `${preset} ceilings equal the high numbers`);
  }
  assert.equal(PRESET_DRAW_BUDGETS.high, DRAW_BUDGETS, 'the default table is the high table, not a copy that can drift');
});

test('budgets: breaches name the map, the field and both numbers; numbers at the limit pass', () => {
  const table = {
    'drydock|base': { drawCalls: 250, drawCallsMax: 261, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000, viewCalls: 12 },
    'sandhaven|base': { drawCalls: 251, drawCallsMax: 262, triangles: 100, shadowCalls: 150, shadowTriangles: 350001, viewCalls: 13 },
  };
  assert.deepEqual(budgetBreaches(table), [
    'sandhaven|base: drawCalls 251 > 250',
    'sandhaven|base: drawCallsMax 262 > 261',
    'sandhaven|base: shadowTriangles 350001 > 350000',
    'sandhaven|base: viewCalls 13 > 12',
  ], 'the per-view maximum is gated too, not just the median (critic MEDIUM); CONTRACT 9.8 viewmodel ≤12 gates with it; drawCallsMax 261 carries §9.9 reload carve-out');
});

test('budgets: per-preset ceilings apply at low and medium — a measurement over the ceiling fails there too', () => {
  const over = { 'cordon|base': { drawCalls: 251, drawCallsMax: 261, triangles: 700001, shadowCalls: 150, shadowTriangles: 0, viewCalls: 12 } };
  for (const preset of ['low', 'medium', 'high']) {
    assert.deepEqual(budgetBreaches(over, preset), [
      'cordon|base: drawCalls 251 > 250',
      'cordon|base: triangles 700001 > 700000',
    ], `${preset}: one draw call / one triangle over the ceiling is a breach`);
    assert.deepEqual(budgetBreaches({ 'cordon|base': { ...AT_HIGH_LIMIT } }, preset), [], `${preset}: at the limit passes`);
  }
  // The 1-arg default is preset high, unchanged from the Tier 6.2 gate.
  assert.deepEqual(budgetBreaches(over), budgetBreaches(over, 'high'));
});

test('budgets: an unbudgeted preset throws instead of passing vacuously', () => {
  for (const preset of ['ultra', 'auto', '', 'HIGH']) {
    assert.throws(() => budgetBreaches({}, preset), /no draw budgets for preset/, `preset ${JSON.stringify(preset)} must not assert`);
  }
});

test('budgets: an unmeasured entry is a breach, not a pass', () => {
  const breaches = budgetBreaches({ 'cordon|base': { drawCalls: NaN, drawCallsMax: 0, triangles: 10, shadowCalls: 0, shadowTriangles: 0, viewCalls: 0 } });
  assert.equal(breaches.length, 1);
  assert.match(breaches[0], /cordon\|base: drawCalls unmeasured/);
  const lowBreaches = budgetBreaches({ 'cordon|base': { drawCalls: 10, drawCallsMax: 0, triangles: 10, shadowCalls: 0, viewCalls: 5 } }, 'low');
  assert.deepEqual(lowBreaches, ['cordon|base: shadowTriangles unmeasured'], 'a missing field breaches at low too');
});

test("budgets: CI's bench-gpu legs run exactly the budgeted presets, and the bench asserts per requested preset", () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const ciQualities = [...ci.matchAll(/bench-gpu\.mjs[^\n]*--quality=(\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(ciQualities)].sort(), [...BUDGETED_PRESETS].sort(), 'ci.yml bench-gpu legs and BUDGETED_PRESETS name the same presets');
  assert.equal(ciQualities.length, BUDGETED_PRESETS.length, 'one leg per budgeted preset (no preset runs unbudgeted, none twice)');

  // Behavioural (Tier 6.1 conversion): the bench's gate is presetBreaches (lib/budgets.mjs),
  // which bench-gpu calls with the requested QUALITY — driven here on fixture tables. The
  // ci.yml read above stays (workflow wiring has no importable seam; the ratchet counts it).
  const atLimit = { drawCalls: 250, drawCallsMax: 261, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000, viewCalls: 12 };
  for (const preset of BUDGETED_PRESETS) {
    assert.deepEqual(presetBreaches({ 'drydock|base': { ...atLimit, preset } }, preset), [], `${preset}: measured at the requested preset passes`);
    assert.deepEqual(presetBreaches({ 'drydock|base': { ...atLimit, preset: 'low' } }, preset),
      preset === 'low' ? [] : [`drydock|base: preset low is not ${preset}`], `${preset}: a page-side fallback is refused, not vacuous`);
    assert.deepEqual(presetBreaches({ 'drydock|base': { ...atLimit, drawCalls: 251, preset } }, preset),
      ['drydock|base: drawCalls 251 > 250'], `${preset}: the requested preset's ceilings apply`);
  }
  for (const preset of ['ultra', 'auto', 'HIGH']) {
    assert.deepEqual(presetBreaches({ 'drydock|base': { drawCalls: 99999, preset: 'low' } }, preset), [], `${preset}: unbudgeted presets assert nothing`);
  }
});
