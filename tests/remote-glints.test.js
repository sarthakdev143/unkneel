// Scope glint gating (entities/remotePlayers.js): only an enemy actually aiming at the
// local player flashes its scope — readable sniper duels without wallhack tells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PFLAG } from '../shared/constants.js';
import { scopeGlintDue } from '../client/src/entities/remotePlayers.js';

// yaw 0 faces -Z (north): an enemy at (0,-20) facing south (yaw PI) aims at a local at origin.
const enemy = (yaw, flags, x = 0, z = -20) => ({ enemy: true, flags, x, z, yaw, weaponId: 'longbow' });
const ADS = PFLAG.ALIVE | PFLAG.ADS;
const HIP = PFLAG.ALIVE;

test('scope glint: only an enemy aiming at the local player, in range, flashes', () => {
  assert.equal(scopeGlintDue(enemy(Math.PI, ADS), 0, 0), true, 'aiming straight at the local eye');
  assert.equal(scopeGlintDue(enemy(Math.PI, HIP), 0, 0), false, 'hip fire: no glass to catch the light');
  assert.equal(scopeGlintDue(enemy(0, ADS), 0, 0), false, 'aiming away: no glint');
  assert.equal(scopeGlintDue({ ...enemy(Math.PI, ADS), enemy: false }, 0, 0), false, 'a teammate never glints at you');
  assert.equal(scopeGlintDue(enemy(Math.PI, ADS, 0, -80), 0, 0), false, 'beyond glint range');
  assert.equal(scopeGlintDue(enemy(Math.PI + 0.35, ADS), 0, 0), false, '20 degrees off the local eye: outside the cone');
  assert.equal(scopeGlintDue(enemy(Math.PI + 0.15, ADS), 0, 0), true, 'just inside the cone still flashes');
});

test('scope glint: only weapons with a magnifying scope reflect the cue', () => {
  const view = enemy(Math.PI, ADS);
  for (const weaponId of ['warden', 'meridian', 'longbow']) {
    assert.equal(scopeGlintDue({ ...view, weaponId }, 0, 0), true, `${weaponId}: magnified scope`);
  }
  for (const weaponId of ['p9', 'kr7', 'vesper', 'hammer', 'knife', '']) {
    assert.equal(scopeGlintDue({ ...view, weaponId }, 0, 0), false, `${weaponId}: no magnifying scope`);
  }
});
