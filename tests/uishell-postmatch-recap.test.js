// The Debrief recap (CONTRACT 9.12, 2026-11-22): the right side of the post-match screen, empty in the
// Clean Debrief, plays your match for about 9 s (your kills counting up, then your assists, headshots,
// longest streak and accuracy one by one, then at most two honours) on a dark plate over the key art,
// then turns into the scoreboard in the same place. Only what the server records (ResultRow); the left
// column and its buttons are untouched and live from the first frame; any input skips it (never in its
// first moments, when a trigger finger from the match is still going). Runs the screen on the small DOM
// of tests/support/v3dom.js, as tests/uishell-postmatch-v3 does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { installDom, textOf, focusName } from './support/v3dom.js';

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
const mod = canStubCss
  ? {
      post: await import('../client/src/ui/shell/screenPostmatch.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      recap: await import('../client/src/ui/shell/recapModel.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
    }
  : null;
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const ROWS = [
  { id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8, shots: 400, hits: 137 },
  { id: 2, name: 'Halden', team: TEAM.ALPHA, kills: 19, deaths: 15, assists: 4, headshots: 3, score: 2175, bestStreak: 4, shots: 300, hits: 90 },
  { id: 3, name: 'Rook', team: TEAM.BRAVO, kills: 21, deaths: 14, assists: 9, headshots: 5, score: 2675, bestStreak: 5, shots: 350, hits: 120, isBot: true },
];
const resultOf = (rows = ROWS, o = {}) => ({ matchId: 7, mode: 'tdm', mapId: 'drydock', reason: 'score', durationMs: 512000, teamScores: [50, 43], mvpId: 1, winnerTeam: TEAM.ALPHA, winnerId: 1, draw: false, rows, ...o });

// ------------------------------------------------------------- the model ---

test('recap stats: a Rise match adds your rises and finishes after the kills; other modes never show them', opts, () => {
  const { recapStats } = mod.recap;
  const rows = ROWS.map((r) => ({ ...r, rises: r.id === 1 ? 4 : 0, finishes: r.id === 1 ? 7 : 1 }));
  const rise = recapStats(resultOf(rows, { mode: 'rise' }), 1);
  assert.deepEqual(rise.slice(0, 3).map((x) => [x.key, x.label, x.text]), [['kills', 'Kills', '27'], ['rises', 'Rises', '4'], ['finishes', 'Finishes', '7']]);
  assert.equal(recapStats(resultOf(rows), 1).some((x) => x.key === 'rises' || x.key === 'finishes'), false, 'Team Deathmatch: neither');
});

test('recap stats: your kills, assists, headshots, longest streak and accuracy, all from your own result row', opts, () => {
  const { recapStats } = mod.recap;
  const stats = recapStats(resultOf(), 1);
  assert.deepEqual(stats.map((s) => [s.key, s.label, s.text]), [
    ['kills', 'Kills', '27'],
    ['assists', 'Assists', '6'],
    ['headshots', 'Headshots', '9'],
    ['bestStreak', 'Longest streak', '8'],
    ['accuracy', 'Accuracy', '34%'],
  ]);
  assert.equal(stats[0].value, 27, 'kills count up to their number');
  assert.equal(stats.find((s) => s.key === 'accuracy').text, `${Math.round((137 / 400) * 100)}%`, 'hits / shots, the server\'s count');
  // No shots fired (or an older server's row without the count): no accuracy, never a made-up one.
  const noShots = ROWS.map((r) => (r.id === 1 ? { ...r, shots: 0, hits: 0 } : r));
  assert.equal(recapStats(resultOf(noShots), 1).some((s) => s.key === 'accuracy'), false);
  const older = ROWS.map(({ shots, hits, ...r }) => r);
  assert.equal(recapStats(resultOf(older), 1).some((s) => s.key === 'accuracy'), false);
  assert.equal(recapStats(resultOf(), 99), null, 'no row of yours: no recap');
  assert.equal(recapStats(null, 1), null);
  // Damage dealt is not recorded by the server: never shown.
  assert.equal(recapStats(resultOf(), 1).some((s) => /damage/i.test(s.key + s.label)), false);
});

test('recap honours: at most two, only from the result (MVP, then the match\'s longest streak, the most headshots, the most kills, the most assists); never "Longest streak 1"', opts, () => {
  const { recapMedals } = mod.recap;
  assert.deepEqual(recapMedals(resultOf(), 1).map((m) => m.label), ['MVP', 'Longest streak 8']);
  // Rook leads assists only (9): MVP is Vik's.
  assert.deepEqual(recapMedals(resultOf(), 3).map((m) => m.label), ['Most assists']);
  // Halden leads nothing.
  assert.deepEqual(recapMedals(resultOf(), 2), []);
  // A quiet match: one kill, a streak of 1, one headshot, and the MVP elsewhere.
  const quiet = [
    { id: 1, name: 'Vik', team: 1, kills: 1, deaths: 5, assists: 0, headshots: 1, score: 100, bestStreak: 1, shots: 50, hits: 6 },
    { id: 2, name: 'Bot', team: 2, kills: 0, deaths: 1, assists: 0, headshots: 0, score: 0, bestStreak: 0, shots: 10, hits: 1, isBot: true },
  ];
  const labels = recapMedals(resultOf(quiet, { mvpId: 0 }), 1).map((m) => m.label);
  assert.ok(!labels.some((l) => /streak 1\b|×1\b/.test(l)), labels.join(', '));
  assert.deepEqual(labels, ['Most kills'], 'a kill that led the match is an honour; a streak of one and one headshot are not');
  // The headshot honour, when it is the lead (Vik not the MVP and not the streak leader).
  const hs = [
    { id: 1, name: 'Vik', team: 1, kills: 10, deaths: 5, assists: 0, headshots: 6, score: 1000, bestStreak: 2, shots: 50, hits: 30 },
    { id: 2, name: 'Rook', team: 2, kills: 12, deaths: 5, assists: 0, headshots: 2, score: 1200, bestStreak: 4, shots: 60, hits: 30 },
  ];
  assert.deepEqual(recapMedals(resultOf(hs, { mvpId: 2 }), 1).map((m) => m.label), ['Headshot ×6']);
});

test('recap timing: the stats one by one, then the honours, then the scoreboard by about 9 s; one tick a stat, a chime an honour', opts, () => {
  const { RECAP, recapPlan, recapSample, recapSounds } = mod.recap;
  const plan = recapPlan(5, 2);
  assert.ok(RECAP.END_MS >= 8000 && RECAP.END_MS <= 10000, `${RECAP.END_MS} ms`);
  const at = plan.beats.map((b) => b.at);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.deepEqual(plan.beats.map((b) => b.kind), ['stat', 'stat', 'stat', 'stat', 'stat', 'medal', 'medal']);
  assert.ok(at.at(-1) < plan.outAt, 'every beat is up well before it turns into the scoreboard');
  assert.equal(recapSample(plan, 0).shown, 0);
  assert.equal(recapSample(plan, at[0]).shown, 1);
  assert.equal(recapSample(plan, at[2] + 1).shown, 3);
  assert.ok(recapSample(plan, at[0] + RECAP.COUNT_MS / 2).count > 0 && recapSample(plan, at[0] + RECAP.COUNT_MS / 2).count < 1, 'the kills mid-count');
  assert.equal(recapSample(plan, at[0] + RECAP.COUNT_MS).count, 1);
  assert.equal(recapSample(plan, plan.outAt).phase, 'out');
  assert.equal(recapSample(plan, plan.endAt).phase, 'done');
  assert.deepEqual(recapSounds(plan, -1, plan.endAt), ['tick', 'tick', 'tick', 'tick', 'tick', 'complete', 'complete']);
  assert.deepEqual(recapSounds(plan, at[0], at[1]), ['tick'], 'each sound once, as the clock passes it');
});

// ------------------------------------------------------------ the screen ---

async function withPost({ rows = ROWS, result = null, reduced = false, narrow = false, late = false } = {}, fn) {
  const dom = installDom();
  if (reduced || narrow) globalThis.matchMedia = (q) => ({ matches: (reduced && /reduced-motion/.test(q)) || (narrow && /max-width|max-height/.test(q)) });
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_PLAY_AGAIN, EV.UI_LEAVE_ROOM, EV.UI_BACK_TO_ROOM]) events.on(ev, (p) => sent.push([ev, p]));
  const prog = mod.fixtures.makeProgress({});
  let res = result || resultOf(rows);
  let given = !late;
  const room = { settings: { isPublic: true }, phase: 'match', players: [{ id: 1, ready: false, onSummary: true }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    input: { getBindings: () => [{ action: 'forward', group: 'move', codes: ['KeyW'] }, { action: 'jump', group: 'move', codes: ['Space'] }] },
    game: {
      getResult: () => (given ? res : null),
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
      getProgress: () => prog,
      getProfile: () => null,
      getAccountConfig: () => ({ google: '', support: '' }),
    },
    portal: null,
  };
  const sounds = [];
  const screen = mod.post.createPostmatchScreen(ctx, { sound: (id) => sounds.push(id), openPanel() {} });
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
    await fn({ dom, screen, sent, sounds, q, run, events, give: () => (given = true) });
  } finally {
    keys.dispose();
    screen.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const isIn = (el) => el.classList.contains('is-in');
const ticks = (sounds) => sounds.filter((s) => s === 'tick').length;

test('recap on screen: it plays on the right over the key art, the kills count up, the stats come one by one, then the honours, then the scoreboard in the same place', opts, async () => {
  const { RECAP } = mod.recap;
  await withPost({}, ({ q, screen, run, sounds, dom }) => {
    const box = q('.sh-post__recap');
    assert.equal(screen.recap(), 'play');
    assert.equal(shown(box), true, 'on the right from the first frame (its plate fades in)');
    assert.equal(shown(q('.sh-post__board')), false);
    assert.equal(screen.el.classList.contains('is-board'), false, 'the key art stays light behind it');
    const rows = [...box.querySelectorAll('.sh-post__rstat')];
    assert.deepEqual(rows.map((r) => r.dataset.key), ['kills', 'assists', 'headshots', 'bestStreak', 'accuracy']);
    assert.equal(rows.filter(isIn).length, 0, 'nothing yet');
    const medals = [...box.querySelectorAll('.sh-post__medal')];
    assert.deepEqual(medals.map((m) => textOf(m)), ['MVP', 'Longest streak 8'], 'in the tree from the first frame, unseen');
    run(1300);
    assert.equal(isIn(rows[0]), true, 'kills first');
    const mid = Number(textOf(rows[0].querySelector('.sh-post__rn')));
    assert.ok(mid > 0 && mid < 27, `counting up: ${mid}`);
    run(3000);
    assert.equal(rows.filter(isIn).length, 5, 'every stat by about 4 s');
    assert.equal(textOf(rows[0].querySelector('.sh-post__rn')), '27');
    assert.deepEqual(rows.map((r) => textOf(r.querySelector('.sh-post__rn'))), ['27', '6', '9', '8', '34%']);
    assert.equal(ticks(sounds), 5, 'one tick a stat');
    run(1800);
    assert.equal(medals.filter(isIn).length, 2, 'then the honours');
    assert.equal(sounds.filter((s) => s === 'complete').length, 2);
    assert.equal(focusName(dom), 'Play again', 'the focus never moved');
    run(RECAP.END_MS - 6100 + 100);
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(box), false);
    assert.equal(shown(q('.sh-post__board')), true, 'it ends on the scoreboard');
    assert.equal(q('.sh-post__board').querySelectorAll('.sh-pb').length, 2, 'both teams');
    assert.equal(q('.sh-post__boardbtn').getAttribute('aria-expanded'), 'true', 'as if SCOREBOARD had been pressed');
    assert.equal(focusName(dom), 'Play again', 'and the focus still where it was');
    assert.equal(ticks(sounds), 5, 'nothing more');
    // SCOREBOARD closes it as ever.
    dom.tap(q('.sh-post__boardbtn'));
    assert.equal(shown(q('.sh-post__board')), false);
  });
});

