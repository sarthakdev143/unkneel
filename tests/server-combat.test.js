// Combat resolution against a real CollisionWorld: lag compensation for shots
// and melee, pellets, spawn protection and grenades. Shots are fabricated
// ShotActions handed to resolveShot. Kill bookkeeping is in server-scoring.test.js.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { resolveShot, resolveMelee, spawnProjectile } from '../server/combat.js';
import { History } from '../server/history.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, ZONE, HIT_KIND, MEDAL, SCORE, RAY, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX, TICK_MS, BUTTON, DOWNED_BLEED_MS } from '../shared/constants.js';
import { WEAPONS, EQUIPMENT, MELEE, CAUSE_IDS, equipmentIndex } from '../shared/weapons.js';
import { computeDamage } from '../shared/ballistics.js';
import { eyeHeight, chestHeight, headHeight, zoneCenter } from '../shared/pose.js';
import { createBotApi } from '../server/botApi.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
/** Bots that do exactly what the test writes into `inputs.get(id)`. */
const BOT_STUB = {
  BOT_NAMES: ['Marlow', 'Quill', 'Tessa', 'Brandt', 'Okoro', 'Vance', 'Sable', 'Harrow'],
  inputs: new Map(),
  prepareBots() {},
  createBotBrain(api, id) {
    const out = { buttons: 0, yaw: 0, pitch: 0, slot: 0 };
    BOT_STUB.inputs.set(id, out);
    return { think: () => out, onEvent() {}, dispose() {} };
  },
};

/** A live match with spawn protection run out. */
function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/**
 * An open, level lane on the map: a start point and a unit direction along
 * which `length` metres are free of solids at every body height.
 */
function findLane(match, length) {
  const w = match.world;
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 0.5) {
        const x = sp.x + dx * d;
        const z = sp.z + dz * d;
        ok = free(x, sp.y, z) && free(x - dz * 1.2, sp.y, z + dx * 1.2) && free(x + dz * 1.2, sp.y, z - dx * 1.2);
        for (const hgt of [0.2, 1.0, 1.7]) ok = ok && w.lineOfSight(sp.x, sp.y + 1.62, sp.z, x, sp.y + hgt, z, RAY.ALL);
      }
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error(`no open lane of ${length} m on ${match.mapDef.id}`);
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}

/** A ShotAction from `shooter`'s eye straight at a point. */
function shotAt(shooter, tx, ty, tz, weapon = 'kr7', seq = 1) {
  const s = shooter.state;
  const ox = s.x;
  const oy = s.y + eyeHeight(s.crouchT);
  const oz = s.z;
  const def = WEAPONS[weapon];
  return {
    weapon, weaponIndex: def.index, seq, seed: 12345 + seq, ox, oy, oz,
    yaw: yawFromDir(tx - ox, tz - oz), pitch: pitchFromDir(tx - ox, ty - oy, tz - oz), spread: 0, pellets: def.pellets || 1, burstIndex: 0, subTick: 0,
  };
}

/** Events emitted while `fn` runs. */
function capture(match, fn) {
  const start = match.events.length;
  fn();
  return match.events.slice(start);
}

