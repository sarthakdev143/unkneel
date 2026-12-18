// The synthesised sounds a set of recorded ones replace, measured: the loudness the recordings are
// normalised to (recipes.mjs REFERENCE_LUFS and world.mjs WORLD_REFERENCE), and, with --wav, the renders
// themselves (what a listening reel plays before the recording). Node only; renders the recipes dry.
//
//   node tools/sfx/reference.mjs --out <dir> [--wav] [--all] [id-or-prefix ...]
//
// With no id it measures the rec-world block (client/src/audio/recordedOnly.js). --all: every variant.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCatalogue } from '../../client/src/audio/synth/catalogue.js';
import { describe } from '../../client/src/audio/synth/analysis.js';
import { WORLD_COMBAT_IDS, WORLD_AMBIENCE_IDS } from '../../client/src/audio/recordedOnly.js';
import { SR, momentaryMax, meanLoudness, peakOf, writeWav, resample } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  const v = args[i + 1];
  // A token starting '--' is the next flag, not this one's value (tools/lib/argv.mjs flag()).
  return i >= 0 && v !== undefined && !v.startsWith('--') ? v : null;
};
const out = opt('--out');
if (!out) {
  console.error('usage: node tools/sfx/reference.mjs --out <dir> [--wav] [--all] [id-or-prefix ...]');
  process.exit(2);
}
const wanted = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
const scope = wanted.length ? wanted : [...WORLD_COMBAT_IDS, ...WORLD_AMBIENCE_IDS];
const match = (id) => scope.some((w) => id === w || (w.endsWith(':') && id.startsWith(w)));
mkdirSync(out, { recursive: true });
const rows = [];
for (const e of buildCatalogue()) {
  if (!match(e.id)) continue;
  const n = args.includes('--all') ? e.variants : 1;
  for (let v = 0; v < n; v++) {
    const t0 = performance.now();
    const r = e.render(v);
    const ms = performance.now() - t0;
    const chans = r.sampleRate === SR ? r.channels : r.channels.map((c) => resample(c, r.sampleRate / SR));
    const mono = new Float32Array(chans[0].length);
    for (const c of chans) for (let i = 0; i < mono.length; i++) mono[i] += c[i] / chans.length;
    const d = describe(mono, SR);
    const row = {
      id: e.id, v, cat: e.cat, variants: e.variants, channels: chans.length, seconds: +(mono.length / SR).toFixed(3),
      lufsM: +momentaryMax(chans).toFixed(1), lufsMean: +meanLoudness(chans).toFixed(1), peakDb: +(20 * Math.log10(peakOf(chans) || 1e-9)).toFixed(1),
      ms40: Math.round(d.peakAtMs + d.t40Ms), hz: Math.round(d.centroidHz), loop: !!r.loop, renderMs: Math.round(ms),
    };
    rows.push(row);
    console.log(JSON.stringify(row));
    if (args.includes('--wav')) writeWav(join(out, `${e.id.replace(/:/g, '_')}-${v + 1}.wav`), chans);
  }
}
writeFileSync(join(out, 'reference.json'), JSON.stringify(rows, null, 1));
