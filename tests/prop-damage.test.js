// Destructible props on the server (CONTRACT 6.4b): a bullet that hits a car damages it, and when
// its hit points are gone it goes up - its solid stops stopping bullets, its blast hurts what is near
// it, and the player whose shot set it off is credited. A real CollisionWorld and real shots.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { resolveShot, applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, RAY, PROP_DAMAGE_SCALE, ZONE, DOWNED_HEALTH } from '../shared/constants.js';
import { WEAPONS, CAUSE_IDS } from '../shared/weapons.js';
import { PROPS } from '../shared/props.js';
import { eyeHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match with the spawn protection run out. */
function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0, yaw: 0, pitch: 0 });
}

/** A ShotAction from the shooter's eye straight at a point. */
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

/** The map's prop index of that type. */
function propIndex(mapDef, type) {
  const i = mapDef.props.findIndex((p) => p.type === type);
  assert.ok(i >= 0, `the map has a ${type}`);
  return i;
}

/**
 * A clear place to stand `dist` metres off the prop's side, the point on its near face to aim at,
 * and the way back to the prop (the unit vector from it to the shooter). The map decides where that
 * is: the testrange's cargo truck has open ground on its flanks.
 */
function shootingSpot(match, index, dist) {
  const w = match.world;
  const prop = match.mapDef.props[index];
  const def = PROPS[prop.type];
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const sx = prop.x + dx * dist;
    const sz = prop.z + dz * dist;
    if (!free(sx, prop.y, sz)) continue;
    const half = (dx ? def.size[0] : def.size[2]) / 2;
    const tx = prop.x + dx * (half + 0.06);
    const tz = prop.z + dz * (half + 0.06);
    const ty = prop.y + Math.min(def.size[1], 2.4) * 0.5;
    if (!w.lineOfSight(sx, prop.y + 1.62, sz, tx, ty, tz, RAY.ALL)) continue;
    return { sx, sy: prop.y, sz, tx, ty, tz, dx, dz };
  }
  throw new Error('no clear shot at the prop');
}

test('a bullet that hits a car takes its hit points; ten KR-7 rounds blow it up', () => {
  const h = live({ humans: 2, settings: { mapId: 'testrange' } });
  const match = h.match;
  const [shooter, other] = h.clients.map((c) => h.player(c));
  const index = propIndex(match.mapDef, 'cargo_truck');
  const def = PROPS.cargo_truck;
  const spot = shootingSpot(match, index, 8);
  place(shooter, spot.sx, spot.sy, spot.sz);
  place(other, spot.sx + 2, spot.sy, spot.sz + 2);
  const one = WEAPONS.kr7.dmgNear * PROP_DAMAGE_SCALE;
  let seq = 0;
  const fire = () => {
    seq += 1;
    return capture(match, () => resolveShot(match, shooter, shotAt(shooter, spot.tx, spot.ty, spot.tz, 'kr7', seq), match.time));
  };
  let evs = fire();
  assert.deepEqual(evs.map((e) => e.type), ['fire'], 'the shot is a shot');
  assert.equal(match.propHp.get(index), def.hp - one, `the round took ${one} off the truck`);
  assert.equal(match.destroyedProps.has(index), false);
  // The count is published, not random: the truck's hit points (110) over what a round takes (12).
  const rounds = Math.ceil(def.hp / one);
  assert.equal(rounds, 10, 'a cargo truck takes ten KR-7 rounds');
  for (let i = 1; i < rounds; i++) evs = fire();
  assert.ok(match.destroyedProps.has(index), 'the truck burnt on its last round');
  const blown = evs.find((e) => e.type === 'propblown');
  assert.ok(blown, 'and it said so');
  assert.equal(blown.prop, index, 'naming the prop');
  assert.equal(blown.by, shooter.id, 'and who set it off');
  assert.equal(match.propHp.has(index), false, 'its hit points are spent');
});

