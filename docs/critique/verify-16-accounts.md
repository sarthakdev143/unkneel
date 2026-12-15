## Verification of §16 (accounts/economy)

Scope: `CRITIQUE.md:1599-1808` / `docs/critique/16-accounts.md` against `shared/progression.js`, `shared/economy.js`, `server/accounts/{migrations,index,rules,store,rating,support,referrals,backup,funnel,http}.js`, plus `shared/constants.js`, `server/economy.js`, `tools/backup.mjs`. "Computed" values were recomputed by importing the modules in Node (no suite, no server). CONFIRMED = stands; PARTLY = core stands, material detail wrong; WRONG = contradicted by code.

### Header and XP-curve table: CONFIRMED, one gloss wrong

- Every row recomputes exactly: `totalXpFor(100) = 1,617,020`, L99->100 `41,370`, cumulative to L51 `308,300`, to L91 `1,269,540`. `xpToNext` (`progression.js:18-22`) and `LEVEL_MAX=100` (:11) as cited. Rows labelled "51 / 13,880" mean L50->51 costs 13,880 — correct.
- Wrong gloss: "`3n²` dominates from level ~20" (finding 1). At L20 (n=19): base 800, linear 2,280, quadratic 1,083. Quadratic overtakes linear at n=40 (L41). Conclusion unaffected.

### Finding 1 (L100 grind): PARTLY — arithmetic right, payout assumption wrong

- `1,617,020 / 1,500 = 1,078` matches and `x 12 min = 215.6 h` are correct *given* 1,500 XP/match and 12 min; neither is in rules code (duration not re-verified here).
- Real payout is bimodal (Task 2): engaged challenge-completing human ~2,900-3,100/match (~520-565 matches to L100); base-only human ~1,620 (~998); bots-only farmer after match 3: 343-468 (~3,455-4,714). So "~1,100-2,000 matches to L100" holds only for the base-only/low-kill human — understates engaged, massively understates bots-only.
- "A match per level for the first five levels" is understated at real payouts: cumulative to L6 is 5,290 (~3 matches at 1,800/match).
- Metal camos Obsidian L50 / Gilded L75 / Apex L100 confirmed (`progression.js:145-147`, cumulative 294,420 / 780,400 / 1,617,020) — but supply drops bypass this wall (M1).

### Finding 2 (cosmetics only): CONFIRMED with a missed bypass

- `UNLOCKS` by count: 12 camos, 10 cards, 16 titles, 10 badges, 2 slots = **50 rows** (not 49 in finding 10; 47 = excluding the three L1 starters `stock`, `card_basic`, `t_recruit`). No weapon/equipment/perk; slots [1,5,15] (`progression.js:53`); badges 10..100 by 10; titles 1,2,5,7,10,13,16,22,26,30,35,42,55,70,90,100.
- "Every gun from L1 (economy permitting)" stands, but §16 missed supply drops (M1) and weapon mastery (M7), so "everything after L15 is paint behind the wall" overstates the wall.

### Finding 3 (store fails open silently): CONFIRMED core, silence overstated

- Verbatim at `index.js:3-9`; `guard()` logs per site at most 60 s (`LOG_EVERY_MS` :49-50, :140-156). Stakes as listed.
- Not wholly silent: startup logs saving/degraded (:1190); no-store `recordMatch` warns once per process (:1043-1048); ProfileView sends `degraded:true` (:234); equip/saveLoadout return player-facing "Your progress cannot be saved right now." (:822,:825,:838). Match XP loss remains player-silent.
- Missed nuance: `guard()` clears `failing=false` on any success (:143), so `degraded` flickers instead of latching.

### Finding 4 (Demolition-only economy): CONFIRMED, price list incomplete

- `hasEconomy` only `MODE.DEMOLITION` (`economy.js:79-81`; `MODE.DEMOLITION='bomb'`). START 800 / KILL 200 / ROUND_WIN 3000 / cap 9,000 (:10-24).
- `PRICES` has 14 entries (:51-70); §16 omits flash 250, smoke 300, defusekit 400 (:44). Bulwark 2,900 to free p9 correct.
- Missed: credits are an ephemeral per-match ledger (`server/economy.js:151`), no `profiles` credit column; loss pay escalates 1,900/2,400/2,900 (`economy.js:14-22`).

### Finding 5 (wide row / ACCOUNT_WRITES): WRONG mechanism and counts

