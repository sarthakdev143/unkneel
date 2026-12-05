// Kill bookkeeping (CONTRACT 6.4): score, streaks, assists, medals, the
// Recon Sweep and the `kill` / `streak` events. Health itself only changes in
// combat.js applyDamage, which calls killPlayer when a hit is fatal.

import {
  MEDAL, SCORE, RESPAWN_DELAY, ASSIST_MIN_DAMAGE, ASSIST_WINDOW, MULTIKILL_WINDOW, LONGSHOT_DISTANCE, SWEEP_EVERY_KILLS,
  SWEEP_DURATION,
} from '../shared/constants.js';
import { WEAPONS, causeIndex } from '../shared/weapons.js';
import { killPlayerState } from '../shared/playerState.js';
import { dropAmmo } from './ammoDrops.js';
import { tickChallenges } from './accounts/live.js';
import { weaponTally, endLife } from './matchStats.js';
import { noteStreak, bountyAfterKill } from './bounty.js';

/** Entries kept per victim: more distinct hits than anyone survives inside the assist window. */
const DAMAGE_LOG_SIZE = 16;
const _assistIds = new Int32Array(DAMAGE_LOG_SIZE);
const _assistSums = new Float64Array(DAMAGE_LOG_SIZE);

/**
 * Remember who hurt `victim` (for assists). The log is a ring of reused
 * entries, so a hit never allocates once it is full.
 * @param {any} victim MatchPlayer @param {number} attackerId @param {number} amount @param {number} time server ms
 */
export function logDamage(victim, attackerId, amount, time) {
  const log = victim.damageLog;
  if (log.length < DAMAGE_LOG_SIZE) {
    log.push({ attacker: attackerId, amount, time });
    return;
  }
  const entry = log[victim.damageLogHead];
  victim.damageLogHead = (victim.damageLogHead + 1) % DAMAGE_LOG_SIZE;
  entry.attacker = attackerId;
  entry.amount = amount;
  entry.time = time;
}

/** Forget every logged hit (death, respawn) without dropping the entries. */
export function clearDamageLog(player) {
  const log = player.damageLog;
  for (let i = 0; i < log.length; i++) {
    log[i].attacker = 0;
    log[i].amount = 0;
  }
}

/** Ids of the players who earned an assist on this kill; awards them. */
function awardAssists(match, victim, killer) {
  const log = victim.damageLog;
  const since = match.time - ASSIST_WINDOW * 1000;
  let n = 0;
  for (let i = 0; i < log.length; i++) {
    const e = log[i];
    if (e.attacker === 0 || e.time < since || e.attacker === killer.id || e.attacker === victim.id) continue;
    let k = 0;
    while (k < n && _assistIds[k] !== e.attacker) k++;
    if (k === n) {
      _assistIds[n] = e.attacker;
      _assistSums[n] = 0;
      n++;
    }
    _assistSums[k] += e.amount;
  }
  const assists = [];
  for (let k = 0; k < n; k++) {
    if (_assistSums[k] < ASSIST_MIN_DAMAGE) continue;
    const helper = match.players.get(_assistIds[k]);
    if (!helper) continue;
    helper.score.assists += 1;
    helper.score.score += SCORE.ASSIST;
    assists.push(helper.id);
  }
  return assists;
}

/**
 * Every medal this kill earns the killer (MEDAL bits); also advances the killer's chain.
 * @param {boolean} inLife false for a kill scored after the killer's own death (no streak medals)
 */
function awardMedals(match, killer, victim, cause, headshot, dist, inLife) {
  const time = match.time;
  let medals = 0;
  if (!match.firstBlood) {
    match.firstBlood = true;
    medals |= MEDAL.FIRST_BLOOD;
  }
  if (headshot) medals |= MEDAL.HEADSHOT;
  // Kills chained within the window: the second is a double, the third and every one after it a
  // triple; the chain ends when the window runs out or the killer dies.
  killer.chainKills = time - killer.lastKillAt <= MULTIKILL_WINDOW * 1000 ? killer.chainKills + 1 : 1;
  killer.lastKillAt = time;
  if (killer.chainKills === 2) {
    medals |= MEDAL.DOUBLE_KILL;
  } else if (killer.chainKills >= 3) {
    medals |= MEDAL.TRIPLE_KILL;
  }
  if (WEAPONS[cause] && dist > LONGSHOT_DISTANCE) medals |= MEDAL.LONGSHOT;
  if (killer.lastKilledBy === victim.id) {
    medals |= MEDAL.REVENGE;
    killer.lastKilledBy = 0;
  }
  if (inLife && killer.score.streak === 5) medals |= MEDAL.STREAK_5;
  if (inLife && killer.score.streak === 10) medals |= MEDAL.STREAK_10;
  return medals;
}

