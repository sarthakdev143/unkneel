// The collision fit check of CONTRACT 9.7 step 3, run on a finished prop model:
//
//   decal faces   every face of a box with `decals: true` must be VISIBLE where
//                 the collision puts it: a grid of rays is shot at the face from
//                 outside and the first surface each one meets has to lie within
//                 2 cm of the face. This is what a bullet-hole decal needs, and
//                 it catches what a bounding-box comparison cannot: recessed
//                 lids, gaps between slats, air under a body.
//   solid inside  every vertex of a colliding prop must lie within 3 cm of the
//                 union of its boxes, except geometry its builder declared
//                 non-solid (kit.nonSolid: cloth, dressing, the parts the
//                 catalogue says do not collide).
//   open air      no box face may stand where nothing is drawn (the owner's
//                 2026-12-07: "there are bugs where invisible edges of objects
//                 block the bullet"). A face is measured against the model:
//                 where the first surface behind it is far away, the face is
//                 open air, and a bullet would stop there for nothing.
//
// Pure arithmetic on the model's typed arrays: no three.js, no DOM.

// Pure arithmetic on the model's typed arrays: no three.js, no DOM.

/** Tolerances, metres. */
const FIT_DECAL = 0.02;
const FIT_INSIDE = 0.03;
/** How far a box face may stand from the model before it counts as open air. */
const FIT_AIR = 0.12;
/** Samples per face side for the open-air measure (AIR_GRID x AIR_GRID). */
const AIR_GRID = 3;
/** Float slack on both: a face modelled exactly 2 cm inside is inside the rule. */
const SLACK = 0.0006;
/** Rays per face side (GRID x GRID), cell centred. */
const GRID = 6;
/** Rays start this far outside the face and search this far behind it. */
const REACH = 0.5;
const AXES = ['x', 'y', 'z'];

/** Is the point inside any box of the list other than `skip` (with a margin)? */
function insideOther(boxes, skip, p, margin) {
  for (const b of boxes) {
    if (b === skip) continue;
    if (p[0] > b.min[0] - margin && p[0] < b.max[0] + margin && p[1] > b.min[1] - margin && p[1] < b.max[1] + margin && p[2] > b.min[2] - margin && p[2] < b.max[2] + margin) return true;
  }
  return false;
}

/**
 * Triangles of the model's solid, opaque parts as flat arrays, with a flag for
 * double-sided ones.
 * @param {import('./props/toolkit.js').PropModel} model
 */
function collectTriangles(model) {
  let n = 0;
  const parts = model.parts.filter((p) => !p.desc.sway && p.desc.kind !== 'emissive' && p.desc.kind !== 'glass');
  for (const p of parts) n += p.mesh.indexCount / 3;
  const tri = new Float32Array(n * 9);
  const both = new Uint8Array(n);
  let t = 0;
  for (const p of parts) {
    const P = p.mesh.position;
    const I = p.mesh.index;
    for (let i = 0; i < p.mesh.indexCount; i += 3, t++) {
      for (let k = 0; k < 3; k++) {
        const v = I[i + k] * 3;
        tri[t * 9 + k * 3] = P[v];
        tri[t * 9 + k * 3 + 1] = P[v + 1];
        tri[t * 9 + k * 3 + 2] = P[v + 2];
      }
      both[t] = p.desc.doubleSided ? 1 : 0;
    }
  }
  return { tri, both, count: n };
}

/**
 * First surface an axis-aligned ray meets. The ray runs along `axis` in the
 * direction `-side` (toward the box), from `from`; returns the coordinate of
 * the hit on that axis, or NaN.
 */
