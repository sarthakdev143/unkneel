#!/usr/bin/env node
// The post-match SCOREBOARD's rows in a real browser (CONTRACT 9.12; the report's view is
// client/src/ui/shell/matchReport.js, its grid client/src/ui/shell/report.css). The board is a CSS
// grid: a row is the name plus one cell per column, and a cell with no track of its own wraps onto
// a second line under the name - the owner's "the rows aren't aligned" (2026-12-08). This drives the
// viewer's scoreboard preview in both of its shapes - a team mode's two tables, one a side, and
// Deathmatch's one wide table - measures every row, and writes the picture to look at.
//   node tools/report-board-check.mjs --out ci-out/report [--viewer <url>] [--port <n>] [--slow N]
// With --viewer, an already-running viewer is used (no dev server is started); otherwise this starts
// its own Vite dev server (the viewer is a dev-only page) and stops it again.
// Exits 1 on any failure.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODE_TEAM_SIZE } from '../shared/constants.js';
import { boardColumns } from '../client/src/ui/shell/reportModel.js';
import { chromePath } from './lib/chrome.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outDir = resolve(flag(args, 'out', 'ci-out/report'));
const port = Number(flag(args, 'port', '5174'));
const viewer = flag(args, 'viewer', '');
const sizes = flag(args, 'sizes', '1280x720,1920x1080').split(',').map((s) => s.split('x').map(Number));
// Software WebGL (a CI runner) spends seconds on a frame; the board is checked from the DOM, the
// pictures are for looking at, so a capture that times out is logged and the sweep continues.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// --slow N (software only; ci.yml passes 3, software defaults to 3) scales the viewer's ready wait
// and the board-row wait via waitMs; the node fetch-poll and the dwell stay raw.
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 60000;
mkdirSync(outDir, { recursive: true });

/**
 * The two shapes the report's board has, and the mode each preview is of: a mode with sides
 * (Classic) shows a table a side, a mode without (Deathmatch) one wide table, with room for the
 * headshots column. The mode says which shape it is, so nothing here is fitted to one sample.
 */
const VIEWS = [
  { id: 'postmatch:board', mode: 'tdm' },
  { id: 'postmatch:fullboard', mode: 'ffa' },
];

const results = [];
const shots = { written: 0, failed: 0 };
/** The house's line: PASS or FAIL, with the detail that says why. */
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The Vite dev server the viewer needs (the viewer is a dev-only page, not in the build). */
function startDevServer() {
  const vite = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  // Never proxy to 3000 (the live game): vite.config defaults SERVER_PORT to 3000 when PORT is unset.
  // This tool boots no game server (the viewer fixtures are mock data, no live /api needed), so /api
  // goes to a dead port instead.
  const child = spawn(process.execPath, [vite, '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
    env: { ...process.env, VITE_PORT: String(port), PORT: '9' },
  });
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

const { browser } = await bootPage({
  argv: args,
  executablePath: chromePath(),
  headedMode: 'always-headless',
  headlessArg: 'none',
  launchOnly: true,
});
try {
  for (const [width, height] of sizes) {
    const tag = `${width}x${height}`;
    for (const view of VIEWS) {
      // A mode with sides has a table a side; a mode without has one wide table.
      const sides = MODE_TEAM_SIZE[view.mode] ? 2 : 1;
      const wide = sides === 1;
      // The columns the report's board shows for that mode (the client's own table, not a copy).
      const header = ['Player', ...boardColumns(wide, view.mode).map(([short]) => short)].join(' ');
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/dev/viewer.html?asset=ui:${view.id}`);
      await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
      await page.waitForSelector('.sh-pb__row', { timeout: waitMs(60000) });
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

      check(`${tag} ${view.mode}: ${sides === 2 ? 'a table a side' : 'one wide table'}`, boards.length === sides, `${boards.length} boards`);
      const labels = boards[0]?.head.map((h) => h.text).join(' ') || '';
      check(`${tag} ${view.mode}: the board's columns are "${header}"`, labels === header, labels);
      for (const [i, b] of boards.entries()) {
        check(`${tag} ${view.mode}: board ${i} carries the ${wide ? 'wide' : 'team'} grid`, wide ? b.cls.includes('sh-pb--wide') : !b.cls.includes('sh-pb--wide'), b.cls);
        check(`${tag} ${view.mode}: board ${i}: the header is one line`, new Set(b.head.map((h) => Math.round(h.top))).size === 1, `${b.head.length} cells`);
        const widths = b.rows.map((r) => r.cells.length);
        check(`${tag} ${view.mode}: board ${i}: every row has the header's cells`, widths.every((n) => n === b.head.length), widths.join(','));
        const lines = b.rows.map((r) => r.lines);
        check(`${tag} ${view.mode}: board ${i}: no figure wrapped onto a second line`, lines.every((n) => n === 1), lines.join(','));
        const spill = b.rows.flatMap((r) => r.cells.filter((c) => c.textWidth > c.width + 1).map((c) => c.text));
        check(`${tag} ${view.mode}: board ${i}: no figure spills out of its track`, spill.length === 0, spill.join(' '));
        const cut = b.rows.filter((r) => r.nameCut).length;
        check(`${tag} ${view.mode}: board ${i}: no name is cut`, cut === 0, `${cut} cut`);
      }
      check(`${tag} ${view.mode}: no page errors`, errors.length === 0, errors.join('; '));

      const shot = async (what, target, file) => {
        try {
          await target.screenshot({ path: file, timeout: SHOT_TIMEOUT, animations: 'disabled' });
          shots.written++;
          console.log(`SHOT  ${file}`);
        } catch (e) {
          shots.failed++;
          console.log(`INFO  screenshot ${what} failed: ${e.message}`);
        }
      };
      await shot('debrief', page, resolve(outDir, `debrief-${view.mode}-${tag}.png`));
      const boardsEl = await page.$('.sh-rp__boards');
      if (boardsEl) await shot('board', boardsEl, resolve(outDir, `board-${view.mode}-${tag}.png`));
      await page.close();
    }
  }
} finally {
  await browser.close();
  if (server) server.kill();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`INFO  screenshots written ${shots.written}, failed ${shots.failed}${SOFTWARE ? ' (software WebGL)' : ''}`);
console.log(`${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
