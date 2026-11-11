// Ashlar sandstone: large dressed blocks in courses of uneven height, thin lime
// joints. Every block was sawn from a different part of the bed, so each has
// its own bedding (fine laminae, a few iron seams, sometimes tilted), its own
// colour and its own face: slightly out of plane, with the mason's drag marks
// where weather has not taken them yet. The weather has been at it for a
// century: arrises are eased and bitten, soft beds have weathered back, the
// skin of the worst blocks has scaled off in sheets and left a paler, sandier
// face a millimetre lower, some are pitted, iron has bled into rusty blotches,
// and water has left dark runs below the bed joints.
//
// Tint mask: the stone takes the tint; the lime mortar keeps its own colour.

export const meta = {
  tile: 4, // 11 courses of 250-500 mm, blocks 0.55-1.2 m long; 256 px/m at 1024
  res: 1,
  depth: 0.012,
  normalStrength: 1.5,
  ao: 0.85,
  aoRadius: 0.018,
};

/** Course heights in 32nds of the tile (125 mm): they add up to 32. */
const COURSES = [3, 3, 2, 3, 4, 3, 2, 3, 3, 3, 3];
/** Lime mortar, sRGB. Absolute: it is not tinted. */
const MORTAR = [160, 153, 139];
const BED_TABLE = 4096;
/** Steps of the sine table behind the drag marks. */
const SINE = 256;

