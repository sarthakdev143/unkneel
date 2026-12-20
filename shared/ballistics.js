// Pure, fully deterministic ballistics helpers used by BOTH the server (truth)
// and the client (prediction, tracers, crosshair). Nothing here reads global
// state, allocates in the hot path, or imports the collision world (the
// knife's meleeTarget is handed one for its line-of-sight test).

import { MAX_PEN_PATH, PEN_MIN_DAMAGE_MUL, ZONE, MOVE, SMOKE_BLOCK_FRACTION, HITBOX, PERK_BIT, HEALTH_MAX } from './constants.js';
import { clamp, clamp01, lerp, smoothstep, hash2, hashToUnit, distPointSegment, detSinCos, detCos, TAU, DEG2RAD, RAD2DEG } from './math.js';
import { EQUIPMENT, MELEE, meleeParams } from './weapons.js';
import { hitboxLayout } from './pose.js';

/** @typedef {import('./types.js').Vec3Like} Vec3Like */
/** @typedef {import('./types.js').WeaponDef} WeaponDef */
/** @typedef {import('./types.js').EquipmentDef} EquipmentDef */
/** @typedef {import('./types.js').SurfaceDef} SurfaceDef */

/** [sin, cos] scratch for detSinCos. */
const _sc = new Float64Array(2);

// ------------------------------------------------------------- spread -----
/**
 * Seed of one trigger pull. Both sides derive every pellet direction from it.
 * @param {number} playerId @param {number} seq InputCmd.seq that fired
 * @returns {number} uint32
 */
export function shotSeed(playerId, seq) {
  return hash2(playerId, seq);
}

/**
 * Current spread half-angle (radians) of a weapon, including the pellet cone
 * of shotguns. The HUD crosshair gap uses exactly this number.
 * @param {WeaponDef} def
 * @param {number} adsProgress 0..1
 * @param {number} speedFrac horizontal speed / (MOVE.WALK_SPEED * def.mobility), any value (clamped to 0..1)
 * @param {boolean} onGround
 * @param {boolean} crouched
 * @param {number} bloom PlayerState.bloom (radians)
 * @param {number} [leanAmount] |leanAmount(state.lean)|, 0..1 (clamped): a lean holds the body
 *   off-centre, so it pays the same term as movement at that fraction — fully leaned stationary
 *   fire is exactly as wide as fully moving fire, and it settles as the lean returns (5.2 rule 14)
 * @returns {number}
 */
export function computeSpread(def, adsProgress, speedFrac, onGround, crouched, bloom, leanAmount = 0) {
  const a = clamp01(adsProgress);
  const hip = def.hipSpread * (crouched ? def.crouchSpreadMult : 1);
  const base = lerp(hip, def.adsSpread, a);
  const moveTerm = lerp(def.moveSpread, def.adsMoveSpread, a);
  // Walking is one move term; a sprint is half again as wide, and nothing faster is wider still
  // (a shooter's rule: running fire is punished far more than walking fire).
  const move = moveTerm * Math.max(0, Math.min(speedFrac, MOVE.SPRINT_SPEED / MOVE.WALK_SPEED));
  const lean = moveTerm * clamp01(leanAmount);
  const air = onGround ? 0 : def.airSpread;
  const bl = bloom * lerp(1, def.adsBloomMult, a);
  const pellet = def.pelletSpread * lerp(1, 0.85, a);
  return base + move + lean + air + bl + pellet;
}

/**
 * Direction of one pellet. Uniform sample inside a cone of half-angle
 * `spread` around the aim direction, seeded by (seed, pellet).
 * @param {Vec3Like} out receives a unit vector
 * @param {number} yaw @param {number} pitch aim angles (the cmd's angles)
 * @param {number} spread half-angle in radians (ShotAction.spread)
 * @param {number} seed shotSeed(playerId, seq)
 * @param {number} pellet pellet index, 0-based
 * @returns {Vec3Like} out
 */
