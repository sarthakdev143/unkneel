// Authoritative events of a snapshot -> game state and bus events
// (CONTRACT 8.5, 8.6). State is always applied; bus events are skipped while
// `emit` is false (the app is still loading). The offline authority feeds the
// very same handler, so `?offline=1` produces exactly the events of a real match.

import { EV } from '../../../shared/events.js';
import { SNAPSHOT_EVERY, DT, PFLAG, ZONE, SCORE, RESPAWN_DELAY, MEDALS, HIT_KIND, medalIds } from '../../../shared/constants.js';
import { WEAPON_IDS, EQUIPMENT_IDS, EQUIPMENT, CAUSE_IDS, causeName } from '../../../shared/weapons.js';
import { gunGameWeapon } from '../../../shared/gungame.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { createShotEvent, fillRemoteShot } from '../../../shared/simEvents.js';
import { flashEffect } from '../../../shared/ballistics.js';
import { distPointSegment, dirFromAngles } from '../../../shared/math.js';

/** An enemy pellet passing closer than this to the camera is a near miss. */
export const NEAR_MISS_RADIUS = 2.5;
const MEDAL_NAMES = Object.fromEntries(MEDALS.map((m) => [m.id, m.name]));

/**
 * The pellet of a shot that passed closest to a point without ending there.
 * @param {import('../../../shared/types.js').ShotEvent} shot
 * @param {number} cx @param {number} cy @param {number} cz the camera
 * @param {{index:number, distance:number, x:number, y:number, z:number}} out filled when a pellet qualifies
 * @returns {boolean}
 */
export function findNearMiss(shot, cx, cy, cz, out) {
  let best = NEAR_MISS_RADIUS;
  let index = -1;
  for (let i = 0; i < shot.pelletCount; i++) {
    const p = shot.pellets[i];
    const ex = p.ex - cx;
    const ey = p.ey - cy;
    const ez = p.ez - cz;
    if (ex * ex + ey * ey + ez * ez < NEAR_MISS_RADIUS * NEAR_MISS_RADIUS) continue; // it ended here: that is a hit, not a miss
    const d = distPointSegment(cx, cy, cz, shot.ox, shot.oy, shot.oz, p.ex, p.ey, p.ez);
    if (d < best) {
      best = d;
      index = i;
    }
  }
  if (index < 0) return false;
  const p = shot.pellets[index];
  // Closest point of that pellet's path to the camera.
  const t = Math.max(0, (cx - shot.ox) * p.dx + (cy - shot.oy) * p.dy + (cz - shot.oz) * p.dz);
  out.index = index;
  out.distance = best;
  out.x = shot.ox + p.dx * t;
  out.y = shot.oy + p.dy * t;
  out.z = shot.oz + p.dz * t;
  return true;
}

