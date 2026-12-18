// The knife in a real headed Chrome on its own in-process server (CONTRACT 9.8): an aim-driver that
// lands every blow. The local player draws the knife; a bot is placed and held still through the
// server's own objects (as tools/perf-headed.mjs does) right in front of the crosshair, facing the
// player (a hit from behind always kills), and the page's input is driven by a script:
//   equip   the knife comes out (3)
//   air     three slashes at nothing (the bot is moved away), then one stab (the heavy attack)
//   hits    three slashes on the bot (its health held high, so none kills)
//   kill    one slash on the bot at 40 health
//   third   the local player (on a gun, so its own blade covers nothing) watches a bot that holds the
//           knife slash the air, side on (its knife hand toward the camera), then face on; then the
//           bot, on a gun, uses the quick melee (V), the knife bots really use
// The page logs every frame's time (rAF), every knife event (LOCAL_MELEE start / strike and its
// guess, the server's MELEE answer, kills) and the shader programs the renderer links during each
// phase (none should be: the warm-up compiles them); a DevTools screencast keeps the pictures (off
// with --measure, which only counts frames). Out: one MP4 per phase and the whole run, frames.json
// and summary.json (hits landed, the kill, frame times and new programs per phase).
//   node tools/knife-check.mjs --port=3161 [--dist=dist] [--out=<dir>] [--label=after]
//        [--quality=medium|low] [--measure] [--rounds=1]
//   node tools/knife-check.mjs --sbs <before dir> <after dir> --out=<dir>
//        Side-by-side MP4s of the default run's phases only (equip, air, heavy, hits, kill, third, all),
//        one pair per phase both folders have; a folder without those names makes no pairs (exit 1).
//   node tools/knife-check.mjs --training --port=3162 [--out=<dir>] [--quality=medium]
//        Training's knife targets (CONTRACT 9.3 "Knife targets"; one knife since 2026-11-24, no K):
//        the offline range with the targets (?offline=1&knife=1), and the three ways the knife is used:
//          single  one left click at a time: two slashes at the air (the open yard, nothing within
//                  6 m), two on the target ahead (its health held high), one that kills (40 health)
//          held    left click held for three seconds on the third target, turned to face the player (a chain of six)
//          right   right click: the stab at the air, on that target, and one that kills
//        One MP4 per phase (new-single.mp4 ...); contact sheets of one slash that lands and one
//        stab, ten frames from the swing's start (sheet-slash.jpg, sheet-stab.jpg); summary.json with
//        each swing's strike time, hit, damage and how far the player moved (no lunge: 0). These names
//        do not match --sbs, which pairs the default run's phases.
//   node tools/knife-check.mjs --prompt --port=3163 [--out=<dir>]
//        The stale-tab prompt in a real page (headless): Home loads from this server, which then
//        restarts on the same port naming another client bundle (a ship rehearsed: startServer's
//        clientBuild, and the page's own no-store fetch of index.html answered with that entry);
//        the tab reconnects by itself and Home shows "Update available · Refresh"
//        (prompt-home.png); a press reloads the page (prompt-reloaded); a restart on the real bundle
//        takes the line away again (prompt-after.png). prompt.json says what happened.
// Never port 3000 (the live game) or 3100 (the owner's preview). One visible window, about a minute.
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
const out = resolve(arg('out', join(root, 'knife-check')));
const label = arg('label', 'after');
mkdirSync(out, { recursive: true });
// Software WebGL on a CI runner spends seconds on a frame; a GPU keeps these figures. The tool is
// owner-run and parses no --slow, so scaling keys on UNKNEEL_GL directly (the same environment
// test tools/lib/chrome.mjs uses to pick the SwiftShader flags): the SOFTWARE ternaries below
// multiply the waits x3 and raise the shot timeout (a GPU is unchanged).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const waitMs = (ms) => (SOFTWARE ? ms * 3 : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;

