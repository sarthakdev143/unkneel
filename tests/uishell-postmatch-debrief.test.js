// Post-match: the Clean Debrief (v4 2026-11-21; CONTRACT 9.12): the outcome, one score line, three big
// numbers, one XP bar, at most one unlock line, the buttons; the scoreboard and the XP breakdown behind
// doors; the whole sequence in at most 3 s, any input skips it, the buttons live from the first frame. These tests run the screen on the small DOM
// of tests/support/v3dom.js with keys.js listening on window, as the shell does: real key order, a
// pad's d-pad and B as untrusted keydowns on the focused element, pad A as an untrusted click. The
// real browser run is tools/nav-check-screens-v3.mjs.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM, TEAM_NAMES } from '../shared/constants.js';
import { installDom, textOf, focusName } from './support/v3dom.js';
import { sheetAt } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      post: await import('../client/src/ui/shell/screenPostmatch.js'),
      keys: await import('../client/src/ui/shell/keys.js'),
      timeline: await import('../client/src/ui/shell/rewardTimeline.js'),
      fixtures: await import('../client/dev/shellFixtures.js'),
      progression: await import('../shared/progression.js'),
      model: await import('../client/src/ui/shell/model.js'),
    }
  : null;
const ROWS = [
  { id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 },
  { id: 2, name: 'Halden', team: TEAM.ALPHA, kills: 19, deaths: 15, assists: 4, headshots: 3, score: 2175, bestStreak: 4 },
  { id: 3, name: 'Rook', team: TEAM.BRAVO, kills: 21, deaths: 14, assists: 9, headshots: 5, score: 2675, bestStreak: 5, isBot: true },
];

async function withPost({ progress = {}, mode = 'tdm', isPublic = true, roomPhase = null, back = 0, profile = null, config = { google: '', support: '' }, reduced = false, seek = null } = {}, fn) {
  const dom = installDom();
  if (reduced) globalThis.matchMedia = () => ({ matches: true });
  const events = createEventBus();
  const sent = [];
  for (const ev of [EV.UI_PLAY_AGAIN, EV.UI_SET_READY, EV.UI_LEAVE_ROOM, EV.UI_BACK_TO_ROOM]) events.on(ev, (p) => sent.push([ev, p]));
  let prog = progress === null ? null : mod.fixtures.makeProgress(progress);
  const result = { matchId: 7, mode, mapId: 'drydock', reason: 'score', durationMs: 512000, teamScores: [50, 43], mvpId: 1, winnerTeam: TEAM.ALPHA, winnerId: 1, draw: false, rows: ROWS };
  const room = {
    settings: { isPublic },
    phase: roomPhase || (isPublic ? 'match' : 'lobby'),
    players: [{ id: 1, ready: false, onSummary: true }, ...Array.from({ length: back }, (_, i) => ({ id: 2 + i, ready: false, onSummary: false }))],
  };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: seek },
    input: { getBindings: () => [{ action: 'forward', group: 'move', codes: ['KeyW'] }, { action: 'jump', group: 'move', codes: ['Space'] }] },
    game: {
      getResult: () => result,
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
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
    // The Match report's chunk (an import()): in before anything is looked at.
    await screen.ready();
    await fn({ dom, screen, sent, sounds, q, run, prog, result, opened, events, setProgress: (p) => (prog = p) });
  } finally {
    keys.dispose();
    screen.dispose();
    dom.restore();
  }
}
const shown = (el) => !!el && el.offsetParent !== null;
const menuWords = (q) => [...q('.sh-post__menu').children].filter(shown).map((b) => textOf(b.querySelector('.sh-fill__label, .sh-tile__label')));

