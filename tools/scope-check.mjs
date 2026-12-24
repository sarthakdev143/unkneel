// The scope of a rifle you can see through (CONTRACT 9.6): the viewmodel preview at full ADS, the real rig
// and the mock player, seen through the shooter's own eyes. It photographs every scoped gun and compares
// the middle of the picture with the same view without the rig: what shows through a scope must be the
// world that is there. A scope that is black in the middle, or that shows a flat plate where the world
// should be, is a scope you cannot aim through (the Meridian's 4x was both: its eyepiece glass was opaque
// and its magnification ring's cap sealed the tube).
//
//   node tools/scope-check.mjs [--out .shots/scope] [--guns meridian,warden,longbow]
//                              [--must-see meridian] [--port 3139] [--headed] [--slow 3]
//
// The dev viewer is served by vite in this process (the production build carries no dev pages), so this
// needs no built client. The view is pitched down so the bright ground stands behind the scope: then a plate
// and the world are far apart in colour, and the check is a measurement, not a judgement call. The tool
// checks that it managed it (the world behind is bright) and says so when it did not, and it fails if the
// reference frame turned out to be the picture itself, which would make the comparison prove nothing.
// CI: the screenshot and the numbers are the artifact; the check fails when a gun in --must-see does not
// show the world. Every gun in --must-see must be in --guns and must be judgeable here: a model-scope gun
// (Meridian, Warden) is photographed in the viewmodel preview at full ADS and measured down its bore
// against the same view with the rig removed. A HUD-overlay scope (the Longbow's 8x scopeOverlay) is
// photographed in the viewer's hud:scope scene through the stage's real GL lens — the engine's scopeLens
// pass over a neutral post chain, armed by the preview at the pinned scopeFov (the page is asserted to
// draw it, engine lensCalls > 0, before anything is measured) — and its centre is measured against the
// same view rendered full-screen at that scopeFov through the same post chain with the lens and the
// overlay off: the zoomed world the lens picture must show, at the same angles. Same MATCH/TINT/differ
// thresholds on both paths. Not measured here: the in-game camera rig's arming as the scope rises (amount,
// aim feel) and a preset's lensScale/depth-first trade — the viewer pins amount 1 at full resolution.
// An unknown gun, or one not in --guns, or an overlay or lens that never comes up, fails loudly before
// the measurement (never a silent pass).
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { WEAPONS } from '../shared/weapons.js';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3139));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the preview)');
const OUT = resolve(ROOT, flag(process.argv, 'out', '.shots/scope'));
const GUNS = flag(process.argv, 'guns', 'meridian,warden,longbow').split(',').map((s) => s.trim()).filter(Boolean);
/** The guns whose scope must show the world (the others are reported only); each must be in --guns and judgeable here (see the header). */
const MUST_SEE = flag(process.argv, 'must-see', 'meridian').split(',').map((s) => s.trim()).filter(Boolean);
const HEADED = process.argv.includes('--headed');
/** The centre of the picture: the scope's bore is on the camera's axis at full ADS. */
const BOX = 96;
/** The glass adds a little light: a pixel within this of the world's is the world, seen through it. */
const TINT = 30;
/** How much of the bore's box must be the world. */
const MATCH = 0.9;
/** The view is pitched down (radians), so the bright ground stands behind the scope. */
const PITCH = -0.24;
/** The world behind the scope must be this bright for the check to be worth anything. */
const BRIGHT = 0.3;
/** The reference frame must differ from the picture by at least this much, or it is the same frame. */
const DIFFER = 0.01;
const VIEW = { width: 1280, height: 720 };
// A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on one frame; a GPU keeps these figures.
// --slow scales the software budget only (ci.yml: --slow 3), as bounty-check and ux-audit do.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
/** A wait on the page loading or drawing: software ×SLOW (GPU unchanged). */
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** A capture waits on a composited frame, which software WebGL can spend minutes on (240 s × --slow on software, 720 s at CI --slow 3; as sibling tools). */
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;

