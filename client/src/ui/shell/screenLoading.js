// Loading, v4 "clean" (CONTRACT 9.12): the map's key art does the talking (an engine still of the map
// where there is one: firstmin-1). The game's logo, small, top left. Low on the left, three lines a player
// reads in under two seconds: the map's name (big), one rules line ("TEAM DEATHMATCH · FIRST TO 50"), and
// "YOU ARE CROWN" in the team's colour; when the match is already running, "MATCH IN PROGRESS · CROWN 12 — 9
// UNBOWED · 6:41 LEFT" (in the modes played in rounds, 6.8, the clock on screen is the round's, so the
// line says "6:41 LEFT IN THE ROUND"). Along the foot one thin line labelled "Deploying" (no percentage, no stage words),
// which the browser animates (a transform transition toward the next milestone, never to it, never
// backwards: it moves while the world's build holds the frames), with a glint running along it. One short
// tip (at most 80 characters) only in a player's first ten matches, never in Training, and none in a Rise
// match's first RISE_TIP_MATCHES (its rule is the HUD's start card, which stays up to be read). Training
// (offline) is a practice range card: the map's name and "Practice range", no rules, no side, no score.
// Nothing to press.

import './loading.css';
import './v3.css';
import { EV } from '../../../../shared/events.js';
import { PHASE, TEAM, TEAM_NAMES, isTeamMode, isRoundMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass } from './dom.js';
import { createKeyArt } from './keyart.js';
import { logo } from './screenMenu.js';
import { modeName, formatClock, titleFit, nextTipIndex, matchGoal } from './model.js';
import { TIPS } from './copy.js';
import { countMatch, TIP_MATCHES, RISE_TIP_MATCHES } from '../matchCount.js';

/** The world built is this share of the line (app.js WORLD_LOAD_SHARE, 7.1): the first milestone. */
const WORLD_SHARE = 0.85;
/** The line creeps this far toward the next milestone (never to it), over CREEP_MS, eased. */
const CREEP = 0.5;
const CREEP_MS = 6000;
const EASE = 'cubic-bezier(0.15, 0.6, 0.3, 1)';

/** Where the line heads for a share done: past it, toward the next milestone, never to it. @param {number} p */
export function loadingGoal(p) {
  if (p >= 1) return 1;
  const next = p < WORLD_SHARE ? WORLD_SHARE : 1;
  return p + (next - p) * CREEP;
}

/** The one rules line: the mode and what wins it. */
export function loadingRules(match) {
  if (!match) return '';
  return `${modeName(match.mode)} · ${matchGoal(match.mode, match.scoreLimit)}`;
}

/**
 * "MATCH IN PROGRESS · CROWN 12 — 9 UNBOWED · 6:41 LEFT" ("... LEFT IN THE ROUND" in the modes played
 * in rounds, 6.8), or '' for a match that has not started.
 */
export function inProgressLine(match, phase, scores, msLeft) {
  if (!match || phase !== PHASE.LIVE) return '';
  const parts = ['Match in progress'];
  if (isTeamMode(match.mode) && scores) parts.push(`${TEAM_NAMES[TEAM.ALPHA]} ${scores[0]} — ${scores[1]} ${TEAM_NAMES[TEAM.BRAVO]}`);
  // In the modes played in rounds (6.8) the clock on screen is the round's, so the line says so.
  if (msLeft > 0) parts.push(isRoundMode(match.mode) ? `${formatClock(msLeft)} left in the round` : `${formatClock(msLeft)} left`);
  return parts.join(' · ');
}

