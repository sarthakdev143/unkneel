#!/usr/bin/env node
// Headless protocol clients for load and protocol tests.
//
//   node tools/botclient.mjs --url=ws://localhost:3300/ws [--room=CODE] [--n=4] [--seconds=30]
//                            [--map=testrange] [--mode=tdm|ffa] [--bots=0] [--quiet]
//
// Without --room the first client creates a private room and starts the match;
// the others join it. Every client says hello, reports `loaded`, then sends
// valid input with consecutive seq numbers at 60 cmds / second (random walking,
// turning and bursts of fire). A summary of what each client received is
// printed once a second and at the end. Exits 1 on any protocol error: an
// `error` message from the server, an undecodable frame, an unexpected close,
// a snapshot that goes backwards or an ack ahead of what was sent. Benign
// informational S2C types (IGNORED_S2C below) are accepted and ignored.
import { parseFlags } from './lib/argv.mjs';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode, encodeInput, encodePing, createSnapshotReader } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { BUTTON, DT, PHASE, PHASE_NAMES, PING_INTERVAL_MS, MAX_CMDS_PER_MESSAGE, ANGLE_DECIMALS, PITCH_LIMIT } from '../shared/constants.js';
import { roundTo, wrapAngle, clamp, mulberry32 } from '../shared/math.js';

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

/**
 * Benign S2C types this probe accepts and ignores: informational pushes it never acts on
 * (profile/progress/challenge account pushes, the idle warning, the spawn-swap and economy
 * notices, the Demolition bomb notices, a teammate's context ping, a voice-signalling relay
 * addressed to a named target, and a vending acknowledgement). Everything else the switch
 * does not handle still fails, so a future S2C type must be classified here or in the switch,
 * never silently swallowed. Exported for tests/tools-botclient.test.js.
 */
export const IGNORED_S2C = Object.freeze(new Set([
  S2C.PROFILE, S2C.PROGRESS, S2C.CHALLENGE, S2C.IDLE_WARNING, S2C.SPAWN_SWAP, S2C.ECONOMY,
  S2C.BOMB_DROP, S2C.BOMB_PICKUP, S2C.BOMB_PLANT, S2C.BOMB_PLANTED, S2C.BOMB_DEFUSE,
  S2C.BOMB_DEFUSED, S2C.BOMB_EXPLODE, S2C.CONTEXT_PING, S2C.VOICE, S2C.VENDING_RESULT,
]));
/** @param {string} t @returns {boolean} true when the dispatcher accepts `t` and does nothing */
export function isIgnoredS2C(t) {
  return IGNORED_S2C.has(t);
}

const flags = parseFlags();
if (isMain && (flags.help || flags.h)) {
  console.log('usage: node tools/botclient.mjs --url=ws://host:port/ws [--room=CODE] [--n=4] [--seconds=30] [--map=id] [--mode=tdm|ffa] [--bots=0] [--quiet]');
  process.exit(0);
}
const url = String(flags.url || `ws://localhost:${process.env.PORT || 3300}/ws`);
const count = Math.max(1, Math.min(12, Number(flags.n || 4)));
const seconds = Math.max(1, Number(flags.seconds || 30));
const quiet = !!flags.quiet;
const log = (...args) => {
  if (!quiet) console.log(...args);
};

const errors = [];
let roomCode = typeof flags.room === 'string' ? flags.room.toUpperCase() : null;
let finishing = false;
/** Resolves with the room code once the creating client is in its room. */
let announceRoom;
const roomReady = new Promise((resolve) => {
  announceRoom = resolve;
});
if (roomCode) announceRoom(roomCode);

