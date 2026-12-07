// One in the Chamber: a free-for-all where every operator carries exactly one round in the
// chamber.
//
// Every operator is armed with the P9, the game's semi-automatic pistol, and the pistol's magazine
// holds one round - the round in the chamber. There is no knife and no grenade: the spawn clears
// both counts, the mode takes the quick melee away as well (it is a knife swing from any weapon),
// and the slot the client may ask for is clamped to the pistol.
//
// A kill banks ONE round for the killer. The bank is the reserve: the HUD reads mag/reserve, so an
// operator with one round chambered and three banked reads "1 / 3". To use a banked round the
// operator must RELOAD, and a reload chambers exactly ONE round - never the whole bank - because
// the mode holds the reserve down to a single round for as long as the reload runs.
//
// The chamber is a single-shot chamber: the round in it is spent when it is fired, and a reload is
// its only refill - so a reload has a price, the round that was in the chamber is thrown away to
// make room for the new one. Reloading with a round still chambered therefore ends with the same
// pistol and one round fewer, and an operator who has spent its last round has nothing left to
// reload with (the free round comes back with the next life). That is the mode: one shot, and
// every shot is a round somebody had to earn.
//
// The score of the mode is the kills. The first operator to the kill limit wins the match; on the
// clock the operator with the most kills takes it, and a level score is a draw.
//
// The rounds an operator owns live on the MatchPlayer: chamberRounds is the total (the round in
// the chamber included) and chamberAmmo is the magazine the mode last saw. The MatchPlayer is the
// server's, not the sim's, so the mode may keep its own bookkeeping on it.

import { TEAM, PHASE, RELOAD, EQUIP_PHASE, EQUIP_KIND } from '../../shared/constants.js';
import { WEAPONS } from '../../shared/weapons.js';

/** The mode's weapon: the P9, the game's semi-automatic pistol. */
const CHAMBER_WEAPON = 'p9';
/** The pistol's draw time: the switch timer a spawn starts with. */
const DRAW_TIME = WEAPONS[CHAMBER_WEAPON].drawTime;

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by leader (called by getWinner and by onRosterChange): read it, never keep it. */
const _lead = { best: null, tie: false };

/** The operator with the most kills, and whether somebody else has as many. */
function leader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    if (!best || p.score.kills > best.score.kills) {
      best = p;
      tie = false;
    } else if (p.score.kills === best.score.kills) {
      tie = true;
    }
  }
  _lead.best = best;
  _lead.tie = tie;
  return _lead;
}

