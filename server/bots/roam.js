// What a bot does when nobody is in its sights: pick an errand (push toward
// the enemy, patrol, hold a vantage point, hunt a lost contact, check a
// noise), walk it, and decide what comes next. Team sense lives here: routes
// are planned around the lanes team-mates already use and the places they
// died, a vantage point is held by one bot at a time, and a call-out is
// answered by two bots, not by the whole team. Sitting in cover and holding a
// position are here too: they are what an errand ends in.

import { BUTTON, RAY, isTeamMode } from '../../shared/constants.js';
import { WEAPONS } from '../../shared/weapons.js';
import { heldGunDef } from '../../shared/playerState.js';
import { createRayHit } from '../../shared/sim/world.js';
import { angleDiff } from '../../shared/math.js';
import { getRole } from './skill.js';
import { ROUTE } from './nav/route.js';
import { FAIL } from './nav/planner.js';
import { NODE } from './nav/grid.js';
import { bestLead, FINISH_CLAIM_MS, FINISH_STEAL } from './team.js';
import { ALERT, FINISH_WALK_HEALTH } from './senses.js';
import { seekCover, pumpCover } from './cover.js';
import { skipTag } from './tags.js';
import {
  ERRAND, COVER, dist2, spawnCentre, sampleNear, releaseTraffic, claimTraffic, endErrand, setErrand, requestRoute, startHunt,
  vantageFree, vantageWeight, takeVantage, startPush, passVia,
} from './errands.js';
import { laneGeometry, viaPassed } from './lanes.js';

const _hit = createRayHit();
const _pt = { x: 0, y: 0, z: 0 };
const _out = { x: 0, y: 0, z: 0 };
/** An enemy known to be within this many metres is met from cover, not walked up to. */
const NEAR_LEAD = 26;
/**
 * RISE (bots-3): a downed enemy within this many metres that a team-mate is finishing is covered by the others with
 * nothing of their own to do: they hold where they stand facing out (GUARD) for GUARD_MS plus up to GUARD_RAND_MS,
 * or until the down is over, then get on with their own war; one sitting in cover with its eyes on the kneeling
 * body turns them out instead. Out is toward the side's latest word of an enemy on its feet, else the enemy's end.
 */
export const GUARD_NEAR = 12;
export const GUARD_MS = 2000;
export const GUARD_RAND_MS = 1500;
/** A watch is "on the body" when the spot watched is this near a downed enemy (metres). */
const ON_BODY = 3;
/** Headings tried, nearest the threat first, for one with a view (outwardYaw). */
const OUT_TURNS = Object.freeze([0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35]);

/**
 * RISE: a downed enemy within GUARD_NEAR that a team-mate is finishing (its claim is fresh) and that this bot has
 * seen in the last few seconds: its id, else 0.
 */
export function finishToCover(bot, me, now) {
  const side = bot.side;
  if (!side) return 0;
  const senses = bot.senses;
  const players = senses.players;
  const api = bot.api;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const pid = p.id;
    if (pid >= 256 || !p.alive || !p.downed || !api.isEnemy(bot.id, pid)) continue;
    if (senses.seenAt[pid] <= 0 || now - senses.seenAt[pid] > 3000) continue;
    const holder = side.finisher[pid];
    if (holder === 0 || holder === bot.id || now - side.finisherAt[pid] > FINISH_CLAIM_MS) continue;
    if (dist2(p.x, p.z, me.x, me.z) > GUARD_NEAR * GUARD_NEAR) continue;
    return pid;
  }
  return 0;
}

/** Where trouble would come from: the side's latest word of an enemy on its feet, else the enemy's end of the map. */
function threatPoint(bot, me, now, out) {
  const api = bot.api;
  const lead = bestLead(bot.board, bot.side, api, bot.senses.players, bot.id, me, now, 99, true);
  if (lead) {
    out.x = lead.x;
    out.y = lead.y;
    out.z = lead.z;
    return true;
  }
  const home = me.team > 0 ? spawnCentre(api, me.team === 1 ? 2 : 1, _pt) : null;
  if (!home) return false;
  out.x = home.x;
  out.y = home.y;
  out.z = home.z;
  return true;
}

