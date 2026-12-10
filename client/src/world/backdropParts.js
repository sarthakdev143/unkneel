// The structures that stand beyond the walls (backdropSets.js places them):
// sheds, container stacks, quay cranes, a freighter, tanks, the rest of a
// desert town, water towers, masts, a range tower. They are built from the
// same world surfaces as the map itself (corrugated steel, plaster, concrete,
// painted metal, boards) with metric texture coordinates, the tint in the
// vertex colour and a `bake` value per vertex (ambient light, height above
// their own ground), so a shed 60 m outside the wall is lit, weathered and
// grounded like one inside it. Whatever stands on the rolling terrain reaches
// SINK metres below its own ground, so no corner ever floats. Nothing here
// collides or can be reached.

import { boxShape, latheShape } from './props/lib/shapes.js';
import { hexToLinear, mixHex, scaleHex } from './util.js';

const SIDES = 'px nx pz nz';
const SINK = 1.2;
const CORRUGATED = [0x8f9498, 0x9a9488, 0x6f7a80, 0xa39c8c, 0x7d8576, 0x8a6a58, 0x5f7386];
const PAINTS = [0x8b3a2e, 0x2f5d7c, 0x3f6b4a, 0x7c8288, 0xb8b4a8, 0xc29a2e, 0xb5622a];
const PLASTERS = [0xcfc3ac, 0xc2b092, 0xd6cfbe, 0xb4a084, 0xc0a67c, 0xcab48e, 0xbb987e];
const SHUTTERS = [0x4f6b58, 0x56708a, 0x7a5a3c, 0x6a4a3a, 0x8a8468, 0x3f5a66];
/** Outward normals of the four upright sides of a block, as the local yaw that turns +Z onto them. */
const SIDE_YAW = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const SIDE_NORMAL = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/**
 * A shape writer over the backdrop's meshes (one per surface).
 * @param {(surface: string) => {mesh: import('./meshBuilder.js').MeshBuilder, tile: number}} batchFor
 *   mesh layout { uv, color: 3, bake }; tile = texture repeats per metre of that surface
 * @param {() => number} rng
 */
export function createSetWriter(batchFor, rng) {
  const lin = [0, 0, 0];
  return {
    /**
     * A local frame at (x, y, z), turned by `yaw` about Y; y is the ground the structure stands
     * on. `toward` = unit [x, z] from the frame to the map, in the frame's own axes.
     * @param {number[]} centre [x, z] of the map
     */
    frame(x, y, z, yaw, centre) {
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const shift = [rng() * 9, rng() * 9];
      const dx = centre[0] - x;
      const dz = centre[1] - z;
      const dl = Math.hypot(dx, dz) || 1;
      // world -> local is the transpose of local -> world.
      const toward = [(dx * c - dz * s) / dl, (dx * s + dz * c) / dl];

      /** Emit interface for a shape centred at local (ox, oy, oz), optionally turned (yaw) and tipped (tilt about X) first. */
      function emitter(surface, ox, oy, oz, hex, o) {
        const batch = batchFor(surface);
        const mesh = batch.mesh;
        hexToLinear(hex, lin);
        const [r, g, b] = lin;
        const light = o.light ?? 1;
        const ct = Math.cos(o.tilt || 0);
        const st = Math.sin(o.tilt || 0);
        const cy = Math.cos(o.yaw || 0);
        const sy = Math.sin(o.yaw || 0);
        return {
          v(px, py, pz, nx, ny, nz, u = 0, v = 0) {
            const ty = py * ct - pz * st;
            const tz = py * st + pz * ct;
            const tny = ny * ct - nz * st;
            const tnz = ny * st + nz * ct;
            const lx = px * cy + tz * sy + ox;
            const lz = -px * sy + tz * cy + oz;
            const lnx = nx * cy + tnz * sy;
            const lnz = -nx * sy + tnz * cy;
            const ly = ty + oy;
            const i = mesh.vertex(x + lx * c + lz * s, y + ly, z - lx * s + lz * c, lnx * c + lnz * s, tny, -lnx * s + lnz * c);
            mesh.setColor(i, r, g, b);
            mesh.setUv(i, (u + shift[0]) * batch.tile, (v + shift[1]) * batch.tile);
            mesh.setBake(i, light, ly < 0 ? 0 : ly > 4 ? 4 : ly);
            return i;
          },
          tri: (a, b2, c2) => mesh.tri(a, b2, c2),
          quad: (a, b2, c2, d) => mesh.quad(a, b2, c2, d),
        };
      }

      const f = {
        toward,
        /** Box with its base centre at local (cx, y0, cz). o: { faces, yaw, light } */
        box(surface, cx, y0, cz, sx, sy, sz, hex, o = {}) {
          // grain 2: u runs level and v up on every upright face, like the map's own walls.
          boxShape(emitter(surface, cx, y0 + sy / 2, cz, hex, o), sx / 2, sy / 2, sz / 2, { faces: o.faces, grain: 2 });
        },
        /**
         * A plate lying on side `side` (0: +Z, 1: +X, 2: -Z, 3: -X) of a block: `along` metres along
         * the side from its middle, its bottom at y0, standing `depth` out from `dist` (the
         * distance of the wall from the block's axis).
         */
        plate(surface, side, dist, along, y0, w, h, depth, hex, o = {}) {
          const a = SIDE_YAW[side];
          const d = dist + depth / 2;
          const ox = along * Math.cos(a) + d * Math.sin(a);
          const oz = -along * Math.sin(a) + d * Math.cos(a);
          boxShape(emitter(surface, ox, y0 + h / 2, oz, hex, { ...o, yaw: a }), w / 2, h / 2, depth / 2, { faces: o.faces || 'pz px nx py ny', grain: 2 });
        },
        /** Flat polygon (convex, counter-clockwise seen from outside), local points [x, y, z]. */
        poly(surface, pts, hex, o = {}) {
          const emit = emitter(surface, 0, 0, 0, hex, o);
          const [a, b, c2] = pts;
          const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const g = [c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]];
          let n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
          const nl = Math.hypot(n[0], n[1], n[2]) || 1;
          n = [n[0] / nl, n[1] / nl, n[2] / nl];
          const el = Math.hypot(e[0], e[1], e[2]) || 1;
          const u = [e[0] / el, e[1] / el, e[2] / el];
          const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
          const idx = pts.map((p) => {
            const q = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
            return emit.v(p[0], p[1], p[2], n[0], n[1], n[2], q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * w[0] + q[1] * w[1] + q[2] * w[2]);
          });
          for (let i = 1; i < idx.length - 1; i++) emit.tri(idx[0], idx[i], idx[i + 1]);
        },
        /** Thin member between two local points (crane booms, legs, bracing). */
        beam(surface, a, b, t, hex, o = {}) {
          const dx2 = b[0] - a[0];
          const dy2 = b[1] - a[1];
          const dz2 = b[2] - a[2];
          const len = Math.hypot(dx2, dy2, dz2) || 1;
          boxShape(emitter(surface, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, hex, { ...o, yaw: Math.atan2(dx2, dz2), tilt: -Math.asin(dy2 / len) }), t / 2, t / 2, len / 2, { faces: o.faces });
        },
        /** Solid of revolution standing at local (cx, y0, cz): profile [[radius, y], ...]. */
        lathe(surface, cx, y0, cz, profile, hex, o = {}) {
          latheShape(emitter(surface, cx, y0, cz, hex, o), profile, { segs: o.segs ?? 10, crease: o.crease ?? 40, capTop: o.capTop ?? false, capBottom: false });
        },
      };
      return f;
    },
  };
}

