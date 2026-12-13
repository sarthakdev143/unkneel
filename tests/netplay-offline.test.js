// ?offline=1 (CONTRACT 9.3 "Offline sessions"): the client as its own authority.
// Dummies take damage, die and respawn; grenades fly, bounce and explode;
// the local player can hurt and kill itself and comes back. Everything is
// announced through the same bus events as a real match.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';
import { BUTTON, DT, TEAM, PHASE, PFLAG, HIT_KIND, RESPAWN_DELAY, REGEN_DELAY, MEDAL, SPAWN_PROTECTION, KNIFE_SLOT, RAY, MELEE_KIND, MOVE } from '../shared/constants.js';
import { getEyePos } from '../shared/pose.js';
import { EQUIPMENT, WEAPONS, meleeParams } from '../shared/weapons.js';
import { adsFov, zoomedFov } from '../shared/ballistics.js';
import { angleDiff } from '../shared/math.js';
import { SCOPE_IN_FROM } from '../shared/scope.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { setKnifeStyle, KNIFE_OLD, KNIFE_NEW } from '../client/src/core/knifeStyle.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const close = (a, b, eps) => Math.abs(a - b) <= eps;

let mapDef = null;
let world = null;
/** A spot in the open (an FFA spawn in the yard): spawns are validated to be clear of solids. */
const OPEN = { x: -10, y: 0, z: 2 };
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
  assert.ok(mapDef.spawns.ffa.some((sp) => sp.x === OPEN.x && sp.z === OPEN.z), 'the open spot is a spawn of the test range');
});

/** Boot an offline game the way the app does: boot -> menu -> (room, match) -> world -> live. */
async function offline(params = { dummies: 4 }, settings = {}) {
  const h = createFakeCtx({ params: { offline: true, map: 'testrange', ...params }, settings, state: 'boot' });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  h.setState('menu');
  h.frame();
  for (let i = 0; i < 8 && h.getState() !== 'loading'; i++) await tick();
  assert.equal(h.getState(), 'loading', 'the fabricated match is incoming');
  h.finishLoading(world, mapDef);
  const run = (frames, buttons = 0, dt = DT) => {
    for (let i = 0; i < frames; i++) {
      h.input.buttons = buttons;
      h.frame(dt);
    }
  };
  /** Stand `dist` metres from a target (toward the middle of the map), facing it, aiming at chest height. */
  const face = (target, dist = 4, aimY = 1.25) => {
    const side = target.x > 0 ? -1 : 1; // approach from the inside of the map
    game.teleport(target.x + side * dist, target.y, target.z, side * (Math.PI / 2), Math.atan2(aimY - 1.62, dist));
    run(2);
  };
  run(2);
  return { h, game, run, face, exec: (name, ...args) => h.commands.get(name)(...args) };
}

test('offline: a room, a LIVE match and the local player at ALPHA spawn 0, without a socket', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  assert.deepEqual(h.names().filter((n) => [EV.ROOM_JOINED, EV.ROOM_STATE, EV.MATCH_INCOMING, EV.MATCH_READY, EV.PLAYER_SPAWNED, EV.LOCAL_SPAWNED].includes(n)),
    [EV.ROOM_JOINED, EV.ROOM_STATE, EV.MATCH_INCOMING, EV.MATCH_READY, EV.PLAYER_SPAWNED, EV.LOCAL_SPAWNED]);
  assert.equal(h.getState(), 'live');
  assert.equal(game.getPhase(), PHASE.LIVE);
  assert.equal(game.getMatch().mapHash, mapDef.hash, 'mapHash comes from its own loadMap');
  assert.equal(game.getMatch().mapId, 'testrange');
  assert.equal(game.getRoom().code, 'LOCAL');
  assert.equal(game.getLocalId(), 1);
  assert.equal(game.isHost(), true);
  assert.ok(game.getSelectableMaps().length > 0);
  o.run(2);
  const sp = mapDef.spawns.alpha[0];
  const v = game.getLocalView();
  assert.deepEqual([v.active, v.alive, v.firstPerson], [true, true, true]);
  assert.ok(Math.hypot(v.x - sp.x, v.z - sp.z) < 1e-9 && Math.abs(v.yaw - sp.yaw) < 1e-9);
  assert.ok(game.getServerTime() > 0 && h.frameInfo.serverTime > 0, 'the frame clock is the match clock');
  assert.equal(game.getPhaseTimeLeft(), 0, 'open ended');
  // Four dummies on FFA spawns, alternating teams, none on the player's own spawn.
  const dummies = game.getRemotePlayers();
  assert.equal(dummies.length, 4);
  assert.deepEqual(dummies.map((d) => d.team), [TEAM.BRAVO, TEAM.ALPHA, TEAM.BRAVO, TEAM.ALPHA]);
  assert.deepEqual(dummies.map((d) => d.enemy), [true, false, true, false]);
  for (const d of dummies) {
    assert.ok(d.alive && d.health === 100 && d.name.length > 0 && (d.flags & PFLAG.ALIVE) !== 0);
    assert.ok(Math.hypot(d.x - sp.x, d.z - sp.z) > 3);
    assert.ok(mapDef.spawns.ffa.some((f) => f.x === d.x && f.z === d.z));
    assert.equal(game.getRemotePlayer(d.id), d);
    assert.equal(game.getPlayerName(d.id), d.name);
  }
  assert.equal(game.getScores().length, 5);
  assert.equal(h.ctx.net, null);
  assert.equal(h.errors.length, 0);
  // &hostile (the Practice range): every target is an enemy, none wears the player's colours.
  const range = await offline({ dummies: 4, hostile: true });
  assert.deepEqual(range.game.getRemotePlayers().map((d) => [d.team, d.enemy]), [[TEAM.BRAVO, true], [TEAM.BRAVO, true], [TEAM.BRAVO, true], [TEAM.BRAVO, true]]);
  // Without &dummies there are none; movement works either way.
  const solo = await offline({ dummies: 0 });
  assert.equal(solo.game.getRemotePlayers().length, 0);
  solo.run(60, BUTTON.FORWARD);
  assert.ok(Math.hypot(solo.game.getLocalView().x - sp.x, solo.game.getLocalView().z - sp.z) > 2);
});