/** Facing out toward the threat, turned off a wall right in front (the first heading near it with 4 m of view). NaN: none. */
function outwardYaw(bot, me, now) {
  if (!threatPoint(bot, me, now, _out)) return NaN;
  const base = Math.atan2(-(_out.x - me.x), -(_out.z - me.z));
  const world = bot.api.world;
  const eyeY = me.y + 1.5;
  for (let i = 0; i < OUT_TURNS.length; i++) {
    const yaw = base + OUT_TURNS[i];
    if (!world.raycast(me.x, eyeY, me.z, -Math.sin(yaw), 0, -Math.cos(yaw), 4, RAY.BULLET, _hit)) return yaw;
  }
  return base;
}

/** Cover a team-mate's finish of `downId`: hold this spot facing out. @returns {boolean} false when there is no "out" */
function startGuard(bot, me, downId, now) {
  const yaw = outwardYaw(bot, me, now);
  if (yaw !== yaw) return false;
  const rnd = bot.api.random;
  endErrand(bot);
  bot.errand = ERRAND.GUARD;
  bot.errandAt = now;
  bot.guardId = downId;
  bot.guardedId = downId;
  bot.holding = true;
  bot.holdYaw = yaw;
  bot.holdUntil = now + GUARD_MS + rnd() * GUARD_RAND_MS;
  bot.holdCrouch = rnd() < 0.4;
  bot.scanPhase = rnd() * 6;
  return true;
}

/**
 * RISE (bots-3): a downed enemy that a team-mate is finishing from afar (its claim made RESPOND_FAR m or more off) and
 * that this bot, fit and free (no errand, a patrol or a push, a lane's too), is within RESPOND_NEAR m of and at least
 * FINISH_STEAL + 1 m nearer to: the bot goes to it (a check, the direct way, eyes on it), so that the finish passes to
 * it (Side.mayFinish: a member that much nearer takes the claim) and it walks up as any finisher does. Once a down.
 * Lanes spread a side and bring fights in from the side at range, where the one that dropped an enemy often sits in
 * cover far off (it finishes from there: bots-2), and a team-mate passing nearer never saw the down.
 */
export const RESPOND_FAR = 15;
export const RESPOND_NEAR = 20;
const RESPOND_EVERY_MS = 300;

function respondToFarFinish(bot, me, now) {
  if (now < bot.respondAt) return false;
  bot.respondAt = now + RESPOND_EVERY_MS;
  const e = bot.errand;
  const side = bot.side;
  if ((e !== ERRAND.NONE && e !== ERRAND.PATROL && e !== ERRAND.PUSH) || !side || me.health < FINISH_WALK_HEALTH || !bot.grid.ready) return false;
  const players = bot.senses.players;
  for (let i = 0; i < players.length; i++) {
    const pid = players[i].id;
    if (pid >= 256 || !bot.api.isEnemy(bot.id, pid)) continue;
    if (pid === bot.respondId) {
      if (!players[i].downed) bot.respondId = 0;
      continue;
    }
    const holder = side.finisher[pid];
    if (holder === 0 || holder === bot.id || now - side.finisherAt[pid] > FINISH_CLAIM_MS || side.finisherD[pid] < RESPOND_FAR) continue;
    if (now - side.sightAt[pid] > 1500) continue;
    const x = side.sightX[pid];
    const z = side.sightZ[pid];
    const d = Math.sqrt(dist2(x, z, me.x, me.z));
    if (d > RESPOND_NEAR || d > side.finisherD[pid] - FINISH_STEAL - 1) continue;
    const node = bot.grid.nodeAt(x, side.sightY[pid], z, 1.2, 4, true);
    if (node < 0 || (bot.grid.flags[node] & NODE.MAIN) === 0) continue;
    if (!setErrand(bot, me, ERRAND.CHECK, node, now, false)) continue;
    bot.respondId = pid;
    bot.lookX = x;
    bot.lookY = side.sightY[pid] + 0.6;
    bot.lookZ = z;
    bot.lookUntil = now + 1200;
    bot.lookUrgent = true;
    return true;
  }
  return false;
}

