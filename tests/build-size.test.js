// Two gzip budgets for the built JS and CSS (2026-11-22): the first load (what boot loads: the entry,
// its modulepreloads and stylesheets, everything the entry names, and their static imports) within
// 10% of the size measured after the load-speed work, and the total (every chunk the page can
// reach, lazy ones included) within 10% of main's total when the two were split. The only video the build ships is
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
import { existsSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScanSoldier, clearScanSoldier } from '../client/src/models/character/scanSoldier.js';
import { collectPrecompressible } from '../server/precompress.js';
import { FLYOVERS, FLYOVER_MAX_BYTES } from '../client/src/ui/shell/livingPlate.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { SLOTS as MUSIC_SLOTS } from '../tools/music/sources.mjs';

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
      env: { ...process.env, UNKNEEL_SKIP_PRECOMPRESS: '1' },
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
  scratch = await mkdtemp(join(tmpdir(), 'unkneel-build-size-'));
  DIST = join(scratch, 'dist');
  await viteBuild(DIST);
  // The world assets (CONTRACT 9.7) come from a cache; a first build after a change to the map,
  // mesher or bake code makes them again (about a minute of CPU on the owner's laptop).
}, { timeout: 480_000 });

after(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

/**
 * Two budgets, gzip (level 9) of built JS and CSS:
 *   - FIRST LOAD: what boot loads. The entry script, its modulepreloads and stylesheets
 *     (index.html), EVERYTHING the entry itself names (its static imports, and its import()s and
 *     preload map too: boot loads every subsystem through import(), app.js), and what any of those
 *     import statically. Measured after the load-speed pass (2026-11-18); the test fails above it
 *     plus 10%.
 *   - TOTAL: every JS and CSS file the page can reach: the first load plus the lazy chunks, those a
 *     non-entry chunk reaches only through import() (Training's knife lab, the lobby preview). The
 *     bytes a player who visits every screen downloads. Baselined at main's total on 2026-11-22
 *     (d3b2d23: 861,194 bytes, measured as the one budget then was), plus 10%, when the budgets split.
 *     Re-baselined for the release-e features (2026-12-05: the killcam, Play of the Match, MOST
 *     WANTED, the progression and the two new maps): 966,526 bytes measured, plus 10% as before. The
 *     first load is not moved past its own budget by them (821,727 bytes, under the 861,307 cap): what
 *     grew is the code a player reaches only on a screen, not the boot every player pays for.
 *     Re-baselined 2026-12-16 for Waves 2-3 (two-site Demolition, rejoin grace, spectator seats,
 *     blob shadows): 861,446 bytes measured, plus 10% as before. The knifeOld deletion (Tier 5)
 *     shrank only the lazy total, never the boot.
 *     TOTAL re-baselined 2026-12-21 (the CRITIQUE fix lanes: the revive-channel pose, the grenade
 *     sphere sweep, the muzzle world hand-off, cross-tab settings): 1,064,504 bytes measured,
 *     plus 10% as before. The first load is unchanged (861,446): what grew is lazy/sim code a
 *     player reaches in a match, not the boot every player pays for.
 */
const FIRST_LOAD_GZIP = 861446;
const TOTAL_GZIP = 1064504;
/**
 * The world assets (CONTRACT 9.7, 2026-11-23): not JS, not in the budgets above, and counted here.
 * They are gzip already, so the bytes on disk are the bytes sent. A first match downloads one mesh
 * and one light file; the whole set is every map at every preset's ray count. Measured at 1,250 KB
 * (sandhaven, the largest map, at 8 rays) and 5,680 KB, plus 10%.
 * Re-baselined for the two new maps (maps 2026-11-30, Cordon and Bluestone): each map's files (its
 * mesh and every light file) stay within WORLD_MAP_BYTES (Sandhaven, the largest today, is 2,349 KB),
 * and the whole set within the four maps of 2026-11-23 (5,679 KB) plus two maps at that cap. A
 * player still downloads one mesh and one light: WORLD_FIRST_MATCH_BYTES does not move.
 */
const WORLD_FIRST_MATCH_BYTES = 1375000;
const WORLD_MAP_BYTES = 2600000;
const WORLD_TOTAL_BYTES = 10900000;
/**
 * The texture worker (materials/genWorker.js, CONTRACT 9.5): a module worker is named in its chunk
 * by a template literal, which the reachability scan above does not follow, so the total does not
 * see it; it has a budget of its own. Measured at 38,081 bytes gzip on 2026-11-23, plus 10%.
 */
const TEXTURE_WORKER_GZIP = 41900;
/**
 * fx's sheet worker (fx/sheetWorker.js, CONTRACT 9.10, load-2): the sprite atlas and the bullet-hole
 * sheet painted off the main thread. Measured at 4,718 bytes gzip on 2026-11-26, plus 10%.
 */
const SHEET_WORKER_GZIP = 5190;
/**
 * The whole build and all recorded audio together (2026-12-21, measured in the one fresh temp build
 * below): every file under dist/ is 51,702,131 bytes in 1,498 files; audio/ in both formats is
 * 9,127,767 bytes in 1,174 files (.webm 3,848,027 + .mp3 5,279,740). The per-block audio budgets
 * (audio-samples, audio-world, audio-foley) pin clips one by one; the folder total in both formats
 * (MP3 copies included) is pinned by the audio-total test below, so folder growth escapes neither.
 * Each cap is the measured bytes plus 10%, as for the JS and CSS budgets above.
 * Re-baselined (2026-12-23, DS295): five ElevenLabs emitter takes joined the audio folder
 * (+570,868 B in both formats, 10 files, no other byte changed), so audio/ is 9,698,635 bytes
 * (.webm 4,073,531 + .mp3 5,625,104 by tools/sfx/manifest.mjs) and dist/ grows by the same delta.
 * DS294 then added ammo:land (2 takes) and distant:hydra variant 4 (+32,961 B both formats,
 * 6 files), taking audio/ to 9,731,596 bytes (.webm 4,087,616 + .mp3 5,643,980).
 * DS299 (2026-12-24) then dropped the redundant second take of eleven distant:* ids (the
 * Mantis, four distinct recordings, keeps its four): -181,430 B both formats, 22 files,
 * taking audio/ to 9,550,166 bytes (.webm 4,011,046 + .mp3 5,539,120 by tools/sfx/manifest.mjs);
 * dist/ falls by the same delta. 22 files is the portal-cap lever: 1,514 -> 1,492 files.
 * Re-baselined (2026-12-28, bundled portal-cap slice): the eight voice lines' .webm copies
 * (-82,870 B, 8 files; they ship MP3 only now) and DS295's five emitter alternates (-570,868 B
 * both formats, 10 files) were deleted: -653,738 B and -18 files in all, taking audio/ to
 * 8,896,428 bytes in 1,150 files (.webm 3,702,672 + .mp3 5,193,756 by tools/sfx/manifest.mjs);
 * dist/ falls by the same delta. With the precompress floor at 1 MiB (0 predicted .br
 * siblings), the predicted shipped total is 1,480 files (was 1,499 at the 512 KiB floor).
 */
const DIST_TOTAL_BYTES = 51470792;
const AUDIO_TOTAL_BYTES = 8896428;
/**
 * Portal bundle gate (docs/PORTALS.md, CrazyGames requirements, read 2026-12-18): "Keep the complete
 * build at or below 250 MB, at or below 1,500 files, and initial download at or below 50 MB".
 * Caps are the published limits themselves, not a measured baseline plus 10% (no local build
 * measured them: this file builds on CI per the compute rule); the asserts below print measured
 * against cap on failure. MB is decimal (1 MB = 1,000,000 bytes), the stricter reading.
 * - build files: every file under dist/.
 * - build bytes: raw on-disk byte size of every file under dist/ (precompress is off).
 * - initial download: raw on-disk byte size of the first-load JS and CSS set above (entry, its
 *   preloads and stylesheets, everything the entry names, their static imports) plus the soldier
 *   preload (soldier.bin and the LOD0 maps the index.html script preloads). Fonts, audio, HTML and
 *   other public files are outside that set and not counted here.
 */
const PORTAL_MAX_FILES = 1500;
const PORTAL_MAX_BUILD_BYTES = 250 * 1000 * 1000;
const PORTAL_MAX_INITIAL_BYTES = 50 * 1000 * 1000;

// And import(`./x.js`): the build writes a chunk's own import() with backticks, and a lazy chunk with
// no preload map entry (the texture worker's client; the world assets' codec is preloaded by index.html too) is named nowhere else.
// Module workers (`new URL(\`...\`)`) are not followed: each has a budget of its own below.
const ASSET = /["']([^"']+\.(?:js|css))(?:\?[^"']*)?["']|import\(`([^`$]+\.js)`\)/g;
/** A static import or re-export in a built chunk: `import{a}from"./x.js"`, `import"./x.js"`, `export{a}from"./x.js"`; never `import("./x.js")`. */
const STATIC_IMPORT = /\b(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']([^"']+\.(?:js|css))["']/g;

/**
 * Dist paths a quoted reference might mean. Vite's dep map stores `assets/x.js`
 * from the dist root, while static imports are relative to the chunk (`./x.js`).
 * @returns {string[]}
 */
function candidateRefs(dist, fromFile, ref) {
  const clean = ref.split('?')[0].split('#')[0];
  if (!clean || /^(?:[a-z]+:|\/\/)/i.test(clean)) return [];
  const raw = clean.startsWith('/')
    ? [join(dist, clean.slice(1))]
    : [resolve(dirname(fromFile), clean), join(dist, clean)];
  const out = [];
  for (const abs of raw) {
    const rel = relative(dist, abs);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue;
    out.push(abs);
  }
  return out;
}

/** What a built index.html loads by itself: its module scripts (the entries), modulepreloads and stylesheets. */
function htmlLoads(html) {
  const entries = [];
  const others = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    if (!/\btype\s*=\s*["']module["']/i.test(m[1])) continue;
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[1]);
    if (src) entries.push(src[1]);
  }
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    if (!/\brel\s*=\s*["'](?:modulepreload|stylesheet)["']/i.test(m[1])) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(m[1]);
    if (href) others.push(href[1]);
  }
  return { entries, others };
}

/**
 * JS and CSS files a built index.html reaches. With `firstLoad`: what index.html loads, everything
 * an entry names (static or dynamic), and the static imports of all of those; a chunk reached only
 * through a non-entry chunk's import() is lazy and left out. Otherwise (the total): every quoted
 * .js / .css reference followed through every reached file.
 * @param {string} dist @param {{firstLoad?: boolean}} [opts]
 */
async function reachable(dist, { firstLoad = false } = {}) {
  const index = join(dist, 'index.html');
  try {
    await stat(index);
  } catch {
    assert.fail('the temp vite build wrote no index.html');
  }
  const seen = new Set();
  const entries = new Set();
  /** @type {string[]} */
  const files = [];
  const queue = [];
  // Every path the reference might mean: one that is no file is dropped when it is taken.
  const push = (from, ref, entry = false) => {
    for (const abs of candidateRefs(dist, from, ref)) {
      if (!/\.(?:js|css|html)$/.test(abs)) continue;
      if (entry) entries.add(abs);
      if (!seen.has(abs)) queue.push(abs);
    }
  };
  if (firstLoad) {
    const { entries: e, others } = htmlLoads(await readFile(index, 'utf8'));
    for (const ref of e) push(index, ref, true);
    for (const ref of others) push(index, ref);
  } else queue.push(index);
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try {
      if (!(await stat(file)).isFile()) continue;
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (file.endsWith('.js') || file.endsWith('.css')) files.push(file);
    if (firstLoad && !file.endsWith('.js')) continue;
    // The first load follows everything an entry names, and only static imports from any other chunk.
    for (const match of text.matchAll(!firstLoad || entries.has(file) ? ASSET : STATIC_IMPORT)) push(file, match[1] ?? match[2]);
  }
  return files;
}
/** Every JS and CSS file the built page can reach (the total). */
const initialAssets = () => reachable(DIST);

async function gzipTotal(files) {
  let n = 0;
  for (const file of files) n += gzipSync(await readFile(file), { level: 9 }).length;
  return n;
}

test('first load: what boot loads (the entry, its preloads and stylesheets, all it names, their static imports) stays within 10% of the measured gzip size', async () => {
  const files = await reachable(DIST, { firstLoad: true });
  assert.ok(files.length > 0, 'index.html linked no JS or CSS');
  const actual = await gzipTotal(files);
  const limit = Math.ceil(FIRST_LOAD_GZIP * 1.1);
  assert.ok(actual <= limit, `first-load JS+CSS gzip is ${actual} bytes; budget is ${limit} (${FIRST_LOAD_GZIP} + 10%)`);
});

test('total: every JS and CSS file the page can reach, lazy chunks included, stays within 10% of main\'s total of 2026-11-22', async () => {
  const files = await initialAssets();
  const actual = await gzipTotal(files);
  const limit = Math.ceil(TOTAL_GZIP * 1.1);
  assert.ok(actual <= limit, `total JS+CSS gzip is ${actual} bytes; budget is ${limit} (${TOTAL_GZIP} + 10%)`);
  const first = await reachable(DIST, { firstLoad: true });
  assert.ok(first.every((f) => files.includes(f)), 'the first load is part of the total');
});

test('portal budgets (CrazyGames, docs/PORTALS.md): the build is within 1,500 files and 250 MB, the initial download within 50 MB', async () => {
  const files = await walk(DIST);
  let buildBytes = 0;
  for (const f of files) buildBytes += (await stat(join(DIST, f))).size;
  // This build skips precompress (CPU), but the shipped build mints .br siblings the cap
  // counts too: predict them with the writer's own eligibility (collectPrecompressible)
  // and assert the shipped total, not just this tree's.
  const siblings = (await collectPrecompressible(DIST)).length;
  assert.ok(files.length + siblings <= PORTAL_MAX_FILES, `the shipped build would have ${files.length} files + ${siblings} predicted .br siblings = ${files.length + siblings}; portal cap is ${PORTAL_MAX_FILES}`);
  assert.ok(buildBytes <= PORTAL_MAX_BUILD_BYTES, `the build is ${buildBytes} bytes; portal cap is ${PORTAL_MAX_BUILD_BYTES} (250 MB)`);
  const initial = await reachable(DIST, { firstLoad: true });
  let initialBytes = 0;
  for (const f of initial) initialBytes += (await stat(f)).size;
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  for (const href of soldierPreloadHrefs(html, '')) initialBytes += (await stat(join(DIST, href.replace(/^\//, '')))).size;
  assert.ok(initialBytes <= PORTAL_MAX_INITIAL_BYTES, `initial download (first-load JS+CSS + soldier preload) is ${initialBytes} bytes; portal initial-download cap is ${PORTAL_MAX_INITIAL_BYTES} (50 MB)`);
});

test('total dist: every file the build ships stays within 10% of the 2026-12-24 measurement', async () => {
  const files = await walk(DIST);
  let bytes = 0;
  for (const f of files) bytes += (await stat(join(DIST, f))).size;
  const limit = Math.ceil(DIST_TOTAL_BYTES * 1.1);
  assert.ok(bytes <= limit, `dist total is ${bytes} bytes in ${files.length} files; budget is ${limit} (${DIST_TOTAL_BYTES} + 10%)`);
});

test('audio total: the recorded sounds in both formats together stay within 10% of the 2026-12-24 measurement', async () => {
  const files = (await walk(DIST)).filter((f) => f.startsWith('audio/') && /\.(webm|mp3)$/i.test(f));
  let bytes = 0;
  for (const f of files) bytes += (await stat(join(DIST, f))).size;
  const limit = Math.ceil(AUDIO_TOTAL_BYTES * 1.1);
  assert.ok(bytes <= limit, `audio total (both formats) is ${bytes} bytes in ${files.length} files; budget is ${limit} (${AUDIO_TOTAL_BYTES} + 10%)`);
});

test('the split: everything the entry names is first load (static, import(), its preload map); a non-entry chunk\'s import() is lazy', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'unkneel-split-'));
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(dist, 'assets'));
    const put = (name, text) => writeFile(join(dist, name), text);
    await put('index.html', '<!doctype html><script type="module" crossorigin src="/assets/main-A.js"></script>'
      + '<link rel="modulepreload" crossorigin href="/assets/pre-B.js"><link rel="stylesheet" href="/assets/main-C.css">'
      + '<link rel="icon" href="/favicon.svg">');
    // The entry: a static import, a side-effect import, an import() (boot's subsystems) and a preload map.
    await put('assets/main-A.js', 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/mapped-H.js","assets/sub-L.css"])))=>i.map(i=>d[i]);'
      + 'import{t as a}from"./stat-D.js";import"./side-E.js";const l=()=>import("./sub-F.js");export{a as b};');
    await put('assets/pre-B.js', 'export{x}from"./reexp-I.js";const p=()=>import("./prelazy-K.js");');
    await put('assets/main-C.css', 'body{color:red}');
    await put('assets/stat-D.js', 'export const t=1;');
    await put('assets/side-E.js', 'window.x=1;');
    await put('assets/reexp-I.js', 'export const x=2;');
    // A subsystem boot import()s: its static import is first load, its own import() is lazy (as Training's knife lab).
    await put('assets/sub-F.js', 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/lazymap-M.js"])))=>i.map(i=>d[i]);'
      + 'import{t}from"./subdep-G.js";const k=()=>import("./lazy-J.js");export const z=t;');
    await put('assets/subdep-G.js', 'export const t=3;');
    await put('assets/mapped-H.js', 'export const h=4;');
    await put('assets/sub-L.css', 'p{color:blue}');
    await put('assets/lazy-J.js', 'import{q}from"./lazydep-N.js";export const j=q;');
    await put('assets/lazydep-N.js', 'export const q=5;');
    await put('assets/prelazy-K.js', 'export const k=6;');
    await put('assets/lazymap-M.js', 'export const m=7;');
    const names = async (opts) => (await reachable(dist, opts)).map((f) => relative(join(dist, 'assets'), f)).sort();
    const first = ['main-A.js', 'main-C.css', 'mapped-H.js', 'pre-B.js', 'reexp-I.js', 'side-E.js', 'stat-D.js', 'sub-F.js', 'sub-L.css', 'subdep-G.js'];
    assert.deepEqual(await names({ firstLoad: true }), first);
    assert.deepEqual(await names(), [...first, 'lazy-J.js', 'lazydep-N.js', 'lazymap-M.js', 'prelazy-K.js'].sort());
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test('Training\'s code is lazy: the offline authority and its knife lab are in the total, not in the first load', async () => {
  // Vite names a chunk after the module it starts from: game/offline.js and game/knifeLab.js.
  const chunk = (files, name) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.js$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const name of ['offline', 'knifeLab']) {
    assert.equal(chunk(first, name), false, `${name}: not in the first load (nor modulepreloaded by index.html)`);
    assert.equal(chunk(all, name), true, `${name}: a chunk of its own, in the total`);
  }
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/(?:offline|knifeLab)-[\w-]+\.js"/, 'index.html preloads neither');
});

test('the knife\'s choreography is lazy: the knife (view/knifeArc.js), a chunk the viewmodel import()s after boot', async () => {
  const chunk = (files, name) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.js$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  assert.equal(chunk(first, 'knifeArc'), false, 'knifeArc: not in the first load');
  assert.equal(chunk(all, 'knifeArc'), true, 'knifeArc: a chunk of its own, in the total');
  assert.equal(chunk(all, 'knifeOld'), false, 'knifeOld: deleted (Tier 5), no chunk at all');
  assert.equal(chunk(all, 'actions'), false, 'the knife splits nothing of the rig out of it');
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/knifeArc-[\w-]+\.js"/, 'index.html preloads neither');
});

test('the frag model is lazy: models/weapons/frag.js is a chunk of its own in the total, not in the first load', async () => {
  // The weapon-model registry reaches frag.js only through its lazy glob; flash.js and smoke.js
  // import the shared fuze leaf (models/weapons/fuze.js), not frag.js, so no static edge from a
  // first-load chunk (the registry included) pulls the frag model in. The build names each of
  // the six equipment models its own chunk (vite.config.js codeSplitting: a dynamic name() for
  // models/weapons/{frag,flash,smoke,knife,shell_12g,speedloader_44}.js only), so frag-[hash]
  // (and flash/smoke likewise) must stay out of the first load and out of index.html's preloads.
  // The guns and the registry/support files (index, parts, fuze, preview, lib/**) keep the one
  // weapon-models chunk: it is the boot subsystem app.js dynamic-imports at boot (its init
  // load()s every model through it), so it legitimately is in the first load.
  const chunk = (files, name) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.js$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const name of ['frag', 'flash', 'smoke']) {
    assert.equal(chunk(first, name), false, `${name}: not in the first load`);
    assert.equal(chunk(all, name), true, `${name}: a chunk of its own, in the total`);
  }
  assert.equal(chunk(first, 'weapon-models'), true, 'weapon-models: the boot registry/support chunk, in the first load');
  assert.equal(chunk(all, 'weapon-models'), true, 'weapon-models: in the total');
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/(?:frag|flash|smoke)-[\w-]+\.js"/, 'index.html does not preload frag, flash or smoke');
});

test('CrazyGames\' features are lazy: the game subsystem import()s them on a CrazyGames page only (CONTRACT 9.14)', async () => {
  // platform/crazygames.js with its word filter: a chunk of its own, in the total, never in the first load.
  const chunk = (files) => files.some((f) => /[\\/]crazygames-[\w-]+\.js$/.test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  assert.equal(chunk(first), false, 'crazygames: not in the first load (nor modulepreloaded by index.html)');
  assert.equal(chunk(all), true, 'crazygames: a chunk of its own, in the total');
  assert.equal(first.some((f) => /[\\/]wordFilter-[\w-]+\.js$/.test(f)), false, 'the word list is not a first-load chunk either');
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/crazygames-[\w-]+\.js"/, 'index.html does not preload it');
});

test('the Match report is lazy: its code and its sheet are a chunk of their own, in the total, not in the first load', async () => {
  // The post-match screen import()s matchReport.js (CONTRACT 9.12): the report's model, view and report.css.
  const chunk = (files, ext) => files.some((f) => new RegExp(`[\\\\/]matchReport-[\\w-]+\\.${ext}$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const ext of ['js', 'css']) {
    assert.equal(chunk(first, ext), false, `matchReport .${ext}: not in the first load`);
    assert.equal(chunk(all, ext), true, `matchReport .${ext}: in the total`);
  }
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/matchReport-[\w-]+\.(?:js|css)"/, 'index.html preloads neither');
});

test('Profile is lazy: its code is a chunk of its own, in the total, not in the first load; its sheets stay in the first load', async () => {
  // The shell import()s panelProfile.js (with progressKit.js) the first time Profile is asked for, and while a match loads
  // (CONTRACT 9.12). The profile rules ride gentle.css's tail and progress.css (shell-wide
  // tokens) stay in the shell's first-load sheet (Tier 5.5; Sign in has no rules of its own).
  const chunk = (files, ext) => files.some((f) => new RegExp(`[\\\\/]panelProfile-[\\w-]+\\.${ext}$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  assert.equal(chunk(first, 'js'), false, 'panelProfile .js: not in the first load');
  assert.equal(chunk(all, 'js'), true, 'panelProfile .js: in the total');
  assert.equal(chunk(all, 'css'), false, 'no sheet of its own: what it styles with is in the first load');
  const sheets = [];
  for (const f of first) if (f.endsWith('.css')) sheets.push(await readFile(f, 'utf8'));
  for (const rule of ['.sh-prof', '.sh-swatch', '.sh-badge']) assert.ok(sheets.some((t) => t.includes(rule)), `${rule} is styled from the first load`);
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/panelProfile-[\w-]+\.js"/, 'index.html does not preload it');
});

test('Challenges and the Private room are lazy (firstrun-2): chunks of their own, in the total, not in the first load; their sheet stays in the first load', async () => {
  // Home-only panels: the shell import()s panelChallenges.js and panelRoom.js the first time each is asked for, and
  // while a match loads (CONTRACT 9.12). challenges.css, which styles both, stays in the shell's sheet.
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const name of ['panelChallenges', 'panelRoom']) {
    const chunk = (files, ext) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.${ext}$`).test(f));
    assert.equal(chunk(first, 'js'), false, `${name} .js: not in the first load`);
    assert.equal(chunk(all, 'js'), true, `${name} .js: in the total`);
    assert.equal(chunk(all, 'css'), false, `${name}: no sheet of its own`);
  }
  const sheets = [];
  for (const f of first) if (f.endsWith('.css')) sheets.push(await readFile(f, 'utf8'));
  for (const rule of ['.sh-modal--challenges', '.sh-modal--room']) assert.ok(sheets.some((t) => t.includes(rule)), `${rule} is styled from the first load`);
});

test('Settings and Controls are lazy (slim-boot): chunks of their own with what only they use, in the total, not in the first load; their sheet stays in the first load', async () => {
  // The shell import()s panelSettings.js and panelControls.js (LAZY_PANELS, CONTRACT 9.12) with gentle.js,
  // settingsModel.js and the rest only those two use. gentle.css is imported by the shell itself: its rules
  // and the fades the Pause's leave question and the lobby use are styled from the first load.
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const name of ['panelSettings', 'panelControls']) {
    const chunk = (files, ext) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.${ext}$`).test(f));
    assert.equal(chunk(first, 'js'), false, `${name} .js: not in the first load`);
    assert.equal(chunk(all, 'js'), true, `${name} .js: in the total`);
    assert.equal(chunk(all, 'css'), false, `${name}: no sheet of its own`);
  }
  const text = async (files, ext) => {
    const out = [];
    for (const f of files) if (f.endsWith(ext)) out.push(await readFile(f, 'utf8'));
    return out;
  };
  const firstJs = await text(first, '.js');
  const allJs = await text(all, '.js');
  // A string only each module has: panelSettings.js, gentle.js, settingsModel.js.
  for (const words of ['Press again to reset', 'section.sh-gentle.sh-block', 'Touch button opacity']) {
    assert.equal(firstJs.some((t) => t.includes(words)), false, `"${words}" is not in the first load`);
    assert.equal(allJs.some((t) => t.includes(words)), true, `"${words}" is in the total`);
  }
  const sheets = await text(first, '.css');
  for (const rule of ['.sh-modal--gentle', '.sh-gentle__row', '@keyframes sh-gentle-in', '@keyframes sh-gentle-fade']) {
    assert.ok(sheets.some((t) => t.includes(rule)), `${rule} is styled from the first load`);
  }
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /href="[^"]*\/panel(?:Settings|Controls)-[\w-]+\.js"/, 'index.html preloads neither');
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
const SOUND_FILES = new Set(Object.values(SAMPLE_FILES).flatMap((e) => (e.formats && !e.formats.includes('webm') ? [] : e.files.map((f) => `audio/${f}.webm`))));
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

/**
 * The music (CONTRACT 9.11): the six recorded tracks, fetched by URL when their moment comes. They are
 * not part of the JS and CSS budgets above (those measure code), but they are a player-facing payload,
 * so the build has to ship them and nothing may name them up front.
 */
test('the build ships the music: every slot has its file, the manifest lists them, and nothing preloads one', async () => {
  const manifest = JSON.parse(await readFile(join(DIST, 'music', 'manifest.json'), 'utf8'));
  for (const slot of Object.keys(MUSIC_SLOTS)) {
    const file = join(DIST, 'music', slot + '.ogg');
    assert.ok(existsSync(file), `${slot}.ogg is in the build`);
    assert.equal(manifest[slot], slot + '.ogg', `${slot} is listed in the manifest`);
  }
  assert.equal(manifest.match, undefined, 'no "match" bed: the reactive slots play in a match');
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /music\/[a-z]+\.ogg/i, 'index.html neither preloads nor names a music file');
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
function soldierPreloadHrefs(html, search, saveData = false) {
  const body = inlineScripts(html).find((s) => s.includes('soldier.bin'));
  assert.ok(body, 'built index.html has no soldier preload script');
  /** @type {string[]} */
  const hrefs = [];
  const document = {
    head: { appendChild(link) { hrefs.push(link.href); } },
    createElement() { return {}; },
  };
  const navigator = { connection: { saveData } };
  const run = new Function('document', 'location', 'URLSearchParams', 'navigator', body);
  run(document, { search }, URLSearchParams, navigator);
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

/**
 * The soldier the boot preloads (CONTRACT 9.9; index.html's own script): soldier.bin and its LOD0
 * colour, normal and ORM maps, raw on-disk bytes. Measured 2026-12-21 in the fresh build:
 * 1,214,330 bytes (504,280 + 449,609 + 249,274 + 11,167), plus 10%. Neither JS nor CSS gzip
 * budgets count it (neither is text), so it is named here and counted in the portal initial download.
 */
const SOLDIER_PRELOAD_BYTES = 1214330;

test('the soldier preload (soldier.bin and the LOD0 maps) stays within 10% of the 2026-12-21 measurement', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const hrefs = soldierPreloadHrefs(html, '');
  assert.equal(hrefs.length, 4, `the boot preloads soldier.bin and its three LOD0 maps: ${hrefs.join(', ')}`);
  let bytes = 0;
  for (const href of hrefs) bytes += (await stat(join(DIST, href.replace(/^\//, '')))).size;
  const limit = Math.ceil(SOLDIER_PRELOAD_BYTES * 1.1);
  assert.ok(bytes <= limit, `soldier preload is ${bytes} bytes; budget is ${limit} (${SOLDIER_PRELOAD_BYTES} + 10%)`);
});

test('soldier preload hrefs in the built index.html are the urls the loader requests, minus LOD1', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const preloads = soldierPreloadHrefs(html, '');
  const requested = await soldierLoaderUrls();
  // LOD1 is needed only at distance: it loads on demand, so the first visit preloads only
  // soldier.bin and the LOD0 textures (every preloaded href is still a loader URL).
  const expected = requested.filter((u) => !u.includes('lod1-'));
  assert.ok(requested.some((u) => u.includes('lod1-')), 'the loader does request LOD1 files');
  assert.deepEqual([...preloads].sort(), [...expected].sort());
  assert.equal(soldierPreloadHrefs(html, '?classicsoldier=1').length, 0, '?classicsoldier=1 preloads nothing');
  assert.equal(soldierPreloadHrefs(html, '', true).length, 0, 'saveData preloads nothing');
});

test('the build ships the licences of what it bundles, each once (Phosphor, MIT; Archivo and Barlow Condensed, OFL; the ambientCG detail textures, the recorded sounds, the music and the Poly Haven kit, CC0) under licenses/, with a page that links them', async () => {
  const { LICENSES } = await import('../client/src/ui/shell/licenses.js');
  assert.deepEqual(LICENSES.map((l) => l.file).sort(), ['archivo-OFL.txt', 'barlow-condensed-OFL.txt', 'music.txt', 'phosphor.txt', 'polyhaven-bluestone-CC0.txt', 'polyhaven-cordon-CC0.txt', 'sounds.txt', 'textures-CC0.txt']);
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
  assert.deepEqual((await readdir(join(DIST, 'licenses'))).filter((n) => !/\.(br|gz)$/.test(n)).sort(), ['archivo-OFL.txt', 'barlow-condensed-OFL.txt', 'index.html', 'music.txt', 'phosphor.txt', 'polyhaven-bluestone-CC0.txt', 'polyhaven-cordon-CC0.txt', 'sounds.txt', 'textures-CC0.txt'], 'nothing twice');
  const sounds = await readFile(join(DIST, 'licenses', 'sounds.txt'), 'utf8');
  assert.match(sounds, /https:\/\/freesound\.org\/people\//, "the recorded sounds' credits: each recording's page");
  assert.match(sounds, /The world, impacts, body and ambience/, 'the world block among them');
  assert.ok(sounds.includes('https://freesound.org/people/jackthemurray/sounds/393732/'), 'and the foley\'s recordings');

  const music = await readFile(join(DIST, 'licenses', 'music.txt'), 'utf8');
  assert.match(music, /Dark Sci-Fi Audio Pack/, "the music's pack, by name");
  assert.match(music, /SRG774/, 'and its author');
  assert.match(music, /CC0/, 'and its licence');
  assert.match(music, /Kevin MacLeod/, 'and the tracks under the match, by name');
  assert.match(music, /Creative Commons: By Attribution 4\.0/, 'with the licence they carry');
  assert.match(music, /"Dark Fog" Kevin MacLeod \(incompetech\.com\)/, 'and the credit that licence asks for');


  const kit = await readFile(join(DIST, 'licenses', 'polyhaven-cordon-CC0.txt'), 'utf8');
  assert.match(kit, /CC0 1\.0 Universal/);
  assert.match(kit, /https:\/\/polyhaven\.com\/a\/covered_car/);
  assert.deepEqual((await readdir(join(DIST, 'licenses'))).filter((n) => !/\.(br|gz)$/.test(n)).sort(), ['archivo-OFL.txt', 'barlow-condensed-OFL.txt', 'index.html', 'music.txt', 'phosphor.txt', 'polyhaven-bluestone-CC0.txt', 'polyhaven-cordon-CC0.txt', 'sounds.txt', 'textures-CC0.txt'], 'nothing twice');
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

test('world assets: every playable map has its mesh and a light file per preset ray count, named by index.html, within their byte budgets', async () => {
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const tag = /<meta name="unkneel-world" content="([^"]*)">/.exec(html);
  assert.ok(tag, 'index.html names the world assets');
  const manifest = JSON.parse(tag[1].replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&'));
  const { selectableMaps, initMaps } = await import('../shared/maps/index.js');
  const { QUALITY } = await import('../client/src/render/quality.js');
  await initMaps({ build: true });
  const rays = [...new Set(Object.values(QUALITY).map((q) => q.aoBakeSamples))];
  const size = async (url) => (await stat(join(DIST, url.slice(1)))).size;
  let total = 0;
  for (const m of selectableMaps()) {
    const entry = manifest.maps[m.id];
    assert.ok(entry, `${m.id}: no world asset`);
    const mesh = await size(entry.mesh);
    let mapBytes = mesh;
    for (const r of rays) mapBytes += await size(entry.light[r]);
    assert.ok(mapBytes <= WORLD_MAP_BYTES, `${m.id}: mesh and light files ${mapBytes} bytes; the cap per map is ${WORLD_MAP_BYTES}`);
    for (const r of rays) {
      assert.ok(entry.light[r], `${m.id}: no light file for ${r} rays`);
      const first = mesh + (await size(entry.light[r]));
      assert.ok(first <= WORLD_FIRST_MATCH_BYTES, `${m.id} at ${r} rays: a first match downloads ${first} bytes of world; budget ${WORLD_FIRST_MATCH_BYTES}`);
    }
  }
  const files = (await readdir(join(DIST, 'assets'))).filter((f) => /^world-.*\.gzbin$/.test(f));
  for (const f of files) total += (await stat(join(DIST, 'assets', f))).size;
  const named = new Set(Object.values(manifest.maps).flatMap((e) => [e.mesh, ...Object.values(e.light)]));
  assert.equal(files.length, named.size, 'every world file is named, and nothing else is shipped');
  assert.ok(total <= WORLD_TOTAL_BYTES, `world assets total ${total} bytes; budget ${WORLD_TOTAL_BYTES}`);
  // Hashed names under assets/: the edge keeps them for good.
  for (const url of named) assert.match(url, /^\/assets\/world-[a-z]+-(?:mesh|light\d+)-[0-9a-f]{10}\.gzbin$/);
  // Gzip already: the server never compresses them again on the fly (nor does precompress), and the
  // edge sends them as they are, for good.
  const { COMPRESSIBLE_EXTENSIONS } = await import('../server/static.js');
  const { edgeRoute } = await import('../tools/pages-assets.mjs');
  assert.equal(COMPRESSIBLE_EXTENSIONS.has('.gzbin'), false);
  for (const url of named) assert.equal(edgeRoute(url), 'immutable');
});

/**
 * Kit packs and photo surfaces (CONTRACT 9.5, 9.7; maps 2026-11-30): not JS, gzip or JPEG already, and
 * lazy: a match on a map with kit props downloads its kit's geometry and atlas for the preset's LOD
 * and the photo surfaces its world uses at the preset's size. Budgets per kit for a first match on
 * the low preset (LOD 1, 512 px surfaces) and the high one (LOD 0, 1024 px), and for every file.
 */
const KIT_LOW_BYTES = 1000000;
const KIT_HIGH_BYTES = 3200000;
const KIT_ALL_BYTES = 4150000;
/** Every kit of tools/assets/kit/kits/ (Cordon's, Bluestone's): the same caps for each. */
const KIT_BUDGETS = Object.fromEntries(
  readdirSync(fileURLToPath(new URL('../tools/assets/kit/kits/', import.meta.url)))
    .filter((f) => /^[a-z]+\.json$/.test(f))
    .map((f) => [f.slice(0, -5), { low: KIT_LOW_BYTES, high: KIT_HIGH_BYTES, all: KIT_ALL_BYTES }]),
);

test('kit packs and photo surfaces ship as hashed assets that nothing names up front, each kit within its first-match budgets (low and high)', async () => {
  const assets = await readdir(join(DIST, 'assets'));
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  const size = async (f) => (await stat(join(DIST, 'assets', f))).size;
  for (const [kit, budget] of Object.entries(KIT_BUDGETS)) {
    const files = assets.filter((f) => f.startsWith(`${kit}-`) && /\.(gzbin|webp)$/.test(f));
    const pick = (re) => files.filter((f) => re.test(f));
    assert.equal(files.length, 8, `${kit}: geometry, colour, normal and ORM of two LODs (${files.join(', ')})`);
    // The photo surfaces a kit's map uses: every surface file that names photos of this kit's sets.
    const manifest = JSON.parse(await readFile(fileURLToPath(new URL(`../tools/assets/kit/kits/${kit}.json`, import.meta.url)), 'utf8'));
    const photo = (px) => assets.filter((f) => manifest.surfaces.some((s) => f.startsWith(`${s.id}-${px}-`)) && f.endsWith('.webp'));
    assert.equal(photo(512).length, manifest.surfaces.length * 3);
    assert.equal(photo(1024).length, manifest.surfaces.length * 3);
    let low = 0;
    let high = 0;
    let all = 0;
    for (const f of pick(/-(geo|color|normal|orm)1-/)) low += await size(f);
    for (const f of photo(512)) low += await size(f);
    for (const f of pick(/-(geo|color|normal|orm)0-/)) high += await size(f);
    for (const f of photo(1024)) high += await size(f);
    for (const f of [...files, ...photo(512), ...photo(1024)]) all += await size(f);
    assert.ok(low <= budget.low, `${kit}: a first match on low downloads ${low} bytes of kit and photo surfaces; budget ${budget.low}`);
    assert.ok(high <= budget.high, `${kit}: a first match on high downloads ${high} bytes; budget ${budget.high}`);
    assert.ok(all <= budget.all, `${kit}: every kit and photo file ${all} bytes; budget ${budget.all}`);
    for (const f of [...files, ...photo(512)]) assert.ok(!html.includes(f), `index.html names ${f}`);
    // Hashed names: the edge keeps them for good.
    const { edgeRoute } = await import('../tools/pages-assets.mjs');
    for (const f of files) assert.equal(edgeRoute(`/assets/${f}`), 'immutable', f);
  }
  // The pack's code is a lazy chunk, never the first load.
  const first = await reachable(DIST, { firstLoad: true });
  assert.equal(first.some((f) => /[\\/]pack-[\w-]+\.js$/.test(f)), false, 'kits/pack.js is not in the first load');
  assert.equal((await initialAssets()).some((f) => /[\\/]pack-[\w-]+\.js$/.test(f)), true, 'kits/pack.js is a chunk of its own');
});

test("fx's sheet worker is a chunk of its own (the two painters), within its own gzip budget, preloaded by nothing", async () => {
  const name = (await readdir(join(DIST, 'assets'))).find((f) => /^sheetWorker-[\w-]+\.js$/.test(f));
  assert.ok(name, 'the build emits the sheet worker');
  const size = gzipSync(await readFile(join(DIST, 'assets', name)), { level: 9 }).length;
  assert.ok(size <= SHEET_WORKER_GZIP, `the sheet worker is ${size} bytes gzip; budget ${SHEET_WORKER_GZIP}`);
  assert.doesNotMatch(await readFile(join(DIST, 'index.html'), 'utf8'), /sheetWorker-/);
});

test('the texture worker is a chunk of its own (the surface generators and the bake), within its own gzip budget', async () => {
  const name = (await readdir(join(DIST, 'assets'))).find((f) => /^genWorker-[\w-]+\.js$/.test(f));
  assert.ok(name, 'the build emits the texture worker');
  const size = gzipSync(await readFile(join(DIST, 'assets', name)), { level: 9 }).length;
  assert.ok(size <= TEXTURE_WORKER_GZIP, `the texture worker is ${size} bytes gzip; budget ${TEXTURE_WORKER_GZIP}`);
  // Nothing preloads it: the first warm-up starts it.
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /genWorker-/);
});

test('the world build\'s optional parts are lazy: the mesher (only when the world assets cannot be used) and the texture worker\'s client; the assets\' codec is preloaded (firstmin-2 review)', async () => {
  // Vite names a chunk after the module it starts from (CONTRACT 9.5, 9.7).
  const chunk = (files, name) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.js$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  for (const name of ['staticWorld', 'genClient']) {
    assert.equal(chunk(first, name), false, `${name}: not in the first load`);
    assert.equal(chunk(all, name), true, `${name}: a chunk of its own, in the total`);
  }
  // The codec decodes every match's world: a chunk of its own, preloaded by index.html, so it never arrives
  // behind the asset downloads it decodes (it once came 3.9 s late).
  assert.equal(chunk(first, 'assetCodec'), true, 'assetCodec: in the first load');
  const html = await readFile(join(DIST, 'index.html'), 'utf8');
  assert.match(html, /<link[^>]*rel="modulepreload"[^>]*href="\/assets\/assetCodec-[\w-]+\.js"/, 'index.html preloads the codec');
});

test('chunkSizeWarningLimit sits just above the largest built JS chunk (never a decorative cap)', async () => {
  // Measured 2026-12-21: three is the largest chunk at 657,759 B raw. The warning limit exists to flag
  // growth; 2500 kB let the chunk triple before it fired. Read the config as text, without loading vite.
  const config = await readFile(join(ROOT, 'vite.config.js'), 'utf8');
  const m = /^\s*chunkSizeWarningLimit:\s*(\d+(?:\.\d+)?)\s*,/m.exec(config);
  assert.ok(m, 'vite.config.js sets chunkSizeWarningLimit');
  const limitBytes = parseFloat(m[1]) * 1000; // Vite's kB is 1,000 bytes
  const js = (await readdir(join(DIST, 'assets'))).filter((f) => f.endsWith('.js'));
  let largest = 0;
  let largestName = '';
  for (const f of js) {
    const { size } = await stat(join(DIST, 'assets', f));
    if (size > largest) { largest = size; largestName = f; }
  }
  assert.ok(largest > 0, 'the build emitted JS chunks');
  assert.ok(limitBytes >= largest, `${largestName} (${largest} B) would already trip the limit (${limitBytes} B)`);
  assert.ok(limitBytes <= largest * 1.25, `limit ${limitBytes} B is more than 25% above the largest chunk ${largestName} (${largest} B); growth would go unflagged`);
});

test('every built file under assets/ is content-hashed, so the one-year immutable cache never pins a mutable name', async () => {
  const { edgeRoute } = await import('../tools/pages-assets.mjs');
  const names = (await readdir(join(DIST, 'assets'))).filter((n) => !/\.(br|gz)$/.test(n));
  assert.ok(names.length > 0, 'the build emitted files under assets/');
  for (const name of names) {
    assert.match(name, /^.+-(?:[A-Za-z0-9_-]{8}|[0-9a-f]{10})\.[A-Za-z0-9]+$/, `${name} is not content-hashed`);
    assert.equal(edgeRoute(`/assets/${name}`), 'immutable', name);
  }
});

test('no recipe reaches the game: no built script holds the synth catalogue, and no bank worker is built (a sound is its recording or silence, CONTRACT 9.11)', async () => {
  const names = await readdir(join(DIST, 'assets'));
  assert.ok(!names.some((n) => /bankWorker/.test(n)), 'no bank worker is built');
  for (const name of names.filter((n) => n.endsWith('.js'))) {
    const text = await readFile(join(DIST, 'assets', name), 'utf8');
    assert.ok(!text.includes('synth catalogue'), `${name} holds the recipes (synth/catalogue.js)`);
    }
  });

test('every map file is lazy (maps 2026-11-30): a chunk of its own in the total, never in the first load, and no first-load file carries a map\'s zone names', async () => {
  // The spike found the four map files in the boot `shared` chunk (33 KB gzip); a new map would have
  // added its whole file to every player's first load.
  const chunk = (files, name) => files.some((f) => new RegExp(`[\\\\/]${name}-[\\w-]+\\.js$`).test(f));
  const first = await reachable(DIST, { firstLoad: true });
  const all = await initialAssets();
  const { MAP_IDS, loadMap } = await import('../shared/maps/index.js');
  for (const id of MAP_IDS) {
    let def;
    try {
      def = await loadMap(id);
    } catch {
      continue; // a catalogue id whose file is not written yet ships nothing
    }
    assert.equal(chunk(first, id), false, `${id}: not in the first load`);
    assert.equal(chunk(all, id), true, `${id}: a chunk of its own, in the total`);
    // The names are the map's own text: a copy of the file in a boot chunk would carry them.
    const names = def.zones.map((z) => z.name).filter((n) => n.length >= 8 && / /.test(n));
    assert.ok(names.length > 0, `${id}: has zone names to look for`);
    for (const file of first) {
      if (!file.endsWith('.js')) continue;
      const text = await readFile(file, 'utf8');
      for (const n of names) assert.equal(text.includes(n), false, `${id}: zone "${n}" is in the first-load file ${relative(DIST, file)}`);
    }
  }
});
