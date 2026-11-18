// The server side of the bot contract (CONTRACT 6.5 / 6.6): the BotMatchApi a
// brain sees the match through, the hearing queues behind `heard()`, and the
// idle substitute a missing or broken brain is replaced with. The brains
// themselves live in server/bots and are never imported here (rule I3).

import { RAY, ZONE } from '../shared/constants.js';
import { segmentBlockedBySmoke } from '../shared/ballistics.js';
import { getEyePos, zoneCenter } from '../shared/pose.js';
import { heldWeaponId } from '../shared/playerState.js';

/** What a brain that has nothing to say returns. */
export const IDLE_INPUT = Object.freeze({ buttons: 0, yaw: 0, pitch: 0, slot: 0 });
/** Stands still: used when the bots module is missing or a brain has thrown. */
export const IDLE_BRAIN = Object.freeze({ think: () => IDLE_INPUT, onEvent() {}, dispose() {} });

/** Sounds a bot can have waiting; beyond this the oldest is overwritten. */
const HEARD_MAX = 24;
const NO_SOUNDS = Object.freeze([]);
const _eye = { x: 0, y: 0, z: 0 };
const _aimPt = { x: 0, y: 0, z: 0 };

function createSound() {
  return { kind: 'gunfire', x: 0, y: 0, z: 0, sourceId: 0, team: 0, time: 0, loudness: 0 };
}

function createView() {
  return {
    id: 0, team: 0, alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, crouchT: 0, lean: 0, health: 0,
    weaponId: '', protected: false, firing: false,
  };
}

function createProjectileView() {
  return { id: 0, kind: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, owner: 0, team: 0, fuseLeft: 0 };
}

function createTagView() {
  return { id: 0, x: 0, y: 0, z: 0, team: 0, victim: 0 };
}

/**
 * Queue a sound for every bot within earshot (`BotMatchApi.heard`). Sound
 * records are pooled per bot, so gunfire and footsteps cost no garbage.
 * @param {import('./match.js').Match} match
 * @param {'gunfire'|'explosion'|'footstep'|'reload'|'bounce'} kind
 * @param {number} x @param {number} y @param {number} z
 * @param {number} sourceId player that made it (0 unknown) @param {number} team its team
 * @param {number} loudness metres at which it can still be heard
 */
export function hearSound(match, kind, x, y, z, sourceId, team, loudness) {
  if (!(loudness > 0)) return;
  const bots = match.botPlayers;
  const r2 = loudness * loudness;
  for (let i = 0; i < bots.length; i++) {
    const p = bots[i];
    if (p.id === sourceId || !p.hasEntity || p.brain === IDLE_BRAIN) continue;
    const s = p.state;
    const dx = s.x - x;
    const dy = s.y - y;
    const dz = s.z - z;
    if (dx * dx + dy * dy + dz * dz > r2) continue;
    const queue = p.heard;
    const sound = queue.length >= HEARD_MAX ? queue.shift() : p.heardPool.pop() || createSound();
    sound.kind = kind;
    sound.x = x;
    sound.y = y;
    sound.z = z;
    sound.sourceId = sourceId;
    sound.team = team;
    sound.time = match.time;
    sound.loudness = loudness;
    queue.push(sound);
  }
}

/**
 * @param {import('./match.js').Match} match
 * @returns {import('../shared/types.js').BotMatchApi}
 */
