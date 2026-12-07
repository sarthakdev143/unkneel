// Medals on the server (CONTRACT 6.4 Medals): what killPlayer gathers about a kill and the bits the
// `kill` event carries. The life streak is the progression (every kill of one life advances it, only
// the killer's own death ends it); multi-kills are a time-window layer on top that never restarts
// mid-chain. Kills are fabricated with applyDamage on a live in-process match, as in server-scoring.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage, spawnProjectile } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, ZONE, MEDAL, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX, MULTIKILL_WINDOW, SAVIOR_WINDOW, RISE,
  QUICK_DRAW_WINDOW, TICK_MS, BUZZER_BEATER_WINDOW, REVENGE_WINDOW, COMEBACK_DEATHS, BLINDSIDE_FACING,
} from '../shared/constants.js';
import { WEAPONS, MELEE } from '../shared/weapons.js';
import { streakStep } from '../shared/medals.js';
import { buildMatchReport } from '../server/matchReport.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

function place(p, x, y, z, yaw = 0) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0, yaw, pitch: 0 });
}

function revive(p) {
  p.state.alive = true;
  p.state.health = HEALTH_MAX;
  p.state.spawnProt = 0;
  p.hasEntity = true;
}

/** Events emitted while `fn` runs. */
function capture(match, fn) {
  const start = match.events.length;
  fn();
  return match.events.slice(start);
}

/** `killer` kills `victim` outright (300 damage) and returns the kill event (null if none). */
function kill(match, killer, victim, cause = 'kr7', zone = ZONE.TORSO) {
  revive(victim);
  const k = killer.state;
  const ev = capture(match, () => applyDamage(match, victim, killer.id, 300, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, k.x, k.y + 1.6, k.z));
  return ev.find((e) => e.type === 'kill') || null;
}
const has = (ev, bit) => (ev.medals & bit) !== 0;
const MULTI = MEDAL.DOUBLE_KILL | MEDAL.TRIPLE_KILL | MEDAL.QUAD_KILL | MEDAL.MASSACRE;

/** An FFA match of `n` humans, everyone 15 m apart on a line facing +x (no distance medals). */
function ffa(n = 12) {
  const h = live({ humans: n, settings: { mode: 'ffa', scoreLimit: 7 } });
  const players = h.clients.map((c) => h.player(c));
  players.forEach((p, i) => place(p, 0, 0, i * 15));
  return { h, match: h.match, players };
}

test('the life streak: a 4th and 5th quick kill and a slow 6th all advance; quad, massacre, then a new chain', () => {
  const { match, players } = ffa();
  const [k, ...victims] = players;
  const evs = [];
  for (let i = 0; i < 5; i++) {
    match.time += 500;
    evs.push(kill(match, k, victims[i]));
  }
  assert.deepEqual(evs.map((e) => e.streak), [1, 2, 3, 4, 5], 'every kill of the life advances the streak');
  assert.deepEqual(evs.map((e) => e.medals & MULTI), [0, MEDAL.DOUBLE_KILL, MEDAL.TRIPLE_KILL, MEDAL.QUAD_KILL, MEDAL.MASSACRE], 'and the chain never restarts after a triple');
  match.time += 500;
  const sixthQuick = kill(match, k, victims[5]);
  assert.ok(has(sixthQuick, MEDAL.MASSACRE), 'massacre again at six');
  // A slow kill: the window ran out, the streak did not.
  match.time += MULTIKILL_WINDOW * 1000 + 100;
  const slow = kill(match, k, victims[6]);
  assert.equal(slow.streak, 7, 'a slow kill still counts');
  assert.equal(slow.medals & MULTI, 0, 'but chains nothing');
  match.time += 500;
  assert.ok(has(kill(match, k, victims[7]), MEDAL.DOUBLE_KILL), 'a new chain starts from the slow kill');
  assert.equal(k.score.streak, 8);
  assert.equal(k.bestStreak, 8);
  // Only the killer's own death ends it.
  match.time += 10000;
  kill(match, victims[8], k);
  assert.equal(k.score.streak, 0);
  assert.equal(k.chainKills, 0, 'a death ends the chain too');
  revive(k);
  match.time += 500;
  const after = kill(match, k, victims[9]);
  assert.equal(after.streak, 1);
  assert.equal(after.medals & MULTI, 0, 'the chain died with the life');
  assert.equal(k.bestStreak, 8);
});

