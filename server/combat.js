// Combat resolution (CONTRACT 6.4): hitscan and melee against lag-compensated
// targets, grenades through the shared projectile sim, explosions and the one
// place health changes. Nothing here allocates per shot except the event
// records that travel in the next snapshot.

import { ZONE, HIT_KIND, RAY, PROJECTILE_RADIUS, MAX_PLAYERS, PHASE, PROP_BLAST, PROP_DAMAGE_SCALE, PERK_BIT } from '../shared/constants.js';
import { damageZombie, sampleActor } from './zombies.js';
import { PROPS } from '../shared/props.js';
import { WEAPONS, EQUIPMENT, causeIndex, meleeParams } from '../shared/weapons.js';
import { spreadDirection, computeDamage, damageAtDistance, explosionDamage, flashEffect, meleeDamage, meleeTarget } from '../shared/ballistics.js';
import { createBulletTrace, createRayHit, traceDamageMul } from '../shared/sim/world.js';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { onShotOutcome } from './anticheat.js';
import { createProjectile, launchProjectile, createProjectileOut, stepProjectile } from '../shared/sim/projectiles.js';
import { getEyePos, zoneCenter } from '../shared/pose.js';
import { postureOffset } from '../shared/sim/posture.js';
import { dirFromAngles } from '../shared/math.js';
import { killPlayer, logDamage } from './scoring.js';
import { BLAST_AVOID_MS } from './spawns.js';
import { weaponTally } from './matchStats.js';
import { closeSwap } from './spawnSwap.js';
import { dropsOnLethal, dropPlayer, finishDowned } from './revive.js';

const _dir = { x: 0, y: 0, z: -1 };
const _trace = createBulletTrace();
const _hit = createPlayerHit();
const _ray = createRayHit();
const _pose = { x: 0, y: 0, z: 0, crouchT: 0, yaw: 0, lean: 0, ahead: 0, right: 0, up: 0, alive: false, downed: false };
/** hitbox-pose: a body's head posture offset in the world (shared/sim/posture.js). */
const _po = { x: 0, y: 0, z: 0 };
const _eye = { x: 0, y: 0, z: 0 };
const _chest = { x: 0, y: 0, z: 0 };
const _headPt = { x: 0, y: 0, z: 0 };
const _knife = { index: -1, x: 0, y: 0, z: 0, dist: 0 };
const _flash = { intensity: 0, duration: 0 };
const _projOut = createProjectileOut();

// Targets of the shot being resolved, each at its rewound pose, with the
// damage the pellets have dealt it so far. Index-aligned scratch arrays.
const SLOTS = MAX_PLAYERS + 4;
/** @type {any[]} */
const _targets = new Array(SLOTS).fill(null);
const _tx = new Float64Array(SLOTS);
const _ty = new Float64Array(SLOTS);
const _tz = new Float64Array(SLOTS);
const _tCrouch = new Float64Array(SLOTS);
const _tYaw = new Float64Array(SLOTS);
const _tLean = new Float64Array(SLOTS);
const _tDown = new Uint8Array(SLOTS);
const _tPx = new Float64Array(SLOTS);
const _tPy = new Float64Array(SLOTS);
const _tPz = new Float64Array(SLOTS);
const _dmg = new Float64Array(SLOTS);
const _nom = new Float64Array(SLOTS);
const _bestDmg = new Float64Array(SLOTS);
const _zone = new Int8Array(SLOTS);
const _aPose = { x: 0, y: 0, z: 0, yaw: 0, scale: 1, scaleX: 1, alive: false };
const _aDmg = new Float64Array(18);
const _aBest = new Float64Array(18);
const _aZone = new Int8Array(18);
const _aActor = new Array(18).fill(null);
const _hx = new Float64Array(SLOTS);
const _hy = new Float64Array(SLOTS);
const _hz = new Float64Array(SLOTS);
let _targetCount = 0;

// The props this shot hit, and what it did to them: a pellet counts a prop once (a car has several
// boxes), the pellets of a shotgun add up.
const PROP_SLOTS = 8;
/** @type {Int32Array} the prop each entry is (the map's prop index) */
const _propIdx = new Int32Array(PROP_SLOTS);
/** @type {Float64Array} what this shot did to it */
const _propDmg = new Float64Array(PROP_SLOTS);
let _propCount = 0;
/** @type {Int32Array} the props this pellet hit */
const _pelletIdx = new Int32Array(PROP_SLOTS);
let _pelletCount = 0;

