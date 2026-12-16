// ctx.game in a running match, under Node (CONTRACT 7.5, 8.5, 9.3): the death /
// respawn timeline of remote players, tracer clipping, near misses, the
// predicted own grenade, remote grenades, and the camera reacting to combat.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { findNearMiss, NEAR_MISS_RADIUS } from '../client/src/game/serverEvents.js';
import { clipShotOnPlayers, createClipResults } from '../client/src/game/tracerClip.js';
import { EV } from '../shared/events.js';
import { C2S } from '../shared/protocol.js';
import { BUTTON, TICK_MS, TEAM, PFLAG, HIT_KIND, ZONE, RAY, SNAPSHOT_EVERY, DT, RESPAWN_DELAY, SCORE, MEDAL } from '../shared/constants.js';
import { createShotEvent } from '../shared/simEvents.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';


let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

test('remote timeline: a kill hides the soldier at once, the respawn shows it interpDelay later', () => {
  const c = connectClient({ createGame, world, mapDef, up: 20, down: 20 });
  const rook = () => c.game.getRemotePlayer(2);
  assert.equal(rook().alive, true);
  assert.equal(rook().enemy, true);
  assert.equal(rook().name, 'Rook');
  let aliveAtDied = null;
  c.h.events.on(EV.PLAYER_DIED, (p) => {
    if (p.playerId === 2) aliveAtDied = c.game.getRemotePlayer(2).alive;
  });
  c.server.kill(2, 1);
  c.run(8);
  assert.equal(aliveAtDied, false, 'alive is already false when PLAYER_DIED is emitted');
  assert.equal(rook().flags & PFLAG.ALIVE, 0);
  assert.deepEqual(c.h.last(EV.KILL).killerRelation, 'self');
  assert.equal(c.h.last(EV.KILL).victimName, 'Rook');
  assert.equal(c.h.last(EV.SCORE_POPUP).label, 'KILL');
  assert.equal(c.h.count(EV.HIT_DEALT), 1);
  assert.equal(c.game.getRemotePlayers().length, 1, 'the dead view stays listed for the corpse');
  // Respawn 30 m away: PLAYER_SPAWNED comes with the snapshot, the soldier only when the render time gets there.
  const far = mapDef.spawns.bravo[3];
  c.server.spawn(2, far);
  let spawnedFrame = -1;
  let aliveFrame = -1;
  const xs = [];
  for (let i = 0; i < 30; i++) {
    c.frame();
    if (spawnedFrame < 0 && c.h.count(EV.PLAYER_SPAWNED) > 2) spawnedFrame = i;
    if (aliveFrame < 0 && rook().alive) aliveFrame = i;
    if (rook().alive) xs.push(Math.hypot(rook().x - far.x, rook().z - far.z));
  }
  assert.ok(spawnedFrame >= 0 && aliveFrame > spawnedFrame + 3, `event at frame ${spawnedFrame}, visible at ${aliveFrame} (the interpolation delay later)`);
  assert.ok(xs.every((d) => d < 1e-6), 'visible only at the spawn, never between the corpse and it');
});

