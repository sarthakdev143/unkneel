// Spawn selection against the real test range: team sides at the start of a
// round, distance to and sight lines of enemies, hazards, the place the
// player just died at, spawn reuse, and spreading out in Free-For-All.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { pickSpawn, SPAWN_REUSE_MS, SPAWN_MIN_ENEMY_DIST } from '../server/spawns.js';
import { spawnProjectile } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { PHASE, TEAM, PREROUND_MS, SPAWN_PROTECTION, TICK_MS } from '../shared/constants.js';
import { EQUIPMENT } from '../shared/weapons.js';
import { mulberry32 } from '../shared/math.js';
import { headHeight } from '../shared/pose.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { botLoadout } from '../shared/loadouts.js';
import { Match } from '../server/match.js';

before(async () => {
  await initMaps({ build: true });
});

const status = simStatus();
const needsWorld = { skip: status.world ? false : 'shared/sim/world.js is a placeholder' };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function live(opts) {
  const h = createHarness(opts);
  h.run(PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** Forget every earlier pick so one call can be judged on its own. */
function fresh(match, player) {
  match.spawnUsedAt.clear();
  player.lastSpawn = null;
  player.lastDeathAt = 0;
}

function put(p, x, y, z, yaw = 0) {
  Object.assign(p.state, { x, y, z, yaw, vx: 0, vy: 0, vz: 0, alive: true, crouchT: 0 });
}

/**
 * Can a living enemy of `player` see this spawn (head or chest), independently of spawns.js?
 * Seeing is the eye's line (CONTRACT 5.1 sightLine): what a bullet would cross, and the sight
 * blockers on top (a bush, a sign panel, an awning).
 */
function seen(match, player, sp) {
  for (const o of match.players.values()) {
    if (o === player || !o.hasEntity || !o.state.alive || !match.mode.isEnemy(player.state, o.state)) continue;
    const ey = o.state.y + headHeight(o.state.crouchT);
    if (match.world.sightLine(o.state.x, ey, o.state.z, sp.x, sp.y + 1.62, sp.z)) return true;
    if (match.world.sightLine(o.state.x, ey, o.state.z, sp.x, sp.y + 1.2, sp.z)) return true;
  }
  return false;
}

function nearestEnemy(match, player, sp) {
  let best = Infinity;
  for (const o of match.players.values()) {
    if (o === player || !o.hasEntity || !o.state.alive || !match.mode.isEnemy(player.state, o.state)) continue;
    best = Math.min(best, dist(o.state, sp));
  }
  return best;
}

test('TDM round start: everybody on their own side, nobody sharing a spawn', () => {
  const h = createHarness({ humans: 12 });
  h.run(0.2);
  const match = h.match;
  assert.equal(match.phase, PHASE.PREROUND);
  const { alpha, bravo } = match.mapDef.spawns;
  const used = new Set();
  for (const p of match.players.values()) {
    const list = p.state.team === TEAM.ALPHA ? alpha : bravo;
    const sp = list.find((s) => Math.abs(s.x - p.state.x) < 1e-6 && Math.abs(s.z - p.state.z) < 1e-6 && Math.abs(s.y - p.state.y) < 1e-6);
    assert.ok(sp, `player ${p.id} (team ${p.state.team}) stands on one of its team's spawns`);
    const ev = h.clients[0].events.find((e) => e.type === 'spawn' && e.id === p.id);
    assert.ok(ev && Math.abs(ev.yaw - sp.yaw) < 0.001, 'the spawn event faces the way the map says');
    assert.ok(!used.has(sp), 'no spawn is used twice at the start');
    used.add(sp);
  }
  assert.equal(used.size, 12);
});

test('FFA round start: twelve players on twelve different spawns, spread over the map', () => {
  const h = createHarness({ humans: 12, settings: { mode: 'ffa' } });
  h.run(0.2);
  const match = h.match;
  const players = [...match.players.values()];
  let closest = Infinity;
  for (let i = 0; i < players.length; i++) {
    assert.ok(match.mapDef.spawns.ffa.some((s) => Math.abs(s.x - players[i].state.x) < 1e-6 && Math.abs(s.z - players[i].state.z) < 1e-6));
    for (let k = i + 1; k < players.length; k++) closest = Math.min(closest, dist(players[i].state, players[k].state));
  }
  assert.ok(closest > 2.5, `nobody spawns on top of anybody (closest pair ${closest.toFixed(1)} m)`);
  // The first few arrivals take spawns far from each other rather than neighbours.
  const h2 = createHarness({ humans: 3, settings: { mode: 'ffa' } });
  h2.run(0.2);
  const three = [...h2.match.players.values()];
  const minPair = Math.min(dist(three[0].state, three[1].state), dist(three[0].state, three[2].state), dist(three[1].state, three[2].state));
  assert.ok(minPair > 12, `three players in an empty map are well apart (${minPair.toFixed(1)} m)`);
});

test('a spawn is not reused within three seconds', () => {
  const h = live({ humans: 2 });
  const match = h.match;
  const p = h.player(h.clients[0]);
  h.player(h.clients[1]).state.alive = false; // no enemies: only reuse decides
  fresh(match, p);
  const picks = [];
  for (let i = 0; i < 8; i++) picks.push(pickSpawn(match, p));
  assert.equal(new Set(picks).size, 8, 'eight picks in one instant use eight different spawns');
  assert.equal(SPAWN_REUSE_MS, 3000);
  match.time += SPAWN_REUSE_MS - 100;
  const ninth = pickSpawn(match, p);
  assert.ok(!picks.includes(ninth) || match.mapDef.spawns.alpha.length <= 8, 'still avoided just before the three seconds are over');
  match.time += 5000;
  const later = pickSpawn(match, p);
  assert.ok(match.mapDef.spawns.alpha.includes(later), 'with nobody around, back on the team side');
});

test('never next to an enemy, and out of sight whenever the map allows it', needsWorld, () => {
  const h = live({ humans: 8 });
  const match = h.match;
  const me = h.player(h.clients[0]);
  const enemies = h.clients.map((c) => h.player(c)).filter((p) => p.state.team !== me.state.team);
  const friends = h.clients.map((c) => h.player(c)).filter((p) => p !== me && p.state.team === me.state.team);
  for (const f of friends) f.state.alive = false;
  const candidates = [...match.mapDef.spawns.alpha, ...match.mapDef.spawns.ffa];
  const rng = mulberry32(2024);
  const b = match.mapDef.bounds;
  let cleanAvailable = 0;
  let cleanPicked = 0;
  let farAvailable = 0;
  for (let round = 0; round < 250; round++) {
    for (const e of enemies) {
      // Enemies stand anywhere on the ground floor, some of them right on the ALPHA spawns.
      if (rng() < 0.3) {
        const sp = match.mapDef.spawns.alpha[Math.floor(rng() * match.mapDef.spawns.alpha.length)];
        put(e, sp.x + rng() * 2, sp.y, sp.z + rng() * 2, rng() * 6.28);
      } else {
        put(e, b.min[0] + 1 + rng() * (b.max[0] - b.min[0] - 2), 0, b.min[2] + 1 + rng() * (b.max[2] - b.min[2] - 2), rng() * 6.28);
      }
    }
    fresh(match, me);
    const sp = pickSpawn(match, me);
    assert.ok(candidates.includes(sp), 'the pick is one of the map\'s own spawns for this player');
    const far = candidates.filter((c) => nearestEnemy(match, me, c) >= SPAWN_MIN_ENEMY_DIST);
    if (far.length > 0) {
      farAvailable++;
      assert.ok(nearestEnemy(match, me, sp) >= SPAWN_MIN_ENEMY_DIST, `round ${round}: a spawn at least 8 m from every enemy existed and one was taken`);
    }
    const clean = far.filter((c) => !seen(match, me, c));
    if (clean.length > 0) {
      cleanAvailable++;
      if (!seen(match, me, sp)) cleanPicked++;
      assert.ok(!seen(match, me, sp), `round ${round}: an unseen spawn existed and one was taken`);
    }
  }
  assert.ok(farAvailable > 200 && cleanAvailable > 50, `the scenarios were meaningful (${farAvailable} with a far spawn, ${cleanAvailable} with an unseen one)`);
  assert.equal(cleanPicked, cleanAvailable);
});

test('a spawn an enemy could only see through a sight blocker counts as unseen: it beats a nearer-to-nothing open one', needsWorld, () => {
  // A yard: the enemy at the origin; alpha spawn A 15 m east behind a cloth screen (a trim marked
  // sight, 0.9 to 2.2 m up, which a bullet passes), alpha spawn B 30 m west in the open.
  const b = new MapBuilder({ id: 'spawnscreen', name: 'Spawn Screen' });
  b.bounds([-40, -1, -20], [40, 10, 20]);
  b.ground('concrete');
  b.perimeter({ height: 5, surface: 'concrete' });
  b.spawn('alpha', 15, 0, 0, 90);
  b.spawn('alpha', -30, 0, 0, -90);
  b.spawn('bravo', 0, 0, 12, 0);
  b.spawn('ffa', 0, 0, -15, 0);
  b.trim([7.45, 0.9, -1], [7.55, 2.2, 1], 'fabric', { sight: true });
  const mapDef = b.finish({ minTeamSpawns: 1, minFfaSpawns: 1 });
  const [A, B] = mapDef.spawns.alpha;
  const settings = { mapId: mapDef.id, mode: 'tdm', scoreLimit: 100, timeLimit: 600, botCount: 0, botDifficulty: 'regular', public: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed: 7, startTime: time, bots: null });
  const me = match.addPlayer({ id: 1, name: 'Me', team: TEAM.ALPHA, isBot: true, loadout: botLoadout(1), conn: null, loaded: true });
  const enemy = match.addPlayer({ id: 2, name: 'Them', team: TEAM.BRAVO, isBot: true, loadout: botLoadout(2), conn: null, loaded: true });
  for (let guard = 0; match.phase !== PHASE.LIVE && guard < 4000; guard++) match.step((time += TICK_MS));
  assert.equal(match.phase, PHASE.LIVE);
  // Looking east, at the screen and A beyond it.
  put(enemy, 0, 0, 0, -Math.PI / 2);
  const eyeY = headHeight(0);
  assert.equal(match.world.lineOfSight(0, eyeY, 0, A.x, 1.62, A.z), true, 'a bullet would reach A');
  assert.equal(seen(match, me, A), false, 'but the screen hides it');
  assert.equal(seen(match, me, B), true);
  for (let i = 0; i < 20; i++) {
    fresh(match, me);
    assert.equal(pickSpawn(match, me), A, `pick ${i}: the screened spawn, though B is farther from the enemy`);
  }
  // Take the screen's blocker away and the farther spawn wins again: the screen is what decided it.
  match.world.sightBlocked = () => false;
  fresh(match, me);
  assert.equal(pickSpawn(match, me), B);
  match.dispose();
});

test('TDM keeps to the team side while it is safe and leaves it when it is camped', needsWorld, () => {
  const h = live({ humans: 8 });
  const match = h.match;
  const me = h.player(h.clients[0]);
  const others = h.clients.map((c) => h.player(c)).filter((p) => p !== me);
  const enemies = others.filter((p) => p.state.team !== me.state.team);
  const { alpha, bravo, ffa } = match.mapDef.spawns;
  // Enemies at home on their own side: every pick is an ALPHA spawn.
  for (let i = 0; i < enemies.length; i++) put(enemies[i], bravo[i].x, bravo[i].y, bravo[i].z);
  for (const p of others) if (p.state.team === me.state.team) p.state.alive = false;
  let onSide = 0;
  for (let i = 0; i < 40; i++) {
    fresh(match, me);
    if (alpha.includes(pickSpawn(match, me))) onSide++;
  }
  assert.ok(onSide >= 36, `the team side is preferred (${onSide} of 40 picks)`);
  // Now the enemy stands on the ALPHA spawns: the neutral spawns take over.
  for (let i = 0; i < enemies.length; i++) put(enemies[i], alpha[i * 2].x + 0.5, alpha[i * 2].y, alpha[i * 2].z + 0.5);
  let escaped = 0;
  for (let i = 0; i < 40; i++) {
    fresh(match, me);
    const sp = pickSpawn(match, me);
    assert.ok(alpha.includes(sp) || ffa.includes(sp), 'never an enemy team spawn list');
    if (nearestEnemy(match, me, sp) >= SPAWN_MIN_ENEMY_DIST) escaped++;
  }
  assert.equal(escaped, 40, 'no spawn into the campers\' laps');
});

test('never inside smoke, next to a live grenade or where one just went off', () => {
  const h = live({ humans: 2 });
  const match = h.match;
  const me = h.player(h.clients[0]);
  const thrower = h.player(h.clients[1]);
  thrower.state.alive = false;
  const alpha = match.mapDef.spawns.alpha;
  const hazardFree = (sp, x, y, z, r) => dist({ x, y, z }, { x: sp.x, y: sp.y + 1.2, z: sp.z }) >= r;

  // A smoke cloud over half of the team spawns.
  const centre = alpha[0];
  match.smokes.push({ id: 900, x: centre.x, y: centre.y + 1, z: centre.z, radius: EQUIPMENT.smoke.radius, until: match.time + 10000 });
  const covered = alpha.filter((sp) => !hazardFree(sp, centre.x, centre.y + 1, centre.z, EQUIPMENT.smoke.radius));
  assert.ok(covered.length >= 1 && covered.length < alpha.length);
  for (let i = 0; i < 30; i++) {
    fresh(match, me);
    const sp = pickSpawn(match, me);
    assert.ok(!covered.includes(sp), 'not a spawn inside the cloud');
  }
  match.smokes.length = 0;

  // A frag lying on the ground with its fuse burning.
  const target = alpha[alpha.length - 1];
  spawnProjectile(match, thrower, { kind: 'frag', ox: target.x, oy: target.y + 0.1, oz: target.z, vx: 0, vy: 0, vz: 0, fuse: 2 });
  const inBlast = alpha.filter((sp) => !hazardFree(sp, target.x, target.y + 0.1, target.z, EQUIPMENT.frag.radius));
  assert.ok(inBlast.includes(target));
  for (let i = 0; i < 30; i++) {
    fresh(match, me);
    assert.ok(!inBlast.includes(pickSpawn(match, me)), 'not a spawn inside the blast radius of a live grenade');
  }
  // It goes off: the spot stays off limits for a moment longer.
  me.state.spawnProt = 1;
  for (let i = 0; i < 125; i++) match.step(match.time + TICK_MS);
  assert.equal(match.projectiles.length, 0);
  for (let i = 0; i < 30; i++) {
    fresh(match, me);
    assert.ok(!inBlast.includes(pickSpawn(match, me)), 'nor right after the explosion');
  }
  for (let i = 0; i < 200; i++) match.step(match.time + TICK_MS);
  // Stepping respawned the other player: take it out again so only the hazard decides.
  thrower.state.alive = false;
  let back = false;
  for (let i = 0; i < 60 && !back; i++) {
    fresh(match, me);
    back = inBlast.includes(pickSpawn(match, me));
  }
  assert.ok(back, 'a few seconds later the area is usable again');
});

test('not back where the player just died, and the same seed picks the same spawns', () => {
  const picks = (seed) => {
    const h = live({ humans: 2, settings: { mode: 'ffa' } });
    const match = h.match;
    match._rng = mulberry32(seed);
    const me = h.player(h.clients[0]);
    h.player(h.clients[1]).state.alive = false;
    const out = [];
    const died = match.mapDef.spawns.ffa[6];
    for (let i = 0; i < 40; i++) {
      fresh(match, me);
      me.lastDeathAt = match.time - 500;
      me.lastDeathX = died.x + 1;
      me.lastDeathY = died.y;
      me.lastDeathZ = died.z + 1;
      const sp = pickSpawn(match, me);
      out.push(match.mapDef.spawns.ffa.indexOf(sp));
      assert.ok(dist(sp, died) > 8, `pick ${i} is ${dist(sp, died).toFixed(1)} m from the place of death`);
    }
    return out;
  };
  const first = picks(77);
  assert.deepEqual(picks(77), first, 'deterministic through match.random()');
  assert.notDeepEqual(picks(78), first, 'and varied between matches');
  assert.ok(new Set(first).size >= 4, 'respawns do not always use the same spawn');
});