test('recap: the buttons work from the first frame; SCOREBOARD or the XP bar mid-recap ends it and opens that door', opts, async () => {
  await withPost({}, ({ q, sent, dom }) => {
    dom.tap(q('.sh-post__again'));
    assert.equal(sent.filter(([ev]) => ev === EV.UI_PLAY_AGAIN).length, 1, 'PLAY AGAIN on the first frame, the recap playing');
  });
  await withPost({}, ({ q, screen, run, dom }) => {
    run(1500);
    dom.tap(q('.sh-post__boardbtn'));
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__recap')), false);
    assert.equal(shown(q('.sh-post__board')), true);
  });
  await withPost({}, ({ q, screen, run, dom }) => {
    run(1500);
    dom.tap(q('.sh-post__xp'));
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__recap')), false);
    assert.equal(shown(q('.sh-post__breakdown')), true, 'the XP breakdown, not the scoreboard');
    assert.equal(shown(q('.sh-post__board')), false);
  });
  await withPost({}, ({ dom, sent, run }) => {
    run(350);
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_PLAY_AGAIN, { name: 'Vik' }]], 'Enter after the guard, mid-recap');
  });
  // The keys: Enter on SCOREBOARD or the XP bar mid-recap is that button's press (never a skip that
  // opens the board and then a press that shuts it again).
  await withPost({}, ({ q, screen, run, dom }) => {
    q('.sh-post__boardbtn').focus();
    run(1500);
    dom.press('Enter');
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__board')), true, 'Enter on SCOREBOARD opens the scoreboard');
    assert.equal(q('.sh-post__boardbtn').getAttribute('aria-expanded'), 'true');
    dom.press('Enter');
    assert.equal(shown(q('.sh-post__board')), false, 'and a second Enter shuts it, as ever');
  });
  await withPost({}, ({ q, screen, run, dom }) => {
    q('.sh-post__xp').focus();
    run(1500);
    dom.press('Enter');
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__breakdown')), true, 'Enter on the XP bar opens the breakdown');
    assert.equal(shown(q('.sh-post__board')), false);
  });
});