function createClient(index, creates) {
  const name = `Probe-${index + 1}`;
  const rng = mulberry32(0xb07c11e7 + index * 7919);
  const ws = new WebSocket(url);
  /** Rebuilds this socket's snapshot deltas; its newest frame is acknowledged with every input. */
  const reader = createSnapshotReader();
  const c = {
    name, ws, id: 0, snapshots: 0, events: {}, acked: 0, seq: 0, lastTick: -1, phase: -1, alive: false, kills: 0, deaths: 0,
    renderTime: 0, pong: 0, yaw: rng() * 6.28, pitch: 0, buttons: 0, nextDecision: 0, loaded: false, closed: false, opened: false,
  };
  const fail = (message) => {
    errors.push(`${name}: ${message}`);
    console.error(`PROTOCOL ERROR ${name}: ${message}`);
  };
  const timers = [];

  function decide(t) {
    if (t < c.nextDecision) return;
    c.nextDecision = t + 0.4 + rng() * 1.2;
    c.yaw = wrapAngle(c.yaw + (rng() - 0.5) * 2.4);
    c.pitch = clamp((rng() - 0.5) * 0.3, -PITCH_LIMIT, PITCH_LIMIT);
    let b = rng() < 0.85 ? BUTTON.FORWARD : 0;
    if (rng() < 0.2) b |= rng() < 0.5 ? BUTTON.LEFT : BUTTON.RIGHT;
    if (rng() < 0.35) b |= BUTTON.FIRE;
    if (rng() < 0.15) b |= BUTTON.SPRINT;
    if (rng() < 0.08) b |= BUTTON.JUMP;
    if (rng() < 0.06) b |= BUTTON.RELOAD;
    if (rng() < 0.05) b |= BUTTON.CROUCH;
    c.buttons = b;
  }

  // 60 cmds / second, batched like a 30 fps browser would: two per message.
  let started = 0;
  let produced = 0;
  function pump() {
    if (c.closed || !c.id || !c.inMatch || !c.hasEntity) {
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
      decide(produced * DT);
      c.seq += 1;
      cmds.push({
        seq: c.seq, buttons: c.alive ? c.buttons : 0, yaw: roundTo(c.yaw, ANGLE_DECIMALS), pitch: roundTo(c.pitch, ANGLE_DECIMALS),
        slot: 0, rt: Math.round(c.renderTime),
      });
    }
    // A long stall would owe more than one message; drop the backlog like the real client.
    if (produced < due) produced = due;
    if (cmds.length > 0) ws.send(encodeInput(cmds, cmds.length, reader.ack()));
  }

  ws.on('open', () => {
    c.opened = true;
    ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID }));
    timers.push(setInterval(() => ws.readyState === 1 && ws.send(encodePing(performance.now())), PING_INTERVAL_MS));
    timers.push(setInterval(pump, 33));
  });
  ws.on('message', async (raw, isBinary) => {
    const msg = decode(isBinary ? raw : raw.toString(), reader);
    if (!msg) return fail('undecodable frame');
    switch (msg.t) {
      case S2C.WELCOME: {
        if (msg.v !== PROTOCOL_VERSION || msg.build !== BUILD_ID) return fail(`version mismatch (${msg.v} / ${msg.build})`);
        if (creates) {
          const settings = { isPublic: false, botCount: Number(flags.bots || 0) };
          if (typeof flags.map === 'string') settings.mapId = flags.map;
          if (typeof flags.mode === 'string') settings.mode = flags.mode;
          ws.send(encode(C2S.CREATE_ROOM, { name, settings }));
        } else {
          const code = await roomReady;
          ws.send(encode(C2S.JOIN_ROOM, { code, name }));
        }
        return undefined;
      }
      case S2C.ROOM_STATE:
        c.id = msg.you;
        c.room = msg.room;
        if (msg.room.phase === 'lobby') c.inMatch = false;
        if (creates && !roomCode) {
          roomCode = msg.room.code;
          log(`${name} created room ${roomCode} (${msg.room.settings.mapId}, ${msg.room.settings.mode})`);
          announceRoom(roomCode);
        }
        // The host starts once everyone this run expects has joined.
        if (creates && msg.room.phase === 'lobby' && msg.room.hostId === c.id && !c.startSent) {
          const humans = msg.room.players.filter((p) => !p.isBot).length;
          if (humans >= count) {
            c.startSent = true;
            ws.send(encode(C2S.START_MATCH));
          }
        }
        return undefined;
      case S2C.MATCH_START:
        c.inMatch = true;
        c.hasEntity = false;
        c.lastTick = -1;
        c.matchInfo = msg.match;
        ws.send(encode(C2S.LOADED));
        return undefined;
      case S2C.SNAPSHOT: {
        const s = msg.snap;
        c.snapshots++;
        if (s.tick <= c.lastTick) fail(`snapshot tick went from ${c.lastTick} to ${s.tick}`);
        c.lastTick = s.tick;
        c.phase = s.phase;
        c.renderTime = s.time - 100;
        if (s.ack > c.seq) fail(`ack ${s.ack} is ahead of the last seq sent (${c.seq})`);
        if (s.self) {
          if (s.self.id !== c.id) fail(`self.id ${s.self.id} is not this client (${c.id})`);
          for (const key of ['x', 'y', 'z', 'yaw', 'pitch', 'health']) if (!Number.isFinite(s.self[key])) fail(`self.${key} is not finite`);
          c.hasEntity = true;
          c.alive = s.self.alive;
          c.acked = s.ack;
        }
        for (const ev of s.events) {
          c.events[ev.type] = (c.events[ev.type] || 0) + 1;
          if (ev.type === 'kill' && ev.killer === c.id) c.kills++;
          if (ev.type === 'kill' && ev.victim === c.id) c.deaths++;
        }
        return undefined;
      }
      case S2C.MATCH_END:
        c.ended = msg.result;
        return undefined;
      case S2C.PONG:
        c.pong++;
        return undefined;
      case S2C.CHAT:
        return undefined;
      case S2C.KICKED:
        return fail(`kicked (${msg.reason})`);
      case S2C.ERROR:
        return fail(`server error ${msg.code}: ${msg.message}`);
      default:
        // Benign informational pushes (IGNORED_S2C): nothing to do, and not a protocol
        // error. Unknown types still fail, so protocol drift surfaces instead of passing.
        return isIgnoredS2C(msg.t) ? undefined : fail(`unexpected message type ${msg.t}`);
    }
  });
  ws.on('close', (code) => {
    c.closed = true;
    for (const t of timers) clearInterval(t);
    if (!finishing) fail(`socket closed early (code ${code})`);
  });
  ws.on('error', (err) => {
    if (!finishing) fail(`socket error: ${err.message}`);
  });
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

