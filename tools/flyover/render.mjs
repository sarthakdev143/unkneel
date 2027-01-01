// Renders one seamless lap of a map's menu flight (the cinematic path, CONTRACT 7.6) as a video loop
// for the menu and lobby backgrounds (client/public/art/flyover/<map>.mp4).
//
//   npm run build   (or: npx vite build)
//   node tools/flyover/render.mjs <map> [options]
//
// Options:
//   --lap <s>        seconds the loop lasts (default: the path's own lap, at most 45 s: a calm drone pace)
//   --fps <n>        30
//   --start <phase>  where on the path the loop starts (0..1; default the map's entry in START)
//   --preroll <s>    3: the dissolve that closes the loop (see below)
//   --warm <s>       6: frames run before the first one kept (exposure, lights and fires settle)
//   --scale <n>      2: rendered at n x the output size and averaged down (anti-aliasing on top of SMAA)
//   --size <WxH>     1600x900: the output size
//   --blur <n>       3: sub-frames per frame, spread over --shutter (0.5) of the frame interval (motion blur)
//   --quality <q>    ultra
//   --pilot <phase>:<s>  render only that stretch (no dissolve) to judge pace and bitrate
//   --stills <n>     only a contact sheet of n views round the lap (choosing shots and the start)
//   --crf <n>        fixed CRF (default: the lowest that fits --max-mb)
//   --max-mb <n>     8 (MiB)
//   --url <origin>   a server already serving the build (default: the game server in this process
//                    on --port, 3151, serving --dist, default dist/)
//   --review <dir>   where the x3 review file goes
//   --publish        copy the loop to client/public/art/flyover/<map>.mp4
//   --slow <n>       software WebGL only (UNKNEEL_GL=swiftshader): scales the frame-spanning waits and
//                    frame-read timeouts; a GPU, and an explicit --slow, are unchanged. Software defaults to 3.
//
// Headless Chrome with the GPU (ANGLE on D3D11); on an HD 4000 a 45 s loop at the defaults takes
// about 40 minutes. The map's flight is its `b.cinematic` shots (shared/maps/<map>.js): fix a bad
// stretch there (camera only; the map hash covers solids and spawns), not here.
//
// Determinism. The page's own frame loop is parked (requestAnimationFrame is held) and every frame
// is stepped by hand: app.frame(now) at exactly 1/fps apart, the camera pinned to phase start + i / N
// of the lap (`game.flyover`, which also loops the camera's sway over the lap). Nothing depends on
// how fast the GPU or the headless clock is.
//
// The seam. The camera's pose is periodic over the lap, but the world's animation is not (water,
// plumes, wind, light flicker, fire particles, dust motes, eye adaptation: incommensurate
// frequencies and state). So the world is run continuously from before frame 0: the last
// `preroll` seconds before frame 0 are rendered too (B), and the lap's last `preroll` seconds (A)
// dissolve into them. A frame of A and its B have the very same camera, so only the animated parts
// cross-fade, and the frame after the last is frame 0 itself. The report gives the step at the
// seam against the steps between ordinary frames, and the raw difference of the undissolved frame
// N from frame 0 (what the dissolve hides).
import { bootToolServer } from '../lib/bootServer.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootPage } from '../lib/pageBoot.mjs';
import { flag } from '../lib/argv.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const argv = process.argv.slice(2);
const map = argv[0];
if (!map || map.startsWith('--')) {
  console.error('usage: node tools/flyover/render.mjs <map> [--lap 45] [--start 0] [--pilot 0.3:5] [--publish] ...');
  process.exit(2);
}
// Software WebGL (a GPU-less runner) spends seconds on a frame: the waits on the page and the
// frame reads scale there only; a GPU keeps these figures as written.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** A frame read back from software WebGL can take minutes; a GPU keeps 30 s, and a failure throws. */
const FRAME_MS = SOFTWARE ? 240000 * SLOW : 30000;