test('History: interpolates between ticks, clamps to its range and knows who was there', () => {
  const hist = new History();
  const out = { x: 0, y: 0, z: 0, crouchT: 0, alive: false };
  assert.equal(hist.sample(1, 100, out), false, 'empty history');
  const players = new Map([[1, { hasEntity: true, state: { id: 1, x: 0, y: 0, z: 0, crouchT: 0, alive: true } }], [2, { hasEntity: false, state: { id: 2 } }]]);
  for (let i = 0; i < 10; i++) {
    players.get(1).state.x = i;
    players.get(1).state.crouchT = i / 10;
    hist.record(1000 + i * 10, players);
  }
  assert.ok(hist.sample(1, 1045, out));
  assert.ok(Math.abs(out.x - 4.5) < 1e-9 && Math.abs(out.crouchT - 0.45) < 1e-9, `halfway between two ticks (x ${out.x})`);
  assert.equal(out.alive, true);
  hist.sample(1, 1030, out);
  assert.equal(out.x, 3, 'exactly on a tick');
  hist.sample(1, 5000, out);
  assert.equal(out.x, 9, 'the future clamps to the newest tick');
  hist.sample(1, 0, out);
  assert.equal(out.x, 0, 'the distant past clamps to the oldest tick');
  assert.equal(hist.sample(2, 1040, out), false, 'a player without a body is not recorded');
  assert.equal(hist.sample(7, 1040, out), false);
  // The ring keeps one second: older ticks are overwritten.
  for (let i = 10; i < 200; i++) {
    players.get(1).state.x = i;
    hist.record(1000 + i * 10, players);
  }
  hist.sample(1, 0, out);
  assert.ok(out.x > 100, `the oldest pose is about a second old (x ${out.x})`);
  players.get(1).state.alive = false;
  hist.record(3000, players);
  hist.sample(1, 2995, out);
  assert.equal(out.alive, false, 'dead in either neighbouring tick = not alive');

  // The facing too (the knife's back-stab reads it), the short way round the +-pi seam.
  const turner = new History();
  const body = { id: 1, x: 0, y: 0, z: 0, crouchT: 0, alive: true, yaw: 3.0 };
  const one = new Map([[1, { hasEntity: true, state: body }]]);
  turner.record(1000, one);
  body.yaw = -3.0;
  turner.record(1010, one);
  turner.sample(1, 1005, out);
  assert.ok(Math.abs(Math.abs(out.yaw) - Math.PI) < 1e-9, `halfway from 3.0 to -3.0 is pi, not 0 (${out.yaw})`);
  turner.sample(1, 1000, out);
  assert.equal(out.yaw, 3.0);
  turner.sample(1, 2000, out);
  assert.equal(out.yaw, -3.0, 'clamped to the newest tick');

  // The lean too (rewound shots see the leaned body), interpolated like crouchT.
  const leaner = new History();
  const lb = { id: 1, x: 0, y: 0, z: 0, crouchT: 0, alive: true, yaw: 0, lean: 1 };
  const lm = new Map([[1, { hasEntity: true, state: lb }]]);
  leaner.record(1000, lm);
  lb.lean = 0;
  leaner.record(1010, lm);
  leaner.sample(1, 1005, out);
  assert.ok(Math.abs(out.lean - 0.5) < 1e-12, `halfway from lean 1 to 0 (${out.lean})`);
  leaner.sample(1, 1000, out);
  assert.equal(out.lean, 1);
});

test('lag compensation: a rewound leaned target is hit at its leaned head, and only there', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const shooter = h.player(a);
  const target = h.player(b);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  // The target stands 8 m down the lane facing the shooter, leaned right at t0+100 and upright at t0+300.
  const tx = lane.x + lane.dx * 8;
  const tz = lane.z + lane.dz * 8;
  const yaw = yawFromDir(-lane.dx, -lane.dz);
  const t0 = match.time;
  place(target, tx, lane.y, tz);
  target.state.yaw = yaw;
  target.state.lean = 1;
  match.history.record(t0 + 100, match.players);
  target.state.lean = 0;
  match.history.record(t0 + 300, match.players);
  match.time = t0 + 300;
  const leanedHead = zoneCenter({ x: 0, y: 0, z: 0 }, tx, lane.y, tz, 0, ZONE.HEAD, yaw, 1);
  const aim = shotAt(shooter, leanedHead.x, leanedHead.y, leanedHead.z);

  const upright = capture(match, () => resolveShot(match, shooter, aim, t0 + 300));
  assert.deepEqual(upright.map((e) => e.type), ['fire'], 'the head is no longer there');
  const rewound = capture(match, () => resolveShot(match, shooter, aim, t0 + 100));
  assert.deepEqual(rewound.map((e) => e.type), ['fire', 'hit'], 'rewound to the lean: a hit');
  assert.equal(rewound[1].zone, ZONE.HEAD, 'at the leaned head');
  assert.equal(rewound[1].victim, target.id);
  // Where the head would be without the lean is not the head.
  target.state.health = HEALTH_MAX;
  const axisHead = zoneCenter({ x: 0, y: 0, z: 0 }, tx, lane.y, tz, 0, ZONE.HEAD, yaw, 0);
  const missed = capture(match, () => resolveShot(match, shooter, shotAt(shooter, axisHead.x, axisHead.y, axisHead.z, 'kr7', 2), t0 + 100));
  assert.ok(!missed.some((e) => e.type === 'hit' && e.zone === ZONE.HEAD), 'no head hit where the unleaned head would be');
});

