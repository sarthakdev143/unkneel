// Foot state machine of the lower body (see locomotion.js): when a foot lifts,
// where it swings and where it lands. Plain functions over the Locomotion
// instance `L`, kept apart from the pelvis and leg solving.
//
//   cycleFoot   one foot of the running cycle, driven by its phase `f.u`
//   idleFoot    a standing foot: planted, or stepping back to its mark
//   startGait / stopGait / touchDown   transitions between the two

import * as THREE from 'three';
import { MOVE } from '../../../../shared/constants.js';
import { FOOT } from './rig.js';
import { STANCE_LEN, STANCE_LEN_CROUCH, HOME } from './gait.js';

/** A foot's swing starts from where it is: no step round the other foot carried into it. */
function rebase(f) {
  f.from.copy(f.pos);
  f.avoid = 0;
  f.avx = 0;
  f.avz = 0;
  f.gx = 0;
  f.gz = 0;
}

/**
 * The side-step shape a swing lifting off now takes (gait-2), times `keep`, into f.role: + lead, - trail, by the
 * sideways weight. (It writes the role, not returns it: a float returned from a call that is not inlined is boxed.)
 */
function setRole(L, f, keep) {
  f.role = (f.side * L.lat > 0 ? L.sideW : -L.sideW) * keep;
}

const _v = new THREE.Vector3();

export function startGait(L) {
  L.gait = true;
  // A foot lifted part way into its swing, or put down in mid-step: no jump in height or pitch (settleFeet).
  L.shifted = true;
  const fl = L.feet[0];
  const fr = L.feet[1];
  // The foot that trails along the direction of travel swings first.
  const leftBehind = fl.pos.x * L.tx + fl.pos.z * L.tz < fr.pos.x * L.tx + fr.pos.z * L.tz;
  L.phase = leftBehind ? 0.5 + L.duty / 2 : L.duty / 2;
  for (const f of L.feet) {
    const u = (L.phase + (f.index === 0 ? 0 : 0.5)) % 1;
    if (u >= L.duty) {
      f.planted = false;
      f.timed = false;
      rebase(f);
      f.fromYaw = f.yaw;
      f.gyFrom = f.gy;
      f.gyTo = f.gy;
      f.s0 = Math.min(0.9, (u - L.duty) / (1 - L.duty));
      f.k = 0;
      f.short = true;
      // (A swing started part way is that much less of a side-step: its move would be crammed into what is left.)
      setRole(L, f, 1 - f.s0);
      f.win = L.window;
    } else if (!f.planted) {
      f.planted = true;
      f.timed = false;
    }
  }
}

export function stopGait(L) {
  L.gait = false;
  // A swing taken over by a step from the ground up: no jump in height or pitch (settleFeet).
  L.shifted = true;
  for (const f of L.feet) {
    if (f.planted) continue;
    f.timed = true;
    rebase(f);
    f.fromYaw = f.yaw;
    f.gyFrom = f.gy;
    f.gyTo = f.gy;
    f.t = 0;
    f.dur = 0.16;
  }
  L.idleStepCool = 0.1;
}

/** Back on the ground after a jump, fall or slide: both feet step to where the stride wants them. */
export function touchDown(L) {
  for (const f of L.feet) {
    f.planted = false;
    f.timed = true;
    // The step starts under the foot as it hangs now (the ball is ahead of the ankle).
    f.from.set(f.ankle.x, 0, f.ankle.z - 0.1);
    f.pos.copy(f.from);
    f.ball.copy(f.from);
    f.avoid = 0;
    f.avx = 0;
    f.avz = 0;
    f.gx = 0;
    f.gz = 0;
    f.yaw = L.hipYaw;
    f.fromYaw = f.yaw;
    f.pitch = 0;
    f.lift = 0;
    f.tilt = 0;
    f.gy = 0;
    f.gyFrom = 0;
    L.probeX = f.from.x;
    L.probeZ = f.from.z;
    L.groundAt();
    f.gyTo = L.ground;
    f.t = 0;
    f.dur = 0.07 + f.index * 0.03;
    // (The landing has its own blend from the pose the foot hung in: footTarget.)
    f.holdY = 0;
    f.holdP = 0;
    f.lastY = NaN;
  }
  L.gait = false;
  L.idleStepCool = 0;
}

