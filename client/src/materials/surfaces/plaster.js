// Hand-trowelled wall render, painted. The trowel left overlapping arcs; years
// later there are repairs in a paler filler, hairline cracks, water stains
// with a tide edge, and paint flaking off the bare plaster. Low on the wall,
// where the damp rises, the coat has let go and shows the brickwork behind it:
// plaster fails in shards, so the break has an angular outline, the coat around
// it is crazed and about to follow, and rain has washed brick dust down the
// wall underneath.
//
// Tint mask: the painted plaster takes the tint. Bare plaster around a break
// and the brick and mortar inside it keep their own colours.

export const meta = {
  tile: 4, // 18 bricks × 54 courses (222 × 74 mm modules) behind the plaster; 256 px/m at 1024
  res: 1,
  depth: 0.016, // the coat stands about 12 mm proud of the brick face
  normalStrength: 1.4,
  ao: 0.9,
  aoRadius: 0.02,
};

const COLS = 18;
const ROWS = 54;
/** Shards across the tile (the plaster breaks into pieces of about 48 mm). */
const CELLS = 84;
/** Absolute colours (sRGB): they are not tinted. */
const BARE = [172, 161, 142];
const BRICK = [122, 80, 66];
const MORTAR = [150, 143, 130];

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 1024; // marks are sized in texels of the 1024 layout
  const rng = tk.rng(1);

  // Broad tone and hollows, ragged mid-scale detail, per-texel sand.
  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 3, octaves: 3, gain: 0.56, seed: 1 });
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 12, octaves: 2, gain: 0.62, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });
  // The shards the coat breaks into, about 48 mm across: one point per lattice cell, anywhere
  // inside it. Only the texels around a break ask which shard they are on (cellAt), so this
  // is a lookup in the fused loop instead of a whole-field cellular noise.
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
  // Trowel work: every sweep of the steel leaves a curved ridge where its edge
  // lifted off, a fraction of a millimetre high. A few hundred overlapping arcs.
  const ridge = tk.field();
  const arcRng = tk.rng(4);
  const arcs = Math.round(230 * k * k) + 40;
  for (let i = 0; i < arcs; i++) {
    const radius = (70 + arcRng() * 170) * k;
    const cx = arcRng() * S;
    const cy = arcRng() * S;
    // Mostly sideways sweeps (the top or the bottom of the circle), a few steep ones.
    const mid = (arcRng() < 0.5 ? 0.5 : 1.5) * Math.PI + (arcRng() - 0.5) * 1.5;
    const span = 0.45 + arcRng() * 0.9;
    const steps = Math.max(3, Math.round((radius * span) / (10 * k)));
    const width = (2.2 + arcRng() * 2.2) * k;
    const value = 0.3 + arcRng() * 0.7;
    let px = cx + Math.cos(mid - span / 2) * radius;
    let py = cy + Math.sin(mid - span / 2) * radius;
    for (let j = 1; j <= steps; j++) {
      const a = mid - span / 2 + (span * j) / steps;
      const nx = cx + Math.cos(a) * radius;
      const ny = cy + Math.sin(a) * radius;
      // The mark fades in and out along the sweep.
      const fade = Math.sin((Math.PI * (j - 0.5)) / steps);
      tk.line(ridge, px, py, nx, ny, width, value * fade, tk.BLEND.MAX);
      px = nx;
      py = ny;
    }
    if ((i & 63) === 63) yield;
  }
  // The ridge is rounded, with a soft shoulder on both sides.
  yield* tk.blur(ridge, ridge, 1.6 * k, 1);

  // Where the coat has failed: a big soft mound marks each damaged zone (the fused loop
  // cuts it at two levels: paint gone, then plaster gone).
  const loss = tk.field();
  const crack = tk.field();
  const drip = tk.field();
  const crackRng = tk.rng(7);
  // One large break low on the wall, where rising damp has blown the coat. Higher up the coat is
  // only starting to go: a scab of bare plaster with a brick or two showing (a weaker mound).
  const sizes = [165, 105];
  const depths = [1, 0.56];
  const places = [[0.24, 0.17], [0.71, 0.62]];
  const spots = sizes.length;
  for (let i = 0; i < spots; i++) {
    const cx = (places[i][0] + (rng() - 0.5) * 0.1) * S;
    const cy = (places[i][1] + (rng() - 0.5) * 0.06) * S;
    const big = sizes[i] * (0.9 + rng() * 0.2) * k;
    // The fused loop lets noise decide which parts of the zone actually fell.
    tk.ellipse(loss, cx, cy, big * (1.5 + rng() * 0.4), big, (rng() - 0.5) * 0.3, depths[i], tk.BLEND.MAX, 1);
    // Cracks run out of every break: the coat around it is already loose.
    const rays = 1 + Math.floor(rng() * 2);
    for (let j = 0; j < rays; j++) {
      const a = crackRng() * Math.PI * 2;
      tk.crack(crack, crackRng, {
        x: cx + Math.cos(a) * big * 0.35,
        y: cy + Math.sin(a) * big * 0.35,
        angle: a,
        length: big * (0.7 + crackRng() * 1.3),
        width: 1.15 * k,
        step: 8 * k,
        wander: 0.3,
        kink: 0.12,
        fork: 0.06,
        value: 0.5 + crackRng() * 0.35,
      });
    }
    // Rain carries brick dust down the wall from the bottom of the break: a broad wash and a few runs.
    const weeps = 2 + Math.round(big / (40 * k));
    for (let j = 0; j < weeps; j++) {
      const r = (j & 1 ? 2 + rng() * 3 : 7 + rng() * 9) * k;
      tk.disc(drip, cx + (rng() - 0.5) * big * 0.9, cy - big * (0.2 + rng() * 0.25), r, 0.4 + rng() * 0.5, tk.BLEND.MAX, r);
    }
  }
  // Paint flaking off in small scabs all over the wall.
  const peel = tk.field();
  const flakes = Math.round(240 * k * k);
  for (let i = 0; i < flakes; i++) {
    const r = (1.5 + rng() * rng() * 7) * k;
    tk.ellipse(peel, rng() * S, rng() * S, r * (1 + rng() * 1.2), r, rng() * Math.PI, 0.25 + rng() * 0.2, tk.BLEND.MAX, 0.9);
  }
  yield;

  // Hairline cracks across the open wall, pinholes, and weeping spots that stain.
  for (let i = 0; i < 3; i++) {
    tk.crack(crack, crackRng, {
      x: crackRng() * S,
      y: crackRng() * S,
      angle: crackRng() * Math.PI * 2,
      length: (180 + crackRng() * 330) * k,
      width: 1.0 * k,
      step: 10 * k,
      wander: 0.25,
      kink: 0.14,
      fork: 0.05,
      value: 0.35 + crackRng() * 0.35,
    });
  }
  const pins = Math.round(900 * k * k);
  for (let i = 0; i < pins; i++) tk.disc(crack, rng() * S, rng() * S, (0.4 + rng() * 0.8) * k, 0.2 + rng() * 0.3, tk.BLEND.MAX, 1);
  for (let i = 0; i < 9; i++) {
    // Weeping spots: a ledge, a crack, a fixing that leaks. Mostly faint, one or two strong.
    const x = rng() * S;
    const y = rng() * S;
    const n = 1 + Math.floor(rng() * 3);
    const strength = 0.25 + rng() * rng() * 0.7;
    for (let j = 0; j < n; j++) {
      const r = (2 + rng() * rng() * 12) * k;
      tk.disc(drip, x + (rng() - 0.5) * 40 * k, y + (rng() - 0.5) * 8 * k, r, strength * (0.6 + rng() * 0.4), tk.BLEND.MAX, r);
    }
  }
  yield;
  const stain = tk.field();
  yield* tk.streak(stain, drip, { length: 300 * k, variation: 0.6, seed: 5 });

  // Repairs: where a crack or a blown patch was raked out and filled later. The
  // filler was floated flat and never quite matched: paler, smoother, with a
  // crisp edge that has since caught the dirt.
  const patch = tk.field();
  for (let i = 0; i < 2; i++) {
    // Away from the breaks: nobody has repaired those yet.
    const cx = (0.62 + i * 0.3 + (rng() - 0.5) * 0.1) * S;
    const cy = (0.2 + i * 0.62 + (rng() - 0.5) * 0.1) * S;
    const r = (58 + rng() * 40) * k;
    const lean = (rng() - 0.5) * 1.2;
    tk.ellipse(patch, cx, cy, r * (1.5 + rng() * 0.8), r, lean, 0.9, tk.BLEND.MAX, 1);
    tk.ellipse(patch, cx + (rng() - 0.5) * r * 1.6, cy + (rng() - 0.5) * r, r * (0.9 + rng() * 0.5), r * 0.7, lean + (rng() - 0.5), 0.9, tk.BLEND.MAX, 1);
  }
  yield;

  // The brickwork behind: running bond, looked up per row and column.
  const bw = S / COLS;
  const bh = S / ROWS;
  const rowOf = new Uint8Array(S);
  const edgeY = new Float32Array(S);
  const colA = new Uint8Array(S);
  const colB = new Uint8Array(S);
  const edgeA = new Float32Array(S);
  const edgeB = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const gy = ((i + 0.5) * ROWS) / S;
    const fy = gy - Math.floor(gy);
    rowOf[i] = Math.floor(gy) % ROWS;
    edgeY[i] = (fy < 0.5 ? fy : 1 - fy) * bh;
    const ga = ((i + 0.5) * COLS) / S;
    const gb = ga + 0.5;
    const fa = ga - Math.floor(ga);
    const fb = gb - Math.floor(gb);
    colA[i] = Math.floor(ga) % COLS;
    colB[i] = Math.floor(gb) % COLS;
    edgeA[i] = (fa < 0.5 ? fa : 1 - fa) * bw;
    edgeB[i] = (fb < 0.5 ? fb : 1 - fb) * bw;
  }
  const brickTone = new Float32Array(COLS * ROWS);
  const brickLift = new Float32Array(COLS * ROWS);
  for (let i = 0; i < brickTone.length; i++) {
    const fired = rng();
    brickTone[i] = 0.9 + (rng() - 0.5) * 0.24 - (fired < 0.1 ? 0.2 : 0);
    brickLift[i] = (rng() - 0.5) * 0.04;
  }

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const joint = 1.4 * k; // half the mortar joint, in texels
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const SHIFT2 = Math.round(S * 0.23) * S + Math.round(S * 0.71);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const course = rowOf[y];
      const odd = course & 1;
      const ey = edgeY[y];
      const edgeX = odd ? edgeB : edgeA;
      const colOf = odd ? colB : colA;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const c = cloud[p];
        const far = cloud[(p + SHIFT) & wrap];
        const f = fleck[p];
        const s = sand[p] - 0.5;
        const grain = (sand[p] + sand[(p + 1) & wrap] + sand[(p + S) & wrap]) * 0.3333 - 0.5;
        const tr = ridge[p];
        const cr = crack[p];
        const st = stain[p] * (0.6 + stain[p] * 0.7);

        // A repair: flat filler with a wandering outline and a lip where it laps over the old coat.
        let patched = 0;
        let lip = 0;
        if (patch[p] > 0.05) {
          const pv = patch[p] + f * 0.1 + far * 0.3;
          patched = (pv - 0.4) * 40;
          patched = patched < 0 ? 0 : patched > 1 ? 1 : patched;
          lip = 1 - (pv < 0.4 ? (0.4 - pv) * 60 : (pv - 0.4) * 22);
          lip = lip < 0 ? 0 : lip;
        }

        // Old water: a yellowed blotch with a darker tide edge.
        const blot = far > 0.1 ? (far - 0.1 > 0.25 ? 1 : (far - 0.1) * 4) : 0;
        let tide = 1 - (far < 0.1 ? 0.1 - far : far - 0.1) * 28;
        tide = tide < 0 ? 0 : tide * (0.5 + f);

        let tone = 0.9 + c * 0.075 + f * 0.03 + tr * 0.022 * (1 - patched * 0.6) + grain * 0.05 + s * 0.02;
        tone += patched * (0.03 - (c < 0 ? -c : c) * 0.06) - lip * 0.05 - blot * 0.02 * (1 - patched) - tide * 0.03 - st * 0.11 - cr * 0.34;
        const v8 = (tone > 0.985 ? 0.985 : tone) * 255;
        let r = v8 * (1 - st * 0.05 - blot * 0.015 - patched * 0.01);
        let g = v8 * (1 - st * 0.12 - blot * 0.04 - tide * 0.02 - patched * 0.004);
        let b = v8 * (1 - st * 0.23 - blot * 0.1 - tide * 0.05 + patched * 0.014);
        let a = 1;

        let h = 0.82 + c * 0.075 * (1 - patched * 0.6) + f * 0.02 + tr * 0.06 * (1 - patched * 0.85) + grain * 0.014 + patched * 0.016 + lip * 0.012 - cr * 0.07;
        let rough = 0.88 + c * 0.08 + f * 0.05 - tr * 0.14 * (1 - patched) + s * 0.06 + st * 0.04 + patched * 0.05 + cr * 0.08;

        const lost = loss[p];
        const scab = peel[p];
        if (scab > 0.03 && lost < 0.3) {
          // A scab of paint has come away: bare, chalky plaster a hair lower. Untinted.
          let bare = (scab + fleck[(p + SHIFT) & wrap] * 0.5 + c * 0.2 - 0.36) * 22;
          bare = bare < 0 ? 0 : bare > 1 ? 1 : bare;
          if (bare > 0) {
            const u = 0.9 + c * 0.1 + grain * 0.16 - st * 0.1;
            const sum = r + g + b;
            r += (BARE[0] * u - r) * bare;
            g += (BARE[1] * u - g) * bare;
            b += (BARE[2] * u - b) * bare;
            a = ((1 - bare) * sum) / (r + g + b);
            h -= bare * (0.025 + grain * 0.02);
            rough += (0.96 - rough) * bare;
          }
        }
        if (lost > 0.03) {
          // Each shard hangs on or lets go as a piece; a little noise crumbles its edge.
          const rag = cloud[(p + SHIFT2) & wrap];
          let v = lost * 0.62 + rag * 0.95 + f * 0.3 + 0.12;
          // The coat lifts before it breaks, and the loose zone around the hole is crazed along the shards.
          h += lost * 0.035;
          if (v > 0.2) {
            cellAt(x, y);
            const level = cellOut[0];
            v += (level - 0.5) * 0.11;
            let loose = (v - 0.22) * 6;
            loose = loose > 1 ? 1 : loose;
            // Some seams have opened, some are only a hairline: a second number from the same shard.
            const open = (level * 7.31) % 1;
            let seam = 1 - cellOut[1] * 16;
            seam = seam < 0 || loose < 0 ? 0 : seam * loose * (0.35 + open * 0.65);
            r *= 1 - seam * 0.3;
            g *= 1 - seam * 0.31;
            b *= 1 - seam * 0.33;
            h -= seam * 0.03;
          }
          // Paint and skim let go first, in a margin of their own around the break.
          let gone = (v - 0.5) * 30;
          gone = gone < 0 ? 0 : gone > 1 ? 1 : gone;
          let bare = (v - 0.43) * 60;
          bare = bare > 1 ? 1 : bare < gone ? gone : bare;
          if (bare > 0) {
            // Paint and skim are gone: bare, chalky plaster. Untinted, so alpha keeps the painted share only.
            const u = 0.9 + c * 0.1 + grain * 0.16 - st * 0.1;
            let sum = r + g + b;
            r += (BARE[0] * u - r) * bare;
            g += (BARE[1] * u - g) * bare;
            b += (BARE[2] * u - b) * bare;
            a = ((1 - bare) * sum) / (r + g + b);
            h -= bare * (0.03 + grain * 0.02);
            rough += (0.96 - rough) * bare;

            if (gone > 0) {
              // Brickwork: wobbly joints, per-brick firing, plaster still stuck to it in places.
              const e = (edgeX[x] < ey ? edgeX[x] : ey) + f * 2.2 * k + s * 0.8 * k;
              let m = (joint + 1.1 * k - e) / (1.3 * k);
              m = m < 0 ? 0 : m > 1 ? 1 : m;
              const id = course * COLS + colOf[x];
              const stuck = fleck[(p + SHIFT2) & wrap];
              let residue = (stuck - 0.1 + (1 - gone) * 0.3) * 4;
              residue = residue < 0 ? 0 : residue > 0.6 ? 0.6 : residue;
              // The coat shades the brick along the inside of the break, most under its top edge.
              let inner = 1 - (v - 0.5) * 9;
              inner = inner < 0 ? 0 : inner;
              const over = (loss[(p - 4 * S) & wrap] - loss[(p + 4 * S) & wrap]) * 9;
              const shade = 1 - inner * 0.22 - (over < 0 ? 0 : over > 1 ? 0.2 : over * 0.2);
              const bt = (brickTone[id] + f * 0.14 + s * 0.1) * shade;
              const mt = (0.9 + s * 0.2 + f * 0.1) * shade;
              let br = BRICK[0] * bt + (MORTAR[0] * mt - BRICK[0] * bt) * m;
              let bg = BRICK[1] * bt + (MORTAR[1] * mt - BRICK[1] * bt) * m;
              let bb = BRICK[2] * bt + (MORTAR[2] * mt - BRICK[2] * bt) * m;
              br += (BARE[0] * 0.92 - br) * residue;
              bg += (BARE[1] * 0.92 - bg) * residue;
              bb += (BARE[2] * 0.92 - bb) * residue;
              sum = r + g + b;
              r += (br - r) * gone;
              g += (bg - g) * gone;
              b += (bb - b) * gone;
              a *= ((1 - gone) * sum) / (r + g + b);
              const face = 0.14 + brickLift[id] + f * 0.04 + s * 0.012 + residue * 0.03;
              const bed = 0.06 + s * 0.03;
              h += (face + (bed - face) * m - h) * gone;
              rough += (0.9 + m * 0.06 + s * 0.06 - rough) * gone;
            }
          }
        }

        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = a * 255;
        height[p] = h;
        roughness[p] = rough < 0.5 ? 0.5 : rough > 1 ? 1 : rough;
      }
    }
  }, 44);

  return { albedo, height, roughness };
}
