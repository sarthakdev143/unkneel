#!/usr/bin/env node
// The post-match SCOREBOARD's rows in a real browser (CONTRACT 9.12; the report's view is
// client/src/ui/shell/matchReport.js, its grid client/src/ui/shell/report.css). The board is a CSS
// grid: a row is the name plus one cell per column, and a cell with no track of its own wraps onto
// a second line under the name - the owner's "the rows aren't aligned" (2026-12-08). This drives the
// viewer's Kill Confirmed preview (six figures: K, D, A, C, DMG, Pts), measures every row, and writes
// the picture to look at.
//   node tools/report-board-check.mjs --out ci-out/report [--viewer <url>] [--port <n>]
// With --viewer, an already-running viewer is used (no dev server is started); otherwise this starts
// its own Vite dev server (the viewer is a dev-only page) and stops it again.
// Exits 1 on any failure.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromePath, glArgs } from './lib/chrome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const outDir = resolve(flag('--out', 'ci-out/report'));
const port = Number(flag('--port', '5174'));
const viewer = flag('--viewer', '');
const sizes = flag('--sizes', '1280x720,1920x1080').split(',').map((s) => s.split('x').map(Number));
mkdirSync(outDir, { recursive: true });

const results = [];
/** The house's line: PASS or FAIL, with the detail that says why. */
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The Vite dev server the viewer needs (the viewer is a dev-only page, not in the build). */
function startDevServer() {
  const vite = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  const child = spawn(process.execPath, [vite, '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  return child;
}

/** Waits for the viewer to answer. */
async function waitForViewer(url, timeoutMs = 90000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${url}/dev/viewer.html`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  return false;
}

const base = viewer || `http://127.0.0.1:${port}`;
let server = null;
if (!viewer) {
  server = startDevServer();
  if (!(await waitForViewer(base))) {
    console.log(`FAIL  the viewer at ${base} never came up`);
    if (server) server.kill();
    process.exit(1);
  }
}

const browser = await chromium.launch({ executablePath: chromePath(), args: glArgs() });
try {
  for (const [width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/dev/viewer.html?asset=ui:postmatch:killconfirmed`);
    await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: 120000 });
    await page.waitForSelector('.sh-pb__row', { timeout: 60000 });
    await page.waitForTimeout(1200);

    const boards = await page.evaluate(() => {
      const out = [];
      for (const b of document.querySelectorAll('.sh-pb')) {
        const head = [...b.querySelector('.sh-pb__cols').children].map((c) => {
          const r = c.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(c);
          return { text: c.textContent, top: r.top, left: r.left, width: r.width, textWidth: range.getBoundingClientRect().width };
        });
        const rows = [...b.querySelectorAll('.sh-pb__row')].map((row) => {
          const cells = [...row.children].map((c) => {
            const r = c.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(c);
            return { text: c.textContent, top: r.top, left: r.left, width: r.width, textWidth: range.getBoundingClientRect().width };
          });
          const name = row.querySelector('.sh-pb__player');
          return {
            cells,
            lines: new Set(cells.map((c) => Math.round(c.top))).size,
            height: row.getBoundingClientRect().height,
            nameCut: !!name && name.scrollWidth > name.clientWidth + 1,
          };
        });
        out.push({ cls: b.className, head, rows });
      }
      return out;
    });

    const tag = `${width}x${height}`;
    check(`${tag}: two team boards`, boards.length === 2, `${boards.length} boards`);
    const labels = boards[0]?.head.map((h) => h.text).join(' ') || '';
    check(`${tag}: the board has the confirms column`, labels === 'Player K D A C DMG Pts', labels);
    for (const [i, b] of boards.entries()) {
      check(`${tag}: board ${i} carries the Kill Confirmed grid`, b.cls.includes('sh-pb--confirms'), b.cls);
      check(`${tag}: board ${i}: the header is one line`, new Set(b.head.map((h) => Math.round(h.top))).size === 1, `${b.head.length} cells`);
      const widths = b.rows.map((r) => r.cells.length);
      check(`${tag}: board ${i}: every row has the header's cells`, widths.every((n) => n === b.head.length), widths.join(','));
      const lines = b.rows.map((r) => r.lines);
      check(`${tag}: board ${i}: no figure wrapped onto a second line`, lines.every((n) => n === 1), lines.join(','));
      const spill = b.rows.flatMap((r) => r.cells.filter((c) => c.textWidth > c.width + 1).map((c) => c.text));
      check(`${tag}: board ${i}: no figure spills out of its track`, spill.length === 0, spill.join(' '));
      const cut = b.rows.filter((r) => r.nameCut).length;
      check(`${tag}: board ${i}: no name is cut`, cut === 0, `${cut} cut`);
    }
    check(`${tag}: no page errors`, errors.length === 0, errors.join('; '));

    await page.screenshot({ path: resolve(outDir, `debrief-killconfirmed-${tag}.png`), timeout: 60000, animations: 'disabled' });
    const boardsEl = await page.$('.sh-rp__boards');
    if (boardsEl) await boardsEl.screenshot({ path: resolve(outDir, `board-killconfirmed-${tag}.png`), timeout: 60000, animations: 'disabled' });
    console.log(`SHOT  ${resolve(outDir, `board-killconfirmed-${tag}.png`)}`);
    await page.close();
  }
} finally {
  await browser.close();
  if (server) server.kill();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
