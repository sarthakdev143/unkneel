// Running-bond brickwork: 225 × 75 mm modules (215 × 65 mm bricks, 10 mm
// joints). Every brick has its own colour, firing and wear; the mortar is
// recessed and keeps its own grey whatever the tint (tint mask in alpha).

export const meta = {
  tile: 3.6, // 16 bricks × 48 courses: 284 px/m at 1024
  res: 1,
  depth: 0.007,
  normalStrength: 1.25,
  ao: 1.1,
  aoRadius: 0.012,
};

const COLS = 16;
const ROWS = 48;
/** Mortar, sRGB. Absolute: it is not tinted. */
const MORTAR = [171, 165, 152];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024;
  const rng = tk.rng(1);
  const bw = S / COLS;
  const bh = S / ROWS;

  const cell = tk.field();
  const edge = tk.field();
  yield* tk.tiles({ cell, edge }, { cols: COLS, rows: ROWS, stagger: 0.5 });
  const grit = tk.field();
  yield* tk.fbm(grit, { freq: 12, octaves: 5, gain: 0.6, seed: 1 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 2 });

  // Per-brick character.
  const count = COLS * ROWS;
  const tone = new Float32Array(count);
  const red = new Float32Array(count);
  const blue = new Float32Array(count);
  const lift = new Float32Array(count);
  const coarse = new Float32Array(count);
  const gloss = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const kind = rng();
    let t = 0.9 + (rng() - 0.5) * 0.12;
    let r = 1;
    let b = 1;
    let sheen = (rng() - 0.5) * 0.1;
    if (kind < 0.09) {
      // Over-fired: dark, a blue-grey cast, a vitrified (smoother) face.
      t -= 0.13 + rng() * 0.09;
      r = 0.96;
      b = 1.07;
      sheen = -0.2 - rng() * 0.12;
    } else if (kind < 0.24) {
      // Under-fired: paler and more orange.
      t += 0.04;
      b = 0.9;
    } else if (kind < 0.34) {
      b = 0.95;
      r = 1.02;
    }
    tone[i] = t;
    red[i] = r;
    blue[i] = b;
    lift[i] = (rng() - 0.5) * 0.14;
    coarse[i] = 0.5 + rng();
    gloss[i] = sheen;
  }

  // Chipped corners and arrises: bites taken out of the brick outline.
  // `chip` = broken corners and arrises (fresh brick shows); `smear` = mortar
  // squeezed out of a joint and left on the face.
  const chip = tk.field();
  const smear = tk.field();
  const chips = Math.round(300 * k * k);
  for (let i = 0; i < chips; i++) {
    const r = Math.floor(rng() * ROWS);
    const c = Math.floor(rng() * COLS);
    const x0 = (c + (r & 1 ? 0.5 : 0)) * bw;
    const y0 = r * bh;
    const corner = rng() < 0.65;
    const x = corner ? x0 + (rng() < 0.5 ? 0 : bw) : x0 + rng() * bw;
    const y = y0 + (rng() < 0.5 ? 0 : bh);
    const size = (1.8 + rng() * rng() * 5) * k;
    tk.ellipse(rng() < 0.2 ? smear : chip, x, y, size * (1 + rng() * 0.8), size, rng() * Math.PI, 0.6 + rng() * 0.4, tk.BLEND.MAX, 0.6);
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const joint = 1.45 * k; // half the joint width, in texels
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const c = cell[p] | 0;
      const g = grit[p];
      const s = sand[p] - 0.5;
      const ch = chip[p];
      // Wobbly outline: hand-made bricks are never square, and mortar smears over them.
      const e = edge[p] + g * 2.4 * k + s * 0.9 * k - smear[p] * 7 * k;
      let m = (joint + 1.1 * k - e) / (1.3 * k);
      m = m < 0 ? 0 : m > 1 ? 1 : m;
      const arris = e < joint + 5 * k ? 1 - (e - joint) / (5 * k) : 0;
      const worn = arris > 1 ? 1 : arris < 0 ? 0 : arris;

      // Face: sandy, with firing blotches; a faint lime bloom drifts across courses.
      const far = grit[(p + SHIFT) & wrap];
      const bloom = far > 0.24 ? (far - 0.24) * 1.1 : 0;
      const pit = g * coarse[c] < -0.24 ? 1 : 0;
      // A chip exposes the unweathered body of the brick: lighter and more orange.
      let v = tone[c] + g * 0.1 * coarse[c] + s * 0.07 - worn * 0.05 - pit * 0.1;
      v += (0.97 - v) * ch * 0.8;
      v = v > 1 ? 1 : v;
      let fr = v * red[c] * 255;
      let fg = v * (1 - ch * 0.04) * 255;
      let fb = v * (blue[c] - ch * 0.12) * 255;
      // Untinted layers (lime bloom, then mortar) go over the tinted face; alpha
      // keeps only the face's share of the texel.
      let fa = 1;
      if (bloom > 0) {
        const w = bloom * 0.4;
        const sum = fr + fg + fb;
        fr += (206 - fr) * w;
        fg += (200 - fg) * w;
        fb += (190 - fb) * w;
        fa = ((1 - w) * sum) / (fr + fg + fb);
      }
      // Mortar: sandy grey, dirtier where it is deepest.
      const mv = 0.9 + s * 0.22 + g * 0.1 - (1 - m) * 0.1;
      const sum = fr + fg + fb;
      fr += (MORTAR[0] * mv - fr) * m;
      fg += (MORTAR[1] * mv - fg) * m;
      fb += (MORTAR[2] * mv - fb) * m;
      fa *= ((1 - m) * sum) / (fr + fg + fb);
      const o = p * 4;
      albedo[o] = fr;
      albedo[o + 1] = fg;
      albedo[o + 2] = fb;
      albedo[o + 3] = fa * 255;

      const face = 0.72 + lift[c] + g * 0.1 * coarse[c] + s * 0.06 - worn * worn * 0.2 - pit * 0.12 - ch * 0.3;
      const bed = 0.26 + s * 0.14 + g * 0.06 + smear[p] * 0.3;
      height[p] = face + (bed - face) * m;
      const r = 0.86 + gloss[c] * (1 - m) + g * 0.12 + s * 0.06 - bloom * 0.1 + m * 0.08 + ch * 0.1;
      roughness[p] = r > 1 ? 1 : r < 0.4 ? 0.4 : r;
    }
  }, 34);

  return { albedo, height, roughness };
}
