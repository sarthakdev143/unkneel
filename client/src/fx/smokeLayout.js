// Geometry of a smoke-grenade cloud, free of three.js so tests can check it.
//
// A cloud is a fixed cover of BODY_COUNT solid balls plus detail puffs on its
// surface. Every body ball is drawn with the atlas DENSE cell, which is opaque
// inside DENSE_SOLID of its radius; the union of those opaque balls contains
// the whole part above the floor of the sphere the game treats as blocking
// sight (SMOKE_BLOCK_FRACTION of the current radius, CONTRACT 9.10), at every
// age. The detail puffs only shape the silhouette.
//
// Units: everything is in fractions of the cloud's full radius, relative to
// the grenade's resting point, y up from the floor.

import { SMOKE_BLOCK_FRACTION } from '../../../shared/constants.js';
import { mulberry32 } from '../../../shared/math.js';
import { smokeRadiusAt } from '../../../shared/ballistics.js';
import { DENSE_SOLID } from './atlas.js';

export const BODY_COUNT = 15;
export const MIN_PUFFS = BODY_COUNT + 5;
export const MAX_PUFFS = 40;
/** Floats per puff: x y z, sprite radius, alpha, rotation, spin, body flag, phase, rise, pull, shade. */
export const PUFF = 12;
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** The cloud never starts smaller than this fraction of its full size (it bursts out of the canister). */
const BIRTH_SIZE = 0.22;
/** How far toward the eye a ball's sprite is drawn, in sprite radii: just in front of its opaque part. */
const BODY_PULL = DENSE_SOLID + 0.04;

/**
 * Body balls of a cloud lying on a floor (a dome over the grenade):
 * [ring radius, height, opaque radius, count, turn].
 */
const DOME = [
  [0, 0.26, 0.5, 1, 0],
  [0.55, 0.15, 0.45, 8, 0],
  [0.45, 0.48, 0.44, 5, 0.3],
  [0, 0.64, 0.37, 1, 0],
];
/** Body balls of a cloud that burst in the air (a full ball): a core, 6 along the axes, 8 on the diagonals. */
const BALL = [
  [0, 0, 0.56, 1, 0],
  [0, 0.6, 0.55, 1, 0],
  [0, -0.6, 0.55, 1, 0],
  [0.6, 0, 0.55, 4, 0],
  [0.49, 0.346, 0.55, 4, 0.5],
  [0.49, -0.346, 0.55, 4, 0.5],
];
/** A grenade this close to the floor (in full radii) makes a dome standing on that floor; higher up, a ball around itself. */
export const DOME_MAX_HEIGHT = 0.12;

/**
 * Scale of a dome whose grenade lies `height` full radii above the floor the dome stands on: the
 * blocking sphere is centred that much higher than the dome, so the dome grows to contain it.
 */
export function domeFit(height) {
  return 1 + Math.max(0, height) / SMOKE_BLOCK_FRACTION;
}

/**
 * Lay out one cloud into `out`.
 * @param {Float32Array} out at least n * PUFF floats
 * @param {number} n puffs wanted (clamped to MIN_PUFFS .. MAX_PUFFS)
 * @param {number} seed
 * @param {boolean} [airborne] the grenade burst clear of any floor: a ball instead of a dome
 * @returns {number} puffs written; the first BODY_COUNT are the body balls
 */