test('tracer clipping: a local pellet stops on the enemy in the way, not on a teammate or a protected player', () => {
  const shot = createShotEvent();
  shot.ox = 0;
  shot.oy = 1.5;
  shot.oz = 0;
  shot.pelletCount = 1;
  const p = shot.pellets[0];
  const aim = () => {
    p.dx = 0;
    p.dy = 0;
    p.dz = -1;
    p.ex = 0;
    p.ey = 1.5;
    p.ez = -40;
    p.hit = HIT_KIND.WORLD;
    p.count = 2;
    p.impacts[0].t = 5;
    p.impacts[0].mul = 0.7;
    p.impacts[1].t = 25;
    p.impacts[1].mul = 0.5;
  };
  const view = (id, z, extra = {}) => ({ id, alive: true, enemy: true, x: 0, y: 0, z, flags: PFLAG.ALIVE, ...extra });
  const results = createClipResults();
  aim();
  assert.equal(clipShotOnPlayers(shot, [view(5, -30), view(4, -20), view(6, -10, { enemy: false }), view(7, -12, { flags: PFLAG.ALIVE | PFLAG.SPAWN_PROT }), view(8, -15, { alive: false })], results), 1);
  assert.equal(p.hit, HIT_KIND.PLAYER);
  assert.ok(Math.abs(p.ez + 20) < 0.31, `ends on the nearest enemy (z ${p.ez})`);
  assert.equal(p.count, 1, 'the wall impact behind the player never happened');
  assert.deepEqual([results[0].id, results[0].zone, results[0].mul], [4, ZONE.TORSO, 0.7], 'damage keeps the penetration loss before the hit');
  // A wall in front of the enemy keeps the pellet's own end.
  aim();
  p.ez = -8;
  assert.equal(clipShotOnPlayers(shot, [view(4, -20)], results), 0);
  assert.deepEqual([p.hit, p.ez, results[0].id], [HIT_KIND.WORLD, -8, 0]);
  // A crouching enemy is a smaller target: the same ray at head height passes over.
  aim();
  shot.oy = 1.6;
  p.ey = 1.6;
  assert.equal(clipShotOnPlayers(shot, [view(4, -20, { flags: PFLAG.ALIVE | PFLAG.CROUCHED })], results), 0);
  assert.equal(clipShotOnPlayers(shot, [view(4, -20)], results), 1);
  assert.equal(results[0].zone, ZONE.HEAD);
});

test('tracer clipping: a pellet through a leaned head stops there', () => {
  const shot = createShotEvent();
  const headY = 1.64 - 0.04;
  shot.ox = 0.38;
  shot.oy = headY;
  shot.oz = -10;
  shot.pelletCount = 1;
  const p = shot.pellets[0];
  const aim = () => {
    p.dx = 0;
    p.dy = 0;
    p.dz = 1;
    p.ex = 0.38;
    p.ey = headY;
    p.ez = 30;
    p.hit = HIT_KIND.WORLD;
    p.count = 0;
  };
  // Yaw 0: the right vector is +X, so a full right lean puts the head at x 0.38, 4 cm lower.
  const view = (lean) => ({ id: 4, alive: true, enemy: true, x: 0, y: 0, z: 0, yaw: 0, lean, flags: PFLAG.ALIVE });
  const results = createClipResults();
  aim();
  assert.equal(clipShotOnPlayers(shot, [view(1)], results), 1);
  assert.equal(p.hit, HIT_KIND.PLAYER);
  assert.equal(results[0].zone, ZONE.HEAD);
  assert.ok(Math.abs(p.ez + 0.16) < 1e-6, `stops on the leaned head's surface (z ${p.ez})`);
  aim();
  assert.equal(clipShotOnPlayers(shot, [view(0)], results), 0, 'upright, the head is not there');
  assert.equal(p.hit, HIT_KIND.WORLD);
});

test('near miss: the closest passing pellet, never one that ended at the camera', () => {
  const shot = createShotEvent();
  const out = { index: -1, distance: 0, x: 0, y: 0, z: 0 };
  shot.ox = -20;
  shot.oy = 1.5;
  shot.oz = 0;
  shot.pelletCount = 3;
  const set = (i, ex, ey, ez) => {
    const p = shot.pellets[i];
    const len = Math.hypot(ex - shot.ox, ey - shot.oy, ez - shot.oz);
    p.dx = (ex - shot.ox) / len;
    p.dy = (ey - shot.oy) / len;
    p.dz = (ez - shot.oz) / len;
    p.ex = ex;
    p.ey = ey;
    p.ez = ez;
  };
  set(0, 20, 1.5, 6); // passes 3 m away
  set(1, 20, 1.5, 1.6); // passes 0.8 m away
  set(2, 0.2, 1.5, 0.1); // ends at the camera: a hit, not a miss
  assert.equal(findNearMiss(shot, 0, 1.5, 0, out), true);
  assert.equal(out.index, 1);
  assert.ok(out.distance > 0.7 && out.distance < 0.9 && out.distance < NEAR_MISS_RADIUS);
  assert.ok(Math.abs(out.x) < 0.1 && out.z > 0.7, 'the closest point of its path');
  shot.pelletCount = 1;
  assert.equal(findNearMiss(shot, 0, 1.5, 0, out), false, '3 m is not a near miss');
});

