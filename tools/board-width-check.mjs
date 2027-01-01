// The Arsenal Board: does every card name still fit? A real browser, a real board.
// The primary row is one column per gun (CONTRACT 9.12), so adding a gun narrows every card: this
// measures the board at the widths that matter and writes the picture to look at.
//   node tools/board-width-check.mjs --boot=3171 --out=.shots/board --sizes=1180x700,900x600
//   node tools/board-width-check.mjs --url=http://localhost:3171 --out=.shots/board --sizes=1180x700
// The old positional form keeps working: <base> <outDir> <w>x<h> ... (flags win per field).
// For every width: the board is opened, the picture is written, and every primary card's name is
// measured (the name is clipped with an ellipsis when it does not fit: scrollWidth > clientWidth).
// --slow N (software WebGL only): scales the frame-spanning waits and the evidence screenshot
// timeout (240 s × --slow on software, 720 s at CI --slow 3); GPU budgets are unchanged. Dwell sleeps stay raw.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath } from './lib/chrome.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { flag, parseFlags } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';

export const BOARD_WIDTH_USAGE = 'usage: node board-width-check.mjs [--boot[=<port>] | --url=<base>] --out=<outDir> --sizes=<w>x<h>[,<w>x<h> ...]';

/**
 * Size tokens ("1180x700") to [w, h] pairs; junk tokens drop out.
 * @param {string | string[]} input a comma list or positional tokens
 * @returns {[number, number][]}
 */
export function parseSizes(input) {
  const tokens = Array.isArray(input) ? input : String(input).split(',');
  const out = [];
  for (const t of tokens) {
    const m = /^(\d+)x(\d+)$/.exec(String(t).trim());
    if (m) out.push([Number(m[1]), Number(m[2])]);
  }
  return out;
}

