// The audio folder's inventory: every clip id (a file's name without its extension) with the bytes
// it ships in each format, the per-format totals, and the ids that have one format but not the
// other. These are the numbers the single-format decision rests on (tests/audio-manifest.test.js
// pins today's asymmetry, so a new one fails); deleting a format is a later, measured step.
//
//   node tools/sfx/manifest.mjs [--json] [--dir=<dir>]
//
// --json prints the manifest; --dir reads another folder (the test's fixture). The scan is the disk:
// nothing is cached or remembered between runs.

import { readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { flag } from '../lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
/** The formats every clip ships in, the one a browser is offered first (samples.js SAMPLE_FORMATS). */
export const AUDIO_FORMATS = Object.freeze(['webm', 'mp3']);

/**
 * The folder's inventory: per clip id the bytes present in each format, the per-format totals and
 * the ids missing a format (with the formats they do have).
 * @param {string} [dir]
 * @returns {{formats: readonly string[], ids: Record<string, Record<string, number>>, total: Record<string, number>, asymmetric: Record<string, string[]>}}
 */
export function scanAudio(dir = AUDIO) {
  /** @type {Record<string, Record<string, number>>} */
  const ids = {};
  for (const f of readdirSync(dir).sort()) {
    const m = /^(.+)\.(webm|mp3)$/.exec(f);
    if (!m) continue;
    (ids[m[1]] ||= {})[m[2]] = statSync(join(dir, f)).size;
  }
  const total = Object.fromEntries(AUDIO_FORMATS.map((x) => [x, 0]));
  const asymmetric = {};
  for (const [id, have] of Object.entries(ids)) {
    for (const x of AUDIO_FORMATS) total[x] += have[x] || 0;
    if (AUDIO_FORMATS.some((x) => !(have[x] > 0))) asymmetric[id] = AUDIO_FORMATS.filter((x) => have[x] > 0);
  }
  return { formats: AUDIO_FORMATS, ids, total, asymmetric };
}

function main() {
  const args = process.argv.slice(2);
  const dir = flag(args, 'dir', null);
  const manifest = scanAudio(dir ? resolve(dir) : AUDIO);
  if (args.includes('--json')) {
    console.log(JSON.stringify(manifest, null, 1));
    return;
  }
  const files = Object.values(manifest.ids).reduce((n, have) => n + Object.keys(have).length, 0);
  console.log(`${Object.keys(manifest.ids).length} clips, ${files} files in ${dir || 'client/public/audio'}`);
  for (const x of manifest.formats) console.log(`${x.padEnd(4)} ${manifest.total[x]} B`);
  const bad = Object.entries(manifest.asymmetric);
  console.log(bad.length
    ? `asymmetric (one format only):\n${bad.map(([id, have]) => `  ${id}: ${have.join(', ')}`).join('\n')}`
    : 'asymmetric: none (every clip ships both)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
