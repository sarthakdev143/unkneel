// The match report's stats (CONTRACT 6.3 step 3, 6.4; ResultRow, PROTOCOL 16), counted by the server
// as the match is played and carried by every row of `matchEnd`: damage dealt and taken (the health a
// hit removed, never more than the victim had), the time alive in the live phase, per weapon its kills,
// shots, hits, headshot kills and damage (a shotgun shell is one shot, and one hit however many pellets
// land), and in RISE the downs, drops, finishes, rises and bleed-outs. Bots are counted the same way.
// Every counter moves on an event (a shot, a hit, a kill, a spawn): nothing is added to a tick.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage, resolveShot } from '../server/combat.js';
import { killPlayer } from '../server/scoring.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, BUTTON, RAY, ZONE, RISE, RESPAWN_DELAY } from '../shared/constants.js';
import { C2S } from '../shared/protocol.js';
import { WEAPONS } from '../shared/weapons.js';
import { eyeHeight, chestHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

let bots = null;
try {
  bots = await import('../server/bots/index.js');
} catch {
  bots = null;
}

before(async () => {
  await initMaps({ build: true });
});

const needsSim = { skip: simStatus().all ? false : 'shared/sim placeholders' };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(opts = {}) {
  const h = createHarness({ humans: 2, ...opts, settings: { botCount: 0, timeLimit: 10, ...(opts.settings || {}) } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** `attacker` (null: the world) deals `amount` of `cause` to `victim`. */
function hurt(h, attacker, victim, amount, cause = 'kr7', zone = ZONE.TORSO) {
  const a = attacker ? attacker.state : victim.state;
  victim.state.spawnProt = 0;
  applyDamage(h.match, victim, attacker ? attacker.id : 0, amount, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
}

/** End the match by time and let matchEnd reach the clients. */
function finish(h) {
  // The match's own clock ends the match (6.8): the phase's clock is the round's.
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  h.drain();
}

/** The row of player `p` in the result a client received (the wire's copy, not the server's object). */
const rowOf = (client, p) => client.result.rows.find((r) => r.id === p.id);

function findLane(match, length) {
  const w = match.world;
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 0.5) ok = free(sp.x + dx * d, sp.y, sp.z + dz * d);
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error('no open lane');
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}

function shotAt(shooter, tx, ty, tz, weapon, seq) {
  const s = shooter.state;
  const oy = s.y + eyeHeight(s.crouchT);
  const def = WEAPONS[weapon];
  return {
    weapon, weaponIndex: def.index, seq, seed: 999 + seq, ox: s.x, oy, oz: s.z, yaw: yawFromDir(tx - s.x, tz - s.z), pitch: pitchFromDir(tx - s.x, ty - oy, tz - s.z),
    spread: 0.02, pellets: def.pellets || 1, burstIndex: 0, subTick: 0,
  };
}

test('damage dealt and taken: the health a hit removed, never more than the victim had; falls and your own grenade are taken, never dealt', () => {
  const h = live();
  const [ca, cb] = h.clients;
  const a = h.player(ca);
  const b = h.player(cb);
  assert.deepEqual([a.damage, a.damageTaken, b.damage, b.damageTaken], [0, 0, 0, 0]);
  hurt(h, b, a, 30);
  assert.equal(b.damage, 30);
  assert.equal(a.damageTaken, 30);
  // A 500 on the 70 a has left removes 70: the overkill is nobody's damage.
  hurt(h, b, a, 500);
  assert.equal(a.state.alive, false);
  assert.equal(b.damage, 100, 'never more than the victim had');
  assert.equal(a.damageTaken, 100);
  // A fall and your own frag hurt you; they are nobody's damage dealt, not even yours.
  hurt(h, null, b, 20, 'fall', ZONE.NONE);
  hurt(h, b, b, 15, 'frag', ZONE.NONE);
  assert.equal(b.damageTaken, 35);
  assert.equal(b.damage, 100);
  assert.equal(b.weapons.frag, undefined, 'your own grenade is no frag damage of yours');
  assert.equal(b.weapons.kr7.damage, 100, 'the weapon that did it');
  // Nothing counts once the result is decided.
  finish(h);
  hurt(h, a, b, 10);
  assert.equal(a.damage, 0);
  for (const c of h.clients) {
    assert.deepEqual([rowOf(c, b).damage, rowOf(c, b).damageTaken], [100, 35], 'on the wire, in every row');
    assert.deepEqual([rowOf(c, a).damage, rowOf(c, a).damageTaken], [0, 100]);
  }
});

test('an enemy\'s frag: its damage lands on weapons.frag, a row of its own on the wire even with no kill (a frag fires no shots, lands no hits)', () => {
  const h = live();
  const [ca, cb] = h.clients;
  const a = h.player(ca);
  const b = h.player(cb);
  hurt(h, b, a, 40, 'frag', ZONE.NONE);
  assert.equal(b.damage, 40);
  assert.deepEqual(b.weapons.frag, { kills: 0, shots: 0, hits: 0, headshots: 0, damage: 40 });
  hurt(h, b, a, 500); // the kr7 finishes the job: the kill is the rifle's, the frag keeps its damage
  assert.equal(a.state.alive, false);
  assert.deepEqual([b.weapons.kr7.damage, b.weapons.kr7.kills, b.weapons.frag.damage, b.weapons.frag.kills], [60, 1, 40, 0]);
  finish(h);
  for (const c of h.clients) {
    const by = Object.fromEntries(rowOf(c, b).weapons.map((w) => [w.id, w]));
    assert.deepEqual(by.frag, { id: 'frag', kills: 0, shots: 0, hits: 0, headshots: 0, damage: 40 }, 'damage alone makes the frag a row');
    assert.equal(by.kr7.kills, 1);
  }
});

test('spawn protection and the RISE grace: a shot or a blast on a protected player is no hit and no damage; the same shot unprotected is', needsSim, () => {
  const h = live({ humans: 3, settings: { mode: 'rise', scoreLimit: 9 } });
  const match = h.match;
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const b = players.find((p) => p.state.team !== a.state.team);
  const lane = findLane(match, 4);
  /** a and b 3 m apart in an open lane, recorded where they stand: a kr7 shot at b's chest. */
  const aim = (seq) => {
    place(a, lane.x, lane.y, lane.z);
    place(b, lane.x + lane.dx * 3, lane.y, lane.z + lane.dz * 3);
    match.history.record(match.time, match.players);
    return shotAt(a, b.state.x, lane.y + chestHeight(0), b.state.z, 'kr7', seq);
  };
  const tally = () => [a.shotsHit, a.weapons.kr7?.hits || 0, a.damage, a.weapons.kr7?.damage || 0, a.weapons.frag?.damage || 0, b.damageTaken];
  const blast = () => applyDamage(match, b, a.id, 30, 'frag', ZONE.NONE, b.state.x, b.state.y + 1, b.state.z, a.state.x, a.state.y + 1, a.state.z);

  // Spawn protection: nothing.
  let shot = aim(1);
  b.state.spawnProt = 1;
  b.state.health = 100;
  const before = tally();
  resolveShot(match, a, shot, match.time);
  blast();
  assert.deepEqual(tally(), before, 'protected: no hit, no damage dealt or taken');
  // The same shot once the protection is over: one hit, its damage.
  b.state.spawnProt = 0;
  resolveShot(match, a, shot, match.time);
  const landed = tally();
  assert.equal(landed[0], before[0] + 1, 'the same shot unprotected is a hit');
  assert.equal(landed[1], before[1] + 1);
  assert.ok(landed[2] > before[2] && landed[5] > before[5], 'and damage');
  assert.equal(b.state.downed, false);

  // Dropped (in the grace after the drop): nothing.
  hurt(h, a, b, 500);
  assert.equal(b.state.downed, true);
  shot = aim(2);
  const grace = tally();
  resolveShot(match, a, shot, match.time);
  blast();
  assert.deepEqual(tally(), grace, 'in the grace: no hit, no damage dealt or taken');
  // Past the grace, still on the knees: the same shot is a hit.
  h.run(RISE.GRACE + 0.05);
  assert.equal(b.state.downed, true);
  shot = aim(3);
  resolveShot(match, a, shot, match.time);
  const knees = tally();
  assert.equal(knees[0], grace[0] + 1, 'past the grace the shot is a hit');
  assert.ok(knees[2] > grace[2] && knees[5] > grace[5]);
});

test('per weapon: a shotgun shell is one shot and one hit however many pellets land; kills and headshot kills by weapon; only weapons used, most kills first', needsSim, () => {
  const h = createHarness({ humans: 2, settings: { botCount: 0, timeLimit: 10 } });
  h.run(2);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const [ca, cb] = h.clients;
  ca.send(C2S.SET_LOADOUT, { loadout: { primary: 'hammer', secondary: 'judge', tactical: 'smoke' } });
  h.run(LIVE_AFTER - 2 + 0.2);
  assert.equal(h.match.phase, PHASE.LIVE);
  const a = h.player(ca);
  const b = h.player(cb);
  assert.equal(a.state.weapons[a.state.slot], 'hammer');
  // Real trigger pulls through the simulation: one shell, one shot (eight pellets each).
  const loaded = a.state.ammo[a.state.slot];
  ca.buttons = BUTTON.FIRE;
  h.run(0.25);
  ca.buttons = 0;
  h.run(1.2);
  ca.buttons = BUTTON.FIRE;
  h.run(0.25);
  ca.buttons = 0;
  h.run(0.2);
  const fired = loaded - a.state.ammo[a.state.slot];
  assert.ok(fired >= 2, `the shotgun fired (${fired})`);
  assert.equal(a.weapons.hammer.shots, fired, 'one shot per shell, not per pellet');
  assert.equal(a.shots, fired);
  // A shell at 3 m lands every pellet on b: one hit.
  const match = h.match;
  const lane = findLane(match, 4);
  place(a, lane.x, lane.y, lane.z);
  place(b, lane.x + lane.dx * 3, lane.y, lane.z + lane.dz * 3);
  b.state.health = 100;
  match.history.record(match.time, match.players);
  const hitsBefore = a.weapons.hammer.hits;
  const takenBefore = b.damageTaken;
  resolveShot(match, a, shotAt(a, b.state.x, lane.y + chestHeight(0), b.state.z, 'hammer', 900), match.time);
  assert.equal(a.weapons.hammer.hits, hitsBefore + 1, 'one hit for the whole shell');
  assert.equal(a.shotsHit, a.weapons.hammer.hits);
  assert.ok(a.weapons.hammer.damage >= b.damageTaken - takenBefore && b.damageTaken > takenBefore, 'its damage is the shotgun\'s');
  // A miss is a shot that never hits (resolveShot alone does not count the shot: the sim does).
  resolveShot(match, a, shotAt(a, b.state.x + lane.dz * 20, lane.y + 30, b.state.z - lane.dx * 20, 'hammer', 901), match.time);
  assert.equal(a.weapons.hammer.hits, hitsBefore + 1);
  // Kills and headshot kills under their weapon (the judge twice, once in the head; the knife once).
  const shellKills = a.weapons.hammer.kills;
  for (const [cause, head] of [['judge', true], ['judge', false], ['knife', false]]) {
    if (!b.state.alive) h.runUntil(() => b.state.alive, RESPAWN_DELAY + 1);
    killPlayer(match, b, a.id, cause, head, b.state.x, b.state.y, b.state.z);
  }
  assert.deepEqual([a.weapons.judge.kills, a.weapons.judge.headshots, a.weapons.judge.shots], [2, 1, 0]);
  assert.deepEqual([a.weapons.knife.kills, a.weapons.knife.headshots], [1, 0]);
  finish(h);
  const row = rowOf(ca, a);
  const ids = row.weapons.map((w) => w.id);
  assert.deepEqual([...ids].sort(), ['hammer', 'judge', 'knife'], 'only the weapons used: no kr7, no p9, no frag');
  const by = Object.fromEntries(row.weapons.map((w) => [w.id, w]));
  assert.deepEqual(Object.keys(by.judge).sort(), ['damage', 'headshots', 'hits', 'id', 'kills', 'shots']);
  assert.deepEqual([by.hammer.shots, by.hammer.hits, by.hammer.kills], [fired, hitsBefore + 1, shellKills]);
  assert.deepEqual([by.judge.kills, by.judge.headshots], [2, 1]);
  // Most kills first, then the most damage.
  for (let i = 1; i < row.weapons.length; i++) {
    const p = row.weapons[i - 1];
    const q = row.weapons[i];
    assert.ok(p.kills > q.kills || (p.kills === q.kills && p.damage >= q.damage), `${p.id} before ${q.id}`);
  }
  // The weapons add up to the row.
  const sum = (k) => row.weapons.reduce((n, w) => n + w[k], 0);
  assert.deepEqual([sum('kills'), sum('shots'), sum('hits'), sum('headshots'), sum('damage')], [row.kills, row.shots, row.hits, row.headshots, row.damage]);
  assert.deepEqual(rowOf(ca, b).weapons, [], 'b fired nothing and hurt nobody');
});

test('time alive: the live phase only (not the pre-round), closed at each death, the current life counted to the end', () => {
  // A still bot on BRAVO: the death must not wipe the side, or the round would end and the break
  // would bring the player back before its own respawn (6.8).
  const h = live({ settings: { botCount: 1 } });
  const [ca, cb] = h.clients;
  const a = h.player(ca);
  const b = h.player(cb);
  const liveAt = h.match.liveStartedAt;
  h.run(2);
  hurt(h, a, b, 500);
  const diedAt = h.match.time;
  assert.equal(b.state.alive, false);
  h.runUntil(() => b.state.alive, RESPAWN_DELAY + 1);
  const backAt = h.match.time;
  h.run(3);
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  h.drain();
  const end = h.match.time;
  const ra = rowOf(ca, a);
  const rb = rowOf(ca, b);
  assert.ok(Math.abs(ra.aliveMs - (end - liveAt)) <= 20, `a lived the whole live phase: ${ra.aliveMs} of ${end - liveAt}`);
  assert.ok(Math.abs(ra.aliveMs - ca.result.durationMs) <= 20, 'which is the match\'s duration');
  const want = diedAt - liveAt + (end - backAt);
  assert.ok(Math.abs(rb.aliveMs - want) <= 40, `b: ${rb.aliveMs}, want ${want}`);
  assert.ok(rb.aliveMs < ra.aliveMs - (RESPAWN_DELAY * 1000 - 100), 'dead time is not alive time');
  assert.equal(Number.isInteger(ra.aliveMs), true);
});

test('time alive in RISE: the time on the knees is time alive; the finish ends it', () => {
  const h = live({ humans: 3, settings: { mode: 'rise', scoreLimit: 9 } });
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const b = players.find((p) => p.state.team !== a.state.team);
  const liveAt = h.match.liveStartedAt;
  h.run(1);
  hurt(h, a, b, 150); // b on its knees
  const downAt = h.match.time;
  h.run(3);
  assert.equal(b.state.downed && b.state.alive, true, 'still on the knees');
  hurt(h, a, b, 200); // finished
  const diedAt = h.match.time;
  assert.equal(b.state.alive, false);
  finish(h);
  const rb = rowOf(h.clients[0], b);
  assert.ok(Math.abs(rb.aliveMs - (diedAt - liveAt)) <= 40, `b: ${rb.aliveMs}, want ${diedAt - liveAt} (the knees included)`);
  assert.ok(rb.aliveMs >= downAt - liveAt + 2900, 'the 3 s on the knees counted');
});

test('RISE: downs, drops, finishes, rises and bleed-outs on every row; a finish is the finisher\'s weapon\'s kill, a bleed-out the dropper\'s; another mode carries zeros', () => {
  const h = live({ humans: 3, settings: { mode: 'rise', scoreLimit: 9 } });
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const b = players.find((p) => p.state.team !== a.state.team);
  const c = players.find((p) => p !== a && p.state.team === a.state.team);
  // A different gun for every hand, so the weapon each kill lands on is told apart.
  hurt(h, b, a, 150, 'vesper'); // b drops a
  hurt(h, a, b, 150, 'p9'); // a, on its knees, drops b: a rises
  h.run(RISE.GRACE + 0.05);
  hurt(h, c, b, 200, 'judge'); // c finishes b
  h.runUntil(() => b.state.alive, RESPAWN_DELAY + 1);
  h.run(SPAWN_PROTECTION + 0.1);
  hurt(h, b, a, 150, 'longbow'); // b drops a again
  h.run(RISE.BLEED_OUT + 0.1); // and a bleeds out
  assert.equal(a.state.alive, false);
  finish(h);
  const [ca] = h.clients;
  const ra = rowOf(ca, a);
  const rb = rowOf(ca, b);
  const rc = rowOf(ca, c);
  assert.deepEqual([ra.downs, ra.drops, ra.finishes, ra.rises, ra.bleedOuts], [2, 1, 0, 1, 1]);
  assert.deepEqual([rb.downs, rb.drops, rb.finishes, rb.rises, rb.bleedOuts], [1, 2, 0, 0, 0]);
  assert.deepEqual([rc.downs, rc.drops, rc.finishes, rc.rises, rc.bleedOuts], [0, 0, 1, 0, 0]);
  // A drop removes what the standing player had (100 of the 150); a finish what the knees had (70 of the 200).
  assert.equal(ra.damage, 100, 'a dropped b: 100 of 150');
  assert.equal(rc.damage, RISE.DOWN_HEALTH, 'c finished b: the down health, not the 200');
  // The kills by weapon: a finish is the finisher's, under the weapon that finished; a bleed-out the
  // dropper's, under the weapon that dropped; a drop alone is nobody's kill.
  const by = (r) => Object.fromEntries(r.weapons.map((w) => [w.id, w]));
  assert.deepEqual(rc.weapons, [{ id: 'judge', kills: 1, shots: 0, hits: 0, headshots: 0, damage: RISE.DOWN_HEALTH }], 'c: the judge that finished');
  assert.deepEqual(Object.keys(by(rb)).sort(), ['longbow', 'vesper']);
  assert.equal(by(rb).longbow.kills, 1, 'the bleed-out is the longbow\'s kill, which dropped a');
  assert.equal(by(rb).vesper.kills, 0, 'the first drop (a rose) is no kill');
  assert.deepEqual(ra.weapons.map((w) => [w.id, w.kills, w.damage]), [['p9', 0, 100]], 'a\'s drop of b is no kill: the finish was c\'s');
  const tdm = live();
  finish(tdm);
  for (const r of tdm.clients[0].result.rows) assert.deepEqual([r.downs, r.drops, r.finishes, r.rises, r.bleedOuts], [0, 0, 0, 0, 0]);
});

test('bots are counted the same way: their weapons add up to their rows, alive time within the match', { skip: !bots || !simStatus().all ? 'bots or sim unavailable' : false }, () => {
  const h = createHarness({ humans: 1, bots, settings: { mode: 'tdm', botCount: 5, botDifficulty: 'regular', timeLimit: 10 } });
  h.run(LIVE_AFTER + 40);
  finish(h);
  const result = h.clients[0].result;
  const botRows = result.rows.filter((r) => r.isBot);
  assert.equal(botRows.length, 5);
  assert.ok(botRows.some((r) => r.shots > 0 && r.weapons.length > 0), 'bots fired');
  assert.ok(botRows.some((r) => r.damage > 0), 'and hurt someone');
  let dealt = 0;
  let taken = 0;
  for (const r of result.rows) {
    const sum = (k) => r.weapons.reduce((n, w) => n + w[k], 0);
    assert.deepEqual([sum('kills'), sum('shots'), sum('hits'), sum('headshots'), sum('damage')], [r.kills, r.shots, r.hits, r.headshots, r.damage], `${r.name}: the weapons add up`);
    for (const w of r.weapons) assert.ok(w.shots + w.hits + w.kills + w.damage > 0 && w.hits <= w.shots && w.headshots <= w.kills, `${r.name} ${w.id}`);
    assert.ok(r.aliveMs >= 0 && r.aliveMs <= result.durationMs + 20, `${r.name}: alive ${r.aliveMs} of ${result.durationMs}`);
    assert.ok(r.hits <= r.shots, `${r.name}: hits within shots`);
    dealt += r.damage;
    taken += r.damageTaken;
  }
  assert.ok(taken >= dealt, `every point dealt was taken by someone (${dealt} dealt, ${taken} taken)`);
});