/** Where each map's loop starts: a strong establishing view (the video always fades in on frame 0). */
const START = { drydock: 0, sandhaven: 0, railyard: 0, testrange: 0, cordon: 0 };
// --size WxH: the output size (1600 x 900 by default; the maps brief's owner checkpoint is 1280 x 720).
const [W, H] = String(flag(argv, 'size', '1600x900')).split('x').map(Number);
const fps = Number(flag(argv, 'fps', 30));
const scale = Number(flag(argv, 'scale', 2));
const quality = flag(argv, 'quality', 'ultra');
const prerollS = Number(flag(argv, 'preroll', 3));
const warmS = Number(flag(argv, 'warm', 6));
const maxBytes = Number(flag(argv, 'max-mb', 8)) * 1024 * 1024;
const out = path.join(here, 'out', map);
const review = flag(argv, 'review', null);
fs.mkdirSync(out, { recursive: true });

// ------------------------------------------------------------- server ---
let server = null;
let origin = flag(argv, 'url', null);
async function up(url) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no server at ${url}`);
}
if (!origin) {
  // The game server, in this process, on a port of its own and without accounts (no data/ folder).
  const port = Number(flag(argv, 'port', 3151));
  if (port === 3000) throw new Error('never port 3000');
  const distDir = path.resolve(flag(argv, 'dist', path.join(root, 'dist')));
  if (!fs.existsSync(path.join(distDir, 'index.html'))) throw new Error(`no build in ${distDir}: run npx vite build first`);
  const { startServer } = await import('../../server/index.js');
  server = await bootToolServer({ port, distDir: distDir });
  origin = `http://localhost:${server.port}`;
  await up(origin);
}
const stopServer = () => {
  const s = server;
  server = null;
  s?.close().catch(() => {});
};

