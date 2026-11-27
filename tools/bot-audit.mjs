// Bot audit (bots-2, after a read-only audit of 2026-11-26): plays in-process bot-only matches (the real
// server Match, the real bots and shared simulation, a synthetic clock, no sockets) and records what a
// newcomer notices about the bots: finishing downed players (RISE), headshot eliminations, footwork
// (standing still, strafe reversals), awareness of being shot from behind, grenade dodges, plus the
// guards (reaction and first shot, accuracy, kill rates, spawn kills, clumping, idle / wall-push / orbit
// rates, fire without sight). One JSON per cell; tools/bot-audit-report.mjs prints the verdict.
// bots-3 adds: bots standing passive near a downed enemy (no fight target, no errand, >= 2 s), the finisher's
// distance when it is first assigned and when it first fires on a downed enemy (far downs: 15 m+), and the time
// from a spawn (and from the start of the live phase) to first contact. Lane shares and 4 m cell coverage come
// from the per-cluster visits the JSON already holds (the report works them out).
//
//   node tools/bot-audit.mjs <map> <mode> <tier> <seed> <minutes> [probe=none|proxy|idle|mid] [--out=<dir>]
//   node tools/bot-audit.mjs --grid [--shift=<n>] [--out=<dir>]   the audit's 30 cells and a frozen newcomer at spawn, one
//        child process each (--shift adds n to every cell's seed: more matches for the same cells; --probe=<p> plays
//        only that probe's cells, --mode=<m> and --tier=<t> those of one mode or tier; --resume skips cells whose JSON is already there)
//
// probe: none = 8 bots (4 v 4); proxy = 7 bots plus a weak-human model (the bot code with a skill table under
// recruit); idle / mid = 7 bots plus a frozen newcomer (at its spawn / moved to mid-map on every spawn).
// Output goes to <dir> (default: the OS temp folder's unkneel-bot-audit), never into the repo.
// Runs at the lowest CPU priority, one cell at a time: the live game may share the machine.
import { setPriority, tmpdir } from 'node:os';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

try { setPriority(19); } catch { /* not permitted */ }
const imp = (p) => import(new URL(`../${p}`, import.meta.url).href);
const outArg = process.argv.find((a) => a.startsWith('--out='));
const OUT = outArg ? outArg.slice(6) : join(tmpdir(), 'unkneel-bot-audit');
mkdirSync(OUT, { recursive: true });

/** The audit's cells: the RISE grid (newcomer-weighted) and the Team Deathmatch tier grid. */
const GRID = [
  ...[['drydock', 'recruit', 1, 4, 'mid'], ['drydock', 'recruit', 1, 4, 'none'], ['drydock', 'recruit', 1, 5, 'proxy'], ['drydock', 'recruit', 2, 4, 'mid'],
    ['drydock', 'recruit', 2, 4, 'none'], ['drydock', 'recruit', 2, 5, 'proxy'], ['drydock', 'recruit', 3, 5, 'proxy'], ['drydock', 'regular', 1, 4, 'mid'],
    ['drydock', 'regular', 1, 4, 'none'], ['drydock', 'regular', 1, 4, 'proxy'], ['drydock', 'veteran', 1, 4, 'none'], ['railyard', 'recruit', 1, 4, 'none'],
    ['railyard', 'recruit', 1, 4, 'proxy'], ['railyard', 'recruit', 2, 4, 'none'], ['railyard', 'regular', 1, 4, 'none'], ['railyard', 'veteran', 1, 4, 'none'],
    ['sandhaven', 'recruit', 1, 4, 'none'], ['sandhaven', 'recruit', 1, 4, 'proxy'], ['sandhaven', 'recruit', 2, 4, 'none'], ['sandhaven', 'regular', 1, 4, 'none'],
    ['sandhaven', 'veteran', 1, 4, 'none'], ['drydock', 'recruit', 1, 4, 'idle']].map(([m, t, s, min, p]) => [m, 'rise', t, s, min, p]),
  ...['drydock', 'sandhaven', 'railyard'].flatMap((m) => ['recruit', 'regular', 'veteran'].map((t) => [m, 'tdm', t, 1, 4, 'none'])),
];

if (process.argv.includes('--grid')) {
  const self = fileURLToPath(import.meta.url);
  const shiftArg = process.argv.find((a) => a.startsWith('--shift='));
  const shift = shiftArg ? Number(shiftArg.slice(8)) : 0;
  const probeArg = process.argv.find((a) => a.startsWith('--probe='));
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const tierArg = process.argv.find((a) => a.startsWith('--tier='));
  const resume = process.argv.includes('--resume');
  for (const cell of GRID) {
    const args = cell.map((v, i) => String(i === 3 ? v + shift : v));
    if (probeArg && args[5] !== probeArg.slice(8)) continue;
    if (modeArg && args[1] !== modeArg.slice(7)) continue;
    if (tierArg && args[2] !== tierArg.slice(7)) continue;
    if (resume && existsSync(join(OUT, `${args[0]}-${args[1]}-${args[2]}-${args[3]}-${args[5]}.json`))) continue;
    const r = spawnSync(process.execPath, ['--max-old-space-size=600', self, ...args, `--out=${OUT}`], { stdio: 'inherit' });
    if (r.status !== 0) {
      console.error(`cell ${cell.join(' ')} failed (${r.status})`);
      process.exitCode = 1;
    }
  }
  process.exit();
}

