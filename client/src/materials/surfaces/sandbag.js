// Hessian sacking of a filled sandbag: an open plain weave of coarse jute yarn
// (every thread has its own colour and thickens and thins along its length),
// one side seam closed with whip stitches of natural twine that gather the
// cloth into puckers, stress wrinkles from the weight of the fill, and earth:
// ground into the cloth in blotches, packed into the holes of the weave and
// along the seam. The cloth takes the tint; the twine keeps its own straw colour.

export const meta = {
  tile: 0.8, // 512 px over 0.8 m = 640 px/m on high: a yarn every 6 mm is 4 texels wide
  res: 0.5,
  depth: 0.006,
  normalStrength: 1.5,
  ao: 0.85,
  aoRadius: 0.005,
};

/** Yarns across the tile, each way. Even, so over / under alternates across the wrap. */
const THREADS = 128;
/** Whip stitches along the seam (one every 17 mm). */
const STITCHES = 46;
/** Seam twine, sRGB. Absolute: it is not tinted. */
const TWINE = [160, 142, 108];

/**
 * One row per yarn, one entry per texel along it: the yarn's own shade plus
 * slubs (stretches where the jute is thicker and paler, or thin and dark). About -1..1.
 */
function yarnTable(rng, threads, S, cells) {
  const tab = new Float32Array(threads * S);
  const v = new Float32Array(cells);
  for (let t = 0; t < threads; t++) {
    const base = (rng() - 0.5) * 1.1 + (rng() < 0.08 ? -0.55 : 0);
    for (let c = 0; c < cells; c++) v[c] = rng() - 0.5;
    const phase = rng() * cells;
    for (let a = 0; a < S; a++) {
      const g = (a / S) * cells + phase;
      const c0 = Math.floor(g);
      const f = g - c0;
      const i0 = c0 % cells;
      const n = v[i0] + (v[(i0 + 1) % cells] - v[i0]) * f * f * (3 - 2 * f);
      tab[t * S + a] = base + n * 0.9;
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

  // Yarn paths wander: nothing in hand-loomed jute is straight.
  const wander = tk.field();
  yield* tk.fbm(wander, { freq: 5, octaves: 3, gain: 0.5, seed: 1 });
  // Wrinkles of the loaded sack, and where the earth has been ground in.
  const fold = tk.field();
  yield* tk.fbm(fold, { freq: 3, octaves: 4, gain: 0.5, seed: 2 });
  const soil = tk.field();
  yield* tk.fbm(soil, { freq: 6, octaves: 5, gain: 0.6, seed: 3 });
  const fuzz = tk.field();
  yield* tk.white(fuzz, { seed: 4 });

  const rng = tk.rng(5);
  const warpYarn = yarnTable(rng, THREADS, S, 18);
  const weftYarn = yarnTable(rng, THREADS, S, 18);
  yield;

  // The seam runs along u. `seamY` is its centre line; stitches cross it on a slant.
  const seamY = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    const a = ((x + 0.5) / S) * Math.PI * 2;
    seamY[x] = S * 0.31 + (Math.sin(a + 1.1) * 5 + Math.sin(a * 3 + 0.3) * 2.2) * k;
  }
  const stitch = tk.field();
  const spacing = S / STITCHES;
  for (let i = 0; i < STITCHES; i++) {
    const x = (i + 0.5 + (rng() - 0.5) * 0.25) * spacing;
    const y = seamY[Math.floor(x) & (S - 1)];
    const lean = (2.6 + rng() * 1.2) * k;
    const reach = (6.2 + rng() * 1.6) * k;
    tk.line(stitch, x - lean, y - reach, x + lean, y + reach, 2.3 * k, 0.8 + rng() * 0.2, tk.BLEND.MAX);
  }
  // Stray fibres: jute sheds short pale hairs that lie across the weave.
  const hair = tk.field();
  for (let i = 0; i < 420; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * Math.PI * 2;
    const len = (3 + rng() * 8) * k;
    tk.line(hair, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.9 * k, 0.35 + rng() * 0.5, tk.BLEND.MAX);
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = (S >> 2) * S + Math.round(S * 0.71);
  // Yarns wander by a third of their spacing. Not when a yarn is only two texels wide (medium
  // and low quality): a drifting grid at that size beats against the texels in diagonal bands.
  const roam = pitch >= 4 ? 0.5 * pitch : 0;
  const invPitch = 1 / pitch;
  // Along a yarn the fibres show as short streaks: the grain noise is read in runs of one yarn width.
  const run = ~(Math.max(1, Math.round(pitch)) - 1);
  const stitchWave = (Math.PI * 2) / spacing;
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const rowRun = (y & run) * S;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const g = fuzz[p] - 0.5;
        const w = fold[p];
        const far = soil[(p + SHIFT) & wrap];

        // ---- weave -------------------------------------------------------
        const tx = (x + wander[p] * roam) * invPitch;
        const ty = (y + wander[(p + SHIFT2) & wrap] * roam) * invPitch;
        const i = Math.floor(tx);
        const j = Math.floor(ty);
        const fx = tx - i - 0.5;
        const fy = ty - j - 0.5;
        const wi = i & tmask;
        const wj = j & tmask;
        const warpTone = warpYarn[wi * S + y];
        const weftTone = weftYarn[wj * S + x];
        // A thick stretch of yarn is wider; a thin one leaves a bigger hole beside it.
        const ww = 0.41 + warpTone * 0.045;
        const wf = 0.43 + weftTone * 0.045;
        const across = 1 - (fx * fx) / (ww * ww);
        const down = 1 - (fy * fy) / (wf * wf);
        const over = ((i + j) & 1) === 0;
        // Each yarn arches over one crossing and dives under the next.
        const zWarp = across * 0.5 + (over ? 0.5 : -0.3) * (1 - 4 * fy * fy);
        const zWeft = down * 0.5 + (over ? -0.3 : 0.5) * (1 - 4 * fx * fx);
        const warpTop = across > 0 && (zWarp >= zWeft || down <= 0);
        // How much of the texel is open weave: outside both yarns (their edges are soft).
        let gapW = 0.35 - across * 1.6;
        gapW = gapW < 0 ? 0 : gapW > 1 ? 1 : gapW;
        let gapF = 0.35 - down * 1.6;
        gapF = gapF < 0 ? 0 : gapF > 1 ? 1 : gapF;
        const hole = gapW * gapF;
        let z = (warpTop ? zWarp : zWeft) + 0.4;
        z = z < 0 ? 0 : z * 0.7143 * (1 - hole); // 0 in a hole .. 1 on the crown of a crossing
        const yarn = warpTop ? warpTone : weftTone;
        const fibre = (warpTop ? fuzz[rowRun + x] : fuzz[y * S + (x & run)]) - 0.5;

        // ---- seam --------------------------------------------------------
        let d = y - seamY[x];
        d = d > half ? d - S : d < -half ? d + S : d;
        const ad = d < 0 ? -d : d;
        // The two edges are rolled together into a ridge 15 mm wide ...
        let t = (7.5 * k - ad) / (3.5 * k);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ridge = t * t * (3 - 2 * t);
        // ... and the cloth beside it is gathered: tight at each stitch, bulging between them.
        t = 1 - (ad - 6 * k) / (30 * k);
        t = t < 0 || ad < 5 * k ? 0 : t > 1 ? 1 : t;
        const gather = t * t;
        const pucker = -tk.wave(x * stitchWave + 1.5708) * gather;
        const twine = stitch[p];

        // ---- earth -------------------------------------------------------
        const s0 = soil[p];
        let stain = (s0 + 0.08) * 1.8 + gather * 0.25 * (0.6 + far);
        stain = stain < 0 ? 0 : stain > 1 ? 1 : stain;
        // Dry dust packs the holes and the low places of the weave where it is dirty at all.
        let packed = (0.35 + s0 * 2.2 + far) * (1 - z);
        packed = packed < 0 ? 0 : packed > 1 ? 1 : packed;

        // ---- colour ------------------------------------------------------
        let tone = 0.8 + yarn * 0.085 + fibre * 0.1 + g * 0.05 + z * 0.14 - (warpTop ? 0 : 0.025);
        // A hole is shadow, unless earth has packed it: that is paler.
        tone += (0.48 + packed * 0.24 - tone) * hole + packed * 0.03;
        const stray = hair[p];
        tone += stray * 0.1;
        // Wrinkle crests rub pale, their valleys keep the dirt.
        tone += w * 0.05;
        const dirt = stain * (0.75 + 0.25 * (1 - z));
        let r = tone * (1 - dirt * 0.12) * 255;
        let gr = tone * (1 - dirt * 0.16) * (1 - (yarn < -0.4 ? 0.03 : 0)) * 255;
        let b = tone * (1 - dirt * 0.24) * (1 - (yarn < -0.4 ? 0.08 : 0)) * 255;
        let alpha = 1;
        if (twine > 0) {
          // Opaque twine over the tinted cloth; it has a twist and picks up some dirt of its own.
          const cover = twine > 0.5 ? 1 : twine * 2;
          const tv = 0.8 + twine * 0.2 + g * 0.16 + tk.wave((x + y) * 2.2) * 0.05 - stain * 0.14;
          const wgt = cover * 0.9;
          const before = r + gr + b;
          r += (TWINE[0] * tv - r) * wgt;
          gr += (TWINE[1] * tv - gr) * wgt;
          b += (TWINE[2] * tv - b) * wgt;
          alpha = ((1 - wgt) * before) / (r + gr + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = gr;
        albedo[o + 2] = b;
        albedo[o + 3] = alpha * 255;

        // ---- relief ------------------------------------------------------
        // Sharp little creases run along the zero lines of the wrinkle noise.
        let crease = 1 - (w < 0 ? -w : w) * 9;
        crease = crease < 0 ? 0 : crease * crease;
        let h = 0.3 + z * 0.3 + fibre * 0.03 + stray * 0.05 + w * 0.18 - crease * 0.05 + ridge * 0.18 + pucker * 0.06 - gather * 0.035;
        if (twine > 0) {
          const lifted = 0.3 + 0.28 + w * 0.18 + ridge * 0.18 + twine * 0.13;
          h = lifted > h ? lifted : h;
        }
        height[p] = h;

        let rough = 0.93 + g * 0.08 - z * 0.08 + stain * 0.05 + packed * 0.04;
        if (twine > 0.3) rough -= 0.1;
        roughness[p] = rough > 1 ? 1 : rough < 0.6 ? 0.6 : rough;
      }
    }
  }, 90);

  return { albedo, height, roughness };
}
