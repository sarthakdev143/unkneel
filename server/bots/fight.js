// A tick with an enemy in contact: track it, work the weapon, and move like
// someone who wants to live. The stance is chosen by weapon and range: a
// shotgun or an SMG closes in, a rifle side-steps at its own distance, a
// scoped rifle stops and steadies, anything backs off from a muzzle in its
// face. A hurt bot, or one caught with an empty weapon, breaks for cover and
// comes back when it is fit.
//
// "In contact" outlasts sight by a moment (senses.js): when the enemy steps
// behind something the bot keeps its sights on the spot it vanished at, and
// everything here then works from that remembered spot, never from where the
// enemy really is.

import { BUTTON, RELOAD, ZONE, KNIFE_SLOT, MOVE } from '../../shared/constants.js';
import { WEAPONS, MELEE } from '../../shared/weapons.js';
import { heldGunDef } from '../../shared/playerState.js';
import { eyeHeight, zoneCenter } from '../../shared/pose.js';
import { getRole, SKILLS } from './skill.js';
import { ROUTE } from './nav/route.js';
import { NODE } from './nav/grid.js';
import { ERRAND, COVER, endErrand } from './errands.js';
import { settleInCover, popUp } from './roam.js';
import { seekCover, pumpCover } from './cover.js';
import { considerGrenade } from './grenade.js';
import { canStep } from './motion.js';
import { WHY } from './gun.js';
// RISE: a downed enemy past its grace within FINISH_REACH is finished first, by one bot of a side (the
// one whose pick took it: Senses.finishId). That bot closes in before it fires, and does not turn its
// back on the downed enemy to run for cover, nor start a search for cover, until it is done.
import { FINISH_REACH, FINISH_HURT_MS, FINISH_WALK_HEALTH } from './senses.js';

const STYLE = Object.freeze({ STRAFE: 0, ADVANCE: 1, BACKOFF: 2, STAND: 3 });
/** Cover nearer than this is backed into, guns still on the enemy; further off, it is run for. */
const FLEE_MIN = 3.5;
/**
 * RISE: the finisher holds its fire farther than its tier's finishFrom (skill.js) from the downed enemy, and
 * walks (runs, where it can) until it is within finishNear, unless closing has taken this long (ms): then it
 * finishes from where it is.
 */
export const FINISH_CLOSE_MS = 3500;
/**
 * A strafe is a leg in one direction of STRAFE_MIN_MS plus up to STRAFE_SPAN_MS; a new leg turns back with
 * STRAFE_TURN chance, and never within STRAFE_GAP_MS of the last turn (a wall then stops the side-step for
 * the rest of the leg instead of bouncing it back): sideways movement that reads as a choice, not a dance.
 */
export const STRAFE_MIN_MS = 800;
export const STRAFE_SPAN_MS = 800;
export const STRAFE_TURN = 0.4;
export const STRAFE_GAP_MS = 600;
/** Fighting from where it stands, a bot side-steps every STEP_EVERY_MS + up to STEP_SPAN_MS, for STEP_MS + up to STEP_RAND_MS. */
const STEP_EVERY_MS = 1200;
const STEP_SPAN_MS = 1600;
const STEP_MS = 300;
const STEP_RAND_MS = 250;
/** RISE: rounds per burst at most on a finish: a kneeling body is shot at, not sprayed. */
export const FINISH_BURST = 3;
/**
 * RISE: a finisher that has neither been able to fire nor come 0.5 m nearer for this long (ms) gives the finish
 * up (Senses.leaveFinish): a team-mate may take it.
 */
export const FINISH_STUCK_MS = 1000;
/** RISE: a kneeling body does not move: this share of the tier's slop (aim.js) stays on a downed target. */
export const FINISH_SLOP = 0.35;
/**
 * RISE, a newcomer's guided first match (firstmin-2: the first down is the moment the game is about, and a
 * recruit finished it more often than not): its human on the knees (BotPlayerView.newcomer) gets a fair chance,
 * not a long wait. Its finisher holds its fire NEWCOMER_FINISH_WAIT_MS from taking the finish up (the grace,
 * RISE.GRACE, holds everyone's before that: 2 s from the drop in all) unless the kneeling one shoots first. Then
 * it finishes as it would anyone, except that once the newcomer has shot back at it from its knees, its sights
 * keep NEWCOMER_FINISH_SLOP of the tier's slop and it taps NEWCOMER_FINISH_BURST round at a time for the rest of
 * that down (Bot.foughtId; brain.js ends it with the down): a duel it can win. A newcomer who freezes is finished as anyone is (the review: a 2 s wait
 * in reach and gentle sights for every newcomer left a frozen one kneeling a median 9 s, most bleeding out).
 */
