// Bots playing the objectives (21c): the BotMatchApi.objective() view that
// tells a brain what the round is about, and the errand choice it drives
// (carrier to the site, nearest attacker to a dropped bomb, nearest defender
// to a planted one, everybody to the Stronghold site). Classic and Deathmatch
// must see no objective at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBotApi } from '../server/botApi.js';
import { ERRAND, objectiveGoal } from '../server/bots/errands.js';
import { BOMB_PICKUP_RADIUS, DEFUSE_RADIUS } from '../shared/constants.js';

const SITE = { id: 'crossing', name: 'THE CROSSING', min: [-4, 10], max: [4, 18] };
// Centre (0, 14).

function fakeMatch(modeId, bomb) {
  return {
    world: { sightLine: () => true },
    mapDef: { sites: [SITE], spawns: { alpha: [], bravo: [], ffa: [] } },
    mode: { id: modeId, isEnemy: (a, b) => a.team !== b.team },
    players: new Map(),
    botPlayers: [],
    smokes: [],
    projectiles: [],
    time: 1000,
    tick: 0,
    phase: 2,
    bomb,
    random: () => 0.5,
  };
}

const BOMB = {
  state: 'carried', carrierId: 3, x: 1, y: 2, z: 3,
  plantMs: 123, defuseMs: 456, defuseBy: 7, endsAt: 9999,
  attackers: 1, defenders: 2, plantedBy: 0, round: 1,
};

test('objective(): Demolition carries the bomb fields and the site rect, in one reused object', () => {
  const bomb = { ...BOMB };
  const api = createBotApi(fakeMatch('bomb', bomb));
  const o = api.objective();
  assert.equal(o.mode, 'bomb');
  assert.equal(o.state, 'carried');
  assert.equal(o.carrierId, 3);
  assert.deepEqual([o.x, o.y, o.z], [1, 2, 3]);
  assert.equal(o.plantMs, 123);
  assert.equal(o.defuseMs, 456);
  assert.equal(o.defuseBy, 7);
  assert.equal(o.endsAt, 9999);
  assert.equal(o.attackers, 1);
  assert.equal(o.defenders, 2);
  assert.equal(o.site, SITE, 'the site is the map rect itself ({id, name, min, max})');
  // Reused, and live: a change on the bomb shows on the next call.
  bomb.state = 'planted';
  bomb.endsAt = 4242;
  assert.equal(api.objective(), o, 'the same object every call');
  assert.equal(o.state, 'planted');
  assert.equal(o.endsAt, 4242);
});

test('objective(): Stronghold has the site and no bomb; Classic/Deathmatch have neither', () => {
  const hold = createBotApi(fakeMatch('sitehold', { ...BOMB })).objective();
  assert.equal(hold.mode, 'sitehold');
  assert.equal(hold.site, SITE);
  assert.equal(hold.state, '');
  assert.equal(hold.carrierId, 0);
  assert.equal(hold.attackers, 0);

  for (const mode of ['tdm', 'ffa']) {
    const o = createBotApi(fakeMatch(mode, { ...BOMB })).objective();
    assert.equal(o.mode, mode);
    assert.equal(o.site, null, `${mode}: no objective site`);
    assert.equal(o.state, '', `${mode}: no bomb state`);
  }

  // A match with no bomb object yet (the space between rounds) is zeros, not a throw.
  const bare = createBotApi(fakeMatch('bomb', undefined)).objective();
  assert.equal(bare.state, '');
  assert.equal(bare.carrierId, 0);
  assert.equal(bare.site, SITE);
});

/**
 * A minimal bot-shaped stand-in for objectiveGoal: the objective plus senses with the team-mates it has seen.
 * `seen` is the ids of the team-mates it remembers (all living team-mates when omitted; `[]` = none).
 * `players` is still the live list the senses were fed from (a brain never reads it for a position).
 * @param {number[]|null} [seen]
 */
