// A bot's hands on the mouse. The view never snaps: it is pulled toward where
// the bot wants to look by a damped spring with a hard turn-rate cap, so a
// flick takes time and overshoots a little, and a strafing target is followed
// only as well as the bot's pursuit allows. What the bot aims AT is not the
// truth either: it sees its target a reaction lag late and leads it
// imperfectly. On top of that the sights never sit still: an unsteadiness
// rides on the view, part of it an angle (hands and eyes), part of it a
// distance at the target (which bit of a moving body the sights end up on),
// growing with the target's speed across the view, with range and with the
// bot's own movement. The bot cannot feel that unsteadiness, so it fires when
// it believes it is on target, and misses like a person does.
// Recoil kicks the view as it kicks a player's. A recruit's unsteadiness drifts low more than
// high (lowMiss): its stray shots find the legs rather than the head.

import { angleDiff, clamp } from '../../shared/math.js';
import { PITCH_LIMIT } from '../../shared/constants.js';

/** Target positions remembered for the perception lag (ticks). */
const HISTORY = 32;
/** Seconds over which the unsteadiness forgets itself. */
const NOISE_TAU = 0.6;
/** Its goal is re-rolled every this many ticks; the applied value glides after the goal. */
const NOISE_EVERY = 4;
/** Share of the gap to its goal the unsteadiness closes per tick (a glide of about a tenth of a second). */
const NOISE_GLIDE = 0.16;
const TICK = 1 / 60;
/** A recruit's stray turned below the aim point (lowMiss) goes this many times as far below it. */
const LOW_MISS_DEPTH = 1.6;

export class Aim {
  /**
   * @param {import('./skill.js').Skill} skill
   * @param {() => number} random match-seeded [0, 1)
   */
  constructor(skill, random) {
    this.skill = skill;
    this.random = random;
    /** The view the cmd carries: the hand's aim plus its unsteadiness. */
    this.yaw = 0;
    this.pitch = 0;
    /** Where the hand believes it is pointing (the spring's state). */
    this.handYaw = 0;
    this.handPitch = 0;
    this.yawVel = 0;
    this.pitchVel = 0;
    /** Unsteadiness riding on the view, radians, and the values it is gliding toward. */
    this.noiseYaw = 0;
    this.noisePitch = 0;
    this.goalYaw = 0;
    this.goalPitch = 0;
    this.noiseTick = 0;
    /** Angle between the hand's aim and the point the bot believes it should hit (the trigger reads this). */
    this.error = Math.PI;
    /** How far the hand's aim is above that point (radians; negative below): a recruit's trigger waits on it. */
    this.errorUp = 0;
    /** Where the bot believes its target is (the perceived aim point). */
    this.seenX = 0;
    this.seenY = 0;
    this.seenZ = 0;
    this.hx = new Float32Array(HISTORY);
    this.hy = new Float32Array(HISTORY);
    this.hz = new Float32Array(HISTORY);
    this.head = 0;
    this.filled = 0;
    this.targetId = 0;
    /** Share of the skill's slop that applies to the target being tracked (fight.js: less on a kneeling body). */
    this.slopScale = 1;
    /** Chance that an excursion of the vertical unsteadiness above the aim point is turned below it (fight.js sets it per target). */
    this.lowMiss = skill.lowMiss || 0;
    /** This excursion above the aim point is being turned below it. */
    this.flipUp = false;
    /** Seconds since this target was picked up (the first moments are the least steady). */
    this.onTarget = 0;
    /** The believed aim point's direction last tick and its smoothed angular rate (the pursuit feed-forward). */
    this.prevYawT = 0;
    this.prevPitchT = 0;
    this.rateYaw = 0;
    this.ratePitch = 0;
  }

  reset(yaw, pitch) {
    this.yaw = this.handYaw = yaw;
    this.pitch = this.handPitch = pitch;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.noiseYaw = 0;
    this.noisePitch = 0;
    this.goalYaw = 0;
    this.goalPitch = 0;
    this.error = Math.PI;
    this.targetId = 0;
    this.filled = 0;
  }

