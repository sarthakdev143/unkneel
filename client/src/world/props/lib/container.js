// ISO shipping containers (20 ft, 40 ft and the enterable open 20 ft). One
// builder for all three: corner posts with cast corner fittings, top and
// bottom rails, corrugated side and end walls, a ribbed roof and the door end
// (+X) with its lock rods, cam keepers, handles and hinges. The paint is the
// per-instance variant colour (slots are `tinted`); markings are stencilled,
// fictional operator codes.

import { PAINT, STENCIL } from './palette.js';

export const CONTAINER_TINTS = Object.freeze({
  red: PAINT.red,
  blue: PAINT.blue,
  green: PAINT.green,
  grey: PAINT.grey,
  white: PAINT.white,
  yellow: PAINT.yellow,
  orange: PAINT.orange,
});

const W = 2.44;
const HT = 2.59;
const HZ = W / 2;
/** Corner post section and corner fitting size (length, height, width). */
const POST = 0.16;
const FIT = [0.178, 0.118, 0.162];
const RAIL_BOTTOM = 0.16;
const RAIL_TOP = 0.07;
/** The wall panels sit this far inside the collision face, behind the rails and posts (decals: true allows 2 cm). */
const PANEL = 0.012;
/** Invented operator prefixes (not registered owner codes, which end in U). */
const OPERATORS = ['VKTR', 'NORD', 'HALS', 'ORKA', 'TAVR', 'BREA', 'KESL'];

/** The corrugated steel texture repeats every 3.2 m and laps its sheets every 1.6 m of height. */
const SHEET_TILE = 3.2;

/**
 * Corrugated wall panel between two posts: flat (the ribs are in the surface's
 * normal map, so bullet-hole decals sit exactly on it), cut into a few strips
 * so the weathering has vertices to work with. The texture is squeezed a
 * little in height so one sheet, without a lap joint, spans the wall.
 * @param {any} kit @param {any} slot
 * @param {(s: number, y: number) => number[]} place maps (along, height) to prop space
 * @param {number} length @param {number} y0 @param {number} y1
 * @param {{color: number, flip?: boolean}} o flip: turn the panel's front (du x dv) the other way
 */
function ribbed(kit, slot, place, length, y0, y1, o) {
  const nu = Math.max(2, Math.round(length / 1.5));
  const u0 = kit.rng.range(0, 1);
  const half = kit.rng.chance(0.5) ? 0 : 0.5;
  const fn = (u, v) => place(u * length, y0 + (y1 - y0) * v);
  kit.sheet(slot, nu, 3, o.flip ? (u, v) => fn(1 - u, v) : fn, {
    color: o.color,
    occlude: true,
    uv: (u, v) => [u0 + (u * length) / SHEET_TILE, half + 0.015 + v * 0.47],
  });
}

/**
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {{length: number, open?: boolean, code: string}} spec  code: ISO size-type shown on the door ('22G1', '45G1')
 */