// A gun in --must-see must be judgeable here: it has to be among --guns, and known. A model-scope gun
// is measured down its bore; a HUD-overlay gun (scopeOverlay) down the hud:scope scene's real lens
// centre, after asserting in the page that the overlay and the lens are actually up (below). Fail
// loudly before starting vite or the browser.
for (const gun of MUST_SEE) {
  const def = WEAPONS[gun];
  if (!def) {
    console.error(`${gun}: unverifiable in MUST_SEE — unknown weapon`);
    process.exit(1);
  }
  if (!GUNS.includes(gun)) {
    console.error(`${gun}: unverifiable in MUST_SEE — not in --guns, so it is never checked`);
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });

// The project's own vite config (root: client), so the dev pages are served where they live (/dev/...).
const vite = await createServer({ configFile: resolve(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
await vite.listen();
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});

/** A few frames, so the rig settles at the pose it is held in. */
const settle = (page) =>
  page.evaluate(() => new Promise((r) => {
    let n = 12;
    const step = () => (--n <= 0 ? r() : requestAnimationFrame(step));
    step();
  }));

/** The mean luma of the centre of a picture (0..1). */
async function centreLuma(page, shot) {
  return page.evaluate(async ({ data, box }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const x = Math.round((img.width - box) / 2);
    const y = Math.round((img.height - box) / 2);
    const d = g.getImageData(x, y, box, box).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, { data: shot.toString('base64'), box: BOX });
}

/**
 * The middle of a picture against the same view without the rig: the luma, and how much of the
 * box shows the world rather than something drawn over it.
 */
async function measure(page, shot, ref) {
  return page.evaluate(async ({ a, b, box, tint }) => {
    const load = async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      return img;
    };
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const c = document.createElement('canvas');
    c.width = ia.width;
    c.height = ia.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    const pixels = (img) => {
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const pa = pixels(ia);
    const pb = pixels(ib);
    const x0 = Math.round((c.width - box) / 2);
    const y0 = Math.round((c.height - box) / 2);
    let sum = 0;
    let max = 0;
    let same = 0;
    let refSum = 0;
    let differ = 0;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        const l = (0.2126 * pa[i] + 0.7152 * pa[i + 1] + 0.0722 * pa[i + 2]) / 255;
        const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]));
        if (d > tint) differ++;
        if (x < x0 || x >= x0 + box || y < y0 || y >= y0 + box) continue;
        sum += l;
        if (l > max) max = l;
        refSum += (0.2126 * pb[i] + 0.7152 * pb[i + 1] + 0.0722 * pb[i + 2]) / 255;
        if (d <= tint) same++;
      }
    }
    const n = box * box;
    return {
      luma: sum / n,
      max,
      match: same / n,
      refLuma: refSum / n,
      differ: differ / (c.width * c.height),
    };
  }, { a: shot.toString('base64'), b: ref.toString('base64'), box: BOX, tint: TINT });
}

/**
 * The world the scope must show, known: the same view with the rig (and, on an overlay gun, the HUD
 * scope) taken out. On an overlay gun `zoomFov` is the pinned scopeFov: the lens is held off, the
 * camera is pinned to that FOV and the frame still goes through the stage's post chain, so the
 * reference is the zoomed world at the lens picture's own angles, not the hip-FOV world behind it.
 */
