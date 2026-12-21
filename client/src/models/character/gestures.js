// One-shot upper-body actions layered over the hold pose: recoil, reload (the
// magazine leaves with the hand and comes back), shell-by-shell loading, pump
// and bolt cycling, the quick knife slash and the grenade throw (both with the
// left hand, so the weapon never leaves the right), hit flinch. With the knife
// itself in the right hand (weapon 3), its slash and stab move that hand: the
// knife frame of upperBody.js follows `strikePos` / `strikeQ`.
//
// The class only keeps timers and springs; `hands()` turns them into hand
// targets once the weapon frame of this frame is known.

import * as THREE from 'three';
import { THROW_WINDUP, THROW_RECOVER, MELEE_KIND, INTERP_DELAY_MS } from '../../../../shared/constants.js';
import { meleeParams } from '../../../../shared/weapons.js';
import { ANG, quatYXZ, BLEND, lerpBy, slerpBy, lerp, smooth, cubic, ramp, SPRING_STEP } from './pose.js';
import { HOLD, knifeQuat } from './holdPoses.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** A single bump over 0..1 that peaks at `peak` and returns to 0. */
function bump01(x, peak) {
  if (x <= 0 || x >= 1) return 0;
  const u = x < peak ? x / peak : 1 - (x - peak) / (1 - peak);
  return u * u * (3 - 2 * u);
}
/** out = a + (b - a) * k (weapon-space path keys). */
function toward(out, b, k) {
  if (k > 0) out.lerp(b, k > 1 ? 1 : k);
  return out;
}
/** Left hand holding a magazine: palm to the right, fingers forward, thumb up (weapon space). */
const Q_MAG = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
/** Chest placard: where a fresh magazine comes from (chest frame). */
export const POUCH = new THREE.Vector3(-0.08, -0.04, -0.2);
/**
 * The handgun's reload (the P9), as the first person has it (view/reloadPlans.js `pistol`, mirrored:
 * the two never share code; tests/characters-animator holds them together): the magazine is let go
 * at PISTOL_DROP of A, and on empty the slide runs home at A + PISTOL_RACK of D.
 */
export const PISTOL_DROP = 0.1;
export const PISTOL_RACK = 0.35;
/** The revolver's ejector stroke and its cylinder shut, as shares of A and of D (view/reloadsHand.js cylinderBeats, mirrored). */
export const CYL_EJECT = 0.56 / 1.9;
export const CYL_SHUT = 0.31 / 0.7;
/** The belt at the left hip: shells, a revolver's speed loader, a handgun's magazine (chest frame). */
export const BELT = new THREE.Vector3(-0.15, -0.3, -0.12);
/** The shotgun's shells: the front of the belt, left of the buckle (chest frame), a shorter trip to the port than the hip. */
const SHELLS = new THREE.Vector3(-0.11, -0.26, -0.19);
const THROW_TIME = THROW_WINDUP + THROW_RECOVER;
/**
 * A reload that lets go of the support hand part way (the shotgun's loop ends on the flag, a cut
 * on a shot or a switch) eases the hand from where it was back to the gun over this long (s),
 * instead of snapping it there in one frame.
 */
export const RELOAD_RELEASE = 0.4;
/** Seconds the shotgun's support hand takes to leave the fore-end for its first shell (0.2 s threw it 9.6 cm a frame). */
const SHELL_REACH = 0.45;
const _rq = new THREE.Quaternion();
/** Hand positions on a part that carries no `userData.grab`. */
const GRAB_HANDLE = Object.freeze([0, 0.02, 0]);
const GRAB_BOLT = Object.freeze([0.05, 0, 0.03]);

// ---- swings of a remote player -------------------------------------------------------------
// A swing shows on two clocks: the view's flags (PFLAG.MELEE, + PFLAG.STAB) from its first tick,
// interpolated INTERP_DELAY_MS or more behind, and the strike's EV.MELEE (with its `kind`) as soon
// as the snapshot carrying it lands, so ahead of the view by up to that delay: INTERP_DELAY_MS less the
// downstream lag and the snapshot batching, about 33-66 ms online and about 100 ms only on a LAN or
// offline. Either can come first; the second one pairs with the swing the first one started instead of starting another.
// Back-to-back swings can keep the flags up from one to the next: then only the event shows the
// second one. A swing the event starts plays its wind-up in about that lead (never under WIND_MIN
// of its own), so its strike lands near when the view shows it, wind-up and all, instead of a
// whole wind-up late. (The wind-up is sized for the full lead; online the real lead is shorter, so
// the strike lands a little after the view shows it.)
/** The swing waits for nothing more. */
const WAIT_NONE = 0;
/** Started by the flags: its strike event is still to come. */
const WAIT_STRIKE = 1;
/** Started by the strike event: the flags may still show its start. */
const WAIT_FLAG = 2;
/** How long a swing the event started still takes its flag edge (the event leads by 0.25 s at most). */
const PAIR_WINDOW = 0.3;
/**
 * How far a strike event runs ahead of the interpolated view at most (seconds): INTERP_DELAY_MS, reached
 * on a LAN or offline. Online the real lead is that less the downstream lag and the snapshot batching,
 * about 33-66 ms. A ceiling, not a constant: the wind-up is sized to it, nothing waits on it.
 */
export const EVENT_LEAD = INTERP_DELAY_MS / 1000;
/**
 * The shortest wind-up of a swing the event started, as a share of its own. It binds for the slash
 * and the stab: the quick melee's floor (0.098 s) is under EVENT_LEAD, so it takes the lead (a test
 * pins it); the slash's is 0.14 s of its 0.2 s (2026-11-24) and the stab's 0.17 s of its 0.24 s, so
 * a hurried cut still drives out over several frames. Their flags normally show the swing first (the
 * wind-up is longer than the lead), and the event only pairs with it.
 */
export const WIND_MIN = 0.7;

