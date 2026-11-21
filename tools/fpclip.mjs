#!/usr/bin/env node
// First-person clips at real speed (offline practice): the page's loop is stopped and frames are
// stepped at exactly 1/60 s through __bl.app.frame, with a screenshot after each kept frame, so the
// clip plays at real speed whatever the capture costs. Buttons follow a script (SCRIPTS below:
// scope, scopefire, lean, leanads, leanfire, leanmove, burst, handle, taps). Writes the frames,
// log.json (ADS progress and lean per frame), events.json (the clip time of every shot, hit and kill
// of the local player, for tools/fpclip-audio.mjs) and clip.mp4 (ffmpeg).
//   node tools/fpclip.mjs --url=http://localhost:3000 --script=scope --weapon=longbow [--out=.shots/clip-scope-longbow]
//        [--quality=medium] [--map=testrange] [--pose=x,y,z,yawDeg,pitchDeg] [--fps=30] [--w=1280 --h=720] [--dummies=4]
//        [--face=20]   stand that many metres from the first enemy dummy, in the open with a clear line, aimed at its chest
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const BASE = String(flags.url || 'http://localhost:3000');
const MAP = String(flags.map || 'testrange');
const QUALITY = String(flags.quality || 'medium');
const SCRIPT = String(flags.script || 'scope');
const WEAPON = String(flags.weapon || 'longbow');
const FPS = Number(flags.fps || 30);
const OUT = resolve(String(flags.out || `.shots/clip-${SCRIPT}-${WEAPON}`));
const POSE = flags.pose ? String(flags.pose).split(',').map(Number) : null;
const DUMMIES = Number(flags.dummies ?? 4);
const FACE = flags.face ? Number(flags.face) : 0;
const STILLS = flags.stills ? String(flags.stills).split(',').map(Number) : [];
const EXTRA = flags.extra ? String(flags.extra) : '';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const B = { FIRE: 128, ADS: 256, SPRINT: 64, LEAN_LEFT: 16384, LEAN_RIGHT: 32768, FORWARD: 1, BACK: 2, LEFT: 4, RIGHT: 8 };
// Timelines: [seconds, buttons, mouse x, mouse y] segments; the mouse counts are per 1/60 s frame.
const SCRIPTS = {
  scope: [[0.5, 0], [1.6, B.ADS], [0.9, 0]],
  scopefire: [[0.4, 0], [1.0, B.ADS], [0.15, B.ADS | B.FIRE], [1.2, B.ADS], [0.6, 0]],
  lean: [[0.4, 0], [0.9, B.LEAN_RIGHT], [0.6, 0], [0.9, B.LEAN_LEFT], [0.6, 0]],
  leanads: [[0.3, 0], [0.7, B.ADS], [0.9, B.ADS | B.LEAN_RIGHT], [0.5, B.ADS], [0.9, B.ADS | B.LEAN_LEFT], [0.5, B.ADS], [0.4, 0]],
  leanfire: [[0.3, 0], [0.5, B.LEAN_RIGHT], [0.6, B.LEAN_RIGHT | B.ADS], [0.25, B.LEAN_RIGHT | B.ADS | B.FIRE], [0.4, B.LEAN_RIGHT | B.ADS], [0.6, 0]],
  leanmove: [[0.3, B.RIGHT], [0.9, B.RIGHT | B.LEAN_RIGHT], [0.5, B.LEFT], [0.9, B.LEFT | B.LEAN_LEFT], [0.4, 0]],
  // Gun handling: a held trigger from the hip, then aimed.
  burst: [[0.4, 0], [0.8, B.FIRE], [0.6, 0], [0.45, B.ADS], [1.0, B.ADS | B.FIRE], [0.7, B.ADS], [0.3, 0]],
  // Single aimed shots, a beat apart (first-shot kick and recovery).
  taps: [[0.3, 0], [0.45, B.ADS], [0.05, B.ADS | B.FIRE], [0.45, B.ADS], [0.05, B.ADS | B.FIRE], [0.45, B.ADS], [0.05, B.ADS | B.FIRE], [0.6, B.ADS], [0.3, 0]],
  // Walk, turn (weapon lag), sprint, stop, aim and turn, idle sway.
  handle: [[0.3, 0], [0.8, B.FORWARD], [0.5, B.FORWARD, 14, 0], [0.5, B.FORWARD, -14, 0], [0.9, B.FORWARD | B.SPRINT], [0.4, 0], [0.4, B.ADS], [0.5, B.ADS, 6, 0], [0.5, B.ADS, -6, 0], [1.2, B.ADS], [0.3, 0]],
};
const timeline = SCRIPTS[SCRIPT];
if (!timeline) throw new Error(`unknown script ${SCRIPT}`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: Number(flags.w || 1280), height: Number(flags.h || 720) } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?offline=1&map=${MAP}&dummies=${DUMMIES}&mute=1&quality=${QUALITY}${EXTRA ? `&${EXTRA}` : ''}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__bl?.ready, null, { timeout: 240000, polling: 500 });
await page.evaluate(() => {
  window.__fp = { buttons: 0, slot: 0, dx: 0, dy: 0, lookX: 0, lookY: 0 };
  const out = { buttons: 0, dx: 0, dy: 0, slot: 0 };
  window.__bl.ctx.input.setOverride(() => {
    out.buttons = window.__fp.buttons;
    out.slot = window.__fp.slot;
    out.dx = window.__fp.dx + window.__fp.lookX;
    out.dy = window.__fp.dy + window.__fp.lookY;
    window.__fp.dx = 0;
    window.__fp.dy = 0;
    return out;
  });
});
const primary = WEAPON === 'p9' || WEAPON === 'judge' ? 'kr7' : WEAPON;
await page.evaluate((p) => window.__bl.ctx.events.emit('ui:setloadout', { loadout: { primary: p, secondary: 'p9', tactical: 'flash' } }), primary);
const deadline = Date.now() + 60000;
while (Date.now() < deadline) {
  const ok = await page.evaluate((p) => { const s = window.__bl.ctx.game.getLocalState(); return s.weapons[0] === p && s.switchTimer <= 0 && s.equipPhase === 0; }, primary);
  if (ok) break;
  await page.waitForTimeout(200);
}
if (POSE) await page.evaluate((p) => window.__bl.teleport(...p), POSE);
if (FACE > 0) {
  const spot = await page.evaluate((range) => {
    const ctx = window.__bl.ctx;
    const w = ctx.world;
    const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
    for (const v of ctx.game.getRemotePlayers().filter((p) => p.alive && p.enemy)) {
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        const sx = v.x + Math.sin(a) * range;
        const sz = v.z + Math.cos(a) * range;
        if (!w.groundAt(sx, v.y + 4, sz, 8, hit)) continue;
        const sy = hit.y;
        if (Math.abs(sy - v.y) > 3 || w.overlapBox(sx - 0.6, sy + 0.1, sz - 0.6, sx + 0.6, sy + 1.8, sz + 0.6)) continue;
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
        const pitch = Math.atan2(v.y + 1.2 - (sy + 1.62), Math.hypot(v.x - sx, v.z - sz));
        return [sx, sy, sz, (yaw * 180) / Math.PI, (pitch * 180) / Math.PI];
      }
    }
    return null;
  }, FACE);
  console.log('face', JSON.stringify(spot));
  if (spot) await page.evaluate((p) => window.__bl.teleport(...p), spot);
}
await page.waitForTimeout(1500);

