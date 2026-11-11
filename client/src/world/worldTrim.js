// Detail the MapDef implies but does not spell out as solids (CONTRACT 9.7
// step 2): frames, sills and lintel casings round every opening, coping stones
// on exposed masonry wall tops, and the smooth wedges of ramps. Frames and
// copings are returned as visual-only boxes that go through the static-world
// mesher like authored trim (so they are culled against walls, tiled and
// baked the same way); ramps are meshed here.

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
