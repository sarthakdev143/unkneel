#!/usr/bin/env node
// Is every soldier drawn as much as it should be? A live match (or any query) on the real GPU.
//
//   node tools/soldier-visibility.mjs --url=http://localhost:3300 --q="autoplay=1&botplay=1&map=drydock&bots=7"
//        [--quality=low] [--shots=40] [--every=1500] [--out=.shots/visibility]
//
// Every `every` ms the page's loop is held, one frame is stepped (__unkneel.app.frame), and in that same
// task the canvas is read three ways: as drawn (A), with every soldier hidden (B) and with only the
// soldiers drawn (S, against the same frame with nothing, E: their full silhouettes, soldiers
// occluding soldiers). Per soldier on screen: its silhouette pixels (S != E), the visible ones
// (also A != B), the visible share of its upper and lower half, and the line of sight from the
// camera to five points up its body (the collision world, prop collision included). Then the
// screenshot of exactly that frame, and held.json with all of it. A soldier with a clear line of
// sight and a low visible share is one to look at; culled, sunk or half drawn soldiers show here.
// (Concealment props have no solid, so a soldier behind a bush or a sign board is "clear" and
// hidden: look at the shot.)
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3300');
const Q = String(flags.q || 'autoplay=1&botplay=1&map=drydock&bots=7');
const QUALITY = String(flags.quality || 'low');
const SHOTS = Number(flags.shots || 30);
const EVERY = Number(flags.every || 1500);
const OUT = resolve(String(flags.out || '.shots/visibility'));
const W = Number(flags.w || 1280), H = Number(flags.h || 720);
mkdirSync(OUT, { recursive: true });

// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 240 s ready wait and 4 s settle, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: chromePath(process.env.CHROME_BIN || undefined),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?${Q}&mute=1&quality=${QUALITY}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__unkneel?.ready, null, { timeout: 240000, polling: 500 });
await page.waitForTimeout(4000);
await page.evaluate(() => {
  const real = window.requestAnimationFrame.bind(window);
  let held = false;
  let pending = [];
  window.requestAnimationFrame = (fn) => (held ? (pending.push(fn), 0) : real(fn));
  window.__hold = () => { held = true; };
  window.__release = () => { held = false; const p = pending; pending = []; for (const fn of p) real(fn); };
});

