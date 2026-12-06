// The Arsenal Board with seven primaries: does a card name still fit? A real browser, a real board.
// The primary row is one column per gun (CONTRACT 9.12), so a seventh gun narrows every card: this
// measures the board at the widths that matter and writes the picture to look at.
//   PORT=3171 node server/index.js                       (never port 3000: the live game)
//   node tools/board-width-check.mjs http://localhost:3171 <outDir> [width,height ...]
// For every width: the board is opened, the picture is written, and every primary card's name is
// measured (the name is clipped with an ellipsis when it does not fit: scrollWidth > clientWidth).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3171';
const outDir = process.argv[3];
const sizes = process.argv.slice(4).map((s) => s.split('x').map(Number));
if (!outDir || !sizes.length) throw new Error('usage: node board-width-check.mjs <base> <outDir> <w>x<h> ...');
fs.mkdirSync(outDir, { recursive: true });

const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;

for (const [w, h] of sizes) {
  const context = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?mute=1`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
  await page.waitForFunction(() => window.__bl?.ctx?.net?.getStatus?.() === 'open', null, { timeout: 60000 });
  await sleep(700);
  await page.click('.sh-home__tile--loadout');
  await page.waitForFunction(() => window.__bl?.ctx?.shell?.getPanel?.() === 'loadout', null, { timeout: 30000 });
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
    const row = document.querySelector('.sh-cards--primary') || document.querySelector('.sh-board__row--primary');
    const cards = [...document.querySelectorAll('.sh-card')].map((c) => {
      const n = c.querySelector('.sh-card__name');
      const k = c.querySelector('.sh-card__class');
      const sh = c.querySelector('.sh-card__short');
      const s = c.querySelector('.sh-card__sub');
      return {
        id: c.dataset.id,
        name: n?.textContent?.trim() ?? '',
        clsText: k?.textContent?.trim() ?? '',
        clsNeed: measure(k, sh).text,
        clsHave: measure(k, sh).room,
        clsSaid: measure(k, sh).said,
        nameNeed: measure(n).text,
        nameHave: measure(n).room,
        k: getComputedStyle(document.querySelector('.sh-root') || document.documentElement).getPropertyValue('--sh-k').trim(),
        nameClipped: clipped(n),
        class: k?.textContent?.trim() ?? '',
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
  await page.screenshot({ path: path.join(outDir, `board-${tag}.png`) });
  const names = info.cards.map((c) => `${c.id}:${c.name}`);
  const clipped = info.cards.filter((c) => c.nameClipped || c.classClipped || c.subClipped);
  console.log(`\n== ${tag} ==  cols: ${info.rowCols}`);
  console.log(`   --sh-k: ${info.cards[0]?.k}   page overflow-x: ${info.pageOverflowX}   board overflow-x: ${info.boardOverflowX}   row overflow: ${info.rowOverflow}`);
  for (const c of info.cards) {
    console.log(`   ${c.id.padEnd(9)} ${String(c.name).padEnd(16)} w=${String(c.w).padStart(3)}  says ${String(c.clsSaid).padEnd(16)} cls ${String(c.clsNeed).padStart(6)}/${String(c.clsHave).padStart(4)} name ${String(c.nameNeed).padStart(6)}/${String(c.nameHave).padStart(4)} ${c.nameClipped || c.classClipped || c.subClipped ? 'CLIPPED' : 'fits'}`);
  }
  console.log(`   names: ${names.join(' | ')}`);
  if (errors.length) console.log('   page errors: ' + errors.slice(0, 3).join(' | '));
  if (clipped.length || info.pageOverflowX || info.boardOverflowX) {
    bad++;
    console.log(`   -> ${tag}: ${clipped.length} clipped card(s)${clipped.map((c) => c.id).join(',')}`);
  }
  await context.close();
}

await browser.close();
console.log(`\n${bad === 0 ? 'ALL WIDTHS FIT' : bad + ' WIDTH(S) WITH A PROBLEM'}`);
process.exit(bad === 0 ? 0 : 1);