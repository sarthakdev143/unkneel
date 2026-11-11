// Hammer-12 pump-action shotgun (12 gauge, 0.98 m): a round-topped alloy
// receiver with a real ejection port on the right and a loading gate
// underneath, a parkerised barrel under a perforated heat shield, a six-round
// magazine tube carrying a ribbed polymer fore-end (the `pump` part, which
// takes the action bars and the bolt back with it), a ghost-ring sight behind
// a short top rail, a six-shell carrier on the left of the receiver, a fixed
// pistol-grip stock and a toothed breaching muzzle.

import {
  extrude, box, slotPts, rectPts, picatinny, RAIL_HEIGHT, pins, screw, button, pad, deflector, slingLoop,
  pistolGrip, triggerGuard, trigger, boltCarrier,
} from './parts.js';

const BORE = 0.052;
const TUBE = BORE - 0.029; // axis of the magazine tube
const R_TUBE = 0.0128;
const TOP = BORE + 0.0185; // flat top of the receiver
const BOT = 0.008; // underside of the receiver
const W = 0.04;
const Z_REAR = 0.04;
const Z_FRONT = -0.2;
const Z_CROWN = -0.632; // barrel crown, inside the breaching device
const Z_MUZZLE = -0.68;
const Z_BUTT = 0.3;
const PORT = { z0: -0.178, z1: -0.098, y0: BORE - 0.011, y1: BORE + 0.0105 }; // ejection port, right side
const GATE = { z0: -0.19, z1: -0.112, hw: 0.0115 }; // loading gate, underneath
const FORE = { z0: -0.49, z1: -0.29 }; // fore-end at rest
const TRAVEL = 0.086;
const SIGHT_Y = TOP - 0.0002 + RAIL_HEIGHT + 0.0105; // line of sight through the ghost ring
const Z_RING = 0.006;
const HULL = 0x66251f; // shell hulls: the brick red plastic of the loose `shell_12g`
const DEG = Math.PI / 180;

/**
 * A sheet wrapped around the barrel axis: a flat perforated plate is built
 * and then rolled, so its slots stay true and its normals stay smooth.
 * Angles are measured from straight up, positive toward +X; `holes` are
 * outlines in `[z, arc length]`.
 * @param {import('./parts.js').Pen} pen
 * @param {{y: number, r: number, wall: number, z0: number, z1: number, a0: number, a1: number, holes?: Array<Array<number[]>>}} o
 */
function wrapPlate(pen, o) {
  if (pen.skip(o)) return;
  const R = o.r;
  const s0 = o.a0 * R;
  const s1 = o.a1 * R;
  const geo = extrude([[o.z0, s0], [o.z1, s0], [o.z1, s1], [o.z0, s1]], -o.wall, 0, { holes: o.holes, bevel: 0 });
  const p = geo.p;
  const n = geo.n;
  for (let k = 0; k < p.length; k += 3) {
    const a = p[k + 1] / R;
    const r = R + p[k + 2];
    const c = Math.cos(a);
    const s = Math.sin(a);
    const z = p[k];
    const nz = n[k];
    const nt = n[k + 1];
    const nr = n[k + 2];
    p[k] = r * s;
    p[k + 1] = o.y + r * c;
    p[k + 2] = z;
    n[k] = nt * c + nr * s;
    n[k + 1] = nr * c - nt * s;
    n[k + 2] = nz;
  }
  pen.add(geo);
}

/** One 12 gauge shell standing on end, brass up, centred on `at`. */
function shell(kit, at) {
  const seg = 12;
  kit.pen('plastic', { tint: HULL }).lathe([[0.019, 0.0101], [-0.03, 0.0101], [-0.033, 0.0092], [-0.035, 0.0058], [-0.0338, 0]], { axis: 'y', at, seg, cap0: false, smooth: 1.2 });
  kit.pen('brass').lathe([[0.019, 0.0103], [0.0328, 0.0103], [0.0334, 0.0112], [0.035, 0.0112], [0.035, 0.0036], [0.0345, 0.0033], [0.0345, 0]], { axis: 'y', at, seg, cap0: false });
}