test('the streak ladder steps are tallied per player; a kill after the killer\'s own death advances nothing', () => {
  const { match, players } = ffa(6);
  const [k, ...v] = players;
  for (let i = 0; i < 3; i++) {
    match.time += 6000;
    kill(match, k, v[i]);
  }
  assert.equal(k.medals.streak_2, 1);
  assert.equal(k.medals.streak_3, 1);
  assert.equal(k.medals.streak_4 || 0, 0);
  // The thrower dies; its grenade kills afterwards: the kill counts, the dead life's streak does not move.
  match.time += 6000;
  kill(match, v[3], k);
  assert.equal(k.state.alive, false);
  const late = kill(match, k, v[4], 'frag', ZONE.NONE);
  assert.ok(late);
  assert.equal(late.streak, 0, 'no streak from beyond the grave');
  assert.ok(has(late, MEDAL.BOOM));
  assert.equal(k.score.streak, 0);
});

test('SHUTDOWN: ending a streak of 5 or more; 4 is not enough', () => {
  const { match, players } = ffa(12);
  const [a, b, ...v] = players;
  for (let i = 0; i < 4; i++) {
    match.time += 6000;
    kill(match, a, v[i]);
  }
  assert.equal(a.score.streak, 4);
  match.time += 6000;
  assert.ok(!has(kill(match, b, a), MEDAL.SHUTDOWN), 'a streak of 4');
  revive(a);
  for (let i = 4; i < 9; i++) {
    match.time += 6000;
    kill(match, a, v[i]);
  }
  assert.equal(a.score.streak, 5);
  match.time += 6000;
  const shut = kill(match, b, a);
  assert.ok(has(shut, MEDAL.SHUTDOWN), 'a streak of 5 ended');
});

test('REVENGE, FIRST BLOOD and COMEBACK: who did what to whom before', () => {
  const { match, players } = ffa(6);
  const [a, b, c] = players;
  match.time += 6000;
  const first = kill(match, a, b);
  assert.ok(has(first, MEDAL.FIRST_BLOOD));
  revive(b);
  match.time += 6000;
  assert.ok(!has(kill(match, a, c), MEDAL.FIRST_BLOOD), 'first blood is taken once a match');
  // b died to a once; c kills b three times more: four deaths in a row.
  for (let i = 0; i < 3; i++) {
    match.time += 6000;
    kill(match, c, b);
  }
  assert.equal(b.deathsInRow, 4);
  revive(b);
  match.time += 6000;
  const comeback = kill(match, b, c);
  assert.ok(has(comeback, MEDAL.COMEBACK), 'a kill after four deaths in a row');
  assert.ok(has(comeback, MEDAL.REVENGE), 'c killed b last');
  assert.equal(b.deathsInRow, 0, 'a kill ends the run of deaths');
  match.time += 6000;
  assert.ok(!has(kill(match, b, a), MEDAL.COMEBACK), 'only the first kill after it');
});

test('COMEBACK: four deaths in a row earn it, three do not', () => {
  const { match, players } = ffa(4);
  const [a, b, c] = players;
  const die = (n) => {
    for (let i = 0; i < n; i++) {
      match.time += 6000;
      kill(match, c, a);
    }
    revive(a);
    match.time += 30000; // no revenge in the way
  };
  die(COMEBACK_DEATHS - 1);
  assert.ok(!has(kill(match, a, b), MEDAL.COMEBACK), `${COMEBACK_DEATHS - 1} deaths in a row`);
  die(COMEBACK_DEATHS);
  assert.ok(has(kill(match, a, b), MEDAL.COMEBACK), `${COMEBACK_DEATHS} deaths in a row`);
  assert.equal(COMEBACK_DEATHS, 4);
});

