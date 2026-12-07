// The bots' weapon roles: every gun in the catalogue has a row of its own.
//
// A gun with no row falls back on the KR-7's, so the bots fight a 12-gauge like
// an assault rifle: they hold at rifle range, they do not push, and the shotgun's
// whole reason to exist is lost. This file keeps that from happening again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_IDS, WEAPONS } from '../shared/weapons.js';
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


test('a shotgun is fought at shotgun range (a row that drifts to rifle range is a gun nobody can use)', () => {
  for (const id of WEAPON_IDS.filter((w) => WEAPONS[w].class === 'shotgun')) {
    const role = ROLES[id];
    assert.ok(role.ideal <= 10, `${id} fights at ${role.ideal} m: a shotgun is a close weapon`);
    assert.ok(role.far <= 20, `${id} closes in by ${role.far} m, not later`);
    assert.ok(role.push >= 0.5, `${id} pushes (${role.push}): a shotgun is taken to the enemy`);
  }
});

test("the Cinder-12's row is the one that was tuned, and it stays that way", () => {
  // A semi-automatic 12 gauge fights like the pump (close, pushing) but re-fires without a manual
  // cycle: it holds its ground a little more and picks its fights a step further out.
  assert.deepEqual(ROLES.cinder, { near: 0, ideal: 6, far: 16, adsFrom: 5, burst: [1, 1, 1], hold: 0.1, push: 0.72, scoped: false, sidearmBelow: 0 });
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
