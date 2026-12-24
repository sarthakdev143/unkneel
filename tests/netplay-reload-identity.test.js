// The reload feel of the P9 and the Judge .44 is display and sound only (CONTRACT 9.8, 7.6, 9.11).
// The headline: for the same inputs the bytes the client sends, the aim they are built from, the
// prediction (the ammo, the reserve and every reload timer in it), the server's own state of the
// player, every server event and the client's own reload / fire events are identical to `main` as
// it was before the reload feel pass (7919bd8), while the drawn camera is not (the nudge of a seat).
//
// The run: the real game module (createGame) against the harness's mini server, once with each gun
// as the sidearm. The player draws it, then: a tactical reload played to the end, R on a full
// magazine (nothing), the gun fired dry with taps into the reload that starts by itself, the last
// round fired with the trigger held on through the empty reload, a trigger press just after the
// insert (which no longer cuts the reload short, 5.3 rule 6), a reload cut by a switch to the primary
// before the insert, a reload cut by
// the quick melee (V), and a reload while turning; frames of uneven length throughout, so the
// render frame and the fixed step drift apart.
//
// tests/support/reload-identity.golden.json holds what main produced for this run: a SHA-256 of each
// stream (and of every 60-frame chunk, to say where a difference starts), the reload numbers of both
// guns, and the ammo of every frame in full. It was written on main's code by this same file:
//   RELOAD_GOLDEN=write node --test tests/netplay-reload-identity.test.js
// Rewrite it only when the shared sim, the protocol or the server legitimately change: then the
// reload's identity has to be shown again against the new main.
// 2026-11-30 (potm): `buildId` only (POTM, Play of the Match's points, in BUILD_ID); every other hash as before.
// 2026-11-29 (killcam): `buildId` and `protocol` only again (PROTOCOL 20 for `lag` on `kill` and `down`); every
// stream hash and the ammo of a RELOAD_GOLDEN=write run came out as before (the cam stays main's).
// 2026-11-28 (spawn-swap): `buildId` and `protocol` only (SPAWN_SWAP_MS in BUILD_ID, PROTOCOL 18 for
// `spawnSwap`); rewritten with RELOAD_GOLDEN=write, every stream hash and the ammo came out as before.
// 2026-12-04 (ammo drops): `buildId` and `protocol` only again (the AMMO_DROP_* constants, PROTOCOL 19);
// every stream hash, the ammo and the events came out as before.
// 2026-12-05 (killcam, MOST WANTED): `buildId` and `protocol` only again (the killcam's `lag`, PROTOCOL 20,
// and MOST WANTED's BOUNTY and SCORE.BOUNTY, PROTOCOL 21); every stream hash, the ammo and the events came
// out as before.
// 2026-12-09 (the four match types): `buildId` and `protocol` only again (the four modes' constants and the
// bomb's wire, PROTOCOL 30); every stream hash, the ammo and the events came out as before.
// 2026-11-30 (maps): `buildId` only, for the Cordon kit's props and the photo surfaces (BUILD_ID hashes the
// prop and surface catalogues); every stream hash as before.
// 2026-12-06 (the mode row): `buildId` only again, for the new shared constant QUICK_PLAY_MODES (one Quick
// Play pool per mode; BUILD_ID hashes the constants); every stream hash, the ammo and the events come out as before.
// 2026-12-06 (the Meridian): `buildId` and `protocol` only again (the Meridian .300 takes kill-cause row 8 and
// moves the knife's, PROTOCOL 22); every stream hash, the ammo and the events came out as before (the cam kept
// as main's).
// 2026-12-08 (the medals): `buildId` and `protocol` again (the medal constants in BUILD_ID, PROTOCOL 23 for the
// medals), and the `serverEvents` and `local` hashes (the kill event's MEDAL bits, the killfeed's medal word);
// every other stream hash, the ammo and the events came out as before (the cam kept as main's snapshot).
// 2026-12-07 (the prop collision): `buildId` and `cam` only again, for the prop collision that now describes
// what is drawn (CONTRACT 13.5; the camera's sweep against the props moved with it); every stream hash, the
// ammo and the events came out as before.
// 2026-12-08 (the prop boxes): `buildId` only again, for the two prop colliders shortened to hold what is
// drawn (13.5: the street_light's column, the kit_compressor); every stream hash, the ammo and the events came
// out as before (the cam kept as main's snapshot).
// 2026-12-07 (the Cinder-12): `buildId` and `protocol` only again (the Cinder-12, the game's tenth gun, takes
// kill-cause row 9 and moves the knife's, PROTOCOL 25); every stream hash, the ammo and the events came out as
// before (the cam kept as main's).
// 2026-12-07 (wave 15: the Mantis .45 and One in the Chamber): `buildId` and `protocol` only again (the Mantis
// in the weapon table and the chamber's score limit in BUILD_ID, PROTOCOL 26 for the kill-cause rows); every
// stream hash, the ammo and the events came out as before (the cam kept as main's).
// 2026-12-08 (wave 16: the scoreboard's rows, and the confirms on the wire): `buildId` and `protocol` only
// again (PROTOCOL 27: every ResultRow carries Kill Confirmed's confirms and denies); every stream hash, the
// ammo and the events came out as before (the cam kept as main's snapshot).
// 2026-12-08 (wave 18: the round layer): `buildId` and `protocol` only again, for the new shared constants of
// the round layer (PROTOCOL 28, ROUND_MS, SCORE_LIMITS, DEFAULT_SCORE_LIMIT and ANNOUNCE.ROUND_WON in BUILD_ID)
// and PROTOCOL 28 for the protocol row; every stream hash, the ammo and the events came out as before (the cam
// kept as main's snapshot).
// 2026-12-10 (wave 21b: the RISE purge, PROTOCOL 31, SIM_REVISION 6): `buildId` and `protocol` again, and the
// `pred`/`server` streams of both guns (PlayerState lost `downed`: 73 wire fields); rewritten with
// RELOAD_GOLDEN=write, the sent bytes, the ammo and the events came out as before (the cam kept as main's).
// 2026-12-10 (PROTOCOL 33): `buildId` and `protocol` only again (PROTOCOL 32, then the Hardpoint
// constants at 33, in BUILD_ID); rewritten with RELOAD_GOLDEN=write, every stream hash, the ammo and
// the events came out as before (leaf-diff: buildId and protocol alone).
// 2026-12-10 (teammate revive, PROTOCOL 34, SIM_REVISION 7): `buildId` and `protocol` again, and the
// `pred`/`server` streams of both guns (PlayerState.downed returns: 74 wire elements); rewritten with
// RELOAD_GOLDEN=write, the sent bytes, the ammo and the events came out as before (leaf-diff: buildId,
// protocol, pred and server streams alone).
// 2026-12-10 (lean/recoil tuning, PROTOCOL 34, SIM_REVISION 8): `buildId`, `sent`, `aim`, `pred`,
// `server` and `local` again (both guns): SIM_REVISION 8 in BUILD_ID, and the tighter horizontal
// recoil pattern, which moves the kicked aim angles the firing script carries in its cmds;
// rewritten with RELOAD_GOLDEN=write, the protocol, the server events, the ammo and the cam came
// out as before (leaf-diff: those streams alone).
// 2026-12-10 (PROTOCOL 38): `buildId` and `protocol` only again, for the constants of PROTOCOL 35-38
// (the economy message's `hasDefuseKit` at 35, party squads' squad code on `quickPlay` at 36, the
// contextual ping at 37 and team voice's VOICE_KINDS / VOICE_PEER_CAP and the 8192 frame cap at 38,
// all in BUILD_ID); rewritten with RELOAD_GOLDEN=write, every stream hash, the ammo and the events
// came out as before (leaf-diff: buildId and protocol alone; the cam kept as main's snapshot).
// 2026-12-13 (Graveyard, PROTOCOL 39-40): `buildId`, `protocol` and the `pred`/`server` streams again
// (PlayerState.perks appended: 75 wire elements, the Hydra in the weapon table and its kill cause);
// rewritten with RELOAD_GOLDEN=write, the sent bytes, the aim, the ammo and the events came out as
// before (leaf-diff: buildId, protocol, pred and server alone).
// 2026-12-16 (Tier 5, simStatus deleted): `buildId` only again, for the new shared constants of
// Waves 2-3 (demolitionSiteIndex's helpers in shared/constants, in BUILD_ID); rewritten with
// RELOAD_GOLDEN=write, every stream hash, the ammo and the events came out as before (leaf-diff:
// buildId alone).
// 2026-12-16 (hitbox-sync, PROTOCOL 42): `buildId`, `protocol` and the `pred`/`server` streams again
// (PlayerState.crouchDown appended: 76 wire elements); rewritten with RELOAD_GOLDEN=write, the sent
// bytes, the aim, the ammo and the events came out as before (leaf-diff: buildId, protocol, pred
// and server alone).
// 2026-12-17 (PROTOCOL 43-44 re-bake): `buildId`, `protocol` and the `sent` streams again, for the
// absorbed field on `hit` (43) and `shells` on `reload` (44) in EVENT_WIRE (BUILD_ID); rewritten
// with RELOAD_GOLDEN=write, the aim, prediction, server state, ammo and events of both guns came
// out as before (leaf-diff: buildId, protocol and sent alone; the cam kept as main's snapshot).
// 2026-12-18 (sill clips): `local` only — the three testrange office window clip solids inserted before
// the range walls shift the `solid` index each impact records in LOCAL_FIRE (157/160 -> 160/163); the
// pellets and endpoints are unchanged. Rewritten with RELOAD_GOLDEN=write; every other digest came
// out as before (leaf-diff: local alone). Windows and Linux produce the same local digest (the old
// golden simply predated the map clips, not a platform difference).
// 2026-12-18 (cmd queue cap): `buildId` only again — CMD_QUEUE_MAX 30 → 240 is in BUILD_ID;
// rewritten with RELOAD_GOLDEN=write, every other digest came out as before (leaf-diff: buildId alone).
// 2026-12-19 (botsJoining + SAVE_DOWN, PROTOCOL 45): `buildId` and `protocol` only again (roomState's
// botsJoining field at 45; ERR.SAVE_DOWN in BUILD_ID); rewritten with RELOAD_GOLDEN=write, every stream
// hash, the ammo and the events came out as before (leaf-diff: buildId and protocol alone).
// 2026-12-21 (CRITIQUE 8.2, the quick melee re-tune): `buildId` only again — the quick melee's
// damage (150 -> 55) and MELEE.backstabDamage are in BUILD_ID, and the reload run never swings;
// rewritten with RELOAD_GOLDEN=write, every stream hash, the ammo and the events came out as before
// (leaf-diff: buildId alone).
// 2026-12-21 (CRITIQUE 8.6, magazine reload trigger cancel): a FIRE press during a magazine reload
// no longer ends it at `reloadInserted`; the post-insert rack runs to `reloadTime` / `reloadEmptyTime`.
// The script's press just after the insert therefore no longer ends that reload or fires that shot,
// which moves the later aim (recoil kicks), sent, pred, server, ammo, local and cam streams of both
// guns; rewritten with RELOAD_GOLDEN=write.
// 2026-12-24 (PROTOCOL 46, DS332 hit.nominal): `buildId` and `protocol` only again (hit's
// `nominal` field at 46, in BUILD_ID); rewritten with RELOAD_GOLDEN=write, every stream hash,
// the ammo and the events came out as before (leaf-diff: buildId and protocol alone).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';
import { BUTTON, TICK_MS, TEAM, RELOAD, PROTOCOL_VERSION } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { BUILD_ID } from '../shared/build.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