test('debrief: the outcome, one score line, three big numbers and MVP, one XP bar, the buttons; nothing else', opts, async () => {
  await withPost({}, ({ q, screen, run }) => {
    run(3000);
    assert.equal(textOf(q('.sh-post__banner')), 'Victory');
    assert.equal(textOf(q('.sh-post__line')), `${TEAM_NAMES[TEAM.ALPHA]}50${''}43${TEAM_NAMES[TEAM.BRAVO]}`, 'the teams\' score in one line');
    const figs = [...screen.el.querySelectorAll('.sh-post__fig')].map((f) => textOf(f));
    assert.deepEqual(figs, ['27Kills', '11Deaths', '2950Score'], 'three numbers: KILLS · DEATHS · SCORE');
    assert.equal(shown(q('.sh-post__mvp')), true, 'MVP');
    assert.match(textOf(q('.sh-post__total')), /^\+[\d,]+ XP$/);
    assert.equal(textOf(q('.sh-post__emblem')), String(mod.progression.levelInfo(mod.fixtures.makeProgress({}).xpAfter).level), 'the level emblem');
    assert.deepEqual(menuWords(q), ['Play again', 'Scoreboard', 'Main menu']);
    assert.equal(screen.el.querySelectorAll('.sh-fill').length, 1, 'one filled button');
    assert.ok(q('.sh-post__again').classList.contains('sh-fill'), 'and it is PLAY AGAIN');
    // Cut: the kicker, the lists, the "Next" line and the XP numbers on the surface, key hints, helper text.
    for (const gone of ['.sh-post__context', '.sh-rw', '.sh-post__corner', '.sh-v3__keys', '.sh-post__hints']) assert.equal(q(gone), null, gone);
    const words = textOf(q('.sh-post__col'));
    for (const gone of [/Next/, /\d+ \/ \d+ XP/, /Lobby in/, /Straight into/, /\[Enter\]/, /Challenges/, /Assists/]) assert.doesNotMatch(words, gone);
    assert.ok(!shown(q('.sh-post__breakdown')), 'the breakdown is shut');
    assert.ok(shown(q('.sh-post__report')), 'the Match report stands on the right (tests/uishell-postmatch-report)');
  });
});

test('debrief: at most one unlock line ("+N more"); a guest sees one line to sign in only where sign-in is set up', opts, async () => {
  // Level 13 at 0.6 to a two-level climb: several unlocks, one line.
  await withPost({ progress: { level: 4, frac: 0.9, kills: 60 } }, ({ q, run, prog }) => {
    run(3000);
    assert.ok(prog.unlocked.length >= 2, 'a climb with more than one unlock');
    assert.match(textOf(q('.sh-post__unlock')), new RegExp(`^Unlocked: .+ \\+${prog.unlocked.length - 1} more$`));
    assert.equal(q('.sh-post__col').querySelectorAll('.sh-post__unlock').length, 1);
  });
  await withPost({ progress: { kind: 'guest' }, profile: { kind: 'guest' }, config: { google: 'g', support: '' } }, ({ q, run, opened, dom }) => {
    run(3000);
    assert.equal(shown(q('.sh-post__guest')), true);
    assert.equal(textOf(q('.sh-post__signin')), 'Sign in to keep your progress');
    dom.tap(q('.sh-post__signin'));
    assert.deepEqual(opened, ['signin'], 'a door the keys and a pad reach (Google\'s own button is a frame they cannot)');
  });
  await withPost({ progress: { kind: 'guest' }, profile: { kind: 'guest' }, config: { google: '', support: '' } }, ({ q, run }) => {
    run(3000);
    assert.equal(shown(q('.sh-post__guest')), false, 'no sign-in on this server: nothing to say');
  });
});