/** Where an enemy can stand in plain view straight ahead of ALPHA spawn 0. */
function clearSpotAhead() {
  const sp = mapDef.spawns.alpha[0];
  const hit = createRayHit();
  const fx = -Math.sin(sp.yaw);
  const fz = -Math.cos(sp.yaw);
  const free = world.raycast(sp.x, sp.y + 1.3, sp.z, fx, 0, fz, 60, RAY.BULLET, hit) ? hit.t : 60;
  const d = Math.min(9, free - 1.5);
  assert.ok(d > 3, 'the spawn has a few metres of open ground ahead');
  return { x: sp.x + fx * d, y: sp.y, z: sp.z + fz * d, yaw: sp.yaw + Math.PI, d };
}

test('local fire: predicted LOCAL_FIRE is clipped on the enemy; hits wait for the server; recoil moves the aim', () => {
  const spot = clearSpotAhead();
  const c = connectClient({ createGame, world, mapDef, others: [{ id: 2, team: TEAM.BRAVO, name: 'Rook', spawn: spot }, { id: 3, team: TEAM.ALPHA, name: 'Vik', spawn: mapDef.spawns.alpha[4] }] });
  const sp = mapDef.spawns.alpha[0];
  assert.ok(Math.abs(c.game.getLocalView().yaw - sp.yaw) < 1e-3, 'facing along the spawn yaw');
  const target = c.game.getCrosshairTarget();
  assert.deepEqual([target?.id, target?.enemy], [2, true], 'the enemy is under the crosshair');
  assert.ok(target.distance > spot.d - 0.31 && target.distance < spot.d - 0.1, `at ${target.distance} m of ${spot.d}`);
  const pitch0 = c.game.getLocalView().pitch;
  const fires = [];
  c.h.events.on(EV.LOCAL_FIRE, (p) => fires.push({ hit: p.pellets[0].hit, ex: p.pellets[0].ex, ez: p.pellets[0].ez, local: p.local }));
  c.run(45); // the primary is still being drawn after the spawn
  c.run(25, BUTTON.ADS); // aimed: the first round goes where the crosshair is
  c.run(20, BUTTON.ADS | BUTTON.FIRE);
  assert.ok(fires.length >= 3, `${fires.length} predicted shots`);
  assert.equal(fires[0].hit, HIT_KIND.PLAYER, 'the tracer ends on the enemy');
  assert.ok(Math.hypot(fires[0].ex - spot.x, fires[0].ez - spot.z) < 0.35);
  assert.equal(c.h.count(EV.HIT), 0, 'no blood, no hitmarker from the prediction');
  assert.equal(c.h.count(EV.REMOTE_FIRE), 0, "the local player's own fire event is swallowed");
  assert.ok(c.game.getLocalView().pitch > pitch0 + 0.01, 'recoil kicked the view');
  assert.ok(c.h.ctx.engine.camera.rotation.x >= c.game.getLocalView().pitch - 0.01);
  c.run(120);
  assert.ok(Math.abs(c.game.getLocalView().pitch - pitch0) < 1e-5, 'and it recovered to the original aim');
  assert.equal(c.stats().corrections, c.joined.corrections, 'firing is predicted exactly');
  assert.ok(c.game.getSpread() > 0);
  const origin = { x: 0, y: 0, z: 0 };
  const dir = { x: 0, y: 0, z: 0 };
  assert.equal(c.game.getAimRay(origin, dir), true);
  assert.ok(Math.abs(origin.y - (sp.y + 1.62)) < 0.01 && Math.abs(Math.hypot(dir.x, dir.y, dir.z) - 1) < 1e-9);
});

