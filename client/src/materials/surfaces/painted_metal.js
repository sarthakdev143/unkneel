// Industrial enamel on steel: a thick, slightly orange-peeled coat with the
// odd sag and painted-over nib, chalking where the weather has had it. Knocks
// and rub lines have chipped it in clusters; every chip is layered the way the
// coating is, with a rim of red-oxide primer around bare steel that is bright
// when fresh and rusted when old, and the broken edge of the coat lifting a
// little. Rust creeps under the paint around the old chips and weeps down
// from them, rain has left pale dusty tracks, and a few scuffs dull the gloss.
// No seams: it has to sit on a barrel, a car door and a locker alike.
//
// Tint mask: the enamel takes the tint; primer, steel and rust keep their own
// colour, so a chip looks the same on a blue dumpster and a yellow forklift.

export const meta = {
  tile: 2, // 512 px over 2 m on high
  res: 0.5,
  depth: 0.0012,
  normalStrength: 1.7,
  metal: true,
  ao: 0.5,
  aoRadius: 0.008,
};

const PRIMER = [108, 70, 58];
const STEEL = [136, 139, 144];
const RUST_DARK = [70, 42, 28];
const RUST_MID = [124, 71, 38];
/** What a thin rust wash lets through of the paint under it. */
const RUST_WASH = [0.84, 0.55, 0.36];

/**
 * A round bump that falls smoothly to zero at radius r, combined with MAX
 * (tk.disc still holds half its value at r, which a soft dent cannot use).
 */
