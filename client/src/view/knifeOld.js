// The Old knife (CONTRACT 9.3 "Knife style", 9.8): the first-person knife as it was drawn before
// 2026-11-23, kept so that Training's K can put it on and the owner can compare it with the New one
// (knifeArc.js). A chunk only Training loads: game/knifeLab.js imports this file and hands its
// factory to core/knifeStyle.js (setOldKnife), which builds it with the rig's own helpers
// (actions.js setKnifeKit) the first time the Old knife is on. It imports nothing of the view's, so
// that nothing of the view's is split out of the first load for it. Every motion here is the one
// main drew, unchanged: one track per attack with an ease per key (a forehand, its backhand, the
// stab), the forehand's finish going home, the hit-stop's hold and quiver, the finisher of a kill.

import * as THREE from 'three';
import { MELEE_KIND } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';

/**
 * The rig's codes this file needs, copied so that it imports nothing of the view's: mathx.js EASE
 * and sample.js ACT (tests/viewmodel-choreo pins them equal).
 */
export const OLD_CODES = Object.freeze({
  EASE: Object.freeze({ IO: 0, LIN: 1, IN: 2, OUT: 3, BACK: 4, SOFT: 5, SNAP: 6 }),
  ACT: Object.freeze({ IDLE: 0, HOLSTER: 1, DRAW: 2, MELEE: 5 }),
});
const { EASE, ACT } = OLD_CODES;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const SL = meleeParams(MELEE_KIND.SLASH);
const ST = meleeParams(MELEE_KIND.STAB);
const QK = meleeParams(MELEE_KIND.QUICK);

/**
 * Where the forehand finishes, and the backhand starts: low in the middle-left of the view, the
 * blade up and toward the left, the edge turned to the right for the cut back. The knife waits
 * here KNIFE_REST_HOLD after a forehand (the next slash of a chain starts from it), then goes
 * home to the hold by KNIFE_REST_END (createKnifeRest keeps that clock: S.restT).
 */
const REST_L = [-0.05, -0.175, -0.38, -0.4, 0.8, -0.45, 0.71, 0.58, 0.4];
/** Seconds after a forehand ends that the knife waits in its finish, and by which it is home. */
export const KNIFE_REST_HOLD = 0.14;
export const KNIFE_REST_END = 0.4;
/**
 * The finisher of a kill, on its own clock from the confirmation (index.js): a beat of its own at
 * the bottom middle of the view, taken over from whatever the swing is doing and handed back to
 * it. The knife goes to the wound (the point into the view, just under the crosshair), the blade
 * turns hard in it and holds, then is pulled back out toward the body, untwisting. Rows: [t,
 * grip xyz, blade direction, ease]; the blade keeps the roll it had at the attack's contact (it
 * is swung onto each direction, never rolled), so the one turn the player sees is FINISH_TWIST
 * (degrees about the blade). FINISH_IN and FINISH_OUT: seconds to take over, and to hand back.
 */
const KNIFE_FINISH_KEYS = [
  [0, 0.055, -0.13, -0.43, -0.2, 0.4, -0.9, EASE.LIN],
  [0.17, 0.052, -0.126, -0.44, -0.2, 0.4, -0.9, EASE.OUT],
  [0.32, 0.12, -0.18, -0.33, -0.25, 0.4, -0.88, EASE.IO],
  [0.42, 0.13, -0.185, -0.33, -0.25, 0.4, -0.88, EASE.IO],
];
const FINISH_TWIST = [
  [0, 0, EASE.LIN],
  [0.09, 82, EASE.OUT],
  [0.17, 88, EASE.IO],
  [0.32, 25, EASE.IO],
  [0.42, 0, EASE.IO],
];
/** The share of the wrist's twist (FINISH_TWIST) the blade also turns about its own length. */
const FINISH_BLADE_TURN = 0.45;
const FINISH_IN = 0.06;
const FINISH_OUT = 0.26;
export const KNIFE_FINISH_TIME = KNIFE_FINISH_KEYS[KNIFE_FINISH_KEYS.length - 1][0];

