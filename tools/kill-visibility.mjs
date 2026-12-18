#!/usr/bin/env node
// Was the killer visible to the victim? A live botplay match on the real GPU (the four-way frame
// of tools/soldier-visibility.mjs). For EVERY gun kill of the match, in the kill
// event's own task (before the victim becomes a corpse), the camera is put at the victim's eye,
// looking at the killer's chest, and the frame is drawn four ways: as drawn (A), without the killer
// (B), only the killer (S) and nothing (E); the victim's own soldier and the first-person view are
// hidden throughout. The killer's silhouette is S != E; what of it the victim could see is also
// A != B. A killer with a silhouette and (almost) no visible pixels was hidden from the victim by
// what is drawn: walls, props, bushes, signs, loads. Field of view is left out on purpose (a shot
// in the back is not what this is about). Also logged: the build's own line of sight from that eye
// to the killer's head, chest and legs (bullet mask; sightLine where the build has it).
//
//   node tools/kill-visibility.mjs --url=http://localhost:31xx --map=sandhaven [--minutes=8] [--quality=low]
//        [--out=.shots/kill-visibility] [--label=run]
//
// Writes <out>/<label>-<map>/kills.json and a picture of every kill with the killer hidden (his
// silhouette hatched in magenta). tools/concealed-kills.mjs is the headless, high-volume counterpart.
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const flags = parseFlags();
if (!flags.url) {
  console.error('kill-visibility: pass --url=http://localhost:<port> (never the live server on 3000)');
  process.exit(2);
}
const BASE = String(flags.url);
const MAP = String(flags.map || 'sandhaven');
const MINUTES = Number(flags.minutes || 8);
const QUALITY = String(flags.quality || 'low');
const LABEL = String(flags.label || 'run');
const OUT = resolve(String(flags.out || '.shots/kill-visibility'), `${LABEL}-${MAP}`);
mkdirSync(OUT, { recursive: true });

// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 300 s ready wait and fixed 3 s settle, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: chromePath(process.env.CHROME_BIN || undefined),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?autoplay=1&botplay=1&map=${MAP}&bots=7&mute=1&quality=${QUALITY}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx?.game?.getLocalId?.(), null, { timeout: 300000, polling: 500 });
await page.waitForTimeout(3000);

