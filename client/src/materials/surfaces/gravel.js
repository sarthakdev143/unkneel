// Crushed-stone yard gravel, 10-50 mm, on a bed of pea gravel and fines. The
// bed is a cellular pattern; the stones on top of it are stamped one by one in
// two sizes. A stone is a convex polygon with a chamfered rim and a top broken
// into two facets, so in the normal map every one of them leans its own way
// and catches the sun differently; stones are depth-tested against each other,
// so they overlap like a real heap. Mixed quarry colours (grey, buff,
// blue-grey, a few dark and a few pale ones), dirt in the arrises, dust where
// nothing drives, bare packed fines where wheels run.

export const meta = {
  tile: 1.6, // 512 px over 1.6 m = 320 px/m on high: a 30 mm stone is 10 texels across
  res: 0.5,
  depth: 0.03,
  normalStrength: 1.15,
  ao: 1.25,
  aoRadius: 0.012,
};

const TWO_PI = Math.PI * 2;
const MAX_SIDES = 10;
/** Scratch for the half-planes of the stone being stamped (inward normals divided by their distance). */
const PLANE_X = new Float32Array(MAX_SIDES);
const PLANE_Y = new Float32Array(MAX_SIDES);

/**
 * Colour families: [share, tone, red, blue, gloss]. Tone scales the stone's own
 * shade; red / blue are multipliers around 1 (the albedo stays tint-ready).
 */
const ROCKS = [
  [0.46, 1.0, 1.0, 1.0, 0], // quarry grey
  [0.22, 1.02, 1.025, 0.93, 0], // buff sandstone
  [0.14, 0.9, 0.965, 1.035, 0.05], // blue-grey
  [0.08, 0.74, 0.985, 1.02, 0.1], // dark basalt
  [0.07, 1.1, 1.005, 0.98, 0.16], // pale quartzite
  [0.03, 0.86, 1.06, 0.85, 0], // ironstone
];

function pickRock(u) {
  let acc = 0;
  for (let i = 0; i < ROCKS.length; i++) {
    acc += ROCKS[i][0];
    if (u < acc) return i;
  }
  return 0;
}

/** Unit directions for stone outlines: a table costs nothing, sixty thousand cosines do. */
const DIRS = 256;
const DIR_X = new Float32Array(DIRS);
const DIR_Y = new Float32Array(DIRS);
for (let i = 0; i < DIRS; i++) {
  DIR_X[i] = Math.cos((i / DIRS) * TWO_PI);
  DIR_Y[i] = Math.sin((i / DIRS) * TWO_PI);
}

/**
 * Stamp one stone, depth-tested: wherever it rises above what is already in
 * `height` it writes its height, its identity into `ident` (rock index + 1 in
 * the integer part, its own shade 0..0.999 in the fraction) and how far the
 * texel is from the rim into `inner` (0 at the rim, 1 on the top).
 * The outline is a convex polygon (half-planes) inside a circle that rounds its corners.
 * @param {Float32Array} height @param {Float32Array} ident @param {Float32Array} inner @param {number} S
 * @param {() => number} rng
 * @param {number} cx @param {number} cy centre in texels (may lie outside: it wraps)
 * @param {number} r radius in texels
 * @param {number} base height the stone sits at @param {number} rise how far its top stands above that
 * @param {boolean} round false = freshly crushed (few sides, flat facets), true = worn (many sides, domed)
 */
