// Dev commands for manual effect checks (CONTRACT 11.2): window.__unkneel.exec('fx.explode', 'frag', x, y, z).
// With no position an effect appears about six metres in front of the camera.

import { createBulletTrace, createRayHit } from '../../../shared/sim/world.js';
import { EQUIPMENT } from '../../../shared/weapons.js';
import { RAY } from '../../../shared/constants.js';
import { rand } from './rng.js';

/**
 * @param {any} ctx @param {any} fx the public module object
 * @param {() => object} stats live pool counts
 */
export function registerFxCommands(ctx, fx, stats) {
  const register = ctx.debug?.registerCommand;
  if (typeof register !== 'function') return;
  const hit = createRayHit();
  const trace = createBulletTrace();
  let smokeId = 900000;

  /** A point on the ground ahead of the camera, or the given coordinates. */
  function target(x, y, z, ahead = 6) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && Number.isFinite(Number(z))) return { x: Number(x), y: Number(y), z: Number(z) };
    const cam = ctx.engine?.camera;
    if (!cam) return { x: 0, y: 0, z: 0 };
    const e = cam.matrixWorld.elements;
    const p = { x: e[12] - e[8] * ahead, y: e[13] - e[9] * ahead, z: e[14] - e[10] * ahead };
    if (ctx.world?.groundAt(p.x, p.y + 1, p.z, 30, hit, RAY.OBJECT)) p.y = hit.y;
    return p;
  }

  register('fx.stats', () => ({ ...stats(), updateMs: Math.round(fx.dev.lastUpdateMs() * 1000) / 1000 }));
  register('fx.explode', (kind = 'frag', x, y, z) => {
    const p = target(x, y, z);
    fx.spawnExplosion(kind, p.x, p.y + 0.05, p.z);
    return p;
  });
  register('fx.smoke', (x, y, z, age = 0) => {
    const p = target(x, y, z, 9);
    const def = EQUIPMENT.smoke;
    const now = ctx.debug?.frame?.serverTime || 0;
    fx.addSmoke(smokeId++, p.x, p.y, p.z, def.radius, now > 0 ? now + (def.duration - age) * 1000 : 0, Number(age) || 0);
    return p;
  });
  register('fx.dust', (strength = 1, x, y, z) => {
    const p = target(x, y, z, 3);
    fx.spawnDust(p.x, p.y, p.z, Number(strength) || 1);
    return p;
  });
  register('fx.nearmiss', (x, y, z) => {
    const p = target(x, y, z, 3);
    fx.dev.nearMiss(p.x, p.y, p.z);
    return p;
  });
  /** Fire `count` rounds of a weapon from the camera along its view, with a little scatter. */
  register('fx.shoot', (weaponId = 'kr7', count = 1) => {
    const cam = ctx.engine?.camera;
    const world = ctx.world;
    if (!cam || !world) return 0;
    const e = cam.matrixWorld.elements;
    let impacts = 0;
    for (let i = 0; i < count; i++) {
      let dx = -e[8] + (rand() - 0.5) * 0.06;
      let dy = -e[9] + (rand() - 0.5) * 0.06;
      let dz = -e[10] + (rand() - 0.5) * 0.06;
      const l = Math.hypot(dx, dy, dz);
      dx /= l;
      dy /= l;
      dz /= l;
      world.traceBullet(e[12], e[13], e[14], dx, dy, dz, 200, 1, trace);
      for (let k = 0; k < trace.count; k++) fx.spawnImpact(trace.impacts[k], weaponId);
      impacts += trace.count;
      fx.spawnTracer(e[12] + dx, e[13] + dy - 0.1, e[14] + dz, e[12] + dx * trace.endT, e[13] + dy * trace.endT, e[14] + dz * trace.endT, weaponId);
    }
    return impacts;
  });
  /** Fill the pool with long-lived dust and report the cost of fx.update. */
  register('fx.bench', (count = 2000, frames = 240) => {
    const P = fx.dev.particles();
    const env = fx.dev.env();
    const p = target(undefined, undefined, undefined, 8);
    env.dustColor('concrete');
    P.setEnv(1, 1, p.y, 0);
    for (let i = 0; i < count; i++) fx.spawnDust(p.x + (rand() - 0.5) * 6, p.y, p.z + (rand() - 0.5) * 6, 2);
    const live = P.count;
    const frame = ctx.debug?.frame || { serverTime: 0 };
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) fx.update(1 / 600, frame);
    const ms = (performance.now() - t0) / frames;
    return { particles: live, msPerUpdate: Math.round(ms * 1000) / 1000 };
  });
}
