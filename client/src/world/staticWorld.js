// The static world mesher (CONTRACT 9.7 step 1): every rendered solid of a
// MapDef becomes quads in one merged mesh per surface, with world UVs, the
// solid's tint and a light-bake sample per vertex.
//
// Each face is tiled into world-aligned cells of at most CELL metres. Inside a
// cell the mesher adds grid lines where it matters:
//   - at the edges of every solid that covers part of the face, so the hidden
//     part can be dropped exactly (no overdraw, no z-fighting on coincident
//     faces, no bake samples buried in geometry);
//   - at, and a little outside, the footprint of low solids that stand on the
//     face (crates, steps, sills, prop collision boxes), so their contact
//     shadow is baked crisply instead of being smeared over a 2 m quad.
// Neighbouring cells with different lines are stitched with triangle fans, so
// the result has no T-junctions and no cracks.

import { SOLID } from '../../../shared/constants.js';
import { MeshBuilder } from './meshBuilder.js';
import { createSampleTable } from './sampleTable.js';
import { hexToLinear } from './util.js';

/** Largest quad edge. The contract asks for 2 m; world grid lines sit every CELL metres. */
export const CELL = 1.75;
/** A grid line closer than this to the face edge is dropped (so quads reach at most CELL + EDGE_MERGE = 2 m). */
const EDGE_MERGE = 0.25;
/** Faces smaller than this in both directions are one quad with one bake sample. */
const SMALL = 0.6;
/** Distance of the extra grid line outside a low solid standing on a face. */
const REFINE = 0.32;
/** Solids rising less than this from a face get the extra line (walls do not need it: their occlusion falls off slowly). */
const REFINE_MAX_RISE = 3.0;
/** How far in front of a face a solid still counts as touching it. */
const CONTACT = 0.5;
const EPS = 1e-4;
const MAX_LINES = 14;

/** In-plane axes per face axis: X faces use (z, y), Y faces (x, z), Z faces (x, y): the world UV rule of CONTRACT 9.5. */
const AXIS_U = [2, 0, 0];
const AXIS_V = [1, 2, 1];
const HASH_CELL = 4;

const lineKey = (v) => Math.round(v * 2000);

/** Uniform XZ hash of solids for neighbour queries. */
function createSolidHash(solids, bounds) {
  const x0 = bounds.min[0] - 8;
  const z0 = bounds.min[2] - 8;
  const nx = Math.max(1, Math.ceil((bounds.max[0] + 8 - x0) / HASH_CELL));
  const nz = Math.max(1, Math.ceil((bounds.max[2] + 8 - z0) / HASH_CELL));
  /** @type {number[][]} */
  const cells = Array.from({ length: nx * nz }, () => []);
  const cx = (x) => Math.max(0, Math.min(nx - 1, Math.floor((x - x0) / HASH_CELL)));
  const cz = (z) => Math.max(0, Math.min(nz - 1, Math.floor((z - z0) / HASH_CELL)));
  const stamp = new Uint32Array(solids.length);
  let tick = 0;
  return {
    add(i) {
      const s = solids[i];
      for (let z = cz(s.min[2]); z <= cz(s.max[2]); z++) for (let x = cx(s.min[0]); x <= cx(s.max[0]); x++) cells[z * nx + x].push(i);
    },
    /** Indices of solids whose hash cells touch the XZ rectangle. @param {number[]} out */
    query(minX, minZ, maxX, maxZ, out) {
      out.length = 0;
      tick++;
      for (let z = cz(minZ); z <= cz(maxZ); z++) {
        for (let x = cx(minX); x <= cx(maxX); x++) {
          const list = cells[z * nx + x];
          for (let k = 0; k < list.length; k++) {
            const i = list[k];
            if (stamp[i] !== tick) {
              stamp[i] = tick;
              out.push(i);
            }
          }
        }
      }
      return out;
    },
  };
}

/** Sorted unique insert with a merge distance. Exact lines win over refinement lines. */
function addLine(lines, value, lo, hi, merge) {
  if (value <= lo + merge || value >= hi - merge) return;
  for (let i = 0; i < lines.length; i++) if (Math.abs(lines[i] - value) < merge) return;
  lines.push(value);
}

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {object} opts
 * @param {Array<object>} [opts.extraSolids] visual-only boxes (opening trim, copings) meshed like trim solids
 * @param {(surfaceId: string) => number} opts.tileSize metres per texture repeat
 * @param {ReturnType<import('./util.js').createSlicer>} opts.slicer
 * @param {(fraction: number) => void} [opts.onProgress]
 * @returns {Promise<null | {batches: Map<string, {surface: string, mesh: MeshBuilder}>, samples: {count: number, position: Float32Array, normal: Float32Array, flat: Uint8Array}, addSample: Function, stats: object}>}
 */