/** One foot of the running cycle; `f.u` is its own phase (0 = touchdown). */
export function cycleFoot(L, f, S) {
  const u = f.u;
  const d = L.duty;
  const stride = L.stride;
  // Every stance parameter is blended by the crouch weight: a foot in mid-swing never jumps.
  const crouch = S.crouch;
  const runAmt = Math.min(1, S.speed / MOVE.WALK_SPEED);
  const sprint = S.sprint;
  // (Blends are written out in this function: it is too long for every helper call to be inlined,
  // and a call that is not inlined boxes its float arguments.)
  const halfUp = 0.1 - 0.04 * runAmt - 0.015 * sprint;
  const half = halfUp + (0.125 - halfUp) * crouch;
  // gait-2: the lanes are on the hips' own axes (laneCos, laneSin; the old gait's at stepW 0), opened by the
  // side-step's spread.
  const cg = L.laneCos;
  const sg = L.laneSin;
  const lane = half + L.spread * 0.5;
  // Mark under the hip: to the side of the hips' facing, a little ahead of it.
  const hx = cg * f.side * lane - sg * 0.1;
  const hz = -sg * f.side * lane - cg * 0.1;
  // The back style (backAll): the mark further along, a shorter toe-off, the toes first.
  const back = L.backAll;
  const lead = (STANCE_LEN + (STANCE_LEN_CROUCH - STANCE_LEN) * crouch) * (0.42 + 0.08 * back);
  const rawX = hx + L.tx * lead;
  const rawZ = hz + L.tz * lead;
  // The foot points with the hips, turned toward a forward or backward diagonal (the sine of twice the
  // travel's angle to them: none straight ahead, straight back or square to the side).
  // (The old gait: 0.8 of its direction.)
  const yawOld = L.gaitYawOld * 0.8;
  const yawTarget = yawOld + (L.hipYaw - 0.8 * L.lat * L.fwd - yawOld) * L.stepW - f.side * 0.07;
  // A sideways step rolls the foot less (by the square of the sideways share).
  const flat = L.sideShare * L.sideShare * L.stepW;
  const off = (0.5 + 0.2 * runAmt + 0.12 * sprint) * (1 - 0.65 * back) * (1 - 0.4 * crouch) * (1 - 0.25 * flat);
  const strike = ((0.26 - 0.2 * sprint) * (1 - 0.6 * crouch) * (1 - back) - 0.2 * back) * (1 - 0.7 * flat);
  // For the reach guard (Locomotion.guardReach): this target, and the gait before gait-2's for the same way of
  // going (its lanes and feet on its own direction, its back switch, no roll taken off a sideways step).
  f.tgtX = rawX;
  f.tgtZ = rawZ;
  f.yawT = yawTarget;
  f.strikeT = strike;
  f.offT = off;
  {
    const backM = L.backOld ? 1 : 0;
    const cm = Math.cos(L.gaitYawOld);
    const sm = Math.sin(L.gaitYawOld);
    const leadM = (STANCE_LEN + (STANCE_LEN_CROUCH - STANCE_LEN) * crouch) * (0.42 + 0.08 * backM);
    f.mtX = cm * f.side * half - sm * 0.1 + L.tx * leadM;
    f.mtZ = -sm * f.side * half - cm * 0.1 + L.tz * leadM;
    f.myaw = yawOld - f.side * 0.07;
    f.moff = (0.5 + 0.2 * runAmt + 0.12 * sprint) * (1 - 0.65 * backM) * (1 - 0.4 * crouch);
    f.mstrike = (0.26 - 0.2 * sprint) * (1 - 0.6 * crouch) * (1 - backM) - 0.2 * backM;
  }
  // The landing the swing heads for: the target, shifted by the reach guard (with the step round's offset as it
  // stands: swinging, and on the touchdown frame, where the foot comes down with that offset; a planted foot
  // keeps the shift it landed with).
  if (u >= d || !f.planted) {
    L.guardReach(f);
    if (u < d) {
      // Touching down: where the guard puts it.
      f.gx = f.gTx;
      f.gz = f.gTz;
    } else {
      // In the swing the shift closes on the guard's as the swing closes on its landing (the share of what is
      // left this frame, as f.k): a jump in what the guard asks (a flag changing the gait) is spread over the
      // rest of the swing, and the foot lands with it.
      // (Twice the share, so it has closed before the last frame of the swing, whatever the frame times.)
      const rest = 1 - u + L.dphase;
      const share = rest > 1e-6 && 2 * L.dphase < rest ? (2 * L.dphase) / rest : 1;
      f.gx += (f.gTx - f.gx) * share;
      f.gz += (f.gTz - f.gz) * share;
    }
  }
  const tx = rawX + f.gx;
  const tz = rawZ + f.gz;

  // gait-2: a planted foot whose leg now needs more than the gait before gait-2 needs for this way of going
  // lets go here (Locomotion.overReach; never one the gait before gait-2 put down, stepW 0, in its gait).
  if (f.planted && u < d && (L.stepW > 0.02 || f.landW > 0.02)) {
    const sg0 = u / d;
    const rl = sg0 > 0.5 ? (sg0 - 0.5) * 2 : 0;
    f.relP = sg0 < 0.2 ? strike * (1 - sg0 / 0.2) : -off * rl * rl * (3 - 2 * rl);
    L.overReach(f);
  }
  if (u < d && !f.released) {
    const sigma = u / d;
    // (Smoothsteps are written out here: this function is too long for every helper call to be inlined.)
    const roll = sigma > 0.5 ? (sigma - 0.5) * 2 : 0;
    const pitch = sigma < 0.2 ? strike * (1 - sigma / 0.2) : -off * roll * roll * (3 - 2 * roll);
    const rise = pitch > 0 ? Math.sin(pitch) * (FOOT.ball + FOOT.heel) : Math.sin(-pitch) * (FOOT.toe - FOOT.ball);
    if (!f.planted) {
      f.planted = true;
      f.timed = false;
      f.landW = L.stepW;
      f.needM = 0;
      // Touchdown happened `u` of a cycle ago: put the foot where that contact is now.
      // (`tx` carries the guard's shift for the offset of last frame; the step round's latest offset is added
      // below, and the guard's shift is taken again for it.)
      const since = u * 2 * stride;
      const px = tx - L.tx * since;
      const pz = tz - L.tz * since;
      // (A foot that stepped round the other comes down with that offset: avx, avz.)
      const ex = px + f.avx - f.pos.x;
      const ez = pz + f.avz - f.pos.z;
      // (A swing that ended normally is one frame of travel short of this spot.)
      const reach = 0.04 + S.speed * L.dt * 1.6;
      const near = ex * ex + ez * ez <= reach * reach;
      if (near) {
        f.pos.x = px + f.avx;
        f.pos.z = pz + f.avz;
        f.yaw = yawTarget;
      }
      if (near && f.k > 0.99) {
        f.lift = 0;
        f.tilt = 0;
      } else {
        // The stride changed under a foot in mid-swing (a sudden stop, the duty factor growing as the
        // speed falls): it comes down where it is, out of the height and pitch it had, even on its spot.
        f.lift = f.ball.y - rise;
        f.tilt = f.pitch - pitch;
      }
      L.probeX = f.pos.x;
      L.probeZ = f.pos.z;
      L.groundAt();
      f.gy = L.ground;
      f.groundY = S.y + f.gy;
      L.plants++;
    }
    if (f.lift !== 0 || f.tilt !== 0) {
      const keep = Math.exp(-26 * L.dt);
      f.lift = Math.abs(f.lift) < 1e-3 ? 0 : f.lift * keep;
      f.tilt = Math.abs(f.tilt) < 1e-3 ? 0 : f.tilt * keep;
    }
    f.pitch = pitch + f.tilt;
    f.ball.copy(f.pos);
    f.ball.y = rise + f.lift;
    f.stance = 1;
    return;
  }
  let lifted = false;
  if (u >= d) f.released = false;
  if (f.planted) {
    f.planted = false;
    f.timed = false;
    // gait-2: of the cycle past its lift-off (u - d), what this frame's travel explains is time it has been in
    // the air: it left the ground where it was then (not where the frame's travel has since carried it, a whole
    // frame further back at 30 fps and the leg at full stretch) and its swing is that far along, so it draws the
    // same swing at any frame time. (As much as the step is the side-step, sideW: straight ahead or back, and
    // the gait before gait-2, as it was.)
    const past = u > d ? u - d : 0;
    const flown = (past < L.dphase ? past : L.dphase) * L.sideW;
    const over = flown * 2 * stride;
    f.pos.x += L.tx * over;
    f.pos.z += L.tz * over;
    rebase(f);
    f.fromYaw = f.yaw;
    // The rest: the swing starts here, shorter, when the stride changed and the cycle is already past lift-off.
    const late = (past - flown) / (1 - d);
    f.s0 = late > 0.9 ? 0.9 : late;
    const into = flown / (1 - d) / (1 - f.s0);
    f.k = into < 0.9 ? into : 0.9;
    f.short = false;
    // Its side-step shape is the one it lifts off with, to the end: a reversal never flips a foot in mid-air.
    setRole(L, f, 1);
    f.win = L.window;
    lifted = true;
    // Aim the swing at the height of the ground where the foot will come down.
    f.gyFrom = f.gy;
    L.probeX = tx;
    L.probeZ = tz;
    L.groundAt();
    f.gyTo = L.ground;
  }
  // Progress of the swing is integrated, not read off the cycle: when the stride or the duty
  // factor changes under it (a sudden stop, a crouch) the foot carries on from where it is.
  // Each frame it takes the share of what is left that the cycle takes of its own remainder, so
  // it lands exactly when the cycle comes round. (On the frame of the lift-off the foot has
  // already been carried as a planted foot.)
  if (!lifted) {
    const rest = 1 - u + L.dphase;
    const share = rest > 1e-6 ? L.dphase / rest : 1;
    f.k += (1 - f.k) * (share > 1 ? 1 : share);
  }
  const k = f.k;
  const k2 = k * k;
  const k3 = k2 * k;
  const h01 = -2 * k3 + 3 * k2;
  // Both end tangents are the foot's velocity relative to the body while it is planted.
  const tan = (2 * k3 - 3 * k2 + k) * -2 * stride * (1 - d) * (1 - f.s0);
  f.pos.x = f.from.x + (tx - f.from.x) * h01 + L.tx * tan;
  f.pos.z = f.from.z + (tz - f.from.z) * h01 + L.tz * tan;
  const role = f.role;
  if (role !== 0) {
    // The side-step: across the hips the lead foot makes its move early in its swing and the trail foot
    // late in its own, both within the flight after the lead lifts, so the lead steps out, the trail
    // closes in toward it and they never cross. (Along the hips the swing is the arc above.) A swing the
    // cycle started part way spreads its move over that much more of what is left of it.
    const win = f.win + (1 - f.win) * f.s0;
    const t = role > 0 ? k / win : (k - 1 + win) / win;
    const across = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    const from = f.from.x * cg - f.from.z * sg;
    const now = f.pos.x * cg - f.pos.z * sg;
    const by = (from + (tx * cg - tz * sg - from) * across - now) * (role > 0 ? role : -role);
    f.pos.x += cg * by;
    f.pos.z -= sg * by;
  }
  const ks = k * k * (3 - 2 * k);
  f.yaw = f.fromYaw + (yawTarget - f.fromYaw) * ks;
  f.gy = f.gyFrom + (f.gyTo - f.gyFrom) * ks;
  const liftUp = 0.07 + 0.12 * runAmt + 0.16 * sprint;
  const liftH = liftUp + (0.09 - liftUp) * crouch;
  const bump = Math.sin(Math.PI * k ** 0.8) ** 1.4;
  const late = k < 0.3 ? 0 : k > 0.9 ? 1 : (k - 0.3) / 0.6;
  // A swing startGait began part way is that much shorter in time: its toes point down that much less,
  // or the pitch it has to come through turns the shin 30-40 degrees a frame.
  const toe = f.short ? off * (1 - f.s0) : off;
  f.pitch = k < 0.3 ? -toe * (1 + (0.35 * k) / 0.3) : -toe * 1.35 + (strike + toe * 1.35) * (late * late * (3 - 2 * late));
  f.ball.copy(f.pos);
  f.ball.y =
    liftH * bump * (1 - f.s0) +
    (f.pitch < 0 ? Math.sin(-f.pitch) * (FOOT.toe - FOOT.ball) * Math.max(0, 1 - k * 3) : Math.sin(f.pitch) * (FOOT.ball + FOOT.heel));
  f.stance = 0;
}

