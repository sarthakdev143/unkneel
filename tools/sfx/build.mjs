// The recorded-sound pipeline: builds every recipe of recipes.mjs from the downloaded sources,
// normalises it, encodes it (Opus in WebM, an MP3 fallback) into client/public/audio/, and writes
// the table the game loads them from (client/src/audio/sampleFiles.js) and the licence list
// (client/public/audio/LICENSES.md).
//
//   node tools/sfx/build.mjs --sources <dir> [--set samples|medals] [--wav <dir>] [--only id,id] [--dry]
//
// Two sets, each with its own output folder and table: `samples` (the default: recipes.mjs into
// client/public/audio/ and sampleFiles.js, loaded from the menu on) and `medals` (medalRecipes.mjs:
// the medal stingers, the announcer and the barks into client/public/audio-medals/ and medalFiles.js,
// a table only the match's lazily loaded medal audio imports). LICENSES.md covers both.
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
import { MEDAL_RECIPES } from './medalRecipes.mjs';
import { describe } from '../../client/src/audio/synth/analysis.js';
import { biquad } from '../../client/src/audio/synth/dsp.js';
import { SR, decode, encode, writeWav, momentaryMax, toLoudness, resample, peakOf } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const SETS = {
  samples: { recipes: RECIPES, out: AUDIO, table: join(ROOT, 'client', 'src', 'audio', 'sampleFiles.js'), name: 'SAMPLE_FILES', dir: '' },
  medals: { recipes: MEDAL_RECIPES, out: join(ROOT, 'client', 'public', 'audio-medals'), table: join(ROOT, 'client', 'src', 'audio', 'medalFiles.js'), name: 'MEDAL_FILES', dir: '../audio-medals/' },
};
/** Sample peak of every file: -1 dBFS, which leaves room for the lossy codecs' overshoot. */
const CEILING = 0.89;
/** Silence before every file's content (endOnZero). */
const PRE_PAD = 0.003;

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const SRC = opt('--sources');
const WAV = opt('--wav');
/** --dry: build and measure only (no encoding, no table, no licence file). */
const DRY = args.includes('--dry');
if (!SRC) {
  console.error('usage: node tools/sfx/build.mjs --sources <dir> [--set samples|medals] [--wav <dir>] [--only id,id] [--dry]');
  process.exit(2);
}
const SET = SETS[opt('--set') || 'samples'];
if (!SET) throw new Error(`unknown --set ${opt('--set')}`);
const OUT = SET.out;
const TABLE = SET.table;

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
  /** A file of the sources folder that no SOURCES key names (the voices' synthesised lines: tools/sfx/voices.py). */
  monoFile: (rel) => decode(join(SRC, rel), 1)[0],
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
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const tmp = join(tmpdir(), `unkneel-sfx-${process.pid}`);
mkdirSync(tmp, { recursive: true });
mkdirSync(OUT, { recursive: true });
if (WAV) mkdirSync(WAV, { recursive: true });

