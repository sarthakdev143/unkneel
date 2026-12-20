#!/usr/bin/env node
// Capacity test: how many players this machine can host, and what runs out first.
//
//   node tools/load-test.mjs [--steps=0,2,4,8,12,16,24,32,g1,g2] [--seconds=40] [--port=3170] [--ack-delay=0]
//                            [--guard-port=3000] [--no-guard] [--json=<file>] [--tunnel [--tunnel-protocol=http2|quic]]
//
// Each step is its own run of at most 60 s, measured only, nothing in the game changes:
//   - a fresh server process: server/index.js startServer() with the accounts service on a new
//     temp DATA_DIR, bound to 127.0.0.1:--port (never 3000), at the priority the real server takes;
//   - N synthetic players in this process that speak the real protocol (shared/protocol.js, as the
//     browser does): hello with a guest token, QUICK_PLAY, `loaded`, then input at 60 cmds/s (walk,
//     strafe, sprint, jump, aim at the nearest enemy in the last snapshot and fire in bursts), pings;
//   - measured from the moment every room is LIVE and every player has a body:
//       server tick   ms of simulation + snapshots per 60 Hz tick, all rooms together (p50/p95/p99/max)
//                     against the 16.7 ms budget; ticks stepped against ticks due (the loop drops a
//                     backlog past 5 ticks)
//       event loop    delay p50/p99/max and utilisation (the share of time it was busy: input decoding
//                     and socket writes too, which the tick time leaves out)
//       CPU           the server process (% of one core), the whole machine (all logical CPUs), and
//                     this process (the synthetic players share the machine: their cost is reported)
//       memory        the server's RSS and heap
//       bandwidth     payload bytes/s to each player and in total (Mbps), plus an on-wire estimate; the
//                     snapshot's bytes per frame by section (self, players, events...) from the first
//                     players, and how many frames came whole instead of as deltas
//   --ack-delay=ms: each player acknowledges the newest snapshot it had that long ago (as over a link
//   with that round trip): the server's baselines are older, its deltas bigger.
//       census        rooms, humans, bots, guided rooms
// Steps: N = N returning players (profiles with counted matches: ordinary Quick Play, which fills rooms
// with bots as the game does); gK = K brand-new players (each gets the guided first match, 1 human +
// 7 recruit bots; the server runs at most 2); gK+N = both at once.
//
// --tunnel: the players connect through a Cloudflare quick tunnel of this tool's own (cloudflared, as
// `npm run public` runs it) instead of loopback, so the tunnel's CPU on this machine is measured too
// (its process time over the window). The traffic then crosses this machine's link twice (out to the
// edge and back in to the players): use small steps.
// The guard (on unless --no-guard): the public server shares this laptop. Before and during every step
// `netstat -ano` must show no player on --guard-port. The tunnel's health check holds one connection
// for a few seconds about once a minute; a connection held for GUARD_HOLD_MS, or two at once, is a
// player: the step stops at once and the run ends (exit 2). Only processes this tool started are stopped.
import { bootToolServer } from './lib/bootServer.mjs';
import { parseFlags } from './lib/argv.mjs';
import { spawn, execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, homedir } from 'node:os';
import { Resolver } from 'node:dns';
import { get as httpsGet } from 'node:https';
import { existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

/** A connection on the guarded port held this long is a player, not the tunnel's health check (< 10 s). */
export const GUARD_HOLD_MS = 12000;
const GUARD_POLL_MS = 3000;
/** A step never runs longer than this, start to finish. */
const STEP_MAX_MS = 60000;
/** The server's per-message overhead on the way out through the tunnel, estimated (WS header + QUIC/UDP/IP). */
const WIRE_OVERHEAD_BYTES = 70;
const MAX_GUIDED = 2;
const MAX_HUMANS = 200;
/** Players whose snapshots are counted by section. */
const SECTION_SAMPLE = 6;
const SECTION_NAMES = ['header', 'self', 'players', 'projectiles', 'smokes', 'scores', 'events'];

/** An empty per-section byte tally. */
export function createSectionTally() {
  return { frames: 0, full: 0, bytes: 0, sections: Object.fromEntries(SECTION_NAMES.map((k) => [k, 0])) };
}

/**
 * Add one snapshot frame to a tally, from what its reader measured (`reader.last`, CONTRACT 4.5).
 * @param {ReturnType<typeof createSectionTally>} tally @param {any} last
 */
export function tallySnapshot(tally, last) {
  tally.frames++;
  if (last.full) tally.full++;
  tally.bytes += last.bytes;
  for (const k of SECTION_NAMES) tally.sections[k] += last[k];
}

/** Bytes per frame of each section, rounded; how many frames came whole. */
export function sectionReport(tally) {
  const per = (v) => Math.round((v / Math.max(1, tally.frames)) * 10) / 10;
  return {
    frames: tally.frames,
    fullFrames: tally.full,
    bytesPerFrame: per(tally.bytes),
    sections: Object.fromEntries(Object.entries(tally.sections).map(([k, v]) => [k, per(v)])),
  };
}

// ------------------------------------------------------------------ guard ---
/**
 * The server side of every ESTABLISHED TCP socket on `port` in `netstat -ano` output.
 * @param {string} text @param {number} port @returns {string[]} "local remote" per socket
 */
export function parseEstablished(text, port) {
  const out = [];
  const suffix = `:${port}`;
  for (const line of String(text).split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4 || cols[0] !== 'TCP' || cols[3] !== 'ESTABLISHED') continue;
    if (cols[1].endsWith(suffix)) out.push(`${cols[1]} ${cols[2]}`);
  }
  return out;
}

/**
 * Decides from successive netstat polls whether someone is playing on the guarded port.
 * @param {{holdMs?: number}} [opts]
 */
