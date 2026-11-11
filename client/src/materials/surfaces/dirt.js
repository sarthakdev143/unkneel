// Packed earth of a yard that vehicles cross: hard, gritty soil with pebbles
// trodden into it, two wheel tracks along u (one recent, its tread bars still
// standing; one old and washed out) and pans of dried silt that have cracked
// into curled plates where puddles stood. The palette decides between dry
// brown, dark and pale earth; the pebbles keep part of their own grey.

export const meta = {
  tile: 2, // 512 px over 2 m = 256 px/m on high
  res: 0.5,
  depth: 0.022,
  normalStrength: 1.25,
  ao: 0.9,
  aoRadius: 0.02,
};

/** Pebble colour, sRGB. Absolute, but a pebble keeps half of the soil's tint: it is coated in the same dust. */
const PEBBLE = [116, 104, 89];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const mask = S - 1;
  const half = S >> 1;
  const k = S / 512; // sizes below are texels of the 512 layout (this surface is half resolution)

  // Clods and crumbs, per-texel grit, and the lie of the land (where water stands).
  const soil = tk.field();
  yield* tk.fbm(soil, { freq: 7, octaves: 5, gain: 0.58, seed: 1 });
  // Crumbs: rounded lumps with creases between them (0 in a crease .. about 0.6).
  const crumb = tk.field();
  yield* tk.fbm(crumb, { freq: 44, octaves: 2, gain: 0.55, mode: 'billow', seed: 6 });
  const grit = tk.field();
  yield* tk.white(grit, { seed: 2 });
  const lie = tk.field();
  yield* tk.fbm(lie, { freq: 2, octaves: 3, gain: 0.5, seed: 3 });
  // Mud-crack plates: 12 cm polygons. `plateEdge` is 0 on a crack and grows into the plate.
  const plateEdge = tk.field();
  const plateId = tk.field();
  yield* tk.worley({ edge: plateEdge, id: plateId }, { cells: 17, jitter: 1, seed: 4 });

  // Wheel tracks run along u and wander a little (whole waves per tile, so they wrap).
  const trackA = new Float32Array(S);
  const trackB = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    const a = ((x + 0.5) / S) * Math.PI * 2;
    trackA[x] = S * 0.29 + (Math.sin(a + 0.4) * 9 + Math.sin(a * 3 + 1.3) * 3) * k;
    trackB[x] = S * 0.76 + (Math.sin(a * 2 + 2.1) * 7 + Math.sin(a * 5 + 0.6) * 2.5) * k;
  }
  const bedA = 23 * k; // half width of the flat bed of the fresh track (18 cm tyre)
  const bedB = 27 * k;
  /** 0 outside a track .. 1 on its bed, for placing pebbles. */
  const inTrack = (x, y) => {
    const xi = x & mask;
    let a = Math.abs(y - trackA[xi]);
    if (a > half) a = S - a;
    let b = Math.abs(y - trackB[xi]);
    if (b > half) b = S - b;
    return Math.max(1 - tk.smoothstep(bedA - 4 * k, bedA + 5 * k, a), 0.7 * (1 - tk.smoothstep(bedB - 4 * k, bedB + 6 * k, b)));
  };

  // Stones: `stone` is the dome of each one (its height and cover), `shade` its own tone.
  // A pebble is two overlapping ellipses, so no two have the same outline.
  const stone = tk.field();
  const shade = tk.field();
  const rng = tk.rng(5);
  for (let i = 0; i < 460; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const size = rng();
    const tone = 0.15 + rng() * 0.75;
    const turn = rng() * Math.PI;
    const squash = 0.55 + rng() * 0.4;
    const keep = rng();
    const off = rng() * Math.PI * 2;
    const second = 0.5 + rng() * 0.4;
    // Wheels push stones out of the tracks or under the surface.
    if (keep < inTrack(Math.round(x), y) * 0.85) continue;
    const r = (1.3 + size * size * size * 5.4) * k;
    const top = 0.4 + size * 0.6;
    const x2 = x + Math.cos(off) * r * 0.55;
    const y2 = y + Math.sin(off) * r * 0.55;
    tk.ellipse(stone, x, y, r, r * squash, turn, top, tk.BLEND.MAX, 0.85);
    tk.ellipse(stone, x2, y2, r * second, r * second * squash, turn + 0.9, top * 0.9, tk.BLEND.MAX, 0.7);
    tk.ellipse(shade, x, y, r + 1, r * squash + 1, turn, tone, tk.BLEND.MAX, 0.2);
    tk.ellipse(shade, x2, y2, r * second + 1, r * second * squash + 1, turn + 0.9, tone, tk.BLEND.MAX, 0.2);
  }
  yield;
  // Grit: thousands of chips a few millimetres across, trodden flush with the surface.
  const chips = Math.round(1800 * k * k);
  for (let i = 0; i < chips; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = (1.1 + rng() * 1.2) * k;
    tk.disc(stone, x, y, r, 0.14 + rng() * 0.2, tk.BLEND.MAX, r);
    tk.disc(shade, x, y, r + 1, 0.05 + rng() * rng() * 0.8, tk.BLEND.MAX, 1);
    if ((i & 1023) === 1023) yield;
  }
  yield;

  // Rows a track can reach: the rest of the tile skips the track maths altogether.
  const reachOf = (track, reach) => {
    const rows = new Uint8Array(S);
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = 0; x < S; x++) {
      if (track[x] < lo) lo = track[x];
      if (track[x] > hi) hi = track[x];
    }
    for (let d = Math.floor(lo - reach); d <= Math.ceil(hi + reach); d++) rows[d & mask] = 1;
    return rows;
  };
  const rowsA = reachOf(trackA, bedA + 18 * k);
  const rowsB = reachOf(trackB, bedB + 10 * k);

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = (S >> 2) * S + Math.round(S * 0.71);
  const bend = 46 * k;
  const lug = 12 * k; // spacing of the tread bars along the track: 47 mm
  const invLug = 1 / lug;
  const PR = PEBBLE[0];
  const PG = PEBBLE[1];
  const PB = PEBBLE[2];
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const nearA = rowsA[y] === 1;
      const nearB = rowsB[y] === 1;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const n = soil[p];
        const g = grit[p] - 0.5;
        const far = soil[(p + SHIFT) & wrap];
        const low = lie[p];
        const lumps = crumb[p] - 0.3;

        // ---- wheel tracks ------------------------------------------------
        let rutA = 0;
        let bermA = 0;
        let bar = 0;
        let rutB = 0;
        if (nearA) {
          let d = y - trackA[x];
          d = d > half ? d - S : d < -half ? d + S : d;
          const a = d < 0 ? -d : d;
          // Fresh track: a flat bed with sloped sides and a berm squeezed up on each side.
          let t = (bedA + 5 * k - a) / (9 * k);
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          rutA = t * t * (3 - 2 * t);
          t = 1 - (a - bedA - 8 * k) / (9 * k);
          t = t > 1 ? 2 - t : t;
          bermA = t < 0 ? 0 : t * t;
          if (rutA > 0) {
            // Tread: chevron bars left standing between the tyre's blocks, broken where the soil crumbled.
            let ph = (x + a * 0.85) * invLug;
            ph -= ph | 0;
            t = (0.5 - (ph < 0.5 ? ph : 1 - ph)) * 5.2 - 1.3;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            let crumble = 0.75 + far * 2.2;
            crumble = crumble < 0 ? 0 : crumble > 1 ? 1 : crumble;
            // The bars stop short of the middle rib and of the shoulders.
            const lane = a > 3 * k && a < bedA - 1.5 * k ? 1 : a <= 3 * k ? 0.55 : 0;
            bar = t * rutA * lane * crumble;
          }
        }
        if (nearB) {
          // Old track: wider, shallower, its edges slumped.
          let d = y - trackB[x];
          d = d > half ? d - S : d < -half ? d + S : d;
          let t = (bedB + 9 * k - (d < 0 ? -d : d)) / (18 * k);
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          rutB = t * t * (3 - 2 * t);
        }

        // ---- dried silt --------------------------------------------------
        // Silt settles in the low places and in the old track; it dries pale, smooth and cracked.
        let silt = ((low - 0.1) * 5 + rutB * (0.75 + low * 2)) * (1 - rutA);
        let crack = 0;
        let curl = 0;
        let plate = 0;
        if (silt > 0) {
          silt = silt > 1 ? 1 : silt;
          // The crack pattern is read through a slow distortion, so no plate keeps a square outline.
          const qx = ((lie[(p + SHIFT) & wrap] * bend + 4096.5) | 0) - 4096;
          const qy = ((lie[(p + SHIFT2) & wrap] * bend + 4096.5) | 0) - 4096;
          const q = (p + qx + qy * S) & wrap;
          // Crack outline, roughened by the clods under it.
          const e = plateEdge[q] + n * 0.05;
          let t = 1 - e / (0.02 + silt * 0.045);
          if (silt > 0.25 && t > 0) crack = (t > 1 ? 1 : t) * (silt - 0.25) * 1.3333;
          // Plates curl up toward their edges as they dry.
          t = 1 - e * 4.5;
          if (t > 0) curl = t * t * silt;
          plate = (plateId[q] - 0.5) * silt;
        } else silt = 0;

        // ---- colour ------------------------------------------------------
        const firm = rutA > rutB * 0.7 ? rutA : rutB * 0.7; // compacted by wheels
        let tone = 0.865 + n * 0.14 + g * 0.13 + (lumps < 0 ? lumps * 0.24 : lumps * 0.1) * (1 - silt);
        // Dry dust lies pale on the high ground between the tracks.
        if (far > 0.05) tone += (far - 0.05) * 0.22 * (1 - silt);
        tone += silt * (0.055 + plate * 0.07 - g * 0.07);
        tone -= firm * 0.035 * (1 - silt) - bar * 0.05 + bermA * 0.02 * n + crack * 0.42;
        // Damp shows where the fresh track cut through the crust.
        const damp = far < -0.1 ? rutA * (-0.1 - far) * 1.4 : 0;
        tone -= damp * 0.1;

        // ---- stones ------------------------------------------------------
        const st = stone[p];
        let cover = 0;
        if (st > 0) {
          cover = (st - 0.1) * 7;
          cover = cover < 0 ? 0 : cover > 1 ? 1 : cover;
          // The soil is darker right against a stone: shadow and damp.
          tone -= (1 - cover) * (st * 8 > 1 ? 1 : st * 8) * 0.13;
        }
        let r = tone * 255;
        let gr = tone * (1 - damp * 0.02) * 255;
        let b = tone * (1 - silt * 0.035 + crack * 0.03 - damp * 0.05) * 255;
        let alpha = 1;
        let tint = 0;
        if (cover > 0) {
          // An opaque layer of stone colour over the tinted soil; half of it stays dust
          // (chips trodden flush with the surface are mostly dust).
          tint = shade[p];
          let big = (st - 0.3) * 8;
          big = big < 0 ? 0 : big > 1 ? 1 : big;
          const w = cover * (0.3 + 0.2 * big);
          const sv = (0.5 + tint * 0.62 + g * 0.12 + n * 0.1) * (0.84 + st * 0.2);
          const before = r + gr + b;
          r += (PR * sv - r) * w;
          gr += (PG * sv - gr) * w;
          b += (PB * sv * (1.04 - tint * 0.1) - b) * w;
          alpha = ((1 - w) * before) / (r + gr + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = gr;
        albedo[o + 2] = b;
        albedo[o + 3] = alpha * 255;

        // ---- relief ------------------------------------------------------
        const loose = 1 - (firm > silt ? firm : silt) * 0.8; // crumbs lie where nothing flattened them
        let h = 0.6 + low * 0.1 + (n * 0.1 + g * 0.06 + lumps * 0.26) * loose + (n * 0.025 + g * 0.012) * (1 - loose);
        h -= rutA * 0.34 + rutB * 0.2;
        h += bermA * (0.07 + n * 0.06) + bar * 0.15;
        h += silt * (curl * 0.07 - 0.02) - crack * 0.2;
        h += st * (0.08 + st * 0.14);
        height[p] = h;

        let rough = 0.95 + g * 0.08 + n * 0.05 + lumps * 0.06 - silt * 0.13 - firm * 0.12 * (1 - bar) - damp * 0.18 + crack * 0.1;
        rough -= cover * (0.2 + tint * 0.12);
        roughness[p] = rough > 1 ? 1 : rough < 0.45 ? 0.45 : rough;
      }
    }
  }, 40);

  return { albedo, height, roughness };
}