test('recap: any fresh input skips it onto the scoreboard, but not in its first moments, never a held or a movement key', opts, async () => {
  const { RECAP } = mod.recap;
  await withPost({}, ({ q, screen, run, dom, sounds }) => {
    run(200);
    dom.key('x', { code: 'KeyX' });
    run(50);
    assert.equal(screen.recap(), 'play', `a key in the first ${RECAP.GUARD_MS} ms is a trigger finger from the match`);
    run(900);
    dom.key('KeyW', { code: 'KeyW' });
    dom.key('x', { code: 'KeyX', repeat: true });
    run(50);
    assert.equal(screen.recap(), 'play', 'a movement key or a held one never skips');
    const before = ticks(sounds);
    dom.key('x', { code: 'KeyX' });
    assert.equal(screen.recap(), 'done', 'a fresh key skips');
    assert.equal(shown(q('.sh-post__board')), true, 'onto the scoreboard');
    run(9000);
    assert.equal(ticks(sounds), before, 'silently: no tick after the skip');
  });
  await withPost({}, ({ q, screen, run, dom }) => {
    run(300);
    dom.tap(q('.sh-post__plate'));
    assert.equal(screen.recap(), 'play', 'a click in the first moments neither');
    run(1000);
    dom.tap(q('.sh-post__plate'));
    assert.equal(screen.recap(), 'done', 'a click outside the buttons skips');
    assert.equal(shown(q('.sh-post__board')), true);
  });
  await withPost({}, ({ q, screen, run, dom }) => {
    run(1500);
    dom.pad('Escape');
    assert.equal(screen.recap(), 'done', 'Esc closes it, as it closes a door');
    assert.equal(shown(q('.sh-post__recap')), false);
    assert.equal(shown(q('.sh-post__board')), false, 'nothing opens in its place');
    assert.equal(focusName(dom), 'Play again');
  });
});