function summary(c) {
  const events = Object.entries(c.events).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  return `${c.name} id=${c.id} phase=${PHASE_NAMES[c.phase] || '-'} snapshots=${c.snapshots} sent=${c.seq} acked=${c.acked} alive=${c.alive} K/D=${c.kills}/${c.deaths} pongs=${c.pong} events: ${events}`;
}

// Only when run as the tool itself (load-test.mjs's pattern): importing this
// module for tests (tools-botclient.test.js) must not open sockets or timers.
if (isMain) {
  log(`botclient: ${count} client${count === 1 ? '' : 's'} -> ${url} for ${seconds} s${roomCode ? ` in room ${roomCode}` : ''}`);
  const clients = [];
  for (let i = 0; i < count; i++) clients.push(createClient(i, i === 0 && !roomCode));

  const progress = setInterval(() => {
    const c = clients[0];
    log(`t+${Math.round(performance.now() / 1000)}s  ${PHASE_NAMES[c.phase] || 'waiting'}  ` + clients.map((k) => `${k.name}:${k.snapshots}snap/${k.acked}ack`).join('  '));
  }, 5000);

  setTimeout(() => {
    finishing = true;
    clearInterval(progress);
    for (const c of clients) {
      if (!c.opened) errors.push(`${c.name}: never connected`);
      else if (c.snapshots === 0) errors.push(`${c.name}: received no snapshot`);
      else if (c.phase === PHASE.LIVE && c.seq > 120 && c.acked < c.seq - 90) errors.push(`${c.name}: the server acknowledged ${c.acked} of ${c.seq} cmds`);
    }
    for (const c of clients) console.log(summary(c));
    for (const c of clients) c.stop();
    if (errors.length > 0) {
      console.log(`botclient: FAILED with ${errors.length} protocol error${errors.length === 1 ? '' : 's'}`);
      for (const e of [...new Set(errors)].slice(0, 20)) console.log(`  ${e}`);
    } else {
      console.log('botclient: OK, no protocol errors');
    }
    setTimeout(() => process.exit(errors.length > 0 ? 1 : 0), 200);
  }, seconds * 1000);
}
