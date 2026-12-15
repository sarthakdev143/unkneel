// Teammate revive (CONTRACT 6.4 Revive, PROTOCOL 34): the server's half of going down and being
// stood back up by a teammate. Only a mode with `revive` (Classic, Demolition, Stronghold)
// reaches this file, through combat.js applyDamage and the tick's revives step. The server
// decides everything; the shared sim only reads PlayerState.downed (the kneel, the sidearm,
// rule 2a of 5.4). This is NOT the old RISE self-rise: eliminating an enemy from the knees
// changes nothing, and only a same-team teammate's channel revives, once per life.
//
// - Lethal damage from a gun body/limb hit, or a blast (frag, prop), drops the victim instead
//   of eliminating it. A lethal headshot, the knife, a fall, the kill plane and the bomb's own
//   detonation eliminate at once, as does a second lethal after a revive. There is NO grace:
//   a downed player can be finished immediately, and any headshot finishes it.
// - On the knees the health is DOWNED_HEALTH: damage past it finishes. After DOWNED_BLEED_MS
//   it bleeds out, credited to whoever dropped it (a self-inflicted drop bleeds out as a suicide).
// - A living same-team non-downed teammate within REVIVE_RADIUS_M on the same floor channels
//   REVIVE_MS (the defuse's semantics: progress pauses out of radius and survives its owner,
//   the owner is sticky until death/leave/downed, progress dies with the victim). A revive
//   stands the player up at REVIVED_HEALTH with no spawn protection and the damage log cleared.
// - A downed player who leaves the match bleeds out on the spot (Match.removePlayer).

import { PHASE, TICK_MS, ZONE, DOWNED_HEALTH, DOWNED_BLEED_MS, DOWNED_HULL, MOVE, REVIVE_MS, REVIVE_RADIUS_M, REVIVED_HEALTH } from '../shared/constants.js';
import { downPlayerState, undownPlayerState } from '../shared/playerState.js';
import { killPlayer, clearDamageLog } from './scoring.js';
import { SAME_FLOOR_TOLERANCE } from './bomb.js';
import { tickChallenges } from './accounts/live.js';
import { XP } from './accounts/rules.js';

/**
 * Does lethal damage drop this victim rather than eliminate it?
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer, before the damage settled
 * @param {string} cause a CAUSE_IDS id @param {number} zone ZONE.*
 * @returns {boolean}
 */
export function dropsOnLethal(match, victim, cause, zone) {
  if (!match.mode.revive) return false;
  const s = victim.state;
  if (s.downed) return false;
  // Graveyard revives are unlimited across waves; every PvP mode stays once per life.
  if (victim.revivedThisLife && match.mode.id !== 'zombies') return false;
  if (cause === 'fall' || cause === 'world' || cause === 'knife' || cause === 'bomb') return false;
  return zone !== ZONE.HEAD;
}

/**
 * Lethal damage dropped `victim` (applyDamage, after its `hit`).
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer
 * @param {number} byId who dropped it (its own id for its own grenade)
 * @param {string} cause @param {number} sx source of the damage @param {number} sy @param {number} sz
 */
export function dropPlayer(match, victim, byId, cause, sx, sy, sz) {
  // Graveyard Overkill: the downed crawl fights with the stowed sidearm, both triples kept.
  const sv = victim.survival;
  if (sv) {
    if (sv.gunBId) {
      sv.primaryBSave = { id: victim.state.weapons[1], ammo: victim.state.ammo[1], reserve: victim.state.reserve[1] };
      if (sv.sidearmSave) {
        victim.state.weapons[1] = sv.sidearmSave.id;
        victim.state.ammo[1] = sv.sidearmSave.ammo;
        victim.state.reserve[1] = sv.sidearmSave.reserve;
      }
    }
    if (victim.state.weapons[0] === 'hydra') sv.hydraAmmo = { ammo: victim.state.ammo[0], reserve: victim.state.reserve[0] };
  }
  downPlayerState(victim.state, DOWNED_HEALTH);
  victim.bleedAt = match.time + DOWNED_BLEED_MS;
  victim.downBy = byId;
  victim.downCause = cause;
  victim.downSx = sx;
  victim.downSy = sy;
  victim.downSz = sz;
  victim.reviveBy = 0;
  victim.reviveMs = 0;
  victim.reviveBlocked = false;
  match.emit({ type: 'down', id: victim.id, by: byId, bleedEndsAt: victim.bleedAt });
}

/**
 * A downed player is eliminated: finished by `attackerId` (an enemy's shot, blast or knife),
 * or, with no enemy's hand in it (the bleed-out, a fall, the kill plane, its own grenade),
 * credited to whoever dropped it.
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer
 * @param {number} attackerId 0 = the world (or the bleed-out) @param {string} cause
 * @param {boolean} headshot @param {number} sx @param {number} sy @param {number} sz
 */
export function finishDowned(match, victim, attackerId, cause, headshot, sx, sy, sz) {
  const enemyHand = attackerId !== 0 && attackerId !== victim.id;
  const creditId = enemyHand ? attackerId : victim.downBy;
  const downCause = victim.downCause;
  const dsx = victim.downSx;
  const dsy = victim.downSy;
  const dsz = victim.downSz;
  victim.bleedAt = 0;
  victim.downBy = 0;
  victim.reviveBy = 0;
  victim.reviveMs = 0;
  killPlayer(match, victim, creditId, enemyHand ? cause : downCause, enemyHand && headshot, enemyHand ? sx : dsx, enemyHand ? sy : dsy, enemyHand ? sz : dsz);
}