// ---- the knife in the right hand: slash and stab ------------------------------------------------
// Keys in the knife frame (the chest frame plus a share of the view pitch: upperBody.js
// knifeFrame), at a phase: 0..1 is the wind-up to the strike (meleeParams(kind).strikeDelay),
// 1..2 the rest of the swing (to swingTime), so every kind keeps its own timing. Rows:
// [phase, grip xyz, forearm xyz, thumb xyz, torso yaw, torso pitch, ease into this key].
const EASE_IO = 0;
const EASE_IN = 1;
const EASE_OUT = 2;
const K = HOLD.knife;
const AT_HOLD = [...K.grip, ...K.forearm, ...K.thumb, 0, 0];
/**
 * The slash: the quick melee's flat arc, mirrored onto the knife hand and run diagonally like the
 * first-person cut: cocked up by the right shoulder with the blade over it (the chest turned
 * right), the cut accelerating across the middle at the strike, the edge leading, through to low
 * left (the chest turned left), back to the hold.
 */
const SLASH_KEYS = [
  [0, ...AT_HOLD, EASE_IO],
  [0.4, 0.31, 0.07, -0.2, -0.15, 0.95, -0.25, 0.3, 0, 1, -0.36, 0.05, EASE_OUT],
  [1, 0.04, -0.05, -0.52, -0.45, -0.15, -0.88, 0, 1, 0, 0.12, -0.06, EASE_IO],
  [1.32, -0.2, -0.27, -0.33, -0.8, -0.35, -0.5, -0.3, 1, 0, 0.46, -0.09, EASE_OUT],
  [2, ...AT_HOLD, EASE_IO],
];
/**
 * The backhand, the answer to a forehand in a chain (the first-person view alternates the same
 * way: client/src/game/knifeChain.js): cocked low across the body at the left (the chest turned
 * left), the cut rising across the middle at the strike, the edge leading, through to high right
 * (the chest turned right), back to the hold.
 */
const BACKHAND_KEYS = [
  [0, ...AT_HOLD, EASE_IO],
  [0.4, -0.02, -0.22, -0.34, -0.8, -0.2, -0.55, 0, 1, 0.2, 0.36, -0.04, EASE_OUT],
  [1, 0.13, -0.03, -0.52, 0.4, 0.3, -0.87, 0, 1, 0, -0.08, -0.05, EASE_IO],
  [1.32, 0.3, 0.1, -0.3, 0.7, 0.6, -0.4, 0.2, 1, 0.3, -0.4, 0.03, EASE_OUT],
  [2, ...AT_HOLD, EASE_IO],
];
/** Seconds from one slash's start to the next's for the next to answer it with a backhand (as knifeChain.js). */
const CHAIN_WINDOW = meleeParams(MELEE_KIND.SLASH).cooldown + 0.15;
/**
 * The stab, a thrust: the knife turns to point at the target, the hand draws back low to the hip
 * (the right shoulder back: the wind-up an enemy can read), a short coil, then the arm drives
 * straight out to full reach at the strike (the shoulder through, the body leaning in), sinks a
 * little further, is snapped back and settles in the hold. The drive is the last 40% of the
 * wind-up: 0.096 s at the stab's own 0.24 s, 0.067 s (four frames) when its strike event hurries it
 * to WIND_MIN, so the thrust is never a one-frame jump; the shorter wind-up (0.32 s before) came
 * out of the draw-back.
 */
