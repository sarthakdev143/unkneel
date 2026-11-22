// Post-match: the Clean Debrief (CONTRACT 9.12, v4 2026-11-21). Over the outcome's plate, one column:
//   - the outcome (VICTORY, DEFEAT, DRAW), the score in one line ("ALPHA 50 — 43 BRAVO"; "1st of 8"
//     in a free-for-all);
//   - your match: three big numbers, KILLS · DEATHS · SCORE, and MVP when you are;
//   - one XP bar: "+5,740 XP", the level emblem, "Details ›" (a press opens the breakdown); LEVEL UP
//     once when the bar crosses a level;
//   - at most one "Unlocked: …" line; for a guest where sign-in is set up, one line to sign in;
//   - after a new player's guided first match (once it counted), one line by its result (ui/onboarding.js
//     readyLine): "You're ready. Matches now include other players." after a kill, "Next match has other
//     players. Warm up in Training." after none;
//   - "Update available · Refresh" when the server serves a newer client than this tab runs
//     (updateLine.js; a press reloads);
//   - the buttons: PLAY AGAIN (the one filled button), SCOREBOARD, MAIN MENU; in a private room
//     BACK TO ROOM, SCOREBOARD, LEAVE ROOM.
// The scoreboard and the XP breakdown open on the right (one at a time; Esc closes). The column's
// sequence lasts at most 3 s (the entrance, then the XP filling) and any input skips it; the buttons
// work from the first frame, a key only after a 300 ms guard (a held fire or jump key never presses
// one). Nothing counts down and nothing moves the player off the screen.
// The right side first plays the recap (recapModel.js, 2026-11-22): your kills counting up, your
// assists, headshots, longest streak and accuracy one by one, at most two honours, on a dark plate
// over the key art; at about 9 s it turns into the scoreboard in the same place. Any input skips it
// there (not in its first 0.6 s); SCOREBOARD or the XP bar end it into their door, Esc closes it.
// Reduced motion: the scoreboard at once. A phone (one scrolling column): no recap.

import './postmatch.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, ERR, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { levelInfo } from '../../../../shared/progression.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { keepInView, reveal } from './v3.js';
import { uiIcon } from './phosphor.js';
import { outcomeOf, reasonLabel, modeName, formatClock, formatXp, nextUnlock, unlockLine, debriefScore, OUTCOME_PLATES } from './model.js';
import { DEBRIEF, debriefSample, rewardsState, createAgainButton, createPlayAgainSender, againWords, factorNote, createSkipGate } from './rewardTimeline.js';
import { mountGoogleButton } from './googleButton.js';
import { firstDebrief, readyLine, READY_LINE } from '../onboarding.js';
import { RECAP, recapStats, recapMedals, recapPlan, recapSample, recapSounds } from './recapModel.js';
import { createUpdateLine } from './updateLine.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** The refusals of the main button (M1): it comes back with "Couldn't join" / "Couldn't go back". */
const AGAIN_REFUSED = new Set([ERR.RATE_LIMIT, ERR.MAP_UNAVAILABLE, ERR.NOT_ALLOWED, ERR.NOT_HOST, ERR.NOT_IN_ROOM, ERR.SERVER_FULL]);
/** A refusal comes within a round trip; later errors are about something else. */
const REFUSAL_WINDOW_MS = 5000;
/** The scoreboard's columns: one table in FFA has room for headshots; two side by side do not. */
const COLUMNS = [
  ['K', 'Kills', 'kills', true],
  ['D', 'Deaths', 'deaths', true],
  ['A', 'Assists', 'assists', true],
  ['HS', 'Headshots', 'headshots', false],
  ['Score', 'Score', 'score', true],
];
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The one scrolling column of a phone (postmatch.css): no right side to play the recap on. */
const narrowScreen = () => typeof matchMedia === 'function' && matchMedia('(max-width: 999px), (orientation: landscape) and (max-height: 500px)').matches;
// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** Writes `hidden` only when it changes (the screen lays itself out every frame). */
function show(el, on) {
  if (el.hidden !== !on) el.hidden = !on;
}

