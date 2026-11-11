// Colours shared by prop builders, sRGB. Variant names are the ones used in
// shared/props.js; the paint values match the tint palettes of the painted and
// corrugated steel surfaces, so a "red" container and a "red" barrel agree.

export const PAINT = Object.freeze({
  red: 0x8b3a2e,
  blue: 0x2f5d7c,
  green: 0x3f6b4a,
  grey: 0x7c8288,
  white: 0xb8b4a8,
  yellow: 0xc29a2e,
  orange: 0xb5622a,
  olive: 0x5b6140,
  tan: 0xa58e63,
  rust: 0x7a4a30,
  canvas: 0xbfb49a,
});

/** Paint colour of a variant, or `fallback` when the variant names no colour. */
export function paintOf(variant, fallback = 0x7c8288) {
  return PAINT[variant] ?? fallback;
}

/** Raw and weathered timber. */
export const WOOD = Object.freeze({
  pine: 0xa48c64,
  pineDark: 0x7e6644,
  crate: 0x947a52,
  pallet: 0x857258,
  palletGrey: 0x74695c,
  plank: 0x8a6b48,
});

export const STEEL = Object.freeze({
  galvanised: 0x8d9296,
  dark: 0x4a4e52,
  band: 0x565a5e,
  rust: 0x7a4a30,
});

export const STENCIL = Object.freeze({
  white: 0xe8e4d8,
  black: 0x1c1c1c,
  yellow: 0xd8b23a,
});