const [mapId = 'drydock', mode = 'rise', tier = 'recruit', seedArg = '1', minArg = '3', probe = 'none'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const SEED = Number(seedArg);
const MINUTES = Number(minArg);

const { initMaps, loadMap } = await imp('shared/maps/index.js');
const C = await imp('shared/constants.js');
const { TICK_MS, PHASE, TEAM, BUTTON, ZONE } = C;
const { angleDiff } = await imp('shared/math.js');
const { botLoadout } = await imp('shared/loadouts.js');
const bots = await imp('server/bots/index.js');
const { ensureNav } = await imp('server/bots/nav/cache.js');
const { ERRAND_NAMES } = await imp('server/bots/errands.js');
const { WEAPONS, CAUSE_IDS, EQUIPMENT_IDS } = await imp('shared/weapons.js');
const { WHY_NAMES } = await imp('server/bots/gun.js');
const { getSkill } = await imp('server/bots/skill.js');

await initMaps({ build: true });
const { Match } = await imp('server/match.js');
const mapDef = await loadMap(mapId);

const FRAG = EQUIPMENT_IDS.indexOf('frag');
const MOVEBITS = BUTTON.FORWARD | BUTTON.BACK | BUTTON.LEFT | BUTTON.RIGHT;
const nBots = probe === 'none' ? 8 : 7;
const settings = { mapId, mode, scoreLimit: 100000, timeLimit: 600, botCount: nBots, botDifficulty: tier, isPublic: false };
let time = 1000;
const match = new Match(null, { mapDef, settings, seed: SEED, startTime: time, bots });
const players = [];
for (let i = 1; i <= nBots; i++) {
  players.push(match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team: i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, loadout: botLoadout(i), conn: null, loaded: true }));
}
let probeP = null;
if (probe !== 'none') {
  const id = nBots + 1;
  probeP = match.addPlayer({ id, name: 'Probe', team: TEAM.BRAVO, isBot: true, loadout: botLoadout(id), conn: null, loaded: true });
  if (probe === 'proxy') {
    // Weak-human PROXY: the bot code with a skill table worse than recruit (a model, not a person).
    const bot = probeP.brain.bot;
    const D = Math.PI / 180;
    const skill = Object.freeze({
      ...getSkill('recruit'),
      reaction: 0.75, aimFreq: 3.6, aimDamp: 0.95, turnRate: 2.8, pursuit: 0.2, aimNoise: 3.4 * D, slop: 0.65, noiseSpeed: 0.2,
      lag: 0.32, lead: 0.05, recoilComp: 0, trigger: 3.0, burstScale: 2.4, pauseScale: 1.0, headAim: 0, strafe: 0.2, crouch: 0,
      coverHealth: 10, coverUse: 0.1, grenade: 0, memory: 3, hearing: 0.35, flinch: 4 * D, sprint: 0.8, tacSprint: 0.1,
    });
    bot.skill = bot.aim.skill = bot.gun.skill = bot.senses.skill = skill;
  } else {
    // A frozen newcomer (idle: at its spawn; mid: moved to the middle of the map on every spawn): stands where it spawns, never presses anything.
    probeP.brain = { think: () => ({ buttons: 0, yaw: probeP.state.yaw, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} };
  }
  players.push(probeP);
}
const entry = ensureNav(match.world, mapDef);
// The live server's nav cache is warm after the first match on a map (and its timer slices run in wall time,
// which a synthetic clock never yields to): build it fully first unless COLD=1.
const { pumpNav } = await imp('server/bots/nav/cache.js');
if (process.env.COLD !== '1') for (let t = 1; entry.builder; t++) pumpNav(entry, -t);
const api = match.api;
const grid = entry.grid;

let midSpot = null;
if (probe === 'mid') {
  let best = -1; let bd = Infinity;
  for (let c = 0; c < grid.clusterCount; c++) { if (!grid.cMain[c] || grid.cY[c] > 0.5) continue; const d = Math.hypot(grid.cX[c], grid.cZ[c]); if (d < bd && grid.cNodeStart[c + 1] - grid.cNodeStart[c] > 6) { bd = d; best = c; } }
  midSpot = { x: grid.cX[best], y: grid.cY[best], z: grid.cZ[best], yaw: Math.PI / 2 };
}
const label = (p) => (p === probeP ? probe : p.botDifficulty || tier);
const byId = new Map(players.map((p) => [p.id, p]));
const isBotP = (p) => p !== probeP || probe === 'proxy';

// ---------------------------------------------------------------- geometry of the map
const sa = mapDef.spawns.alpha;
const sb = mapDef.spawns.bravo;
const mean = (l, k) => l.reduce((a, s) => a + s[k], 0) / l.length;
const ax = mean(sa, 'x');
const bx = mean(sb, 'x');
const spawnC = { 1: { x: ax, z: mean(sa, 'z') }, 2: { x: bx, z: mean(sb, 'z') } };
let zmin = Infinity;
let zmax = -Infinity;
let xmin = Infinity;
let xmax = -Infinity;
const BANDS = ['alphaYard', 'alphaHalf', 'centre', 'bravoHalf', 'bravoYard'];
const LANES = ['north', 'middle', 'south'];
function band(x) {
  const u = (x - ax) / (bx - ax);
  return u < 0.12 ? 0 : u < 0.4 ? 1 : u < 0.6 ? 2 : u < 0.88 ? 3 : 4;
}
function lane(z) {
  const v = (z - zmin) / (zmax - zmin);
  return v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2;
}

// ---------------------------------------------------------------- per-player state
const RING5 = 300;
const RING3 = 180;
const S = new Map();
for (const p of players) {
  S.set(p.id, {
    id: p.id, label: label(p), aliveTicks: 0, downedTicks: 0, still: 0, stillLogged: false, push: 0, pushOn: false,
    flips: [], lastHead: NaN, lastHeadAt: 0, oscOn: false,
    px: new Float64Array(RING5), pz: new Float64Array(RING5), py: new Float64Array(RING5), seg: new Float64Array(RING5), path: 0, run: 0,
    head: new Float64Array(RING5), turnTravel: 0, lastTravel: NaN,
    dyaw: new Float64Array(RING3), turn: 0, lastYaw: 0,
    orbitOn: false, loopOn: false, spinOn: false, spawnAt: -1e9, spawnX: 0, spawnZ: 0, lastFleeAt: -1e9,
    kills: 0, deaths: 0, drops: 0, downs: 0, shots: 0, hits: 0,
    passive: 0, contactDone: true,
  });
}

// ---------------------------------------------------------------- tallies
const T = {
  liveTicks: 0,
  stillEp: {}, stillSec: {}, stillLog: [],
  pushEp: {}, pushSec: {}, pushLog: [],
  oscEp: { fight: 0, other: 0 }, oscLog: [],
  orbit: 0, orbitCircle: 0, loop: 0, spin: 0, spinBlind: 0, motionLog: [],
  area: Array.from({ length: 5 }, () => [0, 0, 0]), areaSamples: 0,
  clusterVisits: null,
  clumpSamples: 0, clumped: 0, clumpSamplesLate: 0, clumpedLate: 0,
  shots: [], // [label, distBucket, latBucket, hit(0/1), head(0/1), onTarget, targetDowned, shooterDowned]
  unseenHits: 0, gunHits: 0, unseenLog: [], fireBlind: 0, fireTicks: 0,
  react: [], expo: [],
  kills: [], downs: [], finishingHit: 0, finishingDropped: 0, finishingDroppedBy: {},
  blind: [], sound: [], frag: [], throws: {}, explodes: 0,
  activityTicks: {}, whyTicks: {},
  navReadyTick: -1, firstLiveTick: -1, errors: [],
  // bots-3: passive near a downed enemy (episodes >= 2 s, by tier), what bots near one do (ticks by tier:category),
  // first contact (ms after the live phase starts: first enemy noticed, first shot), each life's spawn -> first notice.
  passiveEp: {}, passiveLog: [], nearDowned: {}, firstNotice: -1, firstFire: -1, lifeContact: [],
};
for (const p of players) T.activityTicks[label(p)] = {};

function ctx(p) {
  const bot = p.brain.bot;
  const st = p.state;
  if (!bot) return { at: [+st.x.toFixed(1), +st.y.toFixed(1), +st.z.toFixed(1)] };
  const r = bot.route;
  return {
    id: p.id, tier: label(p), act: bot.activity, errand: ERRAND_NAMES[bot.errand], route: r.state, wp: `${r.index}/${r.cur.count}`, planning: r.planning,
    stall: +r.stall.toFixed(2), target: bot.targetId, fight: bot.fightId, style: bot.style, holding: bot.holding, scan: bot.scanUntil > match.time,
    throwing: bot.throwPhase, scramble: bot.scrambleUntil > match.time, coverActive: bot.cover.active, why: WHY_NAMES[bot.gun.why],
    at: [+st.x.toFixed(1), +st.y.toFixed(1), +st.z.toFixed(1)], band: BANDS[band(st.x)], lane: LANES[lane(st.z)], speed: +Math.hypot(st.vx, st.vz).toFixed(2),
    buttons: p.lastCmd.buttons, onGround: st.onGround, crouch: +st.crouchT.toFixed(2), reload: st.reloadPhase, downed: st.downed,
  };
}
const inc = (o, k, v = 1) => { o[k] = (o[k] || 0) + v; };
const yawTo = (fx, fz, tx, tz) => Math.atan2(-(tx - fx), -(tz - fz));
const distB = (d) => (d < 8 ? 0 : d < 20 ? 1 : d < 40 ? 2 : 3);

// ---------------------------------------------------------------- episodic trackers
const vis = new Map(); // reaction: key b*256+e
const expo = new Map(); // raw LOS exposure
const downs = new Map(); // open downs by victim id
const blindOpen = new Map(); // victim id -> rec
const soundOpen = [];
const soundLast = new Map();

function closeVis(key, ep, outcome) {
  vis.delete(key);
  T.react.push([ep.label, +ep.d.toFixed(1), ep.free ? 1 : 0, ep.noticedAt ? ep.noticedAt - ep.t0 : -1, ep.firedAt ? ep.firedAt - ep.t0 : -1, outcome, ep.prot ? 1 : 0]);
}
function closeExpo(key, ex, outcome) {
  expo.delete(key);
  T.expo.push([ex.label, +ex.d.toFixed(1), ex.lastLos - ex.t0, ex.fireAt ? ex.fireAt - ex.t0 : -1, ex.front ? 1 : 0, ex.enemyFirst ? 1 : 0, outcome, ex.free ? 1 : 0]);
}

// ---------------------------------------------------------------- events
let curShot = null;
/**
 * A bot went down or died at the hands of `byPid`: was it dropped by a third party within 2 s of last finishing
 * (fight target a downed enemy), and if the killer is on its knees (a rise), what was the victim doing?
 */
function afterLoss(vic, byPid, now, kind) {
  if (!vic || !vic.brain.bot) return;
  const vs = S.get(vic.id);
  const bot = vic.brain.bot;
  if (vs && now - (vs.finishingAt ?? -1e9) < 2000 && byPid !== vs.finishingId && byPid !== vic.id) inc(T.finDropRecent ||= {}, vs.label);
  const killer = byId.get(byPid);
  if (killer && killer !== vic && killer.state.downed) {
    const d = Math.hypot(killer.state.x - vic.state.x, killer.state.z - vic.state.z);
    (T.kneelerVictims ||= []).push({
      kind, label: vs ? vs.label : '?', d: +d.toFixed(1), onIt: bot.fightId === byPid ? 1 : 0, finisher: bot.senses.finishId === byPid ? 1 : 0,
      closing: bot.closeId === byPid ? 1 : 0, style: bot.style, errand: ERRAND_NAMES[bot.errand], hp: vic.state.health,
    });
  }
}
const lastFin = new Map();
const { createRayHit } = await imp('shared/sim/world.js');
const _rh = createRayHit();
let curExplode = null;
const emit = match.emit.bind(match);
match.emit = (ev) => {
  const now = match.time;
  const type = ev.type;
  if (type !== 'hit' && type !== 'down' && type !== 'finish' && type !== 'kill' && type !== 'rise') { curShot = null; curExplode = null; }
  if (type === 'spawn') {
    const s = S.get(ev.id);
    if (s) { s.spawnAt = now; s.spawnX = ev.x; s.spawnZ = ev.z; s.contactDone = false; }
    if (probe === 'mid' && probeP && ev.id === probeP.id && midSpot) { const st = probeP.state; st.x = midSpot.x; st.y = midSpot.y; st.z = midSpot.z; st.vx = st.vy = st.vz = 0; st.yaw = midSpot.yaw; }
  } else if (type === 'fire') {
    const shooter = byId.get(ev.id);
    const s = S.get(ev.id);
    if (shooter && s && match.phase === PHASE.LIVE) {
      s.shots++;
      if (T.firstFire < 0) T.firstFire = (match.tick - T.firstLiveTick) * TICK_MS;
      const bot = shooter.brain.bot;
      const tid = bot ? bot.fightId : 0;
      const tgt = tid ? byId.get(tid) : null;
      let d = -1;
      let lat = -1;
      let tDowned = 0;
      if (tgt) {
        const a = shooter.state;
        const t = tgt.state;
        const dx = t.x - a.x;
        const dz = t.z - a.z;
        d = Math.hypot(dx, dz, t.y - a.y);
        const flat = Math.hypot(dx, dz) + 1e-6;
        lat = Math.abs(t.vx * (-dz / flat) + t.vz * (dx / flat));
        tDowned = t.downed ? 1 : 0;
        // reaction / exposure: first shot at this enemy
        const key = ev.id * 256 + tid;
        const ep = vis.get(key);
        if (ep && !ep.firedAt) { ep.firedAt = now; closeVis(key, ep, 'fired'); }
        const ex = expo.get(key);
        if (ex && !ex.fireAt) { ex.fireAt = now; closeExpo(key, ex, 'shot'); }
        // the enemy's exposure toward this shooter: it was shot at first
        const ex2 = expo.get(tid * 256 + ev.id);
        if (ex2 && !ex2.fireAt) ex2.enemyFirst = true;
        // downed bookkeeping
        const dn = downs.get(tid);
        if (dn) {
          dn.shots++;
          dn.shooters.add(ev.id);
          if (now < dn.graceEnd) dn.graceShots++;
          // bots-3: the assigned finisher's first shot at it: how far, and why from there.
          if (bot && bot.senses.finishId === tid && dn.finFireD < 0) {
            dn.finFireD = +Math.hypot(dx, dz).toFixed(1);
            if (!dn.assignAt) { dn.assignAt = now; dn.assignD = dn.finFireD; dn.assignTier = label(shooter); }
            dn.finFireTier = label(shooter);
            const sst = shooter.state;
            const why = dn.finFireD <= bot.skill.finishFrom + 0.25 ? 'near' : bot.errand === 6 || bot.cover.active ? 'cover'
              : bot.senses.attackerId === tid && now - bot.senses.hurtAt < 1500 ? 'shotAt' : now < tgt.firingUntil ? (Math.abs(angleDiff(t.yaw, yawTo(t.x, t.z, shooter.state.x, shooter.state.z))) < 0.35 ? 'firingAt' : 'firingElse')
                : sst.health < 50 ? 'hurt' : bot.closeLate ? 'late' : bot.gun.outranged ? 'outranged' : 'other';
            dn.finFireWhy = why;
            // A far first shot: where, and what the finisher was doing (a real position for a test).
            if (why !== 'near' && dn.assignD >= 15 && (T.farFireLog ||= []).length < 30) {
              T.farFireLog.push({ fwhy: why, assignD: dn.assignD, closeLate: bot.closeLate, hp: sst.health, sinceAssign: now - dn.assignAt, sinceClose: now - bot.closeSince, victim: [+t.x.toFixed(1), +t.y.toFixed(1), +t.z.toFixed(1)], ...ctx(shooter) });
            }
          }
        }
        // blindside: the hit bot fires back at its attacker
        const bl = blindOpen.get(ev.id);
        if (bl && tid === bl.attacker && !bl.firedAt) bl.firedAt = now;
      }
      if (shooter.state.downed) {
        const dn = downs.get(ev.id);
        if (dn) dn.firedBack++;
      }
      curShot = { burst: shooter.state.burstShots, np: bot ? +bot.aim.noisePitch.toFixed(4) : 0, hp: bot ? +(bot.aim.handPitch - bot.aim.prevPitchT).toFixed(4) : 0, sh: bot ? Math.round(now - bot.senses.hurtAt) : -1, aimZone: bot ? bot.aimZone : -1, chest: bot ? (bot.chestClear ? 1 : 0) : -1, label: s.label, d, lat, hit: 0, head: 0, onTarget: 0, tDowned, sDowned: shooter.state.downed ? 1 : 0, shooter: ev.id, tid };
      T.shots.push(curShot);
      // sound: enemies within earshot that do not know about the shooter and look away
      for (const b of players) {
        if (!isBotP(b) || b.id === ev.id || !b.state.alive || b.state.downed || !api.isEnemy(b.id, ev.id)) continue;
        const bb = b.brain.bot;
        if (!bb || bb.fightId || bb.targetId || bb.senses.noticed[ev.id]) continue;
        const st = b.state;
        const dd = Math.hypot(ev.ox - st.x, ev.oz - st.z);
        if (dd > 35 || dd < 3) continue;
        const a0 = Math.abs(angleDiff(st.yaw, yawTo(st.x, st.z, ev.ox, ev.oz)));
        if (a0 < 1.2) continue;
        if (now - (soundLast.get(b.id) || -1e9) < 3000) continue;
        soundLast.set(b.id, now);
        soundOpen.push({ b: b.id, src: ev.id, x: ev.ox, z: ev.oz, check: now + 1500, label: label(b), a0, d: dd });
      }
    }
  } else if (type === 'hit') {
    const att = byId.get(ev.attacker);
    const vic = byId.get(ev.victim);
    const cause = CAUSE_IDS[ev.cause];
    const gun = !!WEAPONS[cause];
    if (curShot && ev.attacker === curShot.shooter && gun) {
      if (!curShot.hit) {
        curShot.hit = 1;
        curShot.head = ev.zone === ZONE.HEAD ? 1 : 0;
        curShot.onTarget = ev.victim === curShot.tid ? 1 : 0;
        const s = S.get(ev.attacker);
        if (s) s.hits++;
      }
    }
    if (att && vic && gun && ev.attacker !== ev.victim) {
      T.gunHits++;
      if (!api.canSee(ev.attacker, ev.victim)) {
        T.unseenHits++;
        if (T.unseenLog.length < 15) T.unseenLog.push({ att: ctx(att), vic: [+vic.state.x.toFixed(1), +vic.state.y.toFixed(1), +vic.state.z.toFixed(1)], zone: ev.zone, mask: api.sightMask(ev.attacker, ev.victim) });
      }
    }
    if (curExplode && cause === 'frag') {
      const r = curExplode.get(ev.victim);
      if (r) r.dmg += ev.dmg;
      else curExplode.set(ev.victim, { victim: ev.victim, label: vic ? label(vic) : '?', enemy: api.isEnemy(ev.attacker, ev.victim) ? 1 : ev.attacker === ev.victim ? 2 : 0, fleeing: 0, dmg: ev.dmg, out: 1 });
    }
    // RISE: a bot busy finishing a downed enemy is hit by somebody else
    if (vic && vic.brain.bot && att && ev.attacker !== ev.victim) {
      const fid = vic.brain.bot.fightId;
      if (fid && fid !== ev.attacker && downs.has(fid)) T.finishingHit++;
    }
    // blindside hit on a bot by an enemy it has not noticed, from outside its view cone
    if (vic && isBotP(vic) && att && ev.attacker !== ev.victim && gun && vic.state.alive && !ev.fatal && !vic.state.downed && !blindOpen.has(ev.victim)) {
      const bot = vic.brain.bot;
      const st = vic.state;
      const off = Math.abs(angleDiff(st.yaw, yawTo(st.x, st.z, ev.sx, ev.sz)));
      if (Math.cos(off) < bot.skill.fovCos && !bot.senses.noticed[ev.attacker]) {
        blindOpen.set(ev.victim, { t0: now, attacker: ev.attacker, sx: ev.sx, sz: ev.sz, label: label(vic), fighting: bot.fightId ? 1 : 0, act: bot.activity, off, turnedAt: 0, noticedAt: 0, firedAt: 0 });
      }
    }
  } else if (type === 'down') {
    const vic = byId.get(ev.id);
    downs.set(ev.id, { id: ev.id, label: vic ? label(vic) : '?', t0: now, graceEnd: now + C.RISE.GRACE * 1000, by: ev.by, shots: 0, graceShots: 0, shooters: new Set(), firedBack: 0, hitsBack: 0, seenTicks: 0, anySeenTicks: 0, targetedTicks: 0, nearTicks: 0, end: '', endAt: 0, assignAt: 0, assignD: -1, assignTier: '', lastAssignedAt: -1e9, finMinD: -1, finFireD: -1, finFireTier: '', finFireWhy: '', assignedEnd: 0 });
    const s = S.get(ev.id);
    if (s) s.downs++;
    const by = S.get(ev.by);
    if (by && ev.by !== ev.id) by.drops++;
    if (vic && vic.brain.bot) {
      const fid = vic.brain.bot.fightId;
      if (fid && downs.has(fid) && fid !== ev.id) { T.finishingDropped++; inc(T.finishingDroppedBy, label(vic)); inc(T.finDropWho ||= {}, `${label(vic)}:${ev.by === fid ? 'byTarget' : 'byOther'}`); }
    }
    if (blindOpen.has(ev.id)) { const bl = blindOpen.get(ev.id); bl.end = 'downed'; T.blind.push(bl); blindOpen.delete(ev.id); }
    afterLoss(vic, ev.by, now, 'down');
  } else if (type === 'rise' || type === 'finish') {
    if (type === 'finish') lastFin.set(ev.id, { at: now, bleed: !!ev.bleed });
    const dn = downs.get(ev.id);
    if (dn) {
      dn.end = type === 'rise' ? 'rise' : ev.bleed ? 'bleed' : 'finish';
      dn.endAt = now;
      dn.assignedEnd = now - dn.lastAssignedAt < 1000 ? 1 : 0;
      dn.finisher = type === 'finish' ? ev.by : 0;
      downs.delete(ev.id);
      T.downs.push({ ...dn, shooters: dn.shooters.size });
    }
  } else if (type === 'kill') {
    const vic = byId.get(ev.victim);
    const vs = S.get(ev.victim);
    const ks = S.get(ev.killer);
    if (vs) vs.deaths++;
    if (ks && ev.killer !== ev.victim) ks.kills++;
    if (vs && match.phase === PHASE.LIVE) {
      const kp = byId.get(ev.killer);
      const kst = kp ? kp.state : null;
      const team = vic.state.team;
      const enemySpawn = kst ? Math.hypot(kst.x - spawnC[team].x, kst.z - spawnC[team].z) : -1;
      T.kills.push([label(vic), kp ? label(kp) : '-', now - vs.spawnAt, +Math.hypot(ev.x - vs.spawnX, ev.z - vs.spawnZ).toFixed(1), +enemySpawn.toFixed(1), ev.headshot ? 1 : 0, +(ev.dist || 0).toFixed(1), CAUSE_IDS[ev.cause], lastFin.get(ev.victim)?.at === now ? (lastFin.get(ev.victim).bleed ? 'bleed' : 'finish') : 'direct']);
    }
    if (vic && vic.brain.bot && !downs.has(ev.victim) && lastFin.get(ev.victim)?.at !== now) {
      const fid = vic.brain.bot.fightId;
      if (fid && downs.has(fid)) { T.finishingDropped++; inc(T.finishingDroppedBy, label(vic)); inc(T.finDropWho ||= {}, `${label(vic)}:${ev.killer === fid ? 'byTarget' : 'byOther'}`); }
    }
    if (blindOpen.has(ev.victim)) { const bl = blindOpen.get(ev.victim); bl.end = 'died'; T.blind.push(bl); blindOpen.delete(ev.victim); }
    if (vic && !vic.state.downed && lastFin.get(ev.victim)?.at !== now) afterLoss(vic, ev.killer, now, 'kill');
  } else if (type === 'throw') {
    const tp = byId.get(ev.id);
    if (tp) inc(T.throws, `${label(tp)}:${EQUIPMENT_IDS[ev.kind]}`);
  } else if (type === 'explode') {
    if (ev.kind === FRAG) {
      T.explodes++;
      curExplode = new Map();
      for (const p of players) {
        const st = p.state;
        if (!p.hasEntity || !st.alive) continue;
        const d = Math.hypot(st.x - ev.x, st.z - ev.z);
        if (d > 6.5 || Math.abs(st.y - ev.y) > 3) continue;
        const s = S.get(p.id);
        curExplode.set(p.id, { victim: p.id, label: label(p), enemy: api.isEnemy(ev.owner, p.id) ? 1 : ev.owner === p.id ? 2 : 0, fleeing: now - s.lastFleeAt < 2500 ? 1 : 0, dmg: 0, d: +d.toFixed(1), downed: st.downed ? 1 : 0, out: 0 });
      }
      T.frag.push(curExplode);
    }
  }
  emit(ev);
};
match.brainFailed = (p, err) => {
  T.errors.push(String((err && err.stack) || err).slice(0, 400));
  p.brain = { think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} };
};
// FIRE pressed without sight (the harness's hard rule)
for (const p of players) {
  if (!p.brain.bot) continue;
  const brain = p.brain;
  const think = brain.think.bind(brain);
  brain.think = (dt) => {
    const out = think(dt);
    if (out.buttons & BUTTON.FIRE && match.phase === PHASE.LIVE) {
      T.fireTicks++;
      const t = brain.bot.fightId;
      if (!t || !api.canSee(p.id, t)) T.fireBlind++;
    }
    return out;
  };
}