/** Seconds of each attack (sim clock) during which the blade leaves a trail: its fastest frames, round the contact. */
const TRAIL_WINDOW = {
  [MELEE_KIND.SLASH]: [SL.strikeDelay - 0.02, SL.strikeDelay + 0.02],
  [MELEE_KIND.STAB]: [ST.strikeDelay - 0.025, ST.strikeDelay + 0.015],
};

/** Swing time -> time on the attack's track: the quick melee plays the slash on its own clock, contact on contact. */
function knifeTrackTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK) return t;
  if (t <= QK.strikeDelay) return t * (SL.strikeDelay / QK.strikeDelay);
  return SL.strikeDelay + (t - QK.strikeDelay) * ((SL.swingTime - SL.strikeDelay) / (QK.swingTime - QK.strikeDelay));
}
/** The inverse: track time -> swing time. */
function knifeSwingTime(kind, t) {
  if (kind !== MELEE_KIND.QUICK) return t;
  if (t <= SL.strikeDelay) return t * (QK.strikeDelay / SL.strikeDelay);
  return QK.strikeDelay + (t - SL.strikeDelay) * ((QK.swingTime - QK.strikeDelay) / (SL.swingTime - SL.strikeDelay));
}

/** Seconds of the swing (sim clock) during which the Old blade of attack `kind` leaves a trail. @param {number} kind @param {0|1} edge */
function trailWindow(kind, edge) {
  const w = TRAIL_WINDOW[kind === MELEE_KIND.STAB ? MELEE_KIND.STAB : MELEE_KIND.SLASH];
  return knifeSwingTime(kind, w[edge]);
}

/**
 * The Old knife, built with the rig's helpers (actions.js setKnifeKit: the hold, the draw and the
 * holster, how a track is compiled and played, the frame helpers).
 */