function fakeBot(id, team, players, objective, seen = null) {
  const senses = {
    players,
    allies: 0,
    allyMemoryMs: 8000,
    allySeenAt: new Float64Array(256),
    allyX: new Float32Array(256),
    allyY: new Float32Array(256),
    allyZ: new Float32Array(256),
    allyDowned: new Uint8Array(256),
  };
  for (const p of players) {
    if (p.id === id || p.team !== team || !p.alive) continue;
    senses.allies++;
    if (seen && !seen.includes(p.id)) continue;
    senses.allySeenAt[p.id] = 1;
    senses.allyX[p.id] = p.x;
    senses.allyY[p.id] = p.y;
    senses.allyZ[p.id] = p.z;
    senses.allyDowned[p.id] = p.downed ? 1 : 0;
  }
  return {
    id,
    senses,
    api: { mode: objective.mode, objective: () => objective },
  };
}

function view(id, team, x, z, alive = true, downed = false) {
  return { id, team, alive, downed, x, y: 0, z };
}

function bombObjective(over) {
  return {
    mode: 'bomb', state: 'carried', carrierId: 0, x: 0, y: 0, z: 0,
    plantMs: 0, defuseMs: 0, defuseBy: 0, endsAt: 0, attackers: 1, defenders: 2, site: SITE,
    ...over,
  };
}

test('errand choice, Demolition carried: the carrier holds the site centre; a team-mate pushes its own patch of it', () => {
  const obj = bombObjective({ carrierId: 3 });
  const players = [view(3, 1, -20, 0), view(4, 1, -18, 2), view(7, 2, 20, 0)];
  const carrier = objectiveGoal(fakeBot(3, 1, players, obj), { team: 1, x: -20, y: 0, z: 0 });
  assert.equal(carrier.errand, ERRAND.HOLD, 'the carrier stays to plant (the plant runs while it stands in the site)');
  assert.equal(carrier.key, 'carrier');
  assert.deepEqual([carrier.x, carrier.z], [0, 14], 'site centre');

  const mate = objectiveGoal(fakeBot(4, 1, players, obj), { team: 1, x: -18, y: 0, z: 2 });
  assert.equal(mate.key, 'support');
  assert.ok(mate.x >= SITE.min[0] && mate.x <= SITE.max[0] && mate.z >= SITE.min[1] && mate.z <= SITE.max[1],
    `support goal (${mate.x}, ${mate.z}) is inside the site`);
  // Deterministic (no per-tick jitter) and spread by bot id, not one conga point.
  const again = objectiveGoal(fakeBot(4, 1, players, obj), { team: 1, x: -18, y: 0, z: 2 });
  assert.deepEqual([again.x, again.z], [mate.x, mate.z], 'the same goal every tick');
});

test('errand choice, Demolition dropped: only the nearest living attacker goes for the bomb', () => {
  // Bomb down at (10, 20): bot 5 is 2 m away, bot 6 (and a dead bot 4, closer still) are not the one.
  const obj = bombObjective({ state: 'dropped', carrierId: 0, x: 10, y: 1, z: 20 });
  const players = [
    view(4, 1, 10, 21, false),
    view(5, 1, 12, 20),
    view(6, 1, -10, 0),
    view(7, 2, 11, 20),
  ];
  const near = objectiveGoal(fakeBot(5, 1, players, obj), { team: 1, x: 12, y: 0, z: 20 });
  assert.equal(near.key, 'pickup');
  assert.deepEqual([near.x, near.y, near.z], [10, 1, 20], 'to the bomb itself, so the walk-over pickup lands');
  const far = objectiveGoal(fakeBot(6, 1, players, obj), { team: 1, x: -10, y: 0, z: 0 });
  assert.notEqual(far.key, 'pickup', 'the far attacker pushes the site instead of converging on the bomb');
  assert.equal(far.key, 'support');
  const dead = objectiveGoal(fakeBot(4, 1, players, obj), { team: 1, x: 10, y: 0, z: 21 });
  assert.notEqual(dead.key, 'pickup', 'a dead attacker is not the nearest for this errand');
});