function stampStone(height, ident, inner, S, rng, cx, cy, r, base, rise, round) {
  const mask = S - 1;
  const sides = (round ? 7 : 5) + ((rng() * 3) | 0);
  const turn = rng() * DIRS;
  // Stones are rarely as wide as they are long: planes facing the long axis sit further out.
  const axis = (rng() * DIRS) | 0;
  const stretch = rng() * 0.55;
  let far = 0;
  for (let i = 0; i < sides; i++) {
    const a = (turn + ((i + (rng() - 0.5) * 0.7) / sides) * DIRS) & (DIRS - 1);
    const along = DIR_X[(a - axis) & (DIRS - 1)];
    const d = r * (round ? 0.84 + rng() * 0.16 : 0.68 + rng() * 0.32) * (1 + stretch * along * along);
    if (d > far) far = d;
    PLANE_X[i] = DIR_X[a] / d;
    PLANE_Y[i] = DIR_Y[a] / d;
  }
  const bound = far * 1.1;
  const inv2 = 1 / (bound * bound);
  // The top: two planes that fall away from a ridge through the middle.
  const f1 = (rng() * DIRS) | 0;
  const f2 = (f1 + 78 + rng() * 100) & (DIRS - 1);
  const slope = (round ? 0.4 : 1) / r;
  const s1 = (0.12 + rng() * 0.5) * slope;
  const s2 = (0.12 + rng() * 0.5) * slope;
  const f1x = DIR_X[f1] * s1;
  const f1y = DIR_Y[f1] * s1;
  const f2x = DIR_X[f2] * s2;
  const f2y = DIR_Y[f2] * s2;
  const bevel = 1 / (round ? 0.7 + rng() * 0.3 : 0.26 + rng() * 0.24);
  const code = pickRock(rng()) + 1 + Math.min(0.999, rng());
  const x0 = Math.ceil(cx - bound);
  const x1 = Math.floor(cx + bound);
  const y0 = Math.ceil(cy - bound);
  const y1 = Math.floor(cy + bound);
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = (y & mask) * S;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      let m = (dx * dx + dy * dy) * inv2;
      if (m >= 1) continue;
      for (let i = 0; i < sides; i++) {
        const t = dx * PLANE_X[i] + dy * PLANE_Y[i];
        if (t > m) {
          m = t;
          if (t >= 1) break;
        }
      }
      if (m >= 1) continue;
      // Quarter-round chamfer from the rim (m = 1) up to the top.
      let s = (1 - m) * bevel;
      s = s > 1 ? 1 : s * (2 - s);
      const p1 = dx * f1x + dy * f1y;
      const p2 = dx * f2x + dy * f2y;
      let roof = 1 - (p1 > p2 ? p1 : p2);
      roof = roof < 0.35 ? 0.35 : roof > 1.25 ? 1.25 : roof;
      const z = base + rise * s * roof;
      const p = row + (x & mask);
      if (z > height[p]) {
        height[p] = z;
        ident[p] = code;
        inner[p] = s;
      }
    }
  }
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // sizes below are texels of the 512 layout (this surface is half resolution)

  // The bed: pea gravel and fines. A cellular pattern puts a small pebble in every
  // cell (`pea` is the distance from its middle); the lumpy noise decides which of them
  // stand out of the sand and how far.
  const pea = tk.field();
  yield* tk.worley({ f1: pea }, { cells: 92, jitter: 1, seed: 1 });
  const lump = tk.field();
  yield* tk.fbm(lump, { freq: 23, octaves: 2, gain: 0.6, seed: 1 });
  const grit = tk.field();
  yield* tk.white(grit, { seed: 2 });
  // Where the yard is driven on the stones are pressed into the fines and the
  // dust is beaten off them; elsewhere they lie loose and dusty.
  const drift = tk.field();
  yield* tk.fbm(drift, { freq: 3, octaves: 3, gain: 0.55, seed: 3 });

  const height = tk.field();
  const ident = tk.field();
  const inner = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.31);
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const big = 0.5 + lump[p]; // about 0 .. 1: how much of a pebble this cell holds
      let dome = big * 1.5 - pea[p] * 2.6;
      dome = dome < 0 ? 0 : dome > 0.6 ? 0.6 : dome;
      inner[p] = dome * 1.6667;
      // The shade comes from an unrelated place in the noise, so neighbours differ.
      const shade = 0.5 + lump[(p + SHIFT) & wrap] * 0.9;
      ident[p] = dome > 0.03 ? 1 + (shade < 0 ? 0 : shade > 0.999 ? 0.999 : shade) : 0;
      height[p] = 0.07 + grit[p] * 0.03 + dome * (0.12 + big * 0.14);
    }
  }, 6);

  // Stones, layer by layer (the order does not matter for the result: every texel keeps
  // the highest stone). Each layer sits on a jittered grid so the cover is even.
  const layers = [
    // grid, radius, spread, base, baseSpread, rise, riseSpread, skip
    [54, 3.0, 2.8, 0.1, 0.22, 0.17, 0.15, 0.08],
    [16, 5.6, 3.2, 0.24, 0.2, 0.25, 0.16, 0.25],
  ];
  let stamped = 0;
  for (let l = 0; l < layers.length; l++) {
    const [grid, radius, spread, base, baseSpread, rise, riseSpread, skip] = layers[l];
    const rng = tk.rng(10 + l);
    const cell = S / grid;
    for (let j = 0; j < grid; j++) {
      for (let i = 0; i < grid; i++) {
        const x = (i + rng()) * cell;
        const y = (j + rng()) * cell;
        const size = rng();
        const lift = rng();
        const tall = rng();
        const round = rng() < 0.3;
        // Fewer and lower stones where wheels run.
        const packed = drift[(y & (S - 1)) * S + (x & (S - 1))];
        const press = packed > 0.1 ? (packed - 0.1) * 2 : 0;
        if (rng() < skip + press * 0.4) continue;
        const r = (radius + size * size * spread) * k;
        stampStone(height, ident, inner, S, rng, x, y, r, base + lift * baseSpread * (1 - press * 0.5), rise + tall * riseSpread + size * 0.05, round);
        if ((++stamped & 255) === 0) yield;
      }
    }
    yield;
  }

  const albedo = tk.rgba();
  const roughness = tk.field();
  const SHIFT2 = (S >> 2) * S + Math.round(S * 0.67);
  // Per-rock tables, so the loop reads plain floats.
  const rockTone = new Float32Array(ROCKS.length + 1);
  const rockRed = new Float32Array(ROCKS.length + 1);
  const rockBlue = new Float32Array(ROCKS.length + 1);
  const rockGloss = new Float32Array(ROCKS.length + 1);
  for (let i = 0; i < ROCKS.length; i++) {
    rockTone[i + 1] = ROCKS[i][1];
    rockRed[i + 1] = ROCKS[i][2];
    rockBlue[i + 1] = ROCKS[i][3];
    rockGloss[i + 1] = ROCKS[i][4];
  }
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const h = height[p];
      const code = ident[p];
      const g = grit[p] - 0.5;
      const d = drift[p];
      // A second, unrelated cloud layer for free: the bed noise read half a tile away.
      const mottle = lump[(p + SHIFT2) & wrap];
      // Low places are shaded by the stones around them and hold damp fines.
      let open = (h - 0.08) * 3.6;
      open = open < 0 ? 0 : open > 1 ? 1 : open;
      open = open * open * (3 - 2 * open);
      // Dust lies where nothing has driven for a while: paler, flatter colour, rougher.
      let dust = 0.45 - d * 1.6;
      dust = dust < 0 ? 0 : dust > 1 ? 1 : dust;
      let v;
      let red = 1;
      let blue = 1;
      let rough;
      if (code < 1) {
        // Bed of fines: sandy, a shade warmer than the stone, darker where it is packed and damp.
        v = 0.9 + mottle * 0.08 + g * 0.14 - (1 - dust) * 0.05;
        red = 1.012;
        blue = 0.955;
        rough = 0.96 + g * 0.06;
      } else {
        const rock = code | 0;
        const shade = code - rock;
        const top = inner[p];
        v = (0.86 + shade * 0.14) * rockTone[rock] + g * 0.06 + mottle * 0.08;
        // Speckle: mica and dark grains in every third stone.
        if (shade > 0.66 && (g > 0.38 || g < -0.4)) v += g * 0.2;
        red = rockRed[rock];
        blue = rockBlue[rock];
        // Dirt in the arris all round the stone, dust on its shoulders.
        v *= 0.84 + 0.16 * top;
        const film = dust * (0.25 + 0.45 * (1 - top));
        v += (0.9 - v) * film;
        red += (1.01 - red) * film;
        blue += (0.965 - blue) * film;
        rough = 0.86 - rockGloss[rock] - (shade * 7.3 - Math.floor(shade * 7.3)) * 0.2 * top + g * 0.06 + film * 0.2;
      }
      v *= 0.84 + 0.16 * open;
      const val = (v > 1 ? 1 : v) * 255;
      const o = p * 4;
      albedo[o] = val * red;
      albedo[o + 1] = val;
      albedo[o + 2] = val * blue;
      albedo[o + 3] = 255;
      height[p] = h + g * 0.014;
      roughness[p] = rough > 1 ? 1 : rough < 0.5 ? 0.5 : rough;
    }
  }, 30);

  return { albedo, height, roughness };
}
