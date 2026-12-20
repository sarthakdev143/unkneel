// The viewmodel's picture of an in-place re-equip (CONTRACT 9.8, the spawn swap 4.3): the gun in the hands
// changes with no holster and the new one is being drawn; the rig plays its switch instead of popping: the
// old gun goes down over the first SWAP_SPLIT of what is left of the draw, the new one comes up over the
// rest, ending exactly when the simulation's draw ends. A real switch, a spawn and the knife are left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSwapBlend, SWAP_SPLIT, ARM_MS } from '../client/src/view/swapBlend.js';
import { ACT } from '../client/src/view/sample.js';
import { WEAPONS } from '../shared/weapons.js';

const frame = (weaponId, act, switchU = 0) => ({ weaponId, def: WEAPONS[weaponId], act, switchU });

const NOW = 1000;

test('the player\'s change, in place mid-life: the old gun goes down, then the new one comes up, inside the new draw', () => {
  const b = createSwapBlend();
  b.apply(frame('kr7', ACT.IDLE), NOW);
  // The pick (LOADOUT_CHANGED, applies now); the server's re-equip lands a couple of steps into the longbow's draw.
  b.arm(NOW);
  const first = frame('longbow', ACT.DRAW, 0.1);
  b.apply(first, NOW + 120);
  assert.equal(b.swappingFrom(), 'kr7');
  assert.deepEqual([first.weaponId, first.act, first.switchU, first.def.id], ['kr7', ACT.HOLSTER, 0, 'kr7'], 'it starts from the old gun at rest: no jump');
  const mid = frame('longbow', ACT.DRAW, 0.1 + 0.9 * SWAP_SPLIT * 0.5);
  b.apply(mid, NOW + 200);
  assert.equal(mid.act, ACT.HOLSTER);
  assert.ok(Math.abs(mid.switchU - 0.5) < 1e-9, 'half way down');
  const up = frame('longbow', ACT.DRAW, 0.1 + 0.9 * (SWAP_SPLIT + (1 - SWAP_SPLIT) * 0.5));
  b.apply(up, NOW + 200);
  assert.deepEqual([up.weaponId, up.act], ['longbow', ACT.DRAW], 'then the new gun comes up');
  assert.ok(Math.abs(up.switchU - 0.5) < 1e-9);
  const end = frame('longbow', ACT.DRAW, 0.9999);
  b.apply(end, NOW + 200);
  assert.ok(end.switchU > 0.999, 'up when the simulation\'s draw is over');
  const idle = frame('longbow', ACT.IDLE);
  b.apply(idle, NOW + 200);
  assert.equal(b.swappingFrom(), '');
  assert.deepEqual([idle.weaponId, idle.act], ['longbow', ACT.IDLE]);
});

test('a real switch (holster, then draw), a spawn after a death and the knife are not touched', () => {
  const b = createSwapBlend();
  b.arm(NOW);
  b.apply(frame('kr7', ACT.IDLE), NOW + 200);
  b.apply(frame('kr7', ACT.HOLSTER, 0.5), NOW + 200);
  const draw = frame('p9', ACT.DRAW, 0.05);
  b.apply(draw, NOW + 200);
  assert.deepEqual([draw.weaponId, draw.act, draw.switchU], ['p9', ACT.DRAW, 0.05], 'the switch already has its holster');
  // Dead (the rig hidden), then the new life draws another gun: nothing to put away.
  b.reset();
  const spawn = frame('hammer', ACT.DRAW, 0);
  b.apply(spawn, NOW + 200);
  assert.deepEqual([spawn.weaponId, spawn.act], ['hammer', ACT.DRAW]);
  // A swap cut short by something else (a reload, the knife): the picture follows the simulation again.
  // The reset above ended the last arm with the life; this pick arms anew, as every pick does.
  b.apply(frame('hammer', ACT.IDLE), NOW + 200);
  b.arm(NOW + 200);
  const swap = frame('longbow', ACT.DRAW, 0);
  b.apply(swap, NOW + 200);
  assert.equal(swap.weaponId, 'hammer');
  const reload = frame('longbow', ACT.RELOAD);
  b.apply(reload, NOW + 200);
  assert.deepEqual([reload.weaponId, reload.act, b.swappingFrom()], ['longbow', ACT.RELOAD, '']);
});

test('the arm outlives a slow frame, and a reset ends it: the re-equip lands at the next rendered frame, whenever that is', () => {
  const b = createSwapBlend();
  b.apply(frame('kr7', ACT.IDLE), NOW);
  b.arm(NOW);
  // A frame-locked client draws the re-equip at its next rendered frame, and a slow frame (a weak
  // laptop, a software renderer at a few frames per second) runs to seconds: the old 2 s arm expired
  // before the landing frame and the blend was silently skipped (CI browser/spawnswap). The arm
  // waits for the re-equip, not for the clock: seconds after the pick it still blends.
  const late = frame('longbow', ACT.DRAW, 0.1);
  b.apply(late, NOW + 6000);
  assert.equal(late.weaponId, 'kr7', 'still blended: the old gun goes down first');
  b.apply(frame('longbow', ACT.IDLE), NOW + 7000);
  // A death or the knife (the rig's resets) ends the arm with the life: the new life's first in-place
  // change is drawn as on main, not blended by an arm armed in the last one.
  b.apply(frame('hammer', ACT.IDLE), NOW + 7100);
  b.arm(NOW + 7100);
  b.reset();
  b.apply(frame('hammer', ACT.IDLE), NOW + 7150);
  const next = frame('longbow', ACT.DRAW, 0);
  b.apply(next, NOW + 7200);
  assert.equal(next.weaponId, 'longbow', 'the reset cleared the arm: drawn as on main');
});

test('an in-place change nobody asked for (the simulation\'s own drop or rise), or one long after the pick, is left as it was', () => {
  const b = createSwapBlend();
  b.apply(frame('kr7', ACT.IDLE), NOW);
  const drop = frame('p9', ACT.DRAW, 0);
  b.apply(drop, NOW + 16);
  assert.deepEqual([drop.weaponId, drop.act, drop.switchU], ['p9', ACT.DRAW, 0], 'not armed: the simulation\'s picture, as on main');
  b.apply(frame('p9', ACT.IDLE), NOW + 600);
  b.arm(NOW + 700);
  const late = frame('hammer', ACT.DRAW, 0);
  b.apply(late, NOW + 700 + ARM_MS + 1);
  assert.equal(late.weaponId, 'hammer', 'the arm ran out');
  // One pick arms one swap.
  b.apply(frame('hammer', ACT.IDLE), NOW + 5000);
  b.arm(NOW + 5000);
  const swap = frame('vesper', ACT.DRAW, 0);
  b.apply(swap, NOW + 5100);
  assert.equal(swap.weaponId, 'hammer', 'armed: the old gun goes down first');
  b.apply(frame('vesper', ACT.IDLE), NOW + 5600);
  const promo = frame('kr7', ACT.DRAW, 0);
  b.apply(promo, NOW + 5700);
  assert.equal(promo.weaponId, 'kr7', 'the arm was used by the swap');
});