  /** A recoil kick or a flinch: the view jumps, the spring has to bring it back. */
  kick(dyaw, dpitch) {
    this.handYaw += dyaw;
    this.handPitch = clamp(this.handPitch + dpitch, -PITCH_LIMIT, PITCH_LIMIT);
    this._compose();
  }

  /** Hit: the aim is knocked off in a random direction. */
  flinch() {
    const a = this.skill.flinch;
    this.goalYaw += (this.random() - 0.5) * a;
    this.kick((this.random() - 0.5) * 2 * a, (this.random() - 0.3) * 1.4 * a);
  }

  _compose() {
    this.yaw = this.handYaw + this.noiseYaw;
    this.pitch = clamp(this.handPitch + this.noisePitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  /**
   * The spring: pull the hand toward (yawT, pitchT). `rateYaw` / `ratePitch`
   * are how fast that point is itself moving across the view (rad/s) as far
   * as the bot follows it: a hand that matches a target's motion (smooth
   * pursuit) trails it far less than one that only chases its position.
   */
  _pull(yawT, pitchT, freq, damp, rate, dt, rateYaw, ratePitch) {
    const k = freq * freq;
    const c = 2 * damp * freq;
    this.yawVel += (k * angleDiff(this.handYaw, yawT) - c * (this.yawVel - rateYaw)) * dt;
    this.yawVel = clamp(this.yawVel, -rate, rate);
    this.handYaw += this.yawVel * dt;
    this.pitchVel += (k * (pitchT - this.handPitch) - c * (this.pitchVel - ratePitch)) * dt;
    this.pitchVel = clamp(this.pitchVel, -rate * 0.7, rate * 0.7);
    this.handPitch = clamp(this.handPitch + this.pitchVel * dt, -PITCH_LIMIT, PITCH_LIMIT);
    // Keep the yaw bounded; the server wraps it again anyway.
    if (this.handYaw > Math.PI * 4 || this.handYaw < -Math.PI * 4) this.handYaw = Math.atan2(Math.sin(this.handYaw), Math.cos(this.handYaw));
  }

  /**
   * Look in a direction without a target (walking, scanning, checking a noise):
   * an unhurried, well damped turn.
   * @param {number} yawT @param {number} pitchT
   * @param {number} dt
   * @param {number} [urgency] 0.5 = idle scan, 1 = normal, 1.6 = snapping round to a threat
   */
  look(yawT, pitchT, dt, urgency = 1) {
    const s = this.skill;
    this._pull(yawT, pitchT, (2.6 + s.aimFreq * 0.35) * urgency, 1, s.turnRate * 0.75 * (urgency > 1 ? urgency : 1), dt, 0, 0);
    // Nothing to hold the sights on: the hands settle.
    this.goalYaw = 0;
    this.goalPitch = 0;
    this.noiseYaw *= 0.92;
    this.noisePitch *= 0.92;
    this._compose();
    this.error = Math.PI;
    this.targetId = 0;
  }

  /**
   * Track a target.
   * @param {number} id target player id (a change of target restarts the perception history)
   * @param {number} ex @param {number} ey @param {number} ez this bot's eye
   * @param {number} tx @param {number} ty @param {number} tz the true aim point (chest or head)
   * @param {number} selfSpeed this bot's horizontal speed
   * @param {number} dt
   * @returns {number} distance to the believed aim point
   */
  track(id, ex, ey, ez, tx, ty, tz, selfSpeed, dt) {
    const s = this.skill;
    const fresh = id !== this.targetId;
    if (fresh) {
      this.targetId = id;
      this.filled = 0;
      this.onTarget = 0;
      this.rateYaw = 0;
      this.ratePitch = 0;
    }
    this.onTarget += dt;
    // Remember where the target is; act on where it was `lag` ago.
    this.head = (this.head + 1) % HISTORY;
    this.hx[this.head] = tx;
    this.hy[this.head] = ty;
    this.hz[this.head] = tz;
    if (this.filled < HISTORY) this.filled++;
    let lag = Math.round(s.lag / TICK);
    if (lag > this.filled - 1) lag = this.filled - 1;
    const at = (this.head - lag + HISTORY) % HISTORY;
    let px = this.hx[at];
    let py = this.hy[at];
    let pz = this.hz[at];
    // Lead: carry the old position forward along the motion the bot saw back then.
    const span = Math.min(6, this.filled - 1 - lag);
    let lateral = 0;
    const dx0 = px - ex;
    const dz0 = pz - ez;
    const flat = Math.sqrt(dx0 * dx0 + dz0 * dz0) + 1e-3;
    if (span > 0) {
      const from = (at - span + HISTORY) % HISTORY;
      const k = 1 / (span * TICK);
      const vx = (px - this.hx[from]) * k;
      const vy = (py - this.hy[from]) * k;
      const vz = (pz - this.hz[from]) * k;
      const carry = lag * TICK * s.lead;
      px += vx * carry;
      py += vy * carry;
      pz += vz * carry;
      // Speed across the line of sight, as an angular rate.
      lateral = Math.abs(vx * -dz0 + vz * dx0) / (flat * flat);
    }
    this.seenX = px;
    this.seenY = py;
    this.seenZ = pz;
    const dx = px - ex;
    const dy = py - ey;
    const dz = pz - ez;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-3;

    // Unsteadiness: an Ornstein-Uhlenbeck walk of the goal, the applied value gliding after it.
    if (++this.noiseTick >= NOISE_EVERY) {
      this.noiseTick = 0;
      let sigma = s.aimNoise * (1 + (s.noiseRange * dist) / 50) + (s.slop * this.slopScale) / dist + s.noiseSpeed * lateral;
      sigma *= 1 + 0.35 * Math.min(1.5, selfSpeed / 4.6);
      if (this.onTarget < 0.4) sigma *= 1.5;
      const step = NOISE_EVERY * dt;
      const keep = 1 - step / NOISE_TAU;
      const push = sigma * Math.sqrt((2 * step) / NOISE_TAU);
      const r = this.random;
      // Sum of three uniforms: close enough to a bell curve, unit variance after scaling.
      this.goalYaw = this.goalYaw * keep + push * (r() + r() + r() - 1.5) * 2;
      const was = this.goalPitch;
      this.goalPitch = this.goalPitch * keep + push * 0.6 * (r() + r() + r() - 1.5) * 2;
      // A new excursion above the aim point: turned below it, or not, for as long as it lasts (lowMiss).
      if (was <= 0 && this.goalPitch > 0) this.flipUp = this.lowMiss > 0 && r() < this.lowMiss;
    }
    this.noiseYaw += (this.goalYaw - this.noiseYaw) * NOISE_GLIDE;
    // A stray turned low goes low by LOW_MISS_DEPTH as much (into the ground more often than into the legs, so
    // the misses move and the hit rate stays); continuous: the goal is near 0 at the turn.
    const goalPitch = this.flipUp && this.lowMiss > 0 && this.goalPitch > 0 ? -this.goalPitch * LOW_MISS_DEPTH : this.goalPitch;
    this.noisePitch += (goalPitch - this.noisePitch) * NOISE_GLIDE;

    const yawT = Math.atan2(-dx, -dz);
    const pitchT = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
    // Smooth pursuit: how fast the believed point sweeps across the view, followed as well as skill allows.
    if (!fresh) {
      const ry = clamp(angleDiff(this.prevYawT, yawT) / dt, -6, 6);
      const rp = clamp((pitchT - this.prevPitchT) / dt, -4, 4);
      this.rateYaw += (ry - this.rateYaw) * 0.2;
      this.ratePitch += (rp - this.ratePitch) * 0.2;
    }
    this.prevYawT = yawT;
    this.prevPitchT = pitchT;
    this._pull(yawT, pitchT, s.aimFreq, s.aimDamp, s.turnRate, dt, this.rateYaw * s.pursuit, this.ratePitch * s.pursuit);
    this._compose();
    const ey2 = angleDiff(this.handYaw, yawT) * Math.cos(this.handPitch);
    const ep = pitchT - this.handPitch;
    this.error = Math.sqrt(ey2 * ey2 + ep * ep);
    this.errorUp = -ep;
    return dist;
  }
}
