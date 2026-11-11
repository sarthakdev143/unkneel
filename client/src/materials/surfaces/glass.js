// Window glass that nobody has cleaned for years. The pane itself is almost
// invisible; what you see is what sits on it: a film of dust that is thicker in
// some places than others, channels where rain ran down through it and left
// its dirt along both banks, faint arcs where somebody once wiped it with a sleeve,
// rings of scale from dried drops, greasy smudges that only show in the
// reflection, fly specks and fine scratches. Old sheet glass is never flat
// either: reflections wobble across it.
//
// Tint mask: the glass body takes the tint; dust and dirt keep their own colour.
//
// Transparency. Surface materials are MeshStandardMaterials, and alpha in the
// albedo is the tint mask, so the library can only give a pane one uniform
// opacity (`material.opacity` below: that is what a clone, or a library that
// drops the hook, renders with). Dirty glass needs more: the film hides what is
// behind it while the clean glass does not, and a reflection is light added on
// top, not coverage. `glassCompile` adds exactly that, as a wrapper around the
// library's own shader hook, and steps aside when the shader is not the one it knows.

/**
 * Per-fragment coverage, placed just before three writes the fragment. The
 * roughness map doubles as the film mask (dust is what makes glass rough).
 *   block      = how much of the far side is lost: next to nothing through clean
 *                glass (half the material's opacity), at most 0.7 under thick dust,
 *                because a film of dust dims what is behind it but does not hide it
 *   scatter    = how much of the lit film you see on top: a sunlit pane goes milky,
 *                the same pane seen from the shaded side is only a grey veil
 *   reflection = a pane has two faces, so clean glass mirrors about twice what one
 *                dielectric surface does; at a grazing angle it stops being a window
 *   highlight  = a reflection brighter than the coverage is shown in full
 */
const GLASS_FRAGMENT = /* glsl */ `
#ifndef OPAQUE
	{
		float blFilm = clamp( ( roughnessFactor - 0.1 ) * 1.3, 0.0, 1.0 );
		float blClear = diffuseColor.a * 0.5;
		float blBlock = mix( blClear, 0.7, blFilm );
		float blScatter = mix( blClear, 1.0, blFilm );
		float blNv = clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 );
		float blMirror = ( 0.08 + 0.92 * pow( 1.0 - blNv, 5.0 ) ) * ( 1.0 - blFilm );
		vec3 blShine = totalSpecular * ( 1.9 - 0.9 * blFilm );
		float blGlint = max( blShine.r, max( blShine.g, blShine.b ) );
		float blAlpha = clamp( max( blBlock + ( 1.0 - blBlock ) * blMirror, blGlint ), 0.0, 1.0 );
		outgoingLight = ( totalDiffuse * blScatter + blShine + totalEmissiveRadiance ) / max( blAlpha, 0.001 );
		diffuseColor.a = blAlpha;
	}
#endif
`;
const GLASS_HOOK = '#include <opaque_fragment>';
const GLASS_NEEDS = ['roughnessFactor', 'totalSpecular', 'totalDiffuse', 'totalEmissiveRadiance', 'outgoingLight', 'vViewPosition'];

/** Runs as the material's onBeforeCompile (`this` = the material): the library's hook first, then the coverage block. */
function glassCompile(shader, renderer) {
  const inherited = Object.getPrototypeOf(this).onBeforeCompile;
  if (typeof inherited === 'function') inherited.call(this, shader, renderer);
  const source = shader && shader.fragmentShader;
  if (typeof source !== 'string' || !source.includes(GLASS_HOOK) || !GLASS_NEEDS.every((name) => source.includes(name))) return;
  shader.fragmentShader = source.replace(GLASS_HOOK, `${GLASS_FRAGMENT}${GLASS_HOOK}`);
}

/** The program differs from other surfaces with the same features, so its cache key must too. */
function glassProgramKey() {
  const inherited = Object.getPrototypeOf(this).customProgramCacheKey;
  return `${typeof inherited === 'function' ? inherited.call(this) : ''}:glass-coverage`;
}

export const meta = {
  tile: 2, // 512 px over 2 m on high: the marks are soft, the reflection carries the detail
  res: 0.5,
  ormRes: 1, // the roughness map is the film mask: it needs every texel
  depth: 0.004, // nominal: the waviness of drawn sheet glass, exaggerated so a reflection visibly bends
  normalStrength: 1,
  ao: 0,
  // The body of the glass scatters next to nothing; its tint shows as a faint cast, not as paint.
  gain: 0.5,
  impact: 0xdfe9ea,
  material: {
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    onBeforeCompile: glassCompile,
    customProgramCacheKey: glassProgramKey,
  },
};

