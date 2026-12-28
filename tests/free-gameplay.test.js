// Every bit of gameplay is free (the owner's ruling of 2026-11-20). Peek & fire (the lean) is never
// behind a clock, a match count, ads, invites or money, for guests and accounts alike, from the
// first match to the last. Support is an optional donation whose only reward is the cosmetic
// Supporter badge, and the client says so plainly (CONTRACT 6.7, 9.12).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createHarness } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { BUTTON, GAME_NAME, PHASE, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { C2S, S2C, decode, encode, PROTOCOL_VERSION } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import WebSocket from 'ws';
import { EV } from '../shared/events.js';

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const DAY = 86400000;
const ROOT = fileURLToPath(new URL('..', import.meta.url));

let dist;
before(async () => {
  await initMaps({ build: true });
  dist = await mkdtemp(join(tmpdir(), 'bl-free-'));
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>x</title>');
});
after(async () => {
  await rm(dist, { recursive: true, force: true });
});

/** The keys a ProfileView carries now: no access block, nothing about days, ads or invites earned. */
const PROFILE_KEYS = ['challenges', 'degraded', 'equipped', 'heldXp', 'into', 'kind', 'level', 'loadoutSlots', 'loadouts', 'mastery', 'name', 'need', 'nextTier', 'owned', 'prestige', 'referral', 'stats', 'streak', 'supporter', 'tier', 'xp'];

test('free: on a server with accounts, a guest that has played many matches with people and an account whose old 30 days ran out both lean', async () => {
  const t = await testAccounts();
  // startServer wires the accounts into the match exactly as production does.
  const server = await startServer({ port: 0, quiet: true, distDir: dist, accounts: t.accounts });
  try {
    const h = createHarness({ humans: 2, accounts: t.accounts, start: false });
    const [guest, member] = h.clients;
    // A guest with nine matches with other people behind it (it had three lean matches, once).
    const gid = t.accounts.ensureProfile(guest.conn);
    assert.ok(gid > 0);
    t.store.db.prepare('UPDATE profiles SET matches = 9, human_matches = 9 WHERE id = ?').run(gid);
    // An account from before the ruling: its peek & fire ran out a day ago.
    const { profileId } = t.accounts.signInDev('Rook');
    t.store.db.prepare('UPDATE profiles SET lean_until = ? WHERE id = ?').run(t.clock.now - DAY, profileId);
    t.accounts.rebindGuest(member.conn.identity.guestId, profileId);
    assert.equal(member.conn.identity.kind, 'account');

    guest.send(C2S.START_MATCH);
    for (const c of h.clients) c.send(C2S.LOADED);
    h.drain();
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
    guest.buttons = BUTTON.LEAN_RIGHT;
    member.buttons = BUTTON.LEAN_LEFT;
    h.run(0.5);
    assert.equal(h.player(guest).state.lean, 1, 'the guest leans');
    assert.equal(h.player(member).state.lean, -1, 'the account leans');

    // Nothing on the wire speaks of access any more: no per-recipient lean flag, no access block.
    const roomStates = guest.conn.frames.map(decode).filter((m) => m && m.t === S2C.ROOM_STATE);
    assert.ok(roomStates.length > 0);
    for (const m of roomStates) assert.equal('lean' in m, false, 'roomState carries no lean flag');
    assert.deepEqual(Object.keys(member.profile).sort(), PROFILE_KEYS);
    assert.deepEqual(Object.keys(t.accounts.profileView(guest.conn.identity)).sort(), PROFILE_KEYS);
  } finally {
    await server.close();
  }
});

test('free: an account saved before the ruling (expired lean_until, a referral, a held 30-day donation) opens, records a match and gets only the badge', async () => {
  const t = await testAccounts();
  const db = t.store.db;
  const { profileId: inviter } = t.accounts.signInDev('Ann');
  // A donation for Rook's email that arrived before Rook had an account, held with the old 30 days.
  db.prepare("INSERT INTO pending_support (email, ref, days, created_at) VALUES ('rook@dev.local', 'bmc:donation.created:7', 30, ?)").run(t.clock.now - DAY);
  const { profileId } = t.accounts.signInDev('Rook');
  // The rest of an old row: an expired clock, an inviter and its referral row. (The old ads_watched /
  // friends_spent counters are gone: migration 9 dropped them, and a fresh DB never had them.)
  db.prepare('UPDATE profiles SET lean_until = 1, referred_by = ? WHERE id = ?').run(inviter, profileId);
  db.prepare('INSERT OR IGNORE INTO referrals (invitee_id, inviter_id, shared_matches, qualified_at) VALUES (?, ?, 3, 1)').run(profileId, inviter);

  const identity = { kind: 'account', profileId, guestId: '' };
  const view = t.accounts.profileView(identity);
  assert.equal(view.degraded, false);
  assert.equal(view.supporter, true, 'the held donation gave the Supporter badge at sign-in');
  assert.deepEqual(Object.keys(view).sort(), PROFILE_KEYS);
  assert.deepEqual(Object.keys(view.referral).sort(), ['code', 'path'], 'an invite link, nothing counted toward a reward');
  assert.equal(view.referral.path, `/r/${view.referral.code}`);

  const conn = { id: 1, identity, sessionProfileId: 0, frames: [], sendMsg(type, f) { this.frames.push({ t: type, ...f }); } };
  t.accounts.attach(conn);
  t.accounts.recordMatch({
    matchId: 1, endedAt: 0, wallMs: t.clock.now,
    players: [{ id: 1, conn, identity, team: 1, tally: { kills: 3, deaths: 1, assists: 0, headshots: 1, bestStreak: 3, shots: 20, hits: 6, killsBy: { kr7: 3 }, won: true, counted: true, botsOnly: false } }],
  });
  const progress = conn.frames.find((f) => f.t === S2C.PROGRESS)?.progress;
  assert.ok(progress && progress.xpAfter > progress.xpBefore, 'the old account records a match');
  const pushed = conn.frames.filter((f) => f.t === S2C.PROFILE).at(-1)?.profile;
  assert.deepEqual(Object.keys(pushed).sort(), PROFILE_KEYS);

  // No access bookkeeping is written: no clock moved, no grant row, no day count held.
  assert.equal(db.prepare('SELECT lean_until FROM profiles WHERE id = ?').get(profileId).lean_until, 1, 'an old clock is left alone, unused');
  assert.equal(db.prepare('SELECT lean_until FROM profiles WHERE id = ?').get(inviter).lean_until, 0, 'a new account starts no clock');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 0, 'no days were granted');
});

