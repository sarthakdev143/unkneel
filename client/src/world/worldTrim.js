// Detail the MapDef implies but does not spell out as solids (CONTRACT 9.7
// step 2): frames, sills and lintel casings round every opening, coping stones
// on exposed masonry wall tops, and the smooth wedges of ramps. Frames and
// copings are returned as visual-only boxes that go through the static-world
// mesher like authored trim (so they are culled against walls, tiled and
// baked the same way); ramps and visual cylinders are meshed here.

import { SOLID } from '../../../shared/constants.js';
import { resolveTint } from '../../../shared/materials.js';
import { hexToLinear, scaleHex } from './util.js';

const VISUAL = SOLID.PLAYER_PASS | SOLID.BULLET_PASS;
/** Frame member proportions per frame surface: casing width, reveal lining, how far it stands proud of the wall. */
const FRAME_STYLE = {
  wood_planks: { casing: 0.09, lining: 0.035, proud: 0.025, tint: 1 },
  wood_crate: { casing: 0.09, lining: 0.035, proud: 0.025, tint: 1 },
  sandstone: { casing: 0.16, lining: 0.03, proud: 0.035, tint: 2 },
  concrete: { casing: 0.14, lining: 0.03, proud: 0.03, tint: 2 },
  metal_plate: { casing: 0.06, lining: 0.03, proud: 0.025, tint: 1 },
  painted_metal: { casing: 0.06, lining: 0.03, proud: 0.025, tint: 5 },
};
const DEFAULT_STYLE = { casing: 0.08, lining: 0.03, proud: 0.025, tint: 0 };
const MASONRY = new Set(['concrete', 'concrete_dark', 'brick', 'plaster', 'sandstone']);
const COPING_OVERHANG = 0.03;
const COPING_DEPTH = 0.07;

/** Board pitch of the timber surfaces, so a frame member can show one whole board. */
const BOARD_PITCH = { wood_planks: 0.15, wood_crate: 0.125 };

/**
 * @param {{upright?: boolean}} [o] upright: a vertical member (jamb): the texture's boards run up it
 */
function visualBox(min, max, surface, tint, o = {}) {
  const box = { min, max, surface, surfaceIndex: -1, tint, flags: VISUAL, pen: -1, kind: 'trim', prop: -1 };
  const pitch = BOARD_PITCH[surface];
  if (pitch) {
    // Centre the member on a board across its width (the world UV rule puts board joints at multiples of the pitch).
    const centre = (k) => pitch / 2 - (min[k] + max[k]) / 2;
    if (o.upright) {
      box.uvSwap = true;
      box.uvOffset = [centre(0), 0, centre(2)];
    } else box.uvOffset = [0, centre(1), 0];
  }
  return box;
}

/** True when a rendered solid contains the point. */
function insideRendered(solids, x, y, z) {
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.flags & SOLID.NO_RENDER) continue;
    if (x > s.min[0] && x < s.max[0] && y > s.min[1] && y < s.max[1] && z > s.min[2] && z < s.max[2]) return true;
  }
  return false;
}

/**
 * Frame members for every opening with a frame surface: two jambs, a head and
 * (windows) a projecting sill. Each member is one box through the wall: its
 * middle is hidden inside the wall, what shows is a reveal lining inside the
 * hole and a casing on both wall faces.
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {object[]} out
 */