/** Settled dust, sRGB. Absolute: it is not tinted. */
const DUST = [194, 186, 170];
const GRIME = [96, 86, 70];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const mask = S - 1;
  const k = S / 512; // marks are sized in texels of the 512 layout (3.9 mm each)
  const rng = tk.rng(1);

  // How thick the film is, the vertical grain rain gives it, the waviness of the sheet, grit.
  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 3, octaves: 4, gain: 0.55, seed: 1 });
  // Rain combs the film vertically: two profiles across the pane (one value per column,
  // about -1..1), and the fused loop fades from one to the other down the pane.
  const comb = (salt) => {
    const tab = new Float32Array(S);
    const r = tk.rng(salt);
    for (const [cells, amp] of [[Math.min(56, S >> 2), 0.7], [Math.min(112, S >> 2), 0.45]]) {
      const v = new Float32Array(cells);
      for (let i = 0; i < cells; i++) v[i] = r() * 2 - 1;
      for (let x = 0; x < S; x++) {
        const g = ((x + 0.5) * cells) / S;
        const i0 = Math.floor(g);
        const t = g - i0;
        tab[x] += amp * (v[i0 % cells] + (v[(i0 + 1) % cells] - v[i0 % cells]) * t * t * (3 - 2 * t));
      }
    }
    return tab;
  };
  const combA = comb(21);
  const combB = comb(22);
  const wave = tk.field();
  yield* tk.fbm(wave, { freq: 3, freqY: 5, octaves: 2, gain: 0.4, seed: 3 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 4 });

  // Where rain ran. Broad channels that the water washed half clean, and thin
  // tear stains where a dirty drop dried on its way down.
  const seeds = tk.field();
  const washes = Math.round(18 * k * k) + 4;
  for (let i = 0; i < washes; i++) {
    const r = (2.5 + rng() * rng() * 6) * k;
    tk.ellipse(seeds, rng() * S, rng() * S, r, r * (1.2 + rng()), 0, 0.4 + rng() * 0.6, tk.BLEND.MAX, 1);
  }
  const tears = tk.field();
  const tearCount = Math.round(22 * k * k) + 4;
  for (let i = 0; i < tearCount; i++) tk.disc(tears, rng() * S, rng() * S, (0.8 + rng() * 1.1) * k, 0.35 + rng() * 0.65, tk.BLEND.MAX, 1.2 * k);
  yield;
  const run = tk.field();
  yield* tk.streak(run, seeds, { length: 260 * k, variation: 0.7, seed: 5 });
  yield* tk.blur(run, run, 1.5 * k, 1);
  const tear = tk.field();
  yield* tk.streak(tear, tears, { length: 120 * k, variation: 0.9, seed: 6 });

  // A sleeve or a rag dragged across the dust: broad arcs, cleaner inside, with the
  // dust it pushed aside left as fine lines along the stroke.
  const wipe = tk.field();
  const mark = tk.field();
  const wipeRng = tk.rng(6);
  for (let i = 0; i < 3; i++) {
    const radius = (150 + wipeRng() * 260) * k;
    const cx = wipeRng() * S;
    const cy = wipeRng() * S;
    const mid = wipeRng() * Math.PI * 2;
    const span = 0.5 + wipeRng() * 0.7;
    const width = (30 + wipeRng() * 44) * k;
    const strength = 0.3 + wipeRng() * 0.35;
    const steps = Math.max(4, Math.round((radius * span) / (14 * k)));
    for (let lane = -3; lane <= 3; lane++) {
      // lane 0 is the stroke itself; the others are the lines of residue inside and beside it.
      const rr = radius + (lane * width) / 6 + (lane ? (wipeRng() - 0.5) * 3 * k : 0);
      let px = cx + Math.cos(mid - span / 2) * rr;
      let py = cy + Math.sin(mid - span / 2) * rr;
      for (let j = 1; j <= steps; j++) {
        const a = mid - span / 2 + (span * j) / steps;
        const nx = cx + Math.cos(a) * rr;
        const ny = cy + Math.sin(a) * rr;
        const fade = Math.sin((Math.PI * (j - 0.5)) / steps);
        if (lane === 0) tk.line(wipe, px, py, nx, ny, width, strength * (0.35 + 0.65 * fade), tk.BLEND.MAX);
        else if (wipeRng() < 0.8) tk.line(mark, px, py, nx, ny, (0.8 + wipeRng() * 0.7) * k, (Math.abs(lane) === 3 ? 0.55 : 0.28) * strength * fade, tk.BLEND.MAX);
        px = nx;
        py = ny;
      }
    }
    yield;
  }
  yield* tk.blur(wipe, wipe, 6 * k, 1);

  // Dried drops (a ring of scale), fly specks, fine scratches, and greasy smudges.
  const ring = tk.field();
  const drops = Math.round(46 * k * k);
  for (let i = 0; i < drops; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = (1.4 + rng() * rng() * 5.5) * k;
    const v = 0.2 + rng() * 0.5;
    tk.disc(ring, x, y, r, v, tk.BLEND.MAX, 1.2 * k);
    if (r > 2.4 * k) tk.disc(ring, x, y, r - 1.3 * k, v * 0.25, tk.BLEND.MIX, 1.2 * k);
  }
  const speck = tk.field();
  const specks = Math.round(70 * k * k);
  for (let i = 0; i < specks; i++) tk.disc(speck, rng() * S, rng() * S, (0.5 + rng() * rng() * 1.5) * k, 0.6 + rng() * 0.4, tk.BLEND.MAX, 0.9);
  const scratches = Math.round(26 * k * k);
  for (let i = 0; i < scratches; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * Math.PI * 2;
    const len = (20 + rng() * rng() * 150) * k;
    const bend = (rng() - 0.5) * 0.5;
    tk.line(mark, x, y, x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5, 0.9 * k, 0.25 + rng() * 0.3, tk.BLEND.MAX);
    tk.line(mark, x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5, x + Math.cos(a + bend) * len, y + Math.sin(a + bend) * len, 0.9 * k, 0.2 + rng() * 0.25, tk.BLEND.MAX);
  }
  const smudge = tk.field();
  for (let i = 0; i < 9; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const n = 2 + Math.floor(rng() * 4);
    for (let j = 0; j < n; j++) {
      const r = (7 + rng() * 12) * k;
      tk.ellipse(smudge, x + (rng() - 0.5) * 40 * k, y + (rng() - 0.5) * 26 * k, r * (1 + rng() * 0.6), r, rng() * Math.PI, 0.3 + rng() * 0.5, tk.BLEND.MAX, 1);
    }
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = Math.round(S * 0.27) * S + Math.round(S * 0.61);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const row = y * S;
      for (let x = 0; x < S; x++) {
        const p = row + x;
        const c = cloud[p];
        const far = cloud[(p + SHIFT) & wrap];
        const s = sand[p] - 0.5;
        const grit = (sand[p] + sand[(p + 1) & wrap] + sand[(p + S) & wrap]) * 0.3333 - 0.5;
        const channel = run[p];
        // Both banks of a channel hold a little of the dirt the water carried out of it.
        const slope = run[row + ((x + 2) & mask)] - run[row + ((x - 2) & mask)];
        const bank = (slope < 0 ? -slope : slope) * (1 - channel) * 0.5;
        const stain = tear[p];
        const wiped = wipe[p];
        const m = mark[p];
        const dot = speck[p];

        // The film: uneven, combed vertically by rain, thinned by wiping, washed out of the channels.
        let blend = 0.5 + cloud[(p + SHIFT2) & wrap] * 2;
        blend = blend < 0 ? 0 : blend > 1 ? 1 : blend;
        const rain = combA[x] * blend + combB[x] * (1 - blend);
        let dust = 0.47 + c * 0.85 + rain * (0.24 + far * 0.3) + grit * 0.16;
        dust = dust < 0.08 ? 0.08 : dust > 0.9 ? 0.9 : dust;
        dust *= (1 - wiped * 0.82) * (1 - channel * 0.7);
        dust += bank + stain * 0.4 + ring[p] * 0.4 + m * 0.3;
        dust = dust < 0 ? 0 : dust > 1 ? 1 : dust;
        // Thick dust has soaked up damp and soot: it is darker and browner than a light dusting.
        const dirty = dust * dust * (0.5 + far) + stain * 0.8;
        const tone = 0.96 + s * 0.12 - (dirty < 0 ? 0 : dirty > 1 ? 1 : dirty) * 0.32;

        // Glass body: neutral, tinted by the shader. Dust, then specks, go over it untinted.
        let r = 226 + c * 6;
        let g = r;
        let b = r;
        let sum = r + g + b;
        r += (DUST[0] * tone - r) * dust;
        g += (DUST[1] * tone - g) * dust;
        b += (DUST[2] * tone - b) * dust;
        let a = ((1 - dust) * sum) / (r + g + b);
        if (dot > 0) {
          sum = r + g + b;
          r += (GRIME[0] - r) * dot;
          g += (GRIME[1] - g) * dot;
          b += (GRIME[2] - b) * dot;
          a *= ((1 - dot) * sum) / (r + g + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = a * 255;

        // The sheet is wavy; dust and scale stand a hair proud of it, and per-texel grit dithers the 8-bit normal.
        height[p] = 0.5 + wave[p] * 0.42 + dust * 0.012 + ring[p] * 0.01 + s * 0.004 - m * 0.006;
        const rough = 0.085 + dust * 0.8 + smudge[p] * (0.16 + grit * 0.1) + m * 0.2 + dot * 0.6 + s * 0.02;
        roughness[p] = rough < 0.07 ? 0.07 : rough > 0.96 ? 0.96 : rough;
      }
    }
  }, 40);

  return { albedo, height, roughness };
}
