// Detail packs shared by the finishes (gunmetal, polymer, fabric, …). A pack
// is a small tileable texture pair projected onto models in object space:
//   normal  RG8    micro relief
//   mask    RGBA8  R = albedo variation (0.75 = none), G = relative roughness
//                  (mean about 0.8), B = wear noise (worn where it exceeds the
//                  finish's threshold; peaks are scratches and scuffs), A = 255
// `tile` is the real size one repeat was designed for, in metres; it sets the
// physical strength of the normal map.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Threads between two heavy ripstop threads (the weave has size / 8 threads a tile: 32 at 256 px). */
const RIPSTOP = 4;

/** Fine blasted / machined metal with hairline scratches, dings and handling smudges. */
function* metal(tk) {
  const S = tk.size;
  const rng = tk.rng(11);
  const grain = tk.field();
  yield* tk.white(grain, { seed: 1 });
  yield* tk.blur(grain, grain, 1, 1);
  const flow = tk.field();
  yield* tk.fbm(flow, { freq: 3, freqY: 9, octaves: 4, seed: 2 });
  const marks = tk.field();
  for (let i = 0; i < 110; i++) {
    const x = rng() * S;
    const y = rng() * S;
    // Most scratches follow the long axis of the part; some go anywhere.
    const a = rng() < 0.65 ? (rng() - 0.5) * 0.5 : rng() * Math.PI;
    const len = S * (0.04 + rng() * rng() * 0.45);
    tk.line(marks, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.7 + rng() * 0.9, 0.3 + rng() * 0.7, tk.BLEND.MAX);
  }
  for (let i = 0; i < 46; i++) tk.disc(marks, rng() * S, rng() * S, 0.8 + rng() * 2.2, 0.4 + rng() * 0.5, tk.BLEND.MAX, 1.5);
  yield;
  const smudge = tk.field();
  yield* tk.fbm(smudge, { freq: 3, octaves: 3, seed: 3 });
  const wearNoise = tk.field();
  yield* tk.fbm(wearNoise, { freq: 6, octaves: 5, gain: 0.6, seed: 4 });
  const height = tk.field();
  const rough = tk.field();
  const tone = tk.field();
  const wear = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const g = grain[p] - 0.5;
      const m = marks[p];
      const sm = tk.smoothstep(0.08, 0.4, smudge[p]);
      height[p] = 0.5 + g * 0.5 + flow[p] * 0.2 - m * 0.45;
      rough[p] = clamp01(0.8 + g * 0.16 + flow[p] * 0.08 - sm * 0.2 + m * 0.16);
      tone[p] = clamp01(0.75 + flow[p] * 0.07 + g * 0.06 + m * 0.2 - sm * 0.04);
      wear[p] = clamp01(0.48 + wearNoise[p] * 0.6 + m * 0.5);
    }
  }, 10);
  return { height, rough, tone, wear };
}

/** Moulded polymer: pebbled stipple, handling polish, scuffs. */
function* polymer(tk) {
  const S = tk.size;
  const rng = tk.rng(12);
  const f1 = tk.field();
  yield* tk.worley({ f1 }, { cells: Math.round(S / 4.5), jitter: 1, seed: 1 });
  const soft = tk.field();
  yield* tk.fbm(soft, { freq: 5, octaves: 4, seed: 2 });
  const smudge = tk.field();
  yield* tk.fbm(smudge, { freq: 3, octaves: 3, seed: 3 });
  const wearNoise = tk.field();
  yield* tk.fbm(wearNoise, { freq: 6, octaves: 5, gain: 0.6, seed: 4 });
  const marks = tk.field();
  for (let i = 0; i < 40; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * Math.PI;
    const len = S * (0.03 + rng() * 0.2);
    tk.line(marks, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 1 + rng() * 1.5, 0.3 + rng() * 0.6, tk.BLEND.MAX);
  }
  yield;
  const height = tk.field();
  const rough = tk.field();
  const tone = tk.field();
  const wear = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const dome = 1 - clamp01(f1[p] * 1.9);
      const sm = tk.smoothstep(0.05, 0.4, smudge[p]);
      const m = marks[p];
      height[p] = 0.25 + dome * 0.6 + soft[p] * 0.12 - m * 0.2;
      rough[p] = clamp01(0.82 + (dome - 0.5) * 0.14 + soft[p] * 0.08 - sm * 0.22 - m * 0.15);
      tone[p] = clamp01(0.75 + (dome - 0.5) * 0.1 + soft[p] * 0.05 + m * 0.18);
      wear[p] = clamp01(0.46 + wearNoise[p] * 0.6 + m * 0.5);
    }
  }, 10);
  return { height, rough, tone, wear };
}