test('errand choice, Demolition planted: only the nearest defender goes to defuse; held site otherwise', () => {
  const obj = bombObjective({ state: 'planted', carrierId: 0, x: 2, y: 0, z: 12, endsAt: 60000 });
  const players = [view(7, 2, 3, 12), view(8, 2, -15, 0), view(3, 1, 0, 14)];
  const near = objectiveGoal(fakeBot(7, 2, players, obj), { team: 2, x: 3, y: 0, z: 12 });
  assert.equal(near.key, 'defuse');
  assert.equal(near.errand, ERRAND.HOLD, 'defuse runs while it stands at the bomb');
  assert.deepEqual([near.x, near.z], [2, 12]);
  const far = objectiveGoal(fakeBot(8, 2, players, obj), { team: 2, x: -15, y: 0, z: 0 });
  assert.equal(far, null, 'other defenders keep their normal errands');

  // Not planted: the lowest-id living defender holds the site, the rest patrol as before.
  const open = bombObjective({ state: 'carried', carrierId: 3 });
  const holder = objectiveGoal(fakeBot(7, 2, players, open), { team: 2, x: 3, y: 0, z: 12 });
  assert.equal(holder.key, 'defhold');
  assert.equal(holder.errand, ERRAND.HOLD);
  assert.deepEqual([holder.x, holder.z], [0, 14]);
  const other = objectiveGoal(fakeBot(8, 2, players, open), { team: 2, x: -15, y: 0, z: 0 });
  assert.equal(other, null, 'one defender holds; the others are left to roam');
});

test('errand choice, Demolition dropped: a closer downed attacker does not take the pickup from a standing one', () => {
  // Bomb (10, 20); downed 4 is 2 m out, standing 5 is 4 m out, standing 6 is 5 m out
  // but nearest to the downed 4 (3 m), so revive (which outranks pickup) is 6's job.
  const obj = bombObjective({ state: 'dropped', carrierId: 0, x: 10, y: 1, z: 20 });
  const players = [
    view(4, 1, 12, 20, true, true),
    view(5, 1, 10, 24),
    view(6, 1, 15, 20),
    view(7, 2, 11, 20),
  ];
  const near = objectiveGoal(fakeBot(5, 1, players, obj), { team: 1, x: 10, y: 0, z: 24 });
  assert.equal(near && near.key, 'pickup', 'the nearest standing attacker fetches the bomb, not the downed one');
  assert.deepEqual([near.x, near.y, near.z], [10, 1, 20]);
  const rescuer = objectiveGoal(fakeBot(6, 1, players, obj), { team: 1, x: 15, y: 0, z: 20 });
  assert.equal(rescuer && rescuer.key, 'revive4', 'revive priority is unchanged: the nearest standing team-mate still goes to the downed ally');
});

test('errand choice, Demolition planted: a closer downed defender does not take the defuse from a standing one', () => {
  // Bomb (2, 12); downed 7 is 2 m out, standing 8 is 4 m out, standing 9 is 5 m out
  // but nearest to the downed 7 (3 m), so revive (which outranks defuse) is 9's job.
  const obj = bombObjective({ state: 'planted', carrierId: 0, x: 2, y: 0, z: 12, endsAt: 60000 });
  const players = [
    view(7, 2, 4, 12, true, true),
    view(8, 2, 2, 16),
    view(9, 2, 7, 12),
    view(3, 1, 0, 14),
  ];
  const near = objectiveGoal(fakeBot(8, 2, players, obj), { team: 2, x: 2, y: 0, z: 16 });
  assert.equal(near && near.key, 'defuse', 'the nearest standing defender goes to defuse, not the downed one');
  assert.deepEqual([near.x, near.z], [2, 12]);
  const rescuer = objectiveGoal(fakeBot(9, 2, players, obj), { team: 2, x: 7, y: 0, z: 12 });
  assert.equal(rescuer && rescuer.key, 'revive7', 'revive priority is unchanged');
});

