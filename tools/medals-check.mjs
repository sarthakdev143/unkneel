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
// screencast; ffmpeg muxes them on the browser's own clock (both stamped with its Date.now). A gunshot
// checks the sync: its LOCAL_FIRE time against the first loud onset of the recorded sound after it.
// Out (--out, default C:/Users/umesh/.claude/unkneel-tools/streaks): preview-full.mp4 (the whole run),
// preview.mp4 (the phases, cut to 30-45 s), stills, events.json and summary.json.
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
  const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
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
    await sleep(500);
    await shot('unkneeled-beat');
    await sleep(900);
    await shot('unkneeled-stamp');
    await sleep(2200);
  });
  await phase('reel', async () => {
    const team = human.state.team;
    match.teamScores[team - 1] = match.settings.scoreLimit || DEFAULT_SCORE_LIMIT.rise;
    await page.waitForFunction(() => window.__bl.ctx.app.getState() === 'postmatch', null, { timeout: 20000, polling: 100 });
    await page.waitForFunction(() => !!document.querySelector('.sh-rp__tab[data-tab="medals"]'), null, { timeout: 20000, polling: 100 });
    await sleep(1200);
    summary.reelClickAt = Date.now();
    await page.click('.sh-rp__tab[data-tab="medals"]');
    await sleep(2500);
    await shot('reel-landing');
    await sleep(3500);
    await shot('reel-done');
    await sleep(800);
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
  const tmp = join(out, '_frames');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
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
  // The recorder's clock runs behind the page's by about the measured lag (its start is stamped when its
  // onstart fires); the picture shows a shot a frame after its LOCAL_FIRE. Shift the sound to the picture.
  const sorted = [...(summary.syncLagsMs || [])].sort((a, b) => a - b);
  summary.avShiftMs = sorted.length ? Math.max(0, Math.min(250, sorted[sorted.length >> 1] - 17)) : 0;
  /** Frames between two browser times into one mp4, with the recorded sound cut to the same span. */
  function encode(frames, file, from, to) {
    const dir = join(tmp, file);
    mkdirSync(dir, { recursive: true });
    let list = '';
    frames.forEach((f, i) => {
      const p = join(dir, `${String(i).padStart(5, '0')}.jpg`);
      writeFileSync(p, Buffer.from(f.data, 'base64'));
      const next = frames[i + 1];
      const dur = next ? Math.max(0.001, (next.wall - f.wall) / 1000) : 0.033;
      list += `file '${p.replace(/\\/g, '/')}'\nduration ${dur.toFixed(4)}\n`;
    });
    list += `file '${join(dir, `${String(frames.length - 1).padStart(5, '0')}.jpg`).replace(/\\/g, '/')}'\n`;
    writeFileSync(join(dir, 'list.txt'), list);
    const vid = join(dir, 'video.mp4');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-crf', '20', vid]);
    const mp4 = join(out, `${file}.mp4`);
    if (!audio) return vid;
    // the sound's span: from the first frame's time, as far as the last
    const offset = (frames[0].wall - audio.start + summary.avShiftMs) / 1000;
    const span = (frames.at(-1).wall - frames[0].wall) / 1000 + 0.04;
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vid, '-ss', String(Math.max(0, offset)), '-t', span.toFixed(3), '-i', wavFile,
      '-filter_complex', offset < 0 ? `[1:a]adelay=${Math.round(-offset * 1000)}|${Math.round(-offset * 1000)}[a]` : '[1:a]anull[a]',
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', mp4]);
    return mp4;
  }
  summary.clipFull = encode(pics, 'preview-full', pics[0]?.wall, pics.at(-1)?.wall);
  // The cut: every phase, trimmed of its waiting, joined.
  const parts = [];
  summary.cut = [];
  for (const m of marks) {
    let from = m.from;
    let to = m.to;
    const mine = summary.server.filter((e) => e.phase === m.name && (e.type === 'down' ? e.id === human.id : e.type === 'kill' && e.killer === human.id));
    if (m.name === 'reel') {
      from = (summary.reelClickAt || m.from) - 900;
      to = Math.min(m.to, from + 900 + 6300);
    } else if (mine.length) {
      from = Math.max(m.from, mine[0].at - (m.name === 'unkneeled' ? 1200 : 1900));
      to = Math.min(m.to, mine.at(-1).at + (m.name === 'unkneeled' ? 3600 : 2700));
    }
    summary.cut.push({ name: m.name, ms: to - from });
    const frames = pics.filter((p) => p.wall >= from && p.wall <= to);
    if (frames.length > 5) parts.push(encode(frames, `part-${m.name}`, from, to));
  }
  const concat = join(tmp, 'parts.txt');
  writeFileSync(concat, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  const preview = join(out, 'preview.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', preview]);
  summary.preview = preview;
  for (const p of parts) rmSync(p, { force: true });
  rmSync(tmp, { recursive: true, force: true });
  summary.audioStart = audio?.start;
  summary.firstFrame = pics[0]?.wall;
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
