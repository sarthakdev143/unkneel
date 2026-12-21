// shared/progression.js: the level curve, the unlock catalogue, camo tints
// and loadout slots (pure, shared by the server and the client).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL_MAX, xpToNext, totalXpFor, levelInfo, loadoutSlotsFor, unlocksBetween, UNLOCKS, UNLOCK_BY_ID, CAMO_TINTS,
  CAMO_PATTERN_KINDS, CAMO_PATTERNS, CAMO_MAX_VALUE, CAMO_METAL_MAX, CAMO_WARMUP, camoSpec, camoMean,
} from '../shared/progression.js';

test('curve: xpToNext 1→800, 2→870, 3→930, 4→990, 10→1330, 99→5490, 100→0; totalXpFor(100) = 319660 ≈ 200 typical counted matches', () => {
  assert.equal(LEVEL_MAX, 100);
  const want = { 1: 800, 2: 870, 3: 930, 4: 990, 10: 1330, 99: 5490, 100: 0 };
  for (const [level, xp] of Object.entries(want)) assert.equal(xpToNext(Number(level)), xp, `level ${level}`);
  assert.equal(totalXpFor(1), 0);
  assert.equal(totalXpFor(2), 800);
  assert.equal(totalXpFor(3), 1670);
  assert.equal(totalXpFor(100), 319660);
  // A typical counted match: 1 kill (100) + win (500) + complete (250) + first of day (750) = 1,600
  // (the counted TDM win in tests/server-accounts-record.test.js). Level 100 is 200 ± 25 of those.
  const TYPICAL_MATCH_XP = 1600;
  assert.ok(Math.abs(totalXpFor(100) / TYPICAL_MATCH_XP - 200) <= 25, `level 100 is ${totalXpFor(100) / TYPICAL_MATCH_XP} typical matches`);
  // Early pacing: cumulative XP to level 10 stays within ±25% of the old quadratic's 12,140.
  assert.ok(Math.abs(totalXpFor(10) / 12140 - 1) <= 0.25, `level 10 is ${totalXpFor(10)} XP`);
  for (let l = 1; l < LEVEL_MAX; l++) assert.ok(xpToNext(l + 1) >= xpToNext(l) || l + 1 === LEVEL_MAX, `monotone at ${l}`);
});

test('levelInfo: 0 → {1,0,800}; 799 → level 1; 800 → {2,0,870}; 2850 → {4,250,990}; 10^9 → {100,0,0}', () => {
  assert.deepEqual(levelInfo(0), { level: 1, into: 0, need: 800 });
  assert.equal(levelInfo(799).level, 1);
  assert.deepEqual(levelInfo(800), { level: 2, into: 0, need: 870 });
  assert.deepEqual(levelInfo(2850), { level: 4, into: 250, need: 990 });
  assert.deepEqual(levelInfo(1e9), { level: 100, into: 0, need: 0 });
  assert.deepEqual(levelInfo(totalXpFor(100)), { level: 100, into: 0, need: 0 });
  assert.deepEqual(levelInfo(totalXpFor(100) - 1), { level: 99, into: xpToNext(99) - 1, need: xpToNext(99) });
  assert.deepEqual(levelInfo(-5), { level: 1, into: 0, need: 800 });
  assert.deepEqual(levelInfo(Number.NaN), { level: 1, into: 0, need: 800 });
});

