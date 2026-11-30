#!/usr/bin/env node
// Candidate board: in-engine clips for the "flashy words" treatments. Runs on a GitHub runner (job.yml),
// never on the laptop that hosts the game. Three steps:
//   stills  : a few first-person stills per map, to choose the background shot.
//   bg      : the background: the real game (offline practice, real HUD), frames stepped at exactly 1/60 s
//             through __bl.app.frame (as tools/fpclip.mjs does), the trigger pulled at the kill times.
//   overlay : each treatment (tools/board/overlay/<name>.js) drawn alone on a transparent page, frame by
//             frame on the same clock, then laid over the background frames by ffmpeg.
// Nothing here touches client/src: the treatments are candidates, injected only into the capture.
//   node tools/board/clip.mjs stills  --out=board-out
//   node tools/board/clip.mjs bg      --out=board-out --map=drydock [--pose=x,y,z,yaw,pitch]
//   node tools/board/clip.mjs overlay --out=board-out --treatments=a,b,c
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromePath, glArgs } from '../lib/chrome.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];
const flags = Object.fromEntries(process.argv.slice(3).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const OUT = resolve(String(flags.out || 'board-out'));
const PORT = Number(flags.port || 4317);
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 or 3100');
const W = 1280;
const H = 720;
const FPS = 30;
const QUALITY = String(flags.quality || 'high');
// The shared timeline (seconds): the kills of a 2 -> 3 -> 5 streak, the last one a headshot.
const TIMELINE = JSON.parse(readFileSync(join(HERE, 'timeline.json'), 'utf8'));
mkdirSync(OUT, { recursive: true });

async function launch() {
  return chromium.launch({
    executablePath: chromePath(),
    headless: true,
    args: [...glArgs(), '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
}

async function withServer(fn) {
  const { startQaServer } = await import('../portal-qa-server.mjs');
  const qa = await startQaServer({ port: PORT, distDir: resolve('dist') });
  try {
    return await fn(`http://127.0.0.1:${PORT}`);
  } finally {
    await qa.close();
  }
}

async function openGame(browser, base, { map, extra = '' }) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.setDefaultTimeout(180000);
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  // The app's frame loop runs until the world is up; then it is held (its callback re-queued on every real
  // frame, so the compositor keeps ticking and screenshots complete) and frames are stepped by hand.
  await page.addInitScript(() => {
    window.__hold = false;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => raf((t) => (window.__hold ? window.requestAnimationFrame(fn) : fn(t)));
  });
  const url = `${base}/?offline=1&map=${map}&dummies=4&mute=1&quality=${QUALITY}${extra}`;
  console.log('open', url);
  await page.goto(url);
  await page.waitForFunction(() => window.__bl?.ready, null, { timeout: 300000, polling: 500 });
  await page.evaluate(() => {
    window.__fp = { buttons: 0, slot: 0, dx: 0, dy: 0 };
    const out = { buttons: 0, dx: 0, dy: 0, slot: 0 };
    window.__bl.ctx.input.setOverride(() => {
      out.buttons = window.__fp.buttons;
      out.slot = window.__fp.slot;
      out.dx = window.__fp.dx;
      out.dy = window.__fp.dy;
      window.__fp.dx = 0;
      window.__fp.dy = 0;
      return out;
    });
  });
  await page.waitForTimeout(3000);
  // Stop the page's own loop; from here frames are stepped.
  await page.evaluate(() => {
    window.__hold = true;
    window.__vt = performance.now() + 50;
  });
  await page.waitForTimeout(200);
  return page;
}

const step = (page, n) => page.evaluate(([n, dt]) => {
  for (let i = 0; i < n; i++) {
    window.__vt += dt;
    window.__bl.app.frame(window.__vt);
  }
  const s = window.__bl.ctx.game.getLocalState();
  return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch };
}, [n, 1000 / 60]);

async function stills() {
  const maps = String(flags.maps || 'drydock,railyard,sandhaven').split(',');
  const yaws = [0, 45, 90, 135, 180, 225, 270, 315];
  mkdirSync(join(OUT, 'stills'), { recursive: true });
  const poses = {};
  await withServer(async (base) => {
    const browser = await launch();
    for (const map of maps) {
      for (const variant of ['', '&knife=1']) {
        const tag = `${map}${variant ? '-knife' : ''}`;
        let page;
        try {
          page = await openGame(browser, base, { map, extra: variant });
        } catch (err) {
          console.log('FAIL open', tag, err.message);
          continue;
        }
        const s0 = await step(page, 30);
        poses[tag] = s0;
        console.log('pose', tag, JSON.stringify(s0));
        const list = variant ? [0] : yaws;
        for (const dy of list) {
          const yawDeg = (s0.yaw * 180) / Math.PI + dy;
          await page.evaluate(([x, y, z, yaw]) => window.__bl.teleport(x, y, z, yaw, 0), [s0.x, s0.y, s0.z, yawDeg]);
          await step(page, 12);
          await page.screenshot({ path: join(OUT, 'stills', `${tag}-yaw${String(Math.round(yawDeg)).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 85 });
        }
        await page.close();
      }
    }
    await browser.close();
  });
  writeFileSync(join(OUT, 'stills', 'poses.json'), JSON.stringify(poses, null, 1));
}

async function bg() {
  const map = String(flags.map || 'drydock');
  const name = String(flags.name || map);
  const dir = join(OUT, 'bg', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const pose = flags.pose ? String(flags.pose).split(',').map(Number) : null;
  const extra = flags.extra ? `&${flags.extra}` : '';
  await withServer(async (base) => {
    const browser = await launch();
    const page = await openGame(browser, base, { map, extra });
    if (pose) await page.evaluate((p) => window.__bl.teleport(...p), pose);
    await step(page, 30);
    const frames = Math.round(TIMELINE.duration * FPS);
    const log = [];
    for (let f = 0; f < frames; f++) {
      const t = f / FPS;
      // the trigger is held a few frames before each kill (a short burst ends it)
      const firing = TIMELINE.kills.some((k) => t >= k.t - TIMELINE.burst && t < k.t);
      await page.evaluate((b) => { window.__fp.buttons = b; }, firing ? 128 : 0);
      const s = await step(page, 60 / FPS);
      await page.screenshot({ path: join(dir, `f${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
      log.push({ f, t: +t.toFixed(3), firing, ...s });
      if (f % 10 === 0) console.log(new Date().toISOString(), 'bg frame', f, '/', frames);
    }
    writeFileSync(join(dir, 'log.json'), JSON.stringify(log, null, 1));
    await browser.close();
  });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(dir, 'f%04d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', join(dir, 'bg.mp4')]);
  console.log('bg', name, '->', join(dir, 'bg.mp4'));
}

async function overlay() {
  const names = String(flags.treatments || 'a').split(',');
  const bgName = String(flags.bg || 'drydock');
  const bgDir = join(OUT, 'bg', bgName);
  if (!existsSync(join(bgDir, 'f0000.jpg'))) throw new Error(`no background frames in ${bgDir}`);
  const browser = await launch();
  mkdirSync(join(OUT, 'clips'), { recursive: true });
  for (const name of names) {
    const dir = join(OUT, 'ov', name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    page.on('pageerror', (e) => console.log('[pageerror]', name, e.message));
    page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', name, m.text()); });
    await page.goto(pathToFileURL(join(HERE, 'overlay', 'stage.html')).href + `?t=${name}`);
    // The game's own type (Archivo, OFL 1.1, the woff2 the client ships) and the game-icons.net glyphs
    // (CC BY 3.0, fetched by run.sh), handed to the page as data: no file:// font or fetch rules apply.
    const font = readFileSync(resolve('client/src/ui/fonts/archivo-latin-wdth-wght-normal.woff2')).toString('base64');
    await page.addStyleTag({ content: `@font-face { font-family: 'ArchivoBoard'; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; font-stretch: 62% 125%; }` });
    const iconDir = join(HERE, 'overlay', 'icons');
    const icons = existsSync(iconDir) ? Object.fromEntries(readdirSync(iconDir).filter((f) => f.endsWith('.svg')).map((f) => [f.replace(/\.svg$/, ''), readFileSync(join(iconDir, f), 'utf8')])) : {};
    await page.addScriptTag({ path: join(HERE, 'overlay', `${name}.js`) });
    await page.evaluate(async ([tl, icons]) => {
      await window.__treatment.init(tl, { icons });
      await document.fonts.load("600 20px 'ArchivoBoard'");
      await document.fonts.ready;
    }, [TIMELINE, icons]);
    const frames = Math.round(TIMELINE.duration * FPS);
    console.log(new Date().toISOString(), 'overlay', name);
    for (let f = 0; f < frames; f++) {
      await page.evaluate((t) => window.__treatment.render(t), f / FPS);
      await page.screenshot({ path: join(dir, `o${String(f).padStart(4, '0')}.png`), omitBackground: true });
    }
    await page.close();
    const out = join(OUT, 'clips', `${name}.mp4`);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(bgDir, 'f%04d.jpg'), '-framerate', String(FPS), '-i', join(dir, 'o%04d.png'),
      '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto,format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-crf', '21', '-preset', 'slow', '-movflags', '+faststart', out]);
    // a contact sheet of every frame around each kill (motion is judged at frame rate, not from stills)
    for (const [i, k] of TIMELINE.kills.entries()) {
      const f0 = Math.max(0, Math.round((k.t - 0.1) * FPS));
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-start_number', String(f0), '-i', join(dir, 'o%04d.png'), '-start_number', String(f0), '-i', join(bgDir, 'f%04d.jpg'),
        '-filter_complex', '[1:v][0:v]overlay=0:0,scale=426:240,tile=6x3', '-frames:v', '1', join(OUT, 'clips', `${name}-sheet${i + 1}.png`)]);
    }
    console.log('clip', name, '->', out);
  }
  await browser.close();
}

if (mode === 'stills') await stills();
else if (mode === 'bg') await bg();
else if (mode === 'overlay') await overlay();
else throw new Error('mode: stills | bg | overlay');
