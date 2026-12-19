// Node test harness for the netplay module (private dev file: production code
// never imports it). It provides
//   - a fake `ctx` with the minimal app state machine of CONTRACT 7.1 around
//     the real event bus, scripted input and a recording camera, and
//   - a miniature authority built from the shared simulation and the real
//     input-queue policy, connected through a link with a configurable delay
// so tests drive the real `createGame()` frame by frame against a server that
// behaves like the real one, with any latency, entirely in-process.

import { createEventBus, EV } from '../../../../shared/events.js';
import { TICK_MS, DT, PHASE, SNAPSHOT_EVERY, TEAM, RESPAWN_DELAY, BUTTON, ZONE, ANGLE_DECIMALS, PITCH_LIMIT } from '../../../../shared/constants.js';
import { clamp, roundTo, wrapAngle } from '../../../../shared/math.js';
import {
  decode, S2C, encode, C2S, cmdSlot, createSnapshotReader, writeSnapshot, encodeEvents, packPlayerState, packPublicPlayer, packProjectile, packSmoke,
  SNAPSHOT_HISTORY,
} from '../../../../shared/protocol.js';
import { ByteWriter } from '../../../../shared/wire.js';
import { stepPlayer } from '../../../../shared/sim/playerSim.js';
import { stepMovement } from '../../../../shared/sim/movement.js';
import {
  createPlayerState, resetForSpawn, killPlayerState, clonePlayerState, createSimOut, resetSimOut, createInputCmd, copyInputCmd, playerFlags, heldWeaponId,
} from '../../../../shared/playerState.js';
import { createCmdQueue, pushCmds, planTick, shiftCmd, flushCmdQueue, TICK_IDLE } from '../../../../shared/cmdQueue.js';
import { DEFAULT_LOADOUT } from '../../../../shared/loadouts.js';
import { createSessionKind } from '../../core/sessionKind.js';
import { weaponIndex, equipmentIndex, causeIndex, heldWeaponWireIndex } from '../../../../shared/weapons.js';
import { createProjectile, launchProjectile, createProjectileOut, stepProjectile } from '../../../../shared/sim/projectiles.js';

const MATCH_STATES = new Set(['loading', 'preround', 'live', 'postmatch']);

/** A camera that records what the rig writes. */
export function createFakeCamera() {
  const camera = {
    position: { x: 0, y: 0, z: 0, set(x, y, z) { camera.position.x = x; camera.position.y = y; camera.position.z = z; } },
    rotation: { order: 'XYZ', x: 0, y: 0, z: 0, set(x, y, z) { camera.rotation.x = x; camera.rotation.y = y; camera.rotation.z = z; } },
    fov: 0,
    projections: 0,
    updateProjectionMatrix() { camera.projections += 1; },
    updateMatrixWorld() {},
  };
  return camera;
}

/**
 * @param {object} [opts]
 * @param {object} [opts.params] overrides for ctx.params
 * @param {object} [opts.settings] overrides for settings values
 * @param {any} [opts.net] a net stand-in (see createLink)
 * @param {string} [opts.state] the app state to start in (default 'menu')
 */
