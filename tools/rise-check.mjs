// RISE in a real headed Chrome on its own in-process server (CONTRACT 6.4): an aim-driver plays the
// local player through the page's input override, and the bots are puppets placed and steered
// through the server's own objects (as tools/knife-check.mjs does). First (unless --skip-home) Home
// itself: a screenshot of the PLAY card (PLAY is RISE since 2026-11-24), a click on PLAY, and the room it lands
// in must be a public Rise match whose HUD has loaded (--home-only stops there). Then the phases,
// one clip each:
//   dropped  an enemy in front fires at the player (its health set low, so the burst drops it):
//            the camera drops to the knees, the world greys, the sidearm comes up, the timer arc runs,
//            the bleed-out in the health number's place and "Drop one to rise" (firstmin-2)
//   rise     from the knees the aim-driver puts the sidearm on that enemy (its health low) and fires:
//            the enemy drops, the player rises: the beat, RISEN with the gold mark, the primary back up
//   finish   the risen player waits out the dropped enemy's grace and finishes it on its knees
//   third    two bots, one of each team, dropped side by side in front of the camera: the third-person
//            kneel near (lod 0) and far (lod 1), then they rise
//   bleed    another enemy drops the player and holds fire; nobody finishes it: the bleed-out
// Out (--out, default .shots/rise): one MP4 per phase and the whole run,
// screenshots (first person on the knees, the stamp, the third-person kneels), events.json and
// summary.json (what the server and the page saw: down, rise, finish, bleed-out).
//   npx vite build && node tools/rise-check.mjs --port=3163 [--dist=dist] [--out=<dir>] [--quality=medium] [--view=821x462] [--slow=4]
// Never port 3000 (the live game) or 3100 (the owner's preview). One visible window, about a minute.
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { roseInPhase } from './riseVerdict.mjs';
import { glArgs } from './lib/chrome.mjs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', '.shots/rise'));
mkdirSync(out, { recursive: true });
const port = Number(arg('port', 3163));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'medium');
// --slow=<n> (CI: software WebGL, a frame or two a second): the aim-driver's windows (the page aims and fires, a
// frame at a time) are n times as long, and it pulls the trigger every other frame. The verdicts are the same.
const SLOW = Math.max(1, Number(arg('slow', 1)) || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { BUTTON, ZONE, RISE, TEAM } = await import('../shared/constants.js');
const { applyDamage } = await import('../server/combat.js');
const { risePlayer } = await import('../server/downs.js');
const { chromium } = require('playwright-core');

const server = await startServer({ port, distDir, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: [...glArgs(), '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const [VIEW_W, VIEW_H] = arg('view', '1280x720').split('x').map(Number);
const VIEW = { width: VIEW_W, height: VIEW_H };
const summary = { port, quality, phases: {}, server: [], checks: {} };

/** A bot brain that stands where it is put and does what `want` says. */
function puppet() {
  const want = { yaw: 0, pitch: 0, slot: 0, buttons: 0 };
  return {
    want,
    brain: {
      think: () => ({ buttons: want.buttons, yaw: want.yaw, pitch: want.pitch, slot: want.slot }),
      onEvent() {},
      dispose() {},
    },
  };
}

/** In the page: the event log, and the aim-driver on the input override. */
function instrument() {
  const L = (window.__rc = { events: [], buttons: 0, slot: 0, phase: 'setup', aim: null, onTarget: false });
  const bl = window.__bl;
  const ctx = bl.ctx;
  const ev = (name, fn) => ctx.events.on(name, (p) => L.events.push({ t: performance.now(), phase: L.phase, name, ...fn(p) }));
  ev('combat:downed', (p) => ({ id: p.playerId, local: p.local, by: p.byId }));
  ev('combat:rose', (p) => ({ id: p.playerId, local: p.local, by: p.byId }));
  ev('combat:kill', (p) => ({ killer: p.killerId, victim: p.victimId, finished: p.finished, bleed: p.bleed, cause: p.cause }));
  ev('local:died', (p) => ({ killer: p.killerId }));
  // Mouse counts per radian at sensitivity 1 (core/botplay.js): yaw -= dx * 0.0022 * sens, pitch -= dy * ...
  const PER_RAD = 1 / 0.0022;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  ctx.input.setOverride((frame) => {
    let dx = 0;
    let dy = 0;
    const aim = L.aim;
    const view = ctx.game.getLocalView();
    L.onTarget = false;
    if (aim && view && view.active) {
      // The target: a remote player's body at `h` metres above its feet (its interpolated view).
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
        // A hand on the mouse: most of the way each frame, never a snap.
        const k = Math.min(1, frame.dt * 12);
        dx = (ey * k * PER_RAD) / sens;
        dy = (ep * k * PER_RAD) / sens;
        L.onTarget = Math.abs(ey) < 0.012 && Math.abs(ep) < 0.012;
      }
    }
    // The trigger pressed and released every 110 ms; with --slow (a frame a second or slower) every other frame
    // instead: a steady slow frame sampling the 110 ms clock can land on "pressed" every time, and the
    // semi-automatic sidearm then fires once and never again.
    const pulse = window.RISE_SLOW ? (L.flip = !L.flip) : Math.floor(performance.now() / 110) % 2 === 0;
    const fire = L.aim && L.aim.fire && L.onTarget ? (pulse ? BUTTON_FIRE : 0) : 0;
    return { buttons: L.buttons | fire, dx, dy, slot: L.slot };
  });
}

const pageErrors = [];
/** Home: PLAY (RISE since 2026-11-24), one press into a Rise Quick Play, through the real socket path. */
async function homeEntry() {
  const homeCtx = await browser.newContext({ viewport: VIEW });
  try {
    const home = await homeCtx.newPage();
    home.on('pageerror', (e) => pageErrors.push(e.message));
    await home.goto(`http://127.0.0.1:${port}/?mute=1&quality=${quality}`);
    await home.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000, polling: 250 });
    await home.waitForFunction(() => window.__bl.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 60000, polling: 250 });
    await sleep(2500);
    await home.screenshot({ path: join(out, 'home-play-rise.png') });
    await home.click('[data-id="play"]');
    await home.waitForFunction(() => ['preround', 'live'].includes(window.__bl.ctx.app.getState()), null, { timeout: 120000, polling: 100 });
    const code = await home.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
    const room = server.rooms.get(code);
    const r = { mode: room?.settings.mode, matchMode: room?.match?.mode.id, isPublic: room?.settings.isPublic, guided: !!room?.match?.guided };
    // The Rise HUD is a chunk loaded with the match.
    await home.waitForFunction(() => !!document.querySelector('.hud-rise'), null, { timeout: 20000, polling: 200 }).catch(() => {});
    r.riseHud = await home.evaluate(() => !!document.querySelector('.hud-rise'));
    await sleep(1500);
    await home.screenshot({ path: join(out, 'home-rise-match.png') });
    return r;
  } finally {
    await homeCtx.close().catch(() => {});
  }
}
/**
 * Home on a phone, upright and on its side: a screenshot each and the mode tag (the mode PLAY plays, in the
 * card's top corner; it replaced the old TEAM DEATHMATCH row, 2026-12-07): a thumb's target (44 px), on the
 * screen, and clear of PLAY's middle, so a tap on one is never the other.
 */