- `profiles`: 31 columns v1 + 4 v2 = **35**, not 32 (`store.js:64-69`); 10 app tables + `migrations` meta (`store.js:146`).
- "11 counters" not reproducible: 9 career counters (matches, human_matches, wins, kills, deaths, assists, headshots, shots, hits), +xp/held_xp if counted.
- `ACCOUNT_WRITES=[6,3000]` (`index.js:58`) throttles **equip/saveLoadout only** (:483-492,:834,:862; per-profile SlidingWindow, map capped 4,096). Match reports are not throttled by it.
- "Every match report rewrites the whole wide row" is wrong: `updateProfile` sets only patch columns (`store.js:282-291`); match patch ~17 columns, equip 1.
- JSON fallback stands (`parseJson` -> `{}`/`[]`, `store.js:75-82`; `equippedOf` fallback `index.js:181-189`) — but ownership is level *or* `supply_unlocks`, untraced by §16.

### Finding 6 (guest prune/merge): WRONG — the 7-day loss does not exist

- Constants correct: `GUEST_MERGE_CAP=3`, `GUEST_PRUNE_DAYS=7` (`index.js:64-66`).
- Prune requires `matches=0 AND xp=0 AND held_xp=0` (`store.js:382`, via `index.js:716-721`): a guest that played one counted match or earned any XP is **never pruned**, however inactive. "Lose everything in 7 days"/"7-day half-life" (§16.6 and CRITIQUE backlog 7.2) are contradicted; the "never prune >0 XP" fix is already the code.
- Cap direction reversed: one **account absorbs at most 3 guests ever** (`index.js:63`, checks :585,:920); a guest merges exactly once (`mergedInto` guard :919). Not "merge into at most 3 accounts".
- Most never-played guests have no row at all: hello never writes (:657); row created on first counted/kills/assists (:251-260).
- "No warning copy in §19" not re-censused here; its stated consequence does not exist.

### Finding 7 (rating seed): PARTLY — numbers right, visibility/use wrong

- Seeds confirmed: defaults 700/300; pre-rating profiles with >=3 matches backfilled 1100/200 (`migrations.js:98-102` hardcoded; `rating.js:22-46`). One-time only — new profiles always start 700/300.
- Number/RD never sent (`rating.js:2-4`) correct, but the derived tier label **is** exposed (`skillTier` in ProfileView `index.js:400`; chip `client/src/ui/shell/screenMenu.js:272`).
- "Matchmaker (if it uses rating)" resolved: it does — `botMix` targets average-50 vs bot marks 800/1100/1400 (`rating.js:49,135-145`); `pickMatch` bands by 100 (:41,:182-199). A 700 newcomer draws recruit bots (target 650), not the seeded-1100 pool directly.

### Finding 8 (fraud tables): MOSTLY WRONG/stale — inert by design

- Dedupe PKs confirmed (challenges, webhook_events, match_receipts).
- Referrals: `shared_matches` is **never incremented** in current code (migration default only; tests assert 0). `referralOf` returns only `{code,path}` (`index.js:215-217`); "an invite earns nothing" (`referrals.js:1-3`). Alts farming shared matches earn nothing — the attacked qualification does not exist.
- `grants` is dead: no `addGrant` (test asserts `'addGrant' in store === false`); count pinned 0.
- `pending_support.days` always inserted 0 (`store.js:419-421`); grant is `supporter=1` only (`index.js:569-571`). It does not mint days for "anyone holding an email+ref pair" — reaching pending requires valid HMAC first (M4).
- `daily_counts` nuance missed: FIRST/SECOND_STARTED, RETURNED deduped per person/day in memory (`funnel.js:46-52,106-120`); "one human, 100 guest rows" inflates only via fresh guest ids or restart (memory lost, funnel.js:5-8).

### Finding 9 (held_xp): RESOLVED — legacy column, no new held XP created

- Pre-2026-11-29 guest challenge XP was held until sign-in; since then paid as an account's (`rules.js:345-347`). Legacy nonzero rows persist.
- Today `scoreMatch` never passes `held=true` (`rules.js:326-328` default false, all call sites); `heldGain` always 0; `heldAfter = row.heldXp + 0` (`index.js:284-287`). Nothing holds or banks XP now.
- Reads: ProfileView exposes `heldXp` (:389); level always `levelInfo(row.xp)` (:384), so legacy held XP is level-invisible until merge banks `g.xp + g.heldXp` into account xp (:923,:931). Prune requires held_xp=0 (`store.js:382`, moot post-finding 6).
- §16's "truth is xp+held_xp" is backwards for new play (truth is xp), true only for legacy rows. `MatchProgress.held` (`index.js:341`) is just `kind==='guest'`, true even at heldXp 0.

