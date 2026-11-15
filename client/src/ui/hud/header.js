// Score header: one centred block at the top, [own box] [clock box] [opposition box].
// Team Deathmatch shows the two team scores; Free-For-All shows the local
// player's kills against the best other player (YOU / LEADER). Colours follow
// the relationship (friendly blue, hostile red), never the team. Each box has
// a progress bar of score / limit under it; the side in front gets a brighter
// backing. The clock turns amber under a minute and red under ten seconds,
// with a pulse on every second it shows.

import { TEAM, TEAM_NAMES, PHASE } from '../../../../shared/constants.js';
import { EV } from '../../../../shared/events.js';
import { h, textCell, intCell, flag, variant, scaleCell, pulse, clockStr } from './util.js';

const BUMP = [{ transform: 'scale(1)' }, { transform: 'scale(1.18)', offset: 0.35 }, { transform: 'scale(1)' }];
const FLASH = [{ opacity: 1 }, { opacity: 0 }];
const TICK = [{ transform: 'scale(1.12)', opacity: 0.7 }, { transform: 'scale(1)', opacity: 1 }];

/** The clock's colour: normal, amber under a minute, red under ten seconds. */
export const CLOCK_TONE = Object.freeze({ NORMAL: 0, WARN: 1, FINAL: 2 });
const TONE_CLASS = ['', 'is-warn', 'is-final'];

/**
 * The clock's tone for `leftMs` on the clock, judged by the time it shows (m:ss, rounded up), so
 * the colour changes on the same frame as the digits: 0:59 is the first amber second, 0:09 the
 * first red one.
 * @param {number} leftMs
 */
export function clockTone(leftMs) {
  const shown = leftMs <= 0 ? 0 : Math.ceil(leftMs / 1000);
  if (shown < 10) return CLOCK_TONE.FINAL;
  if (shown < 60) return CLOCK_TONE.WARN;
  return CLOCK_TONE.NORMAL;
}

/** Which side is in front: 1 own, -1 the opposition, 0 level (nobody gets the leader backing). */
export function leaderOf(own, foe) {
  return own > foe ? 1 : foe > own ? -1 : 0;
}

function side(parent, modifier, tone) {
  const el = h('div', `hud-score__side hud-score__side--${modifier} ${tone}`, parent);
  const box = h('div', 'hud-score__box', el);
  const flashEl = h('i', 'hud-score__flash', box);
  const label = h('span', 'hud-score__label', box);
  const num = h('span', 'hud-score__num', box);
  const bar = h('div', 'hud-bar hud-score__bar', el);
  const fill = h('i', null, bar);
  return {
    setLabel: textCell(label),
    setNum: intCell(num, 0),
    setFill: scaleCell(fill),
    setLeader: flag(el, 'is-leader'),
    bump: pulse(num, BUMP, { duration: 260 }),
    flash: pulse(flashEl, FLASH, { duration: 520, easing: 'cubic-bezier(0.3, 0, 0.6, 1)' }),
    value: 0,
  };
}

