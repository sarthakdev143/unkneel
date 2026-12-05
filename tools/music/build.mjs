// The music pipeline: turns the pack's recordings into the files the game loads.
//
//   node tools/music/build.mjs --sources <dir> [--only menu,calm] [--dry]
//
// <dir> holds the pack's files, as tools/music/fetch.mjs unpacked them. It stays outside the repo:
// the downloads are untrusted data; only the processed outputs are committed. Needs ffmpeg with
// libvorbis.
//
// For every slot (tools/music/sources.mjs): the recording is decoded, the silence at its edges
// trimmed, a loop cut out of it (the same length as the slot asks for) and joined with an
// equal-power crossfade, so the file loops without a click, then brought to the loudness the
// house masters at and encoded. The result is measured again from the encoded file: what the
// player hears is what the report says.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { writeWav, limit, peakOf, dbToGain } from '../sfx/lib.mjs';
import { decodeAudio, measureTempo, TEMPO_MIN_CONFIDENCE } from './lib.mjs';
import { PACK, TRACKS, SLOTS } from './sources.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'client', 'public', 'music');
const REPORT = join(ROOT, 'tools', 'music', 'measured.json');
const LICENCES = join(OUT, 'LICENSES.md');
const SR = 48000;
/** The loop's crossfade, in seconds: long enough to hide the seam, short enough to stay music. */
const XFADE = 3;
/**
 * The master ceiling: -2.5 dBFS. The codec overshoots its input by up to a decibel and a half on a
 * sharp transient, and the decoded file has to stay under 0 dBFS (the house's rule for the recorded
 * sounds: the decoded file under -0.3 dBFS).
 */
const CEILING = 0.75;

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const SRC = opt('--sources');
const ONLY = opt('--only');
const DRY = args.includes('--dry');
if (!SRC) {
  console.error('usage: node tools/music/build.mjs --sources <dir> [--only menu,calm] [--dry]');
  process.exit(2);
}

function run(bin, argv) {
  const r = spawnSync(bin, argv, { maxBuffer: 1 << 30, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(bin + ' exited ' + r.status + ': ' + (r.stderr || r.stdout));
  return r.stdout;
}

/** The integrated loudness (BS.1770) and the true peak of a file, as ffmpeg's ebur128 reads them. */
export function measureLoudness(file) {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const text = (out.stderr || '') + (out.stdout || '');
  // The summary is the last block: the running values are printed before it.
  const last = (re) => {
    const all = [...text.matchAll(re)];
    return all.length ? Number(all[all.length - 1][1]) : NaN;
  };
  return {
    lufs: last(/I:\s+(-?[\d.]+) LUFS/g),
    peak: last(/Peak:\s+(-?[\d.]+) dBFS/g),
    lra: last(/LRA:\s+(-?[\d.]+) LU/g),
  };
}

/** The silence at the edges of a recording, cut away. */
function trimSilence(chans, floor = 10 ** (-60 / 20)) {
  const n = chans[0].length;
  let peak = 0;
  for (const c of chans) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gate = Math.max(floor, peak * 0.0015);
  let start = 0;
  let end = n - 1;
  const loud = (i) => {
    for (const c of chans) if (Math.abs(c[i]) > gate) return true;
    return false;
  };
  while (start < n && !loud(start)) start++;
  while (end > start && !loud(end)) end--;
  return chans.map((c) => c.slice(start, end + 1));
}

/**
 * A seamless loop of `len` samples cut at `start`: its first `xfade` samples are an equal-power
 * crossfade from the material just after the cut, so the file's end runs into its beginning
 * without a click. (The pack's own note: a slight crossfade when looping these tracks.)
 */
export function seamlessLoop(chans, start, len, xfade) {
  const out = chans.map((c) => {
    const y = new Float32Array(len);
    for (let i = 0; i < len; i++) y[i] = c[start + i] ?? 0;
    for (let i = 0; i < xfade; i++) {
      const t = (i + 0.5) / xfade;
      const up = Math.sin((Math.PI / 2) * t);
      const down = Math.cos((Math.PI / 2) * t);
      y[i] = y[i] * up + (c[start + len + i] ?? 0) * down;
    }
    return y;
  });
  return out;
}

/**
 * The best place to cut a loop of `len` samples: where the material after the cut matches the
 * material at the head, so the crossfade joins in phase. The correlation of the two, over the
 * crossfade's length.
 */
export function bestCut(chans, len, xfade) {
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) mono[i] += c[i] / chans.length;
  let best = { start: 0, r: -2 };
  const step = Math.round(SR * 0.5);
  for (let start = 0; start + len + xfade <= n; start += step) {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < xfade; i += 8) {
      const a = mono[start + i];
      const b = mono[start + len + i];
      ab += a * b;
      aa += a * a;
      bb += b * b;
    }
    const r = ab / Math.sqrt(aa * bb + 1e-12);
    if (r > best.r) best = { start, r };
  }
  return best;
}
// ------------------------------------------------------------------- the build ---