export function createOldKnife(kit) {
  const { STRAIGHT, KNIFE_LOCAL_R, HOLD, compileKnife, evalKnife, KNIFE_HOLD, KNIFE_DRAW, KNIFE_HOLSTER, evalScalar, smooth, ramp, frame, frameCopy, frameMul, frameToLocal, DEG } = kit;
  /**
   * The forehand slash: a fast diagonal, high right to low left, the edge leading. A short cock up
   * to the right (anticipation, decelerating into it), the cut accelerating through the middle of
   * the view at the strike, then a follow-through that decelerates on screen (the knife never
   * leaves the frame) and settles in its finish at the lower left, ready to cut back.
   */
  const KNIFE_SLASH_KEYS = [
    [0, ...HOLD, EASE.LIN],
    // the cock: up and back to the right, decelerating into it
    [SL.strikeDelay * 0.5, 0.18, -0.07, -0.34, -0.05, 0.92, -0.38, 0.85, 0.1, 0.5, EASE.OUT],
    // the cut: accelerating all the way to the strike, through the middle of the view
    [SL.strikeDelay, 0.06, -0.075, -0.38, -0.5, 0.25, -0.83, 0.7, 0.65, -0.1, EASE.SNAP],
    // the follow-through: carried on to the lower left and slowing down, on screen
    [SL.strikeDelay + 0.07, -0.14, -0.15, -0.37, -0.88, 0.05, -0.47, 0.39, -0.5, -0.78, EASE.OUT],
    // the finish: the blade comes back up, ready to cut back
    [SL.swingTime, ...REST_L, EASE.IO],
  ];
  /**
   * The backhand slash, the answer to a forehand in a chain: from the forehand's finish a short
   * cock down and further left, the wrist turned over, the cut rising through the middle of the
   * view at the strike, left to right, the edge leading; a follow-through up at the right that
   * decelerates on screen, then down into the hold.
   */
  const KNIFE_BACKHAND_KEYS = [
    [0, ...REST_L, EASE.LIN],
    // the cock: down and further left, the blade laid over to the left
    [SL.strikeDelay * 0.5, -0.11, -0.175, -0.37, -0.8, 0.2, -0.56, 0.41, -0.49, -0.77, EASE.OUT],
    // the cut: rising through the middle of the view to the right
    [SL.strikeDelay, 0.03, -0.09, -0.39, 0.25, 0.6, -0.76, 0.95, 0, 0.31, EASE.SNAP],
    // the follow-through: up at the right, slowing down, on screen
    [SL.strikeDelay + 0.07, 0.17, -0.06, -0.36, 0.45, 0.75, -0.48, 0.73, 0, 0.68, EASE.OUT],
    [SL.swingTime, ...HOLD, EASE.IO],
  ];
  /**
   * The stab, a thrust to the crosshair: the knife turns to point at the target and draws back low
   * at the right (a heavy, slow wind-up the player can see), a short coil, then the arm drives out
   * to the middle of the view, accelerating all the way to full reach at the strike, the blade
   * pointing into the view with its point on the crosshair; it sinks a little further, is snapped
   * back out, and settles in the hold.
   */
  const STAB_SET = [-0.33, 0.45, -0.83, 0.63, -0.43, 0.46];
  const STAB_LOW = [-0.32, 0.2, -0.93, 0.18, -0.95, -0.27];
  const STAB_IN = [-0.207, 0.22, -0.953, 0.82, -0.49, -0.29];
  const KNIFE_STAB_KEYS = [
    [0, ...HOLD, EASE.LIN],
    [ST.strikeDelay * 0.375, 0.16, -0.18, -0.37, ...STAB_SET, EASE.IO],
    [ST.strikeDelay * 0.72, 0.175, -0.13, -0.29, ...STAB_LOW, EASE.OUT],
    [ST.strikeDelay * 0.86, 0.18, -0.136, -0.28, ...STAB_LOW, EASE.IO],
    // Straight from the coil to the target (STRAIGHT): the point is fastest as it arrives.
    [ST.strikeDelay, 0.05, -0.065, -0.5, ...STAB_IN, EASE.IN, STRAIGHT],
    [ST.strikeDelay + 0.035, 0.0459, -0.0606, -0.519, ...STAB_IN, EASE.OUT],
    [ST.strikeDelay + 0.12, 0.155, -0.16, -0.33, ...STAB_SET, EASE.OUT],
    [ST.swingTime, ...HOLD, EASE.BACK],
  ];
  const KNIFE_SLASH = compileKnife(KNIFE_SLASH_KEYS);
  const KNIFE_BACKHAND = compileKnife(KNIFE_BACKHAND_KEYS);
  const KNIFE_STAB = compileKnife(KNIFE_STAB_KEYS);
  /** After a forehand: its finish, held, then home (S.restT seconds since the forehand ended). */
  const KNIFE_REST = compileKnife([
    [0, ...REST_L],
    [KNIFE_REST_HOLD, ...REST_L, EASE.LIN],
    [KNIFE_REST_END, ...HOLD, EASE.IO],
  ]);

  const _fb = new THREE.Vector3();
  const _fd = new THREE.Vector3();
  const _fs = new THREE.Quaternion();
  /** The finisher for an attack whose contact key is `contact`: its rows, the blade swung (never rolled) from the contact's. */
  function compileFinish(contact) {
    _fb.set(0, 0, -1).applyQuaternion(contact.q);
    return KNIFE_FINISH_KEYS.map((r) => {
      const f = frame();
      f.p.set(r[1], r[2], r[3]);
      _fs.setFromUnitVectors(_fb, _fd.set(r[4], r[5], r[6]).normalize());
      f.q.multiplyQuaternions(_fs, contact.q);
      return { t: r[0], p: f.p, q: f.q, ease: r[7], straight: false };
    });
  }
  const contactKey = (track, t) => track.find((k) => Math.abs(k.t - t) < 1e-9);
  const KNIFE_FINISH_SLASH = compileFinish(contactKey(KNIFE_SLASH, SL.strikeDelay));
  const KNIFE_FINISH_BACK = compileFinish(contactKey(KNIFE_BACKHAND, SL.strikeDelay));
  const KNIFE_FINISH_STAB = compileFinish(contactKey(KNIFE_STAB, ST.strikeDelay));

  const _fq = new THREE.Quaternion();
  const _finish = frame();
  const _twist = frame();
  const AXIS_Z = new THREE.Vector3(0, 0, 1);
  const AXIS_X = new THREE.Vector3(1, 0, 0);
  /** The hand in the knife's frame (inverse of KNIFE_LOCAL_R): the wrist, its +Z the forearm. */
  const HAND_IN_KNIFE = frameToLocal(frame(), KNIFE_LOCAL_R, frame());
  /**
   * Take the knife frame over into the finisher at `finT`: blended into its pose over FINISH_IN,
   * handed back to the swing from FINISH_OUT, all of it scaled by `amp` (a finisher cut short by
   * the next swing fades out instead of jumping).
   */
  function addFinisher(out, finT, amp, kind, side) {
    const w = amp * smooth(finT / FINISH_IN) * (1 - smooth(ramp(finT, FINISH_OUT, KNIFE_FINISH_TIME)));
    if (w <= 0) return out;
    evalKnife(kind === MELEE_KIND.STAB ? KNIFE_FINISH_STAB : side === 1 ? KNIFE_FINISH_BACK : KNIFE_FINISH_SLASH, finT, _finish);
    // The twist is the wrist's: the knife turns about the forearm (the hand's own Z through the
    // wrist), so the fist and the blade turn while the arm stays where it is.
    frameMul(_twist, _finish, HAND_IN_KNIFE);
    // A backhand's wrist turns the other way.
    const turn = (side === 1 && kind !== MELEE_KIND.STAB ? -1 : 1) * evalScalar(FINISH_TWIST, finT) * DEG;
    _twist.q.multiply(_fq.setFromAxisAngle(AXIS_Z, turn));
    frameMul(_finish, _twist, KNIFE_LOCAL_R);
    // ...and the blade turns in the wound about its own length too, a share of the wrist's turn.
    _finish.q.multiply(_fq.setFromAxisAngle(AXIS_Z, FINISH_BLADE_TURN * turn));
    out.p.lerp(_finish.p, w);
    out.q.slerp(_finish.q, w);
    return out;
  }

  /** The track of an attack: the stab, or the slash on the side of the chain it is (`side` 1: the backhand). */
  const attackTrack = (kind, side) => (kind === MELEE_KIND.STAB ? KNIFE_STAB : side === 1 ? KNIFE_BACKHAND : KNIFE_SLASH);

  const _biteQ = new THREE.Quaternion();
  /** How much the blade quivers in the target (rad, about the grip) at the peak of a hit-stop's bite: the point shivers a centimetre. */
  const BITE_TURN = 2.5 * DEG;

  /**
   * The Old knife as the hand holds it: the hold (or the forehand's finish going home, S.restT), the
   * draw and holster, an attack at `S.meleeT` on its side (S.side), the quiver of a hit-stop (S.bite),
   * plus the finisher while it plays.
   */
  function held(S, out) {
    switch (S.act) {
      case ACT.DRAW:
        evalKnife(KNIFE_DRAW, S.switchU, out);
        break;
      case ACT.HOLSTER:
        evalKnife(KNIFE_HOLSTER, S.switchU, out);
        break;
      case ACT.MELEE:
        evalKnife(attackTrack(S.meleeKind, S.side), knifeTrackTime(S.meleeKind, S.meleeT), out);
        break;
      default:
        if (S.act === ACT.IDLE && S.restT >= 0) evalKnife(KNIFE_REST, S.restT, out);
        else frameCopy(out, KNIFE_HOLD);
    }
    // The blade is held in the target and shivers there: a turn about the grip (the fist holds still).
    if (S.bite) out.q.multiply(_biteQ.setFromAxisAngle(AXIS_X, BITE_TURN * S.bite));
    if (S.finT >= 0 && S.finT < KNIFE_FINISH_TIME) addFinisher(out, S.finT, S.finAmp ?? 1, S.meleeKind, S.side);
    return out;
  }

  return Object.freeze({ held, trailWindow, createKnifeRest, createHitStop, hitStopFor, KNIFE_FINISH_TIME, KNIFE_REST_HOLD });
}

