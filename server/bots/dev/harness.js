// Measurement harness for the bots: runs real matches in process (the real
// server Match, the real shared simulation, a synthetic clock) with nothing
// but bots in them, for simulated minutes, and reports what they did.
//
//   node server/bots/dev/harness.js [--maps=testrange,drydock,sandhaven] [--minutes=5]
//        [--bots=8] [--mode=tdm] [--difficulty=recruit,regular,veteran] [--seeds=1,2,3]
//        [--quiet] [--json=file.json] [--trace=file.json] [--set=aimNoise=0.03,reaction=0.4]
//
// Per run it measures: kills per minute, accuracy (shots that hit somebody /
// shots fired, overall and per weapon), time stuck (displacement under 1 m
// over 5 s while walking a route), route failures, storeys visited, think
// time per bot per tick, shots fired without line of sight (must be zero) and
// how the navigation warm-up went. Maps whose file does not load are skipped.
// --set overrides Skill fields (skill.js) for every bot of the run, to try a
// tuning without editing the table.
// Output goes through dev/report.js.
//
// Dev tool only: it reaches into server/match.js, which the bots module itself
// never does (rule I3); nothing in production imports this file.

import { initMaps, loadMap, availableMapIds, getMapError } from '../../../shared/maps/index.js';
import { TICK_MS, PHASE, TEAM, BUTTON, MOVE } from '../../../shared/constants.js';
import { WEAPONS, WEAPON_IDS, CAUSE_IDS, EQUIPMENT_IDS } from '../../../shared/weapons.js';
import { botLoadout } from '../../../shared/loadouts.js';
import { writeFileSync } from 'node:fs';
import * as bots from '../index.js';
import { ensureNav, clearNavCache } from '../nav/cache.js';
import { storeyOf } from '../nav/grid.js';
import { WHY_NAMES } from '../gun.js';
import { HEADER, row, detail, meanRow, targets } from './report.js';

/** Five seconds of ticks: the window of the "stuck" and "loiter" measures. */
const WINDOW = 300;

function parseArgs(argv) {
  const args = { maps: null, minutes: 5, bots: 8, mode: 'tdm', difficulty: ['recruit', 'regular', 'veteran'], seeds: [1], trace: '', json: '', quiet: false, set: null };
  for (const a of argv) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(a);
    if (!m) continue;
    const [, key, value = ''] = m;
    if (key === 'maps') args.maps = value.split(',').filter(Boolean);
    else if (key === 'difficulty') args.difficulty = value.split(',').filter(Boolean);
    else if (key === 'seeds' || key === 'seed') args.seeds = value.split(',').filter(Boolean).map(Number);
    else if (key === 'minutes' || key === 'bots') args[key] = Number(value);
    else if (key === 'mode' || key === 'trace' || key === 'json') args[key] = value;
    else if (key === 'quiet') args.quiet = true;
    else if (key === 'set') args.set = Object.fromEntries(value.split(',').filter(Boolean).map((kv) => kv.split('=')).map(([k, v]) => [k, Number(v)]));
  }
  return args;
}

/**
 * Run one all-bot match and measure it.
 * @param {{mapDef: any, mode: string, difficulty: string, bots: number, minutes: number, seed: number, trace?: boolean, coldNav?: boolean, set?: Record<string, number>|null}} opts
 */
