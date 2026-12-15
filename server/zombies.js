// The horde (playbook M11): bounded AI actors outside the player roster.
// 18 pooled actors, 20 Hz decisions, 60 Hz movement on the shared collision
// world and the bots' nav planner. No imports from combat.js (the mode drains
// pending survivor hits through applyDamage, avoiding a cycle); combat.js
// imports damageZombie from here.

import {
  DT, PHASE, TEAM, ZONE, MOVE, RAY, ZOMBIE_KIND, ZOMBIE_KINDS, ZOMBIE_CAP, ZOMBIE_CUES, HISTORY_MS, TICK_MS,
} from '../shared/constants.js';
import { createMoveResult, createRayHit } from '../shared/sim/world.js';
import { Route, ROUTE } from './bots/nav/route.js';
import { ensureNav, pumpNav } from './bots/nav/cache.js';
import { lerpAngle } from '../shared/math.js';

export const ACTOR_FRAMES = Math.ceil(HISTORY_MS / TICK_MS) + 4;

const KIND_STATS = Object.freeze({
  shambler: { hp: (w) => 90 + 12 * w, speed: 3.1, dmg: 18, cooldown: 1.1, half: 0.35, height: 1.8, scale: 1 },
  sprinter: { hp: (w) => 75 + 8 * w, speed: 2.8, dmg: 15, cooldown: 0.8, half: 0.35, height: 1.8, scale: 1 },
  bloater: { hp: (w) => 200 + 25 * w, speed: 2.5, dmg: 25, cooldown: 1.4, half: 0.42, height: 1.8, scale: 1 },
  phantom: { hp: (w) => 110 + 15 * w, speed: 4.9, dmg: 22, cooldown: 1.0, half: 0.35, height: 1.8, scale: 1 },
  screamer: { hp: (w) => 140 + 16 * w, speed: 3.3, dmg: 12, cooldown: 1.2, half: 0.35, height: 1.8, scale: 1 },
  undertaker: { hp: (w) => 1600 + 320 * w, speed: 3.7, dmg: 40, cooldown: 1.5, half: 0.42, height: 2.20, scale: 1.22 },
});

export function zombieStats(kind, wave) {
  const s = KIND_STATS[kind] || KIND_STATS.shambler;
  return { maxHp: s.hp(wave), speed: s.speed, dmg: s.dmg, cooldown: s.cooldown, half: s.half, height: s.height, scale: s.scale };
}

function createActor(slot, entry) {
  return {
    slot, id: 0, active: false, alive: false, kind: 'shambler',
    x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, onGround: true,
    hp: 0, maxHp: 0, half: 0.35, height: 1.8, scale: 1,
    targetId: 0, goalX: 0, goalZ: 0, lastPlanAt: 0, stuckSince: 0, lastX: 0, lastZ: 0, spawnX: 0, spawnY: 0, spawnZ: 0,
    attackReadyAt: 0, windup: null, specialAt: 0, specialPhase: 0, shrieked: false,
    running: false, actionUntil: 0, flags: 0, spawnedAt: 0,
    burnUntil: 0, burnOwner: 0, burnCause: '', slowUntil: 0,
    retargetId: 0, retargetUntil: 0,
    route: new Route(entry),
    nav: { x: 0, y: 0, z: 0, onGround: true },
  };
}

function createActorFrame() {
  return { time: -1, count: 0, ids: new Int32Array(ZOMBIE_CAP), v: new Float64Array(ZOMBIE_CAP * 6), alive: new Uint8Array(ZOMBIE_CAP) };
}

/** The horde record for one match: pooled actors, clouds, rockets, cues, pending cohort hits. */
export function createHorde(match) {
  const entry = ensureNav(match.world, match.mapDef);
  const actors = [];
  for (let i = 0; i < ZOMBIE_CAP; i++) actors.push(createActor(i, entry));
  const frames = [];
  for (let i = 0; i < ACTOR_FRAMES; i++) frames.push(createActorFrame());
  return {
    match, entry, actors, frames, head: -1, frameSize: 0,
    nextId: 1, nextCloudId: 1, nextRocketId: 1, cueSeq: 0,
    cues: [], clouds: [], rockets: [], pendingHits: [], pendingBlasts: [], shotReveals: new Map(), life: new Map(),
    activeCount: 0, suppressCloud: false,
  };
}