test('bot api: a player view carries lean', () => {
  const h = live({ humans: 2 });
  const p = h.player(h.clients[0]);
  p.state.lean = -0.625;
  const view = createBotApi(h.match).players().find((v) => v.id === p.id);
  assert.equal(view.lean, -0.625);
});

test('lag compensation: a shot hits where the target was at the rewind time', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const shooter = h.player(a);
  const target = h.player(b);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  // The target stood 8 m down the lane and has since side-stepped a metre.
  const wasX = lane.x + lane.dx * 8;
  const wasZ = lane.z + lane.dz * 8;
  const t0 = match.time;
  place(target, wasX, lane.y, wasZ);
  match.history.record(t0 + 100, match.players);
  place(target, wasX - lane.dz * 1.1, lane.y, wasZ + lane.dx * 1.1);
  match.history.record(t0 + 300, match.players);
  match.time = t0 + 300;
  const aim = shotAt(shooter, wasX, lane.y + chestHeight(0), wasZ);

  const now = capture(match, () => resolveShot(match, shooter, aim, t0 + 300));
  assert.deepEqual(now.map((e) => e.type), ['fire'], 'aimed at the old spot without rewind: a miss');
  assert.notEqual(now[0].ends[3], HIT_KIND.PLAYER);
  assert.equal(target.state.health, HEALTH_MAX);

  const rewound = capture(match, () => resolveShot(match, shooter, aim, t0 + 100));
  assert.deepEqual(rewound.map((e) => e.type), ['fire', 'hit'], 'fire is emitted first, then the hit');
  const [fire, hit] = rewound;
  assert.equal(fire.id, shooter.id);
  assert.equal(fire.w, WEAPONS.kr7.index);
  assert.equal(fire.ends.length, 4);
  assert.equal(fire.ends[3], HIT_KIND.PLAYER);
  assert.equal(hit.victim, target.id);
  assert.equal(hit.attacker, shooter.id);
  assert.equal(hit.zone, ZONE.TORSO);
  assert.equal(hit.dmg, Math.round(computeDamage(WEAPONS.kr7, 8, ZONE.TORSO, 1)));
  assert.equal(hit.hp, HEALTH_MAX - hit.dmg);
  assert.equal(CAUSE_IDS[hit.cause], 'kr7');
  assert.ok(Math.abs(hit.x - wasX) < 0.4 && Math.abs(hit.z - wasZ) < 0.4, 'the hit point is on the rewound body');
  assert.ok(Math.abs(hit.sy - (lane.y + eyeHeight(0))) < 1e-6, 'the source is the shooter\'s eye');

  // Halfway between the two recorded ticks the target is halfway through the side-step.
  const midX = wasX - lane.dz * 0.55;
  const midZ = wasZ + lane.dx * 0.55;
  const mid = capture(match, () => resolveShot(match, shooter, shotAt(shooter, midX, lane.y + chestHeight(0), midZ), t0 + 200));
  assert.ok(mid.some((e) => e.type === 'hit'), 'poses are interpolated between ticks');
});

