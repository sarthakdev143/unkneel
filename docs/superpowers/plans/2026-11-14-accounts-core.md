# Accounts and Progression (Server Core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guests and Google accounts with server-side progression (XP, levels, unlocks, challenges, streaks, career stats), peek & fire access (guest matches, account days, referrals, rewarded ads, Buy Me a Coffee), all computed by the authoritative server from match events and delivered over the existing socket.

**Architecture:**
- **Service:** a new `server/accounts/` service sits behind a `node:sqlite` store (`DatabaseSync`, one file in `data/`, a migrations table). It is optional at every call site: a missing or failing store leaves the server playing in a logged "degraded" mode.
- **Binding a socket:**
  - The httpOnly session cookie rides the WebSocket **upgrade request** (same-origin, Origin-checked).
  - The HMAC guest token rides `hello`.
  - `welcome` returns a freshly minted guest token when needed.
  - Signing in over HTTP **rebinds the live sockets of that guest in place**, so a player in a room never reconnects.
- **Rewards:**
  - The match keeps a per-player tally (shots, hits, kills by cause).
  - At `PHASE.POST` the room freezes a `MatchReport`. Recording runs after the tick (`setImmediate`), inside try/catch.
  - Each human gets a per-recipient `progress` and `profile` message after `matchEnd`.

**Tech Stack:** Node 24 (`node:sqlite`, `node:crypto`, global `fetch`), `ws`, `node:test`. No new npm dependency.

**Spec:** `docs/superpowers/specs/2026-11-14-accounts-progression-design.md` (UI half: `docs/superpowers/plans/2026-11-14-accounts-ui.md`)

## Global Constraints

### Sequencing and anchors
- This plan runs after the aim-optics, stamina, lean and reloads plans on this branch. Those plans edit `shared/constants.js`, `shared/protocol.js`, `server/matchPlayers.js`, `server/combat.js` and the CONTRACT.
- Anchor every edit by symbol name, never by line number.
- **`PROTOCOL_VERSION`:**
  - Task 5 sets it to *the value on the branch + 1*: 7 if nothing after the lean batch's 6 bumped it. Read `shared/constants.js` first.
  - Tasks 6–10 add messages under that same bump, since nothing ships between them.
  - The pinning tests are `tests/shared-protocol.test.js` and `tests/shared-rules.test.js`.
- **The lean hook** (`docs/superpowers/plans/2026-11-14-lean.md`, Tasks 5 and 6):
  - `server/entitlements.js` exports `leanAllowed(roomPlayer)` and `setLeanPolicy(policy | null)`. `runCmd` clears `LEAN_BUTTONS` when it is false.
  - `roomState` carries a per-recipient `lean` boolean. The client sets `g.leanAllowed` from it and exposes `ctx.game.canLean()`, false outside a room.
  - `core/input` emits `EV.LEAN_LOCKED` on a locked press. `client/src/ui/hud/hints.js` has a `lean-locked` row with the placeholders `LEAN_UNLOCK_HREF` and `LEAN_LOCKED_MS = 2000`.
  - Core Task 7 installs the policy; UI Task 7 supplies the copy.
  - `server/entitlements.js` (lean) and `server/accounts/entitlements.js` (this plan) are different files.

### Dependencies and imports
- No new npm package. Use:
  - `node:sqlite` (`DatabaseSync`), loaded with `await import('node:sqlite')` inside try/catch, so an older Node runs degraded;
  - `node:crypto` (HMAC-SHA256, `timingSafeEqual`, `createPublicKey({format:'jwk'})`, `verify('RSA-SHA256')`);
  - global `fetch`.
- `package.json` `engines.node` becomes `">=22.13"`, the first release where `node:sqlite` needs no flag.
- `server/accounts/**` imports `shared/**`, Node built-ins and its own files (rule I2). `shared/progression.js` imports only `shared/**` (rule I1).

### Time
- Accounts use a **wall clock**: `wallNow()`, default `Date.now`, injected in tests.
- Days are UTC: `utcDay(ms) = Math.floor(ms / 86400000)`. Weeks start Monday 00:00 UTC.
- Game timing still uses `serverNow()`. CONTRACT 2.3 gets one row for the accounts wall clock.

### Never block play
- `hello` → `welcome` never waits on anything but a few synchronous, keyed SQLite statements: no network, no `await`.
- Every store call is wrapped. On a throw:
  - log at most once per 60 s per call site (`accounts: <what> failed (<err>)`);
  - return the "nothing" value;
  - the game goes on.
- With no store: identities still bind, `profile.degraded = true`, nothing is saved, and **lean is allowed** (fail open).

### Never trust the client
The client sends only intents:
- a Google credential;
- a guest token;
- an equip id;
- a loadout;
- ready / play again;
- an ad session id.

The server computes every XP line, challenge tick, stat, unlock and day from `MatchPlayer` tallies and its own store.

### Values (exact)

| Setting | Value |
|---|---|
| Kill / assist / win / match complete | 100 / 40 / 500 / 250 XP |
| First counted match of the UTC day | 750 XP |
| Login streak bonus (on the first counted match of the day) | `100 × min(streakDays − 1, 6)`: day 1 → 0, day 7+ → 600 |
| Level curve | `xpToNext(L) = 10 · round((800 + 120(L−1) + 3(L−1)²) / 10)` for 1 ≤ L < 100, and 0 at 100. `LEVEL_MAX` is 100. |
| A **counted** match | The player had a body, is in the final rows, and was present ≥ `COUNTED_MATCH_MIN_MS` = 120000 of live play: `endTime − max(joinedAt, liveStartedAt)`. Only counted matches give win, complete, first-of-day and streak XP. They advance `matches`, the guest's 3 and referral shared matches. Kill and assist XP always count. |
| Guest peek & fire | while `matches < 3` (`GUEST_LEAN_MATCHES`) |
| Account peek & fire | `leanUntil = createdAt + 30 d`; invitees +7 d (37 d) |
| Extension | `leanUntil = max(leanUntil, now) + days` |
| Referral block | N = `REFERRAL_BLOCK` env, default 3. Each complete block of qualified friends: +30 d. Qualified = 3 counted matches sharing a match with the inviter, both accounts. |
| Rewarded ads | `ADS_PER_UNLOCK` env, default 5, gives +30 d. Dev provider: 3000 ms minimum watch. |
| Buy Me a Coffee | +30 d and `supporter = 1` per support event |
| Session cookie | `bl_session`: HttpOnly, SameSite=Lax, Path=/, Max-Age 180 d, Secure when the request origin is https |
| Referral cookie | `bl_ref`: HttpOnly, SameSite=Lax, Path=/, Max-Age 30 d |
| `POSTMATCH_MS` | 10000 → **20000** (the reward sequence plus the 8 s requeue countdown of the UI plan) |

### Environment
| Variable | Use |
|---|---|
| `DATA_DIR` | default `<repo>/data`; the database is `data/breachline.db` |
| `GOOGLE_CLIENT_ID` | |
| `SESSION_SECRET` | ≥ 32 chars. Otherwise a 32-byte random secret is generated into `DATA_DIR/session-secret` (mode 0600), with a `warn` when `NODE_ENV=production`. |
| `BMC_WEBHOOK_SECRET`, `BMC_PAGE_URL` | |
| `REFERRAL_BLOCK`, `ADS_PER_UNLOCK` | |
| `AD_PROVIDER` | `dev`, or unset = none in production and `dev` otherwise |
| `NODE_ENV` | |

### Process
- **TDD:** every behaviour starts with a failing test, and every task has a mutation check.
- **Full suite:** `npm test` is green at the end of every task.
- **CONTRACT:** `docs/CONTRACT.md` changes in the same commit as the behaviour. §3 is `shared/types.js` verbatim.
- **Commits:** others commit on this branch. Commit with an explicit pathspec (`git commit -F <msg> -- <paths>`). On `index.lock`, wait and retry.

## Review Focus

1. **The store dies mid-session** (every `DatabaseSync` call throws).
   - Sockets still get `welcome`, matches still play and end.
   - The profile says `degraded`, lean is allowed, and the log has one line per minute, not per call.
   - Tests: Task 4 (`'store throws: …'`), Task 5 (`'store down: …'`) and Task 6 (`'recordMatch: a throwing store …'`).
2. **Sign-in while in a room, with a second tab open on the same guest.**
   - Both sockets are rebound in place and stay in their room.
   - The roster shows the new level and title, and there is no reconnect.
   - Test: Task 5 (`'… rebinds every live socket of that guest in place'`).
3. **A match that ends after UTC midnight, or on a Monday.**
   - First-of-day, the streak bonus and the challenge period come from the **end** time.
   - A second match that day gets no second bonus.
   - Tests: Task 3 (`'scoreMatch: the period is the end time …'`) and Task 6 (`'record: a match ending after UTC midnight …'`).
4. **Joining for the last 30 s, or leaving before the end.**
   - The late joiner gets kill XP only: no win, no completion, no first-of-day, not counted for the guest's 3 or for referrals.
   - The leaver gets nothing and no error.
   - Tests: Task 6 (report) and Task 8 (referral counting).
5. **A replayed webhook, and a supporter whose email has no account yet.**
   - The replay grants once.
   - The unmatched email is held, then granted when that email first signs in with Google.
   - Test: Task 10.

---

### Task 1: The store (`node:sqlite`, migrations, degraded open)

**Files:**
- Create: `server/accounts/store.js`
- Create: `server/accounts/migrations.js`
- Modify: `.gitignore` (`data/`, `.env`)
- Modify: `package.json` (`engines.node` `">=22.13"`)
- Test: `tests/server-accounts-store.test.js`

