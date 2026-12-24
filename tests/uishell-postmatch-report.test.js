// The Match report (CONTRACT 9.12, 2026-11-23; the owner: "the post match screen didn't show the
// analytics of the match ... detailed, but in a clean way"). The right side of the post-match screen
// (under the buttons on a narrow window) is a report with four tabs, SUMMARY · MEDALS · WEAPONS · SCOREBOARD,
// SUMMARY first; it never goes, it stands complete under reduced motion, and the left column's buttons
// stay live from the first frame. Only what the server records (ResultRow, PROTOCOL 16). Runs the screen
// on the small DOM of tests/support/v3dom.js, as tests/uishell-postmatch-debrief.test.js does.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { installDom, textOf, focusName } from './support/v3dom.js';
import { parseSheet, computed } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
/** Every module resolution the harness made: { spec, parent, url } (the report chunk's load path). */
const resolved = [];
if (canStubCss) {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      const r = nextResolve(specifier, context);
      resolved.push({ spec: specifier, parent: context.parentURL || '', url: r.url });
      return r;
    },
  });
}
const postMod = canStubCss ? await import('../client/src/ui/shell/screenPostmatch.js') : null;
/** Modules screenPostmatch.js pulls in statically (its import graph when loaded). */
const staticGraph = resolved.map((r) => r.url);
const mod = canStubCss
  ? {
      post: postMod,
      keys: await import('../client/src/ui/shell/keys.js'),
      model: await import('../client/src/ui/shell/reportModel.js'),
      fixtures: await import('../client/dev/shellFixtures.js'),
    }
  : null;
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Declaration pins a built element's cascaded value can judge are driven through cssCascade on
// the real built report (the DS339 pattern, as in uishell-phone / uishell-loading-screens): row
// heights, the weapons/board scroll bounds and the narrow / reduced-motion layouts are read off
// elements stood in their real ancestors and state, @media blocks sliced after the base sheet.
// Kept pins say so where they stand: the @media conditions themselves (block() asserts the
// header) and whole-sheet censuses (a cascaded read judges only elements stood in it).
const reportText = css('client/src/ui/shell/report.css');
const postText = css('client/src/ui/shell/postmatch.css');
/** The sheets in load order: screenPostmatch imports postmatch.css, its report chunk report.css. */
const REPORT_RULES = [...parseSheet(postText), ...parseSheet(reportText)];
/** Ancestor chain (root first) of a harness node, as cssCascade nodes (data-* attrs included). */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
  }
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);
/** The body of the block whose header starts with `head`. */
function block(text, head) {
  const at = text.indexOf(head);
  assert.ok(at >= 0, head);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed block');
}
/** The base sheet plus the rules inside the first block whose header starts with `head`. */
function mediaRules(text, head) {
  const body = block(text, head);
  const open = body.indexOf('{');
  return [...parseSheet(text), ...parseSheet(body.slice(open + 1))];
}

const W = (id, kills, shots, hits, headshots, damage) => ({ id, kills, shots, hits, headshots, damage });
const ROWS = [
  {
    id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8, shots: 400, hits: 137,
    damage: 3520, damageTaken: 1980, aliveMs: 432000,
    weapons: [W('kr7', 20, 330, 120, 7, 2900), W('p9', 5, 70, 17, 2, 420), W('knife', 2, 0, 0, 0, 200), W('frag', 0, 0, 0, 0, 0)],
  },
  { id: 2, name: 'Halden', team: TEAM.ALPHA, kills: 19, deaths: 15, assists: 4, headshots: 3, score: 2175, bestStreak: 4, shots: 300, hits: 90, damage: 2400, damageTaken: 2100, aliveMs: 400000, weapons: [W('vesper', 19, 300, 90, 3, 2400)] },
  { id: 3, name: 'Rook', team: TEAM.BRAVO, kills: 21, deaths: 14, assists: 9, headshots: 5, score: 2675, bestStreak: 5, shots: 350, hits: 120, isBot: true, damage: 2800, damageTaken: 2000, aliveMs: 410000, weapons: [W('longbow', 21, 350, 120, 5, 2800)] },
];
const resultOf = (rows = ROWS, o = {}) => ({ matchId: 7, mode: 'tdm', mapId: 'drydock', reason: 'score', durationMs: 512000, teamScores: [50, 43], mvpId: 1, winnerTeam: TEAM.ALPHA, winnerId: 1, draw: false, rows, ...o });

// ------------------------------------------------------------- the model ---

test('report model: four tabs, SUMMARY first, MEDALS second (streaks); Left / Right (and the bumpers) step round the ends', opts, () => {
  const { REPORT_TABS, stepTab } = mod.model;
  assert.deepEqual(REPORT_TABS.map((t) => [t.id, t.label]), [['summary', 'Summary'], ['medals', 'Medals'], ['weapons', 'Weapons'], ['board', 'Scoreboard']]);
  assert.equal(stepTab('summary', 1), 'medals');
  assert.equal(stepTab('medals', 1), 'weapons');
  assert.equal(stepTab('weapons', 1), 'board');
  assert.equal(stepTab('board', 1), 'summary');
  assert.equal(stepTab('summary', -1), 'board');
});

