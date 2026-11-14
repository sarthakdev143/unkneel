// Peek & fire access (server/accounts/entitlements.js) and the lean hook seam
// (server/entitlements.js): guests lean in their first 3 matches with other
// people, accounts for 30 days from sign-up plus grants, frozen per match.
// The lean batch wires leanAllowed into runCmd and roomState.lean; these
// tests pin the access side through leanAllowed(roomPlayer), conn.leanFrozen
// and profile.access.lean.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { leanOpen, accessFor, extendLean, installLeanPolicy, GUEST_LEAN_MATCHES } from '../server/accounts/entitlements.js';
import { leanAllowed, setLeanPolicy } from '../server/entitlements.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, POSTMATCH_MS } from '../shared/constants.js';
import { C2S } from '../shared/protocol.js';

before(async () => {
  await initMaps({ build: true });
});

const DAY = 86400000;
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A report the way buildMatchReport makes one: a counted match with other people. */
function report(t, conn, overrides = {}) {
  return {
    matchId: 1, endedAt: 0, wallMs: t.clock.now,
    players: [{
      id: 1, conn, identity: conn.identity, team: 1,
      tally: { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, won: false, counted: true, botsOnly: false, ...overrides },
    }],
  };
}

function fakeConn() {
  return { id: Math.random(), identity: null, sessionProfileId: 0, frames: [], sendMsg(t, f) { this.frames.push({ t, ...f }); } };
}
const lastProfile = (conn) => conn.frames.filter((f) => f.t === 'profile').at(-1)?.profile;

/** Run a harness match to LIVE, then end it (recorded one setImmediate later), then back to the lobby. */
async function playOne(h, { counted = true } = {}) {
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const frozen = h.clients.map((c) => c.conn.leanFrozen);
  const allowed = h.clients.map((c) => leanAllowed(h.room.players.get(c.id)));
  if (counted) {
    h.match.liveStartedAt -= 130000;
    for (const p of h.match.players.values()) p.joinedAt -= 130000;
  }
  h.match.phaseEndsAt = h.match.time + 20;
  h.runUntil(() => h.match.phase === PHASE.POST, 2);
  await settle();
  h.drain();
  h.run(POSTMATCH_MS / 1000 + 0.5);
  assert.equal(h.room.phase, 'lobby');
  return { frozen, allowed };
}

function restart(h) {
  h.clients[0].send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.drain();
}

test('seam: server/entitlements.js allows everyone by default; a policy counts only when it returns exactly true, and a throwing one never breaks the caller', () => {
  const rp = { id: 3, isBot: false, conn: {} };
  assert.equal(leanAllowed(rp), true);
  try {
    setLeanPolicy(() => false);
    assert.equal(leanAllowed(rp), false);
    setLeanPolicy(() => 1);
    assert.equal(leanAllowed(rp), false, 'truthy is not true');
    setLeanPolicy(() => {
      throw new Error('x');
    });
    assert.equal(leanAllowed(rp), false);
    setLeanPolicy((p) => p.id === 3);
    assert.equal(leanAllowed(rp), true);
  } finally {
    setLeanPolicy(null);
  }
  assert.equal(leanAllowed(rp), true, 'null restores the default');
});

test('access: a guest leans in matches 1–3 (frozen at match start) and not in match 4; the 3rd match ending pushes a profile with access.lean false', async () => {
  const t = await testAccounts();
  installLeanPolicy(t.accounts);
  try {
    assert.equal(GUEST_LEAN_MATCHES, 3);
    const h = createHarness({ humans: 2, accounts: t.accounts });
    const [a] = h.clients;
    for (let match = 1; match <= 3; match++) {
      const { frozen, allowed } = await playOne(h);
      assert.deepEqual(frozen, [true, true], `match ${match}: frozen open`);
      assert.deepEqual(allowed, [true, true], `match ${match}: the hook says yes`);
      if (match < 3) {
        assert.equal(a.profile.access.lean, true);
        assert.equal(a.profile.access.guestMatchesLeft, 3 - match);
      }
      restart(h);
    }
    assert.equal(a.profile.access.lean, false, 'the 3rd match ending pushed the lock');
    assert.equal(a.profile.access.guestMatchesLeft, 0);
    assert.equal(a.conn.leanFrozen, false, 'match 4 froze it closed');
    assert.equal(leanAllowed(h.room.players.get(a.id)), false);
    const bot = { id: 99, isBot: true, conn: null };
    assert.equal(leanAllowed(bot), true, 'a bot is never refused');
  } finally {
    setLeanPolicy(null);
  }
});

