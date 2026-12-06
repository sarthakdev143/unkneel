// RISE (CONTRACT 6.4, Rise): the server's half of going down, finishing and rising. Only a mode
// with `downs` (server/modes/rise.js) reaches this file, through combat.js applyDamage and the
// tick's downs step. The server decides everything here; the shared sim only reads
// PlayerState.downed (the kneel, the sidearm, rule 2a of 5.4).
//
// - Lethal damage from a body or limb hit, or a blast, drops the victim instead of killing it.
//   A lethal headshot, the knife, a fall and the kill plane eliminate at once.
// - For RISE.GRACE after the drop nothing but a fall or the kill plane hurts the downed player.
// - On the knees the health is RISE.DOWN_HEALTH: damage past it, or any headshot, finishes.
// - After RISE.BLEED_OUT on the knees the player bleeds out: the elimination is credited to
//   whoever dropped them (a self-inflicted drop bleeds out as a suicide).
// - A downed player who drops or eliminates an enemy, by its own hand on its knees, rises:
//   RISE.RISE_HEALTH, the primary in the hands, RISE.RISE_PROTECTION of protection that a shot ends.
//   The rise denies the kill. A bleed-out credited to a downed dropper does not rise it.
// - A downed player who leaves the match bleeds out on the spot (Match.removePlayer).
// A drop is not a death: nothing here calls killPlayer for it, so score, streaks, the rating,
// challenges, the respawn hold and the death card stay elimination-only by construction.

import { RISE, ZONE, SPAWN_PROTECTION, TICK_MS, PHASE } from '../shared/constants.js';
import { causeIndex } from '../shared/weapons.js';
import { downPlayerState, risePlayerState } from '../shared/playerState.js';
import { killPlayer, clearDamageLog } from './scoring.js';
import { tickChallenges } from './accounts/live.js';

/**
 * Does lethal damage drop this player rather than eliminate it?
 * @param {import('../shared/types.js').PlayerState} s the victim, before the damage was applied
 * @param {string} cause a CAUSE_IDS id @param {number} zone ZONE.*
 * @returns {boolean}
 */
export function dropsOnLethal(s, cause, zone) {
  if (s.downed) return false;
  if (cause === 'fall' || cause === 'world' || cause === 'knife') return false;
  return zone !== ZONE.HEAD;
}

/**
 * Downed and still inside the grace after the drop: no damage, not a target (combat.js).
 * @param {import('./match.js').Match} match @param {any} p MatchPlayer
 */
export function inGrace(match, p) {
  return p.state.downed && match.time < p.downGraceUntil;
}

/**
 * Rise `p` if it is on its knees: it just dropped or eliminated `victimId`.
 * @param {import('./match.js').Match} match @param {any} p MatchPlayer or null @param {number} victimId
 */
export function riseIfDowned(match, p, victimId) {
  if (!p || p.id === victimId || !p.hasEntity || !p.state.alive || !p.state.downed) return;
  risePlayer(match, p, victimId);
}

/**
 * Back on the feet. The spawn clock is set so that the server's own cap ends the protection
 * RISE.RISE_PROTECTION from now, as SPAWN_PROTECTION_CAP_MS ends a spawn's (matchPlayers.js).
 * @param {import('./match.js').Match} match @param {any} p MatchPlayer @param {number} victimId whom the rise was earned on
 */
export function risePlayer(match, p, victimId) {
  risePlayerState(p.state, RISE.RISE_HEALTH, RISE.RISE_PROTECTION);
  p.spawnedAt = match.time - (SPAWN_PROTECTION - RISE.RISE_PROTECTION) * 1000;
  p.downGraceUntil = 0;
  p.bleedAt = 0;
  p.downBy = 0;
  p.rises += 1;
  // A fresh start: what was dealt before the drop earns nobody an assist on a later death.
  clearDamageLog(p);
  match.emit({ type: 'rise', id: p.id, by: victimId, hp: RISE.RISE_HEALTH });
  // A rise moves the rise challenge (6.7): its live tick, as a kill's.
  tickChallenges(match, p);
}

