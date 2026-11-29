// Fetch the freesound recordings a sound set needs into a sources folder (outside the repo: downloads
// are untrusted data; only the processed outputs are committed), so that a build can be repeated on a
// machine that never had them. Each page's licence is read as it is fetched: a page that names any
// licence but CC0 1.0 stops the fetch.
//
//   node tools/sfx/fetch.mjs --sources <dir> [--set medals|samples]
//
// It takes the site's high-quality Ogg preview (no account needed) to `fs-<id>/preview-hq.ogg`, the
// name sources.mjs gives it. Kenney packs (kenney.nl, CC0) are a zip download by hand; the voices are
// not downloaded at all: tools/sfx/voices.py synthesises them.

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES } from './sources.mjs';
import { RECIPES } from './recipes.mjs';
import { MEDAL_RECIPES } from './medalRecipes.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const dir = opt('--sources', '');
if (!dir) {
  console.error('usage: node tools/sfx/fetch.mjs --sources <dir> [--set medals|samples]');
  process.exit(2);
}
const set = opt('--set', 'medals') === 'samples' ? RECIPES : MEDAL_RECIPES;
const keys = [...new Set(set.flatMap((r) => r.sources))].filter((k) => SOURCES[k] && SOURCES[k].url.startsWith('https://freesound.org/'));
const UA = { 'user-agent': 'Mozilla/5.0 (sound build)' };
for (const key of keys) {
  const s = SOURCES[key];
  const out = join(dir, s.file);
  if (existsSync(out)) {
    console.log(`${key.padEnd(14)} already there`);
    continue;
  }
  const page = await (await fetch(s.url, { headers: UA })).text();
  const licences = [...new Set([...page.matchAll(/creativecommons\.org\/(?:licenses|publicdomain)\/[a-z/.0-9-]+/g)].map((m) => m[0]))];
  if (licences.length !== 1 || !licences[0].includes('publicdomain/zero/1.0')) throw new Error(`${key}: the page names ${licences.join(', ') || 'no licence'}, not CC0 1.0 alone`);
  const id = s.url.match(/sounds\/(\d+)\//)[1];
  const preview = page.match(new RegExp(`previews/\\d+/${id}_\\d+-(?:hq|lq)\\.ogg`));
  if (!preview) throw new Error(`${key}: no preview on ${s.url}`);
  const url = `https://cdn.freesound.org/${preview[0].replace('-lq.ogg', '-hq.ogg')}`;
  const bytes = Buffer.from(await (await fetch(url, { headers: UA })).arrayBuffer());
  mkdirSync(join(out, '..'), { recursive: true });
  writeFileSync(out, bytes);
  console.log(`${key.padEnd(14)} ${bytes.length} B  CC0 1.0 (read on ${s.url})`);
}
