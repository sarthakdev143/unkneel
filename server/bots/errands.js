// An errand is somewhere a bot is walking to, and why: pushing toward the
// enemy, patrolling, taking up a vantage point, hunting a lost contact,
// checking a noise, running for cover, coming back round a corner. This file
// is the mechanics (start one, plan its route, drop it, with the team's lane
// bookkeeping); which errand to take and what to do along the way is roam.js.

import { NODE } from './nav/grid.js';
import { isTeamMode } from '../../shared/constants.js';
import { LANE, laneGeometry, pickLane, laneVia } from './lanes.js';

/**
 * How much a lane zone that a team-mate is already routed through adds to a route's cost there, per mate (1: a
 * zone with one mate in it costs twice its length). Was 0.45, and mates' routes ran down the same middle.
 */
export const TRAFFIC_WEIGHT = 1;

/** GUARD (bots-3, RISE): holding where it stands, facing out, while a team-mate finishes a downed enemy close by (roam.js). */
export const ERRAND = Object.freeze({ NONE: 0, PUSH: 1, PATROL: 2, HOLD: 3, HUNT: 4, CHECK: 5, COVER: 6, PEEK: 7, TAG: 8, GUARD: 9 });
export const ERRAND_NAMES = Object.freeze(['none', 'push', 'patrol', 'hold', 'hunt', 'check', 'cover', 'peek', 'tag', 'guard']);
/** Why a bot went for cover (cover.js): it decides how long it stays there and what it does after. */
export const COVER = Object.freeze({ NONE: 0, HURT: 1, RELOAD: 2, WATCH: 3, AMBUSH: 4, POST: 5 });

export function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/** Centre of the spawn list of a team (0 = everyone's FFA spawns), or null. */
export function spawnCentre(api, team, out) {
  const list = api.spawns(team);
  if (!list || list.length === 0) return null;
  let x = 0;
  let z = 0;
  for (let i = 0; i < list.length; i++) {
    x += list[i].x;
    z += list[i].z;
  }
  out.x = x / list.length;
  out.y = list[0].y;
  out.z = z / list.length;
  return out;
}

/** A random roam cluster's entry node, preferring one about `want` metres from (x, z). */
export function sampleNear(bot, x, z, want, tries) {
  const grid = bot.grid;
  const list = grid.roamClusters;
  if (list.length === 0) return -1;
  const rnd = bot.api.random;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < tries; i++) {
    const c = list[Math.floor(rnd() * list.length)];
    const score = Math.abs(Math.sqrt(dist2(grid.cX[c], grid.cZ[c], x, z)) - want);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best < 0 ? -1 : grid.cNode[best];
}

/** Hand the lane zones of the route in hand to (or take them back from) the side's traffic count. */
export function releaseTraffic(bot) {
  if (bot.zoneCount > 0 && bot.side) bot.side.route(bot.zones, bot.zoneCount, -1);
  bot.zoneCount = 0;
}

export function claimTraffic(bot) {
  releaseTraffic(bot);
  const job = bot.route.cur;
  const n = Math.min(job.zoneCount, bot.zones.length);
  for (let i = 0; i < n; i++) bot.zones[i] = job.zones[i];
  bot.zoneCount = n;
  if (bot.side) bot.side.route(bot.zones, n, 1);
}

/** Drop the errand in hand and everything it holds. */
export function endErrand(bot) {
  releaseTraffic(bot);
  if (bot.vantage >= 0 && bot.side && bot.side.holds.get(bot.vantage) === bot.id) bot.side.holds.delete(bot.vantage);
  if (bot.respondingTo > 0 && bot.side) {
    const r = bot.side.responders;
    if (r[bot.respondingTo] > 0) r[bot.respondingTo]--;
  }
  bot.respondingTo = 0;
  if (bot.pushLane >= 0 && bot.side && bot.side.lanePush[bot.pushLane] > 0) bot.side.lanePush[bot.pushLane]--;
  bot.pushLane = -1;
  bot.viaNode = -1;
  bot.pushGoal = -1;
  bot.vantage = -1;
  bot.errand = ERRAND.NONE;
  bot.holding = false;
  bot.goalNode = -1;
  bot.route.clear();
}

/**
 * Start walking to a node.
 * @param {number} kind ERRAND.*
 * @param {number} node goal node
 * @param {boolean} lanes plan around team traffic and danger (false: the direct route)
 */
export function setErrand(bot, me, kind, node, now, lanes) {
  endErrand(bot);
  if (node < 0) return false;
  const grid = bot.grid;
  bot.errand = kind;
  bot.goalNode = node;
  bot.goalX = grid.nodeX(node);
  bot.goalY = grid.nodeY[node];
  bot.goalZ = grid.nodeZ(node);
  bot.errandAt = now;
  bot.requestAt = 0;
  bot.requestFails = 0;
  bot.lanes = lanes;
  return requestRoute(bot, me, now);
}