// ------------------------------------------------------------- side by side --
const PHASES = ['equip', 'air', 'heavy', 'hits', 'kill', 'third'];
function sideBySide(a, b, file, title, left = 'BEFORE (main)', right = 'AFTER (knife-feel)', speed = 1) {
  const font = 'C\\:/Windows/Fonts/arial.ttf';
  const tag = (t) => `drawtext=fontfile='${font}':text='${t}':x=20:y=16:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8`;
  const slow = speed === 1 ? '' : `setpts=${(1 / speed).toFixed(3)}*PTS,`;
  // hstack runs to the longer clip, the shorter one holding its last frame.
  const filter = `[0:v]${slow}${tag(`${left} - ${title}`)}[a];[1:v]${slow}${tag(`${right} - ${title}`)}[b];[a][b]hstack=inputs=2,scale=1920:-2,format=yuv420p[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', a, '-i', b, '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-crf', '21', file]);
}
if (args.includes('--sbs')) {
  const i = args.indexOf('--sbs');
  const [bRaw, aRaw] = [args[i + 1], args[i + 2]];
  if (!bRaw || !aRaw || bRaw.startsWith('--') || aRaw.startsWith('--')) {
    console.error('usage: node tools/knife-check.mjs --sbs <before dir> <after dir> [--out=<dir>]');
    process.exit(2);
  }
  const [bdir, adir] = [resolve(bRaw), resolve(aRaw)];
  const made = [];
  for (const p of [...PHASES, 'all']) {
    const a = join(bdir, `${p}.mp4`);
    const b = join(adir, `${p}.mp4`);
    if (!existsSync(a) || !existsSync(b)) continue;
    const file = join(out, `sbs-${p}.mp4`);
    sideBySide(a, b, file, p);
    made.push(file);
  }
  if (!made.length) {
    console.error(`no matching MP4 pairs in ${bdir} / ${adir}`);
    process.exit(1);
  }
  console.log(made.join('\n'));
  process.exit(0);
}

// ------------------------------------------------------------------- run ----
const port = Number(arg('port', 3161));
if (args.includes('--training')) {
  await training();
  process.exit(0);
}
if (args.includes('--prompt')) {
  const ok = await promptCheck();
  process.exit(ok ? 0 : 1);
}
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'medium');
const measure = args.includes('--measure');
const rounds = Math.max(1, Number(arg('rounds', 1)) || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { BUTTON, KNIFE_SLOT, HIT_KIND } = await import('../shared/constants.js');
const { chromium } = require('playwright-core');

const server = await bootToolServer({ port, distDir: distDir });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const VIEW = { width: 1280, height: 720 };
const summary = { label, dist: distDir, quality, measure, phases: {}, events: {} };

/** A bot brain that stands where it is put and does what `want` says (yaw, pitch, slot, buttons). */
function puppet() {
  const want = { yaw: 0, pitch: 0, slot: 0, buttons: 0, tap: 0, tapButton: 0 };
  let tick = 0;
  return {
    want,
    brain: {
      think() {
        tick++;
        // A knife held: FIRE for one tick every `tap` ticks (a slash each time, never a held chain).
        const fire = want.tap > 0 && tick % want.tap === 0 ? want.tapButton || BUTTON.FIRE : 0;
        return { buttons: want.buttons | fire, yaw: want.yaw, pitch: want.pitch, slot: want.slot };
      },
      onEvent() {},
      dispose() {},
    },
  };
}

/** In the page: frame times, knife events and the input the script holds. */
function instrument() {
  const L = (window.__kc = { frames: [], events: [], buttons: 0, slot: 0, phase: 'setup', programs: {} });
  const R = window.__unkneel.ctx.engine.renderer;
  let known = new Set(R.info.programs || []);
  /** The programs linked since the last call, put down to `phase`. */
  L.programsFor = (phase) => {
    const now = R.info.programs || [];
    const made = now.filter((x) => !known.has(x)).map((x) => `${x.name || '?'}:${String(x.cacheKey || '').split(',').slice(0, 2).join('/')}`);
    if (made.length) (L.programs[phase] ||= []).push(...made);
    known = new Set(now);
  };
  let last = 0;
  const tick = (t) => {
    if (last) L.frames.push([t, t - last, L.phase]);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const bl = window.__unkneel;
  const ev = (name, fn) => bl.ctx.events.on(name, (p) => L.events.push({ t: performance.now(), wall: Date.now(), phase: L.phase, name, ...fn(p) }));
  ev('local:melee', (p) => ({ stage: p.stage, kind: p.kind, hit: p.hit }));
  ev('combat:melee', (p) => ({ local: p.local, hit: p.hit, kind: p.kind, kill: p.kill, victim: p.victimId }));
  ev('combat:kill', (p) => ({ killer: p.killerId, victim: p.victimId, cause: p.cause }));
  ev('local:switch', (p) => ({ stage: p.stage, to: p.toId }));
  bl.ctx.input.setOverride(() => ({ buttons: L.buttons, dx: 0, dy: 0, slot: L.slot }));
}

const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
try {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 103, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=ffa&bots=2&mute=1&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
  await sleep(2000);
  await page.evaluate(instrument);
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2);

  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  const bots = all().filter((p) => p.brain);
  if (!human || bots.length < 2) throw new Error(`want a human and two bots, have ${all().length} players`);
  const [target, watcher] = bots.map((b) => {
    const p = puppet();
    b.brain = p.brain;
    return Object.assign(p, { player: b });
  });

  /** Where the player stands and looks (the server's state: the page's camera agrees once settled). */
  const here = () => {
    const s = human.state;
    return { x: s.x, y: s.y, z: s.z, fx: -Math.sin(s.yaw), fz: -Math.cos(s.yaw), yaw: s.yaw };
  };
  const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  /** Put a bot `ahead` metres along the view and `side` metres to the right, facing `face` (radians, 'player' to face the player). */
  function place(b, ahead, side, face = 'player') {
    const h = here();
    const s = b.player.state;
    if (!s.alive) return false;
    s.x = h.x + h.fx * ahead - h.fz * side;
    s.z = h.z + h.fz * ahead + h.fx * side;
    s.y = h.y;
    s.vx = s.vy = s.vz = 0;
    s.spawnProt = 0;
    b.want.yaw = face === 'player' ? yawTo(h.x - s.x, h.z - s.z) : face;
    s.yaw = b.want.yaw;
    return true;
  }
  const park = (b) => place(b, -14, 9);
  const alive = (b) => b.player.state.alive;
  const waitAlive = async (b, ms = 8000) => {
    const end = Date.now() + ms;
    while (!alive(b) && Date.now() < end) await sleep(100);
    return alive(b);
  };
  // The player looks level, so the crosshair is on the chest of a body in front.
  human.state.pitch = 0;

  const cdp = await context.newCDPSession(page);
  const pics = [];
  if (!measure) {
    cdp.on('Page.screencastFrame', (f) => {
      pics.push({ wall: f.metadata.timestamp * 1000, data: f.data });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  }
  const marks = [];
  const phase = async (name, fn) => {
    await page.evaluate(() => window.__kc.programsFor('setup'));
    await page.evaluate((n) => (window.__kc.phase = n), name);
    const from = Date.now();
    await fn();
    marks.push({ name, from, to: Date.now() });
    await page.evaluate((n) => window.__kc.programsFor(n), name);
  };
  const hold = async (buttons, ms) => {
    await page.evaluate((b) => (window.__kc.buttons = b), buttons);
    await sleep(ms);
  };
  /** One press of `button` (a few frames), then the rest of `gap` ms with nothing held. */
  const tap = async (button, gap) => {
    await hold(button, 90);
    await hold(0, gap - 90);
  };
  const setSlot = (s) => page.evaluate((v) => (window.__kc.slot = v), s);

  park(target);
  park(watcher);
  await sleep(600);
  for (let r = 0; r < rounds; r++) {
    await phase('equip', async () => {
      await setSlot(0);
      await hold(0, 700);
      await setSlot(KNIFE_SLOT);
      await hold(0, 1100);
    });
    await phase('air', async () => {
      for (let i = 0; i < 3; i++) await tap(BUTTON.FIRE, 560);
      await hold(0, 500);
    });
    await phase('heavy', async () => {
      await tap(BUTTON.ADS, 1100);
    });
    await phase('hits', async () => {
      await waitAlive(target);
      place(target, 1.15, 0);
      target.player.state.health = 1000;
      await hold(0, 900);
      for (let i = 0; i < 3; i++) {
        place(target, 1.15, 0);
        target.player.state.health = 1000;
        await tap(BUTTON.FIRE, 620);
      }
      await hold(0, 400);
    });
    await phase('kill', async () => {
      place(target, 1.15, 0);
      target.player.state.health = 40;
      await hold(0, 500);
      await tap(BUTTON.FIRE, 1300);
    });
    await phase('third', async () => {
      park(target);
      // The local player on its gun: its own knife would cover the shot.
      await setSlot(0);
      await waitAlive(watcher);
      // Side on, its right hand (the knife's) toward the camera, 2.7 m ahead and a little left of
      // the crosshair (out of reach); the knife in its hand, FIRE once a cooldown: a held chain.
      place(watcher, 2.7, -0.35, here().yaw + Math.PI / 2);
      watcher.want.slot = KNIFE_SLOT;
      await sleep(900);
      watcher.want.tap = 30;
      await sleep(2600);
      // Face on.
      watcher.want.tap = 0;
      place(watcher, 2.9, -0.2, 'player');
      await sleep(400);
      watcher.want.tap = 30;
      await sleep(2200);
      // On its gun, the quick melee (V): what a bot really does.
      watcher.want.tap = 0;
      watcher.want.slot = 0;
      place(watcher, 2.7, -0.35, here().yaw + Math.PI / 2);
      await sleep(900);
      watcher.want.tapButton = BUTTON.MELEE;
      watcher.want.tap = 60;
      await sleep(2300);
      watcher.want.tap = 0;
      watcher.want.tapButton = 0;
      park(watcher);
      await sleep(300);
    });
  }
  if (!measure) await cdp.send('Page.stopScreencast').catch(() => {});
  const log = await page.evaluate(() => ({ frames: window.__kc.frames, events: window.__kc.events, programs: window.__kc.programs }));
  await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));

  // ---- the numbers ----
  const stats = (ds) => {
    if (!ds.length) return null;
    const s = [...ds].sort((a, b) => a - b);
    const at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
    return { frames: s.length, meanMs: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), p50Ms: +at(0.5).toFixed(1), p95Ms: +at(0.95).toFixed(1), worstMs: +s[s.length - 1].toFixed(1), over50: s.filter((d) => d > 50).length };
  };
  for (const p of PHASES) summary.phases[p] = stats(log.frames.filter((f) => f[2] === p).map((f) => f[1]));
  summary.phases.knife = stats(log.frames.filter((f) => PHASES.includes(f[2])).map((f) => f[1]));
  // The local knife's own phases (the third is another player's): what the knife feel costs.
  summary.phases.localKnife = stats(log.frames.filter((f) => ['air', 'heavy', 'hits', 'kill'].includes(f[2])).map((f) => f[1]));
  summary.programs = log.programs;
  const evs = log.events;
  const melee = evs.filter((e) => e.name === 'combat:melee' && e.local);
  summary.events = {
    swings: evs.filter((e) => e.name === 'local:melee' && e.stage === 'start').length,
    strikesGuessedHit: evs.filter((e) => e.name === 'local:melee' && e.stage === 'strike' && e.hit === HIT_KIND.PLAYER).length,
    answers: melee.length,
    hitsOnBot: melee.filter((e) => e.hit === HIT_KIND.PLAYER).length,
    hitsInHitsPhase: melee.filter((e) => e.hit === HIT_KIND.PLAYER && e.phase === 'hits').length,
    kills: evs.filter((e) => e.name === 'combat:kill' && e.killer !== undefined && e.cause === 'knife').length,
    killInKillPhase: melee.some((e) => e.phase === 'kill' && e.kill),
    remoteSwingsSeen: evs.filter((e) => e.name === 'combat:melee' && !e.local).length,
  };
  writeFileSync(join(out, 'frames.json'), JSON.stringify({ marks, ...log }));
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));

  // ---- the pictures ----
  if (!measure) {
    const encode = (frames, file) => {
      if (!frames.length) return null;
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
      list += `file '${join(dir, `${String(frames.length - 1).padStart(4, '0')}.jpg`).replace(/\\/g, '/')}'\n`;
      writeFileSync(join(dir, 'list.txt'), list);
      const mp4 = join(out, `${file}.mp4`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '19', mp4]);
      return mp4;
    };
    for (const m of marks) encode(pics.filter((p) => p.wall >= m.from && p.wall <= m.to), m.name);
    encode(pics, 'all');
    rmSync(join(out, '_frames'), { recursive: true, force: true });
    summary.pictures = pics.length;
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  }
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await server.close();
}

// ------------------------------------------------------------- training ----
/** Training's knife targets: the knife, the three ways it is used: see the head of this file (--training). */
async function training() {
  if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
  const distDir = resolve(arg('dist', join(root, 'dist')));
  const quality = arg('quality', 'medium');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const { startServer } = await import('../server/index.js');
  const { BUTTON, HIT_KIND } = await import('../shared/constants.js');
  const { chromium } = require('playwright-core');
  const server = await bootToolServer({ port, distDir: distDir });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: false,
    args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
  });
  const VIEW = { width: 1280, height: 720 };
  const summary = { mode: 'training', dist: distDir, quality, styles: {} };
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 103, _v: 4 }));
        localStorage.setItem('unkneel.tips', 'skip');
      } catch {}
    });
    await page.goto(`http://127.0.0.1:${port}/?offline=1&map=testrange&dummies=0&hostile=1&knife=1&mute=1&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000), polling: 250 });
    await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
    await sleep(1500);
    await page.evaluate(() => {
      const L = (window.__kc = { events: [], buttons: 0, slot: 0, phase: 'setup' });
      const bl = window.__unkneel;
      // Wall-clock time (as the screencast stamps its frames) of every knife event.
      const wall = () => performance.timeOrigin + performance.now();
      const ev = (name, fn) => bl.ctx.events.on(name, (p) => L.events.push({ wall: wall(), phase: L.phase, name, ...fn(p) }));
      ev('local:melee', (p) => ({ stage: p.stage, kind: p.kind, hit: p.hit }));
      ev('combat:melee', (p) => ({ local: p.local, hit: p.hit, kind: p.kind, kill: p.kill }));
      ev('combat:hitdealt', (p) => ({ damage: p.damage }));
      bl.ctx.input.setOverride(() => ({ buttons: L.buttons, dx: 0, dy: 0, slot: L.slot }));
      L.slot = 2;
    });
    await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
    const cdp = await context.newCDPSession(page);
    const pics = [];
    cdp.on('Page.screencastFrame', (fr) => {
      pics.push({ wall: fr.metadata.timestamp * 1000, data: fr.data });
      cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
    });
    await sleep(1200);
    /** The target `i` of the knife lab; stand `dist` metres from it along the spawn's facing, it turned `turn` off facing the player. */
    const stand = (i, dist, turn = 0) => page.evaluate(([i, dist, turn]) => {
      const g = window.__unkneel.ctx.game;
      const sp = window.__unkneel.ctx.mapDef.spawns.alpha[0];
      const d = g.getRemotePlayers().filter((v) => v.enemy)[i];
      const fx = -Math.sin(sp.yaw);
      const fz = -Math.cos(sp.yaw);
      d.yaw = sp.yaw + Math.PI + turn;
      const y = g.getLocalState().y;
      g.teleport(d.x - fx * dist, y, d.z - fz * dist, sp.yaw, 0);
      return { id: d.id, alive: d.alive };
    }, [i, dist, turn]);
    const setHealth = (i, hp) => page.evaluate(([i, hp]) => {
      const d = window.__unkneel.ctx.game.getRemotePlayers().filter((v) => v.enemy)[i];
      d.health = hp;
    }, [i, hp]);
    const waitAlive = (i) => page.waitForFunction((i) => window.__unkneel.ctx.game.getRemotePlayers().filter((v) => v.enemy)[i].alive && !(window.__unkneel.ctx.game.getRemotePlayers().filter((v) => v.enemy)[i].prot > 0), i, { timeout: waitMs(15000), polling: 100 });
    const where = () => page.evaluate(() => {
      const s = window.__unkneel.ctx.game.getLocalState();
      return { x: s.x, z: s.z };
    });
    const hold = async (b, ms) => {
      await page.evaluate((v) => (window.__kc.buttons = v), b);
      await sleep(ms);
    };
    const moves = [];
    /** One press (held 150 ms: a slow frame never drops it; still one swing), then the rest of `gap` ms; how far the player moved meanwhile. */
    const tap = async (button, gap) => {
      const a = await where();
      await hold(button, 150);
      await hold(0, gap - 150);
      const b = await where();
      moves.push(+Math.hypot(b.x - a.x, b.z - a.z).toFixed(3));
    };
    const yard = () => page.evaluate(() => window.__unkneel.ctx.game.teleport(-11, 0, 6, -Math.PI / 2, 0));
    const marks = [];
    const phase = async (name, fn) => {
      await page.evaluate((n) => (window.__kc.phase = n), name);
      const from = Date.now();
      await fn();
      marks.push({ name, from, to: Date.now() });
    };
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
    const PLAN = [{ id: 'new', name: 'New' }];
    for (const v of PLAN) {
      const moveFrom = moves.length;
      await phase(`${v.id}-single`, async () => {
        // The open yard (an FFA spawn of the range), looking east: nothing within 6 m, low or high.
        await yard();
        await hold(0, 600);
        for (let i = 0; i < 2; i++) await tap(BUTTON.FIRE, 1100);
        await waitAlive(0);
        for (let i = 0; i < 2; i++) {
          await stand(0, 1.3);
          await setHealth(0, 1000);
          await hold(0, 300);
          await tap(BUTTON.FIRE, 1100);
        }
        await stand(0, 1.3);
        await setHealth(0, 40);
        await hold(0, 300);
        await tap(BUTTON.FIRE, 1600);
      });
      // The held chain and the stab on the third target (turned to face the player): the first one
      // may still be coming back from the kill.
      await phase(`${v.id}-held`, async () => {
        await waitAlive(2);
        await stand(2, 1.3);
        await setHealth(2, 1e6);
        await hold(0, 500);
        const a = await where();
        await hold(BUTTON.FIRE, 3000);
        await hold(0, 900);
        const b = await where();
        moves.push(+Math.hypot(b.x - a.x, b.z - a.z).toFixed(3));
        await setHealth(2, 100);
      });
      await phase(`${v.id}-right`, async () => {
        await yard();
        await hold(0, 600);
        await tap(BUTTON.ADS, 1500);
        await waitAlive(2);
        await stand(2, 1.4);
        await setHealth(2, 1000);
        await hold(0, 300);
        await tap(BUTTON.ADS, 1500);
        await stand(2, 1.4);
        await setHealth(2, 100);
        await hold(0, 300);
        await tap(BUTTON.ADS, 1900);
      });
      summary.styles[v.id] = { moved: moves.slice(moveFrom) };
    }
    await cdp.send('Page.stopScreencast').catch(() => {});
    const log = await page.evaluate(() => window.__kc.events);
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    for (const v of PLAN) {
      const evs = log.filter((e) => e.phase.startsWith(`${v.id}-`));
      const strikes = [];
      let at = -1;
      for (const e of evs) {
        if (e.name === 'local:melee' && e.stage === 'start') at = e.wall;
        else if (e.name === 'local:melee' && e.stage === 'strike' && at >= 0) strikes.push(Math.round(e.wall - at));
      }
      const answers = evs.filter((e) => e.name === 'combat:melee' && e.local);
      Object.assign(summary.styles[v.id], {
        swings: evs.filter((e) => e.name === 'local:melee' && e.stage === 'start').length,
        strikeMs: strikes,
        hits: answers.filter((e) => e.hit === HIT_KIND.PLAYER).length,
        kills: answers.filter((e) => e.kill).length,
        damage: evs.filter((e) => e.name === 'combat:hitdealt').map((e) => e.damage),
        byPhase: Object.fromEntries(['single', 'held', 'right'].map((p) => [p, answers.filter((e) => e.phase === `${v.id}-${p}`).map((e) => (e.kill ? 'kill' : e.hit === HIT_KIND.PLAYER ? 'hit' : e.hit === HIT_KIND.WORLD ? 'world' : 'miss'))])),
      });
    }
    // ---- the pictures ----
    const encode = (frames, file) => {
      if (!frames.length) return null;
      const dir = join(out, '_frames', file);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      let list = '';
      frames.forEach((fr, i) => {
        const p = join(dir, `${String(i).padStart(4, '0')}.jpg`);
        writeFileSync(p, Buffer.from(fr.data, 'base64'));
        const next = frames[i + 1];
        const dur = next ? Math.max(0.001, (next.wall - fr.wall) / 1000) : 0.033;
        list += `file '${p.replace(/\\/g, '/')}'\nduration ${dur.toFixed(4)}\n`;
      });
      list += `file '${join(dir, `${String(frames.length - 1).padStart(4, '0')}.jpg`).replace(/\\/g, '/')}'\n`;
      writeFileSync(join(dir, 'list.txt'), list);
      const mp4 = join(out, `${file}.mp4`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '20', mp4]);
      return mp4;
    };
    for (const m of marks) encode(pics.filter((p) => p.wall >= m.from && p.wall <= m.to), m.name);
    for (const p of ['single', 'held', 'right']) {
      const a = join(out, `old-${p}.mp4`);
      const b = join(out, `new-${p}.mp4`);
      if (!existsSync(a) || !existsSync(b)) continue;
      sideBySide(a, b, join(out, `sbs-${p}.mp4`), p, 'OLD (main)', 'NEW (knife-anim)');
      sideBySide(a, b, join(out, `sbs-${p}-half.mp4`), `${p} - half speed`, 'OLD (main)', 'NEW (knife-anim)', 0.5);
    }
    // Contact sheets: ten frames from the start of the first swing that lands (a slash of `single`, a
    // stab of `right`), Old above, New below, each frame stamped with its ms from the swing's start.
    const sheet = (phaseName, kind, file) => {
      const rows = [];
      for (const v of PLAN) {
        const evs = log.filter((e) => e.phase === `${v.id}-${phaseName}`);
        const hitAt = evs.findIndex((e) => e.name === 'combat:melee' && e.local && e.hit === HIT_KIND.PLAYER && e.kind === kind);
        const start = evs.slice(0, hitAt).reverse().find((e) => e.name === 'local:melee' && e.stage === 'start');
        if (!start) return null;
        const span = kind === 2 ? 700 : 420;
        const frames = pics.filter((p) => p.wall >= start.wall - 20 && p.wall <= start.wall + span);
        const pick = [];
        for (let i = 0; i < 10; i++) {
          const want = start.wall + (span * i) / 9;
          let best = frames[0];
          for (const f of frames) if (Math.abs(f.wall - want) < Math.abs(best.wall - want)) best = f;
          if (best) pick.push({ f: best, ms: Math.round(best.wall - start.wall) });
        }
        rows.push({ v, pick });
      }
      const dir = join(out, '_sheet', file);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const font = 'C\\:/Windows/Fonts/arial.ttf';
      let n = 0;
      for (const r of rows) {
        for (const { f, ms } of r.pick) {
          const src = join(dir, `src${n}.jpg`);
          writeFileSync(src, Buffer.from(f.data, 'base64'));
          const text = `${r.v.name.toUpperCase()} ${ms} ms`;
          try {
            execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale=480:270,drawtext=fontfile='${font}':text='${text}':x=10:y=10:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=6`, join(dir, `f${String(n).padStart(3, '0')}.jpg`)]);
            n++;
          } catch {
            // A screencast frame the decoder will not take (truncated): the sheet goes on without it.
          }
        }
      }
      const jpg = join(out, `${file}.jpg`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', join(dir, 'f%03d.jpg'), '-vf', `tile=10x${rows.length}:padding=4:color=white`, '-frames:v', '1', '-q:v', '3', jpg]);
      return jpg;
    };
    // The numbers first: a picture that fails must not lose them.
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
    summary.sheets = [sheet('single', 1, 'sheet-slash'), sheet('right', 2, 'sheet-stab')];
    rmSync(join(out, '_frames'), { recursive: true, force: true });
    rmSync(join(out, '_sheet'), { recursive: true, force: true });
    summary.pictures = pics.length;
    summary.fps = +(pics.length / ((pics[pics.length - 1].wall - pics[0].wall) / 1000)).toFixed(1);
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await server.close();
  }
}

// --------------------------------------------------------------- prompt ----
/** The stale-tab prompt in a real page: see the head of this file (--prompt). */
async function promptCheck() {
  if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
  const distDir = resolve(arg('dist', join(root, 'dist')));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const { startServer } = await import('../server/index.js');
  const { chromium } = require('playwright-core');
  const report = { steps: [] };
  const note = (step, extra = {}) => {
    report.steps.push({ step, at: Date.now(), ...extra });
    console.log(step, JSON.stringify(extra));
  };
  let server = await bootToolServer({ port, distDir: distDir });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1280,720', '--mute-audio'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.setDefaultTimeout(waitMs(30000));
  // The rehearsed ship: while it is on, the page's own no-store fetch of index.html (its proof that a
  // refresh would load another client) gets the served page with its entry renamed, as a dist rebuilt
  // and redeployed would read. Navigations (the refresh itself) are left alone.
  let shipped = '';
  await page.route((url) => url.pathname === '/', async (route) => {
    if (!shipped || route.request().resourceType() !== 'fetch') return route.continue().catch(() => {});
    try {
      const res = await route.fetch();
      const html = (await res.text()).replace(/\/assets\/main-[\w-]+\.js/, `/assets/${shipped}`);
      return await route.fulfill({ response: res, body: html });
    } catch {
      // The server is down between restarts: the page's fetch fails, as it would.
      return route.abort().catch(() => {});
    }
  });
  const line = () => page.evaluate(() => {
    const el = document.querySelector('.sh-update');
    return el ? { shown: !el.hidden && !el.classList.contains('is-hidden'), text: el.textContent.trim() } : null;
  });
  const shotErrors = [];
  // Evidence only: nothing reads these PNGs (prompt.json is DOM state), so a failed still is recorded
  // and the walk carries on.
  const shot = async (name, opts = {}) => {
    try {
      await page.screenshot({ path: join(out, name), timeout: SHOT_TIMEOUT, ...opts });
    } catch (e) {
      const why = String(e?.message || e).split('\n')[0];
      shotErrors.push(`${name}: ${why}`);
      console.log(`INFO screenshot ${name}: ${why}`);
    }
  };
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('unkneel.tips', 'skip');
      } catch {}
    });
    await page.goto(`http://127.0.0.1:${port}/?mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(120000), polling: 250 });
    await sleep(2500);
    const own = await page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src'));
    note('home on the bundle it was served', { own, served: await page.evaluate(() => window.__unkneel.ctx.net.getWelcome()?.client), line: await line() });
    await shot('prompt-before.png');
    // A ship: the server goes down and comes back on another client bundle.
    await server.close();
    note('server down');
    await sleep(1500);
    shipped = 'main-NEWBUILD.js';
    server = await bootToolServer({ port, distDir: distDir, clientBuild: shipped });
    note('server back, naming main-NEWBUILD.js');
    const shown = await page.waitForFunction(() => {
      const el = document.querySelector('.sh-update');
      return !!el && !el.hidden && !el.classList.contains('is-hidden');
    }, null, { timeout: waitMs(60000), polling: 250 }).then(() => true, () => false);
    note('the tab reconnected; Home shows the line', { shown, line: await line(), status: await page.evaluate(() => window.__unkneel.ctx.net.getStatus()) });
    await sleep(600);
    await shot('prompt-home.png');
    const box = await page.evaluate(() => {
      const r = document.querySelector('.sh-update').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await shot('prompt-home-detail.png', { clip: { x: Math.max(0, box.x - 40), y: Math.max(0, box.y - 160), width: Math.min(700, 1280 - Math.max(0, box.x - 40)), height: 360 } });
    // A press reloads the page.
    await page.evaluate(() => (window.__staleMarker = 1));
    await Promise.all([page.waitForEvent('load', { timeout: waitMs(60000) }), page.click('.sh-update')]);
    const reloaded = await page.evaluate(() => window.__staleMarker === undefined);
    note('pressed: the page reloaded', { reloaded });
    // The server still names the new bundle this rehearsal never built, so the line comes back;
    // with the server on the real bundle again it goes away.
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(120000), polling: 250 });
    await server.close();
    await sleep(1500);
    shipped = '';
    server = await bootToolServer({ port, distDir: distDir });
    const gone = await page.waitForFunction(() => {
      const el = document.querySelector('.sh-update');
      return window.__unkneel.ctx.net?.getStatus?.() === 'open' && !!el && (el.hidden || el.classList.contains('is-hidden'));
    }, null, { timeout: waitMs(60000), polling: 250 }).then(() => true, () => false);
    await sleep(1600);
    note('back on the real bundle: no line', { gone, line: await line() });
    await shot('prompt-after.png');
    report.ok = shown && reloaded && gone;
    if (shotErrors.length) report.shotErrors = shotErrors;
    writeFileSync(join(out, 'prompt.json'), JSON.stringify(report, null, 2));
    console.log(report.ok ? 'PROMPT OK' : 'PROMPT FAILED');
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
  return report.ok === true;
}
