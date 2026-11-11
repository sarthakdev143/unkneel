// What the hands and the weapon's parts do: the idle hold, holster and draw,
// the manual bolt and pump cycles, the knife swing and the grenade throw.
// Reloads live in reloads.js. Every pose here is a pure function of the
// sampled state timers (sample.js); the cross-fade of choreo.js covers the
// frames where one action cuts into another. Every action starts from the
// idle hold and returns to it by itself.

import * as THREE from 'three';
import { RELOAD, EQUIP_PHASE, THROW_WINDUP, THROW_RECOVER } from '../../../shared/constants.js';
import { ACT } from './sample.js';
import { createKit, createSlot, setHand, gripOn, heldLocal, holdProp } from './choreo.js';
import { POSES, P } from './fingerPoses.js';
import { EASE, evalTrack, evalScalar, smooth, ramp, easeIn, easeOutBack, bump, frame, quatFromFingersPalm } from './mathx.js';
import { boltPulse, triggerPulse } from './recoil.js';
import { reloadPre, reloadPost, reloadKey } from './reloads.js';
import { LOCK_BACK } from './tuning.js';

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const track = new Float32Array(12);
const knife = frame();

// ------------------------------------------------------------------ cycle ---
// Pump: fractions of cycleTime. The casing leaves when the cycle starts, so the stroke opens at once.
const PUMP = [
  [0, 0, EASE.LIN],
  [0.05, 0, EASE.LIN],
  [0.3, 1, EASE.IO],
  [0.46, 1, EASE.LIN],
  [0.7, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];
// Manual bolt, fractions of cycleTime: lift, pull, pause, push, lock down.
const BOLT_LIFT = [
  [0, 0, EASE.LIN],
  [0.1, 1, EASE.OUT],
  [0.53, 1, EASE.LIN],
  [0.63, 0, EASE.IN],
  [1, 0, EASE.LIN],
];
const BOLT_PULL = [
  [0, 0, EASE.LIN],
  [0.09, 0, EASE.LIN],
  [0.27, 1, EASE.OUT],
  [0.35, 1, EASE.LIN],
  [0.53, 0, EASE.SNAP],
  [1, 0, EASE.LIN],
];

/** 0..1 fraction of the manual cycle (after the post-shot delay), or -1. */
function cycleFraction(S) {
  if (S.cycleT < 0) return -1;
  const x = S.cycleT - S.def.cycleDelay;
  return x <= 0 ? 0 : Math.min(1, x / S.def.cycleTime);
}

// ------------------------------------------------------------------ knife ---
// Seconds into the swing: knife grip position, blade direction, spine direction (camera space).
// A forward-grip slash. The hand drops under the frame for the knife while the gun goes down,
// comes up at the left edge with the blade standing out of the fist and sweeps left to right,
// edge leading; the blade crosses the centre as the strike lands (MELEE.strikeDelay).
const KNIFE = [
  [0, -0.26, -0.4, -0.3, -0.4, 0.75, -0.5, -0.7, -0.2, 0.68, EASE.LIN],
  [0.09, -0.3, -0.36, -0.32, -0.5, 0.75, -0.4, -0.7, -0.2, 0.68, EASE.LIN],
  [0.13, -0.3, -0.09, -0.42, -0.6, 0.75, -0.3, -0.7, -0.2, 0.68, EASE.OUT],
  [0.165, -0.09, -0.1, -0.48, -0.25, 0.85, -0.47, -0.8, -0.05, 0.6, EASE.IN],
  [0.21, 0.12, -0.13, -0.48, 0.25, 0.75, -0.6, -0.85, 0.2, 0.45, EASE.LIN],
  [0.27, 0.26, -0.19, -0.41, 0.7, 0.45, -0.55, -0.6, 0.6, 0.5, EASE.OUT],
  [0.36, 0.14, -0.42, -0.32, 0.6, 0, -0.8, -0.5, 0.6, 0.6, EASE.IO],
  [0.43, -0.1, -0.46, -0.26, 0.6, 0, -0.8, -0.5, 0.6, 0.6, EASE.IO],
];
/** The knife is out of sight (under the frame) before and after these times; the gun is down between them. */
const KNIFE_DOWN = 0.085;
const KNIFE_UP = 0.385;
// The gun drops out of the frame for the swing and comes back after it: x, y, z, pitch, yaw, roll.
const KNIFE_GUN = [
  [0, 0, 0, 0, 0, 0, 0, EASE.LIN],
  [KNIFE_DOWN, 0.07, -0.3, 0.09, -34, -14, -30, EASE.IO],
  [KNIFE_UP, 0.07, -0.3, 0.09, -34, -14, -30, EASE.LIN],
  [0.54, 0, 0, 0, 0, 0, 0, EASE.IO],
];
/** Left hand on the knife, blade out of the thumb side: fingers toward the edge, palm toward the knife's +X. */
const KNIFE_HAND = { at: [0, 0, 0], fingers: [0, -1, 0], palm: [1, 0, 0], contact: [0.004, -0.032, -0.074] };
const KNIFE_LOCAL = heldLocal(frame(), 1, KNIFE_HAND);

// ------------------------------------------------------------------ throw ---
// Right wrist: position, finger direction, palm direction (camera space). The whole throw
// reads inside the frame: the grenade comes up in the palm at the lower right, is cocked
// back to the upper right with the palm forward, and leaves over the top of the view.
const COOK = [0.17, -0.13, -0.38, 0.0, 0.86, -0.5, -0.8, 0.22, 0.38];
const WIND = [0.2, 0.0, -0.32, 0.12, 0.9, 0.42, -0.25, 0.42, -0.87];
const RELEASE = [0.13, -0.015, -0.41, 0, 0.5, -0.87, -0.1, -0.75, -0.65];
const FOLLOW = [0.09, -0.23, -0.48, -0.1, -0.35, -0.93, -0.2, -0.9, 0.3];
/** The gun held down out of the frame by the support hand while the other one throws. */
const THROW_GUN = [-0.05, -0.26, 0.07, -30, 20, 24];
/** Seconds for the gun to drop out of the frame, and for the hand to come up with the grenade. */
const FETCH = 0.08;
const RAISE = 0.2;
/** The grenade in the palm, fuze up beside the thumb (hand-bone frame). */
const GRENADE_LOCAL = frame();
GRENADE_LOCAL.p.set(0.004, -0.047, -0.07);
GRENADE_LOCAL.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

function vecFrame(out, v, o) {
  out.p.set(v[o], v[o + 1], v[o + 2]);
  quatFromFingersPalm(out.q, v[o + 3], v[o + 4], v[o + 5], v[o + 6], v[o + 7], v[o + 8]);
  return out;
}

export function createActions() {
  const kit = createKit();

  /** Parts that move by themselves: the self-loading action, the manual cycle, trigger and hammer. */
  function autoParts(S, recoil, ap) {
    const def = S.def;
    const parts = ap.parts;
    if (def.action === 'bolt' || def.action === 'slide') {
      parts.bolt = boltPulse(recoil.shotAge, def.fireInterval);
      if (S.ammo === 0 && S.reloadPhase === RELOAD.NONE) parts.bolt = Math.max(parts.bolt, LOCK_BACK);
    }
    const c = cycleFraction(S);
    if (c >= 0) {
      if (def.action === 'pump') parts.pump = evalScalar(PUMP, c);
      else if (def.action === 'bolt_manual') {
        parts.boltLift = evalScalar(BOLT_LIFT, c);
        parts.bolt = evalScalar(BOLT_PULL, c);
      }
    }
    parts.trigger = triggerPulse(Math.min(recoil.shotAge, recoil.dryAge));
    // A magazine that has run dry shows no cartridges (reloads say when the fresh one is in the hand).
    ap.mag.rounds = S.ammo > 0;
    if (def.action === 'cylinder') {
      // The cylinder indexes one chamber after each shot; the hammer rebounds.
      parts.spin = recoil.shotAge < 0.12 ? smooth(recoil.shotAge / 0.12) * (Math.PI / 3) : 0;
      parts.hammer = 0.3 * bump(recoil.shotAge / 0.14, 0.3);
    }
  }

  /** Pass 1: the gun's additive pose and any part an action drives itself. */
  function pre(S, w, ap) {
    const g = ap.gun;
    const handgun = w.tune.handgun;
    switch (S.act) {
      case ACT.HOLSTER: {
        const e = easeIn(S.switchU);
        g[0] = 0.02 * e;
        g[1] = (handgun ? -0.24 : -0.27) * e;
        g[2] = (handgun ? 0.1 : 0.06) * e;
        g[3] = (handgun ? -40 : -30) * e;
        g[4] = -6 * e;
        g[5] = -14 * e;
        ap.adsKeep = 1;
        break;
      }
      case ACT.DRAW: {
        const e = 1 - easeOutBack(S.switchU, 1.1);
        g[0] = 0.03 * e;
        g[1] = (handgun ? -0.22 : -0.28) * e;
        g[2] = (handgun ? 0.12 : 0.08) * e;
        g[3] = (handgun ? -36 : 24) * e;
        g[4] = (handgun ? 0 : -8) * e;
        g[5] = -18 * e;
        ap.adsKeep = 1;
        break;
      }
      case ACT.CYCLE: {
        const c = cycleFraction(S);
        if (S.def.action === 'pump') {
          // The stroke drags the gun back, the return shoves it forward.
          const back = ap.parts.pump;
          const slam = bump(ramp(c, 0.66, 0.9), 0.25);
          g[2] = 0.014 * back - 0.008 * slam;
          g[1] = -0.006 * back;
          g[3] = -2.2 * back + 1.4 * slam;
          g[5] = 3.5 * back;
          ap.adsKeep = 0.45;
        } else {
          // Cant the rifle over and bring it across so the bolt comes up into view under the hand.
          const tilt = smooth(ramp(S.cycleT, 0.02, S.def.cycleDelay + 0.04)) * (1 - smooth(ramp(c, 0.62, 0.95)));
          const pull = ap.parts.bolt;
          g[0] = -0.05 * tilt;
          g[1] = 0.04 * tilt;
          g[2] = -0.07 * tilt + 0.014 * pull;
          g[3] = 4 * tilt - 1.5 * pull;
          g[4] = 7 * tilt;
          g[5] = 24 * tilt;
          ap.adsKeep = 0.3;
        }
        break;
      }
      case ACT.MELEE:
        evalTrack(KNIFE_GUN, S.meleeT, g, 6);
        ap.gunHidden = S.meleeT >= KNIFE_DOWN && S.meleeT <= KNIFE_UP;
        ap.adsKeep = 1;
        break;
      case ACT.EQUIP: {
        const lower = equipLower(S);
        for (let i = 0; i < 6; i++) g[i] = THROW_GUN[i] * lower;
        ap.gunHidden = lower >= 0.999;
        ap.adsKeep = 1;
        break;
      }
      case ACT.RELOAD:
        reloadPre(S, w, ap);
        break;
      default:
    }
  }

  /** Seconds since the hand left the gun for the equipment (a frag keeps cooking through the wind-up). */
  function equipSince(S) {
    return Math.max(S.cookT, S.equipT);
  }

  /** How far the gun is lowered for a throw: 0..1 (1 = below the frame). */
  function equipLower(S) {
    if (S.equipPhase === EQUIP_PHASE.RECOVER) return 1 - smooth(ramp(S.equipT, THROW_RECOVER * 0.3, THROW_RECOVER * 0.96));
    return smooth(equipSince(S) / FETCH);
  }

  function meleeHands(S, ap) {
    const t = S.meleeT;
    evalTrack(KNIFE, t, track, 9);
    // Knife frame: model -Z is the blade, +Y the spine.
    _z.set(-track[3], -track[4], -track[5]).normalize();
    _y.set(track[6], track[7], track[8]);
    _y.addScaledVector(_z, -_y.dot(_z)).normalize();
    _x.crossVectors(_y, _z);
    _m.makeBasis(_x, _y, _z);
    knife.q.setFromRotationMatrix(_m);
    knife.p.set(track[0], track[1], track[2]);
    const held = kit.slot();
    gripOn(held, knife, 1, KNIFE_HAND.at, KNIFE_HAND.fingers, KNIFE_HAND.palm, KNIFE_HAND.contact);
    held.pose.set(POSES.fist);
    const guard = kit.target('gripL');
    const out = kit.slot();
    if (t < 0.4) kit.blend(out, guard, held, smooth(ramp(t, 0, KNIFE_DOWN)), -0.05, -0.05, 0.02);
    else kit.blend(out, held, guard, smooth(ramp(t, 0.4, 0.54)), -0.04, -0.03, 0);
    setHand(ap, 1, out);
    setHand(ap, 0, kit.target('gripR'));
    // In the fist from the moment the hand is under the frame until it is under it again.
    holdProp(ap, 'knife', 1, KNIFE_LOCAL, t > KNIFE_DOWN && t < KNIFE_UP - 0.01);
    ap.prop.solo = true;
  }

  const a = createSlot();
  const b = createSlot();
  function equipHands(S, ap) {
    const since = equipSince(S);
    const grip = kit.target('gripR');
    const cook = vecFrame(kit.slot(), COOK, 0);
    cook.pose.set(POSES.ball);
    // Down with the gun to the pouch, up again with the grenade: the dip keeps the hand under the frame while it appears.
    const raised = kit.blend(kit.slot(), grip, cook, smooth(since / RAISE), 0.02, -0.07, 0.04);
    const out = kit.slot();
    let holding = true;
    if (S.equipPhase === EQUIP_PHASE.COOK) {
      out.p.copy(raised.p);
      out.q.copy(raised.q);
      out.pose.set(raised.pose);
      // The fuse is burning: a tremor that grows as it runs down.
      const urgency = Math.min(1, S.cookT / 3) ** 2;
      out.p.x += Math.sin(S.cookT * 47) * 0.0012 * urgency;
      out.p.y += Math.sin(S.cookT * 39 + 1) * 0.0012 * urgency;
    } else if (S.equipPhase === EQUIP_PHASE.WINDUP) {
      const u = S.equipT / THROW_WINDUP;
      vecFrame(a, WIND, 0);
      a.pose.set(POSES.ball);
      vecFrame(b, RELEASE, 0);
      b.pose.set(POSES.ball);
      // A throw without a cook starts with the hand still on the grip: it stays under the frame
      // until the grenade is in it, then whips up.
      const lead = (0.7 * Math.max(0, FETCH - (since - S.equipT))) / THROW_WINDUP;
      if (u < 0.6) kit.blend(out, raised, a, smooth(ramp(u, lead, 0.6)), 0.02, 0.02, 0.02);
      else kit.blend(out, a, b, easeIn((u - 0.6) / 0.4), 0, 0.035, 0);
    } else {
      holding = false;
      const u = S.equipT / THROW_RECOVER;
      vecFrame(a, RELEASE, 0);
      a.pose.set(POSES.open);
      vecFrame(b, FOLLOW, 0);
      b.pose.set(POSES.relaxed);
      if (u < 0.26) kit.blend(out, a, b, 1 - (1 - u / 0.26) ** 2, 0, 0, -0.02);
      else kit.blend(out, b, grip, smooth(ramp(u, 0.26, 0.94)), 0.04, -0.03, 0.03);
    }
    setHand(ap, 0, out);
    setHand(ap, 1, kit.target('gripL'));
    // In the palm once the gun is down, until it leaves the hand at the end of the wind-up.
    holdProp(ap, S.equipId, 0, GRENADE_LOCAL, holding && since >= FETCH);
    ap.prop.solo = true;
  }

  /** Pass 2: hands, magazine and loose props, once the gun's frame is final. */
  function post(S, w, gun, ap, recoil) {
    kit.begin(w, gun);
    switch (S.act) {
      case ACT.DRAW: {
        // The support hand finds the fore-end as the weapon comes up.
        setHand(ap, 0, kit.target('gripR'));
        const join = smooth(ramp(S.switchU, w.tune.handgun ? 0.45 : 0.3, w.tune.handgun ? 0.9 : 0.78));
        setHand(ap, 1, kit.blend(kit.slot(), kit.target('lowL'), kit.target('gripL'), join, -0.03, 0.02, 0));
        break;
      }
      case ACT.CYCLE:
        if (S.def.action === 'bolt_manual') {
          const d = S.def.cycleDelay;
          const X = S.def.cycleTime;
          const keys = cycleKeys(d, X);
          setHand(ap, 0, kit.seq('gripR', keys, S.cycleT));
          setHand(ap, 1, kit.target('gripL'));
        } else {
          setHand(ap, 0, kit.target('gripR'));
          setHand(ap, 1, kit.target('gripL'));
        }
        break;
      case ACT.MELEE:
        meleeHands(S, ap);
        break;
      case ACT.EQUIP:
        equipHands(S, ap);
        break;
      case ACT.RELOAD:
        reloadPost(S, w, gun, ap, kit);
        break;
      default:
        setHand(ap, 0, kit.target('gripR'));
        setHand(ap, 1, kit.target('gripL'));
    }
    // The trigger finger follows the trigger while the firing hand is on the grip.
    if (S.act === ACT.IDLE || S.act === ACT.HOLSTER || S.act === ACT.DRAW || (S.act === ACT.CYCLE && S.def.action === 'pump')) {
      const pull = triggerPulse(Math.min(recoil.shotAge, recoil.dryAge));
      ap.hands[0].pose[P.FINGER + 2] += 0.16 * pull;
      ap.hands[0].pose[P.FINGER + 3] += 0.1 * pull;
    }
  }

  let cycleKeyCache = null;
  let cycleKeyFor = -1;
  /** Firing hand to the bolt knob during the post-shot delay, back to the grip once the bolt is locked. */
  function cycleKeys(d, X) {
    const sig = d * 1000 + X;
    if (cycleKeyFor !== sig) {
      cycleKeyFor = sig;
      cycleKeyCache = [
        [0.03, d + 0.01, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
        [d + X * 0.66, d + X * 0.93, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
      ];
    }
    return cycleKeyCache;
  }

  /**
   * Identity of the running action, for the cross-fade (a number: nothing is
   * allocated per frame). The manual cycle leaves the idle hold and returns to
   * it by itself, so it shares the idle key: a shot never starts a fade.
   */
  function key(S) {
    const act = S.act === ACT.CYCLE ? ACT.IDLE : S.act;
    return S.def.index * 100 + (act === ACT.RELOAD ? reloadKey(S) : act);
  }

  /** The idle hold, the pose every action starts from and returns to (a manual cycle is in it until the hand or the action moves). */
  function atRest(S) {
    return S.act === ACT.IDLE || (S.act === ACT.CYCLE && S.cycleT < 0.02);
  }

  return { autoParts, pre, post, key, atRest };
}
