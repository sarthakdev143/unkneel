// Hit zones: legs cylinder, torso cylinder, head sphere, following the stance
// through crouchT. Checked against exact numbers and against a brute-force
// ray march through the same shapes. Also the knife's back-stab rule, which
// compares two bodies' facings (CONTRACT 6.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { HITBOX, ZONE, MOVE, MELEE_KIND, HEALTH_MAX } from '../shared/constants.js';
import { hitboxLayout, eyeHeight, headHeight, chestHeight, zoneCenter } from '../shared/pose.js';
import { mulberry32, dirFromAngles } from '../shared/math.js';
import { isBackstab, meleeDamage } from '../shared/ballistics.js';
import { MELEE, meleeParams } from '../shared/weapons.js';
import { simStatus } from '../shared/simStatus.js';

const st = simStatus();
const skip = st.hitboxes ? false : 'shared/sim/hitboxes.js is a placeholder';

const hit = createPlayerHit();
/** Level shot along +X from 5 m west of a player standing at the origin. */
function level(y, crouchT = 0, z = 0) {
  return rayVsPlayer(-5, y, z, 1, 0, 0, 50, 0, 0, 0, crouchT, hit) ? hit.zone : ZONE.NONE;
}

/** Which zone contains a point (player at the origin)? Head wins where it overlaps the torso. */
function zoneAt(x, y, z, layout) {
  const r2 = x * x + z * z;
  const dy = y - layout.headY;
  if (r2 + dy * dy <= HITBOX.HEAD_RADIUS ** 2) return ZONE.HEAD;
  if (y >= layout.legsTop && y <= layout.torsoTop && r2 <= HITBOX.TORSO_RADIUS ** 2) return ZONE.TORSO;
  if (y >= 0 && y <= layout.legsTop && r2 <= HITBOX.LEGS_RADIUS ** 2) return ZONE.LIMB;
  return ZONE.NONE;
}

test('standing zones: limbs below the hips, torso to the shoulders, head above them', { skip }, () => {
  assert.equal(createPlayerHit().zone, ZONE.NONE);
  assert.equal(level(0.05), ZONE.LIMB);
  assert.equal(level(0.5), ZONE.LIMB);
  assert.equal(level(0.94), ZONE.LIMB);
  assert.equal(level(0.96), ZONE.TORSO);
  assert.equal(level(1.2), ZONE.TORSO);
  assert.equal(level(1.47), ZONE.TORSO, 'just under the chin: the torso is entered first and the head is too far behind');
  assert.equal(level(1.52), ZONE.HEAD, 'above the shoulders is a headshot');
  assert.equal(level(1.64), ZONE.HEAD);
  assert.equal(level(1.79), ZONE.HEAD);
  assert.equal(level(1.81), ZONE.NONE, 'over the head');
  assert.equal(level(-0.01), ZONE.NONE, 'under the feet');
  // Exact entry distances: the cylinder / sphere surface facing the shooter.
  level(0.5);
  assert.ok(Math.abs(hit.t - (5 - HITBOX.LEGS_RADIUS)) < 1e-12);
  assert.deepEqual([hit.y, hit.z], [0.5, 0]);
  assert.ok(Math.abs(hit.x + HITBOX.LEGS_RADIUS) < 1e-12);
  level(1.2);
  assert.ok(Math.abs(hit.t - (5 - HITBOX.TORSO_RADIUS)) < 1e-12);
  level(HITBOX.STAND.headY);
  assert.ok(Math.abs(hit.t - (5 - HITBOX.HEAD_RADIUS)) < 1e-12);
  // Widths: the torso is wider than the legs, the head narrower than both.
  assert.equal(level(1.2, 0, 0.29), ZONE.TORSO);
  assert.equal(level(1.2, 0, 0.31), ZONE.NONE);
  assert.equal(level(0.5, 0, 0.23), ZONE.LIMB);
  assert.equal(level(0.5, 0, 0.25), ZONE.NONE);
  assert.equal(level(1.64, 0, 0.15), ZONE.HEAD);
  assert.equal(level(1.64, 0, 0.17), ZONE.NONE);
  // The helpers other modules aim with point into the zones they name.
  for (const crouchT of [0, 0.5, 1]) {
    assert.equal(level(headHeight(crouchT), crouchT), ZONE.HEAD);
    assert.equal(level(chestHeight(crouchT), crouchT), ZONE.TORSO);
    for (const zone of [ZONE.HEAD, ZONE.TORSO, ZONE.LIMB]) {
      const c = zoneCenter({ x: 0, y: 0, z: 0 }, 3, 1, -2, crouchT, zone);
      assert.ok(rayVsPlayer(c.x - 4, c.y, c.z, 1, 0, 0, 50, 3, 1, -2, crouchT, hit));
      assert.equal(hit.zone, zone, `zoneCenter(${zone}) at crouchT ${crouchT}`);
    }
    // The eye sits inside the head sphere.
    assert.ok(Math.abs(eyeHeight(crouchT) - headHeight(crouchT)) < HITBOX.HEAD_RADIUS);
  }
});

