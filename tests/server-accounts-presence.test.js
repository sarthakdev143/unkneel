// Room presence with accounts: the lobby card fields of every player, equip
// and loadout slots checked on the server, ready, and play again.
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
  h.match.phaseEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
}

test('protocol: equip, saveLoadout, setReady and playAgain are client messages with checked fields', () => {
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

test('equip: an account equips an owned camo and the roster shows it; a guest gets NOT_ALLOWED with the sign-in message; an unowned id is refused', async () => {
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

  g.send(C2S.EQUIP, { kind: 'camo', id: 'stock' });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Sign in to keep your unlocks.' });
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

test('saveLoadout: level 4 has 1 slot (slot 1 refused), level 5 has 2; a guest is refused', async () => {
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
  g.send(C2S.SAVE_LOADOUT, { slot: 0, loadout: DEFAULT_LOADOUT });
  assert.deepEqual(g.conn.errors.at(-1), { code: ERR.NOT_ALLOWED, message: 'Sign in to keep your loadouts.' });
});

test('ready: setReady shows in roomState, is allowed in POST, and is cleared when the next match starts', async () => {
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
  b.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.equal(rowOf(h, b).ready, true, 'allowed on the end screen');
  b.send(C2S.SET_READY, { ready: false });
  assert.equal(rowOf(h, b).ready, false);
});

test('playAgain: in a public room a non-host request during POST starts the next match for both humans (same room code, both get matchStart); a second request while it loads changes nothing', async () => {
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
  for (const c of [host, other]) {
    assert.ok(c.order.includes(S2C.MATCH_START), 'both get matchStart');
    assert.equal(c.conn.roomCode, code);
  }
  const second = h.match.matchId;
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  assert.equal(h.match.matchId, second, 'the first request wins');
});

test('sit out (I5): in a public room, not ready on the end screen sits the next match out: the restart leaves that player in the room, out of the match and its load, with sittingOut in roomState; playAgain then seats them in the running match', async () => {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [host, other] = h.clients;
  endMatch(h);
  other.send(C2S.SET_READY, { ready: false });
  h.drain();
  assert.deepEqual(other.conn.errors, []);
  for (const c of h.clients) c.order.length = 0;
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.ok(host.order.includes(S2C.MATCH_START));
  assert.ok(!other.order.includes(S2C.MATCH_START), 'the player who cancelled is not pulled into loading');
  assert.equal(h.match.players.has(other.id), false);
  assert.equal(h.room.players.has(other.id), true, 'still in the room');
  assert.equal(rowOf(h, other).sittingOut, true);
  assert.equal(rowOf(h, host).sittingOut, false);
  assert.equal(other.room.players.find((p) => p.id === other.id).sittingOut, true, 'their own roomState says so');
  // The load does not wait for them.
  host.send(C2S.LOADED);
  h.drain();
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND);
  // Join match: seated in the running match, like a newcomer.
  other.order.length = 0;
  other.send(C2S.PLAY_AGAIN, { name: 'Other' });
  h.drain();
  assert.deepEqual(other.conn.errors, []);
  assert.ok(other.order.includes(S2C.MATCH_START));
  assert.equal(h.match.players.has(other.id), true);
  assert.equal(rowOf(h, other).sittingOut, false);
});

test('sit out (I5): one match only and only when asked: ready again takes it back; the natural return to the lobby clears it; a private room never sits anyone out', async () => {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [host, other] = h.clients;
  endMatch(h);
  other.send(C2S.SET_READY, { ready: false });
  other.send(C2S.SET_READY, { ready: true });
  h.drain();
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.equal(h.match.players.has(other.id), true, 'changed their mind: in');

  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
  endMatch(h);
  other.send(C2S.SET_READY, { ready: false });
  h.drain();
  // Nobody plays again: the room returns to its lobby by itself.
  h.runUntil(() => h.room.phase === 'lobby', 30);
  assert.equal(rowOf(h, other).sittingOut, false);
  host.send(C2S.START_MATCH);
  h.drain();
  assert.equal(h.match.players.has(other.id), true, 'the next match after the lobby includes them');

  const p = createHarness({ humans: 2 });
  const [phost, pother] = p.clients;
  endMatch(p);
  pother.send(C2S.SET_READY, { ready: false });
  phost.send(C2S.PLAY_AGAIN, { name: 'Host' });
  p.drain();
  assert.equal(p.match.players.has(pother.id), true, 'private: ready is the host signal, nobody sits out');
  assert.equal(rowOf(p, pother).sittingOut, false);
});

/** A public two-human room whose second human cancelled on the end screen and sits the restarted match out. */
function sitterRoom() {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [host, other] = h.clients;
  endMatch(h);
  other.send(C2S.SET_READY, { ready: false });
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.equal(rowOf(h, other).sittingOut, true);
  return { h, host, other };
}

test('sit out L2: a Cancel that races the restart is ignored quietly: no error, no roomState, and the player plays the next match too', () => {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [host, other] = h.clients;
  endMatch(h);
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.equal(h.match.phase, PHASE.LOADING, 'the room restarted');
  assert.equal(h.match.players.has(other.id), true, 'with them in it');
  // Their Cancel, sent on the end screen, arrives now.
  for (const c of h.clients) c.order.length = 0;
  other.send(C2S.SET_READY, { ready: false });
  h.drain();
  assert.deepEqual(other.conn.errors, [], 'no NOT_ALLOWED toast');
  assert.ok(!host.order.includes(S2C.ROOM_STATE) && !other.order.includes(S2C.ROOM_STATE), 'nothing changed, nothing sent');
  const record = h.room.players.get(other.id);
  assert.equal(!!record.sitOutNext, false, 'it does not bench them in the match after this one');
  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
  endMatch(h);
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.equal(h.match.players.has(other.id), true, 'in the next match as well');
});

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
  // The same on a private end screen racing the host's PLAY AGAIN.
  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
  endMatch(h);
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  member.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(member.conn.errors, []);
  assert.equal(h.match.players.has(member.id), true);
});

test('sit out L3: a host who cancelled and then starts from the public end screen plays the match it starts', () => {
  const h = createHarness({ humans: 2, settings: { isPublic: true } });
  const [host] = h.clients;
  endMatch(h);
  host.send(C2S.SET_READY, { ready: false });
  host.send(C2S.START_MATCH);
  h.drain();
  assert.deepEqual(host.conn.errors, []);
  assert.equal(h.match.phase, PHASE.LOADING);
  assert.equal(h.match.players.has(host.id), true, 'the host is in its match');
  assert.equal(rowOf(h, host).sittingOut, false);
});

test('sit out L4: a newcomer is placed by the players on the field, not by those sitting the match out', () => {
  const { h, host, other } = sitterRoom();
  assert.equal(rowOf(h, host).team, TEAM.ALPHA);
  assert.equal(rowOf(h, other).team, TEAM.BRAVO, 'the sitter keeps a BRAVO seat');
  const late = h.join('Charlie');
  assert.equal(rowOf(h, late).team, TEAM.BRAVO, 'BRAVO has nobody on the field: the newcomer goes there');
  assert.equal(h.match.players.has(late.id), true);
});

test('sit out L5: a stray LOADED from a player sitting the match out sends no roomState; a real one still does', () => {
  const { h, host, other } = sitterRoom();
  for (const c of h.clients) c.order.length = 0;
  other.send(C2S.LOADED);
  h.drain();
  assert.ok(!host.order.includes(S2C.ROOM_STATE) && !other.order.includes(S2C.ROOM_STATE), 'nothing changed, nothing sent');
  assert.deepEqual(other.conn.errors, []);
  host.send(C2S.LOADED);
  h.drain();
  assert.ok(host.order.includes(S2C.ROOM_STATE), 'the host loading is news');
  assert.equal(rowOf(h, host).loaded, true);
});

test('playAgain: in a private room the host restarts from POST and a non-host becomes ready', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts });
  const [host, other] = h.clients;
  endMatch(h);
  const first = h.match.matchId;
  other.send(C2S.PLAY_AGAIN, { name: 'Other' });
  h.drain();
  assert.equal(h.match.matchId, first, 'a guest of a private room does not restart it');
  assert.equal(rowOf(h, other).ready, true);
  host.send(C2S.PLAY_AGAIN, { name: 'Host' });
  h.drain();
  assert.notEqual(h.match.matchId, first);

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
