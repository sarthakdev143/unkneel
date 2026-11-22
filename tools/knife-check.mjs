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
//   node tools/knife-check.mjs --sbs <before dir> <after dir> --out=<dir>   (side-by-side MP4s only)
// Never port 3000 (the live game) or 3100 (the owner's preview). One visible window, about a minute.
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', join(root, 'knife-check')));
const label = arg('label', 'after');
mkdirSync(out, { recursive: true });

// ------------------------------------------------------------- side by side --
const PHASES = ['equip', 'air', 'heavy', 'hits', 'kill', 'third'];
function sideBySide(a, b, file, title) {
  const font = 'C\\:/Windows/Fonts/arial.ttf';
  const tag = (t) => `drawtext=fontfile='${font}':text='${t}':x=20:y=16:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8`;
  const filter = `[0:v]${tag(`BEFORE (main) - ${title}`)}[a];[1:v]${tag(`AFTER (knife-feel) - ${title}`)}[b];[a][b]hstack=inputs=2,scale=1920:-2,format=yuv420p[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', a, '-i', b, '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-crf', '21', file]);
}
if (args.includes('--sbs')) {
  const i = args.indexOf('--sbs');
  const [bdir, adir] = [resolve(args[i + 1]), resolve(args[i + 2])];
  const made = [];
  for (const p of [...PHASES, 'all']) {
    const a = join(bdir, `${p}.mp4`);
    const b = join(adir, `${p}.mp4`);
    if (!existsSync(a) || !existsSync(b)) continue;
    const file = join(out, `sbs-${p}.mp4`);
    sideBySide(a, b, file, p);
    made.push(file);
  }
  console.log(made.join('\n'));
  process.exit(0);
}

// ------------------------------------------------------------------- run ----
const port = Number(arg('port', 3161));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'medium');
const measure = args.includes('--measure');
const rounds = Math.max(1, Number(arg('rounds', 1)) || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { BUTTON, KNIFE_SLOT, HIT_KIND } = await import('../shared/constants.js');
const { chromium } = require('playwright-core');

const server = await startServer({ port, distDir, quiet: true, accounts: null, host: '127.0.0.1' });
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
  const R = window.__bl.ctx.engine.renderer;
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
  const bl = window.__bl;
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
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=ffa&bots=2&mute=1&quality=${quality}`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 250 });
  await page.waitForFunction(() => window.__bl.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 100 });
  await sleep(2000);
  await page.evaluate(instrument);
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2);

  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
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
  await page.evaluate(() => window.__bl.ctx.input.setOverride(null));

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
