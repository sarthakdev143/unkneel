// The knife's feel is display and sound only (CONTRACT 9.8, 7.6, 9.11). The headline: for the same
// inputs the bytes the client sends, the aim they are built from, the prediction, the server's own
// state of the player and every melee / hit / kill the server resolves are identical to `main` as it
// was before the knife feel pass (2120635), while the drawn camera is not (the per-swing nudge).
//
// The run: the real game module (createGame) against the harness's mini server, whose strikes are
// resolved by the real server resolver (server/combat.js resolveMelee) through a small match adapter
// (the real createMatchPlayer, the real TDM rules, the real killPlayer). The local player draws the
// knife, slashes the air (taps, then a held chain while turning), stabs, uses the quick melee, then
// meets three puppets put in front of the crosshair: two slashes (a hit, then the kill), a stab
// (a kill) and a slash from behind (the back-stab).
//
// tests/support/knife-identity.golden.json holds what main produced for this run: a SHA-256 of each
// stream (and of every 60-frame chunk, to say where a difference starts) and the server's knife
// events in full. It was written on main's code by this same file:
//   KNIFE_GOLDEN=write node --test tests/netplay-knife-identity.test.js
// Rewrite it only when the shared sim, the protocol or the server legitimately change: then the
// knife's identity has to be shown again against the new main.
// Rewritten 2026-11-24 for the slash's new timing (MELEE.slash: strike 0.2 s, swing 0.48, cooldown
// 0.6; it was 0.1 / 0.38 / 0.5): every stream is that code's but the drawn camera's, which stays
// main's before the feel pass (what the feel pass is held to differ from).
// 2026-11-30 (potm): `buildId` only, for the new shared constant POTM (Play of the Match's points); written with
// KNIFE_GOLDEN=write, every other stream hash came out as before (the cam kept as main's).
// 2026-11-29 (killcam): `buildId` and `serverEvents` (the kill now ends in `lag`, PROTOCOL 20); rewritten with
// KNIFE_GOLDEN=write, every other stream hash came out as before (the cam kept as main's).
// 2026-11-28 (spawn-swap): `buildId` only, for the new shared constant SPAWN_SWAP_MS (BUILD_ID hashes
// the constants); rewritten with KNIFE_GOLDEN=write, every stream hash came out as before.
// 2026-12-04 (ammo drops): `buildId` only again, for the AMMO_DROP_* constants and PROTOCOL 19; the
// knife's streams and events are unchanged (this run's hand-built match has no ammo-drop list).
// 2026-12-05 (killcam, MOST WANTED): `buildId` only again, for the killcam's `lag` (PROTOCOL 20) and
// MOST WANTED's BOUNTY and SCORE.BOUNTY (PROTOCOL 21); the knife's streams and events are unchanged.
// 2026-11-30 (maps): `buildId` only, for the Cordon kit's props and the photo surfaces (BUILD_ID hashes the
// prop and surface catalogues); every stream hash as before.
// 2026-12-06 (the mode row): `buildId` only again, for the new shared constant QUICK_PLAY_MODES (one Quick
// Play pool per mode; BUILD_ID hashes the constants); the knife's streams and events are unchanged.
// 2026-12-06 (the Meridian): `buildId` and the knife's own cause row again: the Meridian .300 takes cause
// row 8, so the knife moves from 8 to 9 (PROTOCOL 22); rewritten with KNIFE_GOLDEN=write and every other
// stream hash came out as before (the cam kept as main's).
// 2026-12-08 (the medals): `buildId`, `serverEvents`, `local` and the kill events' `medals` bits again, for the
// medal catalogue (PROTOCOL 23: the kill event's MEDAL bits name the new medals - a knife kill earns HUMILIATION
// and a backstab BLINDSIDE - and the killfeed carries the medal word); rewritten with KNIFE_GOLDEN=write and every
// other stream hash came out as before (the cam kept as main's snapshot, so the camera still has to differ).
// 2026-12-07 (the prop collision): `buildId` and `cam` only again, for the prop collision that now describes
// what is drawn (CONTRACT 13.5; the camera's sweep against the props moved with it); rewritten with
// KNIFE_GOLDEN=write and every other stream hash came out as before.
// 2026-12-09 (the four match types): `buildId` and `local` again, for the four modes' constants and the bomb's
// wire (PROTOCOL 30) and for the client's own kill and death events, which no longer carry the RISE fields
// (`finished`, `bleed`); rewritten with KNIFE_GOLDEN=write, every other stream hash came out as before (the
// bytes sent, the aim, the prediction, the server's state, the server's events and the camera).
// 2026-12-07 (wave 15: the Mantis .45 and One in the Chamber): `buildId` and the kill events' cause row again:
// the Mantis takes cause row 10, so the knife moves from 10 to 11 (PROTOCOL 26); every other stream hash, the
// melee numbers and the events came out as before (the cam kept as main's snapshot).
// 2026-12-08 (the prop boxes): `buildId` only again, for the two prop colliders shortened to hold what is
// drawn (13.5: the street_light's column, the kit_compressor); every stream hash came out as before (the cam
// kept as main's snapshot).
// 2026-12-07 (the Cinder-12): `buildId` and the knife's own cause row again: the Cinder-12, the game's
// tenth gun, takes cause row 9, so the knife moves from 9 to 10 (PROTOCOL 25); rewritten with
// KNIFE_GOLDEN=write and every other stream hash came out as before (the cam kept as main's).
// 2026-12-08 (wave 16: the scoreboard's rows, and the confirms on the wire): `buildId` only again, for the
// new PROTOCOL 27 (every ResultRow carries Kill Confirmed's confirms and denies) in BUILD_ID; the knife's
// streams, the melee numbers and the events came out as before (the cam kept as main's snapshot).
// 2026-12-08 (wave 18: the round layer): `buildId` only again, for the new shared constants of the round
// layer (PROTOCOL 28, ROUND_MS, SCORE_LIMITS, DEFAULT_SCORE_LIMIT and ANNOUNCE.ROUND_WON in BUILD_ID); the
// knife's streams, the melee numbers and the events came out as before (the cam kept as main's snapshot).
// 2026-12-10 (wave 21b: the RISE purge, PROTOCOL 31, SIM_REVISION 6): `buildId`, `pred` and `server` again
// (PlayerState lost `downed`: 73 wire fields, so every predicted and server state frame serializes
// differently); rewritten with KNIFE_GOLDEN=write, every other stream hash, the melee numbers and the
// events came out as before (the cam kept as main's snapshot).
// 2026-12-10 (PROTOCOL 33): `buildId` only again, for the new shared constants (PROTOCOL 32, then the
// Hardpoint constants at 33, in BUILD_ID); rewritten with KNIFE_GOLDEN=write, every stream hash, the
// melee numbers and the events came out as before (leaf-diff: buildId alone).
// 2026-12-10 (teammate revive, PROTOCOL 34, SIM_REVISION 7): `buildId`, `pred` and `server` again
// (PlayerState.downed returns: 74 wire elements, so every predicted and server state frame serializes
// differently); rewritten with KNIFE_GOLDEN=write, every other stream hash, the melee numbers and the
// events came out as before (leaf-diff: buildId, pred and server streams alone).
// 2026-12-10 (lean/recoil tuning, PROTOCOL 34, SIM_REVISION 8): `buildId` only again, for the lean
// times, the lean spread penalty and the +-15% horizontal recoil pattern (BUILD_ID hashes the
// constants); rewritten with KNIFE_GOLDEN=write, every stream hash came out as before (leaf-diff:
// buildId alone; the cam kept as main's snapshot).
// 2026-12-10 (PROTOCOL 38): `buildId` only again, for the constants of PROTOCOL 35-38 (the economy
// message's `hasDefuseKit` at 35, party squads' squad code on `quickPlay` at 36, the contextual ping
// at 37 and team voice's VOICE_KINDS / VOICE_PEER_CAP and the 8192 frame cap at 38, all in BUILD_ID);
// rewritten with KNIFE_GOLDEN=write, every stream hash, the melee numbers and the events came out as
// before (leaf-diff: buildId alone; the cam kept as main's snapshot).
// 2026-12-16 (Tier 5, knifeOld deleted): `buildId` only again, for the new shared constants of
// Waves 2-3 (demolitionSiteIndex's helpers in shared/constants, in BUILD_ID); rewritten with
// KNIFE_GOLDEN=write, every stream hash, the melee numbers and the events came out as before
// (leaf-diff: buildId alone; the cam kept as main's snapshot).
// 2026-12-16 (hitbox-sync, PROTOCOL 42): `buildId` and the `pred`/`server` streams again
// (PlayerState.crouchDown appended: 76 wire elements); rewritten with KNIFE_GOLDEN=write, every
// other stream hash, the melee numbers and the events came out as before (leaf-diff: buildId,
// pred and server alone).
// 2026-12-17 (PROTOCOL 43-44 re-bake): `buildId`, the `sent` stream and `serverEvents` again,
// for the absorbed field on `hit` (43) and `shells` on `reload` (44) in EVENT_WIRE (BUILD_ID);
// rewritten with KNIFE_GOLDEN=write, the aim, prediction, server state, melee numbers and every
// event came out as before apart from the new `absorbed` field (leaf-diff: buildId, sent,
// serverEvents, events' absorbed alone; the cam kept as main's snapshot).
// 2026-12-18 (cmd queue cap): `buildId` only again — CMD_QUEUE_MAX 30 → 240 is in BUILD_ID;
// rewritten with KNIFE_GOLDEN=write, every other stream hash came out as before (leaf-diff:
// buildId alone; the cam kept as main's snapshot).
// 2026-12-19 (botsJoining + SAVE_DOWN, PROTOCOL 45): `buildId` only again (roomState's
// botsJoining field and ERR.SAVE_DOWN in BUILD_ID); rewritten with KNIFE_GOLDEN=write, every
// other stream hash came out as before (leaf-diff: buildId alone).
// 2026-12-21 (CRITIQUE 8.2, the quick melee re-tune): `buildId`, the quick melee's `damage`
// (150 -> 55, a two-hit poke) and the new `backstabDamage` (150, the one-hit kill stays the
// knife's own) again; rewritten with KNIFE_GOLDEN=write, every stream hash and every event came
// out as before (leaf-diff: buildId and the melee numbers alone — the run's quick swings miss,
// and the slash, stab and back-stab hits keep their numbers).
// 2026-12-24 (PROTOCOL 46, DS332 hit.nominal): `buildId` and `serverEvents` again, and `nominal`
// on the four `hit` events (55, 55, 150, 150); rewritten with KNIFE_GOLDEN=write, the sent, aim,
// pred, server, local and cam streams, the melee numbers and every other event came out as before
// (leaf-diff: buildId, digest.serverEvents and events[9,11,14,17].nominal alone; the cam kept
// as main's snapshot).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { resolveMelee } from '../server/combat.js';
import { createMatchPlayer } from '../server/matchPlayers.js';
import { classic } from '../server/modes/classic.js';
import { EV } from '../shared/events.js';
import { BUTTON, TICK_MS, TEAM, PHASE, KNIFE_SLOT } from '../shared/constants.js';
import { MELEE } from '../shared/weapons.js';
import { BUILD_ID } from '../shared/build.js';
import { LOADOUT_PRESETS } from '../shared/loadouts.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createSimOut, resetSimOut } from '../shared/playerState.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

