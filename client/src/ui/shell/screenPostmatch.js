// Post-match (CONTRACT 9.12): the outcome slam, the header and tally, the MVP
// and your match on the left, the rewards on the right (XP lines count up, the
// bar fills with a burst per level, unlocks flip in, challenges tick), the
// scoreboard behind a toggle, and one huge PLAY AGAIN that a public room counts
// down into the next match. Every motion is sampled from rewardTimeline.js.

import './postmatch.css';
import './stageKit.css';
import './postmatchStage.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, TEAM_KEYS, POSTMATCH_MS, ERR } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { UNLOCK_BY_ID, levelInfo } from '../../../../shared/progression.js';
import { h, icon, setText, setClass, pad2 } from './dom.js';
import { button } from './controls.js';
import { kicker } from './frame.js';
import { outcomeOf, reasonLabel, winnerLine, modeName, formatClock, kdRatio, ordinal, formatXp, unlockState, nextUnlock } from './model.js';
import { TIMING, buildTimeline, sampleTimeline, soundsBetween, rewardsState, createRequeue, againWords, factorNote, createSkipGate, sequenceFrame } from './rewardTimeline.js';
import { playerCard, levelBadge, xpBar, unlockTile, nextChip } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';
import { createStagePlates } from './stagePlates.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** How long the full-screen outcome holds before the results take over. */
const SLAM_MS = 1900;
/** A countdown that cannot finish before the room returns to its lobby fires this long before. */
const RETURN_MARGIN_MS = 1500;
/** The refusals of a PLAY AGAIN (M1): the button comes back with "Couldn't start". */
const AGAIN_REFUSED = new Set([ERR.RATE_LIMIT, ERR.MAP_UNAVAILABLE, ERR.NOT_ALLOWED, ERR.NOT_HOST, ERR.NOT_IN_ROOM]);
/** A refusal comes within a round trip; later errors are about something else. */
const REFUSAL_WINDOW_MS = 5000;
const COLUMNS = [
  ['K', 'Kills', 'kills'],
  ['D', 'Deaths', 'deaths'],
  ['A', 'Assists', 'assists'],
  ['HS', 'Headshots', 'headshots'],
  ['Score', 'Score', 'score'],
];
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function stat(label, value) {
  return h('div.sh-stat', null, [h('span.sh-stat__value.sh-num', { text: String(value) }), h('span.sh-stat__label', { text: label })]);
}