/**
 * Ripstop cloth: a plain weave (every thread over one and under one, with slubs and fuzz) with a
 * heavier doubled thread every RIPSTOP threads each way, the grid a combat uniform is woven with.
 */
function* weave(tk) {
  const S = tk.size;
  const threads = S / 8;
  const pitch = S / threads;
  const fuzz = tk.field();
  yield* tk.white(fuzz, { seed: 1 });
  yield* tk.blur(fuzz, fuzz, 1, 1);
  const slub = tk.field();
  yield* tk.fbm(slub, { freq: 4, freqY: 24, octaves: 3, seed: 2 });
  const wearNoise = tk.field();
  yield* tk.fbm(wearNoise, { freq: 5, octaves: 5, gain: 0.6, seed: 3 });
  const height = tk.field();
  const rough = tk.field();
  const tone = tk.field();
  const wear = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const ty = (y + 0.5) / pitch;
      const j = Math.floor(ty);
      const fy = ty - j;
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const tx = (x + 0.5) / pitch;
        const i = Math.floor(tx);
        const fx = tx - i;
        const warpOver = ((i + j) & 1) === 0;
        // The visible thread: round across its width, arched along its length.
        const across = Math.sin(Math.PI * (warpOver ? fx : fy));
        const along = Math.sin(Math.PI * (warpOver ? fy : fx));
        const body = across * (0.55 + 0.45 * along);
        const yarn = tk.hash(warpOver ? i : 7919, warpOver ? 7919 : j, 5) - 0.5;
        const twist = Math.sin((fx + (warpOver ? fy : -fy)) * Math.PI * 4) * 0.06;
        const f = fuzz[p] - 0.5;
        // The ripstop grid: the thread on top here is one of the heavy ones (tileable: threads % RIPSTOP = 0).
        const rip = (warpOver ? i : j) % RIPSTOP === 0 ? body : 0;
        height[p] = clamp01(0.1 + body * 0.78 + twist + f * 0.2 + slub[p] * 0.08 + rip * 0.2);
        rough[p] = clamp01(0.86 + f * 0.1 - body * 0.06 - rip * 0.05);
        tone[p] = clamp01(0.5 + body * 0.36 + yarn * 0.1 + f * 0.08 + slub[p] * 0.05 + rip * 0.1);
        wear[p] = clamp01(0.46 + wearNoise[p] * 0.62 + body * 0.1);
      }
    }
  }, 26);
  return { height, rough, tone, wear };
}

/** Grained hide: irregular plates between fine creases. Also carries skin at a finer scale. */
function* leather(tk) {
  const S = tk.size;
  const edge = tk.field();
  const id = tk.field();
  yield* tk.worley({ edge, id }, { cells: Math.round(S / 11), jitter: 1, seed: 1 });
  const fine = tk.field();
  yield* tk.worley({ edge: fine }, { cells: Math.round(S / 4), jitter: 1, seed: 2 });
  const soft = tk.field();
  yield* tk.fbm(soft, { freq: 4, octaves: 5, seed: 3 });
  const wearNoise = tk.field();
  yield* tk.fbm(wearNoise, { freq: 5, octaves: 5, gain: 0.6, seed: 4 });
  const height = tk.field();
  const rough = tk.field();
  const tone = tk.field();
  const wear = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const plate = tk.smoothstep(0.0, 0.16, edge[p]);
      const pore = tk.smoothstep(0.0, 0.2, fine[p]);
      const s = soft[p];
      height[p] = clamp01(0.12 + plate * (0.55 + id[p] * 0.15) + pore * 0.14 + s * 0.12);
      rough[p] = clamp01(0.8 + (1 - plate) * 0.14 - s * 0.14 + (id[p] - 0.5) * 0.08);
      tone[p] = clamp01(0.6 + plate * 0.17 + pore * 0.04 + (id[p] - 0.5) * 0.08 + s * 0.06);
      wear[p] = clamp01(0.46 + wearNoise[p] * 0.62 + plate * 0.08);
    }
  }, 10);
  return { height, rough, tone, wear };
}

/** Oiled hardwood: growth bands and open pores running along u. */
function* wood(tk) {
  const S = tk.size;
  const bend = tk.field();
  yield* tk.fbm(bend, { freq: 1, freqY: 5, octaves: 4, seed: 1 });
  const pores = tk.field();
  yield* tk.fbm(pores, { freq: 6, freqY: 128, octaves: 2, gain: 0.6, seed: 2, mode: 'ridged' });
  const streak = tk.field();
  yield* tk.fbm(streak, { freq: 2, freqY: 28, octaves: 4, seed: 3 });
  const wearNoise = tk.field();
  yield* tk.fbm(wearNoise, { freq: 5, octaves: 5, gain: 0.6, seed: 4 });
  const height = tk.field();
  const rough = tk.field();
  const tone = tk.field();
  const wear = tk.field();
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        const ring = Math.sin(((y + 0.5) / S) * 11 * Math.PI * 2 + bend[p] * 9);
        const band = ring * 0.5 + 0.5;
        const pore = clamp01((pores[p] - 0.62) * 3.2);
        height[p] = clamp01(0.62 + band * 0.1 - pore * 0.5 + streak[p] * 0.08);
        rough[p] = clamp01(0.78 + pore * 0.2 - band * 0.06 + streak[p] * 0.06);
        tone[p] = clamp01(0.74 + (band - 0.5) * 0.3 + streak[p] * 0.22 - pore * 0.3);
        wear[p] = clamp01(0.46 + wearNoise[p] * 0.62);
      }
    }
  }, 16);
  return { height, rough, tone, wear };
}

