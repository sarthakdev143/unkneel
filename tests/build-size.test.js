// The JS and CSS the first screen can reach from the built index.html (the entry, its
// modulepreloads, and every chunk those files name). Gzip of that set must stay
// within 10% of the size measured after the load-speed work. The only video the build ships is
// the map flyovers (client/public/art/flyover), each within FLYOVER_MAX_BYTES, and they load lazily:
// nothing in index.html or the initial JS and CSS carries or preloads one. The recorded sounds
// (audio/*.webm, Opus) are audio, not video: exactly the files sampleFiles.js lists, named by nothing
// up front. The build runs here, into
// a temp directory, the way server-static and server-seo serve a directory they made
// themselves: a checkout with no dist/, or a stale one, must not decide the result.
// Precompress is off for this build. It does not change the JS or CSS bytes, and brotli-11
// of the whole tree during the parallel suite blows the CPU budgets named in AGENTS.md.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScanSoldier, clearScanSoldier } from '../client/src/models/character/scanSoldier.js';
import { FLYOVERS, FLYOVER_MAX_BYTES } from '../client/src/ui/shell/livingPlate.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
/** @type {string} */
let DIST;
/** @type {string} */
let scratch;

/** `vite build` into `outDir`. Precompress stays off so the suite does not brotli the whole tree. */
function viteBuild(outDir) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [
      join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
      'build',
      '--outDir', outDir,
      '--logLevel', 'warn',
    ], {
      cwd: ROOT,
      env: { ...process.env, BREACHLINE_SKIP_PRECOMPRESS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const keep = (chunk) => {
      out = (out + chunk).slice(-8000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`vite build exited ${code}\n${out}`));
    });
  });
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'breachline-build-size-'));
  DIST = join(scratch, 'dist');
  await viteBuild(DIST);
}, { timeout: 180_000 });

after(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

/**
 * Gzip size (level 9) of the JS and CSS reachable from the built index.html,
 * measured after the load-speed pass (2026-11-18): 783007. The test fails above this plus 10%.
 * Raised once, by exactly what one change measured, never re-measured to a new size:
 *   +1529 (2026-11-22, protocol 15): the snapshot reader the client needs to rebuild the binary
 *   deltas (shared/protocol.js createSnapshotReader, shared/wire.js ByteReader). main was at 861194
 *   of the 861308 limit; with the reader 862723. The writing side stays out of the client bundle.
 */
const INITIAL_JS_CSS_GZIP = 783007 + 1529;

const ASSET = /["']([^"']+\.(?:js|css))(?:\?[^"']*)?["']/g;

/**
 * Dist paths a quoted reference might mean. Vite's dep map stores `assets/x.js`
 * from the dist root, while static imports are relative to the chunk (`./x.js`).
 * @returns {string[]}
 */
function candidateRefs(fromFile, ref) {
  const clean = ref.split('?')[0].split('#')[0];
  if (!clean || /^(?:[a-z]+:|\/\/)/i.test(clean)) return [];
  const raw = clean.startsWith('/')
    ? [join(DIST, clean.slice(1))]
    : [resolve(dirname(fromFile), clean), join(DIST, clean)];
  const out = [];
  for (const abs of raw) {
    const rel = relative(DIST, abs);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue;
    out.push(abs);
  }
  return out;
}

/** JS and CSS files linked, directly or through another reached file, from index.html. */
async function initialAssets() {
  const index = join(DIST, 'index.html');
  try {
    await stat(index);
  } catch {
    assert.fail('the temp vite build wrote no index.html');
  }
  const seen = new Set();
  const queue = [index];
  /** @type {string[]} */
  const files = [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (file.endsWith('.js') || file.endsWith('.css')) files.push(file);
    for (const match of text.matchAll(ASSET)) {
      for (const abs of candidateRefs(file, match[1])) {
        if (seen.has(abs)) continue;
        if (!abs.endsWith('.js') && !abs.endsWith('.css') && !abs.endsWith('.html')) continue;
        try {
          if (!(await stat(abs)).isFile()) continue;
        } catch {
          continue;
        }
        queue.push(abs);
        break;
      }
    }
  }
  return files;
}

test('initial JS and CSS stay within 10% of the measured gzip size', async () => {
  const files = await initialAssets();
  assert.ok(files.length > 0, 'index.html linked no JS or CSS');
  let actual = 0;
  for (const file of files) actual += gzipSync(await readFile(file), { level: 9 }).length;
  const limit = Math.ceil(INITIAL_JS_CSS_GZIP * 1.1);
  assert.ok(actual <= limit, `initial JS+CSS gzip is ${actual} bytes; budget is ${limit} (${INITIAL_JS_CSS_GZIP} + 10%)`);
});

/** Every file under `dir` (relative paths, forward slashes). */
async function walk(dir, rel = '') {
  const out = [];
  for (const ent of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...(await walk(dir, path)));
    else out.push(path);
  }
  return out;
}

