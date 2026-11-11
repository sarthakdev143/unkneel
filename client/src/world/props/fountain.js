// Dry town fountain (3.6 x 1.5 x 3.6 m). An octagonal sandstone basin, its
// faces square to the axes: a plinth course, a wall with a pier at every
// corner, an overhanging coping. Wind has filled it with sand almost to the
// rim, heaped against one side and round the foot of the centrepiece: an
// eight-sided plinth, a turned baluster shaft and a wide shallow bowl with a
// bud-shaped spout, sand lying in the bowl too. A length of coping has fallen
// in. Bodies stand on the basin as on a block (it collides as one), which is
// why the sand lies so high.

import { facetRing, rawMesh } from './lib/townMesh.js';

export const meta = { shading: { ao: 0.6, radius: 0.3, ground: 0.3, groundHeight: 0.3, mottle: 0.08, bleach: 0.05 } };

const SIDES = 8;
const HALF = Math.PI / SIDES;
const STONE = [0xc8ae84, 0xbfa57c, 0xd0b88e, 0xb89a70];
/** Basin: up the outside, over the coping, down the inside (apothem, y). */
const BASIN = [
  [1.792, 0],
  [1.792, 0.1],
  [1.748, 0.135],
  [1.748, 0.39],
  [1.796, 0.432],
  [1.796, 0.522],
  [1.772, 0.548],
  [1.46, 0.548],
  [1.44, 0.528],
  [1.44, 0.3],
];
/** Foot of the centrepiece. */
const FOOT = [
  [0.405, 0.3],
  [0.405, 0.5],
  [0.37, 0.535],
  [0.28, 0.56],
];
const SHAFT = [
  [0.262, 0.555],
  [0.276, 0.584],
  [0.256, 0.612],
  [0.2, 0.64],
  [0.168, 0.7],
  [0.182, 0.8],
  [0.214, 0.9],
  [0.2, 0.98],
  [0.152, 1.03],
  [0.136, 1.07],
  [0.168, 1.09],
  [0.168, 1.116],
  [0.12, 1.132],
];
/** Bowl: under side out to the lip, then the inside down to the spout and up it. */
const BOWL = [
  [0.12, 1.13],
  [0.21, 1.168],
  [0.36, 1.248],
  [0.44, 1.328],
  [0.456, 1.384],
  [0.444, 1.402],
  [0.414, 1.39],
  [0.33, 1.318],
  [0.16, 1.282],
  [0.07, 1.278],
  [0.076, 1.318],
  [0.05, 1.37],
  [0.078, 1.412],
  [0.062, 1.456],
  [0.026, 1.49],
  [0, 1.497],
];

export function build(kit) {
  const rng = kit.rng;
  const stone = kit.surface('sandstone');
  const sand = kit.surface('sand');
  const tile = stone.tile;
  const tone = () => kit.vary(rng.pick(STONE), 0.05);

  // ---- basin: one mesh per face so each stone course has its own tone -----------------------
  for (let k = 0; k < SIDES; k++) {
    const raw = rawMesh();
    facetRing(raw, BASIN, SIDES, { tile, only: (side) => side === k });
    raw.emit(kit, stone, { color: tone() });
  }
  // Corner piers standing a little proud of the wall, under the coping.
  for (let k = 0; k < SIDES; k++) {
    const a = HALF + k * 2 * HALF;
    const r = 1.748 / Math.cos(HALF) - 0.045;
    kit.box(stone, [Math.cos(a) * r, 0.265, Math.sin(a) * r], [0.14, 0.33, 0.16], { rot: [0, -a, 0], bevel: 0.012, faces: 'px pz nz py', color: kit.scale(tone(), 0.95), grain: 'y' });
  }

  // ---- the sand that fills it -----------------------------------------------------------------
  const wind = rng.range(0, Math.PI * 2);
  const ripple = rng.range(0, 6);
  /** Distance from the centre to the inside of the wall in direction `a`. */
  const wall = (a) => {
    const off = ((((a + HALF) % (2 * HALF)) + 2 * HALF) % (2 * HALF)) - HALF;
    return 1.45 / Math.cos(off);
  };
  const level = (a, r, f) => {
    const lee = Math.max(0, Math.cos(a - wind));
    let h = 0.405 + 0.125 * lee * lee * f * f + 0.03 * Math.cos(a * 2 - wind);
    // Banked up round the foot of the centrepiece, rippled across the wind.
    h += 0.075 * Math.exp(-(((r - 0.4) / 0.26) ** 2));
    h += 0.012 * Math.sin((Math.cos(wind) * Math.cos(a) + Math.sin(wind) * Math.sin(a)) * r * 13 + ripple) * (1 - f * 0.5);
    return Math.min(h, 0.54);
  };
  const drift = (u, v) => {
    const a = HALF + u * Math.PI * 2;
    const r = 0.36 + (wall(a) - 0.36) * v;
    return [Math.cos(a) * r, level(a, r, v), Math.sin(a) * r];
  };
  // Mapped from above, so the grain of the sand does not swirl round the centre.
  kit.sheet(sand, 24, 5, drift, {
    color: kit.vary(0xc9b48a, 0.04),
    occlude: false,
    uv(u, v) {
      const p = drift(u, v);
      return [p[0] / sand.tile, p[2] / sand.tile];
    },
  });

  // ---- centrepiece ---------------------------------------------------------------------------
  const foot = rawMesh();
  facetRing(foot, FOOT, SIDES, { tile });
  foot.emit(kit, stone, { color: tone() });
  kit.lathe(stone, [0, 0, 0], SHAFT, { segs: 12, crease: 38, capTop: false, capBottom: false, color: tone() });
  kit.lathe(stone, [0, 0, 0], BOWL, { segs: 16, crease: 42, capTop: false, capBottom: false, color: kit.scale(tone(), 1.04) });
  // Sand lying in the bowl.
  kit.lathe(sand, [0, 0, 0], [[0.33, 1.318], [0.2, 1.327], [0.07, 1.322]], { segs: 12, crease: 60, capTop: false, capBottom: false, color: 0xc9b48a, occlude: false });

  // ---- a fallen length of coping, half buried ---------------------------------------------------
  const fa = wind + Math.PI + rng.range(-0.5, 0.5);
  const fr = rng.range(0.85, 1.05);
  kit.box(stone, [Math.cos(fa) * fr, level(fa, fr, 0.5) + 0.02, Math.sin(fa) * fr], [0.46, 0.11, 0.3], { rot: [rng.range(-0.22, 0.22), rng.range(0, 3), rng.range(0.1, 0.3)], bevel: 0.016, color: tone() });

  // ---- weather ---------------------------------------------------------------------------------
  for (let i = 0; i < 4; i++) {
    const k = (i * 2 + rng.int(0, 1)) % SIDES;
    const a = k * 2 * HALF;
    const n = [Math.cos(a), 0, Math.sin(a)];
    const side = rng.range(-0.3, 0.3);
    kit.mark(i === 1 ? 'crack' : 'water_stain', {
      at: [n[0] * 1.749 - n[2] * side, 0.26, n[2] * 1.749 + n[0] * side],
      normal: n,
      size: i === 1 ? [0.5, 0.26] : [rng.range(0.3, 0.55), 0.26],
      opacity: 0.5,
    });
  }
}
