// Hit zones: legs cylinder, torso cylinder, head sphere, following the stance
// through crouchT. Checked against exact numbers and against a brute-force
// ray march through the same shapes. Also the knife against a body (CONTRACT
// 6.4): the point of its axis it aims at, its target, and the back-stab rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { HITBOX, ZONE, MOVE, MELEE_KIND, HEALTH_MAX } from '../shared/constants.js';
import { hitboxLayout, eyeHeight, headHeight, chestHeight, zoneCenter, leanOffset } from '../shared/pose.js';
import { mulberry32, dirFromAngles } from '../shared/math.js';
import { isBackstab, meleeDamage, meleeAxisPoint, meleeTarget } from '../shared/ballistics.js';
import { MELEE, meleeParams } from '../shared/weapons.js';


const hit = createPlayerHit();
/** Level shot along +X from 5 m west of a player standing at the origin. */
function level(y, crouchT = 0, z = 0) {
  return rayVsPlayer(-5, y, z, 1, 0, 0, 50, 0, 0, 0, crouchT, hit) ? hit.zone : ZONE.NONE;
}

const NO_LEAN = Object.freeze({ x: 0, y: 0, z: 0 });
/**
 * Which zone contains a point (player at the origin)? Head wins where it overlaps the torso.
 * `off` is the lean's eye offset (leanOffset): the head moves by all of it, the torso above its
 * midpoint by half of it sideways (CONTRACT 5.5).
 */
function zoneAt(x, y, z, layout, off = NO_LEAN) {
  const r2 = x * x + z * z;
  const hx = x - off.x;
  const hz = z - off.z;
  const dy = y - (layout.headY + off.y);
  if (hx * hx + hz * hz + dy * dy <= HITBOX.HEAD_RADIUS ** 2) return ZONE.HEAD;
  const mid = (layout.legsTop + layout.torsoTop) / 2;
  const ux = x - off.x / 2;
  const uz = z - off.z / 2;
  if (y >= layout.legsTop && y <= mid && r2 <= HITBOX.TORSO_RADIUS ** 2) return ZONE.TORSO;
  if (y >= mid && y <= layout.torsoTop && ux * ux + uz * uz <= HITBOX.TORSO_RADIUS ** 2) return ZONE.TORSO;
  if (y >= 0 && y <= layout.legsTop && r2 <= HITBOX.LEGS_RADIUS ** 2) return ZONE.LIMB;
  return ZONE.NONE;
}

test('standing zones: limbs below the hips, torso to the shoulders, head above them', () => {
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
      // ... and into the leaned zones of a leaned body.
      for (const lean of [-1, -0.4, 0.6, 1]) {
        for (const yaw of [0, 1.1, -2.5]) {
          const l = zoneCenter({ x: 0, y: 0, z: 0 }, 3, 1, -2, crouchT, zone, yaw, lean);
          assert.ok(rayVsPlayer(l.x - 4, l.y, l.z, 1, 0, 0, 50, 3, 1, -2, crouchT, hit, yaw, lean), `leaned zoneCenter(${zone}) lean ${lean} yaw ${yaw}`);
          assert.equal(hit.zone, zone, `leaned zoneCenter(${zone}) at crouchT ${crouchT}, lean ${lean}, yaw ${yaw}`);
        }
      }
    }
    // The eye sits inside the head sphere.
    assert.ok(Math.abs(eyeHeight(crouchT) - headHeight(crouchT)) < HITBOX.HEAD_RADIUS);
  }
});

