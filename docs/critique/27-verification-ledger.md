## 27. Verification ledger (second-wave adversarial re-check)

*Status: COMPLETE — 12 of 12 verifiers returned. **Where this ledger and
earlier sections disagree, this ledger wins** (it was re-derived from
source; §§14–26 contain known-wrong numbers listed below as CORRECTED/
WRONG). Verify reports: `docs/critique/verify-*.md` (12 files).*
This ledger is appended to after each return; it will be folded into
`CRITIQUE.md` as §27 when the batch completes. Verdicts: CONFIRMED =
stands as written; CORRECTED = wrong/inverted, replacement given;
OVERSTATED = direction right, mechanism/scale wrong. Full verifier
reports: `docs/critique/verify-*.md`.*

### §20 protocol — census wrong, three majors refuted

Source: `verify-20-protocol.md` (225 lines).

- **Census CORRECTED:** 24 C2S (22 cold + 2 hot), 25 S2C (23 cold + 2
  hot), 45 cold total — not §20's "25/25 cold, 50 cold". **PROTOCOL is
  40**, not 30. Member lists in §20 were right; headers wrong.
- **Blocker 1 (`cmd.rt` trusted) STANDS, strengthened:** server's own
  WS-ping RTT (`conn.rtt`) is trustworthy and still unwired for `rt`.
  New nuance: `rt<=0` degrades to no-rewind; pre-sync window ~0.6–1 s is
  self-disadvantage, not a hole (§20.10 overstated).
- **Blocker 2 OVERSTATED:** `baselineFor` (`server/snapshot.js:266-271`)
  already maps evicted/future/foreign acks to full frames; reader resets
  ack to 0 on missing baseline (resync ≤1 frame). No permanent desync.
- **Major 3 (no schema validation) REFUTED:** two-layer per-type check
  table (`validateClientMessage` + `server/validate.js`) runs pre-routing.
- **Major 6 (voice QoS) REFUTED:** voice media is WebRTC P2P, never
  crosses the game socket; per-class rate buckets exist (chat 4/3 s,
  voice 100/s, input 120/s…).
- **Major 8 (no serialise-once) REFUTED:** `broadcastState` serialises
  once (`room.js:708-715`).
- **Major 9 HALF-WRONG:** gateway caps frames at 8192 B (`maxPayload`)
  pre-decode; snapshot reader caps rows/events/varints.
- **§20.12 bomb fragility WRONG:** bomb state is a 12-number block in
  *every* snapshot (~19 B); the 7 cold `bomb*` S2C types are dead
  definitions, never sent (live path: snapshot events 24–31).
- **Quantisation scope CORRECTED:** cm/mrad applies to public rows/
  projectiles/smokes/bomb/events only — `self` is absolute float64s,
  input yaw/pitch is JSON at 1e-5 (§20.14 wrong for self/input).
- **Computed bandwidth (new):** steady delta ≈103 B (full 302 B, idle
  19 B) → ~3.1 KB/s down + ~2.8 KB/s up payload/client at 12p/30 Hz;
  framing overhead exceeds upstream payload. Biggest waste: `self`
  block absolute float64s (9 B/timer) vs tables' 1-byte diffs.
- **Missed:** `MAX_CMDS_PER_MESSAGE=8` semantics (whole-message null +
  strike), strict sequence law in `cmdQueue.js`, server-32 vs reader-64
  ack ring asymmetry, input still JSON (~46 B/cmd).

### §16 accounts — curve exact, lifecycle inverted

Source: `verify-16-accounts.md` (173 lines).

- **XP curve CONFIRMED exactly:** `totalXpFor(100) = 1,617,020`. One gloss
  wrong: quadratic overtakes linear at L41, not ~L20.
- **Guest prune WRONG (Blocker-level error in §16):** prune deletes only
  never-played guests (`matches=0 AND xp=0 AND held_xp=0`,
  `store.js:382`). Any guest who played is **never pruned**. The
  "lose everything in 7 days" claim and backlog item 7.2 are void.
  Merge cap direction also reversed: one account absorbs ≤3 guests ever.
- **XP/match assumption WRONG both ways:** engaged humans ~2,900–3,100/
  match (~520–565 matches to L100); bots-only after match 3 pays
  343–468/match with zero challenge progress (~3,455–4,714 matches).
  §16's "~1,100–2,000" holds only for base-only humans.
- **Missed MAJOR — supply drops:** every 3rd counted match grants a
  random above-level camo/card/title (pool 35 at L1; Apex droppable on
  match 3). The prestige wall §16 Blockers 1–2 describe has a side door.
  Also missed: weapon mastery track, merge deleting guest challenge
  progress, bots-only economics (anti-farm lever), full BMC webhook
  path incl. UNCONFIRMED signing scheme false-reject risk.
- **Wrong mechanism:** `ACCOUNT_WRITES` throttles equip/saveLoadout
  only, not match reports; `profiles` is 35 columns not 32; updateProfile
  patches ~17 columns, not whole-row rewrites.
