// The first minute, looked at (firstmin-1): a newcomer's cold load to the guided first match, in a real
// Chrome, on its own server in this process with accounts on a temporary data folder (never port 3000:
// the live game; never the checkout's data/). Before and after on the same tool (--dist).
//
//   npx vite build && node tools/firstmin-check.mjs [--port 3271] [--dist dist] [--out <dir>] [--tag after]
//     [--size 1280x720] [--portal crazygames] [--no-accounts] [--headed] [--chrome <chrome.exe>] [--strict]
//     [--slow N]
// --no-accounts: a server without accounts, so PLAY is the ordinary Quick Play (never the guided match).
//
// The site (no --portal): Home, then PLAY. CrazyGames (--portal crazygames, its SDK replaced by a small
// mock through Playwright's routing, as tools/portal-qa.mjs does): no click, the launch goes by itself.
// Out (--out, default .shots/firstmin-1): screenshots named
// <tag>-<size>[-cg]-<what>.png (the boot splash, Home and its PLAY card, the loading screen, the pre-round
// and the first seconds of play, the first guided prompt, the ping corner at 40, 260 and 420 ms), the
// screencast's frames of the boot and the match load (cast-<...>/), and <tag>-<size>[-cg].json: the app
// states over time, whether Home was ever up and pressable on a CrazyGames launch, the longest time the
// screen did not change during the boot and during the match load (the screencast's gaps), and any
// clipped text (an element whose words run past its box) in the pre-round, the first seconds of play and
// the loading screen. Exits 1 when the run itself fails or on what is wrong at any machine speed: a page
// error, words that run out of their box, or — with accounts on (the guided match, never --no-accounts
// Quick Play) — the first guided prompt never appearing. The timings (the screencast's gaps, the card's
// moment) stay reported only; prompt PRESENCE gates, its moment does not. --strict (CI) is accepted and
// changes nothing: this is always on.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startQaServer } from './portal-qa-server.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';