test('crouching and sliding lower every zone; the blend is linear in crouchT', { skip }, () => {
  // A shot at standing head height misses a crouched player entirely.
  assert.equal(level(1.64, 1), ZONE.NONE);
  assert.equal(level(1.3, 1), ZONE.NONE);
  assert.equal(level(1.19, 1), ZONE.HEAD);
  assert.equal(level(1.04, 1), ZONE.HEAD);
  assert.equal(level(0.92, 1), ZONE.HEAD, 'above the crouched shoulders (0.9)');
  assert.equal(level(0.87, 1), ZONE.TORSO);
  assert.equal(level(0.7, 1), ZONE.TORSO);
  assert.equal(level(0.3, 1), ZONE.LIMB);
  // Half way down.
  const mid = hitboxLayout({ legsTop: 0, torsoTop: 0, headY: 0 }, 0.5);
  assert.ok(Math.abs(mid.headY - (HITBOX.STAND.headY + HITBOX.CROUCH.headY) / 2) < 1e-12);
  assert.equal(level(mid.headY, 0.5), ZONE.HEAD);
  assert.equal(level(mid.headY + HITBOX.HEAD_RADIUS + 0.01, 0.5), ZONE.NONE);
  assert.equal(level((mid.legsTop + mid.torsoTop) / 2, 0.5), ZONE.TORSO);
  // crouchT is clamped.
  assert.equal(level(1.64, -3), ZONE.HEAD);
  assert.equal(level(1.04, 7), ZONE.HEAD);
  // The whole body fits inside the collision hull in both stances.
  assert.ok(HITBOX.STAND.headY + HITBOX.HEAD_RADIUS <= MOVE.HULL_STAND + 1e-9);
  assert.ok(HITBOX.CROUCH.headY + HITBOX.HEAD_RADIUS <= MOVE.HULL_CROUCH + 1e-9);
  assert.ok(HITBOX.TORSO_RADIUS <= MOVE.HULL_HALF);
});

