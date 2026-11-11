// Shop awning (3.0 wide, reaching 1.4 m from the wall and dropping 0.7 m). The
// origin is the centre of the wall rail: the wall is the plane z = 0 and the
// cloth runs out toward -Z. Striped canvas laced to a flat iron wall rail and
// a round front bar, sagging between them, with a dagged valance that flaps;
// each end is carried by an iron stay: wall plate, arm, rafter and knee brace.
// One model for every colour (the dyed stripes take the variant tint).

import { CLOTH_TINT, clothSlots, stripedCloth } from './lib/townCloth.js';

export const meta = {
  variantTint: { red: CLOTH_TINT.red, blue: CLOTH_TINT.blue, canvas: CLOTH_TINT.canvas, olive: CLOTH_TINT.olive },
  onGround: false,
  shading: { ao: 0.5, radius: 0.18, ground: 0, bleach: 0.05, mottle: 0.07 },
};

const HALF = 1.48;
/** Wall rail and front bar, as (y, z). */
const RAIL = [-0.025, -0.03];
const BAR = [-0.545, -1.365];
const VALANCE = 0.155;
const STRIPES = 10;
const IRON = 0x2f3331;

export function build(kit) {
  const rng = kit.rng;
  const cloth = clothSlots(kit);
  const iron = kit.surface('painted_metal');
  const slope = Math.hypot(BAR[0] - RAIL[0], BAR[1] - RAIL[1]);
  const pitch = Math.atan2(RAIL[0] - BAR[0], RAIL[1] - BAR[1]);
  // Unit normal of the cloth plane, pointing up and out.
  const up = [0, (RAIL[1] - BAR[1]) / slope, -(RAIL[0] - BAR[0]) / slope];
  const sagPhase = rng.range(0, 6);

  // ---- cloth: the slope, then the valance over the bar --------------------------------
  const shift = [rng.range(0, 4), rng.range(0, 4)];
  stripedCloth(kit, cloth, {
    stripes: STRIPES,
    nu: 2,
    nv: 4,
    width: HALF * 2,
    length: slope,
    uvShift: shift,
    at(u, v) {
      // Slack between rail and bar, deeper toward the middle of the width, never quite even.
      const sag = Math.sin(Math.PI * v) * (0.03 + 0.03 * Math.sin(Math.PI * u) + 0.012 * Math.sin(u * 17 + sagPhase));
      return [-HALF + 2 * HALF * u, RAIL[0] + (BAR[0] - RAIL[0]) * v - up[1] * sag + 0.017 * up[1], RAIL[1] + (BAR[1] - RAIL[1]) * v - up[2] * sag + 0.017 * up[2]];
    },
    sway: (u, v) => 0.42 * Math.sin(Math.PI * v) * (0.5 + 0.5 * Math.sin(Math.PI * u)),
  });
  stripedCloth(kit, cloth, {
    stripes: STRIPES,
    nu: 2,
    nv: 1,
    width: HALF * 2,
    length: VALANCE,
    uvShift: [shift[0], shift[1] + slope],
    at(u, v) {
      // Dags: every stripe ends in a point.
      const dag = 1 - Math.abs(((u * STRIPES) % 1) - 0.5) * 2;
      const y = BAR[0] + 0.012 - v * (VALANCE * 0.62 + VALANCE * 0.38 * dag);
      return [-HALF + 2 * HALF * u, y, BAR[1] - 0.016 - 0.012 * v];
    },
    sway: (u, v) => 0.85 * v,
  });

  // ---- iron ---------------------------------------------------------------------------
  kit.box(iron, [0, RAIL[0], -0.011], [3.0, 0.05, 0.022], { faces: 'nz py ny px nx', color: IRON, grain: 'x' });
  kit.tube(iron, [[-1.5, BAR[0], BAR[1]], [1.5, BAR[0], BAR[1]]], 0.014, { segs: 5, caps: false, color: kit.scale(IRON, 1.1) });
  // Lacing eyes along the rail.
  for (let i = 0; i < 7; i++) kit.box(iron, [-1.26 + i * 0.42, RAIL[0] + 0.004, -0.03], [0.03, 0.024, 0.02], { faces: 'nz py', color: 0x4a4d4a, occlude: false });
  for (const s of [-1, 1]) {
    const x = s * 1.455;
    // Wall plate, arm, rafter under the edge of the cloth, knee brace.
    kit.box(iron, [x, -0.34, -0.006], [0.04, 0.72, 0.012], { faces: 'nz px nx', color: IRON, grain: 'y' });
    kit.box(iron, [x, -0.66, BAR[1] / 2 - 0.005], [0.022, 0.022, -BAR[1] + 0.03], { faces: 'px nx py ny', color: IRON, grain: 'z' });
    kit.box(iron, [x, (RAIL[0] + BAR[0]) / 2 - 0.004, (RAIL[1] + BAR[1]) / 2], [0.02, 0.02, slope], { rot: [-pitch, 0, 0], faces: 'px nx py ny', color: IRON, grain: 'z' });
    kit.box(iron, [x, -0.6, BAR[1] + 0.004], [0.02, 0.135, 0.02], { faces: 'px nx pz nz', color: IRON, grain: 'y' });
    kit.box(iron, [x, -0.5, -0.17], [0.018, 0.018, 0.46], { rot: [-0.76, 0, 0], faces: 'px nx py ny', color: kit.scale(IRON, 0.95), grain: 'z' });
    // Fixing bolts of the wall plate.
    kit.cylinder(iron, [x, -0.06, -0.012], 0.011, 0.006, { axis: 'z', rot: [0, Math.PI, 0], segs: 5, caps: 'top', color: 0x565957, occlude: false });
  }
}