test('errand choice, Demolition not planted: a lower-id downed defender does not take the site hold from a standing one', () => {
  // Downed 7 is the lowest-id defender; of the standing defenders 8 is the lowest,
  // and 9 (nearest the downed 7) owes the revive, so the site hold falls to 8.
  const obj = bombObjective({ state: 'carried', carrierId: 3 });
  const players = [
    view(7, 2, 3, 12, true, true),
    view(8, 2, -15, 0),
    view(9, 2, 4, 12),
    view(3, 1, -20, 0),
  ];
  const holder = objectiveGoal(fakeBot(8, 2, players, obj), { team: 2, x: -15, y: 0, z: 0 });
  assert.equal(holder && holder.key, 'defhold', 'the lowest-id standing defender holds the site, not the downed one');
  assert.deepEqual([holder.x, holder.z], [0, 14]);
  const rescuer = objectiveGoal(fakeBot(9, 2, players, obj), { team: 2, x: 4, y: 0, z: 12 });
  assert.equal(rescuer && rescuer.key, 'revive7', 'revive priority is unchanged');
});

test('errand choice, Stronghold: everybody\'s goal is the site, held on arrival, spread by bot id', () => {
  const obj = { mode: 'sitehold', state: '', carrierId: 0, x: 0, y: 0, z: 0, plantMs: 0, defuseMs: 0, defuseBy: 0, endsAt: 0, attackers: 0, defenders: 0, site: SITE };
  const players = [view(1, 1, -20, 0), view(2, 2, 20, 0)];
  const goals = [];
  for (const [id, team] of [[1, 1], [2, 2]]) {
    const goal = objectiveGoal(fakeBot(id, team, players, obj), { team, x: 0, y: 0, z: 0 });
    assert.equal(goal.key, 'sitehold');
    assert.equal(goal.errand, ERRAND.HOLD, 'hold inside: sole presence scores');
    assert.ok(goal.x >= SITE.min[0] && goal.x <= SITE.max[0] && goal.z >= SITE.min[1] && goal.z <= SITE.max[1],
      `goal (${goal.x}, ${goal.z}) is inside the site`);
    goals.push([goal.x, goal.z]); // _goal is reused: snapshot the point now
    const again = objectiveGoal(fakeBot(id, team, players, obj), { team, x: 0, y: 0, z: 0 });
    assert.deepEqual([again.x, again.z], [goal.x, goal.z], 'the same patch every tick');
  }
  assert.notDeepEqual(goals[0], goals[1], 'bots spread over the hill instead of piling on its centre');
});

test('errand choice, revive: two downed allies are covered by their nearest standing mates', () => {
  const obj = bombObjective({ carrierId: 5 });
  const players = [
    view(2, 1, 0, 10, true, true),
    view(9, 1, 20, 10, true, true),
    view(5, 1, 1, 10),
    view(6, 1, 19, 10),
  ];
  const a = objectiveGoal(fakeBot(5, 1, players, obj), { team: 1, x: 1, y: 0, z: 10 });
  assert.equal(a && a.key, 'revive2');
  const b = objectiveGoal(fakeBot(6, 1, players, obj), { team: 1, x: 19, y: 0, z: 10 });
  assert.equal(b && b.key, 'revive9', 'the second downed ally gets its nearest rescuer, not starved by the lowest-id rule');
});

