#!/usr/bin/env node
// Bots that go round and round: headless all-bot matches (the real server Match, the real bots,
// a synthetic clock), every bot's position and view traced every tick, and two kinds of episode
// counted per map and per minute:
//
//   orbit  over 5 s the bot walked a long way (path >= --orbit-path m) and got nowhere
//          (displacement < --orbit-disp m). Split by how the path wound around its own centre:
//          `circle` (it went round at least once) or `shuttle` (back and forth).
//   loop   the direction of travel (moving faster than 1.5 m/s) turned one and a half circles one way in 5 s:
//          a bot running round and round, whatever its displacement.
//   spin   the view turned more than 720 degrees (net, signed) within 3 s. `blind` when the bot
//          had no target over that window, `tracking` when it had one.
//
// Also counted: `twirl` frames where the view turns faster than --twirl rad/s while the body stands
// (the legs of the drawn soldier are carried round on planted feet: animator carry()), and fights
// where the bot circled its target (the bearing from the target swept 360 degrees in 5 s).
// Each episode is logged with what the bot was doing when it began (--list).
//
//   node tools/bot-motion.mjs [--maps=drydock,sandhaven,railyard] [--seeds=1,2] [--minutes=4]
//        [--bots=8] [--mode=tdm] [--difficulty=regular] [--human] [--list] [--json=out.json]
//        [--capture=dir]
//
// --human adds one idle human (the first-time player of the report): its snapshot frames are what
// a client receives, and --capture saves them (one JSON file per run) for tools/pose-sanity.mjs.
// Dev tool only: it reaches into server/match.js, which the bots module never does.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { TICK_MS, PHASE, TEAM } from '../shared/constants.js';
import { angleDiff } from '../shared/math.js';
import { botLoadout } from '../shared/loadouts.js';
import * as bots from '../server/bots/index.js';
import { ensureNav } from '../server/bots/nav/cache.js';
import { ERRAND_NAMES } from '../server/bots/errands.js';
import { Match } from '../server/match.js';
import { fakeConn } from '../server/testkit.js';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const maps = String(flags.maps || 'drydock,sandhaven,railyard').split(',');
const seeds = String(flags.seeds || '1,2').split(',').map(Number);
const minutes = Number(flags.minutes || 4);
const count = Number(flags.bots || 8);
const mode = String(flags.mode || 'tdm');
const difficulty = String(flags.difficulty || 'regular');
const ORBIT_TICKS = 300;
const ORBIT_PATH = Number(flags['orbit-path'] || 8);
const ORBIT_DISP = Number(flags['orbit-disp'] || 2);
const SPIN_TICKS = 180;
const SPIN_TURN = 4 * Math.PI;
const TWIRL = Number(flags.twirl || 6);
/** A loop: the travel turned this much one way (1.5 turns: a stair that doubles back is only one). */
const LOOP_TURN = 3 * Math.PI;