export function buildContainer(kit, spec) {
  const L = spec.length;
  const HX = L / 2;
  const open = !!spec.open;
  const paint = kit.surface('painted_metal', { tinted: true });
  const roofing = kit.surface('metal_corrugated', { tinted: true });
  const WHITE = 0xffffff;
  const SHADE = 0xd9d9d9;
  const DARK = 0x1a1a1a;

  // ---- frame -----------------------------------------------------------------
  // The enterable unit's collision walls are 8 cm thick, so at its doorway the posts are that
  // slim J-bar and the fittings are narrowed to match: nothing solid stands in the opening.
  const doorPost = open ? 0.08 : POST;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pw = sx > 0 ? doorPost : POST;
      const fw = sx > 0 && open ? 0.105 : FIT[2];
      const x = sx * (HX - POST / 2);
      const z = sz * (HZ - pw / 2);
      // Only the two outward faces of a post and the three of a fitting can be seen. A doorway post
      // of the open unit also shows the face that looks into the opening.
      const out = `${sx > 0 ? 'px' : 'nx'} ${sz > 0 ? 'pz' : 'nz'}`;
      const jamb = open && sx > 0 ? ` ${sz > 0 ? 'nz' : 'pz'}` : '';
      kit.box(paint, [x, HT / 2, z], [POST, HT - FIT[1] * 2 + 0.01, pw], { bevel: 0.012, faces: out + jamb, color: SHADE, grain: 'y' });
      for (const y of [FIT[1] / 2, HT - FIT[1] / 2]) {
        // The face of a fitting that looks along the post is hidden by it on the closed units; on
        // the open one it would poke through the lining into the room, so it is left out.
        const inward = open ? '' : ` ${y > 1 ? 'ny' : 'py'}`;
        kit.box(paint, [sx * (HX - FIT[0] / 2), y, sz * (HZ - fw / 2)], [FIT[0], FIT[1], fw], { bevel: 0.01, faces: `${out} ${y > 1 ? 'py' : 'ny'}${inward}${jamb}`, color: 0xc4c4c4 });
        // Twist-lock apertures on the two outer faces.
        kit.quad(paint, ...slotQuad([sx * (HX + 0.0015), y, sz * (HZ - fw / 2)], 'x', sx, fw * 0.43, 0.05), { color: DARK });
        kit.quad(paint, ...slotQuad([sx * (HX - FIT[0] / 2), y, sz * (HZ + 0.0015)], 'z', sz, 0.08, 0.05), { color: DARK });
      }
    }
  }
  const inner = L - POST * 2;
  for (const sz of [-1, 1]) {
    kit.box(paint, [0, RAIL_BOTTOM / 2, sz * (HZ - 0.03)], [inner, RAIL_BOTTOM, 0.06], { faces: `${sz > 0 ? 'pz' : 'nz'} py`, color: SHADE, grain: 'x' });
    kit.box(paint, [0, HT - RAIL_TOP / 2, sz * (HZ - 0.03)], [inner, RAIL_TOP, 0.06], { faces: `${sz > 0 ? 'pz' : 'nz'} py ny`, color: SHADE, grain: 'x' });
    if (L < 8) {
      // Fork pockets of the 20 ft unit.
      for (const x of [-1.03, 1.03]) kit.quad(paint, ...slotQuad([x, 0.085, sz * (HZ + 0.0015)], 'z', sz, 0.36, 0.105), { color: DARK });
    }
  }
  const innerZ = W - POST * 2;
  // Front (blind) end: sill and header.
  kit.box(paint, [-HX + 0.03, RAIL_BOTTOM / 2, 0], [0.06, RAIL_BOTTOM, innerZ], { faces: 'nx py', color: SHADE, grain: 'z' });
  kit.box(paint, [-HX + 0.03, HT - RAIL_TOP / 2, 0], [0.06, RAIL_TOP, innerZ], { faces: 'nx py ny', color: SHADE, grain: 'z' });
  // Door end: a deeper sill and header that the doors close against. On the open unit the header
  // is exactly the roof's collision slab (8 cm): nothing solid hangs into the doorway.
  const header = open ? 0.08 : 0.11;
  const doorZ = W - doorPost * 2;
  kit.box(paint, [HX - 0.04, RAIL_BOTTOM / 2, 0], [0.08, RAIL_BOTTOM, doorZ], { faces: 'px nx py', color: SHADE, grain: 'z' });
  kit.box(paint, [HX - 0.04, HT - header / 2, 0], [0.08, header, doorZ], { faces: 'px nx py ny', color: SHADE, grain: 'z' });

  // ---- walls -------------------------------------------------------------------
  const y0 = RAIL_BOTTOM;
  const y1 = HT - RAIL_TOP;
  ribbed(kit, roofing, (s, y) => [-HX + POST + s, y, HZ - PANEL], inner, y0, y1, { color: WHITE });
  ribbed(kit, roofing, (s, y) => [-HX + POST + s, y, -(HZ - PANEL)], inner, y0, y1, { color: WHITE, flip: true });
  ribbed(kit, roofing, (s, y) => [-(HX - PANEL), y, -HZ + POST + s], innerZ, y0, y1, { color: WHITE });
  // Roof: a ribbed sheet a little below the top of the rails.
  kit.box(roofing, [0, HT - 0.012, 0], [L - 0.1, 0.01, W - 0.1], { faces: 'py', color: 0xe6e6e6, grain: 'x' });

  /** Stencil ink that reads on the instance's paint. */
  const ink = (inst) => (inst.variant === 'white' || inst.variant === 'yellow' ? STENCIL.black : STENCIL.white);
  if (open) openInterior(kit, paint, roofing, L, y0, y1);
  else closedDoors(kit, paint, HX, spec.code, ink);

  // ---- markings ------------------------------------------------------------------
  const operator = (inst) => OPERATORS[inst.seed % OPERATORS.length];
  const serial = (inst) => `${operator(inst)} ${String(100000 + ((inst.seed >>> 3) % 899999)).replace(/(\d{3})(\d{3})/, '$1 $2')} ${(inst.seed >>> 9) % 10}`;
  for (const sz of [-1, 1]) {
    const z = sz * (HZ - PANEL + 0.001);
    // The line's name across the upper half of the wall, big enough to read down a quay.
    kit.label(operator, { at: [sz * -(HX - Math.min(HX, 2.2)), HT * 0.6, z], normal: [0, 0, sz], height: 0.5, color: ink, opacity: 0.8 });
    // Operator serial top right (seen from outside), size code under it.
    // On the open unit the +Z leaf is folded back over that corner: the serial moves along.
    const shift = open && sz > 0 ? 1.35 : 0;
    kit.label(serial, { at: [sz * (HX - 1.25 - shift), HT - 0.36, z], normal: [0, 0, sz], height: 0.13, color: ink, opacity: 0.86 });
    kit.label(spec.code, { at: [sz * (HX - 0.62 - shift), HT - 0.56, z], normal: [0, 0, sz], height: 0.1, color: ink, opacity: 0.8 });
    // Weather: rust weeping from the top rail, grime along the bottom.
    for (let i = 0; i < Math.round(L / 2.2); i++) {
      const x = -HX + 0.6 + kit.rng.range(0, L - 1.2);
      kit.mark('rust_streak', { at: [x, HT - RAIL_TOP - 0.3 - kit.rng.range(0, 0.1), z], normal: [0, 0, sz], size: [kit.rng.range(0.1, 0.2), kit.rng.range(0.5, 0.8)], opacity: 0.7 });
    }
    kit.mark('water_stain', { at: [kit.rng.range(-HX + 1, HX - 1), HT * 0.55, z], normal: [0, 0, sz], size: [0.9, 1.5], opacity: 0.4 });
    kit.mark('grime', { at: [0, RAIL_BOTTOM + 0.2, z], normal: [0, 0, sz], size: [inner, 0.42], opacity: 0.55 });
  }
}