async function referenceShot(page, gun, zoomFov = null) {
  await page.evaluate((zoom) => {
    if (zoom !== null) {
      const ctx = window.__viewer.dev.ctx;
      ctx.game.dev.setLens(false);
      ctx.game.dev.setFovPin(zoom);
      ctx.engine.setPostOnly(true);
    }
    // The rig hangs off the view camera (9.8) and is shown again every frame, so hiding it does
    // not last: taking it out of the camera does.
    const cam = window.__viewer.dev.ctx.engine.viewCamera;
    window.__rigHidden = [];
    for (const o of [...cam.children]) {
      if (o.isLight || o.isCamera) continue;
      window.__rigHidden.push(o);
      cam.remove(o);
    }
    // The HUD-overlay scope's anchor is its DOM: display none takes the veil, ring and reticle out
    // (the HUD writes opacity and the is-on class each frame, never display). Absent on model guns.
    window.__scopeHidden = document.querySelector('.hud-scope');
    if (window.__scopeHidden) window.__scopeHidden.style.display = 'none';
  }, zoomFov);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shot = await page.screenshot({ path: join(OUT, `${gun}-world.png`), timeout: SHOT_MS });
  await page.evaluate((zoom) => {
    if (zoom !== null) {
      const ctx = window.__viewer.dev.ctx;
      ctx.game.dev.setLens(true);
      ctx.game.dev.setFovPin(null);
      ctx.engine.setPostOnly(false);
    }
    const cam = window.__viewer.dev.ctx.engine.viewCamera;
    for (const o of window.__rigHidden) cam.add(o);
    if (window.__scopeHidden) window.__scopeHidden.style.display = '';
  }, zoomFov);
  return shot;
}