test('own grenade: predicted on the throw tick, adopted by the throw event, gone with the explosion', () => {
  for (const [label, link] of [['LAN', { up: 2, down: 2 }], ['200 ms', { up: 100, down: 100 }]]) {
    const c = connectClient({ createGame, world, mapDef, ...link });
    c.h.input.dy = -150; // look up a little so it flies
    c.run(45);
    assert.equal(c.game.getProjectiles().length, 0);
    const bounces = [];
    c.h.events.on(EV.PROJECTILE_BOUNCE, (p) => bounces.push(p.projId));
    let throwFrame = -1;
    let firstSeen = -1;
    let confirmedFrame = -1;
    let explodedFrame = -1;
    let goneFrame = -1;
    let maxCount = 0;
    let serverPath = null;
    const drawn = [];
    c.h.events.on(EV.EXPLOSION, () => {
      // The grenade is dropped BEFORE its explosion is announced.
      assert.equal(c.game.getProjectiles().length, 0, `${label}: no model keeps flying after its own explosion`);
    });
    for (let i = 0; i < 260; i++) {
      c.h.input.buttons = i < 3 ? BUTTON.TACTICAL : 0;
      c.frame();
      const list = c.game.getProjectiles();
      maxCount = Math.max(maxCount, list.length);
      if (throwFrame < 0 && c.h.log.some((e) => e.name === EV.LOCAL_EQUIP && e.payload.stage === 'throw')) throwFrame = i;
      if (list.length > 0) {
        if (firstSeen < 0) {
          firstSeen = i;
          assert.ok(list[0].id < 0, `${label}: a temporary negative id until the server confirms`);
          assert.equal(list[0].kind, 'flash');
          assert.equal(list[0].owner, 1);
          const v = c.game.getLocalView();
          assert.ok(Math.hypot(list[0].x - v.x, list[0].y - v.y, list[0].z - v.z) < 1.2, `${label}: it leaves the hand, not a round trip behind`);
        }
        if (confirmedFrame < 0 && list[0].id > 0) confirmedFrame = i;
        drawn.push({ x: list[0].x, y: list[0].y, z: list[0].z });
      } else if (firstSeen >= 0 && goneFrame < 0) {
        goneFrame = i;
      }
      if (explodedFrame < 0 && c.h.count(EV.EXPLOSION) > 0) explodedFrame = i;
      if (c.server.projectiles.length > 0) serverPath = { x: c.server.projectiles[0].x, y: c.server.projectiles[0].y, z: c.server.projectiles[0].z };
    }
    assert.ok(throwFrame >= 0 && firstSeen === throwFrame, `${label}: drawn on the frame LOCAL_EQUIP throw fires (${firstSeen} vs ${throwFrame})`);
    assert.ok(confirmedFrame > firstSeen, `${label}: then it carries the server projId`);
    assert.equal(maxCount, 1, `${label}: the snapshot entry of the same grenade is never drawn next to it`);
    assert.equal(c.h.count(EV.THROW), 1);
    assert.equal(c.h.last(EV.THROW).local, true);
    assert.ok(explodedFrame >= 0 && goneFrame === explodedFrame, `${label}: released by the explode event (${goneFrame} vs ${explodedFrame})`);
    // Deterministic physics: the predicted flight ends where the server's did.
    const end = drawn.at(-1);
    assert.ok(Math.hypot(end.x - serverPath.x, end.y - serverPath.y, end.z - serverPath.z) < 0.35, `${label}: same resting place as the server`);
    assert.ok(bounces.length >= 1, 'bounces were heard');
    assert.equal(new Set(bounces).size, 1, `${label}: one grenade bounced`);
    const st = c.stats();
    assert.deepEqual(st.grenades, { predicted: 1, confirmed: 1, rejected: 0 });
    assert.equal(st.corrections, c.joined.corrections, `${label}: a throw is predicted exactly`);
    assert.equal(c.h.errors.length, 0);
  }
});

test('own grenade: a throw the server never confirms disappears after 500 ms (+ ping)', () => {
  const c = connectClient({ createGame, world, mapDef, up: 5, down: 5 });
  c.run(45);
  // The server "rejects" the throw: no projectile, no throw event.
  const emit = c.server.emit;
  c.server.emit = (ev) => {
    if (ev.type === 'throw') c.server.projectiles.length = 0;
    else emit(ev);
  };
  let seen = 0;
  let lastSeen = -1;
  for (let i = 0; i < 90; i++) {
    c.h.input.buttons = i < 3 ? BUTTON.TACTICAL : 0;
    c.frame();
    if (c.game.getProjectiles().length > 0) {
      seen += 1;
      lastSeen = i;
      assert.ok(c.game.getProjectiles()[0].id < 0);
    }
  }
  assert.ok(seen > 20 && seen <= Math.ceil((500 + 10) / TICK_MS) + 2, `drawn for ${seen} frames, about half a second`);
  assert.ok(lastSeen < 60);
  assert.equal(c.stats().grenades.rejected, 1);
});

