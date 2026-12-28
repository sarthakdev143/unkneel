// The recorded-sound pipeline: builds every recipe of recipes.mjs from the downloaded sources,
// normalises it, encodes it (Opus in WebM, an MP3 fallback) into client/public/audio/, and writes
// the table the game loads them from (client/src/audio/sampleFiles.js) and the licence list
// (client/public/audio/LICENSES.md).
//
//   node tools/sfx/build.mjs --sources <dir> [--wav <dir>] [--only id,id | --group world] [--dry]
//
// <dir> holds the downloads named in sources.mjs. It stays outside the repo: downloads are
// untrusted data; only the processed outputs are committed. Needs ffmpeg with libopus and
// libmp3lame. The output is deterministic for the same sources.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { buildCatalogue } from '../../client/src/audio/synth/catalogue.js';
import { SOURCES } from './sources.mjs';
import { RECIPES, REFERENCE_LUFS } from './recipes.mjs';
import { describe } from '../../client/src/audio/synth/analysis.js';
import { biquad } from '../../client/src/audio/synth/dsp.js';
import { CATEGORY, OCCLUSION_GAIN, OCCLUSION_HZ, distanceGain, airAbsorptionHz } from '../../client/src/audio/mix.js';

/** The voice's low-pass Q (graph.js: 0.5, which a Web Audio low-pass reads in dB), as a plain Q. */
const VOICE_LP_Q = 10 ** (0.5 / 20);
import { SR, decode, encode, writeWav, momentaryMax, meanLoudness, toLoudness, toMeanLoudness, padLoop, resample, peakOf } from './lib.mjs';
import { flag } from '../lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'client', 'public', 'audio');
const TABLE = join(ROOT, 'client', 'src', 'audio', 'sampleFiles.js');
/** What the build measured of each file (tools-side: the game never loads it). */
const MEASURED = join(ROOT, 'tools', 'sfx', 'measured.json');
/** Sample peak of every file: -1 dBFS, which leaves room for the lossy codecs' overshoot. */
const CEILING = 0.89;
/** A decoded Opus or MP3 file of a group stays under -0.3 dBFS (CONTRACT 9.11): the codecs overshoot a little. */
const DECODED_MAX = 0.966;
/** Silence before every file's content (endOnZero). */
const PRE_PAD = 0.003;
/** Groups of recipes (recipe.group), each its own block in the table and in the licence list. */
const GROUPS = {
  world: { tag: 'rec-world', title: 'the world, impacts, body and ambience (tools/sfx/world.mjs)', heading: 'The world, impacts, body and ambience (rec-world)' },
  graveyard: { tag: 'graveyard', title: 'the baked Graveyard cues (tools/sfx/graveyard.mjs)', heading: 'Graveyard cues' },
};

const args = process.argv.slice(2);
const SRC = flag(args, 'sources', null);
const WAV = flag(args, 'wav', null);
/** --dry: build and measure only (no encoding, no table, no licence file). */
const DRY = args.includes('--dry');
if (!SRC) {
  console.error('usage: node tools/sfx/build.mjs --sources <dir> [--wav <dir>] [--only id,id] [--dry]');
  process.exit(2);
}

// ------------------------------------------------------------------ helpers --
const cache = new Map();
function load(key, channels) {
  const k = `${key}/${channels}`;
  if (!cache.has(k)) {
    const s = SOURCES[key];
    if (!s) throw new Error(`unknown source ${key}`);
    cache.set(k, decode(join(SRC, s.file), channels));
  }
  return cache.get(k);
}
const sec = (s) => Math.round(s * SR);