/** @typedef {ReturnType<ReturnType<typeof createSetWriter>['frame']>} Frame */

/**
 * Portal-frame shed in corrugated sheet on a concrete plinth: pitched roof with eaves, sliding
 * doors (some left open) and a band of roof-light sheets on the sides that face the map, ridge
 * ventilators.
 * @param {Frame} f @param {any} rng
 */
export function shed(f, rng, scale = 1) {
  const sx = (24 + rng() * 40) * scale;
  const sz = (12 + rng() * 10) * scale;
  const h = (6 + rng() * 4) * scale;
  const wall = rng.pick(CORRUGATED);
  const roof = mixHex(scaleHex(wall, 0.74), 0x6e4c3a, rng() * 0.55);
  const hx = sx / 2;
  const hz = sz / 2;
  const base = 0.7;
  f.box('concrete', 0, -SINK, 0, sx + 0.3, base + SINK, sz + 0.3, 0x8d8a82, { faces: `${SIDES} py` });
  f.box('metal_corrugated', 0, base, 0, sx, h - base, sz, wall, { faces: SIDES });
  // Roof: two slopes with eaves, gable sheets under them, a fascia along each eave.
  const rise = sz * 0.17;
  const over = 0.55;
  const slope = rise / hz;
  const ye = h - over * slope;
  const ze = hz + over;
  const xe = hx + over;
  f.poly('metal_corrugated', [[xe, ye, -ze], [-xe, ye, -ze], [-xe, h + rise, 0], [xe, h + rise, 0]], roof);
  f.poly('metal_corrugated', [[-xe, ye, ze], [xe, ye, ze], [xe, h + rise, 0], [-xe, h + rise, 0]], roof);
  f.poly('metal_corrugated', [[hx, h, hz], [hx, h, -hz], [hx, h + rise, 0]], scaleHex(wall, 0.95), { light: 0.8 });
  f.poly('metal_corrugated', [[-hx, h, -hz], [-hx, h, hz], [-hx, h + rise, 0]], scaleHex(wall, 0.95), { light: 0.8 });
  for (const s of [-1, 1]) f.box('painted_metal', 0, ye - 0.16, s * (ze - 0.04), xe * 2, 0.16, 0.08, scaleHex(roof, 0.7), { faces: s > 0 ? 'pz ny' : 'nz ny' });
  for (let i = 0, n = 1 + Math.floor(sx / 22); i < n; i++) {
    f.box('metal_corrugated', -hx + ((i + 0.5) * sx) / n, h + rise - 0.1, 0, 1.6, 0.7, 1.1, scaleHex(roof, 0.82), { faces: `${SIDES} py` });
  }
  // The long sides the map can see.
  for (const side of [0, 2]) {
    if (SIDE_NORMAL[side][1] * f.toward[1] < 0.2) continue;
    const doors = Math.max(1, Math.round(sx / 18));
    const dw = Math.min(5.4, (sx / doors) * 0.42);
    const dh = Math.min(h - base - 1.3, 5.0);
    const leaf = rng() < 0.5 ? scaleHex(wall, 0.72) : mixHex(rng.pick(PAINTS), 0x777777, 0.45);
    for (let i = 0; i < doors; i++) {
      const along = (-sx / 2 + ((i + 0.5) * sx) / doors) * (side === 0 ? 1 : -1);
      const open = rng() < 0.35;
      // Top track, then the leaf: shut, or run half way along it in front of a dark opening.
      f.plate('painted_metal', side, hz, along, base + dh, dw * 2 + 0.5, 0.2, 0.24, 0x3b3d3f, { faces: 'pz py ny px nx' });
      if (open) f.plate('concrete', side, hz, along - dw * 0.25, base, dw * 0.5, dh, 0.08, 0x0b0c0d, { faces: 'pz', light: 0.12 });
      f.plate('metal_corrugated', side, hz + 0.08, along + (open ? dw * 0.5 : 0), base, dw, dh, 0.1, leaf, { faces: 'pz px nx' });
    }
    // Translucent roof-light sheets high on the wall, gone dark with dirt.
    const panes = Math.max(2, Math.round(sx / 7));
    for (let i = 0; i < panes; i++) {
      const along = -sx / 2 + ((i + 0.5) * sx) / panes;
      f.plate('painted_metal', side, hz, along, h - 1.5, (sx / panes) * 0.62, 0.85, 0.08, mixHex(0x2a3238, wall, 0.25), { faces: 'pz', light: 0.75 });
    }
  }
}

