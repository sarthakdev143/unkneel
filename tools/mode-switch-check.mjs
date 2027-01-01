// The mode switching (CONTRACT 4.2, 9.12): the mode a player chose is the mode that is played. Four
// ways in, and all four are checked here against the SERVER's own room, not against what the screen
// says:
//   1. Home's mode picker: the plate that is chosen is the mode the match opens in (the grid itself
//      is checked too: one plate per mode, in Home's order, the chosen one lit, and each plate
//      naming its mode, its shape and what it is won by).
//   2. The private room's panel: the mode the browser plays is the mode the new room plays.
//   3. The lobby: the mode strip is there, in the room, and a press on it is the room's new mode.
//   4. A portal launch (CrazyGames): the browser's chosen mode travels with the launch's Quick Play.

//   npx vite build && node tools/mode-switch-check.mjs [--port 3174] [--headless] [--shots <dir>] [--pass-shots] [--slow 3] [--only-live-cells]
//   --only-live-cells skips scenarios 1-5 and plays every live cell of section 6.
//   --pass-shots also keeps each live cell's screenshot when the cell passes (still needs --shots <dir>).
// Prints PASS / FAIL lines; exits 1 on a failure.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootToolServer } from './lib/bootServer.mjs';
import { applyDamage } from '../server/combat.js';
import { ZONE } from '../shared/constants.js';
import { DEFAULT_SCORE_LIMIT, MODE_NAMES } from '../shared/constants.js';
import { HOME_MODES, DEFAULT_HOME_MODE } from '../client/src/core/homeMode.js';
import { modeFacts } from '../client/src/ui/shell/model.js';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';
import { selectableMaps } from '../shared/maps/index.js';

const PORT = Number(flag(process.argv, 'port', 3174));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.resolve(flag(process.argv, 'dist', path.resolve(ROOT, 'dist')));
const SHOTS = flag(process.argv, 'shots', '');
const ONLY_LIVE = process.argv.includes('--only-live-cells');
const PASS_SHOTS = process.argv.includes('--pass-shots');
const HEADED = !process.argv.includes('--headless');
const executablePath = flag(process.argv, 'chrome', chromePath());
const VIEW = { width: 1366, height: 768 };
/** A slow machine (software WebGL on a runner): the waits on what the page shows, times this. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// ci.yml's modes row pins --slow 3 (software GL takes 3x by default too; a GPU is unchanged); a
// software frame can be seconds and a read lands a frame late.
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A software WebGL runner can spend minutes on a frame under load; a picture is not a game assertion.
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;

/**
 * What a plate says about its mode, read from the shared tables (never a number fitted to one
 * sample): the shape of the match (six a side, twelve alone, five a side) and what it is won by.
 * Sourced from the picker's own modeFacts so the check cannot drift from the plates.
 */
const shapeOf = (id) => modeFacts(id).shape;
const conditionOf = (id) => modeFacts(id).condition;

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

process.env.ENABLE_GRAVEYARD = process.env.ENABLE_GRAVEYARD ?? '1';
const server = await bootToolServer({ port: PORT, distDir: DIST });
const rooms = server.rooms;
const browser = await chromium.launch({
  executablePath,
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const errors = [];

/** The rooms as they are now: a scenario's room is the one that was not there before it. */
const roomCodes = () => new Set(rooms.rooms.keys());
const hasHuman = (room) => [...room.players.values()].some((p) => !p.isBot);

/** Wait for a room a human is in, other than the ones that were there before. The room lives in this
 *  process, not the page: the deadline is wall-clock, unscaled. */
async function waitForRoom(exclude, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const room of rooms.rooms.values()) {
      if (exclude.has(room.code)) continue;
      if (hasHuman(room)) return room;
    }
    await sleep(200);
  }
  return null;
};

/** Wait for that room's match to be under way. */
async function waitForMatch(room, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (room && room.match) return room;
    await sleep(200);
  }
  return null;
};

async function newPage(init = '') {
  const context = await browser.newContext({ viewport: VIEW });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  // Playwright's 30 s actionability (a click, a text read) is a GPU figure: a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
};

/**
 * The picker as it stands: the plates, and whether every one of them is on the screen. The grid is
 * four plates in two rows, and the smallest window the game promises (1280 x 720) has to hold them
 * all: a plate cut off by the foot reads as a broken picker, not as a page to scroll.
 * @param {any} page
 */