test('a head shot is a head shot, pellets add up, teammates and protected players are passed through', () => {
  const h = live({ humans: 4 });
  const [a, b, c, d] = h.clients; // teams: a ALPHA, b BRAVO, c ALPHA, d BRAVO
  const match = h.match;
  const shooter = h.player(a);
  const target = h.player(b);
  const mate = h.player(c);
  const other = h.player(d);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  place(target, lane.x + lane.dx * 6, lane.y, lane.z + lane.dz * 6);
  place(mate, lane.x + lane.dx * 3, lane.y, lane.z + lane.dz * 3); // a friend standing in the line of fire
  place(other, lane.x + lane.dx * 4.5, lane.y, lane.z + lane.dz * 4.5); // a protected enemy in it too
  other.state.spawnProt = 1;
  match.history.record(match.time, match.players);

  const head = shotAt(shooter, target.state.x, lane.y + headHeight(0), target.state.z, 'longbow');
  const events = capture(match, () => resolveShot(match, shooter, head, match.time));
  assert.deepEqual(events.map((e) => e.type), ['fire', 'hit', 'ammo', 'kill']);
  assert.equal(events[1].victim, target.id, 'the bullet passed the friend and the protected enemy');
  assert.equal(events[1].zone, ZONE.HEAD);
  assert.equal(events[1].fatal, true);
  const kill = events.find((e) => e.type === 'kill');
  assert.equal(kill.headshot, true);
  assert.ok((kill.medals & MEDAL.HEADSHOT) !== 0 && (kill.medals & MEDAL.FIRST_BLOOD) !== 0);
  assert.equal(kill.score, SCORE.KILL + SCORE.HEADSHOT);
  assert.ok(Math.abs(kill.dist - 6) < 0.01);
  assert.ok(Math.abs(kill.dx - lane.dx) < 0.05 && Math.abs(kill.dz - lane.dz) < 0.05, 'the body is thrown away from the shooter');
  assert.equal(mate.state.health, HEALTH_MAX);
  assert.equal(other.state.health, HEALTH_MAX);
  assert.equal(target.state.alive, false);

  // Shotgun at 3 m: one fire event with an end per pellet, one summed hit.
  other.state.spawnProt = 0;
  place(other, lane.x + lane.dx * 3, lane.y, lane.z + lane.dz * 3);
  match.time += 100;
  match.history.record(match.time, match.players);
  const blast = shotAt(shooter, other.state.x, lane.y + chestHeight(0), other.state.z, 'hammer', 2);
  blast.spread = 0.02;
  const pellets = capture(match, () => resolveShot(match, shooter, blast, match.time));
  const fire = pellets[0];
  assert.equal(fire.ends.length, WEAPONS.hammer.pellets * 4);
  const hits = pellets.filter((e) => e.type === 'hit');
  assert.equal(hits.length, 1, 'one hit for the whole shell');
  let onTarget = 0;
  for (let i = 3; i < fire.ends.length; i += 4) if (fire.ends[i] === HIT_KIND.PLAYER) onTarget++;
  assert.equal(onTarget, WEAPONS.hammer.pellets, 'a tight pattern at 3 m lands every pellet');
  assert.ok(hits[0].dmg >= Math.round(WEAPONS.hammer.dmgNear * WEAPONS.hammer.limbMult * onTarget) - 1, `the pellets add up (${hits[0].dmg})`);
});