/** A block of stacked containers, rows running along local X. */
export function containerBlock(f, rng) {
  const rows = 2 + Math.floor(rng() * 2.4);
  const cols = 2 + Math.floor(rng() * 3.4);
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const high = 1 + Math.floor(rng() * 4.2);
      const lx = (i - (cols - 1) / 2) * 12.6;
      const lz = (j - (rows - 1) / 2) * 2.7;
      for (let k = 0; k < high; k++) {
        // Only the top box of a stack shows its roof.
        f.box('metal_corrugated', lx, k * 2.6, lz, 12.19, 2.56, 2.44, scaleHex(rng.pick(PAINTS), 0.8 + rng() * 0.25), { faces: k === high - 1 ? `${SIDES} py` : SIDES });
      }
    }
  }
}

/** Ship-to-shore gantry crane, boom reaching toward local -Z. */
export function quayCrane(f, rng) {
  // ×0.85 (wave21 stills, CI 48542964936): the sunlit crane read pale peach against the sky;
  // darkening the paint ~15% keeps its silhouette against the fog without touching the fog.
  const col = scaleHex(rng.pick([0x9a3d2c, 0x3a5a78, 0xb5852a, 0x8a8f94]), 0.85);
  const dark = scaleHex(col, 0.7);
  const M = 'painted_metal';
  const H = 44;
  for (const lx of [-11, 11]) {
    for (const lz of [-9, 9]) f.beam(M, [lx, -SINK, lz], [lx, H, lz], 1.6, col, { faces: SIDES });
    f.beam(M, [lx, 14, -9], [lx, 14, 9], 1.2, col, { faces: 'px nx py ny' });
    f.beam(M, [lx, H, -9], [lx, H, 9], 1.4, col, { faces: 'px nx py ny' });
    f.beam(M, [lx, 14, -9], [lx, H, 9], 0.7, dark, { faces: 'px nx py ny' });
  }
  for (const lz of [-9, 9]) {
    f.beam(M, [-11, H, lz], [11, H, lz], 1.4, col, { faces: 'px nx py ny' });
    f.beam(M, [-11, 14, lz], [11, 14, lz], 1.0, col, { faces: 'px nx py ny' });
  }
  // Boom and back reach, A-frame and stays, machinery house, the trolley with its cab.
  f.beam(M, [0, H + 2, 26], [0, H + 2, -62], 2.4, col);
  f.beam(M, [-4, H + 2, 26], [-4, H + 2, -62], 0.8, dark, { faces: 'px nx py ny' });
  f.beam(M, [4, H + 2, 26], [4, H + 2, -62], 0.8, dark, { faces: 'px nx py ny' });
  f.beam(M, [0, H, -9], [0, H + 22, 0], 1.2, col, { faces: 'px nx py ny' });
  f.beam(M, [0, H, 9], [0, H + 22, 0], 1.2, col, { faces: 'px nx py ny' });
  f.beam(M, [0, H + 22, 0], [0, H + 3, -52], 0.45, dark, { faces: 'px nx py ny' });
  f.beam(M, [0, H + 22, 0], [0, H + 3, 24], 0.45, dark, { faces: 'px nx py ny' });
  f.box('metal_corrugated', 0, H + 3.2, 16, 8, 5, 10, scaleHex(col, 1.1));
  const cab = -30 - rng() * 20;
  f.box(M, 0, H - 3, cab, 5, 3, 5, 0xc8c4b8);
  f.plate(M, 2, -cab + 2.5, 0, H - 2.2, 4.4, 1.4, 0.2, 0x1a2228, { faces: 'pz py ny px nx', light: 0.7 });
}