test('report model, SUMMARY: your K / D / A, then one grid (score, accuracy, headshot %, longest streak; damage dealt, damage taken, time alive), the honours', opts, () => {
  const { reportSummary } = mod.model;
  const s = reportSummary(resultOf(), 1);
  assert.deepEqual(s.kda.map((f) => [f.label, f.value]), [['Kills', 27], ['Deaths', 11], ['Assists', 6]]);
  assert.deepEqual(s.grid.map((row) => row.map((c) => [c.label, c.text])), [
    [['Score', '2,950'], ['Accuracy', '34%'], ['Headshot %', '33%'], ['Longest streak', '8']],
    [['Damage dealt', '3,520'], ['Damage taken', '1,980'], ['Time alive', '7:12']],
  ]);
  assert.deepEqual(s.honours.map((m) => m.label), ['MVP', 'Longest streak 8']);
  // Clean: the K / D / A and the grid are all the numbers there are (about 8, in two tiers), never a wall.
  assert.ok(s.kda.length + s.grid.flat().length <= 10);
  // Nothing to divide: "—", never a made-up 0%.
  const dry = ROWS.map((r) => (r.id === 1 ? { ...r, shots: 0, hits: 0, kills: 0, headshots: 0 } : r));
  const d = reportSummary(resultOf(dry), 1).grid[0];
  assert.deepEqual([d[1].text, d[2].text], ['—', '—']);
  assert.equal(reportSummary(resultOf(), 99), null, 'no row of yours: no summary');
  assert.equal(reportSummary(null, 1), null);
});

test('report model, SUMMARY: two rows in every mode', opts, () => {
  const { reportSummary } = mod.model;
  const s = reportSummary(resultOf(ROWS, { mode: 'tdm' }), 1);
  assert.equal(s.grid.length, 2, 'two rows: the score and the damage');
  assert.deepEqual(s.grid.map((row) => row.map((c) => c.key)), [
    ['score', 'accuracy', 'headshots', 'bestStreak'],
    ['damage', 'damageTaken', 'aliveMs'],
  ]);
});

test('report model, WEAPONS: one row per weapon used (unused ones never), the engine render, kills, accuracy, headshots, damage', opts, () => {
  const { reportWeapons } = mod.model;
  const list = reportWeapons(resultOf(), 1);
  assert.deepEqual(list.map((w) => w.id), ['kr7', 'p9', 'knife'], 'the frag that did nothing is not a row');
  assert.deepEqual(list.map((w) => [w.name, w.kills, w.accuracy, w.headshots, w.damage]), [
    ['KR-7', '20', '36%', '7', '2,900'],
    ['P9', '5', '24%', '2', '420'],
    ['Knife', '2', '—', '0', '200'],
  ]);
  assert.equal(list[0].art, 'art/arsenal/kr7.webp', 'the loadout\'s engine render');
  assert.equal(list[2].art, 'art/arsenal/knife.webp');
  assert.deepEqual(reportWeapons(resultOf(), 99), []);
  assert.deepEqual(reportWeapons(resultOf(ROWS.map(({ weapons, ...r }) => r)), 1), [], 'a row without weapons: none');
});

test('report model, SCOREBOARD: today\'s table plus damage; one table (FFA) keeps headshots', opts, () => {
  const { boardColumns } = mod.model;
  // firstrun-1: PTS (its title says Score) so a team's figures leave its name column room beside the other team.
  assert.deepEqual(boardColumns(false).map((c) => c[0]), ['K', 'D', 'A', 'DMG', 'Pts']);
  assert.deepEqual(boardColumns(true).map((c) => c[0]), ['K', 'D', 'A', 'HS', 'DMG', 'Pts']);
  assert.equal(boardColumns(false).at(-1)[1], 'Score');
  assert.equal(boardColumns(false).find((c) => c[0] === 'DMG')[2], 'damage');
});

test('report model, the entrance: the K / D / A first (counting), the grid cell by cell, then the honours; one tick for the numbers, one for the grid, a chime an honour', opts, () => {
  const { summaryPlan, summarySample, summarySounds, REPORT_MOTION } = mod.model;
  const plan = summaryPlan(7, 2);
  assert.deepEqual(plan.beats.map((b) => b.kind), ['kda', 'cell', 'cell', 'cell', 'cell', 'cell', 'cell', 'cell', 'honour', 'honour']);
  const at = plan.beats.map((b) => b.at);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.ok(plan.endAt <= 3500, `over within 3.5 s (${plan.endAt})`);
  assert.equal(summarySample(plan, 0).shown, 0);
  const mid = summarySample(plan, REPORT_MOTION.FIRST_MS + REPORT_MOTION.COUNT_MS / 3);
  assert.ok(mid.count > 0 && mid.count < 1);
  const end = summarySample(plan, plan.endAt);
  assert.deepEqual([end.shown, end.count, end.done], [10, 1, true]);
  assert.deepEqual(summarySounds(plan, -1, plan.endAt), ['tick', 'tick', 'complete', 'complete']);
  assert.deepEqual(summarySounds(plan, at[1], at[3]), [], 'no tick a cell: never a burst');
});

