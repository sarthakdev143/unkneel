// Cordon's kit pack (kits/pack.js, tools/assets/kit/kits/cordon.json): one url per LOD of each file,
// spelled out so Vite emits every one as a hashed asset and nothing names them up front.
export const files = {
  geo: [new URL('./cordon/cordon-geo0.gzbin', import.meta.url).href, new URL('./cordon/cordon-geo1.gzbin', import.meta.url).href],
  color: [new URL('./cordon/cordon-color0.webp', import.meta.url).href, new URL('./cordon/cordon-color1.webp', import.meta.url).href],
  normal: [new URL('./cordon/cordon-normal0.webp', import.meta.url).href, new URL('./cordon/cordon-normal1.webp', import.meta.url).href],
  orm: [new URL('./cordon/cordon-orm0.webp', import.meta.url).href, new URL('./cordon/cordon-orm1.webp', import.meta.url).href],
};
