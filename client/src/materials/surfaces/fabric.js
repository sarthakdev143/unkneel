// Heavy cotton canvas of tarpaulins, awnings and tent cloth: a tight plain
// weave too fine to count, read through its streaks (every thread has its own
// shade, some carry slubs). The relief is the drape: folds that hang along v,
// a soft sag, one hard crease left from the days the sheet lay folded, and a
// flat-felled seam with two rows of stitching where two widths of cloth were
// joined. Years of sun have bleached it unevenly: the tint mask drops on the
// crests of the folds, along the crease and in broad patches, so every palette
// colour comes out as its own faded version (red goes dusty pink, olive goes
// grey-green). Dust lies pale in the hollows; dried puddles left tide marks.

export const meta = {
  tile: 1, // 512 px over 1 m on high: one width of cloth between seams
  res: 0.5,
  depth: 0.015,
  normalStrength: 1.4,
  ao: 0.6,
  aoRadius: 0.02,
};

/** Threads across the tile, each way (4 mm: canvas drawn large enough to exist at this density). */
const THREADS = 256;
/** What the sun leaves of any dye, sRGB. Absolute: not tinted. */
const BLEACH = [206, 200, 186];
/** Dust, sRGB. Absolute. */
const DUST = [178, 163, 136];
/** Sewing thread of the seam, sRGB. Absolute. */
const STITCH = [172, 164, 142];

/**
 * One row per thread, one entry per texel along it: the thread's own shade and
 * a few slubs (short thick stretches). About -1..1, slubs up to 2.
 */