function board(rows, opts) {
  const head = h('tr', null, [
    h('th.sh-board__rank', { scope: 'col', text: '#' }),
    h('th.sh-board__name', { scope: 'col', text: opts.title }),
    ...COLUMNS.map(([short, long]) => h('th.sh-board__num', { scope: 'col', text: short, title: long })),
  ]);
  const body = rows.map((row, i) =>
    h(`tr${row.id === opts.you ? '.sh-board__row--self' : ''}${row.isBot ? '.sh-board__row--bot' : ''}`, null, [
      h('td.sh-board__rank.sh-num', { text: pad2(i + 1) }),
      h('td.sh-board__name', null, [
        h('span.sh-board__nametext', { text: row.name }),
        row.id === opts.you ? h('span.bl-tag', { text: 'You' }) : null,
        row.id === opts.mvp ? h('span.bl-tag.bl-tag--accent', { text: 'MVP' }) : null,
        row.isBot ? icon('bot', 'sh-board__bot') : null,
      ]),
      ...COLUMNS.map(([, , key]) => h(`td.sh-board__num.sh-num${key === 'score' ? '.sh-board__score' : ''}`, { text: String(row[key]) })),
    ]),
  );
  if (rows.length === 0) body.push(h('tr', null, [h('td.sh-board__empty', { colSpan: COLUMNS.length + 2, text: 'No operators finished on this side.' })]));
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

/** The rewards column: lines, total, level and bar with bursts, unlocks, challenges, the guest prompt. */
function rewardsPanel(ctx, shell) {
  const lineList = h('div.sh-rw__lines');
  const totalValue = h('span.sh-rw__totalvalue.sh-num');
  const total = h('div.sh-rw__total', null, [h('span.sh-rw__totallabel', { text: 'Match XP' }), totalValue]);
  const botsText = h('span', { text: 'Bots only: XP ×0.25' });
  const botsOnly = h('span.sh-rw__bots.is-hidden', { title: 'No other players for most of the match: bots-only matches pay a part of the XP' }, [icon('bot'), botsText]);
  const googleSlot = h('div.sh-rw__google');
  const heldNote = h('span.sh-rw__heldnote');
  const guest = h('div.sh-rw__guest', null, [h('strong', { text: 'Sign in to keep this XP' }), heldNote, googleSlot]);
  const left = h('div.sh-rw__left', null, [lineList, total, guest]);

  const badge = levelBadge();
  const ring = h('span.sh-burst', { 'aria-hidden': 'true' });
  const levelNum = h('span.sh-rw__levelnum.sh-num');
  const levelUp = h('span.sh-rw__levelup', { text: 'Level up' });
  const bar = xpBar('sh-xpbar--live.sh-rw__bar');
  const barText = h('span.sh-rw__bartext.sh-num');
  // B6: on the final frame, what the next match is for.
  const next = nextChip('sh-rw__next');
  const levelBlock = h('div.sh-rw__level', null, [
    h('div.sh-rw__badgebox', null, [ring, badge.el]),
    h('div.sh-rw__levelbody', null, [h('div.sh-rw__levelhead', null, [h('span.sh-rw__levellabel', { text: 'Level' }), levelNum, levelUp]), bar.el, h('div.sh-rw__barfoot', null, [barText, next.el])]),
  ]);
  const unlockRow = h('div.sh-rw__unlockrow');
  const more = h('span.sh-rw__more.sh-num');
  const unlocks = h('div.sh-rw__unlocks', null, [kicker('Unlocked'), h('div.sh-rw__unlockgrid', null, [unlockRow, more])]);
  const chalList = h('div.sh-rw__chals');
  const chals = h('div.sh-rw__chalbox', null, [kicker('Challenges'), chalList]);
  const right = h('div.sh-rw__right', null, [levelBlock, unlocks, chals]);
  const el = h('div.sh-rw', null, [left, right]);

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
      const row = h(`div.sh-rw__line${line.held ? '.is-held' : ''}`, null, [
        h('span.sh-rw__linelabel', { text: line.label }),
        line.count > 1 ? h('span.sh-rw__linecount.sh-num', { text: `×${line.count}` }) : h('span.sh-rw__linecount'),
        line.held ? h('span.sh-rw__heldtag', null, [icon('lock'), h('span', { text: 'Held' })]) : null,
        value,
      ]);
      return { row, value, t: -1 };
    });
    lineList.replaceChildren(...rows.map((r) => r.row));
    const profile = ctx.game?.getProfile?.() || null;
    const shown = progress.unlocked.slice(0, TIMING.MAX_UNLOCK_CARDS);
    tiles = shown.map((id) => {
      const tile = unlockTile();
      // A guest reaches the level but keeps the unlock only by signing in.
      tile.update(UNLOCK_BY_ID[id], progress.held ? 'held' : unlockState(id, profile) === 'equipped' ? 'equipped' : 'owned');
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
    // A guest is asked to sign in only where sign-in exists (a server without Google says nothing).
    const signIn = ctx.game?.getAccountConfig?.()?.google;
    setClass(guest, 'is-hidden', !progress.held || !signIn);
    setText(heldNote, progress.heldXp > 0 ? `+${formatXp(progress.heldXp)} challenge XP is waiting. Your level stays on this browser either way.` : 'Your level and XP stay on this browser either way.');
    const config = ctx.game?.getAccountConfig?.() || null;
    const want = progress.held && config ? config.google : null;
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
        // Each line slides in as it starts counting (transform and opacity only).
        r.row.style.opacity = String(line && line.shown ? Math.min(1, 0.25 + t * 1.5) : 0);
        r.row.style.transform = `translateX(${((1 - Math.min(1, t * 2)) * -10).toFixed(1)}px)`;
      }
      setText(r.value, `+${formatXp(line ? line.value : 0)}`);
    }
    setText(totalValue, `+${formatXp(view.total)}`);
    badge.update(view.level);
    setText(levelNum, String(view.level));
    bar.setFraction(view.fraction);
    const info = levelInfo(Math.round(view.xp));
    setText(barText, info.need > 0 ? `${formatXp(info.into)} / ${formatXp(info.need)} XP` : 'Max level');
    setClass(levelBlock, 'is-up', view.bursts > 0);
    setClass(next.el, 'is-waiting', !view.finished);
    // The burst: a ring that grows and fades; the badge pops to the new level.
    if (view.burstT >= 0) {
      const p = view.burstT;
      ring.style.opacity = (1 - p).toFixed(3);
      ring.style.transform = `scale(${(0.6 + 1.2 * p).toFixed(3)})`;
      badge.el.style.transform = `scale(${(1 + 0.28 * Math.sin(Math.min(1, p * 2.2) * Math.PI)).toFixed(3)})`;
    } else if (ring.style.opacity !== '0') {
      ring.style.opacity = '0';
      badge.el.style.transform = '';
    }
    if (view.bursts !== lastBursts) lastBursts = view.bursts;
    for (let i = 0; i < tiles.length; i++) {
      const x = tiles[i];
      const t = Math.round((view.unlockT[i] ?? 0) * 100) / 100;
      if (t === x.t) continue;
      x.t = t;
      const e = 1 - (1 - t) ** 3;
      // A card flips in on Y (transform and opacity only).
      x.tile.el.style.opacity = String(t > 0 ? Math.min(1, t * 3) : 0);
      x.tile.el.style.transform = `perspective(600px) rotateY(${((1 - e) * 90).toFixed(1)}deg)`;
    }
    // The row appears with its first card (its room is kept, so nothing below it moves).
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
    el,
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
  const context = kicker('Match complete');
  const banner = h('h1.sh-post__banner');
  const line = h('div.sh-post__line');
  const tally = h('div.sh-post__tally');
  const mvpCard = playerCard({ compact: true, cls: 'sh-post__mvpcard' });
  const mvpStats = h('div.sh-post__mvpstats');
  const mvpScore = h('span.sh-post__mvppoints.sh-num');
  const mvp = h('aside.sh-post__mvp.bl-panel.sh-block', { style: '--sh-i: 2', 'aria-label': 'Most valuable player' }, [
    h('div.sh-post__mvphead', null, [kicker('Match MVP'), h('div.sh-post__mvpscore', null, [mvpScore, h('span.sh-stat__label', { text: 'Score' })])]),
    mvpCard.el,
    mvpStats,
  ]);
  const yours = h('aside.sh-post__you.bl-panel.sh-block', { style: '--sh-i: 3', 'aria-label': 'Your match' });
  const rewards = rewardsPanel(ctx, shell);
  const quiet = h('p.sh-post__quiet');
  const boards = h('section.sh-post__boards.st-glass', { 'aria-label': 'Final scoreboard' });
  // The podium stands on the stage (ctx.game.stage 'podium'); its plates name the top three.
  const plates = createStagePlates(ctx);
  const tabSummary = h('button.st-tab.is-on', { type: 'button', data: { sound: 'toggle' }, onclick: () => setBoard(false) }, [h('span', { text: 'Summary' })]);
  const tabBoard = h('button.st-tab', { type: 'button', data: { sound: 'toggle' }, onclick: () => setBoard(true) }, [h('span', { text: 'Scoreboard' })]);
  const tabs = h('nav.st-tabs.sh-block', { style: '--sh-i: 1', 'aria-label': 'Results' }, [tabSummary, tabBoard]);
  // The tabs stand for the old toggle: without rewards there is nothing to switch to.
  const boardToggle = tabs;
  const strip = h('div.st-post__strip', null, [rewards.el, rewards.botsOnly]);
  const right = h('section.st-post__main.sh-block', { style: '--sh-i: 3' }, [quiet, strip, boards]);
  let outcome = '';
  let rendered = 0;
  let shownSeconds = -1;
  /** The length of this end screen: a public room shows it longer than a private one (POSTMATCH_PUBLIC_MS). */
  let countTotal = POSTMATCH_MS;
  let showBoard = false;

  function setBoard(on) {
    showBoard = on;
    setClass(right, 'is-board', on);
    setClass(tabSummary, 'is-on', !on);
    setClass(tabBoard, 'is-on', on);
  }

  function render() {
    const r = ctx.game?.getResult?.();
    if (!r) return;
    rendered = r.matchId || 1;
    const you = ctx.game.getLocalId?.() || 0;
    const mine = r.rows.find((row) => row.id === you);
    const result = outcome || outcomeOf(r, you, mine ? mine.team : TEAM.NONE);
    el.dataset.outcome = result;
    setText(banner, BANNER[result] || BANNER.draw);
    setText(line, winnerLine(r));
    setText(slamWord, BANNER[result] || BANNER.draw);
    setText(slamLine, r.mode === 'tdm' ? `${r.teamScores[0]}  —  ${r.teamScores[1]}` : winnerLine(r));
    setText(context, `${reasonLabel(r.reason)}  /  ${getMapMeta(r.mapId)?.name || r.mapId}  /  ${modeName(r.mode)}  /  ${formatClock(r.durationMs)}`);

    if (r.mode === 'tdm') {
      tally.replaceChildren(
        h('div.sh-post__side.sh-post__side--alpha', null, [h('span.sh-post__team', { text: TEAM_NAMES[TEAM.ALPHA] }), h('span.sh-post__points.sh-num', { text: String(r.teamScores[0]) })]),
        h('span.sh-post__versus', { 'aria-hidden': 'true' }),
        h('div.sh-post__side.sh-post__side--bravo', null, [h('span.sh-post__points.sh-num', { text: String(r.teamScores[1]) }), h('span.sh-post__team', { text: TEAM_NAMES[TEAM.BRAVO] })]),
      );
    } else {
      const lead = r.rows[0];
      tally.replaceChildren(h('div.sh-post__side', null, [h('span.sh-post__team', { text: 'Top kills' }), h('span.sh-post__points.sh-num', { text: String(lead ? lead.kills : 0) })]));
    }

    // The MVP: their own player card (level, title, card), then the numbers.
    const best = r.rows.find((row) => row.id === r.mvpId);
    setClass(mvp, 'is-empty', !best);
    if (best) {
      const p = ctx.game.getPlayer?.(best.id) || null;
      // Your own level as the rewards beside it end (the room's card is from before the match).
      const progress = best.id === you ? ctx.game?.getProgress?.() : null;
      const level = progress ? levelInfo(progress.xpAfter).level : p && !p.isBot ? p.level || 1 : 0;
      mvpCard.update({ name: best.name, level, title: p?.title || (best.isBot ? 'Bot' : ''), card: p?.card, supporter: !!p?.supporter, guest: !!p?.guest, streakDays: 0, into: 0, need: 0 });
      setText(mvpScore, formatXp(best.score));
      mvpStats.replaceChildren(stat('Kills', best.kills), stat('Deaths', best.deaths), stat('Assists', best.assists), stat('Headshots', best.headshots), stat('Streak', best.bestStreak), stat('K / D', kdRatio(best.kills, best.deaths)));
    } else {
      mvpStats.replaceChildren(h('p.sh-note', { text: 'Nobody put points on the board this match.' }));
    }

    // The local player's own line (the podium may not hold them).
    const place = mine ? r.rows.indexOf(mine) + 1 : 0;
    yours.classList.toggle('is-hidden', !mine);
    if (mine) {
      yours.replaceChildren(
        h('div.sh-post__youhead', null, [kicker('Your match'), h('span.sh-post__place.sh-num', { text: `${ordinal(place)} of ${r.rows.length}` })]),
        h('div.sh-post__youstats', null, [stat('Kills', mine.kills), stat('Deaths', mine.deaths), stat('Assists', mine.assists), stat('Headshots', mine.headshots), stat('K / D', kdRatio(mine.kills, mine.deaths))]),
      );
    }

    // The podium: the top three by score stand on the stage, #1 in front.
    const myTeam = mine ? mine.team : TEAM.NONE;
    const top = [...r.rows].sort((a, b) => b.score - a.score).slice(0, 3);
    const myCamo = () => {
      const profile = ctx.game?.getProfile?.();
      return profile && profile.kind === 'account' ? profile.equipped?.camo || 'stock' : 'stock';
    };
    const podium = top.map((row) => {
      const p = ctx.game.getPlayer?.(row.id) || null;
      return { row, p };
    });
    ctx.game?.stage?.show?.(
      'podium',
      podium.map(({ row, p }) => ({ id: row.id, name: row.name, team: row.team, weaponId: p?.loadout?.primary || 'kr7', camo: row.id === you ? myCamo() : p?.camo || 'stock', you: row.id === you, bot: !!row.isBot })),
    );
    plates.set(
      podium.map(({ row, p }, i) => {
        const progress = row.id === you ? ctx.game?.getProgress?.() : null;
        return {
          id: row.id,
          name: row.name,
          level: progress ? levelInfo(progress.xpAfter).level : p?.level || 1,
          title: p?.title || '',
          card: p?.card,
          you: row.id === you,
          bot: !!row.isBot,
          ready: null,
          side: r.mode === 'tdm' ? (row.team === myTeam ? 'ally' : 'enemy') : row.id === you ? 'ally' : 'enemy',
          rank: i === 0 ? '#1' : `#${i + 1}`,
          stat: `${row.kills} kills  /  ${kdRatio(row.kills, row.deaths)} K/D`,
        };
      }),
    );

    boards.classList.toggle('sh-post__boards--dense', r.rows.length > 9);
    if (r.mode === 'tdm') {
      boards.classList.add('sh-post__boards--teams');
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], team: TEAM.ALPHA, you, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], team: TEAM.BRAVO, you, mvp: r.mvpId }),
      );
    } else {
      boards.classList.remove('sh-post__boards--teams');
      boards.replaceChildren(board(r.rows, { title: 'Operator', team: 0, you, mvp: r.mvpId }));
    }
  }

  // ----------------------------------------------------------- the slam ---
  // The outcome lands first, full screen and at once (the "slam"), then gives way to the
  // results. A click or any key skips it; another skips the reward sequence to its end.
  const slamWord = h('div.sh-post__slamword');
  const slamLine = h('div.sh-post__slamline');
  const slam = h('div.sh-post__slam', { 'aria-hidden': 'true' }, [h('div.sh-post__slambar'), slamWord, slamLine]);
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
    const busy = !slamOver || (tl && lastT < tl.total) || right.classList.contains('is-pending');
    if (busy || moveCodes.has(e.code) || gate.settling(performance.now())) {
      e.preventDefault();
      return;
    }
    if (!e.repeat) keyArmed = true;
  });
  again.addEventListener('blur', () => {
    keyArmed = false;
  });
  const cancel = button('Cancel', { variant: 'ghost', size: 'sm', kbd: 'Esc', sound: 'back', onClick: () => cancelRequeue() });
  const countdown = h('span.sh-post__seconds.sh-num');
  const countFill = h('span');
  const lobbyIn = h('div.sh-post__return', null, [
    h('div.sh-post__returntext', null, [h('span', { text: 'Lobby in' }), countdown]),
    h('div.bl-bar.bl-bar--neutral.sh-post__returnbar', null, [countFill]),
  ]);

  void mvp;
  const el = h('div.sh-screen.st-screen.st-post.sh-post', null, [
    h('div.st-shade.st-shade--top'),
    h('div.st-shade.st-shade--bottom'),
    plates.el,
    h('header.sh-post__head.st-post__head.sh-block', { style: '--sh-i: 0' }, [h('div.sh-post__titles', null, [context, banner, line]), tally, yours]),
    tabs,
    right,
    h('footer.sh-post__foot.st-post__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-post__footleft', null, [button('Leave room', { variant: 'danger', icon: 'exit', sound: 'back', onClick: () => ctx.events.emit(EV.UI_LEAVE_ROOM, {}) }), lobbyIn]),
      h('div.sh-post__actions', null, [cancel, again]),
    ]),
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

  function send() {
    const name = ctx.settings.get('callsign') || ctx.game?.getPlayerName?.(ctx.game?.getLocalId?.()) || '';
    sentAt = performance.now();
    refused = false;
    ctx.events.emit(EV.UI_PLAY_AGAIN, { name });
  }

  function onAgain() {
    if (role === 'member') {
      // Ready is a toggle and costs no room request (only PLAY AGAIN does).
      ctx.events.emit(EV.UI_SET_READY, { ready: !ready });
      ready = !ready;
      paintAgain();
      return;
    }
    if (requeue.press(now())) send();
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
    setClass(right, 'is-pending', st === 'pending');
    setClass(right, 'is-quiet', st === 'none' || st === 'degraded');
    // Without rewards there is nothing to toggle to.
    setClass(boardToggle, 'is-hidden', st !== 'play');
    setText(quiet, st === 'degraded' ? 'Progress is not being saved right now.' : '');
    if (st === 'play') {
      // A late progress plays from the start, as long as nothing was sent yet.
      if (progress !== tlProgress && requeue.state !== 'sent') {
        startSequence(progress);
        // The scoreboard took the column while nothing came: the rewards get it back.
        if (boardForced) {
          boardForced = false;
          setBoard(false);
        }
      }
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
      // Nothing to reward: the scoreboard takes the column, the countdown starts.
      if (!showBoard && !boardForced) {
        boardForced = true;
        setBoard(true);
      }
      requeue.start(shownAt + 3000);
    }
  }
  let boardForced = false;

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
      boardForced = false;
      setBoard(false);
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
      outcome = '';
      endSlam(false);
      plates.clear();
      ctx.game?.stage?.hide?.();
    },
    onEscape: () => cancelRequeue(),
    update() {
      const r = ctx.game?.getResult?.();
      if (!r) return;
      // A client that finished loading after the match ended gets its result a moment later.
      if (!rendered) render();
      plates.update();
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
      clearTimeout(slamTimer);
      rewards.dispose();
      for (const off of offs) off();
    },
  };
}
