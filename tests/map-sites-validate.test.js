// Wave18 F11: validateMap checks a map's sites (CONTRACT 6.10/6.11 - every map's objective
// area): at least one for a full validation, each a real rectangle inside the map's bounds.
// Loose unit-pad validations (spawn minimums given away) keep working for maps built only to
// stand a world up in a test, but a site that IS declared is always checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMap } from '../shared/maps/validate.js';
import { build as buildTestrange } from '../shared/maps/testrange.js';

const LOOSE = { minTeamSpawns: 0, minFfaSpawns: 0 };

test('F11: a full validation requires at least one site inside the bounds', () => {
  const map = buildTestrange();
  assert.deepEqual(validateMap(map), [], 'testrange as shipped is valid, sites included');
  const noSites = structuredClone(map);
  noSites.sites = [];
  assert.ok(validateMap(noSites).some((p) => /site/.test(p)), 'no site is caught');
  const outside = structuredClone(map);
  outside.sites[0].max[0] = outside.bounds.max[0] + 5;
  assert.ok(validateMap(outside).some((p) => /site/.test(p)), 'a site past the bounds is caught');
  const degenerate = structuredClone(map);
  degenerate.sites[0].max[0] = degenerate.sites[0].min[0];
  assert.ok(validateMap(degenerate).some((p) => /site/.test(p)), 'a degenerate site is caught');
});

test('F11: a declared site is bounds-checked even in a loose validation', () => {
  const map = buildTestrange();
  const outside = structuredClone(map);
  outside.sites[0].min[1] = outside.bounds.min[2] - 1;
  assert.ok(validateMap(outside, LOOSE).some((p) => /site/.test(p)));
  const pad = structuredClone(map);
  pad.sites = [];
  assert.equal(validateMap(pad, LOOSE).some((p) => /site/.test(p)), false,
    'a loose pad without sites is still a pad (existence is the full validation\'s demand)');
});
