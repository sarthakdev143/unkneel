// One in the Chamber: the mode's rules on a small fake match.
//
// The fake is hand-built on purpose: the mode is not registered in the server yet (the integration
// owner does that), and a fake match keeps the test to the mode itself. The weapon half is the REAL
// shared sim (shared/sim/weaponSim.js), because the mode's one-round reload clamp is a claim about
// what that sim does with a reserve - a fake magazine would prove nothing.
//
// The tick order is the server's (server/match.js): the sim steps the player first, the mode's step
// runs after it. That order is what the clamp depends on, and the tests below walk it tick by tick.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chamber } from '../server/modes/chamber.js';
import { createPlayerState, createInputCmd, createSimOut, resetSimOut } from '../shared/playerState.js';
import { stepWeapons } from '../shared/sim/weaponSim.js';
import { BUTTON, DT, EQUIP_PHASE, PHASE, RELOAD, TEAM } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';

/** A MatchPlayer as the mode sees it: a body, a score, and the mode's own bookkeeping. */
function fakePlayer(id) {
  return {
    id,
    state: createPlayerState(id),
    hasEntity: true,
    score: { id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 },
    room: { id, name: `operator ${id}`, team: TEAM.NONE, isBot: false },
  };
}

/** A match as the mode sees it: the roster, the settings, the clock. */
function fakeMatch(players, settings = {}) {
  return {
    players: new Map(players.map((p) => [p.id, p])),
    settings: { scoreLimit: 5, timeLimit: 10, ...settings },
    phase: PHASE.LIVE,
    phaseEndsAt: 0,
    time: 0,
    teamScores: [0, 0],
    events: [],
    emit(ev) { this.events.push(ev); },
  };
}

const _out = createSimOut();

/**
 * One server tick of one operator: the real sim's weapon step, then the mode's step - the order
 * server/match.js runs them in. The buttons are held for this tick only (the sim reads the press
 * edges off the buttons the operator had before).
 * @param {any} match the fake match @param {any} player the operator @param {number} [buttons]
 * @returns {any} what the sim produced this tick
 */
function simTick(match, player, buttons = 0) {
  const cmd = createInputCmd();
  cmd.seq = player.state.lastSeq + 1;
  cmd.buttons = buttons;
  const out = resetSimOut(_out);
  stepWeapons(player.state, cmd, DT, out);
  player.state.prevButtons = cmd.buttons;
  player.state.lastSeq = cmd.seq;
  chamber.step(match);
  return out;
}

/** Run `n` ticks of the sim and the mode for `player`. */
function run(match, player, n, buttons = 0) {
  let out = null;
  for (let i = 0; i < n; i++) out = simTick(match, player, buttons);
  return out;
}

/** An operator armed and settled: the draw is over, the pistol is up. */
function armed(match, player, owned = 1) {
  player.chamberRounds = owned;
  chamber.armSpawn(player);
  run(match, player, 20);
  return player;
}

test('a fresh operator is armed with the P9 and exactly one round in the chamber', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  chamber.armSpawn(p);
  assert.equal(p.state.weapons[0], 'p9', 'the P9 in the first gun slot');
  assert.equal(p.state.weapons[1], 'p9', 'and in the second');
  assert.equal(p.state.slot, 0, 'the pistol is in the hands');
  assert.equal(p.state.switchTimer, WEAPONS.p9.drawTime, 'and it is drawing');
  assert.equal(p.state.ammo[0], 1, 'exactly one round in the chamber');
  assert.equal(p.state.reserve[0], 0, 'and nothing banked yet');
  assert.equal(p.state.tacticalCount, 0, 'no grenades');
  assert.equal(p.state.lethalCount, 0, 'no frags');
  assert.equal(p.chamberRounds, 1, 'the operator owns that one round');
  assert.equal(chamber.clampSlot(p), 0, 'the knife slot is out of reach');
});

test('a kill banks exactly one round for the killer and leaves the victim bank alone', () => {
  const killer = fakePlayer(1);
  const victim = fakePlayer(2);
  const match = fakeMatch([killer, victim]);
  chamber.armSpawn(killer);
  chamber.armSpawn(victim);
  victim.chamberRounds = 5;
  killer.score.kills = 1;
  victim.score.kills = 1;
  chamber.onKill(match, killer, victim, 'p9');
  assert.equal(killer.chamberRounds, 2, 'the killer banks one round');
  assert.equal(victim.chamberRounds, 5, "the victim's bank is untouched");
  chamber.step(match);
  assert.equal(killer.state.ammo[0], 1, 'and the chamber still holds its one round');
  assert.equal(killer.state.reserve[0], 1, 'the banked round sits in the reserve: the HUD reads 1 / 1');
  assert.equal(victim.state.reserve[0], 4, "the victim's bank is where it was");
});

test('a suicide banks nothing', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  chamber.armSpawn(p);
  p.score.kills = 1;
  chamber.onKill(match, p, p, 'p9');
  assert.equal(p.chamberRounds, 1, 'a suicide is not a kill to bank');
});