const PORT = Number(flag(process.argv, 'port', 3271));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(flag(process.argv, 'dist', resolve(ROOT, 'dist')));
const OUT = resolve(flag(process.argv, 'out', '.shots/firstmin-1'));
const TAG = flag(process.argv, 'tag', 'run');
const [W, H] = String(flag(process.argv, 'size', '1280x720')).split('x').map(Number);
const PORTAL = flag(process.argv, 'portal', '');
const CG = PORTAL === 'crazygames';
const ACCOUNTS = !process.argv.includes('--no-accounts');
const NAME = `${TAG}-${W}x${H}${CG ? '-cg' : ''}${ACCOUNTS ? '' : '-quick'}`;
const executablePath = flag(process.argv, 'chrome', chromePath());
/** A slow machine (software WebGL on a runner): the state waits and the sample sleeps, times this (the guide prompt wait is fixed: see PROMPT_MS). */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
const CAST = resolve(OUT, `cast-${NAME}`);
mkdirSync(CAST, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A plain launch's SDK: no user, no invite, not instant multiplayer; every call answers at once.
const MOCK_SDK = String.raw`(() => {
  const noop = () => {};
  const game = {
    settings: { disableChat: false, muteAudio: false }, isInstantMultiplayer: false, inviteParams: null,
    getInviteParam: () => null, loadingStart: noop, loadingStop: noop, gameplayStart: noop, gameplayStop: noop,
    happytime: noop, updateRoom: noop, leftRoom: noop, inviteLink: () => 'https://www.crazygames.com/game/unkneel',
    addSettingsChangeListener: noop, removeSettingsChangeListener: noop, addJoinRoomListener: noop, removeJoinRoomListener: noop,
  };
  window.CrazyGames = { SDK: {
    environment: 'crazygames', init: async () => {}, game,
    user: { isUserAccountAvailable: true, systemInfo: { device: { type: 'desktop' } }, getUser: async () => null, addAuthListener: noop, showAuthPrompt: async () => null },
    ad: { requestAd: (type, cb) => setTimeout(() => cb?.adError?.({ code: 'other' }), 0) },
    data: { getItem: () => null, setItem: noop, removeItem: noop, clear: noop },
  } };
})();`;

// In the page from its first script on: the app's states, and every 50 ms whether Home is up and could
// take a press (on screen, not covered by the boot splash, its layer not inert).
const PROBE = String.raw`(() => {
  const T = () => Math.round(performance.now());
  window.__fm = { states: [], homeUp: [], lastHome: null, guideSeen: null };
  // First guided-prompt sighting, stamped in a microtask after the DOM mutation (the DS435
  // banner recorder in polish-1-check.mjs): a starved software frame can span the prompt's
  // whole 20 s on-screen rest, so a poll alone can miss a prompt that genuinely showed.
  new MutationObserver(() => {
    if (window.__fm.guideSeen) return;
    const text = document.querySelector('.hud-guide.is-on')?.textContent.replace(/\s+/g, ' ').trim();
    if (text) window.__fm.guideSeen = { text, at: T() };
  }).observe(document, { subtree: true, attributes: true, childList: true, characterData: true }); // document, not documentElement: this probe runs before <html> exists
  setInterval(() => {
    const bl = window.__unkneel;
    const st = bl && bl.state ? bl.state() : 'boot';
    const last = window.__fm.states.at(-1);
    if (!last || last.state !== st) window.__fm.states.push({ t: T(), state: st });
    const menu = document.querySelector('.sh-menu');
    const splash = document.getElementById('boot-splash');
    const covered = !!splash && getComputedStyle(splash).opacity > 0.5;
    const shell = document.getElementById('layer-shell');
    const up = !!menu && menu.offsetParent !== null && getComputedStyle(menu).visibility !== 'hidden' && Number(getComputedStyle(menu).opacity) > 0.5 && !covered && !(shell && shell.inert);
    if (up !== window.__fm.lastHome) { window.__fm.homeUp.push({ t: T(), up }); window.__fm.lastHome = up; }
  }, 50);
})();`;

/** Visible elements whose words run past their box (an ellipsis, or text clipped by overflow). */
const CLIPPED = () => {
  const out = [];
  for (const root of [document.getElementById('layer-hud'), document.getElementById('layer-shell')]) {
    if (!root) continue;
    for (const el of root.querySelectorAll('*')) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      let o = el;
      let shown = true;
      while (o && o !== document.body) {
        const s = getComputedStyle(o);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) {
          shown = false;
          break;
        }
        o = o.parentElement;
      }
      if (!shown) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const over = el.scrollWidth > el.clientWidth + 1 && (cs.textOverflow === 'ellipsis' || cs.overflow !== 'visible' || cs.overflowX !== 'visible');
      const offscreen = r.right > innerWidth + 1 || r.left < -1;
      if (over || offscreen) out.push({ cls: el.className && el.className.baseVal === undefined ? el.className : '', text: el.textContent.trim().slice(0, 60), over, offscreen, w: Math.round(r.width), sw: el.scrollWidth });
    }
  }
  return out;
};

