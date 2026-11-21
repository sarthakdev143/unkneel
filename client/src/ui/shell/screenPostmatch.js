// Post-match, v3 "gentle" (CONTRACT 9.12, owner-approved 2026-11-20): the outcome's plate under the
// Pause's veil, and one sequence in one fixed place. The result lands in the column where it stays
// (the slam: only the word and the score), then one block under it changes as the sequence plays
// (your match: kills, deaths, assists, score, MVP; then the XP counting up, its lines in the quiet
// corner on the right; then settled: the XP total, the level and the next unlock, with the unlocks
// and the challenges in the corner). The menu never moves: PLAY AGAIN (with what a press does on its
// right), SCOREBOARD and LEAVE ROOM. The final scoreboard and the XP breakdown sit behind doors
// (SCOREBOARD; the XP block itself). Every motion of the rewards is sampled from rewardTimeline.js.

import './postmatch.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, POSTMATCH_MS, ERR, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { UNLOCK_BY_ID, levelInfo } from '../../../../shared/progression.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { line, keys, keepInView, reveal } from './v3.js';
import { outcomeOf, reasonLabel, winnerLine, modeName, formatClock, formatXp, unlockState, nextUnlock, OUTCOME_PLATES } from './model.js';
import { TIMING, buildTimeline, sampleTimeline, soundsBetween, rewardsState, createRequeue, createPlayAgainSender, againWords, factorNote, createSkipGate, sequenceFrame } from './rewardTimeline.js';
import { xpBar, unlockTile, nextChip } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** How long the result holds alone (the slam) before the rest of the screen comes in. */
export const SLAM_MS = 1900;
/** How long "your match" holds after the slam before the XP counts (none with reduced motion). */
export const YOU_MS = 1500;
/** A countdown that cannot finish before the room returns to its lobby fires this long before. */
const RETURN_MARGIN_MS = 1500;
/** The refusals of a PLAY AGAIN (M1): the button comes back with "Couldn't start". */
const AGAIN_REFUSED = new Set([ERR.RATE_LIMIT, ERR.MAP_UNAVAILABLE, ERR.NOT_ALLOWED, ERR.NOT_HOST, ERR.NOT_IN_ROOM]);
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
  const colRow = h('div.sh-pb__cols', null, [h('span', { text: 'Operator' }), ...cols.map(([short, long]) => h('span', { text: short, title: long }))]);
  const body = rows.map((row) =>
    h(`div.sh-pb__row${row.id === opts.you ? '.is-you' : ''}${row.isBot ? '.is-bot' : ''}`, null, [
      // The name gives way (an ellipsis) before the marks do: MVP is the only mark of the MVP.
      h('span.sh-pb__who', null, [
        h('span.sh-pb__player', { text: row.name }),
        row.id === opts.you ? h('small.sh-pb__mark', { text: 'You' }) : null,
        row.id === opts.mvp ? h('small.sh-pb__mark', { text: 'MVP' }) : null,
      ]),
      ...cols.map(([, , key]) => h('span.sh-num', { text: String(row[key]) })),
    ]),
  );
  if (rows.length === 0) body.push(h('p.sh-pb__empty', { text: 'No operators finished on this side.' }));
  return h(`section.sh-pb${opts.wide ? '.sh-pb--wide' : ''}`, { 'aria-label': opts.title }, [head, colRow, ...body]);
}

/** `uiSeek` (viewer fixtures only): ms after the slam, `end`, or `end+<ms>` (into the countdown). */
function parseSeek(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const m = /^end(?:\+(\d+))?$/.exec(String(raw));
  if (m) return { end: true, extra: Number(m[1] || 0) };
  const n = Number(raw);
  return Number.isFinite(n) ? { end: false, extra: n } : null;
}

// ------------------------------------------------------------- rewards ---

/**
 * The rewards, in two places: the XP block in the column (the total, Level up and the level, the
 * hairline bar with a burst per level, the XP into the level and the next unlock; a door to the XP
 * breakdown) and the quiet corner on the right (the XP lines while they count, the unlocks, the
 * challenges, the guest prompt).
 */
