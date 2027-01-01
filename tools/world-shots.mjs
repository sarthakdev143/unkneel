// Fixed-spot screenshots of a map's world build (by default drydock, sandhaven and railyard; --maps
// picks others), for before / after comparisons: a solo
// practice match (no server room), the HUD off, animation time pinned, and the free camera at each
// of the map's cinematic shots (the menu flyover's keys). Two runs from the same spots compare
// pixel for pixel with --compare.
//
//   npx vite build && node tools/world-shots.mjs --out <dir> [--dist dist] [--port 3160]
//       [--size 1366x768] [--quality low] [--query worldbake=0] [--maps drydock,sandhaven,railyard]
//       [--settle 6000] [--slow N]
//       [--poses "name:x,y,z,yawDeg,pitchDeg;..."]  these free-camera spots instead of the cinematic keys
//       (a lane from a standing eye at 1.62 m and a kneeling one at 1.05 m: the maps brief's stills)
//   node tools/world-shots.mjs --compare <dirA> <dirB> [--diff <dir>]
//   node tools/world-shots.mjs --parity --out <dir> [...]   each selected map twice, from the build-time world
//       assets and by code (?worldbake=0): the world meshes' hashes must be equal (exit 1 if not),
//       and the pictures are compared
// CI runs --parity as the browser job's worldshots leg (.github/workflows/ci.yml).
//
// Headless Chrome with the GPU (AGENTS.md rule 8), or as tools/lib/chrome.mjs says (CHROME, UNKNEEL_GL=swiftshader
// on a GitHub runner). Never port 3000 (the live game).
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the waits that span a frame (the load, the
// boot state, the first frames, the settle before each still) and the capture timeout; a GPU, and an explicit
// --slow, are unchanged. Software defaults to 3. No sleep here is a wall-clock dwell.
import { flag } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const argv = process.argv.slice(2);
const arg = (name, fallback) => flag(argv, name, fallback);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromePath, glArgs } = await import('./lib/chrome.mjs');
const LAUNCH = { executablePath: chromePath(), headless: true, args: glArgs() };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Software WebGL (a GPU-less runner) spends seconds on a frame; a GPU keeps these figures as written.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(arg('slow', SOFTWARE ? 3 : 1)) || 1;
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** A composited still in software can take minutes; every PNG here is evidence a person reads, never a check. */
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;