/** A foot that is not in the running cycle: stay planted, or step back to its mark. */
export function idleFoot(L, f, other, dt, S) {
  L.mark(f, _v);
  const yawMark = L.markYaw;
  // Lead the mark a little when drifting, so slow movement becomes a shuffle of real steps.
  _v.x += S.mvx * 0.16;
  _v.z += S.mvz * 0.16;
  if (f.planted) {
    const dx = f.pos.x - _v.x;
    const dz = f.pos.z - _v.z;
    const far = Math.sqrt(dx * dx + dz * dz);
    const turned = Math.abs(f.yaw - yawMark);
    const otherDown = other.planted;
    // Kneeling, a foot steps onto its mark from 5 cm off (standing, 13): a stride can leave a planted foot
    // 10 cm off the kneeling mark (gait-2's lanes, on the turned hips), and it knelt there.
    if (otherDown && L.idleStepCool <= 0 && (far > 0.13 - 0.08 * L.kneel || turned > 0.45)) {
      const ox = other.pos.x - HOME[other.index].x;
      const oz = other.pos.z - HOME[other.index].z;
      const otherFar = Math.sqrt(ox * ox + oz * oz);
      // Worst foot first when both are off their marks.
      if (far + turned * 0.3 >= otherFar * 0.6 || !other.planted) {
        f.planted = false;
        f.timed = true;
        f.from.copy(f.pos);
        f.fromYaw = f.yaw;
        f.gyFrom = f.gy;
        L.probeX = _v.x;
        L.probeZ = _v.z;
        L.groundAt();
        f.gyTo = L.ground;
        f.t = 0;
        f.dur = 0.17 + Math.min(0.14, far * 0.3);
        L.idleStepCool = f.dur + 0.04;
      }
    }
  }
  if (f.planted) {
    f.ball.copy(f.pos);
    f.ball.y = 0;
    f.pitch *= Math.exp(-20 * dt);
    f.stance = 1;
    return;
  }
  f.t += dt;
  const k = Math.min(1, f.t / f.dur);
  const e = k * k * (3 - 2 * k);
  f.pos.x = f.from.x + (_v.x - f.from.x) * e;
  f.pos.z = f.from.z + (_v.z - f.from.z) * e;
  f.yaw = f.fromYaw + (yawMark - f.fromYaw) * e;
  f.gy = f.gyFrom + (f.gyTo - f.gyFrom) * e;
  const sx = _v.x - f.from.x;
  const sz = _v.z - f.from.z;
  const dist = Math.sqrt(sx * sx + sz * sz);
  f.ball.copy(f.pos);
  f.ball.y = Math.sin(Math.PI * k) * Math.min(0.09, 0.03 + dist * 0.25);
  f.pitch = -Math.sin(Math.PI * k) * 0.22;
  f.stance = 0;
  if (k >= 1) {
    // (It comes down where it stepped round the other foot.)
    f.pos.x += f.avx;
    f.pos.z += f.avz;
    f.ball.x = f.pos.x;
    f.ball.z = f.pos.z;
    f.planted = true;
    f.timed = false;
    f.groundY = S.y + f.gy;
    if (dist > 0.1 && S.speed > 0.2) L.plants++;
  }
}
