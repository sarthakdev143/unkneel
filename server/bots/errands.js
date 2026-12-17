// An errand is somewhere a bot is walking to, and why: pushing toward the
// enemy, patrolling, taking up a vantage point, hunting a lost contact,
// checking a noise, running for cover, coming back round a corner. This file
// is the mechanics (start one, plan its route, drop it, with the team's lane
// bookkeeping); which errand to take and what to do along the way is roam.js.

import { NODE } from './nav/grid.js';
import { BOMB_PICKUP_RADIUS, DEFUSE_RADIUS } from '../../shared/constants.js';

export const ERRAND = Object.freeze({ NONE: 0, PUSH: 1, PATROL: 2, HOLD: 3, HUNT: 4, CHECK: 5, COVER: 6, PEEK: 7 });
export const ERRAND_NAMES = Object.freeze(['none', 'push', 'patrol', 'hold', 'hunt', 'check', 'cover', 'peek']);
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
  bot.vantage = -1;
  bot.objKey = '';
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

/** (Re)request the route of the errand in hand. */
export function requestRoute(bot, me, now) {
  const side = bot.side;
  const lanes = bot.lanes && side;
  bot.requestAt = now;
  const ok = bot.route.request(me, bot.goalNode, {
    seed: Math.floor(bot.api.random() * 0x7fffffff) + 1,
    noise: lanes ? 0.7 : 0.15,
    traffic: lanes ? side.traffic : null,
    trafficWeight: 0.45,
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

/** A fresh spawn is not drawn to a vantage this close to it, for this long after the respawn. */
export const SPAWN_VANTAGE_M = 15;
export const SPAWN_VANTAGE_MS = 20000;

/** How much vantage `i` is worth going to hold, from where the bot stands (0: not on offer). */
export function vantageWeight(bot, me, i, now) {
  if (!vantageFree(bot, i)) return 0;
  const v = bot.grid.vantages[i];
  // Not at home: right after a respawn the ground beside it is no place to sit (it reads as stuck).
  if (now - bot.spawnAt < SPAWN_VANTAGE_MS && dist2(v.x, v.z, bot.spawnX, bot.spawnZ) < SPAWN_VANTAGE_M * SPAWN_VANTAGE_M) return 0;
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

// ---- the objective errand (21c): Demolition's bomb and Stronghold's site ----

/** Reused by objectiveGoal: read it at once, never retain it. */
const _goal = { errand: ERRAND.PUSH, key: '', x: 0, y: 0, z: 0 };
/** Reused by the patch helpers: read it at once. */
const _patch = [0, 0];
/** Reused by viewsOf: read it at once. */
const _views = [];
const _viewPool = [];

/** A deterministic spread in [0, 1) from a bot id (no random: a goal must not jitter tick to tick). */
function frac(id, mul) {
  const v = id * mul;
  return v - Math.floor(v);
}

/** This bot's own two fractions (0.2 .. 0.8) of anything, from its id: the same point every tick. */
function botPatch(id) {
  _patch[0] = 0.2 + 0.6 * frac(id * 7 + 1, 0.6180339887);
  _patch[1] = 0.2 + 0.6 * frac(id * 11 + 3, 0.7548776662);
  return _patch;
}

/** This bot's own patch of a map rect (a site), reused. */
function sitePatch(id, site) {
  const f = botPatch(id);
  const fx = f[0];
  const fz = f[1];
  _patch[0] = site.min[0] + (site.max[0] - site.min[0]) * fx;
  _patch[1] = site.min[1] + (site.max[1] - site.min[1]) * fz;
  return _patch;
}

/** This bot's own patch inside radius r around (x, z), reused (always inside the radius: at most 0.85 r out). */
function aroundPatch(id, x, z, r) {
  const f = botPatch(id);
  const fx = f[0];
  const fz = f[1];
  _patch[0] = x + (fx - 0.5) * 2 * r;
  _patch[1] = z + (fz - 0.5) * 2 * r;
  return _patch;
}

/**
 * The bot itself, then the living team-mates it has seen within its memory, where each was last seen and
 * whether it was downed (last sight or a down/revived event since). No unseen team-mate and no enemy.
 * Reused: read it at once, never retain it.
 */
function viewsOf(bot, me) {
  const s = bot.senses;
  const api = bot.api;
  const now = api && typeof api.time === 'function' ? api.time() : 0;
  // The bot's own state: `me` when full, else the live view of itself (a partial stand-in in tests).
  let selfAlive = me.alive !== false;
  let selfDowned = !!me.downed;
  if (s && s.players) {
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      if (p.id !== bot.id) continue;
      selfAlive = p.alive;
      selfDowned = !!p.downed;
      break;
    }
  }
  let n = 0;
  let v = _viewPool[0] || (_viewPool[0] = { id: 0, team: 0, alive: true, downed: false, x: 0, y: 0, z: 0 });
  v.id = bot.id;
  v.team = me.team;
  v.alive = selfAlive;
  v.downed = selfDowned;
  v.x = me.x;
  v.y = me.y;
  v.z = me.z;
  _views[n++] = v;
  if (s && s.allySeenAt) {
    const seen = s.allySeenAt;
    const downed = s.allyDowned;
    const ttl = s.allyMemoryMs > 0 ? s.allyMemoryMs : 8000;
    for (let pid = 1; pid < seen.length; pid++) {
      if (pid === bot.id) continue;
      const at = seen[pid];
      if (at <= 0 || now - at > ttl) continue;
      v = _viewPool[n] || (_viewPool[n] = { id: 0, team: 0, alive: true, downed: false, x: 0, y: 0, z: 0 });
      v.id = pid;
      v.team = me.team;
      v.alive = true;
      v.downed = downed[pid] === 1;
      v.x = s.allyX[pid];
      v.y = s.allyY[pid];
      v.z = s.allyZ[pid];
      _views[n++] = v;
    }
  }
  _views.length = n;
  return _views;
}

/** The alive, not-downed view of `team` nearest (x, z) (ties: lowest id), or 0. Downed are alive but cannot pick up or defuse. */
function nearestOf(players, team, x, z) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive || p.downed || p.team !== team) continue;
    const d = dist2(p.x, p.z, x, z);
    if (d < bestD || (d === bestD && (best === 0 || p.id < best))) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

/** The lowest-id alive, not-downed member of `team`, or 0. */
function lowestOf(players, team) {
  let best = 0;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive || p.downed || p.team !== team) continue;
    if (best === 0 || p.id < best) best = p.id;
  }
  return best;
}

