// Post-match v3 "gentle" (owner-approved 2026-11-20; CONTRACT 9.12): one sequence in one fixed place
// (the result, then your match, then the XP counting, then settled), the menu that never moves, and
// the full scoreboard and the XP breakdown behind doors. These tests run the screen on the small DOM
// of tests/support/v3dom.js with keys.js listening on window, as the shell does: real key order, a
// pad's d-pad and B as untrusted keydowns on the focused element, pad A as an untrusted click. The
// real browser run is tools/nav-check-screens-v3.mjs.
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
      timeline: await import('../client/src/ui/shell/rewardTimeline.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
    }
  : null;
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const ROWS = [
  { id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 },
  { id: 2, name: 'Halden', team: TEAM.ALPHA, kills: 19, deaths: 15, assists: 4, headshots: 3, score: 2175, bestStreak: 4 },
  { id: 3, name: 'Rook', team: TEAM.BRAVO, kills: 21, deaths: 14, assists: 9, headshots: 5, score: 2675, bestStreak: 5, isBot: true },
];

/**
 * The screen on a fixture match, keys.js listening as the shell does. `progress`: makeProgress
 * options, or null for none.
 */
/** postmatch.css: during the slam the menu and the rest wait, hidden (and a hidden button takes no focus). */
const SLAM_HIDDEN = ['sh-post__context', 'sh-post__stage', 'sh-post__quiet', 'sh-post__menu', 'sh-post__corner', 'sh-post__hints'];
function hiddenBy(n) {
  if (!SLAM_HIDDEN.some((c) => n.classList.contains(c))) return false;
  for (let p = n.parentElement; p; p = p.parentElement) if (p.classList.contains('sh-post')) return p.dataset.phase === 'slam';
  return false;
}

async function withPost({ progress = {}, mode = 'tdm', isPublic = true, host = true, roomPhase = null, back = 0, profile = null, config = { google: '', support: '' } } = {}, fn) {
  const dom = installDom({ hiddenBy });
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_PLAY_AGAIN, EV.UI_SET_READY, EV.UI_LEAVE_ROOM, EV.UI_BACK_TO_ROOM]) events.on(ev, (p) => sent.push([ev, p]));
  const prog = progress === null ? null : mod.fixtures.makeProgress(progress);
  let serverNow = 0;
  const result = { matchId: 7, mode, mapId: 'drydock', reason: 'score', durationMs: 512000, teamScores: [50, 43], mvpId: 1, winnerTeam: TEAM.ALPHA, winnerId: 1, draw: false, rows: ROWS };
  const room = {
    settings: { isPublic },
    phase: roomPhase || (isPublic ? 'match' : 'lobby'),
    players: [{ id: 1, ready: false, onSummary: true }, ...Array.from({ length: back }, (_, i) => ({ id: 2 + i, ready: false, onSummary: false }))],
  };
  // The room answers a ready at once (as the viewer does): the echo may come before the press returns.
  events.on(EV.UI_SET_READY, (p) => {
    room.players[0].ready = !!p.ready;
    events.emit(EV.ROOM_STATE, { room, you: 1 });
  });
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    input: { getBindings: () => [{ action: 'forward', group: 'move', codes: ['KeyW'] }] },
    game: {
      getResult: () => result,
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
      isHost: () => host,
      getServerTime: () => serverNow,
      getProgress: () => prog,
      getProfile: () => profile,
      getAccountConfig: () => config,
    },
    portal: null,
  };
  const sounds = [];
  const opened = [];
  const screen = mod.post.createPostmatchScreen(ctx, { sound: (id) => sounds.push(id), openPanel: (p) => opened.push(p) });
  dom.doc.body.append(screen.el);
  const keys = mod.keys.createKeys({ roots: [screen.el], scope: () => screen.el, onEscape: () => screen.onEscape?.() || false, onMove() {} });
  keys.setActive(true);
  const q = (sel) => screen.el.querySelector(sel);
  /** Moves the screen clock on by `ms`, a frame at a time. */
  const run = (ms, step = 50) => {
    for (let t = 0; t < ms; t += step) {
      dom.advance(step);
      screen.update();
    }
  };
  try {
    screen.show();
    screen.update();
    await fn({ dom, screen, sent, sounds, q, run, prog, result, opened, setServer: (v) => (serverNow = v) });
  } finally {
    keys.dispose();
    screen.dispose();
    dom.restore();
  }
}
/** Ends the slam as its timer does. */
const endSlam = (dom, screen) => {
  dom.flush();
  screen.update();
};
const shown = (el) => !!el && el.offsetParent !== null;

