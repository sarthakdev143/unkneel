// Room presence with accounts: the lobby card fields of every player, equip
// and loadout slots checked on the server, ready, play again and the summary.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, fakeConn } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { ACCOUNT_WRITES } from '../server/accounts/index.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, ERR, TEAM } from '../shared/constants.js';
import { C2S, S2C, validateClientMessage } from '../shared/protocol.js';
import { validateMessage } from '../server/validate.js';
import { totalXpFor } from '../shared/progression.js';
import { DEFAULT_LOADOUT, LOADOUT_PRESETS } from '../shared/loadouts.js';

before(async () => {
  await initMaps({ build: true });
});

const DAY = 86400000;
/** Profile pushes and room re-sends after an equip are coalesced to the next setImmediate (I2). */
const settle = () => new Promise((resolve) => setImmediate(resolve));
const rowOf = (h, c) => h.room.getState().players.find((p) => p.id === c.id);

/** Turn a harness client into a signed-in account (as a sign-in rebind would). */
function signIn(t, c, name) {
  const guestToken = t.accounts.bindHello({ id: -1, sessionProfileId: 0, sendMsg() {} }).guestToken;
  t.accounts.bindHello(c.conn, guestToken);
  const { profileId } = t.accounts.signInDev(name, guestToken);
  return profileId;
}

function endMatch(h) {
  h.run(PREROUND_MS / 1000 + 0.3);
  // The match's own clock ends the match (6.8): the phase's clock is the round's.
  h.match.matchEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
}

test('protocol: equip, saveLoadout, setReady, playAgain and backToRoom are client messages with checked fields', () => {
  for (const [t, ok, bad] of [
    [C2S.EQUIP, { kind: 'camo', id: 'sand' }, { kind: 'hat', id: 'sand' }],
    [C2S.SAVE_LOADOUT, { slot: 1, loadout: { primary: 'kr7' } }, { slot: 3, loadout: {} }],
    [C2S.SET_READY, { ready: true }, { ready: 'yes' }],
    [C2S.PLAY_AGAIN, { name: 'Rook' }, { name: 5 }],
  ]) {
    assert.equal(validateClientMessage({ t, ...ok }), null, t);
    assert.equal(validateMessage({ t, ...ok }), null, t);
    assert.ok(validateMessage({ t, ...bad }), `${t} refuses ${JSON.stringify(bad)}`);
  }
  assert.ok(validateMessage({ t: C2S.EQUIP, kind: 'camo', id: 'x'.repeat(65) }));
  assert.ok(validateMessage({ t: C2S.SAVE_LOADOUT, slot: 0 }), 'a loadout is required');
  assert.equal(validateMessage({ t: C2S.BACK_TO_ROOM }), null, 'backToRoom has no fields');
  // A buy's id is length-bounded before the catalogue lookup (CRITIQUE §15 N6): the frame cap bounds it on the
  // wire, but validateMessage is the server's own gate and names the limit.
  assert.equal(validateMessage({ t: C2S.BUY, slot: 'primary', id: 'kr7' }), null, 'a real buy validates');
  assert.ok(validateMessage({ t: C2S.BUY, slot: 'primary', id: 'x'.repeat(65) }), 'an overlong buy id is refused');
});

test('presence: roomState carries level, title, card, camo, supporter, guest and ready for every player', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, settings: { botCount: 1 }, accounts: t.accounts, start: false });
  const [g, acct] = h.clients;
  t.store.updateProfile(t.accounts.ensureProfile(g.conn), { xp: totalXpFor(3) });
  t.accounts.refresh(g.conn);
  const id = signIn(t, acct, 'Rook');
  t.store.updateProfile(id, { xp: totalXpFor(4) });
  assert.equal(t.accounts.equip(acct.conn.identity, 'camo', 'sand'), null);
  assert.equal(t.accounts.equip(acct.conn.identity, 'title', 't_rifleman'), null);
  await settle();
  h.room.broadcastState();
  h.drain();
  const players = g.room.players;
  const bot = players.find((p) => p.isBot);
  const pick = (p) => ({ level: p.level, title: p.title, card: p.card, camo: p.camo, supporter: p.supporter, guest: p.guest, ready: p.ready });
  assert.deepEqual(pick(bot), { level: 0, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: false, ready: false });
  assert.deepEqual(pick(players.find((p) => p.id === g.id)), { level: 3, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true, ready: false });
  assert.deepEqual(pick(players.find((p) => p.id === acct.id)), { level: 4, title: 'Rifleman', card: 'card_basic', camo: 'sand', supporter: false, guest: false, ready: false });

  // Without the accounts service a human is a level-1 guest card.
  const plain = createHarness({ humans: 1, start: false });
  const [p] = plain.clients;
  assert.deepEqual(pick(rowOf(plain, p)), { level: 1, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true, ready: false });
});