test('REVENGE: only while it still stings (within REVENGE_WINDOW of that death), and once', () => {
  const { match, players } = ffa(4);
  const [a, b] = players;
  match.time += 6000;
  kill(match, a, b); // a kills b
  revive(b);
  match.time += (REVENGE_WINDOW - 2) * 1000;
  assert.ok(has(kill(match, b, a), MEDAL.REVENGE), 'paid back inside the window');
  revive(a);
  match.time += 1000;
  kill(match, b, a); // b kills a again: a's debt is fresh
  revive(a);
  match.time += (REVENGE_WINDOW + 2) * 1000;
  assert.ok(!has(kill(match, a, b), MEDAL.REVENGE), 'too long after: just a kill');
});

test('POINT BLANK, LONGSHOT, HEADSHOT, HUMILIATION, BOOM, NO-SCOPE from the kill itself', () => {
  const { match, players } = ffa(10);
  const [k, ...v] = players;
  const at = (victim, dist) => place(victim, dist, 0, 0);
  place(k, 0, 0, 0);
  at(v[0], 2);
  let ev = kill(match, k, v[0]);
  assert.ok(has(ev, MEDAL.POINT_BLANK));
  at(v[1], 41);
  match.time += 6000;
  ev = kill(match, k, v[1], 'longbow', ZONE.HEAD);
  assert.ok(has(ev, MEDAL.LONGSHOT) && has(ev, MEDAL.HEADSHOT));
  assert.ok(has(ev, MEDAL.NO_SCOPE), 'the harness player is not aiming down sights');
  at(v[2], 30);
  match.time += 6000;
  k.state.adsProgress = 1;
  ev = kill(match, k, v[2], 'longbow');
  assert.ok(!has(ev, MEDAL.NO_SCOPE) && !has(ev, MEDAL.LONGSHOT), '30 m scoped');
  at(v[3], 1);
  match.time += 6000;
  ev = kill(match, k, v[3], 'knife');
  assert.ok(has(ev, MEDAL.HUMILIATION) && !has(ev, MEDAL.POINT_BLANK));
  at(v[4], 6);
  match.time += 6000;
  ev = kill(match, k, v[4], 'frag', ZONE.NONE);
  assert.ok(has(ev, MEDAL.BOOM) && !has(ev, MEDAL.HUMILIATION));
  assert.equal(k.medals.point_blank, 1);
  assert.equal(k.medals.humiliation, 1);
});

/** An open straight lane from an FFA spawn on the ground (as server-combat's): {x, y, z, dx, dz}. */
function findLane(match, length) {
  const w = match.world;
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, 0);
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 0.5) {
        const x = sp.x + dx * d;
        const z = sp.z + dz * d;
        ok = free(x, sp.y, z);
        for (const hgt of [0.2, 1.0, 1.7]) ok = ok && w.lineOfSight(sp.x, sp.y + 1.62, sp.z, x, sp.y + hgt, z, 0);
      }
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error(`no open lane of ${length} m on ${match.mapDef.id}`);
}
/** The yaw that looks along (lx, lz) (dirFromAngles: x = -sin yaw, z = -cos yaw). */
const yawLooking = (lx, lz) => Math.atan2(-lx, -lz);

