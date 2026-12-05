// Download the recordings a group of recipes is built from (sources.mjs entries with a `get`): freesound's
// HQ previews, and Kenney packs (fetched and unzipped). For a build on a machine that has none of them yet
// (a CI runner):
//
//   node tools/sfx/fetch.mjs --out <dir> [--group world]
//   node tools/sfx/build.mjs --sources <dir> --only <ids>
//
// <dir> must be outside the repo: downloads are untrusted data; only processed outputs are committed.
// Files already there are kept. Needs `unzip` for a Kenney pack.

import { mkdirSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SOURCES } from './sources.mjs';
import { RECIPES } from './recipes.mjs';

const args = process.argv.slice(2);
const opt = (name, d = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : d;
};
const OUT = opt('--out');
const GROUP = opt('--group', 'world');
if (!OUT) {
  console.error('usage: node tools/sfx/fetch.mjs --out <dir> [--group world]');
  process.exit(2);
}
const UA = { 'User-Agent': 'Mozilla/5.0 (unkneel sfx build)' };

async function download(url, file, headers = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/** A Kenney pack: the page sets a session cookie, its download-link answers a signed address of the zip. */
async function kenneyPack(pack, dir) {
  const page = await fetch(`https://kenney.nl/assets/${pack}`, { headers: UA });
  const cookie = (page.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const id = Buffer.from(`assets/${pack}`).toString('hex');
  const link = await fetch(`https://kenney.nl/download-link/${id}`, { headers: { ...UA, cookie, referer: `https://kenney.nl/assets/${pack}` } });
  const { url } = await link.json();
  if (!url) throw new Error(`kenney ${pack}: no download address`);
  const zip = join(dir, 'pack.zip');
  await download(url, zip, { cookie });
  const r = spawnSync('unzip', ['-o', '-q', zip, '-d', dir]);
  if (r.status !== 0) throw new Error(`unzip ${zip}: ${r.stderr}`);
}

const keys = [...new Set(RECIPES.filter((r) => r.group === GROUP).flatMap((r) => r.sources))];
const packs = new Set();
let fetched = 0;
for (const key of keys) {
  const s = SOURCES[key];
  if (!s) throw new Error(`unknown source ${key}`);
  if (!s.get) throw new Error(`${key}: no download address (get) in sources.mjs`);
  const file = join(OUT, s.file);
  if (existsSync(file) && statSync(file).size > 0) continue;
  if (s.get.startsWith('kenney:')) {
    packs.add(s.get.slice(7));
    continue;
  }
  await download(s.get, file);
  fetched++;
  await new Promise((r) => setTimeout(r, 300));
}
for (const pack of packs) {
  await kenneyPack(pack, join(OUT, `kenney-${pack}`));
  fetched++;
}
const missing = keys.filter((k) => !existsSync(join(OUT, SOURCES[k].file)));
console.log(`${keys.length} sources, ${fetched} downloads${missing.length ? `; missing: ${missing.join(', ')}` : ''}`);
if (missing.length) process.exit(1);
