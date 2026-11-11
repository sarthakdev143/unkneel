// Structural steel plate in 1 x 2 m sheets, two variants side by side so that
// floors, stair treads, columns and covers all find the right one:
//
//   u 0 .. 1 m   raised-lozenge tread plate ("diamond plate"): 62 mm pattern,
//                lozenge tops polished bright by boots, dirt and rust at their feet
//   u 1 .. 2 m   flat hot-rolled sheet: mill scale with a few paler flaked patches,
//                rolling grain, scratches, drag marks, gouges, light rust bloom
//
// Sheets butt along v with a 3 mm joint, are worn bright along their edges and
// are held down by countersunk screws. A prop that wants only one variant can
// keep its UVs inside that half of u; the pattern repeats every 125 mm in v.
//
// Tint mask: the oxidised plate takes the tint; bare worn steel, rust, the
// zinc-plated screws and the joints keep their own colour.

export const meta = {
  tile: 2, // 512 px over 2 m on high
  res: 0.5,
  depth: 0.003,
  normalStrength: 1.5,
  ormRes: 1, // the polish on the lozenge tops is the look: roughness per texel
  metal: true,
  ao: 1.6,
  aoRadius: 0.012,
};

/** Tread pattern cells across the tile (32 = 62.5 mm; the tread half holds 16). */
const CELLS = 32;
/** Lozenge half length and half width in cells. */
const LOZ_A = 0.56;
const LOZ_B = 0.17;
const BARE = [150, 153, 158];
const ZINC = [156, 158, 154];
const RUST_DARK = [62, 40, 29];
const RUST_MID = [108, 66, 41];
const JOINT = [20, 20, 22];

/**
 * One period of the tread pattern (2 x 2 cells: lozenges alternate between the two
 * diagonals). `top` is the lozenge profile 0..1; `foot` peaks on its outline, where dirt collects.
 */