test('BLINDSIDE: a victim facing away, or flashed (worked out on the server for humans too)', () => {
  const { match, players } = ffa(6);
  const [k, v1, v2, v3] = players;
  const lane = findLane(match, 12);
  const along = (p, d, yaw) => place(p, lane.x + lane.dx * d, lane.y, lane.z + lane.dz * d, yaw);
  const toKiller = yawLooking(-lane.dx, -lane.dz);
  const away = yawLooking(lane.dx, lane.dz);
  along(k, 0, away);
  along(v1, 10, toKiller);
  match.time += 6000;
  assert.ok(!has(kill(match, k, v1), MEDAL.BLINDSIDE), 'facing the killer');
  along(v2, 10, away);
  match.time += 6000;
  assert.ok(has(kill(match, k, v2), MEDAL.BLINDSIDE), 'its back to the killer');
  along(v2, 10, toKiller + Math.PI / 2);
  match.time += 6000;
  assert.ok(!has(kill(match, k, v2), MEDAL.BLINDSIDE), 'side on is not away');
  // "away" is more than 135 degrees off the killer: 125 is not, 145 is
  along(v2, 10, toKiller + (125 * Math.PI) / 180);
  match.time += 6000;
  assert.ok(!has(kill(match, k, v2), MEDAL.BLINDSIDE), '125 degrees off');
  along(v2, 10, toKiller - (145 * Math.PI) / 180);
  match.time += 6000;
  assert.ok(has(kill(match, k, v2), MEDAL.BLINDSIDE), '145 degrees off');
  assert.ok(Math.abs(BLINDSIDE_FACING - Math.cos((135 * Math.PI) / 180)) < 1e-3, 'the line is at 135 degrees');
  // A flash 2 m in v3's face: blind for a while, so a kill from the front is a blindside too.
  along(v3, 10, toKiller);
  spawnProjectile(match, k, { kind: 'flash', ox: lane.x + lane.dx * 8, oy: lane.y + 1.6, oz: lane.z + lane.dz * 8, vx: 0, vy: 0, vz: 0, fuse: 0.001 });
  match.step(match.time + TICK_MS);
  assert.ok(v3.blindUntil > match.time, 'the server knows a human is blind');
  assert.equal(match.api.flashedUntil(v3.id), 0, 'while the bots\' own record stays theirs (humans work theirs out on the client)');
  along(v3, 10, toKiller);
  assert.ok(has(kill(match, k, v3), MEDAL.BLINDSIDE), 'a flashed victim');
});

test('SAVIOR: killing an enemy who hurt a teammate in the last 2 s (teams only)', () => {
  const h = live({ humans: 4, settings: { mode: 'tdm' } });
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const mate = players.find((p) => p !== a && p.state.team === a.state.team);
  const [e1, e2] = players.filter((p) => p.state.team !== a.state.team);
  const match = h.match;
  place(a, 0, 0, 0);
  place(mate, 5, 0, 0);
  place(e1, 0, 0, 15);
  place(e2, 5, 0, 15);
  applyDamage(match, mate, e1.id, 30, 'kr7', ZONE.TORSO, 5, 1, 0, 0, 1.6, 15);
  match.time += (SAVIOR_WINDOW - 0.5) * 1000;
  assert.ok(has(kill(match, a, e1), MEDAL.SAVIOR), 'inside the window');
  applyDamage(match, mate, e2.id, 30, 'kr7', ZONE.TORSO, 5, 1, 0, 5, 1.6, 15);
  match.time += (SAVIOR_WINDOW + 0.5) * 1000;
  assert.ok(!has(kill(match, a, e2), MEDAL.SAVIOR), 'too late');
  // Hurting the killer itself is not saving anyone.
  revive(e1);
  applyDamage(match, a, e1.id, 30, 'kr7', ZONE.TORSO, 0, 1, 0, 0, 1.6, 15);
  match.time += 500;
  assert.ok(!has(kill(match, a, e1), MEDAL.SAVIOR));
  // FFA has no teammates.
  const f = ffa(4);
  const [fa, fb, fc] = f.players;
  applyDamage(f.match, fb, fc.id, 30, 'kr7', ZONE.TORSO, 0, 1, 0, 0, 1.6, 15);
  f.match.time += 500;
  assert.ok(!has(kill(f.match, fa, fc), MEDAL.SAVIOR));
});