// ---------------------------------------------------------------- run
const want = Math.round((MINUTES * 60000) / TICK_MS);
const wall0 = Date.now();
let guard = want + 6000;
while (T.liveTicks < want && guard-- > 0 && !match.ended) {
  time += TICK_MS;
  match.step(time);
  if (T.navReadyTick < 0 && grid.ready) T.navReadyTick = match.tick;
  if (match.phase === PHASE.POST) break;
  if (match.phase !== PHASE.LIVE) continue;
  if (T.firstLiveTick < 0) T.firstLiveTick = match.tick;
  if (zmin === Infinity && grid.ready) {
    for (let c = 0; c < grid.clusterCount; c++) {
      if (!grid.cMain[c]) continue;
      zmin = Math.min(zmin, grid.cZ[c]); zmax = Math.max(zmax, grid.cZ[c]);
      xmin = Math.min(xmin, grid.cX[c]); xmax = Math.max(xmax, grid.cX[c]);
    }
    T.clusterVisits = new Float64Array(grid.clusterCount);
  }
  T.liveTicks++;
  const now = match.time;
  const sample = T.liveTicks % 6 === 0;

  for (const p of players) {
    const s = S.get(p.id);
    const st = p.state;
    const bot = p.brain.bot;
    if (!st.alive || !p.hasEntity) { s.run = 0; s.still = 0; s.push = 0; s.pushOn = false; s.flips.length = 0; s.oscOn = false; continue; }
    s.aliveTicks++;
    if (st.downed) { s.downedTicks++; s.still = 0; s.push = 0; s.pushOn = false; s.run = 0; continue; }
    const speed = Math.hypot(st.vx, st.vz);
    if (bot && isBotP(p)) {
      if (bot.fightId || bot.targetId) s.lastEngagedAt = now;
      if (bot.fightId && downs.has(bot.fightId)) {
        s.finishingAt = now;
        s.finishingId = bot.fightId;
      }
      if (bot.fleeUntil > now) s.lastFleeAt = now;
      inc(T.activityTicks[s.label], bot.scrambleUntil > now ? 'scramble' : bot.activity);
      if (bot.fightId) inc(T.whyTicks, `${s.label}:${WHY_NAMES[bot.gun.why]}`);
      // ---- bots-3: first contact of this life (an enemy noticed), and the live phase's first
      if (bot.senses.contacts > 0) {
        if (!s.contactDone) { s.contactDone = true; T.lifeContact.push([s.label, Math.round(now - s.spawnAt)]); }
        if (T.firstNotice < 0) T.firstNotice = (match.tick - T.firstLiveTick) * TICK_MS;
      }
      // ---- bots-3: near (< 12 m) a downed enemy past its grace and not finishing it: what does it do?
      let near = null;
      let nearD = Infinity;
      for (const e of players) {
        if (e === p || !e.state.alive || !e.state.downed || !api.isEnemy(p.id, e.id)) continue;
        const dn = downs.get(e.id);
        if (!dn || now < dn.graceEnd) continue;
        const d = Math.hypot(e.state.x - st.x, e.state.z - st.z);
        if (d < 12 && d < nearD) { nearD = d; near = e; }
      }
      // ---- bots-3: where fights start (band, lane, the errand in hand) and how pushes start (lane, waypoint or not)
      if (bot.fightId && !s.inFight) inc(T.fightStart ||= {}, `${BANDS[band(st.x)]}|${LANES[lane(st.z)]}|${ERRAND_NAMES[bot.errand]}`);
      s.inFight = !!bot.fightId;
      if (bot.errand === 1 && s.lastErrand !== 1) inc(T.pushStart ||= {}, `${bot.pushLane ?? -1}:${bot.viaNode >= 0 ? 'via' : 'direct'}`);
      s.lastErrand = bot.errand;
      // ---- bots-3: what kind of push (answering a lead, toward the enemy spawn, old news)
      if (bot.errand === 1) {
        const es = spawnC[st.team === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA];
        inc(T.pushKind ||= {}, `${s.label}:${bot.respondingTo > 0 ? 'lead' : es && Math.hypot(bot.goalX - es.x, bot.goalZ - es.z) < 16 ? 'spawn' : 'old'}`);
      }
      // A visible stand: near a downed enemy, nobody to fight, not moving, >= 2 s, whatever the errand (the cross-check).
      if (near && bot.fightId !== near.id && !bot.fightId && !bot.targetId && Math.hypot(st.vx, st.vz) < 0.25) {
        s.vpassive = (s.vpassive || 0) + 1;
        if (s.vpassive === 120) inc(T.standNearDowned ||= {}, `${s.label}:${bot.errand ? ERRAND_NAMES[bot.errand] + (bot.holding ? '+hold' : '') : 'none'}`);
      } else s.vpassive = 0;
      // With a mate finishing it and nobody to fight: eyes on the kneeling body, or out where trouble would come from?
      if (near && bot.fightId !== near.id && !bot.fightId && !bot.targetId) {
        const mate = players.some((q) => q !== p && q.brain.bot && q.state.alive && !q.state.downed && q.brain.bot.senses.finishId === near.id);
        if (mate) {
          const bodyYaw = yawTo(st.x, st.z, near.state.x, near.state.z);
          const atBody = Math.abs(angleDiff(st.yaw, bodyYaw)) < 0.6;
          inc(T.nearFace ||= {}, `${s.label}:${bot.holding ? (bot.errand === 6 ? 'cover' : 'hold') : 'other'}:${atBody ? 'body' : 'away'}`);
          // A guard (errand 9): on its own outward heading, on an alert look, or elsewhere; and is "out" the body's way anyway?
          if (bot.errand === 9) {
            const look = bot.lookUntil > now ? 'alert' : Math.abs(angleDiff(st.yaw, bot.holdYaw)) < 0.75 ? 'out' : 'off';
            inc(T.guardFace ||= {}, `${look}${Math.abs(angleDiff(bot.holdYaw, bodyYaw)) < 0.6 ? '+outIsBody' : ''}`);
          }
          // In cover: is the spot it watches the kneeling body, and has it turned its watch out?
          if (bot.errand === 6 && bot.holding) {
            const onBody = Math.hypot(bot.threatX - near.state.x, bot.threatZ - near.state.z) < 3;
            inc(T.coverWatch ||= {}, `${onBody ? 'watchBody' : 'watchElse'}${bot.guardedId === near.id ? '+turned' : ''}`);
          }
        }
      }
      if (near && bot.fightId !== near.id) {
        const cat = bot.fightId ? 'fight' : bot.targetId ? 'target' : bot.errand !== 0 ? `${ERRAND_NAMES[bot.errand]}${bot.holding ? '+hold' : ''}`
          : `none${bot.scanUntil > now ? '+scan' : ''}${bot.lookUntil > now ? '+look' : ''}${bot.throwPhase ? '+throw' : ''}${bot.cover.active ? '+coverSearch' : ''}`;
        inc(T.nearDowned, `${s.label}:${cat}`);
        if (!bot.fightId && !bot.targetId && bot.errand === 0) {
          s.passive++;
          if (s.passive === 120) {
            inc(T.passiveEp, s.label);
            if (T.passiveLog.length < 40) {
              const face = Math.abs(angleDiff(st.yaw, yawTo(st.x, st.z, near.state.x, near.state.z)));
              const fin = players.find((q) => q.brain.bot && q.state.alive && !q.state.downed && q.brain.bot.senses.finishId === near.id);
              T.passiveLog.push({ cat, d: +nearD.toFixed(1), faceDowned: +face.toFixed(2), finisher: fin ? fin.id : 0, finD: fin ? +Math.hypot(fin.state.x - near.state.x, fin.state.z - near.state.z).toFixed(1) : -1, ...ctx(p) });
            }
          }
        } else s.passive = 0;
      } else s.passive = 0;
    }
    if (p === probeP && (probe === 'idle' || probe === 'mid')) continue;
    // ---- standing still > 3 s
    if (speed < 0.25 && (T.liveTicks + p.id) % 30 === 0 && !(bot.fightId || bot.targetId)) {
      const cat = bot.holding ? (bot.errand === 6 ? 'in cover' : 'holding') : bot.scanUntil > now ? 'scan' : 'other';
      const ey = st.y + (st.crouchT > 0.5 ? 1.05 : 1.62);
      const fx = -Math.sin(st.yaw) * Math.cos(st.pitch); const fz = -Math.cos(st.yaw) * Math.cos(st.pitch); const fy = Math.sin(st.pitch);
      const hit = match.world.raycast(st.x, ey, st.z, fx, fy, fz, 1.5, C.RAY.BULLET, _rh);
      T.faceWall = T.faceWall || {};
      const fw = (T.faceWall[`${s.label}|${cat}`] ||= [0, 0]);
      fw[0]++; if (hit) fw[1]++;
      if (hit && cat === 'holding' && (T.faceWallLog ||= []).length < 15) T.faceWallLog.push(ctx(p));
    }
    if (speed < 0.25) {
      s.still++;
      if (s.still === 180) {
        const aiming = bot.fightId || bot.targetId;
        const cat = aiming ? `aiming:${bot.holding ? 'hold/cover' : bot.fightId ? (bot.style === 3 ? 'STAND' : 'style' + bot.style) : 'targetOnly'}:${WHY_NAMES[bot.gun.why]}:${st.weapons[st.slot] === 'longbow' ? 'scoped' : bot.fightId && bot.senses.finishId === bot.fightId ? 'finish' : 'gun'}` : bot.holding ? (bot.errand === 6 ? 'in cover' : 'holding') : bot.scanUntil > now ? 'scan' : bot.throwPhase ? 'throw' : bot.cover.active ? 'coverSearch' : `idle:${ERRAND_NAMES[bot.errand]}${bot.route.planning ? '+planning' : ''}`;
        s.stillCat = cat;
        inc(T.stillEp, `${s.label}|${cat}`);
        if (!aiming && !bot.holding && T.stillLog.length < 40) T.stillLog.push({ t: +((now - 0) / 1000).toFixed(1), sinceSpawn: now - s.spawnAt, ...ctx(p) });
      }
      if (s.still >= 180) inc(T.stillSec, `${s.label}|${s.stillCat}`, 1 / 60);
    } else s.still = 0;
    // ---- pushing into a wall: move keys held, on the ground, barely moving
    const keys = (p.lastCmd.buttons & MOVEBITS) !== 0;
    if (keys && st.onGround && speed < 0.5) {
      s.push++;
      if (s.push === 30) {
        const cat = bot.fightId ? 'fight' : bot.routeDriven ? 'route' : bot.scrambleUntil > now ? 'scramble' : 'other';
        s.pushCat = cat;
        inc(T.pushEp, `${s.label}|${cat}`);
        if (T.pushLog.length < 40) T.pushLog.push(ctx(p));
      }
      if (s.push >= 30) inc(T.pushSec, `${s.label}|${s.pushCat}`, 1 / 60);
    } else s.push = 0;
    // ---- oscillation: heading flips (> 130 deg between 0.1 s samples) more than 3 in 2 s
    if (sample) {
      if (speed > 0.8) {
        const h = Math.atan2(st.vx, st.vz);
        if (s.lastHead === s.lastHead && now - s.lastHeadAt < 500 && Math.abs(angleDiff(s.lastHead, h)) > 2.27) s.flips.push(now);
        s.lastHead = h;
        s.lastHeadAt = now;
      }
      while (s.flips.length && now - s.flips[0] > 2000) s.flips.shift();
      const osc = s.flips.length > 3;
      if (osc && !s.oscOn) {
        const k = bot.fightId ? 'fight' : 'other';
        T.oscEp[k]++;
        if (k === 'other' && T.oscLog.length < 30) T.oscLog.push(ctx(p));
        // In a fight: which stance (and errand) the bot was in when its heading kept flipping.
        if (k === 'fight') inc(T.oscFightBy ||= {}, `${s.label}:${['strafe', 'advance', 'backoff', 'stand'][bot.style]}:${ERRAND_NAMES[bot.errand]}${bot.strafeBlocked ? ':blocked' : ''}`);
      }
      s.oscOn = osc;
    }
    // ---- orbit / loop / spin (bot-motion.mjs definitions)
    const k = s.run % RING5;
    const j = s.run % RING3;
    if (s.run === 0) {
      s.px.fill(st.x); s.py.fill(st.y); s.pz.fill(st.z); s.seg.fill(0); s.path = 0; s.head.fill(0); s.turnTravel = 0; s.lastTravel = NaN;
      s.dyaw.fill(0); s.turn = 0; s.lastYaw = st.yaw; s.targ = new Uint8Array(RING3); s.targCount = 0;
    }
    const prev = (s.run + RING5 - 1) % RING5;
    const step = s.run === 0 ? 0 : Math.hypot(st.x - s.px[prev], st.z - s.pz[prev]);
    const oldX = s.px[k]; const oldY = s.py[k]; const oldZ = s.pz[k];
    s.path += step - s.seg[k]; s.seg[k] = step; s.px[k] = st.x; s.py[k] = st.y; s.pz[k] = st.z;
    const dy = s.run === 0 ? 0 : angleDiff(s.lastYaw, st.yaw);
    s.lastYaw = st.yaw; s.turn += dy - s.dyaw[j]; s.dyaw[j] = dy;
    const has = bot && (bot.targetId || bot.fightId) ? 1 : 0;
    s.targCount += has - s.targ[j]; s.targ[j] = has;
    let dh = 0;
    if (speed > 1.5) { const h = Math.atan2(st.vx, st.vz); if (s.lastTravel === s.lastTravel) dh = angleDiff(s.lastTravel, h); s.lastTravel = h; } else s.lastTravel = NaN;
    s.turnTravel += dh - s.head[k]; s.head[k] = dh;
    s.run++;
    if (s.run >= RING5) {
      const disp = Math.hypot(st.x - oldX, st.y - oldY, st.z - oldZ);
      const orbit = s.path >= 8 && disp < 2;
      if (orbit && !s.orbitOn) {
        T.orbit++;
        let cx = 0; let cz = 0;
        for (let n = 0; n < RING5; n++) { cx += s.px[n]; cz += s.pz[n]; }
        cx /= RING5; cz /= RING5;
        let wind = 0; let last = NaN;
        for (let n = 1; n <= RING5; n++) {
          const at = (k + n) % RING5;
          const a = Math.atan2(s.px[at] - cx, s.pz[at] - cz);
          if (last === last) wind += angleDiff(last, a);
          last = a;
        }
        const circle = Math.abs(wind) >= 2 * Math.PI;
        const cat = `${now - (s.lastEngagedAt || -1e9) < 5000 ? 'fight' : 'other'}_${circle ? 'circle' : 'shuttle'}`;
        T.orbitCat = T.orbitCat || {};
        inc(T.orbitCat, `${s.label}|${cat}`);
        if (!cat.startsWith('fight') && T.motionLog.length < 40) T.motionLog.push({ kind: `orbit-${cat}`, path: +s.path.toFixed(1), disp: +disp.toFixed(2), ...ctx(p) });
      }
      s.orbitOn = orbit;
      const looping = Math.abs(s.turnTravel) >= 3 * Math.PI;
      if (looping && !s.loopOn) { T.loop++; if (T.motionLog.length < 30) T.motionLog.push({ kind: 'loop', ...ctx(p) }); }
      s.loopOn = looping;
    }
    if (s.run >= RING3) {
      const spin = Math.abs(s.turn) > 4 * Math.PI;
      if (spin && !s.spinOn) { T.spin++; if (s.targCount === 0) T.spinBlind++; if (T.motionLog.length < 30) T.motionLog.push({ kind: 'spin', blind: s.targCount === 0, ...ctx(p) }); }
      s.spinOn = spin;
    }
  }

  // ---- reaction episodes (the bot's own senses), every tick
  for (const b of players) {
    if (!isBotP(b) || !b.brain.bot) continue;
    const bb = b.brain.bot;
    const sen = bb.senses;
    const alive = b.state.alive && !b.state.downed;
    for (const e of players) {
      if (e === b || !api.isEnemy(b.id, e.id)) continue;
      const key = b.id * 256 + e.id;
      const ep = vis.get(key);
      if (!alive || !e.state.alive) { if (ep) closeVis(key, ep, 'gone'); continue; }
      const vs = sen.visibleSince[e.id];
      if (!ep) {
        if (vs > 0 && !sen.noticed[e.id]) {
          vis.set(key, { label: label(b), t0: vs, d: Math.hypot(e.state.x - b.state.x, e.state.z - b.state.z), free: bb.fightId === 0, noticedAt: 0, firedAt: 0, lostAt: 0, prot: e.state.spawnProt > 0 || e.state.downed });
        }
        continue;
      }
      if (!ep.noticedAt && sen.noticed[e.id]) ep.noticedAt = now;
      if (vs === 0) { if (!ep.lostAt) ep.lostAt = now; else if (now - ep.lostAt > 1000) closeVis(key, ep, ep.noticedAt ? 'lostAfterNotice' : 'glimpse'); }
      else ep.lostAt = 0;
      if (vis.has(key) && now - ep.t0 > 8000) closeVis(key, ep, 'timeout');
    }
  }

  // ---- bots-3: who is finishing each downed enemy past its grace, and from how far (every tick)
  for (const dn of downs.values()) {
    if (now < dn.graceEnd) continue;
    const v = byId.get(dn.id);
    if (!v || !v.state.alive) continue;
    for (const b of players) {
      const bb = b.brain.bot;
      if (!bb || !isBotP(b) || !b.state.alive || b.state.downed || bb.senses.finishId !== dn.id || !api.isEnemy(b.id, dn.id)) continue;
      const d = +Math.hypot(v.state.x - b.state.x, v.state.z - b.state.z).toFixed(1);
      if (!dn.assignAt) { dn.assignAt = now; dn.assignD = d; dn.assignTier = label(b); }
      dn.lastAssignedAt = now;
      dn.finMinD = dn.finMinD < 0 ? d : Math.min(dn.finMinD, d);
      break;
    }
  }

  if (sample) {
    // ---- raw line-of-sight exposures (cone ignored) and downed visibility
    for (const b of players) {
      if (!isBotP(b) || !b.brain.bot) continue;
      const bst = b.state;
      const balive = bst.alive && !bst.downed;
      for (const e of players) {
        if (e === b || !api.isEnemy(b.id, e.id)) continue;
        const key = b.id * 256 + e.id;
        const ex = expo.get(key);
        const est = e.state;
        if (!balive || !est.alive || est.downed || est.spawnProt > 0) { if (ex) closeExpo(key, ex, 'gone'); continue; }
        const d = Math.hypot(est.x - bst.x, est.z - bst.z);
        const los = d < 70 && api.canSee(b.id, e.id);
        if (los) {
          if (!ex) {
            const off = Math.abs(angleDiff(bst.yaw, yawTo(bst.x, bst.z, est.x, est.z)));
            expo.set(key, { label: label(b), t0: now, lastLos: now, d, front: off < Math.acos(b.brain.bot.skill.fovCos), fireAt: 0, enemyFirst: false, free: b.brain.bot.fightId === 0 });
          } else ex.lastLos = now;
        } else if (ex && now - ex.lastLos > 500) closeExpo(key, ex, 'noShot');
      }
    }
    for (const dn of downs.values()) {
      if (now < dn.graceEnd) continue;
      const v = byId.get(dn.id);
      if (!v || !v.state.alive) continue;
      let any = false;
      for (const b of players) {
        if (!isBotP(b) || !b.brain.bot || !b.state.alive || b.state.downed || !api.isEnemy(b.id, dn.id)) continue;
        const d = Math.hypot(v.state.x - b.state.x, v.state.z - b.state.z);
        if (d > 30) continue;
        dn.nearTicks += 6;
        if (b.brain.bot.fightId === dn.id) dn.targetedTicks += 6;
        if (api.canSee(b.id, dn.id)) { dn.seenTicks += 6; any = true; }
      }
      if (any) dn.anySeenTicks += 6;
    }
    // ---- area share, cluster visits, clumping
    for (const p of players) {
      const st = p.state;
      if (!st.alive || !p.hasEntity || p === probeP || zmin === Infinity) continue;
      T.area[band(st.x)][lane(st.z)]++;
      // bots-3: lane time outside the yards by what the bot was doing (which activity funnels into the middle)
      const bnd = band(st.x);
      if (bnd >= 1 && bnd <= 3 && p.brain.bot && !st.downed) {
        const act = p.brain.bot.scrambleUntil > now ? 'scramble' : p.brain.bot.activity;
        ((T.laneAct ||= {})[act] ||= [0, 0, 0])[lane(st.z)]++;
      }
      T.areaSamples++;
      if (T.clusterVisits) {
        const node = grid.nodeAt(st.x, st.y, st.z, 0.8, 2, true);
        if (node >= 0 && grid.cluster[node] >= 0) T.clusterVisits[grid.cluster[node]]++;
      }
      if (st.downed) continue;
      let mates = 0;
      for (const q of players) {
        if (q === p || !q.state.alive || q.state.team !== st.team || q.state.downed) continue;
        if (Math.hypot(q.state.x - st.x, q.state.z - st.z) < 3 && Math.abs(q.state.y - st.y) < 1.5) mates++;
      }
      T.clumpSamples++;
      if (mates >= 2) T.clumped++;
      if (now - S.get(p.id).spawnAt > 6000) { T.clumpSamplesLate++; if (mates >= 2) T.clumpedLate++; }
    }
  }

  // ---- blindside follow-up
  for (const [vid, bl] of blindOpen) {
    const v = byId.get(vid);
    const st = v.state;
    if (!st.alive || st.downed) { bl.end = 'died'; T.blind.push(bl); blindOpen.delete(vid); continue; }
    const bot = v.brain.bot;
    if (!bl.turnedAt && Math.abs(angleDiff(st.yaw, yawTo(st.x, st.z, bl.sx, bl.sz))) < 0.5) bl.turnedAt = now;
    if (!bl.noticedAt && bot.senses.noticed[bl.attacker]) bl.noticedAt = now;
    if (bl.firedAt || now - bl.t0 > 5000) { bl.end = bl.firedAt ? 'fired' : 'timeout'; T.blind.push(bl); blindOpen.delete(vid); }
  }
  // ---- sound follow-up
  for (let i = soundOpen.length - 1; i >= 0; i--) {
    const so = soundOpen[i];
    if (!so.turned) { const bb2 = byId.get(so.b).state; if (bb2.alive && Math.abs(angleDiff(bb2.yaw, yawTo(bb2.x, bb2.z, so.x, so.z))) < 0.6) so.turned = now - (so.check - 1500); }
    if (now < so.check) continue;
    soundOpen.splice(i, 1);
    const b = byId.get(so.b);
    const st = b.state;
    if (!st.alive || st.downed) continue;
    const bb = b.brain.bot;
    let res;
    if (bb.fightId === so.src || bb.senses.noticed[so.src]) res = 'engaged';
    else if (bb.fightId) res = 'busy';
    else res = so.turned ? 'turned' : 'ignored';
    T.sound.push([so.label, res, +so.d.toFixed(1)]);
  }
}