/**
 * The channel completed: back on the feet at REVIVED_HEALTH, primary in the hands, no spawn
 * protection, the damage dealt before the drop forgotten, once per life from here.
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer @param {any} reviver MatchPlayer
 */
export function revivePlayer(match, victim, reviver) {
  const sv = victim.survival;
  if (sv && sv.gunBId && sv.primaryBSave) {
    sv.sidearmSave = { id: victim.state.weapons[1], ammo: victim.state.ammo[1], reserve: victim.state.reserve[1] };
    victim.state.weapons[1] = sv.primaryBSave.id;
    victim.state.ammo[1] = sv.primaryBSave.ammo;
    victim.state.reserve[1] = sv.primaryBSave.reserve;
  }
  if (sv && victim.state.weapons[0] === 'hydra') sv.hydraAmmo = { ammo: victim.state.ammo[0], reserve: victim.state.reserve[0] };
  undownPlayerState(victim.state, REVIVED_HEALTH);
  victim.revivedThisLife = match.mode.id !== 'zombies';
  victim.bleedAt = 0;
  victim.downBy = 0;
  victim.reviveBy = 0;
  victim.reviveMs = 0;
  victim.reviveBlocked = false;
  clearDamageLog(victim);
  reviver.revives = (reviver.revives || 0) + 1;
  reviver.reviveXp = (reviver.reviveXp || 0) + XP.REVIVE;
  match.emit({ type: 'revived', id: victim.id, by: reviver.id });
  match.mode.onRevive?.(match, reviver, victim);
  // A revive moves the live level (6.7): its tick, as a kill's (accounts/live.js).
  tickChallenges(match, reviver);
}

/** Can `p` channel `victim`'s revive (alive, standing, same team, not the victim)? */
function canRevive(victim, p) {
  const s = p.state;
  return p.hasEntity && s.alive && !s.downed && p.id !== victim.id && s.team !== 0 && s.team === victim.state.team;
}

/** Is `p` within the channel radius of `victim`, on the victim's floor (bomb.js's tolerance)? */
function inRadius(victim, p) {
  const s = victim.state;
  const t = p.state;
  const dx = t.x - s.x;
  const dz = t.z - s.z;
  return dx * dx + dz * dz <= REVIVE_RADIUS_M * REVIVE_RADIUS_M && Math.abs(t.y - s.y) <= SAME_FLOOR_TOLERANCE;
}

/**
 * The tick's revives step (CONTRACT 6.3), after every player and grenade moved: the idle clock
 * stands still on the knees, a down timer that ran out bleeds out, and channels run.
 * @param {import('./match.js').Match} match
 */
export function stepRevives(match) {
  if (match.phase !== PHASE.LIVE) return;
  const time = match.time;
  for (const p of match.order) {
    if (!p.hasEntity || !p.state.alive || !p.state.downed) continue;
    p.lastInputChangeAt = Math.min(time, p.lastInputChangeAt + TICK_MS);
    if (time >= p.bleedAt) {
      // Solo Graveyard (brief W-3): the only human's first bleed-out of a wave self-revives
      // instead of wiping the run; the second down that wave bleeds out for real.
      const solo = match.mode.id === 'zombies' && match.zombies && !p.room.isBot && !match.zombies.soloReviveUsed
        && [...match.players.values()].filter((q) => !q.room.isBot).length === 1;
      if (solo) {
        match.zombies.soloReviveUsed = true;
        revivePlayer(match, p, p);
      } else {
        finishDowned(match, p, 0, p.downCause, false, p.downSx, p.downSy, p.downSz);
      }
      continue;
    }
    let reviver = p.reviveBy ? match.players.get(p.reviveBy) || null : null;
    if (reviver && !canRevive(p, reviver)) {
      // The owner died, left, or went down themselves: the owner goes, the progress stays.
      reviver = null;
      p.reviveBy = 0;
    }
    if (!reviver) {
      for (const q of match.players.values()) {
        if (!canRevive(p, q) || !inRadius(p, q)) continue;
        if (!reviver || q.id < reviver.id) reviver = q;
      }
      if (reviver) p.reviveBy = reviver.id;
    }
    if (reviver && inRadius(p, reviver)) {
      p.reviveMs += TICK_MS;
      if (p.reviveMs >= REVIVE_MS) {
        // Standing up needs the crouched hull clear above the prone one: pause at full
        // progress (blocked) until the victim crawls clear; never pop through a ceiling.
        const s = p.state;
        const h = MOVE.HULL_HALF - 0.05;
        const blocked = match.world.overlapBox(s.x - h, s.y + DOWNED_HULL, s.z - h, s.x + h, s.y + MOVE.HULL_CROUCH, s.z + h);
        p.reviveBlocked = blocked;
        if (blocked) p.reviveMs = REVIVE_MS;
        else revivePlayer(match, p, reviver);
      } else p.reviveBlocked = false;
    }
  }
}

/**
 * A downed player is leaving the match (Match.removePlayer): it bleeds out on the spot,
 * credited to whoever dropped it.
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer
 */
export function bleedOutOnLeave(match, victim) {
  if (match.phase === PHASE.POST || !victim.state.downed) return;
  finishDowned(match, victim, 0, victim.downCause, false, victim.downSx, victim.downSy, victim.downSz);
}