test('debrief timing: everything is up at once; the XP fills by 3 s; LEVEL UP once with one sting; a fresh key or a click skips', opts, async () => {
  await withPost({ progress: { level: 4, frac: 0.9, kills: 60 } }, ({ q, screen, run, sounds }) => {
    assert.ok(shown(q('.sh-post__again')), 'the buttons are there from the first frame');
    run(400);
    assert.equal(screen.phase(), 'xp', 'the XP fills');
    run(2600);
    assert.equal(screen.phase(), 'rest', 'done within 3 s of the screen showing');
    assert.ok(screen.el.classList.contains('is-levelup'), 'LEVEL UP');
    assert.equal(sounds.filter((s) => s === 'levelup').length, 1, 'one sting, however many levels');
    assert.equal(sounds.filter((s) => s === 'rankup').length, 0, 'no synthesized stinger');
    assert.equal(q('.sh-post__fill').style.transform, `scaleX(${(() => {
      const info = mod.progression.levelInfo(mod.fixtures.makeProgress({ level: 4, frac: 0.9, kills: 60 }).xpAfter);
      return (info.into / info.need).toFixed(4);
    })()})`);
  });
  await withPost({}, ({ screen, run, dom }) => {
    run(600);
    assert.equal(screen.phase(), 'xp');
    dom.key('KeyW', { code: 'KeyW' });
    run(50);
    assert.equal(screen.phase(), 'xp', 'a movement key never skips');
    dom.key('x', { code: 'KeyX', repeat: true });
    run(50);
    assert.equal(screen.phase(), 'xp', 'nor a held one');
    dom.key('x', { code: 'KeyX' });
    run(50);
    assert.equal(screen.phase(), 'rest', 'a fresh key skips to the end');
  });
});

test('debrief: PLAY AGAIN works from the first frame by a click; a key or a pad\'s A only after the 300 ms guard, never held, never a movement key', opts, async () => {
  await withPost({}, ({ q, sent, dom }) => {
    // A click at once.
    dom.tap(q('.sh-post__again'));
    assert.equal(sent.filter(([ev]) => ev === EV.UI_PLAY_AGAIN).length, 1, 'a click works from the first frame');
  });
  await withPost({}, ({ dom, sent, run }) => {
    assert.equal(focusName(dom), 'Play again', 'the first focus is PLAY AGAIN');
    dom.press('Enter');
    dom.padA();
    assert.equal(sent.length, 0, 'inside the guard: a held fire key or A from the match presses nothing');
    run(350);
    dom.press('Enter', { repeat: true });
    dom.press(' ', { code: 'Space' });
    assert.equal(sent.length, 0, 'never an auto-repeat, never the jump key');
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_PLAY_AGAIN, { name: 'Vik' }]], 'a fresh Enter after the guard');
  });
  await withPost({}, ({ dom, sent, run }) => {
    run(350);
    dom.padA();
    assert.equal(sent.length, 1, 'pad A after the guard');
  });
});

test('debrief: SCOREBOARD shows the report\'s scoreboard; the XP breakdown opens over the report; Esc (pad B) closes onto its control', opts, async () => {
  await withPost({}, ({ q, dom, run, screen }) => {
    run(3000);
    dom.tap(q('.sh-post__boardbtn'));
    assert.equal(screen.tab(), 'board');
    assert.equal(shown(q('.sh-rp__board')), true);
    assert.match(textOf(q('.sh-rp__meta')), /Drydock · Classic · 8:32$/, 'the old kicker heads the report');
    assert.equal(q('.sh-rp__board').querySelectorAll('.sh-pb').length, 2, 'the two teams');
    dom.tap(q('.sh-post__xp'));
    assert.equal(screen.el.classList.contains('is-xp'), true, 'the breakdown stands in the report\'s place');
    assert.equal(shown(q('.sh-post__breakdown')), true);
    const text = textOf(q('.sh-post__breakdown'));
    assert.match(text, /Kills/);
    assert.match(text, /Level \d+ · [\d,]+ \/ [\d,]+ XP/, 'the numbers live here');
    assert.match(text, /Next: .+ in [\d,]+ XP/, 'and the next unlock');
    q('.sh-post__xp').focus();
    dom.pad('Escape');
    assert.equal(shown(q('.sh-post__breakdown')), false);
    assert.equal(focusName(dom), 'xp', 'back on its control');
  });
});