function treadPattern(pitch) {
  const side = pitch * 2;
  const top = new Float32Array(side * side);
  const foot = new Float32Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const gx = (x + 0.5) / pitch;
      const gy = (y + 0.5) / pitch;
      const fx = gx - Math.floor(gx) - 0.5;
      const fy = gy - Math.floor(gy) - 0.5;
      const odd = (Math.floor(gx) + Math.floor(gy)) & 1;
      const a1 = (fx + fy) * Math.SQRT1_2;
      const a2 = (fx - fy) * Math.SQRT1_2;
      const along = (odd ? a2 : a1) / LOZ_A;
      const across = (odd ? a1 : a2) / LOZ_B;
      const lens = 1 - Math.sqrt(along * along + across * across);
      const o = y * side + x;
      if (lens > 0) {
        const t = Math.min(1, lens * 2.6);
        top[o] = t * t * (3 - 2 * t);
        foot[o] = Math.max(0, 1 - lens * 3.5);
      } else foot[o] = Math.max(0, 1 + lens * 1.5);
    }
  }
  return { top, foot, side };
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // marks below are sized for the 512 layout
  const half = S >> 1;
  const rng = tk.rng(1);
  const tread = treadPattern(S / CELLS);
  const treadTop = tread.top;
  const treadFoot = tread.foot;
  const treadSide = tread.side;
  const treadMask = treadSide - 1;

  // Distance to the sheet joints, per column and per row.
  const colSeam = new Float32Array(S);
  const rowSeamTread = new Float32Array(S);
  const rowSeamFlat = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const c = i + 0.5;
    const inHalf = c % half;
    colSeam[i] = Math.min(inHalf, half - inHalf);
    rowSeamTread[i] = Math.min(c, S - c); // tread sheets end at v = 0
    rowSeamFlat[i] = Math.abs(c - half); // flat sheets end at v = 1 m
  }

  const mill = tk.field();
  yield* tk.fbm(mill, { freq: 7, octaves: 4, gain: 0.55, seed: 1 });
  const grain = tk.field();
  yield* tk.fbm(grain, { freq: 2, freqY: 96, octaves: 2, gain: 0.6, seed: 2 });
  const zone = tk.field();
  yield* tk.fbm(zone, { freq: 2, octaves: 3, gain: 0.5, seed: 3 });
  const fleck = tk.field();
  yield* tk.fbm(fleck, { freq: 14, octaves: 4, gain: 0.62, seed: 4 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 5 });

  // Scratches: thin bright lines, most of them along the directions things get dragged.
  const scratch = tk.field();
  for (let i = 0; i < 130; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const along = rng() < 0.7;
    const a = along ? (rng() < 0.5 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.7 : rng() * Math.PI;
    const len = (5 + rng() * rng() * 90) * k;
    tk.line(scratch, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (0.6 + rng() * 0.5) * k, 0.12 + rng() * rng() * 0.6, tk.BLEND.MAX);
  }
  // Drag marks: a pallet or a crate pulled across leaves a sheaf of parallel lines.
  for (let i = 0; i < 5; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = (rng() < 0.5 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.5;
    const len = (60 + rng() * 130) * k;
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    const lines = 4 + Math.floor(rng() * 6);
    for (let j = 0; j < lines; j++) {
      const off = (j * (1.8 + rng() * 2.2) + rng()) * k;
      const start = rng() * 0.25 * len;
      const run = len * (0.5 + rng() * 0.5);
      const sx = x + nx * off + Math.cos(a) * start;
      const sy = y + ny * off + Math.sin(a) * start;
      tk.line(scratch, sx, sy, sx + Math.cos(a) * run, sy + Math.sin(a) * run, 0.8 * k, 0.14 + rng() * 0.26, tk.BLEND.MAX);
    }
  }
  yield;
  // A few gouges deep enough to show in the relief.
  const gouge = tk.field();
  for (let i = 0; i < 5; i++) {
    const x = half + rng() * half;
    const y = rng() * S;
    const a = rng() * Math.PI;
    const len = (12 + rng() * 34) * k;
    tk.line(gouge, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (1.3 + rng() * 0.8) * k, 0.7 + rng() * 0.3, tk.BLEND.MAX);
  }
  // Countersunk screws along both long edges of every sheet, 0.5 m apart, and two at each end.
  const head = tk.field();
  const socket = tk.field();
  const inset = 11 * k;
  const screw = (x, y) => {
    tk.disc(head, x, y, 3 * k, 1, tk.BLEND.MAX, 1.2 * k);
    tk.disc(socket, x, y, 1.25 * k, 1, tk.BLEND.MAX, 0.9 * k);
  };
  for (let strip = 0; strip < 2; strip++) {
    const x0 = strip * half;
    const end = strip ? half : 0;
    for (let j = 0; j < 4; j++) {
      const y = (j + 0.5) * (S / 4);
      screw(x0 + inset, y);
      screw(x0 + half - inset, y);
    }
    for (const side of [-1, 1]) {
      screw(x0 + half * 0.3, end + side * inset);
      screw(x0 + half * 0.7, end + side * inset);
    }
  }
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const metalness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.31);
  const SHIFT2 = Math.round(S * 0.27) * S + Math.round(S * 0.63);
  const gapIn = 0.35 * k;
  const gapInv = 1 / (0.9 * k);
  const bevelInv = 1 / (3.5 * k);
  const nearInv = 1 / (30 * k);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const patRow = (y & treadMask) * treadSide;
      const seamT = rowSeamTread[y];
      const seamF = rowSeamFlat[y];
      for (let x = 0, p = y * S; x < S; x++, p++) {
        const flat = x >= half ? 1 : 0;
        const dy = flat ? seamF : seamT;
        const d = colSeam[x] < dy ? colSeam[x] : dy;
        const m = mill[p];
        const z = zone[p];
        const z2 = zone[(p + SHIFT) & wrap];
        const fl = fleck[p];
        const gr = grain[p];
        const s = sand[p] - 0.5;
        const hd = head[p];
        const so = socket[p];

        let gap = 1 - (d - gapIn) * gapInv;
        gap = gap < 0 ? 0 : gap > 1 ? 1 : gap;
        let bevel = 1 - d * bevelInv;
        bevel = bevel < 0 ? 0 : bevel;
        const pat = patRow + (x & treadMask);
        const loz = flat ? 0 : treadTop[pat] * (1 - hd);
        const foot = flat ? 0 : treadFoot[pat];

        // Worn to bare metal: lozenge tops under traffic, scratches, sheet edges, flaked mill scale.
        const sc = scratch[p] * (flat ? 1 : 0.15 + 0.85 * loz);
        const go = gouge[p];
        let traffic = 0.5 + z * 1.7 + fl * 0.5;
        traffic = traffic < 0.1 ? 0.1 : traffic > 1 ? 1 : traffic;
        const top = loz > 0.55 ? (loz - 0.55) * 2.22 : 0;
        let reach = 0.5 + fl * 1.6;
        reach = reach < 0 ? 0 : reach > 1 ? 1 : reach;
        let edge = 1 - d / ((2 + 7 * reach) * k);
        edge = edge < 0 ? 0 : edge;
        let flake = flat ? (mill[(p + SHIFT2) & wrap] - 0.2) * 9 : 0;
        flake = flake < 0 ? 0 : flake > 1 ? 1 : flake;
        let bare = top * traffic * 0.8 + sc * 0.7 + edge * 0.65 + go * 0.5 + flake * 0.11;
        bare = bare > 0.85 ? 0.85 : bare;

        // Rust blooms from the joints and wherever water stands: the feet of the lozenges.
        let near = 1 - d * nearInv;
        near = near < 0 ? 0 : near * near;
        const drive = fl * 0.85 + z2 * 0.45 + near * 0.3 + go * 0.3 + flake * 0.06 + foot * 0.06 - loz * 0.3;
        let rust = (drive - 0.5) * 6;
        rust = rust < 0 ? 0 : rust > 0.72 ? 0.72 : rust;
        let stain = (drive - 0.28) * 2.6;
        stain = stain < 0 ? 0 : stain > 1 ? 1 : stain;
        // Dirt packs into the recessed field of the tread plate, least where people walk.
        let dirt = flat ? z2 * 0.4 - m * 0.3 : (1 - loz) * (0.3 + 0.7 * foot) * (0.6 - traffic * 0.5);
        dirt = dirt < 0 ? 0 : dirt;
        bare *= 1 - rust;
        const zinc = hd * 0.85 * (1 - rust);
        const dark = gap > so * 0.9 ? gap : so * 0.9;

        // Oxidised plate: neutral and tinted, a little bluer where the mill scale is intact.
        const tone = (0.86 + m * 0.09 + gr * 0.035 + s * 0.035 - bevel * 0.04 + flake * 0.025) * 255;
        let r = tone * (1 - m * 0.03) * (1 - stain * 0.1) * (1 - dirt * 0.4);
        let g = tone * (1 - stain * 0.27) * (1 - dirt * 0.44);
        let b = tone * (1 + m * 0.03) * (1 - stain * 0.42) * (1 - dirt * 0.5);
        // Untinted layers go over the tinted plate; `tinted` keeps the plate's share of the texel.
        const tinted = (r + g + b) * (1 - rust) * (1 - bare) * (1 - zinc) * (1 - dark);
        let u = 0.5 + fleck[(p + 91) & wrap] * 1.5 + s * 0.4;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        r += (RUST_DARK[0] + (RUST_MID[0] - RUST_DARK[0]) * u - r) * rust;
        g += (RUST_DARK[1] + (RUST_MID[1] - RUST_DARK[1]) * u - g) * rust;
        b += (RUST_DARK[2] + (RUST_MID[2] - RUST_DARK[2]) * u - b) * rust;
        const lum = 1 + s * 0.12 + gr * 0.1;
        r += (BARE[0] * lum - r) * bare;
        g += (BARE[1] * lum - g) * bare;
        b += (BARE[2] * lum - b) * bare;
        r += (ZINC[0] - r) * zinc;
        g += (ZINC[1] - g) * zinc;
        b += (ZINC[2] - b) * zinc;
        r += (JOINT[0] - r) * dark;
        g += (JOINT[1] - g) * dark;
        b += (JOINT[2] - b) * dark;
        const o = p * 4;
        albedo[o] = r;
        albedo[o + 1] = g;
        albedo[o + 2] = b;
        albedo[o + 3] = (tinted / (r + g + b)) * 255;

        // Sheets are never quite flat: a slow buckle shows in the reflections.
        const rim = hd * (1 - hd) * 4;
        height[p] = 0.3 + loz * 0.5 + z * 0.28 + m * 0.012 + s * 0.006 - bevel * bevel * 0.1 - gap * 0.3
          - sc * 0.025 - go * 0.09 - flake * 0.012 + rust * (0.012 + fl * 0.03) - rim * 0.05 - so * 0.14;
        let rough = 0.5 + m * 0.14 - gr * 0.16 + s * 0.05 + dirt * 0.32 + stain * 0.18;
        rough += (0.94 - rough) * rust;
        rough += (0.27 + s * 0.1 - gr * 0.08 - rough) * (bare > zinc ? bare : zinc * 0.6);
        rough += (0.9 - rough) * dark;
        roughness[p] = rough > 1 ? 1 : rough < 0.16 ? 0.16 : rough;
        let metal = (0.8 + m * 0.16) * (1 - dirt * 0.7) * (1 - stain * 0.35);
        metal += (1 - metal) * (bare > zinc ? bare : zinc);
        metal *= (1 - rust) * (1 - dark * 0.7);
        metalness[p] = metal > 1 ? 1 : metal;
      }
    }
  }, 60);

  return { albedo, height, roughness, metalness };
}