const STAB_KEYS = [
  [0, ...AT_HOLD, EASE_IO],
  [0.3, 0.18, -0.15, -0.3, -0.1, -0.35, -0.93, 0, 1, 0, -0.08, 0, EASE_IO],
  [0.52, 0.22, -0.28, -0.08, 0, -0.55, -0.83, 0, 1, 0, -0.25, 0.03, EASE_OUT],
  [0.6, 0.225, -0.285, -0.07, 0, -0.55, -0.83, 0, 1, 0, -0.26, 0.03, EASE_IO],
  [1, 0.07, -0.03, -0.55, -0.25, -0.4, -0.88, 0, 1, 0, 0.25, -0.1, EASE_IN],
  [1.08, 0.065, -0.035, -0.58, -0.25, -0.4, -0.88, 0, 1, 0, 0.27, -0.11, EASE_OUT],
  [1.3, 0.18, -0.15, -0.3, -0.1, -0.35, -0.93, 0, 1, 0, 0.05, -0.03, EASE_OUT],
  [2, ...AT_HOLD, EASE_IO],
];
/** A key table compiled once: phase, grip, the weapon frame's rotation, torso, ease. */
function compileKeys(rows) {
  return rows.map((r) => ({
    phase: r[0],
    pos: new THREE.Vector3(r[1], r[2], r[3]),
    q: knifeQuat([r[4], r[5], r[6]], [r[7], r[8], r[9]]),
    yaw: r[10],
    pitch: r[11],
    ease: r[12],
  }));
}
const SLASH = compileKeys(SLASH_KEYS);
const BACKHAND = compileKeys(BACKHAND_KEYS);
const STAB = compileKeys(STAB_KEYS);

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
    this.reloadHandgun = false;
    this.reloadA = 0.6;
    this.reloadFlagSeen = false;
    this.dropLatched = false;
    this.shellT = 0;
    // The support hand of a reload, in the chest frame, and how much of it, as of the last frame it
    // ran; `releaseT` (-1: none) is the time since a reload let go of it (RELOAD_RELEASE).
    this.handW = 0;
    this.handPos = new THREE.Vector3();
    this.handQ = new THREE.Quaternion();
    // The magazine in that hand (magW, magPos as of that frame): it rides home with the release.
    this.handMagW = 0;
    this.handMagPos = new THREE.Vector3();
    this.releaseT = -1;
    this.wasReloading = false;
    // Pump / bolt cycle after a shot.
    this.cycleT = -1;
    this.cycleDelay = 0;
    this.cycleDur = 0;
    this.cycleKind = '';
    // Knife: seconds into the swing (-1: none), its kind (MELEE_KIND), whether it is the knife in
    // the right hand (weapon 3) or the quick melee's knife in the left, how long its wind-up takes
    // here (its strikeDelay, less for one its strike event started), what it still waits for
    // (WAIT_*), and where it is on the attack's own timeline (seconds; advance()).
    this.meleeT = -1;
    this.meleeKind = MELEE_KIND.QUICK;
    this.meleeHeld = false;
    this.meleeWind = 0;
    this.meleeWait = WAIT_NONE;
    this.swingT = 0;
    // The chain of slashes of the knife in the hand: this swing's side (0 forehand, 1 backhand),
    // the last slash's side (-1: the last swing was none) and when it started (this.clock).
    this.clock = 0;
    this.slashSide = 0;
    this.lastSlashSide = -1;
    this.lastSlashAt = -1e9;
    // Grenade: -1 idle, otherwise seconds into the throw; `cook` 0..1 raised-arm weight.
    this.throwT = -1;
    this.cook = 0;
    this.throwLock = 0;
    this.equipKind = 'frag';
    // Outputs of advance():
    this.reloadW = 0;
    /** Revive channel (6.4): 0..1 weight of the bent-over, hands-down pose (advance). */
    this.reviveW = 0;
    /** Added to the reload posture (radians): the revolver's muzzle-up and its closing flick. */
    this.reloadPitch = 0;
    this.reloadRoll = 0;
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
    /** A handgun's dropped magazine: where it was let go (model space), latched at the drop. */
    this.dropFrom = new THREE.Vector3();
    this.dropLatched = false;
    this.partTravel = 0;
    this.showKnife = false;
    this.showGrenade = false;
    /** A revolver's speed loader in the left hand. */
    this.showLoader = false;
    // Outputs of advance() for the knife in the right hand: its pose in the knife frame and how
    // much of it to take (0 while no swing of that knife runs).
    this.strikeW = 0;
    this.strikePos = new THREE.Vector3();
    this.strikeQ = new THREE.Quaternion();
    this.swingYaw = 0;
    this.swingPitch = 0;
  }

  reset() {
    this.kick = this.kickVel = 0;
    this.flinchP = this.flinchPV = this.flinchR = this.flinchRV = 0;
    this.reloadT = this.cycleT = this.meleeT = this.throwT = -1;
    this.slashSide = 0;
    this.lastSlashSide = -1;
    this.meleeKind = MELEE_KIND.QUICK;
    this.meleeHeld = false;
    this.meleeWind = 0;
    this.meleeWait = WAIT_NONE;
    this.swingT = 0;
    this.strikeW = 0;
    this.cook = 0;
    this.throwLock = 0;
    this.reloadW = this.lowerW = this.torsoYaw = this.torsoPitch = this.reviveW = 0;
    this.reloadPitch = this.reloadRoll = 0;
    this.handW = 0;
    this.releaseT = -1;
    this.wasReloading = false;
    this.leftW = this.rightW = this.magW = this.partTravel = 0;
    this.showKnife = this.showGrenade = this.magHidden = this.showLoader = false;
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
    // The third-person style of the reload (not the view's per-gun plans: the two never share code).
    const style = def.reloadStyle;
    this.reloadStyle = def.reloadType === 'shell' ? 'shell' : style === 'cylinder' ? 'cylinder' : style === 'belt_box' ? 'box' : style === 'mag_bolt' ? 'bolt' : 'mag';
    this.reloadHandgun = def.holdPose === 'pistol';
    this.reloadEmpty = !!empty;
    this.reloadT = 0;
    this.reloadDur = this.reloadStyle === 'shell' ? 1e9 : Math.max(0.6, empty ? def.reloadEmptyTime : def.reloadTime);
    // The sim's insert time: the magazine is back in the well on that tick.
    this.reloadA = this.reloadStyle === 'shell' ? 0 : Math.min(this.reloadDur, empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt);
    this.reloadFlagSeen = false;
    this.shellT = 0;
    this.shellStart = def.shellStartTime || 0.45;
    this.shellEach = def.shellTime || 0.55;
    this.cycleT = -1;
  }

  /**
   * Start a swing whose wind-up takes `wind` seconds (the attack's strikeDelay, or less).
   * @param {number} kind MELEE_KIND.* @param {boolean} held the knife is in the right hand (weapon 3)
   * @param {number} wind
   */
  melee(kind, held, wind) {
    // A slash of the knife in the hand answers a forehand that started within CHAIN_WINDOW with a
    // backhand; a stab, the quick melee from a gun or a pause starts over at the forehand.
    const slashLike = held && kind !== MELEE_KIND.STAB;
    this.slashSide = slashLike && this.lastSlashSide === 0 && this.clock - this.lastSlashAt <= CHAIN_WINDOW ? 1 : 0;
    this.lastSlashSide = slashLike ? this.slashSide : -1;
    this.lastSlashAt = this.clock;
    this.meleeT = 0;
    this.swingT = 0;
    this.meleeWind = wind;
    this.meleeKind = kind;
    this.meleeHeld = held;
    this.meleeWait = WAIT_NONE;
    this.reloadT = -1;
  }

  /** A swing seen on the view's flags at its first tick: start it, unless its strike event already did. */
  meleeSeen(kind, held) {
    const stab = kind === MELEE_KIND.STAB;
    if (this.meleeT >= 0 && this.meleeWait === WAIT_FLAG && (this.meleeKind === MELEE_KIND.STAB) === stab && this.meleeT < PAIR_WINDOW) {
      this.meleeWait = WAIT_NONE;
      return;
    }
    this.melee(kind, held, meleeParams(kind).strikeDelay);
    this.meleeWait = WAIT_STRIKE;
  }

  /**
   * A swing's strike event: the swing the flags started (it takes the event's exact kind), or one
   * they did not show, its wind-up hurried so the strike lands about when the view shows it.
   */
  meleeStruck(kind, held) {
    const stab = kind === MELEE_KIND.STAB;
    const attack = meleeParams(kind);
    const strike = attack.strikeDelay;
    if (this.meleeT >= 0 && this.meleeWait === WAIT_STRIKE && (this.meleeKind === MELEE_KIND.STAB) === stab) {
      this.meleeWait = WAIT_NONE;
      if (kind !== this.meleeKind) {
        // A V with the knife out looked like a slash on the flags: go on from the same point of the
        // swing (its phase) on the quick melee's clock, so the hand never jumps back.
        const was = meleeParams(this.meleeKind);
        const t = this.swingT;
        const phase = t < was.strikeDelay ? t / was.strikeDelay : 1 + (t - was.strikeDelay) / (was.swingTime - was.strikeDelay);
        this.swingT = phase < 1 ? phase * strike : strike + (phase - 1) * (attack.swingTime - strike);
        this.meleeT = this.swingT;
        this.meleeKind = kind;
      }
      this.meleeWind = strike;
      return;
    }
    // The view shows this strike about EVENT_LEAD from now: the wind-up gets that long, but never
    // under WIND_MIN of its own (a stab's draw-back must still read), and never longer than it.
    const floor = strike * WIND_MIN;
    const wind = EVENT_LEAD > floor ? EVENT_LEAD : floor;
    this.melee(kind, held, wind < strike ? wind : strike);
    this.meleeWait = WAIT_FLAG;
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
   * @param {{reloading: boolean, equip: boolean, melee: boolean, reviving?: boolean}} flags
   */
  advance(dt, flags) {
    // Recoil: a stiff, slightly under-damped spring; the flinch: pitch and roll. Integrated in equal
    // steps of at most SPRING_STEP: in one step a long frame makes them diverge (pose.js).
    const steps = dt > SPRING_STEP ? Math.ceil(dt / SPRING_STEP) : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.kickVel += (-this.kick * 900 - this.kickVel * 36) * h;
      this.kick += this.kickVel * h;
      this.flinchPV += (-this.flinchP * 420 - this.flinchPV * 20) * h;
      this.flinchP += this.flinchPV * h;
      this.flinchRV += (-this.flinchR * 420 - this.flinchRV * 20) * h;
      this.flinchR += this.flinchRV * h;
    }
    // A non-finite value (a flinch along an infinite or undefined direction) would never decay and
    // would leave every bone it feeds NaN: that spring goes back to rest. (x - x is 0 for any finite x.)
    let sum = this.kick + this.kickVel;
    if (sum - sum !== 0) this.kick = this.kickVel = 0;
    sum = this.flinchP + this.flinchPV;
    if (sum - sum !== 0) this.flinchP = this.flinchPV = 0;
    sum = this.flinchR + this.flinchRV;
    if (sum - sum !== 0) this.flinchR = this.flinchRV = 0;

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
    // A reload that let go of the support hand (here, or on a shot) eases it back to the gun; a
    // knife or a grenade that takes the hand takes it at once.
    const reloading = this.reloadT >= 0;
    if (reloading) this.releaseT = -1;
    else if (this.wasReloading) this.releaseT = this.handW > 0.01 ? 0 : -1;
    else if (this.releaseT >= 0) {
      this.releaseT += dt;
      if (this.releaseT >= RELOAD_RELEASE) this.releaseT = -1;
    }
    if (this.meleeT >= 0 || this.throwT >= 0 || this.cook > 0.05) this.releaseT = -1;
    this.wasReloading = reloading;
    // A revolver's extra tilt (below) rides on the reload posture, so the posture holds until that
    // tilt has eased off: both come down at reloadW's rate, one after the other, and a switch or a
    // melee mid-reload never snaps the muzzle (each frame turns it no more than the posture's own
    // ease-out does).
    const tilted = Math.abs(this.reloadPitch) + Math.abs(this.reloadRoll) > 0.02;
    const reloadOn = this.reloadT >= 0 || flags.reloading || tilted;
    this.reloadW += ((reloadOn ? 1 : 0) - this.reloadW) * Math.min(1, dt * 9);
    if (this.reloadT < 0 || this.reloadStyle !== 'cylinder') {
      const k = tilted ? 1 - Math.min(1, dt * 9) : 0;
      this.reloadPitch *= k;
      this.reloadRoll *= k;
    } else {
      // The revolver tips muzzle up for the ejector, comes down a little for the loader, and the
      // wrist flicks the cylinder shut on the sound's beat (cylinderBeats of the view, mirrored).
      const t = this.reloadT;
      const A = Math.max(1e-3, this.reloadA);
      const D = Math.max(1e-3, this.reloadDur - A);
      this.reloadPitch = 0.5 * smooth(ramp(t, 0.05 * A, 0.2 * A)) - 0.35 * smooth(ramp(t, 0.7 * A, 0.85 * A)) - 0.15 * smooth(ramp(t, A, A + 0.7 * D));
      const shut = A + CYL_SHUT * D;
      this.reloadRoll = -0.3 * bump01(ramp(t, shut - 0.08, shut + 0.12), 0.4);
    }

    if (this.cycleT >= 0) {
      this.cycleT += dt;
      // A pump waits for the support hand a cut shell loop is still bringing back from the belt
      // (RELOAD_RELEASE): it racks once the hand is on it, not under an empty fore-end.
      const travelFrom = this.cycleDelay + 0.05 * this.cycleDur;
      if (this.cycleKind === 'pump' && this.releaseT >= 0 && this.cycleT > travelFrom) this.cycleT = travelFrom;
      if (this.cycleT >= this.cycleDelay + this.cycleDur) this.cycleT = -1;
    }
    // Each kind on its own clock (meleeParams): the quick melee, the knife's slash and its stab.
    // swingT is the time on that clock: the wind-up stretched from meleeWind to strikeDelay, then
    // the rest of the swing as it comes.
    this.clock += dt;
    const attack = meleeParams(this.meleeKind);
    if (this.meleeT >= 0) {
      this.meleeT += dt;
      const wind = this.meleeWind;
      this.swingT = this.meleeT < wind ? (this.meleeT * attack.strikeDelay) / wind : attack.strikeDelay + this.meleeT - wind;
      if (this.swingT >= attack.swingTime) this.meleeT = -1;
    }
    this.throwLock = Math.max(0, this.throwLock - dt);
    if (this.throwT >= 0) {
      this.throwT += dt;
      if (this.throwT >= THROW_TIME) this.throwT = -1;
    }
    const cooking = flags.equip && this.throwT < 0 && this.throwLock <= 0;
    this.cook += ((cooking ? 1 : 0) - this.cook) * Math.min(1, dt * (cooking ? 10 : 14));

    let yaw = 0;
    let pitch = 0;
    let lower = 0;
    this.strikeW = 0;
    if (this.meleeT >= 0 && this.meleeHeld) {
      // The knife in the right hand: its keys carry the torso.
      this.heldSwing();
      yaw += this.swingYaw;
      pitch += this.swingPitch;
    } else if (this.meleeT >= 0) {
      // The quick melee's knife in the left hand. Torso follows the left arm: wind up to the left,
      // swing through to the right.
      const u = this.swingT / attack.swingTime;
      const wind = attack.strikeDelay / attack.swingTime;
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
    // Revive channel (6.4): bent over the downed teammate, gun lowered, hands down at the work.
    // An action that owns the hands (reload, melee, throw, cycle) takes the pose back.
    const reviveOn = !!flags.reviving && !this.busy;
    this.reviveW += ((reviveOn ? 1 : 0) - this.reviveW) * Math.min(1, dt * 8);
    pitch -= 0.5 * this.reviveW;
    lower = Math.max(lower, this.reviveW);
    this.torsoYaw = yaw;
    this.torsoPitch = pitch;
    this.lowerW = lower;
  }

  /** The knife in the right hand: this frame's pose of its swing (SLASH / STAB keys) and the torso's turn. */
  heldSwing() {
    const attack = meleeParams(this.meleeKind);
    const keys = this.meleeKind === MELEE_KIND.STAB ? STAB : this.slashSide === 1 ? BACKHAND : SLASH;
    const t = this.swingT;
    const strike = attack.strikeDelay;
    const phase = t < strike ? t / strike : 1 + (t - strike) / (attack.swingTime - strike);
    let k = 1;
    while (k < keys.length - 1 && keys[k].phase < phase) k++;
    const a = keys[k - 1];
    const b = keys[k];
    let u = (phase - a.phase) / (b.phase - a.phase);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    if (b.ease === EASE_IN) u *= u;
    else if (b.ease === EASE_OUT) u = 1 - (1 - u) * (1 - u);
    else u = u * u * (3 - 2 * u);
    BLEND[0] = u;
    lerpBy(this.strikePos.copy(a.pos), b.pos);
    slerpBy(this.strikeQ.copy(a.q), b.q);
    // Every swing starts and ends in the hold, so it is taken whole.
    this.strikeW = 1;
    this.swingYaw = a.yaw + (b.yaw - a.yaw) * u;
    this.swingPitch = a.pitch + (b.pitch - a.pitch) * u;
  }

  /**
   * The firing hand on the bolt handle, lifted `lift` and drawn back `back` (metres, weapon
   * space): `rightPos`. Shared by the post-shot cycle and the bolt gun's reload.
   */
  boltHand(f, w, lift, back) {
    const part = w.parts.bolt;
    const g = part?.userData.grab || GRAB_BOLT;
    const rest = w.rest.bolt || part?.position;
    if (rest) _a.set(rest.x + g[0], rest.y + g[1], rest.z + g[2]);
    else _a.set(0.05, 0.06, -0.02);
    _a.y += lift;
    _a.z += back;
    this.rightPos.copy(_a).applyQuaternion(f.Qw).add(f.G);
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
    this.showLoader = false;
    this.leftAnchor = false;
    const w = f.weapon;

    // ---- reload ---------------------------------------------------------------
    if (this.reloadT >= 0 && w) {
      this.leftQuat.copy(f.Qw).multiply(Q_MAG);
      if (this.reloadStyle === 'shell') {
        // Shells go from the front of the belt into the loading port, one per `shellEach`.
        const port = w.object.userData?.anchors?.port;
        if (port) _a.copy(port.position);
        else _a.set(0, 0, -0.14);
        _a.applyQuaternion(f.Qw).add(f.G);
        _b.copy(SHELLS).applyQuaternion(f.chestQ).add(f.chest);
        const u = (Math.max(0, this.shellT - this.shellStart * 0.4) % this.shellEach) / this.shellEach;
        // Up to the port by 0.55 of the shell, pushed home, back down from 0.6 (a return over 0.3 threw the elbow 8 cm a frame).
        const toPort = u < 0.55 ? smooth(u / 0.55) : 1 - smooth((u - 0.6) / 0.4);
        this.leftPos.copy(_b);
        BLEND[0] = toPort;
        lerpBy(this.leftPos, _a);
        // The hand leaves the fore-end over SHELL_REACH: the belt is the far end of the body from it.
        this.leftW = smooth(this.shellT / SHELL_REACH);
      } else {
        // Keyed to the sim's insert time A (the magazine is back in the well on that tick) and to
        // D, the time after it, like the first-person reload and its sounds.
        const t = this.reloadT;
        const A = Math.max(1e-3, this.reloadA);
        const D = Math.max(1e-3, this.reloadDur - A);
        const mag = w.parts.mag || w.parts.cylinder || null;
        // The well point: where the hand takes the magazine, weapon space (left of its lower third).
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
        if (this.reloadStyle === 'box') this.boxHands(f, w, t, A, D, wx, wy, wz);
        else if (this.reloadStyle === 'cylinder') this.cylinderHands(f, w, t, A, D, wx, wy, wz);
        else if (this.reloadHandgun && w.parts.mag) this.pistolHands(f, w, t, A, D, wx, wy, wz);
        else this.magHands(f, w, t, A, D, wx, wy, wz);
      }
      // Kept in the chest's frame for a release (advance()): the hand stays with the body, not
      // with the gun, which is coming out of its reload posture at the same time.
      this.handW = this.leftW;
      _rq.copy(f.chestQ).conjugate();
      this.handPos.copy(this.leftPos).sub(f.chest).applyQuaternion(_rq);
      this.handQ.copy(_rq).multiply(this.leftQuat);
      // A handgun's magazine that is falling (pistolHands) is not in the hand: a cut leaves it to
      // vanish with the reload split, never to ride back up from the floor with the release.
      this.handMagW = this.dropLatched ? 0 : this.magW;
      this.handMagPos.copy(this.magPos);
    } else if (this.releaseT >= 0 && w) {
      // Let go part way: from where the hand was, back onto the gun; a magazine in it rides home
      // with it, drawn (it may have been in the pouch, hidden, when the reload was cut).
      const k = 1 - smooth(this.releaseT / RELOAD_RELEASE);
      this.leftPos.copy(this.handPos).applyQuaternion(f.chestQ).add(f.chest);
      this.leftQuat.copy(f.chestQ).multiply(this.handQ);
      this.leftW = this.handW * k;
      if (this.handMagW > 0) {
        this.magW = this.handMagW * k;
        this.magPos.copy(this.handMagPos);
      }
    }
    this.cycleHands(f, w);
    this.reviveHands(f);
  }

  /**
   * The revive channel's hands (6.4): both leave the gun and reach down-forward to the downed
   * teammate, with a small compression bob. Only while no action owns the hands (reviveW already
   * yields to those in advance()).
   * @param {object} f the hands frame (chest / chestQ, model space)
   */
  reviveHands(f) {
    if (this.reviveW <= 0.001 || this.busy) return;
    const bob = Math.sin(this.clock * 9.4) * 0.018;
    this.leftPos.set(-0.06, -0.32 + bob, -0.38).applyQuaternion(f.chestQ).add(f.chest);
    ANG[0] = 0.75;
    ANG[1] = 0;
    ANG[2] = 0.15;
    quatYXZ(_q);
    this.leftQuat.copy(f.chestQ).multiply(_q);
    this.leftAnchor = false;
    this.leftW = Math.max(this.leftW, this.reviveW);
    this.rightPos.set(0.08, -0.34 + bob, -0.36).applyQuaternion(f.chestQ).add(f.chest);
    this.rightW = Math.max(this.rightW, this.reviveW);
  }

  /** The magazine styles (and the bolt gun's bolt hand): a magazine to the chest pouch and back. */
  magHands(f, w, t, A, D, wx, wy, wz) {
    {
      {
        _b.copy(POUCH).applyQuaternion(f.chestQ).add(f.chest);
        // At the well by 0.14 A, pulled 15 cm down by 0.28 A, at the pouch over [0.45 A, 0.55 A],
        // back under the well by 0.85 A and up into it on A.
        const out = smooth(ramp(t, 0.14 * A, 0.28 * A)) * (1 - smooth(ramp(t, 0.85 * A, A)));
        const toPouch = smooth(ramp(t, 0.28 * A, 0.45 * A)) * (1 - smooth(ramp(t, 0.55 * A, 0.85 * A)));
        this.leftPos.x = wx;
        this.leftPos.y = wy - 0.15 * out;
        this.leftPos.z = wz + 0.02 * out;
        this.leftPos.applyQuaternion(f.Qw).add(f.G);
        BLEND[0] = toPouch;
        lerpBy(this.leftPos, _b);
        const action = this.reloadEmpty && this.reloadStyle !== 'bolt' ? w.parts.bolt || w.parts.slide : null;
        if (action) {
          // Empty: up to the bolt (a pistol: overhand to the slide's rear), drawn back and let go,
          // inside [A + 0.3 D, A + 0.6 D], the window that holds every gun's own action beat.
          const reach = smooth(ramp(t, A + 0.12 * D, A + 0.3 * D));
          const g = action.userData.grab || GRAB_HANDLE;
          const rest = w.rest.bolt || w.rest.slide || action.position;
          const pull = (this.reloadHandgun ? 0.04 : 0.05) * smooth(ramp(t, A + 0.3 * D, A + 0.45 * D)) * (1 - cubic(ramp(t, A + 0.5 * D, A + 0.55 * D)));
          _a.x = rest.x + g[0];
          _a.y = rest.y + g[1] + (this.reloadHandgun ? 0.01 : 0);
          _a.z = rest.z + g[2] + pull;
          _a.applyQuaternion(f.Qw).add(f.G);
          BLEND[0] = reach;
          lerpBy(this.leftPos, _a);
          if (w.parts.bolt) this.partTravel = pull;
        }
        const back = this.reloadEmpty && this.reloadStyle !== 'bolt' ? ramp(t, A + 0.62 * D, A + 0.9 * D) : ramp(t, A + 0.1 * D, A + 0.6 * D);
        this.leftW = cubic(ramp(t, 0, 0.12 * A)) * (1 - cubic(back));
        // The magazine rides in the hand between leaving the well and going back into it.
        this.magW = w.parts.mag && w.rest.mag ? cubic(ramp(t, 0.13 * A, 0.15 * A)) * (1 - cubic(ramp(t, 0.97 * A, A))) : 0;
        this.magHidden = t > 0.4 * A && t < 0.55 * A;
        if (this.magW > 0) {
          _a.copy(this.leftPos).sub(f.G).applyQuaternion(_q.copy(f.Qw).conjugate());
          this.magPos.x = _a.x - wx;
          this.magPos.y = _a.y - wy;
          this.magPos.z = _a.z - wz;
        }
        if (this.reloadStyle === 'bolt' && this.reloadEmpty) {
          // The bolt gun's empty reload: the firing hand lifts the handle and draws the bolt
          // before the magazine comes out, and pushes it home and locks it after the fresh one is in.
          const travel = w.parts.bolt?.userData.travel ?? 0.08;
          const lift = 0.03 * cubic(ramp(t, 0.1 * A, 0.15 * A)) * (1 - cubic(ramp(t, A + 0.25 * D, A + 0.32 * D)));
          this.partTravel = travel * cubic(ramp(t, 0.15 * A, 0.28 * A)) * (1 - cubic(ramp(t, A + 0.1 * D, A + 0.25 * D)));
          this.boltHand(f, w, lift, this.partTravel);
          this.rightW =
            cubic(ramp(t, 0.02 * A, 0.1 * A)) * (1 - cubic(ramp(t, 0.3 * A, 0.4 * A))) + cubic(ramp(t, A, A + 0.1 * D)) * (1 - cubic(ramp(t, A + 0.35 * D, A + 0.5 * D)));
        }
      }
    }
  }

  /**
   * A handgun's magazine (the P9): the thumb lets the empty one go at PISTOL_DROP A and it falls
   * free to the ground (straight down in the body's frame from where the well was, hidden when it
   * lands), while the support hand goes down to the belt at the left hip for a fresh one, brings
   * it up under the well and drives it home on A. Empty: up and over to the slide's rear, a short
   * pull, let go: the slide runs home on its beat (A + PISTOL_RACK D, as the first person and the
   * sound have it), then back onto the grip.
   */
  pistolHands(f, w, t, A, D, wx, wy, wz) {
    const drop = PISTOL_DROP * A;
    // The hand: off the grip and down to the belt, a beat there, up under the well, home on A.
    _b.copy(BELT).applyQuaternion(f.chestQ).add(f.chest);
    this.leftPos.set(wx, wy - 0.05, wz + 0.02).applyQuaternion(f.Qw).add(f.G);
    BLEND[0] = smooth(ramp(t, 0.06 * A, 0.38 * A)) * (1 - smooth(ramp(t, 0.5 * A, 0.84 * A)));
    lerpBy(this.leftPos, _b);
    _a.set(wx, wy, wz).applyQuaternion(f.Qw).add(f.G);
    toward(this.leftPos, _a, ramp(t, 0.84 * A, A) ** 2);
    const action = this.reloadEmpty ? w.parts.slide || w.parts.bolt : null;
    if (action) {
      const rack = A + PISTOL_RACK * D;
      const g = action.userData.grab || GRAB_HANDLE;
      const rest = w.rest.slide || w.rest.bolt || action.position;
      const pull = 0.03 * smooth(ramp(t, rack - 0.12 * D, rack - 0.04 * D)) * (1 - cubic(ramp(t, rack - 0.04 * D, rack)));
      _a.set(rest.x + g[0], rest.y + g[1] + 0.01, rest.z + g[2] + pull).applyQuaternion(f.Qw).add(f.G);
      BLEND[0] = smooth(ramp(t, A + 0.06 * D, rack - 0.12 * D)) * (1 - smooth(ramp(t, rack + 0.08 * D, A + 0.7 * D)));
      lerpBy(this.leftPos, _a);
      this.partTravel = pull;
    }
    const back = this.reloadEmpty ? ramp(t, A + 0.6 * D, A + 0.9 * D) : ramp(t, A + 0.1 * D, A + 0.6 * D);
    this.leftW = cubic(ramp(t, 0, 0.1 * A)) * (1 - cubic(back));
    const mag = w.parts.mag && w.rest.mag ? w.rest.mag : null;
    if (!mag) return;
    if (t >= drop && t < 0.5 * A) {
      // Falling: from where the magazine sat when it was let go, straight down in the body's frame
      // (flicked out of the well: it leaves at 1.3 m/s, then gravity).
      if (!this.dropLatched) {
        this.dropFrom.copy(mag).applyQuaternion(f.Qw).add(f.G);
        this.dropLatched = true;
      }
      const u = t - drop;
      _a.copy(this.dropFrom);
      _a.y -= 1.3 * u + 4.9 * u * u;
      this.magHidden = _a.y < 0.04;
      this.magW = 1;
      // magPos is the offset from the rest place, in the weapon's frame.
      this.magPos.copy(_a).sub(f.G).applyQuaternion(_q.copy(f.Qw).conjugate()).sub(mag);
      return;
    }
    this.dropLatched = false;
    // The fresh one rides in the hand from the belt up into the well, seated on A.
    this.magW = cubic(ramp(t, 0.5 * A, 0.52 * A)) * (1 - cubic(ramp(t, 0.97 * A, A)));
    this.magHidden = t > drop && t < 0.52 * A;
    if (this.magW > 0) {
      _a.copy(this.leftPos).sub(f.G).applyQuaternion(_q.copy(f.Qw).conjugate());
      this.magPos.set(_a.x - wx, _a.y - wy, _a.z - wz);
    }
  }

  /**
   * The belt-fed LMG: the left hand goes high to the feed cover and lifts it, down to the box
   * under the gun and pulls it, away low by the hip for a fresh one, back with it onto the mount
   * on A, up to the tray to lay the belt, onto the cover and slams it shut on the sound's beat;
   * empty adds the cocking handle. The cover and the box cannot move at LOD 1 (merged into the
   * body): the read is the hand going high, low, high again.
   */
  boxHands(f, w, t, A, D, wx, wy, wz) {
    const cover = w.parts.cover;
    // The cover point: its grab (the rear lip) on a model that has the cover, else above the receiver.
    if (cover) {
      _c.copy(cover.position);
      const g = cover.userData.grab;
      if (g) _c.set(_c.x + g[0], _c.y + g[1], _c.z + g[2]);
    } else _c.set(-0.01, 0.1, -0.2);
    // The tray: beside the feed way, just behind the cover's hinge.
    if (cover) _d.set(cover.position.x - 0.03, cover.position.y, cover.position.z + 0.06);
    else _d.set(-0.04, 0.08, -0.25);
    const slam = A + 0.38 * D;
    const p = this.leftPos.copy(_c);
    _a.set(0, 0.08, 0);
    toward(p, _b.copy(_c).add(_a), cubic(ramp(t, 0.16 * A, 0.22 * A)));
    toward(p, _b.set(wx, wy, wz), smooth(ramp(t, 0.26 * A, 0.38 * A)));
    toward(p, _b.set(wx, wy - 0.15, wz + 0.02), smooth(ramp(t, 0.38 * A, 0.5 * A)));
    toward(p, _b.set(wx, wy, wz), smooth(ramp(t, 0.85 * A, A)));
    toward(p, _d, smooth(ramp(t, A + 0.05 * D, A + 0.2 * D)));
    toward(p, _b.copy(_c).add(_a.set(0, 0.06, 0)), smooth(ramp(t, A + 0.22 * D, A + 0.32 * D)));
    // The slam: 6 cm down onto the cover, ending on its beat.
    toward(p, _c, ramp(t, slam - 0.06, slam) ** 2);
    const bolt = this.reloadEmpty ? w.parts.bolt : null;
    if (bolt) {
      const g = bolt.userData.grab || GRAB_HANDLE;
      const rest = w.rest.bolt || bolt.position;
      const pull = (bolt.userData.travel ?? 0.08) * smooth(ramp(t, A + 0.56 * D, A + 0.66 * D)) * (1 - cubic(ramp(t, A + 0.66 * D, A + 0.7 * D)));
      toward(p, _b.set(rest.x + g[0], rest.y + g[1], rest.z + g[2] + pull), smooth(ramp(t, A + 0.46 * D, A + 0.56 * D)));
      this.partTravel = pull;
    }
    p.applyQuaternion(f.Qw).add(f.G);
    // Away low by the hip for the fresh box, and back.
    _b.copy(BELT).applyQuaternion(f.chestQ).add(f.chest);
    BLEND[0] = smooth(ramp(t, 0.5 * A, 0.62 * A)) * (1 - smooth(ramp(t, 0.72 * A, 0.85 * A)));
    lerpBy(p, _b);
    const back = this.reloadEmpty ? ramp(t, A + 0.72 * D, A + 0.92 * D) : ramp(t, A + 0.45 * D, A + 0.85 * D);
    this.leftW = cubic(ramp(t, 0.04 * A, 0.16 * A)) * (1 - cubic(back));
    // The box rides in the hand from its mount to the hip and back onto the mount on A.
    this.magW = w.parts.mag && w.rest.mag ? cubic(ramp(t, 0.37 * A, 0.39 * A)) * (1 - cubic(ramp(t, 0.97 * A, A))) : 0;
    this.magHidden = t > 0.55 * A && t < 0.75 * A;
    if (this.magW > 0) {
      _a.copy(p).sub(f.G).applyQuaternion(_q.copy(f.Qw).conjugate());
      this.magPos.set(_a.x - wx, _a.y - wy, _a.z - wz);
    }
  }

  /**
   * The revolver: the support hand cradles under the cylinder, strikes the ejector rod on the
   * sound's beat, goes down to the belt for a speed loader, brings it up into the cylinder on A,
   * twists it and drops it, and goes back to the grip; the muzzle-up posture and the flick are
   * reloadPitch / reloadRoll (advance()).
   */
  cylinderHands(f, w, t, A, D, wx, wy, wz) {
    const eject = CYL_EJECT * A;
    const p = this.leftPos.set(wx, wy - 0.03, wz);
    // The ejector stroke: up in front of the cylinder, then the palm back along the rod.
    toward(p, _b.set(wx, wy + 0.01, wz - 0.13), smooth(ramp(t, eject - 0.16, eject - 0.06)));
    toward(p, _b.set(wx, wy + 0.01, wz - 0.08), ramp(t, eject - 0.06, eject) ** 2);
    toward(p, _b.set(wx, wy, wz), smooth(ramp(t, eject + 0.05, 0.4 * A)));
    p.applyQuaternion(f.Qw).add(f.G);
    // Down to the belt for the loader, and up with it into the cylinder by A.
    _b.copy(BELT).applyQuaternion(f.chestQ).add(f.chest);
    BLEND[0] = smooth(ramp(t, 0.4 * A, 0.55 * A)) * (1 - smooth(ramp(t, 0.6 * A, 0.9 * A)));
    lerpBy(p, _b);
    // The twist after the insert: the hand turns the loader about the chamber axis.
    _q.setFromAxisAngle(_a.copy(AXIS_Z).applyQuaternion(f.Qw), -0.6 * smooth(ramp(t, A, A + 0.1 * D)));
    this.leftQuat.premultiply(_q);
    this.leftW = cubic(ramp(t, 0.02 * A, 0.15 * A)) * (1 - cubic(ramp(t, A + 0.3 * D, A + 0.8 * D)));
    this.showLoader = t >= 0.55 * A && t < A + 0.15 * D;
    this.magW = 0;
  }

  /** The pump / bolt cycle after a shot, the quick melee's knife and the grenade. */
  cycleHands(f, w) {
    // ---- pump / bolt ----------------------------------------------------------
    if (this.cycleT >= 0 && w) {
      const u = Math.max(0, this.cycleT - this.cycleDelay) / this.cycleDur;
      if (this.cycleKind === 'pump') {
        // The left hand rides the fore-end back and forward.
        this.partTravel = (w.parts.pump?.userData.travel ?? 0.09) * cubic(ramp(u, 0.05, 0.3)) * (1 - cubic(ramp(u, 0.42, 0.72)));
      } else if (u > 0) {
        // The right hand leaves the grip, lifts the bolt handle, draws it back and closes it.
        this.partTravel = (w.parts.bolt?.userData.travel ?? 0.08) * cubic(ramp(u, 0.3, 0.5)) * (1 - cubic(ramp(u, 0.56, 0.76)));
        this.boltHand(f, w, 0.03 * cubic(ramp(u, 0.18, 0.3)) * (1 - cubic(ramp(u, 0.78, 0.88))), this.partTravel);
        this.rightW = cubic(ramp(u, 0.02, 0.2)) * (1 - cubic(ramp(u, 0.84, 1)));
      }
    }

    // ---- the quick melee's knife (left hand) ---------------------------------------
    if (this.meleeT >= 0 && !this.meleeHeld) {
      const attack = meleeParams(this.meleeKind);
      const u = this.swingT / attack.swingTime;
      const wind = attack.strikeDelay / attack.swingTime;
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
