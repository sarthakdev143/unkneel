// Weathering baked into a prop's vertex colours (the surface and finish
// shaders multiply the tint by them):
//   - ambient occlusion between the prop's own parts and against the ground,
//     from a few short rays per vertex against the oriented bounds of every
//     primitive: battens shade the boards beside them, a barrel darkens where
//     it meets the floor, recesses go dark;
//   - dirt climbing from the ground, a little sun-bleach on top faces;
//   - low-frequency mottling so large panels are not one flat tone.
// It runs once per prop model (not per instance), so it can afford rays.

import { valueNoise } from '../../util.js';

const GOLDEN = 2.399963229728653;
const RAYS = 8;
const LIFT = 0.012;
/** Occlusion value of a vertex that sits inside a neighbouring part (a joint). */
const JOINT = 0.75;

const DIRS = (() => {
  const out = new Float32Array(RAYS * 3);
  for (let i = 0; i < RAYS; i++) {
    const u = (i + 0.5) / RAYS;
    const r = Math.sqrt(u);
    out[i * 3] = r * Math.cos(i * GOLDEN + 0.4);
    out[i * 3 + 1] = r * Math.sin(i * GOLDEN + 0.4);
    out[i * 3 + 2] = Math.sqrt(1 - u);
  }
  return out;
})();

/**
 * @typedef {object} Occluder  oriented box of one primitive in prop space
 * @property {number} id        primitive id (a vertex is never shaded by its own primitive)
 * @property {Float64Array} m   3 x 4 affine: prop space -> box space (rows)
 * @property {number} hx @property {number} hy @property {number} hz half sizes in box space
 * @property {number} cx @property {number} cy @property {number} cz centre in prop space
 * @property {number} radius    bounding sphere
 */

/**
 * @param {Array<{mesh: import('../../meshBuilder.js').MeshBuilder, prim: Int32Array, shade: boolean}>} parts
 * @param {Occluder[]} occluders
 * @param {object} opts
 * @param {number} opts.radius    reach of the occlusion rays, metres
 * @param {number} opts.strength  0..1 darkening of a fully occluded vertex
 * @param {number} opts.ground    0..1 darkening at ground level (dirt), fading out at `groundHeight`
 * @param {number} opts.groundHeight
 * @param {number} opts.bleach    brightening of upward faces (0.05 = 5%)
 * @param {number} opts.mottle    amplitude of the tone noise
 * @param {number} opts.seed
 * @param {boolean} opts.onGround whether y = 0 is a floor the prop stands on
 */
export function shadeProp(parts, occluders, opts) {
  const steps = shadePropSteps(parts, occluders, opts);
  while (!steps.next().done);
}

/**
 * The same work as a generator that yields every 32 vertices (a few rays each
 * against every nearby part: well under a millisecond even before the JIT has
 * warmed up), so a time-sliced build can spread a large model over as many
 * slices as it needs.
 */
