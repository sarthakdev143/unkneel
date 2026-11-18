// Post-match (CONTRACT 9.12), cinematic: the outcome's plate fills the screen (victory, defeat,
// or the victory plate greyed for a draw). The outcome lands first, full screen (the "slam"),
// then gives way to the results: top left the result in huge thin type over the score, the final
// scoreboard under it (MVP marked, your row lit) and the XP progress on a hairline (the XP lines
// count up, the bar fills with a burst per level); on the right the unlocks and challenges as
// quiet rows and the guest prompt; bottom right LEAVE and one large PLAY AGAIN that a public room
// counts down into the next match. Every motion of the rewards is sampled from rewardTimeline.js.

import './postmatch.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, TEAM_KEYS, POSTMATCH_MS, ERR, GAME_NAME, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { UNLOCK_BY_ID, levelInfo } from '../../../../shared/progression.js';
import { h, icon, setText, setClass } from './dom.js';
import { button } from './controls.js';
import { kicker } from './frame.js';
import { outcomeOf, reasonLabel, winnerLine, modeName, formatClock, formatXp, unlockState, nextUnlock, OUTCOME_PLATES } from './model.js';
import { createLivingPlate, PLATE_LOOPS } from './livingPlate.js';
import { TIMING, buildTimeline, sampleTimeline, soundsBetween, rewardsState, createRequeue, createPlayAgainSender, againWords, factorNote, createSkipGate, sequenceFrame } from './rewardTimeline.js';
import { xpBar, unlockTile, nextChip } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** How long the full-screen outcome holds before the results take over. */
const SLAM_MS = 1900;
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

function board(rows, opts) {
  const cols = COLUMNS.filter((c) => opts.wide || c[3]);
  const head = h('tr', null, [
    h('th.sh-board__name', { scope: 'col' }, [opts.team ? h('span.sh-board__swatch', { 'aria-hidden': 'true' }) : null, h('span', { text: opts.title })]),
    ...cols.map(([short, long]) => h('th.sh-board__num', { scope: 'col', text: short, title: long })),
  ]);
  const body = rows.map((row) =>
    h(`tr${row.id === opts.you ? '.sh-board__row--self' : ''}${row.isBot ? '.sh-board__row--bot' : ''}`, null, [
      // The name gives way (an ellipsis) before the marks do: MVP is the only mark of the MVP.
      h('td.sh-board__name', null, [
        h('div.sh-board__who', null, [
          h('span.sh-board__nametext', { text: row.name }),
          row.id === opts.you ? h('span.sh-board__mark', { text: 'You' }) : null,
          row.id === opts.mvp ? h('span.sh-board__mark.sh-board__mark--mvp', { text: 'MVP' }) : null,
        ]),
      ]),
      ...cols.map(([, , key]) => h(`td.sh-board__num.sh-num${key === 'score' ? '.sh-board__score' : ''}`, { text: String(row[key]) })),
    ]),
  );
  if (rows.length === 0) body.push(h('tr', null, [h('td.sh-board__empty', { colSpan: cols.length + 1, text: 'No operators finished on this side.' })]));
  return h(`table.sh-board${opts.team ? `.sh-board--${TEAM_KEYS[opts.team]}` : ''}`, null, [h('thead', null, [head]), h('tbody', null, body)]);
}

/** `uiSeek` (viewer fixtures only): ms into the sequence, `end`, or `end+<ms>` (into the countdown). */
function parseSeek(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const m = /^end(?:\+(\d+))?$/.exec(String(raw));
  if (m) return { end: true, extra: Number(m[1] || 0) };
  const n = Number(raw);
  return Number.isFinite(n) ? { end: false, extra: n } : null;
}

// ------------------------------------------------------------- rewards ---

/**
 * The rewards, in two places: the XP progress under the scoreboard (the lines counting up in a
 * quiet run of type, the total, the hairline bar with a burst per level, the levels either side,
 * the next unlock) and, on the right, the unlocks, the challenges and the guest prompt.
 */
