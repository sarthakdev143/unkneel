// shared/progression.js: the level curve, the unlock catalogue, camo tints
// and loadout slots (pure, shared by the server and the client).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL_MAX, xpToNext, totalXpFor, levelInfo, loadoutSlotsFor, unlocksBetween, UNLOCKS, UNLOCK_BY_ID, CAMO_TINTS,
} from '../shared/progression.js';

test('curve: xpToNext 1→800, 2→920, 3→1050, 4→1190, 10→2120, 99→41370, 100→0; |totalXpFor(100) − 1616967| ≤ 500', () => {
  assert.equal(LEVEL_MAX, 100);
  const want = { 1: 800, 2: 920, 3: 1050, 4: 1190, 10: 2120, 99: 41370, 100: 0 };
  for (const [level, xp] of Object.entries(want)) assert.equal(xpToNext(Number(level)), xp, `level ${level}`);
  assert.equal(totalXpFor(1), 0);
  assert.equal(totalXpFor(2), 800);
  assert.equal(totalXpFor(3), 1720);
  assert.ok(Math.abs(totalXpFor(100) - 1616967) <= 500, `totalXpFor(100) = ${totalXpFor(100)}`);
  for (let l = 1; l < LEVEL_MAX; l++) assert.ok(xpToNext(l + 1) >= xpToNext(l) || l + 1 === LEVEL_MAX, `monotone at ${l}`);
});

test('levelInfo: 0 → {1,0,800}; 799 → level 1; 800 → {2,0,920}; 3020 → {4,250,1190}; 10^9 → {100,0,0}', () => {
  assert.deepEqual(levelInfo(0), { level: 1, into: 0, need: 800 });
  assert.equal(levelInfo(799).level, 1);
  assert.deepEqual(levelInfo(800), { level: 2, into: 0, need: 920 });
  assert.deepEqual(levelInfo(3020), { level: 4, into: 250, need: 1190 });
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
  assert.equal(UNLOCKS.filter((u) => u.kind === 'card').length, 10);
  assert.equal(UNLOCKS.filter((u) => u.kind === 'title').length, 16);
  assert.deepEqual(UNLOCKS.filter((u) => u.kind === 'badge').map((u) => [u.id, u.level, u.name]), [
    ['badge_10', 10, 'Tier I'], ['badge_20', 20, 'Tier II'], ['badge_30', 30, 'Tier III'], ['badge_40', 40, 'Tier IV'], ['badge_50', 50, 'Tier V'],
    ['badge_60', 60, 'Tier VI'], ['badge_70', 70, 'Tier VII'], ['badge_80', 80, 'Tier VIII'], ['badge_90', 90, 'Tier IX'], ['badge_100', 100, 'Tier X'],
  ]);
  assert.deepEqual(UNLOCKS.filter((u) => u.kind === 'slot').map((u) => [u.id, u.level]), [['slot_2', 5], ['slot_3', 15]]);
  assert.equal(UNLOCK_BY_ID.t_centurion.level, 100);
  assert.equal(UNLOCK_BY_ID.card_gold.name, 'Gold Leaf');
  assert.equal(CAMO_TINTS.stock, null);
  assert.equal(CAMO_TINTS.sand, 0xc8b48a);
  assert.equal(CAMO_TINTS.apex, 0xf2b84b);
  assert.deepEqual(Object.keys(CAMO_TINTS), UNLOCKS.filter((u) => u.kind === 'camo').map((u) => u.id));
  assert.ok(Object.isFrozen(UNLOCKS) && Object.isFrozen(UNLOCKS[0]));
});

test('loadoutSlotsFor: 4→1, 5→2, 14→2, 15→3', () => {
  assert.equal(loadoutSlotsFor(1), 1);
  assert.equal(loadoutSlotsFor(4), 1);
  assert.equal(loadoutSlotsFor(5), 2);
  assert.equal(loadoutSlotsFor(14), 2);
  assert.equal(loadoutSlotsFor(15), 3);
  assert.equal(loadoutSlotsFor(100), 3);
});
