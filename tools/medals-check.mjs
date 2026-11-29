// The medal family in a real headed Chrome WITH ITS SOUND (CONTRACT 6.4 Medals, 9.11, 9.12, 9.13), on its
// own in-process server: a Rise bot match on the test range whose bots are puppets placed by the server's
// own objects (as tools/rise-check.mjs does), while an aim-driver plays the local player through the
// page's input override. Every kill is a real shot the server resolves, so every medal is the server's.
// The phases, one after another:
//   first      a headshot at range: FIRST BLOOD, HEADSHOT (the announcer: "First blood!")
//   close      a headshot from two metres: POINT BLANK, HEADSHOT, BACK TO BACK
//   multi      three in a row inside the multi-kill window: DOUBLE KILL, then TRIPLE KILL ("Triple kill!")
//              while the life streak climbs to UNSTOPPABLE
//   streak     one more, alone: the life streak's next word, DOMINATING ("Dominating!")
//   unkneeled  an enemy drops the player; from the knees the sidearm takes it: UNKNEELED over the rise
//   reel       the match ends: the Debrief, its MEDALS tab, the reel landing with its sound
// The page's audio is tapped where it leaves the graph (every connection to the destination is also
// fed to a MediaStreamAudioDestinationNode) and recorded with a MediaRecorder; the video is the CDP
// screencast, each frame timed by the clock strip the page draws in its bottom 8 px (its Date.now in
// binary; the screencast's own stamps fell up to a second behind under load), cropped off the clips; ffmpeg
// muxes them on the page's clock. A gunshot checks the sync: its LOCAL_FIRE time against the first loud
// onset of the recorded sound after it (the recorder's start is stamped late by about that much).
// Out (--out, default C:/Users/umesh/.claude/unkneel-tools/streaks): preview-full.mp4 (the whole run),
// preview.mp4 (the phases cut to 30-45 s, 40 ms sound fades at the joins), events.json and summary.json.
//   npx vite build && node tools/medals-check.mjs --port=3164 [--dist=dist] [--out=<dir>] [--quality=medium]
// Never port 3000 (the live game) or 3100 (the owner's preview).
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', 'C:/Users/umesh/.claude/unkneel-tools/streaks'));
mkdirSync(out, { recursive: true });
const port = Number(arg('port', 3164));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'medium');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { BUTTON, MEDAL, DEFAULT_SCORE_LIMIT, medalIds } = await import('../shared/constants.js');
const { chromium } = require('playwright-core');