test('nearest entry wins, with the head favoured within 5 cm behind a torso entry', { skip }, () => {
  // Level shot at y = 1.49: torso entry at 4.70, head entry at 5 - sqrt(0.16^2 - 0.15^2) = 4.944: torso.
  assert.equal(level(1.49), ZONE.TORSO);
  // Steeply from above the shoulder line the head is entered first.
  const d = dirFromAngles({ x: 0, y: 0, z: 0 }, -Math.PI / 2, -0.9);
  assert.ok(rayVsPlayer(-1.2, 1.64 + 1.2 * Math.tan(0.9), 0, d.x, d.y, d.z, 50, 0, 0, 0, 0, hit));
  assert.equal(hit.zone, ZONE.HEAD);
  // A downward shot grazing the top of the torso just before the head sphere: the head is within 5 cm, so it counts.
  let favoured = 0;
  let plain = 0;
  const rng = mulberry32(4);
  const layout = hitboxLayout({ legsTop: 0, torsoTop: 0, headY: 0 }, 0);
  for (let n = 0; n < 20000; n++) {
    const yaw = rng() * Math.PI * 2;
    const pitch = (rng() - 0.5) * 2.6;
    const dir = dirFromAngles({ x: 0, y: 0, z: 0 }, yaw, pitch);
    // Aim at a random point of the neck region from 3 m away (every third shot: anywhere around the shoulders).
    const wide = n % 3 === 0;
    const tx = (rng() - 0.5) * (wide ? 0.5 : 0.3);
    const ty = wide ? 1.35 + rng() * 0.3 : 1.47 + rng() * 0.05;
    const tz = (rng() - 0.5) * (wide ? 0.5 : 0.3);
    const ox = tx - dir.x * 3;
    const oy = ty - dir.y * 3;
    const oz = tz - dir.z * 3;
    if (!rayVsPlayer(ox, oy, oz, dir.x, dir.y, dir.z, 50, 0, 0, 0, 0, hit)) continue;
    // March the ray: first zone entered, and whether the head is entered within 5 cm after a torso entry.
    let first = ZONE.NONE;
    let firstT = -1;
    let headT = -1;
    for (let t = 0; t < 5; t += 0.0005) {
      const z = zoneAt(ox + dir.x * t, oy + dir.y * t, oz + dir.z * t, layout);
      if (z === ZONE.NONE) continue;
      if (first === ZONE.NONE) {
        first = z;
        firstT = t;
      }
      if (z === ZONE.HEAD) {
        headT = t;
        break;
      }
      if (t - firstT > 0.06) break;
    }
    if (first === ZONE.NONE) continue;
    const marginal = headT >= 0 && Math.abs(headT - firstT - 0.05) < 0.002;
    if (marginal) continue;
    let expected = first;
    if (first === ZONE.TORSO && headT >= 0 && headT - firstT < 0.05) expected = ZONE.HEAD;
    if (hit.zone !== expected) {
      // The march has 0.5 mm resolution: only accept disagreement right at a zone boundary.
      assert.ok(Math.abs(hit.t - firstT) < 0.002 || (headT >= 0 && Math.abs(hit.t - headT) < 0.002), `shot ${n}: zone ${hit.zone} vs ${expected}`);
      continue;
    }
    if (expected === ZONE.HEAD && first === ZONE.TORSO) {
      favoured++;
      assert.ok(Math.abs(hit.t - headT) < 0.002, 'the reported point is the head entry');
    } else {
      plain++;
      assert.ok(Math.abs(hit.t - firstT) < 0.002, `shot ${n}: t ${hit.t} vs marched ${firstT}`);
    }
  }
  assert.ok(favoured > 20 && plain > 5000, `${favoured} favoured head hits, ${plain} plain`);
});

