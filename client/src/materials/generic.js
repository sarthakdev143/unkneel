// Catalogue defaults for every surface id, and the generic generator used for
// a surface that has no file in surfaces/ (or whose file failed to load). The
// generic look is deliberately modest: a believable, tileable material of the
// right family (mineral, granular, metal, wood, cloth, smooth), never an error
// and never a flat colour.

/**
 * `tile` = metres per repeat, `res` = share of QualityParams.textureSize.
 * 1024 px over 4 m (or 512 px over 2 m) is the 256 px/m target of CONTRACT 9.5.
 * A surface file overrides any of this through its own `meta`.
 * @type {Record<string, {tile: number, res: number, kind: string, metal?: boolean, impact?: number}>}
 */
export const SURFACE_DEFAULTS = Object.freeze({
  concrete: { tile: 4, res: 1, kind: 'mineral' },
  concrete_dark: { tile: 4, res: 1, kind: 'mineral' },
  asphalt: { tile: 4, res: 1, kind: 'granular' },
  dirt: { tile: 2, res: 0.5, kind: 'granular' },
  sand: { tile: 2, res: 0.5, kind: 'granular' },
  gravel: { tile: 2, res: 0.5, kind: 'granular' },
  brick: { tile: 3.6, res: 1, kind: 'mineral' },
  plaster: { tile: 4, res: 1, kind: 'mineral' },
  sandstone: { tile: 4, res: 1, kind: 'mineral' },
  metal_plate: { tile: 2, res: 0.5, kind: 'metal', metal: true },
  metal_corrugated: { tile: 4, res: 1, kind: 'metal', metal: true },
  metal_rust: { tile: 2, res: 0.5, kind: 'mineral' },
  wood_planks: { tile: 3, res: 1, kind: 'wood' },
  wood_crate: { tile: 2, res: 0.5, kind: 'wood' },
  tile: { tile: 2.4, res: 1, kind: 'smooth' },
  glass: { tile: 2, res: 0.5, kind: 'glass' },
  rubber: { tile: 1, res: 0.5, kind: 'smooth' },
  fabric: { tile: 1, res: 0.5, kind: 'cloth' },
  sandbag: { tile: 1, res: 0.5, kind: 'cloth' },
  painted_metal: { tile: 2, res: 0.5, kind: 'smooth' },
  // Photo surfaces: their files' meta sets the tile (the photo's own size); this is the fallback's.
  city_brick: { tile: 3, res: 1, kind: 'mineral' },
  city_asphalt: { tile: 3, res: 1, kind: 'granular' },
  city_pavement: { tile: 1.8, res: 1, kind: 'mineral' },
  city_concrete: { tile: 2.71, res: 1, kind: 'mineral' },
  granite: { tile: 3, res: 1, kind: 'mineral' },
  granite_block: { tile: 2, res: 1, kind: 'mineral' },
  quarry_ground: { tile: 2.5, res: 1, kind: 'granular' },
  quarry_gravel: { tile: 2.2, res: 1, kind: 'granular' },
  steel_plate: { tile: 2, res: 1, kind: 'metal', metal: true },
  steel_corrugated: { tile: 2.7, res: 1, kind: 'metal', metal: true },
});

const FALLBACK = SURFACE_DEFAULTS.concrete;

/** Looks per family: noise layout, relief depth in metres and the roughness range. */
const KINDS = {
  mineral: { freq: 5, freqY: 5, mottle: 0.16, speck: 0.07, depth: 0.0018, rough: [0.78, 0.96], metal: 0 },
  granular: { freq: 9, freqY: 9, mottle: 0.12, speck: 0.2, depth: 0.003, rough: [0.86, 1.0], metal: 0 },
  metal: { freq: 3, freqY: 24, mottle: 0.1, speck: 0.03, depth: 0.0004, rough: [0.32, 0.58], metal: 1 },
  wood: { freq: 2, freqY: 40, mottle: 0.3, speck: 0.04, depth: 0.0012, rough: [0.62, 0.86], metal: 0 },
  cloth: { freq: 6, freqY: 6, mottle: 0.1, speck: 0.05, depth: 0.0012, rough: [0.88, 1.0], metal: 0 },
  smooth: { freq: 4, freqY: 4, mottle: 0.07, speck: 0.02, depth: 0.0004, rough: [0.42, 0.62], metal: 0 },
  glass: { freq: 3, freqY: 3, mottle: 0.05, speck: 0.01, depth: 0.0001, rough: [0.06, 0.22], metal: 0 },
};

/**
 * The definition used when surfaces/<id>.js is absent.
 * @param {string} id
 * @returns {{meta: object, generate: (tk: any, p: any) => Generator, source: 'generic'}}
 */
export function genericSurface(id) {
  const base = SURFACE_DEFAULTS[id] || FALLBACK;
  const kind = KINDS[base.kind] || KINDS.mineral;
  const meta = { tile: base.tile, res: base.res, ormRes: 0.5, depth: kind.depth, normalStrength: 1.5, metal: kind.metal > 0, ao: 0.6 };

  function* generate(tk) {
    const S = tk.size;
    const height = tk.field();
    yield* tk.fbm(height, { freq: kind.freq, freqY: kind.freqY, octaves: 6, gain: 0.55, seed: 1 });
    const stain = tk.field();
    yield* tk.fbm(stain, { freq: 2, octaves: 4, gain: 0.5, seed: 2 });
    const fine = tk.field();
    yield* tk.white(fine, { seed: 3 });
    yield* tk.blur(fine, fine, 1, 1);

    // Cloth gets a visible weave on top of the noise: threads 5 mm apart.
    const threads = base.kind === 'cloth' ? Math.max(8, Math.round(tk.tile / 0.005 / 2) * 2) : 0;
    const albedo = tk.rgba();
    const roughness = tk.field();
    const [r0, r1] = kind.rough;
    yield* tk.bands((y0, y1) => {
      for (let y = y0; y < y1; y++) {
        const wy = threads ? Math.sin(((y + 0.5) / S) * threads * Math.PI * 2) : 0;
        for (let x = 0; x < S; x++) {
          const p = y * S + x;
          let h = height[p];
          if (threads) {
            const wx = Math.sin(((x + 0.5) / S) * threads * Math.PI * 2);
            h = h * 0.35 + wx * wy * 0.5;
          }
          const grain = fine[p] - 0.5;
          const tone = 0.885 + h * kind.mottle * 0.75 + stain[p] * 0.05 + grain * kind.speck * 1.4;
          const v = tone * 255;
          const o = p * 4;
          albedo[o] = v;
          albedo[o + 1] = v;
          albedo[o + 2] = v;
          albedo[o + 3] = 255;
          const t = 0.5 + h * 0.45 - stain[p] * 0.3 + grain * 0.3;
          roughness[p] = r0 + (r1 - r0) * (t < 0 ? 0 : t > 1 ? 1 : t);
          height[p] = 0.5 + h * 0.4 + grain * (threads ? 0.1 : 0.25);
        }
      }
    }, 14);
    return { albedo, height, roughness, metalness: kind.metal };
  }

  return { meta, generate, source: 'generic' };
}
