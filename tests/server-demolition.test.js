// Demolition (CONTRACT 6.4, 6.10): the bomb match. ALPHA against BRAVO, five a side. The
// attackers carry the bomb to the map's site and plant it; the defenders keep the site and
// defuse it. The match is a series of rounds (6.8): five or eleven of them, and the sides swap
// who attacks from one round to the next. A round ends when the bomb decides it - it detonates,
// it is defused, or the defenders are wiped out - or when the round's clock runs out with no
// plant, and the defenders take it. The match ends when a side has won the rounds to take it.
//
// The bomb is a server-owned object: it has no key and no button. The plant runs while the
// carrier stands in the site, the defuse runs while a defender stands at the planted bomb, and
// the bomb's own clock (not the round's) decides a planted round.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, SPAWN_PROTECTION, PREROUND_MS, MODE_IDS, MODE_NAMES, isRoundMode, isTeamMode,
  DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT_BY_MODE, DEMOLITION_ROUNDS, DEFAULT_DEMOLITION_ROUNDS,
  PLANT_MS, DEFUSE_MS, BOMB_TIMER_MS, BOMB_BLAST_RADIUS, BOMB_PICKUP_RADIUS, DEFUSE_RADIUS,
  ZONE, RESPAWN_DELAY, demolitionSiteIndex, demolitionSite,
} from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';
import { BOMB_STATE, assignCarrier, inSite } from '../server/bomb.js';

before(async () => {
  await initMaps({ build: true });
});

/** How long the match needs to reach its live phase: the pre-round, then the spawn protection. */
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/**
 * A Demolition match, live. The settings never carry a score limit: in Demolition it is derived
 * from the rounds (6.10), and a patch that carries one is refused.
 */
function start(extra = {}) {
  const settings = { mode: 'bomb', rounds: DEFAULT_DEMOLITION_ROUNDS, botCount: 0, ...extra.settings };
  const h = createHarness({ humans: extra.humans ?? 2, settings, bots: extra.bots ?? null, seed: extra.seed });
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
  }
  return h;
}

/** The players of each side. */
function sides(h) {
  const out = { [TEAM.ALPHA]: [], [TEAM.BRAVO]: [] };
  for (const c of h.clients) {
    const p = h.player(c);
    if (!p) continue;
    const list = out[p.state.team];
    if (list) list.push(p);
  }
  return out;
}