const server = await startServer({ port, distDir, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const VIEW = { width: 1280, height: 720 };
const summary = { port, quality, phases: {}, server: [], checks: {} };

function puppet() {
  const want = { yaw: 0, pitch: 0, slot: 0, buttons: 0 };
  return { want, brain: { think: () => ({ buttons: want.buttons, yaw: want.yaw, pitch: want.pitch, slot: want.slot }), onEvent() {}, dispose() {} } };
}

/** In the page, before anything: the audio tap (every connection to a destination also feeds a recorder's stream). */
function tapAudio() {
  const T = (window.__tap = { ctx: null, chunks: [], start: 0, rec: null });
  const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = orig.call(this, dest, ...rest);
    try {
      if (typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode) {
        const ctx = this.context;
        if (!ctx.__tapDest) ctx.__tapDest = ctx.createMediaStreamDestination();
        T.ctx = ctx;
        orig.call(this, ctx.__tapDest);
      }
    } catch {
      // never in the way of the game
    }
    return r;
  };
}

/** The page's clock strip: two sync cells (white, black), then the page's Date.now() in ms, low CLOCK.BITS bits, one cell a bit. */
const CLOCK = Object.freeze({ BITS: 22, CELLS: 24, W: 12, H: 8 });
function frameClock(C) {
  const start = () => {
    const c = document.createElement('canvas');
    c.width = C.CELLS * C.W;
    c.height = C.H;
    c.style.cssText = `position:fixed;left:0;bottom:0;width:${c.width}px;height:${c.height}px;z-index:2147483647;pointer-events:none;image-rendering:pixelated`;
    document.documentElement.appendChild(c);
    const g = c.getContext('2d');
    const draw = () => {
      const t = Date.now();
      for (let i = 0; i < C.CELLS; i++) {
        const on = i === 0 ? true : i === 1 ? false : ((t / 2 ** (i - 2)) & 1) === 1;
        g.fillStyle = on ? '#fff' : '#000';
        g.fillRect(i * C.W, 0, C.W, C.H);
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start);
}

/** In the page: the event log and the aim-driver (rise-check's). */
function instrument() {
  const L = (window.__rc = { events: [], buttons: 0, slot: 0, phase: 'setup', aim: null, onTarget: false });
  const ctx = window.__bl.ctx;
  const ev = (name, fn) => ctx.events.on(name, (p) => L.events.push({ t: Date.now(), phase: L.phase, name, ...fn(p) }));
  ev('combat:kill', (p) => ({ killer: p.killerId, victim: p.victimId, medals: p.medals, streak: p.streak, rel: p.killerRelation }));
  ev('combat:rose', (p) => ({ id: p.playerId, local: p.local }));
  ev('combat:downed', (p) => ({ id: p.playerId, local: p.local }));
  ev('local:fire', () => ({}));
  const PER_RAD = 1 / 0.0022;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  ctx.input.setOverride((frame) => {
    let dx = 0;
    let dy = 0;
    const aim = L.aim;
    const view = ctx.game.getLocalView();
    L.onTarget = false;
    if (aim && view && view.active) {
      const t = ctx.game.getRemotePlayer(aim.id);
      if (t) {
        const vx = t.x - view.x;
        const vz = t.z - view.z;
        const vy = t.y + aim.h - view.y;
        const yaw = Math.atan2(-vx, -vz);
        const pitch = Math.atan2(vy, Math.hypot(vx, vz));
        const sens = Math.max(0.1, ctx.settings.get('sensitivity'));
        const ey = wrap(view.yaw - yaw);
        const ep = view.pitch - pitch;
        const k = Math.min(1, frame.dt * 14);
        dx = (ey * k * PER_RAD) / sens;
        dy = (ep * k * PER_RAD) / sens;
        L.onTarget = Math.abs(ey) < 0.01 && Math.abs(ep) < 0.01;
      }
    }
    const fire = L.aim && L.aim.fire && L.onTarget ? (Math.floor(performance.now() / 120) % 2 === 0 ? window.BUTTON_FIRE : 0) : 0;
    const ads = L.aim && L.aim.ads ? window.BUTTON_ADS : 0;
    return { buttons: L.buttons | fire | ads, dx, dy, slot: L.slot };
  });
}

const pageErrors = [];
const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.message));
try {
  await page.addInitScript(tapAudio);
  await page.addInitScript(frameClock, CLOCK);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, volMaster: 0.9, volMusic: 0.5, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
      localStorage.setItem('unkneel.riseHintSeen', '1');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=rise&bots=5&quality=${quality}`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 250 });
  await page.waitForFunction(() => window.__bl.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 100 });
  await page.evaluate(`window.BUTTON_FIRE = ${BUTTON.FIRE}; window.BUTTON_ADS = ${BUTTON.ADS};`);
  await page.evaluate(instrument);
  // a gesture: the audio unlocks on it
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
  await page.mouse.click(VIEW.width / 2, VIEW.height / 2);

  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  const bots = all().filter((p) => p.brain);
  const enemies = bots.filter((b) => b.state.team !== human.state.team);
  if (enemies.length < 3) throw new Error(`want three enemies: ${enemies.length}`);
  const puppets = new Map();
  for (const b of bots) {
    const p = puppet();
    b.brain = p.brain;
    puppets.set(b.id, Object.assign(p, { player: b }));
  }
  const [e1, e2, e3] = enemies.map((b) => puppets.get(b.id));
  summary.killsBefore = all().reduce((n, p) => n + (p.score?.kills || 0), 0);
  for (const b of enemies) {
    const st = b.state;
    st.weapons[0] = 'kr7';
    st.ammo[0] = 30;
    st.reserve[0] = 120;
  }
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev.type === 'kill' || ev.type === 'down' || ev.type === 'rise') summary.server.push({ type: ev.type, id: ev.id, killer: ev.killer, victim: ev.victim, medals: ev.medals ? medalIds(ev.medals) : undefined, streak: ev.streak, at: Date.now(), phase: summary.phaseNow });
    emit(ev);
  };
  const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  // the medal files arrive after the match started
  await sleep(4000);
  const PLAYER_AT = { x: -16, z: -6 };
  function placeAt(b, x, z) {
    const h = human.state;
    const s = b.player.state;
    Object.assign(s, { x, z, y: 0, vx: 0, vy: 0, vz: 0, spawnProt: 0, health: 100 });
    b.want.yaw = yawTo(h.x - s.x, h.z - s.z);
    b.want.pitch = 0;
    s.yaw = b.want.yaw;
  }
  function aimAtPlayer(b) {
    const s = b.player.state;
    const h = human.state;
    const eye = s.downed || s.crouched ? 1.05 : 1.62;
    const chest = h.downed || h.crouched ? 0.75 : 1.2;
    b.want.yaw = yawTo(h.x - s.x, h.z - s.z);
    b.want.pitch = Math.atan2(h.y + chest - (s.y + eye), Math.hypot(h.x - s.x, h.z - s.z));
  }
  const park = (b) => placeAt(b, -21, 9 + b.player.id * 1.5);
  const waitFor = async (cond, ms, step = 30) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await sleep(step);
    return cond();
  };
  const setAim = (aim) => page.evaluate((a) => (window.__rc.aim = a), aim);
  /**
   * Kill `b` with a headshot: health 40 (a body hit of the KR-7, 30, does not drop it; one in the head, 45,
   * eliminates), sights up, aim at the head sphere (HITBOX.STAND.headY), fire until it is gone; should a
   * body hit have dropped it after all, finish it on its knees.
   */
  async function headshot(b, ms = 3500) {
    await waitFor(() => b.player.state.alive, 6000);
    b.player.state.health = 40;
    b.player.state.spawnProt = 0;
    await setAim({ id: b.player.id, h: 1.64, fire: false, ads: true });
    await sleep(330);
    await setAim({ id: b.player.id, h: 1.64, fire: true, ads: true });
    await waitFor(() => !b.player.state.alive || b.player.state.downed, ms, 10);
    if (b.player.state.alive && b.player.state.downed) {
      await setAim({ id: b.player.id, h: 1.04, fire: true, ads: true });
      await waitFor(() => !b.player.state.alive, 3000, 10);
    }
    await setAim(null);
    return !b.player.state.alive;
  }

  // ---- record: video and sound ----
  const cdp = await context.newCDPSession(page);
  const pics = [];
  cdp.on('Page.screencastFrame', (f) => {
    pics.push({ wall: f.metadata.timestamp * 1000, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  for (const b of bots) park(puppets.get(b.id));
  Object.assign(human.state, { x: PLAYER_AT.x, y: 0, z: PLAYER_AT.z, vx: 0, vy: 0, vz: 0, onGround: true, fallPeakY: 0, health: 100 });
  await sleep(600);
  summary.audio = await page.evaluate(() => {
    const T = window.__tap;
    if (!T.ctx || !T.ctx.__tapDest) return { ok: false, why: 'no tap' };
    const rec = new MediaRecorder(T.ctx.__tapDest.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 160000 });
    rec.ondataavailable = (e) => e.data.size && T.chunks.push(e.data);
    rec.onstart = () => (T.start = Date.now());
    rec.start(250);
    T.rec = rec;
    return { ok: true, state: T.ctx.state };
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  const marks = [];
  const phase = async (name, fn) => {
    summary.phaseNow = name;
    await page.evaluate((n) => (window.__rc.phase = n), name);
    const from = Date.now();
    await fn();
    marks.push({ name, from, to: Date.now() });
  };
  await sleep(700);

  await phase('first', async () => {
    placeAt(e1, 3, -6.5);
    await sleep(500);
    summary.checks.first = await headshot(e1);
    await sleep(2200);
  });
  // past MULTIKILL_WINDOW: the next kill starts a chain of its own
  await sleep(2200);
  await phase('close', async () => {
    placeAt(e2, -13.8, -6.2);
    await sleep(400);
    summary.checks.close = await headshot(e2);
    await sleep(2000);
    park(e2);
  });
  // more than MULTIKILL_WINDOW since the last kill: a fresh chain
  await sleep(2500);
  await phase('multi', async () => {
    await waitFor(() => e1.player.state.alive && e2.player.state.alive && e3.player.state.alive, 8000);
    placeAt(e1, -6, -9);
    placeAt(e2, -6, -6);
    placeAt(e3, -6, -3);
    await sleep(500);
    summary.checks.multi = [await headshot(e1, 2500), await headshot(e2, 2500), await headshot(e3, 2500)];
    await sleep(2600);
  });
  await sleep(2000);
  await phase('streak', async () => {
    await waitFor(() => e1.player.state.alive, 8000);
    placeAt(e1, -4, -5);
    await sleep(400);
    summary.checks.streak = await headshot(e1);
    await sleep(2600);
  });
  await phase('unkneeled', async () => {
    await waitFor(() => e2.player.state.alive, 8000);
    placeAt(e2, -9, -6.4);
    aimAtPlayer(e2);
    await setAim({ id: e2.player.id, h: 1.3, fire: false });
    await sleep(900);
    human.state.health = 30;
    human.state.spawnProt = 0;
    e2.want.buttons = BUTTON.FIRE | BUTTON.ADS;
    const keep = setInterval(() => aimAtPlayer(e2), 30);
    await waitFor(() => human.state.downed || !human.state.alive, 4000, 10);
    clearInterval(keep);
    e2.want.buttons = 0;
    if (human.state.downed) human.bleedAt = match.time + 30000;
    summary.checks.dropped = human.state.downed;
    await sleep(1300);
    // from the knees, the sidearm on e2's head
    e2.player.state.health = 40;
    await setAim({ id: e2.player.id, h: 1.64, fire: true, ads: true });
    await waitFor(() => !human.state.downed || !e2.player.state.alive, 4000, 10);
    await setAim(null);
    summary.checks.unkneeled = { rose: !human.state.downed, e2Dead: !e2.player.state.alive };
    await sleep(3600);
  });
  await phase('reel', async () => {
    const team = human.state.team;
    match.teamScores[team - 1] = match.settings.scoreLimit || DEFAULT_SCORE_LIMIT.rise;
    await page.waitForFunction(() => window.__bl.ctx.app.getState() === 'postmatch', null, { timeout: 20000, polling: 100 });
    await page.waitForFunction(() => !!document.querySelector('.sh-rp__tab[data-tab="medals"]'), null, { timeout: 20000, polling: 100 });
    await sleep(1200);
    summary.reelClickAt = Date.now();
    await page.click('.sh-rp__tab[data-tab="medals"]');
    await sleep(8800);
  });

  await cdp.send('Page.stopScreencast').catch(() => {});
  const audio = await page.evaluate(async () => {
    const T = window.__tap;
    if (!T.rec) return null;
    await new Promise((res) => {
      T.rec.onstop = res;
      T.rec.stop();
    });
    const blob = new Blob(T.chunks, { type: 'audio/webm' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { start: T.start, b64: btoa(s) };
  });
  const log = await page.evaluate(() => window.__rc.events);
  summary.pageErrors = pageErrors;
  writeFileSync(join(out, 'events.json'), JSON.stringify({ marks, server: summary.server, page: log }, null, 2));
  const kills = summary.server.filter((e) => e.type === 'kill' && e.killer === human.id);
  const medalsSeen = new Set(kills.flatMap((k) => k.medals || []));
  summary.verdict = {
    commons: medalsSeen.has('headshot') && medalsSeen.has('point_blank'),
    multi: medalsSeen.has('double_kill') && medalsSeen.has('triple_kill'),
    streakTier: kills.some((k) => k.streak >= 5),
    unkneeled: medalsSeen.has('unkneeled'),
    reel: marks.some((m) => m.name === 'reel'),
    audio: !!audio && audio.b64.length > 1000,
  };

  // ---- the clips ----
  // Every frame's page time, read from the clock strip the page draws in its bottom 8 px (frameClock):
  // the screencast's own stamps fell up to a second behind the page on this laptop, which put the sound
  // a second ahead of the picture late in the run.
  const tmp = join(out, '_frames');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const frameDir = join(tmp, 'all');
  mkdirSync(frameDir, { recursive: true });
  pics.forEach((f, i) => writeFileSync(join(frameDir, `${String(i).padStart(5, '0')}.jpg`), Buffer.from(f.data, 'base64')));
  const strips = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', join(frameDir, '%05d.jpg'), '-vf', `crop=${CLOCK.CELLS * CLOCK.W}:${CLOCK.H}:0:ih-${CLOCK.H},scale=${CLOCK.CELLS}:1:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 64 << 20 });
  const WRAP = 2 ** CLOCK.BITS;
  let decoded = 0;
  pics.forEach((f, i) => {
    const v = strips.subarray(i * CLOCK.CELLS, (i + 1) * CLOCK.CELLS);
    f.page = null;
    if (v.length < CLOCK.CELLS || v[0] < 160 || v[1] > 95) return;
    let code = 0;
    for (let b = 0; b < CLOCK.BITS; b++) {
      const x = v[2 + b];
      if (x > 95 && x < 160) return; // a cell caught mid-change: no reading
      if (x >= 160) code |= 1 << b;
    }
    // the page time nearest the screencast's own stamp with these low bits
    const k = Math.round((f.wall - code) / WRAP);
    f.page = k * WRAP + code;
    decoded++;
  });
  // A frame with no reading takes its neighbours' offset from the screencast's stamp.
  for (let i = 0; i < pics.length; i++) {
    if (pics[i].page !== null) continue;
    let j = i - 1;
    while (j >= 0 && pics[j].page === null) j--;
    let n = i + 1;
    while (n < pics.length && pics[n].page === null) n++;
    const ref = j >= 0 ? pics[j] : n < pics.length ? pics[n] : null;
    pics[i].page = ref ? pics[i].wall + (ref.page - ref.wall) : pics[i].wall;
  }
  for (let i = 1; i < pics.length; i++) if (pics[i].page <= pics[i - 1].page) pics[i].page = pics[i - 1].page + 1;
  const lagOf = pics.filter((f) => f.page !== null).map((f) => f.wall - f.page);
  summary.frameClock = { frames: pics.length, decoded, stampLagMs: { first: Math.round(lagOf[0] || 0), last: Math.round(lagOf.at(-1) || 0), max: Math.round(Math.max(...lagOf)) } };

  const audioFile = join(out, 'preview-audio.webm');
  const wavFile = join(out, 'preview-audio.wav');
  if (audio) {
    writeFileSync(audioFile, Buffer.from(audio.b64, 'base64'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', audioFile, '-ar', '48000', '-ac', '2', wavFile]);
  }
  summary.fires = log.filter((e) => e.name === 'local:fire').map((e) => e.t);
  // Sync: each first shot after a quiet second against the first loud onset of the recording near it.
  if (audio) {
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', wavFile, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 64 << 20 });
    const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
    const SR = 8000;
    const lags = [];
    let last = -1e9;
    for (const t of summary.fires) {
      const quiet = t - last > 1000;
      last = t;
      if (!quiet) continue;
      const at = Math.round(((t - audio.start) / 1000) * SR);
      if (at < SR) continue;
      let base = 0;
      for (let i = at - 0.15 * SR; i < at - 0.05 * SR; i++) base += pcm[i] * pcm[i];
      base = Math.sqrt(base / (0.1 * SR));
      const thr = Math.max(1500, base * 4);
      for (let i = at - 0.1 * SR; i < at + 0.4 * SR && i < pcm.length; i++) {
        if (Math.abs(pcm[i]) > thr) {
          lags.push(Math.round(((i - at) / SR) * 1000));
          break;
        }
      }
    }
    summary.syncLagsMs = lags;
  }
  // The recorder's start is stamped when its onstart fires, after it began: its sound runs the measured
  // lag behind the page. Shift it onto the page's clock, which the frames now carry too.
  const sorted = [...(summary.syncLagsMs || [])].sort((a, b) => a - b);
  summary.avShiftMs = sorted.length ? Math.max(0, Math.min(250, sorted[sorted.length >> 1])) : 0;

  // The whole run: frames at their page times (the clock strip cropped off), the sound on the same clock.
  const t0 = pics[0].page;
  let list = '';
  pics.forEach((f, i) => {
    const next = pics[i + 1];
    const dur = next ? Math.max(0.001, (next.page - f.page) / 1000) : 0.033;
    list += `file '${join(frameDir, `${String(i).padStart(5, '0')}.jpg`).replace(/\\/g, '/')}'\nduration ${dur.toFixed(4)}\n`;
  });
  list += `file '${join(frameDir, `${String(pics.length - 1).padStart(5, '0')}.jpg`).replace(/\\/g, '/')}'\n`;
  writeFileSync(join(tmp, 'list.txt'), list);
  const vid = join(tmp, 'video.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-vf', `crop=iw:ih-${CLOCK.H}:0:0,fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`, '-c:v', 'libx264', '-crf', '18', vid]);
  const full = join(out, 'preview-full.mp4');
  if (audio) {
    const offset = (t0 - audio.start + summary.avShiftMs) / 1000;
    const span = (pics.at(-1).page - t0) / 1000 + 0.04;
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vid, '-ss', String(Math.max(0, offset)), '-t', span.toFixed(3), '-i', wavFile,
      '-filter_complex', offset < 0 ? `[1:a]adelay=${Math.round(-offset * 1000)}|${Math.round(-offset * 1000)}[a]` : '[1:a]anull[a]',
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'pcm_s16le', join(tmp, 'full.mkv')]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tmp, 'full.mkv'), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', full]);
  } else {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vid, '-c', 'copy', full]);
  }
  summary.clipFull = full;

  // The cut: around the kills of each phase, the reel from its click to the last stinger's ring-out; each
  // piece's sound fades in and out over 40 ms (no click at a join); one pass, from the synced whole.
  const segs = [];
  marks.forEach((m, mi) => {
    // a phase's kills may borrow the quiet between phases, never the next phase's own time
    const lo = mi > 0 ? marks[mi - 1].to : 0;
    const hi = mi + 1 < marks.length ? marks[mi + 1].from : Infinity;
    let from = m.from;
    let to = m.to;
    const mine = summary.server.filter((e) => e.phase === m.name && (e.type === 'down' ? e.id === human.id : e.type === 'kill' && e.killer === human.id));
    if (m.name === 'reel') {
      from = (summary.reelClickAt || m.from) - 900;
      to = Math.min(m.to, from + 900 + 7400);
    } else if (mine.length) {
      from = Math.max(lo, mine[0].at - (m.name === 'unkneeled' ? 1500 : 2400));
      to = Math.min(hi, mine.at(-1).at + (m.name === 'unkneeled' ? 3900 : 3200));
    }
    segs.push({ name: m.name, a: (from - t0) / 1000, b: (to - t0) / 1000 });
  });
  summary.cut = segs.map((s) => ({ name: s.name, from: +s.a.toFixed(2), s: +(s.b - s.a).toFixed(2) }));
  const fc = [];
  segs.forEach((s, i) => {
    const d = s.b - s.a;
    fc.push(`[0:v]trim=start=${s.a.toFixed(3)}:end=${s.b.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`);
    fc.push(`[0:a]atrim=start=${s.a.toFixed(3)}:end=${s.b.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.04,afade=t=out:st=${(d - 0.04).toFixed(3)}:d=0.04[a${i}]`);
  });
  fc.push(`${segs.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${segs.length}:v=1:a=1[v][a]`);
  const preview = join(out, 'preview.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', full, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', preview]);
  summary.preview = preview;
  // where each phase's kills fall in the cut (for a look at the stamp against its kill)
  let acc = 0;
  summary.cutKills = [];
  for (const s of segs) {
    for (const e of summary.server.filter((x) => x.phase === s.name && x.type === 'kill' && x.killer === human.id)) summary.cutKills.push({ phase: s.name, at: +(acc + (e.at - t0) / 1000 - s.a).toFixed(2), medals: e.medals, streak: e.streak });
    acc += s.b - s.a;
  }
  rmSync(tmp, { recursive: true, force: true });
  summary.audioStart = audio?.start;
  summary.firstFrame = pics[0]?.page;
  summary.marks = marks;
  delete summary.phaseNow;
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ verdict: summary.verdict, sync: summary.syncLagsMs, killsBefore: summary.killsBefore, checks: summary.checks, kills: kills.map((k) => [k.phase, k.streak, (k.medals || []).join('+')]), pageErrors }, null, 2));
  if (Object.values(summary.verdict).some((v) => !v)) process.exitCode = 1;
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await server.close();
}