export function createHeader(hud) {
  const el = h('div', 'hud-score hud-plate', hud.top);
  const own = side(el, 'own', 'is-friendly');
  const clock = h('div', 'hud-score__clock', el);
  const timeEl = h('span', 'hud-score__time', clock);
  const limitEl = h('span', 'hud-score__limit', clock);
  const foe = side(el, 'foe', 'is-hostile');

  const setTime = textCell(timeEl, '');
  const setLimit = textCell(limitEl, '');
  const setOpen = flag(clock, 'is-open');
  const setTone = variant(clock);
  const setFfa = flag(el, 'is-ffa');
  const setPractice = flag(el, 'is-practice');
  const tick = pulse(timeEl, TICK, { duration: 320 });

  let mode = '';
  let limit = 0;
  let team = -1;
  /** FFA: the best other player, refreshed when scores change. */
  const rival = { id: 0, kills: 0 };
  let scoresDirty = true;
  /** The whole seconds on the clock last frame: a coloured clock pulses once per second shown. */
  let lastShown = -1;

  hud.on(EV.SCORE_CHANGED, () => {
    scoresDirty = true;
  });
  hud.on(EV.ROOM_STATE, () => {
    scoresDirty = true;
  });

  function show(sideCell, value, announce) {
    if (value !== sideCell.value) {
      if (announce && value > sideCell.value) {
        sideCell.bump.play();
        sideCell.flash.play();
      }
      sideCell.value = value;
    }
    sideCell.setNum(value);
    sideCell.setFill(limit > 0 ? value / limit : 0);
  }

  function lead(ownValue, foeValue) {
    const who = leaderOf(ownValue, foeValue);
    own.setLeader(who === 1);
    foe.setLeader(who === -1);
  }

  function refreshRival(game, localId) {
    const rows = game.getScores();
    let best = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.id === localId) continue;
      if (!best || r.kills > best.kills) best = r;
    }
    rival.id = best ? best.id : 0;
    rival.kills = best ? best.kills : 0;
  }

  return {
    update(S) {
      const game = S.game;
      const practice = hud.ctx.params?.offline === true;
      const match = game.getMatch();
      if (!match) return;
      const fresh = match.mode !== mode || match.scoreLimit !== limit || S.team !== team;
      if (fresh) {
        mode = match.mode;
        limit = match.scoreLimit;
        team = S.team;
        scoresDirty = true;
        // The practice range (an offline session) is not a race to a score.
        setLimit(practice ? 'Practice range' : `First to ${limit}`);
        setFfa(mode === 'ffa');
        setPractice(practice);
      }
      if (practice) {
        // No sides to compare: the targets dropped so far (the opposing side is hidden).
        if (scoresDirty) {
          scoresDirty = false;
          const mine = game.getScore(S.localId);
          own.setLabel('Targets down');
          own.value = mine ? mine.kills : 0;
          own.setNum(own.value);
          lead(0, 0);
        }
      } else if (mode === 'ffa') {
        if (scoresDirty) {
          scoresDirty = false;
          refreshRival(game, S.localId);
          const mine = game.getScore(S.localId);
          const kills = mine ? mine.kills : 0;
          const best = rival.id === 0 ? game.getTeamScores()[0] : rival.kills;
          own.setLabel('You');
          // The other box is whoever is in front of the rest: the leader, unless that is you.
          foe.setLabel(kills > best ? 'Runner-up' : 'Leader');
          show(own, kills, !fresh);
          show(foe, best, !fresh);
          lead(kills, best);
        }
      } else {
        const scores = game.getTeamScores();
        const ownIndex = S.team === TEAM.BRAVO ? 1 : 0;
        if (fresh) {
          own.setLabel(TEAM_NAMES[ownIndex + 1]);
          foe.setLabel(TEAM_NAMES[2 - ownIndex]);
        }
        show(own, scores[ownIndex], !fresh);
        show(foe, scores[1 - ownIndex], !fresh);
        lead(scores[ownIndex], scores[1 - ownIndex]);
      }

      const left = game.getPhaseTimeLeft();
      // An open-ended phase (waiting for players, offline play) has no clock to run down.
      const open = !(left > 0);
      setOpen(open);
      if (!open) setTime(clockStr(left));
      const tone = S.phase === PHASE.LIVE && !open ? clockTone(left) : CLOCK_TONE.NORMAL;
      setTone(TONE_CLASS[tone]);
      if (tone !== CLOCK_TONE.NORMAL) {
        const shown = Math.ceil(left / 1000);
        if (shown !== lastShown) {
          lastShown = shown;
          tick.play();
        }
      } else {
        lastShown = -1;
      }
    },
    reset() {
      mode = '';
      scoresDirty = true;
      own.value = 0;
      foe.value = 0;
      lastShown = -1;
    },
  };
}
