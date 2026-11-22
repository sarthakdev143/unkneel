// The first match and the skill curve on the server (CONTRACT 6.1 Quick Play, 6.5 bot tiers, 6.7
// "Skill rating"): a new profile's first Quick Play is a guided match against recruit bots only;
// a matchmade match's bots follow the humans' hidden rating; Quick Play prefers the closest
// rating; the rating moves after a counted, matchmade match only, survives a guest merge, and is
// never on the wire.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { fakeConn } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { Store, loadSqlite } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';
import { RATING, BOT_RATING } from '../server/accounts/rating.js';
import { killPlayer } from '../server/scoring.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, S2C, decode } from '../shared/protocol.js';
import { PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function world({ accounts = true, overrides = {} } = {}) {
  const t = accounts ? await testAccounts(overrides) : null;
  const clock = { t: 5000.01 };
  const manager = new RoomManager({ now: () => clock.t, random: mulberry32(77), accounts: t ? t.accounts : null });
  if (t) t.accounts.onIdentityChanged = (conn) => manager.refreshPlayer(conn);
  const w = {
    t, manager, clock,
    pump(seconds) {
      const n = Math.round((seconds * 1000) / TICK_MS);
      for (let i = 0; i < n; i++) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
      }
    },
    /** A browser saying hello as a brand-new guest. */
    guest() {
      const conn = fakeConn();
      if (t) t.accounts.bindHello(conn);
      return conn;
    },
    /** A guest with a row that has played and is rated `rating`. */
    rated(rating, matches = 12) {
      const conn = w.guest();
      const id = t.accounts.ensureProfile(conn);
      t.store.updateProfile(id, { rating, ratingRd: RATING.MIN_RD, matches, ratedMatches: matches });
      t.accounts.refresh(conn);
      return conn;
    },
    /** Quick Play, loaded, through the pre-round: the room. */
    play(conn, name = 'Player') {
      manager.handle(conn, { t: C2S.QUICK_PLAY, name });
      const room = manager.get(conn.roomCode);
      if (!room) throw new Error(`no room: ${JSON.stringify(conn.errors)}`);
      manager.handle(conn, { t: C2S.LOADED });
      return room;
    },
    live(room) {
      w.pump(PREROUND_MS / 1000 + 0.5);
      assert.equal(room.match.phase, PHASE.LIVE);
    },
    /** End a match by time; `ageMs` more live play for everyone in it first (the counted rule). */
    async finish(room, ageMs = 130000) {
      const m = room.match;
      m.liveStartedAt -= ageMs;
      for (const p of m.players.values()) p.joinedAt -= ageMs;
      m.phaseEndsAt = m.time + 20;
      for (let i = 0; i < 20 && m.phase !== PHASE.POST; i++) w.pump(0.1);
      assert.equal(m.phase, PHASE.POST);
      await settle();
      return m;
    },
    row(conn) {
      const idn = conn.identity;
      return idn.profileId > 0 ? t.store.getProfile(idn.profileId) : t.store.getByGuest(idn.guestId);
    },
  };
  return w;
}

const bots = (room) => [...room.match.players.values()].filter((p) => p.room.isBot);
const tiers = (room) => new Set(bots(room).map((p) => p.botDifficulty));
const me = (room, conn) => room.match.players.get(conn.playerId);

/** `n` kills by `killer` on bots of the other team (deaths for them), `d` deaths of the killer to a bot. */
function score(room, conn, n, d = 0) {
  const m = room.match;
  const k = me(room, conn);
  const foes = bots(room).filter((p) => p.room.team !== k.room.team);
  for (let i = 0; i < n; i++) {
    const v = foes[i % foes.length];
    killPlayer(m, v, k.id, 'kr7', false, v.state.x, v.state.y, v.state.z);
  }
  for (let i = 0; i < d; i++) killPlayer(m, k, foes[i % foes.length].id, 'kr7', false, k.state.x, k.state.y, k.state.z);
}