function castAxis(tris, axis, side, pu, pw, from, to) {
  const u = (axis + 1) % 3;
  const w = (axis + 2) % 3;
  const { tri, both, count } = tris;
  let best = NaN;
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const au = tri[o + u] - pu;
    const aw = tri[o + w] - pw;
    const bu = tri[o + 3 + u] - pu;
    const bw = tri[o + 3 + w] - pw;
    const cu = tri[o + 6 + u] - pu;
    const cw = tri[o + 6 + w] - pw;
    // Signed areas of the three sub-triangles in the projection plane.
    const e0 = bu * cw - bw * cu;
    const e1 = cu * aw - cw * au;
    const e2 = au * bw - aw * bu;
    const area = e0 + e1 + e2;
    if (area === 0) continue;
    if (area > 0 ? e0 < 0 || e1 < 0 || e2 < 0 : e0 > 0 || e1 > 0 || e2 > 0) continue;
    // With (u, w, axis) a right-handed frame, area > 0 means the triangle's normal has a positive
    // `axis` component: it faces a ray travelling toward -axis, i.e. one that starts on the + side.
    if (!both[t] && area > 0 !== side > 0) continue;
    const h = (e0 * tri[o + axis] + e1 * tri[o + 3 + axis] + e2 * tri[o + 6 + axis]) / area;
    if (side > 0 ? h > from || h < to : h < from || h > to) continue;
    if (Number.isNaN(best) || (side > 0 ? h > best : h < best)) best = h;
  }
  return best;
}

/**
 * @param {import('../../../shared/types.js').PropDef} def
 * @param {import('./props/toolkit.js').PropModel} model
 * @returns {{ok: boolean, problems: string[], bounds: {min: number[], max: number[]}, triangles: number,
 *   faces: Array<{box: number, face: string, samples: number, off: number, miss: number, worst: number}>,
 *   outside: {vertices: number, count: number, worst: number},
 *   air: Array<{box: number, samples: number, open: number, worst: number}>}}
 */
