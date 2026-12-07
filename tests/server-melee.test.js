// The knife on the server (CONTRACT 6.4): the quick melee, the slash and the
// stab resolve with meleeParams(state.meleeKind); a hit from behind is lethal;
// a blade that meets a wall names its surface; the melee event says whether
// the hit killed. Real CollisionWorld on the test range: the tests skip per
// simStatus. The slot clamps of the wire are in shared-protocol.test.js.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { resolveMelee } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { PHASE, HIT_KIND, RAY, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX, BUTTON, KNIFE_SLOT, MELEE_KIND, PFLAG } from '../shared/constants.js';
import { CAUSE_IDS, meleeParams } from '../shared/weapons.js';
import { SURFACE_IDS } from '../shared/materials.js';
import { createRayHit } from '../shared/sim/world.js';
import { eyeHeight, chestHeight, headHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const status = simStatus();
const needsSim = { skip: status.all ? false : `shared/sim placeholders: ${status.placeholders.join(', ')}` };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const DEG = Math.PI / 180;
/** Eye to chest of a standing body (negative: the chest is lower). */
const DROP = chestHeight(0) - eyeHeight(0);
const { QUICK, SLASH, STAB } = MELEE_KIND;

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

/**
 * A point `dist` metres in front of a wall, level with a spawn: looking along
 * (dx, dz) at eye height, the first solid is exactly `dist` away.
 */
function facingWall(match, dist) {
  const w = match.world;
  const ray = createRayHit();
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    const ey = sp.y + eyeHeight(0);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!w.raycast(sp.x, ey, sp.z, dx, 0, dz, 12, RAY.BULLET, ray) || ray.t < dist + 0.5) continue;
      const back = ray.t - dist;
      return { x: sp.x + dx * back, y: sp.y, z: sp.z + dz * back, dx, dz, surface: ray.surface };
    }
  }
  throw new Error(`no wall to face on ${match.mapDef.id}`);
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}

/** Events emitted while `fn` runs. */
function capture(match, fn) {
  const start = match.events.length;
  fn();
  return match.events.slice(start);
}

/**
 * The first client's player at the start of an open lane, the second client's
 * player (alive, full health) `dist` metres down it.
 * - `aimY`: the height above the target's feet the attacker looks at (default
 *   its chest; eyeHeight(0) is level).
 * - `off`: the attacker then turns its aim this far sideways (radians).
 * - `turn`: the target faces this far off the lane direction (the way from
 *   attacker to target): 0 = its back to the attacker, PI = face to face.
 * Both poses are in the lag-compensation history at `match.time`.
 */
function duel(h, dist, { turn = Math.PI, aimY = chestHeight(0), off = 0 } = {}) {
  const match = h.match;
  const attacker = h.player(h.clients[0]);
  const target = h.player(h.clients[1]);
  const lane = findLane(match, 9);
  const yaw = yawFromDir(lane.dx, lane.dz);
  place(attacker, lane.x, lane.y, lane.z);
  attacker.state.yaw = yaw + off;
  attacker.state.pitch = pitchFromDir(dist, aimY - eyeHeight(0), 0);
  place(target, lane.x + lane.dx * dist, lane.y, lane.z + lane.dz * dist);
  Object.assign(target.state, { alive: true, health: HEALTH_MAX, yaw: yaw + turn });
  match.time += 100;
  match.history.record(match.time, match.players);
  return { match, attacker, target, yaw };
}

/** One strike of `kind` by `attacker` against what is there now. */
function strike(match, attacker, kind) {
  attacker.state.meleeKind = kind;
  return capture(match, () => resolveMelee(match, attacker, match.time));
}

/** Distance from a standing attacker's eye to an event's point. */
function fromEye(attacker, ev) {
  const s = attacker.state;
  return Math.hypot(ev.x - s.x, ev.y - (s.y + eyeHeight(0)), ev.z - s.z);
}