test("remote grenade: interpolated from its launch point, dropped at its explode event; the remote thrower's bounce is announced", () => {
  const spot = clearSpotAhead();
  const c = connectClient({ createGame, world, mapDef, up: 20, down: 20, others: [{ id: 2, team: TEAM.BRAVO, name: 'Rook', spawn: spot }] });
  const rook = c.server.players.get(2);
  let start = -1;
  rook.script = (cmd, tick) => {
    if (start < 0) start = tick;
    cmd.yaw = spot.yaw;
    cmd.pitch = 0.3;
    cmd.buttons = tick - start < 3 ? BUTTON.TACTICAL : 0;
  };
  let first = null;
  let prev = null;
  let maxStep = 0;
  let frames = 0;
  c.h.events.on(EV.EXPLOSION, () => assert.equal(c.game.getProjectiles().length, 0));
  for (let i = 0; i < 240; i++) {
    c.frame(1000 / 120);
    const list = c.game.getProjectiles();
    if (list.length === 0) {
      prev = null;
      continue;
    }
    frames += 1;
    assert.equal(list[0].owner, 2);
    assert.ok(list[0].id > 0);
    if (!first) first = { ...list[0] };
    if (prev) maxStep = Math.max(maxStep, Math.hypot(list[0].x - prev.x, list[0].y - prev.y, list[0].z - prev.z));
    prev = { x: list[0].x, y: list[0].y, z: list[0].z };
  }
  assert.ok(frames > 100, 'the flight was drawn');
  const launch = c.h.last(EV.THROW);
  assert.equal(launch.local, false);
  assert.ok(Math.hypot(first.x - launch.x, first.y - launch.y, first.z - launch.z) < 0.6, 'first drawn near the launch point, not a snapshot interval down the path');
  assert.ok(maxStep < 0.45, `smooth at 120 Hz (largest step ${maxStep} m)`);
  assert.ok(c.h.count(EV.PROJECTILE_BOUNCE) >= 1);
  assert.equal(c.h.count(EV.EXPLOSION), 1);
  assert.ok(c.h.last(EV.EXPLOSION).distance > 0);
});

test('camera: explosions shake by distance, damage flinches, the view angles never move', () => {
  const c = connectClient({ createGame, world, mapDef });
  const cam = c.h.ctx.engine.camera;
  const view = c.game.getLocalView();
  const wobble = (frames) => {
    let max = 0;
    for (let i = 0; i < frames; i++) {
      c.frame();
      max = Math.max(max, Math.abs(cam.rotation.x - view.pitch) + Math.abs(cam.rotation.y - view.yaw) + Math.abs(cam.rotation.z));
    }
    return max;
  };
  assert.equal(wobble(10), 0, 'standing still the camera is the view');
  const yaw0 = view.yaw;
  const pitch0 = view.pitch;
  const explodeAt = (d) => {
    c.server.emit({ type: 'explode', kind: 0, x: view.x + d, y: view.y, z: view.z, owner: 2, projId: 500 + d });
    return wobble(40);
  };
  const near = explodeAt(3);
  c.run(120);
  const far = explodeAt(18);
  c.run(120);
  const none = explodeAt(40);
  assert.ok(near > 0.01, `a frag 3 m away shakes hard (${near} rad)`);
  assert.ok(far > 0 && far < near * 0.2, `18 m away it is a tremor (${far})`);
  assert.equal(none, 0, 'beyond its reach nothing');
  assert.ok(Math.abs(c.h.last(EV.EXPLOSION).distance - 40) < 0.2, 'EXPLOSION.distance is measured from the camera');
  c.run(60);
  // Damage from the right: the camera rolls, LOCAL_DAMAGED is emitted, health follows the snapshot.
  const me = c.server.players.get(1).state;
  me.health = 60;
  c.server.emit({ type: 'hit', victim: 1, attacker: 2, dmg: 40, zone: 1, x: me.x, y: me.y + 1.2, z: me.z, hp: 60, fatal: false, cause: 0, sx: view.x + Math.cos(view.yaw) * 10, sy: view.y, sz: view.z - Math.sin(view.yaw) * 10 });
  let roll = 0;
  for (let i = 0; i < 12; i++) {
    c.frame();
    if (Math.abs(cam.rotation.z) > Math.abs(roll)) roll = cam.rotation.z;
  }
  assert.ok(roll > 0.005, `flinch away from a hit on the right (roll ${roll})`);
  assert.equal(c.h.last(EV.LOCAL_DAMAGED).health, 60);
  assert.equal(c.game.getLocalView().health, 60);
  assert.deepEqual([view.yaw, view.pitch], [yaw0, pitch0], 'none of it touched the aim');
  assert.equal(c.stats().corrections, c.joined.corrections, 'damage is not a misprediction');
  c.run(120);
  assert.ok(Math.abs(cam.rotation.z) < 1e-4);
});