export const NEWCOMER_FINISH_WAIT_MS = 500;
export const NEWCOMER_FINISH_SLOP = 1.5;
export const NEWCOMER_FINISH_BURST = 1;

/** The enemy as the bot knows it this tick: the real thing while in sight, the memory of it otherwise. */
const _seen = { id: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0, crouchT: 0, yaw: 0, lean: 0, hx: 0, hy: 0, hz: 0, protected: false };
/** The aim point: a hit zone's centre on the seen (possibly leaned) body. */
const _aimAt = { x: 0, y: 0, z: 0 };

/**
 * The zone to aim at, out of those in sight this tick (`mask`, a bit per 1 << ZONE.*): the head
 * for those who go for it, else the chest; whichever of the two shows when the other is hidden
 * (behind a wall top, a bush or under a sign panel); the legs when they are all there is.
 * @param {number} mask BotMatchApi.sightMask, not 0 @param {boolean} wantHead
 */
export function aimZone(mask, wantHead) {
  const head = (mask & (1 << ZONE.HEAD)) !== 0;
  const chest = (mask & (1 << ZONE.TORSO)) !== 0;
  if (head && (wantHead || !chest)) return ZONE.HEAD;
  if (chest) return ZONE.TORSO;
  return (mask & (1 << ZONE.LIMB)) !== 0 ? ZONE.LIMB : ZONE.TORSO;
}

/**
 * RISE: is this target a downed enemy, past its grace, within FINISH_REACH? Then it is finished first.
 * @param {{x:number, z:number}} me @param {{x:number, z:number, downed:boolean, protected:boolean}} target
 */
export function isFinish(me, target) {
  const dx = target.x - me.x;
  const dz = target.z - me.z;
  return target.downed === true && !target.protected && dx * dx + dz * dz < FINISH_REACH * FINISH_REACH;
}

/**
 * The next leg of a strafe (its time is up): the same way, or back (STRAFE_TURN, not within STRAFE_GAP_MS
 * of the last turn), for STRAFE_MIN_MS + up to STRAFE_SPAN_MS. A new leg starts unblocked.
 * @param {{strafeDir:number, strafeUntil:number, strafeTurnAt:number, strafeBlocked?:boolean}} bot
 * @param {number} now @param {() => number} rnd
 */
export function nextLeg(bot, now, rnd) {
  if (rnd() < STRAFE_TURN && now - bot.strafeTurnAt >= STRAFE_GAP_MS) {
    bot.strafeDir = -bot.strafeDir;
    bot.strafeTurnAt = now;
  }
  bot.strafeUntil = now + STRAFE_MIN_MS + rnd() * STRAFE_SPAN_MS;
  bot.strafeBlocked = false;
}

/**
 * A wall (or a drop) where the strafe goes: turn back, a fresh leg the other way, unless the last turn was
 * within STRAFE_GAP_MS. @returns {boolean} true when it turned (false: the side-step stops for this leg)
 */
/**
 * A side-step for a bot fighting from where it stands (the enemy along (tx, tz)): a random side first, probed for
 * the whole walk it will take (a ledge or a wall within reach rules it out), then the other side, then each again
 * at half the length; stepUntil 0 when nothing fits.
 */
export function sideStep(bot, me, tx, tz, now, rnd) {
  const first = rnd() < 0.5 ? 1 : -1;
  const full = STEP_MS + rnd() * STEP_RAND_MS;
  const speed = bot.crouch ? MOVE.CROUCH_SPEED : MOVE.WALK_SPEED;
  bot.stepUntil = 0;
  for (const ms of [full, full * 0.5]) {
    for (const dir of [first, -first]) {
      if (canStep(bot, me, -tz * dir, tx * dir, (speed * ms) / 1000 + 0.3)) {
        bot.stepDir = dir;
        bot.stepUntil = now + ms;
        return;
      }
    }
  }
}

export function wallTurn(bot, now) {
  if (now - bot.strafeTurnAt < STRAFE_GAP_MS) return false;
  bot.strafeDir = -bot.strafeDir;
  bot.strafeTurnAt = now;
  bot.strafeUntil = now + STRAFE_MIN_MS;
  return true;
}