test('offline &moving: enemy targets strafe side to side near their spawn, through real collision; teammates stand', { skip: needSim }, async () => {
  const o = await offline({ dummies: 4, moving: true });
  const views = o.game.getRemotePlayers();
  const start = views.map((d) => ({ id: d.id, x: d.x, z: d.z, enemy: d.enemy }));
  const reach = new Map(start.map((s) => [s.id, 0]));
  let moving = 0;
  for (let i = 0; i < 240; i++) {
    o.run(1);
    for (const d of o.game.getRemotePlayers()) {
      const s = start.find((p) => p.id === d.id);
      const off = Math.hypot(d.x - s.x, d.z - s.z);
      reach.set(d.id, Math.max(reach.get(d.id), off));
      if (Math.hypot(d.vx, d.vz) > 0.5) moving++;
      const h = 0.35 - 1e-6;
      assert.ok(!world.overlapBox(d.x - h, d.y + 1e-3, d.z - h, d.x + h, d.y + 1.8, d.z + h), `target ${d.id} never stands in a wall`);
      assert.ok(Math.hypot(d.vx, d.vz) <= 4.6 + 1e-9, 'no faster than a walk');
    }
  }
  for (const s of start) {
    if (s.enemy) assert.ok(reach.get(s.id) > 0.8 && reach.get(s.id) < 2.6, `enemy ${s.id} strafes about its spot (${reach.get(s.id).toFixed(2)} m)`);
    else assert.equal(reach.get(s.id), 0, `teammate ${s.id} stands still`);
  }
  assert.ok(moving > 0, 'the views carry the velocity (the soldiers animate a walk)');
});

test('offline: leaning moves the eye along the right vector and the shot leaves from it', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  o.run(40); // weapon draw
  o.run(30, BUTTON.LEAN_RIGHT);
  const s = game.getLocalState();
  const view = game.getLocalView();
  assert.equal(s.lean, 1, 'a full lean in the open');
  assert.equal(view.lean, 1);
  const eye = getEyePos({ x: 0, y: 0, z: 0 }, s);
  assert.ok(Math.abs(view.x - eye.x) < 1e-9 && Math.abs(view.z - eye.z) < 1e-9, `the camera eye is the sim's leaned eye: (${view.x}, ${view.z}) vs (${eye.x}, ${eye.z})`);
  assert.ok(Math.abs(view.y - s.y - (MOVE.EYE_STAND - MOVE.LEAN_DROP)) < 1e-9, `standing still, the eye height is EYE_STAND - LEAN_DROP: ${view.y - s.y}`);
  assert.ok(Math.hypot(view.x - s.x, view.z - s.z) > 0.37, 'it is off to the side');
  o.run(1, BUTTON.LEAN_RIGHT | BUTTON.FIRE);
  const fire = h.last(EV.LOCAL_FIRE);
  assert.ok(fire, 'it fired');
  assert.ok(Math.abs(fire.ox - view.x) < 1e-6 && Math.abs(fire.oz - view.z) < 1e-6, `the shot leaves from the leaned eye: (${fire.ox}, ${fire.oz}) vs (${view.x}, ${view.z})`);
});

test('offline: dummies take damage, die, respawn; teammates and the protected are safe', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const [enemy, friend] = game.getRemotePlayers();
  o.run(40); // weapon draw
  o.face(enemy);
  assert.deepEqual([game.getCrosshairTarget()?.id, game.getCrosshairTarget()?.enemy], [enemy.id, true]);
  o.run(25, BUTTON.ADS);
  // One aimed round: a hit, no kill.
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(3, BUTTON.ADS);
  assert.equal(h.count(EV.LOCAL_FIRE), 1);
  const hit = h.last(EV.HIT);
  assert.deepEqual([hit.victimId, hit.attackerId, hit.attackerLocal, hit.cause, hit.fatal], [enemy.id, 1, true, 'kr7', false]);
  assert.equal(hit.damage, WEAPONS.kr7.dmgNear);
  assert.equal(enemy.health, 100 - WEAPONS.kr7.dmgNear);
  assert.equal(h.last(EV.HIT_DEALT).victimId, enemy.id);
  assert.equal(h.log.find((e) => e.name === EV.LOCAL_FIRE).payload.pellets[0].hit, HIT_KIND.PLAYER, 'the tracer was clipped on the dummy');
  // Keep firing: it dies. The view is dead before PLAYER_DIED is announced.
  let aliveAtDied = null;
  h.events.on(EV.PLAYER_DIED, (p) => {
    aliveAtDied = game.getRemotePlayer(p.playerId).alive;
  });
  for (let i = 0; i < 80 && enemy.alive; i++) o.run(1, BUTTON.ADS | BUTTON.FIRE);
  assert.equal(enemy.alive, false);
  assert.equal(aliveAtDied, false);
  assert.equal(enemy.flags & PFLAG.ALIVE, 0);
  const kill = h.last(EV.KILL);
  assert.deepEqual([kill.killerId, kill.victimId, kill.killerRelation, kill.victimRelation, kill.cause], [1, enemy.id, 'self', 'hostile', 'kr7']);
  assert.ok((kill.medals & MEDAL.FIRST_BLOOD) !== 0);
  assert.ok(h.last(EV.SCORE_POPUP).points >= 100);
  assert.ok(h.count(EV.MEDAL) >= 1);
  assert.equal(game.getScore(1).kills, 1);
  assert.equal(game.getScore(enemy.id).deaths, 1);
  assert.deepEqual(game.getTeamScores(), [1, 0]);
  assert.equal(h.last(EV.SCORE_CHANGED).teamScores[0], 1);
  assert.equal(game.getCrosshairTarget(), null, 'a corpse is no crosshair target');
  // It comes back after RESPAWN_DELAY, protected for a moment.
  const spawnsBefore = h.count(EV.PLAYER_SPAWNED);
  o.run(Math.round(RESPAWN_DELAY * 60) - 10);
  assert.equal(enemy.alive, false);
  o.run(20);
  assert.equal(enemy.alive, true);
  assert.equal(enemy.health, 100);
  assert.equal(h.count(EV.PLAYER_SPAWNED), spawnsBefore + 1);
  assert.ok((enemy.flags & PFLAG.SPAWN_PROT) !== 0);
  o.run(60); // reload time for the emptied magazine is irrelevant: fire what is chambered
  const hits = h.count(EV.HIT);
  o.run(Math.round(SPAWN_PROTECTION * 60));
  assert.equal(enemy.flags & PFLAG.SPAWN_PROT, 0, 'spawn protection runs out');
  // A teammate cannot be shot.
  o.face(friend);
  o.run(30, BUTTON.ADS);
  o.run(30, BUTTON.ADS | BUTTON.FIRE);
  assert.equal(friend.health, 100);
  assert.equal(h.count(EV.HIT), hits);
  assert.equal(h.errors.length, 0);
});