export function createGuard({ holdMs = GUARD_HOLD_MS } = {}) {
  /** socket -> ms it was first seen in the current unbroken run of polls */
  const since = new Map();
  return {
    /** @param {string[]} keys this poll's sockets @param {number} now ms @returns {{busy: boolean, reason: string}} */
    update(keys, now) {
      const present = new Set(keys);
      for (const k of [...since.keys()]) if (!present.has(k)) since.delete(k);
      for (const k of present) if (!since.has(k)) since.set(k, now);
      if (present.size >= 2) return { busy: true, reason: `${present.size} connections at once` };
      for (const [k, t] of since) {
        if (now - t >= holdMs) return { busy: true, reason: `${k} held for ${Math.round((now - t) / 1000)} s` };
      }
      return { busy: false, reason: '' };
    },
  };
}

/** One `netstat -ano` (Windows); elsewhere no guard data (an empty list). @returns {Promise<string[]>} */
function pollNetstat(port) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((done) => {
    execFile('netstat', ['-ano'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      done(err ? ['netstat failed'] : parseEstablished(stdout, port));
    });
  });
}

// ------------------------------------------------------------------ steps ---
/**
 * @param {string} spec "0,2,g1,g2+24"
 * @returns {{label: string, returning: number, fresh: number}[]}
 */
export function parseSteps(spec) {
  return String(spec).split(',').map((s) => s.trim()).filter(Boolean).map((label) => {
    const m = /^(?:g(\d+))?(?:\+?(\d+))?$/.exec(label);
    if (!m || (m[1] === undefined && m[2] === undefined)) throw new Error(`bad step "${label}": N, gK or gK+N`);
    const fresh = m[1] === undefined ? 0 : Number(m[1]);
    const returning = m[2] === undefined ? 0 : Number(m[2]);
    if (fresh > MAX_GUIDED) throw new Error(`bad step "${label}": the server runs at most 2 guided matches`);
    if (fresh + returning > MAX_HUMANS) throw new Error(`bad step "${label}": at most ${MAX_HUMANS} players`);
    return { label, returning, fresh };
  });
}

// ------------------------------------------------------------- statistics ---
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