test('recap: reduced motion is the scoreboard at once, silently; a phone has no recap (its doors stay behind their buttons); no row of yours, the scoreboard', opts, async () => {
  await withPost({ reduced: true }, ({ q, screen, sounds, run }) => {
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__recap')), false);
    assert.equal(shown(q('.sh-post__board')), true);
    run(10000);
    assert.equal(ticks(sounds), 0);
  });
  await withPost({ narrow: true }, ({ q, screen, sounds, run }) => {
    assert.equal(screen.recap(), 'off');
    run(10000);
    assert.equal(shown(q('.sh-post__recap')), false);
    assert.equal(shown(q('.sh-post__board')), false, 'the scoreboard waits behind SCOREBOARD, under the buttons');
    assert.equal(ticks(sounds), 0);
  });
  await withPost({ rows: ROWS.filter((r) => r.id !== 1) }, ({ q, screen }) => {
    assert.equal(screen.recap(), 'done');
    assert.equal(shown(q('.sh-post__board')), true);
  });
});

test('recap: a frame that jumps several beats (a hidden tab, a hitch) plays no burst of sounds; the next beats are heard again', opts, async () => {
  await withPost({}, ({ run, sounds, q }) => {
    run(4000, 4000);
    assert.equal(ticks(sounds), 0, 'five stats passed in one frame: silence, not five ticks at once');
    assert.equal([...q('.sh-post__recap').querySelectorAll('.sh-post__rstat.is-in')].length, 5, 'and every stat is up');
    run(3000);
    assert.equal(sounds.filter((x) => x === 'complete').length, 2, 'the honours after it, one chime each');
  });
});