/**
 * Living enemies of `shooter` that can be damaged, each where (and facing the
 * way) the shooter saw it (history at `rewindTime`). Teammates and spawn-protected
 * players are not targets and do not block bullets; after the result (PHASE.POST)
 * nobody is.
 */
function gatherTargets(match, shooter, rewindTime) {
  let n = 0;
  // Once the match is decided nobody is a target: a burst or a knife swing that was already
  // under way passes through for show instead of reporting a hit that deals no damage.
  if (match.phase === PHASE.POST) {
    _targetCount = 0;
    return;
  }
  for (const target of match.players.values()) {
    if (target === shooter || !target.hasEntity || n >= SLOTS) continue;
    const t = target.state;
    if (!t.alive || t.spawnProt > 0 || !match.mode.isEnemy(shooter.state, t)) continue;
    if (match.history.sample(target.id, rewindTime, _pose)) {
      _tx[n] = _pose.x;
      _ty[n] = _pose.y;
      _tz[n] = _pose.z;
      _tCrouch[n] = _pose.crouchT;
      _tYaw[n] = _pose.yaw;
      _tLean[n] = _pose.lean;
      _tDown[n] = _pose.downed ? 1 : 0;
      postureOffset(_po, _pose.ahead, _pose.right, _pose.up, _pose.yaw);
    } else {
      _tx[n] = t.x;
      _ty[n] = t.y;
      _tz[n] = t.z;
      _tCrouch[n] = t.crouchT;
      _tYaw[n] = t.yaw;
      _tLean[n] = t.lean;
      _tDown[n] = t.downed ? 1 : 0;
      const pp = target.posture;
      if (pp) postureOffset(_po, pp.ahead, pp.right, pp.up, t.yaw);
      else _po.x = _po.y = _po.z = 0;
    }
    _tPx[n] = _po.x;
    _tPy[n] = _po.y;
    _tPz[n] = _po.z;
    _targets[n] = target;
    _dmg[n] = 0;
    _nom[n] = 0;
    _bestDmg[n] = -1;
    _zone[n] = ZONE.NONE;
    n++;
  }
  _targetCount = n;
}

function releaseTargets() {
  for (let i = 0; i < _targetCount; i++) _targets[i] = null;
  _targetCount = 0;
}

/**
 * Resolve one trigger pull: `fire` event first, then `hit` / `kill`.
 * @param {import('./match.js').Match} match
 * @param {any} shooter MatchPlayer
 * @param {import('../shared/types.js').ShotAction} shot
 * @param {number} rewindTime server ms the targets are rewound to
 */