/** A moored freighter, bow toward local +X; y = 0 is the water. */
export function freighter(f, rng) {
  const len = 170 + rng() * 40;
  const beam = 26;
  const hull = rng.pick([0x2a3238, 0x5a2a24, 0x1f3348]);
  const M = 'painted_metal';
  // Hull: a long box with a stepped bow and a boot-top band.
  f.box(M, 0, -2, 0, len * 0.86, 13, beam, hull, { faces: `${SIDES} py` });
  f.box(M, 0, -2, 0, len * 0.861, 3.2, beam + 0.6, 0x6a2620, { faces: SIDES });
  f.box(M, len * 0.43 + 9, -2, 0, 20, 13, beam * 0.62, hull, { faces: `${SIDES} py` });
  f.box(M, len * 0.43 + 22, 2, 0, 10, 9, beam * 0.3, hull, { faces: `${SIDES} py` });
  // Deck cargo.
  for (let i = 0; i < 7; i++) {
    for (let j = -2; j <= 2; j++) {
      const high = 1 + Math.floor(rng() * 3.4);
      for (let k = 0; k < high; k++) {
        f.box('metal_corrugated', -len * 0.2 + i * 13.2, 11 + k * 2.6, j * 4.6, 12.19, 2.56, 4.4, scaleHex(rng.pick(PAINTS), 0.8 + rng() * 0.3), { faces: k === high - 1 ? `${SIDES} py` : SIDES });
      }
    }
  }
  // Accommodation block with its window bands and bridge wings, funnel aft.
  const ax = -len * 0.36;
  f.box(M, ax, 11, 0, 16, 20, beam * 0.9, 0xd0cdc2, { faces: `${SIDES} py` });
  f.box(M, ax, 31, 0, 12, 4, beam * 1.05, 0xbab7ac);
  for (let deck = 0; deck < 5; deck++) {
    for (const side of [0, 2]) f.plate(M, side, beam * 0.45, (side === 0 ? 1 : -1) * ax, 13.4 + deck * 3.6, 14.6, 1.0, 0.3, 0x1b2329, { faces: 'pz', light: 0.7 });
    f.plate(M, 1, ax + 8, 0, 13.4 + deck * 3.6, beam * 0.8, 1.0, 0.3, 0x1b2329, { faces: 'pz', light: 0.7 });
  }
  f.box(M, ax - 11, 24, 0, 6, 12, 7, 0x8a3324, { faces: `${SIDES} py` });
  f.box(M, ax - 11, 36, 0, 6.2, 2, 7.2, 0x1c1c1c);
  // Masts and a pair of derrick posts forward.
  f.beam(M, [ax + 2, 35, 0], [ax + 2, 47, 0], 0.5, 0xc8c4b8, { faces: SIDES });
  for (const s of [-1, 1]) f.beam(M, [len * 0.2, 11, s * 6], [len * 0.2, 27, s * 6], 0.9, 0xb5852a, { faces: SIDES });
  f.beam(M, [len * 0.2, 26, -6], [len * 0.2, 26, 6], 0.7, 0xb5852a, { faces: 'px nx py ny' });
}

/** A far-shore city block: a huddle of buildings of different heights, sometimes with a stack. */
export function skyline(f, rng, surface = 'concrete') {
  const n = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) {
    const sx = 10 + rng() * 16;
    const sz = 10 + rng() * 16;
    const h = rng() < 0.2 ? 30 + rng() * 26 : 8 + rng() * 16;
    const bx = (rng() - 0.5) * 70;
    const bz = (rng() - 0.5) * 50;
    // Far ring (250-420 m out): ×0.85 (wave21 stills) — at its old value the skyline washed
    // into the fog colour at the horizon.
    const tone = scaleHex(rng.pick([0x7a8088, 0x8a8478, 0x6c747c, 0x90887c]), (0.85 + rng() * 0.3) * 0.85);
    const yaw = rng() * 0.6;
    f.box(surface, bx, 0, bz, sx, h, sz, tone, { faces: `${SIDES} py`, yaw });
    if (h > 26) f.box(surface, bx, h, bz, sx * 0.55, 4 + rng() * 5, sz * 0.55, scaleHex(tone, 0.85), { faces: `${SIDES} py`, yaw });
  }
  if (rng() < 0.45) {
    const h = 48 + rng() * 26;
    f.lathe(surface, (rng() - 0.5) * 40, 0, (rng() - 0.5) * 30, [[2.4, 0], [1.5, h]], scaleHex(0xa49c90, 0.85), { segs: 8 });
  }
}

