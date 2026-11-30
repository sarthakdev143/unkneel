// MOST WANTED (CONTRACT 6.4 "Bounty"): the server's bounty. A player whose life streak (score.streak: kills
// since its last death) reaches the match's bountyStreak (BOUNTY.STREAK) holds the bounty, one player at a
// time: the highest streak, a tie going to whoever reached that streak first (so the holder keeps it on a
// tie). Every change is one `bounty` event (id = the holder now, prev = the one before); a late joiner reads
// the holder off MatchInfo.bounty.
//
// - Ending it: the holder is eliminated. Whoever the kill credits (the killer; in RISE the finisher, or the
//   dropper on a bleed-out) is paid SCORE.BOUNTY on its own score (never the team score: kills decide
//   matches) and one `bounties` (XP, 6.7), when that player is an enemy of the holder. A death nobody is credited with (a fall, the kill plane, its own
//   grenade) ends it unpaid, as do a leave, being overtaken and the match's end.
// - RISE: a drop is not a death, so a downed holder keeps the bounty (and its marker; the minimaps' pings
//   pause while it is on its knees, client side); a rise keeps the streak, so it keeps the bounty too.
// - Succession: whenever the holder's bounty ends, the next highest streak at or above the threshold (alive)
//   takes it in the same event.
// Nothing here runs per tick: only at a kill, a leave and the match's end.

import { SCORE } from '../shared/constants.js';

/**
 * A player's streak just rose (scoring.js killPlayer): remember when, in kill order, for the tie rule.
 * @param {import('./match.js').Match} match @param {any} p MatchPlayer
 */
export function noteStreak(match, p) {
  match.streakSeq = (match.streakSeq || 0) + 1;
  p.streakSeq = match.streakSeq;
}

/** Does `a` rank above `b` for the bounty (a higher streak, or the same one reached earlier)? */
function above(a, b) {
  const sa = a.score.streak;
  const sb = b.score.streak;
  return sa > sb || (sa === sb && a.streakSeq < b.streakSeq);
}

/**
 * Who should hold the bounty now: the best living player with a streak at or above the threshold; the
 * holder (`keep`, if it still qualifies) on a tie. 0 = nobody.
 * @param {import('./match.js').Match} match @param {number} keep the current holder (0 = none)
 */
function candidate(match, keep) {
  const min = match.bountyStreak;
  if (!(min > 0)) return 0;
  let best = null;
  const order = match.order;
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    if (!p.hasEntity || !p.state.alive || p.score.streak < min) continue;
    if (best === null || above(p, best) || (p.id === keep && !above(best, p))) best = p;
  }
  return best ? best.id : 0;
}

function emitChange(match, id, prev, by, score) {
  if (prev && prev !== id) setWanted(match, prev, false);
  if (id && id !== prev) setWanted(match, id, true);
  match.bounty = id;
  match.emit({ type: 'bounty', id, prev, by, score });
}

function setWanted(match, id, on) {
  const p = match.players.get(id);
  if (p) p.wanted = on;
}

/**
 * After a kill's bookkeeping and its `kill` event (scoring.js killPlayer): the victim's bounty ends (paid to
 * `killer` when there is one), then the best streak takes it. `killer` is null for a death without credit.
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer @param {any} killer MatchPlayer or null
 */
export function bountyAfterKill(match, victim, killer) {
  // A match-like stand-in without a bounty (a test's, a tool's: no threshold) does nothing here.
  if (!(match.bountyStreak > 0) && !match.bounty) return;
  const holder = match.bounty || 0;
  if (holder !== 0 && holder === victim.id) {
    let by = 0;
    let bonus = 0;
    // Paid to an enemy (a teammate is never credited with a kill today: frags spare teammates; this keeps it so).
    if (killer && killer.id !== victim.id && match.mode?.isEnemy?.(killer.state, victim.state) !== false) {
      by = killer.id;
      bonus = SCORE.BOUNTY;
      killer.score.score += bonus;
      killer.bounties += 1;
      match.scoresDirty = true;
    }
    match.bounty = 0;
    emitChange(match, candidate(match, 0), holder, by, bonus);
    return;
  }
  // The victim was not the holder: the killer's new streak may take the bounty (or claim the first one).
  refreshBounty(match);
}

/**
 * Hand the bounty to whoever should hold it now, if that changed (a kill's new streak; tools that set streaks).
 * @param {import('./match.js').Match} match
 */
export function refreshBounty(match) {
  const holder = match.bounty || 0;
  const next = candidate(match, holder);
  if (next !== holder) emitChange(match, next, holder, 0, 0);
}

/**
 * A player is leaving the match (Match.removePlayer, after a downed one has bled out): a holder's bounty ends
 * unpaid and passes on. Called before the player is taken out of the roster, so it is skipped by name.
 * @param {import('./match.js').Match} match @param {any} p MatchPlayer
 */
export function bountyOnLeave(match, p) {
  if (match.bounty === 0 || match.bounty !== p.id) return;
  match.bounty = 0;
  p.wanted = false;
  // The leaver still stands in the roster: keep it out of the succession.
  const streak = p.score.streak;
  p.score.streak = 0;
  const next = candidate(match, 0);
  p.score.streak = streak;
  emitChange(match, next, p.id, 0, 0);
}

/**
 * The result is decided (matchFlow enterPost): the bounty clears, unpaid, with the scores as the result says.
 * @param {import('./match.js').Match} match
 */
export function bountyOnEnd(match) {
  if (match.bounty === 0) return;
  emitChange(match, 0, match.bounty, 0, 0);
}