test('rayVsPlayer agrees with a brute-force march for random shots, stances and positions', { skip }, () => {
  const rng = mulberry32(2718);
  const layout = { legsTop: 0, torsoTop: 0, headY: 0 };
  const counts = [0, 0, 0, 0];
  for (let n = 0; n < 30000; n++) {
    const crouchT = n % 3 === 0 ? 0 : n % 3 === 1 ? 1 : rng();
    hitboxLayout(layout, crouchT);
    const px = (rng() - 0.5) * 40;
    const py = rng() * 6;
    const pz = (rng() - 0.5) * 40;
    // Aim somewhere around the body from 1 .. 9 m away, from any direction.
    const dir = dirFromAngles({ x: 0, y: 0, z: 0 }, rng() * Math.PI * 2, (rng() - 0.5) * 3);
    const dist = 1 + rng() * 8;
    const tx = (rng() - 0.5) * 0.9;
    const ty = -0.2 + rng() * 2.2;
    const tz = (rng() - 0.5) * 0.9;
    const ox = px + tx - dir.x * dist;
    const oy = py + ty - dir.y * dist;
    const oz = pz + tz - dir.z * dist;
    const got = rayVsPlayer(ox, oy, oz, dir.x, dir.y, dir.z, 30, px, py, pz, crouchT, hit);
    let first = ZONE.NONE;
    let firstT = -1;
    const STEP = 0.001;
    for (let t = 0; t < dist + 2.5; t += STEP) {
      const z = zoneAt(ox + dir.x * t - px, oy + dir.y * t - py, oz + dir.z * t - pz, layout);
      if (z !== ZONE.NONE) {
        first = z;
        firstT = t;
        break;
      }
    }
    if (!got) {
      // A miss may only disagree with the march for a graze thinner than its step.
      if (first !== ZONE.NONE) {
        let depth = 0;
        for (let t = firstT; t < firstT + 0.05; t += STEP) if (zoneAt(ox + dir.x * t - px, oy + dir.y * t - py, oz + dir.z * t - pz, layout) !== ZONE.NONE) depth++;
        assert.ok(depth <= 2, `shot ${n}: reported a miss but the march is inside for ${depth} mm`);
      }
      counts[ZONE.NONE]++;
      continue;
    }
    counts[hit.zone]++;
    assert.ok(hit.t >= 0 && hit.t <= 30);
    // The reported point lies on the surface of the reported zone (or inside it for t = 0).
    const lx = hit.x - px;
    const ly = hit.y - py;
    const lz = hit.z - pz;
    assert.ok(Math.abs(hit.x - (ox + dir.x * hit.t)) < 1e-9 && Math.abs(hit.y - (oy + dir.y * hit.t)) < 1e-9 && Math.abs(hit.z - (oz + dir.z * hit.t)) < 1e-9);
    const eps = 1e-6;
    if (hit.t === 0) {
      assert.equal(zoneAt(lx, ly, lz, layout), hit.zone, `shot ${n}: the muzzle is inside zone ${hit.zone}`);
    } else if (hit.zone === ZONE.HEAD) {
      assert.ok(Math.abs(Math.hypot(lx, ly - layout.headY, lz) - HITBOX.HEAD_RADIUS) < eps, `shot ${n}: on the head sphere`);
    } else {
      const radius = hit.zone === ZONE.TORSO ? HITBOX.TORSO_RADIUS : HITBOX.LEGS_RADIUS;
      const lo = hit.zone === ZONE.TORSO ? layout.legsTop : 0;
      const hi = hit.zone === ZONE.TORSO ? layout.torsoTop : layout.legsTop;
      const onSide = Math.abs(Math.hypot(lx, lz) - radius) < eps && ly >= lo - eps && ly <= hi + eps;
      const onCap = (Math.abs(ly - lo) < eps || Math.abs(ly - hi) < eps) && Math.hypot(lx, lz) <= radius + eps;
      assert.ok(onSide || onCap, `shot ${n}: on the zone ${hit.zone} surface (${lx}, ${ly}, ${lz})`);
    }
    // Nothing is entered before the reported point (except the torso, by at most
    // the 5 cm of the head rule), and the march finds a body there.
    const lead = hit.zone === ZONE.HEAD && first === ZONE.TORSO ? 0.05 : 0;
    const justInside = hit.t + 1e-7;
    assert.notEqual(zoneAt(ox + dir.x * justInside - px, oy + dir.y * justInside - py, oz + dir.z * justInside - pz, layout), ZONE.NONE, `shot ${n}: a body begins at the reported point`);
    // (A graze thinner than the march step is found by rayVsPlayer only.)
    if (first !== ZONE.NONE) assert.ok(firstT >= hit.t - lead - 2 * STEP, `shot ${n}: zone ${hit.zone} t ${hit.t}, but the march is inside zone ${first} already at ${firstT}`);
  }
  assert.ok(counts[ZONE.HEAD] > 1000 && counts[ZONE.TORSO] > 4000 && counts[ZONE.LIMB] > 3000 && counts[ZONE.NONE] > 5000, `coverage ${counts}`);
});