export function* shadePropSteps(parts, occluders, opts) {
  const R = opts.radius;
  /** @type {Map<string, number>} */
  const cache = new Map();
  const near = [];
  for (const part of parts) {
    if (!part.shade || !part.mesh.color) continue;
    const mesh = part.mesh;
    const P = mesh.position;
    const N = mesh.normal;
    const C = mesh.color;
    const cn = mesh.layout.color;
    for (let v = 0; v < mesh.count; v++) {
      if ((v & 31) === 31) yield;
      const px = P[v * 3];
      const py = P[v * 3 + 1];
      const pz = P[v * 3 + 2];
      const nx = N[v * 3];
      const ny = N[v * 3 + 1];
      const nz = N[v * 3 + 2];
      const own = part.prim[v];
      const key = `${Math.round(px * 400)},${Math.round(py * 400)},${Math.round(pz * 400)},${Math.round(nx * 3)},${Math.round(ny * 3)},${Math.round(nz * 3)},${own}`;
      let ao = cache.get(key);
      if (ao === undefined) {
        ao = 1;
        if (opts.strength > 0) {
          const ox = px + nx * LIFT;
          const oy = py + ny * LIFT;
          const oz = pz + nz * LIFT;
          near.length = 0;
          let joint = false;
          for (let k = 0; k < occluders.length; k++) {
            const o = occluders[k];
            if (o.id === own) continue;
            const dx = o.cx - ox;
            const dy = o.cy - oy;
            const dz = o.cz - oz;
            const reach = o.radius + R;
            if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
            const m = o.m;
            const bx = m[0] * ox + m[1] * oy + m[2] * oz + m[3];
            const by = m[4] * ox + m[5] * oy + m[6] * oz + m[7];
            const bz = m[8] * ox + m[9] * oy + m[10] * oz + m[11];
            if (Math.abs(bx) < o.hx && Math.abs(by) < o.hy && Math.abs(bz) < o.hz) joint = true;
            near.push(o, bx, by, bz);
          }
          let occ = 0;
          if (joint) occ = JOINT * RAYS;
          else {
            // Tangent frame.
            let tx;
            let ty;
            let tz;
            if (Math.abs(ny) > 0.9) {
              tx = 1;
              ty = 0;
              tz = 0;
            } else {
              const l = Math.sqrt(nx * nx + nz * nz) || 1;
              tx = -nz / l;
              ty = 0;
              tz = nx / l;
            }
            const d0 = tx * nx + ty * ny + tz * nz;
            tx -= nx * d0;
            ty -= ny * d0;
            tz -= nz * d0;
            const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
            tx /= tl;
            ty /= tl;
            tz /= tl;
            const sx = ny * tz - nz * ty;
            const sy = nz * tx - nx * tz;
            const sz = nx * ty - ny * tx;
            for (let i = 0; i < RAYS; i++) {
              const a = DIRS[i * 3];
              const b = DIRS[i * 3 + 1];
              const c = DIRS[i * 3 + 2];
              const dx = tx * a + sx * b + nx * c;
              const dy = ty * a + sy * b + ny * c;
              const dz = tz * a + sz * b + nz * c;
              let tMin = R;
              if (opts.onGround && dy < -1e-4) {
                const tg = -oy / dy;
                if (tg >= 0 && tg < tMin) tMin = tg;
              }
              for (let k = 0; k < near.length; k += 4) {
                const o = near[k];
                const m = o.m;
                const ex = m[0] * dx + m[1] * dy + m[2] * dz;
                const ey = m[4] * dx + m[5] * dy + m[6] * dz;
                const ez = m[8] * dx + m[9] * dy + m[10] * dz;
                // Slab test in box space.
                let t0 = 0;
                let t1 = tMin;
                const bx = near[k + 1];
                const by = near[k + 2];
                const bz = near[k + 3];
                if (Math.abs(ex) < 1e-9) {
                  if (Math.abs(bx) > o.hx) continue;
                } else {
                  let ta = (-o.hx - bx) / ex;
                  let tb = (o.hx - bx) / ex;
                  if (ta > tb) [ta, tb] = [tb, ta];
                  if (ta > t0) t0 = ta;
                  if (tb < t1) t1 = tb;
                  if (t0 > t1) continue;
                }
                if (Math.abs(ey) < 1e-9) {
                  if (Math.abs(by) > o.hy) continue;
                } else {
                  let ta = (-o.hy - by) / ey;
                  let tb = (o.hy - by) / ey;
                  if (ta > tb) [ta, tb] = [tb, ta];
                  if (ta > t0) t0 = ta;
                  if (tb < t1) t1 = tb;
                  if (t0 > t1) continue;
                }
                if (Math.abs(ez) < 1e-9) {
                  if (Math.abs(bz) > o.hz) continue;
                } else {
                  let ta = (-o.hz - bz) / ez;
                  let tb = (o.hz - bz) / ez;
                  if (ta > tb) [ta, tb] = [tb, ta];
                  if (ta > t0) t0 = ta;
                  if (tb < t1) t1 = tb;
                  if (t0 > t1) continue;
                }
                if (t0 < tMin) tMin = t0;
              }
              occ += 1 - tMin / R;
            }
          }
          ao = 1 - opts.strength * (occ / RAYS);
        }
        cache.set(key, ao);
      }
      let k = ao;
      if (opts.ground > 0 && opts.onGround && py < opts.groundHeight) {
        const g = 1 - py / opts.groundHeight;
        k *= 1 - opts.ground * g * g * (0.65 + 0.7 * valueNoise(px * 3.1 + pz * 1.7, pz * 2.9 - px * 1.3, opts.seed));
      }
      if (opts.bleach > 0 && ny > 0.6) k *= 1 + opts.bleach;
      if (opts.mottle > 0) k *= 1 + opts.mottle * (valueNoise(px * 1.4 + py * 0.9, pz * 1.4 - py * 0.7, opts.seed + 17) - 0.5) * 2;
      C[v * cn] *= k;
      C[v * cn + 1] *= k;
      C[v * cn + 2] *= k;
    }
  }
}