/** Brick of the city's tenements (around the photo's own mean, city_brick palette 0) and its stone trim. */
const BRICKS = [0xaf7858, 0x9a6a50, 0xa27a64, 0x8c6a5a, 0xb08870];
const STONES = [0x8d856f, 0x9a9282, 0x837d70];

/**
 * A city block beyond the cordon (Cordon, maps 2026-11-30): a brick tenement of five to nine storeys on
 * the photo brick and concrete surfaces, a stone plinth and cornice, a grid of dark windows (some boarded),
 * rooftop tank or plant. `near` blocks are deeper in detail; far ones are taller and plainer.
 * @param {Frame} f @param {any} rng @param {boolean} near
 */
export function cityBlock(f, rng, near) {
  const sx = 10 + rng() * 14;
  const sz = 9 + rng() * 10;
  const storeys = near ? 4 + Math.floor(rng() * 4) : 5 + Math.floor(rng() * 6);
  const sh = 3.1;
  const h = storeys * sh + 0.8;
  const brick = scaleHex(rng.pick(BRICKS), 0.86 + rng() * 0.2);
  const stone = scaleHex(rng.pick(STONES), 0.9 + rng() * 0.15);
  const k = near ? 1 : 2.4;
  f.box('city_brick', 0, -SINK, 0, sx, h + SINK, sz, brick, { faces: SIDES });
  f.box('city_concrete', 0, h - 0.06, 0, sx - 0.4, 0.06, sz - 0.4, scaleHex(stone, 0.6), { faces: 'py', light: 0.8 });
  for (const s of [-1, 1]) {
    f.box('city_concrete', 0, h, s * (sz / 2 - 0.12), sx + 0.3, 0.5, 0.5, stone, { faces: 'py pz nz' });
    f.box('city_concrete', s * (sx / 2 - 0.12), h, 0, 0.5, 0.5, sz - 0.4, stone, { faces: 'py px nx' });
  }
  const dims = [sx, sz, sx, sz];
  const dist = [sz / 2, sx / 2, sz / 2, sx / 2];
  for (let side = 0; side < 4; side++) {
    const n = SIDE_NORMAL[side];
    if (n[0] * f.toward[0] + n[1] * f.toward[1] < 0.12) continue;
    const L = dims[side];
    const d = dist[side];
    // Ground-floor plinth in concrete, a string course over it.
    f.plate('city_concrete', side, d, 0, 0, L + 0.1, 3.0, 0.08 * k, stone, { faces: 'pz py' });
    if (near) f.plate('city_concrete', side, d, 0, 3.0, L + 0.14, 0.22, 0.12, scaleHex(stone, 1.05), { faces: 'pz py ny' });
    const bays = Math.max(2, Math.round(L / 2.6));
    for (let fl = 1; fl < storeys; fl++) {
      for (let i = 0; i < bays; i++) {
        if (rng() < 0.06) continue;
        const along = -L / 2 + ((i + 0.5) * L) / bays;
        const y = fl * sh + 0.9;
        const boarded = rng() < 0.12;
        f.plate('painted_metal', side, d, along, y, 1.1, 1.6, 0.04 * k, boarded ? scaleHex(0x6f6250, 0.8 + rng() * 0.3) : scaleHex(0x1a1d20, 0.7 + rng() * 0.6), { faces: 'pz', light: boarded ? 0.8 : 0.35 });
        if (near) f.plate('city_concrete', side, d, along, y - 0.12, 1.3, 0.12, 0.1, stone, { faces: 'pz py' });
      }
    }
  }
  const rx = (rng() - 0.5) * sx * 0.4;
  const rz = (rng() - 0.5) * sz * 0.4;
  const pick = rng();
  if (pick < 0.4) {
    for (const [lx, lz] of [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]]) f.beam('painted_metal', [rx + lx, h, rz + lz], [rx + lx, h + 1.6, rz + lz], 0.1, 0x4c4f52, { faces: SIDES });
    f.lathe('painted_metal', rx, h + 1.6, rz, [[1.0, 0], [1.0, 1.8], [0.4, 2.1]], 0x3a3530, { segs: 8, capTop: true });
  } else if (pick < 0.75) f.box('city_concrete', rx, h, rz, 3.2, 2.6, 2.4, scaleHex(stone, 0.9), { faces: `${SIDES} py` });
}

