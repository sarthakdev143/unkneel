// client/src/audio/player.js (critic/audit 4.2): a special weapon whose record exists but
// stays silent (no recording of its own — in the game the bank holds no recipes) must fall
// back to the Cinder's blast instead of playing nothing forever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveWeaponRecords } from '../client/src/audio/player.js';

const rec = (id, silent) => ({ id, silent });
const bankOf = (map) => ({ get: (id) => map[id] });

test('weapon records: silent special falls back to Cinder, audible special keeps its own', () => {
  const cinder = rec('shot:cinder', false);
  const hydraSilent = rec('shot:hydra', true);
  const kr7Silent = rec('shot:kr7', true);
  const bank = bankOf({ 'shot:cinder': cinder, 'distant:cinder': rec('distant:cinder', false), 'shot:hydra': hydraSilent, 'distant:hydra': rec('distant:hydra', true), 'shot:kr7': kr7Silent });
  const weapons = resolveWeaponRecords(bank);
  assert.equal(weapons.hydra.shot, cinder, 'silent hydra record: the truthy-but-empty record must not win over the fallback');
  assert.equal(weapons.hydra.distant, bank.get('distant:cinder'), 'distant likewise');
  assert.equal(weapons.kr7.shot, kr7Silent, 'a normal weapon keeps its own record even while its files load (silent flips off on install)');
  assert.equal(weapons.cinder.shot, cinder, 'the special fallback source keeps its own record');

  const hydraOwn = rec('shot:hydra', false);
  const bank2 = bankOf({ 'shot:cinder': cinder, 'shot:hydra': hydraOwn });
  assert.equal(resolveWeaponRecords(bank2).hydra.shot, hydraOwn, 'a special with sound of its own (recipe or files) plays it');

  const bank3 = bankOf({ 'shot:cinder': cinder });
  assert.equal(resolveWeaponRecords(bank3).hydra.shot, cinder, 'a special with no record at all also falls back');
  assert.equal(resolveWeaponRecords(bank3).kr7.shot, undefined, 'a normal weapon with no record stays undefined (silent, as before)');
});
