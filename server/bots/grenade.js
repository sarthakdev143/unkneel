// Grenades: when to throw one, the arc that lands it, the hands that throw it,
// and getting away from other people's.
//
// A throw is solved, not guessed: the launch elevation comes from the
// ballistic equation for the grenade's speed and gravity, and the candidate
// is then flown through the real grenade physics (shared/sim/projectiles.js,
// at half the tick rate) to see where it actually ends up after walls, bounces
// and the fuse. It is only thrown when that spot is near the target, in sight
// of it, clear of team-mates and a safe distance from the thrower.

import { BUTTON, EQUIP_PHASE, EQUIP_KIND, THROW_WINDUP } from '../../shared/constants.js';
import { EQUIPMENT, LETHAL_ID, equipmentIndex } from '../../shared/weapons.js';
import { throwVelocity, throwOrigin } from '../../shared/ballistics.js';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from '../../shared/sim/projectiles.js';
import { eyeHeight } from '../../shared/pose.js';
import { angleDiff } from '../../shared/math.js';
import { canStep } from './motion.js';

const PHASE = Object.freeze({ NONE: 0, AIM: 1, COOK: 2, RELEASE: 3, THROW: 4 });
const SIM_DT = 1 / 30;
/** A frag is cooked at most this long: the bot is a standing target while it holds one. */
const MAX_COOK = 0.9;
const FRAG_INDEX = equipmentIndex(LETHAL_ID);
/** A frag farther than this (metres) is not picked out by eye. */
const NADE_SIGHT = 30;
/** A bounce heard this recently (ms) and this near a frag (metres) was that frag landing. */
const BOUNCE_FRESH_MS = 500;
const BOUNCE_NEAR = 2;

const _proj = createProjectile();
const _out = createProjectileOut();
const _vel = { x: 0, y: 0, z: 0 };
const _org = { x: 0, y: 0, z: 0 };
const _action = { kind: 'frag', ox: 0, oy: 0, oz: 0, vx: 0, vy: 0, vz: 0, fuse: 0 };
const _solved = { yaw: 0, pitch: 0, cook: 0, x: 0, y: 0, z: 0 };

/**
 * Solve a throw at a ground point.
 * @param {any} bot @param {import('../../shared/types.js').PlayerState} me
 * @param {import('../../shared/types.js').EquipmentDef} eq
 * @param {number} gx @param {number} gy @param {number} gz the point to land on
 * @param {boolean} high the lobbed solution instead of the flat one
 * @returns {typeof _solved|null} aim angles, cook time and where the grenade ends up
 */
function solve(bot, me, eq, gx, gy, gz, high) {
  const world = bot.api.world;
  const ey = me.y + eyeHeight(me.crouchT);
  const yaw = Math.atan2(-(gx - me.x), -(gz - me.z));
  throwOrigin(_org, me.x, ey, me.z, yaw);
  const dx = gx - _org.x;
  const dz = gz - _org.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const h = gy + 0.15 - _org.y;
  const v = eq.throwSpeed;
  const g = eq.gravity;
  const disc = v * v * v * v - g * (g * d * d + 2 * h * v * v);
  if (disc < 0 || d < 1) return null;
  const root = Math.sqrt(disc);
  const elevation = Math.atan2(high ? v * v + root : v * v - root, g * d);
  const pitch = elevation - eq.throwLoft;
  if (pitch > 1.2 || pitch < -0.6) return null;
  const flight = d / (v * Math.cos(elevation));
  let fuse = eq.fuse;
  let cook = 0;
  if (eq.cookable) {
    // Cook so that it goes off soon after it lands, without holding it for long.
    cook = Math.max(0, Math.min(MAX_COOK, eq.fuse - THROW_WINDUP - (flight + 0.5)));
    fuse = eq.fuse - cook - THROW_WINDUP;
  }
  throwVelocity(_vel, yaw, pitch, eq, 0, 0);
  _action.kind = eq.id;
  _action.ox = _org.x;
  _action.oy = _org.y;
  _action.oz = _org.z;
  _action.vx = _vel.x;
  _action.vy = _vel.y;
  _action.vz = _vel.z;
  _action.fuse = fuse;
  launchProjectile(_proj, -1, bot.id, _action);
  for (let i = 0; i < 160 && _proj.alive; i++) stepProjectile(_proj, world, SIM_DT, _out);
  if (_out.lost) return null;
  _solved.yaw = yaw;
  _solved.pitch = pitch;
  _solved.cook = cook;
  _solved.x = _proj.x;
  _solved.y = _proj.y;
  _solved.z = _proj.z;
  return _solved;
}