/** One team's (or everyone's) final table: a head, then a hairline row a player. */
function board(rows, opts) {
  const cols = COLUMNS.filter((c) => opts.wide || c[3]);
  const head = h('div.sh-pb__head', null, [
    h(`span.sh-pb__name${opts.tone ? `.is-${opts.tone}` : ''}`, { text: opts.title }),
    opts.total === undefined ? null : h('b.sh-pb__total.sh-num', { text: String(opts.total) }),
  ]);
  const colRow = h('div.sh-pb__cols', null, [h('span', { text: 'Player' }), ...cols.map(([short, long]) => h('span', { text: short, title: long }))]);
  const body = rows.map((row) =>
    h(`div.sh-pb__row${row.id === opts.you ? '.is-you' : ''}${row.isBot ? '.is-bot' : ''}`, null, [
      h('span.sh-pb__who', null, [
        h('span.sh-pb__player', { text: row.name }),
        row.id === opts.you ? h('small.sh-pb__mark', { text: 'You' }) : null,
        row.id === opts.mvp ? h('small.sh-pb__mark', { text: 'MVP' }) : null,
      ]),
      ...cols.map(([, , key]) => h('span.sh-num', { text: String(row[key]) })),
    ]),
  );
  if (rows.length === 0) body.push(h('p.sh-pb__empty', { text: 'Nobody finished on this side.' }));
  return h(`section.sh-pb${opts.wide ? '.sh-pb--wide' : ''}`, { 'aria-label': opts.title }, [head, colRow, ...body]);
}

/** `uiSeek` (viewer fixtures only): ms into the XP fill, `end`, or `end+<ms>`. */
function parseSeek(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const m = /^end(?:\+(\d+))?$/.exec(String(raw));
  if (m) return { end: true, extra: Number(m[1] || 0) };
  const n = Number(raw);
  return Number.isFinite(n) ? { end: false, extra: n } : null;
}

