// Score header: own side on the left, the opposition on the right, the match
// clock between them. Team Deathmatch shows the two team scores; Free-For-All
// shows the local player's kills against the best other player. Colours follow
// the relationship (friendly blue, hostile red), never the team.

import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, PHASE, isRoundMode } from '../../../../shared/constants.js';
import { GUN_GAME_LENGTH, gunGameLine, rungOfWeapon } from '../../../../shared/gungame.js';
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
  const setGunGame = flag(el, 'is-gungame');
  const setPractice = flag(el, 'is-practice');
  const tick = pulse(timeEl, [{ transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 200 });

  let mode = '';
  let limit = 0;
  let team = -1;
  /** FFA: the best other player, refreshed when scores change. */
  let rival = { id: 0, kills: 0, score: 0, name: '' };
  let scoresDirty = true;
  let finalUntil = 0;
  /** Rung last told by a `rung` event, used while the local player is dead (the corpse still holds the old gun). */
  let told = 0;
  let toldId = 0;
  /** `gunGameLine` for the rung last drawn, so a steady rung allocates nothing. */
  let lineRung = 0;
  let lineText = '';

  hud.on(EV.SCORE_CHANGED, () => {
    scoresDirty = true;
  });
  hud.on(EV.GUN_RUNG, (p) => {
    if (!p || (p.playerId | 0) !== hud.ctx.game.getLocalId()) return;
    toldId = p.playerId | 0;
    told = p.rung | 0;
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

  /**
   * The best other player, by the number that counts in this mode: kills in FFA and Gun Game, the
   * rounds won in Last Standing (its score column).
   */
  function refreshRival(game, localId, key = 'kills') {
    const rows = game.getScores();
    let best = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.id === localId) continue;
      if (!best || r[key] > best[key]) best = r;
    }
    rival.id = best ? best.id : 0;
    rival.kills = best ? best.kills : 0;
    rival.score = best ? best.score : 0;
    rival.name = best ? game.getPlayerName(best.id) : '';
  }

  function shownRung(S) {
    if (!S.alive && toldId === S.localId && told > 0) return told;
    if (S.knife) return GUN_GAME_LENGTH;
    const fromGun = S.def ? rungOfWeapon(S.def.id) : 0;
    if (fromGun) return fromGun;
    if (toldId === S.localId && told > 0) return told;
    return 1;
  }

  /** The rung line, rebuilt only when the rung changes. */
  function limitLine(S) {
    const rung = shownRung(S);
    if (rung !== lineRung) {
      lineRung = rung;
      lineText = gunGameLine(rung);
    }
    return lineText;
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
        // The limit counts the rounds won in the modes played in rounds (6.8); in the others it counts
        // the kills (One in the Chamber), and Gun Game has a line of its own (the rung and the next gun).
        setLimit(practice ? 'Practice range' : mode === 'gungame' ? limitLine(S) : isRoundMode(mode) ? `First to ${limit} rounds` : `First to ${limit} kills`);
        setFfa(mode === 'ffa' || mode === 'gungame' || mode === 'laststanding' || mode === 'chamber');
        setGunGame(mode === 'gungame');
        setPractice(practice);
      }
      if (!practice && mode === 'gungame') setLimit(limitLine(S));
      if (practice) {
        // No sides to compare: the targets dropped so far (the opposing side is hidden).
        if (scoresDirty) {
          scoresDirty = false;
          const mine = game.getScore(S.localId);
          own.setLabel('Targets down');
          own.value = mine ? mine.kills : 0;
          own.setNum(own.value);
        }
      } else if (mode === 'ffa' || mode === 'gungame') {
        if (scoresDirty) {
          scoresDirty = false;
          // FFA is played in rounds (6.8): the number that counts is the rounds won (the mode's score).
          // Gun Game is a ladder to the knife: its number is the kills.
          const byRounds = isRoundMode(mode);
          refreshRival(game, S.localId, byRounds ? 'score' : 'kills');
          const mine = game.getScore(S.localId);
          const value = mine ? (byRounds ? mine.score : mine.kills) : 0;
          own.setLabel('You');
          foe.setLabel(rival.id === 0 ? 'Leader' : rival.name || 'Leader');
          show(own, value, !fresh);
          show(foe, rival.id === 0 ? game.getTeamScores()[0] : byRounds ? rival.score : rival.kills, !fresh);
        }
      } else if (mode === 'laststanding') {
        // Last Standing counts rounds, not kills: the score column of the board is the rounds won.
        if (scoresDirty) {
          scoresDirty = false;
          refreshRival(game, S.localId, 'score');
          const mine = game.getScore(S.localId);
          const rounds = mine ? mine.score : 0;
          own.setLabel('You');
          foe.setLabel(rival.id === 0 ? 'Leader' : rival.name || 'Leader');
          show(own, rounds, !fresh);
          show(foe, rival.id === 0 ? game.getTeamScores()[0] : rival.score, !fresh);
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
      setRound(S.phase === PHASE.LIVE && round > 0 ? `ROUND ${round}` : '');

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
      told = 0;
      toldId = 0;
      lineRung = 0;
      lineText = '';
    },
  };
}