/**
 * The recorded sounds (CONTRACT 9.11) are Opus in WebM under audio/: audio, not video. Exactly the
 * files sampleFiles.js lists, so no video can hide among them.
 */
const SOUND_FILES = new Set(Object.values(SAMPLE_FILES).flatMap((e) => e.files.map((f) => `audio/${f}.webm`)));
const isVideo = (p) => /\.(mp4|webm|mov|m4v)$/i.test(p) && !SOUND_FILES.has(p);

test('the recorded sounds are the only WebM files under audio/, and nothing names them up front', async () => {
  const webm = (await walk(DIST)).filter((p) => p.startsWith('audio/') && /\.webm$/i.test(p)).sort();
  assert.deepEqual(webm, [...SOUND_FILES].sort());
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /audio\/[a-z0-9-]+\.(?:webm|mp3)/i, 'index.html neither preloads nor names a sound file');
});

test('the build ships only the map flyovers as video, each within its budget', async () => {
  const videos = (await walk(DIST)).filter(isVideo).sort();
  assert.deepEqual(videos, Object.values(FLYOVERS).sort(), 'no stray video in the build (old loops, unlisted renders)');
  for (const file of videos) {
    const { size } = await stat(join(DIST, file));
    assert.ok(size <= FLYOVER_MAX_BYTES, `${file} is ${size} bytes; the budget is ${FLYOVER_MAX_BYTES}`);
  }
});

test('the flyovers load lazily: index.html names no video, the initial JS and CSS carry none', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /\.(?:mp4|webm|mov|m4v)\b/i, 'index.html neither preloads nor embeds a video');
  const files = await initialAssets();
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /data:video\//, `${relative(DIST, file)} inlines no video`);
    assert.doesNotMatch(text, /assets\/[^"'\s]*\.(?:mp4|webm|mov|m4v)/, `${relative(DIST, file)} imports no video as a bundled asset`);
  }
  // Public files, fetched by URL only when a loop starts (shell/livingPlate.js).
  for (const v of (await walk(DIST)).filter(isVideo)) {
    assert.ok(v.startsWith('art/flyover/'), `${v} is a public flyover, not a bundled asset`);
  }
});

/**
 * The fonts the build ships (CONTRACT 10.3): Archivo, the one UI family, a variable file per
 * subset, and Barlow Condensed 700 for the lettering baked into the world. Before the Archivo pass
 * (2026-11-20) it was 28 files and 426,168 bytes (Barlow, Barlow Condensed, Saira Semi Condensed).
 */
const FONT_FILES = [
  /^assets\/archivo-latin-wdth-wght-normal-[\w-]+\.woff2$/,
  /^assets\/archivo-latin-ext-wdth-wght-normal-[\w-]+\.woff2$/,
  /^assets\/archivo-vietnamese-wdth-wght-normal-[\w-]+\.woff2$/,
  /^assets\/barlow-condensed-latin-700-normal-[\w-]+\.woff2$/,
];
/** All four files together; a page of latin text downloads only Archivo latin (90 KB) and the stencil face. */
const FONT_MAX_BYTES = 240_000;

test('the build ships four font files, Archivo and the stencil face, within the budget', async () => {
  const fonts = (await walk(DIST)).filter((p) => /\.(woff2?|ttf|otf|eot)$/i.test(p)).sort();
  assert.equal(fonts.length, FONT_FILES.length, `fonts in the build: ${fonts.join(', ')}`);
  for (const want of FONT_FILES) assert.ok(fonts.some((f) => want.test(f)), `the build ships ${want}`);
  let bytes = 0;
  for (const f of fonts) bytes += (await stat(join(DIST, f))).size;
  assert.ok(bytes <= FONT_MAX_BYTES, `fonts total ${bytes} bytes; the budget is ${FONT_MAX_BYTES}`);
});

test('the built index.html preloads the one Archivo file the first screen needs, the one the CSS names', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const preloads = [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]).filter((l) => /as="font"/.test(l));
  assert.equal(preloads.length, 1, preloads.join('\n'));
  const href = preloads[0].match(/href="([^"]+)"/)[1];
  assert.match(href, /assets\/archivo-latin-wdth-wght-normal-[\w-]+\.woff2$/);
  assert.match(preloads[0], /crossorigin/, 'a font preload is a CORS request, as the @font-face fetch is');
  const name = href.slice(href.lastIndexOf('/') + 1);
  const css = [];
  for (const file of await initialAssets()) if (file.endsWith('.css')) css.push(await readFile(file, 'utf8'));
  assert.ok(css.some((text) => text.includes(name)), `${name} is the file fonts.css names, so it downloads once`);
});

/** Inline scripts of a built page, in order. */
function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc\s*=/i.test(m[1]) && !/type\s*=\s*["']application\/ld\+json["']/i.test(m[1]))
    .map((m) => m[2]);
}

/**
 * The hrefs the soldier preload script appends for this query string.
 * The script assigns `link.href` before the browser resolves it, which is the URL it asks for.
 * @param {string} html
 * @param {string} search
 * @returns {string[]}
 */