const GOLDEN = fileURLToPath(new URL('./support/knife-identity.golden.json', import.meta.url));
/** The commit the golden was written on: main before the knife feel pass. */
const MAIN = '2120635';

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** The server half of a strike: the real resolver against the mini server's players. */
function withRealMelee(server, worldRef) {
  const out = createSimOut();
  const match = {
    world: worldRef,
    mode: classic,
    players: new Map(),
    history: { sample: () => false },
    teamScores: server.teamScores,
    sweeps: [],
    firstBlood: false,
    scoresDirty: false,
    get time() {
      return server.time;
    },
    get phase() {
      return server.phase;
    },
    emit: (ev) => server.emit(ev),
  };
  const adapt = (p) => {
    let mp = match.players.get(p.id);
    if (!mp) {
      mp = createMatchPlayer(match, { id: p.id, name: p.name, team: p.state.team, isBot: !p.human, loadout: p.loadout });
      Object.defineProperty(mp, 'state', { get: () => p.state });
      Object.defineProperty(mp, 'hasEntity', { get: () => p.hasEntity });
      match.players.set(p.id, mp);
    }
    return mp;
  };
  server.runCmd = (p, cmd) => {
    if (server.phase !== PHASE.LIVE) cmd.buttons = 0;
    resetSimOut(out);
    stepPlayer(p.state, cmd, worldRef, 1 / 60, out);
    if (!p.state.alive || !out.meleeStrike) return;
    for (const q of server.players.values()) adapt(q);
    resolveMelee(match, adapt(p), server.time);
    // A kill (server/scoring.js) sets the victim's respawn on its match player: the mini server keeps its own.
    for (const q of server.players.values()) {
      const mp = match.players.get(q.id);
      if (mp.respawnAt > 0 && !q.state.alive && q.respawnAt === 0) q.respawnAt = mp.respawnAt;
    }
  };
}