test('range, inside starts and vertical shots', { skip }, () => {
  // maxDist: the torso surface is 4.7 m away.
  assert.equal(rayVsPlayer(-5, 1.2, 0, 1, 0, 0, 4.69, 0, 0, 0, 0, hit), false);
  assert.equal(rayVsPlayer(-5, 1.2, 0, 1, 0, 0, 4.71, 0, 0, 0, 0, hit), true);
  // Shooting away from the player never hits, however close.
  assert.equal(rayVsPlayer(-0.5, 1.2, 0, -1, 0, 0, 50, 0, 0, 0, 0, hit), false);
  // A ray that starts inside a zone hits it at t = 0 (muzzle pressed into the target).
  assert.ok(rayVsPlayer(0.1, 1.2, 0, 1, 0, 0, 50, 0, 0, 0, 0, hit));
  assert.deepEqual([hit.t, hit.zone, hit.x, hit.y, hit.z], [0, ZONE.TORSO, 0.1, 1.2, 0]);
  assert.ok(rayVsPlayer(0, 1.64, 0.05, 0, 0, -1, 50, 0, 0, 0, 0, hit));
  assert.deepEqual([hit.t, hit.zone], [0, ZONE.HEAD]);
  // Straight down onto the crown: head, at the top of the sphere.
  assert.ok(rayVsPlayer(0, 5, 0, 0, -1, 0, 50, 0, 0, 0, 0, hit));
  assert.equal(hit.zone, ZONE.HEAD);
  assert.ok(Math.abs(hit.t - (5 - 1.8)) < 1e-12);
  // Straight down beside the head but over the shoulder: torso top cap.
  assert.ok(rayVsPlayer(0.25, 5, 0, 0, -1, 0, 50, 0, 0, 0, 0, hit));
  assert.equal(hit.zone, ZONE.TORSO);
  assert.ok(Math.abs(hit.y - 1.5) < 1e-12);
  // Straight up from under the floor through the soles: limb.
  assert.ok(rayVsPlayer(0.1, -2, 0.1, 0, 1, 0, 50, 0, 0, 0, 0, hit));
  assert.equal(hit.zone, ZONE.LIMB);
  assert.ok(Math.abs(hit.t - 2) < 1e-12);
  // A vertical ray outside every radius misses.
  assert.equal(rayVsPlayer(0.31, 5, 0, 0, -1, 0, 50, 0, 0, 0, 0, hit), false);
  // The target position is honoured (not just the origin-centred case).
  assert.ok(rayVsPlayer(10, 3 + 1.2, -7 - 5, 0, 0, 1, 50, 10, 3, -7, 0, hit));
  assert.equal(hit.zone, ZONE.TORSO);
  assert.ok(Math.abs(hit.z - (-7 - HITBOX.TORSO_RADIUS)) < 1e-12);
  // `out` is untouched by a miss.
  const keep = { t: 9, zone: 9, x: 9, y: 9, z: 9 };
  assert.equal(rayVsPlayer(-5, 3, 0, 1, 0, 0, 50, 0, 0, 0, 0, keep), false);
  assert.deepEqual(keep, { t: 9, zone: 9, x: 9, y: 9, z: 9 });
});

test('rayNearPlayer is a sound broad phase and an exact near-miss test', { skip }, () => {
  const rng = mulberry32(161803);
  let near = 0;
  let far = 0;
  for (let n = 0; n < 30000; n++) {
    const px = (rng() - 0.5) * 30;
    const py = rng() * 4;
    const pz = (rng() - 0.5) * 30;
    const dir = dirFromAngles({ x: 0, y: 0, z: 0 }, rng() * Math.PI * 2, (rng() - 0.5) * 3);
    const dist = rng() * 12;
    const ox = px + (rng() - 0.5) * 5 - dir.x * dist;
    const oy = py + rng() * 3 - 0.5 - dir.y * dist;
    const oz = pz + (rng() - 0.5) * 5 - dir.z * dist;
    const maxDist = n % 5 === 0 ? rng() * 10 : 40;
    const radius = n % 4 === 0 ? 0.35 : n % 4 === 1 ? 2.5 : 1;
    const got = n % 4 >= 2 ? rayNearPlayer(ox, oy, oz, dir.x, dir.y, dir.z, maxDist, px, py, pz) : rayNearPlayer(ox, oy, oz, dir.x, dir.y, dir.z, maxDist, px, py, pz, radius);
    // Reference: sample the ray segment densely and measure the distance to the axis segment.
    let best = Infinity;
    const steps = 600;
    // (8 m past the player is enough: beyond that the ray only moves away)
    const reach = Math.min(maxDist, dist + 8);
    for (let k = 0; k <= steps; k++) {
      const t = (reach * k) / steps;
      const x = ox + dir.x * t - px;
      const y = oy + dir.y * t - py;
      const z = oz + dir.z * t - pz;
      const dy = y < 0 ? y : y > MOVE.HULL_STAND ? y - MOVE.HULL_STAND : 0;
      const dd = Math.sqrt(x * x + z * z + dy * dy);
      if (dd < best) best = dd;
    }
    if (Math.abs(best - radius) > 0.03) assert.equal(got, best < radius, `ray ${n}: closest approach ${best} vs radius ${radius}`);
    if (got) near++;
    else far++;
    // Soundness: whenever the narrow phase hits, the broad phase must have said "maybe".
    for (const crouchT of [0, 1]) {
      if (rayVsPlayer(ox, oy, oz, dir.x, dir.y, dir.z, maxDist, px, py, pz, crouchT, hit)) {
        assert.equal(rayNearPlayer(ox, oy, oz, dir.x, dir.y, dir.z, maxDist, px, py, pz), true, `ray ${n}`);
        assert.equal(rayNearPlayer(ox, oy, oz, dir.x, dir.y, dir.z, maxDist, px, py, pz, HITBOX.TORSO_RADIUS + 1e-9), true, `ray ${n}: tight radius`);
      }
    }
  }
  assert.ok(near > 5000 && far > 5000, `${near} near, ${far} far`);
  // Simple exact cases.
  assert.equal(rayNearPlayer(-5, 1, 0.99, 1, 0, 0, 50, 0, 0, 0), true);
  assert.equal(rayNearPlayer(-5, 1, 1.01, 1, 0, 0, 50, 0, 0, 0), false);
  assert.equal(rayNearPlayer(-5, 1, 0, 1, 0, 0, 3.9, 0, 0, 0), false, 'the ray ends 1.1 m short');
  assert.equal(rayNearPlayer(-5, 1, 0, 1, 0, 0, 4.1, 0, 0, 0), true);
  assert.equal(rayNearPlayer(-5, 2.7, 0, 1, 0, 0, 50, 0, 0, 0), true, '0.9 m over the head');
  assert.equal(rayNearPlayer(-5, 2.9, 0, 1, 0, 0, 50, 0, 0, 0), false);
  assert.equal(rayNearPlayer(0.5, 9, 0, 0, -1, 0, 50, 0, 0, 0), true, 'vertical ray beside the player');
  assert.equal(rayNearPlayer(1.5, 9, 0, 0, -1, 0, 50, 0, 0, 0), false);
  assert.equal(rayNearPlayer(3, 1, 0, 1, 0, 0, 50, 0, 0, 0), false, 'pointing away');
});