test('post-match v3: one sequence in one place: the result alone, then your match, then the XP counting, then settled', opts, async () => {
  await withPost({}, async ({ dom, screen, q, run, prog }) => {
    const el = screen.el;
    // 1. The slam: the word and the score, where they will stay; nothing else yet.
    assert.equal(el.dataset.phase, 'slam');
    assert.equal(textOf(q('.sh-post__banner')), 'Victory');
    assert.match(textOf(q('.sh-post__line')), /^Alpha50 ?43Bravo$/i);
    assert.match(textOf(q('.sh-post__context')), /^Score limit reached · Drydock · Team Deathmatch · 8:32$/);
    // 2. Your match: K, D, A, score, MVP; the menu is there, PLAY AGAIN has the focus.
    endSlam(dom, screen);
    assert.equal(el.dataset.phase, 'you');
    const you = q('.sh-post__you');
    assert.ok(shown(you), 'your match shows');
    assert.match(textOf(you), /Vik.*You.*MVP/);
    assert.deepEqual([...you.querySelectorAll('.sh-post__fig')].map((f) => textOf(f)), ['27Kills', '11Deaths', '6Assists', '2950Score']);
    assert.equal(shown(q('.sh-post__xp')), false, 'the XP waits');
    assert.equal(focusName(dom), 'Play again');
    assert.equal(shown(q('.sh-rw--lines')), false, 'the corner is empty during your match');
    // 3. The XP counts: its lines in the corner, the challenges ticking; the block shows the total.
    run(mod.post.YOU_MS + 100);
    assert.equal(el.dataset.phase, 'xp');
    assert.equal(shown(you), false, 'one block: your match gave way');
    assert.ok(shown(q('.sh-post__xp')));
    assert.ok(shown(q('.sh-rw--lines')), 'the XP lines count in the corner');
    assert.ok(shown(q('.sh-rw--chals')), 'the challenges tick');
    assert.ok(q('.sh-post__next').classList.contains('is-waiting'), 'the next unlock waits for the end');
    // 4. Settled: the total, the level, the next unlock; the corner holds the unlocks and challenges.
    run(mod.timeline.buildTimeline(prog, 9000).total + 200);
    assert.equal(el.dataset.phase, 'rest');
    assert.ok(shown(q('.sh-post__xp')));
    const total = prog.lines.reduce((n, l) => n + (l.held ? 0 : l.xp), 0);
    assert.equal(textOf(q('.sh-post__total')), `+${total.toLocaleString('en-US')} XP`);
    assert.equal(q('.sh-post__next').classList.contains('is-waiting'), false);
    assert.equal(shown(q('.sh-rw--lines')), false, 'the breakdown is behind its door once settled');
    assert.ok(shown(q('.sh-rw--chals')));
    assert.equal(shown(q('.sh-rw--unlocks')), prog.unlocked.length > 0);
    // The menu never moved: the same three lines, in the same order, all along.
    assert.deepEqual([...q('.sh-post__menu').querySelectorAll('.sh-vi')].filter(shown).map((b) => textOf(b.querySelector('.sh-vi__label'))), ['Play again', 'Scoreboard', 'Main menu']);
  });
});

