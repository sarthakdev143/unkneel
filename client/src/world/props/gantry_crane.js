// Rail-mounted container gantry (16 x 14 x 9 m), the landmark of the quay.
// Four lattice legs (corner chords laced round a plated trunk) stand on bogies
// on two rails along Z; each pair of legs is tied by a portal beam and braces,
// well above head height, under an end beam. Twin box girders 11 - 12.5 m up
// span X and carry the walkway, the festooned power cable and the trolley with
// its winch house; the operator's cabin hangs between the girders, and the
// hoist ropes run down to a head block and a container spreader. A caged
// ladder climbs one leg. Only the four legs collide.

import { STENCIL } from './lib/palette.js';
import { dusty, onFace, recolor, marker } from './lib/machine.js';

export const meta = { shading: { ao: 0.55, radius: 0.5, ground: 0.34, groundHeight: 0.7, mottle: 0.07, bleach: 0.04 } };

const LEG_X = 7.5;
const LEG_Z = 4.0;
const LEG_TOP = 11.0;
const BOGIE = 0.62;
const GIRDER_Z = 1.7;
const GIRDER_TOP = 12.5;
const TROLLEY_X = -2.2;
const YEL = 0xb08a30;
const YEL_DARK = 0x977428;
const IRON = 0x2b2d2f;
const GREY = 0x6d7275;
const CABIN = 0xb4b1a6;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  // Only the four legs collide (13.5): the rails, the portal steel and everything overhead are
  // built inside kit.nonSolid(), in the same slot.
  const high = steel;
  const glass = kit.glass();
  const lamp = kit.emissive(0xff3a22, 3);
  const start = marker(steel);
  const yel = () => kit.vary(YEL, 0.05);

  // ---- rails, bogies, legs ---------------------------------------------------------------
  for (const sx of [-1, 1]) {
    kit.box(steel, [sx * LEG_X, 0.02, 0], [0.09, 0.04, 9.0], { faces: 'py px nx', color: 0x4a4038, grain: 'z', solid: false });
    for (const sz of [-1, 1]) {
      const at = [sx * LEG_X, 0, sz * LEG_Z];
      // Bogie: a welded truck with two flanged wheels, buffers fore and aft.
      kit.box(steel, [at[0], 0.36, at[2]], [0.94, 0.5, 0.98], { bevel: 0.03, faces: 'px nx pz nz py', color: IRON, grain: 'z' });
      for (const dz of [-0.27, 0.27]) kit.cylinder(steel, [at[0] - 0.49, 0.2, at[2] + dz], 0.2, 0.98, { axis: 'x', segs: 10, color: 0x55585a });
      // The leg: plated trunk, four corner chords, laced on every face.
      const h = LEG_TOP - BOGIE;
      const panels = 8;
      const pitch = h / panels;
      for (const face of ['px', 'nx', 'pz', 'nz']) {
        onFace(kit, face, 0.5, () => {
          kit.box(steel, [0, BOGIE + h / 2, -0.23], [0.56, h, 0.01], { faces: 'pz', color: kit.scale(YEL, 0.46), grain: 'y' });
          for (const s of [-1, 1]) {
            kit.box(steel, [s * 0.44, BOGIE + h / 2, -0.06], [0.12, h, 0.12], { faces: `pz ${s > 0 ? 'nx' : 'px'}`, color: yel(), grain: 'y' });
          }
          const len = Math.hypot(0.76, pitch);
          const ang = Math.atan2(pitch, 0.76);
          for (let k = 0; k <= panels; k++) {
            kit.box(steel, [0, BOGIE + pitch * k + (k === 0 ? 0.05 : k === panels ? -0.05 : 0), -0.008], [0.76, 0.09, 0.012], { faces: 'pz', color: YEL_DARK, occlude: false });
            if (k < panels) kit.box(steel, [0, BOGIE + pitch * (k + 0.5), -0.01], [len, 0.075, 0.012], { rot: [0, 0, k % 2 ? ang : -ang], faces: 'pz', color: YEL_DARK, occlude: false });
          }
        }, at);
      }
    }
    kit.nonSolid(() => {
      // Gusset plates where the tie beam meets the legs.
      for (const sz of [-1, 1]) kit.box(steel, [sx * (LEG_X + 0.255), 3.7, sz * (LEG_Z - 0.75)], [0.012, 1.0, 0.7], { faces: 'px nx', color: YEL_DARK, occlude: false });
      // Portal: tie beam and braces between the two legs of a side, end beam on top.
      kit.box(steel, [sx * LEG_X, 3.7, 0], [0.5, 0.56, LEG_Z * 2 - 1.0], { bevel: 0.02, faces: 'px nx py ny', color: yel(), grain: 'z' });
      for (const sz of [-1, 1]) {
        const run = LEG_Z - 0.62;
        const rise = 10.2 - 4.0;
        kit.box(steel, [sx * LEG_X, 4.0 + rise / 2, sz * (0.2 + run / 2)], [0.26, 0.26, Math.hypot(run, rise)], { rot: [sz * Math.atan2(rise, run), 0, 0], faces: 'px nx py ny', color: YEL_DARK, grain: 'z' });
      }
      kit.box(steel, [sx * LEG_X, 10.6, 0], [0.96, 0.8, 9.0], { bevel: 0.025, faces: 'px nx pz nz ny', color: yel(), grain: 'z' });
    });
  }

  const gh = GIRDER_TOP - LEG_TOP;
  const gy = LEG_TOP + gh / 2;
  kit.nonSolid(() => {
    // ---- caged ladder up the inside of one leg --------------------------------------------------
    const lx = LEG_X - 0.5 - 0.035;
    const lz = LEG_Z;
    for (const dz of [-0.2, 0.2]) kit.box(steel, [lx, (0.7 + 10.98) / 2, lz + dz], [0.03, 10.28, 0.05], { faces: 'nx pz nz', color: GREY, grain: 'y' });
    for (let y = 0.95; y < 10.95; y += 0.32) kit.box(steel, [lx, y, lz], [0.022, 0.022, 0.4], { faces: 'nx py', color: GREY, occlude: false });
    for (let y = 2.9; y < 11.0; y += 1.15) {
      const hoop = [];
      for (let k = 0; k <= 5; k++) {
        const a = (k / 5) * Math.PI;
        hoop.push([lx - Math.sin(a) * 0.62, y, lz - Math.cos(a) * 0.34]);
      }
      kit.tube(steel, hoop, 0.014, { segs: 3, caps: false, color: GREY });
    }
    for (const [dx, dz] of [[-0.62, 0], [-0.44, -0.24], [-0.44, 0.24]]) kit.box(steel, [lx + dx, 6.93, lz + dz], [0.02, 8.06, 0.03], { faces: 'px nx pz nz', color: GREY, occlude: false });

    // ---- twin girders ------------------------------------------------------------------------------
    for (const sz of [-1, 1]) {
      const z = sz * GIRDER_Z;
      kit.box(high, [0, gy, z], [16.0, gh, 0.8], { bevel: 0.025, color: yel(), grain: 'x' });
      // Flanges, stiffeners every two metres, the trolley rail.
      kit.box(high, [0, GIRDER_TOP + 0.02, z], [16.0, 0.04, 0.92], { faces: 'py px nx pz nz', color: YEL_DARK, grain: 'x' });
      kit.box(high, [0, LEG_TOP - 0.02, z], [16.0, 0.04, 0.92], { faces: 'ny px nx pz nz', color: YEL_DARK, grain: 'x' });
      for (let x = -7; x <= 7; x += 2) kit.box(high, [x, gy, z + sz * 0.415], [0.03, gh - 0.1, 0.05], { faces: `${sz > 0 ? 'pz' : 'nz'} px nx`, color: YEL_DARK, occlude: false });
      kit.box(high, [0, GIRDER_TOP + 0.075, z], [15.8, 0.07, 0.07], { faces: 'py pz nz', color: 0x4a4038, grain: 'x' });
      // Buffer stops at the ends of the rail.
      for (const sx of [-1, 1]) kit.box(high, [sx * 7.75, GIRDER_TOP + 0.2, z], [0.2, 0.3, 0.3], { bevel: 0.02, faces: 'px nx py pz nz', color: 0x8a2f28 });
    }
    for (const sx of [-1, 1]) kit.box(high, [sx * 7.55, gy - 0.1, 0], [0.7, gh - 0.3, GIRDER_Z * 2 - 0.8], { faces: 'px nx py ny', color: yel(), grain: 'z' });

    // Walkway along the +Z girder: grating on brackets, posts, two rails, kick plate.
    const wz = GIRDER_Z + 0.4 + 0.42;
    const wy = 11.9;
    kit.box(high, [0, wy, wz], [15.4, 0.05, 0.8], { faces: 'py ny pz px nx', color: 0x3a3d3f, grain: 'x' });
    kit.box(high, [0, wy + 0.08, wz + 0.39], [15.4, 0.12, 0.012], { faces: 'pz nz py', color: YEL_DARK });
    for (let x = -7.6; x <= 7.61; x += 1.9) {
      kit.box(high, [x, wy + 0.55, wz + 0.38], [0.04, 1.1, 0.04], { faces: 'px nx pz nz', color: YEL_DARK });
      kit.box(high, [x, wy - 0.16, wz - 0.1], [0.05, 0.05, 0.62], { rot: [0.5, 0, 0], faces: 'px nx ny', color: YEL_DARK, occlude: false });
    }
    for (const y of [wy + 1.1, wy + 0.6]) kit.box(high, [0, y, wz + 0.38], [15.4, 0.04, 0.04], { faces: 'py ny pz nz', color: YEL_DARK, grain: 'x' });

    // Festooned power cable along the -Z girder, looping from its carriers to the trolley.
    const fz = -(GIRDER_Z + 0.44);
    kit.box(high, [2.6, 12.25, fz], [10.2, 0.05, 0.05], { faces: 'py ny nz', color: IRON, grain: 'x' });
    for (let k = 0; k < 7; k++) {
      const x0 = -2.2 + k * 1.4;
      const sag = 0.55 + 0.1 * Math.sin(k * 1.7);
      const loop = [];
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        loop.push([x0 + t * 1.4, 12.2 - sag * 4 * t * (1 - t), fz - 0.02]);
      }
      kit.tube(high, loop, 0.022, { segs: 3, caps: false, color: 0x151515 });
    }

    // ---- trolley ---------------------------------------------------------------------------------------
    const ty = GIRDER_TOP + 0.11;
    for (const dx of [-1.3, 1.3]) kit.box(high, [TROLLEY_X + dx, ty + 0.28, 0], [0.4, 0.4, GIRDER_Z * 2 + 1.3], { bevel: 0.02, color: GREY, grain: 'z' });
    for (const sz of [-1, 1]) {
      kit.box(high, [TROLLEY_X, ty + 0.26, sz * GIRDER_Z], [3.0, 0.36, 0.5], { faces: 'px nx pz nz py', color: GREY, grain: 'x' });
      for (const dx of [-1.05, 1.05]) kit.cylinder(high, [TROLLEY_X + dx, ty + 0.14, sz * GIRDER_Z - 0.09], 0.19, 0.18, { axis: 'z', segs: 8, color: IRON });
    }
    // Winch house: plated box with a door, louvres and a sheeted roof; rope drums below it.
    kit.box(high, [TROLLEY_X, ty + 0.9, 0], [2.3, 0.84, 2.5], { bevel: 0.02, faces: 'px nx pz nz', color: CABIN, grain: 'x' });
    kit.box(high, [TROLLEY_X, ty + 1.345, 0], [2.44, 0.05, 2.64], { bevel: 0.012, faces: 'py px nx pz nz ny', color: 0x8b8f91 });
    kit.box(high, [TROLLEY_X + 1.152, ty + 0.87, 0.6], [0.006, 0.76, 0.62], { faces: 'px', color: kit.scale(CABIN, 0.86), occlude: false });
    for (const z of [-0.75, 0.0]) {
      for (let k = 0; k < 5; k++) kit.box(high, [TROLLEY_X + 1.153, ty + 0.7 + k * 0.08, z - 0.2], [0.006, 0.035, 0.5], { faces: 'px', color: 0x1c1d1e, occlude: false });
    }
    kit.cylinder(high, [TROLLEY_X - 0.9, ty + 0.3, 0], 0.3, 1.8, { axis: 'x', segs: 10, color: IRON });
    // Maintenance deck beside the house, railed.
    kit.box(high, [TROLLEY_X, ty + 0.5, -(GIRDER_Z + 0.2)], [3.0, 0.04, 1.0], { faces: 'py ny nz px nx', color: 0x3a3d3f, grain: 'x' });
    for (const dx of [-1.48, 0, 1.48]) kit.box(high, [TROLLEY_X + dx, ty + 0.92, -(GIRDER_Z + 0.68)], [0.04, 0.84, 0.04], { faces: 'px nx pz nz', color: YEL_DARK });
    for (const y of [ty + 1.34, ty + 0.92]) kit.box(high, [TROLLEY_X, y, -(GIRDER_Z + 0.68)], [3.0, 0.04, 0.04], { faces: 'py ny pz nz', color: YEL_DARK, grain: 'x' });
    kit.cylinder(lamp, [TROLLEY_X + 0.9, ty + 1.37, 1.0], 0.06, 0.06, { segs: 6, caps: 'top' });

    // ---- hoist ropes, head block, spreader ------------------------------------------------------------------
    const headTop = 7.5;
    for (const dx of [-0.55, 0.55]) {
      for (const dz of [-0.62, 0.62]) {
        kit.box(high, [TROLLEY_X + dx, (ty + headTop) / 2, dz], [0.03, ty - headTop, 0.03], { faces: 'px nx pz nz', color: 0x1a1a1a, occlude: false });
        kit.cylinder(steel, [TROLLEY_X + dx - 0.05, headTop + 0.02, dz], 0.16, 0.1, { axis: 'x', segs: 8, color: IRON });
      }
    }
    kit.box(steel, [TROLLEY_X, headTop - 0.26, 0], [1.5, 0.42, 1.7], { bevel: 0.03, color: YEL_DARK, grain: 'z' });
    // Spreader: main beam along Z, telescoping arms, end beams with twist-lock boxes and guide flippers.
    const sy = 6.72;
    kit.box(steel, [TROLLEY_X, sy, 0], [1.0, 0.42, 3.4], { bevel: 0.025, color: yel(), grain: 'z' });
    kit.box(steel, [TROLLEY_X, sy + 0.34, 0], [0.5, 0.3, 1.2], { faces: 'px nx pz nz', color: IRON });
    for (const sz of [-1, 1]) {
      kit.box(steel, [TROLLEY_X, sy, sz * 2.35], [0.7, 0.3, 1.34], { faces: 'px nx py ny', color: 0x8a2f28, grain: 'z' });
      kit.box(steel, [TROLLEY_X, sy - 0.02, sz * 2.95], [2.44, 0.3, 0.26], { bevel: 0.02, color: yel(), grain: 'x' });
      for (const sx of [-1, 1]) {
        kit.box(steel, [TROLLEY_X + sx * 1.12, sy - 0.22, sz * 2.95], [0.2, 0.16, 0.24], { faces: 'px nx pz nz ny', color: IRON });
        kit.box(steel, [TROLLEY_X + sx * 1.27, sy - 0.02, sz * 3.04], [0.02, 0.5, 0.3], { rot: [0, 0, -sx * 0.35], faces: 'px nx', color: 0x8a2f28, occlude: false });
      }
    }

    // ---- operator's cabin, slung between the girders --------------------------------------------------------
    const cx = 0.35;
    const cy0 = 8.95;
    const cy1 = 10.85;
    const cw = 1.5;
    const cl = 1.7;
    for (const sz of [-1, 1]) kit.box(high, [cx + 0.2, (cy1 + ty) / 2 + 0.1, sz * 0.6], [0.1, ty - cy1 + 0.4, 0.1], { faces: 'px nx pz nz', color: GREY, grain: 'y' });
    kit.box(high, [TROLLEY_X / 2 + cx / 2 + 0.6, ty + 0.28, 0], [cx - TROLLEY_X - 0.6, 0.24, 1.5], { faces: 'px py ny pz nz', color: GREY, grain: 'x' });
    // Shell: floor, roof, back wall and the corner posts round the glazing.
    kit.box(steel, [cx, cy0 + 0.06, 0], [cl, 0.12, cw], { bevel: 0.02, color: kit.scale(CABIN, 0.8) });
    kit.box(steel, [cx, cy1 - 0.05, 0], [cl + 0.1, 0.1, cw + 0.1], { bevel: 0.02, color: CABIN });
    kit.box(steel, [cx + cl / 2 - 0.02, (cy0 + cy1) / 2, 0], [0.04, cy1 - cy0 - 0.2, cw], { faces: 'px nx', color: CABIN });
    kit.box(steel, [cx, cy0 + 0.42, 0], [cl - 0.04, 0.6, cw - 0.02], { faces: 'pz nz nx', color: CABIN, grain: 'x' });
    for (const sz of [-1, 1]) {
      for (const dx of [-cl / 2 + 0.03, 0.1, cl / 2 - 0.03]) kit.box(steel, [cx + dx, (cy0 + cy1) / 2 + 0.3, sz * (cw / 2 - 0.03)], [0.06, cy1 - cy0 - 0.8, 0.06], { faces: 'px nx pz nz', color: CABIN, grain: 'y' });
    }
    // Dark inside, a seat and the console, behind dusty panes.
    kit.box(steel, [cx, (cy0 + cy1) / 2 + 0.3, 0], [cl - 0.3, cy1 - cy0 - 0.86, cw - 0.3], { faces: 'px nx pz nz', color: 0x121416 });
    const paneY0 = cy0 + 0.72;
    const paneY1 = cy1 - 0.1;
    const xf = cx - cl / 2 + 0.01;
    kit.quad(glass, [xf, paneY0, cw / 2 - 0.06], [xf, paneY0, -cw / 2 + 0.06], [xf, paneY1, -cw / 2 + 0.06], [xf, paneY1, cw / 2 - 0.06], { color: 0x55626a, uv: [0.1, 0.1, 0.8, 0.6] });
    for (const sz of [-1, 1]) {
      const z = sz * (cw / 2 - 0.012);
      const a = [cx - cl / 2 + 0.06, cx + cl / 2 - 0.06];
      if (sz > 0) kit.quad(glass, [a[0], paneY0, z], [a[1], paneY0, z], [a[1], paneY1, z], [a[0], paneY1, z], { color: 0x55626a, uv: [0.2, 0.1, 0.95, 0.6] });
      else kit.quad(glass, [a[1], paneY0, z], [a[0], paneY0, z], [a[0], paneY1, z], [a[1], paneY1, z], { color: 0x55626a, uv: [0.2, 0.1, 0.95, 0.6] });
    }
    // Air conditioner on the back wall and a floodlight under the floor.
    kit.box(steel, [cx + cl / 2 + 0.16, cy0 + 0.6, 0.2], [0.3, 0.4, 0.6], { bevel: 0.02, faces: 'px py ny pz nz', color: 0x8b8f91 });
    for (const [x, z] of [[cx - 0.5, 0], [-6.2, GIRDER_Z], [5.8, -GIRDER_Z], [5.8, GIRDER_Z]]) {
      const y = x === cx - 0.5 ? cy0 - 0.09 : LEG_TOP - 0.13;
      kit.box(steel, [x, y, z], [0.34, 0.18, 0.26], { bevel: 0.02, faces: 'px nx pz nz', color: IRON });
      kit.box(steel, [x, y - 0.092, z], [0.3, 0.004, 0.22], { faces: 'ny', color: 0xd8d4c0, occlude: false });
    }
  });

  // Yard dust on everything level and round the bogies; the high steel has only the weather.
  recolor(steel, start, dusty({ dust: 0x8f866f, top: 0.28, low: 0.35, lowHeight: 0.8 }));

  // ---- markings ---------------------------------------------------------------------------------------------
  const id = (inst) => `RMG ${String(1 + (inst.seed % 8)).padStart(2, '0')}`;
  for (const sz of [-1, 1]) {
    const z = sz * (GIRDER_Z + 0.401);
    kit.label('SWL 40 T', { at: [sz * -3.6, gy, z], normal: [0, 0, sz], height: 0.62, color: STENCIL.black, opacity: 0.8 });
    kit.label(id, { at: [sz * 4.2, gy, z], normal: [0, 0, sz], height: 0.62, color: STENCIL.black, opacity: 0.8 });
    for (const x of [-7.3, 7.3]) kit.mark('hazard_stripes', { at: [x, gy, z], normal: [0, 0, sz], size: [1.2, gh - 0.1], opacity: 0.8 });
    for (let k = 0; k < 5; k++) kit.mark('rust_streak', { at: [rng.range(-6.5, 6.5), gy - 0.2, z], normal: [0, 0, sz], size: [rng.range(0.15, 0.3), rng.range(0.7, 1.1)], opacity: 0.6 });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Hazard bands on the bogies, weather down the legs.
      kit.mark('hazard_stripes', { at: [sx * (LEG_X + 0.471), 0.4, sz * LEG_Z], normal: [sx, 0, 0], size: [0.9, 0.3], opacity: 0.8 });
      kit.mark('hazard_stripes', { at: [sx * (LEG_X - 0.471), 0.4, sz * LEG_Z], normal: [-sx, 0, 0], size: [0.9, 0.3], opacity: 0.8 });
      kit.mark('hazard_stripes', { at: [sx * LEG_X, 0.4, sz * (LEG_Z + 0.491)], normal: [0, 0, sz], size: [0.86, 0.3], opacity: 0.8 });
      kit.mark('hazard_stripes', { at: [sx * LEG_X, 0.4, sz * (LEG_Z - 0.491)], normal: [0, 0, -sz], size: [0.86, 0.3], opacity: 0.8 });
      kit.mark('rust_streak', { at: [sx * (LEG_X + 0.296), rng.range(3, 8), sz * LEG_Z], normal: [sx, 0, 0], size: [0.3, 1.6], opacity: 0.5 });
    }
    kit.label(id, { at: [sx * (LEG_X + 0.481), 10.6, 0], normal: [sx, 0, 0], height: 0.4, color: STENCIL.black, opacity: 0.75 });
    kit.label('KEEP CLEAR OF RAILS', { at: [sx * (LEG_X + 0.251), 3.7, 0], normal: [sx, 0, 0], height: 0.22, color: STENCIL.black, opacity: 0.75 });
  }
}