const pickerFit = (page) => page.evaluate(() => {
  const body = document.querySelector('.sh-modal--modes .sh-dialog__body');
  const cards = [...document.querySelectorAll('.sh-mode__grid .sh-mode__card')];
  const last = cards[cards.length - 1].getBoundingClientRect();
  const box = body.getBoundingClientRect();
  return {
    plates: cards.length,
    lastBottom: Math.round(last.bottom),
    bodyBottom: Math.round(box.bottom),
    scrolls: body.scrollHeight - body.clientHeight,
  };
});

/**
 * The shell at rest. A panel covers the screen behind it: the screen's own blocks fade out and the
 * shell's scrim rises (the covered rule, CONTRACT 9.12). A picture taken the moment the panel
 * appears is a picture of the cross-fade - the home still standing behind the dialog, its mode tag
 * and its tile labels showing through the field, over the plates' marks. So a shot waits for the
 * shell to settle.
 * @param {any} page
 * @param {number} [ms] how long to wait for it
 */
const settle = (page, ms = waitMs(30000)) => page.waitForFunction(() => {
  const op = (el) => (el ? Number(getComputedStyle(el).opacity) : 1);
  const behind = [...document.querySelectorAll('.sh-screens.is-covered .sh-block')];
  if (behind.some((b) => op(b) > 0.01)) return false;
  const panel = document.querySelector('.sh-modal .sh-dialog');
  if (!panel) return true;
  return op(panel) > 0.99 && op(document.querySelector('.sh-scrim')) > 0.99;
}, null, { timeout: ms });

/**
 * A picture of the shell at rest, with the pointer out of the way: the browser draws the cursor
 * into the capture, and it stands where the last press was - over a plate's mark.
 * @param {any} page
 * @param {string} name the file name
 */
const capture = async (page, name) => {
  await settle(page);
  const view = page.viewportSize() || VIEW;
  await page.mouse.move(view.width - 2, view.height - 2);
  await page.screenshot({ path: path.resolve(SHOTS, name), timeout: SHOT_MS });
};

/** The page script of a browser that plays this mode (the browser's own choice, CONTRACT 4.2). */
const chooses = (mode) => `try { localStorage.setItem('unkneel.homeMode', '${mode}'); } catch {}`;

// Pinned low + botplay: every scenario's match cells count at the low preset, played by the
// bot-driven local (the low-preset playthrough matrix pins these cells — modes/graveyard rows).
const base = `http://127.0.0.1:${PORT}/?quality=low&botplay=1&mute=1`;

