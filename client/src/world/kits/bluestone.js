// Bluestone's kit pack (kits/pack.js, tools/assets/kit/kits/bluestone.json): one url per LOD of each file,
// spelled out so Vite emits every one as a hashed asset and nothing names them up front.
export const files = {
  geo: [new URL('./bluestone/bluestone-geo0.gzbin', import.meta.url).href, new URL('./bluestone/bluestone-geo1.gzbin', import.meta.url).href],
  color: [new URL('./bluestone/bluestone-color0.webp', import.meta.url).href, new URL('./bluestone/bluestone-color1.webp', import.meta.url).href],
  normal: [new URL('./bluestone/bluestone-normal0.webp', import.meta.url).href, new URL('./bluestone/bluestone-normal1.webp', import.meta.url).href],
  orm: [new URL('./bluestone/bluestone-orm0.webp', import.meta.url).href, new URL('./bluestone/bluestone-orm1.webp', import.meta.url).href],
};
