// HOW TO ADD A SURFACE
// ====================
// One file per surface: client/src/materials/surfaces/<surfaceId>.js, where
// <surfaceId> is an id of shared/materials.js (CONTRACT 13.4). The library
// picks the file up through a lazy glob: nothing else has to be edited. A
// surface without a file gets the generic generator of ../generic.js; a file
// that throws is reported and replaced by the generic generator as well.
// This file is the guide plus a complete worked example (exported below and
// run by tests/materials-toolkit.test.js, so the example cannot rot).
//
// A surface file has no imports. It exports two things:
//
//   export const meta = { ... };                 // static facts, read before anything is generated
//   export function* generate(tk, p) { ... }     // returns the maps; `tk` is the texture toolkit
//
// meta
// ----
//   tile            metres covered by one repeat (this is getTileSize()). Pick it so the texture
//                   has about 256 px/m: 4 m at res 1, 2 m at res 0.5. Bricks, boards and tiles need
//                   a tile that is a whole number of modules (brick: 3.6 m = 16 x 225 mm).
//   res             1 = QualityParams.textureSize (1024 on high), 0.5 = half. Default from
//                   ../generic.js SURFACE_DEFAULTS. Use 0.5 for surfaces without large features.
//   depth           metres between height 0 and height 1. The normal map is derived from the height
//                   field with this real depth, so its strength is right at any resolution.
//   normalStrength  artistic multiplier on top of that (1 - 2.5; fine relief needs help to read).
//   ormRes          size of the occlusion / roughness / metalness texture relative to the albedo:
//                   0.5 (default) or 1 when per-texel roughness is the look (asphalt aggregate).
//   metal           true when the surface has metallic parts: the `metalness` map is then baked.
//   coatMetal       0..1: tinted texels become this metallic when the TINT is grey (an unpainted
//                   sheet reads as bare metal, a coloured one as paint). See metal_corrugated.js.
//   ao, aoRadius    strength (default 1, 0 = off) and radius in metres (default 0.02) of the cavity
//                   occlusion derived from the height field when you return no `ao` map.
//   gain            brightness of the surface relative to its tint (default 1 = the surface averages
//                   exactly its tint colour). Only for a reason you can name: worn asphalt is
//                   lighter than its binder colour because of exposed aggregate and dust.
//   impact          optional 0xRRGGBB debris colour for getImpactColor().
//   material        optional extra THREE.MeshStandardMaterial parameters (transparent, opacity, ...).
//
// generate(tk, p)
// ---------------
// A generator function (function*). p = { id, size, tile, texel, meta }. It returns
//
//   { albedo, height?, roughness?, metalness?, ao? }
//
//   albedo     tk.rgba(): RGBA bytes, sRGB. See "tint" below for what the four channels mean.
//   height     tk.field() 0..1 (optional; without it the surface is flat)
//   roughness  tk.field() 0..1 or a number (default 0.8)
//   metalness  tk.field() 0..1 or a number (only read when meta.metal)
//   ao         tk.field() 0..1 (optional; overrides the automatic cavity occlusion)
//
// Fields are Float32Arrays of tk.size * tk.size, index = y * size + x, with ROW 0 AT THE BOTTOM
// (v = 0). On a wall +y is up, so "runs downward" means toward smaller y. Features that have a
// direction (planks, ribs, grain) should run along u: the environment maps u to world x or z.
// Everything wraps: the toolkit's operators are periodic, and your own loops must be too (index
// with `& (size - 1)`, give noise whole-number frequencies, and place a whole number of bricks).
//
// Tint: the albedo is "tint-ready". RGB is a NEUTRAL detail map (greys around 225 = sRGB 0.88,
// which is 0.75 in linear light) that the shader multiplies by the tint, normalised so the
// surface averages exactly its tint colour. Darker = dirt and shadow, lighter = wear; a slight
// colour cast is fine (warm stains). ALPHA IS A TINT MASK, not opacity: 255 = takes the tint,
// 0 = keeps its own absolute colour (mortar, rust scabs, bare steel, nail heads, lime bloom). Two
// ways to add a foreign colour, both shown in the example:
//   - a translucent STAIN (rust wash, damp, soot) filters the tint: multiply RGB, leave alpha;
//   - an OPAQUE layer of colour U with coverage w: the three lines of `overUntinted`. Do not just
//     lerp alpha: the neutral base would show through as a pale halo around every mark.
//
// Sliced operators and `yield`: warmup() must never block a frame for more than a few
// milliseconds, so every toolkit operator that touches all texels is SLICED: you call it with
// `yield*` and it hands control back between bands of rows.
//
//   yield* tk.fbm(dst, { freq, freqY, octaves, gain, lacunarity, seed, amp, bias, add, mode })
//   yield* tk.white(dst, { seed, amp, add })              per-texel noise 0..1
//   yield* tk.worley({ f1, edge, id }, { cells, jitter, seed })   cellular: stones, plates, pores
//   yield* tk.blur(dst, src, radius, iterations)          box blur(s)
//   yield* tk.highpass(dst, src, radius)                  src minus its blur: edges and cavities
//   yield* tk.warp(dst, src, wx, wy, amount)              domain warp
//   yield* tk.streak(dst, src, { length, variation })     smear toward -y: drips, rust runs
//   yield* tk.levels(f, inLo, inHi, outLo, outHi, gamma)  remap in place
//   yield* tk.tiles({ cell, u, v, edge }, { cols, rows, stagger | shift })   bricks, boards, tiles
//   yield* tk.bands((y0, y1) => { ...your loop over rows y0..y1... }, weight)
//
// Forgetting `yield*` is an error the job runner reports by name. Plain helpers (no yield*):
//
//   tk.field(fill)  tk.rgba()  tk.size  tk.tile  tk.texel  tk.px(metres)  tk.rng(salt)  tk.hash(x, y, salt)
//   tk.disc / tk.ellipse / tk.line / tk.crack   sparse wrap-aware marks; modes tk.BLEND.ADD|MAX|MIN|MIX
//   tk.sample(f, x, y)  tk.smoothstep  tk.clamp  tk.lerp  tk.rgb(hex)  tk.stats(f)
//   tk.wave(radians)   a table sine for per-texel loops (Math.sin costs as much as a noise octave)
//   tk.canvas.{available, create, wrapped, toField, toImageData}   Canvas 2D bridge (browser only)
//
// After a block of sparse drawing (thousands of discs) put a bare `yield;` so it is its own step.
//
// Speed. Budget: 120 ms of CPU for a 1024 surface, measured warm. What it costs at 1024 on a
// desktop core: fbm 2.3 ms per octave, white 2.5, worley 7 (14 with edge / id), blur 5 per
// iteration, tiles 4, streak 6, the bake that follows your generator 13. So: a dozen operator
// calls and ONE fused loop that writes albedo, height and roughness together. Rules of thumb:
//   - write that final loop as a tk.bands callback (plain closure: V8 optimises it; loops written
//     directly in the generator body run several times slower);
//   - precompute anything that depends only on x or only on y into small arrays first;
//   - need another noise layer? read a field you already have half a tile away
//     (`f[(p + SHIFT) & (N - 1)]`): it is uncorrelated and free;
//   - sizes in your code are texels of the 1024 layout: multiply them by k = tk.size / 1024 so the
//     512 version (low / medium quality) is the same picture.
// Albedo detail should live between a few millimetres and about half a metre. Large soft tone
// changes and anything unique (one big stain, a patch) repeat visibly every tile: keep them
// faint. The world shader adds the large-scale variation, grime and edge dirt on top.
//
// Looking at your work:
//   node client/src/materials/dev/dump.mjs <id> [--tint=<index|hex>] [--size=512]
//       writes .shots/materials/dump-<id>-tint-N.png in two seconds: albedo, a lit 2 x 2 tiling,
//       the normal map, 1:1 crops and the roughness / AO / metalness map; prints time and mean.
//   /dev/viewer.html?asset=material:<id>            wall, floor, cube and sphere in the game's light
//   ...asset=material:<id>:<tint>   material:world:<id>   material:tints:<id>   material:sheet:surfaces
//   node --test tests/materials-*.test.js           every surface must tile, stay in budget, keep
//                                                   a mean luminance of 0.55 - 0.9 and resolve
// Quality bar: it must read instantly as the real material from 1 m and from 20 m; albedo never
// near black or white; roughness variation is what sells it.

