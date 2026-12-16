// Real-Chrome look at polish pass 4 (micro-interactions, pass 2, 2026-11-26), on its own server in this
// process with no accounts (never port 3000: the live game; never 3100: the owner's preview; never the
// checkout's data/). One run, one match, the screencast running throughout: each beat is played once as
// a player would (the clip), then looked at standing still (the shots: a press held, a motion frozen
// half way through the page's own Web Animations).
//   npx vite build && node tools/polish-4-check.mjs [--port 3179] [--quality low] [--out <dir>] [--dist dist] [--only main|lobby]
// Shots: an Arsenal card pressed, the Settings underline mid-draw, a Pause line pressed, the leave
// question mid-fade, the Debrief's unlock line after its fade. The clip (at most 15 s, silent): the
// Arsenal's hover and press, a Settings option changed, Pause to the leave question, the Debrief's unlock.
// The Debrief's progress is the viewer's fixture (makeProgress, levels 13 to 15, two unlocks) handed to
// the page's game in place of the server's (an account-less server sends none). Then the private room and
// its lobby, no match: CREATE ROOM busy, a lobby line held, the match setup's fade and Esc, a chat line
// sent with Enter and its fade, LEAVE ROOM's question and Esc.
import { chromium } from 'playwright-core';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startServer } from '../server/index.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { PHASE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3179));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(arg('dist', resolve(ROOT, 'dist')));
const OUT = resolve(arg('out', '.shots/polish-4'));
const QUALITY = arg('quality', 'low');
const VIEW = { width: 1280, height: 720 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

/** A returning player: no first-session tips, no one-time lines, no PLAY glow. */
const SEASONED = () => {
  try {
    localStorage.setItem('unkneel.matchesLoaded', '40');
    localStorage.setItem('unkneel.tips', 'skip');
    localStorage.setItem('unkneel.riseHintSeen', '1');
    localStorage.setItem('unkneel.playPulsed', '1');
    localStorage.setItem('unkneel.readyShown', '1');
    localStorage.setItem('unkneel.settings.v1', JSON.stringify({ callsign: 'Vik', _v: 5 }));
  } catch {}
};

/** In the page: the UI sounds asked for, and a hand that freezes (and thaws) the page's own animations. */
function hooks() {
  const P = (window.__p4 = { frozen: [], sounds: [] });
  window.__unkneel.ctx.events.on('ui:sound', (p) => P.sounds.push(p.id));
  P.take = () => P.sounds.splice(0);
  /** Freezes the running animations of `selector` (its `pseudo` element's, if given) `at` ms in. */
  P.freeze = (selector, pseudo, at) =>
    new Promise((done) => {
      const step = (n) => {
        const anims = document.getAnimations().filter((a) => a.effect?.target?.matches?.(selector) && (a.effect.pseudoElement || null) === (pseudo || null));
        if (anims.length) {
          for (const a of anims) {
            a.pause();
            a.currentTime = at;
          }
          P.frozen.push(...anims);
          done(anims.length);
        } else if (n > 0) requestAnimationFrame(() => step(n - 1));
        else done(0);
      };
      step(40);
    });
  P.thaw = () => {
    for (const a of P.frozen) a.play();
    P.frozen.length = 0;
  };
}

const server = await startServer({ port: PORT, distDir: DIST, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: arg('chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--mute-audio', `--window-size=${VIEW.width},${VIEW.height}`, '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
const waitState = (page, states, ms = 180000) => page.waitForFunction((s) => s.includes(window.__unkneel?.ctx?.app?.getState?.()), states, { timeout: ms, polling: 100 });
const center = async (page, selector) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector}: not on screen`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** Holds the mouse down on `selector` for `ms` (its press state settles), runs `look`, then lets go off it (no click). */
async function holdOn(page, selector, look, { ms = 260, release = 'away' } = {}) {
  const at = await center(page, selector);
  await page.mouse.move(at.x, at.y);
  await sleep(120);
  await page.mouse.down();
  await sleep(ms);
  const seen = await look();
  if (release === 'away') await page.mouse.move(VIEW.width / 2 + 220, VIEW.height / 2, { steps: 4 });
  await page.mouse.up();
  return seen;
}
const take = (page) => page.evaluate(() => window.__p4.take().filter((s) => s !== 'hover'));

async function run() {
  const context = await browser.newContext({ viewport: VIEW });
  await context.addInitScript(SEASONED);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  const pics = [];
  cdp.on('Page.screencastFrame', (fr) => {
    pics.push({ wall: fr.metadata.timestamp * 1000, data: fr.data });
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  const beats = [];
  try {
    await page.goto(`http://127.0.0.1:${PORT}/?quality=${QUALITY}`);
    await waitState(page, ['menu']);
    await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 60000, polling: 200 });
    await sleep(2000);
    await page.evaluate(hooks);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 86, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });

    // ---------------------------------------------------------------- the Arsenal ---
    await page.click('[data-id="loadout"]');
    await page.waitForSelector('.sh-card--primary', { state: 'visible', timeout: 15000 });
    await sleep(1800);
    await page.evaluate(() => window.__p4.take());
    const cards = await page.$$eval('.sh-card--primary:not(.is-on)', (els) => els.map((e) => e.dataset.id));
    const onCard = (id) => `.sh-card[data-id="${id}"]`;
    const [a, b, c] = cards;
    let t0 = Date.now();
    for (const id of [a, b]) {
      const at = await center(page, onCard(id));
      await page.mouse.move(at.x, at.y, { steps: 8 });
      await sleep(450);
    }
    const hovered = await page.evaluate(() => window.__p4.take());
    check('Arsenal: a card ticks under the pointer (data-sound none silences its click only)', hovered.filter((s) => s === 'hover').length >= 2, hovered.join(' '));
    await page.mouse.down();
    await sleep(160);
    await page.mouse.up();
    await sleep(900);
    beats.push(['arsenal', t0 - 200, Date.now()]);
    const pressSounds = await page.evaluate(() => window.__p4.take().filter((s) => s !== 'hover'));
    check('Arsenal: the press says the item\'s own equip, no click with it', pressSounds.join(' ') === 'equip', pressSounds.join(' '));
    // The shot: a card held down sits a unit lower.
    const held = await holdOn(page, onCard(c), async () => {
      const ty = await page.$eval(onCard(c), (el) => new DOMMatrix(getComputedStyle(el).transform).m42);
      await page.screenshot({ path: join(OUT, 'p4-arsenal-pressed.png') });
      return ty;
    });
    check('Arsenal: a card held down sits 1 u lower', held > 0.5 && held < 2, `translateY ${held.toFixed(2)} px`);
    await page.keyboard.press('Escape');
    await sleep(900);

    // ---------------------------------------------------------------- Settings ---
    await page.click('[data-id="settings"]');
    await page.waitForSelector('[data-id="hud"]', { state: 'visible', timeout: 10000 });
    await sleep(700);
    await page.click('[data-id="hud"]');
    const opt = (i) => `[data-key="hudSize"] .sh-gentle__opt >> nth=${i}`;
    await page.waitForSelector('[data-key="hudSize"] .sh-gentle__opt', { state: 'visible', timeout: 10000 });
    await sleep(900);
    t0 = Date.now();
    await page.locator(opt(2)).hover();
    await sleep(350);
    await page.locator(opt(2)).click();
    await sleep(1100);
    beats.push(['settings', t0 - 300, Date.now()]);
    const drawn = await page.$$eval('[data-key="hudSize"] .sh-gentle__opt', (els) => els.map((e) => `${e.textContent}${e.classList.contains('is-draw') ? '*' : ''}`).join(' '));
    check('Settings: the changed pick draws its underline (is-draw on it alone)', drawn === 'Small Medium Large*', drawn);
    await take(page);
    // The shot: Small picked, its underline frozen 25 ms into its 180 (the ease-out curve is half way there).
    // Pressed and frozen in one task (a 180 ms draw can be over before a separate call reaches the page).
    const frozen = await page.evaluate(() => {
      document.querySelector('[data-key="hudSize"] .sh-gentle__opt').click();
      return window.__p4.freeze('[data-key="hudSize"] .sh-gentle__opt.is-draw', '::after', 25);
    });
    const sx = await page.$eval('[data-key="hudSize"] .sh-gentle__opt.is-draw', (el) => new DOMMatrix(getComputedStyle(el, '::after').transform).a);
    check('Settings: the underline mid-draw', frozen > 0 && sx > 0.2 && sx < 0.98, `${frozen} animation(s), scaleX ${sx.toFixed(2)}`);
    const row = await page.locator('[data-key="hudSize"]').boundingBox();
    await page.screenshot({ path: join(OUT, 'p4-settings-underline-mid.png') });
    await page.screenshot({ path: join(OUT, 'p4-settings-underline-mid-crop.png'), clip: { x: Math.max(0, row.x - 10), y: Math.max(0, row.y - 14), width: Math.min(VIEW.width - row.x, row.width + 20), height: row.height + 28 } });
    await page.evaluate(() => window.__p4.thaw());
    await sleep(400);
    await take(page);
    // Bug 1 in the browser: the reset mark (Small is away from Medium) says one click.
    await page.click('[data-key="hudSize"] .sh-gentle__reset');
    await sleep(300);
    const resetSounds = await take(page);
    check('Settings: the reset mark says one click', resetSounds.join(' ') === 'click', resetSounds.join(' '));
    // A category line held down dims, nothing moves.
    await page.keyboard.press('Escape');
    await sleep(500);
    const dim = await holdOn(page, '[data-id="sound"]', () => page.$eval('[data-id="sound"]', (el) => [getComputedStyle(el).opacity, new DOMMatrix(getComputedStyle(el).transform).m42]));
    check('Settings: a line held down dims to 0.72 and does not move', Number(dim[0]) === 0.72 && dim[1] === 0, `opacity ${dim[0]}, y ${dim[1]}`);
    await page.keyboard.press('Escape');
    await sleep(900);

    // --------------------------------------------------------- the match, Pause ---
    await page.click('[data-id="play"]');
    await waitState(page, ['live']);
    const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
    const match = server.rooms.get(code)?.match;
    if (!match) throw new Error('no match on the server');
    for (const p of match.players.values()) if (p.brain) p.brain = IDLE_BRAIN;
    await sleep(2500);
    await take(page);
    t0 = Date.now();
    await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'pause', down: true }));
    await page.waitForSelector('.sh-pause__item', { state: 'visible', timeout: 5000 });
    await sleep(900);
    const opened = await take(page);
    check('Pause: it opens with a quiet toggle', opened.join(' ') === 'toggle', opened.join(' '));
    const leave = '.sh-pause__item--leave';
    const lat = await center(page, leave);
    await page.mouse.move(lat.x, lat.y, { steps: 6 });
    await sleep(250);
    await page.mouse.click(lat.x, lat.y);
    await sleep(1100);
    beats.push(['pause', t0 - 300, Date.now()]);
    await page.keyboard.press('Escape');
    await sleep(400);
    await take(page);
    // The shots: a line held down dims; the leave question frozen 30 ms into its 220 ms fade (half way, on the ease-out).
    const pdim = await holdOn(page, '.sh-pause__item >> nth=2', async () => {
      const v = await page.locator('.sh-pause__item >> nth=2').evaluate((el) => getComputedStyle(el).opacity);
      await page.screenshot({ path: join(OUT, 'p4-pause-pressed.png') });
      return v;
    });
    check('Pause: a line held down dims to 0.72', Number(pdim) === 0.72, `opacity ${pdim}`);
    await take(page);
    // Pressed and frozen in one task: a 220 ms fade can be over before a separate call reaches the page.
    const qf = await page.evaluate((sel) => {
      document.querySelector(sel).click();
      return window.__p4.freeze('.sh-pause__confirm', null, 30);
    }, leave);
    const qop = await page.$eval('.sh-pause__confirm', (el) => getComputedStyle(el).opacity);
    check('Pause: the leave question fades in', qf > 0 && Number(qop) > 0.2 && Number(qop) < 0.9, `${qf} animation(s), opacity ${qop}`);
    await page.screenshot({ path: join(OUT, 'p4-leave-mid.png') });
    await page.evaluate(() => window.__p4.thaw());
    await sleep(400);
    await take(page);
    await page.keyboard.press('Escape');
    await sleep(300);
    const escSounds = await take(page);
    const asking = await page.$eval('.sh-pause__confirm', (el) => !el.hidden);
    check('Pause: Esc answering the question is STAY, with back', !asking && escSounds.join(' ') === 'back', `${escSounds.join(' ')}, still asking ${asking}`);

    // ------------------------------------------------------------- the Debrief ---
    // The viewer's progress (levels 13 to 15, two unlocks) in place of the server's, which has none.
    const progress = makeProgress({});
    await page.evaluate((p) => {
      window.__unkneel.ctx.game.getProgress = () => p;
    }, progress);
    if (match.phase !== PHASE.LIVE) throw new Error('the match is not live');
    endMatchNow(match);
    await waitState(page, ['postmatch'], 30000);
    t0 = Date.now();
    await page.waitForSelector('.sh-post__unlock', { state: 'attached', timeout: 10000 });
    await sleep(700);
    const during = await page.$eval('.sh-post', (el) => [el.dataset.phase, getComputedStyle(el.querySelector('.sh-post__unlock')).opacity, el.querySelector('.sh-post__unlock').hidden]);
    check('Debrief: the unlock line stands clear while the XP fills', during[0] === 'xp' && Number(during[1]) === 0 && !during[2], during.join(' '));
    await page.waitForFunction(() => document.querySelector('.sh-post')?.dataset.phase === 'rest', null, { timeout: 10000, polling: 50 });
    await sleep(1200);
    beats.push(['debrief', t0 - 200, Date.now()]);
    const after = await page.$eval('.sh-post__unlock', (el) => [getComputedStyle(el).opacity, el.textContent]);
    const debSounds = await take(page);
    check('Debrief: at the rest the line fades in with one unlock', Number(after[0]) === 1 && debSounds.filter((s) => s === 'unlock').length === 1 && debSounds.includes('xp'), `${after.join(' / ')}; ${debSounds.join(' ')}`);
    await page.screenshot({ path: join(OUT, 'p4-debrief-unlock.png') });
    await cdp.send('Page.stopScreencast').catch(() => {});
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
  return { pics, beats };
}

