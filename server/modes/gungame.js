// Gun Game: a free-for-all on a fixed weapon ladder. teamScores[0] carries the
// leader's kill count (the wire's scoreAlpha), as in FFA. The rung lives on the
// MatchPlayer; a knife kill on the knife rung sets gunWin, which the next tick ends on.

import { TEAM, PHASE } from '../../shared/constants.js';
import { GUN_GAME_LENGTH, equipGunGame, gunGameSlot } from '../../shared/gungame.js';

const _lead = { best: null, tie: false };
/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

/** Highest rung, then most kills. `tie` when another player matches both. */
function leader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    const pr = p.rung || 1;
    const pk = p.score.kills;
    if (!best) {
      best = p;
      tie = false;
      continue;
    }
    const br = best.rung || 1;
    const bk = best.score.kills;
    if (pr > br || (pr === br && pk > bk)) {
      best = p;
      tie = false;
    } else if (pr === br && pk === bk) {
      tie = true;
    }
  }
  _lead.best = best;
  _lead.tie = tie;
  return _lead;
}

export const gungame = {
  id: 'gungame',
  hasTeams: false,

  assignTeam() {
    return TEAM.NONE;
  },

  /** @param {{id:number}} a @param {{id:number}} b two PlayerStates */
  isEnemy(a, b) {
    return a.id !== b.id;
  },

  spawnList(mapDef) {
    return mapDef.spawns.ffa;
  },

  /** Force the ladder weapon after the normal spawn reset. @param {any} player MatchPlayer */
  armSpawn(player) {
    equipGunGame(player.state, player.rung || 1);
  },

  /** The only slot this rung allows. A client request for another gun is ignored. @param {any} player */
  clampSlot(player) {
    return gunGameSlot(player.rung || 1);
  },

  /**
   * A kill promotes the killer. A knife kill also demotes the victim, never below rung 1.
   * A knife kill while already on the knife wins; any other cause does not. The rung does not go past the ladder.
   * @param {import('../match.js').Match} match
   * @param {any} killer @param {any} victim MatchPlayers
   * @param {string} [cause]
   */
  onKill(match, killer, victim, cause) {
    if (killer && killer !== victim && killer.score.kills > match.teamScores[0]) match.teamScores[0] = killer.score.kills;
    if (!killer || killer === victim) return;
    if ((killer.rung || 1) >= GUN_GAME_LENGTH) {
      // Only the knife wins. A frag or a gun on the last rung leaves the match live.
      if (cause === 'knife') {
        killer.gunWin = true;
        if (!match.gunWinnerId) match.gunWinnerId = killer.id;
      }
    } else {
      killer.rung = (killer.rung || 1) + 1;
      if (killer.state.alive) equipGunGame(killer.state, killer.rung);
      match.emit({ type: 'rung', id: killer.id, rung: killer.rung, up: true });
    }
    if (cause === 'knife' && victim) {
      const rung = victim.rung || 1;
      if (rung > 1) {
        victim.rung = rung - 1;
        match.emit({ type: 'rung', id: victim.id, rung: victim.rung, up: false });
      }
    }
  },

  /** The kill leader may have left: the header score follows whoever leads now. */
  onRosterChange(match) {
    let top = 0;
    for (const p of match.players.values()) if (p.score.kills > top) top = p.score.kills;
    match.teamScores[0] = top;
  },

  /**
   * A knife-rung kill ends it (reason 'score'). Otherwise the clock: highest rung,
   * then kills. A shared rung and kill count, or nobody off rung 1, is a draw.
   * The score limit does not end the match.
   */
  getWinner(match) {
    const byKnife = !!match.gunWinnerId;
    const byTime = match.phase === PHASE.LIVE && match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt;
    const done = byKnife || byTime;
    let draw = false;
    let winnerId = 0;
    if (done && byKnife) {
      winnerId = match.gunWinnerId;
    } else if (done) {
      const { best, tie } = leader(match);
      const stuck = !best || ((best.rung || 1) <= 1 && best.score.kills === 0);
      draw = tie || stuck;
      winnerId = !draw && best ? best.id : 0;
    }
    _winner.done = done;
    _winner.reason = byKnife ? 'score' : 'time';
    _winner.draw = draw;
    _winner.winnerTeam = TEAM.NONE;
    _winner.winnerId = done && !draw ? winnerId : 0;
    return _winner;
  },
};