/**
 * Lethal damage dropped `victim` (applyDamage, after its `hit`).
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer
 * @param {number} byId who dropped it (its own id for its own grenade)
 * @param {string} cause @param {number} sx source of the damage @param {number} sy @param {number} sz
 */
export function dropPlayer(match, victim, byId, cause, sx, sy, sz) {
  const time = match.time;
  downPlayerState(victim.state, RISE.DOWN_HEALTH);
  victim.downGraceUntil = time + RISE.GRACE * 1000;
  victim.bleedAt = time + RISE.BLEED_OUT * 1000;
  victim.downBy = byId;
  victim.downCause = cause;
  victim.downSx = sx;
  victim.downSy = sy;
  victim.downSz = sz;
  victim.downLag = match.hitLag | 0;
  victim.downs += 1;
  match.emit({ type: 'down', id: victim.id, by: byId, cause: causeIndex(cause), ms: Math.round(RISE.BLEED_OUT * 1000), lag: victim.downLag });
  const by = byId && byId !== victim.id ? match.players.get(byId) || null : null;
  if (by) by.drops += 1;
  riseIfDowned(match, by, victim.id);
}

/**
 * A downed player is eliminated: finished by `attackerId` (an enemy's shot, blast or knife), or,
 * with no enemy's hand in it (the bleed-out, a fall, the kill plane, its own grenade), credited to
 * whoever dropped it. `finish` first, then the `kill` (killPlayer). A finisher on its own knees
 * rises; a dropper credited with a bleed-out does not (only what is done on the knees rises).
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer
 * @param {number} attackerId 0 = the world (or the bleed-out) @param {string} cause
 * @param {boolean} headshot @param {number} sx @param {number} sy @param {number} sz
 * @param {boolean} bleed the down timer ran out
 */
export function finishDowned(match, victim, attackerId, cause, headshot, sx, sy, sz, bleed) {
  const enemyHand = !bleed && attackerId !== 0 && attackerId !== victim.id;
  const creditId = enemyHand ? attackerId : victim.downBy;
  const credit = creditId && creditId !== victim.id ? match.players.get(creditId) || null : null;
  if (credit && enemyHand) credit.finishes += 1;
  if (bleed) victim.bleedOuts += 1;
  match.emit({ type: 'finish', id: victim.id, by: credit ? credit.id : creditId === victim.id ? victim.id : 0, bleed: !!bleed });
  // A bleed-out's killcam replays its down: the kill carries the down's rewind.
  const lag = match.hitLag;
  if (bleed) match.hitLag = victim.downLag;
  killPlayer(match, victim, creditId, enemyHand ? cause : victim.downCause, enemyHand && headshot, sx, sy, sz, enemyHand);
  match.hitLag = lag;
  // Only what is done on the knees rises: a finish by hand does, a credit for an earlier drop does not.
  if (enemyHand) riseIfDowned(match, credit, victim.id);
}

/**
 * The tick's downs step (CONTRACT 6.3 step 3b), after every player and grenade moved: the idle
 * clock stands still on the knees (matchFlow's idle kick), and a down timer that ran out bleeds out.
 * @param {import('./match.js').Match} match
 */
export function stepDowns(match) {
  // Once the result is decided nothing bleeds out (the scores stay what the result says).
  if (match.phase !== PHASE.LIVE) return;
  const time = match.time;
  const order = match.order;
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    if (!p.hasEntity || !p.state.alive || !p.state.downed) continue;
    p.lastInputChangeAt = Math.min(time, p.lastInputChangeAt + TICK_MS);
    if (time >= p.bleedAt) finishDowned(match, p, 0, p.downCause, false, p.downSx, p.downSy, p.downSz, true);
  }
}