export function actorById(horde, id) {
  if (!horde || !id) return null;
  for (const a of horde.actors) if (a.active && a.id === id) return a;
  return null;
}

export function pushCue(horde, name, entity, by, x, y, z, value) {
  const code = ZOMBIE_CUES.indexOf(name);
  if (code < 0) return;
  horde.cues.push({ id: ++horde.cueSeq, tick: horde.match.tick, code, entity: entity || 0, by: by || 0, x: x || 0, y: y || 0, z: z || 0, value: value || 0 });
  if (horde.cues.length > 256) horde.cues.splice(0, horde.cues.length - 256);
}

/** Assign a free slot to a fresh actor. @returns the actor, or null when the cap is reached. */
export function spawnActor(match, kind, x, y, z, wave) {
  const horde = match.horde;
  if (!horde) return null;
  const a = horde.actors.find((s) => !s.active);
  if (!a) return null;
  const st = zombieStats(kind, wave);
  a.id = horde.nextId++;
  a.active = true;
  a.alive = true;
  a.kind = kind;
  a.spawnX = x; a.spawnY = y; a.spawnZ = z;
  a.x = x; a.y = y; a.z = z;
  a.yaw = Math.atan2(-(0 - x), -(0 - z));
  a.vx = a.vy = a.vz = 0;
  a.onGround = true;
  a.hp = st.maxHp;
  a.maxHp = st.maxHp;
  a.half = st.half;
  a.height = st.height;
  a.scale = st.scale;
  a.targetId = 0;
  a.goalX = x; a.goalZ = z;
  a.lastPlanAt = 0;
  a.stuckSince = 0;
  a.lastX = x; a.lastZ = z;
  a.attackReadyAt = 0;
  a.windup = null;
  a.specialAt = match.time + (kind === 'screamer' ? 8000 : kind === 'undertaker' ? 7000 : Infinity);
  a.specialPhase = 0;
  a.shrieked = false;
  a.running = false;
  a.actionUntil = 0;
  a.flags = 0;
  a.spawnedAt = match.time;
  horde.life.set(a.id, { spawn: match.time, death: 0 });
  if (horde.life.size > 1024) horde.life.delete(horde.life.keys().next().value);
  a.burnUntil = 0;
  a.burnOwner = 0;
  a.burnCause = '';
  a.slowUntil = 0;
  a.retargetId = 0;
  a.retargetUntil = 0;
  a.route.clear();
  a.nav.x = x; a.nav.y = y; a.nav.z = z; a.nav.onGround = true;
  horde.activeCount++;
  return a;
}

export function releaseActor(horde, a) {
  if (!a.active) return;
  a.active = false;
  a.alive = false;
  a.route.clear();
  horde.activeCount--;
  const life = horde.life?.get(a.id);
  if (life && !life.death) life.death = horde.match.time;
}

function standingSurvivors(match) {
  const out = [];
  for (const p of match.players.values()) {
    if (p.room.isBot || !p.hasEntity || !p.state.alive || p.state.downed) continue;
    out.push(p);
  }
  return out;
}

