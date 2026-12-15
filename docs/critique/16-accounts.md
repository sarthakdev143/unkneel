## 16. Accounts, progression and economy

Measured sources: `server/accounts/migrations.js` (full schema, read),
`server/accounts/index.js` (constants at `:58-68`, `createAccounts` at
`:102`, `createAccountsFromEnv` at `:1169`), `shared/progression.js` (full
file, read), `shared/economy.js` (full file, read), `shared/weapons.js`
(1,036 lines). XP figures below are **computed** from `xpToNext()`
(`progression.js:18-22`: `10 * round((800 + 120n + 3n²)/10)`, `LEVEL_MAX =
100` at `:11`), not estimated.

### The XP curve, computed

| To reach level | XP in that level | Cumulative XP |
|---:|---:|---:|
| 2 | 800 | 800 |
| 3 | 920 | 1,720 |
| 6 | 1,330 | 5,290 |
| 11 | 2,120 | 14,260 |
| 16 | 3,070 | 27,650 |
| 21 | 4,160 | 46,220 |
| 33 | 7,400 | 116,380 |
| 51 | 13,880 | 308,300 |
| 76 | 26,110 | 806,510 |
| 91 | 35,240 | 1,269,540 |
| 100 | 41,370 (L99→100) | **1,617,020** |

The header comment (`progression.js:14-15`) promises "quick at first (about
a match per level), then a smooth quadratic climb." Reality: level 1→2 is
800 XP. If a match pays on the order of 1,000–2,000 XP (daily set bonus is
1,000, `DAILY_SET_XP` at `:50`), the promise holds for roughly the first
five levels and then diverges quadratically: L50→51 costs 13,880 XP —
eight to fourteen matches per level — and the final level costs 41,370.

### Blocker

