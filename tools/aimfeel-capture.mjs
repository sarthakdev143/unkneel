// Aim feel A/B in a real headed Chrome on its own in-process server (CONTRACT 7.6): Classic, then the
// setting changed to Steady in the match (as Settings does; F8 is gone), for the same moves:
//   longbow  scope in, one round, scope out
//   kr7      a 10-round burst on the sights, then a 10-round burst from the hip
// Every frame the page logs the camera it drew (pitch, FOV, lens FOV) and the scope HUD (body, blink);
// a DevTools screencast keeps the pictures. Out: one MP4 per clip, A|B side by side, a contact sheet,
// and measure.json / measure.txt (the jump of a scoped round in % of the screen height, the black
// frames of a scope cycle, the FOV jolt of the sprays).
//   node tools/aimfeel-capture.mjs [--port=3137] [--out=<dir>] [--measure=N] [--slow N | --slow=N]
// --measure=N: no pictures (the screencast costs frames), the Longbow only, N scope cycles a feel at
// quality low: the jump of a scoped round and the blink frames at the game's own frame rate.
// A software WebGL runner (UNKNEEL_GL=swiftshader; tools/lib/chrome.mjs) spends seconds on a frame: the
// frame-spanning page waits and the evidence capture scale there (--slow N, 3 by default; a GPU keeps
// these figures). The holds, reload dwells and the screencast's own frame timing are the measurement: raw.
// Never port 3000 (the live game). Opens a visible window for about two minutes. Needs ffmpeg.
import { flag, flagEq } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { startServer } from '../server/index.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { BUTTON } from '../shared/constants.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const port = Number(arg('port', 3137));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', join(root, 'aimfeel-capture')));
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(flag(args, 'slow', SOFTWARE ? 3 : 1)) || (SOFTWARE ? 3 : 1);
// Waits on the page's drawn state: a software frame spends seconds, a GPU keeps these figures.
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// Evidence only (nothing reads the PNG): a software capture can time out and the run goes on.
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
// Dwells, holds and the reload waits are the clips' own timing (the measurement): raw, never scaled.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cycles = Number(arg('measure', 0)) || 0;
const video = cycles === 0;
mkdirSync(out, { recursive: true });