export function measureFit(def, model) {
  const problems = [];
  const faces = [];
  const outside = { vertices: 0, count: 0, worst: 0 };
  const boxes = def.boxes || [];

  // ---- decal faces ---------------------------------------------------------------
  const decalBoxes = boxes.filter((b) => b.decals ?? def.decals);
  if (decalBoxes.length > 0) {
    const tris = collectTriangles(model);
    const p = [0, 0, 0];
    boxes.forEach((b, bi) => {
      if (!(b.decals ?? def.decals)) return;
      for (let axis = 0; axis < 3; axis++) {
        const u = (axis + 1) % 3;
        const w = (axis + 2) % 3;
        for (const side of [-1, 1]) {
          const face = side > 0 ? b.max[axis] : b.min[axis];
          // The underside of a box standing on the ground is never seen or hit.
          if (axis === 1 && side < 0 && face <= 0.02) continue;
          const row = { box: bi, face: `${side > 0 ? '+' : '-'}${AXES[axis]}`, samples: 0, off: 0, miss: 0, worst: 0 };
          for (let i = 0; i < GRID; i++) {
            for (let j = 0; j < GRID; j++) {
              p[u] = b.min[u] + ((b.max[u] - b.min[u]) * (i + 0.5)) / GRID;
              p[w] = b.min[w] + ((b.max[w] - b.min[w]) * (j + 0.5)) / GRID;
              p[axis] = face + side * 0.002;
              // A face (or part of one) that lies against another box of the prop is interior.
              if (insideOther(boxes, b, p, 0.0005)) continue;
              row.samples++;
              const depth = Math.min(REACH, b.max[axis] - b.min[axis] + 0.02);
              const hit = castAxis(tris, axis, side, p[u], p[w], face + side * REACH, face - side * depth);
              if (Number.isNaN(hit)) {
                row.miss++;
                continue;
              }
              const d = Math.abs(hit - face);
              if (d > row.worst) row.worst = d;
              if (d > FIT_DECAL + SLACK) row.off++;
            }
          }
          if (row.samples === 0) continue;
          faces.push(row);
          if (row.off + row.miss > 0) {
            const what = [];
            if (row.off) what.push(`${row.off} off the face by up to ${(row.worst * 100).toFixed(1)} cm`);
            if (row.miss) what.push(`${row.miss} with nothing there`);
            problems.push(`decal box ${bi} face ${row.face}: of ${row.samples} samples ${what.join(', ')}`);
          }
        }
      }
    });
  }

  // ---- solid parts inside the boxes -----------------------------------------------------
  if (def.collide && boxes.length > 0) {
    let at = null;
    for (const part of model.parts) {
      if (part.desc.sway || part.desc.kind === 'emissive') continue;
      const P = part.mesh.position;
      const loose = part.loose;
      for (let v = 0; v < part.mesh.count; v++) {
        if (loose && loose[v]) continue;
        outside.vertices++;
        const x = P[v * 3];
        const y = P[v * 3 + 1];
        const z = P[v * 3 + 2];
        let best = Infinity;
        for (const b of boxes) {
          const dx = Math.max(b.min[0] - x, 0, x - b.max[0]);
          const dy = Math.max(b.min[1] - y, 0, y - b.max[1]);
          const dz = Math.max(b.min[2] - z, 0, z - b.max[2]);
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < best) best = d;
          if (best === 0) break;
        }
        if (best > FIT_INSIDE + SLACK) outside.count++;
        if (best > outside.worst) {
          outside.worst = best;
          at = [x, y, z];
        }
      }
    }
    if (outside.count > 0 && at) {
      problems.push(`${outside.count} of ${outside.vertices} solid vertices lie outside the collision, up to ${(outside.worst * 100).toFixed(1)} cm (at ${at.map((v) => v.toFixed(2)).join(', ')})`);
    }
  }

  // ---- open air: a box face where nothing is drawn ---------------------------------
  // A bullet must never stop where the player sees nothing (the owner, 2026-12-07). Every face of
  // every box is measured against the model: where the first surface behind a face is far away,
  // the face stands in open air.
  const air = [];
  if (def.collide && boxes.length > 0) {
    const tris = collectTriangles(model);
    const p = [0, 0, 0];
    boxes.forEach((b, bi) => {
      // A clip is an invisible movement volume by design (13.5), and glass is drawn but not part of
      // the solid triangles: neither is open air.
      if (b.clip || b.surface === 'glass') return;
      let samples = 0;
      let open = 0;
      let worst = 0;
      for (let axis = 0; axis < 3; axis++) {
        const u = (axis + 1) % 3;
        const w = (axis + 2) % 3;
        for (const side of [-1, 1]) {
          const face = side > 0 ? b.max[axis] : b.min[axis];
          // The underside of a box standing on the ground is never seen or hit.
          if (axis === 1 && side < 0 && face <= 0.02) continue;
          for (let i = 0; i < AIR_GRID; i++) {
            for (let j = 0; j < AIR_GRID; j++) {
              p[u] = b.min[u] + ((b.max[u] - b.min[u]) * (i + 0.5)) / AIR_GRID;
              p[w] = b.min[w] + ((b.max[w] - b.min[w]) * (j + 0.5)) / AIR_GRID;
              p[axis] = face;
              // A face (or part of one) that lies against another box of the prop is interior.
              if (insideOther(boxes, b, p, 0.0005)) continue;
              samples++;
              const hit = castAxis(tris, axis, side, p[u], p[w], face + side * REACH, face - side * REACH);
              const d = Number.isNaN(hit) ? Infinity : Math.abs(hit - face);
              if (d > FIT_AIR) {
                open++;
                if (d > worst) worst = d;
              }
            }
          }
        }
      }
      if (samples > 0 && open > samples * 0.5) air.push({ box: bi, samples, open, worst: Number.isFinite(worst) ? Math.round(worst * 100) : -1 });
    });
  }

  return { ok: problems.length === 0, problems, bounds: model.bounds, triangles: model.triangles, faces, outside, air };
}