function pickTarget(match, a, survivors) {
  let best = null;
  let bestD = Infinity;
  for (const p of survivors) {
    const dx = p.state.x - a.x;
    const dz = p.state.z - a.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  if (!best) return null;
  const current = survivors.find((p) => p.id === a.targetId);
  if (current) {
    const cdx = current.state.x - a.x;
    const cdz = current.state.z - a.z;
    const cd = cdx * cdx + cdz * cdz;
    if (best.id !== a.targetId && cd - bestD < 4) return current; // needs >= ~2 m closer to switch
  }
  return best;
}

const _move = createMoveResult();
const _eye = { x: 0, y: 0, z: 0 };

function decide(match, a, survivors, plansLeft) {
  const now = match.time;
  let target = null;
  if (a.retargetUntil > now) {
    target = survivors.find((p) => p.id === a.retargetId) || null;
  }
  if (!target) target = pickTarget(match, a, survivors);
  if (!target) return;
  a.targetId = target.id;
  const ts = target.state;
  // Goal follows the target (Phantom circles behind it).
  let gx = ts.x;
  let gz = ts.z;
  if (a.kind === 'phantom') {
    const fx = -Math.sin(ts.yaw);
    const fz = -Math.cos(ts.yaw);
    gx = ts.x - fx * 2;
    gz = ts.z - fz * 2;
  } else if (a.kind === 'shambler') {
    const dx = ts.x - a.x;
    const dz = ts.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const side = (a.id % 2 === 0 ? 1 : -1) * (Math.hypot(dx, dz) > 2 ? 1.2 : 0);
    gx = ts.x + (-dz / len) * side;
    gz = ts.z + (dx / len) * side;
  }
  const goalMoved = (gx - a.goalX) * (gx - a.goalX) + (gz - a.goalZ) * (gz - a.goalZ) > 4;
  const changed = a.route.goalNode < 0;
  a.goalX = gx;
  a.goalZ = gz;
  a.nav.x = a.x; a.nav.y = a.y; a.nav.z = a.z; a.nav.onGround = a.onGround;
  if ((changed || goalMoved || now - a.lastPlanAt > 500) && plansLeft.left > 0 && match.horde.entry.planner) {
    const node = match.horde.entry.grid.nodeAt(gx, a.y, gz, 1.2, 4, true);
    if (node >= 0 && a.route.request(a.nav, node, { seed: (a.id * 2654435761) >>> 0 })) {
      a.lastPlanAt = now;
      plansLeft.left--;
    }
  }
  // Sprinter latch: lit by a survivor's gaze cone.
  if (a.kind === 'sprinter' && !a.running) {
    for (const p of survivors) {
      const s = p.state;
      const dx = a.x - s.x;
      const dz = a.z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 256) continue;
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const d = Math.sqrt(d2) || 1;
      if ((dx * fx + dz * fz) / d > 0.961 && match.world.lineOfSight(s.x, s.y + 1.62, s.z, a.x, a.y + 1.4, a.z)) {
        a.running = true;
        a.flags |= 1;
        pushCue(match.horde, 'sprinter_shriek', a.id, 0, a.x, a.y + 1.6, a.z, 0);
        break;
      }
    }
  }
}

function resolveWindup(match, a, survivors) {
  const w = a.windup;
  if (!w) return;
  const now = match.time;
  if (now < w.at) return;
  a.windup = null;
  a.flags &= ~2;
  const victim = match.players.get(w.victimId);
  if (!victim || !victim.hasEntity || !victim.state.alive || victim.state.downed) return;
  const reach = a.kind === 'undertaker' ? 2.0 : 1.45;
  const dx = victim.state.x - a.x;
  const dy = victim.state.y - a.y;
  const dz = victim.state.z - a.z;
  if (dx * dx + dy * dy + dz * dz > reach * reach || Math.abs(dy) > 1) return;
  if (!match.world.lineOfSight(a.x, a.y + a.height * 0.6, a.z, victim.state.x, victim.state.y + 1.0, victim.state.z)) return;
  const st = zombieStats(a.kind, 1);
  match.horde.pendingHits.push({ victimId: victim.id, amount: st.dmg, sx: a.x, sy: a.y + 1.2, sz: a.z, knock: false });
  pushCue(match.horde, 'claw', a.id, victim.id, victim.state.x, victim.state.y + 1, victim.state.z, st.dmg);
}

