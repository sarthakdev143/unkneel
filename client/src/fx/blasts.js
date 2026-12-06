// Grenade detonations: the frag (flash, fireball that cools into black smoke,
// a ring of dust racing along the ground, debris, sparks, a lingering column),
// the flashbang burst and the pop of a smoke grenade. The caller has sampled
// the light and the ground into `env.out` (its r / g / b is the ground's dust).

import { KIND } from './kinds.js';
import { rand, randRange, randSigned, scaledCount } from './rng.js';

const TAU = Math.PI * 2;

// Scratch direction on the upper hemisphere.
let hx = 0;
let hy = 1;
let hz = 0;

/** Random unit direction with y >= minY. */
function hemisphere(minY) {
  const y = minY + (1 - minY) * rand();
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const a = rand() * TAU;
  hx = Math.cos(a) * r;
  hy = y;
  hz = Math.sin(a) * r;
}

/**
 * @param {ReturnType<import('./particles.js').createParticles>} P
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {() => number} getScale QualityParams.particleScale
 */
export function createBlasts(P, env, getScale) {
  const E = env.out;
  const n = (count) => scaledCount(count, getScale());

  return {
    frag(x, y, z) {
      const gy = E.ground > env.NO_GROUND && y - E.ground < 1.2 ? E.ground : y - 0.1;
      const cy = Math.max(y, gy + 0.25);
      // The flash: one frame of white that the bloom takes over.
      P.emit(KIND.GLOW, x, cy + 0.3, z, 0, 0, 0, 5.5, 1.5, 0.12, 1, 1, 1, 1, 1.7);
      P.emit(KIND.STAR, x, cy + 0.2, z, 0, 0, 0, 3.2, 1.6, 0.09, 1, 1, 1, 1, 1.8);

      // Fireball lobes: thrown out hard, stalled by drag, then they rise as soot.
      // The outer ones start orange and blacken first; the seat of the blast stays white a moment longer.
      for (let i = n(12); i > 0; i--) {
        hemisphere(0.05);
        const sp = randRange(3, 8.5);
        const tone = randRange(0.045, 0.085);
        P.emit(KIND.FIREBALL, x + hx * 0.3, cy + hy * 0.3, z + hz * 0.3, hx * sp, hy * sp * 0.85 + 1, hz * sp,
          randRange(1.0, 1.6), randRange(2.0, 2.6), randRange(1.7, 2.7), tone * 1.1, tone, tone * 0.92, randRange(0.8, 0.94), randRange(1.05, 1.45));
      }
      for (let i = n(6); i > 0; i--) {
        hemisphere(0.3);
        const sp = randRange(0.8, 3.2);
        const tone = randRange(0.04, 0.07);
        P.emit(KIND.FIREBALL, x + hx * 0.15, cy + 0.1 + hy * 0.2, z + hz * 0.15, hx * sp, hy * sp + 1.2, hz * sp,
          randRange(0.9, 1.3), randRange(2, 2.6), randRange(1.5, 2.2), tone * 1.1, tone, tone * 0.92, 0.92, randRange(1.5, 1.9));
      }

      // The dust ring: the ground's own dust (its pale, fine fraction) driven outward along the surface.
      const ringCount = n(22);
      const offset = rand() * TAU;
      const dr = E.r * 1.2 + 0.03;
      const dg = E.g * 1.2 + 0.028;
      const db = E.b * 1.2 + 0.026;
      for (let i = 0; i < ringCount; i++) {
        const a = offset + (i / ringCount) * TAU + randSigned() * 0.12;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        const sp = randRange(7.5, 12);
        P.emit(KIND.DUST, x + cx * 0.5, gy + 0.22, z + cz * 0.5, cx * sp, randRange(0.1, 0.7), cz * sp,
          randRange(0.5, 0.8), randRange(3, 4.2), randRange(1.2, 2), dr, dg, db, randRange(0.4, 0.56), 0);
      }

      // Earth and fragments thrown up, and burning metal.
      for (let i = n(18); i > 0; i--) {
        hemisphere(0.25);
        const sp = randRange(5, 15);
        const tone = randRange(0.03, 0.09);
        P.emit(KIND.CHIP, x + hx * 0.2, cy + hy * 0.2, z + hz * 0.2, hx * sp, hy * sp, hz * sp, randRange(0.03, 0.085), 1, randRange(1.2, 2.1), tone, tone, tone, 1, 0);
      }
      for (let i = n(15); i > 0; i--) {
        hemisphere(0.55);
        const sp = randRange(5, 11);
        P.emit(KIND.GRAIN, x + hx * 0.2, gy + 0.1, z + hz * 0.2, hx * sp, hy * sp, hz * sp, randRange(0.02, 0.05), 1, randRange(0.9, 1.5), E.r * 0.3, E.g * 0.3, E.b * 0.3, 1, 0);
      }
      for (let i = n(28); i > 0; i--) {
        hemisphere(0.02);
        const sp = randRange(8, 23);
        P.emit(KIND.SPARK, x + hx * 0.3, cy + hy * 0.3, z + hz * 0.3, hx * sp, hy * sp, hz * sp, randRange(0.012, 0.022), 1, randRange(0.3, 0.75), 1, 1, 1, 1, randRange(1.1, 1.5));
      }

      // What stays: a dark column that leans with the wind and thins out.
      for (let i = n(8); i > 0; i--) {
        const tone = randRange(0.06, 0.11);
        P.emit(KIND.SMOKE, x + randSigned() * 0.9, cy + rand() * 0.9, z + randSigned() * 0.9, randSigned() * 0.5, randRange(0.5, 1.5), randSigned() * 0.5,
          randRange(1.3, 2.1), randRange(1.9, 2.4), randRange(3.6, 5.8), tone, tone, tone * 0.97, randRange(0.42, 0.6), 0);
      }
      for (let i = n(4); i > 0; i--) {
        P.emit(KIND.HAZE, x + randSigned() * 1.6, gy + 0.5 + rand() * 0.6, z + randSigned() * 1.6, randSigned() * 0.6, 0.2, randSigned() * 0.6,
          randRange(1.8, 2.6), randRange(1.8, 2.3), randRange(3, 4.5), E.r * 0.8, E.g * 0.8, E.b * 0.8, 0.22, 0);
      }
    },

    /**
     * A prop that went up (CONTRACT 6.4 "Destructible props"): a car, an oil drum. The frag's blast,
     * but heavier and slower, and what stays over the wreck is a long column of smoke.
     */
    prop(x, y, z) {
      const gy = E.ground > env.NO_GROUND && y - E.ground < 1.2 ? E.ground : y - 0.1;
      const cy = Math.max(y, gy + 0.25);
      // The flash: one frame of white that the bloom takes over.
      P.emit(KIND.GLOW, x, cy + 0.4, z, 0, 0, 0, 7.4, 2.2, 0.17, 1, 1, 1, 1, 2.2);
      P.emit(KIND.STAR, x, cy + 0.3, z, 0, 0, 0, 4.6, 2.4, 0.12, 1, 1, 1, 1, 2.3);

      // Fireball lobes: thrown out hard, stalled by drag, then they rise as soot.
      for (let i = n(16); i > 0; i--) {
        hemisphere(0.05);
        const sp = randRange(2.6, 7.6);
        const tone = randRange(0.05, 0.09);
        P.emit(KIND.FIREBALL, x + hx * 0.35, cy + hy * 0.35, z + hz * 0.35, hx * sp, hy * sp * 0.85 + 1, hz * sp,
          randRange(1.3, 2.0), randRange(2.4, 3.2), randRange(2.0, 3.2), tone * 1.1, tone, tone * 0.92, randRange(0.8, 0.94), randRange(1.15, 1.6));
      }
      for (let i = n(9); i > 0; i--) {
        hemisphere(0.3);
        const sp = randRange(0.8, 3.2);
        const tone = randRange(0.04, 0.07);
        P.emit(KIND.FIREBALL, x + hx * 0.15, cy + 0.1 + hy * 0.2, z + hz * 0.15, hx * sp, hy * sp + 1.2, hz * sp,
          randRange(1.1, 1.6), randRange(2.4, 3.2), randRange(1.8, 2.6), tone * 1.1, tone, tone * 0.92, 0.92, randRange(1.6, 2.1));
      }

      // The dust ring: the ground's own dust driven outward along the surface.
      const ringCount = n(24);
      const offset = rand() * TAU;
      const dr = E.r * 1.2 + 0.03;
      const dg = E.g * 1.2 + 0.028;
      const db = E.b * 1.2 + 0.026;
      for (let i = 0; i < ringCount; i++) {
        const a = offset + (i / ringCount) * TAU + randSigned() * 0.12;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        const sp = randRange(7, 11);
        P.emit(KIND.DUST, x + cx * 0.6, gy + 0.22, z + cz * 0.6, cx * sp, randRange(0.1, 0.7), cz * sp,
          randRange(0.5, 0.8), randRange(3, 4.2), randRange(1.2, 2), dr, dg, db, randRange(0.4, 0.56), 0);
      }

      // Earth and fragments thrown up, and burning metal.
      for (let i = n(20); i > 0; i--) {
        hemisphere(0.25);
        const sp = randRange(5, 14);
        const tone = randRange(0.03, 0.09);
        P.emit(KIND.CHIP, x + hx * 0.2, cy + hy * 0.2, z + hz * 0.2, hx * sp, hy * sp, hz * sp, randRange(0.03, 0.085), 1, randRange(1.2, 2.1), tone, tone, tone, 1, 0);
      }
      for (let i = n(26); i > 0; i--) {
        hemisphere(0.02);
        const sp = randRange(7, 20);
        P.emit(KIND.SPARK, x + hx * 0.3, cy + hy * 0.3, z + hz * 0.3, hx * sp, hy * sp, hz * sp, randRange(0.012, 0.022), 1, randRange(0.3, 0.75), 1, 1, 1, 1, randRange(1.1, 1.5));
      }

      // What stays: the wreck smokes for a long while, and the air over it is hazy.
      for (let i = n(12); i > 0; i--) {
        const tone = randRange(0.05, 0.1);
        P.emit(KIND.SMOKE, x + randSigned() * 1.1, cy + rand() * 1.1, z + randSigned() * 1.1, randSigned() * 0.5, randRange(0.6, 1.7), randSigned() * 0.5,
          randRange(1.5, 2.4), randRange(2.2, 2.8), randRange(5, 8), tone, tone, tone * 0.97, randRange(0.4, 0.58), 0);
      }
      for (let i = n(5); i > 0; i--) {
        P.emit(KIND.HAZE, x + randSigned() * 1.8, gy + 0.5 + rand() * 0.7, z + randSigned() * 1.8, randSigned() * 0.6, 0.2, randSigned() * 0.6,
          randRange(2, 2.8), randRange(2, 2.5), randRange(4, 6), E.r * 0.8, E.g * 0.8, E.b * 0.8, 0.2, 0);
      }
    },

    flash(x, y, z) {
      P.emit(KIND.GLOW, x, y, z, 0, 0, 0, 3.2, 2.4, 0.16, 1, 1, 1, 1, 2.3);
      P.emit(KIND.FLARE, x, y, z, 0, 0, 0, 6.5, 1.3, 0.14, 1, 1, 1, 0.95, 2.3);
      P.emit(KIND.STAR, x, y, z, 0, 0, 0, 1.6, 1.8, 0.08, 1, 1, 1, 1, 2.2);
      for (let i = n(16); i > 0; i--) {
        hemisphere(-0.3);
        const sp = randRange(6, 18);
        P.emit(KIND.SPARK, x, y, z, hx * sp, hy * sp, hz * sp, randRange(0.008, 0.015), 1, randRange(0.18, 0.42), 1, 1, 1, 1, randRange(1.5, 1.9));
      }
      for (let i = n(4); i > 0; i--) {
        hemisphere(0.2);
        const tone = randRange(0.5, 0.62);
        P.emit(KIND.SMOKE, x + hx * 0.1, y + hy * 0.1, z + hz * 0.1, hx * 1.6, hy * 1.6 + 0.3, hz * 1.6, randRange(0.3, 0.42), randRange(3, 3.8), randRange(1.2, 1.9), tone, tone, tone, 0.3, 0);
      }
    },

    smokePop(x, y, z) {
      for (let i = n(6); i > 0; i--) {
        hemisphere(0.1);
        const tone = randRange(0.6, 0.72);
        P.emit(KIND.DUST, x + hx * 0.1, y + 0.1 + hy * 0.1, z + hz * 0.1, hx * 3, hy * 2.2 + 0.4, hz * 3, randRange(0.28, 0.4), randRange(3, 4), randRange(1, 1.6), tone, tone, tone, 0.5, 0);
      }
      for (let i = n(5); i > 0; i--) {
        hemisphere(0.2);
        const sp = randRange(2, 5);
        P.emit(KIND.SPARK, x, y + 0.05, z, hx * sp, hy * sp, hz * sp, 0.008, 1, randRange(0.15, 0.3), 1, 1, 1, 1, 1);
      }
    },
  };
}