test('the burnt-out prop no longer stops a bullet, but it still stops the eye and a player', () => {
  const h = live({ humans: 2, settings: { mapId: 'testrange' } });
  const match = h.match;
  const [shooter, other] = h.clients.map((c) => h.player(c));
  const index = propIndex(match.mapDef, 'cargo_truck');
  const spot = shootingSpot(match, index, 8);
  place(shooter, spot.sx, spot.sy, spot.sz);
  place(other, spot.sx + 2, spot.sy, spot.sz + 2);
  const prop = match.mapDef.props[index];
  const mid = { x: prop.x, y: prop.y + 0.6, z: prop.z };
  const box = (x, y, z) => [x - 0.1, y - 0.1, z - 0.1, x + 0.1, y + 0.1, z + 0.1];
  assert.equal(match.world.overlapBox(...box(mid.x, mid.y, mid.z), RAY.PLAYER), true, 'the truck stops a player');
  assert.equal(match.world.overlapBox(...box(mid.x, mid.y, mid.z), RAY.SHOT), true, 'and it stops a bullet');
  // Burn it out. The truck takes ten rounds; the bound keeps a build that never does the damage
  // from spinning here forever (it must fail the test, not the runner).
  let seq = 0;
  const limit = 40;
  while (!match.destroyedProps.has(index) && seq < limit) {
    seq += 1;
    resolveShot(match, shooter, shotAt(shooter, spot.tx, spot.ty, spot.tz, 'kr7', seq), match.time);
  }
  assert.ok(match.destroyedProps.has(index), `the truck burnt within ${limit} rounds`);
  assert.equal(match.world.overlapBox(...box(mid.x, mid.y, mid.z), RAY.PLAYER), true, 'the wreck is still cover');
  assert.equal(match.world.overlapBox(...box(mid.x, mid.y, mid.z), RAY.SHOT), false, 'but a bullet goes through it');
  assert.equal(match.world.lineOfSight(spot.sx, spot.sy + 1.62, spot.sz, prop.x - spot.dx * 3, prop.y + 0.6, prop.z - spot.dz * 3, RAY.BULLET), false, 'and it still shields the eye');
});

test('the blast hurts what is near it, and the kill is credited to the shooter', () => {
  const h = live({ humans: 2, settings: { mapId: 'testrange' } });
  const match = h.match;
  const [shooter, victim] = h.clients.map((c) => h.player(c));
  const index = propIndex(match.mapDef, 'cargo_truck');
  const prop = match.mapDef.props[index];
  const spot = shootingSpot(match, index, 8);
  place(shooter, spot.sx, spot.sy, spot.sz);
  // The victim stands beside the truck's flank (off the firing line), nearly out of health.
  const px = -spot.dz;
  const pz = spot.dx;
  place(victim, prop.x + spot.dx * 2.4 + px * 2.4, prop.y, prop.z + spot.dz * 2.4 + pz * 2.4);
  victim.state.health = 10;
  let seq = 0;
  let evs = [];
  const limit = 40;
  while (!match.destroyedProps.has(index) && seq < limit) {
    seq += 1;
    evs = capture(match, () => resolveShot(match, shooter, shotAt(shooter, spot.tx, spot.ty, spot.tz, 'kr7', seq), match.time));
  }
  assert.ok(match.destroyedProps.has(index), `the truck burnt within ${limit} rounds`);
  // Revive (6.4, PROTOCOL 34, Classic): a lethal blast drops the victim at DOWNED_HEALTH instead
  // of eliminating them; the drop is the shooter's and carries the prop's cause.
  const down = evs.find((e) => e.type === 'down');
  assert.ok(down, 'the blast downed the victim');
  assert.equal(down.id, victim.id);
  assert.equal(down.by, shooter.id, 'the drop is the shooter\'s');
  assert.equal(victim.downCause, 'prop', 'with the prop\'s cause');
  assert.equal(victim.state.downed, true);
  assert.equal(victim.state.alive, true, 'a drop is not a death');
  assert.equal(victim.state.health, DOWNED_HEALTH);
  // A second lethal hit finishes the downed victim: the kill is the shooter's, cause prop.
  const at = match.events.length;
  applyDamage(match, victim, shooter.id, 999, 'prop', ZONE.NONE, victim.state.x, victim.state.y + 1, victim.state.z, shooter.state.x, shooter.state.y + 1.6, shooter.state.z);
  const kill = match.events.slice(at).find((e) => e.type === 'kill');
  assert.ok(kill, 'the finishing hit eliminated the victim');
  assert.equal(kill.killer, shooter.id, 'the kill is the shooter\'s');
  assert.equal(kill.cause, CAUSE_IDS.indexOf('prop'), 'with the prop\'s cause');
});

test('a prop without hit points cannot be destroyed', () => {
  const h = live({ humans: 2, settings: { mapId: 'testrange' } });
  const match = h.match;
  const [shooter, other] = h.clients.map((c) => h.player(c));
  const index = propIndex(match.mapDef, 'container_20');
  assert.equal(PROPS.container_20.hp, 0, 'a container has no hit points');
  const spot = shootingSpot(match, index, 8);
  place(shooter, spot.sx, spot.sy, spot.sz);
  place(other, spot.sx + 2, spot.sy, spot.sz + 2);
  for (let i = 0; i < 40; i++) {
    resolveShot(match, shooter, shotAt(shooter, spot.tx, spot.ty, spot.tz, 'kr7', i + 1), match.time);
  }
  assert.equal(match.destroyedProps.has(index), false, 'the container is still there');
  assert.equal(match.propHp.size, 0, 'and it never lost a hit point');
});