test("back-stab: the attacker's facing within 60 degrees of the victim's own", () => {
  const D = Math.PI / 180;
  for (const a of [0, 1, -2.5, Math.PI - 0.1, -Math.PI]) {
    assert.equal(isBackstab(a, a), true, `${a}: right behind, same facing`);
    for (const off of [30, 59, -59]) assert.equal(isBackstab(a, a + off * D), true, `${a}: ${off} degrees off`);
    for (const off of [61, -61, 90, -90, 135]) assert.equal(isBackstab(a, a + off * D), false, `${a}: ${off} degrees off`);
    assert.equal(isBackstab(a, a + Math.PI), false, `${a}: face to face`);
  }
  // Facings 0.2 rad apart across the +-pi seam, and yaws outside (-pi, pi], are the same rule.
  assert.equal(isBackstab(Math.PI - 0.1, -Math.PI + 0.1), true);
  assert.equal(isBackstab(-Math.PI + 0.1, Math.PI - 0.1), true);
  assert.equal(isBackstab(0.3 + 2 * Math.PI, 0.3), true);
  assert.equal(isBackstab(0.3 + 2 * Math.PI, 0.3 + Math.PI), false);
  assert.equal(MELEE.backstabCos, 0.5, 'cos 60');
});

test('melee damage: the attack kind decides it, except from behind, where every knife hit kills', () => {
  const D = Math.PI / 180;
  assert.deepEqual([MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB].map((k) => meleeDamage(k, 0.4, 0.4 + Math.PI)), [150, 55, 150], 'from the front');
  assert.deepEqual([MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB].map((k) => meleeDamage(k, 0.4, 0.4 + 90 * D)), [150, 55, 150], 'from the side');
  assert.deepEqual([MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB].map((k) => meleeDamage(k, 0.4, 0.4 + 50 * D)), [150, 150, 150], 'from behind');
  for (const k of Object.values(MELEE_KIND)) {
    assert.equal(meleeDamage(k, 1, 1 + Math.PI), meleeParams(k).damage);
    assert.ok(meleeDamage(k, 1, 1) >= HEALTH_MAX, `kind ${k} from behind is lethal`);
  }
  assert.equal(meleeDamage(99, 0, Math.PI), MELEE.damage, 'an unknown kind is the quick melee');
});