export function createBotApi(match) {
  /** @type {ReturnType<typeof createView>[]} */
  const views = [];
  const viewPool = [];
  /** @type {ReturnType<typeof createProjectileView>[]} */
  const projViews = [];
  const projPool = [];
  const tagViews = [];
  const tagPool = [];
  const smokeBlocked = (ax, ay, az, bx, by, bz) => segmentBlockedBySmoke(ax, ay, az, bx, by, bz, match.smokes, match.time);
  const lineOfSight = (ax, ay, az, bx, by, bz) => match.world.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET) && !smokeBlocked(ax, ay, az, bx, by, bz);

  return {
    world: match.world,
    mapDef: match.mapDef,
    mode: match.mode.id,
    time: () => match.time,
    tick: () => match.tick,
    phase: () => match.phase,
    self: (id) => match.players.get(id)?.state || null,

    players() {
      let n = 0;
      for (const p of match.players.values()) {
        if (!p.hasEntity) continue;
        const s = p.state;
        const v = n < views.length ? views[n] : (views[n] = viewPool.pop() || createView());
        v.id = s.id;
        v.team = s.team;
        v.alive = s.alive;
        v.x = s.x;
        v.y = s.y;
        v.z = s.z;
        v.vx = s.vx;
        v.vy = s.vy;
        v.vz = s.vz;
        v.yaw = s.yaw;
        v.pitch = s.pitch;
        v.crouchT = s.crouchT;
        v.lean = s.lean;
        v.health = s.health;
        v.weaponId = heldWeaponId(s);
        v.protected = s.spawnProt > 0;
        v.firing = match.time < p.firingUntil;
        n++;
      }
      while (views.length > n) viewPool.push(views.pop());
      return views;
    },

    isEnemy(idA, idB) {
      const a = match.players.get(idA);
      const b = match.players.get(idB);
      return !!a && !!b && match.mode.isEnemy(a.state, b.state);
    },
    lineOfSight,
    smokeBlocked,

    canSee(fromId, toId) {
      const a = match.players.get(fromId);
      const b = match.players.get(toId);
      if (!a || !b || !a.hasEntity || !b.hasEntity) return false;
      getEyePos(_eye, a.state);
      const t = b.state;
      // The leaned body: its head and chest where the hit zones are (CONTRACT 5.5).
      zoneCenter(_aimPt, t.x, t.y, t.z, t.crouchT, ZONE.HEAD, t.yaw, t.lean);
      if (lineOfSight(_eye.x, _eye.y, _eye.z, _aimPt.x, _aimPt.y, _aimPt.z)) return true;
      zoneCenter(_aimPt, t.x, t.y, t.z, t.crouchT, ZONE.TORSO, t.yaw, t.lean);
      return lineOfSight(_eye.x, _eye.y, _eye.z, _aimPt.x, _aimPt.y, _aimPt.z);
    },

    heard(id) {
      const p = match.players.get(id);
      if (!p || !p.heard) return /** @type {any} */ (NO_SOUNDS);
      // Recycle what was handed out last time, then hand out what queued up since.
      const done = p.heardOut;
      for (let i = 0; i < done.length; i++) p.heardPool.push(done[i]);
      done.length = 0;
      p.heardOut = p.heard;
      p.heard = done;
      return p.heardOut;
    },

    projectiles() {
      const list = match.projectiles;
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const v = n < projViews.length ? projViews[n] : (projViews[n] = projPool.pop() || createProjectileView());
        v.id = p.id;
        v.kind = p.kindIndex;
        v.x = p.x;
        v.y = p.y;
        v.z = p.z;
        v.vx = p.vx;
        v.vy = p.vy;
        v.vz = p.vz;
        v.owner = p.owner;
        v.team = p.team || 0;
        v.fuseLeft = p.fuse;
        n++;
      }
      while (projViews.length > n) projPool.push(projViews.pop());
      return projViews;
    },

    smokes: () => match.smokes,

    tags() {
      const list = match.tags;
      if (!list || list.length === 0) {
        while (tagViews.length) tagPool.push(tagViews.pop());
        return tagViews;
      }
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const v = n < tagViews.length ? tagViews[n] : (tagViews[n] = tagPool.pop() || createTagView());
        v.id = t.id;
        v.x = t.x;
        v.y = t.y;
        v.z = t.z;
        v.team = t.team;
        v.victim = t.victim;
        n++;
      }
      while (tagViews.length > n) tagPool.push(tagViews.pop());
      return tagViews;
    },
    flashedUntil: (id) => match.players.get(id)?.flashedUntil || 0,
    spawns: (team) => (team === 1 ? match.mapDef.spawns.alpha : team === 2 ? match.mapDef.spawns.bravo : match.mapDef.spawns.ffa),
    random: () => match.random(),
  };
}