export function resolveShot(match, shooter, shot, rewindTime) {
  const def = WEAPONS[shot.weapon];
  if (!def) return;
  const world = match.world;
  const ox = shot.ox;
  const oy = shot.oy;
  const oz = shot.oz;
  gatherTargets(match, shooter, rewindTime);
  const count = _targetCount;
  const ends = new Array(shot.pellets * 4);
  _propCount = 0;
  for (let i = 0; i < shot.pellets; i++) {
    spreadDirection(_dir, shot.yaw, shot.pitch, shot.spread, shot.seed, i);
    const dx = _dir.x;
    const dy = _dir.y;
    const dz = _dir.z;
    world.traceBullet(ox, oy, oz, dx, dy, dz, def.maxRange, def.penPower, _trace);
    // A bullet that hit a prop damages it: the prop takes a share of what the round would do to a
    // player. The multiplier is the one the bullet carried INTO the prop (the impact's own is what is
    // left after it, and a bullet that stops there carries none).
    _pelletCount = 0;
    let mul = 1;
    for (let k = 0; k < _trace.count; k++) {
      const imp = _trace.impacts[k];
      const solid = world.solids[imp.solid];
      if (!imp.exit && solid && solid.kind === 'prop') {
        addPropDamage(solid.prop, computeDamage(def, imp.t, ZONE.BODY, mul) * PROP_DAMAGE_SCALE);
      }
      mul = imp.mul;
    }
    let bestT = _trace.endT;
    let best = -1;
    let bestZone = ZONE.NONE;
    for (let k = 0; k < count; k++) {
      if (!rayNearPlayer(ox, oy, oz, dx, dy, dz, bestT, _tx[k], _ty[k], _tz[k])) continue;
      if (rayVsPlayer(ox, oy, oz, dx, dy, dz, bestT, _tx[k], _ty[k], _tz[k], _tCrouch[k], _hit, _tYaw[k], _tLean[k], _tPx[k], _tPy[k], _tPz[k], _tDown[k] === 1) && _hit.t < bestT) {
        bestT = _hit.t;
        best = k;
        bestZone = _hit.zone;
      }
    }
    // Graveyard actors at the same rewind, tested in actor-local scaled space.
    let actorSlot = -1;
    let actorT = Infinity;
    let actorZone = ZONE.NONE;
    let actorRef = null;
    if (match.horde) {
      for (const a of match.horde.actors) {
        if (!a.active || !a.alive) continue;
        if (!sampleActor(match.horde, a.id, rewindTime, _aPose) || !_aPose.alive) continue;
        const sy = _aPose.scale;
        const sxz = sy * _aPose.scaleX;
        if (!rayNearPlayer(ox, oy, oz, dx, dy, dz, bestT, _aPose.x, _aPose.y, _aPose.z, 1.2 * sxz)) continue;
        const lx = (ox - _aPose.x) / sxz;
        const ly = (oy - _aPose.y) / sy;
        const lz = (oz - _aPose.z) / sxz;
        const ldx = dx / sxz;
        const ldy = dy / sy;
        const ldz = dz / sxz;
        const llen = Math.sqrt(ldx * ldx + ldy * ldy + ldz * ldz) || 1;
        if (!rayVsPlayer(lx, ly, lz, ldx / llen, ldy / llen, ldz / llen, bestT * llen, 0, 0, 0, 0, _hit, _aPose.yaw, 0, 0, 0, 0, false)) continue;
        const wt = _hit.t / llen;
        if (wt < actorT && wt < bestT) {
          actorT = wt;
          actorSlot = a.slot;
          actorZone = _hit.zone;
          actorRef = a;
        }
      }
    }
    let ex = ox + dx * bestT;
    let ey = oy + dy * bestT;
    let ez = oz + dz * bestT;
    const e = i * 4;
    if (best >= 0) {
      const dmg = computeDamage(def, bestT, bestZone, traceDamageMul(_trace, bestT));
      _dmg[best] += dmg;
      _nom[best] += computeDamage(def, bestT, bestZone, 1);
      if (dmg > _bestDmg[best]) {
        _bestDmg[best] = dmg;
        _zone[best] = bestZone;
        _hx[best] = ex;
        _hy[best] = ey;
        _hz[best] = ez;
      }
      ends[e] = ex;
      ends[e + 1] = ey;
      ends[e + 2] = ez;
      ends[e + 3] = HIT_KIND.PLAYER;
    } else if (actorSlot >= 0) {
      // Leak-safe: the shared fire event carries the trace's world end, never the actor's point.
      const base = damageAtDistance(def, actorT) * traceDamageMul(_trace, actorT);
      const zm = actorZone === ZONE.HEAD ? 2.2 : actorZone === ZONE.LIMB ? def.limbMult : 1;
      const admg = base * zm;
      _aDmg[actorSlot] += admg;
      if (admg > _aBest[actorSlot]) {
        _aBest[actorSlot] = admg;
        _aZone[actorSlot] = actorZone;
        _aActor[actorSlot] = actorRef;
      }
      ex = ox + dx * _trace.endT;
      ey = oy + dy * _trace.endT;
      ez = oz + dz * _trace.endT;
      ends[e] = ex;
      ends[e + 1] = ey;
      ends[e + 2] = ez;
      ends[e + 3] = _trace.stopped ? HIT_KIND.WORLD : HIT_KIND.NONE;
    } else {
      ends[e] = ex;
      ends[e + 1] = ey;
      ends[e + 2] = ez;
      ends[e + 3] = _trace.stopped ? HIT_KIND.WORLD : HIT_KIND.NONE;
    }
  }
  match.emit({ type: 'fire', id: shooter.id, w: def.index, seq: shot.seq, ox, oy, oz, ends });
  let hit = false;
  for (let k = 0; k < count; k++) {
    const amount = Math.round(_dmg[k]);
    if (amount > 0) {
      hit = true;
      applyDamage(match, _targets[k], shooter.id, amount, def.id, _zone[k], _hx[k], _hy[k], _hz[k], ox, oy, oz, _nom[k]);
    }
  }
  let actorHit = false;
  if (match.horde) {
    const hellfire = (shooter.state.perks & PERK_BIT.HELLFIRE) !== 0;
    for (let sIdx = 0; sIdx < 18; sIdx++) {
      const amount = Math.round(_aDmg[sIdx]);
      const a = _aActor[sIdx];
      _aDmg[sIdx] = 0;
      _aBest[sIdx] = 0;
      _aActor[sIdx] = null;
      if (!a || amount <= 0) continue;
      const applied = damageZombie(match, a, shooter.id, amount, _aZone[sIdx], def.id);
      if (applied > 0) {
        actorHit = true;
        if (hellfire && a.active) {
          a.burnUntil = match.time + 3000;
          a.burnOwner = shooter.id;
          a.burnCause = def.id;
        }
      }
    }
  }
  // One shot that damaged anyone, however many pellets or targets (accuracy, 6.7; the weapon's too).
  if (hit || actorHit) {
    shooter.shotsHit += 1;
    weaponTally(shooter, def.id).hits += 1;
  }
  if (shooter.antiCheat) {
    onShotOutcome(shooter.antiCheat, match.tick, hit || actorHit, false, shooter.score?.kills || 0, shooter.shots || 0, shooter.shotsHit || 0, shooter.headshots || 0);
  }
  // The props this shot hit: the shot's own damage lands on the players first, then the props go up.
  for (let q = 0; q < _propCount; q++) damageProp(match, _propIdx[q], _propDmg[q], shooter.id);
  _propCount = 0;
  releaseTargets();
}