export function createLoadingScreen(ctx) {
  const mapName = h('h1.sh-loading__map');
  const rules = h('div.sh-loading__rules');
  const team = h('div.sh-loading__team');
  const live = h('div.sh-loading__live');
  const tip = h('p.sh-loading__tip');
  const fill = h('span.sh-loading__fill');
  // The map's still behind the briefing, drifting slowly while the world builds.
  const art = createKeyArt({ drift: true });

  /** The share done reported, and where the line was last sent (it only ever goes on). */
  let target = 0;
  let goal = 0;
  let shown = false;
  let tipAt = -1;
  /** This load's place in the browser's match count (Infinity in Training): which tip, if any. */
  let loadN = Infinity;
  let clockAcc = 0;

  /**
   * The line back to empty, at once (a new load), committed by a forced reflow (review: without it the reset and
   * the goal that follows were one style change: a fresh screen had no transition and stood still, and a newer
   * match's reset would have run the line backwards).
   */
  function resetLine() {
    target = 0;
    goal = 0;
    fill.style.transition = 'none';
    fill.style.transform = 'scaleX(0)';
    void fill.offsetWidth;
  }
  /**
   * The line toward where the share done heads (loadingGoal), by one eased transform transition the browser
   * runs by itself: it moves while the world's build and the shaders hold the page's frames (firstmin-1).
   */
  function lineTo(p) {
    const to = loadingGoal(p);
    if (to <= goal) return;
    goal = to;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    fill.style.transition = reduced ? 'none' : `transform ${to >= 1 ? 300 : CREEP_MS}ms ${EASE}`;
    fill.style.transform = `scaleX(${to.toFixed(4)})`;
  }

  function describe() {
    const game = ctx.game;
    const match = game?.getMatch?.() || null;
    const meta = match ? getMapMeta(match.mapId) : null;
    const title = meta?.name || (match ? match.mapId : '');
    setText(mapName, title);
    // B10: one size for every name; a long one breaks between its words on a narrow screen.
    mapName.style.setProperty('--sh-n', String(titleFit(title || 'Deploying')));
    // Training: the solo range (its offline match is a fabricated live TDM), never a match's rules or score.
    const practice = !!ctx.session?.offline;
    setText(rules, practice ? 'Practice range' : loadingRules(match));
    // Which side: only once the room has placed the player on one (team modes).
    const side = match && !practice && isTeamMode(match.mode) ? game?.getTeamOf?.(game?.getLocalId?.()) || TEAM.NONE : TEAM.NONE;
    setText(team, side !== TEAM.NONE ? `You are ${TEAM_NAMES[side]}` : '');
    setClass(team, 'is-hidden', side === TEAM.NONE);
    team.dataset.team = side === TEAM.ALPHA ? 'alpha' : side === TEAM.BRAVO ? 'bravo' : '';
    const line = practice ? '' : inProgressLine(match, game?.getPhase?.(), game?.getTeamScores?.(), game?.getPhaseTimeLeft?.() || 0);
    setText(live, line);
    setClass(live, 'is-hidden', !line);
    art.set(match?.mapId);
  }

  /**
   * The tip line: the next rotating tip, only in the first TIP_MATCHES. A Rise match in a player's first
   * RISE_TIP_MATCHES shows none: its rule is the HUD's start card (firstmin-1: here it stood about a second,
   * too short to read). `next` = a new load (rotate), not a re-describe.
   * @param {boolean} next
   */
  function paintTip(next) {
    const rise = loadN <= RISE_TIP_MATCHES && ctx.game?.getMatch?.()?.mode === 'rise';
    const teach = loadN <= TIP_MATCHES && !rise;
    if (teach && (next || tipAt < 0 || !tip.textContent)) {
      tipAt = nextTipIndex(TIPS.length, tipAt);
      setText(tip, TIPS[tipAt]);
    }
    setClass(tip, 'is-hidden', !teach);
  }

  const el = h('div.sh-screen.sh-loading.sh-v3', null, [
    h('div.sh-loading__bg', null, [art.el, h('div.sh-loading__veil')]),
    logo('sh-loading__logo'),
    h('section.sh-loading__brief-block.sh-block', { style: '--sh-i: 1' }, [mapName, rules, team, live]),
    tip,
    h('div.sh-loading__build.sh-block', { style: '--sh-i: 2', role: 'progressbar', 'aria-label': 'Deploying', 'aria-valuemin': 0, 'aria-valuemax': 100 }, [
      h('span.sh-loading__label', { text: 'Deploying' }),
      h('div.sh-loading__bar', null, [fill, h('i.sh-loading__glint', { 'aria-hidden': 'true' })]),
    ]),
  ]);

  const offs = [
    ctx.events.on(EV.LOAD_PROGRESS, (p) => {
      target = Math.max(target, Math.min(1, Math.max(0, Number(p.progress) || 0)));
      if (shown) lineTo(target);
    }),
    ctx.events.on(EV.MATCH_INCOMING, () => {
      if (!shown) return;
      resetLine();
      lineTo(0);
      describe();
      paintTip(false);
    }),
  ];

  return {
    el,
    /** What covers the screen it comes over, fading in (loading.css): that screen stays until it has (shell). */
    ground: el,
    show() {
      shown = true;
      resetLine();
      // It creeps from the first frame, toward the world being built (the first report can take a moment).
      lineTo(0);
      describe();
      // A new match: one more on this browser's count; the first ones get one short tip.
      loadN = ctx.session?.offline ? Infinity : countMatch();
      paintTip(true);
    },
    hide() {
      shown = false;
    },
    update(dt) {
      // The line is the browser's (lineTo); the clock of a match in progress moves, once a second is plenty.
      if (shown) describeClock(dt);
    },
    dispose() {
      for (const off of offs) off();
    },
  };

  function describeClock(dt) {
    clockAcc += dt;
    if (clockAcc < 1) return;
    clockAcc = 0;
    describe();
  }
}