export function createPostmatchScreen(ctx, shell) {
  // ---------------------------------------------------------------- plate ---
  const plateImg = h('div.sh-post__plateimg');
  const plate = h('div.sh-post__plate', { 'aria-hidden': 'true' }, [plateImg, h('div.sh-post__veil')]);
  let plateFor = '';
  function setPlate(result) {
    const src = OUTCOME_PLATES[result] || OUTCOME_PLATES.draw;
    if (src === plateFor) return;
    plateFor = src;
    plateImg.classList.remove('is-ready');
    if (typeof Image !== 'function') return;
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      if (plateFor !== src) return;
      plateImg.style.backgroundImage = `url("${still.src}")`;
      plateImg.classList.add('is-ready');
    };
    still.src = BASE + src;
  }

  // ------------------------------------------------------------- outcome ---
  const banner = h('h1.sh-post__banner');
  const scoreLine = h('div.sh-post__line');

  // ----------------------------------------------------------- your match ---
  const fig = (label) => {
    const value = h('b.sh-post__n.sh-num');
    return { value, el: h('span.sh-post__fig', null, [value, h('span.sh-post__label', { text: label })]) };
  };
  const kills = fig('Kills');
  const deaths = fig('Deaths');
  const score = fig('Score');
  const mvp = h('span.sh-post__mvp', { text: 'MVP' });
  mvp.hidden = true;
  const figs = h('div.sh-post__figs', { 'aria-label': 'Your match' }, [kills.el, deaths.el, score.el, mvp]);

  // ------------------------------------------------------------------ XP ---
  const total = h('b.sh-post__total.sh-num');
  const levelUp = h('span.sh-post__up', { text: 'Level up' });
  const emblemN = h('b.sh-emblem__n');
  const emblem = h('span.sh-emblem.sh-post__emblem', { 'aria-hidden': 'true' }, [emblemN]);
  const fill = h('i.sh-post__fill');
  const xpBar = h('span.sh-post__bar', { 'aria-hidden': 'true' }, [fill]);
  const details = h('span.sh-post__details', null, [h('span', { text: 'Details' }), uiIcon('chevron')]);
  const xp = h('button.sh-post__xp', { type: 'button', 'aria-expanded': 'false', title: 'XP breakdown', data: { id: 'xp', sound: 'toggle' } }, [
    h('span.sh-post__xptop', null, [total, levelUp, emblem]),
    h('span.sh-post__xprow', null, [xpBar, details]),
  ]);
  xp.addEventListener('click', () => toggleBreakdown());
  const unlock = h('p.sh-post__unlock');
  unlock.hidden = true;
  /** The first Debrief of a counted guided match: one line by its result, once ever. */
  const ready = h('p.sh-post__ready', { text: READY_LINE });
  ready.hidden = true;
  // A guest where sign-in is set up: one line (a button the keys and a pad reach) and Google's own.
  const googleSlot = h('div.sh-post__google');
  const signin = h('button.sh-post__signin', { type: 'button', text: 'Sign in to keep your progress', onclick: () => shell.openPanel?.('signin') });
  const guest = h('div.sh-post__guest', null, [signin, googleSlot]);
  guest.hidden = true;
  /** Progress is not being saved (a degraded store): said quietly, never a spinner. */
  const quiet = h('p.sh-post__quiet', { text: 'Progress is not being saved right now.' });
  quiet.hidden = true;
  /** A newer client on the server than this tab runs: one line, a press reloads. */
  const updateLine = createUpdateLine(ctx, 'sh-post__update');
  let unmountGoogle = null;
  let googleFor = null;

  // -------------------------------------------------------------- buttons ---
  const againLabel = h('span.sh-fill__label', { text: 'Play again' });
  const againSub = h('span.sh-fill__sub');
  const again = h('button.sh-fill.sh-post__again', { type: 'button', data: { sound: 'confirm', navFirst: '' } }, [againLabel, againSub]);
  again.addEventListener('click', (e) => onAgainClick(e));
  const boardBtn = h('button.sh-tile.sh-post__boardbtn', { type: 'button', 'aria-expanded': 'false', data: { sound: 'toggle' } }, [h('span.sh-tile__label', { text: 'Scoreboard' })]);
  boardBtn.addEventListener('click', () => toggleBoard());
  const leaveLabel = h('span.sh-tile__label', { text: 'Main menu' });
  const leave = h('button.sh-tile.sh-post__leave', { type: 'button', data: { sound: 'back' } }, [leaveLabel]);
  leave.addEventListener('click', () => ctx.events.emit(EV.UI_LEAVE_ROOM, {}));
  const menu = h('nav.sh-post__menu', { 'aria-label': 'After the match' }, [again, boardBtn, leave]);
  for (const b of [xp, again, boardBtn, leave, signin]) {
    // The pointer moves the focus with it: one selection for the mouse, the keys and a pad.
    b.addEventListener('pointermove', () => {
      if (!b.disabled && document.activeElement !== b) focusEl(b);
    });
  }

  const col = h('section.sh-post__col', null, [banner, scoreLine, figs, xp, ready, unlock, guest, quiet, updateLine.el, menu]);

  // ------------------------------------------------- the doors on the right ---
  const boardHead = h('div.sh-post__boardhead');
  const boards = h('div.sh-post__boards');
  const boardBox = h('section.sh-post__board', { 'aria-label': 'Final scoreboard' }, [boardHead, boards]);
  boardBox.hidden = true;
  const lineList = h('div.sh-post__lines');
  const into = h('p.sh-post__into.sh-num');
  const nextLine = h('p.sh-post__next');
  const factor = h('p.sh-post__factor');
  const breakdown = h('section.sh-post__breakdown', { 'aria-label': 'XP breakdown' }, [h('div.sh-post__boardhead', { text: 'XP' }), lineList, into, nextLine, factor]);
  breakdown.hidden = true;
  // The recap: where the scoreboard opens, before it (recapModel.js). Its rows and honours are in the
  // tree from its first frame, unseen, and come in by opacity and transform only.
  const recapRows = h('div.sh-post__rstats');
  const recapHonours = h('div.sh-post__medals');
  const recapBox = h('section.sh-post__recap', { 'aria-label': 'Your match' }, [h('div.sh-post__boardhead', { text: 'Your match' }), recapRows, recapHonours]);
  recapBox.hidden = true;

  // One data-nav="v" walk: the XP bar, the buttons, then a guest's sign-in line. PLAY AGAIN first.
  const el = h('div.sh-screen.sh-post', { data: { phase: 'enter', nav: 'v' } }, [plate, col, recapBox, boardBox, breakdown]);
  // Below 1000 px wide the screen is one scrolling column: the focused line stays in view.
  keepInView(el);

  // ---------------------------------------------------------------- state ---
  let outcome = '';
  let rendered = 0;
  /** This player's kills in the result shown (the first Debrief's Training suggestion reads it). */
  let myKills = 0;
  /** Whether this Debrief asked onboarding about the ready line yet (once its progress is in). */
  let readyAsked = false;
  let shownAt = 0;
  let seek = null;
  let reduced = false;
  /** Any input skips the sequence (never a held key, a modifier, a movement key, nor inside the grace). */
  const gate = createSkipGate();
  let moveCodes = new Set();
  let button = createAgainButton();
  /** 'public': PLAY AGAIN and MAIN MENU; 'private': BACK TO ROOM and LEAVE ROOM, host and members alike. */
  let role = 'public';
  const roomView = { playing: false, back: 0 };
  const words = { label: '', sub: '' };
  let paintKey = '';
  /** The XP fill: the progress it shows, when it started on the screen clock, whether it was skipped. */
  let fillFor = null;
  let fillStart = 0;
  /** How long this fill takes: XP_MS, shorter for a progress that came late, so the whole sequence still ends by MAX_MS. */
  let fillMs = DEBRIEF.XP_MS;
  let skipped = false;
  let levelled = false;
  let xpKey = '';
  let rewardsMode = 'pending';
  let boardOpen = false;
  let breakdownOpen = false;
  let sentAt = -Infinity;
  let refused = false;
  let generation = 0;
  /** The recap: 'off' (none yet, or a phone), 'play', 'done' (it stepped aside: the scoreboard, a door or nothing). */
  let recap = 'off';
  /** The match it is for (a second render of the same result never restarts it), and its clock. */
  let recapFor = 0;
  let recapAt = 0;
  /** @type {ReturnType<typeof recapPlan>|null} */
  let plan = null;
  /** The recap clock at the last frame: each sound plays once, as the clock passes it. */
  let recapLast = -1;
  /** @type {HTMLElement[]} the stats, then the honours, in the order they come */
  let beats = [];
  /** @type {HTMLElement|null} */
  let killsEl = null;
  let killsTo = 0;
  let killsText = '';
  const submitAgain = createPlayAgainSender({
    commercialBreak: () => (ctx.portal?.name ? ctx.portal.commercialBreak() : null),
    onSent: () => {
      sentAt = performance.now();
      refused = false;
    },
    submit: (name) => ctx.events.emit(EV.UI_PLAY_AGAIN, { name }),
  });

  /** The screen clock (a viewer seek freezes it). */
  const now = () => (seek ? shownAt + DEBRIEF.ENTER_MS + (seek.end ? DEBRIEF.XP_MS : 0) + seek.extra : performance.now());

  function render() {
    const r = ctx.game?.getResult?.();
    if (!r) return;
    rendered = r.matchId || 1;
    const me = ctx.game.getLocalId?.() || 0;
    const mine = r.rows.find((row) => row.id === me);
    const result = outcome || outcomeOf(r, me, mine ? mine.team : TEAM.NONE);
    el.dataset.outcome = result;
    setPlate(result);
    setText(banner, BANNER[result] || BANNER.draw);
    const teams = isTeamMode(r.mode);
    const ownTeam = mine ? mine.team : TEAM.NONE;
    const tone = (team) => (ownTeam === TEAM.NONE ? (team === TEAM.ALPHA ? 'friend' : 'foe') : team === ownTeam ? 'friend' : 'foe');
    if (teams) {
      // (setText's cache is cleared: the next FFA result writes its line even if it reads the same.)
      scoreLine.__text = undefined;
      scoreLine.replaceChildren(
        h(`span.sh-post__team.is-${tone(TEAM.ALPHA)}`, { text: TEAM_NAMES[TEAM.ALPHA] }),
        h('b.sh-post__points.sh-num', { text: String(r.teamScores[0]) }),
        h('i.sh-post__dash', { 'aria-hidden': 'true' }),
        h('b.sh-post__points.sh-num', { text: String(r.teamScores[1]) }),
        h(`span.sh-post__team.is-${tone(TEAM.BRAVO)}`, { text: TEAM_NAMES[TEAM.BRAVO] }),
      );
      scoreLine.setAttribute('aria-label', debriefScore(r, me).text);
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], tone: tone(TEAM.ALPHA), total: r.teamScores[0], you: me, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], tone: tone(TEAM.BRAVO), total: r.teamScores[1], you: me, mvp: r.mvpId }),
      );
    } else {
      setText(scoreLine, debriefScore(r, me).text);
      boards.replaceChildren(board(r.rows, { title: 'Players', tone: '', you: me, mvp: r.mvpId, wide: true }));
    }
    // The kicker of old moved here: why it ended, where, what, how long.
    setText(boardHead, `${reasonLabel(r.reason)} · ${getMapMeta(r.mapId)?.name || r.mapId} · ${modeName(r.mode)} · ${formatClock(r.durationMs)}`);
    setClass(boards, 'is-teams', teams);
    setClass(boards, 'is-dense', r.rows.length > (teams ? 10 : 8));
    myKills = mine ? mine.kills : 0;
    if (mine) {
      setText(kills.value, String(mine.kills));
      setText(deaths.value, String(mine.deaths));
      setText(score.value, String(mine.score));
      show(mvp, r.mvpId === me);
    }
    show(figs, !!mine);
    startRecap(r, me);
  }

  // ---------------------------------------------------------- the recap ---
  /** Once a match, when its result is first on the screen (a late result starts it then). */
  function startRecap(r, me) {
    const id = r.matchId || 1;
    if (recapFor === id) return;
    recapFor = id;
    // A phone: one scrolling column, the doors under the buttons, as before.
    if (narrowScreen()) {
      recap = 'off';
      return;
    }
    const stats = recapStats(r, me);
    // Reduced motion (or nothing of yours to play): where it ends, at once: the scoreboard.
    if (!stats || reduced) {
      recap = 'done';
      boardOpen = true;
      breakdownOpen = false;
      paintDoors();
      return;
    }
    const honours = recapMedals(r, me);
    buildRecap(stats, honours);
    plan = recapPlan(stats.length, honours.length);
    // A viewer seek reads the screen's own frozen clock.
    recapAt = seek ? shownAt : now();
    recapLast = -1;
    recap = 'play';
    paintDoors();
    paintRecap();
  }

  function buildRecap(stats, honours) {
    beats = [];
    killsEl = null;
    killsTo = 0;
    killsText = '';
    const rows = stats.map((s) => {
      const lead = s.key === 'kills';
      const n = h('b.sh-post__rn.sh-num', { text: lead ? '0' : s.text });
      if (lead) {
        killsEl = n;
        killsTo = s.value;
        killsText = '0';
      }
      const row = h(`div.sh-post__rstat${lead ? '.is-lead' : ''}`, { data: { key: s.key } }, [h('span.sh-post__rlabel', { text: s.label }), n]);
      beats.push(row);
      return row;
    });
    const chips = honours.map((m) => {
      const chip = h('span.sh-post__medal', { data: { key: m.key } }, [h('i.sh-post__mtick', { 'aria-hidden': 'true' }), h('span.sh-post__mlabel', { text: m.label })]);
      beats.push(chip);
      return chip;
    });
    recapRows.replaceChildren(...rows);
    recapHonours.replaceChildren(...chips);
    show(recapHonours, chips.length > 0);
    setClass(recapBox, 'is-out', false);
  }

  /** Every frame while it plays: the beats that are up, the kills counting, the sounds the clock passed. */
  function paintRecap() {
    if (recap !== 'play' || !plan) return;
    const t = now() - recapAt;
    const s = recapSample(plan, t);
    for (let i = 0; i < beats.length; i++) {
      const on = i < s.shown;
      if (beats[i].classList.contains('is-in') !== on) setClass(beats[i], 'is-in', on);
    }
    if (killsEl) {
      const k = String(Math.round(killsTo * s.count));
      if (k !== killsText) {
        killsText = k;
        setText(killsEl, k);
      }
    }
    if (!seek && t > recapLast) {
      // One beat a frame is heard; a frame that jumped several (a hidden tab, a long hitch) or landed on
      // the end plays nothing, never a burst.
      const ids = recapSounds(plan, recapLast, t);
      if (ids.length === 1 && s.phase !== 'done') shell.sound(ids[0]);
      recapLast = t;
    }
    const out = s.phase !== 'play';
    if (recapBox.classList.contains('is-out') !== out) setClass(recapBox, 'is-out', out);
    if (s.phase === 'done') endRecap(true);
  }

  /** It steps aside: onto the scoreboard (its end, a skip), or for a door or Esc (`toBoard` false). */
  function endRecap(toBoard) {
    if (recap !== 'play') return;
    recap = 'done';
    if (toBoard) {
      boardOpen = true;
      breakdownOpen = false;
    }
    // Never the focus, never a scroll: the buttons stay as they are.
    paintDoors();
  }

  function syncRole() {
    const room = ctx.game?.getRoom?.();
    role = room?.settings?.isPublic ? 'public' : 'private';
    const me = ctx.game?.getLocalId?.();
    roomView.playing = room?.phase === 'match';
    roomView.back = (room?.players || []).filter((p) => !p.isBot && !p.onSummary && p.id !== me).length;
  }

  // ----------------------------------------------------------- the press ---
  let keyArmed = false;
  /** Inside the guard after the screen shows: a key or a pad's A is a held one from the match. */
  const guarded = () => performance.now() - shownAt < DEBRIEF.GUARD_MS;
  function onAgainClick(e) {
    // A pad's A clicks the focused button (core/input: an untrusted click, detail 0, no keydown); a
    // key's click (detail 0) counts only after a fresh keydown on the button; a pointer's counts.
    const pad = e.detail === 0 && e.isTrusted === false;
    if (e.detail === 0 && !pad && !keyArmed) return;
    keyArmed = false;
    if (pad && guarded()) return;
    if (button.press()) send();
    paintAgain();
  }
  again.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    // Never by accident: not a repeat, not a movement key (Space is jump), not inside the guard.
    if (e.repeat || moveCodes.has(e.code) || guarded()) {
      e.preventDefault();
      return;
    }
    keyArmed = true;
  });
  again.addEventListener('blur', () => {
    keyArmed = false;
  });

  /** PLAY AGAIN (public): after the portal's break, if any. BACK TO ROOM (private): at once. */
  function send() {
    if (role === 'private') {
      sentAt = performance.now();
      refused = false;
      ctx.events.emit(EV.UI_BACK_TO_ROOM, {});
      return;
    }
    const pressGeneration = generation;
    const name = ctx.settings.get('callsign') || ctx.game?.getPlayerName?.(ctx.game?.getLocalId?.()) || '';
    submitAgain(name, () => generation === pressGeneration);
  }

  function paintAgain() {
    const { label, sub } = againWords(words, role, button.state, refused, roomView);
    // Inside the button, one line under the label only when it says something the label does not:
    // the room as it is, a refusal, the request on its way.
    const line = role === 'private' || refused || button.state === 'sent' ? sub : '';
    const key = `${role}|${label}|${line}|${button.state}`;
    if (key === paintKey) return;
    paintKey = key;
    setText(againLabel, label);
    setText(againSub, line);
    show(againSub, !!line);
    again.disabled = button.state === 'sent';
    setText(leaveLabel, role === 'private' ? 'Leave room' : 'Main menu');
  }

  // ----------------------------------------------------------- the doors ---
  function toggleBoard(open = !boardOpen) {
    endRecap(false);
    boardOpen = !!open;
    if (boardOpen) breakdownOpen = false;
    paintDoors();
    if (boardOpen) reveal(el, boardBox, 'start');
  }
  function toggleBreakdown(open = !breakdownOpen) {
    endRecap(false);
    breakdownOpen = !!open && !!fillFor;
    if (breakdownOpen) boardOpen = false;
    paintDoors();
    if (breakdownOpen) reveal(el, breakdown, 'start');
  }
  function paintDoors() {
    show(recapBox, recap === 'play');
    setClass(el, 'is-board', boardOpen || breakdownOpen);
    show(boardBox, boardOpen);
    show(breakdown, breakdownOpen);
    setClass(boardBtn, 'is-open', boardOpen);
    boardBtn.setAttribute('aria-expanded', String(boardOpen));
    setClass(xp, 'is-open', breakdownOpen);
    xp.setAttribute('aria-expanded', String(breakdownOpen));
  }
  /** Esc (pad B): the recap closes, or an open door, the focus back on its control; nothing else (the Debrief stays). */
  function onEscape() {
    if (recap === 'play') {
      endRecap(false);
      shell.sound('back');
      return true;
    }
    if (boardOpen) {
      toggleBoard(false);
      focusEl(boardBtn);
      shell.sound('back');
      return true;
    }
    if (breakdownOpen) {
      toggleBreakdown(false);
      focusEl(xp);
      shell.sound('back');
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ XP ---
  /** The breakdown: the lines, where the bar stands, the next unlock, the bots-only factor. */
  function buildBreakdown(progress) {
    lineList.replaceChildren(
      ...progress.lines.map((ln) =>
        h(`div.sh-post__src${ln.held ? '.is-held' : ''}`, null, [
          h('span.sh-post__srclabel', { text: ln.count > 1 ? `${ln.label} ×${ln.count}` : ln.label }),
          h('span.sh-post__srcxp.sh-num', { text: ln.held ? 'Sign in to keep' : `+${formatXp(ln.xp)}` }),
        ]),
      ),
    );
    const after = Math.max(progress.xpBefore, progress.xpAfter);
    const info = levelInfo(after);
    setText(into, info.need > 0 ? `Level ${info.level} · ${formatXp(info.into)} / ${formatXp(info.need)} XP` : `Level ${info.level} · Max level`);
    const next = nextUnlock(after);
    setText(nextLine, next ? `Next: ${next.label} in ${formatXp(next.xp)} XP` : 'Every unlock is yours');
    const note = factorNote(progress);
    setText(factor, note);
    show(factor, !!note);
  }

  function startFill(progress) {
    fillFor = progress;
    fillStart = seek ? shownAt + DEBRIEF.ENTER_MS : Math.max(now(), shownAt + DEBRIEF.ENTER_MS);
    fillMs = Math.max(DEBRIEF.MIN_FILL_MS, Math.min(DEBRIEF.XP_MS, shownAt + DEBRIEF.MAX_MS - fillStart));
    skipped = reduced;
    levelled = false;
    xpKey = '';
    buildBreakdown(progress);
    setText(unlock, unlockLine(progress.unlocked));
    show(unlock, (progress.unlocked || []).length > 0);
    if (!reduced && !seek) shell.sound('xp');
  }

  function paintXp() {
    const t = skipped ? Infinity : now() - fillStart;
    const s = debriefSample(fillFor, t, fillMs);
    if (!s) return;
    // Where the sequence is, every frame (a match that paid nothing never changes its figures).
    const phase = s.finished ? 'rest' : 'xp';
    if (el.dataset.phase !== phase) el.dataset.phase = phase;
    const key = `${s.total}|${s.level}|${s.fraction.toFixed(4)}|${s.levelUp}`;
    if (key === xpKey) return;
    xpKey = key;
    setText(total, `+${formatXp(s.total)} XP`);
    setText(emblemN, String(s.level));
    fill.style.transform = `scaleX(${s.fraction.toFixed(4)})`;
    if (s.levelUp && !levelled) {
      // Once, however many levels: the word, the emblem turning over, one sting.
      levelled = true;
      setClass(el, 'is-levelup', true);
      setClass(emblem, 'is-turning', !reduced && !seek && !skipped);
      if (!reduced && !seek && !skipped) shell.sound('levelup');
    }
  }

  function updateRewards() {
    const progress = ctx.game?.getProgress?.() || null;
    const profile = ctx.game?.getProfile?.() || null;
    const since = seek ? Infinity : now() - shownAt;
    const st = rewardsState(progress, profile, since);
    rewardsMode = st;
    show(quiet, st === 'degraded');
    if (st === 'play') {
      // A late progress plays from the start, as long as nothing was sent yet.
      if (progress !== fillFor && button.state !== 'sent') startFill(progress);
      if (!readyAsked) {
        readyAsked = true;
        const first = firstDebrief(progress, myKills);
        if (first) setText(ready, readyLine(myKills));
        show(ready, first);
      }
    }
    show(xp, !!fillFor);
    if (fillFor) paintXp();
    else if (st !== 'pending') el.dataset.phase = 'rest';
    // A guest where sign-in is set up: one line to keep the progress.
    const config = ctx.game?.getAccountConfig?.() || null;
    const want = profile && profile.kind !== 'account' && config && config.google ? config.google : null;
    show(guest, !!want);
    if (want !== googleFor) {
      googleFor = want;
      unmountGoogle?.();
      unmountGoogle = want === null ? null : mountGoogleButton(googleSlot, { clientId: want, width: 220, onCredential: (credential) => ctx.events.emit(EV.UI_SIGN_IN, { credential }) });
    }
  }

  function skip() {
    if (!fillFor || skipped) return;
    skipped = true;
    xpKey = '';
  }
  /** A fresh input: the XP to its end, and the recap onto the scoreboard (not in its first moments: a trigger finger). */
  function skipAll() {
    skip();
    if (recap === 'play' && now() - recapAt >= RECAP.GUARD_MS) endRecap(true);
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('button, a')) return;
    if (gate.allow({}, performance.now())) skipAll();
  });

  const offs = [
    ctx.events.on(EV.MATCH_END, (p) => {
      outcome = p.outcome || '';
      if (el.isConnected) render();
    }),
    ctx.events.on(EV.HOST_CHANGED, () => {
      syncRole();
      paintAgain();
    }),
    ctx.events.on(EV.ROOM_STATE, () => {
      syncRole();
      paintAgain();
    }),
    ctx.events.on(EV.PROFILE, () => {
      // A guest who signed in: the line goes, nothing is held any more.
      if (fillFor) buildBreakdown(fillFor);
    }),
    ctx.events.on(EV.NET_ERROR, (p) => {
      // M1: a refused press (the join budget, a full server, the map) comes back, saying so.
      if (!el.isConnected || button.state !== 'sent' || !AGAIN_REFUSED.has(p.code) || performance.now() - sentAt > REFUSAL_WINDOW_MS) return;
      button.refuse();
      refused = true;
      paintAgain();
    }),
  ];
  const onKey = (e) => {
    // Keys typed into a field (the chat, a panel) are not skips.
    if (!el.isConnected || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (!gate.allow(e, performance.now(), moveCodes)) return;
    // Enter or Space on one of this screen's buttons is that button's press (as a pointer's is, which
    // never skips): it ends the recap its own way (SCOREBOARD opens the board, never a skip that opens
    // it and then a press that shuts it). The XP still runs to its end.
    const onButton = (e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && !!e.target.closest('button') && el.contains(e.target);
    if (onButton) skip();
    else skipAll();
  };
  window.addEventListener('keydown', onKey);
  offs.push(() => window.removeEventListener('keydown', onKey));

  return {
    el,
    show() {
      generation++;
      rendered = 0;
      seek = parseSeek(ctx.params?.uiSeek);
      reduced = reducedMotion();
      shownAt = performance.now();
      gate.reset();
      gate.arm(shownAt - 1e6);
      moveCodes = new Set((ctx.input?.getBindings?.() || []).filter((b) => b.group === 'move').flatMap((b) => b.codes));
      sentAt = -Infinity;
      refused = false;
      keyArmed = false;
      fillFor = null;
      skipped = false;
      levelled = false;
      rewardsMode = 'pending';
      boardOpen = false;
      breakdownOpen = false;
      recap = 'off';
      recapFor = 0;
      plan = null;
      paintKey = '';
      el.dataset.phase = 'enter';
      setClass(el, 'is-levelup', false);
      setClass(emblem, 'is-turning', false);
      show(unlock, false);
      show(xp, false);
      show(ready, false);
      readyAsked = false;
      updateLine.sync();
      button = createAgainButton();
      syncRole();
      render();
      paintDoors();
      paintAgain();
      updateRewards();
      // The buttons work from the first frame: PLAY AGAIN (BACK TO ROOM) has the focus at once.
      if (el.isConnected) focusEl(again);
    },
    hide() {
      generation++;
      outcome = '';
    },
    onEscape,
    update() {
      updateLine.sync();
      const r = ctx.game?.getResult?.();
      if (!r) return;
      // A client that finished loading after the match ended gets its result a moment later.
      if (!rendered) render();
      updateRewards();
      paintAgain();
      paintRecap();
    },
    /** For tests and the viewer: where the sequence is. */
    phase: () => el.dataset.phase,
    /** For tests and the viewer: the recap's state ('off', 'play', 'done'). */
    recap: () => recap,
    dispose() {
      generation++;
      unmountGoogle?.();
      for (const off of offs) off();
    },
  };
}
