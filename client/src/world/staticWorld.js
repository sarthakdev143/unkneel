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
  const hash = createSolidHash(solids, bounds);
  for (let i = 0; i < solids.length; i++) {
    hash.add(i);
    if ((solids[i].flags & SOLID.NO_RENDER) === 0) rendered.push(i);
  }

  // ---- bake samples -------------------------------------------------------
  const samples = createSampleTable();
  const addSample = samples.add;

  // ---- batches: one mesh per surface (and per map quarter on large maps) ----
  const surfaceCount = new Set(rendered.map((i) => solids[i].surface)).size + mapDef.ramps.length;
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
  const stats = { solids: rendered.length, faces: 0, culledFaces: 0, cells: 0, quads: 0, fans: 0 };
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

  slicer.stage = stage;
  return {
    batches,
    batchFor,
    addSample,
    samples,
    stats,
  };
}