/**
 * Knife strike of the attack in `state.meleeKind` (quick, slash or stab, each
 * with its own reach, cone and damage: meleeParams), against every target at
 * its rewound pose: the shared meleeTarget picks the body (the point of its
 * axis nearest the aim), meleeDamage makes it lethal from behind (the
 * victim's rewound position and facing). Otherwise a world ray of the same
 * reach decides between a wall (with its surface, for the sound) and thin
 * air. The `melee` event comes first, names the attack and says whether the
 * hit kills.
 * @param {import('./match.js').Match} match @param {any} attacker MatchPlayer @param {number} rewindTime server ms
 */
export function resolveMelee(match, attacker, rewindTime) {
  const s = attacker.state;
  const world = match.world;
  const kind = s.meleeKind;
  const reach = meleeParams(kind).reach;
  getEyePos(_eye, s);
  dirFromAngles(_dir, s.yaw, s.pitch);
  const ax = _dir.x;
  const ay = _dir.y;
  const az = _dir.z;
  const ex = _eye.x;
  const ey = _eye.y;
  const ez = _eye.z;
  gatherTargets(match, attacker, rewindTime);
  const k = meleeTarget(_knife, world, kind, ex, ey, ez, ax, ay, az, _tx, _ty, _tz, _tCrouch, _targetCount);
  if (k >= 0) {
    const victim = _targets[k];
    const amount = meleeDamage(kind, s.x, s.z, _tx[k], _tz[k], _tYaw[k]);
    const kill = victim.state.health - amount <= 0;
    const { x, y, z } = _knife;
    releaseTargets();
    match.emit({ type: 'melee', id: attacker.id, hit: HIT_KIND.PLAYER, x, y, z, surface: -1, victim: victim.id, kill, kind });
    applyDamage(match, victim, attacker.id, amount, 'knife', ZONE.TORSO, x, y, z, ex, ey, ez);
    return;
  }
  releaseTargets();
  // Graveyard actors: same reach/cone, nearest wins; the shared event names no AI victim.
  if (match.horde) {
    const params = meleeParams(kind);
    const cosHalf = Math.cos(params.halfAngle);
    let bestA = null;
    let bestD = Infinity;
    let bestX = 0, bestZ = 0, bestYaw = 0;
    for (const a of match.horde.actors) {
      if (!a.active || !a.alive) continue;
      if (!sampleActor(match.horde, a.id, rewindTime, _aPose) || !_aPose.alive) continue;
      const dx = _aPose.x - ex;
      const dy = _aPose.y + a.height * 0.5 - ey;
      const dz = _aPose.z - ez;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > reach * reach) continue;
      const d = Math.sqrt(d2) || 1;
      if ((dx * ax + dy * ay + dz * az) / d < cosHalf) continue;
      if (d < bestD) {
        bestD = d;
        bestA = a;
        bestX = _aPose.x; bestZ = _aPose.z; bestYaw = _aPose.yaw;
      }
    }
    if (bestA) {
      // The rewound pose judges the backstab and the reach; the shared melee event names
      // the swing's own point from the attacker's eye, like the player branch's knife point.
      const amount = meleeDamage(kind, s.x, s.z, bestX, bestZ, bestYaw);
      const kill = bestA.hp - amount <= 0;
      match.emit({ type: 'melee', id: attacker.id, hit: HIT_KIND.WORLD, x: ex + ax * bestD, y: ey + ay * bestD, z: ez + az * bestD, surface: -1, victim: 0, kill, kind });
      damageZombie(match, bestA, attacker.id, amount, ZONE.TORSO, 'knife');
      return;
    }
  }
  if (world.raycast(ex, ey, ez, ax, ay, az, reach, RAY.BULLET, _ray)) {
    match.emit({ type: 'melee', id: attacker.id, hit: HIT_KIND.WORLD, x: _ray.x, y: _ray.y, z: _ray.z, surface: _ray.surface, victim: 0, kill: false, kind });
  } else {
    match.emit({ type: 'melee', id: attacker.id, hit: HIT_KIND.NONE, x: ex + ax * reach, y: ey + ay * reach, z: ez + az * reach, surface: -1, victim: 0, kill: false, kind });
  }
}

