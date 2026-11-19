// Box-profile corrugated steel sheet: 200 mm ribs running up the wall, painted,
// chipped along the rib edges, rusting from chips, laps and fasteners with
// streaks that run downward. The ribs live in the normal map and in the AO.
//
// Tint mask: the paint takes the tint; rust and bare steel keep their own
// colour, so a blue wall still rusts brown. `coatMetal` makes a grey (unpainted)
// tint read as galvanised metal instead of grey paint.

export const meta = {
  tile: 3.2, // 16 ribs of 200 mm: 320 px/m at 1024
  res: 1,
  depth: 0.026,
  normalStrength: 1,
  metal: true,
  coatMetal: 0.85,
};

const RIBS = 16;
const RUST_DARK = [76, 44, 28];
const RUST_MID = [126, 70, 36];
/** What a thin rust stain lets through of the paint under it. */
const RUST_WASH = [0.82, 0.5, 0.3];
const STEEL = [142, 146, 150];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024;
  const rng = tk.rng(1);
  const pitch = S / RIBS;

  // Rib profile per column: flat crest, sloped flanks, flat valley.
  const prof = new Float32Array(S);
  const arris = new Float32Array(S);
  const lapX = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    const g = (x + 0.5) / pitch;
    const t = g - Math.floor(g);
    const down = tk.smoothstep(0.32, 0.47, t);
    const up = tk.smoothstep(0.82, 0.97, t);
    prof[x] = 1 - down + up;
    // Paint wears first on the two edges of the crest.
    const d = Math.min(Math.abs(t - 0.32), Math.abs(t - 0.97), Math.abs(t + 0.03));
    arris[x] = 1 - tk.smoothstep(0.0, 0.05, d);
    // Sheets overlap on every fourth rib.
    const rib = Math.floor(g) % 4;
    lapX[x] = rib === 0 ? 1 - tk.smoothstep(0.0, 1.6 * k, Math.abs(t - 0.33) * pitch) : 0;
  }
  // Horizontal laps every 1.6 m.
  const lapY = new Float32Array(S);
  for (let y = 0; y < S; y++) {
    const d = Math.min(Math.abs(y - S * 0.5), y, S - y);
    lapY[y] = 1 - tk.smoothstep(0.5 * k, 2.2 * k, d);
  }

  const fade = tk.field();
  yield* tk.fbm(fade, { freq: 3, octaves: 5, gain: 0.55, seed: 1 });
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 18, octaves: 4, gain: 0.62, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });

  // Where the coating has failed: at laps, rib edges and fasteners, not all over.
  // fleck only breaks the tie; the sheet's own features decide where paint gives up.
  const chip = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.29);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const ly = lapY[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        // Whole regions are in worse shape than others.
        const zone = fade[(p + SHIFT) & wrap];
        const drive = fleck[p] * 0.38 + arris[x] * 0.34 + lapX[x] * 0.36 + ly * 0.3 + zone * 0.16;
        let c = (drive - 0.5) * 11;
        c = c < 0 ? 0 : c > 1 ? 1 : c;
        chip[p] = c;
      }
    }
  }, 8);

  // Fasteners on the crests, long scrapes, and dents from years of handling.
  const bare = tk.field();
  const dent = tk.field();
  for (let row = 0; row < 4; row++) {
    const y = (row + 0.5) * (S / 4) + (rng() - 0.5) * 4 * k;
    for (let rib = row & 1; rib < RIBS; rib += 2) {
      const x = (rib + 0.16) * pitch;
      tk.disc(bare, x, y, 2.3 * k, 0.75, tk.BLEND.MAX, 1.2 * k);
      if (rng() < 0.7) tk.disc(chip, x, y - 2.5 * k, (1.6 + rng() * 1.6) * k, 0.5 + rng() * 0.5, tk.BLEND.MAX, 2 * k);
    }
  }
  for (let i = 0; i < 7; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = (40 + rng() * 190) * k;
    const a = (rng() - 0.5) * 0.4;
    const fresh = rng() < 0.4;
    tk.line(fresh ? bare : chip, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (0.9 + rng() * 1.1) * k, 0.4 + rng() * 0.45, tk.BLEND.MAX);
  }
  for (let i = 0; i < 7; i++) tk.disc(dent, rng() * S, rng() * S, (26 + rng() * 60) * k, 0.4 + rng() * 0.6, tk.BLEND.MAX, 60 * k);
  // Rust seeds where the steel is exposed: every fastener and fresh scrape starts its own scab.
  for (let p = 0; p < N; p++) if (bare[p] > 0.15) chip[p] = Math.max(chip[p], bare[p] * 0.85);
  yield;

  // Rust washes down the sheet, but only some scabs weep: a few columns carry most of it.
  const weep = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    const h = tk.hash(x >> 1, 3, 9);
    weep[x] = h * h * h * 1.5 + 0.04;
  }
  const run = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) for (let x = 0, p = y * S; x < S; x++, p++) run[p] = chip[p] * (weep[x] > 1 ? 1 : weep[x]);
  }, 2);
  yield* tk.streak(run, run, { length: 220 * k, variation: 0.8, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const metalness = tk.field();
  const ao = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const ly = lapY[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const f = fade[p];
        const s = sand[p] - 0.5;
        const c = chip[p];
        const b = bare[p] * (1 - c);
        const valley = 1 - prof[x];
        const lap = lapX[x] > ly ? lapX[x] : ly;
        // Chalking: sun-bleached paint goes pale, flat and loses its colour.
        const chalk = f > 0.12 ? (f - 0.12) * 1.5 : 0;
        let stain = run[p] * 1.5 * (1 - c);
        stain = stain > 1 ? 1 : stain;

        const paint = (0.88 + f * 0.085 + s * 0.02 - valley * 0.05 - lap * 0.2 + chalk * 0.015) * 255;
        let alpha = 1 - chalk * 0.07;
        let r = paint;
        let g = paint;
        let bl = paint;
        // A rust wash is translucent: it filters the paint (multiply, still tinted).
        r *= 1 - stain * (1 - RUST_WASH[0]);
        g *= 1 - stain * (1 - RUST_WASH[1]);
        bl *= 1 - stain * (1 - RUST_WASH[2]);
        // Opaque, untinted layers go over that; alpha keeps only the paint's
        // share of the texel (see "tint" in README-FORMAT.js).
        let sum = r + g + bl;
        if (c > 0) {
          // Rust body: dark in the pits, orange toward the edge of each scab.
          const t = 0.5 + fleck[(p + 77) & wrap] * 1.4 + s * 0.3;
          const u = t < 0 ? 0 : t > 1 ? 1 : t;
          r += (RUST_DARK[0] + (RUST_MID[0] - RUST_DARK[0]) * u - r) * c;
          g += (RUST_DARK[1] + (RUST_MID[1] - RUST_DARK[1]) * u - g) * c;
          bl += (RUST_DARK[2] + (RUST_MID[2] - RUST_DARK[2]) * u - bl) * c;
          alpha *= ((1 - c) * sum) / (r + g + bl);
        }
        if (b > 0) {
          sum = r + g + bl;
          r += (STEEL[0] - r) * b;
          g += (STEEL[1] - g) * b;
          bl += (STEEL[2] - bl) * b;
          alpha *= ((1 - b) * sum) / (r + g + bl);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = bl;
        albedo[o + 3] = alpha * 255;

        height[p] = 0.14 + prof[x] * 0.72 + c * (0.012 + fleck[p] * 0.02) + bare[p] * 0.02 - lap * 0.03 - dent[p] * 0.12 + s * 0.003;
        const rough = 0.5 + f * 0.1 + chalk * 0.22 + s * 0.05 + valley * 0.06 + stain * 0.25 + c * 0.42 - b * 0.2;
        roughness[p] = rough > 1 ? 1 : rough < 0.25 ? 0.25 : rough;
        metalness[p] = b;
        ao[p] = (0.6 + prof[x] * 0.4) * (1 - lap * 0.35);
      }
    }
  }, 50);

  return { albedo, height, roughness, metalness, ao };
}