/**
 * RISE: is this bot, on its feet, finishing this target? Its pick took it as the side's finisher
 * (Senses.finishId: not while an enemy on its feet is shooting at it) and it is a finish (isFinish).
 * @param {any} bot @param {{x:number, z:number, downed:boolean}} me @param {any} target
 */
export function finishing(bot, me, target) {
  return !me.downed && bot.senses.finishId === target.id && isFinish(me, target);
}

/**
 * Hurt, with a cover errand under way and this enemy the one being fought: turn and run for the
 * cover. Never on the knees (RISE: nothing moves), and never off a finish (finishing).
 */
export function runsForCover(bot, me, target) {
  if (me.downed || finishing(bot, me, target)) return false;
  return bot.errand === ERRAND.COVER && bot.coverWhy === COVER.HURT && !bot.holding && target.id === bot.fightId;
}

/** The nearest noticed enemy other than `exceptId`, or 0. */
function otherThreat(bot, me, exceptId) {
  const senses = bot.senses;
  if (senses.contacts < 2) return 0;
  const players = senses.players;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < players.length; i++) {
    const pid = players[i].id;
    if (pid === exceptId || pid >= 256 || !senses.noticed[pid]) continue;
    const dx = senses.lastX[pid] - me.x;
    const dz = senses.lastZ[pid] - me.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = pid;
    }
  }
  return best;
}

/** Should the bot leave this fight for cover? Starts the search. */
function considerCover(bot, me, seen, dist, now) {
  if (bot.errand === ERRAND.COVER || bot.cover.active || !bot.grid.ready) return;
  const skill = bot.skill;
  const senses = bot.senses;
  const eyeY = seen.y + eyeHeight(seen.crouchT);
  // Hit from somewhere else while busy with this one: a crossfire is no place to stand (once it knows where from).
  if (senses.hurtId !== 0 && senses.hurtId !== seen.id && senses.hurtKnownAt !== bot.crossfireAt && now - senses.hurtKnownAt < 500) {
    bot.crossfireAt = senses.hurtKnownAt;
    if (bot.api.random() < skill.coverUse && seekCover(bot, me, senses.hurtX, senses.hurtY, senses.hurtZ, COVER.AMBUSH)) {
      bot.cover.alsoFrom(seen.x, eyeY, seen.z);
      return;
    }
  }
  if (now < bot.coverRetryAt) return;
  /** The gun in the hands (null with the knife out: no magazine to worry about). */
  const def = heldGunDef(me);
  let why = COVER.NONE;
  // Up close a fight is finished one way or the other; at range there is time to think better of it.
  if (me.health < skill.coverHealth + (dist > 14 ? 24 : 0) && now - senses.hurtAt < 2500) why = COVER.HURT;
  else if (def !== null && bot.gun.slot === me.slot && dist > 7 && me.reserve[me.slot] > 0) {
    // Nothing in the weapon (or a long reload under way) and nothing else worth drawing:
    // not a thing to do standing in the open, unless the knife can finish it.
    const dry = me.ammo[me.slot] === 0 && def.reloadTime + def.shellTime > 1.2;
    const loading = me.reloadPhase !== RELOAD.NONE && def.reloadType === 'mag' && (me.reloadEmpty ? def.reloadEmptyTime : def.reloadTime) - me.reloadTimer > 0.9;
    if (dry || loading) why = COVER.RELOAD;
  }
  const other = otherThreat(bot, me, seen.id);
  // Two of them and one of me: fall back rather than trade.
  if (why === COVER.NONE && other !== 0 && dist > 6) why = COVER.AMBUSH;
  if (why === COVER.NONE) {
    // Nothing forces it off the spot. At range, though, a fight is better had from behind something.
    if (dist < 11 || now < bot.postRetryAt || bot.style === STYLE.ADVANCE || bot.style === STYLE.BACKOFF) return;
    bot.postRetryAt = now + 3000;
    if (bot.api.random() > skill.coverUse) return;
    seekCover(bot, me, seen.x, eyeY, seen.z, COVER.POST);
    return;
  }
  bot.coverRetryAt = now + 2500;
  if (bot.api.random() > skill.coverUse) return;
  if (seekCover(bot, me, seen.x, eyeY, seen.z, why) && other !== 0) {
    bot.cover.alsoFrom(senses.lastX[other], senses.lastY[other] + eyeHeight(0), senses.lastZ[other]);
  }
}

