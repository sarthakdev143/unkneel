#!/usr/bin/env node
// First-person clips at real speed (offline practice): the page's loop is stopped and frames are
// stepped at exactly 1/60 s through __unkneel.app.frame, with a screenshot after each kept frame, so the
// clip plays at real speed whatever the capture costs. Buttons follow a script (SCRIPTS below:
// scope, scopefire, lean, leanads, leanfire, leanmove). Writes the frames, log.json (ADS progress
// and lean per frame) and clip.mp4 (ffmpeg).
//   node tools/fpclip.mjs --url=http://localhost:3000 --script=scope --weapon=longbow [--out=.shots/clip-scope-longbow]
//        [--quality=medium] [--map=testrange] [--pose=x,y,z,yawDeg,pitchDeg] [--fps=30] [--w=1280 --h=720] [--dummies=4]
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3000');
const MAP = String(flags.map || 'testrange');
const QUALITY = String(flags.quality || 'medium');
const SCRIPT = String(flags.script || 'scope');
const WEAPON = String(flags.weapon || 'longbow');
const FPS = Number(flags.fps || 30);
const OUT = resolve(String(flags.out || `.shots/clip-${SCRIPT}-${WEAPON}`));
const POSE = flags.pose ? String(flags.pose).split(',').map(Number) : null;
const DUMMIES = Number(flags.dummies ?? 4);
const STILLS = flags.stills ? String(flags.stills).split(',').map(Number) : [];
const EXTRA = flags.extra ? String(flags.extra) : '';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const B = { FIRE: 128, ADS: 256, LEAN_LEFT: 16384, LEAN_RIGHT: 32768, FORWARD: 1, BACK: 2, LEFT: 4, RIGHT: 8 };
// Timelines: [seconds, buttons] segments.
const SCRIPTS = {
  scope: [[0.5, 0], [1.6, B.ADS], [0.9, 0]],
  scopefire: [[0.4, 0], [1.0, B.ADS], [0.15, B.ADS | B.FIRE], [1.2, B.ADS], [0.6, 0]],
  lean: [[0.4, 0], [0.9, B.LEAN_RIGHT], [0.6, 0], [0.9, B.LEAN_LEFT], [0.6, 0]],
  leanads: [[0.3, 0], [0.7, B.ADS], [0.9, B.ADS | B.LEAN_RIGHT], [0.5, B.ADS], [0.9, B.ADS | B.LEAN_LEFT], [0.5, B.ADS], [0.4, 0]],
  leanfire: [[0.3, 0], [0.5, B.LEAN_RIGHT], [0.6, B.LEAN_RIGHT | B.ADS], [0.25, B.LEAN_RIGHT | B.ADS | B.FIRE], [0.4, B.LEAN_RIGHT | B.ADS], [0.6, 0]],
  leanmove: [[0.3, B.RIGHT], [0.9, B.RIGHT | B.LEAN_RIGHT], [0.5, B.LEFT], [0.9, B.LEFT | B.LEAN_LEFT], [0.4, 0]],
};
const timeline = SCRIPTS[SCRIPT];
if (!timeline) throw new Error(`unknown script ${SCRIPT}`);

// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 240 s ready wait and fixed frame waits, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: chromePath(process.env.CHROME_BIN || undefined),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: Number(flags.w || 1280), height: Number(flags.h || 720) } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?offline=1&map=${MAP}&dummies=${DUMMIES}&mute=1&quality=${QUALITY}${EXTRA ? `&${EXTRA}` : ''}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__unkneel?.ready, null, { timeout: 240000, polling: 500 });
await page.evaluate(() => {
  window.__fp = { buttons: 0, slot: 0, dx: 0, dy: 0 };
  const out = { buttons: 0, dx: 0, dy: 0, slot: 0 };
  window.__unkneel.ctx.input.setOverride(() => {
    out.buttons = window.__fp.buttons;
    out.slot = window.__fp.slot;
    out.dx = window.__fp.dx;
    out.dy = window.__fp.dy;
    window.__fp.dx = 0;
    window.__fp.dy = 0;
    return out;
  });
});
const primary = WEAPON === 'p9' || WEAPON === 'judge' ? 'kr7' : WEAPON;
await page.evaluate((p) => window.__unkneel.ctx.events.emit('ui:setloadout', { loadout: { primary: p, secondary: 'p9', tactical: 'flash' } }), primary);
const deadline = Date.now() + 60000;
while (Date.now() < deadline) {
  const ok = await page.evaluate((p) => { const s = window.__unkneel.ctx.game.getLocalState(); return s.weapons[0] === p && s.switchTimer <= 0 && s.equipPhase === 0; }, primary);
  if (ok) break;
  await page.waitForTimeout(200);
}
if (POSE) await page.evaluate((p) => window.__unkneel.teleport(...p), POSE);
await page.waitForTimeout(1500);

// Stop the page's own loop; from here frames are stepped.
await page.evaluate(() => {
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
    window.__unkneel.app.frame(window.__vt);
  }
  const s = window.__unkneel.ctx.game.getLocalState();
  return { ads: s.adsProgress, lean: s.lean };
}, [n, 1000 / 60]);
// Settle a few frames.
await step(20);
const perShot = Math.max(1, Math.round(60 / FPS));
let frame = 0;
const log = [];
let t = 0;
for (const [secs, buttons] of timeline) {
  await page.evaluate((b) => { window.__fp.buttons = b; }, buttons);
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
await browser.close();
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(OUT, 'f%04d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', join(OUT, 'clip.mp4')]);
console.log('frames', frame, '->', join(OUT, 'clip.mp4'));