const report = { tag: TAG, size: `${W}x${H}`, portal: PORTAL || null, dist: DIST, shots: [], clipped: {}, gaps: {} };
const qa = await startQaServer({ port: PORT, accounts: ACCOUNTS, distDir: DIST });
// Holds the server's idle kick off for the whole run (see the PROMPT_MS note below): bumps on the
// server object this tool owns, no input sent.
const keepAlive = setInterval(() => {
  for (const room of qa.rooms.rooms.values()) {
    const match = room.match;
    if (!match || match.ended) continue;
    for (const p of match.players.values()) if (p.room && !p.room.isBot) p.lastInputChangeAt = match.time;
  }
}, 2000);
keepAlive.unref(); // never the thing keeping this process alive if launch itself throws
const browser = await chromium.launch({
  executablePath,
  headless: !process.argv.includes('--headed'),
  args: ['--mute-audio', ...glArgs(), `--window-size=${W + 40},${H + 160}`],
});
// Software WebGL (a GPU-less CI runner draws through SwiftShader): frames cost seconds, so the state
// waits and the sleeps that feed the strict clipped samples scale there only (GPU unchanged); the
// guide prompt wait stays fixed at 110 s (see PROMPT_MS). MOVE shows
// after the controls card's CONTROLS_LIVE_MS of live play — wall clock since the controlsCard fix
// (8b021b37), so ~7 s in even at 0.5 FPS. This tool sends no input (shots, sleeps and one
// waitForFunction), and the idle clock the server arms at the first LIVE tick (matchFlow IDLE_KICK_MS
// 120 s) runs through all of it: on a starved runner the scaled state waits, the sample sleeps and the
// screenshots (240 s timeouts each) can spend far more wall time before the prompt wait even starts
// than the old ~12 s budget assumed, and the kick would end the match before the prompt could appear
// — a false miss. So keepAlive (above, from qa's creation to the finally) bumps each human's
// lastInputChangeAt on this tool's own server every 2 s (the onboarding-crowd pattern): no input is
// sent and no prompt is completed, the kick is simply held off while the tool looks. The fixed 110 s
// below is therefore a pure miss-path bound only (the prompt normally appears ~7 s in), never scaled,
// and not a cap tuned to the kick. At --slow 3 (ci.yml) the state waits and samples scale ×3.
const PROMPT_MS = SOFTWARE ? 110000 : 30000;
const SAMPLE_MS = SOFTWARE ? SLOW : 1;

