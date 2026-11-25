// Weapon recoil of the first-person rig: five damped springs (kick back, hop,
// muzzle rise, yaw, roll) driven by an impulse per shot. The character of
// each weapon comes from its `kick` record in tuning.js (how far, how stiff)
// and from its sim recoil pattern (which way each round of a burst pushes).
// This is cosmetic: the aim itself is kicked by the game, never by the rig.

import { hash2, hashToUnit } from '../../../shared/math.js';
import { spring, springStep, springReset, DEG, lerp } from './mathx.js';

/** Impulse that makes an under-damped spring peak near the wanted displacement. */
const IMPULSE = 1.55;
const K_POS = 300;
const C_POS = 26;
const K_ROT = 210;
const C_ROT = 19;
const K_ROLL = 250;
const C_ROLL = 15;
/**
 * What is left of each impulse at full ADS (the aim feel's `gunAds`, shared/aimFeel.js): Classic's,
 * when no shares are passed. Steady (the default feel) keeps the kick back and cuts the rise, yaw and
 * roll by about 40%.
 */
const ADS_SHARES = Object.freeze({ back: 0.72, hop: 0.4, rise: 0.36, side: 0.36, roll: 0.55 });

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
     * @param {{back: number, hop: number, rise: number, side: number, roll: number}} [shares] at full ADS (AimFeel.gunAds)
     * @param {number} [soft] the spring's stiffness at the hip instead of the kick's, eased back to the kick's by `ads` (the Heavy gun feel, HEAVY_STIFF):
     *   it scales the impulse as it scales the spring, so a round's peak stays and only the settling slows
     */
    fire(def, kick, shot, ads, shares = ADS_SHARES, soft = 0) {
      // Heavy's soft spring at the hip, the gun's own as aiming comes in: aimed, Heavy is Current (a calm, Steady sight picture).
      stiff = soft ? lerp(soft, kick.stiff, ads) : kick.stiff;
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
      const s = shares || ADS_SHARES;
      back.v += kick.back * wPos * IMPULSE * lerp(1, s.back, ads);
      hop.v += kick.back * 0.3 * wPos * IMPULSE * lerp(1, s.hop, ads);
      pitch.v += kick.rise * DEG * wRot * IMPULSE * rise * (0.85 + 0.3 * r1) * lerp(1, s.rise, ads);
      yaw.v += kick.side * DEG * wRot * IMPULSE * (side * 1.4 + r2 * 0.5) * lerp(1, s.side, ads);
      roll.v += kick.roll * DEG * wRoll * IMPULSE * (side * 1.2 + r2 * 0.9) * lerp(1, s.roll, ads);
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