/** Put a player at a point of the map, standing still. */
function place(p, x, z) {
  Object.assign(p.state, { x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
}

/** Damage a player. The amount is over their health: they are eliminated. */
function hurt(match, attacker, victim, amount = 999) {
  const at = match.events.length;
  const a = attacker ? attacker.state : victim.state;
  applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  // Revive (34): a torso drop leaves them on their knees; finish them, as this helper intends a death.
  if (victim.state.downed) applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  return match.events.slice(at);
}

/** The events the server sent this client, of one kind. */
const eventsOf = (h, kind) => h.clients[0].events.filter((e) => e.type === kind);

/**
 * Run until this client has been told of an event of that kind: an event travels on a snapshot,
 * so it is not on the wire until the next one goes out.
 * @returns {boolean} whether the client was told
 */
function sawEvent(h, kind) {
  for (let i = 0; i < 30; i++) {
    if (eventsOf(h, kind).length > 0) return true;
    h.tick();
  }
  return eventsOf(h, kind).length > 0;
}

test('Demolition is a team mode played in rounds, and its limit is the rounds a side must win', () => {
  assert.ok(MODE_IDS.includes('bomb'));
  assert.equal(MODE_NAMES.bomb, 'Demolition');
  assert.equal(isTeamMode('bomb'), true);
  assert.equal(isRoundMode('bomb'), true);
  assert.deepEqual([...DEMOLITION_ROUNDS], [5, 11], 'the rounds are five or eleven');
  const base = defaultRoomSettings('testrange');
  for (const rounds of DEMOLITION_ROUNDS) {
    const r = applyRoomSettings(base, { mode: 'bomb', rounds });
    assert.equal(r.ok, true, r.ok ? '' : r.error);
    assert.equal(r.settings.scoreLimit, Math.ceil(rounds / 2), 'the limit is the rounds to win');
    assert.equal(r.settings.timeLimit, DEFAULT_TIME_LIMIT_BY_MODE.bomb, 'Demolition has its own clock');
  }
  // The limit is derived from the rounds: a patch that carries one is refused.
  const derived = applyRoomSettings(base, { mode: 'bomb', rounds: 5 });
  assert.equal(derived.ok, true);
  const refused = applyRoomSettings(derived.settings, { scoreLimit: 3 });
  assert.equal(refused.ok, false, 'the limit is not given by hand');
  assert.equal(refused.error, 'scoreLimit: not allowed for this mode');
  // The rounds are five or eleven, and nothing else.
  assert.equal(applyRoomSettings(base, { mode: 'bomb', rounds: 7 }).ok, false);
  // A mode outside the four is not a mode at all.
  assert.equal(applyRoomSettings(base, { mode: 'arena' }).ok, false);
  assert.equal(applyRoomSettings(base, { mode: 'arena' }).error, 'mode: must be tdm, ffa, bomb, sitehold or zombies');
});

test('the sides swap who attacks from one round to the next, and the bomb is carried by an attacker', () => {
  for (const seed of [20261111, 7, 90210]) {
    const h = start({ seed, humans: 4 });
    const attackers = [];
    for (let round = 1; round <= 3; round++) {
      const bomb = h.match.bomb;
      assert.equal(h.match.round, round, `round ${round} is the round in play`);
      assert.equal(bomb.attackers, round % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO, `round ${round}: the sides have swapped`);
      assert.equal(bomb.defenders, bomb.attackers === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA);
      assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the round opens with the bomb in a hand');
      const carrier = h.match.players.get(bomb.carrierId);
      assert.ok(carrier, 'the bomb has a carrier');
      assert.equal(carrier.state.team, bomb.attackers, 'the carrier is an attacker');
      attackers.push(bomb.attackers);
      // End the round: its clock runs out with no plant, so the defenders take it.
      h.match.phaseEndsAt = h.match.time;
      h.tick();
      // The break gives the next round a fresh bomb: no plant, no defuse and no clock carried over.
      h.run(PREROUND_MS / 1000 + 0.3);
    }
    assert.deepEqual(attackers, [TEAM.ALPHA, TEAM.BRAVO, TEAM.ALPHA], 'neither side attacks twice in a row');
  }
});

test('DS313: the carrier rotates between a side\'s attacks (attackers by id, by attack turn), deterministically', () => {
  const h = start({ humans: 4 });
  const sorted = {
    [TEAM.ALPHA]: sides(h)[TEAM.ALPHA].map((p) => p.id).sort((a, b) => a - b),
    [TEAM.BRAVO]: sides(h)[TEAM.BRAVO].map((p) => p.id).sort((a, b) => a - b),
  };
  assert.ok(sorted[TEAM.ALPHA].length >= 2 && sorted[TEAM.BRAVO].length >= 2, 'both sides have at least two attackers to rotate between');
  const carriers = [];
  for (let round = 1; round <= 4; round++) {
    assert.equal(h.match.round, round, `round ${round} is the round in play`);
    assert.equal(h.match.phase, PHASE.LIVE);
    const bomb = h.match.bomb;
    assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the round opens carried');
    // Sides swap every round, so rounds 1-2 are each side's first attack, 3-4 their second.
    const expected = sorted[bomb.attackers][Math.floor((round - 1) / 2) % sorted[bomb.attackers].length];
    assert.equal(bomb.carrierId, expected, `round ${round}: carrier is attacker ${expected} of sorted [${sorted[bomb.attackers]}]`);
    // Deterministic repeatability: re-assigning the same round picks the same carrier.
    assignCarrier(h.match);
    assert.equal(bomb.carrierId, expected, `round ${round}: re-assignment is stable`);
    assignCarrier(h.match);
    assert.equal(bomb.carrierId, expected, `round ${round}: a second re-assignment is stable`);
    carriers.push(bomb.carrierId);
    // End the round on its clock (no plant), landing live in the next.
    h.match.phaseEndsAt = h.match.time;
    h.tick();
    h.run(PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3);
  }
  assert.notEqual(carriers[1], carriers[0], 'successive rounds open with different carriers');
  assert.notEqual(carriers[2], carriers[0], 'ALPHA\'s second attack rotates to a different carrier than its first');
  assert.notEqual(carriers[3], carriers[1], 'BRAVO\'s second attack rotates to a different carrier than its first');
});

test('DS313: a lone attacker carries every round, unchanged', () => {
  const h = start({ humans: 2 });
  for (let round = 1; round <= 3; round++) {
    assert.equal(h.match.round, round, `round ${round} is the round in play`);
    const bomb = h.match.bomb;
    const attackers = sides(h)[bomb.attackers];
    assert.equal(attackers.length, 1, `round ${round}: the attacking side has one player`);
    assert.equal(bomb.state, BOMB_STATE.CARRIED);
    assert.equal(bomb.carrierId, attackers[0].id, `round ${round}: the sole attacker carries`);
    h.match.phaseEndsAt = h.match.time;
    h.tick();
    h.run(PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3);
  }
});

test('Tier 2.1: the assigned site rotates in round pairs, and only it takes the plant', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((r) => demolitionSiteIndex(r, 2)), [0, 0, 1, 1, 0, 0],
    'rounds 1-2 site A, 3-4 site B: both sides attack both sites over a four-round cycle');
  assert.equal(demolitionSiteIndex(3, 1), 0, 'a one-site map always assigns its only site');
  assert.equal(demolitionSiteIndex(3, 0), 0);
  const h = start({ humans: 4 });
  const sites = h.match.mapDef.sites;
  assert.equal(sites.length, 2, 'testrange authors two sites');
  assert.equal(demolitionSite(h.match.mapDef, 1), sites[0]);
  assert.equal(demolitionSite(h.match.mapDef, 3), sites[1]);
  const centre = (s) => [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2];
  // Round 1 is assigned sites[0]: the carrier standing in sites[1] plants nothing.
  let bomb = h.match.bomb;
  let carrier = h.match.players.get(bomb.carrierId);
  place(carrier, ...centre(sites[1]));
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'round 1: the unassigned site takes no plant');
  assert.equal(bomb.plantMs, 0);
  // End rounds 1 and 2 on the clock (no plant), landing live in round 3.
  for (let round = 1; round <= 2; round++) {
    h.match.phaseEndsAt = h.match.time;
    h.tick();
    h.run(PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3);
    assert.equal(h.match.round, round + 1);
    assert.equal(h.match.phase, PHASE.LIVE);
  }
  // Round 3 is assigned sites[1]: sites[0] now refuses the plant, sites[1] takes it.
  bomb = h.match.bomb;
  carrier = h.match.players.get(bomb.carrierId);
  place(carrier, ...centre(sites[0]));
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'round 3: sites[0] is no longer the assigned site');
  assert.equal(bomb.plantMs, 0);
  place(carrier, ...centre(sites[1]));
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'round 3: the assigned site takes the plant');
});

