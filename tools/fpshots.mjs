#!/usr/bin/env node
// First-person contact sheet: every weapon at the hip, aimed and mid-reload, the
// secondary, the knife and a cooked frag, staged offline through the input override.
//
//   node tools/fpshots.mjs --url=http://127.0.0.1:3300 [--out=.shots/fp] [--map=testrange] [--quality=high]
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const flags = parseFlags();
const BASE = String(flags.url || 'http://127.0.0.1:3300').replace(/\/$/, '');
const OUT = resolve(String(flags.out || '.shots/fp'));
const MAP = String(flags.map || 'testrange');
const QUALITY = String(flags.quality || 'high');
const ONLY = flags.only ? String(flags.only).split(',') : null;
mkdirSync(OUT, { recursive: true });

// playwright-core bundles no browser, and Linux has no platform default in chromePath: discover the
// Playwright cache, then the distro's (same list as tools/simparity.mjs).
function findLinuxChrome() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    // Numeric, descending: a plain string sort puts chromium-999 above chromium-1000.
    const dirs = readdirSync(root)
      .filter((x) => /^chromium-\d+$/.test(x))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const d of dirs) {
      for (const tail of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(root, d, tail);
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (existsSync(p)) return p;
  }
}
const B = { FIRE: 128, ADS: 256, RELOAD: 512, MELEE: 1024, LETHAL: 2048 };
const PAIRS = [['kr7', 'p9'], ['warden', 'judge'], ['vesper', 'p9'], ['hammer', 'judge'], ['longbow', 'p9'], ['bulwark', 'judge']];

// --slow is inapplicable here: the launch below is hardcoded to SwiftShader (no GPU path), this is
// an owner-run capture tool with no CI row, and every wall budget it sets is already software-sized by
// design (the 240 s ready wait, until()'s 90 s default, the 20-90 s per-step waits). Not covered: the
// fixed waitForTimeout pacing dwells (500-4000 ms) and snap()'s screenshot, which passes no timeout
// and so takes Playwright's own 30 s default.

const executablePath = chromePath(
  process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)
    ? process.env.CHROME_BIN
    : process.platform === 'win32'
      ? undefined
      : findLinuxChrome(),
);
if (!executablePath) {
  console.error('fpshots: no Chrome found; set CHROME (or CHROME_BIN)');
  process.exit(2);
}
const browser = await chromium.launch({
  executablePath, headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
let failed = false;
page.on('pageerror', (e) => { failed = true; console.log('[pageerror]', e.message); });
await page.goto(`${BASE}/?offline=1&map=${MAP}&mute=1&quality=${QUALITY}`);
await page.waitForFunction(() => window.__unkneel?.ready, null, { timeout: 240000, polling: 500 });
await page.evaluate(() => {
  window.__fp = { buttons: 0, slot: 0 };
  const out = { buttons: 0, dx: 0, dy: 0, slot: 0 };
  window.__unkneel.ctx.input.setOverride(() => {
    out.buttons = window.__fp.buttons;
    out.slot = window.__fp.slot;
    return out;
  });
});
const ls = () => page.evaluate(() => {
  const s = window.__unkneel.ctx.game.getLocalState();
  return { w: [...s.weapons], slot: s.slot, sw: s.switchTimer, eq: s.equipPhase, ads: s.adsProgress, rp: s.reloadPhase, rt: s.reloadTimer, ammo: [...s.ammo], cook: s.cookTimer, melee: s.meleeTimer, alive: s.alive, cy: s.cycleTimer, fc: s.fireCooldown };
});
const set = (buttons, slot) => page.evaluate(([b, s]) => { window.__fp.buttons = b; if (s !== undefined) window.__fp.slot = s; }, [buttons, slot]);
async function until(pred, what, timeout = 90000) {
  const end = Date.now() + timeout;
  let s;
  while (Date.now() < end) {
    s = await ls();
    if (pred(s)) return s;
    await page.waitForTimeout(150);
  }
  console.log(`timeout waiting for ${what}: ${JSON.stringify(s)}`);
  failed = true;
  return s;
}
const snap = async (name) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log('SHOT', name);
};

for (const [primary, secondary] of PAIRS) {
  if (ONLY && !ONLY.includes(primary)) continue;
  await set(0, 0);
  await page.evaluate(([p, s]) => window.__unkneel.ctx.events.emit('ui:setloadout', { loadout: { primary: p, secondary: s, tactical: 'flash' } }), [primary, secondary]);
  await until((s) => s.w[0] === primary && s.slot === 0 && s.sw <= 0 && s.eq === 0, `${primary} equipped`);
  await page.waitForTimeout(1500);
  await snap(`${primary}-hip`);
  await set(B.ADS);
  await until((s) => s.ads >= 0.99, `${primary} aimed`);
  await page.waitForTimeout(800);
  await snap(`${primary}-ads`);
  // A few rounds so a reload is allowed, then reload and catch it mid-way.
  await set(B.FIRE);
  await page.waitForTimeout(1500);
  await set(0);
  // A pump or bolt still cycling ignores the reload key, as in the game.
  await until((s) => s.cy <= 0 && s.fc <= 0, `${primary} settled after firing`, 60000);
  await set(B.RELOAD);
  const r = await until((s) => s.rp !== 0, `${primary} reloading`, 20000);
  await set(0);
  await page.waitForTimeout(primary === 'hammer' ? 900 : 1400);
  await snap(`${primary}-reload`);
  await until((s) => s.rp === 0, `${primary} reload done`, 90000);
  console.log(primary, 'reload phase seen', r.rp);
  // Secondary.
  await set(0, 1);
  await until((s) => s.slot === 1 && s.sw <= 0, `${secondary} drawn`);
  await page.waitForTimeout(1200);
  await snap(`${primary}-${secondary}-hip`);
  await set(0, 0);
  await until((s) => s.slot === 0 && s.sw <= 0, `${primary} back`);
}

if (!ONLY) {
  // Knife, mid-swing.
  await set(B.MELEE);
  await until((s) => s.melee > 0, 'knife swing', 20000);
  await set(0);
  await page.waitForTimeout(500);
  await snap('knife');
  await until((s) => s.melee <= 0 && s.sw <= 0, 'knife done');
  await page.waitForTimeout(1500);
  // Frag held and cooking.
  await set(B.LETHAL);
  await until((s) => s.cook > 0.4, 'frag cooking', 30000);
  await snap('frag-cook');
  await set(0);
  await page.waitForTimeout(4000);
  // Mouse released: the paused, unlocked state.
  await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
  await page.waitForTimeout(2500);
  await snap('unlocked');
}
console.log('errors', JSON.stringify(await page.evaluate(() => window.__unkneel.errors)));
await browser.close();
console.log(failed ? 'fpshots: FAIL' : 'fpshots: OK');
process.exit(failed ? 1 : 0);
