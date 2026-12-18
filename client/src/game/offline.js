// An offline session (CONTRACT 9.3 "Offline sessions": Training, and ?offline=1): a match without a
// server. The client is its own authority: it fabricates the room and a LIVE match, spawns the
// local player, resolves its shots, knife and grenades against the dummies, the props
// (6.4b: a car on the range is shot until it goes up) and
// against itself, and respawns whoever died. Everything it decides is phrased
// as the authoritative events a server would send and goes through
// serverEvents.js, so every other module sees exactly what it sees online.
//
// Training (Home's TRAINING, in the page) has the knife targets (CONTRACT 9.3 "Knife targets"): when a
// session with the `knife` option starts this authority imports knifeLab.js (a chunk of its own, never
// downloaded online); its targets stand close in front of the spawn (one walking slowly to and fro),
// put down here like any dummy. One authority per session (game/index.js startOffline): its options are
// ctx.session.options as it starts, and a disposed one (LEAVE TRAINING) never fabricates its room.

import {
  DT, PHASE, TEAM, PFLAG, ZONE, HIT_KIND, RAY, SCORE, MAX_PLAYERS, HEALTH_MAX, REGEN_DELAY, REGEN_RATE, RESPAWN_DELAY, RESPAWN_HOLD_MAX,
  SPAWN_PROTECTION, SPAWN_SWAP_MS, KILL_PLANE_MARGIN, PROJECTILE_RADIUS, MULTIKILL_WINDOW, REVENGE_WINDOW, SWEEP_EVERY_KILLS, SWEEP_DURATION, MOVE,
  PROP_BLAST, PROP_DAMAGE_SCALE,
} from '../../../shared/constants.js';
import { createKillFacts, decideMedals } from '../../../shared/medals.js';
import { defaultRoomSettings } from '../../../shared/protocol.js';
import { WEAPONS, EQUIPMENT, weaponIndex, equipmentIndex, causeIndex, meleeParams } from '../../../shared/weapons.js';
import { PROPS } from '../../../shared/props.js';
import { computeDamage, explosionDamage, meleeDamage, meleeTarget, spreadDirection } from '../../../shared/ballistics.js';
import { resetForSpawn, killPlayerState, createPlayerState, heldWeaponId } from '../../../shared/playerState.js';
import { chestHeight, getEyePos, zoneCenter } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';
import { createRayHit, createMoveResult, createBulletTrace, traceDamageMul } from '../../../shared/sim/world.js';
import { rayNearPlayer, rayVsPlayer, createPlayerHit } from '../../../shared/sim/hitboxes.js';
import { loadMap, defaultMapId } from '../../../shared/maps/index.js';

