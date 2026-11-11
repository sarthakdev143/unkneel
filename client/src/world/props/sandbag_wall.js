// Five courses of staggered sandbags (2.4 x 1.0 x 0.6 m). Stretcher courses
// (two rows of bags laid along the wall, shifted half a bag from one stretcher
// course to the next) alternate with header courses (bags laid across it), so
// every joint is covered by the course above. Each bag is a stuffed pillow
// that fills its place in the wall and presses into its neighbours: the joints
// read as creases, never as gaps.

export const meta = { shapes: 2, shading: { ao: 0.8, radius: 0.12, ground: 0.34, groundHeight: 0.24, mottle: 0.1, bleach: 0.07 } };

const L = 2.4;
const D = 0.6;
const COURSE = 0.2;
const TINTS = [0x9c8a66, 0x93825f, 0x86785a, 0xa3916c, 0x8b8460, 0x97865f];

export function build(kit) {
  const rng = kit.rng;
  const cloth = kit.surface('sandbag');
  // Whatever shows in the corner of a joint is more bag, in shadow.
  kit.box(cloth, [0, 0.47, 0], [L - 0.1, 0.92, D - 0.1], { faces: 'px nx pz nz py', color: 0x65573f, occlude: false });

  /** One bag filling the slot [x0, x1] x [z0, z1] of a course. */
  const bag = (x0, x1, z0, z1, y, top) => {
    const sx = x1 - x0 + 0.03;
    const sz = z1 - z0 + 0.016;
    const h = top ? COURSE + 0.012 : COURSE + 0.05;
    const long = sx > sz;
    kit.pillow(cloth, [(x0 + x1) / 2 + rng.range(-0.004, 0.004), y, (z0 + z1) / 2 + rng.range(-0.003, 0.003)], [sx, h, sz], {
      segs: 8,
      rings: top ? 4 : 3,
      power: 4.2,
      rot: [rng.range(-0.012, 0.012), rng.range(-0.02, 0.02), rng.range(-0.012, 0.012)],
      color: kit.vary(rng.pick(TINTS), 0.08),
      // The filling settles: the underside flattens and the bag bellies out between its ends.
      deform(p) {
        if (p[1] < 0) p[1] *= 0.82;
        const along = long ? p[0] / (sx / 2) : p[2] / (sz / 2);
        const belly = 1 + 0.03 * (1 - along * along);
        if (long) p[2] *= belly;
        else p[0] *= belly;
        p[1] -= 0.01 * along * along;
      },
    });
  };
  for (let c = 0; c < 5; c++) {
    const top = c === 4;
    const y = COURSE / 2 + c * COURSE + (top ? -0.01 : 0.008);
    if (c % 2 === 0) {
      // Stretchers, two rows deep; the middle stretcher course starts with a half bag.
      const cuts = c === 2 ? [0, 0.3, 0.9, 1.5, 2.1, 2.4] : [0, 0.6, 1.2, 1.8, 2.4];
      for (let i = 0; i < cuts.length - 1; i++) {
        bag(-L / 2 + cuts[i], -L / 2 + cuts[i + 1], -D / 2, 0, y, top);
        bag(-L / 2 + cuts[i], -L / 2 + cuts[i + 1], 0, D / 2, y, top);
      }
    } else {
      // Headers: eight bags laid across the wall.
      for (let i = 0; i < 8; i++) bag(-L / 2 + i * 0.3, -L / 2 + (i + 1) * 0.3, -D / 2, D / 2, y, top);
    }
  }
}