test('offline: the crosshair finds no enemy behind a sight blocker, only the part of him that shows', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const [enemy] = game.getRemotePlayers();
  o.run(40);
  o.face(enemy);
  assert.equal(game.getCrosshairTarget()?.id, enemy.id, 'in the open the chest is a target');
  // A cloth screen halfway between, 1.0 to 2.2 m up: a sight blocker, nothing a bullet stops at.
  const view = game.getLocalView();
  const mx = (view.x + enemy.x) / 2;
  const screen = { min: [mx - 0.05, enemy.y + 1.0, enemy.z - 1], max: [mx + 0.05, enemy.y + 2.2, enemy.z + 1], prop: -1, solid: -1 };
  const screened = createWorld({ ...mapDef, sightBlockers: [...mapDef.sightBlockers, screen] });
  assert.equal(screened.lineOfSight(view.x, view.y, view.z, enemy.x, enemy.y + 1.25, enemy.z), true, 'a bullet would get there');
  h.ctx.world = screened;
  o.run(1);
  assert.equal(game.getCrosshairTarget(), null, 'the chest is behind the screen: no red crosshair, no name');
  o.face(enemy, 4, 0.3);
  assert.equal(game.getCrosshairTarget()?.id, enemy.id, 'the legs under the screen are');
  h.ctx.world = world;
});

test('offline: the crosshair finds no enemy behind a wall or inside a smoke cloud (so no red crosshair and no enemy name tag)', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const [enemy] = game.getRemotePlayers();
  o.run(40);
  o.face(enemy, 6);
  assert.equal(game.getCrosshairTarget()?.id, enemy.id, 'in the open: a target');
  // A wall halfway, solid as the map's own walls are (bullets stop at it).
  const view = game.getLocalView();
  const mx = (view.x + enemy.x) / 2;
  const proto = mapDef.solids.find((s) => s.flags === 0 && s.prop < 0);
  const wall = { ...proto, kind: 'wall', min: [mx - 0.1, enemy.y, enemy.z - 1.5], max: [mx + 0.1, enemy.y + 3, enemy.z + 1.5] };
  const walled = createWorld({ ...mapDef, solids: [...mapDef.solids, wall] });
  assert.equal(walled.lineOfSight(view.x, view.y + 1.62, view.z, enemy.x, enemy.y + 1.25, enemy.z), false, 'the wall stops sight and bullets');
  h.ctx.world = walled;
  o.run(1);
  assert.equal(game.getCrosshairTarget(), null, 'behind the wall: no target');
  h.ctx.world = world;
  o.run(1);
  assert.equal(game.getCrosshairTarget()?.id, enemy.id, 'the wall gone: a target again');
  // A smoke cloud at full size between them (the same test the server's bots use, 5.7).
  const smokes = game.getSmokes();
  const now = h.ctx.debug.frame.now;
  smokes.push({ id: 99, x: mx, y: enemy.y + 1.3, z: enemy.z, radius: EQUIPMENT.smoke.radius, until: now + EQUIPMENT.smoke.duration * 500 });
  o.run(1);
  assert.equal(game.getCrosshairTarget(), null, 'inside the cloud\'s line: no target');
  smokes.length = 0;
  o.run(1);
  assert.equal(game.getCrosshairTarget()?.id, enemy.id, 'the cloud gone: a target again');
});