function rewardsPanel(ctx, shell) {
  // ---- the XP block (the column) ----
  const total = h('b.sh-post__total.sh-num');
  const levelUp = h('span.sh-post__up', { text: 'Level up' });
  const levelNum = h('b.sh-post__levelnum.sh-num');
  const bar = xpBar('sh-xpbar--live.sh-post__bar');
  // The burst: a glow along the bar that flares and fades (transform and opacity only).
  const ring = h('span.sh-burst', { 'aria-hidden': 'true' });
  const barText = h('span.sh-post__into.sh-num');
  // B6: on the final frame, what the next match is for.
  const next = nextChip('sh-post__next');
  const botsText = h('span', { text: 'Bots only: XP ×0.25' });
  const botsOnly = h('span.sh-post__bots', { title: 'No other players for most of the match: bots-only matches pay a part of the XP' }, [botsText]);
  botsOnly.hidden = true;
  const xp = h('button.sh-post__xp', { type: 'button', 'aria-expanded': 'false', title: 'XP breakdown', data: { sound: 'toggle' } }, [
    h('span.sh-post__xphead', null, [total, levelUp, h('span.sh-post__level', null, [h('span', { text: 'Level' }), levelNum])]),
    h('span.sh-post__barbox', null, [bar.el, ring]),
    h('span.sh-post__ends', null, [barText, next.el]),
    botsOnly,
  ]);

  // ---- the corner ----
  const lineList = h('div.sh-rw__lines');
  const linesBox = h('section.sh-rw.sh-rw--lines', { 'aria-label': 'XP progress' }, [h('div.sh-rw__head', { text: 'XP progress' }), lineList]);
  const unlockRow = h('div.sh-rw__unlockrow');
  const more = h('span.sh-rw__more.sh-num');
  more.hidden = true;
  const unlocks = h('section.sh-rw.sh-rw--unlocks', { 'aria-label': 'Unlocked' }, [h('div.sh-rw__head', { text: 'Unlocked' }), unlockRow, more]);
  const chalList = h('div.sh-rw__chals');
  const chals = h('section.sh-rw.sh-rw--chals', { 'aria-label': 'Challenges' }, [h('div.sh-rw__head', { text: 'Challenges' }), chalList]);
  const googleSlot = h('div.sh-rw__google');
  const heldNote = h('p.sh-rw__heldnote');
  // The lead is a door to the sign-in page too: Google's own button is a frame no arrow or pad reaches.
  const guestLead = h('button.sh-rw__head.sh-rw__guestlead', { type: 'button', text: 'Sign in to keep this XP', onclick: () => shell.openPanel?.('signin') });
  const guest = h('section.sh-rw.sh-rw__guest', null, [guestLead, heldNote, googleSlot]);

  let rows = [];
  let tiles = [];
  let chalRows = [];
  let built = null;
  let unmountGoogle = null;
  let googleFor = null;
  /** What the corner may show (the screen decides when). */
  let hasUnlocks = false;
  let hasChals = false;
  let held = false;

  function build(progress) {
    built = progress;
    rows = progress.lines.map((ln) => {
      const value = h('span.sh-rw__linevalue.sh-num');
      // One itemized row per source: the label and its multiplier, a hairline leader, the amount.
      const row = h(`span.sh-rw__line${ln.held ? '.is-held' : ''}`, null, [
        h('span.sh-rw__linelabel', { text: ln.label }),
        ln.count > 1 ? h('span.sh-rw__linecount.sh-num', { text: `×${ln.count}` }) : null,
        ln.held ? h('span.sh-rw__heldtag', null, [icon('lock'), h('span', { text: 'Held' })]) : null,
        h('span.sh-rw__lineleader', { 'aria-hidden': 'true' }),
        value,
      ]);
      return { row, value, t: -1 };
    });
    lineList.replaceChildren(...rows.map((r) => r.row));
    const profile = ctx.game?.getProfile?.() || null;
    const config = ctx.game?.getAccountConfig?.() || null;
    const shown = progress.unlocked.slice(0, TIMING.MAX_UNLOCK_CARDS);
    tiles = shown.map((id) => {
      const tile = unlockTile({ status: true });
      // A guest reaches the level but keeps the unlock only by signing in (or locally, when sign-in is unset).
      tile.update(UNLOCK_BY_ID[id], progress.held ? 'held' : unlockState(id, profile) === 'equipped' ? 'equipped' : 'owned', config);
      return { tile, t: -1 };
    });
    unlockRow.replaceChildren(...tiles.map((x) => x.tile.el));
    hasUnlocks = shown.length > 0;
    chalRows = progress.challenges.map((c) => {
      const value = h('span.sh-rw__chalvalue.sh-num');
      const fill = xpBar('sh-xpbar--live.sh-rw__chalbar');
      const row = h('div.sh-rw__chal', null, [h('span.sh-rw__challabel', { text: c.label }), value, h('span.sh-rw__chalxp.sh-num', { text: `+${formatXp(c.xp)}` }), fill.el]);
      return { row, value, fill, key: '' };
    });
    chalList.replaceChildren(...chalRows.map((r) => r.row));
    hasChals = chalRows.length > 0;
    next.update(nextUnlock(progress.xpAfter));
    const note = factorNote(progress);
    setText(botsText, note);
    show(botsOnly, !!note);
    held = !!progress.held;
    setText(guestLead, config && config.google === '' ? 'Progress is kept on this browser' : 'Sign in to keep this XP');
    // Where sign-in is not set up there is nothing to open: the lead is only words.
    guestLead.disabled = !(config && config.google);
    setText(heldNote, progress.heldXp > 0 ? `+${formatXp(progress.heldXp)} challenge XP is waiting. Your level stays on this browser either way.` : 'Your level and XP stay on this browser either way.');
    const want = progress.held && config && config.google ? config.google : null;
    if (want !== googleFor) {
      googleFor = want;
      unmountGoogle?.();
      unmountGoogle = want === null ? null : mountGoogleButton(googleSlot, { clientId: want, width: 220, onCredential: (credential) => ctx.events.emit(EV.UI_SIGN_IN, { credential }) });
    }
  }

  /** Writes one sample; only what changed reaches the DOM. */
  function paint(progress, view) {
    if (progress !== built) build(progress);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const ln = view.lines[i];
      const t = ln && ln.shown ? Math.round(ln.t * 100) / 100 : 0;
      if (t !== r.t) {
        r.t = t;
        // Each line rises in as it starts counting (transform and opacity only).
        r.row.style.opacity = String(ln && ln.shown ? Math.min(1, 0.25 + t * 1.5) : 0);
        r.row.style.transform = `translateY(${((1 - Math.min(1, t * 2)) * 6).toFixed(1)}px)`;
      }
      setText(r.value, `+${formatXp(ln ? ln.value : 0)}`);
    }
    setText(total, `+${formatXp(view.total)} XP`);
    setText(levelNum, String(view.level));
    bar.setFraction(view.fraction);
    const info = levelInfo(Math.round(view.xp));
    setText(barText, info.need > 0 ? `${formatXp(info.into)} / ${formatXp(info.need)} XP` : 'Max level');
    // "Level up" waits for the first level gained, in its place (nothing moves when it comes).
    setClass(levelUp, 'is-waiting', view.bursts === 0);
    setClass(next.el, 'is-waiting', !view.finished);
    // The burst: the glow flares and fades; the level number pops to the new level.
    if (view.burstT >= 0) {
      const p = view.burstT;
      ring.style.opacity = (1 - p).toFixed(3);
      ring.style.transform = `scaleY(${(1 + 3 * p).toFixed(3)})`;
      levelNum.style.transform = `scale(${(1 + 0.28 * Math.sin(Math.min(1, p * 2.2) * Math.PI)).toFixed(3)})`;
    } else if (ring.style.opacity !== '0') {
      ring.style.opacity = '0';
      levelNum.style.transform = '';
    }
    for (let i = 0; i < tiles.length; i++) {
      const x = tiles[i];
      const t = Math.round((view.unlockT[i] ?? 0) * 100) / 100;
      if (t === x.t) continue;
      x.t = t;
      const e = 1 - (1 - t) ** 3;
      // A row turns in on X (transform and opacity only).
      x.tile.el.style.opacity = String(t > 0 ? Math.min(1, t * 3) : 0);
      x.tile.el.style.transform = `perspective(600px) rotateX(${((1 - e) * 80).toFixed(1)}deg)`;
    }
    setText(more, view.more > 0 ? `+${view.more} more` : '');
    show(more, view.more > 0);
    for (let i = 0; i < chalRows.length; i++) {
      const r = chalRows[i];
      const c = progress.challenges[i];
      const v = view.challenges[i] || { value: c.before, done: false };
      const key = `${v.value}|${v.done}`;
      if (key === r.key) continue;
      r.key = key;
      setText(r.value, `${v.value} / ${c.target}`);
      r.fill.update(v.value, c.target);
      setClass(r.row, 'is-done', v.done);
    }
  }

  return {
    xp,
    corner: [linesBox, unlocks, chals, guest],
    paint,
    /**
     * Which parts of the corner show.
     * @param {'none'|'count'|'turn'|'rest'|'breakdown'} mode count: the XP lines counting, the
     *   challenges ticking; turn: the unlocks turning in, the challenges; rest: the unlocks, the
     *   challenges and the guest prompt; breakdown: the XP lines alone (the door opened)
     * @param {number} unlocked the unlock rows turned in so far
     */
    layout(mode, unlocked) {
      show(linesBox, mode === 'count' || mode === 'breakdown');
      show(unlocks, (mode === 'turn' || mode === 'rest') && hasUnlocks && unlocked > 0);
      show(chals, (mode === 'count' || mode === 'turn' || mode === 'rest') && hasChals);
      show(guest, mode === 'rest' && held);
    },
    /** The account changed (a guest signed in): the prompt goes, and nothing is "held" any more (M14). */
    refresh() {
      const profile = ctx.game?.getProfile?.();
      if (!profile || profile.kind !== 'account') return;
      held = false;
      show(guest, false);
      for (const r of rows) {
        r.row.classList.remove('is-held');
        r.row.querySelector('.sh-rw__heldtag')?.remove();
      }
      if (built) tiles.forEach((x, i) => x.tile.update(UNLOCK_BY_ID[built.unlocked[i]], unlockState(built.unlocked[i], profile) === 'equipped' ? 'equipped' : 'owned'));
    },
    reset() {
      built = null;
      held = false;
      show(botsOnly, false);
    },
    dispose() {
      unmountGoogle?.();
    },
  };
}