test('access: an uncounted match is not one of the guest\'s 3; a bots-only match is among a player\'s first 3 counted matches, and not after (rulings A1, A4 widened)', async () => {
  const t = await testAccounts();
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  t.accounts.recordMatch(report(t, conn, { counted: false, kills: 1 }));
  assert.equal(lastProfile(conn).access.guestMatchesLeft, 3, 'not counted');
  t.accounts.recordMatch(report(t, conn, { botsOnly: true }));
  assert.equal(lastProfile(conn).access.guestMatchesLeft, 2, 'the first counted match, bots only, is one of the three (A4)');

  const old = await testAccounts();
  const vet = fakeConn();
  old.accounts.bindHello(vet);
  old.store.updateProfile(old.accounts.ensureProfile(vet), { matches: 3 });
  for (let i = 0; i < 3; i++) old.accounts.recordMatch(report(old, vet, { botsOnly: true }));
  assert.equal(lastProfile(vet).access.guestMatchesLeft, 3, 'past the first three, bots-only matches never count (A1)');
  for (let i = 0; i < 3; i++) old.accounts.recordMatch(report(old, vet));
  assert.equal(lastProfile(vet).access.guestMatchesLeft, 0);
  assert.equal(old.accounts.leanAllowed(vet.identity), false);
});

test('access: an account leans until createdAt + 30 d (clock injected), not after; extendLean stacks from the later of now and leanUntil', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Rook');
  const identity = { kind: 'account', profileId, guestId: '' };
  const created = t.clock.now;
  assert.equal(t.accounts.leanAllowed(identity), true);
  const view = t.accounts.profileView(identity);
  assert.equal(view.access.until, created + 30 * DAY);
  assert.equal(view.access.guestMatchesLeft, -1);
  assert.equal(view.access.battlePass, 'soon');
  t.clock.now = created + 30 * DAY - 1;
  assert.equal(t.accounts.leanAllowed(identity), true);
  t.clock.now = created + 30 * DAY;
  assert.equal(t.accounts.leanAllowed(identity), false);
  assert.equal(t.accounts.profileView(identity).access.lean, false);

  const row = { kind: 'account', leanUntil: 1000 * DAY };
  assert.equal(extendLean(row, 30, 900 * DAY), 1030 * DAY, 'still running: stacks on leanUntil');
  assert.equal(extendLean(row, 30, 1100 * DAY), 1130 * DAY, 'expired: from now');
  assert.equal(leanOpen(null, 0), true, 'no row (degraded): open');
  assert.equal(leanOpen({ kind: 'guest', humanMatches: 2, leanUntil: 0 }, 0), true);
  assert.equal(leanOpen({ kind: 'guest', humanMatches: 3, leanUntil: 0 }, 0), false);
  assert.deepEqual(accessFor({ kind: 'guest', humanMatches: 1, leanUntil: 0, adsWatched: 0 }, { wallMs: 0, adsPerUnlock: 5, adsAvailable: false }), {
    lean: true, until: 0, guestMatchesLeft: 2, ads: { available: false, watched: 0, needed: 5 }, battlePass: 'soon',
  });
});

