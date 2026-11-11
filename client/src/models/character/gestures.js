// One-shot upper-body actions layered over the hold pose: recoil, reload (the
// magazine leaves with the hand and comes back), shell-by-shell loading, pump
// and bolt cycling, the knife slash and the grenade throw (both with the left
// hand, so the weapon never leaves the right), hit flinch.
//
// The class only keeps timers and springs; `hands()` turns them into hand
// targets once the weapon frame of this frame is known.

import * as THREE from 'three';
import { THROW_WINDUP, THROW_RECOVER } from '../../../../shared/constants.js';
import { MELEE } from '../../../../shared/weapons.js';
import { ANG, quatYXZ, BLEND, lerpBy, lerp, smooth, cubic, ramp } from './pose.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
/** Left hand holding a magazine: palm to the right, fingers forward, thumb up (weapon space). */
const Q_MAG = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
/** Chest placard: where a fresh magazine comes from (chest frame). */
const POUCH = new THREE.Vector3(-0.08, -0.04, -0.2);
const BELT = new THREE.Vector3(-0.15, -0.3, -0.12);
const THROW_TIME = THROW_WINDUP + THROW_RECOVER;
/** Hand positions on a part that carries no `userData.grab`. */
const GRAB_HANDLE = Object.freeze([0, 0.02, 0]);
const GRAB_BOLT = Object.freeze([0.05, 0, 0.03]);

export class Gestures {
  constructor() {
    // Recoil spring (position in "kicks").
    this.kick = 0;
    this.kickVel = 0;
    // Flinch springs: pitch and roll of the torso.
    this.flinchP = 0;
    this.flinchPV = 0;
    this.flinchR = 0;
    this.flinchRV = 0;
    // Reload.
    this.reloadT = -1;
    this.reloadDur = 1;
    this.reloadEmpty = false;
    this.reloadStyle = 'mag';
    this.reloadFlagSeen = false;
    this.shellT = 0;
    // Pump / bolt cycle after a shot.
    this.cycleT = -1;
    this.cycleDelay = 0;
    this.cycleDur = 0;
    this.cycleKind = '';
    // Knife.
    this.meleeT = -1;
    // Grenade: -1 idle, otherwise seconds into the throw; `cook` 0..1 raised-arm weight.
    this.throwT = -1;
    this.cook = 0;
    this.throwLock = 0;
    this.equipKind = 'frag';
    // Outputs of advance():
    this.reloadW = 0;
    this.lowerW = 0;
    this.torsoYaw = 0;
    this.torsoPitch = 0;
    // Outputs of hands():
    this.leftW = 0;
    this.leftPos = new THREE.Vector3();
    this.leftQuat = new THREE.Quaternion();
    this.leftAnchor = false;
    this.rightW = 0;
    this.rightPos = new THREE.Vector3();
    this.magW = 0;
    this.magHidden = false;
    this.magPos = new THREE.Vector3();
    this.partTravel = 0;
    this.showKnife = false;
    this.showGrenade = false;
  }

  reset() {
    this.kick = this.kickVel = 0;
    this.flinchP = this.flinchPV = this.flinchR = this.flinchRV = 0;
    this.reloadT = this.cycleT = this.meleeT = this.throwT = -1;
    this.cook = 0;
    this.throwLock = 0;
    this.reloadW = this.lowerW = this.torsoYaw = this.torsoPitch = 0;
    this.leftW = this.rightW = this.magW = this.partTravel = 0;
    this.showKnife = this.showGrenade = this.magHidden = false;
  }

  /** True while an action owns the hands (blocks the sprint carry). */
  get busy() {
    return this.reloadT >= 0 || this.meleeT >= 0 || this.throwT >= 0 || this.cook > 0.05 || this.cycleT >= 0;
  }

  fire(def, hold) {
    this.kickVel += 26 * hold.kick;
    if (def && def.cycleTime > 0) {
      this.cycleT = 0;
      this.cycleDelay = def.cycleDelay;
      this.cycleDur = def.cycleTime;
      this.cycleKind = def.action === 'pump' ? 'pump' : 'bolt';
    }
    // Firing interrupts a reload.
    this.reloadT = -1;
  }

  reload(empty, def) {
    if (!def) return;
    this.reloadStyle = def.reloadType === 'shell' ? 'shell' : 'mag';
    this.reloadEmpty = !!empty;
    this.reloadT = 0;
    this.reloadDur = this.reloadStyle === 'shell' ? 1e9 : Math.max(0.6, empty ? def.reloadEmptyTime : def.reloadTime);
    this.reloadFlagSeen = false;
    this.shellT = 0;
    this.shellStart = def.shellStartTime || 0.45;
    this.shellEach = def.shellTime || 0.55;
    this.cycleT = -1;
  }

