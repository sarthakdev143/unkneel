// Real-Chrome check of polish pass 2 (a second cold-eyes playtest's findings), on its own server in
// this process with the accounts on a fresh, temporary DATA_DIR (never port 3000: the live game; never
// 3100: the owner's preview; never the checkout's data/). Matches are ended, kills credited and the
// local player killed from here, through the server object this script owns (nothing a client can reach).
//   npx vite build && node tools/polish-2-check.mjs [--port 3164] [--headless] [--only debrief,lock,tags]
//     [--shots <dir>] [--label <prefix>] [--dist <dir>] [--chrome <chrome.exe>]
// - debrief: a brand-new guest's guided first match ended with 0 kills, then another's with 1 kill: the
//   Debrief's one line by result, and Home's Training line after it (never the same suggestion twice).
// - lock: the click that takes the mouse is never a shot. In the live round, from a released lock, with
//   CLICK TO PLAY up: a single click, a 600 ms hold, a second press 80 / 150 / 240 ms after the first, and
//   a click on the bare canvas (the prompt let through); at the match's first entry, after a respawn
//   (the Loadout board opened on the death card, a card picked) and after the Loadout board from Pause
//   (BACK). Each "no shot" is followed by a deliberate press 300 ms later that must fire (the control:
//   without it a click the round ignores would pass). Shots are the server's count.
// - tags: offline on Drydock, dummies placed: two teammates behind a wall straight ahead (the playtest's
//   "NYBRANDT"), two behind it off to the side, two in the open, an enemy behind the wall on the
//   crosshair, an enemy in the open on it. Per scene: the tags drawn (opacity >= 0.15), pairs whose
//   letters overlap on screen, tags over the crosshair (a 36 px circle), hostile tags drawn.
// Prints PASS / FAIL lines; exits 1 on a failure.
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { killPlayer } from '../server/scoring.js';
import { PHASE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3164));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = arg('shots', '');
const LABEL = arg('label', 'p2');
const DIST = resolve(arg('dist', resolve(ROOT, 'dist')));
const ONLY = new Set(String(arg('only', 'debrief,lock,tags')).split(','));
const HEADED = !process.argv.includes('--headless');
const executablePath = arg('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const VIEW = { width: 1366, height: 768 };

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-polish2-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await startServer({ port: PORT, distDir: DIST, quiet: true, accounts, host: '127.0.0.1' });
const rooms = server.rooms;
const browser = await chromium.launch({
  executablePath,
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), '--use-angle=d3d11', '--enable-gpu', '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const errors = [];

async function openPage(label, query = '?mute=1&quality=low') {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/${query}`);
  return page;
}
async function toHome(page) {
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: 60000 });
  await page.waitForFunction(() => !!window.__unkneel.ctx.game?.getProfile?.(), null, { timeout: 30000 }).catch(() => {});
}
const waitState = (page, list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout, polling: 100 });
const roomOf = (page) => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
const shot = async (page, name) => SHOTS && page.screenshot({ path: resolve(SHOTS, `${LABEL}-${name}.png`) });
async function press(page, sel) {
  const box = await page.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
  if (!box) throw new Error(`nothing to press: ${sel}`);
  await page.mouse.click(box.x, box.y);
}
/** PLAY on Home (a real click), then wait for the round to go live. */
async function playToLive(page) {
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 30000 });
  await press(page, '[data-id="play"]');
  await waitState(page, ['preround', 'live']);
  const code = await roomOf(page);
  for (let i = 0; i < 600; i++) {
    if (rooms.get(code)?.match?.phase === PHASE.LIVE) break;
    await sleep(100);
  }
  await waitState(page, ['live'], 60000);
  return code;
}
async function me(page) {
  const code = await roomOf(page);
  const room = rooms.get(code);
  const id = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId());
  return { room, match: room?.match, mp: room?.match?.players.get(id) };
}

try {
  // ------------------------------------------------------------ debrief ---
  if (ONLY.has('debrief')) {
    for (const kills of [0, 1]) {
      const page = await openPage(`debrief-${kills}`);
      await toHome(page);
      const code = await playToLive(page);
      const { match, mp } = await me(page);
      check(`debrief ${kills}: the first PLAY is the guided match`, !!match?.guided);
      await sleep(1500);
      // Kills credited, then the match ended by its clock with time enough behind it to count.
      mp.score.kills = kills;
      match.liveStartedAt -= 130000;
      for (const p of match.players.values()) p.joinedAt -= 130000;
      endMatchNow(match, 50);
      await waitState(page, ['postmatch'], 30000);
      await page.waitForFunction(() => !!window.__unkneel.ctx.game.getProgress?.(), null, { timeout: 15000 }).catch(() => {});
      await sleep(3200);
      const line = await page.evaluate(() => {
        const el = document.querySelector('.sh-post__ready');
        if (!el || el.hidden) return { text: '', lines: 0 };
        const r = el.getBoundingClientRect();
        return { text: el.textContent, lines: Math.round(r.height / parseFloat(getComputedStyle(el).lineHeight || '16')) };
      });
      const shown = await page.evaluate(() => window.__unkneel.ctx.game.getResult().rows.find((r) => r.id === window.__unkneel.ctx.game.getLocalId())?.kills ?? -1);
      await shot(page, `debrief-${kills}kill`);
      check(`debrief ${kills}: the result says ${kills} kill(s)`, shown === kills, `${shown}`);
      if (kills === 0) check('debrief 0 kills: one honest line, naming Training', /^Next match has other players/.test(line.text) && /Training/.test(line.text), line.text);
      else check('debrief 1 kill: "You\'re ready. Matches now include other players."', line.text === "You're ready. Matches now include other players.", line.text);
      check(`debrief ${kills}: the line fits on one line`, line.lines === 1, `${line.lines}`);
      await press(page, '.sh-post__leave');
      await waitState(page, ['menu'], 20000);
      await sleep(1200);
      const hint = await page.evaluate(() => {
        const el = document.querySelector('.sh-home__hint');
        return el && !el.classList.contains('is-hidden') ? el.textContent : '';
      });
      await shot(page, `home-after-${kills}kill`);
      if (kills === 0) check('Home after 0 kills: no second Training suggestion (the Debrief made it)', hint === '', hint);
      else check('Home after 1 kill: the Training line, once', /Training/.test(hint), hint);
      void code;
      await page.context().close();
    }
  }

  // --------------------------------------------------------------- lock ---
  if (ONLY.has('lock')) {
    const page = await openPage('lock');
    await toHome(page);
    await playToLive(page);
    const C = { x: VIEW.width / 2, y: VIEW.height / 2 };
    const shots = async () => (await me(page)).mp.shots;
    const locked = () => page.evaluate(() => !!document.pointerLockElement);
    const pillOn = () => page.evaluate(() => !!document.querySelector('.hud-resume')?.classList.contains('is-on'));
    const pillText = () => page.evaluate(() => document.querySelector('.hud-resume__text')?.textContent || '');
    const waitPill = async () => {
      for (let i = 0; i < 60; i++) {
        if ((await pillOn()) && !(await locked())) return true;
        await sleep(100);
      }
      return false;
    };
    const panel = () => page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.() || null);
    /** The lock goes (the game's own release: no browser cooldown); a lost lock opens the Pause, as Esc does. */
    const toPause = async () => {
      await page.evaluate(() => window.__unkneel.ctx.input.exitPointerLock());
      await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'pause', null, { timeout: 5000 });
      await sleep(500);
    };
    /** ...and the Pause closed without a click (closed from here): CLICK TO RESUME over the match. */
    const release = async () => {
      await toPause();
      await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
      return waitPill();
    };
    const reload = async () => {
      await page.keyboard.press('KeyR');
      await sleep(2600);
    };
    /** After a press that must not fire: a deliberate one 300 ms later must (the control). */
    const control = async (label) => {
      await sleep(300);
      const s0 = await shots();
      await page.mouse.down();
      await sleep(140);
      await page.mouse.up();
      await sleep(450);
      const s1 = await shots();
      check(`  ${label}: control, a press 300 ms later fires`, s1 > s0, `${s0} -> ${s1}`);
    };
    const act = async (how, at = C) => {
      if (how === 'click') await page.mouse.click(at.x, at.y);
      else if (how === 'hold') {
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await sleep(600);
        await page.mouse.up();
      } else if (how.startsWith('double')) {
        const gap = Number(how.slice(6));
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await sleep(40);
        await page.mouse.up();
        await sleep(gap - 40);
        await page.mouse.down();
        await sleep(40);
        await page.mouse.up();
      } else if (how === 'canvas') {
        // The prompt lets the click through to the canvas (the path the playfield's own handler takes).
        await page.evaluate(() => { document.querySelector('.hud-resume').style.pointerEvents = 'none'; });
        await page.mouse.click(C.x, C.y);
        await page.evaluate(() => { document.querySelector('.hud-resume').style.pointerEvents = ''; });
      }
    };
    const trial = async (label, how) => {
      const ready = await waitPill();
      const text = await pillText();
      const s0 = await shots();
      await act(how);
      await sleep(500);
      const ok = await locked();
      const s1 = await shots();
      check(`lock ${label} (${how}): the click took the mouse and fired nothing`, ready && ok && s1 === s0, `prompt "${text}", locked ${ok}, shots ${s0} -> ${s1}`);
      if (ok) await control(label);
    };
    /** The Pause's RESUME pressed with the mouse (the playtest's own path back in). */
    const resumeTrial = async (how) => {
      await toPause();
      const at = await page.evaluate(() => {
        const r = document.querySelector('.sh-pause__item').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const s0 = await shots();
      await act(how, at);
      await sleep(900);
      const ok = await locked();
      const s1 = await shots();
      check(`lock RESUME (${how}): took the mouse and fired nothing`, ok && s1 === s0 && (await panel()) === null, `locked ${ok}, shots ${s0} -> ${s1}`);
      if (ok) await control(`RESUME ${how}`);
    };

    await sleep(600);
    await shot(page, 'lock-first-entry');
    await trial('first entry', 'click');
    let n = 0;
    for (const how of ['hold', 'double80', 'double150', 'double240', 'canvas', 'click']) {
      if (++n % 3 === 0) await reload();
      await release();
      await trial('released', how);
    }
    await reload();
    for (const how of ['click', 'double80', 'double150', 'hold']) await resumeTrial(how);
    await reload();

    // After a respawn: dead, the Loadout board from the death card, a card picked (it closes the board
    // and asks for the mouse: that click is no shot either), then the next life.
    {
      const { match, mp } = await me(page);
      const bot = [...match.players.values()].find((p) => p.room.isBot && p.room.team !== mp.room.team);
      const s0 = mp.shots;
      killPlayer(match, mp, bot.id, 'kr7', false, mp.state.x, mp.state.y, mp.state.z);
      await page.waitForFunction(() => !window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: 10000 });
      await sleep(1200);
      await page.keyboard.press('KeyL');
      await sleep(900);
      if ((await page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.())) !== 'loadout') await press(page, '.hud-death__loadout');
      await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'loadout', null, { timeout: 5000 });
      await sleep(700);
      await shot(page, 'lock-death-loadout');
      // A primary card that is not the one in use: picking it closes the board while dead.
      await press(page, '.sh-card--primary:not([aria-pressed="true"])');
      await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: 20000 });
      await sleep(700);
      const s1 = (await me(page)).mp.shots;
      check('lock after respawn: the card click that closed the board fired nothing', s1 === s0, `${s0} -> ${s1}`);
      if (await locked()) {
        note('(the card click took the mouse back: released to try CLICK TO PLAY in the new life)');
        await control('after respawn, card click');
        await release();
      }
      await shot(page, 'lock-after-respawn');
      await trial('after respawn', 'click');
    }
    await reload();

    // After the Loadout board from Pause, alive: BACK closes it and asks for the mouse.
    {
      await page.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
      await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'pause', null, { timeout: 5000 });
      await sleep(400);
      await press(page, '.sh-pause__item:nth-child(2)');
      await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'loadout', null, { timeout: 5000 });
      await sleep(700);
      const s0 = await shots();
      await press(page, '.sh-arsenal__back');
      await sleep(900);
      const s1 = await shots();
      const panel = await page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.());
      check('lock after the Loadout board: BACK fired nothing', s1 === s0, `${s0} -> ${s1}, panel ${panel}`);
      if (panel === 'pause') {
        // BACK goes back to the Pause: RESUME (a click) takes the mouse.
        const r0 = await shots();
        await press(page, '.sh-pause__item:nth-child(1)');
        await sleep(900);
        const r1 = await shots();
        check('  ...and RESUME fired nothing', r1 === r0, `${r0} -> ${r1}, locked ${await locked()}`);
      }
      if (await locked()) {
        await control('after the Loadout board');
        await release();
      }
      await shot(page, 'lock-after-loadout');
      await trial('after the Loadout board', 'click');
    }
    await page.context().close();
  }

  // --------------------------------------------------------------- tags ---
  if (ONLY.has('tags')) {
    const page = await openPage('tags', '?offline=1&map=drydock&dummies=8&mute=1&quality=medium');
    await page.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx.game.getLocalView()?.alive, null, { timeout: 240000, polling: 500 });
    await sleep(2000);
    // Hide the practice HUD's clutter? No: the tags are judged with the HUD as a player sees it.
    const scenes = [
      // [name, camera [x, z, yawDeg], teammates [[x, z]...], enemies [[x, z]...]]
      ['wall-ahead', [-44, 2.9, -90], [[-37, 2.6], [-29, 3.3]], []],
      ['wall-side', [-44, 2.9, -90], [[-36.5, 5.6], [-30.8, 7.7]], []],
      ['open', [-36, -27.5, -90], [[-30, -25.5], [-22, -23]], []],
      ['enemy-behind-wall', [-44, 2.9, -90], [], [[-36.8, 2.9]]],
      ['enemy-open', [-36, -27.5, -90], [], [[-32.5, -27.5]]],
    ];
    for (const [name, cam, mates, foes] of scenes) {
      const m = await page.evaluate(async ({ cam, mates, foes }) => {
        const ctx = window.__unkneel.ctx;
        const views = ctx.game.getRemotePlayers();
        const friends = views.filter((v) => !v.enemy);
        const enemies = views.filter((v) => v.enemy);
        // Everyone not in the scene stands behind the camera, out of the picture.
        const park = (v, i) => { v.x = cam[0] - 9 - i; v.y = 0; v.z = cam[1]; };
        friends.forEach((v, i) => (i < mates.length ? Object.assign(v, { x: mates[i][0], y: 0, z: mates[i][1] }) : park(v, i)));
        enemies.forEach((v, i) => (i < foes.length ? Object.assign(v, { x: foes[i][0], y: 0, z: foes[i][1] }) : park(v, i + 4)));
        ctx.game.teleport(cam[0], 0, cam[1], (cam[2] * Math.PI) / 180, 0);
        await new Promise((r) => setTimeout(r, 1500));
        // The tags as drawn: each sprite's letters (its texture's opaque box) projected to the screen.
        const camera = ctx.engine.camera;
        const W = window.innerWidth;
        const H = window.innerHeight;
        const boxes = new Map();
        const boxOf = (tex) => {
          if (boxes.has(tex)) return boxes.get(tex);
          const img = tex.image;
          const g = img.getContext('2d');
          const data = g.getImageData(0, 0, img.width, img.height).data;
          let x0 = img.width, x1 = 0, y0 = img.height, y1 = 0;
          for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
            if (data[(y * img.width + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          }
          const b = { u0: x0 / img.width, u1: x1 / img.width, v0: y0 / img.height, v1: y1 / img.height };
          boxes.set(tex, b);
          return b;
        };
        const tags = [];
        ctx.engine.scene.traverse((o) => {
          if (!o.isSprite || o.name !== 'name-tag' || !o.visible || !(o.material.opacity > 0.02) || !o.material.map) return;
          const a = o.position.clone().project(camera);
          if (a.z > 1) return;
          const top = o.position.clone();
          top.y += o.scale.y;
          const t = top.project(camera);
          const sx = ((a.x + 1) / 2) * W;
          const sy = ((1 - a.y) / 2) * H;
          const hpx = sy - ((1 - t.y) / 2) * H;
          const wpx = (hpx * o.scale.x) / o.scale.y;
          const b = boxOf(o.material.map);
          tags.push({
            friendly: !o.material.depthTest, opacity: o.material.opacity,
            x0: sx - wpx / 2 + b.u0 * wpx, x1: sx - wpx / 2 + b.u1 * wpx, y0: sy - hpx + b.v0 * hpx, y1: sy - hpx + b.v1 * hpx, h: hpx,
          });
        });
        const shown = tags.filter((t) => t.opacity >= 0.15);
        let overlaps = 0;
        for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
          const a = shown[i];
          const b = shown[j];
          if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) overlaps++;
        }
        const cx = W / 2;
        const cy = H / 2;
        const R = 36;
        const overCross = shown.filter((t) => {
          const dx = Math.max(t.x0 - cx, 0, cx - t.x1);
          const dy = Math.max(t.y0 - cy, 0, cy - t.y1);
          return dx * dx + dy * dy < R * R;
        }).length;
        const target = ctx.game.getCrosshairTarget();
        return {
          drawn: shown.length, friendly: shown.filter((t) => t.friendly).length, hostile: shown.filter((t) => !t.friendly).length, overlaps, overCross,
          target: target ? { id: target.id, enemy: target.enemy } : null,
          tags: tags.map((t) => `${t.friendly ? 'F' : 'H'} a${t.opacity.toFixed(2)} h${t.h.toFixed(0)} [${t.x0.toFixed(0)},${t.y0.toFixed(0)}]`).join(' '),
        };
      }, { cam, mates, foes });
      await shot(page, `tags-${name}`);
      note(`${name}: ${JSON.stringify(m)}`);
      if (name === 'enemy-behind-wall') check('tags enemy behind a wall on the crosshair: no hostile tag, not a target', m.hostile === 0 && !m.target, JSON.stringify(m.target));
      else if (name === 'enemy-open') check('tags enemy in the open on the crosshair: its tag shows', m.hostile === 1 && !!m.target?.enemy, `${m.hostile}`);
      else {
        check(`tags ${name}: no two tags' letters overlap`, m.overlaps === 0, `${m.overlaps} of ${m.drawn}`);
        check(`tags ${name}: no tag over the crosshair`, m.overCross === 0, `${m.overCross}`);
        // Straight ahead both stand behind the crosshair: their tags step aside; off to the side one is named.
        if (name !== 'wall-ahead') check(`tags ${name}: a teammate is still named`, m.friendly >= 1, `${m.friendly}`);
      }
    }
    await page.context().close();
  }
} catch (err) {
  console.error(err);
  results.push(false);
} finally {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close().catch(() => {});
  await server.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // a file still held open: the OS cleans the temp folder
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed${SHOTS ? `; screenshots in ${SHOTS}` : ''}`);
process.exit(failed ? 1 : 0);
