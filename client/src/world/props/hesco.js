// HESCO-style gabion cell (1.1 x 1.4 x 1.1 m): a cage of galvanised weld mesh
// (drawn by an alpha-tested wire texture a few millimetres proud of the
// lining) lined with tan geotextile that bellies out between the wires, joint
// rods at the corners, the lining's hem folded out over the top wire, and a
// crowned fill of stony earth. buildGabion() makes any number of joined cells
// in a row; hesco_row uses it for three.

import { STENCIL } from './lib/palette.js';
import { prepareWireMesh, wireMeshMaterial } from './fence_chainlink.js';

export const meta = { shading: { ao: 0.6, radius: 0.2, ground: 0.34, groundHeight: 0.4, mottle: 0.1, bleach: 0.05 } };

const CELL = 1.1;
const HZ = 0.55;
/** Weld mesh: fifteen 73 mm squares across a cell, nineteen up it. */
const PITCH = CELL / 15;
const MESH_TOP = PITCH * 19;
const LINER = [0xa59a7e, 0x9c9176, 0xaba084, 0x968c72];

const WELD_MESH = { pattern: 'square', pitch: PITCH, wire: 0.0046, size: 128, offset: true };
/** The weld mesh texture is painted in steps before build() (toolkit.js, `prepare`). */
export const prepare = () => prepareWireMesh(WELD_MESH);

/**
 * @param {ReturnType<import('./toolkit.js').createPropKit>} kit
 * @param {number} cells joined cells along X
 */