- **Stale fraud surface:** referrals never increment (`shared_matches`
  always 0, "an invite earns nothing"), `grants` dead, `pending_support`
  days always 0. §16 audited retired systems as live attack surface.
- **`held_xp` RESOLVED:** legacy only (pre-2026-11-29); nothing holds XP
  now; §16's "truth is xp+held_xp" is backwards for current play.
- **FKs understated the other way:** v4 REFERENCES exist but
  `foreign_keys` pragma never enabled — even those FKs are inert.
- **Rating:** seeds confirmed; tier label *is* shown to players (number
  hidden); matchmaker does use rating (`botMix`/`pickMatch`).
- **Backup tool exists** (`backup.js`/`tools/backup.mjs`, manual CLI,
  unhooked) — §16.11 gap real but narrower than written.

### §21 bots — displayed cells right, prose around them wrong

Source: `verify-21-bots.md` (218 lines).

- **Parameter count WRONG:** 36 parameters, not 32; §21's table shows 15
  rows / 16 params and omits 20 (incl. `aimFreq`, `burstScale`,
  `hurtDelayRand`, `triggerHigh`, `flinch` — some carrying §21's own
  findings). Every *displayed* cell is correct; `hurtDelayRand` omission
  makes recruit effective delay 0.3–0.5 s, not 0.3 s.
- **`triggerHigh` INVERTED:** recruits *hold* fire while >1 target-radius
  above aim point (`gun.js:152-153`) — §21 Major 4 says the opposite.
  Recoil literacy exists (spread-gated trigger, burst×scale, `recoilComp`
  pullback); §21's "no recoil literacy" is overstated.
- **Notice delay CORRECTED:** at spotRange = 2.5× reaction → recruit
  **1.3 s at 24 m**, not 3.2 s (3.2 s is the cap, reached ~44.5 m).
  3rd-tick sampling adds ≤33 ms quantisation, not a 3× stretch
  (elapsed-time accumulation, `senses.js:247-255`).
- **Veteran hurt exactness OVERSTATED:** values 0/0 confirmed, but exact
  knowledge creates no target — firing still needs `canSee` this tick;
  through walls the veteran only orients. "Indistinguishable from
  cheating" is wrong. Missed: damage-from-visible-shooter is instant+
  exact at *every* tier.
- **CONFIRMED:** no lean/slide (also: no sprint-while-firing at all);
  omniscient teammate errands (understated — also `pickTarget` scoring
  and grenade `acceptable()` use true positions); Stronghold single-
  point pile-up; ROLES numbers.
- **`cPenalty` "persist forever" WRONG:** never decays but eviction
  (>8 maps) or restart resets it.
- **Missed MAJORs:** only mean think-time is gated (<0.3 ms, 8 bots,
  testrange; harness computes p99 but targets mean only); shared
  per-map planner budget (480/tick) stalls bots under load; team intel
  channels are omniscient beyond errands (global call-outs every tick,
  fire pings to whole side, no LOS/hearing gate); veteran-only
  posed-head perception hidden outside skill table; mode-blindness
  (idle `objective()` data unused; revive targets lowest-id downed
  only); zombie ban is one settings-validation layer deep; >5 faults
  silently benches a bot to statue for the match.

### §23 maps — census exact (0 diffs), prose wrong in six places

Source: `verify-23-maps.md` (288 lines).

- **Census table + all 226 Appendix F rows recompute EXACTLY.** Zero cell
  diffs, zero arithmetic errors. The hasty part is clean.
- **`water: 3` FABRICATED:** `MapDef.water` is one `{y,min,max}|null`
  plane (Drydock/Beacon), null ×7. No count-3 field exists. Same class:
  `rounds` 146/25 counts right, but it's the visual-cylinder list, not a
  dead flag.
- **"No spawn-safety test" / "Graveyard has no validity test" FALSE:**
  `tests/map-spawn-facing.test.js` covers all 9 maps (21/21 pass when
  run), plus `validateMap` grounding and `spawnReachability()` passing
  on all nine. True narrower claim: no `tests/map-graveyard-*.test.js`
  *file* (Sandhaven/Testrange share that).
- **Appendix F flag undercounts:** 64 flagged windows is internally
  perfect, but passability criterion gives **72 openings ≤1.2 m** —
  8 Sandhaven door-labelled hatches (0.7–0.9 m) escape the window-only
  flag; all 38 Sandhaven windows fail crouch (46/93 openings admit no
  crouched body).
- **Cordon mechanism corrected:** zero `b.wall/b.room` calls — buildings
  are `carve()` voids + facade props with `collide:false` (no solids at
  all; `bulletPass` inert). Reachability is NOT blind (solids-walking
  reach passes); only openings-based census is blind.
- **§23.5 contrast sentence wrong:** Foundry has 0 windows, Bluestone
  and Graveyard share Railyard's 6d/2w-scale split — Railyard is not the
  outlier claimed. `sightBlockers` is auto-generated per sight-box prop
  (Sandhaven 206 = awning maths), not a policy mystery.
