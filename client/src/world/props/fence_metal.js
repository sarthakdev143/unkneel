// Sheet-metal hoarding panel (2.5 x 2.0 x 0.06 m): three lapped corrugated
// sheets screwed to a frame of steel hollow section (two end posts, a centre
// post and two rails, seen from the back), a folded capping along the top.
// The corrugation is the surface's own normal map, so the sheet stays flat
// under bullet-hole decals. Stencilled site notice, rust under the fixings.

import { STEEL, STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.14, ground: 0.36, groundHeight: 0.35, mottle: 0.08 } };

const HX = 1.25;
const H = 2.0;
/** The corrugated texture repeats every 3.2 m across the ribs and laps its sheets every 1.6 m of height. */
const SHEET_TILE = 3.2;
const SHEETS = [0x7f858a, 0x747b80, 0x878c8e];

export function build(kit) {
  const rng = kit.rng;
  const sheet = kit.surface('metal_corrugated');
  const frame = kit.surface('painted_metal');
  const dark = () => kit.vary(STEEL.dark, 0.08);

  // Three sheets, each lapping the next by one corrugation; the middle one sits on top.
  const edges = [-HX + 0.03, -0.4, 0.42, HX - 0.03];
  for (let i = 0; i < 3; i++) {
    const over = i === 1 ? 0.035 : 0;
    const x0 = edges[i] - over;
    const x1 = edges[i + 1] + over;
    const front = i === 1 ? 0.0165 : 0.0125;
    // Both skins stay within 2 cm of the collision faces (z = +-0.03): decals: true.
    const back = i === 1 ? -0.0105 : -0.0135;
    const topY = H - 0.022 - (i === 1 ? 0 : rng.range(0.004, 0.012));
    const u0 = rng.range(0, 1);
    const lap = rng.chance(0.5) ? 0 : 0.5;
    const color = kit.vary(SHEETS[i], 0.05);
    const uv = (u, v) => [u0 + (u * (x1 - x0)) / SHEET_TILE, lap + 0.015 + v * 0.47];
    kit.sheet(sheet, 1, 3, (u, v) => [x0 + u * (x1 - x0), 0.02 + v * (topY - 0.02), front], { color, occlude: true, uv });
    kit.sheet(sheet, 1, 3, (u, v) => [x1 - u * (x1 - x0), 0.02 + v * (topY - 0.02), back], { color: kit.scale(color, 0.92), occlude: true, uv: (u, v) => uv(1 - u, v) });
  }

  // Frame: end posts the full depth of the panel, centre post and rails behind the sheets.
  for (const s of [-1, 1]) kit.box(frame, [s * (HX - 0.021), (H - 0.03) / 2, 0], [0.042, H - 0.03, 0.06], { bevel: 0.004, faces: 'px nx pz nz', color: dark() });
  kit.box(frame, [0, (H - 0.03) / 2, -0.021], [0.05, H - 0.03, 0.018], { faces: 'nz px nx', color: dark() });
  for (const y of [0.42, 1.56]) kit.box(frame, [0, y, -0.021], [HX * 2 - 0.084, 0.05, 0.018], { faces: 'nz py ny', color: dark() });
  // Capping: a folded channel over the sheet tops.
  kit.box(frame, [0, H - 0.015, 0], [HX * 2, 0.03, 0.06], { bevel: 0.005, faces: 'px nx py pz nz', color: kit.scale(STEEL.dark, 1.15) });
  // Foot plates under the end posts.
  for (const s of [-1, 1]) kit.box(frame, [s * (HX - 0.06), 0.004, 0], [0.12, 0.008, 0.06], { faces: 'py px nx pz nz', color: STEEL.rust });

  // Site notice on the street side (+Z), a panel number on the back.
  kit.label('NO ENTRY', { at: [-0.42, 1.36, 0.0185], normal: [0, 0, 1], height: 0.2, color: STENCIL.white, opacity: 0.8 });
  kit.label((inst) => `SITE ${1 + (inst.seed % 8)}  AUTHORISED ACCESS ONLY`, { at: [-0.42, 1.16, 0.0185], normal: [0, 0, 1], height: 0.07, maxWidth: 1.2, color: STENCIL.white, opacity: 0.7 });
  kit.label((inst) => `H ${100 + (inst.seed % 899)}`, { at: [0.62, 1.05, -0.0145], normal: [0, 0, -1], height: 0.09, color: STENCIL.yellow, opacity: 0.6 });
  // Rust under the rail fixings, splash-back at the foot.
  for (const [x, y] of [[-0.85, 1.36], [0.2, 1.38], [0.95, 0.3], [-0.2, 0.26]]) kit.mark('rust_streak', { at: [x + rng.range(-0.1, 0.1), y, 0.019], normal: [0, 0, 1], size: [0.07, 0.36], opacity: 0.6 });
  kit.mark('rust_streak', { at: [rng.range(-0.8, 0.8), 1.3, -0.0145], normal: [0, 0, -1], size: [0.08, 0.4], opacity: 0.55 });
  for (const s of [-1, 1]) kit.mark('grime', { at: [0, 0.17, s > 0 ? 0.019 : -0.0145], normal: [0, 0, s], size: [HX * 2 - 0.1, 0.34], opacity: 0.6 });
}
