// Weapon recoil of the first-person rig: five damped springs (kick back, hop,
// muzzle rise, yaw, roll) driven by an impulse per shot. The character of
// each weapon comes from its `kick` record in tuning.js (how far, how stiff)
// and from its sim recoil pattern (which way each round of a burst pushes).
// This is cosmetic: the aim itself is kicked by the game, never by the rig.
//
// The feel (COD / Battlefield): each round is a sharp impulse, the gun comes back on a near-critically
// damped spring (no ringing; settled within about a quarter of a second, so sustained fire rides back
// on the shoulder and recovers fast), and aimed the gun still visibly moves: the kick back along the
// bore keeps most of its size (the sight grows and settles) and the sight bounces about half as much as
// the muzzle rises at the hip.

import { hash2, hashToUnit } from '../../../shared/math.js';
import { spring, springStep, springReset, DEG, lerp } from './mathx.js';

/**
 * Impulse per unit of the wanted displacement: these springs (damping ratio about 0.9) peak at about 0.6 of
 * velocity / omega, so a kick record's numbers come out at about their own size times KICK_GAIN.
 */
const IMPULSE = 1.7;
/**
 * How much harder the kick back along the bore is than the tuning records say (they were set for springs that
 * rang), but never more than BACK_ADD metres more: the heavy kickers (shotgun, sniper) were big already.
 */
const BACK_GAIN = 2.3;
const BACK_ADD = 0.03;
// omega 30 rad/s, damping ratio 0.88: the kick back is sharp and quick home, so held fire rides back about as far as it did (a
// slower spring piled the rounds up: 35 mm of ride-back aimed, the optic swelling over the picture)
const K_POS = 900;
const C_POS = 53;
// omega 17.3 rad/s, damping ratio 0.87
const K_ROT = 300;
const C_ROT = 30;
// omega 17.3 rad/s, damping ratio 0.84
const K_ROLL = 300;
const C_ROLL = 29;
/** Aimed, the share of each channel that is left: the kick back and the turns about the eye are about halved. */
const ADS_BACK = 0.5;
const ADS_HOP = 0.5;
const ADS_PITCH = 0.5;
const ADS_YAW = 0.5;
const ADS_ROLL = 0.7;

export function createRecoil() {
  const back = spring();
  const hop = spring();
  const pitch = spring();
  const yaw = spring();
  const roll = spring();
  let stiff = 1;

  const out = {
    /** Metres along the gun's own +Z (toward the shooter) and +Y. */
    back: 0,
    hop: 0,
    /** Radians: muzzle rise, yaw (left positive), roll (counter-clockwise positive). */
    pitch: 0,
    yaw: 0,
    roll: 0,
    /** Seconds since the last shot / dry click (large when long ago). */
    shotAge: 10,
    dryAge: 10,

    reset() {
      for (const s of [back, hop, pitch, yaw, roll]) springReset(s);
      out.back = out.hop = out.pitch = out.yaw = out.roll = 0;
      out.shotAge = 10;
      out.dryAge = 10;
    },

    /**
     * @param {import('../../../shared/types.js').WeaponDef} def
     * @param {{back: number, rise: number, side: number, roll: number, stiff: number}} kick
     * @param {{seq: number, burstIndex: number}} shot
     * @param {number} ads 0..1
     */
    fire(def, kick, shot, ads) {
      stiff = kick.stiff;
      const wPos = Math.sqrt(K_POS) * stiff;
      const wRot = Math.sqrt(K_ROT) * stiff;
      const wRoll = Math.sqrt(K_ROLL) * stiff;
      const r1 = hashToUnit(hash2(shot.seq, 17));
      const r2 = hashToUnit(hash2(shot.seq, 91)) * 2 - 1;
      const pattern = def.recoil.pattern;
      const side = pattern.length ? pattern[shot.burstIndex % pattern.length] : 0;
      // The first rounds of a burst climb hardest, exactly like the aim does.
      const climb = def.recoil.climb;
      const rise = climb.length ? climb[Math.min(shot.burstIndex, climb.length - 1)] : 1;
      const kb = Math.min(kick.back * BACK_GAIN, kick.back + BACK_ADD);
      back.v += kb * wPos * IMPULSE * lerp(1, ADS_BACK, ads);
      hop.v += kb * 0.3 * wPos * IMPULSE * lerp(1, ADS_HOP, ads);
      pitch.v += kick.rise * DEG * wRot * IMPULSE * rise * (0.85 + 0.3 * r1) * lerp(1, ADS_PITCH, ads);
      yaw.v += kick.side * DEG * wRot * IMPULSE * (side * 1.4 + r2 * 0.5) * lerp(1, ADS_YAW, ads);
      roll.v += kick.roll * DEG * wRoll * IMPULSE * (side * 1.2 + r2 * 0.9) * lerp(1, ADS_ROLL, ads);
      out.shotAge = 0;
    },

    /** The dead click of an empty chamber: a small nod. */
    dry() {
      pitch.v -= 0.12;
      out.dryAge = 0;
    },

    update(dt) {
      const k = stiff * stiff;
      out.back = springStep(back, 0, K_POS * k, C_POS * stiff, dt);
      out.hop = springStep(hop, 0, K_POS * k, C_POS * stiff, dt);
      out.pitch = springStep(pitch, 0, K_ROT * k, C_ROT * stiff, dt);
      out.yaw = springStep(yaw, 0, K_ROT * k, C_ROT * stiff, dt);
      out.roll = springStep(roll, 0, K_ROLL * k, C_ROLL * stiff, dt);
      out.shotAge += dt;
      out.dryAge += dt;
    },
  };
  return out;
}

/** 0..1 travel of a self-loading bolt or slide `age` seconds after the shot. */
export function boltPulse(age, fireInterval) {
  const backTime = 0.016;
  if (age < 0) return 0;
  if (age < backTime) return age / backTime;
  const fwd = Math.min(0.075, Math.max(0.034, fireInterval * 0.55));
  const t = 1 - (age - backTime) / fwd;
  return t > 0 ? t : 0;
}

/** 0..1 trigger travel `age` seconds after a shot or a dry click. */
export function triggerPulse(age) {
  if (age < 0.05) return 1;
  const t = 1 - (age - 0.05) / 0.09;
  return t > 0 ? t : 0;
}
