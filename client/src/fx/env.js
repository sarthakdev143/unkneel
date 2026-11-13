// What the world looks like at the point an effect starts: how much sun and
// sky reach it, how brightly the map's lamps light it, where the ground is
// under it and what colour its dust has. Sampled once per effect, never per
// particle or per frame.

import * as THREE from 'three';
import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { getSurface, getSurfaceByIndex, resolveTint } from '../../../shared/materials.js';

const NO_GROUND = -1e4;
const SUN_REACH = 90;
/** The engine draws map lights at this fraction of LightDef.intensity (its calibration against the sun). */
const LAMP_SCALE = 0.18;
/** Dust of each impact class when ctx.materials is not there to say: [sRGB colour, how much of it replaces the tint]. */
const FALLBACK_DUST = {
  stone: [0xb9b4aa, 0.55], plaster: [0xe2dccf, 0.6], dirt: [0x6a5843, 0.5], sand: [0xcdb991, 0.5], metal: [0x8d8f92, 0.7],
  wood: [0xb49468, 0.5], glass: [0xd5e2e4, 0.8], rubber: [0x3a3a3a, 0.6], soft: [0x9a8f7a, 0.5], flesh: [0x6a0d0d, 1],
};

/**
 * @param {any} ctx
 * @param {ReturnType<import('./peers.js').createPeers>} peers
 */
export function createEnv(ctx, peers) {
  const hit = createRayHit();
  const color = new THREE.Color();
  const tintColor = new THREE.Color();
  const sunDir = { x: 0.37, y: 0.84, z: 0.4 };
  /** The result of the last sample(); read it before the next call. */
  const out = { sun: 1, sky: 1, ground: NO_GROUND, lamp: 0, r: 0.5, g: 0.5, b: 0.5 };

  function lampLight(x, y, z) {
    const lights = ctx.mapDef?.lights;
    const world = ctx.world;
    if (!lights || lights.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      const dx = l.pos[0] - x;
      const dy = l.pos[1] - y;
      const dz = l.pos[2] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= l.range * l.range) continue;
      const edge = 1 - d2 / (l.range * l.range);
      const e = (l.intensity * LAMP_SCALE * edge * edge) / (d2 + 0.6);
      if (e < 0.03) continue;
      if (world && !world.lineOfSight(x, y, z, l.pos[0], l.pos[1], l.pos[2], RAY.BULLET)) continue;
      total += e;
    }
    return total;
  }

  return {
    out,
    NO_GROUND,
    sunDir,

    /** @param {{x: number, y: number, z: number}} dir unit vector toward the sun */
    setSun(dir) {
      sunDir.x = dir.x;
      sunDir.y = dir.y;
      sunDir.z = dir.z;
    },

    /**
     * Light and ground at a point (a few ray casts: call once per effect).
     * @param {number} maxDrop how far below the point the ground is looked for
     */
    sample(x, y, z, maxDrop = 30) {
      const world = ctx.world;
      out.sun = 1;
      out.sky = 1;
      out.ground = NO_GROUND;
      out.lamp = 0;
      if (!world) return out;
      try {
        if (sunDir.y <= 0.02) out.sun = 0;
        else out.sun = world.lineOfSight(x, y, z, x + sunDir.x * SUN_REACH, y + sunDir.y * SUN_REACH, z + sunDir.z * SUN_REACH, RAY.BULLET) ? 1 : 0;
        const sky = peers.skyVisibility(x, y, z);
        out.sky = Number.isFinite(sky) ? Math.min(1, Math.max(0.12, sky)) : world.isCovered(x, y, z, 30) ? 0.35 : 1;
        if (world.groundAt(x, y + 0.25, z, maxDrop, hit, RAY.OBJECT)) out.ground = hit.y;
        if (out.sun < 1 || out.sky < 0.8) out.lamp = lampLight(x, y, z);
      } catch (err) {
        ctx.debug?.reportError?.('fx.env', err);
      }
      return out;
    },

    /** Ground height under a point, or NO_GROUND. */
    groundBelow(x, y, z, maxDrop = 30) {
      const world = ctx.world;
      if (world && world.groundAt(x, y + 0.25, z, maxDrop, hit, RAY.OBJECT)) return hit.y;
      return NO_GROUND;
    },

    /**
     * Linear dust colour of a surface into out.r/g/b.
     * @param {string} surfaceId @param {number} [tint] sRGB tint of the solid that was hit
     */
    dustColor(surfaceId, tint) {
      const hex = peers.impactColor(surfaceId, tint);
      if (hex >= 0) {
        color.setHex(hex);
      } else {
        const surface = getSurface(surfaceId);
        const entry = FALLBACK_DUST[surface.impact] || FALLBACK_DUST.stone;
        tintColor.setHex(resolveTint(surface.id, tint));
        color.setHex(entry[0]).lerp(tintColor, 1 - entry[1]);
      }
      out.r = color.r;
      out.g = color.g;
      out.b = color.b;
      return out;
    },

    /** Dust colour for a surface wire index (BulletImpact.surface) and solid index. */
    dustColorOfImpact(surfaceIndex, solidIndex) {
      const surface = getSurfaceByIndex(surfaceIndex);
      const solid = ctx.mapDef?.solids?.[solidIndex];
      return this.dustColor(surface.id, solid ? solid.tint : undefined);
    },
  };
}
