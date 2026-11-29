// The killcam's rewind (CONTRACT 4.5, 6.4, PROTOCOL 20): `kill` and `down` carry `lag`, the ms by which
// the shot or strike that made them was rewound (`match.time - rewind`), so the victim's replay draws
// everyone as the killer saw them. A human's lag is its own; a bot's, a grenade's, a fall's are 0; a
// bleed-out carries its down's. One varint on two events, nothing per snapshot.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { spawnProjectile, applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, RAY, BUTTON, PROTOCOL_VERSION, LAG_COMP_MAX_MS, ZONE, RISE } from '../shared/constants.js';
import { packEvent, unpackEvent, EVENT_WIRE } from '../shared/protocol.js';
import { eyeHeight, chestHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const status = simStatus();
const needsSim = { skip: status.all ? false : `shared/sim placeholders: ${status.placeholders.join(', ')}` };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}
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
        ok = free(x, sp.y, z);
        for (const hgt of [0.2, 1.0, 1.7]) ok = ok && w.lineOfSight(sp.x, sp.y + 1.62, sp.z, x, sp.y + hgt, z, RAY.ALL);
      }
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error('no lane');
}
function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}
/** The client `c` (its MatchPlayer `p`) aims at `t`'s chest and holds fire; its cmds say it saw the world `behind` ms ago. */
function shootAt(h, c, p, t, behind) {
  const s = p.state;
  const ex = s.x;
  const ey = s.y + eyeHeight(0);
  const ez = s.z;
  const ty = t.state.y + chestHeight(0);
  c.yaw = yawFromDir(t.state.x - ex, t.state.z - ez);
  c.pitch = pitchFromDir(t.state.x - ex, ty - ey, t.state.z - ez);
  c.buttons = BUTTON.FIRE;
  // The scripted client's rt is its newest snapshot's time; this one's link is `behind` ms long.
  Object.defineProperty(c, 'time', { configurable: true, get: () => h.match.time - behind, set() {} });
}
const killsOf = (match, victim, from) => match.events.slice(from).filter((e) => e.type === 'kill' && e.victim === victim);

test('PROTOCOL 20: kill and down end in lag, and a kill and a down keep it across the wire', () => {
  assert.equal(PROTOCOL_VERSION, 20);
  const kill = EVENT_WIRE.find((d) => d[0] === 'kill');
  const down = EVENT_WIRE.find((d) => d[0] === 'down');
  assert.deepEqual(kill[2][kill[2].length - 1], ['lag', 'i'], 'the last field (streaks\' medal work leaves the rest alone)');
  assert.deepEqual(down[2].map((f) => f[0]), ['id', 'by', 'cause', 'ms', 'lag']);
  const events = [
    { type: 'kill', killer: 5, victim: 1, cause: 0, headshot: true, assists: [], dist: 12, medals: 0, streak: 1, score: 100, killerHp: 88, x: 1, y: 0, z: 2, dx: 0, dz: 1, lag: 163, tick: 100 },
    { type: 'down', id: 1, by: 5, cause: 0, ms: 9000, lag: 300, tick: 100 },
  ];
  const back = events.map((e) => unpackEvent(JSON.parse(JSON.stringify(packEvent(e, 100))), 100, 5000));
  assert.equal(back[0].lag, 163);
  assert.equal(back[0].headshot, true);
  assert.equal(back[1].lag, 300);
  assert.equal(back[1].ms, 9000);
});

test('a human\'s hitscan kill carries its rewind (match.time - rewind), clamped to LAG_COMP_MAX_MS', needsSim, () => {
  for (const behind of [150, 900]) {
    const h = live({ humans: 2 });
    const [a, b] = h.clients;
    const match = h.match;
    const shooter = h.player(a);
    const target = h.player(b);
    const lane = findLane(match, 9);
    place(shooter, lane.x, lane.y, lane.z);
    place(target, lane.x + lane.dx * 7, lane.y, lane.z + lane.dz * 7);
    // History of the target standing there, as far back as the rewind reaches.
    h.run(0.4);
    place(shooter, lane.x, lane.y, lane.z);
    target.state.health = 1;
    const from = match.events.length;
    shootAt(h, a, shooter, target, behind);
    h.runUntil(() => killsOf(match, target.id, from).length > 0, 3);
    const kill = killsOf(match, target.id, from)[0];
    const want = Math.min(behind, LAG_COMP_MAX_MS);
    assert.ok(Math.abs(kill.lag - want) <= 20, `behind ${behind}: lag ${kill.lag}, want about ${want}`);
    assert.equal(kill.killer, shooter.id);
  }
});