function machineTimes() {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

// ----------------------------------------------------------- server role ---
async function serverRole(flags) {
  const { startServer } = await import('../server/index.js');
  const { createAccountsFromEnv } = await import('../server/accounts/index.js');
  const { signGuest, newGuestId } = await import('../server/accounts/tokens.js');
  const { utcDay } = await import('../server/accounts/rules.js');
  const { applyPriority } = await import('../server/priority.js');
  const { Match } = await import('../server/match.js');
  const { SILENT_LOG } = await import('../server/log.js');
  const { TICK_MS, PHASE } = await import('../shared/constants.js');
  const { default: WebSocket } = await import('ws');

  const port = Number(flags.port);
  const dataDir = resolve(String(flags.data || ''));
  const rel = relative(resolve(tmpdir()), dataDir);
  // Never the real data folder: the accounts database of a test server lives in the OS temp folder.
  if (!flags.data || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`--data must be a folder under ${tmpdir()} (got ${dataDir})`);
  if (!Number.isInteger(port) || port < 1024 || port === 3000) throw new Error(`--port must be a free port other than 3000 (got ${flags.port})`);
  const priority = applyPriority(process.env.SERVER_PRIORITY);

  const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir, log: SILENT_LOG });
  if (!accounts.store) throw new Error('the accounts store did not open');
  // Returning players: guest profiles that have played (counted matches, a settled rating).
  const tokens = [];
  const now = Date.now();
  for (let i = 0; i < Number(flags.returning || 0); i++) {
    const gid = newGuestId();
    const row = accounts.store.createGuest(gid, now);
    accounts.store.updateProfile(row.id, { matches: 6, ratedMatches: 6, rating: 1100, ratingRd: 120, streakDays: 1, lastLoginDay: utcDay(now) });
    tokens.push(signGuest(accounts.secret, gid));
  }

  // Instruments (installed before any match exists; only counting while measuring).
  let measuring = false;
  let bytesOut = 0;
  let framesOut = 0;
  let bytesIn = 0;
  let framesIn = 0;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data, ...rest) {
    if (measuring) {
      bytesOut += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength || data.length || 0;
      framesOut++;
    }
    return send.call(this, data, ...rest);
  };
  const emit = WebSocket.prototype.emit;
  WebSocket.prototype.emit = function (event, data, ...rest) {
    if (measuring && event === 'message' && data) {
      bytesIn += data.byteLength || data.length || 0;
      framesIn++;
    }
    return emit.call(this, event, data, ...rest);
  };
  /** loopTime -> ms of every match stepped at that tick */
  const bucket = new Map();
  const step = Match.prototype.step;
  Match.prototype.step = function (time) {
    if (!measuring) return step.call(this, time);
    const t0 = performance.now();
    try {
      return step.call(this, time);
    } finally {
      bucket.set(time, (bucket.get(time) || 0) + performance.now() - t0);
    }
  };

  // No client build to serve: an empty folder inside the step's data folder (removed with it, even
  // when this process is stopped).
  const emptyDist = join(dataDir, 'dist');
  mkdirSync(emptyDist, { recursive: true });
  const server = await bootToolServer({ port, distDir: emptyDist, accounts: accounts, trustProxy: '', proxyHops: '' });
  const rooms = server.rooms;
  let tickSamples = [];
  let pumpSamples = [];
  let ticksStepped = 0;
  const pump = rooms.pump.bind(rooms);
  rooms.pump = (t) => {
    if (!measuring) return pump(t);
    const before = rooms.loopTime;
    const t0 = performance.now();
    const out = pump(t);
    const ms = performance.now() - t0;
    const ticks = Math.round((rooms.loopTime - before) / TICK_MS);
    ticksStepped += ticks;
    if (ticks > 0) pumpSamples.push(ms);
    for (const v of bucket.values()) tickSamples.push(v);
    bucket.clear();
    return out;
  };

  /** Shots, hits, kills and deaths so far in every running match, humans and bots apart. */
  const combat = () => {
    const out = { humanShots: 0, humanHits: 0, humanKills: 0, humanDeaths: 0, botShots: 0, botKills: 0 };
    for (const room of rooms.rooms.values()) {
      const m = room.match;
      if (!m || m.ended) continue;
      for (const p of m.players.values()) {
        if (p.brain) {
          out.botShots += p.shots;
          out.botKills += p.score.kills;
        } else {
          out.humanShots += p.shots;
          out.humanHits += p.shotsHit;
          out.humanKills += p.score.kills;
          out.humanDeaths += p.score.deaths;
        }
      }
    }
    return out;
  };
  let combat0 = null;
  const census = () => {
    let live = 0;
    let humans = 0;
    let bots = 0;
    let guided = 0;
    let bodies = 0;
    let humansWithBody = 0;
    for (const room of rooms.rooms.values()) {
      const h = room.humanCount();
      humans += h;
      bots += room.players.size - h;
      const m = room.match;
      if (m && !m.ended && m.phase === PHASE.LIVE) live++;
      if (m && m.guided) guided++;
      if (m && !m.ended) {
        for (const p of m.players.values()) {
          if (!p.hasEntity) continue;
          bodies++;
          if (p.room.conn) humansWithBody++;
        }
      }
    }
    return { rooms: rooms.size, live, humans, bots, guided, bodies, humansWithBody };
  };

  const loop = monitorEventLoopDelay({ resolution: 10 });
  let cpu0 = process.cpuUsage();
  let elu0 = performance.eventLoopUtilization();
  let wall0 = performance.now();
  let rssMax = 0;
  let ticks0Time = 0;
  setInterval(() => {
    if (measuring) rssMax = Math.max(rssMax, process.memoryUsage.rss());
  }, 500).unref();

  process.on('message', async (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'status') {
      process.send({ type: 'status', census: census() });
    } else if (msg.type === 'start') {
      tickSamples = [];
      pumpSamples = [];
      ticksStepped = 0;
      bytesOut = 0;
      framesOut = 0;
      bytesIn = 0;
      framesIn = 0;
      bucket.clear();
      loop.reset();
      loop.enable();
      cpu0 = process.cpuUsage();
      elu0 = performance.eventLoopUtilization();
      wall0 = performance.now();
      ticks0Time = rooms.loopTime;
      rssMax = process.memoryUsage.rss();
      combat0 = combat();
      measuring = true;
    } else if (msg.type === 'stop') {
      measuring = false;
      loop.disable();
      const wallMs = performance.now() - wall0;
      const cpu = process.cpuUsage(cpu0);
      const elu = performance.eventLoopUtilization(elu0);
      const mem = process.memoryUsage();
      const ticks = tickSamples.slice().sort((a, b) => a - b);
      const pumps = pumpSamples.slice().sort((a, b) => a - b);
      process.send({
        type: 'stats',
        stats: {
          wallMs,
          priority: priority.applied ? priority.level : `normal (${priority.error})`,
          tick: { n: ticks.length, p50: percentile(ticks, 0.5), p95: percentile(ticks, 0.95), p99: percentile(ticks, 0.99), max: ticks.at(-1) || 0, mean: ticks.reduce((a, b) => a + b, 0) / (ticks.length || 1) },
          pump: { p99: percentile(pumps, 0.99), max: pumps.at(-1) || 0 },
          ticksDue: wallMs / TICK_MS,
          ticksStepped,
          loopTimeAdvanced: (rooms.loopTime - ticks0Time) / TICK_MS,
          loop: { p50: loop.percentile(50) / 1e6, p99: loop.percentile(99) / 1e6, max: loop.max / 1e6, mean: loop.mean / 1e6 },
          elu: elu.utilization,
          cpuCore: (cpu.user + cpu.system) / 1000 / wallMs,
          rss: mem.rss,
          rssMax,
          heapUsed: mem.heapUsed,
          bytesOut,
          framesOut,
          bytesIn,
          framesIn,
          census: census(),
          combat: Object.fromEntries(Object.entries(combat()).map(([k, v]) => [k, v - (combat0 ? combat0[k] : 0)])),
        },
      });
    } else if (msg.type === 'exit') {
      await server.close();
      accounts.close();
      process.exit(0);
    }
  });
  process.send({ type: 'ready', tokens, port: server.port });
}

// ---------------------------------------------------------- client role ---
/**
 * One synthetic player on a real socket. Speaks the protocol the browser speaks; moves, aims at the
 * nearest enemy of the last snapshot and fires in bursts.
 */
export async function loadClientKit() {
  const { default: WebSocket } = await import('ws');
  const protocol = await import('../shared/protocol.js');
  const { BUILD_ID } = await import('../shared/build.js');
  const constants = await import('../shared/constants.js');
  const { roundTo, wrapAngle, clamp, mulberry32 } = await import('../shared/math.js');
  const { initMaps, getMap } = await import('../shared/maps/index.js');
  const { createWorld, createRayHit } = await import('../shared/sim/world.js');
  await initMaps({ build: true });
  // The client builds the map too: a player shoots only at what it can see, and walks around walls.
  const worlds = new Map();
  const worldFor = (id) => {
    if (!worlds.has(id)) worlds.set(id, createWorld(getMap(id)));
    return worlds.get(id);
  };
  return { WebSocket, ...protocol, BUILD_ID, ...constants, roundTo, wrapAngle, clamp, mulberry32, worldFor, createRayHit };
}

/**
 * @param {any} kit @param {number} index @param {string} url @param {string} token a returning player's guest token ('' = new)
 * @param {{on: boolean, gaps: number[], killEvents: number}} window what the measurement window collects across players
 */