export async function meshStaticWorld(mapDef, opts) {
  const { slicer, tileSize } = opts;
  const onProgress = opts.onProgress || (() => {});
  const bounds = mapDef.bounds;
  /** Authored solids first (indices match ctx.world), then the visual-only extras. */
  const solids = opts.extraSolids && opts.extraSolids.length ? mapDef.solids.concat(opts.extraSolids) : mapDef.solids;
  const rendered = [];
  /** Solids drawn with rounded edges (Solid.bevel): meshed by meshBevelled, not by the cells. */
  const bevelled = [];
  const hash = createSolidHash(solids, bounds);
  for (let i = 0; i < solids.length; i++) {
    hash.add(i);
    if ((solids[i].flags & SOLID.NO_RENDER) === 0) (solids[i].bevel > 0 ? bevelled : rendered).push(i);
  }

  // ---- bake samples -------------------------------------------------------
  const samples = createSampleTable();
  const addSample = samples.add;

  // ---- batches: one mesh per surface (and per map quarter on large maps) ----
  const surfaceCount = new Set(rendered.concat(bevelled).map((i) => solids[i].surface)).size + mapDef.ramps.length;
  const spanX = bounds.max[0] - bounds.min[0];
  const spanZ = bounds.max[2] - bounds.min[2];
  const quarters = spanX * spanZ > 2500 && surfaceCount * 4 <= 52 ? 2 : 1;
  const midX = (bounds.min[0] + bounds.max[0]) / 2;
  const midZ = (bounds.min[2] + bounds.max[2]) / 2;
  /** @type {Map<string, {surface: string, mesh: MeshBuilder}>} */
  const batches = new Map();
  function batchFor(surface, x, z) {
    const q = quarters === 1 ? 0 : (x >= midX ? 1 : 0) + (z >= midZ ? 2 : 0);
    const key = `${surface}#${q}`;
    let b = batches.get(key);
    if (!b) batches.set(key, (b = { surface, mesh: new MeshBuilder({ uv: true, color: 3, sample: true }, 1024) }));
    return b.mesh;
  }

  // ---- pass 1: cells -------------------------------------------------------
  /** @type {Map<string, {h: Map<number, number[]>, v: Map<number, number[]>}>} */
  const planes = new Map();
  function planeFor(axis, sign, c) {
    const key = `${axis}${sign > 0 ? '+' : '-'}${Math.round(c * 1000)}`;
    let p = planes.get(key);
    if (!p) planes.set(key, (p = { h: new Map(), v: new Map() }));
    return p;
  }
  const pushAll = (map, key, values) => {
    let list = map.get(key);
    if (!list) map.set(key, (list = []));
    for (let i = 0; i < values.length; i++) list.push(values[i]);
  };

  /** @type {Array<{solid: number, axis: number, sign: number, c: number, us: number[], vs: number[], keep: Uint8Array|null, flat: boolean, plane: any}>} */
  const cells = [];
  const near = [];
  const pos = [0, 0, 0];
  /** @type {Map<MeshBuilder, number[]>} vertices and indices each mesh will receive (a close upper estimate) */
  const demand = new Map();
  /** Most grid corners any cell has. */
  let maxGrid = 4;
  /** Scratch, reused per cell: rectangles (u0, v0, u1, v1) that hide the face, and refinement lines. */
  const covers = [];
  const refineU = [];
  const refineV = [];
  const stats = { solids: rendered.length, faces: 0, culledFaces: 0, cells: 0, quads: 0, fans: 0, bevelled: 0, bevelFaces: 0, bevelEdges: 0 };
  const bmin = bounds.min;
  const bmax = bounds.max;

  const stage = slicer.stage;
  slicer.stage = `${stage}: cells`;
  if (await slicer.pause()) return null;
  for (let r = 0; r < rendered.length; r++) {
    const si = rendered[r];
    const s = solids[si];
    for (let axis = 0; axis < 3; axis++) {
      const ua = AXIS_U[axis];
      const va = AXIS_V[axis];
      for (let sign = -1; sign <= 1; sign += 2) {
        const c = sign > 0 ? s.max[axis] : s.min[axis];
        // A face on or beyond the playable volume that looks away from it can never be seen.
        if (sign > 0 ? c >= bmax[axis] - 1e-3 && axis !== 1 : c <= bmin[axis] + 1e-3) {
          stats.culledFaces++;
          continue;
        }
        stats.faces++;
        const fu0 = s.min[ua];
        const fu1 = s.max[ua];
        const fv0 = s.min[va];
        const fv1 = s.max[va];
        const small = fu1 - fu0 < SMALL && fv1 - fv0 < SMALL;
        // World-aligned cell boundaries.
        const cutsU = [fu0];
        const cutsV = [fv0];
        if (!small) {
          for (let k = Math.ceil((fu0 + EDGE_MERGE) / CELL); k * CELL < fu1 - EDGE_MERGE; k++) cutsU.push(k * CELL);
          for (let k = Math.ceil((fv0 + EDGE_MERGE) / CELL); k * CELL < fv1 - EDGE_MERGE; k++) cutsV.push(k * CELL);
        }
        cutsU.push(fu1);
        cutsV.push(fv1);
        const plane = planeFor(axis, sign, c);
        for (let cj = 0; cj < cutsV.length - 1; cj++) {
          // A face the size of the map is thousands of cells: yield inside it too.
          if (cutsU.length > 6 && slicer.due() && (await slicer.pause())) return null;
          for (let ci = 0; ci < cutsU.length - 1; ci++) {
            const u0 = cutsU[ci];
            const u1 = cutsU[ci + 1];
            const v0 = cutsV[cj];
            const v1 = cutsV[cj + 1];
            // Solids around this cell.
            const qx0 = axis === 0 ? c - 1 : u0 - REFINE;
            const qx1 = axis === 0 ? c + 1 : u1 + REFINE;
            const qz0 = axis === 2 ? c - 1 : axis === 0 ? u0 - REFINE : v0 - REFINE;
            const qz1 = axis === 2 ? c + 1 : axis === 0 ? u1 + REFINE : v1 + REFINE;
            hash.query(qx0, qz0, qx1, qz1, near);
            const us = [u0, u1];
            const vs = [v0, v1];
            covers.length = 0;
            refineU.length = 0;
            refineV.length = 0;
            for (let k = 0; k < near.length; k++) {
              const bi = near[k];
              if (bi === si) continue;
              const b = solids[bi];
              const b0 = b.min[axis];
              const b1 = b.max[axis];
              const bu0 = b.min[ua];
              const bu1 = b.max[ua];
              const bv0 = b.min[va];
              const bv1 = b.max[va];
              if (bu1 <= u0 - REFINE || bu0 >= u1 + REFINE || bv1 <= v0 - REFINE || bv0 >= v1 + REFINE) continue;
              const isRendered = (b.flags & SOLID.NO_RENDER) === 0;
              let cover = false;
              if (isRendered && b.surface !== 'glass') {
                if (sign > 0) cover = (b0 <= c + EPS && b1 > c + EPS) || (Math.abs(b1 - c) <= EPS && b0 < c - EPS && bi < si);
                else cover = (b1 >= c - EPS && b0 < c - EPS) || (Math.abs(b0 - c) <= EPS && b1 > c + EPS && bi < si);
              }
              const blocking = (b.flags & SOLID.BULLET_PASS) === 0;
              const rise = sign > 0 ? b1 - c : c - b0;
              const contact = blocking && rise > EPS && (sign > 0 ? b0 < c + CONTACT : b1 > c - CONTACT);
              if (!cover && !contact) continue;
              const overlaps = bu1 > u0 + EPS && bu0 < u1 - EPS && bv1 > v0 + EPS && bv0 < v1 - EPS;
              if (cover && overlaps) covers.push(bu0, bv0, bu1, bv1);
              if (small) continue;
              if (overlaps) {
                addLine(us, bu0, u0, u1, 0.02);
                addLine(us, bu1, u0, u1, 0.02);
                addLine(vs, bv0, v0, v1, 0.02);
                addLine(vs, bv1, v0, v1, 0.02);
              }
              if (contact && rise <= REFINE_MAX_RISE) {
                // The line just outside the footprint only matters where the footprint runs alongside this cell.
                if (bv1 > v0 && bv0 < v1) refineU.push(bu0 - REFINE, bu1 + REFINE);
                if (bu1 > u0 && bu0 < u1) refineV.push(bv0 - REFINE, bv1 + REFINE);
              }
            }
            for (let k = 0; k < refineU.length && us.length < MAX_LINES; k++) addLine(us, refineU[k], u0, u1, 0.22);
            for (let k = 0; k < refineV.length && vs.length < MAX_LINES; k++) addLine(vs, refineV[k], v0, v1, 0.22);
            us.sort((a, b) => a - b);
            vs.sort((a, b) => a - b);
            // Drop sub-quads hidden behind a covering solid.
            const nu = us.length - 1;
            const nv = vs.length - 1;
            let keep = null;
            let kept = nu * nv;
            if (covers.length > 0) {
              keep = new Uint8Array(nu * nv);
              kept = 0;
              for (let j = 0; j < nv; j++) {
                const mv = (vs[j] + vs[j + 1]) / 2;
                for (let i = 0; i < nu; i++) {
                  const mu = (us[i] + us[i + 1]) / 2;
                  let hidden = false;
                  for (let k = 0; k < covers.length; k += 4) {
                    if (mu > covers[k] && mu < covers[k + 2] && mv > covers[k + 1] && mv < covers[k + 3]) {
                      hidden = true;
                      break;
                    }
                  }
                  if (!hidden) {
                    keep[j * nu + i] = 1;
                    kept++;
                  }
                }
              }
            }
            if (kept === 0) continue;
            // Which mesh the cell goes to is known here: add up what each will hold, so pass 2
            // can size them once instead of outgrowing them a dozen times.
            pos[axis] = c;
            pos[ua] = (us[0] + us[nu]) / 2;
            pos[va] = (vs[0] + vs[nv]) / 2;
            const target = batchFor(s.surface, pos[0], pos[2]);
            const need = demand.get(target) || [0, 0];
            need[0] += (nu + 1) * (nv + 1) + 8;
            need[1] += kept * 6 + 24;
            demand.set(target, need);
            if ((nu + 1) * (nv + 1) > maxGrid) maxGrid = (nu + 1) * (nv + 1);
            cells.push({ solid: si, axis, sign, c, us, vs, keep, flat: small, plane, mesh: target });
            // Border points other cells on this plane may have to stitch to.
            pushAll(plane.h, lineKey(v0), us);
            pushAll(plane.h, lineKey(v1), us);
            pushAll(plane.v, lineKey(u0), vs);
            pushAll(plane.v, lineKey(u1), vs);
          }
        }
      }
    }
    if (slicer.due()) {
      onProgress(0.6 * (r / rendered.length));
      if (await slicer.pause()) return null;
    }
  }
  slicer.stage = `${stage}: stitch lines`;
  if (await slicer.pause()) return null;
  for (const plane of planes.values()) {
    if (slicer.due() && (await slicer.pause())) return null;
    for (const map of [plane.h, plane.v]) {
      for (const [key, list] of map) {
        list.sort((a, b) => a - b);
        let n = 0;
        for (let i = 0; i < list.length; i++) if (n === 0 || list[i] - list[n - 1] > EPS) list[n++] = list[i];
        list.length = n;
        map.set(key, list);
      }
    }
  }
  stats.cells = cells.length;
  slicer.stage = `${stage}: quads`;
  if (await slicer.pause()) return null;

  // ---- pass 2: vertices and triangles ---------------------------------------
  // Bake samples are shared between quads: at most one per vertex, in practice about six in ten.
  let vertices = 0;
  for (const need of demand.values()) vertices += need[0];
  samples.reserve(Math.ceil(vertices * 0.7));
  if (await slicer.pause()) return null;
  // A quarter more than counted: the quads on a cell's border become fans with points of their own.
  for (const [mesh, need] of demand) {
    mesh.reserve(Math.ceil(need[0] * 1.25), Math.ceil(need[1] * 1.3));
    if (slicer.due() && (await slicer.pause())) return null;
  }
  if (await slicer.pause()) return null;
  const tint = [0, 0, 0];
  const ring = [];
  /** Vertex index per grid corner of the cell being meshed (-1 = not made yet). */
  const grid = new Int32Array(maxGrid);
  // Scratch lists of the extra points on a border quad's four edges (reused: one set per quad was
  // a few hundred thousand short-lived arrays a map).
  const bottom = [];
  const right = [];
  const top = [];
  const left = [];
  /** Points of a sorted line strictly between a and b, appended to `out` in travel order. */
  function between(list, a, b, out) {
    if (!list) return;
    const lo = Math.min(a, b) + EPS;
    const hi = Math.max(a, b) - EPS;
    let i = 0;
    let j = list.length;
    while (i < j) {
      const m = (i + j) >> 1;
      if (list[m] < lo) i = m + 1;
      else j = m;
    }
    const start = out.length;
    for (; i < list.length && list[i] <= hi; i++) out.push(list[i]);
    if (a > b) {
      for (let p = start, q = out.length - 1; p < q; p++, q--) {
        const t = out[p];
        out[p] = out[q];
        out[q] = t;
      }
    }
  }

  for (let ce = 0; ce < cells.length; ce++) {
    const cell = cells[ce];
    const { axis, sign, c, us, vs, keep } = cell;
    const s = solids[cell.solid];
    const ua = AXIS_U[axis];
    const va = AXIS_V[axis];
    const nu = us.length - 1;
    const nv = vs.length - 1;
    const tile = 1 / tileSize(s.surface);
    hexToLinear(s.tint, tint);
    const nx = axis === 0 ? sign : 0;
    const ny = axis === 1 ? sign : 0;
    const nz = axis === 2 ? sign : 0;
    // Counter-clockwise from outside: cross(u, v) is +Z on Z faces and the negative axis on X and Y faces.
    const flip = axis === 2 ? sign < 0 : sign > 0;
    pos[axis] = c;
    pos[ua] = (us[0] + us[nu]) / 2;
    pos[va] = (vs[0] + vs[nv]) / 2;
    const mesh = cell.mesh;
    const flatSample = cell.flat ? addSample(pos[0], pos[1], pos[2], nx, ny, nz, 1) : -1;
    // Visual-only trim may turn or shift its texture (a door jamb wants the boards running up it).
    const off = s.uvOffset;
    const offU = off ? off[ua] : 0;
    const offV = off ? off[va] : 0;
    const swap = !!s.uvSwap && axis !== 1;
    const vert = (u, v) => {
      pos[axis] = c;
      pos[ua] = u;
      pos[va] = v;
      const i = mesh.vertex(pos[0], pos[1], pos[2], nx, ny, nz);
      mesh.setColor(i, tint[0], tint[1], tint[2]);
      if (swap) mesh.setUv(i, (v + offV) * tile, (u + offU) * tile);
      else mesh.setUv(i, (u + offU) * tile, (v + offV) * tile);
      mesh.setSample(i, flatSample >= 0 ? flatSample : addSample(pos[0], pos[1], pos[2], nx, ny, nz));
      return i;
    };
    grid.fill(-1, 0, (nu + 1) * (nv + 1));
    const corner = (i, j) => {
      const k = j * (nu + 1) + i;
      if (grid[k] < 0) grid[k] = vert(us[i], vs[j]);
      return grid[k];
    };
    const hLo = cell.plane.h.get(lineKey(vs[0]));
    const hHi = cell.plane.h.get(lineKey(vs[nv]));
    const vLo = cell.plane.v.get(lineKey(us[0]));
    const vHi = cell.plane.v.get(lineKey(us[nu]));
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        if (keep && !keep[j * nu + i]) continue;
        const a = corner(i, j);
        const b = corner(i + 1, j);
        const d = corner(i + 1, j + 1);
        const e = corner(i, j + 1);
        // Extra points other cells put on this quad's outer edges.
        let extra = 0;
        ring.length = 0;
        if (!cell.flat && (i === 0 || j === 0 || i === nu - 1 || j === nv - 1)) {
          bottom.length = 0;
          right.length = 0;
          top.length = 0;
          left.length = 0;
          if (j === 0) between(hLo, us[i], us[i + 1], bottom);
          if (i === nu - 1) between(vHi, vs[j], vs[j + 1], right);
          if (j === nv - 1) between(hHi, us[i + 1], us[i], top);
          if (i === 0) between(vLo, vs[j + 1], vs[j], left);
          extra = bottom.length + right.length + top.length + left.length;
          if (extra > 0) {
            ring.push(a);
            for (const u of bottom) ring.push(vert(u, vs[j]));
            ring.push(b);
            for (const v of right) ring.push(vert(us[i + 1], v));
            ring.push(d);
            for (const u of top) ring.push(vert(u, vs[j + 1]));
            ring.push(e);
            for (const v of left) ring.push(vert(us[i], v));
          }
        }
        if (extra === 0) {
          if (flip) mesh.quad(a, e, d, b);
          else mesh.quad(a, b, d, e);
          stats.quads++;
        } else {
          const centre = vert((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2);
          for (let k = 0; k < ring.length; k++) {
            const p = ring[k];
            const q = ring[(k + 1) % ring.length];
            if (flip) mesh.tri(centre, q, p);
            else mesh.tri(centre, p, q);
          }
          stats.fans++;
        }
      }
    }
    // Every cell: one with all its refinement lines is a couple of hundred vertices, each a bake sample.
    if (slicer.due()) {
      onProgress(0.6 + 0.4 * (ce / cells.length));
      if (await slicer.pause()) return null;
    }
  }

  if (bevelled.length > 0) {
    slicer.stage = `${stage}: bevels`;
    if (await slicer.pause()) return null;
    if (!(await meshBevelled(bevelled, { solids, hash, bmin, bmax, batchFor, addSample, tileSize, stats, slicer }))) return null;
  }

  slicer.stage = stage;
  return {
    batches,
    batchFor,
    addSample,
    samples,
    stats,
  };
}