function threadTable(rng, threads, S) {
  const tab = new Float32Array(threads * S);
  for (let t = 0; t < threads; t++) {
    const base = (rng() - 0.5) * 1.6;
    const row = t * S;
    for (let a = 0; a < S; a++) tab[row + a] = base;
    if (rng() < 0.22) {
      const at = Math.floor(rng() * S);
      const len = Math.max(3, Math.round((0.02 + rng() * 0.07) * S));
      const amp = 0.8 + rng() * 1.2;
      for (let a = 0; a < len; a++) {
        const f = (a + 0.5) / len;
        tab[row + ((at + a) & (S - 1))] += amp * 4 * f * (1 - f);
      }
    }
  }
  return tab;
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const half = S >> 1;
  const k = S / 512; // sizes below are texels of the 512 layout (this surface is half resolution)
  const pitch = S / THREADS;
  const tmask = THREADS - 1;

  // Sag of the sheet, and the sharp-crested folds that hang along v.
  const sag = tk.field();
  yield* tk.fbm(sag, { freq: 2, octaves: 4, gain: 0.5, seed: 1 });
  const pleat = tk.field();
  yield* tk.fbm(pleat, { freq: 3, freqY: 1, octaves: 3, gain: 0.42, mode: 'ridged', seed: 2 });
  // Folds never run straight: bend them with the sag.
  const fold = tk.field();
  yield* tk.warp(fold, pleat, sag, sag, 40 * k);
  // Weathering: where the sun and the dirt got to.
  const weather = tk.field();
  yield* tk.fbm(weather, { freq: 3, octaves: 5, gain: 0.55, seed: 3 });
  const fuzz = tk.field();
  yield* tk.white(fuzz, { seed: 4 });

  const rng = tk.rng(5);
  const warpThread = threadTable(rng, THREADS, S);
  const weftThread = threadTable(rng, THREADS, S);
  yield;

  // Dried puddles: groups of overlapping discs; the tide mark is where the mask crosses one half.
  const pool = tk.field();
  for (let i = 0; i < 4; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const n = 2 + Math.floor(rng() * 4);
    for (let j = 0; j < n; j++) {
      tk.disc(pool, x + (rng() - 0.5) * 70 * k, y + (rng() - 0.5) * 70 * k, (16 + rng() * 26) * k, 1, tk.BLEND.MAX, 9 * k);
    }
  }
  yield;

  // The crease runs along u, the seam along v; both wander by a texel or two.
  const creaseY = new Float32Array(S);
  const seamX = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const a = ((i + 0.5) / S) * Math.PI * 2;
    creaseY[i] = S * 0.37 + (Math.sin(a + 0.7) * 3 + Math.sin(a * 4 + 2.2) * 1.2) * k;
    seamX[i] = S * 0.63 + (Math.sin(a * 2 + 1.9) * 1.6 + Math.sin(a * 5 + 0.4) * 0.7) * k;
  }

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = (S >> 2) * S + Math.round(S * 0.71);
  const invPitch = 1 / pitch;
  const woven = pitch >= 2; // below two texels per thread only the streaks survive
  const stitchLen = Math.max(1, Math.round(2 * k)); // a stitch and the gap after it, in texels
  const puckerWave = (Math.PI * 2) / (stitchLen * 4);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const j = Math.floor(y * invPitch);
      const fy = y * invPitch - j;
      const weftRow = (j & tmask) * S;
      const seamAt = seamX[y];
      const dash = (Math.floor(y / stitchLen) & 1) === 0;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const g = fuzz[p] - 0.5;
        const sg = sag[p];
        const wth = weather[p];
        const far = weather[(p + SHIFT) & wrap];
        // Folds: `fold` is about 0.2 in a hollow and 1 on a crest. Stretches of the sheet
        // hang taut and the folds flatten out there.
        let slack = 0.7 + sag[(p + SHIFT2) & wrap] * 1.9;
        slack = slack < 0.3 ? 0.3 : slack > 1 ? 1 : slack;
        const rise = (fold[p] - 0.6) * slack; // -0.4 .. 0.4
        const crest = rise > 0 ? rise * 2.5 : 0;
        const hollow = rise < 0 ? -rise * 2.5 : 0;

        // ---- weave -------------------------------------------------------
        const i = Math.floor(x * invPitch);
        const fx = x * invPitch - i;
        const warpTone = warpThread[(i & tmask) * S + y];
        const weftTone = weftThread[weftRow + x];
        // On the thread grid: 1 on a crossing, lower on the floats between, 0 in the pinhole.
        const knot = woven ? (fx < 0.5 ? 0.5 : 0) + (fy < 0.5 ? 0.5 : 0) : 0.5;
        const thread = (warpTone + weftTone) * 0.5;

        // ---- crease and seam ---------------------------------------------
        let d = y - creaseY[x];
        d = d > half ? d - S : d < -half ? d + S : d;
        const ad = d < 0 ? -d : d;
        // A mountain fold: a sharp line on a low, wide tent. It comes and goes along its length.
        let live = 0.55 + far * 2.2;
        live = live < 0.15 ? 0.15 : live > 1 ? 1 : live;
        let t = 1 - ad / (11 * k);
        const tent = t > 0 ? t * t * live : 0;
        t = 1 - ad / (1.6 * k);
        const edge = t > 0 ? t * live : 0;
        let sx = x - seamAt;
        sx = sx > half ? sx - S : sx < -half ? sx + S : sx;
        const as = sx < 0 ? -sx : sx;
        // The felled seam is three layers thick over 16 mm; the stitch rows pinch it at each side.
        t = (5.2 * k - as) / (1.4 * k);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const lap = t * t * (3 - 2 * t);
        const onRow = as > 2.9 * k && as < 4.1 * k;
        const sewn = onRow && dash ? 1 : 0;
        t = 1 - (as - 4 * k) / (12 * k);
        const gather = as < 4 * k || t < 0 ? 0 : t * t;
        const pucker = tk.wave(y * puckerWave) * gather;

        // ---- weathering --------------------------------------------------
        // Sun: broad patches, the crests of the folds, the crease. Never the seam's shadow side.
        let sun = 0.055 + sg * 0.07 + far * 0.03 + crest * 0.05 + tent * 0.03 + edge * 0.07;
        sun = sun < 0.02 ? 0.02 : sun > 0.3 ? 0.3 : sun;
        // Dust settles in the hollows between folds and where water carried it.
        const pl = pool[p] * (1 + far * 0.5);
        let ring = 1 - (pl < 0.5 ? 0.5 - pl : pl - 0.5) * 7;
        ring = ring < 0 ? 0 : ring;
        let ring2 = 1 - (pl < 0.82 ? 0.82 - pl : pl - 0.82) * 14;
        ring2 = ring2 < 0 ? 0 : ring2 * 0.5;
        let dust = hollow * 0.2 + wth * 0.16 + (pl > 0.5 ? 0.015 : 0);
        dust = dust < 0 ? 0 : dust > 0.22 ? 0.22 : dust;
        // Grime: damp patches that dried dark.
        let grime = (wth - 0.04) * 1.5;
        grime = grime < 0 ? 0 : grime > 1 ? 1 : grime;
        const mark = ring + ring2 > 1 ? 1 : ring + ring2;

        // ---- colour ------------------------------------------------------
        let tone = 0.87 + thread * 0.04 + (knot - 0.5) * 0.07 + g * 0.045 + rise * 0.05 + sg * 0.03;
        tone -= grime * 0.06 + mark * 0.06 + gather * 0.03 * (1 - lap);
        tone += lap * 0.015 - (onRow ? 0.05 : 0);
        let r = tone * 255;
        let gr = tone * (1 - grime * 0.015 - mark * 0.02) * 255;
        let b = tone * (1 - grime * 0.05 - mark * 0.06) * 255;
        // Bleached dye: an untinted pale layer with the cloth's own texture in it.
        let w = sun;
        let before = r + gr + b;
        const bt = tone * 1.06;
        r += (BLEACH[0] * bt - r) * w;
        gr += (BLEACH[1] * bt - gr) * w;
        b += (BLEACH[2] * bt - b) * w;
        let alpha = ((1 - w) * before) / (r + gr + b);
        // Dust over that.
        w = dust * 0.4 * (0.8 + g);
        w = w < 0 ? 0 : w;
        before = r + gr + b;
        r += (DUST[0] - r) * w;
        gr += (DUST[1] - gr) * w;
        b += (DUST[2] - b) * w;
        alpha *= ((1 - w) * before) / (r + gr + b);
        if (sewn) {
          before = r + gr + b;
          const sv = 0.9 + g * 0.2;
          r += (STITCH[0] * sv - r) * 0.5;
          gr += (STITCH[1] * sv - gr) * 0.5;
          b += (STITCH[2] * sv - b) * 0.5;
          alpha *= (0.5 * before) / (r + gr + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = gr;
        albedo[o + 2] = b;
        albedo[o + 3] = alpha * 255;

        // ---- relief ------------------------------------------------------
        // Small sharp wrinkles run along the zero lines of the weathering noise.
        let crinkle = 1 - (wth < 0 ? -wth : wth) * 11;
        crinkle = crinkle < 0 ? 0 : crinkle * crinkle * slack;
        let h = 0.5 + sg * 0.26 + rise * 1.15 + crinkle * 0.035 + tent * 0.09 + edge * 0.03;
        h += lap * 0.06 + pucker * 0.02 - (onRow ? 0.022 : 0) + sewn * 0.03;
        h += (knot - 0.5) * 0.03 + thread * 0.008 + g * 0.008;
        height[p] = h;

        let rough = 0.88 + g * 0.07 + thread * 0.015 - crest * 0.05 - edge * 0.06 + dust * 0.35 + grime * 0.05 - mark * 0.06 + sg * 0.06;
        roughness[p] = rough > 1 ? 1 : rough < 0.55 ? 0.55 : rough;
      }
    }
  }, 80);

  return { albedo, height, roughness };
}
