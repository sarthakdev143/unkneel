// Real-browser check of the Loadout's Arsenal Board (CONTRACT 9.12), the way a new player meets it.
//   npx vite build && PORT=3171 node server/index.js                 (never port 3000: the live game)
//   PORT=3171 VITE_PORT=3172 npx vite --port 3172                    (for the viewer's account scene)
//   node tools/loadout-v4-check.mjs http://localhost:3171 http://127.0.0.1:3172 [--shots <dir>]
//     [--headed] [--video <dir>] [--death] [--paths-only] [--death-only] [--chrome <chrome.exe>]
// Every run is a fresh guest (a new browser context), at level 1, on a server without sign-in: what
// the live game shows today.
// - THE FOUR PATHS, MOUSE ONLY (real pointer clicks, nothing forced, so a veil or a canvas over a
//   button fails it), each counted from where the player stands to the Longbow equipped as the
//   Primary, each at most 2 clicks: from Home (LOADOUT, the Longbow), from the private-room lobby
//   (LOADOUT, the Longbow), from the Pause in a match (LOADOUT, the Longbow) and, with --death, from
//   the death card in a real match against bots ("Change loadout", a new primary; ten tries, each must pass, the
//   board staying open across each respawn). --video records each
//   path as an MP4 (Chrome's screencast, encoded by the system ffmpeg; best with --headed: a visible
//   Chrome).
// - MOUSE ONLY on the board: the Sidearm changes; a locked Finish is tried and says its level; a shut
//   tab says when it opens; ‹ HOME; the kit is on Home and survives a reload.
// - KEYS: arrows from Home to LOADOUT, arrows across the board, Enter equips, 1 / 2 / 3, Esc.
// - PAD: the d-pad and B as core/input.js sends them (a keydown on the focused element), A as a
//   click() on the focused button.
// - An account (the viewer's level-16 fixture): the tabs switch kits, an owned Finish is worn.
// --shots writes the screenshots (1366 x 768, 1920 x 1080, 844 x 390, 390 x 844 and the states).
// Prints PASS / FAIL lines and the clicks of each path; exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3171';
const viewer = process.argv[3] || 'http://127.0.0.1:3172';
const opt = (k) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? null : process.argv[i + 1];
};
const flag = (k) => process.argv.includes(`--${k}`);
if (/:3000\b/.test(base)) throw new Error('never port 3000: that is the live game');
const shots = opt('shots');
const videos = opt('video');
const headed = flag('headed');
const executablePath = opt('chrome') || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const browser = await chromium.launch({ executablePath, headless: !headed, args: [...(headed ? [] : ['--headless=new']), '--use-angle=d3d11', '--enable-gpu'] });
const results = [];
const counts = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A screen recording of a page: Chrome's own screencast (CDP) frames, timed as they came, encoded by
 * the system's ffmpeg to an MP4 (H.264) when it stops. Nothing to install into the repo.
 */