/**
 * The tool's argv (Tier 5.6: the one tools dialect, with the old positional form kept).
 * Flags win per field over positionals. `base` is null when --boot must supply it.
 * @param {string[]} argv
 * @returns {{base: string | null, outDir: string, sizes: [number, number][], boot: number | null}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  // --slow is read in space form by flag(), which takes the next token when it exists and is
  // not a flag: the same token is its value, never a positional (`--slow 3 <base>` keeps <base>).
  const pos = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--slow');
  const boot = flags.boot === undefined ? null : flags.boot === true ? 0 : Number(flags.boot);
  // Positionals fill only the fields no flag set, in order (critic LOW: mixed forms used
  // to misassign — `--url=X <out> <size>` read the out dir as the size list's predecessor).
  // A leading http:// positional is always the base slot, flag or --boot notwithstanding.
  let i = 0;
  const fromFlags = (v) => (typeof v === 'string' && v) || null;
  const urlFlag = fromFlags(flags.url);
  const looksLikeBase = !!pos[0] && /^https?:\/\//.test(pos[0]);
  const baseFromPos = pos[0] && (looksLikeBase || (!urlFlag && boot === null)) ? pos[i++] : null;
  const base = urlFlag || baseFromPos || null;
  const outDir = fromFlags(flags.out) || fromFlags(flags.shots) || pos[i++] || null;
  const sizes = typeof flags.sizes === 'string' && flags.sizes ? parseSizes(flags.sizes) : parseSizes(pos.slice(i));
  if (!outDir || !sizes.length) throw new Error(BOARD_WIDTH_USAGE);
  return { base, outDir, sizes, boot };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  /** A slow machine (software WebGL on a runner): the frame-spanning budgets, times this. */
  const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
  const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
  const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
  const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
  // A software frame can spend minutes on a composited capture; a picture is evidence, never a verdict,
  // so a failed one is recorded and the width check goes on.
  const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
  const shotErrors = [];
  const { base: wanted, outDir, sizes, boot } = resolveArgs(process.argv.slice(2));
  const booted = boot !== null ? await bootToolServer({ port: boot }) : null;
  const base = (wanted || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3171')).replace(/\/$/, '');
  fs.mkdirSync(outDir, { recursive: true });

  const { browser } = await bootPage({ executablePath: chromePath(), headless: true, headlessArg: 'none', launchOnly: true });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let bad = 0;

  for (const [w, h] of sizes) {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await context.newPage();
    page.setDefaultTimeout(waitMs(30000));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/?mute=1`, { waitUntil: 'load', timeout: waitMs(30000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
    // Dwell after connect (shell settle), not a frame-spanning budget: raw.
    await sleep(700);
    await page.click('.sh-home__tile--loadout');
    await page.waitForFunction(() => window.__unkneel?.ctx?.shell?.getPanel?.() === 'loadout', null, { timeout: waitMs(30000) });
    // Dwell for the panel's cross-fade (wall-clock transition), not a frame-spanning budget: raw.
    await sleep(2200);
    const info = await page.evaluate(() => {
      // The text's own width (a Range over the text node) against the room it has: a clipped line is
      // one whose text is wider than the box it may use.
      const shown = (el) => !!el && getComputedStyle(el).display !== 'none';
      // A card says its class in full or in the shooter's short word (never a cut one): the visible
      // one is the one measured.
      const measure = (full, short) => {
        const el = shown(full) ? full : shown(short) ? short : null;
        if (!el) return { text: 0, room: 0, clip: false, said: '' };
        const cs = getComputedStyle(el);
        const node = el.firstChild;
        let text = 0;
        if (node && node.nodeType === 3) {
          const range = document.createRange();
          range.selectNodeContents(el);
          text = range.getBoundingClientRect().width;
        }
        const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { text: Math.round(text * 10) / 10, room: Math.round(room * 10) / 10, clip: text > room + 0.5, said: el.textContent.trim() };
      };
      const clipped = (full, short) => measure(full, short).clip;
      const row = document.querySelector('.sh-arsenal__row[data-row="primary"] .sh-arsenal__cards');
      const cards = [...document.querySelectorAll('.sh-card')].map((c) => {
        const n = c.querySelector('.sh-card__name');
        const k = c.querySelector('.sh-card__class');
        const sh = c.querySelector('.sh-card__short');
        const s = c.querySelector('.sh-card__sub');
        return {
          id: c.dataset.id,
          name: n?.textContent?.trim() ?? '',
          clsText: k?.textContent?.trim() ?? '',
          class: k?.textContent?.trim() ?? '',
          clsNeed: measure(k, sh).text,
          clsHave: measure(k, sh).room,
          clsSaid: measure(k, sh).said,
          nameNeed: measure(n).text,
          nameHave: measure(n).room,
          k: getComputedStyle(document.querySelector('.sh-root') || document.documentElement).getPropertyValue('--sh-k').trim(),
          nameClipped: clipped(n),
          classClipped: clipped(k, sh),
          sub: s?.textContent?.trim() ?? '',
          subClipped: clipped(s),
          w: Math.round(c.getBoundingClientRect().width),
        };
      });
      const board = document.querySelector('.sh-arsenal') || document.querySelector('.sh-panel--loadout') || document.body;
      const br = board.getBoundingClientRect();
      return {
        cards,
        rowCols: row ? getComputedStyle(row).gridTemplateColumns : '',
        rowOverflow: row ? row.scrollWidth > row.clientWidth + 1 : false,
        boardOverflowX: br.width > innerWidth + 1,
        pageOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
        inner: innerWidth,
      };
    });
    const tag = `${w}x${h}`;
    try {
      await page.screenshot({ path: path.join(outDir, `board-${tag}.png`), timeout: SHOT_MS });
    } catch (err) {
      const why = String(err?.message || err).split('\n')[0];
      shotErrors.push(`${tag}: ${why}`);
      console.log(`   INFO screenshot board-${tag}.png failed: ${why}`);
    }
    const names = info.cards.map((c) => `${c.id}:${c.name}`);
    const clipped = info.cards.filter((c) => c.nameClipped || c.classClipped || c.subClipped);
    console.log(`\n== ${tag} ==  cols: ${info.rowCols}`);
    console.log(`   --sh-k: ${info.cards[0]?.k}   page overflow-x: ${info.pageOverflowX}   board overflow-x: ${info.boardOverflowX}   row overflow: ${info.rowOverflow}`);
    for (const c of info.cards) {
      console.log(`   ${c.id.padEnd(9)} ${String(c.name).padEnd(16)} w=${String(c.w).padStart(3)}  says ${String(c.clsSaid).padEnd(16)} cls ${String(c.clsNeed).padStart(6)}/${String(c.clsHave).padStart(4)} name ${String(c.nameNeed).padStart(6)}/${String(c.nameHave).padStart(4)} ${c.nameClipped || c.classClipped || c.subClipped ? 'CLIPPED' : 'fits'}`);
    }
    console.log(`   names: ${names.join(' | ')}`);
    if (errors.length) console.log('   page errors: ' + errors.slice(0, 3).join(' | '));
    if (errors.length || !info.cards.length || clipped.length || info.pageOverflowX || info.boardOverflowX) {
      bad++;
      console.log(`   -> ${tag}: ${clipped.length} clipped card(s)${clipped.map((c) => c.id).join(',')}`);
    }
    await context.close();
  }

  await browser.close();
  await booted?.close?.();
  const shotNote = shotErrors.length ? `, ${shotErrors.length} screenshot(s) failed (${shotErrors.slice(0, 3).join(' | ').slice(0, 300)})` : '';
  console.log(`\n${bad === 0 ? 'ALL WIDTHS FIT' : bad + ' WIDTH(S) WITH A PROBLEM'}${shotNote}`);
  process.exit(bad === 0 ? 0 : 1);
}
