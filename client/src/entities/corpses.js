// Corpses (CONTRACT 9.9): the soldier that just died keeps its pose and plays a
// death fall chosen from the direction of the shot and the room around it,
// comes to rest on the ground under it, lingers CORPSE_LINGER seconds, dissolves
// and goes back to the pool.

import { CORPSE_LINGER, RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';

const FADE_TIME = 1.6;
const MAX_CORPSES = 8;
const MAX_WEAPONS = 3;
const BODY_LENGTH = 1.7;

/**
 * @param {{ctx: any, pool: {release: (soldier: any) => void}}} env
 */
export function createCorpses(env) {
  /** @type {Array<{soldier: any, age: number, groundY: number, live: number}>} */
  const list = [];
  const hit = createRayHit();

  function ground(x, y, z, drop, fallback) {
    const world = env.ctx.world;
    try {
      if (world && world.groundAt(x, y, z, drop, hit, RAY.OBJECT)) return hit.y;
    } catch (err) {
      env.ctx.debug?.reportError?.('characters', err);
    }
    return fallback;
  }

  /**
   * Turn a posed soldier into a corpse.
   * @param {any} soldier in the scene, posed as it was last drawn
   * @param {number} dx @param {number} dz world direction the body is thrown along (may be 0, 0)
   * @param {boolean} headshot
   */
  function add(soldier, dx, dz, headshot) {
    const p = soldier.object.position;
    const world = env.ctx.world;
    let ux = dx;
    let uz = dz;
    const len = Math.hypot(ux, uz);
    if (len < 1e-4) {
      // No direction (fall damage, out of bounds): backward.
      ux = Math.sin(soldier.object.rotation.y);
      uz = Math.cos(soldier.object.rotation.y);
    } else {
      ux /= len;
      uz /= len;
    }
    // A wall or a drop within a body length: collapse on the spot instead of falling through it.
    let blocked = false;
    try {
      blocked = !!world && (world.raycast(p.x, p.y + 0.75, p.z, ux, 0, uz, BODY_LENGTH, RAY.OBJECT, hit) || world.raycast(p.x, p.y + 0.3, p.z, ux, 0, uz, BODY_LENGTH * 0.6, RAY.OBJECT, hit));
    } catch (err) {
      env.ctx.debug?.reportError?.('characters', err);
    }
    const groundY = ground(p.x, p.y + 0.6, p.z, 60, p.y);
    const far = ground(p.x + ux * BODY_LENGTH, groundY + 0.8, p.z + uz * BODY_LENGTH, 1.7, groundY - 2);
    if (far < groundY - 0.6) blocked = true;
    soldier.animator.die(ux, uz, headshot, blocked ? { blocked: true } : undefined);
    // A body is no threat: the enemy highlight (its glow and its lift out of the shade) goes out.
    soldier.setHighlight?.(0, 0, 0, 0, 0);
    const slope = soldier.animator.death.axis === '' || Math.abs(far - groundY) > 0.9 ? 0 : (far - groundY) / BODY_LENGTH;
    soldier.animator.setGround(groundY, slope);
    list.push({ soldier, age: 0, groundY, live: soldier.animator.death.duration + 0.6 });
    // Budget: old bodies go early, and only the newest keep their weapons.
    for (let i = 0; i < list.length - MAX_WEAPONS; i++) list[i].soldier.animator.removeWeapon();
    for (let i = 0; i < list.length - MAX_CORPSES; i++) if (list[i].age < CORPSE_LINGER) list[i].age = CORPSE_LINGER;
  }

  function release(index) {
    const entry = list[index];
    list.splice(index, 1);
    entry.soldier.setFade(1);
    env.pool.release(entry.soldier);
  }

  return {
    add,
    /** @param {number} dt */
    update(dt) {
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        c.age += dt;
        const soldier = c.soldier;
        // Animate only while something still moves: the fall, a drop from a height, the weapon.
        if (c.age < c.live || soldier.object.position.y > c.groundY + 1e-3) soldier.animator.update(dt);
        if (c.age > CORPSE_LINGER) {
          const k = (c.age - CORPSE_LINGER) / FADE_TIME;
          if (k >= 1) {
            release(i);
            continue;
          }
          soldier.setFade(1 - k);
          soldier.animator.sinkWeapon(k * 0.14);
        }
      }
    },
    clear() {
      for (let i = list.length - 1; i >= 0; i--) release(i);
    },
    count: () => list.length,
    list,
  };
}