/** Is the place a grenade would end up acceptable? */
function acceptable(bot, me, eq, s, gx, gy, gz, tolerance) {
  const api = bot.api;
  const dx = s.x - gx;
  const dy = s.y - gy;
  const dz = s.z - gz;
  if (dx * dx + dz * dz > tolerance * tolerance || dy > 2.5 || dy < -2.5) return false;
  const mx = s.x - me.x;
  const mz = s.z - me.z;
  const mine = Math.sqrt(mx * mx + mz * mz);
  const eyeY = me.y + eyeHeight(me.crouchT);
  if (eq.id === 'frag') {
    // Never at point-blank, never where it cannot reach the target, never among friends.
    if (mine < eq.radius + 2.5) return false;
    if (!api.world.lineOfSight(s.x, s.y + 0.3, s.z, gx, gy + 1.0, gz)) return false;
  } else if (eq.id === 'flash') {
    if (mine < 5) return false;
    // It must not blind the thrower.
    if (mine < eq.radius && api.world.lineOfSight(s.x, s.y + 0.2, s.z, me.x, eyeY, me.z)) return false;
    if (!api.world.lineOfSight(s.x, s.y + 0.3, s.z, gx, gy + 1.5, gz)) return false;
  }
  const keepOff = eq.id === 'frag' ? eq.radius : eq.id === 'flash' ? 9 : 0;
  if (keepOff > 0) {
    const players = bot.senses.players;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.id === bot.id || !p.alive || api.isEnemy(bot.id, p.id)) continue;
      const px = p.x - s.x;
      const pz = p.z - s.z;
      if (px * px + pz * pz < keepOff * keepOff) return false;
    }
  }
  return true;
}

/**
 * Try to set up a throw at a point. Tests the flat arc, then the lob.
 * @param {'lethal'|'tactical'} which
 * @returns {boolean} true when a throw was started
 */
export function tryThrow(bot, me, which, gx, gy, gz, tolerance, now) {
  if (bot.throwPhase !== PHASE.NONE || me.equipPhase !== EQUIP_PHASE.NONE || me.switchTimer > 0) return false;
  const lethal = which === 'lethal';
  if (lethal ? me.lethalCount <= 0 : me.tacticalCount <= 0) return false;
  const eq = EQUIPMENT[lethal ? LETHAL_ID : me.tactical];
  if (!eq) return false;
  bot.stats.throwsSolved++;
  let s = solve(bot, me, eq, gx, gy, gz, false);
  if (!s || !acceptable(bot, me, eq, s, gx, gy, gz, tolerance)) {
    s = solve(bot, me, eq, gx, gy, gz, true);
    if (!s || !acceptable(bot, me, eq, s, gx, gy, gz, tolerance)) return false;
  }
  bot.throwPhase = PHASE.AIM;
  bot.throwLethal = lethal;
  bot.throwYaw = s.yaw;
  bot.throwPitch = s.pitch;
  bot.throwCook = s.cook;
  bot.throwAt = now;
  bot.throwHeld = 0;
  return true;
}

/**
 * Carry a throw through: steady the aim, pull the pin, cook, let go.
 * @returns {boolean} true while the throw owns the bot's hands and view
 */