let failed = false;
try {
  const context = await browser.newContext({ viewport: { width: W, height: H } });
  await context.addInitScript(PROBE);
  if (CG) await context.route(SDK_URL, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_SDK }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (what, clip) => {
    const path = resolve(OUT, `${NAME}-${what}.png`);
    // A software WebGL runner can spend seconds on a frame under load; a picture is not a game assertion.
    await page.screenshot({ path, timeout: SOFTWARE ? 240000 : 30000, ...(clip ? { clip } : {}) }).catch((e) => errors.push(`shot ${what}: ${e.message}`));
    report.shots.push(path);
  };
  const state = () => page.evaluate(() => window.__unkneel?.state?.() || 'boot');
  const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel?.state?.()), list, { timeout: SOFTWARE ? timeout * SLOW : timeout, polling: 50 });

  // The screencast: every frame the compositor makes, stamped on arrival (ms after the navigation began).
  const cdp = await context.newCDPSession(page);
  const frames = [];
  let t0 = 0;
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ t: Date.now() - t0, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  t0 = Date.now();
  await page.goto(`http://localhost:${PORT}/${CG ? '?portal=crazygames' : ''}`, { waitUntil: 'commit' });
  // The boot splash, while it loads.
  await sleep(1200);
  await shot('boot-1s');
  await sleep(1800);
  if ((await state()) === 'boot') await shot('boot-3s');

  if (!CG) {
    await waitState(['menu'], 180000);
    await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: 60000 * SLOW });
    await sleep(1800);
    await shot('home');
    const card = await page.evaluate(() => {
      const r = document.querySelector('.sh-home__playwrap')?.getBoundingClientRect();
      return r ? { x: Math.max(0, r.left - 16), y: Math.max(0, r.top - 16), width: r.width + 32, height: r.height + 32 } : null;
    });
    if (card) await shot('play-card', card);
    await page.evaluate(() => document.querySelector('[data-id="play"]').click());
  }
  await waitState(['loading', 'preround', 'live'], 120000);
  const loadAt = Date.now() - t0;
  await sleep(350);
  if ((await state()) === 'loading') {
    await shot('loading-a');
    report.clipped.loading = await page.evaluate(CLIPPED);
  }
  await sleep(650);
  // The loading screen's still a second in: is it the browser's already (a fresh Image of it complete at once), and
  // is its layer up? Wait for the probe image to settle so width is real, not a loading-state 0.
  report.keyArt = await page.evaluate(() => {
    const probe = new Image();
    probe.src = 'keyart/drydock.webp';
    const completeAtOnce = probe.complete;
    const layers = [...document.querySelectorAll('.sh-loading .sh-art__img')];
    const snap = (loaded) => ({ state: window.__unkneel?.state?.(), completeAtOnce, loaded, width: probe.naturalWidth || null, layers: layers.length, on: layers.filter((l) => l.classList.contains('is-on')).length, opacity: layers.map((l) => getComputedStyle(l).opacity) });
    if (probe.complete) return snap(true);
    return new Promise((resolve) => {
      const done = (loaded) => resolve(snap(loaded));
      probe.addEventListener('load', () => done(true), { once: true });
      probe.addEventListener('error', () => done(false), { once: true });
      setTimeout(() => done(probe.complete), 4000);
    });
  });
  await sleep(450);
  if ((await state()) === 'loading') await shot('loading-b');
  await waitState(['preround', 'live'], 120000);
  const matchAt = Date.now() - t0;
  let since = 0;
  for (const ms of [250, 900, 1700]) {
    await sleep(SAMPLE_MS * (ms - since));
    since = ms;
    await shot(`start-${ms}ms`);
    if (ms === 250) report.clipped.preround = await page.evaluate(CLIPPED);
  }
  await waitState(['live'], 60000);
  await sleep(1200 * SAMPLE_MS);
  await shot('live-1s');
  report.clipped.live = await page.evaluate(CLIPPED);
  await sleep(2500 * SAMPLE_MS);
  await shot('live-4s');
  await cdp.send('Page.stopScreencast').catch(() => {});

  // The first guided prompt (MOVE after two still seconds once the cards have gone). The poll is
  // the live read; if a starved frame spanned the prompt's whole rest, the PROBE recorder's
  // latched sighting stands in (it stamps in a microtask after the mutation, so it cannot pass
  // a prompt that never showed) — presence gates below, the moment never does.
  let guideSource = 'poll';
  const guide = await page
    .waitForFunction(() => document.querySelector('.hud-guide.is-on')?.textContent || '', null, { timeout: PROMPT_MS, polling: 100 })
    .then((h) => h.jsonValue())
    .catch(async () => { guideSource = 'latch'; return (await page.evaluate(() => window.__fm.guideSeen).catch(() => null))?.text || ''; });
  report.firstPrompt = guide;
  report.firstPromptSource = guideSource;
  report.firstPromptAt = (await page.evaluate(() => window.__fm.guideSeen).catch(() => null))?.at ?? null;
  if (guide) {
    // Poll path: the prompt is ON right now — clip it for the record. Latch path: it showed and
    // rested during the poll timeout, so no still can catch it (SwiftShader); the latch text +
    // stamp in the report are the evidence, stated honestly rather than a blank full-frame shot.
    const rect = guideSource === 'poll' ? await page.evaluate(() => {
      const el = document.querySelector('.hud-guide.is-on');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, opacity: cs.opacity, visibility: cs.visibility };
    }).catch(() => null) : null;
    report.firstPromptRect = rect;
    // Clip carries ONLY geometry: opacity/visibility above are report data, and an unknown key
    // in Playwright's clip can reject the shot (which the wrong-gate would then fail on). A
    // zero-area rect (collapsed guide mid-fade) must skip the clip too — Playwright rejects
    // width/height <= 0 the same way (run 52035749888: 'Expected options.clip.width > 0').
    if (rect && rect.width > 0 && rect.height > 0) await shot('guide', { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
  }

  // The ping corner: a steady 40, 260 and 420 ms for 6.5 s each (the page's own net, read by the HUD).
  report.ping = {};
  for (const ms of [40, 260, 420]) {
    await page.evaluate((v) => {
      window.__unkneel.ctx.net.getPing = () => v;
    }, ms);
    await sleep(6500);
    const corner = await page.evaluate(() => {
      const el = document.querySelector('.hud-net__stat');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { text: el.textContent, hidden: el.classList.contains('is-hidden') || cs.display === 'none' || Number(cs.opacity) < 0.05, warn: el.classList.contains('is-warn'), bad: el.classList.contains('is-bad'), color: getComputedStyle(el.querySelector('.hud-net__num') || el).color };
    });
    report.ping[ms] = corner;
    await shot(`ping-${ms}`, { x: W - 260, y: 0, width: 260, height: 90 });
  }

  // The timeline and the screen's longest stand-stills (the boot: navigation to the app's first state
  // past boot; the match load: loading to the pre-round).
  const fm = await page.evaluate(() => window.__fm);
  report.states = fm.states;
  report.homeUp = fm.homeUp;
  report.homeEverPressable = CG ? fm.homeUp.some((h) => h.up) : null;
  const bootEnd = fm.states.find((s) => s.state !== 'boot')?.t ?? 0;
  const gap = (from, to) => {
    let worst = 0;
    let at = from;
    const inside = frames.filter((f) => f.t >= from && f.t <= to);
    for (let i = 1; i < inside.length; i++) {
      const d = inside[i].t - inside[i - 1].t;
      if (d > worst) {
        worst = d;
        at = inside[i - 1].t;
      }
    }
    return { worstMs: worst, at, frames: inside.length };
  };
  // The first painted frame of the splash, to the end of the boot (page time and our time differ a little).
  const firstFrame = frames[0]?.t ?? 0;
  report.gaps.boot = gap(firstFrame, Math.max(firstFrame, bootEnd));
  report.gaps.matchLoad = gap(loadAt, matchAt);
  report.loadAt = loadAt;
  report.matchAt = matchAt;
  for (const f of frames.filter((x) => x.t <= matchAt + 7000)) writeFileSync(resolve(CAST, `${String(f.t).padStart(6, '0')}.jpg`), Buffer.from(f.data, 'base64'));
  report.errors = errors;
  await context.close();
} catch (err) {
  failed = true;
  report.failure = String(err && err.stack ? err.stack : err);
  console.error(err);
} finally {
  clearInterval(keepAlive);
  writeFileSync(resolve(OUT, `${NAME}.json`), JSON.stringify(report, null, 2));
  await browser.close().catch(() => {});
  await qa.close().catch(() => {});
}
console.log(JSON.stringify({ name: NAME, keyArt: report.keyArt, homeEverPressable: report.homeEverPressable, gaps: report.gaps, clipped: Object.fromEntries(Object.entries(report.clipped).map(([k, v]) => [k, (v || []).map((c) => c.text)])), firstPrompt: report.firstPrompt, ping: report.ping, errors: (report.errors || []).slice(0, 5) }, null, 1));
// What is wrong at any machine speed fails the run: the page's errors, clipped words, and — with
// accounts on, where PLAY is the guided match — the first guided prompt never appearing (seen by
// poll or recorder). With --no-accounts PLAY is ordinary Quick Play: no prompt is ever expected.
// Timings (gaps, the prompt's moment) stay reported only.
const wrong = failed ? [] : [...(report.errors || []).map((e) => `page error: ${e}`), ...Object.entries(report.clipped).flatMap(([at, list]) => (list || []).map((c) => `clipped in ${at}: "${c.text}"`)), ...(ACCOUNTS && !report.firstPrompt ? ['no first guided prompt (.hud-guide.is-on never seen)'] : [])];
for (const w of wrong) console.log(`FAIL  ${w}`);
console.log(failed || wrong.length ? `\nFAIL (${failed ? 'the run failed' : wrong.length})` : '\nPASS');
process.exit(failed || wrong.length ? 1 : 0);