const previous = existsSync(TABLE) ? readFileSync(TABLE, 'utf8') : '';
const rows = [];
for (const r of SET.recipes) {
  if (only && !only.has(r.id)) {
    const m = previous.match(new RegExp(`'${r.id.replace(':', ':')}': (Object\\.freeze\\(\\{.*\\}\\))`));
    if (!m) throw new Error(`--only: ${r.id} has never been built`);
    rows.push({ r, line: m[1] });
    continue;
  }
  // A medal recipe names its own momentary loudness (its tier's); a sample takes the synthesised sound's.
  const target = r.lufs !== undefined ? r.lufs : referenceLoudness(r.ref || r.id) + (r.lift || 0);
  const hash = createHash('sha1');
  const files = [];
  let bytes = 0;
  let info = null;
  for (let v = 0; v < r.variants; v++) {
    let chans = r.build(v, h);
    if (chans.length !== r.channels) throw new Error(`${r.id}: built ${chans.length} channels, wants ${r.channels}`);
    if (chans.some((c) => c.length !== chans[0].length)) throw new Error(`${r.id}: its channels differ in length`);
    if (chans.some((c) => c.some((s) => !Number.isFinite(s)))) throw new Error(`${r.id}: a sample is not a number`);
    const ceiling = r.ceiling || CEILING;
    chans = toLoudness(chans, target, ceiling);
    const p = peakOf(chans);
    if (p > ceiling + 1e-4) throw new Error(`${r.id} v${v}: peak ${p}`);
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
    writeWav(wav, chans);
    if (WAV) writeWav(join(WAV, `${name}.wav`), chans);
    for (const [kind, kbps] of DRY ? [] : [['webm', r.rate.webm], ['mp3', r.rate.mp3]]) {
      const out = join(OUT, `${name}.${kind}`);
      encode(wav, out, kind, kbps);
      const buf = readFileSync(out);
      hash.update(buf);
      bytes += buf.length;
    }
    files.push(name);
    console.log(`${r.id.padEnd(20)} ${name.padEnd(20)} ${(chans[0].length / SR).toFixed(2)} s  ${momentaryMax(chans).toFixed(1)} LUFS(M) (target ${target.toFixed(1)})  peak ${(20 * Math.log10(p)).toFixed(1)} dBFS${v === 0 ? `  ${info.ms} ms to -40 dB, centroid ${info.hz} Hz, ${info.hp200} dB under 200 Hz` : ''}`);
  }
  const line = `Object.freeze({ files: Object.freeze(${JSON.stringify(files).replace(/"/g, "'").replace(/,/g, ', ')}), v: '${hash.digest('hex').slice(0, 10)}', bytes: ${bytes}, ms: ${info.ms}, hz: ${info.hz}, hp200: ${info.hp200}${r.tier ? `, tier: '${r.tier}'` : ''}, sources: Object.freeze(${JSON.stringify(r.sources).replace(/"/g, "'").replace(/,/g, ', ')}) })`;
  rows.push({ r, line });
}
rmSync(tmp, { recursive: true, force: true });
if (DRY) process.exit(0);

// remove outputs no recipe makes any more
const made = new Set(rows.flatMap(({ line }) => [...line.matchAll(/'([a-z0-9-]+-\d+)'/g)].map((m) => m[1])));
for (const f of readdirSync(OUT)) {
  const m = f.match(/^(.+)\.(webm|mp3)$/);
  if (m && !made.has(m[1])) rmSync(join(OUT, f));
}

const head = SET.name === 'SAMPLE_FILES'
  ? [
    '// Generated by tools/sfx/build.mjs from tools/sfx/recipes.mjs: do not edit by hand.',
    '// Recorded sounds that take over catalogue ids (CONTRACT 9.11): per id, the files in',
    '// client/public/audio/ (one per variant, each as .webm (Opus) and .mp3), a version stamp of',
  ]
  : [
    '// Generated by tools/sfx/build.mjs --set medals from tools/sfx/medalRecipes.mjs: do not edit by hand.',
    '// The medal family (CONTRACT 6.4 Medals, 9.11): each medal\'s and streak step\'s stinger, the announcer\'s',
    '// words and the barks. Per id, its files in client/public/audio-medals/ (each as .webm (Opus) and .mp3),',
    '// its tier, a version stamp of',
  ];
const table = [
  ...head,
  '// their bytes, their total size on disk, the first variant\'s length to -40 dB (`ms`), spectral',
  '// centroid (`hz`) and the loudness (dB) a 200 Hz high-pass takes from it (`hp200`: what a',
  '// laptop speaker loses), as measured by the build, and the source keys named in LICENSES.md.',
  '',
  `export const ${SET.name} = Object.freeze({`,
  ...rows.map(({ r, line }) => `  '${r.id}': ${line},`),
  '});',
  '',
].join('\n');
writeFileSync(TABLE, table);