function bump(f, S, cx, cy, r, value) {
  const mask = S - 1;
  const x0 = Math.floor(cx - r);
  const x1 = Math.ceil(cx + r);
  const y0 = Math.floor(cy - r);
  const y1 = Math.ceil(cy + r);
  const inv = 1 / (r * r);
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = (y & mask) * S;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const t = 1 - (dx * dx + dy * dy) * inv;
      if (t <= 0) continue;
      const v = value * t * t;
      const q = row + (x & mask);
      if (v > f[q]) f[q] = v;
    }
  }
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // marks below are sized for the 512 layout
  const rng = tk.rng(1);

  const fade = tk.field();
  yield* tk.fbm(fade, { freq: 5, freqY: 2, octaves: 4, gain: 0.5, seed: 1 }); // taller than wide: weather works downward
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 15, octaves: 4, gain: 0.64, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });
  // Orange peel: the pebbled skin of a sprayed enamel, a few millimetres across.
  const peel = tk.field();
  yield* tk.blur(peel, sand, 1.2 * k, 1);

  // Knocks: each one raises the chance of chips around it.
  const knock = tk.field();
  for (let i = 0; i < 11; i++) bump(knock, S, rng() * S, rng() * S, (16 + rng() * 44) * k, 0.4 + rng() * 0.6);
  // Rub lines: something scraped along and the coat chipped all the way down its path.
  for (let i = 0; i < 4; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = (rng() < 0.6 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.3;
    const len = (90 + rng() * 170) * k;
    tk.line(knock, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (5 + rng() * 6) * k, 0.45 + rng() * 0.3, tk.BLEND.MAX);
  }
  // Scratches cut a line through the coat; scuffs only take the shine off it.
  const scratch = tk.field();
  const scuff = tk.field();
  for (let i = 0; i < 26; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = (rng() < 0.6 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.9;
    const len = (10 + rng() * rng() * 110) * k;
    const deep = rng() < 0.45;
    tk.line(deep ? scratch : scuff, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (deep ? 0.8 + rng() * 0.6 : 1.5 + rng() * 2.5) * k, 0.35 + rng() * 0.65, tk.BLEND.MAX);
  }
  for (let i = 0; i < 9; i++) {
    const r = (8 + rng() * 22) * k;
    tk.ellipse(scuff, rng() * S, rng() * S, r * (1.5 + rng() * 2), r, (rng() - 0.5) * 1.2, 0.25 + rng() * 0.4, tk.BLEND.MAX, 0.9);
  }
  yield;
  // Sags: where the coat went on too heavy it crept down and set as a run with a bead at its foot.
  const sag = tk.field();
  for (let i = 0; i < 7; i++) {
    let x = rng() * S;
    const y = rng() * S;
    const len = (18 + rng() * 60) * k;
    const w = (2.6 + rng() * 2.6) * k;
    const body = 0.5 + rng() * 0.3;
    for (let t = 0; t < len; t += k) {
      x += (rng() - 0.5) * 0.25 * k;
      bump(sag, S, x, y - t, w * (0.75 + (0.25 * t) / len), body);
    }
    bump(sag, S, x, y - len, w * 1.45, 1);
  }
  // Nibs: grit that was painted over.
  for (let i = 0; i < 170; i++) bump(sag, S, rng() * S, rng() * S, (1.3 + rng() * 1.3) * k, 0.25 + rng() * 0.4);
  const dent = tk.field();
  for (let i = 0; i < 6; i++) bump(dent, S, rng() * S, rng() * S, (30 + rng() * 60) * k, 0.4 + rng() * 0.6);
  yield;

  // Only some columns carry a rust weep far, and rain tracks keep to a few columns too.
  const weepCol = new Float32Array(S);
  const washCol = new Float32Array(S);
  for (let x = 0; x < S; x++) {
    const h = tk.hash(Math.floor(x / (2.5 * k)), 5, 11);
    weepCol[x] = Math.min(1, h * h * h * 1.5 + 0.03);
    const w = tk.hash(Math.floor(x / (3 * k)), 9, 12);
    washCol[x] = w > 0.62 ? (w - 0.62) * 2.6 : 0;
  }
  // Where the coat is gone, in two depths: `open` = down to the primer, `bare` = down to the steel.
  const open = tk.field();
  const bare = tk.field();
  const run = tk.field();
  const halo = tk.field();
  const wash = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.29);
  const SHIFT2 = Math.round(S * 0.31) * S + Math.round(S * 0.67);
  const sharp = 13 / k;
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      for (let x = 0, p = y * S; x < S; x++, p++) {
        const sc = scratch[p];
        const zone = fleck[(p + SHIFT) & wrap];
        const drive = fleck[p] * 0.9 + fade[(p + SHIFT) & wrap] * 0.2 + knock[p] * 0.52 + sc * 0.42;
        let a = (drive - 0.41) * sharp;
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        let b = (drive - 0.46 + sc * 0.03) * sharp;
        b = b < 0 ? 0 : b > 1 ? 1 : b;
        open[p] = a;
        bare[p] = b;
        // Old chips rust (a fresh scratch has not had the time), and the rust weeps.
        let old = 0.5 + fleck[(p + SHIFT2) & wrap] * 3 - sc * 1.5;
        old = old < 0 ? 0 : old > 1 ? 1 : old;
        run[p] = b * old * weepCol[x];
        // Rust also creeps under the coat around an old chip: a ring just outside its edge.
        let creep = (drive - 0.335) * 9;
        creep = creep < 0 ? 0 : creep > 1 ? 1 : creep;
        halo[p] = creep * old * (1 - a);
        // Rain tracks start at random heights.
        wash[p] = zone > 0.3 ? (zone - 0.3) * 3.5 * washCol[x] : 0;
      }
    }
  }, 14);
  yield* tk.streak(run, run, { length: 80 * k, variation: 0.9, seed: 4 });
  yield* tk.streak(wash, wash, { length: 210 * k, variation: 0.7, seed: 5 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const metalness = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const f = fade[p];
      const s = sand[p] - 0.5;
      const pe = peel[p] - 0.5;
      const op = open[p];
      const sf = scuff[p];
      let w = wash[p];
      w = w > 1 ? 1 : w;
      // Chalking: sun-bleached enamel goes pale and flat and loses some of its colour.
      const chalk = f > 0.1 ? (f - 0.1) * 1.5 : 0;
      // Enamel: even, neutral and tinted; a little dirt sits in the pits of the orange peel.
      const coat = 0.885 + f * 0.045 + s * 0.016 + sf * 0.025 - w * 0.04 + pe * 0.045;
      const keep = 1 - chalk * 0.06 - w * 0.04;
      const relief = 0.62 + pe * 0.11 + sag[p] * 0.38 - dent[p] * 2.2 + s * 0.012;
      const gloss = 0.36 + f * 0.07 + chalk * 0.26 + w * 0.2 + sf * 0.24 + s * 0.04 - pe * 0.05;
      const o = p * 4;
      const seep = run[p] * 2.4 + halo[p] * 0.75;
      if (op <= 0 && seep < 0.004) {
        // Sound paint: nine texels in ten end here.
        const v = coat * 255;
        albedo[o] = v;
        albedo[o + 1] = v;
        albedo[o + 2] = v;
        albedo[o + 3] = keep * 255;
        height[p] = relief;
        roughness[p] = gloss > 1 ? 1 : gloss < 0.2 ? 0.2 : gloss;
        metalness[p] = 0;
        continue;
      }
      const fl2 = fleck[(p + SHIFT2) & wrap];
      const br = bare[p];
      const sc = scratch[p];
      let old = 0.5 + fl2 * 3 - sc * 1.5;
      old = old < 0 ? 0 : old > 1 ? 1 : old;
      const rust = br * old;
      const steel = br - rust;
      const primer = op - br;
      let stain = seep * (1 - op);
      stain = stain > 1 ? 1 : stain;
      // The broken edge of the coat: it lifts a little and throws a hairline shadow into the chip.
      const rim = op * (1 - op) * 4;

      // A rust wash is translucent: it filters the paint (multiply, still tinted).
      const paint = (coat - rim * 0.16) * 255;
      let r = paint * (1 - stain * (1 - RUST_WASH[0]));
      let g = paint * (1 - stain * (1 - RUST_WASH[1]));
      let b = paint * (1 - stain * (1 - RUST_WASH[2]));
      const tinted = (r + g + b) * (1 - op) * keep;
      // Untinted layers, in the order the coating was built: primer, steel, rust.
      const pt = 0.96 + fl2 * 0.25 + s * 0.1;
      r += (PRIMER[0] * pt - r) * op;
      g += (PRIMER[1] * pt - g) * op;
      b += (PRIMER[2] * pt - b) * op;
      const st = 1 + s * 0.14;
      r += (STEEL[0] * st - r) * steel;
      g += (STEEL[1] * st - g) * steel;
      b += (STEEL[2] * st - b) * steel;
      let u = 0.5 + fl2 * 1.6 + pe * 1.2 + s * 0.35;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      r += (RUST_DARK[0] + (RUST_MID[0] - RUST_DARK[0]) * u - r) * rust;
      g += (RUST_DARK[1] + (RUST_MID[1] - RUST_DARK[1]) * u - g) * rust;
      b += (RUST_DARK[2] + (RUST_MID[2] - RUST_DARK[2]) * u - b) * rust;
      albedo[o] = r;
      albedo[o + 1] = g;
      albedo[o + 2] = b;
      albedo[o + 3] = (tinted / (r + g + b)) * 255;

      // A quarter of a millimetre of coating; a rust scab swells back above it.
      height[p] = relief + rim * 0.07 - op * 0.2 - br * 0.12 + rust * (0.16 + fl2 * 0.25) + stain * 0.03 - sc * 0.05;
      let rough = gloss + stain * 0.22;
      rough += (0.78 - rough) * primer;
      rough += (0.36 + s * 0.1 - rough) * steel;
      rough += (0.93 - rough) * rust;
      roughness[p] = rough > 1 ? 1 : rough < 0.2 ? 0.2 : rough;
      metalness[p] = steel;
    }
  }, 24);

  return { albedo, height, roughness, metalness };
}