test('equip: an account equips an owned camo and the roster shows it; a guest equips what its level unlocked, with the same gates; an unowned id is refused', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [g, a] = h.clients;
  const id = signIn(t, a, 'Vik');
  h.drain();
  t.store.updateProfile(id, { xp: totalXpFor(6) });
  t.accounts.refresh(a.conn);
  a.send(C2S.EQUIP, { kind: 'camo', id: 'olive' });
  await settle();
  h.drain();
  assert.deepEqual(a.conn.errors, []);
  assert.equal(rowOf(h, a).camo, 'olive');
  assert.equal(g.room.players.find((p) => p.id === a.id).camo, 'olive', 'everyone in the room saw it');
  assert.equal(a.profile.equipped.camo, 'olive');
  assert.equal(t.store.getProfile(id).equipped.camo, 'olive');

  // A guest (CONTRACT 6.7): its row is the server's, keyed by its signed guest token, and its level
  // comes from the server's own XP, so it gets the gates an account gets. With nothing earned yet
  // (no row, level 1) it may wear Stock, which is what it wears: nothing to keep.
  g.send(C2S.EQUIP, { kind: 'camo', id: 'stock' });
  assert.deepEqual(g.conn.errors, []);
  // Its row waits for its first match that earns something (I1), so a level-1 pick it does not wear
  // (the Recruit title) could not be kept: its view does not offer it, and a send of it is refused.
  assert.deepEqual(t.accounts.profileView(g.conn.identity).owned.sort(), ['card_basic', 'stock'], 'only what it wears');
  g.send(C2S.EQUIP, { kind: 'title', id: 't_recruit' });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Play a match first to wear that.' });
  g.conn.errors.length = 0;
  g.send(C2S.EQUIP, { kind: 'camo', id: 'sand' });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Not unlocked yet.' }, 'Sand is level 3');
  const guestRow = t.store.createGuest(g.conn.identity.guestId, t.clock.now);
  t.store.updateProfile(guestRow.id, { xp: totalXpFor(6) });
  g.send(C2S.EQUIP, { kind: 'camo', id: 'olive' });
  await settle();
  h.drain();
  assert.equal(g.conn.errors.length, 1);
  assert.equal(t.store.getProfile(guestRow.id).equipped.camo, 'olive');
  assert.equal(rowOf(h, g).camo, 'olive', 'the roster shows the finish of a guest too');
  assert.equal(g.profile.equipped.camo, 'olive');
  g.send(C2S.EQUIP, { kind: 'camo', id: 'slate' });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Not unlocked yet.' }, 'Slate is level 9');
  a.send(C2S.EQUIP, { kind: 'camo', id: 'gilded' });
  assert.deepEqual(a.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Not unlocked yet.' });
  a.send(C2S.EQUIP, { kind: 'card', id: 'sand' });
  assert.equal(a.conn.errors.at(-1).message, 'Not unlocked yet.', 'a camo is not a card');
  a.send(C2S.EQUIP, { kind: 'title', id: 't_operator' });
  await settle();
  assert.equal(rowOf(h, a).title, 'Operator');
  a.send(C2S.EQUIP, { kind: 'title', id: '' });
  await settle();
  assert.equal(rowOf(h, a).title, '', 'an empty id clears the title');

  // Equip works outside a room too (the profile screen).
  const lone = fakeConn();
  lone.identity = { kind: 'account', profileId: id, guestId: '' };
  h.manager.handle(lone, { t: C2S.EQUIP, kind: 'card', id: 'card_grid' });
  assert.deepEqual(lone.errors, []);
  assert.equal(t.store.getProfile(id).equipped.card, 'card_grid');
});

