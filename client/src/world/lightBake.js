// Baked ambient light for the static world (CONTRACT 9.5 `bake` attribute,
// 9.7 step 1) and the sky-visibility field behind getSkyVisibility().
//
// Model, per bake sample (a vertex position + face normal):
//   cosine-weighted hemisphere rays against the collision world (RAY.BULLET);
//   a ray that escapes sees the sky (1); a ray that hits something sees that
//   surface lit by ITS sky (the sky-visibility field at the hit point, times a
//   bounce albedo). So open ground is 1, a wall base about 0.6, an alley floor
//   0.2 - 0.3, and a room is dark except where rays reach a door or window.
//   A map may add the sun's bounce (LightingPreset.sunBounce): a ray that hits a
//   surface the sun reaches adds sunBounce times that surface's cosine to the sun,
//   so a wall in shade across a street from a sunlit one is lifted by it (0: off,
//   the model above unchanged).
// The same fixed ray set is used for every sample with the same normal, which
// trades noise for smooth gradients (16 rays per vertex would otherwise speckle).

import { RAY } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';

/** Share of the light a lit surface passes on (albedo times a little multi-bounce). */
const BOUNCE = 0.38;
/** Ambient never falls below this: stands in for the bounces the model does not trace. */
const FLOOR = 0.07;
const SKY_RAYS = 14;
const SKY_RANGE = 70;
/** A level or downward ray that travels this far without a hit counts as open. */
const RAY_RANGE = 32;
const GOLDEN = 2.399963229728653;
const LIFT = 0.02;
const VERSION = 6;
/** The bake model's version: part of a world asset's light key (worldAsset.js). */
export const BAKE_VERSION = VERSION;
/** In-plane steps tried for a sample that starts inside a solid: the four sides, then the diagonals. */
const NUDGES = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, -1, 1, 1, -1, -1, -1];

/** Height above which nothing blocks a ray: an upward ray is cut off there instead of crossing the whole grid. */
function ceilingOf(world) {
  let top = world.bounds.min[1];
  for (const s of world.solids) if ((s.flags & RAY.BULLET) === 0 && s.max[1] > top) top = s.max[1];
  return top + 0.25;
}

/** @type {Map<string, Float32Array>} finished bakes of this session, newest last */
const bakeCache = new Map();
const CACHE_ENTRIES = 4;

/** Cosine-weighted directions about +Z (tangent space), a Fibonacci spiral. */
function hemisphere(n, phase) {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const r = Math.sqrt(u);
    const phi = i * GOLDEN + phase;
    out[i * 3] = r * Math.cos(phi);
    out[i * 3 + 1] = r * Math.sin(phi);
    out[i * 3 + 2] = Math.sqrt(1 - u);
  }
  return out;
}

/**
 * Sky visibility on a 1 m lattice over the map, computed on demand and kept:
 * the share of a cosine-weighted upper hemisphere that reaches open sky from a
 * cell centre. Serves the bake (light arriving at a hit point) and, smoothed,
 * ctx.environment.getSkyVisibility().
 * @param {import('../../../shared/sim/world.js').CollisionWorld} world
 */