### Finding 10 (titles/badges): PARTLY — counts right, total wrong

- 16 titles, Tier I..X every 10 levels confirmed (`progression.js:158-175`).
- "49 unlock slots" wrong: 50 rows / 47 post-starter. 32 unlocks above L15, all cosmetic (slots done by then).
- Visibility understated: title rides lobby card (`cardOf`, `index.js:456`) and profile. "Perhaps a dozen visible" is unmeasured assertion, unverifiable from rules code.

### Finding 11 (migrations): PARTLY — backup tool exists, unhooked

- 4 migrations, each transactional (`store.js:145-156`), append-only (`migrations.js:3`), no downgrade: confirmed.
- "No backup-before-migrate" true inside `migrate()`, but §16 missed `server/accounts/backup.js` + `tools/backup.mjs` (VACUUM INTO through WAL, integrity_check, keep 14) — manual CLI, hooked into neither server start nor migrate. Gap real, narrower than written.
- Shared-DB risk in weaker form: applied versions never re-run, but any process opening this `data/` on newer code migrates it irreversibly; live runner is `../unkneel-live` (AGENTS.md).

### Finding 12 (no recovery/deletion, FKs): CONFIRMED core, FK claim inverted

- Google+guest only, no export/deletion route (routes: google/dev/logout/webhook/leaderboard, `http.js:261-264`). Supporter only ever set to 1; no revocation/chargeback path (non-grant webhook types ignored, M4).
- v4 REFERENCES exist textually, but `openStore` never sets `PRAGMA foreign_keys=ON` (only WAL/synchronous/busy_timeout, `store.js:450-457`) — even those FKs are inert. No ON DELETE anywhere. §16 understated this.

### Findings 13-16 (minor): mixed

- 13 PARTLY: metal camos 50/75/100, `camoMean` :111-119, shader hash :92 confirmed; "~1.3M XP" wrong (1,617,020 to L100; 294,420 to first metal). Supply drops + mastery: camo-by-level is not "the entire late game".
- 14 WRONG as framed: `ads_watched`/`friends_spent`/`lean_until` are explicitly unused (`store.js:52-57`, pre-2026-11-20 rows keep old values); no accounts code writes them (virtual-row defaults only, `index.js:376`). Dead legacy columns, not live "counters to nowhere".
- 15 PARTLY: `touchStreak` resets after a gap (`rules.js:102-105`); streak bonus `100*min(days-1,6)` max 600 on first-of-day only (:108-110,:333-336); exposed in ProfileView (`index.js:398`). UI surfacing not re-censused.
- 16 PARTLY: cap overflow lost confirmed (`economy.js:23-34`; `server/economy.js:152`). Omitted loss-streak pay (finding 4) and buy-phase swap refund `cost = price - paid`, negative = refund (`economy.js:153-159`) — a real refund mechanic, though no bulk/discount exists.

### Task 2 resolved: actual XP-per-match (`rules.js` XP :27-31, scoreMatch :315-361)

Counted human match, subsequent-in-day, killsXp=100/kill base (verified by running scoreMatch):

- 10 kills/3 assists win: 1000+120+500(WIN)+250(COMPLETE) = **1,870**; loss **1,370**. 5k win 1,290; 15k win 2,370.
- Medals add 5/15/40 per bit by tier (`constants.js:465`; `xpForKill` rules.js:43-48): ~+5-15% on kills line, small.
- First-of-day: +750 plus streak bonus up to 600 (:333-335), once/UTC day — alone (1 match/day) worth +750/match.
- Challenges: daily completions avg ~636 XP; completed daily set (2 core+1 style) ~1,907 + 1,000 set bonus (`DAILY_SET_XP`, progression.js:50) = 2,907/day. Weekly avg ~2,929 x2 drawn = 5,857/week. At 3 matches/day amortised ~969+279 ≈ 1,248/match *if completed*; at 10/day ~375/match.
- BOTS-ONLY (the §16 blind spot): after 3 counted matches, factor 0.25 on play/win/complete, no first-of-day/streak/challenges (`rules.js:58-71,317-338`): 10k/3a win **468**, loss **343**. First-3 exemption pays full.
- Uncounted (counted needs >=120 s presence, `COUNTED_MATCH_MIN_MS` rules.js:59): kills/assists only (1,120 in the 10k/3a case).
- Dead constants: `XP.CONFIRM=100`, `XP.DENY=50` (:28) paid nowhere in scoreMatch/playLines.