test('equip: putting on what is already on writes nothing and sends nothing (I2)', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 1, accounts: t.accounts, start: false });
  const [a] = h.clients;
  const id = signIn(t, a, 'Same');
  t.store.updateProfile(id, { xp: totalXpFor(6) });
  assert.equal(t.accounts.equip(a.conn.identity, 'camo', 'olive'), null);
  await settle();
  h.drain();
  const writes = [];
  const update = t.store.updateProfile.bind(t.store);
  t.store.updateProfile = (pid, patch) => {
    writes.push(patch);
    return update(pid, patch);
  };
  const profilesBefore = a.order.filter((x) => x === S2C.PROFILE).length;
  const roomsBefore = a.order.filter((x) => x === S2C.ROOM_STATE).length;
  assert.equal(t.accounts.equip(a.conn.identity, 'camo', 'olive'), null);
  assert.equal(t.accounts.equip(a.conn.identity, 'title', ''), null, 'taking off what is not on');
  assert.equal(t.accounts.saveLoadout(a.conn.identity, 0, DEFAULT_LOADOUT), null);
  assert.equal(t.accounts.saveLoadout(a.conn.identity, 0, DEFAULT_LOADOUT), null);
  await settle();
  h.drain();
  assert.equal(writes.length, 1, 'only the first loadout save wrote');
  assert.equal(a.order.filter((x) => x === S2C.PROFILE).length, profilesBefore + 1);
  assert.equal(a.order.filter((x) => x === S2C.ROOM_STATE).length, roomsBefore, 'a loadout save re-sends no room');
});

test('equip and saveLoadout: at most ACCOUNT_WRITES writes per profile per window, across all its sockets; beyond that RATE_LIMIT (I2)', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Spammer');
  t.store.updateProfile(profileId, { xp: totalXpFor(20) });
  const identity = { kind: 'account', profileId, guestId: '' };
  const results = [];
  // Every call is a real change (sand, olive, sand, …): the no-op short-cut never applies.
  for (let i = 0; i < ACCOUNT_WRITES[0] + 2; i++) results.push(t.accounts.equip(identity, 'camo', i % 2 === 0 ? 'sand' : 'olive'));
  assert.deepEqual(results.slice(0, ACCOUNT_WRITES[0]), new Array(ACCOUNT_WRITES[0]).fill(null));
  assert.equal(results[ACCOUNT_WRITES[0]].code, ERR.RATE_LIMIT);
  assert.equal(t.accounts.saveLoadout(identity, 0, LOADOUT_PRESETS[2].loadout).code, ERR.RATE_LIMIT, 'one budget for every account write');
  const other = t.accounts.signInDev('Calm').profileId;
  t.store.updateProfile(other, { xp: totalXpFor(20) });
  assert.equal(t.accounts.equip({ kind: 'account', profileId: other, guestId: '' }, 'camo', 'sand'), null, 'another profile has its own budget');
});

test('prestige: refused below level 100, for accounts and row-less guests alike (6.7)', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Almost');
  t.store.updateProfile(profileId, { xp: totalXpFor(99) });
  const identity = { kind: 'account', profileId, guestId: '' };
  assert.deepEqual(t.accounts.prestige(identity), { code: ERR.NOT_ALLOWED, message: 'Prestige unlocks at level 100.' });
  assert.equal(t.store.getProfile(profileId).prestige, 0, 'a refusal writes nothing');
  // A guest that has earned nothing yet is level 1: the same refusal, no row made.
  assert.deepEqual(t.accounts.prestige({ kind: 'guest', profileId: 0, guestId: 'g'.repeat(32) }), { code: ERR.NOT_ALLOWED, message: 'Prestige unlocks at level 100.' });
  assert.equal(t.store.getByGuest('g'.repeat(32)), null, 'no row was created to refuse it');
  // No identity at all: the equip path's cannot-save refusal.
  assert.deepEqual(t.accounts.prestige(undefined), { code: ERR.NOT_ALLOWED, message: 'Your progress cannot be saved right now.' });
});