test('debrief XP breakdown (firstrun-2): a visible CLOSE in its head, a real button, back to the report with the focus on the XP bar; Esc as ever', opts, async () => {
  await withPost({}, ({ q, dom, run, screen }) => {
    run(3000);
    const close = q('.sh-post__xpclose');
    assert.ok(close, 'a close control');
    assert.equal(close.tagName, 'BUTTON');
    assert.equal(shown(close), false, 'shut with the breakdown');
    dom.tap(q('.sh-post__xp'));
    assert.equal(shown(q('.sh-post__breakdown')), true);
    assert.equal(shown(close), true, 'in view while it is open');
    assert.match(textOf(close), /Close/);
    assert.ok(q('.sh-post__breakdown .sh-post__boardhead').contains(close), 'in its head, beside XP');
    dom.tap(close);
    assert.equal(shown(q('.sh-post__breakdown')), false, 'closed');
    assert.equal(screen.el.classList.contains('is-xp'), false, 'the report is back');
    assert.equal(q('.sh-post__xp').getAttribute('aria-expanded'), 'false');
    assert.equal(focusName(dom), 'xp', 'the focus back on the XP bar');
  });
});

test('debrief keys and pad: Up / Down walk the XP bar and the buttons, PLAY AGAIN first; Tab follows', opts, async () => {
  await withPost({}, ({ dom, run }) => {
    run(3000);
    assert.equal(focusName(dom), 'Play again');
    const walk = [];
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
      dom.pad(k);
      walk.push(focusName(dom));
    }
    // progression: the match unlocked the Dusk card, so its reveal's EQUIP stands between the XP bar and the buttons.
    assert.deepEqual(walk, ['Scoreboard', 'Main menu', 'Scoreboard', 'Play again', 'Equip Dusk', 'xp']);
  });
});

test('debrief: a public summary never counts down and never moves on; ten minutes later nothing was sent', opts, async () => {
  await withPost({}, ({ q, sent, run }) => {
    run(600000, 1000);
    assert.equal(sent.length, 0);
    assert.doesNotMatch(textOf(q('.sh-post__col')), /\d+ ?s\b|in \d/);
  });
});

test('debrief: a private room, host and member alike: BACK TO ROOM (with the room as it is), SCOREBOARD, LEAVE ROOM', opts, async () => {
  await withPost({ isPublic: false, back: 2 }, ({ q, dom, sent, run }) => {
    run(3000);
    assert.deepEqual(menuWords(q), ['Back to room', 'Scoreboard', 'Leave room']);
    assert.equal(textOf(q('.sh-post__again .sh-fill__sub')), '2 players are back');
    dom.press('Enter');
    assert.deepEqual(sent, [[EV.UI_BACK_TO_ROOM, {}]]);
    assert.equal(textOf(q('.sh-post__again .sh-fill__sub')), 'Going back');
  });
  await withPost({ isPublic: false, roomPhase: 'match' }, ({ q, run }) => {
    run(3000);
    assert.equal(textOf(q('.sh-post__again .sh-fill__sub')), 'Your room is playing: join its match');
  });
});

test('debrief: MAIN MENU (public) and LEAVE ROOM (private) leave at once; a refusal brings PLAY AGAIN back, saying so', opts, async () => {
  await withPost({}, ({ q, dom, sent, run, events }) => {
    run(3000);
    dom.press('Enter');
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Finding match');
    assert.equal(q('.sh-post__again').disabled, true);
    events.emit(EV.NET_ERROR, { code: 'SERVER_FULL', message: 'full' });
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Play again');
    assert.equal(textOf(q('.sh-post__again .sh-fill__sub')), "Couldn't join. Try again.");
    dom.tap(q('.sh-post__leave'));
    assert.deepEqual(sent.at(-1), [EV.UI_LEAVE_ROOM, {}]);
  });
});

