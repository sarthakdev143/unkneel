// The viewmodel's picture of an in-place re-equip (CONTRACT 9.8, the spawn swap 4.3): the gun in the hands
// changes with no holster and the new one is being drawn; the rig plays its switch instead of popping: the
// old gun goes down over the first SWAP_SPLIT of what is left of the draw, the new one comes up over the
// rest, ending exactly when the simulation's draw ends. A real switch, a spawn and the knife are left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSwapBlend, SWAP_SPLIT } from '../client/src/view/swapBlend.js';
import { ACT } from '../client/src/view/sample.js';
import { WEAPONS } from '../shared/weapons.js';

const frame = (weaponId, act, switchU = 0) => ({ weaponId, def: WEAPONS[weaponId], act, switchU });

test('an in-place change of gun mid-life: the old gun goes down, then the new one comes up, inside the new draw', () => {
  const b = createSwapBlend();
  b.apply(frame('kr7', ACT.IDLE));
  // The server's re-equip lands a couple of steps into the longbow's draw (the replayed cmds).
  const first = frame('longbow', ACT.DRAW, 0.1);
  b.apply(first);
  assert.equal(b.swappingFrom(), 'kr7');
  assert.deepEqual([first.weaponId, first.act, first.switchU, first.def.id], ['kr7', ACT.HOLSTER, 0, 'kr7'], 'it starts from the old gun at rest: no jump');
  const mid = frame('longbow', ACT.DRAW, 0.1 + 0.9 * SWAP_SPLIT * 0.5);
  b.apply(mid);
  assert.equal(mid.act, ACT.HOLSTER);
  assert.ok(Math.abs(mid.switchU - 0.5) < 1e-9, 'half way down');
  const up = frame('longbow', ACT.DRAW, 0.1 + 0.9 * (SWAP_SPLIT + (1 - SWAP_SPLIT) * 0.5));
  b.apply(up);
  assert.deepEqual([up.weaponId, up.act], ['longbow', ACT.DRAW], 'then the new gun comes up');
  assert.ok(Math.abs(up.switchU - 0.5) < 1e-9);
  const end = frame('longbow', ACT.DRAW, 0.9999);
  b.apply(end);
  assert.ok(end.switchU > 0.999, 'up when the simulation\'s draw is over');
  const idle = frame('longbow', ACT.IDLE);
  b.apply(idle);
  assert.equal(b.swappingFrom(), '');
  assert.deepEqual([idle.weaponId, idle.act], ['longbow', ACT.IDLE]);
});

test('a real switch (holster, then draw), a spawn after a death and the knife are not touched', () => {
  const b = createSwapBlend();
  b.apply(frame('kr7', ACT.IDLE));
  b.apply(frame('kr7', ACT.HOLSTER, 0.5));
  const draw = frame('p9', ACT.DRAW, 0.05);
  b.apply(draw);
  assert.deepEqual([draw.weaponId, draw.act, draw.switchU], ['p9', ACT.DRAW, 0.05], 'the switch already has its holster');
  // Dead (the rig hidden), then the new life draws another gun: nothing to put away.
  b.reset();
  const spawn = frame('hammer', ACT.DRAW, 0);
  b.apply(spawn);
  assert.deepEqual([spawn.weaponId, spawn.act], ['hammer', ACT.DRAW]);
  // A swap cut short by something else (a reload, the knife): the picture follows the simulation again.
  b.apply(frame('hammer', ACT.IDLE));
  const swap = frame('longbow', ACT.DRAW, 0);
  b.apply(swap);
  assert.equal(swap.weaponId, 'hammer');
  const reload = frame('longbow', ACT.RELOAD);
  b.apply(reload);
  assert.deepEqual([reload.weaponId, reload.act, b.swappingFrom()], ['longbow', ACT.RELOAD, '']);
});