export function layoutCloud(out, n, seed, airborne = false) {
  const rng = mulberry32((seed * 2654435761) >>> 0 || 1);
  const count = Math.max(MIN_PUFFS, Math.min(MAX_PUFFS, n | 0));
  const turn = rng() * TAU;
  let i = 0;
  for (const [ring, height, solid, balls, offset] of airborne ? BALL : DOME) {
    for (let k = 0; k < balls; k++) {
      // A little play in the angle keeps two clouds from looking alike; the cover is tested with it.
      const a = turn + ((k + offset + (rng() - 0.5) * 0.08) / balls) * TAU;
      const o = i * PUFF;
      out[o] = Math.cos(a) * ring;
      out[o + 1] = height;
      out[o + 2] = Math.sin(a) * ring;
      out[o + 3] = solid / DENSE_SOLID;
      out[o + 4] = 1;
      out[o + 5] = rng() * TAU;
      out[o + 6] = (rng() * 2 - 1) * 0.05;
      out[o + 7] = 1;
      out[o + 8] = rng() * TAU;
      out[o + 9] = 0.2 + rng() * 0.4;
      out[o + 10] = BODY_PULL;
      out[o + 11] = 1;
      i++;
    }
  }
  // Detail: smaller, softer puffs standing proud of the body, all over it.
  const detail = count - BODY_COUNT;
  for (let k = 0; k < detail; k++) {
    const t = (k + 0.5) / detail;
    const up = airborne ? 1 - 2 * t : 0.04 + 0.96 * t;
    const flat = Math.sqrt(Math.max(0, 1 - up * up));
    const a = turn + k * GOLDEN + rng() * 0.4;
    const reach = 0.8 + rng() * 0.14;
    const o = i * PUFF;
    out[o] = Math.cos(a) * flat * reach;
    out[o + 1] = airborne ? up * reach : Math.max(0.16, up * reach * 0.94);
    out[o + 2] = Math.sin(a) * flat * reach;
    out[o + 3] = 0.3 + rng() * 0.1;
    out[o + 4] = 0.78 + rng() * 0.2;
    out[o + 5] = rng() * TAU;
    out[o + 6] = (rng() * 2 - 1) * 0.14;
    out[o + 7] = 0;
    out[o + 8] = rng() * TAU;
    out[o + 9] = 0.5 + rng() * 0.9;
    out[o + 10] = 0.3;
    out[o + 11] = 1;
    i++;
  }
  return count;
}

/** Scratch result of cloudStage(). */
const stage = { now: 0, size: 0, bodyAlpha: 0, detailAlpha: 0, thin: 0 };

/**
 * Where a cloud is in its life.
 * @param {import('../../../shared/types.js').EquipmentDef} def EQUIPMENT.smoke
 * @param {number} age seconds
 * @returns {{now: number, size: number, bodyAlpha: number, detailAlpha: number, thin: number}} (reused)
 *   now: blocking-sphere fraction of the full radius (smokeRadiusAt / radius); size: scale of the
 *   layout, never below `now`; thin: 0 until the cloud starts to dissolve, then up to 1
 */
export function cloudStage(def, age) {
  const now = smokeRadiusAt(def, age) / def.radius;
  const fading = age > def.duration - def.fadeTime;
  stage.now = now;
  if (!fading) {
    // Burst out, then swell with the blocking sphere.
    stage.size = BIRTH_SIZE + (1 - BIRTH_SIZE) * now;
    stage.bodyAlpha = smooth01(age / 0.22);
    stage.detailAlpha = smooth01(age / 0.4);
    stage.thin = 0;
  } else {
    // Dissolving: the wisps thin out and drift off, the body draws in under them and only goes at the very end.
    stage.size = 0.3 + 0.7 * Math.pow(now, 0.7);
    stage.bodyAlpha = smooth01(now / 0.09);
    stage.detailAlpha = (0.25 + 0.75 * now) * smooth01(now / 0.1);
    stage.thin = 1 - now;
  }
  return stage;
}

/**
 * Opacity of the body cover along any sight line that ends at a point (0 clear .. 1 solid): the
 * point is hidden by every ball whose opaque part contains it, because that ball's sprite is drawn
 * in front of that part. Used by the tests; the renderer does not need it.
 * @param {Float32Array} puffs from layoutCloud @param {number} size cloudStage().size
 * @param {number} bodyAlpha cloudStage().bodyAlpha
 * @param {number} x point, in full radii from the grenade @param {number} y @param {number} z
 */
export function coverAt(puffs, size, bodyAlpha, x, y, z) {
  let clear = 1;
  for (let i = 0; i < BODY_COUNT; i++) {
    const o = i * PUFF;
    const dx = x - puffs[o] * size;
    const dy = y - puffs[o + 1] * size;
    const dz = z - puffs[o + 2] * size;
    const solid = puffs[o + 3] * DENSE_SOLID * size;
    if (dx * dx + dy * dy + dz * dz <= solid * solid) clear *= 1 - bodyAlpha;
  }
  return 1 - clear;
}

export function smooth01(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}
