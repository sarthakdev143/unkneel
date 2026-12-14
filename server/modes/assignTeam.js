import { TEAM } from '../../shared/constants.js';

/** Population, then the losing side, then human balance; only a full tie is tossed. */
export function assignTeam(room, player) {
  let a = 0;
  let b = 0;
  let humansA = 0;
  let humansB = 0;
  for (const p of room.players.values()) {
    if (p === player || p.onSummary) continue;
    if (p.team === TEAM.ALPHA) {
      a++;
      if (!p.isBot) humansA++;
    } else if (p.team === TEAM.BRAVO) {
      b++;
      if (!p.isBot) humansB++;
    }
  }
  if (a !== b) return b < a ? TEAM.BRAVO : TEAM.ALPHA;
  const scores = room.match && !room.match.ended ? room.match.teamScores : null;
  if (scores && scores[0] !== scores[1]) return scores[1] < scores[0] ? TEAM.BRAVO : TEAM.ALPHA;
  if (!player.isBot && humansA !== humansB) return humansB < humansA ? TEAM.BRAVO : TEAM.ALPHA;
  return room.manager.random() < 0.5 ? TEAM.ALPHA : TEAM.BRAVO;
}