test('a reload with a bank of three chambers exactly one round, and the bank goes back to two', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  armed(match, p, 4);
  assert.equal(p.state.ammo[0], 1, 'one round in the chamber');
  assert.equal(p.state.reserve[0], 3, 'and three banked');

  // The operator fires its one round: the magazine is empty and the bank is untouched.
  simTick(match, p, BUTTON.FIRE);
  assert.equal(p.state.ammo[0], 0, 'the round in the chamber is spent');
  assert.equal(p.state.reserve[0], 3, 'the bank is untouched by the shot');
  assert.equal(p.chamberRounds, 3, 'and the owned total follows the round down');

  // The empty magazine reloads by itself (the sim starts it on the release).
  simTick(match, p, 0);
  assert.equal(p.state.reloadPhase, RELOAD.MAG, 'the empty magazine reloads by itself');
  assert.equal(p.state.reserve[0], 1, 'the reserve holds one round: the only one the reload may chamber');

  // Every tick of the reload the reserve holds exactly one round: the sim moves
  // min(reserve, magSize - ammo) into the magazine, and one is one round, not three.
  for (let i = 0; i < 200; i++) {
    simTick(match, p, 0);
    if (p.state.reloadPhase !== RELOAD.NONE) {
      assert.equal(p.state.reserve[0], 1, 'the reserve holds one round for the whole reload');
    }
  }
  assert.equal(p.state.reloadPhase, RELOAD.NONE, 'the reload is over');
  assert.equal(p.state.ammo[0], 1, 'exactly one round was chambered');
  assert.equal(p.state.reserve[0], 2, 'and the bank is two');
  assert.equal(p.chamberRounds, 3, 'the owned total is the chambered round and the bank');
});

test('a reload with a round already in the chamber throws that round away', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  armed(match, p, 4);
  assert.equal(p.state.ammo[0], 1);
  assert.equal(p.state.reserve[0], 3);
  // The operator reloads with a round still in the chamber: the chamber is a single-shot chamber,
  // so the round in it is thrown away to make room for the one the reload chambers.
  simTick(match, p, BUTTON.RELOAD);
  assert.equal(p.state.reloadPhase, RELOAD.MAG, 'the reload is running');
  assert.equal(p.state.reserve[0], 1, 'and the reserve holds one round for it');
  run(match, p, 200);
  assert.equal(p.state.ammo[0], 1, 'never more than one round in the chamber');
  assert.equal(p.state.reserve[0], 2, 'the bank is two: the thrown-away round is gone');
  assert.equal(p.chamberRounds, 3, 'and the owned total follows it down');
});

test('an operator with no rounds at all gets one free round on the spawn', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  p.chamberRounds = 0;
  chamber.armSpawn(p);
  assert.equal(p.chamberRounds, 1, 'the free round');
  assert.equal(p.state.ammo[0], 1, 'and it is in the chamber');
  assert.equal(p.state.reserve[0], 0, 'with nothing banked');
});

test('the bank survives the death: the next spawn arms the operator with it', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  armed(match, p, 4);
  p.chamberRounds = 3;
  chamber.armSpawn(p);
  assert.equal(p.chamberRounds, 3, 'the bank is still there');
  assert.equal(p.state.ammo[0], 1, 'one round in the chamber');
  assert.equal(p.state.reserve[0], 2, 'and the rest of the bank in the reserve');
});

test('there is no knife and no grenade: the counts are clear and the quick melee never strikes', () => {
  const p = fakePlayer(1);
  const match = fakeMatch([p]);
  armed(match, p, 1);
  assert.equal(p.state.tacticalCount, 0);
  assert.equal(p.state.lethalCount, 0);
  assert.equal(chamber.clampSlot(p), 0, 'the client may not ask for the knife');

  const thrown = simTick(match, p, BUTTON.LETHAL);
  assert.equal(thrown.equipStart, 0, 'there is nothing to throw');
  assert.equal(p.state.equipPhase, EQUIP_PHASE.NONE);

  const swing = simTick(match, p, BUTTON.MELEE);
  assert.equal(swing.meleeStart, true, 'the sim starts the quick melee');
  assert.equal(p.state.meleeTimer, 0, 'and the mode takes it away in the same tick');
  let struck = false;
  for (let i = 0; i < 120; i++) if (simTick(match, p, 0).meleeStrike) struck = true;
  assert.equal(struck, false, 'the swing never strikes');
});

test('the kill limit ends the match and the leader takes it', () => {
  const a = fakePlayer(1);
  const b = fakePlayer(2);
  const match = fakeMatch([a, b], { scoreLimit: 5 });
  a.score.kills = 5;
  b.score.kills = 3;
  const w = chamber.getWinner(match);
  assert.equal(w.done, true);
  assert.equal(w.reason, 'score');
  assert.equal(w.draw, false);
  assert.equal(w.winnerId, a.id);
});

test('on the clock the operator with the most kills takes it', () => {
  const a = fakePlayer(1);
  const b = fakePlayer(2);
  const match = fakeMatch([a, b], { scoreLimit: 5 });
  a.score.kills = 4;
  b.score.kills = 2;
  match.phaseEndsAt = 1000;
  match.time = 1000;
  const w = chamber.getWinner(match);
  assert.equal(w.done, true);
  assert.equal(w.reason, 'time');
  assert.equal(w.draw, false);
  assert.equal(w.winnerId, a.id);
});

test('a level score on the clock is a draw', () => {
  const a = fakePlayer(1);
  const b = fakePlayer(2);
  const match = fakeMatch([a, b], { scoreLimit: 5 });
  a.score.kills = 2;
  b.score.kills = 2;
  match.phaseEndsAt = 1000;
  match.time = 1000;
  const w = chamber.getWinner(match);
  assert.equal(w.done, true);
  assert.equal(w.reason, 'time');
  assert.equal(w.draw, true, 'two operators with as many kills is a draw');
  assert.equal(w.winnerId, 0, 'and nobody wins it');
});

test('the winner record is reused, never allocated per tick', () => {
  const a = fakePlayer(1);
  const match = fakeMatch([a]);
  assert.equal(chamber.getWinner(match), chamber.getWinner(match), 'the same object every time');
});