export function runThrow(bot, me, now, dt) {
  if (bot.throwPhase === PHASE.NONE) return false;
  const aim = bot.aim;
  const button = bot.throwLethal ? BUTTON.LETHAL : BUTTON.TACTICAL;
  const kind = bot.throwLethal ? EQUIP_KIND.LETHAL : EQUIP_KIND.TACTICAL;
  aim.look(bot.throwYaw, bot.throwPitch, dt, 1.8);
  bot.wishX = 0;
  bot.wishZ = 0;
  // Never stand there for ever: a throw that has not left after 2.5 s is dropped — unless the
  // pin is already pulled and cooking, in which case it is thrown at once, never carried.
  if (now - bot.throwAt > 2500) {
    if (bot.throwLethal && bot.throwPhase === PHASE.RELEASE && me.equipPhase === EQUIP_PHASE.COOK) {
      bot.throwPhase = PHASE.THROW;
      bot.throwHeld = 0;
      bot.buttons |= button;
      return true;
    }
    bot.throwPhase = PHASE.NONE;
    return false;
  }
  const off = Math.abs(angleDiff(aim.yaw, bot.throwYaw)) + Math.abs(aim.pitch - bot.throwPitch);
  switch (bot.throwPhase) {
    case PHASE.AIM:
      if (off < 0.035 && me.equipPhase === EQUIP_PHASE.NONE && (me.prevButtons & button) === 0) {
        bot.buttons |= button;
        bot.throwPhase = bot.throwLethal ? PHASE.COOK : PHASE.RELEASE;
        bot.throwHeld = 0;
      }
      return true;
    case PHASE.COOK:
      // Hold LETHAL to aim and CROUCH (C) to cook while aiming; the fuse burns
      // with both held. Hold at least past the tap window so the release throws.
      bot.throwHeld += dt;
      bot.buttons |= button | BUTTON.CROUCH;
      if (me.equipKind !== kind && bot.throwHeld > 0.1) {
        bot.throwPhase = PHASE.NONE;
        return false;
      }
      if (bot.throwHeld >= Math.max(bot.throwCook, 0.3)) {
        bot.throwPhase = PHASE.RELEASE;
        bot.throwHeld = 0;
      }
      return true;
    case PHASE.RELEASE:
      if (bot.throwLethal) {
        // Button up after a hold: the cooked frag throws. Still cooking in
        // hand (latched): a fresh press throws it.
        bot.throwHeld += dt;
        if (me.equipPhase === EQUIP_PHASE.COOK && me.cookTimer > 0) {
          bot.buttons |= button;
        } else if ((me.equipPhase === EQUIP_PHASE.RECOVER || me.equipPhase === EQUIP_PHASE.NONE) && bot.throwHeld > 0.1) {
          bot.throwPhase = PHASE.NONE;
          bot.stats.throws++;
          return false;
        }
        return true;
      }
      // Tactical: fall through to the shared hold-the-aim default below.
    default:
      // Hold the aim until the grenade has left the hand.
      bot.throwHeld += dt;
      if (me.equipPhase === EQUIP_PHASE.RECOVER || me.equipPhase === EQUIP_PHASE.NONE || bot.throwHeld > 1) {
        if (bot.throwHeld > 0.1) {
          bot.throwPhase = PHASE.NONE;
          bot.stats.throws++;
          return false;
        }
      }
      return true;
  }
}

/**
 * In a fight: is this the moment for a grenade? Runs a throw in progress.
 * @returns {boolean} true when a throw is in progress (it owns this tick)
 */
export function considerGrenade(bot, me, target, dist, sees, now) {
  if (bot.throwPhase !== PHASE.NONE) return runThrow(bot, me, now, 1 / 60);
  if (now < bot.nadeAt) return false;
  bot.nadeAt = now + 1400 + bot.api.random() * 1200;
  if (me.lethalCount <= 0 || dist < 10 || dist > 27) return false;
  if (bot.api.random() > bot.skill.grenade * 0.6) return false;
  // Worth a frag: a target dug in behind cover or standing its ground. Not someone running about.
  const speed = Math.sqrt(target.vx * target.vx + target.vz * target.vz);
  if (speed > 2.6 || target.protected) return false;
  if (bot.chestClear && target.crouchT < 0.5 && sees && bot.api.random() < 0.6) return false;
  if (tryThrow(bot, me, 'lethal', target.x, target.y, target.z, 3.2, now)) return runThrow(bot, me, now, 1 / 60);
  return false;
}

/**
 * Out of a fight: a frag or a flash onto where a lost enemy was last seen, or
 * smoke to cover a retreat. Runs a throw in progress.
 * @returns {boolean} true when a throw is in progress
 */
export function considerUtility(bot, me, now, dt) {
  if (bot.throwPhase !== PHASE.NONE) return runThrow(bot, me, now, dt);
  // Whoever it is after, or is watching for from cover.
  const id = bot.huntId || (bot.holding && bot.watchId > 0 && now - bot.lostAt < 6000 ? bot.watchId : 0);
  if (now < bot.nadeAt || !id) return false;
  bot.nadeAt = now + 1500 + bot.api.random() * 1500;
  const s = bot.senses;
  const age = now - s.seenAt[id];
  if (s.seenAt[id] === 0 || age > 4500 || age < 500) return false;
  if (bot.api.random() > bot.skill.grenade) return false;
  const gx = s.lastX[id];
  const gy = s.lastY[id];
  const gz = s.lastZ[id];
  const dx = gx - me.x;
  const dz = gz - me.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 9 || d > 26) return false;
  if (me.lethalCount > 0 && bot.api.random() < 0.6 && tryThrow(bot, me, 'lethal', gx, gy, gz, 3.5, now)) return true;
  if (me.tacticalCount > 0 && me.tactical === 'flash' && d < 20 && tryThrow(bot, me, 'tactical', gx, gy, gz, 5, now)) return true;
  return false;
}

