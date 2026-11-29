// Download the CC0 sources a kit names (kits/<kit>.json: Poly Haven models and texture sets, ambientCG
// texture sets) into the cache outside the repo, and check each file against the kit's lock
// (kits/<kit>.lock.json, `sources`). An ambientCG set comes as one zip: the zip is pinned and its maps
// are unpacked beside it (fflate).
//
//   node fetch.mjs <kit> [--pin]      --pin records the hashes of what was downloaded (a new source)
//
// The cache is $UNKNEEL_KIT_CACHE, or ~/.cache/unkneel-kit. A file already there is not fetched
// again; a file whose SHA-256 differs from the lock is an error (Poly Haven changed it, or it is
// damaged): the kit is built only from the very bytes it was pinned with.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { cacheDir, readKit, readLock, writeLock, sourceList, sourceDir, sourcePage } from './kitfile.mjs';

const API = 'https://api.polyhaven.com/files/';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'unkneel-kit-tool' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
async function getBytes(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'unkneel-kit-tool' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * The files of one Poly Haven asset at one resolution: a model's glTF with what it includes, or a
 * texture set's maps. @returns {Promise<Array<{rel: string, url: string}>>} rel: path under the cache
 */
async function filesOf(src) {
  if (src.from === 'ambientcg') {
    const zip = `${src.id}_${src.res}.zip`;
    return [{ rel: `${sourceDir(src)}/${zip}`, url: `https://ambientcg.com/get?file=${zip}` }];
  }
  const api = await getJson(API + src.id);
  const out = [];
  if (src.type === 'model') {
    const g = api.gltf?.[src.res];
    if (!g) throw new Error(`${src.id}: no glTF at ${src.res}`);
    const base = `polyhaven/${src.id}/${src.res}`;
    out.push({ rel: `${base}/${g.gltf.url.split('/').pop()}`, url: g.gltf.url });
    for (const [path, f] of Object.entries(g.gltf.include)) out.push({ rel: `${base}/${path}`, url: f.url });
  } else {
    for (const map of src.maps) {
      const f = api[map]?.[src.res]?.jpg || api[map]?.[src.res]?.png;
      if (!f) throw new Error(`${src.id}: no ${map} at ${src.res}`);
      out.push({ rel: `polyhaven/${src.id}/${src.res}/${f.url.split('/').pop()}`, url: f.url });
    }
  }
  return out;
}

export async function fetchKit(name, { pin = false, log = console.log } = {}) {
  const kit = readKit(name);
  const lock = readLock(name);
  const root = cacheDir();
  const seen = {};
  let fetched = 0;
  for (const src of sourceList(kit)) {
    // A pinned source with every file present needs no API call at all.
    const pinned = Object.keys(lock.sources).filter((rel) => rel.startsWith(`${sourceDir(src)}/`));
    const have = pinned.length > 0 && pinned.every((rel) => existsSync(join(root, rel)));
    const files = have && !pin ? pinned.map((rel) => ({ rel, url: null })) : await filesOf(src);
    for (const f of files) {
      const file = join(root, f.rel);
      if (!existsSync(file)) {
        if (!f.url) throw new Error(`${f.rel}: not in the cache`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, await getBytes(f.url));
        fetched++;
      }
      const hash = sha256(readFileSync(file));
      if (pin) seen[f.rel] = hash;
      else if (lock.sources[f.rel] !== hash) throw new Error(`${f.rel}: sha256 ${hash} is not the pinned ${lock.sources[f.rel] || '(none: run with --pin)'}`);
      // An ambientCG zip: its maps unpacked beside it, from the pinned bytes.
      if (f.rel.endsWith('.zip')) {
        for (const [entry, bytes] of Object.entries(unzipSync(new Uint8Array(readFileSync(file))))) {
          if (!/^[\w.-]+\.(jpg|png)$/i.test(entry)) continue;
          const out = join(dirname(file), entry);
          if (!existsSync(out)) writeFileSync(out, bytes);
        }
      }
    }
  }
  if (pin) {
    // Who made each source (the licence file credits them, though CC0 does not ask it).
    const credits = {};
    for (const src of sourceList(kit)) {
      if (src.from === 'ambientcg') {
        // ambientCG names no author per asset: the library is Lennart Demes's.
        credits[src.id] = { name: src.id, authors: ['ambientCG (Lennart Demes)'], url: sourcePage(src) };
        continue;
      }
      const info = await getJson(`https://api.polyhaven.com/info/${src.id}`);
      credits[src.id] = { name: info.name, authors: Object.keys(info.authors || {}).sort(), url: sourcePage(src) };
    }
    lock.credits = Object.fromEntries(Object.entries(credits).sort(([a], [b]) => a.localeCompare(b)));
    lock.sources = Object.fromEntries(Object.entries(seen).sort(([a], [b]) => a.localeCompare(b)));
    writeLock(name, lock);
  }
  log(`${name}: ${sourceList(kit).length} sources, ${fetched} files downloaded, cache ${root}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop())) {
  const name = process.argv[2];
  if (!name) throw new Error('usage: node fetch.mjs <kit> [--pin]');
  await fetchKit(name, { pin: process.argv.includes('--pin') });
}
