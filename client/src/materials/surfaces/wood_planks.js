// Sawn softwood boards, 150 mm wide, running along u (horizontal on a wall):
// each board has its own grain, tone and weathering; knots bend the growth
// rings; gaps and butt joints are dark and recessed; every board end is nailed.
//
// Tint mask: weathered boards lose part of the tint and go silver-grey; nail
// heads and their rust keep their own colour.

export const meta = {
  tile: 3, // 20 boards of 150 mm: 341 px/m at 1024
  res: 1,
  depth: 0.006,
  normalStrength: 1.3,
  ao: 1.1,
  aoRadius: 0.012,
};

const BOARDS = 20;
/** Boards per row along u (each 1.5 m long, joints staggered at random). */
const LENGTHS = 2;
const GAP = [34, 27, 22];
const NAIL = [78, 76, 74];
const SILVER = [150, 146, 138];

export function* generate(tk) {
  const S = tk.size;
  const k = S / 1024;
  const rng = tk.rng(1);
  const bh = S / BOARDS;
  const bw = S / LENGTHS;

  const shift = new Float32Array(BOARDS);
  for (let r = 0; r < BOARDS; r++) shift[r] = rng();
  const cell = tk.field();
  const v = tk.field();
  const edge = tk.field();
  yield* tk.tiles({ cell, v, edge }, { cols: LENGTHS, rows: BOARDS, shift });

  // Fibres: long thin streaks along the board. Rings are bent by `bend`.
  const fibre = tk.field();
  yield* tk.fbm(fibre, { freq: 3, freqY: 128, octaves: 2, gain: 0.7, seed: 1 });
  const bend = tk.field();
  yield* tk.fbm(bend, { freq: 2, freqY: 7, octaves: 4, gain: 0.5, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });

  // Per-board character. `offset` moves each board to its own part of the shared grain fields.
  const count = LENGTHS * BOARDS;
  const tone = new Float32Array(count);
  const rings = new Float32Array(count);
  const phase = new Float32Array(count);
  const grey = new Float32Array(count);
  const lift = new Float32Array(count);
  const saw = new Float32Array(count);
  const offX = new Int32Array(count);
  const offY = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    tone[i] = 0.99 + (rng() - 0.5) * 0.12 - (rng() < 0.18 ? 0.07 + rng() * 0.07 : 0);
    rings[i] = 4 + rng() * rng() * 13;
    phase[i] = rng() * 6.28;
    grey[i] = rng() < 0.22 ? 0.28 + rng() * 0.26 : 0.06 + rng() * 0.2;
    saw[i] = 0.45 + rng() * 0.3;
    lift[i] = (rng() - 0.5) * 0.12;
    offX[i] = Math.floor(rng() * S);
    offY[i] = Math.floor(rng() * S);
  }

  // Knots (a soft bump field: it also pushes the ring phase, so rings wrap around them),
  // nail heads at every board end, rust weeping below the nails.
  const knot = tk.field();
  const nail = tk.field();
  const weep = tk.field();
  for (let r = 0; r < BOARDS; r++) {
    for (let c = 0; c < LENGTHS; c++) {
      const x0 = (c - shift[r]) * bw;
      const y0 = r * bh;
      if (rng() < 0.55) {
        const kx = x0 + (0.1 + rng() * 0.8) * bw;
        const ky = y0 + (0.25 + rng() * 0.5) * bh;
        const size = (5 + rng() * 7) * k;
        tk.ellipse(knot, kx, ky, size * 2.6, size, (rng() - 0.5) * 0.3, 1, tk.BLEND.MAX, 1);
      }
      for (const end of [0.045, 0.955]) {
        for (const across of [0.24, 0.76]) {
          const nx = x0 + end * bw + (rng() - 0.5) * 4 * k;
          const ny = y0 + across * bh + (rng() - 0.5) * 3 * k;
          tk.disc(nail, nx, ny, 1.7 * k, 1, tk.BLEND.MAX, 1.1 * k);
          if (rng() < 0.6) tk.disc(weep, nx, ny - 1.5 * k, 2.4 * k, 0.4 + rng() * 0.6, tk.BLEND.MAX, 2.4 * k);
        }
      }
    }
  }
  yield;
  const stain = tk.field();
  yield* tk.streak(stain, weep, { length: 46 * k, variation: 0.7, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const gapHalf = 1.5 * k;
  const mask = S - 1;
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const c = cell[p] | 0;
      const q = ((((p / S) | 0) + offY[c]) & mask) * S + (((p & mask) + offX[c]) & mask);
      const f = fibre[q];
      const s = sand[p] - 0.5;
      const kn = knot[p];
      const e = edge[p] + f * 1.2 * k;
      let gap = (gapHalf + 0.9 * k - e) / (1.2 * k);
      gap = gap < 0 ? 0 : gap > 1 ? 1 : gap;

      // Growth rings across the board, bent by the grain and pulled around knots.
      const ring = tk.wave(v[p] * rings[c] * 6.2832 + phase[c] + bend[q] * 10 + kn * 9);
      const late = ring > 0.2 ? (ring - 0.2) * 1.25 : 0;
      // Band-saw marks: faint regular ridges across the grain, a different pitch on every board.
      const kerf = tk.wave((p & mask) * saw[c] + v[p] * 2.2 + phase[c]);
      // Open checks: where the fibre noise peaks the surface has split along the grain.
      const check = f > 0.3 ? (f - 0.3) * 3.5 : 0;
      const split = check > 1 ? 1 : check;
      const core = kn > 0.72 ? (kn - 0.72) * 3.57 : 0;

      const round = e < 6 * k ? 1 - e / (6 * k) : 0;
      let val = tone[c] - late * 0.24 + f * 0.14 + s * 0.05 - split * 0.26 - core * 0.42 - kn * 0.06 + kerf * 0.005 - round * round * 0.14;
      val = val > 1 ? 1 : val;
      // Dark wood is also more saturated: lower blue, then green.
      const dark = late * 0.5 + core + split * 0.5;
      let r = val * 255;
      let g = val * (1 - dark * 0.05) * 255;
      let b = val * (1 - dark * 0.14) * 255;
      // Weathering silvers the surface but not the splits.
      const w = grey[c] * (1 - split) * (0.75 + f * 0.8);
      const silver = w < 0 ? 0 : w > 0.6 ? 0.6 : w;
      // Untinted layers over the tinted wood; alpha keeps only the wood's share of the texel.
      let sum = r + g + b;
      r += (SILVER[0] * val - r) * silver;
      g += (SILVER[1] * val - g) * silver;
      b += (SILVER[2] * val - b) * silver;
      let alpha = ((1 - silver) * sum) / (r + g + b);

      // Rust from the nails soaks into the wood: a translucent stain filters it (multiply).
      const st = stain[p] * 0.75;
      r *= 1 - st * 0.25;
      g *= 1 - st * 0.5;
      b *= 1 - st * 0.68;
      const n = nail[p];
      if (n > 0 || gap > 0) {
        sum = r + g + b;
        r += (NAIL[0] - r) * n;
        g += (NAIL[1] - g) * n;
        b += (NAIL[2] - b) * n;
        r += (GAP[0] - r) * gap;
        g += (GAP[1] - g) * gap;
        b += (GAP[2] - b) * gap;
        alpha *= ((1 - n) * (1 - gap) * sum) / (r + g + b);
      }
      const o = p * 4;
      albedo[o] = r;
      albedo[o + 1] = g;
      albedo[o + 2] = b;
      albedo[o + 3] = alpha * 255;

      // Boards cup: the edges sit lower than the middle. Early wood erodes, late wood stands proud.
      const face = 0.7 + lift[c] + late * 0.1 + f * 0.13 + s * 0.04 + kerf * 0.015 - split * 0.25 - core * 0.12 - round * round * 0.16 - n * 0.1;
      height[p] = face * (1 - gap) + 0.04 * gap;
      const rough = 0.8 + f * 0.12 + s * 0.06 - late * 0.14 + silver * 0.12 + split * 0.1 + kerf * 0.03 - n * 0.3;
      roughness[p] = rough > 1 ? 1 : rough;
    }
  }, 48);

  return { albedo, height, roughness };
}