function soldierPreloadHrefs(html, search) {
  const body = inlineScripts(html).find((s) => s.includes('soldier.bin'));
  assert.ok(body, 'built index.html has no soldier preload script');
  /** @type {string[]} */
  const hrefs = [];
  const document = {
    head: { appendChild(link) { hrefs.push(link.href); } },
    createElement() { return {}; },
  };
  const run = new Function('document', 'location', 'URLSearchParams', body);
  run(document, { search }, URLSearchParams);
  return hrefs;
}

/** Every URL `loadScanSoldier` requests for the default page-relative base. */
async function soldierLoaderUrls() {
  const bin = await readFile(join(ROOT, 'client', 'public', 'models', 'soldier', 'soldier.bin'));
  const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  /** @type {string[]} */
  const urls = [];
  try {
    const ok = await loadScanSoldier({
      timeoutMs: 5000,
      fetchImpl: async (url) => {
        urls.push(String(url));
        return { ok: true, arrayBuffer: async () => buffer };
      },
      loadTexture: async (url) => {
        urls.push(String(url));
        return { dispose() {} };
      },
    });
    assert.equal(ok, true, 'loadScanSoldier did not accept soldier.bin');
  } finally {
    clearScanSoldier();
  }
  return urls;
}

test('soldier preload hrefs in the built index.html are the urls the loader requests', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const preloads = soldierPreloadHrefs(html, '');
  const requested = await soldierLoaderUrls();
  assert.deepEqual([...preloads].sort(), [...requested].sort());
  assert.equal(soldierPreloadHrefs(html, '?classicsoldier=1').length, 0, '?classicsoldier=1 preloads nothing');
});

test('the build ships the licences of what it bundles, each once (Phosphor, MIT; Archivo and Barlow Condensed, OFL; the ambientCG detail textures, CC0) under licenses/, with a page that links them', async () => {
  const { LICENSES } = await import('../client/src/ui/shell/licenses.js');
  assert.deepEqual(LICENSES.map((l) => l.file).sort(), ['archivo-OFL.txt', 'barlow-condensed-OFL.txt', 'phosphor.txt', 'textures-CC0.txt']);
  const index = await readFile(join(DIST, 'licenses', 'index.html'), 'utf8');
  for (const l of LICENSES) {
    const shipped = await readFile(join(DIST, 'licenses', l.file), 'utf8');
    const source = await readFile(fileURLToPath(new URL(`../${l.source}`, import.meta.url)), 'utf8');
    assert.equal(shipped, source, `${l.file} is the licence beside the source`);
    assert.ok(index.includes(`href="${l.file}"`), `the page links ${l.file}`);
    assert.ok(index.includes(l.name), `and names ${l.name}`);
  }
  const phosphor = await readFile(join(DIST, 'licenses', 'phosphor.txt'), 'utf8');
  assert.match(phosphor, /MIT License/);
  assert.match(phosphor, /Copyright \(c\) 2023 Phosphor Icons/);
  const textures = await readFile(join(DIST, 'licenses', 'textures-CC0.txt'), 'utf8');
  assert.match(textures, /CC0 1\.0 Universal/);
  for (const asset of ['Concrete040', 'Asphalt031', 'PaintedMetal004']) assert.ok(textures.includes(`https://ambientcg.com/a/${asset}`), `names ${asset} with its page`);
  assert.deepEqual((await readdir(join(DIST, 'licenses'))).filter((n) => !/\.(br|gz)$/.test(n)).sort(), ['archivo-OFL.txt', 'barlow-condensed-OFL.txt', 'index.html', 'phosphor.txt', 'textures-CC0.txt'], 'nothing twice');
});

test('the close-range detail textures ship as hashed JPEG assets, one per class and size, within their budget, and nothing names them up front', async () => {
  const { DETAIL_CLASSES, DETAIL_SIZES, DETAIL_MAX_BYTES } = await import('../client/src/materials/detail.js');
  const files = (await walk(DIST)).filter((p) => /^assets\/(stone|granular|metal)-(256|512)-[\w-]+\.jpg$/.test(p)).sort();
  const sizes = [...new Set(Object.values(DETAIL_SIZES).filter((n) => n > 0))];
  assert.equal(files.length, Object.keys(DETAIL_CLASSES).length * sizes.length, `one file per class and size (${files.join(', ')})`);
  let bytes = 0;
  for (const file of files) {
    const { size } = await stat(join(DIST, file));
    const px = Number(/-(256|512)-/.exec(file)[1]);
    assert.ok(size <= DETAIL_MAX_BYTES[px], `${file} is ${size} bytes; the budget at ${px} px is ${DETAIL_MAX_BYTES[px]}`);
    bytes += size;
  }
  assert.ok(bytes <= DETAIL_MAX_BYTES.total, `all detail textures: ${bytes} bytes (budget ${DETAIL_MAX_BYTES.total})`);
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /(stone|granular|metal)-(256|512)-[\w-]+\.jpg/, 'index.html neither preloads nor names one');
});