export const chamber = {
  id: 'chamber',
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

  /**
   * Arm the operator for a new life: the P9 in both gun slots, one round in the chamber, the rest
   * of the bank in the reserve, no knife and no grenades, and no weapon action carried over.
   *
   * The bank survives the death. An operator who owns nothing at all gets one free round, so
   * nobody is ever left without a way to score.
   * @param {any} player a MatchPlayer
   */
  armSpawn(player) {
    const s = player.state;
    const owned = player.chamberRounds > 0 ? player.chamberRounds : 1;
    player.chamberRounds = owned;
    // The magazine the mode last saw: the chamber holds one round from here.
    player.chamberAmmo = 1;
    s.weapons[0] = CHAMBER_WEAPON;
    s.weapons[1] = CHAMBER_WEAPON;
    s.slot = 0;
    s.nextSlot = -1;
    s.switchTimer = DRAW_TIME;
    s.ammo[0] = 1;
    s.ammo[1] = 1;
    s.reserve[0] = owned - 1;
    s.reserve[1] = owned - 1;
    s.tacticalCount = 0;
    s.lethalCount = 0;
    s.reloadPhase = RELOAD.NONE;
    s.reloadTimer = 0;
    s.reloadEmpty = false;
    s.reloadInserted = false;
    s.equipPhase = EQUIP_PHASE.NONE;
    s.equipKind = EQUIP_KIND.NONE;
    s.equipTimer = 0;
    s.cookTimer = 0;
    s.meleeTimer = 0;
    s.meleeBuffer = 0;
    s.fireCooldown = 0;
    s.fireBuffer = 0;
    s.cycleTimer = 0;
    s.bloom = 0;
    s.burstShots = 0;
    s.burstTimer = 0;
    s.adsProgress = 0;
    s.aiming = false;
  },

  /**
   * The only slot this mode allows: the pistol. The second gun and the knife are out of the
   * operator's reach, whatever the client asks for.
   * @param {any} player a MatchPlayer
   * @returns {number} the slot the operator may not leave
   */
  clampSlot(player) {
    return 0;
  },

  /**
   * A kill banks one round for the killer: the round is not in the chamber, it is in the reserve,
   * and the HUD reads it as such. The victim's bank is untouched - what they banked is theirs when
   * they come back. A suicide banks nothing.
   * @param {import('../match.js').Match} match
   * @param {any} killer @param {any} victim MatchPlayers
   * @param {string} [cause]
   */
  onKill(match, killer, victim, cause) {
    if (killer && killer !== victim && killer.score.kills > match.teamScores[0]) match.teamScores[0] = killer.score.kills;
    if (!killer || killer === victim) return;
    killer.chamberRounds = (killer.chamberRounds > 0 ? killer.chamberRounds : 0) + 1;
  },

  /** The leader may have left: the header score follows whoever leads now. */
  onRosterChange(match) {
    const { best } = leader(match);
    match.teamScores[0] = best ? best.score.kills : 0;
  },

  /**
   * The score of the mode: the kills.
   * @param {any} player a MatchPlayer
   */
  scoreOf(player) {
    return player.score.kills;
  },

  /**
   * The number the match's score limit counts for this operator: the kills, as the score.
   * @param {any} player a MatchPlayer
   */
  progressOf(player) {
    return player.score.kills;
  },

  /**
   * The mode's tick: the round bookkeeping of every operator with a body.
   *
   * THE ONE-ROUND RELOAD CLAMP. The sim moves `min(reserve, magSize - ammo)` rounds into the
   * magazine when a reload comes to its ammunition, and the P9's magazine holds fifteen: a reserve
   * of three would chamber three rounds at once, which is not this mode. So the mode holds the
   * reserve down to a single round for as long as a reload is running, and the sim - which runs
   * before this step (server/match.js steps the players, then the mode) and never more than three
   * times a tick - can only reach the ammunition a whole second later, so the clamp is always in
   * place before the round moves. When the reload is over the reserve goes back to the true bank.
   *
   * The magazine never holds more than one round: the round that was in the chamber is thrown away
   * to make room for the one the reload chambers, which is what a single-shot chamber does, and
   * the owned total follows it down.
   *
   * @param {import('../match.js').Match} match
   */
  step(match) {
    for (const p of match.players.values()) {
      if (!p.hasEntity) continue;
      const s = p.state;
      // The pistol is the only weapon: a loadout change in the spawn's swap window would put the
      // operator's lobby gun back in their hands, and the mode takes it away again.
      if (s.weapons[0] !== CHAMBER_WEAPON || s.weapons[1] !== CHAMBER_WEAPON) {
        s.weapons[0] = CHAMBER_WEAPON;
        s.weapons[1] = CHAMBER_WEAPON;
      }
      if (s.slot !== 0) {
        s.slot = 0;
        s.nextSlot = -1;
        s.switchTimer = DRAW_TIME;
      }
      const slot = 0;
      let owned = p.chamberRounds > 0 ? p.chamberRounds : 0;
      const prev = p.chamberAmmo > 0 ? p.chamberAmmo : 0;
      let ammo = s.ammo[slot];
      if (ammo > prev + 1) {
        // The magazine grew by more than one round. No reload in this mode can do that (the reserve
        // is held at one round for the length of a reload), so the body was re-equipped from
        // outside - a loadout change - and those rounds are not the operator's: they go, and the
        // bank is not touched.
        ammo = 1;
      } else if (ammo > prev) {
        // The magazine grew by one round: the reload put in the round it was allowed to chamber.
        // When the chamber already held a round, that round is thrown away to make room for the
        // new one - one round in the chamber, never two - and the owned total follows it down.
        if (prev > 0) owned -= 1;
      } else if (ammo < prev) {
        // The magazine went down: the operator fired, and the round that was in the chamber is spent.
        owned -= prev - ammo;
      }
      if (ammo > 1) ammo = 1;
      s.ammo[slot] = ammo;
      p.chamberAmmo = ammo;
      // No knife and no grenades: the quick melee is a knife swing from any weapon and it kills at
      // a touch, so the mode takes it away in the tick it starts - long before it could strike.
      s.tacticalCount = 0;
      s.lethalCount = 0;
      if (s.meleeTimer > 0) {
        s.meleeTimer = 0;
        s.meleeBuffer = 0;
      }
      // The bank the HUD reads: the owned total less the round in the chamber. While a reload runs
      // the reserve holds a single round - the round the reload may chamber, and the only one it
      // may chamber - and it goes back to the true bank the tick the reload is over.
      if (s.reloadPhase !== RELOAD.NONE) {
        s.reserve[slot] = 1;
      } else {
        const bank = owned - s.ammo[slot];
        s.reserve[slot] = bank > 0 ? bank : 0;
      }
      p.chamberRounds = owned;
    }
  },

  /**
   * The kill limit, or the clock: the operator with the most kills takes it; a level score, or a
   * match nobody scored in, is a draw.
   * @param {import('../match.js').Match} match
   */
  getWinner(match) {
    const { best, tie } = leader(match);
    const top = best ? best.score.kills : 0;
    const byScore = top >= match.settings.scoreLimit;
    const byTime = match.phase === PHASE.LIVE && match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt;
    const done = byScore || byTime;
    const draw = done && (tie || top === 0);
    _winner.done = done;
    _winner.reason = byScore ? 'score' : 'time';
    _winner.draw = draw;
    _winner.winnerTeam = TEAM.NONE;
    _winner.winnerId = done && !draw && best ? best.id : 0;
    return _winner;
  },
};
