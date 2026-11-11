// Every grenade drawn this frame (CONTRACT 9.3 "Grenades in getProjectiles()").
//
// - Other players' grenades are interpolated from the snapshots around the
//   render time and dropped the moment their `explode` event is drained.
// - The local player's own grenade is simulated here with stepProjectile from
//   the predicted throw, on the tick the throw happens, so it leaves the hand
//   with the animation instead of a round trip later. It carries a negative id
//   until the server's `throw` event confirms it, then the server's projId
//   (whose snapshot entry is ignored from then on).
// - `?offline=1` runs its authoritative grenades through the same simulation
//   list (see offline.js).

import { EV } from '../../../shared/events.js';
import { DT } from '../../../shared/constants.js';
import { lerp, clamp } from '../../../shared/math.js';
import { EQUIPMENT_IDS } from '../../../shared/weapons.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { createProjectile, launchProjectile, createProjectileOut, stepProjectile } from '../../../shared/sim/projectiles.js';

/** A predicted grenade waits this long (plus the ping) for its `throw`, and for its `explode`. */
const CONFIRM_MS = 500;
const REMEMBER = 64;

function findById(list, id) {
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

function remember(set, id) {
  set.add(id);
  if (set.size > REMEMBER) set.delete(set.values().next().value);
}

/** @param {any} g shared game state */
export function createGrenades(g) {
  /** Simulated grenades: `{ p, px, py, pz, bornAt, confirmed, endedAt, authority }`. */
  const sims = [];
  const simPool = [];
  /** @type {Array<{id:number, kind:string, x:number, y:number, z:number, vx:number, vy:number, vz:number, owner:number}>} */
  const views = [];
  const viewPool = [];
  const exploded = new Set();
  /** Server projIds that are (or were) simulated here: their snapshot entries and bounce events are skipped. */
  const own = new Set();
  /** projId -> where and when a remote grenade left the hand (its first segment has no older snapshot). */
  const launches = new Map();
  const out = createProjectileOut();
  const bounce = { projId: 0, kind: 'frag', x: 0, y: 0, z: 0, speed: 0, surface: '' };
  let nextTemp = -1;
  const stats = { predicted: 0, confirmed: 0, rejected: 0 };

  const ping = () => g.ctx.net?.getPing?.() || 0;

  function addSim(action, ownerId, id, now, authority) {
    const s = simPool.pop() || { p: createProjectile(), px: 0, py: 0, pz: 0, bornAt: 0, confirmed: false, endedAt: 0, authority: false };
    launchProjectile(s.p, id, ownerId, action);
    s.px = s.p.x;
    s.py = s.p.y;
    s.pz = s.p.z;
    s.bornAt = now;
    s.confirmed = authority;
    s.endedAt = 0;
    s.authority = authority;
    sims.push(s);
    return s;
  }

  function removeSim(index) {
    simPool.push(sims[index]);
    sims.splice(index, 1);
  }

  function reset() {
    while (sims.length > 0) simPool.push(sims.pop());
    views.length = 0;
    exploded.clear();
    own.clear();
    launches.clear();
  }

  /** The local sim threw: start the predicted grenade (temporary negative id). */
  function launchPredicted(action, ownerId, now) {
    stats.predicted += 1;
    return addSim(action, ownerId, nextTemp--, now, false).p;
  }

  /** Offline authority: this grenade IS the real one. */
  function launchAuthority(action, ownerId, id, now) {
    return addSim(action, ownerId, id, now, true).p;
  }

  /**
   * One fixed tick for every simulated grenade.
   * @param {import('../../../shared/sim/world.js').CollisionWorld} world
   * @param {number} now client ms
   * @param {{bounce(p: any, out: any): void, explode(p: any): void}|null} authority handlers of the offline authority
   */
  function step(world, now, authority) {
    for (let i = sims.length - 1; i >= 0; i--) {
      const s = sims[i];
      const p = s.p;
      s.px = p.x;
      s.py = p.y;
      s.pz = p.z;
      if (s.endedAt > 0) {
        // The local fuse is over: hold the grenade where it is until the server's explosion arrives.
        if (now - s.endedAt > CONFIRM_MS + ping()) {
          own.delete(p.id); // no explosion came: whatever the server still flies is drawn from the snapshots again
          removeSim(i);
        }
        continue;
      }
      if (!s.confirmed && now - s.bornAt > CONFIRM_MS + ping()) {
        stats.rejected += 1;
        removeSim(i); // the server never threw it
        continue;
      }
      stepProjectile(p, world, DT, out);
      if (out.bounced) {
        if (s.authority) {
          authority?.bounce(p, out);
        } else {
          // Predicted clink, in step with the picture; the server's own bounce event for this grenade is skipped.
          bounce.projId = p.id;
          bounce.kind = p.kind;
          bounce.x = out.x;
          bounce.y = out.y;
          bounce.z = out.z;
          bounce.speed = out.speed;
          bounce.surface = getSurfaceByIndex(out.surface)?.id || '';
          g.emit(EV.PROJECTILE_BOUNCE, bounce);
        }
      }
      if (out.exploded) {
        if (s.authority) {
          removeSim(i);
          authority?.explode(p);
        } else {
          s.endedAt = now;
        }
      } else if (out.lost || !p.alive) {
        removeSim(i);
      }
    }
  }

  /** A `throw` event was drained. */
  function onThrow(ev, local) {
    if (local) {
      for (let i = 0; i < sims.length; i++) {
        const s = sims[i];
        if (s.authority || s.confirmed || s.p.kindIndex !== ev.kind) continue;
        s.confirmed = true;
        s.p.id = ev.projId;
        own.add(ev.projId);
        if (own.size > REMEMBER) own.delete(own.values().next().value);
        stats.confirmed += 1;
        return;
      }
      return;
    }
    launches.set(ev.projId, { x: ev.x, y: ev.y, z: ev.z, time: ev.time });
    if (launches.size > REMEMBER) launches.delete(launches.keys().next().value);
  }

  /** An `explode` event was drained: that grenade is gone, whatever any snapshot still says. */
  function onExplode(projId) {
    remember(exploded, projId);
    launches.delete(projId);
    for (let i = sims.length - 1; i >= 0; i--) if (sims[i].p.id === projId && !sims[i].authority) removeSim(i);
  }

  function pushView(id, kind, owner) {
    const v = viewPool[views.length] || (viewPool[views.length] = { id: 0, kind: 'frag', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, owner: 0 });
    v.id = id;
    v.kind = kind;
    v.owner = owner;
    views.push(v);
    return v;
  }

  /**
   * Build the list for this frame.
   * @param {{a: any, b: any, t: number, renderTime: number}} bracket from the interpolation buffer
   * @param {number} alpha position inside the current fixed step
   */
  function update(bracket, alpha) {
    views.length = 0;
    const a = bracket.a;
    const b = bracket.b;
    const src = b || a;
    if (src) {
      for (let i = 0; i < src.projectiles.length; i++) {
        const p1 = src.projectiles[i];
        if (exploded.has(p1.id) || own.has(p1.id)) continue;
        let p0 = b ? findById(a.projectiles, p1.id) : null;
        let t0 = b ? a.time : 0;
        if (b && !p0) {
          // Thrown between the two snapshots: its first segment starts at the launch point.
          const launch = launches.get(p1.id);
          if (launch && launch.time < b.time) {
            if (bracket.renderTime < launch.time) continue;
            p0 = launch;
            t0 = launch.time;
          }
        }
        const v = pushView(p1.id, EQUIPMENT_IDS[p1.kind] || EQUIPMENT_IDS[0], p1.owner);
        const dtMs = p0 ? b.time - t0 : 0;
        if (p0 && dtMs > 0) {
          const t = clamp((bracket.renderTime - t0) / dtMs, 0, 1);
          v.x = lerp(p0.x, p1.x, t);
          v.y = lerp(p0.y, p1.y, t);
          v.z = lerp(p0.z, p1.z, t);
          v.vx = ((p1.x - p0.x) * 1000) / dtMs;
          v.vy = ((p1.y - p0.y) * 1000) / dtMs;
          v.vz = ((p1.z - p0.z) * 1000) / dtMs;
        } else {
          v.x = p1.x;
          v.y = p1.y;
          v.z = p1.z;
          v.vx = v.vy = v.vz = 0;
        }
      }
    }
    for (let i = 0; i < sims.length; i++) {
      const s = sims[i];
      const p = s.p;
      const v = pushView(p.id, p.kind, p.owner);
      const still = s.endedAt > 0;
      v.x = still ? p.x : lerp(s.px, p.x, alpha);
      v.y = still ? p.y : lerp(s.py, p.y, alpha);
      v.z = still ? p.z : lerp(s.pz, p.z, alpha);
      v.vx = still ? 0 : p.vx;
      v.vy = still ? 0 : p.vy;
      v.vz = still ? 0 : p.vz;
    }
    return views;
  }

  return {
    views,
    stats,
    reset,
    launchPredicted,
    launchAuthority,
    step,
    onThrow,
    onExplode,
    update,
    /** True for a server projId simulated on this client (its bounce events were already presented). */
    owns: (projId) => own.has(projId),
    count: () => sims.length,
  };
}