1. **Level 100 is 1,617,020 XP of quadratic grind, sold by a comment that
   says "about a match per level."** At a generous 1,500 XP/match average,
   100 is ~1,078 matches. At 12 minutes a match (§6's own tool timings are
   in minutes), that is ~216 hours of play for the Apex camo and the
   Centurion title. Nothing in the curve plateaus, decays or catches up —
   `3n²` dominates from level ~20 onward. A browser FPS competing with
   Krunker/Shell Shockers (AGENTS.md's stated goal) cannot ask a casual
   web player for 200 hours to see the top of its only progression ladder.
   The unlock catalogue behind the wall (`UNLOCKS`, `progression.js:135-
   178`) contains exactly three metal camos (Obsidian L50, Gilded L75,
   Apex L100) as its prestige tier — the best-looking content in the
   progression system is gated behind the least reachable numbers.

2. **Weapons are not level-gated at all — progression unlocks cosmetics
   only, so the grind buys nothing functional.** Scanning `UNLOCKS`
   (`:135-178`): 12 camos, 10 cards, 16 titles, 10 badges, 2 loadout
   slots. No weapon, no equipment, no perk appears. Every gun in
   `WEAPON_LIST` is available from level 1 (economy permitting, §16
   finding 4). That is a defensible design (no pay-to-win), but it means
   the 1.6M-XP ladder's *only* functional reward is loadout slot 2 at
   level 5 and slot 3 at level 15 (`LOADOUT_SLOT_LEVELS`, `:53`) —
   everything after level 15 is paint. The game teaches players for 15
   levels that levelling gives things, then stops for 85 levels.

3. **The account store fails open, silently, at the exact moment it holds
   the player's unlocks (§4.17, confirmed in schema).** `createAccounts`
   is "optional everywhere": with no store or a throwing store, players
   bind as guests and "nothing is saved, and the game goes on"
   (`accounts/index.js:3-9`), with failures throttled to one log line per
   minute via `guard()`. The schema (`migrations.js`) shows what is at
   stake when it silently stops saving: `xp`, `held_xp`, `matches`,
   `wins`, `kills`, `headshots`, `shots`, `hits`, `streak_days`,
   `referral_code`, `equipped`, `loadouts` — the entire persistent
   identity, in one SQLite file, behind one throttled log line. A dead
   disk presents to players as mysteriously reset unlocks and to the
   owner as nothing at all.

4. **There is exactly one money system and it only exists in one mode.**
   `shared/economy.js:79-81`: `hasEconomy(mode)` is true **only for
   Demolition**. Credits (`START_CREDITS 800`, `KILL_CREDITS 200`,
   `ROUND_WIN_CREDITS 3000`, cap 9,000) and the price table
   (`PRICES :51-70`: Bulwark 2,900 down to free P9) are server-authoritative
   and correctly single-sourced — genuinely good design. But three of the
   four modes have no economy, so the buy board, prices and credit
   management that §10.11 criticises are dead code in 75% of the game,
   and a new player who learns Demolition pricing learns a system that
   vanishes in Classic. The economy-check tool (§6-era) exists because
   this split already produced confusion; the split itself is the design
   debt.

### Major

5. **The schema is one wide `profiles` row (32 columns) mixing identity,
   stats, entitlements and JSON blobs.** `migrations.js:10-42`: identity
   (`kind`, `guest_id`, `google_sub`, `email`), lifetime stats (11 counters),
   social (`referral_code`, `referred_by`), entitlements (`supporter`,
   `lean_until`, `friends_spent`, `ads_watched`) and two JSON columns
   (`equipped`, `loadouts`) all in one row, updated by `ACCOUNT_WRITES =
   [6, 3000]` — six writes per 3000 ms (`index.js:58`). Every match report
   rewrites the whole wide row to bump counters. At 12 humans × matches
   per hour this is fine for SQLite; the critique is that `equipped` and
   `loadouts` as JSON text means the *one* place unlock ownership is
   enforced is application code parsing strings — there is no FK, no
   check constraint, and a malformed JSON loadout column is a silent
   fallback to defaults (validation happens, but to *what* is a rules
   question the schema cannot answer).

6. **Guest identity is a second-class, disposable identity by design.**
   `kind IN ('guest','account')`, `GUEST_MERGE_CAP = 3`,
   `GUEST_PRUNE_DAYS = 7` (`index.js:64-66`), `merged_into` pointer.
   Guests who never link Google lose everything in 7 days of inactivity
   (pruned) and can merge into at most 3 accounts. For a portal game
   (CrazyGames/Poki iframes often block third-party cookies), the
   *majority* of first-time players may be guests whose progress has a
   7-day half-life and no warning copy anywhere in §19's string inventory
   says so. The funnel will read as churn; the cause is a prune constant.

7. **Hidden skill rating is seeded dishonestly.** Migration v2
   (`migrations.js:98-102`): new rows default `rating 700, rd 300`, but
   every profile with ≥3 matches at migration time is seeded to
   `rating 1100, rd 200` — "the regular bots it was facing." So veterans
   of the pre-rating era start 400 points above every newcomer, and the
   matchmaker (if it uses rating at all) puts a brand-new L1 player
   against a pool seeded as 1100s for their first rated matches. A hidden
   rating the player cannot see, seeded from bot difficulty, is three
   layers of unaccountable matchmaking stacked.

8. **Challenge/referral/grant tables anticipate fraud the rules don't
   prevent.** Schema-level dedupe is good (`challenges` PK
   profile+period+challenge; `grants UNIQUE(source, ref)`;
   `webhook_events PK(provider, event_id)`; `match_receipts PK(profile,
   record_key)`). But `referrals.shared_matches` qualification is
   satisfied by two alts shotgunning bot matches together, `pending_-
   support` mints entitlement days for anyone holding an email+ref pair,
   and `daily_counts` (funnel counters, migration v3) stores one number
   per UTC day per metric with no profile link — so the owner's own
   stats (`tools/stats.mjs`) cannot distinguish "100 humans played" from
   "one human, 100 guest rows." The schema was designed for *correctness
   under retries*, not for *adversarial players*, and §15's attack
   surface is the difference.

9. **`held_xp` (unbanked XP) is a column with no client-visible meaning
   documented in the schema.** When does XP bank vs hold, who decides,
   and what happens to held XP on a guest merge or prune? A second XP
   ledger that players cannot see, in the same row as the one they can,
   is how "my XP disappeared" bugs become un-reproducible: support sees
   `xp`, the truth is `xp + held_xp`, and the UI shows level from one of
   them. (§15.14 flags the trust-boundary side.)

10. **Titles are wasted as rewards.** Sixteen titles (`progression.js:
    158-173`: Recruit → Centurion) — the cheapest identity content a game
    has, displayed nowhere structural (no clan, no lobby prominence
    beyond a nameplate). Meanwhile badges are `Tier I..X` at every 10
    levels (`:175`) — the badge "always shows the level", so ten distinct
    badge unlocks are ten frames around the same number. The catalogue
    spends 49 unlock slots and perhaps a dozen of them are visible in
    normal play.

11. **Migration discipline is good; migration *testing* is invisible.**
    Four migrations, each transactional, append-only ("Never edit a
    released migration" — `migrations.js:3`), v2 adding columns + a data
    backfill, v3 a new table, v4 two tables. This is textbook. But there is
    no downgrade path, no backup-before-migrate step evidenced in the
    schema file, and the live server runs from a *different worktree*
    (`../unkneel-live`, AGENTS.md) sharing this `data/` — so a migration
    bug deploys to the public database from a branch checkout. The
    discipline is in the file; the operational guardrail is not.

12. **No password, no recovery, no deletion.** Google-only accounts plus
    guests: lose the Google account and the unlocks are gone; there is no
    export, no deletion endpoint, and the FK-less child tables
    (`weapon_kills`, `challenges` declare no `REFERENCES` on profile —
    only `match_receipts`/`supply_unlocks` in v4 do) mean a manual row
    delete orphans history silently. A player-facing game with a
    `supporter` flag and webhook grants will eventually get a "delete my
    data" and a "chargeback, remove my supporter" request. Neither has a
    code path; both have a schema that fights them.

### Minor (compounding)

13. **Camouflage-by-level is the entire late game.** Levels 50/75/100 give
    Obsidian/Gilded/Apex metal camos (`progression.js:145-147`) — three
    palette swaps on a shader pattern (`metal`, one of five
    `CAMO_PATTERN_KINDS`) — as the reward for ~1.3M XP. The camo system
    itself is elaborate (cover-weighted mean colours, `camoMean :111-119`,
    shader-hash-pinned coverage `:92`); the reward schedule spends it on
    three gradients.

14. **`ads_watched` and `friends_spent` columns exist with no visible
    economy role.** Ads watched (portal monetisation telemetry?) and
    "friends spent" sit in the profile row as counters to nowhere —
    columns written by rules code, read by no HUD element found in §19's
    inventory. Dead counters in a live schema are how a future engineer
    concludes they are load-bearing and never touches them.

15. **`streak_days`/`last_login_day`/`last_match_day` (three day-columns)
    implement a daily-login system the UI barely surfaces.** §19's copy
    census will confirm how little of this the player is told; the schema
    promises a retention mechanic (log in daily, keep streak) that the
    surface (§1) never teaches. Retention mechanics players can't see
    don't retain.

16. **Economy prices are flat and mode-locked.** `PRICES` has no bulk,
    no discount, no sink beyond kit purchase; the credit cap (9,000)
    discards overflow ("excess is lost, not banked", `economy.js:23`) —
    a tax on winning streaks that §10's buy-panel critique compounds by
    showing no stats on the cards you're buying with the money.

*Audit gaps (honest): progression *payouts* per match (XP and scrap per
kill/win/challenge) live in rules code (`server/accounts/rules.js`,
referenced at `progression.js:47-48`) that was sampled via its constants,
not traced event-by-event; the "~1,500 XP/match" figure in finding 1 is
labelled as an assumption with the arithmetic shown so the owner can
substitute the real payout. OAuth flow, cookie flags and session issuance
were not executed. The schema and curve figures are exact.*

---
