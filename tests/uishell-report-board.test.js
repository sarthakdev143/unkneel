// The Match report's SCOREBOARD grid (2026-12-08; the owner: "the rows aren't aligned"). The board is a
// CSS grid: a row is the name plus one cell per column of boardColumns(). A cell with no track of its own
// wraps onto a second line, under the name, so the rows stop lining up. Kill Confirmed has a column more
// than the other team modes (the confirms), so it takes the grid built for it (.sh-pb--confirms). This pins
// the two halves together: the cells the view builds, and the tracks the style sheet gives them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { installDom, textOf } from './support/v3dom.js';
import { MODE_IDS, TEAM, isTeamMode, isRoundMode } from '../shared/constants.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss ? await import('../client/src/ui/shell/matchReport.js') : null;
const model = canStubCss ? await import('../client/src/ui/shell/reportModel.js') : null;
const cssText = () => readFileSync(new URL('../client/src/ui/shell/report.css', import.meta.url), 'utf8');

// ----------------------------------------------------------------- fixtures ---

/** A row of the board: the figures the columns read, the same for every mode. */
const FIGURE = {
  kills: 12, deaths: 6, assists: 3, score: 1400, headshots: 4, bestStreak: 5,
  shots: 120, hits: 50, damage: 1100, damageTaken: 900, aliveMs: 300000,
  rises: 0, finishes: 0, downs: 0, drops: 0, bleedOuts: 0, confirms: 7, denies: 2,
};
const player = (id, name, team) => ({ id, name, team, isBot: false, ...FIGURE, weapons: [], medals: {} });

/** A finished match in a mode: two rows on one side and one on the other (a team mode), or three free. */
const resultOf = (mode) => {
  const teams = isTeamMode(mode);
  const rows = teams
    ? [player(1, 'Vik', TEAM.ALPHA), player(2, 'Halden', TEAM.ALPHA), player(3, 'Rook', TEAM.BRAVO)]
    : [player(1, 'Vik', TEAM.NONE), player(2, 'Halden', TEAM.NONE), player(3, 'Rook', TEAM.NONE)];
  return {
    matchId: 1, mode, mapId: 'drydock', reason: 'score', durationMs: 420000,
    draw: false, winnerTeam: teams ? TEAM.ALPHA : TEAM.NONE, winnerId: teams ? 0 : 1,
    teamScores: teams ? [30, 22] : [0, 0], mvpId: 1, rows,
  };
};

/** The report's boards for a mode, built by the real view (matchReport.js) on the small DOM. */
function boardsOf(mode) {
  const dom = installDom();
  try {
    const report = mod.createMatchReport({ sound: () => {}, base: './' });
    dom.doc.body.append(report.el);
    report.render(resultOf(mode), 1, { motion: false, now: 0, fresh: true });
    return [...report.el.querySelectorAll('.sh-pb')].map((el) => ({
      el,
      header: el.querySelector('.sh-pb__cols'),
      totalLabel: el.querySelector('.sh-pb__totallabel'),
      rows: [...el.querySelectorAll('.sh-pb__row')],
    }));
  } finally {
    dom.restore();
  }
}

/** The cells of a grid row: the elements it holds (its name, then one per figure). */
const cellsOf = (row) => row.children.filter((c) => c.nodeType === 1);

// ------------------------------------------------------------- the style sheet ---

/** The style sheet's rules: {selectors, body, conditional} (conditional: inside an @media or @keyframes). */
function cssRules(text, conditional = false) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  while (i < clean.length) {
    const open = clean.indexOf('{', i);
    if (open < 0) break;
    const prelude = clean.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < clean.length && depth > 0) {
      if (clean[j] === '{') depth++;
      else if (clean[j] === '}') depth--;
      j++;
    }
    const body = clean.slice(open + 1, j - 1);
    if (prelude.startsWith('@')) rules.push(...cssRules(body, true));
    else rules.push({ selectors: prelude.split(',').map((s) => s.trim()).filter(Boolean), body, conditional });
    i = j;
  }
  return rules;
}

/** The selector of a rule that gives a board row its grid. */
const BOARD_SELECTOR = /^\.sh-pb__(cols|row)$/;
/** The variant classes a board can carry, and the one that names its grid. */
const VARIANTS = ['sh-pb--wide', 'sh-pb--confirms'];

/**
 * The rule that gives the board its grid: the most specific one that applies to it (the base rule for
 * every board, the variant rule for the board that carries the variant class).
 */
function gridRule(rules, board) {
  let best = null;
  for (const rule of rules) {
    if (rule.conditional) continue;
    if (!/grid-template-columns\s*:/.test(rule.body)) continue;
    const applied = [];
    let spec = -1;
    for (const sel of rule.selectors) {
      const parts = sel.split(/\s+/);
      const target = parts[parts.length - 1];
      if (!BOARD_SELECTOR.test(target)) continue;
      const ancestors = parts.slice(0, -1);
      if (!ancestors.every((a) => /^\.[\w-]+$/.test(a) && board.classList.contains(a.slice(1)))) continue;
      applied.push(sel);
      spec = Math.max(spec, ancestors.length);
    }
    if (spec < 0) continue;
    if (!best || spec >= best.spec) best = { spec, applied, body: rule.body };
  }
  return best;
}

