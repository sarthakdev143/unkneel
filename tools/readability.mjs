#!/usr/bin/env node
// Enemy readability: how far an enemy soldier stands out from what is behind it, per map.
//
//   node tools/readability.mjs --url=http://localhost:3171 [--maps=drydock,sandhaven,railyard] [--quality=low]
//        [--ranges=15,35] [--per=4] [--out=.shots/readability] [--label=before]
//        [--highlight=off|subtle|strong] [--extra=classicsoldier=1]
//
// An offline practice match (?offline=1, still dummies on the map's FFA spawns). For each enemy
// dummy and each range, the local player is stood that far from it where the camera sees its
// whole body (collision world, prop collision included), facing its chest. Then, in one held frame
// (the page's loop stopped, one frame stepped), the canvas is read three times: as drawn (A), with
// every soldier hidden (B: what is behind the enemy) and with only the soldiers drawn (S, against
// an empty frame E: the enemy's full silhouette). Over the silhouette:
//   dL      mean |luma(A) - luma(B)| (sRGB 0..255): how much the enemy differs from its background
//   lost    share of silhouette pixels with |dL| < 10 and a colour difference under 24: pixels that
//           read as background
// plus a crop of A around the enemy (scaled up) for the eye. Same spots every run.
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3000').replace(/\/$/, '');
const MAPS = String(flags.maps || 'drydock,sandhaven,railyard').split(',').filter(Boolean);
const QUALITY = String(flags.quality || 'low');
const RANGES = String(flags.ranges || '15,35').split(',').map(Number);
const PER = Number(flags.per || 4);
const LABEL = String(flags.label || 'run');
const HIGHLIGHT = flags.highlight ? String(flags.highlight) : '';
const EXTRA = flags.extra ? `&${flags.extra}` : '';
const OUT = resolve(String(flags.out || '.shots/readability'));
const CHROME = chromePath(process.env.CHROME_BIN || undefined);
mkdirSync(OUT, { recursive: true });

// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 240 s ready wait and fixed 2.5 s settle, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const results = [];
for (const map of MAPS) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.log('[console]', m.text().slice(0, 400)); });
  await page.goto(`${BASE}/?offline=1&map=${map}&dummies=11&mute=1&nohud=1&quality=${QUALITY}${EXTRA}`);
  await page.waitForFunction(() => window.__unkneel?.ready, null, { timeout: 240000, polling: 500 });
  if (HIGHLIGHT) await page.evaluate((v) => window.__unkneel.ctx.settings.set('enemyHighlight', v), HIGHLIGHT);
  await page.waitForTimeout(2500);
  const spots = await page.evaluate(({ ranges, per }) => {
    const ctx = window.__unkneel.ctx;
    const w = ctx.world;
    const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
    const enemies = ctx.game.getRemotePlayers().filter((v) => v.alive && v.enemy).slice(0, per);
    const out = [];
    for (const v of enemies) {
      for (const range of ranges) {
        for (let k = 0; k < 48; k++) {
          const a = (k / 48) * Math.PI * 2;
          const sx = v.x + Math.sin(a) * range;
          const sz = v.z + Math.cos(a) * range;
          if (!w.groundAt(sx, v.y + 4, sz, 8, hit)) continue;
          const sy = hit.y;
          if (Math.abs(sy - v.y) > 3) continue;
          if (w.overlapBox(sx - 0.4, sy + 0.1, sz - 0.4, sx + 0.4, sy + 1.8, sz + 0.4)) continue;
          let clear = true;
          for (const hh of [0.15, 0.6, 1.0, 1.4, 1.7]) {
            const dx = v.x - sx;
            const dy = v.y + hh - (sy + 1.62);
            const dz = v.z - sz;
            const len = Math.hypot(dx, dy, dz);
            if (w.raycast(sx, sy + 1.62, sz, dx / len, dy / len, dz / len, len - 0.35, 68, hit)) {
              clear = false;
              break;
            }
          }
          if (!clear) continue;
          const yaw = Math.atan2(-(v.x - sx), -(v.z - sz));
          const pitch = Math.atan2(v.y + 1.1 - (sy + 1.62), Math.hypot(v.x - sx, v.z - sz));
          out.push({ id: v.id, range, x: sx, y: sy, z: sz, yawDeg: (yaw * 180) / Math.PI, pitchDeg: (pitch * 180) / Math.PI });
          break;
        }
      }
    }
    return out;
  }, { ranges: RANGES, per: PER });
  await page.evaluate(() => {
    const real = window.requestAnimationFrame.bind(window);
    let held = false;
    let pending = [];
    window.requestAnimationFrame = (fn) => (held ? (pending.push(fn), 0) : real(fn));
    window.__hold = () => { held = true; };
    window.__release = () => { held = false; const p = pending; pending = []; for (const fn of p) real(fn); };
  });
  let n = 0;
  for (const s of spots) {
    await page.evaluate((p) => window.__unkneel.teleport(p.x, p.y, p.z, p.yawDeg, p.pitchDeg), s);
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__hold());
    await page.waitForTimeout(50);
    const m = await page.evaluate((targetId) => {
      const ctx = window.__unkneel.ctx;
      const engine = ctx.engine;
      const renderer = engine.renderer;
      const gl = renderer.getContext();
      const scene = engine.scene;
      window.__unkneel.app.frame(performance.now());
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = () => { renderer.setRenderTarget(null); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const view = ctx.game.getRemotePlayer(targetId);
      // The target's soldier: the visible one standing on its view.
      let target = null;
      const roots = [];
      scene.traverse((o) => {
        if (o.name !== 'soldier' || !o.visible || !o.parent) return;
        roots.push(o);
        if (view && Math.hypot(o.position.x - view.x, o.position.z - view.z) < 0.3) target = o;
      });
      if (!target) return null;
      const A = read();
      target.visible = false;
      engine.render(0, ctx.debug.frame);
      const B = read();
      // Only the target: everything else hidden.
      const hidden = [];
      scene.traverse((o) => {
        if (o === scene || !o.visible) return;
        if (!(o.isMesh || o.isSprite || o.isPoints || o.isLine)) return;
        for (let p = o; p; p = p.parent) if (p === target) return;
        o.visible = false;
        hidden.push(o);
      });
      engine.render(0, ctx.debug.frame);
      const E = read();
      target.visible = true;
      engine.render(0, ctx.debug.frame);
      const S = read();
      for (const o of hidden) o.visible = true;
      engine.render(0, ctx.debug.frame);
      const luma = (P, i) => 0.2126 * P[i] + 0.7152 * P[i + 1] + 0.0722 * P[i + 2];
      let sil = 0;
      let sum = 0;
      let lost = 0;
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (Math.abs(S[i] - E[i]) + Math.abs(S[i + 1] - E[i + 1]) + Math.abs(S[i + 2] - E[i + 2]) <= 3) continue;
          sil++;
          const dl = Math.abs(luma(A, i) - luma(B, i));
          sum += dl;
          const dc = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
          if (dl < 10 && dc < 24) lost++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      return { sil, dL: sil ? sum / sil : 0, lost: sil ? lost / sil : 1, box: sil ? [x0, h - 1 - y1, x1, h - 1 - y0] : null, dist: Math.hypot(target.position.x - engine.camera.position.x, target.position.z - engine.camera.position.z) };
    }, s.id);
    const name = `${map}-${n}-${s.range}m-${LABEL}`;
    const full = join(OUT, `${name}-full.png`);
    await page.screenshot({ path: full });
    await page.evaluate(() => window.__release());
    if (m && m.box) {
      const [x0, y0, x1, y1] = m.box;
      const cw = Math.max(60, Math.round((x1 - x0) * 3));
      const ch = Math.max(80, Math.round((y1 - y0) * 1.8));
      const cx = Math.max(0, Math.min(1280 - cw, Math.round((x0 + x1) / 2 - cw / 2)));
      const cy = Math.max(0, Math.min(720 - ch, Math.round((y0 + y1) / 2 - ch / 2)));
      const scale = Math.max(1, Math.floor(360 / ch));
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', full, '-vf', `crop=${cw}:${ch}:${cx}:${cy},scale=${cw * scale}:${ch * scale}:flags=neighbor`, join(OUT, `${name}.png`)]);
    }
    const row = { map, sample: n, range: s.range, ...(m || { sil: 0 }), dL: m ? +m.dL.toFixed(1) : null, lost: m ? +m.lost.toFixed(3) : null };
    results.push(row);
    console.log(JSON.stringify(row));
    n++;
  }
  await page.close();
}
await browser.close();
const byMap = {};
for (const r of results) {
  if (!r.sil) continue;
  const m = (byMap[r.map] ||= { n: 0, dL: 0, lost: 0 });
  m.n++;
  m.dL += r.dL;
  m.lost += r.lost;
}
for (const [map, m] of Object.entries(byMap)) console.log(`${map}: mean dL ${(m.dL / m.n).toFixed(1)}, mean lost ${(m.lost / m.n).toFixed(3)} over ${m.n} views`);
writeFileSync(join(OUT, `readability-${LABEL}.json`), JSON.stringify({ quality: QUALITY, results, byMap }, null, 1));