/**
 * A grenade leaves a hand: launch it and tell everyone.
 * @param {import('./match.js').Match} match @param {any} thrower MatchPlayer
 * @param {import('../shared/types.js').ThrowAction} throwAction
 */
export function spawnProjectile(match, thrower, throwAction) {
  const p = launchProjectile(match.projectilePool.pop() || createProjectile(), match.nextProjectileId++, thrower.id, throwAction);
  p.team = thrower.state.team;
  match.projectiles.push(p);
  match.emit({
    type: 'throw', id: thrower.id, kind: p.kindIndex, projId: p.id,
    x: throwAction.ox, y: throwAction.oy, z: throwAction.oz, vx: throwAction.vx, vy: throwAction.vy, vz: throwAction.vz, fuse: throwAction.fuse,
  });
  return p;
}

/** What one frag does to one player: scaled by distance and by how much of the body the blast can reach. */
function fragOne(match, p, eq, target, cy) {
  if (!target.hasEntity) return;
  const t = target.state;
  if (!t.alive) return;
  const world = match.world;
  // The chest and head points of the body as it is, leaned or not (5.5): a lean out past cover
  // exposes them, a lean in behind it hides them.
  zoneCenter(_chest, t.x, t.y, t.z, t.crouchT, ZONE.TORSO, t.yaw, t.lean);
  const ddx = _chest.x - p.x;
  const ddy = _chest.y - cy;
  const ddz = _chest.z - p.z;
  const dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
  if (dist >= eq.radius) return;
  let open = 0;
  if (world.lineOfSight(p.x, cy, p.z, t.x, t.y + 0.2, t.z)) open++;
  if (world.lineOfSight(p.x, cy, p.z, _chest.x, _chest.y, _chest.z)) open++;
  const pp = target.posture;
  if (pp) postureOffset(_po, pp.ahead, pp.right, pp.up, t.yaw);
  else _po.x = _po.y = _po.z = 0;
  zoneCenter(_headPt, t.x, t.y, t.z, t.crouchT, ZONE.HEAD, t.yaw, t.lean, _po.x, _po.y, _po.z);
  if (world.lineOfSight(p.x, cy, p.z, _headPt.x, _headPt.y, _headPt.z)) open++;
  const amount = Math.round(explosionDamage(eq, dist, open / 3));
  if (amount > 0) applyDamage(match, target, p.owner, amount, 'frag', ZONE.NONE, _chest.x, _chest.y, _chest.z, p.x, cy, p.z, explosionDamage(eq, dist, 1));
}

/**
 * Frag: every living non-teammate, then the thrower. The thrower comes last
 * so that what its own grenade earns it never depends on the order players
 * happen to be stored in: kills by the blast are scored by a thrower who is
 * still alive, and only then does the blast reach the thrower itself.
 */
function fragDamage(match, p, eq) {
  const cy = p.y + PROJECTILE_RADIUS;
  const teams = match.mode.hasTeams;
  for (const target of match.players.values()) {
    if (target.id === p.owner || (teams && target.state.team === p.team)) continue;
    fragOne(match, p, eq, target, cy);
  }
  const thrower = match.players.get(p.owner);
  if (thrower) fragOne(match, p, eq, thrower, cy);
  if (match.horde) {
    for (const a of match.horde.actors) {
      if (!a.active || !a.alive) continue;
      const cx = a.x;
      const cyy = a.y + a.height * 0.62;
      const cz = a.z;
      const dx = cx - p.x;
      const dy = cyy - cy;
      const dz = cz - p.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist >= eq.radius) continue;
      let open = 0;
      if (match.world.lineOfSight(p.x, cy, p.z, a.x, a.y + 0.2, a.z)) open++;
      if (match.world.lineOfSight(p.x, cy, p.z, cx, cyy, cz)) open++;
      const amount = Math.round(explosionDamage(eq, dist, open / 2));
      if (amount > 0) damageZombie(match, a, p.owner, amount, ZONE.NONE, 'frag');
    }
  }
}