test('an absorbed hit (spawn protection) tells the shooter only: no HIT, no damage arc, no hit-taken feedback', () => {
  const c = connectClient({ createGame, world, mapDef });
  const view = c.game.getLocalView();
  const counts = { hit: c.h.count(EV.HIT), dealt: c.h.count(EV.HIT_DEALT), damaged: c.h.count(EV.LOCAL_DAMAGED) };
  c.server.emit({ type: 'hit', victim: 2, attacker: 1, dmg: 0, zone: 1, x: view.x, y: view.y, z: view.z - 10, hp: 100, fatal: false, cause: 0, sx: view.x, sy: view.y, sz: view.z, absorbed: true });
  c.server.emit({ type: 'hit', victim: 1, attacker: 2, dmg: 0, zone: 1, x: view.x, y: view.y + 1.2, z: view.z, hp: 100, fatal: false, cause: 0, sx: view.x, sy: view.y, sz: view.z - 10, absorbed: true });
  c.run(4);
  assert.equal(c.h.count(EV.HIT), counts.hit, 'an absorbed hit draws no blood and no flinch');
  assert.equal(c.h.count(EV.LOCAL_DAMAGED), counts.damaged, 'and no damage arc on the protected victim');
  assert.equal(c.h.count(EV.HIT_DEALT), counts.dealt + 1, 'the shooter gets one notice, the victim none');
  const dealt = c.h.last(EV.HIT_DEALT);
  assert.equal(dealt.victimId, 2);
  assert.equal(dealt.absorbed, true);
  assert.equal(dealt.damage, 0, 'an absorbed hit dealt nothing');
});

test('remote fire: REMOTE_FIRE keeps its cadence delay and an enemy pellet passing the camera is a NEAR_MISS', () => {
  const c = connectClient({ createGame, world, mapDef });
  const view = c.game.getLocalView();
  const ends = [view.x + 30 * Math.cos(view.yaw), view.y + 0.5, view.z - 30 * Math.sin(view.yaw), HIT_KIND.NONE];
  // An enemy round from 30 m on the left that flies half a metre over the head and on.
  c.server.emit({ type: 'fire', id: 2, w: 0, seq: 77, ox: view.x - 30 * Math.cos(view.yaw), oy: view.y + 0.5, oz: view.z + 30 * Math.sin(view.yaw), ends });
  c.run(SNAPSHOT_EVERY + 4);
  const fire = c.h.last(EV.REMOTE_FIRE);
  assert.equal(fire.local, false);
  assert.equal(fire.playerId, 2);
  assert.ok(fire.delay >= 0 && fire.delay <= DT + 1e-9);
  const miss = c.h.last(EV.NEAR_MISS);
  assert.ok(miss, 'NEAR_MISS emitted');
  assert.ok(Math.abs(miss.distance - 0.5) < 0.05);
  assert.equal(miss.shooterId, 2);
  assert.equal(miss.impact, false);
  // A teammate's round is no near miss.
  c.server.addPlayer(3, { team: TEAM.ALPHA, name: 'Vik' });
  const state = c.server.roomState(1);
  c.link.push(state);
  c.server.emit({ type: 'fire', id: 3, w: 0, seq: 78, ox: view.x - 30, oy: view.y + 0.5, oz: view.z, ends });
  c.run(SNAPSHOT_EVERY + 4);
  assert.equal(c.h.count(EV.REMOTE_FIRE), 2);
  assert.equal(c.h.count(EV.NEAR_MISS), 1);
});

