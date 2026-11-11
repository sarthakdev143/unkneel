// Tyre tread, moulded: the tread runs along u in bands 250 mm wide (four tyres
// stacked per metre of v). Each band is a truck pattern: two rows of shoulder
// lugs cut by slanted lateral grooves, two centre ribs with diagonal sipes,
// three zig-zag circumferential grooves 9 mm deep, and a rounded shoulder
// that drops into the dark crevice between one tyre and the next. Used rubber:
// the lug faces are scuffed smooth, the edges nicked, and pale dust has
// settled in every groove and drifted over the faces.
//
// Tint mask: the rubber takes the tint; the dust keeps its own colour, which
// is what makes a near-black tyre readable at all.

export const meta = {
  tile: 1, // 512 px over 1 m on high: a 12 mm groove is 6 texels
  res: 0.5,
  depth: 0.009,
  normalStrength: 1.15,
  ao: 1.5,
  aoRadius: 0.01,
  impact: 0x2b2a28,
};

/** Tread bands (tyres) per tile along v, and tread pitches per tile along u. */
const BANDS = 4;
const PITCHES = 16;
const DUST = [132, 122, 106];

const smooth = (a, b, x) => {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
};
/** Triangle wave -1..1 with period 1. */
const tri = (x) => {
  const f = x - Math.floor(x);
  return f < 0.5 ? f * 4 - 1 : 3 - f * 4;
};

/**
 * One period of the moulded pattern: `pw` x `ph` texels (one tread pitch by one band).
 * top = lug height 0..1, groove = 1 in the deep grooves, crevice = 1 between two tyres, sipe = the thin cuts.
 * All positions below are in units of the 512 layout (pitch 32, band 128).
 */
function treadPattern(pw, ph) {
  const top = new Float32Array(pw * ph);
  const groove = new Float32Array(pw * ph);
  const sipe = new Float32Array(pw * ph);
  const gap = new Float32Array(pw * ph);
  const u = 32 / pw; // layout units per texel
  for (let y = 0; y < ph; y++) {
    const t = (y + 0.5) * u; // 0..128 across the band
    for (let x = 0; x < pw; x++) {
      const s = (x + 0.5) * u; // 0..32 along the pitch
      // Three circumferential grooves, each a zig-zag with its own phase.
      const d1 = Math.abs(t - (39 + 2.6 * tri(s / 32)));
      const d2 = Math.abs(t - (64 + 2.6 * tri(s / 32 + 0.5)));
      const d3 = Math.abs(t - (89 + 2.6 * tri(s / 32 + 0.25)));
      const dc = Math.min(d1, d2, d3);
      let cut = 1 - smooth(2.2, 4.2, dc);
      // Lateral grooves cut the shoulders into lugs: slanted, the two sides half a pitch apart.
      let lateral = 0;
      if (t < 39) lateral = 1 - smooth(1.8, 3.6, Math.abs(tri((s + (t - 39) * 0.3) / 32) + 1) * 8);
      else if (t > 89) lateral = 1 - smooth(1.8, 3.6, Math.abs(tri((s + (t - 89) * 0.3) / 32 + 0.5) + 1) * 8);
      cut = Math.max(cut, lateral);
      // The shoulder rounds off into the crevice between two tyres.
      const edge = Math.min(t, 128 - t);
      const shoulder = smooth(3.5, 11, edge);
      const crevice = 1 - smooth(2, 5.5, edge);
      // Sipes: thin diagonal cuts across the centre ribs, two per pitch.
      let cutS = 0;
      if (t > 43.5 && t < 84.5 && dc > 5.2) cutS = 1 - smooth(0.35, 1.1, Math.abs(tri((s + (t - 64) * 0.7) / 16) + 1) * 4);
      const o = y * pw + x;
      top[o] = shoulder * (1 - cut);
      groove[o] = cut * shoulder;
      gap[o] = crevice;
      sipe[o] = cutS * (1 - cut);
    }
  }
  return { top, groove, sipe, crevice: gap };
}

