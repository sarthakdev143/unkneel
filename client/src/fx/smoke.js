// Smoke-grenade clouds. A cloud is a cover of solid balls of smoke with softer
// puffs on its surface (smokeLayout.js: the cover provably contains the sphere
// the game treats as blocking sight, at every age). A ball's sprite is drawn
// at the ball's near side, so whatever stands inside is hidden from any
// direction; a viewer inside the cloud gets one screen-filling layer instead.
//
// The cloud is the same sphere the game blocks sight with: it does not stop at
// walls, because bots, name tags and the crosshair treat a soldier behind a
// thin wall but inside the radius as hidden too. It does rest on the floor.

import { RAY } from '../../../shared/constants.js';
import { EQUIPMENT } from '../../../shared/weapons.js';
import { CELL } from './atlas.js';
import { STRIDE } from './spriteBatch.js';
import { layoutCloud, cloudStage, domeFit, smooth01, PUFF, MAX_PUFFS, MIN_PUFFS, DOME_MAX_HEIGHT } from './smokeLayout.js';

export { MAX_PUFFS };
export const MAX_CLOUDS = 6;
/** Soft contact of the smoke batch with the floor, as a fraction of the sprite size (createSpriteBatch groundBand). */
export const SMOKE_GROUND_BAND = 0.025;
/** Sprites a cloud can stage: its puffs and the pool on the floor under it. */
export const CLOUD_SPRITES = MAX_PUFFS + 1;
/**
 * Radius of the pool, in cloud sizes. The body sprites are drawn in front of their balls, so they
 * meet the floor up to 1.1 sizes out on the viewer's side; the pool is solid at least that far and
 * that cut is smoke against smoke.
 */
const POOL_REACH = 1.46;
/** Light grey-white HC smoke (linear albedo). */
const ALBEDO = [0.74, 0.74, 0.72];
const NO_GROUND = -1e4;
/** Puffs per cloud at particleScale 1. */
const PUFFS_AT_HIGH = 31;

/**
 * @param {any} ctx
 * @param {ReturnType<import('./spriteBatch.js').createSpriteBatch>} batch sorted, at least MAX_CLOUDS * CLOUD_SPRITES + 1 sprites
 * @param {ReturnType<import('./env.js').createEnv>} env
 */