/** A worked example: sand-and-cement render with trowel marks, a hairline crack and rusty pin holes. */
export const meta = {
  tile: 4,
  res: 1,
  depth: 0.002,
  normalStrength: 1.8,
  ao: 0.6,
};

const RUST = [120, 70, 40];

/**
 * Lay the untinted colour (ur, ug, ub) over a texel with coverage w (0..1). `c` holds the
 * running r, g, b (0..255) and alpha (0..1) of the texel; alpha keeps only the tinted share.
 * In a hot loop write these three lines inline instead of calling a function.
 */
function overUntinted(c, ur, ug, ub, w) {
  const before = c.r + c.g + c.b;
  c.r += (ur - c.r) * w;
  c.g += (ug - c.g) * w;
  c.b += (ub - c.b) * w;
  c.a *= ((1 - w) * before) / (c.r + c.g + c.b || 1);
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const k = S / 1024; // marks below are sized for the 1024 layout
  const rng = tk.rng(1);

  // 1. Whole-field layers: sliced operators, called with yield*.
  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 5, octaves: 5, gain: 0.55, seed: 1 }); // about -0.6 .. 0.6
  const trowel = tk.field();
  yield* tk.fbm(trowel, { freq: 3, freqY: 24, octaves: 3, seed: 2 }); // streaks along u
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 }); // 0 .. 1 per texel

  // 2. Sparse marks: plain calls, then one bare yield.
  const marks = tk.field();
  tk.crack(marks, rng, { x: rng() * S, y: rng() * S, angle: rng() * 6.28, length: 500 * k, width: 1.1 * k, step: 9 * k, fork: 0.05 });
  const pins = tk.field();
  for (let i = 0; i < 40; i++) tk.disc(pins, rng() * S, rng() * S, (1 + rng() * 1.5) * k, 1, tk.BLEND.MAX, 1.5 * k);
  yield;
  // Rust weeps down the wall from every pin.
  const weep = tk.field();
  yield* tk.streak(weep, pins, { length: 60 * k, variation: 0.8 });

  // 3. One fused loop writes every output. It is a plain closure run in bands.
  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + (S >> 2); // a second, uncorrelated read of `cloud`
  const c = { r: 0, g: 0, b: 0, a: 1 };
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const n = cloud[p];
      const damp = cloud[(p + SHIFT) & (N - 1)];
      const grain = sand[p] - 0.5;
      const crack = marks[p];
      // Neutral, tint-ready tone around 0.88 (sRGB).
      const tone = 0.885 + n * 0.12 + trowel[p] * 0.04 + grain * 0.06 - (damp > 0.1 ? (damp - 0.1) * 0.25 : 0) - crack * 0.35;
      // The rust wash under each pin is a stain: it multiplies (and stays tinted) ...
      const wash = weep[p] * 0.8;
      c.r = tone * 255 * (1 - wash * 0.2);
      c.g = tone * 255 * (1 - wash * 0.5);
      c.b = tone * 255 * (1 - wash * 0.7);
      c.a = 1;
      // ... the pin itself is opaque rusty steel: untinted.
      overUntinted(c, RUST[0], RUST[1], RUST[2], pins[p]);
      const o = p * 4;
      albedo[o] = c.r;
      albedo[o + 1] = c.g;
      albedo[o + 2] = c.b;
      albedo[o + 3] = c.a * 255;
      height[p] = 0.6 + n * 0.2 + trowel[p] * 0.15 + grain * 0.15 - crack * 0.5 - pins[p] * 0.3;
      roughness[p] = Math.min(1, 0.85 + n * 0.12 - trowel[p] * 0.1 + crack * 0.1);
    }
  }, 30);

  return { albedo, height, roughness };
}