test('respawn delay stamp and the death info', () => {
  const c = connectClient({ createGame, world, mapDef });
  c.server.kill(1, 2, 'longbow');
  c.run(6);
  const info = c.game.getDeathInfo();
  assert.equal(info.cause, 'longbow');
  assert.equal(info.causeName, 'Longbow .338');
  assert.equal(info.killerHp, 80);
  assert.ok(Math.abs(info.respawnAt - c.game.getServerTime() - RESPAWN_DELAY * 1000) < 200);
  assert.equal(c.h.last(EV.LOCAL_DIED).respawnAt, info.respawnAt);
  assert.equal(c.game.getCrosshairTarget(), null, 'no crosshair target while dead');
  assert.equal(c.game.getSpread(), 0);
  assert.equal(c.game.getScopeOverlay(), 0);
});

/** The FFA spawn and heading with the longest unobstructed straight walk on the map. */
function longestLane() {
  const hit = createRayHit();
  let best = null;
  for (const sp of mapDef.spawns.ffa) {
    if (sp.y !== 0) continue;
    for (let k = 0; k < 8; k++) {
      const yaw = (k * Math.PI) / 4 - Math.PI;
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      let free = 80;
      // A fan of rays over the whole hull: knee to head, edge to edge.
      for (const h of [0.2, 0.5, 0.9, 1.3, 1.75]) {
        for (const side of [-0.36, 0, 0.36]) {
          const ox = sp.x + fz * side;
          const oz = sp.z - fx * side;
          if (world.raycast(ox, sp.y + h, oz, fx, 0, fz, 80, RAY.PLAYER, hit)) free = Math.min(free, hit.t);
        }
      }
      if (!best || free > best.free) best = { spawn: { x: sp.x, y: sp.y, z: sp.z, yaw }, yaw: Math.round(yaw * 1e5) / 1e5, free };
    }
  }
  assert.ok(best.free > 14, `the test range has a ${best.free.toFixed(1)} m lane`);
  return best;
}

test('lag compensation contract: cmd.rt is exactly the moment the drawn remote pose belongs to', () => {
  for (const [label, link, frameMs] of [['LAN', { up: 2, down: 2 }, 1000 / 60], ['200 ms', { up: 100, down: 100 }, 1000 / 144], ['120 ms, 40 fps', { up: 60, down: 60 }, 25]]) {
    // A puppet walking a straight line at constant speed, so its true position at any server time is known.
    const lane = longestLane();
    const c = connectClient({ createGame, world, mapDef, ...link, settleFrames: 0, others: [{ id: 2, team: TEAM.BRAVO, name: 'Rook', spawn: lane.spawn }] });
    const rook = c.server.players.get(2);
    const truth = [];
    rook.script = (cmd) => {
      cmd.yaw = lane.yaw;
      cmd.buttons = BUTTON.FORWARD;
      // Called before this tick's step: the state is still the one of the previous tick.
      truth.push({ time: c.server.time - TICK_MS, x: rook.state.x, z: rook.state.z });
    };
    const at = (time) => {
      for (let i = truth.length - 1; i > 0; i--) {
        if (truth[i - 1].time <= time) {
          const a = truth[i - 1];
          const b = truth[i];
          const t = (time - a.time) / (b.time - a.time);
          return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        }
      }
      return null;
    };
    c.run(Math.round(600 / frameMs), 0, frameMs); // up to speed
    let worst = 0;
    let checked = 0;
    let speed = 0;
    const frames = Math.round((((lane.free - 8) / 5) * 1000) / frameMs); // stop well short of the end of the lane
    for (let i = 0; i < frames; i++) {
      const sentBefore = c.link.sent.length;
      const f = c.frame(frameMs);
      const view = c.game.getRemotePlayer(2);
      speed = Math.max(speed, Math.hypot(view.vx, view.vz));
      // What is on screen this frame is the puppet's true position at frame.renderTime...
      const real = at(f.renderTime);
      const err = real ? Math.hypot(view.x - real.x, view.z - real.z) : NaN;
      if (Number.isFinite(err)) {
        worst = Math.max(worst, err);
        checked += 1;
      }
      // ...and every cmd built in this frame says the tick it simulated: the last one is that render time,
      // each earlier step of a catch-up frame one tick older (the server rewinds targets to cmd.rt).
      for (const msg of c.link.sent.slice(sentBefore)) {
        if (msg.t !== 'input') continue;
        const n = msg.cmds.length;
        msg.cmds.forEach((cmd, i) => assert.equal(cmd.rt, Math.round(f.renderTime - (n - 1 - i) * TICK_MS), `${label}: rt is the tick this cmd simulates`));
      }
      assert.ok(Math.abs(f.serverTime - f.renderTime - c.game.getInterpDelay()) < 1e-6);
    }
    assert.ok(checked > 40, `${label}: ${checked} frames checked`);
    assert.ok(speed > 4, `the puppet really was moving (${speed.toFixed(1)} m/s)`);
    assert.ok(worst < 0.02, `${label}: drawn within 2 cm of where the server had the player at cmd.rt (worst ${worst.toFixed(4)} m at ${speed.toFixed(1)} m/s)`);
    assert.equal(c.stats().starves, 0);
  }
});