const { FIRE, ADS, MELEE: V } = BUTTON;
/** Frame lengths that do not divide the tick: the render frame and the fixed step drift apart. */
const MS = [TICK_MS, 11, 23, 16, 7, 19];
/** A tap: `button` for 3 frames, then `rest` frames of nothing. */
const tap = (button, rest, more = {}) => [{ n: 3, buttons: button, ...more }, { n: rest, ...more }];
/**
 * The run. `slot` holds from its step on; `place` puts puppet `id` `ahead` metres in front of the
 * player (on the server, before that step's first frame), facing the player or (`away`) the same way.
 */
const SCRIPT = [
  { n: 12, slot: 0 },
  { n: 40, slot: KNIFE_SLOT },
  // three slashes at the air, a held chain while turning, a stab, the quick melee (V)
  ...tap(FIRE, 33),
  ...tap(FIRE, 33),
  ...tap(FIRE, 45),
  { n: 95, buttons: FIRE, dx: 2 },
  { n: 40, dx: -1 },
  ...tap(ADS, 65),
  ...tap(V, 60),
  // a slash that hits, then the one that kills
  { n: 45, place: { id: 2, ahead: 1.2 } },
  ...tap(FIRE, 40),
  ...tap(FIRE, 50),
  // a stab that kills
  { n: 45, place: { id: 3, ahead: 1.25 } },
  ...tap(ADS, 70),
  // a slash from behind: the back-stab
  { n: 45, place: { id: 4, ahead: 1.2, away: true } },
  ...tap(FIRE, 50),
  // the gun again, and a quick melee from it at the air
  { n: 40, slot: 0 },
  ...tap(V, 70, { slot: 0 }),
  { n: 30, slot: 0 },
];