test('post-match v3: the slam and the sequence skip with a fresh key; the XP never plays twice', opts, async () => {
  await withPost({}, async ({ dom, screen, q, sounds }) => {
    dom.advance(500);
    dom.key('x', { code: 'KeyX' }); // a fresh key, past the grace
    screen.update();
    assert.equal(screen.el.dataset.phase, 'you', 'the slam is skipped');
    dom.advance(500);
    dom.key('x', { code: 'KeyX' });
    screen.update();
    screen.update();
    assert.equal(screen.el.dataset.phase, 'rest', 'your match and the sequence skip to the end');
    assert.ok(shown(q('.sh-post__xp')));
    assert.deepEqual(sounds, [], 'nothing it jumped over is played');
  });
});

test('post-match v3: the final scoreboard is a door: SCOREBOARD opens it on the right, Esc (pad B) closes it onto its line', opts, async () => {
  await withPost({}, async ({ dom, screen, q, run, prog }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    const board = q('.sh-post__board');
    const btn = q('.sh-post__boardbtn');
    assert.equal(shown(board), false, 'hidden until asked for');
    dom.press('ArrowDown');
    assert.equal(focusName(dom), 'Scoreboard');
    dom.press('Enter');
    assert.ok(shown(board), 'Enter opens it');
    assert.ok(screen.el.classList.contains('is-board'));
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.ok(btn.classList.contains('is-open'));
    // Two tables side by side, your row lit, the MVP marked, the bots quieter.
    const tables = board.querySelectorAll('.sh-pb');
    assert.equal(tables.length, 2);
    assert.match(textOf(tables[0].querySelector('.sh-pb__head')), /^Alpha50$/i);
    const me = board.querySelector('.sh-pb__row.is-you');
    assert.match(textOf(me), /^VikYouMVP2711629 ?50$/);
    assert.ok(board.querySelector('.sh-pb__row.is-bot'));
    assert.match(textOf(screen.el.querySelector('.sh-post__hints')), /\[Esc\]Back/);
    // It stays open while the focus walks the menu; B closes it from anywhere, onto its line.
    dom.press('ArrowUp');
    assert.equal(focusName(dom), 'Play again');
    assert.ok(shown(board));
    dom.pad('Escape');
    assert.equal(shown(board), false, 'B closes it');
    assert.equal(focusName(dom), 'Scoreboard', 'onto its line');
    // Esc again is not consumed: nothing on the summary is ever cancelled (nothing counts down).
    assert.equal(screen.onEscape(), false);
    // A pointer opens and closes it too.
    dom.tap(btn);
    assert.ok(shown(board));
    dom.tap(btn);
    assert.equal(shown(board), false);
  });
});

test('post-match v3: Free-For-All says the winner and keeps one table with headshots', opts, async () => {
  await withPost({ mode: 'ffa' }, async ({ dom, screen, q }) => {
    assert.equal(textOf(q('.sh-post__line')), 'Vik takes the match');
    endSlam(dom, screen);
    dom.tap(q('.sh-post__boardbtn'));
    const tables = q('.sh-post__board').querySelectorAll('.sh-pb');
    assert.equal(tables.length, 1);
    assert.ok(tables[0].classList.contains('sh-pb--wide'));
    assert.match(textOf(tables[0].querySelector('.sh-pb__cols')), /HS/);
  });
});