/** The beats cut out of the page's frames into one silent clip of at most 15 s. */
function cutClip({ pics, beats }) {
  const total = beats.reduce((n, [, a, b]) => n + (b - a), 0);
  check('the clip fits in 15 s', total <= 15000, `${(total / 1000).toFixed(1)} s: ${beats.map(([n, a, b]) => `${n} ${((b - a) / 1000).toFixed(1)}`).join(', ')}`);
  const dir = join(OUT, '_frames');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let list = '';
  let n = 0;
  let last = '';
  for (const [, a, b] of beats) {
    const before = pics.filter((p) => p.wall <= a).at(-1);
    const inside = pics.filter((p) => p.wall > a && p.wall < b);
    const seq = before ? [{ ...before, wall: a }, ...inside] : inside;
    seq.forEach((p, i) => {
      const file = join(dir, `${String(n++).padStart(5, '0')}.jpg`);
      writeFileSync(file, Buffer.from(p.data, 'base64'));
      const next = i + 1 < seq.length ? seq[i + 1].wall : b;
      list += `file '${file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (next - p.wall) / 1000).toFixed(4)}\n`;
      last = file;
    });
  }
  list += `file '${last.replace(/\\/g, '/')}'\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  const mp4 = join(OUT, 'clip.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-an', '-c:v', 'libx264', '-crf', '20', mp4]);
  // A contact sheet of the clip, a frame every half second, for the eye.
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=2,scale=320:-2,tile=4x7:padding=4', '-frames:v', '1', join(OUT, 'clip-sheet.png')]);
  rmSync(dir, { recursive: true, force: true });
  console.log(`clip: ${mp4} (${n} frames)`);
}

/**
 * The private room and its lobby, no match: CREATE ROOM busy on its way, a lobby line held down, the
 * match setup's fade and its Esc, a chat line sent with Enter and its fade, LEAVE ROOM's question and Esc.
 */
async function lobbyRun() {
  const context = await browser.newContext({ viewport: VIEW });
  await context.addInitScript(SEASONED);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(`http://127.0.0.1:${PORT}/?quality=${QUALITY}`);
    await waitState(page, ['menu']);
    await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 60000, polling: 200 });
    await sleep(1500);
    await page.evaluate(hooks);
    await page.click('[data-id="private"]');
    await page.waitForSelector('.sh-room__create', { state: 'visible', timeout: 10000 });
    await sleep(500);
    // Pressed and read in one task: the server's answer can come back within a few milliseconds.
    const busy = await page.evaluate(() => {
      const b = document.querySelector('.sh-room__create');
      b.click();
      return [b.disabled, b.classList.contains('is-busy'), getComputedStyle(b).filter];
    });
    check('Private room: CREATE ROOM is busy on its way (disabled, its colour kept)', busy[0] && busy[1] && !/saturate/.test(busy[2]), busy.join(' / '));
    await waitState(page, ['lobby'], 15000);
    await page.waitForSelector('.sh-lobby__setupbtn', { state: 'visible', timeout: 10000 });
    await sleep(1500);
    await take(page);
    const dim = await holdOn(page, '.sh-lobby__setupbtn', async () => {
      const v = await page.$eval('.sh-lobby__setupbtn', (el) => [getComputedStyle(el).opacity, new DOMMatrix(getComputedStyle(el).transform).m42]);
      await page.screenshot({ path: join(OUT, 'p4-lobby-pressed.png') });
      return v;
    });
    check('Lobby: a line held down dims to 0.72 and does not move', Number(dim[0]) === 0.72 && dim[1] === 0, `opacity ${dim[0]}, y ${dim[1]}`);
    await take(page);
    const sf = await page.evaluate(() => {
      document.querySelector('.sh-lobby__setupbtn').click();
      return window.__p4.freeze('.sh-lobby__setup', null, 30);
    });
    const sop = await page.$eval('.sh-lobby__setup', (el) => getComputedStyle(el).opacity);
    check('Lobby: the match setup fades in', sf > 0 && Number(sop) > 0.2 && Number(sop) < 0.9, `${sf} animation(s), opacity ${sop}`);
    await page.screenshot({ path: join(OUT, 'p4-lobby-setup-mid.png') });
    await page.evaluate(() => window.__p4.thaw());
    await sleep(500);
    await take(page);
    await page.keyboard.press('Escape');
    await sleep(300);
    const setupEsc = await take(page);
    const open = await page.$eval('.sh-lobby__col', (el) => el.classList.contains('is-setup'));
    check('Lobby: Esc closes the match setup, with back', !open && setupEsc.join(' ') === 'back', `${setupEsc.join(' ')}, open ${open}`);
    await page.click('input.sh-chat__field');
    await page.keyboard.type('gl hf');
    await take(page);
    await page.keyboard.press('Enter');
    const lf = await page.evaluate(() => new Promise((done) => {
      const step = (k) => {
        const line = [...document.querySelectorAll('.sh-chat__line')].find((l) => l.textContent.includes('gl hf'));
        if (line) {
          const anims = line.getAnimations();
          for (const a of anims) {
            a.pause();
            a.currentTime = 30;
          }
          window.__p4.frozen.push(...anims);
          const cs = getComputedStyle(line);
          done([anims.length, cs.opacity, cs.transform, line.textContent]);
        } else if (k > 0) requestAnimationFrame(() => step(k - 1));
        else done([0, '', '', '']);
      };
      step(120);
    }));
    const sent = await take(page);
    check('Lobby: Enter sends the line with confirm, once', sent.join(' ') === 'confirm', sent.join(' '));
    check('Lobby: the new chat line fades in, by opacity only', lf[0] > 0 && Number(lf[1]) > 0.2 && Number(lf[1]) < 0.9 && lf[2] === 'none', `${lf[0]} animation(s), opacity ${lf[1]}, transform ${lf[2]}, "${lf[3]}"`);
    await page.screenshot({ path: join(OUT, 'p4-lobby-chat-mid.png') });
    await page.evaluate(() => window.__p4.thaw());
    await sleep(400);
    await page.click('.sh-lobby__leave');
    await sleep(500);
    await take(page);
    await page.keyboard.press('Escape');
    await sleep(300);
    const leaveEsc = await take(page);
    const asking = await page.$eval('.sh-lobby__confirm', (el) => !el.hidden);
    check('Lobby: Esc answering LEAVE ROOM is STAY, with back', !asking && leaveEsc.join(' ') === 'back', `${leaveEsc.join(' ')}, still asking ${asking}`);
    check('lobby: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

const ONLY = arg('only', '');
try {
  if (ONLY !== 'lobby') cutClip(await run());
  if (ONLY !== 'main') await lobbyRun();
} finally {
  await browser.close();
  await server.close();
}
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
