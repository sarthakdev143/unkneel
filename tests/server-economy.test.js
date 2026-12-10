// The economy on the server (CONTRACT 6.9): the credits a player earns round by round, the buy in the
// pre-round, the refund rule and the bots that buy too. The server is the only authority here: what a
// client says it can afford changes nothing, and what the server says it paid for is what the board
// shows. These are properties, not numbers fitted to one sample: the same rules must hold for every
// seed, every mode and every order of purchases.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { payRound, buyBotKit, botPick, openBuyPhase } from '../server/economy.js';
import { C2S } from '../shared/protocol.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, HEALTH_MAX, PREROUND_MS, RESPAWN_DELAY, SPAWN_SWAP_MS } from '../shared/constants.js';
import { swapOpen } from '../server/spawnSwap.js';
import {
  START_CREDITS, KILL_CREDITS, ROUND_WIN_CREDITS, ROUND_LOSS_CREDITS, ROUND_STREAK_CREDITS, ROUND_STREAK_LONG_CREDITS,
  CREDIT_CAP, BUY_SLOTS, priceOf, itemsFor, roundCredit,
} from '../shared/economy.js';

before(async () => {
  await initMaps({ build: true });
});

/** A match of one mode with a set of players, for the pay (the ledger is the server's own). */
function fakeMatch(players, mode = 'bomb') {
  return { mode: { id: mode }, players: new Map(players.map((p) => [p.id, p])) };
}

/** A player with a ledger, for the pay and the bots' shopping. */
function fakePlayer(id, team, { kills = 0, roundScore = 0, credits = START_CREDITS, isBot = false, loadout } = {}) {
  return {
    id, credits, lossStreak: 0, paid: { primary: 0, secondary: 0, tactical: 0 }, roundKillsBase: 0, roundScore,
    score: { kills },
    hasEntity: true,
    state: { team },
    room: { id, team, isBot, loadout: loadout || { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, conn: null },
  };
}

// ------------------------------------------------------------- the ledger ---

test('the buy phase opens with the starting credits, the kit the player brought, and nothing paid for it', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the match is in its pre-round');
  assert.equal(mp.credits, START_CREDITS, 'the balance is what the player started with');
  assert.equal(c.economy.length, 1, 'the player is told its ledger when the buy phase opens');
  const led = c.economy[0];
  assert.equal(led.credits, START_CREDITS);
  assert.equal(led.lossStreak, 0);
  assert.deepEqual(led.paid, { primary: 0, secondary: 0, tactical: 0 }, 'the kit the player brought is worth nothing back');
  assert.deepEqual(led.loadout, { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, 'the kit the player brought is the kit it carries');
  assert.equal(led.hasDefuseKit, false, 'no defuse kit carried at the open');
});

test('a purchase costs its price, moves the kit and the balance together, and the server says so', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  const price = priceOf('tactical', 'smoke');
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  c.drain();
  assert.equal(mp.credits, START_CREDITS - price, 'the balance is down by the price');
  assert.equal(mp.room.loadout.tactical, 'smoke', 'the kit carries the new item');
  const led = c.economy[c.economy.length - 1];
  assert.equal(led.credits, START_CREDITS - price, 'the server told the player its balance');
  assert.equal(led.paid.tactical, price, 'the server told the player what it paid');
  assert.equal(led.loadout.tactical, 'smoke', 'the server told the player its kit');
});

test('the refund rule: a swap costs the difference, and a swap that costs less gives the difference back', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  mp.credits = 6000;
  const dear = priceOf('primary', 'bulwark');
  const cheap = priceOf('primary', 'vesper');
  c.send(C2S.BUY, { slot: 'primary', id: 'bulwark' });
  c.drain();
  assert.equal(mp.credits, 6000 - dear, 'the first gun costs its price');
  c.send(C2S.BUY, { slot: 'primary', id: 'vesper' });
  c.drain();
  assert.equal(mp.credits, 6000 - dear + (dear - cheap), 'the cheaper gun gives the difference back');
  assert.equal(mp.room.loadout.primary, 'vesper');
  // And the other way: a dearer gun after a cheap one costs only the difference.
  c.send(C2S.BUY, { slot: 'primary', id: 'bulwark' });
  c.drain();
  assert.equal(mp.credits, 6000 - dear + (dear - cheap) - (dear - cheap), 'the balance is back where it was');
});