test('melee uses the same rewind: the knife hits who was in reach when the attacker struck', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const attacker = h.player(a);
  const target = h.player(b);
  const lane = findLane(match, 9);
  place(attacker, lane.x, lane.y, lane.z);
  attacker.state.yaw = yawFromDir(lane.dx, lane.dz);
  attacker.state.pitch = 0;
  const t0 = match.time;
  place(target, lane.x + lane.dx * 1.3, lane.y, lane.z + lane.dz * 1.3);
  match.history.record(t0 + 100, match.players);
  place(target, lane.x + lane.dx * 6, lane.y, lane.z + lane.dz * 6);
  match.history.record(t0 + 300, match.players);
  match.time = t0 + 300;

  const late = capture(match, () => resolveMelee(match, attacker, t0 + 300));
  assert.equal(late.length, 1);
  assert.equal(late[0].type, 'melee');
  assert.equal(late[0].hit, HIT_KIND.NONE, 'nobody in reach now');
  assert.equal(late[0].victim, 0);
  assert.ok(Math.abs(Math.hypot(late[0].x - lane.x, late[0].z - lane.z) - MELEE.reach) < 0.05, 'a miss ends at the reach');

  // The quick melee is a two-hit poke now (CRITIQUE 8.2): a wounded target so the strike still kills.
  target.state.health = 40;
  const hit = capture(match, () => resolveMelee(match, attacker, t0 + 100));
  assert.deepEqual(hit.map((e) => e.type), ['melee', 'hit', 'ammo', 'kill']);
  assert.equal(hit[0].hit, HIT_KIND.PLAYER);
  assert.equal(hit[0].victim, target.id);
  assert.equal(CAUSE_IDS[hit[1].cause], 'knife');
  assert.equal(hit[1].dmg, MELEE.damage);
  assert.equal(target.state.alive, false);

  // Outside the cone: looking away from a target in reach.
  target.state.alive = true;
  target.state.health = HEALTH_MAX;
  place(target, lane.x + lane.dx * 1.3, lane.y, lane.z + lane.dz * 1.3);
  match.time += 100;
  match.history.record(match.time, match.players);
  attacker.state.yaw = yawFromDir(-lane.dx, -lane.dz);
  const away = capture(match, () => resolveMelee(match, attacker, match.time));
  assert.ok(!away.some((e) => e.type === 'hit'));
});

/** Drop a grenade with a burnt fuse at a point: it goes off on the next projectile step. */
function detonate(h, thrower, kind, x, y, z) {
  spawnProjectile(h.match, thrower, { kind, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, fuse: 0.001 });
}

test('frag: enemies and the thrower are hurt, teammates and spawn-protected players are not', () => {
  const h = live({ humans: 4 });
  const [a, b, c, d] = h.clients;
  const match = h.match;
  const lane = findLane(match, 9);
  const thrower = h.player(a);
  const enemy = h.player(b);
  const mate = h.player(c);
  const guarded = h.player(d);
  const gx = lane.x + lane.dx * 4;
  const gz = lane.z + lane.dz * 4;
  place(thrower, gx - lane.dx * 3, lane.y, gz - lane.dz * 3);
  place(enemy, gx + lane.dx * 3, lane.y, gz + lane.dz * 3);
  place(mate, gx - lane.dx * 2, lane.y, gz - lane.dz * 2);
  place(guarded, gx + lane.dx * 2, lane.y, gz + lane.dz * 2);
  // As if it had just respawned (protection is measured from the spawn on the server clock too).
  guarded.state.spawnProt = 1;
  guarded.spawnedAt = match.time;
  for (const x of h.clients) x.events.length = 0;
  detonate(h, thrower, 'frag', gx, lane.y + 0.1, gz);
  h.tick();
  h.tick();
  const explode = a.events.find((e) => e.type === 'explode');
  assert.ok(explode && explode.kind === equipmentIndex('frag') && explode.owner === thrower.id);
  const hits = a.events.filter((e) => e.type === 'hit');
  assert.deepEqual(hits.map((e) => e.victim).sort(), [thrower.id, enemy.id, guarded.id].sort(), 'the thrower, the unprotected enemy and the protected player (an absorbed notice)');
  for (const hit of hits) {
    assert.equal(CAUSE_IDS[hit.cause], 'frag');
    assert.equal(hit.zone, ZONE.NONE);
    assert.equal(hit.attacker, thrower.id);
  }
  const dealt = hits.filter((e) => e.victim !== guarded.id);
  assert.equal(dealt.length, 2);
  for (const hit of dealt) {
    assert.equal(hit.absorbed, false, 'an unprotected hit is not absorbed');
    assert.ok(hit.dmg > EQUIPMENT.frag.minDamage && hit.dmg < EQUIPMENT.frag.maxDamage, `falloff damage at 3 m (${hit.dmg})`);
  }
  const absorbed = hits.filter((e) => e.victim === guarded.id);
  assert.equal(absorbed.length, 1, 'the protected player gets one absorbed notice');
  assert.equal(absorbed[0].absorbed, true);
  assert.equal(absorbed[0].dmg, 0, 'spawn protection absorbed the whole blast');
  assert.equal(absorbed[0].fatal, false);
  assert.equal(absorbed[0].hp, HEALTH_MAX);
  assert.equal(mate.state.health, HEALTH_MAX, 'no friendly fire');
  assert.equal(guarded.state.health, HEALTH_MAX, 'spawn protection blocks the blast');
  assert.ok(a.events.some((e) => e.type === 'throw' && e.projId === explode.projId));
  assert.equal(match.projectiles.length, 0);
});