/**
 * The clock of the forehand's finish (S.restT): from the frame a forehand slash (or V with the
 * knife on that side) is over, while the knife stays idle, until it is home (KNIFE_REST_END).
 * Anything else the hands do ends it. View only: the sim's knife is simply idle.
 */
export function createKnifeRest() {
  let end = -1;
  let swung = false;
  let forehand = false;
  return {
    /** Before the knife is posed: `clock` is the view's animation clock (seconds). */
    update(S, clock) {
      if (!S.knife || S.act !== ACT.IDLE) {
        if (S.knife && S.act === ACT.MELEE) {
          swung = true;
          forehand = S.meleeKind !== MELEE_KIND.STAB && S.side !== 1;
        } else swung = false;
        end = -1;
        S.restT = -1;
        return S;
      }
      if (swung) {
        swung = false;
        end = forehand ? clock : -1;
      }
      if (end >= 0 && clock - end >= KNIFE_REST_END) end = -1;
      S.restT = end >= 0 ? Math.max(0, clock - end) : -1;
      return S;
    },
    reset() {
      end = -1;
      swung = false;
    },
  };
}

// -------------------------------------------------------------- the hit-stop ---
// When a knife strike lands, the first-person view holds the drawn swing at its contact pose for a
// beat, the blade quivering in the target, then catches up with the swing so that it is back on the
// sim's own clock when the swing ends. The beat is the blow's weight: the slash shortest, the stab
// longest, every one 30-60 ms. The hold is a lag on the swing clock the rig draws: the sim and every
// timer it owns run on untouched. Pure: no allocation, no clock of its own.