**Interfaces:**
- Produces `export async function openStore({ file, log }: { file: string, log: Logger }): Promise<Store | null>`:
  - `file` is a path or `':memory:'`. It creates the parent folder.
  - It returns `null` (after one `log.warn`) when `node:sqlite` cannot load or the file cannot open or migrate.
- Produces `export const MIGRATIONS: ReadonlyArray<{ version: number, sql: string }>`. Version 1 creates these tables:
  - `migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`
  - `profiles(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('guest','account')), guest_id TEXT UNIQUE, google_sub TEXT UNIQUE, email TEXT, name TEXT NOT NULL DEFAULT '', merged_into INTEGER, created_at INTEGER NOT NULL, xp, held_xp, matches, wins, kills, deaths, assists, headshots, shots, hits INTEGER NOT NULL DEFAULT 0, last_match_day INTEGER NOT NULL DEFAULT -1, streak_days INTEGER NOT NULL DEFAULT 0, last_login_day INTEGER NOT NULL DEFAULT -1, session_epoch INTEGER NOT NULL DEFAULT 0, referral_code TEXT UNIQUE, referred_by INTEGER, lean_until INTEGER NOT NULL DEFAULT 0, supporter INTEGER NOT NULL DEFAULT 0, equipped TEXT NOT NULL DEFAULT '{}', loadouts TEXT NOT NULL DEFAULT '[]', ads_watched INTEGER NOT NULL DEFAULT 0, friends_spent INTEGER NOT NULL DEFAULT 0)`
  - `weapon_kills(profile_id INTEGER, weapon TEXT, kills INTEGER, PRIMARY KEY(profile_id, weapon))`
  - `challenges(profile_id INTEGER, period_key TEXT, challenge_id TEXT, progress INTEGER NOT NULL, done_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(profile_id, period_key, challenge_id))`
  - `referrals(invitee_id INTEGER PRIMARY KEY, inviter_id INTEGER NOT NULL, shared_matches INTEGER NOT NULL DEFAULT 0, qualified_at INTEGER NOT NULL DEFAULT 0)`, plus an index on `inviter_id`
  - `grants(id INTEGER PRIMARY KEY, profile_id INTEGER, source TEXT, days INTEGER, ref TEXT, created_at INTEGER, UNIQUE(source, ref))`
  - `webhook_events(provider TEXT, event_id TEXT, received_at INTEGER, PRIMARY KEY(provider, event_id))`
  - `pending_support(id INTEGER PRIMARY KEY, email TEXT NOT NULL, ref TEXT UNIQUE, days INTEGER, created_at INTEGER)`
  - an index on `profiles(email)`
