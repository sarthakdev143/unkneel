// The P9 and Judge .44 reloads, recorded (CONTRACT 9.8). Three runs, each on its own in-process
// server (never port 3000, the live game, nor 3100, the owner's preview):
//
//   first person (default): an offline practice match in headless Chrome whose own loop is stopped;
//     frames are stepped at exactly 1/60 s, so every clip plays at real speed however long a
//     screenshot takes. For each gun a tactical reload (three shots, then R) and an empty one (the
//     magazine or cylinder fired dry: the sim reloads by itself) are recorded from a little before
//     to a little after, at 30 fps, with every frame's reload clock, ammo and camera nudge in log.json.
//   --third: an online match in a visible Chrome. A bot, held still through the server's own
//     objects (as tools/knife-check.mjs does), holds each gun 2.4 m from the camera and reloads it
//     tactical then empty, three-quarters on and side on; a DevTools screencast keeps the pictures.
//   --measure: the same online match; the local player reloads each gun tactical and empty
//     `--rounds` times while every frame's length (rAF) and every shader program linked is logged.
//
//   node tools/reload-check.mjs --port=3171 [--dist=dist] [--out=<dir>] [--quality=medium] [--only=p9,judge]
//   node tools/reload-check.mjs --third --port=3171 [--dist=dist] [--out=<dir>]
//   node tools/reload-check.mjs --measure --port=3171 --quality=low [--rounds=3] [--dist=dist] [--out=<dir>]
//   node tools/reload-check.mjs --sbs <before dir> <after dir> --out=<dir>    (side-by-side MP4s only)
//
// UNKNEEL_GL=swiftshader (software WebGL, GPU-less runner): waits on the page scale ×3 and the shot
// timeout is 240 s; a GPU keeps these figures.
import { flagEq } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', join(root, 'reload-check')));
mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// Software WebGL on a CI runner spends seconds on a frame; a GPU keeps these figures. The tool is
// owner-run and parses no --slow, so scaling keys on UNKNEEL_GL directly (a GPU is unchanged), as
// knife-check does.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const waitMs = (ms) => (SOFTWARE ? ms * 3 : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;
const GUNS = arg('only', 'p9,judge').split(',');
const CLIPS = GUNS.flatMap((g) => [`${g}-tactical`, `${g}-empty`]);

// ------------------------------------------------------------- side by side --
const font = 'C\\:/Windows/Fonts/arial.ttf';
const tag = (t) => `drawtext=fontfile='${font}':text='${t}':x=20:y=16:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8`;
function sideBySide(a, b, file, title, slow = 1) {
  const pts = slow !== 1 ? `,setpts=${slow}*PTS` : '';
  const filter = `[0:v]${tag(`BEFORE (main) - ${title}`)}${pts}[a];[1:v]${tag(`AFTER (reload-feel) - ${title}`)}${pts}[b];[a][b]hstack=inputs=2,scale=1920:-2,format=yuv420p[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', a, '-i', b, '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-crf', '21', file]);
}
if (args.includes('--sbs')) {
  const i = args.indexOf('--sbs');
  const [bRaw, aRaw] = [args[i + 1], args[i + 2]];
  if (!bRaw || !aRaw || bRaw.startsWith('--') || aRaw.startsWith('--')) {
    console.error('usage: node tools/reload-check.mjs --sbs <before dir> <after dir> [--out=<dir>]');
    process.exit(2);
  }
  const [bdir, adir] = [resolve(bRaw), resolve(aRaw)];
  const made = [];
  const parts = [];
  for (const p of [...CLIPS, 'third']) {
    const a = join(bdir, `${p}.mp4`);
    const b = join(adir, `${p}.mp4`);
    if (!existsSync(a) || !existsSync(b)) continue;
    const file = join(out, `sbs-${p}.mp4`);
    sideBySide(a, b, file, p);
    made.push(file);
    if (p !== 'third') {
      // and at half speed, where the beats can be told apart
      const slow = join(out, `sbs-${p}-half.mp4`);
      sideBySide(a, b, slow, `${p} (half speed)`, 2);
      made.push(slow);
      parts.push(file);
    }
  }
  if (parts.length) {
    // every first-person clip in one file
    const list = join(out, '_sbs-list.txt');
    writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
    const all = join(out, 'sbs-all.mp4');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', all]);
    rmSync(list);
    made.push(all);
  }
  if (!made.length) {
    console.error(`no matching MP4 pairs in ${bdir} / ${adir}`);
    process.exit(1);
  }
  console.log(made.join('\n'));
  process.exit(0);
}

// ------------------------------------------------------------------- run ----
const port = Number(arg('port', 3171));
if (port === 3000 || port === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'medium');
// Pacing dwells: wall-clock, unscaled; the waits on the page's state/timeouts scale via waitMs.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { startServer } = await import('../server/index.js');
const { BUTTON, RELOAD } = await import('../shared/constants.js');
const { WEAPONS } = await import('../shared/weapons.js');
const { chromium } = require('playwright-core');
const server = await bootToolServer({ port, distDir: distDir });
const VIEW = { width: 1280, height: 720 };

function encodeList(frames, dir, mp4) {
  // frames: [{file, dur}] -> an MP4 at 30 fps of real time
  let list = '';
  for (const f of frames) list += `file '${f.file.replace(/\\/g, '/')}'\nduration ${f.dur.toFixed(4)}\n`;
  list += `file '${frames[frames.length - 1].file.replace(/\\/g, '/')}'\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', mp4]);
}