test('the respawn hold: the board up while dead sends holdRespawn on, its close off (after the pick); a new death sends it again', () => {
  const c = connectClient({ createGame, world, mapDef });
  const holds = () => c.link.sent.filter((m) => m.t === C2S.HOLD_RESPAWN).map((m) => m.on);
  const board = (up) => c.h.events.emit(EV.UI_PANEL_CHANGED, { panel: up ? 'loadout' : null, blocking: up });
  board(true);
  board(false);
  assert.deepEqual(holds(), [], 'alive: the board holds nothing');
  c.server.kill(1, 2);
  c.run(8);
  assert.equal(c.h.count(EV.LOCAL_DIED), 1);
  board(true);
  board(true);
  assert.deepEqual(holds(), [true], 'dead with the board up: held, sent once');
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
  board(false);
  assert.deepEqual(c.link.sent.slice(-2).map((m) => m.t), [C2S.SET_LOADOUT, C2S.HOLD_RESPAWN], 'the pick goes out before the release, so the spawn carries it');
  assert.deepEqual(holds(), [true, false]);
  // Back to play; the board opened alive, then a death under it: held at that death.
  c.server.spawn(1);
  c.run(12);
  board(true);
  assert.deepEqual(holds(), [true, false]);
  c.server.kill(1, 2);
  c.run(8);
  assert.deepEqual(holds(), [true, false, true], 'a death with the board up holds');
  // The spawn (at the cap) ends the hold on the server; the next death sends it again.
  c.server.spawn(1);
  c.run(12);
  board(false);
  assert.deepEqual(holds(), [true, false, true], 'nothing to release after the spawn');
  c.server.kill(1, 2);
  c.run(8);
  board(true);
  assert.deepEqual(holds(), [true, false, true, true]);
});

test('the popup stacks (streaks): a headshot kill sends the headshot points first, then the kill points, named (newest on top: the kill over its bonus)', () => {
  const c = connectClient({ createGame, world, mapDef, up: 20, down: 20 });
  const s = c.server.players.get(2).state;
  c.server.emit({ type: 'kill', killer: 1, victim: 2, cause: 0, headshot: true, assists: [], dist: 12, medals: MEDAL.HEADSHOT, streak: 1, score: SCORE.KILL + SCORE.HEADSHOT, killerHp: 80, x: s.x, y: s.y, z: s.z, dx: -1, dz: 0 });
  c.run(8);
  const pops = c.h.log.filter((e) => e.name === EV.SCORE_POPUP).map((e) => e.payload);
  assert.deepEqual(pops.map((p) => [p.label, p.points]), [['HEADSHOT', SCORE.HEADSHOT], ['KILL', SCORE.KILL]]);
  assert.deepEqual(pops[1].medals, ['headshot'], 'the kill line carries the medals');
  // a body kill: one line, all its points
  c.server.emit({ type: 'kill', killer: 1, victim: 2, cause: 0, headshot: false, assists: [], dist: 12, medals: 0, streak: 2, score: SCORE.KILL, killerHp: 80, x: s.x, y: s.y, z: s.z, dx: -1, dz: 0 });
  c.run(8);
  const after = c.h.log.filter((e) => e.name === EV.SCORE_POPUP).map((e) => e.payload);
  assert.deepEqual(after.slice(2).map((p) => [p.label, p.points]), [['KILL', SCORE.KILL]]);
});
