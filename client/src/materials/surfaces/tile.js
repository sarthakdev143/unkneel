// Glazed ceramic tile, 200 mm, laid in a straight grid with 5 mm cement joints.
// The glaze is what sells it: every tile was fired a little differently and
// bedded a little out of plane, so each one has its own gloss and catches the
// light at its own angle. Decades of use have dulled the walked-on patches,
// left a film along the joints, crazed some glazes, cracked a few tiles and
// knocked corners off others (the pale biscuit shows where the glaze is gone).
//
// Tint mask: the glaze takes the tint; grout and exposed biscuit keep their own colour.

export const meta = {
  tile: 2.4, // 12 × 12 tiles of 200 mm: 427 px/m at 1024
  res: 1,
  depth: 0.004,
  normalStrength: 2.4,
  ao: 0.9,
  aoRadius: 0.008,
};

const COLS = 12;
const ROWS = 12;
/** Absolute colours (sRGB): they are not tinted. */
const GROUT = [106, 102, 94];
const BISCUIT = [178, 160, 138];
/** Crazing cells across the tile. */
const CELLS = 132;

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024; // marks are sized in texels of the 1024 layout
  const rng = tk.rng(1);
  const tw = S / COLS;
  const th = S / ROWS;

  // Broad wear and dirt, the orange peel of the glaze, per-texel grit, and the crazing network.
  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 4, octaves: 4, gain: 0.55, seed: 1 });
  const fine = tk.field();
  yield* tk.fbm(fine, { freq: 36, octaves: 1, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });
  // The crazing network, cells of about 18 mm. Only the few crazed tiles ask for it (cellAt),
  // so it is a lookup in the fused loop instead of a whole-field cellular noise.
  const cellX = new Float32Array(CELLS * CELLS);
  const cellY = new Float32Array(CELLS * CELLS);
  const cellId = new Float32Array(CELLS * CELLS);
  const cellRng = tk.rng(6);
  for (let i = 0; i < cellX.length; i++) {
    cellX[i] = 0.06 + cellRng() * 0.88;
    cellY[i] = 0.06 + cellRng() * 0.88;
    cellId[i] = cellRng();
  }
  /** out[0] = the random level of the cell around texel (x, y), out[1] = distance to its outline in cell units. */
  const cellOut = new Float32Array(2);
  const cellAt = (x, y) => {
    const gx = ((x + 0.5) * CELLS) / S;
    const gy = ((y + 0.5) * CELLS) / S;
    const ci = Math.floor(gx);
    const cj = Math.floor(gy);
    let d1 = 9;
    let d2 = 9;
    let id = 0;
    for (let j = cj - 1; j <= cj + 1; j++) {
      const row = (j < 0 ? j + CELLS : j >= CELLS ? j - CELLS : j) * CELLS;
      for (let i = ci - 1; i <= ci + 1; i++) {
        const o = row + (i < 0 ? i + CELLS : i >= CELLS ? i - CELLS : i);
        const dx = i + cellX[o] - gx;
        const dy = j + cellY[o] - gy;
        const d = dx * dx + dy * dy;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          id = cellId[o];
        } else if (d < d2) d2 = d;
      }
    }
    cellOut[0] = id;
    cellOut[1] = Math.sqrt(d2) - Math.sqrt(d1);
  };

  // Grid lookups: tile column / row, position inside the tile (-0.5 .. 0.5) and texels to its border.
  const colOf = new Uint8Array(S);
  const rowOf = new Uint8Array(S);
  const uOf = new Float32Array(S);
  const vOf = new Float32Array(S);
  const ex = new Float32Array(S);
  const ey = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const gx = ((i + 0.5) * COLS) / S;
    const gy = ((i + 0.5) * ROWS) / S;
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    colOf[i] = Math.floor(gx) % COLS;
    rowOf[i] = Math.floor(gy) % ROWS;
    uOf[i] = fx - 0.5;
    vOf[i] = fy - 0.5;
    ex[i] = (fx < 0.5 ? fx : 1 - fx) * tw;
    ey[i] = (fy < 0.5 ? fy : 1 - fy) * th;
  }

  // Per-tile character.
  const count = COLS * ROWS;
  const tone = new Float32Array(count);
  const warm = new Float32Array(count);
  const gloss = new Float32Array(count);
  const lift = new Float32Array(count);
  const tiltX = new Float32Array(count);
  const tiltY = new Float32Array(count);
  const crazed = new Float32Array(count);
  const soiled = new Float32Array(count);
  // One broken corner or edge bite per tile at most: where (texels from the tile centre) and how big.
  const chipX = new Float32Array(count);
  const chipY = new Float32Array(count);
  const chipR = new Float32Array(count);
  const chipA = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const kind = rng();
    tone[i] = 0.905 + (rng() - 0.5) * 0.04;
    warm[i] = (rng() - 0.5) * 0.016;
    gloss[i] = 0.11 + rng() * 0.09;
    lift[i] = (rng() - 0.5) * 0.07;
    tiltX[i] = (rng() - 0.5) * 0.4;
    tiltY[i] = (rng() - 0.5) * 0.4;
    soiled[i] = 0.55 + rng() * 0.45;
    if (kind < 0.14) {
      crazed[i] = 0.45 + rng() * 0.55; // an old glaze under tension: a fine crackle that holds dirt
    } else if (kind < 0.24) {
      gloss[i] = 0.3 + rng() * 0.16; // worn matt by traffic or by scouring
      tone[i] -= 0.012;
    } else if (kind > 0.94) {
      // A replacement from another batch: cleaner, glossier, a shade off.
      tone[i] += 0.03;
      warm[i] -= 0.02;
      gloss[i] = 0.09;
      soiled[i] = 0.25;
    }
    if (rng() < 0.3) {
      const corner = rng() < 0.7;
      const sx = rng() < 0.5 ? -0.5 : 0.5;
      const sy = rng() < 0.5 ? -0.5 : 0.5;
      const along = rng() - 0.5;
      const edgeX = rng() < 0.5;
      chipX[i] = (corner || edgeX ? sx : along) * tw;
      chipY[i] = (corner || !edgeX ? sy : along) * th;
      chipR[i] = (corner ? 5 + rng() * rng() * 13 : 3.5 + rng() * 5) * k;
      chipA[i] = 0.6 + rng() * 0.9; // aspect: bites are rarely round
    }
  }

  // Sparse marks. A few tiles are cracked from edge to edge (some with a branch: a Y);
  // then pinholes in the glaze, nicks along the joints, scuffs and dried drops.
  const crack = tk.field();
  const crackRng = tk.rng(5);
  /** A point on the outline of tile (col, row): side 0..3 = bottom, right, top, left; t along it. */
  const onEdge = (col, row, side, t) => [(col + (side === 1 ? 1 : side === 3 ? 0 : t)) * tw, (row + (side === 2 ? 1 : side === 0 ? 0 : t)) * th];
  const split = (a, b, value) => {
    // A brittle fracture: nearly straight, with two or three small kinks.
    const parts = 3 + Math.floor(crackRng() * 3);
    const nx = -(b[1] - a[1]);
    const ny = b[0] - a[0];
    let px = a[0];
    let py = a[1];
    let mid = a;
    for (let j = 1; j <= parts; j++) {
      const t = j / parts;
      const off = j < parts ? (crackRng() - 0.5) * 0.16 : 0;
      const qx = a[0] + (b[0] - a[0]) * t + nx * off;
      const qy = a[1] + (b[1] - a[1]) * t + ny * off;
      tk.line(crack, px, py, qx, qy, 1.15 * k, value, tk.BLEND.MAX);
      if (j === (parts >> 1)) mid = [qx, qy];
      px = qx;
      py = qy;
    }
    return mid;
  };
  for (let i = 0; i < 5; i++) {
    const col = Math.floor(crackRng() * COLS);
    const row = Math.floor(crackRng() * ROWS);
    const side = Math.floor(crackRng() * 4);
    const other = (side + 1 + Math.floor(crackRng() * 3)) % 4;
    const value = 0.65 + crackRng() * 0.35;
    const mid = split(onEdge(col, row, side, 0.15 + crackRng() * 0.7), onEdge(col, row, other, 0.15 + crackRng() * 0.7), value);
    if (crackRng() < 0.45) {
      const third = [0, 1, 2, 3].find((n) => n !== side && n !== other);
      split(mid, onEdge(col, row, third, 0.2 + crackRng() * 0.6), value * 0.85);
    }
  }
  const pins = Math.round(700 * k * k);
  for (let i = 0; i < pins; i++) tk.disc(crack, rng() * S, rng() * S, (0.45 + rng() * 0.7) * k, 0.25 + rng() * 0.4, tk.BLEND.MAX, 1);
  // Arris nicks: tiny bites out of the glaze right on the joints.
  const nicks = Math.round(260 * k * k);
  for (let i = 0; i < nicks; i++) {
    const onRow = rng() < 0.5;
    const line = Math.floor(rng() * (onRow ? ROWS : COLS)) * (onRow ? th : tw) + (rng() < 0.5 ? -1 : 1) * 3.2 * k;
    const at = rng() * S;
    const r = (1 + rng() * 1.6) * k;
    tk.ellipse(crack, onRow ? at : line, onRow ? line : at, onRow ? r * (1 + rng() * 2) : r, onRow ? r : r * (1 + rng() * 2), 0, 0.5 + rng() * 0.4, tk.BLEND.MAX, 0.7);
  }
  yield;
  const scuff = tk.field();
  const scuffs = Math.round(210 * k * k);
  for (let i = 0; i < scuffs; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * Math.PI * 2;
    const len = (8 + rng() * rng() * 70) * k;
    tk.line(scuff, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (0.9 + rng() * 0.8) * k, 0.25 + rng() * 0.6, tk.BLEND.MAX);
  }
  // Dried drops and splashes: rings of scale that only show in the gloss.
  const drops = Math.round(150 * k * k);
  for (let i = 0; i < drops; i++) {
    const r = (2 + rng() * rng() * 9) * k;
    tk.disc(scuff, rng() * S, rng() * S, r, 0.2 + rng() * 0.35, tk.BLEND.MAX, r * 0.35);
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const joint = 1.1 * k; // half the joint, in texels
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = Math.round(S * 0.29) * S + Math.round(S * 0.63);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const row = rowOf[y] * COLS;
      const v = vOf[y];
      const dy = ey[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const c = row + colOf[x];
        const u = uOf[x];
        const cl = cloud[p];
        const far = cloud[(p + SHIFT) & wrap];
        const f = fine[p];
        const s = sand[p] - 0.5;
        const cr = crack[p];

        // Distance into the tile from the joint, with a slightly ragged grout line.
        const dx = ex[x];
        const e = (dx < dy ? dx : dy) + (f * 0.6 + s * 0.15) * k;
        let m = (joint + 0.55 * k - e) / (1.1 * k);
        m = m < 0 ? 0 : m > 1 ? 1 : m;
        // The glaze rolls over the arris: a cushion edge a few millimetres wide.
        let pillow = 1 - (e - joint) / (6.5 * k);
        pillow = pillow < 0 ? 0 : pillow > 1 ? 1 : pillow;
        // Grime creeps onto the tile from the joint, and collects where nobody walks or wipes.
        let near = 1 - (e - joint) / (13 * k);
        near = near < 0 ? 0 : near;
        let film = near * near * (0.5 + far * 2.2) * soiled[c];
        film = film < 0 ? 0 : film > 1 ? 1 : film;
        // Traffic and scouring dull the glaze in broad patches.
        let dull = cl * 3.2 + 0.25;
        dull = dull < 0 ? 0 : dull > 1 ? 1 : dull;
        const mark = scuff[p];
        // Crazing: hairlines on the tiles that have it, dark with ingrained dirt.
        let line = 0;
        if (crazed[c] > 0) {
          // It starts somewhere and spreads: only part of a tile has it.
          const spread = 0.35 + cloud[(p + SHIFT2) & wrap] * 4 + crazed[c] * 0.5;
          if (spread > 0) {
            cellAt(x, y);
            line = 1 - cellOut[1] * 12;
            line = line < 0 ? 0 : line * crazed[c] * (1 - pillow) * (spread > 1 ? 1 : spread);
          }
        }

        // A bitten corner or edge: the glaze and some of the body are gone.
        let chipped = 0;
        let bite = 0;
        if (chipR[c] > 0) {
          const qx = u * tw - chipX[c];
          const qy = (v * th - chipY[c]) * chipA[c];
          const d = Math.sqrt(qx * qx + qy * qy);
          const edge = chipR[c] - d + (f * 2.2 + s * 1.2) * k;
          if (edge > 0) {
            chipped = edge > 1.3 * k ? 1 : edge / (1.3 * k);
            bite = edge / chipR[c];
            bite = bite > 1 ? 1 : bite;
          }
        }

        // Glaze: its tone per tile, thinner and paler where it breaks over the edge.
        let tv = tone[c] + f * 0.014 + s * 0.008 + pillow * pillow * 0.03 - dull * 0.02 - film * 0.15 - line * 0.075 - cr * 0.42 - mark * 0.012;
        tv = tv > 1 ? 1 : tv;
        const w = warm[c] + film * 0.03;
        let r = tv * (1 + w) * 255;
        let g = tv * 255;
        let b = tv * (1 - w * 1.4) * 255;
        let a = 1;
        if (chipped > 0) {
          // Biscuit: the fired clay under the glaze, soiled since it broke. Untinted.
          const bv = 0.78 + s * 0.2 + f * 0.1 + bite * 0.12 - film * 0.2;
          const sum = r + g + b;
          r += (BISCUIT[0] * bv - r) * chipped;
          g += (BISCUIT[1] * bv - g) * chipped;
          b += (BISCUIT[2] * bv - b) * chipped;
          a = ((1 - chipped) * sum) / (r + g + b);
        }
        if (m > 0) {
          // Grout: sandy cement, darker where it stays damp and dirty. Untinted.
          const gv = 0.8 + s * 0.14 + f * 0.12 + far * 0.3 - cl * 0.12;
          const sum = r + g + b;
          r += (GROUT[0] * gv - r) * m;
          g += (GROUT[1] * gv - g) * m;
          b += (GROUT[2] * gv * 0.98 - b) * m;
          a *= ((1 - m) * sum) / (r + g + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = a * 255;

        // Each tile is a plane of its own (bedded a touch high, low or tilted) with a faint orange peel.
        const face = 0.62 + lift[c] + u * tiltX[c] + v * tiltY[c] + f * 0.005 - pillow * pillow * 0.13 - chipped * (0.1 + bite * 0.16 + s * 0.04) - cr * 0.1 - line * 0.012;
        const bed = 0.2 + s * 0.07 + f * 0.05;
        height[p] = face + (bed - face) * m;

        let rough = gloss[c] + dull * 0.2 * soiled[c] + f * 0.03 + film * 0.42 + mark * 0.3 + line * 0.12 + cr * 0.4 + pillow * 0.03;
        rough += (0.86 + s * 0.1 - rough) * chipped;
        rough += (0.93 + s * 0.08 - rough) * m;
        roughness[p] = rough < 0.07 ? 0.07 : rough > 1 ? 1 : rough;
      }
    }
  }, 44);

  return { albedo, height, roughness };
}