export function createPlayer(kit, index, url, token, window) {
  const { WebSocket, C2S, S2C, encode, decode, encodeInput, encodePing, createSnapshotReader, PROTOCOL_VERSION, BUILD_ID, BUTTON, DT, PHASE, PFLAG, RAY, PING_INTERVAL_MS, MAX_CMDS_PER_MESSAGE, ANGLE_DECIMALS, PITCH_LIMIT, roundTo, wrapAngle, clamp, mulberry32, worldFor, createRayHit } = kit;
  const hit = createRayHit();
  const rng = mulberry32(0x51ac0de + index * 7919);
  const name = `Load${index + 1}`;
  const ws = new WebSocket(url, { perMessageDeflate: false, ...(kit.lookup ? { lookup: kit.lookup } : {}) });
  /** Rebuilds the snapshot deltas, as the browser's ctx.net does; its newest frame rides on every input. */
  const reader = createSnapshotReader();
  /** [ms, frame] of the frames rebuilt, oldest first, for an ack that lags like a real round trip. */
  const rebuilt = [];
  const ackDelay = kit.ackDelay || 0;
  const ackNow = (now) => {
    if (ackDelay <= 0) return reader.ack();
    let ack = 0;
    while (rebuilt.length && rebuilt[0][0] <= now - ackDelay) ack = rebuilt.shift()[1];
    if (ack) c.ackHeld = ack;
    return reader.ack() === 0 ? 0 : c.ackHeld;
  };
  const c = {
    ackHeld: 0,
    name, ws, id: 0, team: new Map(), errors: [], kicked: '', opened: false, closed: false, guided: false,
    inMatch: false, hasBody: false, alive: false, x: 0, y: 0, z: 0, players: [], renderTime: 0,
    seq: 0, sentCmds: 0, acked: 0, snapshots: 0, bytesIn: 0, kills: 0, deaths: 0, phase: -1,
    yaw: rng() * 6.28, pitch: 0, strafe: 0, nextStrafe: 0, lastSnapAt: 0,
    world: null, target: 0, nextLook: 0, moveYaw: rng() * 6.28, turnUntil: 0, nextProbe: 0, shots: 0, goalYaw: 0, lastX: 0, lastZ: 0, nextStuck: 0,
  };
  const timers = [];
  let started = 0;
  let produced = 0;

  /** Is the point (x, y, z) in sight from this player's eye? */
  function sees(x, y, z) {
    if (!c.world) return true;
    const dx = x - c.x;
    const dy = y - (c.y + 1.6);
    const dz = z - c.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.5) return true;
    return !c.world.raycast(c.x, c.y + 1.6, c.z, dx / d, dy / d, dz / d, d, RAY.BULLET, hit);
  }

  function enemy(p) {
    if (p.id === c.id || !(p.flags & PFLAG.ALIVE)) return false;
    const mine = c.team.get(c.id);
    const theirs = c.team.get(p.id);
    return !(mine && theirs && mine === theirs);
  }

  // A human's habits: every 100 ms (a reaction time) look for the nearest enemy in sight; aim at it
  // with a small wobble and fire in bursts while it stays in sight; with nobody in sight, run around
  // and turn away from walls, drifting toward the nearest enemy.
  function aimAndButtons(t) {
    let b = 0;
    if (t >= c.nextLook) {
      c.nextLook = t + 0.1;
      c.target = 0;
      const list = c.players.filter(enemy).map((p) => ({ p, d: Math.hypot(p.x - c.x, p.z - c.z) })).sort((a, b2) => a.d - b2.d);
      for (let i = 0; i < Math.min(3, list.length); i++) {
        const { p, d } = list[i];
        if (d < 60 && sees(p.x, p.y + 1.2, p.z)) {
          c.target = p.id;
          break;
        }
      }
      // Nobody in sight: head for the nearest enemy (a human goes where the fight is).
      if (list.length > 0) c.goalYaw = Math.atan2(-(list[0].p.x - c.x), -(list[0].p.z - c.z));
    }
    if (t >= c.nextStrafe) {
      c.nextStrafe = t + 0.5 + rng() * 0.8;
      c.strafe = rng() < 0.4 ? 0 : rng() < 0.5 ? BUTTON.LEFT : BUTTON.RIGHT;
    }
    const best = c.target ? c.players.find((p) => p.id === c.target && (p.flags & PFLAG.ALIVE)) : null;
    if (best) {
      const dx = best.x - c.x;
      const dz = best.z - c.z;
      const d = Math.max(0.1, Math.hypot(dx, dz));
      const dy = best.y + 1.2 - (c.y + 1.6);
      const wobble = Math.sin(t * 7 + index) * 0.025;
      c.yaw = wrapAngle(Math.atan2(-dx, -dz) + wobble);
      c.pitch = clamp(Math.atan2(dy, d) + wobble * 0.5, -PITCH_LIMIT, PITCH_LIMIT);
      if (d > 12) b |= BUTTON.FORWARD;
      b |= c.strafe;
      // Bursts: 0.35 s on, 0.25 s off.
      if ((t % 0.6) < 0.35) b |= BUTTON.FIRE;
      if (d > 15) b |= BUTTON.ADS;
    } else {
      // Steer: four times a second take the free direction closest to the goal (feeling 3 m ahead at
      // knee and chest height); stuck for a second, run somewhere else for a moment.
      if (t >= c.nextProbe && c.world) {
        c.nextProbe = t + 0.25;
        if (t >= c.nextStuck) {
          c.nextStuck = t + 1;
          if (Math.hypot(c.x - c.lastX, c.z - c.lastZ) < 1) {
            c.moveYaw = wrapAngle(c.moveYaw + Math.PI * (0.5 + rng()));
            c.turnUntil = t + 1.5;
          }
          c.lastX = c.x;
          c.lastZ = c.z;
        }
        if (t >= c.turnUntil) {
          const free = (yaw) => {
            const fx = -Math.sin(yaw);
            const fz = -Math.cos(yaw);
            return !c.world.raycast(c.x, c.y + 0.5, c.z, fx, 0, fz, 3, RAY.PLAYER, hit) && !c.world.raycast(c.x, c.y + 1.2, c.z, fx, 0, fz, 3, RAY.PLAYER, hit);
          };
          const side = rng() < 0.5 ? 1 : -1;
          for (const off of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.4, -2.4]) {
            const yaw = wrapAngle(c.goalYaw + off * side);
            if (free(yaw)) {
              c.moveYaw = yaw;
              break;
            }
          }
        }
      }
      c.yaw = c.moveYaw;
      c.pitch = 0;
      b |= BUTTON.FORWARD | c.strafe;
      if (rng() < 0.6) b |= BUTTON.SPRINT;
    }
    if (rng() < 0.004) b |= BUTTON.JUMP;
    if (rng() < 0.003) b |= BUTTON.CROUCH;
    if (!(b & BUTTON.FIRE) && rng() < 0.005) b |= BUTTON.RELOAD;
    if (b & BUTTON.FIRE) c.shots++;
    return b;
  }

  // Cmds are due at 60/s from the first frame with a body; each timer fire sends what is due in one
  // message, as a browser sends one message per rendered frame.
  function pumpInput() {
    if (c.closed || !c.inMatch || !c.hasBody || ws.readyState !== 1) {
      started = 0;
      produced = 0;
      return;
    }
    const now = performance.now();
    if (!started) started = now;
    const due = Math.floor((now - started) / (DT * 1000));
    const cmds = [];
    while (produced < due && cmds.length < MAX_CMDS_PER_MESSAGE) {
      produced++;
      const buttons = c.alive && c.phase === PHASE.LIVE ? aimAndButtons(produced * DT) : 0;
      c.seq += 1;
      cmds.push({ seq: c.seq, buttons, yaw: roundTo(c.yaw, ANGLE_DECIMALS), pitch: roundTo(c.pitch, ANGLE_DECIMALS), slot: 0, rt: Math.round(c.renderTime) });
    }
    if (produced < due) produced = due;
    if (cmds.length > 0) {
      c.sentCmds += cmds.length;
      ws.send(encodeInput(cmds, cmds.length, ackNow(now)));
    }
  }

  ws.on('open', () => {
    c.opened = true;
    ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID, ...(token ? { guest: token } : {}) }));
    timers.push(setInterval(() => ws.readyState === 1 && ws.send(encodePing(performance.now())), PING_INTERVAL_MS));
    timers.push(setInterval(pumpInput, 8));
  });
  ws.on('message', (raw, isBinary) => {
    c.bytesIn += raw.length || 0;
    const msg = decode(isBinary ? raw : raw.toString(), reader);
    if (msg && msg.t === S2C.SNAPSHOT) {
      if (ackDelay > 0) rebuilt.push([performance.now(), reader.ack()]);
      if (window.on && index < SECTION_SAMPLE) tallySnapshot(window.sections, reader.last);
    }
    if (!msg) {
      c.errors.push('undecodable frame');
      return;
    }
    switch (msg.t) {
      case S2C.WELCOME:
        ws.send(encode(C2S.QUICK_PLAY, { name }));
        break;
      case S2C.ROOM_STATE:
        c.id = msg.you;
        c.team = new Map(msg.room.players.map((p) => [p.id, p.team]));
        break;
      case S2C.MATCH_START:
        c.inMatch = true;
        c.hasBody = false;
        c.guided = !!msg.match.guided;
        c.world = kit.worldFor(msg.match.mapId);
        // The map takes a moment to build in a browser.
        setTimeout(() => ws.readyState === 1 && ws.send(encode(C2S.LOADED)), 800 + Math.floor(rng() * 1200));
        break;
      case S2C.SNAPSHOT: {
        const s = msg.snap;
        c.snapshots++;
        const at = performance.now();
        // How evenly the world reaches a player: the gap between consecutive snapshots (nominal 33.3 ms).
        if (window.on && c.lastSnapAt) window.gaps.push(at - c.lastSnapAt);
        c.lastSnapAt = at;
        if (window.on && index === 0) for (const ev of s.events) if (ev.type === 'kill') window.killEvents++;
        c.phase = s.phase;
        c.renderTime = s.time - 100;
        c.players = s.players;
        // The public list leaves this player out: its own state is `self`.
        if (s.self) {
          c.hasBody = true;
          c.alive = s.self.alive;
          c.acked = s.ack;
          c.x = s.self.x;
          c.y = s.self.y;
          c.z = s.self.z;
        }
        for (const ev of s.events) {
          if (ev.type !== 'kill') continue;
          if (ev.killer === c.id) c.kills++;
          if (ev.victim === c.id) c.deaths++;
        }
        break;
      }
      case S2C.KICKED:
        c.kicked = msg.reason;
        break;
      case S2C.ERROR:
        c.errors.push(`${msg.code}: ${msg.message}`);
        break;
      default:
        // pong, profile, progress, challenge, chat, matchEnd, idleWarning: nothing to do
    }
  });
  ws.on('close', () => {
    c.closed = true;
    for (const t of timers) clearInterval(t);
  });
  ws.on('error', (err) => c.errors.push(`socket: ${err.message}`));
  c.stop = () => {
    for (const t of timers) clearInterval(t);
    try {
      if (ws.readyState === 1) ws.send(encode(C2S.LEAVE_ROOM));
      ws.close(1000);
    } catch {
      // already closed
    }
  };
  return c;
}

