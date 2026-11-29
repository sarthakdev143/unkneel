// Corrugated sheet: a PHOTO surface (CONTRACT 9.5, maps 2026-11-30). Its maps are the CC0 Poly Haven texture set "corrugated_iron_02"
// (https://polyhaven.com/a/corrugated_iron_02, licence: CC0, polyhaven.com/license), a 2.7 m tile, resampled by tools/assets/kit (kits/bluestone.json) to one set per
// preset size: colour (tint-ready: each channel over its own mean, so palette 0, the photo's mean, gives it
// back), the normal map at half that size and occlusion / roughness at a quarter. The library loads them in
// warmup() (library.js loadPhoto); generate() below is only the fallback where they cannot load (Node, a
// failed request): a plain mottled surface, tinted to the photo's mean.

export const meta = {
  // The generated fallback's size relative to the preset's (an eighth: the texture memory budget of
  // CONTRACT 9.5 counts every surface's fallback at once): the photos above are what is drawn.
  res: 0.125,
  tile: 2.7,
  photo: {
    512: [new URL('../photo/steel_corrugated-512-albedo.webp', import.meta.url).href, new URL('../photo/steel_corrugated-512-normal.webp', import.meta.url).href, new URL('../photo/steel_corrugated-512-orm.webp', import.meta.url).href],
    1024: [new URL('../photo/steel_corrugated-1024-albedo.webp', import.meta.url).href, new URL('../photo/steel_corrugated-1024-normal.webp', import.meta.url).href, new URL('../photo/steel_corrugated-1024-orm.webp', import.meta.url).href],
  },
};

export function* generate(tk) {
  const S = tk.size;
  const height = tk.field();
  yield* tk.fbm(height, { freq: 6, octaves: 5, gain: 0.55, seed: 1 });
  const stain = tk.field();
  yield* tk.fbm(stain, { freq: 2, octaves: 4, gain: 0.5, seed: 2 });
  const fine = tk.field();
  yield* tk.white(fine, { seed: 3 });
  const albedo = tk.rgba();
  const roughness = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S; p < y1 * S; p++) {
      const grain = fine[p] - 0.5;
      const v = (0.885 + height[p] * 0.1 + stain[p] * 0.05 + grain * 0.08) * 255;
      albedo[p * 4] = albedo[p * 4 + 1] = albedo[p * 4 + 2] = v;
      albedo[p * 4 + 3] = 255;
      roughness[p] = 0.78 + 0.18 * Math.min(1, Math.max(0, 0.5 + height[p] * 0.45 - stain[p] * 0.3 + grain * 0.3));
    }
  }, 14);
  return { albedo, height, roughness };
}