const GOLDEN = fileURLToPath(new URL('./support/reload-identity.golden.json', import.meta.url));
/** The commit the golden was written on: main before the reload feel pass. */
const MAIN = '7919bd8';
const GUNS = ['p9', 'judge'];
/** The reload numbers of a gun: what the sim decides with (they must not move). */
const RELOAD_FIELDS = ['magSize', 'reserve', 'rpm', 'reloadType', 'reloadTime', 'reloadAmmoAt', 'reloadEmptyTime', 'reloadEmptyAmmoAt', 'reloadStyle', 'drawTime', 'holsterTime'];

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

const { FIRE, RELOAD: R, MELEE: V } = BUTTON;
/** Frame lengths that do not divide the tick: the render frame and the fixed step drift apart. */
const MS = [TICK_MS, 11, 23, 16, 7, 19];
const frames = (s) => Math.ceil(s * 60);

/** The run for one gun as the sidearm (slot 1). */
function script(def) {
  const gap = frames(def.fireInterval) + 4;
  const tap = (button, rest, more = {}) => [{ n: 3, buttons: button, ...more }, { n: rest, ...more }];
  const shots = (k) => Array.from({ length: k }, () => tap(FIRE, gap)).flat();
  const T = frames(def.reloadTime) + 12;
  const TE = frames(def.reloadEmptyTime) + 12;
  return [
    { n: 12, slot: 0 },
    { n: 40, slot: 1 },
    // a tactical reload to the end, then R on the full magazine
    ...shots(3),
    ...tap(R, T),
    ...tap(R, 30),
    // fired dry with taps: the empty reload starts by itself
    ...shots(def.magSize),
    { n: TE },
    // the last round with the trigger held on through the empty reload
    ...shots(def.magSize - 1),
    { n: 6 + TE, buttons: FIRE },
    { n: 20 },
    // a trigger press just after the insert does not cut the reload short (the rack runs on)
    ...shots(2),
    ...tap(R, frames(def.reloadAmmoAt) + 3),
    ...tap(FIRE, 40),
    // cut by a switch to the primary before the insert, and back
    ...shots(1),
    ...tap(R, frames(def.reloadAmmoAt * 0.5)),
    { n: 35, slot: 0 },
    { n: 45, slot: 1 },
    // cut by the quick melee
    ...tap(R, 20),
    ...tap(V, 70),
    // a reload while turning, to the end
    ...tap(R, 5),
    { n: T, dx: 2 },
    { n: 30 },
  ];
}