test('a purchase of the item already in that slot changes nothing and is not charged', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'primary', id: mp.room.loadout.primary });
  c.drain();
  assert.equal(mp.credits, before, 'nothing was charged');
  assert.equal(mp.paid.primary, 0, 'nothing was paid for it in this buy phase');
});

test('a purchase the balance cannot cover is refused and changes nothing', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  const before = mp.credits;
  const beforeKit = mp.room.loadout.primary;
  c.send(C2S.BUY, { slot: 'primary', id: 'bulwark' });
  c.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(mp.room.loadout.primary, beforeKit, 'the kit is untouched');
  assert.equal(c.conn.errors.length, 1, 'the player is told');
  assert.equal(c.conn.errors[0].code, 'NOT_ALLOWED');
});

test('an item that is not sold in that slot is refused', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'primary', id: 'p9' });
  c.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(c.conn.errors.length, 1);
  assert.equal(c.conn.errors[0].code, 'BAD_MESSAGE');
});

test('the buy phase is the pre-round: outside it, a purchase is refused', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.run(PREROUND_MS / 1000 + 0.5);
  const c = h.clients[0];
  const mp = h.player(c);
  assert.equal(h.match.phase, PHASE.LIVE, 'the round is live');
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  c.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(c.conn.errors.length, 1);
  assert.equal(c.conn.errors[0].code, 'NOT_ALLOWED');
});

/**
 * A player in the live round whose life has just begun: the spawn swap window is open, so the kit
 * can still change at once - the quick buy (6.9). The player is killed and comes back, because the
 * window opens at a spawn and the pre-round's own window is only the spawn protection's.
 * @param {any} h the harness @returns {any} the local MatchPlayer, alive with its window open
 */
function respawned(h) {
  h.run(PREROUND_MS / 1000 + 0.5);
  const c = h.clients[0];
  const mp = h.player(c);
  const killer = h.match.players.get(h.clients[1].id);
  mp.state.spawnProt = 0;
  applyDamage(h.match, mp, killer.id, 400, 'p9', 0, mp.state.x, mp.state.y + 1, mp.state.z, killer.state.x, killer.state.y + 1, killer.state.z);
  h.run(RESPAWN_DELAY + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE, 'the round is still live: a side is not wiped');
  assert.ok(mp.state.alive, 'the player is back in the world');
  assert.ok(swapOpen(h.match, mp), 'the spawn swap window is open: the first seconds of a life');
  return { c, mp };
}