function specialTick(match, a, survivors) {
  const now = match.time;
  if (a.kind === 'screamer') {
    if (a.specialPhase === 0 && now >= a.specialAt) {
      a.specialPhase = 1;
      a.flags |= 16;
      a.actionUntil = now + 600;
    } else if (a.specialPhase === 1 && now >= a.actionUntil) {
      a.specialPhase = 0;
      a.flags &= ~16;
      a.specialAt = now + 8000;
      const affected = [];
      for (const p of survivors) {
        const s = p.state;
        const dx = s.x - a.x;
        const dy = s.y - a.y;
        const dz = s.z - a.z;
        if (dx * dx + dy * dy + dz * dz > 196) continue;
        if (!match.world.lineOfSight(a.x, a.y + 1.5, a.z, s.x, s.y + 1.4, s.z)) continue;
        affected.push(p);
        pushCue(match.horde, 'screamer_sonic', a.id, p.id, s.x, s.y + 1.4, s.z, p.id);
      }
      if (affected.length) {
        let bestSelf = affected[0].id;
        let bestSelfD = Infinity;
        for (const p of affected) {
          const s = p.state;
          const dd = (s.x - a.x) * (s.x - a.x) + (s.y - a.y) * (s.y - a.y) + (s.z - a.z) * (s.z - a.z);
          if (dd < bestSelfD) { bestSelfD = dd; bestSelf = p.id; }
        }
        let bestD = Infinity;
        for (const s of match.horde.actors) {
          if (!s.active || s === a) continue;
          const dx = s.x - a.x;
          const dz = s.z - a.z;
          const d = dx * dx + dz * dz;
          if (d <= 196 && d < bestD) {
            bestD = d;
            s.retargetId = bestSelf;
            s.retargetUntil = now + 2000;
          }
        }
      }
    }
  } else if (a.kind === 'undertaker') {
    if (a.specialPhase === 0 && now >= a.specialAt) {
      a.specialPhase = 1;
      a.flags |= 32;
      a.actionUntil = now + 900;
      pushCue(match.horde, 'slam_warn', a.id, 0, a.x, a.y + 0.2, a.z, 0);
    } else if (a.specialPhase === 1 && now >= a.actionUntil) {
      a.specialPhase = 0;
      a.flags &= ~32;
      a.specialAt = now + 7000;
      pushCue(match.horde, 'slam', a.id, 0, a.x, a.y + 0.5, a.z, 0);
      for (const p of match.players.values()) {
        if (p.room.isBot || !p.hasEntity || !p.state.alive) continue;
        const s = p.state;
        const dx = s.x - a.x;
        const dy = s.y - a.y;
        const dz = s.z - a.z;
        if (dx * dx + dy * dy + dz * dz > 20.25 || dy > 1.5 || dy < -1.5) continue;
        if (!match.world.lineOfSight(a.x, a.y + 1, a.z, s.x, s.y + 1, s.z)) continue;
        match.horde.pendingHits.push({ victimId: p.id, amount: 30, sx: a.x, sy: a.y + 1, sz: a.z, knock: true });
      }
    }
  }
}