test('post-match v3: the XP breakdown is a door of the settled XP: the block opens its lines in the corner; Esc closes it', opts, async () => {
  await withPost({}, async ({ dom, screen, q, run, prog }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    const xp = q('.sh-post__xp');
    dom.press('ArrowUp');
    assert.ok(dom.doc.activeElement === xp, `Up from PLAY AGAIN reaches the XP block (${focusName(dom)})`);
    dom.press('Enter');
    assert.equal(xp.getAttribute('aria-expanded'), 'true');
    assert.ok(shown(q('.sh-rw--lines')), 'the XP lines, one row a source');
    assert.equal(q('.sh-rw__lines').querySelectorAll('.sh-rw__line').length, prog.lines.length);
    assert.equal(shown(q('.sh-rw--chals')), false, 'the breakdown alone');
    dom.pad('Escape');
    assert.equal(xp.getAttribute('aria-expanded'), 'false');
    assert.ok(dom.doc.activeElement === xp, 'B closes it onto the block');
    assert.ok(shown(q('.sh-rw--chals')));
    // The scoreboard and the breakdown are one door at a time.
    dom.press('Enter');
    dom.tap(q('.sh-post__boardbtn'));
    assert.equal(xp.getAttribute('aria-expanded'), 'false');
  });
});

test('post-match v3 keys and pad: Up / Down walk the column, Tab follows it, PLAY AGAIN first', opts, async () => {
  await withPost({}, async ({ dom, screen, run, prog }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    const walk = [];
    for (let i = 0; i < 3; i++) {
      dom.pad('ArrowDown');
      walk.push(focusName(dom));
    }
    assert.deepEqual(walk, ['Scoreboard', 'Main menu', 'Main menu'], 'the d-pad walks down and stops at the end');
    for (let i = 0; i < 3; i++) dom.press('ArrowUp');
    assert.equal(screen.el.querySelector('.sh-post__xp'), dom.doc.activeElement, 'Up reaches the XP block above the menu');
    const xp = screen.el.querySelector('.sh-post__xp');
    const tabs = [];
    for (let i = 0; i < 4; i++) {
      dom.press('Tab');
      tabs.push(dom.doc.activeElement === xp ? 'XP' : focusName(dom));
    }
    assert.deepEqual(tabs, ['Play again', 'Scoreboard', 'Main menu', 'XP'], 'Tab follows the screen and wraps');
    // Nothing focused: the first arrow enters on PLAY AGAIN.
    dom.doc.activeElement.blur();
    dom.pad('ArrowDown');
    assert.equal(focusName(dom), 'Play again');
  });
});

test('post-match v3: pad A presses PLAY AGAIN once settled, and is a skip while the sequence plays (never a press)', opts, async () => {
  await withPost({}, async ({ dom, screen, sent, run, prog }) => {
    endSlam(dom, screen);
    assert.equal(focusName(dom), 'Play again');
    dom.advance(600);
    dom.padA();
    screen.update();
    assert.deepEqual(sent, [], 'A during your match skips, never a press');
    assert.equal(screen.el.dataset.phase, 'rest', 'and the skip lands on the settled screen');
    dom.padA();
    assert.deepEqual(sent, [], 'inside the grace after a skip: nothing');
    run(600);
    dom.padA();
    assert.deepEqual(sent, [[EV.UI_PLAY_AGAIN, { name: 'Vik' }]], 'then A plays again');
    assert.equal(textOf(screen.el.querySelector('.sh-post__again .sh-vi__label')), 'Finding match', 'and says so');
    void prog;
  });
});

test('post-match v3: a held Enter (auto-repeat) or Space never presses PLAY AGAIN; a fresh Enter does', opts, async () => {
  await withPost({}, async ({ dom, screen, sent, run, prog }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 600);
    dom.press('Enter', { repeat: true });
    assert.deepEqual(sent, []);
    dom.press('Enter');
    assert.equal(sent.length, 1);
  });
});

test('post-match v3: a public summary never counts down and never moves on: PLAY AGAIN, SCOREBOARD, MAIN MENU; ten minutes later nothing was sent', opts, async () => {
  await withPost({ isPublic: true }, async ({ dom, screen, sent, q, run, prog, setServer }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 1200);
    assert.equal(q('.sh-post__cancel'), null, 'no Cancel');
    assert.equal(q('.sh-post__return'), null, 'no "Lobby in"');
    assert.equal(textOf(q('.sh-post__again .sh-vi__v')), 'Straight into the next match');
    assert.doesNotMatch(textOf(q('.sh-post__hints')), /Cancel/);
    assert.equal(screen.onEscape(), false, 'Esc has nothing to cancel');
    setServer(600000);
    run(600000, 5000);
    assert.deepEqual(sent, [], 'nothing was ever sent for the player');
    assert.doesNotMatch(textOf(screen.el), /Lobby in|Next match in|sit the next one out/i);
  });
});