// ------------------------------------------------------------ the screen ---

async function withPost({ rows = ROWS, result = null, reduced = false, narrow = false, late = false, bindings = null, audio = undefined, matchMediaQueries = null } = {}, fn) {
  const dom = installDom();
  if (reduced || narrow) {
    globalThis.matchMedia = (q) => {
      matchMediaQueries?.push(q);
      return { matches: (reduced && /reduced-motion/.test(q)) || (narrow && /max-width|max-height/.test(q)) };
    };
  }
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_PLAY_AGAIN, EV.UI_LEAVE_ROOM, EV.UI_BACK_TO_ROOM]) events.on(ev, (p) => sent.push([ev, p]));
  const prog = mod.fixtures.makeProgress({});
  const res = result || resultOf(rows);
  let given = !late;
  const room = { settings: { isPublic: true }, phase: 'match', players: [{ id: 1, ready: false, onSummary: true }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    input: { getBindings: () => bindings || [{ action: 'forward', group: 'move', codes: ['KeyW'] }, { action: 'jump', group: 'move', codes: ['Space'] }] },
    game: {
      getResult: () => (given ? res : null),
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
      getProgress: () => (given ? prog : null),
      getProfile: () => null,
      getAccountConfig: () => ({ google: '', support: '' }),
    },
    portal: null,
    audio,
  };
  const sounds = [];
  const screen = mod.post.createPostmatchScreen(ctx, { sound: (id) => sounds.push(id), openPanel() {}, isBlocking: () => false });
  dom.doc.body.append(screen.el);
  const keys = mod.keys.createKeys({ roots: [screen.el], scope: () => screen.el, onEscape: () => screen.onEscape?.() || false, onMove() {} });
  keys.setActive(true);
  const q = (sel) => screen.el.querySelector(sel);
  const run = (ms, step = 50) => {
    for (let t = 0; t < ms; t += step) {
      dom.advance(step);
      screen.update();
    }
  };
  try {
    screen.show();
    screen.update();
    await screen.ready();
    await fn({ dom, screen, sent, sounds, q, run, events, give: () => (given = true) });
  } finally {
    keys.dispose();
    screen.dispose();
    dom.restore();
  }
}
/** The shell on the small DOM (as tests/uishell-warm does), for its APP_STATE handlers. */
async function withShell(fn) {
  const shellMod = await import('../client/src/ui/shell/index.js');
  const dom = installDom();
  const events = createEventBus();
  let state = 'menu';
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError() {}, registerCommand() {} },
    settings: { get: () => undefined },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => false },
    game: {
      getRoom: () => null, getLocalId: () => 1, getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => null, getMatch: () => null, getResult: () => null, getPhase: () => 0,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0],
      getPhaseTimeLeft: () => 0,
    },
    engine: null,
    net: { getStatus: () => 'open', getPing: () => 20 },
  };
  const shell = shellMod.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    await fn({ go });
  } finally {
    shell.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const isIn = (el) => el.classList.contains('is-in');
const count = (sounds, id) => sounds.filter((s) => s === id).length;
const tabWords = (q) => [...q('.sh-rp__tabs').children].map((b) => textOf(b));
const selected = (q) => [...q('.sh-rp__tabs').children].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.dataset.tab);
const panelShown = (q) => ['summary', 'medals', 'weapons', 'board'].filter((id) => shown(q(`.sh-rp__${id}`)));
const nums = (box) => [...box.querySelectorAll('.sh-rp__big')].map(textOf);

test('report on screen: on the right from the first frame, four tabs, SUMMARY open; it never goes and the buttons are live from frame 0', opts, async () => {
  await withPost({}, async ({ q, screen, run, dom, sent }) => {
    const report = q('.sh-post__report');
    assert.ok(report, 'the report\'s place');
    assert.equal(shown(report), true);
    assert.ok(q('.sh-rp'), 'the report itself, its chunk in');
    assert.deepEqual(tabWords(q), ['Summary', 'Medals', 'Weapons', 'Scoreboard']);
    assert.deepEqual(selected(q), ['summary']);
    assert.deepEqual(panelShown(q), ['summary'], 'one tab at a time');
    assert.equal(q('.sh-rp__tabs').getAttribute('role'), 'tablist');
    assert.ok([...q('.sh-rp__tabs').children].every((b) => b.getAttribute('role') === 'tab' && b.getAttribute('tabindex') === '-1'), 'tabs, not stops of the Up / Down walk');
    assert.match(textOf(q('.sh-rp__meta')), /^Kill limit reached · Drydock · Classic · 8:32$/, 'the limit names the mode\'s own score: the kills');
    assert.equal(focusName(dom), 'Play again', 'the focus on the main button');
    // A minute later: still there, nothing moved on to anything.
    run(60000, 1000);
    assert.equal(shown(q('.sh-post__report')), true);
    assert.deepEqual(panelShown(q), ['summary']);
    assert.deepEqual(nums(q('.sh-rp__kda')), ['27', '11', '6']);
    assert.equal(screen.tab(), 'summary');
    assert.equal(sent.length, 0);
  });
  await withPost({}, async ({ q, dom, sent }) => {
    dom.tap(q('.sh-post__again'));
    assert.equal(sent.filter(([ev]) => ev === EV.UI_PLAY_AGAIN).length, 1, 'PLAY AGAIN on the first frame, the summary coming in');
  });
});