Matches to L100 (1,617,020): engaged 3/day completing ≈2,868-3,118/match -> **~520-565**; base-only human mix ~1,620 -> **~998**; §16's 1,500 -> 1,078; bots-only -> **3,455/4,714**. The 1,100-2,000 band holds only base-only; both tails break it. Even engaged, at an unverified 12 min/match, that is ~105-115 h.

Challenge catalogue (never sized by §16): 21 defs (`rules.js:118-141`) — 14 daily (core: kills25/600, headshots8/700, wins2/800, assists8/550, matches3/500, streak5-max/600; style: knife2/700, AR15/600, SMG15/600, BR12/600, shotgun10/650, sniper6/700, sidearm6/650, frag2/650) and 7 weekly (kills150/3000, wins10/3500, headshots40/3000, knife10/3000, streak10-max/2500, matches15/2500, LMG60/3000). Draw 2 core+1 style daily, 2 weekly, seeded `hash(profileId|periodKey)` (:155,:178-185) — per-player deterministic. At 10 kills/match: w_kills ≈15 matches; w_headshots 20+ matches at 2/match (over a week for 1/day players); knife/frag styles gate on kit. Legacy draw kept mid-day via `drawFor` (:239-246); set bonus gated by SET_ID marker, once/person/day across rooms and merges (:145-150, `index.js:276-277,324,953-955`).

### Missed MAJOR issues §16 did not trace

- **M1 Supply drops bypass the level wall.** Every 3rd counted match grants one uniform random camo/card/title with level > current and not owned (`index.js:309-319`); badges/slots excluded. At L1 pool = 35 (11 camos/9 cards/15 titles), so Apex (L100) can drop on match 3 at ~1/35 per drop. `ownedIdsOf`/`equippedOf` honour supply above level (:174-189). Undercuts findings 1-2, 10, 13.
- **M2 Bots-only economics** (Task 2): 343-468/match and zero challenge progress after match 3 — the game's main anti-farm lever and solo-grind punishment, hidden by §16's single XP/match assumption.
- **M3 Merge conflicts** (`mergeGuest`, `index.js:916-960`), absent from §16: stats + weapon_kills summed; xp+heldXp banked; rating = surer of two, never blended (`rating.js:123-128`); streak/lastLoginDay/lastMatchDay = max; equipped/loadouts taken from guest **only if account's empty**, else discarded; guest name/referral/supporter dropped; receipts + supply unioned (`store.js:346-351`); today's SET_ID carried (:953-955) but **all other guest challenge progress deleted** (:956), and seed changes guestId->profile id (`seedOf` :75-77) so today's draw also changes. Cap-hit sign-in still rebinds live sockets to the account (:586-589), stranding the unmerged guest row behind the session cookie.
- **M4 Webhook path** (§16 sampled only schema): `POST /api/webhooks/bmc` raw body <=64 KB, 120/60 s per address (`http.js:29-35,252-259`); `supportWebhook` (`index.js:1106-1148`): 503 without secret/store, **401 on bad/missing signature before parsing**, 400 bad JSON, 200-ignored unparseable/non-grant, 200-test for `live_mode=false` in production; dedupe `bmc:{type}:{eventId}` inside `durable()` fsync transaction (:1128-1139); unmatched email -> pending (days 0) -> supporter=1 at next sign-in (:581,:1132-1138). Verification (`support.js:21-35`): HMAC-SHA256 hex over raw body, `timingSafeEqual`, optional `sha256=`, first of `x-signature-sha256`/`x-bmc-signature`. Opposite-direction risk §16 missed: scheme marked **UNCONFIRMED** (`support.js:3-7`) — if BMC signs differently every legit donation 401s (false-reject); legacy flat payload hardcodes `live:true` (:57), skipping the production test guard. Refusal logging (`describeDelivery`, never email) exists to confirm via BMC "Send test".
- **M5 Retired access economy is inert dead schema**: lean_until, ads_watched, friends_spent, grants, referral qualification (findings 8, 14). §16 audits a live fraud surface; tests pin it inert.
- **M6 FKs inert** without the pragma (finding 12): §16 credits v4 with enforced integrity it lacks.
- **M7 Weapon mastery** omitted progression track: tiers 50/150/500 kills/gun (`index.js:158-167`), `masteryGained` per match (:303-308), fed by `weapon_kills`. Not level-gated, not in `UNLOCKS`.
- **M8** Dead `CONFIRM`/`DENY` XP constants (Task 2); `MatchProgress.held` mislabels every guest match "held" (`index.js:341`).