test('a frag kill in the same tick as a human\'s rewound shot carries lag 0; so does a fall', needsSim, () => {
  const h = live({ humans: 3 });
  const [a, b, c] = h.clients;
  const match = h.match;
  const lane = findLane(match, 9);
  const shooter = h.player(a);
  const victim = h.player(b);
  const other = h.player(c);
  place(shooter, lane.x, lane.y, lane.z);
  place(victim, lane.x + lane.dx * 7, lane.y, lane.z + lane.dz * 7);
  // A teammate of the shooter, out of the line of fire, holds the grenade that kills the victim.
  const thrower = other.state.team === shooter.state.team ? other : shooter;
  h.run(0.3);
  victim.state.health = 1;
  const from = match.events.length;
  // Every tick the human fires into the sky (a rewound shot each tick) while the grenade goes off.
  shootAt(h, a, shooter, victim, 200);
  a.pitch = 1.2;
  spawnProjectile(match, thrower, { kind: 'frag', ox: victim.state.x, oy: victim.state.y + 0.3, oz: victim.state.z, vx: 0, vy: 0, vz: 0, fuse: 0.001 });
  h.runUntil(() => killsOf(match, victim.id, from).length > 0, 2);
  const kill = killsOf(match, victim.id, from)[0];
  assert.equal(kill.killer, thrower.id, 'the grenade\'s');
  assert.ok(match.events.slice(from).some((e) => e.type === 'fire' && e.id === shooter.id), 'the human was firing');
  assert.equal(kill.lag, 0, 'a blast has no rewind');
  // A fall: the world's hand.
  const at = match.events.length;
  shooter.state.health = 5;
  applyDamage(match, shooter, 0, 50, 'fall', ZONE.NONE, shooter.state.x, shooter.state.y, shooter.state.z, shooter.state.x, shooter.state.y, shooter.state.z);
  const fall = killsOf(match, shooter.id, at)[0];
  assert.equal(fall.lag, 0);
});

test('bots shoot at what is there now: their kills carry lag 0', needsSim, () => {
  const h = live({ humans: 1, settings: { botCount: 3 } });
  const match = h.match;
  // Bots' rewind is the present (6.4): a kill made in runCmd by a brain carries 0.
  const bot = [...match.players.values()].find((p) => p.brain);
  assert.ok(bot, 'a bot');
  const target = h.player(h.clients[0]);
  target.state.spawnProt = 0;
  target.state.health = 1;
  bot.state.spawnProt = 0;
  const lane = findLane(match, 9);
  place(bot, lane.x, lane.y, lane.z);
  place(target, lane.x + lane.dx * 6, lane.y, lane.z + lane.dz * 6);
  const ey = bot.state.y + eyeHeight(0);
  const yaw = yawFromDir(target.state.x - bot.state.x, target.state.z - bot.state.z);
  const pitch = pitchFromDir(target.state.x - bot.state.x, target.state.y + chestHeight(0) - ey, target.state.z - bot.state.z);
  bot.brain = { think: () => ({ buttons: BUTTON.FIRE, yaw, pitch, slot: 0 }), onEvent() {}, dispose() {} };
  const from = match.events.length;
  h.runUntil(() => killsOf(match, target.id, from).length > 0, 3);
  assert.equal(killsOf(match, target.id, from)[0].lag, 0);
});

test('RISE: a down carries the dropping shot\'s lag; a bleed-out\'s kill carries its down\'s', needsSim, () => {
  const h = live({ humans: 2, settings: { mode: 'rise' } });
  const [a, b] = h.clients;
  const match = h.match;
  const shooter = h.player(a);
  const victim = h.player(b);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  place(victim, lane.x + lane.dx * 7, lane.y, lane.z + lane.dz * 7);
  h.run(0.4);
  place(shooter, lane.x, lane.y, lane.z);
  victim.state.health = 1;
  const from = match.events.length;
  shootAt(h, a, shooter, victim, 120);
  h.runUntil(() => match.events.slice(from).some((e) => e.type === 'down' && e.id === victim.id), 3);
  a.buttons = 0;
  const down = match.events.slice(from).find((e) => e.type === 'down' && e.id === victim.id);
  assert.ok(Math.abs(down.lag - 120) <= 20, `down lag ${down.lag}`);
  // Nobody finishes it: it bleeds out.
  h.runUntil(() => killsOf(match, victim.id, from).length > 0, RISE.BLEED_OUT + 2);
  const kill = killsOf(match, victim.id, from)[0];
  assert.equal(kill.killer, shooter.id, 'credited to the dropper');
  assert.equal(kill.lag, down.lag, 'the bleed-out replays the down: its lag');
});