// ---------------------------------------------------------------- tunnel ---
function cloudflaredPath() {
  if (process.env.CLOUDFLARED) return process.env.CLOUDFLARED;
  for (const p of [join(homedir(), 'cloudflared.exe'), join(homedir(), 'cloudflared', 'cloudflared.exe')]) if (existsSync(p)) return p;
  return 'cloudflared';
}

/** CPU seconds a process of ours has used so far (Windows: its TotalProcessorTime), or NaN. */
function processCpuSeconds(pid) {
  if (process.platform !== 'win32') return Promise.resolve(NaN);
  return new Promise((done) => {
    execFile('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).TotalProcessorTime.TotalSeconds`], { windowsHide: true }, (err, out) => {
      done(err ? NaN : Number(String(out).trim().replace(',', '.')));
    });
  });
}

/**
 * Name lookups for the tunnel's new address straight from Cloudflare's resolver: the system's would
 * cache the "no such name" of a first try made before the name exists, for minutes.
 */
const resolver = new Resolver();
resolver.setServers(['1.1.1.1', '1.0.0.1']);
export function tunnelLookup(hostname, options, callback) {
  const cb = typeof options === 'function' ? options : callback;
  resolver.resolve4(hostname, (err, addresses) => {
    if (err) return cb(err);
    if (options && options.all) return cb(null, addresses.map((address) => ({ address, family: 4 })));
    return cb(null, addresses[0], 4);
  });
}

