// Quarry (Bluestone)'s kit pack (kits/pack.js, tools/assets/kit/kits/quarry.json): one url per LOD of each file,
// spelled out so Vite emits every one as a hashed asset and nothing names them up front.
export const files = {
  geo: [new URL('./quarry/quarry-geo0.gzbin', import.meta.url).href, new URL('./quarry/quarry-geo1.gzbin', import.meta.url).href],
  color: [new URL('./quarry/quarry-color0.webp', import.meta.url).href, new URL('./quarry/quarry-color1.webp', import.meta.url).href],
  normal: [new URL('./quarry/quarry-normal0.webp', import.meta.url).href, new URL('./quarry/quarry-normal1.webp', import.meta.url).href],
  orm: [new URL('./quarry/quarry-orm0.webp', import.meta.url).href, new URL('./quarry/quarry-orm1.webp', import.meta.url).href],
};