async function phoneHome() {
  const out2 = [];
  for (const [w, hgt] of [[390, 844], [844, 390]]) {
    const ctxPhone = await browser.newContext({ viewport: { width: w, height: hgt }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    try {
      const p = await ctxPhone.newPage();
      p.on('pageerror', (e) => pageErrors.push(e.message));
      await p.goto(`http://127.0.0.1:${port}/?mute=1&quality=low`);
      await p.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu' && !!document.querySelector('[data-id="modes"]'), null, { timeout: 180000, polling: 250 });
      await sleep(2500);
      await p.screenshot({ path: join(out, `home-phone-${w}x${hgt}.png`) });
      const r = await p.evaluate(() => {
        const b = document.querySelector('[data-id="modes"]').getBoundingClientRect();
        const play = document.querySelector('[data-id="play"]').getBoundingClientRect();
        const onScreen = b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
        // The tag is a target of its own: PLAY's middle is never under it, and it never under PLAY's.
        const cx = play.left + play.width / 2;
        const cy = play.top + play.height / 2;
        const overPlay = cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
        return { w: Math.round(b.width), h: Math.round(b.height), onScreen, overPlay };
      });
      out2.push({ viewport: `${w}x${hgt}`, ...r, ok: r.h >= 44 && r.onScreen && !r.overPlay });
    } finally {
      await ctxPhone.close().catch(() => {});
    }
  }
  return out2;
}
const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.message));
try {
  if (!args.includes('--skip-home')) {
    summary.home = await homeEntry();
    summary.home.phones = await phoneHome();
    summary.home.ok = summary.home.mode === 'rise' && summary.home.matchMode === 'rise' && summary.home.isPublic === true && summary.home.riseHud && summary.home.phones.every((x) => x.ok);
    console.log(JSON.stringify({ home: summary.home }));
    if (args.includes('--home-only')) {
      writeFileSync(join(out, 'home.json'), JSON.stringify(summary.home, null, 2));
      if (!summary.home.ok) process.exitCode = 1;
      throw Object.assign(new Error('home only'), { homeOnly: true });
    }
  }
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
      localStorage.removeItem('unkneel.riseHintSeen');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=rise&bots=3&mute=1&quality=${quality}`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 250 });
  await page.waitForFunction(() => window.__bl.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 100 });
  await sleep(1500);
  await page.evaluate(`window.BUTTON_FIRE = ${BUTTON.FIRE}; window.RISE_SLOW = ${SLOW > 1};`);
  await page.evaluate(instrument);
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2);

  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  if (match.mode.id !== 'rise') throw new Error(`mode ${match.mode.id}, want rise`);
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  const bots = all().filter((p) => p.brain);
  const enemies = bots.filter((b) => b.state.team !== human.state.team);
  const friends = bots.filter((b) => b.state.team === human.state.team);
  if (enemies.length < 2 || friends.length < 1) throw new Error(`want two enemies and a friend: ${enemies.length} / ${friends.length}`);
  const puppets = new Map();
  for (const b of bots) {
    const p = puppet();
    b.brain = p.brain;
    puppets.set(b.id, Object.assign(p, { player: b }));
  }
  const [e1, e2] = enemies.map((b) => puppets.get(b.id));
  // Both enemies on the KR-7 (a bot's own loadout may be a shotgun, whose stray pellet in the head
  // would eliminate instead of drop).
  for (const b of [e1, e2]) {
    const st = b.player.state;
    st.weapons[0] = 'kr7';
    st.ammo[0] = 30;
    st.reserve[0] = 120;
    st.slot = 0;
    st.nextSlot = -1;
    st.switchTimer = 0;
  }
  const f1 = puppets.get(friends[0].id);
  // What the server did: down, finish, rise, kill, spawn (the truth the page's clips must agree with;
  // a spawn tells a respawn from a rise).
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev.type === 'down' || ev.type === 'rise' || ev.type === 'finish' || ev.type === 'kill' || ev.type === 'spawn') summary.server.push({ ...ev, at: Date.now(), phase: summary.phaseNow });
    emit(ev);
  };

  const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  /**
   * The stage: an open stretch of the test range, checked for sight lines both ways at standing and
   * kneeling heights (the player at PLAYER_AT; the spots below all in its open view toward +x).
   */
  const PLAYER_AT = { x: -16, z: -6 };
  /** Put a bot at (x, z) on the ground, facing `face` (radians, or 'player'). */
  function placeAt(b, x, z, face = 'player') {
    const h = human.state;
    const s = b.player.state;
    s.x = x;
    s.z = z;
    s.y = 0;
    s.vx = s.vy = s.vz = 0;
    s.spawnProt = 0;
    b.want.yaw = face === 'player' ? yawTo(h.x - s.x, h.z - s.z) : face;
    s.yaw = b.want.yaw;
  }
  /** The puppet aims at the player's chest (pitch from its own eye: standing or kneeling). */
  function aimAtPlayer(b) {
    const s = b.player.state;
    const h = human.state;
    const eye = s.downed || s.crouched ? 1.05 : 1.62;
    const chest = h.downed || h.crouched ? 0.75 : 1.2;
    b.want.yaw = yawTo(h.x - s.x, h.z - s.z);
    b.want.pitch = Math.atan2(h.y + chest - (s.y + eye), Math.hypot(h.x - s.x, h.z - s.z));
  }
  /** Out of the way, behind the player's back. */
  const park = (b) => placeAt(b, -21, 8 + b.player.id * 1.5, 0);
  /** The camera's subject: the aim-driver turns the player's view onto it (`fire`: and shoots it). */
  const waitFor = async (cond, ms, step = 50) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await sleep(step);
    return cond();
  };
  const setAim = (aim) => page.evaluate((a) => (window.__rc.aim = a), aim);
  const setSlot = (v) => page.evaluate((x) => (window.__rc.slot = x), v);

  // ---- the clip -----------------------------------------------------------------------------
  const cdp = await context.newCDPSession(page);
  const pics = [];
  cdp.on('Page.screencastFrame', (f) => {
    pics.push({ wall: f.metadata.timestamp * 1000, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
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
  const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });

  for (const b of bots) park(puppets.get(b.id));
  // The player on the stage (the server's state: the page's prediction takes it over).
  Object.assign(human.state, { x: PLAYER_AT.x, y: 0, z: PLAYER_AT.z, vx: 0, vy: 0, vz: 0, onGround: true, fallPeakY: 0 });
  human.state.pitch = 0;
  await sleep(800);

  await phase('dropped', async () => {
    // e1 in front, its rifle up, firing at the player's chest; the player is on its last 30 health
    // and looks at it.
    placeAt(e1, -9, -6.4);
    e1.want.slot = 0;
    aimAtPlayer(e1);
    await setAim({ id: e1.player.id, h: 1.3, fire: false });
    await sleep(1200);
    human.state.health = 30;
    human.state.spawnProt = 0;
    e1.want.buttons = BUTTON.FIRE | BUTTON.ADS;
    const t0 = Date.now();
    const keepAiming = setInterval(() => aimAtPlayer(e1), 30);
    await waitFor(() => human.state.downed || !human.state.alive, 4000, 10);
    clearInterval(keepAiming);
    e1.want.buttons = 0;
    // Held on the knees until the rise phase: on a loaded laptop the screenshots below have stalled long
    // enough for the player to bleed out before it (the bleed phase drops it afresh, with its own clock).
    if (human.state.downed) human.bleedAt = match.time + 30000;
    summary.checks.dropped = { downed: human.state.downed, alive: human.state.alive, ms: Date.now() - t0 };
    // On the knees: the camera has dropped, the grey and the arc are up, the sidearm comes up.
    await sleep(900);
    await shot('first-person-kneel');
    await sleep(500);
  });

  await phase('rise', async () => {
    // From the knees: the sidearm on e1's chest; e1 low enough that the first hit drops it.
    e1.player.state.health = 25;
    e1.player.state.spawnProt = 0;
    await setAim({ id: e1.player.id, h: 1.2, fire: true });
    await waitFor(() => !human.state.downed || !human.state.alive, 3500 * SLOW, 10);
    await setAim(null);
    // e1, dropped by the rise, is held on its knees for the finish phase: a slow screenshot on a loaded
    // laptop (one took 7 s) must not let it bleed out first and fail the finish.
    if (e1.player.state.downed) e1.player.bleedAt = match.time + 20000;
    // A rise is the server's rise of the player in this phase, or the rise's health on the same life:
    // never alive-and-standing, which a respawn after a bleed-out is too (riseVerdict.mjs).
    summary.checks.rise = { rose: roseInPhase(summary.server, human.id, 'rise', human.state), e1Downed: e1.player.state.downed, slot: human.state.slot, health: human.state.health };
    await sleep(250);
    await shot('rise-stamp');
    await sleep(1600);
  });

  await phase('finish', async () => {
    // e1 kneels in its grace (and held there: no bleed-out yet); then the risen player finishes it
    // with the primary.
    e1.player.bleedAt = match.time + 20000;
    await sleep(Math.max(0, RISE.GRACE * 1000 - 300));
    await setAim({ id: e1.player.id, h: 0.75, fire: true });
    await waitFor(() => !e1.player.state.alive, 3500 * SLOW, 10);
    await setAim(null);
    summary.checks.finish = { e1Dead: !e1.player.state.alive };
    await sleep(1500);
  });

  await phase('third', async () => {
    // A friend and an enemy dropped side by side in front of the camera: the third-person kneel.
    await waitFor(() => f1.player.state.alive && e2.player.state.alive, 6000);
    placeAt(f1, -12.8, -7, Math.PI);
    placeAt(e2, -12.6, -5.2, 'player');
    await setAim({ id: f1.player.id, h: 0.8, fire: false });
    f1.player.state.health = 100;
    e2.player.state.health = 100;
    await sleep(400);
    const hold = () => {
      for (const b of [f1, e2]) {
        if (b.player.state.downed) b.player.bleedAt = match.time + 60000;
      }
    };
    // The friend dropped by the enemy (standing: a drop from the knees would rise it), then the enemy
    // by the player (fabricated through the server's own damage).
    applyDamage(match, f1.player, e2.player.id, 200, 'kr7', ZONE.TORSO, f1.player.state.x, 1, f1.player.state.z, e2.player.state.x, 1.6, e2.player.state.z);
    applyDamage(match, e2.player, human.id, 200, 'kr7', ZONE.TORSO, e2.player.state.x, 1, e2.player.state.z, human.state.x, 1.6, human.state.z);
    hold();
    summary.checks.third = { friendDowned: f1.player.state.downed, enemyDowned: e2.player.state.downed, teams: [f1.player.state.team, e2.player.state.team] };
    await sleep(1400);
    await shot('third-person-kneel-near');
    // Side on and close, through the free camera: from the right of the pair, looking across them.
    const s = human.state;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const mid = { x: (f1.player.state.x + e2.player.state.x) / 2, z: (f1.player.state.z + e2.player.state.z) / 2 };
    await page.evaluate((p) => window.__bl.ctx.game.setFreeCamera(p), {
      x: mid.x - fz * 3.4 + fx * 0.6, y: s.y + 1.25, z: mid.z + fx * 3.4 + fz * 0.6, yaw: yawTo(fz * 3.4, -fx * 3.4), pitch: -0.1,
    });
    await sleep(900);
    await shot('third-person-kneel-side');
    await page.evaluate(() => window.__bl.ctx.game.setFreeCamera(null));
    // Far: the same two 21 m out (past the near level of detail at every quality but high and ultra).
    placeAt(f1, 5, -7, Math.PI);
    placeAt(e2, 5.2, -5.2, 'player');
    hold();
    await sleep(1400);
    await shot('third-person-kneel-far');
    placeAt(f1, -12.8, -7, Math.PI);
    placeAt(e2, -12.6, -5.2, 'player');
    await sleep(900);
    // And up again: both rise.
    for (const b of [f1, e2]) if (b.player.state.downed) risePlayer(match, b.player, 0);
    await sleep(1500);
    park(f1);
    park(e2);
    await sleep(300);
  });

  await phase('bleed', async () => {
    // e2 drops the player and holds its fire; nobody finishes: the bleed-out.
    await waitFor(() => e2.player.state.alive, 6000);
    placeAt(e2, -9, -6.4);
    e2.want.slot = 0;
    aimAtPlayer(e2);
    await setAim({ id: e2.player.id, h: 1.3, fire: false });
    await sleep(1200);
    human.state.health = 30;
    human.state.spawnProt = 0;
    e2.want.buttons = BUTTON.FIRE | BUTTON.ADS;
    const keepAiming = setInterval(() => aimAtPlayer(e2), 30);
    await waitFor(() => human.state.downed || !human.state.alive, 4000, 10);
    clearInterval(keepAiming);
    e2.want.buttons = 0;
    const downedAt = Date.now();
    summary.checks.bleed = { downed: human.state.downed };
    await sleep(1200);
    await shot('bleeding');
    await waitFor(() => !human.state.alive, RISE.BLEED_OUT * 1000 + 2000, 20);
    summary.checks.bleed.dead = !human.state.alive;
    summary.checks.bleed.ms = Date.now() - downedAt;
    await sleep(2200);
    await shot('bled-out');
  });

  await cdp.send('Page.stopScreencast').catch(() => {});
  const log = await page.evaluate(() => window.__rc.events);
  await page.evaluate(() => window.__bl.ctx.input.setOverride(null));
  summary.page = log;
  summary.pageErrors = pageErrors;
  const srv = summary.server;
  const has = (pred) => srv.some(pred);
  summary.verdict = {
    home: args.includes('--skip-home') || !!summary.home?.ok,
    dropped: has((e) => e.type === 'down' && e.id === human.id && e.phase === 'dropped'),
    rose: has((e) => e.type === 'rise' && e.id === human.id && e.phase === 'rise'),
    killFromKnees: has((e) => e.type === 'down' && e.by === human.id && e.phase === 'rise'),
    finished: has((e) => e.type === 'finish' && e.by === human.id && !e.bleed && e.phase === 'finish'),
    thirdPerson: !!summary.checks.third?.friendDowned && !!summary.checks.third?.enemyDowned,
    bledOut: has((e) => e.type === 'finish' && e.id === human.id && e.bleed && e.phase === 'bleed'),
    feedRise: log.some((e) => e.name === 'combat:rose' && e.local),
    feedFinish: log.some((e) => e.name === 'combat:kill' && e.finished && !e.bleed),
    feedBleed: log.some((e) => e.name === 'combat:kill' && e.bleed),
  };
  writeFileSync(join(out, 'events.json'), JSON.stringify({ marks, server: srv, page: log }, null, 2));

  // ---- the clips ----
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
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-crf', '20', mp4]);
    return mp4;
  };
  for (const m of marks) summary.phases[m.name] = { ms: m.to - m.from, clip: encode(pics.filter((p) => p.wall >= m.from && p.wall <= m.to), `clip-${m.name}`) };
  summary.clip = encode(pics, 'clip-all');
  rmSync(join(out, '_frames'), { recursive: true, force: true });
  summary.pictures = pics.length;
  delete summary.phaseNow;
  writeFileSync(join(out, 'summary.json'), JSON.stringify({ ...summary, page: undefined }, null, 2));
  console.log(JSON.stringify({ verdict: summary.verdict, checks: summary.checks, phases: summary.phases, pageErrors }, null, 2));
  if (Object.values(summary.verdict).some((v) => !v)) process.exitCode = 1;
} catch (err) {
  if (!err.homeOnly) throw err;
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await server.close();
}