test('a slash deals 55, a stab 150, a quick melee 150', needsSim, () => {
  // A still bot sits on BRAVO: the killing blow must not wipe the side, or the round would end
  // and the break would wipe the state the strikes are measured on (6.8).
  const h = live({ humans: 2, settings: { botCount: 1 } });
  const [a, b] = h.clients;
  const attacker = h.player(a);
  const target = h.player(b);
  const lane = findLane(h.match, 9);
  // Every cmd carries the angles: the attacker looks down the lane at the chest of a target
  // 1.3 m along it, which looks back at the attacker (so no hit is a back-stab).
  a.yaw = yawFromDir(lane.dx, lane.dz);
  a.pitch = pitchFromDir(1.3, DROP, 0);
  b.yaw = yawFromDir(-lane.dx, -lane.dz);
  place(attacker, lane.x, lane.y, lane.z);
  const stand = () => {
    place(target, lane.x + lane.dx * 1.3, lane.y, lane.z + lane.dz * 1.3);
    Object.assign(target.state, { alive: true, health: HEALTH_MAX });
  };

  /**
   * Hold `slot`, wait for free hands, press `button` for one tick: what the attacker's client was
   * sent, and the public flags the other client saw on the attacker until the strike.
   */
  function swing(slot, button) {
    const s = attacker.state;
    a.slot = slot;
    h.runUntil(() => s.slot === slot && s.nextSlot < 0 && s.switchTimer <= 0 && s.meleeTimer <= 0, 3);
    stand();
    a.events.length = 0;
    a.buttons = button;
    let seen = 0;
    for (let i = 0; i < 120 && !a.events.some((e) => e.type === 'melee'); i++) {
      h.tick();
      a.buttons = 0;
      const row = b.players.find((p) => p.id === a.id);
      if (row) seen |= row.flags;
    }
    return { kind: s.meleeKind, seen, melee: a.events.find((e) => e.type === 'melee'), hit: a.events.find((e) => e.type === 'hit') };
  }

  const quick = swing(0, BUTTON.MELEE);
  const slash = swing(KNIFE_SLOT, BUTTON.FIRE);
  const stab = swing(KNIFE_SLOT, BUTTON.ADS);
  assert.deepEqual([quick.kind, slash.kind, stab.kind], [QUICK, SLASH, STAB], 'V from the gun, fire and ADS on the knife');
  assert.deepEqual([quick.melee.kind, slash.melee.kind, stab.melee.kind], [QUICK, SLASH, STAB], 'the melee event names the attack');
  // Others see a stab coming from its first tick: PFLAG.STAB, besides the MELEE every swing shows.
  assert.deepEqual([quick, slash, stab].map((r) => [(r.seen & PFLAG.MELEE) !== 0, (r.seen & PFLAG.STAB) !== 0]), [[true, false], [true, false], [true, true]]);
  for (const r of [quick, slash, stab]) {
    assert.equal(r.melee.hit, HIT_KIND.PLAYER, `kind ${r.kind}`);
    assert.equal(r.melee.victim, b.id);
    assert.equal(r.melee.surface, -1, 'a body is no surface');
    assert.ok(r.hit, `kind ${r.kind} dealt damage`);
    assert.equal(r.hit.victim, b.id);
    assert.equal(CAUSE_IDS[r.hit.cause], 'knife');
  }
  assert.deepEqual([quick.hit.dmg, slash.hit.dmg, stab.hit.dmg], [150, 55, 150]);
  assert.equal(slash.hit.hp, HEALTH_MAX - 55, 'two slashes kill');
  assert.deepEqual([quick.melee.kill, slash.melee.kill, stab.melee.kill], [true, false, true], 'the melee event says whether the hit killed');
});

test('the stab reaches 2.4 m and the slash does not', needsSim, () => {
  const h = live({ humans: 2 });
  assert.equal(meleeParams(STAB).reach, 2.4);
  // Eye to chest: hypot(2.3, 0.33) = 2.32 m, past the slash's 2.0 and inside the stab's 2.4.
  const { match, attacker, target } = duel(h, 2.3);
  const misses = [];
  for (const kind of [SLASH, QUICK]) {
    const miss = strike(match, attacker, kind);
    assert.deepEqual(miss.map((e) => e.type), ['melee'], `kind ${kind}`);
    assert.equal(miss[0].hit, HIT_KIND.NONE);
    assert.equal(miss[0].victim, 0);
    assert.equal(miss[0].surface, -1);
    assert.ok(Math.abs(fromEye(attacker, miss[0]) - meleeParams(kind).reach) < 0.01, `a miss ends at its own reach (${fromEye(attacker, miss[0])})`);
    misses.push(miss[0]);
  }
  assert.equal(target.state.health, HEALTH_MAX);

  const stab = strike(match, attacker, STAB);
  assert.deepEqual(stab.map((e) => e.type), ['melee', 'hit', 'ammo', 'kill']);
  assert.equal(stab[0].hit, HIT_KIND.PLAYER);
  assert.equal(stab[0].victim, target.id);
  assert.equal(stab[1].dmg, 150);
  assert.equal(target.state.alive, false);

  // A step further (eye to chest 2.47 m) the stab misses too, and its miss ends at 2.4 m.
  const far = duel(h, 2.45);
  const long = strike(match, far.attacker, STAB);
  assert.deepEqual(long.map((e) => e.type), ['melee']);
  assert.equal(long[0].hit, HIT_KIND.NONE);
  assert.ok(Math.abs(fromEye(far.attacker, long[0]) - 2.4) < 0.01, `the stab's miss ends at 2.4 m (${fromEye(far.attacker, long[0])})`);
  assert.equal(far.target.state.health, HEALTH_MAX);
  // A miss never killed anyone; the stab did.
  assert.deepEqual([...misses, long[0]].map((e) => e.kill), [false, false, false]);
  assert.equal(stab[0].kill, true);
});