// ------------------------------------------------------------------ 1: the picker --
if (!ONLY_LIVE) {
  const before = roomCodes();
  const page = await newPage();
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="play"]', { timeout: waitMs(60000) });
  await page.click('[data-id="modes"]');
  await page.waitForSelector('.sh-mode__grid', { timeout: waitMs(15000) });
  if (SHOTS) await capture(page, 'mode-picker.png');
  const fit = await pickerFit(page);
  check('the picker: every plate stands on the screen, without a scroll',
    fit.plates === HOME_MODES.length && fit.lastBottom <= fit.bodyBottom + 1 && fit.scrolls <= 1,
    `the last plate ends at ${fit.lastBottom}, the body at ${fit.bodyBottom}, ${fit.scrolls} px of scroll`);
  // The screen behind the picker is out of the way: under a panel the shell's blocks fade out and
  // the scrim rises, so nothing of Home shows through the dialog's field, over the plates' marks.
  // The fade is a transition: read the opacity after it settles, not on the frame the panel appears.
  await settle(page);
  const behind = await page.evaluate(() => [...document.querySelectorAll('.sh-screens.is-covered .sh-block')]
    .map((b) => Number(getComputedStyle(b).opacity)));
  check('the picker: the screen behind the picker is out of the way',
    behind.length > 0 && behind.every((o) => o < 0.01), `the blocks behind: ${JSON.stringify(behind)}`);
  // The grid: one plate per mode, in the order Home offers them (HOME_MODES), and the browser's own
  // choice lit. Each plate says what its mode IS, so it is read against the shared tables.
  const plates = await page.evaluate(() => [...document.querySelectorAll('.sh-mode__grid .sh-mode__card')].map((c) => ({
    id: c.dataset.id,
    lit: c.classList.contains('is-sel'),
    checked: c.getAttribute('aria-checked'),
    name: c.querySelector('.sh-mode__name')?.textContent?.trim() || '',
    shape: c.querySelector('.sh-mode__shape')?.textContent?.trim() || '',
    condition: c.querySelector('.sh-mode__condition')?.textContent?.trim() || '',
  })));
  const stored = await page.evaluate(() => { try { return localStorage.getItem('unkneel.homeMode') || ''; } catch { return ''; } });
  const chosen = HOME_MODES.includes(stored) ? stored : DEFAULT_HOME_MODE;
  check('the picker: one plate per mode, in the order Home offers them',
    plates.map((p) => p.id).join(',') === HOME_MODES.map((id) => `mode-${id}`).join(','),
    plates.map((p) => p.id).join(','));
  const lit = plates.filter((p) => p.lit);
  check('the picker: the chosen plate is lit and the others are not',
    lit.length === 1 && lit[0].id === `mode-${chosen}` && lit[0].checked === 'true'
      && plates.every((p) => p.checked === (p.id === lit[0].id ? 'true' : 'false')),
    JSON.stringify(plates.map((p) => [p.id, p.lit, p.checked])));
  for (const plate of plates) {
    const id = plate.id.replace(/^mode-/, '');
    if (!HOME_MODES.includes(id)) continue;
    check(`the picker: the ${MODE_NAMES[id]} plate names its mode`, plate.name === MODE_NAMES[id], plate.name);
    check(`the picker: the ${MODE_NAMES[id]} plate states what it is won by`, plate.condition === conditionOf(id),
      `${plate.condition} (want ${conditionOf(id)})`);
    check(`the picker: the ${MODE_NAMES[id]} plate states the shape of the match`, plate.shape === shapeOf(id),
      `${plate.shape} (want ${shapeOf(id)})`);
  }
  // A press on a plate chooses it, and the foot's note names the mode that will be played.
  await page.click('[data-id="mode-ffa"]');
  const note = (await page.textContent('.sh-mode__note')) || '';
  check('the picker: a press on a plate names that mode in the foot', note.includes(MODE_NAMES.ffa), note);
  await page.click('[data-id="play-mode"]');
  const room = await waitForRoom(before);
  const playing = await waitForMatch(room);
  check('the picker: the mode chosen is the mode the match opens in', !!playing && playing.settings.mode === 'ffa' && playing.match.mode.id === 'ffa',
    playing ? `room mode ${playing.settings.mode}, match mode ${playing.match.mode.id}` : 'no match');
  if (playing) check('the picker: the score limit is that mode\'s default', playing.settings.scoreLimit === DEFAULT_SCORE_LIMIT.ffa, `limit ${playing.settings.scoreLimit}`);
  await page.close();
}

// ------------------------------- 1b: the picker in the smallest window --
if (!ONLY_LIVE) {
  // 1280 x 720 is the smallest window the game promises: the four plates stand on the screen there too.
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.setDefaultTimeout(waitMs(30000));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="play"]', { timeout: waitMs(60000) });
  await page.click('[data-id="modes"]');
  await page.waitForSelector('.sh-mode__grid', { timeout: waitMs(15000) });
  const fit = await pickerFit(page);
  check('the picker at 1280 x 720: every plate stands on the screen, without a scroll',
    fit.plates === HOME_MODES.length && fit.lastBottom <= fit.bodyBottom + 1 && fit.scrolls <= 1,
    `the last plate ends at ${fit.lastBottom}, the body at ${fit.bodyBottom}, ${fit.scrolls} px of scroll`);
  if (SHOTS) await capture(page, 'mode-picker-720.png');
  await page.close();
  await context.close();
}

// ------------------------------------------------------- 2: the private room panel --
if (!ONLY_LIVE) {
  const before = roomCodes();
  const page = await newPage(chooses('tdm'));
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="private"]', { timeout: waitMs(60000) });
  await page.click('[data-id="private"]');
  await page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
  const lit = await page.getAttribute('.sh-modal--room [data-id="mode-tdm"]', 'aria-checked');
  check('the private room: the panel opens on the mode this browser plays', lit === 'true', `aria-checked ${lit}`);
  if (SHOTS) await capture(page, 'mode-private-room.png');
  await page.click('.sh-modal--room [data-id="create"]');
  const room = await waitForRoom(before);
  check('the private room: the room plays the chosen mode, not a fixed one', !!room && room.settings.mode === 'tdm',
    room ? `room mode ${room.settings.mode}` : 'no room');
  if (room) check('the private room: the score limit is that mode\'s default', room.settings.scoreLimit === DEFAULT_SCORE_LIMIT.tdm, `limit ${room.settings.scoreLimit}`);
  await page.close();
}

