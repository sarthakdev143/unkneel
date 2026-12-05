// The music fetch: downloads the pack the music comes from, reads its licence off the page first,
// and unpacks it. The downloads stay outside the repo: they are untrusted data, and only the
// processed outputs are committed.
//
//   node tools/music/fetch.mjs --out <dir>
//
// The licence is read from the page, not written here: the pack's page must say CC0 (the Creative
// Commons Public Domain Dedication, zero 1.0) and link that licence. Anything else - a non-commercial
// clause, a share-alike, a "non-commercial" tag - stops the fetch. The house's rule: recorded or
// silent, and never a licence the player cannot ship with.

import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PACK, TRACKS } from './sources.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const OUT = opt('--out');
if (!OUT) {
  console.error('usage: node tools/music/fetch.mjs --out <dir>');
  process.exit(2);
}

/** The licence the page must carry: the Public Domain Dedication, zero 1.0. */
const CC0_URL = 'creativecommons.org/publicdomain/zero/1.0';
const CC0_TEXT = 'CC0 Public Domain Dedication';

async function fetchText(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'unkneel-build/1.0 (asset fetch)' } });
  if (!r.ok) throw new Error(url + ' answered ' + r.status);
  return await r.text();
}

async function fetchFile(url, out) {
  const r = await fetch(url, { headers: { 'user-agent': 'unkneel-build/1.0 (asset fetch)' } });
  if (!r.ok) throw new Error(url + ' answered ' + r.status);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(out));
  return statSync(out).size;
}

async function main() {
  console.log('reading the licence from ' + PACK.page);
  const page = await fetchText(PACK.page);
  const licenceLink = new RegExp(CC0_URL.replace(/[/.]/g, '\\$&'), 'i').test(page);
  const licenceText = new RegExp(CC0_TEXT, 'i').test(page);
  if (!licenceLink || !licenceText) {
    console.error('the page does not carry the ' + PACK.licence + ' licence this build expects; stopping.');
    console.error('found licence mentions: ' + (page.match(/License\(s\):[\s\S]{0,400}/i) || ['none'])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    process.exit(3);
  }
  console.log('licence: ' + PACK.licence + ' (read on the page)');

  mkdirSync(OUT, { recursive: true });
  const zip = join(OUT, 'ogg.zip');
  const bytes = await fetchFile(PACK.file, zip);
  console.log('downloaded ' + (bytes / 1048576).toFixed(1) + ' MB');

  const unpacked = join(OUT, 'pack');
  mkdirSync(unpacked, { recursive: true });
  // bsdtar reads zips; unzip is not on every machine.
  const tar = spawnSync('tar', ['-xf', zip, '-C', unpacked], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error('tar could not unpack the pack');

  // The pack's own layout: the files are under a directory. Find them.
  const found = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else found.set(e.name, p);
    }
  };
  walk(unpacked);
  const missing = [];
  for (const track of Object.values(TRACKS)) {
    const hit = found.get(track.file);
    if (!hit) { missing.push(track.file); continue; }
    const dest = join(OUT, track.file);
    if (hit !== dest) rmSync(dest, { force: true });
    if (hit !== dest) {
      spawnSync('cmd', ['/c', 'copy', '/y', hit, dest], { stdio: 'ignore' });
    }
  }
  if (missing.length) {
    console.error('the pack did not carry: ' + missing.join(', '));
    process.exit(4);
  }
  console.log('unpacked ' + Object.keys(TRACKS).length + ' tracks into ' + OUT);
}

main().catch((err) => {
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
});