const LOCAL_ID = 1;
/** Dummies never stand on (or right next to) the local player's own spawn. */
const DUMMY_CLEARANCE = 3;
/** &moving (practice): enemy dummies strafe this far either side of their spot, over this period, at most this fast. */
const STRAFE_AMP = 1.6;
const STRAFE_PERIOD = 3.4;
const STRAFE_SPEED = 3.6;
const _strafe = createMoveResult();
/** The knife lab's walking target goes to and fro over this many seconds (knifeLab.js KNIFE_PIT walk). */
const WALK_PERIOD = 7;
const _placed = createMoveResult();
/** The world trace of one shot (the server's own trace: the props take the same damage). */
const _trace = createBulletTrace();
const _dir = { x: 0, y: 0, z: 0 };
/** A chosen switch taking longer than this of simulated steps is not one (QUICK_DRAW): the server's server/matchPlayers.js QUICK_DRAW_ASK_STEPS. */
const QUICK_DRAW_ASK_STEPS = Math.round(2000 / (DT * 1000));
/** Training's range (Home's TRAINING, CONTRACT 9.3): the test range, five moving hostile targets, the knife targets. */
export const TRAINING = Object.freeze({ map: 'testrange', dummies: 5, moving: true, hostile: true, knife: true });
/** Offline sessions this page has fabricated: each match's id is -n, never a server's nor the last one's. */
let sessions = 0;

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
  const hit = createPlayerHit();
  /**
   * The dummies' poses as the last tick ended, index-aligned with `dummies`: what the next tick's
   * shots are retraced against (server/history.js; offline the rewind is "now", no link, so the
   * sample is the tick's own pose rather than a live view the player never saw).
   */
  const poseX = new Float64Array(MAX_PLAYERS);
  const poseY = new Float64Array(MAX_PLAYERS);
  const poseZ = new Float64Array(MAX_PLAYERS);
  const poseYaw = new Float64Array(MAX_PLAYERS);
  /** The dummies the shot being resolved can hit, at their recorded pose (combat.js gatherTargets). */
  const targets = new Array(MAX_PLAYERS).fill(null);
  const tx = new Float64Array(MAX_PLAYERS);
  const ty = new Float64Array(MAX_PLAYERS);
  const tz = new Float64Array(MAX_PLAYERS);
  const tyaw = new Float64Array(MAX_PLAYERS);
  /** Per-shot damage tally: [dummy, damage, best pellet damage, zone, x, y, z]. */
  const tally = [];
  /** The props' hit points (CONTRACT 6.4b), and the ones that have burnt: this authority's own. */
  const propHp = new Map();
  const destroyedProps = new Set();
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
  /** A chosen weapon switch under way: target slot (-1: none), its sim steps, and when it last finished drawing (QUICK_DRAW; server/matchPlayers.js). */
  let drawTo = -1;
  let drawAskSteps = 0;
  let drawnAt = -1e9;
  /** The dummy that killed the local player last (REVENGE), and the local deaths since its last kill (COMEBACK). */
  let lastKilledBy = 0;
  let deathsInRow = 0;
  /** The facts of a kill the offline authority makes (shared/medals.js, as the server's). */
  const facts = createKillFacts();
  const look = { x: 0, y: 0, z: -1 };
  /** The knife lab's targets still to be put down in the world (it exists from the first tick). */
  let pitPending = false;
  /** Training's knife lab (knifeLab.js, imported when the match starts); null until then. Keys come from the page, none in a test. */
  let knifeLab = null;
  let disposed = false;
  /** The session's options (map, dummies, moving, hostile, knife), taken as it starts. */
  let opts = {};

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
  /** Fabricate the room and a LIVE match on the session's map (Home's TRAINING, a deep link's first menu). */
  async function start() {
    if (started) return;
    started = true;
    // Home's TRAINING says only {training: true}: its options are here, out of the first load.
    const o = ctx.session?.options || {};
    opts = o.training ? TRAINING : o;
    const mapId = opts.map || defaultMapId();
    const mapDef = await loadMap(mapId);
    // Left meanwhile (LEAVE TRAINING): nothing is fabricated.
    if (disposed) return;
    // Training's knife targets: their own chunk, fetched only by a session that has them.
    if (opts.knife) {
      const lab = await import('./knifeLab.js');
      if (disposed) return;
      knifeLab = lab;
    }
    const own = mapDef.spawns.alpha[0] || mapDef.spawns.ffa[0];
    const spots = mapDef.spawns.ffa.filter((sp) => Math.hypot(sp.x - own.x, sp.z - own.z) > DUMMY_CLEARANCE);
    const count = Math.min(opts.dummies || 0, MAX_PLAYERS - 1, spots.length);
    const kit = loadout();
    const players = [{ id: LOCAL_ID, name: ctx.settings.get('callsign') || 'Operator', team: TEAM.ALPHA, isBot: false, isHost: true, loadout: kit, ping: 0, loaded: true }];
    dummies.length = 0;
    rows.clear();
    propHp.clear();
    destroyedProps.clear();
    rows.set(LOCAL_ID, { id: LOCAL_ID, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
    for (let i = 0; i < count; i++) {
      const sp = spots[i];
      const id = i + 2;
      // Alternating teams show both kinds of soldier; on the Practice range (&hostile) all are targets.
      const team = opts.hostile || i % 2 === 0 ? TEAM.BRAVO : TEAM.ALPHA;
      players.push({ id, name: `Target ${i + 1}`, team, isBot: true, isHost: false, loadout: kit, ping: 0, loaded: true });
      rows.set(id, { id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
      dummies.push({
        id, name: `Target ${i + 1}`, team, isBot: true, enemy: team !== TEAM.ALPHA, alive: true, x: sp.x, y: sp.y, z: sp.z, vx: 0, vy: 0, vz: 0,
        yaw: sp.yaw, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: kit.primary, health: HEALTH_MAX, lean: 0,
        home: sp, respawnAt: 0, prot: 0, hurtAt: -1e9,
      });
    }
    if (opts.knife && knifeLab) {
      // The knife lab's targets: close in front of the spawn, placed in the world on the first tick (placePit).
      for (const t of knifeLab.knifePit(own)) {
        if (players.length >= MAX_PLAYERS) break;
        const id = players.length + 1;
        players.push({ id, name: t.name, team: TEAM.BRAVO, isBot: true, isHost: false, loadout: kit, ping: 0, loaded: true });
        rows.set(id, { id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 });
        dummies.push({
          id, name: t.name, team: TEAM.BRAVO, isBot: true, enemy: true, alive: true, x: t.x, y: own.y, z: t.z, vx: 0, vy: 0, vz: 0,
          yaw: t.yaw, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: kit.primary, health: HEALTH_MAX, lean: 0,
          home: { x: t.x, y: own.y, z: t.z, yaw: t.yaw }, respawnAt: 0, prot: 0, hurtAt: -1e9, pit: true, walk: t.walk, from: own,
        });
      }
      pitPending = true;
    }
    recordPoses();
    const settings = defaultRoomSettings(mapId);
    const room = { code: 'LOCAL', hostId: LOCAL_ID, phase: 'match', settings, players, maxPlayers: MAX_PLAYERS };
    const match = {
      matchId: -++sessions, mapId, mapHash: mapDef.hash, mode: settings.mode, scoreLimit: settings.scoreLimit, timeLimitMs: settings.timeLimit * 60000,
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
    // A spawn opens the spawn swap window, as the server's does (4.3): L and the HUD's prompt for its
    // first SPAWN_SWAP_MS. (A change applies at once here whenever the player is alive.)
    if (!inPlace) g.spawnSwap.message(SPAWN_SWAP_MS);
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
    // The medals as the server decides them (CONTRACT 6.4 Medals), from what a dummy can say (no
    // dummy keeps a streak, flashes or hurts a teammate, and there is no clock; the local player's
    // chosen draw is tracked in afterStep).
    chain = time - lastKillAt <= MULTIKILL_WINDOW * 1000 ? chain + 1 : 1;
    lastKillAt = time;
    facts.first = !firstBlood;
    firstBlood = true;
    facts.headshot = headshot;
    facts.cause = cause;
    facts.dist = dist;
    facts.ads = s.adsProgress;
    facts.drawnAgo = s.alive && drawnAt > 0 && heldWeaponId(s) === cause ? (time - drawnAt) / 1000 : Infinity;
    facts.revenge = lastKilledBy === d.id && time - diedAt <= REVENGE_WINDOW * 1000;
    dirFromAngles(look, d.yaw, 0);
    const tl = Math.hypot(s.x - d.x, s.z - d.z);
    facts.facing = tl > 1e-4 ? (look.x * (s.x - d.x) + look.z * (s.z - d.z)) / tl : 1;
    facts.deathsInRow = deathsInRow;
    facts.chain = chain;
    const medals = decideMedals(facts);
    if (facts.revenge) lastKilledBy = 0;
    deathsInRow = 0;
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
    drawTo = -1;
    deathsInRow += 1;
    lastKilledBy = environmental ? 0 : attacker;
    emit({
      type: 'kill', killer: environmental ? 0 : attacker, victim: LOCAL_ID, cause: causeIndex(cause), headshot: false, assists: [], dist: 0, medals: 0, streak: 0,
      score: 0, killerHp: 0, x: s.x, y: s.y, z: s.z, dx: dir.x, dz: dir.z,
    });
    publishScores();
  }

  // ---------------------------------------------------------------- combat ---
  /** Take the dummies' poses as they stand now: the tick's record (and after `placePit`). */
  function recordPoses() {
    for (let i = 0; i < dummies.length; i++) {
      const d = dummies[i];
      poseX[i] = d.x;
      poseY[i] = d.y;
      poseZ[i] = d.z;
      poseYaw[i] = d.yaw;
    }
  }

  /**
   * Resolve one trigger pull the way the server does (combat.js resolveShot): the round is traced
   * against this authority's world and tested against the living enemies at their recorded tick
   * pose, then the pellets' damage is summed per victim (CONTRACT 6.4). The client's cosmetic clip
   * (tracerClip.js) is never the hit list: it only stops the tracers.
   * @param {import('../../../shared/types.js').ShotAction} shot
   */
  function resolveShot(shot) {
    const def = WEAPONS[shot.weapon];
    if (!def) return;
    tally.length = 0;
    // The server's target rule (combat.js gatherTargets): living enemies that can be hurt.
    let n = 0;
    for (let i = 0; i < dummies.length; i++) {
      const d = dummies[i];
      if (!d.alive || !d.enemy || d.prot > 0) continue;
      targets[n] = d;
      tx[n] = poseX[i];
      ty[n] = poseY[i];
      tz[n] = poseZ[i];
      tyaw[n] = poseYaw[i];
      n++;
    }
    // The props this shot hit (CONTRACT 6.4b): the same world trace the server does, pellet by pellet,
    // so a car takes here exactly the damage it would take online. The multiplier is the one the bullet
    // carried INTO the prop, not what was left of it.
    const props = new Map();
    for (let i = 0; i < shot.pellets; i++) {
      spreadDirection(_dir, shot.yaw, shot.pitch, shot.spread, shot.seed, i);
      ctx.world.traceBullet(shot.ox, shot.oy, shot.oz, _dir.x, _dir.y, _dir.z, def.maxRange, def.penPower, _trace);
      let mul = 1;
      for (let k = 0; k < _trace.count; k++) {
        const imp = _trace.impacts[k];
        const solid = ctx.world.solids[imp.solid];
        if (!imp.exit && solid && solid.kind === 'prop') {
          const amount = computeDamage(def, imp.t, ZONE.BODY, mul) * PROP_DAMAGE_SCALE;
          props.set(solid.prop, (props.get(solid.prop) || 0) + amount);
        }
        mul = imp.mul;
      }
      let bestT = _trace.endT;
      let best = -1;
      let zone = ZONE.NONE;
      for (let k = 0; k < n; k++) {
        if (!rayNearPlayer(shot.ox, shot.oy, shot.oz, _dir.x, _dir.y, _dir.z, bestT, tx[k], ty[k], tz[k])) continue;
        if (rayVsPlayer(shot.ox, shot.oy, shot.oz, _dir.x, _dir.y, _dir.z, bestT, tx[k], ty[k], tz[k], 0, hit, tyaw[k]) && hit.t < bestT) {
          bestT = hit.t;
          best = k;
          zone = hit.zone;
        }
      }
      if (best < 0) continue;
      const dmg = computeDamage(def, bestT, zone, traceDamageMul(_trace, bestT));
      let entry = tally.find((e) => e.d === targets[best]);
      if (!entry) {
        entry = { d: targets[best], dmg: 0, best: -1, zone: ZONE.NONE, x: 0, y: 0, z: 0 };
        tally.push(entry);
      }
      entry.dmg += dmg;
      if (dmg > entry.best) {
        entry.best = dmg;
        entry.zone = zone;
        entry.x = shot.ox + _dir.x * bestT;
        entry.y = shot.oy + _dir.y * bestT;
        entry.z = shot.oz + _dir.z * bestT;
      }
    }
    targets.fill(null, 0, n);
    for (const e of tally) damageDummy(e.d, Math.round(e.dmg), def.id, e.zone, e.x, e.y, e.z, shot.ox, shot.oy, shot.oz);
    for (const [index, amount] of props) damageProp(index, amount);
  }

  /**
   * A bullet that hit a prop (CONTRACT 6.4b): the prop takes a share of the round's damage, and when
   * its hit points are gone it goes up - its solid stops stopping bullets, its blast hurts what is near
   * it, and the credit is the player whose shot set it off.
   * @param {number} index the map's prop index @param {number} amount
   */
  function damageProp(index, amount) {
    if (destroyedProps.has(index)) return;
    const prop = ctx.mapDef?.props?.[index];
    const def = prop ? PROPS[prop.type] : null;
    if (!def || !def.hp) return;
    const left = (propHp.get(index) ?? def.hp) - amount;
    if (left > 0) {
      propHp.set(index, left);
      return;
    }
    propHp.delete(index);
    destroyedProps.add(index);
    blowProp(index, prop, def);
  }

  /**
   * The prop goes up: the event (the client hollows its own world and plays the blast), and the blast
   * itself - what is near it takes the damage, by distance and by how much of the body it can reach.
   * @param {number} index the map's prop index @param {any} prop the map's prop @param {any} def its definition
   */
  function blowProp(index, prop, def) {
    const y = prop.y + Math.min(def.size[1], 2.2) * 0.5;
    emit({ type: 'propblown', prop: index, x: prop.x, y, z: prop.z, by: LOCAL_ID });
    const blast = {
      radius: PROP_BLAST.radius * def.blast,
      innerRadius: PROP_BLAST.innerRadius * def.blast,
      maxDamage: PROP_BLAST.maxDamage * def.blast,
      minDamage: PROP_BLAST.minDamage * def.blast,
    };
    for (const d of dummies) {
      if (!d.alive || !d.enemy) continue;
      const chest = d.y + chestHeight(0);
      const dist = Math.hypot(d.x - prop.x, chest - y, d.z - prop.z);
      if (dist >= blast.radius) continue;
      const open = exposure(prop.x, y, prop.z, d.x, d.y, d.z, 0, d.yaw, 0, RAY.SHOT);
      damageDummy(d, Math.round(explosionDamage(blast, dist, open)), 'prop', ZONE.NONE, d.x, chest, d.z, prop.x, y, prop.z);
    }
    const s = local();
    if (g.local.hasEntity() && s.alive) {
      zoneCenter(zonePt, s.x, s.y, s.z, s.crouchT, ZONE.TORSO, s.yaw, s.lean);
      const dist = Math.hypot(zonePt.x - prop.x, zonePt.y - y, zonePt.z - prop.z);
      if (dist < blast.radius) {
        const open = exposure(prop.x, y, prop.z, s.x, s.y, s.z, s.crouchT, s.yaw, s.lean, RAY.SHOT);
        damageLocal(Math.round(explosionDamage(blast, dist, open)), LOCAL_ID, 'prop', zonePt.x, zonePt.y, zonePt.z, prop.x, y, prop.z);
      }
    }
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
      const amount = meleeDamage(kind, s.x, s.z, best.x, best.z, best.yaw);
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.PLAYER, x: knife.x, y: knife.y, z: knife.z, surface: -1, victim: best.id, kill: best.health - amount <= 0, kind });
      damageDummy(best, amount, 'knife', ZONE.TORSO, knife.x, knife.y, knife.z, ex, ey, ez);
    } else if (ctx.world.raycast(ex, ey, ez, ax, ay, az, reach, RAY.BULLET, ray)) {
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.WORLD, x: ray.x, y: ray.y, z: ray.z, surface: ray.surface, victim: 0, kill: false, kind });
    } else {
      emit({ type: 'melee', id: LOCAL_ID, hit: HIT_KIND.NONE, x: ex + ax * reach, y: ey + ay * reach, z: ez + az * reach, surface: -1, victim: 0, kill: false, kind });
    }
  }

  /** Fraction of a body visible from a blast: feet, chest, head. */
  /** The server's blast exposure (combat.js fragOne/propBlastOne): the feet, and the chest and head of the body as it is, leaned or not. A prop blast uses RAY.SHOT so the hollowed wreck does not shield it. */
  function exposure(cx, cy, cz, x, y, z, crouchT, yaw, lean, mask = RAY.BULLET) {
    const world = ctx.world;
    let open = 0;
    if (world.lineOfSight(cx, cy, cz, x, y + 0.2, z, mask)) open++;
    zoneCenter(zonePt, x, y, z, crouchT, ZONE.TORSO, yaw, lean);
    if (world.lineOfSight(cx, cy, cz, zonePt.x, zonePt.y, zonePt.z, mask)) open++;
    zoneCenter(zonePt, x, y, z, crouchT, ZONE.HEAD, yaw, lean);
    if (world.lineOfSight(cx, cy, cz, zonePt.x, zonePt.y, zonePt.z, mask)) open++;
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
      world.moveBox(o.x, o.y, o.z, MOVE.HULL_HALF, MOVE.HULL_STAND, d.home.x - o.x, 0, d.home.z - o.z, MOVE.STEP_UP, _placed);
      d.home = { x: _placed.x, y: _placed.y, z: _placed.z, yaw: d.home.yaw };
      d.x = _placed.x;
      d.y = _placed.y;
      d.z = _placed.z;
    }
    recordPoses();
  }

  // ------------------------------------------------------------------ tick ---
  /**
   * One authoritative tick, right after the local player's predicted step.
   * @param {import('../../../shared/types.js').SimOut} out what that step produced
   * @param {ReturnType<import('./tracerClip.js').createClipResults>} clip the client's cosmetic
   *   tracer clip: only what stops the tracers. The hits are retraced (resolveShot), never read here.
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
      // QUICK_DRAW: a chosen switch's switchEnd stamps drawnAt (server/matchPlayers.js runCmd).
      if (out.switchStart) {
        drawTo = out.switchTo;
        drawAskSteps = 0;
      } else if (drawTo >= 0) {
        drawAskSteps += 1;
      }
      if (out.switchEnd) {
        if (drawTo >= 0 && drawTo === s.slot && drawAskSteps <= QUICK_DRAW_ASK_STEPS) drawnAt = time;
        drawTo = -1;
      }
      if (out.fired) resolveShot(out.shot);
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
        if (d.pit ? d.walk > 0 : opts.moving && d.enemy) strafe(d, time, world);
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
    // The tick's poses: what the next tick's shots are retraced against (the server's history record).
    recordPoses();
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
    dispose() {
      disposed = true;
      knifeLab = null;
    },
  };
}