test("a slash from behind (within 60° of the victim's facing) kills", needsSim, () => {
  const h = live({ humans: 2 });
  const cases = [
    [0, 150, true, 'from right behind'],
    [50 * DEG, 150, true, '50 degrees off its back'],
    [-50 * DEG, 150, true, '50 degrees off its back, the other way'],
    [70 * DEG, 55, false, 'from beside it'],
    [-110 * DEG, 55, false, 'from its front quarter'],
    [Math.PI, 55, false, 'face to face'],
  ];
  for (const [turn, dmg, kill, label] of cases) {
    const { match, attacker, target } = duel(h, 1.3, { turn });
    const ev = strike(match, attacker, SLASH);
    assert.equal(ev[0].type, 'melee', label);
    assert.equal(ev[0].hit, HIT_KIND.PLAYER, label);
    assert.equal(ev[1].type, 'hit', label);
    assert.equal(ev[1].dmg, dmg, label);
    assert.equal(ev[0].kill, kill, label);
    assert.equal(target.state.alive, !kill, label);
  }
  // From behind the stab and the quick melee are as lethal as they are from the front.
  for (const kind of [STAB, QUICK]) {
    const { match, attacker } = duel(h, 1.3, { turn: 0 });
    const ev = strike(match, attacker, kind);
    assert.equal(ev[1].dmg, 150, `kind ${kind}`);
    assert.equal(ev[0].kill, true);
  }
});

test("a back-stab is decided by where the attacker stands, not where it looks; overlapping bodies have no back", needsSim, () => {
  const h = live({ humans: 2 });
  // The target 25 degrees to the side of the aim (inside the slash's 32).
  const cases = [
    // The attacker's facing is 50 degrees from the victim's, but the way to the victim is 75: its flank.
    [{ off: 25 * DEG, turn: 75 * DEG }, 55, 'facings close, the blade at its flank'],
    // The attacker's facing is 75 degrees from the victim's, but the way to the victim is 50: its back.
    [{ off: 25 * DEG, turn: -50 * DEG }, 150, 'facings apart, the blade at its back'],
  ];
  for (const [opts, dmg, label] of cases) {
    const { match, attacker } = duel(h, 1.3, { aimY: eyeHeight(0), ...opts });
    const ev = strike(match, attacker, SLASH);
    assert.equal(ev[0].hit, HIT_KIND.PLAYER, label);
    assert.equal(ev[1].dmg, dmg, label);
  }
  // Bodies 0.1 m apart, the victim's back to the attacker: still no back-stab. At 0.3 m it is one.
  for (const [dist, dmg] of [[0.1, 55], [0.3, 150]]) {
    const { match, attacker } = duel(h, dist, { turn: 0, aimY: eyeHeight(0) });
    const ev = strike(match, attacker, SLASH);
    assert.equal(ev[0].hit, HIT_KIND.PLAYER, `${dist} m`);
    assert.equal(ev[1].dmg, dmg, `${dist} m apart`);
  }
});