// ---- bevelled solids (Solid.bevel) ------------------------------------------------------------------
/** Segments of a bevelled edge's rounded profile: two, so the edge catches the light as a curve. */
const BEVEL_SEGS = 2;

/** World-aligned cuts across [lo, hi], at most CELL apart (the same rule as the faces above). */
function cutsBetween(lo, hi) {
  const out = [lo];
  if (hi - lo >= SMALL) for (let k = Math.ceil((lo + EDGE_MERGE) / CELL); k * CELL < hi - EDGE_MERGE; k++) out.push(k * CELL);
  out.push(hi);
  return out;
}

/**
 * A solid with `bevel` is meshed here, not by the cells above: its faces inset where an edge is rounded,
 * a strip of BEVEL_SEGS quads along each rounded edge, a patch at each corner where three meet. A face is
 * hidden where a solid drawn square covers it (a floor, a wall), drawn square-edged where one covers part
 * of it, and rounded where it is open or meets another bevelled solid (two cut blocks make a V joint).
 * Where a rounded edge runs into a hidden face (a block's foot on the floor), a cap in that face's plane
 * closes the notch. The collision stays the box; the drawn edges stand back by `bevel`.
 * @returns {Promise<boolean>} false when cancelled
 */
async function meshBevelled(list, ctx) {
  const { solids, hash, bmin, bmax, batchFor, addSample, tileSize, stats, slicer } = ctx;
  const near = [];
  const tint = [0, 0, 0];
  const p = [0, 0, 0];
  const w = [0, 0, 0];
  const state = new Int8Array(6);
  const unit = (axis, sign, out) => {
    out[0] = out[1] = out[2] = 0;
    out[axis] = sign;
    return out;
  };
  for (let r = 0; r < list.length; r++) {
    const si = list[r];
    const s = solids[si];
    const lo = s.min;
    const hi = s.max;
    const b = Math.min(s.bevel, (hi[0] - lo[0]) / 2.5, (hi[1] - lo[1]) / 2.5, (hi[2] - lo[2]) / 2.5);
    hash.query(lo[0] - 0.01, lo[2] - 0.01, hi[0] + 0.01, hi[2] + 0.01, near);
    // Face state: -1 looks out of the map, 0 covered, 1 partly covered (drawn square), 2 open (rounded edges).
    for (let axis = 0; axis < 3; axis++) {
      const ua = AXIS_U[axis];
      const va = AXIS_V[axis];
      for (let k = 0; k < 2; k++) {
        const sign = k ? 1 : -1;
        const c = sign > 0 ? hi[axis] : lo[axis];
        const f = axis * 2 + k;
        if (sign > 0 ? c >= bmax[axis] - 1e-3 && axis !== 1 : c <= bmin[axis] + 1e-3) {
          state[f] = -1;
          continue;
        }
        let covered = 0;
        for (let j = 0; j < 5; j++) {
          for (let i = 0; i < 5; i++) {
            p[axis] = c + sign * 0.002;
            p[ua] = lo[ua] + (hi[ua] - lo[ua]) * (0.02 + (0.96 * i) / 4);
            p[va] = lo[va] + (hi[va] - lo[va]) * (0.02 + (0.96 * j) / 4);
            for (let q = 0; q < near.length; q++) {
              const o = solids[near[q]];
              if (near[q] === si || o.bevel > 0 || o.flags & SOLID.NO_RENDER || o.surface === 'glass' || o.kind === 'trim') continue;
              if (p[0] > o.min[0] - EPS && p[0] < o.max[0] + EPS && p[1] > o.min[1] - EPS && p[1] < o.max[1] + EPS && p[2] > o.min[2] - EPS && p[2] < o.max[2] + EPS) {
                covered++;
                break;
              }
            }
          }
        }
        state[f] = covered === 25 ? 0 : covered > 0 ? 1 : 2;
      }
    }
    const open = (f) => state[f] === 2;
    const rounded = (f, g) => open(f) && open(g);
    const mesh = batchFor(s.surface, (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2);
    const tile = 1 / tileSize(s.surface);
    hexToLinear(s.tint, tint);
    const vert = (x, y, z, nx, ny, nz) => {
      const i = mesh.vertex(x, y, z, nx, ny, nz);
      mesh.setColor(i, tint[0], tint[1], tint[2]);
      // World UVs on the plane the normal leans toward most (a strip a few centimetres wide shows no seam).
      const ax = Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? 0 : Math.abs(ny) >= Math.abs(nz) ? 1 : 2;
      w[0] = x;
      w[1] = y;
      w[2] = z;
      mesh.setUv(i, w[AXIS_U[ax]] * tile, w[AXIS_V[ax]] * tile);
      mesh.setSample(i, addSample(x, y, z, nx, ny, nz));
      return i;
    };
    // The winding that faces (nx, ny, nz): the builder's positions are read back, so it is set per polygon.
    const facing = (a, bq, c, nx, ny, nz) => {
      const P = mesh.position;
      const e1x = P[bq * 3] - P[a * 3];
      const e1y = P[bq * 3 + 1] - P[a * 3 + 1];
      const e1z = P[bq * 3 + 2] - P[a * 3 + 2];
      const e2x = P[c * 3] - P[a * 3];
      const e2y = P[c * 3 + 1] - P[a * 3 + 1];
      const e2z = P[c * 3 + 2] - P[a * 3 + 2];
      return (e1y * e2z - e1z * e2y) * nx + (e1z * e2x - e1x * e2z) * ny + (e1x * e2y - e1y * e2x) * nz >= 0;
    };
    const quadOut = (a, bq, c, d, nx, ny, nz) => {
      if (facing(a, bq, c, nx, ny, nz)) mesh.quad(a, bq, c, d);
      else mesh.quad(a, d, c, bq);
    };
    const triOut = (a, bq, c, nx, ny, nz) => {
      if (facing(a, bq, c, nx, ny, nz)) mesh.tri(a, bq, c);
      else mesh.tri(a, c, bq);
    };
    const n = [0, 0, 0];
    // Faces.
    for (let axis = 0; axis < 3; axis++) {
      const ua = AXIS_U[axis];
      const va = AXIS_V[axis];
      for (let k = 0; k < 2; k++) {
        const f = axis * 2 + k;
        if (state[f] < 1) continue;
        const sign = k ? 1 : -1;
        const c = sign > 0 ? hi[axis] : lo[axis];
        unit(axis, sign, n);
        const us = cutsBetween(lo[ua] + (rounded(f, ua * 2) ? b : 0), hi[ua] - (rounded(f, ua * 2 + 1) ? b : 0));
        const vs = cutsBetween(lo[va] + (rounded(f, va * 2) ? b : 0), hi[va] - (rounded(f, va * 2 + 1) ? b : 0));
        const idx = [];
        for (let j = 0; j < vs.length; j++) {
          for (let i = 0; i < us.length; i++) {
            p[axis] = c;
            p[ua] = us[i];
            p[va] = vs[j];
            idx.push(vert(p[0], p[1], p[2], n[0], n[1], n[2]));
          }
        }
        const nu = us.length;
        for (let j = 0; j + 1 < vs.length; j++) {
          for (let i = 0; i + 1 < nu; i++) quadOut(idx[j * nu + i], idx[j * nu + i + 1], idx[(j + 1) * nu + i + 1], idx[(j + 1) * nu + i], n[0], n[1], n[2]);
        }
        stats.bevelFaces++;
      }
    }
    // Rounded edges, with a cap where one runs into a covered face.
    const nA = [0, 0, 0];
    const nB = [0, 0, 0];
    const dir = [0, 0, 0];
    const K = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      for (let bb = a + 1; bb < 3; bb++) {
        const e = 3 - a - bb;
        for (let ka = 0; ka < 2; ka++) {
          for (let kb = 0; kb < 2; kb++) {
            const fA = a * 2 + ka;
            const fB = bb * 2 + kb;
            if (!rounded(fA, fB)) continue;
            const sa = ka ? 1 : -1;
            const sb = kb ? 1 : -1;
            unit(a, sa, nA);
            unit(bb, sb, nB);
            K[a] = (sa > 0 ? hi[a] : lo[a]) - b * sa;
            K[bb] = (sb > 0 ? hi[bb] : lo[bb]) - b * sb;
            const e0 = lo[e] + (open(e * 2) ? b : 0);
            const e1 = hi[e] - (open(e * 2 + 1) ? b : 0);
            const ts = cutsBetween(e0, e1);
            const rows = [];
            for (let t = 0; t < ts.length; t++) {
              const row = [];
              for (let q = 0; q <= BEVEL_SEGS; q++) {
                const th = (Math.PI / 2) * (q / BEVEL_SEGS);
                for (let x = 0; x < 3; x++) dir[x] = Math.cos(th) * nA[x] + Math.sin(th) * nB[x];
                p[a] = K[a] + b * dir[a];
                p[bb] = K[bb] + b * dir[bb];
                p[e] = ts[t];
                row.push(vert(p[0], p[1], p[2], dir[0], dir[1], dir[2]));
              }
              rows.push(row);
            }
            for (let t = 0; t + 1 < ts.length; t++) {
              for (let q = 0; q < BEVEL_SEGS; q++) {
                const th = (Math.PI / 2) * ((q + 0.5) / BEVEL_SEGS);
                for (let x = 0; x < 3; x++) dir[x] = Math.cos(th) * nA[x] + Math.sin(th) * nB[x];
                quadOut(rows[t][q], rows[t + 1][q], rows[t + 1][q + 1], rows[t][q + 1], dir[0], dir[1], dir[2]);
              }
            }
            // Caps: the notch the rounding leaves in a covered face's plane (a block's foot on the floor).
            for (let end = 0; end < 2; end++) {
              if (state[e * 2 + end] !== 0) continue;
              const row = end ? rows[rows.length - 1] : rows[0];
              p[a] = sa > 0 ? hi[a] : lo[a];
              p[bb] = sb > 0 ? hi[bb] : lo[bb];
              p[e] = end ? e1 : e0;
              unit(e, end ? -1 : 1, dir);
              // Read the profile before adding vertices (the builder may grow and move its arrays).
              const P = mesh.position;
              const pts = row.map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
              const q0 = vert(p[0], p[1], p[2], dir[0], dir[1], dir[2]);
              const ring = pts.map((v) => vert(v[0], v[1], v[2], dir[0], dir[1], dir[2]));
              for (let q = 0; q < BEVEL_SEGS; q++) triOut(q0, ring[q], ring[q + 1], dir[0], dir[1], dir[2]);
            }
            stats.bevelEdges++;
          }
        }
      }
    }
    // Corners where three rounded edges meet: a patch of the sphere the strips are cut from.
    const r3 = 1 / Math.sqrt(3);
    for (let kx = 0; kx < 2; kx++) {
      for (let ky = 0; ky < 2; ky++) {
        for (let kz = 0; kz < 2; kz++) {
          if (!open(kx) || !open(2 + ky) || !open(4 + kz)) continue;
          const sg = [kx ? 1 : -1, ky ? 1 : -1, kz ? 1 : -1];
          for (let x = 0; x < 3; x++) K[x] = (sg[x] > 0 ? hi[x] : lo[x]) - b * sg[x];
          const ring = [];
          for (let side = 0; side < 3; side++) {
            const s1 = side;
            const s2 = (side + 1) % 3;
            for (let q = 0; q < BEVEL_SEGS; q++) {
              const th = (Math.PI / 2) * (q / BEVEL_SEGS);
              dir[0] = dir[1] = dir[2] = 0;
              dir[s1] += Math.cos(th) * sg[s1];
              dir[s2] += Math.sin(th) * sg[s2];
              ring.push(vert(K[0] + b * dir[0], K[1] + b * dir[1], K[2] + b * dir[2], dir[0], dir[1], dir[2]));
            }
          }
          const cx = sg[0] * r3;
          const cy = sg[1] * r3;
          const cz = sg[2] * r3;
          const centre = vert(K[0] + b * cx, K[1] + b * cy, K[2] + b * cz, cx, cy, cz);
          for (let q = 0; q < ring.length; q++) triOut(centre, ring[q], ring[(q + 1) % ring.length], cx, cy, cz);
        }
      }
    }
    stats.bevelled++;
    if (slicer.due() && (await slicer.pause())) return false;
  }
  return true;
}