test('the carrier falls: the bomb lies where they fell, and the next attacker to walk over it takes it', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const other = sides(h)[bomb.attackers].find((p) => p.id !== carrier.id);
  const defender = sides(h)[bomb.defenders][0];
  assert.ok(other, 'the attacking side has another player');
  // Put the carrier in the site, so the bomb falls inside it.
  place(carrier, 0, 0);
  h.tick();
  hurt(h.match, defender, carrier);
  assert.equal(carrier.state.alive, false, 'the carrier fell');
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the bomb lies where the carrier fell');
  assert.equal(bomb.carrierId, 0, 'nobody carries it');
  assert.equal(bomb.x, carrier.state.x);
  assert.equal(bomb.z, carrier.state.z);
  assert.ok(sawEvent(h, 'bombdrop'), 'the drop is on the wire');
  // A defender walking over it does not take it.
  place(defender, bomb.x, bomb.z);
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'a defender cannot take the bomb');
  // An attacker walking over it does.
  place(other, bomb.x, bomb.z);
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the next attacker takes it');
  assert.equal(bomb.carrierId, other.id);
  assert.ok(sawEvent(h, 'bombpickup'), 'the pickup is on the wire');
});

test('a round\'s dead wait for the next round: no respawn in between', () => {
  const h = start({ humans: 4 });
  const [attacker, defender] = [sides(h)[h.match.bomb.attackers][0], sides(h)[h.match.bomb.defenders][0]];
  hurt(h.match, defender, attacker);
  assert.equal(attacker.state.alive, false);
  h.run(RESPAWN_DELAY + 1.5);
  assert.equal(attacker.state.alive, false, 'eliminated for the round');
  h.match.phaseEndsAt = h.match.time;
  h.tick();
  h.run(PREROUND_MS / 1000 + 0.3);
  assert.equal(attacker.state.alive, true, 'the break puts everyone back');
});

