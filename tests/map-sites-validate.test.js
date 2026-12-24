// Wave18 F11: validateMap checks a map's sites (CONTRACT 6.10/6.11 - every map's objective
// area): at least one for a full validation, each a real rectangle inside the map's bounds.
// Loose unit-pad validations (spawn minimums given away) keep working for maps built only to
// stand a world up in a test, but a site that IS declared is always checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMap } from '../shared/maps/validate.js';
import { MapBuilder } from '../shared/maps/builder.js';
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

test('DS331: siteOf inset shaves every side; the default stays the whole zone', () => {
  const pad = (opts) => {
    const b = new MapBuilder({ id: 'site_inset_pad', name: 'Site Inset Pad' });
    b.bounds([-20, -0.5, -20], [20, 8, 20]);
    b.ground('concrete');
    b.seal();
    b.zone('pad', 'PAD SITE', [-10, -6], [10, 6]);
    b.siteOf('pad', opts);
    return b.finish(LOOSE);
  };
  assert.deepEqual(pad().sites[0], { id: 'pad', name: 'PAD SITE', min: [-10, -6], max: [10, 6] },
    'no opts: the site is the zone rect, byte for byte as before');
  assert.deepEqual(pad({ inset: 2 }).sites[0], { id: 'pad', name: 'PAD SITE', min: [-8, -4], max: [8, 4] },
    'inset 2: two metres off every side, centre unchanged');
  assert.throws(() => pad({ inset: 6 }), /siteOf/, 'an inset that collapses the rect is refused');
  assert.throws(() => pad({ inset: -1 }), /siteOf/, 'a negative inset (expansion past the zone) is refused');
});

test('DS331: no shipped map opts into an inset yet - every site is still its zone rect', async () => {
  await initMaps({ build: true });
  for (const id of MAP_IDS) {
    const map = await loadMap(id);
    for (const s of map.sites) {
      const z = map.zones.find((q) => q.id === s.id);
      assert.ok(z, `${id}: site ${s.id} is a zone`);
      assert.deepEqual([s.min, s.max], [z.min, z.max], `${id}: site ${s.id} equals its zone (no inset authored)`);
    }
  }
});

test('DS333: no shipped map entombs a light inside a solid (CRITIQUE 12.3/27 census)', async () => {
  await initMaps({ build: true });
  for (const id of MAP_IDS) {
    const map = await loadMap(id);
    const entombed = validateMap(map).filter((p) => /^light \d+ .*inside a solid/.test(p));
    assert.deepEqual(entombed, [], `${id}: ${entombed.join('; ')}`);
  }
  // Mutation: plant a light at a solid's centre and the census must bite.
  const planted = structuredClone(buildTestrange());
  const solid = planted.solids.find((s) => s.max.every((v, a) => v - s.min[a] > 0.5));
  assert.ok(solid, 'testrange has a solid thick enough to entomb a light in');
  planted.lights[0].pos = solid.min.map((v, a) => (v + solid.max[a]) / 2);
  assert.ok(validateMap(planted).some((p) => /^light 0 .*inside a solid/.test(p)), 'a light planted inside a solid is caught');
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
