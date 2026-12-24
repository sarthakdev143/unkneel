// Authoritative events of a snapshot -> game state and bus events
// (CONTRACT 8.5, 8.6). State is always applied; bus events are skipped while
// `emit` is false (the app is still loading). The offline authority feeds the
// very same handler, so `?offline=1` produces exactly the events of a real match.

import { EV } from '../../../shared/events.js';
import { SNAPSHOT_EVERY, DT, PFLAG, ZONE, SCORE, RESPAWN_DELAY, MEDALS, HIT_KIND, medalIds } from '../../../shared/constants.js';
import { WEAPON_IDS, EQUIPMENT_IDS, EQUIPMENT, CAUSE_IDS, causeName } from '../../../shared/weapons.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { createShotEvent, fillRemoteShot } from '../../../shared/simEvents.js';
import { flashEffect } from '../../../shared/ballistics.js';
import { killMedals } from '../../../shared/medals.js';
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
export function createServerEvents(g, loadKillcam = () => import('./killcam.js')) {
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
  /** The killcam is on screen (7.5): the live world's presentation is held back. */
  const replay = () => !!g.killcam?.viewing();
  // The killcam (7.5): its chunk with the first online match; it records from then on.
  let disposed = false;
  const offMatchIncoming = g.events.on(EV.MATCH_INCOMING, () => {
    if (!g.offline && !g.killcamLoad) g.killcamLoad = loadKillcam().then((m) => {
      if (disposed) return undefined;
      return (g.killcam = m.createKillcam(g));
    }, (err) => {
      // A refused chunk after dispose says nothing: the page that asked is gone (CRITIQUE 24.3).
      if (!disposed) ctx.debug?.reportError('game.killcam', err);
    });
  });
  /** The live ammo boxes on the match, kept current the same way. */
  const ammoList = () => {
    const match = g.match;
    if (!match) return null;
    if (!Array.isArray(match.ammoDrops)) match.ammoDrops = [];
    return match.ammoDrops;
  };
  const rememberAmmo = (ev) => {
    const list = ammoList();
    if (!list) return;
    for (let i = 0; i < list.length; i++) if (list[i].id === ev.id) return;
    list.push({ id: ev.id, x: ev.x, y: ev.y, z: ev.z });
  };
  const forgetAmmo = (id) => {
    const list = g.match && g.match.ammoDrops;
    if (!Array.isArray(list)) return;
    const i = list.findIndex((b) => b.id === id);
    if (i >= 0) list.splice(i, 1);
  };
  const surfaceId = (index) => (index >= 0 ? getSurfaceByIndex(index)?.id || '' : '');
  // The bomb (Demolition, 6.10): where it is and what it is doing. The events below seed it
  // instantly, but every snapshot's bomb (protocol 32) and MatchInfo.bomb overwrite it wholesale
  // (applyBomb): the snapshot is the truth each tick, the events are only the early word.
  const bomb = { round: 0 };
  g.bomb = null;
  /**
   * The server's bomb (a snapshot's or MatchInfo's), copied into the one object the HUD reads.
   * Null (a mode with no bomb) leaves no objective for the map to draw.
   * @param {any} info @param {number} [round]
   */
  function applyBomb(info, round) {
    if (!info) {
      g.bomb = null;
      return;
    }
    Object.assign(bomb, info);
    bomb.state = info.state || 'idle';
    if (round !== undefined) bomb.round = round;
    g.bomb = bomb;
  }
  // Stronghold's rotating hill (6.11): MatchInfo.site (applySite) seeds it for a joiner, and
  // each `sitechange` event keeps it current - the warning ten seconds out and the switch
  // itself. The event carries indices into MapDef.hardpoints; the rects resolve from the
  // loaded map when it is here (the match is loading's business, the walk is the world's).
  const site = { id: '', name: '', min: [0, 0], max: [0, 0], index: -1, nextId: '', nextName: '', nextMin: [0, 0], nextMax: [0, 0], nextIndex: -1, rotatesAt: 0, inRelocation: false };
  g.site = site;
  const hillsOf = () => {
    const def = ctx.mapDef;
    if (def && Array.isArray(def.hardpoints) && def.hardpoints.length > 0) return def.hardpoints;
    return (def && def.sites) || null;
  };
  function siteFrom(hills, index, target, idKey, nameKey, minKey, maxKey) {
    const hill = hills && hills[index];
    if (!hill) return false;
    target[idKey] = hill.id;
    target[nameKey] = hill.name;
    target[minKey] = [hill.min[0], hill.min[1]];
    target[maxKey] = [hill.max[0], hill.max[1]];
    return true;
  }
  /**
   * The server's site (MatchInfo.site), copied into the one object the HUD reads.
   * Null (a mode with no hill) clears it.
   * @param {any} info
   */
  function applySite(info) {
    if (!info) {
      site.id = '';
      site.name = '';
      site.index = -1;
      site.nextId = '';
      site.nextName = '';
      site.nextIndex = -1;
      site.rotatesAt = 0;
      site.inRelocation = false;
      return;
    }
    site.id = info.id || '';
    site.name = info.name || '';
    if (Array.isArray(info.min)) site.min = [info.min[0], info.min[1]];
    if (Array.isArray(info.max)) site.max = [info.max[0], info.max[1]];
    site.index = Number.isInteger(info.index) ? info.index : -1;
    site.nextId = info.nextId || '';
    site.nextName = info.nextName || '';
    if (Array.isArray(info.nextMin)) site.nextMin = [info.nextMin[0], info.nextMin[1]];
    if (Array.isArray(info.nextMax)) site.nextMax = [info.nextMax[0], info.nextMax[1]];
    site.nextIndex = Number.isInteger(info.nextIndex) ? info.nextIndex : -1;
    site.rotatesAt = info.rotatesAt || 0;
    site.inRelocation = !!info.inRelocation;
  }
  // Teammate revive (6.4): who is down and when they bleed out, by player id. The `down` event
  // seeds it; `revived`, the victim's `kill` and their `spawn` clear it. The HUD reads it
  // (game.getDownState); the snapshot's PFLAG.DOWNED is the per-tick truth for the pose.
  const downs = {};
  g.downs = downs;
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
    // The bomb belongs to the round in play: a new round clears it, and the round's own `bombcarry`
    // (in the same frame) gives it its carrier again.
    const round = snap.round || 0;
    if (round !== bomb.round) {
      bomb.round = round;
      bomb.state = 'idle';
      bomb.carrierId = 0;
      bomb.endsAt = 0;
      bomb.plantMs = 0;
      bomb.defuseMs = 0;
      bomb.defuseBy = 0;
    }
    switch (ev.type) {
      case 'fire': {
        // While the killcam plays (7.5) the live world's shots, blasts and sounds are held back: the replay's are shown.
        if (ev.id === you || !emit || !ctx.world || replay()) return;
        const view = g.getRemoteView(ev.id);
        const delay = Math.max(0, SNAPSHOT_EVERY - 1 - (snap.tick - ev.tick)) * DT;
        fillRemoteShot(shot, ev, ctx.world, !!view && (view.flags & PFLAG.ADS) !== 0, delay);
        bus.emit(EV.REMOTE_FIRE, shot);
        if (g.isEnemy(ev.id)) nearMiss(ev);
        return;
      }
      case 'hit': {
        const cause = CAUSE_IDS[ev.cause] || 'world';
        const absorbed = !!ev.absorbed;
        // An absorbed hit (spawn protection) removed no health: feedback for the shooter only,
        // never a hit dealt/taken, blood, a flinch, a damage arc or a damage sound.
        if (!absorbed) {
          if (ev.attacker === you && ev.victim !== you) g.counters.hitsDealt += 1;
          if (ev.victim === you) {
            g.counters.hitsTaken += 1;
            if (firstPersonAlive() || ev.fatal) g.rig.feel.onDamage(ev.dmg, g.rig.sideOf(ev.sx, ev.sz), g.rig.frontOf(ev.sx, ev.sz));
          }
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
        const held = replay();
        if (!held && !absorbed) bus.emit(EV.HIT, pHit);
        // The local player's own hits after its death (its frag still in the air): held back too.
        if (ev.attacker === you && ev.victim !== you && !held) {
          pDealt.victimId = ev.victim;
          pDealt.damage = ev.dmg;
          pDealt.nominal = ev.nominal || 0;
          pDealt.zone = ev.zone;
          pDealt.headshot = ev.zone === ZONE.HEAD;
          pDealt.fatal = ev.fatal;
          pDealt.absorbed = absorbed;
          pDealt.x = ev.x;
          pDealt.y = ev.y;
          pDealt.z = ev.z;
          bus.emit(EV.HIT_DEALT, pDealt);
        }
        if (ev.victim === you && !absorbed) {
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
      case 'down': {
        downs[ev.id] = { by: ev.by, bleedEndsAt: ev.bleedEndsAt };
        emitCue('down', ev.id, 0, 0, 0);
        return;
      }
      case 'revived': {
        delete downs[ev.id];
        emitCue('revived', ev.by, 0, 0, 0);
        return;
      }
      case 'kill': {
        delete downs[ev.victim];
        const cause = CAUSE_IDS[ev.cause] || 'world';
        const local = ev.victim === you;
        // The pose timeline is 100 ms behind: the victim's view is dead from this moment on (CONTRACT 7.5).
        g.remotes.markDead(ev.victim);
        if (ev.killer === you && !local) {
          g.counters.kills += 1;
          if (ev.streak === 2) emitCue('double_kill', you, ev.x, ev.y, ev.z);
          else if (ev.streak === 3) emitCue('triple_kill', you, ev.x, ev.y, ev.z);
          else if (ev.streak === 4) emitCue('quad_kill', you, ev.x, ev.y, ev.z);
          else if (ev.streak >= 5) emitCue('rampage', you, ev.x, ev.y, ev.z);
        }
        if (local) {
          g.counters.deaths += 1;
          ctx.input?.resetSlots();
          g.localDead = true;
          g.deathInfo = {
            killerId: ev.killer, killerName: g.getPlayerName(ev.killer), cause, causeName: causeName(cause), headshot: ev.headshot,
            killerHp: ev.killerHp, respawnAt: ev.time + RESPAWN_DELAY * 1000,
          };
        }
        if (!emit) return;
        bus.emit(EV.KILL, {
          killerId: ev.killer, victimId: ev.victim, cause, headshot: ev.headshot, assists: ev.assists, distance: ev.dist, medals: ev.medals,
          streak: ev.streak, killerName: g.getPlayerName(ev.killer), victimName: g.getPlayerName(ev.victim),
          killerRelation: relation(ev.killer), victimRelation: relation(ev.victim),
        });
        bus.emit(EV.PLAYER_DIED, { playerId: ev.victim, local, killerId: ev.killer, cause, headshot: ev.headshot, x: ev.x, y: ev.y, z: ev.z, dx: ev.dx, dz: ev.dz });
        if (local) {
          const d = g.deathInfo;
          bus.emit(EV.LOCAL_DIED, { killerId: d.killerId, killerName: d.killerName, cause, headshot: d.headshot, killerHp: d.killerHp, respawnAt: d.respawnAt });
        }
        // The kill itself stays for the feed; its popup and medals (a kill scored after the death) are held back.
        if (replay()) return;
        if (ev.killer === you && !local) {
          const ids = medalIds(ev.medals);
          // The popup stacks (streaks), newest on top: the headshot's own points first, so the kill's line,
          // named, stands over its bonus ("+100 ELIMINATED NAME", then "+25 HEADSHOT" under it).
          const head = ev.headshot ? Math.min(SCORE.HEADSHOT, ev.score) : 0;
          if (head > 0) bus.emit(EV.SCORE_POPUP, { points: head, label: 'HEADSHOT', medals: [] });
          bus.emit(EV.SCORE_POPUP, { points: ev.score - head, label: 'KILL', medals: ids });
          // One sound for the one stamp: the kill's best medal is the one the HUD shows, so the
          // moment is heard once, not once per medal on the kill (the owner, 2026-12-07).
          const best = killMedals(ev.medals | 0, ev.streak | 0).best;
          // The life streak rides with it: audio drops the medal's sound to a bed where the
          // announcer's line speaks at this kill (the line is the loudest thing there).
          if (best) bus.emit(EV.MEDAL, { id: best, name: MEDAL_NAMES[best] || best.toUpperCase(), streak: ev.streak | 0 });
        }
        if (ev.assists.includes(you)) bus.emit(EV.SCORE_POPUP, { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
        return;
      }
      case 'spawn': {
        delete downs[ev.id];
        const local = ev.id === you;
        if (local) {
          const wasDead = g.localDead || !g.localSpawned;
          g.localDead = false;
          g.localSpawned = true;
          g.deathInfo = null;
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
        if (emit && !replay()) {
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
        if (emit && !replay()) bus.emit(EV.MELEE, { playerId: ev.id, local: ev.id === you, hit: ev.hit, x: ev.x, y: ev.y, z: ev.z, surface: surfaceId(ev.surface), victimId: ev.victim, kill: ev.kill === true, kind: ev.kind });
        return;
      case 'reload': {
        if (!emit || ev.id === you || replay()) return;
        const view = g.getRemoteView(ev.id);
        bus.emit(EV.REMOTE_RELOAD, { playerId: ev.id, weaponId: WEAPON_IDS[ev.w] || WEAPON_IDS[0], empty: ev.empty, shells: ev.shells, x: view ? view.x : 0, y: view ? view.y : 0, z: view ? view.z : 0 });
        return;
      }
      case 'bounce':
        // The bounces of the local player's own predicted grenade were presented when they were simulated.
        if (emit && !g.grenades.owns(ev.projId) && !replay()) {
          bus.emit(EV.PROJECTILE_BOUNCE, { projId: ev.projId, kind: EQUIPMENT_IDS[ev.kind] || 'frag', x: ev.x, y: ev.y, z: ev.z, speed: ev.speed, surface: surfaceId(ev.surface) });
        }
        return;
      // The bomb (Demolition, 6.10): its events keep the bomb's own state here. The HUD reads it
      // (game.getBombState); nothing else in the client has an opinion about it.
      case 'bombcarry':
        bomb.state = 'carried';
        bomb.carrierId = ev.by;
        bomb.plantMs = 0;
        return;
      case 'bombdrop':
        bomb.state = 'dropped';
        bomb.carrierId = 0;
        bomb.plantMs = 0;
        bomb.x = ev.x;
        bomb.y = ev.y;
        bomb.z = ev.z;
        return;
      case 'bombpickup':
        bomb.state = 'carried';
        bomb.carrierId = ev.by;
        bomb.plantMs = 0;
        return;
      case 'bombplant':
        // The plant is under way: the server keeps the bomb carried until it is planted, so the plant
        // is no state of its own here (its progress is the server's, and it stops on its own).
        return;
      case 'bombplanted':
        bomb.state = 'planted';
        bomb.carrierId = 0;
        bomb.plantMs = 0;
        bomb.defuseMs = 0;
        bomb.defuseBy = 0;
        bomb.x = ev.x;
        bomb.y = ev.y;
        bomb.z = ev.z;
        bomb.endsAt = ev.endsAt;
        emitCue('bomb_planted', ev.by || 0, ev.x, ev.y, ev.z);
        return;
      case 'bombdefuse':
        // The defuse is under way: the bomb stays planted until it is defused, so the defuse is no
        // state of its own here either. Its owner and progress arrive on the snapshot's bomb.
        if (bomb.defuseBy !== ev.by) bomb.defuseMs = 0;
        bomb.defuseBy = ev.by;
        emitCue('defusing', ev.by, bomb.x, bomb.y, bomb.z);
        return;
      case 'bombdefused':
        bomb.state = 'defused';
        bomb.carrierId = 0;
        bomb.defuseMs = 0;
        bomb.defuseBy = 0;
        emitCue('defused', ev.by || 0, bomb.x, bomb.y, bomb.z);
        return;
      case 'bombexplode':
        bomb.state = 'exploded';
        bomb.carrierId = 0;
        bomb.defuseMs = 0;
        bomb.defuseBy = 0;
        bomb.x = ev.x;
        bomb.y = ev.y;
        bomb.z = ev.z;
        return;
      // Stronghold's hill (6.11): the warning names the hill scoring now and the one it moves
      // to; the switch makes the next hill active. Rects resolve from the loaded map.
      case 'sitechange': {
        const hills = hillsOf();
        if (siteFrom(hills, ev.site, site, 'id', 'name', 'min', 'max')) site.index = ev.site;
        else site.index = ev.site;
        if (siteFrom(hills, ev.next, site, 'nextId', 'nextName', 'nextMin', 'nextMax')) site.nextIndex = ev.next;
        else site.nextIndex = ev.next;
        site.rotatesAt = ev.rotatesAt || 0;
        site.inRelocation = !!ev.warn;
        if (ev.warn) emitCue('new_hardpoint', 0, 0, 0, 0);
        return;
      }
      case 'ammo':
        rememberAmmo(ev);
        bus.emit(EV.AMMO_DROP, { action: 'spawn', id: ev.id, x: ev.x, y: ev.y, z: ev.z });
        return;
      case 'ammotake':
        forgetAmmo(ev.id);
        bus.emit(EV.AMMO_DROP, { action: 'take', id: ev.id });
        if (emit && ev.by === you) {
          bus.emit(EV.RESUPPLY, { local: true, slot: ev.slot, rounds: ev.rounds });
          bus.emit(EV.SCORE_POPUP, { points: 0, label: `+${ev.rounds} AMMO`, medals: [] });
        }
        return;
      case 'ammoend':
        forgetAmmo(ev.id);
        bus.emit(EV.AMMO_DROP, { action: 'end', id: ev.id });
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
      case 'bounty': {
        // MOST WANTED (6.4 "Bounty"): the holder changed; the state goes on while loading, the news only after.
        g.bounty = ev.id;
        if (!emit) return;
        const name = (id) => (id ? g.getPlayerName(id) : '');
        const rel = (id) => (id ? relation(id) : '');
        bus.emit(EV.BOUNTY, {
          playerId: ev.id, prevId: ev.prev, byId: ev.by, score: ev.score, local: ev.id !== 0 && ev.id === you,
          name: name(ev.id), prevName: name(ev.prev), byName: name(ev.by), relation: rel(ev.id), prevRelation: rel(ev.prev), byRelation: rel(ev.by),
        });
        if (ev.by === you && ev.score > 0) bus.emit(EV.SCORE_POPUP, { points: ev.score, label: 'Bounty', medals: [] });
        return;
      }
      case 'explode': {
        // First the grenade goes, then the blast is shown: no model keeps flying after its own explosion.
        g.grenades.onExplode(ev.projId);
        if (!emit || replay()) return;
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
      case 'propblown': {
        // The prop burnt out (CONTRACT 6.4 "Destructible props"): its solid no longer stops a bullet
        // (the same flag the server set, in this client's own world), and the blast goes up where it did.
        ctx.world?.hollowProp(ev.prop);
        if (!emit || replay()) return;
        const cam = g.rig.pose;
        const distance = cam.valid ? Math.hypot(ev.x - cam.x, ev.y - cam.y, ev.z - cam.z) : 0;
        if (cam.valid && g.local.hasEntity()) g.rig.feel.onExplosion('prop', distance);
        bus.emit(EV.EXPLOSION, { kind: 'prop', x: ev.x, y: ev.y, z: ev.z, ownerId: ev.by, distance });
        return;
      }
      default:
        // An event with nothing to show for it: the snapshot that carried it already holds its state.
        return;
    }
  }

  /** The snapshot's revive rows are the complete truth for the local team (PROTOCOL 39). */
  function applyRevives(rows) {
    const seen = new Set();
    for (const r of rows || []) {
      seen.add(r.id);
      downs[r.id] = { by: r.by, bleedEndsAt: r.bleedEndsAt, reviveBy: r.reviveBy, reviveMs: r.reviveMs, blocked: !!r.blocked };
    }
    for (const id of Object.keys(downs)) if (!seen.has(Number(id))) delete downs[id];
  }

  /** Stronghold control (protocol 39): merged into the site the marker and HUD already read. */
  function applyControl(c) {
    if (!g.site || !g.site.id) return;
    const prevHolder = g.site.holder || 0;
    const prevContested = !!g.site.contested;
    g.site.holder = c ? c.holder || 0 : 0;
    g.site.contested = !!c?.contested;
    const mine = (g.you && g.getTeamOf?.(g.you)) || 0;
    if (g.site.holder && g.site.holder === mine && prevHolder !== mine) emitCue('zone_secured', 0, g.site.x || 0, g.site.y || 0, g.site.z || 0);
    if (g.site.contested && !prevContested) emitCue('zone_contested', 0, g.site.x || 0, g.site.y || 0, g.site.z || 0);
  }

  const _cueSeen = new Map();
  function emitCue(id, by, x, y, z) {
    const key = `${id}:${by}`;
    const now = g.now?.() || 0;
    const last = _cueSeen.get(key) || -Infinity;
    if (now - last < 250) return;
    _cueSeen.set(key, now);
    g.events.emit(EV.ACTION_CUE, { id, by: by || 0, x: x || 0, y: y || 0, z: z || 0 });
  }

  let lastCueId = 0;
  /** The snapshot's zombies block (protocol 40): stored whole; cues emit once, in id order. */
  function applyZombies(state, emit = true) {
    g.zombiesState = state || null;
    if (!state) {
      lastCueId = 0;
      return;
    }
    for (const cue of state.cues || []) {
      if (cue.id <= lastCueId) continue;
      lastCueId = cue.id;
      if (emit) g.events.emit(EV.ZOMBIE_CUE, cue);
    }
  }

  return { handle, applyBomb, applySite, applyRevives, applyControl, emitCue, applyZombies, dispose() { disposed = true; offMatchIncoming(); } };
}
