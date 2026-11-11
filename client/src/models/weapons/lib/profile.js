// 2D outline helpers for the extrusions and lathes of the parts library.
// An outline is an array of `[a, b]` points; `roundPoly` also accepts a third
// number per point, the fillet radius of that corner.

/**
 * Round the corners of a polygon. Each point is `[a, b]` or `[a, b, radius]`;
 * a corner with a radius becomes an arc of `seg` segments (`seg = 1` gives a
 * chamfer, which is what the low LOD uses). Radii are clamped so neighbouring
 * arcs never overlap.
 * @param {Array<number[]>} pts
 * @param {number} [seg]
 * @returns {Array<number[]>}
 */
export function roundPoly(pts, seg = 3) {
  const N = pts.length;
  const out = [];
  for (let k = 0; k < N; k++) {
    const P = pts[k];
    const r = P[2] || 0;
    if (r <= 0) {
      out.push([P[0], P[1]]);
      continue;
    }
    const A = pts[(k + N - 1) % N];
    const B = pts[(k + 1) % N];
    let ax = A[0] - P[0];
    let ay = A[1] - P[1];
    let bx = B[0] - P[0];
    let by = B[1] - P[1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < 1e-9 || lb < 1e-9) {
      out.push([P[0], P[1]]);
      continue;
    }
    ax /= la;
    ay /= la;
    bx /= lb;
    by /= lb;
    const cos = Math.max(-1, Math.min(1, ax * bx + ay * by));
    const half = Math.acos(cos) / 2;
    const tanHalf = Math.tan(half);
    if (!(tanHalf > 1e-4) || half > Math.PI / 2 - 1e-3) {
      out.push([P[0], P[1]]);
      continue;
    }
    // Share an edge fairly with the neighbouring corner's fillet.
    const shareA = (A[2] || 0) > 0 ? 0.5 : 1;
    const shareB = (B[2] || 0) > 0 ? 0.5 : 1;
    const t = Math.min(r / tanHalf, la * shareA * 0.98, lb * shareB * 0.98);
    const rr = t * tanHalf;
    const cl = rr / Math.sin(half);
    let mx = ax + bx;
    let my = ay + by;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    const cx = P[0] + mx * cl;
    const cy = P[1] + my * cl;
    const a1 = Math.atan2(P[1] + ay * t - cy, P[0] + ax * t - cx);
    let sweep = Math.atan2(P[1] + by * t - cy, P[0] + bx * t - cx) - a1;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;
    const n = Math.max(1, seg);
    for (let j = 0; j <= n; j++) {
      const a = a1 + (sweep * j) / n;
      out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  }
  return out;
}

/** Corner list of a rectangle, each corner carrying the fillet radius `r` (feed it to `roundPoly`). */
export function rectPts(a0, b0, a1, b1, r = 0) {
  return [[a0, b0, r], [a1, b0, r], [a1, b1, r], [a0, b1, r]];
}

/** A stadium (slot with round ends) of overall length `len` along the first axis and width `wid`. */
export function slotPts(ca, cb, len, wid, seg = 3) {
  const r = Math.min(len, wid) / 2;
  return roundPoly(rectPts(ca - len / 2, cb - wid / 2, ca + len / 2, cb + wid / 2, r * 0.999), seg);
}

/** A regular polygon / circle of `n` points; `phase` turns the first point away from the first axis. */
export function circlePts(ca, cb, r, n = 12, phase = 0) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = phase + (k / n) * Math.PI * 2;
    out.push([ca + Math.cos(a) * r, cb + Math.sin(a) * r]);
  }
  return out;
}

/** Translate an outline. */
export function shiftPts(pts, da, db) {
  return pts.map((p) => (p.length > 2 ? [p[0] + da, p[1] + db, p[2]] : [p[0] + da, p[1] + db]));
}

/** Scale an outline about the origin (a negative factor mirrors it; winding is fixed by the solids). */
export function scalePts(pts, sa, sb = sa) {
  return pts.map((p) => (p.length > 2 ? [p[0] * sa, p[1] * sb, p[2]] : [p[0] * sa, p[1] * sb]));
}

/** Rotate an outline about `(ca, cb)` by `angle` radians. */
export function rotatePts(pts, angle, ca = 0, cb = 0) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return pts.map((p) => {
    const a = p[0] - ca;
    const b = p[1] - cb;
    const q = [ca + a * c - b * s, cb + a * s + b * c];
    if (p.length > 2) q.push(p[2]);
    return q;
  });
}

/**
 * Outline of a bar that follows a centre line: the line's points are offset
 * by half the thickness to both sides. `thickness` may be a number or one
 * value per point (tapering blades, curved magazines).
 * @param {Array<number[]>} line
 * @param {number|number[]} thickness
 * @returns {Array<number[]>}
 */
export function ribbonPts(line, thickness) {
  const left = [];
  const right = [];
  const N = line.length;
  for (let k = 0; k < N; k++) {
    const a = line[Math.max(0, k - 1)];
    const b = line[Math.min(N - 1, k + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const h = (typeof thickness === 'number' ? thickness : thickness[k]) / 2;
    left.push([line[k][0] - dy * h, line[k][1] + dx * h]);
    right.push([line[k][0] + dy * h, line[k][1] - dx * h]);
  }
  return left.concat(right.reverse());
}

/**
 * Cut a polygon with a straight line: keeps the part on the side of the line
 * through `(pa, pb)` that the normal `(na, nb)` points to.
 * @param {Array<number[]>} pts
 * @returns {Array<number[]>} may be empty
 */
export function clipPoly(pts, pa, pb, na, nb) {
  const out = [];
  const N = pts.length;
  for (let k = 0; k < N; k++) {
    const P = pts[k];
    const Q = pts[(k + 1) % N];
    const dp = (P[0] - pa) * na + (P[1] - pb) * nb;
    const dq = (Q[0] - pa) * na + (Q[1] - pb) * nb;
    if (dp >= 0) out.push([P[0], P[1]]);
    if (dp >= 0 !== dq >= 0) {
      const t = dp / (dp - dq);
      out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
    }
  }
  return out;
}

/** Circumradius of a regular `n`-gon that measures `d` across its flats. */
export function acrossFlats(d, n) {
  return d / 2 / Math.cos(Math.PI / n);
}