// ------------------------------------------------------------- licences --
// Both sets: this one's rows as just built, the other's as its table on disk says.
const used = [...new Set([...RECIPES, ...MEDAL_RECIPES].flatMap((r) => r.sources))];
const setRows = (def) => {
  if (def === SET) return rows.map(({ r, line }) => ({ id: r.id, line }));
  if (!existsSync(def.table)) return [];
  return [...readFileSync(def.table, 'utf8').matchAll(/^ {2}'([^']+)': (Object\.freeze\(.*\)),$/gm)].map((m) => ({ id: m[1], line: m[2] }));
};
const fileRows = Object.values(SETS).flatMap((def) =>
  setRows(def).map((row) => ({ ...row, dir: def.dir, sources: (def.recipes.find((r) => r.id === row.id) || { sources: [] }).sources })));
const md = [
  '# Recorded sounds: sources and licences',
  '',
  'Every recorded sound in this folder (and in `../audio-medals/`) is built by `tools/sfx/build.mjs` from the',
  'sources below. Each licence was checked on the source page itself. Every recording is **CC0 1.0** (public',
  'domain dedication): free for any use, commercial included, with no attribution required. They are credited',
  'here anyway. The freesound files used are the site\'s high-quality previews of the CC0 originals.',
  'The voices (the announcer and the barks) are synthesised offline, on this machine, by the open-source Piper',
  'engine (`tools/sfx/voices.py`) from voices whose model cards say they were trained on public-domain LibriVox',
  'or LJ Speech recordings, never on a research-only corpus: no cloud service, no account, no payment.',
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
  ...fileRows.map(({ id, line, dir, sources }) => {
    const files = [...line.matchAll(/'([a-z0-9-]+-\d+)'/g)].map((m) => dir + m[1]);
    return `| \`${id}\` | ${files.join(', ')} | ${sources.join(', ')} |`;
  }),
  '',
  '## Rebuilding the medal family',
  '',
  'Nothing here needs the files it was built from to stay anywhere: they can be made again.',
  '',
  '1. The recordings: `node tools/sfx/fetch.mjs --sources <dir> --set medals` (each page\'s licence is read',
  '   as it is fetched; anything but CC0 1.0 stops it).',
  '2. The voices, offline: `python -m venv venv && venv/Scripts/python -m pip install piper-tts==1.8.0 vosk==0.3.45`;',
  '   the Piper voices `en_US-kristin-medium`, `en_US-john-medium` and `en_US-ljspeech-high` (`.onnx` and',
  '   `.onnx.json` from https://huggingface.co/rhasspy/piper-voices, `en/en_US/<name>/<quality>/`) into <models>,',
  '   the speech recogniser `vosk-model-small-en-us-0.15` (https://alphacephei.com/vosk/models, Apache 2.0, used',
  '   only to choose takes) into <asr>; then `venv/Scripts/python tools/sfx/voices.py --sources <dir> --models',
  '   <models> --asr <asr>`. The lines are `voices.py`\'s own (the same as `medalRecipes.mjs`). Piper\'s takes are',
  '   random, so a rebuild speaks the same words in a fresh take, each chosen blind by the same recogniser.',
  '3. `node tools/sfx/build.mjs --sources <dir> --set medals`, then the blind checks: `node tools/sfx/abx.mjs` and',
  '   `venv/Scripts/python tools/sfx/voices.py --asr <asr> --check client/public/audio-medals`.',
  '',
  'Layers marked as synthesised in `tools/sfx/recipes.mjs` and `tools/sfx/medalRecipes.mjs` (gun mechanisms,',
  'low thumps, subs, pads, the medals\' power-down sweep) are made by the game\'s own synthesiser',
  '(`client/src/audio/synth/`).',
  '',
];
writeFileSync(join(AUDIO, 'LICENSES.md'), md.join('\n'));
console.log(`\n${rows.length} sounds; table ${TABLE}`);