// Stop the page's own loop; from here frames are stepped. The local player's shots, hits and kills
// are noted at their clip time (seconds since the script began) for the audio track.
await page.evaluate(() => {
  window.__clipT = -1;
  window.__clipEvents = [];
  const note = (kind, extra) => {
    if (window.__clipT >= 0) window.__clipEvents.push({ t: +window.__clipT.toFixed(4), kind, ...extra });
  };
  const bus = window.__bl.ctx.events;
  bus.on('local:fire', (s) => note('shot', { weapon: s.weaponId }));
  bus.on('local:dryfire', () => note('dry', {}));
  bus.on('combat:hitdealt', (e) => note('hit', { headshot: !!e.headshot, kill: !!e.fatal }));
  const real = window.requestAnimationFrame.bind(window);
  window.__queued = [];
  window.requestAnimationFrame = (fn) => { window.__queued.push(fn); return 1; };
  window.__vt = performance.now() + 50;
  window.__realRAF = real;
});
await page.waitForTimeout(200);
const step = (n) => page.evaluate(([n, dt]) => {
  for (let i = 0; i < n; i++) {
    window.__vt += dt;
    if (window.__clipT >= 0) window.__clipT += dt / 1000;
    window.__bl.app.frame(window.__vt);
  }
  const s = window.__bl.ctx.game.getLocalState();
  return { ads: s.adsProgress, lean: s.lean };
}, [n, 1000 / 60]);
// Settle a few frames.
await step(20);
const perShot = Math.max(1, Math.round(60 / FPS));
let frame = 0;
const log = [];
let t = 0;
await page.evaluate(() => { window.__clipT = 0; });
for (const [secs, buttons, lookX = 0, lookY = 0] of timeline) {
  await page.evaluate(([b, x, y]) => { window.__fp.buttons = b; window.__fp.lookX = x; window.__fp.lookY = y; }, [buttons, lookX, lookY]);
  const frames = Math.round((secs * 60) / perShot);
  for (let i = 0; i < frames; i++) {
    const s = await step(perShot);
    t += perShot / 60;
    const name = `f${String(frame).padStart(4, '0')}.png`;
    await page.screenshot({ path: join(OUT, name) });
    log.push({ name, t: +t.toFixed(3), buttons, ...s });
    frame++;
  }
}
writeFileSync(join(OUT, 'log.json'), JSON.stringify(log, null, 1));
writeFileSync(join(OUT, 'events.json'), JSON.stringify(await page.evaluate(() => window.__clipEvents), null, 1));
await browser.close();
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(OUT, 'f%04d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', join(OUT, 'clip.mp4')]);
console.log('frames', frame, '->', join(OUT, 'clip.mp4'));
