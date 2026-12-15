// Wave18 F11: validateMap checks a map's sites (CONTRACT 6.10/6.11 - every map's objective
// area): at least one for a full validation, each a real rectangle inside the map's bounds.
// Loose unit-pad validations (spawn minimums given away) keep working for maps built only to
// stand a world up in a test, but a site that IS declared is always checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMap } from '../shared/maps/validate.js';
import { build as buildTestrange } from '../shared/maps/testrange.js';
import { initMaps, loadMap, MAP_IDS } from '../shared/maps/index.js';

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

test('Tier 2.1: every shipped map authors exactly two Demolition sites, sites[0] unchanged', async () => {
  await initMaps({ build: true });
  // The second site per map (the first stays the shipped sites[0] every HUD/beacon already knows).
  const SECOND = {
    drydock: 'sorting', sandhaven: 'halls', railyard: 'track_c', cordon: 'arch_c',
    bluestone: 'yard_c', foundry: 'hall_n', beacon: 'north_headland', graveyard: 'chapel', testrange: 'north',
  };
  for (const id of MAP_IDS) {
    const map = await loadMap(id);
    assert.equal(map.sites.length, 2, `${id}: two sites`);
    assert.equal(map.sites[1].id, SECOND[id], `${id}: second site is ${SECOND[id]}`);
    assert.notEqual(map.sites[1].id, map.sites[0].id, `${id}: sites are distinct`);
    const c = (s) => [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2];
    assert.notDeepEqual(c(map.sites[1]), c(map.sites[0]), `${id}: sites are not the same ground`);
    assert.deepEqual(validateMap(map), [], `${id}: both sites inside the bounds`);
  }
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
