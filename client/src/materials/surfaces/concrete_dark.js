// Aged industrial concrete: a power-floated slab that has spent decades under
// machinery and leaking roofs. Damp patches with a mineral tide line, oil that
// has soaked in around a glossy core, exposed fines where the surface has worn
// through, pop-outs, cracks that hold water, a saw-cut joint with ravelled
// edges, and salts leaching out along the cracks. Roughness does half the work:
// dry paste is matt, damp concrete has a sheen, oil is glossy.
//
// Tint mask: everything takes the tint except the salt (efflorescence), which
// stays pale on any mix.

export const meta = {
  tile: 4, // 1024 px over 4 m = 256 px/m; one saw-cut bay per repeat
  res: 1,
  depth: 0.004,
  normalStrength: 2,
  ao: 0.85,
  aoRadius: 0.014,
};

/** Efflorescence, sRGB. Absolute: lime salts are pale whatever the concrete. */
const SALT = [158, 155, 147];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024; // marks are sized in texels of the 1024 layout
  const rng = tk.rng(1);

  // Cloudy tone and relief, mid-scale mottling, per-texel sand.
  const base = tk.field();
  yield* tk.fbm(base, { freq: 3, octaves: 3, gain: 0.56, seed: 1 });
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 14, octaves: 2, gain: 0.6, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });

  // The power float left overlapping arcs of burnished paste: almost nothing in
  // colour, but the slab's sheen follows them when the light is low.
  const swirl = tk.field();
  const floatRng = tk.rng(11);
  const passes = Math.round(64 * k * k) + 12;
  for (let i = 0; i < passes; i++) {
    const radius = (120 + floatRng() * 160) * k;
    const cx = floatRng() * S;
    const cy = floatRng() * S;
    const mid = floatRng() * Math.PI * 2;
    const span = 0.5 + floatRng() * 0.9;
    const steps = Math.max(3, Math.round((radius * span) / (16 * k)));
    const width = (5 + floatRng() * 7) * k;
    const value = 0.25 + floatRng() * 0.6;
    let px = cx + Math.cos(mid - span / 2) * radius;
    let py = cy + Math.sin(mid - span / 2) * radius;
    for (let j = 1; j <= steps; j++) {
      const a = mid - span / 2 + (span * j) / steps;
      const nx = cx + Math.cos(a) * radius;
      const ny = cy + Math.sin(a) * radius;
      tk.line(swirl, px, py, nx, ny, width, value * Math.sin((Math.PI * (j - 0.5)) / steps), tk.BLEND.MAX);
      px = nx;
      py = ny;
    }
    if ((i & 31) === 31) yield;
  }
  yield;

  // One saw-cut control joint each way (4 m bays), a third of the way into the tile.
  const jx = Math.round(S * 0.31);
  const jy = Math.round(S * 0.64);
  const cutX = new Float32Array(S);
  const cutY = new Float32Array(S);
  const dirtX = new Float32Array(S);
  const dirtY = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const dx = Math.abs(i + 0.5 - jx);
    const dy = Math.abs(i + 0.5 - jy);
    cutX[i] = 1 - tk.smoothstep(0.5 * k, 1.9 * k, dx);
    cutY[i] = 1 - tk.smoothstep(0.5 * k, 1.9 * k, dy);
    dirtX[i] = 1 - tk.smoothstep(1 * k, 16 * k, dx);
    dirtY[i] = 1 - tk.smoothstep(1 * k, 16 * k, dy);
  }

  // Exposed aggregate: sparse stones of 3-10 mm, each with its own shade.
  const stones = tk.field();
  const scatter = tk.rng(5);
  const stoneCount = Math.round(11000 * k * k);
  for (let i = 0; i < stoneCount; i++) {
    const size = scatter();
    tk.disc(stones, scatter() * S, scatter() * S, (0.45 + size * size * 1.3) * k, 0.35 + scatter() * 0.65, tk.BLEND.MAX, 1);
    if ((i & 2047) === 2047) yield;
  }
  yield;

  // Larger shallow spalls, and ravelling along the joints.
  const spall = tk.field();
  for (let i = 0; i < 16; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = (5 + rng() * rng() * 15) * k;
    tk.ellipse(spall, x, y, r * (1 + rng() * 0.7), r, rng() * Math.PI, 0.5 + rng() * 0.4, tk.BLEND.MAX, 0.5);
    tk.ellipse(spall, x + (rng() - 0.5) * r, y + (rng() - 0.5) * r, r * 0.7, r * 0.5, rng() * Math.PI, 0.6 + rng() * 0.4, tk.BLEND.MAX, 0.5);
  }
  for (let i = 0; i < 46; i++) {
    const along = rng() * S;
    const r = (1.5 + rng() * rng() * 6) * k;
    const off = (rng() - 0.5) * 3 * k;
    if (i & 1) tk.ellipse(spall, jx + off, along, r, r * (1.5 + rng() * 2), 0, 0.5 + rng() * 0.5, tk.BLEND.MAX, 0.5);
    else tk.ellipse(spall, along, jy + off, r * (1.5 + rng() * 2), r, 0, 0.5 + rng() * 0.5, tk.BLEND.MAX, 0.5);
  }
  yield;

  // Cracks: long, forking, and one that wanders off a joint.
  const crack = tk.field();
  const crackRng = tk.rng(7);
  for (let i = 0; i < 4; i++) {
    const fromJoint = i === 0;
    tk.crack(crack, crackRng, {
      x: fromJoint ? jx : crackRng() * S,
      y: crackRng() * S,
      angle: fromJoint ? (crackRng() - 0.5) * 0.9 : crackRng() * Math.PI * 2,
      length: (200 + crackRng() * 400) * k,
      width: (1.0 + crackRng() * 0.7) * k,
      step: 9 * k,
      wander: 0.32,
      kink: 0.1,
      fork: 0.05,
      value: 0.55 + crackRng() * 0.45,
    });
  }
  yield;
  // Water sits in cracks and joints: a soft halo of damp, and of salt, around them.
  const seep = tk.field();
  yield* tk.blur(seep, crack, 8 * k, 1);
  // Pop-outs where a stone let go share the crack field from here on: both are holes.
  const pops = Math.round(1500 * k * k);
  for (let i = 0; i < pops; i++) {
    const size = rng();
    tk.disc(crack, rng() * S, rng() * S, (0.4 + size * size * size * 2.6) * k, 0.3 + rng() * 0.45, tk.BLEND.MAX, 1.2 * k);
  }
  yield;

  // Oil: broad soft pools where machines stood, with darker drips in and around them.
  const oil = tk.field();
  const oilRng = tk.rng(9);
  for (let i = 0; i < 5; i++) {
    const x = oilRng() * S;
    const y = oilRng() * S;
    const big = (26 + oilRng() * 44) * k;
    const lobes = 2 + Math.floor(oilRng() * 3);
    for (let j = 0; j < lobes; j++) {
      const r = big * (0.5 + oilRng() * 0.5);
      tk.ellipse(oil, x + (oilRng() - 0.5) * big, y + (oilRng() - 0.5) * big, r * (1 + oilRng() * 0.8), r, oilRng() * Math.PI, 0.5 + oilRng() * 0.3, tk.BLEND.MAX, 1);
    }
    const drops = 5 + Math.floor(oilRng() * 9);
    for (let j = 0; j < drops; j++) {
      const a = oilRng() * Math.PI * 2;
      const d = big * (0.3 + oilRng() * 1.9);
      const r = (1.5 + oilRng() * oilRng() * 7) * k;
      tk.ellipse(oil, x + Math.cos(a) * d, y + Math.sin(a) * d, r * (1 + oilRng() * 0.5), r, oilRng() * Math.PI, 0.8 + oilRng() * 0.2, tk.BLEND.MAX, 0.8);
    }
  }
  // Seepage that runs: on a wall it streaks downward from weeping spots and from the joint.
  const drip = tk.field();
  for (let i = 0; i < 34; i++) {
    const r = (1.5 + rng() * 5) * k;
    tk.ellipse(drip, rng() * S, rng() * S, r * (1.5 + rng() * 3), r, 0, 0.25 + rng() * 0.6, tk.BLEND.MAX, 1);
  }
  for (let i = 0; i < 14; i++) {
    const r = (1.5 + rng() * 3) * k;
    tk.ellipse(drip, rng() * S, jy - 2 * k, r * (2 + rng() * 6), r, 0, 0.3 + rng() * 0.5, tk.BLEND.MAX, 1);
  }
  yield;
  const run = tk.field();
  yield* tk.streak(run, drip, { length: 210 * k, variation: 0.85, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = Math.round(S * 0.27) * S + Math.round(S * 0.61);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const cy = cutY[y];
      const dy = dirtY[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const b = base[p];
        const f = fleck[p];
        const far = base[(p + SHIFT) & wrap];
        const zone = base[(p + SHIFT2) & wrap];
        const speck = sand[p] - 0.5;
        const grain = (sand[p] + sand[(p + 1) & wrap] + sand[(p + S) & wrap]) * 0.3333 - 0.5;
        const cut = cutX[x] > cy ? cutX[x] : cy;
        const dirt = dirtX[x] > dy ? dirtX[x] : dy;
        const cr = crack[p];
        const sp = spall[p] * (0.75 + f * 1.2);
        const broken = sp < 0 ? 0 : sp > 1 ? 1 : sp;

        // Damp: broad mottled patches, plus whatever the cracks and joints hold.
        const wetness = far + f * 0.22 + seep[p] * 1.5 + dirt * 0.07 - 0.15;
        let damp = wetness * 6;
        damp = damp < 0 ? 0 : damp > 1 ? 1 : damp;
        damp *= 0.82 + f * 0.5;
        // Where a patch dries out it leaves its salts behind: a faint, powdery bloom along its edge.
        const mott = fleck[(p + SHIFT) & wrap];
        let tide = 1 - (wetness < 0 ? -wetness * 1.6 : wetness) * 8;
        tide = tide < 0 || mott < -0.05 ? 0 : tide * tide * (mott + 0.05) * (0.16 + speck * 0.4);
        let salt = tide + (seep[p] * 3 - cr) * (zone > 0.04 ? (zone - 0.04) * 1.6 : 0);
        salt = salt < 0 ? 0 : salt > 0.14 ? 0.14 : salt;

        // Oil: a soaked halo with a feathered, mottled edge around a glossy core.
        const pool = oil[p];
        let soaked = 0;
        let core = 0;
        if (pool > 0.02) {
          soaked = (pool * 1.25 + f * 0.7 + zone * 0.3 - 0.2) * 1.7;
          soaked = soaked < 0 ? 0 : soaked > 1 ? 1 : soaked;
          core = (pool + f * 0.45 - 0.74) * 4.5;
          core = core < 0 ? 0 : core > 1 ? 1 : core;
        }

        // Worn-through paste shows the aggregate; so does the floor of a spall.
        const wear = zone * 2.2 + 0.3 + broken * 0.9;
        let stone = (stones[p] - 0.3) * 3 * (wear < 0 ? 0 : wear > 1 ? 1 : wear);
        stone = stone < 0 ? 0 : stone > 1 ? 1 : stone;
        const shade = (stones[p] - 0.62) * 0.42;
        // Burnished by the float: paste-rich, smoother, a touch darker.
        const burnish = (b > 0.05 ? (b - 0.05) * 2.6 : 0) + swirl[p] * 0.55;
        const wet = run[p] * (1 - damp);

        let tone = 0.905 + b * 0.16 + f * 0.075 + zone * 0.05 + grain * 0.07 + speck * 0.03 + stone * shade - burnish * 0.03;
        tone -= damp * 0.17 + wet * 0.07 + dirt * 0.05 + broken * 0.05 + cr * 0.36 + cut * 0.4;
        let r = tone * 255;
        let g = r;
        let bl = r;
        // Oil is a translucent stain: it filters the concrete (multiply, still tinted), slightly brown.
        const film = soaked * 0.21 + core * 0.34;
        r *= 1 - film * 0.88;
        g *= 1 - film * 0.94;
        bl *= 1 - film * 1.04;
        // Rust-brown water marks under the streaks.
        g *= 1 - wet * 0.03;
        bl *= 1 - wet * 0.08;
        // Salt is an opaque, untinted crust: alpha keeps only the concrete's share of the texel.
        let a = 1;
        if (salt > 0) {
          const w = salt * (1 - soaked);
          const sum = r + g + bl;
          const tex = 1 + speck * 0.16;
          r += (SALT[0] * tex - r) * w;
          g += (SALT[1] * tex - g) * w;
          bl += (SALT[2] * tex - bl) * w;
          a = ((1 - w) * sum) / (r + g + bl);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = bl;
        albedo[o + 3] = a * 255;

        height[p] = 0.62 + b * 0.12 + grain * 0.16 + speck * 0.07 + stone * 0.07 + swirl[p] * 0.012 - broken * (0.2 + f * 0.25) - cr * 0.45 - cut * 0.55 + salt * 0.05;
        let rough = 0.9 + f * 0.1 + speck * 0.07 - burnish * 0.2 + broken * 0.06 + cr * 0.08 + salt * 0.12;
        // Damp concrete keeps its grain but gains a sheen; soaked oil is satin, the core glossy.
        rough -= damp * (0.4 + speck * 0.12) + wet * 0.16;
        rough += (0.62 - rough) * soaked * 0.7;
        rough += (0.26 + speck * 0.1 - rough) * core;
        roughness[p] = rough < 0.2 ? 0.2 : rough > 1 ? 1 : rough;
      }
    }
  }, 46);

  return { albedo, height, roughness };
}