test('prestige: at level 100 it increments, keeps every XP point (overflow included) and leaves stats and supply grants alone; again means +1 again', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Centurion');
  const xp = totalXpFor(100) + 12345;
  t.store.updateProfile(profileId, { xp, matches: 210, wins: 100, kills: 500, deaths: 400 });
  t.store.grantSupplyUnlock(profileId, 'gilded');
  const identity = { kind: 'account', profileId, guestId: '' };
  assert.equal(t.accounts.profileView(identity).prestige, 0, 'the view exposes the counter at 0 before');

  assert.equal(t.accounts.prestige(identity), null);
  let row = t.store.getProfile(profileId);
  assert.equal(row.prestige, 1);
  assert.equal(row.xp, xp, 'the overflow past level 100 is kept, not spent');
  assert.deepEqual([row.matches, row.wins, row.kills, row.deaths], [210, 100, 500, 400], 'stats are untouched');
  assert.deepEqual(t.store.supplyUnlocks(profileId), ['gilded'], 'supply grants survive');
  const view = t.accounts.profileView(identity);
  assert.equal(view.level, 100, 'still level 100');
  assert.equal(view.prestige, 1, 'the view carries the new count');
  assert.ok(view.owned.includes('gilded'), 'the supply-owned finish is still owned');
  assert.ok(view.owned.includes('apex'), 'the level-100 finish unlocks by level and stays');

  assert.equal(t.accounts.prestige(identity), null, 'prestige is repeatable at level 100');
  row = t.store.getProfile(profileId);
  assert.equal(row.prestige, 2);
  assert.equal(row.xp, xp);
  assert.equal(t.accounts.profileView(identity).prestige, 2);

  // A guest with a row prestiges the same way (the equip path's row, adopted by its sockets).
  const grow = t.store.createGuest('h'.repeat(32), t.clock.now);
  t.store.updateProfile(grow.id, { xp: totalXpFor(100) });
  assert.equal(t.accounts.prestige({ kind: 'guest', profileId: 0, guestId: 'h'.repeat(32) }), null);
  assert.equal(t.store.getProfile(grow.id).prestige, 1);
});

test('equip: three changes in one loop turn send one profile per socket and one roomState per room (I2)', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [a, b] = h.clients;
  const id = signIn(t, a, 'Burst');
  t.store.updateProfile(id, { xp: totalXpFor(10) });
  await settle();
  h.drain();
  const count = (c, type) => c.order.filter((x) => x === type).length;
  const before = [count(a, S2C.PROFILE), count(a, S2C.ROOM_STATE), count(b, S2C.ROOM_STATE)];
  a.send(C2S.EQUIP, { kind: 'camo', id: 'sand' });
  a.send(C2S.EQUIP, { kind: 'card', id: 'card_grid' });
  a.send(C2S.EQUIP, { kind: 'title', id: 't_breacher' });
  h.drain();
  assert.equal(count(a, S2C.PROFILE), before[0], 'nothing yet: coalesced');
  await settle();
  h.drain();
  assert.deepEqual([count(a, S2C.PROFILE), count(a, S2C.ROOM_STATE), count(b, S2C.ROOM_STATE)], [before[0] + 1, before[1] + 1, before[2] + 1]);
  const card = b.room.players.find((p) => p.id === a.id);
  assert.deepEqual([card.camo, card.card, card.title], ['sand', 'card_grid', 'Breacher']);
});

test('saveLoadout: level 4 has 1 slot (slot 1 refused), level 5 has 2; a guest has the same slots by its level', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [g, a] = h.clients;
  const id = signIn(t, a, 'Ash');
  t.store.updateProfile(id, { xp: totalXpFor(4) });
  const second = LOADOUT_PRESETS[1].loadout;
  a.send(C2S.SAVE_LOADOUT, { slot: 0, loadout: DEFAULT_LOADOUT });
  assert.deepEqual(a.conn.errors, []);
  a.send(C2S.SAVE_LOADOUT, { slot: 1, loadout: second });
  assert.equal(a.conn.errors.at(-1).code, ERR.NOT_ALLOWED);
  assert.match(a.conn.errors.at(-1).message, /level 5/);
  t.store.updateProfile(id, { xp: totalXpFor(5) });
  a.send(C2S.SAVE_LOADOUT, { slot: 1, loadout: { ...second, primary: 'not-a-gun' } });
  assert.equal(a.conn.errors.length, 1);
  const saved = t.store.getProfile(id).loadouts;
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0], DEFAULT_LOADOUT);
  assert.notEqual(saved[1].primary, 'not-a-gun', 'the loadout went through sanitizeLoadout');
  await settle();
  h.drain();
  assert.equal(a.profile.loadouts.length, 2);
  // A guest: with nothing earned yet its one slot is the kit its browser keeps (nothing to save);
  // from level 5 its slots are on its row, as an account's.
  g.send(C2S.SAVE_LOADOUT, { slot: 0, loadout: DEFAULT_LOADOUT });
  assert.deepEqual(g.conn.errors, []);
  g.send(C2S.SAVE_LOADOUT, { slot: 1, loadout: second });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'That loadout slot unlocks at level 5.' });
  const guestRow = t.store.createGuest(g.conn.identity.guestId, t.clock.now);
  t.store.updateProfile(guestRow.id, { xp: totalXpFor(5) });
  g.send(C2S.SAVE_LOADOUT, { slot: 1, loadout: second });
  assert.equal(g.conn.errors.length, 1);
  assert.deepEqual(t.store.getProfile(guestRow.id).loadouts[1], { ...second });
  await settle();
  h.drain();
  assert.equal(g.profile.loadouts.length, 2);
  assert.equal(g.profile.loadoutSlots, 2);
});