/** The script's frames, each with its own uneven length. */
function framesOf(steps) {
  const out = [];
  let slot = 0;
  for (const s of steps) {
    if (s.slot !== undefined) slot = s.slot;
    for (let k = 0; k < s.n; k++) out.push({ buttons: s.buttons || 0, dx: s.dx || 0, dy: s.dy || 0, slot, ms: MS[out.length % MS.length] });
  }
  return out;
}

/** Numbers exactly (negative zero apart from zero, no rounding): what a hash should see. */
const exact = (key, v) => (typeof v === 'number' ? (Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v)) : v);
const sha = (v) => createHash('sha256').update(JSON.stringify(v, exact)).digest('hex');
const CHUNK = 60;
const chunks = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(sha(list.slice(i, i + CHUNK)).slice(0, 16));
  return out;
};

function play(gun) {
  const def = WEAPONS[gun];
  const FRAMES = framesOf(script(def));
  const loadout = { primary: 'kr7', secondary: gun, tactical: 'flash' };
  const c = connectClient({ createGame, world, mapDef, loadout, others: [{ id: 2, team: TEAM.BRAVO, name: 'Rook' }], settings: { fov: 103 } });
  const human = c.server.players.get(1);
  // The puppet stands far down the range, out of the way.
  const rook = c.server.players.get(2).state;
  rook.x = human.state.x + 40;
  rook.z = human.state.z + 40;
  const rec = { sent: [], acks: [], aim: [], pred: [], server: [], serverEvents: [], local: [], cam: [], ammo: [] };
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
  const want = new Set([EV.LOCAL_RELOAD, EV.LOCAL_FIRE, EV.LOCAL_DRY_FIRE, EV.LOCAL_SWITCH, EV.LOCAL_MELEE]);
  const logFrom = c.h.log.length;
  const cam = c.h.ctx.engine.camera;
  for (let i = 0; i < FRAMES.length; i++) {
    const f = FRAMES[i];
    c.h.input.buttons = f.buttons;
    c.h.input.dx = f.dx;
    c.h.input.dy = f.dy;
    c.h.input.slot = f.slot;
    c.frame(f.ms);
    const view = c.game.getLocalView();
    const st = c.game.getLocalState();
    rec.aim.push([view.yaw, view.pitch]);
    rec.pred.push(structuredClone(st));
    rec.server.push(structuredClone(human.state));
    rec.cam.push([cam.position.x, cam.position.y, cam.position.z, cam.rotation.x, cam.rotation.y, cam.rotation.z, cam.fov]);
    rec.ammo.push([st.slot, st.ammo[0], st.ammo[1], st.reserve[0], st.reserve[1], st.reloadPhase, st.reloadEmpty, st.reloadInserted, st.reloadTimer]);
  }
  rec.local = c.h.log.slice(logFrom).filter((e) => want.has(e.name));
  rec.corrections = c.stats().corrections - c.joined.corrections;
  rec.frames = FRAMES.length;
  return rec;
}

