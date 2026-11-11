// Uniform spatial grid over a map's solids, plus the three primitive queries
// every CollisionWorld operation is built from: "which solids touch this box",
// "does anything overlap this box" and "walk this ray through the cells"
// (3D DDA). Internal to shared/sim: use CollisionWorld (world.js) from outside.
//
// Solids are flattened into typed arrays once (min xyz, max xyz per solid), so
// the hot loops never touch the MapDef objects. Nothing here allocates after
// construction; to keep it that way the numeric arguments and results of the
// queries travel in Float64Arrays (`ray`, a caller's box) rather than as call
// arguments: a double handed to a function the JIT did not inline is boxed on
// the heap, a double written to a typed array never is.

/** @typedef {import('../types.js').Solid} Solid */

/** A direction component smaller than this is treated as parallel to the slab. */
const PARALLEL = 1e-12;
/**
 * A solid is registered in every cell it comes within PAD of. That makes the
 * ray walk immune to float error at cell borders: whatever the walk decides
 * near a border, the solids on both sides of it are in the cell it visits.
 */
const PAD = 1e-3;
/** The cell size doubles until the grid has at most this many cells. */
const MAX_CELLS = 1 << 18;
/** Query stamps restart before the int32 counter can overflow. */
const STAMP_LIMIT = 0x7ffffff0;

// Slots of SolidGrid.ray.
export const RAY_OX = 0;
export const RAY_OY = 1;
export const RAY_OZ = 2;
export const RAY_DX = 3;
export const RAY_DY = 4;
export const RAY_DZ = 5;
/** In: the walk starts at this distance. */
export const RAY_TMIN = 6;
/** In: nothing entered beyond this distance counts. */
export const RAY_TMAX = 7;
/** Out: entry distance of the solid hit (0 when the ray starts inside it). */
export const RAY_HIT = 8;
/** Out: exit distance of that solid. */
export const RAY_EXIT = 9;
const RAY_SLOTS = 10;

export class SolidGrid {
  /**
   * @param {ReadonlyArray<Solid>} solids never mutated; index i here is index i there
   * @param {number} [cellSize] metres, default 4
   */
  constructor(solids, cellSize = 4) {
    const n = solids.length;
    /** Number of solids. */
    this.count = n;
    /** [minX, minY, minZ, maxX, maxY, maxZ] per solid. */
    this.box = new Float64Array(n * 6);
    /** SOLID.* flags per solid. */
    this.flags = new Int32Array(n);
    /** Surface index per solid. */
    this.surface = new Int32Array(n);
    this.stamp = new Int32Array(n);
    this.stampId = 0;

    const box = this.box;
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const s = solids[i];
      const o = i * 6;
      box[o] = s.min[0];
      box[o + 1] = s.min[1];
      box[o + 2] = s.min[2];
      box[o + 3] = s.max[0];
      box[o + 4] = s.max[1];
      box[o + 5] = s.max[2];
      this.flags[i] = s.flags | 0;
      this.surface[i] = s.surfaceIndex | 0;
      if (box[o] < x0) x0 = box[o];
      if (box[o + 1] < y0) y0 = box[o + 1];
      if (box[o + 2] < z0) z0 = box[o + 2];
      if (box[o + 3] > x1) x1 = box[o + 3];
      if (box[o + 4] > y1) y1 = box[o + 4];
      if (box[o + 5] > z1) z1 = box[o + 5];
    }
    if (!(x0 <= x1 && y0 <= y1 && z0 <= z1)) {
      x0 = y0 = z0 = 0;
      x1 = y1 = z1 = 1;
    }
    x0 -= 2 * PAD;
    y0 -= 2 * PAD;
    z0 -= 2 * PAD;
    x1 += 2 * PAD;
    y1 += 2 * PAD;
    z1 += 2 * PAD;

    let cell = cellSize > 0 ? cellSize : 4;
    let nx = 1;
    let ny = 1;
    let nz = 1;
    for (;;) {
      nx = Math.max(1, Math.ceil((x1 - x0) / cell));
      ny = Math.max(1, Math.ceil((y1 - y0) / cell));
      nz = Math.max(1, Math.ceil((z1 - z0) / cell));
      if (nx * ny * nz <= MAX_CELLS) break;
      cell *= 2;
    }
    this.cell = cell;
    this.inv = 1 / cell;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    /** Grid volume (cells cover exactly x0 .. x0 + nx * cell). */
    this.x0 = x0;
    this.y0 = y0;
    this.z0 = z0;
    this.x1 = x0 + nx * cell;
    this.y1 = y0 + ny * cell;
    this.z1 = z0 + nz * cell;