export function createFakeCtx(opts = {}) {
  const events = createEventBus({ onError: (err) => { throw err; } });
  const settings = { sensitivity: 1, adsSensitivity: 1, invertY: false, fov: 90, loadout: { ...DEFAULT_LOADOUT }, callsign: 'Tester', ...opts.settings };
  const input = { buttons: 0, slot: 0, dx: 0, dy: 0 };
  const commands = new Map();
  const errors = [];
  const log = [];
  let state = opts.state || 'menu';
  const frame = { now: 1000, dt: 0, time: 0, frame: 0, alpha: 0, serverTime: 0, renderTime: 0, state };
  const ctx = {
    app: {
      getState: () => state,
      isInMatch: () => MATCH_STATES.has(state),
    },
    events,
    settings: { get: (key) => settings[key], set: (key, value) => { settings[key] = value; } },
    input: {
      consumeLook(out) { out.dx = input.dx; out.dy = input.dy; input.dx = 0; input.dy = 0; return out; },
      getButtons: () => input.buttons,
      getDesiredSlot: () => input.slot,
      setDesiredSlot(slot) { input.slot = cmdSlot(slot); },
      resetSlots() { input.slot = 0; },
    },
    debug: {
      frame,
      errors,
      reportError(source, err) { errors.push({ source, err }); },
      registerCommand(name, fn) { commands.set(name, fn); },
    },
    params: { room: null, autoplay: false, map: null, mode: null, bots: null, botplay: false, cam: null, quality: null, mute: false, nohud: false, time: null, offline: false, dummies: 0, moving: false, knife: false, debug: false, ...opts.params },
    session: null,
    dom: {},
    net: opts.net || null,
    engine: { camera: createFakeCamera() },
    world: null,
    mapDef: null,
  };
  // What the app makes of the URL (CONTRACT 7.2): a ?offline=1 deep link starts offline with its options.
  ctx.session = createSessionKind(ctx.params);
  const setState = (next) => {
    if (next === state) return;
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state, prev });
  };
  // The part of the app state machine (CONTRACT 7.1) the game module interacts with.
  events.on(EV.ROOM_JOINED, (p) => { if (state === 'menu' && p?.room?.phase !== 'match') setState('lobby'); });
  events.on(EV.ROOM_LEFT, (p) => { if (state === 'lobby' && p.reason !== 'disconnected') setState('menu'); });
  events.on(EV.MATCH_INCOMING, () => setState('loading'));
  events.on(EV.MATCH_READY, () => {
    if (state !== 'loading') return;
    const phase = ctx.game ? ctx.game.getPhase() : PHASE.LIVE;
    setState(phase === PHASE.LIVE ? 'live' : phase === PHASE.POST ? 'postmatch' : 'preround');
  });
  events.on(EV.MATCH_END, () => { if (state === 'preround' || state === 'live') setState('postmatch'); });
  events.on(EV.PHASE_CHANGED, (p) => { if (state === 'preround' && p.phase === PHASE.LIVE) setState('live'); });
  events.on(EV.MATCH_CLOSED, () => { if (MATCH_STATES.has(state)) setState(ctx.game?.getRoom() ? 'lobby' : 'menu'); });
  events.on(EV.NET_STATUS, (p) => { if (p.status === 'closed' && !p.intentional && state !== 'menu' && !ctx.session.offline) setState('disconnected'); });
  // LEAVE TRAINING (7.1): the session online first, then the game's stop.
  events.on(EV.UI_LEAVE_ROOM, () => {
    if (!ctx.session.offline) return;
    ctx.session.end();
    ctx.game?.stopOffline?.();
  });
  for (const name of Object.values(EV)) events.on(name, (payload) => log.push({ name, payload: structuredCloneSafe(payload) }));

  return {
    ctx,
    events,
    input,
    settings,
    commands,
    errors,
    /** Every bus event so far, in order: `{ name, payload }` (payloads are copies). */
    log,
    names: () => log.map((e) => e.name),
    count: (name) => log.filter((e) => e.name === name).length,
    last: (name) => { for (let i = log.length - 1; i >= 0; i--) if (log[i].name === name) return log[i].payload; return null; },
    getState: () => state,
    setState,
    /** The world is built: what the app does at the end of its match load sequence. */
    finishLoading(world, mapDef) {
      ctx.world = world;
      ctx.mapDef = mapDef;
      events.emit(EV.MATCH_READY, { match: ctx.game.getMatch(), mapDef });
    },
    /** Run one frame of `game.update` with `dt` seconds. */
    frame(dt = DT) {
      frame.dt = dt;
      frame.now += dt * 1000;
      frame.time += dt;
      frame.frame += 1;
      frame.state = state;
      ctx.game.update(dt, frame);
      return frame;
    },
    frameInfo: frame,
  };
}

function structuredCloneSafe(payload) {
  try {
    return payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
  } catch {
    return payload;
  }
}

/**
 * A miniature match authority for one human (the client under test) and any
 * number of scripted puppets. Movement, weapons and the input queue are the
 * real shared code; time only advances through `advanceTo`.
 * @param {object} opts
 * @param {any} opts.world CollisionWorld
 * @param {any} opts.mapDef
 * @param {number} [opts.startTime] server ms of tick 0
 * @param {boolean} [opts.full] send every snapshot whole, whatever the client acknowledges
 */