test('debrief: the store-outage notice (SAVE_DOWN) inside the refusal window never refuses PLAY AGAIN (LOW-3)', opts, async () => {
  await withPost({}, ({ q, dom, run, events }) => {
    run(3000);
    dom.press('Enter');
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Finding match');
    events.emit(EV.NET_ERROR, { code: 'SAVE_DOWN', message: 'Progress is not being saved right now.' });
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Finding match', 'the unsolicited notice is no refusal: PLAY AGAIN stays sent');
    assert.notEqual(textOf(q('.sh-post__again .sh-fill__sub')), "Couldn't join. Try again.");
    events.emit(EV.NET_ERROR, { code: 'SERVER_FULL', message: 'full' });
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Play again', 'a real refusal in the window still brings it back');
    assert.equal(textOf(q('.sh-post__again .sh-fill__sub')), "Couldn't join. Try again.");
  });
});

test('debrief: no progress yet holds no XP bar (never a spinner); a degraded store says so; reduced motion is the final state at once, silently', opts, async () => {
  await withPost({ progress: null }, ({ q, run, screen }) => {
    run(500);
    assert.equal(shown(q('.sh-post__xp')), false);
    run(3000);
    assert.equal(screen.phase(), 'rest');
  });
  await withPost({ progress: null, profile: { degraded: true } }, ({ q, run }) => {
    run(3500);
    assert.equal(shown(q('.sh-post__quiet')), true);
  });
  await withPost({ progress: { level: 4, frac: 0.9, kills: 60 }, reduced: true }, ({ screen, sounds }) => {
    screen.update();
    assert.equal(screen.phase(), 'rest');
    assert.deepEqual(sounds.filter((s) => s === 'levelup' || s === 'rankup' || s === 'xp'), []);
  });
});