function rewardsPanel(ctx) {
  const lineList = h('div.sh-rw__lines');
  const totalValue = h('span.sh-rw__totalvalue.sh-num');
  const botsText = h('span', { text: 'Bots only: XP ×0.25' });
  const botsOnly = h('span.sh-rw__bots.is-hidden', { title: 'No other players for most of the match: bots-only matches pay a part of the XP' }, [icon('bot'), botsText]);
  const levelNum = h('span.sh-rw__levelnum.sh-num');
  const nextLevel = h('span.sh-rw__nextlevel.sh-num');
  const levelUp = h('span.sh-rw__levelup', { text: 'Level up' });
  const bar = xpBar('sh-xpbar--live.sh-rw__bar');
  // The burst: a glow along the bar that flares and fades (transform and opacity only).
  const ring = h('span.sh-burst', { 'aria-hidden': 'true' });
  const barText = h('span.sh-rw__bartext.sh-num');
  // B6: on the final frame, what the next match is for.
  const next = nextChip('sh-rw__next');
  const levelBlock = h('div.sh-rw__level', null, [
    h('div.sh-rw__levelhead', null, [kicker('XP progress'), levelUp, h('span.sh-rw__headright', null, [barText, next.el])]),
    h('div.sh-rw__barbox', null, [bar.el, ring]),
    h('div.sh-rw__levelfoot', null, [
      h('span.sh-rw__levelside', null, [h('span', { text: 'Level' }), levelNum]),
      // The total, and beside it why it is smaller in a bots-only match.
      h('span.sh-rw__totalbox', null, [totalValue, botsOnly]),
      h('span.sh-rw__levelside.sh-rw__levelside--next', null, [h('span', { text: 'Level' }), nextLevel]),
    ]),
    lineList,
  ]);
  const xp = h('section.sh-rw.sh-block', { style: '--sh-i: 3', 'aria-label': 'Match XP' }, [levelBlock]);

  const unlockRow = h('div.sh-rw__unlockrow');
  const more = h('span.sh-rw__more.sh-num');
  const unlocks = h('div.sh-rw__unlocks', null, [kicker('Unlocked'), unlockRow, more]);
  const chalList = h('div.sh-rw__chals');
  const chals = h('div.sh-rw__chalbox', null, [kicker('Challenges'), chalList]);
  const googleSlot = h('div.sh-rw__google');
  const heldNote = h('span.sh-rw__heldnote');
  const guestLead = h('strong', { text: 'Sign in to keep this XP' });
  const guest = h('div.sh-rw__guest', null, [guestLead, heldNote, googleSlot]);
  const side = h('div.sh-rw__side', null, [unlocks, chals, guest]);

  let rows = [];
  let tiles = [];
  let chalRows = [];
  let built = null;
  let lastBursts = 0;
  let unmountGoogle = null;
  let googleFor = null;

  function build(progress) {
    built = progress;
    lastBursts = 0;
    rows = progress.lines.map((line) => {
      const value = h('span.sh-rw__linevalue.sh-num');
      // One itemized row per source: the label and its multiplier, a dotted leader, the amount.
      const row = h(`span.sh-rw__line${line.held ? '.is-held' : ''}`, null, [
        h('span.sh-rw__linelabel', { text: line.label }),
        line.count > 1 ? h('span.sh-rw__linecount.sh-num', { text: `×${line.count}` }) : null,
        line.held ? h('span.sh-rw__heldtag', null, [icon('lock'), h('span', { text: 'Held' })]) : null,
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
      const tile = unlockTile();
      // A guest reaches the level but keeps the unlock only by signing in (or locally, when sign-in is unset).
      tile.update(UNLOCK_BY_ID[id], progress.held ? 'held' : unlockState(id, profile) === 'equipped' ? 'equipped' : 'owned', config);
      return { tile, t: -1 };
    });
    unlockRow.replaceChildren(...tiles.map((x) => x.tile.el));
    setClass(unlocks, 'is-hidden', shown.length === 0);
    chalRows = progress.challenges.map((c) => {
      const value = h('span.sh-rw__chalvalue.sh-num');
      const fill = xpBar('sh-xpbar--live.sh-rw__chalbar');
      const row = h('div.sh-rw__chal', null, [
        h('span.sh-rw__chalmark', { 'aria-hidden': 'true' }, [icon('check')]),
        h('span.sh-rw__challabel', { text: c.label }),
        value,
        h('span.sh-rw__chalxp.sh-num', { text: `+${formatXp(c.xp)}` }),
        fill.el,
      ]);
      return { row, value, fill, key: '' };
    });
    chalList.replaceChildren(...chalRows.map((r) => r.row));
    setClass(chals, 'is-hidden', chalRows.length === 0);
    next.update(nextUnlock(progress.xpAfter));
    const note = factorNote(progress);
    setText(botsText, note);
    setClass(botsOnly, 'is-hidden', !note);
    setClass(guest, 'is-hidden', !progress.held);
    setText(guestLead, config && config.google === '' ? 'Progress is kept on this browser' : 'Sign in to keep this XP');
    setText(heldNote, progress.heldXp > 0 ? `+${formatXp(progress.heldXp)} challenge XP is waiting. Your level stays on this browser either way.` : 'Your level and XP stay on this browser either way.');
    const want = progress.held && config && config.google ? config.google : null;
    if (want !== googleFor) {
      googleFor = want;
      unmountGoogle?.();
      unmountGoogle = want === null ? null : mountGoogleButton(googleSlot, { clientId: want, width: 260, onCredential: (credential) => ctx.events.emit(EV.UI_SIGN_IN, { credential }) });
    }
  }

  /** Writes one sample; only what changed reaches the DOM. */
  function paint(progress, view) {
    if (progress !== built) build(progress);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const line = view.lines[i];
      const t = line && line.shown ? Math.round(line.t * 100) / 100 : 0;
      if (t !== r.t) {
        r.t = t;
        // Each line rises in as it starts counting (transform and opacity only).
        r.row.style.opacity = String(line && line.shown ? Math.min(1, 0.25 + t * 1.5) : 0);
        r.row.style.transform = `translateY(${((1 - Math.min(1, t * 2)) * 6).toFixed(1)}px)`;
      }
      setText(r.value, `+${formatXp(line ? line.value : 0)}`);
    }
    setText(totalValue, `+${formatXp(view.total)} XP`);
    setText(levelNum, String(view.level));
    bar.setFraction(view.fraction);
    const info = levelInfo(Math.round(view.xp));
    setText(nextLevel, info.need > 0 ? String(view.level + 1) : 'Max');
    setText(barText, info.need > 0 ? `${formatXp(info.into)} / ${formatXp(info.need)} XP` : 'Max level');
    setClass(levelBlock, 'is-up', view.bursts > 0);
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
    if (view.bursts !== lastBursts) lastBursts = view.bursts;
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
    // The block appears with its first unlock (its room is kept, so nothing below it moves).
    setClass(unlocks, 'is-waiting', view.unlocks === 0);
    setText(more, view.more > 0 ? `+${view.more} more` : '');
    setClass(more, 'is-hidden', view.more <= 0);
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
    side,
    botsOnly,
    paint,
    /** The account changed (a guest signed in): the prompt goes, and nothing is "held" any more (M14). */
    refresh() {
      const profile = ctx.game?.getProfile?.();
      if (!profile || profile.kind !== 'account') return;
      setClass(guest, 'is-hidden', true);
      for (const r of rows) {
        r.row.classList.remove('is-held');
        r.row.querySelector('.sh-rw__heldtag')?.remove();
      }
      if (built) tiles.forEach((x, i) => x.tile.update(UNLOCK_BY_ID[built.unlocked[i]], unlockState(built.unlocked[i], profile) === 'equipped' ? 'equipped' : 'owned'));
    },
    reset() {
      built = null;
      setClass(botsOnly, 'is-hidden', true);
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
  const plate = h('div.sh-post__plate', { 'aria-hidden': 'true' }, [plateImg, h('div.sh-post__scrim')]);
  let plateFor = '';
  // Victory and defeat come alive (livingPlate.js); a draw keeps its greyed still.
  const living = createLivingPlate(plateImg);
  function setPlate(result) {
    const src = OUTCOME_PLATES[result] || OUTCOME_PLATES.draw;
    living.set(result === 'victory' || result === 'defeat' ? PLATE_LOOPS[src] || null : null);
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

  const context = h('div.sh-post__context');
  const banner = h('h1.sh-post__banner');
  const line = h('div.sh-post__line');
  const rewards = rewardsPanel(ctx);
  const quiet = h('p.sh-post__quiet');
  const boards = h('div.sh-post__boards');
  const boardBlock = h('section.sh-post__board.sh-block', { style: '--sh-i: 2', 'aria-label': 'Final scoreboard' }, [kicker('Scoreboard'), boards]);
  const right = h('section.sh-post__right.sh-block', { style: '--sh-i: 4', 'aria-label': 'Rewards' }, [quiet, rewards.side]);
  let outcome = '';
  let rendered = 0;
  let shownSeconds = -1;
  /** The length of this end screen: a public room shows it longer than a private one (POSTMATCH_PUBLIC_MS). */
  let countTotal = POSTMATCH_MS;

  function render() {
    const r = ctx.game?.getResult?.();
    if (!r) return;
    rendered = r.matchId || 1;
    const you = ctx.game.getLocalId?.() || 0;
    const mine = r.rows.find((row) => row.id === you);
    const result = outcome || outcomeOf(r, you, mine ? mine.team : TEAM.NONE);
    el.dataset.outcome = result;
    setPlate(result);
    setText(banner, BANNER[result] || BANNER.draw);
    setText(slamWord, BANNER[result] || BANNER.draw);
    setText(context, `${reasonLabel(r.reason)}  ·  ${getMapMeta(r.mapId)?.name || r.mapId}  ·  ${modeName(r.mode)}  ·  ${formatClock(r.durationMs)}`);

    // Team modes show the teams' score and their two tables; the rest a winner and one table.
    const teams = isTeamMode(r.mode);
    if (teams) {
      const score = () => [
        h('span.sh-post__team.sh-post__team--alpha', { text: TEAM_NAMES[TEAM.ALPHA] }),
        h('span.sh-post__points.sh-num', { text: String(r.teamScores[0]) }),
        h('span.sh-post__dash', { 'aria-hidden': 'true' }),
        h('span.sh-post__points.sh-num', { text: String(r.teamScores[1]) }),
        h('span.sh-post__team.sh-post__team--bravo', { text: TEAM_NAMES[TEAM.BRAVO] }),
      ];
      // (setText's cache is cleared: the next FFA result writes its line even if it reads the same.)
      line.__text = undefined;
      slamLine.__text = undefined;
      line.replaceChildren(...score());
      slamLine.replaceChildren(...score());
    } else {
      setText(line, winnerLine(r));
      setText(slamLine, winnerLine(r));
    }

    // The final scoreboard: one table in FFA, the two teams side by side in TDM.
    if (teams) {
      boards.classList.add('sh-post__boards--teams');
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], team: TEAM.ALPHA, you, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], team: TEAM.BRAVO, you, mvp: r.mvpId }),
      );
    } else {
      boards.classList.remove('sh-post__boards--teams');
      boards.replaceChildren(board(r.rows, { title: 'Player', team: 0, you, mvp: r.mvpId, wide: true }));
    }
    boards.classList.toggle('sh-post__boards--dense', r.rows.length > (teams ? 10 : 8));
  }

  // ----------------------------------------------------------- the slam ---
  // The outcome lands first, full screen, rising out of the dark over its plate (transform and
  // opacity only), then gives way to the results. A click or any key skips it; another skips the
  // reward sequence to its end.
  const slamWord = h('div.sh-post__slamword');
  const slamLine = h('div.sh-post__slamline');
  const slam = h('div.sh-post__slam', { 'aria-hidden': 'true' }, [slamWord, h('div.sh-post__slamrule'), slamLine]);
  let slamTimer = 0;
  let slamOver = false;
  /** I1: a held key, a modifier, a movement key or a stray click inside the grace never skips. */
  const gate = createSkipGate();
  /** The player's movement keys (read at show: they are held when a match ends). */
  let moveCodes = new Set();
  const endSlam = (focus = true) => {
    const was = !slamOver;
    clearTimeout(slamTimer);
    slamTimer = 0;
    el.classList.remove('is-slam');
    slamOver = true;
    if (!was || !focus) return;
    gate.arm(performance.now());
    // M10: the results open on PLAY AGAIN (it fires only on a fresh key press, below).
    if (el.isConnected && !again.disabled) again.focus({ preventScroll: true });
  };

  // ------------------------------------------------------ PLAY AGAIN ---
  const againLabel = h('span.sh-post__againlabel');
  const againSub = h('span.sh-post__againsub');
  const againFill = h('i.sh-post__againfill', { 'aria-hidden': 'true' });
  const againIcon = h('span.sh-post__againicon', { 'aria-hidden': 'true' }, [icon('play')]);
  let keyArmed = false;
  const again = h(
    'button.sh-post__again',
    {
      type: 'button',
      data: { sound: 'confirm' },
      onclick: (e) => {
        // A keyboard click (detail 0) counts only after a fresh keydown on the button.
        if (e.detail === 0 && !keyArmed) return;
        keyArmed = false;
        onAgain();
      },
    },
    [againFill, h('span.sh-post__againtext', null, [againLabel, againSub]), againIcon],
  );
  again.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    // Never a requeue by accident (it moves a whole public room on): not while the slam, the
    // sequence or a pending reward plays (the press is a skip then), not inside the grace after
    // the slam's end or a skip, and never on a movement key (Space is jump: players mash it).
    const busy = !slamOver || (tl && lastT < tl.total) || el.classList.contains('is-pending');
    if (busy || moveCodes.has(e.code) || gate.settling(performance.now())) {
      e.preventDefault();
      return;
    }
    if (!e.repeat) keyArmed = true;
  });
  again.addEventListener('blur', () => {
    keyArmed = false;
  });
  const cancel = button('Cancel', { variant: 'ghost', size: 'sm', kbd: 'Esc', sound: 'back', cls: 'sh-post__cancel', onClick: () => cancelRequeue() });
  const leave = button('Leave room', { variant: 'ghost', size: 'sm', icon: 'exit', sound: 'back', cls: 'sh-post__leave', onClick: () => ctx.events.emit(EV.UI_LEAVE_ROOM, {}) });
  const countdown = h('span.sh-post__seconds.sh-num');
  const countFill = h('span');
  const lobbyIn = h('div.sh-post__return', null, [
    h('div.sh-post__returntext', null, [h('span', { text: 'Lobby in' }), countdown]),
    h('div.bl-bar.bl-bar--neutral.sh-post__returnbar', null, [countFill]),
  ]);

  const el = h('div.sh-screen.sh-post', null, [
    plate,
    h('div.sh-post__left', null, [h('header.sh-post__head.sh-block', { style: '--sh-i: 0' }, [context, banner, line]), boardBlock, rewards.xp]),
    h('div.sh-post__brand.sh-block', { style: '--sh-i: 1', 'aria-hidden': 'true' }, [h('span', { text: GAME_NAME }), h('i'), h('span', { text: 'Post-match' })]),
    right,
    h('footer.sh-post__foot.sh-block', { style: '--sh-i: 5' }, [lobbyIn, h('div.sh-post__actions', null, [cancel, leave, again])]),
    slam,
  ]);

  // ------------------------------------------------------------- state ---
  let requeue = createRequeue({ auto: false });
  /** 'public' counts down; 'host' starts; 'member' says ready (private rooms, CONTRACT 9.12). */
  let role = 'host';
  let ready = false;
  /** The room plays a match this player sits out (I5): PLAY AGAIN reads JOIN MATCH (L1). */
  let sittingOut = false;
  const words = { label: '', sub: '' };
  let shownAt = 0;
  let seek = null;
  /** The sequence: its timeline, the progress it plays, its start on the screen clock, the last sampled time. */
  let tl = null;
  let tlProgress = null;
  let seqStart = 0;
  let lastT = -1;
  /** Sounds of steps up to here are never played (a skip, reduced motion). */
  let muteTo = -1;
  let reduced = false;
  let paintKey = '';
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

  /** The screen clock; a viewer seek freezes it (the sequence starts at show, the countdown at its end). */
  const now = () => (seek ? shownAt + (seek.end && tl ? tl.total : 0) + seek.extra : performance.now());
  let fillShown = '';

  function syncRole() {
    const room = ctx.game?.getRoom?.();
    const isPublic = !!room?.settings?.isPublic;
    const host = !!ctx.game?.isHost?.();
    const next = isPublic ? 'public' : host ? 'host' : 'member';
    if (next !== role) {
      role = next;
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
      // Ready is a toggle and costs no room request (only PLAY AGAIN does).
      ctx.events.emit(EV.UI_SET_READY, { ready: !ready });
      ready = !ready;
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
      setText(againLabel, label);
      setText(againSub, sub);
      again.disabled = requeue.state === 'sent';
      setClass(again, 'is-ready', role === 'member' && ready);
      setClass(again, 'is-counting', counting);
      setClass(cancel, 'is-hidden', !counting);
      setClass(lobbyIn, 'is-quiet', counting);
    }
    const fill = `scaleX(${counting ? (left / TIMING.REQUEUE).toFixed(4) : '0'})`;
    if (fill !== fillShown) {
      fillShown = fill;
      againFill.style.transform = fill;
    }
  }

  // The reward sequence.
  /** The time there is for the sequence: up to the lobby's return, less the margin (M2). */
  function sequenceWindow() {
    const r = ctx.game?.getResult?.();
    if (seek || !r || !r.returnAt) return TIMING.SEQUENCE_MAX;
    return r.returnAt - (ctx.game.getServerTime?.() || 0) - RETURN_MARGIN_MS;
  }

  function startSequence(progress) {
    tl = buildTimeline(progress, sequenceWindow());
    tlProgress = progress;
    seqStart = seek ? shownAt : now();
    lastT = -1;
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
    const since = seek ? (seek.end ? Infinity : seek.extra) : t0 - shownAt;
    const st = rewardsState(progress, profile, since);
    // Pending: the rewards keep their room, empty (never a spinner); none or degraded: they go,
    // and the scoreboard above says the match on its own.
    setClass(el, 'is-pending', st === 'pending');
    setClass(el, 'is-quiet', st === 'none' || st === 'degraded');
    setText(quiet, st === 'degraded' ? 'Progress is not being saved right now.' : '');
    if (st === 'play') {
      // A late progress plays from the start, as long as nothing was sent yet.
      if (progress !== tlProgress && requeue.state !== 'sent') startSequence(progress);
      // M3: after the final paint there is nothing left to sample.
      if (!tl || lastT >= tl.total) return;
      const frame = sequenceFrame(tl, seqStart, now(), reduced);
      const t = frame.t;
      if (t !== lastT) {
        if (!seek) for (const id of soundsBetween(tl, Math.max(lastT, muteTo), t)) shell.sound(id);
        const view = sampleTimeline(tl, tlProgress, t);
        rewards.paint(tlProgress, view);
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
    if (slamOver && tl && lastT < tl.total) skipSequence();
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
      living.setActive(true);
      rendered = 0;
      shownSeconds = -1;
      countTotal = POSTMATCH_MS;
      setText(countdown, '');
      countFill.style.transform = 'scaleX(1)';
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
      rewards.reset();
      paintKey = '';
      fillShown = '';
      role = '';
      requeue = createRequeue({ auto: false });
      syncRole();
      render();
      slamOver = false;
      if (seek) {
        endSlam(false);
      } else {
        el.classList.add('is-slam');
        clearTimeout(slamTimer);
        slamTimer = setTimeout(endSlam, SLAM_MS);
      }
      paintAgain();
    },
    hide() {
      generation++;
      living.setActive(false);
      outcome = '';
      endSlam(false);
    },
    onEscape: () => cancelRequeue(),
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
        countFill.style.transform = `scaleX(${Math.min(1, msToLobby / countTotal).toFixed(3)})`;
      }
      if (slamOver) updateRewards();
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
      living.dispose();
      rewards.dispose();
      for (const off of offs) off();
    },
  };
}
