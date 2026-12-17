// Post-match: the Clean Debrief (CONTRACT 9.12, v4 2026-11-21). Over the outcome's plate, one column:
//   - the outcome (VICTORY, DEFEAT, DRAW), the score in one line ("ALPHA 50 — 43 BRAVO"; "1st of 8"
//     in a free-for-all);
//   - your match: three big numbers, KILLS · DEATHS · SCORE, and MVP when you are;
//   - one XP bar: "+5,740 XP", the level emblem, "Details ›" (a press opens the breakdown); LEVEL UP
//     once when the bar crosses a level;
//   - the next unlock pull under it, "1,240 XP to Crimson camo" on a small bar (progression);
//   - the unlock reveal (unlockReveal.js, its own chunk) when the match unlocked something: the thing
//     itself (a camo on the gun in use), its name and EQUIP; the one "Unlocked: …" line stands in its
//     place until the chunk is in (and should it not come); for a guest where sign-in is set up, one line to sign in;
//   - after a new player's guided first match (once it counted), one line by its result (ui/onboarding.js
//     readyLine): "You're ready. Matches now include other players." after a kill, "Next match has other
//     players. Warm up in Training." after none, "Next match has other players." after a rough one
//     (Home then suggests Training: onboarding.roughMatch decides both);
//   - "Update available · Refresh" when the server serves a newer client than this tab runs
//     (updateLine.js; a press reloads);
//   - the buttons: PLAY AGAIN (the one filled button), SCOREBOARD, MAIN MENU; in a private room
//     BACK TO ROOM, SCOREBOARD, LEAVE ROOM.
// The column's sequence lasts at most 3 s (the entrance, then the XP filling) and any input skips it;
// the buttons work from the first frame, a key only after a 300 ms guard (a held fire or jump key never
// presses one). Nothing counts down and nothing moves the player off the screen.
// The right side is the Match report (2026-11-23; matchReport.js, its own chunk: the shell warms it
// while a match loads, this screen import()s it on show and retries a failed import every few seconds): SUMMARY · WEAPONS · SCOREBOARD, SUMMARY first. It never goes: SUMMARY comes in
// once when motion is allowed and simply stands under reduced motion; on a narrow window it is the
// section under the buttons, with the same tabs. Left / Right (a pad's d-pad), PageUp / PageDown (a
// pad's bumpers) or a click switch the tabs; SCOREBOARD shows that tab; the XP bar opens the breakdown
// over it (on a narrow window under it) and Esc closes that, back to the report.