test('recap: a result that comes after the screen shows starts the recap then, once', opts, async () => {
  await withPost({ late: true }, ({ screen, run, give, events, sounds }) => {
    run(500);
    assert.equal(screen.recap(), 'off', 'nothing to play yet');
    give();
    run(50);
    assert.equal(screen.recap(), 'play');
    run(1000);
    assert.equal(ticks(sounds), 1, 'the first stat came 0.75 s after the result, not after the screen');
    events.emit(EV.MATCH_END, { result: null, outcome: 'victory' });
    run(450);
    assert.equal(screen.recap(), 'play', 'a second render does not restart it');
    const rows = [...screen.el.querySelectorAll('.sh-post__rstat')];
    assert.equal(rows.filter(isIn).length, 2, 'its clock runs on: kills and assists are up');
    assert.equal(ticks(sounds), 2, 'and no stat is heard twice');
  });
});

test('recap sheet: a dark plate, no blur, no clip-path or inset shadow to compile mid-animation; motion by transform and opacity', () => {
  const sheet = css('client/src/ui/shell/postmatch.css');
  const recap = [...sheet.matchAll(/([^{}]*sh-post__(?:recap|rstat|rn|rlabel|medal)[^{}]*)\{([^{}]*)\}/g)];
  assert.ok(recap.length >= 4, 'the recap is styled');
  for (const [, sel, body] of recap) {
    assert.doesNotMatch(body, /backdrop-filter|clip-path|box-shadow/, sel.trim());
    for (const m of body.matchAll(/transition:\s*([^;]+);/g)) for (const p of m[1].split(',')) assert.match(p.trim(), /^(opacity|transform)\b/, `${sel.trim()}: ${p}`);
  }
  for (const m of sheet.matchAll(/@keyframes (sh-post-r[\w-]*)\s*\{([\s\S]*?\}\s*)\}/g)) assert.doesNotMatch(m[2], /\b(width|height|left|top|right|bottom|margin|padding)\s*:/, m[1]);
  assert.match(sheet, /prefers-reduced-motion[\s\S]*sh-post__recap/, 'reduced motion is covered in the sheet too');
});