// --------------------------------------------------------------- screen ---

export function createPostmatchScreen(ctx, shell) {
  // The plate: the outcome's key art, faded in once it has loaded (never in Node, where no Image is).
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

  const context = h('div.sh-v3__kicker.sh-post__context');
  const banner = h('h1.sh-v3__title.sh-post__banner');
  const scoreLine = h('div.sh-post__line');
  const rewards = rewardsPanel(ctx, shell);
  // The XP block: a door to its breakdown once settled; while the XP counts, a press skips to the end.
  rewards.xp.addEventListener('click', () => {
    if (phase() === 'xp') {
      if (gate.allow({}, performance.now())) skip();
      return;
    }
    toggleBreakdown();
  });

  // ---- your match ----
  const youName = h('span.sh-post__youname');
  const youMvp = h('span.sh-post__mvp', { text: 'MVP' });
  youMvp.hidden = true;
  const fig = (label) => {
    const value = h('b.sh-num');
    return { value, el: h('span.sh-post__fig', null, [value, h('span', { text: label })]) };
  };
  const kills = fig('Kills');
  const deaths = fig('Deaths');
  const assists = fig('Assists');
  const score = fig('Score');
  const you = h('section.sh-post__you', { 'aria-label': 'Your match' }, [
    h('div.sh-post__youhead', null, [youName, h('span', { text: 'You' }), youMvp]),
    h('div.sh-post__kda', null, [kills.el, deaths.el, assists.el, score.el]),
  ]);
  /** Progress is not being saved (a degraded store): said under the stage, never a spinner. */
  const quiet = h('p.sh-v3__note.sh-post__quiet');
  quiet.hidden = true;

  // ------------------------------------------------------ PLAY AGAIN ---
  const again = line('Play again', (e) => onAgainClick(e), { cls: 'sh-post__again', sound: 'confirm', value: true });
  const againFill = h('i.sh-post__againfill', { 'aria-hidden': 'true' });
  again.el.append(againFill);
  again.el.dataset.navFirst = '';
  const cancel = line('Cancel', () => cancelRequeue(), { cls: 'sh-post__cancel', sound: 'back', value: 'Sit the next one out' });
  cancel.el.hidden = true;
  const boardBtn = line('Scoreboard', () => toggleBoard(), { cls: 'sh-post__boardbtn', sound: 'toggle' });
  boardBtn.el.setAttribute('aria-expanded', 'false');
  const leave = line('Leave room', () => ctx.events.emit(EV.UI_LEAVE_ROOM, {}), { cls: 'sh-post__leave.sh-vi--leave', sound: 'back', quiet: true });
  const menu = h('nav.sh-v3__menu.sh-post__menu', { 'aria-label': 'After the match' }, [again.el, cancel.el, boardBtn.el, h('hr.sh-v3__rule'), leave.el]);

  let keyArmed = false;
  /** A press during the slam, the sequence or a pending reward is a skip, never a requeue (it moves a public room on). */
  const busy = () => !slamOver || (tl && lastT < tl.total) || el.classList.contains('is-pending') || now() < youUntil;
  function onAgainClick(e) {
    // A pad's A clicks the focused button (core/input: an untrusted click, detail 0, no keydown); a
    // key's click (detail 0) counts only after a fresh keydown on the button; a pointer's counts.
    const pad = e.detail === 0 && e.isTrusted === false;
    if (e.detail === 0 && !pad && !keyArmed) return;
    keyArmed = false;
    if (pad) {
      if (busy()) {
        if (gate.allow({}, performance.now())) skip();
        return;
      }
      if (gate.settling(performance.now())) return;
    }
    onAgain();
  }
  again.el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    // Never a requeue by accident: not while the slam, the sequence or a pending reward plays (the
    // press is a skip then), not inside the grace after the slam's end or a skip, and never on a
    // movement key (Space is jump: players mash it).
    if (busy() || moveCodes.has(e.code) || gate.settling(performance.now())) {
      e.preventDefault();
      return;
    }
    if (!e.repeat) keyArmed = true;
  });
  again.el.addEventListener('blur', () => {
    keyArmed = false;
  });

  const countdown = h('b.sh-num');
  const lobbyIn = h('div.sh-v3__kicker.sh-post__return', null, [h('span', { text: 'Lobby in' }), countdown]);
  const escWord = h('span', { text: 'Cancel' });
  const escHint = h('span.sh-v3__keys', null, [h('b', { text: '[Esc]' }), escWord]);
  escHint.hidden = true;
  const hints = h('div.sh-post__hints', null, [keys('Enter', 'Select'), escHint]);

  // The final scoreboard, on demand (SCOREBOARD): it takes the right of the screen, the column stays.
  const boards = h('div.sh-post__boards');
  const boardBox = h('section.sh-post__board', { 'aria-label': 'Final scoreboard' }, [boards]);
  boardBox.hidden = true;
  const corner = h('aside.sh-post__corner', { 'aria-label': 'Rewards' }, rewards.corner);

  const col = h('section.sh-post__col', null, [context, banner, scoreLine, h('div.sh-post__stage', null, [you, rewards.xp]), quiet, menu]);
  // One data-nav="v" walk over the screen: the XP block, the menu, then (a guest's) sign-in door in the corner.
  const el = h('div.sh-screen.sh-post.sh-v3', { data: { phase: 'slam', nav: 'v' } }, [plate, col, corner, boardBox, lobbyIn, hints]);
  // Below 1000 px wide the screen is one scrolling column: the focused line stays in view.
  keepInView(el);

  // ------------------------------------------------------------- state ---
  let outcome = '';
  let rendered = 0;
  let shownSeconds = -1;
  /** The length of this end screen: a public room shows it longer than a private one (POSTMATCH_PUBLIC_MS). */
  let countTotal = POSTMATCH_MS;
  let slamTimer = 0;
  let slamOver = false;
  /** I1: a held key, a modifier, a movement key or a stray click inside the grace never skips. */
  const gate = createSkipGate();
  /** The player's movement keys (read at show: they are held when a match ends). */
  let moveCodes = new Set();
  let requeue = createRequeue({ auto: false });
  /** 'public' counts down; 'host' starts; 'member' says ready (private rooms, CONTRACT 9.12). */
  let role = 'host';
  let ready = false;
  /** The room plays a match this player sits out (I5): PLAY AGAIN reads JOIN MATCH (L1). */
  let sittingOut = false;
  const words = { label: '', sub: '' };
  let shownAt = 0;
  let seek = null;
  /** "Your match" holds until then; the sequence starts no sooner. */
  let youMs = YOU_MS;
  let youUntil = 0;
  /** The sequence: its timeline, the progress it plays, its start on the screen clock, the last sampled time. */
  let tl = null;
  let tlProgress = null;
  let seqStart = 0;
  let lastT = -1;
  /** The corner shows the XP lines until the first unlock turns in. */
  let linesUntil = 0;
  let unlocked = 0;
  /** Sounds of steps up to here are never played (a skip, reduced motion). */
  let muteTo = -1;
  let reduced = false;
  let paintKey = '';
  let rewardsMode = 'pending';
  let boardOpen = false;
  let breakdownOpen = false;
  /** When PLAY AGAIN went out, and whether the server refused it (M1). */
  let sentAt = -Infinity;
  let refused = false;
  let generation = 0;
  const submitAgain = createPlayAgainSender({
    commercialBreak: () => (ctx.portal?.name ? ctx.portal.commercialBreak() : null),
    onSent: () => {
      sentAt = performance.now();
      refused = false;
    },
    submit: (name) => ctx.events.emit(EV.UI_PLAY_AGAIN, { name }),
  });

  /** The screen clock; a viewer seek freezes it (`end`: past your match and the whole sequence). */
  const now = () => (seek ? shownAt + (seek.end ? youMs + (tl ? tl.total : 0) : 0) + seek.extra : performance.now());
  let fillShown = '';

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
    setText(context, `${reasonLabel(r.reason)} · ${getMapMeta(r.mapId)?.name || r.mapId} · ${modeName(r.mode)} · ${formatClock(r.durationMs)}`);

    // Team modes: the teams' score (your team in the muted friendly colour, theirs in the hostile
    // one), and their two tables; the rest: a winner and one table.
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
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], tone: tone(TEAM.ALPHA), total: r.teamScores[0], you: me, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], tone: tone(TEAM.BRAVO), total: r.teamScores[1], you: me, mvp: r.mvpId }),
      );
    } else {
      setText(scoreLine, winnerLine(r));
      boards.replaceChildren(board(r.rows, { title: 'Operators', tone: '', you: me, mvp: r.mvpId, wide: true }));
    }
    setClass(boards, 'is-teams', teams);
    setClass(boards, 'is-dense', r.rows.length > (teams ? 10 : 8));

    // Your match.
    if (mine) {
      setText(youName, mine.name);
      setText(kills.value, String(mine.kills));
      setText(deaths.value, String(mine.deaths));
      setText(assists.value, String(mine.assists));
      setText(score.value, String(mine.score));
      show(youMvp, r.mvpId === me);
    }
    setClass(el, 'has-you', !!mine);
  }

  // ----------------------------------------------------------- the slam ---
  // The result lands where it will stay (the word rises out of the dark, the score follows: transform
  // and opacity only); the rest of the screen comes in when the slam ends. A click or any key skips
  // it; another skips the sequence to its end.
  const endSlam = (focus = true) => {
    const was = !slamOver;
    clearTimeout(slamTimer);
    slamTimer = 0;
    el.classList.remove('is-slam');
    slamOver = true;
    if (!was) return;
    youUntil = (seek ? shownAt : performance.now()) + youMs;
    // The menu comes in now (it is hidden during the slam, and a hidden button takes no focus).
    layout();
    if (!focus) return;
    gate.arm(performance.now());
    // M10: the menu opens on PLAY AGAIN (it fires only on a fresh press, above).
    if (el.isConnected && !again.el.disabled) focusEl(again.el);
  };

  function syncRole() {
    const room = ctx.game?.getRoom?.();
    const isPublic = !!room?.settings?.isPublic;
    const host = !!ctx.game?.isHost?.();
    const nextRole = isPublic ? 'public' : host ? 'host' : 'member';
    if (nextRole !== role) {
      role = nextRole;
      if (requeue.state !== 'sent') requeue = createRequeue({ auto: role === 'public' });
    }
    const me = room?.players?.find((p) => p.id === ctx.game?.getLocalId?.());
    ready = !!me?.ready;
    sittingOut = !!me?.sittingOut;
  }

  function send(userInitiated = false) {
    const pressGeneration = generation;
    const name = ctx.settings.get('callsign') || ctx.game?.getPlayerName?.(ctx.game?.getLocalId?.()) || '';
    submitAgain(userInitiated, name, () => generation === pressGeneration);
  }

  function onAgain() {
    if (role === 'member') {
      // Ready is a toggle and costs no room request (only PLAY AGAIN does). The new state is taken
      // before it is sent: the room's answer (ROOM_STATE) may arrive before emit returns.
      ready = !ready;
      ctx.events.emit(EV.UI_SET_READY, { ready });
      paintAgain();
      return;
    }
    if (requeue.press(now())) send(true);
    paintAgain();
  }

  function cancelRequeue() {
    const consumed = requeue.cancel();
    if (consumed) {
      shell.sound('back');
      // I5: in a public room anyone's PLAY AGAIN moves the room on; this player sits that match out.
      if (role === 'public') ctx.events.emit(EV.UI_SET_READY, { ready: false });
      if (document.activeElement === cancel.el) focusEl(again.el);
    }
    paintAgain();
    return consumed;
  }

  function paintAgain() {
    const t = now();
    const counting = requeue.state === 'counting';
    const left = requeue.left(t);
    const { label, sub } = againWords(words, role, requeue.state, ready, refused, left, sittingOut);
    const key = `${label}|${sub}|${counting}|${requeue.state}|${ready}`;
    if (key !== paintKey) {
      paintKey = key;
      setText(again.label, label);
      setText(again.value, sub);
      again.el.disabled = requeue.state === 'sent';
      setClass(again.el, 'is-ready', role === 'member' && ready);
      setClass(again.el, 'is-counting', counting);
      if (!counting && document.activeElement === cancel.el) focusEl(again.el);
      show(cancel.el, counting);
      setClass(lobbyIn, 'is-quiet', counting);
      paintHints();
    }
    const fill = `scaleX(${counting ? (left / TIMING.REQUEUE).toFixed(4) : '0'})`;
    if (fill !== fillShown) {
      fillShown = fill;
      againFill.style.transform = fill;
    }
  }

  /** "[Esc] Back" while a door is open, "[Esc] Cancel" while PLAY AGAIN counts. */
  function paintHints() {
    const door = boardOpen || breakdownOpen;
    show(escHint, door || requeue.state === 'counting');
    setText(escWord, door ? 'Back' : 'Cancel');
  }

  // ----------------------------------------------------------- the doors ---
  function toggleBoard(open = !boardOpen) {
    boardOpen = !!open;
    if (boardOpen) breakdownOpen = false;
    paintDoors();
    // In the one scrolling column the board opens under the menu: bring it up.
    if (boardOpen) reveal(el, boardBox, 'start');
  }
  function toggleBreakdown(open = !breakdownOpen) {
    breakdownOpen = !!open && phase() === 'rest' && !!tl;
    if (breakdownOpen) boardOpen = false;
    paintDoors();
    if (breakdownOpen) reveal(el, corner, 'start');
  }
  function paintDoors() {
    setClass(el, 'is-board', boardOpen);
    show(boardBox, boardOpen);
    setClass(boardBtn.el, 'is-open', boardOpen);
    boardBtn.el.setAttribute('aria-expanded', String(boardOpen));
    setClass(rewards.xp, 'is-open', breakdownOpen);
    rewards.xp.setAttribute('aria-expanded', String(breakdownOpen));
    paintHints();
    layout();
  }
  /** Esc (pad B): a door open closes, the focus back on its line; else the countdown stops. */
  function onEscape() {
    if (boardOpen) {
      toggleBoard(false);
      focusEl(boardBtn.el);
      shell.sound('back');
      return true;
    }
    if (breakdownOpen) {
      toggleBreakdown(false);
      focusEl(rewards.xp);
      shell.sound('back');
      return true;
    }
    return cancelRequeue();
  }

  // ------------------------------------------------------- the sequence ---
  /** Where the sequence is: the slam, your match, the XP counting, settled. */
  function phase() {
    if (!slamOver) return 'slam';
    if (tl && lastT >= tl.total) return 'rest';
    if (tl && lastT >= 0) return 'xp';
    if ((rewardsMode === 'none' || rewardsMode === 'degraded') && now() >= youUntil) return 'rest';
    return 'you';
  }
  /** The stage and the corner for this moment. */
  function layout() {
    const p = phase();
    if (el.dataset.phase !== p) el.dataset.phase = p;
    // Your match while it holds, and as the settled block when no rewards came; else the XP.
    const xpStage = p === 'xp' || (p === 'rest' && !!tl);
    show(you, !xpStage && el.classList.contains('has-you'));
    show(rewards.xp, xpStage);
    // The breakdown is a door of the settled XP only.
    if (breakdownOpen && p !== 'rest') breakdownOpen = false;
    let mode = 'none';
    if (boardOpen || p === 'slam' || p === 'you' || !tl) mode = 'none';
    else if (p === 'xp') mode = lastT < linesUntil ? 'count' : 'turn';
    else mode = breakdownOpen ? 'breakdown' : 'rest';
    rewards.layout(mode, unlocked);
  }

  /** The time there is for the sequence: up to the lobby's return, less the margin (M2) and your match. */
  function sequenceWindow() {
    const r = ctx.game?.getResult?.();
    if (seek || !r || !r.returnAt) return TIMING.SEQUENCE_MAX - youMs;
    return Math.min(TIMING.SEQUENCE_MAX - youMs, r.returnAt - (ctx.game.getServerTime?.() || 0) - RETURN_MARGIN_MS - Math.max(0, youUntil - performance.now()));
  }

  function startSequence(progress) {
    tl = buildTimeline(progress, sequenceWindow());
    tlProgress = progress;
    seqStart = seek ? shownAt + youMs : Math.max(now(), youUntil);
    lastT = -1;
    unlocked = 0;
    const first = tl.steps.find((s) => s.kind === 'unlock');
    linesUntil = first ? first.at : tl.total;
    rewards.reset();
    // Reduced motion: the final state at once, silently (the countdowns still count).
    muteTo = reduced ? tl.total : -1;
    if (requeue.state === 'counting') requeue = createRequeue({ auto: role === 'public' });
  }
  function skipSequence() {
    if (!tl || lastT >= tl.total) return;
    // The clock jumps to the end; what it jumps over is never played.
    seqStart = now() - tl.total;
    muteTo = tl.total;
  }

  function updateRewards() {
    const t0 = now();
    const progress = ctx.game?.getProgress?.() || null;
    const profile = ctx.game?.getProfile?.() || null;
    const since = seek ? (seek.end ? Infinity : youMs + seek.extra) : t0 - shownAt;
    const st = rewardsState(progress, profile, since);
    rewardsMode = st;
    // Pending: the stage holds your match, the corner stays empty (never a spinner); none or
    // degraded: the stage settles on your match, and says so for a degraded store.
    setClass(el, 'is-pending', st === 'pending');
    setText(quiet, st === 'degraded' ? 'Progress is not being saved right now.' : '');
    show(quiet, st === 'degraded');
    if (st === 'play') {
      // A late progress plays from the start, as long as nothing was sent yet.
      if (progress !== tlProgress && requeue.state !== 'sent') startSequence(progress);
      // M3: after the final paint there is nothing left to sample.
      const t1 = now();
      if (!tl || lastT >= tl.total || t1 < seqStart) return;
      const frame = sequenceFrame(tl, seqStart, t1, reduced);
      const t = frame.t;
      if (t !== lastT) {
        if (!seek) for (const id of soundsBetween(tl, Math.max(lastT, muteTo), t)) shell.sound(id);
        const view = sampleTimeline(tl, tlProgress, t);
        rewards.paint(tlProgress, view);
        unlocked = view.unlocks;
        lastT = t;
        // I3: from the first frame that shows the end (never in the future).
        if (frame.countFrom >= 0) requeue.start(frame.countFrom);
      }
    } else if (st !== 'pending') {
      // Nothing to reward: the countdown starts.
      requeue.start(shownAt + 3000);
    }
  }

  function skip() {
    if (slamTimer) {
      endSlam();
      return;
    }
    if (!slamOver) return;
    const t = now();
    // Your match and the sequence after it end at once.
    if (t < youUntil) youUntil = t;
    if (tl && seqStart > t) seqStart = t;
    skipSequence();
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('button, a')) return;
    if (gate.allow({}, performance.now())) skip();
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
    ctx.events.on(EV.PROFILE, () => rewards.refresh()),
    ctx.events.on(EV.NET_ERROR, (p) => {
      // M1: a refused PLAY AGAIN (the room budget, the map) comes back, saying so.
      if (!el.isConnected || requeue.state !== 'sent' || !AGAIN_REFUSED.has(p.code) || performance.now() - sentAt > REFUSAL_WINDOW_MS) return;
      requeue = createRequeue({ auto: false });
      refused = true;
      paintAgain();
    }),
  ];
  const onKey = (e) => {
    // Keys typed into a field (the chat, a panel) are not skips.
    if (!el.isConnected || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (gate.allow(e, performance.now(), moveCodes)) skip();
  };
  window.addEventListener('keydown', onKey);
  offs.push(() => window.removeEventListener('keydown', onKey));

  return {
    el,
    show() {
      generation++;
      rendered = 0;
      shownSeconds = -1;
      countTotal = POSTMATCH_MS;
      setText(countdown, '');
      seek = parseSeek(ctx.params?.uiSeek);
      reduced = reducedMotion();
      shownAt = performance.now();
      gate.reset();
      gate.arm(shownAt);
      moveCodes = new Set((ctx.input?.getBindings?.() || []).filter((b) => b.group === 'move').flatMap((b) => b.codes));
      sentAt = -Infinity;
      refused = false;
      keyArmed = false;
      tl = null;
      tlProgress = null;
      lastT = -1;
      unlocked = 0;
      rewardsMode = 'pending';
      boardOpen = false;
      breakdownOpen = false;
      rewards.reset();
      paintKey = '';
      fillShown = '';
      role = '';
      requeue = createRequeue({ auto: false });
      syncRole();
      render();
      // Your match holds only when there is one to show, and never with reduced motion.
      youMs = reduced || !el.classList.contains('has-you') ? 0 : YOU_MS;
      youUntil = Infinity;
      slamOver = false;
      if (seek) {
        endSlam(false);
      } else {
        el.classList.add('is-slam');
        clearTimeout(slamTimer);
        slamTimer = setTimeout(endSlam, SLAM_MS);
      }
      paintDoors();
      paintAgain();
    },
    hide() {
      generation++;
      outcome = '';
      endSlam(false);
    },
    onEscape,
    update() {
      const r = ctx.game?.getResult?.();
      if (!r) return;
      // A client that finished loading after the match ended gets its result a moment later.
      if (!rendered) render();
      const msToLobby = Math.max(0, r.returnAt - (ctx.game.getServerTime?.() || 0));
      const seconds = Math.ceil(msToLobby / 1000);
      if (msToLobby > countTotal) countTotal = msToLobby;
      if (seconds !== shownSeconds) {
        shownSeconds = seconds;
        setText(countdown, String(seconds));
      }
      if (slamOver) updateRewards();
      layout();
      const t = now();
      if (!seek) {
        if (requeue.tick(t)) send();
        // A countdown that cannot end before the lobby returns goes now (Review Focus: 18.9 s worst case).
        else if (requeue.state === 'counting' && msToLobby <= RETURN_MARGIN_MS && requeue.press(t)) send();
      }
      paintAgain();
    },
    dispose() {
      generation++;
      clearTimeout(slamTimer);
      rewards.dispose();
      for (const off of offs) off();
    },
  };
}