/**
 * What the prop's blast does to one player: scaled by distance and by how much of the body the blast
 * can reach. The burnt-out prop is hollow, so it does not shield the blast (a wreck is a shell).
 * @param {import('./match.js').Match} match @param {any} target @param {any} blast the prop's blast
 * @param {number} x @param {number} y @param {number} z the centre of the blast @param {number} by the credit
 */
function propBlastOne(match, target, blast, x, y, z, by) {
  if (!target.hasEntity) return;
  const t = target.state;
  if (!t.alive) return;
  const world = match.world;
  zoneCenter(_chest, t.x, t.y, t.z, t.crouchT, ZONE.TORSO, t.yaw, t.lean);
  const ddx = _chest.x - x;
  const ddy = _chest.y - y;
  const ddz = _chest.z - z;
  const dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
  if (dist >= blast.radius) return;
  let open = 0;
  if (world.lineOfSight(x, y, z, t.x, t.y + 0.2, t.z, RAY.SHOT)) open++;
  if (world.lineOfSight(x, y, z, _chest.x, _chest.y, _chest.z, RAY.SHOT)) open++;
  const pp = target.posture;
  if (pp) postureOffset(_po, pp.ahead, pp.right, pp.up, t.yaw);
  else _po.x = _po.y = _po.z = 0;
  zoneCenter(_headPt, t.x, t.y, t.z, t.crouchT, ZONE.HEAD, t.yaw, t.lean, _po.x, _po.y, _po.z);
  if (world.lineOfSight(x, y, z, _headPt.x, _headPt.y, _headPt.z, RAY.SHOT)) open++;
  const amount = Math.round(explosionDamage(blast, dist, open / 3));
  if (amount > 0) applyDamage(match, target, by, amount, 'prop', ZONE.NONE, _chest.x, _chest.y, _chest.z, x, y, z, explosionDamage(blast, dist, 1));
}

/**
 * The prop goes up (CONTRACT 6.4 "Destructible props"): its solid stops stopping bullets, its blast
 * hurts what is near it, everyone hears it, and the credit is the player whose shot set it off.
 * @param {import('./match.js').Match} match @param {number} index the map's prop index @param {number} by the credit
 */
function blowProp(match, index, by) {
  const prop = match.mapDef.props[index];
  const def = PROPS[prop.type];
  const y = prop.y + Math.min(def.size[1], 2.2) * 0.5;
  match.world.hollowProp(index);
  match.emit({ type: 'propblown', prop: index, x: prop.x, y, z: prop.z, by });
  const shooter = match.players.get(by);
  match.hear('explosion', prop.x, y, prop.z, by, shooter ? shooter.state.team : 0, 70);
  const blast = {
    radius: PROP_BLAST.radius * def.blast,
    innerRadius: PROP_BLAST.innerRadius * def.blast,
    maxDamage: PROP_BLAST.maxDamage * def.blast,
    minDamage: PROP_BLAST.minDamage * def.blast,
  };
  match.addBlast(prop.x, y, prop.z, blast.radius, match.time + BLAST_AVOID_MS);
  // As a frag does (6.4b): the blast hurts enemies and the player who set it off, never a
  // teammate of theirs - and a teammate it never touches is never scored on (scoring.js).
  const teams = match.mode.hasTeams;
  const creditTeam = shooter ? shooter.state.team : 0;
  for (const target of match.players.values()) {
    if (teams && creditTeam && target.id !== by && target.state.team === creditTeam) continue;
    propBlastOne(match, target, blast, prop.x, y, prop.z, by);
  }
  if (match.horde) {
    for (const a of match.horde.actors) {
      if (!a.active || !a.alive) continue;
      const cx = a.x;
      const cyy = a.y + a.height * 0.62;
      const cz = a.z;
      const dx = cx - prop.x;
      const dy = cyy - y;
      const dz = cz - prop.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist >= blast.radius) continue;
      let open = 0;
      if (match.world.lineOfSight(prop.x, y, prop.z, a.x, a.y + 0.2, a.z, RAY.SHOT)) open++;
      if (match.world.lineOfSight(prop.x, y, prop.z, cx, cyy, cz, RAY.SHOT)) open++;
      const amount = Math.round(explosionDamage(blast, dist, open / 2));
      if (amount > 0) damageZombie(match, a, by, amount, ZONE.NONE, 'prop');
    }
  }
}