test('free: a Buy Me a Coffee donation gives the Supporter badge and nothing else; the account config has no ads or referral rewards', async () => {
  const { createHmac } = await import('node:crypto');
  const t = await testAccounts({ bmcSecret: 'whsec', supportUrl: 'https://buymeacoffee.com/unkneel' });
  assert.deepEqual(Object.keys(t.accounts.config()).sort(), ['dev', 'google', 'support']);
  assert.equal(t.accounts.config().support, 'https://buymeacoffee.com/unkneel');
  const { profileId } = t.accounts.signInDev('Mira');
  const before = t.store.db.prepare('SELECT lean_until FROM profiles WHERE id = ?').get(profileId).lean_until;
  const raw = Buffer.from(JSON.stringify({ type: 'donation.created', live_mode: true, event_id: 41, data: { supporter_email: 'mira@dev.local', id: 41 } }));
  const sig = createHmac('sha256', 'whsec').update(raw).digest('hex');
  const res = t.accounts.supportWebhook(raw, { 'x-signature-sha256': sig });
  assert.equal(res.status, 200);
  const view = t.accounts.profileView({ kind: 'account', profileId, guestId: '' });
  assert.equal(view.supporter, true, 'the cosmetic badge');
  assert.equal(t.store.db.prepare('SELECT lean_until FROM profiles WHERE id = ?').get(profileId).lean_until, before, 'no days');
  assert.equal(t.store.db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 0);
});

test('free: the access machinery is gone from the server, the shared tables and the client', () => {
  for (const file of ['server/entitlements.js', 'server/accounts/entitlements.js', 'server/accounts/ads.js', 'client/src/ui/shell/accessRoutes.js', 'client/src/ui/shell/panelUnlock.js']) {
    assert.equal(existsSync(join(ROOT, file)), false, `${file} is removed`);
  }
  for (const name of ['LEAN_LOCKED', 'AD_STATE', 'UI_WATCH_AD']) assert.equal(name in EV, false, `EV.${name} is removed`);
});

/** Every .js file under a folder. */
function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (name.endsWith('.js')) out.push(path);
  }
  return out;
}

// Kept as a pin (the scan below): a census over every client string for paywall copy — absence
// across all copy is a source scan by construction; the support line it must not contradict is
// driven behaviourally in the next test.
test('free: no client string sells peek & fire by days, matches, ads or invites (streak days are fine)', () => {
  const access = [
    /\b\d+\s+days\b/i, // "30 days", "7 extra days"
    /\+\s*\d+\s*days?\b/i, // "+30 days"
    /days? (of|left)\b/i, // "days of peek & fire", "5 days left"
    /free match(es)? left/i,
    /peek & fire[^'"`\n]*\b(locked|unlock|free|days)\b/i,
    /unlock (it|peek)/i,
    /watch (an? )?ads?\b/i,
    /\bads? unlocks?\b/i,
    /battle pass/i,
    /friends? (who|for the next)/i,
  ];
  const files = [...sources(join(ROOT, 'client/src')), ...sources(join(ROOT, 'client/dev'))];
  assert.ok(files.length > 50);
  const hits = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const re of access) {
      const m = text.match(re);
      if (m) hits.push(`${file.slice(ROOT.length)}: "${m[0]}"`);
    }
  }
  assert.deepEqual(hits, []);
  // The streak line still counts days, and that is not access.
  assert.equal(access.some((re) => re.test('Streak day 6')), false);
});

test('free: the support link says it is an optional donation for a cosmetic badge, built from the game name', async () => {
  const { SUPPORT_LINK, SUPPORT_NOTE, supportLine } = await import('../client/src/ui/shell/copy.js');
  assert.equal(SUPPORT_LINK, 'Support the game');
  assert.equal(SUPPORT_NOTE, `optional, gives a cosmetic Supporter badge. Everything in ${GAME_NAME} is free.`);
  assert.equal(supportLine(), `Support the game: optional, gives a cosmetic Supporter badge. Everything in ${GAME_NAME} is free.`);
  assert.equal(GAME_NAME, 'UNKNEEL');
  const { homeView } = await import('../client/src/ui/shell/model.js');
  assert.equal(homeView({ profile: null, config: { google: 'g', dev: false, support: '' }, status: 'guest', callsign: 'Vik' }).support, false, 'hidden without a page');
  assert.equal(homeView({ profile: null, config: { google: 'g', dev: false, support: 'https://x' }, status: 'guest', callsign: 'Vik' }).support, true);
});

test('free: a server without the accounts service sends the same three config fields, nothing about ads or referrals', async () => {
  const server = await startServer({ port: 0, quiet: true, distDir: dist });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    const welcome = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no welcome')), 5000);
      ws.on('open', () => ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID })));
      ws.on('message', (data) => {
        const msg = decode(data);
        if (msg && msg.t === S2C.WELCOME) {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    ws.close();
    assert.deepEqual(welcome.accounts, { google: '', dev: false, support: '' });
  } finally {
    await server.close();
  }
});
