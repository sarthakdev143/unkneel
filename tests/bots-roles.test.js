// The bots' weapon roles: every gun in the catalogue has a row of its own.
//
// A gun with no row falls back on the KR-7's, so the bots fight a 12-gauge like
// an assault rifle: they hold at rifle range, they do not push, and the shotgun's
// whole reason to exist is lost. This file keeps that from happening again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_IDS } from '../shared/weapons.js';
import { ROLES, getRole } from '../server/bots/skill.js';

test('every gun has a row of its own: no gun falls back on another gun\'s role', () => {
  for (const id of WEAPON_IDS) {
    assert.ok(ROLES[id], `${id} has a role row`);
    assert.equal(getRole(id), ROLES[id], `${id} is fought with its own role`);
  }
});

test('no role row belongs to a gun that does not exist', () => {
  for (const id of Object.keys(ROLES)) assert.ok(WEAPON_IDS.includes(id), `${id} is a weapon`);
});

test('a role row is whole: the distances, a burst of three and the flag', () => {
  for (const [id, role] of Object.entries(ROLES)) {
    for (const k of ['near', 'ideal', 'far', 'adsFrom', 'hold', 'push', 'sidearmBelow']) {
      assert.equal(Number.isFinite(role[k]), true, `${id}.${k} is a number`);
    }
    assert.equal(role.burst.length, 3, `${id} has a burst for the three ranges`);
    assert.equal(role.burst.every((n) => Number.isFinite(n) && n >= 1), true, `${id} fires at least a round in a burst`);
    assert.equal(typeof role.scoped, 'boolean', `${id}.scoped is a flag`);
    assert.ok(role.ideal >= role.near, `${id} fights at or beyond its near distance`);
    assert.ok(role.far >= role.ideal, `${id} closes in beyond its ideal distance`);
    assert.ok(role.hold >= 0 && role.hold <= 1, `${id}.hold is a chance`);
    assert.ok(role.push >= 0 && role.push <= 1, `${id}.push is a chance`);
  }
});