test('unlocks: ids unique, every kind present, levels 1..100, every level 2..10 unlocks at least one item, unlocksBetween(1, 5) = [t_rifleman, sand, card_grid, t_operator, slot_2]', () => {
  const ids = UNLOCKS.map((u) => u.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...new Set(UNLOCKS.map((u) => u.kind))].sort(), ['badge', 'camo', 'card', 'slot', 'title']);
  for (const u of UNLOCKS) {
    assert.ok(Number.isInteger(u.level) && u.level >= 1 && u.level <= 100, u.id);
    assert.ok(typeof u.name === 'string' && u.name.length > 0, u.id);
    assert.equal(UNLOCK_BY_ID[u.id], u);
  }
  for (let l = 2; l <= 10; l++) assert.ok(UNLOCKS.some((u) => u.level === l), `level ${l} unlocks something`);
  assert.deepEqual(unlocksBetween(1, 5), ['t_rifleman', 'sand', 'card_grid', 't_operator', 'slot_2']);
  assert.deepEqual(unlocksBetween(5, 5), []);
  assert.deepEqual(unlocksBetween(9, 10), ['t_breacher', 'badge_10']);
  assert.equal(UNLOCKS.filter((u) => u.kind === 'camo').length, 12);
  // Equips are stored by id: a rename or a re-level would orphan saved camos. The tints feed RULES_HASH.
  assert.deepEqual(UNLOCKS.filter((u) => u.kind === 'camo').map((u) => [u.id, u.level, u.tint]), [
    ['stock', 1, null], ['sand', 3, 0x907a57], ['olive', 6, 0x5e5f3c], ['slate', 9, 0x6b757f], ['arctic', 12, 0x8f979c], ['crimson', 18, 0x724541],
    ['cobalt', 24, 0x476498], ['ember', 32, 0x925428], ['jade', 40, 0x427763], ['obsidian', 50, 0x252430], ['gilded', 75, 0xd9ae58], ['apex', 100, 0x473623],
  ]);
  assert.equal(UNLOCKS.filter((u) => u.kind === 'card').length, 10);
  assert.equal(UNLOCKS.filter((u) => u.kind === 'title').length, 16);
  assert.deepEqual(UNLOCKS.filter((u) => u.kind === 'badge').map((u) => [u.id, u.level, u.name]), [
    ['badge_10', 10, 'Tier I'], ['badge_20', 20, 'Tier II'], ['badge_30', 30, 'Tier III'], ['badge_40', 40, 'Tier IV'], ['badge_50', 50, 'Tier V'],
    ['badge_60', 60, 'Tier VI'], ['badge_70', 70, 'Tier VII'], ['badge_80', 80, 'Tier VIII'], ['badge_90', 90, 'Tier IX'], ['badge_100', 100, 'Tier X'],
  ]);
  assert.deepEqual(UNLOCKS.filter((u) => u.kind === 'slot').map((u) => [u.id, u.level]), [['slot_2', 5], ['slot_3', 15]]);
  assert.equal(UNLOCK_BY_ID.t_centurion.level, 100);
  // Id stable for saved profiles; the label must not collide with the Warden-H weapon (CRITIQUE 19.13).
  assert.deepEqual([UNLOCK_BY_ID.t_warden.level, UNLOCK_BY_ID.t_warden.name], [35, 'Sentinel']);
  assert.ok(!/warden/i.test(UNLOCK_BY_ID.t_warden.name), 'the title does not share the battle rifle\'s name');
  assert.equal(UNLOCK_BY_ID.card_gold.name, 'Gold Leaf');
  assert.equal(CAMO_TINTS.stock, null);
  assert.deepEqual(Object.keys(CAMO_TINTS), UNLOCKS.filter((u) => u.kind === 'camo').map((u) => u.id));
  assert.ok(Object.isFrozen(UNLOCKS) && Object.isFrozen(UNLOCKS[0]));
});

