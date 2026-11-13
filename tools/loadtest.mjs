#!/usr/bin/env node
// Server load test: what a full room costs the machine that hosts it.
//
//   node tools/loadtest.mjs [--n=12] [--seconds=40] [--map=drydock] [--mode=tdm] [--bots=0]
//
// Starts the real server in this process on a free port, connects --n headless
// players (tools/botclient.mjs in a child process: valid input at 60 cmds/s,
// walking, turning and firing) and measures, over the live part of the match:
//   - simulation cost: ms per 60 Hz tick (p50 / p99 / max) and the share of a tick it uses
//   - server CPU: process time per wall second (simulation, encoding and socket I/O)
//   - event-loop delay: how late timers fire (p99 / max)
//   - bandwidth: bytes per second to and from each player, and the total upload the host needs
// Exits 1 if the bots report a protocol error or the server misses its budget.
import { spawn } from 'node:child_process';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { TICK_MS, SNAPSHOT_EVERY } from '../shared/constants.js';

const flags = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }),
);
const n = Math.max(1, Math.min(12, Number(flags.n || 12)));
const seconds = Math.max(10, Number(flags.seconds || 40));
const map = String(flags.map || 'drydock');
const mode = String(flags.mode || 'tdm');
const bots = Number(flags.bots || 0);
/** Seconds at the start left out of the figures: connecting, loading, the countdown. */
const WARMUP = 8;

// Count every frame the server's sockets carry (the server and this script share the ws module).
let bytesOut = 0;
let bytesIn = 0;
let framesOut = 0;
/** ms between consecutive snapshots to the same player: how evenly the world reaches them. */
const snapGaps = [];
const lastSnap = new WeakMap();
const send = WebSocket.prototype.send;
WebSocket.prototype.send = function (data, ...rest) {
  bytesOut += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength || data.length || 0;
  framesOut++;
  // Hot messages are JSON arrays tagged by their first element (shared/protocol.js HOT.SNAPSHOT = 3).
  if (measuring && typeof data === 'string' && data.startsWith('[3,')) {
    const now = performance.now();
    const last = lastSnap.get(this);
    if (last !== undefined) snapGaps.push(now - last);
    lastSnap.set(this, now);
  }
  return send.call(this, data, ...rest);
};
const emit = WebSocket.prototype.emit;
WebSocket.prototype.emit = function (event, data, ...rest) {
  if (event === 'message' && data) bytesIn += data.byteLength || data.length || 0;
  return emit.call(this, event, data, ...rest);
};

const server = await startServer({ port: 0, quiet: true });
const rooms = server.rooms;

// Time every pump of the room loop, and how many ticks it advanced.
const tickCosts = [];
let measuring = false;
const pump = rooms.pump.bind(rooms);
rooms.pump = (now) => {
  if (!measuring) return pump(now);
  const before = rooms.loopTime;
  const t0 = performance.now();
  const out = pump(now);
  const ms = performance.now() - t0;
  const ticks = Math.round((rooms.loopTime - before) / TICK_MS);
  if (ticks > 0) tickCosts.push(ms / ticks);
  return out;
};

const loop = monitorEventLoopDelay({ resolution: 5 });
const child = spawn(process.execPath, [
  fileURLToPath(new URL('./botclient.mjs', import.meta.url)),
  `--url=ws://127.0.0.1:${server.port}/ws`, `--n=${n}`, `--seconds=${seconds}`, `--map=${map}`, `--mode=${mode}`, `--bots=${bots}`, '--quiet',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let botOutput = '';
child.stdout.on('data', (d) => (botOutput += d));
child.stderr.on('data', (d) => (botOutput += d));

console.log(`loadtest: ${n} players${bots ? ` + ${bots} bots` : ''}, ${map} ${mode}, ${seconds} s (first ${WARMUP} s not counted)`);

let cpu0;
let wall0;
let out0;
let in0;
let frames0;
setTimeout(() => {
  measuring = true;
  loop.enable();
  cpu0 = process.cpuUsage();
  wall0 = performance.now();
  out0 = bytesOut;
  in0 = bytesIn;
  frames0 = framesOut;
}, WARMUP * 1000);

const code = await new Promise((done) => child.on('exit', (c) => done(c ?? 1)));
measuring = false;
loop.disable();
const wall = (performance.now() - wall0) / 1000;
const cpu = process.cpuUsage(cpu0);
await server.close();

const sorted = tickCosts.slice().sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] || 0;
const cpuShare = (cpu.user + cpu.system) / 1e6 / wall;
const outPerPlayer = (bytesOut - out0) / wall / n;
const inPerPlayer = (bytesIn - in0) / wall / n;
const kbit = (bytesPerSecond) => `${((bytesPerSecond * 8) / 1000).toFixed(0)} kbit/s`;
const kb = (bytesPerSecond) => `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;

console.log('');
console.log(`simulation    ${pct(0.5).toFixed(3)} ms per tick (p50), ${pct(0.99).toFixed(3)} p99, ${sorted.at(-1)?.toFixed(3)} max; budget ${TICK_MS.toFixed(2)} ms -> ${((pct(0.5) / TICK_MS) * 100).toFixed(1)}% of one core`);
console.log(`server CPU    ${(cpuShare * 100).toFixed(1)}% of one core (simulation + encoding + sockets)`);
console.log(`event loop    delay p99 ${(loop.percentile(99) / 1e6).toFixed(1)} ms, max ${(loop.max / 1e6).toFixed(1)} ms`);
const gaps = snapGaps.slice().sort((a, b) => a - b);
const gap = (p) => gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] || 0;
console.log(`snapshots     every ${gap(0.5).toFixed(1)} ms (p50); p1 ${gap(0.01).toFixed(1)}, p99 ${gap(0.99).toFixed(1)}, max ${(gaps.at(-1) || 0).toFixed(1)} (nominal ${(TICK_MS * SNAPSHOT_EVERY).toFixed(1)})`);
console.log(`to a player   ${kb(outPerPlayer)} (${kbit(outPerPlayer)}), ${((framesOut - frames0) / wall / n).toFixed(0)} frames/s`);
console.log(`from a player ${kb(inPerPlayer)} (${kbit(inPerPlayer)})`);
console.log(`host upload   ${kbit(outPerPlayer * n)} for all ${n} (${kbit(outPerPlayer * (n - 1))} if the host also plays on this machine)`);
console.log('');
const botLines = botOutput.trim().split('\n');
console.log(botLines.at(-1));
const overBudget = pct(0.99) > TICK_MS * 0.5;
if (overBudget) console.log(`loadtest: FAILED, p99 tick ${pct(0.99).toFixed(2)} ms is over half the ${TICK_MS.toFixed(2)} ms budget`);
process.exit(code !== 0 || overBudget ? 1 : 0);