/**
 * The receiver: one round-topped cross-section in five lengths. Where the
 * ejection port and the loading gate are, the section is cut open onto the
 * hollow the bolt runs in.
 * @param {import('./parts.js').Kit} kit
 */
function receiverBody(kit) {
  const pen = kit.pen('alloy');
  const hw = W / 2;
  const rt = 0.011;
  const rb = 0.003;
  const solid = kit.round([[-hw, BOT, rb], [hw, BOT, rb], [hw, TOP, rt], [-hw, TOP, rt]], 4);
  if (kit.lod > 0) {
    pen.extrudeZ(solid, Z_FRONT, Z_REAR);
    return;
  }
  const iw = hw - 0.0032;
  const lw = GATE.hw;
  const cy0 = BOT + 0.0035;
  const cy1 = BORE + 0.0125;
  const e = 0.0009;
  const { y0, y1 } = PORT;
  const gateOpen = kit.round([[lw, BOT, e], [hw, BOT, rb], [hw, TOP, rt], [-hw, TOP, rt], [-hw, BOT, rb], [-lw, BOT, e], [-lw, cy0], [-iw, cy0], [-iw, cy1], [iw, cy1], [iw, cy0], [lw, cy0]], 4);
  const bothLow = kit.round([[lw, BOT, e], [hw, BOT, rb], [hw, y0, e], [iw, y0], [iw, cy0], [lw, cy0]], 4);
  const bothHigh = kit.round([[hw, y1, e], [hw, TOP, rt], [-hw, TOP, rt], [-hw, BOT, rb], [-lw, BOT, e], [-lw, cy0], [-iw, cy0], [-iw, cy1], [iw, cy1], [iw, y1]], 4);
  const portOpen = kit.round([[hw, y0, e], [hw, BOT, rb], [-hw, BOT, rb], [-hw, TOP, rt], [hw, TOP, rt], [hw, y1, e], [iw, y1], [iw, cy1], [-iw, cy1], [-iw, cy0], [iw, cy0], [iw, y0]], 4);
  pen.extrudeZ(solid, Z_FRONT, GATE.z0, { bevel: 0, bevel0: 0.0012 });
  pen.extrudeZ(gateOpen, GATE.z0, PORT.z0, { bevel: 0 });
  pen.extrudeZ(bothLow, PORT.z0, GATE.z1, { bevel: 0, cap0: false, cap1: false });
  pen.extrudeZ(bothHigh, PORT.z0, GATE.z1, { bevel: 0, cap0: false, cap1: false });
  pen.extrudeZ(portOpen, GATE.z1, PORT.z1, { bevel: 0 });
  pen.extrudeZ(solid, PORT.z1, Z_REAR, { bevel: 0, bevel1: 0.0012 });
}