test('errand choice, Demolition dropped: an unseen attacker is not overlooked — every standing attacker heads to the bomb, spread by id', () => {
  const obj = bombObjective({ state: 'dropped', carrierId: 0, x: 10, y: 1, z: 20 });
  const players = [view(5, 1, 11, 20), view(6, 1, -10, 0)];
  // Bot 6 has never seen 5: the live list still holds 5's true position, which must not be used.
  const far = objectiveGoal(fakeBot(6, 1, players, obj, []), { team: 1, x: -10, y: 0, z: 0 });
  assert.equal(far && far.key, 'pickup', 'a team-mate it never saw nearer the bomb does not take the pickup it never knew of');
  assert.ok(Math.hypot(far.x - 10, far.z - 20) <= BOMB_PICKUP_RADIUS, 'its own point is inside the pickup radius so the walk-over works');
  assert.ok(far.x !== 10 || far.z !== 20, 'not the exact bomb point');
  const farX = far.x; // _goal is reused: snapshot the point now
  const farZ = far.z;
  const near = objectiveGoal(fakeBot(5, 1, players, obj, []), { team: 1, x: 11, y: 0, z: 20 });
  assert.equal(near && near.key, 'pickup');
  assert.ok(Math.hypot(near.x - 10, near.z - 20) <= BOMB_PICKUP_RADIUS);
  assert.ok(near.x !== farX || near.z !== farZ, 'spread by bot id, not piled on one point');
});

test('errand choice, Demolition planted: with an unseen team-mate, every standing defender heads to the bomb, spread inside the defuse radius', () => {
  const obj = bombObjective({ state: 'planted', carrierId: 0, x: 2, y: 0, z: 12, endsAt: 60000 });
  const players = [view(7, 2, 3, 12), view(8, 2, -15, 0), view(9, 2, 7, 12), view(3, 1, 0, 14)];
  const far = objectiveGoal(fakeBot(8, 2, players, obj, []), { team: 2, x: -15, y: 0, z: 0 });
  assert.equal(far && far.key, 'defuse', 'a defender that saw nobody still knows the planted bomb is its job');
  assert.ok(Math.hypot(far.x - 2, far.z - 12) <= DEFUSE_RADIUS, 'own point inside the defuse radius');
  assert.ok(far.x !== 2 || far.z !== 12, 'not the exact bomb point');
  const farX = far.x; // _goal is reused: snapshot the point now
  const farZ = far.z;
  const one = objectiveGoal(fakeBot(7, 2, players, obj, []), { team: 2, x: 3, y: 0, z: 12 });
  assert.ok(one && one.key === 'defuse' && (one.x !== farX || one.z !== farZ), 'patches differ by bot id');
  // Seeing one team-mate is not seeing the whole team: still unknown, still own patches.
  const partial = objectiveGoal(fakeBot(8, 2, players, obj, [9]), { team: 2, x: -15, y: 0, z: 0 });
  assert.equal(partial && partial.key, 'defuse');
});

test('errand choice, Demolition not planted: with an unseen defender, every standing defender holds its own patch of the site', () => {
  const obj = bombObjective({ state: 'carried', carrierId: 3 });
  const players = [view(8, 2, -15, 0), view(9, 2, 4, 12), view(3, 1, -20, 0)];
  const holder = objectiveGoal(fakeBot(9, 2, players, obj, []), { team: 2, x: 4, y: 0, z: 12 });
  assert.equal(holder && holder.key, 'defhold', 'not left roaming because an unseen lower-id team-mate exists');
  assert.equal(holder.errand, ERRAND.HOLD);
  assert.ok(holder.x >= SITE.min[0] && holder.x <= SITE.max[0] && holder.z >= SITE.min[1] && holder.z <= SITE.max[1],
    'its own patch is inside the site');
  assert.ok(holder.x !== 0 || holder.z !== 14, 'not piled on the site centre');
});