test('QUICK DRAW: a kill within 1 s of a chosen weapon switch finishing; a forced draw does not count', () => {
  // Three operators: the kill must not leave one standing, or the round would end and the break
  // would draw the weapons again (6.8).
  const h = live({ humans: 3, settings: { mode: 'ffa' } });
  const [ca, cb] = h.clients;
  const a = h.player(ca);
  const b = h.player(cb);
  const match = h.match;
  const secondary = a.state.weapons[1];
  ca.slot = 1;
  const def = WEAPONS[a.state.weapons[0]];
  h.run(def.holsterTime + WEAPONS[secondary].drawTime + 0.1);
  assert.equal(a.state.slot, 1);
  assert.ok(a.drawnAt > 0 && match.time - a.drawnAt < 200, 'the draw that finished was stamped');
  place(a, 0, 0, 0);
  place(b, 0, 0, 15);
  assert.ok(has(kill(match, a, b, secondary), MEDAL.QUICK_DRAW));
  // A second later it is just a kill.
  h.run(QUICK_DRAW_WINDOW + 0.2);
  revive(b);
  place(b, 0, 0, 15);
  assert.ok(!has(kill(match, a, b, secondary), MEDAL.QUICK_DRAW));
  // The knife is never a quick draw.
  ca.slot = 2;
  h.run(WEAPONS[secondary].holsterTime + MELEE.drawTime + 0.05);
  revive(b);
  place(b, 0, 0, 1);
  assert.ok(!has(kill(match, a, b, 'knife'), MEDAL.QUICK_DRAW));
});

test('QUICK DRAW: the draw a spawn or a rise forces is not chosen', () => {
  const h = live({ humans: 2, settings: { mode: 'rise' } });
  const [ca, cb] = h.clients;
  const a = h.player(ca);
  const b = h.player(cb);
  const match = h.match;
  // A spawn's draw finishes on its own: nothing stamped.
  assert.equal(a.drawnAt, -1e9);
  // A drop puts the sidearm up (forced); a headshot from the knees rises a, whose primary comes up (forced).
  place(a, 0, 0, 0);
  place(b, 0, 0, 15);
  applyDamage(match, a, b.id, 150, 'kr7', ZONE.TORSO, 0, 1, 0, 0, 1.6, 15);
  assert.equal(a.state.downed, true);
  h.run(WEAPONS[a.state.weapons[1]].drawTime + 0.1);
  assert.equal(a.drawnAt, -1e9, 'the drop\'s sidearm was not chosen');
  const ev = kill(match, a, b, a.state.weapons[1], ZONE.HEAD);
  assert.ok(!has(ev, MEDAL.QUICK_DRAW));
  assert.equal(a.state.downed, false);
  h.run(WEAPONS[a.state.weapons[0]].drawTime + 0.1);
  assert.equal(a.drawnAt, -1e9, 'nor the rise\'s primary');
});

test('UNKNEELED: an elimination from the knees, by hand, the one that rises you', () => {
  const h = live({ humans: 4, settings: { mode: 'rise', botCount: 0 } });
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const [b, d] = players.filter((p) => p.state.team !== a.state.team);
  const match = h.match;
  place(a, 0, 0, 0);
  place(b, 0, 0, 15);
  place(d, 6, 0, 15);
  // b drops a; a, on its knees, headshots b: the elimination rises it.
  applyDamage(match, a, b.id, 150, 'kr7', ZONE.TORSO, 0, 1, 0, 0, 1.6, 15);
  assert.equal(a.state.downed, true);
  const evs = capture(match, () => applyDamage(match, b, a.id, 150, 'p9', ZONE.HEAD, 0, 2.6, 15, 0, 1.6, 0));
  const k = evs.find((e) => e.type === 'kill');
  assert.ok(has(k, MEDAL.UNKNEELED));
  assert.ok(evs.some((e) => e.type === 'rise' && e.id === a.id), 'and it rose');
  assert.equal(a.medals.unkneeled, 1);
  // A drop from the knees rises too, but a drop is no kill: no medal (there is no kill event to carry it).
  revive(b);
  place(b, 0, 0, 15);
  place(a, 0, 0, 0); // the rise's short protection, run out
  applyDamage(match, a, d.id, 150, 'kr7', ZONE.TORSO, 0, 1, 0, 6, 1.6, 15);
  assert.equal(a.state.downed, true);
  match.time += RISE.GRACE * 1000;
  const drop = capture(match, () => applyDamage(match, b, a.id, 150, 'p9', ZONE.TORSO, 0, 1, 15, 0, 1.6, 0));
  assert.ok(drop.some((e) => e.type === 'rise' && e.id === a.id));
  assert.ok(!drop.some((e) => e.type === 'kill'));
  // A standing killer is no unkneeled.
  match.time += RISE.GRACE * 1000 + 100;
  const standing = capture(match, () => applyDamage(match, b, a.id, 150, 'p9', ZONE.TORSO, 0, 1, 15, 0, 1.6, 0)).find((e) => e.type === 'kill');
  assert.ok(standing, 'b finished');
  assert.ok(!has(standing, MEDAL.UNKNEELED));
});