/**
 * A bullet that hit a prop: the prop takes a share of the bullet's damage, and when it has taken
 * enough it goes up (CONTRACT 6.4 "Destructible props").
 * @param {import('./match.js').Match} match @param {number} index the map's prop index
 * @param {number} amount the damage this shot does to it @param {number} by the shooter
 */
export function damageProp(match, index, amount, by) {
  if (match.destroyedProps.has(index)) return;
  const prop = match.mapDef.props[index];
  const def = prop ? PROPS[prop.type] : null;
  if (!def || !def.hp) return;
  const left = (match.propHp.get(index) ?? def.hp) - amount;
  if (left > 0) {
    match.propHp.set(index, left);
    return;
  }
  match.propHp.delete(index);
  match.destroyedProps.add(index);
  // The credit is the player whose shot hit it last (6.4b): the finishing shot, this one.
  blowProp(match, index, by);
}

/**
 * The prop took `amount` from this shot: the first hit of a prop in a pellet counts once (a car has
 * several boxes), and the pellets of a shotgun add up.
 * @param {number} index the map's prop index @param {number} amount
 */
function addPropDamage(index, amount) {
  for (let q = 0; q < _pelletCount; q++) if (_pelletIdx[q] === index) return;
  if (_pelletCount < PROP_SLOTS) _pelletIdx[_pelletCount++] = index;
  for (let q = 0; q < _propCount; q++) {
    if (_propIdx[q] === index) {
      _propDmg[q] += amount;
      return;
    }
  }
  if (_propCount >= PROP_SLOTS) return;
  _propIdx[_propCount] = index;
  _propDmg[_propCount] = amount;
  _propCount++;
}

/**
 * Flash: humans work out their own blindness client-side, the server does it for bots' AI
 * (flashedUntil). The same numbers are kept for everyone as blindUntil: a kill on a flashed
 * player is a BLINDSIDE (CONTRACT 6.4 Medals).
 */
function flashPlayers(match, p, eq) {
  for (const target of match.players.values()) {
    if (!target.hasEntity || !target.state.alive) continue;
    const t = target.state;
    getEyePos(_eye, t);
    const vx = p.x - _eye.x;
    const vy = p.y - _eye.y;
    const vz = p.z - _eye.z;
    const dist = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1e-4;
    dirFromAngles(_dir, t.yaw, t.pitch);
    const facing = (vx * _dir.x + vy * _dir.y + vz * _dir.z) / dist;
    flashEffect(_flash, eq, dist, facing, match.world.lineOfSight(_eye.x, _eye.y, _eye.z, p.x, p.y, p.z));
    if (_flash.intensity <= 0) continue;
    const until = match.time + _flash.duration * 1000;
    target.blindUntil = Math.max(target.blindUntil, until);
    if (target.brain) target.flashedUntil = Math.max(target.flashedUntil, until);
  }
}

function explode(match, p) {
  const eq = EQUIPMENT[p.kind];
  match.emit({ type: 'explode', kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner, projId: p.id });
  match.hear('explosion', p.x, p.y, p.z, p.owner, p.team || 0, eq.loudness);
  if (p.kind === 'frag') {
    match.addBlast(p.x, p.y, p.z, eq.radius, match.time + BLAST_AVOID_MS);
    fragDamage(match, p, eq);
  } else if (p.kind === 'smoke') {
    match.smokes.push({ id: p.id, x: p.x, y: p.y, z: p.z, radius: eq.radius, until: Math.round(match.time + eq.duration * 1000) });
    match.smokesDirty = true;
  } else if (p.kind === 'flash') {
    flashPlayers(match, p, eq);
  }
}

/**
 * Advance every grenade one tick (CONTRACT 6.3 step 4).
 * @param {import('./match.js').Match} match @param {number} dt seconds
 */