/**
 * Foliage card (not a detail pack): an RGBA albedo whose alpha cuts leaf
 * shapes out of a quad. Leaves fan out from the bottom centre; the lower edge
 * is dense so a card planted in the ground has no floating gap.
 */
function* leafCard(tk) {
  const S = tk.size;
  const rng = tk.rng(13);
  const cover = tk.field();
  const shade = tk.field();
  const leaves = 190;
  for (let i = 0; i < leaves; i++) {
    // Later leaves sit on top and are brighter, like the sunlit outside of a shrub.
    const t = i / leaves;
    const spread = (rng() - 0.5) * 2;
    const reach = 0.12 + rng() * 0.74;
    const baseX = 0.5 + spread * 0.16;
    const lean = spread * (0.5 + rng() * 0.6);
    const len = S * (0.045 + rng() * 0.045);
    const angle = Math.PI / 2 - lean + (rng() - 0.5) * 1.1;
    // A card does not tile: keep every leaf inside it (drawing wraps at the edges).
    const cx = Math.min(S - len - 2, Math.max(len + 2, (baseX + Math.sin(lean) * reach * 0.55) * S));
    const cy = Math.min(S - len - 2, Math.max(len * 0.4, (0.04 + Math.cos(lean) * reach * 0.86) * S));
    const wid = len * (0.3 + rng() * 0.16);
    const value = 0.55 + t * 0.3 + rng() * 0.15;
    tk.ellipse(cover, cx, cy, len, wid, angle, 1, tk.BLEND.MAX, 0.25);
    tk.ellipse(shade, cx, cy, len, wid, angle, value, tk.BLEND.MIX, 0.25);
    // Midrib.
    tk.line(shade, cx - Math.cos(angle) * len * 0.9, cy - Math.sin(angle) * len * 0.9, cx + Math.cos(angle) * len * 0.9, cy + Math.sin(angle) * len * 0.9, 1.2, value * 0.78, tk.BLEND.MIX);
    if ((i & 15) === 15) yield;
  }
  // Stems near the root.
  for (let i = 0; i < 14; i++) {
    const lean = (rng() - 0.5) * 1.6;
    const len = S * (0.2 + rng() * 0.35);
    const x0 = (0.5 + (rng() - 0.5) * 0.2) * S;
    tk.line(cover, x0, 0, x0 + Math.sin(lean) * len, Math.cos(lean) * len, 2.2, 1, tk.BLEND.MAX);
    tk.line(shade, x0, 0, x0 + Math.sin(lean) * len, Math.cos(lean) * len, 2.2, 0.5, tk.BLEND.MAX);
  }
  yield;
  const vary = tk.field();
  yield* tk.fbm(vary, { freq: 6, octaves: 4, seed: 2 });
  const albedo = tk.rgba();
  yield* tk.bands((y0, y1) => {
    for (let p = y0 * S, end = y1 * S; p < end; p++) {
      const o = p * 4;
      const v = clamp01(shade[p] + vary[p] * 0.1);
      // A touch of yellow in the brightest leaves, kept near neutral for the tint.
      albedo[o] = (v * 0.98 + 0.02) * 255;
      albedo[o + 1] = v * 255;
      albedo[o + 2] = v * 0.86 * 255;
      albedo[o + 3] = cover[p] > 0.5 ? 255 : 0;
    }
  }, 6);
  return { albedo };
}

/** @type {Record<string, {tile: number, depth: number, strength: number, generate: (tk: any) => Generator}>} */
export const FINISH_PACKS = {
  metal: { tile: 0.2, depth: 0.00004, strength: 1, generate: metal },
  polymer: { tile: 0.1, depth: 0.00012, strength: 1, generate: polymer },
  weave: { tile: 0.064, depth: 0.00045, strength: 1, generate: weave },
  leather: { tile: 0.12, depth: 0.0003, strength: 1, generate: leather },
  wood: { tile: 0.3, depth: 0.00025, strength: 1, generate: wood },
  leafcard: { tile: 0.6, depth: 0, strength: 0, generate: leafCard },
};