test('UNKNEELED: a bleed-out credited to a downed dropper is not one (it does not rise)', () => {
  const h = live({ humans: 4, settings: { mode: 'rise', botCount: 0 } });
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const [b, d] = players.filter((p) => p.state.team !== a.state.team);
  const match = h.match;
  place(a, 0, 0, 0);
  place(b, 0, 0, 15);
  place(d, 6, 0, 15);
  applyDamage(match, b, a.id, 150, 'kr7', ZONE.TORSO, 0, 1, 15, 0, 1.6, 0); // a dropped b
  h.run(0.5);
  applyDamage(match, a, d.id, 150, 'kr7', ZONE.TORSO, 0, 1, 0, 6, 1.6, 15); // d dropped a
  for (const c of h.clients) c.events.length = 0;
  h.run(RISE.BLEED_OUT - 0.5 + 0.1);
  const k = h.clients[0].events.find((e) => e.type === 'kill' && e.victim === b.id);
  assert.ok(k, 'b bled out, credited to a');
  assert.equal(k.killer, a.id);
  assert.ok(!has(k, MEDAL.UNKNEELED));
  assert.equal(a.state.downed, true);
});

test('BUZZER BEATER: a kill in the last 5 s of the clock', () => {
  const { match, players } = ffa(4);
  const [a, b, c] = players;
  match.phaseEndsAt = match.time + (BUZZER_BEATER_WINDOW + 1) * 1000;
  assert.ok(!has(kill(match, a, b), MEDAL.BUZZER_BEATER));
  match.time += 2000;
  assert.ok(has(kill(match, a, c), MEDAL.BUZZER_BEATER));
});

test('the result rows and the match report carry each player\'s medals', () => {
  const { h, match, players } = ffa(6);
  const [a, b, c, d] = players;
  place(a, 0, 0, 0);
  place(b, 2, 0, 0);
  kill(match, a, b, 'kr7', ZONE.HEAD);
  match.time += 500;
  place(c, 0, 0, 15);
  kill(match, a, c, 'kr7', ZONE.HEAD);
  match.time += 500;
  place(d, 0, 0, 15);
  kill(match, a, d);
  // The accounts' tally has them too (the progression prices each with medalXp).
  const report = buildMatchReport(match, 0);
  // The FFA limit counts the rounds won (6.8): A is one round short, and the round that ends
  // (the kills scored in it decide it, and A has the most) is the round that takes the match down.
  a.roundsWon = 6;
  match.phaseEndsAt = match.time + 1; // the round's clock: it ends this round
  h.runUntil(() => match.phase !== PHASE.LIVE, 5);
  const result = match.result;
  assert.ok(result, 'the match ended');
  const row = result.rows.find((r) => r.id === a.id);
  assert.deepEqual(row.medals, { first_blood: 1, headshot: 2, point_blank: 1, double_kill: 1, triple_kill: 1, streak_2: 1, streak_3: 1 });
  assert.deepEqual(result.rows.find((r) => r.id === b.id).medals, {});
  assert.equal(streakStep(3).id, 'streak_3');
  // The rows travel to the clients as they are.
  const sent = h.clients[0].result;
  assert.deepEqual(sent.rows.find((r) => r.id === a.id).medals, row.medals);
  assert.deepEqual(report.players.find((p) => p.id === a.id).tally.medals, row.medals);
});