export async function runMotion({ mapDef, seed, minutes, count, mode, difficulty, human, capture }) {
  const settings = { mapId: mapDef.id, mode, scoreLimit: 100000, timeLimit: 600, botCount: count, botDifficulty: difficulty, public: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
  const players = [];
  for (let i = 1; i <= count; i++) {
    const team = mode === 'tdm' ? (i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
    players.push(match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team, isBot: true, loadout: botLoadout(i), conn: null, loaded: true }));
  }
  let conn = null;
  const humanId = count + 1;
  if (human) {
    conn = fakeConn();
    conn.playerId = humanId;
    match.addPlayer({ id: humanId, name: 'Player', team: mode === 'tdm' ? TEAM.BRAVO : TEAM.NONE, isBot: false, loadout: botLoadout(humanId), conn, loaded: true });
    match.onLoaded(humanId);
  }
  ensureNav(match.world, mapDef);
  const S = players.map((p) => ({
    id: p.id, px: new Float64Array(ORBIT_TICKS), py: new Float64Array(ORBIT_TICKS), pz: new Float64Array(ORBIT_TICKS), seg: new Float64Array(ORBIT_TICKS), path: 0,
    dyaw: new Float64Array(SPIN_TICKS), turn: 0, targ: new Uint8Array(SPIN_TICKS), targCount: 0,
    bear: new Float64Array(ORBIT_TICKS), wind: 0, run: 0, lastYaw: 0, lastBear: NaN, lastTarget: 0,
    head: new Float64Array(ORBIT_TICKS), turnTravel: 0, lastHead: NaN,
    orbitOn: false, spinOn: false, circleOn: false, twirlOn: false, loopOn: false,
  }));
  const counts = { liveTicks: 0, aliveTicks: 0, orbit: 0, orbitCircle: 0, orbitShuttle: 0, orbitTicks: 0, spin: 0, spinBlind: 0, spinTicks: 0, twirl: 0, twirlTicks: 0, fightCircle: 0, loop: 0, loopTicks: 0 };
  const log = [];
  const ctxOf = (p) => {
    const bot = p.brain.bot;
    const st = p.state;
    const r = bot.route;
    return {
      act: bot.activity, errand: ERRAND_NAMES[bot.errand], route: r.state, wp: `${r.index}/${r.cur.count}`, stall: +r.stall.toFixed(2), wriggle: r.wriggle,
      target: bot.targetId, fight: bot.fightId, style: bot.style, strafe: bot.strafeDir, scramble: bot.scrambleUntil > match.time, holding: bot.holding,
      at: [+st.x.toFixed(1), +st.y.toFixed(1), +st.z.toFixed(1)], yaw: +st.yaw.toFixed(2), speed: +Math.hypot(st.vx, st.vz).toFixed(1),
      buttons: p.lastCmd.buttons, crouch: st.crouched, onGround: st.onGround,
    };
  };
  const want = Math.round((minutes * 60000) / TICK_MS);
  for (let guard = want + 4000; counts.liveTicks < want && guard-- > 0 && !match.ended; ) {
    time += TICK_MS;
    match.step(time);
    if (match.phase === PHASE.POST) break;
    if (match.phase !== PHASE.LIVE) continue;
    counts.liveTicks++;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const s = S[i];
      const st = p.state;
      const bot = p.brain.bot;
      if (!st.alive || !bot) {
        s.run = 0;
        s.orbitOn = s.spinOn = s.circleOn = s.twirlOn = false;
        continue;
      }
      counts.aliveTicks++;
      const k = s.run % ORBIT_TICKS;
      const j = s.run % SPIN_TICKS;
      if (s.run === 0) {
        s.px.fill(st.x);
        s.py.fill(st.y);
        s.pz.fill(st.z);
        s.seg.fill(0);
        s.path = 0;
        s.dyaw.fill(0);
        s.turn = 0;
        s.targ.fill(0);
        s.targCount = 0;
        s.bear.fill(0);
        s.wind = 0;
        s.head.fill(0);
        s.turnTravel = 0;
        s.lastHead = NaN;
        s.lastYaw = st.yaw;
        s.lastBear = NaN;
      }
      // Path over the last 5 s and where the bot was 5 s ago (the slot about to be overwritten).
      const prev = (s.run + ORBIT_TICKS - 1) % ORBIT_TICKS;
      const step = s.run === 0 ? 0 : Math.hypot(st.x - s.px[prev], st.z - s.pz[prev]);
      const oldX = s.px[k];
      const oldZ = s.pz[k];
      const oldY = s.py[k];
      s.path += step - s.seg[k];
      s.seg[k] = step;
      s.px[k] = st.x;
      s.pz[k] = st.z;
      s.py[k] = st.y;
      // Net view turn over the last 3 s.
      const d = s.run === 0 ? 0 : angleDiff(s.lastYaw, st.yaw);
      s.lastYaw = st.yaw;
      s.turn += d - s.dyaw[j];
      s.dyaw[j] = d;
      const has = bot.targetId || bot.fightId ? 1 : 0;
      s.targCount += has - s.targ[j];
      s.targ[j] = has;
      // Bearing of this bot seen from its target: winding over 5 s.
      let bd = 0;
      const target = bot.fightId ? match.players.get(bot.fightId) : null;
      if (target && target.state.alive) {
        const b = Math.atan2(st.x - target.state.x, st.z - target.state.z);
        if (s.lastTarget === bot.fightId && s.lastBear === s.lastBear) bd = angleDiff(s.lastBear, b);
        s.lastBear = b;
        s.lastTarget = bot.fightId;
      } else {
        s.lastBear = NaN;
        s.lastTarget = 0;
      }
      s.wind += bd - s.bear[k];
      s.bear[k] = bd;
      // Heading of travel (while really moving): a loop turns it a full circle one way within 5 s.
      let dh = 0;
      if (Math.hypot(st.vx, st.vz) > 1.5) {
        const h = Math.atan2(st.vx, st.vz);
        if (s.lastHead === s.lastHead) dh = angleDiff(s.lastHead, h);
        s.lastHead = h;
      } else s.lastHead = NaN;
      s.turnTravel += dh - s.head[k];
      s.head[k] = dh;
      s.run++;
      // Fast turning while standing still: what twists the drawn legs.
      const speed = Math.hypot(st.vx, st.vz);
      const twirl = s.run > 1 && Math.abs(d) * 60 > TWIRL && speed < 0.75;
      if (twirl) counts.twirlTicks++;
      if (twirl && !s.twirlOn) {
        counts.twirl++;
        if (flags.list === 'all') log.push({ kind: 'twirl', seed, tick: counts.liveTicks, id: p.id, rate: +(Math.abs(d) * 60).toFixed(1), ...ctxOf(p) });
      }
      s.twirlOn = twirl;
      if (s.run < ORBIT_TICKS) continue;
      // In space: a bot that has climbed a stair that turns back on itself has moved.
      const disp = Math.hypot(st.x - oldX, st.y - oldY, st.z - oldZ);
      const orbit = s.path >= ORBIT_PATH && disp < ORBIT_DISP;
      if (orbit) counts.orbitTicks++;
      if (orbit && !s.orbitOn) {
        // Winding of the path round its own centroid: once round or more is a circle.
        let cx = 0;
        let cz = 0;
        for (let n = 0; n < ORBIT_TICKS; n++) {
          cx += s.px[n];
          cz += s.pz[n];
        }
        cx /= ORBIT_TICKS;
        cz /= ORBIT_TICKS;
        let wind = 0;
        let last = NaN;
        for (let n = 1; n <= ORBIT_TICKS; n++) {
          const at = (k + n) % ORBIT_TICKS;
          const a = Math.atan2(s.px[at] - cx, s.pz[at] - cz);
          if (last === last) wind += angleDiff(last, a);
          last = a;
        }
        let rad = 0;
        let ylo = Infinity;
        let yhi = -Infinity;
        for (let n = 0; n < ORBIT_TICKS; n++) {
          rad += (s.px[n] - cx) ** 2 + (s.pz[n] - cz) ** 2;
          ylo = Math.min(ylo, s.py[n]);
          yhi = Math.max(yhi, s.py[n]);
        }
        rad = Math.sqrt(rad / ORBIT_TICKS);
        const circle = Math.abs(wind) >= 2 * Math.PI;
        const pathPts = [];
        for (let n = 1; n <= ORBIT_TICKS; n += 10) {
          const at = (k + n) % ORBIT_TICKS;
          pathPts.push([+s.px[at].toFixed(1), +s.pz[at].toFixed(1)]);
        }
        counts.orbit++;
        if (circle) counts.orbitCircle++;
        else counts.orbitShuttle++;
        log.push({ kind: circle ? 'orbit-circle' : 'orbit-shuttle', seed, tick: counts.liveTicks, id: p.id, path: +s.path.toFixed(1), disp: +disp.toFixed(2), wind: +(wind / (2 * Math.PI)).toFixed(2), radius: +rad.toFixed(2), climb: +(yhi - ylo).toFixed(2), ...ctxOf(p), pts: flags.pts ? pathPts : undefined });
      }
      s.orbitOn = orbit;
      if (s.run >= SPIN_TICKS) {
        const spin = Math.abs(s.turn) > SPIN_TURN;
        if (spin) counts.spinTicks++;
        if (spin && !s.spinOn) {
          counts.spin++;
          const blind = s.targCount === 0;
          if (blind) counts.spinBlind++;
          log.push({ kind: blind ? 'spin-blind' : 'spin-tracking', seed, tick: counts.liveTicks, id: p.id, turnDeg: Math.round((s.turn * 180) / Math.PI), ...ctxOf(p) });
        }
        s.spinOn = spin;
      }
      const looping = Math.abs(s.turnTravel) >= LOOP_TURN;
      if (looping) counts.loopTicks++;
      if (looping && !s.loopOn) {
        counts.loop++;
        log.push({ kind: 'loop', seed, tick: counts.liveTicks, id: p.id, turns: +(s.turnTravel / (2 * Math.PI)).toFixed(2), ...ctxOf(p) });
      }
      s.loopOn = looping;
      const circling = Math.abs(s.wind) >= 2 * Math.PI;
      if (circling && !s.circleOn) {
        counts.fightCircle++;
        log.push({ kind: 'fight-circle', seed, tick: counts.liveTicks, id: p.id, windTurns: +(s.wind / (2 * Math.PI)).toFixed(2), ...ctxOf(p) });
      }
      s.circleOn = circling;
    }
  }
  const frames = conn ? conn.frames : null;
  match.dispose();
  if (capture && frames) {
    mkdirSync(capture, { recursive: true });
    const file = join(capture, `${mapDef.id}-${seed}.json`);
    // Snapshot frames are binary (CONTRACT 4.5): kept as base64; this human sends no input, so each is whole.
    const kept = frames.map((f) => (typeof f === 'string' ? f : { b64: Buffer.from(f).toString('base64') }));
    writeFileSync(file, JSON.stringify({ map: mapDef.id, seed, you: humanId, frames: kept }));
  }
  return { counts, log };
}