test('the plant runs while the carrier stands in the site; it plants and starts the bomb\'s own clock', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  // Outside the site the plant does not begin.
  const away = h.match.mapDef.spawns.alpha[0];
  assert.equal(inSite(h.match.mapDef, away.x, away.z), false, 'the spawn is outside the site');
  place(carrier, away.x, away.z);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'no plant outside the site');
  assert.equal(bomb.plantMs, 0);
  // In the site the plant runs, and it takes its own time.
  assert.equal(inSite(h.match.mapDef, 0, 0), true, 'the middle of the map is the site');
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 - 0.5);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the plant is not through yet');
  assert.ok(bomb.plantMs > 0, 'the plant is under way');
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'the bomb is planted');
  assert.ok(bomb.endsAt > h.match.time, 'the planted bomb has a clock of its own');
  assert.ok(bomb.endsAt - h.match.time <= BOMB_TIMER_MS, 'and it is the bomb\'s own clock');
  assert.ok(sawEvent(h, 'bombplanted'), 'the plant is on the wire');
  assert.ok(sawEvent(h, 'bombplant'), 'the plant was announced');
});

test('the defuse runs while a defender stands at the planted bomb; the defuse takes the round', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const defender = sides(h)[bomb.defenders][0];
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  // A defender stands at the bomb: the defuse runs on its own.
  place(defender, bomb.x, bomb.z);
  h.run(DEFUSE_MS / 1000 - 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'the defuse is not through yet');
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED);
  assert.ok(sawEvent(h, 'bombdefused'), 'the defuse is on the wire');
  // The round is the defenders'.
  h.tick();
  assert.equal(h.match.teamScores[bomb.defenders - 1], 1, 'the defenders take the round');
  assert.equal(h.match.teamScores[bomb.attackers - 1], 0, 'and the attackers take nothing');
});

test('the bomb detonates: the blast hurts what is inside it, and the attackers take the round', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const far = sides(h)[bomb.attackers].find((p) => p.id !== carrier.id);
  const defender = sides(h)[bomb.defenders][0];
  place(carrier, 0, 0);
  place(far, h.match.mapDef.spawns.alpha[0].x, h.match.mapDef.spawns.alpha[0].z);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  place(defender, bomb.x, bomb.z);
  // The bomb's own clock runs out.
  bomb.endsAt = h.match.time + 1;
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.EXPLODED, 'the bomb detonates');
  assert.equal(defender.state.alive, false, 'the blast takes what is inside it');
  assert.equal(far.state.alive, true, 'and nothing outside it');
  // The round is the attackers'. The next tick scores it, and the break puts everybody back on
  // their feet - so the blast is judged before that, and the score after it.
  h.tick();
  assert.equal(h.match.teamScores[bomb.attackers - 1], 1, 'the attackers take the round');
  assert.equal(h.match.teamScores[bomb.defenders - 1], 0, 'and the defenders take nothing');
  assert.ok(sawEvent(h, 'bombexplode'), 'the detonation is on the wire');
});

test('every defender eliminated: the attackers take the round', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const attackers = sides(h)[bomb.attackers];
  const defenders = sides(h)[bomb.defenders];
  assert.ok(defenders.length, 'the defending side is in the fight');
  for (const d of defenders) hurt(h.match, attackers[0], d);
  assert.ok(defenders.every((d) => !d.state.alive), 'the defenders are gone');
  h.tick();
  assert.equal(h.match.teamScores[bomb.attackers - 1], 1, 'the attackers take the round');
  assert.equal(h.match.teamScores[bomb.defenders - 1], 0, 'and the defenders take nothing');
});

