// Dry desert sand under a steady wind: ripples a hand's width apart with a
// long windward slope and a short lee slope, bending, forking where two trains
// of ripples meet and dying out on the packed flats; old footprints softened
// into shallow dents; scattered small stones, each with a scoured hollow on
// its windward side and a tail of drifted sand behind it. Dark heavy grains
// gather in the troughs, a few quartz grains glint.

export const meta = {
  tile: 2, // 512 px over 2 m = 256 px/m on high
  res: 0.5,
  depth: 0.014,
  normalStrength: 1.3,
  ao: 0.55,
  aoRadius: 0.03,
};

/** Ripple crests across the tile for the two trains: one every 95 mm and every 80 mm. */
const RIPPLES_A = 21;
const RIPPLES_B = 25;
/** Share of a ripple's wavelength taken by its windward slope. */
const WINDWARD = 0.68;
/** Stone colour, sRGB. A stone keeps most of its own colour whatever the sand's tint. */
const STONE = [128, 119, 106];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // sizes below are texels of the 512 layout (this surface is half resolution)

  // Slow fields: `flow` bends the crests, `lie` says where the sand is loose (rippled) or packed.
  const flow = tk.field();
  yield* tk.fbm(flow, { freq: 3, octaves: 3, gain: 0.5, seed: 1 });
  const lie = tk.field();
  yield* tk.fbm(lie, { freq: 2, octaves: 4, gain: 0.5, seed: 2 });
  // Unevenness at the scale of a footstep, and the grains themselves.
  const lump = tk.field();
  yield* tk.fbm(lump, { freq: 8, octaves: 4, gain: 0.55, seed: 3 });
  const grain = tk.field();
  yield* tk.white(grain, { seed: 4 });

  // Old footprints: shallow oval dents, most of them along one line of travel.
  const dent = tk.field();
  const rng = tk.rng(5);
  for (let i = 0; i < 22; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const heading = 0.5 + (rng() - 0.5) * 1.3;
    const len = (22 + rng() * 9) * k;
    tk.ellipse(dent, x, y, len, len * (0.36 + rng() * 0.1), heading, 0.45 + rng() * 0.55, tk.BLEND.MAX, 0.75);
  }
  yield;

  // Stones. The wind blows toward -y: it scours a hollow in front of a stone and drops a tail behind it.
  const stone = tk.field();
  const shade = tk.field();
  const drift = tk.field();
  for (let i = 0; i < 170; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const size = rng();
    const tone = 0.3 + rng() * 0.7;
    const turn = rng() * Math.PI;
    const squash = 0.55 + rng() * 0.4;
    const r = (1.0 + size * size * size * 4.6) * k;
    const top = 0.35 + size * 0.65;
    tk.ellipse(stone, x, y, r, r * squash, turn, top, tk.BLEND.MAX, 0.85);
    tk.ellipse(shade, x, y, r + 1, r * squash + 1, turn, tone, tk.BLEND.MAX, 0.2);
    if (r > 1.6 * k) {
      tk.ellipse(drift, x, y - r * 2.6, r * 1.15, r * 3.2, 0, 0.5 + size * 0.5, tk.BLEND.ADD, 0.9);
      tk.ellipse(drift, x, y + r * 1.25, r * 1.7, r * 0.95, 0, -0.45 - size * 0.4, tk.BLEND.ADD, 0.9);
    }
  }
  yield;
  // Coarse grit: chips a few millimetres across, half buried.
  const chips = Math.round(900 * k * k);
  for (let i = 0; i < chips; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = (1.0 + rng() * 1.0) * k;
    tk.disc(stone, x, y, r, 0.14 + rng() * 0.16, tk.BLEND.MAX, r);
    tk.disc(shade, x, y, r + 1, 0.05 + rng() * 0.75, tk.BLEND.MAX, 1);
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = (S >> 2) * S + Math.round(S * 0.71);
  const lee = 1 / (1 - WINDWARD);
  const wind = 1 / WINDWARD;
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const va = ((y + 0.5) * RIPPLES_A) / S;
      const vb = ((y + 0.5) * RIPPLES_B) / S;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const u = (x + 0.5) / S;
        const g = grain[p] - 0.5;
        const l = lump[p];
        const loose = lie[p];
        const st = stone[p];
        const dn = dent[p];
        const dr = drift[p];

        // ---- ripples -----------------------------------------------------
        // Two trains with slightly different spacing and heading; where one hands over to
        // the other the crests fork and end, as they do on a real dune.
        let f = va + u + flow[p] * 1.5 + l * 0.1;
        f -= Math.floor(f);
        let a = f < WINDWARD ? f * wind : (1 - f) * lee;
        a = a * a * (3 - 2 * a);
        f = vb - u * 2 + flow[(p + SHIFT) & wrap] * 1.7 - l * 0.1;
        f -= Math.floor(f);
        let b = f < WINDWARD ? f * wind : (1 - f) * lee;
        b = b * b * (3 - 2 * b);
        let m = 0.5 + lie[(p + SHIFT2) & wrap] * 5;
        m = m < 0 ? 0 : m > 1 ? 1 : m;
        const ripple = a + (b - a) * m; // 0 in a trough .. 1 on a crest
        // Ripples are strong on loose sand, faint on the packed flats, trodden out in a footprint.
        let amp = 0.5 + loose * 2;
        amp = amp < 0.1 ? 0.1 : amp > 1 ? 1 : amp;
        amp *= 1 - dn * 0.85;
        let cover = (st - 0.1) * 7;
        cover = cover < 0 ? 0 : cover > 1 ? 1 : cover;
        const wave = (ripple - 0.5) * amp;

        // ---- colour ------------------------------------------------------
        // Crests are fine pale sand; the heavy dark grains roll into the troughs.
        const trough = wave < 0 ? -wave * 2 : 0;
        let tone = 0.885 + wave * 0.075 + g * 0.085 + l * 0.035 + loose * 0.03 - dn * 0.02 + dr * 0.02;
        const pepper = grain[(p + SHIFT) & wrap];
        if (pepper > 0.982 - trough * 0.06) tone -= 0.1 + trough * 0.1;
        const glint = pepper < 0.012;
        if (glint) tone += 0.07;
        const socket = st > 0 && cover < 1 ? (1 - cover) * (st * 8 > 1 ? 1 : st * 8) : 0;
        tone -= socket * 0.1;
        let r = tone * 255;
        let gr = tone * 255;
        let bl = tone * (1 - trough * 0.035 + (loose > 0 ? loose * 0.03 : 0)) * 255;
        let alpha = 1;
        if (cover > 0) {
          // An opaque layer of stone colour over the tinted sand; a third of it stays dust.
          const w = cover * 0.66;
          const sv = (0.55 + shade[p] * 0.6 + g * 0.12) * (0.84 + st * 0.2);
          const before = r + gr + bl;
          r += (STONE[0] * sv - r) * w;
          gr += (STONE[1] * sv - gr) * w;
          bl += (STONE[2] * sv * (1.04 - shade[p] * 0.1) - bl) * w;
          alpha = ((1 - w) * before) / (r + gr + bl);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = gr;
        albedo[o + 2] = bl;
        albedo[o + 3] = alpha * 255;

        // ---- relief ------------------------------------------------------
        // A dent has a soft bottom and a low rim of pushed-up sand.
        let h = 0.5 + loose * 0.1 + l * 0.1 + wave * 0.34 + g * 0.022;
        h += dn * (1 - dn) * 0.24 - dn * 0.2;
        h += dr * 0.07;
        h += st * (0.1 + st * 0.2);
        height[p] = h;

        let rough = 0.94 + g * 0.09 - wave * 0.05 - dn * 0.04;
        if (glint) rough = 0.42;
        rough -= cover * (0.22 + shade[p] * 0.1);
        roughness[p] = rough > 1 ? 1 : rough < 0.4 ? 0.4 : rough;
      }
    }
  }, 60);

  return { albedo, height, roughness };
}