/** Milliseconds each attack holds when it lands: the slash, the quick melee, the stab. */
export const HIT_STOP_MS = Object.freeze({ [MELEE_KIND.SLASH]: 40, [MELEE_KIND.QUICK]: 50, [MELEE_KIND.STAB]: 60 });
/** Seconds of hold for an attack kind (anything unknown holds as the slash). */
export function hitStopFor(kind) {
  return (HIT_STOP_MS[kind] ?? HIT_STOP_MS[MELEE_KIND.SLASH]) / 1000;
}
/** A hold needs this much of the swing left after it to catch up without a lurch. */
const CATCH_UP_MIN = 0.06;
/** The quiver of the blade in the target: cycles a second. */
const BITE_HZ = 34;

export function createHitStop() {
  /** Swing time (seconds into the swing) at which the hold begins; -1: none this swing. */
  let start = -1;
  let hold = 0;
  let used = false;

  return {
    /**
     * A hit while the swing shows `t` seconds of `end` (its swingTime). The hold begins where the
     * blade makes contact (`at`, the attack's strikeDelay) if it has not got there yet (a frame
     * drawn a little before the strike tick carries on to it first), else where it is. Holds once
     * per swing (a second confirmation of the same strike adds nothing); a confirmation too late
     * to hold and still catch up by `end` is dropped.
     * @param {number} t @param {number} end @param {number} [seconds] the hold (hitStopFor) @param {number} [at] the contact
     * @returns {boolean} the hold was taken
     */
    trigger(t, end, seconds = hitStopFor(MELEE_KIND.SLASH), at = 0) {
      if (used || !(t >= 0)) return false;
      const from = Math.max(t, at);
      if (end - from < seconds + CATCH_UP_MIN) return false;
      start = from;
      hold = seconds;
      used = true;
      return true;
    },
    /** A new swing: its strike may hold again. */
    reset() {
      start = -1;
      used = false;
    },
    /**
     * Seconds the drawn swing is behind the sim's at swing time `t`: 0 until the contact, then it
     * grows 1:1 through the hold (the drawn swing stands still), then shrinks to 0 at `end`.
     */
    lag(t, end) {
      if (start < 0 || !(t > start)) return 0;
      const held = t - start;
      if (held <= hold) return held;
      return hold * clamp01((end - t) / (end - start - hold));
    },
    /**
     * The blade's quiver in the target at swing time `t` (the sim's): -1..1 through the hold,
     * dying away with it, 0 outside it.
     */
    bite(t) {
      if (start < 0 || !(t > start)) return 0;
      const held = t - start;
      if (held >= hold) return 0;
      return Math.sin(2 * Math.PI * BITE_HZ * held) * (1 - held / hold);
    },
  };
}