export function spreadDirection(out, yaw, pitch, spread, seed, pellet) {
  // detSinCos, never Math.sin / cos / tan: the client's predicted pellets and
  // the server's must be the very same floats on every engine.
  detSinCos(spread, _sc);
  const r = (Math.sqrt(hashToUnit(hash2(seed, pellet * 2 + 1))) * _sc[0]) / _sc[1];
  detSinCos(hashToUnit(hash2(seed, pellet * 2 + 2)) * TAU, _sc);
  const ox = _sc[1] * r;
  const oy = _sc[0] * r;
  detSinCos(yaw, _sc);
  const sy = _sc[0];
  const cy = _sc[1];
  detSinCos(pitch, _sc);
  const sp = _sc[0];
  const cp = _sc[1];
  // forward + right * ox + up * oy, where right = (cy, 0, -sy), up = (sy*sp, cp, cy*sp)
  const x = -sy * cp + cy * ox + sy * sp * oy;
  const y = sp + cp * oy;
  const z = -cy * cp - sy * ox + cy * sp * oy;
  const inv = 1 / Math.sqrt(x * x + y * y + z * z);
  out.x = x * inv;
  out.y = y * inv;
  out.z = z * inv;
  return out;
}

// ------------------------------------------------------------- damage -----
/**
 * Base damage of ONE pellet at a distance: dmgNear up to rangeNear, linear
 * falloff to dmgFar at rangeFar, flat beyond.
 * @param {WeaponDef} def @param {number} dist metres
 */
export function damageAtDistance(def, dist) {
  if (dist <= def.rangeNear) return def.dmgNear;
  if (dist >= def.rangeFar) return def.dmgFar;
  return lerp(def.dmgNear, def.dmgFar, (dist - def.rangeNear) / (def.rangeFar - def.rangeNear));
}
/** @param {WeaponDef} def @param {number} zone ZONE.* */
export function zoneMultiplier(def, zone) {
  if (zone === ZONE.HEAD) return def.headMult;
  if (zone === ZONE.LIMB) return def.limbMult;
  return 1;
}
/**
 * Final damage of one pellet (not rounded; the server rounds the per-shot sum
 * per victim before applying it).
 * @param {WeaponDef} def @param {number} dist @param {number} zone
 * @param {number} penMul damage multiplier left after penetrations (1 = none)
 */
export function computeDamage(def, dist, zone, penMul) {
  return damageAtDistance(def, dist) * zoneMultiplier(def, zone) * penMul;
}

// -------------------------------------------------------------- knife -----
// CONTRACT 6.4. The server (at the rewound poses) and offline mode (against its
// dummies) resolve every knife strike with these three, so the two cannot drift.

const _layout = { legsTop: 0, torsoTop: 0, headY: 0 };
const _axis = { x: 0, y: 0, z: 0 };

/**
 * The point of a body's axis nearest an aim ray. The axis is the vertical
 * segment at (x, z) from `bottom` to `top` (absolute heights: the top of the
 * legs to the head centre); the ray starts at the eye and runs along the unit
 * direction (dx, dy, dz), forwards only. Closest points of a segment and a
 * ray: the unconstrained line-to-line height, clamped to the segment, then the
 * ray parameter for it, clamped to the ray (and the height again for that).
 * @param {{x:number, y:number, z:number}} out
 * @returns {{x:number, y:number, z:number}} the same `out`, filled
 */
