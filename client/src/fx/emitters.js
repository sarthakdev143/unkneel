// Effect recipes: what a bullet strike, a hit, a footstep or a muzzle blast
// throws into the particle pool. Every recipe reads the light, ground and dust
// colour the caller sampled into `env.out` and allocates nothing.

import { KIND } from './kinds.js';
import { sideOf } from './muzzle.js';
import { rand, randRange, randSigned, scaledCount } from './rng.js';

const TAU = Math.PI * 2;

// Scratch: tangent basis of the current normal and the last sampled direction.
let t1x = 1;
let t1y = 0;
let t1z = 0;
let t2x = 0;
let t2y = 0;
let t2z = 1;
let ox = 0;
let oy = 1;
let oz = 0;
const M = { x: 0, y: 0, z: -1 };

function setBasis(nx, ny, nz) {
  if (ny > 0.95 || ny < -0.95) {
    t1x = 1;
    t1y = 0;
    t1z = 0;
  } else {
    const l = 1 / Math.hypot(nx, nz);
    t1x = -nz * l;
    t1y = 0;
    t1z = nx * l;
  }
  t2x = ny * t1z - nz * t1y;
  t2y = nz * t1x - nx * t1z;
  t2z = nx * t1y - ny * t1x;
}

/** A random unit direction within `spread` radians of the normal, into ox / oy / oz. */
function cone(nx, ny, nz, spread) {
  const th = spread * Math.sqrt(rand());
  const ph = rand() * TAU;
  const s = Math.sin(th);
  const c = Math.cos(th);
  const a = Math.cos(ph) * s;
  const b = Math.sin(ph) * s;
  ox = nx * c + t1x * a + t2x * b;
  oy = ny * c + t1y * a + t2y * b;
  oz = nz * c + t1z * a + t2z * b;
}

/**
 * @param {ReturnType<import('./particles.js').createParticles>} P
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {() => number} getScale QualityParams.particleScale
 */