function addOpeningFrames(mapDef, out) {
  const solids = mapDef.solids;
  for (const o of mapDef.openings) {
    if (!o.frame) continue;
    const st = FRAME_STYLE[o.frame] || DEFAULT_STYLE;
    const tint = resolveTint(o.frame, st.tint);
    const alongX = o.axis === 'x';
    const a = alongX ? o.x : o.z; // centre along the wall
    const t = alongX ? o.z : o.x; // centre through the wall
    const a0 = a - o.width / 2;
    const a1 = a + o.width / 2;
    const y0 = o.y - o.height / 2;
    const y1 = o.y + o.height / 2;
    const t0 = t - o.thickness / 2 - st.proud;
    const t1 = t + o.thickness / 2 + st.proud;
    const C = st.casing;
    const L = st.lining;
    const box = (al, yl, tl, ah, yh, th, upright = false) =>
      out.push(visualBox(alongX ? [al, yl, tl] : [tl, yl, al], alongX ? [ah, yh, th] : [th, yh, ah], o.frame, tint, { upright }));
    const wallAt = (al, y) => (alongX ? insideRendered(solids, al, y, t) : insideRendered(solids, t, y, al));
    const isWindow = o.kind === 'window';
    const hasHead = wallAt(a, y1 + C * 0.5);
    const top = hasHead ? y1 + C : y1;
    const bottom = isWindow ? y0 + L : y0;
    // Jambs: only cased where there is wall beside the hole.
    const leftWall = wallAt(a0 - C * 0.5, o.y);
    const rightWall = wallAt(a1 + C * 0.5, o.y);
    box(leftWall ? a0 - C : a0 - 0.005, bottom, t0, a0 + L, top, t1, true);
    box(a1 - L, bottom, t0, rightWall ? a1 + C : a1 + 0.005, top, t1, true);
    if (hasHead) box(a0 + L, y1 - L, t0, a1 - L, y1 + C, t1);
    if (isWindow) {
      const reach = st.proud + 0.045;
      box(a0 - (leftWall ? C + 0.03 : 0), y0 - 0.05, t0 - reach + st.proud, a1 + (rightWall ? C + 0.03 : 0), y0 + L, t1 + reach - st.proud);
    }
    if (isWindow && o.clip) {
      // Barred: a clipped pane (shots pass, bodies do not) reads as barred at a glance.
      for (let bx = a0 + 0.45; bx < a1 - 0.2; bx += 0.45) box(bx - 0.025, y0, t - 0.03, bx + 0.025, y1, t + 0.03, true);
    }
  }
}

/**
 * Coping on masonry walls whose top is open to the sky: a band flush with the
 * top (nobody stands on air) that overhangs both faces a little.
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {object[]} out
 */
function addCopings(mapDef, out) {
  const solids = mapDef.solids;
  const n = mapDef.worldSolidCount ?? solids.length;
  for (let i = 0; i < n; i++) {
    const s = solids[i];
    if (s.kind !== 'wall' || s.flags & SOLID.NO_RENDER || !MASONRY.has(s.surface)) continue;
    const dx = s.max[0] - s.min[0];
    const dz = s.max[2] - s.min[2];
    const thin = Math.min(dx, dz);
    const long = Math.max(dx, dz);
    if (thin < 0.14 || thin > 0.75 || long < 0.9 || s.max[1] - s.min[1] < 0.6) continue;
    const top = s.max[1];
    if (top > mapDef.bounds.max[1] - 0.5) continue;
    const alongX = dx >= dz;
    // Exposed along its whole length?
    let exposed = true;
    for (let k = 0; k < 3 && exposed; k++) {
      const f = 0.15 + 0.35 * k;
      const px = alongX ? s.min[0] + dx * f : (s.min[0] + s.max[0]) / 2;
      const pz = alongX ? (s.min[2] + s.max[2]) / 2 : s.min[2] + dz * f;
      if (insideRendered(solids, px, top + 0.04, pz)) exposed = false;
    }
    if (!exposed) continue;
    const surface = s.surface === 'plaster' ? 'concrete' : s.surface;
    const tint = s.surface === 'plaster' ? resolveTint('concrete', 2) : scaleHex(s.tint, 0.88);
    const o = COPING_OVERHANG;
    out.push(
      visualBox(
        alongX ? [s.min[0], top - COPING_DEPTH, s.min[2] - o] : [s.min[0] - o, top - COPING_DEPTH, s.min[2]],
        alongX ? [s.max[0], top, s.max[2] + o] : [s.max[0] + o, top, s.max[2]],
        surface,
        tint,
      ),
    );
  }
}

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @returns {object[]} Solid-shaped visual boxes (never part of collision)
 */
export function buildTrimSolids(mapDef) {
  const out = [];
  addOpeningFrames(mapDef, out);
  addCopings(mapDef, out);
  return out;
}

