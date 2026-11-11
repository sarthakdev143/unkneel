// Cloth for the town props: awnings, stall canopies, washing. Everything here
// goes into the double-sided, wind-swayed fabric surface (no shadow: CONTRACT
// 9.4), in two slots: `dyed` takes the per-instance variant colour (author it
// in white and greys), `plain` keeps its own vertex colour (undyed stripes,
// washing). Both slots share one material.

/** Variant colours of dyed cloth (the fabric surface bleaches them further). */
export const CLOTH_TINT = Object.freeze({
  red: 0x9c4234,
  blue: 0x3f6788,
  canvas: 0xc0b392,
  olive: 0x6c724a,
  tan: 0xa8946a,
});
/** Undyed cotton between the coloured stripes. */
export const CLOTH_CREAM = 0xcfc5aa;

/** @param {ReturnType<import('../toolkit.js').createPropKit>} kit */
export function clothSlots(kit) {
  return {
    dyed: kit.surface('fabric', { tinted: true, sway: true, doubleSided: true, shadow: false }),
    plain: kit.surface('fabric', { sway: true, doubleSided: true, shadow: false }),
  };
}

/**
 * A sheet of cloth cut into stripes that alternate between the dyed and the
 * plain slot. `at(u, v)` gives the point for u across the stripes and v along
 * them (0..1); the front of the cloth is du x dv. The fabric texture runs
 * continuously over all stripes, its folds along v.
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {{dyed: any, plain: any}} slots
 * @param {object} o
 * @param {number} o.stripes
 * @param {number} o.nv           quads along a stripe
 * @param {number} [o.nu]         quads across a stripe (default 1)
 * @param {(u: number, v: number) => number[]} o.at
 * @param {(u: number, v: number) => number} o.sway   wind weight, 0 pinned .. 1 free
 * @param {number} o.width  metres across all stripes @param {number} o.length  metres along them
 * @param {boolean} [o.dyedFirst]
 * @param {number[]} [o.uvShift]  texture offset in metres (keep two sheets of one cloth continuous)
 * @param {number} [o.fade]       0..1 how unevenly the stripes have kept their colour
 */
export function stripedCloth(kit, slots, o) {
  const rng = kit.rng;
  const nu = o.nu || 1;
  const shift = o.uvShift || [rng.range(0, 4), rng.range(0, 4)];
  const fade = o.fade ?? 0.08;
  for (let i = 0; i < o.stripes; i++) {
    const u0 = i / o.stripes;
    const du = 1 / o.stripes;
    const dyed = (i % 2 === 0) === (o.dyedFirst !== false);
    const slot = dyed ? slots.dyed : slots.plain;
    const k = 1 - rng.range(0, fade);
    const color = dyed ? kit.scale(0xffffff, k) : kit.scale(CLOTH_CREAM, 0.94 + (k - 1) * 0.6 + rng.range(0, 0.06));
    kit.sheet(slot, nu, o.nv, (a, b) => o.at(u0 + du * a, b), {
      color,
      sway: (a, b) => o.sway(u0 + du * a, b),
      uv: (a, b) => [((u0 + du * a) * o.width + shift[0]) / slot.tile, (b * o.length + shift[1]) / slot.tile],
    });
  }
}

/**
 * A rectangle of cloth hanging from a line: pinned along its top edge, the
 * free hem swaying, shallow vertical folds that deepen toward the hem.
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {any} slot
 * @param {object} o
 * @param {(t: number) => number[]} o.line  point on the line for t = 0..1 across the cloth's top edge
 * @param {number} o.drop       metres from the line to the hem
 * @param {number} o.color
 * @param {number} [o.nu] @param {number} [o.nv]
 * @param {number} [o.folds]    number of fold waves across the width
 * @param {number} [o.depth]    fold depth at the hem, metres
 * @param {number} [o.free]     wind weight at the hem
 * @param {number} [o.pinned]   wind weight along the top edge (the line itself moves a little)
 * @param {number} [o.flare]    how much the hem is wider (> 0) or narrower than the top edge, as a share
 * @param {number} [o.hem]      extra length of the hem at one side (-1..1 of 6 cm): a sheet hung askew
 */
export function hangingCloth(kit, slot, o) {
  const rng = kit.rng;
  const nu = o.nu || 3;
  const nv = o.nv || 3;
  const folds = o.folds ?? rng.range(1, 2.4);
  const depth = o.depth ?? 0.03;
  const phase = rng.range(0, Math.PI * 2);
  const free = o.free ?? 0.8;
  const pinned = o.pinned ?? 0;
  const flare = o.flare ?? 0;
  const hem = (o.hem ?? rng.range(-1, 1)) * 0.06;
  const a = o.line(0);
  const b = o.line(1);
  const width = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const shift = [rng.range(0, 4), rng.range(0, 4)];
  kit.sheet(slot, nu, nv, (u, v) => {
    const top = o.line(0.5 + (u - 0.5) * (1 + flare * v));
    const fold = Math.sin(u * Math.PI * 2 * folds + phase);
    // Folds deepen toward the hem, and the hem rides up a little where they stand out.
    return [top[0], top[1] - (o.drop + hem * (u - 0.5) - Math.abs(fold) * depth * 0.6 * v) * v, top[2] + fold * depth * v * (0.4 + 0.6 * v) * 1.4];
  }, {
    color: o.color,
    sway: (u, v) => pinned + (free - pinned) * Math.pow(v, 1.4),
    uv: (u, v) => [(u * width + shift[0]) / slot.tile, (v * o.drop + shift[1]) / slot.tile],
  });
}
