// Signal analysis for the viewer preview, the dev harness and the unit tests:
// FFT, spectrogram and a handful of scalar metrics. Pure JavaScript.

const TAU = Math.PI * 2;

/** In-place radix-2 FFT on separate real / imaginary arrays (length a power of two). */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -TAU / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/**
 * Short-time power spectrogram with a Hann window.
 * @param {Float32Array} x
 * @param {{size?: number, hop?: number}} [o]
 * @returns {{frames: Float32Array[], size: number, hop: number, bins: number}} power per bin (linear)
 */
export function spectrogram(x, o = {}) {
  const size = o.size || 1024;
  const hop = o.hop || size >> 2;
  const bins = size >> 1;
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((TAU * i) / (size - 1));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const frames = [];
  // Pad half a window either side so the onset sits inside the first frames.
  for (let start = -(size >> 1); start < x.length; start += hop) {
    for (let i = 0; i < size; i++) {
      const k = start + i;
      re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const f = new Float32Array(bins);
    for (let i = 0; i < bins; i++) f[i] = (re[i] * re[i] + im[i] * im[i]) / (size * size * 0.375);
    frames.push(f);
  }
  return { frames, size, hop, bins };
}

/**
 * Long-term average power spectrum of `x` (Welch).
 * @returns {{power: Float64Array, binHz: number}}
 */
export function averageSpectrum(x, sr, size = 2048) {
  const sg = spectrogram(x, { size, hop: size >> 1 });
  const power = new Float64Array(sg.bins);
  for (const f of sg.frames) for (let i = 0; i < sg.bins; i++) power[i] += f[i];
  for (let i = 0; i < sg.bins; i++) power[i] /= Math.max(1, sg.frames.length);
  return { power, binHz: sr / size };
}

/** Fraction of the spectral energy inside [lo, hi) Hz. */
export function bandShare(spec, lo, hi) {
  let total = 0;
  let band = 0;
  for (let i = 1; i < spec.power.length; i++) {
    const f = i * spec.binHz;
    total += spec.power[i];
    if (f >= lo && f < hi) band += spec.power[i];
  }
  return total > 0 ? band / total : 0;
}

/** Spectral centroid in Hz. */
export function centroid(spec) {
  let num = 0;
  let den = 0;
  for (let i = 1; i < spec.power.length; i++) {
    num += i * spec.binHz * spec.power[i];
    den += spec.power[i];
  }
  return den > 0 ? num / den : 0;
}

/** Spectral flatness 0 (pure tone) .. 1 (white noise) between lo and hi Hz. */
export function flatness(spec, lo = 100, hi = 12000) {
  let logSum = 0;
  let sum = 0;
  let n = 0;
  for (let i = 1; i < spec.power.length; i++) {
    const f = i * spec.binHz;
    if (f < lo || f >= hi) continue;
    const p = spec.power[i] + 1e-20;
    logSum += Math.log(p);
    sum += p;
    n++;
  }
  return n > 0 && sum > 0 ? Math.exp(logSum / n) / (sum / n) : 0;
}

/**
 * Scalar description of one channel.
 * @returns {{duration:number, peak:number, peakDb:number, rmsDb:number, attackMs:number, peakAtMs:number,
 *   t20Ms:number, t40Ms:number, centroidHz:number, flatness:number, share:{sub:number, low:number, mid:number, high:number, air:number}}}
 */
export function describe(x, sr) {
  let pk = 0;
  let pkAt = 0;
  let sq = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    sq += a * a;
    if (a > pk) {
      pk = a;
      pkAt = i;
    }
  }
  // attack: first sample above 10% of the peak -> the first above 90%
  let a10 = 0;
  let a90 = pkAt;
  for (let i = 0; i <= pkAt; i++) {
    if (Math.abs(x[i]) >= pk * 0.1) {
      a10 = i;
      break;
    }
  }
  for (let i = a10; i <= pkAt; i++) {
    if (Math.abs(x[i]) >= pk * 0.9) {
      a90 = i;
      break;
    }
  }
  // decay: time after the peak at which a 5 ms RMS envelope has fallen 20 / 40 dB
  const win = Math.max(1, Math.floor(sr * 0.005));
  let t20 = -1;
  let t40 = -1;
  let ref = 0;
  for (let i = Math.max(0, pkAt - win); i < Math.min(x.length, pkAt + win); i++) ref += x[i] * x[i];
  ref = Math.sqrt(ref / (2 * win));
  for (let start = pkAt; start + win <= x.length; start += win) {
    let s = 0;
    for (let i = start; i < start + win; i++) s += x[i] * x[i];
    const e = Math.sqrt(s / win);
    if (t20 < 0 && e < ref * 0.1) t20 = ((start - pkAt) / sr) * 1000;
    if (t40 < 0 && e < ref * 0.01) {
      t40 = ((start - pkAt) / sr) * 1000;
      break;
    }
  }
  const spec = averageSpectrum(x, sr);
  const dur = x.length / sr;
  return {
    duration: dur,
    peak: pk,
    peakDb: 20 * Math.log10(Math.max(pk, 1e-9)),
    rmsDb: 20 * Math.log10(Math.max(Math.sqrt(sq / Math.max(1, x.length)), 1e-9)),
    attackMs: ((a90 - a10) / sr) * 1000,
    peakAtMs: (pkAt / sr) * 1000,
    t20Ms: t20 < 0 ? dur * 1000 : t20,
    t40Ms: t40 < 0 ? dur * 1000 : t40,
    centroidHz: centroid(spec),
    flatness: flatness(spec),
    share: {
      sub: bandShare(spec, 0, 120),
      low: bandShare(spec, 120, 500),
      mid: bandShare(spec, 500, 2000),
      high: bandShare(spec, 2000, 8000),
      air: bandShare(spec, 8000, sr / 2),
    },
  };
}

/** Mono mix-down of a rendered sound. */
export function toMono(r) {
  if (r.channels.length === 1) return r.channels[0];
  const n = r.channels[0].length;
  const m = new Float32Array(n);
  for (const c of r.channels) for (let i = 0; i < n; i++) m[i] += c[i] / r.channels.length;
  return m;
}