/** Breaking for cover under fire from range: smoke between the bot and the threat. */
export function smokeRetreat(bot, me, now) {
  if (me.tacticalCount <= 0 || me.tactical !== 'smoke' || bot.api.random() > bot.skill.grenade) return false;
  const dx = bot.threatX - me.x;
  const dz = bot.threatZ - me.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 14) return false;
  const reach = Math.min(d * 0.5, 11) / d;
  return tryThrow(bot, me, 'tactical', me.x + dx * reach, me.y, me.z + dz * reach, 4.5, now);
}

/**
 * Does the bot know of this frag? Its own it does. Any other it must have seen (in its view cone, within
 * NADE_SIGHT, a clear line from its eye; noticed with its tier's nadeSpot chance, looked at once per frag) or
 * heard bounce (Senses.bounceAt: the hearing roll is the senses'). Once known, known until it goes off.
 */
function knowsFrag(bot, me, p, now) {
  if (p.owner === bot.id) return true;
  if (!bot.nadeIds) {
    bot.nadeIds = new Int32Array(8).fill(-1);
    bot.nadeState = new Uint8Array(8);
    bot.nadeHead = 0;
  }
  const ids = bot.nadeIds;
  let slot = -1;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] === p.id) {
      if (bot.nadeState[i] === 1) return true;
      slot = i;
    }
  }
  const api = bot.api;
  const s = bot.senses;
  const bx = s.bounceX - p.x;
  const bz = s.bounceZ - p.z;
  const heard = now - s.bounceAt < BOUNCE_FRESH_MS && bx * bx + bz * bz < BOUNCE_NEAR * BOUNCE_NEAR;
  let known = heard;
  if (!known && slot < 0) {
    // Not looked at yet: is it in view?
    const dx = p.x - me.x;
    const dz = p.z - me.z;
    const flat = Math.sqrt(dx * dx + dz * dz);
    if (flat > NADE_SIGHT || api.flashedUntil(bot.id) > now) return false;
    const yaw = bot.aim.yaw;
    const cosAng = flat > 1e-3 ? (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / flat : 1;
    if (cosAng < bot.skill.fovCos) return false;
    if (!api.lineOfSight(me.x, me.y + eyeHeight(me.crouchT), me.z, p.x, p.y + 0.1, p.z)) return false;
    known = api.random() < bot.skill.nadeSpot;
  }
  if (slot < 0) {
    slot = bot.nadeHead;
    bot.nadeHead = (slot + 1) & 7;
    ids[slot] = p.id;
  }
  bot.nadeState[slot] = known ? 1 : 2;
  return known;
}

/**
 * A live frag close by that the bot knows of (knowsFrag): run. Sets the bot's flee direction for the next moments.
 * @returns {boolean} true when the bot is fleeing
 */
export function dodgeGrenades(bot, me, now) {
  if (((bot.api.tick() + bot.id) & 7) !== 0) return now < bot.fleeUntil;
  const list = bot.api.projectiles();
  let worst = null;
  let worstD = 9.5 * 9.5;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p.kind !== FRAG_INDEX) continue;
    // A team-mate's frag cannot hurt; one's own can.
    if (p.owner !== bot.id && !bot.api.isEnemy(bot.id, p.owner)) continue;
    // Where it will be when it goes off, roughly: it slows quickly once it lands.
    const t = Math.min(p.fuseLeft, 0.5);
    const dx = p.x + p.vx * t - me.x;
    const dz = p.z + p.vz * t - me.z;
    const d = dx * dx + dz * dz;
    if (d < worstD && Math.abs(p.y - me.y) < 4 && knowsFrag(bot, me, p, now)) {
      worstD = d;
      worst = p;
    }
  }
  if (!worst) return now < bot.fleeUntil;
  const t = Math.min(worst.fuseLeft, 0.5);
  let ax = me.x - (worst.x + worst.vx * t);
  let az = me.z - (worst.z + worst.vz * t);
  const len = Math.sqrt(ax * ax + az * az) || 1;
  ax /= len;
  az /= len;
  // Straight away from it if the ground allows, else the nearest heading that does.
  let bestX = 0;
  let bestZ = 0;
  let found = false;
  for (let k = 0; k < 5 && !found; k++) {
    for (let sgn = -1; sgn <= 1 && !found; sgn += 2) {
      const a = k * 0.6 * sgn;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const x = ax * c - az * s;
      const z = ax * s + az * c;
      if (canStep(bot, me, x, z, 1.5)) {
        bestX = x;
        bestZ = z;
        found = true;
      }
      if (k === 0) break;
    }
  }
  if (!found) return now < bot.fleeUntil;
  bot.fleeX = bestX;
  bot.fleeZ = bestZ;
  bot.fleeUntil = now + Math.min(worst.fuseLeft, 2.2) * 1000 + 150;
  return true;
}