export function* generate(tk) {
  const S = tk.size;
  const N = S * S;
  const wrap = N - 1;
  const k = S / 512; // marks below are sized for the 512 layout
  const rng = tk.rng(1);
  // One pitch by one band of the pattern; both are powers of two at every texture size.
  const pw = Math.max(1, S / PITCHES);
  const ph = Math.max(1, S / BANDS);
  const pattern = treadPattern(pw, ph);
  const patTop = pattern.top;
  const patGroove = pattern.groove;
  const patSipe = pattern.sipe;
  const patCrevice = pattern.crevice;

  const cloud = tk.field();
  yield* tk.fbm(cloud, { freq: 4, octaves: 4, gain: 0.55, seed: 1 });
  const drift = tk.field();
  yield* tk.fbm(drift, { freq: 9, freqY: 18, octaves: 4, gain: 0.6, seed: 2 });
  const sand = tk.field();
  yield* tk.white(sand, { seed: 3 });
  const grit = tk.field();
  yield* tk.blur(grit, sand, 1.1 * k, 1);

  // Nicks and cuts in the lug faces, and stones wedged in the grooves.
  const nick = tk.field();
  for (let i = 0; i < 90; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * Math.PI;
    const len = (2 + rng() * rng() * 14) * k;
    tk.line(nick, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, (0.8 + rng() * 0.9) * k, 0.4 + rng() * 0.6, tk.BLEND.MAX);
  }
  for (let i = 0; i < 60; i++) tk.disc(nick, rng() * S, rng() * S, (0.8 + rng() * 1.6) * k, 0.5 + rng() * 0.5, tk.BLEND.MAX, 1.2 * k);
  const stone = tk.field();
  for (let i = 0; i < 110; i++) tk.disc(stone, rng() * S, rng() * S, (1 + rng() * 1.5) * k, 0.6 + rng() * 0.4, tk.BLEND.MAX, 1.3 * k);
  yield;

  const albedo = tk.rgba();
  const height = tk.field();
  const roughness = tk.field();
  const SHIFT = (S >> 1) * S + Math.round(S * 0.33);
  yield* tk.bands((y0, y1) => {
    for (let y = y0; y < y1; y++) {
      const patRow = (y & (ph - 1)) * pw;
      for (let x = 0, p = y * S; x < S; x++, p++) {
        const o = patRow + (x & (pw - 1));
        const tp = patTop[o];
        const gv = patGroove[o];
        const cv = patCrevice[o];
        const c = cloud[p];
        const c2 = cloud[(p + SHIFT) & wrap];
        const dr = drift[p];
        const s = sand[p] - 0.5;
        const gr = grit[p] - 0.5;
        const nk = nick[p] * tp;
        const sp = patSipe[o] > nk ? patSipe[o] : nk;
        // A stone only stays where a groove holds it.
        const st = stone[p] * gv * (1 - tp);

        // Wear: the lug faces are polished in patches, wherever the tyre ran longest.
        let wear = (0.45 + c * 1.5 + dr * 0.5) * tp;
        wear = wear < 0 ? 0 : wear > 1 ? 1 : wear;
        // Dust: deep in every groove, thinner in the sipes, and in drifts over the faces.
        let lying = (c2 * 0.8 + dr * 0.55 - 0.06) * tp;
        lying = lying < 0 ? 0 : lying > 0.16 ? 0.16 : lying;
        let dust = gv * (0.24 + c2 * 0.3 + dr * 0.25 + gr * 0.45) + sp * 0.16 + lying * (0.5 + gr * 1.3) + st * 0.5 + cv * 0.06;
        dust = dust < 0 ? 0 : dust > 0.55 ? 0.55 : dust;

        // Rubber: neutral and tinted; the grooves sit in their own shadow.
        const tone = (0.87 + c * 0.07 + gr * 0.1 + s * 0.04 + wear * 0.05 - gv * 0.16 - cv * 0.45 - sp * 0.22) * 255;
        let r = tone;
        let g = tone;
        let b = tone * (1 + wear * 0.015);
        const tinted = (r + g + b) * (1 - dust);
        const dt = 0.86 + dr * 0.25 + gr * 0.35 + st * 0.25;
        r += (DUST[0] * dt - r) * dust;
        g += (DUST[1] * dt - g) * dust;
        b += (DUST[2] * dt - b) * dust;
        const q = p * 4;
        albedo[q] = r;
        albedo[q + 1] = g;
        albedo[q + 2] = b;
        albedo[q + 3] = (tinted / (r + g + b)) * 255;

        height[p] = tp * (0.92 + gr * 0.035 - wear * 0.03) + 0.04 - sp * 0.3 * tp + st * 0.3 + gv * dust * 0.12 + s * 0.008;
        const rough = 0.84 + gr * 0.1 + s * 0.05 - wear * 0.2 + (gv + cv) * 0.06 + dust * 0.28;
        roughness[p] = rough > 1 ? 1 : rough < 0.5 ? 0.5 : rough;
      }
    }
  }, 30);

  return { albedo, height, roughness };
}
