// The soldier pool of ctx.characters (CONTRACT 9.9): a soldier is costly to
// build (skeleton, skinned mesh, material, held weapon), so the bodies of
// players who leave and of corpses that have faded are kept and handed to the
// next player who needs one.

import { createSoldier } from '../models/character/soldier.js';

/** How many released soldiers are kept; past that they are disposed. */
export const POOL_MAX = 10;

/**
 * @param {() => any} getEnv the characters module's soldier env (it is created in init)
 * @param {number} [max]
 */
export function createSoldierPool(getEnv, max = POOL_MAX) {
  /** @type {any[]} */
  const free = [];
  /** How many soldiers this pool has had to build (a release and a reuse never count): the number of
   * bodies that were made where they should not have been (a check, a test). */
  let created = 0;
  return {
    /**
     * A soldier for a new owner: a released one when there is one, else a new one.
     * @param {number} team @param {string} weaponId what the new owner holds @param {number} lod
     */
    acquire(team, weaponId, lod) {
      const env = getEnv();
      env.materials.sync();
      const soldier = free.pop();
      if (soldier) {
        soldier.setTeam(team);
        soldier.setLod(lod);
        // The weapon reset of a reuse: the new owner's gun, the knife, or empty hands (no weapon
        // given), never what the last owner held.
        soldier.animator.setWeapon(weaponId || '');
        return soldier;
      }
      created++;
      return createSoldier(env, { team, lod, weaponId });
    },
    release(soldier) {
      soldier.object.removeFromParent();
      soldier.object.visible = true;
      soldier.setFade(1);
      if (free.length >= max) soldier.dispose();
      else {
        soldier.animator.reset();
        free.push(soldier);
      }
    },
    /** How many soldiers wait in the pool. */
    size: () => free.length,
    /** How many soldiers this pool has built (a release and a reuse never count). */
    created: () => created,
    dispose() {
      for (const soldier of free) soldier.dispose();
      free.length = 0;
    },
  };
}