test('post-match v3: a private room\'s summary, host and member alike: BACK TO ROOM (with the room as it is), SCOREBOARD, LEAVE ROOM; no READY; no progress settles on your match; a degraded store says so', opts, async () => {
  for (const host of [true, false]) {
    await withPost({ isPublic: false, host, back: 2, progress: null, profile: { degraded: true } }, async ({ dom, screen, sent, q, run }) => {
      endSlam(dom, screen);
      assert.deepEqual([...q('.sh-post__menu').querySelectorAll('.sh-vi')].filter(shown).map((b) => textOf(b.querySelector('.sh-vi__label'))), ['Back to room', 'Scoreboard', 'Leave room'], host ? 'the host' : 'a member');
      assert.equal(textOf(q('.sh-post__again .sh-vi__v')), '2 players are back');
      run(3200);
      assert.equal(screen.el.dataset.phase, 'rest');
      assert.ok(shown(q('.sh-post__you')), 'your match is the settled block');
      assert.equal(shown(q('.sh-post__xp')), false);
      assert.ok(shown(q('.sh-post__quiet')));
      assert.equal(textOf(q('.sh-post__quiet')), 'Progress is not being saved right now.');
      dom.press('Enter');
      assert.deepEqual(sent, [[EV.UI_BACK_TO_ROOM, {}]], 'BACK TO ROOM, never READY or a start');
      assert.equal(textOf(q('.sh-post__again .sh-vi__v')), 'Going back');
      dom.advance(500);
      dom.press('Enter');
      assert.equal(sent.length, 1, 'once');
    });
  }
  // The room plays a match without this player: the line says the press joins it.
  await withPost({ isPublic: false, roomPhase: 'match' }, async ({ dom, screen, q }) => {
    endSlam(dom, screen);
    assert.equal(textOf(q('.sh-post__again .sh-vi__v')), 'Your room is playing: join its match');
  });
});

test('post-match v3: MAIN MENU (public) and LEAVE ROOM (private) leave at once, by key or pad', opts, async () => {
  for (const [isPublic, word] of [[true, 'Main menu'], [false, 'Leave room']]) {
    await withPost({ isPublic }, async ({ dom, screen, sent }) => {
      endSlam(dom, screen);
      dom.pad('ArrowDown');
      dom.pad('ArrowDown');
      assert.equal(focusName(dom), word);
      dom.padA();
      assert.deepEqual(sent, [[EV.UI_LEAVE_ROOM, {}]]);
    });
  }
});