test("the back-stab reads the victim's facing where the attacker saw it (rewound)", needsSim, () => {
  const h = live({ humans: 2 });
  for (const [then, now, dmg, label] of [
    [0, Math.PI, 150, 'its back was turned when the attacker struck, it has turned round since'],
    [Math.PI, 0, 55, 'it was facing the attacker, it has turned away since'],
  ]) {
    const { match, attacker, target, yaw } = duel(h, 1.3, { turn: then });
    const seen = match.time;
    target.state.yaw = yaw + now;
    match.time += 200;
    match.history.record(match.time, match.players);
    attacker.state.meleeKind = SLASH;
    const ev = capture(match, () => resolveMelee(match, attacker, seen));
    assert.equal(ev[1].dmg, dmg, label);
  }
});

test('every kind hits a standing enemy 0.4, 0.7 and 1.0 m away, aimed level, at the belt or at the head', needsSim, () => {
  const h = live({ humans: 2 });
  for (const dist of [0.4, 0.7, 1.0]) {
    for (const [aimY, where] of [[eyeHeight(0), 'level'], [1.0, 'the belt'], [headHeight(0), 'the head']]) {
      for (const kind of [QUICK, SLASH, STAB]) {
        const { match, attacker, target } = duel(h, dist, { aimY });
        const ev = strike(match, attacker, kind);
        const label = `kind ${kind}, ${dist} m, aimed at ${where}`;
        assert.equal(ev[0].hit, HIT_KIND.PLAYER, label);
        assert.equal(ev[0].victim, target.id, label);
        assert.equal(ev[1].dmg, meleeParams(kind).damage, label);
      }
    }
  }
});

test('each kind has its own cone, widened by the body: at 1.5 m, 25° off the aim all three hit, 34° not the stab, 41° only the slash, 46° none', needsSim, () => {
  const h = live({ humans: 2 });
  // Aimed level, 1.5 m from the axis point: + atan(0.3 / 1.5) = 11.3 degrees on each kind's
  // half-angle, so the quick melee reaches 39.3 degrees, the slash 43.3, the stab 31.3.
  const expect = [
    [25, [true, true, true]],
    [34, [true, true, false]],
    [41, [false, true, false]],
    [46, [false, false, false]],
  ];
  for (const [deg, want] of expect) {
    for (const side of [1, -1]) {
      const got = [QUICK, SLASH, STAB].map((kind) => {
        const { match, attacker } = duel(h, 1.5, { aimY: eyeHeight(0), off: side * deg * DEG });
        return strike(match, attacker, kind)[0].hit === HIT_KIND.PLAYER;
      });
      assert.deepEqual(got, want, `${side * deg} degrees off: quick, slash, stab`);
    }
  }
});

test('point-blank, a crosshair on the shoulder hits with every kind; past the 60° cap nothing does', needsSim, () => {
  const h = live({ humans: 2 });
  // Level at eye height (1.62 m, above the 1.5 m torso top: beside the head), 0.4 m away, the aim
  // turned 38.7 degrees passes 0.25 m from the body's axis. + atan(0.3 / 0.4) = 36.9 degrees: the
  // stab reaches 56.9, the others the cap. Pitched down to 1.4 m (aimY) and turned 32 degrees, the
  // aim meets the shoulder itself, 0.25 m to the side at 1.36 m (28.7 degrees off the axis point).
  const expect = [
    [0.4, 38.7, eyeHeight(0), [true, true, true], 'level, beside the head'],
    [0.4, 58, eyeHeight(0), [true, true, false], 'level, past the body'],
    [0.4, 62, eyeHeight(0), [false, false, false], 'past the 60 degree cap'],
    [0.7, 20.9, eyeHeight(0), [true, true, true], 'level, beside the head at 0.7 m'],
    [0.4, 32, 1.4, [true, true, true], 'pitched down onto the shoulder'],
  ];
  for (const [dist, deg, aimY, want, label] of expect) {
    for (const side of [1, -1]) {
      const got = [QUICK, SLASH, STAB].map((kind) => {
        const { match, attacker, target } = duel(h, dist, { aimY, off: side * deg * DEG });
        const ev = strike(match, attacker, kind);
        if (ev[0].hit === HIT_KIND.PLAYER) {
          assert.equal(ev[0].victim, target.id);
          assert.equal(ev[1].dmg, meleeParams(kind).damage, `${label}: kind ${kind} deals its own damage`);
        }
        return ev[0].hit === HIT_KIND.PLAYER;
      });
      assert.deepEqual(got, want, `${label}, ${side * deg} degrees off at ${dist} m: quick, slash, stab`);
    }
  }
});