function healthy(url) {
  return new Promise((done) => {
    const req = httpsGet(`${url}/healthz`, { lookup: tunnelLookup, timeout: 4000 }, (res) => {
      res.resume();
      done(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(false));
  });
}

/** A quick tunnel to 127.0.0.1:port; resolves with its child and https address once it answers. */
async function startTunnel(port, protocol = '') {
  const args = ['tunnel', '--no-autoupdate', ...(protocol ? ['--protocol', protocol] : []), '--url', `http://127.0.0.1:${port}`];
  const child = spawn(cloudflaredPath(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    return { child, url: await tunnelAddress(child) };
  } catch (err) {
    // Ours, and never left running when it did not come up. One creation per step and no retry loop:
    // quick tunnels are rate-limited per address, and the public tunnel's watchdog needs them.
    if (child.exitCode === null) child.kill();
    throw err;
  }
}

async function tunnelAddress(child) {
  const url = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('the quick tunnel gave no address within 30 s')), 30000);
    const on = (chunk) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString());
      if (!m) return;
      clearTimeout(timer);
      done(m[0]);
    };
    child.stdout.on('data', on);
    child.stderr.on('data', on);
    child.once('exit', (code) => fail(new Error(`cloudflared exited (${code})`)));
  });
  // A new name takes a few seconds to resolve everywhere.
  const until = performance.now() + 25000;
  for (;;) {
    if (await healthy(url)) break;
    if (performance.now() > until) throw new Error(`${url} never answered`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  return url;
}

/** Bytes this machine's network adapters have sent and received so far (Windows), else NaN. */
function adapterBytes() {
  if (process.platform !== 'win32') return Promise.resolve({ sent: NaN, received: NaN });
  const script = '$s = Get-NetAdapterStatistics; "$(($s | Measure-Object SentBytes -Sum).Sum) $(($s | Measure-Object ReceivedBytes -Sum).Sum)"';
  return new Promise((done) => {
    execFile('powershell', ['-NoProfile', '-Command', script], { windowsHide: true }, (err, out) => {
      const [sent, received] = String(out).trim().split(/\s+/).map(Number);
      done(err ? { sent: NaN, received: NaN } : { sent, received });
    });
  });
}

// ---------------------------------------------------------- orchestrator ---
class GuardTripped extends Error {}

function waitMessage(child, type, timeoutMs) {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.off('message', on);
      fail(new Error(`no "${type}" from the server within ${timeoutMs} ms`));
    }, timeoutMs);
    function on(msg) {
      if (!msg || msg.type !== type) return;
      clearTimeout(timer);
      child.off('message', on);
      done(msg);
    }
    child.on('message', on);
  });
}