function stepActor(match, a, survivors, plansLeft) {
  const now = match.time;
  const horde = match.horde;
  if ((match.tick + a.slot) % 3 === 0) decide(match, a, survivors, plansLeft);
  resolveWindup(match, a, survivors);
  specialTick(match, a, survivors);
  const st = zombieStats(a.kind, 1);
  let speed = a.kind === 'sprinter' && a.running ? 6.2 : st.speed;
  if (now < a.slowUntil) speed *= 0.45;
  if (a.specialPhase === 1) speed = 0;
  // The windup roots only the specials (Screamer/Undertaker cast in place); a shambler's
  // lunge keeps its momentum.
  if (a.windup && (a.kind === 'screamer' || a.kind === 'undertaker')) speed = 0;

  let dirX = 0;
  let dirZ = 0;
  a.nav.x = a.x; a.nav.y = a.y; a.nav.z = a.z; a.nav.onGround = a.onGround;
  a.route.follow(a.nav, DT);
  if (a.route.dirX !== 0 || a.route.dirZ !== 0) {
    dirX = a.route.dirX;
    dirZ = a.route.dirZ;
  } else if (a.targetId) {
    const t = match.players.get(a.targetId);
    if (t) {
      const dx = t.state.x - a.x;
      const dz = t.state.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      dirX = dx / len;
      dirZ = dz / len;
      // Only steer direct with a clear hull ahead.
      if (match.world.overlapBox(a.x + dirX * 0.8 - a.half, a.y + 0.1, a.z + dirZ * 0.8 - a.half, a.x + dirX * 0.8 + a.half, a.y + a.height - 0.1, a.z + dirZ * 0.8 + a.half)) {
        dirX = 0;
        dirZ = 0;
      }
    }
  }
  // Separation so packs surround instead of stacking.
  let sepX = 0;
  let sepZ = 0;
  for (const o of horde.actors) {
    if (!o.active || o === a) continue;
    const dx = a.x - o.x;
    const dz = a.z - o.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 0.7225 || d2 < 1e-8) continue;
    const d = Math.sqrt(d2);
    sepX += (dx / d) * (0.85 - d);
    sepZ += (dz / d) * (0.85 - d);
  }
  let wx = dirX + sepX * 1.5;
  let wz = dirZ + sepZ * 1.5;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }
  a.vx = wx * speed;
  a.vz = wz * speed;
  a.vy -= MOVE.GRAVITY * (a.vy < 0 ? MOVE.FALL_GRAVITY_MULT : 1) * DT;
  if (a.vy < -MOVE.TERMINAL_VELOCITY) a.vy = -MOVE.TERMINAL_VELOCITY;
  if (a.route.wantJump && a.onGround) a.vy = MOVE.JUMP_VELOCITY;
  match.world.moveBox(a.x, a.y, a.z, a.half, a.height, a.vx * DT, a.vy * DT, a.vz * DT, a.onGround ? MOVE.STEP_UP : 0, _move);
  a.x = _move.x;
  a.y = _move.y;
  a.z = _move.z;
  a.onGround = _move.onGround;
  if (_move.onGround) a.vy = 0;
  if (_move.hitX) a.vx = 0;
  if (_move.hitZ) a.vz = 0;
  if (speed > 0 && (Math.abs(a.vx) > 0.05 || Math.abs(a.vz) > 0.05)) {
    const targetYaw = Math.atan2(-a.vx, -a.vz);
    a.yaw = lerpAngle(a.yaw, targetYaw, Math.min(1, DT * 6));
  }
  // Stuck retire: 8 s without progress, handled by the mode (returns to reserves).
  const moved = (a.x - a.lastX) * (a.x - a.lastX) + (a.z - a.lastZ) * (a.z - a.lastZ);
  if (moved > 0.04) {
    a.lastX = a.x;
    a.lastZ = a.z;
    a.stuckSince = 0;
  } else if (a.stuckSince === 0) a.stuckSince = now;
  // Basic attack.
  if (!a.windup && a.specialPhase === 0 && now >= a.attackReadyAt && a.targetId) {
    const t = match.players.get(a.targetId);
    if (t && t.hasEntity && t.state.alive && !t.state.downed) {
      const dx = t.state.x - a.x;
      const dy = t.state.y - a.y;
      const dz = t.state.z - a.z;
      const reach = a.kind === 'undertaker' ? 2.0 : 1.45;
      if (dx * dx + dy * dy + dz * dz <= reach * reach && Math.abs(dy) <= 1 &&
        match.world.lineOfSight(a.x, a.y + a.height * 0.6, a.z, t.state.x, t.state.y + 1.0, t.state.z)) {
        a.windup = { victimId: t.id, at: now + (a.kind === 'undertaker' ? 500 : 300) };
        a.flags |= 2;
        a.actionUntil = now + (a.kind === 'undertaker' ? 500 : 300);
        a.attackReadyAt = now + st.cooldown * 1000;
      }
    }
  }
  // Hellfire burn.
  if (now < a.burnUntil && a.alive) {
    a.hp -= 15 * DT;
    if (a.hp <= 0) damageZombie(match, a, a.burnOwner, 9999, ZONE.TORSO, a.burnCause || 'kr7');
  }
}

const _rHit = createRayHit();

/** Launch a Hydra rocket (34 m/s, straight). Returns null at the in-flight caps. */
export function launchRocket(match, ownerId, x, y, z, vx, vy, vz) {
  const horde = match.horde;
  if (!horde) return null;
  let owned = 0;
  for (const r of horde.rockets) if (r.owner === ownerId) owned++;
  if (owned >= 2 || horde.rockets.length >= 8) return null;
  const r = { id: horde.nextRocketId++, owner: ownerId, x, y, z, vx, vy, vz, born: match.time };
  horde.rockets.push(r);
  return r;
}