/**
 * Run for the cover the bot is heading to with its back to the enemy (a sprint
 * needs the eyes on the way). Only while the cover is more than a few steps off.
 * @returns {boolean} true when this tick was a tick of running
 */
function flee(bot, me, now, dt) {
  const route = bot.route;
  const dx = bot.goalX - me.x;
  const dz = bot.goalZ - me.z;
  if (dx * dx + dz * dz < FLEE_MIN * FLEE_MIN) return false;
  const state = route.follow(me, dt);
  if (state !== ROUTE.FOLLOWING || !route.active) return false;
  bot.wishX = route.dirX;
  bot.wishZ = route.dirZ;
  bot.routeDriven = true;
  if (route.wantJump) bot.jump = true;
  if (route.wantCrouch) bot.crouch = true;
  bot.sprint = route.canSprint;
  bot.aim.look(Math.atan2(-route.dirX, -route.dirZ), 0, dt, 1.6);
  bot.buttons |= bot.gun.idle(me, now, dt, true);
  return true;
}

/**
 * @param {any} bot the Bot (brain.js)
 * @param {import('../../shared/types.js').PlayerState} me
 * @param {import('../../shared/types.js').BotPlayerView} target
 * @param {number} now @param {number} dt
 */
export function fight(bot, me, target, now, dt) {
  const api = bot.api;
  const skill = bot.skill;
  const aim = bot.aim;
  const senses = bot.senses;
  const rnd = api.random;
  const ex = me.x;
  const ey = me.y + eyeHeight(me.crouchT);
  const ez = me.z;
  const id = target.id;
  // Asked once a tick: the senses have usually just asked about this very enemy. What of it shows.
  const mask = senses.focusSeen >= 0 && senses.focusId === id ? senses.focusMask : api.sightMask(bot.id, id);
  const sees = mask !== 0;

  const fin = finishing(bot, me, target);
  // Hurt, with cover some way off: no more trading shots, turn and run for it (never off a finish).
  if (runsForCover(bot, me, target) && flee(bot, me, now, dt)) {
    if (sees) bot.lostAt = now;
    return;
  }

  if (id !== bot.fightId) {
    // A new opponent: new habits for this exchange.
    bot.fightId = id;
    bot.fightSince = now;
    bot.aimHead = rnd() < skill.headAim;
    bot.fightCrouch = rnd() < skill.crouch;
    bot.fightStill = rnd() > skill.strafe;
    bot.styleAt = 0;
    bot.stepAt = 0;
    bot.chestClear = true;
    bot.nadeAt = now + 1500 + rnd() * 2500;
  }

  const seen = _seen;
  seen.id = id;
  seen.protected = target.protected;
  if (sees) {
    seen.x = target.x;
    seen.y = target.y;
    seen.z = target.z;
    seen.vx = target.vx;
    seen.vz = target.vz;
    seen.crouchT = target.crouchT;
    seen.yaw = target.yaw;
    seen.lean = target.lean;
    // hitbox-pose: only a veteran aims at the head where its posture has it; recruits and regulars keep today's
    // point (a newcomer facing them sees no change)
    const posed = bot.skill === SKILLS.veteran;
    seen.hx = posed ? target.hx || 0 : 0;
    seen.hy = posed ? target.hy || 0 : 0;
    seen.hz = posed ? target.hz || 0 : 0;
    // The bot has turned to keep it in sight: what it knows is fresh, cone or no cone.
    senses.lastX[id] = target.x;
    senses.lastY[id] = target.y;
    senses.lastZ[id] = target.z;
    senses.lastVx[id] = target.vx;
    senses.lastVz[id] = target.vz;
  } else {
    seen.x = senses.lastX[id];
    seen.y = senses.lastY[id];
    seen.z = senses.lastZ[id];
    seen.vx = 0;
    seen.vz = 0;
    seen.crouchT = 0;
    seen.yaw = 0;
    seen.lean = 0;
    seen.hx = 0;
    seen.hy = 0;
    seen.hz = 0;
  }

  // Aim point: only ever a part in sight this tick. The chest, the head for those who try, the
  // head whenever cover hides the chest, the legs when nothing else shows; out of sight, the
  // chest where the enemy was. Zone centres of the body as seen, a leaned one included (CONTRACT 5.5).
  if (sees) bot.chestClear = (mask & (1 << ZONE.TORSO)) !== 0;
  const zone = sees ? aimZone(mask, bot.aimHead) : ZONE.TORSO;
  bot.aimZone = zone;
  zoneCenter(_aimAt, seen.x, seen.y, seen.z, seen.crouchT, zone, seen.yaw, seen.lean, seen.hx, seen.hy, seen.hz);
  const speed = Math.sqrt(me.vx * me.vx + me.vz * me.vz);
  // Shot at by the kneeling one: hit lately, or firing in view (a miss counts: it gets no free first shot).
  const shotAt = (senses.attackerId === id && now - senses.hurtAt < FINISH_HURT_MS) || (sees && target.firing === true);
  // A newcomer that has shot back from its knees at this bot gets a duel it can win (NEWCOMER_FINISH_SLOP, _BURST)
  // for the rest of that down (brain.js ends it with the down); one that never does is finished as anyone is. Only
  // once its grace is over: a shot from the knees ends the grace at once (matchPlayers.js), and a hit from before
  // the drop has aged out of shotAt by then (FINISH_HURT_MS <= RISE.GRACE).
  if (target.downed === true && target.newcomer === true && shotAt && !target.protected) bot.foughtId = id;
  const duel = target.downed === true && target.newcomer === true && bot.foughtId === id;
  // A kneeling body does not move: the sights settle on it (FINISH_SLOP).
  aim.slopScale = target.downed ? (duel ? NEWCOMER_FINISH_SLOP : FINISH_SLOP) : 1;
  // A recruit's stray shots go low on a man on his feet (a headshot there skips the RISE down); on a kneeling
  // body a head hit only finishes it.
  aim.lowMiss = target.downed ? 0 : skill.lowMiss;
  const dist = aim.track(id, ex, ey, ez, _aimAt.x, _aimAt.y, _aimAt.z, speed, dt);
  // RISE: the finisher closes in before it fires, unless the kneeling one shoots at it, closing drags on, it is
  // in no shape to walk up to a gun (FINISH_WALK_HEALTH) or it is in cover: then it finishes from where it is.
  // A downed enemy that is no finish of this bot's (the moment its grace ends, before the next pick) is not
  // shot at either, unless it is shooting at this bot.
  let hold = false;
  let walkUp = false;
  if (fin) {
    const fit = me.health >= FINISH_WALK_HEALTH;
    if (bot.closeId !== id) {
      bot.closeId = id;
      bot.closeSince = now;
      bot.closeOkAt = now;
      bot.closeBest = dist;
      // The finish is the errand now: whatever the bot was walking to (a vantage, a hunt) is dropped, so that
      // its route is free for the walk up and nothing is taken up again at the kneeling body's feet. Cover is
      // never left for it.
      if (bot.errand !== ERRAND.NONE && bot.errand !== ERRAND.COVER) endErrand(bot);
    }
    bot.closeLate = now - bot.closeSince > FINISH_CLOSE_MS;
    walkUp = fit && !shotAt && !bot.closeLate && bot.errand !== ERRAND.COVER && !bot.cover.active;
    // A newcomer's down: NEWCOMER_FINISH_WAIT_MS from taking the finish up before the first shot.
    const waiting = target.newcomer === true && now - bot.closeSince < NEWCOMER_FINISH_WAIT_MS;
    hold = walkUp && (dist > skill.finishFrom || waiting);
  } else {
    bot.closeId = 0;
    hold = target.downed && !me.downed && !shotAt && isFinish(me, target);
  }
  bot.buttons |= bot.gun.fight(me, dist, aim.error, sees, !target.protected && !hold, now, dt, fin ? (duel ? NEWCOMER_FINISH_BURST : FINISH_BURST) : 0, target.downed ? 0 : aim.errorUp);
  bot.fightDist = dist;
  if (fin) {
    // Getting somewhere: firing (or about to: aiming, between taps, reloading, switching), holding on purpose, or
    // half a metre nearer than before. Neither for FINISH_STUCK_MS: the finish is given up, a team-mate may have it.
    const why = bot.gun.why;
    const able = hold || target.protected || (bot.buttons & (BUTTON.FIRE | BUTTON.MELEE)) !== 0
      || why === WHY.AIMING || why === WHY.CADENCE || why === WHY.RELOADING || why === WHY.BUSY;
    if (dist < bot.closeBest - 0.5) {
      bot.closeBest = dist;
      bot.closeOkAt = now;
    } else if (able) bot.closeOkAt = now;
    if (now - bot.closeOkAt > FINISH_STUCK_MS) senses.leaveFinish(id, now, bot.side);
  }

  if (sees) {
    bot.lostAt = now;
    bot.peekNode = bot.grid.ready ? bot.grid.nodeAt(me.x, me.y, me.z, 0.6, 2, true) : -1;
    if (bot.side) bot.side.callOut(id, seen.x, seen.y, seen.z, now);
  }
  // On the knees (RISE): no cover, no grenade, no footwork. Only the sidearm.
  if (me.downed) return;

  // ---- breaking off -------------------------------------------------------
  if (!fin) considerCover(bot, me, seen, dist, now);
  pumpCover(bot, me, now);
  if (bot.errand === ERRAND.COVER) {
    // Fall back along the route, still shooting at whatever it can see.
    if (bot.holding) {
      if (bot.coverLow) bot.holdCrouch = !popUp(bot, me, now);
      bot.crouch = bot.holdCrouch;
      if (sees && me.crouchT > 0.9 && bot.holdCrouch) {
        // Seen while down: the enemy has come round the cover. It is no cover any more.
        bot.exposed += dt;
        if (bot.exposed > 0.35) {
          endErrand(bot);
          bot.coverRetryAt = now + 900;
        }
      } else bot.exposed = 0;
      // Fit again in full cover with the enemy still in view: back into the fight on its feet.
      if (bot.errand === ERRAND.COVER && !bot.coverLow && now >= bot.holdUntil && me.health >= 70) endErrand(bot);
      return;
    }
    const state = bot.route.follow(me, dt);
    if (state === ROUTE.ARRIVED) {
      settleInCover(bot, me, now);
    } else if (state === ROUTE.FAILED) {
      endErrand(bot);
    } else if (bot.route.active) {
      bot.wishX = bot.route.dirX;
      bot.wishZ = bot.route.dirZ;
      bot.routeDriven = true;
      if (bot.route.wantJump) bot.jump = true;
      if (bot.route.wantCrouch) bot.crouch = true;
    }
    return;
  }

  if (!fin && considerGrenade(bot, me, seen, dist, sees, now)) return;

  // ---- stance ----------------------------------------------------------------
  // The gun in the hands. With the knife out, ignore the holstered gun's range: a
  // longbow's stance would park a Gun Game bot on the last rung and the match
  // would never end. Brains still ask for a gun slot, so a normal life holsters it.
  const knifeOut = heldGunDef(me) === null && me.slot === KNIFE_SLOT;
  const def = heldGunDef(me) || WEAPONS[me.weapons[bot.gun.slot]];
  const role = knifeOut
    ? { near: 0, ideal: MELEE.reach, far: MELEE.reach, adsFrom: 99, scoped: false }
    : getRole(def.id);
  if (fin) {
    // RISE: walk up to the kneeling one, then finish it standing. Looked at every tick: no overshoot. Whatever
    // the walk-up says, a gun that cannot reach from here (a shotgun, a held fire), the knife or nothing left to
    // shoot means closing in, as in any fight.
    const mustClose = knifeOut || me.ammo[0] + me.reserve[0] + me.ammo[1] + me.reserve[1] === 0 || (sees && bot.gun.outranged);
    const style = (walkUp && dist > skill.finishNear) || mustClose ? STYLE.ADVANCE : STYLE.STAND;
    if (style !== bot.style) {
      bot.style = style;
      if (style !== STYLE.ADVANCE && bot.errand === ERRAND.NONE) bot.route.clear();
    }
    bot.styleAt = 0;
  } else if (now >= bot.styleAt) {
    bot.styleAt = now + 260 + rnd() * 240;
    const reloading = me.reloadPhase !== RELOAD.NONE;
    let style = STYLE.STRAFE;
    // Not a round left anywhere, or the knife is the weapon: get into reach.
    if (knifeOut || me.ammo[0] + me.reserve[0] + me.ammo[1] + me.reserve[1] === 0) style = STYLE.ADVANCE;
    else if (role.scoped && dist >= role.near && !reloading) style = STYLE.STAND;
    else if (dist < role.near && !reloading) style = STYLE.BACKOFF;
    else if (sees && (bot.gun.outranged || dist > role.ideal * 1.7)) style = STYLE.ADVANCE;
    else if (bot.fightStill && dist > 10 && !reloading) style = STYLE.STAND;
    if (style !== bot.style) {
      bot.style = style;
      bot.stepAt = 0;
      if (style !== STYLE.ADVANCE && bot.errand === ERRAND.NONE) bot.route.clear();
    }
  }
  // Side-step in legs of a second or so (nextLeg); never off a ledge or into a wall.
  if (now >= bot.strafeUntil) nextLeg(bot, now, rnd);

  const dx = seen.x - me.x;
  const dz = seen.z - me.z;
  const flat = Math.sqrt(dx * dx + dz * dz) + 1e-3;
  const tx = dx / flat;
  const tz = dz / flat;
  let wx = 0;
  let wz = 0;
  switch (bot.style) {
    case STYLE.ADVANCE: {
      // Close the distance along a real route (the straight line may cross a drop or a fence).
      const grid = bot.grid;
      if (grid.ready) {
        if (now >= bot.advanceAt) {
          bot.advanceAt = now + 700;
          const node = grid.nodeAt(seen.x, seen.y, seen.z, 1.0, 3, true);
          if (node >= 0 && (grid.flags[node] & NODE.MAIN) !== 0 && node !== bot.route.goalNode) {
            bot.route.request(me, node, { seed: (bot.id * 7919 + (now | 0)) >>> 0, noise: 0.1 });
          }
        }
        const state = bot.route.follow(me, dt);
        if (bot.route.active && state !== ROUTE.FAILED && state !== ROUTE.ARRIVED) {
          wx = bot.route.dirX;
          wz = bot.route.dirZ;
          bot.routeDriven = true;
          if (bot.route.wantJump) bot.jump = true;
          if (bot.route.wantCrouch) bot.crouch = true;
          // Out of effective range and not shooting, or closing on a finish with the trigger held: run.
          if ((bot.gun.outranged && (bot.buttons & BUTTON.FIRE) === 0 && dist > role.far) || (fin && hold && dist > skill.finishFrom + 2)) {
            bot.sprint = bot.route.canSprint;
            bot.buttons &= ~BUTTON.ADS;
          }
          break;
        }
      }
      if (canStep(bot, me, tx, tz, 1.0)) {
        wx = tx;
        wz = tz;
      }
      break;
    }
    case STYLE.BACKOFF:
      if (canStep(bot, me, -tx, -tz, 1.0)) {
        wx = -tx;
        wz = -tz;
      } else {
        wx = -tz * bot.strafeDir;
        wz = tx * bot.strafeDir;
      }
      break;
    case STYLE.STAND:
      bot.crouch = !fin && (bot.fightCrouch || role.scoped);
      // Nobody fights like a statue: now and then, on a tick without a trigger press, a side-step (a scoped
      // rifle too: a re-peek between shots; never on a finish).
      if (!fin) {
        if (bot.stepAt === 0) bot.stepAt = now + STEP_EVERY_MS + rnd() * STEP_SPAN_MS;
        else if (now >= bot.stepAt && (bot.buttons & BUTTON.FIRE) === 0) {
          bot.stepAt = now + STEP_MS + STEP_RAND_MS + STEP_EVERY_MS + rnd() * STEP_SPAN_MS;
          sideStep(bot, me, tx, tz, now, rnd);
        }
        if (now < bot.stepUntil) {
          wx = -tz * bot.stepDir;
          wz = tx * bot.stepDir;
        }
      }
      break;
    default: {
      // Sideways across the enemy's view, drifting toward the weapon's own distance.
      let sx = -tz * bot.strafeDir;
      let sz = tx * bot.strafeDir;
      if (!bot.strafeBlocked && ((api.tick() + bot.id) & 7) === 0 && !canStep(bot, me, sx, sz, 0.9)) {
        if (wallTurn(bot, now)) {
          sx = -sx;
          sz = -sz;
          bot.strafeBlocked = !canStep(bot, me, sx, sz, 0.9);
        } else bot.strafeBlocked = true;
      }
      // Blocked: stand for the rest of the leg (the next one starts unblocked).
      if (bot.strafeBlocked) break;
      const drift = dist > role.ideal * 1.25 ? 0.55 : dist < role.ideal * 0.55 ? -0.55 : 0;
      wx = sx + tx * drift;
      wz = sz + tz * drift;
      bot.crouch = bot.fightCrouch && dist > 12;
    }
  }
  bot.wishX = wx;
  bot.wishZ = wz;
}