export function createEmitters(P, env, getScale) {
  const E = env.out;
  const n = (count) => scaledCount(count, getScale());

  /** Dust burst off a surface along its normal. `k` scales size and energy. */
  function dustBurst(x, y, z, nx, ny, nz, count, k, spread, speedLo, speedHi, alpha, tone) {
    for (let i = n(count); i > 0; i--) {
      cone(nx, ny, nz, spread);
      const sp = randRange(speedLo, speedHi) * k;
      P.emit(KIND.DUST, x + ox * 0.03, y + oy * 0.03, z + oz * 0.03, ox * sp, oy * sp + 0.15, oz * sp,
        randRange(0.09, 0.15) * k, randRange(3.6, 5.2), randRange(0.7, 1.3), E.r * tone, E.g * tone, E.b * tone, alpha * randRange(0.75, 1), 0);
    }
  }

  function haze(x, y, z, nx, ny, nz, count, k, alpha) {
    for (let i = n(count); i > 0; i--) {
      cone(nx, ny, nz, 0.9);
      P.emit(KIND.HAZE, x + ox * 0.1 * k, y + oy * 0.1 * k, z + oz * 0.1 * k, ox * 0.5, oy * 0.5 + 0.1, oz * 0.5,
        randRange(0.3, 0.42) * k, randRange(2.4, 3.2), randRange(1.6, 2.6), E.r, E.g, E.b, alpha, 0);
    }
  }

  /** Solid fragments of one kind thrown in a cone. */
  function fragments(kind, x, y, z, nx, ny, nz, count, spread, speedLo, speedHi, sizeLo, sizeHi, lifeLo, lifeHi, tone, alpha) {
    for (let i = n(count); i > 0; i--) {
      cone(nx, ny, nz, spread);
      const sp = randRange(speedLo, speedHi);
      const shade = tone * randRange(0.7, 1.1);
      P.emit(kind, x + ox * 0.02, y + oy * 0.02, z + oz * 0.02, ox * sp, oy * sp, oz * sp,
        randRange(sizeLo, sizeHi), 1, randRange(lifeLo, lifeHi), E.r * shade, E.g * shade, E.b * shade, alpha, 0);
    }
  }

  /** Burning metal: most of it short and quick, a few long hot ones that outlive the rest. */
  function sparks(x, y, z, nx, ny, nz, count, spread, speedLo, speedHi, lifeLo, lifeHi, heat) {
    for (let i = n(count); i > 0; i--) {
      cone(nx, ny, nz, spread);
      const big = rand() < 0.22;
      const sp = randRange(speedLo, speedHi) * (big ? 1.15 : randRange(0.45, 1));
      P.emit(KIND.SPARK, x + ox * 0.02, y + oy * 0.02, z + oz * 0.02, ox * sp, oy * sp, oz * sp,
        big ? randRange(0.012, 0.017) : randRange(0.005, 0.01), 1, randRange(lifeLo, lifeHi) * (big ? 1.5 : 1), 1, 1, 1, 1, heat * (big ? 1.12 : randRange(0.7, 1)));
    }
  }

  return {
    /**
     * A bullet strike by impact class.
     * @param {string} cls impact class @param {number} k calibre scale (1 = rifle)
     * @param {number} lod 0 near, 1 mid range (fewer fragments), 2 far (a puff only)
     * @param {boolean} exit the round is leaving the solid along the normal
     */
    impact(x, y, z, nx, ny, nz, cls, k, lod, exit) {
      setBasis(nx, ny, nz);
      const f = lod === 0 ? 1 : 0.45;
      const sk = Math.sqrt(k);
      if (lod >= 2) {
        if (cls !== 'metal' && cls !== 'glass') dustBurst(x, y, z, nx, ny, nz, 1.5, k * 1.3, 0.4, 1, 2.2, 0.6, 1);
        else sparks(x, y, z, nx, ny, nz, 3, 0.9, 3, 8, 0.2, 0.4, 1.2);
        return;
      }
      // What leaves the far side is mostly solid matter in a tight cone.
      const spread = exit ? 0.45 : 1;
      const push = exit ? 1.5 : 1;
      switch (cls) {
        case 'metal':
          sparks(x, y, z, nx, ny, nz, 13 * f * k, 1.15 * spread, 3 * push, 12 * push * sk, 0.2, 0.5, 1.3);
          P.emit(KIND.GLOW, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, 0, 0, 0, 0.26 * k, 1.3, 0.055, 1, 1, 1, 0.85, 1.25);
          P.emit(KIND.STAR, x + nx * 0.02, y + ny * 0.02, z + nz * 0.02, 0, 0, 0, 0.12 * k, 1.4, 0.04, 1, 1, 1, 1, 1.3);
          dustBurst(x, y, z, nx, ny, nz, 1, k * 0.7, 0.5, 0.6, 1.4, 0.22, 0.8);
          break;
        case 'wood':
          fragments(KIND.SPLINTER, x, y, z, nx, ny, nz, 7 * f * push, 0.9 * spread, 1.5 * push, 5.5 * push * sk, 0.035 * k, 0.085 * k, 0.6, 1.1, 1.15, 1);
          dustBurst(x, y, z, nx, ny, nz, 2, k * 0.85, 0.5, 0.8, 2, 0.36, 1);
          break;
        case 'glass':
          fragments(KIND.SHARD, x, y, z, nx, ny, nz, 10 * f * push, 1.2 * spread, 2 * push, 7 * push * sk, 0.02 * k, 0.05 * k, 0.5, 0.9, 1.25, 0.9);
          P.emit(KIND.GLOW, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, 0, 0, 0, 0.12 * k, 1.2, 0.05, 1, 1, 1, 0.5, 1.5);
          dustBurst(x, y, z, nx, ny, nz, 1, k * 0.7, 0.6, 0.6, 1.5, 0.2, 1.2);
          break;
        case 'dirt':
          dustBurst(x, y, z, nx, ny, nz, 4, k * 1.25, 0.35, 2.2, 5, 0.62, 0.9);
          fragments(KIND.GRAIN, x, y, z, nx, ny, nz, 8 * f, 0.6, 2, 5.5 * sk, 0.014 * k, 0.034 * k, 0.5, 0.95, 0.6, 1);
          haze(x, y, z, nx, ny, nz, 1, k, 0.2);
          break;
        case 'sand':
          dustBurst(x, y, z, nx, ny, nz, 4, k * 1.3, 0.3, 2.6, 5.6, 0.5, 1.05);
          fragments(KIND.GRAIN, x, y, z, nx, ny, nz, 13 * f, 0.42, 2.5, 6.5 * sk, 0.009 * k, 0.02 * k, 0.5, 1, 0.95, 0.95);
          haze(x, y, z, nx, ny, nz, 2, k * 1.1, 0.2);
          break;
        case 'rubber':
        case 'soft':
          dustBurst(x, y, z, nx, ny, nz, 1.5, k * 0.7, 0.5, 0.6, 1.6, 0.3, 1);
          fragments(KIND.CHIP, x, y, z, nx, ny, nz, 2.5 * f, 0.9, 1, 3, 0.01 * k, 0.02 * k, 0.4, 0.7, 0.7, 1);
          break;
        case 'plaster':
          dustBurst(x, y, z, nx, ny, nz, 4, k * 1.25, 0.6, 1.2, 3.2, 0.58, 1.1);
          fragments(KIND.CHIP, x, y, z, nx, ny, nz, 7 * f * push, 1 * spread, 1.5 * push, 5 * push * sk, 0.01 * k, 0.026 * k, 0.6, 1.1, 1, 1);
          haze(x, y, z, nx, ny, nz, 1, k, 0.2);
          break;
        default:
          dustBurst(x, y, z, nx, ny, nz, 3, k, 0.5, 1.2, 3, 0.52, 1);
          fragments(KIND.CHIP, x, y, z, nx, ny, nz, 5.5 * f * push, 1 * spread, 2 * push, 6.5 * push * sk, 0.012 * k, 0.03 * k, 0.6, 1.15, 0.78, 1);
          if (lod === 0) haze(x, y, z, nx, ny, nz, 1, k, 0.16);
          if (rand() < 0.18) sparks(x, y, z, nx, ny, nz, 2, 0.9, 3, 7, 0.15, 0.3, 1);
      }
    },

    /** The sharp kick of a round landing right next to the player. */
    nearMissKick(x, y, z, nx, ny, nz) {
      setBasis(nx, ny, nz);
      dustBurst(x, y, z, nx, ny, nz, 5, 1.5, 0.55, 2, 5.5, 0.6, 1);
      fragments(KIND.CHIP, x, y, z, nx, ny, nz, 10, 0.8, 4, 11, 0.012, 0.03, 0.6, 1, 0.75, 1);
      haze(x, y, z, nx, ny, nz, 1, 1.3, 0.2);
    },

    /**
     * Blood from a hit, thrown along the bullet's travel direction.
     * @param {number} k 1 for an ordinary hit, larger for a fatal one
     */
    blood(x, y, z, dx, dy, dz, k) {
      setBasis(dx, dy, dz);
      // A puff of fine red haze that hangs for a moment, the atomised spray inside it, and heavy drops that fall out.
      for (let i = n(2.2 * k); i > 0; i--) {
        cone(dx, dy, dz, 0.6);
        const sp = randRange(0.7, 2.2);
        P.emit(KIND.BLOODHAZE, x + ox * 0.05, y + oy * 0.05, z + oz * 0.05, ox * sp, oy * sp, oz * sp,
          randRange(0.14, 0.2), randRange(2.2, 3), randRange(0.35, 0.6), 0.2, 0.012, 0.012, randRange(0.22, 0.32), 0);
      }
      for (let i = n(4 * k); i > 0; i--) {
        cone(dx, dy, dz, 0.7);
        const sp = randRange(1.2, 4.2);
        P.emit(KIND.MIST, x + randSigned() * 0.03, y + randSigned() * 0.03, z + randSigned() * 0.03, ox * sp, oy * sp, oz * sp,
          randRange(0.09, 0.15), randRange(2.2, 3.2), randRange(0.22, 0.4), 0.16, 0.004, 0.006, randRange(0.6, 0.85), 0);
      }
      for (let i = n(8 * k); i > 0; i--) {
        cone(dx, dy, dz, 0.8);
        const sp = randRange(1.5, 6.5);
        P.emit(KIND.DROPLET, x, y, z, ox * sp, oy * sp + 0.8, oz * sp, randRange(0.005, 0.011), 1, randRange(0.35, 0.7), 0.13, 0.003, 0.005, 0.95, 0);
      }
      // A little comes back toward the shooter.
      cone(-dx, -dy, -dz, 0.8);
      P.emit(KIND.MIST, x, y, z, ox * 1.4, oy * 1.4, oz * 1.4, 0.08, 2.4, 0.26, 0.16, 0.004, 0.006, 0.55, 0);
    },

    /**
     * Dust scuffed up from the ground (footsteps, landings, slides, grenade bounces).
     * @param {number} strength about 0.3 (a step) .. 2 (a hard landing)
     */
    dust(x, y, z, strength) {
      const k = 0.75 + 0.45 * Math.min(strength, 2);
      const alpha = Math.min(0.52, 0.2 + 0.17 * strength);
      // Airborne dust is the fine, pale fraction of the ground: it reads lighter than what it rose from.
      const r = E.r * 1.22 + 0.025;
      const g = E.g * 1.22 + 0.024;
      const b = E.b * 1.22 + 0.022;
      for (let i = n(1.6 + 2.8 * strength); i > 0; i--) {
        const ang = rand() * TAU;
        const sp = randRange(0.3, 1) * (0.6 + 0.6 * strength);
        const cx = Math.cos(ang);
        const cz = Math.sin(ang);
        P.emit(KIND.DUST, x + cx * 0.12 * k, y + 0.05, z + cz * 0.12 * k, cx * sp, randRange(0.2, 0.6), cz * sp,
          randRange(0.13, 0.21) * k, randRange(2.8, 3.8), randRange(0.8, 1.4), r, g, b, alpha * randRange(0.7, 1), 0);
      }
      if (strength > 0.9) {
        P.emit(KIND.HAZE, x, y + 0.15, z, randSigned() * 0.2, 0.15, randSigned() * 0.2, 0.55 * k, 2.6, randRange(1.6, 2.4), r, g, b, 0.2, 0);
        // A hard landing or a slide also flicks grit along the ground.
        for (let i = n(2.5 * strength); i > 0; i--) {
          const ang = rand() * TAU;
          const sp = randRange(1, 2.6);
          P.emit(KIND.GRAIN, x, y + 0.03, z, Math.cos(ang) * sp, randRange(0.6, 1.8), Math.sin(ang) * sp, randRange(0.008, 0.018), 1, randRange(0.3, 0.55), E.r * 0.8, E.g * 0.8, E.b * 0.8, 1, 0);
        }
      }
    },

    /** A small puff where something knocked a surface (knife, grenade bounce). */
    puff(x, y, z, nx, ny, nz, k) {
      setBasis(nx, ny, nz);
      dustBurst(x, y, z, nx, ny, nz, 2, k, 0.7, 0.5, 1.6, 0.36, 1);
      fragments(KIND.CHIP, x, y, z, nx, ny, nz, 2.5, 1, 1, 3.5, 0.008, 0.02, 0.4, 0.8, 0.8, 1);
    },

    /**
     * Muzzle blast in the world scene (other players, and the viewer).
     * @param {number} k weapon scale @param {boolean} ports brake ports throw side jets
     */
    muzzleFlash(x, y, z, dx, dy, dz, k, ports) {
      const len = 0.34 * k * randRange(0.8, 1.2);
      P.emit(KIND.STAR, x + dx * 0.04, y + dy * 0.04, z + dz * 0.04, 0, 0, 0, 0.2 * k * randRange(0.8, 1.2), 1.5, 0.05, 1, 1, 1, 1, 1.3);
      P.emit(KIND.JET, x + dx * len * 0.5, y + dy * len * 0.5, z + dz * len * 0.5, dx * len, dy * len, dz * len, 0.17 * k, 1.25, 0.05, 1, 1, 1, 1, 1.2);
      P.emit(KIND.GLOW, x + dx * 0.1, y + dy * 0.1, z + dz * 0.1, 0, 0, 0, 0.6 * k, 1.2, 0.06, 1, 1, 1, 0.34, 1);
      if (!ports) return;
      // Brake ports: two short jets across the bore, raked forward.
      const s = sideOf(M, rand() * TAU, dx, dy, dz);
      const pl = 0.15 * k * randRange(0.7, 1.2);
      for (let i = 0; i < 2; i++) {
        const sign = i === 0 ? 1 : -1;
        const jx = (s.x * sign + dx * 0.45) * pl;
        const jy = (s.y * sign + dy * 0.45) * pl;
        const jz = (s.z * sign + dz * 0.45) * pl;
        P.emit(KIND.JET, x + jx * 0.5, y + jy * 0.5, z + jz * 0.5, jx, jy, jz, 0.075 * k, 1.2, 0.045, 1, 1, 1, 0.9, 1.1);
      }
    },

    /** The thin grey smoke a shot leaves at the muzzle. */
    muzzleWisp(x, y, z, dx, dy, dz, k) {
      for (let i = n(1.3 * k); i > 0; i--) {
        const sp = randRange(1.1, 2.6) * k;
        P.emit(KIND.SMOKE, x + dx * 0.06, y + dy * 0.06, z + dz * 0.06, dx * sp + randSigned() * 0.25, dy * sp + 0.25 + rand() * 0.2, dz * sp + randSigned() * 0.25,
          randRange(0.05, 0.085) * k, randRange(5, 7), randRange(0.7, 1.2), 0.52, 0.52, 0.53, randRange(0.1, 0.17), 0);
      }
    },
  };
}