// ---------------------------------------------------------------- collect
for (const [k, ep] of vis) closeVis(k, ep, 'end');
for (const [k, ex] of expo) closeExpo(k, ex, 'end');
for (const dn of downs.values()) T.downs.push({ ...dn, shooters: dn.shooters.size, end: 'open' });
for (const bl of blindOpen.values()) { bl.end = 'end'; T.blind.push(bl); }
const per = [...S.values()].map((s) => ({ id: s.id, label: s.label, aliveMin: +(s.aliveTicks / 3600).toFixed(2), downedMin: +(s.downedTicks / 3600).toFixed(2), kills: s.kills, deaths: s.deaths, drops: s.drops, downs: s.downs, shots: s.shots, hits: s.hits }));
const visits = T.clusterVisits ? Array.from(T.clusterVisits) : [];
const clusters = [];
if (grid.ready) {
  for (let c = 0; c < grid.clusterCount; c++) {
    if (!grid.cMain[c]) continue;
    clusters.push([c, +grid.cX[c].toFixed(1), +grid.cY[c].toFixed(1), +grid.cZ[c].toFixed(1), grid.cNodeStart[c + 1] - grid.cNodeStart[c], visits[c] || 0]);
  }
}
const frag = T.frag.map((m) => [...m.values()]);
delete T.frag;
delete T.clusterVisits;
T.v = 4;
const result = {
  map: mapId, mode, tier, seed: SEED, minutes: MINUTES, probe, wallS: (Date.now() - wall0) / 1000, liveMin: T.liveTicks / 3600,
  bands: BANDS, lanes: LANES, geometry: { ax, bx, zmin, zmax, xmin, xmax }, heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
  penalised: grid.penalised, ...T, frag, per, clusters,
};
const file = join(OUT, `${mapId}-${mode}-${tier}-${SEED}-${probe}.json`);
writeFileSync(file, JSON.stringify(result));
match.dispose();
console.log(`${mapId} ${mode} ${tier} seed ${SEED} probe ${probe}: ${result.liveMin.toFixed(2)} live min, wall ${result.wallS.toFixed(0)} s, heap ${result.heapMB} MB, shots ${T.shots.length}, kills ${T.kills.length}, errors ${T.errors.length} -> ${file}`);
