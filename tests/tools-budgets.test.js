// tools/lib/budgets.mjs (Tier 6.2, DS349): CONTRACT 9.4's draw budgets as data, and the
// breach check bench-gpu asserts against. The high numbers are the contract's, not picked
// here; low/medium reuse them by the derivation in budgets.mjs's header (authored preset
// construction bounds draw cost at <= high), and CI's budgets legs run exactly the
// budgeted presets — pinned below so a leg and its ceilings cannot drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUDGETED_PRESETS, DRAW_BUDGETS, PRESET_DRAW_BUDGETS, budgetBreaches } from '../tools/lib/budgets.mjs';

const AT_HIGH_LIMIT = { drawCalls: 250, drawCallsMax: 250, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000 };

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
    'drydock|base': { drawCalls: 250, drawCallsMax: 250, triangles: 700000, shadowCalls: 150, shadowTriangles: 350000 },
    'sandhaven|base': { drawCalls: 251, drawCallsMax: 260, triangles: 100, shadowCalls: 150, shadowTriangles: 350001 },
  };
  assert.deepEqual(budgetBreaches(table), [
    'sandhaven|base: drawCalls 251 > 250',
    'sandhaven|base: drawCallsMax 260 > 250',
    'sandhaven|base: shadowTriangles 350001 > 350000',
  ], 'the per-view maximum is gated too, not just the median (critic MEDIUM)');
});

test('budgets: per-preset ceilings apply at low and medium — a measurement over the ceiling fails there too', () => {
  const over = { 'cordon|base': { drawCalls: 251, drawCallsMax: 250, triangles: 700001, shadowCalls: 150, shadowTriangles: 0 } };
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
  const breaches = budgetBreaches({ 'cordon|base': { drawCalls: NaN, drawCallsMax: 0, triangles: 10, shadowCalls: 0, shadowTriangles: 0 } });
  assert.equal(breaches.length, 1);
  assert.match(breaches[0], /cordon\|base: drawCalls unmeasured/);
  const lowBreaches = budgetBreaches({ 'cordon|base': { drawCalls: 10, drawCallsMax: 0, triangles: 10, shadowCalls: 0 } }, 'low');
  assert.deepEqual(lowBreaches, ['cordon|base: shadowTriangles unmeasured'], 'a missing field breaches at low too');
});

test("budgets: CI's bench-gpu legs run exactly the budgeted presets, and the bench asserts per requested preset", () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const ciQualities = [...ci.matchAll(/bench-gpu\.mjs[^\n]*--quality=(\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(ciQualities)].sort(), [...BUDGETED_PRESETS].sort(), 'ci.yml bench-gpu legs and BUDGETED_PRESETS name the same presets');
  assert.equal(ciQualities.length, BUDGETED_PRESETS.length, 'one leg per budgeted preset (no preset runs unbudgeted, none twice)');

  // bench-gpu cannot run under Node tests (Chrome/WebGL), so its wiring is source-pinned:
  // the gate must apply the requested preset's ceilings and trust the measured preset.
  const bench = readFileSync(new URL('../tools/bench-gpu.mjs', import.meta.url), 'utf8');
  assert.match(bench, /BUDGETED_PRESETS\.includes\(QUALITY\)/, 'bench-gpu asserts for every budgeted preset, not high alone');
  assert.match(bench, /budgetBreaches\(results\.table, QUALITY\)/, 'bench-gpu applies the requested preset\'s ceilings');
  assert.match(bench, /s\.preset !== QUALITY/, 'bench-gpu refuses a page-side preset fallback for every budgeted preset');
});