test('debrief sheet: the Clean Debrief\'s language and four sizes; the sequence and the doors by transform and opacity', () => {
  // A whole-sheet census (absences, every radius/size/transition): no built element can judge
  // what the sheet never says, so the text comes through the seam (sheetAt), not a pin here.
  const sheet = sheetAt(new URL('../client/src/ui/shell/postmatch.css', import.meta.url));
  assert.doesNotMatch(sheet, /backdrop-filter|#4fe0bf|--bl-color-accent/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0');
  const sizes = new Set([...sheet.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.deepEqual([...sizes].sort(), ['var(--bl-size-hud-m)', 'var(--bl-size-item)', 'var(--bl-size-label)', 'var(--bl-size-title)'].sort());
  for (const m of sheet.matchAll(/transition:\s*([^;]+);/g)) for (const p of m[1].split(',').map((x) => x.trim().split(/\s+/)[0])) assert.ok(['opacity', 'transform', 'color'].includes(p), p);
  assert.equal(mod.timeline.DEBRIEF.ENTER_MS + mod.timeline.DEBRIEF.XP_MS <= mod.timeline.DEBRIEF.MAX_MS, true, 'at most 3 s');
  assert.equal(mod.timeline.DEBRIEF.MAX_MS, 3000);
  assert.equal(mod.timeline.DEBRIEF.GUARD_MS, 300);
});

test('debrief: a progress that comes late fills in what is left of the 3 s (never under 0.6 s), so the screen still settles on time', opts, async () => {
  await withPost({ progress: null }, ({ screen, run, setProgress }) => {
    run(1500);
    setProgress(mod.fixtures.makeProgress({}));
    run(50);
    assert.equal(screen.phase(), 'xp', 'it fills');
    run(1500);
    assert.equal(screen.phase(), 'rest', 'by 3 s after the screen showed (1.5 s late, a 1.5 s fill)');
  });
  await withPost({ progress: null }, ({ screen, run, setProgress }) => {
    run(2900);
    setProgress(mod.fixtures.makeProgress({}));
    run(50);
    assert.equal(screen.phase(), 'xp');
    run(400);
    assert.equal(screen.phase(), 'xp', 'never a flash: at least 0.6 s');
    run(300);
    assert.equal(screen.phase(), 'rest');
  });
});

test('debrief: a match that paid nothing (+0 XP) still settles on time', opts, async () => {
  await withPost({ progress: null }, ({ screen, run, setProgress }) => {
    const p = mod.fixtures.makeProgress({});
    setProgress({ ...p, lines: [], xpAfter: p.xpBefore, unlocked: [] });
    run(3000);
    assert.equal(screen.phase(), 'rest');
  });
});

test('debrief (v4, after loadout-v4): a guest unlock is usable at once (the server lets a guest wear what its level unlocked): the one line names it, never "Held"', opts, async () => {
  await withPost({ progress: { kind: 'guest', level: 2, frac: 0.4 }, config: { google: '', support: '' } }, async ({ q, run, prog }) => {
    assert.ok(prog.unlocked.length > 0, 'the fixture levels up into an unlock');
    run(mod.timeline.DEBRIEF.MAX_MS + 400);
    const line = textOf(q('.sh-post__unlock'));
    assert.match(line, /^Unlocked: /, 'the unlock line, as an account\'s');
    assert.match(line, /^Unlocked: S.* camo|^Unlocked: /);
    assert.doesNotMatch(line, /Held|finish/, 'a camo, never Held, never the jargon "finish" (firstrun-2)');
    assert.equal(shown(q('.sh-post__guest')), false, 'no sign-in line where sign-in is not set up');
  });
});

// Polish 4 (CONTRACT 9.12, the Debrief's timing): the unlock line stands clear while the XP fills and
// fades in once the sequence rests, with one "unlock"; silent, as the level-up sting, on a skip, under
// reduced motion and on a viewer seek.
test('debrief polish 4: the unlock line waits for the rest, then comes in with one unlock; silent on a skip, under reduced motion and on a seek', opts, async () => {
  const unlocking = { level: 4, frac: 0.9, kills: 60 };
  await withPost({ progress: unlocking }, ({ q, screen, run, sounds }) => {
    run(400);
    assert.equal(screen.phase(), 'xp');
    assert.equal(q('.sh-post__reveal').hidden, false, 'the reveal in its place from the start (nothing moves when it shows)');
    assert.equal(q('.sh-post__unlock').hidden, true, 'the line it stands in for steps aside');
    assert.equal(q('.sh-rv').classList.contains('is-in'), false, 'not in yet');
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'not yet');
    run(2600);
    assert.equal(screen.phase(), 'rest');
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'the reveal comes in silent: no synthesised sound (recorded only, 2026-11-30)');
    assert.ok(q('.sh-rv').classList.contains('is-in') && q('.sh-rv').classList.contains('is-playing'), 'the reveal comes in, played');
    run(1000);
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'and never after');
    assert.deepEqual(sounds.filter((s) => s === 'levelup'), ['levelup'], 'the recorded level-up sting, once');
  });
  await withPost({ progress: {} }, ({ q, screen, run, sounds }) => {
    run(3000);
    assert.equal(screen.phase(), 'rest');
    assert.equal(sounds.includes('unlock'), q('.sh-post__unlock').hidden === false, "only main's unlock line (no reveal) keeps its unlock");
  });
  // The flattened curve: with the default challenge lines this fixture now climbs 20 -> 22 and unlocks
  // t_specialist; without them it still climbs 20 -> 21 and unlocks nothing.
  await withPost({ progress: { level: 20, frac: 0.1, kills: 2, challenges: [] } }, ({ q, screen, run, sounds }) => {
    run(3000);
    assert.equal(screen.phase(), 'rest');
    assert.equal(q('.sh-post__unlock').hidden, true, 'nothing unlocked: no line');
    assert.equal(q('.sh-post__reveal').hidden, true, 'and no reveal');
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'and no sound');
  });
  await withPost({ progress: unlocking }, ({ screen, run, sounds, dom }) => {
    run(600);
    dom.key('x', { code: 'KeyX' });
    run(50);
    assert.equal(screen.phase(), 'rest', 'skipped');
    run(500);
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'a skip is silent, as the sting is');
  });
  await withPost({ progress: unlocking, reduced: true }, ({ screen, sounds }) => {
    screen.update();
    assert.equal(screen.phase(), 'rest');
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'reduced motion: silent');
  });
  await withPost({ progress: unlocking, seek: 'end' }, ({ screen, run, sounds }) => {
    run(100);
    assert.equal(screen.phase(), 'rest');
    assert.deepEqual(sounds.filter((s) => s === 'unlock'), [], 'a viewer seek: silent');
  });
});

