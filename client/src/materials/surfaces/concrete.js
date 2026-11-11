// Cast-in-place concrete: board-marked formwork panels with tie holes, tonal
// mottling, bug holes, water staining under the seams and hairline cracks.
// Neutral (tint-ready): the palette decides between light, dark, warm and cool mixes.

export const meta = {
  tile: 4, // 1024 px over 4 m = 256 px/m
  res: 1,
  depth: 0.003,
  normalStrength: 2.2,
  ao: 0.8,
  aoRadius: 0.015,
};

/** Formwork panels across the tile: 2 m wide, 1.33 m tall. */
const COLS = 2;
const ROWS = 3;

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024; // marks are sized in texels of the 1024 layout
  const rng = tk.rng(1);

  // Cloudy tone and relief, and per-texel sand.
  const base = tk.field();
  yield* tk.fbm(base, { freq: 3, octaves: 6, gain: 0.56, seed: 1 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 2 });
  // Faint streaks along u: the grain of the form boards on a wall, a broom finish on a slab.
  const brush = tk.field();
  yield* tk.fbm(brush, { freq: 2, freqY: 96, octaves: 2, gain: 0.6, seed: 5 });

  // Panel seams and per-panel tone: each pour cures to a slightly different grey.
  const seamX = new Float32Array(S);
  const seamY = new Float32Array(S);
  const colOf = new Uint8Array(S);
  const rowOf = new Uint8Array(S);
  for (let i = 0; i < S; i++) {
    const gx = ((i + 0.5) * COLS) / S;
    const gy = ((i + 0.5) * ROWS) / S;
    colOf[i] = Math.floor(gx);
    rowOf[i] = Math.floor(gy);
    const dx = Math.min(gx % 1, 1 - (gx % 1)) * (S / COLS);
    const dy = Math.min(gy % 1, 1 - (gy % 1)) * (S / ROWS);
    seamX[i] = 1 - tk.smoothstep(0.4 * k, 1.7 * k, dx);
    seamY[i] = 1 - tk.smoothstep(0.4 * k, 1.7 * k, dy);
  }
  const panelTone = new Float32Array(COLS * ROWS);
  for (let i = 0; i < panelTone.length; i++) panelTone[i] = (rng() - 0.5) * 0.07;

  // Pits: bug holes (trapped air), form-tie cones, then hairline cracks.
  const pit = tk.field();
  const pores = Math.round(6500 * k * k);
  for (let i = 0; i < pores; i++) {
    const x = rng() * S;
    const y = rng() * S;
    // Bug holes gather where the mix was vibrated less.
    if (tk.sample(base, x, y) < -0.04 && rng() < 0.7) continue;
    const size = rng();
    if (size > 0.965) tk.ellipse(pit, x, y, (1.6 + rng() * 1.7) * k, (1 + rng()) * k, rng() * Math.PI, 0.7 + rng() * 0.3, tk.BLEND.MAX, 0.6);
    else tk.disc(pit, x, y, (0.35 + size * size * 0.9) * k, 0.3 + rng() * 0.5, tk.BLEND.MAX, 1.1 * k);
  }
  yield;
  const tie = tk.field();
  const drip = tk.field();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      for (let j = 0; j < 4; j++) {
        const x = ((c + (j & 1 ? 0.75 : 0.25)) * S) / COLS + (rng() - 0.5) * 3 * k;
        const y = ((r + (j & 2 ? 0.78 : 0.22)) * S) / ROWS + (rng() - 0.5) * 3 * k;
        tk.disc(tie, x, y, 3.3 * k, 1, tk.BLEND.MAX, 1.6 * k);
        // Rust-tinted water weeps from some ties.
        if (rng() < 0.55) tk.disc(drip, x, y - 3 * k, 2.2 * k, 0.35 + rng() * 0.4, tk.BLEND.MAX, 2 * k);
      }
    }
  }
  const crackRng = tk.rng(3);
  for (let i = 0; i < 4; i++) {
    tk.crack(pit, crackRng, {
      x: crackRng() * S,
      y: crackRng() * S,
      angle: crackRng() * Math.PI * 2,
      length: (160 + crackRng() * 380) * k,
      width: 1.0 * k,
      step: 9 * k,
      wander: 0.3,
      kink: 0.1,
      fork: 0.05,
      value: 0.6,
    });
  }
  yield;

  // Water runs down from the horizontal seams and leaves mineral streaks.
  for (let r = 0; r < ROWS; r++) {
    const y = (r * S) / ROWS - 1.5 * k;
    for (let x = 0; x < S; ) {
      const run = (6 + rng() * 70) * k;
      if (rng() < 0.42) tk.line(drip, x, y, x + run, y, 2 * k, 0.25 + rng() * 0.55, tk.BLEND.MAX);
      x += run + rng() * 60 * k;
    }
  }
  const stain = tk.field();
  yield* tk.streak(stain, drip, { length: 150 * k, variation: 0.85, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S / 3);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const sy = seamY[y];
      const prow = rowOf[y] * COLS;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const b = base[p];
        // A second, unrelated cloud layer for free: the same field read half a tile away.
        const far = base[(p + SHIFT) & wrap];
        const blotch = far > 0.04 ? (far - 0.04) * 3 : 0;
        const bleach = far < -0.12 ? (-0.12 - far) * 2.2 : 0;
        const grain = (sand[p] + sand[(p + 1) & wrap] + sand[(p + S) & wrap]) * 0.3333 - 0.5;
        const speck = sand[p] - 0.5;
        const streak = brush[p];
        const seam = seamX[x] > sy ? seamX[x] : sy;
        const hole = pit[p] > tie[p] ? pit[p] : tie[p];
        const wet = stain[p];
        // Trowelled, paste-rich patches are smoother and a touch lighter.
        const paste = b < -0.06 ? (-0.06 - b) * 2.8 : 0;

        let tone = 0.872 + b * 0.16 + panelTone[prow + colOf[x]] + grain * 0.07 + speck * 0.035 * (1 + blotch * 2) + streak * 0.035;
        tone += paste * 0.03 + bleach * 0.04 - blotch * 0.06 - wet * 0.13 - hole * 0.34 - seam * 0.13;
        const v = tone * 255;
        const o = p * 4;
        // Stains run slightly warm (iron in the water), the body stays neutral.
        const warm = blotch * 0.025 + wet * 0.055;
        albedo[o] = v;
        albedo[o + 1] = v * (1 - warm * 0.4);
        albedo[o + 2] = v * (1 - warm);
        albedo[o + 3] = 255;

        height[p] = 0.6 + b * 0.16 + grain * 0.2 + speck * 0.1 + streak * 0.1 - hole * 0.5 - seam * 0.2 + tie[p] * 0.06;
        const r = 0.85 + b * 0.16 + speck * 0.08 - paste * 0.3 - wet * 0.12 + hole * 0.1 + blotch * 0.08 + streak * 0.05;
        roughness[p] = r < 0.42 ? 0.42 : r > 1 ? 1 : r;
      }
    }
  }, 30);

  return { albedo, height, roughness };
}
