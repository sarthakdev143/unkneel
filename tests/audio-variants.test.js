// audio: the single-take ids gain siblings (2026-12-19 variants wave). The bank already
// randomises which file of an id plays (pickVariant), so an id shipped with one file repeats
// that one sound forever. These ids shipped one take each; the recipes now build three takes
// each - recorded siblings where the sourcing hunt found them (the kill's VSCO strikes, the
// drop confirm's metal pings, the unlock's shackle takes, the XP pack's slices), synthesised
// variants of the one recipe where it did not (the stings' voicings, the level-up's layer
// order, the tinnitus partial's pitch). The files, the table and the measured levels land
// with the sequential regen at integration; what is pinned here is the build itself: how
// many variants each recipe builds, and that every source it names is registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RECIPES } from '../tools/sfx/recipes.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';

const EXPECTED = Object.freeze({
  'hit:kill': 3,
  'hit:confirm': 3,
  'sting:match_start': 3,
  'sting:victory': 3,
  'sting:defeat': 3,
  'ui:levelup': 3,
  'ui:xp': 3,
  'ui:unlock': 3,
  'tinnitus': 3,
});

test('variants: the formerly single-take ids each build three takes', () => {
  const byId = new Map(RECIPES.map((r) => [r.id, r]));
  for (const [id, count] of Object.entries(EXPECTED)) {
    const r = byId.get(id);
    assert.ok(r, id + ' has a recipe');
    assert.equal(r.variants, count, id + ': builds ' + count + ' variants');
    assert.equal(typeof r.build, 'function', id + ': build(v, h)');
    assert.ok(r.sources.length >= 1, id + ': names its sources');
    for (const key of r.sources) assert.ok(SOURCES[key], id + ': source ' + key + ' is registered');
    assert.equal(r.build.length >= 1, true, id + ': build takes its variant index');
  }
});

test('variants: the kill is three VSCO triangle strikes, the confirm is the claves and the two medium pings', () => {
  const byId = new Map(RECIPES.map((r) => [r.id, r]));
  assert.deepEqual([...byId.get('hit:kill').sources], ['vscoTriangle', 'vscoTriangleRr2', 'vscoTriangleV1'], 'the kill\'s three strikes');
  // Measured through the recipe's own chain against the outgoing sparkLight tick (2451 Hz,
  // -40 dB at 105 ms): the claves matches its pitch (2434 Hz, 155 ms), the two medium Kenney
  // hits darken it (1275 Hz/110 ms, 1093 Hz/55 ms); the brake drum (1943 Hz, 205 ms) was
  // measured and rejected. Independently re-measured raw this wave: claves 2411 Hz centroid,
  // brake drum 1789 Hz with a >=450 ms ring, medium_000 1060 Hz - same ordering, same picks.
  assert.deepEqual([...byId.get('hit:confirm').sources], ['vscoClaves', 'metalMedium0', 'metalMedium2'], 'the confirm\'s three takes');
});
