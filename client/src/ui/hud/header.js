// Score header: own side on the left, the opposition on the right, the match
// clock between them. The team modes (Classic, Demolition, Stronghold) show the
// two team scores; Deathmatch shows the local player's kills against the best
// other player. Colours follow the relationship (friendly blue, hostile red),
// never the team.

import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, PHASE, isRoundMode, isTeamMode } from '../../../../shared/constants.js';
import { goalLine } from '../modeGoal.js';
import { h, textCell, intCell, flag, scaleCell, pulse, clockStr } from './util.js';

const BUMP = [{ transform: 'scale(1.28)' }, { transform: 'scale(1)' }];

function side(parent, modifier, tone) {
  const el = h('div', `hud-score__side hud-score__side--${modifier} ${tone}`, parent);
  const label = h('span', 'hud-score__label', el);
  const num = h('span', 'hud-score__num', el);
  const bar = h('div', 'hud-bar hud-score__bar', el);
  const fill = h('i', null, bar);
  return {
    setLabel: textCell(label),
    setNum: intCell(num, 0),
    setFill: scaleCell(fill),
    bump: pulse(num, BUMP, { duration: 220 }),
    value: 0,
  };
}

export function createHeader(hud) {
  const el = h('div', 'hud-score hud-plate', hud.top);
  const own = side(el, 'own', 'is-friendly');
  const clock = h('div', 'hud-score__clock', el);
  // The clock's row: the round in play (6.8) beside the clock. In a mode that is not played in
  // rounds there is no round, and the row is the clock alone.
  const clockRow = h('div', 'hud-score__clockrow', clock);
  const roundEl = h('span', 'hud-score__round', clockRow);
  const timeEl = h('span', 'hud-score__time', clockRow);
  const limitEl = h('span', 'hud-score__limit', clock);
  const foe = side(el, 'foe', 'is-hostile');

  const setTime = textCell(timeEl, '');
  const setRound = textCell(roundEl, '');
  const setLimit = textCell(limitEl, '');
  const setOpen = flag(clock, 'is-open');
  const setFinal = flag(clock, 'is-final');
  const setFfa = flag(el, 'is-ffa');
  const setPractice = flag(el, 'is-practice');
  const tick = pulse(timeEl, [{ transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 200 });

  let mode = '';
  let limit = 0;
  let team = -1;
  /** Deathmatch: the best other player, refreshed when scores change. */
  let rival = { id: 0, kills: 0, name: '' };
  let scoresDirty = true;
  let finalUntil = 0;

  hud.on(EV.SCORE_CHANGED, () => {
    scoresDirty = true;
  });
  hud.on(EV.ROOM_STATE, () => {
    scoresDirty = true;
  });
  hud.on(EV.COUNTDOWN, (p) => {
    if (!p.final) return;
    finalUntil = hud.now() + 1500;
    tick.play();
  });

  function show(sideCell, value, announce) {
    if (value !== sideCell.value) {
      if (announce && value > sideCell.value) sideCell.bump.play();
      sideCell.value = value;
    }
    sideCell.setNum(value);
    sideCell.setFill(limit > 0 ? value / limit : 0);
  }

  /** The best other player, by kills (Deathmatch, 6.4: the leader's kills are the score). */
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
    rival.name = best ? game.getPlayerName(best.id) : '';
  }

  return {
    update(S) {
      const game = S.game;
      // Training (an offline session, read each frame; reset() makes the next match's first frame fresh).
      const practice = !!hud.ctx.session?.offline;
      const match = game.getMatch();
      if (!match) return;
      const fresh = match.mode !== mode || match.scoreLimit !== limit || S.team !== team;
      if (fresh) {
        mode = match.mode;
        limit = match.scoreLimit;
        team = S.team;
        scoresDirty = true;
        // The practice range (an offline session) is not a race to a score.
        // The limit counts what the mode's score counts: the kills, the rounds won (6.8) or the points held.
        setLimit(practice ? 'Practice range' : goalLine(mode, limit));
        setFfa(!isTeamMode(mode));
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
        }
      } else if (!isTeamMode(mode)) {
        // Deathmatch (6.4): no sides. The player's own kills against the best other player's.
        if (scoresDirty) {
          scoresDirty = false;
          refreshRival(game, S.localId);
          const mine = game.getScore(S.localId);
          own.setLabel('You');
          foe.setLabel(rival.id === 0 ? 'Leader' : rival.name || 'Leader');
          show(own, mine ? mine.kills : 0, !fresh);
          show(foe, rival.kills, !fresh);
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
      }

      // The round in play (6.8): the number beside the clock, and nothing at all in a mode that is
      // not played in rounds. The break between the rounds is the round's own business (the block
      // under the crosshair names the round that is coming), so the header names a round while one
      // is being fought.
      const round = game.getRound();
      // The round layer (6.8): only the mode played in rounds has one.
      setRound(isRoundMode(mode) && S.phase === PHASE.LIVE && round > 0 ? `ROUND ${round}` : '');

      const left = game.getPhaseTimeLeft();
      // An open-ended phase (waiting for players, offline play) has no clock to run down.
      const open = !(left > 0);
      setOpen(open);
      if (!open) setTime(clockStr(left));
      setFinal(S.phase === PHASE.LIVE && !open && (left <= 10000 || S.now < finalUntil));
    },
    reset() {
      mode = '';
      scoresDirty = true;
      own.value = 0;
      foe.value = 0;
    },
  };
}