const server = await bootToolServer({ port, distDir: resolve(root, 'dist') });
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: false,
  args: [...glArgs(), '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const VIEW = { width: 1280, height: 720 };
const LOADOUTS = {
  longbow: { primary: 'longbow', secondary: 'judge', tactical: 'smoke' },
  kr7: { primary: 'kr7', secondary: 'p9', tactical: 'flash' },
};
const measure = { port, view: VIEW, sessions: {} };

/** In the page: the per-frame log and the input the script holds. */
function instrument() {
  const L = (window.__cap = { frames: [], buttons: 0, shots: 0, marks: [] });
  const tick = () => {
    const bl = window.__unkneel;
    const game = bl?.ctx?.game;
    const cam = bl?.ctx?.engine?.camera;
    if (game && cam && game.getCameraMode?.() === 'first') {
      const v = game.getLocalView();
      const blink = document.querySelector('.hud-scope__blink');
      const body = document.querySelector('.hud-scope__body');
      L.frames.push({
        wall: Date.now(), t: performance.now(), feel: bl.ctx.settings.get('aimFeel'),
        camPitch: cam.rotation.x, camRoll: cam.rotation.z, camFov: cam.fov, aimPitch: v.pitch, scopeFov: v.scopeFov,
        ads: v.adsProgress, overlay: game.getScopeOverlay(), zoom: game.getScopeZoom(), shots: L.shots,
        blink: blink ? Number(blink.style.opacity || 0) : 0, body: body ? Number(body.style.opacity || 0) : 0,
        x: cam.position.x, y: cam.position.y, z: cam.position.z,
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function session(name, script) {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  await page.addInitScript((loadout) => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout, aimFeel: 'classic', fov: 103, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  }, LOADOUTS[name]);
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=tdm&bots=1&mute=1&quality=${video ? 'medium' : 'low'}`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
  await sleep(2500);
  // The bot stands still 24 m down the range, a little right of the aim (in the lens, never hit).
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  const players = match ? [...match.players.values()] : [];
  const aim = await page.evaluate(() => {
    const c = window.__unkneel.ctx.engine.camera;
    const e = c.matrixWorld.elements;
    return { x: c.position.x, y: c.position.y, z: c.position.z, dx: -e[8], dz: -e[10] };
  });
  for (const b of players.filter((p) => p.brain)) {
    b.brain = IDLE_BRAIN;
    if (!b.state) continue;
    const len = Math.hypot(aim.dx, aim.dz) || 1;
    const fx = aim.dx / len;
    const fz = aim.dz / len;
    b.state.x = aim.x + fx * 24 - fz * 1.3;
    b.state.z = aim.z + fz * 24 + fx * 1.3;
    b.state.y = 0;
    b.state.vx = b.state.vy = b.state.vz = 0;
  }
  await page.evaluate(instrument);
  await page.evaluate((fire) => {
    const bl = window.__unkneel;
    bl.ctx.events.on('local:fire', () => window.__cap.shots++);
    bl.ctx.input.setOverride(() => ({ buttons: window.__cap.buttons, dx: 0, dy: 0, slot: -1 }));
    void fire;
  }, BUTTON.FIRE);
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
  // The pictures: a screencast of what Chrome composites (canvas and HUD together).
  const cdp = await context.newCDPSession(page);
  const shots = [];
  if (video) cdp.on('Page.screencastFrame', (f) => {
    shots.push({ wall: f.metadata.timestamp * 1000, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  if (video) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  await sleep(600);
  const marks = [];
  let feelNow = 'classic';
  const hold = async (buttons, ms) => {
    await page.evaluate((b) => (window.__cap.buttons = b), buttons);
    await sleep(ms);
  };
  const waitShots = async (n, buttons, maxMs = 4000) => {
    await page.evaluate((b) => (window.__cap.buttons = b), buttons);
    await page.waitForFunction((k) => window.__cap.shots >= k, n, { timeout: waitMs(maxMs), polling: 'raf' }).catch(() => {});
  };
  const shotsNow = () => page.evaluate(() => window.__cap.shots);
  const clip = async (label, fn) => {
    const from = Date.now();
    await fn({ hold, waitShots, shotsNow });
    marks.push({ label, feel: feelNow, from, to: Date.now() });
  };
  for (const feel of ['classic', 'steady']) {
    feelNow = feel;
    if (feel === 'steady') {
      // The setting changed in the match, as Settings > Mouse & Aim does (the status line says "Aim feel: Steady").
      await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:setsetting', { key: 'aimFeel', value: 'steady' }));
      await sleep(400);
      if (video) await page.screenshot({ path: join(out, `${name}-feel-toast.png`), timeout: SHOT_TIMEOUT }).catch((e) => console.log(`INFO feel-toast screenshot: ${String(e?.message || e).split('\n')[0]}`));
      await sleep(900);
    }
    const now = await page.evaluate(() => window.__unkneel.ctx.settings.get('aimFeel'));
    if (now !== feel) throw new Error(`${name}: the feel is ${now}, wanted ${feel}`);
    await script(clip, feel);
  }
  await cdp.send('Page.stopScreencast').catch(() => {});
  const frames = await page.evaluate(() => window.__cap.frames);
  await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
  await context.close();
  return { frames, shots, marks };
}

/** Mean luma of each screencast picture, in a blank page (canvas, 160 x 90). */
async function lumas(list) {
  const page = await browser.newPage();
  const res = [];
  for (let i = 0; i < list.length; i += 40) {
    const batch = list.slice(i, i + 40).map((s) => `data:image/jpeg;base64,${s.data}`);
    res.push(
      ...(await page.evaluate(async (urls) => {
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const g = c.getContext('2d', { willReadFrequently: true });
        const outL = [];
        for (const u of urls) {
          const img = new Image();
          img.src = u;
          await img.decode();
          g.drawImage(img, 0, 0, 160, 90);
          const d = g.getImageData(0, 0, 160, 90).data;
          let s = 0;
          for (let k = 0; k < d.length; k += 4) s += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
          outL.push(s / (d.length / 4) / 255);
        }
        return outL;
      }, batch)),
    );
  }
  await page.close();
  return res;
}

/** Write a clip's pictures and make an MP4 at their own timing (30 fps). */
function encode(frames, file) {
  const dir = join(out, '_frames', file);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let list = '';
  frames.forEach((f, i) => {
    const p = join(dir, `${String(i).padStart(4, '0')}.jpg`);
    writeFileSync(p, Buffer.from(f.data, 'base64'));
    const next = frames[i + 1];
    const dur = next ? Math.max(0.001, (next.wall - f.wall) / 1000) : 0.033;
    list += `file '${p.replace(/\\/g, '/')}'\nduration ${dur.toFixed(4)}\n`;
  });
  if (frames.length) list += `file '${join(dir, `${String(frames.length - 1).padStart(4, '0')}.jpg`).replace(/\\/g, '/')}'\n`;
  const listFile = join(dir, 'list.txt');
  writeFileSync(listFile, list);
  const mp4 = join(out, `${file}.mp4`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '20', mp4]);
  return mp4;
}

function sideBySide(a, b, file, title, seconds) {
  const mp4 = join(out, `${file}.mp4`);
  const font = 'C\\:/Windows/Fonts/arial.ttf';
  const label = (t) => `drawtext=fontfile='${font}':text='${t}':x=24:y=20:fontsize=34:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=10`;
  const filter = `[0:v]${label(`A Classic - ${title}`)}[a];[1:v]${label(`B Steady - ${title}`)}[b];[a][b]hstack=inputs=2:shortest=1,scale=1920:-2,format=yuv420p[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', a, '-i', b, '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-crf', '21', mp4]);
  const sheet = join(out, `${file}-sheet.png`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `fps=${(18 / Math.max(1, seconds)).toFixed(3)},scale=640:-2,tile=3x6:padding=4`, '-frames:v', '1', sheet]);
  return [mp4, sheet];
}

const inClip = (m, w) => w >= m.from && w <= m.to;

/** The measurements of one clip from the per-frame log and the pictures' luma. */
function analyse(log, pics, luma, m) {
  const fr = log.filter((f) => inClip(m, f.wall));
  const res = { frames: fr.length, pictures: 0 };
  const firstShot = fr.findIndex((f, i) => i > 0 && f.shots > fr[i - 1].shots);
  if (firstShot > 0) {
    const before = fr[firstShot - 1];
    const span = fr.filter((f) => f.wall >= before.wall && f.wall <= before.wall + 400);
    const peak = Math.max(...span.map((f) => f.camPitch));
    const deg = ((peak - before.camPitch) * 180) / Math.PI;
    // The lens shows LocalView.scopeFov over the canvas height (the vignette's px formula, 9.13).
    const fov = before.overlay > 0 ? before.scopeFov : before.camFov;
    // The longest frame around the round: a hitch there hides the peak (the view has begun to return).
    let gap = 0;
    for (let i = 1; i < span.length; i++) gap = Math.max(gap, span[i].t - span[i - 1].t);
    res.shot = { jumpDeg: +deg.toFixed(3), lensFovDeg: +fov.toFixed(2), jumpScreenPct: +((deg / fov) * 100).toFixed(1), zoom: before.zoom, ads: +before.ads.toFixed(3), longestFrameMs: Math.round(gap) };
  }
  // The world FOV while the rounds leave (and 150 ms after): the per-round zoom jolt.
  const fired = fr.filter((f, i) => i > 0 && f.shots > fr[i - 1].shots);
  if (fired.length) {
    const from = fired[0].wall;
    const to = fired[fired.length - 1].wall + 150;
    const fovs = fr.filter((f) => f.wall >= from && f.wall <= to).map((f) => f.camFov);
    res.worldFov = { min: +Math.min(...fovs).toFixed(3), max: +Math.max(...fovs).toFixed(3), joltPct: +((Math.max(...fovs) / Math.min(...fovs) - 1) * 100).toFixed(2) };
  }
  const rolls = fr.map((f) => Math.abs(f.camRoll));
  res.maxRollDeg = +((Math.max(0, ...rolls) * 180) / Math.PI).toFixed(3);
  res.blinkFramesHalf = fr.filter((f) => f.blink >= 0.5).length;
  res.blinkPeak = Math.max(0, ...fr.map((f) => f.blink));
  res.shots = fr.length ? fr[fr.length - 1].shots - fr[0].shots : 0;
  // Pictures: dark frames against the hip picture before the scope came up.
  const idx = pics.map((p, i) => i).filter((i) => inClip(m, pics[i].wall));
  res.pictures = idx.length;
  if (idx.length) {
    const hip = luma[idx[0]];
    res.hipLuma = +hip.toFixed(3);
    res.minLumaRatio = +(Math.min(...idx.map((i) => luma[i])) / hip).toFixed(3);
    res.blackPictures = idx.filter((i) => luma[i] < 0.25 * hip).length;
  }
  return res;
}

/** --measure: N scope cycles a feel, no pictures; the jump of each round and the blink frames. */
async function measureOnly() {
  const lb = await session('longbow', async (clip) => {
    // A full magazine (5) for each feel: an empty one reloads, and the next round leaves from the hip.
    await clip('reload', async ({ hold }) => {
      await hold(BUTTON.RELOAD, 120);
      await hold(0, 4200);
    });
    for (let i = 0; i < Math.min(cycles, 4); i++) {
      await clip('scope', async ({ hold, waitShots, shotsNow }) => {
        await hold(0, 400);
        await hold(BUTTON.ADS, 800);
        const n = await shotsNow();
        await waitShots(n + 1, BUTTON.ADS | BUTTON.FIRE);
        await hold(BUTTON.ADS, 1450);
        await hold(0, 700);
      });
    }
  });
  const res = {};
  for (const feel of ['classic', 'steady']) {
    const scopes = lb.marks.filter((m) => m.feel === feel && m.label === 'scope');
    const runs = scopes.map((m) => analyse(lb.frames, [], [], m));
    // Only rounds fired fully scoped (a round after an empty magazine's reload leaves from the hip).
    const jumps = runs.filter((r) => r.shot && r.shot.ads >= 0.99).map((r) => r.shot.jumpScreenPct);
    const fr = lb.frames.filter((f) => scopes.some((m) => inClip(m, f.wall)));
    const secs = scopes.reduce((t, m) => t + (m.to - m.from) / 1000, 0);
    res[feel] = {
      cycles: runs.length, fps: +(fr.length / secs).toFixed(1), zoom: runs[0]?.shot?.zoom, lensFovDeg: runs[0]?.shot?.lensFovDeg,
      jumpScreenPct: jumps, longestFrameMs: runs.filter((r) => r.shot).map((r) => r.shot.longestFrameMs), jumpMean: +(jumps.reduce((a, b) => a + b, 0) / Math.max(1, jumps.length)).toFixed(1),
      blinkFramesHalf: runs.reduce((t, r) => t + r.blinkFramesHalf, 0), blinkPeak: Math.max(...runs.map((r) => r.blinkPeak)),
    };
  }
  writeFileSync(join(out, 'measure-fps.json'), JSON.stringify(res, null, 2));
  writeFileSync(join(out, 'measure-fps-frames.json'), JSON.stringify({ marks: lb.marks, frames: lb.frames }));
  console.log(JSON.stringify(res, null, 2));
}

async function main() {
  const lb = await session('longbow', async (clip) => {
    await clip('scope', async ({ hold, waitShots, shotsNow }) => {
      await hold(0, 500);
      await hold(BUTTON.ADS, 900);
      const n = await shotsNow();
      await waitShots(n + 1, BUTTON.ADS | BUTTON.FIRE);
      await hold(BUTTON.ADS, 1300);
      await hold(0, 900);
    });
  });
  const kr = await session('kr7', async (clip) => {
    // A full magazine for each feel: 10 on the sights and 10 from the hip.
    await clip('reload', async ({ hold }) => {
      await hold(BUTTON.RELOAD, 120);
      await hold(0, 2700);
    });
    await clip('ads-burst', async ({ hold, waitShots, shotsNow }) => {
      await hold(0, 400);
      await hold(BUTTON.ADS, 600);
      const n = await shotsNow();
      await waitShots(n + 10, BUTTON.ADS | BUTTON.FIRE);
      await hold(BUTTON.ADS, 700);
      await hold(0, 600);
    });
    await clip('hip-burst', async ({ hold, waitShots, shotsNow }) => {
      await hold(0, 500);
      const n = await shotsNow();
      await waitShots(n + 10, BUTTON.FIRE);
      await hold(0, 900);
    });
  });
  const lines = [];
  const files = [];
  for (const [name, s] of [['longbow', lb], ['kr7', kr]]) {
    const luma = await lumas(s.shots);
    measure.sessions[name] = {};
    const labels = [...new Set(s.marks.map((m) => m.label))].filter((l) => l !== 'reload');
    for (const label of labels) {
      const [ma, mb] = s.marks.filter((m) => m.label === label);
      const a = analyse(s.frames, s.shots, luma, ma);
      const b = analyse(s.frames, s.shots, luma, mb);
      measure.sessions[name][label] = { classic: a, steady: b };
      const fa = encode(s.shots.filter((p) => inClip(ma, p.wall)), `${name}-${label}-A-classic`);
      const fb = encode(s.shots.filter((p) => inClip(mb, p.wall)), `${name}-${label}-B-steady`);
      files.push(fa, fb, ...sideBySide(fa, fb, `${name}-${label}-AB`, `${name === 'kr7' ? 'KR-7' : 'Longbow'} ${label}`, (ma.to - ma.from) / 1000));
      lines.push(`${name} ${label}: A ${JSON.stringify(a)}`);
      lines.push(`${name} ${label}: B ${JSON.stringify(b)}`);
    }
  }
  rmSync(join(out, '_frames'), { recursive: true, force: true });
  writeFileSync(join(out, 'measure.json'), JSON.stringify(measure, null, 2));
  writeFileSync(join(out, 'measure.txt'), `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
  console.log(files.join('\n'));
}

try {
  await (video ? main() : measureOnly());
} finally {
  await browser.close();
  await server.close();
  setTimeout(() => process.exit(0), 200);
}