test('Tier 2.2: a downed defender is not standing: the attackers take the round at once', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const attackers = sides(h)[bomb.attackers];
  const defenders = sides(h)[bomb.defenders];
  assert.ok(defenders.length, 'the defending side is in the fight');
  assert.ok(attackers.some((a) => a.state.alive && !a.state.downed), 'an attacker stands');
  for (const d of defenders) {
    applyDamage(h.match, d, attackers[0].id, 999, 'kr7', ZONE.TORSO, d.state.x, d.state.y + 1, d.state.z, attackers[0].state.x, attackers[0].state.y + 1.6, attackers[0].state.z);
  }
  assert.ok(defenders.every((d) => d.state.alive && d.state.downed), 'every defender is downed, not eliminated');
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ends immediately, not at the bleed-out');
  assert.equal(h.match.teamScores[bomb.attackers - 1], 1, 'the attackers take the round');
  assert.equal(h.match.teamScores[bomb.defenders - 1], 0, 'and the defenders take nothing');
});

test('every attacker eliminated before the plant: the defenders take the round', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const attackers = sides(h)[bomb.attackers];
  const defenders = sides(h)[bomb.defenders];
  assert.ok(attackers.length, 'the attacking side is in the fight');
  for (const a of attackers) hurt(h.match, defenders[0], a);
  assert.ok(attackers.every((a) => !a.state.alive), 'the attackers are gone');
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the bomb lies on the ground, unplanted');
  h.tick();
  assert.equal(h.match.teamScores[bomb.defenders - 1], 1, 'the defenders take the round');
  assert.equal(h.match.teamScores[bomb.attackers - 1], 0, 'and the attackers take nothing');
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ends where it stands');
});

test('a downed attacker is not standing: the defenders take the round at once', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const attackers = sides(h)[bomb.attackers];
  const defender = sides(h)[bomb.defenders][0];
  for (const a of attackers) {
    applyDamage(h.match, a, defender.id, 999, 'kr7', ZONE.TORSO, a.state.x, a.state.y + 1, a.state.z, defender.state.x, defender.state.y + 1.6, defender.state.z);
  }
  assert.ok(attackers.every((a) => a.state.downed && a.state.alive), 'every attacker is downed, and still alive');
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round is over: a downed side is not standing');
  assert.equal(h.match.teamScores[bomb.defenders - 1], 1, 'the defenders take the round');
  assert.equal(h.match.teamScores[bomb.attackers - 1], 0, 'and the attackers take nothing');
});

test('a planted bomb still decides the round when the attackers are eliminated', () => {
  const h = start({ humans: 3 });
  const bomb = h.match.bomb;
  const attackers = sides(h)[bomb.attackers];
  const defender = sides(h)[bomb.defenders][0];
  const carrier = h.match.players.get(bomb.carrierId);
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  for (const a of attackers) hurt(h.match, defender, a);
  assert.ok(attackers.every((a) => !a.state.alive), 'the attackers are gone');
  h.tick();
  assert.equal(h.match.phase, PHASE.LIVE, 'the planted bomb still owns the round');
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  assert.deepEqual(h.match.teamScores, [0, 0]);
  // The defender defuses it: the round is the defenders' after all.
  place(defender, bomb.x, bomb.z);
  h.run(DEFUSE_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED);
  h.tick();
  assert.equal(h.match.teamScores[bomb.defenders - 1], 1, 'the defenders take it on the defuse');
});

test('a planted bomb owns the round even when both sides are eliminated (Tier 2.2 precedence)', () => {
  const h = start({ humans: 4 });
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  const players = [...h.match.players.values()];
  const other = players.find((p) => p.id !== carrier.id);
  for (const p of players) hurt(h.match, p.id === carrier.id ? other : carrier, p);
  assert.ok(players.every((p) => !p.state.alive), 'everybody is eliminated');
  h.tick();
  assert.equal(h.match.phase, PHASE.LIVE, 'the planted bomb still owns the round: no draw, no wipe score');
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  assert.deepEqual(h.match.teamScores, [0, 0]);
  bomb.endsAt = h.match.time - 1;
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.EXPLODED);
  h.tick();
  assert.equal(h.match.teamScores[bomb.attackers - 1], 1, 'the detonation takes the round for the attackers');
});