test('crouching and sliding lower every zone; the blend is linear in crouchT', () => {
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

test('nearest entry wins, with the head favoured within 5 cm behind a torso entry', () => {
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

test('a leaned body: the head moves the whole eye offset, the upper torso half of it, the pelvis and legs not at all', () => {
  // Yaw 0 (right = +X), feet at the origin; rays along +Z from z = -5.
  const along = (x, y, lean, crouchT = 0) => (rayVsPlayer(x, y, -5, 0, 0, 1, 50, 0, 0, 0, crouchT, hit, 0, lean) ? hit.zone : false);
  const rows = [
    [0.38, 1.6, ZONE.HEAD, false],
    [0.48, 1.4, ZONE.TORSO, false],
    [0.32, 1.1, false, false],
    [0.25, 1.1, ZONE.TORSO, ZONE.TORSO],
    [0.2, 0.5, ZONE.LIMB, ZONE.LIMB],
  ];
  for (const [x, y, leaned, upright] of rows) {
    assert.equal(along(x, y, 1), leaned, `(${x}, ${y}) at lean 1`);
    assert.equal(along(x, y, 0), upright, `(${x}, ${y}) at lean 0`);
    assert.equal(along(-x, y, -1), leaned, `(${-x}, ${y}) at lean -1`);
    assert.equal(along(-x, y, 0), upright, `(${-x}, ${y}) at lean 0`);
  }
  // Facing +X (yaw -π/2) the right vector is +Z: rays along +X find the head at z = +0.38.
  assert.ok(rayVsPlayer(-5, 1.6, 0.38, 1, 0, 0, 50, 0, 0, 0, 0, hit, -Math.PI / 2, 1));
  assert.equal(hit.zone, ZONE.HEAD);
  assert.equal(rayVsPlayer(-5, 1.6, 0.38, 1, 0, 0, 50, 0, 0, 0, 0, hit, -Math.PI / 2, 0), false);
  // Crouched, the leaned head is at 1.04 - 0.04.
  assert.equal(along(0.38, 1.0, 1, 1), ZONE.HEAD);
});

test('rayVsPlayer agrees with a brute-force march for random shots, stances and positions', () => {
  const rng = mulberry32(2718);
  // Yaw and lean from their own generator, so the shots of the upright body stay what they were.
  const lrng = mulberry32(31415);
  const layout = { legsTop: 0, torsoTop: 0, headY: 0 };
  const off = { x: 0, y: 0, z: 0 };
  const counts = [0, 0, 0, 0];
  for (let n = 0; n < 30000; n++) {
    const crouchT = n % 3 === 0 ? 0 : n % 3 === 1 ? 1 : rng();
    const yaw = (lrng() - 0.5) * 2 * Math.PI;
    const lean = n % 4 === 0 ? 0 : (lrng() - 0.5) * 2;
    leanOffset(off, yaw, lean);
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
    const got = rayVsPlayer(ox, oy, oz, dir.x, dir.y, dir.z, 30, px, py, pz, crouchT, hit, yaw, lean);
    let first = ZONE.NONE;
    let firstT = -1;
    const STEP = 0.001;
    for (let t = 0; t < dist + 2.5; t += STEP) {
      const z = zoneAt(ox + dir.x * t - px, oy + dir.y * t - py, oz + dir.z * t - pz, layout, off);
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
        for (let t = firstT; t < firstT + 0.05; t += STEP) if (zoneAt(ox + dir.x * t - px, oy + dir.y * t - py, oz + dir.z * t - pz, layout, off) !== ZONE.NONE) depth++;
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
      assert.equal(zoneAt(lx, ly, lz, layout, off), hit.zone, `shot ${n}: the muzzle is inside zone ${hit.zone}`);
    } else if (hit.zone === ZONE.HEAD) {
      assert.ok(Math.abs(Math.hypot(lx - off.x, ly - layout.headY - off.y, lz - off.z) - HITBOX.HEAD_RADIUS) < eps, `shot ${n}: on the head sphere`);
    } else {
      // A leaned torso is two cylinders, the upper one moved by half the offset (lean 0: one).
      const mid = lean === 0 ? layout.torsoTop : (layout.legsTop + layout.torsoTop) / 2;
      const parts = hit.zone === ZONE.LIMB ? [[0, layout.legsTop, 0, 0]] : [[layout.legsTop, mid, 0, 0]];
      if (hit.zone === ZONE.TORSO && lean !== 0) parts.push([mid, layout.torsoTop, off.x / 2, off.z / 2]);
      const radius = hit.zone === ZONE.TORSO ? HITBOX.TORSO_RADIUS : HITBOX.LEGS_RADIUS;
      const on = parts.some(([lo, hi, cx, cz]) => {
        const r = Math.hypot(lx - cx, lz - cz);
        const onSide = Math.abs(r - radius) < eps && ly >= lo - eps && ly <= hi + eps;
        const onCap = (Math.abs(ly - lo) < eps || Math.abs(ly - hi) < eps) && r <= radius + eps;
        return onSide || onCap;
      });
      assert.ok(on, `shot ${n}: on the zone ${hit.zone} surface (${lx}, ${ly}, ${lz}), lean ${lean}`);
    }
    // Nothing is entered before the reported point (except the torso, by at most
    // the 5 cm of the head rule), and the march finds a body there.
    const lead = hit.zone === ZONE.HEAD && first === ZONE.TORSO ? 0.05 : 0;
    const justInside = hit.t + 1e-7;
    assert.notEqual(zoneAt(ox + dir.x * justInside - px, oy + dir.y * justInside - py, oz + dir.z * justInside - pz, layout, off), ZONE.NONE, `shot ${n}: a body begins at the reported point`);
    // (A graze thinner than the march step is found by rayVsPlayer only.)
    if (first !== ZONE.NONE) assert.ok(firstT >= hit.t - lead - 2 * STEP, `shot ${n}: zone ${hit.zone} t ${hit.t}, but the march is inside zone ${first} already at ${firstT}`);
  }
  assert.ok(counts[ZONE.HEAD] > 1000 && counts[ZONE.TORSO] > 4000 && counts[ZONE.LIMB] > 3000 && counts[ZONE.NONE] > 5000, `coverage ${counts}`);
});

test('range, inside starts and vertical shots', () => {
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

test('rayNearPlayer is a sound broad phase and an exact near-miss test', () => {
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

test('rayNearPlayer stays a sound broad phase for a leaned body', () => {
  const rng = mulberry32(5150);
  let hits = 0;
  for (let n = 0; n < 2000; n++) {
    const px = (rng() - 0.5) * 20;
    const py = rng() * 3;
    const pz = (rng() - 0.5) * 20;
    const yaw = (rng() - 0.5) * 2 * Math.PI;
    const lean = (rng() - 0.5) * 2;
    const crouchT = rng();
    // Aim around the leaned head and shoulders, from 1 .. 9 m away.
    const dir = dirFromAngles({ x: 0, y: 0, z: 0 }, rng() * Math.PI * 2, (rng() - 0.5) * 2);
    const dist = 1 + rng() * 8;
    const ox = px + (rng() - 0.5) * 1.2 - dir.x * dist;
    const oy = py + 0.8 + rng() * 1.2 - dir.y * dist;
    const oz = pz + (rng() - 0.5) * 1.2 - dir.z * dist;
    if (rayVsPlayer(ox, oy, oz, dir.x, dir.y, dir.z, 30, px, py, pz, crouchT, hit, yaw, lean)) {
      hits++;
      assert.equal(rayNearPlayer(ox, oy, oz, dir.x, dir.y, dir.z, 30, px, py, pz), true, `ray ${n} hit zone ${hit.zone} of a body leaned ${lean}`);
    }
  }
  assert.ok(hits > 300, `${hits} hits`);
});

/** Feet (x, z) `dist` metres from (ax, az) in the direction a yaw of `phi` faces (-sin, -cos). */
const placed = (ax, az, phi, dist) => [ax - Math.sin(phi) * dist, az - Math.cos(phi) * dist];
const DEG = Math.PI / 180;
const KINDS = [MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB];

test("back-stab: the way from attacker to victim within 60 degrees of the victim's own facing", () => {
  for (const phi of [0, 1, -2.5, Math.PI - 0.1, -Math.PI]) {
    const [vx, vz] = placed(3, -2, phi, 1);
    assert.equal(isBackstab(3, -2, vx, vz, phi), true, `${phi}: its back, straight on`);
    for (const off of [30, 59, -59]) assert.equal(isBackstab(3, -2, vx, vz, phi + off * DEG), true, `${phi}: ${off} degrees off`);
    for (const off of [61, -61, 90, -90, 135]) assert.equal(isBackstab(3, -2, vx, vz, phi + off * DEG), false, `${phi}: ${off} degrees off`);
    assert.equal(isBackstab(3, -2, vx, vz, phi + Math.PI), false, `${phi}: face to face`);
  }
  // Directions 0.2 rad apart across the +-pi seam, and yaws outside (-pi, pi], are the same rule.
  const [sx, sz] = placed(0, 0, Math.PI - 0.1, 1);
  assert.equal(isBackstab(0, 0, sx, sz, -Math.PI + 0.1), true);
  const [tx, tz] = placed(0, 0, -Math.PI + 0.1, 1);
  assert.equal(isBackstab(0, 0, tx, tz, Math.PI - 0.1), true);
  const [ux, uz] = placed(0, 0, 0.3, 1);
  assert.equal(isBackstab(0, 0, ux, uz, 0.3 + 2 * Math.PI), true);
  assert.equal(isBackstab(0, 0, ux, uz, 0.3 + 3 * Math.PI), false);
  // Overlapping bodies have no back to come from: at least MELEE.backstabMinDist apart.
  const [nx, nz] = placed(0, 0, 0.7, 0.19);
  assert.equal(isBackstab(0, 0, nx, nz, 0.7), false, '0.19 m apart');
  const [fx, fz] = placed(0, 0, 0.7, 0.21);
  assert.equal(isBackstab(0, 0, fx, fz, 0.7), true, '0.21 m apart');
  assert.equal(isBackstab(0, 0, 0, 0, 0.7), false, 'one on top of the other');
  assert.equal(MELEE.backstabCos, 0.5, 'cos 60');
  assert.equal(MELEE.backstabMinDist, 0.2);
});

test('melee damage: the attack kind decides it, except from behind, where every knife hit kills', () => {
  const [vx, vz] = placed(0, 0, 0.4, 1.2);
  const hits = (victimYaw, x = vx, z = vz) => KINDS.map((k) => meleeDamage(k, 0, 0, x, z, victimYaw));
  assert.deepEqual(hits(0.4 + Math.PI), [55, 55, 150], 'from the front');
  assert.deepEqual(hits(0.4 + 90 * DEG), [55, 55, 150], 'from the side');
  assert.deepEqual(hits(0.4 + 50 * DEG), [150, 150, 150], 'from behind');
  const [ox, oz] = placed(0, 0, 0.4, 0.1);
  assert.deepEqual(hits(0.4, ox, oz), [55, 55, 150], 'overlapping: no back-stab');
  for (const k of Object.values(MELEE_KIND)) {
    assert.equal(meleeDamage(k, 0, 0, vx, vz, 0.4 + Math.PI), meleeParams(k).damage);
    assert.ok(meleeDamage(k, 0, 0, vx, vz, 0.4) >= HEALTH_MAX, `kind ${k} from behind is lethal`);
  }
  assert.equal(meleeDamage(99, 0, 0, vx, vz, 0.4 + Math.PI), MELEE.damage, 'an unknown kind is the quick melee');
});

test('the knife aims at the point of the body axis (legs top to head centre) nearest the aim ray', () => {
  const L = hitboxLayout({ legsTop: 0, torsoTop: 0, headY: 0 }, 0);
  const q = { x: 0, y: 0, z: 0 };
  const eye = eyeHeight(0);
  const dir = { x: 0, y: 0, z: -1 };
  /** Eye at (0, eye, 0) looking at (x, y, z); the target's feet at (0, 0, -dist). */
  const lookAt = (x, y, z) => {
    const n = Math.hypot(x, y - eye, z);
    dir.x = x / n;
    dir.y = (y - eye) / n;
    dir.z = z / n;
  };
  const axis = (dist) => meleeAxisPoint(q, 0, eye, 0, dir.x, dir.y, dir.z, 0, -dist, L.legsTop, L.headY);
  for (const dist of [0.4, 0.7, 1.0, 2.0]) {
    lookAt(0, eye, -dist);
    axis(dist);
    assert.deepEqual([q.x, q.z], [0, -dist], 'on the axis');
    assert.ok(Math.abs(q.y - eye) < 1e-12, `${dist} m, level: at eye height (${q.y})`);
    for (const y of [1.0, chestHeight(0), headHeight(0)]) {
      lookAt(0, y, -dist);
      axis(dist);
      assert.ok(Math.abs(q.y - y) < 1e-9, `${dist} m, aimed at ${y}: that point (${q.y})`);
    }
    lookAt(0, 0.1, -dist);
    axis(dist);
    assert.ok(Math.abs(q.y - L.legsTop) < 1e-9, `${dist} m, aimed at the feet: the top of the legs (${q.y})`);
    lookAt(0, 3, -dist);
    axis(dist);
    assert.ok(Math.abs(q.y - L.headY) < 1e-9, `${dist} m, aimed over the head: the head centre (${q.y})`);
  }
  // 25 degrees to the side, level: the point at eye height, 25 degrees off the aim.
  dir.x = -Math.sin(25 * DEG);
  dir.y = 0;
  dir.z = -Math.cos(25 * DEG);
  axis(1.5);
  assert.ok(Math.abs(q.y - eye) < 1e-9);
  const off = Math.acos((q.x * dir.x + (q.y - eye) * dir.y + q.z * dir.z) / Math.hypot(q.x, q.y - eye, q.z));
  assert.ok(Math.abs(off - 25 * DEG) < 1e-9, `${off / DEG} degrees`);
  // Behind the eye or straight up: the axis point nearest the eye, never NaN.
  dir.x = 0;
  dir.y = 0;
  dir.z = 1;
  axis(1);
  assert.ok(Math.abs(q.y - eye) < 1e-9 && q.z === -1);
  dir.z = 0;
  dir.y = 1;
  axis(1);
  assert.ok(Number.isFinite(q.y) && q.y >= L.legsTop && q.y <= L.headY);
});

test('meleeTarget: the nearest body whose axis point is inside the attack reach and cone, with a clear line', () => {
  const out = { index: -1, x: 0, y: 0, z: 0, dist: 0 };
  const open = { lineOfSight: () => true };
  const eye = eyeHeight(0);
  // Eye at (0, eye, 0) looking level along -Z; candidates' feet on the floor.
  const pick = (kind, xs, zs, world = open, crouch = xs.map(() => 0), dir = [0, 0, -1]) =>
    meleeTarget(out, world, kind, 0, eye, 0, dir[0], dir[1], dir[2], xs, xs.map(() => 0), zs, crouch, xs.length);
  // Point-blank: every kind takes the nearest of three bodies in front.
  for (const k of KINDS) {
    assert.equal(pick(k, [0, 0, 0.1], [-1.5, -0.4, -1.0]), 1, `kind ${k}`);
    assert.ok(Math.abs(out.dist - 0.4) < 1e-9 && Math.abs(out.y - eye) < 1e-9 && out.index === 1);
  }
  // Reach is measured to the axis point: 2.2 and 2.35 m are for the stab (2.4) only, 2.45 m for nobody.
  assert.deepEqual(KINDS.map((k) => pick(k, [0], [-2.2])), [-1, -1, 0]);
  assert.equal(out.index, 0);
  assert.deepEqual(KINDS.map((k) => pick(k, [0], [-2.35])), [-1, -1, 0]);
  assert.deepEqual(KINDS.map((k) => pick(k, [0], [-2.45])), [-1, -1, -1]);
  /** Every kind against one standing body `dist` metres away, `deg` degrees off the level aim. */
  const off = (deg, dist) => {
    const [x, z] = placed(0, 0, deg * DEG, dist);
    return KINDS.map((k) => pick(k, [x], [z]));
  };
  // Each kind's own cone, widened toward the body by atan(r / d), r the torso radius and d the eye
  // to the axis point: 1.5 m away that adds atan(0.3 / 1.5) = 11.3 degrees, so the quick melee
  // (28) reaches 39.3 degrees off the aim, the slash (32) 43.3 and the stab (20) 31.3.
  for (const side of [1, -1]) {
    assert.deepEqual(off(side * 25, 1.5), [0, 0, 0], `${side * 25} degrees at 1.5 m: every kind`);
    assert.deepEqual(off(side * 30.5, 1.5), [0, 0, 0], `${side * 30.5} degrees at 1.5 m: still the stab (its 20 degrees: 18 would stop at 29.3)`);
    assert.deepEqual(off(side * 34, 1.5), [0, 0, -1], `${side * 34} degrees at 1.5 m: not the stab`);
    assert.deepEqual(off(side * 41, 1.5), [-1, 0, -1], `${side * 41} degrees at 1.5 m: the slash only`);
    assert.deepEqual(off(side * 46, 1.5), [-1, -1, -1], `${side * 46} degrees at 1.5 m: none`);
  }
  // Point-blank the body is wide (0.4 m away the 0.3 m torso spans +-48.6 degrees, asin(r / d)) and
  // the cones widen with it by atan(r / d): + 36.9 degrees, the stab to 56.9, the others to the 60
  // degree cap (MELEE.coneMax). Aimed level at eye height (1.62 m, above the 1.5 m torso top: beside
  // the head), 0.25 m from the axis (39 degrees off it), every kind hits; 58 degrees off (the aim
  // past the body) all but the stab; 62 degrees off, past the cap, none.
  assert.ok(Math.abs(0.4 * Math.sin(38.7 * DEG) - 0.25) < 0.001);
  for (const side of [1, -1]) {
    assert.deepEqual(off(side * 38.7, 0.4), [0, 0, 0], `${side * 38.7} degrees at 0.4 m, level, 0.25 m beside the axis: every kind`);
    assert.deepEqual(off(side * 58, 0.4), [0, 0, -1], `${side * 58} degrees at 0.4 m: not the stab`);
    assert.deepEqual(off(side * 62, 0.4), [-1, -1, -1], `${side * 62} degrees at 0.4 m: past the cap`);
  }
  // Level, 0.25 m beside the axis at 0.7 m (21 degrees off it; + 23.2 degrees): every kind too.
  assert.ok(Math.abs(0.7 * Math.sin(20.9 * DEG) - 0.25) < 0.001);
  for (const side of [1, -1]) assert.deepEqual(off(side * 20.9, 0.7), [0, 0, 0], `${side * 20.9} degrees at 0.7 m, level, 0.25 m beside the axis`);
  // On the shoulder itself: the crosshair 0.25 m to the side of the axis at 1.4 m high (inside the
  // torso), pitched down to it. 0.4 m away that is 28.7 degrees off the axis point (d = 0.52 m:
  // + 30 degrees, the stab to 50), 0.7 m away (at 1.35 m) 18.4 degrees off: every kind hits.
  /** Every kind against a standing body with its feet at (x, z), the aim at the point (ax, ay, az). */
  const aimAt = (x, z, ax, ay, az) => {
    const len = Math.hypot(ax, ay - eye, az);
    return KINDS.map((k) => pick(k, [x], [z], open, [0], [ax / len, (ay - eye) / len, az / len]));
  };
  for (const side of [1, -1]) {
    assert.deepEqual(aimAt(side * 0.25, -0.4, 0, 1.4, -0.4), [0, 0, 0], `0.4 m, the crosshair on the ${side > 0 ? 'left' : 'right'} shoulder`);
    assert.deepEqual(aimAt(side * 0.25, -0.7, 0, 1.35, -0.7), [0, 0, 0], `0.7 m, the crosshair on the ${side > 0 ? 'left' : 'right'} shoulder`);
  }
  // Over the head the body is only as wide as the head: where the axis point is the head centre
  // (the aim passes above it), the cone widens by atan(HITBOX.HEAD_RADIUS / d), not the torso's.
  // 1 m away that is + 9.1 degrees (the torso's would be 16.7), 0.5 m away + 17.7 (30.9): an aim
  // 13 degrees (at 1 m) or 24 degrees (at 0.5 m) past each kind's own half-angle over the head
  // centre misses (with the torso's radius it would land a hand's width over the head); 6 degrees
  // past it still lands.
  /** Every kind, a standing body `dist` metres ahead, aimed `extra` degrees past each kind's half-angle above its head centre. */
  const overHead = (dist, extra) =>
    KINDS.map((k) => {
      const up = Math.atan2(headHeight(0) - eye, dist) + meleeParams(k).halfAngle + extra * DEG;
      return pick(k, [0], [-dist], open, [0], [0, Math.sin(up), -Math.cos(up)]);
    });
  assert.deepEqual(overHead(1, 13), [-1, -1, -1], '1 m, 13 degrees past the half-angle over the head: a miss');
  assert.deepEqual(overHead(0.5, 24), [-1, -1, -1], '0.5 m, 24 degrees past the half-angle over the head: a miss');
  assert.deepEqual(overHead(1, 6), [0, 0, 0], '1 m, 6 degrees past the half-angle over the head: still the head');
  assert.deepEqual(overHead(0.5, 6), [0, 0, 0], '0.5 m, 6 degrees past the half-angle over the head: still the head');
  // A wall in the way of the nearest: the next one.
  const wall = { lineOfSight: (ax, ay, az, bx, by, bz) => bz < -0.5 };
  assert.equal(pick(MELEE_KIND.QUICK, [0, 0], [-1.2, -0.4], wall), 0);
  assert.equal(pick(MELEE_KIND.QUICK, [0], [-0.4], wall), -1);
  assert.equal(out.index, -1);
  // A crouched body is lower: aimed level, the aim passes over its head, so its axis point is the
  // head centre and the cone widens by the head's radius. From 0.3 m the head is 63 degrees down
  // and from 0.6 m 44 degrees (d = 0.83 m: + 10.9, the slash to 42.9): no kind reaches it, the
  // player has to look down. From 1 m, 30 degrees down (+ 7.9), the quick melee (35.9) and the slash
  // (39.9) do, the stab (27.9) not; from 1.5 m (21 degrees down, + 5.7) every kind does.
  const crouched = (dist) => KINDS.map((k) => pick(k, [0], [-dist], open, [1]));
  assert.deepEqual(crouched(0.3), [-1, -1, -1], 'crouched, 0.3 m, aimed level');
  assert.deepEqual(crouched(0.6), [-1, -1, -1], 'crouched, 0.6 m, aimed level: look down');
  assert.deepEqual(crouched(1.0), [0, 0, -1], 'crouched, 1 m, aimed level');
  assert.deepEqual(crouched(1.5), [0, 0, 0], 'crouched, 1.5 m, aimed level');
  const dy = headHeight(1) - eye;
  const n = Math.hypot(dy, 0.3);
  assert.equal(pick(MELEE_KIND.STAB, [0], [-0.3], open, [1], [0, dy / n, -0.3 / n]), 0, 'looked at, it is hit');
});

test('prone (downed) hit zones lie along the ground behind the eyes', () => {
  const prone = (oy, ox = 0) => rayVsPlayer(ox, oy, 5, 0, 0, -1, 50, 0, 0, 0, 1, hit, 0, 0, 0, 0, 0, true) ? hit.zone : ZONE.NONE;
  assert.equal(prone(0.3), ZONE.LIMB, 'a low shot from behind first meets the legs capsule');
  assert.equal(prone(0.55), ZONE.HEAD, 'a shot at prone eye height takes the head');
  assert.equal(prone(1.2), ZONE.NONE, 'a shot over the prone body misses');
  assert.equal(eyeHeight(1, true), 0.55);
  const layout = { legsTop: 0, torsoTop: 0, headY: 0 };
  hitboxLayout(layout, 1, true);
  assert.deepEqual([layout.legsTop, layout.torsoTop, layout.headY], [0.2, 0.42, 0.55]);
});

test('prone (downed) hit zones follow a lean: the head moves by the whole eye offset (CRITIQUE 9.1 residual)', () => {
  // A downed player can lean (the eye and the drawn head move by leanOffset, CONTRACT 5.2 rule 14 /
  // 5.5): the prone head sphere must sit on the leaned eye, not the feet axis, and the torso capsule
  // carries half of it sideways as a standing chest does. Legs stay.
  const off = leanOffset({ x: 0, y: 0, z: 0 }, 0, 1);
  const proneLean = (oy, ox = 0, lean = 1, yaw = 0) => rayVsPlayer(ox, oy, 5, 0, 0, -1, 50, 0, 0, 0, 1, hit, yaw, lean, 0, 0, 0, true) ? hit.zone : ZONE.NONE;
  assert.equal(proneLean(0.55 + off.y, off.x), ZONE.HEAD, 'a shot at the leaned prone head takes the head');
  assert.equal(proneLean(0.55, 0), ZONE.NONE, 'the unleaned prone head centre is empty air at full lean');
  assert.equal(proneLean(0.55 + off.y, -off.x, -1), ZONE.HEAD, 'a left lean mirrors it');
  assert.equal(proneLean(0.55, 0, 0), ZONE.HEAD, 'lean 0 is the old prone body');
  const hc = zoneCenter({ x: 0, y: 0, z: 0 }, 0, 0, 0, 1, ZONE.HEAD, 0, 1, 0, 0, 0, true);
  assert.ok(Math.abs(hc.x - off.x) < 1e-12 && Math.abs(hc.y - (0.55 + off.y)) < 1e-12 && Math.abs(hc.z - off.z) < 1e-12, `zoneCenter HEAD follows the lean: ${JSON.stringify(hc)}`);
  const tc = zoneCenter({ x: 0, y: 0, z: 0 }, 0, 0, 0, 1, ZONE.TORSO, 0, 1, 0, 0, 0, true);
  assert.ok(Math.abs(tc.x - off.x / 2) < 1e-12 && Math.abs(tc.y - 0.31) < 1e-12 && Math.abs(tc.z - off.z / 2) < 1e-12, `zoneCenter TORSO carries half the lean sideways, no drop: ${JSON.stringify(tc)}`);
  const lc = zoneCenter({ x: 0, y: 0, z: 0 }, 0, 0, 0, 1, ZONE.LIMB, 0, 1, 0, 0, 0, true);
  assert.deepEqual([lc.x, lc.y, lc.z], [0, 0.1, 0], 'zoneCenter LIMB does not follow the lean');
});