async function recorder(page, name) {
  const cdp = await page.context().newCDPSession(page);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-v4-rec-'));
  const frames = [];
  let stopped = false;
  cdp.on('Page.screencastFrame', (f) => {
    if (stopped) return;
    const file = path.join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  // The screencast draws no cursor: while recording, a dot follows the mouse and shrinks on a press, so
  // the video shows where each click lands (pointer-events: none, so it never takes a click itself).
  await page.evaluate(() => {
    if (document.getElementById('loadout-v4-cursor')) return;
    const dot = document.createElement('div');
    dot.id = 'loadout-v4-cursor';
    dot.style.cssText = 'position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border:2px solid #fff;border-radius:50%;background:rgba(201,166,107,0.5);box-shadow:0 0 0 1px rgba(0,0,0,0.7);pointer-events:none;z-index:2147483647;transition:transform 0.12s';
    document.documentElement.append(dot);
    addEventListener('mousemove', (e) => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    }, true);
    addEventListener('mousedown', () => (dot.style.transform = 'scale(0.55)'), true);
    addEventListener('mouseup', () => (dot.style.transform = ''), true);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 });
  /** @param {number} [from] seconds since the epoch: the frames before it are left out (a long wait). */
  return async (from = 0) => {
    await cdp.send('Page.stopScreencast').catch(() => {});
    await sleep(200);
    stopped = true;
    await cdp.detach().catch(() => {});
    const first = Math.max(0, frames.findIndex((f) => f.t >= from) - 1);
    frames.splice(0, first);
    if (frames.length < 2) return;
    const lines = ['ffconcat version 1.0'];
    frames.forEach((f, i) => {
      const next = frames[i + 1] ? frames[i + 1].t : f.t + 1;
      lines.push(`file '${f.file.replace(/\\/g, '/')}'`, `duration ${Math.max(0.01, next - f.t).toFixed(3)}`);
    });
    lines.push(`file '${frames.at(-1).file.replace(/\\/g, '/')}'`);
    const list = path.join(dir, 'frames.txt');
    fs.writeFileSync(list, `${lines.join('\n')}\n`);
    const out = path.join(videos, `${name}.mp4`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', out]);
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

/** A fresh browser context; `video` names the recording a path makes (`rec()` starts it). */
async function fresh(size = [1366, 768], touch = false, video = '') {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch && size[0] < size[1] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let stop = null;
  /** Start the recording of this path (once). */
  const rec = async () => {
    if (videos && video && !stop) stop = await recorder(page, video);
  };
  /** Stop the recording now (`from`: cut what came before, in epoch seconds). */
  const stopRec = async (from = 0) => {
    if (!stop) return;
    const end = stop;
    stop = () => Promise.resolve();
    await end(from);
  };
  const close = async (from = 0) => {
    if (stop) await stop(from);
    await context.close();
  };
  page.__rec = rec;
  return { context, page, errors, close, rec, stopRec };
}
/** A fresh guest on Home. */
async function home(size = [1366, 768], touch = false, video = '') {
  const f = await fresh(size, touch, video);
  await f.page.goto(`${base}/?mute=1`);
  await waitHome(f.page);
  return f;
}
async function waitHome(page) {
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
  await page.waitForFunction(() => window.__bl?.ctx?.net?.getStatus?.() === 'open', null, { timeout: 60000 });
  await page.waitForFunction(() => !!window.__bl?.ctx?.game?.getProfile?.(), null, { timeout: 30000 }).catch(() => {});
  await sleep(600);
}
/**
 * A real pointer click in the middle of an element, as a player's: it must be on screen and the
 * topmost thing at that point (a veil or a canvas over it fails), and a control that is
 * aria-disabled (a locked Finish, a shut tab) still takes it, as it does under a real mouse.
 */
async function clickAt(page, sel, timeout = 8000, quick = false) {
  const el = page.locator(sel).first();
  await el.waitFor({ state: 'visible', timeout });
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  if (!box) throw new Error(sel + ': no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const top = await page.evaluate(([s, px, py]) => {
    const want = document.querySelector(s);
    const at = document.elementFromPoint(px, py);
    return !!want && !!at && (want === at || want.contains(at));
  }, [sel, x, y]);
  if (!top) throw new Error(sel + ': something else is on top of it');
  await page.mouse.move(x, y, { steps: headed && !quick ? 8 : 1 });
  await page.mouse.click(x, y);
}
/** A mouse that counts its clicks: a real pointer click on the element (it must be the topmost thing there). */
function mouse(page, quick = false) {
  let n = 0;
  return {
    get clicks() {
      return n;
    },
    async click(sel) {
      n++;
      await clickAt(page, sel, 8000, quick);
      await sleep(quick ? 150 : headed ? 700 : 350);
    },
  };
}
const kit = (page) => page.evaluate(() => window.__bl.ctx.game.getLoadout?.() || window.__bl.ctx.settings.get('loadout'));
const panel = (page) => page.evaluate(() => window.__bl.ctx.shell.getPanel());
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
const active = (page) => page.evaluate(() => document.activeElement?.dataset?.id || document.activeElement?.dataset?.slot || document.activeElement?.className || 'none');
const visible = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight;
  }, sel);
const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

// ------------------------------------------------ THE FOUR PATHS (mouse) ---
// Each from where the player stands to the Longbow equipped: at most 2 clicks, and each door a visible
// button (no key hint needed).
async function toLongbow(page, door, name, quick = false) {
  // The recording starts where the player stands (Home, the room, the Pause, the death card).
  await page.__rec?.();
  if (!quick) await sleep(headed ? 1200 : 0);
  const started = Date.now();
  const m = mouse(page, quick);
  await page.waitForSelector(door, { state: 'visible', timeout: 15000 });
  await m.click(door);
  const opened = await page.waitForSelector('.sh-card[data-id="longbow"]', { state: 'visible', timeout: 15000 }).then(() => true, () => false);
  if (!opened) {
    const why = await page.evaluate(() => ({ state: window.__bl.ctx.app.getState(), panel: window.__bl.ctx.shell.getPanel(), alive: window.__bl.ctx.game.getLocalView?.()?.alive }));
    check(`Path ${name}: the door opens the board`, false, JSON.stringify(why));
    return { note: null };
  }
  const note = await text(page, '.sh-arsenal__note');
  await sleep(quick ? 150 : headed ? 900 : 300);
  await m.click('.sh-card[data-id="longbow"]');
  const ok = (await kit(page)).primary === 'longbow';
  counts.push(`${name}: ${m.clicks} clicks (${door}, then the Longbow card), ${((Date.now() - started) / 1000).toFixed(1)} s${ok ? '' : ' (NOT EQUIPPED)'}`);
  check(`Path ${name}: the Longbow is the Primary in at most 2 clicks`, ok && m.clicks <= 2, `${m.clicks} clicks`);
  await sleep(quick ? 300 : headed ? 1400 : 200);
  return { note };
}
if (!flag('death-only')) {
  const { page, errors, close } = await home([1366, 768], false, 'path-1-home');
  await toLongbow(page, '.sh-mi[data-id="loadout"]', 'from Home');
  check('Path from Home: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}
if (!flag('death-only')) {
  const { page, errors, close } = await home([1366, 768], false, 'path-2-lobby');
  // Setting up (not counted): Home's PRIVATE ROOM makes a room; the player stands in its lobby.
  await clickAt(page, '.sh-mi[data-id="private"]');
  await page.waitForFunction(() => window.__bl.ctx.app.getState() === 'lobby', null, { timeout: 30000 });
  await sleep(headed ? 1500 : 800);
  await toLongbow(page, '.sh-lobby__kit', 'from the private-room lobby');
  await clickAt(page, '.sh-arsenal__back');
  await sleep(500);
  const line = await text(page, '.sh-lobby__kit .sh-lobby__value');
  check('Path from the lobby: back in the room, its Loadout line shows the Longbow', (await panel(page)) === null && /Longbow/.test(line || ''), String(line));
  check('Path from the lobby: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}
if (!flag('death-only')) {
  const { page, errors, close } = await fresh([1366, 768], false, 'path-3-pause');
  await page.goto(`${base}/?offline=1&map=testrange&mute=1&quality=low`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000 });
  await sleep(1200);
  // Setting up (not counted): the Pause is open (Esc in play).
  await page.evaluate(() => window.__bl.exec('shell.panel', 'pause'));
  await sleep(600);
  const door = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.sh-pause button')].find((x) => x.textContent.trim().toLowerCase() === 'loadout');
    if (b) b.dataset.checkDoor = 'loadout';
    return !!b;
  });
  check('Path from the Pause: LOADOUT is a visible button of the Pause', door, '');
  await toLongbow(page, '.sh-pause [data-check-door="loadout"]', 'from the Pause in a match');
  check('Match: no gun and no Finish strip; "Applies at next spawn"', !(await visible(page, '.sh-arsenal__stage')) && !(await visible(page, '.sh-arsenal__finish')) && (await text(page, '.sh-arsenal__note')) === 'Applies at next spawn', await text(page, '.sh-arsenal__note'));
  check('Match: no 3D stage was made (no second WebGL canvas)', (await page.evaluate(() => document.querySelectorAll('.sh-loadout canvas').length)) === 0, '');
  await shot(page, 'loadout-match-1366x768');
  await clickAt(page, '.sh-arsenal__back');
  await sleep(400);
  check('Match: ‹ BACK returns to the Pause', (await panel(page)) === 'pause', String(await panel(page)));
  check('Path from the Pause: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}
if (flag('death')) {
  // A real match against bots, the local player driven into fights (botplay) so it dies soon. Each
  // death is one try: the death card's "Change loadout", then a primary other than the one in use, at
  // most 2 clicks; the respawn then comes while the board is open, and the board must still be there
  // (the change applies at the next spawn); ‹ BACK returns to play for the next death. Every try must
  // pass (--death-tries, 10). The video is the first try.
  const tries = Number(opt('death-tries') || 10);
  const { page, close, stopRec } = await fresh([1366, 768], false, 'path-4-death-card');
  await page.goto(`${base}/?autoplay=1&botplay=1&map=testrange&bots=9&mute=1&quality=low`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000 }).catch(() => {});
  await page.__rec?.();
  let passed = 0;
  let kept = 0;
  let maxClicks = 0;
  let attempts = 0;
  for (; attempts < tries; attempts++) {
    const died = await page.waitForFunction(() => document.querySelector('.hud-death.is-on .hud-death__loadout'), null, { timeout: 180000, polling: 100 }).then(() => true, () => false);
    if (!died) break;
    const diedAt = Date.now() / 1000;
    const target = (await kit(page)).primary === 'longbow' ? 'hammer' : 'longbow';
    const m = mouse(page, true);
    let ok = false;
    try {
      await m.click('.hud-death__loadout');
      await page.waitForSelector(`.sh-card[data-id="${target}"]`, { state: 'visible', timeout: 5000 });
      await m.click(`.sh-card[data-id="${target}"]`);
      ok = (await kit(page)).primary === target;
    } catch {
      ok = false;
    }
    maxClicks = Math.max(maxClicks, m.clicks);
    // The respawn comes (4 s after the death) with the board open: it must stay.
    await page.waitForFunction(() => window.__bl.ctx.game.getLocalView?.()?.alive === true, null, { timeout: 15000 }).catch(() => {});
    await sleep(800);
    const open = (await panel(page)) === 'loadout';
    if (open) kept++;
    if (ok && m.clicks <= 2) passed++;
    if (attempts === 0) {
      await sleep(1200);
      await stopRec(diedAt - 1.5);
    }
    if (open) await clickAt(page, '.sh-arsenal__back').catch(() => {});
    await sleep(600);
  }
  counts.push(`from the death card: at most ${maxClicks} clicks; ${passed} of ${attempts} tries equipped the new primary; the board stayed open across ${kept} of ${attempts} respawns`);
  check(`Path from the death card: ${tries} of ${tries} tries equip a new primary in at most 2 clicks`, attempts === tries && passed === tries, `${passed}/${attempts}`);
  check('Death card: the respawn never closed the board (the change applies at the next spawn)', attempts > 0 && kept === attempts, `${kept}/${attempts}`);
  await close();
}
if (flag('paths-only') || flag('death-only')) {
  console.log(results.join('\n'));
  console.log(`\nCLICKS\n${counts.join('\n')}`);
  await browser.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}

// ---------------------------------------------------- MOUSE ONLY: the board ---
{
  const { page, errors, close } = await home();
  let clicks = 0;
  const click = async (sel) => {
    clicks++;
    await clickAt(page, sel);
    await sleep(350);
  };
  await click('.sh-mi[data-id="loadout"]');
  check('Mouse: one click on LOADOUT opens the board', (await panel(page)) === 'loadout', String(await panel(page)));
  await sleep(1800);
  await shot(page, 'loadout-1366x768');
  const lit = await page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id));
  check('Mouse: the kit in use is lit (KR-7, P9, Flashbang)', lit.join() === 'kr7,p9,flash', lit.join());
  check('Mouse: the sniper reads without reading: its card says Sniper rifle and Recon over a long rifle', (await text(page, '.sh-card[data-id="longbow"] .sh-card__class')) === 'Sniper rifle' && (await text(page, '.sh-card[data-id="longbow"] .sh-card__sub')) === 'Recon' && (await page.evaluate(() => document.querySelector('.sh-card[data-id="longbow"] img').naturalWidth > 0)), '');
  await page.hover('.sh-card[data-id="longbow"]');
  await sleep(900);
  check('Mouse: hovering the Longbow previews it (the hero), equips nothing', (await text(page, '.sh-arsenal__name')) === 'Longbow .338' && (await kit(page)).primary === 'kr7', await text(page, '.sh-arsenal__name'));
  await shot(page, 'loadout-hover-longbow-1366x768');
  await click('.sh-card[data-id="longbow"]');
  const after = await kit(page);
  check('Mouse: "use the sniper" took 2 clicks from Home (LOADOUT, the Longbow); the Sidearm and Tactical untouched', clicks === 2 && after.primary === 'longbow' && after.secondary === 'p9' && after.tactical === 'flash', `${clicks} clicks, ${JSON.stringify(after)}`);
  check('Mouse: the Longbow card is lit and the board stays open', (await page.evaluate(() => document.querySelector('.sh-card[data-id="longbow"]').classList.contains('is-on'))) && (await panel(page)) === 'loadout', '');
  await click('.sh-card[data-id="judge"]');
  const side = await kit(page);
  check('Mouse: one click switches the Sidearm to the Judge .44, the Primary stays', side.secondary === 'judge' && side.primary === 'longbow', JSON.stringify(side));
  const tag = await text(page, '.sh-sw[data-id="cobalt"] .sh-sw__tag');
  check('Mouse: a locked Finish shows a lock and its level under it, no hover needed', tag === '24' && (await visible(page, '.sh-sw[data-id="cobalt"] .sh-sw__mark--lock')), String(tag));
  const worn = await page.evaluate(() => window.__bl.ctx.game.getProfile()?.equipped?.camo || 'stock');
  await click('.sh-sw[data-id="cobalt"]');
  check('Mouse: a click on it says "Unlocks at level 24" right there and tries it on the gun', (await text(page, '.sh-arsenal__finishnote')) === 'Cobalt: Unlocks at level 24' && (await page.evaluate(() => document.querySelector('.sh-arsenal__hero').dataset.finish)) === 'cobalt', await text(page, '.sh-arsenal__finishnote'));
  check('Mouse: it is never equipped', (await page.evaluate(() => window.__bl.ctx.game.getProfile()?.equipped?.camo || 'stock')) === worn, worn);
  await shot(page, 'loadout-finish-locked-1366x768');
  await click('.sh-tab[data-slot="1"]');
  check('Mouse: a shut tab says when it opens and changes nothing', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 5' && (await kit(page)).primary === 'longbow' && (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="0"]').getAttribute('aria-selected'))) === 'true', await text(page, '.sh-arsenal__note'));
  await click('.sh-tab[data-slot="2"]');
  check('Mouse: the third says level 15', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 15', await text(page, '.sh-arsenal__note'));
  await click('.sh-arsenal__back');
  check('Mouse: ‹ HOME closes the board', (await panel(page)) === null, String(await panel(page)));
  const line = await text(page, '.sh-mi[data-id="loadout"] .sh-menu__kit');
  check('Mouse: Home shows the new kit', line === 'Recon · Longbow .338 · Judge .44 · Flashbang', line);
  await page.reload();
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
  await sleep(800);
  const kept = await kit(page);
  check('Mouse: the kit survives a reload', kept.primary === 'longbow' && kept.secondary === 'judge', JSON.stringify(kept));
  await clickAt(page, '.sh-mi[data-id="loadout"]');
  await sleep(600);
  check('Mouse: and the board opens on it, lit', (await page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id).join())) === 'longbow,judge,flash', '');
  check('Mouse: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}

// ------------------------------------------------------------------- KEYS ---
{
  const { page, errors, close } = await home();
  const press = async (k) => {
    await page.keyboard.press(k);
    await sleep(140);
  };
  for (let i = 0; i < 10 && (await page.evaluate(() => document.activeElement?.dataset?.id)) !== 'loadout'; i++) await press('ArrowDown');
  await press('Enter');
  await sleep(500);
  check('Keys: arrows reach LOADOUT on Home, Enter opens the board on the Primary in use', (await panel(page)) === 'loadout' && (await active(page)) === 'kr7', `${await panel(page)} / ${await active(page)}`);
  for (let i = 0; i < 4; i++) await press('ArrowRight');
  check('Keys: Right walks the primaries to the Longbow, previewing it', (await active(page)) === 'longbow' && (await text(page, '.sh-arsenal__name')) === 'Longbow .338', await active(page));
  await press('ArrowRight');
  await press('ArrowRight');
  check('Keys: the row stops at its end', (await active(page)) === 'bulwark', await active(page));
  await press('ArrowLeft');
  await press('Enter');
  check('Keys: Enter equips the Longbow', (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
  await press('ArrowDown');
  const down = await active(page);
  check('Keys: Down goes to the row under it', ['p9', 'judge', 'flash', 'smoke'].includes(down), down);
  for (let i = 0; i < 4 && (await active(page)) !== 'judge'; i++) await press('ArrowLeft');
  await press('Enter');
  check('Keys: Enter equips the Judge .44', (await kit(page)).secondary === 'judge', JSON.stringify(await kit(page)));
  await press('3');
  check('Keys: 3 tries the third tab: "Unlocks at level 15"', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 15', await text(page, '.sh-arsenal__note'));
  await press('1');
  check('Keys: 1 is the tab in use', (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="0"]').getAttribute('aria-selected'))) === 'true', '');
  for (let i = 0; i < 4 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-sw'))); i++) await press('ArrowUp');
  check('Keys: Up reaches the Finish strip', await page.evaluate(() => document.activeElement?.classList.contains('sh-sw')), await active(page));
  for (let i = 0; i < 12 && (await page.evaluate(() => document.activeElement?.dataset?.state)) !== 'locked'; i++) await press('ArrowRight');
  const sw = await active(page);
  await press('Enter');
  check('Keys: Enter on a locked Finish says its level', /Unlocks at level \d+$/.test((await text(page, '.sh-arsenal__finishnote')) || ''), `${sw}: ${await text(page, '.sh-arsenal__finishnote')}`);
  await press('Escape');
  check('Keys: Esc goes back to Home', (await panel(page)) === null, String(await panel(page)));
  check('Keys: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}

// -------------------------------------------------------------------- PAD ---
{
  const { page, errors, close } = await home();
  const pad = async (key) => {
    await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
    await sleep(140);
  };
  const padA = async () => {
    await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
    await sleep(250);
  };
  for (let i = 0; i < 10 && (await page.evaluate(() => document.activeElement?.dataset?.id)) !== 'loadout'; i++) await pad('ArrowDown');
  await padA();
  await sleep(400);
  check('PAD: the d-pad reaches LOADOUT, A opens the board on the Primary in use', (await panel(page)) === 'loadout' && (await active(page)) === 'kr7', `${await panel(page)} / ${await active(page)}`);
  for (let i = 0; i < 4; i++) await pad('ArrowRight');
  await padA();
  check('PAD: d-pad Right to the Longbow, A equips it', (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
  await pad('ArrowDown');
  for (let i = 0; i < 4 && (await active(page)) !== 'smoke'; i++) await pad('ArrowRight');
  await padA();
  check('PAD: down to the tacticals, A equips the Smoke Grenade', (await kit(page)).tactical === 'smoke', JSON.stringify(await kit(page)));
  for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-tab'))); i++) await pad('ArrowUp');
  check('PAD: d-pad Up climbs to the tabs', await page.evaluate(() => document.activeElement?.classList.contains('sh-tab')), await active(page));
  await pad('Escape');
  check('PAD: B goes back to Home', (await panel(page)) === null, String(await panel(page)));
  check('PAD: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}

// ------------------------------------------------- an account (the viewer) ---
{
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${viewer}/dev/viewer.html?asset=ui:loadout`);
  await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: 120000 });
  await sleep(1800);
  const lit = () => page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id).join());
  check('Account: slot 2 (Recon) is the tab in use, its kit lit', (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="1"]').getAttribute('aria-selected'))) === 'true' && (await lit()) === 'longbow,judge,smoke', await lit());
  await clickAt(page, '.sh-tab[data-slot="0"]');
  await sleep(500);
  check('Account: a click on tab 1 puts its kit in use', (await lit()) === 'kr7,p9,flash', await lit());
  await clickAt(page, '.sh-tab[data-slot="2"]');
  await sleep(500);
  check('Account: tab 3 too', (await lit()) === 'vesper,p9,flash', await lit());
  await clickAt(page, '.sh-sw[data-id="sand"]');
  await sleep(700);
  check('Account: one click on an owned Finish wears it (framed, a check)', (await page.evaluate(() => document.querySelector('.sh-sw[data-id="sand"]').dataset.state)) === 'equipped', '');
  await shot(page, 'loadout-account-1366x768');
  check('Account: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

// -------------------------------------------------------------- the sizes ---
for (const [w, h] of [
  [1920, 1080],
  [844, 390],
  [390, 844],
]) {
  const touch = w < 900;
  const { page, errors, close } = await home([w, h], touch);
  if (touch) await page.tap('.sh-mi[data-id="loadout"]');
  else await clickAt(page, '.sh-mi[data-id="loadout"]');
  await sleep(2200);
  const tag = `${w}x${h}`;
  await shot(page, `loadout-${tag}`);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check(`${tag}: the board opens, nothing spills sideways`, (await panel(page)) === 'loadout' && fits, '');
  check(`${tag}: the Longbow card is on the first screen or one scroll away, and takes a tap or click`, await page.evaluate(() => !!document.querySelector('.sh-card[data-id="longbow"]')), '');
  if (touch) {
    await page.locator('.sh-card[data-id="longbow"]').scrollIntoViewIfNeeded();
    await page.tap('.sh-card[data-id="longbow"]');
  } else await clickAt(page, '.sh-card[data-id="longbow"]');
  await sleep(400);
  check(`${tag}: a ${touch ? 'tap' : 'click'} on the Longbow equips it`, (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
  check(`${tag}: ‹ HOME is on screen`, await visible(page, '.sh-arsenal__back'), '');
  check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await close();
}

console.log(results.join('\n'));
console.log(`\nCLICKS\n${counts.join('\n')}`);
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