test('errand choice, Demolition dropped: a team-mate last seen longer ago than the tier memory is forgotten, and fresh sight restores the election', () => {
  const obj = bombObjective({ state: 'dropped', carrierId: 0, x: 10, y: 1, z: 20 });
  const players = [view(5, 1, 11, 20), view(6, 1, -10, 0)];
  const bot = fakeBot(6, 1, players, obj, [5]);
  bot.senses.allyMemoryMs = 7000;
  bot.api.time = () => 100000;
  bot.senses.allySeenAt[5] = 90000; // seen 10 s ago: past the 7 s memory
  const stale = objectiveGoal(bot, { team: 1, x: -10, y: 0, z: 0 });
  assert.equal(stale && stale.key, 'pickup', 'a stale sighting does not make 6 defer to 5');
  bot.senses.allySeenAt[5] = 96000; // seen 4 s ago: fresh
  const fresh = objectiveGoal(bot, { team: 1, x: -10, y: 0, z: 0 });
  assert.equal(fresh && fresh.key, 'support', 'with 5 observed nearer the bomb, 6 pushes the site instead');
});

test('errand choice, revive: a downed team-mate the bot has not seen is not revived by telepathy', () => {
  const obj = bombObjective({ state: 'dropped', carrierId: 0, x: 10, y: 1, z: 20 });
  const players = [view(4, 1, 12, 20, true, true), view(5, 1, 10, 24), view(6, 1, 15, 20)];
  const bot = fakeBot(6, 1, players, obj, []);
  const goal = objectiveGoal(bot, { team: 1, x: 15, y: 0, z: 20 });
  assert.notEqual(goal && goal.key, 'revive4', 'no revive for a team-mate it never saw downed');
  assert.equal(goal && goal.key, 'pickup', 'it heads for the dropped bomb with the rest of the team it has not seen');
});

test('errand choice, Stronghold: near rotation the goal pre-positions on the next hill', () => {
  const players = [view(1, 1, -20, 0), view(2, 2, 20, 0)];
  const mk = (over, now) => ({
    id: 1,
    api: {
      mode: 'sitehold',
      objective: () => ({ mode: 'sitehold', state: '', carrierId: 0, x: 0, y: 0, z: 0, plantMs: 0, defuseMs: 0, defuseBy: 0, endsAt: 0, attackers: 0, defenders: 0, site: SITE, nextSite: { min: [-30, -30], max: [-20, -20] }, rotatesAt: 54000, inRelocation: false, ...over }),
      players: () => players,
      time: () => now,
    },
  });
  const soon = objectiveGoal(mk({}, 50000), { team: 1, x: 0, y: 0, z: 0 });
  assert.equal(soon && soon.key, 'sitehold-next', 'within 8 s of rotation: head to the next hill');
  assert.ok(soon.x >= -30 && soon.x <= -20 && soon.z >= -30 && soon.z <= -20, `pre-position (${soon.x}, ${soon.z}) is spread inside the next hill`);
  const far = objectiveGoal(mk({}, 10000), { team: 1, x: 0, y: 0, z: 0 });
  assert.equal(far && far.key, 'sitehold', 'rotation far away: hold the current hill');
  const relocating = objectiveGoal(mk({ inRelocation: true }, 10000), { team: 1, x: 0, y: 0, z: 0 });
  assert.equal(relocating && relocating.key, 'sitehold-next', 'during relocation: the next hill is the goal');
});

test('errand choice: modes without an objective, and brains handed an api with no objective(), see none', () => {
  const tdm = { mode: 'tdm', state: '', carrierId: 0, x: 0, y: 0, z: 0, plantMs: 0, defuseMs: 0, defuseBy: 0, endsAt: 0, attackers: 0, defenders: 0, site: null };
  const players = [view(1, 1, 0, 0)];
  assert.equal(objectiveGoal(fakeBot(1, 1, players, tdm), { team: 1, x: 0, y: 0, z: 0 }), null);
  // The fake arenas of the older bot suites have no objective() at all: no throw, no errand.
  const bare = { id: 1, api: { mode: 'tdm', players: () => players } };
  assert.equal(objectiveGoal(bare, { team: 1, x: 0, y: 0, z: 0 }), null);
  const noApi = { id: 1, api: null };
  assert.equal(objectiveGoal(noApi, { team: 1, x: 0, y: 0, z: 0 }), null);
});