/** Sitting in cover with its eyes on a kneeling body a team-mate is finishing: the eyes go out instead (once a down). */
function watchOut(bot, me, now) {
  const down = finishToCover(bot, me, now);
  if (down === 0 || down === bot.guardedId) return;
  const p = bot._view(down);
  if (!p || dist2(p.x, p.z, bot.threatX, bot.threatZ) > ON_BODY * ON_BODY) return;
  bot.guardedId = down;
  const yaw = outwardYaw(bot, me, now);
  if (yaw !== yaw) return;
  bot.threatX = me.x - Math.sin(yaw) * 20;
  bot.threatY = me.y + 1.6;
  bot.threatZ = me.z - Math.cos(yaw) * 20;
}

/**
 * Pick what to do next and start on it.
 * @returns {boolean} false when there is nothing to start (no grid, nowhere to go)
 */
function chooseErrand(bot, me, now) {
  const api = bot.api;
  const grid = bot.grid;
  if (!grid.ready) return false;
  const rnd = api.random;
  const role = getRole(WEAPONS[me.weapons[0]].id);
  const teams = isTeamMode(api.mode) && me.team > 0;
  const roll = rnd();
  // With few enemies about there is little point in waiting for one to walk past.
  const sparse = bot.senses.enemies < 3 ? bot.senses.enemies / 3 : 1;
  const holdChance = role.hold * (teams ? 1 : 0.55) * sparse;

  // A vantage it was on its way to when something came up: more often than not, still the plan.
  if (bot.planVantage >= 0) {
    const i = bot.planVantage;
    bot.planVantage = -1;
    if (vantageFree(bot, i) && rnd() < 0.7 && takeVantage(bot, me, i, now)) return true;
  }

  if (roll < holdChance && grid.vantages.length > 0) {
    // Hold a vantage nobody else has: one drawn by lot, the lots weighted by how far it
    // sees, by height (high ground is worth more) and against a long walk to get there.
    let total = 0;
    for (let i = 0; i < grid.vantages.length; i++) total += vantageWeight(bot, me, i);
    if (total > 0) {
      let pick = rnd() * total;
      let best = -1;
      for (let i = 0; i < grid.vantages.length && best < 0; i++) {
        pick -= vantageWeight(bot, me, i);
        if (pick <= 0) best = i;
      }
      if (best >= 0 && takeVantage(bot, me, best, now)) return true;
    }
  }

  if (roll < holdChance + role.push || !teams) {
    // Toward the enemy: the freshest lead the side has, else their end of the map.
    const lead = bot.side ? bestLead(bot.board, bot.side, api, bot.senses.players, bot.id, me, now, teams ? 2 : 9) : null;
    if (lead && lead.age < 4000 && now >= bot.postRetryAt && dist2(lead.x, lead.z, me.x, me.z) < NEAR_LEAD * NEAR_LEAD && rnd() < bot.skill.coverUse) {
      // They are close: no walking up to them across the open. Behind something that looks their way first.
      bot.postRetryAt = now + 9000;
      if (seekCover(bot, me, lead.x, lead.y + 1.6, lead.z, COVER.POST)) return true;
    }
    if (lead && (teams || rnd() < 0.7)) {
      let node = grid.nodeAt(lead.x, lead.y, lead.z, 1.2, 4, true);
      if (node < 0 || (grid.flags[node] & NODE.MAIN) === 0) node = sampleNear(bot, lead.x, lead.z, 0, 14);
      if (startPush(bot, me, node, now)) {
        bot.respondingTo = lead.id;
        bot.side.responders[lead.id]++;
        return true;
      }
    } else if (teams && roll < holdChance + role.push) {
      const home = spawnCentre(api, me.team === 1 ? 2 : 1, _pt);
      if (home) {
        const node = sampleNear(bot, home.x + (rnd() - 0.5) * 16, home.z + (rnd() - 0.5) * 16, 0, 10);
        if (startPush(bot, me, node, now)) return true;
      }
    }
  }
  // No news: old news. Where an enemy was a while ago is where to start looking, the more
  // so the fewer of them there are to run into by chance.
  if (bot.side && rnd() < (sparse < 1 ? 0.85 : 0.2)) {
    const old = bestLead(bot.board, bot.side, api, bot.senses.players, bot.id, me, now, 9, true);
    if (old && old.age > 4000) {
      const blur = Math.min(24, 5 + old.age * 0.0006);
      const node = sampleNear(bot, old.x + (rnd() - 0.5) * blur, old.z + (rnd() - 0.5) * blur, 0, 12);
      if (startPush(bot, me, node, now)) return true;
    }
  }

  // Patrol: somewhere else, upstairs more often than the floor area alone would give. A bot
  // that set out for the upper floor and was held up on the way still means to get there.
  const upper = grid.upperClusters;
  let node = -1;
  if (bot.planUp >= 0 && bot.planUpTries > 0) {
    bot.planUpTries--;
    node = bot.planUp;
  } else {
    bot.planUp = -1;
    for (let attempt = 0; attempt < 5 && node < 0; attempt++) {
      const up = upper.length > 0 && rnd() < 0.2;
      const list = up ? upper : grid.roamClusters;
      if (list.length === 0) break;
      const c = list[Math.floor(rnd() * list.length)];
      if (dist2(grid.cX[c], grid.cZ[c], me.x, me.z) > 12 * 12 || attempt === 4) {
        node = grid.cNode[c];
        if (up) {
          bot.planUp = node;
          bot.planUpTries = 2;
        }
      }
    }
  }
  return setErrand(bot, me, ERRAND.PATROL, node, now, true);
}