/**
 * Start a push toward the enemy at `node`, down a lane (lanes.js): in a team mode a long push is handed one of the
 * three lanes (`lane`, or drawn for the side by pickLane) and, down an outer lane, walks to a waypoint in it first
 * (viaNode), then on to its own goal (pushGoal, passVia). The lane is the push's for as long as it lasts: a re-plan
 * still heads for the waypoint, and the side counts the member in that lane until the errand ends.
 * @param {number} [lane] LANE.* to use (default: drawn by lot)
 * @returns {boolean} as setErrand
 */
export function startPush(bot, me, node, now, lane = -1) {
  const api = bot.api;
  const grid = bot.grid;
  let via = -1;
  let pick = -1;
  if (node >= 0 && bot.side && isTeamMode(api.mode) && me.team > 0) {
    const geo = laneGeometry(grid, api);
    if (geo) {
      pick = lane >= 0 ? lane : pickLane(bot.side.lanePush, api.random);
      via = laneVia(geo, grid, me.x, me.z, grid.nodeX(node), grid.nodeZ(node), pick, api.random);
      // An outer lane with no waypoint (a short push, a long detour) is the direct way: no lane of its own.
      if (via < 0 && pick !== LANE.MIDDLE) pick = -1;
    }
  }
  const ok = setErrand(bot, me, ERRAND.PUSH, via >= 0 ? via : node, now, true);
  if (bot.errand !== ERRAND.PUSH) return ok;
  bot.viaNode = via;
  bot.pushGoal = via >= 0 ? node : -1;
  if (pick >= 0) {
    bot.pushLane = pick;
    bot.side.lanePush[pick]++;
  }
  return ok;
}

/** A push's lane waypoint is passed: on to its own goal, the lane kept. */
export function passVia(bot, me, now) {
  const node = bot.pushGoal;
  const grid = bot.grid;
  bot.viaNode = -1;
  bot.pushGoal = -1;
  bot.goalNode = node;
  bot.goalX = grid.nodeX(node);
  bot.goalY = grid.nodeY[node];
  bot.goalZ = grid.nodeZ(node);
  bot.requestAt = 0;
  bot.requestFails = 0;
  return requestRoute(bot, me, now);
}

/** (Re)request the route of the errand in hand. */
export function requestRoute(bot, me, now) {
  const side = bot.side;
  const lanes = bot.lanes && side;
  bot.requestAt = now;
  const ok = bot.route.request(me, bot.goalNode, {
    seed: Math.floor(bot.api.random() * 0x7fffffff) + 1,
    noise: lanes ? 0.7 : 0.15,
    traffic: lanes ? side.traffic : null,
    trafficWeight: TRAFFIC_WEIGHT,
    danger: lanes ? side.danger : null,
    dangerWeight: 0.5,
  });
  if (!ok) bot.requestFails++;
  return ok;
}

/** Is vantage `i` there, and held by nobody else on the bot's side? */
export function vantageFree(bot, i) {
  if (!bot.grid.vantages[i]) return false;
  const holder = bot.side ? bot.side.holds.get(i) : undefined;
  return holder === undefined || holder === bot.id;
}

/** How much vantage `i` is worth going to hold, from where the bot stands (0: not on offer). */
export function vantageWeight(bot, me, i) {
  if (!vantageFree(bot, i)) return 0;
  const v = bot.grid.vantages[i];
  const d = Math.sqrt(dist2(v.x, v.z, me.x, me.z));
  if (d < 6) return 0;
  let w = 0.5 + Math.min(v.view, 40) / 40;
  if (v.storey > 0) w *= bot.grid.highGround;
  if (d > 26) w *= Math.max(0.15, 1 - (d - 26) / 40);
  return w;
}

/** Set out to hold vantage `i`, and tell the side it is spoken for. */
export function takeVantage(bot, me, i, now) {
  const v = bot.grid.vantages[i];
  if (!setErrand(bot, me, ERRAND.HOLD, v.node, now, true)) return false;
  bot.vantage = i;
  bot.planVantage = i;
  bot.holdYaw = v.yaw;
  if (bot.side) bot.side.holds.set(i, bot.id);
  return true;
}

/** Go after an enemy that slipped out of sight: to where it was last seen, a little along its way. */
export function startHunt(bot, me, enemyId, now) {
  const s = bot.senses;
  const grid = bot.grid;
  if (!grid.ready) return false;
  const x = s.lastX[enemyId] + s.lastVx[enemyId] * 0.5;
  const z = s.lastZ[enemyId] + s.lastVz[enemyId] * 0.5;
  let node = grid.nodeAt(x, s.lastY[enemyId], z, 1.0, 4, true);
  if (node < 0) node = grid.nodeAt(s.lastX[enemyId], s.lastY[enemyId], s.lastZ[enemyId], 1.0, 4, true);
  if (node < 0 || (grid.flags[node] & NODE.MAIN) === 0) return false;
  if (!setErrand(bot, me, ERRAND.HUNT, node, now, false)) {
    // Still worth a try next tick: keep the errand, the route request is retried.
    if (bot.errand !== ERRAND.HUNT) return false;
  }
  bot.huntId = enemyId;
  bot.huntUntil = now + bot.skill.memory * 1000;
  return true;
}
