// ?offline=1: a match without a server (CONTRACT 9.3 "Dev modes"). The client
// is its own authority: it fabricates the room and a LIVE match, spawns the
// local player, resolves its shots, knife and grenades against the dummies and
// against itself, and respawns whoever died. Everything it decides is phrased
// as the authoritative events a server would send and goes through
// serverEvents.js, so every other module sees exactly what it sees online.
//
// Training (Home's tile, practiceUrl) is also the knife lab (CONTRACT 9.3 "Knife variants"): K
// cycles the knife variant (knifeLab.js, shared/knifeVariants.js), this authority lunges the local
// player for a variant that lunges and takes a variant's front damage, and with `&knife` a few
// targets stand close in front of the spawn: one 2.4 m ahead facing it (out of the knife's own reach,
// inside a lunge's), one with its back turned, one side on, one walking slowly to and fro.

import {
  DT, PHASE, TEAM, PFLAG, ZONE, HIT_KIND, RAY, MEDAL, SCORE, MAX_PLAYERS, HEALTH_MAX, REGEN_DELAY, REGEN_RATE, RESPAWN_DELAY, RESPAWN_HOLD_MAX,
  SPAWN_PROTECTION, KILL_PLANE_MARGIN, HITBOX, PROJECTILE_RADIUS, MULTIKILL_WINDOW, LONGSHOT_DISTANCE, SWEEP_EVERY_KILLS, SWEEP_DURATION, MOVE,
} from '../../../shared/constants.js';
import { defaultRoomSettings } from '../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT, MELEE, weaponIndex, equipmentIndex, causeIndex, meleeParams } from '../../../shared/weapons.js';
import { computeDamage, explosionDamage, meleeTarget } from '../../../shared/ballistics.js';
import { resetForSpawn, killPlayerState, createPlayerState } from '../../../shared/playerState.js';
import { chestHeight, getEyePos, hullHeight, zoneCenter } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';
import { knifeLunge, knifeVariantDamage, lungeSchedule } from '../../../shared/knifeVariants.js';
import { createKnifeLab } from './knifeLab.js';
import { createRayHit, createMoveResult } from '../../../shared/sim/world.js';
import { loadMap, defaultMapId } from '../../../shared/maps/index.js';

const LOCAL_ID = 1;
/** Dummies never stand on (or right next to) the local player's own spawn. */
const DUMMY_CLEARANCE = 3;
/** &moving (practice): enemy dummies strafe this far either side of their spot, over this period, at most this fast. */
const STRAFE_AMP = 1.6;
const STRAFE_PERIOD = 3.4;
const STRAFE_SPEED = 3.6;
const _strafe = createMoveResult();
/**
 * &knife: the knife lab's targets, about the local player's spawn (metres ahead along its facing,
 * metres to its right), each facing the player ('face'), turned away ('back') or side on ('side');
 * `walk`: to and fro across the way it faces, this far either side, over WALK_PERIOD (slow).
 */
export const KNIFE_PIT = Object.freeze([
  Object.freeze({ ahead: 2.4, side: 0, face: 'face', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: -2.2, face: 'back', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: 2.2, face: 'side', walk: 0 }),
  Object.freeze({ ahead: 5.6, side: 0, face: 'face', walk: 1.4 }),
]);
const WALK_PERIOD = 7;
/** A lunge stops short of the body it goes for: centre to centre (two hulls are 0.7 m across). */
const LUNGE_STOP = 1.0;
const _lunge = createMoveResult();