/** Feel the way without a grid (the warm-up seconds): straight at the goal, turning away from walls. */
function degraded(bot, me, now, dt) {
  const api = bot.api;
  if (now >= bot.wanderUntil) {
    const home = isTeamMode(api.mode) && me.team > 0 ? spawnCentre(api, me.team === 1 ? 2 : 1, _pt) : null;
    const b = api.world.bounds;
    const gx = home ? home.x : (b.min[0] + b.max[0]) * 0.5;
    const gz = home ? home.z : (b.min[2] + b.max[2]) * 0.5;
    bot.wanderYaw = Math.atan2(-(gx - me.x), -(gz - me.z)) + (api.random() - 0.5) * 0.9;
    bot.wanderUntil = now + 1800 + api.random() * 1500;
  }
  const fx = -Math.sin(bot.wanderYaw);
  const fz = -Math.cos(bot.wanderYaw);
  if (api.world.raycast(me.x, me.y + 0.6, me.z, fx, 0, fz, 1.5, RAY.PLAYER, _hit)) {
    // A wall: stop, and try another heading.
    bot.wanderYaw += (api.random() < 0.5 ? 1 : -1) * (0.9 + api.random() * 1.2);
    bot.wanderUntil = now + 900 + api.random() * 900;
    bot.aim.look(bot.wanderYaw, 0, dt, 1);
    return;
  }
  bot.wishX = fx;
  bot.wishZ = fz;
  bot.aim.look(bot.wanderYaw, 0, dt, 1);
}

/** React to something heard or felt. @returns {boolean} true when the errand changed */
function heed(bot, me, now) {
  const senses = bot.senses;
  if (senses.alertKind === ALERT.NONE || senses.alertAt === bot.alertHeeded) return false;
  bot.alertHeeded = senses.alertAt;
  const kind = senses.alertKind;
  const dx = senses.alertX - me.x;
  const dz = senses.alertZ - me.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  // Always: turn the head.
  if (kind === ALERT.DAMAGE || d < 30) {
    bot.lookX = senses.alertX;
    bot.lookY = senses.alertY + 1.3;
    bot.lookZ = senses.alertZ;
    bot.lookUntil = now + (kind === ALERT.DAMAGE ? 1600 : 1000);
    bot.lookUrgent = kind === ALERT.DAMAGE || kind === ALERT.FOOTSTEP;
  }
  // In cover, on a hunt or covering a finish (GUARD): the head turns, the errand stays.
  if (bot.errand === ERRAND.COVER || bot.errand === ERRAND.HUNT || bot.errand === ERRAND.GUARD || !bot.grid.ready) return false;
  const rnd = bot.api.random;
  if (kind === ALERT.DAMAGE) {
    // Shot at by someone it cannot see: off the spot first, questions later.
    if (d < 4 || rnd() > bot.skill.coverUse) return false;
    return seekCover(bot, me, senses.alertX, senses.alertY, senses.alertZ, COVER.AMBUSH);
  }
  // Gunfire draws those with nothing better to do; someone holding a lane mostly stays on it,
  // and the patient weapons (a scoped rifle, a machine gun) are not carried toward every noise.
  let keen = bot.errand === ERRAND.PATROL || bot.errand === ERRAND.NONE ? 1 : bot.holding ? 0.3 : 0.6;
  keen *= 1 - getRole(WEAPONS[me.weapons[0]].id).hold * 0.8;
  // In a nearly empty match a noise is the only lead there is.
  if (senses.enemies < 4) keen *= senses.enemies > 0 ? 4 / senses.enemies : 1;
  let go = false;
  if (kind === ALERT.GUNFIRE) go = d < 40 && rnd() < 0.18 * keen;
  else if (kind === ALERT.FOOTSTEP) go = rnd() < 0.22 * keen;
  if (!go) return false;
  let node = bot.grid.nodeAt(senses.alertX, senses.alertY, senses.alertZ, 1.5, 5, true);
  if (node < 0 || (bot.grid.flags[node] & NODE.MAIN) === 0) node = sampleNear(bot, senses.alertX, senses.alertZ, 0, 12);
  return setErrand(bot, me, ERRAND.CHECK, node, now, false);
}