/** Corners of a small dark rectangle lying on an X or Z face, counter-clockwise seen from outside. */
function slotQuad(at, axis, sign, width, height) {
  const [x, y, z] = at;
  const hw = width / 2;
  const hh = height / 2;
  if (axis === 'x') {
    const a = [x, y - hh, z + sign * hw];
    const b = [x, y - hh, z - sign * hw];
    return [a, b, [x, y + hh, z - sign * hw], [x, y + hh, z + sign * hw]];
  }
  const a = [x - sign * hw, y - hh, z];
  const b = [x + sign * hw, y - hh, z];
  return [a, b, [x + sign * hw, y + hh, z], [x - sign * hw, y + hh, z]];
}

/** Two door leaves closed on the +X end, each with two lock rods, keepers, a handle and three hinges. */
function closedDoors(kit, paint, HX, code, ink) {
  const y0 = RAIL_BOTTOM + 0.005;
  const y1 = HT - 0.115;
  const leafW = (W - POST * 2 - 0.016) / 2;
  const face = HX - 0.02; // door skin: 2 cm inside the collision face, the rods stand 1 cm proud of it
  for (const s of [-1, 1]) {
    const zc = s * (leafW / 2 + 0.004);
    kit.box(paint, [face - 0.02, (y0 + y1) / 2, zc], [0.04, y1 - y0, leafW], { bevel: 0.008, faces: 'px py ny pz nz', color: 0xffffff, grain: 'y' });
    // Pressed stiffening ribs across the leaf.
    for (const y of [0.62, 1.3, 1.98]) kit.box(paint, [face + 0.002, y, zc], [0.012, 0.09, leafW - 0.16], { faces: 'px py ny', color: 0xf0f0f0 });
    for (const off of [0.22, 0.42]) {
      const z = s * (leafW + 0.004 - off * leafW * 2);
      // Lock rod with cam ends, keepers on sill and header, two guides.
      kit.cylinder(paint, [face + 0.017, y0 - 0.06, z], 0.014, y1 - y0 + 0.12, { segs: 5, caps: 'none', color: 0x9c9c9c });
      for (const y of [y0 - 0.045, y1 + 0.045]) kit.box(paint, [face + 0.014, y, z], [0.03, 0.07, 0.085], { faces: `px pz nz ${y > 1 ? 'ny' : 'py'}`, color: 0x8a8a8a });
      for (const y of [0.42, 2.12]) kit.box(paint, [face + 0.012, y, z], [0.026, 0.05, 0.07], { color: 0x8a8a8a, faces: 'px pz nz' });
      // Handle: a flat bar folded against the door, held by a catch.
      const hy = 1.08 + (off < 0.3 ? 0 : 0.12);
      kit.box(paint, [face + 0.02, hy, z - s * 0.19], [0.012, 0.03, 0.4], { color: 0x9c9c9c, faces: 'px py ny' });
      kit.box(paint, [face + 0.016, hy, z - s * 0.34], [0.024, 0.07, 0.05], { color: 0x8a8a8a, faces: 'px pz nz py' });
    }
    for (const y of [0.42, 1.3, 2.18]) kit.box(paint, [face - 0.004, y, s * (leafW + 0.02)], [0.046, 0.11, 0.07], { faces: `px py ny ${s > 0 ? 'nz' : 'pz'}`, color: 0xbdbdbd });
  }
  // Door data panel between the lock rods: size code and the weights block; operator on the other leaf.
  const x = face + 0.0015;
  const zl = 0.383;
  const data = { normal: [1, 0, 0], maxWidth: 0.36, color: ink };
  kit.label(code, { ...data, at: [x, 2.2, zl], height: 0.1, opacity: 0.85 });
  kit.label((inst) => `MAX GR ${30 + (inst.seed % 3)} 480 KG`, { ...data, at: [x, 1.8, zl], height: 0.05, opacity: 0.8 });
  kit.label((inst) => `TARE ${2 + (inst.seed % 2)} ${200 + (inst.seed % 7) * 10} KG`, { ...data, at: [x, 1.72, zl], height: 0.05, opacity: 0.8 });
  kit.label('CU CAP 33.2 CBM', { ...data, at: [x, 1.64, zl], height: 0.05, opacity: 0.8 });
  kit.label((inst) => OPERATORS[inst.seed % OPERATORS.length], { ...data, at: [x, 2.2, -zl], height: 0.11, opacity: 0.85 });
  kit.label('LINES', { ...data, at: [x, 2.07, -zl], height: 0.06, opacity: 0.8 });
  kit.mark('rust_streak', { at: [x, 1.5, -0.9], normal: [1, 0, 0], size: [0.12, 0.7], opacity: 0.6 });
}