export function meleeAxisPoint(out, ex, ey, ez, dx, dy, dz, x, z, bottom, top) {
  const px = x - ex;
  const pz = z - ez;
  const hh = dx * dx + dz * dz;
  // Where the aim passes the axis horizontally (looking straight up or down: at the eye).
  const t = hh > 1e-12 ? (dx * px + dz * pz) / hh : 0;
  let y = clamp(ey + t * dy, bottom, top);
  // That axis point projected back onto the ray; behind the eye it is the eye itself.
  if (dx * px + dy * (y - ey) + dz * pz < 0) y = clamp(ey, bottom, top);
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

/** cos MELEE.coneMax: no knife cone, however widened by the body, is wider. */
const MELEE_CONE_MAX_COS = detCos(MELEE.coneMax);

/**
 * The target of one knife strike of `kind` (meleeParams: reach, halfAngle):
 * among `count` candidate bodies (feet at xs/ys/zs[k], stance crouchTs[k]),
 * the nearest whose axis point nearest the aim (meleeAxisPoint, legs top to
 * head centre at that crouchT) is within the reach of the eye and inside the
 * cone about the aim widened toward it by the body, with a clear line to it.
 * The cone: the angle between the aim and the axis point at most
 * min(halfAngle + atan(r / d), MELEE.coneMax), d the eye to the axis point and
 * r the body's radius there: HITBOX.TORSO_RADIUS, or HITBOX.HEAD_RADIUS where
 * the axis point is the head centre (the aim passes over the head, which is
 * no wider than itself). So a crosshair on a shoulder lands point-blank, where
 * the torso spans +-48.6 degrees at 0.4 m (+ atan(0.3 / 0.4) = 36.9 to the
 * cone). Tested without atan (not bit-identical between engines):
 * cos(halfAngle + atan(r / d)) = (d cos halfAngle - r sin halfAngle) / sqrt(d^2 + r^2),
 * the det* sine and cosine.
 * Writes `out.index` (-1: nobody), and for a target the point and distance.
 * @param {{index:number, x:number, y:number, z:number, dist:number}} out
 * @param {{lineOfSight(ax:number, ay:number, az:number, bx:number, by:number, bz:number):boolean}} world
 * @param {number} kind MELEE_KIND.*
 * @param {number} ex @param {number} ey @param {number} ez the attacker's eye
 * @param {number} dx @param {number} dy @param {number} dz the unit aim direction
 * @param {ArrayLike<number>} xs @param {ArrayLike<number>} ys @param {ArrayLike<number>} zs @param {ArrayLike<number>} crouchTs
 * @param {number} count
 * @returns {number} out.index
 */
export function meleeTarget(out, world, kind, ex, ey, ez, dx, dy, dz, xs, ys, zs, crouchTs, count) {
  const attack = meleeParams(kind);
  detSinCos(attack.halfAngle, _sc);
  const sinHalf = _sc[0];
  const cosHalf = _sc[1];
  let best = -1;
  let bestD = attack.reach;
  for (let k = 0; k < count; k++) {
    hitboxLayout(_layout, crouchTs[k]);
    const top = ys[k] + _layout.headY;
    meleeAxisPoint(_axis, ex, ey, ez, dx, dy, dz, xs[k], zs[k], ys[k] + _layout.legsTop, top);
    const vx = _axis.x - ex;
    const vy = _axis.y - ey;
    const vz = _axis.z - ez;
    const d = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (d > bestD) continue;
    if (d > 1e-4) {
      // cos(halfAngle + atan(r / d)), never under cos(coneMax); over the head only the head's radius.
      const r = _axis.y >= top ? HITBOX.HEAD_RADIUS : HITBOX.TORSO_RADIUS;
      const wide = (d * cosHalf - r * sinHalf) / Math.sqrt(d * d + r * r);
      const cosCone = wide > MELEE_CONE_MAX_COS ? wide : MELEE_CONE_MAX_COS;
      if ((vx * dx + vy * dy + vz * dz) / d < cosCone) continue;
    }
    if (!world.lineOfSight(ex, ey, ez, _axis.x, _axis.y, _axis.z)) continue;
    best = k;
    bestD = d;
    out.x = _axis.x;
    out.y = _axis.y;
    out.z = _axis.z;
  }
  out.index = best;
  out.dist = best >= 0 ? bestD : 0;
  return best;
}

/**
 * Is a knife hit a back-stab? It is when the horizontal way from the attacker
 * (ax, az) to the victim (vx, vz) is within 60 degrees of the victim's own
 * facing (dot >= MELEE.backstabCos), so the blade meets its back, and the two
 * are at least MELEE.backstabMinDist apart (overlapping bodies have no back to
 * come from). Where the attacker looks plays no part; neither does pitch.
 * @param {number} ax @param {number} az attacker position
 * @param {number} vx @param {number} vz victim position (rewound, on the server)
 * @param {number} victimYaw radians, any range (rewound, on the server)
 */
export function isBackstab(ax, az, vx, vz, victimYaw) {
  const wx = vx - ax;
  const wz = vz - az;
  const d = Math.sqrt(wx * wx + wz * wz);
  if (!(d >= MELEE.backstabMinDist)) return false;
  detSinCos(victimYaw, _sc);
  return (wx * -_sc[0] + wz * -_sc[1]) / d >= MELEE.backstabCos;
}

/**
 * Damage of one knife hit (CONTRACT 6.4): the attack kind's own number
 * (meleeParams), raised to MELEE.backstabDamage for a back-stab (isBackstab),
 * so every kind kills from behind whatever its frontal number (the quick
 * melee is a two-hit poke, CRITIQUE 8.2).
 * @param {number} kind MELEE_KIND.* (PlayerState.meleeKind)
 * @param {number} ax @param {number} az attacker position
 * @param {number} vx @param {number} vz victim position
 * @param {number} victimYaw
 */
export function meleeDamage(kind, ax, az, vx, vz, victimYaw) {
  const damage = meleeParams(kind).damage;
  return isBackstab(ax, az, vx, vz, victimYaw) ? Math.max(damage, MELEE.backstabDamage) : damage;
}

// -------------------------------------------------------- penetration -----
/**
 * Cost of passing a bullet through one solid.
 * @param {SurfaceDef} surface
 * @param {number} pathLength metres travelled inside the solid along the ray
 * @param {number} solidPen Solid.pen: -1 = derive from surface and path, >= 0 = fixed cost (Infinity = never)
 * @returns {number} cost in penetration-power units (Infinity = impenetrable)
 */
export function penetrationCost(surface, pathLength, solidPen) {
  if (solidPen >= 0) return solidPen;
  if (!Number.isFinite(surface.penCost)) return Infinity;
  if (pathLength > MAX_PEN_PATH) return Infinity;
  return surface.penCost * Math.max(pathLength, 0.01);
}
/**
 * Damage multiplier of a bullet that still has `powerLeft` of its original
 * `penPower`: 1 when nothing was spent, PEN_MIN_DAMAGE_MUL when all of it was.
 */
export function penetrationDamageMul(powerLeft, penPower) {
  return PEN_MIN_DAMAGE_MUL + (1 - PEN_MIN_DAMAGE_MUL) * clamp01(powerLeft / penPower);
}

// -------------------------------------------------------------- recoil ----
/**
 * View kick of one shot (client view effect; bots may use it as aim error).
 * Positive pitch = up, positive yaw = left (same signs as view angles).
 * @param {{pitch:number, yaw:number}} out
 * @param {WeaponDef} def
 * @param {number} burstIndex ShotAction.burstIndex (shots already fired in this burst)
 * @param {number} seed ShotAction.seed
 * @param {number} adsProgress 0..1
 * @param {boolean} crouched
 */
export function recoilKick(out, def, burstIndex, seed, adsProgress, crouched) {
  const r = def.recoil;
  const climb = r.climb[Math.min(burstIndex, r.climb.length - 1)];
  const bias = r.pattern[burstIndex % r.pattern.length];
  const jitterV = 1 + (hashToUnit(hash2(seed, 0x51)) - 0.5) * 0.2;
  const jitterH = hashToUnit(hash2(seed, 0x52)) * 2 - 1;
  const mult = lerp(1, r.adsMult, clamp01(adsProgress)) * (crouched ? r.crouchMult : 1);
  out.pitch = r.vertical * climb * jitterV * mult;
  // Horizontal follows the weapon's pattern at this burst index (the spray is learnable and
  // pullable); the seeded jitter may only move that kick by +-15%, never flip its side.
  out.yaw = r.horizontal * bias * 1.4 * (1 + jitterH * 0.15) * mult;
  return out;
}

// ----------------------------------------------------------------- fov ----
/**
 * Convert the user-facing FOV setting (horizontal degrees at 16:9) to the
 * vertical FOV three.js cameras use. Vertical FOV is aspect independent.
 */
export function verticalFov(horizontalFovDeg) {
  return 2 * Math.atan(Math.tan((horizontalFovDeg * DEG2RAD) / 2) * (9 / 16)) * RAD2DEG;
}
/** Vertical FOV (degrees) after applying an optical zoom factor. */
export function zoomedFov(verticalFovDeg, zoom) {
  return 2 * Math.atan(Math.tan((verticalFovDeg * DEG2RAD) / 2) / zoom) * RAD2DEG;
}
/**
 * Aim vertical FOV for the current ADS progress.
 * @param {number} verticalFovDeg hip vertical fov
 * @param {WeaponDef} def @param {number} adsProgress 0..1
 * @param {number} [zoom] magnification at full ADS: the chosen lens step, else def.adsZoom
 */
export function adsFov(verticalFovDeg, def, adsProgress, zoom = def.adsZoom) {
  const t = smoothstep(0, 1, adsProgress);
  return lerp(verticalFovDeg, zoomedFov(verticalFovDeg, zoom), t);
}
/**
 * The lens zoom one step on from `zoom`: the step nearest to it (a tie goes to the lower one),
 * moved by sign(dir) and held at the ends (a dir that is 0 or not finite keeps `zoom`). A gun without steps is always at its adsZoom, whatever the dir.
 * @param {WeaponDef} def @param {number} zoom @param {number} dir
 */
export function nextZoomStep(def, zoom, dir) {
  const steps = def.zoomSteps;
  if (!steps || steps.length === 0) return def.adsZoom;
  if (!Number.isFinite(dir) || dir === 0) return zoom; // no direction: stay where it is
  let at = 0;
  for (let i = 1; i < steps.length; i++) if (Math.abs(steps[i] - zoom) < Math.abs(steps[at] - zoom)) at = i;
  return steps[clamp(at + Math.sign(dir), 0, steps.length - 1)];
}
/** Mouse sensitivity scale that keeps on-screen speed constant while zoomed. */
export function zoomSensitivityScale(verticalFovDeg, currentFovDeg) {
  return Math.tan((currentFovDeg * DEG2RAD) / 2) / Math.tan((verticalFovDeg * DEG2RAD) / 2);
}

// ---------------------------------------------------------- equipment -----
/**
 * Initial velocity of a thrown projectile.
 * @param {Vec3Like} out
 * @param {number} yaw @param {number} pitch thrower aim
 * @param {EquipmentDef} def
 * @param {number} pvx @param {number} pvz thrower horizontal velocity
 */
export function throwVelocity(out, yaw, pitch, def, pvx, pvz) {
  const p = clamp(pitch + def.throwLoft, -1.45, 1.45);
  detSinCos(p, _sc);
  const sp = _sc[0];
  const cp = _sc[1];
  detSinCos(yaw, _sc);
  out.x = -_sc[0] * cp * def.throwSpeed + pvx * def.inheritVelocity;
  out.y = sp * def.throwSpeed;
  out.z = -_sc[1] * cp * def.throwSpeed + pvz * def.inheritVelocity;
  return out;
}
/**
 * Where a thrown projectile leaves the hand: slightly ahead of and below the
 * eye, on the right-hand side.
 * @param {Vec3Like} out
 * @param {number} ex @param {number} ey @param {number} ez eye position
 * @param {number} yaw
 */
export function throwOrigin(out, ex, ey, ez, yaw) {
  detSinCos(yaw, _sc);
  const sy = _sc[0];
  const cy = _sc[1];
  out.x = ex - sy * 0.35 + cy * 0.18;
  out.y = ey - 0.12;
  out.z = ez - cy * 0.35 - sy * 0.18;
  return out;
}
/**
 * Frag damage at a distance.
 * @param {EquipmentDef} def
 * @param {number} dist metres from the explosion to the victim's chest
 * @param {number} exposure 0..1 fraction of the victim visible from the blast (server: 3 rays feet/chest/head)
 */
export function explosionDamage(def, dist, exposure) {
  if (dist >= def.radius || exposure <= 0) return 0;
  const base = dist <= def.innerRadius ? def.maxDamage : lerp(def.maxDamage, def.minDamage, (dist - def.innerRadius) / (def.radius - def.innerRadius));
  return base * clamp01(exposure);
}
/**
 * Flashbang effect on one viewer. Deterministic: the server runs it for bots,
 * each client runs it for its own camera.
 * @param {{intensity:number, duration:number}} out
 * @param {EquipmentDef} def the `flash` def
 * @param {number} dist eye to flash distance
 * @param {number} facing dot(viewDir, dirToFlash), -1..1
 * @param {boolean} lineOfSight eye can see the flash position
 */
export function flashEffect(out, def, dist, facing, lineOfSight) {
  let intensity = 0;
  if (lineOfSight && dist < def.radius) {
    const distFactor = 1 - smoothstep(def.fullRadius, def.radius, dist);
    const faceFactor = lerp(def.behindMult, 1, smoothstep(-0.2, 0.6, facing));
    intensity = clamp01(distFactor * faceFactor);
  }
  out.intensity = intensity < 0.05 ? 0 : intensity;
  out.duration = out.intensity > 0 ? lerp(def.minDuration, def.maxDuration, out.intensity) : 0;
  return out;
}
/**
 * Radius of a smoke cloud `age` seconds after it popped (0 before, grows over
 * growTime, holds, shrinks to 0 over the last fadeTime).
 * @param {EquipmentDef} def the `smoke` def @param {number} age seconds
 */
export function smokeRadiusAt(def, age) {
  if (age <= 0 || age >= def.duration) return 0;
  const grow = smoothstep(0, def.growTime, age);
  const fade = 1 - smoothstep(def.duration - def.fadeTime, def.duration, age);
  return def.radius * grow * fade;
}

/**
 * Age in seconds of a smoke cloud at a server time (SmokeState.until marks its end).
 * @param {{until:number}} smoke @param {number} serverTimeMs
 * @param {EquipmentDef} [def] default EQUIPMENT.smoke
 */
export function smokeAge(smoke, serverTimeMs, def = EQUIPMENT.smoke) {
  return (serverTimeMs - (smoke.until - def.duration * 1000)) / 1000;
}
/**
 * Current radius of one SmokeState (its wire `radius` is the full radius).
 * @param {{radius:number, until:number}} smoke @param {number} serverTimeMs
 * @param {EquipmentDef} [def] default EQUIPMENT.smoke
 */
export function smokeRadiusNow(smoke, serverTimeMs, def = EQUIPMENT.smoke) {
  const scale = smoke.radius > 0 ? smoke.radius / def.radius : 1;
  return smokeRadiusAt(def, smokeAge(smoke, serverTimeMs, def)) * scale;
}
/**
 * Does a smoke cloud hide point B from point A? THE one smoke-vision test:
 * the server uses it for bots (BotMatchApi.smokeBlocked / lineOfSight / canSee)
 * and the client for the crosshair target and enemy name tags, so nobody ever
 * sees through a cloud the other side treats as opaque. A cloud is a sphere of
 * its current radius around the SmokeState position; the sight line is blocked
 * when it passes within SMOKE_BLOCK_FRACTION of that radius of the centre.
 * Allocation-free.
 * @param {number} ax @param {number} ay @param {number} az
 * @param {number} bx @param {number} by @param {number} bz
 * @param {ReadonlyArray<{x:number, y:number, z:number, radius:number, until:number}>} smokes SmokeState list
 * @param {number} serverTimeMs server time now (ctx.game.getServerTime() / match.time)
 * @param {EquipmentDef} [def] default EQUIPMENT.smoke
 * @returns {boolean}
 */
export function segmentBlockedBySmoke(ax, ay, az, bx, by, bz, smokes, serverTimeMs, def = EQUIPMENT.smoke) {
  for (let i = 0; i < smokes.length; i++) {
    const s = smokes[i];
    const r = smokeRadiusNow(s, serverTimeMs, def) * SMOKE_BLOCK_FRACTION;
    if (r <= 0) continue;
    if (distPointSegment(s.x, s.y, s.z, ax, ay, az, bx, by, bz) <= r) return true;
  }
  return false;
}

// ------------------------------------------------------------- speeds -----
/**
 * Target ground speed for a movement state (before acceleration).
 * @param {WeaponDef|null} def the gun in the hands (heldGunDef); null for the
 *   knife, which moves at MELEE.speedMult (the one place that rule lives) and has no ADS
 * @param {boolean} sprinting @param {boolean} crouched
 * @param {number} adsProgress 0..1
 */
/** Effective fire interval with Overclock (Graveyard): the one place the perk touches cadence. */
export function fireIntervalFor(def, perks) {
  return def.fireInterval * ((perks & PERK_BIT.OVERCLOCK) !== 0 ? 0.68 : 1);
}

/** Standing speed scale with Phantom Soda; a downed crawl is absolute and never scaled. */
export function speedScaleFor(perks, downed) {
  return !downed && (perks & PERK_BIT.PHANTOM_SODA) !== 0 ? 1.25 : 1;
}

/** Health ceiling with Titan Tonic (Graveyard), the normal 100 everywhere else. */
export function maxHealth(perks) {
  return (perks & PERK_BIT.TITAN_TONIC) !== 0 ? 150 : HEALTH_MAX;
}

export function moveSpeed(def, sprinting, crouched, adsProgress) {
  const base = crouched ? MOVE.CROUCH_SPEED : sprinting ? MOVE.SPRINT_SPEED : MOVE.WALK_SPEED;
  if (def === null) return base * MELEE.speedMult;
  return base * def.mobility * lerp(1, def.adsMoveMult, clamp01(adsProgress));
}
/**
 * Fall damage for a fall of `height` metres: 0 up to FALL_SAFE, linear to
 * 100 (lethal) at FALL_LETHAL.
 */
export function fallDamage(height) {
  if (height <= MOVE.FALL_SAFE) return 0;
  return Math.min(100, ((height - MOVE.FALL_SAFE) / (MOVE.FALL_LETHAL - MOVE.FALL_SAFE)) * 100);
}

/** Tolerance of isHardLanding: far below the 0.43 m/s between two fall speeds, far above float residue. */
const HARD_LANDING_EPS = 1e-6;

/**
 * Is a landing at `speed` m/s (downward, at touchdown) a "hard" one (heavier FX)? At or above
 * MOVE.HARD_LANDING_SPEED, to HARD_LANDING_EPS: the fall speeds come in steps of
 * GRAVITY × FALL_GRAVITY_MULT × DT and 10.3 m/s is one of them (every walk-off of about 1.98 to 2.15 m
 * lands on it), so float residue never decides. The one test of it (CONTRACT 5.2 rule 7).
 * @param {number} speed
 */
export function isHardLanding(speed) {
  return speed >= MOVE.HARD_LANDING_SPEED - HARD_LANDING_EPS;
}