test('SUMMARY comes in: the K / D / A count up, the grid cell by cell, the honours; then it simply stands, every number final', opts, async () => {
  await withPost({}, async ({ q, run, sounds, dom }) => {
    const box = q('.sh-rp');
    assert.equal(box.classList.contains('is-playing'), true);
    const cells = [...box.querySelectorAll('.sh-rp__cell')];
    assert.deepEqual(cells.map((c) => c.dataset.key), ['score', 'accuracy', 'headshots', 'bestStreak', 'damage', 'damageTaken', 'aliveMs']);
    assert.deepEqual(cells.map((c) => textOf(c.querySelector('.sh-rp__val'))), ['2,950', '34%', '33%', '8', '3,520', '1,980', '7:12'], 'the final numbers are in the tree from the first frame');
    assert.equal(cells.filter(isIn).length, 0, 'unseen until they come');
    run(600);
    const k = Number(nums(box)[0]);
    assert.ok(k > 0 && k < 27, `the kills counting up: ${k}`);
    run(900);
    assert.equal(cells.filter(isIn).length, 7, 'the grid by 1.5 s');
    run(1600);
    assert.equal(box.classList.contains('is-playing'), false, 'over: everything stands');
    assert.deepEqual(nums(box), ['27', '11', '6']);
    assert.deepEqual([...box.querySelectorAll('.sh-rp__honour')].map(textOf), ['MVP', 'Longest streak 8']);
    assert.ok([...box.querySelectorAll('.sh-rp__beat')].every(isIn));
    assert.deepEqual([count(sounds, 'tick'), count(sounds, 'complete')], [2, 2], 'a tick for the numbers, one for the grid, a chime an honour');
    assert.equal(focusName(dom), 'Play again', 'the focus never moved');
  });
});

test('reduced motion: SUMMARY is complete and still from the first frame, silently, and stays', opts, async () => {
  await withPost({ reduced: true }, async ({ q, sounds, run }) => {
    const box = q('.sh-rp');
    assert.equal(box.classList.contains('is-playing'), false, 'no entrance');
    assert.equal(box.classList.contains('is-entering'), false);
    assert.deepEqual(nums(box), ['27', '11', '6'], 'final numbers, not 0');
    assert.ok([...box.querySelectorAll('.sh-rp__beat')].every(isIn), 'every cell and honour in');
    assert.deepEqual(panelShown(q), ['summary'], 'SUMMARY, never the scoreboard instead');
    run(10000);
    assert.equal(count(sounds, 'tick') + count(sounds, 'complete'), 0);
    assert.deepEqual(panelShown(q), ['summary']);
  });
  // The sheet agrees, judged on a playing report stood in its entrance state: under the
  // reduced-motion block (sliced after the base sheet) a not-yet-landed beat is never hidden
  // and the entering report does not animate (the @media condition above is the kept pin).
  await withPost({}, async ({ q }) => {
    const box = q('.sh-rp');
    const beat = [...box.querySelectorAll('.sh-rp__beat')].find((b) => !b.classList.contains('is-in'));
    assert.ok(beat, 'a beat not yet landed');
    const reduced = mediaRules(reportText, '@media (prefers-reduced-motion: reduce)');
    assert.equal(cssOn(reduced, beat, 'opacity'), '1', 'under reduced motion nothing of the report is hidden');
    assert.equal(cssOn(reduced, box, 'animation'), 'none', 'and nothing of the report is animated');
  });
});