test('offline: wounds regenerate; the knife kills in one strike', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const enemy = game.getRemotePlayers()[0];
  o.run(40);
  o.face(enemy);
  o.run(25, BUTTON.ADS);
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(5);
  assert.ok(enemy.health < 100);
  o.run(Math.round(REGEN_DELAY * 60) + 90);
  assert.equal(enemy.health, 100, 'health regenerates after REGEN_DELAY');
  o.face(enemy, 1.2);
  o.run(1, BUTTON.MELEE);
  o.run(20);
  const melee = h.last(EV.MELEE);
  assert.deepEqual([melee.local, melee.hit, melee.victimId], [true, HIT_KIND.PLAYER, enemy.id]);
  assert.equal(enemy.alive, false);
  assert.equal(h.last(EV.KILL).cause, 'knife');
  // The strike's own guess (what the audio plays at once) names what the answer names.
  const guessOf = () => h.last(EV.LOCAL_MELEE);
  assert.deepEqual([guessOf().stage, guessOf().hit, guessOf().surface], ['strike', melee.hit, melee.surface]);
  // A swing at nothing reports a miss; at a wall, the surface.
  game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 0);
  o.run(60);
  o.run(1, BUTTON.MELEE);
  o.run(20);
  assert.ok([HIT_KIND.NONE, HIT_KIND.WORLD].includes(h.last(EV.MELEE).hit));
  assert.equal(h.last(EV.MELEE).victimId, 0);
  assert.equal(h.last(EV.MELEE).kill, false);
  assert.deepEqual([guessOf().hit, guessOf().surface], [h.last(EV.MELEE).hit, h.last(EV.MELEE).surface]);
  // Into a wall: the guess and the answer name the same surface, so the answer adds no second hit.
  // The nearest wall straight out from the open spot, at eye height; stand 1.2 m from it, facing it.
  const rh = createRayHit();
  let wall = null;
  for (let i = 0; i < 16; i++) {
    const yaw = (i * Math.PI) / 8;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    if (world.raycast(OPEN.x, OPEN.y + 1.62, OPEN.z, dx, 0, dz, 60, RAY.BULLET, rh) && rh.t > 2 && (!wall || rh.t < wall.t)) {
      wall = { t: rh.t, yaw, x: OPEN.x + dx * (rh.t - 1.2), z: OPEN.z + dz * (rh.t - 1.2) };
    }
  }
  assert.ok(wall, 'a wall in sight of the open spot');
  game.teleport(wall.x, OPEN.y, wall.z, wall.yaw, 0);
  o.run(60);
  o.run(1, BUTTON.MELEE);
  o.run(20);
  const wallHit = h.last(EV.MELEE);
  assert.equal(wallHit.hit, HIT_KIND.WORLD, 'the wall is met');
  assert.ok(wallHit.surface.length > 0);
  assert.deepEqual([guessOf().stage, guessOf().hit, guessOf().surface], ['strike', HIT_KIND.WORLD, wallHit.surface]);
});

test('offline: the knife slashes for 55 and stabs for 150; a slash in the back kills', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const [front, back] = game.getRemotePlayers().filter((d) => d.enemy);
  assert.ok(front && back, 'two enemy dummies');
  o.run(40);
  const hipFov = game.getLocalView().fov;
  h.input.slot = KNIFE_SLOT;
  o.run(40);
  assert.equal(game.getLocalState().slot, KNIFE_SLOT, 'the knife is out');
  assert.equal(game.getLocalView().weaponId, 'knife', 'the local view names what is in the hands');
  assert.equal(game.getLocalView().fov, hipFov, 'no zoom');
  assert.equal(game.getScopeOverlay(), 0);
  /** Stand 1.2 m from `target`, which faces `turn` off the local facing (PI: face to face), swing once, wait out the cooldown. */
  const swing = (target, turn, button) => {
    o.face(target, 1.2);
    target.yaw = game.getLocalState().yaw + turn;
    const before = h.names().length;
    o.run(1, button);
    o.run(70);
    assert.equal(h.names().slice(before).filter((n) => n === EV.MELEE).length, 1, 'one strike');
    return h.last(EV.MELEE);
  };
  let m = swing(front, Math.PI, BUTTON.FIRE);
  assert.deepEqual([m.local, m.hit, m.victimId, m.kill], [true, HIT_KIND.PLAYER, front.id, false]);
  assert.equal(h.last(EV.HIT_DEALT).damage, 55, 'a slash from the front');
  assert.equal(front.health, 45);
  m = swing(front, Math.PI, BUTTON.ADS);
  assert.deepEqual([m.hit, m.victimId, m.kill], [HIT_KIND.PLAYER, front.id, true]);
  assert.equal(h.last(EV.HIT_DEALT).damage, 150, 'the stab');
  assert.equal(front.alive, false);
  m = swing(back, 0, BUTTON.FIRE);
  assert.deepEqual([m.hit, m.victimId, m.kill], [HIT_KIND.PLAYER, back.id, true]);
  assert.equal(h.last(EV.HIT_DEALT).damage, 150, 'a slash in the back kills');
  assert.equal(back.alive, false);
  // Holding the ADS button with the knife is a stab, never a zoom.
  o.run(30, BUTTON.ADS);
  assert.equal(game.getLocalView().fov, hipFov, 'the knife has no sights');
  assert.equal(game.getLocalView().weaponId, 'knife');
});