/**
 * The run for cover is over: settle in. How long for depends on why it came:
 * hurt until healed, reloading until loaded, watching for as long as patience lasts.
 */
export function settleInCover(bot, me, now) {
  const rnd = bot.api.random;
  const why = bot.coverWhy;
  bot.holding = true;
  bot.holdCrouch = bot.coverLow || rnd() < 0.6;
  let least = 500;
  let most = 5500 + rnd() * 2500;
  if (why === COVER.WATCH) {
    const scoped = getRole(WEAPONS[me.weapons[0]].id).scoped;
    least = (1800 + rnd() * 2600) * (scoped ? 1.6 : 1);
  } else if (why === COVER.AMBUSH) least = 1500 + rnd() * 2000;
  else if (why === COVER.POST) {
    least = 4000 + rnd() * 3000;
    most = least + 4000;
  }
  bot.coverMinUntil = now + least;
  bot.holdUntil = now + Math.max(least, most);
  bot.popUp = why === COVER.POST;
  bot.popAt = now + 900 + rnd() * 900;
  releaseTraffic(bot);
}

/**
 * Behind chest-high cover: is this a moment to be standing (to shoot, to
 * look) or to be down? Down to reload and to heal; otherwise up and down in an
 * irregular rhythm, so that nobody can simply wait for the head to appear.
 * @returns {boolean} true to stand
 */
export function popUp(bot, me, now) {
  const rnd = bot.api.random;
  // Nothing to shoot with yet: a reload, an empty magazine, or the knife until the gun is back up.
  const loading = me.reloadPhase !== 0 || heldGunDef(me) === null || me.ammo[me.slot] === 0;
  const hurt = me.health < 55 && now - bot.senses.hurtAt < 5500;
  if (loading || hurt) {
    bot.popUp = false;
    bot.popAt = now + 250 + rnd() * 450;
    return false;
  }
  if (now >= bot.popAt) {
    bot.popUp = !bot.popUp;
    bot.popAt = now + (bot.popUp ? 1400 + rnd() * 1800 : 600 + rnd() * 1000);
  }
  return bot.popUp;
}

/** The errand's walk is over: what now? */
function arrived(bot, me, now) {
  const rnd = bot.api.random;
  switch (bot.errand) {
    case ERRAND.HOLD: {
      const def = WEAPONS[me.weapons[0]];
      const role = getRole(def.id);
      bot.holding = true;
      bot.planVantage = -1;
      bot.holdUntil = now + (7000 + rnd() * 9000) * (role.scoped ? 1.7 : 1);
      bot.holdCrouch = rnd() < 0.55;
      bot.scanPhase = rnd() * 6;
      releaseTraffic(bot);
      break;
    }
    case ERRAND.HUNT:
    case ERRAND.CHECK:
    case ERRAND.PEEK:
      // Nobody here: look the place over before moving on.
      bot.scanUntil = now + 1100 + rnd() * 900;
      bot.scanBase = bot.aim.yaw;
      bot.scanDir = rnd() < 0.5 ? 1 : -1;
      endErrand(bot);
      break;
    case ERRAND.COVER:
      settleInCover(bot, me, now);
      break;
    default:
      if (bot.errand === ERRAND.PATROL) bot.planUp = -1;
      endErrand(bot);
  }
}