- Produces `class Store` with synchronous methods (prepared statements cached):
  - **Rows:** profile rows come back camelCased, with `equipped` and `loadouts` JSON-parsed: `ProfileRow = { id, kind, guestId, googleSub, email, name, mergedInto, createdAt, xp, heldXp, matches, wins, kills, deaths, assists, headshots, shots, hits, lastMatchDay, streakDays, lastLoginDay, sessionEpoch, referralCode, referredBy, leanUntil, supporter, equipped, loadouts, adsWatched, friendsSpent }`.
  - **General:** `transaction<T>(fn: () => T): T` (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`; nested calls run inline) and `close(): void`.
  - **Profiles:**
    - `getProfile(id)`, `getByGuest(guestId)`, `getByGoogle(sub)`, `getByReferralCode(code)` → `ProfileRow | null`
    - `accountsByEmail(email: string): ProfileRow[]`
    - `createGuest(guestId: string, now: number): ProfileRow`
    - `createAccount({ googleSub, email, name, now, referralCode, leanUntil, referredBy }): ProfileRow`
    - `updateProfile(id: number, patch: Partial<ProfileRow>): void`. It maps camelCase to columns, stringifies `equipped` / `loadouts`, and throws on an unknown key.
  - **Weapon kills:** `addWeaponKills(id, killsBy: Record<string, number>): void` and `weaponKills(id): Array<{ weapon, kills }>`.
  - **Challenges:**
    - `getChallenges(id, periodKeys: string[]): Array<{ periodKey, challengeId, progress, doneAt }>`
    - `setChallenge(id, periodKey, challengeId, progress, doneAt): void` (an upsert)
    - `deleteChallenges(id): void`
  - **Referrals:**
    - `getReferral(inviteeId)`
    - `addReferral(inviteeId, inviterId): void`
    - `updateReferral(inviteeId, { sharedMatches, qualifiedAt }): void`
    - `countQualified(inviterId): number`
    - `pendingReferrals(inviterId): Array<{ inviteeId, name, sharedMatches }>` (qualified excluded)
  - **Grants, webhooks and pending support:**
    - `addGrant(profileId, source, days, ref, now): boolean`: false when `(source, ref)` already exists
    - `markWebhook(provider, eventId, now): boolean`: false when already seen
    - `addPendingSupport(email, ref, days, now): boolean`
    - `takePendingSupport(email): Array<{ ref, days }>`: returns the rows and deletes them

- [ ] **Step 1: Write the failing tests** (`':memory:'`, a `SILENT_LOG` stand-in that records `warn`s):
  - `'store: opens :memory:, applies every migration once and records it; a second open of the same file applies nothing'`:
    - Use a temp file for the second half.
    - `SELECT version FROM migrations` equals `MIGRATIONS.map(m => m.version)`.
  - `'store: a guest round-trips with every default; updateProfile maps camelCase, JSON-encodes equipped / loadouts and refuses unknown keys'`:
    - `createGuest('a'.repeat(32), 1000)` gives `xp 0`, `lastMatchDay -1`, `leanUntil 0`, `equipped {}` and `loadouts []`.
    - `updateProfile(id, { xp: 5, equipped: { camo: 'sand' } })` then `getProfile` gives `xp 5` and `equipped.camo 'sand'`.
    - `updateProfile(id, { bogus: 1 })` throws.
  - `'store: transaction rolls back on a throw; unique keys hold (google sub, referral code, grant source+ref, webhook event)'`:
    - A second `createAccount` with the same sub throws.
    - `addGrant(1,'ads',30,'x',0)` gives true, then false.
    - `markWebhook('bmc','e1',0)` gives true, then false.
  - `'store: takePendingSupport returns and removes the rows of one email only'`.
  - `'store: weapon kills accumulate per weapon; challenges upsert per (profile, period, id)'`.
  - `'openStore: an unopenable path returns null and warns once'`. Pass a path under a file, e.g. `<tmpfile>/x.db`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-store.test.js`
  - Expected: FAIL (`Cannot find module '../server/accounts/store.js'`).
- [ ] **Step 3: Implement `migrations.js` and `store.js`.**
  - `PRAGMA journal_mode = WAL` and `busy_timeout = 2000` on file databases.
  - Each migration runs in its own transaction.
  - The `node:sqlite` ExperimentalWarning that Node 24 prints once is expected; do not suppress it.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: skip the `migrations` insert and watch the "second open applies nothing" test fail.
- [ ] **Step 5: Commit** `server/accounts/store.js server/accounts/migrations.js tests/server-accounts-store.test.js .gitignore package.json`. Message: `Accounts store: node:sqlite behind a small Store, migrations table, degraded open`.

### Task 2: Credentials: secret, guest and session tokens, cookies, Google ID tokens

**Files:**
- Create: `server/accounts/tokens.js`
- Create: `server/accounts/google.js`
- Create: `server/accounts/testkit.js` (test helpers, never imported by production code, like `server/testkit.js`)
- Test: `tests/server-accounts-tokens.test.js`, `tests/server-accounts-google.test.js`

**Interfaces:**
- **Secret:** `loadSecret({ env, dataDir, production, log }): Buffer`.
  - With `env.SESSION_SECRET` of ≥ 32 chars, that secret.
  - Otherwise the contents of `dataDir/session-secret`, created with 32 random bytes (hex) and mode 0o600 if missing. Log `warn` once when `production`.
  - If the folder is unwritable, an in-memory random secret plus `warn`: guests survive only until restart.
- **Guest tokens:**
  - `newGuestId(): string`: 32 lowercase hex chars.
  - `signGuest(secret, guestId): string` gives `g.<guestId>.<sig>`, where `sig` = base64url HMAC-SHA256 of `g.<guestId>`.
  - `verifyGuest(secret, token): string | null`. It checks length ≤ 200, the shape, and `timingSafeEqual`.
- **Session tokens:**
  - `signSession(secret, profileId, epoch, iatSec): string` gives `s.<profileId>.<epoch>.<iatSec>.<sig>`.
  - `verifySession(secret, token, nowSec): { profileId: number, epoch: number } | null`. It is null when:
    - the token is tampered;
    - `nowSec − iatSec > SESSION_MAX_AGE_S` (= 180 × 86400);
    - or `iatSec > nowSec + 86400`.
- **Cookies:**
  - `parseCookies(header: string | undefined): Record<string, string>`: never throws, first value wins.
  - `sessionCookie(token, secure): string`, `clearSessionCookie(secure): string` and `refCookie(code): string`, with the attributes of Global Constraints. The clear form is `Max-Age=0`.
- **Google:** `createGoogleVerifier({ clientId, fetch = globalThis.fetch, now = Date.now }): { verify(idToken: string): Promise<{ sub: string, email: string, name: string }> }`.
  - It throws `AuthError` (exported, with `.reason`): `'malformed' | 'alg' | 'kid' | 'signature' | 'aud' | 'iss' | 'exp' | 'email' | 'jwks'`.
  - **Keys:**
    - `JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'`.
    - Cache them until `now + max-age × 1000` from the `Cache-Control` response header (default 3600 s).
    - An unknown `kid` forces one refetch, at most once per 60 s.
    - Concurrent verifies share one in-flight fetch.
  - **Checks:**
    - header `alg === 'RS256'`;
    - an RSA-SHA256 signature by `createPublicKey({ key: jwk, format: 'jwk' })`;
    - `aud === clientId`;
    - `iss ∈ {'accounts.google.com','https://accounts.google.com'}`;
    - `exp × 1000 > now − 60000` (60 s skew);
    - `email_verified === true` and a string `email`.
  - The email is lower-cased. `name` = `given_name || name || ''`.
- **Test helpers:** `server/accounts/testkit.js` exports `googleSigner({ kid = 'k1' } = {}): { fetch, sign(claims, header?): string, calls: number }`.
  - It uses a 2048-bit `generateKeyPairSync('rsa')` and serves `{ keys: [{ ...publicJwk, kid, alg: 'RS256', use: 'sig' }] }`, with `cache-control: public, max-age=19800`.
  - `calls` counts fetches.

- [ ] **Step 1: Write the failing tests.**
  - `tests/server-accounts-tokens.test.js`:
    - `'guest token: round-trips; a flipped character, another secret, a missing part or 300 chars all verify to null'`.
    - `'session token: round-trips; tampered, too old (180 d + 1 s) and future-dated by over a day are null'`.
    - `'loadSecret: SESSION_SECRET wins; otherwise one file is created (0600 where the OS has modes) and re-read; production without SESSION_SECRET warns once'`.
    - `'cookies: parseCookies survives garbage; sessionCookie carries HttpOnly, SameSite=Lax, Path=/, Max-Age=15552000 and Secure only when asked'`.
  - `tests/server-accounts-google.test.js`, with `googleSigner()` and `clientId: 'cid.apps.googleusercontent.com'`:
    - `'google: a valid token verifies to {sub, email lower-cased, name}'`.
    - `'google: wrong aud, wrong iss, expired (exp 2 min ago), email_verified false, alg HS256, bad signature each throw AuthError with that reason'`.
    - `'google: keys are cached by max-age (two verifies, one fetch); after max-age one refetch; an unknown kid refetches once and then fails with "kid"'`.
    - `'google: a fetch that rejects or answers 500 throws AuthError("jwks"), never an unhandled rejection'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-tokens.test.js tests/server-accounts-google.test.js`
  - Expected: FAIL (modules missing).
- [ ] **Step 3: Implement `tokens.js`, `google.js` and `testkit.js`.** JWT parsing is a base64url split into three parts, with `JSON.parse` in try/catch giving `'malformed'`.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: drop the `aud` comparison and watch the aud case fail.
- [ ] **Step 5: Commit** the five files. Message: `Accounts credentials: HMAC guest and session tokens, cookies, Google ID token check against the JWKS (cached by max-age)`.

### Task 3: Progression rules (pure): curve, unlocks, XP, challenges, streak

**Files:**
- Create: `shared/progression.js` (level curve, unlock catalogue, camo tints, loadout slots)
- Modify: `shared/build.js` (hash `UNLOCKS` too, so a client with a stale catalogue reloads)
- Create: `server/accounts/rules.js` (XP values, challenge table, periods, streak, `scoreMatch`)
- Modify: `shared/types.js` and CONTRACT §3 (`ProfileView`, `ChallengeView`, `CareerStats`, `AccessView`, `ReferralView`, `AccountConfig`, `XpLine`, `MatchProgress`, `ChallengeTick`, `MatchTally`)
- Modify: CONTRACT 5.7 (a `shared/progression.js` row)
- Test: `tests/shared-progression.test.js`, `tests/server-accounts-rules.test.js`

**Interfaces:**
- `shared/progression.js`:
  - `LEVEL_MAX = 100`
  - `xpToNext(level): number` (formula above)
  - `totalXpFor(level): number` (XP to reach `level` from 0)
  - `levelInfo(xp): { level, into, need }`, where `need` is 0 at `LEVEL_MAX` and `into` is then 0
  - `loadoutSlotsFor(level) = 1 + (level ≥ 5) + (level ≥ 15)`
  - `unlocksBetween(fromLevel, toLevel): string[]`: ids with `fromLevel < level ≤ toLevel`, sorted by level, ties in table order
  - `UNLOCKS: ReadonlyArray<{ id, kind: 'camo'|'card'|'title'|'badge'|'slot', level, name, tint? }>`
  - `UNLOCK_BY_ID`
  - `CAMO_TINTS: Record<string, number|null>`
- **The unlock table (exact):**

| Kind | Entries `id` level "name" [tint] |
|---|---|
| camo | `stock` 1 "Stock" [null], `sand` 3 "Sand" [0xc8b48a], `olive` 6 "Olive Drab" [0x7f8a5a], `slate` 9 "Slate" [0x6d7a86], `arctic` 12 "Arctic" [0xdfe6ea], `crimson` 18 "Crimson" [0xa8443c], `cobalt` 24 "Cobalt" [0x3f63a8], `ember` 32 "Ember" [0xd0773a], `jade` 40 "Jade" [0x4f9a7e], `obsidian` 50 "Obsidian" [0x2a2b30], `gilded` 75 "Gilded" [0xd8b25a], `apex` 100 "Apex" [0xf2b84b] |
| card | `card_basic` 1 "Field", `card_grid` 4 "Grid", `card_stripes` 8 "Hazard Stripe", `card_dusk` 14 "Dusk", `card_topo` 20 "Topo", `card_carbon` 28 "Carbon", `card_aurora` 36 "Aurora", `card_blueprint` 45 "Blueprint", `card_ember` 60 "Ember", `card_gold` 80 "Gold Leaf" |
| title | `t_recruit` 1 "Recruit", `t_rifleman` 2 "Rifleman", `t_operator` 5 "Operator", `t_pointman` 7 "Pointman", `t_breacher` 10 "Breacher", `t_marksman` 13 "Marksman", `t_vanguard` 16 "Vanguard", `t_specialist` 22 "Specialist", `t_veteran` 26 "Veteran", `t_ghost` 30 "Ghost", `t_warden` 35 "Warden", `t_commander` 42 "Commander", `t_legend` 55 "Legend", `t_mythic` 70 "Mythic", `t_apex` 90 "Apex", `t_centurion` 100 "Centurion" |
| badge | `badge_10` … `badge_100`, every 10 levels, "Tier I" … "Tier X". The badge always shows the level; the tier is its frame. |
| slot | `slot_2` 5 "Loadout slot 2", `slot_3` 15 "Loadout slot 3" |

- `server/accounts/rules.js`:
  - `XP = Object.freeze({ KILL: 100, ASSIST: 40, WIN: 500, COMPLETE: 250, FIRST_OF_DAY: 750, STREAK_STEP: 100, STREAK_MAX_STEPS: 6 })`
  - `COUNTED_MATCH_MIN_MS = 120000`
  - `utcDay(ms)`
  - `periods(wallMs): { daily: { key: 'd2026-11-14', endsAt }, weekly: { key: 'w2026-11-09', endsAt } }`: the weekly key is that week's Monday
  - `touchStreak(row, today): { streakDays, lastLoginDay } | null`: null when already today; `lastLoginDay === today − 1` gives +1; anything else gives 1
  - `streakBonus(streakDays) = STREAK_STEP × min(max(streakDays − 1, 0), STREAK_MAX_STEPS)`
  - `CHALLENGES: ReadonlyArray<ChallengeDef>`, where `ChallengeDef = { id, period: 'daily'|'weekly', label, metric, target, xp, mode: 'sum'|'max' }`
  - `drawChallenges(profileId: number, periodKey: string, period): ChallengeDef[]`: 3 daily or 2 weekly, distinct, from `mulberry32(hashString(`${profileId}|${periodKey}`))` (`shared/math.js`), stable for the same inputs
  - `metricValue(metric: string, t: MatchTally): number`:
    - `'kills'`, `'assists'`, `'headshots'`;
    - `'knife'` = `killsBy.knife`, `'frag'` = `killsBy.frag`;
    - `'class:<cls>'` sums `killsBy[w]` over weapons of that `WEAPONS[w].class`;
    - `'sidearm'` = `class:pistol` + `class:revolver`;
    - `'wins'` = `won && counted ? 1 : 0`;
    - `'matches'` = `counted ? 1 : 0`;
    - `'streak'` = `bestStreak`.
  - `scoreMatch(input): MatchScore`:
    - Input: `{ row: ProfileRow, tally: MatchTally, wallMs, challenges: Array<{ def, periodKey, progress, done }> }`.
    - Output: `{ lines: XpLine[], xpGain, heldGain, firstOfDay, lastMatchDay, challengeUpdates: Array<{ def, periodKey, before, after, done, completedNow }> }`.
    - Lines, in order, each only when its XP is > 0:
      1. `kills` "Kills" (count, × KILL)
      2. `assists` "Assists"
      3. `win` "Victory" (won && counted)
      4. `complete` "Match complete" (counted)
      5. `firstOfDay` "First match of the day" (counted && `row.lastMatchDay !== utcDay(wallMs)`)
      6. `streak` "Streak day N" (on first-of-day, `streakBonus(row.streakDays)`)
      7. one `challenge` line per challenge completed now, labelled with the challenge
    - Challenge lines are `held: true` and go to `heldGain` when `row.kind === 'guest'`; everything else goes to `xpGain`.
    - `sum` progress = `min(target, before + value)`; `max` progress = `min(target, max(before, value))`.
- **The challenge table (exact):**

| Period | id: label (metric, target, xp) |
|---|---|
| daily | `d_kills`: Get 25 kills (kills, 25, 600); `d_headshots`: Get 8 headshot kills (headshots, 8, 700); `d_knife`: Get 2 knife kills (knife, 2, 700); `d_wins`: Win 2 matches (wins, 2, 800); `d_ar`: Get 15 kills with assault rifles (class:ar, 15, 600); `d_smg`: Get 15 kills with SMGs (class:smg, 15, 600); `d_br`: Get 12 kills with battle rifles (class:br, 12, 600); `d_shotgun`: Get 10 kills with shotguns (class:shotgun, 10, 650); `d_sniper`: Get 6 kills with sniper rifles (class:sniper, 6, 700); `d_sidearm`: Get 6 kills with sidearms (sidearm, 6, 650); `d_assists`: Get 8 assists (assists, 8, 550); `d_frag`: Get 2 frag grenade kills (frag, 2, 650) |
| weekly | `w_kills`: Get 150 kills (kills, 150, 3000); `w_wins`: Win 10 matches (wins, 10, 3500); `w_headshots`: Get 40 headshot kills (headshots, 40, 3000); `w_knife`: Get 10 knife kills (knife, 10, 3000); `w_streak`: Reach a 10-kill streak (streak, 10, 2500, mode max); `w_matches`: Play 15 matches (matches, 15, 2500); `w_lmg`: Get 60 kills with LMGs (class:lmg, 60, 3000) |

- **Types** (in `shared/types.js`, pasted into CONTRACT §3; Tasks 5–10 and the UI plan use them verbatim):
  - `MatchTally = { kills, deaths, assists, headshots, bestStreak, shots, hits, killsBy: Record<CauseId, number>, won: boolean, counted: boolean }`
  - `XpLine = { key: 'kills'|'assists'|'win'|'complete'|'firstOfDay'|'streak'|'challenge', label: string, count: number, xp: number, held: boolean }`
  - `ChallengeView = { id, period: 'daily'|'weekly', label, progress, target, xp, done: boolean, endsAt: number }`: `endsAt` is ms epoch
  - `CareerStats = { matches, wins, kills, deaths, assists, headshots, shots, hits, favWeapon: string }`: `''` = none
  - `AccessView = { lean: boolean, until: number, guestMatchesLeft: number, ads: { available: boolean, watched: number, needed: number }, battlePass: 'soon' }`:
    - `until` is ms epoch, 0 for guests;
    - `guestMatchesLeft` is −1 for accounts.
  - `ReferralView = { code: string, path: string, qualified: number, block: number, toNext: number, pending: Array<{ name: string, matches: number }> }`
  - `ProfileView = { kind: 'guest'|'account', name: string, xp, level, into, need, heldXp, equipped: { camo: string, card: string, title: string }, owned: string[], loadouts: Loadout[], loadoutSlots: number, challenges: ChallengeView[], streak: { days: number, bonusXp: number }, stats: CareerStats, access: AccessView, referral: ReferralView | null, supporter: boolean, degraded: boolean }`:
    - `owned` lists the usable unlock ids: for accounts, every unlock with level ≤ level; for guests, `[]`;
    - `bonusXp` is the streak bonus the next first-of-day match would add.
  - `MatchProgress = { matchId, counted: boolean, lines: XpLine[], xpBefore, xpAfter, levelBefore, levelAfter, unlocked: string[], challenges: Array<{ id, label, period, before, after, target, done, xp }>, held: boolean, heldXp: number }`
  - `ChallengeTick = { id, label, progress, target, done }`
  - `AccountConfig = { google: string, dev: boolean, support: string, ads: boolean, adsNeeded: number, referralBlock: number }`: `''` = not set up

- [ ] **Step 1: Write the failing tests.**
  - `tests/shared-progression.test.js`:
    - `'curve: xpToNext 1→800, 2→920, 3→1050, 4→1190, 10→2120, 99→41370, 100→0; |totalXpFor(100) − 1616967| ≤ 500'`.
    - `'levelInfo: 0 → {1,0,800}; 799 → level 1; 800 → {2,0,920}; 3020 → {4,250,1190}; 10^9 → {100,0,0}'`.
    - `'unlocks: ids unique, every kind present, levels 1..100, every level 2..10 unlocks at least one item, unlocksBetween(1, 5) = [t_rifleman, sand, card_grid, t_operator, slot_2]'`.
    - `'loadoutSlotsFor: 4→1, 5→2, 14→2, 15→3'`.
  - `tests/server-accounts-rules.test.js`:
    - `'scoreMatch: 12 kills, 3 assists, a counted win on the first match of the day at streak 3 → kills 1200, assists 120, win 500, complete 250, firstOfDay 750, streak 200 = 3020'`.
    - `'scoreMatch: not counted → kills and assists only; a second counted match the same day has no firstOfDay or streak'`.
    - `'scoreMatch: the period is the end time: a row whose lastMatchDay is yesterday gets firstOfDay for a match ending 00:00:05 UTC'` (Review Focus 3).
    - `'scoreMatch: a guest completing d_kills (24 → 25) gets a held challenge line: heldGain 600, xpGain excludes it'`.
    - `'scoreMatch: w_streak is max-mode: before 6, bestStreak 4 → stays 6; bestStreak 11 → 10 and done'`.
    - `'drawChallenges: 3 distinct dailies and 2 distinct weeklies, identical for the same (profile, period), different across ≥ 8 of 10 profiles'`.
    - `'periods: Sunday 23:59 UTC and Monday 00:00 UTC fall in different weeks; endsAt is the next boundary'`.
    - `'touchStreak: same day → null; yesterday → +1; two days ago → 1'`.
    - `'metricValue: class and sidearm sum killsBy by WEAPONS[w].class; knife and frag read killsBy'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/shared-progression.test.js tests/server-accounts-rules.test.js`
  - Expected: FAIL (modules missing).
- [ ] **Step 3: Implement both modules, the typedefs and the CONTRACT rows.** In `shared/build.js`, add `UNLOCKS` to the hashed array.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: make `firstOfDay` read `wallMs` at the match start, and watch the midnight case fail.
- [ ] **Step 5: Commit.** Message: `Progression rules: level curve 1-100, unlock catalogue, XP lines, challenge table and draw, login streak`.

### Task 4: The accounts service: identities, sign-in, merge, profile view

**Files:**
- Create: `server/accounts/index.js`
- Modify: `server/accounts/testkit.js` (add `testAccounts`)
- Test: `tests/server-accounts-service.test.js`

**Interfaces:**
- Consumes:
  - Task 1: `openStore`, `Store`, `ProfileRow`.
  - Task 2: `loadSecret`, `newGuestId`, `signGuest`, `verifyGuest`, `signSession`, `verifySession`, `parseCookies`, `createGoogleVerifier`, `AuthError`.
  - Task 3: `levelInfo`, `UNLOCKS`, `loadoutSlotsFor`, `drawChallenges`, `periods`, `touchStreak`, `streakBonus`, `utcDay`, and the types.
- Produces `export async function createAccountsFromEnv({ env = process.env, dataDir, log }): Promise<Accounts>`. It reads the variables of Global Constraints and opens `join(dataDir, 'breachline.db')`.
- Produces `export function createAccounts(opts): Accounts`:
  - `opts = { store: Store | null, secret: Buffer, googleClientId = '', google = null, production = false, wallNow = Date.now, log, referralBlock = 3, adsPerUnlock = 5, adProvider = null, supportUrl = '', bmcSecret = '' }`.
  - `google` is a verifier; it is created from `googleClientId` when that is set.
- **The identity on a socket:** `Identity = { kind: 'guest'|'account', profileId: number, guestId: string }`, stored as `conn.identity`. `profileId` is 0 when degraded. Tasks 6, 7 and 9 extend it, and every reader treats a missing identity as a degraded guest.
- **`Accounts` methods:**
  - `degraded: boolean` (a getter)
  - `config(): AccountConfig`: `ads` comes from `adProvider !== null`
  - `sessionFromCookie(cookieHeader?: string): number`: the profile id of a valid `bl_session` whose epoch matches, else 0
  - `bindHello(conn, guestToken?: string): { guestToken?: string }`:
    - **Guest id:** a valid guest token whose profile is not merged keeps its guest id. Anything else gets `newGuestId()` and `guestToken` in the reply.
    - **Kind:** `conn.sessionProfileId > 0` (set at upgrade) makes the identity that account; otherwise the guest.
    - **Guest rows:** a guest row is created only when the socket binds as a guest. A valid token with no row (a wiped database) recreates the row under that id.
    - **Streak:** `touchStreak` is applied to the bound profile.
    - It calls `attach(conn)`.
    - It never throws: on a store error the identity is `{ kind: 'guest', profileId: 0, guestId }` with a fresh signed token.
  - `attach(conn)`, `detach(conn)`, `connectionsOf(profileId): Connection[]`
  - `profileView(identity): ProfileView`. Until Tasks 7, 8 and 10 fill them:
    - `access` is `{ lean: true, until: row.leanUntil, guestMatchesLeft: -1, ads: { available: false, watched: 0, needed: adsPerUnlock }, battlePass: 'soon' }`;
    - `referral` is `null`.
  - `sendProfile(conn): void`: `S2C.PROFILE` (Task 5 adds the constant; until then the test reads the returned view)
  - `pushProfile(profileId): void`: `sendProfile` on every connection of that profile
  - `onIdentityChanged: (conn) => void`: a no-op by default; Task 9 sets it
  - `signInGoogle(credential: string, guestToken?: string, refCode?: string): Promise<{ profileId, sessionToken, merged: number }>`:
    - Verify the credential.
    - Find the account by `google_sub`, or create it with `leanUntil = now + 30 d` (Task 8 adds the referral).
    - Merge the guest, then rebind.
    - Throws `AuthError`, or `Error('store')` when there is no store.
  - `signInDev(name: string, guestToken?: string): { profileId, sessionToken, merged }`:
    - The sub is `dev:<lower-cased name>` and the email `<name>@dev.local`.
    - Throws when `production`.
  - `signOut(profileId): void`: `sessionEpoch + 1`
  - `mergeGuest(guestId, accountId): number`: the XP merged, once.
    - It adds `xp + heldXp`, the stats and the weapon kills.
    - `streakDays`, `lastLoginDay` and `lastMatchDay` take the max.
    - It deletes the guest's challenges and sets `merged_into`.
    - It returns 0 when the guest is already merged or is the account itself.
  - `rebindGuest(guestId, accountId): void`: every live connection with `identity.guestId === guestId` becomes `kind 'account'`, `profileId accountId` (the guestId is kept), then gets `sendProfile` and `onIdentityChanged(conn)`.
- `server/accounts/testkit.js` adds `testAccounts(overrides?): Promise<{ accounts, store, signer, clock: { now: number } }>`. It uses `':memory:'`, a fixed 32-byte secret, `googleSigner()`, `googleClientId 'cid'` and `wallNow = () => clock.now`.

- [ ] **Step 1: Write the failing tests** (fake conns: `{ id, identity: null, sessionProfileId: 0, frames: [], sendMsg(t, f) { this.frames.push({ t, ...f }) } }`):
  - `'bindHello: no token → a new guest with a signed token; the same token again → the same profile; a tampered token → a new guest'`.
  - `'bindHello: a session profile id from the upgrade binds the account and keeps the hello guest id for later rebinds'`.
  - `'bindHello: streak: day 1 → 1, next day → 2, same day twice → 2, a gap → 1'`.
  - `'signInGoogle: creates the account with leanUntil = now + 30 d, merges the guest (xp + heldXp, stats, weapon kills) exactly once, and returns a verifiable session'`:
    - A second sign-in with the same guest token gives `merged === 0`.
  - `'signInGoogle: a returning account on a new device merges that new guest into the existing account'`.
  - `'rebindGuest: two connections of one guest both become the account and both get a profile; another guest is untouched'`.
  - `'signOut: bumps the epoch, so sessionFromCookie of the old token is 0'`.
  - `'signInDev: refused when production; otherwise dev:<name> is one account per name'`.
  - `'profileView: a level-5 account owns every unlock up to 5 and has 2 loadout slots; a level-5 guest owns none but shows its level; 3 daily + 2 weekly challenges with endsAt'`.
  - `'store down: createAccounts({store: null}) binds guests with signed tokens, profileView says degraded, signInGoogle rejects with store'`.
  - `'store throws: with a Proxy store whose every method throws, bindHello still binds a degraded guest with a signed token, profileView says degraded, and 50 binds within a minute log once per site'` (Review Focus 1).
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-service.test.js`
  - Expected: FAIL (module missing).
- [ ] **Step 3: Implement `index.js`.**
  - Wrap every store call in a `guard(site, fn, fallback)`. It logs once per 60 s per site.
  - The profile view reads only the store rows plus Task 3's pure functions.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: skip setting `merged_into` and watch the "exactly once" test fail.
- [ ] **Step 5: Commit.** Message: `Accounts service: guest and account identities, Google and dev sign-in, one-time guest merge, profile view`.

### Task 5: Wire it up: protocol, socket binding, HTTP auth routes, rebind in place

**Files:**
- Modify:
  - `shared/constants.js` (`PROTOCOL_VERSION` +1 and its doc line)
  - `shared/protocol.js` (`C2S`/`S2C` constants, `CLIENT_CHECKS.hello`)
  - `server/validate.js` (`CHECKS.hello`: `guest` is a string ≤ 200)
  - `server/address.js` (`sameOrigin`)
  - `server/gateway.js` (`createGateway` takes `accounts`; `handleUpgrade`, `welcome`, `onMessage` hello, `onClose`)
  - `server/connection.js` (`identity`, `sessionProfileId` fields)
  - `server/static.js` (`robotsTxt` disallows `/api/` and `/r/`)
  - `server/index.js` (`startServer({ accounts })`, the router in front of `serveStatic`, `process.loadEnvFile` in `main` only)
  - `vite.config.js` (`server.proxy['/r/']`)
- Create: `server/accounts/http.js`
- Modify: `docs/CONTRACT.md`:
  - 4.1 (versioning);
  - 4.2 (`hello`);
  - 4.3 (`welcome`, `profile`);
  - 6.1 (`startServer`, `/api`, `/r`, robots);
  - a new **6.7 Accounts** section: binding, routes, degraded mode, the wall clock;
  - 2.3 (the accounts wall clock).
- Test: `tests/server-accounts-wire.test.js`, `tests/shared-protocol.test.js`, `tests/shared-rules.test.js`, `tests/server-seo.test.js` (robots lines)

**Interfaces:**
- Consumes Task 4's `Accounts`, `createAccountsFromEnv`, `testAccounts` and `Identity`.
- **Protocol** (`PROTOCOL_VERSION` = branch value + 1; the doc line is `N: accounts: hello.guest, welcome.accounts / guestToken, profile, progress, challenge, equip, saveLoadout, setReady, playAgain`):
  - `hello` gains `guest?: string`.
  - `welcome` gains `accounts: AccountConfig`, plus `guestToken?: string` only when a new one was minted.
  - `S2C.PROFILE = 'profile'` `{ profile: ProfileView }`: sent right after `welcome` and on every change listed in 6.7.
  - `S2C.PROGRESS = 'progress'` and `S2C.CHALLENGE = 'challenge'` are declared now and sent from Task 6.
  - The four C2S types of Task 9 (`equip`, `saveLoadout`, `setReady`, `playAgain`) are added there, under this same version.
- **`server/address.js`:** `export function sameOrigin(req, trust): boolean`.
  - It is true when there is no `Origin` header, or when the Origin's **host[:port]** equals the host of `requestOrigin(req, trust)`.
  - **Why hosts only:** a TLS proxy the server does not trust (Caddy on another machine with no `TRUST_PROXY`) makes `requestOrigin` say `http://` while the browser's Origin says `https://`. Comparing schemes would silently refuse every sign-in. A foreign page still differs by host.
  - `secureRequest(req, trust): boolean` = the Origin header starts with `https:` or `requestOrigin` does. It decides the cookie's `Secure` flag.
- **Gateway:** in `handleUpgrade`, `conn.sessionProfileId = accounts && sameOrigin(req, proxyTrust) ? accounts.sessionFromCookie(req.headers.cookie) : 0`. A mismatching Origin never refuses the socket.
  - On a good `hello`: `const extra = accounts?.bindHello(conn, msg.guest) || {}`, then `welcome(conn, extra)`, then `accounts?.sendProfile(conn)`.
  - `onClose`: `accounts?.detach(conn)`.
- **`server/accounts/http.js`:** `export function createAccountRoutes(accounts, { proxyTrust, production, log }): (req, res) => Promise<boolean>`. True means it answered.

| Route | Rules | Answer |
|---|---|---|
| `POST /api/auth/google` | `{ credential: string ≤ 4096, guest?: string }` | 200 `{ profile, merged }` + `Set-Cookie: sessionCookie(token, secureRequest(req))`; 401 `{ error: reason }`; 503 when no client id or no store |
| `POST /api/auth/dev` | `{ name, guest? }`, name through `sanitizeName` | 404 when production; else as above |
| `POST /api/auth/logout` | session cookie | 204 + `clearSessionCookie`; the epoch is bumped |
| `GET /r/<code>` (Task 8 fills the body) | | 302 `Location: /` |
| any other `/api/*` | | 404 JSON |

  - **Every `POST /api/auth/*` and `/api/ads/*`:**
    - `sameOrigin` must hold with an `Origin` header present, else 403.
    - `Content-Type: application/json`, else 415.
    - A body of at most 16 KiB, else 413.
    - Bad JSON is 400.
    - At most 30 requests per minute per `clientAddress` (`SlidingWindow`), else 429.
  - JSON answers carry `Cache-Control: no-store`.
- **`startServer`:**
  - It takes `accounts?: Accounts` (tests inject `testAccounts`); the default is `await createAccountsFromEnv({ dataDir: DATA_DIR, log })`.
  - The HTTP handler runs `routes(req, res)` first and `serveStatic` when that returns false.
  - It passes `accounts` to `createGateway` and `new RoomManager({ …, accounts })` (stored as `this.accounts`, unused until Task 6).
  - `close()` closes the store.
- **Rebind:** `signInGoogle` / `signInDev` call `accounts.rebindGuest(guestIdOf(body.guest), profileId)`. The sockets stay in their rooms.

- [ ] **Step 1: Write the failing tests.**
  - `tests/server-accounts-wire.test.js`:
    - **Setup:** `startServer({ port: 0, quiet: true, distDir: <tmp with index.html>, accounts })`.
    - **Clients:** `ws` clients that send `hello { v: PROTOCOL_VERSION, build: BUILD_ID, guest }` with an `Origin: http://localhost:<port>` header, and `fetch` for HTTP.
    - **Credential:** the Google credential comes from `signer.sign({ aud: 'cid', iss: 'https://accounts.google.com', sub: '42', email: 'Ann@Example.com', email_verified: true, exp, given_name: 'Ann' })`.
    - The tests:
      - `'wire: a hello without a guest token gets welcome.guestToken and welcome.accounts, then a guest profile'`.
      - `'wire: the same token on a second socket binds the same guest; a tampered one gets a new token'`.
      - `'wire: Google sign-in over HTTP sets an httpOnly SameSite=Lax cookie and rebinds every live socket of that guest in place'` (Review Focus 2):
        1. Two sockets on one token; one has done `quickPlay`.
        2. After the POST, both receive `profile.kind === 'account'`.
        3. The room socket still gets snapshots: `playerId` is unchanged and there is no `kicked` or close.
      - `'wire: the session cookie on the upgrade binds the account; with Origin http://evil.example the cookie is ignored and the socket plays as a guest'`.
      - `'wire: POST /api/auth/google from another Origin is 403; text/plain is 415; 17 KiB is 413; 31 in a minute is 429'`.
      - `'sameOrigin: Vite dev (Host localhost:5173, Origin http://localhost:5173) passes; an untrusted TLS proxy (Host play.example.com, Origin https://play.example.com, no TRUST_PROXY) passes and secureRequest is true; a trusted proxy with X-Forwarded-Host and X-Forwarded-Proto https passes; Origin https://evil.example fails'`. A unit test on `sameOrigin` / `secureRequest` with fake requests.
      - `'wire: /api/auth/dev is 404 when production'`.
      - `'wire: logout clears the cookie and a reconnect with the old cookie is a guest'`.
      - `'store down: with accounts built on store null the welcome arrives, profile.degraded is true and a quickPlay match starts'` (Review Focus 1).
  - `tests/shared-protocol.test.js` and `tests/shared-rules.test.js`: the new `PROTOCOL_VERSION` with its message, and `C2S`/`S2C` containing the new types.
  - `tests/server-seo.test.js`: `robotsTxt` has `Disallow: /api/` and `Disallow: /r/`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-wire.test.js tests/shared-protocol.test.js tests/shared-rules.test.js tests/server-seo.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - `process.loadEnvFile('.env')` goes in `main()` only, guarded by `existsSync`, so tests never read a developer's `.env`.
  - 6.7 explains the binding choice:
    - the cookie stays httpOnly and never reaches script;
    - a browser sends it on the same-origin upgrade by itself;
    - the Origin check stops cross-site socket hijacking where SameSite alone would not (same-site subdomains);
    - a guest never waits;
    - sign-in rebinds by guest id, so a player in a room keeps the socket.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: drop the `sameOrigin` condition in `handleUpgrade` and watch the evil-origin test fail.
- [ ] **Step 5: Commit.** Message: `Accounts wired: hello carries the guest token, the httpOnly session rides the upgrade (Origin-checked), Google/dev sign-in rebinds live sockets in place; protocol N`.

### Task 6: Match tally, the report and recording (XP, challenges, stats, live ticks)

**Files:**
- Modify:
  - `server/matchPlayers.js` (`createMatchPlayer`: `joinedAt`, `shots`, `shotsHit`, `killsBy`, `live`, `liveSent`; `runCmd`: `shots += 1` when `out.fired`)
  - `server/combat.js` (`resolveShot`: `shooter.shotsHit += 1` once when any target took damage)
  - `server/scoring.js` (`killPlayer`: `killsBy[cause]`, then `tickChallenges` for the killer and each assister)
  - `server/match.js` (`step`: after the `MATCH_END` broadcast, `this.room?.onMatchResult?.(this)`; `addPlayer`: `p.live = accounts.liveChallenges(identity)` for humans)
  - `server/room.js` (`onMatchResult`)
  - `server/accounts/index.js` (`recordMatch`, `liveChallenges`)
  - `server/testkit.js` (`createHarness({ accounts })`: hands `accounts` to the `RoomManager` and binds each fake conn with `accounts.bindHello`)
  - `shared/constants.js` (`POSTMATCH_MS = 20000`)
- Create: `server/matchReport.js` and `server/accounts/live.js`
- Modify: `docs/CONTRACT.md`:
  - 4.3 (`progress`, `challenge`, `matchEnd` timing note);
  - 6.2 (MatchPlayer fields);
  - 6.3 (when the report is taken);
  - 6.7 (recording);
  - 13.1 (`POSTMATCH_MS`).
- Test: `tests/server-accounts-record.test.js`, plus the existing `tests/server-*.test.js` that assume a 10 s post-match

**Interfaces:**
- Consumes:
  - Task 3: `scoreMatch`, `metricValue`, `drawChallenges`, `periods`, `levelInfo`, `unlocksBetween`, `COUNTED_MATCH_MIN_MS`.
  - Task 4: the `Accounts` methods.
  - Task 5: `S2C.PROGRESS` and `S2C.CHALLENGE`.
- **Report:** `export function buildMatchReport(match, wallMs): MatchReport`, where `MatchReport = { matchId, endedAt, wallMs, players: Array<{ id, conn, identity, team, tally: MatchTally }> }`.
  - It covers humans still in `match.players` with a `room.conn`.
  - `won` = FFA `winnerId === id`, TDM `!draw && winnerTeam === team`.
  - `counted` = `hasEntity && match.time − max(p.joinedAt, match.liveStartedAt) ≥ COUNTED_MATCH_MIN_MS`.
- **`Room.onMatchResult(match)`:** build the report now, then `setImmediate(() => { try { manager.accounts?.recordMatch(report) } catch (err) { log } })`.
- **`Accounts.recordMatch(report): void`.** Per player with `profileId > 0`, in one transaction:
  - load the row and this period's challenges;
  - run `scoreMatch`;
  - update xp / heldXp / stats / `lastMatchDay` / challenge rows / weapon kills.
  - Then send `S2C.PROGRESS { progress: MatchProgress }` and the new profile.
  - Clear `conn.leanFrozen` (Task 7).
  - A throw for one player is logged and the next player still records. With no store, recording does nothing (logged once).
- **`Accounts.liveChallenges(identity): Array<{ id, label, metric, mode, target, base }>`:** the active, not-done challenges with their stored progress.
- **`server/accounts/live.js`:** `export function tickChallenges(p: MatchPlayer): void`.
  - For each `p.live` entry, compute `progress` as in `scoreMatch` from `metricValue(metric, liveTally(p))` (`won` and `counted` false).
  - When it exceeds `p.liveSent[id]`, send `S2C.CHALLENGE { tick: ChallengeTick }`.
  - It allocates nothing when `p.live` is empty.

- [ ] **Step 1: Write the failing tests** in `tests/server-accounts-record.test.js`:
  - **Setup:**
    - `createHarness({ humans: 2, settings: { botCount: 0, scoreLimit: 10 }, accounts })` from `server/testkit.js`, with `accounts` from `testAccounts()`.
    - Drive the match clock and the wall clock (`clock.now`) separately.
  - The tests:
    - `'tally: shots count trigger pulls, shotsHit counts shots that damaged anyone (a shotgun with 3 pellets on target is one hit), killsBy counts the cause'`.
    - `'record: a counted TDM win writes xp, stats and weapon kills and sends progress then profile to that player only'`:
      - The progress `lines[].key` sequence matches `scoreMatch`.
      - `xpAfter − xpBefore` = the sum of the non-held lines.
      - `levelAfter` = `levelInfo(xpAfter).level`.
    - `'record: a player present for 30 s of live play is not counted (kill XP only, matches unchanged); a player who left before the end gets nothing'` (Review Focus 4).
    - `'record: a level-up lists unlocksBetween(levelBefore, levelAfter) in progress.unlocked'`.
    - `'record: a match ending after UTC midnight gives first-of-day and counts into the challenges of the new day; a second match that day gets neither bonus'` (Review Focus 3).
      - Set `clock.now` to 23:58 UTC at the start and 00:01 at the POST tick.
    - `'live: the killer gets one challenge tick per changed challenge, assisters too, and nothing for challenges already done'`.
    - `'recordMatch: a throwing store logs once, sends nothing, and the room still returns to the lobby on time'` (Review Focus 1).
    - `'timing: matchEnd reaches the client before progress, and progress arrives within one setImmediate of the POST tick'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-record.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - Set `POSTMATCH_MS = 20000`.
  - Tests that hard-code 10 s of post-match use the constant instead. Any other failure is a finding to report, not a value to change.
- [ ] **Step 4: Run the tests and `npm test`**, including `tests/server-perf.test.js` and `tests/sim-bench.test.js`: the tally adds no allocation per tick. Mutation check: count a shot per pellet and watch the shotgun case fail.
- [ ] **Step 5: Commit.** Message: `Progression recorded from the match: per-player tally, MatchReport at POST, XP / challenges / stats committed after the tick, live challenge ticks; post-match 20 s`.

### Task 7: Peek & fire access and the lean hook

**Files:**
- Create: `server/accounts/entitlements.js`
- Modify:
  - `server/accounts/index.js` (`profileView` access block; `leanAllowed`; `grantDays`)
  - `server/match.js` (`addPlayer`: freeze `conn.leanFrozen`; `removePlayer`: clear it)
  - `server/room.js` (`removePlayer`, `evictAll`: clear `conn.leanFrozen`)
  - `server/index.js` (`installLeanPolicy(accounts)` after the accounts are created)
- Modify: `docs/CONTRACT.md` 6.7 (access rules), and the 4.3 `roomState.lean` row (now "from the account's access, frozen per match")
- Test: `tests/server-accounts-access.test.js`

**Interfaces:**
- Consumes:
  - Task 4: `ProfileRow`, `Accounts`.
  - Task 6: `recordMatch`, which clears `conn.leanFrozen`.
  - The lean batch: `setLeanPolicy(policy)` from `server/entitlements.js` (`leanAllowed(roomPlayer)` masks `LEAN_BUTTONS` in `runCmd` and fills `roomState.lean`).
- `entitlements.js`:
  - `leanOpen(row: ProfileRow | null, wallMs): boolean`:
    - no row (degraded) → true;
    - guest → `matches < GUEST_LEAN_MATCHES` (3);
    - account → `leanUntil > wallMs`.
  - `accessFor(row, { wallMs, adsPerUnlock, adsAvailable }): AccessView`
  - `extendLean(row, days, wallMs): number` = `max(row.leanUntil, wallMs) + days × 86400000`
- `Accounts`:
  - `leanAllowed(identity): boolean`
  - `grantDays(profileId, source: 'referral'|'ads'|'support'|'invitee', days, ref): boolean`: idempotent through `store.addGrant`; on success it extends `leanUntil` and calls `pushProfile`
- **The freeze:** at `Match.addPlayer` for a human, `conn.leanFrozen = accounts.leanAllowed(conn.identity)`.
  - `profileView` reports `access.lean = conn.leanFrozen ?? leanOpen(row)` for that connection.
  - `conn.leanFrozen = null` when:
    - `recordMatch` records that player;
    - `Match.removePlayer` removes that human;
    - the connection leaves its room (`Room.removePlayer`, `evictAll`).
  - So no later profile push shows a stale lock.
- **The hook:** `installLeanPolicy(accounts): void` in `server/accounts/entitlements.js` calls `setLeanPolicy((rp) => rp.isBot || !rp.conn || (rp.conn.leanFrozen ?? accounts.leanAllowed(rp.conn.identity)) === true)`.
  - So `runCmd` masks by the frozen value during a match.
  - `roomState.lean` tells each human the same value: `_begin` adds the players before it broadcasts, and in the lobby it is the live access.
  - The client's `canLean()` (lean batch) follows `roomState.lean`, and its prediction masks the same way.

- [ ] **Step 1: Write the failing tests:**
  - `'access: a guest leans in matches 1–3 (frozen at match start; roomState.lean true) and not in match 4 (roomState.lean false); the 3rd match ending pushes a profile with access.lean false'`. Drive `recordMatch` with counted reports.
  - `'access: an account leans until createdAt + 30 d (clock injected), not after; extendLean stacks from the later of now and leanUntil'`.
  - `'access: a grant mid-match does not change the frozen flag or roomState.lean; the next match picks it up'`.
  - `'access: leaving the room mid-match clears leanFrozen, so a grant pushed afterwards says lean true'`.
  - `'hook: after installLeanPolicy, a locked guest holding LEAN_RIGHT keeps state.lean 0 and prevButtons without lean bits; a bot is never refused'`. Call `setLeanPolicy(null)` in a `finally`.
  - `'grantDays: the same (source, ref) twice extends once'`.
  - `'degraded: no store → leanAllowed true'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-access.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: compute lean live instead of frozen, and watch the mid-match grant test fail.
- [ ] **Step 5: Commit.** Message: `Peek & fire access: guests 3 matches, accounts 30 days, idempotent day grants; leanAllowed answers from the access frozen at match start`.

### Task 8: Referrals

**Files:**
- Create: `server/accounts/referrals.js`
- Modify:
  - `server/accounts/http.js` (`GET /r/<code>`; `bl_ref` passed to `signInGoogle`)
  - `server/accounts/index.js` (referral code at account creation, +7 d for invitees, `ReferralView`, the referral pass in `recordMatch`)
- Modify: `docs/CONTRACT.md` 6.7 (referral rules)
- Test: `tests/server-accounts-referrals.test.js`

**Interfaces:**
- Consumes:
  - Task 4: `signInGoogle(credential, guestToken, refCode)`.
  - Task 6: `MatchReport`, `recordMatch`.
  - Task 7: `grantDays`.
- `referrals.js`:
  - `REFERRAL_CODE_LENGTH = 6`, using `ROOM_CODE_ALPHABET`
  - `isReferralCode(s): boolean`
  - `newReferralCode(random = Math.random): string`: retried on a collision
  - `sharedMatchPairs(report): Array<[inviteeId, inviterId]>`: pairs where both are accounts, both `counted`, and `referredBy` links them
- **Rules:**
  - **Sign-up:** a **new** Google account (not dev, not existing) with a valid `bl_ref` cookie whose owner exists and is not itself gets `referredBy` set once, `addReferral`, and `leanUntil = now + 37 d`. An existing account is never re-attributed.
  - **Shared matches:** after each `recordMatch`, every pair gets `sharedMatches + 1`. On reaching 3 it gets `qualifiedAt = now`.
  - **Blocks:** while `countQualified(inviter) − inviter.friendsSpent ≥ referralBlock`: `grantDays(inviter, 'referral', 30, `block:${inviter}:${friendsSpent / N}`)` and `friendsSpent += N`. N may change between restarts: spent friends stay spent.
  - **`/r/<code>`:** a valid code gives `Set-Cookie: refCookie(code)`, then a 302 to `/`; anything else is a 302 to `/` with no cookie. Existence is not checked here.
  - **The view:** `ReferralView = { code, path: `/r/${code}`, qualified, block: N, toNext: N − ((qualified − friendsSpent) mod N), pending }`.

- [ ] **Step 1: Write the failing tests:**
  - `'referral: /r/K7M2QX sets bl_ref (HttpOnly, Lax, 30 d) and redirects to /; /r/../x redirects with no cookie'`.
  - `'referral: a new Google account with bl_ref of another account gets referredBy and 37 days; an existing account and a self-referral are ignored'`.
  - `'referral: three counted matches together qualify the friend; a match where the inviter played as a guest, or the friend was not counted, does not count'` (Review Focus 4).
  - `'referral: with N = 3, the 3rd qualified friend adds 30 days once; the 6th adds another; replaying the same report changes nothing'`. Idempotent by grant ref.
  - `'referral: N raised from 3 to 10 with 4 qualified and 3 spent waits for 13 qualified'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-referrals.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: count shared matches when only the friend is counted, and watch the test fail.
- [ ] **Step 5: Commit.** Message: `Referrals: /r/CODE link, +7 days for invitees, qualified after 3 shared matches as accounts, +30 days per block of N (REFERRAL_BLOCK)`.

### Task 9: Room presence: lobby card fields, equip, loadout slots, ready, play again

**Files:**
- Modify:
  - `server/accounts/index.js` (`cosmetics`, `equip`, `saveLoadout`; keep `identity.cosmetics` fresh)
  - `server/room.js` (`getState` card fields; `setReady`; `_begin` clears ready; `playAgain`)
  - `server/roomManager.js` (`handle`: `EQUIP`, `SAVE_LOADOUT`, `SET_READY`, `PLAY_AGAIN`; `refreshPlayer(conn)`)
  - `server/validate.js` (the four checks)
  - `shared/protocol.js` (`CLIENT_CHECKS` for the four)
  - `shared/types.js` (`LobbyPlayer`)
  - `server/index.js` (`accounts.onIdentityChanged = (c) => rooms.refreshPlayer(c)`)
- Modify: `docs/CONTRACT.md` §3, 4.2 (the four messages, the post-match `startMatch` note), 4.3 (`roomState` fields), 6.1 (Room surface)
- Test: `tests/server-accounts-presence.test.js`, `tests/server-rooms.test.js`

**Interfaces:**
- Consumes:
  - Task 3: `UNLOCK_BY_ID`, `loadoutSlotsFor`, `levelInfo`.
  - Task 4: `Identity`.
  - Task 5: the C2S constants.
- **`LobbyPlayer` gains** `level: number`, `title: string`, `card: string`, `camo: string`, `supporter: boolean`, `guest: boolean` and `ready: boolean`:
  - `level` is 0 for bots;
  - `title` is the display name, `''` = none;
  - `card` is a card id, `card_basic` by default;
  - `camo` is a camo id, `stock` by default.
- **`Accounts`:**
  - `cosmetics(identity): { level, title, card, camo, supporter, guest }`:
    - guests show their level, `card_basic`, `stock`, no title;
    - accounts show what they equipped, if still owned.
  - It is cached as `identity.cosmetics` at bind, rebind, record and equip.
  - `equip(identity, kind: 'camo'|'card'|'title', id): null | { code, message }`:
    - guests get `NOT_ALLOWED` "Sign in to keep your unlocks.";
    - an id not owned (or of another kind) gets `NOT_ALLOWED` "Not unlocked yet.";
    - `id: ''` clears a title.
  - `saveLoadout(identity, slot: integer, loadout): null | { code, message }`: accounts only; `0 ≤ slot < loadoutSlotsFor(level)`; the loadout goes through `sanitizeLoadout`.
- **The four messages:**
  - `C2S.EQUIP { kind, id }`
  - `C2S.SAVE_LOADOUT { slot, loadout }`
  - `C2S.SET_READY { ready: boolean }`:
    - in a room, in the lobby or while the match is in `PHASE.POST`;
    - cleared for everyone in `_begin`.
  - `C2S.PLAY_AGAIN { name, loadout? }` (`Room.playAgain(id)`):
    - **any human in a public room** (`settings.isPublic`), in `PHASE.POST` or in the lobby: the room starts its next match at once (`_toLobby`, `_rotateQuickPlayMap`, `_begin`, the path `startMatch` takes from POST). Everyone in it comes along, so a Quick Play room stays together.
      - While a match is already loading, pre-round or live, it is a no-op: the first request wins.
    - **the host of a private room:** `startMatch(id)`, as today;
    - **anyone else in a private room:** `setReady(id, true)`.
- **`RoomManager.refreshPlayer(conn)`:** if the conn is in a room, `broadcastState()`.

- [ ] **Step 1: Write the failing tests:**
  - `'presence: roomState carries level, title, card, camo, supporter, guest and ready for every player'`. Pin the rows:
    - a bot: `level 0, title '', card 'card_basic', camo 'stock', supporter false, guest false, ready false`;
    - a level-3 guest: `level 3, guest true, title ''`;
    - an account that equipped `sand` and `t_rifleman`: `camo 'sand', title 'Rifleman', guest false`.
  - `'equip: an account equips an owned camo and the roster shows it; a guest gets NOT_ALLOWED with the sign-in message; an unowned id is refused'`.
  - `'saveLoadout: level 4 has 1 slot (slot 1 refused), level 5 has 2; a guest is refused'`.
  - `'ready: setReady shows in roomState, is allowed in POST, and is cleared when the next match starts'`.
  - `'playAgain: in a public room a non-host request during POST starts the next match for both humans (same room code, both get matchStart); a second request while it loads changes nothing'`.
  - `'playAgain: in a private room the host restarts from POST and a non-host becomes ready'`.
  - `'refresh: a sign-in rebind re-broadcasts the room with the account cosmetics'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-presence.test.js tests/server-rooms.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.** `playAgain` counts under the room-request budget (`_creations`), like `startMatch`.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: make the public-room rule host-only, and watch the non-host test fail.
- [ ] **Step 5: Commit.** Message: `Room presence: lobby cards (level, title, card, camo, supporter), equip and loadout slots checked on the server, ready, play again`.

### Task 10: Buy Me a Coffee webhook and rewarded-ad hooks

**Files:**
- Create: `server/accounts/support.js` and `server/accounts/ads.js`
- Modify:
  - `server/accounts/http.js` (`POST /api/webhooks/bmc`, `POST /api/ads/start`, `POST /api/ads/complete`)
  - `server/accounts/index.js` (`supportWebhook`, `adStart`, `adComplete`; pending support applied in `signInGoogle`; `config().support`, `config().ads`)
- Modify: `docs/CONTRACT.md` 6.7 (webhook and ad rules)
- Test: `tests/server-accounts-support.test.js`

**Interfaces:**
- Consumes:
  - Task 7: `grantDays`, `extendLean`.
  - Task 5: the route plumbing.
  - Task 4: `signInGoogle`.
- **`support.js`:**
  - `BMC = Object.freeze({ HEADERS: ['x-signature-sha256', 'x-bmc-signature'], GRANT_TYPES: ['donation.created', 'membership.started', 'coffee_purchase'], DAYS: 30 })`
  - `verifyBmcSignature(rawBody: Buffer, headers, secret): boolean`: the hex HMAC-SHA256 of the raw bytes under the first header present, compared with `timingSafeEqual`, false on a length mismatch.
  - `parseBmcEvent(json): { eventId: string, type: string, email: string, live: boolean } | null`. It reads both shapes seen in the wild:
    - `{ type, live_mode, event_id, data: { supporter_email, id } }`;
    - the flat `{ supporter_email, support_id, … }`, read as type `coffee_purchase` and live.
    - The email is lower-cased.
  - **Unconfirmed:** BMC's public docs do not pin the header or the fields. The 6.7 row and the README say so. The handler logs the header names and keys it read (never the email) on every rejected or unmatched delivery, so the owner can confirm them with the dashboard's "Send test".
- **`POST /api/webhooks/bmc`:**
  - It skips the Origin / JSON / auth checks. The raw body is at most 64 KiB.
  - No secret: 503. Bad signature: 401. Bad JSON: 400.
  - A type not in `GRANT_TYPES`: 200 `{ ok: true, ignored: true }`.
  - In production, `live === false`: 200 `{ ok: true, test: true }`.
  - A seen `eventId` (`markWebhook`): 200, no grant.
  - **Matched:** every account whose Google email equals the supporter email gets `grantDays(id, 'support', 30, eventId)` and `supporter = 1`.
  - **Unmatched:** `addPendingSupport(email, eventId, 30)`, applied by `signInGoogle` when that email signs in.
- **`ads.js`:**
  - `AdProvider = { id: string, start(profileId, wallMs): { sessionId, minMs }, verify(session, proof, wallMs): boolean }`
  - `createDevAdProvider({ minMs = 3000 }): AdProvider`: verify is true once `wallMs − startedAt ≥ minMs`.
  - `createAdSessions(provider, { ttlMs = 600000 }): { start(profileId, wallMs), complete(profileId, sessionId, proof, wallMs): 'ok'|'early'|'unknown' }`. Sessions are in memory, one open per profile, single use.
- **`Accounts`:**
  - `adStart(profileId)`: needs an account (session cookie). It returns `{ sessionId, minMs }`, or null when there is no provider.
  - `adComplete(profileId, sessionId, proof)`:
    - `ok` adds `adsWatched + 1`;
    - at `adsPerUnlock` it subtracts `adsPerUnlock` and grants `grantDays(id, 'ads', 30, `ads:${id}:${count}`)`;
    - it pushes the profile.
- **Routes:**
  - `POST /api/ads/start`: a guest is 401 `{ error: 'signin' }`; no provider is 404.
  - `POST /api/ads/complete { sessionId, proof? }`: 200 `{ profile }`; early is 409 `{ error: 'early' }`; unknown is 404.
- **Battle pass:** `AccessView.battlePass` stays the constant `'soon'`, with no route.

- [ ] **Step 1: Write the failing tests:**
  - `'bmc: a correctly signed donation for a known email adds 30 days and the Supporter badge; a bad signature is 401; no secret is 503'`.
  - `'bmc: the same event_id twice grants once'` (Review Focus 5).
  - `'bmc: an unknown email is held and granted when that email first signs in with Google'` (Review Focus 5).
  - `'bmc: the flat legacy payload is read too; a test event in production is acknowledged without a grant'`.
  - `'ads: a guest gets 401; complete before 3000 ms is early; five completions add 30 days once and reset the count to 0; a session id cannot be reused'`.
  - `'ads: production without AD_PROVIDER has config().ads false and /api/ads/start 404'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/server-accounts-support.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.** Read the webhook body as a raw `Buffer` before any parsing.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: verify the HMAC over `JSON.stringify(JSON.parse(body))`, and watch the signature test fail on a body with spaces.
- [ ] **Step 5: Commit.** Message: `Support and ads: Buy Me a Coffee webhook (signed, idempotent, held for unknown emails), rewarded-ad provider interface with a dev provider; battle pass placeholder`.

### Task 11: Deploy docs, `.env.example`, Docker data volume, and a played check

**Files:**
- Create: `.env.example`
- Modify:
  - `README.md`: "Server options" gains the environment table; new subsections "Accounts and sign-in (Google)", "Support and ads" and "Data and backups"; drop the stale "A Quick Play room starts its next match by itself" sentence.
  - `Dockerfile`: `ENV DATA_DIR=/app/data`, `RUN mkdir -p /app/data && chown node:node /app/data`, `VOLUME ["/app/data"]`
  - `tests/server-docker.test.js`
- Modify: `docs/CONTRACT.md` 6.7 (the env table, as in the README)

**Interfaces:**
- **`.env.example`:** every variable of Global Constraints with a one-line comment. Placeholders are empty values, and `NODE_ENV=production` is commented.
- **README:**
  - **Google:**
    - create an OAuth "Web application" client;
    - add the site's `https://` origin, and `http://localhost:3000` / `:5173` for development, to "Authorised JavaScript origins";
    - set `GOOGLE_CLIENT_ID`.
  - **Session secret:** `SESSION_SECRET` from `openssl rand -hex 32`.
  - **Buy Me a Coffee:**
    - the webhook URL is `https://<host>/api/webhooks/bmc`;
    - set `BMC_WEBHOOK_SECRET` and `BMC_PAGE_URL`;
    - use "Send test" and read the server log line.
  - **Ads:** until the owner picks a network, ad unlocks show "coming soon" in production.
  - **Data:**
    - `data/breachline.db` plus the `-wal` file;
    - back up by copying while stopped, or with `sqlite3 data/breachline.db ".backup x.db"`;
    - the Compose snippet mounts `./data:/app/data`.
  - **Dev login:** `?devlogin=<name>`, refused when `NODE_ENV=production`.
  - **Degraded mode:** what players see.
  - **Proxy note:**
    - sign-in compares hosts, so the proxy must pass the `Host` header (Caddy does; nginx needs `proxy_set_header Host $host`, already in the README block);
    - set `TRUST_PROXY` so the cookie also gets `Secure` from `X-Forwarded-Proto`.

- [ ] **Step 1: Write the failing test** in `tests/server-docker.test.js`: `'docker: the runtime stage has a writable DATA_DIR volume owned by node'`. The second stage sets `DATA_DIR=/app/data`, `chown node:node /app/data` precedes `USER node`, and there is a `VOLUME` line.
- [ ] **Step 2: Run it and confirm it fails.**
  - Run: `node --test tests/server-docker.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Write the Dockerfile lines, `.env.example`, the README sections and the 6.7 env table.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Play it.**
  - Run `PORT=<port> DATA_DIR=<tmp> node server/index.js`, plus vite.
  - Run the CONTRACT 12 PLAY recipe with `bots=5&botplay=1`.
  - Then `curl -i -X POST -H "Origin: http://localhost:<port>" -H "Content-Type: application/json" -d "{\"name\":\"Tester\"}" http://localhost:<port>/api/auth/dev`.
  - Expected:
    - `window.__unkneel.errors` is empty;
    - the server log has no `accounts:` error lines;
    - the curl answer is `200` with an `HttpOnly; SameSite=Lax` `bl_session` cookie;
    - `node -e` with `DatabaseSync` on `<tmp>/breachline.db` lists one `guest` row (the PLAY page) and one `account` row (`dev:tester`).
  - A full match to its end, with XP recorded, is covered in process by Task 6's tests.
  - Stop both.
- [ ] **Step 6: Commit** `.env.example README.md Dockerfile tests/server-docker.test.js docs/CONTRACT.md`. Message: `Deploy docs for accounts: environment table, Google / BMC / ads setup, data volume and backups, .env.example`.