test('offline: FIRE held with the knife slashes again each time the cooldown ends; ADS held stabs once; a shoulder point-blank is a hit', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const enemy = game.getRemotePlayers().find((d) => d.enemy);
  o.run(40);
  h.input.slot = KNIFE_SLOT;
  o.run(40);
  assert.equal(game.getLocalState().slot, KNIFE_SLOT, 'the knife is out');
  const SL = meleeParams(MELEE_KIND.SLASH);
  const gap = Math.round(SL.cooldown / DT);
  /** Hold `button` for `frames` frames at nothing (the sky), then let go: how many strikes came of it, and whether the last one missed. */
  const holdAtSky = (button, frames) => {
    game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 1.0);
    o.run(70);
    const before = h.names().length;
    o.run(frames, button);
    o.run(70);
    const names = h.names().slice(before);
    return { strikes: names.filter((n) => n === EV.MELEE).length, misses: h.last(EV.MELEE).hit === HIT_KIND.NONE };
  };
  const hold = Math.round(2 / DT);
  const held = holdAtSky(BUTTON.FIRE, hold);
  assert.equal(held.strikes, 1 + Math.floor((hold - 1) / gap), `2 s of FIRE held: a slash every ${SL.cooldown} s`);
  assert.ok(held.misses);
  assert.equal(holdAtSky(BUTTON.ADS, hold).strikes, 1, '2 s of ADS held: one stab');
  // Point-blank, the crosshair on the shoulder (the aim 0.25 m from the axis of a body 0.4 m away):
  // the stab, the narrowest cone, still lands.
  const side = enemy.x > 0 ? -1 : 1;
  const off = Math.asin(0.25 / 0.4);
  game.teleport(enemy.x + side * 0.4, enemy.y, enemy.z, side * (Math.PI / 2) + off, 0);
  enemy.yaw = side * (Math.PI / 2) + Math.PI;
  o.run(2);
  const before = h.names().length;
  o.run(1, BUTTON.ADS);
  o.run(70);
  assert.equal(h.names().slice(before).filter((n) => n === EV.MELEE).length, 1);
  const m = h.last(EV.MELEE);
  assert.deepEqual([m.hit, m.victimId, m.kind], [HIT_KIND.PLAYER, enemy.id, MELEE_KIND.STAB], 'the shoulder is a hit');
  assert.equal(h.errors.length, 0);
});

test('offline, the Old knife (Training K): a knife hit kicks the camera toward the slash; a miss only nudges it', { skip: needSim }, async () => {
  const o = await offline();
  setKnifeStyle(KNIFE_OLD);
  const { game, h } = o;
  const enemy = game.getRemotePlayers().find((d) => d.enemy);
  o.run(40);
  h.input.slot = KNIFE_SLOT;
  o.run(40);
  /** Swing once; the most the camera's pitch and yaw leave the aim over the next half second (degrees). */
  const kickOf = (button) => {
    const before = h.names().length;
    o.run(1, button);
    let pitch = 0;
    let yaw = 0;
    for (let i = 0; i < 30; i++) {
      o.run(1);
      const cam = o.exec('game.cam');
      const v = game.getLocalView();
      pitch = Math.max(pitch, ((cam.pitch - v.pitch) * 180) / Math.PI);
      const y = ((cam.yaw - v.yaw) * 180) / Math.PI;
      if (Math.abs(y) > Math.abs(yaw)) yaw = y;
    }
    o.run(40);
    assert.equal(h.names().slice(before).filter((n) => n === EV.MELEE).length, 1, 'one strike');
    return { pitch, yaw, hit: h.last(EV.MELEE).hit };
  };
  o.face(enemy, 1.2);
  const slash = kickOf(BUTTON.FIRE);
  assert.equal(slash.hit, HIT_KIND.PLAYER);
  assert.ok(slash.pitch > 1 && slash.pitch < 1.3, `a slash that lands kicks the view up ${slash.pitch.toFixed(2)} deg`);
  // the kick (0.6) and the swing's own nudge (0.18), together
  assert.ok(slash.yaw > 0.6 && slash.yaw < 0.9, `and to the left with the blade, ${slash.yaw.toFixed(2)} deg`);
  // At the sky: nothing in reach.
  game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 1.0);
  o.run(60);
  const miss = kickOf(BUTTON.FIRE);
  assert.equal(miss.hit, HIT_KIND.NONE, 'nothing in reach');
  // A miss: only the swing's nudge, mostly roll (a hair of yaw with the blade, no pitch).
  assert.ok(Math.abs(miss.pitch) < 0.05 && miss.yaw > 0.1 && miss.yaw < 0.25, `a miss only nudges the view (${miss.pitch.toFixed(3)}, ${miss.yaw.toFixed(3)})`);
  assert.equal(h.errors.length, 0);
  setKnifeStyle(KNIFE_NEW);
});

test('offline, the New knife: a hit kicks nothing; a slash only turns the head a little with its arc, hit or miss, never in pitch', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const enemy = game.getRemotePlayers().find((d) => d.enemy);
  o.run(40);
  h.input.slot = KNIFE_SLOT;
  o.run(40);
  const turnOf = (button) => {
    o.run(1, button);
    let pitch = 0;
    let yaw = 0;
    for (let i = 0; i < 30; i++) {
      o.run(1);
      const cam = o.exec('game.cam');
      const v = game.getLocalView();
      pitch = Math.max(pitch, Math.abs(((cam.pitch - v.pitch) * 180) / Math.PI));
      const y = ((cam.yaw - v.yaw) * 180) / Math.PI;
      if (Math.abs(y) > Math.abs(yaw)) yaw = y;
    }
    o.run(40);
    return { pitch, yaw, hit: h.last(EV.MELEE).hit };
  };
  o.face(enemy, 1.2);
  const slash = turnOf(BUTTON.FIRE);
  assert.equal(slash.hit, HIT_KIND.PLAYER);
  assert.ok(slash.pitch < 0.01, `no pitch on a hit (${slash.pitch.toFixed(3)} deg)`);
  assert.ok(slash.yaw > 0.04 && slash.yaw < 0.12, `a hair of yaw with the arc, ${slash.yaw.toFixed(3)} deg`);
  game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 1.0);
  o.run(60);
  const miss = turnOf(BUTTON.FIRE);
  assert.equal(miss.hit, HIT_KIND.NONE, 'nothing in reach');
  assert.ok(miss.pitch < 0.01 && Math.abs(miss.yaw - slash.yaw) < 0.005, `a miss turns the head as a hit does (${miss.yaw.toFixed(3)})`);
  assert.equal(h.errors.length, 0);
});