/** The enterable unit: plank floor, ribbed lining, both leaves folded back flat against the sides. */
function openInterior(kit, paint, roofing, L, y0, y1) {
  const HX = L / 2;
  const floor = kit.surface('wood_planks');
  const LINING = 0x7c7c7c;
  // The cavity is exactly the collision's: walls and roof 8 cm thick, floor at 0.16.
  const WALL = 0.08;
  const zi = HZ - WALL;
  const xi = -(HX - WALL);
  // Floor: plywood planks running the length, their top on the collision floor (0.16).
  kit.box(floor, [0.02, 0.15, 0], [L - 0.12, 0.02, zi * 2], { faces: 'py px', color: 0x7d6444, grain: 'x' });
  // Inside faces of the walls and roof. The linings meet each other in the two blind corners and
  // run to the door posts (the corner posts carry outward faces only, so a lining that stopped at
  // a post would leave a slit to the outside).
  const sideLen = HX - POST - xi;
  ribbed(kit, roofing, (s, y) => [xi + s, y, zi], sideLen, y0, y1 - 0.01, { color: LINING, flip: true });
  ribbed(kit, roofing, (s, y) => [xi + s, y, -zi], sideLen, y0, y1 - 0.01, { color: LINING });
  ribbed(kit, roofing, (s, y) => [xi, y, -zi + s], zi * 2, y0, y1 - 0.01, { color: LINING, flip: true });
  kit.box(paint, [0, HT - WALL + 0.005, 0], [L - 0.14, 0.01, zi * 2], { faces: 'ny', color: 0x7a7a7a, grain: 'x' });
  // Leaves swung 270 degrees and pinned to the side walls: we see their plain inner skins.
  const leafW = (W - POST * 2 - 0.016) / 2;
  const leafH = HT - 0.115 - RAIL_BOTTOM - 0.005;
  for (const s of [-1, 1]) {
    kit.box(paint, [HX - 0.05 - leafW / 2, RAIL_BOTTOM + 0.005 + leafH / 2, s * (HZ + 0.009)], [leafW, leafH, 0.018], { bevel: 0.006, color: 0xe2e2e2, grain: 'y' });
    for (const y of [0.42, 1.3, 2.18]) kit.box(paint, [HX - 0.03, y, s * (HZ + 0.004)], [0.07, 0.11, 0.03], { faces: `${s > 0 ? 'pz' : 'nz'} px nx py ny`, color: 0xbdbdbd });
    // Tie-back hook holding the leaf.
    kit.box(paint, [HX - 0.08 - leafW, 1.25, s * (HZ + 0.0115)], [0.05, 0.03, 0.015], { color: 0x8a8a8a });
    kit.label('KEEP DOORS SECURED', { at: [HX - 0.05 - leafW / 2, 1.86, s * (HZ + 0.0185)], normal: [0, 0, s], height: 0.055, color: STENCIL.white, opacity: 0.7 });
  }
}