const scratch = join(tmpdir(), 'unkneel-music-build-');
mkdirSync(scratch, { recursive: true });
mkdirSync(OUT, { recursive: true });

const only = ONLY ? new Set(ONLY.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const report = {};

for (const [slot, plan] of Object.entries(SLOTS)) {
  if (only && !only.has(slot)) continue;
  const track = TRACKS[plan.track];
  const src = join(SRC, track.file);
  if (!existsSync(src)) {
    console.error('missing source: ' + src);
    process.exit(2);
  }

  const decoded = decodeAudio(src, 2, SR);
  const trimmed = trimSilence(decoded);
  const want = Math.round(plan.seconds * SR);
  // The crossfade joins the loop's end to its beginning; a short recording gets a shorter one.
  const xfade = Math.max(Math.round(0.4 * SR), Math.min(Math.round(XFADE * SR), Math.round(trimmed[0].length / 4)));
  const len = Math.min(want, trimmed[0].length - xfade - 1);
  if (len < xfade) {
    console.error('the source of ' + slot + ' is too short to loop');
    process.exit(2);
  }
  const cut = bestCut(trimmed, len, xfade);
  const loop = seamlessLoop(trimmed, cut.start, len, xfade);

  // The loudness of the loop, then the gain that brings it to the house's master level.
  const wav = join(scratch, slot + '.wav');
  writeWav(wav, loop);
  const before = measureLoudness(wav);
  if (!Number.isFinite(before.lufs) || before.lufs < -60 || before.lufs > 0) {
    console.error('could not measure the loudness of ' + slot + ': ' + before.lufs);
    process.exit(2);
  }
  const delta = plan.lufs - before.lufs;
  if (Math.abs(delta) > 24) {
    console.error('the loudness of ' + slot + ' is ' + before.lufs + ' LUFS: too far from ' + plan.lufs + ' to be right');
    process.exit(2);
  }
  const gain = dbToGain(delta);
  for (const c of loop) for (let i = 0; i < c.length; i++) c[i] *= gain;
  if (peakOf(loop) > CEILING) limit(loop, CEILING);
  const masterPeak = peakOf(loop);
  writeWav(wav, loop);

  const out = join(OUT, slot + '.ogg');
  run('ffmpeg', [
    '-v', 'error', '-y', '-i', wav, '-map_metadata', '-1',
    '-c:a', 'libvorbis', '-q:a', String(plan.quality),
    '-fflags', '+bitexact', '-flags', '+bitexact', out,
  ]);

  // What the player hears: measured from the encoded file, not from the master.
  const encoded = measureLoudness(out);
  const tempo = measureTempo(decodeAudio(out, 2, SR), SR);
  const bytes = readFileSync(out).length;
  report[slot] = {
    source: track.file,
    title: track.title,
    seconds: Math.round(len / SR * 100) / 100,
    loopSeconds: Math.round((len + xfade) / SR * 100) / 100,
    quality: plan.quality,
    bytes,
    lufs: Math.round(encoded.lufs * 10) / 10,
    peak: Math.round(encoded.peak * 10) / 10,
    lra: Math.round(encoded.lra * 10) / 10,
    cutCorrelation: Math.round(cut.r * 1000) / 1000,
    masterPeak: Math.round(20 * Math.log10(masterPeak) * 10) / 10,
    sourceSeconds: Math.round(trimmed[0].length / SR * 100) / 100,
    tempoBpm: tempo.bpm,
    tempoConfidence: tempo.confidence,
    hasTempo: tempo.confidence >= TEMPO_MIN_CONFIDENCE,
  };
  console.log(
    slot.padEnd(8),
    (bytes / 1024).toFixed(0).padStart(6) + ' KB',
    (len / SR).toFixed(1) + 's',
    encoded.lufs.toFixed(1) + ' LUFS',
    'peak ' + encoded.peak.toFixed(1) + ' dBFS',
    'tempo ' + tempo.bpm + ' (' + tempo.confidence + ')'
  );
}

if (!DRY) {
  writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  const lines = [
    '# The music: where it comes from',
    '',
    'Every track the game plays is recorded music from one pack, licensed CC0 (public domain).',
    'The pack says of itself:',
    '',
    '> ' + PACK.licenceText,
    '',
    '| Slot | Track | Pack file | Licence |',
    '|---|---|---|---|',
  ];
  for (const [slot, plan] of Object.entries(SLOTS)) {
    const track = TRACKS[plan.track];
    lines.push('| ' + slot + ' | ' + track.title + ' | ' + track.file + ' | ' + PACK.licence + ' |');
  }
  lines.push(
    '',
    'The pack: [' + PACK.title + '](' + PACK.page + ') by ' + PACK.author + ', ' + PACK.licence + '.',
    'Attribution is not required by CC0, and none is given; the pack asks for a mention.',
    '',
  );
  writeFileSync(LICENCES, lines.join('\n'));
}

rmSync(scratch, { recursive: true, force: true });
console.log(DRY ? 'dry run: nothing written' : 'written to ' + OUT);
