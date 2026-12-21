// Server-side behavioral anti-cheat scorer: detects spinbots, inhuman snap-to-hit aimbots,
// and sustained statistical outliers without affecting normal flicks or bot AI.

import { wrapAngle } from '../shared/math.js';

const ANTICHEAT_KICK_SCORE = 100;
const SPIN_YAW_RAD = 2.6;
const SNAP_YAW_RAD = 1.4;
const SNAP_PITCH_RAD = 1.1;
// A smooth aimbot slews under the snap thresholds (CRITIQUE 11.5: 1.3 rad/tick passes untouched).
// No hand sustains 0.65 rad/tick (~37 rad/s) for twelve consecutive steps, flicks peak for a tick or
// two and settle; a firing streak at that rate is machine aim, scored like a snap-hit.
const SLEW_YAW_RAD = 0.65;
const SLEW_PITCH_RAD = 0.5;
const SLEW_STRIKE_STEPS = 12;
const SLEW_SCORE = 50;
const SCORE_DECAY_PER_TICK = 0.05;
// Statistical suspicion is judged per window of shots, not on one cumulative sample:
// honest fixtures sit at 34% hits / 33% headshot kills at best (the post-match rows),
// so 55% / 60% is inhuman for a whole window, and the old 75% / 85% one-shot sample
// both missed mild cheats and let one hot round trip it.
const STAT_WINDOW_SHOTS = 12;
const STAT_WINDOW_MIN_KILLS = 3;
const STAT_HOT_HIT_RATIO = 0.55;
const STAT_HOT_HEADSHOT_RATIO = 0.6;
const STAT_FREE_WINDOWS = 2; // a streak this long is luck, not a cheat
const STAT_SCORE_PER_WINDOW = 12; // nine hot windows after the allowance reach the kick score
const STAT_DECAY_PER_WINDOW = 24; // one clean window clears two windows of credit

export function createAntiCheat() {
  return {
    lastYaw: 0,
    lastPitch: 0,
    hasPrev: false,
    lastSnapTick: -1e9,
    spinStrikes: 0,
    snapHits: 0,
    /** Consecutive inhuman-slew steps, and whether any of them fired (11.5). */
    slewStreak: 0,
    slewFired: false,
    lastAimTick: -1e9,
    /** The cumulative tallies at the start of the current stat window. */
    window: { kills: 0, shots: 0, shotsHit: 0, headshots: 0 },
    hotStreak: 0,
    /** The part of `score` earned from statistics; aim decay never eats it. */
    statScore: 0,
    score: 0,
    reason: '',
  };
}

/**
 * Record one human input step's aim delta.
 * @param {ReturnType<createAntiCheat>} ac
 * @param {number} tick
 * @param {number} yaw
 * @param {number} pitch
 * @param {boolean} firing
 */
export function onAimStep(ac, tick, yaw, pitch, firing) {
  if (!ac) return;
  if (ac.hasPrev) {
    const dyaw = Math.abs(wrapAngle(yaw - ac.lastYaw));
    const dpitch = Math.abs(pitch - ac.lastPitch);
    if (firing && dyaw > SPIN_YAW_RAD) {
      ac.spinStrikes += 1;
      ac.score += 25;
      ac.reason = 'spinbot';
    }
    if (dyaw > SNAP_YAW_RAD || dpitch > SNAP_PITCH_RAD) {
      ac.lastSnapTick = tick;
    }
    if (tick - ac.lastAimTick > 2) {
      ac.slewStreak = 0;
      ac.slewFired = false;
    }
    if (dyaw > SLEW_YAW_RAD || dpitch > SLEW_PITCH_RAD) {
      ac.slewStreak += 1;
      if (firing) ac.slewFired = true;
      if (ac.slewFired && ac.slewStreak >= SLEW_STRIKE_STEPS) {
        ac.score += SLEW_SCORE;
        ac.reason = 'aimbot-slew';
        ac.slewStreak = 0;
        ac.slewFired = false;
      }
    } else {
      ac.slewStreak = 0;
      ac.slewFired = false;
    }
    ac.lastAimTick = tick;
    if (ac.score > ac.statScore && !firing) {
      ac.score = Math.max(ac.statScore, ac.score - SCORE_DECAY_PER_TICK);
    }
  }
  ac.lastYaw = yaw;
  ac.lastPitch = pitch;
  ac.hasPrev = true;
}

/**
 * Record a shot outcome for aimbot / statistical outlier scoring.
 * @param {ReturnType<createAntiCheat>} ac
 * @param {number} tick
 * @param {boolean} hit
 * @param {boolean} _headshot
 * @param {number} kills
 * @param {number} shots
 * @param {number} shotsHit
 * @param {number} headshots
 */
export function onShotOutcome(ac, tick, hit, _headshot, kills, shots, shotsHit, headshots) {
  if (!ac) return;
  if (hit && tick - ac.lastSnapTick <= 2) {
    ac.snapHits += 1;
    ac.score += 35;
    ac.reason = 'aimbot-snap';
  }
  const w = ac.window;
  if (shots - w.shots < STAT_WINDOW_SHOTS) return;
  const dKills = kills - w.kills;
  const dShots = shots - w.shots;
  const dHits = shotsHit - w.shotsHit;
  const dHeads = headshots - w.headshots;
  ac.window = { kills, shots, shotsHit, headshots };
  const hot = dKills >= STAT_WINDOW_MIN_KILLS
    && dHeads / dKills >= STAT_HOT_HEADSHOT_RATIO
    && dHits / dShots >= STAT_HOT_HIT_RATIO;
  if (hot) {
    ac.hotStreak += 1;
    if (ac.hotStreak > STAT_FREE_WINDOWS) {
      ac.statScore += STAT_SCORE_PER_WINDOW;
      ac.score += STAT_SCORE_PER_WINDOW;
      ac.reason = ac.reason || 'stat-outlier';
    }
    return;
  }
  ac.hotStreak = 0;
  ac.statScore = Math.max(0, ac.statScore - STAT_DECAY_PER_WINDOW);
  ac.score = Math.max(ac.statScore, ac.score - STAT_DECAY_PER_WINDOW);
}

/** @param {ReturnType<createAntiCheat>} ac */
export function shouldKick(ac) {
  return !!ac && ac.score >= ANTICHEAT_KICK_SCORE;
}