const report = { port: PORT, view: VIEW, box: BOX, tint: TINT, guns: {} };
let failed = false;
try {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  for (const gun of GUNS) {
    const def = WEAPONS[gun];
    if (!def) {
      console.log(`${gun.padEnd(10)} VIEWER ERROR unknown weapon`);
      report.guns[gun] = { modelScope: false, unverifiable: true, mustSee: MUST_SEE.includes(gun) };
      failed = true;
      continue;
    }
    // A HUD-overlay scope (the Longbow's 8x) has no model bore to look down: the rig stands down for
    // it. Its anchor here is the viewer's hud:scope scene — the real HUD scope (veil, ring, reticle)
    // pinned up over the mock world, with the stage's real GL lens armed by the preview at the pinned
    // scopeFov. Measured like the model guns below, but against the zoomed reference (referenceShot):
    // the same view at that scopeFov through the same post chain, lens and overlay off. The lens must
    // actually draw (asserted below) or there is no zoomed picture to measure.
    const overlay = !!def.scopeOverlay;
    const url = overlay
      ? `http://127.0.0.1:${PORT}/dev/viewer.html?asset=hud:scope&weapon=${gun}`
      : `http://127.0.0.1:${PORT}/dev/viewer.html?asset=viewmodel:${gun}&vm=ads&at=1`;
    await page.goto(url, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__viewer && (window.__viewer.ready || window.__viewer.error), null, { timeout: waitMs(120000), polling: 200 });
    const err = await page.evaluate(() => window.__viewer.error);
    if (err) {
      console.log(`${gun}: VIEWER ERROR ${err}`);
      failed = true;
      continue;
    }
    let scopeFov = null;
    if (overlay) {
      // The anchor, asserted in the page: the HUD scope must actually be up (is-on) before anything
      // is measured. Without it the picture is just the world and the comparison would prove nothing.
      const up = await page.waitForFunction(
        () => !!document.querySelector('.hud-scope.is-on'),
        null,
        { timeout: waitMs(30000), polling: 200 },
      ).then(() => true, () => false);
      if (!up) {
        console.log(`${gun.padEnd(10)} VIEWER ERROR the HUD scope overlay never came up (no anchor to measure)`);
        report.guns[gun] = { modelScope: false, overlayScope: true, throughLens: true, unverifiable: true, mustSee: MUST_SEE.includes(gun) };
        if (MUST_SEE.includes(gun)) failed = true;
        continue;
      }
      // And the lens itself: the stage's engine must report the lens pass drawing (lensCalls > 0),
      // and the preview must have pinned the scopeFov to reference against. Without either, the
      // picture is the hip-FOV world behind the veil — the old surrogate — and proves nothing
      // about the zoomed lens picture. Fail loudly, never fall back to it.
      const lensUp = await page.waitForFunction(
        () => (window.__viewer.dev.ctx.engine.getStats().lensCalls || 0) > 0,
        null,
        { timeout: waitMs(30000), polling: 200 },
      ).then(() => true, () => false);
      scopeFov = lensUp ? await page.evaluate(() => window.__viewer.dev.ctx.game.dev.scopeFov) : NaN;
      if (!lensUp || !Number.isFinite(scopeFov) || scopeFov <= 0 || scopeFov >= 180) {
        console.log(`${gun.padEnd(10)} VIEWER ERROR the real scope lens never drew here (no lensCalls, or no pinned scopeFov to reference against)`);
        report.guns[gun] = { modelScope: false, overlayScope: true, throughLens: true, unverifiable: true, mustSee: MUST_SEE.includes(gun) };
        if (MUST_SEE.includes(gun)) failed = true;
        continue;
      }
    }
    // Look down a little, so the ground stands behind the scope: a plate and the world are then far
    // apart in colour, and the comparison is a measurement rather than a judgement call. If the scene
    // behind is still dark, the other way down is tried; the check then says so.
    let pitch = PITCH;
    let ref = null;
    let behind = 0;
    for (const p of [PITCH, -PITCH]) {
      await page.evaluate((v) => {
        // The camera's pitch comes from the viewer's mock game. The rig is drawn in camera space, so
        // it follows the camera on its own and stays on the bore's axis.
        const game = window.__viewer.dev.ctx.game;
        if (game && game.dev && game.dev.setPitch) game.dev.setPitch(v);
      }, p);
      await settle(page);
      const probe = await referenceShot(page, gun, overlay ? scopeFov : null);
      const luma = await centreLuma(page, probe);
      if (luma > BRIGHT || p === -PITCH) {
        pitch = p;
        ref = probe;
        behind = luma;
        break;
      }
    }
    // The rig back, at the same pitch: the picture through the scope.
    await page.evaluate((v) => {
      const game = window.__viewer.dev.ctx.game;
      if (game && game.dev && game.dev.setPitch) game.dev.setPitch(v);
    }, pitch);
    await settle(page);
    const shot = await page.screenshot({ path: join(OUT, `${gun}-ads.png`), timeout: SHOT_MS });
    const m = await measure(page, shot, ref);
    const want = MUST_SEE.includes(gun);
    const black = m.luma < 0.02 && m.max < 0.08;
    // The reference frame must be another frame: if it is the picture itself, the comparison proves
    // nothing and the check fails rather than passes.
    const otherFrame = m.differ >= DIFFER;
    const seesWorld = m.match >= MATCH && otherFrame;
    report.guns[gun] = { luma: +m.luma.toFixed(4), max: +m.max.toFixed(4), refLuma: +m.refLuma.toFixed(4), behind: +behind.toFixed(4), match: +m.match.toFixed(3), differ: +m.differ.toFixed(3), modelScope: !overlay, overlayScope: overlay, throughLens: overlay, ...(overlay ? { scopeFov: +scopeFov.toFixed(3) } : {}), black, seesWorld, mustSee: want };
    const note = !otherFrame
      ? '  THE REFERENCE IS THE PICTURE: the comparison proves nothing'
      : black
        ? '  BLACK: the scope is not see-through'
        : !seesWorld
          ? '  CLOSED: something is drawn over the world'
          : behind < BRIGHT
            ? '  (the world behind the scope is dark: the check is weaker)'
            : '';
    console.log(`${gun.padEnd(10)} centre luma ${m.luma.toFixed(4)} (world ${m.refLuma.toFixed(4)}, max ${m.max.toFixed(4)}), world through the bore ${(m.match * 100).toFixed(1)}%${note}${!otherFrame || (want && (black || !seesWorld)) ? '  FAIL' : ''}`);
    if (!otherFrame || (want && (black || !seesWorld))) failed = true;
  }
  await context.close();
} finally {
  await browser.close();
  await vite.close();
}
writeFileSync(join(OUT, 'scope.json'), `${JSON.stringify(report, null, 2)}\n`);
const unverifiable = Object.entries(report.guns).filter(([, g]) => g.unverifiable).map(([name]) => name);
console.log(failed ? 'FAIL: a scope does not show the world' : `PASS: every gated scope shows the world${unverifiable.length ? ` (unverifiable here, not gated: ${unverifiable.join(', ')})` : ''}`);
process.exit(failed ? 1 : 0);