export function createMiniServer({ world, mapDef, startTime = 100000, full = false }) {
  const out = createSimOut();
  /** The human's snapshot stream (CONTRACT 4.5): frames sent, by number, and its writer. */
  const history = new Array(SNAPSHOT_HISTORY).fill(null);
  const writer = new ByteWriter();
  const projOut = createProjectileOut();
  const idleCmd = createInputCmd();
  const server = {
    time: startTime,
    tick: 0,
    phase: PHASE.LIVE,
    phaseEndsAt: startTime + 600000,
    matchId: 1,
    teamScores: [0, 0],
    /** @type {Map<number, any>} */
    players: new Map(),
    projectiles: [],
    smokes: [],
    events: [],
    /** Snapshots produced since the last take, as `{ time, frame }` (frame = the binary wire frame). */
    outbox: [],
    /** Frames sent to the human, and the newest one its input acknowledged. */
    snapSeq: 0,
    snapAck: 0,
    /** Frames sent as deltas (the rest went whole). */
    deltas: 0,
    idleSteps: 0,
    /** The cmd the last idle step ran (6.3): the last applied one, its buttons replaced. */
    idleCmd,
    nextProjId: 1,
    roomPlayers: [],

    addPlayer(id, { team = TEAM.ALPHA, name = `P${id}`, human = false, spawn = null, loadout = DEFAULT_LOADOUT } = {}) {
      const sp = spawn || (team === TEAM.BRAVO ? mapDef.spawns.bravo[0] : mapDef.spawns.alpha[0]);
      const p = {
        id, name, human, state: createPlayerState(id), queue: createCmdQueue(), lastCmd: createInputCmd(), hasEntity: false, respawnAt: 0,
        script: null, firingUntil: 0, spawn: sp, loadout,
      };
      p.state.team = team;
      server.players.set(id, p);
      server.roomPlayers.push({ id, name, team, isBot: !human, isHost: human, loadout: { ...loadout }, ping: 0, loaded: true });
      return p;
    },
    spawn(id, at = null) {
      const p = server.players.get(id);
      const sp = at || p.spawn;
      resetForSpawn(p.state, sp.x, sp.y, sp.z, sp.yaw, p.loadout);
      flushCmdQueue(p.queue);
      p.hasEntity = true;
      const s = p.state;
      server.emit({ type: 'spawn', id, x: s.x, y: s.y, z: s.z, yaw: s.yaw, w0: weaponIndex(s.weapons[0]), w1: weaponIndex(s.weapons[1]), tac: equipmentIndex(s.tactical) });
    },
    kill(id, killer = 0, cause = 'kr7') {
      const p = server.players.get(id);
      const s = p.state;
      server.emit({ type: 'hit', victim: id, attacker: killer, dmg: Math.ceil(s.health), zone: 1, x: s.x, y: s.y + 1.2, z: s.z, hp: 0, fatal: true, cause: causeIndex(cause), sx: s.x + 5, sy: s.y + 1.6, sz: s.z });
      server.die(id, killer, cause);
    },
    /** A death's bookkeeping (server/scoring.js killPlayer, without the score, streak and medals). */
    die(id, killer = 0, cause = 'kr7') {
      const p = server.players.get(id);
      const s = p.state;
      killPlayerState(s);
      p.respawnAt = server.time + RESPAWN_DELAY * 1000;
      server.emit({ type: 'kill', killer, victim: id, cause: causeIndex(cause), headshot: false, assists: [], dist: 5, medals: 0, streak: 1, score: 100, killerHp: 80, x: s.x, y: s.y, z: s.z, dx: -1, dz: 0 });
    },
    /**
     * A landing's damage: server/matchPlayers.js fall() -> combat.js applyDamage with cause 'fall'.
     * Spawn protection does not absorb it, the health comes off and lethal damage is the world's kill
     * (revive.js dropsOnLethal never drops a fall).
     * shortcut: no match-report bookkeeping (damageTaken, lastDamageAt, the spawn swap window) and no
     * kill plane; add them when a harness test reads the report or needs a world death.
     */
    fall(id, amount) {
      const p = server.players.get(id);
      const s = p.state;
      const dmg = Math.round(amount);
      if (!p.hasEntity || !s.alive || !(dmg > 0) || server.phase === PHASE.POST) return;
      s.health -= dmg;
      const fatal = s.health <= 0;
      server.emit({ type: 'hit', victim: id, attacker: 0, dmg, zone: ZONE.NONE, x: s.x, y: s.y, z: s.z, hp: Math.ceil(Math.max(s.health, 0)), fatal, cause: causeIndex('fall'), sx: s.x, sy: s.y, sz: s.z, absorbed: false });
      if (fatal) server.die(id, 0, 'fall');
    },
    emit(ev) {
      ev.tick = server.tick;
      server.events.push(ev);
    },
    /** Cmds of one decoded input message, as they reach the server (with its snapshot ack). */
    onInput(id, cmds, ack = 0) {
      const p = server.players.get(id);
      if (p && p.human) server.snapAck = ack;
      if (!p || !p.hasEntity) return 0;
      return pushCmds(p.queue, cmds);
    },
    roomState(you, phase = 'match') {
      return { t: S2C.ROOM_STATE, you, room: { code: 'TESTS', hostId: you, phase, settings: { mapId: mapDef.id, mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 0, botDifficulty: 'regular', isPublic: false }, players: server.roomPlayers.map((p) => ({ ...p })), maxPlayers: 12, botsJoining: false } };
    },
    matchStart() {
      return {
        t: S2C.MATCH_START,
        match: {
          matchId: server.matchId, mapId: mapDef.id, mapHash: mapDef.hash, mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000, phase: server.phase,
          phaseEndsAt: server.phaseEndsAt, serverTime: Math.round(server.time), tick: server.tick, teamScores: [0, 0], scores: [], sweeps: [],
        },
      };
    },
    runCmd(p, cmd) {
      if (server.phase !== PHASE.LIVE) cmd.buttons = 0;
      resetSimOut(out);
      stepPlayer(p.state, cmd, world, DT, out);
      if (!p.state.alive) return;
      if (out.fired) {
        p.firingUntil = server.time + 150;
        const sh = out.shot;
        server.emit({ type: 'fire', id: p.id, w: sh.weaponIndex, seq: sh.seq, ox: sh.ox, oy: sh.oy, oz: sh.oz, ends: [sh.ox, sh.oy, sh.oz - 30, 0] });
      }
      if (out.thrown) {
        const a = out.throwAction;
        const proj = launchProjectile(createProjectile(), server.nextProjId++, p.id, a);
        server.projectiles.push(proj);
        server.emit({ type: 'throw', id: p.id, kind: proj.kindIndex, projId: proj.id, x: a.ox, y: a.oy, z: a.oz, vx: a.vx, vy: a.vy, vz: a.vz, fuse: a.fuse });
      }
      // The step's landing, as server/matchPlayers.js runCmd applies it.
      if (out.fallDamage > 0) server.fall(p.id, out.fallDamage);
    },
    step() {
      server.tick += 1;
      server.time += TICK_MS;
      for (const p of server.players.values()) {
        if (!p.hasEntity) continue;
        if (!p.human) {
          // The script is the puppet's brain output, and the cmd is built from it exactly as
          // server/matchPlayers.js stepBot builds a bot's: wire angle precision, the slot rule, buttons as an int.
          const fields = { buttons: 0, yaw: 0, pitch: 0, slot: 0 };
          if (p.script) p.script(fields, server.tick);
          const cmd = p.lastCmd;
          cmd.seq = p.state.lastSeq + 1;
          cmd.buttons = fields.buttons | 0;
          cmd.yaw = roundTo(wrapAngle(Number.isFinite(fields.yaw) ? fields.yaw : 0), ANGLE_DECIMALS);
          cmd.pitch = roundTo(clamp(Number.isFinite(fields.pitch) ? fields.pitch : 0, -PITCH_LIMIT, PITCH_LIMIT), ANGLE_DECIMALS);
          cmd.slot = cmdSlot(fields.slot);
          cmd.rt = server.time;
          server.runCmd(p, cmd);
          continue;
        }
        const plan = planTick(p.queue);
        if (plan > 0) {
          for (let i = 0; i < plan; i++) {
            const cmd = shiftCmd(p.queue);
            if (!cmd) break;
            copyInputCmd(p.lastCmd, cmd);
            server.runCmd(p, p.lastCmd);
          }
        } else if (plan === TICK_IDLE && p.state.alive) {
          server.idleSteps += 1;
          copyInputCmd(idleCmd, p.lastCmd);
          // As server/matchPlayers.js idleStep: a stalled client coasts to a stop (CONTRACT 6.3),
          // the retained angles stand, the buttons do not; a downed body stays on its knees (5.4 rule 2a).
          idleCmd.buttons = p.state.downed ? BUTTON.CROUCH : 0;
          resetSimOut(out);
          stepMovement(p.state, idleCmd, world, DT, out);
          p.state.spawnProt = Math.max(0, p.state.spawnProt - DT);
          // A coast that lands takes the server's fall damage (matchPlayers.js idleStep).
          if (out.fallDamage > 0) server.fall(p.id, out.fallDamage);
        }
      }
      for (let i = server.projectiles.length - 1; i >= 0; i--) {
        const proj = server.projectiles[i];
        stepProjectile(proj, world, DT, projOut);
        if (projOut.bounced) server.emit({ type: 'bounce', projId: proj.id, kind: proj.kindIndex, x: projOut.x, y: projOut.y, z: projOut.z, speed: projOut.speed, surface: projOut.surface });
        if (projOut.exploded) {
          server.projectiles.splice(i, 1);
          server.emit({ type: 'explode', kind: proj.kindIndex, x: proj.x, y: proj.y, z: proj.z, owner: proj.owner, projId: proj.id });
        } else if (projOut.lost) {
          server.projectiles.splice(i, 1);
        }
      }
      for (const p of server.players.values()) {
        if (p.hasEntity && !p.state.alive && p.respawnAt > 0 && server.time >= p.respawnAt) {
          p.respawnAt = 0;
          server.spawn(p.id);
        }
      }
      if (server.tick % SNAPSHOT_EVERY === 0) server.snapshot();
    },
    /** Build the snapshot for the (single) human and queue its wire frame. */
    snapshot() {
      let human = null;
      for (const p of server.players.values()) if (p.human) human = p;
      const others = [];
      for (const p of server.players.values()) {
        if (p === human || !p.hasEntity) continue;
        const s = p.state;
        others.push({ id: p.id, flags: playerFlags(s, server.time < p.firingUntil), x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch, weapon: heldWeaponWireIndex(heldWeaponId(s)), health: Math.ceil(s.health) });
      }
      const seq = ++server.snapSeq;
      const frame = {
        seq, tick: server.tick, time: Math.round(server.time), ack: human && human.hasEntity ? human.state.lastSeq : 0, phase: server.phase,
        timeLeft: Math.round(Math.max(0, server.phaseEndsAt - server.time)), scoreA: server.teamScores[0], scoreB: server.teamScores[1], round: server.round || 0, fresh: false,
        self: human && human.hasEntity ? packPlayerState(clonePlayerState(human.state)) : null, players: others.flatMap(packPublicPlayer), skip: -1,
        projectiles: server.projectiles.flatMap((p) => packProjectile({ id: p.id, kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner })),
        smokes: server.smokes.flatMap(packSmoke), scores: [],
      };
      // The baseline, as the real server picks it: the frame the latest input acknowledged, if still kept.
      const ack = server.snapAck;
      const kept = !full && ack > 0 && ack < seq && seq - ack <= SNAPSHOT_HISTORY ? history[ack % SNAPSHOT_HISTORY] : null;
      const base = kept && kept.seq === ack ? kept : null;
      if (base) server.deltas += 1;
      writer.reset();
      writeSnapshot(writer, frame, base, encodeEvents(server.events, server.tick));
      history[seq % SNAPSHOT_HISTORY] = frame;
      server.outbox.push({ time: server.time, frame: writer.toBytes() });
      server.events = [];
    },
  };
  return server;
}

