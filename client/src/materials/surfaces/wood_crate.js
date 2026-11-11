// Packing-case softwood: rough-sawn 125 mm boards running along u, straight
// off the saw (curved kerf marks, torn fibre, lifted splinters), nailed in
// pairs to the battens behind them every half metre, the faces left plain. Two
// steel straps went round the case once: they are gone, but each left a
// burnished, rust-edged band across the boards. Tight gaps, chipped board
// edges, the odd knot and the occasional butt joint on a batten.
//
// Tint mask: the wood takes the tint; weathered grey fibre, the strap rust and
// the shadow in the gaps keep their own colour. Nail heads are a dark stain on
// the tinted wood instead: an untinted mark two texels wide would be mostly
// filtered edge, and its edge would show the neutral base as a pale halo.

export const meta = {
  tile: 2, // 16 boards of 125 mm: 256 px/m at 512
  res: 0.5,
  depth: 0.005,
  normalStrength: 1.5,
  ao: 1.1,
  aoRadius: 0.01,
};

const BOARDS = 16;
/** Nail columns per tile (the battens): one every 0.5 m. */
const BATTENS = 4;
/** Where the two straps crossed, as a share of the tile along u. */
const STRAPS = [0.19, 0.69];
const GAP = [38, 30, 23];
/** What a rusted nail head lets through of the wood colour under it. */
const NAIL = [0.36, 0.3, 0.27];
const STRAP_RUST = [96, 62, 42];