test('post-match v3 sheet: the Pause\'s language (no plates, no teal, no glass), the result where it stays, four sizes', () => {
  const sheet = css('client/src/ui/shell/postmatch.css') + css('client/src/ui/shell/v3.css');
  assert.doesNotMatch(sheet, /backdrop-filter/);
  assert.doesNotMatch(sheet, /--bl-color-(accent|tile|cta)\b/, 'no teal, no tiles, no white slab');
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.ok(['0', '50%'].includes(m[1].trim()), `no rounded plates (the burst glow alone is a soft ellipse): border-radius ${m[1]}`);
  const sizes = new Set([...sheet.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.ok(sizes.size <= 4, `at most four sizes: ${[...sizes].join(', ')}`);
  // During the slam the rest of the screen waits; the result is not moved by it.
  assert.match(sheet, /\.sh-post\[data-phase='slam'\] \.sh-post__menu[^{]*\{[^}]*visibility:\s*hidden/);
  assert.doesNotMatch(sheet, /\.sh-post\.is-slam \.sh-post__col\b/, 'the column itself never moves');
  // Below 1000 px wide one scrolling column.
  assert.match(sheet, /@media \(max-width: 999px\)\s*\{\s*\.sh-post\s*\{[^}]*overflow-y:\s*auto/);
});

test('post-match v3: a guest\'s "Sign in to keep this XP" is a door the keys and a pad reach (Google\'s own button is a frame they cannot)', opts, async () => {
  await withPost({ progress: { kind: 'guest', level: 2, frac: 0.4 }, config: { google: 'g', support: '' } }, async ({ dom, screen, q, run, prog, opened }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    assert.ok(shown(q('.sh-rw__guest')), 'the guest box, once settled');
    for (let i = 0; i < 3; i++) dom.pad('ArrowDown');
    assert.ok(dom.doc.activeElement === q('.sh-rw__guestlead'), `Down from LEAVE ROOM reaches the sign-in door (${focusName(dom)})`);
    dom.padA();
    assert.deepEqual(opened, ['signin']);
  });
  // Sign-in not set up: the lead is words only (it says where progress lives), not a stop.
  await withPost({ progress: { kind: 'guest', level: 2, frac: 0.4 } }, async ({ dom, screen, q, run, prog }) => {
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    assert.equal(textOf(q('.sh-rw__guestlead')), 'Progress is kept on this browser');
    assert.equal(q('.sh-rw__guestlead').disabled, true);
  });
});

test('v3 column: below 1000 px wide the focused control is kept in view, and an opened door is brought up', async () => {
  const { reveal } = await import('../client/src/ui/shell/v3.js');
  const saved = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
  try {
    const scroller = { scrollTop: 0, scrollHeight: 1600, clientHeight: 800, getBoundingClientRect: () => ({ top: 0, bottom: 800, height: 800 }) };
    const at = (top) => ({ getBoundingClientRect: () => ({ top: top - scroller.scrollTop, bottom: top + 40 - scroller.scrollTop }) });
    reveal(scroller, at(1100));
    assert.ok(scroller.scrollTop > 0 && 1100 + 40 - scroller.scrollTop <= 800, `a control below the fold comes up (${scroller.scrollTop})`);
    reveal(scroller, at(100));
    assert.ok(100 - scroller.scrollTop >= 0, 'and one above it comes down');
    reveal(scroller, at(1200), 'start');
    assert.ok(Math.abs(1200 - scroller.scrollTop - 48) < 1, 'a door opened in the column is brought to its top');
    globalThis.getComputedStyle = () => ({ overflowY: 'hidden' });
    const before = scroller.scrollTop;
    reveal(scroller, at(100));
    assert.equal(scroller.scrollTop, before, 'a screen that does not scroll (a laptop) is never moved');
  } finally {
    globalThis.getComputedStyle = saved;
  }
});

test('post-match v3: a guest unlock is usable at once (the server lets a guest wear what its level unlocked): "New", not "Held"', opts, async () => {
  await withPost({ progress: { kind: 'guest', level: 2, frac: 0.4 }, config: { google: '', support: '' } }, async ({ dom, screen, q, run, prog }) => {
    assert.ok(prog.unlocked.length > 0, 'the fixture levels up into an unlock');
    endSlam(dom, screen);
    run(mod.post.YOU_MS + mod.timeline.buildTimeline(prog, 9000).total + 400);
    const states = [...q('.sh-rw--unlocks').querySelectorAll('[data-state]')].map((n) => n.dataset.state);
    assert.ok(states.length > 0, 'the unlock tiles say what each is to you');
    assert.ok(states.every((st) => st === 'owned' || st === 'equipped'), states.join(','));
    assert.doesNotMatch(textOf(q('.sh-rw--unlocks')), /Held/);
  });
});