// progression (2026-11-29): the next unlock pull under the XP bar, and the unlock reveal in the unlock
// line's place: the thing itself, its name, EQUIP (one press for the next match); PLAY AGAIN untouched.
test('debrief progression: "N XP to <next unlock>" on its small bar moves with the fill; the reveal names the unlock and EQUIP sends it once', opts, async () => {
  await withPost({}, ({ q, run, prog, events, dom }) => {
    run(3000);
    const pull = textOf(q('.sh-post__pulltext'));
    assert.match(pull, /^[\d,]+ XP to .+$/);
    const after = Math.max(prog.xpBefore, prog.xpAfter);
    const want = mod.model.unlockPull(after);
    assert.equal(pull, want.text, 'the reward after the match\'s XP');
    assert.equal(q('.sh-post__pullfill').style.transform, `scaleX(${want.fraction.toFixed(3)})`);
    assert.equal(textOf(q('.sh-rv__kicker')), 'Unlocked');
    assert.equal(textOf(q('.sh-rv__name')), 'Dusk');
    assert.equal(textOf(q('.sh-rv__more')), `Player card · +${prog.unlocked.length - 1} more`);
    const sent = [];
    events.on(EV.UI_EQUIP, (p) => sent.push(p));
    dom.tap(q('.sh-rv__equip'));
    dom.tap(q('.sh-rv__equip'));
    assert.deepEqual(sent, [{ kind: 'card', id: 'card_dusk' }]);
    assert.equal(textOf(q('.sh-post__again .sh-fill__label')), 'Play again', 'PLAY AGAIN is untouched');
  });
  // Mid-fill the pull counts with the bar.
  await withPost({ progress: { level: 4, frac: 0.2, kills: 30 } }, ({ q, run }) => {
    run(500);
    const early = textOf(q('.sh-post__pulltext'));
    run(2600);
    assert.notEqual(textOf(q('.sh-post__pulltext')), early, 'the XP to go moves as the bar fills');
  });
  // A skip: the reveal stands, never played.
  await withPost({ progress: { level: 4, frac: 0.9, kills: 60 } }, ({ q, screen, run, dom }) => {
    run(600);
    dom.key('x', { code: 'KeyX' });
    run(50);
    assert.equal(screen.phase(), 'rest');
    assert.ok(q('.sh-rv').classList.contains('is-in'));
    assert.equal(q('.sh-rv').classList.contains('is-playing'), false, 'a skip: it simply stands');
  });
});

test('debrief progression: the level-up beat stays clean: no flash along the bar, no landing, the recorded sting', opts, async () => {
  await withPost({ progress: { level: 4, frac: 0.9, kills: 60 } }, ({ q, run, screen, sounds }) => {
    run(3000);
    assert.ok(screen.el.classList.contains('is-levelup'));
    assert.equal(q('.sh-post__bar').classList.contains('is-flash'), false);
    assert.equal(screen.el.classList.contains('is-rankup'), false);
    assert.equal(sounds.filter((s) => s === 'levelup').length, 1);
  });
});