test('over the head the cone widens by the head, not the torso: a hand past the half-angle above it misses', needsSim, () => {
  const h = live({ humans: 2 });
  // 1 m away, aimed up past the head centre: the axis point is the head centre and the cone widens
  // by atan(HEAD_RADIUS 0.16 / 1) = 9.1 degrees (the torso's 0.3 would give 16.7). 13 degrees past
  // each kind's half-angle misses; 6 degrees past it lands.
  for (const [extra, hit] of [[13, false], [6, true]]) {
    const got = [QUICK, SLASH, STAB].map((kind) => {
      const up = Math.atan2(headHeight(0) - eyeHeight(0), 1) + meleeParams(kind).halfAngle + extra * DEG;
      const { match, attacker, target } = duel(h, 1, { aimY: eyeHeight(0) + Math.tan(up) });
      const ev = strike(match, attacker, kind);
      if (ev[0].hit === HIT_KIND.PLAYER) assert.equal(ev[0].victim, target.id);
      return ev[0].hit === HIT_KIND.PLAYER;
    });
    assert.deepEqual(got, [hit, hit, hit], `${extra} degrees past the half-angle over the head: quick, slash, stab`);
  }
});

test("a knife into a wall reports the wall's surface", needsSim, () => {
  const h = live({ humans: 2 });
  const match = h.match;
  const attacker = h.player(h.clients[0]);
  const other = h.player(h.clients[1]);
  const spot = facingWall(match, 2.15);
  assert.ok(SURFACE_IDS[spot.surface], `the wall is a real surface (${spot.surface})`);
  place(attacker, spot.x, spot.y, spot.z);
  attacker.state.yaw = yawFromDir(spot.dx, spot.dz);
  attacker.state.pitch = 0;
  // The other player is far out of reach.
  const away = match.mapDef.spawns.ffa.find((sp) => Math.hypot(sp.x - spot.x, sp.z - spot.z) > 6);
  place(other, away.x, away.y, away.z);
  match.history.record(match.time, match.players);

  // The stab's 2.4 m meets the wall 2.15 m away.
  const stab = strike(match, attacker, STAB);
  assert.deepEqual(stab.map((e) => e.type), ['melee']);
  assert.equal(stab[0].hit, HIT_KIND.WORLD);
  assert.equal(stab[0].surface, spot.surface, `the blade names the wall's surface (${SURFACE_IDS[spot.surface]})`);
  assert.equal(stab[0].victim, 0);
  assert.equal(stab[0].kill, false);
  assert.ok(Math.abs(fromEye(attacker, stab[0]) - 2.15) < 0.02, `the strike point is on the wall (${fromEye(attacker, stab[0])})`);
  // The 2 m slash and quick melee fall short: a miss, no surface.
  for (const kind of [SLASH, QUICK]) {
    const miss = strike(match, attacker, kind);
    assert.equal(miss[0].hit, HIT_KIND.NONE, `kind ${kind}`);
    assert.equal(miss[0].surface, -1);
  }
  // Half a metre closer every attack reaches it, and names the same surface.
  place(attacker, spot.x + spot.dx * 0.5, spot.y, spot.z + spot.dz * 0.5);
  for (const kind of [QUICK, SLASH, STAB]) {
    const ev = strike(match, attacker, kind);
    assert.equal(ev[0].hit, HIT_KIND.WORLD, `kind ${kind}`);
    assert.equal(ev[0].surface, spot.surface);
  }
});

test('a bot that asks for slot 2 draws the knife; 3, -1 or 2.5 mean the primary', needsSim, () => {
  const h = live({ humans: 1, bots: BOT_STUB, settings: { botCount: 1 } });
  const bot = [...h.match.players.values()].find((p) => p.brain);
  const s = bot.state;
  const input = BOT_STUB.inputs.get(bot.id);
  assert.equal(s.slot, 0);
  for (const junk of [3, -1, 2.5, 7, '2']) {
    input.slot = junk;
    h.run(0.2);
    assert.deepEqual([s.slot, s.nextSlot], [0, -1], `slot ${junk} starts no switch`);
  }
  input.slot = KNIFE_SLOT;
  h.run(1);
  assert.equal(s.slot, KNIFE_SLOT, 'the knife is out');
  input.slot = 3;
  h.run(1);
  assert.equal(s.slot, 0, 'junk from a bot is the primary: back to it');
});