import './postmatch.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, ERR, isRoundMode, isTeamMode } from '../../../../shared/constants.js';
import { levelInfo, UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { uiIcon } from './phosphor.js';
import { outcomeOf, formatXp, nextUnlock, unlockLine, unlockPull, debriefScore, OUTCOME_PLATES } from './model.js';
import { DEBRIEF, debriefSample, rewardsState, createAgainButton, createPlayAgainSender, againWords, factorNote, createSkipGate } from './rewardTimeline.js';
import { mountGoogleButton } from './googleButton.js';
import { firstDebrief, readyLine, landedHits, READY_LINE } from '../onboarding.js';
import { createUpdateLine, pollClientUpdate } from './updateLine.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** The refusals of the main button (M1): it comes back with "Couldn't join" / "Couldn't go back". */
const AGAIN_REFUSED = new Set([ERR.RATE_LIMIT, ERR.MAP_UNAVAILABLE, ERR.NOT_ALLOWED, ERR.NOT_HOST, ERR.NOT_IN_ROOM, ERR.SERVER_FULL]);
/** A refusal comes within a round trip; later errors are about something else. */
const REFUSAL_WINDOW_MS = 5000;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** A fresh input this soon after the report starts does not skip its entrance: a trigger finger from the match. */
const REPORT_GUARD_MS = 600;
/** A report chunk that failed to load (offline, a hitch) is asked for again this often while the screen shows. */
const REPORT_RETRY_MS = 3000;
/** The keys that switch the report's tabs: Left / Right (a pad's d-pad), PageUp / PageDown (a pad's bumpers, core/input). */
const TAB_KEYS = { ArrowLeft: -1, ArrowRight: 1, PageUp: -1, PageDown: 1 };
// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** Writes `hidden` only when it changes (the screen lays itself out every frame). */
function show(el, on) {
  if (el.hidden !== !on) el.hidden = !on;
}

/** Does this element scroll on its own now (the one scrolling column below 1000 px wide)? */
function scrolls(scroller) {
  if (!(scroller.scrollHeight > scroller.clientHeight + 2)) return false;
  const y = typeof getComputedStyle === 'function' ? getComputedStyle(scroller).overflowY : '';
  return y === 'auto' || y === 'scroll';
}

/**
 * Scrolls the screen's own column so `target` stands inside it, `pad` clear of its edges (the focus
 * moves without scrolling, and scrollIntoView could move the page layers too). Nothing happens where
 * the screen does not scroll (a laptop: everything is on the screen).
 * @param {HTMLElement} scroller @param {Element} target @param {'nearest'|'start'} [how]
 */
function reveal(scroller, target, how = 'nearest') {
  if (!target || !scrolls(scroller)) return;
  const box = scroller.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  const pad = Math.min(48, box.height / 6);
  if (how === 'start' || r.top < box.top + pad) scroller.scrollTop += r.top - (box.top + pad);
  else if (r.bottom > box.bottom - pad) scroller.scrollTop += Math.min(r.bottom - (box.bottom - pad), r.top - (box.top + pad));
}

/** Keeps the focused control in view while the screen scrolls as one column (keys and a pad walk it). */
function keepInView(scroller) {
  scroller.addEventListener('focusin', (e) => {
    if (e.target instanceof Element) reveal(scroller, e.target);
  });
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
    const text = h('span.sh-post__label', { text: label });
    return { value, label: text, el: h('span.sh-post__fig', null, [value, text]) };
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
  // The next unlock pull (progression): "1,240 XP to Crimson camo" on a small bar, moving with the fill.
  const pullText = h('span.sh-post__pulltext');
  const pullFill = h('i.sh-post__pullfill');
  const pull = h('p.sh-post__pull', null, [pullText, h('span.sh-post__pullbar', { 'aria-hidden': 'true' }, [pullFill])]);
  pull.hidden = true;
  let pullKey = '';
  const unlock = h('p.sh-post__unlock');
  unlock.hidden = true;
  // The unlock reveal (unlockReveal.js) once its chunk is in: in the unlock line's place.
  const revealSlot = h('div.sh-post__reveal');
  revealSlot.hidden = true;
  // A challenge or the daily set this match finished: one line at the rest (the reveal's chunk words it).
  const daily = h('p.sh-post__daily');
  daily.hidden = true;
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
  // SCOREBOARD shows the report's scoreboard tab (on a narrow window, brought into view).
  const boardBtn = h('button.sh-tile.sh-post__boardbtn', { type: 'button', 'aria-controls': 'sh-rp-board', data: { sound: 'toggle' } }, [h('span.sh-tile__label', { text: 'Scoreboard' })]);
  boardBtn.addEventListener('click', () => showBoard());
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

  const col = h('section.sh-post__col', null, [banner, scoreLine, figs, xp, pull, ready, unlock, revealSlot, daily, guest, quiet, updateLine.el, menu]);

  // ------------------------------------------------------ the right side ---
  // The Match report's place (the report itself comes with its chunk): never hidden by this screen.
  const reportSlot = h('section.sh-post__report', { 'aria-label': 'Match report' });
  const lineList = h('div.sh-post__lines');
  const into = h('p.sh-post__into.sh-num');
  const nextLine = h('p.sh-post__next');
  const factor = h('p.sh-post__factor');
  // Its own way back, in view (firstrun-2: it stood in the report's place with only Esc to close it).
  const xpClose = h('button.sh-post__xpclose', { type: 'button', 'aria-label': 'Close the XP breakdown', data: { sound: 'back' } }, [uiIcon('close'), h('span', { text: 'Close' })]);
  // Its click sound is its data-sound (back); the focus goes back to the XP bar, as from Esc.
  xpClose.addEventListener('click', () => {
    toggleBreakdown(false);
    focusEl(xp);
  });
  const breakdown = h('section.sh-post__breakdown', { 'aria-label': 'XP breakdown' }, [h('div.sh-post__boardhead', null, [h('span', { text: 'XP' }), xpClose]), lineList, into, nextLine, factor]);
  breakdown.hidden = true;

  // One data-nav="v" walk: the XP bar, the buttons, then a guest's sign-in line. PLAY AGAIN first.
  const el = h('div.sh-screen.sh-post', { data: { phase: 'enter', nav: 'v' } }, [plate, col, reportSlot, breakdown]);
  // In a compact window the report flows under the column, whose optional lines move it: the art's heads
  // stand in the band between the last button and the report (postmatch.css), measured again whenever the
  // column changes size, never every frame (review of polish 5).
  const band = () => {
    const top = el.getBoundingClientRect().top - el.scrollTop;
    const b = leave.getBoundingClientRect().bottom - top;
    el.style.setProperty('--sh-post-band-top', `${Math.round(b)}px`);
    el.style.setProperty('--sh-post-band', `${Math.max(0, Math.round(reportSlot.getBoundingClientRect().top - top - b))}px`);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(band).observe(col);
  // Below 1000 px wide the screen is one scrolling column: the focused line stays in view.
  keepInView(el);

  // ---------------------------------------------------------------- state ---
  let outcome = '';
  let rendered = 0;
  /** This player's hits landed and deaths in the result shown (the first Debrief's line reads them). */
  let myKills = 0;
  let myDeaths = 0;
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
  let breakdownOpen = false;
  let sentAt = -Infinity;
  let refused = false;
  let generation = 0;
  /** The Match report (matchReport.js) once its chunk is in; the import on its way. */
  /** @type {any} */
  let report = null;
  /** @type {Promise<any>|null} */
  let reportLoad = null;
  /** The match the report shows since this screen showed (a second render of it never restarts it), and its clock. */
  let reportFor = 0;
  let reportAt = 0;
  /** A tab asked for before the report was in (SCOREBOARD on the first frame). */
  let wantTab = '';
  /** The unlock reveal (unlockReveal.js) once its chunk is in; the import on its way; the progress it shows. */
  /** @type {any} */
  let rv = null;
  /** @type {Promise<any>|null} */
  let revealLoad = null;
  let revealFor = null;
  /** The chunk's module (its dailyDoneLine). */
  let rvMod = null;
  let disposed = false;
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
    if (r.mode === 'zombies' && r.zombies) {
      // Graveyard (M14): no team score, no MVP — the line itself lives in the report chunk.
      setText(scoreLine, report?.zombieLine ? report.zombieLine(r.zombies, (id) => ctx.game.getPlayerName?.(id)) : '');
      show(mvp, false);
      show(figs, false);
      renderReport();
      return;
    }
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
    } else {
      setText(scoreLine, debriefScore(r, me).text);
    }
    // The first Debrief's advice: the hits the player landed.
    myKills = landedHits(mine);
    myDeaths = mine ? mine.deaths : 0;
    if (mine) {
      setText(kills.value, String(mine.kills));
      setText(deaths.value, String(mine.deaths));
      setText(score.value, String(mine.score));
      // The modes played in rounds (6.8) score by rounds won, not by the kill points: the figure says so.
      setText(score.label, isRoundMode(r.mode) ? 'Rounds' : 'Score');
      show(mvp, r.mvpId === me);
    }
    show(figs, !!mine);
    renderReport();
  }

  // ----------------------------------------------------------- the reveal ---
  /** A progress that unlocked something or finished a challenge: the reveal's chunk, then the reveal and the daily line. */
  function loadReveal(progress) {
    if (!(progress.unlocked || []).length && !(progress.lines || []).some((l) => l.key === 'challenge' || l.key === 'dailySet')) return;
    if (rv) {
      mountReveal(progress);
      return;
    }
    revealLoad ||= import('./unlockReveal.js')
      .then((m) => {
        if (disposed) return null;
        rvMod = m;
        rv = m.createUnlockReveal({ ctx, openPanel: (p) => shell.openPanel?.(p), base: BASE });
        revealSlot.append(rv.el);
        return rv;
      })
      .catch(() => {
        // Offline, a hitch: the unlock line stays; the next progress tries again.
        revealLoad = null;
        return null;
      });
    revealLoad.then(() => mountReveal(progress));
  }
  function mountReveal(progress) {
    if (!rv || fillFor !== progress) return;
    if (rv.set(progress)) {
      revealFor = progress;
      show(revealSlot, true);
      show(unlock, false);
      // In after the rest (a late chunk): it simply stands.
      if (el.dataset.phase === 'rest') rv.reveal(false);
    }
    const line = rvMod.dailyDoneLine(progress);
    setText(daily, line);
    show(daily, !!line);
  }

  // ---------------------------------------------------------- the report ---
  /** The report's chunk (warmed by the shell while the match loaded): on show, and again every few seconds should that fail. */
  let reportTriedAt = -Infinity;
  function loadReport() {
    if (report) return Promise.resolve(report);
    if (!reportLoad) {
      reportTriedAt = performance.now();
      reportLoad = import('./matchReport.js')
        .then((m) => {
          if (disposed) return null;
          report = m.createMatchReport({
            sound: (id) => shell.sound(id), base: BASE,
            // the medal reel's sound (streaks): the audio plays the reel's own plan on the audio clock
            reel: (medals) => ctx.audio?.playMedalReel?.(medals),
            stopReel: () => ctx.audio?.stopMedalReel?.(),
          });
          reportSlot.append(report.el);
          if (el.isConnected) {
            renderReport();
            if (ctx.game?.getResult?.()?.mode === 'zombies') render();
          }
          return report;
        })
        .catch(() => {
          // Offline, or a chunk the server no longer has: the column still works; the next show tries again.
          reportLoad = null;
          return null;
        });
    }
    return reportLoad;
  }

  /** The result into the report: the first time this screen shows a match, SUMMARY opens and comes in. */
  function renderReport() {
    const r = ctx.game?.getResult?.();
    if (!report || !r) return;
    const id = r.matchId || 1;
    const fresh = reportFor !== id;
    if (fresh) {
      reportFor = id;
      reportAt = now();
    }
    report.render(r, ctx.game.getLocalId?.() || 0, { motion: !reduced && !seek, now: now(), fresh });
    if (wantTab) report.setTab(wantTab);
    wantTab = '';
  }

  /** SCOREBOARD: the report's scoreboard tab, the breakdown closed; on a narrow window brought into view. */
  function showBoard() {
    if (breakdownOpen) {
      breakdownOpen = false;
      paintDoors();
    }
    if (report && reportFor) report.setTab('board');
    else wantTab = 'board';
    reveal(el, reportSlot, 'start');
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
    // On its way, as Home's PLAY: in its colour, never the waiting grey (brand.css).
    setClass(again, 'is-busy', again.disabled);
    setText(leaveLabel, role === 'private' ? 'Leave room' : 'Main menu');
  }

  // ------------------------------------------------------- the breakdown ---
  /** The XP breakdown: over the report (on a narrow window under it); the report comes back when it closes. */
  function toggleBreakdown(open = !breakdownOpen) {
    breakdownOpen = !!open && !!fillFor;
    paintDoors();
    if (breakdownOpen) reveal(el, breakdown, 'start');
  }
  function paintDoors() {
    setClass(el, 'is-board', breakdownOpen);
    setClass(el, 'is-xp', breakdownOpen);
    show(breakdown, breakdownOpen);
    setClass(xp, 'is-open', breakdownOpen);
    xp.setAttribute('aria-expanded', String(breakdownOpen));
  }
  /** Esc (pad B): an open breakdown closes, the focus back on the XP bar. The report itself never closes. */
  function onEscape() {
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
    // The first-of-day line is the returning player's greeting, not a ledger entry.
    const shownLabel = (ln) => (ln.key === 'firstOfDay' ? 'Welcome back — first match of the day' : ln.label);
    lineList.replaceChildren(
      ...progress.lines.map((ln) =>
        h(`div.sh-post__src${ln.held ? '.is-held' : ''}`, null, [
          h('span.sh-post__srclabel', { text: ln.count > 1 ? `${shownLabel(ln)} ×${ln.count}` : shownLabel(ln) }),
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

  /**
   * The unlock line's supply sentence: what this match dropped, or the countdown to the next one.
   * A drop fires on every third counted match (server/accounts: `(row.matches + 1) % 3 === 0`), so after
   * the profile's counted total — which includes the match just played — the drop is `3 - (total % 3)` away.
   */
  function supplySentence(progress, profile) {
    const supply = progress.supplyDrop;
    if (supply) {
      // The cycle just turned: on the match a drop fires, a countdown would only repeat the reveal with "in 3 matches".
      if (supply.exhausted) return 'Supply drop: collection complete';
      const name = UNLOCK_BY_ID[supply.unlockId]?.name;
      return name ? `Supply drop: ${name}` : '';
    }
    // No counter to trust: an offline or degraded account never says when the next drop comes.
    if (!profile || profile.degraded || !profile.stats) return '';
    const n = 3 - (profile.stats.matches % 3);
    return `Supply drop in ${n} ${n === 1 ? 'match' : 'matches'}`;
  }

  /** The one unlock line: what the match unlocked, the supply sentence, the mastery. Reads the profile fresh (its push lands after progress). */
  function paintUnlock(progress) {
    const masteryText = (progress.masteryGained || []).map((m) => `${m.weapon.toUpperCase()} ${['', 'Bronze', 'Silver', 'Gold'][m.tier]}`).join(' · ');
    const supplyText = supplySentence(progress, ctx.game?.getProfile?.() || null);
    setText(unlock, [unlockLine(progress.unlocked), supplyText, masteryText ? `Mastery: ${masteryText}` : ''].filter(Boolean).join(' · '));
    // The reveal stands in this line's place once it is in.
    show(unlock, !revealFor && ((progress.unlocked || []).length > 0 || !!supplyText || !!masteryText));
  }

  function startFill(progress) {
    fillFor = progress;
    fillStart = seek ? shownAt + DEBRIEF.ENTER_MS : Math.max(now(), shownAt + DEBRIEF.ENTER_MS);
    fillMs = Math.max(DEBRIEF.MIN_FILL_MS, Math.min(DEBRIEF.XP_MS, shownAt + DEBRIEF.MAX_MS - fillStart));
    skipped = reduced;
    levelled = false;
    xpKey = '';
    buildBreakdown(progress);
    revealFor = null;
    show(revealSlot, false);
    show(daily, false);
    paintUnlock(progress);
    pullKey = '';
    loadReveal(progress);
    if (!reduced && !seek) shell.sound('xp');
  }

  function paintXp() {
    const t = skipped ? Infinity : now() - fillStart;
    const s = debriefSample(fillFor, t, fillMs);
    if (!s) return;
    // Where the sequence is, every frame (a match that paid nothing never changes its figures).
    const phase = s.finished ? 'rest' : 'xp';
    if (el.dataset.phase !== phase) {
      el.dataset.phase = phase;
      // The unlock line (or the reveal in its place) comes in as the sequence rests (postmatch.css), with
      // one "unlock": silent, as the sting, on a skip, under reduced motion and on a seek (CONTRACT 9.12, polish 4).
      if (phase === 'rest' && revealFor) rv.reveal(!skipped && !seek && !reduced);
      // The unlock line's one "unlock" at the rest (main's). The reveal and the daily line in its place play
      // nothing: only recorded sounds, and none is picked for them yet (2026-11-30).
      if (phase === 'rest' && !unlock.hidden && !revealFor && !skipped && !seek) shell.sound('unlock');
    }
    paintPull(s.xp);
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

  /** The next unlock pull at this XP (the fill's): its words and its bar, written only when they change. */
  function paintPull(xpNow) {
    const p = unlockPull(Math.floor(xpNow));
    const key = p ? `${p.text}|${p.fraction.toFixed(3)}` : '';
    if (key === pullKey) return;
    pullKey = key;
    show(pull, !!p);
    if (!p) return;
    setText(pullText, p.text);
    pullFill.style.transform = `scaleX(${p.fraction.toFixed(3)})`;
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
        const first = firstDebrief(progress, myKills, myDeaths);
        if (first) setText(ready, readyLine(myKills, myDeaths));
        show(ready, first);
      }
    }
    show(xp, !!fillFor);
    if (!fillFor) show(pull, false);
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
  /** A fresh input: the XP to its end, and the report's entrance (not in its first moments: a trigger finger). */
  function skipAll() {
    skip();
    if (report && report.playing() && now() - reportAt >= REPORT_GUARD_MS) report.skip();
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
      // A guest who signed in: the line goes, nothing is held any more. A finished match's profile push lands
      // after its progress, so the unlock line reads the fresh total too (the supply countdown counts on it).
      if (!fillFor) return;
      buildBreakdown(fillFor);
      paintUnlock(fillFor);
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
    // The report's tabs: Left / Right, PageUp / PageDown (a pad's bumpers). Never a held key, a movement
    // key, nor one inside the guard (a key still down from the match), never with a modifier, never
    // under a panel (its own keys), and never while the XP breakdown is open (the report it covers
    // keeps its tab; on a narrow window too, where it stands beside it).
    const dir = TAB_KEYS[e.key];
    if (dir && !e.altKey && !e.ctrlKey && !e.metaKey && !shell.isBlocking?.()) {
      e.preventDefault();
      if (e.repeat || moveCodes.has(e.code) || guarded() || breakdownOpen || !report || !reportFor) return;
      report.step(dir);
      return;
    }
    if (!gate.allow(e, performance.now(), moveCodes)) return;
    // Enter or Space on one of this screen's buttons is that button's press (as a pointer's is, which
    // never skips): only the XP runs to its end; the report's entrance goes on (SCOREBOARD shows its tab).
    const onButton = (e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && !!e.target.closest('button') && el.contains(e.target);
    if (onButton) skip();
    else skipAll();
  };
  window.addEventListener('keydown', onKey);
  offs.push(() => window.removeEventListener('keydown', onKey));

  return {
    el,
    /** What covers the screen it comes over, fading in (postmatch.css): that screen stays until it has (shell). */
    ground: plate,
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
      breakdownOpen = false;
      reportFor = 0;
      wantTab = '';
      paintKey = '';
      el.dataset.phase = 'enter';
      setClass(el, 'is-levelup', false);
      setClass(emblem, 'is-turning', false);
      show(unlock, false);
      show(revealSlot, false);
      revealFor = null;
      show(daily, false);
      show(pull, false);
      pullKey = '';
      show(xp, false);
      show(ready, false);
      readyAsked = false;
      updateLine.sync();
      button = createAgainButton();
      syncRole();
      loadReport();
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
      // The page asks what a refresh would load once a minute (a tab left open across a ship).
      pollClientUpdate();
      updateLine.sync();
      // A report chunk that failed to come: asked for again, every few seconds, never every frame.
      if (!report && !reportLoad && performance.now() - reportTriedAt >= REPORT_RETRY_MS) loadReport();
      rv?.update();
      const r = ctx.game?.getResult?.();
      if (!r) return;
      // A client that finished loading after the match ended gets its result a moment later.
      if (!rendered) render();
      updateRewards();
      paintAgain();
      report?.update(now(), !!seek);
    },
    /** For tests and the viewer: where the sequence is. */
    phase: () => el.dataset.phase,
    /** For tests and the viewer: the report once its chunk is in (it resolves to null if that failed), and the reveal's when one is coming. */
    ready: () => Promise.all([loadReport(), revealLoad]).then(([r]) => r),
    /** For tests and the viewer: the report's tab ('summary', 'weapons', 'board'), '' before it is in. */
    tab: () => (report ? report.tab() : ''),
    dispose() {
      disposed = true;
      generation++;
      unmountGoogle?.();
      rv?.dispose();
      for (const off of offs) off();
    },
  };
}
