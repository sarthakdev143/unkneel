// The economy (CONTRACT 6.9) in a real browser, against the server's own room: the buy board in
// the pre-round, the credits it spends, the refund rule, the pay at the end of a round and the bots
// that buy too. Every number is checked against the server's ledger - the room this script owns -
// and never against what the screen says: the board is the server's numbers, drawn.
//
// The mode is Demolition's, the one mode with an economy (6.9): it is played in rounds, so the
// pay at the end of a round and the buy phase at the break are both here to be seen.
//
//   npx vite build && node tools/economy-check.mjs [--port 3175] [--headless] [--shots <dir>] [--slow 3]
// Prints PASS / FAIL lines; exits 1 on a failure.
//
// --slow N (software WebGL only): scales the waits on what the page shows - the board's drawn rows, the
// balance line, the ledger a frame applies - since a software frame can be seconds and a read lands a
// frame late (ci.yml: --slow 3). Waits on the room's own objects are wall-clock: the server is this
// process, not the page.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootToolServer } from './lib/bootServer.mjs';
import { PHASE } from '../shared/constants.js';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { BUY_SLOTS, CREDIT_CAP, START_CREDITS, PRICES, priceOf } from '../shared/economy.js';
import { flag } from './lib/argv.mjs';

const PORT = Number(flag(process.argv, 'port', 3175));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.resolve(flag(process.argv, 'dist', path.resolve(ROOT, 'dist')));
const SHOTS = flag(process.argv, 'shots', '');
const HEADED = !process.argv.includes('--headless');
const executablePath = flag(process.argv, 'chrome', chromePath());
const VIEW = { width: 1366, height: 768 };
/** A slow machine (software WebGL on a runner): the waits on drawn state, times this. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A software WebGL runner can spend minutes on a frame under load; a picture is not a game assertion.
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;

/** What the board prints for `n` Scrap: thousands separated (19.14, formatXp in the client) — an oracle of its own, as in tests/client-economy.test.js. */
const money = (n) => n.toLocaleString('en-US');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Wait for a condition to hold. The condition may be a promise. */
const until = async (fn, ms = 20000, step = 60) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    // The poll interval, not a deadline: unscaled (a slower poll only reads the state less often).
    await sleep(step);
  }
  return false;
};
/**
 * A wait on what the page shows: a row the HUD drew, a ledger a message in flight is applied to on a
 * frame, a boot's first economy frame. A software frame is seconds, so its budget scales; the poll
 * step does not (it is the read's own cost, not the deadline).
 */
const untilPage = (fn, ms = 20000, step = 60) => until(fn, waitMs(ms), step);
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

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
const page = await browser.newPage({ viewport: VIEW });
// Playwright's 30 s actionability (a click, a text read) is a GPU figure: a software page answers late.
page.setDefaultTimeout(waitMs(30000));
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

/** The room this page is in: the one with a human in it and a match running. */
const findRoom = async (ms = waitMs(120000)) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const r of rooms.rooms.values()) {
      if (!r.match) continue;
      if ([...r.players.values()].some((p) => !p.isBot)) return r;
    }
    // The poll interval, not a deadline: unscaled (a slower poll only reads the state less often).
    await sleep(200);
  }
  return null;
};

