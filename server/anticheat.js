// Server-side behavioral anti-cheat scorer: detects spinbots, inhuman snap-to-hit aimbots,
// and sustained statistical outliers without affecting normal flicks or bot AI.

import { wrapAngle } from '../shared/math.js';

export const ANTICHEAT_KICK_SCORE = 100;
const SPIN_YAW_RAD = 2.6;
const SNAP_YAW_RAD = 1.4;
const SNAP_PITCH_RAD = 1.1;
const SCORE_DECAY_PER_TICK = 0.05;

export function createAntiCheat() {
  return {
    lastYaw: 0,
    lastPitch: 0,
    hasPrev: false,
    lastSnapTick: -1e9,
    spinStrikes: 0,
    snapHits: 0,
    statFlagged: false,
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
    if (ac.score > 0 && !firing) {
      ac.score = Math.max(0, ac.score - SCORE_DECAY_PER_TICK);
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
  if (!ac.statFlagged && kills >= 12 && shots >= 20 && headshots / kills >= 0.85 && shotsHit / shots >= 0.75) {
    ac.statFlagged = true;
    ac.score += 50;
    ac.reason = ac.reason || 'stat-outlier';
  }
}

/** @param {ReturnType<createAntiCheat>} ac */
export function shouldKick(ac) {
  return !!ac && ac.score >= ANTICHEAT_KICK_SCORE;
}