const h = {
  sec,
  ms: (m) => Math.round((m / 1000) * SR),
  mono: (key) => load(key, 1)[0],
  stereo: (key) => load(key, 2),
  /** A copy of `x` from `preMs` before sample `on`, `len` seconds after it. */
  take: (x, on, preMs, len) => x.slice(Math.max(0, on - Math.round((preMs / 1000) * SR)), on + sec(len)),
  /** First sample at `frac` of the loudest sample between `from` and `to` seconds. */
  onset(x, from, to, frac = 0.25) {
    const a = Math.max(0, sec(from));
    const b = Math.min(x.length, sec(to));
    let p = 0;
    for (let i = a; i < b; i++) p = Math.max(p, Math.abs(x[i]));
    for (let i = a; i < b; i++) if (Math.abs(x[i]) >= p * frac) return i;
    return a;
  },
  /** Sample index of the loudest 20 ms between two times. */
  loudestAt(x, from, to) {
    let best = sec(from);
    let bestE = -1;
    const w = sec(0.02);
    for (let i = sec(from); i + w < Math.min(x.length, sec(to)); i += sec(0.005)) {
      let e = 0;
      for (let k = i; k < i + w; k++) e += x[k] * x[k];
      if (e > bestE) {
        bestE = e;
        best = i;
      }
    }
    return best;
  },
  /**
   * A round from inside a burst, cut 1 ms before its onset, whose next `splice` seconds are its
   * own; then, over 8 ms, the free tail of the burst's last round at the same age, level-matched.
   */
  splice(x, onset, tailOnset, splice, len) {
    const pre = sec(0.001);
    const n = sec(len);
    const y = new Float32Array(n);
    const sp = pre + sec(splice);
    const xf = sec(0.008);
    const rmsAt = (s) => {
      let e = 0;
      for (let k = s - sec(0.004); k < s + sec(0.004); k++) e += x[k] * x[k];
      return Math.sqrt(e);
    };
    const g = rmsAt(onset + sec(splice)) / Math.max(1e-6, rmsAt(tailOnset + sec(splice)));
    for (let i = 0; i < n; i++) {
      const a = x[onset - pre + i] || 0;
      const b = (x[tailOnset - pre + i] || 0) * g;
      const t = Math.min(1, Math.max(0, (i - sp) / xf));
      y[i] = a * (1 - t) + b * t;
    }
    return y;
  },
  /** In place: a fade in over `pre`, full level for `hold`, then an exponential fall with `tau`. */
  envelope(y, { pre = 0.001, hold = 0.05, tau = 0.1 }) {
    const pn = Math.max(1, sec(pre));
    for (let i = 0; i < Math.min(pn, y.length); i++) y[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / pn);
    const k = Math.exp(-1 / (tau * SR));
    let g = 1;
    for (let i = pn + sec(hold); i < y.length; i++) {
      g *= k;
      y[i] *= g;
    }
    return y;
  },
  fadeIn(y, s) {
    const n = Math.min(y.length, sec(s));
    for (let i = 0; i < n; i++) y[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
    return y;
  },
  fadeOut(y, s) {
    const n = Math.min(y.length, sec(s));
    for (let i = 0; i < n; i++) y[y.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
    return y;
  },
  /** Mix `src` into a copy of `dst` (grown as needed) at `at` seconds. */
  mix(dst, src, gain = 1, at = 0) {
    const o = sec(at);
    const out = new Float32Array(Math.max(dst.length, o + src.length));
    out.set(dst);
    for (let i = 0; i < src.length; i++) out[o + i] += src[i] * gain;
    return out;
  },
  mixInPlace(dst, src, gain = 1) {
    for (let i = 0; i < Math.min(dst.length, src.length); i++) dst[i] += src[i] * gain;
    return dst;
  },
  peak: (y) => peakOf([y]),
  scaleTo(y, p) {
    const k = p / Math.max(1e-9, peakOf([y]));
    for (let i = 0; i < y.length; i++) y[i] *= k;
    return y;
  },
  norm(y) {
    return h.scaleTo(y, 1);
  },
  resample,
  pad(y, s) {
    const out = new Float32Array(y.length + sec(s));
    out.set(y);
    return out;
  },
  /** Cut what falls below `db` (relative to the peak) for good, with a 10 ms fade. */
  trimQuiet(y, db) {
    const thr = peakOf([y]) * Math.pow(10, db / 20);
    let last = y.length - 1;
    while (last > 0 && Math.abs(y[last]) < thr) last--;
    return h.fadeOut(y.slice(0, Math.min(y.length, last + sec(0.01))), 0.01);
  },
  /**
   * Clean ends: the first half millisecond fades in from zero and the last 15 ms (a third of a
   * very short sound) fade out to exactly zero, so no file starts or stops on a step; then 3 ms of
   * silence before (the lossy codecs smear a transient a little ahead of itself: into silence, not
   * onto the first sample) and 10 ms after (their ringing dies inside the file).
   */
  endOnZero(y) {
    const body = Float32Array.from(y);
    h.fadeIn(body, Math.min(0.0005, body.length / SR / 8));
    h.fadeOut(body, Math.min(0.015, body.length / SR / 3));
    const out = new Float32Array(sec(PRE_PAD) + body.length + sec(0.01));
    out.set(body, sec(PRE_PAD));
    return out;
  },
};

// ------------------------------------------------------------- references --
const catalogue = new Map(buildCatalogue().map((e) => [e.id, e]));
function referenceLoudness(id) {
  if (REFERENCE_LUFS[id] !== undefined) return REFERENCE_LUFS[id];
  const e = catalogue.get(id);
  if (!e) throw new Error(`no synthesised ${id} to take the loudness from`);
  return momentaryMax(e.render(0).channels);
}

// ------------------------------------------------------------------ build --
// --only id,id: build these and keep every other id's files; --group g: every recipe of that group
const only = flag(args, 'only', null) ? new Set(flag(args, 'only', null).split(',')) : flag(args, 'group', null) ? new Set(RECIPES.filter((r) => r.group === flag(args, 'group', null)).map((r) => r.id)) : null;
const tmp = join(tmpdir(), `unkneel-sfx-${process.pid}`);
mkdirSync(tmp, { recursive: true });
mkdirSync(OUT, { recursive: true });
if (WAV) mkdirSync(WAV, { recursive: true });

const previous = existsSync(TABLE) ? readFileSync(TABLE, 'utf8') : '';
const rows = [];
/** Per id built: its loudness target and, per variant, where it peaks, its loudness and length (merged with earlier builds). */
const measured = existsSync(MEASURED) ? JSON.parse(readFileSync(MEASURED, 'utf8')) : {};
for (const id of Object.keys(measured)) if (!RECIPES.some((r) => r.id === id)) delete measured[id];
for (const r of RECIPES) {
  if (only && !only.has(r.id)) {
    const m = previous.match(new RegExp(`'${r.id.replace(':', ':')}': (Object\\.freeze\\(\\{.*\\}\\))`));
    if (!m && !r.group) throw new Error(`--only: ${r.id} has never been built`);
    // a group's recipe not built yet stays out of the table (its id keeps its recipe, or its silence)
    if (m) rows.push({ r, line: m[1] });
    else console.log(`${r.id.padEnd(20)} not built yet: left out`);
    continue;
  }
  // `lufs`: the loudness of the sound it replaces, pinned in the recipe (world.mjs WORLD_REFERENCE)
  const target = (typeof r.lufs === 'number' ? r.lufs : referenceLoudness(r.ref || r.id)) + (r.lift || 0);
  const mean = r.level === 'mean';
  const hash = createHash('sha1');
  const files = [];
  let bytes = 0;
  let info = null;
  const each = [];
  /** Per variant: seconds of silence before its first sample over -50 dBFS (samples.js SILENT). */
  const leads = [];
  let loop = null;
  /** Per variant loop points (DS295: a multi-take loop ships one pair per variant, `loops`). */
  const loops = [];
  for (let v = 0; v < r.variants; v++) {
   // a group's file is decoded after encoding: one that overshoots DECODED_MAX is built again 1 dB lower
   // (any other recipe's copy that overshoots is made a little quieter and encoded again, below)
   for (let attempt = 0, ceiling = r.ceiling || CEILING; ; attempt++, ceiling *= 0.89) {
    let chans = r.build(v, h);
    if (chans.length !== r.channels) throw new Error(`${r.id}: built ${chans.length} channels, wants ${r.channels}`);
    // how far over the ceiling the peak would go at the target: what the limiter has to take off
    const over = 20 * Math.log10(peakOf(chans)) - momentaryMax(chans) + target - 20 * Math.log10(ceiling);
    // `maxLimit`: a sharp transient (a click, a seat) is levelled under its target rather than
    // squashed by more than this many dB of limiting
    const cap = r.maxLimit ?? Infinity;
    const vTarget = !mean && over > cap ? target - (over - cap) : target;
    // a bed or an emitter by its mean loudness (its loudest 400 ms say little about a minute of it)
    chans = mean ? toMeanLoudness(chans, target, ceiling) : toLoudness(chans, vTarget, ceiling, r.passes);
    // `maxPeakDb`: a peak cap under the ceiling (a footstep's heel never peaks over a shot's)
    if (r.maxPeakDb !== undefined) {
      const k = Math.min(1, 10 ** (r.maxPeakDb / 20) / peakOf(chans));
      for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= k;
    }
    if (peakOf(chans) > ceiling + 1e-4) throw new Error(`${r.id} v${v}: peak ${peakOf(chans)}`);
    if (r.loopPad) {
      // a seamless loop (lib.circularBody) with a margin of itself either side: its loop points go in the table
      const pl = padLoop(chans, h.sec(r.loopPad));
      chans = pl.chans;
      loop = pl.loop;
      loops[v] = pl.loop;
    }
    if (v === 0) {
      // what the tests check against the targets: the length to -40 dB and the spectral centroid
      const mono = new Float32Array(chans[0].length);
      for (const c of chans) for (let i = 0; i < mono.length; i++) mono[i] += c[i] / chans.length;
      const d = describe(mono, SR);
      // what a laptop speaker loses of it: the loudness gone under a 200 Hz high-pass (24 dB/octave)
      const thin = chans.map((c) => {
        const y = Float32Array.from(c);
        biquad(y, 'hp', 200, 0.707);
        biquad(y, 'hp', 200, 0.707);
        return y;
      });
      info = { ms: Math.round(d.peakAtMs + d.t40Ms), hz: Math.round(d.centroidHz), hp200: Math.round((momentaryMax(chans) - momentaryMax(thin)) * 10) / 10 };
    }
    const name = `${r.file}-${v + 1}`;
    const wav = join(tmp, `${name}.wav`);
    // encoded, then decoded: a lossy copy that overshoots -0.3 dBFS (a sharp click at a low bit rate)
    // is made again a little quieter, until both formats decode under it
    const outs = [];
    let decodedPeak = 0;
    let decodeTrim = 1;
    let groupOver = [];
    for (let pass = 0; pass < 5; pass++) {
      writeWav(wav, chans);
      outs.length = 0;
      const peaks = [];
      // a recipe's `formats` (the voice lines: ['mp3']) encodes only those kinds; the rest ship both
      for (const [kind, kbps] of DRY ? [] : (r.formats ?? ['webm', 'mp3']).map((kind) => [kind, r.rate[kind]])) {
        const out = join(OUT, `${name}.${kind}`);
        encode(wav, out, kind, kbps);
        outs.push(out);
        peaks.push([out, peakOf(decode(out, r.channels))]);
      }
      decodedPeak = peaks.reduce((m, [, q]) => Math.max(m, q), 0);
      groupOver = r.group ? peaks.filter(([, q]) => q > DECODED_MAX) : [];
      if (r.group || decodedPeak <= DECODED_MAX) break;
      const k = (DECODED_MAX / decodedPeak) * 0.985;
      decodeTrim *= k;
      for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= k;
    }
    // `decodedMax`: a cap of its own on what its copies decode to (a footstep's heel): built again with
    // a ceiling 1 dB lower (limited harder, as loud)
    if (r.decodedMax && decodedPeak > r.decodedMax + 1e-4 && attempt < 6) {
      console.log(`${r.id.padEnd(20)} ${name.padEnd(20)} decoded ${(20 * Math.log10(decodedPeak)).toFixed(2)} dBFS: again, 1 dB harder`);
      continue;
    }
    if (r.decodedMax && decodedPeak > r.decodedMax + 1e-4) throw new Error(`${r.id} v${v}: decoded ${decodedPeak} over ${r.decodedMax}`);
    if (groupOver.length && attempt < 5) {
      console.log(`${r.id.padEnd(20)} ${name.padEnd(20)} decoded ${groupOver.map(([o, q]) => `${o.split('.').pop()} ${(20 * Math.log10(q)).toFixed(2)} dBFS`).join(', ')}: again, 1 dB lower`);
      continue;
    }
    if (groupOver.length) throw new Error(`${r.id} v${v}: decoded over ${DECODED_MAX}`);
    const p = peakOf(chans);
    const level = mean ? meanLoudness(chans) : momentaryMax(chans);
    // where the file is loudest (ms from its first sample: the hit a reload cue is timed by), its
    // loudness and length (measured.json: the tests read them, the game does not)
    let at = 0;
    let on = -1;
    for (const c of chans) {
      for (let i = 0; i < c.length; i++) {
        if (Math.abs(c[i]) >= p - 1e-9) at = at || i;
        if (on < 0 && Math.abs(c[i]) >= p * 0.25) on = i;
      }
    }
    let lead = chans[0].length;
    for (const c of chans) for (let i = 0; i < Math.min(lead, c.length); i++) if (Math.abs(c[i]) > 0.003) { lead = i; break; }
    leads.push(Math.round((lead / SR) * 1000) / 1000);
    const mixdown = new Float32Array(chans[0].length);
    for (const c of chans) for (let i = 0; i < chans[0].length; i++) mixdown[i] += c[i] / chans.length;
    const dv = describe(mixdown, SR);
    each.push({ leadMs: Math.round((lead / SR) * 10000) / 10, onsetMs: Math.round((on / SR) * 10000) / 10, peakMs: Math.round((at / SR) * 10000) / 10, lufs: Math.round(level * 10) / 10, peakDb: Math.round(20 * Math.log10(p) * 10) / 10, decodedDb: Math.round(20 * Math.log10(Math.max(1e-9, decodedPeak)) * 100) / 100, decodeTrimDb: Math.round(20 * Math.log10(decodeTrim) * 10) / 10, lenMs: Math.round((chans[0].length / SR) * 1000), limited: Math.max(0, Math.round(Math.min(over, cap) * 10) / 10), hz: Math.round(dv.centroidHz), flatness: Math.round(dv.flatness * 100) / 100 });
    // `chain`: its loudness at the listener 5, 15 and 30 m away, in the open and behind a wall
    // (`chainBlocked`): the category's level, the cue's gain, the distance gain, the occlusion's gain
    // and the air's (or the wall's) low-pass, as player.js and graph.js apply them
    if (r.chain) {
      const c = CATEGORY[r.chain.cat];
      const e = each[each.length - 1];
      e.chain = {};
      e.chainBlocked = {};
      for (const blocked of [false, true]) {
        for (const d of [5, 15, 30]) {
          const g = c.gain * r.chain.gain * distanceGain(d, c.ref, c.max, c.rolloff) * (blocked ? OCCLUSION_GAIN : 1);
          const hz = Math.min(airAbsorptionHz(d, c.air), blocked ? OCCLUSION_HZ : Infinity, 20000);
          const ys = chans.map((ch) => {
            const y = Float32Array.from(ch, (x) => x * g);
            biquad(y, 'lp', hz, VOICE_LP_Q);
            return y;
          });
          (blocked ? e.chainBlocked : e.chain)[d] = Math.round(momentaryMax(ys) * 10) / 10;
        }
      }
    }
    if (WAV) writeWav(join(WAV, `${name}.wav`), chans);
    for (const out of outs) {
      const buf = readFileSync(out);
      hash.update(buf);
      bytes += buf.length;
    }
    files.push(name);
    console.log(`${r.id.padEnd(20)} ${name.padEnd(20)} ${(chans[0].length / SR).toFixed(2)} s  ${level.toFixed(1)} LUFS(${mean ? 'mean' : 'M'}) (target ${target.toFixed(1)})  peak ${(20 * Math.log10(p)).toFixed(1)} dBFS${over > 0 && !mean ? `  limited ${Math.min(over, cap).toFixed(1)} dB${over > cap ? ` (target ${vTarget.toFixed(1)})` : ''}` : ''}${v === 0 ? `  ${info.ms} ms to -40 dB, centroid ${info.hz} Hz, ${info.hp200} dB under 200 Hz` : ''}`);
    break;
   }
  }
  // `synth: false`: a recorded-only id (the foley) never plays its recipe; silent until its files come
  // one variant keeps the single `loop` pair; a multi-take loop (DS295) writes `loops`, one pair per file
  const loopField = loops.length > 1 ? `, loops: Object.freeze([${loops.map((p) => `Object.freeze([${p.map((t) => +t.toFixed(4)).join(', ')}])`).join(', ')}])` : loop ? `, loop: Object.freeze([${loop.map((t) => +t.toFixed(4)).join(', ')}])` : '';
  const line = `Object.freeze({ files: Object.freeze(${JSON.stringify(files).replace(/"/g, "'").replace(/,/g, ', ')}), v: '${hash.digest('hex').slice(0, 10)}', bytes: ${bytes}, ms: ${info.ms}, hz: ${info.hz}, hp200: ${info.hp200}${loopField}, sources: Object.freeze(${JSON.stringify(r.sources).replace(/"/g, "'").replace(/,/g, ', ')})${r.formats ? `, formats: Object.freeze(${JSON.stringify(r.formats).replace(/"/g, "'").replace(/,/g, ', ')})` : ''}${r.recordedOnly ? ', synth: false' : ''}${leads.some((x) => x > 0.01) ? `, leads: Object.freeze([${leads.join(', ')}])` : ''} })`;
  rows.push({ r, line });
  measured[r.id] = { target: Math.round(target * 10) / 10, variants: each };
}
rmSync(tmp, { recursive: true, force: true });
if (DRY) process.exit(0);
writeFileSync(MEASURED, `${JSON.stringify(Object.fromEntries(Object.entries(measured).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`);

// remove outputs no recipe makes any more
const made = new Set(rows.flatMap(({ line }) => [...line.matchAll(/'([a-z0-9-]+-\d+)'/g)].map((m) => m[1])));
for (const f of readdirSync(OUT)) {
  const m = f.match(/^(.+)\.(webm|mp3)$/);
  if (m && !made.has(m[1])) rmSync(join(OUT, f));
}

/** A group's rows, sorted by id: its own block (merges between branches stay trivial). */
const groupRows = (g) => rows.filter(({ r }) => r.group === g).sort((a, b) => (a.r.id < b.r.id ? -1 : 1));
const filesOf = (line) => [...line.matchAll(/'([a-z0-9-]+-\d+)'/g)].map((m) => m[1]);
const table = [
  '// Generated by tools/sfx/build.mjs from tools/sfx/recipes.mjs: do not edit by hand.',
  '// Recorded sounds that take over catalogue ids (CONTRACT 9.11): per id, the files in',
  '// client/public/audio/ (one per variant, each as .webm (Opus) and .mp3, unless the entry\'s',
  '// `formats` names fewer — the voice lines ship MP3 only), a version stamp of',
  '// their bytes, their total size on disk, the first variant\'s length to -40 dB (`ms`), spectral',
  '// centroid (`hz`) and the loudness (dB) a 200 Hz high-pass takes from it (`hp200`: what a',
  '// laptop speaker loses), as measured by the build, and the source keys named in LICENSES.md.',
  '',
  'export const SAMPLE_FILES = Object.freeze({',
  ...rows.filter(({ r }) => !r.group).map(({ r, line }) => `  '${r.id}': ${line},`),
  ...Object.entries(GROUPS).flatMap(([g, { tag, title }]) => {
    const mine = groupRows(g);
    return mine.length ? [`  // ---- ${tag}: ${title} ----`, ...mine.map(({ r, line }) => `  '${r.id}': ${line},`), `  // ---- end ${tag} ----`] : [];
  }),
  '});',
  '',
].join('\n');
writeFileSync(TABLE, table);

// ------------------------------------------------------------- licences --
const used = [...new Set(RECIPES.filter((r) => !r.group).flatMap((r) => r.sources))];
const md = [
  '# Recorded sounds: sources and licences',
  '',
  'Every recorded sound in this folder is built by `tools/sfx/build.mjs` from the recordings below.',
  'Each licence was checked on the source page itself. Most are **CC0 1.0** (public domain dedication):',
  'free for any use, commercial included, with no attribution required. They are credited here anyway.',
  'The freesound files used are the site\'s high-quality previews of the CC0 originals.',
  'The announcer\'s voice lines are the exception: three of their five sources are **CC BY** (3.0 and',
  '4.0), and every row of theirs carries the credit line its licence asks for.',
  '',
  '| Key | Recording | Author | Source | Licence | Used for |',
  '|---|---|---|---|---|---|',
  ...used.map((k) => {
    const s = SOURCES[k];
    return `| ${k} | ${s.title.replace(/\|/g, '/')} | ${s.author} | ${s.url} | ${s.licence} | ${s.note || '-'} |`;
  }),
  '',
  '## Files',
  '',
  '| Sound id | Files (`.webm` Opus and `.mp3`) | Made from |',
  '|---|---|---|',
  ...rows.filter(({ r }) => !r.group).map(({ r, line }) => `| \`${r.id}\` | ${filesOf(line).join(', ')} | ${r.sources.join(', ')} |`),
  '',
  ...Object.entries(GROUPS).flatMap(([g, { heading }]) => {
    const mine = groupRows(g);
    if (!mine.length) return [];
    if (g === 'graveyard') {
      const gkeys = [...new Set(mine.flatMap(({ r }) => r.sources))].sort();
      return [
        `## ${heading}`,
        '',
        'Recorded CC0 cuts (`tools/sfx/graveyard.mjs`: loudest/onset slices, faded, filtered, loudness-matched) for',
        'the families listed with sources below; the rest are in-house synthesis baked offline by the same tool',
        '(empty Made from). Licence rows derive from the recipes, so a family appears only when its cuts ship.',
        '',
        '| Key | Recording | Author | Source | Licence (quoted from the page) | Used for |',
        '|---|---|---|---|---|---|',
        ...gkeys.map((k) => {
          const s = SOURCES[k];
          return `| ${k} | ${s.title.replace(/\|/g, '/')} | ${s.author} | ${s.url} | ${s.licence}${s.quote ? `: "${s.quote}"` : ''} | ${(s.note || '-').replace(/\|/g, '/')} |`;
        }),
        '',
        '| Sound id | Files (`.webm` Opus and `.mp3`) | Made from |',
        '|---|---|---|',
        ...mine.map(({ r, line }) => `| \`${r.id}\` | ${filesOf(line).join(', ')} | ${r.sources.join(', ') || 'synthesis'} |`),
        '',
      ];
    }
    const keys = [...new Set(mine.flatMap(({ r }) => r.sources))].sort();
    return [
      `## ${heading}`,
      '',
      'Each a field or studio recording, its licence quoted from its source page; cut, faded, filtered, resampled and',
      'loudness-matched, never synthesised (`tools/sfx/world.mjs`). An id with no recording good enough is silent:',
      '`client/src/audio/recordedOnly.js` (`WORLD_CUT`) says why.',
      '',
      '| Key | Recording | Author | Source | Licence (quoted from the page) | Used for |',
      '|---|---|---|---|---|---|',
      ...keys.map((k) => {
        const s = SOURCES[k];
        return `| ${k} | ${s.title.replace(/\|/g, '/')} | ${s.author} | ${s.url} | ${s.licence}${s.quote ? `: "${s.quote}"` : ''} | ${(s.note || '-').replace(/\|/g, '/')} |`;
      }),
      '',
      '| Sound id | Files (`.webm` Opus and `.mp3`) | Made from |',
      '|---|---|---|',
      ...mine.map(({ r, line }) => `| \`${r.id}\` | ${filesOf(line).join(', ')} | ${r.sources.join(', ')} |`),
      '',
    ];
  }),
  'Layers marked as synthesised in `tools/sfx/recipes.mjs` (gun mechanisms, low thumps, pads) are made',
  'by the game\'s own synthesiser (`client/src/audio/synth/`).',
  'The weapon handling and movement foley (`tools/sfx/foley.mjs`; `synth: false` in the table) has no',
  'synthesised layer at all: each file is cut, faded, filtered and levelled from the recordings named.',
  'The announcer\'s voice lines (`tools/sfx/voice.mjs`; `synth: false` in the table) are recordings only:',
  'each file is a mastered take, loudness-matched to -16 LUFS-M and never synthesised.',
  '',
];
writeFileSync(join(OUT, 'LICENSES.md'), md.join('\n'));
console.log(`\n${rows.length} sounds; table ${TABLE}`);