let room = null;
/** The human's MatchPlayer in this match. */
const human = () => (room ? [...room.match.players.values()].find((p) => !p.room.isBot) || null : null);
/** The bots in this match. */
const bots = () => (room ? [...room.match.players.values()].filter((p) => p.room.isBot) : []);
/** The client's own ledger: the numbers the board is drawn from. */
const clientLedger = () => page.evaluate(() => window.__unkneel.ctx.game.getEconomy());
/** The client's receive-queue counters (dropped/queued), or 'stats unavailable'. */
const netStats = () => page.evaluate(() => {
  try {
    const s = window.__unkneel.ctx.net.stats ? window.__unkneel.ctx.net.stats() : window.__unkneel.exec('net.stats');
    return JSON.stringify({ dropped: s.dropped, queued: s.queued });
  } catch {
    return 'stats unavailable';
  }
}).catch(() => 'stats unavailable');
const netNote = (wait) => (wait.net ? ` | net ${wait.net}` : '');
/** The client's ledger, once it agrees with the server's balance: the message is in flight until it is. */
const clientLedgerAt = async (credits) => {
  const told = await untilPage(() => page.evaluate((c) => window.__unkneel.ctx.game.getEconomy()?.credits === c, credits), 20000);
  const led = await clientLedger();
  return { told, led, net: told ? null : await netStats() };
};
/** The balance the board shows, once it is the server's balance. */
const boardAmountAt = async (credits) => {
  const shown = await untilPage(() => page.evaluate((c) => document.querySelector('.sh-buy__amount')?.textContent?.trim() === c, `${money(credits)} Scrap`), 20000);
  const amount = (await page.textContent('.sh-buy__amount').catch(() => '')) || '';
  return { shown, amount, net: shown ? null : await netStats() };
};
/** Open the board with the kit key if it isn't active. A closing panel's rows linger during its fade. */
const ensureBoard = async () => {
  const open = () => page.evaluate(() => window.__unkneel.ctx.shell.getPanel() === 'buy');
  if (await open()) return true;
  await page.keyboard.press('KeyL');
  return untilPage(open, 20000);
};
/** What the board says, as the page sees it. */
const board = () => page.evaluate(() => ({
  amount: document.querySelector('.sh-buy__amount')?.textContent?.trim() || '',
  rows: [...document.querySelectorAll('.sh-buy__item')].map((el) => ({
    id: el.dataset.id,
    cost: el.querySelector('.sh-buy__cost')?.textContent?.trim() || '',
    mine: el.classList.contains('is-mine'),
    poor: el.classList.contains('is-poor'),
    disabled: !!el.disabled,
  })),
}));
/** A row's two lines: the live cost and the muted full-price line under it. */
const rowLines = (id) => page.evaluate((rowId) => {
  const el = document.querySelector(`.sh-buy__item[data-id="${rowId}"]`);
  return {
    found: !!el,
    cost: el?.querySelector('.sh-buy__cost')?.textContent?.trim() || '',
    price: el?.querySelector('.sh-buy__price')?.textContent?.trim() || '',
    mine: !!el && el.classList.contains('is-mine'),
  };
}, id);
/** A row's two lines, once the board shows them (the economy message is in flight until it is). */
const rowLinesAt = async (id, cost, price) => {
  const shown = await untilPage(async () => {
    const row = await rowLines(id);
    return row.found && row.cost === cost && row.price === price;
  }, 20000);
  const row = await rowLines(id);
  return { shown, row, net: shown ? null : await netStats() };
};

// The buy phase is the pre-round, and the pre-round is ten seconds long. This script owns the
// server, so it holds the pre-round open (the same way a clock is pushed back) and lets it go when
// it is done; the round that follows is ended at once, so a round's pay is read in seconds and not
// in ninety.
let clockMode = 'hold';
const clock = setInterval(() => {
  const m = room?.match;
  if (!m) return;
  if (clockMode === 'hold' && m.phase === PHASE.PREROUND) m.phaseEndsAt = m.time + 60000;
  else if (clockMode === 'release' && m.phase === PHASE.PREROUND) m.phaseEndsAt = m.time;
  else if (clockMode === 'cut' && m.phase === PHASE.LIVE) m.phaseEndsAt = m.time;
}, 50);