test('access: a grant mid-match does not change the frozen flag or the hook; the next match picks it up', async () => {
  const t = await testAccounts();
  installLeanPolicy(t.accounts);
  try {
    const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
    const [a] = h.clients;
    const { profileId } = t.accounts.signInDev('Vik', undefined);
    t.accounts.bindHello(a.conn); // a fresh guest socket...
    a.conn.identity = { kind: 'account', profileId, guestId: a.conn.identity.guestId }; // ...signed in as Vik
    t.accounts.attach(a.conn);
    t.clock.now += 31 * DAY; // Vik's 30 days are over
    restart(h);
    h.run(LIVE_AFTER);
    assert.equal(a.conn.leanFrozen, false);
    assert.equal(t.accounts.grantDays(profileId, 'ads', 30, 'ads:test:1'), true);
    h.drain();
    assert.equal(a.conn.leanFrozen, false, 'still frozen closed');
    assert.equal(leanAllowed(h.room.players.get(a.id)), false);
    assert.equal(a.profile.access.lean, false, 'the pushed profile shows the frozen value');
    assert.ok(a.profile.access.until > t.clock.now, 'but the new date');
    h.match.phaseEndsAt = h.match.time + 20;
    h.runUntil(() => h.match.phase === PHASE.POST, 2);
    await settle();
    h.drain();
    h.run(POSTMATCH_MS / 1000 + 0.5);
    restart(h);
    h.run(LIVE_AFTER);
    assert.equal(a.conn.leanFrozen, true, 'the next match picks the grant up');
    assert.equal(leanAllowed(h.room.players.get(a.id)), true);
  } finally {
    setLeanPolicy(null);
  }
});

test('access: leaving the room mid-match clears leanFrozen, so a grant pushed afterwards says lean true', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
  const [a] = h.clients;
  const { profileId } = t.accounts.signInDev('Ash');
  a.conn.identity = { kind: 'account', profileId, guestId: a.conn.identity.guestId };
  t.clock.now += 31 * DAY;
  restart(h);
  h.run(LIVE_AFTER);
  assert.equal(a.conn.leanFrozen, false);
  a.send(C2S.LEAVE_ROOM);
  assert.equal(a.conn.leanFrozen, null);
  t.accounts.grantDays(profileId, 'support', 30, 'ev-1');
  h.drain();
  assert.equal(a.profile.access.lean, true);

  // A kicked or evicted room clears it too.
  const h2 = createHarness({ humans: 2, accounts: t.accounts });
  h2.run(LIVE_AFTER);
  const [c] = h2.clients;
  assert.equal(typeof c.conn.leanFrozen, 'boolean');
  h2.room.evictAll('server', 'test');
  assert.equal(c.conn.leanFrozen, null);
});

test('recordMatch clears only the freeze of the match it records: a next match that already started keeps its own (review Minor 3)', async () => {
  const t = await testAccounts();
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  // The next match (2) froze this socket before the recording of match 1 ran.
  conn.leanFrozen = false;
  conn.leanFrozenMatch = 2;
  t.accounts.recordMatch({ ...report(t, conn), matchId: 1 });
  assert.equal(conn.leanFrozen, false, 'match 2 keeps its freeze');
  t.accounts.recordMatch({ ...report(t, conn), matchId: 2 });
  assert.equal(conn.leanFrozen, null);
});

test('grantDays: the same (source, ref) twice extends once', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Rook');
  const start = t.store.getProfile(profileId).leanUntil;
  assert.equal(t.accounts.grantDays(profileId, 'support', 30, 'ev-9'), true);
  assert.equal(t.accounts.grantDays(profileId, 'support', 30, 'ev-9'), false);
  assert.equal(t.store.getProfile(profileId).leanUntil, start + 30 * DAY);
  assert.equal(t.accounts.grantDays(9999, 'support', 30, 'ev-10'), false, 'no such profile');
});

test('degraded: no store → leanAllowed true', async () => {
  const t = await testAccounts({ store: null });
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  assert.equal(t.accounts.leanAllowed(conn.identity), true);
  assert.equal(t.accounts.leanAllowed(null), true);
  assert.equal(t.accounts.grantDays(1, 'ads', 30, 'x'), false);
  installLeanPolicy(t.accounts);
  try {
    assert.equal(leanAllowed({ id: 1, isBot: false, conn }), true);
  } finally {
    setLeanPolicy(null);
  }
});