/** @param {any} g shared game state */
export function createServerEvents(g) {
  const ctx = g.ctx;
  const shot = createShotEvent();
  const flash = { intensity: 0, duration: 0 };
  const dir = { x: 0, y: 0, z: -1 };
  const miss = { index: 0, distance: 0, x: 0, y: 0, z: 0 };
  // Payloads of the hot events are reused (CONTRACT 2.5: consumers copy what they keep).
  const pHit = { victimId: 0, attackerId: 0, damage: 0, zone: 0, x: 0, y: 0, z: 0, fatal: false, cause: '', victimHp: 0, sx: 0, sy: 0, sz: 0, victimLocal: false, attackerLocal: false };
  const pDealt = { victimId: 0, damage: 0, zone: 0, headshot: false, fatal: false, x: 0, y: 0, z: 0 };
  const pDamaged = { attackerId: 0, damage: 0, health: 0, cause: '', zone: 0, sx: 0, sy: 0, sz: 0 };
  const pMiss = { x: 0, y: 0, z: 0, distance: 0, weaponId: '', shooterId: 0, ix: 0, iy: 0, iz: 0, impact: false };
  const relation = (id) => (id === g.you ? 'self' : g.isEnemy(id) ? 'hostile' : 'friendly');
  /** RISE: victim id -> bleed, from a `finish` until the `kill` right behind it (one killfeed line). */
  const finishes = new Map();
  /** The live tag list on the match. Tag events keep it current, including while loading. */
  const tagList = () => {
    const match = g.match;
    if (!match) return null;
    if (!Array.isArray(match.tags)) match.tags = [];
    return match.tags;
  };
  const rememberTag = (ev) => {
    const list = tagList();
    if (!list) return;
    for (let i = 0; i < list.length; i++) if (list[i].id === ev.id) return;
    list.push({ id: ev.id, x: ev.x, y: ev.y, z: ev.z, team: ev.team });
  };
  const forgetTag = (id) => {
    const list = g.match && g.match.tags;
    if (!Array.isArray(list)) return;
    const i = list.findIndex((t) => t.id === id);
    if (i >= 0) list.splice(i, 1);
  };
  const surfaceId = (index) => (index >= 0 ? getSurfaceByIndex(index)?.id || '' : '');
  const firstPersonAlive = () => g.local.hasEntity() && g.local.cur.alive && g.rig.getMode() === 'first';

  function nearMiss(ev) {
    const cam = g.rig.pose;
    if (!cam.valid || !findNearMiss(shot, cam.x, cam.y, cam.z, miss)) return;
    const p = shot.pellets[miss.index];
    if (firstPersonAlive()) g.rig.feel.onNearMiss(miss.distance, g.rig.sideOf(miss.x, miss.z) >= 0 ? 1 : -1);
    pMiss.x = miss.x;
    pMiss.y = miss.y;
    pMiss.z = miss.z;
    pMiss.distance = miss.distance;
    pMiss.weaponId = shot.weaponId;
    pMiss.shooterId = ev.id;
    pMiss.ix = p.ex;
    pMiss.iy = p.ey;
    pMiss.iz = p.ez;
    pMiss.impact = p.hit === HIT_KIND.WORLD;
    g.events.emit(EV.NEAR_MISS, pMiss);
  }

  /**
   * @param {any} ev decoded GameEvent (with `tick` and `time`)
   * @param {{tick:number, time:number}} snap the snapshot that carried it
   * @param {boolean} emit false while the app is loading
   */
  function handle(ev, snap, emit) {
    const you = g.you;
    const bus = g.events;
    switch (ev.type) {
      case 'fire': {
        if (ev.id === you || !emit || !ctx.world) return;
        const view = g.getRemoteView(ev.id);
        const delay = Math.max(0, SNAPSHOT_EVERY - 1 - (snap.tick - ev.tick)) * DT;
        fillRemoteShot(shot, ev, ctx.world, !!view && (view.flags & PFLAG.ADS) !== 0, delay);
        bus.emit(EV.REMOTE_FIRE, shot);
        if (g.isEnemy(ev.id)) nearMiss(ev);
        return;
      }
      case 'hit': {
        const cause = CAUSE_IDS[ev.cause] || 'world';
        if (ev.attacker === you && ev.victim !== you) g.counters.hitsDealt += 1;
        if (ev.victim === you) {
          g.counters.hitsTaken += 1;
          if (firstPersonAlive() || ev.fatal) g.rig.feel.onDamage(ev.dmg, g.rig.sideOf(ev.sx, ev.sz), g.rig.frontOf(ev.sx, ev.sz));
        }
        if (!emit) return;
        pHit.victimId = ev.victim;
        pHit.attackerId = ev.attacker;
        pHit.damage = ev.dmg;
        pHit.zone = ev.zone;
        pHit.x = ev.x;
        pHit.y = ev.y;
        pHit.z = ev.z;
        pHit.fatal = ev.fatal;
        pHit.cause = cause;
        pHit.victimHp = ev.hp;
        pHit.sx = ev.sx;
        pHit.sy = ev.sy;
        pHit.sz = ev.sz;
        pHit.victimLocal = ev.victim === you;
        pHit.attackerLocal = ev.attacker === you;
        bus.emit(EV.HIT, pHit);
        if (ev.attacker === you && ev.victim !== you) {
          pDealt.victimId = ev.victim;
          pDealt.damage = ev.dmg;
          pDealt.zone = ev.zone;
          pDealt.headshot = ev.zone === ZONE.HEAD;
          pDealt.fatal = ev.fatal;
          pDealt.x = ev.x;
          pDealt.y = ev.y;
          pDealt.z = ev.z;
          bus.emit(EV.HIT_DEALT, pDealt);
        }
        if (ev.victim === you) {
          pDamaged.attackerId = ev.attacker;
          pDamaged.damage = ev.dmg;
          pDamaged.health = ev.hp;
          pDamaged.cause = cause;
          pDamaged.zone = ev.zone;
          pDamaged.sx = ev.sx;
          pDamaged.sy = ev.sy;
          pDamaged.sz = ev.sz;
          bus.emit(EV.LOCAL_DAMAGED, pDamaged);
        }
        return;
      }
      case 'kill': {
        const cause = CAUSE_IDS[ev.cause] || 'world';
        const local = ev.victim === you;
        // The pose timeline is 100 ms behind: the victim's view is dead from this moment on (CONTRACT 7.5).
        g.remotes.markDead(ev.victim);
        if (ev.killer === you && !local) g.counters.kills += 1;
        if (local) {
          g.counters.deaths += 1;
          ctx.input?.resetSlots();
          g.localDead = true;
          g.deathInfo = {
            killerId: ev.killer, killerName: g.getPlayerName(ev.killer), cause, causeName: causeName(cause), headshot: ev.headshot,
            killerHp: ev.killerHp, respawnAt: ev.time + RESPAWN_DELAY * 1000,
          };
        }
        if (local) g.downInfo = null;
        const finished = finishes.has(ev.victim);
        const bleed = finished && finishes.get(ev.victim) === true;
        finishes.delete(ev.victim);
        if (!emit) return;
        bus.emit(EV.KILL, {
          killerId: ev.killer, victimId: ev.victim, cause, headshot: ev.headshot, assists: ev.assists, distance: ev.dist, medals: ev.medals,
          streak: ev.streak, killerName: g.getPlayerName(ev.killer), victimName: g.getPlayerName(ev.victim),
          killerRelation: relation(ev.killer), victimRelation: relation(ev.victim), finished, bleed,
        });
        bus.emit(EV.PLAYER_DIED, { playerId: ev.victim, local, killerId: ev.killer, cause, headshot: ev.headshot, x: ev.x, y: ev.y, z: ev.z, dx: ev.dx, dz: ev.dz });
        if (local) {
          const d = g.deathInfo;
          bus.emit(EV.LOCAL_DIED, { killerId: d.killerId, killerName: d.killerName, cause, headshot: d.headshot, killerHp: d.killerHp, respawnAt: d.respawnAt });
        }
        if (ev.killer === you && !local) {
          const ids = medalIds(ev.medals);
          bus.emit(EV.SCORE_POPUP, { points: ev.score, label: ev.headshot ? 'HEADSHOT' : finished ? 'FINISH' : 'KILL', medals: ids });
          for (const id of ids) bus.emit(EV.MEDAL, { id, name: MEDAL_NAMES[id] || id.toUpperCase() });
        }
        if (ev.assists.includes(you)) bus.emit(EV.SCORE_POPUP, { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
        return;
      }
      case 'down': {
        // RISE: lethal damage dropped a player to its knees (6.4). Its pose follows PFLAG.DOWNED.
        const local = ev.id === you;
        if (local) {
          g.downInfo = { at: ev.time, until: ev.time + ev.ms, byId: ev.by, byName: g.getPlayerName(ev.by) };
          // The sidearm is in the hands: the primary is what comes back up after a rise.
          ctx.input?.resetSlots();
        }
        if (!emit) return;
        const at = local ? g.local.view : g.getRemoteView(ev.id);
        bus.emit(EV.PLAYER_DOWNED, {
          playerId: ev.id, local, byId: ev.by, cause: CAUSE_IDS[ev.cause] || 'world', until: ev.time + ev.ms, ms: ev.ms,
          x: at ? at.x : 0, y: at ? at.y - (local ? 1 : 0) : 0, z: at ? at.z : 0,
          name: g.getPlayerName(ev.id), byName: g.getPlayerName(ev.by), relation: relation(ev.id), byRelation: relation(ev.by),
        });
        if (ev.by === you && !local) bus.emit(EV.SCORE_POPUP, { points: 0, label: 'DROPPED', medals: [] });
        return;
      }
      case 'finish':
        // The `kill` right behind it carries the elimination; this only says how it came about.
        finishes.set(ev.id, ev.bleed === true);
        return;
      case 'rise': {
        const local = ev.id === you;
        if (local) {
          g.downInfo = null;
          // On the feet with the primary in the hands (the server drew it): a slot pressed on the knees is forgotten.
          ctx.input?.resetSlots();
        }
        if (!emit) return;
        bus.emit(EV.PLAYER_ROSE, { playerId: ev.id, local, byId: ev.by, hp: ev.hp, name: g.getPlayerName(ev.id), relation: relation(ev.id) });
        return;
      }
      case 'spawn': {
        const local = ev.id === you;
        if (local) {
          const wasDead = g.localDead || !g.localSpawned;
          g.localDead = false;
          g.localSpawned = true;
          g.deathInfo = null;
          g.downInfo = null;
          ctx.input?.resetSlots();
          // A spawn of a living player is a pre-round re-equip: the view stays put.
          if (wasDead) g.local.setAngles(ev.yaw, 0);
        } else {
          g.remotes.markSpawn(ev.id, snap.time, ev.x, ev.y, ev.z);
        }
        if (!emit) return;
        const primary = WEAPON_IDS[ev.w0] || WEAPON_IDS[0];
        const secondary = WEAPON_IDS[ev.w1] || WEAPON_IDS[0];
        const tactical = EQUIPMENT_IDS[ev.tac] || 'flash';
        bus.emit(EV.PLAYER_SPAWNED, { playerId: ev.id, local, x: ev.x, y: ev.y, z: ev.z, yaw: ev.yaw, primary, secondary, tactical });
        if (local) bus.emit(EV.LOCAL_SPAWNED, { x: ev.x, y: ev.y, z: ev.z, yaw: ev.yaw, loadout: { primary, secondary, tactical } });
        return;
      }
      case 'throw': {
        const local = ev.id === you;
        g.grenades.onThrow(ev, local);
        if (emit) {
          bus.emit(EV.THROW, {
            playerId: ev.id, local, kind: EQUIPMENT_IDS[ev.kind] || 'frag', projId: ev.projId,
            x: ev.x, y: ev.y, z: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz, fuse: ev.fuse,
          });
        }
        return;
      }
      case 'melee':
        // The local player's blade met something (a body or the world): the view takes the blow,
        // unless the strike's own guess already gave it (meleeFeel.js).
        if (ev.id === you) g.melee.onConfirmed({ local: true, hit: ev.hit, kind: ev.kind });
        if (emit) bus.emit(EV.MELEE, { playerId: ev.id, local: ev.id === you, hit: ev.hit, x: ev.x, y: ev.y, z: ev.z, surface: surfaceId(ev.surface), victimId: ev.victim, kill: ev.kill === true, kind: ev.kind });
        return;
      case 'reload': {
        if (!emit || ev.id === you) return;
        const view = g.getRemoteView(ev.id);
        bus.emit(EV.REMOTE_RELOAD, { playerId: ev.id, weaponId: WEAPON_IDS[ev.w] || WEAPON_IDS[0], empty: ev.empty, x: view ? view.x : 0, y: view ? view.y : 0, z: view ? view.z : 0 });
        return;
      }
      case 'bounce':
        // The bounces of the local player's own predicted grenade were presented when they were simulated.
        if (emit && !g.grenades.owns(ev.projId)) {
          bus.emit(EV.PROJECTILE_BOUNCE, { projId: ev.projId, kind: EQUIPMENT_IDS[ev.kind] || 'frag', x: ev.x, y: ev.y, z: ev.z, speed: ev.speed, surface: surfaceId(ev.surface) });
        }
        return;
      case 'rung': {
        if (!emit) return;
        bus.emit(EV.GUN_RUNG, { playerId: ev.id, rung: ev.rung, up: ev.up === true, weaponId: gunGameWeapon(ev.rung) });
        return;
      }
      case 'tag':
        rememberTag(ev);
        bus.emit(EV.DOG_TAG, { action: 'spawn', id: ev.id, x: ev.x, y: ev.y, z: ev.z, team: ev.team });
        return;
      case 'tagtake':
        forgetTag(ev.id);
        bus.emit(EV.DOG_TAG, { action: 'take', id: ev.id, by: ev.by, confirm: ev.confirm === true });
        if (emit && ev.by === you) {
          bus.emit(EV.SCORE_POPUP, {
            points: ev.confirm === true ? SCORE.CONFIRM : SCORE.DENY,
            label: ev.confirm === true ? 'KILL CONFIRMED' : 'KILL DENIED',
            medals: [],
          });
        }
        return;
      case 'tagend':
        forgetTag(ev.id);
        bus.emit(EV.DOG_TAG, { action: 'end', id: ev.id });
        return;
      case 'announce': {
        if (!emit) return;
        let rel = 'neutral';
        if (ev.id) rel = ev.id === you || !g.isEnemy(ev.id) ? 'friendly' : 'hostile';
        else if (ev.team) rel = ev.team === g.getTeamOf(you) ? 'friendly' : 'hostile';
        bus.emit(EV.ANNOUNCE, { code: ev.code, team: ev.team, id: ev.id, relation: rel });
        return;
      }
      case 'streak': {
        if (ev.sweepUntil <= 0) return;
        const friendly = ev.id === you || (ev.team !== 0 && ev.team === g.getTeamOf(you));
        g.sweeps.push({ team: ev.team, id: ev.id, until: ev.sweepUntil });
        if (emit) bus.emit(EV.SWEEP, { playerId: ev.id, team: ev.team, until: ev.sweepUntil, friendly });
        return;
      }
      case 'explode': {
        // First the grenade goes, then the blast is shown: no model keeps flying after its own explosion.
        g.grenades.onExplode(ev.projId);
        if (!emit) return;
        const kind = EQUIPMENT_IDS[ev.kind] || 'frag';
        const cam = g.rig.pose;
        const distance = cam.valid ? Math.hypot(ev.x - cam.x, ev.y - cam.y, ev.z - cam.z) : 0;
        if (cam.valid && g.local.hasEntity()) g.rig.feel.onExplosion(kind, distance);
        bus.emit(EV.EXPLOSION, { kind, x: ev.x, y: ev.y, z: ev.z, ownerId: ev.owner, projId: ev.projId, distance });
        const view = g.local.view;
        if (kind === 'flash' && view.active && view.alive && ctx.world) {
          const vx = ev.x - view.x;
          const vy = ev.y - view.y;
          const vz = ev.z - view.z;
          const dist = Math.hypot(vx, vy, vz) || 1e-4;
          dirFromAngles(dir, view.yaw, view.pitch);
          const facing = (vx * dir.x + vy * dir.y + vz * dir.z) / dist;
          flashEffect(flash, EQUIPMENT.flash, dist, facing, ctx.world.lineOfSight(view.x, view.y, view.z, ev.x, ev.y, ev.z));
          if (flash.intensity > 0) bus.emit(EV.FLASHED, { intensity: flash.intensity, duration: flash.duration });
        }
        return;
      }
      default:
    }
  }

  return { handle };
}
