#!/usr/bin/env node
// Alive but not shown: after every engine.render of a live match, every remote player the events
// say is alive (PLAYER_SPAWNED more than 0.6 s ago and no PLAYER_DIED since) must have
// `view.alive`, and every view that is alive must have a visible soldier within 1 m of it.
// Counts the checks and the frames (and episodes) where that fails.
//
//   node tools/soldier-presence.mjs --url=http://localhost:3300 --q="autoplay=1&botplay=1&map=drydock&bots=9"
//        [--quality=low] [--seconds=90] [--out=.shots/presence]
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3300');
const Q = String(flags.q || 'autoplay=1&botplay=1&map=drydock&bots=9');
const QUALITY = String(flags.quality || 'low');
const SECONDS = Number(flags.seconds || 90);
const OUT = resolve(String(flags.out || '.shots/presence'));
mkdirSync(OUT, { recursive: true });
// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 240 s ready wait and fixed 10 s settle, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: chromePath(process.env.CHROME_BIN || undefined),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?${Q}&mute=1&quality=${QUALITY}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__unkneel?.ready, null, { timeout: 240000, polling: 500 });
await page.evaluate(() => {
  const ctx = window.__unkneel.ctx;
  const engine = ctx.engine;
  const P = (window.__p3 = { frames: 0, checks: 0, aliveNoView: 0, viewNoSoldier: 0, soldierWrongPlace: 0, episodes: [], spawns: 0, deaths: 0 });
  const life = new Map();
  ctx.events.on('player:spawned', (p) => { if (!p.local) { P.spawns++; life.set(p.playerId, { spawnedAt: performance.now(), dead: false }); } });
  ctx.events.on('player:died', (p) => { if (!p.local) { P.deaths++; const l = life.get(p.playerId) || {}; l.dead = true; life.set(p.playerId, l); } });
  const open = new Map();
  const render = engine.render;
  engine.render = function (...a) {
    const r = render.apply(this, a);
    try {
      P.frames++;
      const now = performance.now();
      const views = ctx.game.getRemotePlayers();
      const soldiers = [];
      engine.scene.traverse((o) => { if (o.name === 'soldier' && o.visible && o.parent) soldiers.push(o); });
      for (const v of views) {
        const l = life.get(v.id);
        const expectAlive = l && !l.dead && now - l.spawnedAt > 600;
        let problem = '';
        if (expectAlive && !v.alive) problem = 'alive-by-events, view dead';
        else if (v.alive) {
          let best = 1e9;
          for (const s of soldiers) best = Math.min(best, Math.hypot(s.position.x - v.x, s.position.z - v.z));
          if (best > 1) problem = soldiers.length ? `view alive, no soldier within 1 m (nearest ${best.toFixed(2)})` : 'view alive, no soldier';
        }
        if (expectAlive || v.alive) P.checks++;
        const key = v.id;
        if (problem) {
          if (problem.startsWith('alive-by')) P.aliveNoView++; else P.viewNoSoldier++;
          const ep = open.get(key);
          if (ep) ep.frames++;
          else open.set(key, { id: key, problem, from: now, frames: 1, pos: [v.x, v.y, v.z].map((n) => +n.toFixed(2)) });
        } else if (open.has(key)) {
          const ep = open.get(key);
          ep.ms = Math.round(now - ep.from);
          P.episodes.push(ep);
          open.delete(key);
        }
      }
    } catch (e) { P.err = String(e); }
    return r;
  };
});
const t0 = Date.now();
while (Date.now() - t0 < SECONDS * 1000) {
  await page.waitForTimeout(10000);
  const s = await page.evaluate(() => { const P = window.__p3; return { frames: P.frames, checks: P.checks, aliveNoView: P.aliveNoView, viewNoSoldier: P.viewNoSoldier, episodes: P.episodes.length, spawns: P.spawns, deaths: P.deaths, err: P.err }; });
  console.log(JSON.stringify(s));
}
const res = await page.evaluate(() => window.__p3);
writeFileSync(join(OUT, 'p3.json'), JSON.stringify(res, null, 1));
const long = res.episodes.filter((e) => e.frames > 2);
console.log('episodes', res.episodes.length, 'longer than 2 frames', long.length, JSON.stringify(long.slice(0, 20)));
await browser.close();
