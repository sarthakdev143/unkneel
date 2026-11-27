// Loading, v4 "clean" (CONTRACT 9.12): the map's key art does the talking. Low on the left, three lines
// a player reads in under two seconds: the map's name (big), one rules line ("TEAM DEATHMATCH · FIRST
// TO 50"), and "YOU ARE CROWN" in the team's colour; when the match is already running, "MATCH IN
// PROGRESS · CROWN 12 — 9 UNBOWED · 6:41 LEFT". Along the foot one thin line labelled "Deploying"
// (eased, never backwards; no percentage, no stage words). One short tip (at most 80 characters) only
// in a player's first ten matches, never in Training. Training (offline) is a practice range card: the
// map's name and "Practice range", no rules, no side, no score. Nothing to press.

import './loading.css';
import './v3.css';
import { EV } from '../../../../shared/events.js';
import { PHASE, TEAM, TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass } from './dom.js';
import { createKeyArt } from './keyart.js';
import { modeName, formatClock, titleFit, nextTipIndex, matchGoal } from './model.js';
import { TIPS, RISE_TIP } from './copy.js';
import { countMatch, TIP_MATCHES, RISE_TIP_MATCHES } from '../matchCount.js';

/** The one rules line: the mode and what wins it. */
export function loadingRules(match) {
  if (!match) return '';
  return `${modeName(match.mode)} · ${matchGoal(match.mode, match.scoreLimit)}`;
}

/** "MATCH IN PROGRESS · CROWN 12 — 9 UNBOWED · 6:41 LEFT", or '' for a match that has not started. */
export function inProgressLine(match, phase, scores, msLeft) {
  if (!match || phase !== PHASE.LIVE) return '';
  const parts = ['Match in progress'];
  if (isTeamMode(match.mode) && scores) parts.push(`${TEAM_NAMES[TEAM.ALPHA]} ${scores[0]} — ${scores[1]} ${TEAM_NAMES[TEAM.BRAVO]}`);
  if (msLeft > 0) parts.push(`${formatClock(msLeft)} left`);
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

  let target = 0;
  let drawn = 0;
  let shown = false;
  let tipAt = -1;
  /** This load's place in the browser's match count (Infinity in Training): which tip, if any. */
  let loadN = Infinity;
  let clockAcc = 0;

  function paintProgress(value) {
    drawn = value;
    fill.style.transform = `scaleX(${value.toFixed(4)})`;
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
   * The tip line. A Rise match in a player's first RISE_TIP_MATCHES says Rise's rule (the mode a new
   * player is put in, and the one a first down would otherwise leave unexplained); else the next
   * rotating tip, only in the first TIP_MATCHES. `next` = a new load (rotate), not a re-describe.
   * @param {boolean} next
   */
  function paintTip(next) {
    const teach = loadN <= TIP_MATCHES;
    const rise = teach && loadN <= RISE_TIP_MATCHES && ctx.game?.getMatch?.()?.mode === 'rise';
    if (rise) setText(tip, RISE_TIP);
    else if (teach && (next || tipAt < 0 || tip.textContent === RISE_TIP)) {
      tipAt = nextTipIndex(TIPS.length, tipAt);
      setText(tip, TIPS[tipAt]);
    }
    setClass(tip, 'is-hidden', !teach);
  }

  const el = h('div.sh-screen.sh-loading.sh-v3', null, [
    h('div.sh-loading__bg', null, [art.el, h('div.sh-loading__veil')]),
    h('section.sh-loading__brief-block.sh-block', { style: '--sh-i: 1' }, [mapName, rules, team, live]),
    tip,
    h('div.sh-loading__build.sh-block', { style: '--sh-i: 2', role: 'progressbar', 'aria-label': 'Deploying', 'aria-valuemin': 0, 'aria-valuemax': 100 }, [
      h('span.sh-loading__label', { text: 'Deploying' }),
      h('div.sh-loading__bar', null, [fill]),
    ]),
  ]);

  const offs = [
    ctx.events.on(EV.LOAD_PROGRESS, (p) => {
      target = Math.max(target, Math.min(1, Math.max(0, Number(p.progress) || 0)));
    }),
    ctx.events.on(EV.MATCH_INCOMING, () => {
      if (!shown) return;
      target = 0;
      paintProgress(0);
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
      target = 0;
      paintProgress(0);
      describe();
      // A new match: one more on this browser's count; the first ones get one short tip.
      loadN = ctx.session?.offline ? Infinity : countMatch();
      paintTip(true);
    },
    hide() {
      shown = false;
    },
    update(dt) {
      // Ease toward the reported progress so the line never jumps and never runs backwards.
      if (drawn < target) {
        const next = drawn + (target - drawn) * Math.min(1, dt * 9);
        paintProgress(Math.abs(target - next) < 0.002 ? target : next);
      }
      // The clock of a match in progress moves; once a second is plenty.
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
