// Field operators of the texture toolkit: blur, warp, smear, remap, the
// brick / plank / tile layout and resampling. Fields are square Float32Arrays
// of side S (a power of two), row 0 at the bottom (v = 0); every operator
// wraps at the edges. Band functions process the rows [y0, y1).

/** Horizontal box blur of radius r (running sum, O(1) per texel). */
export function boxBlurH(dst, src, S, r, y0, y1) {
  const mask = S - 1;
  const inv = 1 / (2 * r + 1);
  for (let y = y0; y < y1; y++) {
    const row = y * S;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + (k & mask)];
    for (let x = 0; x < S; x++) {
      dst[row + x] = sum * inv;
      sum += src[row + ((x + r + 1) & mask)] - src[row + ((x - r) & mask)];
    }
  }
}

/** Vertical box blur of radius r; `sums` is a scratch Float32Array(S). */
export function boxBlurV(dst, src, S, r, sums, y0, y1) {
  const mask = S - 1;
  const inv = 1 / (2 * r + 1);
  sums.fill(0);
  for (let k = -r; k <= r; k++) {
    const row = ((y0 + k) & mask) * S;
    for (let x = 0; x < S; x++) sums[x] += src[row + x];
  }
  for (let y = y0; y < y1; y++) {
    const row = y * S;
    const add = ((y + r + 1) & mask) * S;
    const sub = ((y - r) & mask) * S;
    for (let x = 0; x < S; x++) {
      const s = sums[x];
      dst[row + x] = s * inv;
      sums[x] = s + src[add + x] - src[sub + x];
    }
  }
}

/** Bilinear wrapped sample of a field at texel coordinates (texel centres at integers). */
export function sampleField(f, S, x, y) {
  const mask = S - 1;
  const xf = Math.floor(x);
  const yf = Math.floor(y);
  const tx = x - xf;
  const ty = y - yf;
  const x0 = xf & mask;
  const x1 = (xf + 1) & mask;
  const r0 = (yf & mask) * S;
  const r1 = ((yf + 1) & mask) * S;
  const a = f[r0 + x0];
  const b = f[r0 + x1];
  const c = f[r1 + x0];
  const d = f[r1 + x1];
  return a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty;
}

/** dst(x, y) = src(x + wx * amount, y + wy * amount), bilinear; wx / wy are fields (either may be null). */
export function warpBand(dst, src, S, wx, wy, amount, y0, y1) {
  const mask = S - 1;
  for (let y = y0; y < y1; y++) {
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const p = row + x;
      const sx = x + (wx ? wx[p] * amount : 0);
      const sy = y + (wy ? wy[p] * amount : 0);
      const xf = Math.floor(sx);
      const yf = Math.floor(sy);
      const tx = sx - xf;
      const ty = sy - yf;
      const x0 = xf & mask;
      const x1 = (xf + 1) & mask;
      const r0 = (yf & mask) * S;
      const r1 = ((yf + 1) & mask) * S;
      const a = src[r0 + x0];
      const b = src[r0 + x1];
      const c = src[r1 + x0];
      const d = src[r1 + x1];
      dst[p] = a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty;
    }
  }
}

/**
 * Directional smear toward -y ("down" on a wall), rows yFrom down to yTo
 * (exclusive): every texel becomes the maximum of itself and the decayed value
 * of the texel above it. `decay` is a per-column Float32Array(S) of multipliers
 * below 1 (longer streaks nearer 1). The state is the field itself, so the
 * sweep can be cut into bands; start at the top row and run a second, partial
 * sweep to carry streaks across the wrap.
 */
export function streakRows(f, S, decay, yFrom, yTo) {
  for (let y = yFrom; y > yTo; y--) {
    const row = y * S;
    const up = (y + 1 === S ? 0 : y + 1) * S;
    for (let x = 0; x < S; x++) {
      const v = f[up + x] * decay[x];
      if (v > f[row + x]) f[row + x] = v;
    }
  }
}

/** In place: f = clamp((f - inLo) / (inHi - inLo)) mapped to [outLo, outHi]; gamma shapes the ramp. */
export function levelsBand(f, S, inLo, inHi, outLo, outHi, gamma, y0, y1) {
  const k = 1 / (inHi - inLo);
  const span = outHi - outLo;
  for (let p = y0 * S, end = y1 * S; p < end; p++) {
    let t = (f[p] - inLo) * k;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    if (gamma !== 1) t = Math.pow(t, gamma);
    f[p] = outLo + span * t;
  }
}

/** @returns {{min: number, max: number, mean: number}} */
export function fieldStats(f) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let p = 0; p < f.length; p++) {
    const v = f[p];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / f.length };
}

/**
 * Brick / plank / tile layout. For `cols` × `rows` cells with every other row
 * shifted by `stagger` cells, writes (where the output field is given):
 * cell = integer cell index (row * cols + col), u / v = position inside the
 * cell 0..1, edge = distance to the nearest cell border in texels.
 * `shift` (Float32Array(rows), optional) replaces the stagger with a per-row offset in cells.
 */
export function tilesBand(out, S, cols, rows, stagger, shift, y0, y1) {
  const { cell, u, v, edge } = out;
  const cw = S / cols;
  const ch = S / rows;
  // Per-column tables, rebuilt only when a row has a different offset than the one before.
  const col = new Int32Array(S);
  const ut = new Float32Array(S);
  const ex = new Float32Array(S);
  let tableOff = NaN;
  for (let y = y0; y < y1; y++) {
    const gy = ((y + 0.5) * rows) / S;
    const r = Math.floor(gy) % rows;
    const fy = gy - Math.floor(gy);
    const off = shift ? shift[r] : r & 1 ? stagger : 0;
    if (off !== tableOff) {
      tableOff = off;
      for (let x = 0; x < S; x++) {
        const gx = ((x + 0.5) * cols) / S + off;
        const cf = Math.floor(gx);
        const fx = gx - cf;
        col[x] = ((cf % cols) + cols) % cols;
        ut[x] = fx;
        ex[x] = (fx < 0.5 ? fx : 1 - fx) * cw;
      }
    }
    const ey = (fy < 0.5 ? fy : 1 - fy) * ch;
    const row = y * S;
    const base = r * cols;
    if (cell) for (let x = 0; x < S; x++) cell[row + x] = base + col[x];
    if (u) u.set(ut, row);
    if (v) v.fill(fy, row, row + S);
    if (edge) for (let x = 0; x < S; x++) edge[row + x] = ex[x] < ey ? ex[x] : ey;
  }
}

/** 2 × 2 box downsample: dst has side S / 2. */
export function halve(dst, src, S) {
  const H = S >> 1;
  for (let y = 0; y < H; y++) {
    const r0 = y * 2 * S;
    const r1 = r0 + S;
    const row = y * H;
    for (let x = 0; x < H; x++) {
      const x2 = x * 2;
      dst[row + x] = (src[r0 + x2] + src[r0 + x2 + 1] + src[r1 + x2] + src[r1 + x2 + 1]) * 0.25;
    }
  }
}

/** Hermite step. */
export function smoothstep(a, b, x) {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