/**
 * A `ctx.net` stand-in wired to a mini server through a delayed, ordered link.
 * `now()` is the one clock: the true server time in ms.
 * @param {object} opts
 * @param {ReturnType<typeof createMiniServer>} opts.server
 * @param {number} opts.playerId the human's id on the server
 * @param {number} [opts.up] ms client -> server
 * @param {number} [opts.down] ms server -> client
 * @param {(i: number) => number} [opts.jitter] extra ms for the i-th message of a direction
 */
export function createLink({ server, playerId, up = 0, down = 0, jitter = null }) {
  let clock = server.time;
  /** The client's end of the snapshot stream, as ctx.net keeps one per socket. */
  const reader = createSnapshotReader();
  const toServer = [];
  const toClient = [];
  let sentUp = 0;
  let sentDown = 0;
  let lastUp = 0;
  let lastDown = 0;
  const link = {
    sent: [],
    setDelay(u, d) {
      up = u;
      down = d;
    },
    /** Deliver a cold message to the client (after the downstream delay). */
    push(msg) {
      const at = Math.max(lastDown, clock + down);
      lastDown = at;
      toClient.push({ at, msg });
    },
    /** Advance true time to `t`: the server ticks, frames travel. */
    advanceTo(t) {
      while (server.time + TICK_MS <= t + 1e-6) {
        // Input that has arrived by the start of this tick is queued first.
        while (toServer.length > 0 && toServer[0].at <= server.time + 1e-6) {
          const m = toServer.shift();
          server.onInput(playerId, m.cmds, m.ack);
        }
        server.step();
        for (const s of server.outbox) {
          const at = Math.max(lastDown, s.time + down + (jitter ? jitter(sentDown) : 0));
          sentDown += 1;
          lastDown = at;
          toClient.push({ at, frame: s.frame });
        }
        server.outbox.length = 0;
      }
      clock = t;
    },
    now: () => clock,
    net: {
      connect() {},
      disconnect() {},
      getStatus: () => 'open',
      send(str) {
        const msg = decode(str);
        link.sent.push(msg);
        if (msg && msg.t === C2S.INPUT) {
          const at = Math.max(lastUp, clock + up + (jitter ? jitter(sentUp) : 0));
          sentUp += 1;
          lastUp = at;
          toServer.push({ at, cmds: msg.cmds, ack: msg.ack });
        }
        return true;
      },
      poll() {
        while (toClient.length > 0 && toClient[0].at <= clock + 1e-6) {
          const item = toClient.shift();
          if (item.msg) return item.msg;
          // A frame that does not rebuild is dropped, as ctx.net drops it (never on this ordered link).
          const msg = decode(item.frame, reader);
          if (!msg) continue;
          msg.recvAt = item.at;
          return msg;
        }
        return null;
      },
      snapshotAck: () => reader.ack(),
      getPing: () => up + down,
      serverNow: () => clock,
      getWelcome: () => ({ maps: [{ id: 'testrange', name: 'Test Range', blurb: '' }] }),
    },
  };
  return link;
}