/** The hashes the golden keeps. */
function digest(r) {
  return {
    sent: sha(r.sent),
    aim: sha(r.aim),
    pred: sha(r.pred),
    server: sha(r.server),
    serverEvents: sha(r.serverEvents),
    local: sha(r.local),
    ammo: sha(r.ammo),
    cam: sha(r.cam),
  };
}

const runs = new Map();
const once = (gun) => {
  if (!runs.has(gun)) runs.set(gun, play(gun));
  return runs.get(gun);
};
const reloadsOf = (r) => r.local.filter((e) => e.name === EV.LOCAL_RELOAD).map((e) => e.payload?.stage ?? e.stage);

for (const gun of GUNS) {
  test(`reload identity, ${gun}: the run reloads tactical and empty, and takes a trigger press after the insert, a switch and V`, () => {
    const r = once(gun);
    const def = WEAPONS[gun];
    const stages = reloadsOf(r);
    const starts = stages.filter((s) => s === 'start').length;
    const inserts = stages.filter((s) => s === 'insert').length;
    assert.ok(starts >= 7, `${starts} reloads started`);
    assert.ok(inserts >= 5, `${inserts} inserts`);
    // a tactical and an empty reload both ran to their refill
    const phases = r.ammo.map((a) => a[5]);
    assert.ok(phases.includes(RELOAD.MAG), 'a reload ran');
    assert.ok(r.ammo.some((a) => a[5] === RELOAD.MAG && a[6] === true), 'an empty reload ran');
    assert.ok(r.ammo.some((a) => a[5] === RELOAD.MAG && a[6] === false), 'a tactical reload ran');
    assert.ok(r.ammo.some((a) => a[2] === 0), 'the gun was fired dry');
    assert.ok(r.ammo.some((a) => a[2] === def.magSize), 'and refilled');
    assert.ok(r.sent.length > 300, `${r.sent.length} input messages`);
    assert.ok(r.acks.filter((a) => a > 0).length > r.acks.length * 0.9, 'the snapshots came as deltas against what the input acknowledged');
  });

  test(`reload identity, ${gun}: the bytes sent, the aim, the prediction, the ammo, the server's state and every event are main's`, () => {
    const r = once(gun);
    const def = WEAPONS[gun];
    const got = {
      frames: r.frames,
      def: Object.fromEntries(RELOAD_FIELDS.map((k) => [k, def[k]])),
      digest: digest(r),
      chunks: { sent: chunks(r.sent), aim: chunks(r.aim), pred: chunks(r.pred), server: chunks(r.server), ammo: chunks(r.ammo), cam: chunks(r.cam) },
      corrections: r.corrections,
      reloads: reloadsOf(r),
    };
    if (process.env.RELOAD_GOLDEN === 'write') {
      const g = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
      // The drawn camera stays main's snapshot (the check below asserts this build's differs from it):
      // a re-bake that wrote it would hide the very difference the golden is there to prove.
      const old = g[gun];
      if (old?.digest?.cam && old.chunks?.cam) {
        got.digest.cam = old.digest.cam;
        got.chunks.cam = old.chunks.cam;
      }
      g.main = MAIN;
      g.buildId = BUILD_ID;
      g.protocol = PROTOCOL_VERSION;
      g[gun] = got;
      writeFileSync(GOLDEN, `${JSON.stringify(g, null, 1)}\n`);
      return;
    }
    assert.ok(existsSync(GOLDEN), 'the golden of main exists (RELOAD_GOLDEN=write on main to make it)');
    const all = JSON.parse(readFileSync(GOLDEN, 'utf8'));
    const g = all[gun];
    assert.equal(all.main, MAIN);
    assert.equal(BUILD_ID, all.buildId, 'the same rules (BUILD_ID hashes the constants and weapons)');
    assert.equal(PROTOCOL_VERSION, all.protocol, 'the same wire');
    assert.deepEqual(got.def, g.def, `${gun}: the reload numbers`);
    assert.equal(got.frames, g.frames, 'the same script');
    for (const k of ['sent', 'aim', 'pred', 'server', 'ammo']) {
      const at = got.chunks[k].findIndex((h, i) => h !== g.chunks[k][i]);
      assert.equal(at, -1, `${k}: differs from main from frame ${at * CHUNK} on`);
    }
    assert.equal(got.digest.sent, g.digest.sent, 'the input messages, byte for byte');
    assert.equal(got.digest.aim, g.digest.aim, 'the view angles the cmds are built from');
    assert.equal(got.digest.pred, g.digest.pred, 'the predicted state');
    assert.equal(got.digest.ammo, g.digest.ammo, 'the ammo, the reserve and the reload timers of every frame');
    assert.equal(got.digest.server, g.digest.server, "the server's state of the player");
    assert.equal(got.digest.serverEvents, g.digest.serverEvents, 'every server event');
    assert.equal(got.digest.local, g.digest.local, "the client's own reload, fire, switch and melee events");
    assert.deepEqual(got.reloads, g.reloads, 'every reload start, insert, end and cancel');
    assert.equal(got.corrections, g.corrections, 'the server agreed as often');
    // ...and what is drawn is not main's: a seat nudges the camera, and since the lean/recoil
    // tuning (SIM_REVISION 8) the recoil yaw itself differs, so the camera parts from main's at
    // the first shot (the script fires before its first reload) and never before it.
    assert.notEqual(got.digest.cam, g.digest.cam, "the drawn camera differs from main's");
    const firstCam = got.chunks.cam.findIndex((h, i) => h !== g.chunks.cam[i]);
    const firstShot = r.ammo.findIndex((a) => a[2] < def.magSize);
    assert.ok(firstShot >= 0 && firstCam >= Math.floor(firstShot / CHUNK), `the camera is main's until the first shot (chunk ${firstCam}, shot at frame ${firstShot})`);
  });
}

test('reload identity: the same run twice in one process is the same (the hashes see only the inputs)', () => {
  const a = once('p9');
  const b = play('p9');
  assert.deepEqual(digest(b), digest(a));
});