/** @param {any} g shared game state */
export function createOfflineAuthority(g) {
  const ctx = g.ctx;
  /** RemotePlayerViews with private bookkeeping (`home`, `respawnAt`, `prot`, `hurtAt`). */
  const dummies = [];
  /** @type {Map<number, import('../../../shared/types.js').ScoreRow>} */
  const rows = new Map();
  const smokes = [];
  const stamp = { tick: 0, time: 0 };
  const dir = { x: 0, y: 0, z: -1 };
  const eye = { x: 0, y: 0, z: 0 };
  const zonePt = { x: 0, y: 0, z: 0 };
  const ray = createRayHit();
  /** Per-shot damage tally: [dummy, damage, best pellet damage, zone, x, y, z]. */
  const tally = [];
  /** The knife's candidates (meleeTarget): dummies that can be hurt, their feet, their stance (they stand). */
  const knife = { index: -1, x: 0, y: 0, z: 0, dist: 0 };
  const knifeTargets = new Array(MAX_PLAYERS).fill(null);
  const knifeX = new Float64Array(MAX_PLAYERS);
  const knifeY = new Float64Array(MAX_PLAYERS);
  const knifeZ = new Float64Array(MAX_PLAYERS);
  const knifeCrouch = new Float64Array(MAX_PLAYERS);
  let started = false;
  let nextProjId = 1;
  let spawnIndex = 0;
  let respawnAt = 0;
  /** The board is up after a death (session holdRespawn): the respawn waits, up to RESPAWN_HOLD_MAX after it. */
  let holdRespawn = false;
  let diedAt = 0;
  let hurtAt = -1e9;
  let firstBlood = false;
  let lastKillAt = -1e9;
  let chain = 0;
  /** The knife lab's targets still to be put down in the world (it exists from the first tick). */
  let pitPending = false;
  /** K: Training's knife variants (knifeLab.js). Keys come from the page; none in a test. */
  const knifeLab = createKnifeLab(typeof window !== 'undefined' ? window : null);
  /** The running lunge of the local player: its schedule, ticks since the attack began, aim and length (null: none). */
  let lunge = null;

  const now = () => g.now();
  const local = () => g.local.cur;
  const loadout = () => g.getLoadout();

  /** Hand one authoritative event to the same decoder a snapshot's events go through. */
  function emit(ev) {
    stamp.time = Math.round(now());
    ev.tick = stamp.tick;
    ev.time = stamp.time;
    g.handleServerEvent(ev, stamp);
  }

  function publishScores() {
    const list = [...rows.values()];
    const alpha = list.filter((r) => g.getTeamOf(r.id) === TEAM.ALPHA).reduce((n, r) => n + r.kills, 0);
    const bravo = list.filter((r) => g.getTeamOf(r.id) === TEAM.BRAVO).reduce((n, r) => n + r.kills, 0);
    g.setScores(list.map((r) => ({ ...r })), [alpha, bravo]);
  }

  // ----------------------------------------------------------------- start ---
  /** Fabricate the room and a LIVE match on `params.map` (first APP_STATE 'menu'). */
  async function start() {
    if (started) return;
    started = true;
    const mapId = ctx.params.map || defaultMapId();
    const mapDef = await loadMap(mapId);
    const own = mapDef.spawns.alpha[0] || mapDef.spawns.ffa[0];
    const spots = mapDef.spawns.ffa.filter((sp) => Math.hypot(sp.x - own.x, sp.z - own.z) > DUMMY_CLEARANCE);
    const count = Math.min(ctx.params.dummies || 0, MAX_PLAYERS - 1, spots.length);
    const kit = loadout();
    const players = [{ id: LOCAL_ID, name: ctx.settings.get('callsign') || 'Operator', team: TEAM.ALPHA, isBot: false, isHost: true, loadout: kit, ping: 0, loaded: true }];
    dummies.length = 0;
    rows.clear();
    rows.set(LOCAL_ID, { id: LOCAL_ID, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
    for (let i = 0; i < count; i++) {
      const sp = spots[i];
      const id = i + 2;
      // Alternating teams show both kinds of soldier; on the Practice range (&hostile) all are targets.
      const team = ctx.params.hostile || i % 2 === 0 ? TEAM.BRAVO : TEAM.ALPHA;
      players.push({ id, name: `Target ${i + 1}`, team, isBot: true, isHost: false, loadout: kit, ping: 0, loaded: true });
      rows.set(id, { id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
      dummies.push({
        id, name: `Target ${i + 1}`, team, isBot: true, enemy: team !== TEAM.ALPHA, alive: true, x: sp.x, y: sp.y, z: sp.z, vx: 0, vy: 0, vz: 0,
        yaw: sp.yaw, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: kit.primary, health: HEALTH_MAX, lean: 0,
        home: sp, respawnAt: 0, prot: 0, hurtAt: -1e9,
      });
    }
    if (ctx.params.knife) {
      // The knife lab's targets: close in front of the spawn, placed in the world on the first tick (placePit).
      const fx = -Math.sin(own.yaw);
      const fz = -Math.cos(own.yaw);
      for (let i = 0; i < KNIFE_PIT.length && players.length < MAX_PLAYERS; i++) {
        const p = KNIFE_PIT[i];
        const id = players.length + 1;
        const x = own.x + fx * p.ahead - fz * p.side;
        const z = own.z + fz * p.ahead + fx * p.side;
        const yaw = p.face === 'face' ? own.yaw + Math.PI : p.face === 'back' ? own.yaw : own.yaw + Math.PI / 2;
        const name = `Knife ${i + 1}`;
        players.push({ id, name, team: TEAM.BRAVO, isBot: true, isHost: false, loadout: kit, ping: 0, loaded: true });
        rows.set(id, { id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
        dummies.push({
          id, name, team: TEAM.BRAVO, isBot: true, enemy: true, alive: true, x, y: own.y, z, vx: 0, vy: 0, vz: 0,
          yaw, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: kit.primary, health: HEALTH_MAX, lean: 0,
          home: { x, y: own.y, z, yaw }, respawnAt: 0, prot: 0, hurtAt: -1e9, pit: true, walk: p.walk, from: own,
        });
      }
      pitPending = true;
    }
    const settings = defaultRoomSettings(mapId);
    const room = { code: 'LOCAL', hostId: LOCAL_ID, phase: 'match', settings, players, maxPlayers: MAX_PLAYERS };
    const match = {
      matchId: 1, mapId, mapHash: mapDef.hash, mode: settings.mode, scoreLimit: settings.scoreLimit, timeLimitMs: settings.timeLimit * 60000,
      phase: PHASE.LIVE, phaseEndsAt: 0, serverTime: Math.round(now()), tick: 0, teamScores: [0, 0], scores: [...rows.values()].map((r) => ({ ...r })), sweeps: [],
    };
    g.beginOffline(room, LOCAL_ID, match);
  }

  /** Put the local player into the world (MATCH_READY, a respawn, or an immediate re-equip). */
  function spawnLocal(inPlace) {
    const mapDef = ctx.mapDef;
    if (!mapDef) return;
    const s = local();
    const list = mapDef.spawns.alpha.length > 0 ? mapDef.spawns.alpha : mapDef.spawns.ffa;
    const kit = loadout();
    if (!g.local.hasEntity()) {
      const fresh = createPlayerState(LOCAL_ID);
      fresh.team = TEAM.ALPHA;
      g.local.adopt(fresh);
    }
    if (inPlace && s.alive) {
      resetForSpawn(s, s.x, s.y, s.z, s.yaw, kit);
    } else {
      const sp = list[spawnIndex % list.length];
      spawnIndex += 1;
      resetForSpawn(s, sp.x, sp.y, sp.z, sp.yaw, kit);
    }
    g.local.resetRender();
    hurtAt = -1e9;
    emit({ type: 'spawn', id: LOCAL_ID, x: s.x, y: s.y, z: s.z, yaw: s.yaw, w0: weaponIndex(s.weapons[0]), w1: weaponIndex(s.weapons[1]), tac: equipmentIndex(s.tactical) });
  }

  // ---------------------------------------------------------------- damage ---
  function killVector(x, z, sx, sz, cause) {
    let dx = x - sx;
    let dz = z - sz;
    const len = Math.hypot(dx, dz);
    if (len > 1e-4 && cause !== 'fall') {
      dx /= len;
      dz /= len;
    } else {
      dx = 0;
      dz = 0;
    }
    dir.x = dx;
    dir.z = dz;
  }

  /** The one place a dummy loses health. */
  function damageDummy(d, amount, cause, zone, px, py, pz, sx, sy, sz) {
    if (!d.alive || d.prot > 0 || amount <= 0) return;
    d.health -= amount;
    d.hurtAt = now();
    const fatal = d.health <= 0;
    if (fatal) d.health = 0;
    emit({ type: 'hit', victim: d.id, attacker: LOCAL_ID, dmg: amount, zone, x: px, y: py, z: pz, hp: Math.ceil(d.health), fatal, cause: causeIndex(cause), sx, sy, sz });
    if (!fatal) return;
    const s = local();
    const time = now();
    d.alive = false;
    d.flags &= ~(PFLAG.ALIVE | PFLAG.SPAWN_PROT);
    d.respawnAt = time + RESPAWN_DELAY * 1000;
    const headshot = zone === ZONE.HEAD;
    const row = rows.get(LOCAL_ID);
    const points = SCORE.KILL + (headshot ? SCORE.HEADSHOT : 0);
    row.kills += 1;
    row.score += points;
    row.streak += 1;
    rows.get(d.id).deaths += 1;
    const dist = Math.hypot(s.x - d.x, s.y - d.y, s.z - d.z);
    let medals = headshot ? MEDAL.HEADSHOT : 0;
    if (!firstBlood) {
      firstBlood = true;
      medals |= MEDAL.FIRST_BLOOD;
    }
    chain = time - lastKillAt <= MULTIKILL_WINDOW * 1000 ? chain + 1 : 1;
    lastKillAt = time;
    if (chain === 2) medals |= MEDAL.DOUBLE_KILL;
    else if (chain >= 3) medals |= MEDAL.TRIPLE_KILL;
    if (dist > LONGSHOT_DISTANCE) medals |= MEDAL.LONGSHOT;
    if (row.streak === 5) medals |= MEDAL.STREAK_5;
    if (row.streak === 10) medals |= MEDAL.STREAK_10;
    killVector(d.x, d.z, sx, sz, cause);
    emit({
      type: 'kill', killer: LOCAL_ID, victim: d.id, cause: causeIndex(cause), headshot, assists: [], dist, medals, streak: row.streak, score: points,
      killerHp: Math.ceil(Math.max(s.health, 0)), x: d.x, y: d.y, z: d.z, dx: dir.x, dz: dir.z,
    });
    if (row.streak % SWEEP_EVERY_KILLS === 0) emit({ type: 'streak', id: LOCAL_ID, count: row.streak, team: TEAM.ALPHA, sweepUntil: Math.round(time + SWEEP_DURATION * 1000) });
    publishScores();
  }

  /** The one place the local player loses health. `attacker` is 0 for the environment. */
  function damageLocal(amount, attacker, cause, px, py, pz, sx, sy, sz) {
    const s = local();
    if (!g.local.hasEntity() || !s.alive || amount <= 0) return;
    const environmental = cause === 'fall' || cause === 'world';
    if (s.spawnProt > 0 && !environmental) return;
    s.health -= amount;
    hurtAt = now();
    const fatal = s.health <= 0;
    emit({
      type: 'hit', victim: LOCAL_ID, attacker: environmental ? 0 : attacker, dmg: Math.round(amount), zone: ZONE.NONE, x: px, y: py, z: pz,
      hp: Math.ceil(Math.max(s.health, 0)), fatal, cause: causeIndex(cause), sx, sy, sz,
    });
    if (!fatal) return;
    killVector(s.x, s.z, sx, sz, cause);
    killPlayerState(s);
    respawnAt = now() + RESPAWN_DELAY * 1000;
    diedAt = now();
    holdRespawn = false;
    const row = rows.get(LOCAL_ID);
    row.deaths += 1;
    row.streak = 0;
    chain = 0;
    emit({
      type: 'kill', killer: environmental ? 0 : attacker, victim: LOCAL_ID, cause: causeIndex(cause), headshot: false, assists: [], dist: 0, medals: 0, streak: 0,
      score: 0, killerHp: 0, x: s.x, y: s.y, z: s.z, dx: dir.x, dz: dir.z,
    });
    publishScores();
  }

  // ---------------------------------------------------------------- combat ---
  /** Sum the pellets of one shot per dummy, then apply once per victim (CONTRACT 6.4). */
  function resolveShot(shot, clip) {
    const def = WEAPONS[shot.weapon];
    tally.length = 0;
    for (let i = 0; i < shot.pellets && i < clip.length; i++) {
      const r = clip[i];
      if (r.id === 0) continue;
      const d = dummies.find((x) => x.id === r.id);
      if (!d) continue;
      const dmg = computeDamage(def, r.t, r.zone, r.mul);
      let entry = tally.find((e) => e.d === d);
      if (!entry) {
        entry = { d, dmg: 0, best: -1, zone: ZONE.NONE, x: 0, y: 0, z: 0 };
        tally.push(entry);
      }
      entry.dmg += dmg;
      if (dmg > entry.best) {
        entry.best = dmg;
        entry.zone = r.zone;
        entry.x = r.x;
        entry.y = r.y;
        entry.z = r.z;
      }
    }
    for (const e of tally) damageDummy(e.d, Math.round(e.dmg), def.id, e.zone, e.x, e.y, e.z, shot.ox, shot.oy, shot.oz);
  }

  /**
   * The knife by the server's rules (CONTRACT 6.4): the shared meleeTarget and meleeDamage
   * against the dummies that can be hurt (standing, where they are: there is no rewind here).
   */
  function resolveMelee() {
    const s = local();
    const kind = s.meleeKind;
    const reach = meleeParams(kind).reach;
    // The eye the server strikes from: getEyePos, the leaned eye (CONTRACT 5.2 rule 14).
    getEyePos(eye, s);
    const ex = eye.x;
    const ey = eye.y;
    const ez = eye.z;
    dirFromAngles(dir, s.yaw, s.pitch);
    const ax = dir.x;
    const ay = dir.y;
    const az = dir.z;
    let n = 0;
    for (const d of dummies) {
      if (!d.alive || !d.enemy || d.prot > 0) continue;
      knifeTargets[n] = d;
      knifeX[n] = d.x;
      knifeY[n] = d.y;
      knifeZ[n] = d.z;
      n++;
    }
    const k = meleeTarget(knife, ctx.world, kind, ex, ey, ez, ax, ay, az, knifeX, knifeY, knifeZ, knifeCrouch, n);
    const best = k >= 0 ? knifeTargets[k] : null;
    knifeTargets.fill(null, 0, n);
    if (best) {
      // The knife's own rule (meleeDamage), or a Training variant's front damage (knifeVariants.js).
      const amount = knifeVariantDamage(kind, s.x, s.z, best.x, best.z, best.yaw);
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.PLAYER, x: knife.x, y: knife.y, z: knife.z, surface: -1, victim: best.id, kill: best.health - amount <= 0, kind });
      damageDummy(best, amount, 'knife', ZONE.TORSO, knife.x, knife.y, knife.z, ex, ey, ez);
    } else if (ctx.world.raycast(ex, ey, ez, ax, ay, az, reach, RAY.BULLET, ray)) {
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.WORLD, x: ray.x, y: ray.y, z: ray.z, surface: ray.surface, victim: 0, kill: false, kind });
    } else {
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.NONE, x: ex + ax * reach, y: ey + ay * reach, z: ez + az * reach, surface: -1, victim: 0, kill: false, kind });
    }
  }

  /** Fraction of a body visible from a blast: feet, chest, head. */
  /** The server's frag exposure (combat.js fragOne): the feet, and the chest and head of the body as it is, leaned or not. */
  function exposure(cx, cy, cz, x, y, z, crouchT, yaw, lean) {
    const world = ctx.world;
    let open = 0;
    if (world.lineOfSight(cx, cy, cz, x, y + 0.2, z)) open++;
    zoneCenter(zonePt, x, y, z, crouchT, ZONE.TORSO, yaw, lean);
    if (world.lineOfSight(cx, cy, cz, zonePt.x, zonePt.y, zonePt.z)) open++;
    zoneCenter(zonePt, x, y, z, crouchT, ZONE.HEAD, yaw, lean);
    if (world.lineOfSight(cx, cy, cz, zonePt.x, zonePt.y, zonePt.z)) open++;
    return open / 3;
  }

  const projectileHandlers = {
    bounce(p, out) {
      emit({ type: 'bounce', projId: p.id, kind: p.kindIndex, x: out.x, y: out.y, z: out.z, speed: out.speed, surface: out.surface });
    },
    explode(p) {
      const eq = EQUIPMENT[p.kind];
      emit({ type: 'explode', kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner, projId: p.id });
      if (p.kind === 'frag') {
        const cy = p.y + PROJECTILE_RADIUS;
        // Everyone who is not a teammate of the thrower, and the thrower.
        for (const d of dummies) {
          if (!d.alive || !d.enemy) continue;
          const chest = d.y + chestHeight(0);
          const dist = Math.hypot(d.x - p.x, chest - cy, d.z - p.z);
          if (dist >= eq.radius) continue;
          damageDummy(d, Math.round(explosionDamage(eq, dist, exposure(p.x, cy, p.z, d.x, d.y, d.z, 0, d.yaw, 0))), 'frag', ZONE.NONE, d.x, chest, d.z, p.x, cy, p.z);
        }
        const s = local();
        if (g.local.hasEntity() && s.alive) {
          // The leaned chest, as the server measures it.
          zoneCenter(zonePt, s.x, s.y, s.z, s.crouchT, ZONE.TORSO, s.yaw, s.lean);
          const cx = zonePt.x;
          const chest = zonePt.y;
          const cz = zonePt.z;
          const dist = Math.hypot(cx - p.x, chest - cy, cz - p.z);
          if (dist < eq.radius) {
            damageLocal(Math.round(explosionDamage(eq, dist, exposure(p.x, cy, p.z, s.x, s.y, s.z, s.crouchT, s.yaw, s.lean))), LOCAL_ID, 'frag', cx, chest, cz, p.x, cy, p.z);
          }
        }
      } else if (p.kind === 'smoke') {
        smokes.push({ id: p.id, x: p.x, y: p.y, z: p.z, radius: eq.radius, until: Math.round(now() + eq.duration * 1000) });
        g.applySmokes(smokes.slice(), now());
      }
    },
  };

  // ----------------------------------------------------------------- knife ---
  /** The knife lab's targets, put down where the world lets them stand: moved from the spawn toward their spot. */
  function placePit(world) {
    if (!world) return;
    pitPending = false;
    for (const d of dummies) {
      if (!d.pit) continue;
      const o = d.from;
      world.moveBox(o.x, o.y, o.z, MOVE.HULL_HALF, MOVE.HULL_STAND, d.home.x - o.x, 0, d.home.z - o.z, MOVE.STEP_UP, _lunge);
      d.home = { x: _lunge.x, y: _lunge.y, z: _lunge.z, yaw: d.home.yaw };
      d.x = _lunge.x;
      d.y = _lunge.y;
      d.z = _lunge.z;
    }
  }

  /** A swing began: a Training variant that lunges with this attack gets its schedule (knifeVariants.js). */
  function startLunge(s) {
    const l = knifeLunge(s.meleeKind);
    lunge = l ? { l, plan: lungeSchedule(l, meleeParams(s.meleeKind)), tick: 0, dx: 0, dz: 0, dist: -1, kind: s.meleeKind } : null;
  }

  /**
   * The body a lunge goes for: the nearest enemy that can be hurt within its range (centre to
   * centre, horizontal) and inside the attack's cone (widened toward the body by the torso, as
   * meleeTarget's), with a clear line from the eye to its chest. Writes the way to it into `lunge`;
   * returns its distance, -1 for none.
   */
  function lungeTarget(s, world) {
    const attack = meleeParams(lunge.kind);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    getEyePos(eye, s);
    let best = -1;
    for (const d of dummies) {
      if (!d.alive || !d.enemy || d.prot > 0) continue;
      const dx = d.x - s.x;
      const dz = d.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist > lunge.l.range || dist < 1e-3 || (best >= 0 && dist >= best)) continue;
      const cone = Math.min(attack.halfAngle + Math.atan(HITBOX.TORSO_RADIUS / dist), MELEE.coneMax);
      if ((dx * fx + dz * fz) / dist < Math.cos(cone)) continue;
      if (!world.lineOfSight(eye.x, eye.y, eye.z, d.x, d.y + chestHeight(0), d.z)) continue;
      best = dist;
      lunge.dx = dx / dist;
      lunge.dz = dz / dist;
    }
    return best;
  }

  /** One tick of the running lunge: the local player moved through the world like a step of its own. */
  function stepLunge(s, world) {
    const i = lunge.tick - lunge.plan.first;
    lunge.tick += 1;
    if (i < 0) return;
    if (i === 0) {
      // Aimed when it sets off: at the body in range, else (a committed blow) straight ahead.
      const at = lungeTarget(s, world);
      if (at >= 0) lunge.dist = Math.max(0, Math.min(lunge.l.dist, at - LUNGE_STOP));
      else if (lunge.l.always) {
        lunge.dx = -Math.sin(s.yaw);
        lunge.dz = -Math.cos(s.yaw);
        lunge.dist = lunge.l.dist;
      } else lunge.dist = 0;
    }
    const step = lunge.plan.steps[i];
    if (step === undefined || lunge.dist <= 0) {
      lunge = null;
      return;
    }
    const m = lunge.dist * step;
    world.moveBox(s.x, s.y, s.z, MOVE.HULL_HALF, hullHeight(s.crouched), lunge.dx * m, 0, lunge.dz * m, MOVE.STEP_UP, _lunge);
    s.x = _lunge.x;
    s.y = _lunge.y;
    s.z = _lunge.z;
    if (i === lunge.plan.steps.length - 1) lunge = null;
  }

  // ------------------------------------------------------------------ tick ---
  /**
   * One authoritative tick, right after the local player's predicted step.
   * @param {import('../../../shared/types.js').SimOut} out what that step produced
   * @param {ReturnType<import('./tracerClip.js').createClipResults>} clip per-pellet player hits of `out.shot`
   * @param {number} frameNow client ms
   */
  /**
   * A practice target side-stepping about its spawn (across the way it faces), through the
   * world's collision like a player, with its velocity on the view so the soldier walks.
   */
  function strafe(d, time, world) {
    // A knife lab walker goes slower (KNIFE_PIT walk, WALK_PERIOD).
    const period = d.walk > 0 ? WALK_PERIOD : STRAFE_PERIOD;
    const phase = ((time / 1000) * Math.PI * 2) / period + d.id * 1.7;
    const rx = Math.cos(d.yaw);
    const rz = -Math.sin(d.yaw);
    const side = (d.walk > 0 ? d.walk : STRAFE_AMP) * Math.sin(phase);
    let dx = d.home.x + rx * side - d.x;
    let dz = d.home.z + rz * side - d.z;
    const len = Math.hypot(dx, dz);
    const max = STRAFE_SPEED * DT;
    if (len > max) {
      dx *= max / len;
      dz *= max / len;
    }
    world.moveBox(d.x, d.y, d.z, MOVE.HULL_HALF, MOVE.HULL_STAND, dx, 0, dz, MOVE.STEP_UP, _strafe);
    d.vx = (_strafe.x - d.x) / DT;
    d.vz = (_strafe.z - d.z) / DT;
    d.x = _strafe.x;
    d.y = _strafe.y;
    d.z = _strafe.z;
  }

  function afterStep(out, clip, frameNow) {
    stamp.tick += 1;
    const s = local();
    const time = now();
    const world = ctx.world;
    if (pitPending) placePit(world);
    if (s.alive) {
      if (out.fired) resolveShot(out.shot, clip);
      if (out.meleeStart) startLunge(s);
      // The lunge moves before the strike's own tick, so the strike (and its guess) meets the body from where it ends.
      if (lunge) stepLunge(s, world);
      if (out.meleeStrike) resolveMelee();
      if (out.thrown) {
        const a = out.throwAction;
        const id = nextProjId++;
        g.grenades.launchAuthority(a, LOCAL_ID, id, frameNow);
        emit({ type: 'throw', id: LOCAL_ID, kind: equipmentIndex(a.kind), projId: id, x: a.ox, y: a.oy, z: a.oz, vx: a.vx, vy: a.vy, vz: a.vz, fuse: a.fuse });
      }
      if (out.fallDamage > 0) damageLocal(Math.round(out.fallDamage), 0, 'fall', s.x, s.y, s.z, s.x, s.y, s.z);
      if (s.alive && s.y < world.bounds.min[1] - KILL_PLANE_MARGIN) {
        s.spawnProt = 0;
        damageLocal(1000, 0, 'world', s.x, s.y, s.z, s.x, s.y, s.z);
      }
    }
    if (!s.alive) lunge = null;
    knifeLab.step(s);
    g.grenades.step(world, frameNow, projectileHandlers);
    // Smokes run out, wounds heal, the dead come back.
    let expired = false;
    for (let i = smokes.length - 1; i >= 0; i--) {
      if (smokes[i].until <= time) {
        smokes.splice(i, 1);
        expired = true;
      }
    }
    if (expired) g.applySmokes(smokes.slice(), time);
    if (s.alive) {
      if (s.health < HEALTH_MAX && time - hurtAt >= REGEN_DELAY * 1000) s.health = Math.min(HEALTH_MAX, s.health + REGEN_RATE * DT);
    } else if (g.local.hasEntity() && time >= respawnAt && (!holdRespawn || time >= diedAt + RESPAWN_HOLD_MAX * 1000)) {
      holdRespawn = false;
      spawnLocal(false);
    }
    for (const d of dummies) {
      if (d.alive) {
        if (d.pit ? d.walk > 0 : ctx.params.moving && d.enemy) strafe(d, time, world);
        if (d.prot > 0) {
          d.prot = Math.max(0, d.prot - DT);
          if (d.prot === 0) d.flags &= ~PFLAG.SPAWN_PROT;
        }
        if (d.health < HEALTH_MAX && time - d.hurtAt >= REGEN_DELAY * 1000) d.health = Math.min(HEALTH_MAX, d.health + REGEN_RATE * DT);
      } else if (time >= d.respawnAt) {
        // Back on its own spot (a strafing target may have died off it).
        d.x = d.home.x;
        d.y = d.home.y;
        d.z = d.home.z;
        d.vx = 0;
        d.vz = 0;
        d.alive = true;
        d.health = HEALTH_MAX;
        d.prot = SPAWN_PROTECTION;
        d.flags = PFLAG.ALIVE | PFLAG.ON_GROUND | PFLAG.SPAWN_PROT;
        const kit = loadout();
        d.weaponId = kit.primary;
        emit({ type: 'spawn', id: d.id, x: d.x, y: d.y, z: d.z, yaw: d.yaw, w0: weaponIndex(kit.primary), w1: weaponIndex(kit.secondary), tac: equipmentIndex(kit.tactical) });
      }
    }
  }

  return {
    dummies,
    start,
    spawnLocal,
    afterStep,
    /** @param {boolean} on honoured only while the local player is dead */
    holdRespawn(on) {
      holdRespawn = on === true && g.local.hasEntity() && !local().alive;
    },
    /** Dev commands (`game.hurt`, `game.kill`, `game.respawn`): poke the local player. */
    hurt(amount) {
      const s = local();
      dirFromAngles(dir, s.yaw, 0);
      const sx = s.x - dir.x * 4;
      const sz = s.z - dir.z * 4;
      damageLocal(Math.max(1, Number(amount) || 25), 0, 'world', s.x, s.y + 1.2, s.z, sx, s.y + 1.4, sz);
    },
    respawn() {
      const s = local();
      if (g.local.hasEntity() && s.alive) killPlayerState(s);
      spawnLocal(false);
      g.local.setAngles(s.yaw, 0);
    },
    getDummy: (id) => dummies.find((d) => d.id === id) || null,
    /** Training's knife variants (K): for tests and the dev tools. */
    knifeLab,
    dispose() {
      knifeLab.dispose();
    },
  };
}
