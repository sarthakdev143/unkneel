// The music fetch: downloads the recordings the music is built from, reads every licence off
// its own page first, and unpacks the pack. The downloads stay outside the repo: they are
// untrusted data, and only the processed outputs are committed.
//
//   node tools/music/fetch.mjs --out <dir>
//
// Two sources, two checks (tools/music/sources.mjs):
//
//   - the Dark Sci-Fi Audio Pack: its page must carry the Public Domain Dedication, zero 1.0,
//     and link that licence. Anything else - a non-commercial clause, a share-alike - stops
//     the fetch.
//   - Kevin MacLeod on incompetech.com: every track page must carry the attribution code and
//     the Creative Commons Attribution 4.0 link, and none of the terms that licence does not
//     allow. The credit the licence asks for is taken from the page and kept with the track.
//
// The house rule: recorded or silent, and never a licence the player cannot ship with.

import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SOURCES, PACK_TRACKS, MACLEOD_TRACKS } from './sources.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  const v = args[i + 1];
  // A token starting '--' is the next flag, not this one's value (tools/lib/argv.mjs flag()).
  return i >= 0 && v !== undefined && !v.startsWith('--') ? v : null;
};
const OUT = opt('--out');
if (!OUT) {
  console.error('usage: node tools/music/fetch.mjs --out <dir>');
  process.exit(2);
}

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

/**
 * The licence a page has to carry, read off the page itself: the link to the licence and the
 * words that name it. A page that does not carry both stops the fetch.
 * @param {string} html @param {{link: string, text: string}} accept
 */
function licenceOnPage(html, accept) {
  const link = new RegExp(accept.link.replace(/[/.]/g, '\\$&'), 'i').test(html);
  const text = new RegExp(accept.text.replace(/[/.]/g, '\\$&'), 'i').test(html);
  return link && text;
}

/** The tempo tag a recording carries (the artist own BPM), read with ffprobe. */
function tempoTag(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=TBP', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const v = String(r.stdout || '').trim();
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  // --- the pack: its page, then the zip, then the tracks it holds ---------------------
  const pack = SOURCES.pack;
  console.log('reading the licence from ' + pack.page);
  const page = await fetchText(pack.page);
  if (!licenceOnPage(page, pack.accept)) {
    console.error('the page does not carry the ' + pack.licence + ' licence this build expects; stopping.');
    process.exit(3);
  }
  console.log('licence: ' + pack.licence + ' (read on the page)');

  const zip = join(OUT, 'ogg.zip');
  const bytes = await fetchFile(pack.file, zip);
  console.log('downloaded ' + (bytes / 1048576).toFixed(1) + ' MB');

  const unpacked = join(OUT, 'pack');
  mkdirSync(unpacked, { recursive: true });
  // bsdtar reads zips; unzip is not on every machine.
  const tar = spawnSync('tar', ['-xf', zip, '-C', unpacked], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error('tar could not unpack the pack');

  /** Every file in the unpacked pack, by its name. */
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
  for (const track of Object.values(PACK_TRACKS)) {
    const hit = found.get(track.file);
    if (!hit) { missing.push(track.file); continue; }
    const dest = join(OUT, track.file);
    if (hit !== dest) {
      rmSync(dest, { force: true });
      spawnSync('cmd', ['/c', 'copy', '/y', hit, dest], { stdio: 'ignore' });
    }
  }
  if (missing.length) {
    console.error('the pack did not carry: ' + missing.join(', '));
    process.exit(4);
  }
  console.log('unpacked ' + Object.keys(PACK_TRACKS).length + ' pack tracks into ' + OUT);

  // --- Kevin MacLeod: each track page, then the recording ---------------------------
  const mac = SOURCES.macleod;
  for (const track of Object.values(MACLEOD_TRACKS)) {
    console.log('reading the licence from ' + track.page);
    const html = await fetchText(track.page);
    if (!licenceOnPage(html, mac.accept)) {
      console.error('the page of ' + track.title + ' does not carry the ' + mac.licence + ' licence this build expects; stopping.');
      process.exit(3);
    }
    const refused = (mac.refuse || []).find((term) => new RegExp(term, 'i').test(html));
    if (refused) {
      console.error('the page of ' + track.title + ' carries "' + refused + '", a term this build does not ship; stopping.');
      process.exit(3);
    }
    const dest = join(OUT, track.file);
    if (!existsSync(dest)) {
      const url = mac.download + encodeURIComponent(track.file);
      const size = await fetchFile(url, dest);
      console.log('  ' + track.title + ': ' + (size / 1048576).toFixed(1) + ' MB');
    } else {
      console.log('  ' + track.title + ': already here (' + (statSync(dest).size / 1048576).toFixed(1) + ' MB)');
    }
    const bpm = tempoTag(dest);
    if (bpm === null || Math.abs(bpm - track.bpm) > 0.5) {
      console.error('the recording of ' + track.title + ' carries the tempo ' + bpm + ', not the ' + track.bpm + ' this build expects; stopping.');
      process.exit(5);
    }
    console.log('  ' + track.title + ': ' + mac.licence + ' (read on the page), ' + bpm + ' BPM (the recording own tag)');
  }
}

main().catch((err) => {
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
});
