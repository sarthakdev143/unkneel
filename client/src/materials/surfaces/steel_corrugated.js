// Corrugated sheet: a PHOTO surface (CONTRACT 9.5, maps 2026-11-30). Its maps are the CC0 Poly Haven texture set "corrugated_iron_02"
// (https://polyhaven.com/a/corrugated_iron_02, licence: CC0, polyhaven.com/license), a 2.7 m tile, resampled by tools/assets/kit (kits/bluestone.json) to one set per
// preset size: colour (tint-ready: each channel over its own mean, so palette 0, the photo's mean, gives it
// back), the normal map at half that size and occlusion / roughness at a quarter. The library loads them in
// warmup() (library.js loadPhoto); generate() below is only the fallback where they cannot load (Node, a
// failed request): a flat surface of the same mean (palette 0 on the neutral grey).

export const meta = {
  tile: 2.7,
  res: 1,
  photo: {
    512: [new URL('../photo/steel_corrugated-512-albedo.webp', import.meta.url).href, new URL('../photo/steel_corrugated-512-normal.webp', import.meta.url).href, new URL('../photo/steel_corrugated-512-orm.webp', import.meta.url).href],
    1024: [new URL('../photo/steel_corrugated-1024-albedo.webp', import.meta.url).href, new URL('../photo/steel_corrugated-1024-normal.webp', import.meta.url).href, new URL('../photo/steel_corrugated-1024-orm.webp', import.meta.url).href],
  },
};

export function* generate(tk) {
  const albedo = tk.rgba();
  for (let i = 0; i < albedo.length; i += 4) {
    albedo[i] = albedo[i + 1] = albedo[i + 2] = 188;
    albedo[i + 3] = 255;
  }
  return { albedo, roughness: 0.85 };
}
