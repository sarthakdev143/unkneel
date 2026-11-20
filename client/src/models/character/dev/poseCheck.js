// Pose sanity for the procedural soldier (dev only: tools/pose-sanity.mjs and the animator tests;
// the game never imports this). Reads a solved Pose (model-space joints `mp` and rotations `mq`,
// local rotations `lq`) and measures what a viewer reads as a broken body:
//
//   nan            a joint or rotation that is not a finite number
//   kneeTwist      the knee's hinge against the hips' left-right axis (as far as the hip-ankle line
//                  allows: that axis taken across the line), degrees (0 = a knee that bends straight
//                  ahead, 90 = it bends sideways, 180 = backwards); not judged for a leg within 15
//                  degrees of the hips' own axis
//   footHip        a foot's heading against the hips' heading, degrees (the leg twisted round)
//   legCross       the left ankle (or knee) further right than the right one, metres, hips frame; on a
//                  corpse while its hips lie within 30 degrees of level (on its side the upper leg
//                  lies on the lower one)
//   elbowBend      the elbow folded shut, degrees of bend (0 = straight)
//   elbowCross     an elbow on the far side of the chest's mid-plane, metres
//   armTorso       how deep an arm segment (upper arm past the shoulder, forearm, wrist) reaches
//                  inside the torso, metres
//   spineTwist     the chest's yaw against the hips', degrees
//   spineBend      the chest's up against the hips' up, degrees (a torso folded over, or tumbling)
//   neckTwist      the head's yaw against the chest's, degrees
//   boneTwist      the largest twist of a limb bone about its own length against its parent,
//                  degrees (what wrings a skinned mesh: the "candy wrapper")
//   jump           the fastest joint (in the soldier's own frame) since the last frame, m/s
//
// measure() fills a record of these numbers; violations() names the ones past their LIMITS.

import { B } from '../rig.js';

/** Where each measure becomes a broken pose (degrees, metres, m/s). */
export const LIMITS = Object.freeze({
  kneeTwist: 75,
  footHip: 85,
  legCross: 0.06,
  elbowBend: 155,
  elbowCross: 0.06,
  armTorso: 0.03,
  spineTwist: 65,
  spineBend: 80,
  neckTwist: 85,
  boneTwist: 110,
  jump: 9,
});

const RAD = 180 / Math.PI;
/** Torso as an elliptic cylinder in the frame of SPINE2: half-width, half-depth, from the hips to the neck. */
const TORSO_X = 0.15;
const TORSO_Z = 0.1;
const TORSO_Y0 = -0.2;
const TORSO_Y1 = 0.3;
/** A knee or elbow bent less than this has no hinge worth judging (degrees). */
const MIN_BEND = 20;

const LIMBS = [
  [B.UPARM_L, 'upperArmL'],
  [B.LOARM_L, 'lowerArmL'],
  [B.UPARM_R, 'upperArmR'],
  [B.LOARM_R, 'lowerArmR'],
  [B.THIGH_L, 'thighL'],
  [B.SHIN_L, 'shinL'],
  [B.THIGH_R, 'thighR'],
  [B.SHIN_R, 'shinR'],
];

/** q (x, y, z, w) applied to (vx, vy, vz) into out[o..o+2]. */
function rot(q, vx, vy, vz, out, o) {
  const x = q.x;
  const y = q.y;
  const z = q.z;
  const w = q.w;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  out[o] = ix * w + iw * -x + iy * -z - iz * -y;
  out[o + 1] = iy * w + iw * -y + iz * -x - ix * -z;
  out[o + 2] = iz * w + iw * -z + ix * -y - iy * -x;
}