test('offline: a frag flies, bounces, explodes, hurts the thrower and kills at the feet; respawn follows', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  const enemy = game.getRemotePlayers()[0];
  o.run(40);
  // Thrown at an enemy 9 m away. Hold aims, release cooks, a second press throws (the shipped flow).
  o.face(enemy, 9, 2.6);
  o.run(1, BUTTON.LETHAL);
  o.run(1);
  o.run(1, BUTTON.LETHAL);
  let seen = 0;
  let maxCount = 0;
  h.events.on(EV.EXPLOSION, () => assert.equal(game.getProjectiles().length, 0, 'the grenade is gone before its explosion is shown'));
  for (let i = 0; i < 260; i++) {
    o.run(1);
    const list = game.getProjectiles();
    maxCount = Math.max(maxCount, list.length);
    if (list.length > 0) {
      seen += 1;
      assert.ok(list[0].id > 0 && list[0].kind === 'frag' && list[0].owner === 1);
    }
  }
  assert.ok(seen > 100 && maxCount === 1, `one grenade in flight for ${seen} frames`);
  assert.deepEqual(h.log.filter((e) => e.name === EV.LOCAL_EQUIP).map((e) => e.payload.stage), ['cook', 'windup', 'throw']);
  const thrown = h.last(EV.THROW);
  assert.deepEqual([thrown.local, thrown.kind, thrown.playerId], [true, 'frag', 1]);
  assert.ok(thrown.fuse > 2.5 && thrown.fuse <= EQUIPMENT.frag.fuse);
  assert.ok(h.count(EV.PROJECTILE_BOUNCE) >= 1, 'it bounced');
  assert.equal(h.last(EV.PROJECTILE_BOUNCE).kind, 'frag');
  const boom = h.last(EV.EXPLOSION);
  assert.deepEqual([boom.kind, boom.ownerId], ['frag', 1]);
  assert.ok(boom.distance > 2 && boom.distance < 16);
  assert.ok(enemy.health < 100 || !enemy.alive, 'the blast reached the dummy');
  const fragHit = h.log.filter((e) => e.name === EV.HIT).at(-1).payload;
  assert.equal(fragHit.cause, 'frag');
  assert.equal(game.getLocalState().lethalCount, 0);

  // Cooked to the end in the hand: self-damage, death, death camera, respawn after RESPAWN_DELAY.
  const s = await offline();
  s.run(40);
  s.game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 0);
  // Frame by frame: on the death's own frame the view is no longer first person (no viewmodel, firstrun-2).
  // Hold aims, the release cooks, and the fuse runs out in the hand from there.
  s.run(1, BUTTON.LETHAL);
  for (let i = 0; i < Math.round(EQUIPMENT.frag.fuse * 60) + 20 && s.game.getLocalView().alive; i++) s.run(1);
  assert.equal(s.game.getLocalView().alive, false, 'a frag held to the end kills its owner');
  assert.deepEqual([s.game.getCameraMode(), s.game.getLocalView().firstPerson], ['death', false], 'the death camera and no arms from frame 0');
  const damaged = s.h.last(EV.LOCAL_DAMAGED);
  assert.deepEqual([damaged.cause, damaged.attackerId, damaged.health], ['frag', 1, 0]);
  const died = s.h.last(EV.LOCAL_DIED);
  assert.deepEqual([died.killerId, died.cause], [1, 'frag']);
  assert.equal(s.h.last(EV.KILL).victimRelation, 'self');
  assert.equal(s.game.getDeathInfo().causeName, 'Frag Grenade');
  assert.ok(Math.abs(s.game.getDeathInfo().respawnAt - s.game.getServerTime() - RESPAWN_DELAY * 1000) < 400);
  assert.equal(s.game.getScore(1).deaths, 1);
  s.run(5);
  assert.equal(s.game.getCameraMode(), 'death');
  assert.equal(s.game.getLocalView().firstPerson, false);
  const spawns = s.h.count(EV.LOCAL_SPAWNED);
  s.run(Math.round(RESPAWN_DELAY * 60) + 10);
  assert.equal(s.game.getLocalView().alive, true, 'respawned');
  assert.equal(s.h.count(EV.LOCAL_SPAWNED), spawns + 1);
  assert.equal(s.game.getDeathInfo(), null);
  assert.equal(s.game.getCameraMode(), 'first');
  assert.equal(s.game.getLocalState().health, 100);
  assert.equal(s.game.getLocalState().lethalCount, 1, 'with a fresh kit');
  const sp = mapDef.spawns.alpha[1];
  assert.ok(Math.hypot(s.game.getLocalView().x - sp.x, s.game.getLocalView().z - sp.z) < 1.5, 'at the next ALPHA spawn');
  assert.equal(s.h.errors.length, 0);
});