/** Red and white lattice mast. */
export function latticeMast(f, h, col = 0x8a8f94) {
  const M = 'painted_metal';
  const b = Math.max(1.2, h * 0.07);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) f.beam(M, [sx * b, -SINK, sz * b], [sx * 0.25, h, sz * 0.25], 0.22, col, { faces: SIDES });
  const tiers = Math.round(h / 6);
  for (let i = 1; i <= tiers; i++) {
    const t = i / tiers;
    const r = b + (0.25 - b) * t;
    const y = h * t;
    const band = i % 2 === 0 ? 0xa83c2a : 0xd0ccc0;
    const o = { faces: 'px nx py ny' };
    f.beam(M, [-r, y, -r], [r, y, -r], 0.14, band, o);
    f.beam(M, [-r, y, r], [r, y, r], 0.14, band, o);
    f.beam(M, [-r, y, -r], [-r, y, r], 0.14, band, o);
    f.beam(M, [r, y, -r], [r, y, r], 0.14, band, o);
    // One diagonal per tier and face pair, so the mast reads as lattice and not as a ladder.
    const r0 = b + (0.25 - b) * ((i - 1) / tiers);
    const y0 = h * ((i - 1) / tiers);
    f.beam(M, [-r0, y0, -r0], [r, y, -r], 0.1, col, o);
    f.beam(M, [r0, y0, r0], [-r, y, r], 0.1, col, o);
  }
}

/** Three storage tanks in a row along local X: shell, wind girder, shallow cone roof. */
export function tankFarm(f, rng) {
  for (let i = 0; i < 3; i++) {
    const h = 11 + rng() * 5;
    // ×0.85 with the rest of the far ring (wave21 stills): pale tanks washed into the haze.
    const tone = scaleHex(rng.pick([0xc4c0b4, 0xb8b6ac, 0xa9ada8]), (0.9 + rng() * 0.15) * 0.85);
    f.lathe('painted_metal', i * 15, 0, 0, [[6, -SINK], [6, h - 0.5], [6.18, h - 0.5], [6.18, h - 0.25], [6, h - 0.25], [6, h], [0.4, h + 1.1]], tone, { segs: 14, crease: 50 });
  }
}

/**
 * A house of the town beyond the wall: plastered block with a parapet roof, string courses, and
 * on the sides the map can see windows with lintels, sills and timber shutters, a door now and
 * then; a stair hut, a tank or a cooler on the roof. `near` blocks carry the full detail.
 * @param {Frame} f @param {any} rng @param {boolean} near
 */