// ------------------------------------------------------------ browser ---
// The system Chrome on the GPU (Windows), or what tools/lib/chrome.mjs says (CHROME, UNKNEEL_GL=swiftshader
// on a GitHub runner: slower per frame, but frames are stepped by hand, so the loop is the same).
const { chromePath, glChosen } = await import('../lib/chrome.mjs');
// launchOnly: bootPage emits --headless=new and glArgs() itself; the literal second --ignore-gpu-blocklist,
// mute and the three backgrounding flags ride extraArgs verbatim, in the original order (the mute and
// backgrounding options would reorder them), so the args array is the original's byte for byte.
const { browser } = await bootPage({
  executablePath: chromePath(),
  headless: true,
  launchOnly: true,
  extraArgs: [
    '--ignore-gpu-blocklist',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});
// Reduced motion: the (hidden) menu then never decodes a flyover of its own while the world renders.
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
// The app's frame loop runs until the world is up; then it is parked and frames are stepped by hand.
await context.addInitScript(() => {
  window.__flyHold = false;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((t) => (window.__flyHold ? window.requestAnimationFrame(fn) : fn(t)));
});
const page = await context.newPage();
page.setDefaultTimeout(FRAME_MS);
page.on('pageerror', (e) => console.error('[page]', e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.error(`[console.${m.type()}]`, m.text());
});
await page.goto(`${origin}/?map=${encodeURIComponent(map)}&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
await page.waitForFunction((id) => window.__unkneel?.app?.getLoadedMapId?.() === id, map, { timeout: waitMs(180_000), polling: 250 });
// Let the shell settle and the world's last uploads land (a drawn state, so it scales).
await page.waitForTimeout(waitMs(1500));

const setup = await page.evaluate(
  ([w, h, s]) => {
    window.__flyHold = true;
    const style = document.createElement('style');
    style.textContent = '#layer-shell,#layer-hud,#layer-overlay,#layer-dev,#boot-splash{display:none!important}';
    document.head.append(style);
    const bl = window.__unkneel;
    const engine = bl.ctx.engine;
    engine.setWorldVisible(true);
    bl.exec('engine.tune', 'grainAmount', '0');
    bl.exec('engine.scale', s);
    const lap = bl.exec('game.flyover');
    const gl = document.getElementById('gl');
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const fly = {
      base: performance.now() + 1000,
      gl,
      ctxGl: engine.renderer?.getContext?.() || gl.getContext('webgl2') || gl.getContext('webgl'),
      c,
      g,
      /** Steps the app one frame: world time i / fps, the camera at `phase` of a `lapS` lap. */
      step(i, phase, lapS, fpsN) {
        bl.exec('game.flyover', phase, lapS);
        bl.app.frame(this.base + (i * 1000) / fpsN);
        // The engine skips a lost context silently: a long run would fill with stale frames.
        if (this.ctxGl.isContextLost()) throw new Error('the WebGL context was lost');
      },
      /** The canvas as rendered, averaged down to the output size; sub-frame j of a frame is averaged into the j before it. */
      grab(j = 0) {
        this.g.globalAlpha = 1 / (j + 1);
        this.g.drawImage(this.gl, 0, 0, this.c.width, this.c.height);
        this.g.globalAlpha = 1;
      },
      /** One output frame: `subs` = [[i, phase], ...] rendered and averaged (motion blur when there are several). */
      shoot(subs, lapS, fpsN) {
        subs.forEach(([k, p], j) => {
          this.step(k, p, lapS, fpsN);
          this.grab(j);
        });
      },
      png() {
        return this.c.toDataURL('image/png');
      },
      async image(dataUrl) {
        return createImageBitmap(await (await fetch(dataUrl)).blob());
      },
      /** Mean absolute difference (0..255) of two PNGs, over every channel. */
      async diff(a, b) {
        const [ia, ib] = await Promise.all([this.image(a), this.image(b)]);
        const k = document.createElement('canvas');
        k.width = ia.width;
        k.height = ia.height;
        const x = k.getContext('2d', { willReadFrequently: true });
        x.drawImage(ia, 0, 0);
        const da = x.getImageData(0, 0, k.width, k.height).data;
        x.drawImage(ib, 0, 0);
        const db = x.getImageData(0, 0, k.width, k.height).data;
        let sum = 0;
        let n = 0;
        for (let p = 0; p < da.length; p += 4) {
          sum += Math.abs(da[p] - db[p]) + Math.abs(da[p + 1] - db[p + 1]) + Math.abs(da[p + 2] - db[p + 2]);
          n += 3;
        }
        return sum / n;
      },
    };
    window.__fly = fly;
    return { lap, info: bl.exec('engine.info'), canvas: [gl.width, gl.height] };
  },
  [W, H, scale],
);
const { lap: pathLap, info, canvas } = setup;
console.log(`${map}: gpu ${info.gpu}`);
console.log(`  preset ${info.preset} (auto ${info.auto}), pixel ratio ${info.pixelRatio}, canvas ${canvas.join('x')}, post ${info.post?.passes?.join(' | ')} grain ${info.post?.grain}`);
// Software rendering by accident is refused; asked for (UNKNEEL_GL=swiftshader on a runner) it only takes longer.
if (!glChosen() && /swiftshader|llvmpipe|software/i.test(info.gpu || '')) throw new Error('software rendering: no GPU');
if (info.preset !== quality || info.auto) throw new Error(`preset is ${info.preset} (auto ${info.auto}), wanted ${quality}`);
if (!pathLap || pathLap.cuts !== 0) console.warn('  the path has cuts:', pathLap);
const lapS = Number(flag(argv, 'lap', Math.min(45, pathLap.duration)));
const N = Math.round(lapS * fps);
const start = Number(flag(argv, 'start', START[map] ?? 0));
console.log(`  path lap ${pathLap.duration.toFixed(1)} s (${pathLap.length.toFixed(0)} m of path), loop ${lapS} s = ${N} frames, x${(pathLap.duration / lapS).toFixed(2)} the menu's pace, start ${start}`);

const phaseOf = (i) => start + i / N;
// Motion blur: `blur` sub-frames spread evenly over `shutter` of the frame interval, centred on the
// frame (camera and world both stepped to each), averaged. Without it a 30 fps pan judders.
const blur = Math.max(1, Math.round(Number(flag(argv, 'blur', 3))));
const shutter = Number(flag(argv, 'shutter', 0.5));
const subsOf = (i) => Array.from({ length: blur }, (_, j) => {
  const k = blur === 1 ? i : i + shutter * ((j + 0.5) / blur - 0.5);
  return [k, phaseOf(k)];
});
const step = (i) => page.evaluate(([subs, l, f]) => subs.forEach(([k, p]) => window.__fly.step(k, p, l, f)), [subsOf(i), lapS, fps]);
const shoot = async (i) => {
  const url = await page.evaluate(([subs, l, f]) => {
    window.__fly.shoot(subs, l, f);
    return window.__fly.png();
  }, [subsOf(i), lapS, fps]);
  return url;
};
console.log(`  motion blur: ${blur} sub-frame${blur > 1 ? 's' : ''} over ${shutter} of a frame`);
let lastSaved = '';
const save = (file, dataUrl) => {
  // The world moves every frame: a frame byte-identical to the one before means the engine stopped drawing.
  if (dataUrl === lastSaved) throw new Error(`${path.basename(file)} is identical to the frame before it: the engine is not drawing`);
  lastSaved = dataUrl;
  fs.writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
};
const name = (i) => String(i).padStart(4, '0');
const t0 = Date.now();
const eta = (done, total) => {
  const s = (Date.now() - t0) / 1000;
  return `${s.toFixed(0)} s, ~${((s / Math.max(1, done)) * (total - done)).toFixed(0)} s left`;
};

// ------------------------------------------------------------- frames ---
const frames = path.join(out, 'frames');
fs.rmSync(frames, { recursive: true, force: true });
fs.mkdirSync(frames, { recursive: true });
let kept = 0;
let seam = null;
const pilot = flag(argv, 'pilot', null);
const stills = Number(flag(argv, 'stills', 0));
if (stills) {
  // A contact sheet of the lap (to choose where the loop starts): `stills` views, evenly spaced.
  const dir = path.join(out, 'stills');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (let i = -30; i < 0; i++) await step(i);
  for (let s = 0; s < stills; s++) {
    const i = Math.round((s * N) / stills);
    save(path.join(dir, `${name(s)}.png`), await shoot(i));
  }
  await browser.close();
  stopServer();
  const sheet = path.join(out, `${map}-stills.jpg`);
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', path.join(dir, '%04d.png'),
    '-vf', `scale=400:-1,tile=6x${Math.ceil(stills / 6)}:padding=4`, '-frames:v', '1', '-q:v', '3', sheet], { stdio: 'inherit' });
  console.log(`  ${stills} stills, row by row (phase = start + n / ${stills}): ${sheet}`);
  process.exit(0);
}
if (pilot) {
  // A stretch of the lap, rendered straight: pace and bitrate.
  const [from, secs] = pilot.split(':').map(Number);
  const first = Math.round((from - start) * N);
  const count = Math.round(secs * fps);
  const warm = Math.round(warmS * fps);
  let t = Date.now();
  for (let i = first - warm; i < first; i++) await step(i);
  const stepMs = (Date.now() - t) / Math.max(1, warm);
  t = Date.now();
  for (let k = 0; k < count; k++) {
    save(path.join(frames, `${name(k)}.png`), await shoot(first + k));
    kept++;
  }
  const shootMs = (Date.now() - t) / count;
  console.log(`  pilot: ${count} frames from phase ${from}; ${stepMs.toFixed(0)} ms a frame stepped, ${shootMs.toFixed(0)} ms a frame kept`);
} else {
  const X = Math.round(prerollS * fps);
  const warm = Math.round(warmS * fps);
  for (let i = -X - warm; i < -X; i++) await step(i);
  // B: the seconds before frame 0, kept for the dissolve.
  const pre = [];
  for (let k = 0; k < X; k++) {
    const url = await shoot(k - X);
    pre.push(url);
  }
  console.log(`  warm-up and ${X} pre-roll frames (${eta(0, N)})`);
  // A: the lap. Its last X frames dissolve into B, frame for frame (same camera, earlier world).
  let first = null;
  for (let i = 0; i < N; i++) {
    const k = i - (N - X);
    let url;
    if (k < 0) {
      url = await shoot(i);
    } else {
      // Weight of B: eases from 0 at N - X to 1 at N (which would be B at time 0: frame 0 itself).
      const u = (k + 1) / (X + 1);
      const w = u * u * (3 - 2 * u);
      url = await page.evaluate(
        async ([subs, l, f, b, a]) => {
          const fly = window.__fly;
          const img = await fly.image(b);
          fly.shoot(subs, l, f);
          fly.g.globalAlpha = a;
          fly.g.drawImage(img, 0, 0);
          fly.g.globalAlpha = 1;
          img.close();
          return fly.png();
        },
        [subsOf(i), lapS, fps, pre[k], w],
      );
    }
    if (i === 0) first = url;
    save(path.join(frames, `${name(i)}.png`), url);
    kept++;
    if (i % 150 === 0) console.log(`  frame ${i}/${N} (${eta(i + 1, N)})`);
  }
  // The raw seam: frame N straight from the engine (no dissolve) against frame 0.
  const rawN = await shoot(N);
  save(path.join(out, 'raw-N.png'), rawN);
  const read = (i) => 'data:image/png;base64,' + fs.readFileSync(path.join(frames, `${name(i)}.png`)).toString('base64');
  const d = (a, b) => page.evaluate(([x, y]) => window.__fly.diff(x, y), [a, b]);
  const steps = [];
  for (const i of [1, Math.round(N / 4), Math.round(N / 2), Math.round((3 * N) / 4), N - X - 2, N - 3]) steps.push(await d(read(i), read(i + 1)));
  seam = {
    raw: await d(rawN, first),
    joint: await d(read(N - 1), first),
    before: await d(read(N - 2), read(N - 1)),
    after: await d(first, read(1)),
    typical: steps.reduce((s, v) => s + v, 0) / steps.length,
    pre: X,
  };
  console.log(
    `  seam: last -> first ${seam.joint.toFixed(2)} (frames around it ${seam.before.toFixed(2)} and ${seam.after.toFixed(2)}, typical step ${seam.typical.toFixed(2)}); ` +
      `undissolved frame N vs frame 0 ${seam.raw.toFixed(2)} (mean abs, 0..255)`,
  );
}
await browser.close();
stopServer();
console.log(`  ${kept} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// ------------------------------------------------------------- encode ---
const mp4 = path.join(out, `${map}.mp4`);
const seconds = kept / fps;
function encode(crf) {
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-framerate', String(fps), '-i', path.join(frames, '%04d.png'),
    // sRGB frames to BT.709 limited-range YUV, tagged as such (browsers then decode the colours back exactly).
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    '-c:v', 'libx264', '-preset', 'slower', '-crf', String(crf), '-profile:v', 'high', '-tune', 'film',
    '-g', String(fps * 5), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-an', mp4,
  ], { stdio: 'inherit' });
  return fs.statSync(mp4).size;
}
let crf = Number(flag(argv, 'crf', 0));
let size;
if (crf) {
  size = encode(crf);
} else {
  // Aim for the budget (scaled to a pilot's length): about 6 CRF steps per halving of the size.
  const target = pilot ? (maxBytes * seconds) / lapS : maxBytes;
  crf = 22;
  size = encode(crf);
  for (let tries = 0; size > target && tries < 6; tries++) {
    crf += Math.max(1, Math.ceil(6 * Math.log2(size / target)));
    size = encode(crf);
  }
  // One step back down if that still fits (the estimate overshoots).
  while (crf > 18) {
    const s = encode(crf - 1);
    if (s > target) {
      size = encode(crf);
      break;
    }
    crf -= 1;
    size = s;
  }
}
console.log(`  ${mp4}: ${(size / 1024 / 1024).toFixed(2)} MiB at CRF ${crf} (${((size * 8) / seconds / 1e6).toFixed(2)} Mbit/s)`);
const x3 = path.join(out, `${map}-x3.mp4`);
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-stream_loop', '2', '-i', mp4, '-c', 'copy', '-movflags', '+faststart', x3], { stdio: 'inherit' });
const summary = { map, lapS, frames: kept, fps, start, pathLap, crf, bytes: size, seam, pilot: pilot || null, quality, scale };
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
if (review) {
  fs.mkdirSync(review, { recursive: true });
  fs.copyFileSync(x3, path.join(review, `${map}${pilot ? '-pilot' : ''}-x3.mp4`));
}
if (argv.includes('--publish') && !pilot) {
  const dest = path.join(root, 'client', 'public', 'art', 'flyover');
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(mp4, path.join(dest, `${map}.mp4`));
  console.log(`  published to ${path.join(dest, `${map}.mp4`)}`);
}
process.exit(0);
