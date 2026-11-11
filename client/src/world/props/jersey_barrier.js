// Precast concrete road barrier (3.0 x 0.82 x 0.6 m): the classic profile with
// a flared base, standing on three feet with two lifting slots between them,
// chamfered top, a grouted joint key at each end and a painted asset number.

import { STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.2, ground: 0.3, groundHeight: 0.3, mottle: 0.07 } };

const L = 3.0;
const FOOT = 0.075;
/** Cross-section above the feet, counter-clockwise: (across, height). */
const PROFILE = [
  [-0.3, FOOT],
  [0.3, FOOT],
  [0.3, 0.2],
  [0.165, 0.34],
  [0.092, 0.785],
  [0.068, 0.82],
  [-0.068, 0.82],
  [-0.092, 0.785],
  [-0.165, 0.34],
  [-0.3, 0.2],
];

export function build(kit) {
  const rng = kit.rng;
  const concrete = kit.surface('concrete');
  // One casting, one tone (the palette's darker concrete: these have stood by the road for years).
  const cast = kit.vary(0x8f8e88, 0.05);
  const tone = () => cast;
  // Body in three castings' worth of length so the weathering varies along it.
  const cuts = [-L / 2, -0.52, 0.5, L / 2];
  for (let i = 0; i < 3; i++) {
    const len = cuts[i + 1] - cuts[i];
    kit.extrude(concrete, [(cuts[i] + cuts[i + 1]) / 2, 0, 0], PROFILE, len, { axis: 'x', crease: 28, color: tone(), caps: i === 0 ? 'back' : i === 2 ? 'front' : false });
  }
  // Feet: the slots between them are open right through.
  for (const [x, len] of [[-1.2, 0.6], [0, 0.8], [1.2, 0.6]]) kit.box(concrete, [x, FOOT / 2, 0], [len, FOOT, 0.6], { faces: 'px nx pz nz', color: kit.scale(cast, 0.92) });
  kit.box(concrete, [0, FOOT + 0.002, 0], [L - 0.02, 0.004, 0.58], { faces: 'ny', color: 0x55534e, occlude: false });

  // Joint key: a recessed vertical groove in each end face.
  for (const s of [-1, 1]) kit.box(concrete, [s * (L / 2 - 0.004), 0.42, 0], [0.01, 0.52, 0.07], { faces: s > 0 ? 'px' : 'nx', color: 0x5d5b56, occlude: false });

  // Chips knocked out of the top arris and the base: small dark wedges.
  for (let i = 0; i < 7; i++) {
    const x = rng.range(-1.4, 1.4);
    const s = rng.sign();
    const top = rng.chance(0.55);
    const size = rng.range(0.04, 0.1);
    if (top) kit.box(concrete, [x, 0.806, s * 0.079], [size, 0.03, 0.03], { rot: [s * 0.9, 0, 0], faces: 'py pz nz', color: kit.scale(cast, 1.12), occlude: false });
    else kit.box(concrete, [x, 0.2, s * 0.297], [size * 1.4, 0.035, 0.02], { rot: [s * -0.4, 0, 0], faces: 'py pz nz', color: kit.scale(cast, 1.12), occlude: false });
  }

  // Asset number on both faces, weeping stains under the top.
  const id = (inst) => `K-${100 + (inst.seed % 900)}`;
  for (const s of [-1, 1]) {
    // The upper face leans back 9.3 degrees.
    const n = [0, 0.162, s * 0.987];
    kit.label(id, { at: [s * 0.9, 0.6, s * 0.1236], normal: n, height: 0.1, color: STENCIL.black, opacity: 0.7 });
    kit.mark('water_stain', { at: [rng.range(-1.1, 1.1), 0.6, s * 0.1236], normal: n, size: [0.36, 0.42], opacity: 0.55 });
    kit.mark('grime', { at: [0, 0.14, s * 0.3015], normal: [0, 0, s], size: [L - 0.1, 0.13], opacity: 0.7 });
  }
}