test('offline: smoke clouds start and end, a flashbang blinds, a fall hurts', { skip: needSim }, async () => {
  const o = await offline({ dummies: 0 }, { loadout: { primary: 'kr7', secondary: 'p9', tactical: 'smoke' } });
  const { game, h } = o;
  o.run(40);
  game.teleport(OPEN.x, OPEN.y, OPEN.z, 0, 0.2);
  o.run(1, BUTTON.TACTICAL);
  o.run(Math.round(EQUIPMENT.smoke.fuse * 60) + 40);
  assert.equal(h.count(EV.SMOKE_START), 1);
  const start = h.last(EV.SMOKE_START);
  assert.equal(start.radius, EQUIPMENT.smoke.radius);
  assert.equal(game.getSmokes().length, 1);
  assert.ok(Math.abs(game.getSmokes()[0].until - game.getServerTime() - EQUIPMENT.smoke.duration * 1000) < 1500);
  o.run(Math.round(EQUIPMENT.smoke.duration * 60) + 30);
  assert.equal(h.count(EV.SMOKE_END), 1);
  assert.equal(game.getSmokes().length, 0);

  const f = await offline({ dummies: 0 });
  f.run(40);
  f.game.teleport(OPEN.x, OPEN.y, OPEN.z, -Math.PI / 2, -0.6); // thrown at the ground a few metres ahead
  f.run(1, BUTTON.TACTICAL);
  f.run(Math.round(EQUIPMENT.flash.fuse * 60) + 40);
  assert.equal(f.h.last(EV.EXPLOSION).kind, 'flash');
  const flashed = f.h.last(EV.FLASHED);
  assert.ok(flashed && flashed.intensity > 0.1 && flashed.duration > 0.5, 'thrown ahead and watched: blinded');

  // Dropped from 9 m: fall damage; from 20 m: death by falling.
  const d = await offline({ dummies: 0 });
  d.run(40);
  d.game.teleport(-12, 9, 0, 0, 0);
  d.run(120);
  const fall = d.h.last(EV.LOCAL_DAMAGED);
  assert.deepEqual([fall.cause, fall.attackerId], ['fall', 0]);
  assert.ok(d.game.getLocalState().health < 100 && d.game.getLocalView().alive);
  assert.ok(d.h.last(EV.LAND).hard);
  d.game.teleport(-12, 9.9, 0, 0, 0);
  d.exec('game.hurt', 30);
  assert.equal(d.h.last(EV.LOCAL_DAMAGED).damage, 30);
  d.exec('game.kill');
  d.run(1);
  assert.equal(d.game.getLocalView().alive, false);
  d.exec('game.respawn');
  d.run(2);
  assert.equal(d.game.getLocalView().alive, true, 'the dev respawn is immediate');
});

test('offline: the loadout applies at once to a living player; leaving returns to the menu', { skip: needSim }, async () => {
  const o = await offline();
  const { game, h } = o;
  o.run(60, BUTTON.FORWARD);
  const before = { ...game.getLocalView() };
  h.events.emit(EV.UI_SET_LOADOUT, { loadout: { primary: 'hammer', secondary: 'judge', tactical: 'smoke' } });
  o.run(2);
  assert.deepEqual(h.last(EV.LOADOUT_CHANGED), { loadout: { primary: 'hammer', secondary: 'judge', tactical: 'smoke' }, pending: false });
  assert.deepEqual(h.last(EV.LOCAL_SPAWNED).loadout, { primary: 'hammer', secondary: 'judge', tactical: 'smoke' });
  assert.equal(game.getLocalView().weaponId, 'hammer');
  assert.deepEqual(game.getLocalState().weapons, ['hammer', 'judge']);
  assert.ok(Math.hypot(game.getLocalView().x - before.x, game.getLocalView().z - before.z) < 0.3 && game.getLocalView().yaw === before.yaw, 'on the spot, same view');
  h.events.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(h.getState(), 'menu');
  o.run(2);
  assert.deepEqual([game.getRoom(), game.getMatch(), game.getRemotePlayers().length, game.getLocalView().active], [null, null, 0, false]);
});