// ------------------------------------------------------------------ 3: the lobby --
if (!ONLY_LIVE) {
  const before = roomCodes();
  const page = await newPage(chooses('tdm'));
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="private"]', { timeout: waitMs(60000) });
  await page.click('[data-id="private"]');
  await page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
  await page.click('.sh-modal--room [data-id="create"]');
  await page.waitForSelector('.sh-lobby__modeblock [data-id="mode-ffa"]', { timeout: waitMs(30000) });
  // The strip is there, in the room, and a press on a plate is the room's new mode.
  await page.click('.sh-lobby__modeblock [data-id="mode-ffa"]');
  // A dwell on the server's own clock (the room applies the change on its tick): unscaled, a GPU and
  // a software runner alike.
  await sleep(1500);
  const room = await waitForRoom(before);
  if (SHOTS) await capture(page, 'mode-lobby.png');
  check('the lobby: a press on the strip is the room\'s new mode', !!room && room.settings.mode === 'ffa',
    room ? `room mode ${room.settings.mode}` : 'no room');
  await page.click('.sh-lobby__start');
  const playing = await waitForMatch(room);
  check('the lobby: the match opens in the mode the strip shows', !!playing && playing.match.mode.id === 'ffa',
    playing ? `match mode ${playing.match.mode.id}` : 'no match');
  if (playing) check('the lobby: the score limit is the new mode\'s default', playing.settings.scoreLimit === DEFAULT_SCORE_LIMIT.ffa, `limit ${playing.settings.scoreLimit}`);
  await page.close();
}

// ------------------------------------------------------------------ 4: the portal --
if (!ONLY_LIVE) {
  // The portal launch goes out during the boot, before the game is made: the browser's chosen mode
  // is the only choice there is, so it has to travel with it.
  const before = roomCodes();
  const page = await newPage(
    chooses('tdm') +
      "\ntry {\n  const rawSend = WebSocket.prototype.send;\n  WebSocket.prototype.send = function (data) {\n    try {\n      if (typeof data === 'string') {\n        (window.__raw = window.__raw || []).push(data.slice(0, 200));\n        const msg = JSON.parse(data);\n        if (msg && msg.t) (window.__sent = window.__sent || []).push(msg);\n      }\n    } catch {}\n    return rawSend.call(this, data);\n  };\n} catch {}",
  );
  // Portal launch builds its own URL from the boot page: params ride ?portal= only, so the
  // pinned base (quality/botplay) must not leak in — a second '?' makes ?portal= unreadable
  // and the launch never sends Quick Play (run 52083480751 modes leg).
  await page.goto(`http://127.0.0.1:${PORT}/?portal=crazygames`, { waitUntil: 'load', timeout: waitMs(120000) });
  let sent = [];
  let quick = null;
  const until = Date.now() + waitMs(60000);
  while (Date.now() < until && !quick) {
    sent = await page.evaluate(() => window.__sent || []);
    quick = sent.find((m) => m.t === 'quickPlay') || null;
    if (!quick) await sleep(250);
  }
  const raw = await page.evaluate(() => window.__raw || []);
  check('the portal: the launch\'s Quick Play carries the chosen mode', !!quick && quick.mode === 'tdm',
    quick ? `mode ${JSON.stringify(quick.mode)}` : `no quick play sent (${raw.length} frames sent: ${raw.slice(0, 3).join(' | ')})`);
  const room = await waitForRoom(before, 20000);
  check('the portal: the match opens in the chosen mode', !!room && room.settings.mode === 'tdm',
    room ? `room mode ${room.settings.mode}` : 'no match');
  await page.close();
}