/** A periodic 1D profile through the bedding: broad bands, laminae and a few sharp iron seams, about -1..1. */
function beddingProfile(rng) {
  const tab = new Float32Array(BED_TABLE);
  const octaves = [[24, 1], [61, 0.62], [150, 0.42], [370, 0.3]];
  for (const [cells, amp] of octaves) {
    const v = new Float32Array(cells);
    for (let i = 0; i < cells; i++) v[i] = rng() * 2 - 1;
    for (let j = 0; j < BED_TABLE; j++) {
      const g = (j * cells) / BED_TABLE;
      const i0 = Math.floor(g);
      const t = g - i0;
      const s = t * t * (3 - 2 * t);
      tab[j] += amp * (v[i0] + (v[(i0 + 1) % cells] - v[i0]) * s);
    }
  }
  for (let j = 0; j < BED_TABLE; j++) tab[j] *= 0.62;
  for (let i = 0; i < 26; i++) {
    const at = Math.floor(rng() * BED_TABLE);
    const half = 3 + Math.floor(rng() * 6);
    const depth = 0.5 + rng() * 0.7;
    for (let d = -half; d <= half; d++) tab[(at + d) & (BED_TABLE - 1)] -= depth * (1 - Math.abs(d) / (half + 1));
  }
  return tab;
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const mask = S - 1;
  const k = S / 1024; // marks are sized in texels of the 1024 layout
  const rng = tk.rng(1);

  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 4, octaves: 4, gain: 0.56, seed: 1 });
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 16, octaves: 2, gain: 0.6, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });

  // ---- layout: courses, then blocks of random length whose joints miss the course below ----
  const rows = COURSES.length;
  const courseY = new Float32Array(rows + 1);
  for (let r = 0; r < rows; r++) courseY[r + 1] = courseY[r] + (COURSES[r] * S) / 32;
  const courseOf = new Uint8Array(S);
  const distY = new Float32Array(S);
  const localY = new Float32Array(S);
  for (let y = 0, r = 0; y < S; y++) {
    while (y + 0.5 >= courseY[r + 1]) r++;
    courseOf[y] = r;
    distY[y] = Math.min(y + 0.5 - courseY[r], courseY[r + 1] - y - 0.5);
    localY[y] = y - courseY[r];
  }
  /** @type {Array<{x0: number, x1: number, y0: number, y1: number}>} */
  const blocks = [];
  const blockOf = new Uint8Array(rows * S); // index into `blocks`, per course and column
  const distX = new Float32Array(rows * S);
  const localX = new Float32Array(rows * S);
  let previous = [];
  let first = [];
  for (let r = 0; r < rows; r++) {
    let cuts = [];
    for (let attempt = 0; attempt < 40; attempt++) {
      const count = 4 + Math.floor(rng() * 3);
      const w = [];
      let total = 0;
      for (let i = 0; i < count; i++) {
        w.push(0.65 + rng() * 0.7);
        total += w[i];
      }
      cuts = [];
      let x = rng() * S;
      for (let i = 0; i < count; i++) {
        cuts.push(x);
        x += (w[i] / total) * S;
      }
      // A joint must not sit over (or just beside) a joint of the course below, across the wrap too.
      const clash = (other) => cuts.some((a) => other.some((b) => Math.abs((((a - b) % S) + S * 1.5) % S - S * 0.5) < 26 * k));
      if (!clash(previous) && !(r === rows - 1 && clash(first))) break;
    }
    if (r === 0) first = cuts;
    previous = cuts;
    for (let i = 0; i < cuts.length; i++) {
      const x0 = cuts[i];
      const x1 = i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + S;
      const id = blocks.length;
      blocks.push({ x0, x1, y0: courseY[r], y1: courseY[r + 1] });
      for (let x = Math.ceil(x0 - 0.5); x + 0.5 < x1; x++) {
        const o = r * S + (x & mask);
        blockOf[o] = id;
        distX[o] = Math.min(x + 0.5 - x0, x1 - x - 0.5);
        localX[o] = x - x0;
      }
    }
  }

  // ---- per-block character ----
  const count = blocks.length;
  const tone = new Float32Array(count);
  const red = new Float32Array(count);
  const blue = new Float32Array(count);
  const lift = new Float32Array(count);
  const tiltX = new Float32Array(count);
  const tiltY = new Float32Array(count);
  const weather = new Float32Array(count); // 0 crisp .. 1 badly weathered
  const bedSlope = new Float32Array(count);
  const bedScale = new Float32Array(count);
  const bedPhase = new Float32Array(count);
  const bedMark = new Float32Array(count); // how strongly the bedding shows in colour
  const toolCos = new Float32Array(count);
  const toolSin = new Float32Array(count);
  const toolAmp = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const kind = rng();
    tone[i] = 0.9 + (rng() - 0.5) * 0.07;
    red[i] = 1;
    blue[i] = 1 + (rng() - 0.5) * 0.04;
    if (kind < 0.16) {
      // An iron-rich block: warmer, strongly banded.
      blue[i] = 0.955;
      tone[i] -= 0.02;
    } else if (kind < 0.3) {
      // A grey, hard block from deeper in the quarry.
      red[i] = 0.98;
      blue[i] = 1.05;
      tone[i] -= 0.035;
    } else if (kind < 0.4) {
      tone[i] += 0.03; // a pale, soft one
    }
    weather[i] = Math.min(1, rng() * rng() * 1.5 + (kind >= 0.3 && kind < 0.4 ? 0.3 : 0));
    lift[i] = (rng() - 0.5) * 0.12;
    tiltX[i] = (rng() - 0.5) * 0.004 * (1 / k);
    tiltY[i] = (rng() - 0.5) * 0.006 * (1 / k);
    // Most blocks lie on their natural bed; a few are cross-bedded or were laid on edge.
    const cross = rng();
    bedSlope[i] = cross < 0.12 ? (rng() - 0.5) * 0.9 : (rng() - 0.5) * 0.14;
    bedScale[i] = (0.7 + rng() * 0.9) * (4 / k);
    bedPhase[i] = rng() * BED_TABLE;
    bedMark[i] = (kind < 0.16 ? 1.2 : 0.5 + rng() * 0.7) * (1 - weather[i] * 0.3);
    const a = (rng() < 0.5 ? 0.55 : -0.55) + (rng() - 0.5) * 0.5;
    const pitch = (4.2 + rng() * 2.4) * k; // drag marks 16-26 mm apart
    toolCos[i] = (Math.cos(a) * SINE) / pitch; // in table steps per texel
    toolSin[i] = (Math.sin(a) * SINE) / pitch;
    toolAmp[i] = rng() < 0.7 ? (0.4 + rng() * 0.6) * (1 - weather[i]) : 0;
  }
  const bedding = beddingProfile(tk.rng(11));
  const sine = new Float32Array(SINE);
  for (let i = 0; i < SINE; i++) sine[i] = Math.sin(((i + 0.5) / SINE) * Math.PI * 2);

  // ---- sparse marks: bitten arrises and corners, pits in the weathered blocks, weeping joints ----
  const chip = tk.field();
  const drip = tk.field();
  for (let i = 0; i < count; i++) {
    const b = blocks[i];
    const bites = Math.floor(weather[i] * 8 + rng() * 3);
    for (let j = 0; j < bites; j++) {
      const side = rng();
      const corner = rng() < 0.4;
      const size = (2.5 + rng() * rng() * 13) * k;
      let x;
      let y;
      let rx = size;
      let ry = size;
      if (side < 0.6) {
        // Along a bed joint (top or bottom): the long edges take most of the damage.
        x = corner ? (rng() < 0.5 ? b.x0 : b.x1) : b.x0 + rng() * (b.x1 - b.x0);
        y = side < 0.3 ? b.y0 : b.y1;
        rx = size * (1.2 + rng() * 2.2);
      } else {
        x = side < 0.8 ? b.x0 : b.x1;
        y = corner ? (rng() < 0.5 ? b.y0 : b.y1) : b.y0 + rng() * (b.y1 - b.y0);
        ry = size * (1.2 + rng() * 1.6);
      }
      tk.ellipse(chip, x, y, rx, ry, (rng() - 0.5) * 0.4, 0.55 + rng() * 0.45, tk.BLEND.MAX, 0.7);
    }
    // Alveolar weathering: clusters of small pits on the soft blocks.
    const pits = Math.floor(weather[i] * weather[i] * 260 * k * k);
    const px = b.x0 + (0.2 + rng() * 0.6) * (b.x1 - b.x0);
    const py = b.y0 + (0.2 + rng() * 0.6) * (b.y1 - b.y0);
    for (let j = 0; j < pits; j++) {
      const a = rng() * Math.PI * 2;
      const d = rng() * rng() * (b.x1 - b.x0) * 0.5;
      const x = px + Math.cos(a) * d;
      const y = py + Math.sin(a) * d * 0.45;
      if (x < b.x0 + 5 * k || x > b.x1 - 5 * k || y < b.y0 + 4 * k || y > b.y1 - 4 * k) continue;
      tk.ellipse(chip, x, y, (0.8 + rng() * 2.4) * k, (0.7 + rng() * 1.4) * k, 0, 0.35 + rng() * 0.5, tk.BLEND.MAX, 0.8);
    }
    // Water gets out of some bed joints and runs down the face below.
    if (rng() < 0.45) {
      const n = 1 + Math.floor(rng() * 3);
      for (let j = 0; j < n; j++) {
        const r = (3 + rng() * rng() * 16) * k;
        tk.ellipse(drip, b.x0 + rng() * (b.x1 - b.x0), b.y0 - 1.5 * k, r * (1 + rng() * 2), r, 0, 0.3 + rng() * 0.6, tk.BLEND.MAX, 1);
      }
    }
  }
  yield;
  const stain = tk.field();
  yield* tk.streak(stain, drip, { length: 180 * k, variation: 0.6, seed: 4 });

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const joint = 1.0 * k; // half an 8 mm joint, in texels
  const SHIFT2 = Math.round(S * 0.29) * S + Math.round(S * 0.63);
  const SHIFT = (S >> 1) * S + Math.round(S * 0.37);
  const bedMask = BED_TABLE - 1;
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const row = courseOf[y] * S;
      const dy = distY[y];
      const ly = localY[y];
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const q = row + x;
        const id = blockOf[q];
        const lx = localX[q];
        const dx = distX[q];
        const c = cloud[p];
        const far = cloud[(p + SHIFT) & wrap];
        const f = fleck[p];
        const s = sand[p] - 0.5;
        const grain = (sand[p] + sand[(p + 1) & wrap] + sand[(p + S) & wrap]) * 0.3333 - 0.5;
        const w = weather[id];
        const ch = chip[p];

        // Distance into the block from its outline; corners are eased, more on weathered blocks.
        const round = (2 + w * 7) * k;
        let e = dx < dy ? dx : dy;
        if (dx < round && dy < round) {
          const ax = round - dx;
          const ay = round - dy;
          e = round - Math.sqrt(ax * ax + ay * ay);
        }
        e += (f * (1.2 + w * 2.4) + s * 0.8) * k;
        let m = (joint + 1.0 * k - e) / (1.2 * k);
        m = m < 0 ? 0 : m > 1 ? 1 : m;
        // A bite out of the arris is broken stone, not mortar: it only eats into the rounded edge.
        const reach = (2.5 + w * 8) * k;
        let arris = 1 - (e - ch * 5 * k - joint) / reach;
        arris = arris < 0 ? 0 : arris > 1 ? 1 : arris;

        // Bedding: the profile read across the block's own strata, which undulate gently.
        const t = (ly + lx * bedSlope[id] + c * 26 * k) * bedScale[id] + bedPhase[id];
        const bed = bedding[t & bedMask];
        const seam = bed < -0.55 ? (bed < -1.3 ? 0.75 : -0.55 - bed) : 0;
        const tool = toolAmp[id] > 0 ? sine[(lx * toolCos[id] + ly * toolSin[id]) & (SINE - 1)] * toolAmp[id] * (1 - arris) : 0;
        // Scaling: the weathered skin lifts off along the bedding and leaves fresh stone a little lower.
        const zone = cloud[(p + SHIFT2) & wrap];
        let scaled = (zone + f * 0.35 + bed * 0.05 - (0.46 - w * 0.36)) * 24;
        scaled = scaled < 0 ? 0 : scaled > 1 ? 1 : scaled;
        // Soot and biological crust sit in broad patches on the old skin; rain-washed stone is paler.
        const crust = (far > 0.02 ? (far - 0.02) * 1.8 : 0) * (1 - scaled * 0.85);
        // Iron bleeds out of the stone into rusty blotches with a darker rim.
        const rust = zone < -0.1 ? (zone < -0.3 ? 1 : (-0.1 - zone) * 5) : 0;
        const st = stain[p];

        let v = tone[id] + c * 0.05 + f * 0.04 + bed * 0.03 * bedMark[id] + grain * 0.075 + s * 0.03 + tool * 0.014;
        v -= seam * 0.075 * bedMark[id] + crust * 0.1 + st * 0.12 + arris * arris * 0.045 * (1 - w * 0.6) + rust * 0.035;
        v += ch * (0.03 + grain * 0.06);
        v += arris * w * 0.03 + scaled * (0.028 + grain * 0.05);
        let r = v * red[id] * 255;
        let g = v * (1 - seam * 0.05 - st * 0.02 - rust * 0.035) * 255;
        let b = v * (blue[id] - seam * 0.14 - bed * 0.012 * bedMark[id] - st * 0.05 + crust * 0.03 - rust * 0.12 - scaled * 0.02) * 255;
        let a = 1;
        if (m > 0) {
          // Lime mortar, dirty and partly lost. Untinted: alpha keeps the stone's share only.
          const mv = 0.9 + grain * 0.22 + f * 0.2 - st * 0.14 - crust * 0.12;
          const sum = r + g + b;
          r += (MORTAR[0] * mv - r) * m;
          g += (MORTAR[1] * mv - g) * m;
          b += (MORTAR[2] * mv - b) * m;
          a = ((1 - m) * sum) / (r + g + b);
        }
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = a * 255;

        // Face: out of plane and slightly tilted per block, soft beds weathered back, grainy.
        const erode = 0.25 + w * 0.75;
        let face = 0.72 + lift[id] + lx * tiltX[id] + ly * tiltY[id] + c * 0.07 + (f * 0.035 + bed * 0.045) * erode - seam * 0.03 + grain * 0.06 + s * 0.028;
        face += tool * 0.02 * (1 - scaled) - scaled * (0.1 + f * 0.03) - arris * arris * (0.13 + w * 0.14) - ch * (0.22 + f * 0.2);
        const bedH = 0.34 + grain * 0.1 + f * 0.1;
        height[p] = face + (bedH - face) * m;
        const rough = 0.9 + s * 0.08 + f * 0.06 - bed * 0.03 - crust * 0.06 + m * 0.05 - (1 - w) * 0.05 + ch * 0.05 + scaled * 0.07;
        roughness[p] = rough < 0.6 ? 0.6 : rough > 1 ? 1 : rough;
      }
    }
  }, 52);

  return { albedo, height, roughness };
}