export function* generate(tk) {
  const S = tk.size;
  const mask = S - 1;
  const k = S / 512; // marks below are sized for the 512 layout
  const rng = tk.rng(1);
  const bh = S / BOARDS;

  // Per-board character. `off` moves each board to its own part of the shared grain fields.
  const tone = new Float32Array(BOARDS);
  const warmth = new Float32Array(BOARDS);
  const rings = new Float32Array(BOARDS);
  const phase = new Float32Array(BOARDS);
  const grey = new Float32Array(BOARDS);
  const lift = new Float32Array(BOARDS);
  const sawPitch = new Float32Array(BOARDS);
  const sawBow = new Float32Array(BOARDS);
  const sawDepth = new Float32Array(BOARDS);
  /** Half the gap this board leaves to its neighbours, in texels: most boards sit tight. */
  const gapHalf = new Float32Array(BOARDS);
  const offX = new Int32Array(BOARDS);
  const offY = new Int32Array(BOARDS);
  /** Texel column of the board's butt joint, or -1 when it runs through. */
  const jointX = new Float32Array(BOARDS);
  for (let i = 0; i < BOARDS; i++) {
    tone[i] = 0.985 + (rng() - 0.5) * 0.13 - (rng() < 0.15 ? 0.05 + rng() * 0.06 : 0);
    warmth[i] = (rng() - 0.5) * 0.07;
    rings[i] = 1.4 + rng() * rng() * 6;
    phase[i] = rng() * 6.28;
    grey[i] = rng() < 0.2 ? 0.1 + rng() * 0.12 : 0.02 + rng() * 0.08;
    lift[i] = (rng() - 0.5) * 0.14;
    sawPitch[i] = (6.2832 / ((4.6 + rng() * 2.6) * k)) * (rng() < 0.5 ? 1 : -1);
    sawBow[i] = (5 + rng() * 9) * k * (rng() < 0.5 ? 1 : -1);
    gapHalf[i] = (0.1 + rng() * rng() * 1.2) * k;
    sawDepth[i] = 0.35 + rng() * 0.9;
    offX[i] = Math.floor(rng() * S);
    offY[i] = Math.floor(rng() * S);
    jointX[i] = rng() < 0.3 ? ((Math.floor(rng() * BATTENS) + 0.125) * S) / BATTENS : -1;
  }
  const rowBoard = new Int32Array(S);
  const rowV = new Float32Array(S);
  const rowEdge = new Float32Array(S);
  for (let y = 0; y < S; y++) {
    const g = (y + 0.5) / bh;
    rowBoard[y] = Math.floor(g) % BOARDS;
    rowV[y] = g - Math.floor(g);
    rowEdge[y] = Math.min(rowV[y], 1 - rowV[y]) * bh;
  }
  // Strap marks per column: the burnished band and the two rust lines along its edges.
  const strapBand = new Float32Array(S);
  const strapLine = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    for (let i = 0; i < STRAPS.length; i++) {
      let d = Math.abs(x + 0.5 - STRAPS[i] * S);
      d = Math.min(d, S - d);
      const halfWidth = 2.6 * k;
      const band = (1 - tk.smoothstep(halfWidth - 0.6 * k, halfWidth + 0.6 * k, d)) * (i ? 0.7 : 1);
      const line = (1 - tk.smoothstep(0.3 * k, 1.3 * k, Math.abs(d - halfWidth))) * (i ? 0.7 : 1);
      if (band > strapBand[x]) strapBand[x] = band;
      if (line > strapLine[x]) strapLine[x] = line;
    }
  }

  // Fibres: long thin streaks along the board. Rings are bent by `bend`.
  const fibre = tk.field();
  yield* tk.fbm(fibre, { freq: 3, freqY: 64, octaves: 2, gain: 0.75, seed: 1 });
  const bend = tk.field();
  yield* tk.fbm(bend, { freq: 2, freqY: 6, octaves: 3, gain: 0.5, seed: 2 });
  const blot = tk.field();
  yield* tk.fbm(blot, { freq: 7, octaves: 3, gain: 0.55, seed: 5 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });

  const knot = tk.field();
  const nail = tk.field();
  const dimple = tk.field();
  const weep = tk.field();
  const notch = tk.field();
  for (let r = 0; r < BOARDS; r++) {
    const y0 = r * bh;
    if (rng() < 0.4) {
      const size = (3 + rng() * 4.5) * k;
      tk.ellipse(knot, rng() * S, y0 + (0.25 + rng() * 0.5) * bh, size * 2.4, size, (rng() - 0.5) * 0.3, 1, tk.BLEND.MAX, 1);
    }
    // Two nails into every batten; a butt joint gets a pair on each side of it.
    for (let b = 0; b < BATTENS; b++) {
      const bx = ((b + 0.125) * S) / BATTENS;
      const atJoint = jointX[r] === bx;
      for (const side of atJoint ? [-5 * k, 5 * k] : [0]) {
        for (const across of [0.26, 0.74]) {
          if (rng() < 0.04) continue; // one was never driven
          const nx = bx + side + (rng() - 0.5) * 3 * k;
          const ny = y0 + across * bh + (rng() - 0.5) * 3.5 * k;
          tk.disc(nail, nx, ny, 1.25 * k, 1, tk.BLEND.MAX, 1.1 * k);
          // The last hammer blow bruised the wood around the head.
          tk.disc(dimple, nx + (rng() - 0.5) * 1.5 * k, ny + (rng() - 0.5) * 1.5 * k, 2.4 * k, 0.5 + rng() * 0.5, tk.BLEND.MAX, 2.4 * k);
          if (rng() < 0.55) tk.disc(weep, nx, ny - 1.2 * k, 1.3 * k, 0.35 + rng() * 0.65, tk.BLEND.MAX, 1.3 * k);
        }
      }
    }
    // Chips knocked out of the board's edges.
    for (let i = 0; i < 3; i++) {
      if (rng() < 0.6) continue;
      const len = (3 + rng() * 10) * k;
      tk.ellipse(notch, rng() * S, y0 + (rng() < 0.5 ? 0 : bh), len, (1.4 + rng() * 2) * k, 0, 0.4 + rng() * 0.6, tk.BLEND.MAX, 1);
    }
  }
  // Splinters: a sliver of fibre lifted along the grain, pale on top, with the dark tear it left beside it.
  const splinter = tk.field();
  const tear = tk.field();
  for (let i = 0; i < 80; i++) {
    const x = rng() * S;
    const r = Math.floor(rng() * BOARDS);
    const y = (r + 0.12 + rng() * 0.76) * bh;
    const len = (9 + rng() * rng() * 60) * k;
    const a = (rng() - 0.5) * 0.09;
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    const strength = 0.45 + rng() * 0.55;
    tk.line(tear, x, y - 0.9 * k, ex, ey - 0.9 * k, (0.9 + rng() * 0.8) * k, strength, tk.BLEND.MAX);
    tk.line(splinter, x + len * 0.12, y + 0.35 * k, ex, ey + 0.35 * k, 0.8 * k, strength, tk.BLEND.MAX);
  }
  yield;
  const stain = tk.field();
  yield* tk.streak(stain, weep, { length: 26 * k, variation: 0.7, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const gapInv = 1 / (1.1 * k);
  const roundInv = 1 / (5 * k);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const c = rowBoard[y];
      const v = rowV[y];
      const ev = rowEdge[y];
      const jx = jointX[c];
      const gh = gapHalf[c] + 0.45 * k;
      const bowY = (v - 0.5) * (v - 0.5) * 4 * sawBow[c];
      const qRow = ((y + offY[c]) & mask) * S;
      const ox = offX[c];
      for (let x = 0, p = y * S; x < S; x++, p++) {
        const q = qRow + ((x + ox) & mask);
        const f = fibre[q];
        const bl = blot[q];
        const s = sand[p] - 0.5;
        const kn = knot[p];
        const n = nail[p];
        const sp = splinter[p];
        const tr = tear[p] * (1 - sp);

        // Distance to the board's own edge: the gap along v, and the butt joint if it has one.
        let e = ev;
        if (jx >= 0) {
          let dj = x + 0.5 - jx;
          dj = dj < 0 ? -dj : dj;
          dj = dj > S * 0.5 ? S - dj : dj;
          e = dj < e ? dj : e;
        }
        e += f * 1.1 * k - notch[p] * 2.3 * k;
        let gap = (gh - e) * gapInv;
        gap = gap < 0 ? 0 : gap > 1 ? 1 : gap;
        let round = 1 - e * roundInv;
        round = round < 0 ? 0 : round * round;

        // Growth rings across the board, bent by the grain and pulled around knots.
        const ring = tk.wave(v * rings[c] * 6.2832 + phase[c] + bend[q] * 15 + kn * 8);
        const late = ring > 0.25 ? (ring - 0.25) * 1.33 : 0;
        // Saw kerf: curved ridges across the grain, a different pitch and bow on every board.
        const kerf = tk.wave((x + bowY) * sawPitch[c] + phase[c] * 3) * sawDepth[c] * (0.75 + bl);
        // Torn fibre: where the saw pulled the grain out the face is furry and open.
        let torn = (f - 0.18) * 3 + bl * 0.8;
        torn = torn < 0 ? 0 : torn > 1 ? 1 : torn;
        const core = kn > 0.7 ? (kn - 0.7) * 3.33 : 0;

        // Strap marks come and go with how proud each board stood.
        let strapOn = 0.75 + lift[c] * 4 + bl * 1.2;
        strapOn = strapOn < 0 ? 0 : strapOn > 1 ? 1 : strapOn;
        const band = strapBand[x] * strapOn * (1 - gap);
        let line = strapLine[x] * (strapOn * 0.9 + f * 0.8);
        line = line < 0 ? 0 : line > 1 ? 1 : line;
        line *= 0.42 * (1 - gap);
        // Handling grime: darker, greyer patches that ignore the board they are on.
        let grime = blot[p] * 1.3 + bend[p] * 0.5;
        grime = grime < 0 ? 0 : grime > 1 ? 1 : grime;

        let val = tone[c] - late * 0.11 + f * 0.17 + s * 0.085 + kerf * 0.02 - torn * 0.07 - core * 0.42 - kn * 0.06
          - round * 0.12 - tr * 0.24 + sp * 0.1 - band * 0.14 - dimple[p] * 0.05 - grime * 0.13;
        val = val > 1.02 ? 1.02 : val;
        // Dark wood is also more saturated: lower blue, then green.
        const dark = late * 0.45 + core + tr * 0.5 + torn * 0.15;
        const w = warmth[c];
        let r = val * (1 + w) * 255;
        let g = val * (1 - dark * 0.05) * 255;
        let b = val * (1 - w * 1.6 - dark * 0.14) * 255;
        // Rust from nails and straps soaks in: a stain filters the wood (multiply, still tinted).
        const st = stain[p] * 0.7 + band * 0.1;
        r *= (1 - st * 0.22) * (1 - n * (1 - NAIL[0]));
        g *= (1 - st * 0.48) * (1 - n * (1 - NAIL[1]));
        b *= (1 - st * 0.66) * (1 - n * (1 - NAIL[2]));
        // Weathered boards lose colour: the grey share of a texel is untinted.
        let silver = (0.1 + grey[c] * (1 - tr) * (0.7 + f * 0.9) + band * 0.2 + grime * 0.16) * (1 - n);
        silver = silver < 0 ? 0 : silver > 0.55 ? 0.55 : silver;
        const tinted = (r + g + b) * (1 - silver) * (1 - gap) * (1 - line);
        const ash = val * 148;
        r += (ash * 1.02 - r) * silver;
        g += (ash - g) * silver;
        b += (ash * 0.94 - b) * silver;
        const lt = 0.85 + f * 0.5 + s * 0.3;
        r += (STRAP_RUST[0] * lt - r) * line;
        g += (STRAP_RUST[1] * lt - g) * line;
        b += (STRAP_RUST[2] * lt - b) * line;
        r += (GAP[0] - r) * gap;
        g += (GAP[1] - g) * gap;
        b += (GAP[2] - b) * gap;
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = (tinted / (r + g + b)) * 255;

        // Boards cup and stand at different heights; early wood is torn out, late wood stands proud.
        const face = 0.7 + lift[c] + late * 0.07 + f * 0.16 + s * 0.085 + kerf * 0.045 - torn * 0.1 - core * 0.12
          - round * 0.2 - tr * 0.3 + sp * 0.22 - band * 0.07 - line * 0.05 - dimple[p] * 0.13 - n * 0.06;
        height[p] = face * (1 - gap) + 0.05 * gap;
        const rough = 0.88 + f * 0.1 + s * 0.08 + torn * 0.08 - late * 0.08 - band * 0.22 - n * 0.2 + silver * 0.06;
        roughness[p] = rough > 1 ? 1 : rough;
      }
    }
  }, 50);

  return { albedo, height, roughness };
}