/** Inverse rotation of q applied to (vx, vy, vz). */
function unrot(q, vx, vy, vz, out, o) {
  rot({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, vx, vy, vz, out, o);
}

const T = new Float64Array(12);

function angle(ax, ay, az, bx, by, bz) {
  const la = Math.sqrt(ax * ax + ay * ay + az * az);
  const lb = Math.sqrt(bx * bx + by * by + bz * bz);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const c = (ax * bx + ay * by + az * bz) / (la * lb);
  return Math.acos(c > 1 ? 1 : c < -1 ? -1 : c) * RAD;
}

/** Twist of rotation q about the y axis, degrees in (-180, 180]. */
function twistY(q) {
  let t = 2 * Math.atan2(q.y, q.w) * RAD;
  if (t > 180) t -= 360;
  else if (t <= -180) t += 360;
  return t;
}

/** Yaw of a heading (x, z) against another, degrees 0..180 (both projected on the ground). */
function headingGap(ax, az, bx, bz) {
  return angle(ax, 0, az, bx, 0, bz);
}

export function createRecord() {
  return {
    nan: 0, kneeTwist: 0, footHip: 0, legCross: 0, elbowBend: 0, elbowCross: 0, armTorso: 0, spineTwist: 0, spineBend: 0, neckTwist: 0, boneTwist: 0, jump: 0,
    /** Which side or bone the worst value was on. */
    where: { kneeTwist: '', footHip: '', elbowBend: '', elbowCross: '', armTorso: '', boneTwist: '', jump: '' },
  };
}

/** Joints followed for `jump` (model space). */
const JUMP_BONES = [B.SHIN_L, B.SHIN_R, B.FOOT_L, B.FOOT_R, B.LOARM_L, B.LOARM_R, B.HAND_L, B.HAND_R, B.HEAD];

/**
 * @param {import('../pose.js').Pose} pose solved this frame
 * @param {ReturnType<typeof createRecord>} [rec]
 * @param {{prev?: Float64Array, dt?: number, dead?: boolean}} [opts] `prev`: the JUMP_BONES positions of the last
 *   frame (written back), `dt` its length; `dead`: a corpse (the hips lie down: no stance measures)
 */
export function measure(pose, rec = createRecord(), opts = {}) {
  const mp = pose.mp;
  const mq = pose.mq;
  for (let i = 0; i < mp.length; i++) {
    const p = mp[i];
    const q = mq[i];
    const l = pose.lq[i];
    if (!Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w + l.x + l.y + l.z + l.w)) rec.nan = 1;
  }
  if (!Number.isFinite(pose.pelvis.x + pose.pelvis.y + pose.pelvis.z)) rec.nan = 1;
  if (rec.nan) return rec;
  const hips = mq[B.PELVIS];
  rot(hips, 1, 0, 0, T, 0); // hips right
  rot(hips, 0, 0, -1, T, 3); // hips forward
  // ---- legs ----
  for (const [thigh, shin, foot, name] of [
    [B.THIGH_L, B.SHIN_L, B.FOOT_L, 'L'],
    [B.THIGH_R, B.SHIN_R, B.FOOT_R, 'R'],
  ]) {
    const H = mp[thigh];
    const K = mp[shin];
    const A = mp[foot];
    const tx = K.x - H.x;
    const ty = K.y - H.y;
    const tz = K.z - H.z;
    const sx = A.x - K.x;
    const sy = A.y - K.y;
    const sz = A.z - K.z;
    const bend = angle(tx, ty, tz, sx, sy, sz);
    if (bend > MIN_BEND) {
      // Hinge t x s: a knee that bends ahead has it along the hips' left (-right).
      const hx = ty * sz - tz * sy;
      const hy = tz * sx - tx * sz;
      const hz = tx * sy - ty * sx;
      // The hips' left taken across the hip-ankle line: the best hinge that leg can have.
      const ax = A.x - H.x;
      const ay = A.y - H.y;
      const az = A.z - H.z;
      const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      const k = (T[0] * ax + T[1] * ay + T[2] * az) / al;
      const rx = T[0] - (ax / al) * k;
      const ry = T[1] - (ay / al) * k;
      const rz = T[2] - (az / al) * k;
      const tw = rx * rx + ry * ry + rz * rz > 0.067 ? angle(hx, hy, hz, -rx, -ry, -rz) : 0;
      if (tw > rec.kneeTwist) {
        rec.kneeTwist = tw;
        rec.where.kneeTwist = name;
      }
    }
    if (!opts.dead) {
      rot(mq[foot], 0, 0, -1, T, 6);
      const gap = headingGap(T[6], T[8], T[3], T[5]);
      // (A foot pointing at the ground or the sky has no heading worth judging.)
      if (Math.abs(T[7]) < 0.8 && gap > rec.footHip) {
        rec.footHip = gap;
        rec.where.footHip = name;
      }
    }
  }
  // Left ankle and knee must stay left of the right ones (hips frame). A corpse's too, while its hips
  // lie within 30 degrees of level: rolled further onto its side, its upper leg lies on the lower one.
  if (!opts.dead || Math.abs(T[1]) <= 0.5) {
    const P = mp[B.PELVIS];
    let cross = 0;
    for (const [l, r] of [
      [B.FOOT_L, B.FOOT_R],
      [B.SHIN_L, B.SHIN_R],
    ]) {
      unrot(hips, mp[l].x - P.x, mp[l].y - P.y, mp[l].z - P.z, T, 6);
      unrot(hips, mp[r].x - P.x, mp[r].y - P.y, mp[r].z - P.z, T, 9);
      const c = T[6] - T[9];
      if (c > cross) cross = c;
    }
    if (cross > rec.legCross) rec.legCross = cross;
  }
  // ---- arms ----
  const chest = mq[B.SPINE2];
  const C = mp[B.SPINE2];
  for (const [upper, lower, hand, name, side] of [
    [B.UPARM_L, B.LOARM_L, B.HAND_L, 'L', -1],
    [B.UPARM_R, B.LOARM_R, B.HAND_R, 'R', 1],
  ]) {
    const S = mp[upper];
    const E = mp[lower];
    const W = mp[hand];
    const bend = angle(E.x - S.x, E.y - S.y, E.z - S.z, W.x - E.x, W.y - E.y, W.z - E.z);
    if (bend > rec.elbowBend) {
      rec.elbowBend = bend;
      rec.where.elbowBend = name;
    }
    // The elbow on the far side of the chest's mid-plane.
    unrot(chest, E.x - C.x, E.y - C.y, E.z - C.z, T, 6);
    const over = T[6] * -side;
    if (over > rec.elbowCross) {
      rec.elbowCross = over;
      rec.where.elbowCross = name;
    }
    // Arm segments inside the torso: sample past the shoulder.
    for (let k = 0; k <= 10; k++) {
      const u = k / 10;
      let x;
      let y;
      let z;
      if (u < 0.5) {
        const f = 0.4 + u * 1.2; // upper arm from 40% of its length to the elbow
        x = S.x + (E.x - S.x) * f;
        y = S.y + (E.y - S.y) * f;
        z = S.z + (E.z - S.z) * f;
      } else {
        const f = (u - 0.5) * 2; // forearm, elbow to wrist
        x = E.x + (W.x - E.x) * f;
        y = E.y + (W.y - E.y) * f;
        z = E.z + (W.z - E.z) * f;
      }
      unrot(chest, x - C.x, y - C.y, z - C.z, T, 6);
      if (T[7] < TORSO_Y0 || T[7] > TORSO_Y1) continue;
      const e = (T[6] / TORSO_X) ** 2 + (T[8] / TORSO_Z) ** 2;
      if (e < 1) {
        // Depth inside: how far in from the surface along the radius.
        const r = Math.sqrt(T[6] * T[6] + T[8] * T[8]);
        const depth = r * (1 / Math.sqrt(e) - 1);
        if (depth > rec.armTorso) {
          rec.armTorso = depth;
          rec.where.armTorso = `${name}${u < 0.5 ? ' upper arm' : ' forearm'}`;
        }
      }
    }
  }
  // ---- spine and neck ----
  const rel = { x: 0, y: 0, z: 0, w: 1 };
  const relOf = (a, b) => {
    // a^-1 * b
    const ax = -a.x;
    const ay = -a.y;
    const az = -a.z;
    const aw = a.w;
    rel.x = aw * b.x + ax * b.w + ay * b.z - az * b.y;
    rel.y = aw * b.y + ay * b.w + az * b.x - ax * b.z;
    rel.z = aw * b.z + az * b.w + ax * b.y - ay * b.x;
    rel.w = aw * b.w - ax * b.x - ay * b.y - az * b.z;
    return rel;
  };
  const spine = Math.abs(twistY(relOf(hips, mq[B.SPINE3])));
  if (spine > rec.spineTwist) rec.spineTwist = spine;
  if (!opts.dead) {
    rot(hips, 0, 1, 0, T, 6);
    rot(mq[B.SPINE3], 0, 1, 0, T, 9);
    const bend = angle(T[6], T[7], T[8], T[9], T[10], T[11]);
    if (bend > rec.spineBend) rec.spineBend = bend;
  }
  const neck = Math.abs(twistY(relOf(mq[B.SPINE3], mq[B.HEAD])));
  if (neck > rec.neckTwist) rec.neckTwist = neck;
  // ---- twist of each limb bone about its length (its rest axis is the bone's -Y) ----
  for (const [bone, name] of LIMBS) {
    const t = Math.abs(twistY(pose.lq[bone]));
    if (t > rec.boneTwist) {
      rec.boneTwist = t;
      rec.where.boneTwist = name;
    }
  }
  // ---- joint speed in the soldier's frame ----
  const prev = opts.prev;
  if (prev) {
    const dt = opts.dt || 1 / 60;
    let fast = 0;
    let at = '';
    for (let j = 0; j < JUMP_BONES.length; j++) {
      const p = mp[JUMP_BONES[j]];
      if (prev[0] === prev[0] && dt > 0) {
        const d = Math.hypot(p.x - prev[j * 3 + 1], p.y - prev[j * 3 + 2], p.z - prev[j * 3 + 3]) / dt;
        if (d > fast) {
          fast = d;
          at = String(JUMP_BONES[j]);
        }
      }
      prev[j * 3 + 1] = p.x;
      prev[j * 3 + 2] = p.y;
      prev[j * 3 + 3] = p.z;
    }
    prev[0] = 0;
    if (fast > rec.jump) {
      rec.jump = fast;
      rec.where.jump = at;
    }
  }
  return rec;
}

/** Scratch for measure()'s `prev`: the JUMP_BONES of the last frame (NaN = none yet). */
export function createPrev() {
  const a = new Float64Array(1 + JUMP_BONES.length * 3);
  a[0] = NaN;
  return a;
}

/**
 * The measures of `rec` past their limits, as [name, value, where] rows.
 * @param {ReturnType<typeof createRecord>} rec
 * @param {Partial<typeof LIMITS>} [limits]
 */
export function violations(rec, limits = LIMITS) {
  const out = [];
  if (rec.nan) out.push(['nan', 1, '']);
  for (const k of Object.keys(LIMITS)) {
    const lim = limits[k] ?? LIMITS[k];
    if (rec[k] > lim) out.push([k, rec[k], rec.where[k] || '']);
  }
  return out;
}