async function shoot(overrides = {}) {
  const { startServer } = await import('../server/index.js');
  const PORT = Number(arg('port', 3160));
  if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
  const OUT = resolve(overrides.out || arg('out', join(root, '.shots', 'world')));
  const DIST = resolve(arg('dist', join(root, 'dist')));
  const [W, H] = String(arg('size', '1366x768')).split('x').map(Number);
  const QUALITY = arg('quality', 'low');
  const EXTRA = overrides.query ?? arg('query', '');
  const hashes = {};
  const MAPS = String(arg('maps', 'drydock,sandhaven,railyard')).split(',');
  mkdirSync(OUT, { recursive: true });
  const server = await bootToolServer({ port: PORT, distDir: DIST });
  const { browser } = await bootPage({ executablePath: chromePath(), headless: true, headlessArg: 'none', launchOnly: true });
  try {
    for (const map of MAPS) {
      const page = await browser.newPage({ viewport: { width: W, height: H } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`http://127.0.0.1:${PORT}/?offline=1&map=${map}&dummies=0&mute=1&nohud=1&time=12&quality=${QUALITY}${SOFTWARE && SLOW > 1 ? `&slow=${SLOW}` : ''}${EXTRA ? `&${EXTRA}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
      await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel?.state?.()), null, { timeout: waitMs(180000), polling: 100 });
      // The world's first frames: a drawn state, so it scales.
      await sleep(waitMs(2500));
      const POSES = arg('poses', '');
      const named = POSES ? POSES.split(';').filter(Boolean).map((p) => {
        const [name, c] = p.split(':');
        const [x, y, z, yawDeg, pitchDeg] = c.split(',').map(Number);
        return { name, at: [x, y, z, (yawDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180] };
      }) : null;
      const shots = named ? named : await page.evaluate(() => window.__unkneel.ctx.mapDef.cinematic.map((s) => ({ pos: s.pos, look: s.look })));
      const stats = await page.evaluate(() => {
        try {
          return window.__unkneel.exec('environment.stats');
        } catch {
          return null;
        }
      });
      // FNV-1a over every world mesh's attributes and index, in order: a build from the assets and
      // one by code (?worldbake=0) must hash the same. No world mesh is 'n/a', never the bare offset
      // basis, so a run that drew nothing fails the parity check instead of matching itself.
      const hash = await page.evaluate(() => {
        const group = window.__unkneel.ctx.environment?.current?.group;
        if (!group) return 'n/a';
        let h = 0x811c9dc5;
        let meshes = 0;
        for (const o of group.children) {
          if (!o.name.startsWith('world:')) continue;
          meshes++;
          const g = o.geometry;
          for (const a of [...Object.keys(g.attributes).sort().map((k) => g.attributes[k]), g.index]) {
            const b = new Uint8Array(a.array.buffer, a.array.byteOffset, a.array.byteLength);
            for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
          }
        }
        return meshes ? (h >>> 0).toString(16) : 'n/a';
      });
      const shotErrors = [];
      for (let i = 0; i < shots.length; i++) {
        let at;
        if (named) at = shots[i].at;
        else {
          const { pos, look } = shots[i];
          const dx = look[0] - pos[0];
          const dy = look[1] - pos[1];
          const dz = look[2] - pos[2];
          at = [pos[0], pos[1], pos[2], Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz))];
        }
        await page.evaluate(([x, y, z, yw, p]) => window.__unkneel.ctx.game.setFreeCamera({ x, y, z, yaw: yw, pitch: p }), at);
        // The eye adaptation (render/look.js) settles over a few seconds of frames; particles drift regardless.
        await sleep(waitMs(Number(arg('settle', 6000))));
        const file = named ? `${map}-${shots[i].name}.png` : `${map}-${i}.png`;
        try {
          await page.screenshot({ path: join(OUT, file), timeout: SHOT_MS });
        } catch (e) {
          // Recorded, not fatal: the rest of the spots still get their stills.
          const why = String(e?.message || e).split('\n')[0];
          shotErrors.push(`${file}: ${why}`);
          console.log(`INFO screenshot ${file}: ${why}`);
        }
        const info = await page.evaluate(() => window.__unkneel.ctx.engine.getStats?.() ?? null).catch(() => null);
        console.log(`SHOT ${file} ${JSON.stringify(info)}`);
      }
      // What went wrong in the page (a texture that failed, a pack that timed out): the shots alone hide it.
      const pageErrors = await page.evaluate(() => (window.__unkneel.errors || []).map((e) => `${e.source || ''}: ${e.message || e}`).slice(0, 12)).catch(() => []);
      if (pageErrors.length) console.log(`ERRORS ${map}: ${JSON.stringify(pageErrors)}`);
      hashes[map] = { hash, asset: stats?.asset ?? null };
      const shotNote = shotErrors.length ? `, ${shotErrors.length} capture(s) failed: ${shotErrors.join(' | ')}` : '';
      console.log(`${map}: world hash ${hash}, ${shots.length} shots${stats ? `, build ${stats.buildMs} ms${stats.asset ? ` (asset ${stats.asset})` : ''}` : ''}${errors.length ? `, page errors: ${errors.join(' | ')}` : ''}${shotNote}`);
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
  writeFileSync(join(OUT, 'hashes.json'), JSON.stringify(hashes, null, 2));
  return hashes;
}

/** Pixel comparison in a page (no image library in the repo): counts and a diff picture per pair. */
async function compare(dirA, dirB, diffDir) {
  if (diffDir) mkdirSync(diffDir, { recursive: true });
  const browser = await chromium.launch({ ...LAUNCH, args: [] });
  const page = await browser.newPage();
  let worst = 0;
  try {
    for (const name of readdirSync(dirA).filter((f) => f.endsWith('.png')).sort()) {
      const a = readFileSync(join(dirA, name)).toString('base64');
      let b;
      try {
        b = readFileSync(join(dirB, name)).toString('base64');
      } catch {
        console.log(`${name}: missing in ${dirB}`);
        worst = Infinity;
        continue;
      }
      const r = await page.evaluate(
        async ([a64, b64]) => {
          const load = (s) =>
            new Promise((res, rej) => {
              const img = new Image();
              img.onload = () => res(img);
              img.onerror = rej;
              img.src = `data:image/png;base64,${s}`;
            });
          const [ia, ib] = await Promise.all([load(a64), load(b64)]);
          const w = ia.width;
          const h = ia.height;
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(ia, 0, 0);
          const da = g.getImageData(0, 0, w, h);
          g.drawImage(ib, 0, 0);
          const db = g.getImageData(0, 0, w, h);
          const out = g.createImageData(w, h);
          let differ = 0;
          let over8 = 0;
          let max = 0;
          let sum = 0;
          for (let i = 0; i < da.data.length; i += 4) {
            const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
            if (d > 0) differ++;
            if (d > 8) over8++;
            if (d > max) max = d;
            sum += d;
            const v = Math.min(255, d * 8);
            out.data[i] = v;
            out.data[i + 1] = v;
            out.data[i + 2] = v;
            out.data[i + 3] = 255;
          }
          g.putImageData(out, 0, 0);
          return { w, h, differ, over8, max, mean: sum / (w * h), diff: c.toDataURL('image/png').slice(22) };
        },
        [a, b],
      );
      const px = r.w * r.h;
      worst = Math.max(worst, r.differ / px);
      console.log(`${name}: ${((100 * r.differ) / px).toFixed(3)}% of pixels differ, ${((100 * r.over8) / px).toFixed(3)}% by more than 8/255, max ${r.max}, mean ${r.mean.toFixed(4)}`);
      if (diffDir) writeFileSync(join(diffDir, name), Buffer.from(r.diff, 'base64'));
    }
  } finally {
    await browser.close();
  }
  console.log(`worst: ${(100 * worst).toFixed(3)}% of pixels differ`);
}

const at = argv.indexOf('--compare');
if (at >= 0) await compare(resolve(argv[at + 1]), resolve(argv[at + 2]), arg('diff', '') ? resolve(arg('diff', '')) : '');
else if (argv.includes('--parity')) {
  const out = resolve(arg('out', join(root, '.shots', 'parity')));
  const fast = await shoot({ out: join(out, 'assets'), query: '' });
  const code = await shoot({ out: join(out, 'code'), query: 'worldbake=0' });
  let bad = 0;
  for (const map of Object.keys(code)) {
    const same = fast[map]?.hash === code[map].hash && fast[map].hash !== 'n/a';
    const used = fast[map]?.asset === 'used' && code[map].asset !== 'used';
    if (!same || !used) bad++;
    console.log(`${same && used ? 'PASS' : 'FAIL'}  ${map}: from the assets ${fast[map]?.hash} (${fast[map]?.asset}), by code ${code[map].hash} (${code[map].asset})`);
  }
  await compare(join(out, 'code'), join(out, 'assets'), join(out, 'diff'));
  if (bad) process.exitCode = 1;
} else await shoot();