    // Compressed rows: the solids of cell c are cellItems[cellStart[c] .. cellStart[c + 1]),
    // in ascending solid index.
    const nc = nx * ny * nz;
    const start = new Int32Array(nc + 1);
    const range = new Int32Array(6);
    for (let i = 0; i < n; i++) {
      this._cellRange(i, range);
      for (let iy = range[1]; iy <= range[4]; iy++) {
        for (let iz = range[2]; iz <= range[5]; iz++) {
          const row = (iy * nz + iz) * nx;
          for (let ix = range[0]; ix <= range[3]; ix++) start[row + ix + 1]++;
        }
      }
    }
    for (let c = 0; c < nc; c++) start[c + 1] += start[c];
    const items = new Int32Array(start[nc]);
    const cursor = start.slice(0, nc);
    for (let i = 0; i < n; i++) {
      this._cellRange(i, range);
      for (let iy = range[1]; iy <= range[4]; iy++) {
        for (let iz = range[2]; iz <= range[5]; iz++) {
          const row = (iy * nz + iz) * nx;
          for (let ix = range[0]; ix <= range[3]; ix++) items[cursor[row + ix]++] = i;
        }
      }
    }
    this.cellStart = start;
    this.cellItems = items;

    /**
     * castRay input and output, indexed by the RAY_* constants: origin,
     * UNIT direction, start and end distance in; entry and exit distance of
     * the solid hit out.
     */
    this.ray = new Float64Array(RAY_SLOTS);
    // More about the last castRay hit.
    /** Axis (0 x, 1 y, 2 z) of the face entered, -1 when the ray starts inside. */
    this.hitAxis = -1;
    /** Axis of the face the ray leaves through. */
    this.hitExitAxis = 0;
  }

  /** Inclusive cell range [ix0, iy0, iz0, ix1, iy1, iz1] of one solid, padded. */
  _cellRange(i, out) {
    const o = i * 6;
    const box = this.box;
    const inv = this.inv;
    out[0] = clampCell((box[o] - PAD - this.x0) * inv, this.nx);
    out[1] = clampCell((box[o + 1] - PAD - this.y0) * inv, this.ny);
    out[2] = clampCell((box[o + 2] - PAD - this.z0) * inv, this.nz);
    out[3] = clampCell((box[o + 3] + PAD - this.x0) * inv, this.nx);
    out[4] = clampCell((box[o + 4] + PAD - this.y0) * inv, this.ny);
    out[5] = clampCell((box[o + 5] + PAD - this.z0) * inv, this.nz);
  }

  _nextStamp() {
    if (++this.stampId >= STAMP_LIMIT) {
      this.stamp.fill(0);
      this.stampId = 1;
    }
    return this.stampId;
  }

  /**
   * Collect every solid whose box touches the query box (closed test) and is
   * not masked out. Each solid appears once.
   * @param {Float64Array} q query box [minX, minY, minZ, maxX, maxY, maxZ]
   * @param {number} mask solids with (flags & mask) != 0 are skipped
   * @param {Int32Array} out receives solid indices (must hold `count` entries)
   * @returns {number} how many were written
   */
  queryBox(q, mask, out) {
    const minX = q[0];
    const minY = q[1];
    const minZ = q[2];
    const maxX = q[3];
    const maxY = q[4];
    const maxZ = q[5];
    const inv = this.inv;
    const nx = this.nx;
    const nz = this.nz;
    const ix0 = clampCell((minX - this.x0) * inv, nx);
    const ix1 = clampCell((maxX - this.x0) * inv, nx);
    const iy0 = clampCell((minY - this.y0) * inv, this.ny);
    const iy1 = clampCell((maxY - this.y0) * inv, this.ny);
    const iz0 = clampCell((minZ - this.z0) * inv, nz);
    const iz1 = clampCell((maxZ - this.z0) * inv, nz);
    const sid = this._nextStamp();
    const box = this.box;
    const flags = this.flags;
    const stamp = this.stamp;
    const start = this.cellStart;
    const items = this.cellItems;
    let n = 0;
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const row = (iy * nz + iz) * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = row + ix;
          for (let k = start[c], e = start[c + 1]; k < e; k++) {
            const i = items[k];
            if (stamp[i] === sid) continue;
            stamp[i] = sid;
            if ((flags[i] & mask) !== 0) continue;
            const o = i * 6;
            if (box[o] > maxX || box[o + 3] < minX || box[o + 1] > maxY || box[o + 4] < minY || box[o + 2] > maxZ || box[o + 5] < minZ) continue;
            out[n++] = i;
          }
        }
      }
    }
    return n;
  }

  /**
   * Does any unmasked solid strictly overlap the box? (Touching faces do not count.)
   * @param {Float64Array} q query box [minX, minY, minZ, maxX, maxY, maxZ]
   * @param {number} mask
   * @returns {boolean}
   */
  overlapsAny(q, mask) {
    const minX = q[0];
    const minY = q[1];
    const minZ = q[2];
    const maxX = q[3];
    const maxY = q[4];
    const maxZ = q[5];
    const inv = this.inv;
    const nx = this.nx;
    const nz = this.nz;
    const ix0 = clampCell((minX - this.x0) * inv, nx);
    const ix1 = clampCell((maxX - this.x0) * inv, nx);
    const iy0 = clampCell((minY - this.y0) * inv, this.ny);
    const iy1 = clampCell((maxY - this.y0) * inv, this.ny);
    const iz0 = clampCell((minZ - this.z0) * inv, nz);
    const iz1 = clampCell((maxZ - this.z0) * inv, nz);
    const box = this.box;
    const flags = this.flags;
    const start = this.cellStart;
    const items = this.cellItems;
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const row = (iy * nz + iz) * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = row + ix;
          for (let k = start[c], e = start[c + 1]; k < e; k++) {
            const i = items[k];
            if ((flags[i] & mask) !== 0) continue;
            const o = i * 6;
            if (box[o] < maxX && box[o + 3] > minX && box[o + 1] < maxY && box[o + 4] > minY && box[o + 2] < maxZ && box[o + 5] > minZ) return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Walk the ray in `this.ray` (origin, UNIT direction, RAY_TMIN, RAY_TMAX)
   * through the grid and return the nearest solid it enters at a distance
   * <= RAY_TMAX (ties: the lowest solid index, so results never depend on cell
   * order). A solid that contains the origin is entered at 0. On a hit
   * ray[RAY_HIT], ray[RAY_EXIT], `hitAxis` and `hitExitAxis` describe it.
   * The walk itself starts at RAY_TMIN: solids entered before it must be
   * excluded by the caller.
   *
   * @param {number} mask solids with (flags & mask) != 0 are skipped
   * @param {number} ex0 @param {number} ex1 @param {number} ex2 solid indices to skip (-1 = none)
   * @param {boolean} any true: return the first solid that crosses the OPEN segment (0, RAY_TMAX); hit details are not filled
   * @returns {number} solid index, or -1
   */
  castRay(mask, ex0, ex1, ex2, any) {
    const ray = this.ray;
    const ox = ray[RAY_OX];
    const oy = ray[RAY_OY];
    const oz = ray[RAY_OZ];
    const dx = ray[RAY_DX];
    const dy = ray[RAY_DY];
    const dz = ray[RAY_DZ];
    const tMin = ray[RAY_TMIN];
    const tMax = ray[RAY_TMAX];
    // Reject NaN / infinite input up front: it could never hit anything and
    // would only derail the cell walk below.
    const finite = ox + oy + oz + dx + dy + dz;
    if (finite - finite !== 0) return -1;
    const zx = dx < PARALLEL && dx > -PARALLEL;
    const zy = dy < PARALLEL && dy > -PARALLEL;
    const zz = dz < PARALLEL && dz > -PARALLEL;
    const idx = zx ? 0 : 1 / dx;
    const idy = zy ? 0 : 1 / dy;
    const idz = zz ? 0 : 1 / dz;

    // Clip the ray to the grid volume.
    let t0 = tMin > 0 ? tMin : 0;
    let t1 = tMax;
    if (zx) {
      if (ox < this.x0 || ox > this.x1) return -1;
    } else {
      let a = (this.x0 - ox) * idx;
      let b = (this.x1 - ox) * idx;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
    }
    if (zy) {
      if (oy < this.y0 || oy > this.y1) return -1;
    } else {
      let a = (this.y0 - oy) * idy;
      let b = (this.y1 - oy) * idy;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
    }
    if (zz) {
      if (oz < this.z0 || oz > this.z1) return -1;
    } else {
      let a = (this.z0 - oz) * idz;
      let b = (this.z1 - oz) * idz;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
    }
    if (!(t0 <= t1)) return -1;

    const inv = this.inv;
    const cell = this.cell;
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    let ix = clampCell((ox + dx * t0 - this.x0) * inv, nx);
    let iy = clampCell((oy + dy * t0 - this.y0) * inv, ny);
    let iz = clampCell((oz + dz * t0 - this.z0) * inv, nz);
    // tm* = distance at which the ray leaves the current cell along that axis.
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let tmx = Infinity;
    let tmy = Infinity;
    let tmz = Infinity;
    let tdx = Infinity;
    let tdy = Infinity;
    let tdz = Infinity;
    if (!zx) {
      sx = dx > 0 ? 1 : -1;
      tmx = (this.x0 + (dx > 0 ? ix + 1 : ix) * cell - ox) * idx;
      tdx = cell * (idx < 0 ? -idx : idx);
    }
    if (!zy) {
      sy = dy > 0 ? 1 : -1;
      tmy = (this.y0 + (dy > 0 ? iy + 1 : iy) * cell - oy) * idy;
      tdy = cell * (idy < 0 ? -idy : idy);
    }
    if (!zz) {
      sz = dz > 0 ? 1 : -1;
      tmz = (this.z0 + (dz > 0 ? iz + 1 : iz) * cell - oz) * idz;
      tdz = cell * (idz < 0 ? -idz : idz);
    }

    const sid = this._nextStamp();
    const box = this.box;
    const flags = this.flags;
    const stamp = this.stamp;
    const start = this.cellStart;
    const items = this.cellItems;
    const layer = nz * nx;
    let best = -1;
    let bestT = Infinity;
    let bestExit = 0;
    let bestAxis = -1;
    let bestExitAxis = 0;

    // Each step moves one cell along one axis, so a walk is at most this long.
    for (let guard = nx + ny + nz + 3; guard > 0; guard--) {
      const c = iy * layer + iz * nx + ix;
      for (let k = start[c], e = start[c + 1]; k < e; k++) {
        const i = items[k];
        if (stamp[i] === sid) continue;
        stamp[i] = sid;
        if ((flags[i] & mask) !== 0 || i === ex0 || i === ex1 || i === ex2) continue;
        const o = i * 6;
        // Slab test: [a0, a1] is the part of the ray inside the box.
        let a0 = -Infinity;
        let a1 = Infinity;
        let axIn = -1;
        let axOut = -1;
        if (zx) {
          if (ox < box[o] || ox > box[o + 3]) continue;
        } else {
          let a = (box[o] - ox) * idx;
          let b = (box[o + 3] - ox) * idx;
          if (a > b) {
            const s = a;
            a = b;
            b = s;
          }
          a0 = a;
          a1 = b;
          axIn = 0;
          axOut = 0;
        }
        if (zy) {
          if (oy < box[o + 1] || oy > box[o + 4]) continue;
        } else {
          let a = (box[o + 1] - oy) * idy;
          let b = (box[o + 4] - oy) * idy;
          if (a > b) {
            const s = a;
            a = b;
            b = s;
          }
          if (a > a0) {
            a0 = a;
            axIn = 1;
          }
          if (b < a1) {
            a1 = b;
            axOut = 1;
          }
        }
        if (zz) {
          if (oz < box[o + 2] || oz > box[o + 5]) continue;
        } else {
          let a = (box[o + 2] - oz) * idz;
          let b = (box[o + 5] - oz) * idz;
          if (a > b) {
            const s = a;
            a = b;
            b = s;
          }
          if (a > a0) {
            a0 = a;
            axIn = 2;
          }
          if (b < a1) {
            a1 = b;
            axOut = 2;
          }
        }
        // Miss, behind the origin (leaving through a face it starts on does not count), or too far.
        if (a0 > a1 || a1 <= 0 || a0 > tMax) continue;
        if (any) {
          if (a0 < tMax) return i;
          continue;
        }
        const t = a0 > 0 ? a0 : 0;
        if (t < bestT || (t === bestT && i < best)) {
          best = i;
          bestT = t;
          bestExit = a1;
          bestAxis = a0 >= 0 ? axIn : -1;
          bestExitAxis = axOut;
        }
      }
      const tExit = tmx < tmy ? (tmx < tmz ? tmx : tmz) : tmy < tmz ? tmy : tmz;
      // Everything entered before this cell's far side has been tested (see PAD).
      if (bestT <= tExit || tExit >= t1) break;
      if (tmx <= tmy && tmx <= tmz) {
        ix += sx;
        if (ix < 0 || ix >= nx) break;
        tmx += tdx;
      } else if (tmy <= tmz) {
        iy += sy;
        if (iy < 0 || iy >= ny) break;
        tmy += tdy;
      } else {
        iz += sz;
        if (iz < 0 || iz >= nz) break;
        tmz += tdz;
      }
    }
    ray[RAY_HIT] = bestT;
    ray[RAY_EXIT] = bestExit;
    this.hitAxis = bestAxis;
    this.hitExitAxis = bestExitAxis;
    return best;
  }
}

/** floor(v) clamped to 0 .. n - 1 (NaN stays NaN: the caller's loops then do nothing). */
function clampCell(v, n) {
  const i = Math.floor(v);
  return i < 0 ? 0 : i >= n ? n - 1 : i;
}
