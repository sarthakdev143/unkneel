// The Gun Game ladder (CONTRACT 6.1, the modes table): every gun the game has is a rung, and
// the knife is the last one. A gun left off the ladder is a gun nobody meets in a mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GUN_GAME_LADDER, GUN_GAME_LENGTH, gunGameWeapon, gunGameSlot, rungOfWeapon } from '../shared/gungame.js';
import { WEAPON_IDS } from '../shared/weapons.js';
import { MELEE } from '../shared/weapons.js';
import { KNIFE_SLOT } from '../shared/constants.js';

test('the ladder holds every gun the game has, and the knife is the last rung', () => {
  const guns = GUN_GAME_LADDER.filter((id) => id !== MELEE.id);
  assert.deepEqual([...guns].sort(), [...WEAPON_IDS].sort(), 'every gun is a rung, none twice');
  assert.equal(GUN_GAME_LADDER[GUN_GAME_LENGTH - 1], MELEE.id, 'the knife is the last rung');
  assert.equal(new Set(GUN_GAME_LADDER).size, GUN_GAME_LENGTH, 'no rung twice');
});

test('a rung is the gun it names, and it allows only that gun\'s slot', () => {
  for (let rung = 1; rung <= GUN_GAME_LENGTH; rung++) {
    const id = gunGameWeapon(rung);
    assert.equal(rungOfWeapon(id), rung, `${id} is rung ${rung}`);
    assert.equal(gunGameSlot(rung), id === MELEE.id ? KNIFE_SLOT : 0, `${id}: its slot`);
  }
});