test('ready: setReady shows in roomState in the lobby and is cleared when the next match starts; during a match or on a summary it changes nothing', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [a, b] = h.clients;
  b.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.equal(a.room.players.find((p) => p.id === b.id).ready, true);
  a.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
  assert.equal(rowOf(h, b).ready, false, 'cleared when the match starts');
  h.run(PREROUND_MS / 1000 + 0.3);
  // During a live match a ready changes nothing and says nothing (m5: it can only be a raced press).
  for (const c of h.clients) c.order.length = 0;
  b.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(b.conn.errors, [], 'no error during a live match');
  assert.ok(!a.order.includes(S2C.ROOM_STATE) && !b.order.includes(S2C.ROOM_STATE), 'and no roomState');
  assert.equal(rowOf(h, b).ready, false, 'not ready');
  endMatch(h);
  // On the summary it is not the player's word yet (the summary has no READY): nothing changes.
  b.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(b.conn.errors, []);
  assert.equal(rowOf(h, b).ready, false, 'not from the summary');
  b.send(C2S.BACK_TO_ROOM);
  b.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.equal(rowOf(h, b).ready, true, 'back in the lobby, ready works');
  b.send(C2S.SET_READY, { ready: false });
  assert.equal(rowOf(h, b).ready, false);
});

test('playAgain: on a public summary it starts the next match for that player only (same room code, matchStart to them alone); a second request changes nothing', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, settings: { isPublic: true }, accounts: t.accounts });
  const [host, other] = h.clients;
  endMatch(h);
  const code = h.room.code;
  const first = h.match.matchId;
  for (const c of h.clients) c.order.length = 0;
  other.send(C2S.PLAY_AGAIN, { name: 'Other' });
  h.drain();
  assert.deepEqual(other.conn.errors, []);
  assert.notEqual(h.match.matchId, first);
  assert.equal(h.match.phase, PHASE.LOADING);
  assert.ok(other.order.includes(S2C.MATCH_START), 'the player who pressed gets matchStart');
  assert.ok(!host.order.includes(S2C.MATCH_START), 'the other one stays on their summary');
  for (const c of [host, other]) assert.equal(c.conn.roomCode, code);
  assert.equal(rowOf(h, host).onSummary, true);
  assert.equal(rowOf(h, other).onSummary, false);
  const second = h.match.matchId;
  other.send(C2S.PLAY_AGAIN, { name: 'Other' });
  h.drain();
  assert.equal(h.match.matchId, second, 'a repeated press changes nothing');
  assert.deepEqual(other.conn.errors, []);
});

/** A public two-human room whose second human played again while the first stays on their summary. */
function readerRoom() {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [reader, player] = h.clients;
  endMatch(h);
  player.send(C2S.PLAY_AGAIN, { name: 'Player' });
  h.drain();
  assert.equal(rowOf(h, reader).onSummary, true);
  return { h, reader, player };
}

test('ready m5: a READY UP that races the host\'s start is ignored quietly too: no error, no roomState, and the member plays', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [host, member] = h.clients;
  // Private room: the host starts just as the member's READY UP is on its way.
  host.send(C2S.START_MATCH);
  h.drain();
  assert.equal(h.match.phase, PHASE.LOADING);
  for (const c of h.clients) c.order.length = 0;
  member.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(member.conn.errors, [], 'no "Ready works in the lobby" toast');
  assert.ok(!host.order.includes(S2C.ROOM_STATE) && !member.order.includes(S2C.ROOM_STATE), 'nothing changed, nothing sent');
  assert.equal(rowOf(h, member).ready, false);
  assert.equal(h.match.players.has(member.id), true, 'they are in the match');
  // The same after a match: both back in the room, the host's START racing the READY UP.
  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
  endMatch(h);
  host.send(C2S.BACK_TO_ROOM);
  member.send(C2S.BACK_TO_ROOM);
  host.send(C2S.START_MATCH);
  h.drain();
  member.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(member.conn.errors, []);
  assert.equal(h.match.players.has(member.id), true);
});