test('the quick buy: in the spawn swap window a purchase applies at once', () => {
  const h = createHarness({ humans: 3, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  const { c, mp } = respawned(h);
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  c.drain();
  assert.equal(c.conn.errors.length, 0, 'the purchase inside the window is not refused');
  assert.equal(mp.credits, before - priceOf('tactical', 'smoke'), 'the balance paid the price');
  assert.equal(mp.room.loadout.tactical, 'smoke', 'the kit moved with the balance');
  assert.equal(mp.state.tactical, 'smoke', 'the tactical in the hands changed at once');
});

test('the quick buy ends with its window: a purchase after it is refused', () => {
  const h = createHarness({ humans: 3, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  const { c, mp } = respawned(h);
  h.run(SPAWN_SWAP_MS / 1000 + 0.2);
  assert.ok(!swapOpen(h.match, mp), 'the window has closed');
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  c.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(c.conn.errors.length, 1);
  assert.equal(c.conn.errors[0].code, 'NOT_ALLOWED');
  assert.equal(c.conn.errors[0].message, 'The buy phase is over.', 'the window is what closed it: not the credits');
});

test('a dead player\'s board: the kit they buy is the kit they spawn with', () => {
  const h = createHarness({ humans: 3, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.run(PREROUND_MS / 1000 + 0.5);
  const c = h.clients[0];
  const mp = h.player(c);
  const killer = h.match.players.get(h.clients[1].id);
  mp.state.spawnProt = 0;
  applyDamage(h.match, mp, killer.id, 400, 'p9', 0, mp.state.x, mp.state.y + 1, mp.state.z, killer.state.x, killer.state.y + 1, killer.state.z);
  h.tick();
  assert.equal(mp.state.alive, false, 'the player is dead');
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  c.drain();
  assert.equal(c.conn.errors.length, 0, 'the board of a dead player is a buy window');
  assert.equal(mp.credits, before - priceOf('tactical', 'smoke'), 'the balance paid the price');
  assert.equal(mp.room.loadout.tactical, 'smoke', 'the kit moved');
  h.runUntil(() => mp.state.alive, RESPAWN_DELAY + 2);
  assert.equal(mp.state.tactical, 'smoke', 'and the next life carries it');
});

test('the buy window closes with the round: a dead player cannot buy once the match is over', () => {
  const h = createHarness({ humans: 3, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.run(PREROUND_MS / 1000 + 0.5);
  const c = h.clients[0];
  const mp = h.player(c);
  const killer = h.match.players.get(h.clients[1].id);
  mp.state.spawnProt = 0;
  applyDamage(h.match, mp, killer.id, 400, 'p9', 0, mp.state.x, mp.state.y + 1, mp.state.z, killer.state.x, killer.state.y + 1, killer.state.z);
  h.tick();
  assert.equal(mp.state.alive, false, 'the player is dead');
  const before = mp.credits;
  // The match is over: the round is not live, so the dead player's board is closed with it.
  h.match.phase = PHASE.POST;
  c.send(C2S.BUY, { slot: 'tactical', id: 'smoke' });
  h.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(c.conn.errors.length, 1);
  assert.equal(c.conn.errors[0].code, 'NOT_ALLOWED');
  assert.equal(c.conn.errors[0].message, 'The buy phase is over.');
});

test('a mode with no economy has no buy phase at all', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  const before = mp.credits;
  c.send(C2S.BUY, { slot: 'primary', id: 'vesper' });
  c.drain();
  assert.equal(mp.credits, before, 'the balance is untouched');
  assert.equal(c.conn.errors.length, 1);
  assert.equal(c.conn.errors[0].code, 'NOT_ALLOWED');
});

// -------------------------------------------------------------- the pay ---

test('the round\'s pay: a win pays the most, a loss pays less, and a streak pays more the longer it runs', () => {
  const win = fakePlayer(1, 1);
  payRound(fakeMatch([win]), { team: 1, id: 0, draw: false });
  assert.equal(win.credits, START_CREDITS + ROUND_WIN_CREDITS, 'a win pays the round\'s credit');
  assert.equal(win.lossStreak, 0, 'a win clears the streak');

  const lose = fakePlayer(2, 2);
  payRound(fakeMatch([lose]), { team: 1, id: 0, draw: false });
  assert.equal(lose.credits, START_CREDITS + ROUND_LOSS_CREDITS, 'a loss pays the loss credit');
  assert.equal(lose.lossStreak, 1, 'a loss starts the streak');
  // The loss streak pays a ladder: the loss credit, then the streak credit for two and three in a
  // row, then the long credit for four and more. It never pays less than the round before.
  const ladderPlayer = fakePlayer(20, 2);
  const ladder = [];
  for (let i = 0; i < 5; i++) {
    // The balance is emptied first: the cap must not shorten the ladder (the cap has its own test).
    ladderPlayer.credits = 0;
    payRound(fakeMatch([ladderPlayer]), { team: 1, id: 0, draw: false });
    ladder.push(ladderPlayer.credits);
  }
  assert.deepEqual(ladder, [ROUND_LOSS_CREDITS, ROUND_STREAK_CREDITS, ROUND_STREAK_CREDITS, ROUND_STREAK_LONG_CREDITS, ROUND_STREAK_LONG_CREDITS], 'the loss streak pays the ladder');
  assert.equal(ladderPlayer.lossStreak, 5);
  // A streak of four pays the long credit; the bonus stops there.
  const streak = fakePlayer(3, 2);
  for (let i = 0; i < 4; i++) payRound(fakeMatch([streak]), { team: 1, id: 0, draw: false });
  assert.equal(streak.credits, Math.min(CREDIT_CAP, START_CREDITS + ROUND_LOSS_CREDITS + ROUND_STREAK_CREDITS * 2 + ROUND_STREAK_LONG_CREDITS), 'the streak of four pays the long credit, and the cap holds');
});

test('a drawn round is a round nobody won: it pays the loss credit and counts as a loss', () => {
  const p = fakePlayer(4, 1);
  payRound(fakeMatch([p]), { team: 0, id: 0, draw: true });
  assert.equal(p.credits, START_CREDITS + ROUND_LOSS_CREDITS);
  assert.equal(p.lossStreak, 1);
});

test('the kills scored in the round are paid for, and the balance never goes past the cap', () => {
  const p = fakePlayer(5, 1, { kills: 3, roundScore: 3 });
  payRound(fakeMatch([p]), { team: 1, id: 0, draw: false });
  assert.equal(p.credits, START_CREDITS + ROUND_WIN_CREDITS + KILL_CREDITS * 3, 'the round\'s kills are paid for');
  const rich = fakePlayer(6, 1, { credits: CREDIT_CAP });
  payRound(fakeMatch([rich]), { team: 1, id: 0, draw: false });
  assert.equal(rich.credits, CREDIT_CAP, 'the excess is lost, not banked');
});

test('the pay reaches the player: the round\'s end tells it the balance it carries into the next round', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.run(PREROUND_MS / 1000 + 0.5);
  const c = h.clients[0];
  const mp = h.player(c);
  const opponent = h.match.players.get(h.clients[1].id);
  // The round ends when a side is wiped out: with one a side, one death ends it.
  opponent.state.alive = true;
  opponent.state.health = HEALTH_MAX;
  opponent.state.spawnProt = 0;
  applyDamage(h.match, opponent, c.id, 400, 'p9', 0, opponent.state.x, opponent.state.y + 1, opponent.state.z, opponent.state.x, opponent.state.y + 1, opponent.state.z);
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND, 'the break opened');
  assert.ok(mp.credits > START_CREDITS, 'the winner was paid for the round');
  const led = c.economy[c.economy.length - 1];
  assert.equal(led.credits, mp.credits, 'the player was told the balance it carries into the next round');
});

// ----------------------------------------------------------- the bots ---

test('the bots buy too: the sidearm and the tactical, never the primary, and only what they can pay for', () => {
  const bot = fakePlayer(7, 1, { credits: 5000, isBot: true });
  const before = { ...bot.room.loadout };
  buyBotKit(bot, 3);
  assert.equal(bot.room.loadout.primary, before.primary,
    'the gun the roster gives a bot is the gun it plays with: it is never traded');
  for (const slot of BUY_SLOTS) {
    const item = bot.room.loadout[slot];
    if (item === before[slot]) continue;
    assert.equal(bot.paid[slot], priceOf(slot, item), `the ${slot} it bought was paid for at its price`);
    assert.ok(bot.paid[slot] <= 5000, `the ${slot} it bought is one it could afford`);
  }
  assert.ok(bot.credits >= 0, 'the balance never goes below zero');
  // The same bot in the same round buys the same thing: no dice anywhere in the server.
  const again = fakePlayer(7, 1, { credits: 5000, isBot: true });
  buyBotKit(again, 3);
  assert.deepEqual(again.room.loadout, bot.room.loadout, 'the same bot buys the same kit in the same round');
});

test('the bots do shop: over a roster and a few rounds the sidearm or the tactical changes', () => {
  let bought = 0;
  for (let id = 1; id <= 8; id++) {
    for (let round = 1; round <= 4; round++) {
      const bot = fakePlayer(id, 1, { credits: 5000, isBot: true });
      const before = { ...bot.room.loadout };
      buyBotKit(bot, round);
      assert.equal(bot.room.loadout.primary, before.primary, 'the primary is never traded');
      if (bot.room.loadout.secondary !== before.secondary || bot.room.loadout.tactical !== before.tactical) bought++;
    }
  }
  assert.ok(bought > 0, `the bots buy something (${bought} of 32 rounds)`);
});

test('a bot with no credits buys nothing it cannot pay for', () => {
  const bot = fakePlayer(8, 1, { credits: 0, isBot: true });
  const before = { ...bot.room.loadout };
  buyBotKit(bot, 1);
  assert.equal(bot.credits, 0, 'the balance is never below zero');
  for (const slot of BUY_SLOTS) assert.equal(bot.room.loadout[slot], before[slot], `the ${slot} is unchanged`);
});

test('the bot\'s pick is a pure function of its id, the round and the slot', () => {
  const items = itemsFor('primary');
  for (const round of [1, 2, 3]) {
    const a = botPick(11, round, 0, items);
    const b = botPick(11, round, 0, items);
    assert.deepEqual(a, b, 'the same inputs pick the same item');
    assert.ok(items.some((it) => it.id === a.id), 'the pick is one of the candidates');
  }
});

test('the pay and the shared table agree on what a round is worth', () => {
  for (const won of [true, false]) {
    const p = fakePlayer(12, 1);
    const before = p.credits;
    payRound(fakeMatch([p]), { team: won ? 1 : 2, id: 0, draw: false });
    assert.equal(p.credits - before, roundCredit(won, p.lossStreak), 'the server and the table pay the same');
  }
  // Every round of a streak pays what the table says for the streak it made.
  const streak = fakePlayer(13, 2);
  for (let i = 0; i < 4; i++) {
    streak.credits = 0;
    payRound(fakeMatch([streak]), { team: 1, id: 0, draw: false });
    assert.equal(streak.credits, roundCredit(false, streak.lossStreak), 'the streak pays what the table says');
  }
});

// ------------------------------------------------------- the defuse kit ---

test('F4: the defuse kit is one utility item at the shared price, sold in no loadout slot', () => {
  assert.equal(priceOf('utility', 'defusekit'), 400);
  assert.deepEqual(itemsFor('utility'), [{ id: 'defusekit', price: 400 }]);
  assert.equal(priceOf('utility', 'kr7'), -1, 'a gun is not a utility');
  assert.equal(priceOf('primary', 'defusekit'), -1, 'the kit is not a loadout gun');
  assert.equal(priceOf('tactical', 'defusekit'), -1, 'nor a tactical');
});

test('F4: buying the kit charges once, flags the holder and leaves the loadout alone', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  assert.equal(h.match.phase, PHASE.PREROUND, 'the buy phase is open');
  const c = h.clients[0];
  const mp = h.player(c);
  const loadoutBefore = { ...mp.room.loadout };
  c.send(C2S.BUY, { slot: 'utility', id: 'defusekit' });
  c.drain();
  assert.equal(mp.hasDefuseKit, true, 'the server flags the holder');
  const led = c.economy[c.economy.length - 1];
  assert.equal(led.hasDefuseKit, true, 'the ledger on the wire says the kit is carried (the buy board marks it, PROTOCOL 38)');
  assert.equal(mp.credits, START_CREDITS - 400, 'charged the price once');
  assert.deepEqual(mp.room.loadout, loadoutBefore, 'the kit is not a loadout slot: guns unchanged');
  // Buying it again in the same buy phase is a no-op, never a second charge.
  c.send(C2S.BUY, { slot: 'utility', id: 'defusekit' });
  c.drain();
  assert.equal(mp.credits, START_CREDITS - 400, 'no double charge');
  assert.equal(mp.hasDefuseKit, true);
});

test('F4: a player who cannot pay gets no kit and keeps every credit', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', botCount: 0, rounds: 5 } });
  h.tick();
  const c = h.clients[0];
  const mp = h.player(c);
  mp.credits = 100;
  c.send(C2S.BUY, { slot: 'utility', id: 'defusekit' });
  c.drain();
  assert.equal(mp.credits, 100);
  assert.notEqual(mp.hasDefuseKit, true, 'no flag without payment');
});

test('F4: the kit is forgotten when the next buy phase opens, and bots buy it too', () => {
  const p = fakePlayer(21, 1, { credits: 5000, isBot: true });
  buyBotKit(p, 1);
  assert.equal(p.hasDefuseKit, true, 'a bot that can pay buys the kit (utility slot)');
  const human = fakePlayer(22, 1);
  human.hasDefuseKit = true;
  human.paid = { primary: 100, secondary: 0, tactical: 0 };
  openBuyPhase(fakeMatch([human]));
  assert.equal(human.hasDefuseKit, false, 'the kit does not carry into the next buy phase unpurchased');
});
