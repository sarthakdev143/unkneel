// Washing line (5.0 m along X, the wash hanging up to 0.9 m below it). The
// origin is the centre of the line at the height of its two wall eyes: the
// cord sags between them under a sheet, towels, a shirt hung by its hem, a
// pair of trousers and a blanket, all sun-faded, pegged on and moving in the
// wind. Two arrangements. One draw call (everything is cloth-surfaced).

import { hangingCloth } from './lib/townCloth.js';

export const meta = { shapes: 2, onGround: false, shading: { ao: 0, ground: 0, bleach: 0.03, mottle: 0.08 } };

const HALF = 2.5;
const SAG = 0.115;
const WHITE = [0xe2dccc, 0xd8d3c4, 0xe6e2d8];
const DYED = [0x9db3ad, 0xb5786a, 0x8496aa, 0xcdb682, 0xa9a388, 0xb5a590, 0x95a58c, 0xc59588];

/** Height of the cord at x (a shallow parabola between the eyes). */
const cord = (x) => -SAG * (1 - (x / HALF) * (x / HALF));
/** How much the cord itself moves there. */
const slack = (x) => 0.14 * (1 - (x / HALF) * (x / HALF));

export function build(kit) {
  const rng = kit.rng;
  const cloth = kit.surface('fabric', { sway: true, doubleSided: true, shadow: false });

  // ---- the cord and its wall eyes ----------------------------------------------------
  const path = [];
  for (let i = 0; i <= 12; i++) {
    const x = -HALF + 0.01 + ((HALF - 0.01) * 2 * i) / 12;
    path.push([x, cord(x), 0]);
  }
  kit.tube(cloth, path, 0.0045, { segs: 3, caps: false, color: 0x9a8c6c, sway: (x) => slack(x) });
  for (const s of [-1, 1]) {
    kit.box(cloth, [s * (HALF - 0.005), 0, 0], [0.01, 0.07, 0.045], { faces: s > 0 ? 'nx py ny pz nz' : 'px py ny pz nz', color: 0x3c3e3c, sway: 0 });
    kit.box(cloth, [s * (HALF - 0.022), 0, 0], [0.026, 0.012, 0.012], { faces: 'py ny pz nz', color: 0x4a4c4a, sway: 0 });
  }

  // ---- the wash ------------------------------------------------------------------------
  /** Top edge of a piece between x0 and x1, a hair under the cord. */
  const edge = (x0, x1) => (t) => {
    const x = x0 + (x1 - x0) * t;
    return [x, cord(x) - 0.004, 0];
  };
  const peg = (x) => {
    kit.box(cloth, [x, cord(x) + 0.008, 0], [0.011, 0.055, 0.02], { faces: 'px nx pz nz py', color: kit.vary(0xa48c64, 0.1), sway: slack(x) });
  };
  /** One hanging rectangle: pegged at both top corners, free at the hem. */
  const piece = (x0, x1, drop, color, o = {}) => {
    const mid = (x0 + x1) / 2;
    hangingCloth(kit, cloth, { line: edge(x0, x1), drop, color, nu: Math.max(2, Math.round((x1 - x0) / 0.22)), nv: 3, pinned: slack(mid), ...o });
    peg(x0 + 0.03);
    peg(x1 - 0.03);
  };
  const makers = [
    // Bed sheet.
    (x) => {
      piece(x, x + 1.15, rng.range(0.66, 0.76), kit.vary(rng.pick(WHITE), 0.04), { folds: rng.range(1.6, 2.6), depth: 0.035 });
      peg(x + 0.58);
      return 1.15;
    },
    // Towel.
    (x) => {
      piece(x, x + 0.44, rng.range(0.5, 0.6), kit.vary(rng.pick(DYED), 0.06), { depth: 0.02 });
      return 0.44;
    },
    // Shirt hung by its hem: the body, then the sleeves trailing from the shoulders.
    (x) => {
      const w = 0.46;
      const drop = 0.56;
      const color = kit.vary(rng.pick(DYED), 0.06);
      piece(x, x + w, drop, color, { depth: 0.022, flare: -0.08, hem: 0 });
      for (const s of [-1, 1]) {
        const sx = x + w / 2 + s * w * 0.4;
        hangingCloth(kit, cloth, {
          line: (t) => [sx + s * (t - 0.5) * 0.13 + s * 0.02, cord(sx) - drop + 0.06 + (t - 0.5) * s * 0.05, 0.012],
          drop: 0.26,
          color: kit.scale(color, 0.94),
          nu: 1,
          nv: 2,
          depth: 0.012,
          free: 0.95,
          pinned: 0.55,
          hem: 0,
        });
      }
      return w;
    },
    // Trousers pegged by the waist.
    (x) => {
      const color = kit.vary(rng.pick([0x7488a0, 0x7b8270, 0x8f8672, 0x66758c]), 0.06);
      const drop = rng.range(0.74, 0.8);
      for (const s of [0, 1]) {
        hangingCloth(kit, cloth, { line: edge(x + s * 0.2, x + 0.19 + s * 0.2), drop, color: kit.scale(color, s ? 1 : 0.95), nu: 1, nv: 3, depth: 0.014, folds: 0.8, flare: -0.12, pinned: slack(x), hem: 0 });
      }
      kit.box(cloth, [x + 0.195, cord(x + 0.195) - 0.07, 0.004], [0.39, 0.13, 0.006], { faces: 'pz nz', color: kit.scale(color, 0.9), sway: slack(x) });
      peg(x + 0.04);
      peg(x + 0.35);
      return 0.39;
    },
    // Blanket folded over the cord: a long side and a short one.
    (x) => {
      const w = rng.range(0.7, 0.85);
      const color = kit.vary(rng.pick([0xa9a388, 0xb5a590, 0xb5786a, 0x95a58c]), 0.05);
      piece(x, x + w, rng.range(0.62, 0.72), color, { folds: 1.3, depth: 0.026 });
      hangingCloth(kit, cloth, { line: (t) => [x + w * t, cord(x + w * t) - 0.002, 0.014], drop: 0.3, color: kit.scale(color, 0.9), nu: 3, nv: 1, depth: 0.012, pinned: slack(x + w / 2), free: 0.5, hem: 0 });
      return w;
    },
    // Small cloths.
    (x) => {
      piece(x, x + 0.3, rng.range(0.3, 0.4), kit.vary(rng.pick(WHITE.concat(DYED)), 0.05), { depth: 0.014 });
      return 0.3;
    },
  ];
  const order = kit.shape === 0 ? [1, 0, 2, 5, 3, 4, 5] : [4, 5, 3, 1, 5, 0, 2];
  const widths = [1.15, 0.44, 0.46, 0.39, 0.85, 0.3];
  const used = order.reduce((sum, k) => sum + widths[k], 0);
  const gap = (HALF * 2 - 0.5 - used) / (order.length - 1);
  let x = -HALF + 0.25;
  for (const k of order) x += makers[k](x) + gap * rng.range(0.75, 1.2);
}