test('L3: a host still on their summary who starts the match (from the lobby) plays the match it starts', () => {
  const h = createHarness({ humans: 2 });
  const [host, member] = h.clients;
  endMatch(h);
  assert.equal(rowOf(h, host).onSummary, true);
  host.send(C2S.START_MATCH);
  h.drain();
  assert.deepEqual(host.conn.errors, []);
  assert.equal(h.match.phase, PHASE.LOADING);
  assert.equal(h.match.players.has(host.id), true, 'the host is in its match');
  assert.equal(rowOf(h, host).onSummary, false);
  assert.equal(h.match.players.has(member.id), false, 'the member, still on their summary, is not pulled in');
});

test('L4: a newcomer is placed by the players on the field, not by those still on their summary', () => {
  const { h, reader, player } = readerRoom();
  assert.equal(rowOf(h, reader).team, TEAM.ALPHA);
  assert.equal(rowOf(h, player).team, TEAM.BRAVO);
  const late = h.join('Charlie');
  assert.equal(rowOf(h, late).team, TEAM.ALPHA, 'ALPHA has nobody on the field: the newcomer goes there');
  assert.equal(h.match.players.has(late.id), true);
  assert.equal(h.match.players.has(reader.id), false);
});

test('L5: a stray LOADED from a player on their summary sends no roomState; a real one still does', () => {
  const { h, reader, player } = readerRoom();
  for (const c of h.clients) c.order.length = 0;
  reader.send(C2S.LOADED);
  h.drain();
  assert.ok(!player.order.includes(S2C.ROOM_STATE) && !reader.order.includes(S2C.ROOM_STATE), 'nothing changed, nothing sent');
  assert.deepEqual(reader.conn.errors, []);
  player.send(C2S.LOADED);
  h.drain();
  assert.ok(player.order.includes(S2C.ROOM_STATE), 'the player loading is news');
  assert.equal(rowOf(h, player).loaded, true);
});

test('playAgain: in a private room it is refused (BACK TO ROOM is the summary\'s way back); out of any room it is a Quick Play', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts });
  const [host, other] = h.clients;
  endMatch(h);
  const played = h.room.matchesPlayed;
  for (const c of [host, other]) c.send(C2S.PLAY_AGAIN, { name: c.name });
  h.drain();
  assert.deepEqual([...host.conn.errors, ...other.conn.errors].map((e) => e.code), [ERR.NOT_ALLOWED, ERR.NOT_ALLOWED]);
  assert.equal(h.room.matchesPlayed, played, 'nobody started anything');
  assert.equal(rowOf(h, other).ready, false);

  // Out of any room, play again is a Quick Play.
  const loner = fakeConn();
  t.accounts.bindHello(loner);
  h.manager.handle(loner, { t: C2S.PLAY_AGAIN, name: 'Loner' });
  assert.ok(loner.roomCode, 'it found or opened a room');
  assert.ok(h.manager.get(loner.roomCode).settings.isPublic);
});

test('refresh: a sign-in rebind re-broadcasts the room with the account cosmetics', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [a, b] = h.clients;
  const { profileId } = t.accounts.signInDev('Kade');
  t.store.updateProfile(profileId, { xp: totalXpFor(7), equipped: { title: 't_pointman' } });
  // a's browser signs in to the account that already exists: its guest is rebound in place.
  const before = b.order.filter((x) => x === S2C.ROOM_STATE).length;
  const out = t.accounts.signInDev('Kade', null);
  assert.equal(out.profileId, profileId);
  t.accounts.rebindGuest(a.conn.identity.guestId, profileId);
  h.drain();
  assert.ok(b.order.filter((x) => x === S2C.ROOM_STATE).length > before, 'the room was re-sent');
  const card = b.room.players.find((p) => p.id === a.id);
  assert.deepEqual([card.level, card.title, card.guest], [7, 'Pointman', false]);
  t.clock.now += DAY;
});