export function townBlock(f, rng, near) {
  const sx = 6 + rng() * 9;
  const sz = 6 + rng() * 8;
  const storeys = 1 + Math.floor(rng() * 2.6);
  const sh = 3.2;
  const h = storeys * sh + 0.3;
  const wall = scaleHex(rng.pick(PLASTERS), 0.86 + rng() * 0.14);
  const trim = scaleHex(wall, 1.08);
  const shutter = rng.pick(SHUTTERS);
  const P = 'plaster';
  // Far blocks stand 40 - 130 m out, where the depth buffer resolves centimetres: whatever lies
  // on their walls stands further off them.
  const k = near ? 1 : 2.4;
  f.box(P, 0, -SINK, 0, sx, h + SINK, sz, wall, { faces: SIDES });
  // Roof deck inside a parapet.
  f.box(P, 0, h - 0.06, 0, sx - 0.36, 0.06, sz - 0.36, scaleHex(wall, 0.66), { faces: 'py', light: 0.8 });
  for (const s of [-1, 1]) {
    f.box(P, 0, h, s * (sz / 2 - 0.1), sx, 0.6, 0.2, trim, { faces: 'py pz nz' });
    f.box(P, s * (sx / 2 - 0.1), h, 0, 0.2, 0.6, sz - 0.4, trim, { faces: 'py px nx' });
  }
  const dims = [sx, sz, sx, sz];
  const dist = [sz / 2, sx / 2, sz / 2, sx / 2];
  for (let side = 0; side < 4; side++) {
    const n = SIDE_NORMAL[side];
    if (n[0] * f.toward[0] + n[1] * f.toward[1] < 0.12) continue;
    const L = dims[side];
    const d = dist[side];
    // String course under each upper floor.
    if (near) for (let fl = 1; fl < storeys; fl++) f.plate(P, side, d, 0, fl * sh - 0.1, L + 0.12, 0.16, 0.06, trim, { faces: 'pz py ny' });
    const bays = Math.max(1, Math.round(L / 3.3));
    let door = rng() < 0.45 ? Math.floor(rng() * bays) : -1;
    for (let fl = 0; fl < storeys; fl++) {
      for (let i = 0; i < bays; i++) {
        const along = -L / 2 + ((i + 0.5) * L) / bays + (rng() - 0.5) * 0.3;
        if (fl === 0 && i === door) {
          door = -1;
          // Plank door in a rendered surround, a step in front of it.
          f.plate('wood_planks', side, d, along, 0, 1.05, 2.15, 0.05 * k, scaleHex(shutter, 0.8), { faces: 'pz', light: 0.75 });
          if (near) {
            f.plate(P, side, d, along, 2.15, 1.4, 0.2, 0.1, trim, { faces: 'pz py ny px nx' });
            f.plate(P, side, d, along, 0, 1.5, 0.16, 0.34, scaleHex(wall, 0.8), { faces: 'pz py px nx' });
          }
          continue;
        }
        if (rng() < 0.2) continue;
        const y = fl * sh + 1.05;
        const w = 0.95;
        const wh = 1.25;
        const state = rng();
        // The dark of the room, then what hangs in front of it: closed shutters, or leaves folded back on the wall.
        f.plate('wood_planks', side, d, along, y, w, wh, 0.035 * k, 0x15120f, { faces: 'pz', light: 0.3 });
        if (state < 0.4) f.plate('wood_planks', side, d + 0.035 * k, along, y, w, wh, 0.04 * k, scaleHex(shutter, 0.85 + rng() * 0.25), { faces: 'pz', light: 0.85 });
        else if (state < 0.8 && near) {
          for (const s of [-1, 1]) f.plate('wood_planks', side, d, along + s * (w / 2 + 0.25), y, 0.47, wh, 0.04, scaleHex(shutter, 0.85 + rng() * 0.25), { faces: 'pz px nx' });
        }
        if (near) {
          f.plate(P, side, d, along, y + wh, w + 0.3, 0.16, 0.09, trim, { faces: 'pz py ny' });
          f.plate(P, side, d, along, y - 0.1, w + 0.3, 0.1, 0.14, trim, { faces: 'pz py px nx' });
        }
      }
    }
  }
  // What stands on the roof.
  const pick = rng();
  const rx = (rng() - 0.5) * sx * 0.45;
  const rz = (rng() - 0.5) * sz * 0.45;
  if (pick < 0.3) {
    f.box(P, rx, h, rz, 2.6, 2.3, 2.6, scaleHex(wall, 0.97), { faces: `${SIDES} py` });
    f.box(P, rx, h + 2.3, rz, 2.9, 0.14, 2.9, trim, { faces: `${SIDES} py` });
  } else if (pick < 0.58) {
    for (const [lx, lz] of [[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45]]) f.beam('painted_metal', [rx + lx, h, rz + lz], [rx + lx, h + 0.9, rz + lz], 0.08, 0x54575a, { faces: SIDES });
    f.lathe('painted_metal', rx, h + 0.9, rz, [[0.62, 0], [0.62, 1.2], [0.3, 1.36]], rng() < 0.5 ? 0x24272a : 0xb9b3a4, { segs: 8, capTop: true });
  } else if (pick < 0.8) f.box('painted_metal', rx, h, rz, 1.0, 0.7, 0.6, 0xa8a59a, { faces: `${SIDES} py` });
}

/** A slender town tower: plastered shaft, gallery, an open upper stage under a small dome. */
export function townTower(f, rng) {
  const h = 15 + rng() * 6;
  const wall = scaleHex(rng.pick(PLASTERS), 0.9);
  const P = 'plaster';
  f.box(P, 0, -SINK, 0, 3.2, h + SINK, 3.2, wall, { faces: SIDES });
  f.box(P, 0, h, 0, 3.9, 0.35, 3.9, scaleHex(wall, 1.06));
  f.box(P, 0, h + 0.35, 0, 2.4, 2.8, 2.4, wall, { faces: SIDES });
  for (let side = 0; side < 4; side++) {
    f.plate('wood_planks', side, 1.2, 0, h + 0.8, 0.9, 1.7, 0.07, 0x15120f, { faces: 'pz', light: 0.3 });
    for (let k = 1; k <= 3; k++) f.plate('wood_planks', side, 1.6, 0, (h * k) / 4, 0.4, 1.0, 0.07, 0x15120f, { faces: 'pz', light: 0.3 });
  }
  f.box(P, 0, h + 3.15, 0, 2.8, 0.25, 2.8, scaleHex(wall, 1.06));
  f.lathe(P, 0, h + 3.4, 0, [[1.15, 0], [1.05, 0.55], [0.7, 1.0], [0.2, 1.25], [0.05, 1.9]], scaleHex(wall, 0.95), { segs: 8, crease: 60 });
}