  melee() {
    this.meleeT = 0;
    this.reloadT = -1;
  }

  throwEquip(kind) {
    this.equipKind = kind || 'frag';
    // Skip the wind-up that the cooking pose already did.
    this.throwT = this.cook > 0.6 ? THROW_WINDUP * 0.55 : 0;
    this.throwLock = 0.7;
    this.reloadT = -1;
  }

  /** Impulse along a model-space direction (x right, z back). */
  flinch(mx, mz, strength) {
    this.flinchPV += mz * 7 * strength;
    this.flinchRV -= mx * 7 * strength;
    this.flinchPV += 2.5 * strength;
  }

  /**
   * Advance timers and springs. `flags` are the state bits read from the view.
   * @param {number} dt
   * @param {{reloading: boolean, equip: boolean, melee: boolean}} flags
   */
  advance(dt, flags) {
    // Recoil: a stiff, slightly under-damped spring.
    this.kickVel += (-this.kick * 900 - this.kickVel * 36) * dt;
    this.kick += this.kickVel * dt;
    this.flinchPV += (-this.flinchP * 420 - this.flinchPV * 20) * dt;
    this.flinchP += this.flinchPV * dt;
    this.flinchRV += (-this.flinchR * 420 - this.flinchRV * 20) * dt;
    this.flinchR += this.flinchRV * dt;

    if (this.reloadT >= 0) {
      this.reloadT += dt;
      if (flags.reloading) this.reloadFlagSeen = true;
      // The view's flag ends the motion early (cancelled) or ends the shell loop.
      const cancelled = this.reloadFlagSeen && !flags.reloading && this.reloadT < this.reloadDur * 0.86;
      const lost = !this.reloadFlagSeen && this.reloadT > 0.6;
      if (this.reloadStyle === 'shell') {
        this.shellT += dt;
        if ((this.reloadFlagSeen && !flags.reloading) || lost) this.reloadT = -1;
      } else if (this.reloadT >= this.reloadDur || cancelled || lost) this.reloadT = -1;
    }
    const reloadOn = this.reloadT >= 0 || flags.reloading;
    this.reloadW += ((reloadOn ? 1 : 0) - this.reloadW) * Math.min(1, dt * 9);

    if (this.cycleT >= 0) {
      this.cycleT += dt;
      if (this.cycleT >= this.cycleDelay + this.cycleDur) this.cycleT = -1;
    }
    if (this.meleeT >= 0) {
      this.meleeT += dt;
      if (this.meleeT >= MELEE.swingTime) this.meleeT = -1;
    }
    this.throwLock = Math.max(0, this.throwLock - dt);
    if (this.throwT >= 0) {
      this.throwT += dt;
      if (this.throwT >= THROW_TIME) this.throwT = -1;
    }
    const cooking = flags.equip && this.throwT < 0 && this.throwLock <= 0;
    this.cook += ((cooking ? 1 : 0) - this.cook) * Math.min(1, dt * (cooking ? 10 : 14));

    // Torso follows the left arm: wind up to the left, swing through to the right.
    let yaw = 0;
    let pitch = 0;
    let lower = 0;
    if (this.meleeT >= 0) {
      const u = this.meleeT / MELEE.swingTime;
      const wind = MELEE.strikeDelay / MELEE.swingTime;
      yaw += u < wind ? 0.32 * smooth(u / wind) : lerp(0.32, -0.42, smooth((u - wind) / 0.3)) * (1 - smooth((u - 0.6) / 0.4));
      pitch -= 0.1 * cubic(ramp(u, wind, wind + 0.15)) * (1 - cubic(ramp(u, 0.6, 1)));
      lower = Math.max(lower, cubic(ramp(u, 0, 0.12)) * (1 - cubic(ramp(u, 0.7, 1))) * 0.75);
    }
    if (this.throwT >= 0) {
      const t = this.throwT;
      const swing = smooth((t - THROW_WINDUP * 0.6) / 0.14);
      yaw += lerp(0.3, -0.3, swing) * (1 - smooth((t - 0.34) / (THROW_TIME - 0.34)));
      pitch += lerp(0.12, -0.2, swing) * (1 - smooth((t - 0.34) / (THROW_TIME - 0.34)));
      lower = Math.max(lower, 1 - smooth((t - 0.36) / (THROW_TIME - 0.36)));
    }
    if (this.cook > 0.001) {
      yaw += 0.3 * this.cook * (this.throwT < 0 ? 1 : 0);
      pitch += 0.1 * this.cook * (this.throwT < 0 ? 1 : 0);
      lower = Math.max(lower, this.cook);
    }
    this.torsoYaw = yaw;
    this.torsoPitch = pitch;
    this.lowerW = lower;
  }

