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
import { bestLead } from './team.js';
import { ALERT } from './senses.js';
import { seekCover, pumpCover } from './cover.js';
import { skipTag } from './tags.js';
import {
  ERRAND, COVER, dist2, spawnCentre, sampleNear, releaseTraffic, claimTraffic, endErrand, setErrand, requestRoute, startHunt,
  vantageFree, vantageWeight, takeVantage,
} from './errands.js';

const _hit = createRayHit();
const _pt = { x: 0, y: 0, z: 0 };
/** An enemy known to be within this many metres is met from cover, not walked up to. */
const NEAR_LEAD = 26;

/**
 * A map's bot lanes (MapDef.botLanes): one picked by weight, and its point nearest `home`; null on a
 * map without lanes (the random number is not drawn then, so such maps play as before).
 * @returns {number[]|null} [x, z]
 */
function pickLane(mapDef, home, rnd) {
  const lanes = mapDef && mapDef.botLanes;
  if (!lanes || lanes.length === 0) return null;
  let total = 0;
  for (const l of lanes) total += l.weight;
  let pick = rnd() * total;
  let lane = lanes[lanes.length - 1];
  for (const l of lanes) {
    pick -= l.weight;
    if (pick <= 0) {
      lane = l;
      break;
    }
  }
  let best = null;
  let bestD = Infinity;
  for (const p of lane.points) {
    const d = (p[0] - home.x) * (p[0] - home.x) + (p[1] - home.z) * (p[1] - home.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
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
      // A far lead on a map with lanes (MapDef.botLanes): half the time come at it down a lane, picked
      // by weight, to the lane's point nearest the lead, instead of the straight way there.
      if (api.mapDef && api.mapDef.botLanes && api.mapDef.botLanes.length > 0 && dist2(lead.x, lead.z, me.x, me.z) > 30 * 30 && rnd() < 0.5) {
        const p = pickLane(api.mapDef, lead, rnd);
        const via = p ? sampleNear(bot, p[0] + (rnd() - 0.5) * 6, p[1] + (rnd() - 0.5) * 6, 0, 10) : -1;
        if (via >= 0) node = via;
      }
      if (setErrand(bot, me, ERRAND.PUSH, node, now, true)) {
        bot.respondingTo = lead.id;
        bot.side.responders[lead.id]++;
        return true;
      }
    } else if (teams && roll < holdChance + role.push) {
      const home = spawnCentre(api, me.team === 1 ? 2 : 1, _pt);
      if (home) {
        // Down one of the map's lanes, picked by weight, to its end nearest the enemy's spawns.
        const lane = pickLane(api.mapDef, home, rnd);
        const node = lane ? sampleNear(bot, lane[0] + (rnd() - 0.5) * 6, lane[1] + (rnd() - 0.5) * 6, 0, 10) : sampleNear(bot, home.x + (rnd() - 0.5) * 16, home.z + (rnd() - 0.5) * 16, 0, 10);
        if (setErrand(bot, me, ERRAND.PUSH, node, now, true)) return true;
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
      if (setErrand(bot, me, ERRAND.PUSH, node, now, true)) return true;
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
  if (bot.errand === ERRAND.COVER || bot.errand === ERRAND.HUNT || !bot.grid.ready) return false;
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
    // Sweep the view across the lane this vantage looks down.
    bot.scanPhase += dt * 0.55;
    const sweep = Math.sin(bot.scanPhase) * 0.5 + Math.sin(bot.scanPhase * 2.3) * 0.12;
    if (now < bot.lookUntil) lookAtPoint(bot, me, dt);
    else aim.look(bot.holdYaw + sweep, -0.02, dt, 0.6);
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
  if (bot.holding) {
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