/**
 * Ramp wedges: the sloped deck, the vertical face at the high end and the two
 * triangular cheeks, cut into strips no longer than `maxQuad` along the run.
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {{batchFor: (surface: string, x: number, z: number) => import('./meshBuilder.js').MeshBuilder, addSample: Function}} world
 * @param {(surfaceId: string) => number} tileSize
 * @param {number} maxQuad
 */
export function meshRamps(mapDef, world, tileSize, maxQuad) {
  const tint = [0, 0, 0];
  for (const ramp of mapDef.ramps) {
    const [x0, y0, z0] = ramp.min;
    const [x1, y1, z1] = ramp.max;
    const alongX = ramp.dir[1] === 'x';
    const up = ramp.dir[0] === '+';
    const run = alongX ? x1 - x0 : z1 - z0;
    const rise = y1 - y0;
    const hyp = Math.sqrt(run * run + rise * rise);
    const low = alongX ? (up ? x0 : x1) : up ? z0 : z1;
    const dirSign = up ? 1 : -1;
    const s0 = alongX ? z0 : x0;
    const s1 = alongX ? z1 : x1;
    const tile = 1 / tileSize(ramp.surface);
    const mesh = world.batchFor(ramp.surface, (x0 + x1) / 2, (z0 + z1) / 2);
    hexToLinear(ramp.tint, tint);
    /** Point at distance t along the run (from the low edge), height y, side coordinate s. */
    const P = (t, y, s) => (alongX ? [low + dirSign * t, y, s] : [s, y, low + dirSign * t]);
    const vertex = (p, n, u, v) => {
      const i = mesh.vertex(p[0], p[1], p[2], n[0], n[1], n[2]);
      mesh.setColor(i, tint[0], tint[1], tint[2]);
      mesh.setUv(i, u * tile, v * tile);
      mesh.setSample(i, world.addSample(p[0], p[1], p[2], n[0], n[1], n[2]));
      return i;
    };
    /** Emit a quad with the winding that faces `n`. */
    const face = (pa, pb, pc, pd, n, uv) => {
      const a = vertex(pa, n, uv[0], uv[1]);
      const b = vertex(pb, n, uv[2], uv[3]);
      const c = vertex(pc, n, uv[4], uv[5]);
      const d = vertex(pd, n, uv[6], uv[7]);
      const ex = pb[0] - pa[0];
      const ey = pb[1] - pa[1];
      const ez = pb[2] - pa[2];
      const fx = pd[0] - pa[0];
      const fy = pd[1] - pa[1];
      const fz = pd[2] - pa[2];
      const dot = (ey * fz - ez * fy) * n[0] + (ez * fx - ex * fz) * n[1] + (ex * fy - ey * fx) * n[2];
      if (dot >= 0) mesh.quad(a, b, c, d);
      else mesh.quad(a, d, c, b);
    };
    const steps = Math.max(1, Math.ceil(hyp / maxQuad));
    const sides = Math.max(1, Math.ceil((s1 - s0) / maxQuad));
    const slopeN = alongX ? [(-dirSign * rise) / hyp, run / hyp, 0] : [0, run / hyp, (-dirSign * rise) / hyp];
    for (let k = 0; k < steps; k++) {
      const ta = (run * k) / steps;
      const tb = (run * (k + 1)) / steps;
      const ya = y0 + (rise * k) / steps;
      const yb = y0 + (rise * (k + 1)) / steps;
      const la = (hyp * k) / steps;
      const lb = (hyp * (k + 1)) / steps;
      // Deck: texture runs with the slope length so it does not stretch.
      for (let j = 0; j < sides; j++) {
        const sa = s0 + ((s1 - s0) * j) / sides;
        const sb = s0 + ((s1 - s0) * (j + 1)) / sides;
        face(P(ta, ya, sa), P(tb, yb, sa), P(tb, yb, sb), P(ta, ya, sb), slopeN, alongX ? [la, sa, lb, sa, lb, sb, la, sb] : [sa, la, sa, lb, sb, lb, sb, la]);
      }
      // Cheeks (the first strip degenerates to a triangle, which is fine).
      for (const [s, sign] of [[s0, -1], [s1, 1]]) {
        const n = alongX ? [0, 0, sign] : [sign, 0, 0];
        const ua = alongX ? low + dirSign * ta : low + dirSign * ta;
        const ub = alongX ? low + dirSign * tb : low + dirSign * tb;
        face(P(ta, y0, s), P(tb, y0, s), P(tb, yb, s), P(ta, ya, s), n, [ua, y0, ub, y0, ub, yb, ua, ya]);
      }
    }
    // The wall at the high end.
    const backN = alongX ? [dirSign, 0, 0] : [0, 0, dirSign];
    const rows = Math.max(1, Math.ceil(rise / maxQuad));
    for (let j = 0; j < sides; j++) {
      const sa = s0 + ((s1 - s0) * j) / sides;
      const sb = s0 + ((s1 - s0) * (j + 1)) / sides;
      for (let r = 0; r < rows; r++) {
        const ya = y0 + (rise * r) / rows;
        const yb = y0 + (rise * (r + 1)) / rows;
        face(P(run, ya, sa), P(run, ya, sb), P(run, yb, sb), P(run, yb, sa), backN, [sa, ya, sb, ya, sb, yb, sa, yb]);
      }
    }
  }
}