if (process.argv[1] && process.argv[1].endsWith('bot-motion.mjs')) {
  await initMaps({ build: true });
  console.log(`${count} ${difficulty} bots${flags.human ? ' + 1 idle human' : ''}, ${mode}, ${minutes} min x seeds ${seeds.join(',')}; orbit = path >= ${ORBIT_PATH} m, displacement < ${ORBIT_DISP} m over 5 s; spin = net turn > 720 deg in 3 s; twirl = turning > ${TWIRL} rad/s while standing`);
  console.log('map          bot-min  orbits(circle/shuttle)  per bot-min   loops  spins(blind)  twirl-episodes  twirl-s   fight-circles');
  const all = {};
  const logs = [];
  for (const mapId of maps) {
    const mapDef = await loadMap(mapId);
    const sum = {};
    for (const seed of seeds) {
      const { counts, log } = await runMotion({ mapDef, seed, minutes, count, mode, difficulty, human: !!flags.human, capture: flags.capture ? String(flags.capture) : '' });
      for (const [k, v] of Object.entries(counts)) sum[k] = (sum[k] || 0) + v;
      for (const e of log) logs.push({ map: mapId, ...e });
    }
    all[mapId] = sum;
    const botMin = sum.aliveTicks / 3600;
    console.log(`${mapId.padEnd(12)} ${botMin.toFixed(1).padStart(7)}  ${`${sum.orbit} (${sum.orbitCircle}/${sum.orbitShuttle})`.padEnd(22)}  ${(sum.orbit / botMin).toFixed(3).padStart(10)}   ${String(sum.loop).padStart(5)}  ${`${sum.spin} (${sum.spinBlind})`.padEnd(13)} ${String(sum.twirl).padStart(14)}  ${(sum.twirlTicks / 60).toFixed(1).padStart(7)}   ${sum.fightCircle}`);
  }
  if (flags.list) {
    const byKind = {};
    for (const e of logs) {
      const key = `${e.kind} / ${e.act} / ${e.errand}${e.scramble ? ' / scramble' : ''}`;
      byKind[key] = (byKind[key] || 0) + 1;
    }
    console.log('\nepisodes by kind / activity / errand:');
    for (const [k, v] of Object.entries(byKind).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`);
    if (flags.list === 'all' || flags.list === 'full') for (const e of logs.filter((x) => x.kind !== 'twirl')) console.log(JSON.stringify(e));
  }
  if (flags.json) writeFileSync(String(flags.json), JSON.stringify({ counts: all, log: logs }, null, 1));
}