test('frag: cover blocks the blast, and killing yourself is a suicide nobody scores for', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const w = match.world;
  const thrower = h.player(a);
  const enemy = h.player(b);
  // Find a spot 2-4 m from a blast point with a solid between them at every height.
  let found = null;
  for (let x = -20; x <= 20 && !found; x += 0.5) {
    for (let z = -14; z <= 14 && !found; z += 0.5) {
      if (w.overlapBox(x - 0.3, 0.1, z - 0.3, x + 0.3, 0.5, z + 0.3, RAY.ALL)) continue;
      for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
        const px = x + dx;
        const pz = z + dz;
        if (w.overlapBox(px - 0.4, 0.05, pz - 0.4, px + 0.4, 1.85, pz + 0.4, RAY.ALL)) continue;
        const hidden = [0.2, chestHeight(0), headHeight(0)].every((hgt) => !w.lineOfSight(x, 0.16, z, px, hgt, pz));
        if (hidden) found = { x, z, px, pz };
      }
    }
  }
  assert.ok(found, 'the test range has cover within 3 m of an open spot');
  place(enemy, found.px, 0, found.pz);
  place(thrower, found.x, 0, found.z);
  thrower.state.health = 40;
  for (const x of h.clients) x.events.length = 0;
  detonate(h, thrower, 'frag', found.x, 0.1, found.z);
  h.tick();
  h.tick();
  assert.equal(enemy.state.health, HEALTH_MAX, 'fully behind cover: no damage');
  // Revive (34): a lethal own blast drops instead of eliminating; the suicide lands at bleed-out.
  assert.equal(thrower.state.downed, true, 'the thrower stood on its own grenade and went down');
  assert.ok(!a.events.some((e) => e.type === 'kill'), 'no kill yet: a drop is not a death');
  h.run(DOWNED_BLEED_MS / 1000 + 0.5);
  const kill = a.events.find((e) => e.type === 'kill');
  assert.ok(kill, 'the thrower stood on its own grenade');
  assert.equal(kill.killer, thrower.id, 'suicide: killer = victim');
  assert.equal(kill.victim, thrower.id);
  assert.equal(kill.score, 0);
  assert.equal(kill.medals, 0);
  assert.equal(thrower.score.kills, 0);
  assert.equal(thrower.score.deaths, 1);
  // Classic (6.4) is not played in rounds: the side's score counts its kills, and the suicide
  // scored nobody: not a kill, not first blood.
  assert.deepEqual(match.teamScores, [0, 0], 'the suicide is nobody\'s score');
  assert.equal(thrower.roundScore, 0, 'and there is no round in play');
  assert.equal(match.firstBlood, false, 'and it is not first blood');
});