/** Cross-section of the fore-end: a faceted sleeve round the magazine tube with a channel for the barrel. */
function foreSection(kit, grow) {
  const a = 0.0245 + grow;
  const yb = TUBE - 0.0265 - grow;
  const yt = BORE - 0.007 + Math.min(grow, 0.001);
  const rc = 0.0142;
  const xe = Math.sqrt(rc * rc - (BORE - yt) ** 2);
  const pts = [[-0.016, yb, 0.012], [0.016, yb, 0.012], [a, TUBE - 0.011, 0.014], [a - 0.001, yt, 0.004], [xe, yt]];
  for (const deg of [-50, -70, -90, -110, -130]) pts.push([Math.cos(deg * DEG) * rc, BORE + Math.sin(deg * DEG) * rc]);
  pts.push([-xe, yt], [-a + 0.001, yt, 0.004], [-a, TUBE - 0.011, 0.014]);
  return kit.round(pts, kit.detail ? 2 : 1);
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'hammer',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hw = W / 2;
    const railTop = TOP - 0.0002 + RAIL_HEIGHT;

    // ── Receiver, with the shell lifter closing the loading gate.
    receiverBody(kit);
    kit.anchor('ejection', [hw, (PORT.y0 + PORT.y1) / 2, (PORT.z0 + PORT.z1) / 2]);
    kit.anchor('port', [0, BOT, (GATE.z0 + GATE.z1) / 2 + 0.012], [0.2, 0, 0]);
    kit.anchor('gripR', [0, 0, 0]);
    if (kit.detail) {
      const g = GATE;
      steel.extrudeY(kit.round([[-g.hw + 0.0006, g.z1 - 0.0015, 0.002], [g.hw - 0.0006, g.z1 - 0.0015, 0.002], [g.hw - 0.0006, g.z0 + 0.004, 0.001], [0.0042, g.z0 + 0.004, 0.001], [0.0042, g.z0 + 0.034, 0.004], [-0.0042, g.z0 + 0.034, 0.004], [-0.0042, g.z0 + 0.004, 0.001], [-g.hw + 0.0006, g.z0 + 0.004, 0.001]], 2), BOT + 0.0014, BOT + 0.003, { bevel: 0.0005, fine: true });
      // Side plates over the trigger group with its two pins, a take-down screw at the barrel ring.
      alloy.extrudeX(kit.round([[0.03, BOT + 0.0025, 0.002], [-0.104, BOT + 0.0025, 0.002], [-0.104, BOT + 0.019, 0.004], [-0.062, BOT + 0.026, 0.006], [0.03, BOT + 0.026, 0.003]], 2), hw - 0.0005, hw + 0.001, { bevel: 0, bevel1: 0.0008, cap0: false, mirrorX: true, fine: true });
      pins(kit, [[-0.026, 0.021, 0.003], [-0.088, 0.019, 0.003]], { x: hw + 0.001, finish: 'gunmetal' });
      screw(steel, { at: [hw, BORE + 0.006, Z_FRONT + 0.012], r: 0.0028 });
      // Right wall: a lip under the ejection port, the deflector behind it, a stiffening rib.
      alloy.box(0.0018, 0.0026, PORT.z1 - PORT.z0 + 0.01, { at: [hw + 0.0003, PORT.y0 - 0.003, (PORT.z0 + PORT.z1) / 2 + 0.001], bevel: 0.0007, fine: true });
      deflector(kit, { x: hw, y: BORE, z: PORT.z1 + 0.015, len: 0.012, out: 0.0042, h: 0.015 });
      alloy.box(0.0014, 0.0032, 0.098, { at: [hw + 0.0002, BORE + 0.0045, -0.03], bevel: 0.0006, fine: true });
    }

    // ── Trigger plate, guard, trigger and grip.
    poly.extrudeX(kit.round([[0.032, BOT + 0.001], [-0.111, BOT + 0.001], [-0.1115, -0.002, 0.003], [-0.036, -0.002, 0.003], [0.004, 0.003, 0.004], [0.032, 0.006, 0.003]]), -0.0155, 0.0155, { bevel: 0.0016 });
    triggerGuard(kit, { z0: -0.04, z1: -0.108, y: -0.002, drop: 0.033, width: 0.016, thick: 0.0046, r: 0.012 });
    trigger(kit, { at: [0, 0.002, -0.071], len: 0.023, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.1, depth: 0.045, width: 0.031, rake: 0.3, texture: 'both', backstrap: true });
    // Cross-bolt safety behind the trigger, action release ahead of the guard on the left.
    if (kit.detail) {
      button(steel, { at: [0.0155, 0.003, -0.03], r: 0.0034, h: 0.0016, seg: 10, mirrorX: true });
    }
    pad(kit, { at: [-0.0155, 0.002, -0.104], side: -1, w: 0.011, h: 0.006, ribs: 4, finish: 'gunmetal' });

    // ── Barrel, magazine tube and the clamp that ties them together.
    const barrelPts = [[Z_FRONT + 0.006, 0.0134], [-0.252, 0.0134], [-0.262, 0.0124], [-0.5, 0.0117], [Z_CROWN, 0.0114]];
    if (kit.detail) barrelPts.push([Z_CROWN, 0.0093], [Z_CROWN + 0.05, 0.0093], [Z_CROWN + 0.05, 0]);
    steel.lathe(barrelPts, { at: [0, BORE, 0], seg: 18, cap0: false });
    steel.lathe([[Z_FRONT + 0.002, 0.0172], [Z_FRONT - 0.0085, 0.0172], [Z_FRONT - 0.01, 0.0158]], { at: [0, BORE, 0], seg: 16, cap0: false });
    steel.lathe([[Z_FRONT + 0.004, R_TUBE], [-0.644, R_TUBE]], { at: [0, TUBE, 0], seg: 16, cap0: false, cap1: false });
    steel.lathe([[-0.642, 0.0138], [-0.659, 0.0138]], { at: [0, TUBE, 0], seg: 14, flat: true });
    if (kit.detail) steel.box(0.0012, 0.0052, 0.0012, { at: [0, TUBE, -0.6634], bevel: 0, fine: true });
    steel.lathe([[-0.659, 0.0122], [-0.6625, 0.0122], [-0.6645, 0.0104], [-0.6645, 0.0048], [-0.6628, 0.0042], [-0.6628, 0]], { at: [0, TUBE, 0], seg: 14, cap0: false });
    alloy.extrudeZ(kit.round(rectPts(-0.0166, TUBE - R_TUBE - 0.0034, 0.0166, BORE + 0.0152, 0.0158), 4), -0.574, -0.556, { bevel: 0.0014 });
    if (kit.detail) {
      alloy.box(0.006, 0.012, 0.012, { at: [0.0178, (BORE + TUBE) / 2 + 0.002, -0.565], bevel: 0.0014, fine: true });
      screw(steel, { at: [0.0208, (BORE + TUBE) / 2 + 0.002, -0.565], r: 0.003 });
    }
    slingLoop(kit, { at: [-0.0205, (BORE + TUBE) / 2 - 0.002, -0.565], w: 0.024, h: 0.012, wire: 0.0028, plane: 'x', finish: 'gunmetal' });

    // ── Breaching muzzle: a stand-off sleeve with a crown of teeth.
    const rB = 0.0152;
    const boreB = 0.0102;
    const zR = -0.622;
    const zT = -0.671;
    if (kit.detail) {
      steel.lathe([[zR, 0.0116], [zR, 0.0142], [zR - 0.003, rB], [zR - 0.0125, rB], [zR - 0.0135, rB - 0.0013], [zR - 0.0165, rB - 0.0013], [zR - 0.0175, rB], [zT, rB], [zT, boreB], [Z_CROWN, boreB]], { at: [0, BORE, 0], seg: 16, cap0: false, cap1: false });
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const tooth = box(rB - boreB, 0.0064, Z_MUZZLE - zT - 0.001, { bevel: 0.0012 }).translate((rB + boreB) / 2, 0, 0);
        steel.add(tooth, { rot: [0, 0, a], at: [0, BORE, (zT + Z_MUZZLE) / 2 + 0.0005] });
      }
      steel.lathe([[zR - 0.022, rB + 0.0009], [zR - 0.036, rB + 0.0009]], { at: [0, BORE, 0], seg: 16, flat: true, fine: true });
    } else {
      steel.lathe([[zR, rB], [Z_MUZZLE, rB]], { at: [0, BORE, 0], seg: 12 });
    }
    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);

    // ── Heat shield: slotted sheet rolled over the top of the barrel. Narrow
    //    strips keep it round: slotted ones alternate with plain webs.
    const shield = { y: BORE, r: 0.0172, wall: 0.0012, z0: -0.512, z1: -0.214 };
    if (kit.detail) {
      const pitch = 0.034;
      const zMid = (shield.z0 + shield.z1) / 2;
      let a = -100;
      let row = 0;
      for (const w of [8, 24, 16, 24, 16, 24, 16, 24, 16, 24, 8]) {
        const holes = [];
        if (w === 24) {
          const n = row % 2 ? 7 : 8;
          for (let j = 0; j < n; j++) holes.push(slotPts(zMid + (j - (n - 1) / 2) * pitch, (a + 12) * DEG * shield.r, 0.022, 0.005, 1));
          row++;
        }
        wrapPlate(alloy, { ...shield, a0: a * DEG, a1: (a + w) * DEG, holes });
        a += w;
      }
      // Clamp straps at both ends.
      for (const z of [shield.z0 + 0.004, shield.z1 - 0.012]) {
        for (let k = 0; k < 8; k++) wrapPlate(steel, { y: BORE, r: 0.0181, wall: 0.0022, z0: z, z1: z + 0.008, a0: (-104 + k * 26) * DEG, a1: (-78 + k * 26) * DEG });
      }
    } else {
      for (let k = 0; k < 4; k++) wrapPlate(alloy, { ...shield, a0: (-100 + k * 50) * DEG, a1: (-50 + k * 50) * DEG });
    }

    // ── Top rail and sights: a ghost ring between ears, a winged blade with a white dot.
    picatinny(kit, { z0: -0.03, z1: Z_FRONT + 0.008, y: TOP - 0.0002 });
    const zr = Z_RING;
    alloy.box(0.0245, 0.0068, 0.036, { at: [0, TOP + 0.003, zr - 0.002], bevel: 0.0016 });
    alloy.extrudeX(kit.round([[zr + 0.011, TOP + 0.004], [zr - 0.016, TOP + 0.004], [zr - 0.009, SIGHT_Y + 0.0046, 0.004], [zr + 0.006, SIGHT_Y + 0.0046, 0.004]]), 0.0102, 0.0123, { bevel: 0.0007, mirrorX: true });
    alloy.cyl(0.0066, 0.003, { at: [0, SIGHT_Y, zr], seg: 18, bore: 0.0047, bevel: 0.0006 });
    alloy.box(0.0046, SIGHT_Y - 0.0062 - (TOP + 0.006), 0.003, { at: [0, (SIGHT_Y - 0.0062 + TOP + 0.006) / 2, zr], bevel: 0.0005 });
    if (kit.detail) {
      // Windage screw on the right, clamp screws along the base.
      alloy.lathe([[0.0118, 0.0042], [0.0152, 0.0042], [0.0158, 0.0034]], { axis: 'x', at: [0, TOP + 0.0092, zr - 0.003], seg: 8, flat: true, cap0: false, fine: true });
      for (const z of [zr - 0.014, zr + 0.01]) screw(steel, { at: [0.01225, TOP + 0.0028, z], r: 0.002, h: 0.0006, mirrorX: true });
    }
    kit.anchor('sight', [0, SIGHT_Y, zr + 0.095]);
    const zf = -0.606;
    const yf = BORE + 0.011;
    steel.lathe([[zf + 0.014, 0.0131], [zf - 0.014, 0.0131]], { at: [0, BORE, 0], seg: 16 });
    alloy.box(0.021, 0.008, 0.03, { at: [0, yf + 0.003, zf], bevel: 0.0016 });
    alloy.extrudeX(kit.round([[zf + 0.014, yf + 0.005], [zf - 0.014, yf + 0.005], [zf - 0.0135, yf + 0.011, 0.002], [zf - 0.0065, SIGHT_Y, 0.0008], [zf + 0.0005, SIGHT_Y, 0.0008], [zf + 0.009, yf + 0.011, 0.004]]), -0.0016, 0.0016, { bevel: 0.0005 });
    alloy.extrudeX(kit.round([[zf + 0.011, yf + 0.005], [zf - 0.012, yf + 0.005], [zf - 0.008, SIGHT_Y + 0.0035, 0.004], [zf + 0.004, SIGHT_Y + 0.0035, 0.004]]), 0.0083, 0.0105, { bevel: 0.0007, mirrorX: true });
    if (kit.detail) button(kit.pen('sight_dot'), { axis: 'z', at: [0, SIGHT_Y - 0.0021, zf + 0.0023], r: 0.0012, h: 0.0003, seg: 8 });

    // ── Shell carrier: a plate bolted to the left wall and a yoke holding six shells, brass up,
    //    hung low enough to stay out of the sight picture.
    const xc = -hw - 0.0152;
    const ys = 0.035; // middle of the shells
    const zShell = (k) => -0.172 + k * 0.0245;
    if (kit.detail) {
      alloy.extrudeX(kit.round(rectPts(-0.193, ys - 0.022, -0.029, ys + 0.017, 0.004), 2), -hw - 0.004, -hw + 0.0005, { bevel: 0, bevel0: 0.001 });
      // The yoke hugs each shell: six loops joined by short webs.
      const holes = [];
      const yoke = [[-hw - 0.0035, zShell(0) - 0.0135], [xc - 0.0073, zShell(0) - 0.0135, 0.003]];
      for (let k = 0; k < 6; k++) {
        const ring = [];
        for (let j = 0; j < 10; j++) ring.push([xc + Math.cos((j / 10) * Math.PI * 2) * 0.0105, zShell(k) + Math.sin((j / 10) * Math.PI * 2) * 0.0105]);
        holes.push(ring);
        for (let j = -2; j <= 2; j++) yoke.push([xc - Math.cos(j * 27.5 * DEG) * 0.0128, zShell(k) + Math.sin(j * 27.5 * DEG) * 0.0128]);
      }
      yoke.push([xc - 0.0073, zShell(5) + 0.0135, 0.003], [-hw - 0.0035, zShell(5) + 0.0135]);
      poly.extrudeY(kit.round(yoke, 2), ys - 0.012, ys + 0.008, { holes, bevel: 0.0012, holeBevel: 0.0006, smooth: 1.0 });
      for (let k = 0; k < 6; k++) shell(kit, [xc, ys, zShell(k)]);
      for (const [z, y] of [[-0.1895, ys + 0.012], [-0.1895, ys - 0.017], [-0.0325, ys + 0.012], [-0.0325, ys - 0.017]]) screw(steel, { at: [-hw - 0.004, y, z], r: 0.0024, h: -0.0008 });
    } else {
      poly.block(-hw - 0.027, ys - 0.033, -0.185, -hw, ys + 0.019, -0.036);
      kit.pen('brass').block(-hw - 0.026, ys + 0.019, -0.184, -hw - 0.004, ys + 0.035, -0.037);
    }

    // ── Stock: one polymer moulding from the receiver to a ribbed butt pad, with a
    //    cheek riser, a grip panel on each side and a sling slot through the toe.
    const zs = Z_REAR - 0.004;
    const zPad = Z_BUTT - 0.017;
    const comb = TOP - 0.009;
    const toe = comb - 0.128;
    const ws = 0.037;
    const slot = kit.round([[0.238, 0.004, 0.004], [0.268, 0.004, 0.004], [0.268, -0.03, 0.004], [0.256, -0.03, 0.004]], 2);
    poly.extrudeX(kit.round([[zs, TOP - 0.004], [zPad, comb, 0.003], [zPad, toe, 0.003], [zPad - 0.03, toe, 0.014], [0.072, 0.018, 0.028], [zs, 0.021]], 4), -ws / 2, ws / 2, { holes: [slot], bevel: ws * 0.18, holeBevel: 0.0016 });
    poly.extrudeX(kit.round([[zPad + 0.002, comb + 0.001], [Z_BUTT, comb - 0.005, 0.005], [Z_BUTT + 0.001, (comb + toe) / 2, 0.08], [Z_BUTT, toe + 0.005, 0.006], [zPad + 0.002, toe - 0.001]]), -ws * 0.49, ws * 0.49, { bevel: 0.0035 });
    alloy.extrudeX(kit.round(rectPts(zPad - 0.0005, toe - 0.0006, zPad + 0.0025, comb + 0.0006, 0.001), 1), -ws * 0.47, ws * 0.47, { bevel: 0.0008 });
    alloy.extrudeZ(kit.round(rectPts(-0.0195, 0.0165, 0.0195, TOP - 0.002, 0.008), 3), Z_REAR - 0.001, Z_REAR + 0.0045, { bevel: 0.001 });
    if (kit.detail) {
      for (let k = 0; k < 9; k++) poly.box(ws * 0.8, 0.0034, 0.0024, { at: [0, toe + 0.012 + k * ((comb - toe - 0.024) / 8), Z_BUTT + 0.0006], bevel: 0, fine: true });
      poly.extrudeZ(kit.round([[-0.0165, comb - 0.006, 0.003], [0.0165, comb - 0.006, 0.003], [0.013, comb + 0.0075, 0.007], [-0.013, comb + 0.0075, 0.007]], 3), 0.11, 0.236, { bevel: 0.003, fine: true });
      poly.extrudeX(kit.round([[0.082, 0.046, 0.004], [0.215, 0.043, 0.004], [0.215, -0.022, 0.006], [0.2, -0.03, 0.006], [0.09, 0.02, 0.006]], 2), -ws / 2 - 0.0009, ws / 2 + 0.0009, { bevel: 0.0008, fine: true });
      screw(steel, { at: [ws / 2 + 0.0009, 0.036, 0.1], r: 0.003, mirrorX: true });
      // Grip ribs across the panels, shortening down the wedge.
      for (let k = 0; k < 4; k++) poly.box(ws + 0.0036, 0.003, 0.092 - k * 0.022, { at: [0, 0.03 - k * 0.0125, 0.163 + k * 0.011], bevel: 0.0009, fine: true });
    }
    slingLoop(kit, { at: [-0.0215, 0.042, Z_REAR + 0.002], w: 0.022, h: 0.011, wire: 0.0026, plane: 'x', finish: 'gunmetal' });

    // ── Pump: the fore-end, with the action bars and the bolt it drives.
    const zc = (FORE.z0 + FORE.z1) / 2;
    const foreBottom = TUBE - 0.0265;
    const pump = kit.part('pump', { at: [0, BORE, zc], grab: [0, foreBottom - 0.002, zc], travel: TRAVEL });
    const fore = pump.pen('polymer');
    fore.extrudeZ(foreSection(kit, 0), FORE.z0, FORE.z1, { bevel: 0.002 });
    if (kit.detail) {
      const lip = foreSection(kit, 0.0028);
      fore.extrudeZ(lip, FORE.z0, FORE.z0 + 0.012, { bevel: 0.0018, fine: true });
      fore.extrudeZ(lip, FORE.z1 - 0.012, FORE.z1, { bevel: 0.0018, fine: true });
      const rib = foreSection(kit, 0.0018);
      const n = 7;
      const pitch = (FORE.z1 - FORE.z0 - 0.028) / n;
      for (let k = 0; k < n; k++) {
        const z = FORE.z0 + 0.014 + (k + 0.5) * pitch;
        fore.extrudeZ(rib, z - 0.0058, z + 0.0058, { bevel: 0.0014, fine: true });
      }
    } else {
      // At a distance four broad ribs keep the fore-end reading as a pump.
      const rib = foreSection(kit, 0.0024);
      for (let k = 0; k < 4; k++) fore.extrudeZ(rib, FORE.z0 + 0.014 + k * 0.05, FORE.z0 + 0.036 + k * 0.05);
    }
    const bars = pump.pen('steel_worn');
    bars.block(0.0138, TUBE + 0.001, FORE.z1 - 0.012, 0.0172, TUBE + 0.008, -0.165, { bevel: 0.0008, mirrorX: true });
    boltCarrier(pump, { y: BORE, z0: -0.192, z1: -0.086, r: 0.0108 });
    kit.anchor('gripL', [0, foreBottom - 0.004, zc]);
  },
};
