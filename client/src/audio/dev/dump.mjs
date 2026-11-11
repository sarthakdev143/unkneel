#!/usr/bin/env node
// Dev only: render sounds of the catalogue straight from their recipes (no
// browser, no engine graph) and save them as WAV files, with a one-line
// analysis per file.
//
//   node client/src/audio/dev/dump.mjs [idPrefix ...] [--out=.shots/audio/dry] [--all-variants]
//
// These are the dry recipes: a gunshot's tail is the engine's reverb, so judge
// gunfire on the output of render.mjs (the engine), not on these files.

import { resolve } from 'node:path';
import { buildCatalogue } from '../synth/catalogue.js';
import { describe, toMono } from '../synth/analysis.js';
import { writeWav, fileName } from './wav.mjs';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const prefixes = args.filter((a) => !a.startsWith('--'));
const out = resolve(flags.out || '.shots/audio/dry');
const cat = buildCatalogue();
let total = 0;
for (const e of cat) {
  if (prefixes.length && !prefixes.some((p) => e.id.startsWith(p))) continue;
  const n = flags['all-variants'] ? e.variants : 1;
  for (let v = 0; v < n; v++) {
    const t0 = performance.now();
    const r = e.render(v);
    const ms = performance.now() - t0;
    total += ms;
    const d = describe(toMono(r), r.sampleRate);
    const family = flags.flat ? '' : `${e.id.split(':')[0]}/`;
    const name = `${family}${fileName(e.id)}${n > 1 ? `_${v}` : ''}`;
    writeWav(`${out}/${name}.wav`, r.channels, r.sampleRate, r.loop ? 0 : 0.25);
    console.log(
      `${e.id.padEnd(24)} v${v} ${ms.toFixed(0).padStart(4)}ms ${r.channels.length}ch ${d.duration.toFixed(2)}s peak ${d.peakDb.toFixed(1)} rms ${d.rmsDb.toFixed(1)} atk ${d.attackMs.toFixed(1)}ms t20 ${d.t20Ms.toFixed(0)} cent ${d.centroidHz.toFixed(0)}Hz ` +
        `sub/low/mid/high/air ${Object.values(d.share).map((s) => s.toFixed(2)).join(' ')}`,
    );
  }
}
console.log(`rendered in ${total.toFixed(0)} ms -> ${out}`);