- **Beacon "unexamined" overstated:** absent from §3/§12 (true), but has
  design+validity tests and full spawn/reach coverage. Mirror census:
  6 maps mirror on x; Beacon/Graveyard/Testrange don't.
- **Missed entombed lights worse than Graveyard's:** Bluestone 8/12
  light positions strictly inside barrier solids (fixture `none`, so
  harm is bake/intent); Railyard 1 (`flood` fixture, visible). Five maps
  sit exactly at `MAP_MAX_LIGHTS` 16 — the recurring 16 is a cap.
- Spawn counts double-count: FFA pools reuse team positions on several
  maps ("26 FFA spawns" overstates unique positions on Drydock).

### §14 audio — census arithmetic wrong, identity inferences refuted

Source: `verify-14-audio.md` (135 lines).

- **Headline census WRONG:** 1,034 audio media files (517 mp3 + 517 webm)
  = 7,274,304 B, plus 6 music oggs = 1,923,936 B; combined 1,040 files =
  9,198,240 B — not §14's "1,040 audio files, 8,796,240 B plus 6 music".
  Appendix A itself sums correctly to 9,198,240 B (it includes music).
  Single-format payload is 4.24 MB (mp3) / 3.04 MB (webm), not ~5 MB.
  Format choice is deterministic code (`samples.js:110-117`) and *is*
  recorded in `audio.stats` — §14.1's "player cannot know" is half-wrong.
- **Identical size ≠ identical waveform — main §14 inference REFUTED:**
  all five beds share 193,892 B mp3 but hashes, webm sizes, sources
  (`desertGrass`/`wharfWater`/…), centroids and durations all differ —
  same 32 s CBR loop grid, distinct recordings. Same for steps/vitals/
  impacts spot-checked: hashes differ, webm sizes vary. "One pad", "one
  noise burst re-rendered", "same template" headlines are overstated;
  §14 conceded no null-test yet asserted identity anyway.
- **Hydra is SILENT in the shipped game (missed, worse than §14.6):**
  `player.js:79-81` intends Cinder fallback, but `bank.get('shot:hydra')`
  returns the empty record (`soundIndex.js:30`, absent from
  `sampleFiles.js`), so the `||` fallback never fires; with
  `recipes:null` (`index.js:302`) the shot emits nothing. The synth
  recipe §14 cites exists only for tests/tools (`synth/weapons.js:144`) —
  a 25-file, 173,455 B corpus §14's census omitted entirely.