test('the tabs: a click, Left / Right (the d-pad), PageUp / PageDown (the bumpers); never a held key, a movement key or one inside the guard', opts, async () => {
  await withPost({ bindings: [{ action: 'forward', group: 'move', codes: ['KeyW'] }, { action: 'left', group: 'move', codes: ['ArrowLeft'] }] }, async ({ q, screen, run, dom }) => {
    dom.key('ArrowRight', { code: 'ArrowRight' });
    assert.equal(screen.tab(), 'summary', 'a key in the first moments is one still down from the match');
    run(400);
    dom.pad('ArrowRight');
    assert.equal(screen.tab(), 'medals', 'the d-pad');
    assert.deepEqual(panelShown(q), ['medals']);
    dom.pad('PageDown');
    assert.equal(screen.tab(), 'weapons', 'RB');
    dom.pad('PageDown');
    assert.equal(screen.tab(), 'board');
    dom.pad('PageDown');
    assert.equal(screen.tab(), 'summary', 'round the end');
    dom.pad('PageUp');
    assert.equal(screen.tab(), 'board', 'LB');
    dom.key('ArrowRight', { code: 'ArrowRight', repeat: true });
    assert.equal(screen.tab(), 'board', 'never an auto-repeat');
    dom.key('ArrowLeft', { code: 'ArrowLeft' });
    assert.equal(screen.tab(), 'board', 'never a key the player moves with');
    dom.key('ArrowRight', { code: 'ArrowRight', ctrlKey: true });
    assert.equal(screen.tab(), 'board', 'never with a modifier');
    dom.tap(q('.sh-rp__tab[data-tab="weapons"]'));
    assert.equal(screen.tab(), 'weapons', 'a click');
    assert.deepEqual(selected(q), ['weapons']);
    assert.equal(focusName(dom), 'Play again', 'the focus stays on the buttons');
    // Up / Down still walk the buttons.
    dom.pad('ArrowDown');
    assert.equal(focusName(dom), 'Scoreboard');
  });
});

test('the tabs stand still under the open XP breakdown: Left / Right and the bumpers neither switch the covered report nor play the tab sound', opts, async () => {
  await withPost({}, async ({ q, screen, run, dom, sounds }) => {
    run(3000);
    dom.tap(q('.sh-post__xp'));
    assert.equal(shown(q('.sh-post__breakdown')), true, 'the breakdown is open');
    const heard = sounds.length;
    dom.key('ArrowRight', { code: 'ArrowRight' });
    dom.pad('ArrowRight');
    dom.pad('PageDown');
    dom.pad('PageUp');
    assert.equal(screen.tab(), 'summary', 'the report under the breakdown keeps its tab');
    assert.deepEqual(panelShown(q), ['summary']);
    assert.equal(sounds.length, heard, `no tab sound: ${sounds.slice(heard).join(', ')}`);
    assert.equal(shown(q('.sh-post__breakdown')), true, 'and the breakdown stays open');
    // Closed, the same key steps the tabs again.
    q('.sh-post__xp').focus();
    dom.pad('Escape');
    assert.equal(shown(q('.sh-post__breakdown')), false);
    const toggles = count(sounds, 'toggle');
    dom.pad('ArrowRight');
    assert.equal(screen.tab(), 'medals');
    assert.equal(count(sounds, 'toggle'), toggles + 1, 'with the tab sound');
  });
});

test('WEAPONS: one row per weapon used, with its engine render; the knife has no accuracy', opts, async () => {
  await withPost({}, async ({ q, run, dom }) => {
    run(400);
    dom.pad('ArrowRight');
    const rows = [...q('.sh-rp__weapons').querySelectorAll('.sh-rp__wrow:not(.sh-rp__wcols)')];
    assert.deepEqual(rows.map((r) => r.dataset.weapon), ['kr7', 'p9', 'knife']);
    const src = (r) => r.querySelector('img').src || r.querySelector('img').getAttribute('src');
    assert.ok(src(rows[0]).endsWith('art/arsenal/kr7.webp'), src(rows[0]));
    assert.deepEqual([...rows[0].querySelectorAll('.sh-rp__val')].map(textOf), ['20', '36%', '7', '2,900']);
    assert.deepEqual([...rows[2].querySelectorAll('.sh-rp__val')].map(textOf), ['2', '—', '0', '200']);
    assert.deepEqual([...q('.sh-rp__wcols').children].map(textOf), ['Weapon', 'Kills', 'Accuracy', 'Headshots', 'Damage']);
  });
});