export function createSkyField(world) {
  const b = world.bounds;
  const x0 = Math.floor(b.min[0]) - 2;
  const y0 = Math.floor(b.min[1]);
  const z0 = Math.floor(b.min[2]) - 2;
  const nx = Math.ceil(b.max[0]) + 2 - x0;
  const ny = Math.ceil(b.max[1]) + 1 - y0;
  const nz = Math.ceil(b.max[2]) + 2 - z0;
  /** NaN = not computed yet; -1 = the cell centre is inside a solid. */
  const values = new Float32Array(nx * ny * nz).fill(NaN);
  const dirs = hemisphere(SKY_RAYS, 0.7);
  const hit = createRayHit();
  const top = ceilingOf(world);

  /** Sky share at an exact point. */
  function probe(x, y, z) {
    if (y >= top) return 1;
    let open = 0;
    for (let i = 0; i < SKY_RAYS; i++) {
      // Tangent space +Z is world +Y here.
      const dy = dirs[i * 3 + 2];
      const reach = Math.min(SKY_RANGE, (top - y) / dy);
      if (!world.raycast(x, y, z, dirs[i * 3], dy, dirs[i * 3 + 1], reach, RAY.BULLET, hit)) open++;
    }
    return open / SKY_RAYS;
  }

  function cell(ix, iy, iz) {
    ix = ix < 0 ? 0 : ix >= nx ? nx - 1 : ix;
    iy = iy < 0 ? 0 : iy >= ny ? ny - 1 : iy;
    iz = iz < 0 ? 0 : iz >= nz ? nz - 1 : iz;
    const k = (iy * nz + iz) * nx + ix;
    let v = values[k];
    if (v !== v) {
      const cx = x0 + ix + 0.5;
      const cy = y0 + iy + 0.5;
      const cz = z0 + iz + 0.5;
      v = world.overlapBox(cx - 0.01, cy - 0.01, cz - 0.01, cx + 0.01, cy + 0.01, cz + 0.01, RAY.BULLET) ? -1 : probe(cx, cy, cz);
      values[k] = v;
    }
    return v;
  }

  return {
    /** Nearest-cell value; a cell whose centre is buried is probed at the point itself. */
    at(x, y, z) {
      const v = cell(Math.floor(x - x0), Math.floor(y - y0), Math.floor(z - z0));
      return v >= 0 ? v : probe(x, y, z);
    },
    /** Trilinear blend of the surrounding cells, skipping buried ones. 0 (deep interior) .. 1 (open sky). */
    smooth(x, y, z) {
      const fx = x - x0 - 0.5;
      const fy = y - y0 - 0.5;
      const fz = z - z0 - 0.5;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const iz = Math.floor(fz);
      const tx = fx - ix;
      const ty = fy - iy;
      const tz = fz - iz;
      let sum = 0;
      let weight = 0;
      for (let k = 0; k < 8; k++) {
        const dx = k & 1;
        const dy = (k >> 1) & 1;
        const dz = (k >> 2) & 1;
        const v = cell(ix + dx, iy + dy, iz + dz);
        if (v < 0) continue;
        const w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
        sum += v * w;
        weight += w;
      }
      return weight > 1e-4 ? sum / weight : 0;
    },
  };
}

/** Cheap fingerprint of the sample set, so a cached bake is only reused for identical geometry. */
function fingerprint(position, normal, count) {
  let h = 0x811c9dc5;
  const ip = new Int32Array(position.buffer, position.byteOffset, count * 3);
  const inn = new Int32Array(normal.buffer, normal.byteOffset, count * 3);
  for (let i = 0; i < count * 3; i++) {
    h = Math.imul(h ^ ip[i], 0x01000193);
    h = Math.imul(h ^ inn[i], 0x01000193);
  }
  return h >>> 0;
}

/**
 * The ambient-light estimator for one world: `point()` evaluates the model at
 * a position + normal. Reuses its scratch objects; not re-entrant.
 * @param {import('../../../shared/sim/world.js').CollisionWorld} world
 * @param {ReturnType<typeof createSkyField>} sky
 * @param {number} rayCount rays per evaluation (QualityParams.aoBakeSamples)
 * @param {number} [indoorAmbient] map-local fill for surfaces under a roof.
 *   0 leaves every map on the outdoor model. A closed ceiling is clamped up
 *   toward this value so a shed reads as dim rather than black; open ground
 *   is untouched because its upward ray misses.
 * @param {number} [sunBounce] the sun's bounce off sunlit surfaces (LightingPreset.sunBounce); 0: none
 * @param {number[]} [sunDir] toward the sun (LightingPreset.sunDir), wanted with a sunBounce
 */
