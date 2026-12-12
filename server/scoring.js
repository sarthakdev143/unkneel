// Kill bookkeeping (CONTRACT 6.4): score, streaks, assists, medals, the
// Recon Sweep and the `kill` / `streak` events. Health itself only changes in
// combat.js applyDamage, which calls killPlayer when a hit is fatal.

import {
  SCORE, RESPAWN_DELAY, ASSIST_MIN_DAMAGE, ASSIST_WINDOW, MULTIKILL_WINDOW, SWEEP_EVERY_KILLS, SWEEP_DURATION, SAVIOR_WINDOW, REVENGE_WINDOW, PHASE,
  medalIds,
} from '../shared/constants.js';
import { causeIndex } from '../shared/weapons.js';
import { killPlayerState, heldWeaponId } from '../shared/playerState.js';
import { dirFromAngles } from '../shared/math.js';
import { createKillFacts, decideMedals, streakStep } from '../shared/medals.js';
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

const _facts = createKillFacts();
const _look = { x: 0, y: 0, z: -1 };

/** Did `attacker` damage any teammate of `killer` (not the killer) in the last SAVIOR_WINDOW? Teams only. */
function hurtAllyRecently(match, killer, attacker) {
  if (!match.mode.hasTeams) return false;
  const since = match.time - SAVIOR_WINDOW * 1000;
  const team = killer.state.team;
  for (const mate of match.players.values()) {
    if (mate === killer || mate === attacker || !mate.hasEntity || !mate.state.alive || mate.state.team !== team) continue;
    const log = mate.damageLog;
    for (let i = 0; i < log.length; i++) if (log[i].attacker === attacker.id && log[i].time >= since && log[i].amount > 0) return true;
  }
  return false;
}

/**
 * Every medal this kill earns the killer (MEDAL bits, shared/medals.js decideMedals, CONTRACT 6.4
 * Medals): gathers the facts, advances the killer's multi-kill chain (never restarted mid-chain) and
 * keeps the killer's medal tally (its ResultRow's `medals`, the streak steps included).
 * @param {number} victimStreak the victim's life streak before this death
 * @param {boolean} inLife false for a kill scored after the killer's own death (no streak step)
 */
function awardMedals(match, killer, victim, cause, headshot, dist, victimStreak, inLife) {
  const time = match.time;
  const k = killer.state;
  const v = victim.state;
  const f = _facts;
  f.first = !match.firstBlood;
  match.firstBlood = true;
  f.headshot = headshot;
  f.cause = cause;
  f.dist = dist;
  f.ads = k.adsProgress;
  // A chosen draw (runCmd stamps drawnAt) of the weapon still in the hands.
  f.drawnAgo = inLife && killer.drawnAt > 0 && heldWeaponId(k) === cause ? (time - killer.drawnAt) / 1000 : Infinity;
  // REVENGE while it still stings: within REVENGE_WINDOW of the death that victim dealt the killer.
  f.revenge = killer.lastKilledBy === victim.id && time - killer.lastDeathAt <= REVENGE_WINDOW * 1000;
  f.savior = hurtAllyRecently(match, killer, victim);
  f.blind = victim.blindUntil > time;
  // The victim's horizontal look against the way to its killer.
  dirFromAngles(_look, v.yaw, 0);
  const tx = k.x - v.x;
  const tz = k.z - v.z;
  const tl = Math.sqrt(tx * tx + tz * tz);
  f.facing = tl > 1e-4 ? (_look.x * tx + _look.z * tz) / tl : 1;
  f.deathsInRow = killer.deathsInRow;
  const left = (match.phaseEndsAt - time) / 1000;
  f.timeLeft = match.phase === PHASE.LIVE && match.phaseEndsAt > 0 && left >= 0 ? left : Infinity;
  f.victimStreak = victimStreak;
  // Kills chained within the window: double, triple, quad, then a massacre at every kill from the fifth.
  killer.chainKills = time - killer.lastKillAt <= MULTIKILL_WINDOW * 1000 ? killer.chainKills + 1 : 1;
  killer.lastKillAt = time;
  f.chain = killer.chainKills;
  const medals = decideMedals(f);
  if (f.revenge) killer.lastKilledBy = 0;
  killer.deathsInRow = 0;
  const tally = killer.medals;
  const ids = medalIds(medals);
  for (let i = 0; i < ids.length; i++) tally[ids[i]] = (tally[ids[i]] || 0) + 1;
  const step = inLife ? streakStep(killer.score.streak) : null;
  if (step) tally[step.id] = (tally[step.id] || 0) + 1;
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
  let killer = killerId && !suicide ? match.players.get(killerId) || null : null;
  // No score for a same-team kill (6.4b): the death stands, but it is nobody's kill - no
  // points, streak, medals or assists are credited for a teammate (the blast paths already
  // spare teammates; this is the bookkeeping's own gate, whatever the damage's road here was).
  if (killer && match.mode.hasTeams && killer.state.team === s.team) killer = null;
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
  // In a mode played in rounds the dead stay out until the next round opens (6.8); the break respawns them.
  victim.eliminated = !!match.mode.rounds && match.phase === PHASE.LIVE;
  victim.holdRespawn = false;
  victim.lastDeathAt = time;
  victim.lastDeathX = s.x;
  victim.lastDeathY = s.y;
  victim.lastDeathZ = s.z;
  victim.score.deaths += 1;
  const victimStreak = victim.score.streak;
  victim.score.streak = 0;
  victim.chainKills = 0;
  victim.deathsInRow += 1;
  // A switch under way dies with the body: its draw is not stamped after the respawn.
  victim.drawTo = -1;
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
    medals = awardMedals(match, killer, victim, cause, headshot, dist, victimStreak, inLife);
    match.mode.onKill(match, killer, victim, cause);
  }
  match.mode.onDeath?.(match, killer, victim);
  // A kill by another player leaves its ammo (6.4a). The mode decides whether its kills drop one.
  if (killer && match.ammoDrops) dropAmmo(match, victim);
  // The flash dies with the body (after the medals read it: a flashed victim is a BLINDSIDE).
  victim.blindUntil = 0;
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
