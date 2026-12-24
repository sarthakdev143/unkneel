// Frag grenade (87 mm tall, 59 mm across; fuze up, safety lever toward +X,
// pull ring toward -X): a pressed-steel ovoid whose wall is notched into
// fragmentation segments, olive drab with an ochre high-explosive band under
// the fuze. Centred on its origin.
//
// The fuze is shared with flash.js and smoke.js (`fuze.js`, a leaf module):
// this file is only the frag's own body, reached through the lazy glob.

import { Geo, UV_PER_M } from './parts.js';
import { fuze, LEVER_PAINT } from './fuze.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const OLIVE = 0x47502f;
const OCHRE = 0xa88c36;

/**
 * The notched wall of the frag: an ovoid of revolution about Y (radius `R`,
 * half height `b`, cut off at the latitudes `lat0` and `lat1`) with V
 * grooves along `sectors` meridians and around the `rings` latitudes. The
 * lands keep the true normals of the ovoid; the groove walls are flat, so
 * every segment has a crisp border that catches the light and wears.
 * @param {{R: number, b: number, lat0: number, lat1: number, sectors: number, rings: number[], depth: number, half: number, landCols: number, landRows: number}} o
 * @returns {Geo}
 */
function notchedOvoid(o) {
  const { R, b, lat0, lat1, sectors, rings, depth, half, landCols, landRows } = o;
  const g = new Geo();
  const S = UV_PER_M;
  // Columns: [angle, groove]. Grooves lie between the sectors, so the lever (+X) rests on a land.
  const cols = [];
  const ga = half / R;
  const sector = TAU / sectors;
  for (let s = 0; s < sectors; s++) {
    const a0 = (s + 0.5) * sector;
    cols.push([a0, 1]);
    for (let k = 0; k <= landCols; k++) cols.push([a0 + ga + ((sector - 2 * ga) * k) / landCols, 0]);
  }
  cols.push([cols[0][0] + TAU, 1]);
  // Rows: [latitude, groove, fade of the meridian grooves]. They run out before the neck and the base.
  const rows = [];
  const gl = half / b;
  const bounds = [lat0, ...rings, lat1];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = i === 0 ? lat0 : bounds[i] + gl;
    const to = i === bounds.length - 2 ? lat1 : bounds[i + 1] - gl;
    for (let k = 0; k <= landRows; k++) rows.push([from + ((to - from) * k) / landRows, 0, 1]);
    if (i < bounds.length - 2) rows.push([bounds[i + 1], 1, 1]);
  }
  rows[0][2] = 0;
  rows[rows.length - 1][2] = 0;
  const point = (row, col) => {
    const d = depth * Math.max(row[1], col[1] * row[2]);
    const rho = (R - d) * Math.cos(row[0]);
    return [rho * Math.cos(col[0]), (b - d) * Math.sin(row[0]), -rho * Math.sin(col[0]), d];
  };
  const normal = (row, col) => {
    // Normal of the ovoid itself: gradient of (rho / R)^2 + (y / b)^2.
    const nr = Math.cos(row[0]) / R;
    const ny = Math.sin(row[0]) / b;
    const len = Math.hypot(nr, ny);
    return [(nr / len) * Math.cos(col[0]), ny / len, (-nr / len) * Math.sin(col[0])];
  };
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols.length - 1; c++) {
      const corners = [[rows[r], cols[c]], [rows[r], cols[c + 1]], [rows[r + 1], cols[c + 1]], [rows[r + 1], cols[c]]];
      const P = corners.map(([row, col]) => point(row, col));
      const land = P.every((p) => p[3] === 0);
      let face = null;
      if (!land) {
        // Flat wall of a groove: the normal of the quad (its diagonals' cross product), pointing outward.
        const ux = P[2][0] - P[0][0];
        const uy = P[2][1] - P[0][1];
        const uz = P[2][2] - P[0][2];
        const vx = P[3][0] - P[1][0];
        const vy = P[3][1] - P[1][1];
        const vz = P[3][2] - P[1][2];
        face = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const len = Math.hypot(face[0], face[1], face[2]) || 1;
        const out = normal(rows[r], cols[c]);
        const sign = face[0] * out[0] + face[1] * out[1] + face[2] * out[2] < 0 ? -1 : 1;
        face = face.map((f) => (f * sign) / len);
      }
      const ids = corners.map(([row, col], k) => {
        const n = face || normal(row, col);
        return g.v(P[k][0], P[k][1], P[k][2], n[0], n[1], n[2], col[0] * R * S, row[0] * b * S);
      });
      const hint = normal(rows[r], cols[c]);
      g.quad(ids[0], ids[1], ids[2], ids[3], hint[0], hint[1], hint[2]);
    }
  }
  return g;
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'frag',
  kind: 'equipment',
  build(kit) {
    Object.assign(kit.lodFinishes, { body: 'paint', bodyOpts: { tint: OLIVE } });
    const body = kit.pen('paint', { tint: OLIVE });
    const R = 0.0298;
    const b = 0.0325;
    const yc = -0.0128; // centre of the ovoid: the whole grenade is centred on the origin
    const lat0 = -68 * RAD;
    const lat1 = 65 * RAD;
    const yBase = yc + b * Math.sin(lat0);
    const yNeck = yc + b * Math.sin(lat1);
    const rBase = R * Math.cos(lat0);
    const rNeck = R * Math.cos(lat1);
    if (kit.detail) {
      body.add(notchedOvoid({ R, b, lat0, lat1, sectors: 8, rings: [-41 * RAD, -14 * RAD, 13 * RAD, 40 * RAD], depth: 0.0012, half: 0.0015, landCols: 3, landRows: 3 }), { at: [0, yc, 0] });
    } else {
      const pts = [];
      for (let k = 0; k <= 7; k++) {
        const lat = lat0 + ((lat1 - lat0) * k) / 7;
        pts.push([yc + b * Math.sin(lat), R * Math.cos(lat)]);
      }
      body.lathe(pts, { axis: 'y', seg: 26, cap0: false, cap1: false, smooth: 1.2 });
    }
    // Base: a standing rim around the recessed filler plug.
    body.lathe([[yBase + 0.0002, rBase + 0.0002], [yBase - 0.0009, rBase - 0.0012], [yBase - 0.0009, 0.0066], [yBase + 0.0005, 0.006], [yBase + 0.0005, 0]], { axis: 'y', seg: 20, cap0: false });
    // Neck collar with the ochre band, and the fuze screwed into it.
    const yFuze = yNeck + 0.0034;
    body.lathe([[yNeck - 0.0012, rNeck + 0.0002], [yNeck + 0.0026, rNeck + 0.0002], [yFuze, rNeck - 0.0008]], { axis: 'y', seg: 20, cap0: false });
    kit.pen('paint', { tint: OCHRE, wear: 0.4 }).lathe([[yNeck + 0.0001, rNeck + 0.0002], [yNeck + 0.0004, rNeck + 0.0007], [yNeck + 0.002, rNeck + 0.0007], [yNeck + 0.0023, rNeck + 0.0002]], { axis: 'y', seg: 20, cap0: false, cap1: false, fine: true });
    // The lever follows the wall of the body down past its widest point.
    const off = 0.0015;
    const path = [];
    for (const deg of kit.detail ? [61, 50, 38, 26, 14, 2, -8, -16] : [61, 38, 14, -16]) {
      const lat = deg * RAD;
      path.push([(R + off) * Math.cos(lat), yc + (b + off) * Math.sin(lat), 0.012]);
    }
    path[0][2] = 0.004;
    const tip = path[path.length - 1];
    tip[0] += 0.0018;
    tip.length = 2;
    const bead = path.slice(1, -1).map((p) => [p[0], p[1], 0.012]);
    bead[0].length = 2;
    bead[bead.length - 1].length = 2;
    fuze(kit, { y: yFuze, lever: path, bead, leverPen: kit.pen('paint', LEVER_PAINT), lean: 0.42 });
  },
};