export function stepProjectiles(match, dt) {
  const list = match.projectiles;
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    stepProjectile(p, match.world, dt, _projOut);
    if (_projOut.bounced) {
      match.emit({ type: 'bounce', projId: p.id, kind: p.kindIndex, x: _projOut.x, y: _projOut.y, z: _projOut.z, speed: _projOut.speed, surface: _projOut.surface });
      match.hear('bounce', _projOut.x, _projOut.y, _projOut.z, p.owner, p.team || 0, 12);
    }
    const exploded = _projOut.exploded;
    if (exploded || _projOut.lost || !p.alive) {
      list.splice(i, 1);
      if (exploded) explode(match, p);
      match.projectilePool.push(p);
    }
  }
}

/**
 * The one place health changes. Spawn protection blocks everything except fall /
 * world damage (no `hit` event either).
 * Once the match is decided (PHASE.POST: the rest of that tick, after which it
 * is never stepped again) nothing is hurt any more, and the scores stay what
 * the result said.
 * @param {import('./match.js').Match} match
 * @param {any} victim MatchPlayer
 * @param {number} attackerId 0 = the world
 * @param {number} amount
 * @param {string} cause a CAUSE_IDS id
 * @param {number} zone ZONE.*
 * @param {number} px hit point @param {number} py @param {number} pz
 * @param {number} sx source (attacker eye, blast centre) @param {number} sy @param {number} sz
 * @param {number} [nominalAmount] damage before penetration / blast-exposure mitigation (defaults to `amount`)
 */
export function applyDamage(match, victim, attackerId, amount, cause, zone, px, py, pz, sx, sy, sz, nominalAmount) {
  const nominal = Math.round(nominalAmount > 0 ? nominalAmount : amount);
  const s = victim.state;
  if (!victim.hasEntity || !s.alive || !(amount > 0) || match.phase === PHASE.POST) return;
  const environmental = cause === 'fall' || cause === 'world';
  if (s.spawnProt > 0 && !environmental) {
    // Spawn protection absorbs the hit whole: no damage, but the shooter still gets the notice
    // (the hitmarker's muted absorbed state) instead of a miss. Same 'hit' path, same rate class.
    match.emit({
      type: 'hit', victim: victim.id, attacker: attackerId, dmg: 0, zone,
      x: px, y: py, z: pz, hp: Math.ceil(Math.max(s.health, 0)), fatal: false, cause: causeIndex(cause), sx, sy, sz, absorbed: true, nominal,
    });
    return;
  }
  const time = match.time;
  const before = s.health;
  s.health -= amount;
  // The match report's damage: the health this hit removed, never more than the victim had (an
  // overkill and the kill plane's 1000 count nothing extra). Dealt only to another player's hand;
  // taken from anything.
  const removed = Math.round(before - Math.max(s.health, 0));
  victim.damageTaken += removed;
  if (attackerId && attackerId !== victim.id && !environmental) {
    const by = match.players.get(attackerId);
    if (by) {
      by.damage += removed;
      weaponTally(by, cause).damage += removed;
    }
  }
  victim.lastDamageAt = time;
  // Damage taken or dealt ends the spawn swap window of both (CONTRACT 4.2 setLoadout).
  if (victim.swapUntil !== 0) closeSwap(match, victim);
  if (attackerId && attackerId !== victim.id) {
    const by = match.players.get(attackerId);
    if (by && by.swapUntil !== 0) closeSwap(match, by);
  }
  if (attackerId && attackerId !== victim.id && !environmental) logDamage(victim, attackerId, amount, time);
  const fatal = s.health <= 0;
  const source = environmental ? 0 : attackerId;
  match.emit({
    type: 'hit', victim: victim.id, attacker: source, dmg: Math.round(amount), zone,
    x: px, y: py, z: pz, hp: Math.ceil(Math.max(s.health, 0)), fatal, cause: causeIndex(cause), sx, sy, sz, absorbed: false, nominal,
  });
  // Teammate revive (6.4 Revive): a lethal body/blast hit drops instead of eliminating, once
  // per life; a downed player is finished by any headshot or by lethal damage, never dropped again.
  const headshotFinishes = s.downed && zone === ZONE.HEAD && !environmental && cause !== 'bomb';
  if (fatal || headshotFinishes) {
    if (!s.downed && dropsOnLethal(match, victim, cause, zone)) dropPlayer(match, victim, source, cause, sx, sy, sz);
    else if (s.downed) finishDowned(match, victim, source, cause, zone === ZONE.HEAD, sx, sy, sz);
    else killPlayer(match, victim, source, cause, zone === ZONE.HEAD, sx, sy, sz);
  }
}