export function buildGabion(kit, cells) {
  const rng = kit.rng;
  const cloth = kit.surface('fabric');
  const earth = kit.surface('dirt');
  const wireMat = wireMeshMaterial(WELD_MESH);
  const wire = kit.custom(wireMat, 'wire:weldmesh', { shadow: false });
  const half = (cells * CELL) / 2;
  const inset = 0.013;
  const hemY = MESH_TOP - 0.012;

  /** A lining panel from a to b (plan points), bellied outward along n by up to `belly` metres. */
  const panel = (a, b, n, color, belly) => {
    kit.sheet(cloth, 3, 4, (u, v) => {
      const k = belly * Math.pow(Math.sin(u * Math.PI), 0.7) * Math.pow(Math.sin(Math.min(1, v * 1.08) * Math.PI), 0.6);
      return [a[0] + (b[0] - a[0]) * u + n[0] * k, v * hemY, a[1] + (b[1] - a[1]) * u + n[1] * k];
    }, { color, occlude: true, uvShift: [rng.range(0, 4), rng.range(0, 4)] });
  };

  for (let i = 0; i < cells; i++) {
    const x0 = -half + i * CELL;
    const x1 = x0 + CELL;
    const tone = kit.vary(LINER[(i + rng.int(0, 3)) % LINER.length], 0.05);
    const z = HZ - inset;
    // Front (+Z) and back (-Z) lining; du x dv must face outward.
    panel([x0 + (i === 0 ? inset : 0), z], [x1 - (i === cells - 1 ? inset : 0), z], [0, 1], tone, rng.range(0.006, 0.0095));
    panel([x1 - (i === cells - 1 ? inset : 0), -z], [x0 + (i === 0 ? inset : 0), -z], [0, -1], kit.scale(tone, 0.97), rng.range(0.006, 0.0095));
    // Hem: the lining folded out over the top wire, stitched.
    const hem = kit.scale(tone, 1.07);
    for (const s of [-1, 1]) kit.box(cloth, [(x0 + x1) / 2, hemY - 0.02, s * (HZ - 0.016)], [CELL - 0.03, 0.075, 0.032], { faces: 'pz nz py ny', color: hem });
    // Fill: stony earth (the stones are in the surface) filled to the wire and crowned a little,
    // slumped toward one side. decals: true, so it stays within 2 cm of the collision top (1.4).
    const lowSide = rng.sign();
    const crown = rng.range(0.016, 0.024);
    const fillY = kit.size[1] - 0.016;
    kit.sheet(earth, 4, 4, (u, v) => {
      const edge = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
      const y = fillY + crown * Math.pow(edge, 0.6) + 0.006 * Math.sin(u * 9 + i * 2.1) * Math.sin(v * 7 + i) * edge - 0.012 * (lowSide > 0 ? u : 1 - u) * edge;
      return [x0 + 0.012 + u * (CELL - 0.024), y, HZ - 0.012 - v * (HZ * 2 - 0.024)];
    }, { color: kit.vary(0x8a765a, 0.07), occlude: true });
    // Partition between cells: its hem shows from above.
    if (i > 0) kit.box(cloth, [x0, hemY - 0.004, 0], [0.04, 0.043, HZ * 2 - 0.03], { faces: 'py px nx', color: hem });
  }
  // End linings.
  const endTone = kit.vary(LINER[1], 0.05);
  panel([half - inset, HZ - inset], [half - inset, -(HZ - inset)], [1, 0], endTone, 0.008);
  panel([-(half - inset), -(HZ - inset)], [-(half - inset), HZ - inset], [-1, 0], endTone, 0.008);
  for (const s of [-1, 1]) kit.box(cloth, [s * (half - 0.016), hemY - 0.02, 0], [0.032, 0.075, HZ * 2 - 0.03], { faces: 'px nx py ny', color: kit.scale(endTone, 1.07) });

  // Weld mesh on all four sides, wires on the cell joints and along the top.
  const tile = wireMat.userData.tile;
  const face = HZ - 0.0008;
  const top = MESH_TOP + 0.0023;
  const wide = cells * CELL;
  const side = (p0, p1, len) => kit.quad(wire, [p0[0], 0, p0[1]], [p1[0], 0, p1[1]], [p1[0], top, p1[1]], [p0[0], top, p0[1]], { color: 0xffffff, uv: [0, 0, len / tile, top / tile] });
  side([-half, face], [half, face], wide);
  side([half, -face], [-half, -face], wide);
  side([half - 0.0008, HZ], [half - 0.0008, -HZ], HZ * 2);
  side([-half + 0.0008, -HZ], [-half + 0.0008, HZ], HZ * 2);
  // Joint rods (the coil hinges, at this distance a rod) at every corner and cell joint; dull zinc.
  for (let i = 0; i <= cells; i++) {
    for (const s of [-1, 1]) kit.box(earth, [-half + i * CELL + (i === 0 ? 0.004 : i === cells ? -0.004 : 0), MESH_TOP / 2, s * (HZ - 0.004)], [0.017, MESH_TOP, 0.017], { faces: 'px nx pz nz', rot: [0, Math.PI / 4, 0], color: kit.vary(0x7f8588, 0.08) });
  }

  // Maker's panel mark, weather stains, splash-back at the foot: on the lining, behind the wire
  // (decals float 5 mm off their surface, the mesh is 12 mm off the lining).
  const stain = HZ - inset + 0.006;
  for (const s of [-1, 1]) {
    for (let i = 0; i < cells; i++) {
      const x = -half + (i + 0.5) * CELL;
      if (i === 0) kit.label((inst) => `GABION U${1 + (inst.seed % 9)}  FILL TO WIRE`, { at: [s * x, 1.06, s * stain], normal: [0, 0, s], height: 0.055, maxWidth: 0.8, color: STENCIL.black, opacity: 0.45 });
      kit.mark('water_stain', { at: [x + rng.range(-0.25, 0.25), 0.82, s * stain], normal: [0, 0, s], size: [0.4, 0.9], opacity: 0.4 });
    }
    kit.mark('grime', { at: [0, 0.16, s * stain], normal: [0, 0, s], size: [wide - 0.06, 0.32], opacity: 0.6 });
  }
}

export function build(kit) {
  buildGabion(kit, 1);
}