/** Elevated steel water tank on four braced legs, riser pipe and ladder. */
export function waterTower(f, rng) {
  const h = 14 + rng() * 6;
  const M = 'painted_metal';
  const leg = 0x70757a;
  const tank = scaleHex(rng.pick([0xb9b3a4, 0xa8ada6, 0xb0a48c]), 0.9 + rng() * 0.12);
  const top = 1.9;
  const foot = 2.7;
  const at = (s, t) => foot + (top - foot) * t;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [sx, sz] of corners) f.beam(M, [sx * foot, -SINK, sz * foot], [sx * top, h, sz * top], 0.26, leg, { faces: SIDES });
  // Two tiers of girts with a cross of rods in every bay.
  for (let tier = 0; tier < 2; tier++) {
    const t0 = tier / 2;
    const t1 = (tier + 1) / 2;
    const r0 = at(0, t0);
    const r1 = at(0, t1);
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k];
      const [bx, bz] = corners[(k + 1) % 4];
      const o = { faces: 'px nx py ny' };
      f.beam(M, [ax * r1, h * t1, az * r1], [bx * r1, h * t1, bz * r1], 0.14, leg, o);
      f.beam(M, [ax * r0, h * t0 + 0.2, az * r0], [bx * r1, h * t1 - 0.2, bz * r1], 0.07, leg, o);
      f.beam(M, [bx * r0, h * t0 + 0.2, bz * r0], [ax * r1, h * t1 - 0.2, az * r1], 0.07, leg, o);
    }
  }
  f.beam(M, [0, -SINK, 0], [0, h, 0], 0.3, 0x5b5f62, { faces: SIDES });
  f.beam(M, [top + 0.5, 0.6, 0], [top + 0.5, h + 3.4, 0], 0.09, leg, { faces: SIDES });
  // Tank: riveted shell with two hoops, a walkway rim, conical roof and finial.
  f.lathe(M, 0, h, 0, [[2.2, -0.5], [3.4, 0], [3.4, 1.45], [3.47, 1.5], [3.47, 1.62], [3.4, 1.67], [3.4, 3.1], [3.47, 3.15], [3.47, 3.27], [3.4, 3.32], [3.4, 4.6], [3.62, 4.62], [0.25, 6.1], [0.05, 6.7]], tank, { segs: 12, crease: 50 });
}

/** Range control tower: a cabin with a window band on a braced steel frame, gallery and stair. */
export function rangeTower(f, rng) {
  const M = 'painted_metal';
  const steel = 0x5a5e58;
  const H = 8.6 + rng() * 1.2;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [sx, sz] of corners) f.beam(M, [sx * 1.7, -SINK, sz * 1.7], [sx * 1.5, H, sz * 1.5], 0.2, steel, { faces: SIDES });
  for (let k = 0; k < 4; k++) {
    const [ax, az] = corners[k];
    const [bx, bz] = corners[(k + 1) % 4];
    const o = { faces: 'px nx py ny' };
    f.beam(M, [ax * 1.6, H / 2, az * 1.6], [bx * 1.6, H / 2, bz * 1.6], 0.12, steel, o);
    f.beam(M, [ax * 1.7, 0.2, az * 1.7], [bx * 1.6, H / 2, bz * 1.6], 0.06, steel, o);
    f.beam(M, [ax * 1.6, H / 2, az * 1.6], [bx * 1.5, H - 0.2, bz * 1.5], 0.06, steel, o);
  }
  // Gallery deck with a rail, cabin, oversailing roof.
  f.box(M, 0, H, 0, 4.6, 0.16, 4.6, 0x44484a);
  for (const s of [-1, 1]) {
    f.box(M, 0, H + 1.05, s * 2.25, 4.6, 0.06, 0.06, steel);
    f.box(M, s * 2.25, H + 1.05, 0, 0.06, 0.06, 4.6, steel);
  }
  for (const [sx, sz] of corners) f.beam(M, [sx * 2.25, H + 0.16, sz * 2.25], [sx * 2.25, H + 1.05, sz * 2.25], 0.06, steel, { faces: SIDES });
  const wall = rng.pick([0x6f7a62, 0x7d8576, 0x8a8468]);
  f.box('metal_corrugated', 0, H + 0.16, 0, 3.3, 2.45, 3.3, wall, { faces: SIDES });
  for (let side = 0; side < 4; side++) f.plate(M, side, 1.65, 0, H + 1.25, 2.9, 0.95, 0.05, 0x18222a, { faces: 'pz', light: 0.75 });
  f.box(M, 0, H + 2.61, 0, 4.2, 0.14, 4.2, 0x3a3e3a);
  // Stair down the side away from the map, in two flights.
  const sgn = f.toward[1] > 0 ? -1 : 1;
  f.beam(M, [-1.6, H, sgn * 2.6], [1.6, H / 2, sgn * 2.6], 0.5, 0x44484a, { faces: 'px nx py ny' });
  f.beam(M, [1.6, H / 2, sgn * 3.2], [-1.6, -0.3, sgn * 3.2], 0.5, 0x44484a, { faces: 'px nx py ny' });
  f.box(M, 1.9, H / 2 - 0.08, sgn * 2.9, 1.0, 0.1, 1.3, 0x44484a);
}