/** Along-axis spacing of a cylinder, matched to the static-world cell so the bake is not one sample for a whole tank. */
const ROUND_STEP = 1.75;

/**
 * Visual cylinders (MapBuilder.cylinder) merged into the surface batches they
 * share with the boxes. Smooth radial normals; the segment count is the
 * silhouette. `omit` radians centred on world down are left open.
 * @param {import('../../../shared/types.js').MapDef & {rounds?: object[]}} mapDef
 * @param {{batchFor: (surface: string, x: number, z: number) => import('./meshBuilder.js').MeshBuilder, addSample: Function}} world
 * @param {(surfaceId: string) => number} tileSize
 */
export function meshRounds(mapDef, world, tileSize) {
  const rounds = mapDef.rounds || [];
  if (rounds.length === 0) return;
  const tint = [0, 0, 0];
  for (const round of rounds) {
    const [ax0, ay0, az0] = round.a;
    const [bx0, by0, bz0] = round.b;
    let dx = bx0 - ax0;
    let dy = by0 - ay0;
    let dz = bz0 - az0;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const radius = round.radius;
    if (len < 0.02 || !(radius > 0)) continue;
    dx /= len;
    dy /= len;
    dz /= len;
    // u ⟂ axis, v = u × axis, so angle 0 lies along v. For a horizontal axis v is world up.
    let rx = 0;
    let ry = 1;
    let rz = 0;
    if (Math.abs(dy) > 0.92) {
      rx = 1;
      ry = 0;
    }
    let ux = dy * rz - dz * ry;
    let uy = dz * rx - dx * rz;
    let uz = dx * ry - dy * rx;
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = uy * dz - uz * dy;
    const vy = uz * dx - ux * dz;
    const vz = ux * dy - uy * dx;
    const segs = Math.max(4, Math.min(24, round.segs || 8));
    const omit = round.omit > 0 ? round.omit : 0;
    const full = omit <= 0.001 || omit >= 6.2;
    const down = Math.atan2(-uy, -vy);
    const a0 = full ? 0 : down + omit / 2;
    const sweep = full ? Math.PI * 2 : Math.PI * 2 - omit;
    const rings = Math.max(1, Math.ceil(len / ROUND_STEP));
    const rows = rings + 1;
    const cols = segs + 1;
    const tile = 1 / tileSize(round.surface);
    const mesh = world.batchFor(round.surface, (ax0 + bx0) / 2, (az0 + bz0) / 2);
    hexToLinear(round.tint, tint);
    const pos = new Float32Array(rows * cols * 3);
    const idx = new Int32Array(rows * cols);
    const vert = (x, y, z, nx, ny, nz, u, v) => {
      const i = mesh.vertex(x, y, z, nx, ny, nz);
      mesh.setColor(i, tint[0], tint[1], tint[2]);
      mesh.setUv(i, u * tile, v * tile);
      mesh.setSample(i, world.addSample(x, y, z, nx, ny, nz));
      return i;
    };
    const face = (ia, ib, ic, id, pa, pb, pd, n) => {
      const ex = pb[0] - pa[0];
      const ey = pb[1] - pa[1];
      const ez = pb[2] - pa[2];
      const fx = pd[0] - pa[0];
      const fy = pd[1] - pa[1];
      const fz = pd[2] - pa[2];
      const dot = (ey * fz - ez * fy) * n[0] + (ez * fx - ex * fz) * n[1] + (ex * fy - ey * fx) * n[2];
      if (dot >= 0) mesh.quad(ia, ib, ic, id);
      else mesh.quad(ia, id, ic, ib);
    };
    for (let r = 0; r < rows; r++) {
      const t = (len * r) / rings;
      const px = ax0 + dx * t;
      const py = ay0 + dy * t;
      const pz = az0 + dz * t;
      for (let i = 0; i < cols; i++) {
        const theta = a0 + (sweep * i) / segs;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const ox = radius * (ct * vx + st * ux);
        const oy = radius * (ct * vy + st * uy);
        const oz = radius * (ct * vz + st * uz);
        const k = r * cols + i;
        pos[k * 3] = px + ox;
        pos[k * 3 + 1] = py + oy;
        pos[k * 3 + 2] = pz + oz;
        idx[k] = vert(px + ox, py + oy, pz + oz, ct * vx + st * ux, ct * vy + st * uy, ct * vz + st * uz, radius * (theta - a0), t);
      }
    }
    const nrm = [0, 0, 0];
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < segs; i++) {
        const k00 = r * cols + i;
        const k01 = k00 + 1;
        const k11 = k01 + cols;
        const k10 = k00 + cols;
        const pa = [pos[k00 * 3], pos[k00 * 3 + 1], pos[k00 * 3 + 2]];
        const pb = [pos[k01 * 3], pos[k01 * 3 + 1], pos[k01 * 3 + 2]];
        const pd = [pos[k10 * 3], pos[k10 * 3 + 1], pos[k10 * 3 + 2]];
        // Outward normal at the quad centre (the average of the two spoke normals).
        nrm[0] = (pa[0] + pb[0]) / 2 - (ax0 + dx * ((len * r) / rings));
        nrm[1] = (pa[1] + pb[1]) / 2 - (ay0 + dy * ((len * r) / rings));
        nrm[2] = (pa[2] + pb[2]) / 2 - (az0 + dz * ((len * r) / rings));
        face(idx[k00], idx[k01], idx[k11], idx[k10], pa, pb, pd, nrm);
      }
    }
    if (!round.caps) continue;
    for (const end of [0, rows - 1]) {
      const sign = end === 0 ? -1 : 1;
      const t = end === 0 ? 0 : len;
      const cx = ax0 + dx * t;
      const cy = ay0 + dy * t;
      const cz = az0 + dz * t;
      const c = vert(cx, cy, cz, sign * dx, sign * dy, sign * dz, 0, 0);
      const nn = [sign * dx, sign * dy, sign * dz];
      for (let i = 0; i < segs; i++) {
        const k0 = end * cols + i;
        const k1 = k0 + 1;
        const pa = [cx, cy, cz];
        const pb = [pos[k0 * 3], pos[k0 * 3 + 1], pos[k0 * 3 + 2]];
        const pc = [pos[k1 * 3], pos[k1 * 3 + 1], pos[k1 * 3 + 2]];
        const ex = pb[0] - pa[0];
        const ey = pb[1] - pa[1];
        const ez = pb[2] - pa[2];
        const fx = pc[0] - pa[0];
        const fy = pc[1] - pa[1];
        const fz = pc[2] - pa[2];
        const dot = (ey * fz - ez * fy) * nn[0] + (ez * fx - ex * fz) * nn[1] + (ex * fy - ey * fx) * nn[2];
        if (dot >= 0) mesh.tri(c, idx[k0], idx[k1]);
        else mesh.tri(c, idx[k1], idx[k0]);
      }
    }
  }
}