test('frag: a body leaned out past cover is exposed by its leaned head and chest (the hit zones follow the lean)', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const w = match.world;
  const thrower = h.player(a);
  const enemy = h.player(b);
  const BY = 0.16;
  const p = { x: 0, y: 0, z: 0 };
  // A spot behind cover from a blast 3 m off (every unleaned ray blocked) whose leaned head, at some
  // facing and side, sees the blast with room for the head box (so the sim's clamp allows a full lean).
  let found = null;
  for (let x = -24; x <= 24 && !found; x += 0.5) {
    for (let z = -16; z <= 16 && !found; z += 0.5) {
      if (w.overlapBox(x - 0.36, 0.05, z - 0.36, x + 0.36, 1.85, z + 0.36, RAY.ALL)) continue;
      for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
        const bx = x + dx;
        const bz = z + dz;
        if (w.overlapBox(bx - 0.2, 0.05, bz - 0.2, bx + 0.2, 0.4, bz + 0.2, RAY.ALL)) continue;
        if (![0.2, chestHeight(0), headHeight(0)].every((hgt) => !w.lineOfSight(bx, BY, bz, x, hgt, z))) continue;
        for (let k = 0; k < 8 && !found; k++) {
          const yaw = (k / 8) * Math.PI * 2 - Math.PI;
          for (const lean of [1, -1]) {
            zoneCenter(p, x, 0, z, 0, ZONE.HEAD, yaw, lean);
            if (w.overlapBox(p.x - 0.16, p.y - 0.16, p.z - 0.16, p.x + 0.16, p.y + 0.16, p.z + 0.16, RAY.ALL)) continue;
            if (!w.lineOfSight(bx, BY, bz, p.x, p.y, p.z)) continue;
            found = { x, z, bx, bz, yaw, lean };
            break;
          }
        }
        if (found) break;
      }
    }
  }
  assert.ok(found, 'the test range has a wall end to peek past');
  place(thrower, found.x + 30, 0, found.z);
  place(enemy, found.x, 0, found.z);
  b.yaw = found.yaw;
  b.buttons = 0;
  h.run(0.2);
  // Upright behind the cover: the blast cannot reach it.
  detonate(h, thrower, 'frag', found.bx, 0.1, found.bz);
  h.tick();
  h.tick();
  assert.equal(enemy.state.health, HEALTH_MAX, 'upright behind cover: no damage');
  // Leaned out past the end of the cover: the head and chest are in the open.
  b.buttons = found.lean > 0 ? BUTTON.LEAN_RIGHT : BUTTON.LEAN_LEFT;
  h.run(0.3);
  assert.ok(Math.abs(enemy.state.lean) > 0.99, `fully leaned (${enemy.state.lean})`);
  detonate(h, thrower, 'frag', found.bx, 0.1, found.bz);
  h.tick();
  h.tick();
  assert.ok(enemy.state.health < HEALTH_MAX, `leaned out: the blast reaches the leaned head and chest (health ${enemy.state.health})`);
});