### Corrected numbers at a glance

| Item | §16 claim | Code (computed where marked) |
|---|---|---|
| totalXpFor(100) | 1,617,020 | 1,617,020 (computed, exact) |
| UNLOCKS rows | 49 slots / sums to 50 | 50 rows; 47 post-starter (computed) |
| profiles columns | 32 | 35 (31 v1 + 4 v2) |
| app tables | (unstated) | 10 + `migrations` meta |
| XP/match assumption | ~1,500, ~1,078 matches | 343-3,118 by case (Task 2) |
| Guest prune | everything after 7 d | only matches=0/xp=0/held=0 rows |
| Merge cap | guest -> at most 3 accounts | account absorbs at most 3 guests ever |
| held_xp today | second unseen ledger | legacy only; heldGain always 0 |
| Referral qualification | alt-farmable | never incremented; earns nothing |
| pending_support days | mints entitlement days | always 0; supporter=1 only |
| ads/friends columns | written, read nowhere | written by nothing; explicitly unused |
| Rating visibility | player cannot see | number hidden; tier label shown |
| v4 FK integrity | REFERENCES present | inert: no `foreign_keys=ON` |

Additional loadout/economy checks:

- `LOADOUT_SLOT_LEVELS` [1,5,15] and `loadoutSlotsFor` clamp to >=1
  (`progression.js:52-60`); slot unlocks in `saveLoadout` error messages
  name the level (`index.js:853-855`). §16 finding 2 correct here.
- Save-loadout sanitises weapons only, no level check on weapon ids
  (shared/loadouts via `index.js:860`): guns truly are L1-available.
- `priceOf` rejects inherited keys (`constructor`) and wrong-slot items
  (`economy.js:99-109`); `itemsFor` sorts cheapest-first (:116-125).
- `kitPanelFor` (`economy.js:90-92`): buy board only in economy matches
  online; Training/offline always Arsenal. §16 finding 4's "system
  vanishes in Classic" is by design, and offline has no economy at all.
- Credits never persist: no credit column in any migration; balance
  lives on the match player (`server/economy.js:151-152`).

Challenge-draw evidence (computed examples):

- `drawChallenges(7, 'd2026-12-16', 'daily')` -> d_headshots, d_wins,
  d_shotgun (2 core, 1 style), illustrating the draw shape in Task 2.
- Weekly draw takes 2 of the 7 weekly defs; daily pools are 6 core / 8
  style, so a style daily is unavoidable 1-in-3 days' slots for kit-gated
  metrics (knife/frag/class kills) even for core-focused players.
- `metricValue` (`rules.js:197-220`): wins/matches metrics require
  `counted`; class metrics sum `killsBy` by weapon class; streak metric
  is max-mode (`advance`, :249-251) — a 5-streak daily can complete in
  one good life, a 10-streak weekly is the catalogue's hardest target.
- Bots-only exclusion also zeroes challenge progress via `excluded`
  (`rules.js:321,338`), except during the first-3 exemption (:319).

### Net assessment

§16's curve arithmetic and schema transcription are exact for a hasty pass; failures cluster where it confessed it did not trace code: payouts (finding 1, held_xp, challenges), guest lifecycle (prune/merge both inverted), and everything retired by the free-gameplay ruling (referrals/grants/ads/friends/lean audited as live fraud surface). Most consequential omission is M1: the prestige wall behind the Blocker has a random side door every third match.

*Gaps (honest): match duration (12 min) and §19/§1 UI surfacing (guest warnings, streak/title prominence) were not re-measured in client code or play; OAuth/session execution, BMC's real signing scheme, and cap-hit merge/rebind across two clients were read, not exercised; no tests were run, so test-pinned claims rest on cited test files, not fresh runs.*