test('a new profile\'s first PLAY is a guided match: a fresh public room, recruit bots only, that Quick Play never seats anybody else in', async () => {
  const w = await world();
  const a = w.guest();
  assert.equal(a.skill.matches, 0, 'the server knows this guest is new');
  const room = w.play(a, 'Newbie');
  assert.equal(room.settings.isPublic, true);
  assert.equal(room.quickPlay, true);
  assert.equal(room.match.guided, true);
  assert.deepEqual(tiers(room), new Set(['recruit']));
  assert.equal(bots(room).length, 7);
  // A seasoned player arriving now gets a match of their own, not the newcomer's.
  const b = w.rated(1300);
  const other = w.play(b, 'Seasoned');
  assert.notEqual(other, room);
  assert.equal(other.match.guided, false);
  // …and so does another newcomer: their own guided match.
  const c = w.guest();
  const third = w.play(c, 'Newbie Two');
  assert.ok(third !== room && third !== other);
  assert.equal(third.match.guided, true);
});

test('a guided match has recruit bots whatever the rating says (a profile with no counted match yet, rated high by a merge)', async () => {
  const w = await world();
  const a = w.guest();
  const id = w.t.accounts.ensureProfile(a);
  w.t.store.updateProfile(id, { rating: 1600, ratingRd: RATING.MIN_RD, ratedMatches: 9, matches: 0 });
  w.t.accounts.refresh(a);
  const room = w.play(a);
  assert.equal(room.match.guided, true);
  assert.deepEqual(tiers(room), new Set(['recruit']));
});

test('a newcomer is never stranded: when no room of its own can be opened (its address has 4 open), it joins a running match instead, with no error', async () => {
  const w = await world();
  const host = w.rated(1100);
  const open = w.play(host, 'Host');
  const newcomers = [];
  for (let i = 0; i < 5; i++) {
    const conn = fakeConn('10.0.0.9');
    w.t.accounts.bindHello(conn);
    newcomers.push(conn);
    w.manager.handle(conn, { t: C2S.QUICK_PLAY, name: `New ${i}` });
  }
  const roomsOf = newcomers.map((c) => w.manager.get(c.roomCode));
  for (let i = 0; i < 4; i++) assert.equal(roomsOf[i].match.guided, true, `newcomer ${i}: a guided room of its own`);
  assert.equal(roomsOf[4]?.code, open.code, 'the fifth: the running match there is');
  assert.deepEqual(newcomers[4].errors, [], 'and it was told nothing went wrong');
  // With nothing to join, the refusal is the one it always was.
  const w2 = await world();
  const lone = [];
  for (let i = 0; i < 5; i++) {
    const conn = fakeConn('10.0.0.7');
    w2.t.accounts.bindHello(conn);
    lone.push(conn);
    w2.manager.handle(conn, { t: C2S.QUICK_PLAY, name: `Lone ${i}` });
  }
  // The first four's guided matches take nobody; the fifth has no room to open and nothing to join.
  assert.equal(lone[4].roomCode, null);
  assert.match(lone[4].errors.map((e) => e.message).join(' '), /already has 4 rooms open/);
});

test('the guided flag lasts one match: the room\'s next match is an ordinary matchmade one that others can join', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a);
  w.live(room);
  await w.finish(room);
  assert.equal(w.row(a).matches, 1, 'the guided match counted');
  assert.equal(a.skill.matches, 1, 'the cached skill was refreshed after the record');
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Player' });
  assert.equal(w.manager.get(a.roomCode), room, 'nobody else around: the same room plays again');
  assert.equal(room.match.guided, false);
  const b = w.rated(900);
  assert.equal(w.play(b), room, 'Quick Play may seat others there now');
});

test('the server makes a guided match only when it knows the profile is new: no accounts, a dead store, or a played profile play as before', async () => {
  const none = await world({ accounts: false });
  const a = none.guest();
  const ra = none.play(a);
  assert.equal(ra.match.guided, false);
  const b = none.guest();
  assert.equal(none.play(b), ra, 'without accounts two Quick Plays still share a match');
  assert.deepEqual(tiers(ra), new Set(['regular']), 'no rating known: the room setting (regular), as before');

  const dead = await world({ overrides: { store: null } });
  const c = dead.guest();
  assert.equal(c.skill, null, 'no store: nothing is known');
  const rc = dead.play(c);
  assert.equal(rc.match.guided, false);
  const d = dead.guest();
  assert.equal(dead.play(d), rc);

  const live = await world();
  const e = live.rated(1000, 4);
  assert.equal(live.play(e).match.guided, false);
});

