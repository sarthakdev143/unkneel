// The loadout's soldier preview (client/src/ui/shell/soldierPreview.js): one body, built lazily
// from ctx.characters, its gun and camo following the selection, released once. A fake
// characters manager stands in: no three.js and no WebGL here.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEAM } from '../shared/constants.js';
import { BASE_YAW } from '../client/src/render/studio.js';
import { createSoldierPreview } from '../client/src/ui/shell/soldierPreview.js';
import { previewBaseYaw } from '../client/src/ui/shell/previewStage.js';

function fakeCtx(game = undefined) {
  const calls = { build: [], weapon: [], camo: [], disposed: 0 };
  const object = { userData: {}, name: 'soldier' };
  const animator = {
    setWeapon: (id) => calls.weapon.push(id),
    setCamo: (id) => calls.camo.push(id),
  };
  const characters = {
    buildSoldier(opts) {
      calls.build.push(opts);
      return { object, animator, dispose: () => calls.disposed++ };
    },
  };
  return { calls, object, ctx: { characters, game } };
}

test('built lazily, once: the body arrives with the first show(), in the local player\'s team at lod 1, turned for the stage', () => {
  const game = { getLocalId: () => 7, getTeamOf: (id) => (id === 7 ? TEAM.BRAVO : TEAM.NONE) };
  const { calls, object, ctx } = fakeCtx(game);
  const preview = createSoldierPreview(ctx);
  assert.equal(preview.object, null, 'nothing built before it is shown');
  assert.deepEqual(calls.build, []);
  preview.show('vesper', 'arctic');
  assert.deepEqual(calls.build, [{ team: TEAM.BRAVO, lod: 1, weaponId: 'vesper' }]);
  assert.equal(preview.object, object);
  assert.equal(object.userData.previewYaw, Math.PI - 0.35);
  preview.show('kr7', 'jade');
  preview.show('knife', 'stock');
  assert.equal(calls.build.length, 1, 'one body for the whole panel');
  assert.deepEqual(calls.weapon, ['vesper', 'kr7', 'knife']);
  assert.deepEqual(calls.camo, ['arctic', 'jade', 'stock']);
});

test('team: ALPHA unless the local player is on BRAVO (no game, an FFA match, a game without a team)', () => {
  const cases = [undefined, { getLocalView: () => ({ active: true }) }, { getLocalView: () => ({ team: TEAM.NONE }) }, { getLocalId: () => 1, getTeamOf: () => TEAM.NONE }];
  for (const game of cases) {
    const { calls, ctx } = fakeCtx(game);
    createSoldierPreview(ctx).show('kr7', 'stock');
    assert.deepEqual(calls.build, [{ team: TEAM.ALPHA, lod: 1, weaponId: 'kr7' }], JSON.stringify(game));
  }
  // The local view's team, when the game exposes one, wins over the roster lookup.
  const fromView = fakeCtx({ getLocalView: () => ({ team: TEAM.BRAVO }), getLocalId: () => 1, getTeamOf: () => TEAM.ALPHA });
  createSoldierPreview(fromView.ctx).show('kr7', 'stock');
  assert.deepEqual(fromView.calls.build, [{ team: TEAM.BRAVO, lod: 1, weaponId: 'kr7' }]);
});

test('dispose: releases the body once, a second call does nothing, and nothing is built after it', () => {
  const { calls, ctx } = fakeCtx();
  const preview = createSoldierPreview(ctx);
  preview.show('kr7', 'stock');
  preview.dispose();
  preview.dispose();
  assert.equal(calls.disposed, 1);
  assert.equal(preview.object, null);
  preview.show('p9', 'jade');
  assert.equal(calls.build.length, 1, 'a disposed preview never builds another body');
  assert.deepEqual(calls.weapon, ['kr7'], 'nor reaches into the released one');
  // A preview disposed before it was ever shown has nothing to release and does not throw.
  const other = createSoldierPreview(fakeCtx().ctx);
  other.dispose();
  other.dispose();
});

test('stage yaw: a preview object turns to its own previewYaw (the soldier), else the weapons quarter turn; drag adds to it', () => {
  const soldier = { userData: { previewYaw: Math.PI - 0.35 } };
  assert.equal(previewBaseYaw(soldier), Math.PI - 0.35, 'the soldier\'s own three-quarter yaw');
  assert.equal(previewBaseYaw({ userData: {} }), BASE_YAW, 'a weapon keeps the quarter turn');
  assert.equal(previewBaseYaw({}), BASE_YAW, 'an object without userData too');
  assert.equal(previewBaseYaw(null), BASE_YAW, 'and nothing at all');
  assert.equal(previewBaseYaw({ userData: { previewYaw: NaN } }), BASE_YAW, 'non-finite falls back');
  assert.equal(previewBaseYaw({ userData: { previewYaw: Infinity } }), BASE_YAW);
  // The stage stores the base on set() and render turns the pivot by it plus the drag angle
  // (angle reset on set()). Kept as a pin: createPreviewStage builds its own WebGLRenderer, so
  // set()/render() have no headless seam here (previewBaseYaw itself is driven above).
  const src = readFileSync(new URL('../client/src/ui/shell/previewStage.js', import.meta.url), 'utf8');
  assert.match(src, /baseYaw = previewBaseYaw\(object\);/, 'set() takes the base from the object');
  assert.match(src, /pivot\.rotation\.y = baseYaw \+ angle;/, 'render() turns the pivot by base + drag');
  assert.match(src, /angle = 0;/, 'set() still resets the drag angle');
});
