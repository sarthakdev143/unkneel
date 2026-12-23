// The bots' weapon roles: every gun in the catalogue has a row of its own.
//
// A gun with no row used to fall back on the KR-7's, so the bots fought a 12-gauge
// like an assault rifle: they held at rifle range, they did not push, and the
// shotgun's whole reason to exist was lost. Now an unrowed gun (and a typoed
// difficulty) is refused loudly at the lookup, and this file keeps every gun rowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_IDS, WEAPONS } from '../shared/weapons.js';
import { ROLES, SKILLS, getRole, getSkill, deriveRole } from '../server/bots/skill.js';
import { createBotBrain } from '../server/bots/index.js';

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

test('every role distance stays inside its weapon\'s own damage band', () => {
  for (const id of WEAPON_IDS) {
    const w = WEAPONS[id];
    const role = ROLES[id];
    assert.ok(role.near <= role.ideal, `${id} near ${role.near} <= ideal ${role.ideal}`);
    assert.ok(role.ideal <= w.maxRange, `${id} ideal ${role.ideal} <= maxRange ${w.maxRange}`);
    assert.ok(role.far <= w.maxRange, `${id} far ${role.far} <= maxRange ${w.maxRange}`);
    // A launcher's rangeNear/rangeFar are its splash falloff, not its rocket's reach.
    if (w.class === 'launcher') continue;
    assert.ok(role.ideal <= w.rangeNear, `${id} ideal ${role.ideal} <= rangeNear ${w.rangeNear}`);
    assert.ok(role.far <= w.rangeFar, `${id} far ${role.far} <= rangeFar ${w.rangeFar}`);
  }
});

test('role distances are derived from the weapon table, not frozen numbers beside it', () => {
  const kr7 = ROLES.kr7;
  const make = (patch) => deriveRole({ ...WEAPONS.kr7, ...patch }, kr7);
  // A shorter full-damage range drags the preferred distance in with it.
  assert.equal(make({ rangeNear: 10 }).ideal, 10, 'ideal follows a shorter rangeNear');
  // A shorter falloff end drags the closing-in distance in with it.
  assert.equal(make({ rangeFar: 40 }).far, 40, 'far follows a shorter rangeFar');
  // Reach caps far as well.
  assert.equal(make({ maxRange: 30 }).far, 30, 'far follows a shorter maxRange');
  // A wider table leaves the authored tactical preference alone.
  assert.equal(make({ rangeNear: 40, rangeFar: 90 }).ideal, 18, 'widening the table keeps the tuned ideal');
  assert.equal(make({ rangeFar: 90 }).far, 55, 'widening the table keeps the tuned far');
  // A launcher is bounded by rocket reach (maxRange), not its splash falloff band.
  const hydra = deriveRole({ ...WEAPONS.hydra, maxRange: 15 }, ROLES.hydra);
  assert.equal(hydra.ideal, 15);
  assert.equal(hydra.far, 15);
  assert.equal(deriveRole(WEAPONS.hydra, ROLES.hydra).far, 45);
});

test('the Hammer-12 never aims down sights inside its reach, and only it', () => {
  // adsFrom beyond maxRange means "never ADS": the pump shotgun hip-fires only.
  assert.ok(ROLES.hammer.adsFrom > WEAPONS.hammer.maxRange, `hammer adsFrom ${ROLES.hammer.adsFrom} stays beyond maxRange ${WEAPONS.hammer.maxRange}`);
  for (const id of WEAPON_IDS) {
    if (id === 'hammer') continue;
    assert.ok(ROLES[id].adsFrom <= WEAPONS[id].maxRange, `${id} ADS range ${ROLES[id].adsFrom} is within its reach ${WEAPONS[id].maxRange}`);
  }
});

test('the derived roles equal the authored table: the derivation changed no feel', () => {
  const authored = {
    kr7: [3, 18, 55, 9], warden: [6, 30, 80, 7], vesper: [2, 9, 28, 11], hammer: [0, 5, 14, 99],
    longbow: [12, 45, 110, 0], meridian: [10, 42, 100, 3], bulwark: [5, 22, 60, 8], p9: [2, 9, 26, 10],
    mantis: [2, 10, 27, 10], judge: [2, 11, 30, 9], cinder: [0, 6, 16, 5], hydra: [8, 20, 45, 8],
  };
  assert.deepEqual(Object.keys(ROLES).sort(), Object.keys(authored).sort());
  for (const [id, [near, ideal, far, adsFrom]] of Object.entries(authored)) {
    const role = ROLES[id];
    assert.deepEqual([role.near, role.ideal, role.far, role.adsFrom], [near, ideal, far, adsFrom], `${id} distances`);
  }
});

test('a typoed difficulty is refused, not quietly played as regular (CRITIQUE 21.11)', () => {
  for (const tier of ['recruit', 'regular', 'veteran']) {
    assert.equal(getSkill(tier), SKILLS[tier], `${tier} is its own row`);
  }
  assert.throws(() => getSkill('veteren'), /unknown bot difficulty: veteren/, 'a typo must not become a regular bot');
});

test('an unrowed weapon is refused, not fought with the KR-7 role (CRITIQUE 21.5 mirror)', () => {
  assert.throws(() => getRole('railgun'), /unknown weapon role: railgun/, 'a gun with no row must stop the lookup, not borrow a rifle');
});

test('the brain factory refuses an unknown difficulty at the door (CRITIQUE 21.11)', () => {
  // The room's own settings are validated upstream, so in a live match the tier is
  // always one of the three; the factory is the last door for every other caller
  // (the tuning harness included), and a typo there must not silently seat regulars
  // under the name the caller asked for. It throws before touching the api.
  assert.throws(() => createBotBrain({}, 1, 'nightmare'), /unknown bot difficulty: nightmare/);
});