test('matchmade bots follow the humans: recruit for a low rating, regular in the middle, veteran at the top; a mix in between', async () => {
  // Each in a world of its own (a second Quick Play would join the first's match).
  const w = await world();
  const low = w.play(w.rated(RATING.START));
  assert.deepEqual(tiers(low), new Set(['recruit']));
  const w1 = await world();
  const mid = w1.play(w1.rated(BOT_RATING.regular + 50));
  assert.deepEqual(tiers(mid), new Set(['regular']));
  const w2 = await world();
  const top = w2.play(w2.rated(BOT_RATING.veteran + 200));
  assert.deepEqual(tiers(top), new Set(['veteran']));
  const w3 = await world();
  const between = w3.play(w3.rated((BOT_RATING.regular + BOT_RATING.veteran) / 2 + 50));
  assert.deepEqual(tiers(between), new Set(['regular', 'veteran']), 'between two marks: some of each');
});

test('mixed humans: the bots follow their average, and a bot that comes in mid-match follows the humans then', async () => {
  const w = await world();
  const a = w.rated(BOT_RATING.veteran + 300);
  const room = w.play(a);
  assert.deepEqual(tiers(room), new Set(['veteran']));
  // Five low-rated people join (each takes a bot's seat once the room is full).
  for (let i = 0; i < 5; i++) assert.equal(w.play(w.rated(RATING.START - 300)), room);
  assert.equal(room.players.size, 12);
  // a leaves: a bot backfills the seat, set from the five alone now.
  const before = new Set(bots(room));
  w.manager.handle(a, { t: C2S.LEAVE_ROOM });
  const added = bots(room).filter((p) => !before.has(p));
  assert.equal(added.length, 1, 'one bot took the seat');
  assert.equal(added[0].botDifficulty, 'recruit');
});

test('rooms people make keep their own bot setting: a private room\'s veterans stay veterans for a newcomer; a host\'s public room too', async () => {
  const w = await world();
  const a = w.guest();
  w.manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Host', settings: { mapId: 'testrange', botCount: 5, botDifficulty: 'veteran' } });
  const priv = w.manager.get(a.roomCode);
  assert.equal(priv.settings.isPublic, false);
  w.manager.handle(a, { t: C2S.START_MATCH });
  assert.deepEqual(tiers(priv), new Set(['veteran']));
  assert.equal(priv.match.matchmade, false);
  const b = w.guest();
  w.manager.handle(b, { t: C2S.CREATE_ROOM, name: 'Host2', settings: { mapId: 'testrange', botCount: 5, botDifficulty: 'recruit', isPublic: true } });
  const pub = w.manager.get(b.roomCode);
  w.manager.handle(b, { t: C2S.START_MATCH });
  assert.deepEqual(tiers(pub), new Set(['recruit']));
  assert.equal(pub.match.matchmade, false, 'a host picked those bots: not matchmade, not rated');
});

test('Quick Play prefers the match whose players\' average rating is closest, within a band the busier one', async () => {
  const w = await world();
  const lowRoom = w.play(w.rated(800));
  // A second matchmade match (the next Quick Play would join the first: the only one there is).
  const b = w.rated(1500);
  w.manager._openQuickRoom(b, 'High', undefined);
  const highRoom = w.manager.get(b.roomCode);
  assert.ok(highRoom && highRoom !== lowRoom);
  assert.equal(w.play(w.rated(1450)), highRoom, 'rated 1450: the 1500 match, not the 800 one');
  assert.equal(w.play(w.rated(850)), lowRoom, 'rated 850: the 800 match, though the other has more people now');
  assert.equal(w.play(w.rated(1100)), lowRoom, 'rated 1100: 275 from the (800, 850) match, 375 from the (1500, 1450) one');
});

test('…the second of two players joins the first\'s match however far apart they are: nobody waits, nobody is stranded', async () => {
  const w = await world();
  const lowRoom = w.play(w.rated(700));
  assert.equal(w.play(w.rated(1700)), lowRoom);
});