function stepRockets(match) {
  const horde = match.horde;
  const world = match.world;
  for (let i = horde.rockets.length - 1; i >= 0; i--) {
    const r = horde.rockets[i];
    let impacted = false;
    let ix = r.x;
    let iy = r.y;
    let iz = r.z;
    const steps = 4;
    for (let s = 1; s <= steps && !impacted; s++) {
      const tm = s / steps;
      const px0 = r.x + r.vx * DT * ((s - 1) / steps);
      const py0 = r.y + r.vy * DT * ((s - 1) / steps);
      const pz0 = r.z + r.vz * DT * ((s - 1) / steps);
      const px = r.x + r.vx * DT * tm;
      const py = r.y + r.vy * DT * tm;
      const pz = r.z + r.vz * DT * tm;
      const dx = px - px0;
      const dy = py - py0;
      const dz = pz - pz0;
      const segLen = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      if (world.raycast(px0, py0, pz0, dx / segLen, dy / segLen, dz / segLen, segLen, RAY.BULLET, _rHit)) {
        ix = _rHit.x;
        iy = _rHit.y;
        iz = _rHit.z;
        impacted = true;
        break;
      }
      for (const a of horde.actors) {
        if (!a.active || !a.alive) continue;
        const adx = px - a.x;
        const adz = pz - a.z;
        if (adx * adx + adz * adz <= (a.half + 0.3) * (a.half + 0.3) && py >= a.y - 0.2 && py <= a.y + a.height + 0.2) {
          ix = px;
          iy = py;
          iz = pz;
          impacted = true;
          break;
        }
      }
    }
    if (impacted) {
      horde.pendingBlasts.push({ x: ix, y: iy, z: iz, by: r.owner, cause: 'hydra' });
      pushCue(horde, 'hydra_hit', r.id, r.owner, ix, iy, iz, 0);
      horde.rockets.splice(i, 1);
    } else if (match.time - r.born > 3000) {
      horde.rockets.splice(i, 1);
    } else {
      r.x += r.vx * DT;
      r.y += r.vy * DT;
      r.z += r.vz * DT;
    }
  }
}

/** One horde tick (60 Hz; decisions stagger at 20 Hz inside). */
export function stepHorde(match) {
  const horde = match.horde;
  if (!horde || match.phase !== PHASE.LIVE) return;
  pumpNav(horde.entry, match.tick);
  const survivors = standingSurvivors(match);
  const plansLeft = { left: 2 };
  for (const a of horde.actors) {
    if (!a.active || !a.alive) continue;
    stepActor(match, a, survivors, plansLeft);
  }
  // Stuck retire (only out of every viewer's relevance; checked by distance here,
  // the mode re-queues the exact kind/HP/id as a pending spawn).
  for (const a of horde.actors) {
    if (!a.active || !a.alive || a.stuckSince === 0) continue;
    if (match.time - a.stuckSince < 8000) continue;
    let seen = false;
    for (const p of match.players.values()) {
      if (!p.hasEntity || !p.state.alive) continue;
      const dx = p.state.x - a.x;
      const dy = p.state.y - a.y;
      const dz = p.state.z - a.z;
      if (dx * dx + dy * dy + dz * dz <= 484) {
        seen = true;
        break;
      }
    }
    if (!seen) {
      match.mode?.onActorRetired?.(match, a);
      releaseActor(horde, a);
    }
  }
  // Bloater spore clouds: one global 4 Hz hazard clock, 2 damage per tick of exposure.
  if (match.tick % 15 === 0) {
    // One exposure tick per survivor however many clouds overlap them.
    const exposed = new Set();
    for (const c of horde.clouds) {
      if (match.time >= c.until) continue;
      for (const p of match.players.values()) {
        if (p.room.isBot || !p.hasEntity || !p.state.alive || exposed.has(p.id)) continue;
        const s = p.state;
        const dx = s.x - c.x;
        const dy = s.y - c.y;
        const dz = s.z - c.z;
        if (dx * dx + dy * dy + dz * dz <= 12.25) {
          exposed.add(p.id);
          horde.pendingHits.push({ victimId: p.id, amount: 2, sx: c.x, sy: c.y + 1, sz: c.z, knock: false });
        }
      }
    }
    horde.clouds = horde.clouds.filter((c) => match.time < c.until);
  }
  stepRockets(match);
  recordActors(match);
}

function recordActors(match) {
  const horde = match.horde;
  horde.head = (horde.head + 1) % ACTOR_FRAMES;
  if (horde.frameSize < ACTOR_FRAMES) horde.frameSize++;
  const f = horde.frames[horde.head];
  f.time = match.time;
  let n = 0;
  for (const a of horde.actors) {
    if (!a.active || n >= ZOMBIE_CAP) continue;
    const k = n * 6;
    f.ids[n] = a.id;
    f.v[k] = a.x;
    f.v[k + 1] = a.y;
    f.v[k + 2] = a.z;
    f.v[k + 3] = a.yaw;
    f.v[k + 4] = a.scale;
    f.v[k + 5] = a.kind === 'bloater' ? 0.5 / 0.35 : 1;
    f.alive[n] = a.alive ? 1 : 0;
    n++;
  }
  f.count = n;
}