- **Count errors:** shell stems 31 not 48 (27 + `shell-insert` ×4);
  `imp-*` has 10 surfaces not 11; several bucket examples wrong
  (`metal-1/2` are 1,940 B not 1,556 B); 64/517 stems have webm > mp3,
  not tinnitus alone (§14.10's "the one cue" wrong).
- **Refuted §14 claims:** `sampleFiles.js` is *generated*
  (`tools/sfx/build.mjs`, header line 1) with measured drift 0 both ways
  and pinning tests — §14.12's "hand-maintained, unchecked" is wrong.
  Music has a synthesized fallback (`musicFiles.js:18-19,261-266`) across
  7 slots — §14.8's "no fallback" wrong. Loudness spec exists
  (CONTRACT −14 LUFS BS.1770 + per-family ladder; MUSIC.md) — §14.20
  inferred absence from filenames. `mix.js` is not largest (`sampleFiles`
  and `wiring` exceed it); per-weapon tails/voices exist (`WEAPON_TAIL`,
  `GUN_VOICE`, `mix.js:143-207,618-631`) refuting §14.6.
- **Missed engineered mitigations:** 32-voice stealing with priorities,
  masking-aware early cut, compressor→limiter→safety chain, mute/
  hidden/dispose lifecycle, sample-load concurrency caps, hover/tick
  45 ms rate limit. Voice chat bypasses game mute entirely (own
  AudioContext) — worse form of §14.15.
- **CONFIRMED:** announcer = exactly 10 one-variant clips, no plant/
  defuse line; emitters = 3 single-takes; no `.wav`; voice chat flat,
  STUN-only, swallowed `play()`.

### §15 security — mitigations I claimed missing actually exist

Source: `verify-15-security.md` (204 lines).

- **§15.4 WRONG:** server already has `sanitizeName` allowlist +
  `sanitizeChat` caps (`protocol.js:1134-1144`, applied on every join/
  relay path); client has exactly **one** `innerHTML` in all of
  `client/src` — a constant Google-logo SVG. User strings render via
  textContent/text nodes. No evidenced XSS sink in either layer.
- **§15.12 WRONG:** static server has dot-segment denial, root checks,
  `realpath` containment (`static.js:411-416,424-425,448-449`) and a
  test planting `/.env` already exists (`server-static.test.js:299-315`).
- **Dead kick NARROWER than §15.1:** `log`/`removePlayer` no-op, but
  `conn.close(1008)` executes and the close handler removes the player
  via `rooms.leave`. Load-bearing defect stands altered: no bar, no
  `refusedUntil`, 1008 retryable (reconnect in 1 s) vs final 4008.
- **Thresholds OVERSTATED:** `statFlagged` +50 alone never kicks (true),
  but snap +35/event and spin +25/event are uncapped — 3 snap-hits reach
  100. True claim: smooth aimbot evades both; stats alone never kick.
- **Proxy trust OVERSTATED:** direct remote XFF ignored unless peer is
  loopback/listed; spoofing needs a trusted proxy that fails to
  overwrite or a shorter-than-hops chain (which current code trusts
  whole — §15's fail-closed fix names that exact line).
- **CSP question RESOLVED adversely-by-design:** `PAGE_CSP` ends
  `frame-ancestors *` (`static.js:138`) — anyone-may-embed is deliberate
  for portals. Worse twin §15 missed: **Workers port drops CSP/HSTS/
  nosniff entirely** (`fps-server/src/index.js:36-49`), and arbitrary
  `?room=` names mint fresh per-DO rate-limit buckets (N2) — concrete
  mechanism behind §15.9's budget claim.
- **Guest token resolved:** 128-bit id + HMAC-SHA256, timing-safe,
  ≤200 chars; weaknesses are no expiry/revocation, localStorage (not
  HttpOnly), no IP binding. Theft = theft of mergeable progress.
- **Referrals/grants OVERSTATED:** referrals earn nothing
  (`shared_matches` never incremented), `grants` has no writer,
  `pending_support.days` always 0; webhook is fail-closed (503/401,
  HMAC `timingSafeEqual`) with forged-sig test — real risk inverted:
  UNCONFIRMED BMC signing scheme may false-reject legit donations.
- **CONFIRMED:** `cmd.rt` 300 ms trust (Blocker 1 stands), Workers
  `rtt===0`/no-heartbeat/copied constants, HSTS conditional mechanism,
  no `npm audit`, email plaintext+indexed.

### §24 lifecycle — settings versioned; blur symptom narrower

Source: `verify-24-lifecycle.md` (207 lines).

- **§24.6 REFUTED:** settings ARE versioned — `SETTINGS_VERSION = 10`
  (`core/settings.js:39`), `_v` persisted, eight conditional migrations,
  legacy `breachline.` key migrated. Residuals: forward-version (`_v>10`)
  silently drops unknown keys on downgrade; v9 undocumented in chain;
  other localStorage keys unversioned.
- **Blur symptom PARTLY WRONG:** `onBlur` omits exactly the fields §24
  lists, but alt-tab lock loss normally fires first: `onLockChange` →
  `refreshMode` → `clearLatches()` clears ads/crouch/lean/swallowFire
  and zeroes look. Residual stuck-state only for blur-without-lock-loss
  and touch/gamepad (no-lock) paths. `visibilitychange` absence in
  `core/input.js` CONFIRMED, but client-wide "not first-class" too broad
  (app.js listens, emits EV.VISIBILITY, hidden frames at 100 ms).
- **Dispose census WRONG as evidence:** recount = **334 `.dispose(`
  occurrences / 117 definitions** in `client/src` (not "100+ floor").
  Two named counterexamples actually dispose (viewProbe targets, audio
  graph/context). Production never calls `app.dispose()` — match
  teardown is `onMatchEnd`, which §24 never audited. Accumulation
  remains UNPROVEN (no soak measured).
- **`runStep` CONFIRMED narrower:** 240 *consecutive* (success zeroes),
  disables one frame hook not a whole subsystem, lines off by one;
  failures do reach `debug.reportError` (toasts only under `?debug`).
  Missed nuance: hidden failures still increment, so a hook failing
  only while hidden dies on first visible frame.
- **Boot swallow PARTLY:** catch at `:48-50` guards only glob
  construction; real swallow is boot-loop nulling `ctx[key]` and
  continuing to menu. Knife `.catch` is prefetch-only; real path
  reports + retries with backoff.
- **Missed MAJORs:** partial-init orphans (ctx assigned before init,
  failures never dispose — subscriptions live forever); disabled
  `game.update` ⇒ unbounded net queue for page life (composes §24.1 +
  §11.6); cross-tab settings clobber (no `storage` listener, whole-
  record debounced writes); cancelled water build leaks its part.
- **REFUTED:** `window.__unkneel` ships on public hosts (dev/loopback only,
  `debug.js:19-29`); preview-stage "each open builds" false in-match
  (`stageHost` lazy-once + linger). Reconnect wipe CONFIRMED but timing
  corrected: 9 s silence tolerance — not "any 2 s hiccup".

### §25 build/deploy/CI — census exact, several mechanisms inverted

Source: `verify-25-build.md` (276 lines; one fresh `vite build`, exit 0:
578 modules, same 4 warnings, `[precompress] 43 files`).

- **Confirmed exactly:** dist census (1,444 files / 52,090,106 B, same
  hashes), 4 ineffective dynamic imports, `chunkSizeWarningLimit: 2500`,
  `branches-ignore: [main]`, `run_worker_first` load-bearing with no
  test reading the toml, gateway constant values equal today (2 truly
  exported), tick/RTT divergence (16.67 ms interval vs 4 ms pump,
  `conn.rtt` stays 0).
- **Precompress scope FALSE (§25.7):** `server/precompress.js` skips
  non-compressible extensions, gzip-magic files, `.br/.gz`, index/
  manifest, <8 KiB and >16 MiB. Reproduced build printed
  `[precompress] 43 files` — not siblings for 1,444. CI's production
  build also precompresses; only the size test's temp build skips it
  (and gzips itself). Divergence real, mechanism misdescribed.
- **"Two production servers" OVERSTATED:** `fps-server` is in-repo but
  not wired into the live tunnel deployment and never deploy-verified
  (its own README says so; `public-link.mjs` has zero fps-server refs).
  One production host + one complete-but-unverified second host.
  Constants equal today, but `welcome()` has ALREADY drifted (Node adds
  conditional `guestToken`/`client`; GameRoom lacks both).
- **Validation direction INVERTED (§25.16):** invalid map → `finish()`
  throws → map marked unavailable → build ships NO assets for it and
  server excludes it. A broken map silently *vanishes* with a green
  build — worse than §25's "ships refused assets".
- **Tunnel-upload cost overstated, arrow order reversed:** real path is
  Pages → workers.dev Worker → VPC → tunnel → PC; Pages edge serves
  assets/models/art/audio (incl. both 8 MB flyovers) once per build.
  Only HTML/manifest/json/xml/api/ws traverse the tunnel.
- **Build-size blindness partly wrong:** test budgets world assets per
  map + first-match, flyovers ≤8 MiB with lazy-load test, kit packs,
  all music slots. Truly unbudgeted: total dist bytes, audio total.
  Flyovers are menu plates, not map-load waits. Build time 8.33 s not
  reproduced (15.50 s + 30.9 s precompress callback here; machine-
  dependent, §25 repeats it uncaveated).
- **Missed:** Dockerfile as third host shape (new tool import breaks
  Docker unless 3 files change together); no deploy workflow at all
  (human runs play/public/wrangler; CI-green ≠ shipped bytes); Workers
  host dropping Node CSP headers (also §15 N1); `job.yml` unaudited
  privileged runner (arbitrary dispatch command, 300 min, no
  concurrency); CI builds multiplied (test + size-test + per-browser-
  leg rebuilds, up to 14 precompress passes); immutable-cache rule
  triplicated with no test that every `/assets/` file is hash-named;
  licence public-dir hole (deleted public licence = green build, 404
  link); edge-vs-origin cache divergence for same files.
- **Audio count route wrong (§25.3):** 517 mp3 + 517 webm = 1,034 files
  (517 cues, not ~520) + 6 music = 1,040 total reached by wrong route.
  Barlow licence credit is CORRECT (font ships; §25.11/§13.11 wrong) and
  licence list is test-pinned byte-for-byte. `fonts.css` is 51 lines.

### §18 CSS — census exact, interpretation wrong from a scope error

Source: `verify-18-css.md` (249 lines).

- **Root cause of most §18 errors:** tokens live in
  `shared/ui/tokens.css` (imported first, `main.js:6`), which §18 never
  opened — every "no token/scale/rule exists" claim traces to judging
  the system from inside `client/src/ui` only.
- **§18.7 reduced-motion REFUTED:** 22 `@media (prefers-reduced-motion)`
  blocks in 20 files + JS `matchMedia` consultation. **§18.8 focus
  REFUTED as stated:** `:focus-visible` ×50 incl. global rule
  (`styles/base.css:94-97` over `.bl-layer` roots). Residual: indicator
  *style* inconsistent (56 `outline:none` relying on per-component cues).
- **Type scale reading WRONG:** CONTRACT 10.2 mandates four sizes *per
  surface* (shell 48/16/14/12, HUD 46/28/14/12, pinned `tokens.css:71-72`)
  — six token values across two surfaces is documented design, not
  drift. One literal `16px` bypass stands.
- **Z-index:** distinct values **7, not 13**; `--bl-z-*` scale exists
  (`tokens.css:107-110`) with zero component uses (true residue); all
  ten `-1`s are decorative layers, none interactive — "invisible button"
  mechanism unsupported.
- **Colour:** tokens exist (22, `tokens.css:10-44`); brass is *per-
  surface* tokenised (8 local definitions + 13 `var(--x,#c9a66b)`
  fallbacks that would silently stale). Bigger surface §18 missed:
  212 distinct `rgb()/rgba()` literals, 415 occurrences.
- **`backdrop-filter` ×14 recount:** 4 comments + 5 `none` lines + only
  **3 blur rules** (buy dialog over live match is the real per-frame
  one; 2 profile/home over flyover). §18.1's epidemic framing retired;
  the 3 `none` rules are later strata correcting earlier glass.
- **`!important` ×18 mechanism WRONG:** all 18 are state guards
  ([hidden] displays, killcam hide-states, reduced-motion caps) — none
  is strata escalation. Cascade-warfare conclusion unsupported.
- **Clipping mechanism CORRECTED (§18.9):** Controls/Settings rows sit
  in a *scrolling* window (`overflow-y:auto`) with edge-fade masks and
  `content-visibility:auto`, not fixed-height amputation. New related
  finding: scrollbars hidden (1px track only) — cut rows read as
  "clipped", not "scrollable".
- **Missed M1 (load-bearing):** coarse-pointer 44px floor in
  `mobile.css:11` targets `.sh-btn`, which occurs exactly once repo-wide
  (itself). Real shell buttons are `.bl-btn` at 40px — the floor never
  applied to them. Concrete CSS mechanism under §1's touch findings.
- **Missed M3:** shortlist of provably-unemitted selectors (`.sh-btn`,
  `.sh-count`, `.sh-rp__summary`, `.sh-xpbar--live`, `.bl-btn--danger`,
  `.sh-pause__foot`) passing template-stem checks; naive pass flags 132,
  most alive via templates. **M4:** cross-file duplicate selectors are
  few (17 strings, mostly keyframe noise) — strata rhetoric outruns data.
- **Contrast computed (fills §18.12 gap):** no token pair fails WCAG
  4.5:1 (text 15.9:1, text-3 4.54–4.63:1 at zero margin, brass 8.3:1,
  foe 7.2:1, focus 6.2:1). CONTRACT cites per-pixel measured HUD ratios.
- **Barlow Condensed IS loaded** (`fonts.css:44-51`, swap, decal atlas)
  — §13.11/§19 row 10 "credited but never loaded" does not survive;
  agrees with §25 verifier. `font-display: block` is deliberate.
- Census nits: 17,286 is split-count (newline count 17,241); Appendix C
  "bytes" column is UTF-16 char count (−65 B total). HUD CSS is 19
  files / 4,726 lines, not 20 / ~6,700. Transitions credit strengthened
  (156 declarations, 0 layout/`all`).

### §17 performance — census exact, budget/load claims overstated

Source: `verify-17-performance.md` (243 lines; fresh build reproduced
byte-identically, isolated server-perf rerun).

- **"First load is 52 MB" WRONG (§17.1/§17.8):** deploy census ≠ download.
  `build-size.test.js` budgets separately: first-load JS+CSS gzip cap
  861,307 B, one map mesh+light 1,375,000 B, kits, flyovers ≤8 MiB lazy/
  one-map, fonts. Realistic first match ≈5–7 MB + soldier preload
  1,214,230 B (§17 never mentions it). Overstates player cost ~10×;
  §17.8's "31 MB non-code" simultaneously understates its own census
  (actual non-JS/CSS = 48,784,876 B).
- **69 ms tick causation IMPOSSIBLE (§17.2):** server-perf's "11 bots"
  are a no-AI stub (`busyBots()`); planning is per-tick capped
  (480 units, `nav/cache.js:95-112`). Isolated rerun: p99 3.24/4.29 ms,
  max 24.4/29.9 ms vs §6's suite-loaded 10.03/69.32. Tail >2 ms and
  unasserted survives; magnitude+mechanism don't. "3-minute test" also
  wrong (2×30 s simulated, 5.0 s wall).
- **Draw-call budgets "asserted nowhere" FALSE for static budgets:**
  `environment-budget.test.js` asserts ≤450k tris, ≤60+110 draws/map +
  weapon/viewmodel/fx sub-budgets. Only CONTRACT 9.4 *runtime* totals
  are advisory-only (`bench-gpu` exits 0). Static assertion is
  conditional (simStatus-skip + best-of-5 slice twin).
- **Audio doubled-decode FALSE (§17.7):** single-format decode off main
  thread, concurrency 3, critical ids promoted, synth until recordings
  land. Real residual is match-load fetch volume (unbudgeted), not decode.
  Audio census corrected to 517×2 = 7,274,304 B (agrees §14/§25 verifiers).
- **Precompress:** 43 files/86 siblings but 25.6 s sync brotli-11 callback
  vs 11.6 s bundling — §6's 8.33 s excludes it; suite quarantines it
  ("blows CPU budgets"). Magnitude §17 missed, scope it overstated.
- **Boots gaps (§17.6):** firstmin gaps are screencast frame intervals
  under software rendering, not proven main-thread freezes; key-art
  `width:0` is loading-state fact, not perf finding. Named real sources:
  font/glob waits at boot, sky readback (10 sync GPU flushes, §7.8).
- **three.js gzip WRONG:** 186,042 B gzip-9 (not "187.64 KB"); 22% of JS
  bytes, not "2.4× the game-code delta".
- **Suite attribution wrong (§17.9):** browser tools contribute 0 to
  `npm test`'s 12m28s; in-suite drivers are build-size's vite build +
  environment-budget map builds. 3,601 test() count unverified ( §6
  executed 3,575).
- **Missed:** soldier preload every boot (1,214,230 B, outside JS/CSS
  budgets); real bot CPU unmeasured (means gated, no 12-brain p99);
  flyover-vs-Home contention already mitigated in code; per-frame
  allocation hunt found none in named hot paths (scratch-vector
  convention); scope-lens second world pass uncosted; four §2
  cross-references in §17 point at wrong sub-numbers.
- **Verified exact:** dist census (twice), mp4s, three chunk, per-map
  blob sizes, shadow-off-on-low (`render/index.js:366`), 4 dynamic-
  import warnings, `bench-gpu` no-exit-path, server-perf asserting only
  median/mean.

### §19 copy — flagship lie real but dormant; two rows WRONG, new lies found

Source: `verify-19-copy.md` (261 lines).

- **#1 frag tooltip OVERSTATED:** lie confirmed verbatim
  (`weapons.js:840` vs `weaponSim.js:133`), but the `desc` renders almost
  nowhere (loadout tile, not card; frag never sold; HUD says only "Throw
  a frag"). Reachable lies §19 missed: loading tip (`copy.js:14`) and
  Controls note (`bindings.js:41`) — same inverted instruction, actually
  seen by players.
- **#9 WRONG:** Judge is a **revolver** (`.44`, `weapons.js:492-494`),
  not a shotgun; loadout DOES show stats (bars + DETAILS
  Magazine/Falloff/Aim/Reload/Recoil, `arsenalModel.js:145-155`). Only
  the buy board is stat-less (name+glyph+cost).
- **#15 WRONG:** Barlow Condensed **is** loaded (`fonts.css:44-50`,
  awaited at boot `main.js:25`, used by decal atlas) — licences credit
  is correct. Agrees with §18/§25 verifiers; §13.11 premise stale.
  **#10 WRONG:** mystery crate works (server excludes held guns, charges
  scrap, grants random primary, `zombies.js:522-571`); joke is about
  "free", never promised.
- **#3 CONFIRMED with footnote:** index.html cites only TDM/FFA +
  Drydock/Sandhaven + desktop/kb-mouse (exact lines); reality is 5 mode
  names / 9 catalogue entries / 7 competitive maps — §19's "9 maps"
  counts the dev map, doesn't rescue the copy.
- **New player-visible lies §19 missed:** HUD "Stay still to plant/
  defuse" (`hud/bomb.js:112,150` — server has no stillness gate);
  "M toggles mute" (`copy.js:57` vs deliberately unbound M,
  `bindings.js:101-103`); Stronghold "one place" tagline vs rotating
  hills; loading tips hardcode Q/E/L/G/Tab for rebindable keys.
  Dormant data lies: Meridian "one round to head at any range" false
  past ~117 m; Longbow "one round, chest or higher" false past ~100 m.
- **Overstated rows:** currency ("three ways in one panel" → two
  representations + mode-disambiguated `$ SCRAP`; `$` is a symbol);
  no player-visible "Arsenal" (two names, not four); PROTOCOL is **40**
  (§19/§20 both stale); error strings mostly pass server messages
  through; touch Buy exists (pause/death-card paths) so help doesn't
  teach impossibility; killcam Space/L are initial values overwritten
  per-kind, and pad CAN skip regular cams.
- **CONFIRMED core:** index meta, newcomer override is silent (`#16`),
  fullscreen portal toast, plant-stillness absence, lobby `[Enter]`
  wording, "Warden" title vs "Warden-H" weapon (partial collision).
- **Appendix D audit:** 0 `index.html` rows despite §19 method claiming
  them; 153 `dev/` rows; sample 7/20 player-visible (comments/SVG/CSS/
  dev noise otherwise). Works as locator (its own header says so);
  §19's scope/count claims don't match it.

### §22 tests — headline counts are method artifacts; classification 36% wrong

Source: `verify-22-tests.md` (292 lines; one test file executed).

- **Counts reproduce only under the census's own unstated formulas**
  (split-`\n` lines, `/\btest\(/`, substring `readFileSync`,
  skip-regex). Corrected meanings: **100,103 NL / 100,105 logical**
  lines (not 100,411); **3,377 real bare `test(` call sites** (3,601
  includes 223 RegExp `.test(` calls); **156 actual `readFileSync(`
  calls** in 76 files (234 = calls + 78 import mentions; async
  `readFile(` ×56 in 5 files invisible to census). 308 files = 306
  `tests/*.test.js` under the npm glob + 2 support helpers classified
  "B" despite zero tests.
- **Skip-marker formula wrong both directions:** 219 markers contain
  12 false positives (`.skipTips()`, fake-clock `w.skip(ms)`…) and miss
  the dominant gate forms entirely — `{skip}` shorthand ×238 in 21
  files (every test in sim-movement 51/53, sim-weapons 35/35,
  sim-world 17/17, viewmodel-rig 35/36 gated, all classed B/skip=0) and
  `, opts,` passes ~370× in 29 files. 93 files gate via those forms vs
  census's 77. §22 finding 2 directionally right, arithmetic not evidence.
- **Appendix B heuristic FAILS hand-sample (25 files):** 9/25 strict
  primary-class errors (36%), 15/25 token-incomplete (60%). Worst:
  `uishell-review-css` B→100% CSS pins (uses async `readFile`, invisible
  to heuristic); `characters-animator` S/P→B (0 pins, 4/61 gated);
  `hud-widgets`/`core-app` P→behaviour-dominant; `bots-roles` B→pure
  tautology (appendix never emits T in 308 files although §22 key
  defines it). Inferred rule: S/P iff markers ≥4; P iff ratio ≳0.1
  (3 unexplained rows).
- **CONFIRMED by execution/reading:** simStatus mechanism + inversion
  (55 importer files; gate test itself skipped without `BL_REQUIRE_SIM`;
  today probe all-true so risk is silent-green-under-regression, not
  tests-not-running-now); 6 todo hitbox tests executed — 18.5–21.8 cm vs
  ≤8 cm bound exact, exit green; fps-server zero tests (glob+grep 0
  hits); uishell-* exactly 45; hud-widgets inline mockGame 27 getters
  `:60-122` (+ also imports real dev mock — two mocks in one file);
  god-file spans (`createInput`/`createEngine`) exact.
- **Missed gaps beyond fps-server:** `client/src/ui/shell/blueprint.js`
  (202 lines) never imported/executed anywhere (only a source-text pin
  mentions it) — dead code or wiring break; `client/src/main.js` boot
  entry only text-pinned, never run (font timeout, `__bootFail` fatal
  path untested); Graveyard narrower than claimed (validateMap loop +
  spawn-facing + reach cover it; only the per-map validity *bundle*
  other maps get is missing); ~132 prod files unreachable from test
  import graph, almost all dev/preview/glob-loaded (items 1–2 are the
  player-facing ones); `tools/*-check.mjs` layer (~120 scripts) runs
  under no `npm test` at all.

### Net assessment across all 12 verifications

Pattern, consistent across domains: **the solo pass's censuses and
transcriptions were mostly exact; its inferences, scopes, and prose
mechanisms were repeatedly wrong.** Every verifier reproduced the
counted tables (audio files, test rows, CSS rows, map census, dist
census, XP curve, tier-table cells, opening rows) to the cell — and
then refuted the headline built on top of each table:

- §14: identical sizes → identical waveforms (refuted by hashes).
- §15: mitigations absent → present (sanitisers, CSP, traversal deny).
- §16: guest prune/merge + payout assumption (both inverted/wrong).
- §17: deploy census → player download; stub-bot tick → bot CPU.
- §18: token perimeter scoped too narrowly; motion/focus exist.
- §19: dormant `desc` data quoted as player-facing; two rows wrong.
- §20: headers wrong (45 cold, PROTOCOL 40); 3 majors refuted by
  machinery never read (`validate.js`, rate buckets, serialise-once).
- §21: 36 params not 32; notice-delay cap mislocated; `triggerHigh`
  inverted; veteran consequence overstated.
- §22: counting formulas measure substrings, not tests/skips.
- §23: table exact; `water:3` fabricated, test-existence claims false.
- §24: settings versioned; blur symptom mostly routed around by lock-loss.
- §25: precompress skips compressed types; invalid maps vanish green;
  second host not production-wired.

The verifiers also found a consistent class the solo pass missed
entirely: **dead/duplicated machinery that looks alive** — dead Hydra
fallback, dead bomb wire types, dead `grants`/referrals, silent Hydra,
shadow budget tests that skip, boot entry never executed, blueprint.js
never imported, Workers header-dropping. And **engineered mitigations
the critique never credited** (voice stealing + LUFS spec, serialise-
once broadcasts, per-class rate buckets, scroll-window settings,
spawn scoring).

**Standing after verification:** §§1–13 and the census appendices
remain reliable as measurements. §§14–26 findings survive in
direction for most blockers (rt trust, dead kick consequence, frag
instruction inversion on reachable surfaces, single-site maps,
predetermined carrier, no stillness gate, shadow-off-at-low,
hidden rating seeding, XP wall arithmetic) but every number in those
sections should be read through this ledger. §26's fix order remains
usable except items the ledger voids (guest-prune 7.2, precompress
scope, arsenal/stats §19.9-derived items) — Tier 0 items 0.2/0.3/0.5
need the corrected mechanisms above, not the original text.

*Gaps (honest, batch-wide): no live play, listening, GPU profiling,
browser sessions, or full-suite runs by any verifier; all verdicts are
source-level. Runtime-only behaviours (blur/lock ordering, audio
perception, spawn-kill timing, edge quota behaviour) remain inferred
from code paths, labelled as such per-section.*

---