export function createSmoke(ctx, batch, env) {
  const def = EQUIPMENT.smoke;
  const clouds = [];
  for (let i = 0; i < MAX_CLOUDS; i++) {
    clouds.push({
      active: false, id: 0, x: 0, y: 0, z: 0, radius: def.radius, until: 0, age: 0,
      baseY: 0, floorY: NO_GROUND, fit: 1, sun: 1, sky: 1, lamp: 0, count: 0,
      puffs: new Float32Array(MAX_PUFFS * PUFF), lit: new Float32Array(MAX_PUFFS),
    });
  }
  let puffLimit = PUFFS_AT_HIGH;
  let live = 0;

  /**
   * Lay the cloud out on the floor under the grenade (or around it, in the air) and light every puff once.
   * shortcut: cloud.sun/sky/lamp and the per-puff sun LOS are taken once at build and never re-probed, so moving shadows and lightPool flashes do not relight it, upgrade if update() ever runs a light probe per cloud.
   */
  function build(cloud) {
    const world = ctx.world;
    const R = cloud.radius;
    const sun = env.sunDir;
    const ground = env.groundBelow(cloud.x, cloud.y + 0.2, cloud.z, R * 1.3);
    const height = ground > NO_GROUND ? Math.max(0, cloud.y - ground) / R : Infinity;
    const airborne = height > DOME_MAX_HEIGHT;
    cloud.floorY = ground;
    cloud.baseY = airborne ? cloud.y : ground;
    cloud.fit = airborne ? 1 : domeFit(height);
    cloud.count = layoutCloud(cloud.puffs, puffLimit, cloud.id, airborne);
    const P = cloud.puffs;
    const cy = airborne ? 0 : 0.3;
    for (let i = 0; i < cloud.count; i++) {
      const o = i * PUFF;
      const px = cloud.x + P[o] * R * cloud.fit;
      const py = cloud.baseY + P[o + 1] * R * cloud.fit;
      const pz = cloud.z + P[o + 2] * R * cloud.fit;
      let lit = 1;
      if (world) {
        try {
          lit = sun.y > 0.02 && world.lineOfSight(px, py, pz, px + sun.x * 60, py + sun.y * 60, pz + sun.z * 60, RAY.BULLET) ? 1 : 0;
        } catch {
          lit = 1;
        }
      }
      cloud.lit[i] = lit;
      // The side of the cloud turned away from the sun, and its underside, sit in its own shadow.
      const dy = P[o + 1] - cy;
      const l = Math.hypot(P[o], dy, P[o + 2]) || 1;
      const facing = ((P[o] * sun.x + dy * sun.y + P[o + 2] * sun.z) / l) * 0.5 + 0.5;
      const depth = Math.min(1, l / 0.7);
      P[o + 11] = 1 - depth * 0.36 * (1 - facing) - 0.1 * Math.min(1, Math.max(0, 0.5 - dy));
    }
    const e = env.sample(cloud.x, cloud.baseY + R * 0.3, cloud.z, 4);
    cloud.sun = e.sun;
    cloud.sky = e.sky;
    cloud.lamp = e.lamp;
  }

  return {
    get count() {
      return live;
    },

    /** Puffs per cloud from QualityParams.particleScale. The cover itself is not negotiable; only the detail scales. */
    setQuality(scale) {
      puffLimit = Math.max(MIN_PUFFS, Math.min(MAX_PUFFS, Math.round(PUFFS_AT_HIGH * Math.sqrt(scale))));
    },

    /**
     * @param {number} radius full radius in metres @param {number} until server ms when it is gone
     * @param {number} [age] seconds already elapsed (late join)
     */
    add(id, x, y, z, radius, until, age = 0) {
      let slot = null;
      for (const c of clouds) if (c.active && c.id === id) slot = c;
      if (!slot) for (const c of clouds) if (!c.active && !slot) slot = c;
      if (!slot) {
        // All slots busy: the oldest cloud gives way.
        slot = clouds[0];
        for (const c of clouds) if (c.age > slot.age) slot = c;
      }
      slot.active = true;
      slot.id = id;
      slot.x = x;
      slot.y = y;
      slot.z = z;
      slot.radius = radius > 0 ? radius : def.radius;
      slot.until = until;
      slot.age = Math.max(0, age || 0);
      build(slot);
    },

    remove(id) {
      for (const c of clouds) if (c.active && c.id === id) c.active = false;
    },

    /**
     * @param {number} serverTime estimated server ms (0 when there is no server clock)
     * @param {{x: number, y: number, z: number}} eye @param {{x: number, y: number, z: number}} fwd
     */
    update(dt, time, serverTime, eye, fwd) {
      const S = batch.stage;
      const key = batch.key;
      let w = 0;
      let fog = 0;
      let fogCloud = null;
      live = 0;
      for (let c = 0; c < MAX_CLOUDS; c++) {
        const cloud = clouds[c];
        if (!cloud.active) continue;
        cloud.age += dt;
        if (serverTime > 0 && cloud.until > 0) {
          // The server clock is the truth; the local one only bridges frames.
          const age = (serverTime - (cloud.until - def.duration * 1000)) / 1000;
          if (Math.abs(age - cloud.age) > 0.25) cloud.age = age;
        }
        if (cloud.age >= def.duration) {
          cloud.active = false;
          continue;
        }
        live++;
        const R = cloud.radius;
        const stage = cloudStage(def, cloud.age);
        const size = stage.size * cloud.fit * R;
        const thin = stage.thin;
        // While the body draws in, the wisps stay out where the cloud was.
        const veil = thin > 0 ? Math.max(size, 0.82 * cloud.fit * R) : size;
        const P = cloud.puffs;

        // The pool: smoke lying on the floor under the cloud and a little way around it.
        if (cloud.floorY > NO_GROUND && stage.bodyAlpha > 0.003) {
          const drop = cloud.baseY - cloud.floorY;
          const reach = Math.sqrt(Math.max(0, POOL_REACH * POOL_REACH * size * size - drop * drop * 4));
          if (reach > 0.3) {
            S[w] = cloud.x;
            S[w + 1] = cloud.floorY + 0.05;
            S[w + 2] = cloud.z;
            S[w + 3] = reach * 2;
            S[w + 4] = ALBEDO[0] * 0.82;
            S[w + 5] = ALBEDO[1] * 0.82;
            S[w + 6] = ALBEDO[2] * 0.82;
            // Twice solid (the shader clamps): the solid part reaches out to the lumpy rim of the cell.
            S[w + 7] = 2 * stage.bodyAlpha;
            S[w + 8] = P[5] + time * 0.012;
            S[w + 9] = CELL.DENSE;
            S[w + 10] = 0;
            S[w + 11] = 0;
            S[w + 12] = 0;
            S[w + 13] = 0;
            S[w + 14] = 0;
            S[w + 15] = -2;
            // Mostly in the cloud's own shadow.
            S[w + 16] = cloud.sun * 0.55;
            S[w + 17] = cloud.sky;
            S[w + 18] = NO_GROUND;
            S[w + 19] = cloud.lamp;
            key[w / STRIDE] = 1e4;
            w += STRIDE;
          }
        }

        for (let i = 0; i < cloud.count; i++) {
          const o = i * PUFF;
          const body = P[o + 7] > 0.5;
          const alpha = P[o + 4] * (body ? stage.bodyAlpha : stage.detailAlpha);
          if (alpha <= 0.003) continue;
          const ph = P[o + 8];
          // The body breathes; the wisps wander more, and drift up and away while the cloud dissolves.
          const sway = (body ? 0.012 : 0.04) * size;
          const out = body ? size : veil * (1 + 0.25 * thin);
          const px = cloud.x + P[o] * out + Math.sin(time * 0.41 + ph) * sway;
          const py = cloud.baseY + P[o + 1] * out + Math.sin(time * 0.33 + ph * 1.7) * sway * 0.6 + (body ? 0 : thin * P[o + 9] * 0.2 * R);
          const pz = cloud.z + P[o + 2] * out + Math.cos(time * 0.37 + ph * 2.3) * sway;
          const diameter = 2 * P[o + 3] * (body ? size * (1 + 0.025 * Math.sin(time * 0.5 + ph)) : veil * (1 + 0.6 * thin));
          const shade = P[o + 11];
          S[w] = px;
          S[w + 1] = py;
          S[w + 2] = pz;
          S[w + 3] = diameter;
          S[w + 4] = ALBEDO[0] * shade;
          S[w + 5] = ALBEDO[1] * shade;
          S[w + 6] = ALBEDO[2] * shade;
          S[w + 7] = alpha;
          S[w + 8] = P[o + 5] + P[o + 6] * time;
          S[w + 9] = body ? CELL.DENSE : CELL.SMOKE0 + (i % 3);
          S[w + 10] = 0;
          S[w + 11] = body ? 0.6 : 0.95;
          S[w + 12] = 0;
          S[w + 13] = 0;
          S[w + 14] = 0;
          S[w + 15] = P[o + 10];
          S[w + 16] = cloud.lit[i];
          S[w + 17] = cloud.sky;
          S[w + 18] = cloud.floorY;
          S[w + 19] = cloud.lamp;
          // Ordered by where the sprite is drawn, not by the centre of its ball.
          const depth = (px - eye.x) * fwd.x + (py - eye.y) * fwd.y + (pz - eye.z) * fwd.z - P[o + 10] * diameter * 0.5;
          key[w / STRIDE] = depth > 0.3 ? depth : 0.3;
          w += STRIDE;
        }
        // Inside the cloud: solid within the blocking sphere, clearing over the wispy rim.
        const block = stage.now * R;
        if (block > 0.2) {
          const dist = Math.hypot(eye.x - cloud.x, eye.y - cloud.y, eye.z - cloud.z);
          const inside = smooth01((block * 1.08 - dist) / (block * 0.23)) * stage.bodyAlpha;
          if (inside > fog) {
            fog = inside;
            fogCloud = cloud;
          }
        }
      }
      if (fogCloud && fog > 0.004) {
        // One layer right in front of the eye closes the view from inside: its solid part fills the screen.
        S[w] = eye.x + fwd.x * 0.36;
        S[w + 1] = eye.y + fwd.y * 0.36;
        S[w + 2] = eye.z + fwd.z * 0.36;
        S[w + 3] = 3.4;
        S[w + 4] = ALBEDO[0] * 0.86;
        S[w + 5] = ALBEDO[1] * 0.86;
        S[w + 6] = ALBEDO[2] * 0.86;
        S[w + 7] = fog;
        S[w + 8] = time * 0.04;
        S[w + 9] = CELL.DENSE;
        S[w + 10] = 0;
        S[w + 11] = 0;
        S[w + 12] = 0;
        S[w + 13] = 0;
        S[w + 14] = 0;
        S[w + 15] = -1;
        // Light inside a cloud is diffuse: mostly sky, a little of whatever sun reaches it.
        S[w + 16] = fogCloud.sun * 0.6;
        S[w + 17] = fogCloud.sky * 1.25;
        S[w + 18] = NO_GROUND;
        S[w + 19] = fogCloud.lamp;
        key[w / STRIDE] = 0.03;
        w += STRIDE;
      }
      batch.commit(w / STRIDE);
    },

    clear() {
      for (const c of clouds) c.active = false;
      live = 0;
      batch.commit(0);
    },
  };
}