/**
 * An actor's pose at `time` for lag compensation. Interpolates between matching
 * ids only; never across a spawn/death/reuse (returns the older frame's pose at
 * the boundary, and false before the actor existed).
 */
export function sampleActor(horde, id, time, out) {
  if (!horde || horde.frameSize === 0) return false;
  // Outside the actor's life there is no pose to sample (frames are a ring; the pooled
  // slot's current life span is the bound).
  const life = horde.life?.get(id);
  if (life && (time < life.spawn || (life.death > 0 && time > life.death))) return false;
  let newer = null;
  for (let k = 0; k < horde.frameSize; k++) {
    const f = horde.frames[(horde.head - k + ACTOR_FRAMES) % ACTOR_FRAMES];
    if (f.time <= time || k === horde.frameSize - 1) {
      const slotOf = (fr) => {
        for (let i = 0; i < fr.count; i++) if (fr.ids[i] === id) return i;
        return -1;
      };
      const i = slotOf(f);
      // Outside [spawn, death] there is no pose: before the spawn frame the actor did not
      // exist, and after its last living frame it is gone (M15 review).
      if (i < 0) return false;
      if (!newer || f.time >= time) {
        writeActor(f, i, f, i, 0, out);
        return out.alive;
      }
      const j = slotOf(newer);
      if (j < 0) return false; // died (or retired) between the frames: no pose past the last living one
      const span = newer.time - f.time;
      writeActor(f, i, newer, j, span > 0 ? (time - f.time) / span : 0, out);
      return out.alive;
    }
    newer = f;
  }
  return false;
}

function writeActor(a, i, b, j, t, out) {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  const p = i * 6;
  const q = j * 6;
  out.x = a.v[p] + (b.v[q] - a.v[p]) * u;
  out.y = a.v[p + 1] + (b.v[q + 1] - a.v[p + 1]) * u;
  out.z = a.v[p + 2] + (b.v[q + 2] - a.v[p + 2]) * u;
  out.yaw = lerpAngle(a.v[p + 3], b.v[q + 3], u);
  out.scale = a.v[p + 4];
  out.scaleX = a.v[p + 5];
  out.alive = a.alive[i] === 1 && b.alive[j] === 1;
  return out;
}

/**
 * Apply damage to an actor (called by combat). Settles death exactly once.
 * @returns {number} damage actually applied
 */
export function damageZombie(match, a, byId, amount, zone, cause) {
  const horde = match.horde;
  if (!horde || !a || !a.active || !a.alive || !(amount > 0) || !Number.isFinite(amount)) return 0;
  const applied = Math.min(amount, a.hp);
  a.hp -= applied;
  if (!horde.suppressCues) pushCue(horde, 'zhit', a.id, byId || 0, a.x, a.y + 1.2, a.z, Math.round(applied));
  if (a.hp > 0) return applied;
  // Death settles before effects.
  a.alive = false;
  a.flags = 0;
  a.windup = null;
  const headshot = zone === ZONE.HEAD;
  if (!horde.suppressCues) pushCue(horde, 'zkill', a.id, byId || 0, a.x, a.y + 1.2, a.z, headshot ? 1 : 0);
  if (a.kind === 'bloater' && !horde.suppressCloud) {
    if (horde.clouds.length >= 18) {
      let oldest = 0;
      for (let i = 1; i < horde.clouds.length; i++) if (horde.clouds[i].until < horde.clouds[oldest].until) oldest = i;
      horde.clouds.splice(oldest, 1);
    }
    horde.clouds.push({ id: horde.nextCloudId++, x: a.x, y: a.y, z: a.z, until: match.time + 4000 });
  }
  if (!horde.suppressCloudHold) horde.suppressCloud = false;
  match.mode?.onZombieKilled?.(match, a, byId || 0, zone, cause);
  releaseActor(horde, a);
  return applied;
}