// ------------------------------------------------------------- 5: Graveyard --
if (!ONLY_LIVE) {
  const before = roomCodes();
  const page = await newPage(chooses('tdm'));
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="private"]', { timeout: waitMs(60000) });
  await page.click('[data-id="private"]');
  await page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
  const gravePlate = await page.$('.sh-modal--room [data-id="mode-zombies"]');
  check('graveyard: the strip offers the mode when the server enables it', !!gravePlate);
  if (gravePlate) {
    await page.click('.sh-modal--room [data-id="mode-zombies"]');
    await page.click('.sh-modal--room [data-id="create"]');
    const room = await waitForRoom(before);
    check('graveyard: the room is a zombies room on the cemetery', !!room && room.settings.mode === 'zombies' && room.settings.mapId === 'graveyard',
      room ? `mode ${room.settings.mode}, map ${room.settings.mapId}` : 'no room');
    await page.click('.sh-lobby__start');
    const playing = await waitForMatch(room);
    check('graveyard: the match opens as zombies', !!playing && playing.match.mode.id === 'zombies',
      playing ? `match mode ${playing.match.mode.id}` : 'no match');
    if (playing) {
      const plate = page.locator('.hud-zombies.is-on');
      const plateVisible = await plate.waitFor({ timeout: waitMs(45000) }).then(() => true, () => false);
      check('graveyard: the browser draws the wave and local scrap from live snapshots', plateVisible
        && /^WAVE \d{2} (?:INCOMING · \d+S|· \d+ REMAINING)$/.test(await plate.locator('.hud-zombies__wave').textContent())
        && /^\d+$/.test(await plate.locator('.hud-zombies__scrap-value').textContent()));
      check('graveyard: the PvP score header is hidden', !(await page.locator('.hud-score').isVisible()));
      // Wave 1 rises after the opening intermission (12 s), spawns legal and active. The server is
      // this process, not the page: the wait is wall-clock, unscaled.
      const until = Date.now() + 60000;
      let active = 0;
      while (Date.now() < until && active === 0) {
        active = room.match?.horde?.activeCount || 0;
        if (!active) await sleep(500);
      }
      check('graveyard: wave 1 spawns the dead', active > 0, `${active} active`);
      const rigsVisible = await page.waitForFunction(() => {
        const horde = window.__unkneel?.ctx.characters?._zombieScene()?.object;
        return horde?.visible && horde.children.some((o) => o.visible && !!o.getObjectByName('zombie-body'));
      }, null, { timeout: waitMs(15000) }).then(() => true, () => false);
      check('graveyard: the first match draws skinned enemies from the live horde', rigsVisible);
      // Wipe: everybody down twice (down, then finished) ends the run with a survival result.
      const matchRef = room.match;
      for (const p of matchRef.players.values()) {
        if (p.room.isBot || !p.hasEntity) continue;
        const s = p.state;
        s.spawnProt = 0;
        applyDamage(room.match, p, 0, 999, 'zombie', ZONE.TORSO, s.x, s.y + 1, s.z, s.x, s.y + 1, s.z - 3);
        applyDamage(room.match, p, 0, 999, 'zombie', ZONE.TORSO, s.x, s.y + 1, s.z, s.x, s.y + 1, s.z - 3);
      }
      const until2 = Date.now() + 30000;
      let zres = null;
      while (Date.now() < until2 && !zres) {
        zres = matchRef.zombieResult || null;
        if (!zres) await sleep(200);
      }
      check('graveyard: the wipe records wave, time and eliminations',
        !!zres && zres.waveReached >= 1 && zres.survivalMs > 0 && Array.isArray(zres.survivors),
        zres ? `wave ${zres.waveReached}, ${zres.survivalMs} ms, ${zres.eliminated} eliminated` : 'no survival result');
    }
  }
  await page.close();
}

// ------------------------------------------- 6: the live cells (played, not entered) --
// The modes the picker/lobby scenarios above never dwell in played on every map each mode
// may host (shared selectableMaps): create a private room on the strip's mode, pin the map
// via the room-settings event (twoplayer's pattern), START with real clicks. In played mode
// each cell is asserted the training way: sample tick+x at first live, then poll until the
// tick advances or the local moves while still live, latching room code, session kind and
// the practice tally hidden in that same read (training-check). The baseline rides as the
// evaluate ARG: a page-side closure over a Node variable throws ReferenceError every poll
// (run 52101237008). A screenshot is evidence for a failed cell only, or for every cell with
// --pass-shots (up to SHOT_MS each; a shot failure is INFO, never a verdict).
const LIVE_MODES = ONLY_LIVE ? ['ffa', 'bomb', 'sitehold'] : ['bomb', 'sitehold'];
const LIVE_CELLS = ONLY_LIVE
  ? LIVE_MODES.flatMap((mode) => selectableMaps(mode).map((map) => ({ mode, mapId: map.id })))
  : LIVE_MODES.map((mode) => ({ mode, mapId: 'drydock' }));
if (!LIVE_CELLS.length) check('live cells: every live mode may host its maps', false, 'selectableMaps returned no map');