// firstrun-1 review: on a dense (12-player) team board the own row (its name, YOU under it) stood 34 u
// tall among 28 u rows, so one team's rows sat lower than the other's. Team boards are never dense (six
// rows a side fit beside the column); one table of more than eight still is, and every row of a board,
// the player's own included, is one height unless a name itself must wrap.
test('SCOREBOARD: rows of one height on both teams\' boards, a full 12-player match too; one long table (FFA) is dense', opts, async () => {
  const many = (n, mode) => Array.from({ length: n }, (_, i) => ({ ...ROWS[i % ROWS.length], id: i + 1, name: i === 0 ? 'Vik' : `Op${i}`, team: mode === 'ffa' ? TEAM.NONE : i % 2 ? TEAM.BRAVO : TEAM.ALPHA }));
  // The row heights, judged on the built rows: your own row (YOU under its name) is at the
  // plain rows' height at least, in a dense table as in a full one, and a dense row is shorter.
  const rowHeights = [];
  const boardRows = (q) => {
    const rows = [...q('.sh-rp__boards').querySelectorAll('.sh-pb__row')];
    const plain = rows.find((r) => !r.classList.contains('is-you'));
    const own = rows.find((r) => r.classList.contains('is-you'));
    assert.ok(plain && own, 'a plain row and your own row are built');
    const h = cssOn(REPORT_RULES, plain, 'height');
    assert.match(h, /^calc\(/, 'a row height');
    rowHeights.push(h);
    assert.equal(cssOn(REPORT_RULES, own, 'min-height'), h, 'the own row: the others\' height at least');
    const mark = own.querySelector('.sh-pb__mark');
    assert.ok(mark, 'YOU under the name');
    assert.equal(cssOn(REPORT_RULES, mark, 'line-height'), 'var(--bl-leading-title)', 'YOU fits the row (the title leading, 1)');
  };
  await withPost({ result: resultOf(many(12, 'tdm')), reduced: true }, async ({ q }) => {
    assert.equal(q('.sh-rp__boards').classList.contains('is-dense'), false, '12 players, six a side: not dense');
    boardRows(q);
  });
  await withPost({ result: resultOf(many(9, 'ffa'), { mode: 'ffa', teamScores: [0, 0], winnerTeam: 0 }), reduced: true }, async ({ q }) => {
    assert.equal(q('.sh-rp__boards').classList.contains('is-dense'), true, 'one table of nine: dense');
    boardRows(q);
  });
  assert.ok(rowHeights[1] && rowHeights[1] !== rowHeights[0], `a dense table's rows are shorter (${rowHeights.join(' vs ')})`);
});

test('SCOREBOARD: the two teams with a damage column; the SCOREBOARD button shows that tab; the XP breakdown stands over the report and Esc brings the report back', opts, async () => {
  await withPost({}, async ({ q, screen, run, dom }) => {
    run(3000);
    dom.tap(q('.sh-post__boardbtn'));
    assert.equal(screen.tab(), 'board');
    const board = q('.sh-rp__board');
    assert.equal(board.querySelectorAll('.sh-pb').length, 2, 'both teams');
    assert.deepEqual([...board.querySelector('.sh-pb__cols').children].map(textOf), ['Player', 'K', 'D', 'A', 'DMG', 'Pts']);
    // Every name carries itself whole as its tooltip (a cut one can be read).
    assert.ok([...board.querySelectorAll('.sh-pb__player')].every((p) => p.title === textOf(p)));
    const vik = board.querySelector('.sh-pb__row.is-you');
    assert.deepEqual([...vik.querySelectorAll('.sh-num')].map(textOf), ['27', '11', '6', '3520', '2950']);
    dom.tap(q('.sh-post__xp'));
    assert.equal(shown(q('.sh-post__breakdown')), true);
    assert.equal(screen.el.classList.contains('is-xp'), true, 'the breakdown stands in the report\'s place');
    assert.equal(q('.sh-post__report').hidden, false, 'the report is only covered, never removed');
    q('.sh-post__xp').focus();
    dom.pad('Escape');
    assert.equal(shown(q('.sh-post__breakdown')), false);
    assert.equal(screen.el.classList.contains('is-xp'), false, 'the report is back');
    assert.equal(screen.tab(), 'board', 'on the tab it had');
    // Esc with nothing open closes nothing: the report has no way to go.
    dom.pad('Escape');
    assert.equal(shown(q('.sh-post__report')), true);
    assert.equal(screen.tab(), 'board');
  });
});

test('narrow window or phone: the report is the section under the buttons with the same tabs; never hidden', opts, async () => {
  const queries = [];
  await withPost({ narrow: true, matchMediaQueries: queries }, async ({ q, screen, run, dom }) => {
    const kids = [...screen.el.children].map((c) => c.className.split(' ')[0]);
    assert.ok(kids.indexOf('sh-post__report') === kids.indexOf('sh-post__col') + 1, `under the column and its buttons: ${kids.join(', ')}`);
    assert.equal(shown(q('.sh-post__report')), true);
    assert.deepEqual(tabWords(q), ['Summary', 'Medals', 'Weapons', 'Scoreboard']);
    run(10000);
    assert.equal(shown(q('.sh-post__report')), true, 'it stays');
    dom.tap(q('.sh-rp__tab[data-tab="board"]'));
    assert.equal(screen.tab(), 'board');
    dom.tap(q('.sh-post__xp'));
    assert.equal(q('.sh-post__report').hidden, false);
    // The sheet's narrow layouts, judged on the built report stood in them (each @media block
    // sliced after the base sheet; block() asserts the condition header itself, the kept pin):
    // in the flow under the buttons, and never covered by the open breakdown there.
    const report = q('.sh-post__report');
    assert.equal(screen.el.classList.contains('is-xp'), true, 'the breakdown is open over the report');
    const narrowRules = mediaRules(postText, '@media (max-width: 999px)');
    assert.equal(cssOn(narrowRules, report, 'position'), 'relative', 'in the flow under the buttons');
    assert.equal(cssOn(narrowRules, report, 'visibility'), 'visible', 'never covered there');
    const wideRules = mediaRules(postText, '@media (orientation: landscape) and (max-height: 540px) and (min-width: 1000px)');
    assert.equal(cssOn(wideRules, report, 'position'), 'relative', 'a short wide window: under the buttons too');
  });
  // The screen never gates on the window's width: the only media query it asks is reduced motion
  // (the layout is the sheet's alone).
  assert.ok(queries.length > 0, 'the screen asks about reduced motion');
  assert.ok(queries.every((q) => /prefers-reduced-motion/.test(q)), `no narrow-width gate in the script: ${queries.join(', ')}`);
  // Kept as a pin: never display: none anywhere in the sheet — a whole-sheet absence no built
  // element in one width/state can judge (a rule for another width or state would pass unseen).
  assert.doesNotMatch(postText, /sh-post__report[^{]*\{[^}]*display:\s*none/, 'never display: none');
});

test('a fresh input skips the entrance to its end (not in its first moments); a result that comes late starts it then', opts, async () => {
  await withPost({}, async ({ q, run, dom }) => {
    run(200);
    dom.key('x', { code: 'KeyX' });
    assert.equal(q('.sh-rp').classList.contains('is-playing'), true, 'a key in the first moments is a trigger finger');
    run(500);
    dom.key('x', { code: 'KeyX' });
    assert.equal(q('.sh-rp').classList.contains('is-playing'), false, 'skipped: everything stands');
    assert.deepEqual(nums(q('.sh-rp')), ['27', '11', '6']);
    assert.ok([...q('.sh-rp').querySelectorAll('.sh-rp__beat')].every(isIn));
  });
  await withPost({ late: true }, async ({ q, run, give, events, screen }) => {
    run(500);
    assert.equal(q('.sh-rp').classList.contains('is-playing'), false, 'nothing to show yet');
    give();
    run(50);
    assert.equal(q('.sh-rp').classList.contains('is-playing'), true, 'it comes in now');
    assert.equal(screen.tab(), 'summary');
    run(1500);
    events.emit(EV.MATCH_END, { result: null, outcome: 'victory' });
    run(50);
    assert.equal(q('.sh-rp').classList.contains('is-playing'), true, 'a second render does not restart it');
    assert.equal([...q('.sh-rp').querySelectorAll('.sh-rp__cell.is-in')].length, 7, 'its clock runs on');
  });
});

test('a long WEAPONS list (nine weapons) gets dense rows; beside the column the long tabs scroll inside the screen, never past it', opts, async () => {
  const ladder = ['p9', 'judge', 'vesper', 'kr7', 'warden', 'hammer', 'bulwark', 'longbow', 'knife'];
  const rows = ROWS.map((r) => (r.id === 1 ? { ...r, weapons: ladder.map((id, i) => W(id, 3, id === 'knife' ? 0 : 20, id === 'knife' ? 0 : 8, 1, 300 - i)) } : r));
  await withPost({ result: resultOf(rows, { mode: 'tdm', teamScores: [27, 0] }), reduced: true }, async ({ q, dom, run }) => {
    run(400);
    dom.pad('ArrowRight');
    assert.equal(q('.sh-rp__weapons').querySelectorAll('.sh-rp__wrow[data-weapon]').length, 9);
    assert.equal(q('.sh-rp__wlist').classList.contains('is-dense'), true);
    // The sheet bounds, judged on the built panels and rows: beside the column the long tabs
    // scroll inside the height left, never past the screen; a dense list's rows are 40 u.
    for (const sel of ['.sh-rp__weapons', '.sh-rp__board']) {
      const el = q(sel);
      assert.ok(el, `${sel} is built`);
      assert.match(cssOn(REPORT_RULES, el, 'max-height'), /^calc\(100vh/, `${sel}: scrolls inside the screen`);
      assert.equal(cssOn(REPORT_RULES, el, 'overflow-y'), 'auto', `${sel}: inside, never past it`);
    }
    assert.equal(cssOn(REPORT_RULES, q('.sh-rp__wlist.is-dense .sh-rp__wrow[data-weapon]'), 'min-height'), 'calc(40 * var(--u))', 'a long weapons list: rows of 40 u');
  });
  await withPost({}, async ({ q }) => assert.equal(q('.sh-rp__wlist').classList.contains('is-dense'), false, 'three weapons: full rows'));
  // The shell fetches the chunk while a match loads (screens are built on first use, so the screen cannot).
  await withShell(({ go }) => go('loading'));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(
    resolved.some((r) => r.spec === './matchReport.js' && /ui\/shell\/index\.js$/.test(r.parent)),
    'the shell import()s the report chunk while a match loads',
  );
});

test('report sheet: no blur, clip-path or inset shadow; motion by transform and opacity; four type sizes', () => {
  // Kept as pins: whole-sheet censuses — no banned property in ANY rule, transitions only ever
  // opacity/transform/color/none, keyframes never a layout property, and exactly these font
  // sizes anywhere. A cascaded read judges only the elements stood in it, never rules for
  // elements not built, so no Node seam can judge these.
  const sheet = css('client/src/ui/shell/report.css');
  for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [, sel, body] = m;
    assert.doesNotMatch(body, /backdrop-filter|clip-path|box-shadow|filter:/, sel.trim());
    for (const t of body.matchAll(/transition:\s*([^;]+);/g)) for (const p of t[1].split(',')) assert.match(p.trim(), /^(opacity|transform|color|none)\b/, `${sel.trim()}: ${p}`);
  }
  for (const k of sheet.matchAll(/@keyframes ([\w-]+)\s*\{([\s\S]*?\}\s*)\}/g)) assert.doesNotMatch(k[2], /\b(width|height|left|top|right|bottom|margin|padding)\s*:/, k[1]);
  const sizes = new Set([...sheet.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.deepEqual([...sizes].sort(), ['var(--bl-size-hud-m)', 'var(--bl-size-item)', 'var(--bl-size-label)'], 'the K / D / A, the values, the labels (the title is the column\'s)');
  // The report's code is its own chunk: screenPostmatch's static import graph never includes it; it
  // is resolved only when the screen import()s it (recorded by the harness's resolve hook when it showed).
  assert.ok(staticGraph.every((u) => !/matchReport\.js|reportModel\.js|report\.css/.test(u)), 'never statically');
  assert.ok(
    resolved.some((r) => /\/ui\/shell\/screenPostmatch\.js$/.test(r.parent) && /\/ui\/shell\/matchReport\.js$/.test(r.url)),
    'the report chunk loaded through the screen\'s import()',
  );
});

test('MEDALS (streaks): opened, your medals land one at a time, the commonest first and the rarest last, with the sound of the reel; a fresh input lands them all', opts, async () => {
  const medals = { headshot: 9, longshot: 2, revenge: 1, streak_2: 3, streak_5: 1, double_kill: 1, shutdown: 1 };
  const rows = ROWS.map((r) => (r.id === 1 ? { ...r, medals } : { ...r, medals: {} }));
  const calls = [];
  const audio = { playMedalReel: (m) => calls.push(['reel', m]), stopMedalReel: () => calls.push(['stop']) };
  await withPost({ rows, audio }, async ({ q, screen, run, dom }) => {
    run(400);
    dom.pad('ArrowRight');
    assert.equal(screen.tab(), 'medals');
    const items = () => [...screen.el.querySelectorAll('.sh-rp__medal')];
    const landed = () => items().filter((e) => e.classList.contains('is-in')).map((e) => e.dataset.medal);
    assert.deepEqual(items().map((e) => e.dataset.medal), ['headshot', 'longshot', 'streak_2', 'revenge', 'streak_5', 'double_kill', 'shutdown'], 'the commonest first, the rarest last (a medal above a step of its tier)');
    assert.deepEqual(calls.map((c) => c[0]), ['reel'], 'the sound comes from the reel, once');
    assert.deepEqual(calls[0][1], medals);
    assert.equal(landed().length, 1, 'the first lands at once');
    run(600);
    assert.ok(landed().length > 1 && landed().length < items().length, 'then one after another');
    assert.ok(!landed().includes('shutdown'), 'the rarest has not come yet');
    run(6000);
    assert.equal(landed().length, items().length, 'all landed inside six seconds');
    assert.match(items().at(-1).className, /is-rare/);
    assert.match(screen.el.querySelector('.sh-rp__medal[data-medal=headshot]').textContent, /9/, 'the count of each');
  });
  // a skip: everything at once, the sound let go
  calls.length = 0;
  await withPost({ rows, audio }, async ({ screen, run, dom }) => {
    run(400);
    dom.pad('ArrowRight');
    run(100);
    screen.el.dispatchEvent?.(new Event('pointerdown'));
    const items = [...screen.el.querySelectorAll('.sh-rp__medal')];
    dom.pad('ArrowRight');
    assert.ok(items.every((e) => e.classList.contains('is-in')), 'another tab: every medal stands');
    assert.ok(calls.some((c) => c[0] === 'stop'), 'and the sound stops');
  });
  // reduced motion: they simply stand, no reel sound
  calls.length = 0;
  await withPost({ rows, audio, reduced: true }, async ({ screen, run, dom }) => {
    run(400);
    dom.pad('ArrowRight');
    const items = [...screen.el.querySelectorAll('.sh-rp__medal')];
    assert.ok(items.length > 0 && items.every((e) => e.classList.contains('is-in')));
    assert.deepEqual(calls, [], 'no reel under reduced motion');
  });
  // nothing earned: a line, no reel
  await withPost({ rows: ROWS.map((r) => ({ ...r, medals: {} })), audio }, async ({ screen, run, dom }) => {
    run(400);
    dom.pad('ArrowRight');
    assert.match(screen.el.querySelector('.sh-rp__medals').textContent, /No medals this match/);
  });
});