test('smoke becomes a cloud in the snapshots and expires; a flash blinds bots that look at it', () => {
  const h = live({ humans: 1, bots: BOT_STUB, settings: { botCount: 2 } });
  const [a] = h.clients;
  const match = h.match;
  const lane = findLane(match, 9);
  const me = h.player(a);
  const bots = [...match.players.values()].filter((p) => p.brain);
  place(me, lane.x, lane.y, lane.z);
  detonate(h, me, 'smoke', lane.x + lane.dx * 5, lane.y + 0.1, lane.z + lane.dz * 5);
  h.run(0.1);
  assert.equal(a.smokes.length, 1);
  const cloud = a.smokes[0];
  assert.equal(cloud.radius, EQUIPMENT.smoke.radius);
  assert.ok(Math.abs(cloud.until - (match.time + EQUIPMENT.smoke.duration * 1000)) < 200);
  assert.ok(a.events.some((e) => e.type === 'explode' && e.kind === equipmentIndex('smoke') && e.projId === cloud.id));
  assert.equal(match.api.smokeBlocked(lane.x, lane.y + 1.6, lane.z, lane.x + lane.dx * 9, lane.y + 1.6, lane.z + lane.dz * 9), false, 'the cloud needs a moment to grow');
  h.run(3);
  assert.equal(match.api.smokeBlocked(lane.x, lane.y + 1.6, lane.z, lane.x + lane.dx * 9, lane.y + 1.6, lane.z + lane.dz * 9), true, 'then it blocks the bots\' sight line');
  assert.equal(match.api.lineOfSight(lane.x, lane.y + 1.6, lane.z, lane.x + lane.dx * 9, lane.y + 1.6, lane.z + lane.dz * 9), false);
  h.run(EQUIPMENT.smoke.duration - 3);
  assert.equal(a.smokes.length, 0, 'the cloud is gone after its duration');
  assert.equal(match.smokes.length, 0);

  // One bot faces the flash from 4 m, the other has its back to it.
  const fx = lane.x + lane.dx * 4;
  const fz = lane.z + lane.dz * 4;
  place(bots[0], lane.x, lane.y, lane.z);
  place(bots[1], lane.x + lane.dx * 8, lane.y, lane.z + lane.dz * 8);
  for (const bot of bots) BOT_STUB.inputs.get(bot.id).yaw = yawFromDir(lane.dx, lane.dz);
  place(me, lane.x + lane.dx * 2, lane.y, lane.z + lane.dz * 2);
  detonate(h, me, 'flash', fx, lane.y + 1.2, fz);
  match.step(match.time + TICK_MS);
  const facing = match.api.flashedUntil(bots[0].id) - match.time;
  const turned = match.api.flashedUntil(bots[1].id) - match.time;
  assert.ok(facing > 1500, `a bot looking at the flash is blind for a while (${Math.round(facing)} ms)`);
  assert.ok(turned < facing, 'looking away softens it');
  assert.equal(match.api.flashedUntil(me.id), 0, 'humans work out their own flash on the client');
  assert.equal(bots[0].state.health, HEALTH_MAX, 'a flash does no damage');
});

test('after the result nobody is a target: a late bullet and a late knife pass through and report no hit', () => {
  const h = live({ humans: 2 });
  const [a, b] = h.clients;
  const match = h.match;
  const shooter = h.player(a);
  const target = h.player(b);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  shooter.state.yaw = yawFromDir(lane.dx, lane.dz);
  shooter.state.pitch = 0;
  place(target, lane.x + lane.dx * 1.3, lane.y, lane.z + lane.dz * 1.3);
  match.history.record(match.time, match.players);
  const aim = () => shotAt(shooter, target.state.x, lane.y + chestHeight(0), target.state.z);

  // While the round is live the same shot is a hit (the control).
  const control = capture(match, () => resolveShot(match, shooter, aim(), match.time));
  assert.equal(control[0].ends[3], HIT_KIND.PLAYER);
  assert.ok(control.some((e) => e.type === 'hit'));
  target.state.health = HEALTH_MAX;

  // The result is out: the rest of a burst and a swing that was already under way.
  match.teamScores[0] = match.settings.scoreLimit;
  h.run(0.1);
  assert.equal(match.phase, PHASE.POST);
  place(shooter, lane.x, lane.y, lane.z);
  place(target, lane.x + lane.dx * 1.3, lane.y, lane.z + lane.dz * 1.3);
  match.history.record(match.time, match.players);
  const shot = capture(match, () => resolveShot(match, shooter, aim(), match.time));
  assert.deepEqual(shot.map((e) => e.type), ['fire'], 'the shot is still seen and heard');
  assert.notEqual(shot[0].ends[3], HIT_KIND.PLAYER, 'but it ends on the world behind the player, not on the player');
  const swing = capture(match, () => resolveMelee(match, shooter, match.time));
  assert.deepEqual(swing.map((e) => e.type), ['melee']);
  assert.notEqual(swing[0].hit, HIT_KIND.PLAYER);
  assert.equal(swing[0].victim, 0);
  assert.equal(target.state.health, HEALTH_MAX);
  assert.equal(target.state.alive, true);
});
