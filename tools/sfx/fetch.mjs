// Download the recordings the recipes are built from (sources.mjs): freesound's HQ previews and
// Kenney packs (fetched and unzipped), so a build can be repeated on a machine that never had them
// (a CI runner):
//
//   node tools/sfx/fetch.mjs --out <dir> [--group world] [--set sting|main]
//   node tools/sfx/build.mjs --sources <dir> --only <ids>
//
// <dir> must be outside the repo: downloads are untrusted data; only processed outputs are committed.
// Files already there are kept. Needs `unzip` for a Kenney pack.
//
// A freesound recording is taken from its page: the page is read, and a page that names any
// licence but CC0 1.0 stops the fetch. The site's preview URL is read from the page too, so no
// uploader number has to be written down by hand and kept true.

import { mkdirSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SOURCES } from './sources.mjs';
import { RECIPES } from './recipes.mjs';
import { KENNEY_RECIPES } from './kenney.mjs';

const args = process.argv.slice(2);
const opt = (name, d = null) => {
  const i = args.indexOf(name);
  const v = args[i + 1];
  // A token starting '--' is the next flag, not this one's value (tools/lib/argv.mjs flag()).
  return i >= 0 && v !== undefined && !v.startsWith('--') ? v : d;
};
const OUT = opt('--out') || opt('--sources');
const GROUP = opt('--group', 'world');
/** --set sting: the stings of 2026-12-06; --set main: every recipe outside the world's block. */
const SET = opt('--set', null);
/** --keys a,b: only these source keys (the ones a new recipe reads, without the whole block). */
const KEYS = opt('--keys', null);
if (!OUT) {
  console.error('usage: node tools/sfx/fetch.mjs --out <dir> [--group world] [--set sting|main] [--keys a,b]');
  process.exit(2);
}
const UA = { 'User-Agent': 'Mozilla/5.0 (unkneel sfx build)' };

async function download(url, file, headers = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers } });
  if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/**
 * A freesound recording, from its page: the licence is read there (a page that names any licence
 * but CC0 1.0 stops the fetch) and the site's high-quality preview is taken from it.
 * @param {any} s the source @param {string} file where it goes
 */
async function freesoundPreview(s, file) {
  const page = await (await fetch(s.url, { headers: UA })).text();
  const licences = [...new Set([...page.matchAll(/creativecommons\.org\/(?:licenses|publicdomain)\/[a-z/.0-9-]+/g)].map((m) => m[0]))];
  if (licences.length !== 1 || !licences[0].includes('publicdomain/zero/1.0')) {
    throw new Error(s.url + ': the page names ' + (licences.join(', ') || 'no licence') + ', not CC0 1.0 alone');
  }
  const id = s.url.match(/sounds\/(\d+)\//)[1];
  const preview = page.match(new RegExp('previews/\\d+/' + id + '_\\d+-(?:hq|lq)\\.ogg'));
  if (!preview) throw new Error(s.url + ': no preview on the page');
  await download('https://cdn.freesound.org/' + preview[0].replace('-lq.ogg', '-hq.ogg'), file);
}

/** A Kenney pack: the page sets a session cookie, its download-link answers a signed address of the zip. */
async function kenneyPack(pack, dir) {
  const page = await fetch('https://kenney.nl/assets/' + pack, { headers: UA });
  const cookie = (page.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const id = Buffer.from('assets/' + pack).toString('hex');
  const link = await fetch('https://kenney.nl/download-link/' + id, { headers: { ...UA, cookie, referer: 'https://kenney.nl/assets/' + pack } });
  const { url } = await link.json();
  if (!url) throw new Error('kenney ' + pack + ': no download address');
  const zip = join(dir, 'pack.zip');
  await download(url, zip, { cookie });
  // unzip where it is, tar (which reads a zip on every modern system, Windows included) where it is not
  let r = spawnSync('unzip', ['-o', '-q', zip, '-d', dir]);
  if (r.status !== 0) r = spawnSync('tar', ['-xf', zip, '-C', dir]);
  if (r.status !== 0) throw new Error('unzip ' + zip + ': ' + (r.stderr || r.stderr) + ' (neither unzip nor tar could open it)');
}

/** The recipes of what is asked for: a group's block, the stings, or every recipe outside the world's. */
function recipesFor() {
  if (SET === 'sting') return KENNEY_RECIPES;
  if (SET === 'main') return RECIPES.filter((r) => r.group !== 'world');
  return RECIPES.filter((r) => r.group === GROUP);
}

const keys = KEYS
  ? KEYS.split(',').map((k) => k.trim()).filter(Boolean)
  : [...new Set(recipesFor().flatMap((r) => r.sources))];
const packs = new Set();
let fetched = 0;
for (const key of keys) {
  const s = SOURCES[key];
  if (!s) throw new Error('unknown source ' + key);
  const file = join(OUT, s.file);
  if (existsSync(file) && statSync(file).size > 0) continue;
  if (s.get && s.get.startsWith('kenney:')) {
    packs.add(s.get.slice(7));
    continue;
  }
  // a file of a Kenney pack: the whole pack is fetched and unzipped, so every file of it arrives
  const pack = s.file.match(/^kenney-([a-z-]+)\//);
  if (pack && s.url.startsWith('https://kenney.nl/assets/')) {
    packs.add(pack[1]);
    continue;
  }
  if (s.get) {
    await download(s.get, file);
    fetched++;
    await new Promise((r) => setTimeout(r, 300));
    continue;
  }
  if (s.url && s.url.startsWith('https://freesound.org/')) {
    await freesoundPreview(s, file);
    fetched++;
    await new Promise((r) => setTimeout(r, 300));
    continue;
  }
  throw new Error(key + ': no download address (get) in sources.mjs');
}
for (const pack of packs) {
  await kenneyPack(pack, join(OUT, 'kenney-' + pack));
  fetched++;
}
const missing = keys.filter((k) => !existsSync(join(OUT, SOURCES[k].file)));
console.log(keys.length + ' sources, ' + fetched + ' downloads' + (missing.length ? '; missing: ' + missing.join(', ') : ''));
if (missing.length) process.exit(1);