const analyse = () => page.evaluate(() => {
  const ctx = window.__unkneel.ctx;
  const engine = ctx.engine;
  const renderer = engine.renderer;
  const gl = renderer.getContext();
  const scene = engine.scene;
  const cam = engine.camera;
  const now = performance.now();
  window.__unkneel.app.frame(now);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const read = () => { renderer.setRenderTarget(null); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
  const A = read();
  const soldiers = [];
  scene.traverse((o) => { if (o.isSkinnedMesh && o.name === 'soldier-body') soldiers.push(o); });
  const shown = soldiers.filter((m) => { for (let p = m; p; p = p.parent) if (!p.visible) return false; return true; });
  const roots = shown.map((m) => m.parent);
  // B: the same frame without the soldiers (their weapons go with them: the whole soldier group).
  for (const r of roots) r.visible = false;
  engine.render(0, ctx.debug.frame);
  const B = read();
  for (const r of roots) r.visible = true;
  // S: only the soldiers, each in its own flat colour (id = index + 1 in the red channel).
  const hidden = [];
  scene.traverse((o) => {
    if (o === scene || !o.visible) return;
    if (o.isMesh || o.isSprite || o.isPoints || o.isLine) {
      let inSoldier = false;
      for (let p = o; p; p = p.parent) if (roots.includes(p)) { inSoldier = true; break; }
      if (!inSoldier) { o.visible = false; hidden.push(o); }
    }
  });
  // Use the post chain anyway: a soldier is "there" where the canvas differs from the empty frame (E).
  const savedBg = scene.background;
  const savedFog = scene.fog;
  const savedEnv = scene.environment;
  scene.fog = null;
  engine.render(0, ctx.debug.frame);
  const S = read();
  for (const o of hidden) o.visible = true;
  for (const r of roots) r.visible = false;
  for (const o of hidden) o.visible = false;
  engine.render(0, ctx.debug.frame);
  const E = read();
  for (const r of roots) r.visible = true;
  for (const o of hidden) o.visible = true;
  scene.fog = savedFog;
  scene.background = savedBg;
  scene.environment = savedEnv;
  // Draw the real frame again so the screenshot shows it.
  engine.render(0, ctx.debug.frame);
  window.__hold();
  // Per soldier: project its skinned vertices for a box; inside the box count silhouette pixels
  // (S != E) and visible ones (also A != B).
  const V = cam.position.clone();
  const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
  const out = [];
  const diff = (P, Q, i) => Math.abs(P[i] - Q[i]) + Math.abs(P[i + 1] - Q[i + 1]) + Math.abs(P[i + 2] - Q[i + 2]) > 12;
  for (const mesh of shown) {
    const n = mesh.geometry.attributes.position.count;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, inside = 0;
    for (let i = 0; i < n; i += 3) {
      mesh.getVertexPosition(i, V);
      V.applyMatrix4(mesh.matrixWorld).project(cam);
      if (V.z <= -1 || V.z >= 1) continue;
      const sx = (V.x * 0.5 + 0.5) * w, sy = (V.y * 0.5 + 0.5) * h; // GL rows: bottom up
      inside++;
      x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy);
    }
    if (!inside) continue;
    const bx0 = Math.max(0, Math.floor(x0) - 2), by0 = Math.max(0, Math.floor(y0) - 2), bx1 = Math.min(w - 1, Math.ceil(x1) + 2), by1 = Math.min(h - 1, Math.ceil(y1) + 2);
    if (bx1 < bx0 || by1 < by0) continue;
    let sil = 0, vis = 0, visTop = 0, silTop = 0, visBot = 0, silBot = 0;
    const midY = (by0 + by1) / 2;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const i = (y * w + x) * 4;
      if (!diff(S, E, i)) continue;
      sil++;
      const top = y > midY;
      if (top) silTop++; else silBot++;
      if (diff(A, B, i)) { vis++; if (top) visTop++; else visBot++; }
    }
    const r = mesh.parent;
    const c = cam.position;
    const los = [0.15, 0.5, 0.95, 1.3, 1.6].map((hh) => {
      const tx = r.position.x - c.x, ty = r.position.y + hh - c.y, tz = r.position.z - c.z;
      const len = Math.hypot(tx, ty, tz);
      return ctx.world.raycast(c.x, c.y, c.z, tx / len, ty / len, tz / len, len - 0.25, 68, hit) ? 0 : 1;
    });
    out.push({
      box: [bx0, h - 1 - by1, bx1, h - 1 - by0], // CSS-ish (top-left origin) at pixel ratio 1
      d: +Math.hypot(r.position.x - c.x, r.position.y - c.y, r.position.z - c.z).toFixed(1),
      pos: [r.position.x, r.position.y, r.position.z].map((v) => +v.toFixed(2)),
      sil, vis, frac: sil ? +(vis / sil).toFixed(2) : null, top: silTop ? +(visTop / silTop).toFixed(2) : null, bot: silBot ? +(visBot / silBot).toFixed(2) : null,
      los: los.join(''), tris: mesh.geometry.userData?.triangles, fade: mesh.material.userData?.kitFade?.value, rim: +(mesh.material.userData?.kitRim?.value?.w || 0).toFixed(2),
    });
  }
  return { w, h, dpr: devicePixelRatio, cam: [cam.position.x, cam.position.y, cam.position.z, cam.rotation.y, cam.rotation.x].map((v) => +v.toFixed(3)), soldiers: out };
});

const log = [];
for (let s = 0; s < SHOTS; s++) {
  await page.waitForTimeout(EVERY);
  await page.evaluate(() => window.__hold());
  await page.waitForTimeout(50);
  const a = await analyse();
  const name = `f${String(s).padStart(3, '0')}.png`;
  await page.screenshot({ path: join(OUT, name) });
  await page.evaluate(() => window.__release());
  log.push({ name, ...a });
  writeFileSync(join(OUT, 'held.json'), JSON.stringify(log, null, 1));
  const big = a.soldiers.filter((x) => x.sil > 150);
  console.log(name, JSON.stringify(big.map((x) => [x.d, x.sil, x.frac, x.top, x.bot, x.los])));
}
await browser.close();