test('the rating moves after a counted matchmade match: up for a strong one, down for a weak one; the profile and roomState never carry it', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a, 'Ace');
  w.live(room);
  score(room, a, 14, 2);
  await w.finish(room);
  const r1 = w.row(a);
  assert.equal(r1.ratedMatches, 1);
  assert.ok(r1.rating > RATING.START + 60, `strong first match: ${r1.rating}`);
  assert.ok(r1.ratingRd < RATING.START_RD);
  assert.equal(a.skill.rating, r1.rating, 'the connection carries the new rating');

  const b = w.rated(1200);
  const room2 = w.play(b, 'Weak');
  w.live(room2);
  score(room2, b, 0, 9);
  await w.finish(room2);
  assert.ok(w.row(b).rating < 1200, `weak: ${w.row(b).rating}`);

  // Never on the wire: no `rating` in any frame either of them got.
  for (const conn of [a, b]) {
    for (const f of conn.frames) {
      const msg = decode(f);
      if (!msg || (msg.t !== S2C.PROFILE && msg.t !== S2C.ROOM_STATE && msg.t !== S2C.PROGRESS && msg.t !== S2C.MATCH_END)) continue;
      assert.doesNotMatch(f, /rating|ratedMatches|ratingRd/i, msg.t);
    }
  }
});

test('anti-abuse: a private match, a match left early and a match too short to count never move the rating', async () => {
  const w = await world();
  // Private room against hand-picked recruits.
  const a = w.rated(1000);
  w.manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Farmer', settings: { mapId: 'testrange', botCount: 5, botDifficulty: 'recruit' } });
  const priv = w.manager.get(a.roomCode);
  w.manager.handle(a, { t: C2S.START_MATCH });
  w.manager.handle(a, { t: C2S.LOADED });
  w.live(priv);
  score(priv, a, 20, 0);
  await w.finish(priv);
  assert.equal(w.row(a).rating, 1000, 'private: unchanged');
  assert.equal(w.row(a).ratedMatches, 12);

  // Matchmade, but left before the end.
  const b = w.rated(1000);
  const room = w.play(b);
  w.live(room);
  score(room, b, 0, 10);
  w.manager.handle(b, { t: C2S.LEAVE_ROOM });
  const c = w.rated(1000);
  const room2 = w.play(c);
  w.live(room2);
  await w.finish(room2, 0);
  assert.equal(w.row(b).rating, 1000, 'left early: unchanged');
  assert.equal(w.row(c).rating, 1000, 'under two minutes of play: not counted, unchanged');
});

test('a guest signing in carries its rating into a new account', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a, 'Ace');
  w.live(room);
  score(room, a, 15, 1);
  await w.finish(room);
  const guestRow = w.row(a);
  assert.ok(guestRow.ratedMatches === 1 && guestRow.rating > RATING.START);
  // signInDev takes the guest token: mint the same signed token the browser holds.
  const { signGuest } = await import('../server/accounts/tokens.js');
  const signed = w.t.accounts.signInDev('Acer', signGuest(w.t.accounts.secret, a.identity.guestId));
  assert.ok(signed.profileId > 0);
  const account = w.t.store.getProfile(signed.profileId);
  assert.equal(account.rating, guestRow.rating);
  assert.equal(account.ratingRd, guestRow.ratingRd);
  assert.equal(account.ratedMatches, 1);
  assert.equal(a.skill.rating, guestRow.rating, 'the rebound socket keeps it');
});

test('migration 2 adds the rating to old rows: a profile that played (3+ counted matches) starts at the regular mark, a new one low', async () => {
  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec('CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  db.exec(MIGRATIONS[0].sql);
  db.prepare('INSERT INTO migrations (version, applied_at) VALUES (1, 0)').run();
  db.prepare("INSERT INTO profiles (kind, guest_id, created_at, matches) VALUES ('guest', 'old', 0, 40)").run();
  db.prepare("INSERT INTO profiles (kind, guest_id, created_at, matches) VALUES ('guest', 'new', 0, 1)").run();
  const store = new Store(db);
  store.migrate();
  assert.equal(store.applied, MIGRATIONS.length - 1);
  const old = store.getByGuest('old');
  const fresh = store.getByGuest('new');
  assert.equal(old.rating, RATING.SEED_PLAYED);
  assert.equal(fresh.rating, RATING.START);
  assert.equal(old.ratingRd, RATING.START_RD);
  assert.equal(fresh.ratedMatches, 0);
  const made = store.createGuest('newer', 1);
  assert.equal(made.rating, RATING.START, 'a row made now starts low');
  store.close();
});