await page.evaluate(() => {
  const ctx = window.__unkneel.ctx;
  const engine = ctx.engine;
  const renderer = engine.renderer;
  const cam = engine.camera;
  const scene = engine.scene;
  const gl = renderer.getContext();
  const kills = (window.__kills = []);
  window.__stats = { kills: 0 };
  const read = () => {
    renderer.setRenderTarget(null);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const diff = (P, Q, i) => Math.abs(P[i] - Q[i]) + Math.abs(P[i + 1] - Q[i + 1]) + Math.abs(P[i + 2] - Q[i + 2]) > 12;
  const viewOf = (id) => (id === ctx.game.getLocalId() ? ctx.game.getLocalView() : ctx.game.getRemotePlayer(id));
  const crouched = (v) => (v.flags !== undefined ? (v.flags & 2) !== 0 : v.crouchT > 0.5);
  const rootNear = (v) => {
    let best = null;
    let bestD = 1.5;
    const wp = cam.position.clone();
    scene.traverse((o) => {
      if (!(o.isSkinnedMesh && o.name === 'soldier-body')) return;
      for (let p = o; p; p = p.parent) if (!p.visible) return;
      o.parent.getWorldPosition(wp);
      const d = Math.hypot(wp.x - v.x, wp.z - v.z) + Math.abs(wp.y - v.y);
      if (d < bestD) {
        bestD = d;
        best = o.parent;
      }
    });
    return best;
  };
  ctx.events.on('combat:kill', (k) => {
    window.__stats.kills++;
    if (!k.killerId || k.killerId === k.victimId) return;
    // Gun kills only: a grenade or a fall needs no line of sight.
    if (['frag', 'knife', 'fall', 'world', 'flash', 'smoke'].includes(String(k.cause))) return;
    const vv = viewOf(k.victimId);
    const kv = viewOf(k.killerId);
    if (!vv || !kv) return;
    const localId = ctx.game.getLocalId();
    const saved = { pos: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
    const viewWas = engine.viewScene.visible;
    const killer = k.killerId === localId ? null : rootNear(kv);
    const victim = k.victimId === localId ? null : rootNear(vv);
    const rec = { victim: k.victimId, killer: k.killerId, cause: k.cause, dist: k.distance, local: k.victimId === localId ? 'victim' : k.killerId === localId ? 'killer' : '', soldier: !!killer, sil: 0, vis: 0, los: '', sight: '' };
    const eye = { x: vv.x, y: vv.y + (crouched(vv) ? 1.05 : 1.62), z: vv.z };
    const kc = crouched(kv);
    const heights = kc ? [1.04, 0.75, 0.25] : [1.64, 1.29, 0.47];
    for (const hh of heights) {
      rec.los += ctx.world.lineOfSight(eye.x, eye.y, eye.z, kv.x, kv.y + hh, kv.z, 4) ? '1' : '0';
      rec.sight += typeof ctx.world.sightLine === 'function' ? (ctx.world.sightLine(eye.x, eye.y, eye.z, kv.x, kv.y + hh, kv.z) ? '1' : '0') : '-';
    }
    if (!killer) {
      kills.push(rec);
      return;
    }
    try {
      engine.viewScene.visible = false;
      if (victim) victim.visible = false;
      cam.position.set(eye.x, eye.y, eye.z);
      cam.lookAt(kv.x, kv.y + heights[1], kv.z);
      cam.fov = 70;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      engine.render(0, ctx.debug.frame);
      const A = read();
      killer.visible = false;
      engine.render(0, ctx.debug.frame);
      const B = read();
      killer.visible = true;
      const hidden = [];
      scene.traverse((o) => {
        if (o === scene || !o.visible) return;
        if (o.isMesh || o.isSprite || o.isPoints || o.isLine) {
          for (let p = o; p; p = p.parent) if (p === killer) return;
          o.visible = false;
          hidden.push(o);
        }
      });
      const fog = scene.fog;
      scene.fog = null;
      engine.render(0, ctx.debug.frame);
      const S = read();
      killer.visible = false;
      engine.render(0, ctx.debug.frame);
      const E = read();
      killer.visible = true;
      for (const o of hidden) o.visible = true;
      scene.fog = fog;
      let sil = 0;
      let vis = 0;
      for (let i = 0; i < A.length; i += 4) {
        if (!diff(S, E, i)) continue;
        sil++;
        if (diff(A, B, i)) vis++;
      }
      rec.sil = sil;
      rec.vis = vis;
      if (sil >= 30 && vis < Math.max(10, sil * 0.05)) {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const c2 = document.createElement('canvas');
        c2.width = w;
        c2.height = h;
        const g2 = c2.getContext('2d');
        const img = g2.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          const src = (h - 1 - y) * w * 4;
          img.data.set(A.subarray(src, src + w * 4), y * w * 4);
          for (let x = 0; x < w; x++) {
            const i = src + x * 4;
            if (diff(S, E, i) && !diff(A, B, i) && (x + y) % 3 === 0) img.data.set([255, 0, 255, 255], y * w * 4 + x * 4);
          }
        }
        g2.putImageData(img, 0, 0);
        rec.png = c2.toDataURL('image/png');
      }
    } finally {
      if (victim) victim.visible = true;
      engine.viewScene.visible = viewWas;
      cam.position.copy(saved.pos);
      cam.quaternion.copy(saved.q);
      cam.fov = saved.fov;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
    }
    kills.push(rec);
  });
});

const until = Date.now() + MINUTES * 60000;
let seen = 0;
let lastState = '';
while (Date.now() < until) {
  await page.waitForTimeout(4000);
  const d = await page.evaluate(() => ({ kills: window.__kills.map(({ png, ...r }) => ({ ...r, png: !!png })), stats: window.__stats, state: window.__unkneel.state() }));
  for (const r of d.kills.slice(seen)) {
    seen++;
    console.log(`${LABEL} ${MAP} kill ${seen}: ${r.killer} -> ${r.victim}${r.local ? ' (local ' + r.local + ')' : ''} ${r.cause} ${typeof r.dist === 'number' ? r.dist.toFixed(1) : '?'} m  silhouette ${r.sil} px, visible ${r.vis} px  los ${r.los} sight ${r.sight}${r.png ? '  [shot]' : ''}`);
    if (r.png) {
      const dataUrl = await page.evaluate((n) => window.__kills[n].png, seen - 1);
      writeFileSync(join(OUT, `kill-${String(seen).padStart(3, '0')}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
      await page.evaluate((n) => { window.__kills[n].png = true; }, seen - 1);
    }
  }
  writeFileSync(join(OUT, 'kills.json'), JSON.stringify(d, null, 1));
  if (d.state !== lastState) console.log('state:', (lastState = d.state));
}
const final = await page.evaluate(() => ({ kills: window.__kills.map(({ png, ...r }) => ({ ...r, png: !!png })), stats: window.__stats }));
writeFileSync(join(OUT, 'kills.json'), JSON.stringify(final, null, 1));
const rows = final.kills.filter((r) => r.soldier);
const hidden = rows.filter((r) => r.sil >= 30 && r.vis < Math.max(10, r.sil * 0.05));
console.log(JSON.stringify({ label: LABEL, map: MAP, kills: final.kills.length, measured: rows.length, hidden: hidden.length, hiddenWithBulletLos: hidden.filter((r) => r.los.includes('1')).length }));
await browser.close();