const evalSafe = async (page, fn, a) => {
  for (let i = 0; ; i++) {
    try {
      return await page.evaluate(fn, a);
    } catch (err) {
      if (i > 200 || !/context|navigat|destroyed|Target/i.test(String(err?.message))) throw err;
      await sleep(25);
    }
  }
};
const untilLiveCell = async (page, fn, a, timeout) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await evalSafe(page, fn, a).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(25);
  }
};

for (const { mode, mapId } of LIVE_CELLS) {
  const cell = `${mode} on ${mapId}`;
  const before = roomCodes();
  const page = await newPage(chooses('tdm'));
  await page.goto(base, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForSelector('[data-id="private"]', { timeout: waitMs(60000) });
  await page.click('[data-id="private"]');
  await page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
  await page.click(`.sh-modal--room [data-id="mode-${mode}"]`);
  await page.click('.sh-modal--room [data-id="create"]');
  const room = await waitForRoom(before);
  check(`live cells: a ${mode} room on the strip (${mapId})`, !!room && room.settings.mode === mode,
    room ? `room mode ${room.settings.mode}` : 'no room');
  if (room) {
    await page.waitForSelector('.sh-lobby__start', { timeout: waitMs(60000) });
    await page.evaluate((id) => window.__unkneel.ctx.events.emit('ui:roomsettings', { settings: { mapId: id } }), mapId);
    await sleep(1500);
    check(`live cells: ${cell} pins the map before START`, room.settings.mapId === mapId,
      `map ${room.settings.mapId} (want ${mapId})`);
    await page.click('.sh-lobby__start');
    const playing = await waitForMatch(room);
    check(`live cells: ${cell} opens live`, !!playing && playing.match.mode.id === mode && room.settings.mapId === mapId,
      playing ? `match mode ${playing.match.mode.id}, map ${room.settings.mapId}` : 'no match');
    if (playing) {
      await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(120000) }).catch(() => {});
      const tick0raw = await evalSafe(page, () => ({
        tick: window.__unkneel.ctx.game.getMatch()?.tick ?? -1,
        x: window.__unkneel.ctx.game.getLocalView()?.x ?? null,
      })).catch(() => null);
      const t0 = { tick: tick0raw?.tick ?? -1, x: typeof tick0raw?.x === 'number' && Number.isFinite(tick0raw.x) ? tick0raw.x : NaN };
      const advanced = await untilLiveCell(page, (t0) => {
        if (window.__unkneel.ctx.app.getState() !== 'live') return null;
        const g = window.__unkneel.ctx.game;
        const tick = g.getMatch()?.tick ?? -1;
        const x = g.getLocalView()?.x ?? null;
        const moved = typeof x === 'number' && Number.isFinite(x) && Number.isFinite(t0.x) && Math.abs(x - t0.x) > 0.01;
        const advancedBy = tick > t0.tick ? 'tick' : moved ? 'move' : null;
        if (!advancedBy) return null;
        return {
          tick,
          by: advancedBy,
          room: g.getRoom()?.code || '',
          session: window.__unkneel.ctx.session?.kind || 'n/a',
          tally: !document.querySelector('.hud-practice')?.classList.contains('is-hidden'),
        };
      }, t0, waitMs(60000));
      const played = !!advanced && !!advanced.room && advanced.room !== 'LOCAL' && !advanced.tally;
      const latched = advanced || await evalSafe(page, () => ({
        room: window.__unkneel.ctx.game.getRoom()?.code || '',
        session: window.__unkneel.ctx.session?.kind || 'n/a',
        tally: !document.querySelector('.hud-practice')?.classList.contains('is-hidden'),
      })).catch(() => ({ room: '', session: 'n/a', tally: true }));
      check(`live cells: ${cell} is played live, as an online match with no practice tally`, played,
        JSON.stringify({ ...latched, tick0: t0.tick, tick1: advanced?.tick ?? null }));
      if (SHOTS && (!played || PASS_SHOTS)) {
        const shotName = `mode-live-${mode}-${mapId}.png`;
        await page.screenshot({ path: path.resolve(SHOTS, shotName), timeout: SHOT_MS })
          .catch((e) => console.log(`INFO screenshot ${shotName}: ${String(e?.message || e).split('\n')[0]}`));
      }
    }
  }
  await page.close();
}

if (errors.length) console.log('PAGE ERRORS: ' + errors.slice(0, 5).join(' | '));
await browser.close();
await server.close();
const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} check(s) failed` : 'every mode path is right');
process.exit(failed ? 1 : 0);