/** sRGB hex -> linear [r, g, b], the inverse of the sRGB transfer curve (an independent copy). */
const linear = (hex) => [16, 8, 0].map((s) => {
  const c = ((hex >> s) & 255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const brightest = (hex) => Math.max((hex >> 16) & 255, (hex >> 8) & 255, hex & 255) / 255;

test('camo patterns: every camo but stock names a pattern kind and a palette of 2-4 colours; every kind is used; the top tiers (level 50+) are the premium metal; no two camos look alike', () => {
  const camos = UNLOCKS.filter((u) => u.kind === 'camo');
  assert.deepEqual(CAMO_PATTERN_KINDS, ['woodland', 'digital', 'tiger', 'splinter', 'metal']);
  assert.equal(UNLOCK_BY_ID.stock.pattern, null);
  assert.equal(UNLOCK_BY_ID.stock.palette, null);
  assert.equal(camoSpec('stock'), null, 'stock draws the model\'s own finishes');
  assert.equal(camoSpec('nope'), null);
  assert.equal(camoSpec('card_grid'), null, 'not a camo');
  const looks = new Set();
  for (const u of camos.filter((c) => c.id !== 'stock')) {
    assert.ok(CAMO_PATTERN_KINDS.includes(u.pattern), `${u.id}: pattern ${u.pattern}`);
    assert.ok(Array.isArray(u.palette) && u.palette.length >= 2 && u.palette.length <= 4, `${u.id}: 2-4 colours`);
    for (const c of u.palette) assert.ok(Number.isInteger(c) && c >= 0 && c <= 0xffffff, `${u.id}: ${c}`);
    assert.ok(Object.isFrozen(u.palette));
    assert.equal(camoSpec(u.id), u);
    const look = `${u.pattern}:${u.palette.join(',')}`;
    assert.ok(!looks.has(look), `${u.id} looks like another camo`);
    looks.add(look);
  }
  for (const kind of CAMO_PATTERN_KINDS) assert.ok(camos.some((u) => u.pattern === kind), `${kind} is used`);
  // The warm-up list: one camo per kind, in kind order (compiling them compiles every camo's program).
  assert.deepEqual(CAMO_WARMUP.map((id) => UNLOCK_BY_ID[id].pattern), [...CAMO_PATTERN_KINDS]);
  assert.ok(Object.isFrozen(CAMO_WARMUP));
  for (const u of camos) if (u.level >= 50) assert.equal(u.pattern, 'metal', `${u.id} (level ${u.level}) is a premium finish`);
});

test('camo cover and mean: each kind says how much of a gun each palette slot covers (4 slots, sum 1; a short palette\'s last colour takes the rest); tint = CAMO_TINTS = the cover-weighted mean, taken in linear light', () => {
  for (const kind of CAMO_PATTERN_KINDS) {
    const cover = CAMO_PATTERNS[kind].cover;
    assert.equal(cover.length, 4, kind);
    for (const w of cover) assert.ok(w >= 0 && w <= 1, `${kind}: ${w}`);
    assert.ok(Math.abs(cover.reduce((a, b) => a + b, 0) - 1) < 1e-9, `${kind} covers the whole gun`);
  }
  for (const u of UNLOCKS.filter((c) => c.kind === 'camo' && c.pattern)) {
    const cover = CAMO_PATTERNS[u.pattern].cover;
    const want = [0, 0, 0];
    cover.forEach((w, i) => linear(u.palette[Math.min(i, u.palette.length - 1)]).forEach((v, k) => (want[k] += w * v)));
    const got = linear(u.tint);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) < 0.004, `${u.id}: channel ${k} ${got[k]} vs ${want[k]}`);
    assert.equal(CAMO_TINTS[u.id], u.tint);
    assert.equal(camoMean(u.pattern, u.palette), u.tint);
  }
  // A two-colour palette: its second colour takes slots 1-3.
  const two = camoMean('woodland', [0x000000, 0xffffff]);
  const rest = 1 - CAMO_PATTERNS.woodland.cover[0];
  assert.ok(Math.abs(linear(two)[0] - rest) < 0.004);
});

test('camo brightness: no painted palette colour is lighter than CAMO_MAX_VALUE (a white camo blows out in the sun); a metal one is reflectance, never diffuse, and stays under CAMO_METAL_MAX', () => {
  assert.equal(CAMO_MAX_VALUE, 0.75);
  assert.ok(CAMO_METAL_MAX > CAMO_MAX_VALUE && CAMO_METAL_MAX <= 1);
  for (const u of UNLOCKS.filter((c) => c.kind === 'camo' && c.pattern)) {
    const cap = u.pattern === 'metal' ? CAMO_METAL_MAX : CAMO_MAX_VALUE;
    for (const c of u.palette) assert.ok(brightest(c) <= cap + 1e-9, `${u.id}: ${c.toString(16)} over ${cap}`);
  }
  assert.ok(brightest(UNLOCK_BY_ID.arctic.tint) > 0.55, 'arctic still reads light');
});

test('loadoutSlotsFor: 4→1, 5→2, 14→2, 15→3', () => {
  assert.equal(loadoutSlotsFor(1), 1);
  assert.equal(loadoutSlotsFor(4), 1);
  assert.equal(loadoutSlotsFor(5), 2);
  assert.equal(loadoutSlotsFor(14), 2);
  assert.equal(loadoutSlotsFor(15), 3);
  assert.equal(loadoutSlotsFor(100), 3);
});