/** How many tracks a grid-template-columns value declares (minmax(0, 1fr) is one track, not two). */
function tracks(value) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') { depth++; cur += ch; continue; }
    if (ch === ')') { depth--; cur += ch; continue; }
    if (depth === 0 && /\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ''; }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out.reduce((n, t) => {
    const m = /^repeat\(\s*(\d+)\s*,/.exec(t);
    return n + (m ? Number(m[1]) : 1);
  }, 0);
}

// ------------------------------------------------------------------ the tests ---

test('the SCOREBOARD board names the team total: the rounds the side has won, never the kills', opts, async () => {
  for (const mode of MODE_IDS) {
    const boards = boardsOf(mode);
    for (const board of boards) {
      if (!isTeamMode(mode)) {
        assert.equal(board.totalLabel, null, `${mode}: no sides, so no team total to name`);
        continue;
      }
      assert.ok(board.totalLabel, `${mode}: the team's total is named`);
      assert.equal(textOf(board.totalLabel), 'ROUNDS', `${mode}: the total is the rounds the side has won`);
    }
  }
  // The confirms keep their own column in Kill Confirmed: the old CONFIRMS label is gone, the C column stays.
  const kc = boardsOf('killconfirmed');
  const heads = cellsOf(kc[0].header).map((c) => textOf(c));
  assert.ok(heads.includes('C'), `the confirms keep their own column: ${heads.join(' ')}`);
  assert.ok(!heads.includes('CONFIRMS'), 'and the old total label is not a column');
});

test('the SCOREBOARD board: every mode has a grid track for every cell, or a figure wraps onto a second line', opts, async () => {
  const rules = cssRules(cssText());
  for (const mode of MODE_IDS) {
    const wide = !isTeamMode(mode);
    const columns = model.boardColumns(wide, mode);
    const cells = 1 + columns.length;
    const boards = boardsOf(mode);
    assert.equal(boards.length, wide ? 1 : 2, `${mode}: the board count (one table, or one per side)`);
    // the grid the mode needs: the shared one, the wide one, or the one built for the confirms
    const wanted = mode === 'killconfirmed' ? 'sh-pb--confirms' : wide ? 'sh-pb--wide' : '';
    for (const board of boards) {
      for (const variant of VARIANTS) {
        const has = board.el.classList.contains(variant);
        assert.equal(has, variant === wanted, `${mode}: the board ${has ? 'carries' : 'does not carry'} ${variant}`);
      }
      assert.ok(board.header, `${mode}: the board has a header row`);
      assert.equal(cellsOf(board.header).length, cells, `${mode}: the header row has ${cellsOf(board.header).length} cells, it must have ${cells}`);
      assert.ok(board.rows.length > 0, `${mode}: the board has rows`);
      for (const row of board.rows) {
        assert.equal(cellsOf(row).length, cells, `${mode}: a row has ${cellsOf(row).length} cells, it must have ${cells}`);
        const first = cellsOf(row)[0];
        assert.ok(first.classList.contains('sh-pb__who'), `${mode}: the first cell of a row is the name`);
        assert.equal(row.querySelectorAll('.sh-num').length, columns.length, `${mode}: a row has one figure per column`);
      }
      // the rule that applies to this board must give it a track for every cell
      const grid = gridRule(rules, board.el);
      assert.ok(grid, `${mode}: no grid rule gives the board its tracks`);
      const value = grid.body.match(/grid-template-columns\s*:\s*([^;]+)/)[1];
      const declared = tracks(value);
      assert.equal(declared, cells, `${mode}: the board has ${cells} cells but its grid declares ${declared} tracks: a cell with no track of its own wraps onto a second line`);
      if (wanted) assert.ok(grid.applied.some((s) => s.includes(`.${wanted}`)), `${mode}: the grid that applies must be the ${wanted} one`);
      else assert.ok(grid.applied.every((s) => !/sh-pb--(wide|confirms)/.test(s)), `${mode}: the shared grid applies`);
    }
  }
});

test('the SCOREBOARD grid: the style sheet does not give the board a different grid in a narrow window', opts, () => {
  const rules = cssRules(cssText());
  const offenders = rules.filter((r) => r.conditional && /grid-template-columns\s*:/.test(r.body)
    && r.selectors.some((sel) => BOARD_SELECTOR.test(sel.trim().split(/\s+/).pop())));
  assert.deepEqual(offenders.map((r) => r.selectors), [], 'a conditional rule must not change the grid of a board row');
});