/** The same frames, every step of more than four frames split into frames of uneven length. */
const FRAMES = (() => {
  const frames = [];
  let slot = 0;
  for (const s of SCRIPT) {
    if (s.slot !== undefined) slot = s.slot;
    for (let k = 0; k < s.n; k++) frames.push({ buttons: s.buttons || 0, dx: s.dx || 0, dy: s.dy || 0, slot, place: k === 0 ? s.place || null : null, ms: MS[frames.length % MS.length] });
  }
  return frames;
})();

/** Numbers exactly (negative zero apart from zero, no rounding): what a hash should see. */
const exact = (key, v) => (typeof v === 'number' ? (Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v)) : v);
const sha = (v) => createHash('sha256').update(JSON.stringify(v, exact)).digest('hex');
const CHUNK = 60;
const chunks = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(sha(list.slice(i, i + CHUNK)).slice(0, 16));
  return out;
};

function play() {
  const loadout = LOADOUT_PRESETS.find((p) => p.id === 'assault').loadout;
  const others = [2, 3, 4].map((id) => ({ id, team: TEAM.BRAVO, name: `Puppet${id}` }));
  const c = connectClient({ createGame, world, mapDef, loadout, others, settings: { fov: 103 } });
  withRealMelee(c.server, world);
  const human = c.server.players.get(1);
  const puppets = new Map();
  for (const id of [2, 3, 4]) {
    const p = c.server.players.get(id);
    // Parked far down the range until placed; the face it keeps is its script's.
    p.state.x = human.state.x + 40 + id * 3;
    p.state.z = human.state.z + 40;
    puppets.set(id, { p, yaw: 0 });
    p.script = (cmd) => {
      cmd.yaw = puppets.get(id).yaw;
    };
  }
  const rec = { sent: [], acks: [], aim: [], pred: [], server: [], serverEvents: [], local: [], cam: [] };
  const send = c.link.net.send;
  c.link.net.send = (str) => {
    // Protocol 17 puts the snapshot ack second in every input message ([1, ack, cmd, ...]): it is kept
    // apart, so what is hashed are the cmd bytes main sent. The ack changes no cmd and no state.
    const m = /^\[1,(\d+),/.exec(str);
    if (m) rec.acks.push(Number(m[1]));
    rec.sent.push(m ? `[1,${str.slice(m[0].length)}` : str);
    return send(str);
  };
  const emit = c.server.emit;
  c.server.emit = (ev) => {
    emit(ev);
    rec.serverEvents.push(structuredClone(ev));
  };
  // The client's own knife events: the swing starts, the strike's guess, the server's answers.
  const want = new Set([EV.LOCAL_MELEE, EV.MELEE, EV.HIT, EV.KILL, EV.LOCAL_SWITCH]);
  const logFrom = c.h.log.length;
  const cam = c.h.ctx.engine.camera;
  for (let i = 0; i < FRAMES.length; i++) {
    const f = FRAMES[i];
    if (f.place) {
      const s = human.state;
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const pz = puppets.get(f.place.id);
      const t = pz.p.state;
      t.x = s.x + fx * f.place.ahead;
      t.z = s.z + fz * f.place.ahead;
      t.y = s.y;
      t.vx = t.vy = t.vz = 0;
      t.spawnProt = 0;
      pz.yaw = f.place.away ? s.yaw : s.yaw + Math.PI;
      t.yaw = pz.yaw;
    }
    c.h.input.buttons = f.buttons;
    c.h.input.dx = f.dx;
    c.h.input.dy = f.dy;
    c.h.input.slot = f.slot;
    c.frame(f.ms);
    const view = c.game.getLocalView();
    rec.aim.push([view.yaw, view.pitch]);
    rec.pred.push(structuredClone(c.game.getLocalState()));
    rec.server.push(structuredClone(human.state));
    rec.cam.push([cam.rotation.x, cam.rotation.y, cam.rotation.z, cam.fov]);
  }
  rec.local = c.h.log.slice(logFrom).filter((e) => want.has(e.name));
  rec.corrections = c.stats().corrections - c.joined.corrections;
  rec.deltas = c.server.deltas;
  return rec;
}

/** What the server resolved, readable: every melee, hit, kill and streak event. */
const knifeEvents = (r) => r.serverEvents.filter((e) => ['melee', 'hit', 'kill', 'streak'].includes(e.type));
/** The hashes the golden keeps. */
function digest(r) {
  return {
    sent: sha(r.sent),
    aim: sha(r.aim),
    pred: sha(r.pred),
    server: sha(r.server),
    serverEvents: sha(r.serverEvents),
    local: sha(r.local),
    cam: sha(r.cam),
  };
}

let run = null;
const once = () => (run ||= play());

test('knife identity: the run swings, hits, kills and back-stabs (the script does what it says)', () => {
  const r = once();
  const ev = knifeEvents(r);
  const melee = ev.filter((e) => e.type === 'melee' && e.id === 1);
  assert.ok(melee.length >= 11, `${melee.length} strikes resolved`);
  const hits = melee.filter((e) => e.victim !== 0);
  assert.deepEqual(hits.map((e) => [e.victim, e.kind, e.kill]), [[2, 1, false], [2, 1, true], [3, 2, true], [4, 1, true]], 'slash, slash (kill), stab (kill), back-stab (kill)');
  const kills = ev.filter((e) => e.type === 'kill' && e.killer === 1);
  assert.equal(kills.length, 3);
  // the back-stab: a slash's 55 made lethal (MELEE.backstabDamage) from behind
  const back = ev.find((e) => e.type === 'hit' && e.victim === 4);
  assert.equal(back.dmg, MELEE.backstabDamage);
  assert.ok(r.sent.length > 300, `${r.sent.length} input messages`);
  // The snapshots came as deltas against what the client acknowledged (the mini server speaks protocol 17).
  assert.equal(r.acks.length, r.sent.filter((s) => s.startsWith('[1,')).length, 'every input carries an ack');
  assert.ok(r.acks.filter((a) => a > 0).length > r.acks.length * 0.9, 'and nearly every one names a frame');
  assert.ok(r.deltas > 100, `${r.deltas} snapshots went as deltas`);
});

test('knife identity: the bytes sent, the aim, the prediction, the server\'s state and every strike are main\'s', () => {
  const r = once();
  const got = {
    main: MAIN,
    buildId: BUILD_ID,
    melee: { ...MELEE, slash: { ...MELEE.slash }, stab: { ...MELEE.stab } },
    frames: FRAMES.length,
    digest: digest(r),
    chunks: { sent: chunks(r.sent), aim: chunks(r.aim), pred: chunks(r.pred), server: chunks(r.server), cam: chunks(r.cam) },
    corrections: r.corrections,
    events: knifeEvents(r),
  };
  if (process.env.KNIFE_GOLDEN === 'write') {
    // The drawn camera stays main's snapshot: the check below asserts that the camera of THIS build
    // differs from it (every swing nudges the camera), so a re-bake that wrote it would hide the very
    // difference the golden is there to prove.
    if (existsSync(GOLDEN)) {
      const old = JSON.parse(readFileSync(GOLDEN, 'utf8'));
      if (old.digest?.cam && old.chunks?.cam) {
        got.digest.cam = old.digest.cam;
        got.chunks.cam = old.chunks.cam;
      }
    }
    writeFileSync(GOLDEN, `${JSON.stringify(got, null, 1)}\n`);
    return;
  }
  assert.ok(existsSync(GOLDEN), 'the golden of main exists (KNIFE_GOLDEN=write on main to make it)');
  const g = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  assert.equal(g.main, MAIN);
  assert.equal(got.buildId, g.buildId, 'the same rules (BUILD_ID hashes the constants and weapons)');
  assert.deepEqual(got.melee, g.melee, 'the knife\'s numbers: damage, reach, cones and timings');
  assert.equal(got.frames, g.frames, 'the same script');
  assert.deepEqual(got.events, g.events, 'every melee, hit, kill and streak the server resolved');
  for (const k of ['sent', 'aim', 'pred', 'server']) {
    const at = got.chunks[k].findIndex((h, i) => h !== g.chunks[k][i]);
    assert.equal(at, -1, `${k}: differs from main from frame ${at * CHUNK} on`);
  }
  assert.equal(got.digest.sent, g.digest.sent, 'the input messages, byte for byte');
  assert.equal(got.digest.aim, g.digest.aim, 'the view angles the cmds are built from');
  assert.equal(got.digest.pred, g.digest.pred, 'the predicted state');
  assert.equal(got.digest.server, g.digest.server, 'the server\'s state of the player');
  assert.equal(got.digest.serverEvents, g.digest.serverEvents, 'every server event');
  assert.equal(got.digest.local, g.digest.local, 'the client\'s own knife events: every swing, the strike\'s guess, the answers');
  assert.equal(got.corrections, g.corrections, 'the server agreed as often');
  // ...and what is drawn is not main's: every swing nudges the camera (meleeFeel.js), from the
  // first swing at the air on.
  assert.notEqual(got.digest.cam, g.digest.cam, 'the drawn camera differs from main\'s');
  const firstCam = got.chunks.cam.findIndex((h, i) => h !== g.chunks.cam[i]);
  assert.ok(firstCam >= 0 && firstCam * CHUNK < 120, `the camera differs from the first swings on (chunk ${firstCam})`);
});

test('knife identity: the same run twice in one process is the same (the hashes see only the inputs)', () => {
  const a = once();
  const b = play();
  assert.deepEqual(digest(b), digest(a));
});