export async function runMatch(opts) {
  const { Match } = await import('../../match.js');
  const { mapDef, mode, difficulty, minutes, seed } = opts;
  const count = opts.bots;
  if (opts.coldNav) clearNavCache();
  // Limits far out of reach: the run is ended by the clock below, never by the score.
  const settings = { mapId: mapDef.id, mode, scoreLimit: 100000, timeLimit: 600, botCount: count, botDifficulty: difficulty, public: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
  const players = [];
  for (let i = 1; i <= count; i++) {
    const team = mode === 'tdm' ? (i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
    players.push(match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team, isBot: true, loadout: botLoadout(i), conn: null, loaded: true }));
  }
  const entry = ensureNav(match.world, mapDef);
  const api = match.api;
  if (opts.set) {
    for (const p of players) {
      const bot = p.brain.bot;
      const skill = Object.freeze({ ...bot.skill, ...opts.set });
      bot.skill = bot.aim.skill = bot.gun.skill = bot.senses.skill = skill;
    }
  }

  // ---- instrumentation ----
  const stat = players.map((p) => ({
    id: p.id, weapon: botLoadout(p.id).primary, shots: 0, hits: 0, kills: 0, deaths: 0, thinkMs: 0, thinkCalls: 0, thinkMax: 0,
    ring: new Float32Array(WINDOW * 3), ringAt: 0, pathRun: 0, looseRun: 0, stuckTicks: 0, stuckEpisodes: 0, stuckNow: 0, stuckLongest: 0,
    loiterTicks: 0, loiterEpisodes: 0, loiterNow: 0, storeys: [0, 0, 0], aliveTicks: 0, activity: {}, crediting: false,
    fireTicks: 0, fireBlind: 0, sprintTicks: 0, crouchTicks: 0, adsTicks: 0,
  }));
  const byId = new Map(stat.map((s) => [s.id, s]));
  const weapons = Object.fromEntries(WEAPON_IDS.map((id) => [id, { shots: 0, hits: 0, kills: 0 }]));
  const thinkSamples = [];
  for (const p of players) {
    const s = byId.get(p.id);
    const brain = p.brain;
    const think = brain.think.bind(brain);
    brain.think = (dt) => {
      const t0 = performance.now();
      const out = think(dt);
      const ms = performance.now() - t0;
      s.thinkMs += ms;
      s.thinkCalls++;
      if (ms > s.thinkMax) s.thinkMax = ms;
      if ((s.thinkCalls & 7) === 0) thinkSamples.push(ms);
      const b = out.buttons;
      if (b & (BUTTON.FIRE | BUTTON.MELEE)) {
        s.fireTicks++;
        // The hard rule: the trigger is only ever pressed with the target in sight this very tick.
        const target = brain.bot.fightId;
        if (!target || !api.canSee(p.id, target)) s.fireBlind++;
      }
      if (b & BUTTON.SPRINT) s.sprintTicks++;
      if (b & BUTTON.CROUCH) s.crouchTicks++;
      if (b & BUTTON.ADS) s.adsTicks++;
      return out;
    };
  }
  let kills = 0;
  let suicides = 0;
  let headshots = 0;
  const throwsByKind = EQUIPMENT_IDS.map(() => 0);
  const causes = {};
  const killDist = [];
  let lastShooter = 0;
  let lastWeapon = '';
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev.type === 'fire') {
      const s = byId.get(ev.id);
      if (s) {
        s.shots++;
        s.crediting = true;
        lastShooter = ev.id;
        lastWeapon = WEAPON_IDS[ev.w];
        weapons[lastWeapon].shots++;
      }
    } else if (ev.type === 'hit') {
      const s = byId.get(ev.attacker);
      // One shot counts as one hit however many pellets or people it touched.
      if (s && s.crediting && ev.attacker === lastShooter && WEAPONS[CAUSE_IDS[ev.cause]]) {
        s.hits++;
        s.crediting = false;
        weapons[lastWeapon].hits++;
      }
    } else if (ev.type === 'kill') {
      const cause = CAUSE_IDS[ev.cause];
      causes[cause] = (causes[cause] || 0) + 1;
      if (ev.killer && ev.killer !== ev.victim) {
        kills++;
        if (ev.headshot) headshots++;
        const k = byId.get(ev.killer);
        if (k) k.kills++;
        if (weapons[cause]) weapons[cause].kills++;
        killDist.push(ev.dist);
      } else suicides++;
      const v = byId.get(ev.victim);
      if (v) v.deaths++;
    } else if (ev.type === 'throw') {
      throwsByKind[ev.kind]++;
    }
    emit(ev);
  };
  const errors = [];
  match.brainFailed = (p, err) => {
    errors.push(`brain ${p.id}: ${(err && err.stack) || err}`);
    p.brain = { think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} };
  };

  // ---- run ----
  const trace = opts.trace ? [] : null;
  let navReadyTick = entry.grid.ready ? 0 : -1;
  let liveTicks = 0;
  let worstTick = 0;
  let tickMs = 0;
  const tickSamples = [];
  const still = {};
  const why = WHY_NAMES.map(() => 0);
  const walk = { ticks: 0, slowed: 0, clear: [0, 0, 0, 0] };
  const fightFrom = {};
  const stuckLog = [];
  let fights = 0;
  const wantTicks = Math.round((minutes * 60000) / TICK_MS);
  const wall0 = performance.now();
  let guard = wantTicks + 4000;
  while (liveTicks < wantTicks && guard-- > 0 && !match.ended) {
    time += TICK_MS;
    const t0 = performance.now();
    match.step(time);
    const ms = performance.now() - t0;
    if (navReadyTick < 0 && entry.grid.ready) navReadyTick = match.tick;
    if (match.phase === PHASE.POST) break;
    if (match.phase !== PHASE.LIVE) continue;
    liveTicks++;
    tickMs += ms;
    tickSamples.push(ms);
    if (ms > worstTick) worstTick = ms;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const s = stat[i];
      const st = p.state;
      const bot = p.brain.bot;
      if (!st.alive || !bot) {
        s.pathRun = 0;
        s.looseRun = 0;
        s.stuckNow = 0;
        s.loiterNow = 0;
        s.aliveRun = 0;
        s.lastAct = 'spawn';
        continue;
      }
      s.aliveTicks++;
      s.aliveRun = (s.aliveRun || 0) + 1;
      s.storeys[storeyOf(st.y)]++;
      const act = bot.activity;
      s.activity[act] = (s.activity[act] || 0) + 1;
      // The position 5 s ago is the slot about to be overwritten.
      const at = s.ringAt;
      const oldX = s.ring[at];
      const oldY = s.ring[at + 1];
      const oldZ = s.ring[at + 2];
      s.ring[at] = st.x;
      s.ring[at + 1] = st.y;
      s.ring[at + 2] = st.z;
      s.ringAt = (at + 3) % (WINDOW * 3);
      s.pathRun = bot.routeDriven ? s.pathRun + 1 : 0;
      if (bot.routeDriven && st.onGround && act !== 'fight' && s.pathRun > 20) {
        // Walking a route: is it getting the speed it asks for, and how close to walls does it walk?
        walk.ticks++;
        const want = st.crouched ? MOVE.CROUCH_SPEED : st.sprinting ? MOVE.SPRINT_SPEED : MOVE.WALK_SPEED;
        if (st.vx * st.vx + st.vz * st.vz < want * want * 0.25) walk.slowed++;
        const node = entry.grid.ready ? entry.grid.nodeAt(st.x, st.y, st.z, 0.6, 2, true) : -1;
        if (node >= 0) walk.clear[Math.min(3, entry.grid.clear[node])]++;
      }
      const idle = act !== 'fight' && act !== 'holding' && act !== 'in cover';
      s.looseRun = idle ? s.looseRun + 1 : 0;
      const dx = st.x - oldX;
      const dy = st.y - oldY;
      const dz = st.z - oldZ;
      // Displacement in space: a bot that has climbed a staircase to the floor above has moved.
      const stayed = s.aliveRun > WINDOW && dx * dx + dy * dy + dz * dz < 1;
      if (stayed) still[act] = (still[act] || 0) + 1;
      if (act === 'fight') {
        why[bot.gun.why]++;
        if (s.lastAct !== 'fight') {
          fights++;
          fightFrom[s.lastAct] = (fightFrom[s.lastAct] || 0) + 1;
        }
      }
      s.lastAct = act;
      if (s.pathRun >= WINDOW && stayed) {
        s.stuckTicks++;
        if (s.stuckNow === 0) {
          s.stuckEpisodes++;
          const r = bot.route;
          const i = Math.min(r.index, Math.max(0, r.cur.count - 1));
          stuckLog.push({
            tick: liveTicks, id: p.id, at: [+st.x.toFixed(2), +st.y.toFixed(2), +st.z.toFixed(2)], activity: act, onGround: st.onGround, crouched: st.crouched,
            routeState: r.state, waypoint: `${r.index}/${r.cur.count}`, wp: r.cur.count ? [+r.cur.wx[i].toFixed(2), +r.cur.wy[i].toFixed(2), +r.cur.wz[i].toFixed(2)] : null,
            wpFlag: r.cur.count ? r.cur.wFlag[i] : 0, stall: +r.stall.toFixed(2), planning: r.planning, target: bot.targetId, style: bot.style,
          });
        }
        s.stuckNow++;
        if (s.stuckNow > s.stuckLongest) s.stuckLongest = s.stuckNow;
      } else s.stuckNow = 0;
      if (s.looseRun >= WINDOW && stayed) {
        s.loiterTicks++;
        if (s.loiterNow === 0) s.loiterEpisodes++;
        s.loiterNow++;
      } else s.loiterNow = 0;
      if (trace && liveTicks % 6 === 0) trace.push([liveTicks, p.id, +st.x.toFixed(2), +st.y.toFixed(2), +st.z.toFixed(2), act]);
    }
  }
  const wallMs = performance.now() - wall0;

  // ---- collect ----
  const liveMinutes = liveTicks / 3600;
  const sum = (f) => stat.reduce((n, s) => n + f(s), 0);
  const shots = sum((s) => s.shots);
  const hits = sum((s) => s.hits);
  thinkSamples.sort((a, b) => a - b);
  killDist.sort((a, b) => a - b);
  const storeys = [0, 1, 2].map((k) => sum((s) => s.storeys[k]));
  const aliveTicks = sum((s) => s.aliveTicks) || 1;
  const share = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, +((v / aliveTicks) * 100).toFixed(1)]));
  const activity = {};
  for (const s of stat) for (const [k, v] of Object.entries(s.activity)) activity[k] = (activity[k] || 0) + v;
  const botStats = { pathFails: 0, unsticks: 0, coverRuns: 0, throws: 0, throwsSolved: 0, hunts: 0, lives: 0 };
  const routeStats = { requests: 0, failed: 0, stuckReplans: 0, stuckFails: 0, wriggles: 0 };
  let faults = 0;
  const cover = { sought: [0, 0, 0, 0, 0, 0], found: [0, 0, 0, 0, 0, 0] };
  for (const p of players) {
    const bot = p.brain.bot;
    if (!bot) continue;
    for (const k of Object.keys(botStats)) botStats[k] += bot.stats[k];
    for (let k = 0; k < cover.sought.length; k++) {
      cover.sought[k] += bot.stats.coverSought[k];
      cover.found[k] += bot.stats.coverFound[k];
    }
    for (const k of Object.keys(routeStats)) routeStats[k] += bot.route.stats[k];
    faults += p.brain.faults || 0;
    if (bot.lastError) errors.push(`bot ${p.id} recovered from: ${(bot.lastError && bot.lastError.stack) || bot.lastError}`);
  }
  const planner = entry.planner ? { ...entry.planner.stats } : null;
  const pct = (v) => +((v / aliveTicks) * 100).toFixed(1);
  const sortedTicks = [...tickSamples].sort((a, b) => a - b);
  const tickAt = (q) => +(sortedTicks[Math.min(sortedTicks.length - 1, Math.floor(sortedTicks.length * q))] || 0).toFixed(3);
  const result = {
    map: mapDef.id, mode, difficulty, bots: count, seed, liveMinutes: +liveMinutes.toFixed(2),
    kills, killsPerMinute: +(kills / (liveMinutes || 1)).toFixed(2), suicides, headshots, causes,
    shots, hits, accuracy: shots ? +((hits / shots) * 100).toFixed(1) : 0,
    weapons: Object.fromEntries(Object.entries(weapons).filter(([, w]) => w.shots > 0).map(([id, w]) => [id, { shots: w.shots, acc: +((w.hits / w.shots) * 100).toFixed(1), kills: w.kills }])),
    killDistMedian: +(killDist[killDist.length >> 1] || 0).toFixed(1),
    killDistShare: [8, 20, 40, Infinity].map((lim, i, a) => +((killDist.filter((d) => d < lim && d >= (i ? a[i - 1] : 0)).length / (killDist.length || 1)) * 100).toFixed(0)),
    lifeSeconds: +(aliveTicks / 60 / Math.max(1, sum((s) => s.deaths))).toFixed(1),
    stuckSeconds: +(sum((s) => s.stuckTicks) / 60).toFixed(2), stuckEpisodes: sum((s) => s.stuckEpisodes),
    // An episode starts once 5 s have already passed without a metre of progress.
    stuckLongestSeconds: +(Math.max(...stat.map((s) => (s.stuckLongest ? 5 + s.stuckLongest / 60 : 0)))).toFixed(2),
    loiterSeconds: +(sum((s) => s.loiterTicks) / 60).toFixed(2), loiterEpisodes: sum((s) => s.loiterEpisodes),
    stillShare: share(still), stuckLog,
    // Of the ticks spent walking a route: at under half the wanted speed (rubbing along something), and by
    // distance to the nearest wall or ledge (0 = against it, 1 = a quarter metre off, 2, 3 = half a metre and more).
    walkSlowedShare: +((walk.slowed / (walk.ticks || 1)) * 100).toFixed(1),
    walkClearShare: walk.clear.map((v) => +((v / (walk.ticks || 1)) * 100).toFixed(1)),
    // Fights begun (per bot), and what the bot was doing when each began.
    fights, fightFrom,
    // What the trigger finger was doing on the ticks spent in a fight.
    fightShare: Object.fromEntries(WHY_NAMES.map((name, i) => [name, +((why[i] / (why.reduce((a, b) => a + b, 0) || 1)) * 100).toFixed(1)])),
    storeyShare: storeys.map((v) => +((v / aliveTicks) * 100).toFixed(1)),
    botsUpstairs: stat.filter((s) => s.storeys[1] + s.storeys[2] > 120).length,
    fireBlind: sum((s) => s.fireBlind),
    buttonShare: { fire: pct(sum((s) => s.fireTicks)), sprint: pct(sum((s) => s.sprintTicks)), crouch: pct(sum((s) => s.crouchTicks)), ads: pct(sum((s) => s.adsTicks)) },
    thinkUsPerBotTick: +((sum((s) => s.thinkMs) / (sum((s) => s.thinkCalls) || 1)) * 1000).toFixed(1),
    thinkP99Us: +((thinkSamples[Math.floor(thinkSamples.length * 0.99)] || 0) * 1000).toFixed(1),
    thinkP999Us: +((thinkSamples[Math.floor(thinkSamples.length * 0.999)] || 0) * 1000).toFixed(1),
    thinkMaxMs: +Math.max(...stat.map((s) => s.thinkMax)).toFixed(2),
    tickMsMean: +(tickMs / (liveTicks || 1)).toFixed(3), tickMsMedian: tickAt(0.5), tickMsP99: tickAt(0.99), tickMsWorst: +worstTick.toFixed(2),
    navReadyTick, navBuildMs: +entry.grid.buildMs.toFixed(1), navSlices: entry.grid.buildSlices, navWorstSliceMs: +entry.grid.buildWorstMs.toFixed(2),
    penalisedClusters: entry.grid.penalised,
    planner, routeStats, botStats,
    // Cover found / sought, by reason.
    cover: Object.fromEntries(['hurt', 'reload', 'watch', 'ambush', 'post'].map((name, i) => [name, `${cover.found[i + 1]}/${cover.sought[i + 1]}`])), throws: Object.fromEntries(EQUIPMENT_IDS.map((id, i) => [id, throwsByKind[i]])),
    activity: share(activity), faults, errors, wallMs: Math.round(wallMs), endedEarly: liveTicks < wantTicks,
    perBot: stat.map((s) => ({ id: s.id, weapon: s.weapon, kills: s.kills, deaths: s.deaths, shots: s.shots, acc: s.shots ? +((s.hits / s.shots) * 100).toFixed(1) : 0, upstairs: +(((s.storeys[1] + s.storeys[2]) / (s.aliveTicks || 1)) * 100).toFixed(1) })),
  };
  match.dispose();
  return { result, trace };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await initMaps({ build: true });
  const wanted = args.maps || ['testrange', 'drydock', 'sandhaven'];
  const available = availableMapIds();
  const results = [];
  const means = [];
  console.log(HEADER);
  for (const id of wanted) {
    if (!available.includes(id)) {
      console.log(`${id}: not available (${getMapError(id) || 'no file'}), skipped`);
      continue;
    }
    const mapDef = await loadMap(id);
    let first = true;
    for (const difficulty of args.difficulty) {
      const group = [];
      for (const seed of args.seeds) {
        const { result, trace } = await runMatch({ mapDef, mode: args.mode, difficulty, bots: args.bots, minutes: args.minutes, seed, trace: !!args.trace, coldNav: first, set: args.set });
        first = false;
        results.push(result);
        group.push(result);
        if (args.seeds.length === 1 || !args.quiet) console.log(row(result));
        if (!args.quiet) console.log(detail(result));
        else if (result.faults || result.errors.length || result.fireBlind) console.log(`    FAULTS ${result.faults}, blind shots ${result.fireBlind}: ${result.errors.join('\n      ')}`);
        if (args.trace && trace) writeFileSync(args.trace.replace(/\.json$/, `-${id}-${difficulty}-${seed}.json`), JSON.stringify({ map: id, difficulty, seed, trace }));
      }
      if (group.length > 1) {
        const mean = meanRow(group);
        means.push(mean);
        console.log(row(mean));
      } else means.push(group[0]);
    }
  }
  console.log(targets(means));
  if (args.json) writeFileSync(args.json, JSON.stringify(results, null, 1));
  return results;
}

if (process.argv[1] && process.argv[1].endsWith('harness.js')) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