// The three Longbow tests below are the Classic aim feel's lens (Steady's: tests/netplay-aimfeel).
test('offline: the Longbow steps 4/6/8/10× while scoped, keeps the step per weapon and through death; the knife and the sidearm take none', { skip: needSim }, async () => {
  const o = await offline({ dummies: 0 }, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' }, aimFeel: 'classic' });
  const { game, h, run } = o;
  const longbow = WEAPONS.longbow;
  run(30);
  const hip = game.getLocalView().fov;
  /** Turn by 100 counts while aiming; returns the yaw it made. */
  const look = () => {
    const before = game.getLocalView().yaw;
    h.input.dx = 100;
    run(1, BUTTON.ADS);
    return angleDiff(before, game.getLocalView().yaw);
  };
  // At the hip the scope is not up: the press is not taken and the zoom is the default.
  assert.equal(game.stepScopeZoom(-1), false);
  assert.equal(game.getScopeZoom(), 8);
  run(60, BUTTON.ADS);
  // The default step is today's 8x: the same picture (in the lens; the world stays at the hip) and the same aim speed.
  assert.ok(close(game.getLocalView().fov, hip, 1e-9), 'the world FOV stays at the hip');
  assert.ok(close(game.getLocalView().scopeFov, adsFov(hip, longbow, 1), 1e-9), 'the lens FOV at the default step');
  assert.ok(close(look(), (-0.0022 * 100) / 8, 1e-9), 'the aim speed at the default step');
  assert.equal(game.stepScopeZoom(-1), true);
  assert.equal(game.getScopeZoom(), 6);
  run(3, BUTTON.ADS);
  assert.ok(close(game.getLocalView().scopeFov, zoomedFov(hip, 6), 1e-6), 'the lens shows 6x');
  // The ends: the steps stop at 4x and 10x, and a press there is still taken.
  assert.equal(game.stepScopeZoom(-1), true);
  assert.equal(game.stepScopeZoom(-1), true);
  assert.equal(game.getScopeZoom(), 4);
  for (let i = 0; i < 4; i++) assert.equal(game.stepScopeZoom(1), true, `press ${i + 1} up`);
  assert.equal(game.getScopeZoom(), 10);
  // The aim follows the step on the next frame.
  assert.ok(close(look(), (-0.0022 * 100) / 10, 1e-9), 'the aim speed at 10x');
  // The sidearm has no steps: it reports its own zoom and takes no press.
  h.input.slot = 1;
  run(40);
  assert.equal(game.getLocalView().weaponId, 'p9');
  assert.equal(game.getScopeZoom(), WEAPONS.p9.adsZoom);
  run(60, BUTTON.ADS);
  assert.equal(game.stepScopeZoom(1), false);
  // The knife has no zoom at all, and ADS with it takes no press.
  h.input.slot = KNIFE_SLOT;
  run(40);
  assert.equal(game.getScopeZoom(), 0);
  run(30, BUTTON.ADS);
  assert.equal(game.stepScopeZoom(1), false);
  // Dead: no zoom and no press. The Longbow comes back at the step it was left on.
  h.input.slot = 0;
  o.exec('game.kill');
  run(1);
  assert.equal(game.getLocalView().alive, false);
  assert.equal(game.getScopeZoom(), 0);
  assert.equal(game.stepScopeZoom(-1), false);
  o.exec('game.respawn');
  run(40);
  assert.equal(game.getLocalView().weaponId, 'longbow');
  assert.equal(game.getScopeZoom(), 10);
  assert.equal(h.errors.length, 0);
});

test('offline: the Longbow turns at hip speed while the world is still at the hip FOV, in and out; the Warden keeps its blend', { skip: needSim }, async () => {
  /** Frames of 100-count turns while ADS rises (or falls): [adsProgress, yaw made] pairs. */
  const sweep = async (primary, down) => {
    const o = await offline({ dummies: 0 }, { loadout: { primary, secondary: 'p9', tactical: 'flash' }, aimFeel: 'classic' });
    const { game, h, run } = o;
    run(30);
    if (!down) {
      h.input.dx = 0;
    } else {
      run(60, BUTTON.ADS);
    }
    const out = [];
    for (let i = 0; i < 40; i++) {
      const before = game.getLocalView().yaw;
      h.input.dx = 100;
      run(1, down ? 0 : BUTTON.ADS);
      out.push([game.getLocalView().adsProgress, Math.abs(angleDiff(before, game.getLocalView().yaw))]);
    }
    assert.equal(h.errors.length, 0);
    return out;
  };
  const hipTurn = 0.0022 * 100;
  for (const down of [false, true]) {
    const longbow = (await sweep('longbow', down)).filter(([ads]) => ads > 0.05 && ads < SCOPE_IN_FROM - 0.05);
    assert.ok(longbow.length >= 2, `the sweep (${down ? 'out' : 'in'}) sees mid-aim frames`);
    for (const [ads, turn] of longbow) assert.ok(close(turn, hipTurn, 1e-9), `Longbow at ads ${ads.toFixed(2)} turns at hip speed (${turn})`);
    const warden = (await sweep('warden', down)).filter(([ads]) => ads > 0.2 && ads < 0.8);
    assert.ok(warden.length >= 2);
    for (const [ads, turn] of warden) assert.ok(turn < hipTurn - 1e-6, `Warden at ads ${ads.toFixed(2)} already slows with the zoom (${turn})`);
  }
});

test('offline: scoped on the Longbow the world stays at the hip and the lens carries the zoom', { skip: needSim }, async () => {
  const o = await offline({ dummies: 0 }, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' }, aimFeel: 'classic' });
  const { game, h, run } = o;
  const lenses = [];
  h.ctx.engine.setScopeLens = (amount, fov) => lenses.push([amount, fov]);
  run(30);
  const hip = game.getLocalView().fov;
  assert.deepEqual(lenses, [], 'no lens at the hip');
  run(60, BUTTON.ADS);
  const view = game.getLocalView();
  assert.ok(close(view.fov, hip, 1e-6), `the world stays at the hip (${view.fov} vs ${hip})`);
  assert.ok(close(view.scopeFov, zoomedFov(hip, 8), 1e-6), 'the lens shows 8x');
  assert.deepEqual(lenses[lenses.length - 1], [1, view.scopeFov], 'and the rig armed it this frame, fully up');
  assert.equal(game.getScopeOverlay(), 1, 'the scope picture is up');
  // The free camera arms no lens, so the HUD must not draw the scope over it either.
  game.setFreeCamera({ x: 0, y: 3, z: 0, yaw: 0, pitch: 0 });
  run(2, BUTTON.ADS);
  assert.equal(game.getScopeOverlay(), 0, 'no scope overlay in the free camera');

  // A gun without an overlay zooms the world itself, as before, and arms no lens.
  const w = await offline({ dummies: 0 }, { loadout: { primary: 'warden', secondary: 'p9', tactical: 'flash' } });
  let wardenLenses = 0;
  w.h.ctx.engine.setScopeLens = () => (wardenLenses += 1);
  w.run(30);
  const wHip = w.game.getLocalView().fov;
  w.run(60, BUTTON.ADS);
  const wView = w.game.getLocalView();
  assert.ok(close(wView.fov, zoomedFov(wHip, 3), 1e-6), `the Warden's world zooms 3x (${wView.fov})`);
  assert.equal(wView.scopeFov, wView.fov);
  assert.equal(wardenLenses, 0);
  assert.equal(h.errors.length + w.h.errors.length, 0);
});

test('offline: the respawn is held while the board is up after a death, released at its close or at RESPAWN_HOLD_MAX', { skip: needSim }, async () => {
  const { RESPAWN_HOLD_MAX } = await import('../shared/constants.js');
  const o = await offline();
  const board = (up) => o.h.events.emit(EV.UI_PANEL_CHANGED, { panel: up ? 'loadout' : null, blocking: up });
  const alive = () => o.game.getLocalView().alive;
  o.exec('game.kill');
  o.run(2);
  assert.equal(alive(), false);
  board(true);
  o.run(Math.round((RESPAWN_DELAY + 1) * 60));
  assert.equal(alive(), false, 'held past the normal respawn');
  board(false);
  o.run(3);
  assert.equal(alive(), true, 'released: at once');
  o.run(150);
  o.exec('game.kill');
  o.run(2);
  board(true);
  o.run(Math.round((RESPAWN_HOLD_MAX - 0.5) * 60));
  assert.equal(alive(), false);
  o.run(60);
  assert.equal(alive(), true, 'the cap');
});