  /**
   * Hand targets for this frame.
   * @param {object} f frame: G / Qw (weapon origin and rotation, model space), chest / chestQ (spine3),
   *   aimQ (view pitch), weapon (weaponRack record or null), anchorInvL (inverse of the handL anchor rotation)
   */
  hands(f) {
    this.leftW = 0;
    this.rightW = 0;
    this.magW = 0;
    this.magHidden = false;
    this.partTravel = 0;
    this.showKnife = false;
    this.showGrenade = false;
    this.leftAnchor = false;
    const w = f.weapon;

    // ---- reload ---------------------------------------------------------------
    if (this.reloadT >= 0 && w) {
      this.leftQuat.copy(f.Qw).multiply(Q_MAG);
      if (this.reloadStyle === 'shell') {
        // Shells go from the belt into the loading port, one per `shellEach`.
        const port = w.object.userData?.anchors?.port;
        if (port) _a.copy(port.position);
        else _a.set(0, 0, -0.14);
        _a.applyQuaternion(f.Qw).add(f.G);
        _b.copy(BELT).applyQuaternion(f.chestQ).add(f.chest);
        const u = (Math.max(0, this.shellT - this.shellStart * 0.4) % this.shellEach) / this.shellEach;
        const toPort = u < 0.55 ? smooth(u / 0.55) : 1 - smooth((u - 0.7) / 0.3);
        this.leftPos.copy(_b);
        BLEND[0] = toPort;
        lerpBy(this.leftPos, _a);
        this.leftW = smooth(this.shellT / 0.2);
      } else {
        const u = this.reloadT / this.reloadDur;
        const mag = w.parts.mag || w.parts.cylinder || null;
        // Where the hand takes the magazine, weapon space (left of its lower third).
        if (mag) {
          _a.copy(w.rest.mag || mag.position);
          const grab = mag.userData.grab;
          if (grab) {
            _a.x += grab[0];
            _a.y += grab[1];
            _a.z += grab[2];
          }
        } else _a.set(0, -0.06, -0.1);
        const wx = _a.x - 0.02;
        const wy = _a.y;
        const wz = _a.z;
        _b.copy(POUCH).applyQuaternion(f.chestQ).add(f.chest);
        // Out of the well, away to the pouch, back with a fresh one, in.
        const out = u < 0.14 ? 0 : u < 0.27 ? smooth((u - 0.14) / 0.13) : u < 0.62 ? 1 : 1 - smooth((u - 0.62) / 0.1);
        const toPouch = u < 0.27 ? 0 : u < 0.44 ? smooth((u - 0.27) / 0.17) : u < 0.5 ? 1 : 1 - smooth((u - 0.5) / 0.14);
        this.leftPos.x = wx;
        this.leftPos.y = wy - 0.15 * out;
        this.leftPos.z = wz + 0.02 * out;
        this.leftPos.applyQuaternion(f.Qw).add(f.G);
        BLEND[0] = toPouch;
        lerpBy(this.leftPos, _b);
        if (this.reloadEmpty) {
          // Empty: reach up to the charging handle and rack it.
          const charge = cubic(ramp(u, 0.76, 0.82)) * (1 - cubic(ramp(u, 0.88, 0.95)));
          const bolt = w.parts.bolt || w.parts.slide;
          if (charge > 0 && bolt) {
            const g = bolt.userData.grab || GRAB_HANDLE;
            const rest = w.rest.bolt || bolt.position;
            _a.x = rest.x + g[0];
            _a.y = rest.y + g[1];
            _a.z = rest.z + g[2] + 0.05 * cubic(ramp(u, 0.82, 0.85)) * (1 - cubic(ramp(u, 0.87, 0.91)));
            _a.applyQuaternion(f.Qw).add(f.G);
            BLEND[0] = charge;
            lerpBy(this.leftPos, _a);
          }
        }
        this.leftW = cubic(ramp(u, 0, 0.12)) * (1 - cubic(ramp(u, this.reloadEmpty ? 0.93 : 0.82, 1)));
        // The magazine rides in the hand between leaving and re-entering the well.
        this.magW = w.parts.mag && w.rest.mag ? cubic(ramp(u, 0.13, 0.15)) * (1 - cubic(ramp(u, 0.7, 0.73))) : 0;
        this.magHidden = u > 0.36 && u < 0.47;
        if (this.magW > 0) {
          _a.copy(this.leftPos).sub(f.G).applyQuaternion(_q.copy(f.Qw).conjugate());
          this.magPos.x = _a.x - wx;
          this.magPos.y = _a.y - wy;
          this.magPos.z = _a.z - wz;
        }
      }
    }

    // ---- pump / bolt ----------------------------------------------------------
    if (this.cycleT >= 0 && w) {
      const u = Math.max(0, this.cycleT - this.cycleDelay) / this.cycleDur;
      if (this.cycleKind === 'pump') {
        // The left hand rides the fore-end back and forward.
        this.partTravel = (w.parts.pump?.userData.travel ?? 0.09) * cubic(ramp(u, 0.05, 0.3)) * (1 - cubic(ramp(u, 0.42, 0.72)));
      } else if (u > 0) {
        // The right hand leaves the grip, lifts the bolt handle, draws it back and closes it.
        const part = w.parts.bolt;
        const g = part?.userData.grab || GRAB_BOLT;
        const rest = w.rest.bolt || part?.position;
        if (rest) {
          _a.x = rest.x + g[0];
          _a.y = rest.y + g[1];
          _a.z = rest.z + g[2];
        } else _a.set(0.05, 0.06, -0.02);
        this.partTravel = (part?.userData.travel ?? 0.08) * cubic(ramp(u, 0.3, 0.5)) * (1 - cubic(ramp(u, 0.56, 0.76)));
        _a.y += 0.03 * cubic(ramp(u, 0.18, 0.3)) * (1 - cubic(ramp(u, 0.78, 0.88)));
        _a.z += this.partTravel;
        this.rightPos.copy(_a).applyQuaternion(f.Qw).add(f.G);
        this.rightW = cubic(ramp(u, 0.02, 0.2)) * (1 - cubic(ramp(u, 0.84, 1)));
      }
    }

    // ---- knife ----------------------------------------------------------------
    if (this.meleeT >= 0) {
      const u = this.meleeT / MELEE.swingTime;
      const wind = MELEE.strikeDelay / MELEE.swingTime;
      // Aim-frame path: cocked at the left shoulder, a flat arc across the front, through to the right.
      if (u < wind) {
        const k = smooth(u / wind);
        this.leftPos.x = lerp(-0.16, -0.3, k);
        this.leftPos.y = lerp(0, 0.22, k);
        this.leftPos.z = lerp(-0.3, -0.1, k);
        ANG[1] = 1.0;
      } else {
        const k = smooth((u - wind) / 0.3);
        this.leftPos.x = lerp(-0.3, 0.3, k);
        this.leftPos.y = lerp(0.22, 0, k) + Math.sin(k * Math.PI) * 0.03;
        this.leftPos.z = -0.1 - Math.sin(k * Math.PI) * 0.52 - 0.14 * k;
        ANG[1] = lerp(1.0, -1.1, k);
      }
      // Blade level, edge leading.
      ANG[0] = 0.1;
      ANG[2] = -1.2;
      quatYXZ(_q);
      this.leftPos.applyQuaternion(f.aimQ).add(f.chest);
      this.leftQuat.copy(f.aimQ).multiply(_q).multiply(f.anchorInvL);
      this.leftW = cubic(ramp(u, 0, 0.1)) * (1 - cubic(ramp(u, 0.72, 1)));
      this.leftAnchor = true;
      this.showKnife = u > 0.04 && u < 0.8;
    }

    // ---- grenade --------------------------------------------------------------
    if (this.throwT >= 0 || this.cook > 0.001) {
      const t = this.throwT;
      // Cocked behind the head, whipped forward past the ear, released at full reach.
      const k = t >= 0 ? smooth((t - THROW_WINDUP * 0.6) / 0.14) : 0;
      const follow = t >= 0 ? smooth((t - 0.3) / (THROW_TIME - 0.3)) : 0;
      const cockW = t >= 0 ? Math.max(this.cook, smooth(t / (THROW_WINDUP * 0.6))) : this.cook;
      this.leftPos.x = lerp(-0.32, -0.14, k);
      this.leftPos.y = 0.12 + lerp(0.3, 0.36, Math.sin(k * Math.PI * 0.5)) - 0.1 * k;
      this.leftPos.z = lerp(0.2, -0.6, k);
      this.leftPos.applyQuaternion(f.aimQ).add(f.chest);
      ANG[0] = lerp(1.9, 0.5, k);
      ANG[1] = 0.2;
      ANG[2] = lerp(0.6, 0.2, k);
      quatYXZ(_q);
      this.leftQuat.copy(f.aimQ).multiply(_q).multiply(f.anchorInvL);
      this.leftW = Math.max(this.leftW, cockW * (1 - follow));
      this.leftAnchor = true;
      this.showGrenade = t < 0 ? this.cook > 0.3 : t < THROW_WINDUP + 0.02;
    }
  }
}