/** Every SWEEP_EVERY_KILLS kills in one life reveal the enemies on the minimap for a while. */
function grantSweep(match, killer) {
  const team = killer.state.team;
  const until = Math.round(match.time + SWEEP_DURATION * 1000);
  let sweep = null;
  for (let i = 0; i < match.sweeps.length; i++) {
    const s = match.sweeps[i];
    if (team !== 0 ? s.team === team : s.team === 0 && s.id === killer.id) sweep = s;
  }
  if (sweep) {
    sweep.id = killer.id;
    sweep.until = until;
  } else {
    match.sweeps.push({ team, id: killer.id, until });
  }
  match.emit({ type: 'streak', id: killer.id, count: killer.score.streak, team, sweepUntil: until });
}

/**
 * A player dies. `killerId` 0 = the world (fall, kill plane); the victim's own
 * id = suicide. Neither gives anyone a kill.
 * @param {import('./match.js').Match} match
 * @param {any} victim MatchPlayer
 * @param {number} killerId
 * @param {string} cause a CAUSE_IDS id
 * @param {boolean} headshot
 * @param {number} sx source of the killing force (shooter eye, blast centre)
 * @param {number} sy @param {number} sz
 */
export function killPlayer(match, victim, killerId, cause, headshot, sx, sy, sz) {
  const s = victim.state;
  const time = match.time;
  const suicide = killerId === victim.id;
  const killer = killerId && !suicide ? match.players.get(killerId) || null : null;
  let dx = s.x - sx;
  let dz = s.z - sz;
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len > 1e-4 && cause !== 'fall' && cause !== 'world') {
    dx /= len;
    dz /= len;
  } else {
    dx = 0;
    dz = 0;
  }
  // The life's live-phase time is banked before the state is killed (the match report's time alive).
  endLife(match, victim);
  killPlayerState(s);
  victim.respawnAt = time + RESPAWN_DELAY * 1000;
  victim.holdRespawn = false;
  victim.lastDeathAt = time;
  victim.lastDeathX = s.x;
  victim.lastDeathY = s.y;
  victim.lastDeathZ = s.z;
  victim.score.deaths += 1;
  victim.score.streak = 0;
  victim.chainKills = 0;
  victim.lastKilledBy = killer ? killer.id : 0;

  let assists = null;
  let medals = 0;
  let points = 0;
  let dist = 0;
  // A streak is kills in one life: a grenade that lands after its thrower died still scores
  // the kill, but it neither extends a streak that death already ended nor starts the next one.
  const inLife = !!killer && killer.hasEntity && killer.state.alive;
  if (killer) {
    const k = killer.state;
    const ddx = k.x - s.x;
    const ddy = k.y - s.y;
    const ddz = k.z - s.z;
    dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
    points = SCORE.KILL + (headshot ? SCORE.HEADSHOT : 0);
    killer.score.kills += 1;
    killer.score.score += points;
    killer.killsBy[cause] = (killer.killsBy[cause] || 0) + 1;
    if (inLife) {
      killer.score.streak += 1;
      noteStreak(match, killer);
      if (killer.score.streak > killer.bestStreak) killer.bestStreak = killer.score.streak;
    }
    if (headshot) killer.headshots += 1;
    if (cause !== 'fall' && cause !== 'world') {
      const w = weaponTally(killer, cause);
      w.kills += 1;
      if (headshot) w.headshots += 1;
    }
    assists = awardAssists(match, victim, killer);
    medals = awardMedals(match, killer, victim, cause, headshot, dist, inLife);
    match.mode.onKill(match, killer, victim, cause);
  }
  match.mode.onDeath?.(match, killer, victim);
  // A kill by another player leaves its ammo (6.4a). The mode decides whether its kills drop one.
  if (killer && match.ammoDrops) dropAmmo(match, victim);
  clearDamageLog(victim);
  match.scoresDirty = true;
  match.emit({
    type: 'kill', killer: killer ? killer.id : suicide ? victim.id : 0, victim: victim.id, cause: causeIndex(cause), headshot,
    assists: assists || [], dist, medals, streak: inLife ? killer.score.streak : 0, score: points,
    killerHp: killer ? Math.ceil(Math.max(killer.state.health, 0)) : 0, x: s.x, y: s.y, z: s.z, dx, dz, lag: match.hitLag | 0,
  });
  // MOST WANTED (6.4 "Bounty"): after the kill's own line, the victim's bounty ends (paid to the credit) or the killer's streak takes it.
  bountyAfterKill(match, victim, killer);
  if (inLife && killer.score.streak % SWEEP_EVERY_KILLS === 0) grantSweep(match, killer);
  // Live challenge ticks for the humans this kill moved (accounts, 6.7).
  if (killer) {
    tickChallenges(match, killer);
    if (assists) for (let i = 0; i < assists.length; i++) tickChallenges(match, match.players.get(assists[i]));
  }
}