/**
 * The real game module joined to a mini server: lobby -> loading -> world built
 * -> `loaded` -> spawned, with the join settled.
 * @param {object} opts
 * @param {() => any} opts.createGame the factory under test
 * @param {any} opts.world @param {any} opts.mapDef
 * @param {number} [opts.up] @param {number} [opts.down] ms one way
 * @param {(i: number) => number} [opts.jitter]
 * @param {Array<{id:number, team:number, name?:string, spawn?:any}>} [opts.others] puppets, spawned with the client
 * @param {number} [opts.settleFrames] frames run after the spawn before returning
 * @param {any} [opts.loadout] the human's loadout (default DEFAULT_LOADOUT)
 * @param {object} [opts.settings] overrides for the fake ctx's settings values
 */
export function connectClient({ createGame, world, mapDef, up = 0, down = 0, jitter = null, others = [{ id: 2, team: TEAM.BRAVO, name: 'Rook' }], settleFrames = 90, loadout = DEFAULT_LOADOUT, settings = undefined }) {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA, loadout });
  for (const o of others) server.addPlayer(o.id, { team: o.team, name: o.name || `P${o.id}`, spawn: o.spawn || null });
  const link = createLink({ server, playerId: 1, up, down, jitter });
  const h = createFakeCtx({ net: link.net, settings });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  link.push(server.roomState(1));
  link.push(server.matchStart());
  let now = link.now();
  /** Advance true time by `ms` and run one client frame. */
  const frame = (ms = TICK_MS) => {
    now += ms;
    link.advanceTo(now);
    return h.frame(ms / 1000);
  };
  for (let i = 0; i < 60 && h.getState() !== 'loading'; i++) frame();
  h.finishLoading(world, mapDef);
  for (const o of others) server.spawn(o.id);
  server.spawn(1);
  for (let i = 0; i < 300 && !game.getLocalView().active; i++) frame();
  for (let i = 0; i < settleFrames; i++) frame();
  const stats = () => h.commands.get('game.netstats')();
  return {
    server, link, h, game, frame, stats, joined: stats(), idleAtJoin: server.idleSteps,
    /** Run `n` frames holding `buttons`. */
    run(n, buttons = 0, ms = TICK_MS) {
      for (let i = 0; i < n; i++) {
        h.input.buttons = buttons;
        frame(ms);
      }
    },
  };
}

/** Convenience: encode helper re-exported so tests need one import. */
export { encode, C2S, S2C };