/** Holding a vantage point, or sitting in cover. */
function hold(bot, me, now, dt) {
  const aim = bot.aim;
  if (bot.errand === ERRAND.COVER) {
    // In cover: face where the trouble was, get the weapon ready, come back out when fit.
    const fit = me.health >= 70 && heldGunDef(me) !== null && me.ammo[me.slot] > 0 && me.reloadPhase === 0;
    if (fit && now >= bot.coverMinUntil) bot.holdUntil = Math.min(bot.holdUntil, now + 300);
    if (now < bot.lookUntil) lookAtPoint(bot, me, dt);
    else aim.look(Math.atan2(-(bot.threatX - me.x), -(bot.threatZ - me.z)), 0, dt, 1);
    // Chest-high cover is looked over now and then; whoever is still out there gets shot at from here.
    if (bot.coverLow) bot.holdCrouch = !popUp(bot, me, now);
  } else {
    // Covering a team-mate's finish (GUARD): over when the down is.
    if (bot.errand === ERRAND.GUARD) {
      const p = bot._view(bot.guardId);
      if (!p || !p.alive || !p.downed) bot.holdUntil = Math.min(bot.holdUntil, now + 300);
    }
    // Sweep the view across the lane this vantage looks down (or out, covering a finish).
    bot.scanPhase += dt * 0.55;
    const sweep = Math.sin(bot.scanPhase) * 0.5 + Math.sin(bot.scanPhase * 2.3) * 0.12;
    if (now < bot.lookUntil) lookAtPoint(bot, me, dt);
    else aim.look(bot.holdYaw + sweep, -0.02, dt, bot.errand === ERRAND.GUARD ? 1.2 : 0.6);
    // Sights up for a scoped or long-zoom gun; never with the knife out, whose ADS button is the stab.
    const def = heldGunDef(me);
    if (def !== null && (getRole(def.id).scoped || def.adsZoom >= 2.5)) bot.buttons |= BUTTON.ADS;
  }
  bot.crouch = bot.holdCrouch;
  if (now < bot.holdUntil) return;
  const wasCover = bot.errand === ERRAND.COVER;
  const why = bot.coverWhy;
  endErrand(bot);
  if (!wasCover) return;
  const rnd = bot.api.random;
  const role = getRole(WEAPONS[me.weapons[0]].id);
  if (why === COVER.AMBUSH) {
    // Whoever shot is still out there: go and look, or leave the lane to them.
    if (rnd() < role.push) {
      const node = bot.grid.nodeAt(bot.threatX, bot.threatY - 1.5, bot.threatZ, 1.5, 5, true);
      if (node >= 0 && (bot.grid.flags[node] & NODE.MAIN) !== 0) setErrand(bot, me, ERRAND.CHECK, node, now, true);
    }
  } else if (bot.peekNode >= 0 && now - bot.lostAt < 12000 && (why !== COVER.WATCH || rnd() < 0.35 + role.push * 0.5)) {
    // Back to where the fight was, by the direct way, sights on the spot.
    setErrand(bot, me, ERRAND.PEEK, bot.peekNode, now, false);
  }
}

function lookAtPoint(bot, me, dt) {
  const dx = bot.lookX - me.x;
  const dz = bot.lookZ - me.z;
  const flat = Math.sqrt(dx * dx + dz * dz);
  const pitch = flat > 0.5 ? Math.atan2(bot.lookY - (me.y + 1.6), flat) : 0;
  bot.aim.look(Math.atan2(-dx, -dz), Math.max(-0.7, Math.min(0.7, pitch)), dt, bot.lookUrgent ? 1.7 : 1.1);
}

/**
 * One tick with no target: errands, looking about, reacting to sounds.
 * @param {any} bot the Bot (brain.js)
 * @param {import('../../shared/types.js').PlayerState} me
 * @param {number} now @param {number} dt
 */
