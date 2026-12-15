// The outcome moment (CONTRACT 7.5 "The outcome moment"): the card every player sees when the match
// ends, over the frozen battlefield. Pure: no DOM, no ctx, no bus.
//
// The card says three things: the outcome's word (VICTORY, DEFEAT or DRAW), the match's score (the
// same line the Debrief shows) and the match's best (its MVP). The score line is the Debrief's own
// (ui/shell/model.js debriefScore): a test holds the two against each other, so the card and the
// Debrief never disagree.

import { TEAM, TEAM_NAMES, isTeamMode } from '../../../shared/constants.js';

/** The moment's own clock (seconds). */
export const FINALE = Object.freeze({
  /** The card is up this long. */
  BEAT: 2.6,
  /** The picture fades to black over the last OUTRO seconds of it. */
  OUTRO: 0.5,
  /** The most wall-clock time it may take: a machine that cannot keep up goes to the Debrief at once. */
  MAX_WALL: 5,
});

/** The card's label, above the outcome's word. */
export const CARD_LABEL = 'Match Complete';

/** The camera's drift over the battlefield, metres a second (a slow crane, not the menu's lap). */
export const FINALE_DRIFT = 2.2;

/** 1st, 2nd, 3rd, 4th... (the Debrief's own: ui/shell/model.js ordinal). */
export function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

/** The match's score, as the Debrief shows it: the teams' score, else your place in the field. */
export function scoreLine(result, you) {
  if (!result) return '';
  if (isTeamMode(result.mode)) {
    const scores = result.teamScores || [0, 0];
    return `${TEAM_NAMES[TEAM.ALPHA]} ${scores[0]} — ${scores[1]} ${TEAM_NAMES[TEAM.BRAVO]}`;
  }
  const rows = (result.rows || []).slice().sort((a, b) => b.score - a.score || b.kills - a.kills);
  const at = rows.findIndex((r) => r.id === you);
  return at >= 0 ? `${ordinal(at + 1)} of ${rows.length}` : '';
}

/** The match's best: its MVP and the kills he made. */
export function mvpLine(result) {
  const rows = result?.rows || [];
  if (!rows.length) return '';
  const mvp = rows.find((r) => r.id === result.mvpId) || rows[0];
  if (!mvp || !mvp.name) return '';
  return `MVP · ${mvp.name} · ${mvp.kills} ${mvp.kills === 1 ? 'KILL' : 'KILLS'}`;
}

/** The survival figures shared by the outcome card and Debrief. */
export function survivalScore(z) {
  if (!z) return { wave: '', stats: '' };
  const mins = Math.floor(z.survivalMs / 60000);
  const secs = Math.floor(z.survivalMs / 1000) % 60;
  return {
    wave: `WAVE REACHED ${z.waveReached}`,
    stats: `SURVIVED ${mins}:${String(secs).padStart(2, '0')} · ${z.eliminated} ELIMINATED`,
  };
}

/** The card's three lines: its label, the score and the MVP. */
export function outcomeCard(result, you) {
  if (result?.mode === 'zombies') {
    const { wave, stats } = survivalScore(result.zombies);
    return { label: CARD_LABEL, name: wave, words: stats };
  }
  return { label: CARD_LABEL, name: scoreLine(result, you), words: mvpLine(result) };
}
