// Four worn truck tyres stacked (0.8 x 0.9 x 0.8 m), each a little off the one
// below and turned as it fell. The tread is the rubber surface's own pattern;
// the carcasses give it the square shoulders and bulging sidewalls of a light
// truck tyre. Only the top tyre has its upper sidewall and bead; the bore
// below is a dark well. A chalked scrap mark on the top sidewall.

import { STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.75, radius: 0.12, ground: 0.3, groundHeight: 0.16, mottle: 0.12, bleach: 0.12 } };

const H = 0.224;
/** Radius over the tread; the bead seat. */
const R0 = 0.386;
const BEAD = 0.214;

export function build(kit) {
  const rng = kit.rng;
  const rubber = kit.surface('rubber');
  let top = [0, 0];
  for (let i = 0; i < 4; i++) {
    const last = i === 3;
    const at = [rng.range(-0.012, 0.012), i * H, rng.range(-0.012, 0.012)];
    if (last) top = [at[0], at[2]];
    const tone = kit.vary(0x2b2a28, 0.1);
    kit.push(at, [0, rng.range(0, Math.PI), 0]);
    // Carcass from the lower sidewall round the shoulders to the upper sidewall.
    const profile = [[0.3, 0.008], [0.362, 0.026], [R0, 0.062], [R0, H - 0.062], [0.362, H - 0.026], [0.3, H - 0.006]];
    // The top tyre carries on over the sidewall, round the bead and down the bore.
    if (last) profile.push([0.25, H - 0.012], [BEAD + 0.006, H - 0.03], [BEAD, H - 0.055], [BEAD, 0.04]);
    kit.lathe(rubber, [0, 0, 0], profile, { segs: 12, crease: 50, color: tone, capTop: false, capBottom: false });
    kit.pop();
  }
  // The bore of the three tyres underneath: nothing but shadow.
  kit.lathe(rubber, [0, 0, 0], [[BEAD + 0.004, H * 3 + 0.05], [BEAD + 0.004, 0]], { segs: 8, color: 0x141312, capTop: false, capBottom: false, occlude: false });

  // Chalked on the top sidewall by whoever condemned them.
  const a = rng.range(0, Math.PI * 2);
  const r = 0.276;
  kit.label((inst) => `SCRAP ${10 + (inst.seed % 80)}`, {
    at: [top[0] + Math.cos(a) * r, H * 4 - 0.006, top[1] + Math.sin(a) * r],
    normal: [Math.cos(a) * 0.12, 0.99, Math.sin(a) * 0.12],
    up: [-Math.cos(a), 0, -Math.sin(a)],
    height: 0.042,
    maxWidth: 0.2,
    color: STENCIL.white,
    opacity: 0.6,
    font: 'spray',
  });
}