/**
 * The objective errand this bot owes the round, if any: where to go and whether
 * to hold there. Null in Classic/Deathmatch, and for a bot the objective does
 * not ask anything of (a defender who is neither the site holder nor the
 * nearest to a planted bomb), so its ordinary errands stand. Demolition: the
 * carrier holds the site centre (the plant runs while it stands in the site),
 * the nearest living attacker fetches a dropped bomb, the nearest living
 * defender goes to a planted one, one defender holds the site, and every
 * other attacker pushes its own patch of the site. A team-mate the bot has
 * not seen (or has forgotten) is not known: then every standing attacker or
 * defender takes its own id-spread patch at the objective (inside the pickup
 * or defuse radius, or inside the site) instead of the whole side electing
 * from half a team. Stronghold: the site centre, held, spread by id. Combat
 * still interrupts: this only sets the errand roam() walks when nobody is
 * being fought.
 * @param {any} bot the Bot (brain.js; needs id, api, senses)
 * @param {import('../../shared/types.js').PlayerState} me
 * @returns {{errand:number, key:string, x:number, y:number, z:number}|null} reused object
 */
export function objectiveGoal(bot, me) {
  const api = bot && bot.api;
  if (!api || typeof api.objective !== 'function') return null;
  const players = viewsOf(bot, me);
  // Every living team-mate has been seen recently: elections over `players` are the whole team's.
  // Otherwise someone on the team is unseen, so nearest/lowest cannot be known and id patches decide.
  const unknown = players.length - 1 < ((bot.senses && bot.senses.allies) || 0);
  // Teammate revive (6.4): the living teammate nearest a downed ally goes to them and holds
  // there; the channel itself is automatic and server-side (server/revive.js). Outranks the
  // bomb/site errand: a downed ally bleeds out in seconds. Only an ally it has seen downed counts.
  if (me.team > 0 && !me.downed) {
    const downedAllies = [];
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.alive || !p.downed || p.team !== me.team || p.id === bot.id) continue;
      downedAllies.push(p);
    }
    // Nearest downed ally first: with two allies down, each standing mate takes its nearest
    // (the lowest-id-only rule starved the second ally of any rescuer).
    downedAllies.sort((a, b) => dist2(a.x, a.z, me.x, me.z) - dist2(b.x, b.z, me.x, me.z) || a.id - b.id);
    for (const ally of downedAllies) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        if (!p.alive || p.downed || p.team !== me.team) continue;
        const d = dist2(p.x, p.z, ally.x, ally.z);
        if (d < bestD || (d === bestD && (best === 0 || p.id < best))) {
          bestD = d;
          best = p.id;
        }
      }
      if (best === bot.id) {
        _goal.errand = ERRAND.HOLD;
        _goal.key = `revive${ally.id}`;
        _goal.x = ally.x;
        _goal.y = ally.y;
        _goal.z = ally.z;
        return _goal;
      }
    }
  }
  const obj = api.objective();
  if (!obj || !obj.site) return null;
  const cx = (obj.site.min[0] + obj.site.max[0]) * 0.5;
  const cz = (obj.site.min[1] + obj.site.max[1]) * 0.5;
  if (obj.mode === 'sitehold') {
    // Spread by bot id over the hill (the support patch Demolition uses), so a whole side
    // does not pile onto one centre point and contest itself out of scoring.
    // Rotation imminent (or under way): pre-position on the next hill instead of
    // holding the centre that is about to stop scoring.
    const now = typeof api.time === 'function' ? api.time() : 0;
    let site = obj.site;
    let key = 'sitehold';
    if (obj.nextSite && (obj.inRelocation || (obj.rotatesAt > 0 && now > 0 && obj.rotatesAt - now < 8000))) {
      site = obj.nextSite;
      key = 'sitehold-next';
    }
    sitePatch(bot.id, site);
    _goal.errand = ERRAND.HOLD;
    _goal.key = key;
    _goal.x = _patch[0];
    _goal.y = me.y;
    _goal.z = _patch[1];
    return _goal;
  }
  if (obj.mode !== 'bomb') return null;
  if (me.team === obj.attackers) {
    if (obj.state === 'carried' && obj.carrierId === bot.id) {
      _goal.errand = ERRAND.HOLD;
      _goal.key = 'carrier';
      _goal.x = cx;
      _goal.y = me.y;
      _goal.z = cz;
      return _goal;
    }
    if (obj.state === 'dropped') {
      if (unknown) {
        if (!me.downed) {
          // Unseen team-mates: every standing attacker takes its own point inside the pickup
          // radius around the bomb, so one of them walks it over and none piles on one spot.
          aroundPatch(bot.id, obj.x, obj.z, BOMB_PICKUP_RADIUS);
          _goal.errand = ERRAND.PUSH;
          _goal.key = 'pickup';
          _goal.x = _patch[0];
          _goal.y = obj.y;
          _goal.z = _patch[1];
          return _goal;
        }
      } else if (nearestOf(players, obj.attackers, obj.x, obj.z) === bot.id) {
        _goal.errand = ERRAND.PUSH;
        _goal.key = 'pickup';
        _goal.x = obj.x;
        _goal.y = obj.y;
        _goal.z = obj.z;
        return _goal;
      }
    }
    if (obj.state === 'carried' || obj.state === 'dropped' || obj.state === 'planted') {
      // Push the site loosely: a patch of it dealt out by bot id, so the side
      // spreads around the plant instead of queueing on its centre.
      sitePatch(bot.id, obj.site);
      _goal.errand = ERRAND.PUSH;
      _goal.key = 'support';
      _goal.x = _patch[0];
      _goal.y = me.y;
      _goal.z = _patch[1];
      return _goal;
    }
    return null;
  }
  if (me.team === obj.defenders) {
    if (obj.state === 'planted') {
      if (unknown) {
        if (!me.downed) {
          // Unseen team-mates: every standing defender takes its own point inside the defuse
          // radius around the bomb (the server makes the lowest standing one owner).
          aroundPatch(bot.id, obj.x, obj.z, DEFUSE_RADIUS);
          _goal.errand = ERRAND.HOLD;
          _goal.key = 'defuse';
          _goal.x = _patch[0];
          _goal.y = obj.y;
          _goal.z = _patch[1];
          return _goal;
        }
        return null;
      }
      if (nearestOf(players, obj.defenders, obj.x, obj.z) !== bot.id) return null;
      _goal.errand = ERRAND.HOLD;
      _goal.key = 'defuse';
      _goal.x = obj.x;
      _goal.y = obj.y;
      _goal.z = obj.z;
      return _goal;
    }
    if (obj.state === 'carried' || obj.state === 'dropped' || obj.state === 'idle') {
      if (unknown) {
        if (me.downed) return null;
        // Unseen team-mates: every standing defender holds its own patch of the site.
        sitePatch(bot.id, obj.site);
        _goal.errand = ERRAND.HOLD;
        _goal.key = 'defhold';
        _goal.x = _patch[0];
        _goal.y = me.y;
        _goal.z = _patch[1];
        return _goal;
      }
      if (lowestOf(players, obj.defenders) !== bot.id) return null;
      _goal.errand = ERRAND.HOLD;
      _goal.key = 'defhold';
      _goal.x = cx;
      _goal.y = me.y;
      _goal.z = cz;
      return _goal;
    }
  }
  return null;
}