async function firstPerson() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const summary = { dist: distDir, quality, clips: {} };
  try {
    for (const gun of GUNS) {
      const page = await browser.newPage({ viewport: VIEW });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((g) => {
        try {
          localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: g, tactical: 'flash' }, fov: 103, _v: 4 }));
          localStorage.setItem('unkneel.tips', 'skip');
        } catch {}
      }, gun);
      await page.goto(`http://127.0.0.1:${port}/?offline=1&map=testrange&dummies=0&mute=1&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
      await page.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx.game.getLocalState?.()?.alive, null, { timeout: waitMs(240000), polling: 250 });
      await page.evaluate(() => {
        window.__fp = { buttons: 0, slot: 1 };
        const o = { buttons: 0, dx: 0, dy: 0, slot: 1 };
        window.__unkneel.ctx.input.setOverride(() => {
          o.buttons = window.__fp.buttons;
          o.slot = window.__fp.slot;
          return o;
        });
      });
      await page.evaluate((g) => window.__unkneel.ctx.events.emit('ui:setloadout', { loadout: { primary: 'kr7', secondary: g, tactical: 'flash' } }), gun);
      const until = Date.now() + waitMs(60000);
      while (Date.now() < until) {
        const ok = await page.evaluate((g) => {
          const s = window.__unkneel.ctx.game.getLocalState();
          return s && s.weapons[1] === g && s.slot === 1 && s.switchTimer <= 0 && s.equipPhase === 0;
        }, gun);
        if (ok) break;
        await sleep(200);
      }
      // A plain, lit background: the range's open side, the view a touch down.
      await page.evaluate(() => {
        const s = window.__unkneel.ctx.game.getLocalState();
        window.__unkneel.teleport(s.x, s.y, s.z, (s.yaw * 180) / Math.PI, -4);
      });
      await sleep(1200);
      await page.evaluate(() => {
        window.__queued = [];
        window.requestAnimationFrame = (fn) => {
          window.__queued.push(fn);
          return 1;
        };
        window.__vt = performance.now() + 50;
      });
      await sleep(200);
      const step = (n) =>
        page.evaluate(
          ([n, dt]) => {
            for (let i = 0; i < n; i++) {
              window.__vt += dt;
              window.__unkneel.app.frame(window.__vt);
            }
            const s = window.__unkneel.ctx.game.getLocalState();
            const v = window.__unkneel.ctx.game.getLocalView();
            const c = window.__unkneel.ctx.engine.camera;
            return {
              phase: s.reloadPhase,
              rt: +s.reloadTimer.toFixed(4),
              empty: s.reloadEmpty,
              ammo: s.ammo[1],
              reserve: s.reserve[1],
              // the drawn camera against the view the cmds carry (degrees): what the reload's nudge adds
              dPitch: +(((c.rotation.x - v.pitch) * 180) / Math.PI).toFixed(4),
              roll: +((c.rotation.z * 180) / Math.PI).toFixed(4),
            };
          },
          [n, 1000 / 60],
        );
      const press = (b) => page.evaluate((x) => (window.__fp.buttons = x), b);
      await step(30);
      const def = WEAPONS[gun];
      const shotGap = Math.ceil(def.fireInterval * 60) + 3;
      for (const variant of ['tactical', 'empty']) {
        const name = `${gun}-${variant}`;
        const dir = join(out, '_frames', name);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        const frames = [];
        const log = [];
        let shot = 0;
        const snap = async (s) => {
          const file = join(dir, `${String(shot).padStart(4, '0')}.png`);
          await page.screenshot({ path: file, timeout: SHOT_TIMEOUT });
          frames.push({ file, dur: 2 / 60 });
          log.push({ frame: shot, ...s });
          shot++;
        };
        /** `n` frames with `buttons` held, a picture every second frame when recording. */
        const run = async (n, buttons, rec) => {
          await press(buttons);
          let last = null;
          for (let i = 0; i < n; i += 2) {
            last = await step(2);
            if (rec) await snap(last);
          }
          return last;
        };
        if (variant === 'tactical') {
          for (let i = 0; i < 3; i++) {
            await run(4, BUTTON.FIRE, false);
            await run(shotGap, 0, false);
          }
          await run(40, 0, false);
          await run(16, 0, true);
          await run(4, BUTTON.RELOAD, true);
        } else {
          // Fire until one round is left, then record the last shot: the slide locks back on it.
          for (let k = 0; k < 40; k++) {
            const s = await step(1);
            if (s.ammo <= 1) break;
            await run(4, BUTTON.FIRE, false);
            await run(shotGap, 0, false);
          }
          await run(24, 0, false);
          await run(12, 0, true);
          await run(4, BUTTON.FIRE, true);
        }
        // Through the reload and a little after.
        let s = await run(2, 0, true);
        let guard = 0;
        while (s.phase !== RELOAD.NONE && guard++ < 400) s = await run(2, 0, true);
        await run(24, 0, true);
        encodeList(frames, dir, join(out, `${name}.mp4`));
        writeFileSync(join(out, `${name}.json`), JSON.stringify(log));
        const during = log.filter((r) => r.phase !== RELOAD.NONE);
        summary.clips[name] = {
          frames: frames.length,
          reloadFrames: during.length,
          empty: during.length ? during[0].empty : null,
          ammoBefore: log[0]?.ammo,
          ammoAfter: log[log.length - 1]?.ammo,
          // The camera through the reload, once the last shot's punch has settled (0.3 s in): the reload's own nudge.
          maxPitchDeg: Math.max(0, ...during.filter((r) => r.rt >= 0.3).map((r) => Math.abs(r.dPitch))),
          maxRollDeg: Math.max(0, ...during.filter((r) => r.rt >= 0.3).map((r) => Math.abs(r.roll))),
        };
        // the next variant starts from a full magazine
        await run(30, 0, false);
      }
      summary.clips[`${gun}-errors`] = errors;
      await page.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }
  rmSync(join(out, '_frames'), { recursive: true, force: true });
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

/**
 * An online match in a visible Chrome with `gun` as the local player's sidearm (so its spawn builds
 * and compiles what that gun's reload needs, as a player's would), its bots puppets: shared by
 * --third and --measure. One page per gun.
 */
async function online(gun, fn) {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: false,
    args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  try {
    await page.addInitScript((g) => {
      try {
        localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: g, tactical: 'flash' }, fov: 103, _v: 4 }));
        localStorage.setItem('unkneel.tips', 'skip');
      } catch {}
    }, gun);
    await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=ffa&bots=2&mute=1&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000), polling: 250 });
    await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
    await sleep(2000);
    await page.evaluate(() => {
      const L = (window.__rc = { frames: [], buttons: 0, slot: 0, phase: 'setup', programs: {} });
      const R = window.__unkneel.ctx.engine.renderer;
      let known = new Set(R.info.programs || []);
      L.programsFor = (phase) => {
        const now = R.info.programs || [];
        const made = now.filter((x) => !known.has(x)).map((x) => `${x.name || '?'}:${String(x.cacheKey || '').split(',').slice(0, 2).join('/')}`);
        if (made.length) (L.programs[phase] ||= []).push(...made);
        known = new Set(now);
      };
      const vm = window.__unkneel.ctx.viewmodel;
      const update = vm.update;
      L.vm = [];
      vm.update = (dt, fr) => {
        const t0 = performance.now();
        update(dt, fr);
        L.vm.push([performance.now() - t0, L.phase]);
      };
      L.memory = () => ({ programs: (R.info.programs || []).length, geometries: R.info.memory.geometries, textures: R.info.memory.textures });
      let last = 0;
      const tick = (t) => {
        if (last) L.frames.push([t, t - last, L.phase]);
        last = t;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.__unkneel.ctx.input.setOverride(() => ({ buttons: L.buttons, dx: 0, dy: 0, slot: L.slot }));
    });
    await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
    const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
    const match = server.rooms.get(code)?.match;
    if (!match) throw new Error('no match on the server');
    const all = () => [...match.players.values()];
    const human = all().find((p) => !p.brain);
    const bots = all().filter((p) => p.brain);
    if (!human || bots.length < 2) throw new Error(`want a human and two bots, have ${all().length} players`);
    const puppets = bots.map((b) => {
      const want = { yaw: 0, pitch: 0, slot: 0, buttons: 0 };
      b.brain = { think: () => ({ buttons: want.buttons, yaw: want.yaw, pitch: want.pitch, slot: want.slot }), onEvent() {}, dispose() {} };
      return { want, player: b };
    });
    const here = () => {
      const s = human.state;
      return { x: s.x, y: s.y, z: s.z, fx: -Math.sin(s.yaw), fz: -Math.cos(s.yaw), yaw: s.yaw };
    };
    const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
    function place(b, ahead, side, turn = 0) {
      const h = here();
      const s = b.player.state;
      if (!s.alive) return false;
      s.x = h.x + h.fx * ahead - h.fz * side;
      s.z = h.z + h.fz * ahead + h.fx * side;
      s.y = h.y;
      s.vx = s.vy = s.vz = 0;
      s.spawnProt = 0;
      b.want.yaw = yawTo(h.x - s.x, h.z - s.z) + turn;
      s.yaw = b.want.yaw;
      return true;
    }
    const park = (b) => place(b, -14, 9);
    human.state.pitch = 0;
    for (const p of puppets) park(p);
    await sleep(600);
    const marks = [];
    const phase = async (name, body) => {
      await page.evaluate(() => window.__rc.programsFor('setup'));
      await page.evaluate((n) => (window.__rc.phase = n), name);
      const from = Date.now();
      await body();
      marks.push({ name, from, to: Date.now() });
      await page.evaluate((n) => window.__rc.programsFor(n), name);
    };
    const ctl = { page, human, puppets, place, park, phase, marks, match };
    return await fn(ctl, context);
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

const stats = (ds) => {
  if (!ds.length) return null;
  const s = [...ds].sort((a, b) => a - b);
  const at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { frames: s.length, meanMs: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), p50Ms: +at(0.5).toFixed(1), p95Ms: +at(0.95).toFixed(1), p99Ms: +at(0.99).toFixed(1), worstMs: +s[s.length - 1].toFixed(1), over34: s.filter((d) => d > 34).length };
};

/** Third person: a puppet bot holding `gun` reloads it, three-quarters on and side on; the local player has its knife out (nothing of its own in the way). */
async function third() {
  const summary = { dist: distDir, quality, guns: {} };
  for (const gun of GUNS) {
    await online(gun, async ({ page, puppets, place, park, phase, marks }, context) => {
      const [actor] = puppets;
      const def = WEAPONS[gun];
      const cdp = await context.newCDPSession(page);
      const pics = [];
      cdp.on('Page.screencastFrame', (f) => {
        pics.push({ wall: f.metadata.timestamp * 1000, data: f.data });
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      });
      await page.evaluate(() => (window.__rc.slot = 2));
      if (!actor.player.state.alive) await sleep(4000);
      const s = actor.player.state;
      s.weapons[1] = gun;
      actor.want.slot = 1;
      place(actor, 2.6, -0.15, -0.75);
      await sleep(1500);
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
      for (const [label, turn] of [['quarter', -0.75], ['side', -Math.PI / 2]]) {
        for (const empty of [false, true]) {
          await phase(`${gun}-${label}-${empty ? 'empty' : 'tactical'}`, async () => {
            place(actor, 2.6, -0.15, turn);
            s.ammo[1] = empty ? 0 : Math.max(1, def.magSize - 3);
            s.reserve[1] = def.reserve;
            await sleep(500);
            if (!empty) {
              actor.want.buttons = BUTTON.RELOAD;
              await sleep(120);
              actor.want.buttons = 0;
            }
            await sleep((empty ? def.reloadEmptyTime : def.reloadTime) * 1000 + 700);
          });
        }
      }
      await cdp.send('Page.stopScreencast').catch(() => {});
      park(actor);
      const dir = join(out, '_frames', `third-${gun}`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const keep = pics.filter((p) => p.wall >= marks[0].from - 200);
      const frames = keep.map((p, i) => {
        const file = join(dir, `${String(i).padStart(4, '0')}.jpg`);
        writeFileSync(file, Buffer.from(p.data, 'base64'));
        const next = keep[i + 1];
        return { file, dur: next ? Math.max(0.001, (next.wall - p.wall) / 1000) : 0.033 };
      });
      if (frames.length) encodeList(frames, dir, join(out, `third-${gun}.mp4`));
      const log = await page.evaluate(() => ({ frames: window.__rc.frames, programs: window.__rc.programs }));
      summary.guns[gun] = { pictures: pics.length, phases: {}, programs: log.programs };
      for (const m of marks) summary.guns[gun].phases[m.name] = stats(log.frames.filter((f) => f[2] === m.name).map((f) => f[1]));
    });
  }
  // Both guns in one clip.
  const parts = GUNS.map((g) => join(out, `third-${g}.mp4`)).filter((p) => existsSync(p));
  if (parts.length) {
    const list = join(out, '_third-list.txt');
    writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', join(out, 'third.mp4')]);
    rmSync(list);
  }
  rmSync(join(out, '_frames'), { recursive: true, force: true });
  writeFileSync(join(out, 'third-summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

/**
 * Frame times while the local player reloads `gun` (its sidearm) `rounds` times each way: tactical
 * (three shots, then R) and empty (fired dry: the sim reloads by itself), through its own input,
 * so the prediction, the view and the sounds run as in a match. Also the shader programs linked
 * in each phase and the renderer's geometry and texture counts before and after.
 */
async function measure() {
  const rounds = Math.max(1, Number(arg('rounds', 3)) || 1);
  const summary = { dist: distDir, quality, rounds, guns: {} };
  for (const gun of GUNS) {
    await online(gun, async ({ page, puppets, park, phase }) => {
      for (const p of puppets) park(p);
      const def = WEAPONS[gun];
      const gap = Math.ceil(def.fireInterval * 1000) + 60;
      const hold = async (b, ms) => {
        await page.evaluate((x) => (window.__rc.buttons = x), b);
        await sleep(ms);
      };
      const st = () => page.evaluate(() => {
        const s = window.__unkneel.ctx.game.getLocalState();
        return { ammo: s.ammo[1], phase: s.reloadPhase, slot: s.slot };
      });
      await page.evaluate(() => (window.__rc.slot = 1));
      await sleep(1500);
      // Look at the floor ahead, out of everyone's way.
      await page.evaluate(() => {
        const s = window.__unkneel.ctx.game.getLocalState();
        window.__unkneel.teleport(s.x, s.y, s.z, (s.yaw * 180) / Math.PI, -30);
      });
      await sleep(500);
      const before = await page.evaluate(() => window.__rc.memory());
      for (let r = 0; r < rounds; r++) {
        for (let k = 0; k < 3; k++) await hold(BUTTON.FIRE, 60).then(() => hold(0, gap));
        await phase(`${gun}-tactical`, async () => {
          await hold(BUTTON.RELOAD, 120);
          await hold(0, def.reloadTime * 1000 + 500);
        });
        let left = (await st()).ammo;
        while (left > 1) {
          await hold(BUTTON.FIRE, 60);
          await hold(0, gap);
          left = (await st()).ammo;
        }
        await phase(`${gun}-empty`, async () => {
          await hold(BUTTON.FIRE, 60);
          await hold(0, def.reloadEmptyTime * 1000 + 700);
        });
      }
      const after = await page.evaluate(() => window.__rc.memory());
      const log = await page.evaluate(() => ({ frames: window.__rc.frames, programs: window.__rc.programs, vm: window.__rc.vm }));
      const g = (summary.guns[gun] = { memory: { before, after }, phases: {}, programs: log.programs });
      for (const n of [`${gun}-tactical`, `${gun}-empty`]) g.phases[n] = stats(log.frames.filter((f) => f[2] === n).map((f) => f[1]));
      g.phases.reloads = stats(log.frames.filter((f) => /-(tactical|empty)$/.test(f[2])).map((f) => f[1]));
      // The rig's own CPU time per frame through the reloads (ms).
      g.viewmodelMs = stats(log.vm.filter((v) => /-(tactical|empty)$/.test(v[1])).map((v) => v[0]));
      // Every frame (its time, length and phase) and the rig's own time, so a spike can be placed.
      writeFileSync(join(out, `frames-${gun}.json`), JSON.stringify({ frames: log.frames, vm: log.vm }));
    });
  }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

try {
  if (args.includes('--third')) await third();
  else if (args.includes('--measure')) await measure();
  else await firstPerson();
} finally {
  await server.close();
}