export function roam(bot, me, now, dt) {
  const aim = bot.aim;
  const wary = now - bot.lostAt < 6000 || bot.errand === ERRAND.HUNT || bot.errand === ERRAND.CHECK;
  bot.buttons |= bot.gun.idle(me, now, dt, wary);
  heed(bot, me, now);

  if (!bot.grid.ready) {
    degraded(bot, me, now, dt);
    return;
  }
  if (bot.cover.active) {
    // Looking for cover (a few ticks): eyes on the threat meanwhile.
    const found = pumpCover(bot, me, now);
    if (found === 0) {
      aim.look(Math.atan2(-(bot.threatX - me.x), -(bot.threatZ - me.z)), 0, dt, 1.4);
      return;
    }
    // Nowhere to hide from an enemy that just slipped away: after it, then.
    if (found < 0 && bot.cover.why === COVER.WATCH && bot.watchId > 0) startHunt(bot, me, bot.watchId, now);
  }
  // RISE: a team-mate finishing a down from afar, this bot nearer and free: to it (bots-3).
  respondToFarFinish(bot, me, now);
  if (bot.holding) {
    if (bot.errand === ERRAND.COVER) watchOut(bot, me, now);
    hold(bot, me, now, dt);
    return;
  }
  if (now < bot.scanUntil) {
    // Looking a place over: a slow turn through half a circle, weapon up.
    if (now < bot.lookUntil) lookAtPoint(bot, me, dt);
    else aim.look(bot.scanBase + bot.scanDir * (1 - (bot.scanUntil - now) / 1800) * 2.6, 0, dt, 0.8);
    return;
  }
  if (bot.errand === ERRAND.NONE) {
    // A lost contact comes first.
    const lost = bot.senses.freshestLost(now, bot.skill.memory * 1000);
    if (lost && now - bot.huntGaveUpAt > 3000) startHunt(bot, me, lost, now);
    // RISE: nothing of its own to do next to a team-mate's finish: cover it, once (bots-3).
    if (bot.errand === ERRAND.NONE) {
      const down = finishToCover(bot, me, now);
      if (down !== 0 && down !== bot.guardedId && startGuard(bot, me, down, now)) {
        hold(bot, me, now, dt);
        return;
      }
    }
    if (bot.errand === ERRAND.NONE && !chooseErrand(bot, me, now)) {
      degraded(bot, me, now, dt);
      return;
    }
    // It chose to look for cover first: that search is carried on from the top of the next tick.
    if (bot.errand === ERRAND.NONE) return;
  }

  const route = bot.route;
  const state = route.follow(me, dt);
  if (route.adopted) {
    route.adopted = false;
    if (bot.lanes) claimTraffic(bot);
  }
  // A push down a lane: by its waypoint, in its lane (or at it), on to the push's own goal, the lane kept (lanes.js).
  if (bot.viaNode >= 0 && (state === ROUTE.ARRIVED || viaPassed(laneGeometry(bot.grid, bot.api), me.x, me.z, bot.goalX, bot.goalZ, bot.pushLane))) {
    passVia(bot, me, now);
    if (state === ROUTE.ARRIVED) return;
  }
  // The end of the leg to a waypoint already passed, the plan of the next leg still on its way: not there yet.
  if (state === ROUTE.ARRIVED && route.planning && route.cur.goalNode !== bot.goalNode) return;
  if (state === ROUTE.ARRIVED) {
    arrived(bot, me, now);
    return;
  }
  if (state === ROUTE.FAILED) {
    bot.stats.pathFails++;
    if (bot.errand === ERRAND.HUNT) bot.huntGaveUpAt = now;
    if (bot.errand === ERRAND.TAG) skipTag(bot, bot.tagId);
    endErrand(bot);
    // No way from here to anywhere (standing on something the grid has no way off): shove off it.
    if (route.lastFail === FAIL.UNREACHABLE || route.lastFail === FAIL.NO_START) {
      route.lastFail = 0;
      bot.unstick(now);
    }
    return;
  }
  if (state === ROUTE.IDLE || (state === ROUTE.PLANNING && !route.planning)) {
    // The request never got queued (off the grid for a moment, mid-air): ask again shortly.
    if (now - bot.requestAt > 250 || state === ROUTE.PLANNING) {
      if (bot.requestFails > 6) {
        bot.stats.pathFails++;
        if (bot.errand === ERRAND.TAG) skipTag(bot, bot.tagId);
        endErrand(bot);
      } else requestRoute(bot, me, now);
    }
    // Off the grid for more than a moment: feel the way back onto it.
    if (bot.requestFails > 2) degraded(bot, me, now, dt);
    return;
  }
  if (bot.errand === ERRAND.HUNT && now > bot.huntUntil) {
    bot.huntGaveUpAt = now;
    endErrand(bot);
    return;
  }
  if (!route.active) {
    // Waiting for the planner (a fraction of a second): keep the eyes moving.
    aim.look(aim.yaw + 0.4 * dt, 0, dt, 0.6);
    return;
  }
  bot.wishX = route.dirX;
  bot.wishZ = route.dirZ;
  bot.routeDriven = true;
  if (route.wantCrouch) bot.crouch = true;
  if (route.wantJump) bot.jump = true;

  // Where to look: at a noise, at where the lost enemy went, else down the route.
  let facing = true;
  if (now < bot.lookUntil) {
    lookAtPoint(bot, me, dt);
    facing = false;
  } else if (bot.errand === ERRAND.HUNT && dist2(me.x, me.z, bot.goalX, bot.goalZ) < 14 * 14) {
    bot.lookX = bot.goalX;
    bot.lookY = bot.goalY + 1.3;
    bot.lookZ = bot.goalZ;
    bot.lookUrgent = false;
    lookAtPoint(bot, me, dt);
    facing = false;
  } else if (bot.errand === ERRAND.PEEK || (bot.errand === ERRAND.COVER && bot.coverWhy !== COVER.HURT)) {
    // Coming back round the corner, or backing into cover with time to do it properly: sights on where the enemy was.
    bot.lookX = bot.threatX;
    bot.lookY = bot.threatY;
    bot.lookZ = bot.threatZ;
    bot.lookUrgent = false;
    lookAtPoint(bot, me, dt);
    facing = false;
  } else {
    let yaw = Math.atan2(-route.dirX, -route.dirZ);
    let pitch = 0;
    if (route.lookAhead(_pt, 3.2)) {
      const dx = _pt.x - me.x;
      const dz = _pt.z - me.z;
      const flat = Math.sqrt(dx * dx + dz * dz);
      if (flat > 1.2) {
        yaw = Math.atan2(-dx, -dz);
        pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(_pt.y - me.y, flat) * 0.8));
      }
    }
    // A look to the side every few steps, as anyone walking into contested ground does:
    // more often than not toward the side with the longer view, where there is more to miss.
    if (now >= bot.glanceAt) {
      const rnd = bot.api.random;
      bot.glanceAt = now + 1500 + rnd() * 2600;
      bot.glanceUntil = now + 500 + rnd() * 500;
      const turn = 0.6 + rnd() * 0.9;
      let side = rnd() < 0.5 ? 1 : -1;
      if (rnd() < 0.7) {
        const world = bot.api.world;
        const eyeY = me.y + 1.5;
        const left = world.raycast(me.x, eyeY, me.z, -Math.sin(yaw + turn), 0, -Math.cos(yaw + turn), 30, RAY.BULLET, _hit) ? _hit.t : 30;
        const right = world.raycast(me.x, eyeY, me.z, -Math.sin(yaw - turn), 0, -Math.cos(yaw - turn), 30, RAY.BULLET, _hit) ? _hit.t : 30;
        if (left !== right) side = left > right ? 1 : -1;
      }
      bot.glanceYaw = side * turn;
    }
    if (now < bot.glanceUntil && !route.wantCrouch) {
      yaw += bot.glanceYaw;
      facing = false;
    }
    aim.look(yaw, pitch, dt, 1);
    if (Math.abs(angleDiff(aim.yaw, Math.atan2(-route.dirX, -route.dirZ))) > 0.5) facing = false;
  }
  // Sprint on open legs when nothing is up; walk when hunting close or when the head is turned.
  const close = bot.errand === ERRAND.HUNT || bot.errand === ERRAND.CHECK ? dist2(me.x, me.z, bot.goalX, bot.goalZ) < 12 * 12 : false;
  bot.sprint = route.canSprint && facing && !close && me.reloadPhase === 0 && bot.sprintMood;
}