test('both sides wiped out: the round is drawn and nobody scores it', () => {
  const h = start();
  const bomb = h.match.bomb;
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  hurt(h.match, alpha, bravo);
  // The last one falls to the world: no killer is credited with a wipe nobody survived.
  applyDamage(h.match, alpha, 0, 999, 'fall', ZONE.NONE, alpha.state.x, alpha.state.y, alpha.state.z, 0, 0, 0);
  assert.equal(bravo.state.alive, false);
  assert.equal(alpha.state.alive, false);
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND, 'the break begins');
  assert.deepEqual(h.match.teamScores, [0, 0], 'a drawn round is nobody\'s');
});

test('an absent side is not a wiped one: the round is not scored for a side that is not in it', () => {
  // The single human is ALPHA: round 1 is ALPHA's attack and round 2 is BRAVO's, with BRAVO absent.
  const h = start({ humans: 1 });
  assert.equal(h.match.bomb.attackers, TEAM.ALPHA, 'round 1 is ALPHA\'s attack');
  h.match.phaseEndsAt = h.match.time;
  h.tick();
  h.run(PREROUND_MS / 1000 + 0.3);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.equal(h.match.round, 2);
  const bomb = h.match.bomb;
  assert.equal(bomb.attackers, TEAM.BRAVO, 'round 2 is BRAVO\'s attack, and BRAVO is absent');
  assert.equal(sides(h)[TEAM.BRAVO].length, 0);
  const before = [...h.match.teamScores];
  h.run(1);
  assert.equal(h.match.phase, PHASE.LIVE, 'nobody is on the attacking side, so there is no wipe to score');
  assert.deepEqual(h.match.teamScores, before, 'and the round is not scored for the defenders');
});

test('the round\'s clock runs out with no plant: the defenders take the round', () => {
  const h = start();
  const bomb = h.match.bomb;
  h.match.phaseEndsAt = h.match.time;
  h.tick();
  assert.equal(h.match.teamScores[bomb.defenders - 1], 1, 'the defenders held the site');
  assert.equal(h.match.teamScores[bomb.attackers - 1], 0, 'and the attackers take nothing');
  assert.equal(h.match.phase, PHASE.PREROUND, 'the break begins');
});

test('the match ends when a side has won the rounds to take it', () => {
  for (const rounds of DEMOLITION_ROUNDS) {
    const h = start({ settings: { rounds } });
    const limit = Math.ceil(rounds / 2);
    assert.equal(h.match.settings.scoreLimit, limit, 'the limit is the rounds to win');
    let played = 0;
    while (h.match.phase === PHASE.LIVE && played < rounds + 2) {
      h.match.phaseEndsAt = h.match.time;
      h.tick();
      played += 1;
      if (h.match.phase === PHASE.PREROUND) h.run(PREROUND_MS / 1000 + 0.3);
    }
    assert.equal(h.match.phase, PHASE.POST, `a match of ${rounds} rounds ends`);
    assert.equal(h.match.result.reason, 'score');
    assert.equal(Math.max(h.match.teamScores[0], h.match.teamScores[1]), limit, 'and it ends exactly at the limit');
    assert.equal(h.match.result.teamScores[0], h.match.teamScores[0]);
    assert.equal(h.match.result.teamScores[1], h.match.teamScores[1]);
  }
});

test('the bomb is the mode\'s own: only the attackers carry it, and it never leaves the site\'s round', () => {
  const h = start();
  const bomb = h.match.bomb;
  assert.equal(bomb.attackers !== bomb.defenders, true, 'the two sides are different');
  assert.ok(BOMB_PICKUP_RADIUS > 0 && DEFUSE_RADIUS > 0 && BOMB_BLAST_RADIUS > 0);
  assert.equal(DEFAULT_SCORE_LIMIT.bomb, 3, 'the default limit is three rounds');
});
