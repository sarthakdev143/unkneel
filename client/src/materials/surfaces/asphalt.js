// Worn road asphalt: pale aggregate standing out of dark binder, a square
// repair patch with sealed edges, cracks (two of them filled with tar) and oil
// stains. The roughness map does half the work here: polished stone tops, matt
// binder, glossy tar and oil.

export const meta = {
  tile: 4, // 256 px/m at 1024
  res: 1,
  // The palette holds the colour of the bitumen. A worn road is lighter than that:
  // pale aggregate shows through and dust fills the texture.
  gain: 1.7,
  depth: 0.004,
  normalStrength: 1.5,
  ao: 0.7,
  aoRadius: 0.01,
};

export function* generate(tk) {
  const S = tk.size;
  const k = S / 1024;

  // Wear zones and per-texel grit.
  const zone = tk.field();
  yield* tk.fbm(zone, { freq: 4, octaves: 5, gain: 0.55, seed: 1 });
  const grit = tk.field();
  yield* tk.white(grit, { seed: 2 });

  // The aggregate: tens of thousands of stones of 4-14 mm scattered at random
  // (no grid: stones clump and leave bare binder between them). The field
  // stores each stone's shade; brighter stones cover darker ones.
  const stones = tk.field();
  const scatter = tk.rng(5);
  const count = Math.round(52000 * k * k);
  for (let i = 0; i < count; i++) {
    const size = scatter();
    tk.disc(stones, scatter() * S, scatter() * S, (0.6 + size * size * 2.1) * k, 0.5 + scatter() * 0.5, tk.BLEND.MAX, 1);
    if ((i & 4095) === 4095) yield;
  }

  // Cracks. The same random walk drawn twice gives a crack and, wider, the tar poured over it.
  const crackMask = tk.field();
  const tar = tk.field();
  for (let i = 0; i < 5; i++) {
    const seed = 20 + i;
    const start = tk.rng(seed);
    const sealed = i < 1;
    const o = {
      x: start() * S,
      y: start() * S,
      angle: start() * Math.PI * 2,
      length: (300 + start() * 520) * k,
      width: (1.4 + start() * 1.1) * k,
      step: 9 * k,
      wander: sealed ? 0.22 : 0.4,
      kink: sealed ? 0.05 : 0.12,
      fork: sealed ? 0 : 0.07,
      value: 1,
      taper: !sealed,
    };
    if (sealed) tk.crack(tar, tk.rng(seed + 100), { ...o, width: (7 + start() * 4) * k });
    else tk.crack(crackMask, tk.rng(seed + 100), o);
  }
  // Crazing: a patch of short cracks where the base has failed.
  const craze = tk.rng(40);
  const cx = craze() * S;
  const cy = craze() * S;
  for (let i = 0; i < 26; i++) {
    const a = craze() * Math.PI * 2;
    const d = craze() * 90 * k;
    tk.crack(crackMask, craze, { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, angle: craze() * Math.PI * 2, length: (30 + craze() * 70) * k, width: 1.2 * k, step: 7 * k, wander: 0.5, kink: 0.25, value: 0.8 });
  }
  yield;

  // A repair: a saw-cut rectangle of newer, finer asphalt. Its tone barely
  // differs (it must not read as a pattern when the tile repeats); what shows
  // up close is the tar poured along the cut.
  const rng = tk.rng(3);
  const px0 = Math.round(S * (0.1 + rng() * 0.25));
  const py0 = Math.round(S * (0.12 + rng() * 0.3));
  const pw = Math.round(S * (0.26 + rng() * 0.1));
  const ph = Math.round(S * (0.15 + rng() * 0.08));
  const insideX = new Float32Array(S);
  const insideY = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    insideX[i] = i >= px0 && i < px0 + pw ? Math.min(i - px0, px0 + pw - 1 - i) + 1 : 0;
    insideY[i] = i >= py0 && i < py0 + ph ? Math.min(i - py0, py0 + ph - 1 - i) + 1 : 0;
  }
  // Oil: soft-edged drips where vehicles stood.
  const oil = tk.field();
  for (let i = 0; i < 5; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const n = 2 + Math.floor(rng() * 4);
    for (let j = 0; j < n; j++) tk.disc(oil, x + (rng() - 0.5) * 50 * k, y + (rng() - 0.5) * 50 * k, (8 + rng() * 22) * k, 0.4 + rng() * 0.5, tk.BLEND.MAX, 14 * k);
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const iy = insideY[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const z = zone[p];
        const g = grit[p];
        const sh = stones[p];
        // Distance to the edge of the repair in texels (0 outside it).
        const inside = iy > 0 && insideX[x] > 0 ? (insideX[x] < iy ? insideX[x] : iy) : 0;
        const patch = inside > 0 ? 1 : 0;
        const rim = inside > 0 && inside < (5 + z * 9) * k ? 1 : 0;
        let t = tar[p] * (1.3 + z) + rim * (0.75 + z);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cr = crackMask[p] * (1 - t);
        let oily = oil[p] * (0.7 + z * 1.2);
        oily = oily < 0 ? 0 : oily > 1 ? 1 : oily;

        // Stones show more where traffic has worn the binder off them; the
        // repair is a finer, tarrier mix.
        const wearZone = 0.5 + z * (patch ? 0.3 : 1);
        let stone = (sh - 0.42 + wearZone * 0.12 - patch * 0.14) * 5;
        stone = stone < 0 ? 0 : stone > 1 ? 1 : stone;
        stone *= 1 - t;
        const stoneTone = 0.76 + sh * 0.27 + (g - 0.5) * 0.05;
        const binder = 0.8 + z * 0.06 + (g - 0.5) * 0.08 - patch * 0.025;
        let v = binder + (stoneTone - binder) * stone;
        v -= cr * 0.3 + oily * 0.07;
        v += (0.66 - v) * t;
        const val = (v > 1 ? 1 : v) * 255;
        const o = p * 4;
        // Aggregate is a touch warmer than the bitumen around it.
        albedo[o] = val;
        albedo[o + 1] = val * (1 - stone * 0.015);
        albedo[o + 2] = val * (1 - stone * 0.06 - oily * 0.03);
        albedo[o + 3] = 255;

        height[p] = 0.36 + stone * (0.22 + sh * 0.3) + (g - 0.5) * 0.12 + z * 0.06 + patch * 0.04 - cr * 0.34 + t * 0.1;
        const r = 0.94 - stone * 0.24 + (g - 0.5) * 0.08 + cr * 0.06 - oily * 0.4 + patch * 0.02;
        const rough = r + (0.34 + (g - 0.5) * 0.1 - r) * t;
        roughness[p] = rough > 1 ? 1 : rough < 0.25 ? 0.25 : rough;
      }
    }
  }, 40);

  return { albedo, height, roughness };
}