async function runStep(kit, step, opts, guardTick) {
  /** When the load starts (a tunnel's start-up is not part of a step's 60 s). */
  let t0 = performance.now();
  const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-load-'));
  const env = { ...process.env };
  for (const k of ['PORT', 'DATA_DIR', 'TRUST_PROXY', 'PROXY_HOPS', 'HOST', 'GOOGLE_CLIENT_ID', 'SESSION_SECRET', 'BMC_WEBHOOK_SECRET', 'BMC_PAGE_URL', 'DEV_LOGIN']) delete env[k];
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--role=server', `--port=${opts.port}`, `--data=${dataDir}`, `--returning=${step.returning}`], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env, windowsHide: true,
  });
  const exited = new Promise((done) => child.once('exit', done));
  /** @type {{child: import('node:child_process').ChildProcess, url: string}|null} */
  let tunnel = null;
  const players = [];
  const loop = monitorEventLoopDelay({ resolution: 10 });
  const win = { on: false, gaps: [], killEvents: 0, sections: createSectionTally() };
  try {
    const ready = await waitMessage(child, 'ready', 30000);
    let url = `ws://127.0.0.1:${ready.port}/ws`;
    if (opts.tunnel) {
      tunnel = await startTunnel(ready.port, opts.tunnelProtocol);
      url = `${tunnel.url.replace(/^https/, 'wss')}/ws`;
      kit.lookup = tunnelLookup;
      t0 = performance.now();
    }
    const total = step.returning + step.fresh;
    // Newcomers first (they take the guided rooms), then the returning players, 40 ms apart.
    for (let i = 0; i < total; i++) {
      const token = i < step.fresh ? '' : ready.tokens[i - step.fresh];
      players.push(createPlayer(kit, i, url, token, win));
      await new Promise((r) => setTimeout(r, 40));
      await guardTick();
    }
    // Wait for every room to be LIVE with every player in it.
    let census = null;
    const waitFrom = performance.now();
    const readyBy = waitFrom + 30000;
    while (total > 0) {
      await guardTick();
      child.send({ type: 'status' });
      census = (await waitMessage(child, 'status', 5000)).census;
      const allLive = census.rooms > 0 && census.live === census.rooms;
      if (allLive && census.humansWithBody === total) break;
      // Over a real network a socket can fail (it is reported with the errors): 80% after 12 s will do.
      if (allLive && performance.now() - waitFrom > 12000 && census.humansWithBody >= Math.ceil(total * 0.8)) break;
      if (performance.now() > readyBy) throw new Error(`rooms not live in time: ${JSON.stringify(census)}; ${[...new Set(players.flatMap((p) => p.errors))].slice(0, 3).join(' | ')}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    // One extra second so the first live snapshots and spawns settle.
    await new Promise((r) => setTimeout(r, 1000));
    const window = Math.min(opts.seconds * 1000, STEP_MAX_MS - (performance.now() - t0) - 4000);
    if (window < 15000) throw new Error(`only ${Math.round(window / 1000)} s left for the measurement: not a valid step`);
    // The tunnel's samples come from PowerShell (about a second each): taken first, each timed at its
    // midpoint, so the other counters start exactly with the window.
    let tun0At = performance.now();
    const tunnelCpu0 = tunnel ? await processCpuSeconds(tunnel.child.pid) : NaN;
    const net0 = tunnel ? await adapterBytes() : null;
    tun0At = (tun0At + performance.now()) / 2;
    const sent0 = players.map((p) => p.sentCmds);
    const acked0 = players.map((p) => p.acked);
    const snaps0 = players.map((p) => p.snapshots);
    const kills0 = players.reduce((n, p) => n + p.kills, 0);
    const m0 = machineTimes();
    const cpuSelf0 = process.cpuUsage();
    loop.enable();
    win.on = true;
    child.send({ type: 'start' });
    const w0 = performance.now();
    while (performance.now() - w0 < window) {
      await new Promise((r) => setTimeout(r, Math.min(GUARD_POLL_MS, window - (performance.now() - w0))));
      await guardTick();
    }
    child.send({ type: 'stop' });
    win.on = false;
    const { stats } = await waitMessage(child, 'stats', 5000);
    const gaps = win.gaps.sort((a, b) => a - b);
    const wallS = (performance.now() - w0) / 1000;
    const m1 = machineTimes();
    const cpuSelf = process.cpuUsage(cpuSelf0);
    loop.disable();
    let tun1At = performance.now();
    const tunnelCpu = tunnel ? (await processCpuSeconds(tunnel.child.pid)) - tunnelCpu0 : NaN;
    const net1 = tunnel ? await adapterBytes() : null;
    tun1At = (tun1At + performance.now()) / 2;
    const tunS = (tun1At - tun0At) / 1000;
    // Per player: the players that were in (over a real network one may fail to connect).
    const n = Math.max(1, stats.census.humans || total);
    const result = {
      step: step.label,
      returning: step.returning,
      fresh: step.fresh,
      seconds: round(stats.wallMs / 1000, 1),
      priority: stats.priority,
      census: stats.census,
      combat: stats.combat,
      tick: Object.fromEntries(Object.entries(stats.tick).map(([k, v]) => [k, round(v, 3)])),
      pump: Object.fromEntries(Object.entries(stats.pump).map(([k, v]) => [k, round(v, 3)])),
      ticksPerSecond: round(stats.ticksStepped / (stats.wallMs / 1000), 1),
      ticksDropped: Math.max(0, Math.round(stats.ticksDue - stats.loopTimeAdvanced)),
      loop: Object.fromEntries(Object.entries(stats.loop).map(([k, v]) => [k, round(v, 2)])),
      elu: round(stats.elu * 100, 1),
      cpu: {
        serverCorePct: round(stats.cpuCore * 100, 1),
        serverMachinePct: round((stats.cpuCore * 100) / cpus().length, 1),
        machinePct: round((1 - (m1.idle - m0.idle) / Math.max(1, m1.total - m0.total)) * 100, 1),
        clientsCorePct: round(((cpuSelf.user + cpuSelf.system) / 1e6 / wallS) * 100, 1),
        tunnelCorePct: Number.isFinite(tunnelCpu) ? round((tunnelCpu / tunS) * 100, 1) : null,
      },
      via: tunnel ? `tunnel${opts.tunnelProtocol ? ` (${opts.tunnelProtocol})` : ''}` : 'loopback',
      // Through the tunnel, what the network adapters carried over the window: the server's snapshots
      // going up to the edge, plus the synthetic players' own input going up and snapshots coming down.
      adapter: net0 && net1 ? { sentMbps: round(((net1.sent - net0.sent) * 8) / 1e6 / tunS, 3), receivedMbps: round(((net1.received - net0.received) * 8) / 1e6 / tunS, 3) } : null,
      memMB: { rss: round(stats.rss / 1048576, 1), rssMax: round(stats.rssMax / 1048576, 1), heap: round(stats.heapUsed / 1048576, 1) },
      net: {
        outKBps: round(stats.bytesOut / 1024 / wallS, 1),
        outPerPlayerKBps: round(stats.bytesOut / 1024 / wallS / n, 2),
        outMbps: round((stats.bytesOut * 8) / 1e6 / wallS, 3),
        outFramesPerPlayer: round(stats.framesOut / wallS / n, 1),
        outWireMbps: round(((stats.bytesOut + stats.framesOut * WIRE_OVERHEAD_BYTES) * 8) / 1e6 / wallS, 3),
        inPerPlayerKBps: round(stats.bytesIn / 1024 / wallS / n, 2),
        inFramesPerPlayer: round(stats.framesIn / wallS / n, 1),
      },
      players: {
        cmdsPerSecond: round(players.reduce((s, p, i) => s + p.sentCmds - sent0[i], 0) / wallS / n, 1),
        ackedPerSecond: round(players.reduce((s, p, i) => s + p.acked - acked0[i], 0) / wallS / n, 1),
        snapshotsPerSecond: round(players.reduce((s, p, i) => s + p.snapshots - snaps0[i], 0) / wallS / n, 1),
        kills: players.reduce((s, p) => s + p.kills, 0) - kills0,
        killEvents: win.killEvents,
        snapshotSections: sectionReport(win.sections),
        snapshotGapMs: { p50: round(percentile(gaps, 0.5), 1), p99: round(percentile(gaps, 0.99), 1), max: round(gaps.at(-1) || 0, 1) },
        guided: players.filter((p) => p.guided).length,
        errors: [...new Set(players.flatMap((p) => p.errors))].slice(0, 5),
        kicked: players.filter((p) => p.kicked).length,
        loopP99: round(loop.percentile(99) / 1e6, 1),
      },
      stepSeconds: 0,
    };
    for (const p of players) p.stop();
    players.length = 0;
    child.send({ type: 'exit' });
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    result.stepSeconds = round((performance.now() - t0) / 1000, 1);
    return result;
  } finally {
    for (const p of players) p.stop();
    if (tunnel && tunnel.child.exitCode === null) tunnel.child.kill();
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

function row(r) {
  const c = r.census;
  return [
    r.step.padEnd(6),
    `${c.humans}h ${c.bots}b ${c.rooms}r${c.guided ? ` (${c.guided}g)` : ''}`.padEnd(18),
    `tick p50 ${r.tick.p50.toFixed(2)} p95 ${r.tick.p95.toFixed(2)} p99 ${r.tick.p99.toFixed(2)} max ${r.tick.max.toFixed(1)} ms`.padEnd(50),
    `${r.ticksPerSecond} t/s`.padEnd(10),
    `snap gap p99 ${r.players.snapshotGapMs.p99} ms`.padEnd(20),
    `loop p99 ${r.loop.p99} ms ELU ${r.elu}%`.padEnd(26),
    `cpu ${r.cpu.serverCorePct}%core mach ${r.cpu.machinePct}% cli ${r.cpu.clientsCorePct}%${r.cpu.tunnelCorePct !== null ? ` tunnel ${r.cpu.tunnelCorePct}%` : ''}`.padEnd(36),
    `rss ${r.memMB.rss} MB`.padEnd(13),
    `kills ${r.combat.humanKills}h/${r.combat.botKills}b hit ${r.combat.humanShots ? Math.round((100 * r.combat.humanHits) / r.combat.humanShots) : 0}%`.padEnd(22),
    `out ${r.net.outPerPlayerKBps} KB/s/pl ${r.net.outMbps} Mbps (wire ~${r.net.outWireMbps})`,
  ].join(' ');
}

async function main() {
  const flags = parseFlags();
  for (const k of ['port', 'seconds', 'ack-delay', 'guard-port']) {
    if (flags[k] === true) throw new Error(`--${k} needs a value (--${k}=<n>)`);
  }
  if (flags.role === 'server') {
    await serverRole(flags);
    return;
  }
  const steps = parseSteps(flags.steps || '0,2,4,8,12,16,24,32,g1,g2');
  const opts = { port: Number(flags.port || 3170), seconds: Math.max(5, Number(flags.seconds || 40)), tunnel: !!flags.tunnel, tunnelProtocol: typeof flags['tunnel-protocol'] === 'string' ? flags['tunnel-protocol'] : '' };
  const ackDelay = Math.max(0, Number(flags['ack-delay'] || 0));
  if (opts.port === 3000) throw new Error('never port 3000: the public server uses it');
  const guardPort = Number(flags['guard-port'] || 3000);
  const guarded = !flags['no-guard'];
  const guard = createGuard();
  let lastPoll = 0;
  const guardTick = async () => {
    if (!guarded || performance.now() - lastPoll < GUARD_POLL_MS) return;
    lastPoll = performance.now();
    const verdict = guard.update(await pollNetstat(guardPort), performance.now());
    if (verdict.busy) throw new GuardTripped(`players on :${guardPort} (${verdict.reason})`);
  };
  /** Before a step: the guarded port must be quiet (a health check is waited out). */
  const waitQuiet = async () => {
    if (!guarded) return;
    const until = performance.now() + GUARD_HOLD_MS + 8000;
    for (;;) {
      const keys = await pollNetstat(guardPort);
      const verdict = guard.update(keys, performance.now());
      lastPoll = performance.now();
      if (verdict.busy) throw new GuardTripped(`players on :${guardPort} (${verdict.reason})`);
      if (keys.length === 0) return;
      if (performance.now() > until) throw new GuardTripped(`:${guardPort} never went quiet`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  };

  const kit = await loadClientKit();
  kit.ackDelay = ackDelay;
  const results = [];
  const jsonFile = typeof flags.json === 'string' ? resolve(flags.json) : null;
  console.log(`load-test: ${steps.map((s) => s.label).join(', ')} on 127.0.0.1:${opts.port}, ${opts.seconds} s windows, ${cpus().length} logical CPUs (${cpus()[0]?.model.trim()})${ackDelay ? `, acks ${ackDelay} ms late` : ''}${guarded ? `, guarding :${guardPort}` : ', NO guard'}`);
  let code = 0;
  for (const step of steps) {
    try {
      await waitQuiet();
      const r = await runStep(kit, step, opts, guardTick);
      results.push(r);
      console.log(row(r));
      if (r.players.snapshotSections.frames) console.log(`        snapshot bytes per frame: ${JSON.stringify(r.players.snapshotSections)}`);
      if (r.players.snapshotSections.frames) console.log();
      if (r.players.errors.length || r.players.kicked) console.log(`        errors: ${r.players.errors.join(' | ') || '-'}; kicked ${r.players.kicked}`);
      if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify(results, null, 2)}\n`);
    } catch (err) {
      if (err instanceof GuardTripped) {
        console.log(`load-test: STOPPED at step ${step.label}: ${err.message}`);
        code = 2;
        break;
      }
      console.log(`load-test: step ${step.label} failed: ${(err && err.stack) || err}`);
      code = 1;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify(results, null, 2)}\n`);
  process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