// progression: a challenge the match finished (a win or a match played: those never tick live) and the
// daily set say so on the surface, once the sequence rests, with one "complete" (silent on a skip).
test('debrief progression: a daily done in the match gets one line at rest ("Daily set complete" first), with one complete', opts, async () => {
  let dailyCompletes = -1;
  let setCompletes = -1;
  const daily = (o) => {
    const p = mod.fixtures.makeProgress({ level: 20, frac: 0.1, kills: 4, ...o });
    return p;
  };
  // A daily finished in this match (no unlock): its line, and the chirp at the rest.
  await withPost({ progress: { level: 20, frac: 0.1, kills: 4, challenges: [[1, 7, 8]] } }, async ({ q, screen, run, sounds, prog }) => {
    await screen.ready();
    assert.equal(prog.unlocked.length, 0);
    const done = prog.challenges.find((c) => c.done && c.before < c.target);
    run(3000);
    assert.equal(screen.phase(), 'rest');
    assert.equal(textOf(q('.sh-post__daily')), `Daily done · ${done.label} · +${done.xp} XP`);
    assert.equal(q('.sh-post__daily').hidden, false);
    // The report's honours chirp too (SUMMARY): the daily line adds none (no synthesised sound, 2026-11-30).
    dailyCompletes = sounds.filter((s) => s === 'complete').length;
  });
  // The set beats a single challenge; with an unlock too, the reveal's sound is the rest's one sound.
  await withPost({ progress: null }, async ({ q, screen, run, sounds, setProgress }) => {
    const p = daily({ level: 4, frac: 0.9, kills: 60, challenges: [[1, 7, 8]] });
    p.lines.push({ key: 'dailySet', label: 'Daily set complete', count: 1, xp: 1000, held: false });
    setProgress(p);
    screen.update();
    await screen.ready();
    run(3200);
    assert.equal(textOf(q('.sh-post__daily')), 'Daily set complete · +1,000 XP');
    assert.equal(sounds.filter((s) => s === 'unlock').length, 0, 'the reveal: silent');
    setCompletes = sounds.filter((s) => s === 'complete').length;
  });
  // Nothing finished: no line.
  await withPost({ progress: { level: 20, frac: 0.1, kills: 4, challenges: [[0, 3, 5]] } }, async ({ q, screen, run, sounds }) => {
    await screen.ready();
    run(3000);
    assert.equal(q('.sh-post__daily').hidden, true);
    const base = sounds.filter((s) => s === 'complete').length;
    assert.equal(dailyCompletes, base, 'the daily line: no synthesised complete of its own');
    assert.equal(setCompletes, base, 'the set line: none either');
  });
});

// The column's scroll (the shared column, CONTRACT 9.12) is this screen's own code: below 1000 px wide the screen
// is one scrolling column, so the report a door opens and the focused control stand inside it, 48 clear
// of its edges, by scrollTop alone (scrollIntoView could move the page layers); a screen that does not
// scroll stays put (a laptop: everything is on the screen).
test('debrief column: SCOREBOARD brings the report in from its top; the focused control keeps itself in view; a screen that does not scroll stays put', opts, async () => {
  await withPost({}, ({ q, dom, run, screen }) => {
    run(3000);
    const col = screen.el;
    col.scrollHeight = 900;
    col.clientHeight = 400;
    col.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400 });
    const report = q('.sh-post__report');
    report.getBoundingClientRect = () => ({ left: 0, top: 700, right: 400, bottom: 900, width: 400, height: 200 });
    const leave = q('.sh-post__leave');
    leave.getBoundingClientRect = () => ({ left: 0, top: 500, right: 200, bottom: 530, width: 200, height: 30 });
    const saved = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
    try {
      dom.tap(q('.sh-post__boardbtn'));
      assert.equal(col.scrollTop, 652, '700 up to the 48 gutter under a 400 px window');
      leave.focus();
      assert.equal(col.scrollTop, 830, '530 down to the 48 gutter above its foot');
      globalThis.getComputedStyle = () => ({ overflowY: 'visible' });
      q('.sh-post__boardbtn').focus();
      assert.equal(col.scrollTop, 830, 'a screen that does not scroll on its own: nothing moves');
      col.scrollHeight = 400;
      globalThis.getComputedStyle = () => ({ overflowY: 'auto' });
      q('.sh-post__again').focus();
      assert.equal(col.scrollTop, 830, 'nor one whose content fits');
    } finally {
      if (saved === undefined) delete globalThis.getComputedStyle;
      else globalThis.getComputedStyle = saved;
    }
  });
});