export function createBaker(world, sky, rayCount, indoorAmbient = 0, sunBounce = 0, sunDir = null) {
  const rays = Math.max(4, Math.min(64, Math.round(rayCount || 16)));
  const indoor = indoorAmbient > 0 ? indoorAmbient : 0;
  const dirs = hemisphere(rays, 0.35);
  const hit = createRayHit();
  const shadowHit = createRayHit();
  let sun = null;
  if (sunBounce > 0 && sunDir) {
    const l = Math.sqrt(sunDir[0] * sunDir[0] + sunDir[1] * sunDir[1] + sunDir[2] * sunDir[2]);
    if (l > 0 && sunDir[1] > 0) sun = [sunDir[0] / l, sunDir[1] / l, sunDir[2] / l];
  }
  /** The sun's bounce off a hit surface: its cosine to the sun when nothing stands between them. */
  const sunlit = (h) => {
    const c = h.nx * sun[0] + h.ny * sun[1] + h.nz * sun[2];
    if (c <= 0) return 0;
    const sx = h.x + h.nx * 0.05;
    const sy = h.y + h.ny * 0.05;
    const sz = h.z + h.nz * 0.05;
    const reach = Math.min(SKY_RANGE, (top - sy) / sun[1]);
    baker.cast += 1;
    return reach > 0 && world.raycast(sx, sy, sz, sun[0], sun[1], sun[2], reach, RAY.BULLET, shadowHit) ? 0 : c;
  };
  const top = ceilingOf(world);
  const NUDGE = 0.03;
  const free = (x, y, z) => !world.overlapBox(x - 0.004, y - 0.004, z - 0.004, x + 0.004, y + 0.004, z + 0.004, RAY.BULLET);
  const baker = {
    rays,
    /** Rays cast so far. */
    cast: 0,
    /**
     * Ambient light 0..1 arriving at a surface point with unit normal n.
     * A point buried in a solid is stepped sideways off it first; 0 when it stays buried.
     */
    point(px, py, pz, nx, ny, nz) {
      // Tangent frame: t1 = a unit vector perpendicular to n, t2 = n x t1.
      let t1x;
      let t1y;
      let t1z;
      if (Math.abs(ny) > 0.9) {
        t1x = 1;
        t1y = 0;
        t1z = 0;
      } else {
        const l = Math.sqrt(nx * nx + nz * nz);
        t1x = -nz / l;
        t1y = 0;
        t1z = nx / l;
      }
      const d = t1x * nx + t1y * ny + t1z * nz;
      t1x -= nx * d;
      t1y -= ny * d;
      t1z -= nz * d;
      const tl = Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z) || 1;
      t1x /= tl;
      t1y /= tl;
      t1z /= tl;
      const t2x = ny * t1z - nz * t1y;
      const t2y = nz * t1x - nx * t1z;
      const t2z = nx * t1y - ny * t1x;

      let ox = px + nx * LIFT;
      let oy = py + ny * LIFT;
      let oz = pz + nz * LIFT;
      if (!free(ox, oy, oz)) {
        // A vertex on the edge of something that stands on this face: step sideways off it.
        let found = false;
        for (let k = 0; k < 8 && !found; k++) {
          const a = NUDGES[k * 2] * NUDGE;
          const b = NUDGES[k * 2 + 1] * NUDGE;
          const qx = ox + t1x * a + t2x * b;
          const qy = oy + t1y * a + t2y * b;
          const qz = oz + t1z * a + t2z * b;
          if (free(qx, qy, qz)) {
            ox = qx;
            oy = qy;
            oz = qz;
            found = true;
          }
        }
        if (!found) return 0;
      }

      let light = 0;
      let open = 0;
      let skyHits = 0;
      for (let i = 0; i < rays; i++) {
        const a = dirs[i * 3];
        const b = dirs[i * 3 + 1];
        const c = dirs[i * 3 + 2];
        const dx = t1x * a + t2x * b + nx * c;
        const dy = t1y * a + t2y * b + ny * c;
        const dz = t1z * a + t2z * b + nz * c;
        // An upward ray only has to clear the tallest thing on the map.
        const reach = dy > 0.03 ? Math.min(SKY_RANGE, (top - oy) / dy) : RAY_RANGE;
        if (reach <= 0 || !world.raycast(ox, oy, oz, dx, dy, dz, reach, RAY.BULLET, hit)) {
          // Below the horizon nothing is sky: far ground is lit ground (and sunlit, with a bounce).
          light += dy >= -0.02 ? 1 : BOUNCE + (sun ? sunBounce * sun[1] : 0);
          open += 1;
          skyHits += 1;
          continue;
        }
        const t = hit.t;
        open += t >= 1.2 ? 1 : t / 1.2;
        light += BOUNCE * sky.at(hit.x + hit.nx * 0.45, hit.y + hit.ny * 0.45, hit.z + hit.nz * 0.45);
        if (sun) light += sunBounce * sunlit(hit);
      }
      baker.cast += rays;
      const ambient = light / rays;
      const floor = FLOOR * (0.45 + 0.55 * (open / rays));
      let result = ambient > floor ? ambient : floor;
      // Under a roof the outdoor model collapses to FLOOR, so a ceiling is black
      // even when the map's ambient is high. A surface that already sees the sky
      // (an outside wall, the yard) is left alone.
      if (indoor > result && skyHits / rays < 0.42 && oy < top) {
        const reach = Math.min(16, top - oy);
        if (reach > 0.05 && world.raycast(ox, oy, oz, 0, 1, 0, reach, RAY.BULLET, hit)) {
          baker.cast += 1;
          const lifted = indoor * (0.72 + 0.28 * (skyHits / rays));
          if (lifted > result) result = lifted;
        }
      }
      return result;
    },
    /** Metres above the walkable surface below a point just off a face (0..4). */
    height(px, py, pz, nx, ny, nz) {
      if (ny > 0.5) return 0;
      const gy = py + (ny < -0.5 ? -0.05 : 0.03);
      const h = world.groundAt(px + nx * 0.06, gy, pz + nz * 0.06, 8, hit, RAY.OBJECT) ? gy - hit.y : 4;
      return h < 0 ? 0 : h > 4 ? 4 : h;
    },
  };
  return baker;
}

