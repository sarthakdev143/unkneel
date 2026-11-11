// Steel that has been rusting for decades: a gritty red-brown crust whose
// laminated scale lifts and sheds in ragged sheets. Three levels show: pale,
// dry upper scale; the ordinary crust; and the dark core where a sheet has
// fallen out, eaten by pits. Thin blisters sit on top of everything, orange
// bloom powders the damp zones, and a few islands of the old buff enamel hang
// on, undercut and stained by the rust creeping below them.
//
// Tint mask: all rust takes the tint (the palette holds the rust colours; the
// texture only moves it warmer, paler or darker); the paint keeps its own colour.

export const meta = {
  tile: 2, // 512 px over 2 m on high
  res: 0.5,
  depth: 0.007,
  normalStrength: 2,
  ao: 1.4,
  aoRadius: 0.012,
  gain: 0.86, // an old crust is darker than the colour of its rust: black oxide and dirt are worked into it
  impact: 0x6b4630,
};

const PAINT = [122, 113, 94];
const CORE = [80, 46, 30];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // tuned on the 512 layout
  const rng = tk.rng(1);

  const big = tk.field();
  yield* tk.fbm(big, { freq: 3, octaves: 4, gain: 0.5, seed: 1 });
  // The scale contours: gritty, so every sheet has a ragged, broken outline.
  const mid = tk.field();
  yield* tk.fbm(mid, { freq: 12, octaves: 5, gain: 0.62, seed: 2 });
  const fine = tk.field();
  yield* tk.fbm(fine, { freq: 40, octaves: 2, gain: 0.7, seed: 7 });
  const paintN = tk.field();
  yield* tk.fbm(paintN, { freq: 9, octaves: 4, gain: 0.6, seed: 3 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 4 });

  // Pits: random size, clustered where the crust is weakest. A few grow into craters.
  const pitMap = tk.field();
  for (let i = 0; i < 1500; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const weak = 0.3 - mid[(Math.floor(y) * S + Math.floor(x) + 37 * S + 211) & wrap] * 2.2;
    const size = rng();
    if (rng() > weak) continue;
    const r = (0.7 + size * size * 2.3) * k;
    tk.disc(pitMap, x, y, r, 0.45 + rng() * 0.55, tk.BLEND.MAX, r * 0.8);
  }
  for (let i = 0; i < 26; i++) {
    let x = rng() * S;
    let y = rng() * S;
    for (let j = 0; j < 3; j++) {
      const r = (2.2 + rng() * 3.4) * k;
      tk.disc(pitMap, x, y, r, 0.6 + rng() * 0.4, tk.BLEND.MAX, Math.min(r * 0.6, 2 * k));
      x += (rng() - 0.5) * 7 * k;
      y += (rng() - 0.5) * 7 * k;
    }
  }
  // Scale also splits: a few jagged cracks run across the sheets.
  const crackMap = tk.field();
  for (let i = 0; i < 7; i++) {
    tk.crack(crackMap, rng, { x: rng() * S, y: rng() * S, angle: rng() * 6.28, length: (40 + rng() * 90) * k, width: 1.3 * k, step: 7 * k, wander: 0.3, kink: 0.12, fork: 0.04, value: 0.55 });
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = Math.round(S * 0.23) * S + Math.round(S * 0.71);
  // Contour sharpness: a level change happens over about a texel and a half at any size.
  const sharp = 9 / k;
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const n = mid[p];
      const n2 = mid[(p + SHIFT2) & wrap];
      const bg = big[p];
      const hue = big[(p + SHIFT) & wrap];
      const f = fine[p];
      const s = sand[p] - 0.5;

      // Three levels: `up` = intact upper scale, `deep` = shed down to the core.
      const plate = n + bg * 0.35;
      let up = (plate - 0.13) * sharp;
      up = up < 0 ? 0 : up > 1 ? 1 : up;
      let deep = (-0.25 - plate) * sharp;
      deep = deep < 0 ? 0 : deep > 1 ? 1 : deep;
      // Thin blisters lie over any level except the core.
      let blister = (n2 - 0.2 + f * 0.25) * sharp;
      blister = blister < 0 ? 0 : blister > 1 ? 1 : blister;
      blister *= 1 - deep;
      // The rim of every sheet: lit from above in the relief, shadowed below it in the colour.
      const lip = up * (1 - up) * 4 + blister * (1 - blister) * 2.5;

      let pit = pitMap[p] * (0.55 + deep * 0.45 - up * 0.2);
      pit = pit < 0 ? 0 : pit;
      const crack = crackMap[p] * (1 - deep);

      // Paint survives only where the scale never moved; its edge is as ragged as the scale's.
      let paint = (paintN[p] * 1.2 + n * 0.5 - bg * 0.3 - 0.43) * sharp;
      paint = paint < 0 ? 0 : paint > 1 ? 1 : paint;
      const edgeOfPaint = paint * (1 - paint) * 4;
      paint *= (1 - deep) * (1 - pit) * (1 - crack);

      // Rust: neutral and tinted. Warm zones bloom orange, cold zones are dark and dull.
      const warm = hue > 0.05 ? hue - 0.05 : 0;
      const cold = hue < 0 ? -hue : 0;
      const dry = up * (0.55 + n * 0.5) + blister * 0.35;
      // Powdery bloom: bright specks, only in the warm zones.
      let bloom = (f + s * 0.9 - 0.32) * 3 * warm * 2.2;
      bloom = bloom < 0 ? 0 : bloom > 0.6 ? 0.6 : bloom;
      const tone = (0.87 + n * 0.1 + f * 0.13 + s * 0.11 + dry * 0.1 + bloom * 0.2 - lip * 0.1 - crack * 0.4 - pit * 0.42)
        * (1 - cold * 0.34) * 255;
      let r = tone * (1 + warm * 0.04 + bloom * 0.04);
      let g = tone * (1 + warm * 0.02 + bloom * 0.04 + dry * 0.03);
      let b = tone * (1 - warm * 0.14 - bloom * 0.2 - dry * 0.12 + cold * 0.12);
      // The core is black-brown magnetite whatever colour the rust above it has: untinted.
      const core = deep * 0.72;
      const tinted = (r + g + b) * (1 - paint) * (1 - core);
      const coreTone = 1 + n * 0.3 + f * 0.35 + s * 0.3 - pit * 0.45;
      r += (CORE[0] * coreTone - r) * core;
      g += (CORE[1] * coreTone - g) * core;
      b += (CORE[2] * coreTone - b) * core;
      // Old enamel: chalky, and browned where the rust bleeds through.
      let bleed = 0.45 + n2 * 1.8 + edgeOfPaint * 0.5;
      bleed = bleed < 0 ? 0 : bleed > 1 ? 1 : bleed;
      const coat = 0.93 + paintN[(p + SHIFT) & wrap] * 0.24 + f * 0.12 + s * 0.09 - edgeOfPaint * 0.14;
      r += (PAINT[0] * coat * (1 - bleed * 0.04) - r) * paint;
      g += (PAINT[1] * coat * (1 - bleed * 0.22) - g) * paint;
      b += (PAINT[2] * coat * (1 - bleed * 0.38) - b) * paint;
      const o = p * 4;
      albedo[o] = r;
      albedo[o + 1] = g;
      albedo[o + 2] = b;
      albedo[o + 3] = (tinted / (r + g + b)) * 255;

      height[p] = 0.42 + up * 0.24 - deep * 0.26 + blister * 0.09 + bg * 0.14 + n * 0.06 + f * 0.05 + s * 0.045
        - crack * 0.22 - pit * 0.26 + paint * 0.04;
      const rough = 0.94 + n * 0.07 + s * 0.07 - deep * 0.1 + dry * 0.04 - cold * 0.12;
      const r2 = rough + (0.56 + s * 0.12 + bleed * 0.2 - rough) * paint;
      roughness[p] = r2 > 1 ? 1 : r2;
    }
  }, 34);

  return { albedo, height, roughness };
}
