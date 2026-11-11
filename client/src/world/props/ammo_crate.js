// Steel ammunition can (0.9 x 0.4 x 0.45 m): pressed body on two skid rails,
// a lipped lid on back hinges held by two toggle latches at the front (+Z),
// stiffening ribs pressed into the long sides and the lid, a rope becket in
// two eyes on each end, yellow stencilled contents and lot lines. One model
// for both paint variants.

import { PAINT, STEEL, STENCIL } from './lib/palette.js';
import { ropeMaterial } from './mooring_bollard.js';

export const meta = {
  variantTint: { olive: PAINT.olive, tan: PAINT.tan },
  shading: { ao: 0.6, radius: 0.1, ground: 0.34, groundHeight: 0.12, mottle: 0.07 },
};

/** Half length and half depth of the pressed body (the ribs, latches and beckets reach the collision faces). */
const HX = 0.436;
const HZ = 0.214;
const SEAM = 0.316;
const TOP = 0.4;

export function build(kit) {
  const rng = kit.rng;
  const body = kit.surface('painted_metal', { tinted: true });
  const steel = kit.finish('steel_worn');
  const rope = kit.custom(ropeMaterial(0.0085), 'rope:becket');
  const white = 0xffffff;
  const shade = (k) => kit.scale(white, k);

  // Skid rails, body, the dark seam under the lid, lid with its lip.
  for (const z of [-0.14, 0.14]) kit.box(body, [0, 0.008, z], [HX * 2 - 0.06, 0.016, 0.05], { faces: 'px nx pz nz', color: shade(0.7) });
  kit.box(body, [0, (0.014 + SEAM) / 2, 0], [HX * 2, SEAM - 0.014, HZ * 2], { bevel: 0.009, color: white });
  kit.box(body, [0, SEAM + 0.003, 0], [HX * 2 - 0.012, 0.012, HZ * 2 - 0.012], { faces: 'px nx pz nz', color: 0x24241f, occlude: false });
  kit.box(body, [0, (SEAM + 0.008 + TOP - 0.006) / 2, 0], [HX * 2 + 0.014, TOP - SEAM - 0.014, HZ * 2 + 0.014], { bevel: 0.008, color: shade(0.97) });

  // Pressed ribs: two along each long side, a raised panel on the lid.
  for (const s of [-1, 1]) {
    for (const y of [0.1, 0.225]) kit.box(body, [0, y, s * (HZ + 0.003)], [0.64, 0.034, 0.012], { bevel: 0.0055, faces: `${s > 0 ? 'pz' : 'nz'} px nx py ny`, color: shade(1.04) });
  }
  kit.box(body, [0, TOP - 0.004, 0], [0.7, 0.012, 0.3], { bevel: 0.0055, faces: 'py px nx pz nz', color: shade(1.03) });

  // Toggle latches on the front: keeper on the lid, lever and wire bail across the seam, base on the body.
  for (const x of [-0.27, 0.27]) {
    const z = HZ + 0.001;
    kit.box(steel, [x, SEAM + 0.05, z + 0.011], [0.05, 0.02, 0.012], { faces: 'pz px nx py ny', color: STEEL.dark });
    kit.box(steel, [x, SEAM - 0.05, z + 0.003], [0.056, 0.07, 0.006], { faces: 'pz px nx py ny', color: STEEL.galvanised });
    kit.box(steel, [x, SEAM - 0.028, z + 0.008], [0.03, 0.092, 0.006], { faces: 'pz px nx py ny', color: kit.vary(STEEL.galvanised, 0.08), rot: [0.07, 0, 0] });
    kit.tube(steel, [[x - 0.022, SEAM - 0.012, z + 0.006], [x - 0.022, SEAM + 0.058, z + 0.014], [x + 0.022, SEAM + 0.058, z + 0.014], [x + 0.022, SEAM - 0.012, z + 0.006]], 0.0028, { segs: 3, caps: false, color: STEEL.band });
  }
  // Hinges on the back.
  for (const x of [-0.27, 0.27]) {
    const z = -(HZ + 0.001);
    kit.box(steel, [x, SEAM - 0.022, z - 0.002], [0.07, 0.042, 0.004], { faces: 'nz px nx py ny', color: STEEL.band });
    kit.box(steel, [x, SEAM + 0.036, z - 0.009], [0.07, 0.036, 0.004], { faces: 'nz px nx py ny', color: STEEL.band });
    kit.cylinder(steel, [x - 0.036, SEAM + 0.008, z - 0.008], 0.007, 0.072, { axis: 'x', segs: 5, color: STEEL.dark });
  }

  // Rope beckets: two welded eyes on each end and a short length of manila between them.
  for (const s of [-1, 1]) {
    const x = s * (HX + 0.001);
    for (const z of [-0.105, 0.105]) kit.box(steel, [x + s * 0.007, 0.25, z], [0.014, 0.04, 0.036], { faces: `${s > 0 ? 'px' : 'nx'} py ny pz nz`, color: STEEL.dark });
    const loop = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const sag = Math.sin(t * Math.PI);
      loop.push([x + s * (0.008 + 0.006 * sag), 0.243 - 0.085 * sag, -0.105 + 0.21 * t]);
    }
    kit.tube(rope, loop, 0.0085, { segs: 5, color: kit.vary(0xa39478, 0.08) });
  }

  // Contents and lot, front and back; a scrape of rust off one latch.
  const plane = HZ + 0.0015;
  for (const s of [-1, 1]) {
    kit.label((inst) => `CTG ${inst.seed % 2 ? 'BALL' : 'LINK'}  ${[420, 600, 840, 1000][(inst.seed >>> 3) % 4]} RDS`, { at: [0, 0.1625, s * plane], normal: [0, 0, s], height: 0.062, maxWidth: 0.6, color: STENCIL.yellow, opacity: 0.85 });
    kit.label((inst) => `LOT KV-${1000 + ((inst.seed >>> 5) % 8999)}`, { at: [s * -0.16, 0.046, s * plane], normal: [0, 0, s], height: 0.04, color: STENCIL.yellow, opacity: 0.75 });
  }
  kit.label((inst) => `${14 + (inst.seed % 9)} KG`, { at: [0.22, TOP + 0.003, 0.06], normal: [0, 1, 0], up: [0, 0, -1], height: 0.045, color: STENCIL.yellow, opacity: 0.7 });
  kit.mark('rust_streak', { at: [rng.pick([-0.27, 0.27]) + 0.04, 0.2, plane], normal: [0, 0, 1], size: [0.04, 0.16], opacity: 0.5 });
}