try {
  await page.goto(`http://127.0.0.1:${PORT}/?autoplay=1&mode=bomb&bots=2&mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
  room = await findRoom();
  check('the browser is in an economy match', !!room && room.settings.mode === 'bomb' && room.match.mode.id === 'bomb',
    room ? `room ${room.code}, match mode ${room.match.mode.id}` : 'no room');
  if (!room) throw new Error('the room never came');
  await untilPage(() => page.evaluate(() => !!window.__unkneel?.ctx?.game?.getEconomy?.()), 60000);
  await untilPage(() => page.evaluate(() => window.__unkneel?.ctx?.app?.getState?.() === 'preround'), 120000, 120);

  // ------------------------------------------------- the buy phase opens ----
  let led = await clientLedger();
  let hp = human();
  check('the buy phase opens with the starting credits', led && led.credits === START_CREDITS && hp && hp.credits === START_CREDITS,
    `client ${led && led.credits}, server ${hp && hp.credits}`);
  check('the loss streak opens at nothing', led.lossStreak === 0 && hp.lossStreak === 0);
  check('nothing is paid for the kit the player brought',
    led.paid.primary === 0 && led.paid.secondary === 0 && led.paid.tactical === 0
    && hp.paid.primary === 0 && hp.paid.secondary === 0 && hp.paid.tactical === 0);
  // The balance line is written by the HUD on its first frame in the pre-round: on a slow
  // software-GL runner that frame may not have run when the app-state poll sees 'preround'
  // (CI 48492468244: read 47 ms after the poll, no HUD frame yet, empty line; slower low
  // frames since the graphics audit lost a race this read used to win). Wait for the text,
  // exactly as the board's amount is waited for below.
  const preShown = await untilPage(() => page.evaluate((c) => document.querySelector('.hud-pre__credits')?.textContent?.includes(String(c)), START_CREDITS), 20000);
  const preText = (await page.textContent('.hud-pre__credits').catch(() => '')) || '';
  check('the pre-round shows the balance', preShown && preText.includes(String(START_CREDITS)), preText.trim());
  if (SHOTS) await page.screenshot({ path: path.resolve(SHOTS, '01-pre-round.png'), timeout: SHOT_MS });

  // --------------------------------------------- the kit key, the board ----
  await page.keyboard.press('KeyL');
  const opened = await untilPage(() => page.locator('.sh-buy__item').count().then((n) => n > 0), 20000);
  check('the kit key opens the buy board', opened);
  check('the Arsenal is not opened in an economy match', (await page.locator('.sh-loadout').count()) === 0);
  if (SHOTS) await page.screenshot({ path: path.resolve(SHOTS, '02-buy-board.png'), timeout: SHOT_MS });

  // ----------------------------------------------- the board's true cost ----
  let b = await board();
  const carried = (led.loadout || {});
  const wrong = b.rows.filter((row) => {
    const parts = row.id.split('-');
    const slot = parts[1];
    const item = parts[2];
    if (carried[slot] === item) return row.cost !== 'CARRIED' || !row.mine;
    const price = priceOf(slot, item);
    if (price < 0) return true;
    const cost = price - (led.paid[slot] || 0);
    return row.cost !== (cost < 0 ? `+${money(-cost)} Scrap` : `${money(cost)} Scrap`);
  });
  check('the board shows the true cost of every row', b.rows.length > 0 && wrong.length === 0,
    wrong.length ? wrong.map((r) => `${r.id} shows "${r.cost}"`).join(', ') : `${b.rows.length} rows`);

  // --------------------------------------------------- a purchase ----
  await ensureBoard();
  const smokePlain = await rowLinesAt('buy-tactical-smoke', `${money(PRICES.smoke)} Scrap`, '');
  check('a plain full-price row carries no secondary price line', smokePlain.shown && !smokePlain.row.mine,
    `${smokePlain.row.cost} / "${smokePlain.row.price}"${netNote(smokePlain)}`);
  await page.click('.sh-buy__item[data-id="buy-tactical-smoke"]');
  // The room's own ledger: the server is this process and applies the click's message on its tick,
  // not on a page frame, so the buys below wait on it wall-clock (unscaled).
  const bought = await until(() => human().credits === START_CREDITS - 300, 20000);
  const toldBuy = await clientLedgerAt(START_CREDITS - 300);
  led = toldBuy.led;
  hp = human();
  check('a purchase changes the kit and the balance', bought && toldBuy.told && led.credits === START_CREDITS - 300 && hp.room.loadout.tactical === 'smoke',
    `client ${led && led.credits}, kit ${hp.room.loadout.tactical}${netNote(toldBuy)}`);
  check('what was paid for the slot is remembered', hp.paid.tactical === 300 && led.paid.tactical === 300);
  b = await board();
  const shownBuy = await boardAmountAt(START_CREDITS - 300);
  check('the board shows the balance the server sent', shownBuy.shown && shownBuy.amount.trim() === `${money(START_CREDITS - 300)} Scrap`, `${shownBuy.amount.trim()}${netNote(shownBuy)}`);
  const smokeCarried = await rowLinesAt('buy-tactical-smoke', 'CARRIED', `Full price ${money(PRICES.smoke)} Scrap`);
  check('a carried purchase says CARRIED and names its full price', smokeCarried.shown && smokeCarried.row.mine,
    `${smokeCarried.row.cost} / ${smokeCarried.row.price}${netNote(smokeCarried)}`);
  const flashRefund = await rowLinesAt('buy-tactical-flash', `+${money(PRICES.smoke - PRICES.flash)} Scrap`, `Full price ${money(PRICES.flash)} Scrap`);
  check('a refund row names the full price of the item it buys', flashRefund.shown,
    `${flashRefund.row.cost} / ${flashRefund.row.price}${netNote(flashRefund)}`);

  // --------------------------------------------------- the refund ----
  const flashCost = (await page.textContent('.sh-buy__item[data-id="buy-tactical-flash"] .sh-buy__cost').catch(() => '')) || '';
  check('a cheaper swap says what it refunds', flashCost.trim() === '+50 Scrap', flashCost.trim());
  await ensureBoard();
  await page.click('.sh-buy__item[data-id="buy-tactical-flash"]');
  const refunded = await until(() => human().credits === START_CREDITS - 250, 20000);
  const toldRefund = await clientLedgerAt(START_CREDITS - 250);
  led = toldRefund.led;
  hp = human();
  check('a cheaper swap refunds the difference', refunded && toldRefund.told && led.credits === START_CREDITS - 250 && hp.room.loadout.tactical === 'flash',
    `client ${led && led.credits}, server ${hp.credits}${netNote(toldRefund)}`);
  check('the refund leaves the kit the player chose', hp.paid.tactical === 250);
  const flashCarried = await rowLinesAt('buy-tactical-flash', 'CARRIED', `Full price ${money(PRICES.flash)} Scrap`);
  check('the swapped-in item is carried and names its full price', flashCarried.shown && flashCarried.row.mine,
    `${flashCarried.row.cost} / ${flashCarried.row.price}${netNote(flashCarried)}`);

  // -------------------------------------------- what cannot be bought ----
  await page.evaluate(() => {
    window.__ecoErr = [];
    window.__unkneel.ctx.events.on('net:error', (p) => window.__ecoErr.push({ code: p?.code, message: p?.message }));
  });
  await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:buy', { slot: 'primary', id: 'bulwark' }));
  const refused = await untilPage(() => page.evaluate(() => (window.__ecoErr || []).length > 0), 20000);
  const refusal = refused ? await page.evaluate(() => window.__ecoErr[0]) : null;
  check('the server refuses what the player cannot afford',
    refused && refusal.code === 'NOT_ALLOWED' && refusal.message === 'Not enough credits.', JSON.stringify(refusal));
  check('a refused purchase changes nothing', human().credits === START_CREDITS - 250 && human().room.loadout.primary === carried.primary,
    `credits ${human().credits}, primary ${human().room.loadout.primary}`);
  const poor = await page.evaluate(() => {
    const el = document.querySelector('.sh-buy__item[data-id="buy-primary-vesper"]');
    return { disabled: !!(el && el.disabled), poor: !!(el && el.classList.contains('is-poor')), cost: el?.querySelector('.sh-buy__cost')?.textContent?.trim() || '' };
  });
  check('an item the player cannot afford cannot be pressed', poor.disabled && poor.poor && poor.cost === '1,600 Scrap', JSON.stringify(poor));

  // ------------------------------------------- the Arsenal is refused ----
  const primaryBefore = human().room.loadout.primary;
  await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:setloadout', { loadout: { primary: 'bulwark', secondary: 'judge', tactical: 'smoke' } }));
  const kitRefused = await untilPage(() => page.evaluate(() => (window.__ecoErr || []).length > 1), 20000);
  const kitErr = kitRefused ? await page.evaluate(() => window.__ecoErr[window.__ecoErr.length - 1]) : null;
  check('the Arsenal is refused in an economy match', !!kitErr && kitErr.message === 'The kit is bought, not chosen.', JSON.stringify(kitErr));
  check('a refused kit leaves the kit alone', human().room.loadout.primary === primaryBefore);
  await page.evaluate((kit) => window.__unkneel.ctx.settings.set('loadout', kit), { ...carried });
  await page.getByRole('button', { name: 'Back to the match' }).click();

  // ------------------------------------------------- the rounds' pay ----
  const pays = [];
  let botBought = 0;
  for (let round = 1; round <= 4; round++) {
    const before = {
      credits: human().credits,
      streak: human().lossStreak,
      kills: human().score.kills,
      scores: [...room.match.teamScores],
      bots: bots().map((bot) => ({ id: bot.id, credits: bot.credits, loadout: { ...bot.room.loadout } })),
    };
    clockMode = 'release';
    // The server's phase: its own clock, unscaled however slow the page renders.
    const live = await until(() => room.match.phase === PHASE.LIVE, 30000, 20);
    clockMode = 'cut';
    const broke = live ? await until(() => room.match.phase === PHASE.PREROUND, 30000, 20) : false;
    clockMode = 'hold';
    check(`round ${round}: the round was played and the break opened`, live && broke);
    if (!broke) break;
    const after = {
      credits: human().credits,
      streak: human().lossStreak,
      kills: human().score.kills,
      scores: [...room.match.teamScores],
    };
    const team = (human().state && human().state.team) || human().room.team || 1;
    const took = after.scores[team - 1] > before.scores[team - 1];
    const kills = after.kills - before.kills;
    const base = took ? 3000 : after.streak >= 4 ? 2900 : after.streak >= 2 ? 2400 : 1900;
    const pay = after.credits - before.credits;
    const fits = Math.min(CREDIT_CAP, before.credits + base + 200 * kills) - before.credits;
    pays.push({ pay, base, streak: after.streak, took });
    check(`round ${round}: the round paid the round's credit and 200 a kill`, pay === fits,
      `pay ${pay}, expected ${fits}, base ${base}, kills ${kills}`);
    check(`round ${round}: the loss streak follows the round`, took ? after.streak === 0 : after.streak === before.streak + 1,
      `streak ${before.streak} -> ${after.streak}`);
    check(`round ${round}: the balance never passes the cap`, after.credits <= CREDIT_CAP, `${after.credits}`);
    check(`round ${round}: a new buy phase forgets what was paid`,
      human().paid.primary === 0 && human().paid.secondary === 0 && human().paid.tactical === 0);
    const told = await untilPage(() => page.evaluate((c) => window.__unkneel.ctx.game.getEconomy()?.credits === c, after.credits), 20000);
    led = await clientLedger();
    const toldOk = told && led.credits === after.credits;
    check(`round ${round}: the client is told the new balance`, toldOk,
      `client ${led && led.credits}, server ${after.credits}${toldOk ? '' : ` | net ${await netStats()}`}`);
    // The bots buy at the break, before they are put back in the world.
    for (const bot of bots()) {
      const was = before.bots.find((x) => x.id === bot.id);
      const boughtSlots = BUY_SLOTS.filter((slot) => bot.room.loadout[slot] !== was.loadout[slot]);
      const spent = boughtSlots.reduce((sum, slot) => sum + (bot.paid[slot] || 0), 0);
      let balance = bot.credits + spent;
      let affordable = true;
      let priced = true;
      for (const slot of boughtSlots) {
        const price = priceOf(slot, bot.room.loadout[slot]);
        if (price !== (bot.paid[slot] || 0)) priced = false;
        if (price > balance) affordable = false;
        balance -= price;
      }
      botBought += boughtSlots.length;
      check(`round ${round}: the bot ${bot.id} bought only what it could afford`, affordable && priced,
        `bought ${boughtSlots.join(', ') || 'nothing'}, balance ${bot.credits}`);
    }
  }
  check('the bots shop in the break', botBought > 0, `${botBought} buys`);
  if (pays.length >= 2) {
    const first = pays[0];
    const last = pays[pays.length - 1];
    check('the loss ladder pays more the longer it runs', !first.took && !last.took ? last.base >= first.base : true,
      pays.map((p) => `${p.base}`).join(' > '));
  }

  // ------------------------------------------- a primary, next buy phase ----
  const nextBuyPhase = await untilPage(() => page.evaluate((phase) => window.__unkneel.ctx.game.getPhase() === phase, PHASE.PREROUND), 20000);
  if (!nextBuyPhase) throw new Error('the client did not enter the next buy phase');
  if (!(await ensureBoard())) throw new Error('the buy board did not open in the next buy phase');
  led = await clientLedger();
  hp = human();
  const vesperCost = (await page.textContent('.sh-buy__item[data-id="buy-primary-vesper"] .sh-buy__cost').catch(() => '')) || '';
  check('the board shows the full price of a primary again', vesperCost.trim() === '1,600 Scrap', vesperCost.trim());
  const vesperPlain = await rowLinesAt('buy-primary-vesper', `${money(PRICES.vesper)} Scrap`, '');
  check('an unowned primary at full price carries no secondary price line', vesperPlain.shown && !vesperPlain.row.mine,
    `${vesperPlain.row.cost} / "${vesperPlain.row.price}"${netNote(vesperPlain)}`);
  const kitPlain = await rowLinesAt('buy-utility-defusekit', `${money(PRICES.defusekit)} Scrap`, '');
  check('an unowned defuse kit shows its full price and no secondary line', kitPlain.shown && !kitPlain.row.mine,
    `${kitPlain.row.cost} / "${kitPlain.row.price}"${netNote(kitPlain)}`);
  const beforePrimary = hp.credits;
  await page.click('.sh-buy__item[data-id="buy-primary-vesper"]');
  // The server's kit (the room is this process): wall-clock, unscaled.
  const boughtPrimary = await until(() => human().room.loadout.primary === 'vesper', 20000);
  const toldPrimary = await clientLedgerAt(beforePrimary - 1600);
  led = toldPrimary.led;
  hp = human();
  check('a primary can be bought in the buy phase', boughtPrimary && toldPrimary.told && hp.credits === beforePrimary - 1600 && hp.paid.primary === 1600,
    `kit ${hp.room.loadout.primary}, credits ${hp.credits}${netNote(toldPrimary)}`);
  const shownPrimary = await boardAmountAt(beforePrimary - 1600);
  check('the board shows the balance after the purchase', shownPrimary.shown && shownPrimary.amount.trim() === `${money(beforePrimary - 1600)} Scrap`, `${shownPrimary.amount.trim()}${netNote(shownPrimary)}`);
  const vesperCarried = await rowLinesAt('buy-primary-vesper', 'CARRIED', `Full price ${money(PRICES.vesper)} Scrap`);
  check('the bought primary is carried and names its full price', vesperCarried.shown && vesperCarried.row.mine,
    `${vesperCarried.row.cost} / ${vesperCarried.row.price}${netNote(vesperCarried)}`);
  const wardenSwap = await rowLinesAt('buy-primary-warden', `${money(PRICES.warden - PRICES.vesper)} Scrap`, `Full price ${money(PRICES.warden)} Scrap`);
  check('a dearer swap names the full price of the new gun', wardenSwap.shown,
    `${wardenSwap.row.cost} / ${wardenSwap.row.price}${netNote(wardenSwap)}`);

  // ------------------------------------------- a dearer swap, then a refund ----
  await ensureBoard();
  await page.click('.sh-buy__item[data-id="buy-primary-warden"]');
  const boughtWarden = await until(() => human().room.loadout.primary === 'warden', 20000);
  const wardenCredits = beforePrimary - PRICES.warden;
  const toldWarden = await clientLedgerAt(wardenCredits);
  led = toldWarden.led;
  hp = human();
  check('a dearer swap charges the difference', boughtWarden && toldWarden.told && hp.credits === wardenCredits && hp.paid.primary === PRICES.warden,
    `client ${led && led.credits}, server ${hp.credits}, paid ${hp.paid.primary}${netNote(toldWarden)}`);
  const wardenCarried = await rowLinesAt('buy-primary-warden', 'CARRIED', `Full price ${money(PRICES.warden)} Scrap`);
  check('the swapped-in gun is carried and names its full price', wardenCarried.shown && wardenCarried.row.mine,
    `${wardenCarried.row.cost} / ${wardenCarried.row.price}${netNote(wardenCarried)}`);
  const kr7Refund = await rowLinesAt('buy-primary-kr7', `+${money(PRICES.warden - PRICES.kr7)} Scrap`, `Full price ${money(PRICES.kr7)} Scrap`);
  check('a refund swap names the full price of the gun it buys', kr7Refund.shown,
    `${kr7Refund.row.cost} / ${kr7Refund.row.price}${netNote(kr7Refund)}`);
  await ensureBoard();
  await page.click('.sh-buy__item[data-id="buy-primary-kr7"]');
  const boughtKr7 = await until(() => human().room.loadout.primary === 'kr7', 20000);
  const kr7Credits = beforePrimary - PRICES.kr7;
  const toldKr7 = await clientLedgerAt(kr7Credits);
  led = toldKr7.led;
  hp = human();
  check('a refund swap returns the difference', boughtKr7 && toldKr7.told && hp.credits === kr7Credits && hp.paid.primary === PRICES.kr7,
    `client ${led && led.credits}, server ${hp.credits}, paid ${hp.paid.primary}${netNote(toldKr7)}`);
  const kr7Carried = await rowLinesAt('buy-primary-kr7', 'CARRIED', `Full price ${money(PRICES.kr7)} Scrap`);
  check('the refunded-in gun is carried and names its full price', kr7Carried.shown && kr7Carried.row.mine,
    `${kr7Carried.row.cost} / ${kr7Carried.row.price}${netNote(kr7Carried)}`);
  if (SHOTS) await page.screenshot({ path: path.resolve(SHOTS, '03-buy-board-after.png'), timeout: SHOT_MS });
} catch (err) {
  check('the check ran to the end', false, err && err.message ? err.message : String(err));
} finally {
  clearInterval(clock);
  if (errors.length) console.log('PAGE ERRORS: ' + errors.slice(0, 5).join(' | '));
  await browser.close();
  await server.close();
}
const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} check(s) failed` : 'the economy is right');
process.exit(failed ? 1 : 0);