/**
 * @param {object} args
 * @param {ReturnType<typeof createBaker>} args.baker
 * @param {{count: number, position: Float32Array, normal: Float32Array, flat: Uint8Array}} args.samples
 * @param {number} args.mapHash
 * @param {ReturnType<import('./util.js').createSlicer>} args.slicer
 * @param {(fraction: number) => void} [args.onProgress]
 * @returns {Promise<{values: Float32Array, cached: boolean, rays: number}|null>} two floats per sample
 *   (x = ambient 0..1, y = metres above the walkable surface below, 0..4); null when cancelled
 */
export async function bakeSamples(args) {
  const { baker, samples, slicer } = args;
  const count = samples.count;
  const key = `${VERSION}:${args.mapHash >>> 0}:${baker.rays}:${count}:${fingerprint(samples.position, samples.normal, count)}`;
  const cachedValues = bakeCache.get(key);
  if (cachedValues) {
    bakeCache.delete(key);
    bakeCache.set(key, cachedValues);
    return { values: cachedValues, cached: true, rays: 0 };
  }
  const values = new Float32Array(count * 2);
  const P = samples.position;
  const N = samples.normal;
  const before = baker.cast;
  for (let s = 0; s < count; s++) {
    const o = s * 3;
    const ambient = baker.point(P[o], P[o + 1], P[o + 2], N[o], N[o + 1], N[o + 2]);
    values[s * 2] = ambient;
    values[s * 2 + 1] = ambient > 0 ? baker.height(P[o], P[o + 1], P[o + 2], N[o], N[o + 1], N[o + 2]) : 0;
    if (slicer.due()) {
      args.onProgress?.(s / count);
      if (await slicer.pause()) return null;
    }
  }
  bakeCache.set(key, values);
  while (bakeCache.size > CACHE_ENTRIES) bakeCache.delete(bakeCache.keys().next().value);
  return { values, cached: false, rays: baker.cast - before };
}
