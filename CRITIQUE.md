# UNKNEEL — Adversarial Critique

*Written 2026-12-16 from full-repo read-only audits (code, UI/UX, gameplay/maps,
tests/contract), the measured `tools/ux-audit.mjs --strict` run, and live
verification. Angry on purpose: the standard is AAA, and this game calls itself
a tactical FPS. Severity: **blocker** = player cannot do the thing the screen
promises; **major** = visibly unfinished or misleading; **minor** = polish debt
that compounds. File:line is evidence, not decoration.*

> Status: **complete incl. verification wave.** §§1–5: the four original audits
> (UI/UX, tests/contract, gameplay/maps, code) + synthesizer verdict. §§6–13:
> executed runtime/build audits (Gemini wave, spot-verified). §§14–26: the
> no-mercy wave — audio, security, accounts/economy, performance, CSS, copy,
> protocol, bots, test census, per-map, lifecycle, build/deploy, fix order.
> Appendices A–G are script-measured censuses (audio bank, 308 test files,
> 45 stylesheets, extracted player-facing strings, 1,444-file dist, every
> map opening, weapons/unlocks/prices/XP). **§27 is the 12-agent adversarial
> verification ledger: where it and §§14–26 disagree, §27 wins** (several
> headline numbers there are corrected — protocol census/PROTOCOL 40, guest
> prune, XP-per-match, bot delays/params, audio census). Severity ordering
> is each section's own. Sources: `docs/critique/` (§14–26 sections,
> `verify-*.md` ×12, `27-verification-ledger.md`).

---

## 1. UI, UX, text and sound

Measured baseline (`ux-audit --strict`, 2026-12-16): no *hard* failures
(no horizontal overflow, no lost Tab focus). Everything below is what passes
while still being wrong.

### Blocker

1. **Whole panels clip at shipped window sizes.** Controls: **42 clipped
   elements** at desktop and at CrazyGames' 907×510 frame; Modes: 16 clipped
   at landscape phone; Profile clipped at landscape. Settings labels are
   `white-space: nowrap; text-overflow: ellipsis` (`gentle.css:415-428`),
   titles `nowrap` (`gentle.css:109`), and the ≤560px-height media query
   shrinks rows instead of reflowing them (`gentle.css:1312-1348`).
   At portal size and on landscape phones, players quite literally cannot
   finish reading the screens that teach them to play.

2. **In-match touch buttons are 36×36 and 40×32.** Scoreboard/pause/chat/ping
   are 36px (`hudTouch.css:208-234`); lean-left/right 40×32
   (`hudTouch.css:194-206`), clustered 20px from the top edge. During a
   firefight on a phone, pause, scoreboard and lean — a core survival verb —
   are mis-taps waiting to happen. Portal QA expects ≥44px.

### Major

3. **Settings rows shrink to 34px/32px exactly where touch matters.**
   `@media (max-height:560px)`: rows 34px, quiet items 32px
   (`gentle.css:1326-1339`); the generic list row is 36px even at full height
   (`components.css:504`). That breakpoint covers landscape phones *and* the
   510px portal frame. The mitigation for finding 1 makes every target smaller.

4. **A first-time gamepad player gets no teaching at all.** `hud/guide.js:8`:
   *"never shows … on a gamepad (there is no pad legend yet…)"*; every guide
   line has kbm + optional touch text, none a pad variant (`guide.js:25-40`).
   The guided first matches are silent for pad players in a game that ships
   pad support.

5. **Recorded-only audio fails silent, invisibly.** `recordedOnly.js:1-4`:
   *"they play their recording or nothing. Until an id's files are decoded it
   is silent."* On fetch failure the sample is released and marked failed
   (`samples.js:257-260`) with no player-visible signal; foley waits at low
   fetch priority during load (`recordedOnly.js:42-44`); soft-surface casings
   are silent *for good* by design (`recordedOnly.js:32-37`). On a slow
   connection the first reloads, footsteps and announcer lines simply don't
   happen, and nothing admits it.

6. **Zombie-mode audio is admitted placeholder reuse.** `zombieAudio.js:1-6`:
   *"There are no zombie recordings yet, so cues ride the nearest recorded
   sounds…"* Every zombie rasps as the same creak pitched (`:10,110`),
   slam = `hit:taken`, claw = `hit:marker`, **nuke and hydra-hit are the same
   `explosion:frag`** (`:17-18`), wave bell = `sting:medal` (`:23`). An entire
   mode sounds like misfiled PvP clips.

7. **The announcer is 10 lines, one take each, by at least five different
   people.** `sampleFiles.js:127-136` single-file `voice:*` entries from five
   unrelated sources — and `voice:tied` is sourced from a **clock ticking**
   recording (`:135`). Streak voices exist only at 5/6/7/10/15/20, streak
   sounds only at 2/3/4/5/7 (`wiring.js:36-41,70`); no voice for first blood,
   match point or round wins. The announcer changes gender/accent mid-match,
   "tied" may be a clock, and most streaks get a bell or nothing.

8. **"Licences" is a 59×14 link with colour-only focus.** Measured 59×14px;
   CSS `padding:0; outline:0` (`gentle.css:269-283`), focus/hover = brass
   colour change only (`:284-287`). The legal page for every bundled asset is
   the hardest link on the settings screen to tap.

9. **Every dialog's close button is 30×30.** Dialogs use `size:'sm'`
   (`frame.js:109`); `.bl-btn--sm` and icon-sm are 30px (`components.css:219-241`).
   The one control present on every panel is undersized on touch, where
   closing panels is constant.

10. **Modes PLAY disables silently offline while its caption still promises a
    match.** Caption always reads `A quick match in ${MODE_NAMES[chosen]}.`
    (`panelModes.js:83`); `sync()` just sets `disabled = !online`
    (`:124-130`). No reason, no hint. A dead button and a lying caption.

11. **Lobby chat's send button is labelled "[Enter]"** (`screenLobby.js:454`),
    `padding:0` at 12px (`lobby.css:656-672`). Touch/pad players are told to
    press a keyboard key that doesn't exist, on a ~14px-tall target.

12. **Hydra (RPG) is a synthesized outlier among recorded guns.** `shot:hydra`
    is synth (`soundIndex.js:30-31`, recipe `synth/weapons.js:141-149`); the
    other 11 guns are recorded. Its equip foley is `charge:rifle`, shared with
    three rifles (`mix.js:598-599`). The biggest weapon in the game is the only
    one that sounds synthesized.

13. **Identical one-shot reuse where variation matters most.** Single-variant:
    `hit:kill`, `hit:confirm`, `respawn`, `ui:levelup`, `ui:xp`, `ui:unlock`,
    `tinnitus`, all three outcome stings (`sampleFiles.js:22-23,35-38,90,137-138,202`).
    Knife impacts map 9 surfaces onto 3 recordings by pitch/gain (`mix.js:444-454`).
    The kill confirm and victory sting are the identical waveform, every time.

### Minor (compounding)

14. **Voice stealing starves footsteps under fire.** 32 voices, 24 one-shot
    (`mix.js:15-19`); priorities shot 9 / crack 8 / step 4 (`mix.js:97-106`).
    In a 12-player full-auto fight, enemy footsteps — the primary flank cue —
    are dropped first.

15. **Music: one composer, looped end-screens, un-normalised peaks, inconsistent
    slider.** All four tracks are Kevin MacLeod (`music/LICENSES.md:13-26`);
    victory/defeat stings play `loop = true` (`musicFiles.js:252`) for the
    whole post-match screen; slot gains 0.85–1.0 against ~−1.5 dBFS peaks with
    no loudness trim (`musicFiles.js:26-31`); the Music slider is linear while
    every other slider is square-law (`mix.js:50-64`); a broken track is never
    retried that session (`musicFiles.js:103-104,261-265`).

16. **Error copy is vague or reason-free.** Verbatim: *"The server refused that
    request."* (`model.js:603`, the generic fallback); *"Key bindings are not
    available right now."* (`panelControls.js:44` — why? retry how?); *"The 3D
    preview did not load. Everything else works."* (`panelLoadout.js:148`);
    *"Stale request — try again."* (`panelVending.js:25` — protocol-speak);
    *"Waiting for the server."* (`panelSignin.js:48` — indefinite). Every
    failure state asks the player to guess.

17. **Challenges' empty state is an eternal shrug.** *"Challenges show up once
    the server answers."* (`panelChallenges.js:24`) — identical for loading,
    offline and genuinely-empty, under a dialog whose kicker and title are both
    "Challenges" (`:29`); the daily-set row is labelled *"All three"* with
    *"2 to go"* (`:47-49`). Loading vs broken vs tomorrow are indistinguishable.

18. **Loading tips assume a keyboard the player may not have.** All 12 tips are
    kbm-only (`copy.js:11-22`): *"Hold Q or E to lean…"*, *"Hold G to cook a
    frag…"*. Worst: *"L changes your loadout while dead, before the match, or
    just after you spawn."* (`copy.js:13`) — a bare letter as an instruction.

19. **Mode taglines hide the numbers.** *"Twelve of you, alone. The kills
    decide it: the first to the kill limit takes it."* (`model.js:250`) — the
    limit itself lives only in the adjacent fact line (`:234`). Sitehold's
    tagline never states its point limit (`:252`). The plates look informative
    and aren't.

20. **Settings notes that don't explain.** *"Fills the screen at match start.
    Toggle key: Controls."* (`copy.js:60` — never names the key); *"Auto suits
    this machine."* (`:45`); *"Off, it shows only when slow."* (`:48` — slow =
    ?ms); sound check *"Play the feedback sounds at your current levels."*
    (`:55` — checks UI only). `sprintToggle`'s note (`:41`) inverts its
    neighbours' Hold/Tap phrasing (`:38-40`).

21. **Keyboard focus is often a 4% opacity change.** Row hover *and*
    focus-visible tint to `opacity: 0.04` (`components.css:527-530`); sliders/
    toggles/steppers drop outlines (`controls.css:267-275,325,438-440`).
    Measured over full-bleed art plates: Tab "works" while the indicator is
    practically invisible.

22. **Screen readers lose every settings value; scroll state is invisible.**
    Settings rows are `<button aria-label={def.label}>` (`panelSettings.js:209`)
    — the label *replaces* contents, so the current value isn't in the
    accessible name. Scrollbars hidden (`gentle.css:344-351`,
    `-webkit-scrollbar{display:none}`) leaving a 1px, 6%-opacity track
    (`:368-375`).

23. **Visual identity gaps.** A draw reuses the victory plate greyscaled in CSS
    (`model.js:46`); only settings/loadout have panel plates (`model.js:38-43`);
    flyovers exist only for Drydock and Railyard (`livingPlate.js:18-21`),
    because flights on the other maps *"graze walls"* (`:15-16`). A draw reads
    as a loss; menu liveliness varies arbitrarily by map choice.

24. **Title-attribute-only affordances vanish on touch/pad.** Icon gear/cancel
    buttons explain via `title` (`screenMenu.js:112,279`); *"Click to type a
    value"* is a `title` (`panelSettings.js:312`); the custom-colour swatch's
    only label is `title: 'Any colour'` (`:503`) on an `aria-hidden`,
    `tabindex=-1` input (`:191`).

25. **Type/copy drift.** Labels are 12px tracked condensed caps everywhere
    (`shell.css:46`); `font-display: block` (`fonts.css:13`) means the boot
    splash waits on the font or shows nothing. Button "**Licences**" vs page
    "**licences**" (`panelSettings.js:138`, `licenses.js:39-44`); the support
    note is a lowercase sentence fragment (`copy.js:83`) whose explanation
    lives only in a `title` (`panelProfile.js:307`); lobby chat warns
    *"Everyone in the room reads what you type here."* (`screenLobby.js:440`)
    without mentioning spectators. The smallest text carries the most legal
    and onboarding weight, and tone wobbles screen to screen.

### Sound, in one paragraph

The catalogue is overwhelmingly recorded CC0/CC-BY files; synth survives as
test renders, the Hydra outlier (#12) and hush-only announcer fallbacks
(`synth/voice.js:30-39`). Footsteps and hit feedback exist and are recorded
(8 surfaces × 6 takes, `sampleFiles.js:69-84`) — the gaps are voice-stealing
(#14), silent load failure (#5) and the announcer (#7), not absence. Music is
present, single-composer, looped-sting (#15).

*Audit gaps (honest): no live screenshot re-verification beyond the supplied
measured audit + CSS; no runtime listening. Severity of #14/#21 rests on
priority tables/opacity values, not measured perception.*

---

## 2. Tests, CONTRACT and verification honesty

Verdict of this audit: **the suite is large, but large parts assert source
text, mocks, or skipped paths instead of behaviour.** Spot-verified locally:
`package.json`'s test script never sets `BL_REQUIRE_SIM`, and
`tests/shared-simstatus.test.js:14` skips its "sim fully implemented" gate by
default — claim #1 below is real.

### Critical

1. **Default `npm test` passes with a deleted/broken sim or weapon models.**
   The "sim is fully implemented" gate is `{skip}` unless `BL_REQUIRE_SIM=1`;
   the test script never sets it. Dozens of files gate on `simStatus()` probes
   that test only one wall ray at exactly 5 m, one torso ray, sprint speed,
   one fired shot (`shared/simStatus.js:40,46,62,80`). Same pattern:
   `tests/weaponmodels-models.test.js:18-24` turns an import failure of the
   whole weapons module into a file-wide skip; `tests/hud-widgets.test.js:37-38`
   skips all of HUD when `registerHooks` is unavailable. A stubbed sim,
   broken weapon-model import or dead HUD boot — green suite.

2. **Tests titled "render() does X" that never call render().**
   `tests/render-worldgate.test.js:149-162` extracts source blocks by
   brace-matching and asserts text order; `worldGate.frame()` returning
   `true` forever, or `render()` throwing before the check, passes. Same
   class: `tests/uishell-warm.test.js:57-63`, `uishell-preset-state.test.js:33-40`,
   `uishell-redesign.test.js:593-608` — helpers tested, wiring into the shell
   only regex over raw source (strings/comments match too).

3. **CONTRACT 4.5's snapshot layout is wrong in two places the pin can't see.**
   CONTRACT says "array of 16 elements" (`:2322`) and "all 74 values as num"
   (`:2352`), flags list stops at 16 (`:2349`). Code reads `a[16]` revives,
   `a[17]` control, `a[18]` zombies (19 elements) and defines `SNAP_CONTROL=32`,
   `SNAP_ZOMBIES=64` (`shared/protocol.js:563-565,839,1123-1125`). The pin
   (`tests/shared-contract.test.js:65-76`) checks only the `self` table/total —
   not the snapshot array, binary layout or flags. An implementer following
   CONTRACT ships a wire-incompatible snapshot; suite stays green.

4. **The contract pin silently skips drift, contradicting CONTRACT's own
   claim** ("fails when they drift", `docs/CONTRACT.md:6-8`). The pin
   `continue`s on constants not in `constants.js` (`:104`), skips every
   expression-valued constant (`:109`), floors at `checked >= 60` (`:126`) —
   delete half the digest and it passes. Section 8 compares event
   name→string only; payloads unchecked (CONTRACT `:5828` documents
   `UI_QUICK_PLAY {name, mode?}` while the consumer reads `p.squad`,
   `client/src/game/session.js:516`).

5. **AGENTS.md's protocol version is 10 behind the code.** `AGENTS.md:89`
   "PROTOCOL 30" vs `PROTOCOL_VERSION = 40` (`shared/constants.js:88`,
   CONTRACT `:2093`). AGENTS also omits the zombies/graveyard mode added
   since. An agent building against 30 misjudges wire-compat breaks.

6. **CONTRACT 9.4's headline budgets are asserted nowhere.** ≤250 draw calls,
   ≤700k triangles, shadow ≤150 calls/≤350k tris, post ≤4 ms
   (`docs/CONTRACT.md:6574-6580`). Unit tests assert only
   `Object.keys(getStats())` (`tests/engine-render.test.js:500`) plus
   sub-budgets. `tools/bench-gpu.mjs` prints the numbers, `continue`s past
   failures (`:428-430`) and never exits non-zero (`:477-482`). The shadow pass
   or post chain can double in cost behind a JSON nobody gates on.

### High

7. **Source-text pins for wiring (whole class, UI-heavy).**
   `tests/uishell-review-css.test.js:22-57` pins exact gradient strings but
   never loads the stylesheet, checks cascade order, or that the element
   exists. `tests/audio-early-context.test.js:56-62` pins call ordering by
   `indexOf` in `main.js` text. Delete the call site leaving the string in a
   comment, or wire it behind a dead condition — passes.

8. **killcam-check stages around the game it claims to verify.** Positions/
   health/ammo written directly (`tools/killcam-check.mjs:504-506,826-851,904`),
   rate limits and heartbeat neutered (`:793-794` `conn.allow=()=>true`),
   page/console errors logged `INFO` never failed (`:747-753`), screenshot
   failure swallowed after 2 tries (`:373-383`). Generous bounds: cut accepted
   at `lead-0.3 … lead+0.6` s (`:692`); victim body passes at ≥80 changed px
   in a 180×320 search box (`:710`); replay frame budget mean-only and
   report-only under SwiftShader/CI (`:1491-1492`). A killcam that only works
   for teleported, rate-limit-exempt, perfectly-aimed staged kills passes.

9. **firstmin-check exits 0 on the failures it exists to catch (default
   mode).** Page errors and clipped text fail only with `--strict`; timings
   never fail (`tools/firstmin-check.mjs:272-275`). Ping colours are stubbed
   and recorded without thresholds (`:215-230`). PLAY is triggered by DOM
   `.click()` (`:170`), bypassing pointer/focus/enabled state.

10. **Tool checks that print FAIL and exit 0.** `tools/knife-check.mjs:717-719`
    prints `PROMPT FAILED` with no non-zero exit; `tools/gunfeel-audio.mjs:289,293`
    prints FAIL in `--sustained` mode then `exit(0)`. Exit 0 reads as verified.

11. **Perf guards set an order of magnitude below the stated targets.**
    `tests/sim-bench.test.js` targets "stepPlayer >300k/s, raycast >200k/s"
    (`:1-4`) but asserts `>30000` (`:156`), `>20000`/`>10000` (`:231-232,289`).
    Allocation limits loosen 5–20× off Node 24 (`:28-29,164-167`). A 5–10× sim
    slowdown passes the test whose header claims to catch it.

12. **server-perf computes p99 and never asserts it.**
    `tests/server-perf.test.js:99` returns p99/max; `:115-116` assert only
    median <2 ms and mean <4 ms (2× the 2 ms budget in the test's own name,
    `:106`). The 1% of ticks spiking to 20 ms — the hitches players feel —
    are unguarded.

13. **environment-budget's load guard is dead on Windows, and best-of-N masks
    overruns.** It skips when `os.loadavg()[0]` is high (`:99-100`); Node
    returns `[0,0,0]` on Windows — the dev platform — so the guard never
    fires. It retries up to 5 builds keeping the best slice (`:107`), at
    concurrency 2 beside the vite-building build-size test (`:122`).

### Medium

14. **Best-of-N and cached-path timing tests.** `materials-toolkit` keeps the
    best of 8 runs against a 16 limit vs its own ~11 reference
    (`tests/materials-toolkit.test.js:190-196`); `weaponmodels-models` times
    only cached builds after an untimed warm build (`:370-376`);
    `bots-brain`/`characters-manager` assert means over thousands of calls/at
    600 frames — tail spikes amortized away (`bots-brain.test.js:603-613`,
    `characters-manager.test.js:582-587`).

15. **Timeout assertions dressed as correctness.** `<3000 ms` (`fx-sheets:123-125`),
    `<2000 ms` (materials-detail, characters-scan), socket destroyed <1000 ms
    (`server-abuse:146`), `<5000 ms` (materials-worker). Under parallel load
    these flake; their generosity also passes 100× slowdowns.

16. **Real rendering/audio/HUD pixels are outside `npm test`.**
    `engine-render.test.js:1-5` uses a recording renderer — post chain, scope
    lens, shadows and shader patches are never rasterized in the suite. HUD
    tests drive a counting fake DOM; compass/minimap assert write counts, never
    pixels (`hud-compass.test.js:19-31`). All audio tests use
    `FakeAudioContext`; real-device sound exists only in non-gating tools.

17. **`client/src/main.js`'s boot path never executes in tests.** Font-load
    race/timeout, `openAudioContext()` ordering, `bootStep(0)`, stylesheet
    glob (`main.js:36-55`) are covered only by source reads. Deleting the
    `main()` invocation passes.

18. **Graveyard is the one catalogue map with no validity/reachability test.**
    Every other map has `map-<id>-validity.test.js` (`validateMap==[]`,
    `spawnReachability.ok`); `graveyard` is listed in `shared/maps/index.js:26`
    but no test loads it — only triangle counts (`environment-budget.test.js:33`).
    Sealed spawns or invalid sites in the one co-op map would ship green.

19. **Build-size budgets ratchet upward by re-baselining.**
    `tests/build-size.test.js:82-90` documents repeated "+10% as before"
    re-baselines (861,194 → 966,526 B). Honestly built, but each regression
    can be absorbed by editing the constants; no CONTRACT-level ceiling fails.

20. **scope-check verifies one gun, in a dev page, at the lens centre.**
    `--must-see` defaults to `meridian` only (`tools/scope-check.mjs:34-36`);
    pass = ≥90% of a 96px centre box within 30/255 of a reference (`:41-43`),
    staged pitched-down at bright ground (`:200-219`). Black scopes on every
    other gun, or broken lens edges, pass.

21. **twoplayer bypasses the UI it claims to exercise, with ≥1-kill bars.**
    Emits `ui:backtoroom` directly instead of clicking BACK TO ROOM
    (`tools/twoplayer.mjs:199`); killfeed text logged never asserted
    (`:223-224`); "both count kills" = ≥1 each in 150 s (`:222-226`); late join
    passes with 1 of 11 remotes seen (`:243`).

22. **Voice chat's real path is admittedly untested everywhere.**
    `tests/voice-roster.test.js:3-5` states getUserMedia/echo/two-headset
    "cannot run in CI"; peers run against `FakePC`. No tool check fills the gap.
    CONTRACT notes symmetric-NAT pairs may never connect, silently
    (`docs/CONTRACT.md:2185`).

*Audit gaps (honest): no suite execution (read-only inspection + grep);
spot-checked exemplars per class rather than mutation-testing every pin;
counts ("dozens of files") are grep-based, not a census. Claim #1 and #5
spot-verified by the synthesizer against `package.json` and
`tests/shared-simstatus.test.js:14`.*

---

## 3. Gameplay, modes, maps and geometry

Method of this audit: read all of `shared/maps/*`, `server/modes/*`,
`server/bots/*` and the shell mode UI, and built every map in-process
(`initMaps({build:true})`) to enumerate openings, sites, spawns, props
and lights. One correction up front, because the owner complained about
**doors a character couldn't enter**: measured over every `MapDef.openings`,
no builder door is narrower than the 0.70 m player hull — smallest doors run
1.1 m (Sandhaven) to 2.8 m (Graveyard), and map tests pin ≥1.0 m
(`tests/map-drydock-design.test.js:107-117` and siblings). The impassable
openings are *windows* (findings 3–4) and Cordon's decorative fake doors
(finding 24). The complaint is real; its target was misnamed.

### Blocker

1. **Graveyard (zombies) is undiscoverable and off by default.**
   `HOME_MODES` excludes it (`client/src/core/homeMode.js:19`); the Home
   mode picker iterates only `HOME_MODES` (`panelModes.js:34`); Quick Play
   pools exclude it (`shared/constants.js:183`); the server advertises it
   only when `ENABLE_GRAVEYARD=1` (`server/gateway.js:105`) — and the
   shipped `fps-server/wrangler.toml` sets no such var; room creation/start
   reject it otherwise (`server/room.js:451,585`). It surfaces only in the
   private-room and lobby strips (`homeMode.js:22`, `panelRoom.js:39-40`,
   `screenLobby.js:187`), on an enabled server, and `protocol.js:1306`
   forces it private-room-only. *Player sees:* clicks Play
   (`screenMenu.js:153`) and gets Classic (default, `homeMode.js:25`) or
   their last competitive pick — never Graveyard, with no tile, card or hint
   on Home that it exists. A whole mode, built and tuned, is invisible.

### Major

2. **A newcomer's first Play silently overrides their chosen mode.**
   `server/roomManager.js:289-291`: `pool = newcomer ? 'tdm' : requested`.
   Pick Demolition/Stronghold on Home as a new player and you're put in
   Classic anyway — taught the wrong mode for your first match.

3. **Clipped windows: big open holes a body cannot fit through.**
   `clip:true` fills the hole with a player-only clip — shots pass, players
   don't (`shared/maps/shapes.js:61`, `builder.js:484`). Drydock office
   first-floor panes 1.4–2.2 m (`drydock.js:372,382-385`), Drydock warehouse
   gallery **eight 3.0 m windows** (`drydock.js:489`), Railyard tower 2.6 m
   (`railyard.js:741`), Bluestone crusher window (`bluestone.js:517`), Cordon
   shop windows 3.0 m (`cordon.js:476-477`), clinic window (`cordon.js:750`).
   Intentional anti-climb — but nothing visual reliably tells you which
   windows are walls. You learn by jumping and bonking into nothing.

4. **Ordinary sill windows are 1.1 m high — impassable standing *and*
   crouched.** Default window head = sill + 1.1 (`shapes.js:56`) vs crouch
   hull 1.2 m (`shared/constants.js:299`). Sandhaven admits it in its header:
   *"Windows are too low to climb through on purpose (sill 1.0, 1.1 m of
   opening)"* (`sandhaven.js:20-21`). Other maps mix 1.1 m windows with
   1.2–1.4 m ones (`drydock.js:364` head 2.2 = exactly crouch height). Which
   windows are firing slits vs routes is learnable only by bonking each one.

5. **Demolition/Stronghold objectives are giant zone rectangles, not sites.**
   `siteOf/hardpointOf` copy whole zone rects (`builder.js:745-762`):
   Sandhaven Stronghold hill **50×36 m**, Drydock crossing site **36×13.5 m**,
   Foundry bank 20.5×27 m, Railyard tower 16×26.6 m. `inSite` is rect-only
   plus ±2 m floor tolerance (`server/bomb.js:109-116`). The bomb plants
   anywhere in a third of the map; Stronghold "hill rotation" announces a
   hill you're already standing in; one player on the edge of an 1800 m²
   rect scores uncontested while the fight is elsewhere.

6. **Demolition has exactly one plant site per map; the carrier is
   predetermined.** `inSite` defaults to `sites[0]` (bomb and bot API alike);
   every shipped map declares one site. Sides swap attacker each round
   (`demolition.js:96-98`) but the spot never moves; carrier = lowest-id
   attacker every round (`bomb.js:131-138`). Defenders just camp one zone.

7. **Plant/defuse complete while moving and fighting.** The header says
   stand still (`bomb.js:3-4`), but `plant()` checks only in-site/alive/
   not-downed (`:239-248`) and `defuse()` only the 2 m radius (`:264-295`) —
   no stillness or speed gate exists. The carrier sprints through the site
   edge firing and the bomb plants behind him in 4 s; the defuser strafes
   around the bomb and defuses.

8. **Demolition round-end mishandles downed players and preempts the bomb.**
   `sides()` counts `state.alive` as standing (`demolition.js:20-31`), but
   downed players are alive (Stronghold excludes them explicitly,
   `stronghold.js:170`): a side entirely downed hangs the round until
   bleed-out. Defenders-wiped returns attackers at `:116` *before* the
   planted-bomb check at `:120` — a planted round can end with no detonation.

9. **The bomb blast ignores walls.** `explode()` damages everyone in a 9 m
   sphere with no line-of-sight test (`bomb.js:301-313`) — unlike zombie
   blasts, which LOS-test (`zombies.js:413-429`). Killed by a bomb in the
   next room through solid wall.

10. **Bots in Stronghold all pile onto the exact site centre.**
    `objectiveGoal` returns one point for every bot (`errands.js:276-283`);
    Demolition support bots get per-id spread, Stronghold bots don't. Two
    bot teams on one point = permanently contested, zero points
    (`stronghold.js:176-177`). A stationary scrum of ten bots; the score
    doesn't move until a human clears it.

11. **Bots are omniscient about teammates' true positions for errands.**
    `BotMatchApi.players()` returns true x/y/z/velocity (`botApi.js:122-156`);
    targeting is sense-gated, but revive/defuse/pickup assignment uses true
    positions (`errands.js:187-207,242-261`). A bot beelines through walls to
    a downed teammate it never saw.

12. **Bot perception is quantifiably swingy by tier.** Recruit: 0.52 s
    reaction, 60 m view, 24 m spot range (`skill.js:53`); notice delay scales
    with distance² to **3.2 s** (`senses.js:287-303`) — a stationary rifleman
    at 50–60 m is invisible to a recruit for over 3 s; non-focus enemies are
    tested every 3rd tick (`senses.js:31,221`). Veteran `hurtDelay 0 /
    hurtError 0` (`skill.js:74`) means instant exact knowledge of a shooter
    it never saw (`senses.js:148-175`). Recruits stare through you; veterans
    snap-turn to your exact position from behind a wall.

13. **Bots never lean, never slide, and tac-sprint only when idle.** Bot
    buttons exclude lean/slide entirely (`brain.js:426-438`); crouch and
    sprint are mutually exclusive by construction (`:429-432`); tac-sprint
    requires no target (`:436`). Bots fight stiff and upright against humans
    using the full movement set.

14. **Bot pathing degrades to wandering until the nav grid is warm, and gives
    up on hard routes.** Before ready, bots walk at the enemy spawn centre
    and turn randomly at walls (`roam.js:174-197`); a 3 s no-progress watchdog
    triggers a random hop-scramble (`brain.js:400-416,444-467`); routes fail
    after >6 requests (`roam.js:442-446`). Cordon's own header concedes bots
    play it as a two-lane map — **~4% of time in Shutter Alley** across 300
    bot matches despite nine variants tried (`cordon.js:24-29`). Whole flanks
    sit empty because bots won't use them.

15. **Graveyard doesn't scale to party size; solo is brutal by construction.**
    Wave size fixed `6 + 4*wave` (`zombies.js:59,285`), zombie HP/speed
    wave-only formulas, no player-count factor anywhere. Bots are banned
    (`protocol.js:1252-1254,1307`), so the default solo creator faces the
    four-survivor horde alone, and one down alone = instant wipe
    (`zombies.js:439-446`). No player-count scaling, no bleed-out tension solo.

16. **The Graveyard map is bare.** Computed: 88 solids, **2 props, 0 decals**
    on a 64×64 m map (`graveyard.js`, 123 lines): tombstones are plain
    0.9×0.35 boxes (`:57-58`), chapel benches are boxes (`:41`), crypt halls
    are empty walled voids (`:67-73`). Compare Drydock 347 props/413 decals,
    Sandhaven 358/444. Grey boxes on gravel.

17. **Competitive maps are ~100×82 m for 10–12 players; travel eats rounds.**
    Drydock allows the centre ~12 s sprint from spawn
    (`map-drydock-design.test.js:128-129`); Demolition rounds are 90 s
    (`constants.js:582`). Long empty sprints between contacts; a round can
    burn a quarter of its clock walking to the single site.

18. **Six of seven competitive maps are literal mirrors.** `mirror('x', …)`
    in Drydock, Sandhaven, Railyard, Cordon, Bluestone, Foundry. Learn one
    half, know the whole map; every flank has an identical twin.

19. **Deliberate 40–62 m sightlines dominate rotations.** Drydock's quay lane
    is 60 m *"broken only by the crane legs"* (`drydock.js:28-33`); Railyard
    advertises *"one clear sight line"* (`railyard.js:7`); Foundry siding 40 m;
    Bluestone's tiers face across the pit. Sniper tuning (ideal 42–45 m) and
    veteran bot view-range of 95 m are built for exactly this. Crossing those
    lanes is a sniper lottery; one scoped player locks a lane.

20. **Lighting/shadows collapse at low/medium quality.** Shadows **off
    entirely on low** (`render/index.js:364-366`); only the sun casts
    (`shadowRig.js:30-32`), point lights never (`lightPool.js:36`). Static
    light slots: low 1, medium 4, high 6 (`quality.js:19-24`) against maps
    authoring up to 16 lights. On the weak-laptop baseline, 15 of 16 authored
    lamps are dark fixtures; Foundry and Graveyard lose almost all practical
    lighting and read as flat ambient boxes.

21. **The whole world is axis-aligned boxes; nothing can be angled.** *"All
    collision is axis-aligned boxes"* (`builder.js:2`); colliding props yaw
    only in 90° steps (`builder.js:597-601`, enforced `validate.js:87`).
    Every crate, vehicle and wall snapped to the grid — a warehouse of
    shoeboxes, because it is one.

22. **Foundry/Bluestone/Railyard dressing is thin or repetitive.** Foundry
    114 props/18 types, Railyard 123/29, on ~100×80 m lots; Bluestone's 306
    props are 156 cliff/rockface repeats, 0 decals by design
    (`bluestone.js:17-23`); Foundry admits *"no kit, no photo set…
    procedural prop set only"*, 0 decals (`foundry.js:27-29`).

23. **Three modes share ~90% of their code.** `getWinner` is character-
    identical in Classic/Demolition/Stronghold; `isEnemy`/`spawnList`/
    `assignTeam` likewise. Real differences: a revive flag, a rounds flag,
    Stronghold's `step()`, kills-not-scoring. Classic vs Stronghold is the
    same match with a hill timer bolted on; a winner/scoring bug must be
    fixed (or not) in three places.

24. **Cordon is littered with fake doors on solid brick.** Facade kit doors
    are non-colliding `bulletPass` props (`props.js:466-467`) placed on
    masses never carved: south-face doors at −22.3/−19.5/−15.5/−10
    (`cordon.js:632`) sit on MASS_B whose only voids are at the north edge
    (`:610-615`); factory fronts at −33/−29/−17.75 (`:588`) sit between the
    two real bays (`:575-576`). Closed doors indistinguishable from real
    entrances — some open into rooms, some are wallpaper; bullets pass
    through the leaf and stop in the wall behind.

25. **Zombie director is hard-wired to this map's coordinates.** Spawn
    anchors are Graveyard's bravo spawns (`zombies.js:108`), fallback searches
    a hardcoded ±29 perimeter (`:133-140`), eligibility ignores bots even
    though settings ban them — dead branches kept alive by the mode/map lock
    (`protocol.js:1304-1311`). Any Graveyard geometry change silently breaks
    spawning.

*Audit gaps (honest): no live play or screenshots — code plus computed map
data only; effective-width claims for windows are hull/window arithmetic,
not from walking every window in-engine. The sub-audit's door verdict (no
sub-capsule builder doors) is stated above so this document doesn't repeat
the owner's misnamed complaint as fact.*

---

## 4. Code quality and AI slop

Scale for context: ~314k lines of JS/CSS in-tree, 308 test files / ~100k
lines of tests, 113 tool scripts. The rot is not TODOs — there are almost
none, which is the tell: this slop was *finished*, polished, and commented.
It is structural.

### Blocker

1. **Every subsystem is a 1,000-line god factory closure.** `createApp`
   (`client/src/app.js:180`) runs to :1156; `createViewmodel` (:69→:1258);
   `createEngine` (:99→:1228); `createInput` (:61→:1281);
   `createAccounts` (:102→:1169); `createSettingsPanel` (:93→:1093). One
   function, dozens of captured `let`s, the whole `ctx` in scope. Nobody can
   review, unit-test or hot-fix a 1,200-line closure; every change is a
   merge-conflict and regression lottery. This is the single biggest reason
   the codebase feels generated — one giant function per prompt-shaped task.

2. **The placeholder-probe fossil still gates the whole suite.**
   `shared/simStatus.js:1-91` exists to detect sim files that "are still the
   placeholder bodies the project started with" (:2). Those shipped long
   ago. Yet ~55 files import it and conditionally skip (same skip string
   copy-pasted per test). Its own test tests that the probe returns booleans
   and caches identity — a test of the test harness. The only hard gate is
   opt-in `BL_REQUIRE_SIM=1`, which default `npm test` never sets (verified
   in §2). A probe regression silently skips physics/weapons/netplay instead
   of failing. Delete the probe; let real tests fail loudly.

3. **Tests pin source text, not behaviour.** 234 `readFileSync` calls in
   `tests/`. `uishell-warm.test.js:58-63` asserts the literal import line,
   loop text and private variable name `pauseWarm`; `ux-pause.test.js:44-100`
   pins CSS declarations; `world-asset-preload.test.js:66-71` pins exact
   `vite.config.js` lines; `uishell-ux-b.test.js:218-220` pins the literal
   string `onclick: () => shell.closePanel(true)`. Renaming a local variable
   breaks the build; changing behaviour while keeping the text passes. This
   is why nothing here can ever be refactored — the tests defend the
   *spelling* of the code.

4. **1,600 lines of JSDoc type theatre that nothing checks.** `shared/types.js`
   is 1,608 lines, 98% comments, mirrored verbatim into the 10,020-line
   CONTRACT and pinned by `shared-contract.test.js:33-37`. No
   tsconfig/jsconfig, no `checkJs`, no typecheck script. Meanwhile ~430
   `@type {any}` across 90 files with typedefs. The contract test verifies
   the markdown copy matches the comment copy while the actual code drifts
   unchecked — documentation cosplaying as a type system.

### Major

5. **The clamp/lerp/smooth cartel: one helper, nine homes, three signatures.**
   Canonical `clamp`/`lerp` at `shared/math.js:14-21`, then redefined in
   `view/mathx.js`, `hud/util.js`, `world/util.js`, `render/index.js`,
   `render/look.js`, `input/math.js`, `models/weapons/knife.js`,
   `models/character/pose.js`, `view/knifeOld.js`. Smoothstep exists as
   `smoothstep(a,b,v)`, `smooth(a,b,v)` and `smooth(x)` — same maths,
   different names and arities. Grep finds nine clamps and no truth; a NaN
   fix has to be made nine times. It won't be.

6. **Two entire `previewStage` implementations, forked not shared.**
   `render/previewStage.js` and `ui/shell/previewStage.js` duplicate
   `ELEVATION`, `BASE_YAW`, `FIT_MARGIN`, the identical three-point light rig
   (same hex, same positions) and PMREM `RoomEnvironment` construction. The
   shell copy admits *"Lighting and framing follow the engine's preview"*
   (`:5`) — copied because sharing wasn't done. Tune the studio light in the
   engine; the loadout screen silently drifts to a different look.

7. **113 tool scripts, each re-inventing argv parsing and Chrome launch.**
   ~40 one-off `tools/*-check.mjs` (`polish-1-check`…`polish-4-check`, …).
   Arg parsing in at least three dialects (`--flag value`, `--flag=value`,
   `Object.fromEntries`). `tools/lib/chrome.mjs` defines `chromePath()`, yet
   `gunfeel-audio.mjs:37` and `readability.mjs:36` invent `CHROME_BIN`,
   `reload-check.mjs:31` hardcodes its own. Two server load tests doing the
   same job: `loadtest.mjs` (6.4 KB) and `load-test.mjs` (45 KB). Tooling
   nobody can run reliably is worse than none — every check is a snowflake
   that rots independently.

8. **The Old knife: 353 lines of fossil defended by a lying comment.**
   `view/knifeOld.js:1-8` claims Training's K puts it on and `knifeLab.js`
   imports it. Both false: `core/knifeStyle.js:3-5` records Training's K
   removed (2026-11-24); `game/knifeLab.js` is 29 lines of data importing
   nothing. The file copy-pastes the `EASE`/`ACT` tables with the comment
   *"copied so that it imports nothing … (tests/viewmodel-choreo pins them
   equal)"* (:15-16) — duplication justified by a pin test instead of an
   import. A whole animation system for a superseded knife, shipped forever,
   its header describing a workflow that no longer exists.

9. **Failures are designed to become missing features.** Design premise
   (`app.js:3`): every subsystem may be missing; result: 993 `ctx.`
   references, 1,822 `?.` in `client/src`. `runStep` (`app.js:793-815`)
   permanently disables a subsystem after 240 consecutive errors
   (`step.disabled = true`, `:812`, no reset anywhere). Boot swallows a
   missing module per-subsystem (`app.js:32-53`). A broken HUD or audio
   graph doesn't crash — it silently vanishes from the shipped game.
   "Resilience" that hides defects from players *and* developers.

10. **Three fake DOMs, two mock games, one copy-pasted loader hook in ~38
    test files.** `tests/support/v3dom.js` (474 lines),
    `ui/hud/dev/fakeDom.js` (260), `ui/shell/dev/fixtures.js` (489),
    `client/dev/mockGame.js` (402) *and* an inline `mockGame()` reimplementing
    ~30 `ctx.game` getters at `hud-widgets.test.js:60-120`; the CSS-stub
    `registerHooks` block replicated file after file. Tests assert against
    DOM/mock semantics invented by the same author as the code. When fake
    DOM and real DOM disagree, the suite is green and the browser is broken.

11. **The Workers server re-implements the gateway by copy-paste, constants
    included.** `fps-server/src/GameRoom.js:31-37` redefines
    `HELLO_TIMEOUT_MS`, `MAX_CONNECTIONS`, `MAX_PER_ADDRESS`,
    `ABUSE_REFUSE_MS`, `CONNECTS_PER_ADDRESS`, `NO_ACCOUNTS` with comments
    like `// gateway default` — even though `server/gateway.js:26,31`
    *exports* two of them. `welcome()` duplicated at `GameRoom.js` vs
    `gateway.js:95ff`. (Synthesizer's note: this port was written this week,
    under protest from its own brief — the finding is correct and the fix is
    to export/import, noted here because the critique applies to today's
    tree, not the tree before the outage work.) The two production hosts
    will drift on abuse limits and welcome payloads, unnoticed.

12. **Redesign strata never consolidated: `polish-1,3,4,5` (no 2), `v3`, `v4`
    everywhere.** 45 `tests/uishell-*.test.js` include
    `uishell-polish-1/3/4/5`, `home-lobby-v3`, `postmatch-v3`, `profile-v3`,
    `settings-v3(-panels)`, `loadout-v4`, `screens-v4`. CSS does the same:
    `v3.js`/`v3.css` + `gentle.css` (1,389 lines) layered over
    `shell.css`/`panels.css`/`brand.css`, all imported together
    (`shell/index.js:6-42`). Each generation's pin-tests defend its layer, so
    old layers can never be deleted. The UI is an archaeology site.

13. **Comment bloat that narrates the obvious and rots.** `shell/model.js` is
    36% comment lines. `panelGround` needs five lines of JSDoc + a CONTRACT
    citation for a two-line ternary (`model.js:12-20`); `upper()` is
    documented as *"Upper-case a player-supplied name once"* over a
    `toUpperCase()` call (`hud/util.js:204-207`); `spring()` gets a `@returns`
    for `{x: 0, v: 0}` (`mathx.js:118-121`). When a third of the file restates
    the code, the prose will lie eventually (finding 8). Comments like this
    exist to make generated code *look* engineered.

14. **The canonical multiplayer smoke test is permanently broken and everybody
    knows.** `tools/botclient.mjs` prints `spawnSwap` protocol errors and
    exits 1 on every run (predates those message types); `fps-server/README.md`
    now documents working around it. A pass criterion that always fails is a
    criterion nobody reads. A third bot driver sits at `server/bots/dev/harness.js`.
    The day it reports a *real* breakage, it gets ignored.

15. **Test god-files mirror prod god-files 1:1.** `hud-widgets.test.js` is
    3,605 lines, ~131 `test()` calls, 25-import header. `characters-animator`
    (2,401), `core-input` (1,986), `sim-movement` (1,924) follow. A failure
    tells you "the HUD broke"; a merge conflict touches everyone's work;
    nobody opens the file.

### Minor (compounding)

16. **Server idioms: two error shapes, three loggers, four RNGs.** `fail()`
    (`room.js:40`) and `notAllowed()` (`accounts/index.js:56`) invent the same
    `{code, message}` shape twice. Logging: injected `SILENT_LOG` vs
    `Room.logError` raw `console.error` fallback vs bare `console.*` in
    `fps-server`. Randomness: `cryptoFloat()` admits it is *"this local
    twin"* because the shared helper *"is not exported there"*
    (`roomManager.js:44-57`), plus xorshift in `fx/rng.js` and `mulberry32`.

17. **Progression data loss is silent by design.** `accounts/index.js:3-9`:
    *"Optional everywhere: with no store, or a store that starts throwing,
    players still bind as guests … nothing is saved, and the game goes on,"*
    failures throttled to one line a minute. A dead database presents as
    mysteriously reset unlocks — a support-incident generator.

18. **The shipped product is still named after its dead codename.**
    `package.json`: `"name": "breachline"`. 604 lines reference
    `window.__bl`; CSS is `.bl-`-prefixed throughout; 41 tracked files
    contain "breachline". A studio renames once, with a migration, before
    launch. `__bl` on `window` is forever the moment tools depend on it —
    and they do.

19. **Micro-module fragmentation opposite the god-files.** `view/armSpec.js`
    is 24 lines re-exported through a shim; `shell/homeMode.js:7` exists to
    re-export `core/homeMode.js` plus three SVG strings; `knifeLab.js`
    (29 lines of data) is its own lazy chunk; `callsign.js` (27),
    `menuJoin.js` (25), `notices.js` (34) each carry headers/JSDoc longer
    than their code. The codebase oscillates between 1,200-line closures and
    24-line modules with shims between. Neither extreme was chosen; both
    accumulated.

20. **Dev harnesses live inside the production source tree.**
    `audio/dev/harness.js`, `render/dev/harness*`, `materials/dev/harness*`,
    `game/dev/harness.js` (489 lines), `view/dev/driver.js` (356),
    `hud/dev/fakeDom.js`, `shell/dev/fixtures.js` — intermingled with shipped
    modules, each subsystem inventing its own harness convention. "Which
    harness is canonical?" should have one answer. It has six.

21. **No consistent module pattern within a single directory.**
    `ui/shell/` mixes `panel*.js`, `screen*.js`, five different model files,
    `v3.js`, `gentle.js`, `frame.js`. Server mixes `class Room` with factory
    closures and plain-object mode modules. When panel/screen/model/factory/
    class are all live options in one folder, every new file re-litigates
    architecture.

22. **Root-level junk.** Five ~843 KB `suite*.log` files accumulated beside
    the tracked 1.6 MB `breachline-showcase.png` at repo root. Trivial alone,
    damning as a habit — the same indifference keeps findings 7 and 12 alive.

23. **Dead exports nobody noticed because nothing checks usage.**
    `approach()` (`shared/math.js:43`) has zero importers repo-wide.
    `settingsModel.js:207` defines `clamp(row, n)` — a completely different
    signature from `clamp(v, lo, hi)` in `shared/math.js:14`. Dead-code
    detection is solved and cheap (knip/ts-prune). Not running it is a choice.

24. **Name collisions make the codebase unsearchable.** Five unrelated
    `preview*` modules (`world/preview.js` also pollutes `window.__envPreview`),
    plus two `previewStage.js`. "Stage" means three different things. When
    `grep preview` returns five subsystems, engineers stop grepping and start
    guessing. Naming is the cheapest architecture there is, spent carelessly.

25. **Empty catches as a house style.** 20 `catch {}` blocks in
    client/server/shared; knife chunk imports fired with `.catch(() => {})`
    (`view/index.js:64-67`); glob failure swallowed (`app.js:48-50`). With
    finding 9's disable-forever loop, the pattern is systematic: *never let
    an error be visible* — how a 3–5 s network stall survives undiagnosed.

**Summary judgement of this audit:** a large amount of genuinely above-average
*domain* code (deterministic sim, protocol packing, budgets) buried under
prompt-shaped accretion: god closures, pin-tests defending spellings, fossil
scaffolding for placeholders/knives/redesigns never deleted, comments written
to *sound* like engineering. AAA quality here doesn't need more features or
more tests — it needs a deletion pass: kill `simStatus`, kill `knifeOld`,
merge the preview stages, merge the fake DOMs, delete `v3` strata once `v4`
lands, run a typechecker and a dead-code tool in CI. Until then every new
feature pays interest on all of it.

*Audit gaps (honest): read-only; no runtime/test execution verification.
Line counts from grep heuristics are approximate; the file:line evidence
itself was read directly. Finding 11's target (`fps-server/`) landed the
day this critique was commissioned and is included deliberately.*

---

## 5. Cross-cutting verdict (synthesizer)

*Added by the synthesizer after all four audits, verified against the tree.*

- **The game underneath is real.** Deterministic shared sim, authoritative
  server, binary snapshots, budgets in CONTRACT, 1,300 tests, live
  multiplayer through two hosts (PC tunnel and a Workers/Durable Objects
  port) verified this week end-to-end. This is not a mockup.
- **The surface is not AAA, in ways players can feel in minutes:**
  Graveyard (a whole mode) is undiscoverable from Home; objectives are
  50×36 m rectangles with one plant site; windows you can shoot through but
  not jump through ring the maps; shadows are *off* on the quality preset
  weak laptops run; Controls clips 42 elements at portal size; the announcer
  is five strangers and a clock.
- **The verification layer overclaims.** Default `npm test` skips its own
  sim gate, pins source spellings instead of behaviour, prints FAIL with
  exit 0 in tools, and asserts budget *keys* while the CONTRACT's headline
  numbers (draw calls, triangles, shadow/post cost) are gated nowhere.
  CI being green (run `49629036841`, `59558462`) means the suite as written
  passes — §2 documents what the suite as written cannot catch.
- **The accretion pattern is the root cause, and it compounds:** god
  closures (§4.1) force pin-tests (§4.3, §2.7); pin-tests freeze redesign
  strata (§4.12) and fossil files (§4.8, §4.2); silent-failure design
  (§4.9, §4.25, §1.5, §4.17) hides the consequences from players and
  developers alike. New features are fast because nothing is ever deleted.
- **What AAA would do first (from these findings, not taste):**
  1. Make Graveyard a first-class Home mode (or cut it) — §3.1.
  2. Visual language for impassable windows (bars/glass) or raise sills to
     crouch height — §3.3–3.4; delete Cordon's fake doors — §3.24.
  3. Real sites (authored areas, two per map, stillness enforced) — §3.5–3.7.
  4. Shadows on the low preset at reduced size, or stop shipping low as the
     baseline's look — §3.20.
  5. Deletion pass: `simStatus`, `knifeOld`, duplicate `previewStage`s and
     fake DOMs, `v3` strata, clamp cartel → one `shared/math` home — §4.
  6. Make the suite able to fail: `BL_REQUIRE_SIM=1` in the default test
     script, behaviour tests replacing source pins, exit codes in tools,
     asserted 9.4 budgets — §2.
  7. Audio: one announcer (or none), recorded Hydra, zombie-specific cues,
     visible audio-load failures — §1.5–1.7, §1.12.

*Where the owner was wrong, for the record:* real doorways are all ≥1.1 m
and test-pinned (§3 preamble) — the "doors a character couldn't enter" are
windows and fake facade doors. Everything else in the owner's examples
(Graveyard discoverability, poor/absent shadows) verified as stated.*


---

## 6. End-to-end runtime, build & verification audit (executed 2026-12-16)

*Executed directly against `unkneel-codebase`: `npm test`, `BL_REQUIRE_SIM=1 npm test`, `npm run build`, and `tools/*.mjs` verification scripts. All numbers and failures below are measured.*

| Command | Exit Code | Duration | Key Result |
| :--- | :---: | :---: | :--- |
| `npm test` | `0` | `12m28s` (`740,591.9 ms`) | `3575` tests: `3566` pass, `0` fail, `3` skipped, `6` todo (all 6 failing) |
| `$env:BL_REQUIRE_SIM='1'; npm test` | `1` | `12m18s` (`735,008.8 ms`) | `3575` tests: `3566` pass, `1` fail, `2` skipped, `6` todo (all 6 failing) |
| `npm run build` | `0` | `8.33s` | `578` modules, `4` `[INEFFECTIVE_DYNAMIC_IMPORT]` warnings, `three` chunk `657.75 kB` |
| `node tools/ux-audit.mjs --strict` | `0` | `4m7s` | Printed `no hard findings` despite `42–46` clipped elements, `35` tap failures, `4` overlaps |
| `node tools/firstmin-check.mjs --strict` | `0` | `59s` | `PASS`, `boot.worstMs: 1029`, `matchLoad.worstMs: 933`, `keyArt.width: 0` |
| `node tools/scope-check.mjs` | `0` | `24s` | `PASS: every scope shows the world`, despite `longbow` failing reference differentiation |
| `node tools/knife-check.mjs --prompt --port=3163` | `0` | `1m28s` | `PROMPT OK` |

### Blocker

1. **`BL_REQUIRE_SIM=1 npm test` fails on cached weapon model build budget (`longbow: 3.60 ms` vs `2 ms`).**
   `tests/weaponmodels-models.test.js:370-377`: `AssertionError [ERR_ASSERTION]: longbow: 3.60 ms per cached instance (budget 2 ms)` caused `BL_REQUIRE_SIM=1` to exit `1`. Either `longbow` instancing regressed 80% over budget or `--test-concurrency=2` (`package.json:17`) induces false failures in micro-benchmarked weapon builds.

2. **All 6 `{ todo }` hitbox-sync tests fail with 18.5–21.8 cm head-to-hitbox desync.**
   `tests/characters-hitbox-sync.test.js:208-218` (`down from a 2.4 run` and `down from a 4.6 run` at `30`/`60`/`144` fps). Every scenario fails `<= 8 cm` (`18.5 cm` at 2.4 m/s 30 fps; `20.8 cm`, `21.4 cm`, `21.8 cm` at 4.6 m/s) and is hidden behind `{ todo }` so `npm test` exits `0`. Dropping into a crouch from a run leaves the rendered head up to **21.8 cm** away from the server's head hitbox sphere.

3. **`tools/scope-check.mjs` exits `0` (`PASS`) when `longbow` produces an unverifiable reference frame.**
   `tools/scope-check.mjs:36,225-249`: printed `longbow centre luma 0.5133 (world 0.5133, max 0.5865), world through the bore 100.0% THE REFERENCE IS THE PICTURE: the comparison proves nothing`, followed by `PASS: every scope shows the world` and exit `0`. Because `:240` only fails when `MUST_SEE.includes(gun)` (defaulting to `meridian` only), a broken `longbow` ADS scope passes CI green.

### Major

4. **`tools/ux-audit.mjs --strict` exits `0` while ignoring dozens of clipped, overlapping, and undersized UI elements.**
   `tools/ux-audit.mjs:265-270` filters only `horizontal || focusLost || crashed`. Measured under `--strict`: `controls/desktop` (`tap 35, cut 42, overlapping 4`), `controls/portal` (`tap 29, cut 42, overlapping 4`), `controls/landscape` (`tap 23, cut 46, overlapping 3`), `controls/portrait` (`tap 2, cut 37, overlapping 2`), `settings/desktop` (`tap 3, overlapping 2`), `settings/portal` (`tap 10`), `settings/landscape` (`tap 10, cut 2`), `profile/portal` (`tap 4, cut 6, overlapping 1`), `modes/portal` (`tap 1, cut 10, overlapping 1`), `loadout/landscape` (`tap 4, cut 5`), `hud/landscape` (`tap 6`).

5. **Map build yield-budget test fails its 12 ms slice target (`28.4 ms`) and self-skips.**
   `tests/environment-budget.test.js` exceeded the 12 ms yield budget on all 5 retry builds (worst slice `28.4 ms`, >2.3× budget) and skipped itself instead of failing.

6. **Server tick latency spikes to `69.32 ms` (4× the 16.67 ms 60 Hz frame budget) while `server-perf.test.js` passes.**
   Observed in `npm test`: `1 human + 11 bots` hit `p99 10.027 ms, max 69.32 ms`; `12 humans` hit `p99 6.108 ms, max 37.46 ms`. A 69 ms tick freezes the simulation for >4 ticks in a 60 Hz shooter.

7. **Cold boot and match load suffer ~1-second visual freezes, and key art renders at `width: 0`.**
   `tools/firstmin-check.mjs --strict`: `gaps.boot.worstMs: 1029` (at `1383 ms`), `gaps.matchLoad.worstMs: 933` (at `12728 ms`), and `keyArt: { "state": "loading", "completeAtOnce": false, "width": 0 }`.

### Minor

8. **Production build emits 4 `[INEFFECTIVE_DYNAMIC_IMPORT]` warnings and a `657.75 kB` Three.js chunk.**
   `npm run build` (`vite v8.3.7`): `models/weapons/frag.js` (statically imported by `flash.js`/`smoke.js`), `world/props/mooring_bollard.js` (by `ammo_crate.js`), `world/props/fence_chainlink.js` (by `hesco.js`), and `world/props/hesco.js` (by `hesco_row.js`) defeat lazy-loading. Largest JS chunks: `three` `657.75 kB` (gzip `187.64 kB`), `world` `317.54 kB` (gzip `114.18 kB`).

9. **Default `npm test` takes 12.5 minutes and skips the CLI lifecycle test on Windows.**
   `740,591.86 ms` total; `SIGTERM` lifecycle test skips on Windows (`# Windows delivers no SIGTERM: kill() ends the process outright`).

---

## 7. Rendering, shadows, shaders, materials & FX

### Blocker

1. **Loadout preview stage silently disables normal maps, edge wear, and triplanar blending.**
   `render/previewStage.js:30-37` lights the weapon with 3 `DirectionalLight`s and 0 `SpotLight`s (`NUM_SPOT_LIGHTS == 0`). `materials/shader.js:109-111` sets `#define BL_LITE` whenever `NUM_SPOT_LIGHTS < 4`, which drops 3-axis triplanar blending, edge wear/cavity dirt (`blCav = 0.0` at `:234-245`), and **all triplanar normal maps** (`#ifndef BL_LITE` at `:282`). On the loadout inspection screen, every gun renders flat and normal-less.

### Major

2. **Single non-cascaded 72 m shadow box with 7 cm texels on Low, 9 cm `normalBias`, and stuttering updates.**
   `SHADOW_EXTENT = 72`, `LEAD = 0.34` (`render/shadowRig.js:8,10`) cuts shadows off at **48.24 m ahead** and **23.76 m behind** (with a 7% fade in `shaderPatches.js:50-51`) — shorter than 40–62 m sightlines. At `shadowMapSize: 1024` (`quality.js:19`), each texel is **7.03 cm**, clamping `normalBias` to `0.09` m (`shadowRig.js:25,92`) and causing peter-panning. `DETAIL.low.shadowEvery: 3` (`quality.js:51`) and halving shadow updates when scoped (`lensAmount >= 1` at `quality.js:143`, `render/index.js:988-994`) make moving player shadows update at 20–30 Hz while the camera pans at 60+ Hz.

3. **Zero viewmodel shadows and zero character blob/contact shadows.**
   `viewSun.castShadow = false` (`render/index.js:234`) and `viewScene` has no shadow pass (`:588-589`): weapon barrels, optics, and hands cast no self-shadows. Characters have no contact/blob shadow fallback (`entities/soldier.js:78-79`, `entities/zombie.js:347-348`), so on Low (`renderer.shadowMap.enabled = false` at `render/index.js:366`), indoors, beyond 48 m, or under point lights, characters float over the floor.

4. **Scope lens disables GTAO inside the optic and composites with zero lens optics.**
   `render/scopeLens.js:141,178-179` writes window depth `0.0` (`-1.0` NDC) to the scene target. `AO_FRAGMENT` (`postShaders.js:62`) and `FINAL_FRAGMENT` (`:379`) bail out when `raw < 0.10` (`VIEW_DEPTH_RANGE`), completely disabling GTAO inside the entire zoomed scope picture. `COMPOSITE_FRAGMENT` (`scopeLens.js:157-170`) is a raw texture copy in an AA circle with no optical vignette, distortion, chromatic fringe, or glass tint.

5. **Post-processing pass order breaks FXAA + Sharpen and SMAA + Grain.**
   When `renderScale < 0.95` (`quality.js:168-172`), `sharpen()` runs **after** `antialias()` (FXAA) using un-antialiased `tScene` neighbor taps (`postShaders.js:356-362`), re-introducing jagged edges. During blast shockwaves (`shock > 0.002`, `:343-353`), FXAA, sharpen, and chromatic aberration are bypassed. On High/Ultra, `finalMaterial` writes film grain and 8-bit dither into `ldr` **before** `smaa.render()` (`post.js:461-463`, `postShaders.js:463-470`), feeding per-frame random noise into SMAA's edge detector. On Low/Medium, `antialias()` (`postShaders.js:297-315`) is a 4-tap-luma FXAA-lite with no scene MSAA (`post.js:75-84`), leaving fences and cables shimmering.

6. **Instanced world-surface shader uses un-instanced, un-scaled normals.**
   `materials/shader.js:100` computes `vBlWNormal = mat3( modelMatrix ) * objectNormal;` ignoring `instanceMatrix` under `#ifdef USE_INSTANCING` and non-uniform scale. Rotated `InstancedMesh` props using `BL_WORLD` evaluate `blUp`, `blWall` grime, and `blMuv` macro UVs (`:191-204`) in the un-rotated prototype orientation.

7. **Particles, smoke, and bullet decals ignore dynamic lights, real-time shadows, and dark rooms.**
   Smoke raycasts `world.lineOfSight` to the sun once at spawn (`fx/smoke.js:75`), and particles sample `env.sample()` once at emit (`fx/index.js:355,396,427,444,489`), ignoring `lightPool` flashes and moving shadows. `fx/decals.js:98-117,209-211` uses 2× multiplicative blending (`DstColorFactor` + `SrcColorFactor`) and `DECAL_OFFSET.FX = 0.01` m: on dark/Graveyard surfaces decals vanish (`~0`), and at grazing angles they float 1 cm off walls.

8. **Synchronous `FloatType` `readRenderTargetPixels` stalls the main thread during sky capture.**
   `render/sky.js:153-198,321,325` renders 5 cubemap faces into a `FloatType` target and calls `renderer.readRenderTargetPixels()` **5 times per call, twice per `apply()`** — 10 synchronous GPU-to-CPU pipeline flushes.

### Minor

9. **Overhead cables and light fixtures never cast shadows** (`world/cables.js:91-92`, `world/fixtures.js:190-191` set `castShadow = false; receiveShadow = false`).
10. **Quad-level `fwidth(vMapUv)` UV fallback pops on grazing triangles** (`materials/shader.js:140-147` switches to object-space box projection when `fwidth(vMapUv) < 1e-9`).
11. **FXAA HDR range-compression loses precision on extreme HDR highlights** (`postShaders.js:288-290` divides by `max(1.0 - luma(c) * uExposure, 1e-3)`).
12. **Pause/concussion blur upsamples 1/8-res target with a 5-tap cross** (`render/post.js:436-441`, `postShaders.js:393-398`), producing visible low-res blockiness.

---

## 8. Weapons, ballistics & viewmodels

### Blocker

1. **Frag grenade "cook & throw" state machine contradicts its tooltip and traps players into self-detonation.**
   `shared/weapons.js:840` promises `'Hold to cook, release to throw. 3.2 second fuse.'` `shared/sim/weaponSim.js:132-147` (`EQUIP_PHASE.COOK`) does the opposite: holding `LETHAL` (`G`) does not cook (`equipTimer === 0`), **releasing `G` starts cooking in the player's hand**, and throwing requires pressing `G` a **second time**, with no cancel path. Following the tooltip detonates the grenade at eye height (`:141-142`).

2. **Quick-melee (`V`) is strictly better than the Combat Knife (slot 3): instant 150-damage frontal one-hit-kill.**
   `shared/weapons.js:952-957` gives quick-melee `reach: 2.0, halfAngle: 28°, damage: 150, strikeDelay: 0.14` from **any angle** (even mid-draw or out of sprint, `weaponSim.js:298,342`), whereas Combat Knife (`weapons.js:977-980`, `0.3 s` draw) deals `55` damage in `0.20 s` (`slash`) or `150` in `0.24 s` with a narrower `20°` cone (`stab`).

### Major

3. **Hydra RPG is a reskinned AR-15 rifle with a box magazine, birdcage flash hider, and bolt carrier.**
   `client/src/models/weapons/hydra.js:1-78` (`// Built like the rifles (parts.js) scaled up`) builds a `birdcage` flash hider (`:50`), `picatinny` rail (`:55`), `stockCollapsible` (`:59`), `foldedSight` (`:61-62`), curved `magazine` (`:68`), `boltCarrier` (`:74`), and `chargingHandle` (`:75`). `shared/weapons.js:776-778` assigns `reloadStyle: 'mag_rifle', action: 'bolt'`, and `client/src/view/tuning.js:220-222` reuses `kr7` grips.

4. **Cosmetic scope/optic sway and recoil desync the reticle from actual bullet impact.**
   `client/src/view/index.js:561-575,840-846`, `client/src/ui/hud/scope.js:141-158`, and `client/src/view/layers.js:25-26,123-152` shift the Longbow 8x reticle and 3D optics (`warden`, `meridian`) with breathing, stride bob, look-lag, and recoil, while `shared/sim/weaponSim.js:230-232` still fires the hitscan ray dead-center along `cmd.yaw, cmd.pitch`.

5. **Grenade physics uses a zero-radius center raycast and discards remaining tick time on bounce.**
   `shared/sim/projectiles.js:124-158` casts an infinitely thin center ray (`len + PROJECTILE_RADIUS`) instead of a sphere sweep, letting rolling/grazing grenades clip corners, and stops at `_hit.t - PROJECTILE_RADIUS` on bounce while discarding the rest of `dt`.

### Minor

6. **Magazine-fed reloads allow an instant animation-cancel exploit at `reloadInserted`.**
   `shared/sim/weaponSim.js:183-187` lets `firePress && state.reloadInserted` skip the entire post-insert bolt/slide rack (`0.65 s` on `kr7`, `1.2 s` on `bulwark`, `1.45 s` on empty `longbow`), while shotguns enforce `RELOAD.SHELL_END` (`:200-204`).

7. **Viewmodel muzzle world projection hardcodes `WORLD_DEPTH = 1.2` m** (`client/src/view/index.js:42,904-916`), placing muzzle flashes and tracer origins inside walls when peeking within `1.2 m`.

---

## 9. Character models, animations & hitboxes

### Blocker

1. **Downed player hitbox (prone) and third-person visual/animation (kneeling, non-walking) are completely desynced.**
   `rayVsPlayer` (`shared/sim/hitboxes.js:140-177`) models downed players as **prone** (torso `(0,0.22,0)` to `(-fx*0.45, 0.20, -fz*0.45)`, legs to `(-fx*0.9, 0.13, -fz*0.9)`, fixed head `(0, 0.55, 0)` ignoring lean). Visually, `locomotion.js:322,438,448` renders them **kneeling upright** (`pelvis.y = 0.30`, `lean = 0.75`), disables `gait` (`:327`) so crawling at `1.2 m/s` (`movement.js:515`) slides with no animation, and passes `headHeight(S.crouch)` (`1.04 m`) instead of `headHeight(S.crouch, true)` (`0.55 m`) at `:496`, pushing the pelvis up `+0.30 m`. Meanwhile the `0.9 m` prone legs capsule exceeds `MOVE.HULL_HALF` (`0.35 m`), poking `0.55 m` of leg hitbox through walls.

2. **Zombie shins/feet never bend at the knee, death falls plunge legs through the floor, and interpolation stutters on frame `dt`.**
   In `client/src/models/character/rig.js:63-70`, `KNEE_L`/`KNEE_R` are leaf helper bones sibling to `SHIN_L`/`SHIN_R`. `poseZombie()` (`zombie.js:384-389`) never rotates `B.SHIN_L` or `B.SHIN_R`, so zombies walk, sprint, and die with rigid straight lower legs; on death (`:441-450`), `PELVIS.position.y` drops `0.78 m` and drives shins ~0.6 m through the floor. Heads/torsos/hands/feet and the Undertaker's shovel/lantern (`:251-262,287,297,310-312`) are raw `BoxGeometry` blocks. In `entities/zombies.js:224`, `slot.span = Math.max(0.02, Math.min(0.25, dt * 2 || 0.1))` uses `2 * render_dt` (~33 ms) instead of snapshot interval, causing early-finish stutter between snapshots.

### Major

3. **Zero revive animation or visual channel state.**
   `shared/constants.js:665-680` has `PFLAG.DOWNED` but no `REVIVING` flag; players reviving a teammate (`REVIVE_MS = 3500`, `:419`) stand or crouch normally holding their gun with zero visual tell.

4. **Downed lean wall-clamp reads crouched eye height instead of downed eye height.**
   `shared/sim/movement.js:306,622` tests wall clearance at `1.05 m` (`EYE_CROUCH`) instead of `0.55 m` (`DOWNED_EYE`) when a leaning player is downed.

5. **Low-contrast team palettes and inverted team colours between procedural and scan soldiers.**
   `TEAM_KIT` (`shared/constants.js:742-746`) puts Alpha in olive/khaki (`0x6f6a45`/`0x8a7a55`) and Bravo in brown/slate (`0x776b58`/`0x4a5058`). Worse, `scanMaterial.js:103,122-123` applies `DESERT` tan to `team === 2` and woodland green to `team === 1`, inverting `palette.js:43-59`.

6. **Hydra RPG uses rifle third-person hold pose, rifle magazine reload, and bolt action** (`shared/weapons.js:764,777`; `holdPoses.js:38-77` and `weaponRack.js:21-28` have no `launcher` pose).

### Minor

7. **Distant characters update animation at half-rate even while scoped in, and local death poses omit `PFLAG.DOWNED`** (`entities/remotePlayers.js:319-323` ignores `lensZoom` beyond `45 m`; `entities/index.js:299` omits `PFLAG.DOWNED` on bleed-out).

---

## 10. In-match HUD, killcam, voice & input

### Blocker

1. **Mouse `sensitivity` multiplies `gamepadSensitivity` and `touchSensitivity`, breaking cross-device aiming.**
   `client/src/core/input.js:670-672,1121-1123` scale stick/touch deltas by their device settings, then `client/src/game/localPlayer.js:177` multiplies every `consumeLook()` delta by mouse `sensitivity` regardless of active device.

2. **Gamepad lacks `loadout`/`buy`, `tacSprint`, `chat`, and `zoom` bindings, and maps Graveyard `interact` to button 16 (Home/Guide).**
   `client/src/input/math.js:75-112` maps `out.actions.interact = isPressed(buttons, 16)` (`:110`), which is the OS Home/Guide button (or unexposed) on Xbox/PS/Switch controllers, and omits `loadout`, `tacSprint`, `chat_all`, `chat_team`, `zoomIn`, `zoomOut`, and `voice`.

3. **Touch scoreboard is hold-only on a 36×36 corner target, and touch has no in-match Buy/Loadout button.**
   `ui/hud/scoreboard.js:105-108` (`held = !!p.down`), `input/touchControls.js:5-16` (`TOUCH_BUTTONS` omits `loadout`/`buy`), and `hudTouch.css:59-65,208-213` hides `.hud-pre__hint` and `.hud-weapon__swap`.

4. **Quick Emote Wheel (`emoteWheel.js`) is dead, unwired UI in the live HUD.**
   `ui/hud/index.js:390` allocates `emoteWheel`, but no module in `core/bindings.js`, `core/input.js`, HUD, or shell ever calls `toggle()`, `pick()`, or `pickKey()` (`ui/hud/emoteWheel.js:42-67`).

### Major

5. **Compass bomb-carrier tick is scaled by `DPR` twice on HiDPI screens.**
   `ui/hud/compass.js:44,51,102,109` computes `tickDx` in physical canvas pixels (`w / SPAN`), then `util.js:126` applies CSS `translate3d`, shifting the friendly bomb-carrier marker 2× too far on 2× Retina displays.

6. **Touch players cannot skip regular killcams.**
   `input/touchControls.js:442` hides touch buttons when `dead`, `game/killcam.js:585` only skips regular killcams on `BUTTON.JUMP`, and `killcam.js:771-775` + `ui/hud/killcam.js:144-146` restrict tap-to-skip to `'potm'` and `'finale'`.

7. **Zero gamepad aim-assist and hardcoded, non-configurable stick deadzones/response curves** (`input/math.js:80-81` hardcodes `0.18` move / `0.12` look deadzones and exponent `2`; `core/settings.js:64-112` exposes none).
8. **Hitmarkers lack armor/mitigation feedback and damage-tier clarity** (`ui/hud/crosshair.js:93-95`, `hudCombat.css:43-85` only distinguish body, head, kill, killhead).
9. **Weapon HUD prompts gamepad players with keyboard key `[L]` for Buy/Loadout** (`ui/hud/weapon.js:146` only checks `S.device === 'touch'`).
10. **Touch ergonomics: `ads`/`crouch`/`jump` block camera panning, while `fire-left` steals look** (`input/touchControls.js:332-334`; `adsToggle: false` default at `settings.js:86` forces a 3-finger claw).
11. **In-match Buy panel (`panelBuy.js:56-63,108`) lacks weapon stats/comparisons and hardcodes `"Click any card to buy or swap."`**
12. **Voice chat (`voice/voiceChat.js:15,131-132,144-157`) has no TURN fallback, no ICE error handler, and swallows `<audio>.play()` rejections.**

### Minor

13. **Spectator camera label (`ui/hud/spectate.js:74,78-79`) can desync and `.hud-watch__next` (`hudSpectate.css:35-48`) is ~20 px tall.**
14. **Killcam `ui/hud/killcam.js:53,56,181-182` falls back to hardcoded `'Space'` / `'L'` labels.**

---

## 11. Netcode, multiplayer flow & server robustness

### Blocker

1. **Anti-cheat kick path is dead code that lets flagged cheaters auto-reconnect in 1 second.**
   In `server/matchPlayers.js:65-69,460-464`, `p.room` is the plain `roomPlayer` record (`Room.addHuman`), **not** the `Room` instance. When `shouldKick(p.antiCheat)` triggers, `p.room?.log?.(...)` and `p.room?.removePlayer?.(...)` evaluate to `undefined` (same bug silences `:394`), then `conn.close(1008, 'Anti-cheat')` uses `1008` instead of `WS_CLOSE.ABUSE` (`4008`), bypassing `gateway.strike()`. `isFinalClose(1008, false)` (`client/src/net/reconnect.js:16-18`) returns `false`, so the cheater's client auto-reconnects 1 second later.

2. **Server blindly trusts client-reported `cmd.rt` for lag compensation — enabling a trivial 300 ms backtrack exploit.**
   `server/matchPlayers.js:385-388` clamps `cmd.rt` only to `[time - 300, time]` (`LAG_COMP_MAX_MS = 300`) with zero check against `conn.rtt`. Any modified client on a 10 ms link can send `rt = serverTime - 300` on every shot/melee (`server/combat.js:141-181,309-333`), permanently rewinding targets 300 ms. Conversely, before `clock.isSynced()` (`client/src/net/clockSync.js:30-31,113`), `cmd.rt` is `0` and high-ping players get zero lag compensation.

3. **Zero mid-match reconnect / session resumption: any socket drop wipes the match and dumps the player to the menu.**
   On any non-final close, `client/src/game/session.js:604` calls `leave('disconnected')` wiping `g.room`/`g.you`, and `server/gateway.js:202` immediately removes the player (`rooms.leave(conn)`). There is no seat-reservation grace window or match rejoin flow.

### Major

4. **Workers/Durable Objects host (`fps-server`) breaks server RTT (`conn.rtt === 0`), disables dead-peer heartbeat reaping, and adds 16.6 ms tick-jitter.**
   `fps-server/src/GameRoom.js:8-10,75,192-204`: `DosWs.ping()` is a no-op and `tick()` never calls `conn.heartbeat(now)`, leaving `conn.rtt === 0` for all humans and disabling `WS_PING_MISSES` reaping. `startLoop()` runs `setInterval(..., TICK_MS)` (16.67 ms) instead of Node's `4 ms` pump, causing alternating 0-tick / 2-tick frames.

5. **Behavioral anti-cheat thresholds are trivially bypassed and cannot kick stat-flagged aimbots.**
   `server/anticheat.js:6-10,34-49,67-79`: `SNAP_YAW_RAD = 1.4` (~80°/tick) and `SNAP_PITCH_RAD = 1.1` let aimbots slewing at `1.3 rad/tick` pass untouched. `statFlagged` (`:74-78`) only fires once for `+50` score against `ANTICHEAT_KICK_SCORE = 100`, so a 100%-HS rage-hacker caps at `50` and is never kicked.

6. **Unbounded receive queue and missing interpolation settle on tab-backgrounding.**
   `client/src/net/index.js:148,160,241-242` pushes 30 Hz snapshots into `queue` with no cap while `rAF` is paused; returning calls `dropBacklog()` (`localPlayer.js:318-320`) without discarding stale queued snapshots or calling `g.remotes.settle()`, firing an audio/event storm in one frame and spiking `interpDelay` toward `250 ms`.

7. **No team-size cap or human team-balance enforcement; lobbies allow 10v0 stacking** (`server/room.js:344-354`, `server/roomBots.js:67-88`, `server/matchFlow.js:245-270`).
8. **No spectator slots, no map/kick/rematch voting, and public post-match splits parties immediately** (`server/room.js:39,497-505,526-562`, `server/roomManager.js:368-404`, `shared/protocol.js:39-66`).

### Minor

9. **3-minute AFK kick timer (`IDLE_KICK_MS = 180000`) is too long for 5v5/6v6 and resets on 1-bit yaw jitter** (`server/matchFlow.js:16-18,277-295`, `server/matchPlayers.js:513-516`).
10. **Client sends identical `frame.renderTime` across multi-step frames during hitches** (`client/src/game/localPlayer.js:190,227-231`, `client/src/game/prediction.js:93-100`).

---

## 12. Map geometry, doors, props & navmesh

### Blocker

1. **The Undertaker boss (`2.61 m` tall, `1.02 m` wide) is physically taller than every doorway in Graveyard (`2.60 m`) and wider than the navmesh hull (`0.69 m`).**
   `server/zombies.js:23` defines `undertaker` with `half: 0.51` (`1.02 m` wide) and `height: 2.61` (`2.61 m` tall), and `bloater` (`:20`) with `half: 0.50` (`1.00 m` wide). Every door on Graveyard — Chapel south entrance (`shared/maps/graveyard.js:33`) and all five Crypt doors (`:67-69`) — has `head: 2.6` (`2.60 m`), while `NavBuilder` (`server/bots/nav/build.js:27-29`) builds one shared `NavGrid` for human dimensions (`0.69 m` wide, `1.80 m` tall). Wave-5 Undertaker bosses literally cannot enter any building (`2.61 m > 2.60 m`) and slam into door lintels while survivors cheese them from inside.

2. **Graveyard's Bell Ruins platform creates an `84 m²` (`1,456`-node) crouch-only crawlspace that zombies path into and get stuck under.**
   `shared/maps/graveyard.js:81` places `b.floor([-6, -27], [6, -20], 2, 'granite_block')` (`thickness: 0.3` at `builder.js:416`), putting the underside at `y = 1.70 m` (`< 1.80 m` standing hull). `NavBuilder` marks all `1,456` nodes underneath as crouch-only (`!NODE.STAND`), yet `stepActor()` (`server/zombies.js:336-380`) ignores `a.route.wantCrouch` completely. Standing players bonk their heads; crouching survivors become unreachable while zombies path into the `1.70 m` crawlspace and wedge against the ceiling.

### Major

3. **Graveyard's two Tombstone Yard lanterns are entombed inside solid `3.0 m` granite pillars.**
   `shared/maps/graveyard.js:60-63` builds two `0.8 × 3.0 × 0.8 m` solid `granite_block` boxes at `[-26, 2.6, 18]` and `[-14, 2.6, 18]` and places `b.light(...)` dead-centre inside them, wasting 2 of the map's 11 lights.

4. **Foundry's `jersey_barrier` props overlap the player hull at the foot of north catwalk stairs, and its `4 m` rail shutters open `0.6 m` away from `1.55 m`-tall ladle cars.**
   `shared/maps/foundry.js:42,165-166,215` places `jersey_barrier` (`x = ±1.7..±2.3, z = -10.5..-7.5`) intruding into the `0.70 m` hull stepping onto the stair tread (`x = ±1.45, z = -7.26`). `foundry.js:183,199-200` places `ladleCar` (`y = 0.75..1.55`) `0.6 m` inside the `4 m` rail shutter (`x = ±10`). Drydock has a milder variant at `drydock.js:983-984` (`cargo_truck` `0.4 m` from the `z = 15.1` roll-up door).

5. **`NavGrid` cluster stuck penalties (`cPenalty`) persist in the process-wide map cache and never decay or reset between matches.**
   `server/bots/nav/grid.js:117`, `cache.js:37,72-86`, `route.js:326,332`: a temporary doorway jam in one match permanently adds a `25 m` virtual detour penalty to that cluster for all future matches on that server process.

### Minor

6. **`NavBuilder` and `reach.js` test walkability with a `0.69 m` hull (`0.01 m` narrower than players), and `validateMap` samples perimeter sealing at `0.5 m × 0.6 m` intervals** (`server/bots/nav/build.js:27`, `shared/maps/reach.js:56`, `shared/maps/validate.js:226-246`).

---

## 13. Copy, portal integration, focus & audio wiring

### Blocker

1. **CrazyGames fullscreen hijacking and contradictory toast.**
   `client/src/core/fullscreen.js:75-85` (`onStart` and `onLive`) never check `portalOwns(ctx)` (`:23`), unlike `onAction` (`:70`). Clicking Play on `?portal=crazygames` calls `requestFullscreen()` against the portal frame, then `onLive` toasts `'Fullscreen is off — bind Fullscreen in Controls or allow auto-fullscreen'` — telling the player to bind a key that `onAction` explicitly disables on CrazyGames.

### Major

2. **CrazyGames SDK is missing `happytime()`, burns the 3-minute ad cooldown on failed ads, and defaults chat off before chunk install.**
   `happytime()` is absent across `client/src/`. `client/src/platform/portal.js:211-217` stamps `lastAdAt = at` *before* `await init()` and before checking `ad.requestAd`, locking out midgame ads for 3 minutes even on failure (`:242`). `portal.js:324-326` returns `chat: !crazy` before `ext` installs.

3. **`client/index.html` metadata, JSON-LD schema, and `<noscript>` copy are stale.**
   `client/index.html:35,54,70,325-326` advertise only *"Team Deathmatch and Free-For-All"* on *"Drydock and Sandhaven"* in a *"desktop browser"* with *"a keyboard and mouse"*, despite 5 modes, 8 maps, and touch/gamepad support.

4. **Audio occlusion is bypassed within 3 m for all sounds, hardcoded off (`occ = 0`) for impacts/casings/near-misses/sprint-gear, and skips low-pass filtering on loop emitters.**
   `client/src/audio/player.js:104-110` returns `0` whenever distance² `< 9` (3 m) — enemies firing/sprinting behind a wall 2 m away sound unoccluded. `audio/wiring.js:253,267,269,271,312-313,512` pass `occ = 0` for casings, impacts, ricochets, flesh hits, near-misses, and remote sprint gear (`gain = 1.6`). `audio/scene.js:187-190` never clamps loop filter frequency to `OCCLUSION_HZ`.

5. **Remote reloads ignore shotgun shell-by-shell logic and pin all queued cues to the player's starting position** (`client/src/audio/wiring.js:357-364`).

6. **Vending panel ships AI-slop copy, `$` vs `Scrap` currency contradiction, and stale status notes across visits.**
   `client/src/ui/shell/panelVending.js:65` (`mystery_crate`): `'A random gun, free of charge today only in dreams.'`; `:154,159` format balance/cost as `$ ${scrap}` contradicting `Scrap` (`:188`) and `'Not enough scrap.'` (`:20`); `:197-213` never clear `note` on `hide()`; `:72` `itemOwned()` only checks `weapons[0] === 'hydra'`.

7. **Focus-loss (`onBlur`) leaves `adsLatched`, `crouchLatched`, `leanLatch`, `lookX/Y`, and `swallowFire` stuck, and `core/input.js` lacks a `visibilitychange` listener** (`client/src/core/input.js:886-899,1021`).

### Minor

8. **Invite-link join panel blocks one-click entry without a typed callsign and forgets it** (`ui/shell/panelJoin.js:47-55`).
9. **Private room panel leaves `'Rooms need a server.'` stuck after reconnecting and skips `modeChooser` on focus** (`ui/shell/panelRoom.js:133-134,153`).
10. **Profile callsign edit silently discards invalid names on blur; loading progressbar lacks `aria-valuenow`** (`ui/shell/panelProfile.js:163-171`, `ui/shell/screenLoading.js:144`).
11. **Licences page credits unused font `Barlow Condensed`** (`ui/shell/licenses.js:10` vs `client/index.html:47` Archivo-only).

---

## 14. Audio: mix, cues, synthesis and voice

Measured this audit: `client/public` carries **1,040 audio files, 8,796,240 bytes
(8.77 MB)** under `audio/` plus 6 music files, and the audio code is 23 modules
(`bank.js` 15.7 KB, `graph.js` 21.6 KB, `index.js` 26.4 KB, `mix.js` 33.0 KB,
`player.js` 13.7 KB, `scene.js` 12.8 KB, `wiring.js` 36.2 KB, `samples.js`
16.8 KB, `sampleFiles.js` 46.1 KB, `soundIndex.js` 16.7 KB, plus `loops.js`,
`beats.js`, `nodes.js` (810 bytes), `offline.js`, `preview.js`, `vitals.js`,
`killcam.js`, `zombieAudio.js`, `reactiveMusic.js`, `musicFiles.js`,
`musicIntensity.js`, `recordedOnly.js`, and `voice/voiceChat.js` 12.4 KB).
Sections 1, 6, 7 and 13 of this critique already cover the announcer's five
voices, the single synthesized gun (Hydra), occlusion bypasses, and the missing
TURN fallback. This section is the census-level pass: what the bank actually
is, file by file, and what that implies.

### Blocker

1. **Every cue exists twice, so half the audio bytes on disk are dead weight.**
   Enumerated: 1,040 files = ~520 distinct cues, each present as both `.mp3` and
   `.webm` (`ads-in-1.mp3` 2,516 B / `ads-in-1.webm` 2,211 B, and so on through
   the whole `audio/` tree). A browser fetches exactly one format per cue; the
   other is never requested by any given client. The server therefore stores,
   precompresses (see §25) and stands ready to serve 8.77 MB to deliver at most
   ~5 MB of audio. On a self-hosted PC behind a tunnel this is wasted disk and
   wasted `precompress` CPU; on the Workers host (§25) every asset in `dist/`
   is an upload. Worse, the player cannot know which format he got, so a cue
   that sounds wrong in one browser and right in another is undebuggable from
   bug reports ("the shotgun sounds muffled" — which codec?).
   *Fix:* one format that every target browser decodes (Opus-in-WebM is not
   Safari-safe historically; AAC-in-MP4 is the usual answer), or a manifest that
   records which variant each browser took.

2. **Five "different" ambience beds are the same file length to the byte.**
   `bed-desert-1.mp3`, `bed-harbour-1.mp3`, `bed-range-1.mp3`, `bed-room-1.mp3`
   and `bed-wind-1.mp3` are each **exactly 193,892 bytes** (webm: 119,885 /
   116,527 / 117,403 / 113,481 / 119,521). Identical MP3 size means identical
   frame count at the same bitrate — five beds authored to the same duration
   grid, almost certainly from one synth pad template with the filter moved.
   The player hears "desert", "harbour", "range", "room" and "wind" as five
   names for one pad. Ambience is where a browser FPS gets free immersion;
   shipping one pad five times is the audio equivalent of Graveyard's two
   props (§3.16), and nobody will notice from a file listing — which is
   exactly how it shipped.
   *Player sees:* every map's "room tone" is the same synth wash; the
   soundscape does not change when the map does.

3. **The footstep bank is a synth preset wearing eight hats.**
   There are 6 variants × 8 surfaces (`step-concrete-*`, `step-dirt-*`,
   `step-gravel-*`, `step-metal-*`, `step-sand-*`, `step-soft-*`, `step-tile-*`,
   `step-wood-*`) = 48 files, but the sizes collapse onto a handful of values
   repeated across surfaces: 1,556 B (concrete-1, concrete-2, metal-1, metal-2,
   wood-2…), 1,940 B (concrete-6, metal-3, metal-6, soft-3, soft-4, tile-4,
   tile-5, wood-4…), 3,092 B (dirt-1..6 all six, gravel-2/4/5, sand-1..6 all
   six). When dirt-1 through dirt-6 are bit-identical in size and gravel/sand
   share the size, the "variants" are one noise burst re-rendered. Footsteps
   are the most-heard sound in the game (a sprinting enemy is ~3 steps/second);
   the one bank that needed real recorded variety has the least.
   *Player sees:* "concrete vs gravel vs sand" is inaudible; the surface under
   your feet does not exist acoustically, so enemy footsteps give away nothing
   about position except loudness.

4. **The announcer's world is ten recordings.** Listing `voice/` in the bank:
   `voice-lead-lost-1`, `voice-near-victory-1`, `voice-one-minute-1`,
   `voice-streak5-1`, `voice-streak6-1`, `voice-streak7-1`, `voice-streak10-1`,
   `voice-streak15-1`, `voice-streak20-1`, `voice-tied-1` — ten clips, one
   variant each, no alternates. Streaks 8, 9, 11–14 and 16–19 have no line at
   all. Section 1 already establishes that these ten lines are spoken by five
   different people and that "tied" is a clock recording; this adds the
   structural point: a ten-line announcer cannot cover a four-mode game.
   There is no line for "bomb planted" (the single most important call in
   Demolition), none for "site lost", none for "round won/lost" per mode, none
   for Graveyard waves. The game falls back on `sting-*` musical hits for every
   objective event, which is why §1 calls the announcer "five strangers and a
   clock": the strangers are ten clips deep.
   *Fix:* one voice, a line for every objective state transition in
   `server/modes/*`, three takes per line so repetition isn't obvious within
   one match.

### Major

5. **Impact sounds are quantized into audibly identical buckets.**
   `imp-*` has 11 surfaces × up to 3 variants, but the sizes repeat across
   surfaces: 3,860 B appears for dirt-1/2/3, glass-2/3, plaster-1/3, sand-1/3
   and more; 3,140 B for flesh-1/2/3, rubber-2/3, wood-2/3; 3,380 B for
   bounce-hard, rubber-1/3, wood-1/3. Bullet impacts are the primary
   "where am I being shot from / what did I hit" channel. If dirt, glass and
   plaster impacts share a size bucket, the material language (§13.4 already
   notes impacts are hardcoded `occ = 0`) is further undermined: the sounds
   do not identify the surface, so the player cannot learn "that tick-tick is
   glass, he's behind the window" — a core skill in a game whose windows are
   already confusing (§3.3).
   *Fix:* record or convincingly synthesize per-material impacts and verify by
   null-test that no two surfaces share a waveform.

6. **Gun "distance" layers are the same four-burst template per weapon.**
   Each of the 11 weapons has `dist-<gun>-1..4` and `shot-<gun>-1..3` (plus
   Hydra synthesized per §1). The `dist` sizes cluster tightly (kr7: 10,580 /
   10,964 / 10,580 / 7,508; meridian: 11,732 / 12,500 / 11,716 / 12,308).
   Four variants of a distant report is good practice; the finding is that
   there is no *far* layer beyond `dist`, no suppressed/indoor variant, and no
   per-weapon tail (reverb-send) differentiation: a longbow cracking across
   Drydock's 60 m quay (§3.19) and a P9 popping in a warehouse arrive with the
   same baked perspective. The mix (`mix.js`, 33 KB — the largest audio
   module) is doing level work with duet-level material.

7. **48 `shell-*` casing files for a sound players mostly tune out.**
   `shell-pistol-hard/metal/wood` (3×3), `shell-rifle-*` (3×3),
   `shell-shotgun-*` (3×3) = 27 casing cues plus `imp-*` ricochets. Casing
   tinkle is genuinely nice, but the bank lavishes 27 files on it while
   footsteps (§14.3) and impacts (§14.5) — the sounds that carry gameplay
   information — are template renders. This is the bank's priority inversion
   in one number: more casing variants (27) than announcer lines (10).

8. **Music is six single-format `.ogg` loops with no fallback.**
   `client/public/music/`: `calm.ogg` 263,568 B, `defeat.ogg` 405,216 B,
   `final.ogg` 473,695 B, `lift.ogg` 344,086 B, `menu.ogg` 389,539 B,
   `victory.ogg` 47,832 B. One format, no webm/mp3 twin. The cue bank learned
   the dual-format lesson (§14.1) and the music bank didn't. `victory.ogg` at
   47,832 B is also an order of magnitude shorter than `defeat.ogg` (405 KB)
   — the win sting is a snippet while defeat gets a full piece. And
   `reactiveMusic.js` (11.9 KB) + `musicIntensity.js` (6.7 KB) + `beats.js`
   (3.1 KB) are three modules of intensity logic driving six loops: the
   adaptive-music machinery is more elaborate than the music it adapts.
   *Player sees:* the same six loops crossfaded by a state machine built for a
   soundtrack that doesn't exist yet.

9. **The emitted world loops are four one-shots pretending to be a soundscape.**
   `emit-ac-1` (61,988 B), `emit-fire-1` (97,844 B), `emit-generator-1`
   (73,796 B) — three files, no variants, no `-2`. These are the machine/fire
   emitters placed in maps (Foundry especially, the night-shift map, §23).
   A single looped fire recording with no variation will phase-identically
   repeat every cycle for the whole match; players learn the loop period
   within a minute and it becomes an irritant the mute button exists for.
   *Fix:* two to three takes per emitter, slow random restart, distance-based
   gain already exists in `scene.js` — spend bytes there, not on casings.

10. **`tinnitus-1.webm` is larger than its MP3 twin — the one cue where the
    "compressed" format is worse.** 55,997 B vs 42,548 B. Every other pair in
    the bank has webm < mp3 (spot-checked across the listing: `sting-defeat`
    42,769 < 62,612; `emit-fire` 63,464 < 97,844). A webm that fails to shrink
    usually means the source was noise-like (tinnitus is a ringing tone, so
    this is explicable) — but it also means nobody ever audited the bank's
    format choices per cue. Combined with §14.1, the bank carries a format
    decision made once, globally, and never revisited per-file.

11. **Breath/gasp/heartbeat vitals are a four-file loop pretending to be a body.**
    `breath-1..4` (identical 6,932 B mp3 each — all four the same size),
    `gasp-1..2` (5,972 B each), `heartbeat-1..3` (5,780 B each). §14.3's
    pattern repeats: identical sizes = same template. Low-health heartbeat is
    a tension device in every FPS; here it is three renders of one thump, and
    breath state (sprint recovery, scope hold) has nothing to say with four
    same-length files. `vitals.js` is 4.9 KB of logic wired to ~9 files of
    material.

12. **74 KB of audio *data tables* ship as JS and are parsed before a sample
    plays.** `sampleFiles.js` (46,147 B) + `soundIndex.js` (16,687 B) +
    `samples.js` (16,770 B) ≈ 79.6 KB of manifest/index code. The bank's
    metadata — which file, which gain, which variant set — is hand-maintained
    JS rather than generated from the `client/public/audio` listing at build
    time. Drift between the table and the directory is therefore possible and
    silent: a file added to `public/audio` with no table entry never plays; a
    table entry with no file 404s into silence (and §1.7 documents that audio
    load failures are invisible to the player). A generated manifest, checked
    by a test against the directory, would make both failure modes loud.
    *This is checkable in an afternoon and is currently unchecked.*

13. **`recordedOnly.js` (6.2 KB) is an admission, not a module.** A file whose
    name says the bank contains things that are *not* recorded — i.e. the
    synthesized Hydra (§1, §8.3) and synth fallback layers — and a module
    exists to fence them off. Meanwhile `bank.js` (15.7 KB) presumably still
    routes all cues through one path. The fence proves the authors know the
    bank is mixed-quality synthesized/recorded; the critique is that the
    recorded material itself (§14.2, §14.3, §14.5) is template-rendered, so
    the fence guards a distinction the ear can't hear.

14. **Zombie audio is a 5.8 KB afterthought module for a whole mode.**
    `zombieAudio.js` is the smallest feature module in the audio tree, wiring
    Graveyard's cues (which §1.6 already found share a placeholder explosion
    with the nuke). Graveyard is a horde mode: zombie vocalisations, wave
    stingers and the Undertaker's cues are its primary feedback channel for
    threats the player cannot see. The module budget tells the story — 5.8 KB
    against `wiring.js` at 36.2 KB for the gun game. §3.15 documents that
    Graveyard doesn't scale to party size; its audio doesn't scale at all.

15. **Voice chat has no spatialisation despite a full positional-audio stack.**
    `voice/voiceChat.js` (12.4 KB) plus §13's findings (no TURN, no ICE error
    handler, swallowed `play()` rejections). The game already computes
    distance, occlusion and panning for every gunshot (`player.js`,
    `scene.js`); a teammate's voice arrives flat and unpositioned, so "he's
    behind me" must be described in words instead of heard. In a 12-player
    game with directional callouts (§1: the emote wheel is dead, §10.4), voice
    is the *only* rich communication channel — and it is tuba-through-a-pipe
    flat. §13.12 covers the failure modes; this is the missing feature.

### Minor (compounding)

16. **Medal/streak/sting redundancy.** The bank carries `medal-first-blood`
    (3), `medal-headshot` (3), `medal-longshot` (3), `medal-revenge` (3),
    `medal-shutdown` (3), `sting-medal` (3), `sting-medal-big` (3),
    `streak-2/3/4/5/7` (3 each), `sting-announce` (3), `sting-announce-bad` (2),
    `sting-announce-good` (3), `sting-countdown` (3), `sting-countdown-final`
    (3), `sting-score` (3), `sting-sweep` (3), `sting-sweep-enemy` (3). That is
    roughly 45 files of "something good/bad happened" jingles across three
    naming schemes (medal/sting/streak) for overlapping trigger sets. A player
    cannot learn a consistent language: is a longshot a medal or a sting?
    Both, at different times, from different modules. Consolidate to one
    vocabulary with one trigger table.

17. **`ui-*` is eight files for a click.** `ui-back` (4), `ui-click` (4),
    `ui-hover` (3), `ui-tick` (2 — a hover tick and a click tick), `ui-toggle`
    (4), `ui-confirm` (4), `ui-error` (4), `ui-complete` (3), `ui-xp` (1),
    `ui-unlock` (1), `ui-levelup` (1). `ui-hover` and `ui-tick` are the same
    job with two names, suggesting two authors or two eras (§4.12 strata)
    wiring the same interaction. File sizes (1,172 B ≈ a few ms of audio)
    confirm these are synth blips, which is fine — the critique is purely
    that the UI sound vocabulary has accreted rather than been designed.

18. **ADS/ads-in/ads-out/lift: the menu has more transition sounds than the
    match has objective sounds.** `ads-in-1..3`, `ads-out-1..3` (six files,
    1.6–2.5 KB each) exist to sonify a UI panel sliding. Demolition's plant
    and defuse — the sounds a match is decided by — share `sting-*` hits.
    The bank's authoring-time budget is visible in the file counts, and it is
    spent on chrome, not objectives.

19. **No `*.wav` anywhere.** Every delivered cue is lossy (mp3/webm), including
    one-shot transients (gunshots, impacts) where pre-echo and lowpass ringing
    are most audible. At these file sizes (2–12 KB per cue) the cues are short
    enough that lossless would cost little; the choice was clearly "compress
    everything, uniformly" (§14.10) rather than per-cue. Gunshots at 3.8–12 KB
    are ~0.2–0.5 s of audio at mobile bitrates; the audible result is the
    "synthesized Hydra" problem of §1 at bank scale.

20. **The mix has a 33 KB module and the bank has no loudness target anyone wrote
    down.** `mix.js` (32,988 B) is the joint-largest audio file. Nothing in
    the enumerated tree (no `loudness`, `lufs`, `target` module) suggests an
    integrated-loudness standard for the bank, and §13.4 documents per-cue
    hardcoded gains (`gain = 1.6` for remote sprint gear) and occlusion
    bypasses. AAA audio ships a mix spec; this ships a mixer. The difference
    is that only one of them survives a change of engineer (or model).

*Audit gaps (honest): files not listened to — every claim here is from sizes,
names and code structure, measured this session; a cue can be short-but-good.
Gain staging inside `mix.js` was not traced cue-by-cue; §13 covers the
known hardcoded-gain sites. Whether `bed-*` MP3s are waveform-identical was
not null-tested, only size-identical — the size equality (193,892 B × 5)
is itself the evidence presented, and it is strong but not conclusive.*

*Census note: the full 1,040-file listing with byte sizes is Appendix A.*

---

## 15. Security, trust boundaries and the cheat surface

Method: source review of the server (Node `server/`, shared protocol,
accounts), the Workers port (`fps-server/`), client trust assumptions, and
the static server. Sections 11 and 13 already establish the headline items
(dead anti-cheat kick, `cmd.rt` backtrack, no reconnect, portal fullscreen).
This section goes field by field. Credit first, because it matters for what
follows: the runtime dependency surface is tiny (`three`, `ws` only —
`package.json`), the accounts schema has real constraints (§16), security
headers are set centrally (`server/static.js:392-398`: CSP, Referrer-Policy,
Permissions-Policy, conditional HSTS), and the wire protocol quantises and
range-checks its hot fields (§20). The findings below are the gaps that
remain *despite* that — which is why they're structural, not typos.

### Blocker

1. **The server trusts client-reported time for lag compensation, and the
   anti-cheat that should catch abuse is the dead code path of §11.1.**
   `server/matchPlayers.js:385-388` clamps `cmd.rt` to `[time-300, time]`
   (`LAG_COMP_MAX_MS = 300`) with no comparison to measured `conn.rtt`.
   A modified client on a 10 ms link sends `rt = serverTime - 300` on every
   shot and permanently rewinds every target 300 ms (§11.2, confirmed).
   The behavioural anti-cheat that exists to catch exactly this class of
   abuse cannot kick anyone: `p.room` is the `roomPlayer` record
   (`matchPlayers.js:69`), which has no `log` or `removePlayer`, so
   `shouldKick` at `:460-464` logs nothing, removes nobody, and closes with
   code 1008, which the client's reconnect logic treats as transient (§11.1,
   verified against `Room.addHuman`'s record shape this session).
   *Attack:* permanent 300 ms backtrack + rage aimbot; server detects, does
   nothing, cheater reconnects in 1 s.
   *Fix:* clamp `cmd.rt` against `conn.rtt` (e.g. no more than rtt + 50 ms of
   rewind), fix `p.room` to the room instance, use `WS_CLOSE.ABUSE` (4008),
   and add a test that a kicked player cannot rejoin with the same session.

2. **Behavioural anti-cheat thresholds cannot fire on the cheat they name.**
   `server/anticheat.js`: `SNAP_YAW_RAD = 1.4` (~80°/tick) and
   `SNAP_PITCH_RAD = 1.1` pass any aimbot slewing at 1.3 rad/tick; `statFlagged`
   fires once at +50 score (`:74-78`) against `ANTICHEAT_KICK_SCORE = 100`,
   so a 100%-headshot rage-hacker caps at a score that never kicks (§11.5).
   Even if finding 1 were fixed, the detector's ceiling is below the kick
   threshold by construction. This is the pattern of §2.5 generally: the
   assertion exists, the number is wrong, and a test pins the wrong number.
   *Fix:* score must be able to reach the kick threshold from stats alone;
   snap thresholds must be below human-feasible-but-aimbot-typical slews,
   or the detector should be deleted and honestly labelled telemetry-only.

3. **`TRUST_PROXY=1 PROXY_HOPS=2` is a single point of IP-spoofing failure for
   every rate limit.** The public path (§25) runs the Node server behind
   Cloudflare → Worker → VPC → named tunnel. Abuse limits (connection-per-
   address, per-address strikes, bans in `gateway.js`) key on the client IP
   derived from forwarded headers. With hops=2 hardcoded in the launch
   environment, any topology change — a hop added, a hop bypassed, a direct
   tunnel connection — silently shifts which header is trusted, and an
   attacker who can inject `X-Forwarded-For` gets a fresh identity per
   request. The Worker overwrites XFF with `CF-Connecting-IP` on the VPC
   path (per the hosting notes), which is correct *on that path only*.
   *Player sees:* nothing, until a griefing campaign that rate limits should
   have stopped drains the 12 slots of every room (§11.7: no team cap).
   *Fix:* fail closed — if the forwarded chain length doesn't match the
   expected hops, refuse to trust it and key limits on the socket peer.

4. **Chat, names and lobby text reach other players' DOMs; the sanitisation
   boundary is the client's problem.** `NAME_MAX`, `CHAT_MAX` exist in
   `shared/constants.js` (imported by `protocol.js:15`), and the fake-DOM
   test layer (§4.10) means the suite cannot prove the real DOM path is safe.
   Every user string (callsign, chat, context pings) is rendered by code
   written by the same author that wrote the fakes. A single `innerHTML`
   assignment fed by a name is a stored-XSS that fires in every lobby screen.
   This audit did not find a confirmed sink (that requires the §19 string
   census joined to DOM sinks), but the structural risk is named here so it
   is not discovered by a player: *server-side*, names and chat should be
   length-capped, control-char stripped, and angle-bracketed values rejected
   — defence in depth that costs nothing — and the client should have a lint
   rule banning `innerHTML` with non-constant strings. Neither was evidenced
   in the tree sampled for this section.

### Major

5. **HSTS is conditional on proxy trust, so the "always HTTPS" promise has a
   config-shaped hole.** `server/static.js:398`: HSTS is set only when
   `secureRequest(req, proxyTrust)` is true. On any deploy where the proxy
   flag is wrong (finding 3's family), the site serves over HTTPS (via the
   tunnel/Worker) *without* HSTS, and a first-visit downgrade or
   SSL-strip on a hostile network has no defence. The header set is otherwise
   real work (CSP at `:397`, `nosniff` on JSON at `accounts/http.js:41`).
   *Fix:* set HSTS unconditionally on the public host; it is free.

6. **No `X-Frame-Options` was found in `server/`; framing policy therefore
   rests entirely on CSP `frame-ancestors` (unverified here).** The game
   *wants* to be framed (CrazyGames/Poki iframes, §13) but presumably not by
   arbitrary sites. If `PAGE_CSP` (static.js:397) omits `frame-ancestors`,
   any site can iframe UNKNEEL, overlay it, and run the portal-fullscreen
   confusion of §13.1 at scale — or worse, clickjack the Buy panel (§10.11)
   and Buy Me a Coffee flow. *Verify `PAGE_CSP`'s value; the grep proves the
   header is set, not what it says.*

7. **Session handling is good (epoch-based) but guest accounts are a soft
   underbelly.** `profiles.session_epoch` (`migrations.js:33`) supports
   global logout; `GUEST_MERGE_CAP = 3` and `GUEST_PRUNE_DAYS = 7`
   (`accounts/index.js:64-66`) bound guest-merge abuse and prune stale
   guests. But a guest identity is only as strong as its cookie/token, and
   `ACCOUNT_WRITES = [6, 3000]` (`index.js:58`) — writes throttled 6 per
   3000 ms — is a *throughput* limit, not an *authenticity* one. If guest
   binding is token-in-storage, any XSS (finding 4) or shared-machine
   browser steals the guest's progression; if it is IP-based anywhere in
   the chain, finding 3 applies. The schema cannot tell us; the auth code
   must be read with that question first. *Marked as a must-verify, not a
   confirmed hole.*

8. **Referrals and grants are the monetisation-shaped attack surface, and
   they are well-built — which is exactly why they need the same scrutiny as
   payments.** `referrals` (invitee PK, inviter index, `qualified_at`),
   `grants` with `UNIQUE(source, ref)`, `webhook_events` with
   `(provider, event_id)` PK, `pending_support` with unique `ref`
   (`migrations.js:58-87`) — dedupe is clearly designed in. The residual
   risks: referral farming (create guests, play shared matches, qualify —
   `qualified_at` logic is rules code, not schema), webhook signature
   verification for Buy Me a Coffee (`BMC_WEBHOOK_SECRET` is owner-config
   per AGENTS.md, not yet set — so today the webhook path is either off or
   trusting), and `pending_support` email-keyed grants racing the real
   payment. *Fix:* when the secret is set, add a test that a forged webhook
   with a valid ref but bad signature grants nothing.

9. **The Workers port is a second server with a different security posture,
   and nothing reconciles them.** §11.4: `conn.rtt === 0` forever, heartbeat
   never called, 16.67 ms interval tick. §4.11: abuse constants copy-pasted
   (`HELLO_TIMEOUT_MS`, `MAX_CONNECTIONS`, `MAX_PER_ADDRESS`, ...) with
   `// gateway default` comments, two of them (`ABUSE_REFUSE_MS`,
   `CONNECTS_PER_ADDRESS`) *exported* by `gateway.js:26,31` and not imported.
   A security limit that exists in two places will, eventually, exist in only
   one. The Durable Objects host also changes the DoS maths (§25): the
   free-plan request budget is a hard wall an attacker can exhaust on
   purpose by joining rooms, and the Node host's per-IP limits don't apply.
   *Attack:* low-cost room churn burns the owner's daily DO request budget
   and takes the public game down without touching the server.

10. **`npm audit` was not part of the visible gate.** Runtime deps are two
    packages, which is genuinely good. But `playwright-core` (devDep) pulls
    a browser-automation tree, and no audit script exists in `package.json`
    (scripts are dev/build/start/play/test/public/backup only — read this
    session). A supply-chain regression in Vite/esbuild would ship silently.
    *Fix:* `npm audit --audit-level=high` in CI; it costs a minute.

11. **Error messages are a fingerprinting and oracle surface.**
    `joinError` distinguishes barred / finished / guided-first-match /
    room-full / id-exhausted with distinct messages (`server/room.js`), and
    `fail()` vs `notAllowed()` (§4.16) are two error shapes for the same
    `{code, message}`. Distinct errors let an attacker enumerate room
    states (full? finished? new-player-guided?) without joining. Low
    severity individually; listed because §19 will show the same strings are
    player-facing copy, and copy written for players is copy written for
    attackers.

12. **Static hosting serves dotfile-adjacent risk by configuration, not by
    construction.** `server/static.js` sets immutable caching for
    `/assets/` (`:462`), revalidation elsewhere (`:306`), `no-store` on
    API-ish paths (`:161`). Nothing in the greps shows an explicit deny for
    `/.env`, `/data/`, `/.git/` — safety depends on the document root being
    `dist/` and nothing else. AGENTS.md's own rule ("never commit `.env`")
    is a *process* control. One `root` misconfiguration or one symlink in
    `dist/` and the owner's Cloudflare credentials (in `.env`, per AGENTS.md)
    are a GET request away. *Fix:* explicit deny-list test in
    `tests/server-static*` asserting 404 for `/.env`, `/data/accounts.db`,
    `/.git/config` — and note §2 already flags the static suite's flaky
    byte-range tests, so this file needs the attention anyway.

### Minor (compounding)

13. **`email` is stored plaintext and indexed** (`migrations.js:15,43`).
    Necessary for Google sign-in display, but it means the SQLite file is a
    PII database with (per §16) no documented backup encryption or retention
    DELETE path. The `profiles_email` index also means any future
    "find my account by email" feature is an enumeration oracle unless
    rate-limited from day one.

14. **`held_xp`** (`migrations.js:20`) — XP held (unbanked) is a server-side
    ledger concept the client must never echo back as authority. §16 covers
    the progression logic; noted here because any future "sync my XP"
    endpoint that accepts a client value breaks the authoritative rule
    (AGENTS.md rule 3) in the economy's most sensitive column.

15. **The quick-tunnel fallback era left operational habits behind.** The
    abandoned fallbacks (localhost.run, Serveo, pinggy) exposed the dev
    server through third-party relays. Any of those still scripted in
    `tools/` is a standing invitation to re-expose the accounts path.
    §25 inventories tools; this finding is the security half: audit
    `tools/*.mjs` for public-exposure scripts and delete them.

16. **Asset names are guessable** (`/audio/shot-kr7-1.mp3`), which is fine
    for public art but means *no* private file may ever live under
    `client/public`. The `data/` directory is outside it today; the rule
    should be a test, not a hope.

*Audit gaps (honest): source review only — no live penetration test, no
fuzzing of `decode()`/`readCmd()`, no OAuth flow executed, no `npm audit`
run this session (finding 10). CSP's actual value, guest-token mechanism,
and DOM-sink census are marked must-verify above rather than asserted.
Findings 1–3 are confirmed in code; 4 and 7 are structural risks, stated as
such.*

---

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

---

## 17. Performance: CPU, GPU, memory and load

Budgets are rule 4 of AGENTS.md and CONTRACT 9.x. Measured: `dist/` is
**1,444 files, 52,090,106 bytes**; the two largest files are map backdrop
videos (`railyard.mp4` 8,014,420 B, `drydock.mp4` 7,741,889 B); three.js
chunk 657,759 B (gzip 187.64 KB, §6). §6 measured server tick p99 10.027 ms
/ max 69.32 ms in an 11-bot match, boot gap 1,029 ms, match-load gap
933 ms, `npm test` 12m28s, build 8.33 s with 4 ineffective-dynamic-import
warnings. This section is the mechanism underneath those numbers.

### Blocker

1. **First load is 52 MB of files, and the budget test counts the wrong
   thing.** §2.12 already established that `tests/build-size.test.js`
   budgets by *enumerating what the entry names* (static + import()
   closure) rather than measuring a cold load. The dist census makes the
   consequence concrete: 1,444 files including 1,040 audio files (§14 —
   every cue in two formats), two 8 MB mp4s, per-map mesh/geo/colour/
   normal/light blobs (e.g. `world-sandhaven-mesh` 938,412 B gzbin,
   `cordon-color0` 670,884 B webp), music (6 ogg, up to 473,695 B).
   A first-time player on a portal connection downloads code, both audio
   formats for every cue they trigger, and video backdrop — before the
   "first load vs total" budget distinction means anything to them,
   because the *total* is what a slow connection actually waits for
   across the first match.

2. **The 69 ms server tick (§6.6) is a symptom with a structural cause:
   nothing budgets server work per tick.** 60 Hz sim, 12 players, 11 bots
   pathfinding over grids of 1,200–1,800 solids (§23). The bot nav cache
   is process-wide and its stuck penalties persist (§12.5), so a warm
   server accumulates penalties that lengthen routes over time — the
   69 ms spike is not an outlier, it is the tail of a distribution the
   3-minute `server-perf` test (§2.15, thresholds set below stated
   targets) was never wired to fail on. There is no per-tick CPU budget
   in the server; there is a hope.

3. **Shadows are off on the preset that defines the hardware floor
   (§7.2/§7.3), which makes the floor *look* broken rather than merely
   cheap.** `renderer.shadowMap.enabled = presetName !== 'low'`
   (`render/index.js:366`). The HD 4000 player — the stated baseline —
   gets no dynamic shadows at all, and no blob/contact fallback (§7.3),
   so characters float. Performance-wise this is the correct call;
   presentation-wise it means the baseline experience is the one
   screenshots and portal reviewers judge (§7 post chain then spends
   passes on FXAA-lite shimmer). The budget was met by deleting the
   feature the budget existed to afford.

### Major

4. **Draw-call and triangle budgets (CONTRACT 9.x) are asserted
   nowhere.** §2.14: `bench-gpu` prints numbers and exits 0. What can be
   counted from data: Sandhaven has 1,844 solids / 358 props / 444
   decals (§23); Cordon 612 props on 92×72 m; Drydock 347 props. If props
   instance well this is survivable; the point is *nobody knows*, because
   the one tool that could say so is advisory. A game whose Rule 4 is
   "must run at low on an Intel HD 4000" has no automated answer to
   "how many draw calls does Drydock make at low" — the single most
   important performance number in the project is unmeasured by design.

5. **CSS is 17,286 lines across 45 files shipped to every player**
   (§18 census). Stylesheets block first paint; 45 files at ~380 lines
   average (gentle.css 1,390, loadout.css 1,389, shell.css 777…) are
   parsed and style-matched on every HUD frame that changes a class.
   The HUD rule (no per-frame layout thrash, transform/opacity only) is
   stated in AGENTS.md rule 4 and, per §18's census, `backdrop-filter`
   appears 14 times in `client/src/ui` — some of those are on panels
   updated per frame, which the rule explicitly forbids. Performance
   budgets that exist as prose in AGENTS.md and nowhere in a test.

6. **The boot and match-load seams each freeze for ~1 second (§6.7:
   boot worst gap 1,029 ms at 1,383 ms; match-load 933 ms), and key art
   reports `width: 0` while loading.** On the measurement machine that
   is a hitch; on the HD 4000 floor it is the difference between
   "loading…" and "crashed." The firstmin tool measures it and exits 0
   regardless (§2.19) — the number exists, the gate doesn't.

7. **Audio decode load is doubled by the format duplication (§14.1)**
   and never budgeted: 520 cues × 2 formats on disk, decoded on demand
   into a graph whose `sampleFiles.js` table alone is 46 KB of JS parsed
   at boot. First-shot-of-match hitches (decode + graph node creation +
   shader compile for the gun, §7/§8) all land in the same frame — the
   933 ms match-load gap.

8. **31 MB of the 52 MB build is not code at all.** Audio 8.77 MB +
   music ~1.9 MB + the two mp4s 15.7 MB + per-map blobs. The JS proper
   (three 657 KB chunk + game chunks) is a minority of what a cold
   client pulls. Any "load speed" work that optimises JS while shipping
   16 MB of backdrop video is optimising the small end of the problem,
   and §25 shows the precompress pass (brotli+gzip siblings for
   everything) multiplies build output and inverts the problem at
   deploy time instead.

9. **Test suite wall-clock (12m28s at concurrency 2, 3,601 `test()`
   calls — §22 census) is itself a performance liability:** at ~20 min
   in CI it gates every push behind a coffee break, which is how
   "run the full suite once before done" becomes aspirational. The
   suite's own cost is dominated by the browser-launching tools (§2)
   — performance debt in the *verification* layer, compounding §2's
   honesty findings.

### Minor (compounding)

10. **`--test-concurrency=2` is hardcoded in the `test` script**
    (`package.json`), so a 16-core dev box runs the suite at 2-wide —
    the 12 minutes is partly policy, not physics.

11. **Four ineffective dynamic imports (§6.8)** pull lazily-intended
    chunks into earlier loads: `frag.js` (via `flash.js`/`smoke.js`),
    `mooring_bollard.js` (via `ammo_crate.js`), `fence_chainlink.js`
    (via `hesco.js`), `hesco.js` (via `hesco_row.js`). Each is a
    first-load cost the size budget believes was deferred.

12. **The three.js chunk (657,759 B) is 2.4× the entire game-code delta
    it enables** and is accepted without a bundle audit (§25): no
    `ANALYZE`, no per-module budget. On the floor GPU the download is
    parse+compile of a quarter-megabyte of library before a frame.

13. **Nav-grid penalties accrete in a process-global cache (§12.5)** —
    a slow leak of pathfinding quality across the server's lifetime,
    paid in route length (CPU) forever after one bad match.

14. **No heap-growth test exists for match-after-match.** §24 details
    absent disposal symmetry; the performance face of it is that a
    1,444-file build served by a long-lived local server (§25) with
    geometries/materials retained per map handle (`world/index.js`
    owned-set disposal at `:213-222` is the *good* example — most
    subsystems have no equivalent enumeration) will degrade over a
    session in ways no tool measures.

*Audit gaps (honest): no live GPU profiling (headless software rendering
is correctness-only per AGENTS.md); frame-cost figures are §6's executed
measurements plus static counts. Draw-call claims are framed as "unmeasured
by the project," which is itself the finding, not a measurement of mine.*

---

---

## 18. CSS, tokens and the visual system

Census measured this audit: **45 CSS files, 17,286 lines** under
`client/src/ui` (full table in Appendix C). Design law (AGENTS.md +
CONTRACT 10.2): Archivo system, condensed-600 capitals for titles/labels,
sentences at normal width, **four sizes a screen**, small tracked caps,
hairlines, accent chevron, no glass panels, no `backdrop-filter`, no
filled CTA slabs. §1 covered the player-visible wreckage (clipped
Controls, 36 px touch targets). This section audits the stylesheet layer
itself against its own stated law.

### Blocker

1. **`backdrop-filter` appears 14 times in `client/src/ui` — the rule says
   never on anything updated every frame, and panels are per-frame.**
   Counted by grep this session. AGENTS.md rule 4: "no backdrop-filter on
   anything updated every frame." 14 occurrences in a codebase whose HUD
   and shell update constantly means either the rule is violated in
   shipping code or nobody can tell which of the 14 are safe — there is
   no test, lint or comment distinguishing them. On the HD 4000 floor,
   backdrop-filter is one of the most expensive compositing operations in
   CSS; each occurrence on a live panel is a direct tax on the baseline
   frame budget (§17).

2. **The type scale is honoured in the breach: 8 distinct `font-size`
   values where CONTRACT 10.2 mandates four.** Census: `--bl-size-label`
   ×230, `--bl-size-text` ×57, `--bl-size-item` ×52, `--bl-size-title`
   ×17, then `--bl-size-hud-m` ×15 and `--bl-size-hud-l` ×9 (two sizes
   that exist only for the HUD — i.e. four *screen* sizes plus a parallel
   HUD scale), one literal `16px`, one `inherit`. The HUD having its own
   scale is defensible; having it *undocumented in the token contract*
   means "four sizes a screen" is enforced by a test that pins token
   *definitions* (§2) while usage drifts. 230 label-size declarations is
   not a scale, it is a monoculture with exceptions.

3. **`z-index: -1` appears 10 times; `9999` once.** Negative z-index on
   shell/HUD elements puts content behind stacking contexts the author
   didn't intend (the classic "invisible button" bug), and a literal
   9999 is a magic number in a system that otherwise uses tokens. There
   is no z-index scale in the token set — 13 distinct values measured,
   from -1 to 9999, assigned per-file by whoever wrote the panel. Dialog,
   toast, modal and killcam layering is therefore negotiated by
   specificity warfare between 45 files (§18.6), and §1's clipped/
   overlapping findings (controls cuts 42 elements) are what losing
   looks like.

### Major

4. **79 distinct hex colours in UI CSS, against a token system that
   should own colour.** Top: `#000` ×28, `#c9a66b` (the brass accent)
   ×22, `#cf8f84` ×11, `#0b0c0d` ×10, `#9fb6cc` ×6, `#fff` ×5. A token
   system means `--bl-accent` once; 79 literals means the palette is
   re-decided per file. `#c9a66b` at ×22 is a de-facto token that was
   never promoted — changing the accent is a 22-edit grep-and-pray across
   strata files (§4.12). Contrast was not computed per-pair in this
   audit (gap noted below); the structural finding — colour lives in
   files, not tokens — stands regardless of ratios.

5. **`!important` ×18.** In a 45-file cascade with strata layers
   (`shell.css` + `panels.css` + `brand.css` + `v3.css` + `gentle.css`
   all imported together, `shell/index.js:6-42`), `!important` is how
   later strata win arguments with earlier ones. 18 is not catastrophic;
   it is the visible tip of a cascade nobody fully models, and each one
   is a place where the *next* layer must escalate further.

6. **Five stylesheet generations are imported simultaneously.**
   `shell/index.js:6-42` pulls base styles plus `v3`, `gentle` (1,390
   lines alone), `shell`, `panels`, `brand`. §4.12 named the test-side
   strata (`uishell-polish-1/3/4/5`, `-v3`, `-v4`); this is the CSS side
   of the same archaeology. Cascade order is load order is file-list
   order in one JS file — the entire visual hierarchy of the game is
   determined by an import list, and deleting any layer breaks pin-tests
   (§4.3) before it breaks pixels, which is why none has been deleted.

7. **No `@media (prefers-reduced-motion)` handling was found in the
   sampled census.** The UI animates panels, cross-fades screens and
   runs score tickers (§1); a player with vestibular sensitivity gets
   the full motion vocabulary with no opt-out the OS can signal. For a
   portal-distributed game this is an accessibility-review item on
   CrazyGames/Poki QA checklists, and the CSS to support it is one
   media query that does not exist.

8. **Focus visibility is inconsistent by construction.** §1.14-15
   established touch targets at 30–36 px against a 44 px platform
   guidance; the stylesheet side is that focus outlines are per-component
   (some components reset them, some don't) with no global
   `:focus-visible` token rule in evidence. Keyboard-only players (the
   desktop default!) navigate menus whose focus indication depends on
   which generation of CSS authored the panel.

9. **Fixed-height containers with `overflow:hidden` are the clipping
   mechanism of §1 — and they are a pattern, not an accident.** §1.1
   measured 42 clipped elements in Controls at desktop size. The CSS
   census shows the shell is built from fixed-height rows and panels
   (`hudBoard.css` 319 lines, `lobby.css` 864, `postmatch.css` 733…)
   where content taller than the box is cut, not scrolled. A design
   system whose failure mode is *silently amputating its own controls*
   (including, per §1, the controls for the controls) has the failure
   backwards: overflow should scroll or grow; only decorative layers
   should clip.

### Minor (compounding)

10. **Layout-affecting transitions: measured zero (good) — and unverified
    dynamically.** Grep found no `transition: width|height|margin…`.
    Credit where due: the transform/opacity law is followed in the
    literal sense. But with 45 files and no runtime check, one
    `transition: all` anywhere reintroduces it; §1's ux-audit is the
    only detector and it filters out layout findings by default (§6.4).

11. **`-webkit-` prefixed properties and JS-driven class soup** were not
    counted separately; the 1,822 `?.` / 993 `ctx.` client (§4.9) means
    panel visibility is toggled by class from JS across strata, so CSS
    readability requires simulating the shell's state machine mentally.

12. **The HUD CSS alone is 20 files / ~6,700 lines** (`client/src/ui/hud/*`)
    for a heads-up display that shows health, ammo, compass and a
    killfeed. `hud.css` (811) + `hudStatus.css` (646) + `hudPanels.css`
    (560) is 2,017 lines before the vignette pieces. On the floor
    hardware this is style-recalc surface area on every state change,
    bought with no visual richness §1 didn't already criticise.

13. **`fonts.css` is 52 lines loading Archivo — and §13.11 found
    `Barlow Condensed` credited in Licences but never loaded.** Font
    loading is FOIT/FOUT territory with no `font-display` discipline
    evidenced in the sampled file; a slow portal connection flashes
    fallback type in a game whose identity *is* its type system
    (CONTRACT 10.2).

14. **Colour tokens vs literals split is ~79 hex literals against
    `--bl-size-*` token discipline for sizes.** The team tokenised type
    and not colour, which suggests tokens were added when a test pinned
    them (§2), not when the design needed them.

*Audit gaps (honest): contrast ratios were not computed this session
(no rendering); dead-selector analysis (rules matching nothing) was not
run — 45 files surely contain some, unproven here. `backdrop-filter`
sites were counted, not individually classified per-frame vs static —
finding 1 is worded accordingly ("either violated or indistinguishable").*

---

---

## 19. Copy, naming and every string the player reads

Method: the player-visible string inventory is generated into
**Appendix D** (extracted from `client/src` UI/HUD/shell modules and
`client/index.html` by script — counts in the appendix header). This
section audits the copy itself: tone, terminology collisions, and —
highest value — every tooltip/help string checked against the code it
describes. §1 (tone, error messages) and §13.3 (stale index.html meta)
are not repeated; cross-references mark where they meet true.

### Blocker

1. **The frag-grenade tooltip describes the opposite of the implemented
   input (§8.1, verified).** `shared/weapons.js:840`:
   *"Hold to cook, release to throw. 3.2 second fuse."*
   `shared/sim/weaponSim.js:132-147` (`EQUIP_PHASE.COOK`): holding LETHAL
   does not cook; **releasing** LETHAL starts cooking in hand; a **second
   press** throws; no cancel path exists. A player who follows the game's
   own instructions detonates the grenade at eye height. This is the
   single most harmful string in the game, and it is in shared data —
   every surface that renders the tooltip (loadout, buy board, HUD hint,
   §10.11's stat-less panel) repeats the lie with full authority.

2. **Currency is named three ways in one panel (§13.6, verified
   locations).** `panelVending.js`: `$ ${scrap}` formatted at `:154,159`
   against the economy's own name "Scrap" (`:188`) and an error string
   "Not enough scrap." (`:20`). The slow banks of §16 use *credits*
   (`economy.js`); the vending panel uses dollars; the word "scrap"
   appears in the same file as both currency and error. A player cannot
   tell whether `$` and Scrap are one balance or two — because in the
   text, they aren't clearly either. Currency confusion is the fastest
   way to make a shop feel rigged.

3. **`index.html` advertises a smaller, older game (§13.3, verified).**
   `client/index.html:35,54,70,325-326`: "Team Deathmatch and
   Free-For-All", "Drydock and Sandhaven", "desktop browser", "keyboard
   and mouse" — against 4 competitive modes (+Graveyard), 9 maps, and
   touch/gamepad support that cost real engineering (§10). Search
   engines, portal reviewers and link-shares all read this copy. The
   game's public description is a launch it outgrew two redesigns ago.

### Major

4. **"Buy", "loadout", "arsenal" and "kit" are four names for overlapping
   screens.** `kitPanelFor()` (`economy.js:90-92`) returns `'buy'` in
   Demolition and `'loadout'` elsewhere; the same key opens differently-
   named panels by mode; §10.9's weapon HUD prompts gamepad players with
   keyboard `[L]`; §10.11's buy panel header hardcodes *"Click any card
   to buy or swap."* — a mouse instruction on a panel touch and gamepad
   players also open. The player vocabulary for "change my guns" was
   never settled, so help text, hints and panel titles each coined their
   own.

5. **Mode names vs mode ids vs mode descriptions disagree.** Wire ids
   `tdm/ffa/bomb/sitehold` (PROTOCOL 30) surface in strings as Classic,
   Deathmatch, Demolition, Stronghold — with rules blurbs in the
   catalogue that §3 showed are zone-rectangle simplifications.
   `HOME_MODES` picks the default silently (§3.1 Graveyard). §19's
   census (Appendix D) is where a player even *can* learn what
   Stronghold's rotation means; the answer, per §3.5, is a 50×36 m
   rectangle the copy calls a "hill."

6. **Error strings leak server taxonomy as player prose.** "The server
   refused that request" (§1), "Rooms need a server." stuck after
   reconnect (§13.9), "Stale request — try again" (§1): three failure
   classes (policy refusal, missing server, race) rendered as one fog.
   None tells the player the next action that would succeed — rejoin,
   wait, refresh, sign in — because the strings were written from the
   server's error code outward (§15.11), not from the player's seat
   inward.

7. **Help text teaches a movement vocabulary the bots don't have and
   the HUD contradicts.** Controls (§1.1, clipped at 42 elements) is the
   only place lean/slide/tac-sprint are explained; §3.13 bots never use
   them; §10.7 gamepad players get no aim-assist teaching; §10.3 touch
   players get no Buy button at all — so touch help text, if it mentions
   buying, teaches an impossibility. The Settings→Controls path is a
   level inside the Settings panel (§1, ux-audit fix), meaning the help
   is filed under its own solution's settings.

8. **Map blurbs promise set-pieces the geometry doesn't keep.**
   Catalogue (`shared/maps/index.js:19-28`): Drydock "long quay sight
   line" (true, §3.19, and itself a problem), Graveyard "Survive the
   night together." — the *entire* blurb for the mode §3.15 calls solo-
   brutal by construction ("together" with the bots banned). Beacon
   Point gets a full sentence; Graveyard gets a slogan. Cordon's blurb
   sells a "shuttered alley" (§3.14: bots use it 4% of the time).
   Blurbs were written as aspiration and never reconciled with the
   audits in §3/§23 — they are the game's storefront copy, reviewed by
   nobody.

9. **Weapon flavour is one adjective deep.** Eleven weapons (§8) with
   display names (kr7, warden, vesper, hammer, longbow, meridian,
   bulwark, p9, mantis, judge, cinder) that evoke nothing mechanical —
   a player cannot infer from "Judge" (shotgun) vs "Hammer" (shotgun)
   vs "Cinder" anything about role, and §10.11 confirms the buy panel
   shows no stats to compensate. The names are guitar-pedal nouns; the
   numbers that would make them meaningful exist in `weapons.js` and
   reach the player nowhere.

10. **The vending panel is the game's only humour and it isn't funny.**
    `panelVending.js:65`: "A random gun, free of charge today only in
    dreams." (§13.6) — a joke whose punchline is that the button doesn't
    work as described, in the one panel where a confused player most
    needs plain instructions. AI-slop copy is recognisable precisely
    here: grammatically fine, tonally random, semantically empty.

11. **Killcam defaults to keyboard labels on every device (§10.14):**
    hardcoded `'Space'` / `'L'` fallbacks (`ui/hud/killcam.js:53,56`).
    Touch players (who additionally cannot skip regular killcams,
    §10.6) are told to press keys they do not have, to skip a cam they
    cannot skip. Three findings in one string.

12. **Announcer-adjacent HUD text substitutes icons for words that
    screen-reader and colour-blind players need.** §1 measured tap
    targets; the copy face of it: state is conveyed by colour (team
    palettes §9.5 — themselves inverted between soldier paths) and by
    30 px close buttons with no text alternative in the sampled strings.

### Minor (compounding)

13. **"Warden" is both a weapon and a title (§16.17)** — namespace
    collision in strings the census makes searchable but the design
    never disambiguated.

14. **Numbers are formatted ad-hoc**: `$ ${scrap}` (finding 2), XP with
    no thousands separators in sampled strings, timers as raw seconds
    in one place and `m:ss` in another (killcam/HUD paths sampled in
    §1/§10). Small, everywhere, and exactly what a strings table would
    have prevented.

15. **Licences page credits a font that is never loaded (§13.11)**
    — copy debt as a literal false statement in the credits.

16. **Empty states and first-run hints compete with the guided-match
    machinery** (§3.2: newcomers forced to `tdm`): the first-match
    experience is *designed* (server-side) and *undocumented*
    (client-side strings), so the tutorial is a silent override.

*Audit gaps (honest): Appendix D is script-extracted strings, not a
hand-read census of every literal — template literals with interpolation
are captured imperfectly and server-built strings (kick reasons from
`room.js`) are sampled, not exhaustive. Tooltip-vs-code checks were
done for the lethal/grenade class (§8) and the currency class; a full
claim-by-claim verification of all ~2,000 strings against mechanics is
§26 work, stated there as such.*

---

---

## 20. Wire protocol and netcode

Read: `shared/protocol.js` header + type tables (`:1-11`, `:39-105`),
quantisation (`:107-112`), `decode()` (`:134-170`), and `shared/wire.js`
via its imports. PROTOCOL is 30 (AGENTS.md current state). Transport: one
WebSocket, reliable ordered; cold messages JSON objects `{"t": …}`, hot
messages numeric-first arrays, snapshot a **binary delta frame** against
the newest frame the recipient acked via its input (`:7-9`). Hot types
exist *only* in hot form — an object frame naming one is malformed and
rejected (`:11-12,105,168`).

### The census (counted, not sampled)

| Class | Count | Members |
|---|---:|---|
| C2S cold | 25 | hello, createRoom, joinRoom, quickPlay, leaveRoom, setTeam, setLoadout, buy, updateSettings, startMatch, kick, chat, loaded, equip, saveLoadout, setReady, playAgain, backToRoom, holdRespawn, contextPing, voice, vendingBuy (+ input/ping hot-only) |
| S2C cold | 25 | welcome, roomState, matchStart, matchEnd, chat, error, kicked, profile, progress, challenge, idleWarning, spawnSwap, economy, bombdrop/bombpickup/bombplant/bombplanted/bombdefuse/bombdefused/bombexplode (7), contextPing, voice, vendingResult (+ snapshot/pong hot-only) |
| HOT | 4 | INPUT=1, PING=2, SNAPSHOT=3, PONG=4 (`:103`) |
| Portals accepted in hello | 1 | `HELLO_PORTALS = ['crazygames']` (`:71`) |

Quantisation: positions to centimetres (`qPos = round(v*100)`, `:108` —
±5 mm error), angles to milliradians (`:110` — ±0.0005 rad ≈ 0.03°).
Entity wire indices for weapons/equipment (`weaponIndex`,
`heldWeaponWireIndex`, `:22`), knife at `WEAPON_IDS.length` (`weapons.js:
1010`).

### Blocker

1. **`cmd.rt` is trusted (§11.2/§15.1) — this section adds the protocol
   fact: nothing in the *hot input frame itself* binds `rt` to anything
   the server measured.** `decodeInput` accepts the client's clock claim;
   the server clamps its *range* (300 ms) but the protocol carries no
   server nonce, no echoed ping token, no monotonic tie to the PING/PONG
   exchange (`HOT.PING/PONG`, `:160-162`, are pure RTT probes the input
   path never consults). The protocol was designed for honesty and
   quantisation, not for adversarial clocks. Fix belongs in `readCmd`/
   server validation: bound `rt` by measured RTT + jitter, as §15 says.

2. **Snapshot deltas are ack-relative, and the ack rides in the client's
   input (`:7-9`): a client that stops acking (or lies about acking)
   forces full-frame rebuilds or delta bases it cannot decode.** The
   design is sound for honest clients (delta vs newest-acked is the right
   baseline) but has no evidenced defence against an ack that references
   a frame the server has already evicted — the reader fallback
   (`createSnapshotReader`, `:143`) covers "no reader" only. Under packet
   loss on the *reliable* transport this mostly self-heals (TCP ordering);
   under a malicious/buggy client it is a per-socket CPU amplifier:
   every snapshot for that socket becomes a full-frame encode. At 12
   sockets that is the 69 ms tick of §17 finding 2 with a name.

### Major

3. **25 C2S types, of which the hot path actually needs two.** The cold
   surface (rooms, teams, loadouts, buy, settings, kick, chat, voice,
   vending…) is JSON object traffic validated by hand per handler. §15's
   trust findings (chat into DOMs, name strings) live here: every cold
   field is a trust-boundary field, and the protocol module's job —
   evidenced at `:134-170` — is framing and hot-type exclusion, not
   schema validation. Validation is therefore per-handler, per-field,
   unaudited as a set. A `validateC2S(type, fields)` table would be the
   protocol's own CONTRACT §4.5 made executable; §2 already notes the
   wire tables are *pinned as text*, which is the same disease.

4. **`decode()` never throws and returns null — including for snapshots
   it cannot decode (`:144`).** Silent-drop is correct transport hygiene
   and §4.25's house style (20 `catch {}` in client/server/shared) at the
   protocol layer: a client whose snapshot reader desyncs drops frames
   forever with no counter, no log line the owner will see, and no
   re-sync request message in the census (there is no `resync` C2S).
   The recovery path is "the delta base eventually ages out" — if it
   does. (§11.6's unbounded queue + tab-background storm is the client
   twin of this finding.)

5. **PING/PONG carry no sequence tying to input.** `HOT.PING` echoes
   `clientTime` (`:160`); the RTT estimate exists, but per finding 1 it
   is not consulted where it matters. The protocol *has* the measurement
   and *doesn't* use it for the one decision (lag-compensation bound)
   that needs it. This is not missing machinery; it is unwired machinery,
   which is worse — it looks defended in a code review.

6. **Voice and contextPing are cold JSON** (`VOICE_KINDS` imported at
   `:18`; contextPing relay §4.5 comment `:61-63,97`). Voice signalling
   over the game socket shares fate with chat floods: there is no
   evidenced per-type rate budget in the protocol layer, so a chat/voice
   flood competes at the JSON layer with `buy`/`kick` — the game's money
   and moderation messages share a queue with emote spam. §15's DoS
   surface, at protocol level.

7. **`HELLO_PORTALS` lists CrazyGames only (§15.9)** — Poki traffic is
   unattributable, and any *future* portal string is a code change to a
   frozen export. The funnel the owner reads (`tools/stats.mjs`, §16.6)
   undercounts the second launch channel to zero, permanently, by
   construction.

8. **Binary snapshot is the only binary message; everything else is
   JSON text (`:4`).** A 12-player room-state broadcast (`roomState`,
   lobby roster, progress) is JSON per recipient per change. At match
   start that's 12 serialisations of the same roster; the protocol has
   no broadcast-serialise-once discipline evidenced in the module —
   `encode()` (`:120-122`) is per-call `JSON.stringify` of a fresh
   object, allocation per recipient per message. §17 finding 8's churn,
   at the exact moment (match start) the tick can least afford it.

9. **No message-size or field-count ceiling is evidenced in `decode()`**
   (`:149-169`): `JSON.parse` of an unbounded text frame, then shape
   checks. `ws` has its own limits server-side, but the protocol module
   itself — the layer both hosts share, including the Workers port whose
   limits differ (§15.9) — imposes none that this audit could find. The
   two hosts' effective ceilings therefore differ by transport default,
   not by decision.

### Minor (compounding)

10. **Comments carry the spec**: `:4-12` is a better protocol description
    than CONTRACT §4.5's pinned tables in one respect — it says *why*.
    But comments are §4.13's rotting asset: the day the delta strategy
    changes, `:7-9` lies with confidence. The pin test (§2) will catch
    the table drift and miss the prose drift, because prose is unpinned
    by design.

11. **`SNAPSHOT` as an array code returns null (`:163-165`)** — correct
    (binary only), but the error is the same null as every other malform.
    Debugability of "client sent snapshot as JSON" vs "client sent
    garbage" is zero; §4.25 again.

12. **Bomb events are seven discrete S2C types (`:90-96`)** for one state
    machine — the type-level echo of §3.23 (three modes sharing 90% code,
    here one feature spread over seven wire names). A client that misses
    `bombplanted` has no snapshot field to fall back on in the sampled
    surface; discrete-event fragility for the mode's central object.

13. **`IDLE_WARNING`, `SPAWN_SWAP`, `ECONOMY`, `VENDING_RESULT` are
    single-purpose cold types grafted over time** — the census itself is
    the evidence of accretion (§4.12 at wire level): 50 cold types, one
    hot path. PROTOCOL_VERSION bumps (now 30) are the only discipline.

14. **`qPos` centimetre quantisation for snapshots** means remote-player
    interpolation works from 1 cm-grid positions; at sprint speed
    (7 m/s) that's a 1.4 ms position quantum — fine. Recorded as a pass
    with its number, because §20's job is to state precision, and
    ±5 mm / ±0.03° is honestly sufficient. The waste is elsewhere:
    angles at milliradian resolution for *every* field, including ones
    (yaw of a corpse) nobody can perceive at 0.03°.

*Audit gaps (honest): `decodeInput`/`readCmd` field lists and the snapshot
binary layout were not re-derived line-by-line this audit (CONTRACT §4.5
tables + §2's executed pin findings stand as the reference); bandwidth
per-player-per-second was not recomputed from the binary layout. Findings
are confined to what the module header, type tables and decode path prove.*

---

---

## 21. Bots: perception, aim, pathing and difficulty

Source: `server/bots/skill.js` read in full this audit (tiers at
`:52-76`, weapon roles at `:98-113+`), plus §3.10-14, §11 and §12
findings incorporated by reference. The skill table is **32 parameters ×
3 tiers** with a header claim (`:2-6`): recruit hit-rate 6–12% of shots,
regular 12–22%, veteran 22–35%; "eight regulars in a team deathmatch make
6–14 kills a minute," tuned against `server/bots/dev/harness.js`.

### The tier table, read as a player feels it

| parameter | recruit | regular | veteran |
|---|---:|---:|---:|
| reaction (s) | 0.52 | 0.34 | 0.22 |
| half-FOV | 52° | 58° | 64° |
| viewRange (m) | 60 | 80 | 95 |
| spotRange (m) | 24 | 32 | 42 |
| turnRate (rad/s) | 3.4 | 5.6 | 8.2 |
| aimNoise | 2.5° | 1.1° | 0.54° |
| slop (m) | 0.50 | 0.27 | 0.125 |
| lag (s) | 0.30 | 0.19 | 0.12 |
| pursuit | 0.35 | 0.70 | 0.90 |
| trigger (radii) | 2.4 | 1.5 | 1.05 |
| headAim | 0 | 0.08 | 0.22 |
| memory (s) | 4 | 7 | 10 |
| hearing | 0.45 | 0.75 | 0.95 |
| hurtDelay / hurtError | 0.3s / ±30° | 0.12s / ±12° | **0 / 0** |
| nadeSpot | 0.5 | 0.8 | 1.0 |

### Blocker

1. **Veteran bots know where every hit came from, instantly, exactly.**
   `hurtDelay: 0, hurtError: 0` (`skill.js:74`): a veteran shot from
   behind a wall by an unseen player turns to your exact position with
   zero delay and zero angular error (§3.12, confirmed in table). This
   is not difficulty; it is a wallhack with a reaction-time cover story.
   Every other veteran parameter (0.22 s reaction, 8.2 rad/s turn —
   470°/s) compounds it. A human veteran player *feels* this as cheating
   because mechanically it is indistinguishable from cheating.

2. **Recruit perception makes stationary players invisible for seconds.**
   Notice delay scales with distance² to 3.2 s at spot range (`senses.js`
   per §3.12); with `spotRange 24` a recruit facing you at 24 m needs
   >1.3 s of *sustained visibility* before reacting, and §3.12's
   every-3rd-tick sampling for non-focus enemies stretches it further.
   The header's defence — 6–12% hit rate — measures *shots*, not
   *noticeability*. A scoped rifleman standing still at 30 m (past
   recruits' effective spot range, inside their 60 m viewRange) is a
   statue. New players on recruit bots learn that standing still is
   invisibility — the worst possible first lesson, taught by the
   difficulty meant for them.

3. **Bots cannot use the movement vocabulary the game teaches.**
   No lean, no slide, crouch/sprint mutually exclusive, tac-sprint only
   with no target (§3.13, confirmed against `brain.js:426-438` sampling
   in §3). The game sells lean/slide/tac-sprint in its (clipped)
   Controls screen (§1, §19.7) and then fields opponents who fight
   stiff and upright. Difficulty is therefore simulated by *perception
   and aim numbers* (§21 table) because the *behavioural* difficulty
   (using the terrain like a player) was never built. Veteran = better
   numbers, same puppet.

### Major

4. **Aim is a spring + noise model with no recoil literacy.** `aimFreq/
   aimDamp/aimNoise/slop/noiseSpeed/noiseRange/lag/lead/recoilComp`
   (`:16-26`) describe a crosshair that closes, overshoots (`aimDamp <
   1`), and leads by fraction — a believable *tracker*, not a *shooter*.
   There is no burst discipline derived from the weapon's actual recoil
   pattern (roles carry `burst` counts instead, `:90`), no tap-vs-spray
   decision beyond `tapScale`, and `triggerHigh: 1` for recruits means
   they fire while aiming *above* the target by a full radius-plus.
   The 22–35% veteran hit rate in the header is achieved by shrinking
   noise, not by modelling fire discipline — bots that spray like
   veterans spray less because `burstScale 0.9`, not because they
   learned control.

5. **Weapon roles hard-code the meta.** `ROLES` (`:98+`): longbow ideal
   45 m / scoped / hold 0.75; kr7 ideal 18 m; vesper 9 m push 0.7. These
   numbers *are* the game's balance, expressed in a second table that
   §19's invisible-stats problem (§10.11) keeps from players. When a
   weapon is rebalanced in `weapons.js`, the bot role table is a second
   file that must agree — and §4's drift pattern says it won't, silently.
   Bots will fight with last patch's ranges forever after.

6. **Bots path omnisciently to teammates (§3.11 confirmed).**
   `BotMatchApi.players()` returns true positions; targeting is sense-
   gated but errand assignment (revive/defuse/pickup) uses ground truth
   (`errands.js:187-207,242-261` per §3). A bot beelines through walls
   to a downed teammate it never saw. In Demolition this also means
   carrier/defuser errands execute with knowledge no player can have —
   the mode's tension (§3.6–8) leaks away against bots specifically,
   i.e. in the mode's most-played (solo vs bots) form.

7. **Stronghold bots pile on one point (§3.10).** `objectiveGoal`
   returns the exact site centre for every bot; Demolition spreads per-id,
   Stronghold doesn't. Ten bots on a point = permanently contested =
   zero points (§3.10). The hill modes' bot matches are decided by
   whichever humans clear the scrum — a defect visible in the first
   minute of play and, per §2, untested behaviourally.

8. **Navigation quality is a per-map lottery the header understates.**
   §3.14: pre-warm wandering, 3 s no-progress scramble, >6-request route
   failure, and Cordon conceding 4% Shutter Alley usage across 300 bot
   matches. §12.5 adds: stuck penalties persist in the process cache
   forever. The bot *experience* therefore differs by map, by server
   uptime, and by match count — three variables no player-facing setting
   controls and no tool (§4.7's 113 snowflakes) measures as a supported
   metric.

9. **The tuning harness is also the tuning evidence.** `skill.js:2-6`
   cites `server/bots/dev/harness.js` printouts as the basis for every
   number. A harness that prints its own verdicts against the table it
   tunes is circular: it cannot discover that 0.52 s reaction *feels*
   wrong, only that it produces 6–12%. No human-playability criterion
   (time-to-first-death for an average new player, say) exists in
   evidence. The bots are tuned to statistics, then statistics are cited
   as tuning.

10. **Zombie-mode bot policy is a lock, not a design.** Bots banned in
    Graveyard (`protocol.js:1252-1254` per §3.15), wave size fixed
    `6 + 4*wave` with no player-count factor. The bot system's one
    cooperative mode is the one where bots — the game's filling
    technology everywhere else — are forbidden. Solo Graveyard (the
    default creation path) is therefore the hardest version of the
    hardest mode, by policy.

### Minor (compounding)

11. **`getSkill()` falls back to `regular` for any unknown string
    (`:79-81`).** A typo'd difficulty ("veteren") silently becomes a
    regular bot — §4.9's silent-degradation design in one line. The
    server validates difficulties somewhere upstream (§20), but the
    fallback removes the last chance to notice.

12. **Thirty-two parameters is not a difficulty curve; it is a
    32-dimensional space with three points in it.** Every parameter
    changes monotonic recruit→veteran, which reads as care — but it also
    means "make recruit slightly harder" is a 32-edit review with no
    single knob. Difficulty-as-table (§4.5's smarter siblings)_scales
    poorly to a hypothetical fourth tier.

13. **`flinch` (aim jump when hit) exists for all tiers (3.2°/1.8°/0.9°)**
    — bots flinch, players who are scoped (§8.4 cosmetic sway) also
    flinch visually. The symmetry is accidental and untested either way.

14. **ROLES duplicate `weapons.js` ranges as magic numbers** (finding 5)
    including `adsFrom: 99` for hammer (`:102`) encoding "never ADS" as
    a distance — clever, invisible, and one refactor away from a bot
    scoped-in with a shotgun.

*Audit gaps (honest): `senses.js`/`brain.js`/`roam.js` line claims are
incorporated from §3's executed audit, not re-traced this session; the
skill/role tables above are read in full and exact. No bot match was
played or spectated; "feels like" claims are derived from the parameter
values, labelled as derivation.*

---

---

## 22. The test suite, file by file

Census measured this audit by walking `tests/`: **308 files, 100,411
lines, 3,601 `test()` calls**. 77 files use `readFileSync` (234 calls
total); 77 files contain skip/todo markers (219 total). Full per-file
table (lines / test calls / readFileSync / skip markers) is generated as
**Appendix B** — every file is listed there; this section is the
adjudication. §2 already established the class-level findings (pin-tests,
fake-green tools, sim gate off by default); this section names the files
and the patterns per file. Classification key: **B** behaviour (calls real
code, asserts output), **P** pin (asserts source text/literals),
**T** tautology (asserts a constant/helper against itself),
**S** skip-gated (conditionally doesn't run).

### The god-files (largest first)

| lines | test() | file |
|---:|---:|---|
| 3,605 | 131 | `hud-widgets.test.js` |
| 2,401 | 61 | `characters-animator.test.js` |
| 1,986 | 86 | `core-input.test.js` |
| 1,924 | 53 | `sim-movement.test.js` |
| 1,789 | 35 | `sim-weapons.test.js` |
| 1,425 | 65 | `core-app.test.js` |
| 1,367 | 33 | `uishell-home-lobby-v3.test.js` |
| 1,343 | 40 | `viewmodel-choreo.test.js` |
| 1,309 | 31 | `audio-engine.test.js` |
| 1,303 | 31 | `uishell-settings-v3-panels.test.js` |
| 1,242 | 37 | `viewmodel-rig.test.js` |
| 1,239 | 35 | `netplay-camera.test.js` |
| 1,228 | 37 | `engine-render.test.js` |
| 1,047 | 30 | `platform-portal.test.js` |

### Blocker

1. **`hud-widgets.test.js` (3,605 lines, 131 tests) tests the HUD against
   a mock game that reimplements ~30 `ctx.game` getters inline
   (`:60-120`) over a hand-written fake DOM.** §4.10/§4.15 named this
   file; the census adds the arithmetic: the single largest test file in
   a 308-file suite tests the largest client subsystem against *doubles
   of both its DOM and its game*. When fake DOM and real DOM disagree
   the suite is green and the browser is broken (§4.10). 131 tests of
   *assertions about the mock's behaviour* is not coverage; it is a
   second implementation with its own test suite, maintained in
   lockstep by hope.

2. **77 files / 219 skip-or-todo markers — a quarter of the suite's files
   contain tests that may not run.** §2.2 verified the mechanism (the
   `simStatus` probe + `BL_REQUIRE_SIM` opt-in gate; §6 measured
   `BL_REQUIRE_SIM=1 npm test` *failing* on the longbow budget while
   default `npm test` passes). The census adds scale: 219 markers is not
   a handful of known-flaky tests; it is a parallel suite of tests that
   exist only when an env var is set, a platform cooperates
   (SIGTERM-on-Windows skip, §6.9), or a feature probe says the code is
   finished. The default green run therefore certifies a *subset* whose
   membership is not printed anywhere (§2.2: output does not say what
   was skipped or why).

3. **Six `{ todo }` hitbox tests fail by 18.5–21.8 cm and are hidden**
   (§6.2, executed): `characters-hitbox-sync.test.js` down-from-run
   scenarios at 30/60/144 fps exceed the ≤8 cm bound by 2.3–2.7×, marked
   todo so `npm test` exits 0. The player-facing meaning (§9.1, §20.1)
   is that a player who strafes and drops gets shot through a head the
   server placed 20 cm from the rendered one. A todo that *fails* is a
   bug with a label; the label is doing the work the fix should do.

### Major

4. **234 `readFileSync` calls in 77 files — a quarter of all test files
   assert on source text.** §4.3's exemplars (`uishell-warm` pinning a
   private variable name `pauseWarm`; `ux-pause` pinning CSS
   declarations; `world-asset-preload` pinning `vite.config.js` lines;
   `uishell-ux-b` pinning a literal `onclick` string) are representative,
   not extreme. Census consequence: any rename of a local variable in
   those 77 files' subjects breaks the build, while a behaviour change
   that preserves the text passes. The suite defends *spellings* at
   industrial scale.

5. **Test god-files mirror prod god-files 1:1 (§4.15, census-confirmed).**
   `core-input.test.js` 1,986 lines ↔ `createInput` 1,220 lines;
   `engine-render.test.js` 1,228 ↔ `createEngine` 1,129; `hud-widgets`
   3,605 ↔ the HUD factory complex. A failure in a 3,605-line file says
   "the HUD broke" and nothing more localisable; a merge conflict in it
   touches everyone's work. The suite inherited the production
   architecture's worst property: one file per god object.

6. **Strata files defend deleted generations.** The `uishell-*` family
   (45 files) includes `polish-1/3/4/5` (no 2), `-v3` and `-v4` variants
   (§4.12). Each generation's pin-tests (finding 4) make its CSS/JS layer
   undeletable: deleting `v3.css` fails `uishell-*-v3` tests that assert
   `v3.css` *text*. The archaeology is self-preserving — the tests are
   the reason the strata exist, and the strata are the reason the tests
   exist. `gen-critique` appendices list all 45; none can be removed
   without a test-deletion decision nobody has scheduled.

7. **Environment-dependent skips cluster exactly where bugs live.**
   AGENTS.md rule 7 names five flake classes (materials CPU budget,
   weaponmodels build time, server-static byte ranges, slicer env
   budget, sim time-budgets). §6.1 measured the weaponmodels budget
   failing under `BL_REQUIRE_SIM=1` (longbow 3.60 ms vs 2 ms budget) —
   i.e. the budget tests fail *because the machine is loaded*, which is
   the condition production players also face. Skipping under load
   selects for tests that only pass on idle machines: the opposite of
   the floor hardware (HD 4000) the game targets.

8. **`simStatus`'s own test tests the probe (§4.2).**
   `tests/shared-simstatus.test.js:5-17`: asserts the probe returns
   booleans and caches identity. A test whose subject is the test
   harness's skip-mechanism, while the probe it guards can silently
   skip physics suites (§2.2) — the suite spends assertions policing
   its own blinders.

9. **The contract test pins documents against each other, not behaviour
   against reality (§2.4/§4.4).** `shared-contract.test.js:33-37`
   verifies CONTRACT.md's typedef section equals `shared/types.js` —
   1,608 lines of JSDoc mirrored into 10,020 lines of markdown, pinned
   so the copies cannot drift, while §20's wire layout drifted in two
   places the pin *can't* see (§2). The suite's most elaborate pin
   guards the least behavioural artifact in the repo.

10. **Portal tests (1,047 lines, 30 tests) test a platform layer whose
    live behaviour §13 shows is broken** (fullscreen hijack, ad-cooldown
    burn, missing `happytime()`). Tests pass; CrazyGames behaviour is
    wrong. This is finding 1's shape in another subsystem: the test
    doubles the platform, the platform differs from the double.

### Minor (compounding)

11. **Suite runtime 12m28s at concurrency 2 (§6.9)** — 3,601 tests whose
    median value is concentrated in a few hundred behavioural ones; the
    long tail is Chrome launches and file reads. The suite is slow
    *because* it is wide, and wide *because* pin-tests are cheap to add.

12. **Naming by milestone, not behaviour**: `*-v3`, `*-v4`, `polish-*`,
    `ux-b` — file names that require knowing the redesign history to
    interpret, which is §4.12's strata at the filesystem level.

13. **Fake-DOM count is three** (§4.10: `tests/support/v3dom.js` 474
    lines, `ui/hud/dev/fakeDom.js` 260, `ui/shell/dev/fixtures.js` 489)
    plus two mock games — five doubles for a suite whose purpose is to
    avoid shipping bugs to a *real* DOM.

14. **Coverage holes are unlisted anywhere.** No file in the sampled
    tree enumerates "modules with no test" — Appendix B's census is the
    first such list, and it is a critique appendix rather than a suite
    artifact. The known hole (§2.18: Graveyard has no validity/
    reachability test) was found by reading maps, not by a coverage
    report.

*Audit gaps (honest): classification of all 308 files into B/P/T/S was
done by metrics (readFileSync, skip markers, size) plus §2's sampled
reads — a hand classification of every file would take days and is §26
work; Appendix B gives the raw metrics so the owner can reclassify.
No suite execution this audit beyond §6's already-executed runs.*

---

---

## 23. Every map, audited

Computed this audit by building every map in process
(`initMaps({build:true})`, `shared/maps/index.js`) and dumping its
`MapDef` counts. The catalogue (`index.js:18-28`) has **9 maps**:
Drydock, Sandhaven, Railyard, Cordon, Bluestone, Foundry, Beacon Point,
Graveyard, Proving Ground (dev-only). §3 covered systems (mirrors,
sightlines, zones); §12 covered geometry defects. This section is the
per-map dossier, with computed numbers first.

### Computed census

| map | bounds (m) | solids | world solids | props | decals | lights | openings | spawns a/b/ffa | sites |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| drydock | 106×86 | 1,209 | 674 | 347 | 413 | 16 | 43 (20d/23w) | 12/12/26 | 1 |
| sandhaven | 100×82 | 1,844 | 1,444 | 358 | 444 | 16 | 93 (55d/38w) | 10/10/22 | 1 |
| railyard | 104×84 | 1,781 | 1,639 | 123 | 261 | 14 | 43 (41d/2w) | 12/12/19 | 1 |
| cordon | 92×72 | 1,500 | 1,288 | 612 | 186 | 16 | **0** | 10/10/21 | 1 |
| bluestone | 104×80 | 1,269 | 1,177 | 306 | 0 | 12 | 8 (6d/2w) | 10/10/20 | 1 |
| foundry | 100×80 | 513 | 339 | 114 | 0 | 16 | 12 (12d/0w) | 10/10/22 | 1 |
| beacon | 68×60 | 494 | 311 | 144 | 55 | 16 | 11 (6d/5w) | 10/10/18 | 1 |
| graveyard | 64×64 | 88 | 86 | 2 | 0 | 11 | 8 (6d/2w) | 8/10/16 | 1 |
| testrange | 44×32 | 199 | 98 | 67 | 15 | 4 | 8 (2d/6w) | 8/8/16 | 1 |

Every competitive map declares **exactly one Demolition site** (column
last) — §3.6's finding holds on all nine, including the dev map.
`hardpoints`: 3–4 per map; `zones`: 5 (graveyard) to 20 (foundry).

### Blocker

1. **Graveyard is not a map; it is a floor plan.** 88 solids, 86 world
   solids, **2 props, 0 decals, 5 zones** on 64×64 m (§3.16, recomputed —
   numbers unchanged). Its catalogue blurb is one slogan ("Survive the
   night together.", `index.js:26`) against Drydock's full sentence.
   §12.1: the Undertaker boss (2.61 m tall, 1.02 m wide) cannot enter
   any of its 2.6 m-head doors. §12.2: an 84 m² crouch-only crawlspace
   traps zombies. §12.3: two of its eleven lights are entombed inside
   solid pillars. It is the only map with no validity/reachability test
   (§2.18). A mode (§3.15) that is undiscoverable (§3.1), unscaled,
   boss-locked and prop-free is not a mode with problems; it is an
   unfinished level with a mode attached.

2. **Cordon reports zero openings.** Computed `openings: 0` against 1,500
   solids and 612 props (the highest prop count in the catalogue).
   Cordon is built by a different kit path (its facade doors are
   non-colliding `bulletPass` props per §3.24), so the `MapDef.openings`
   the validator and §3's door census rely on is empty for exactly the
   map with the fake-door problem. Tooling built on `openings` (door
   width tests, reachability) is blind on Cordon by construction —
   §3.24's fake doors survived because the map's doorway data structure
   doesn't represent the doors players actually see.

3. **Foundry and Bluestone have zero decals.** 0 decals on 513 solids
   (Foundry) and 306 props (Bluestone) whose 306 props are mostly
   repeated cliff/rockface pieces (§3.22). Decals are where a map says
   "a fight happened here, people live here, this surface is worn."
   Two of seven competitive maps have none — they are the §3.20 flat-
   ambient look compounded: no decals, night/dusk lighting, and at low
   quality (§7.3) no shadows to ground anything. Foundry's header admits
   "no kit, no photo set… procedural prop set only" (§3.22).

### Major

4. **Sandhaven is 3.6× the geometry of Foundry for the same job.**
   1,844 solids / 1,444 world solids (Sandhaven) vs 513/339 (Foundry),
   both ~100×80 m, both 16 authored lights, both 10-spawn competitive
   maps. The difference is prop-kit granularity (Sandhaven's town kit
   carves every window; Foundry's masses are big boxes). Server raycasts
   and client collision pay per solid; Sandhaven players pay 3.6× the
   geometry tax for the same mode set. There is no per-map solid budget
   (CONTRACT 9.x has none for this, §2.14) so nothing has ever objected.

5. **Railyard's doors-to-windows ratio (41:2) is a map with almost no
   firing slits.** Every other map has 5–38 windows; Railyard has 2.
   Combined with §3.21's axis-aligned-everything and §12's shopfront
   equivalents, Railyard plays as sheds-with-doors: engagements happen
   in doorways or not at all. Its 123 props on 1,781 solids is the
   catalogue's emptiest dressing ratio after Graveyard — a freight yard
   (§23 preamble blurb) with fewer props than the test range's
   *per-area* density.

6. **Beacon Point is the catalogue's unexamined map.** 494 solids, 311
   world, 144 props, 55 decals, 16 lights, bounds y∈[−9,14] (23 m of
   vertical — the most of any map; a lighthouse on a cliff). It appears
   in no §3 finding because §3 predates or missed it, and its 3 water
   zones + 8 sightBlockers + 2 ramps make it the most vertical and
   most hydrodynamically complicated map in the set. §12.4's Drydock
   variant (`cargo_truck` 0.4 m from a roll-up door) is the same class
   Beacon should be checked for. A new map entering the catalogue
   without the §3 treatment is §2.18's Graveyard pattern repeating:
   content ships, audit follows never.

7. **Drydock's gallery windows (eight 3.0 m clipped, §3.3) sit on the
   map with the game's best dressing (347 props / 413 decals — the
   richest interior).** The most-played map teaches the worst lesson:
   big beautiful windows you can shoot through and not enter, learned
   by bonking. §3.3 in per-map form: the flagship map is the worst
   offender.

8. **`sightBlockers` ranges 0–206 with no evident policy.** Sandhaven
   206, Drydock 21, Railyard 7, Cordon 1, Bluestone/Foundry/Graveyard
   **0**. Whatever this field gates (line-of-sight cost optimisation,
   presumably), three maps opt out entirely and one map uses it 200×
   more than another. Per-map optimisation variance of this size means
   bot LOS cost (§21) and any sightline tooling behave differently per
   map for reasons invisible in the maps themselves.

9. **Spawn counts exceed player counts asymmetrically.** FFA spawns:
   26 (Drydock), 22 (Sandhaven/Foundry), 16 (Graveyard/Testrange) for a
   12-player mode. Over-provisioned spawns are safe design, but
   `alpha/bravo` 12/12 on Drydock for 5v5/6v6 competitive means half the
   spawn points are decorative — and spawn *safety* (§23's own standard:
   can you be shot on spawn?) has no test in evidence (§2). Graveyard's
   bravo 10 are also the zombie director's anchors (§3.25) — the horde
   spawns where survivors spawn, hardcoded.

10. **Test Range (dev-only) is better proportioned than half the
    catalogue.** 199 solids, 98 world, 67 props, 15 decals, 4 lights,
    44×32 m — the only map sized for the mode lengths actually played
    (§3.17: competitive maps ~100×82 m for 10–12 players, 12 s sprints).
    The dev map is the size the competitive maps should be. It is
    excluded from selectable maps (`index.js:135-140`,
    `devOnly: true`), so the best-proportioned map in the game is the
    one players can't pick.

### Minor (compounding)

11. **`rounds` field: 146 (Railyard), 25 (Foundry), 0 elsewhere.**
    Unexplained in the dump; a per-map field that's populated on two
    maps and zero on seven is either dead or a per-map feature flag
    nobody documented. §4.23's dead-export class, in map data.

12. **`water: 3` on Drydock and Beacon, null elsewhere** — swimming/
    splash zones exist on exactly the coastal maps, with no §10 touch-
    or gamepad-relevant teaching that movement differs there.

13. **All nine maps declare exactly one `site`** (table, last column) —
    including Test Range, where a second site would cost nothing to
    author. Demolition's single-site camping problem (§3.6) is
    catalogue-wide and therefore a *data* decision, not an authoring
    oversight on any one map.

14. **`cinematic` counts (2–9 per map)** — camera spots for menus/
    killcams presumably; Graveyard's 2 against Beacon's 9. The mode
    with the most dramatic moments (horde waves) has the fewest
    authored cameras.

*Audit gaps (honest): bounds/solid/prop/decal/light/opening counts are
computed exactly from built MapDefs. Per-spawn safety, per-window
passability walks and sightline measurements are §3/§12's executed
work, incorporated by reference; no in-engine walk was done here.
Beacon Point was not in §3's scope and receives only census-level
treatment — flagged as such rather than padded.*

---

---

## 24. Client lifecycle, state and teardown

Sources: `client/src/app.js` (`createApp`, `:180`–`:1156`, §4.1), boot
glob-subsystem loading (`:32-53`, §4.9), `runStep` disable-forever
(`:793-815`), ctx design premise (`:3`). §4.9 covered the "failures become
missing features" architecture; this section covers what that architecture
does to *state over time*: boot, match transitions, teardown, settings,
and the enabling of input — the seams where the player ends up in a wrong
state with no error anywhere.

### Blocker

1. **A subsystem that errors 240 times consecutively is disabled forever,
   with no reset, no log the player can see, and no recovery short of a
   page reload (§4.9, mechanism confirmed at `app.js:793-815`).** The
   match lifecycle makes it worse: `runStep` wraps per-frame subsystem
   steps, so the subsystem most likely to hit transient error bursts
   (audio graph on device change, render on resize, HUD on a corrupt
   profile) is disabled *by the transition itself*, mid-session,
   permanently. The player symptom is not a crash — it is a game that
   quietly loses a sense (sound gone, HUD frozen) with the UI still
   insisting everything is fine. Silence-by-design at the exact layer
   whose job is keeping the player oriented.

2. **Focus loss leaves input state stuck (§13.7, verified lines).**
   `onBlur` (`core/input.js:886-899,1021`) does not clear `adsLatched`,
   `crouchLatched`, `leanLatch`, `lookX/Y`, `swallowFire`, and there is
   no `visibilitychange` listener in `core/input.js` at all. Alt-tab
   during a fight → return to a latched ADS, a leaned camera, swallowed
   fire. §11.6 adds the network face: return from background also fires
   the unbounded snapshot queue as an audio/event storm in one frame
   (no `settle()` call). Two stuck-state families, one cause: visibility
   is not a first-class lifecycle event in the client.

3. **Teardown is asymmetric by subsystem, and the symmetric counterexamples
   prove disposal is possible where anyone bothered.** `world/index.js:
   213-222` enumerates owned geometries/textures/materials and disposes
   them on cancel/failure/`MapHandle.dispose()`; `world/index.js:505-525,
   706-710` does the same for cables/backdrop/loose items. `view/index.js:
   1242-1252` disposes rigs/cases/trail/arms. Against that, the grep census
   (100+ `.dispose()` sites, finding 23 in §4's companion list) shows
   disposal is *per-subsystem folklore*: each god factory (§4.1) decides
   what it owns, and anything it forgets — a render target from
   `viewProbe.js`, a preview stage's PMREM (`shell/previewStage.js:52,197-
   198` disposes, credit due), an audio node graph — lives until reload.
   Match-after-match accumulation is therefore not a bug someone
   introduced; it is the expected output of 1,200-line closures each
   privately deciding their own lifetime.

### Major

4. **Boot swallows a missing module per-subsystem (`app.js:32-53`,
   catch at `:48-50`) and continues with `ctx` gaps.** Combined with the
   `?.`-everywhere client (1,822 optional chains, §4.9), a failed lazy
   chunk (network blip on `knifeLab`, §4.19's 29-line module) degrades
   into silently-absent behaviour rather than a boot error. The dev
   server and the production build chunk differently (§25), so this
   failure mode cannot be reproduced in `npm run dev` — it exists only
   where players are.

5. **The knife chunk imports fire with `.catch(() => {})` (`view/index.js:
   64-67`).** §4.25's empty-catch house style at the exact seam §1
   identified (3–5 s network stall behind these imports). A stall that
   is swallowed is a stall nobody can diagnose; the comment at
   `:60-62` describes the symptom the catch then hides.

6. **Settings persistence has no schema versioning in evidence.** §16's
   profile JSON (`equipped`, `loadouts`) and client settings live as
   unversioned JSON in SQLite/localStorage. A settings shape change
   across a build (BUILD_ID changes every build — AGENTS.md rule 2)
   meets stored values from the previous shape with no migration path
   sampled: defaults-fill is the de-facto migration, and anything the
   fill gets wrong is a §24.1-style silent wrong state (sensitivities at
   defaults, §10.1's cross-multiplied values re-derived differently).

7. **Offline/Training is a second match lifecycle sharing the first's
   god objects.** `game/offline.js` imports `knifeLab.js` dynamically
   (`:130`); §3-era notes record Training's K removed (2026-11-24) while
   `knifeOld.js`'s header still claims Training uses it (§4.8) — a
   lifecycle fact (what Training *is* now) contradicted by its own
   fossil documentation. Two lifecycles (online server match, offline
   authority) through one `ctx` (§4.9) means every `ctx.game` getter the
   HUD tests mock (§22.1) has two implementations to keep honest.

8. **Pointer lock is negotiated per-device-last-used** (AGENTS.md current
   state: touch/gamepad support, "last-used device decides pointer
   lock"). Device *switching* mid-match (mouse → gamepad for a wheel
   action, §10) re-decides lock state the player didn't ask to change.
   §10.2's missing gamepad bindings and §13.1's portal-fullscreen
   hijack are the visible tips; underneath, input-device identity is
   mutable global state read at whatever moment each subsystem checks.

9. **Preview stages leak into the shell lifecycle.** Two
   `previewStage` implementations (§4.6) each own a WebGL renderer/PMREM;
   `shell/preview.js:267-268` disposes `shell` + `fixture` on close —
   good — but panel open/close is a frequent user gesture (loadout
   browsing), and each open builds a stage. §17 finding 14 (no heap
   growth test) applies with interest: the most-repeated open/close in
   the game is the one with no soak test.

10. **Reconnect wipes match state with no grace (§11.3).** Session
    (`session.js:604`) `leave('disconnected')` clears `g.room`/`g.you`;
    server `gateway.js:202` removes the player immediately. There is no
    seat-reservation window, so a 2-second network hiccup costs the
    whole match *and* the post-match podium path. Lifecycle honesty:
    the client *has* a reconnect module (`net/reconnect.js`, §11.1)
    whose job is undone by the session layer treating every close as
    final.

### Minor (compounding)

11. **`window.__bl` (604 references, §4.18) is lifecycle plumbing by
    global**: tools and tests hang off a debug global that production
    ships. Anything that can be written by the console can be written
    by a malicious page embedding the game in an iframe (§13 portals)
    — cross-frame lifecycle interference is one `__bl` assignment away.

12. **Boot preloading is a config-time guess** (`vite.config.js:75-119`,
    `bootPreloads`, MIN=8000 B): chunks ≥8 KB that the entry dynamically
    imports get `modulepreload`ed; the `assetCodec` gets a special-case
    href scan (`:96-102`, with the "queued behind downloads, up to
    3.9 s late" scar comment at `:93-95`). The preload *policy* is
    encoded as regexes over module ids in the build config — lifecycle
    decisions living in bundler heuristics, untestable without a build
    (which the size test does, §25, by string-matching).

13. **Suite logs and QA screenshots accumulate at repo root**
    (`suite*.log` ×5 ≈843 KB each, `breachline-showcase.png` 1.6 MB,
    §4.22; `knife-check/`, `qa-shots/`, `ci-out/` directories present
    untracked this session). The *developer* lifecycle has the same
    no-teardown disease as the match lifecycle.

14. **`preview.js` heads-up module pollutes `window.__envPreview`**
    (`world/preview.js:26`, §4.24) — a fifth preview global alongside
    four preview modules. Lifecycle state by global, again.

*Audit gaps (honest): no long soak (match-after-match heap measurement)
was run; finding 3's accumulation claim is from disposal-symmetry
reading, not a measured leak. Boot-step timing is §6's executed
`firstmin` numbers, incorporated by reference. Settings-key inventory
was sampled, not exhaustively enumerated.*

---

---

## 25. Build, deploy, hosting and CI

Read this audit: `vite.config.js` (289 lines, in full above §§), 
`.github/workflows/ci.yml:1-80`, `fps-server/wrangler.toml` (32 lines),
`package.json` scripts. Measured: `dist/` 1,444 files / 52,090,106 bytes;
build 8.33 s / 578 modules / 4 ineffective-dynamic-import warnings (§6.8);
CI green run 49629036841 on 59558462 in 20m26s (summary). §6 covered build
warnings; this is the pipeline as a system: how bytes get from repo to
player, on two hosts, with what failure modes.

### Blocker

1. **Two production servers exist and they are not the same server.**
   The Node host (tunnel → VPC → Worker proxy) and `fps-server/` (Workers
   + Durable Objects) run the same `shared/sim` over *copied* gateway
   logic (§4.11: `fps-server/src/GameRoom.js:31-37` redefines six abuse
   constants with `// gateway default` comments, including two the Node
   gateway *exports* at `gateway.js:26,31`). §15.9/§11.4: the Workers host
   has `conn.rtt === 0` forever (no heartbeat call), a 16.67 ms
   `setInterval` tick instead of the 4 ms pump, and therefore *different
   cheat-relevant and timing behaviour*. A player cannot tell which host
   they landed on; neither can a bug report. §26's fix list puts
   "one server, two transports" first for a reason.

2. **`run_worker_first = true` is load-bearing and one-line fragile**
   (`wrangler.toml:17`). Without it, Workers Static Assets serve
   `index.html` directly and the Worker's token-filling (`src/index.js`
   fills site tokens, per summary) never runs — the game boots with
   placeholder tokens. The comment at `:15-16` knows this. A config
   whose absence produces a subtly token-less game (not an error) is a
   trapdoor under every future edit to this file, in a repo whose
   pin-test style (§22) would catch the *text* change only if a test
   reads the toml — none was found.

3. **The build is 52 MB to serve a game whose code is ~2 MB.** Dist
   census: 1,444 files; largest `railyard.mp4` 8.0 MB, `drydock.mp4`
   7.7 MB; per-map `.gzbin` meshes to 938 KB; `three` chunk 657,759 B;
   1,040 audio files (§14.1 dual-format). The Workers free-plan deploy
   ceiling and the tunnel host's residential upload both pay for bytes
   that are mostly media and duplicate formats. `tests/build-size.test.js`
   budgets first-load vs total (§2.12) — but a *budget* that enumerates
   preloads by reading the entry's import graph (the test's method per
   §2/§17) cannot see the mp4s players wait for on map load. The gate
   measures the definition of load it invented.

4. **CI runs on `branches-ignore: [main]` (`ci.yml:13-14`) — main is
   "shipped by hand after review" and is therefore the one ref CI
   never verifies on push.** The merge flow (AGENTS.md rule 6: owner
   reviews and merges) means the shipped ref is exactly the untested-by-
   CI-on-push ref, tested only via its feature branches pre-merge
   (which merge conflicts can invalidate). Combined with §2's finding
   that CI-green ≠ behaviour-green, the pipeline's guarantee is:
   *some ancestor of main once passed a suite that can't fail loudly.*

### Major

5. **CI browser legs run in software WebGL with timeouts curvated
   around pain** (`ci.yml:43-46`: 90 min, "bodies-high took 43 min; the
   killcam was killed by the 45-minute timeout at exactly 45"). The
   comments are admirably honest; the consequence is that both legs sit
   at the edge of their timeouts *by design*, so any slowdown reads as
   infrastructure failure and any real regression in those checks hides
   behind a timeout discussion. A gate at its timeout is not a gate.

6. **`chunkSizeWarningLimit: 2500` (KB) (`vite.config.js:244`)** — the
   three.js chunk at 658 KB is 26% of the warning threshold. Warnings
   were the mechanism that would have flagged chunk bloat; the limit
   was set high enough to never fire. §2.14's pattern once more:
   the assertion exists, the number disarms it.

7. **Precompression is a build feature with an env kill-switch**
   (`vite.config.js:207-227`): `BREACHLINE_SKIP_PRECOMPRESS=1` skips
   brotli-11 of the whole tree "because it blows the CPU budgets of the
   other tests" (`:220-221`). So the size/perf tests measure a build
   that production does not ship (uncompressed), and the shipped build
   (precompressed siblings for 1,444 files) is measured by nobody.
   Test/prod divergence by design, documented in the config.

8. **World assets are baked at build time by importing the maps module
   inside the bundler (`:185-187`)** and emitted as content-hashed
   `.gzbin` under `assets/`, named in a `<meta>` tag injected into
   `index.html` (`:196-198`). Elegant, and a build-order coupling: the
   Vite config executes game code (map builders, §23's 9 maps) to
   produce assets. `UNKNEEL_WORLD_ASSETS=0` (`:167`) disables it — a
   silent env-shaped hole in the shipped build if ever set in CI.

9. **Free-plan hosting maths don't fit 60 Hz × 12 players (summary's
   docs, re-stated as a pipeline finding).** Workers Free: 100k billed
   DO requests/day at 20:1 per incoming WS message (~2M messages), 13k
   GB-s/day duration, 100k SQLite rows/day. A 60 Hz client in a
   12-player room burns the daily request budget in ~46 min of one
   room's traffic (summary's computed figure). The `fps-server` port
   is locally verified and dry-run 307 KiB gzip / 1,455 files — but as
   a *public* host it is a metered resource with a daily cliff, behind
   the tunnel host's unmetered-but-residential one. Two hosts, two
   failure shapes, no runbook choosing between them in evidence.

10. **Dev-server fs policy is allow-repo-root + explicit deny list**
    (`vite.config.js:275-281`): `.env`, `**/data/**`, `**/*.db` denied
    by *replacing* Vite's defaults ("A user deny list replaces Vite's,
    hence both sets", `:272-274`). Correct today; one new secret
    location (a `session-secret` variant, a backup dir — `backups/`
    exists at repo root this session) away from serving it. Deny lists
    are §15.12's finding with a dev-server face.

11. **Licence pages are generated by a Vite plugin reading source files
    at build (`:126-151`) and CSS `@font-face` behaviour depends on a
    52-line `fonts.css`** (§18.13): build-time code generation from
    content files that §13.11 shows already disagrees with the credits
    page. The build *produces* the licences page from `LICENSES`
    (`licenses.js:10`) — if that list names Barlow, the built page
    credits Barlow. The pipeline faithfully publishes the error.

12. **No `npm audit`, no lockfile-pinning evidence in CI steps sampled**
    (`npm ci` at `ci.yml:34` — lockfile used, good); dependabot/
    renovate absent from `.github/` listing (two workflow files only).
    With two runtime deps the risk is small (§15.14) — assigned there,
    cross-referenced here as the pipeline half.

### Minor (compounding)

13. **`cacheDir` per-port** (`:239`): `node_modules/.vite-<port>` —
    several half-caches on the owner's machine, each a stale-artifact
    opportunity in dev that production (emptyOutDir builds) never sees.

14. **`strictPort: false` + proxy to `localhost:${SERVER_PORT}`**
    (`:270-287`): a dev server that can't get its port silently moves
    and proxies `/ws` to a possibly-wrong backend — dev/prod divergence
    by port collision on the owner's multi-worktree machine (§23-era
    port discipline: "never use port 3000").

15. **`musicManifest()` and `brandSlots()` plugins** (`:235`) generate
    `music/manifest.json` from drop-in files — the manifest is build
    output, so a missing music file (§14.8's single-format oggs)
    produces a manifest that simply omits it. Silent absence again
    (§4.9 at build layer).

16. **Build-time map import also runs validation** — `initMaps()` at
    `:186` without `{build:true}` in this path (build happens in the
    tools), so a map that *builds* in dev but fails `validateMap` ships
    assets for a map the server will refuse. Two build passes, two
    definitions of "valid map."

*Audit gaps (honest): `wrangler dev`/deploy not executed this audit;
Free-plan figures are the summary's 2026-12-16 doc reads, labelled as
such. CI browser-leg list beyond `:80` not read this session (header
comment + matrix sampled). `server/precompress.js` internals sampled
via its config integration, not re-read.*

---

---

## 26. Fix order: what to do first, and what not to pretend

This section adds no new evidence. It ranks the findings in §§1–25 (and
their appendices) by *player-visible harm per unit of effort*, because a
critique that ends at inventory hands the owner a6500-line obligation
instead of a weekend plan. Tiers are ordered; within a tier, roughly by
severity. Effort is in engineer-days as a solo/small team would feel
them. Everything here assumes the deletion-first principle of §5:
several "fixes" are deletions.

### Tier 0 — one-line lies and dead enforcement (days, not weeks)

| # | fix | findings | effort |
|---|---|---|---|
| 0.1 | Fix the frag tooltip to match `weaponSim` (or flip the state machine; tooltip first) | §19.1, §8.1 | hours |
| 0.2 | Make `p.room` the Room instance; close cheaters with 4008; bind `cmd.rt` to measured RTT | §15.1–15.2, §20.1 | 0.5–1 d |
| 0.3 | Delete `simStatus` probe; set the sim gate on in `npm test`; un-`todo` the 6 hitbox tests and either fix pose or bound at truth | §2.2, §6.2, §22.2–22.3 | 1–2 d |
| 0.4 | `BL_REQUIRE_SIM` failure (longbow 3.60 ms) — raise budget only with a measured reason, or fix instancing; never widen silently | §6.1, §22.4 | 0.5 d |
| 0.5 | Currency: one name, one symbol. Kill `$` in the vending panel; ship `Scrap` constant | §19.2 | hours |
| 0.6 | `index.html` meta/JSON-LD/noscript rewrite (4 modes, 9 maps, touch+gamepad) | §19.3 | hours |
| 0.7 | `HELLO_PORTALS += 'poki'` | §20.6 | minutes |
| 0.8 | Tools must exit non-zero on FAIL (`scope-check`, `bench-gpu`, `ux-audit --strict` filter) | §2, §6.3–6.4 | 0.5 d |

**Why Tier 0 first:** every item is either a lie told to players, an
enforcement path that doesn't enforce, or a gate that can't fail. Each
is cheaper than the argument about whether it's real — the evidence is
in the sections cited, mostly re-verifiable in five minutes each.

### Tier 1 — discoverability and the beginner's first hour

| # | fix | findings | effort |
|---|---|---|---|
| 1.1 | Graveyard on Home (or honest cut). If kept: party-size scaling, boss fits doors, props/decals pass, reachability test | §3.1, §3.15–16, §12, §23.1 | 3–10 d |
| 1.2 | Stop silently overriding a newcomer's chosen mode to `tdm` | §3.2 | hours |
| 1.3 | Controls panel: scroll, don't clip; gamepad column; touch column | §1.1, §18.3, §19.7 | 1–2 d |
| 1.4 | Window language: bars/glass on clipped panes, raise 1.1 m sills to crouch-clear, delete Cordon fake doors | §3.3–3.4, §3.24, §23.1 | 2–5 d |
| 1.5 | Touch: Buy/Loadout button in-match; 44 px targets via coarse-pointer CSS; killcam skip for touch | §10.3, §10.6, §18.8 | 1–3 d |
| 1.6 | Lean/slide taught where bots use them (bots first, see Tier 3) | §3.13, §21.3 | (Tier 3) |

### Tier 2 — objectives, modes and fairness

| # | fix | findings | effort |
|---|---|---|---|
| 2.1 | Demolition: two authored sites per map; stillness gate for plant/defuse; blast line-of-sight | §3.5–3.9 | 3–6 d |
| 2.2 | Downed players removed from `sides()` counts; planted-bomb precedence over wipe | §3.8, §9.1 | 0.5 d |
| 2.3 | Stronghold bot spread (per-id offsets like Demolition) | §3.10, §21.7 | hours |
| 2.4 | Shrink competitive maps or add transit cover; 12 s spawn-to-centre is the symptom to design against | §3.17, §23.13 | 5–15 d |
| 2.5 | Shadows on low at reduced size + blob shadows everywhere | §7.2–7.3, §17.3 | 2–4 d |
| 2.6 | Spectator slots; team-size cap; AFK timer sane; mid-match rejoin grace | §11.7–11.9, §20.3 | 3–7 d |

### Tier 3 — bots as opponents, not mannequins

| # | fix | findings | effort |
|---|---|---|---|
| 3.1 | Move errand assignment onto sensed positions, not ground truth | §3.11, §21.6 | 1–2 d |
| 3.2 | Veteran hurtDelay>0 / hurtError>0 (humanise the information, not the aim) | §21.1 | hours |
| 3.3 | Recruit notice-delay curve: cap seconds by map sightline, not distance² alone | §21.2 | 1 d |
| 3.4 | Bots lean; bots slide; crouch/sprint decoupled | §3.13, §21.3 | 3–8 d |
| 3.5 | Nav warm-up surfaced ("bots joining" state) instead of random-walk; Cordon alley usage measured after | §3.14, §21.8 | 2–5 d |
| 3.6 | Decay `cPenalty` per match; untested-cache → tested | §12.5 | 0.5 d |

### Tier 4 — audio you can hear the budget in

| # | fix | findings | effort |
|---|---|---|---|
| 4.1 | One announcer voice; lines for plant/defuse/round/mode; 3 takes each | §14.4, §1.5 | 2–5 d + VO |
| 4.2 | Recorded (or properly synthesized) gun library for all 11 weapons; kill the Hydra-only exception | §1.6, §14.6 | 5–15 d |
| 4.3 | Footsteps/impacts: real per-surface material, null-tested distinct | §14.3, §14.5 | 3–8 d |
| 4.4 | Single audio format + manifest generated from the directory, drift-tested | §14.1, §14.12 | 1–2 d |
| 4.5 | Zombie vocal family; objective stings consolidated (medal/sting/streak → one table) | §14.9, §14.16 | 2–5 d |
| 4.6 | Loudness spec (LUFS target per bus) as a test over the bank | §14.20 | 1 d |

### Tier 5 — the deletion pass (the actual AAA move, §5)

| # | fix | findings | effort |
|---|---|---|---|
| 5.1 | Delete `knifeOld.js` (353 lines, lying header, pin-defended copy) | §4.8 | 0.5 d |
| 5.2 | Merge the two `previewStage` implementations | §4.6 | 1–2 d |
| 5.3 | One clamp/lerp/smooth (in `shared/math`), delete eight redefinitions | §4.5 | 1 d |
| 5.4 | Merge three fake DOMs + two mock games into one harness; delete inline `mockGame()` | §4.10, §22.1 | 3–6 d |
| 5.5 | Delete `v3`/`gentle`/polish strata once v4 is canon; retire their ~45 pin-test files with them | §4.12, §18.6, §22.6 | 5–10 d |
| 5.6 | 113 tool scripts → one harness with one argv dialect; delete `loadtest` xor `load-test`; fix `botclient` or delete it | §4.7, §4.14 | 5–10 d |
| 5.7 | Import the gateway constants in `fps-server` (delete the copies) | §4.11 | hours |
| 5.8 | `breachline`/`__bl` rename *before* portal launch locks it in | §4.18 | 2–5 d |
| 5.9 | Typecheck (`tsc --checkJs` or JSDoc lint) + dead-code (`knip`) in CI; delete `approach()` et al. | §4.4, §4.23 | 1–3 d |

### Tier 6 — verification that can fail

| # | fix | findings | effort |
|---|---|---|---|
| 6.1 | Behaviour tests replace/replace-down source pins (start with the 77 readFileSync files) | §22.4, §4.3 | ongoing, 10–30 d |
| 6.2 | Assert CONTRACT 9.4 budgets (draw calls/triangles/shadows) with numbers from a GPU-capable run | §2.14, §17.4 | 2–5 d |
| 6.3 | Perf guards at their stated targets; timing tests measure budgets, not machine mood (or are marked advisory honestly with exit codes) | §2.15, §22.4 | 1–3 d |
| 6.4 | Mutation testing on the sim core (the deterministic heart) | §22.10 | 2–4 d |
| 6.5 | Coverage report in CI (c8) with a ratchet, not a vanity % | §22.9 | 0.5 d |
| 6.6 | CI on `main` post-merge; cache the browser legs' artifacts by ref | §25.4 | hours |

### Tier 7 — accounts/economy honesty

| # | fix | findings | effort |
|---|---|---|---|
| 7.1 | Flatten the XP curve (target: L100 ≈ 150–250 matches); prestige or seasonal reset | §16.1 | hours (numbers) |
| 7.2 | Guest warning copy + longer prune (or never prune with >0 XP without notice) | §16.4 | 0.5 d |
| 7.3 | Store-failure must be loud: player-facing "progress isn't saving" + owner alert; never silent demotion | §16.3, §15 | 1 d |
| 7.4 | Rating: seed new==returning; expose rating (or a band) to the player | §16.6 | 1 d |
| 7.5 | FK + ON DELETE on child tables; deletion/export path | §15.16, §16.12 | 2–4 d |
| 7.6 | Referral qualification requires a human match; alt-overlap check | §15.11, §16.9 | 2–3 d |
| 7.7 | `npm audit` gate in CI | §15.10 | hours |

### What not to do (negative space with reasons)

- **Don't add a fifth mode or a tenth map before Tier 1.** §3/§23 show
  the existing catalogue is under-audited (Beacon), under-tested
  (Graveyard) and single-sited (all). Content is not the constraint;
  finishing is.
- **Don't "fix" CI greenness by widening budgets** (§6.1) or filtering
  findings (ux-audit §6.4). Every Tier 0/6 item exists because widening
  was the historical move.
- **Don't port more features to `fps-server` until Tier 0.2/5.7 land.**
  A second host with copied constants and dead heartbeats (Tier 0)
  multiplies every security fix by two.
- **Don't chase the HD 4000 number with preset splits** (§17.3):
  shadows-off-at-low is a design decision wearing a perf costume;
  decide the look first, then budget it.

### Remaining audit work (stated, not hidden)

1. **Live playthroughs** of every mode/map on the low preset (the
   gameplay release gate in AGENTS.md) — §3/§21/§23 are structural;
   none replaces minutes played.
2. **Audio listening pass** — §14 is sizes and names; a human (or the
   owner) must actually listen for clipping, seams and the five beds.
3. **DOM-sink XSS census** (§15.4) — join Appendix D to every
   `innerHTML` assignment class.
4. **Snapshot field-width table** (§20 gaps) — byte-by-byte wire widths
   and a computed bytes/sec/client at 6v6.
5. **Hand classification of all 308 test files** (§22 gaps) — Appendix B
   is metric-heuristic.
6. **Heap soak across 10 matches** (§24.3) — measured, not inferred.

*Method note for this section: ordering is harm/effort with Tier 0
reserved for correctness-of-claims; efforts are solo-dev estimates and
will be wrong by ±2× — the ordering is the claim, not the durations.*

---

---

## Appendix A. Audio file census (measured)

Every audio asset under `client/public`: **1040 files**. Sizes in bytes as on disk.

| bytes | file |
|---:|---|
| 2516 | `client/public/audio/ads-in-1.mp3` |
| 2211 | `client/public/audio/ads-in-1.webm` |
| 2324 | `client/public/audio/ads-in-2.mp3` |
| 1914 | `client/public/audio/ads-in-2.webm` |
| 2324 | `client/public/audio/ads-in-3.mp3` |
| 1993 | `client/public/audio/ads-in-3.webm` |
| 2132 | `client/public/audio/ads-out-1.mp3` |
| 1792 | `client/public/audio/ads-out-1.webm` |
| 1940 | `client/public/audio/ads-out-2.mp3` |
| 1660 | `client/public/audio/ads-out-2.webm` |
| 2324 | `client/public/audio/ads-out-3.mp3` |
| 1960 | `client/public/audio/ads-out-3.webm` |
| 18860 | `client/public/audio/amb-buoy-1.mp3` |
| 16570 | `client/public/audio/amb-buoy-1.webm` |
| 20036 | `client/public/audio/amb-buoy-2.mp3` |
| 17119 | `client/public/audio/amb-buoy-2.webm` |
| 18020 | `client/public/audio/amb-buoy-3.mp3` |
| 16652 | `client/public/audio/amb-buoy-3.webm` |
| 11804 | `client/public/audio/amb-creak-1.mp3` |
| 7860 | `client/public/audio/amb-creak-1.webm` |
| 11804 | `client/public/audio/amb-creak-2.mp3` |
| 9236 | `client/public/audio/amb-creak-2.webm` |
| 11804 | `client/public/audio/amb-creak-3.mp3` |
| 7576 | `client/public/audio/amb-creak-3.webm` |
| 8612 | `client/public/audio/amb-crow-1.mp3` |
| 6210 | `client/public/audio/amb-crow-1.webm` |
| 8612 | `client/public/audio/amb-crow-2.mp3` |
| 6346 | `client/public/audio/amb-crow-2.webm` |
| 8948 | `client/public/audio/amb-crow-3.mp3` |
| 6428 | `client/public/audio/amb-crow-3.webm` |
| 12140 | `client/public/audio/amb-dog-1.mp3` |
| 8191 | `client/public/audio/amb-dog-1.webm` |
| 14828 | `client/public/audio/amb-dog-2.mp3` |
| 9932 | `client/public/audio/amb-dog-2.webm` |
| 12140 | `client/public/audio/amb-dog-3.mp3` |
| 7975 | `client/public/audio/amb-dog-3.webm` |
| 14492 | `client/public/audio/amb-flap-1.mp3` |
| 9793 | `client/public/audio/amb-flap-1.webm` |
| 14492 | `client/public/audio/amb-flap-2.mp3` |
| 9830 | `client/public/audio/amb-flap-2.webm` |
| 14492 | `client/public/audio/amb-flap-3.mp3` |
| 10044 | `client/public/audio/amb-flap-3.webm` |
| 9284 | `client/public/audio/amb-gull-1.mp3` |
| 6892 | `client/public/audio/amb-gull-1.webm` |
| 12140 | `client/public/audio/amb-gull-2.mp3` |
| 9067 | `client/public/audio/amb-gull-2.webm` |
| 10628 | `client/public/audio/amb-gull-3.mp3` |
| 8986 | `client/public/audio/amb-gull-3.webm` |
| 29948 | `client/public/audio/amb-gust-1.mp3` |
| 18465 | `client/public/audio/amb-gust-1.webm` |
| 24404 | `client/public/audio/amb-gust-2.mp3` |
| 15443 | `client/public/audio/amb-gust-2.webm` |
| 24404 | `client/public/audio/amb-gust-3.mp3` |
| 15520 | `client/public/audio/amb-gust-3.webm` |
| 10460 | `client/public/audio/amb-halyard-1.mp3` |
| 6961 | `client/public/audio/amb-halyard-1.webm` |
| 10460 | `client/public/audio/amb-halyard-2.mp3` |
| 7461 | `client/public/audio/amb-halyard-2.webm` |
| 10460 | `client/public/audio/amb-halyard-3.mp3` |
| 8445 | `client/public/audio/amb-halyard-3.webm` |
| 5588 | `client/public/audio/amb-shutter-1.mp3` |
| 3660 | `client/public/audio/amb-shutter-1.webm` |
| 5588 | `client/public/audio/amb-shutter-2.mp3` |
| 3717 | `client/public/audio/amb-shutter-2.webm` |
| 6092 | `client/public/audio/amb-shutter-3.mp3` |
| 3970 | `client/public/audio/amb-shutter-3.webm` |
| 193892 | `client/public/audio/bed-desert-1.mp3` |
| 119885 | `client/public/audio/bed-desert-1.webm` |
| 193892 | `client/public/audio/bed-harbour-1.mp3` |
| 116527 | `client/public/audio/bed-harbour-1.webm` |
| 193892 | `client/public/audio/bed-range-1.mp3` |
| 117403 | `client/public/audio/bed-range-1.webm` |
| 193892 | `client/public/audio/bed-room-1.mp3` |
| 113481 | `client/public/audio/bed-room-1.webm` |
| 193892 | `client/public/audio/bed-wind-1.mp3` |
| 119521 | `client/public/audio/bed-wind-1.webm` |
| 1556 | `client/public/audio/belt-box-off-1.mp3` |
| 1291 | `client/public/audio/belt-box-off-1.webm` |
| 3092 | `client/public/audio/belt-box-off-2.mp3` |
| 2631 | `client/public/audio/belt-box-off-2.webm` |
| 1940 | `client/public/audio/belt-box-on-1.mp3` |
| 1562 | `client/public/audio/belt-box-on-1.webm` |
| 2516 | `client/public/audio/belt-box-on-2.mp3` |
| 2009 | `client/public/audio/belt-box-on-2.webm` |
| 4052 | `client/public/audio/belt-close-1.mp3` |
| 3600 | `client/public/audio/belt-close-1.webm` |
| 3284 | `client/public/audio/belt-close-2.mp3` |
| 2634 | `client/public/audio/belt-close-2.webm` |
| 3092 | `client/public/audio/belt-lay-1.mp3` |
| 3295 | `client/public/audio/belt-lay-1.webm` |
| 4052 | `client/public/audio/belt-lay-2.mp3` |
| 3762 | `client/public/audio/belt-lay-2.webm` |
| 2708 | `client/public/audio/belt-open-1.mp3` |
| 2147 | `client/public/audio/belt-open-1.webm` |
| 2324 | `client/public/audio/belt-open-2.mp3` |
| 1999 | `client/public/audio/belt-open-2.webm` |
| 7892 | `client/public/audio/body-fall-1.mp3` |
| 6089 | `client/public/audio/body-fall-1.webm` |
| 7892 | `client/public/audio/body-fall-2.mp3` |
| 6368 | `client/public/audio/body-fall-2.webm` |
| 3092 | `client/public/audio/bolt-close-1.mp3` |
| 3025 | `client/public/audio/bolt-close-1.webm` |
| 3092 | `client/public/audio/bolt-close-2.mp3` |
| 2997 | `client/public/audio/bolt-close-2.webm` |
| 6548 | `client/public/audio/bolt-cycle-1.mp3` |
| 6252 | `client/public/audio/bolt-cycle-1.webm` |
| 6548 | `client/public/audio/bolt-cycle-2.mp3` |
| 6612 | `client/public/audio/bolt-cycle-2.webm` |
| 1748 | `client/public/audio/bolt-mag-in-1.mp3` |
| 1516 | `client/public/audio/bolt-mag-in-1.webm` |
| 2132 | `client/public/audio/bolt-mag-in-2.mp3` |
| 1630 | `client/public/audio/bolt-mag-in-2.webm` |
| 1556 | `client/public/audio/bolt-mag-out-1.mp3` |
| 1629 | `client/public/audio/bolt-mag-out-1.webm` |
| 1748 | `client/public/audio/bolt-mag-out-2.mp3` |
| 1829 | `client/public/audio/bolt-mag-out-2.webm` |
| 3476 | `client/public/audio/bolt-open-1.mp3` |
| 3664 | `client/public/audio/bolt-open-1.webm` |
| 3476 | `client/public/audio/bolt-open-2.mp3` |
| 2770 | `client/public/audio/bolt-open-2.webm` |
| 3380 | `client/public/audio/bounce-hard-1.mp3` |
| 2971 | `client/public/audio/bounce-hard-1.webm` |
| 3380 | `client/public/audio/bounce-hard-2.mp3` |
| 2800 | `client/public/audio/bounce-hard-2.webm` |
| 4820 | `client/public/audio/bounce-metal-1.mp3` |
| 3678 | `client/public/audio/bounce-metal-1.webm` |
| 4340 | `client/public/audio/bounce-metal-2.mp3` |
| 4378 | `client/public/audio/bounce-metal-2.webm` |
| 2660 | `client/public/audio/bounce-soft-1.mp3` |
| 2742 | `client/public/audio/bounce-soft-1.webm` |
| 2900 | `client/public/audio/bounce-soft-2.mp3` |
| 2715 | `client/public/audio/bounce-soft-2.webm` |
| 2900 | `client/public/audio/bounce-wood-1.mp3` |
| 2924 | `client/public/audio/bounce-wood-1.webm` |
| 2900 | `client/public/audio/bounce-wood-2.mp3` |
| 2927 | `client/public/audio/bounce-wood-2.webm` |
| 6932 | `client/public/audio/breath-1.mp3` |
| 5369 | `client/public/audio/breath-1.webm` |
| 6932 | `client/public/audio/breath-2.mp3` |
| 5458 | `client/public/audio/breath-2.webm` |
| 6932 | `client/public/audio/breath-3.mp3` |
| 5161 | `client/public/audio/breath-3.webm` |
| 6932 | `client/public/audio/breath-4.mp3` |
| 5009 | `client/public/audio/breath-4.webm` |
| 1940 | `client/public/audio/crack-1.mp3` |
| 2224 | `client/public/audio/crack-1.webm` |
| 1940 | `client/public/audio/crack-2.mp3` |
| 2195 | `client/public/audio/crack-2.webm` |
| 1940 | `client/public/audio/crack-3.mp3` |
| 2286 | `client/public/audio/crack-3.webm` |
| 1940 | `client/public/audio/crack-4.mp3` |
| 2135 | `client/public/audio/crack-4.webm` |
| 7508 | `client/public/audio/dist-bulwark-1.mp3` |
| 5594 | `client/public/audio/dist-bulwark-1.webm` |
| 7700 | `client/public/audio/dist-bulwark-2.mp3` |
| 5740 | `client/public/audio/dist-bulwark-2.webm` |
| 7316 | `client/public/audio/dist-bulwark-3.mp3` |
| 4896 | `client/public/audio/dist-bulwark-3.webm` |
| 7508 | `client/public/audio/dist-bulwark-4.mp3` |
| 4964 | `client/public/audio/dist-bulwark-4.webm` |
| 7508 | `client/public/audio/dist-cinder-1.mp3` |
| 5600 | `client/public/audio/dist-cinder-1.webm` |
| 7508 | `client/public/audio/dist-cinder-2.mp3` |
| 5481 | `client/public/audio/dist-cinder-2.webm` |
| 7508 | `client/public/audio/dist-cinder-3.mp3` |
| 5749 | `client/public/audio/dist-cinder-3.webm` |
| 7316 | `client/public/audio/dist-cinder-4.mp3` |
| 5548 | `client/public/audio/dist-cinder-4.webm` |
| 8660 | `client/public/audio/dist-hammer-1.mp3` |
| 6238 | `client/public/audio/dist-hammer-1.webm` |
| 6356 | `client/public/audio/dist-hammer-2.mp3` |
| 4962 | `client/public/audio/dist-hammer-2.webm` |
| 8660 | `client/public/audio/dist-hammer-3.mp3` |
| 6659 | `client/public/audio/dist-hammer-3.webm` |
| 6164 | `client/public/audio/dist-hammer-4.mp3` |
| 4387 | `client/public/audio/dist-hammer-4.webm` |
| 9236 | `client/public/audio/dist-judge-1.mp3` |
| 6582 | `client/public/audio/dist-judge-1.webm` |
| 9428 | `client/public/audio/dist-judge-2.mp3` |
| 6584 | `client/public/audio/dist-judge-2.webm` |
| 9044 | `client/public/audio/dist-judge-3.mp3` |
| 5946 | `client/public/audio/dist-judge-3.webm` |
| 9620 | `client/public/audio/dist-judge-4.mp3` |
| 6729 | `client/public/audio/dist-judge-4.webm` |
| 10580 | `client/public/audio/dist-kr7-1.mp3` |
| 7488 | `client/public/audio/dist-kr7-1.webm` |
| 10964 | `client/public/audio/dist-kr7-2.mp3` |
| 7708 | `client/public/audio/dist-kr7-2.webm` |
| 10580 | `client/public/audio/dist-kr7-3.mp3` |
| 7708 | `client/public/audio/dist-kr7-3.webm` |
| 10388 | `client/public/audio/dist-kr7-4.mp3` |
| 7508 | `client/public/audio/dist-kr7-4.webm` |
| 13460 | `client/public/audio/dist-longbow-1.mp3` |
| 10011 | `client/public/audio/dist-longbow-1.webm` |
| 13844 | `client/public/audio/dist-longbow-2.mp3` |
| 10302 | `client/public/audio/dist-longbow-2.webm` |
| 13460 | `client/public/audio/dist-longbow-3.mp3` |
| 10079 | `client/public/audio/dist-longbow-3.webm` |
| 13844 | `client/public/audio/dist-longbow-4.mp3` |
| 10349 | `client/public/audio/dist-longbow-4.webm` |
| 9620 | `client/public/audio/dist-mantis-1.mp3` |
| 6395 | `client/public/audio/dist-mantis-1.webm` |
| 6932 | `client/public/audio/dist-mantis-2.mp3` |
| 4813 | `client/public/audio/dist-mantis-2.webm` |
| 7700 | `client/public/audio/dist-mantis-3.mp3` |
| 4962 | `client/public/audio/dist-mantis-3.webm` |
| 8276 | `client/public/audio/dist-mantis-4.mp3` |
| 5892 | `client/public/audio/dist-mantis-4.webm` |
| 11732 | `client/public/audio/dist-meridian-1.mp3` |
| 8205 | `client/public/audio/dist-meridian-1.webm` |
| 12500 | `client/public/audio/dist-meridian-2.mp3` |
| 8626 | `client/public/audio/dist-meridian-2.webm` |
| 11732 | `client/public/audio/dist-meridian-3.mp3` |
| 8716 | `client/public/audio/dist-meridian-3.webm` |
| 12308 | `client/public/audio/dist-meridian-4.mp3` |
| 7691 | `client/public/audio/dist-meridian-4.webm` |
| 6164 | `client/public/audio/dist-p9-1.mp3` |
| 4541 | `client/public/audio/dist-p9-1.webm` |
| 6164 | `client/public/audio/dist-p9-2.mp3` |
| 4531 | `client/public/audio/dist-p9-2.webm` |
| 6164 | `client/public/audio/dist-p9-3.mp3` |
| 4513 | `client/public/audio/dist-p9-3.webm` |
| 5972 | `client/public/audio/dist-p9-4.mp3` |
| 4347 | `client/public/audio/dist-p9-4.webm` |
| 6932 | `client/public/audio/dist-vesper-1.mp3` |
| 5098 | `client/public/audio/dist-vesper-1.webm` |
| 6932 | `client/public/audio/dist-vesper-2.mp3` |
| 5080 | `client/public/audio/dist-vesper-2.webm` |
| 6932 | `client/public/audio/dist-vesper-3.mp3` |
| 4901 | `client/public/audio/dist-vesper-3.webm` |
| 6740 | `client/public/audio/dist-vesper-4.mp3` |
| 4845 | `client/public/audio/dist-vesper-4.webm` |
| 10964 | `client/public/audio/dist-warden-1.mp3` |
| 8423 | `client/public/audio/dist-warden-1.webm` |
| 11540 | `client/public/audio/dist-warden-2.mp3` |
| 8705 | `client/public/audio/dist-warden-2.webm` |
| 10964 | `client/public/audio/dist-warden-3.mp3` |
| 8295 | `client/public/audio/dist-warden-3.webm` |
| 11732 | `client/public/audio/dist-warden-4.mp3` |
| 8953 | `client/public/audio/dist-warden-4.webm` |
| 4244 | `client/public/audio/draw-pistol-1.mp3` |
| 3396 | `client/public/audio/draw-pistol-1.webm` |
| 4244 | `client/public/audio/draw-pistol-2.mp3` |
| 3876 | `client/public/audio/draw-pistol-2.webm` |
| 3860 | `client/public/audio/draw-rifle-1.mp3` |
| 3173 | `client/public/audio/draw-rifle-1.webm` |
| 3668 | `client/public/audio/draw-rifle-2.mp3` |
| 2926 | `client/public/audio/draw-rifle-2.webm` |
| 1172 | `client/public/audio/dry-pistol-1.mp3` |
| 1395 | `client/public/audio/dry-pistol-1.webm` |
| 1172 | `client/public/audio/dry-pistol-2.mp3` |
| 1291 | `client/public/audio/dry-pistol-2.webm` |
| 1556 | `client/public/audio/dry-pistol-3.mp3` |
| 1738 | `client/public/audio/dry-pistol-3.webm` |
| 980 | `client/public/audio/dry-rifle-1.mp3` |
| 1198 | `client/public/audio/dry-rifle-1.webm` |
| 1172 | `client/public/audio/dry-rifle-2.mp3` |
| 1346 | `client/public/audio/dry-rifle-2.webm` |
| 980 | `client/public/audio/dry-rifle-3.mp3` |
| 1452 | `client/public/audio/dry-rifle-3.webm` |
| 61988 | `client/public/audio/emit-ac-1.mp3` |
| 42534 | `client/public/audio/emit-ac-1.webm` |
| 97844 | `client/public/audio/emit-fire-1.mp3` |
| 63464 | `client/public/audio/emit-fire-1.webm` |
| 73796 | `client/public/audio/emit-generator-1.mp3` |
| 48118 | `client/public/audio/emit-generator-1.webm` |
| 9428 | `client/public/audio/flash-1.mp3` |
| 6974 | `client/public/audio/flash-1.webm` |
| 9428 | `client/public/audio/flash-2.mp3` |
| 7040 | `client/public/audio/flash-2.webm` |
| 21332 | `client/public/audio/frag-1.mp3` |
| 15941 | `client/public/audio/frag-1.webm` |
| 18260 | `client/public/audio/frag-2.mp3` |
| 14216 | `client/public/audio/frag-2.webm` |
| 27860 | `client/public/audio/frag-far-1.mp3` |
| 20545 | `client/public/audio/frag-far-1.webm` |
| 30164 | `client/public/audio/frag-far-2.mp3` |
| 22079 | `client/public/audio/frag-far-2.webm` |
| 5972 | `client/public/audio/gasp-1.mp3` |
| 4644 | `client/public/audio/gasp-1.webm` |
| 5972 | `client/public/audio/gasp-2.mp3` |
| 4632 | `client/public/audio/gasp-2.webm` |
| 2900 | `client/public/audio/gear-1.mp3` |
| 2504 | `client/public/audio/gear-1.webm` |
| 3092 | `client/public/audio/gear-2.mp3` |
| 2474 | `client/public/audio/gear-2.webm` |
| 2900 | `client/public/audio/gear-3.mp3` |
| 2965 | `client/public/audio/gear-3.webm` |
| 2900 | `client/public/audio/gear-4.mp3` |
| 2456 | `client/public/audio/gear-4.webm` |
| 5780 | `client/public/audio/heartbeat-1.mp3` |
| 3840 | `client/public/audio/heartbeat-1.webm` |
| 5780 | `client/public/audio/heartbeat-2.mp3` |
| 3965 | `client/public/audio/heartbeat-2.webm` |
| 5780 | `client/public/audio/heartbeat-3.mp3` |
| 3858 | `client/public/audio/heartbeat-3.webm` |
| 2324 | `client/public/audio/hit-body-1.mp3` |
| 2301 | `client/public/audio/hit-body-1.webm` |
| 2324 | `client/public/audio/hit-body-2.mp3` |
| 2220 | `client/public/audio/hit-body-2.webm` |
| 2324 | `client/public/audio/hit-body-3.mp3` |
| 2272 | `client/public/audio/hit-body-3.webm` |
| 2324 | `client/public/audio/hit-body-4.mp3` |
| 2297 | `client/public/audio/hit-body-4.webm` |
| 3764 | `client/public/audio/hit-confirm-1.mp3` |
| 4457 | `client/public/audio/hit-confirm-1.webm` |
| 5204 | `client/public/audio/hit-head-1.mp3` |
| 4105 | `client/public/audio/hit-head-1.webm` |
| 5204 | `client/public/audio/hit-head-2.mp3` |
| 4201 | `client/public/audio/hit-head-2.webm` |
| 4052 | `client/public/audio/hit-head-3.mp3` |
| 3878 | `client/public/audio/hit-head-3.webm` |
| 10004 | `client/public/audio/hit-kill-1.mp3` |
| 7411 | `client/public/audio/hit-kill-1.webm` |
| 3860 | `client/public/audio/hit-taken-1.mp3` |
| 3015 | `client/public/audio/hit-taken-1.webm` |
| 3860 | `client/public/audio/hit-taken-2.mp3` |
| 3020 | `client/public/audio/hit-taken-2.webm` |
| 3860 | `client/public/audio/hit-taken-3.mp3` |
| 3152 | `client/public/audio/hit-taken-3.webm` |
| 4628 | `client/public/audio/holster-1.mp3` |
| 3581 | `client/public/audio/holster-1.webm` |
| 4436 | `client/public/audio/holster-2.mp3` |
| 4180 | `client/public/audio/holster-2.webm` |
| 3860 | `client/public/audio/imp-dirt-1.mp3` |
| 3328 | `client/public/audio/imp-dirt-1.webm` |
| 3860 | `client/public/audio/imp-dirt-2.mp3` |
| 3241 | `client/public/audio/imp-dirt-2.webm` |
| 3860 | `client/public/audio/imp-dirt-3.mp3` |
| 3321 | `client/public/audio/imp-dirt-3.webm` |
| 3140 | `client/public/audio/imp-flesh-1.mp3` |
| 2869 | `client/public/audio/imp-flesh-1.webm` |
| 3140 | `client/public/audio/imp-flesh-2.mp3` |
| 2810 | `client/public/audio/imp-flesh-2.webm` |
| 3140 | `client/public/audio/imp-flesh-3.mp3` |
| 2781 | `client/public/audio/imp-flesh-3.webm` |
| 4820 | `client/public/audio/imp-glass-1.mp3` |
| 4376 | `client/public/audio/imp-glass-1.webm` |
| 3860 | `client/public/audio/imp-glass-2.mp3` |
| 4209 | `client/public/audio/imp-glass-2.webm` |
| 3860 | `client/public/audio/imp-glass-3.mp3` |
| 3703 | `client/public/audio/imp-glass-3.webm` |
| 4100 | `client/public/audio/imp-metal-1.mp3` |
| 4815 | `client/public/audio/imp-metal-1.webm` |
| 4100 | `client/public/audio/imp-metal-2.mp3` |
| 3726 | `client/public/audio/imp-metal-2.webm` |
| 4100 | `client/public/audio/imp-metal-3.mp3` |
| 3477 | `client/public/audio/imp-metal-3.webm` |
| 3860 | `client/public/audio/imp-plaster-1.mp3` |
| 3336 | `client/public/audio/imp-plaster-1.webm` |
| 3620 | `client/public/audio/imp-plaster-2.mp3` |
| 3058 | `client/public/audio/imp-plaster-2.webm` |
| 3860 | `client/public/audio/imp-plaster-3.mp3` |
| 3206 | `client/public/audio/imp-plaster-3.webm` |
| 3380 | `client/public/audio/imp-rubber-1.mp3` |
| 3337 | `client/public/audio/imp-rubber-1.webm` |
| 3380 | `client/public/audio/imp-rubber-2.mp3` |
| 2848 | `client/public/audio/imp-rubber-2.webm` |
| 3380 | `client/public/audio/imp-rubber-3.mp3` |
| 2906 | `client/public/audio/imp-rubber-3.webm` |
| 3860 | `client/public/audio/imp-sand-1.mp3` |
| 3299 | `client/public/audio/imp-sand-1.webm` |
| 4100 | `client/public/audio/imp-sand-2.mp3` |
| 3307 | `client/public/audio/imp-sand-2.webm` |
| 3860 | `client/public/audio/imp-sand-3.mp3` |
| 3271 | `client/public/audio/imp-sand-3.webm` |
| 1940 | `client/public/audio/imp-soft-1.mp3` |
| 2157 | `client/public/audio/imp-soft-1.webm` |
| 2660 | `client/public/audio/imp-soft-2.mp3` |
| 2643 | `client/public/audio/imp-soft-2.webm` |
| 3140 | `client/public/audio/imp-soft-3.mp3` |
| 3240 | `client/public/audio/imp-soft-3.webm` |
| 3620 | `client/public/audio/imp-stone-1.mp3` |
| 3612 | `client/public/audio/imp-stone-1.webm` |
| 3620 | `client/public/audio/imp-stone-2.mp3` |
| 3714 | `client/public/audio/imp-stone-2.webm` |
| 3620 | `client/public/audio/imp-stone-3.mp3` |
| 3878 | `client/public/audio/imp-stone-3.webm` |
| 3380 | `client/public/audio/imp-wood-1.mp3` |
| 2872 | `client/public/audio/imp-wood-1.webm` |
| 3140 | `client/public/audio/imp-wood-2.mp3` |
| 3048 | `client/public/audio/imp-wood-2.webm` |
| 3380 | `client/public/audio/imp-wood-3.mp3` |
| 2774 | `client/public/audio/imp-wood-3.webm` |
| 2900 | `client/public/audio/judge-close-1.mp3` |
| 2547 | `client/public/audio/judge-close-1.webm` |
| 2900 | `client/public/audio/judge-close-2.mp3` |
| 2418 | `client/public/audio/judge-close-2.webm` |
| 6068 | `client/public/audio/judge-eject-1.mp3` |
| 5222 | `client/public/audio/judge-eject-1.webm` |
| 5780 | `client/public/audio/judge-eject-2.mp3` |
| 4840 | `client/public/audio/judge-eject-2.webm` |
| 2612 | `client/public/audio/judge-load-1.mp3` |
| 2385 | `client/public/audio/judge-load-1.webm` |
| 3764 | `client/public/audio/judge-load-2.mp3` |
| 3458 | `client/public/audio/judge-load-2.webm` |
| 3188 | `client/public/audio/judge-open-1.mp3` |
| 3292 | `client/public/audio/judge-open-1.webm` |
| 2900 | `client/public/audio/judge-open-2.mp3` |
| 2936 | `client/public/audio/judge-open-2.webm` |
| 3092 | `client/public/audio/jump-1.mp3` |
| 2467 | `client/public/audio/jump-1.webm` |
| 2900 | `client/public/audio/jump-2.mp3` |
| 2228 | `client/public/audio/jump-2.webm` |
| 1556 | `client/public/audio/knife-concrete-1.mp3` |
| 1409 | `client/public/audio/knife-concrete-1.webm` |
| 1940 | `client/public/audio/knife-concrete-2.mp3` |
| 1654 | `client/public/audio/knife-concrete-2.webm` |
| 2132 | `client/public/audio/knife-concrete-3.mp3` |
| 1783 | `client/public/audio/knife-concrete-3.webm` |
| 3092 | `client/public/audio/knife-draw-1.mp3` |
| 2486 | `client/public/audio/knife-draw-1.webm` |
| 3092 | `client/public/audio/knife-draw-2.mp3` |
| 2503 | `client/public/audio/knife-draw-2.webm` |
| 2612 | `client/public/audio/knife-flesh-1.mp3` |
| 2659 | `client/public/audio/knife-flesh-1.webm` |
| 2324 | `client/public/audio/knife-flesh-2.mp3` |
| 2283 | `client/public/audio/knife-flesh-2.webm` |
| 2036 | `client/public/audio/knife-flesh-3.mp3` |
| 2120 | `client/public/audio/knife-flesh-3.webm` |
| 6068 | `client/public/audio/knife-kill-1.mp3` |
| 4232 | `client/public/audio/knife-kill-1.webm` |
| 4052 | `client/public/audio/knife-kill-2.mp3` |
| 3225 | `client/public/audio/knife-kill-2.webm` |
| 2516 | `client/public/audio/knife-metal-1.mp3` |
| 2468 | `client/public/audio/knife-metal-1.webm` |
| 3092 | `client/public/audio/knife-metal-2.mp3` |
| 3070 | `client/public/audio/knife-metal-2.webm` |
| 3092 | `client/public/audio/knife-metal-3.mp3` |
| 3042 | `client/public/audio/knife-metal-3.webm` |
| 4340 | `client/public/audio/knife-miss-1.mp3` |
| 3008 | `client/public/audio/knife-miss-1.webm` |
| 2612 | `client/public/audio/knife-miss-2.mp3` |
| 2190 | `client/public/audio/knife-miss-2.webm` |
| 4628 | `client/public/audio/knife-miss-3.mp3` |
| 3126 | `client/public/audio/knife-miss-3.webm` |
| 2132 | `client/public/audio/knife-stab-1.mp3` |
| 1808 | `client/public/audio/knife-stab-1.webm` |
| 3092 | `client/public/audio/knife-stab-2.mp3` |
| 2490 | `client/public/audio/knife-stab-2.webm` |
| 3092 | `client/public/audio/knife-stab-3.mp3` |
| 2441 | `client/public/audio/knife-stab-3.webm` |
| 4916 | `client/public/audio/knife-swing-1.mp3` |
| 3861 | `client/public/audio/knife-swing-1.webm` |
| 4916 | `client/public/audio/knife-swing-2.mp3` |
| 3987 | `client/public/audio/knife-swing-2.webm` |
| 4916 | `client/public/audio/knife-swing-3.mp3` |
| 3600 | `client/public/audio/knife-swing-3.webm` |
| 2324 | `client/public/audio/knife-wood-1.mp3` |
| 2238 | `client/public/audio/knife-wood-1.webm` |
| 2324 | `client/public/audio/knife-wood-2.mp3` |
| 1855 | `client/public/audio/knife-wood-2.webm` |
| 2132 | `client/public/audio/knife-wood-3.mp3` |
| 1812 | `client/public/audio/knife-wood-3.webm` |
| 2900 | `client/public/audio/knife-world-1.mp3` |
| 3101 | `client/public/audio/knife-world-1.webm` |
| 2900 | `client/public/audio/knife-world-2.mp3` |
| 2883 | `client/public/audio/knife-world-2.webm` |
| 1940 | `client/public/audio/land-concrete-1.mp3` |
| 2294 | `client/public/audio/land-concrete-1.webm` |
| 1940 | `client/public/audio/land-concrete-2.mp3` |
| 2279 | `client/public/audio/land-concrete-2.webm` |
| 4052 | `client/public/audio/land-dirt-1.mp3` |
| 3360 | `client/public/audio/land-dirt-1.webm` |
| 3860 | `client/public/audio/land-dirt-2.mp3` |
| 3094 | `client/public/audio/land-dirt-2.webm` |
| 4244 | `client/public/audio/land-gravel-1.mp3` |
| 3447 | `client/public/audio/land-gravel-1.webm` |
| 4244 | `client/public/audio/land-gravel-2.mp3` |
| 3424 | `client/public/audio/land-gravel-2.webm` |
| 2516 | `client/public/audio/land-metal-1.mp3` |
| 2072 | `client/public/audio/land-metal-1.webm` |
| 2900 | `client/public/audio/land-metal-2.mp3` |
| 2299 | `client/public/audio/land-metal-2.webm` |
| 4052 | `client/public/audio/land-sand-1.mp3` |
| 3360 | `client/public/audio/land-sand-1.webm` |
| 4052 | `client/public/audio/land-sand-2.mp3` |
| 3258 | `client/public/audio/land-sand-2.webm` |
| 4052 | `client/public/audio/land-sand-3.mp3` |
| 3348 | `client/public/audio/land-sand-3.webm` |
| 2516 | `client/public/audio/land-soft-1.mp3` |
| 2124 | `client/public/audio/land-soft-1.webm` |
| 2324 | `client/public/audio/land-soft-2.mp3` |
| 2400 | `client/public/audio/land-soft-2.webm` |
| 3860 | `client/public/audio/land-thud-1.mp3` |
| 3014 | `client/public/audio/land-thud-1.webm` |
| 3380 | `client/public/audio/land-thud-2.mp3` |
| 2694 | `client/public/audio/land-thud-2.webm` |
| 2324 | `client/public/audio/land-tile-1.mp3` |
| 2458 | `client/public/audio/land-tile-1.webm` |
| 2324 | `client/public/audio/land-tile-2.mp3` |
| 1894 | `client/public/audio/land-tile-2.webm` |
| 2516 | `client/public/audio/land-wood-1.mp3` |
| 2090 | `client/public/audio/land-wood-1.webm` |
| 2708 | `client/public/audio/land-wood-2.mp3` |
| 2506 | `client/public/audio/land-wood-2.webm` |
| 4052 | `client/public/audio/lmg-charge-1.mp3` |
| 3250 | `client/public/audio/lmg-charge-1.webm` |
| 4052 | `client/public/audio/lmg-charge-2.mp3` |
| 3236 | `client/public/audio/lmg-charge-2.webm` |
| 6260 | `client/public/audio/medal-first-blood-1.mp3` |
| 3360 | `client/public/audio/medal-first-blood-1.webm` |
| 7220 | `client/public/audio/medal-first-blood-2.mp3` |
| 3822 | `client/public/audio/medal-first-blood-2.webm` |
| 5540 | `client/public/audio/medal-first-blood-3.mp3` |
| 2983 | `client/public/audio/medal-first-blood-3.webm` |
| 5540 | `client/public/audio/medal-headshot-1.mp3` |
| 3875 | `client/public/audio/medal-headshot-1.webm` |
| 4580 | `client/public/audio/medal-headshot-2.mp3` |
| 2688 | `client/public/audio/medal-headshot-2.webm` |
| 3140 | `client/public/audio/medal-headshot-3.mp3` |
| 1926 | `client/public/audio/medal-headshot-3.webm` |
| 14660 | `client/public/audio/medal-longshot-1.mp3` |
| 8355 | `client/public/audio/medal-longshot-1.webm` |
| 7700 | `client/public/audio/medal-longshot-2.mp3` |
| 4425 | `client/public/audio/medal-longshot-2.webm` |
| 3620 | `client/public/audio/medal-longshot-3.mp3` |
| 2503 | `client/public/audio/medal-longshot-3.webm` |
| 4820 | `client/public/audio/medal-revenge-1.mp3` |
| 2700 | `client/public/audio/medal-revenge-1.webm` |
| 4580 | `client/public/audio/medal-revenge-2.mp3` |
| 2831 | `client/public/audio/medal-revenge-2.webm` |
| 5060 | `client/public/audio/medal-revenge-3.mp3` |
| 2493 | `client/public/audio/medal-revenge-3.webm` |
| 4100 | `client/public/audio/medal-shutdown-1.mp3` |
| 2283 | `client/public/audio/medal-shutdown-1.webm` |
| 4340 | `client/public/audio/medal-shutdown-2.mp3` |
| 2326 | `client/public/audio/medal-shutdown-2.webm` |
| 6260 | `client/public/audio/medal-shutdown-3.mp3` |
| 3280 | `client/public/audio/medal-shutdown-3.webm` |
| 2324 | `client/public/audio/p9-mag-in-1.mp3` |
| 2262 | `client/public/audio/p9-mag-in-1.webm` |
| 2612 | `client/public/audio/p9-mag-in-2.mp3` |
| 2343 | `client/public/audio/p9-mag-in-2.webm` |
| 2612 | `client/public/audio/p9-mag-out-1.mp3` |
| 2040 | `client/public/audio/p9-mag-out-1.webm` |
| 4628 | `client/public/audio/p9-mag-out-2.mp3` |
| 4264 | `client/public/audio/p9-mag-out-2.webm` |
| 2612 | `client/public/audio/p9-slide-1.mp3` |
| 2570 | `client/public/audio/p9-slide-1.webm` |
| 4052 | `client/public/audio/p9-slide-2.mp3` |
| 3357 | `client/public/audio/p9-slide-2.webm` |
| 3092 | `client/public/audio/pin-pull-1.mp3` |
| 2349 | `client/public/audio/pin-pull-1.webm` |
| 3284 | `client/public/audio/pin-pull-2.mp3` |
| 2534 | `client/public/audio/pin-pull-2.webm` |
| 2132 | `client/public/audio/pistol-charge-1.mp3` |
| 1725 | `client/public/audio/pistol-charge-1.webm` |
| 2132 | `client/public/audio/pistol-charge-2.mp3` |
| 1752 | `client/public/audio/pistol-charge-2.webm` |
| 4436 | `client/public/audio/pump-1.mp3` |
| 3784 | `client/public/audio/pump-1.webm` |
| 4436 | `client/public/audio/pump-2.mp3` |
| 4072 | `client/public/audio/pump-2.webm` |
| 4436 | `client/public/audio/pump-3.mp3` |
| 3731 | `client/public/audio/pump-3.webm` |
| 5780 | `client/public/audio/respawn-1.mp3` |
| 4701 | `client/public/audio/respawn-1.webm` |
| 3860 | `client/public/audio/ricochet-1.mp3` |
| 3430 | `client/public/audio/ricochet-1.webm` |
| 3860 | `client/public/audio/ricochet-2.mp3` |
| 3369 | `client/public/audio/ricochet-2.webm` |
| 3860 | `client/public/audio/ricochet-3.mp3` |
| 3393 | `client/public/audio/ricochet-3.webm` |
| 3620 | `client/public/audio/ricochet-4.mp3` |
| 3305 | `client/public/audio/ricochet-4.webm` |
| 3476 | `client/public/audio/rifle-charge-1.mp3` |
| 2718 | `client/public/audio/rifle-charge-1.webm` |
| 3476 | `client/public/audio/rifle-charge-2.mp3` |
| 2677 | `client/public/audio/rifle-charge-2.webm` |
| 1748 | `client/public/audio/rifle-mag-in-1.mp3` |
| 1520 | `client/public/audio/rifle-mag-in-1.webm` |
| 1940 | `client/public/audio/rifle-mag-in-2.mp3` |
| 1626 | `client/public/audio/rifle-mag-in-2.webm` |
| 2132 | `client/public/audio/rifle-mag-in-3.mp3` |
| 2208 | `client/public/audio/rifle-mag-in-3.webm` |
| 1748 | `client/public/audio/rifle-mag-out-1.mp3` |
| 1662 | `client/public/audio/rifle-mag-out-1.webm` |
| 1556 | `client/public/audio/rifle-mag-out-2.mp3` |
| 1650 | `client/public/audio/rifle-mag-out-2.webm` |
| 2132 | `client/public/audio/rifle-release-1.mp3` |
| 1719 | `client/public/audio/rifle-release-1.webm` |
| 2132 | `client/public/audio/rifle-release-2.mp3` |
| 1661 | `client/public/audio/rifle-release-2.webm` |
| 1940 | `client/public/audio/shell-insert-1.mp3` |
| 2124 | `client/public/audio/shell-insert-1.webm` |
| 1748 | `client/public/audio/shell-insert-2.mp3` |
| 1987 | `client/public/audio/shell-insert-2.webm` |
| 2132 | `client/public/audio/shell-insert-3.mp3` |
| 1667 | `client/public/audio/shell-insert-3.webm` |
| 1940 | `client/public/audio/shell-insert-4.mp3` |
| 1501 | `client/public/audio/shell-insert-4.webm` |
| 4340 | `client/public/audio/shell-pistol-hard-1.mp3` |
| 4034 | `client/public/audio/shell-pistol-hard-1.webm` |
| 4340 | `client/public/audio/shell-pistol-hard-2.mp3` |
| 3989 | `client/public/audio/shell-pistol-hard-2.webm` |
| 4340 | `client/public/audio/shell-pistol-hard-3.mp3` |
| 4244 | `client/public/audio/shell-pistol-hard-3.webm` |
| 5060 | `client/public/audio/shell-pistol-metal-1.mp3` |
| 5163 | `client/public/audio/shell-pistol-metal-1.webm` |
| 5060 | `client/public/audio/shell-pistol-metal-2.mp3` |
| 5072 | `client/public/audio/shell-pistol-metal-2.webm` |
| 5060 | `client/public/audio/shell-pistol-metal-3.mp3` |
| 5059 | `client/public/audio/shell-pistol-metal-3.webm` |
| 4340 | `client/public/audio/shell-pistol-wood-1.mp3` |
| 3361 | `client/public/audio/shell-pistol-wood-1.webm` |
| 4340 | `client/public/audio/shell-pistol-wood-2.mp3` |
| 3476 | `client/public/audio/shell-pistol-wood-2.webm` |
| 4340 | `client/public/audio/shell-pistol-wood-3.mp3` |
| 3536 | `client/public/audio/shell-pistol-wood-3.webm` |
| 4580 | `client/public/audio/shell-rifle-hard-1.mp3` |
| 4400 | `client/public/audio/shell-rifle-hard-1.webm` |
| 4580 | `client/public/audio/shell-rifle-hard-2.mp3` |
| 5049 | `client/public/audio/shell-rifle-hard-2.webm` |
| 4580 | `client/public/audio/shell-rifle-hard-3.mp3` |
| 4219 | `client/public/audio/shell-rifle-hard-3.webm` |
| 5300 | `client/public/audio/shell-rifle-metal-1.mp3` |
| 5606 | `client/public/audio/shell-rifle-metal-1.webm` |
| 5300 | `client/public/audio/shell-rifle-metal-2.mp3` |
| 5491 | `client/public/audio/shell-rifle-metal-2.webm` |
| 5300 | `client/public/audio/shell-rifle-metal-3.mp3` |
| 5665 | `client/public/audio/shell-rifle-metal-3.webm` |
| 4580 | `client/public/audio/shell-rifle-wood-1.mp3` |
| 4048 | `client/public/audio/shell-rifle-wood-1.webm` |
| 4580 | `client/public/audio/shell-rifle-wood-2.mp3` |
| 4033 | `client/public/audio/shell-rifle-wood-2.webm` |
| 4580 | `client/public/audio/shell-rifle-wood-3.mp3` |
| 4370 | `client/public/audio/shell-rifle-wood-3.webm` |
| 4820 | `client/public/audio/shell-shotgun-hard-1.mp3` |
| 3268 | `client/public/audio/shell-shotgun-hard-1.webm` |
| 4820 | `client/public/audio/shell-shotgun-hard-2.mp3` |
| 3502 | `client/public/audio/shell-shotgun-hard-2.webm` |
| 4820 | `client/public/audio/shell-shotgun-hard-3.mp3` |
| 3735 | `client/public/audio/shell-shotgun-hard-3.webm` |
| 4820 | `client/public/audio/shell-shotgun-metal-1.mp3` |
| 4470 | `client/public/audio/shell-shotgun-metal-1.webm` |
| 4820 | `client/public/audio/shell-shotgun-metal-2.mp3` |
| 3297 | `client/public/audio/shell-shotgun-metal-2.webm` |
| 4580 | `client/public/audio/shell-shotgun-metal-3.mp3` |
| 3644 | `client/public/audio/shell-shotgun-metal-3.webm` |
| 4820 | `client/public/audio/shell-shotgun-wood-1.mp3` |
| 4467 | `client/public/audio/shell-shotgun-wood-1.webm` |
| 4820 | `client/public/audio/shell-shotgun-wood-2.mp3` |
| 5202 | `client/public/audio/shell-shotgun-wood-2.webm` |
| 4820 | `client/public/audio/shell-shotgun-wood-3.mp3` |
| 4721 | `client/public/audio/shell-shotgun-wood-3.webm` |
| 4628 | `client/public/audio/shot-bulwark-1.mp3` |
| 3806 | `client/public/audio/shot-bulwark-1.webm` |
| 4628 | `client/public/audio/shot-bulwark-2.mp3` |
| 3788 | `client/public/audio/shot-bulwark-2.webm` |
| 4628 | `client/public/audio/shot-bulwark-3.mp3` |
| 3772 | `client/public/audio/shot-bulwark-3.webm` |
| 8084 | `client/public/audio/shot-cinder-1.mp3` |
| 5132 | `client/public/audio/shot-cinder-1.webm` |
| 7796 | `client/public/audio/shot-cinder-2.mp3` |
| 5025 | `client/public/audio/shot-cinder-2.webm` |
| 8372 | `client/public/audio/shot-cinder-3.mp3` |
| 5022 | `client/public/audio/shot-cinder-3.webm` |
| 8372 | `client/public/audio/shot-hammer-1.mp3` |
| 6006 | `client/public/audio/shot-hammer-1.webm` |
| 8084 | `client/public/audio/shot-hammer-2.mp3` |
| 5889 | `client/public/audio/shot-hammer-2.webm` |
| 8660 | `client/public/audio/shot-hammer-3.mp3` |
| 5827 | `client/public/audio/shot-hammer-3.webm` |
| 7220 | `client/public/audio/shot-judge-1.mp3` |
| 4572 | `client/public/audio/shot-judge-1.webm` |
| 7220 | `client/public/audio/shot-judge-2.mp3` |
| 4483 | `client/public/audio/shot-judge-2.webm` |
| 7220 | `client/public/audio/shot-judge-3.mp3` |
| 4644 | `client/public/audio/shot-judge-3.webm` |
| 4916 | `client/public/audio/shot-kr7-1.mp3` |
| 3589 | `client/public/audio/shot-kr7-1.webm` |
| 4916 | `client/public/audio/shot-kr7-2.mp3` |
| 3391 | `client/public/audio/shot-kr7-2.webm` |
| 5204 | `client/public/audio/shot-kr7-3.mp3` |
| 3577 | `client/public/audio/shot-kr7-3.webm` |
| 12404 | `client/public/audio/shot-longbow-1.mp3` |
| 7601 | `client/public/audio/shot-longbow-1.webm` |
| 12404 | `client/public/audio/shot-longbow-2.mp3` |
| 7738 | `client/public/audio/shot-longbow-2.webm` |
| 12404 | `client/public/audio/shot-longbow-3.mp3` |
| 7694 | `client/public/audio/shot-longbow-3.webm` |
| 4628 | `client/public/audio/shot-mantis-1.mp3` |
| 3635 | `client/public/audio/shot-mantis-1.webm` |
| 4628 | `client/public/audio/shot-mantis-2.mp3` |
| 3478 | `client/public/audio/shot-mantis-2.webm` |
| 4916 | `client/public/audio/shot-mantis-3.mp3` |
| 3590 | `client/public/audio/shot-mantis-3.webm` |
| 8372 | `client/public/audio/shot-meridian-1.mp3` |
| 5456 | `client/public/audio/shot-meridian-1.webm` |
| 8084 | `client/public/audio/shot-meridian-2.mp3` |
| 5254 | `client/public/audio/shot-meridian-2.webm` |
| 8660 | `client/public/audio/shot-meridian-3.mp3` |
| 5263 | `client/public/audio/shot-meridian-3.webm` |
| 4340 | `client/public/audio/shot-p9-1.mp3` |
| 3017 | `client/public/audio/shot-p9-1.webm` |
| 4052 | `client/public/audio/shot-p9-2.mp3` |
| 3080 | `client/public/audio/shot-p9-2.webm` |
| 4340 | `client/public/audio/shot-p9-3.mp3` |
| 3039 | `client/public/audio/shot-p9-3.webm` |
| 3764 | `client/public/audio/shot-vesper-1.mp3` |
| 2740 | `client/public/audio/shot-vesper-1.webm` |
| 3764 | `client/public/audio/shot-vesper-2.mp3` |
| 2729 | `client/public/audio/shot-vesper-2.webm` |
| 3764 | `client/public/audio/shot-vesper-3.mp3` |
| 2702 | `client/public/audio/shot-vesper-3.webm` |
| 6356 | `client/public/audio/shot-warden-1.mp3` |
| 4451 | `client/public/audio/shot-warden-1.webm` |
| 6356 | `client/public/audio/shot-warden-2.mp3` |
| 4291 | `client/public/audio/shot-warden-2.webm` |
| 6644 | `client/public/audio/shot-warden-3.mp3` |
| 4367 | `client/public/audio/shot-warden-3.webm` |
| 8276 | `client/public/audio/slide-1.mp3` |
| 6471 | `client/public/audio/slide-1.webm` |
| 8276 | `client/public/audio/slide-2.mp3` |
| 6504 | `client/public/audio/slide-2.webm` |
| 3092 | `client/public/audio/smg-charge-1.mp3` |
| 2507 | `client/public/audio/smg-charge-1.webm` |
| 3092 | `client/public/audio/smg-charge-2.mp3` |
| 3117 | `client/public/audio/smg-charge-2.webm` |
| 2708 | `client/public/audio/smg-mag-in-1.mp3` |
| 2156 | `client/public/audio/smg-mag-in-1.webm` |
| 1748 | `client/public/audio/smg-mag-in-2.mp3` |
| 1497 | `client/public/audio/smg-mag-in-2.webm` |
| 2708 | `client/public/audio/smg-mag-out-1.mp3` |
| 2562 | `client/public/audio/smg-mag-out-1.webm` |
| 1556 | `client/public/audio/smg-mag-out-2.mp3` |
| 1324 | `client/public/audio/smg-mag-out-2.webm` |
| 21332 | `client/public/audio/smoke-1.mp3` |
| 17627 | `client/public/audio/smoke-1.webm` |
| 1556 | `client/public/audio/step-concrete-1.mp3` |
| 1680 | `client/public/audio/step-concrete-1.webm` |
| 1556 | `client/public/audio/step-concrete-2.mp3` |
| 1274 | `client/public/audio/step-concrete-2.webm` |
| 1364 | `client/public/audio/step-concrete-3.mp3` |
| 1250 | `client/public/audio/step-concrete-3.webm` |
| 1556 | `client/public/audio/step-concrete-4.mp3` |
| 1388 | `client/public/audio/step-concrete-4.webm` |
| 1748 | `client/public/audio/step-concrete-5.mp3` |
| 1418 | `client/public/audio/step-concrete-5.webm` |
| 1940 | `client/public/audio/step-concrete-6.mp3` |
| 1609 | `client/public/audio/step-concrete-6.webm` |
| 3092 | `client/public/audio/step-dirt-1.mp3` |
| 2350 | `client/public/audio/step-dirt-1.webm` |
| 3092 | `client/public/audio/step-dirt-2.mp3` |
| 2382 | `client/public/audio/step-dirt-2.webm` |
| 3092 | `client/public/audio/step-dirt-3.mp3` |
| 2416 | `client/public/audio/step-dirt-3.webm` |
| 3092 | `client/public/audio/step-dirt-4.mp3` |
| 2356 | `client/public/audio/step-dirt-4.webm` |
| 3092 | `client/public/audio/step-dirt-5.mp3` |
| 2379 | `client/public/audio/step-dirt-5.webm` |
| 3092 | `client/public/audio/step-dirt-6.mp3` |
| 2408 | `client/public/audio/step-dirt-6.webm` |
| 2900 | `client/public/audio/step-gravel-1.mp3` |
| 2378 | `client/public/audio/step-gravel-1.webm` |
| 3092 | `client/public/audio/step-gravel-2.mp3` |
| 2393 | `client/public/audio/step-gravel-2.webm` |
| 2708 | `client/public/audio/step-gravel-3.mp3` |
| 2208 | `client/public/audio/step-gravel-3.webm` |
| 3092 | `client/public/audio/step-gravel-4.mp3` |
| 2430 | `client/public/audio/step-gravel-4.webm` |
| 3092 | `client/public/audio/step-gravel-5.mp3` |
| 2445 | `client/public/audio/step-gravel-5.webm` |
| 2708 | `client/public/audio/step-gravel-6.mp3` |
| 2287 | `client/public/audio/step-gravel-6.webm` |
| 1940 | `client/public/audio/step-metal-1.mp3` |
| 1638 | `client/public/audio/step-metal-1.webm` |
| 1940 | `client/public/audio/step-metal-2.mp3` |
| 1606 | `client/public/audio/step-metal-2.webm` |
| 1940 | `client/public/audio/step-metal-3.mp3` |
| 1627 | `client/public/audio/step-metal-3.webm` |
| 1748 | `client/public/audio/step-metal-4.mp3` |
| 1541 | `client/public/audio/step-metal-4.webm` |
| 1748 | `client/public/audio/step-metal-5.mp3` |
| 1514 | `client/public/audio/step-metal-5.webm` |
| 1940 | `client/public/audio/step-metal-6.mp3` |
| 1560 | `client/public/audio/step-metal-6.webm` |
| 3092 | `client/public/audio/step-sand-1.mp3` |
| 2530 | `client/public/audio/step-sand-1.webm` |
| 3092 | `client/public/audio/step-sand-2.mp3` |
| 2569 | `client/public/audio/step-sand-2.webm` |
| 3092 | `client/public/audio/step-sand-3.mp3` |
| 2565 | `client/public/audio/step-sand-3.webm` |
| 3092 | `client/public/audio/step-sand-4.mp3` |
| 2528 | `client/public/audio/step-sand-4.webm` |
| 3092 | `client/public/audio/step-sand-5.mp3` |
| 2567 | `client/public/audio/step-sand-5.webm` |
| 3092 | `client/public/audio/step-sand-6.mp3` |
| 2547 | `client/public/audio/step-sand-6.webm` |
| 1940 | `client/public/audio/step-soft-1.mp3` |
| 1611 | `client/public/audio/step-soft-1.webm` |
| 1748 | `client/public/audio/step-soft-2.mp3` |
| 1515 | `client/public/audio/step-soft-2.webm` |
| 1940 | `client/public/audio/step-soft-3.mp3` |
| 1615 | `client/public/audio/step-soft-3.webm` |
| 1940 | `client/public/audio/step-soft-4.mp3` |
| 1654 | `client/public/audio/step-soft-4.webm` |
| 2132 | `client/public/audio/step-soft-5.mp3` |
| 2002 | `client/public/audio/step-soft-5.webm` |
| 1940 | `client/public/audio/step-soft-6.mp3` |
| 1573 | `client/public/audio/step-soft-6.webm` |
| 2132 | `client/public/audio/step-tile-1.mp3` |
| 2083 | `client/public/audio/step-tile-1.webm` |
| 1940 | `client/public/audio/step-tile-2.mp3` |
| 2043 | `client/public/audio/step-tile-2.webm` |
| 1748 | `client/public/audio/step-tile-3.mp3` |
| 1525 | `client/public/audio/step-tile-3.webm` |
| 1748 | `client/public/audio/step-tile-4.mp3` |
| 1474 | `client/public/audio/step-tile-4.webm` |
| 1940 | `client/public/audio/step-tile-5.mp3` |
| 1605 | `client/public/audio/step-tile-5.webm` |
| 2516 | `client/public/audio/step-tile-6.mp3` |
| 2104 | `client/public/audio/step-tile-6.webm` |
| 2132 | `client/public/audio/step-wood-1.mp3` |
| 2039 | `client/public/audio/step-wood-1.webm` |
| 1556 | `client/public/audio/step-wood-2.mp3` |
| 1283 | `client/public/audio/step-wood-2.webm` |
| 2132 | `client/public/audio/step-wood-3.mp3` |
| 1761 | `client/public/audio/step-wood-3.webm` |
| 1940 | `client/public/audio/step-wood-4.mp3` |
| 1611 | `client/public/audio/step-wood-4.webm` |
| 1748 | `client/public/audio/step-wood-5.mp3` |
| 1389 | `client/public/audio/step-wood-5.webm` |
| 1940 | `client/public/audio/step-wood-6.mp3` |
| 1619 | `client/public/audio/step-wood-6.webm` |
| 4052 | `client/public/audio/sting-announce-1.mp3` |
| 2761 | `client/public/audio/sting-announce-1.webm` |
| 3764 | `client/public/audio/sting-announce-2.mp3` |
| 2180 | `client/public/audio/sting-announce-2.webm` |
| 3764 | `client/public/audio/sting-announce-3.mp3` |
| 1993 | `client/public/audio/sting-announce-3.webm` |
| 6644 | `client/public/audio/sting-announce-bad-1.mp3` |
| 3666 | `client/public/audio/sting-announce-bad-1.webm` |
| 6644 | `client/public/audio/sting-announce-bad-2.mp3` |
| 3691 | `client/public/audio/sting-announce-bad-2.webm` |
| 6644 | `client/public/audio/sting-announce-bad-3.mp3` |
| 3680 | `client/public/audio/sting-announce-bad-3.webm` |
| 7220 | `client/public/audio/sting-announce-good-1.mp3` |
| 4418 | `client/public/audio/sting-announce-good-1.webm` |
| 7220 | `client/public/audio/sting-announce-good-2.mp3` |
| 3909 | `client/public/audio/sting-announce-good-2.webm` |
| 7220 | `client/public/audio/sting-announce-good-3.mp3` |
| 3909 | `client/public/audio/sting-announce-good-3.webm` |
| 3860 | `client/public/audio/sting-countdown-1.mp3` |
| 2535 | `client/public/audio/sting-countdown-1.webm` |
| 3860 | `client/public/audio/sting-countdown-2.mp3` |
| 2513 | `client/public/audio/sting-countdown-2.webm` |
| 3860 | `client/public/audio/sting-countdown-3.mp3` |
| 2645 | `client/public/audio/sting-countdown-3.webm` |
| 3380 | `client/public/audio/sting-countdown-final-1.mp3` |
| 2506 | `client/public/audio/sting-countdown-final-1.webm` |
| 3380 | `client/public/audio/sting-countdown-final-2.mp3` |
| 2504 | `client/public/audio/sting-countdown-final-2.webm` |
| 3380 | `client/public/audio/sting-countdown-final-3.mp3` |
| 2432 | `client/public/audio/sting-countdown-final-3.webm` |
| 17300 | `client/public/audio/sting-death-1.mp3` |
| 8707 | `client/public/audio/sting-death-1.webm` |
| 15860 | `client/public/audio/sting-death-2.mp3` |
| 7872 | `client/public/audio/sting-death-2.webm` |
| 10100 | `client/public/audio/sting-death-3.mp3` |
| 4997 | `client/public/audio/sting-death-3.webm` |
| 62612 | `client/public/audio/sting-defeat-1.mp3` |
| 42769 | `client/public/audio/sting-defeat-1.webm` |
| 15284 | `client/public/audio/sting-draw-1.mp3` |
| 13744 | `client/public/audio/sting-draw-1.webm` |
| 15284 | `client/public/audio/sting-draw-2.mp3` |
| 11494 | `client/public/audio/sting-draw-2.webm` |
| 15284 | `client/public/audio/sting-draw-3.mp3` |
| 8391 | `client/public/audio/sting-draw-3.webm` |
| 18740 | `client/public/audio/sting-medal-1.mp3` |
| 11106 | `client/public/audio/sting-medal-1.webm` |
| 20180 | `client/public/audio/sting-medal-2.mp3` |
| 10982 | `client/public/audio/sting-medal-2.webm` |
| 9236 | `client/public/audio/sting-medal-3.mp3` |
| 5144 | `client/public/audio/sting-medal-3.webm` |
| 14132 | `client/public/audio/sting-medal-big-1.mp3` |
| 7327 | `client/public/audio/sting-medal-big-1.webm` |
| 14132 | `client/public/audio/sting-medal-big-2.mp3` |
| 7288 | `client/public/audio/sting-medal-big-2.webm` |
| 14132 | `client/public/audio/sting-medal-big-3.mp3` |
| 7872 | `client/public/audio/sting-medal-big-3.webm` |
| 2180 | `client/public/audio/sting-score-1.mp3` |
| 1315 | `client/public/audio/sting-score-1.webm` |
| 3380 | `client/public/audio/sting-score-2.mp3` |
| 1911 | `client/public/audio/sting-score-2.webm` |
| 1700 | `client/public/audio/sting-score-3.mp3` |
| 1168 | `client/public/audio/sting-score-3.webm` |
| 39572 | `client/public/audio/sting-start-1.mp3` |
| 27929 | `client/public/audio/sting-start-1.webm` |
| 11828 | `client/public/audio/sting-sweep-1.mp3` |
| 8653 | `client/public/audio/sting-sweep-1.webm` |
| 11828 | `client/public/audio/sting-sweep-2.mp3` |
| 9120 | `client/public/audio/sting-sweep-2.webm` |
| 11828 | `client/public/audio/sting-sweep-3.mp3` |
| 8022 | `client/public/audio/sting-sweep-3.webm` |
| 11828 | `client/public/audio/sting-sweep-enemy-1.mp3` |
| 6233 | `client/public/audio/sting-sweep-enemy-1.webm` |
| 11828 | `client/public/audio/sting-sweep-enemy-2.mp3` |
| 6647 | `client/public/audio/sting-sweep-enemy-2.webm` |
| 11828 | `client/public/audio/sting-sweep-enemy-3.mp3` |
| 6444 | `client/public/audio/sting-sweep-enemy-3.webm` |
| 58772 | `client/public/audio/sting-victory-1.mp3` |
| 44231 | `client/public/audio/sting-victory-1.webm` |
| 2900 | `client/public/audio/streak-2-1.mp3` |
| 1568 | `client/public/audio/streak-2-1.webm` |
| 3140 | `client/public/audio/streak-2-2.mp3` |
| 1734 | `client/public/audio/streak-2-2.webm` |
| 2900 | `client/public/audio/streak-2-3.mp3` |
| 1589 | `client/public/audio/streak-2-3.webm` |
| 3140 | `client/public/audio/streak-3-1.mp3` |
| 1876 | `client/public/audio/streak-3-1.webm` |
| 3140 | `client/public/audio/streak-3-2.mp3` |
| 1816 | `client/public/audio/streak-3-2.webm` |
| 2900 | `client/public/audio/streak-3-3.mp3` |
| 1649 | `client/public/audio/streak-3-3.webm` |
| 6020 | `client/public/audio/streak-4-1.mp3` |
| 2799 | `client/public/audio/streak-4-1.webm` |
| 6020 | `client/public/audio/streak-4-2.mp3` |
| 2732 | `client/public/audio/streak-4-2.webm` |
| 4580 | `client/public/audio/streak-4-3.mp3` |
| 2824 | `client/public/audio/streak-4-3.webm` |
| 7220 | `client/public/audio/streak-5-1.mp3` |
| 3709 | `client/public/audio/streak-5-1.webm` |
| 6020 | `client/public/audio/streak-5-2.mp3` |
| 3169 | `client/public/audio/streak-5-2.webm` |
| 6740 | `client/public/audio/streak-5-3.mp3` |
| 3558 | `client/public/audio/streak-5-3.webm` |
| 7940 | `client/public/audio/streak-7-1.mp3` |
| 4103 | `client/public/audio/streak-7-1.webm` |
| 7700 | `client/public/audio/streak-7-2.mp3` |
| 3916 | `client/public/audio/streak-7-2.webm` |
| 3380 | `client/public/audio/streak-7-3.mp3` |
| 1767 | `client/public/audio/streak-7-3.webm` |
| 3860 | `client/public/audio/throw-1.mp3` |
| 3008 | `client/public/audio/throw-1.webm` |
| 3860 | `client/public/audio/throw-2.mp3` |
| 3105 | `client/public/audio/throw-2.webm` |
| 3668 | `client/public/audio/throw-3.mp3` |
| 2984 | `client/public/audio/throw-3.webm` |
| 42548 | `client/public/audio/tinnitus-1.mp3` |
| 55997 | `client/public/audio/tinnitus-1.webm` |
| 1748 | `client/public/audio/ui-back-1.mp3` |
| 2075 | `client/public/audio/ui-back-1.webm` |
| 2036 | `client/public/audio/ui-back-2.mp3` |
| 2233 | `client/public/audio/ui-back-2.webm` |
| 1748 | `client/public/audio/ui-back-3.mp3` |
| 2082 | `client/public/audio/ui-back-3.webm` |
| 2036 | `client/public/audio/ui-back-4.mp3` |
| 2399 | `client/public/audio/ui-back-4.webm` |
| 1460 | `client/public/audio/ui-click-1.mp3` |
| 1344 | `client/public/audio/ui-click-1.webm` |
| 1460 | `client/public/audio/ui-click-2.mp3` |
| 1395 | `client/public/audio/ui-click-2.webm` |
| 3764 | `client/public/audio/ui-click-3.mp3` |
| 3233 | `client/public/audio/ui-click-3.webm` |
| 3764 | `client/public/audio/ui-click-4.mp3` |
| 3298 | `client/public/audio/ui-click-4.webm` |
| 2900 | `client/public/audio/ui-complete-1.mp3` |
| 2275 | `client/public/audio/ui-complete-1.webm` |
| 1700 | `client/public/audio/ui-complete-2.mp3` |
| 1075 | `client/public/audio/ui-complete-2.webm` |
| 2900 | `client/public/audio/ui-complete-3.mp3` |
| 1700 | `client/public/audio/ui-complete-3.webm` |
| 4628 | `client/public/audio/ui-confirm-1.mp3` |
| 4118 | `client/public/audio/ui-confirm-1.webm` |
| 7508 | `client/public/audio/ui-confirm-2.mp3` |
| 5575 | `client/public/audio/ui-confirm-2.webm` |
| 4340 | `client/public/audio/ui-confirm-3.mp3` |
| 3467 | `client/public/audio/ui-confirm-3.webm` |
| 6644 | `client/public/audio/ui-confirm-4.mp3` |
| 5317 | `client/public/audio/ui-confirm-4.webm` |
| 2036 | `client/public/audio/ui-error-1.mp3` |
| 2566 | `client/public/audio/ui-error-1.webm` |
| 5780 | `client/public/audio/ui-error-2.mp3` |
| 4318 | `client/public/audio/ui-error-2.webm` |
| 2900 | `client/public/audio/ui-error-3.mp3` |
| 3296 | `client/public/audio/ui-error-3.webm` |
| 2900 | `client/public/audio/ui-error-4.mp3` |
| 3099 | `client/public/audio/ui-error-4.webm` |
| 1172 | `client/public/audio/ui-hover-1.mp3` |
| 1127 | `client/public/audio/ui-hover-1.webm` |
| 1172 | `client/public/audio/ui-hover-2.mp3` |
| 1458 | `client/public/audio/ui-hover-2.webm` |
| 1172 | `client/public/audio/ui-hover-3.mp3` |
| 1409 | `client/public/audio/ui-hover-3.webm` |
| 23444 | `client/public/audio/ui-levelup-1.mp3` |
| 17453 | `client/public/audio/ui-levelup-1.webm` |
| 1172 | `client/public/audio/ui-tick-1.mp3` |
| 1456 | `client/public/audio/ui-tick-1.webm` |
| 1172 | `client/public/audio/ui-tick-2.mp3` |
| 1410 | `client/public/audio/ui-tick-2.webm` |
| 2324 | `client/public/audio/ui-toggle-1.mp3` |
| 2301 | `client/public/audio/ui-toggle-1.webm` |
| 2324 | `client/public/audio/ui-toggle-2.mp3` |
| 2210 | `client/public/audio/ui-toggle-2.webm` |
| 2324 | `client/public/audio/ui-toggle-3.mp3` |
| 2140 | `client/public/audio/ui-toggle-3.webm` |
| 1748 | `client/public/audio/ui-toggle-4.mp3` |
| 1785 | `client/public/audio/ui-toggle-4.webm` |
| 2660 | `client/public/audio/ui-unlock-1.mp3` |
| 1466 | `client/public/audio/ui-unlock-1.webm` |
| 2180 | `client/public/audio/ui-xp-1.mp3` |
| 1711 | `client/public/audio/ui-xp-1.webm` |
| 5588 | `client/public/audio/vault-1.mp3` |
| 4365 | `client/public/audio/vault-1.webm` |
| 5588 | `client/public/audio/vault-2.mp3` |
| 4311 | `client/public/audio/vault-2.webm` |
| 6164 | `client/public/audio/voice-lead-lost-1.mp3` |
| 4348 | `client/public/audio/voice-lead-lost-1.webm` |
| 5780 | `client/public/audio/voice-near-victory-1.mp3` |
| 4097 | `client/public/audio/voice-near-victory-1.webm` |
| 20180 | `client/public/audio/voice-one-minute-1.mp3` |
| 13597 | `client/public/audio/voice-one-minute-1.webm` |
| 14228 | `client/public/audio/voice-streak10-1.mp3` |
| 10057 | `client/public/audio/voice-streak10-1.webm` |
| 16148 | `client/public/audio/voice-streak15-1.mp3` |
| 10999 | `client/public/audio/voice-streak15-1.webm` |
| 20948 | `client/public/audio/voice-streak20-1.mp3` |
| 15187 | `client/public/audio/voice-streak20-1.webm` |
| 16340 | `client/public/audio/voice-streak5-1.mp3` |
| 11835 | `client/public/audio/voice-streak5-1.webm` |
| 13268 | `client/public/audio/voice-streak6-1.mp3` |
| 9010 | `client/public/audio/voice-streak6-1.webm` |
| 17108 | `client/public/audio/voice-streak7-1.mp3` |
| 11625 | `client/public/audio/voice-streak7-1.webm` |
| 16532 | `client/public/audio/voice-tied-1.mp3` |
| 11220 | `client/public/audio/voice-tied-1.webm` |
| 2660 | `client/public/audio/whizz-1.mp3` |
| 2713 | `client/public/audio/whizz-1.webm` |
| 2900 | `client/public/audio/whizz-2.mp3` |
| 2832 | `client/public/audio/whizz-2.webm` |
| 3140 | `client/public/audio/whizz-3.mp3` |
| 2921 | `client/public/audio/whizz-3.webm` |
| 263568 | `client/public/music/calm.ogg` |
| 405216 | `client/public/music/defeat.ogg` |
| 473695 | `client/public/music/final.ogg` |
| 344086 | `client/public/music/lift.ogg` |
| 389539 | `client/public/music/menu.ogg` |
| 47832 | `client/public/music/victory.ogg` |

Total audio bytes: **9198240**.

## Appendix B. Test file census (measured)

Every file in `tests/`: lines, `test()` calls, `readFileSync` calls, skip/todo marker count. Classification heuristic: **P** = pin-heavy (readFileSync-dominated), **S** = skip-gated, **B** = behaviour-leaning by metrics. Heuristic, labelled as such (§22).

| lines | test() | readFileSync | skip markers | class | file |
|---:|---:|---:|---:|:---:|---|
| 3605 | 131 | 18 | 1 | P | `tests/hud-widgets.test.js` |
| 2401 | 61 | 0 | 4 | S/P | `tests/characters-animator.test.js` |
| 1986 | 86 | 2 | 0 | B | `tests/core-input.test.js` |
| 1924 | 53 | 0 | 0 | B | `tests/sim-movement.test.js` |
| 1789 | 35 | 0 | 0 | B | `tests/sim-weapons.test.js` |
| 1425 | 65 | 4 | 0 | P | `tests/core-app.test.js` |
| 1367 | 33 | 4 | 1 | P | `tests/uishell-home-lobby-v3.test.js` |
| 1343 | 40 | 2 | 6 | S/P | `tests/viewmodel-choreo.test.js` |
| 1309 | 39 | 2 | 0 | B | `tests/audio-engine.test.js` |
| 1303 | 31 | 0 | 1 | B | `tests/uishell-settings-v3-panels.test.js` |
| 1242 | 37 | 0 | 0 | B | `tests/viewmodel-rig.test.js` |
| 1239 | 35 | 0 | 6 | S/P | `tests/netplay-camera.test.js` |
| 1228 | 37 | 0 | 0 | B | `tests/engine-render.test.js` |
| 1047 | 30 | 0 | 0 | B | `tests/platform-portal.test.js` |
| 936 | 17 | 0 | 0 | B | `tests/sim-world.test.js` |
| 797 | 43 | 0 | 0 | B | `tests/tools-public-link.test.js` |
| 777 | 28 | 8 | 0 | P | `tests/uishell-living-plate.test.js` |
| 776 | 23 | 0 | 2 | B | `tests/characters-manager.test.js` |
| 770 | 60 | 0 | 0 | B | `tests/build-size.test.js` |
| 760 | 18 | 0 | 18 | S/P | `tests/netplay-offline.test.js` |
| 743 | 51 | 3 | 0 | P | `tests/uishell-model.test.js` |
| 694 | 27 | 0 | 0 | B | `tests/server-progression.test.js` |
| 676 | 14 | 0 | 13 | S/P | `tests/netplay-prediction.test.js` |
| 664 | 19 | 3 | 0 | P | `tests/touch-controls.test.js` |
| 661 | 16 | 0 | 0 | B | `tests/bots-brain.test.js` |
| 648 | 25 | 2 | 0 | B | `tests/shared-builder.test.js` |
| 646 | 38 | 2 | 5 | S/P | `tests/hud-guide.test.js` |
| 636 | 25 | 6 | 0 | P | `tests/audio-foley.test.js` |
| 633 | 12 | 0 | 0 | B | `tests/characters-gait.test.js` |
| 621 | 19 | 0 | 7 | S/P | `tests/netplay-game.test.js` |
| 613 | 18 | 3 | 1 | P | `tests/uishell-redesign.test.js` |
| 605 | 13 | 0 | 0 | B | `tests/sim-hitboxes.test.js` |
| 603 | 23 | 0 | 1 | B | `tests/server-accounts-record.test.js` |
| 594 | 23 | 0 | 0 | B | `tests/render-presetswitch.test.js` |
| 579 | 22 | 3 | 0 | P | `tests/audio-samples.test.js` |
| 579 | 27 | 4 | 1 | P | `tests/uishell-loadout-v4.test.js` |
| 575 | 22 | 0 | 1 | B | `tests/server-static.test.js` |
| 571 | 18 | 0 | 0 | B | `tests/audio-synth.test.js` |
| 569 | 22 | 0 | 6 | S/P | `tests/server-match-flow.test.js` |
| 565 | 19 | 0 | 1 | B | `tests/netplay-net.test.js` |
| 561 | 11 | 0 | 1 | B | `tests/server-combat.test.js` |
| 557 | 16 | 0 | 0 | B | `tests/server-flow.test.js` |
| 554 | 22 | 0 | 0 | B | `tests/server-onboarding.test.js` |
| 553 | 14 | 0 | 11 | S/P | `tests/netplay-combat.test.js` |
| 553 | 19 | 0 | 0 | B | `tests/server-hardening.test.js` |
| 548 | 11 | 0 | 1 | B | `tests/uishell-lobby-review.test.js` |
| 543 | 17 | 4 | 0 | P | `tests/characters-scan.test.js` |
| 536 | 19 | 0 | 0 | B | `tests/audio-graph.test.js` |
| 529 | 15 | 5 | 0 | P | `tests/server-funnel.test.js` |
| 517 | 21 | 4 | 2 | P | `tests/uishell-postmatch-report.test.js` |
| 510 | 10 | 0 | 0 | B | `tests/server-snapshot.test.js` |
| 509 | 19 | 2 | 3 | P | `tests/uishell-postmatch-v3.test.js` |
| 508 | 13 | 0 | 0 | B | `tests/fx-events.test.js` |
| 502 | 15 | 0 | 0 | B | `tests/server-rooms.test.js` |
| 494 | 12 | 0 | 4 | S/P | `tests/map-bluestone-design.test.js` |
| 491 | 20 | 0 | 0 | B | `tests/materials-catalogue.test.js` |
| 489 | 21 | 0 | 0 | B | `tests/weaponmodels-models.test.js` |
| 475 | 0 | 0 | 0 | B | `tests/support/v3dom.js` |
| 465 | 14 | 0 | 0 | B | `tests/netplay-potm-play.test.js` |
| 457 | 19 | 0 | 0 | B | `tests/server-accounts-service.test.js` |
| 450 | 14 | 0 | 0 | B | `tests/shared-protocol.test.js` |
| 447 | 11 | 0 | 1 | B | `tests/server-melee.test.js` |
| 445 | 19 | 0 | 0 | B | `tests/server-zombies.test.js` |
| 442 | 10 | 0 | 1 | B | `tests/shared-snapshot-wire.test.js` |
| 439 | 13 | 0 | 0 | B | `tests/shared-weapons.test.js` |
| 435 | 25 | 0 | 0 | B | `tests/server-economy.test.js` |
| 430 | 13 | 2 | 1 | P | `tests/uishell-polish-4.test.js` |
| 426 | 23 | 0 | 0 | B | `tests/audio-mix.test.js` |
| 425 | 16 | 0 | 1 | B | `tests/uishell-lazy-panels.test.js` |
| 423 | 15 | 0 | 1 | B | `tests/netplay-killcam.test.js` |
| 422 | 8 | 0 | 12 | S/P | `tests/characters-hitbox-sync.test.js` |
| 418 | 15 | 0 | 0 | B | `tests/server-accounts-presence.test.js` |
| 417 | 17 | 2 | 1 | P | `tests/uishell-profile-v3.test.js` |
| 414 | 23 | 0 | 0 | B | `tests/core-settings.test.js` |
| 409 | 13 | 0 | 0 | B | `tests/server-medals.test.js` |
| 404 | 21 | 2 | 0 | B | `tests/uishell-settings-v3.test.js` |
| 400 | 11 | 0 | 10 | S/P | `tests/netplay-training-inline.test.js` |
| 393 | 9 | 0 | 0 | B | `tests/characters-hitbox-pose.test.js` |
| 387 | 16 | 0 | 0 | B | `tests/server-demolition.test.js` |
| 383 | 3 | 3 | 3 | P | `tests/netplay-knife-identity.test.js` |
| 376 | 12 | 0 | 0 | B | `tests/server-seo.test.js` |
| 375 | 16 | 3 | 0 | P | `tests/viewmodel-knife-arc.test.js` |
| 373 | 15 | 0 | 0 | B | `tests/server-spawn-swap.test.js` |
| 370 | 6 | 2 | 0 | P | `tests/killcam-staged-kill.test.js` |
| 369 | 11 | 0 | 0 | B | `tests/shared-reach.test.js` |
| 367 | 13 | 2 | 4 | S/P | `tests/netplay-aimfeel.test.js` |
| 360 | 13 | 0 | 0 | B | `tests/environment-worldasset.test.js` |
| 359 | 10 | 0 | 0 | B | `tests/server-access.test.js` |
| 358 | 14 | 0 | 0 | B | `tests/server-revive.test.js` |
| 358 | 6 | 0 | 0 | B | `tests/sim-determinism.test.js` |
| 354 | 19 | 2 | 1 | P | `tests/uishell-ux-b.test.js` |
| 351 | 11 | 0 | 4 | S/P | `tests/map-railyard-design.test.js` |
| 350 | 11 | 0 | 1 | B | `tests/map-beacon-design.test.js` |
| 344 | 8 | 0 | 1 | B | `tests/server-input.test.js` |
| 342 | 11 | 3 | 1 | P | `tests/uishell-polish-3.test.js` |
| 338 | 12 | 0 | 0 | B | `tests/netplay-account.test.js` |
| 338 | 16 | 2 | 1 | P | `tests/ux-pause.test.js` |
| 336 | 3 | 3 | 3 | P | `tests/netplay-reload-identity.test.js` |
| 328 | 9 | 3 | 1 | P | `tests/uishell-update-prompt.test.js` |
| 327 | 13 | 0 | 0 | B | `tests/server-bomb-findings.test.js` |
| 318 | 14 | 0 | 0 | B | `tests/characters-taglayout.test.js` |
| 311 | 9 | 0 | 3 | B | `tests/map-drydock-design.test.js` |
| 310 | 10 | 0 | 4 | S/P | `tests/map-cordon-design.test.js` |
| 308 | 8 | 0 | 1 | B | `tests/server-spawns.test.js` |
| 304 | 11 | 0 | 0 | B | `tests/map-sandhaven-craft.test.js` |
| 303 | 14 | 0 | 0 | B | `tests/netplay-interp.test.js` |
| 298 | 10 | 0 | 0 | B | `tests/bots-nav.test.js` |
| 296 | 8 | 0 | 1 | B | `tests/server-match.test.js` |
| 295 | 10 | 3 | 1 | P | `tests/uishell-screens-v4.test.js` |
| 295 | 15 | 2 | 0 | P | `tests/uishell-shell-fixes.test.js` |
| 292 | 12 | 0 | 0 | B | `tests/netplay-aim.test.js` |
| 291 | 3 | 0 | 0 | B | `tests/sim-bench.test.js` |
| 289 | 8 | 0 | 0 | B | `tests/materials-worker.test.js` |
| 288 | 11 | 0 | 0 | B | `tests/netplay-potm.test.js` |
| 288 | 5 | 0 | 0 | B | `tests/shared-simevents.test.js` |
| 287 | 7 | 0 | 1 | B | `tests/server-exploits.test.js` |
| 286 | 12 | 0 | 0 | B | `tests/server-stronghold.test.js` |
| 284 | 10 | 0 | 0 | B | `tests/server-accounts-wire.test.js` |
| 284 | 13 | 0 | 0 | B | `tests/server-bounty.test.js` |
| 282 | 17 | 2 | 0 | P | `tests/map-railyard-validity.test.js` |
| 282 | 13 | 3 | 0 | P | `tests/materials-detail.test.js` |
| 282 | 8 | 3 | 1 | P | `tests/netplay-gunfeel.test.js` |
| 280 | 12 | 2 | 0 | P | `tests/netplay-melee-feel.test.js` |
| 279 | 13 | 0 | 0 | B | `tests/netplay-clock.test.js` |
| 279 | 13 | 0 | 0 | B | `tests/server-ammodrops.test.js` |
| 274 | 11 | 0 | 0 | B | `tests/server-quick-preround.test.js` |
| 273 | 10 | 0 | 0 | B | `tests/characters-killcam-roster.test.js` |
| 272 | 11 | 0 | 1 | B | `tests/map-foundry-design.test.js` |
| 271 | 14 | 1 | 0 | P | `tests/uishell-arsenal-model.test.js` |
| 268 | 12 | 0 | 0 | B | `tests/bots-feel.test.js` |
| 268 | 7 | 4 | 1 | P | `tests/uishell-hud-loading-v3.test.js` |
| 268 | 13 | 3 | 1 | P | `tests/uishell-polish-1.test.js` |
| 266 | 13 | 2 | 0 | P | `tests/type-system.test.js` |
| 265 | 17 | 0 | 0 | B | `tests/uishell-rewards.test.js` |
| 264 | 6 | 0 | 0 | B | `tests/server-abuse.test.js` |
| 263 | 14 | 2 | 0 | P | `tests/map-cordon-validity.test.js` |
| 263 | 5 | 0 | 2 | B | `tests/server-matchstats.test.js` |
| 263 | 4 | 0 | 0 | B | `tests/server-scoring.test.js` |
| 262 | 14 | 0 | 0 | B | `tests/core-worldloader.test.js` |
| 260 | 6 | 0 | 5 | S/P | `tests/server-stall-burst.test.js` |
| 257 | 5 | 0 | 0 | B | `tests/server-protocol.test.js` |
| 255 | 5 | 0 | 0 | B | `tests/bots-sight.test.js` |
| 255 | 16 | 0 | 0 | B | `tests/server-hardpoint.test.js` |
| 248 | 7 | 2 | 2 | P | `tests/uishell-onboarding.test.js` |
| 246 | 12 | 0 | 0 | B | `tests/audio-reactive.test.js` |
| 242 | 14 | 0 | 0 | B | `tests/server-accounts-support.test.js` |
| 240 | 14 | 2 | 0 | P | `tests/map-beacon-validity.test.js` |
| 238 | 13 | 2 | 0 | P | `tests/map-drydock-validity.test.js` |
| 237 | 10 | 0 | 0 | B | `tests/boot-splash.test.js` |
| 234 | 13 | 0 | 0 | B | `tests/server-accounts-rules.test.js` |
| 233 | 9 | 0 | 0 | B | `tests/shared-state.test.js` |
| 232 | 9 | 0 | 0 | B | `tests/shared-catalogues.test.js` |
| 230 | 10 | 0 | 0 | B | `tests/bots-objective.test.js` |
| 229 | 8 | 0 | 0 | B | `tests/audio-recorded-only.test.js` |
| 228 | 7 | 0 | 0 | B | `tests/uishell-stage.test.js` |
| 225 | 10 | 0 | 0 | B | `tests/map-sandhaven-layout.test.js` |
| 223 | 11 | 0 | 0 | B | `tests/shared-cmdqueue.test.js` |
| 218 | 14 | 2 | 0 | P | `tests/map-foundry-validity.test.js` |
| 217 | 10 | 0 | 0 | B | `tests/context-ping.test.js` |
| 217 | 9 | 0 | 3 | B | `tests/environment-toolkit.test.js` |
| 217 | 8 | 0 | 0 | B | `tests/netplay-killcam-replay.test.js` |
| 216 | 10 | 0 | 10 | S/P | `tests/netplay-spawn-swap.test.js` |
| 216 | 7 | 2 | 0 | P | `tests/uishell-polish-5.test.js` |
| 215 | 6 | 0 | 3 | B | `tests/hud-killcam.test.js` |
| 213 | 12 | 2 | 0 | P | `tests/map-bluestone-validity.test.js` |
| 212 | 8 | 2 | 1 | P | `tests/free-gameplay.test.js` |
| 211 | 10 | 2 | 1 | P | `tests/uishell-report-board.test.js` |
| 207 | 2 | 0 | 0 | B | `tests/environment-sight.test.js` |
| 207 | 9 | 0 | 0 | B | `tests/server-accounts-store.test.js` |
| 206 | 12 | 0 | 0 | B | `tests/tools-pages-assets.test.js` |
| 206 | 7 | 0 | 1 | B | `tests/uishell-progression.test.js` |
| 205 | 7 | 0 | 1 | B | `tests/ux-resume.test.js` |
| 200 | 7 | 0 | 0 | B | `tests/materials-toolkit.test.js` |
| 197 | 7 | 0 | 0 | B | `tests/audio-music.test.js` |
| 197 | 9 | 0 | 0 | B | `tests/voice-roster.test.js` |
| 196 | 4 | 0 | 0 | B | `tests/prop-damage.test.js` |
| 195 | 22 | 0 | 0 | B | `tests/shared-medals.test.js` |
| 188 | 6 | 0 | 1 | B | `tests/uishell-modes.test.js` |
| 184 | 8 | 0 | 0 | B | `tests/server-kill-scoring.test.js` |
| 183 | 10 | 6 | 0 | P | `tests/environment-kits.test.js` |
| 183 | 2 | 0 | 1 | B | `tests/uishell-postmatch.test.js` |
| 183 | 11 | 0 | 0 | B | `tests/ux-input.test.js` |
| 182 | 5 | 0 | 0 | B | `tests/characters-zombies.test.js` |
| 180 | 7 | 0 | 0 | B | `tests/fx-sheets.test.js` |
| 179 | 6 | 0 | 0 | B | `tests/server-respawn-hold.test.js` |
| 177 | 8 | 3 | 0 | P | `tests/audio-world.test.js` |
| 177 | 9 | 4 | 0 | P | `tests/uishell-phone.test.js` |
| 175 | 4 | 0 | 1 | B | `tests/environment-build.test.js` |
| 175 | 5 | 0 | 0 | B | `tests/tools-portal-qa.test.js` |
| 174 | 11 | 0 | 10 | S/P | `tests/client-economy.test.js` |
| 164 | 9 | 2 | 0 | P | `tests/render-worldgate.test.js` |
| 163 | 4 | 0 | 1 | B | `tests/server-killcam-lag.test.js` |
| 162 | 4 | 2 | 0 | P | `tests/uishell-frame-fit.test.js` |
| 160 | 9 | 0 | 0 | B | `tests/bomb-legibility.test.js` |
| 160 | 5 | 0 | 0 | B | `tests/netplay-potm-rig.test.js` |
| 157 | 4 | 0 | 0 | B | `tests/characters-replay-weapons.test.js` |
| 157 | 7 | 0 | 0 | B | `tests/netplay-killcam-recorder.test.js` |
| 157 | 6 | 0 | 0 | B | `tests/view-replay-equipment.test.js` |
| 156 | 6 | 0 | 0 | B | `tests/hud-glyphs.test.js` |
| 155 | 4 | 0 | 0 | B | `tests/hud-objectives.test.js` |
| 153 | 9 | 5 | 0 | P | `tests/audio-board-ui.test.js` |
| 153 | 5 | 0 | 0 | B | `tests/audio-streak-ladder.test.js` |
| 152 | 5 | 2 | 2 | P | `tests/netplay-knife-style.test.js` |
| 151 | 7 | 0 | 0 | B | `tests/netplay-outcome-moment.test.js` |
| 151 | 5 | 2 | 1 | P | `tests/shared-determinism.test.js` |
| 148 | 3 | 0 | 0 | B | `tests/netplay-hitbox-pose.test.js` |
| 148 | 4 | 0 | 0 | B | `tests/server-accounts-referrals.test.js` |
| 146 | 2 | 0 | 0 | B | `tests/support/cssCascade.js` |
| 145 | 5 | 0 | 0 | B | `tests/shared-rules.test.js` |
| 144 | 9 | 7 | 0 | P | `tests/audio-alert-palette.test.js` |
| 144 | 6 | 0 | 0 | B | `tests/server-quickplay-squad.test.js` |
| 143 | 6 | 0 | 0 | B | `tests/map-spawn-facing.test.js` |
| 142 | 7 | 0 | 0 | B | `tests/uishell-zombies.test.js` |
| 141 | 9 | 0 | 0 | B | `tests/owner-comments.test.js` |
| 141 | 5 | 0 | 1 | B | `tests/render-gputimer.test.js` |
| 141 | 10 | 2 | 0 | P | `tests/shared-contract.test.js` |
| 140 | 3 | 0 | 0 | B | `tests/netplay-reload-feel.test.js` |
| 139 | 13 | 2 | 0 | P | `tests/materials-photo.test.js` |
| 139 | 7 | 0 | 0 | B | `tests/shared-progression.test.js` |
| 138 | 8 | 2 | 0 | P | `tests/render-warmdraw.test.js` |
| 137 | 5 | 0 | 0 | B | `tests/uishell-keyart.test.js` |
| 137 | 3 | 0 | 1 | B | `tests/uishell-spawn-swap.test.js` |
| 135 | 11 | 3 | 0 | P | `tests/uishell-panels.test.js` |
| 134 | 6 | 0 | 0 | B | `tests/environment-props.test.js` |
| 133 | 5 | 0 | 0 | B | `tests/audio-voice.test.js` |
| 132 | 6 | 5 | 0 | P | `tests/music-files.test.js` |
| 130 | 2 | 0 | 0 | B | `tests/server-combat-propfix.test.js` |
| 128 | 11 | 0 | 0 | B | `tests/server-rating.test.js` |
| 126 | 4 | 0 | 5 | S/P | `tests/environment-budget.test.js` |
| 126 | 6 | 0 | 0 | B | `tests/props-collision.test.js` |
| 125 | 6 | 0 | 0 | B | `tests/clip-recorder.test.js` |
| 124 | 9 | 0 | 0 | B | `tests/shared-economy.test.js` |
| 124 | 6 | 0 | 1 | B | `tests/uishell-portal-fullscreen.test.js` |
| 123 | 4 | 0 | 0 | B | `tests/audio-zombies.test.js` |
| 123 | 6 | 0 | 0 | B | `tests/shared-crosshair.test.js` |
| 122 | 3 | 0 | 0 | B | `tests/server-accounts-leaderboard.test.js` |
| 119 | 1 | 0 | 0 | B | `tests/server-perf.test.js` |
| 118 | 5 | 0 | 0 | B | `tests/fx-smoke.test.js` |
| 117 | 1 | 0 | 1 | B | `tests/uishell-postmatch-xp.test.js` |
| 116 | 5 | 0 | 0 | B | `tests/server-accounts-google.test.js` |
| 115 | 3 | 0 | 0 | B | `tests/server-round-leftovers.test.js` |
| 114 | 1 | 0 | 0 | B | `tests/integration-botmatch.test.js` |
| 114 | 8 | 0 | 1 | B | `tests/netplay-killcam-clip.test.js` |
| 113 | 4 | 0 | 0 | B | `tests/server-quickplay-modes.test.js` |
| 113 | 1 | 0 | 0 | B | `tests/uishell-controls.test.js` |
| 112 | 4 | 3 | 0 | P | `tests/render-sky-standin.test.js` |
| 108 | 4 | 0 | 0 | B | `tests/map-sight.test.js` |
| 108 | 4 | 2 | 0 | P | `tests/server-accounts-tokens.test.js` |
| 106 | 3 | 0 | 0 | B | `tests/objective-markers.test.js` |
| 104 | 4 | 0 | 0 | B | `tests/audio-medal-sounds.test.js` |
| 103 | 9 | 0 | 0 | B | `tests/input-devices.test.js` |
| 102 | 7 | 0 | 0 | B | `tests/server-voice-signalling.test.js` |
| 101 | 3 | 0 | 0 | B | `tests/environment-props-machinery.test.js` |
| 101 | 4 | 0 | 0 | B | `tests/fx-zombies.test.js` |
| 100 | 7 | 2 | 0 | P | `tests/render-viewprobe.test.js` |
| 100 | 5 | 0 | 0 | B | `tests/shared-math.test.js` |
| 98 | 5 | 0 | 0 | B | `tests/server-backup.test.js` |
| 94 | 3 | 0 | 1 | B | `tests/uishell-profile-leaderboard.test.js` |
| 93 | 6 | 0 | 0 | B | `tests/shared-events.test.js` |
| 92 | 4 | 0 | 0 | B | `tests/render-flashlight.test.js` |
| 92 | 6 | 2 | 0 | P | `tests/ux-shell.test.js` |
| 91 | 10 | 0 | 0 | B | `tests/core-params.test.js` |
| 90 | 6 | 0 | 0 | B | `tests/shared-loadouts.test.js` |
| 90 | 5 | 0 | 0 | B | `tests/uishell-crosshair.test.js` |
| 89 | 5 | 0 | 0 | B | `tests/characters-bounty-marker.test.js` |
| 89 | 6 | 7 | 0 | P | `tests/core-session-kind.test.js` |
| 87 | 2 | 0 | 0 | B | `tests/materials-preset.test.js` |
| 87 | 4 | 0 | 0 | B | `tests/netplay-bounty.test.js` |
| 86 | 3 | 0 | 0 | B | `tests/shared-projectiles.test.js` |
| 86 | 3 | 0 | 0 | B | `tests/viewmodel-swap-blend.test.js` |
| 84 | 4 | 0 | 0 | B | `tests/bots-match.test.js` |
| 80 | 2 | 0 | 0 | B | `tests/server-bomb-recovery.test.js` |
| 80 | 2 | 0 | 0 | B | `tests/sim-traversal.test.js` |
| 77 | 1 | 0 | 0 | B | `tests/integration-potm-botmatch.test.js` |
| 77 | 3 | 0 | 0 | B | `tests/server-pvs.test.js` |
| 77 | 5 | 0 | 0 | B | `tests/tools-load-test.test.js` |
| 75 | 3 | 3 | 0 | P | `tests/audio-stings.test.js` |
| 74 | 1 | 0 | 0 | B | `tests/render-thermal.test.js` |
| 74 | 3 | 0 | 0 | B | `tests/viewmodel-arms.test.js` |
| 73 | 4 | 2 | 0 | P | `tests/world-asset-preload.test.js` |
| 72 | 5 | 0 | 0 | B | `tests/platform-wordfilter.test.js` |
| 72 | 1 | 0 | 0 | B | `tests/viewmodel-knife-frames.test.js` |
| 70 | 5 | 0 | 0 | B | `tests/server-priority.test.js` |
| 69 | 4 | 2 | 0 | P | `tests/server-docker.test.js` |
| 67 | 2 | 0 | 0 | B | `tests/prop-hold.test.js` |
| 67 | 4 | 0 | 1 | B | `tests/server-lean.test.js` |
| 67 | 4 | 0 | 0 | B | `tests/tools-swap-verdict.test.js` |
| 65 | 3 | 2 | 0 | P | `tests/uishell-warm.test.js` |
| 64 | 2 | 0 | 0 | B | `tests/ammodrops.test.js` |
| 63 | 3 | 2 | 0 | P | `tests/audio-early-context.test.js` |
| 58 | 2 | 0 | 0 | B | `tests/environment-bevel.test.js` |
| 58 | 4 | 0 | 0 | B | `tests/uishell-review-css.test.js` |
| 57 | 4 | 2 | 0 | P | `tests/uishell-name.test.js` |
| 52 | 5 | 0 | 0 | B | `tests/bots-roles.test.js` |
| 52 | 5 | 0 | 0 | B | `tests/net-endpoint.test.js` |
| 47 | 8 | 0 | 0 | B | `tests/uishell-camoswatch.test.js` |
| 44 | 2 | 0 | 0 | B | `tests/tools-chrome.test.js` |
| 43 | 2 | 2 | 0 | P | `tests/render-pmrem.test.js` |
| 42 | 3 | 3 | 0 | P | `tests/uishell-preset-state.test.js` |
| 41 | 1 | 0 | 0 | B | `tests/game-spectator-cams.test.js` |
| 40 | 2 | 0 | 0 | B | `tests/characters-ik-pole.test.js` |
| 39 | 1 | 0 | 0 | B | `tests/hud-emotes.test.js` |
| 39 | 2 | 0 | 0 | B | `tests/server-anticheat.test.js` |
| 39 | 3 | 0 | 0 | B | `tests/slowmo.test.js` |
| 36 | 7 | 0 | 0 | B | `tests/map-sites-validate.test.js` |
| 33 | 1 | 0 | 0 | B | `tests/hud-compass.test.js` |
| 26 | 1 | 0 | 0 | B | `tests/sim-throw-preview.test.js` |
| 18 | 2 | 0 | 1 | B | `tests/shared-simstatus.test.js` |

Totals: **308 files, 100411 lines, 3601 test() calls**.

## Appendix C. Stylesheet census (measured)

| lines | bytes | !important | backdrop-filter | hex literals | font-size decls | file |
|---:|---:|---:|---:|---:|---:|---|
| 52 | 2518 | 0 | 0 | 0 | 0 | `client/src/ui/fonts.css` |
| 811 | 26822 | 3 | 0 | 12 | 16 | `client/src/ui/hud/hud.css` |
| 319 | 9204 | 1 | 0 | 0 | 12 | `client/src/ui/hud/hudBoard.css` |
| 98 | 2601 | 0 | 1 | 3 | 2 | `client/src/ui/hud/hudBomb.css` |
| 70 | 2543 | 0 | 0 | 0 | 1 | `client/src/ui/hud/hudBounty.css` |
| 293 | 8109 | 0 | 0 | 2 | 3 | `client/src/ui/hud/hudCombat.css` |
| 40 | 1227 | 0 | 0 | 3 | 1 | `client/src/ui/hud/hudEmote.css` |
| 407 | 11832 | 6 | 0 | 2 | 9 | `client/src/ui/hud/hudKillcam.css` |
| 126 | 4405 | 0 | 0 | 0 | 3 | `client/src/ui/hud/hudLevel.css` |
| 83 | 2794 | 0 | 0 | 0 | 5 | `client/src/ui/hud/hudMedals.css` |
| 74 | 1884 | 0 | 1 | 2 | 2 | `client/src/ui/hud/hudObjective.css` |
| 560 | 16103 | 0 | 0 | 8 | 10 | `client/src/ui/hud/hudPanels.css` |
| 39 | 1244 | 0 | 0 | 0 | 1 | `client/src/ui/hud/hudPing.css` |
| 72 | 1808 | 0 | 0 | 1 | 2 | `client/src/ui/hud/hudRevive.css` |
| 43 | 1351 | 0 | 1 | 2 | 1 | `client/src/ui/hud/hudSite.css` |
| 104 | 3705 | 0 | 0 | 0 | 3 | `client/src/ui/hud/hudSpectate.css` |
| 646 | 20881 | 0 | 0 | 0 | 20 | `client/src/ui/hud/hudStatus.css` |
| 368 | 10331 | 0 | 0 | 3 | 2 | `client/src/ui/hud/hudTouch.css` |
| 486 | 14668 | 1 | 0 | 0 | 12 | `client/src/ui/hud/hudVitals.css` |
| 87 | 2351 | 0 | 0 | 2 | 2 | `client/src/ui/hud/hudZombies.css` |
| 393 | 11917 | 1 | 0 | 5 | 7 | `client/src/ui/shell/brand.css` |
| 199 | 5250 | 0 | 1 | 0 | 7 | `client/src/ui/shell/buy.css` |
| 231 | 6553 | 0 | 0 | 2 | 9 | `client/src/ui/shell/challenges.css` |
| 1390 | 38751 | 1 | 0 | 22 | 26 | `client/src/ui/shell/gentle.css` |
| 206 | 6025 | 0 | 0 | 1 | 5 | `client/src/ui/shell/loading.css` |
| 1389 | 38473 | 0 | 0 | 2 | 26 | `client/src/ui/shell/loadout.css` |
| 864 | 24971 | 1 | 0 | 4 | 21 | `client/src/ui/shell/lobby.css` |
| 334 | 9316 | 0 | 0 | 0 | 8 | `client/src/ui/shell/lobbyRoster.css` |
| 705 | 20055 | 1 | 0 | 0 | 12 | `client/src/ui/shell/menu.css` |
| 46 | 1200 | 0 | 0 | 0 | 1 | `client/src/ui/shell/mobile.css` |
| 90 | 2592 | 0 | 0 | 3 | 3 | `client/src/ui/shell/modeChooser.css` |
| 192 | 5741 | 0 | 0 | 0 | 7 | `client/src/ui/shell/modes.css` |
| 142 | 4090 | 0 | 2 | 0 | 3 | `client/src/ui/shell/panels.css` |
| 363 | 10684 | 0 | 0 | 3 | 8 | `client/src/ui/shell/pause.css` |
| 733 | 21104 | 1 | 0 | 8 | 14 | `client/src/ui/shell/postmatch.css` |
| 801 | 22060 | 0 | 3 | 1 | 18 | `client/src/ui/shell/profile.css` |
| 761 | 23988 | 0 | 4 | 53 | 18 | `client/src/ui/shell/progress.css` |
| 609 | 17826 | 1 | 0 | 2 | 20 | `client/src/ui/shell/report.css` |
| 267 | 7910 | 0 | 0 | 0 | 6 | `client/src/ui/shell/reveal.css` |
| 777 | 24002 | 0 | 0 | 3 | 15 | `client/src/ui/shell/shell.css` |
| 308 | 9213 | 1 | 0 | 3 | 9 | `client/src/ui/shell/v3.css` |
| 89 | 2481 | 0 | 1 | 4 | 3 | `client/src/ui/shell/vending.css` |
| 134 | 3968 | 0 | 0 | 0 | 1 | `client/src/ui/styles/base.css` |
| 838 | 24497 | 0 | 0 | 2 | 17 | `client/src/ui/styles/components.css` |
| 647 | 20446 | 0 | 0 | 1 | 11 | `client/src/ui/styles/controls.css` |

Totals: **45 files, 17286 lines**.

### backdrop-filter occurrences (file:line)

- `client/src/ui/hud/hudBomb.css:4`: transform scaleX only (no layout, no backdrop-filter). */
- `client/src/ui/hud/hudObjective.css:2`: Transform-only arrow rotation; no layout thrash, no backdrop-filter. */
- `client/src/ui/hud/hudSite.css:3`: label role, typed colours only: no layout work, no backdrop-filter. */
- `client/src/ui/shell/buy.css:6`: backdrop-filter: blur(8px);
- `client/src/ui/shell/panels.css:67`: -webkit-backdrop-filter: none;
- `client/src/ui/shell/panels.css:68`: backdrop-filter: none;
- `client/src/ui/shell/profile.css:35`: backdrop-filter: none;
- `client/src/ui/shell/profile.css:301`: -webkit-backdrop-filter: none;
- `client/src/ui/shell/profile.css:302`: backdrop-filter: none;
- `client/src/ui/shell/progress.css:186`: -webkit-backdrop-filter: blur(var(--bl-blur)) saturate(1.1);
- `client/src/ui/shell/progress.css:187`: backdrop-filter: blur(var(--bl-blur)) saturate(1.1);
- `client/src/ui/shell/progress.css:359`: -webkit-backdrop-filter: blur(var(--bl-blur)) saturate(1.1);
- `client/src/ui/shell/progress.css:360`: backdrop-filter: blur(var(--bl-blur)) saturate(1.1);
- `client/src/ui/shell/vending.css:1`: /* The vending panel (Graveyard, M14): a row list over the live match. No backdrop-filter,

## Appendix D. Player-facing string census (extracted)

Quoted strings containing a space, extracted from `client/src` by script: **3600 occurrences**. Extraction is heuristic (template literals with interpolation partially captured); presence in this list proves a string exists at that location, not that it is player-visible — module internals included. §19 audits the player-visible subset.

| file:line | string |
|---|---|
| `client/src/app.js:30` | () => import(path) |
| `client/src/app.js:53` | ${path} is not present |
| `client/src/app.js:115` | The map could not load. Reload to try again: your callsign, loadout and settings are saved. |
| `client/src/app.js:117` | launch (firstmin-1, 7.1): the boot splash holds over Home until the launch leaves it (its match |
| `client/src/app.js:127` | Connecting to the server… |
| `client/src/app.js:127` | Finding a match… |
| `client/src/app.js:227` | : a presentation step, which runs on the world |
| `client/src/app.js:330` | scaleX(${(frac * share).toFixed(3)}) |
| `client/src/app.js:367` | frame there is no address bar to show, and the frame |
| `client/src/app.js:434` | s map can be any: its socket opens right after net |
| `client/src/app.js:456` | Operator-${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')} |
| `client/src/app.js:501` | s own map (a first visit |
| `client/src/app.js:528` | s inactivity watchdog (a newer match stops the older one |
| `client/src/app.js:537` | s watchdog must never fire into this one |
| `client/src/app.js:560` | This page and the server were built from different map data. Reload the page. |
| `client/src/app.js:668` | s room is its own: never the portal |
| `client/src/app.js:672` | /?room=${p.room.code}${portal.name ? |
| `client/src/app.js:672` | : ''} |
| `client/src/app.js:765` | s TRAINING: the session offline with Training |
| `client/src/app.js:768` | s own options: the authority |
| `client/src/app.js:775` | s stop (its room left: MATCH_CLOSED takes the app to menu); a deep link |
| `client/src/app.js:813` | ${step.name} disabled after ${step.failures} consecutive errors |
| `client/src/app.js:885` | frame: leaving the page there is the platform |
| `client/src/app.js:920` | app.profile on |
| `client/src/app.js:971` | s slices, the world asset |
| `client/src/app.js:986` | s frames are the game |
| `client/src/app.js:989` | s (index.html |
| `client/src/app.js:1047` | s logo mark, where the splash |
| `client/src/app.js:1048` | .sh-home__logo .sh-logo__mark |
| `client/src/app.js:1050` | s mark (index.html |
| `client/src/audio/bank.js:29` | s foot: a recorded walk |
| `client/src/audio/bank.js:209` | s ambience, a loadout |
| `client/src/audio/bank.js:220` | once any variant of |
| `client/src/audio/beats.js:29` | s back stroke stopping and its forward slam, as shares of the hammer |
| `client/src/audio/dev/harness.js:43` | s (today |
| `client/src/audio/dev/harness.js:51` | recorded files: ${st.failed} failed |
| `client/src/audio/dev/harness.js:70` | unknown reel scene ${name} |
| `client/src/audio/dev/reel.js:60` | s and Railyard |
| `client/src/audio/graph.js:163` | [audio] reverb unavailable: |
| `client/src/audio/index.js:119` | s own sounds run at the world |
| `client/src/audio/index.js:150` | unlocked and not muted |
| `client/src/audio/index.js:199` | s guns first, the loaded map |
| `client/src/audio/index.js:218` | s own shots, the hit feedback and the map |
| `client/src/audio/index.js:219` | shots, then the rest of the match |
| `client/src/audio/index.js:260` | s music is the reactive engine |
| `client/src/audio/index.js:299` | synth: false |
| `client/src/audio/index.js:441` | ${l.rec.id} @ ${l.gain.toFixed(3)} |
| `client/src/audio/killcam.js:1` | s sounds (CONTRACT 9.11, 7.5 "Killcam"; Play of the Match |
| `client/src/audio/killcam.js:3` | s muffle opens while its replay plays and closes again after it; the subject |
| `client/src/audio/killcam.js:5` | s own sound at its first step: never the player |
| `client/src/audio/killcam.js:11` | s muffle it closes back to once its replay ends; the subject |
| `client/src/audio/killcam.js:40` | s kill sounds (a headshot |
| `client/src/audio/loops.js:126` | s rate at once: the world |
| `client/src/audio/mix.js:59` | the music is muted |
| `client/src/audio/mix.js:96` | s reverb send is its tail: the engine |
| `client/src/audio/mix.js:167` | plays beside it, its first crest at |
| `client/src/audio/mix.js:219` | , peak |
| `client/src/audio/mix.js:532` | s forward slam in a shell gun |
| `client/src/audio/mix.js:536` | s action cycling at the end of an empty reload: the pump |
| `client/src/audio/mix.js:547` | s close (SHELL_END) to the start of the action |
| `client/src/audio/mix.js:548` | s (the pump |
| `client/src/audio/musicFiles.js:10` | Reactive music |
| `client/src/audio/musicFiles.js:167` | the browser refused to play the music for "${c.slot}" (${err && err.name ? err.name : err}) |
| `client/src/audio/musicFiles.js:182` | no files |
| `client/src/audio/musicFiles.js:263` | music file for "${slot}" could not be played |
| `client/src/audio/musicIntensity.js:1` | Reactive music |
| `client/src/audio/musicIntensity.js:31` | s or one within DUCK_FIRE_M; kill = the local player |
| `client/src/audio/musicIntensity.js:39` | s shot this near the listener (metres) ducks as the local player |
| `client/src/audio/musicIntensity.js:55` | update(nowMs, sample) |
| `client/src/audio/musicIntensity.js:127` | hit(kind, now) |
| `client/src/audio/offline.js:48` | at(seconds, fn) |
| `client/src/audio/offline.js:55` | OfflineAudioContext is not available |
| `client/src/audio/offline.js:118` | OfflineAudioContext.suspend is not available |
| `client/src/audio/offline.js:143` | unknown sound id "${id}" |
| `client/src/audio/offline.js:174` | s impact on the backstop, casings on the concrete, the range |
| `client/src/audio/offline.js:272` | unknown scene "${name}" |
| `client/src/audio/player.js:1` | play this sound here |
| `client/src/audio/player.js:131` | s low-pass cutoff in Hz (a gun |
| `client/src/audio/preview.js:37` | 400 12px "Archivo", sans-serif |
| `client/src/audio/preview.js:46` | ${t.toFixed(step === 0.25 \|\| step < 0.1 ? 2 : step < 1 ? 1 : 0)} s |
| `client/src/audio/preview.js:54` | ${f / 1000} k |
| `client/src/audio/preview.js:125` | "${id}" is not a sound id (${bank.ids().length} registered; add &list=1 for the index) |
| `client/src/audio/preview.js:127` | recipe output (dry) |
| `client/src/audio/preview.js:131` | as heard: engine graph at default volumes${distance ? |
| `client/src/audio/preview.js:131` | : ''}${indoor ? ', listener indoors' : ', listener outdoors'} |
| `client/src/audio/preview.js:144` | Click to play |
| `client/src/audio/preview.js:145` | position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92vw,1120px);background:#0b0d0f;border:1px solid rgba(230,232,234,0.14);cursor:point |
| `client/src/audio/preview.js:151` | 600 extra-condensed 24px "Archivo", sans-serif |
| `client/src/audio/preview.js:152` | AUDIO  ${rawId} |
| `client/src/audio/preview.js:154` | 400 14px "Archivo", sans-serif |
| `client/src/audio/preview.js:155` | ${how}  ·  bus ${rec.cat.bus}  ·  category ${rec.catName}  ·  ${rec.variants} variant${rec.variants > 1 ? 's' : ''} |
| `client/src/audio/preview.js:158` | ${seconds.toFixed(2)} s   peak ${d.peakDb.toFixed(1)} dBFS   rms ${d.rmsDb.toFixed(1)} dB   attack ${d.attackMs.toFixed(1)} ms   -20 dB after ${d.t20Ms.toFixed( |
| `client/src/audio/preview.js:159` | energy <120 Hz ${(d.share.sub * 100).toFixed(0)}%  120-500 ${(d.share.low * 100).toFixed(0)}%  0.5-2 k ${(d.share.mid * 100).toFixed(0)}%  2-8 k ${(d.share.high |
| `client/src/audio/preview.js:166` | 600 condensed 12px "Archivo", sans-serif |
| `client/src/audio/preview.js:168` | SPECTROGRAM  (LOG FREQUENCY, HZ) |
| `client/src/audio/reactiveMusic.js:1` | Reactive music |
| `client/src/audio/reactiveMusic.js:26` | Choose a music file |
| `client/src/audio/reactiveMusic.js:27` | position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99999;padding:8px 14px;font:600 13px sans-serif |
| `client/src/audio/reactiveMusic.js:112` | reactive music: the "${slot}" track could not be played |
| `client/src/audio/reactiveMusic.js:280` | s track from now on (a local file |
| `client/src/audio/reactiveMusic.js:297` | slot: calm or lift |
| `client/src/audio/recordedOnly.js:32` | a case landing in dirt, sand or grass makes no sound a player hears over the shot that threw it, and CONTRACT 9.11 allows nothing there; no recording of one was |
| `client/src/audio/recordedOnly.js:67` | synth: false |
| `client/src/audio/recordedOnly.js:78` | synth: false |
| `client/src/audio/recordedOnly.js:95` | synth: false |
| `client/src/audio/sampleFiles.js:5` | ) and the loudness (dB) a 200 Hz high-pass takes from it ( |
| `client/src/audio/samples.js:35` | load(ids, {critical: true}) |
| `client/src/audio/samples.js:35` | s shots, the hit feedback, the map |
| `client/src/audio/samples.js:72` | surfaces), the spawn, the jump, the vault, the slide and the kit, the knife |
| `client/src/audio/samples.js:108` | (t) => new Audio().canPlayType(t) |
| `client/src/audio/samples.js:112` | audio/webm; codecs="opus" |
| `client/src/audio/samples.js:219` | audio file ${file}.${ext}: HTTP ${res ? res.status : 'none'} |
| `client/src/audio/samples.js:228` | audio file ${file}.${ext}: no answer in ${giveUpMs} ms |
| `client/src/audio/samples.js:359` | ), the recorded-only ids (their table entry's |
| `client/src/audio/scene.js:12` | [sound id, weight, gain] |
| `client/src/audio/scene.js:295` | s outcome ( |
| `client/src/audio/synth/blast.js:100` | s gain is set so the field |
| `client/src/audio/synth/blast.js:186` | [hz, q, dB] |
| `client/src/audio/synth/catalogue.js:47` | synth catalogue: no recipes |
| `client/src/audio/synth/dspSynth.js:30` | [frequencyHz, decaySeconds, amplitude] |
| `client/src/audio/synth/dspSynth.js:60` | [ratio, amp] |
| `client/src/audio/synth/dspSynth.js:81` | [seconds, gain, lowpassHz?] |
| `client/src/audio/synth/dspSynth.js:148` | loop seamlessly: the last |
| `client/src/audio/synth/mech.js:447` | s seed is its index in this table): the knife kill |
| `client/src/audio/synth/medals.js:1` | s medal sounds (rec-medal, 2026-12-07): the catalogue |
| `client/src/audio/synth/medals.js:4` | synth: false |
| `client/src/audio/synth/medals.js:28` | s volume, not music |
| `client/src/audio/synth/parts.js:160` | [part, seconds, gain] |
| `client/src/audio/synth/streaks.js:10` | s ids are the steps of the kill event |
| `client/src/audio/synth/ui.js:77` | s tick, the unlock and the completion are the board |
| `client/src/audio/synth/ui.js:266` | s own take, and no recipe (the list keeps its place, so every other sound |
| `client/src/audio/synth/ui.js:270` | , variants: name === |
| `client/src/audio/synth/ui.js:273` | , name === |
| `client/src/audio/synth/ui.js:273` | \|\| name === |
| `client/src/audio/synth/voice.js:1` | s voice lines (rec-voice, 2026-12-07): the catalogue |
| `client/src/audio/synth/voice.js:4` | synth: false |
| `client/src/audio/synth/voice.js:47` | s volume, not music |
| `client/src/audio/synth/weaponAction.js:4` | s light carrier on a long spring, a battle rifle |
| `client/src/audio/synth/weaponAction.js:5` | s open bolt slamming, a pistol |
| `client/src/audio/wiring.js:23` | s life (the kill event |
| `client/src/audio/wiring.js:50` | s line comes: the tone |
| `client/src/audio/wiring.js:54` | s own place of the stamp |
| `client/src/audio/wiring.js:65` | s own sounds (the board |
| `client/src/audio/wiring.js:73` | s line speaks, the ladder |
| `client/src/audio/wiring.js:84` | s slot in the footstep foot table (the others: their id |
| `client/src/audio/wiring.js:151` | impact:${IMPACT_CLASSES.includes(s.impact) ? s.impact : 'stone'} |
| `client/src/audio/wiring.js:208` | s kills in this life (KILL_STEPS): the kill event |
| `client/src/audio/wiring.js:212` | s guess of what the blade met (LOCAL_MELEE |
| `client/src/audio/wiring.js:219` | s low byte; the local player |
| `client/src/audio/wiring.js:281` | s low end to the player |
| `client/src/audio/wiring.js:380` | s answer (EV.MELEE below) only corrects it, and brings the kill and a miss |
| `client/src/audio/wiring.js:426` | s own |
| `client/src/audio/wiring.js:433` | s cut (the stab |
| `client/src/audio/wiring.js:502` | s steps take the other foot |
| `client/src/audio/wiring.js:546` | s count in it). Never the body hit |
| `client/src/audio/wiring.js:578` | s count of the life is the truth: 0 for a kill scored after the player |
| `client/src/audio/wiring.js:616` | s own sound: the medal the HUD shows, once. A medal with its own sound (the board |
| `client/src/audio/wiring.js:621` | s line speaks at this kill, the medal |
| `client/src/audio/wiring.js:634` | s ammo box, taken: the kit |
| `client/src/audio/wiring.js:647` | s own line for the moment. It speaks for our side |
| `client/src/audio/wiring.js:707` | s or a death |
| `client/src/core/audioContext.js:2` | new AudioContext() |
| `client/src/core/audioContext.js:3` | s init, when the boot |
| `client/src/core/bindings.js:21` | Move forward |
| `client/src/core/bindings.js:22` | Move back |
| `client/src/core/bindings.js:23` | Strafe left |
| `client/src/core/bindings.js:24` | Strafe right |
| `client/src/core/bindings.js:25` | press again while sprinting for a tactical sprint |
| `client/src/core/bindings.js:26` | Crouch / Slide |
| `client/src/core/bindings.js:26` | press while sprinting to slide |
| `client/src/core/bindings.js:28` | Lean left |
| `client/src/core/bindings.js:28` | peek round a corner |
| `client/src/core/bindings.js:29` | Lean right |
| `client/src/core/bindings.js:29` | peek round a corner |
| `client/src/core/bindings.js:31` | Aim down sights |
| `client/src/core/bindings.js:36` | Next weapon |
| `client/src/core/bindings.js:37` | Previous weapon |
| `client/src/core/bindings.js:38` | Zoom in |
| `client/src/core/bindings.js:38` | sniper scope only |
| `client/src/core/bindings.js:39` | Zoom out |
| `client/src/core/bindings.js:39` | sniper scope only |
| `client/src/core/bindings.js:40` | Switch weapon |
| `client/src/core/bindings.js:40` | back to the weapon you had before |
| `client/src/core/bindings.js:41` | hold to cook |
| `client/src/core/bindings.js:43` | Quick knife |
| `client/src/core/bindings.js:45` | Inspect weapon |
| `client/src/core/bindings.js:45` | show off the weapon in your hands |
| `client/src/core/bindings.js:47` | Chat (all) |
| `client/src/core/bindings.js:48` | Chat (team) |
| `client/src/core/bindings.js:49` | , note: |
| `client/src/core/bindings.js:50` | Interact (vending) |
| `client/src/core/bindings.js:50` | , note: |
| `client/src/core/bindings.js:51` | , note: |
| `client/src/core/bindings.js:52` | , note: |
| `client/src/core/bindings.js:53` | Mute sound |
| `client/src/core/bindings.js:54` | Fullscreen toggle |
| `client/src/core/bindings.js:55` | Spectate next player |
| `client/src/core/bindings.js:57` | Push to talk (team voice) |
| `client/src/core/bindings.js:57` | , note: |
| `client/src/core/bindings.js:194` | s stored list that holds the old |
| `client/src/core/bindings.js:194` | as the player |
| `client/src/core/bindings.js:220` | Stored bindings |
| `client/src/core/bindings.js:285` | Num Enter |
| `client/src/core/bindings.js:306` | Mouse 4 |
| `client/src/core/bindings.js:307` | Mouse 5 |
| `client/src/core/bindings.js:308` | Wheel up |
| `client/src/core/bindings.js:309` | Wheel down |
| `client/src/core/bindings.js:322` | Num ${code.slice(6)} |
| `client/src/core/debug.js:27` | ) && host.endsWith( |
| `client/src/core/debug.js:101` | registerCommand(name, fn) |
| `client/src/core/debug.js:107` | unknown command "${name}" (see window.__bl.commands()) |
| `client/src/core/debug.js:147` | ${frame.state}  ${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms  ${s.drawCalls} calls${s.lensCalls > 0 ? |
| `client/src/core/debug.js:147` | : ''}  ${(s.triangles / 1000).toFixed(0)}k tris |
| `client/src/core/debug.js:148` | ${s.ping} ms ping  ${s.players} players |
| `client/src/core/debug.js:149` | }  last: ${last.source}: ${last.message}` : |
| `client/src/core/debug.js:184` | script error |
| `client/src/core/debug.js:191` | position:absolute;left:8px;bottom:8px;margin:0;padding:6px 8px;background:rgba(6,8,10,0.6);color:#e6e8ea; |
| `client/src/core/debug.js:192` | font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;max-width:70vw; |
| `client/src/core/fullscreen.js:84` | Fullscreen is off — bind Fullscreen in Controls or allow auto-fullscreen |
| `client/src/core/homeMode.js:15` | s cards, the private room |
| `client/src/core/homeMode.js:16` | s strip all walk it. The wire |
| `client/src/core/homeMode.js:61` | s cards, PLAY |
| `client/src/core/input.js:66` | (pointer: coarse) |
| `client/src/core/input.js:504` | <html data-input> |
| `client/src/core/input.js:809` | Mouse${e.button \| 0} |
| `client/src/core/input.js:818` | Mouse${e.button \| 0} |
| `client/src/core/input.js:1193` | s lock is waiting for the browser |
| `client/src/core/input.js:1213` | , group: |
| `client/src/core/input.js:1213` | , rebindable: false, codes: [], keys: [ |
| `client/src/core/input.js:1214` | , group: |
| `client/src/core/input.js:1214` | , rebindable: false, codes: [ |
| `client/src/core/input.js:1214` | ], keys: [ |
| `client/src/core/knifeStyle.js:1` | The knife's motion |
| `client/src/core/knifeStyle.js:3` | s fallback while the New knife |
| `client/src/core/params.js:17` | && v !== |
| `client/src/core/params.js:17` | && v !== |
| `client/src/core/params.js:17` | && v !== |
| `client/src/core/params.js:56` | ? Number(q.get( |
| `client/src/core/sessionKind.js:9` | Training did not open. Try again. |
| `client/src/core/sessionKind.js:36` | s options are its URL |
| `client/src/core/settings.js:65` | , clean: (v) => sanitizeName(v) \|\| |
| `client/src/core/settings.js:219` | unknown setting "${key}" |
| `client/src/core/squad.js:3` | s chip and the session |
| `client/src/core/squad.js:25` | s squad code, else null (no squad yet: Home |
| `client/src/core/squad.js:41` | s squad (a `?squad=` link |
| `client/src/core/squad.js:60` | s squad code, minted once and kept (Home |
| `client/src/core/worldLoader.js:3` | latest wins |
| `client/src/core/worldLoader.js:59` | The map could not load. Reload to try again: your callsign, loadout and settings are saved. |
| `client/src/entities/bombMarker.js:5` | s state is the server |
| `client/src/entities/bountyMarker.js:1` | Bounty marker |
| `client/src/entities/bountyMarker.js:7` | s (nameTags.js: one readable angle on any screen, the lens |
| `client/src/entities/bountyMarker.js:8` | s height (a diamond about 14 px tall at 1280 x 720: the first stills |
| `client/src/entities/bountyMarker.js:11` | sprite program (warmed with them at a match |
| `client/src/entities/bountyMarker.js:17` | s height as a share of its tag |
| `client/src/entities/bountyMarker.js:24` | s name while it shows: this share of a tag |
| `client/src/entities/bountyMarker.js:24` | s anchor (the letters |
| `client/src/entities/bountyMarker.js:28` | rgba(6, 8, 10, 0.9) |
| `client/src/entities/bountyMarker.js:29` | rgba(255, 240, 214, 0.55) |
| `client/src/entities/bountyMarker.js:136` | s tag shows (its sprite |
| `client/src/entities/index.js:160` | s program and every camo |
| `client/src/entities/index.js:181` | s and its shadow |
| `client/src/entities/index.js:237` | s maps: the preset |
| `client/src/entities/index.js:408` | characters: the scan soldier did not load, using the procedural one |
| `client/src/entities/index.js:434` | style is the session |
| `client/src/entities/nameTags.js:17` | size in the canvas: the tag |
| `client/src/entities/nameTags.js:69` | 600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif |
| `client/src/entities/nameTags.js:72` | 600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif |
| `client/src/entities/nameTags.js:75` | ${out.slice(0, -2).trimEnd()}. |
| `client/src/entities/nameTags.js:94` | rgba(4, 6, 8, 0.9) |
| `client/src/entities/nameTags.js:98` | rgba(6, 8, 10, 0.82) |
| `client/src/entities/nameTags.js:111` | rgba(6, 8, 10, 0.8) |
| `client/src/entities/nameTags.js:122` | share of the width (the stroke and the marker |
| `client/src/entities/nameTags.js:136` | ${friendly ? 'f' : 'h'}:${name} |
| `client/src/entities/nameTags.js:173` | s, by how far it is up; 1 otherwise). The tag |
| `client/src/entities/nameTags.js:179` | s height, the camera |
| `client/src/entities/nameTags.js:214` | s by distance and sight, an enemy |
| `client/src/entities/nameTags.js:297` | s start, after its soldiers are cleared): the other style |
| `client/src/entities/pingMarker.js:1` | Ping marker |
| `client/src/entities/pingMarker.js:2` | NAME — ENEMY HERE |
| `client/src/entities/pingMarker.js:2` | NAME pinged |
| `client/src/entities/pingMarker.js:21` | rgba(6, 8, 10, 0.9) |
| `client/src/entities/pingMarker.js:22` | rgba(255, 240, 214, 0.55) |
| `client/src/entities/pingMarker.js:70` | 600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif |
| `client/src/entities/pingMarker.js:73` | 600 condensed ${px}px "Archivo", "Arial Narrow", sans-serif |
| `client/src/entities/pingMarker.js:78` | rgba(6, 8, 10, 0.92) |
| `client/src/entities/preview.js:27` | <weapon> <anim> |
| `client/src/entities/preview.js:61` | s reload of `def` runs (seconds): a magazine gun |
| `client/src/entities/preview.js:95` | s one-shot calls. Velocities are in the soldier |
| `client/src/entities/preview.js:297` | s own looks at a model |
| `client/src/entities/preview.js:354` | && !scanSoldier() && !(await loadScanSoldier({ base: |
| `client/src/entities/preview.js:354` | }))) console.warn( |
| `client/src/entities/preview.js:425` | ${weaponId} ${anim} |
| `client/src/entities/remotePlayers.js:84` | s equipped camo (LobbyPlayer.camo; |
| `client/src/entities/remotePlayers.js:98` | s size in CSS px (RESIZE, through setView): the name tags |
| `client/src/entities/remotePlayers.js:355` | s name tags together (polish 2): a teammate |
| `client/src/entities/replayRoster.js:6` | s events reach the replay |
| `client/src/entities/replayRoster.js:7` | s own (Play of the Match |
| `client/src/entities/replayRoster.js:15` | s speed loader (the loader is the one brass in the third person: no soldier |
| `client/src/entities/replayRoster.js:25` | module (its falls), for the replay |
| `client/src/entities/replayRoster.js:58` | the replay built a soldier: the pool was empty at the cut |
| `client/src/entities/replayRoster.js:107` | s clock rate (slowed into the moment, 0 on the freeze): the replay |
| `client/src/entities/replayRoster.js:148` | s own materials and a revolver |
| `client/src/entities/siteBeacon.js:30` | 700 96px "Archivo", "Arial Narrow", sans-serif |
| `client/src/entities/siteBeacon.js:34` | rgba(6, 8, 10, 0.9) |
| `client/src/entities/tagLayout.js:2` | tags read like Valorant |
| `client/src/entities/tagLayout.js:51` | s rotation: v |
| `client/src/entities/tagLayout.js:92` | x0 x1 y0 y1 |
| `client/src/entities/tagLayout.js:117` | sx sy hpx textW friendly dist occl onScreen |
| `client/src/fx/ambient.js:3` | emitter: 'fire' |
| `client/src/fx/blasts.js:106` | Destructible props |
| `client/src/fx/decals.js:15` | no change |
| `client/src/fx/dev/scenes.js:329` | varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); } |
| `client/src/fx/dev/scenes.js:330` | uniform sampler2D uMap; varying vec2 vUv; void main() { vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(${fragment}, 1.0); } |
| `client/src/fx/dev/scenes.js:347` | vec3(t.r, t.g, t.g) * (0.25 + 0.75 * t.a) |
| `client/src/fx/dev/stageKit.js:62` | FX Preview |
| `client/src/fx/dev/stageKit.js:62` | Private stage for effect previews. |
| `client/src/fx/events.js:36` | s hit point is on the victim |
| `client/src/fx/events.js:128` | s shots, hits, blasts and strikes: the subject |
| `client/src/fx/events.js:129` | s), everyone else |
| `client/src/fx/events.js:202` | s point (knifeWound), when the victim |
| `client/src/fx/events.js:357` | s grade is 3; the health |
| `client/src/fx/index.js:47` | s distance made one gun |
| `client/src/fx/index.js:93` | no Worker |
| `client/src/fx/index.js:112` | the sheet worker did not start |
| `client/src/fx/index.js:116` | the sheet worker did not finish |
| `client/src/fx/index.js:121` | the sheet worker failed |
| `client/src/fx/index.js:126` | edge for the engine |
| `client/src/fx/preview.js:31` | unknown fx preview "${id}" (try &list=1) |
| `client/src/fx/spriteBatch.js:83` | sprite batch: cell table does not match the atlas |
| `client/src/fx/zombiesFx.js:20` | (prefers-reduced-motion: reduce) |
| `client/src/game/account.js:13` | Google sign-in failed. Try again. |
| `client/src/game/account.js:18` | That sign-in expired. Try again. |
| `client/src/game/account.js:19` | Use a Google account with a verified email. |
| `client/src/game/account.js:21` | Sign-in is not set up on this server. |
| `client/src/game/account.js:23` | Signed in. This browser's guest progress stays separate: an account can take in only a few guests. |
| `client/src/game/account.js:33` | Too many sign-in attempts. Wait a minute and try again. |
| `client/src/game/account.js:34` | The server could not be reached. Try again. |
| `client/src/game/account.js:132` | s own messages are not the session |
| `client/src/game/account.js:142` | , support: |
| `client/src/game/aim.js:20` | yaw -= dx * 0.0022 * sensitivity * k |
| `client/src/game/aim.js:31` | debt * RECOVERY_SETTLE |
| `client/src/game/aim.js:37` | k = lerp(1, zoomSensitivityScale(hipFov, currentFov) * adsSensitivity, adsProgress) |
| `client/src/game/cameraFeel.js:26` | s timing: the head |
| `client/src/game/cameraFeel.js:241` | s speed), only a slight turn of the head that follows the blade |
| `client/src/game/cameraFeel.js:245` | s follows its own timing (2026-11-24: its strike at 0.2 s); the stab |
| `client/src/game/cameraFeel.js:248` | s and V |
| `client/src/game/cameraFeel.js:399` | s swing of the local player began: the head turns slightly with the blade |
| `client/src/game/cameraFeel.js:400` | s most) over the swing |
| `client/src/game/cameraRig.js:6` | s replay (the killer |
| `client/src/game/cameraRig.js:48` | straight behind |
| `client/src/game/cameraRig.js:101` | s camera (CONTRACT 7.5): where on the map |
| `client/src/game/cameraRig.js:186` | \|\| 0 |
| `client/src/game/cameraRig.js:379` | s camera (CONTRACT 7.5): the map |
| `client/src/game/cameraRig.js:491` | s flight: seconds per lap at the menu |
| `client/src/game/cinematicPath.js:107` | ) to |
| `client/src/game/clipRecorder.js:1` | Play of the Match |
| `client/src/game/clipRecorder.js:11` | for the recorder |
| `client/src/game/clipRecorder.js:28` | s container (mp4 for Safari |
| `client/src/game/dev/harness.js:123` | { name, payload } |
| `client/src/game/dev/harness.js:187` | { time, frame } |
| `client/src/game/dev/harness.js:432` | Test Range |
| `client/src/game/dev/harness.js:478` | frames holding |
| `client/src/game/grenades.js:1` | Grenades in getProjectiles() |
| `client/src/game/grenades.js:8` | s `throw` event confirms it, then the server |
| `client/src/game/grenades.js:36` | { p, px, py, pz, bornAt, confirmed, endedAt, authority } |
| `client/src/game/index.js:6` | s; closed early on the player |
| `client/src/game/index.js:51` | s chunk is asked for now, not at this init (the boot |
| `client/src/game/index.js:52` | s other requests). init |
| `client/src/game/index.js:87` | s hill (6.11): its state, kept by the server |
| `client/src/game/index.js:264` | s subject |
| `client/src/game/index.js:368` | game.flyover 0.25 45 |
| `client/src/game/index.js:369` | game.flyover off |
| `client/src/game/index.js:502` | s holder (the local player |
| `client/src/game/index.js:506` | s hill (6.11): the server |
| `client/src/game/index.js:577` | s views of everyone but its subject (characters |
| `client/src/game/interp.js:241` | renderTime <= 0 |
| `client/src/game/killcam.js:4` | s gun and the bodies are prepared, freezes the clip |
| `client/src/game/killcam.js:13` | Play of the Match |
| `client/src/game/killcam.js:15` | s beat, a title card (the replay |
| `client/src/game/killcam.js:17` | s guns are made as the moment happens (the viewmodel |
| `client/src/game/killcam.js:39` | s `medals` bits (streaks |
| `client/src/game/killcam.js:49` | s words: the gun |
| `client/src/game/killcam.js:87` | , killerId: 0, killerName: |
| `client/src/game/killcam.js:88` | , weapon: |
| `client/src/game/killcam.js:91` | s time factor under the outcome |
| `client/src/game/killcam.js:94` | s words (momentWords), and its hold |
| `client/src/game/killcam.js:96` | s outcome ( |
| `client/src/game/killcam.js:98` | s card: its label, the score line and the MVP |
| `client/src/game/killcam.js:99` | , cardName: |
| `client/src/game/killcam.js:99` | , cardWords: |
| `client/src/game/killcam.js:102` | , shot: 0, shots: 0, reason: |
| `client/src/game/killcam.js:114` | s warm: the lead sent, its consumers |
| `client/src/game/killcam.js:120` | s start on the wall clock (performance.now ms; a tool |
| `client/src/game/killcam.js:123` | s own wall clock (ms): the replay |
| `client/src/game/killcam.js:156` | s (a death), or Play of the Match |
| `client/src/game/killcam.js:209` | , kind: |
| `client/src/game/killcam.js:235` | s record: the guns the subjects hold in the clip, each in its holder |
| `client/src/game/killcam.js:426` | s frames before its replay: the live world |
| `client/src/game/killcam.js:454` | s clock takes: the wall clock |
| `client/src/game/killcam.js:471` | s cap: a machine that cannot keep up ends here, whatever the replay |
| `client/src/game/killcam.js:566` | s last seconds (the HUD |
| `client/src/game/killcam.js:590` | s eye, its lean |
| `client/src/game/killcam.js:591` | s gun and ADS would give this player |
| `client/src/game/killcam.js:614` | s gun, made as the moment happens (the viewmodel |
| `client/src/game/killcam.js:680` | , kind: |
| `client/src/game/killcam.js:702` | s last takedown, clip.victim above): the freeze |
| `client/src/game/killcam.js:718` | The outcome moment |
| `client/src/game/killcam.js:818` | s time factor right now: 1, or the slow-motion beat |
| `client/src/game/killcam.js:829` | s or Play of the Match |
| `client/src/game/knifeChain.js:16` | s start to the next |
| `client/src/game/knifeChain.js:17` | s cooldown (a held FIRE |
| `client/src/game/knifeLab.js:1` | Knife targets |
| `client/src/game/knifeLab.js:7` | s targets, about the local player |
| `client/src/game/knifeLab.js:27` | Knife ${i + 1} |
| `client/src/game/localPlayer.js:270` | s zoom is the lens |
| `client/src/game/meleeFeel.js:13` | s arc over the swing |
| `client/src/game/meleeFeel.js:60` | s nudge goes past this (degrees): calmer than a hit |
| `client/src/game/meleeFeel.js:76` | s turn of the head with the blade |
| `client/src/game/meleeFeel.js:76` | s, and the hook stab |
| `client/src/game/meleeFeel.js:82` | s turn of the head over one swing: [roll, yaw] in degrees (left positive) at the arc |
| `client/src/game/meleeFeel.js:109` | s world hit ( |
| `client/src/game/meleeFeel.js:162` | s blade met in the world, |
| `client/src/game/meleeFeel.js:171` | s arc, from the swing |
| `client/src/game/offline.js:1` | Offline sessions |
| `client/src/game/offline.js:9` | Knife targets |
| `client/src/game/offline.js:45` | s range (Home |
| `client/src/game/offline.js:47` | s id is -n, never a server |
| `client/src/game/offline.js:65` | hit points (CONTRACT 6.4b), and the ones that have burnt: this authority |
| `client/src/game/offline.js:120` | s map (Home |
| `client/src/game/offline.js:149` | Target ${i + 1} |
| `client/src/game/offline.js:152` | Target ${i + 1} |
| `client/src/game/offline.js:202` | s does (4.3): L and the HUD |
| `client/src/game/offline.js:377` | s prop index @param {any} prop the map |
| `client/src/game/outcomeMoment.js:1` | The outcome moment |
| `client/src/game/outcomeMoment.js:4` | s word (VICTORY, DEFEAT or DRAW), the match |
| `client/src/game/outcomeMoment.js:5` | s best (its MVP). The score line is the Debrief |
| `client/src/game/outcomeMoment.js:21` | s label, above the outcome |
| `client/src/game/outcomeMoment.js:22` | Match Complete |
| `client/src/game/outcomeMoment.js:24` | s drift over the battlefield, metres a second (a slow crane, not the menu |
| `client/src/game/outcomeMoment.js:31` | ${n}${['th', 'st', 'nd', 'rd'][n % 10] \|\| 'th'} |
| `client/src/game/outcomeMoment.js:34` | s score, as the Debrief shows it: the teams |
| `client/src/game/outcomeMoment.js:39` | ${TEAM_NAMES[TEAM.ALPHA]} ${scores[0]} — ${scores[1]} ${TEAM_NAMES[TEAM.BRAVO]} |
| `client/src/game/outcomeMoment.js:43` | ${ordinal(at + 1)} of ${rows.length} |
| `client/src/game/outcomeMoment.js:52` | MVP · ${mvp.name} · ${mvp.kills} ${mvp.kills === 1 ? 'KILL' : 'KILLS'} |
| `client/src/game/outcomeMoment.js:57` | , stats: |
| `client/src/game/outcomeMoment.js:61` | WAVE REACHED ${z.waveReached} |
| `client/src/game/outcomeMoment.js:62` | SURVIVED ${mins}:${String(secs).padStart(2, '0')} · ${z.eliminated} ELIMINATED |
| `client/src/game/potm.js:1` | Play of the Match |
| `client/src/game/potm.js:5` | s frames and events out of the recorder |
| `client/src/game/potm.js:41` | s clock is the wall clock |
| `client/src/game/potm.js:52` | s ~7 s at a full room |
| `client/src/game/potm.js:56` | s cause is the gun |
| `client/src/game/potm.js:79` | better than |
| `client/src/game/potm.js:88` | s hands at `time` (server ms): the recorder |
| `client/src/game/potm.js:117` | s victim (held in its last living pose through the replay |
| `client/src/game/potm.js:138` | ${multi} kill |
| `client/src/game/potm.js:138` | ${c.n} kills |
| `client/src/game/potm.js:140` | Bounty ended |
| `client/src/game/potm.js:141` | Match winner |
| `client/src/game/potm.js:142` | Longshot ${Math.round(c.dist)} m |
| `client/src/game/potm.js:143` | ${c.hp} HP left |
| `client/src/game/potm.js:152` | observe(snap, rec, infoNow) |
| `client/src/game/potm.js:238` | s window out of the recorder |
| `client/src/game/potm.js:330` | s own time: never the frame |
| `client/src/game/potm.js:336` | s table, by event type (MOST WANTED |
| `client/src/game/potm.js:395` | (no takedown), |
| `client/src/game/potm.js:395` | (the best moment |
| `client/src/game/potm.js:422` | s track: fixed, whatever the match |
| `client/src/game/prediction.js:35` | \|\| kind === |
| `client/src/game/prediction.js:56` | field predicted -> server |
| `client/src/game/prediction.js:81` | seq + 1 |
| `client/src/game/prediction.js:168` | ack ${ack} seq ${seq}: ${changed.map((name) => |
| `client/src/game/prediction.js:168` | ).join(', ')} |
| `client/src/game/reloadFeel.js:1` | s reload (CONTRACT 7.6): on the beats of the P9 |
| `client/src/game/reloadFeel.js:30` | s own slack on a reload |
| `client/src/game/reloadFeel.js:34` | seconds into it, |
| `client/src/game/replay.js:27` | in a track: linear between the rows around |
| `client/src/game/replay.js:28` | has no row near |
| `client/src/game/replay.js:92` | s SHOT_FRAMES, Play of the Match |
| `client/src/game/replay.js:93` | s ring (or Play of the Match |
| `client/src/game/replay.js:114` | the replay's time it shows the kill (shownAt), |
| `client/src/game/replay.js:122` | from - lag |
| `client/src/game/replay.js:193` | s aim at `t`, with the hold rule (CONTRACT 7.5): a human |
| `client/src/game/replay.js:293` | s sampleState reads it as the local player |
| `client/src/game/replay.js:473` | t - lag |
| `client/src/game/replay.js:500` | , team: 0, isBot: false, enemy: false, alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: 0, weaponId: |
| `client/src/game/replay.js:525` | 's kill by |
| `client/src/game/replay.js:525` | (and its rows at |
| `client/src/game/replay.js:602` | s clock): the subject |
| `client/src/game/replayClip.js:7` | you died |
| `client/src/game/replayRecorder.js:23` | 13.3 s at a full room |
| `client/src/game/replayRecorder.js:27` | s scorer, potm.js) uses; MOST WANTED |
| `client/src/game/replayRecorder.js:31` | s ring, or a clip |
| `client/src/game/replayRecorder.js:106` | (server ms, inclusive, plus one frame either side) of |
| `client/src/game/replayRecorder.js:232` | (server ms, inclusive) in time order, into |
| `client/src/game/replayRecorder.js:246` | and after |
| `client/src/game/replayRecorder.js:260` | in the ring at any frame from |
| `client/src/game/serverEvents.js:98` | s bomb (a snapshot |
| `client/src/game/serverEvents.js:115` | s business, the walk is the world |
| `client/src/game/serverEvents.js:116` | , name: |
| `client/src/game/serverEvents.js:116` | , min: [0, 0], max: [0, 0], index: -1, nextId: |
| `client/src/game/serverEvents.js:116` | , nextName: |
| `client/src/game/serverEvents.js:209` | s shots, blasts and sounds are held back: the replay |
| `client/src/game/serverEvents.js:315` | s own points first, so the kill |
| `client/src/game/serverEvents.js:316` | +100 ELIMINATED NAME |
| `client/src/game/serverEvents.js:316` | +25 HEADSHOT |
| `client/src/game/serverEvents.js:462` | +${ev.rounds} AMMO |
| `client/src/game/serverEvents.js:520` | Destructible props |
| `client/src/game/session.js:31` | s own Quick Play never follows the player |
| `client/src/game/session.js:36` | s either (a launch |
| `client/src/game/session.js:77` | Too many speakers for team voice. |
| `client/src/game/session.js:103` | Team voice is not available on this platform. |
| `client/src/game/session.js:103` | Team voice needs a connection to the server. |
| `client/src/game/session.js:203` | s: only a request |
| `client/src/game/session.js:391` | s room and match frames are not this client |
| `client/src/game/session.js:480` | launch Quick Play, sent by the boot before this session existed (7.1): one of this page |
| `client/src/game/session.js:485` | chunk (the filter) is in: the platform |
| `client/src/game/session.js:602` | s launch Quick Play): the socket |
| `client/src/game/slowmo.js:1` | The outcome moment |
| `client/src/game/slowmo.js:6` | s drift, the world |
| `client/src/game/slowmo.js:8` | s muffle and the card |
| `client/src/game/slowmo.js:10` | s own clock: the server |
| `client/src/game/spawnSwap.js:24` | applies now |
| `client/src/game/spawnSwap.js:37` | spawnSwap {ms} |
| `client/src/game/tracerClip.js:5` | hit = HIT_KIND.PLAYER |
| `client/src/input/touchControls.js:6` | Fire (left hand) |
| `client/src/input/touchControls.js:7` | Aim down sights |
| `client/src/input/touchControls.js:9` | Lean left |
| `client/src/input/touchControls.js:9` | Lean right |
| `client/src/input/touchControls.js:26` | M12 2.5c1.9 1.5 2.9 3.8 2.9 6.6V13H9.1V9.1c0-2.8 1-5.1 2.9-6.6Z |
| `client/src/input/touchControls.js:27` | M8.6 13h6.8v6.4H8.6Z |
| `client/src/input/touchControls.js:28` | M7.6 21.6h8.8 |
| `client/src/input/touchControls.js:33` | M12 1v4m0 14v4M1 12h4m14 0h4 |
| `client/src/input/touchControls.js:35` | M5 14l7-7 7 7M12 7v11 |
| `client/src/input/touchControls.js:36` | M5 10l7 7 7-7M12 17V6 |
| `client/src/input/touchControls.js:38` | M20 11a8 8 0 1 0 1 4 |
| `client/src/input/touchControls.js:39` | M20 4v7h-7 |
| `client/src/input/touchControls.js:41` | M5 19 18 6l3-1-1 3L7 21l-2-2Zm7-7 3 3 |
| `client/src/input/touchControls.js:43` | M9 10h6v11.5H9Z |
| `client/src/input/touchControls.js:44` | M10.3 10V8h3.4v2M9 14h6M9 17.5h6 |
| `client/src/input/touchControls.js:45` | M12 1.6v3M6.4 3.4l1.8 2.1M17.6 3.4l-1.8 2.1 |
| `client/src/input/touchControls.js:48` | M12 8.4c3.5 0 5.9 2.9 5.9 6.6s-2.4 6.6-5.9 6.6-5.9-2.9-5.9-6.6 2.4-6.6 5.9-6.6Z |
| `client/src/input/touchControls.js:49` | M6.4 13.2h11.2M6.4 16.8h11.2M12 8.4v13.2 |
| `client/src/input/touchControls.js:50` | M10.4 8.6V6.4h3.2v2.2M13.6 6.6l3.3-2.4 |
| `client/src/input/touchControls.js:52` | m19 5-11 7 11 7M9 12H4m0 0 4-4m-4 4 4 4 |
| `client/src/input/touchControls.js:53` | m5 5 11 7-11 7m6-7h9m0 0-4-4m4 4-4 4 |
| `client/src/input/touchControls.js:56` | M8 8h9M8 12h9M8 16h9 |
| `client/src/input/touchControls.js:61` | M8 5v14M16 5v14 |
| `client/src/input/touchControls.js:65` | M4 4h16v11H9.5L4 19V4Z |
| `client/src/input/touchControls.js:66` | M8 8.5h8M8 12h5 |
| `client/src/input/touchControls.js:68` | M7 8h10M14.5 4.5 18 8l-3.5 3.5M17 16H7M9.5 12.5 6 16l3.5 3.5 |
| `client/src/input/touchControls.js:71` | M12 2.8 19 10l-7 7.2L5 10Z |
| `client/src/input/touchControls.js:73` | M12 17.2V21 |
| `client/src/input/touchControls.js:83` | Primary weapon |
| `client/src/input/touchControls.js:83` | Secondary weapon |
| `client/src/input/touchControls.js:89` | 0 0 24 24 |
| `client/src/input/touchControls.js:110` | M38.5 29.5v4 |
| `client/src/input/touchControls.js:111` | M13 7.5c7-4 16-2.6 21.5 4.2 |
| `client/src/input/touchControls.js:112` | m35.8 6.6-1.2 5.2-5.1-1.4 |
| `client/src/input/touchControls.js:118` | 0 0 48 44 |
| `client/src/input/touchControls.js:135` | hud-touch is-hidden |
| `client/src/input/touchControls.js:136` | hud-touch__zone hud-touch__move-zone |
| `client/src/input/touchControls.js:137` | hud-touch__zone hud-touch__look-zone |
| `client/src/input/touchControls.js:138` | hud-touch__joystick is-hidden |
| `client/src/input/touchControls.js:143` | hud-touch__button hud-touch__button--${position} |
| `client/src/input/touchControls.js:152` | hud-touch__button hud-touch__button--weapon-slot |
| `client/src/input/touchControls.js:166` | Turn your phone sideways to play |
| `client/src/input/touchControls.js:167` | Play anyway |
| `client/src/input/touchControls.js:170` | Play anyway |
| `client/src/input/touchControls.js:172` | hud-touch__button hud-touch__button--pause hud-touch__rotate-pause |
| `client/src/input/touchControls.js:185` | Play anyway |
| `client/src/input/touchControls.js:311` | translate3d(${centerX}px,${centerY}px,0) translate(-50%,-50%) |
| `client/src/input/touchControls.js:330` | translate(-50%,-50%) translate3d(${vector.x * pointer.radius}px,${vector.y * pointer.radius}px,0) |
| `client/src/input/touchControls.js:430` | translate(-50%, -50%) |
| `client/src/input/touchControls.js:456` | ${hud.root.style?.getPropertyValue?.('--hud-size') \|\| ''}\|${hud.root.style?.getPropertyValue?.('--hud-k') \|\| ''} |
| `client/src/main.js:15` | s stencil lettering (world/decalAtlas.js). The HUD |
| `client/src/main.js:20` | 600 extra-condensed 16px "Archivo" |
| `client/src/main.js:21` | 600 condensed 16px "Archivo" |
| `client/src/main.js:22` | 400 16px "Archivo" |
| `client/src/main.js:23` | 500 16px "Archivo" |
| `client/src/main.js:24` | 250 condensed 48px "Archivo" |
| `client/src/main.js:25` | 700 16px "Barlow Condensed" |
| `client/src/main.js:49` | ${path} is not present |
| `client/src/main.js:58` | [boot] fatal |
| `client/src/main.js:59` | t load, and RETRY: never an endless line (index.html |
| `client/src/materials/bake.js:178` | surface generator must return { albedo } made with tk.rgba() |
| `client/src/materials/bake.js:183` | surface generator returned a bad "${key}" (expected a tk.field() or a number) |
| `client/src/materials/camo.js:22` | s mean colour (the material |
| `client/src/materials/detail.js:28` | CC0 1.0 Universal |
| `client/src/materials/detail.js:29` | CC0 1.0 Universal |
| `client/src/materials/detail.js:30` | CC0 1.0 Universal |
| `client/src/materials/detail.js:138` | materials: detail texture ${cls} ${size} |
| `client/src/materials/dev/harness.js:28` | SHADER ERROR ${info} |
| `client/src/materials/dev/harness.js:66` | surface ${id} world=${world} sway=${sway} |
| `client/src/materials/dev/harness.js:70` | surface without uv attribute |
| `client/src/materials/dev/harness.js:71` | surface double sided |
| `client/src/materials/dev/harness.js:72` | finish ${id} |
| `client/src/materials/dev/harness.js:73` | finish fabric sway |
| `client/src/materials/dev/harness.js:74` | finish emissive sway |
| `client/src/materials/dev/harness.js:75` | finish clone transparent |
| `client/src/materials/dev/harness.js:107` | ${cases.length + 2} meshes, ${harness.programs} programs, ${harness.errors.length} shader errors |
| `client/src/materials/dev/harness.js:108` | HARNESS FAILED |
| `client/src/materials/dev/harness.js:108` | HARNESS OK |
| `client/src/materials/dev/harness.js:114` | HARNESS FAILED ${err && err.message} |
| `client/src/materials/finishes.js:111` | materials: finish pack ${rec.name} |
| `client/src/materials/genClient.js:66` | materials: texture worker |
| `client/src/materials/genClient.js:66` | no answer for ${answerMs} ms; textures are made on the main thread |
| `client/src/materials/genClient.js:67` | the texture worker went silent |
| `client/src/materials/genClient.js:82` | no Worker here |
| `client/src/materials/genClient.js:100` | materials: texture worker |
| `client/src/materials/genClient.js:100` | the worker failed |
| `client/src/materials/genClient.js:101` | the texture worker failed |
| `client/src/materials/genClient.js:105` | no texture worker |
| `client/src/materials/genClient.js:124` | remote:${rec.id \|\| rec.name} |
| `client/src/materials/genClient.js:151` | no texture worker |
| `client/src/materials/genWorker.js:25` | no surfaces/${id}.js |
| `client/src/materials/genWorker.js:41` | unknown request ${req.kind} |
| `client/src/materials/generate.js:19` | surfaces/${id}.js must export function* generate(tk, p) |
| `client/src/materials/generic.js:34` | meta sets the tile (the photo |
| `client/src/materials/index.js:50` | s decoder of a photo surface |
| `client/src/materials/index.js:66` | ${url}: HTTP ${res.status} |
| `client/src/materials/index.js:180` | materials: macro noise |
| `client/src/materials/index.js:190` | unknown surface "${surfaceId}", using ${DEFAULT_SURFACE_ID} |
| `client/src/materials/index.js:192` | s:${id}:${opts.vertexColors ? 1 : 0}:${opts.world ? 1 : 0}:${opts.tint ?? ''}:${opts.side ?? ''}:${opts.sway ? 1 : 0} |
| `client/src/materials/index.js:231` | f:${finishId}:${opts.tint ?? ''}:${opts.wear ?? ''}:${opts.roughness ?? ''}:${opts.intensity ?? ''}:${opts.sway ? 1 : 0}:${camo} |
| `client/src/materials/index.js:236` | unknown finish "${finishId}", using paint |
| `client/src/materials/index.js:305` | materials: warmup onProgress |
| `client/src/materials/index.js:328` | no image decoder here |
| `client/src/materials/index.js:334` | materials: photo surface ${rec.id} |
| `client/src/materials/index.js:344` | materials: warmup |
| `client/src/materials/index.js:358` | materials: detail textures |
| `client/src/materials/index.js:358` | timed out; the map loads without them |
| `client/src/materials/index.js:480` | materials: anisotropy |
| `client/src/materials/library.js:92` | materials: surfaces/${id}.js |
| `client/src/materials/library.js:151` | s top; the library |
| `client/src/materials/library.js:162` | ${rec.id}: a photo map must be square (${w} x ${h}) |
| `client/src/materials/library.js:231` | materials: generating ${rec.id} |
| `client/src/materials/preview.js:23` | (palette index) or |
| `client/src/materials/preview.js:306` | unknown finish "${parts[1]}" |
| `client/src/materials/preview.js:315` | unknown surface "${surfaceId}" |
| `client/src/materials/preview.js:324` | ${r.id} ${r.size}px ${r.ms}ms${r.source ? |
| `client/src/materials/preview.js:324` | : ''} |
| `client/src/materials/preview.js:325` | MATERIALS ${id}: warmup ${Math.round(performance.now() - t0)} ms, ${stats.textureMB} MB of textures; ${rows.join(', ')} |
| `client/src/materials/scheduler.js:16` | forgot yield* |
| `client/src/materials/shader.js:6` | tint × texture |
| `client/src/materials/shader.js:341` | materials: the surface colour chunk no longer samples blTexel |
| `client/src/materials/shader.js:342` | ${DETAIL_DECLARE}${FRAG_SURFACE_COLOR.replace(SURFACE_TEXEL, SURFACE_TEXEL + DETAIL_FETCH)}${DETAIL_TONE} |
| `client/src/materials/shader.js:345` | s normal_fragment_maps with the detail relief added to the surface |
| `client/src/materials/shader.js:348` | mapN.xy *= normalScale; |
| `client/src/materials/shader.js:349` | materials: three shader chunk normal_fragment_maps no longer scales mapN.xy |
| `client/src/materials/shader.js:354` | materials: three shader chunk "${needle}" not found in the ${where} shader |
| `client/src/materials/shader.js:367` | #define BL_SURFACE |
| `client/src/materials/shader.js:368` | #define BL_WORLD |
| `client/src/materials/shader.js:369` | #define BL_SWAY |
| `client/src/materials/shader.js:370` | #define BL_COAT_METAL |
| `client/src/materials/shader.js:372` | #define BL_DETAIL |
| `client/src/materials/shader.js:373` | #define BL_TRIPLANAR |
| `client/src/materials/shader.js:377` | #define BL_CAMO |
| `client/src/materials/shader.js:377` | #define BL_CAMO_BAKE |
| `client/src/materials/shader.js:377` | #define BL_CAMO_KIND ${camo} |
| `client/src/materials/shader.js:381` | #include <common> |
| `client/src/materials/shader.js:382` | #include <begin_vertex> |
| `client/src/materials/shader.js:383` | #include <project_vertex> |
| `client/src/materials/shader.js:387` | #include <common> |
| `client/src/materials/shader.js:387` | }${camo ? (camoLow ? CAMO_FRAG_PARS_LOW : CAMO_FRAG_PARS) : |
| `client/src/materials/shader.js:389` | #include <map_fragment> |
| `client/src/materials/shader.js:390` | #include <color_fragment> |
| `client/src/materials/shader.js:391` | #include <metalnessmap_fragment> |
| `client/src/materials/shader.js:392` | #include <aomap_fragment> |
| `client/src/materials/shader.js:393` | #include <normal_fragment_maps> |
| `client/src/materials/shader.js:398` | #include <roughnessmap_fragment> |
| `client/src/materials/shader.js:398` | ${camoLow ? CAMO_FRAG_APPLY_LOW : CAMO_FRAG_APPLY}${FRAG_FINISH_ROUGH}${CAMO_FRAG_ROUGH} |
| `client/src/materials/shader.js:399` | #include <metalnessmap_fragment> |
| `client/src/materials/shader.js:400` | #include <normal_fragment_maps> |
| `client/src/materials/shader.js:408` | : `k${f.camo}`) : |
| `client/src/materials/shader.js:409` | bl:${f.kind}:${f.world ? 'w' : ''}${f.sway ? 's' : ''}${f.coatMetal ? 'c' : ''}${f.detail ? 'd' : ''}${f.triplanar ? 't' : ''}${camo} |
| `client/src/materials/surfaces/README-FORMAT.js:52` | runs downward |
| `client/src/materials/surfaces/README-FORMAT.js:55` | & (size - 1) |
| `client/src/materials/surfaces/README-FORMAT.js:100` | f[(p + SHIFT) & (N - 1)] |
| `client/src/materials/surfaces/city_asphalt.js:10` | s size relative to the preset |
| `client/src/materials/surfaces/city_brick.js:10` | s size relative to the preset |
| `client/src/materials/surfaces/city_concrete.js:10` | s size relative to the preset |
| `client/src/materials/surfaces/city_pavement.js:10` | s size relative to the preset |
| `client/src/materials/surfaces/glass.js:48` | #include <opaque_fragment> |
| `client/src/materials/surfaces/glass.js:51` | s onBeforeCompile (`this` = the material): the library |
| `client/src/materials/surfaces/glass.js:63` | ${typeof inherited === 'function' ? inherited.call(this) : ''}:glass-coverage |
| `client/src/materials/surfaces/granite.js:9` | s size relative to the preset |
| `client/src/materials/surfaces/granite_block.js:9` | s size relative to the preset |
| `client/src/materials/surfaces/metal_plate.js:4` | diamond plate |
| `client/src/materials/surfaces/metal_rust.js:88` | = intact upper scale, |
| `client/src/materials/surfaces/quarry_gravel.js:9` | s size relative to the preset |
| `client/src/materials/surfaces/quarry_ground.js:9` | s size relative to the preset |
| `client/src/materials/surfaces/steel_corrugated.js:9` | s size relative to the preset |
| `client/src/materials/surfaces/steel_plate.js:9` | s size relative to the preset |
| `client/src/materials/texkit/canvas.js:27` | texkit canvas helpers need a browser (check tk.canvas.available first) |
| `client/src/materials/texkit/index.js:70` | texkit: size must be a power of two, got ${S} |
| `client/src/materials/texkit/index.js:189` | yield* tk.bands((y0, y1) => { ... }) |
| `client/src/materials/texkit/index.js:266` | texkit: warp needs a separate destination field |
| `client/src/materials/texkit/index.js:324` | texkit: tk.${name}(...) was called without "yield*" (sliced operators do nothing until iterated) |
| `client/src/materials/texkit/noise.js:57` | dst += amp * n |
| `client/src/materials/texkit/noise.js:57` | dst += amp * \|n\| |
| `client/src/materials/texkit/noise.js:57` | dst += amp * (1 - \|n\|)^2 |
| `client/src/materials/texkit/noise.js:114` | dst = (add ? dst : 0) + amp * uniform[0, 1) |
| `client/src/models/character/animator.js:11` | s weaponId: a gun, or |
| `client/src/models/character/animator.js:45` | s reload split (lod 1 |
| `client/src/models/character/death.js:101` | s bend leans to the leg |
| `client/src/models/character/death.js:128` | right `_right` x `_axis`), `_out` to the leg |
| `client/src/models/character/death.js:153` | s distance from the leg |
| `client/src/models/character/death.js:222` | +1 = backward, |
| `client/src/models/character/death.js:222` | +1 = to its right, |
| `client/src/models/character/death.js:238` | s bend angle (radians, 0 = the hips |
| `client/src/models/character/death.js:290` | : variant === |
| `client/src/models/character/death.js:450` | mid-plane; the knee bends at this leg |
| `client/src/models/character/dev/poseCheck.js:2` | and rotations |
| `client/src/models/character/dev/poseCheck.js:6` | s hinge against the hips |
| `client/src/models/character/dev/poseCheck.js:10` | s heading against the hips |
| `client/src/models/character/dev/poseCheck.js:18` | s yaw against the hips |
| `client/src/models/character/dev/poseCheck.js:19` | s up against the hips |
| `client/src/models/character/dev/poseCheck.js:20` | s yaw against the chest |
| `client/src/models/character/dev/poseCheck.js:22` | candy wrapper |
| `client/src/models/character/dev/poseCheck.js:111` | , footHip: |
| `client/src/models/character/dev/poseCheck.js:111` | , elbowBend: |
| `client/src/models/character/dev/poseCheck.js:111` | , elbowCross: |
| `client/src/models/character/dev/poseCheck.js:111` | , armTorso: |
| `client/src/models/character/dev/poseCheck.js:111` | , boneTwist: |
| `client/src/models/character/dev/poseCheck.js:111` | , jump: |
| `client/src/models/character/dev/poseCheck.js:122` | its length; |
| `client/src/models/character/dev/poseCheck.js:247` | ${name}${u < 0.5 ? ' upper arm' : ' forearm'} |
| `client/src/models/character/gestures.js:49` | s speed loader, a handgun |
| `client/src/models/character/gestures.js:95` | s is 0.14 s of its 0.2 s (2026-11-24) and the stab |
| `client/src/models/character/gestures.js:137` | s start to the next |
| `client/src/models/character/gestures.js:355` | s strike event: the swing the flags started (it takes the event |
| `client/src/models/character/gestures.js:533` | s pose of its swing (SLASH / STAB keys) and the torso |
| `client/src/models/character/holdPoses.js:31` | s line toward the forearm |
| `client/src/models/character/kitMaterial.js:192` | #include <opaque_fragment> |
| `client/src/models/character/kitMaterial.js:194` | #include <common> |
| `client/src/models/character/kitMaterial.js:195` | #include <begin_vertex> |
| `client/src/models/character/kitMaterial.js:196` | #include <clearcoat_normal_fragment_begin> |
| `client/src/models/character/kitMaterial.js:197` | #include <emissivemap_fragment> |
| `client/src/models/character/kitMaterial.js:202` | characters: the standard shader no longer has the chunks the soldier material extends |
| `client/src/models/character/locomotion.js:35` | s head sphere centre (shared/pose.js headHeight(crouchT) less the lean |
| `client/src/models/character/locomotion.js:486` | s head before any offset: last frame |
| `client/src/models/character/locomotion.js:486` | s pelvis (with last frame |
| `client/src/models/character/meshKit.js:92` | with a local frame at |
| `client/src/models/character/meshKit.js:92` | , rotated by euler XYZ |
| `client/src/models/character/meshKit.js:271` | , size [w, h, d], optional euler |
| `client/src/models/character/pose.js:86` | q.set(x, y, z, w) |
| `client/src/models/character/rig.js:91` | ) ? `${name.slice(0, -1)}R` : name.endsWith( |
| `client/src/models/character/rig.js:91` | ${name.slice(0, -1)}L |
| `client/src/models/character/rig.js:112` | -Z = barrel, +Y = weapon up |
| `client/src/models/character/scanMaterial.js:33` | s pale patch, uniform fabric, and is tinted (`bright`: linear luminance): on the scan |
| `client/src/models/character/scanMaterial.js:70` | #include <common> |
| `client/src/models/character/scanMaterial.js:71` | #include <map_fragment> |
| `client/src/models/character/scanMaterial.js:72` | #include <emissivemap_fragment> |
| `client/src/models/character/scanMaterial.js:77` | characters: the standard shader no longer has the chunks the scan material extends |
| `client/src/models/character/scanSoldier.js:21` | soldier.bin: ${what} |
| `client/src/models/character/scanSoldier.js:43` | not a soldier asset |
| `client/src/models/character/scanSoldier.js:47` | format ${view.getUint32(4, true)}, this build reads ${FORMAT} |
| `client/src/models/character/scanSoldier.js:49` | header runs past the end |
| `client/src/models/character/scanSoldier.js:51` | header version ${header.version} |
| `client/src/models/character/scanSoldier.js:52` | ${header.bones} bones, the rig has ${BONE_COUNT} |
| `client/src/models/character/scanSoldier.js:53` | ${header.lods?.length} LODs, the soldier uses ${LODS} |
| `client/src/models/character/scanSoldier.js:57` | unknown array type ${ref?.type} |
| `client/src/models/character/scanSoldier.js:58` | an array of ${ref.length} where ${count} belong |
| `client/src/models/character/scanSoldier.js:64` | LOD ${n} counts |
| `client/src/models/character/scanSoldier.js:76` | LOD ${n}: a triangle past the last vertex |
| `client/src/models/character/scanSoldier.js:77` | LOD ${n}: a vertex on bone ${lod.skinIndex[i]} |
| `client/src/models/character/scanSoldier.js:79` | LOD ${n}: texture names |
| `client/src/models/character/scanSoldier.js:176` | s own mode (CORS, credentials "same-origin") is the index.html preload |
| `client/src/models/character/upperBody.js:41` | s rotation, and where it passes close to that line its plane turns fast (the Longbow |
| `client/src/models/character/upperBody.js:62` | s share of a full lean |
| `client/src/models/character/upperBody.js:128` | s frame and the left hand as drawn before it, in the chest |
| `client/src/models/character/upperBody.js:196` | s frame and the left hand as last drawn, in the chest |
| `client/src/models/character/upperBody.js:206` | s frame goes from where it was drawn to the new hold |
| `client/src/models/character/upperBody.js:619` | s plane toward this one |
| `client/src/models/character/weaponRack.js:152` | s meshes and the reload split |
| `client/src/models/character/zombie.js:170` | rgb(120,${Math.round((kind === 'bloater' ? 0.3 : 0.7) * 255)},0) |
| `client/src/models/character/zombie.js:472` | #include <common> |
| `client/src/models/character/zombie.js:473` | #include <dithering_fragment> |
| `client/src/models/weapons/bulwark.js:47` | [x, y, heading] |
| `client/src/models/weapons/bulwark.js:65` | lands of radius |
| `client/src/models/weapons/bulwark.js:77` | [z, y] |
| `client/src/models/weapons/bulwark.js:122` | , finish: |
| `client/src/models/weapons/cinder.js:72` | s end cap, a little ahead of the barrel |
| `client/src/models/weapons/cinder.js:117` | , finish: |
| `client/src/models/weapons/flash.js:24` | , as |
| `client/src/models/weapons/frag.js:19` | bent into a ring of radius |
| `client/src/models/weapons/frag.js:37` | [x, y, filletRadius?] |
| `client/src/models/weapons/frag.js:87` | , cut off at the latitudes |
| `client/src/models/weapons/hammer.js:38` | [z, arc length] |
| `client/src/models/weapons/hammer.js:177` | , finish: |
| `client/src/models/weapons/hammer.js:289` | , finish: |
| `client/src/models/weapons/index.js:78` | weaponModels: ${text} |
| `client/src/models/weapons/index.js:83` | ${path} exports no valid model spec ({ id, kind, build }) |
| `client/src/models/weapons/index.js:160` | model file ${path} failed to load: ${err && err.message} |
| `client/src/models/weapons/index.js:202` | s two meshes, so a remote soldier |
| `client/src/models/weapons/index.js:228` | s vertices in weapon space, where the whole model |
| `client/src/models/weapons/index.js:259` | model "${id}" lod ${lod} lacks ${built.missing.join(', ')} (filled with defaults) |
| `client/src/models/weapons/index.js:261` | model "${id}" failed to build (stand-in used): ${err && err.message} |
| `client/src/models/weapons/index.js:269` | model "${id}" lod 1 reload split failed (the merged model is kept): ${err && err.message} |
| `client/src/models/weapons/index.js:281` | model "${id}" lod ${lod} is over budget: ${built.triangles} triangles / ${built.drawCalls} draw calls (limit ${budget.triangles} / ${budget.drawCalls}) |
| `client/src/models/weapons/index.js:320` | unknown weapon "${id}" |
| `client/src/models/weapons/judge.js:33` | s and the flute |
| `client/src/models/weapons/judge.js:36` | [x, y] |
| `client/src/models/weapons/knife.js:24` | [x0, y0, x1, y1] |
| `client/src/models/weapons/lib/action.js:17` | (front) to |
| `client/src/models/weapons/lib/action.js:43` | [x, y, z] |
| `client/src/models/weapons/lib/action.js:74` | [x, y, z] |
| `client/src/models/weapons/lib/barrels.js:10` | [z, r] |
| `client/src/models/weapons/lib/barrels.js:38` | = centre, |
| `client/src/models/weapons/lib/barrels.js:38` | = barrel radius there, |
| `client/src/models/weapons/lib/barrels.js:62` | is its rear face; it extends |
| `client/src/models/weapons/lib/finishes.js:173` | ${id}:${opts?.tint ?? ''}:${opts?.roughness ?? ''}:${opts?.intensity ?? ''}:${camo ? camo.id : ''} |
| `client/src/models/weapons/lib/furniture.js:3` | [z, y] |
| `client/src/models/weapons/lib/furniture.js:12` | [z, y] |
| `client/src/models/weapons/lib/furniture.js:15` | [z, y] |
| `client/src/models/weapons/lib/furniture.js:42` | is the web point |
| `client/src/models/weapons/lib/furniture.js:52` | [z, y] |
| `client/src/models/weapons/lib/furniture.js:122` | (rear) to |
| `client/src/models/weapons/lib/furniture.js:148` | = pivot |
| `client/src/models/weapons/lib/furniture.js:164` | (its rear face). Polymer unless |
| `client/src/models/weapons/lib/furniture.js:180` | ) to the butt ( |
| `client/src/models/weapons/lib/furniture.js:184` | = top and height at the front, |
| `client/src/models/weapons/lib/furniture.js:184` | = top of the comb and height at the butt, |
| `client/src/models/weapons/lib/furniture.js:202` | = rear face of the receiver, |
| `client/src/models/weapons/lib/furniture.js:202` | = butt, |
| `client/src/models/weapons/lib/furniture.js:202` | = tube axis, |
| `client/src/models/weapons/lib/furniture.js:202` | = toe depth below the axis, |
| `client/src/models/weapons/lib/furniture.js:275` | = top of the spine, |
| `client/src/models/weapons/lib/geo.js:143` | fn(x, y, z, out) |
| `client/src/models/weapons/lib/geo.js:171` | along X, |
| `client/src/models/weapons/lib/geo.js:171` | along Y, |
| `client/src/models/weapons/lib/geo.js:210` | and face |
| `client/src/models/weapons/lib/geo.js:239` | { at: [x, y, z], rot: [rx, ry, rz], scale: s \| [sx, sy, sz] } |
| `client/src/models/weapons/lib/kit.js:21` | receiver(kit, { finish: 'alloy' }) |
| `client/src/models/weapons/lib/kit.js:69` | { at, rot, scale, mirrorX, fine } |
| `client/src/models/weapons/lib/kit.js:85` | across (X), |
| `client/src/models/weapons/lib/kit.js:85` | up (Y), |
| `client/src/models/weapons/lib/kit.js:116` | [z, y] |
| `client/src/models/weapons/lib/kit.js:122` | [x, z] |
| `client/src/models/weapons/lib/kit.js:128` | [x, y] |
| `client/src/models/weapons/lib/kit.js:135` | [along, radius] |
| `client/src/models/weapons/lib/kit.js:146` | and length |
| `client/src/models/weapons/lib/kit.js:146` | centred on |
| `client/src/models/weapons/lib/kit.js:293` | ${target.name \|\| ''}\|${id}\|${o ? JSON.stringify(o) : ''} |
| `client/src/models/weapons/lib/kit.js:305` | is its origin and |
| `client/src/models/weapons/lib/kit.js:337` | (centre, on the sight axis) facing the shooter. Give |
| `client/src/models/weapons/lib/kit.js:338` | for a rectangular one; |
| `client/src/models/weapons/lib/kit.js:347` | { min: [x, y, z], max: [x, y, z] } |
| `client/src/models/weapons/lib/kit.js:387` | anchor ${name} |
| `client/src/models/weapons/lib/kit.js:392` | part ${name} |
| `client/src/models/weapons/lib/kit.js:443` | ${node.name \|\| 'body'}:${lens ? 'sight_glass' : bucket.finishId} |
| `client/src/models/weapons/lib/kit.js:491` | s hidden meshes, lod 1 |
| `client/src/models/weapons/lib/magazines.js:11` | case radius, |
| `client/src/models/weapons/lib/magazines.js:11` | overall length, |
| `client/src/models/weapons/lib/magazines.js:11` | neck radius (bottleneck rifle rounds), |
| `client/src/models/weapons/lib/magazines.js:24` | [z, y] |
| `client/src/models/weapons/lib/magazines.js:36` | [z, y, angle] |
| `client/src/models/weapons/lib/magazines.js:102` | [z, y] |
| `client/src/models/weapons/lib/magazines.js:128` | [z, y] |
| `client/src/models/weapons/lib/magazines.js:150` | [x, y, z] |
| `client/src/models/weapons/lib/optics.js:3` | { axisY, rearZ, frontZ } |
| `client/src/models/weapons/lib/optics.js:297` | s glass, like the eyepiece |
| `client/src/models/weapons/lib/profile.js:2` | [a, b] |
| `client/src/models/weapons/lib/profile.js:6` | [a, b] |
| `client/src/models/weapons/lib/profile.js:6` | [a, b, radius] |
| `client/src/models/weapons/lib/profile.js:7` | seg = 1 |
| `client/src/models/weapons/lib/profile.js:73` | (feed it to |
| `client/src/models/weapons/lib/profile.js:104` | (ca, cb) |
| `client/src/models/weapons/lib/profile.js:146` | (pa, pb) |
| `client/src/models/weapons/lib/profile.js:146` | (na, nb) |
| `client/src/models/weapons/lib/profile.js:167` | -gon that measures |
| `client/src/models/weapons/lib/rails.js:25` | (x, y) |
| `client/src/models/weapons/lib/rails.js:25` | [zA, zB] |
| `client/src/models/weapons/lib/rails.js:61` | along the barrel, is |
| `client/src/models/weapons/lib/rails.js:62` | (cx, cy) |
| `client/src/models/weapons/lib/rails.js:64` | [z, across] |
| `client/src/models/weapons/lib/rails.js:109` | = centre height (normally the bore axis), |
| `client/src/models/weapons/lib/rails.js:109` | outer size, |
| `client/src/models/weapons/lib/receivers.js:14` | [z, y] |
| `client/src/models/weapons/lib/receivers.js:14` | [z, y, filletRadius] |
| `client/src/models/weapons/lib/receivers.js:23` | [z, y, radius?] |
| `client/src/models/weapons/lib/receivers.js:65` | (up) or |
| `client/src/models/weapons/lib/receivers.js:82` | [z, y] |
| `client/src/models/weapons/lib/receivers.js:82` | [z, y, radius] |
| `client/src/models/weapons/lib/receivers.js:132` | along the barrel, |
| `client/src/models/weapons/lib/receivers.js:169` | = rear end, |
| `client/src/models/weapons/lib/receivers.js:182` | , finish?: string}} o `plane` = the axis the ring |
| `client/src/models/weapons/lib/solids.js:91` | [x, y] |
| `client/src/models/weapons/lib/solids.js:93` | bevelHoles: false |
| `client/src/models/weapons/lib/solids.js:94` | cap0: false |
| `client/src/models/weapons/lib/solids.js:94` | cap1: false |
| `client/src/models/weapons/lib/solids.js:186` | [z, r] |
| `client/src/models/weapons/lib/solids.js:188` | cap0: false |
| `client/src/models/weapons/lib/solids.js:188` | cap1: false |
| `client/src/models/weapons/lib/solids.js:189` | [[z0, r], [z1, r]] |
| `client/src/models/weapons/lib/solids.js:192` | flat: true |
| `client/src/models/weapons/lib/solids.js:193` | inside: true |
| `client/src/models/weapons/lib/solids.js:284` | [z, y] |
| `client/src/models/weapons/lib/solids.js:289` | [x, z] |
| `client/src/models/weapons/lib/solids.js:294` | [x, y] |
| `client/src/models/weapons/longbow.js:31` | [x, y] |
| `client/src/models/weapons/longbow.js:31` | , corners cut by |
| `client/src/models/weapons/longbow.js:31` | and eased by |
| `client/src/models/weapons/longbow.js:71` | [x, y] |
| `client/src/models/weapons/meridian.js:119` | , finish: |
| `client/src/models/weapons/parts.js:22` | models = [spec, spec, ...] |
| `client/src/models/weapons/parts.js:62` | magazine(magHandle, ...) |
| `client/src/models/weapons/parts.js:62` | boltCarrier(boltHandle, ...) |
| `client/src/models/weapons/parts.js:116` | if (kit.detail) |
| `client/src/models/weapons/preview.js:45` | ? 1 : 0, view: VIEWS.includes(view) ? view : |
| `client/src/models/weapons/preview.js:76` | position:absolute;left:12px;bottom:10px;font:12px/1.4 monospace;color:#c8ccd0;background:rgba(0,0,0,.45);padding:4px 8px;white-space:pre |
| `client/src/models/weapons/preview.js:77` | )}` : |
| `client/src/models/weapons/preview.js:107` | \|\| view === |
| `client/src/models/weapons/preview.js:114` | && def && def.slotType === |
| `client/src/models/weapons/preview.js:123` | ) \|\| |
| `client/src/models/weapons/preview.js:124` | && view !== |
| `client/src/models/weapons/vesper.js:93` | , finish: |
| `client/src/models/weapons/warden.js:126` | = top of the rail lugs, |
| `client/src/net/endpoint.js:1` | s WebSocket connects (CONTRACT 4.1). By default the page |
| `client/src/net/endpoint.js:7` | s meta tag ( |
| `client/src/net/endpoint.js:21` | ${secure ? 'wss' : 'ws'}://${loc.host}/ws |
| `client/src/net/index.js:33` | No timestamp |
| `client/src/net/index.js:89` | for the page |
| `client/src/platform/crazygames.js:162` | s room is the client |
| `client/src/platform/crazygames.js:177` | s chip shows (the shell |
| `client/src/platform/crazygames.js:178` | ) \|\| |
| `client/src/platform/crazygames.js:187` | s own room (a Quick Play, instant multiplayer |
| `client/src/platform/wordFilter.js:37` | , 1: |
| `client/src/platform/wordFilter.js:37` | , 3: |
| `client/src/platform/wordFilter.js:37` | , 4: |
| `client/src/platform/wordFilter.js:37` | , 5: |
| `client/src/platform/wordFilter.js:37` | , 7: |
| `client/src/platform/wordFilter.js:37` | , 8: |
| `client/src/platform/wordFilter.js:37` | , 9: |
| `client/src/platform/wordFilter.js:37` | , $: |
| `client/src/platform/wordFilter.js:71` | ) return |
| `client/src/render/commands.js:1` | window.__bl.exec(name, ...args) |
| `client/src/render/commands.js:67` | engine.fx: damage \| pulse \| desat \| flash \| shock \| blur \| suppress \| reset |
| `client/src/render/commands.js:103` | \|\| cmd === |
| `client/src/render/commands.js:103` | ) loaded.enable(cmd === |
| `client/src/render/commands.js:112` | \|\| cmd === |
| `client/src/render/commands.js:112` | ) timer.enable(cmd === |
| `client/src/render/dev/harness.js:32` | golden hour |
| `client/src/render/dev/harness.js:40` | late morning |
| `client/src/render/dev/harness.js:142` | ) exec( |
| `client/src/render/dev/harness.js:177` | ) ? Math.max(0, Number(query.get( |
| `client/src/render/dev/harness.js:247` | HARNESS NOTE context lost, restoring |
| `client/src/render/dev/harness.js:249` | HARNESS NOTE WEBGL_lose_context unavailable |
| `client/src/render/dev/harness.js:253` | ) \|\| |
| `client/src/render/dev/harness.js:269` | HARNESS PROBE ${JSON.stringify(probes)} |
| `client/src/render/dev/harness.js:273` | HARNESS READY quality=${info.preset} auto=${info.auto} pixelRatio=${info.pixelRatio.toFixed(2)} calls=${info.stats.drawCalls} tris=${info.stats.triangles} shado |
| `client/src/render/dev/harness.js:277` | ) !== |
| `client/src/render/dev/harness.js:283` | main ${info.stats.drawCalls} calls ${info.stats.triangles} tris   shadow ${info.shadow.mapSize}px ${info.stats.shadowCalls} calls   lights ${info.lights.live.le |
| `client/src/render/dev/harness.js:285` | ) === |
| `client/src/render/dev/harness.js:291` | HARNESS START quality=${quality} presets=${Object.keys(QUALITY).join('/')} |
| `client/src/render/dev/harness.js:297` | HARNESS ERROR ${err?.message \|\| err} |
| `client/src/render/flashlight.js:81` | (prefers-reduced-motion: reduce) |
| `client/src/render/gpuTimer.js:1` | engine.gpu on |
| `client/src/render/index.js:88` | ${material.id}\|${o.isInstancedMesh ? 1 : 0}${o.instanceColor ? 1 : 0}${o.isSkinnedMesh ? 1 : 0}${o.isBatchedMesh ? 1 : 0}${o.receiveShadow ? 1 : 0}${o.isPoints |
| `client/src/render/index.js:135` | engine.gpu on |
| `client/src/render/index.js:156` | engine.tune key value |
| `client/src/render/index.js:311` | engine.tune key value |
| `client/src/render/index.js:469` | s, and the shadow map |
| `client/src/render/index.js:486` | once with |
| `client/src/render/index.js:486` | into a tiny target of the frame's format, under |
| `client/src/render/index.js:508` | s depth material for `material` (WebGLShadowMap |
| `client/src/render/index.js:578` | s (or a match |
| `client/src/render/index.js:592` | d:${o.customDepthMaterial ? o.customDepthMaterial.id : ''}:${m.shadowSide ?? m.side}:${m.map && m.alphaTest > 0 ? 1 : 0}${m.alphaMap && m.alphaTest > 0 ? 1 : 0} |
| `client/src/render/index.js:606` | s depth programs, the scope lens |
| `client/src/render/index.js:784` | engine: shader patches not applied (${failed.join(', ')}) |
| `client/src/render/index.js:787` | engine: ${note} |
| `client/src/render/index.js:837` | s shape, and the world |
| `client/src/render/index.js:1042` | s lens resolution, on top of the pixel ratio (which carries the governor |
| `client/src/render/lightPool.js:197` | s counts leave in the scenes (setLimits |
| `client/src/render/lightPool.js:216` | s worth of draw calls. With `viewLite` it keeps the preset |
| `client/src/render/lightPool.js:259` | selects the wider UV cone; |
| `client/src/render/pmrem.js:4` | s two (the engine |
| `client/src/render/pmrem.js:27` | s generator go: `dispose` frees its programs and targets (the sky |
| `client/src/render/post.js:185` | ${c.smaa ? 's' : fxaa ? 'f' : 'n'}${c.ao ? 'a' : '-'}${c.bloom ? 'b' : '-'}${c.grain ? 'g' : '-'}${c.ca ? 'c' : '-'} |
| `client/src/render/post.js:252` | engine.tune grainAmount 0 |
| `client/src/render/post.js:385` | s bloom-lite final (USE_BLOOM + USE_GRAIN without USE_CA): the audit |
| `client/src/render/post.js:478` | gtao ${cfg.aoSlices}x${cfg.aoSteps} @1/2 |
| `client/src/render/post.js:478` | ao-blur x2 @1/2 |
| `client/src/render/post.js:479` | bloom ${cfg.levels.length} down + ${cfg.levels.length - 1} up |
| `client/src/render/post.js:481` | final${cfg.fxaa ? '+fxaa' : ''}${sharp > 0 ? '+sharpen' : ''}${cfg.ao ? '+ao' : ''}${cfg.bloom ? '+bloom' : ''}${cfg.grain ? '+grain' : ''}${cfg.ca ? '+ca' : '' |
| `client/src/render/post.js:482` | smaa x3 |
| `client/src/render/quality.js:48` | engine.tune fxaa false |
| `client/src/render/quality.js:58` | Radeon RX <4 digits> |
| `client/src/render/quality.js:59` | Radeon RX Vega 8 |
| `client/src/render/quality.js:69` | Radeon(TM) Graphics |
| `client/src/render/quality.js:132` | lensAmount >= 1 |
| `client/src/render/scopeLens.js:107` | s own early-z), then three |
| `client/src/render/scopeLens.js:199` | s type and colour space (the 8-bit sRGB fallback included), so the world |
| `client/src/render/shaderPatches.js:10` | RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); |
| `client/src/render/shaderPatches.js:11` | #if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct ) |
| `client/src/render/shaderPatches.js:12` | #pragma unroll_loop_end |
| `client/src/render/shaderPatches.js:13` | return mix( 1.0, shadow, shadowIntensity ); |
| `client/src/render/shaderPatches.js:36` | ${src.slice(0, at)}if ( directLight.visible ) ${src.slice(at)} |
| `client/src/render/shaderPatches.js:60` | NUM_SPOT_LIGHTS < 4 |
| `client/src/render/shaderPatches.js:66` | shadow = ( |
| `client/src/render/shaderPatches.js:68` | ) * 0.2; |
| `client/src/render/sky.js:1` | the sky as a light source |
| `client/src/render/sky.js:23` | gl_FragColor = vec4( texColor, 1.0 ); |
| `client/src/render/sky.js:24` | uniform float showSunDisc; |
| `client/src/render/sky.js:29` | s aureole runs to hundreds of times the dome |
| `client/src/render/sky.js:44` | s radiance, as a multiple of the dome |
| `client/src/render/sky.js:226` | the Sky addon shader changed: sky scaling / desaturation is off |
| `client/src/render/sky.js:237` | s draws find them ready. The boot |
| `client/src/render/sky.js:278` | s own shape (the generator |
| `client/src/render/sky.js:303` | s linear colour (tints the first-person studio |
| `client/src/render/viewProbe.js:1` | s own image-based light (CONTRACT 9.4 "First-person layer"). The world |
| `client/src/render/viewProbe.js:8` | s own hue (the lighting sky |
| `client/src/render/viewProbe.js:24` | s shape: multiples of the sky |
| `client/src/render/viewProbe.js:36` | s own colour in the band, the key and the ground (the rest is the sky |
| `client/src/render/viewProbe.js:39` | s and the sun |
| `client/src/render/warmDraw.js:10` | s geometry (and an instanced mesh |
| `client/src/render/warmDraw.js:44` | once with |
| `client/src/render/warmDraw.js:44` | into the renderer's current target, under |
| `client/src/render/worldGate.js:13` | s warm-up compiles them anyway. With no world and none building (the site |
| `client/src/ui/hud/bomb.js:21` | Bomb carried |
| `client/src/ui/hud/bomb.js:22` | Bomb dropped |
| `client/src/ui/hud/bomb.js:23` | Bomb planted — SITE ${SITE_LABEL} |
| `client/src/ui/hud/bomb.js:24` | Bomb defused |
| `client/src/ui/hud/bomb.js:25` | Bomb exploded |
| `client/src/ui/hud/bomb.js:28` | You have the bomb — plant at SITE ${SITE_LABEL} |
| `client/src/ui/hud/bomb.js:49` | , who: |
| `client/src/ui/hud/bomb.js:49` | , tone: |
| `client/src/ui/hud/bomb.js:49` | , clock: |
| `client/src/ui/hud/bomb.js:50` | , who: |
| `client/src/ui/hud/bomb.js:50` | , tone: |
| `client/src/ui/hud/bomb.js:50` | , clock: |
| `client/src/ui/hud/bomb.js:71` | ${name} has the bomb |
| `client/src/ui/hud/bomb.js:81` | s own clock (server ms), read on the server |
| `client/src/ui/hud/bomb.js:112` | Stay still to plant at SITE ${SITE_LABEL} |
| `client/src/ui/hud/bomb.js:116` | ${name} has the bomb |
| `client/src/ui/hud/bomb.js:120` | Defend SITE ${SITE_LABEL} |
| `client/src/ui/hud/bomb.js:127` | Recover the bomb |
| `client/src/ui/hud/bomb.js:127` | Guard the dropped bomb |
| `client/src/ui/hud/bomb.js:144` | Protect the planted bomb |
| `client/src/ui/hud/bomb.js:150` | Stay still to defuse |
| `client/src/ui/hud/bomb.js:150` | Defuse at SITE ${SITE_LABEL} |
| `client/src/ui/hud/bomb.js:173` | hud-bomb__bar ${cls} |
| `client/src/ui/hud/bounty.js:1` | Most wanted |
| `client/src/ui/hud/bounty.js:3` | NAME is MOST WANTED |
| `client/src/ui/hud/bounty.js:3` | BY ended NAME's bounty |
| `client/src/ui/hud/bounty.js:5` | YOU ARE MOST WANTED |
| `client/src/ui/hud/bounty.js:8` | s head is the characters |
| `client/src/ui/hud/bounty.js:15` | s own line (the brief |
| `client/src/ui/hud/bounty.js:16` | You are most wanted |
| `client/src/ui/hud/bounty.js:17` | s words: "A is MOST WANTED", "B ended A |
| `client/src/ui/hud/bounty.js:18` | , wanted: |
| `client/src/ui/hud/bounty.js:18` | , ended: |
| `client/src/ui/hud/bounty.js:18` | , bounty: |
| `client/src/ui/hud/bounty.js:38` | , verb: FEED_WORDS.ended, victim: possessive(p.prevName), victimTone: TONE[p.prevRelation] \|\| |
| `client/src/ui/hud/bounty.js:43` | , verb: FEED_WORDS.is, victim: |
| `client/src/ui/hud/bounty.js:43` | , victimTone: |
| `client/src/ui/hud/chat.js:52` | Chat message |
| `client/src/ui/hud/chat.js:120` | \|\| e.key === |
| `client/src/ui/hud/chat.js:120` | \|\| e.key === |
| `client/src/ui/hud/chat.js:120` | \|\| e.key === |
| `client/src/ui/hud/chat.js:155` | : String(p.name \|\| |
| `client/src/ui/hud/chat.js:173` | Too many speakers |
| `client/src/ui/hud/commands.js:21` | Hold the line |
| `client/src/ui/hud/commands.js:21` | ) => named.status?.show(String(title), String(sub), |
| `client/src/ui/hud/commands.js:28` | : self ? ctx.game?.getPlayerName(ctx.game.getLocalId()) \|\| |
| `client/src/ui/hud/commands.js:53` | Two pushing the east stairs |
| `client/src/ui/hud/commands.js:65` | no remote player ${id} |
| `client/src/ui/hud/commands.js:67` | ${r.name} pinged for ${MINIMAP_FIRE_PING} s |
| `client/src/ui/hud/compass.js:16` | s one line); these are only the fallbacks. The labels are the HUD |
| `client/src/ui/hud/compass.js:20` | "Archivo", "Arial Narrow", sans-serif |
| `client/src/ui/hud/compass.js:60` | rgba(0, 0, 0, 0.9) |
| `client/src/ui/hud/compass.js:77` | 600 condensed ${Math.round(12 * unit)}px ${font} |
| `client/src/ui/hud/controlsCard.js:38` | Menu & loadout |
| `client/src/ui/hud/controlsCard.js:40` | Drag left to move, right to look |
| `client/src/ui/hud/crosshair.js:17` | -500 -500 1000 1000 |
| `client/src/ui/hud/crosshair.js:21` | ${base}__arm ${base}__arm--${dir} |
| `client/src/ui/hud/crosshair.js:33` | hud-cross bl-xhair |
| `client/src/ui/hud/crosshair.js:36` | , pathLength: |
| `client/src/ui/hud/crosshair.js:38` | .bl-xhair__arm > i |
| `client/src/ui/hud/crosshair.js:50` | rotate(45deg) scale(1.3) |
| `client/src/ui/hud/crosshair.js:50` | rotate(45deg) scale(1) |
| `client/src/ui/hud/crosshair.js:50` | rotate(45deg) scale(1) |
| `client/src/ui/hud/crosshair.js:51` | rotate(45deg) scale(0.8) |
| `client/src/ui/hud/crosshair.js:51` | rotate(45deg) scale(1.25) |
| `client/src/ui/hud/crosshair.js:51` | rotate(45deg) scale(1.2) |
| `client/src/ui/hud/crosshair.js:51` | rotate(45deg) scale(1.6) |
| `client/src/ui/hud/damage.js:30` | ${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)} |
| `client/src/ui/hud/damage.js:35` | M${pt(-halfSpan, r)}A${r} ${r} 0 0 1 ${pt(halfSpan, r)} |
| `client/src/ui/hud/damage.js:45` | -150 -150 300 300 |
| `client/src/ui/hud/damage.js:49` | hud-dmg__keyline hud-dmg__second |
| `client/src/ui/hud/damage.js:50` | hud-dmg__edge hud-dmg__second |
| `client/src/ui/hud/deathCard.js:16` | Hold Space near crates to climb · Double-tap Space to vault barriers |
| `client/src/ui/hud/deathCard.js:17` | Hold G to aim your grenade trajectory before throwing |
| `client/src/ui/hud/deathCard.js:18` | Standing still while firing tightens weapon spread |
| `client/src/ui/hud/deathCard.js:19` | Use Q / E to lean around corners without exposing your body |
| `client/src/ui/hud/deathCard.js:20` | Crouch or walk slowly to quiet your footsteps near enemies |
| `client/src/ui/hud/deathCard.js:34` | hud-tag hud-death__head |
| `client/src/ui/hud/deathCard.js:37` | Their health |
| `client/src/ui/hud/deathCard.js:39` | hud-bar hud-death__hpbar |
| `client/src/ui/hud/deathCard.js:45` | Respawn in |
| `client/src/ui/hud/deathCard.js:47` | hud-bar hud-death__spawnbar |
| `client/src/ui/hud/deathCard.js:57` | Change loadout |
| `client/src/ui/hud/deathCard.js:68` | Click to play |
| `client/src/ui/hud/deathCard.js:117` | Killed by your own |
| `client/src/ui/hud/deathCard.js:117` | Killed by |
| `client/src/ui/hud/deathCard.js:118` | The world |
| `client/src/ui/hud/deathCard.js:120` | Killed by |
| `client/src/ui/hud/deathCard.js:123` | : causeName \|\| |
| `client/src/ui/hud/deathCard.js:137` | ${prompt ? 1 : 0}\|${key} |
| `client/src/ui/hud/deathCard.js:146` | Change loadout |
| `client/src/ui/hud/deathCard.js:149` | Buy from the pause menu |
| `client/src/ui/hud/deathCard.js:149` | Change loadout from the pause menu |
| `client/src/ui/hud/deathCard.js:165` | Next life  ·  ${p ? p.name : l.primary}  /  ${s ? s.name : l.secondary}  /  ${t ? t.name : l.tactical} |
| `client/src/ui/hud/deathCard.js:173` | && S.device === |
| `client/src/ui/hud/deathCard.js:174` | Click to resume |
| `client/src/ui/hud/deathCard.js:174` | Click to play |
| `client/src/ui/hud/deathCard.js:191` | Next round |
| `client/src/ui/hud/deathCard.js:191` | Respawn in |
| `client/src/ui/hud/dev/fakeDom.js:197` | .a > b |
| `client/src/ui/hud/emoteWheel.js:37` | ${emote.key} ${emote.label} |
| `client/src/ui/hud/feed.js:5` | MOST WANTED |
| `client/src/ui/hud/feed.js:31` | , killer: |
| `client/src/ui/hud/feed.js:31` | , victim: |
| `client/src/ui/hud/feed.js:31` | , cause: |
| `client/src/ui/hud/feed.js:31` | , headshot: false, killerTone: |
| `client/src/ui/hud/feed.js:31` | , victimTone: |
| `client/src/ui/hud/feed.js:31` | , verb: |
| `client/src/ui/hud/feed.js:31` | , kind: |
| `client/src/ui/hud/feed.js:31` | , tail: |
| `client/src/ui/hud/feed.js:31` | , tag: |
| `client/src/ui/hud/feed.js:97` | s row: the medal HUD |
| `client/src/ui/hud/feed.js:130` | s row: a reused item |
| `client/src/ui/hud/feed.js:148` | ${p.name} joined |
| `client/src/ui/hud/feed.js:151` | ${p.name} left |
| `client/src/ui/hud/feed.js:161` | fn(item, killPayload) |
| `client/src/ui/hud/feed.js:167` | s tag: another module |
| `client/src/ui/hud/glyphs.js:9` | M${x} ${y}h${w}v${hh}h${-w}z |
| `client/src/ui/hud/glyphs.js:11` | M${x} ${y}v${hh}h${w}v${-hh}z |
| `client/src/ui/hud/glyphs.js:14` | M${c[0]} ${c[1]} |
| `client/src/ui/hud/glyphs.js:15` | L${c[i]} ${c[i + 1]} |
| `client/src/ui/hud/glyphs.js:19` | M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0z |
| `client/src/ui/hud/glyphs.js:20` | M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z |
| `client/src/ui/hud/glyphs.js:22` | ${R(x, y + 3.2, w, 1.3)}${R(x + w - 1.3, y, 1.3, 3.2)} |
| `client/src/ui/hud/glyphs.js:133` | ${R(19, 20.8, 10.4, 1.3)}${P(28.1, 16.6, 29.4, 16.6, 29.4, 22.1, 28.1, 22.1)} |
| `client/src/ui/hud/glyphs.js:141` | M13.4 7.4h13.4q1 0 1 1v10.4q0 1-1 1H13.4z |
| `client/src/ui/hud/glyphs.js:143` | M5.2 11.8L10.6 10.6Q13.8 17.6 12.8 22.4L13.2 30H3.4Q1.2 25.4 4 19.2z |
| `client/src/ui/hud/glyphs.js:144` | ${R(15, 24.6, 10.2, 1.3)}${R(23.9, 21.6, 1.3, 3)} |
| `client/src/ui/hud/glyphs.js:174` | M6 28.6V13.4a8 8 0 0 1 16 0v15.2h3v2.4H3v-2.4z |
| `client/src/ui/hud/glyphs.js:182` | M6 12.4h15.6v7.2H6q-3.4-3.6 0-7.2z |
| `client/src/ui/hud/glyphs.js:188` | M14 9.2c5.6 0 9.6 4.4 9.6 10.2s-4 10.4-9.6 10.4S4.4 25.2 4.4 19.4 8.4 9.2 14 9.2z |
| `client/src/ui/hud/glyphs.js:206` | M6.4 10.4q0-1.6 1.6-1.6h10q1.6 0 1.6 1.6v17.4q0 1.6-1.6 1.6H8q-1.6 0-1.6-1.6z |
| `client/src/ui/hud/glyphs.js:249` | M11 3c4.4 0 7.4 3 7.4 7.4v11.2c0 4.4-3 7.4-7.4 7.4s-7.4-3-7.4-7.4V10.4C3.6 6 6.6 3 11 3z |
| `client/src/ui/hud/glyphs.js:251` | M11 4.8c3.4 0 5.6 2.2 5.6 5.6v11.2c0 3.4-2.2 5.6-5.6 5.6s-5.6-2.2-5.6-5.6V14h4.7V4.9c.3-.1.6-.1.9-.1z |
| `client/src/ui/hud/glyphs.js:262` | M14 3l10 3.6v8.6c0 6.4-4.2 11-10 13.8C8.2 26.2 4 21.6 4 15.2V6.6z |
| `client/src/ui/hud/glyphs.js:262` | M14 6.2v19.4c-4.4-2.4-7.2-5.8-7.2-10.6V8.8z |
| `client/src/ui/hud/glyphs.js:270` | <svg class="hud-glyph"> |
| `client/src/ui/hud/glyphs.js:275` | hud-glyph ${className} |
| `client/src/ui/hud/glyphs.js:286` | 0 0 ${g.w} 32 |
| `client/src/ui/hud/guide.js:1` | s prompts (CONTRACT 9.13 "Guide"): in a new player |
| `client/src/ui/hud/guide.js:3` | [R] RELOAD |
| `client/src/ui/hud/guide.js:26` | ], text: |
| `client/src/ui/hud/guide.js:26` | , touch: |
| `client/src/ui/hud/guide.js:27` | Look around |
| `client/src/ui/hud/guide.js:27` | Drag on the right to look |
| `client/src/ui/hud/guide.js:29` | Aim down sights |
| `client/src/ui/hud/guide.js:30` | ], glyph: |
| `client/src/ui/hud/guide.js:30` | , text: |
| `client/src/ui/hud/guide.js:31` | Push the stick all the way to sprint |
| `client/src/ui/hud/guide.js:32` | ], glyph: |
| `client/src/ui/hud/guide.js:32` | , text: |
| `client/src/ui/hud/guide.js:34` | ], glyph: |
| `client/src/ui/hud/guide.js:34` | , text: |
| `client/src/ui/hud/guide.js:35` | ], glyph: |
| `client/src/ui/hud/guide.js:35` | , text: |
| `client/src/ui/hud/guide.js:37` | ], glyph: |
| `client/src/ui/hud/guide.js:37` | , text: |
| `client/src/ui/hud/guide.js:37` | , touch: |
| `client/src/ui/hud/guide.js:38` | ], glyph: |
| `client/src/ui/hud/guide.js:38` | , text: |
| `client/src/ui/hud/guide.js:40` | Reach a downed teammate |
| `client/src/ui/hud/guide.js:51` | s share is capped (a spawn |
| `client/src/ui/hud/guideSteps.js:3` | , read from the predicted state) and the player's actions ( |
| `client/src/ui/hud/guideSteps.js:6` | s and COD Mobile |
| `client/src/ui/hud/guideSteps.js:40` | MOVE WASD |
| `client/src/ui/hud/guideSteps.js:82` | s start to the next one |
| `client/src/ui/hud/guideSteps.js:137` | , state: |
| `client/src/ui/hud/header.js:15` | hud-score__side hud-score__side--${modifier} ${tone} |
| `client/src/ui/hud/header.js:18` | hud-bar hud-score__bar |
| `client/src/ui/hud/header.js:30` | hud-score hud-plate |
| `client/src/ui/hud/header.js:108` | Practice range |
| `client/src/ui/hud/header.js:117` | Targets down |
| `client/src/ui/hud/header.js:122` | s own kills against the best other player |
| `client/src/ui/hud/header.js:149` | ROUND ${round} |
| `client/src/ui/hud/hints.js:23` | hud-hint hud-hint--${modifier} |
| `client/src/ui/hud/hints.js:28` | hud-bar hud-hint__bar |
| `client/src/ui/hud/hints.js:43` | Spawn protection |
| `client/src/ui/hud/hints.js:55` | No ammo |
| `client/src/ui/hud/hints.js:57` | Swap weapon |
| `client/src/ui/hud/hints.js:76` | Low ammo |
| `client/src/ui/hud/index.js:179` | Click to resume |
| `client/src/ui/hud/index.js:179` | Click to play |
| `client/src/ui/hud/index.js:184` | s aim feel (shared/aimFeel.js), and how strongly the scope is drawn under it (the scope body, the top |
| `client/src/ui/hud/index.js:231` | (pointer: coarse) |
| `client/src/ui/hud/index.js:296` | && S.device === |
| `client/src/ui/hud/index.js:357` | hud-root is-hidden |
| `client/src/ui/hud/index.js:363` | ]) h( |
| `client/src/ui/hud/index.js:363` | hud-scrim hud-scrim--${corner} |
| `client/src/ui/hud/killcam.js:7` | s DOM helpers (util.js) come from index.js: this chunk imports none of the HUD |
| `client/src/ui/hud/killcam.js:9` | Play of the Match |
| `client/src/ui/hud/killcam.js:10` | s name, what the moment was: the replay |
| `client/src/ui/hud/killcam.js:21` | Killed by |
| `client/src/ui/hud/killcam.js:25` | Play of the Match |
| `client/src/ui/hud/killcam.js:27` | s outcome in caps: the card |
| `client/src/ui/hud/killcam.js:36` | hud-kc__bar hud-kc__bar--top |
| `client/src/ui/hud/killcam.js:37` | hud-kc__bar hud-kc__bar--bottom |
| `client/src/ui/hud/killcam.js:61` | Save clip |
| `client/src/ui/hud/killcam.js:67` | s, or the page |
| `client/src/ui/hud/killcam.js:90` | hud-kc__tick hud-kc__tick--${i} |
| `client/src/ui/hud/killcam.js:92` | hud-kc__x hud-kc__x--${i} |
| `client/src/ui/hud/killcam.js:99` | s outcome, the card |
| `client/src/ui/hud/killcam.js:182` | ) \|\| |
| `client/src/ui/hud/killcam.js:195` | s over the world (black, its title), the outcome moment |
| `client/src/ui/hud/killcam.js:214` | Match End |
| `client/src/ui/hud/killcam.js:215` | s word over the moment (the match |
| `client/src/ui/hud/killcam.js:225` | s clip (7.5): film the play phase (never the title/cut) to the replay |
| `client/src/ui/hud/killcam.js:262` | s reticle, off while it aims down its sights (its gun |
| `client/src/ui/hud/killcamText.js:1` | s words (killcam.js; CONTRACT 9.13): pure, so tests read them without the frame |
| `client/src/ui/hud/killcamText.js:4` | s line for the moment: the gun, a headshot (once: not when the kill |
| `client/src/ui/hud/killcamText.js:12` | ${r.killerHp} HP |
| `client/src/ui/hud/levelStamp.js:2` | challenge { level } |
| `client/src/ui/hud/levelStamp.js:9` | over what it unlocks ( |
| `client/src/ui/hud/levelStamp.js:23` | player card |
| `client/src/ui/hud/levelStamp.js:26` | Crimson camo unlocked |
| `client/src/ui/hud/levelStamp.js:36` | ${u.name}${noun ? |
| `client/src/ui/hud/levelStamp.js:36` | : ''} unlocked |
| `client/src/ui/hud/levelStamp.js:51` | Level up |
| `client/src/ui/hud/levelStamp.js:58` | translate3d(-24px, 0, 0) |
| `client/src/ui/hud/levelStamp.js:85` | Level ${level}. ${line} |
| `client/src/ui/hud/levelStamp.js:85` | Level ${level} |
| `client/src/ui/hud/list.js:38` | ${opts.className}__row is-free |
| `client/src/ui/hud/list.js:48` | translate3d(0,calc(${opts.rowVar} * ${dir}),0) |
| `client/src/ui/hud/list.js:50` | translate3d(0,calc(${opts.rowVar} * ${-dir}),0) |
| `client/src/ui/hud/medals.js:5` | HEADSHOT · LONGSHOT · REVENGE |
| `client/src/ui/hud/medals.js:35` | RELENTLESS ×7 |
| `client/src/ui/hud/medals.js:37` | ${medalInfo(best).name} ×${k.streak} |
| `client/src/ui/hud/medals.js:145` | s id ( |
| `client/src/ui/hud/minimap.js:33` | "Archivo", "Arial Narrow", sans-serif |
| `client/src/ui/hud/minimap.js:34` | rgba(6, 8, 10, 0.85) |
| `client/src/ui/hud/minimap.js:95` | 600 condensed ${Math.round(12 * unit)}px ${font} |
| `client/src/ui/hud/minimap.js:208` | rgba(230, 232, 234, 0.1) |
| `client/src/ui/hud/minimap.js:218` | rgba(230, 232, 234, 0.07) |
| `client/src/ui/hud/minimap.js:263` | 600 condensed ${Math.round(13 * unit)}px ${font} |
| `client/src/ui/hud/minimapBake.js:30` | = world position of the canvas' top-left corner; |
| `client/src/ui/hud/netstat.js:25` | hud-net__stat is-hidden |
| `client/src/ui/hud/netstat.js:102` | Low FPS detected |
| `client/src/ui/hud/netstat.js:102` | Try Low quality in Settings |
| `client/src/ui/hud/objective.js:52` | 0 0 16 16 |
| `client/src/ui/hud/objective.js:53` | M8 1 L14 14 L8 10.5 L2 14 Z |
| `client/src/ui/hud/objective.js:91` | 0 0 64 64 |
| `client/src/ui/hud/objective.js:102` | M32 6 A26 26 0 0 1 32 58 |
| `client/src/ui/hud/objective.js:104` | M32 6 A26 26 0 0 0 32 58 |
| `client/src/ui/hud/objective.js:113` | rotate(${((i / 200) * 180).toFixed(1)} 32 32) |
| `client/src/ui/hud/objective.js:151` | ${(remainingTenths / 10).toFixed(1)}s |
| `client/src/ui/hud/ping.js:2` | ANA pinged an enemy |
| `client/src/ui/hud/popups.js:2` | +100  Eliminated Brandt |
| `client/src/ui/hud/popups.js:2` | +25  Headshot |
| `client/src/ui/hud/popups.js:4` | s stamp (medals.js, a chunk loaded with the match), not this module |
| `client/src/ui/hud/popups.js:52` | ) : |
| `client/src/ui/hud/popups.js:67` | && p.label === |
| `client/src/ui/hud/popups.js:68` | Eliminated ${victim} |
| `client/src/ui/hud/practice.js:6` | s hits and kills on Training |
| `client/src/ui/hud/practice.js:6` | Knife targets |
| `client/src/ui/hud/practice.js:14` | hud-practice__num ${cls} |
| `client/src/ui/hud/practice.js:25` | knife hits |
| `client/src/ui/hud/practice.js:26` | knife kills |
| `client/src/ui/hud/practice.js:69` | ${shots > 0 ? Math.round((100 * hits) / shots) : 0}% |
| `client/src/ui/hud/preview.js:94` | rgb(${v},${Math.floor(v * (0.8 + rnd() * 0.2))},${Math.floor(v * (0.6 + rnd() * 0.4))}) |
| `client/src/ui/hud/preview.js:105` | display:grid;grid-template-columns:repeat(3,1fr);gap:18px 28px;padding:48px 56px;align-content:start;background:rgba(11,13,15,0.6) |
| `client/src/ui/hud/preview.js:125` | s map, enlarged on the dial |
| `client/src/ui/hud/preview.js:131` | width:${Math.floor(baked.canvas.width * scale)}px;height:${Math.floor(baked.canvas.height * scale)}px;background:rgba(11,13,15,0.74) |
| `client/src/ui/hud/preview.js:141` | ] = id.split( |
| `client/src/ui/hud/preview.js:163` | )) stage.ctx.settings.set( |
| `client/src/ui/hud/preview.js:243` | , cause: |
| `client/src/ui/hud/preview.js:284` | Brandt joined the match |
| `client/src/ui/hud/preview.js:285` | Two pushing east stairs, one on the platform |
| `client/src/ui/hud/preview.js:286` | gg so far |
| `client/src/ui/hud/preview.js:300` | Holding office door, need a smoke on apron |
| `client/src/ui/hud/preview.js:313` | Get 8 headshot kills |
| `client/src/ui/hud/preview.js:313` | Get 25 kills |
| `client/src/ui/hud/progressToast.js:5` | Challenge complete |
| `client/src/ui/hud/progressToast.js:9` | challenge { setComplete } |
| `client/src/ui/hud/progressToast.js:27` | +1,000 XP |
| `client/src/ui/hud/progressToast.js:28` | +${DAILY_SET_XP.toLocaleString('en-US')} XP |
| `client/src/ui/hud/progressToast.js:87` | Daily set complete |
| `client/src/ui/hud/progressToast.js:88` | All three done |
| `client/src/ui/hud/progressToast.js:92` | Challenge complete |
| `client/src/ui/hud/progressToast.js:94` | ${Math.min(tick.progress, tick.target)}/${tick.target} |
| `client/src/ui/hud/revive.js:4` | s name with a channel bar. Progress is the server |
| `client/src/ui/hud/revive.js:94` | A TEAMMATE MUST REACH YOU — SIDEARM ONLY |
| `client/src/ui/hud/revive.js:103` | ${name} IS DOWN — REACH THEM |
| `client/src/ui/hud/revive.js:103` | TEAMMATE DOWN — REACH THEM |
| `client/src/ui/hud/revive.js:107` | CRAWL CLEAR |
| `client/src/ui/hud/scope.js:29` | translateX(-50%) rotate(${tenths / 10}deg) |
| `client/src/ui/hud/scope.js:34` | -500 -500 1000 1000 |
| `client/src/ui/hud/scope.js:35` | , { class: |
| `client/src/ui/hud/scope.js:36` | , { class: |
| `client/src/ui/hud/scope.js:57` | M${-reach} -4.2L${-inner - 8} -4.2L${-inner} 0L${-inner - 8} 4.2L${-reach} 4.2z |
| `client/src/ui/hud/scope.js:58` | M${reach} -4.2L${inner + 8} -4.2L${inner} 0L${inner + 8} 4.2L${reach} 4.2z |
| `client/src/ui/hud/scope.js:59` | M-4.2 ${reach}L-4.2 ${inner + 8}L0 ${inner}L4.2 ${inner + 8}L4.2 ${reach}z |
| `client/src/ui/hud/scoreboard.js:3` | ALPHA 34 — 29 BRAVO |
| `client/src/ui/hud/scoreboard.js:22` | 1 operator |
| `client/src/ui/hud/scoreboard.js:22` | ${n} operators |
| `client/src/ui/hud/scoreboard.js:23` | Room ${code} |
| `client/src/ui/hud/scoreboard.js:26` | hud-board__table hud-board__table--${modifier} |
| `client/src/ui/hud/scoreboard.js:36` | hud-board__stat hud-board__stat--ping |
| `client/src/ui/hud/scoreboard.js:42` | hud-board__row is-free |
| `client/src/ui/hud/scoreboard.js:59` | hud-board__stat hud-board__stat--ping |
| `client/src/ui/hud/scoreboard.js:75` | score, the player |
| `client/src/ui/hud/scoreboard.js:77` | hud-board__statename is-friendly |
| `client/src/ui/hud/scoreboard.js:82` | hud-board__statename is-hostile |
| `client/src/ui/hud/scoreboard.js:169` | The score counts the rounds won, not the kills. |
| `client/src/ui/hud/scoreboard.js:170` | The score counts rounds won, not kills |
| `client/src/ui/hud/scoreboard.js:182` | ${total} / ${room ? room.maxPlayers : MAX_PLAYERS} operators |
| `client/src/ui/hud/scoreboard.js:232` | ${total} / ${room ? room.maxPlayers : MAX_PLAYERS} operators |
| `client/src/ui/hud/site.js:13` | s letter ( |
| `client/src/ui/hud/site.js:19` | , clock: |
| `client/src/ui/hud/site.js:19` | , tone: |
| `client/src/ui/hud/site.js:20` | , clock: |
| `client/src/ui/hud/site.js:20` | , tone: |
| `client/src/ui/hud/site.js:32` | SITE MOVES TO ${hardpointLetter(site.nextIndex)} IN ${secs}s |
| `client/src/ui/hud/site.js:37` | HOLD SITE ${hardpointLetter(site.index)} |
| `client/src/ui/hud/site.js:49` | ON SITE ${letter} |
| `client/src/ui/hud/site.js:49` | HOLD SITE ${letter} |
| `client/src/ui/hud/site.js:52` | NEXT ${hardpointLetter(site.nextIndex)} IN ${secs}s |
| `client/src/ui/hud/spectate.js:3` | s eye (cameraRig |
| `client/src/ui/hud/spectate.js:14` | s life streak after that kill) for the local player |
| `client/src/ui/hud/spectate.js:51` | Spectate next player |
| `client/src/ui/hud/spectate.js:71` | hud-watch__next hud-watch__cam |
| `client/src/ui/hud/spectate.js:73` | Cycle spectator camera |
| `client/src/ui/hud/spectate.js:74` | CAM: FIRST |
| `client/src/ui/hud/spectate.js:79` | CAM: ${String(mode).toUpperCase()} |
| `client/src/ui/hud/spectate.js:100` | ${shown} STREAK |
| `client/src/ui/hud/spectate.js:168` | WATCHING ${upper(name)} |
| `client/src/ui/hud/stamina.js:12` | hud-bar hud-vitals__stamina is-full |
| `client/src/ui/hud/status.js:3` | Click to resume |
| `client/src/ui/hud/status.js:39` | ·  ${minutes} minute limit |
| `client/src/ui/hud/status.js:40` | ${goalLine(match.mode, match.scoreLimit)}${clock} |
| `client/src/ui/hud/status.js:89` | , tone: tone \|\| |
| `client/src/ui/hud/status.js:125` | s text lives in the cell, not in the element: a text node and the element |
| `client/src/ui/hud/status.js:128` | Match begins in |
| `client/src/ui/hud/status.js:163` | Smoke Grenade |
| `client/src/ui/hud/status.js:181` | Every operator for themselves |
| `client/src/ui/hud/status.js:181` | Team ${TEAM_NAMES[S.team]} |
| `client/src/ui/hud/status.js:193` | Click to play |
| `client/src/ui/hud/status.js:207` | An enemy |
| `client/src/ui/hud/status.js:207` | Your team |
| `client/src/ui/hud/status.js:207` | Enemy team |
| `client/src/ui/hud/status.js:225` | One minute remaining |
| `client/src/ui/hud/status.js:228` | ${who} ${have} taken the lead |
| `client/src/ui/hud/status.js:228` | , friendly ? |
| `client/src/ui/hud/status.js:232` | You have taken the lead |
| `client/src/ui/hud/status.js:232` | Your team has taken the lead |
| `client/src/ui/hud/status.js:233` | You lost the lead |
| `client/src/ui/hud/status.js:233` | Your team lost the lead |
| `client/src/ui/hud/status.js:236` | Victory within reach |
| `client/src/ui/hud/status.js:237` | ${who} is close to victory |
| `client/src/ui/hud/status.js:240` | Scores tied |
| `client/src/ui/hud/status.js:247` | Round ${round} |
| `client/src/ui/hud/status.js:250` | ${name} ${mine ? 'won' : 'lost'} |
| `client/src/ui/hud/status.js:250` | , mine ? |
| `client/src/ui/hud/status.js:253` | ${name} ${mine ? 'won' : 'lost'} |
| `client/src/ui/hud/status.js:253` | , mine ? |
| `client/src/ui/hud/status.js:255` | ${name} drawn |
| `client/src/ui/hud/status.js:266` | Recon sweep online |
| `client/src/ui/hud/status.js:266` | Enemies on your map |
| `client/src/ui/hud/status.js:267` | Enemy recon sweep |
| `client/src/ui/hud/status.js:267` | You are on their map |
| `client/src/ui/hud/status.js:270` | Loadout saved |
| `client/src/ui/hud/status.js:270` | Next spawn |
| `client/src/ui/hud/status.js:273` | Ten seconds |
| `client/src/ui/hud/status.js:295` | : rounds ? |
| `client/src/ui/hud/status.js:296` | Plant the bomb, take the match |
| `client/src/ui/hud/status.js:297` | Hold the site, take the match |
| `client/src/ui/hud/status.js:299` | Round ${liveRound} |
| `client/src/ui/hud/status.js:299` | Match live |
| `client/src/ui/hud/status.js:309` | ${fsKey} for fullscreen |
| `client/src/ui/hud/status.js:309` | Fullscreen is off |
| `client/src/ui/hud/status.js:319` | Turn it up in Settings |
| `client/src/ui/hud/status.js:319` | ${key} to turn it on |
| `client/src/ui/hud/status.js:319` | Turn it on in Settings |
| `client/src/ui/hud/status.js:320` | Sound off |
| `client/src/ui/hud/status.js:320` | Sound on |
| `client/src/ui/hud/status.js:338` | Aim feel: ${aimFeelLabel(p.value)} |
| `client/src/ui/hud/status.js:350` | s opening, and the round |
| `client/src/ui/hud/status.js:362` | Practice range |
| `client/src/ui/hud/status.js:362` | Your tally is under the map |
| `client/src/ui/hud/status.js:366` | Team ${TEAM_NAMES[team]} |
| `client/src/ui/hud/status.js:367` | Match in progress |
| `client/src/ui/hud/status.js:382` | ${eco.credits} credits${eco.lossStreak > 0 ? |
| `client/src/ui/hud/status.js:382` | : ''} |
| `client/src/ui/hud/status.js:396` | : boundKey(hud.ctx, |
| `client/src/ui/hud/status.js:404` | Buy from the pause menu |
| `client/src/ui/hud/status.js:404` | Change loadout from the pause menu |
| `client/src/ui/hud/status.js:408` | WAITING FOR PLAYE… · STARTS WHEN EVERYONE HAS LOAD… |
| `client/src/ui/hud/status.js:414` | Waiting for players |
| `client/src/ui/hud/status.js:414` | , 0, |
| `client/src/ui/hud/status.js:441` | s, not the match |
| `client/src/ui/hud/status.js:443` | Round ${(S.game.getRound?.() \|\| 0) + 1} begins in |
| `client/src/ui/hud/status.js:444` | Match begins in |
| `client/src/ui/hud/status.js:462` | Click to resume |
| `client/src/ui/hud/status.js:462` | Click to play |
| `client/src/ui/hud/util.js:7` | (prefers-reduced-motion: reduce) |
| `client/src/ui/hud/util.js:10` | s own binding, |
| `client/src/ui/hud/util.js:126` | translate3d(${q / 4}px,0,0) |
| `client/src/ui/hud/util.js:127` | translate3d(0,${q / 4}px,0) |
| `client/src/ui/hud/util.js:128` | scaleX(${q / 1000}) |
| `client/src/ui/hud/util.js:129` | rotate(${q / 2}deg) |
| `client/src/ui/hud/util.js:155` | transform: scaleX(v) |
| `client/src/ui/hud/util.js:180` | cubic-bezier(0.2, 0.7, 0.2, 1) |
| `client/src/ui/hud/util.js:195` | ${Math.floor(s / 60)}:${s % 60 < 10 ? '0' : ''}${s % 60} |
| `client/src/ui/hud/vitals.js:18` | hud-vitals hud-plate is-hidden |
| `client/src/ui/hud/vitals.js:28` | hud-bar hud-vitals__bar |
| `client/src/ui/hud/vitals.js:46` | cubic-bezier(0.3, 0, 0.7, 1) |
| `client/src/ui/hud/weapon.js:45` | Primary weapon |
| `client/src/ui/hud/weapon.js:45` | Secondary weapon |
| `client/src/ui/hud/weapon.js:59` | hud-key hud-weapon__cardkey |
| `client/src/ui/hud/weapon.js:64` | hud-tag hud-weapon__mode |
| `client/src/ui/hud/weapon.js:85` | translate3d(8px,0,0) scale(1.035) |
| `client/src/ui/hud/weapon.js:85` | translate3d(0,0,0) scale(1.035) |
| `client/src/ui/hud/weapon.js:90` | hud-weapon hud-plate is-hidden |
| `client/src/ui/hud/weapon.js:92` | [L] CHANGE LOADOUT · 5 |
| `client/src/ui/hud/weapon.js:97` | Change loadout |
| `client/src/ui/hud/weapon.js:117` | s bindings: |
| `client/src/ui/hud/weapon.js:127` | s ammo box topped this player up: the held card |
| `client/src/ui/hud/weapon.js:146` | : keyOf( |
| `client/src/ui/hud/weapon.js:153` | Buy from the pause menu |
| `client/src/ui/hud/weapon.js:153` | Change loadout from the pause menu |
| `client/src/ui/hud/weapon.js:154` | Change loadout |
| `client/src/ui/hud/zombies.js:44` | WAVE ${pad2(wave)} INCOMING · ${Math.ceil(intermissionMs / 1000)}S |
| `client/src/ui/hud/zombies.js:45` | WAVE ${pad2(wave)} · ${remaining} REMAINING |
| `client/src/ui/hud/zombies.js:47` | UNDERTAKER ${commas(bossHp)} / ${commas(bossMaxHp)} |
| `client/src/ui/hud/zombies.js:81` | ${left.used} / ${room ? room.maxPlayers : MAX_PLAYERS} operators |
| `client/src/ui/hud/zombies.js:110` | [ shrieking ] |
| `client/src/ui/hud/zombies.js:111` | [ screaming ] |
| `client/src/ui/hud/zombies.js:112` | [ the ground trembles ] |
| `client/src/ui/hud/zombies.js:113` | [ a slam ] |
| `client/src/ui/hud/zombies.js:114` | [ the earth stirs ] |
| `client/src/ui/hud/zombies.js:115` | [ siren ] |
| `client/src/ui/hud/zombies.js:116` | [ detonation ] |
| `client/src/ui/hud/zombies.js:117` | [ tearing ] |
| `client/src/ui/hud/zombies.js:118` | [ cold spreading ] |
| `client/src/ui/hud/zombies.js:147` | hud-touch__button hud-touch__button--interact |
| `client/src/ui/hud/zombies.js:152` | 0 0 24 24 |
| `client/src/ui/hud/zombies.js:154` | M9.5 6.5h5v3.5h-5zM9.5 14h5 |
| `client/src/ui/hud/zombies.js:177` | ) : |
| `client/src/ui/hud/zombies.js:180` | ${key} — VENDING |
| `client/src/ui/modeGoal.js:26` | First to 50 kills |
| `client/src/ui/modeGoal.js:26` | First to 3 rounds |
| `client/src/ui/modeGoal.js:26` | First to 100 points |
| `client/src/ui/modeGoal.js:31` | Survive the horde |
| `client/src/ui/modeGoal.js:32` | First to ${limit} ${scoreUnit(mode)} |
| `client/src/ui/onboarding.js:12` | You're ready |
| `client/src/ui/onboarding.js:23` | s first CONTROLS_MATCHES (ui/matchCount.js): the server |
| `client/src/ui/onboarding.js:29` | You're ready. Matches now include other players. |
| `client/src/ui/onboarding.js:31` | Next match has other players. |
| `client/src/ui/onboarding.js:33` | ${NEXT_LINE} Warm up in Training. |
| `client/src/ui/onboarding.js:34` | Rough start? Training lets you try every gun, no pressure. |
| `client/src/ui/onboarding.js:186` | s memory and the latches (storage is the caller |
| `client/src/ui/shell/arsenalModel.js:17` | Fire rate |
| `client/src/ui/shell/arsenalModel.js:26` | Quick to draw |
| `client/src/ui/shell/arsenalModel.js:27` | Heavy hitter |
| `client/src/ui/shell/arsenalModel.js:28` | Rapid fire |
| `client/src/ui/shell/arsenalModel.js:29` | Blinds who sees it |
| `client/src/ui/shell/arsenalModel.js:30` | Blocks sight lines |
| `client/src/ui/shell/arsenalModel.js:33` | Sniper rifle |
| `client/src/ui/shell/arsenalModel.js:45` | Machine pistol |
| `client/src/ui/shell/arsenalModel.js:72` | +25 m |
| `client/src/ui/shell/arsenalModel.js:72` | −675 RPM |
| `client/src/ui/shell/arsenalModel.js:92` | Body 30 · Head 45 |
| `client/src/ui/shell/arsenalModel.js:92` | 17 × 8 pellets |
| `client/src/ui/shell/arsenalModel.js:96` | ${body} × ${def.pellets} pellets |
| `client/src/ui/shell/arsenalModel.js:96` | Body ${body} · Head ${head} |
| `client/src/ui/shell/arsenalModel.js:103` | ${def.rangeNear} m |
| `client/src/ui/shell/arsenalModel.js:104` | ${def.rpm} RPM |
| `client/src/ui/shell/arsenalModel.js:119` | , sign: /** @type { |
| `client/src/ui/shell/arsenalModel.js:119` | } */ ( |
| `client/src/ui/shell/arsenalModel.js:128` | Close range |
| `client/src/ui/shell/arsenalModel.js:128` | Mid range |
| `client/src/ui/shell/arsenalModel.js:128` | Long range |
| `client/src/ui/shell/arsenalModel.js:133` | Sniper rifle · Long range |
| `client/src/ui/shell/arsenalModel.js:136` | ${sentence(def.classLabel)} · ${rangeBand(def)} |
| `client/src/ui/shell/arsenalModel.js:151` | ${def.dmgNear} → ${def.dmgFar} by ${def.rangeFar} m |
| `client/src/ui/shell/arsenalModel.js:152` | Aim time |
| `client/src/ui/shell/arsenalModel.js:152` | Aim time |
| `client/src/ui/shell/arsenalModel.js:160` | s or a guest |
| `client/src/ui/shell/arsenalModel.js:173` | , note: |
| `client/src/ui/shell/arsenalModel.js:174` | , tag: |
| `client/src/ui/shell/arsenalModel.js:174` | , note: |
| `client/src/ui/shell/arsenalModel.js:176` | , note: |
| `client/src/ui/shell/arsenalModel.js:177` | Unlocks at level ${unlock.level} |
| `client/src/ui/shell/arsenalModel.js:180` | s one quiet line: for a guest, where Google sign-in is set up, what signing in adds; else |
| `client/src/ui/shell/arsenalModel.js:188` | s default; a shut tab shows its default |
| `client/src/ui/shell/arsenalModel.js:190` | 1 · Longbow .338 |
| `client/src/ui/shell/arsenalModel.js:191` | Level 15 |
| `client/src/ui/shell/arsenalModel.js:201` | ${i + 1} · ${name} |
| `client/src/ui/shell/arsenalModel.js:201` | , note: |
| `client/src/ui/shell/arsenalModel.js:202` | Level ${LOADOUT_SLOT_LEVELS[i]} |
| `client/src/ui/shell/arsenalModel.js:202` | Unlocks at level ${LOADOUT_SLOT_LEVELS[i]} |
| `client/src/ui/shell/blueprint.js:135` | ${(1.6 * k).toFixed(1)}px |
| `client/src/ui/shell/blueprint.js:139` | 600 condensed ${fontPx}px ${display} |
| `client/src/ui/shell/blueprint.js:157` | 600 condensed ${fontPx}px ${display} |
| `client/src/ui/shell/blueprint.js:178` | 600 condensed ${fontPx}px ${display} |
| `client/src/ui/shell/blueprint.js:180` | SITE PLAN  /  ${Math.round(spanX)} X ${Math.round(spanZ)} M |
| `client/src/ui/shell/blueprint.js:199` | ${metres} M |
| `client/src/ui/shell/callsign.js:17` | s, else the visit |
| `client/src/ui/shell/callsign.js:19` | ) \|\| sanitizeName(ctx.game?.getProfile?.()?.name \|\| |
| `client/src/ui/shell/camoSwatch.js:11` | #${(c >>> 0).toString(16).padStart(6, '0').slice(-6)} |
| `client/src/ui/shell/camoSwatch.js:37` | M${f1(m0[0])} ${f1(m0[1])} |
| `client/src/ui/shell/camoSwatch.js:41` | Q${f1(p[0])} ${f1(p[1])} ${f1(m[0])} ${f1(m[1])} |
| `client/src/ui/shell/camoSwatch.js:43` | <path d="${d}Z" fill="${color}"/> |
| `client/src/ui/shell/camoSwatch.js:68` | <rect x="${x}" y="${y}" width="4" height="4" fill="${c[pick]}"/> |
| `client/src/ui/shell/camoSwatch.js:86` | <path d="M${f1(x0)} ${f1(y)}Q${f1(xm)} ${f1(y + tilt / 2 - h)} ${f1(x1)} ${f1(y + tilt)}Q${f1(xm)} ${f1(y + tilt / 2 + h)} ${f1(x0)} ${f1(y)}Z" fill="${color}"/ |
| `client/src/ui/shell/camoSwatch.js:105` | ${f1(x + Math.cos(a) * k)},${f1(y + Math.sin(a) * k)} |
| `client/src/ui/shell/camoSwatch.js:107` | <polygon points="${pts.join(' ')}" fill="${color}"/> |
| `client/src/ui/shell/camoSwatch.js:117` | <defs><linearGradient id="g-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c[1]}"/><stop offset="0.45" stop-color="${c[0]}"/><stop offset="1" |
| `client/src/ui/shell/camoSwatch.js:118` | <rect width="${S}" height="${S}" fill="url(#g-${id})"/> |
| `client/src/ui/shell/camoSwatch.js:128` | <polyline points="${pts.join(' ')}" fill="none" stroke="${c[2]}" stroke-width="${f1(0.8 + rnd() * 0.7)}" stroke-linejoin="round"/> |
| `client/src/ui/shell/camoSwatch.js:146` | <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" preserveAspectRatio="xMidYMid slice" data-pattern="${camo.pattern}"><rect width="${S}" height="$ |
| `client/src/ui/shell/controls.js:3` | { el, ... } |
| `client/src/ui/shell/controls.js:38` | input.bl-input${opts.cls ? |
| `client/src/ui/shell/controls.js:38` | : ''} |
| `client/src/ui/shell/controls.js:77` | div.bl-seg${opts.cls ? |
| `client/src/ui/shell/controls.js:77` | : ''} |
| `client/src/ui/shell/controls.js:208` | div.bl-cycler${opts.cls ? |
| `client/src/ui/shell/controls.js:208` | : ''} |
| `client/src/ui/shell/controls.js:350` | 0 0 10 6 |
| `client/src/ui/shell/controls.js:351` | M1 1l4 4 4-4 |
| `client/src/ui/shell/controls.js:375` | div.bl-select__option${o.thumb ? '.bl-select__option--thumb' : ''} |
| `client/src/ui/shell/controls.js:473` | div.bl-tabs${opts.vertical ? '.bl-tabs--vertical' : ''} |
| `client/src/ui/shell/copy.js:11` | Crouch while sprinting to slide through a doorway and under fire. |
| `client/src/ui/shell/copy.js:12` | Hold Q or E to lean out from cover without stepping into the open. |
| `client/src/ui/shell/copy.js:13` | L changes your loadout while dead, before the match, or just after you spawn. |
| `client/src/ui/shell/copy.js:14` | Hold G to cook a frag. The 3.2 second fuse starts when the pin is out. |
| `client/src/ui/shell/copy.js:15` | A headshot kill adds 25 to your score on the scoreboard, not to the kill count. |
| `client/src/ui/shell/copy.js:16` | Assists count: 30 damage on a kill someone else finishes adds 50 to your score. |
| `client/src/ui/shell/copy.js:17` | Aim down sights for distance. Hip fire belongs inside ten metres. |
| `client/src/ui/shell/copy.js:18` | Health comes back five seconds after the last hit. Break contact and wait. |
| `client/src/ui/shell/copy.js:19` | Fire in short bursts. Recoil climbs with every round you hold. |
| `client/src/ui/shell/copy.js:20` | Out of ammo mid-fight? Switching to your sidearm beats a reload. |
| `client/src/ui/shell/copy.js:21` | Hold Tab to see the scoreboard. |
| `client/src/ui/shell/copy.js:22` | Smoke blocks sight lines, not bullets. Use it to cross open ground. |
| `client/src/ui/shell/copy.js:30` | How far the view turns for a given mouse movement. |
| `client/src/ui/shell/copy.js:31` | A multiplier while aiming down sights. Scopes slow it further. |
| `client/src/ui/shell/copy.js:32` | Invert vertical look for mouse, touch and gamepad. |
| `client/src/ui/shell/copy.js:33` | Steady (default): a calmer scope and recoil. Hits are the same. |
| `client/src/ui/shell/copy.js:34` | How far the view turns for a given touch drag. |
| `client/src/ui/shell/copy.js:35` | How visible the in-match touch buttons are. |
| `client/src/ui/shell/copy.js:36` | Scales the mobile touch-control layout. |
| `client/src/ui/shell/copy.js:37` | How quickly the view turns with the right stick. |
| `client/src/ui/shell/copy.js:38` | Hold the aim button to aim, or press once to stay aimed. |
| `client/src/ui/shell/copy.js:39` | Hold the crouch key to stay low, or press once to switch stance. |
| `client/src/ui/shell/copy.js:40` | Hold a lean key to lean, or press once to stay leaned. |
| `client/src/ui/shell/copy.js:41` | Tap: press once and keep sprinting while you move forward. |
| `client/src/ui/shell/copy.js:42` | An edge glow so enemies stand out on busy backgrounds. |
| `client/src/ui/shell/copy.js:43` | Yellow or magenta read better with red-green colour blindness. |
| `client/src/ui/shell/copy.js:44` | Wider shows more and makes distant targets smaller. |
| `client/src/ui/shell/copy.js:45` | Auto suits this machine. Detail changes at the next map load. |
| `client/src/ui/shell/copy.js:46` | Cap to 60 or 30 FPS to reduce heat and battery drain. |
| `client/src/ui/shell/copy.js:47` | Frames per second in the corner of the screen during a match. |
| `client/src/ui/shell/copy.js:48` | Your round trip to the server. Off, it shows only when slow. |
| `client/src/ui/shell/copy.js:49` | After a death, see it again from the eyes of who got you. |
| `client/src/ui/shell/copy.js:50` | Health, ammo, score and the minimap grow or shrink together. |
| `client/src/ui/shell/copy.js:51` | Overall level of everything you hear. |
| `client/src/ui/shell/copy.js:52` | Weapons, footsteps, impacts, explosions and match stings. |
| `client/src/ui/shell/copy.js:53` | Wind, water, machinery and room tone. |
| `client/src/ui/shell/copy.js:54` | The menu music and the music of a match. |
| `client/src/ui/shell/copy.js:55` | Play the feedback sounds at your current levels. |
| `client/src/ui/shell/copy.js:56` | Menu and interface sounds. |
| `client/src/ui/shell/copy.js:57` | Silences the game. M toggles this at any time. |
| `client/src/ui/shell/copy.js:58` | Talk with your team. Off: mic never opens. |
| `client/src/ui/shell/copy.js:59` | On: mic stays live. Off: hold Push to talk. |
| `client/src/ui/shell/copy.js:60` | Fills the screen at match start. Toggle key: Controls. |
| `client/src/ui/shell/copy.js:61` | Your crosshair at the centre of the screen. Auto follows the weapon. |
| `client/src/ui/shell/copy.js:62` | Auto: a different figure for each weapon class. |
| `client/src/ui/shell/copy.js:63` | Pick a preset, or any colour. |
| `client/src/ui/shell/copy.js:64` | Length of each arm. |
| `client/src/ui/shell/copy.js:65` | Width of the lines. |
| `client/src/ui/shell/copy.js:66` | Space between the centre and the arms. |
| `client/src/ui/shell/copy.js:67` | The gap opens with your real bullet spread. Off keeps it fixed. |
| `client/src/ui/shell/copy.js:68` | A dark edge that keeps it readable on bright scenes. |
| `client/src/ui/shell/copy.js:69` | How dark that edge is. |
| `client/src/ui/shell/copy.js:70` | Adds a centre dot to any style. On shows its size. |
| `client/src/ui/shell/copy.js:71` | Size of the centre dot. |
| `client/src/ui/shell/copy.js:72` | How solid the crosshair is. |
| `client/src/ui/shell/copy.js:73` | The marker when your shot lands. Kills stay red. |
| `client/src/ui/shell/copy.js:74` | Copy yours as a short code, or paste a friend's. |
| `client/src/ui/shell/copy.js:75` | How dark the world around a sniper scope's lens is. |
| `client/src/ui/shell/copy.js:82` | Support the game |
| `client/src/ui/shell/copy.js:83` | optional, gives a cosmetic Supporter badge. Everything in ${GAME_NAME} is free. |
| `client/src/ui/shell/copy.js:85` | ${SUPPORT_LINK}: ${SUPPORT_NOTE} |
| `client/src/ui/shell/copy.js:87` | 2 to 16 letters, digits, spaces or _ - . [ ] |
| `client/src/ui/shell/copy.js:90` | Your screen is in a power-saving mode that makes the game less smooth. Set it to 60 Hz in your display settings. |
| `client/src/ui/shell/copy.js:94` | Invite link copied. Anyone can use it. |
| `client/src/ui/shell/copy.js:95` | Link copied. It works on your network only. |
| `client/src/ui/shell/copy.js:96` | Link copied. It only opens on this computer. |
| `client/src/ui/shell/crosshairPreview.js:14` | -500 -500 1000 1000 |
| `client/src/ui/shell/crosshairPreview.js:35` | , pathLength: |
| `client/src/ui/shell/crosshairPreview.js:44` | Crosshair preview |
| `client/src/ui/shell/dev/fixtures.js:13` | Container port at golden hour. A long quay sight line, an open crossing between the stacks and a warehouse interior. |
| `client/src/ui/shell/dev/fixtures.js:14` | Sun-bleached desert town. A market square, narrow alleys, rooftops and a walled courtyard. |
| `client/src/ui/shell/dev/fixtures.js:15` | Freight yard at dusk. Wagon sight lines, a two-floor switch tower and an engine house of pits and catwalks. |
| `client/src/ui/shell/dev/fixtures.js:20` | Move forward |
| `client/src/ui/shell/dev/fixtures.js:21` | Move back |
| `client/src/ui/shell/dev/fixtures.js:22` | Strafe left |
| `client/src/ui/shell/dev/fixtures.js:23` | Strafe right |
| `client/src/ui/shell/dev/fixtures.js:25` | press again while sprinting for a tactical sprint |
| `client/src/ui/shell/dev/fixtures.js:26` | Crouch / Slide |
| `client/src/ui/shell/dev/fixtures.js:26` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:28` | Lean left |
| `client/src/ui/shell/dev/fixtures.js:28` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:29` | Lean right |
| `client/src/ui/shell/dev/fixtures.js:29` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:31` | Aim down sights |
| `client/src/ui/shell/dev/fixtures.js:36` | Next weapon |
| `client/src/ui/shell/dev/fixtures.js:36` | Wheel down |
| `client/src/ui/shell/dev/fixtures.js:37` | Previous weapon |
| `client/src/ui/shell/dev/fixtures.js:37` | Wheel up |
| `client/src/ui/shell/dev/fixtures.js:38` | Zoom in |
| `client/src/ui/shell/dev/fixtures.js:38` | Wheel up |
| `client/src/ui/shell/dev/fixtures.js:38` | sniper scope only |
| `client/src/ui/shell/dev/fixtures.js:39` | Zoom out |
| `client/src/ui/shell/dev/fixtures.js:39` | Wheel down |
| `client/src/ui/shell/dev/fixtures.js:39` | sniper scope only |
| `client/src/ui/shell/dev/fixtures.js:40` | Switch weapon |
| `client/src/ui/shell/dev/fixtures.js:40` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:41` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:43` | Quick knife |
| `client/src/ui/shell/dev/fixtures.js:44` | , [ |
| `client/src/ui/shell/dev/fixtures.js:44` | ], [ |
| `client/src/ui/shell/dev/fixtures.js:45` | Chat (all) |
| `client/src/ui/shell/dev/fixtures.js:45` | , [ |
| `client/src/ui/shell/dev/fixtures.js:45` | ], [ |
| `client/src/ui/shell/dev/fixtures.js:46` | Chat (team) |
| `client/src/ui/shell/dev/fixtures.js:46` | , [ |
| `client/src/ui/shell/dev/fixtures.js:46` | ], [ |
| `client/src/ui/shell/dev/fixtures.js:47` | , [ |
| `client/src/ui/shell/dev/fixtures.js:47` | ], [ |
| `client/src/ui/shell/dev/fixtures.js:47` | ], true, |
| `client/src/ui/shell/dev/fixtures.js:48` | Mute sound |
| `client/src/ui/shell/dev/fixtures.js:49` | , [ |
| `client/src/ui/shell/dev/fixtures.js:49` | ], [ |
| `client/src/ui/shell/dev/fixtures.js:54` | Also bound to |
| `client/src/ui/shell/dev/fixtures.js:64` | , tactical: |
| `client/src/ui/shell/dev/fixtures.js:66` | , tactical: |
| `client/src/ui/shell/dev/fixtures.js:67` | Mira Okafor |
| `client/src/ui/shell/dev/fixtures.js:67` | , tactical: |
| `client/src/ui/shell/dev/fixtures.js:264` | , text: `${gone.name} was removed`, teamOnly: false, relation: |
| `client/src/ui/shell/dev/fixtures.js:268` | Preview only: a server would start the match now. |
| `client/src/ui/shell/dev/fixtures.js:269` | Preview only: this would return to the menu. |
| `client/src/ui/shell/dev/fixtures.js:270` | Preview only: there is no server behind this menu. |
| `client/src/ui/shell/dev/fixtures.js:271` | Preview only: there is no server behind this menu. |
| `client/src/ui/shell/dev/fixtures.js:272` | No room with that code. |
| `client/src/ui/shell/dev/fixtures.js:273` | Preview only: a server would check this Google sign-in now. |
| `client/src/ui/shell/dev/fixtures.js:274` | Preview only: this would sign out and reload. |
| `client/src/ui/shell/dev/fixtures.js:275` | Preview only: a server would find the next match now. |
| `client/src/ui/shell/dev/fixtures.js:276` | Preview only: this would go back to the room. |
| `client/src/ui/shell/dev/fixtures.js:277` | Preview only: the search would stop. |
| `client/src/ui/shell/dev/fixtures.js:348` | , text, teamOnly: false, relation: id === you ? |
| `client/src/ui/shell/dev/fixtures.js:348` | : player(id)?.team === player(you)?.team && room.settings.mode === |
| `client/src/ui/shell/dev/fixtures.js:349` | , text: |
| `client/src/ui/shell/dev/fixtures.js:349` | , teamOnly: false, relation: |
| `client/src/ui/shell/dev/fixtures.js:350` | evening all. drydock again? |
| `client/src/ui/shell/dev/fixtures.js:351` | , text: |
| `client/src/ui/shell/dev/fixtures.js:351` | , teamOnly: false, relation: |
| `client/src/ui/shell/dev/fixtures.js:352` | only if I get the warehouse side this time |
| `client/src/ui/shell/dev/fixtures.js:353` | First to 50. Starting in a minute, sort your loadouts. |
| `client/src/ui/shell/dev/fixtures.js:354` | , text: |
| `client/src/ui/shell/dev/fixtures.js:354` | , teamOnly: false, relation: |
| `client/src/ui/shell/dev/fixtures.js:376` | Get 25 kills |
| `client/src/ui/shell/dev/fixtures.js:377` | Get 8 headshot kills |
| `client/src/ui/shell/dev/fixtures.js:378` | Win 2 matches |
| `client/src/ui/shell/dev/fixtures.js:381` | Get 150 kills |
| `client/src/ui/shell/dev/fixtures.js:382` | Reach a 10-kill streak |
| `client/src/ui/shell/dev/fixtures.js:416` | , tactical: |
| `client/src/ui/shell/dev/fixtures.js:418` | , tactical: |
| `client/src/ui/shell/dev/fixtures.js:438` | Match complete |
| `client/src/ui/shell/dev/fixtures.js:439` | First match of the day |
| `client/src/ui/shell/dev/fixtures.js:440` | Streak day ${streakDays} |
| `client/src/ui/shell/dev/fixtures.js:441` | s challenge XP is paid as an account |
| `client/src/ui/shell/dev/fixtures.js:486` | , card: |
| `client/src/ui/shell/dev/fixtures.js:486` | , camo: |
| `client/src/ui/shell/dev/fixtures.js:487` | Mira Okafor |
| `client/src/ui/shell/dev/fixtures.js:489` | , card: |
| `client/src/ui/shell/dev/fixtures.js:489` | , camo: |
| `client/src/ui/shell/dom.js:26` | ${el.className} ${value} |
| `client/src/ui/shell/dom.js:54` | M2.5 8h10M9 4.5 12.5 8 9 11.5 |
| `client/src/ui/shell/dom.js:55` | M6 3.5 10.5 8 6 12.5 |
| `client/src/ui/shell/dom.js:56` | M10 3.5 5.5 8 10 12.5 |
| `client/src/ui/shell/dom.js:57` | M10.5 2.5l3 3-8 8h-3v-3zM8.5 4.5l3 3 |
| `client/src/ui/shell/dom.js:58` | M13.5 8h-10M7 4.5 3.5 8 7 11.5 |
| `client/src/ui/shell/dom.js:59` | M4 4l8 8M12 4l-8 8 |
| `client/src/ui/shell/dom.js:60` | M3 8.5 6.5 12 13 4.5 |
| `client/src/ui/shell/dom.js:61` | M8 3v10M3 8h10 |
| `client/src/ui/shell/dom.js:62` | M3 8h10 |
| `client/src/ui/shell/dom.js:63` | M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8z |
| `client/src/ui/shell/dom.js:64` | M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8 |
| `client/src/ui/shell/dom.js:65` | M4.5 7.5v-2a3.5 3.5 0 0 1 7 0v2M3.5 7.5h9v6h-9z |
| `client/src/ui/shell/dom.js:66` | M3 12.5h10M3.5 10.5l-1-5.5 3.2 2.3L8 3.5l2.3 3.8 3.2-2.3-1 5.5z |
| `client/src/ui/shell/dom.js:67` | M5 5.5h6v6H5zM7 1.5v2M9 1.5v2M7 13.5v2M9 13.5v2M1.5 7.5h2M1.5 9.5h2M12.5 7.5h2M12.5 9.5h2 |
| `client/src/ui/shell/dom.js:68` | M3 5.5h10v8H3zM8 5.5V2.5M6 9h.5M9.5 9h.5 |
| `client/src/ui/shell/dom.js:69` | M8 8.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM2.5 14c.6-2.6 2.8-4 5.5-4s4.9 1.4 5.5 4 |
| `client/src/ui/shell/dom.js:70` | M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13 |
| `client/src/ui/shell/dom.js:71` | M8 2 14.5 13.5h-13zM8 6.5v3.5M8 11.7v.3 |
| `client/src/ui/shell/dom.js:72` | M2.5 13.5v-2M6 13.5v-4.5M9.5 13.5v-7.5M13 13.5v-11 |
| `client/src/ui/shell/dom.js:73` | M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4 |
| `client/src/ui/shell/dom.js:74` | M9.5 2.5h-7v11h7M6.5 8h8M11.5 5l3 3-3 3 |
| `client/src/ui/shell/dom.js:75` | M2.5 8h9M8 4.5 11.5 8 8 11.5M13.5 3v10 |
| `client/src/ui/shell/dom.js:76` | M4.5 6a3.5 3.5 0 0 1 7 0v4a3.5 3.5 0 0 1-7 0zM8 2.5v4 |
| `client/src/ui/shell/dom.js:77` | M1.5 4h13v8h-13zM4 6.8h.5M6.5 6.8h.5M9 6.8h.5M11.5 6.8h.5M4.5 9.5h7 |
| `client/src/ui/shell/dom.js:78` | M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5 |
| `client/src/ui/shell/dom.js:79` | M6.5 4.5 7.7 3.3a2.6 2.6 0 0 1 3.7 3.7L10.2 8.2M9.5 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.8 7.8M2.5 2.5l11 11 |
| `client/src/ui/shell/dom.js:81` | M8 14.5c-2.8 0-4.6-1.9-4.6-4.4 0-2.7 2.1-4 2.8-6.6 1.5 1 2.3 2.4 2.4 3.7.7-.6 1.1-1.5 1.2-2.5 1.6 1.4 2.8 3.3 2.8 5.4 0 2.5-1.8 4.4-4.6 4.4z |
| `client/src/ui/shell/dom.js:82` | M2.5 6h11v3h-11zM3.5 9v4.5h9V9M8 6v7.5M8 6C6.8 3.3 3.8 3.1 3.8 4.7 3.8 5.8 6 6 8 6zM8 6c1.2-2.7 4.2-2.9 4.2-1.3C12.2 5.8 10 6 8 6z |
| `client/src/ui/shell/dom.js:83` | M3 6.5h8v4a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM11 7.5h1a1.8 1.8 0 0 1 0 3.6h-1.2M5.5 2v2.5M8 2v2.5 |
| `client/src/ui/shell/dom.js:84` | M5 3v10l8-5z |
| `client/src/ui/shell/dom.js:85` | M11.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4.5 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM11.5 14.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.3 7l3.4-2M6.3 9l3.4 2 |
| `client/src/ui/shell/dom.js:86` | M2.5 2.5h4.5V7H2.5zM9 2.5h4.5V7H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z |
| `client/src/ui/shell/dom.js:87` | M8 2l1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.4l-3.7 2.1.8-4.2L2 6.4l4.2-.5z |
| `client/src/ui/shell/dom.js:97` | 0 0 16 16 |
| `client/src/ui/shell/dom.js:100` | sh-icon${cls ? |
| `client/src/ui/shell/dom.js:100` | : ''} |
| `client/src/ui/shell/dom.js:102` | , ICONS[name] \|\| |
| `client/src/ui/shell/dom.js:112` | button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"]) |
| `client/src/ui/shell/frame.js:60` | div.sh-kicker${plain ? '.sh-kicker--plain' : ''} |
| `client/src/ui/shell/frame.js:63` | [KEY] LABEL |
| `client/src/ui/shell/frame.js:87` | ${opts.always ? '.sh-ground--always' : ''}${opts.cls ? |
| `client/src/ui/shell/frame.js:87` | : ''} |
| `client/src/ui/shell/frame.js:109` | , { variant: |
| `client/src/ui/shell/frame.js:109` | , size: |
| `client/src/ui/shell/frame.js:109` | , icon: |
| `client/src/ui/shell/frame.js:109` | , title: |
| `client/src/ui/shell/frame.js:109` | , sound: |
| `client/src/ui/shell/frame.js:109` | , cls: |
| `client/src/ui/shell/frame.js:114` | section.sh-dialog.sh-dialog--${opts.name}${page ? '.sh-dialog--page' : ''}.sh-block |
| `client/src/ui/shell/frame.js:122` | div.sh-modal.sh-modal--${opts.name}${page ? '.sh-modal--page' : ''} |
| `client/src/ui/shell/gentle.js:4` | [Esc] Back |
| `client/src/ui/shell/gentle.js:46` | .sh-screens .sh-flyover.is-on > video.is-on |
| `client/src/ui/shell/gentle.js:177` | , { text: |
| `client/src/ui/shell/gentle.js:196` | Match in progress |
| `client/src/ui/shell/gentle.js:229` | Match in progress |
| `client/src/ui/shell/gentle.js:246` | button.sh-gentle__item${cls ? |
| `client/src/ui/shell/gentle.js:246` | : ''} |
| `client/src/ui/shell/gentle.js:246` | , onclick: onClick }, [h( |
| `client/src/ui/shell/gentle.js:298` | translate3d(0, ${((top / full) * view).toFixed(1)}px, 0) scaleY(${scale.toFixed(4)}) |
| `client/src/ui/shell/glyphs.js:6` | 0 0 128 40 |
| `client/src/ui/shell/glyphs.js:8` | M${x} ${y}h${w}v${h}h${-w}z |
| `client/src/ui/shell/glyphs.js:9` | M${pts.map(([x, y]) => |
| `client/src/ui/shell/glyphs.js:11` | M${x} ${y}h${t}v${h - t}h${w - 2 * t}v${-(h - t)}h${t}v${h}h${-w}z |
| `client/src/ui/shell/glyphs.js:148` | , shapes.join( |
| `client/src/ui/shell/googleButton.js:10` | Sign-in is not set up on this server |
| `client/src/ui/shell/googleButton.js:11` | Google sign-in could not load. Allow accounts.google.com and reload. |
| `client/src/ui/shell/googleButton.js:31` | no api |
| `client/src/ui/shell/googleButton.js:50` | <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13 |
| `client/src/ui/shell/googleButton.js:51` | Sign in with Google |
| `client/src/ui/shell/homeMode.js:3` | s half of it: the glyph each mode |
| `client/src/ui/shell/homeMode.js:10` | M26 20a19 19 0 1 0 0 38a19 19 0 0 0 0-38Zm4 19a5 5 0 1 1-10 0a5 5 0 0 1 10 0ZM40 22c6-3 7-9 11-11l4 4c-4 2-5 8-11 11Z |
| `client/src/ui/shell/homeMode.js:12` | M12 8h5v44h-5zM17 10l28 8l-28 10zM6 52h52v5H6z |
| `client/src/ui/shell/homeMode.js:14` | M20 56V28a12 12 0 0 1 24 0v28h6v6H14v-6Z |
| `client/src/ui/shell/homeMode.js:34` | 0 0 64 64 |
| `client/src/ui/shell/homeMode.js:37` | sh-ph${cls ? |
| `client/src/ui/shell/homeMode.js:37` | : ''} |
| `client/src/ui/shell/idleNotice.js:4` | ms: 0 |
| `client/src/ui/shell/idleNotice.js:18` | You'll be removed for inactivity in ${seconds} s. Move to stay. |
| `client/src/ui/shell/idleNotice.js:23` | You'll be removed for inactivity in ${seconds} seconds. Move to stay. |
| `client/src/ui/shell/index.js:75` | key list is Settings |
| `client/src/ui/shell/index.js:80` | Couldn't open that page. Try again. |
| `client/src/ui/shell/index.js:84` | s kit is the Arsenal |
| `client/src/ui/shell/index.js:245` | ${name}: the chunk has no panel factory |
| `client/src/ui/shell/index.js:377` | s exit cooldown after the player |
| `client/src/ui/shell/index.js:378` | CLICK TO RESUME |
| `client/src/ui/shell/index.js:421` | Click to resume |
| `client/src/ui/shell/index.js:554` | ${Math.max(1, Math.round(k * 0.75))}px |
| `client/src/ui/shell/index.js:561` | s team on the document root, or clears it. @param { |
| `client/src/ui/shell/index.js:578` | s frame keeps the size the platform gave it, and with it the shell |
| `client/src/ui/shell/index.js:579` | s 44 px thumb target, portal-qa |
| `client/src/ui/shell/index.js:591` | s is the platform |
| `client/src/ui/shell/index.js:643` | The platform provides fullscreen here. |
| `client/src/ui/shell/index.js:674` | The server refused that request. |
| `client/src/ui/shell/index.js:678` | You are now the host of this room. |
| `client/src/ui/shell/index.js:687` | Back at the menu after ten minutes on the results. |
| `client/src/ui/shell/index.js:688` | The server stopped that match. Press Play for another. |
| `client/src/ui/shell/index.js:690` | Removed for inactivity. |
| `client/src/ui/shell/index.js:691` | You were removed from the room. |
| `client/src/ui/shell/index.js:694` | ${p.source}: ${p.message} |
| `client/src/ui/shell/index.js:703` | Test notification |
| `client/src/ui/shell/keyart.js:26` | sh-art${opts.drift ? ' sh-art--drift' : ''} |
| `client/src/ui/shell/keyart.js:44` | sh-art__img${now ? ' is-on' : ''} |
| `client/src/ui/shell/keyart.js:62` | ) \|\| |
| `client/src/ui/shell/keyart.js:66` | s still never stands under the new map |
| `client/src/ui/shell/keyart.js:83` | s (the boot splash warms the first match |
| `client/src/ui/shell/keys.js:3` | = Up / Down, |
| `client/src/ui/shell/keys.js:10` | ], ArrowDown: [1, |
| `client/src/ui/shell/keys.js:10` | ], ArrowLeft: [-1, |
| `client/src/ui/shell/keys.js:10` | ], ArrowRight: [1, |
| `client/src/ui/shell/keys.js:12` | [role="radiogroup"], [role="tablist"], .bl-stepper, .bl-cycler |
| `client/src/ui/shell/keys.js:78` | button, input, [tabindex] |
| `client/src/ui/shell/leaveConfirm.js:3` | s B is STAY too (the screen |
| `client/src/ui/shell/leaveConfirm.js:9` | Leave the match? You lose this match's XP. |
| `client/src/ui/shell/leaveConfirm.js:10` | Leave the room? |
| `client/src/ui/shell/leaveConfirm.js:20` | div.sh-confirm${cls ? |
| `client/src/ui/shell/leaveConfirm.js:20` | : ''} |
| `client/src/ui/shell/licenses.js:8` | Phosphor Icons |
| `client/src/ui/shell/licenses.js:9` | SIL Open Font License 1.1 |
| `client/src/ui/shell/licenses.js:10` | Barlow Condensed |
| `client/src/ui/shell/licenses.js:10` | SIL Open Font License 1.1 |
| `client/src/ui/shell/licenses.js:12` | ambientCG textures (Concrete040, Asphalt031, PaintedMetal004) |
| `client/src/ui/shell/licenses.js:12` | CC0 1.0 Universal |
| `client/src/ui/shell/licenses.js:15` | Recorded sounds (freesound.org, Kenney, VSCO 2: CE, OpenGameArt, the announcer voices) |
| `client/src/ui/shell/licenses.js:15` | CC0 1.0 and CC BY 3.0/4.0, credited |
| `client/src/ui/shell/licenses.js:18` | The music (Kevin MacLeod, incompetech.com; the Dark Sci-Fi Audio Pack by SRG774) |
| `client/src/ui/shell/licenses.js:18` | CC BY 4.0 and CC0 1.0 |
| `client/src/ui/shell/licenses.js:20` | Poly Haven models and textures (the Cordon kit) |
| `client/src/ui/shell/licenses.js:20` | CC0 1.0 Universal |
| `client/src/ui/shell/licenses.js:22` | Poly Haven models and textures, ambientCG textures (the Bluestone kit) |
| `client/src/ui/shell/licenses.js:22` | CC0 1.0 Universal |
| `client/src/ui/shell/licenses.js:28` | ]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', ' |
| `client/src/ui/shell/licenses.js:32` | <li><a href="${escapeHtml(l.file)}">${escapeHtml(l.name)}</a> · ${escapeHtml(l.licence)}</li> |
| `client/src/ui/shell/licenses.js:37` | width=device-width, initial-scale=1 |
| `client/src/ui/shell/livingPlate.js:1` | s still that comes alive. The still shows first (the screen |
| `client/src/ui/shell/livingPlate.js:5` | s map. While a flyover covers the still, the layer carries `is-on` and the screen |
| `client/src/ui/shell/livingPlate.js:36` | s flyover waits (polish 5): the app is building a world behind it (Home |
| `client/src/ui/shell/livingPlate.js:37` | s decoder start and first frame on top made Home |
| `client/src/ui/shell/livingPlate.js:86` | page: true |
| `client/src/ui/shell/livingPlate.js:111` | (prefers-reduced-motion: reduce) |
| `client/src/ui/shell/livingPlate.js:133` | (prefers-reduced-motion: reduce) |
| `client/src/ui/shell/lobbyRoster.js:3` | Your team |
| `client/src/ui/shell/lobbyRoster.js:7` | + Invite a friend |
| `client/src/ui/shell/lobbyRoster.js:50` | Remove ${p.name} |
| `client/src/ui/shell/lobbyRoster.js:50` | Remove ${p.name} |
| `client/src/ui/shell/lobbyRoster.js:55` | On results |
| `client/src/ui/shell/lobbyRoster.js:60` | On results |
| `client/src/ui/shell/lobbyRoster.js:64` | , { text: |
| `client/src/ui/shell/lobbyRoster.js:64` | }), h( |
| `client/src/ui/shell/lobbyRoster.js:64` | ${Math.max(1, p.level \|\| 1)} |
| `client/src/ui/shell/lobbyRoster.js:69` | span.sh-roster__av.sh-card--${p.card \|\| 'card_basic'} |
| `client/src/ui/shell/lobbyRoster.js:71` | div.sh-roster__row${self ? '.sh-roster__row--self' : ''}${p.isHost ? '.sh-roster__row--host' : ''}${p.isBot ? '.sh-roster__row--bot' : ''} |
| `client/src/ui/shell/lobbyRoster.js:75` | Supports the game |
| `client/src/ui/shell/lobbyRoster.js:84` | + Invite a friend |
| `client/src/ui/shell/lobbyRoster.js:86` | Copy the invite link |
| `client/src/ui/shell/lobbyRoster.js:86` | + Invite a friend |
| `client/src/ui/shell/lobbyRoster.js:95` | ${Math.round(p.ping)} ms |
| `client/src/ui/shell/lobbyRoster.js:95` | -- ms |
| `client/src/ui/shell/lobbyRoster.js:107` | ${view.you}\|${view.host}\|${view.canSwitch}\|${room.settings.mode}\|${skill}\|${room.maxPlayers}\|${room.players.map((p) => |
| `client/src/ui/shell/lobbyRoster.js:113` | ) : |
| `client/src/ui/shell/lobbyRoster.js:125` | Join ${word(g.name)} |
| `client/src/ui/shell/lobbyRoster.js:131` | div.sh-roster__group.sh-roster__group--${TEAM_KEYS[g.team]}${tdm ? (mine ? '.is-mine' : '.is-theirs') : ''} |
| `client/src/ui/shell/lobbyRoster.js:133` | Your team |
| `client/src/ui/shell/matchReport.js:23` | s (or everyone |
| `client/src/ui/shell/matchReport.js:27` | span.sh-pb__name${opts.tone ? |
| `client/src/ui/shell/matchReport.js:27` | : ''} |
| `client/src/ui/shell/matchReport.js:35` | div.sh-pb__row${row.id === opts.you ? '.is-you' : ''}${row.isBot ? '.is-bot' : ''} |
| `client/src/ui/shell/matchReport.js:44` | Nobody finished on this side. |
| `client/src/ui/shell/matchReport.js:53` | ${nameOf(s.id) \|\| 'Operator'} — ${s.kills} kills |
| `client/src/ui/shell/matchReport.js:54` | ${wave} · ${stats} · ${z.revives} REVIVES${table ? |
| `client/src/ui/shell/matchReport.js:54` | : ''} |
| `client/src/ui/shell/matchReport.js:59` | s UI sounds; the public folder |
| `client/src/ui/shell/matchReport.js:68` | , id: `sh-rp-tab-${t.id}`, |
| `client/src/ui/shell/matchReport.js:68` | : `sh-rp-${t.id}`, data: { tab: t.id, sound: |
| `client/src/ui/shell/matchReport.js:76` | Match report |
| `client/src/ui/shell/matchReport.js:90` | Match report |
| `client/src/ui/shell/matchReport.js:120` | No medals this match. The next one is yours. |
| `client/src/ui/shell/matchReport.js:187` | You did not finish this match. |
| `client/src/ui/shell/matchReport.js:226` | No weapon used this match. |
| `client/src/ui/shell/matchReport.js:229` | Headshot kills |
| `client/src/ui/shell/matchReport.js:235` | , draggable: false, decoding: |
| `client/src/ui/shell/matchReport.js:252` | s number is what the mode |
| `client/src/ui/shell/matchReport.js:282` | ${reasonLabel(result.reason, result.mode)} · ${getMapMeta(result.mapId)?.name \|\| result.mapId} · ${modeName(result.mode)} · ${formatClock(result.durationMs)} |
| `client/src/ui/shell/modeChooser.js:30` | Game mode |
| `client/src/ui/shell/modeChooser.js:44` | Game mode |
| `client/src/ui/shell/modeChooser.js:89` | s order (a panel |
| `client/src/ui/shell/model.js:28` | s scrim nor the engine |
| `client/src/ui/shell/model.js:122` | s own request would take the frame out of the portal |
| `client/src/ui/shell/model.js:147` | display power saving |
| `client/src/ui/shell/model.js:203` | ${Math.floor(total / 60)}:${s < 10 ? '0' : ''}${s} |
| `client/src/ui/shell/model.js:217` | First to ${scoreLimit} rounds  /  ${minutes} minute limit |
| `client/src/ui/shell/model.js:219` | First to ${scoreLimit} points  /  ${minutes} minute limit |
| `client/src/ui/shell/model.js:220` | First to ${scoreLimit} kills  /  ${minutes} minute limit |
| `client/src/ui/shell/model.js:231` | ${size} v ${size} |
| `client/src/ui/shell/model.js:231` | ${MAX_PLAYERS} SOLO |
| `client/src/ui/shell/model.js:232` | PLANT OR DEFUSE |
| `client/src/ui/shell/model.js:233` | HOLD THE SITE |
| `client/src/ui/shell/model.js:234` | FIRST TO ${scoreLimit} KILLS |
| `client/src/ui/shell/model.js:235` | ${DEFAULT_DEMOLITION_ROUNDS} ROUNDS |
| `client/src/ui/shell/model.js:235` | ${minutes} MINUTE MATCH |
| `client/src/ui/shell/model.js:240` | Crown against Unbowed |
| `client/src/ui/shell/model.js:241` | ${word(TEAM_NAMES[TEAM.ALPHA])} against ${word(TEAM_NAMES[TEAM.BRAVO])} |
| `client/src/ui/shell/model.js:246` | s, and the lobby |
| `client/src/ui/shell/model.js:250` | Twelve of you, alone. The kills decide it: the first to the kill limit takes it. |
| `client/src/ui/shell/model.js:251` | Five a side, in rounds: the attackers plant the bomb, the defenders defuse it. |
| `client/src/ui/shell/model.js:252` | Five a side, one place: the side that holds it scores a point a second. |
| `client/src/ui/shell/model.js:253` | Six a side. The kills decide it: the first side to the kill limit takes the match. |
| `client/src/ui/shell/model.js:258` | Four survivors, one sealed cemetery, and whatever rises out of the ground. Hold the waves, spend your scrap, and do not stop moving. |
| `client/src/ui/shell/model.js:259` | Every operator for themselves, twelve of you. The kills decide it: the first to the kill limit takes the match. |
| `client/src/ui/shell/model.js:260` | ${VERSUS}, five a side, in rounds. The attackers carry the bomb to the site and plant it; the defenders keep the site and defuse it. The credits you earn buy th |
| `client/src/ui/shell/model.js:261` | ${VERSUS}, five a side, fighting over one place. The side that holds the site scores a point a second, and the first to the point limit takes the match. |
| `client/src/ui/shell/model.js:262` | ${VERSUS}, six a side. The kills decide it: the first side to the kill limit takes the match. |
| `client/src/ui/shell/model.js:302` | 3 / 6 |
| `client/src/ui/shell/model.js:306` | ${Math.max(0, size)} / ${Math.ceil(maxPlayers / Math.max(1, groupCount))} |
| `client/src/ui/shell/model.js:311` | Drydock · First to 50 kills · 10 min |
| `client/src/ui/shell/model.js:316` | ${minutes} min |
| `client/src/ui/shell/model.js:324` | ${minutes} min |
| `client/src/ui/shell/model.js:348` | Round limit reached |
| `client/src/ui/shell/model.js:348` | Point limit reached |
| `client/src/ui/shell/model.js:348` | Kill limit reached |
| `client/src/ui/shell/model.js:350` | Time expired |
| `client/src/ui/shell/model.js:351` | Opposition withdrew |
| `client/src/ui/shell/model.js:352` | Match complete |
| `client/src/ui/shell/model.js:364` | Scores tied at the whistle |
| `client/src/ui/shell/model.js:367` | ${row.name} takes the match |
| `client/src/ui/shell/model.js:367` | Match complete |
| `client/src/ui/shell/model.js:369` | ${TEAM_NAMES[result.winnerTeam] \|\| 'Nobody'} wins the match |
| `client/src/ui/shell/model.js:378` | Offline mode |
| `client/src/ui/shell/model.js:378` | Local simulation |
| `client/src/ui/shell/model.js:379` | Network unavailable |
| `client/src/ui/shell/model.js:379` | Reload the page to retry |
| `client/src/ui/shell/model.js:380` | ${Math.max(0, Math.round(s.ping \|\| 0))} ms |
| `client/src/ui/shell/model.js:383` | Attempt ${n} |
| `client/src/ui/shell/model.js:383` | Reaching the server |
| `client/src/ui/shell/model.js:385` | No connection |
| `client/src/ui/shell/model.js:385` | Retrying shortly |
| `client/src/ui/shell/model.js:386` | Standing by |
| `client/src/ui/shell/model.js:386` | Not connected |
| `client/src/ui/shell/model.js:396` | No teams |
| `client/src/ui/shell/model.js:408` | Most kills |
| `client/src/ui/shell/model.js:408` | Most headshots |
| `client/src/ui/shell/model.js:408` | Longest streak |
| `client/src/ui/shell/model.js:408` | Most assists |
| `client/src/ui/shell/model.js:429` | ${n}${['th', 'st', 'nd', 'rd'][n % 10] \|\| 'th'} |
| `client/src/ui/shell/model.js:434` | ${n} ${n === 1 ? one : many} |
| `client/src/ui/shell/model.js:454` | ${def.shellTime.toFixed(2)} s / shell |
| `client/src/ui/shell/model.js:454` | ${def.reloadTime.toFixed(1)} s |
| `client/src/ui/shell/model.js:455` | ${def.dmgNear} x ${def.pellets} |
| `client/src/ui/shell/model.js:455` | ${def.dmgNear} - ${def.dmgFar} |
| `client/src/ui/shell/model.js:457` | ${def.magSize} / ${def.reserve} |
| `client/src/ui/shell/model.js:458` | Rate of fire |
| `client/src/ui/shell/model.js:458` | ${def.rpm} rpm |
| `client/src/ui/shell/model.js:460` | Effective range |
| `client/src/ui/shell/model.js:460` | ${def.rangeNear} - ${def.rangeFar} m |
| `client/src/ui/shell/model.js:461` | Aim time |
| `client/src/ui/shell/model.js:461` | ${Math.round(def.adsTime * 1000)} ms |
| `client/src/ui/shell/model.js:473` | x ${def.count} |
| `client/src/ui/shell/model.js:474` | ${def.fuse.toFixed(1)} s |
| `client/src/ui/shell/model.js:476` | Blast radius |
| `client/src/ui/shell/model.js:476` | ${def.radius} m |
| `client/src/ui/shell/model.js:476` | ${def.maxDamage} - ${def.minDamage} |
| `client/src/ui/shell/model.js:477` | Effect range |
| `client/src/ui/shell/model.js:477` | ${def.radius} m |
| `client/src/ui/shell/model.js:477` | Blind time |
| `client/src/ui/shell/model.js:477` | up to ${def.maxDuration.toFixed(1)} s |
| `client/src/ui/shell/model.js:478` | Cloud radius |
| `client/src/ui/shell/model.js:478` | ${def.radius} m |
| `client/src/ui/shell/model.js:478` | ${def.duration} s |
| `client/src/ui/shell/model.js:490` | Full strength inside ${def.fullRadius} m, fading out to nothing at ${def.radius} m. |
| `client/src/ui/shell/model.js:491` | Blinds for ${def.minDuration.toFixed(1)} to ${def.maxDuration.toFixed(1)} s, by distance and by where the target is looking. |
| `client/src/ui/shell/model.js:492` | Needs a clear line to the eyes, and blinds friend and foe alike. That includes you. |
| `client/src/ui/shell/model.js:497` | Reaches full size ${def.growTime.toFixed(1)} s after it pops and thins out over its last ${def.fadeTime.toFixed(1)} s. |
| `client/src/ui/shell/model.js:498` | Nobody sees through the cloud, bots included. Bullets pass straight through it. |
| `client/src/ui/shell/model.js:499` | Thrown with F. Your frag grenade stays on G. |
| `client/src/ui/shell/model.js:506` | Iron sights |
| `client/src/ui/shell/model.js:506` | Bead sight |
| `client/src/ui/shell/model.js:506` | Red dot |
| `client/src/ui/shell/model.js:506` | 3x scope |
| `client/src/ui/shell/model.js:506` | 4x scope |
| `client/src/ui/shell/model.js:506` | 8x scope |
| `client/src/ui/shell/model.js:527` | '2d 4h' |
| `client/src/ui/shell/model.js:527` | '5h 12m' |
| `client/src/ui/shell/model.js:530` | ${Math.floor(ms / DAY_MS)}d ${Math.floor((ms % DAY_MS) / HOUR_MS)}h |
| `client/src/ui/shell/model.js:531` | ${Math.floor(ms / HOUR_MS)}h ${Math.floor((ms % HOUR_MS) / MINUTE_MS)}m |
| `client/src/ui/shell/model.js:532` | ${Math.max(1, Math.floor(ms / MINUTE_MS))}m |
| `client/src/ui/shell/model.js:565` | Operator-${String(n).padStart(4, '0')} |
| `client/src/ui/shell/model.js:603` | The server refused that request. |
| `client/src/ui/shell/model.js:612` | vs equipped |
| `client/src/ui/shell/model.js:614` | vs equipped |
| `client/src/ui/shell/model.js:620` | ${Number.isInteger(v) ? v : v.toFixed(1)}% |
| `client/src/ui/shell/model.js:632` | ${s.wins} (${percent(s.wins, s.matches)}) |
| `client/src/ui/shell/model.js:635` | ${s.headshots} (${percent(s.headshots, s.kills)}) |
| `client/src/ui/shell/model.js:636` | Favourite weapon |
| `client/src/ui/shell/model.js:642` | Sign in to keep |
| `client/src/ui/shell/model.js:642` | Level N |
| `client/src/ui/shell/model.js:650` | Unlocks at level ${level} |
| `client/src/ui/shell/model.js:650` | Level ${level} |
| `client/src/ui/shell/model.js:652` | Play a match to wear it |
| `client/src/ui/shell/model.js:696` | Play ${GAME_NAME} with me: free in the browser |
| `client/src/ui/shell/model.js:714` | ${ready} of ${total} ${total === 1 ? 'player' : 'players'} ready |
| `client/src/ui/shell/model.js:721` | s slots open by its level as an account |
| `client/src/ui/shell/model.js:731` | Unlocks at level ${level} |
| `client/src/ui/shell/model.js:731` | Level ${level} |
| `client/src/ui/shell/model.js:780` | s slot 1 with its local kit. A slot tab puts that slot |
| `client/src/ui/shell/model.js:820` | Click to resume |
| `client/src/ui/shell/model.js:832` | s or a guest |
| `client/src/ui/shell/model.js:904` | ${best.name} ${noun} |
| `client/src/ui/shell/model.js:908` | Player card |
| `client/src/ui/shell/model.js:915` | one more match |
| `client/src/ui/shell/model.js:939` | and the ${list[1].name}${NEXT_NOUN[list[1].kind] ? |
| `client/src/ui/shell/model.js:939` | : ''} |
| `client/src/ui/shell/model.js:940` | and ${list.length - 1} more |
| `client/src/ui/shell/model.js:953` | next unlock |
| `client/src/ui/shell/model.js:954` | 1,240 XP to Crimson camo |
| `client/src/ui/shell/model.js:968` | ${formatXp(next.xp)} XP to ${next.label} |
| `client/src/ui/shell/model.js:972` | s CHALLENGES tile (progression): today |
| `client/src/ui/shell/model.js:973` | 2 left · 9h 12m |
| `client/src/ui/shell/model.js:973` | All done · 9h 12m |
| `client/src/ui/shell/model.js:978` | s: nothing until the new day |
| `client/src/ui/shell/model.js:986` | ${left > 0 ? |
| `client/src/ui/shell/model.js:986` | : 'All done'} · ${clock} |
| `client/src/ui/shell/model.js:987` | Challenges: ${left} of ${days.length} left today, new ones in ${clock} |
| `client/src/ui/shell/model.js:987` | Challenges: all done today, new ones in ${clock} |
| `client/src/ui/shell/model.js:991` | Crimson camo · 3,400 XP |
| `client/src/ui/shell/model.js:993` | ${next.label} · ${formatXp(next.xp)} XP |
| `client/src/ui/shell/model.js:1004` | s status line (9.12): words only when something is wrong; |
| `client/src/ui/shell/model.js:1009` | s TRAINING, or a deep link |
| `client/src/ui/shell/model.js:1011` | Opening Training… |
| `client/src/ui/shell/model.js:1013` | Network unavailable |
| `client/src/ui/shell/model.js:1013` | Network unavailable. Reload the page to try again. |
| `client/src/ui/shell/model.js:1014` | No connection |
| `client/src/ui/shell/model.js:1014` | Server unreachable. Trying again… |
| `client/src/ui/shell/model.js:1018` | Connecting to the server… |
| `client/src/ui/shell/model.js:1028` | s (at most 3) and this week |
| `client/src/ui/shell/model.js:1035` | Resets in |
| `client/src/ui/shell/model.js:1035` | This week |
| `client/src/ui/shell/model.js:1035` | Ends in |
| `client/src/ui/shell/model.js:1037` | s): gone until the server |
| `client/src/ui/shell/model.js:1037` | Resets in now |
| `client/src/ui/shell/model.js:1039` | ${verb} ${timeLeftLabel(rows[0].endsAt - now)} |
| `client/src/ui/shell/model.js:1045` | player card |
| `client/src/ui/shell/model.js:1048` | +N more |
| `client/src/ui/shell/model.js:1057` | Unlocked: ${u.name}${noun ? |
| `client/src/ui/shell/model.js:1057` | : ''}${list.length > 1 ? |
| `client/src/ui/shell/model.js:1057` | : ''} |
| `client/src/ui/shell/model.js:1061` | s score line: the teams |
| `client/src/ui/shell/model.js:1061` | 1st of 8 |
| `client/src/ui/shell/model.js:1067` | ${TEAM_NAMES[TEAM.ALPHA]} ${result.teamScores[0]} — ${result.teamScores[1]} ${TEAM_NAMES[TEAM.BRAVO]} |
| `client/src/ui/shell/model.js:1070` | ${ordinal(at + 1)} of ${rows.length} |
| `client/src/ui/shell/notices.js:2` | Invite link copied |
| `client/src/ui/shell/panelBuy.js:6` | s, never this board |
| `client/src/ui/shell/panelBuy.js:24` | Smoke Grenade |
| `client/src/ui/shell/panelBuy.js:34` | Defuse kit |
| `client/src/ui/shell/panelBuy.js:106` | $ ${eco.credits} |
| `client/src/ui/shell/panelBuy.js:106` | $ -- |
| `client/src/ui/shell/panelBuy.js:107` | ${eco.lossStreak} round${eco.lossStreak === 1 ? '' : 's'} lost in a row |
| `client/src/ui/shell/panelBuy.js:108` | This match has no economy. |
| `client/src/ui/shell/panelBuy.js:108` | Click any card to buy or swap. Equipped gear is highlighted. |
| `client/src/ui/shell/panelBuy.js:108` | The buy phase is over: the next one opens with the break. |
| `client/src/ui/shell/panelBuy.js:123` | +$ ${-cost} |
| `client/src/ui/shell/panelBuy.js:123` | $ ${cost} |
| `client/src/ui/shell/panelBuy.js:133` | Buy phase |
| `client/src/ui/shell/panelBuy.js:134` | Combat preparation |
| `client/src/ui/shell/panelBuy.js:145` | Back to the match |
| `client/src/ui/shell/panelChallenges.js:1` | s CHALLENGES tile opens this small dialog. Today |
| `client/src/ui/shell/panelChallenges.js:2` | N / M |
| `client/src/ui/shell/panelChallenges.js:5` | All three |
| `client/src/ui/shell/panelChallenges.js:5` | 2 to go |
| `client/src/ui/shell/panelChallenges.js:24` | Challenges show up once the server answers. |
| `client/src/ui/shell/panelChallenges.js:35` | scaleX(${(c.target > 0 ? progress / c.target : 0).toFixed(3)}) |
| `client/src/ui/shell/panelChallenges.js:36` | ${progress} / ${c.target} |
| `client/src/ui/shell/panelChallenges.js:37` | div.sh-chl__row${c.done ? '.is-done' : ''} |
| `client/src/ui/shell/panelChallenges.js:40` | +${formatXp(c.xp)} XP |
| `client/src/ui/shell/panelChallenges.js:47` | ${set.left} to go |
| `client/src/ui/shell/panelChallenges.js:48` | div.sh-chl__row.sh-chl__set${set.done ? '.is-done' : ''} |
| `client/src/ui/shell/panelChallenges.js:49` | All three |
| `client/src/ui/shell/panelChallenges.js:51` | +${formatXp(set.xp)} XP |
| `client/src/ui/shell/panelControls.js:1` | a gentle flow |
| `client/src/ui/shell/panelControls.js:21` | Click a key to change it, or + to add a second one. |
| `client/src/ui/shell/panelControls.js:22` | A key, a mouse button or the wheel. Esc cancels, Backspace clears. |
| `client/src/ui/shell/panelControls.js:44` | Key bindings are not available right now. |
| `client/src/ui/shell/panelControls.js:54` | Reset all keys? Reset / Cancel |
| `client/src/ui/shell/panelControls.js:55` | Reset keys to defaults |
| `client/src/ui/shell/panelControls.js:57` | , sound: |
| `client/src/ui/shell/panelControls.js:58` | , data: { id: |
| `client/src/ui/shell/panelControls.js:58` | , sound: |
| `client/src/ui/shell/panelControls.js:68` | Reset all keys? |
| `client/src/ui/shell/panelControls.js:68` | Reset keys to defaults |
| `client/src/ui/shell/panelControls.js:72` | Reset all keys? Reset or Cancel |
| `client/src/ui/shell/panelControls.js:72` | Reset keys to defaults |
| `client/src/ui/shell/panelControls.js:80` | Your keys go back to the defaults. Hold or toggle is kept. |
| `client/src/ui/shell/panelControls.js:87` | Controls reset to the defaults. |
| `client/src/ui/shell/panelControls.js:88` | Keys are back to their defaults. |
| `client/src/ui/shell/panelControls.js:103` | Every key back to the game’s defaults. |
| `client/src/ui/shell/panelControls.js:125` | , data: { row: row.id, sound: |
| `client/src/ui/shell/panelControls.js:157` | Press a key… |
| `client/src/ui/shell/panelControls.js:158` | span.sh-gentle__key${cls}${isSel && i === view.cur ? '.is-cur' : ''} |
| `client/src/ui/shell/panelControls.js:161` | ${c.label}: ${c.key} |
| `client/src/ui/shell/panelControls.js:161` | ${row.label}: no key |
| `client/src/ui/shell/panelControls.js:165` | Change ${c.label} (${c.key}) |
| `client/src/ui/shell/panelControls.js:166` | Add a second key for ${c.label} |
| `client/src/ui/shell/panelControls.js:166` | Add a key for ${c.label} |
| `client/src/ui/shell/panelControls.js:188` | also triggers ${(a.alsoOn \|\| []).join(', ')}. |
| `client/src/ui/shell/panelControls.js:281` | Hold a key or mouse button to talk. |
| `client/src/ui/shell/panelControls.js:281` | That key is reserved. |
| `client/src/ui/shell/panelControls.js:288` | ${key} bound. Careful: Ctrl + W closes the browser tab. |
| `client/src/ui/shell/panelControls.js:289` | now also triggers ${also.map(labelOf).join(', ')}. |
| `client/src/ui/shell/panelControls.js:290` | ${labelOf(action)}: ${key}. |
| `client/src/ui/shell/panelControls.js:303` | ${labelOf(action)} cleared. |
| `client/src/ui/shell/panelControls.js:338` | Mouse${e.button \| 0} |
| `client/src/ui/shell/panelControls.js:343` | s release, once the wait |
| `client/src/ui/shell/panelControls.js:381` | ${c.label}: press a key. |
| `client/src/ui/shell/panelControls.js:426` | , role: |
| `client/src/ui/shell/panelControls.js:486` | ${c.key} removed from ${c.label}. |
| `client/src/ui/shell/panelJoin.js:20` | Room code |
| `client/src/ui/shell/panelJoin.js:25` | Enter a callsign |
| `client/src/ui/shell/panelJoin.js:36` | Join room |
| `client/src/ui/shell/panelJoin.js:67` | A callsign is ${CALLSIGN_HELP}. |
| `client/src/ui/shell/panelJoin.js:67` | Asking the room to let you in. |
| `client/src/ui/shell/panelJoin.js:67` | You join the room as soon as you confirm. If a match is running you drop straight into it. |
| `client/src/ui/shell/panelJoin.js:67` | Waiting for the server connection. |
| `client/src/ui/shell/panelJoin.js:73` | Join room |
| `client/src/ui/shell/panelJoin.js:76` | Room code |
| `client/src/ui/shell/panelJoin.js:80` | Not now |
| `client/src/ui/shell/panelLoadout.js:12` | Applies at next spawn |
| `client/src/ui/shell/panelLoadout.js:12` | Applies now |
| `client/src/ui/shell/panelLoadout.js:13` | in the spawn swap window (counting down; a pick there closes the board), or, dead, |
| `client/src/ui/shell/panelLoadout.js:45` | , ArrowDown: |
| `client/src/ui/shell/panelLoadout.js:45` | , ArrowLeft: |
| `client/src/ui/shell/panelLoadout.js:45` | , ArrowRight: |
| `client/src/ui/shell/panelLoadout.js:48` | Applies at next spawn |
| `client/src/ui/shell/panelLoadout.js:50` | Applies now |
| `client/src/ui/shell/panelLoadout.js:52` | Pick a weapon to respawn with it |
| `client/src/ui/shell/panelLoadout.js:66` | , decoding: |
| `client/src/ui/shell/panelLoadout.js:87` | (prefers-reduced-motion: reduce) |
| `client/src/ui/shell/panelLoadout.js:129` | Body 30 · Head 45 |
| `client/src/ui/shell/panelLoadout.js:129` | 720 RPM |
| `client/src/ui/shell/panelLoadout.js:148` | The 3D preview did not load. Everything else works. |
| `client/src/ui/shell/panelLoadout.js:180` | Camo · All weapons |
| `client/src/ui/shell/panelLoadout.js:197` | ${def.name}. ${kicker}. ${sub} |
| `client/src/ui/shell/panelLoadout.js:235` | Frag ×${frag.count} |
| `client/src/ui/shell/panelLoadout.js:235` | Everyone carries one frag. Thrown with G. |
| `client/src/ui/shell/panelLoadout.js:236` | Everyone carries the knife. |
| `client/src/ui/shell/panelLoadout.js:305` | translateX(${(v.fill * 100).toFixed(2)}%) scaleX(${v.gain.toFixed(4)}) |
| `client/src/ui/shell/panelLoadout.js:306` | translateX(${(v.fill * 100).toFixed(2)}%) scaleX(${v.loss.toFixed(4)}) |
| `client/src/ui/shell/panelLoadout.js:314` | , { text: label }), h( |
| `client/src/ui/shell/panelLoadout.js:388` | ${NOW_NOTE} · ${Math.ceil((ctx.game.getSpawnSwap() \|\| 0) / 1000)} |
| `client/src/ui/shell/panelLoadout.js:434` | ${v.name}: ${v.note} |
| `client/src/ui/shell/panelLoadout.js:452` | ${v.name}${v.note ? |
| `client/src/ui/shell/panelLoadout.js:452` | : ''} |
| `client/src/ui/shell/panelLoadout.js:457` | sh-sw__mark sh-sw__mark--${v.mark} |
| `client/src/ui/shell/panelLoadout.js:466` | Hide camo |
| `client/src/ui/shell/panelLoadout.js:466` | Browse camo |
| `client/src/ui/shell/panelLoadout.js:506` | Loadout ${v.label}${v.note ? |
| `client/src/ui/shell/panelLoadout.js:506` | : ''} |
| `client/src/ui/shell/panelLoadout.js:507` | Loadout ${i + 1} |
| `client/src/ui/shell/panelLoadout.js:545` | \|\| e.key === |
| `client/src/ui/shell/panelLoadout.js:545` | \|\| e.key === |
| `client/src/ui/shell/panelLoadout.js:593` | s change goes into the slot in use, once that slot is known (a guest |
| `client/src/ui/shell/panelLoadout.js:648` | s B) is the shell |
| `client/src/ui/shell/panelModes.js:7` | own colours sit on the plate |
| `client/src/ui/shell/panelModes.js:33` | Game mode |
| `client/src/ui/shell/panelModes.js:52` | ), h( |
| `client/src/ui/shell/panelModes.js:67` | Game mode |
| `client/src/ui/shell/panelModes.js:68` | Choose your mode |
| `client/src/ui/shell/panelModes.js:83` | A quick match in ${MODE_NAMES[chosen]}. |
| `client/src/ui/shell/panelPause.js:6` | the match keeps running |
| `client/src/ui/shell/panelPause.js:27` | button.sh-pause__item${opts.cls ? |
| `client/src/ui/shell/panelPause.js:27` | : ''} |
| `client/src/ui/shell/panelPause.js:35` | Only your controls pause. The match goes on. |
| `client/src/ui/shell/panelPause.js:37` | Only your controls pause. Nothing here is scored. |
| `client/src/ui/shell/panelPause.js:59` | Click to resume |
| `client/src/ui/shell/panelPause.js:75` | Leave the match? You lose this match's XP. |
| `client/src/ui/shell/panelPause.js:76` | Leave match |
| `client/src/ui/shell/panelPause.js:89` | Skip tips |
| `client/src/ui/shell/panelPause.js:101` | Pause menu |
| `client/src/ui/shell/panelPause.js:110` | Match in progress |
| `client/src/ui/shell/panelPause.js:119` | s words, or the range |
| `client/src/ui/shell/panelPause.js:123` | Practice range |
| `client/src/ui/shell/panelPause.js:123` | Match in progress |
| `client/src/ui/shell/panelPause.js:125` | Leave training |
| `client/src/ui/shell/panelPause.js:125` | Leave match |
| `client/src/ui/shell/panelPause.js:126` | Leave training? |
| `client/src/ui/shell/panelPause.js:131` | [Esc] Resume |
| `client/src/ui/shell/panelPause.js:132` | Click to resume |
| `client/src/ui/shell/panelPause.js:142` | ${map}  /  ${modeName(match.mode)} |
| `client/src/ui/shell/panelPause.js:170` | s B) while LEAVE MATCH asks: STAY. Otherwise the shell |
| `client/src/ui/shell/panelProfile.js:27` | Player cards |
| `client/src/ui/shell/panelProfile.js:30` | Loadout slots |
| `client/src/ui/shell/panelProfile.js:31` | Next levels |
| `client/src/ui/shell/panelProfile.js:38` | Send this link to a friend. To play in the same match, open a private room and copy its invite link in the lobby. |
| `client/src/ui/shell/panelProfile.js:40` | Player card |
| `client/src/ui/shell/panelProfile.js:41` | Callsign saved |
| `client/src/ui/shell/panelProfile.js:119` | Callsign saved |
| `client/src/ui/shell/panelProfile.js:132` | A callsign is ${CALLSIGN_HELP}. |
| `client/src/ui/shell/panelProfile.js:139` | Callsign saved |
| `client/src/ui/shell/panelProfile.js:184` | Change callsign |
| `client/src/ui/shell/panelProfile.js:185` | Sign out |
| `client/src/ui/shell/panelProfile.js:186` | Sign in |
| `client/src/ui/shell/panelProfile.js:188` | --sh-i: 0 |
| `client/src/ui/shell/panelProfile.js:204` | Top rated |
| `client/src/ui/shell/panelProfile.js:205` | Be the first legend |
| `client/src/ui/shell/panelProfile.js:215` | div.sh-prof__brow${r.you ? '.is-you' : ''} |
| `client/src/ui/shell/panelProfile.js:218` | Level ${r.level} |
| `client/src/ui/shell/panelProfile.js:225` | Be the first legend |
| `client/src/ui/shell/panelProfile.js:231` | no fetch |
| `client/src/ui/shell/panelProfile.js:243` | This week |
| `client/src/ui/shell/panelProfile.js:281` | Kinds of unlock |
| `client/src/ui/shell/panelProfile.js:291` | , x: |
| `client/src/ui/shell/panelProfile.js:296` | Your invite link |
| `client/src/ui/shell/panelProfile.js:302` | --sh-i: 1 |
| `client/src/ui/shell/panelProfile.js:312` | --sh-i: 2 |
| `client/src/ui/shell/panelProfile.js:362` | Link copied |
| `client/src/ui/shell/panelProfile.js:366` | Share this link: ${url} |
| `client/src/ui/shell/panelProfile.js:400` | Level ${profile.level} |
| `client/src/ui/shell/panelProfile.js:401` | ${profile.tier} tier |
| `client/src/ui/shell/panelProfile.js:406` | Day ${profile.streak.days} streak |
| `client/src/ui/shell/panelProfile.js:418` | Day ${days} streak: +${formatXp(bonus)} XP on your first match today |
| `client/src/ui/shell/panelProfile.js:419` | ${formatXp(into)} / ${formatXp(need)} XP |
| `client/src/ui/shell/panelProfile.js:419` | Max level |
| `client/src/ui/shell/panelProfile.js:420` | ${xpLine} · +${formatXp(bonus)} XP streak bonus today |
| `client/src/ui/shell/panelProfile.js:426` | Next unlock · Lv ${nextUnlock.level}: ${nextUnlock.name} (${kindName}) · ${formatXp(xpLeft)} XP to go |
| `client/src/ui/shell/panelProfile.js:435` | ${m.weapon.toUpperCase()} mastery |
| `client/src/ui/shell/panelProfile.js:435` | ${['', 'Bronze', 'Silver', 'Gold'][m.tier]} · ${m.kills} |
| `client/src/ui/shell/panelProfile.js:457` | Your unlocks show once the server answers. |
| `client/src/ui/shell/panelProfile.js:457` | Press an unlocked camo, card or title to equip it. |
| `client/src/ui/shell/panelProfile.js:457` | Press an unlocked camo, card or title to equip it. Sign in to keep your progress on any device. |
| `client/src/ui/shell/panelProfile.js:463` | Level ${stop.level} |
| `client/src/ui/shell/panelProfile.js:466` | ${formatXp(Math.max(0, totalXpFor(stop.level) - profile.xp))} XP |
| `client/src/ui/shell/panelProfile.js:469` | Every unlock is yours. |
| `client/src/ui/shell/panelProfile.js:469` | Your level road shows once the server answers. |
| `client/src/ui/shell/panelProfile.js:472` | s link, else the game |
| `client/src/ui/shell/panelProfile.js:484` | Signed in with Google |
| `client/src/ui/shell/panelProfile.js:484` | Playing as a guest: progress is kept on this browser |
| `client/src/ui/shell/panelProfile.js:505` | s left edge, Up from the kinds and Esc (a pad |
| `client/src/ui/shell/panelProfile.js:506` | s, else the visit |
| `client/src/ui/shell/panelRoom.js:46` | Create room |
| `client/src/ui/shell/panelRoom.js:61` | Room code |
| `client/src/ui/shell/panelRoom.js:70` | Join room |
| `client/src/ui/shell/panelRoom.js:77` | Room codes are ${ROOM_CODE_LENGTH} characters. |
| `client/src/ui/shell/panelRoom.js:90` | Play with friends |
| `client/src/ui/shell/panelRoom.js:91` | Private room |
| `client/src/ui/shell/panelRoom.js:96` | Or join with a code |
| `client/src/ui/shell/panelRoom.js:97` | Join with a code |
| `client/src/ui/shell/panelRoom.js:129` | Waiting for the server |
| `client/src/ui/shell/panelRoom.js:133` | Rooms need a server. |
| `client/src/ui/shell/panelRoom.js:133` | Waiting for the server. |
| `client/src/ui/shell/panelRoom.js:134` | Waiting for the server. |
| `client/src/ui/shell/panelSettings.js:1` | a gentle flow |
| `client/src/ui/shell/panelSettings.js:5` | s one explanation stands in the page |
| `client/src/ui/shell/panelSettings.js:53` | <rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${ICON_INK}"${extra}/> |
| `client/src/ui/shell/panelSettings.js:60` | <path d="${d}" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/> |
| `client/src/ui/shell/panelSettings.js:62` | ) [ |
| `client/src/ui/shell/panelSettings.js:64` | <circle r="5.5" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/> |
| `client/src/ui/shell/panelSettings.js:65` | M-5 4 0 -1 5 4 |
| `client/src/ui/shell/panelSettings.js:66` | M-3 -6H-6V6H-3M3 -6H6V6H3 |
| `client/src/ui/shell/panelSettings.js:67` | <circle r="1.3" fill="${ICON_INK}"/> |
| `client/src/ui/shell/panelSettings.js:68` | <svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24">${out.join('')}</svg> |
| `client/src/ui/shell/panelSettings.js:80` | 0 0 16 16 |
| `client/src/ui/shell/panelSettings.js:83` | M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.6h2.6 |
| `client/src/ui/shell/panelSettings.js:126` | Reset to defaults |
| `client/src/ui/shell/panelSettings.js:127` | , data: { id: |
| `client/src/ui/shell/panelSettings.js:127` | , sound: |
| `client/src/ui/shell/panelSettings.js:131` | Resets settings and keys. Keeps your callsign and loadout. |
| `client/src/ui/shell/panelSettings.js:137` | The licences of the fonts and icons the game ships. Opens in a new tab. |
| `client/src/ui/shell/panelSettings.js:138` | , data: { id: |
| `client/src/ui/shell/panelSettings.js:138` | , sound: |
| `client/src/ui/shell/panelSettings.js:138` | , href: LICENSES_PAGE }, text: |
| `client/src/ui/shell/panelSettings.js:148` | The licences: ${new URL(LICENSES_PAGE, globalThis.location?.href \|\| 'http://localhost/').href} |
| `client/src/ui/shell/panelSettings.js:154` | About · v${GAME_VERSION} · |
| `client/src/ui/shell/panelSettings.js:155` | Settings categories |
| `client/src/ui/shell/panelSettings.js:162` | Reset to defaults |
| `client/src/ui/shell/panelSettings.js:169` | Press again to reset |
| `client/src/ui/shell/panelSettings.js:181` | Settings and keys are back to their defaults. Callsign and loadout were kept. |
| `client/src/ui/shell/panelSettings.js:195` | end the drag |
| `client/src/ui/shell/panelSettings.js:208` | , sound: |
| `client/src/ui/shell/panelSettings.js:209` | button.sh-gentle__row${opts.sub ? '.is-sub' : ''} |
| `client/src/ui/shell/panelSettings.js:209` | , data: { key, sound: opts.sound \|\| |
| `client/src/ui/shell/panelSettings.js:233` | Back to the default: ${shown} |
| `client/src/ui/shell/panelSettings.js:233` | Back to the default |
| `client/src/ui/shell/panelSettings.js:258` | ${(vr.left - lr.left).toFixed(1)}px |
| `client/src/ui/shell/panelSettings.js:259` | ${(vr.top - lr.top).toFixed(1)}px |
| `client/src/ui/shell/panelSettings.js:260` | ${Math.max(vr.width, 40).toFixed(1)}px |
| `client/src/ui/shell/panelSettings.js:261` | ${Math.max(vr.height, 20).toFixed(1)}px |
| `client/src/ui/shell/panelSettings.js:264` | Type ${def.label} |
| `client/src/ui/shell/panelSettings.js:270` | Type a value from ${def.format(def.min)} to ${def.format(def.max)}, then Enter. Esc cancels. |
| `client/src/ui/shell/panelSettings.js:312` | }, title: |
| `client/src/ui/shell/panelSettings.js:329` | translate3d(${(f * 100).toFixed(2)}%, 0, 0) |
| `client/src/ui/shell/panelSettings.js:432` | The new graphics preset is still being prepared. It switches on by itself when ready. |
| `client/src/ui/shell/panelSettings.js:468` | span.sh-gentle__tile${style === 'auto' ? '.sh-gentle__tile--auto' : ''} |
| `client/src/ui/shell/panelSettings.js:499` | , { data: { color: name, sound: |
| `client/src/ui/shell/panelSettings.js:503` | , sound: |
| `client/src/ui/shell/panelSettings.js:503` | }, title: |
| `client/src/ui/shell/panelSettings.js:511` | Any colour: Enter opens the colour picker. |
| `client/src/ui/shell/panelSettings.js:568` | [data-color], [data-custom] |
| `client/src/ui/shell/panelSettings.js:582` | , sound: |
| `client/src/ui/shell/panelSettings.js:583` | , sound: |
| `client/src/ui/shell/panelSettings.js:585` | Paste a crosshair code |
| `client/src/ui/shell/panelSettings.js:614` | Crosshair applied. |
| `client/src/ui/shell/panelSettings.js:617` | That is not a crosshair code. |
| `client/src/ui/shell/panelSettings.js:621` | Crosshair code copied. |
| `client/src/ui/shell/panelSettings.js:624` | Select the code and press Ctrl+C to copy it. |
| `client/src/ui/shell/panelSettings.js:829` | First to 5 rounds |
| `client/src/ui/shell/panelSettings.js:847` | / ${live ? st.reserve?.[gunSlot] ?? 0 : w.reserve \|\| 90} |
| `client/src/ui/shell/panelSignin.js:2` | Signing in… |
| `client/src/ui/shell/panelSignin.js:13` | Keep your level, XP and stats on any device |
| `client/src/ui/shell/panelSignin.js:14` | Your camos, cards and titles on every device |
| `client/src/ui/shell/panelSignin.js:15` | Daily and weekly challenges count |
| `client/src/ui/shell/panelSignin.js:24` | Sign in with Google |
| `client/src/ui/shell/panelSignin.js:25` | Optional, and free. Playing as a guest keeps your progress on this browser. |
| `client/src/ui/shell/panelSignin.js:28` | , null, [h( |
| `client/src/ui/shell/panelSignin.js:28` | , { |
| `client/src/ui/shell/panelSignin.js:48` | Signing in… |
| `client/src/ui/shell/panelSignin.js:48` | Waiting for the server. |
| `client/src/ui/shell/panelSignin.js:57` | Signed in as ${p.profile.name}. Your progress is saved. |
| `client/src/ui/shell/panelVending.js:20` | Not enough scrap. |
| `client/src/ui/shell/panelVending.js:21` | Already owned. |
| `client/src/ui/shell/panelVending.js:22` | Hands busy — finish that first. |
| `client/src/ui/shell/panelVending.js:23` | Too far from the machine. |
| `client/src/ui/shell/panelVending.js:24` | Unavailable right now. |
| `client/src/ui/shell/panelVending.js:25` | Stale request — try again. |
| `client/src/ui/shell/panelVending.js:26` | Not sold at this machine. |
| `client/src/ui/shell/panelVending.js:45` | UV Light |
| `client/src/ui/shell/panelVending.js:47` | Titan Tonic |
| `client/src/ui/shell/panelVending.js:49` | Phantom Soda |
| `client/src/ui/shell/panelVending.js:51` | Cryo Surge |
| `client/src/ui/shell/panelVending.js:52` | Refill Ammo |
| `client/src/ui/shell/panelVending.js:53` | Mystery Crate |
| `client/src/ui/shell/panelVending.js:54` | Tactical Nuke |
| `client/src/ui/shell/panelVending.js:57` | Your beam reveals Phantoms. |
| `client/src/ui/shell/panelVending.js:58` | A second primary in the sidearm slot. |
| `client/src/ui/shell/panelVending.js:59` | 150 health, regenerated to the new ceiling. |
| `client/src/ui/shell/panelVending.js:60` | Fire faster, reload twice as fast. |
| `client/src/ui/shell/panelVending.js:61` | Run a quarter faster. |
| `client/src/ui/shell/panelVending.js:62` | Burning rounds set the dead alight. |
| `client/src/ui/shell/panelVending.js:63` | Reloads chill whatever is close. |
| `client/src/ui/shell/panelVending.js:64` | Refill both weapons to full reserve. |
| `client/src/ui/shell/panelVending.js:65` | A random gun, free of charge today only in dreams. |
| `client/src/ui/shell/panelVending.js:66` | Ends every infected standing. Once. |
| `client/src/ui/shell/panelVending.js:85` | The wave does not wait while you shop. Interact again or step away to close. |
| `client/src/ui/shell/panelVending.js:154` | $ ${scrap} |
| `client/src/ui/shell/panelVending.js:159` | $ ${item.cost} |
| `client/src/ui/shell/panelVending.js:170` | Granted: ${displayName(res.granted)}. |
| `client/src/ui/shell/panelVending.js:183` | Graveyard vendor |
| `client/src/ui/shell/panelVending.js:189` | Back to the fight |
| `client/src/ui/shell/panelVending.js:201` | ? note : |
| `client/src/ui/shell/phosphor.js:1` | s menus (Home |
| `client/src/ui/shell/phosphor.js:46` | 0 0 256 256 |
| `client/src/ui/shell/phosphor.js:51` | , d \|\| |
| `client/src/ui/shell/phosphor.js:64` | sh-ph${cls ? |
| `client/src/ui/shell/phosphor.js:64` | : ''} |
| `client/src/ui/shell/phosphor.js:74` | sh-ph sh-ui-icon${cls ? |
| `client/src/ui/shell/phosphor.js:74` | : ''} |
| `client/src/ui/shell/phosphor.js:78` | s mark on its card: Home |
| `client/src/ui/shell/phosphor.js:82` | sh-avatar__mark ${cls} |
| `client/src/ui/shell/presetState.js:4` | Preparing… 40% |
| `client/src/ui/shell/presetState.js:26` | Preparing… ${pct}% |
| `client/src/ui/shell/preview.js:26` | , profile: { kind: |
| `client/src/ui/shell/preview.js:40` | On results |
| `client/src/ui/shell/preview.js:108` | grid-column: span ${span} |
| `client/src/ui/shell/preview.js:112` | calc(44 * var(--u)) |
| `client/src/ui/shell/preview.js:116` | , card: |
| `client/src/ui/shell/preview.js:118` | Mira Okafor |
| `client/src/ui/shell/preview.js:143` | Level badges |
| `client/src/ui/shell/preview.js:145` | Daily challenges |
| `client/src/ui/shell/preview.js:145` | --sh-cols: 3 |
| `client/src/ui/shell/preview.js:146` | Player cards |
| `client/src/ui/shell/preview.js:146` | --sh-cols: 3 |
| `client/src/ui/shell/preview.js:147` | --sh-cols: 4 |
| `client/src/ui/shell/preview.js:163` | loadout:<weapon or equipment id> |
| `client/src/ui/shell/preview.js:205` | The game was updated while this tab was open. Reload the page to get the current build. |
| `client/src/ui/shell/preview.js:214` | Building the static world |
| `client/src/ui/shell/preview.js:256` | Invite link copied. Anyone who opens it joins this room. |
| `client/src/ui/shell/preview.js:257` | Room codes are 5 characters. |
| `client/src/ui/shell/preview.js:258` | That room is full. |
| `client/src/ui/shell/preview.js:259` | You are now the host of this room. |
| `client/src/ui/shell/previewStage.js:27` | s studio light (the stage |
| `client/src/ui/shell/progressKit.js:14` | 20,1.5 38,11.75 38,34.25 20,44.5 2,34.25 2,11.75 |
| `client/src/ui/shell/progressKit.js:15` | 20,6 34,14 34,32 20,40 6,32 6,14 |
| `client/src/ui/shell/progressKit.js:24` | #${(tint >>> 0).toString(16).padStart(6, '0').slice(-6)} |
| `client/src/ui/shell/progressKit.js:30` | 0 0 40 46 |
| `client/src/ui/shell/progressKit.js:47` | Level ${l} |
| `client/src/ui/shell/progressKit.js:57` | span.sh-xpbar${cls ? |
| `client/src/ui/shell/progressKit.js:57` | : ''} |
| `client/src/ui/shell/progressKit.js:92` | Day ${d} streak: +${formatXp(bonusXp)} XP on your first match today |
| `client/src/ui/shell/progressKit.js:92` | Day ${d} streak |
| `client/src/ui/shell/progressKit.js:93` | ${d} day streak |
| `client/src/ui/shell/progressKit.js:113` | Supports the game |
| `client/src/ui/shell/progressKit.js:117` | div.sh-pcard${opts.compact ? '.sh-pcard--compact' : ''}${opts.cls ? |
| `client/src/ui/shell/progressKit.js:117` | : ''} |
| `client/src/ui/shell/progressKit.js:162` | ${formatXp(into)} / ${formatXp(need)} XP |
| `client/src/ui/shell/progressKit.js:162` | Max level |
| `client/src/ui/shell/progressKit.js:191` | +${formatXp(view.xp)} XP |
| `client/src/ui/shell/progressKit.js:192` | ${progress} / ${view.target} |
| `client/src/ui/shell/progressKit.js:203` | Player card |
| `client/src/ui/shell/progressKit.js:204` | Slot 2 |
| `client/src/ui/shell/progressKit.js:211` | span.sh-swatch${tint === null \|\| tint === undefined ? '.sh-swatch--stock' : ''} |
| `client/src/ui/shell/progressKit.js:246` | ${state}\|${config && config.google === '' ? 'local' : 'auth'} |
| `client/src/ui/shell/progressKit.js:270` | NEXT [thumb] Crimson finish  3,400 XP |
| `client/src/ui/shell/progressKit.js:278` | div.sh-next${cls ? |
| `client/src/ui/shell/progressKit.js:278` | : ''} |
| `client/src/ui/shell/progressKit.js:292` | ${formatXp(next.xp)} XP |
| `client/src/ui/shell/progressKit.js:293` | ${next.label}: unlocks at level ${next.level}, ${formatXp(next.xp)} XP to go |
| `client/src/ui/shell/reportModel.js:49` | Longest streak 1 |
| `client/src/ui/shell/reportModel.js:49` | Headshot ×1 |
| `client/src/ui/shell/reportModel.js:53` | part / of |
| `client/src/ui/shell/reportModel.js:76` | Longest streak ${lead('bestStreak')} |
| `client/src/ui/shell/reportModel.js:77` | Headshot ×${lead('headshots')} |
| `client/src/ui/shell/reportModel.js:78` | Most kills |
| `client/src/ui/shell/reportModel.js:79` | Most assists |
| `client/src/ui/shell/reportModel.js:97` | Headshot % |
| `client/src/ui/shell/reportModel.js:98` | Longest streak |
| `client/src/ui/shell/reportModel.js:101` | Damage dealt |
| `client/src/ui/shell/reportModel.js:102` | Damage taken |
| `client/src/ui/shell/reportModel.js:103` | Time alive |
| `client/src/ui/shell/reportModel.js:172` | Damage dealt |
| `client/src/ui/shell/rewardTimeline.js:6` | no progress |
| `client/src/ui/shell/rewardTimeline.js:180` | +N more |
| `client/src/ui/shell/rewardTimeline.js:293` | Bots only: XP ×${factor} |
| `client/src/ui/shell/rewardTimeline.js:368` | Finding match |
| `client/src/ui/shell/rewardTimeline.js:368` | Play again |
| `client/src/ui/shell/rewardTimeline.js:369` | Joining the next match |
| `client/src/ui/shell/rewardTimeline.js:369` | Couldn't join. Try again. |
| `client/src/ui/shell/rewardTimeline.js:369` | Straight into the next match |
| `client/src/ui/shell/rewardTimeline.js:372` | Back to room |
| `client/src/ui/shell/rewardTimeline.js:373` | Joining the match |
| `client/src/ui/shell/rewardTimeline.js:373` | Going back |
| `client/src/ui/shell/rewardTimeline.js:374` | Couldn't go back. Try again. |
| `client/src/ui/shell/rewardTimeline.js:375` | Your room is playing: join its match |
| `client/src/ui/shell/rewardTimeline.js:376` | ${room.back} ${room.back === 1 ? 'player is' : 'players are'} back |
| `client/src/ui/shell/rewardTimeline.js:376` | Your room is in its lobby |
| `client/src/ui/shell/screenDisconnected.js:9` | The server stopped answering, so the match could not be kept. Your callsign, loadout and settings are saved on this device. |
| `client/src/ui/shell/screenDisconnected.js:10` | The game was updated while this tab was open. Reload the page to get the current build. |
| `client/src/ui/shell/screenDisconnected.js:16` | Session ended |
| `client/src/ui/shell/screenDisconnected.js:17` | Connection lost |
| `client/src/ui/shell/screenDisconnected.js:19` | Reload page |
| `client/src/ui/shell/screenDisconnected.js:20` | Return to menu |
| `client/src/ui/shell/screenDisconnected.js:21` | Connection lost |
| `client/src/ui/shell/screenDisconnected.js:30` | Load failed |
| `client/src/ui/shell/screenDisconnected.js:30` | New build available |
| `client/src/ui/shell/screenDisconnected.js:30` | Session ended |
| `client/src/ui/shell/screenDisconnected.js:31` | Couldn't load the map |
| `client/src/ui/shell/screenDisconnected.js:31` | Update required |
| `client/src/ui/shell/screenDisconnected.js:31` | Connection lost |
| `client/src/ui/shell/screenLoading.js:3` | TEAM DEATHMATCH · FIRST TO 50 |
| `client/src/ui/shell/screenLoading.js:4` | YOU ARE CROWN |
| `client/src/ui/shell/screenLoading.js:6` | 6:41 LEFT IN THE ROUND |
| `client/src/ui/shell/screenLoading.js:10` | Practice range |
| `client/src/ui/shell/screenLoading.js:31` | cubic-bezier(0.15, 0.6, 0.3, 1) |
| `client/src/ui/shell/screenLoading.js:43` | ${modeName(match.mode)} · ${goalLine(match.mode, match.scoreLimit)} |
| `client/src/ui/shell/screenLoading.js:47` | MATCH IN PROGRESS · CROWN 12 — 9 UNBOWED · 6:41 LEFT |
| `client/src/ui/shell/screenLoading.js:47` | ... LEFT IN THE ROUND |
| `client/src/ui/shell/screenLoading.js:52` | Match in progress |
| `client/src/ui/shell/screenLoading.js:53` | ${TEAM_NAMES[TEAM.ALPHA]} ${scores[0]} — ${scores[1]} ${TEAM_NAMES[TEAM.BRAVO]} |
| `client/src/ui/shell/screenLoading.js:55` | ${formatClock(msLeft)} left in the round |
| `client/src/ui/shell/screenLoading.js:55` | ${formatClock(msLeft)} left |
| `client/src/ui/shell/screenLoading.js:74` | s place in the browser |
| `client/src/ui/shell/screenLoading.js:92` | s build and the shaders hold the page |
| `client/src/ui/shell/screenLoading.js:98` | (prefers-reduced-motion: reduce) |
| `client/src/ui/shell/screenLoading.js:99` | transform ${to >= 1 ? 300 : CREEP_MS}ms ${EASE} |
| `client/src/ui/shell/screenLoading.js:113` | Practice range |
| `client/src/ui/shell/screenLoading.js:116` | You are ${TEAM_NAMES[side]} |
| `client/src/ui/shell/screenLoading.js:142` | --sh-i: 1 |
| `client/src/ui/shell/screenLoading.js:144` | --sh-i: 2 |
| `client/src/ui/shell/screenLobby.js:2` | s column: the room |
| `client/src/ui/shell/screenLobby.js:5` | s readiness under it, Match setup (the host |
| `client/src/ui/shell/screenLobby.js:39` | Your room is playing. You join its match in a moment. |
| `client/src/ui/shell/screenLobby.js:49` | button.sh-lobby__item${opts.cls ? |
| `client/src/ui/shell/screenLobby.js:49` | : ''} |
| `client/src/ui/shell/screenLobby.js:91` | ${label}: ${shown} |
| `client/src/ui/shell/screenLobby.js:190` | s mode is the room |
| `client/src/ui/shell/screenLobby.js:190` | s own mode (what Home |
| `client/src/ui/shell/screenLobby.js:200` | s still, drifting slowly; over it that map |
| `client/src/ui/shell/screenLobby.js:228` | Room code ${room.code}: friends join it from their invite on CrazyGames. |
| `client/src/ui/shell/screenLobby.js:232` | ${baseUrl}${baseUrl.includes('?') ? '&' : '?'}spectate=1 |
| `client/src/ui/shell/screenLobby.js:236` | Copy spectator link |
| `client/src/ui/shell/screenLobby.js:236` | Copy invite link |
| `client/src/ui/shell/screenLobby.js:237` | Link copied |
| `client/src/ui/shell/screenLobby.js:242` | Share this link: ${url}${wide ? '' : |
| `client/src/ui/shell/screenLobby.js:254` | Room code |
| `client/src/ui/shell/screenLobby.js:255` | Copy invite link |
| `client/src/ui/shell/screenLobby.js:257` | Copy spectator link |
| `client/src/ui/shell/screenLobby.js:267` | Room code |
| `client/src/ui/shell/screenLobby.js:300` | Room voice |
| `client/src/ui/shell/screenLobby.js:300` | Team voice |
| `client/src/ui/shell/screenLobby.js:302` | Mic: ON |
| `client/src/ui/shell/screenLobby.js:302` | Mic: PTT |
| `client/src/ui/shell/screenLobby.js:302` | Mic: OFF |
| `client/src/ui/shell/screenLobby.js:307` | Start match |
| `client/src/ui/shell/screenLobby.js:309` | Ready up |
| `client/src/ui/shell/screenLobby.js:335` | Match in progress |
| `client/src/ui/shell/screenLobby.js:338` | Match setup |
| `client/src/ui/shell/screenLobby.js:339` | Change your loadout |
| `client/src/ui/shell/screenLobby.js:341` | Leave the room? |
| `client/src/ui/shell/screenLobby.js:342` | Leave room |
| `client/src/ui/shell/screenLobby.js:363` | Score limit |
| `client/src/ui/shell/screenLobby.js:365` | Time limit |
| `client/src/ui/shell/screenLobby.js:367` | Bot skill |
| `client/src/ui/shell/screenLobby.js:371` | ${n} min |
| `client/src/ui/shell/screenLobby.js:376` | Match setup |
| `client/src/ui/shell/screenLobby.js:405` | s own press (held) or the server |
| `client/src/ui/shell/screenLobby.js:410` | Points to win |
| `client/src/ui/shell/screenLobby.js:410` | Kills to win |
| `client/src/ui/shell/screenLobby.js:424` | Visibility can change once everyone is back from the results. |
| `client/src/ui/shell/screenLobby.js:430` | --sh-i: 0 |
| `client/src/ui/shell/screenLobby.js:440` | Everyone in the room reads what you type here. |
| `client/src/ui/shell/screenLobby.js:441` | Chat messages |
| `client/src/ui/shell/screenLobby.js:451` | Message the room |
| `client/src/ui/shell/screenLobby.js:451` | Chat message |
| `client/src/ui/shell/screenLobby.js:454` | Send message |
| `client/src/ui/shell/screenLobby.js:454` | Send message |
| `client/src/ui/shell/screenLobby.js:455` | Room chat |
| `client/src/ui/shell/screenLobby.js:467` | div.sh-chat__line.sh-chat__line--${p.relation === 'self' ? 'self' : p.relation === 'hostile' ? 'hostile' : 'friendly'} |
| `client/src/ui/shell/screenLobby.js:474` | --sh-i: 2 |
| `client/src/ui/shell/screenLobby.js:479` | --sh-i: 3 |
| `client/src/ui/shell/screenLobby.js:502` | Public room |
| `client/src/ui/shell/screenLobby.js:502` | Private room |
| `client/src/ui/shell/screenLobby.js:503` | the host |
| `client/src/ui/shell/screenLobby.js:504` | You are the host |
| `client/src/ui/shell/screenLobby.js:504` | Host: ${hostName} |
| `client/src/ui/shell/screenLobby.js:507` | ${s.timeLimit} min |
| `client/src/ui/shell/screenLobby.js:509` | ${plural(s.botCount, 'bot', 'bots')} · ${skill} |
| `client/src/ui/shell/screenLobby.js:509` | No bots |
| `client/src/ui/shell/screenLobby.js:524` | · ${away} on results |
| `client/src/ui/shell/screenLobby.js:529` | Joining the match |
| `client/src/ui/shell/screenLobby.js:531` | ${allReady ? 'Everyone is ready' : summary \|\| 'Ready when you are'}${awayNote} |
| `client/src/ui/shell/screenLobby.js:533` | Ready, waiting for ${hostName} |
| `client/src/ui/shell/screenLobby.js:534` | Waiting for ${hostName} to start |
| `client/src/ui/shell/screenLobby.js:536` | ${plural(humans, 'player', 'players')} and ${plural(bots, 'bot', 'bots')} · ${room.players.length} of ${room.maxPlayers} |
| `client/src/ui/shell/screenLobby.js:538` | : p.ready \|\| p.id === room.hostId ? |
| `client/src/ui/shell/screenLobby.js:541` | i.sh-lobby__seat.is-${k === 'r' ? 'ready' : k === 'b' ? 'bot' : k === 'w' ? 'waiting' : 'open'} |
| `client/src/ui/shell/screenLobby.js:550` | s plates are the host |
| `client/src/ui/shell/screenLobby.js:553` | Ready up |
| `client/src/ui/shell/screenLobby.js:554` | You are ready |
| `client/src/ui/shell/screenLobby.js:554` | Not ready |
| `client/src/ui/shell/screenLobby.js:653` | Copy invite link |
| `client/src/ui/shell/screenLobby.js:654` | Copy spectator link |
| `client/src/ui/shell/screenLobby.js:657` | s B): closes the host |
| `client/src/ui/shell/screenMenu.js:5` | Quick match |
| `client/src/ui/shell/screenMenu.js:6` | FINDING MATCH · 0:07 |
| `client/src/ui/shell/screenMenu.js:7` | s row, and a small ✕ at the card |
| `client/src/ui/shell/screenMenu.js:11` | 2 left · 9h 12m |
| `client/src/ui/shell/screenMenu.js:13` | 1,240 XP to Crimson camo |
| `client/src/ui/shell/screenMenu.js:14` | one more match |
| `client/src/ui/shell/screenMenu.js:16` | Update available · Refresh |
| `client/src/ui/shell/screenMenu.js:62` | s tag (the card |
| `client/src/ui/shell/screenMenu.js:63` | s PLAY pool). The corner names PLAY |
| `client/src/ui/shell/screenMenu.js:65` | Quick match |
| `client/src/ui/shell/screenMenu.js:71` | div.sh-logo${cls ? |
| `client/src/ui/shell/screenMenu.js:71` | : ''} |
| `client/src/ui/shell/screenMenu.js:72` | , draggable: false, decoding: |
| `client/src/ui/shell/screenMenu.js:73` | , draggable: false, decoding: |
| `client/src/ui/shell/screenMenu.js:89` | s, else this visit |
| `client/src/ui/shell/screenMenu.js:101` | s corner (menu.css): the mode |
| `client/src/ui/shell/screenMenu.js:112` | Stop looking for a match |
| `client/src/ui/shell/screenMenu.js:115` | s corner: the mode |
| `client/src/ui/shell/screenMenu.js:119` | Game mode: ${MODE_NAMES[mode]} |
| `client/src/ui/shell/screenMenu.js:155` | Finding match |
| `client/src/ui/shell/screenMenu.js:168` | Finding match |
| `client/src/ui/shell/screenMenu.js:170` | s line names the match being found (the tag, in the ✕ |
| `client/src/ui/shell/screenMenu.js:172` | ${named} · Quick match |
| `client/src/ui/shell/screenMenu.js:206` | 2 left · 9h 12m |
| `client/src/ui/shell/screenMenu.js:212` | Private room |
| `client/src/ui/shell/screenMenu.js:226` | Copy your squad link: friends opening it stay in your matches |
| `client/src/ui/shell/screenMenu.js:229` | Squad ${code} |
| `client/src/ui/shell/screenMenu.js:230` | Squad ${code}: copy the squad link |
| `client/src/ui/shell/screenMenu.js:237` | Squad link copied |
| `client/src/ui/shell/screenMenu.js:251` | s render of the gun (the loadout |
| `client/src/ui/shell/screenMenu.js:252` | , draggable: false, decoding: |
| `client/src/ui/shell/screenMenu.js:254` | Loadout: ${WEAPONS[l.primary]?.name \|\| ''} |
| `client/src/ui/shell/screenMenu.js:264` | --sh-i: 1 |
| `client/src/ui/shell/screenMenu.js:264` | Main menu |
| `client/src/ui/shell/screenMenu.js:268` | s as an account |
| `client/src/ui/shell/screenMenu.js:275` | LV 2 |
| `client/src/ui/shell/screenMenu.js:276` | }, [h( |
| `client/src/ui/shell/screenMenu.js:276` | , { text: |
| `client/src/ui/shell/screenMenu.js:284` | 1,240 XP to Crimson camo |
| `client/src/ui/shell/screenMenu.js:290` | --sh-i: 0 |
| `client/src/ui/shell/screenMenu.js:315` | Level ${level} |
| `client/src/ui/shell/screenMenu.js:316` | Profile: ${name}${level ? |
| `client/src/ui/shell/screenMenu.js:316` | : ''}${tier ? |
| `client/src/ui/shell/screenMenu.js:316` | : ''} |
| `client/src/ui/shell/screenMenu.js:335` | s slices made Home |
| `client/src/ui/shell/screenMenu.js:338` | sh-home__logo sh-menu__mark sh-block |
| `client/src/ui/shell/screenMenu.js:388` | ${t.fills.map((f) => f.toFixed(3)).join(',')}\|${t.done.join(',')}\|${t.line} |
| `client/src/ui/shell/screenMenu.js:403` | Rising next |
| `client/src/ui/shell/screenMenu.js:405` | , nextTier ? `${nextTier} next` : |
| `client/src/ui/shell/screenMenu.js:406` | ${pullLine}\|${p ? p.fraction.toFixed(3) : ''} |
| `client/src/ui/shell/screenMenu.js:494` | )) emit(EV.UI_SET_SETTING, { key: |
| `client/src/ui/shell/screenMenu.js:564` | s place, for the boot |
| `client/src/ui/shell/screenPostmatch.js:2` | ALPHA 50 — 43 BRAVO |
| `client/src/ui/shell/screenPostmatch.js:2` | 1st of 8 |
| `client/src/ui/shell/screenPostmatch.js:5` | +5,740 XP |
| `client/src/ui/shell/screenPostmatch.js:5` | Details › |
| `client/src/ui/shell/screenPostmatch.js:7` | 1,240 XP to Crimson camo |
| `client/src/ui/shell/screenPostmatch.js:9` | Unlocked: … |
| `client/src/ui/shell/screenPostmatch.js:12` | You're ready. Matches now include other players. |
| `client/src/ui/shell/screenPostmatch.js:13` | after none, |
| `client/src/ui/shell/screenPostmatch.js:15` | Update available · Refresh |
| `client/src/ui/shell/screenPostmatch.js:43` | Couldn't join |
| `client/src/ui/shell/screenPostmatch.js:43` | Couldn't go back |
| `client/src/ui/shell/screenPostmatch.js:47` | (prefers-reduced-motion: reduce) |
| `client/src/ui/shell/screenPostmatch.js:52` | s tabs: Left / Right (a pad |
| `client/src/ui/shell/screenPostmatch.js:108` | Your match |
| `client/src/ui/shell/screenPostmatch.js:112` | Level up |
| `client/src/ui/shell/screenPostmatch.js:118` | XP breakdown |
| `client/src/ui/shell/screenPostmatch.js:118` | , sound: |
| `client/src/ui/shell/screenPostmatch.js:123` | 1,240 XP to Crimson camo |
| `client/src/ui/shell/screenPostmatch.js:142` | Sign in to keep your progress |
| `client/src/ui/shell/screenPostmatch.js:146` | Progress is not being saved right now. |
| `client/src/ui/shell/screenPostmatch.js:154` | Play again |
| `client/src/ui/shell/screenPostmatch.js:161` | Main menu |
| `client/src/ui/shell/screenPostmatch.js:164` | After the match |
| `client/src/ui/shell/screenPostmatch.js:176` | Match report |
| `client/src/ui/shell/screenPostmatch.js:182` | Close the XP breakdown |
| `client/src/ui/shell/screenPostmatch.js:188` | XP breakdown |
| `client/src/ui/shell/screenPostmatch.js:200` | ${Math.max(0, Math.round(reportSlot.getBoundingClientRect().top - top - b))}px |
| `client/src/ui/shell/screenPostmatch.js:209` | s hits landed and deaths in the result shown (the first Debrief |
| `client/src/ui/shell/screenPostmatch.js:224` | , sub: |
| `client/src/ui/shell/screenPostmatch.js:369` | s sound (streaks): the audio plays the reel |
| `client/src/ui/shell/screenPostmatch.js:429` | s click (detail 0) counts only after a fresh keydown on the button; a pointer |
| `client/src/ui/shell/screenPostmatch.js:477` | Leave room |
| `client/src/ui/shell/screenPostmatch.js:477` | Main menu |
| `client/src/ui/shell/screenPostmatch.js:510` | div.sh-post__src${ln.held ? '.is-held' : ''} |
| `client/src/ui/shell/screenPostmatch.js:511` | ${ln.label} ×${ln.count} |
| `client/src/ui/shell/screenPostmatch.js:512` | Sign in to keep |
| `client/src/ui/shell/screenPostmatch.js:518` | Level ${info.level} · ${formatXp(info.into)} / ${formatXp(info.need)} XP |
| `client/src/ui/shell/screenPostmatch.js:518` | Level ${info.level} · Max level |
| `client/src/ui/shell/screenPostmatch.js:520` | Next: ${next.label} in ${formatXp(next.xp)} XP |
| `client/src/ui/shell/screenPostmatch.js:520` | Every unlock is yours |
| `client/src/ui/shell/screenPostmatch.js:536` | Supply drop: ${supplyName} |
| `client/src/ui/shell/screenPostmatch.js:536` | Supply drop: collection complete |
| `client/src/ui/shell/screenPostmatch.js:537` | ${m.weapon.toUpperCase()} ${['', 'Bronze', 'Silver', 'Gold'][m.tier]} |
| `client/src/ui/shell/screenPostmatch.js:538` | Mastery: ${masteryText} |
| `client/src/ui/shell/screenPostmatch.js:559` | s one "unlock" at the rest (main |
| `client/src/ui/shell/screenPostmatch.js:567` | +${formatXp(s.total)} XP |
| `client/src/ui/shell/screenPostmatch.js:634` | button, a |
| `client/src/ui/shell/screenPostmatch.js:666` | s tabs: Left / Right, PageUp / PageDown (a pad |
| `client/src/ui/shell/screenPostmatch.js:678` | s buttons is that button |
| `client/src/ui/shell/screenPostmatch.js:680` | ) && e.target instanceof Element && !!e.target.closest( |
| `client/src/ui/shell/screenPostmatch.js:758` | s tab ( |
| `client/src/ui/shell/settingsModel.js:1` | a gentle flow |
| `client/src/ui/shell/settingsModel.js:27` | ${Math.round(n * 100)}% |
| `client/src/ui/shell/settingsModel.js:28` | ${Math.round(n)} px |
| `client/src/ui/shell/settingsModel.js:39` | Plus and dot |
| `client/src/ui/shell/settingsModel.js:39` | , x: |
| `client/src/ui/shell/settingsModel.js:39` | , circle: |
| `client/src/ui/shell/settingsModel.js:39` | , circledot: |
| `client/src/ui/shell/settingsModel.js:39` | , chevron: |
| `client/src/ui/shell/settingsModel.js:39` | , brackets: |
| `client/src/ui/shell/settingsModel.js:41` | settingsModel: a crosshair style has no tile |
| `client/src/ui/shell/settingsModel.js:53` | Match start |
| `client/src/ui/shell/settingsModel.js:62` | curve: 'log' |
| `client/src/ui/shell/settingsModel.js:67` | s own step, the value that is kept (the crosshair |
| `client/src/ui/shell/settingsModel.js:79` | Frame rate cap |
| `client/src/ui/shell/settingsModel.js:79` | 60 FPS |
| `client/src/ui/shell/settingsModel.js:79` | 30 FPS |
| `client/src/ui/shell/settingsModel.js:80` | Field of view |
| `client/src/ui/shell/settingsModel.js:81` | Master volume |
| `client/src/ui/shell/settingsModel.js:86` | Mute all sound |
| `client/src/ui/shell/settingsModel.js:87` | Team voice |
| `client/src/ui/shell/settingsModel.js:88` | Open microphone |
| `client/src/ui/shell/settingsModel.js:89` | Fullscreen when a match starts (bind Fullscreen in Controls to toggle it) |
| `client/src/ui/shell/settingsModel.js:90` | Sound check |
| `client/src/ui/shell/settingsModel.js:91` | Mouse sensitivity |
| `client/src/ui/shell/settingsModel.js:92` | Aim sensitivity |
| `client/src/ui/shell/settingsModel.js:93` | Invert vertical look |
| `client/src/ui/shell/settingsModel.js:94` | Aim feel |
| `client/src/ui/shell/settingsModel.js:95` | Touch sensitivity |
| `client/src/ui/shell/settingsModel.js:96` | Touch button opacity |
| `client/src/ui/shell/settingsModel.js:97` | Touch button size |
| `client/src/ui/shell/settingsModel.js:98` | Gamepad sensitivity |
| `client/src/ui/shell/settingsModel.js:104` | Dynamic gap |
| `client/src/ui/shell/settingsModel.js:107` | Outline opacity |
| `client/src/ui/shell/settingsModel.js:108` | Centre dot |
| `client/src/ui/shell/settingsModel.js:109` | Dot size |
| `client/src/ui/shell/settingsModel.js:110` | Hit marker colour |
| `client/src/ui/shell/settingsModel.js:111` | Crosshair code |
| `client/src/ui/shell/settingsModel.js:112` | HUD size |
| `client/src/ui/shell/settingsModel.js:113` | Show FPS |
| `client/src/ui/shell/settingsModel.js:114` | Show ping |
| `client/src/ui/shell/settingsModel.js:116` | Scope surround |
| `client/src/ui/shell/settingsModel.js:117` | Enemy highlight |
| `client/src/ui/shell/settingsModel.js:118` | Highlight colour |
| `client/src/ui/shell/settingsModel.js:129` | Mouse & Aim |
| `client/src/ui/shell/settingsModel.js:144` | Quality and field of view. |
| `client/src/ui/shell/settingsModel.js:144` | Quality, field of view and fullscreen on match start. |
| `client/src/ui/shell/settingsModel.js:145` | Volume, mute, team voice and sound check. |
| `client/src/ui/shell/settingsModel.js:147` | Mouse sensitivity, aim sensitivity |
| `client/src/ui/shell/settingsModel.js:148` | , touch and gamepad controls. |
| `client/src/ui/shell/settingsModel.js:149` | and touch controls. |
| `client/src/ui/shell/settingsModel.js:150` | and gamepad sensitivity. |
| `client/src/ui/shell/settingsModel.js:151` | and aim feel. |
| `client/src/ui/shell/settingsModel.js:153` | Rebind keys and choose which actions to hold or toggle. |
| `client/src/ui/shell/settingsModel.js:154` | Preview styles, adjust colours or import a crosshair code. |
| `client/src/ui/shell/settingsModel.js:155` | HUD size, FPS, ping, killcam and scope surround. |
| `client/src/ui/shell/settingsModel.js:156` | Enemy highlight strength and colour. |
| `client/src/ui/shell/settingsModel.js:198` | ) ? `Custom ${v}` : |
| `client/src/ui/shell/settingsModel.js:199` | ${name}. ${SETTING_NOTES[key]} |
| `client/src/ui/shell/settingsModel.js:204` | Hold: sprint while the key is down. Double-tap for tactical. |
| `client/src/ui/shell/settingsModel.js:264` | s own terms (a percent row |
| `client/src/ui/shell/settingsModel.js:311` | Hold or toggle |
| `client/src/ui/shell/settingsModel.js:315` | s label and note default to the action |
| `client/src/ui/shell/settingsModel.js:330` | The mouse turns the view. It cannot be rebound. |
| `client/src/ui/shell/settingsModel.js:339` | Sniper scope only. |
| `client/src/ui/shell/settingsModel.js:340` | Sniper scope only. |
| `client/src/ui/shell/settingsModel.js:352` | Esc always pauses. It cannot be rebound. |
| `client/src/ui/shell/settingsModel.js:359` | ${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'} |
| `client/src/ui/shell/settingsModel.js:392` | , fixed: b.keys?.[0] \|\| |
| `client/src/ui/shell/settingsModel.js:423` | s cap text: the input layer |
| `client/src/ui/shell/settingsModel.js:425` | Wheel ▲ |
| `client/src/ui/shell/settingsModel.js:426` | Wheel ▼ |
| `client/src/ui/shell/settingsModel.js:431` | s fixed button for each action (CONTRACT 7.8 |
| `client/src/ui/shell/settingsModel.js:435` | Left stick |
| `client/src/ui/shell/settingsModel.js:435` | Left stick |
| `client/src/ui/shell/settingsModel.js:435` | Left stick |
| `client/src/ui/shell/settingsModel.js:435` | Left stick |
| `client/src/ui/shell/settingsModel.js:435` | Right stick |
| `client/src/ui/shell/settingsModel.js:436` | , ads: |
| `client/src/ui/shell/settingsModel.js:436` | , jump: |
| `client/src/ui/shell/settingsModel.js:436` | , crouch: |
| `client/src/ui/shell/settingsModel.js:436` | , reload: |
| `client/src/ui/shell/settingsModel.js:436` | , swap: |
| `client/src/ui/shell/settingsModel.js:436` | , sprint: |
| `client/src/ui/shell/settingsModel.js:436` | , melee: |
| `client/src/ui/shell/settingsModel.js:437` | , leanRight: |
| `client/src/ui/shell/settingsModel.js:437` | , lethal: |
| `client/src/ui/shell/settingsModel.js:437` | , tactical: |
| `client/src/ui/shell/settingsModel.js:437` | , ping: |
| `client/src/ui/shell/settingsModel.js:437` | , pause: |
| `client/src/ui/shell/settingsModel.js:437` | , scoreboard: |
| `client/src/ui/shell/settingsModel.js:437` | , spectateNext: |
| `client/src/ui/shell/sounds.js:5` | s, never a finger |
| `client/src/ui/shell/sounds.js:6` | s (EV.UI_SOUND). A press plays its sound once, read after the control |
| `client/src/ui/shell/sounds.js:13` | button, [role="option"], .bl-toggle, .bl-slider |
| `client/src/ui/shell/sounds.js:14` | [data-sound], button, [role="option"] |
| `client/src/ui/shell/toasts.js:38` | div.bl-toast.sh-toast${k === 'info' ? '' : |
| `client/src/ui/shell/unlockReveal.js:3` | Camo · +1 more |
| `client/src/ui/shell/unlockReveal.js:12` | Couldn't equip. Try again. |
| `client/src/ui/shell/unlockReveal.js:31` | Player card |
| `client/src/ui/shell/unlockReveal.js:47` | daily done |
| `client/src/ui/shell/unlockReveal.js:48` | ), else a challenge ( |
| `client/src/ui/shell/unlockReveal.js:48` | , a daily before a weekly, |
| `client/src/ui/shell/unlockReveal.js:55` | Daily set complete · +${formatXp(set.xp)} XP |
| `client/src/ui/shell/unlockReveal.js:60` | ${c.period === 'weekly' ? 'Weekly' : 'Daily'} done · ${c.label} · +${formatXp(c.xp)} XP${more > 0 ? |
| `client/src/ui/shell/unlockReveal.js:60` | : ''} |
| `client/src/ui/shell/unlockReveal.js:63` | s button does: |
| `client/src/ui/shell/unlockReveal.js:63` | (camo, card, title), |
| `client/src/ui/shell/unlockReveal.js:63` | (a slot: set it up), |
| `client/src/ui/shell/unlockReveal.js:70` | Player card |
| `client/src/ui/shell/unlockReveal.js:112` | Set up |
| `client/src/ui/shell/unlockReveal.js:118` | Set up ${unlock ? unlock.name : ''} |
| `client/src/ui/shell/unlockReveal.js:118` | ${words} ${unlock ? unlock.name : ''} |
| `client/src/ui/shell/unlockReveal.js:134` | , draggable: false, decoding: |
| `client/src/ui/shell/unlockReveal.js:172` | Couldn't equip. Try again. |
| `client/src/ui/shell/unlockReveal.js:180` | +N more |
| `client/src/ui/shell/unlockReveal.js:194` | ${revealKind(unlock)}${pick.more > 0 ? |
| `client/src/ui/shell/unlockReveal.js:194` | : ''} |
| `client/src/ui/shell/updateLine.js:1` | Update available · Refresh |
| `client/src/ui/shell/updateLine.js:16` | Update available · Refresh |
| `client/src/ui/shell/v3.js:2` | [Esc] Back |
| `client/src/ui/shell/v3.js:20` | button.sh-vi${opts.quiet ? '.sh-vi--quiet' : ''}${opts.cls ? |
| `client/src/ui/shell/v3.js:20` | : ''} |
| `client/src/ui/shell/v3.js:30` | [Esc] Back |
| `client/src/ui/shell/v3.js:30` | ‹ Back |
| `client/src/ui/shell/v3.js:32` | , { text: |
| `client/src/ui/shell/v3.js:32` | }), h( |
| `client/src/ui/shell/v3.js:32` | , { |
| `client/src/ui/shell/v3.js:64` | [Enter] Select |
| `client/src/ui/shell/v3.js:66` | , { text: `[${key}]` }), h( |
| `client/src/ui/shell/v3.js:72` | span.sh-v3__bar${cls ? |
| `client/src/ui/shell/v3.js:72` | : ''} |
| `client/src/view/actions.js:73` | seconds (clamped), written into |
| `client/src/view/actions.js:199` | s inner edge is (7 cm in: a thin crescent along the edge |
| `client/src/view/actions.js:374` | s frame and the right hand |
| `client/src/view/arms.js:18` | own texel density the arms |
| `client/src/view/choreo.js:30` | s / slide |
| `client/src/view/choreo.js:40` | s cock and of the trigger |
| `client/src/view/choreo.js:192` | [t0, t1, target, ease, arcX, arcY, arcZ] |
| `client/src/view/dev/driver.js:29` | s knife is still on its way home (inside the chain |
| `client/src/view/dev/driver.js:40` | s own prediction (LOCAL_MELEE |
| `client/src/view/dev/driver.js:187` | s meet nothing and their answers are the caller |
| `client/src/view/dev/driver.js:219` | VIEWER ERROR handler for ${name}: ${err && err.message} |
| `client/src/view/dev/driver.js:347` | seconds, calling |
| `client/src/view/dev/knifeTrace.js:1` | s feel (CONTRACT 9.8): the whole first-person rig and the camera |
| `client/src/view/dev/knifeTrace.js:32` | Flat pad for the knife trace. |
| `client/src/view/dev/knifeTrace.js:42` | s own guess (meleeFeel.js) meets it, as the script |
| `client/src/view/dev/knifeTrace.js:49` | s code, as Training |
| `client/src/view/dev/knifeTrace.js:83` | s feel, kicked and nudged by the game |
| `client/src/view/dev/knifeTrace.js:139` | s 60: 30 or 40 frames a second, as this game |
| `client/src/view/dev/knifeTrace.js:169` | s goes to 0 as the rate goes up, a step |
| `client/src/view/fingerPoses.js:36` | [spread, mcp, pip, dip] |
| `client/src/view/hitStop.js:8` | s hold and quiver are knifeOld.js |
| `client/src/view/hitStop.js:43` | seconds of |
| `client/src/view/hitStop.js:65` | : a smooth rise through the slowing, a smooth fall to 0 at |
| `client/src/view/index.js:59` | s call ahead of init, once the engine is up (CONTRACT 7.3 `prepare`, coldstart): both knives |
| `client/src/view/index.js:92` | s guns made in the death |
| `client/src/view/index.js:95` | s beat the warm draw belongs to: a new beat, its cut or its end makes an older link |
| `client/src/view/index.js:130` | s own guess (LOCAL_MELEE |
| `client/src/view/index.js:133` | s (knifeOld.js: Training |
| `client/src/view/index.js:252` | s clock) are behind the sim |
| `client/src/view/index.js:260` | s own way out of a sprint, view only (the sim |
| `client/src/view/index.js:292` | s gun in its camo, built (and compiled) once; the local player |
| `client/src/view/index.js:304` | s queue; the beat |
| `client/src/view/index.js:476` | s own guess, else from the server |
| `client/src/view/index.js:713` | the knife is drawn before its choreography (knifeArc.js, knifeOld.js) is in |
| `client/src/view/index.js:1006` | s gun built during the death |
| `client/src/view/index.js:1020` | s camo: a two-shot |
| `client/src/view/index.js:1034` | s speed loader, a shotgun |
| `client/src/view/index.js:1058` | s card waits for the links (and its few frames after, the warm draw |
| `client/src/view/index.js:1068` | s answer about the swing on show: its hold, and a kill |
| `client/src/view/index.js:1086` | s alone: input routes the rebindable |
| `client/src/view/index.js:1107` | s answer (the truth) about the local player |
| `client/src/view/index.js:1110` | s (a held chain |
| `client/src/view/knifeArc.js:1` | s New first-person choreography (CONTRACT 9.8 "The knife |
| `client/src/view/knifeArc.js:25` | s, so nothing of the rig |
| `client/src/view/knifeArc.js:80` | at knots |
| `client/src/view/knifeArc.js:82` | out[(piece * CHANNELS + ch) * 6] |
| `client/src/view/knifeArc.js:164` | s frame (grip, and the model |
| `client/src/view/knifeArc.js:204` | s motion past its swingTime: its tail runs on to where the next held slash begins (the slash |
| `client/src/view/knifeArc.js:211` | toward you |
| `client/src/view/knifeArc.js:259` | s knife waits in its finish until the chain |
| `client/src/view/knifeArc.js:312` | s wind-up is shorter than the slash |
| `client/src/view/knifeArc.js:329` | s motion (V with the knife in the hands: the slash |
| `client/src/view/knifeOld.js:1` | Knife style |
| `client/src/view/knifeOld.js:8` | s finish going home, the hit-stop |
| `client/src/view/knifeOld.js:15` | s codes this file needs, copied so that it imports nothing of the view |
| `client/src/view/knifeOld.js:197` | s: the knife turns about the forearm (the hand |
| `client/src/view/knifeOld.js:286` | s own clock when the swing ends. The beat is the blow |
| `client/src/view/knifeOld.js:309` | seconds of |
| `client/src/view/knifeOld.js:342` | s quiver in the target at swing time `t` (the sim |
| `client/src/view/knifeTrail.js:30` | s path: this share of the trail |
| `client/src/view/loft.js:19` | u = v x dir |
| `client/src/view/loft.js:19` | u x v |
| `client/src/view/loft.js:61` | u x v |
| `client/src/view/mathx.js:79` | [time, v0, v1, ..., ease] |
| `client/src/view/mathx.js:111` | [time, value, ease] |
| `client/src/view/preview.js:59` | )[0]] ? id.split( |
| `client/src/view/preview.js:59` | )[0] : |
| `client/src/view/preview.js:62` | )[0] === |
| `client/src/view/preview.js:64` | )[1] \|\| |
| `client/src/view/preview.js:71` | )[1] \|\| |
| `client/src/view/preview.js:100` | ${weapon} ${script} |
| `client/src/view/recoil.js:19` | s `gunAds`, shared/aimFeel.js): Classic |
| `client/src/view/recoil.js:58` | s stiffness at the hip instead of the kick |
| `client/src/view/recoil.js:62` | s soft spring at the hip, the gun |
| `client/src/view/reloadPlans.js:57` | [t0, t1, target, ease, arcX, arcY, arcZ] |
| `client/src/view/reloadPlans.js:60` | s / slide |
| `client/src/view/reloadPlans.js:60` | s lift, of the LMG feed cover |
| `client/src/view/reloadPlans.js:108` | the track never reaches ${v} |
| `client/src/view/reloadPlans.js:114` | no row goes to ${target} |
| `client/src/view/reloadsHand.js:23` | s tip in the cylinder |
| `client/src/view/reloadsHand.js:55` | s own action - the pump |
| `client/src/view/reloadsHand.js:56` | s bolt carrier (a semi-automatic |
| `client/src/view/reloadsHand.js:89` | s close: the rack |
| `client/src/view/reloadsHand.js:137` | design seconds |
| `client/src/view/reloadsHand.js:265` | s tip (the cylinder |
| `client/src/view/reloadsHand.js:285` | s place (it swings out; its spin is no business of the hand |
| `client/src/view/sample.js:72` | s code when this frame draws it (Training |
| `client/src/view/tuning.js:6` | (metres, camera space: +X right, +Y up, -Z forward) and |
| `client/src/view/tuning.js:9` | , plus the part's own |
| `client/src/view/tuning.js:128` | s 3x, a wider one than the Longbow |
| `client/src/view/tuning.js:221` | s pad hand copied to the launcher |
| `client/src/view/weaponRig.js:3` | gun space |
| `client/src/view/weaponRig.js:105` | ${src.name \|\| 'material'}:skinned |
| `client/src/view/weaponRig.js:115` | s finish (the revolver |
| `client/src/view/weaponRig.js:149` | s own frame: a vertex goes through its node |
| `client/src/view/weaponRig.js:194` | merged:${list.map((o) => |
| `client/src/view/weaponRig.js:402` | s own (the pieces |
| `client/src/voice/voiceChat.js:191` | Voice chat is not available in this browser. |
| `client/src/voice/voiceChat.js:197` | Microphone access was refused. |
| `client/src/voice/voiceChat.js:197` | No microphone is available. |
| `client/src/voice/voiceChat.js:229` | too many speakers |
| `client/src/world/assetCodec.js:20` | m${WORLD_ASSET_FORMAT}:${mapDef.id}:${mapDef.hash >>> 0}:${surfaces.map((s) => |
| `client/src/world/assetCodec.js:23` | s version, the ray count and the map |
| `client/src/world/assetCodec.js:127` | not a world asset |
| `client/src/world/assetCodec.js:130` | world asset format ${header.format}, this build reads ${WORLD_ASSET_FORMAT} |
| `client/src/world/assetCodec.js:134` | world asset is truncated |
| `client/src/world/assetCodec.js:153` | batch ${batchKey} is not a static-world batch |
| `client/src/world/assetCodec.js:192` | expected a mesh file, got ${header.kind} |
| `client/src/world/assetCodec.js:222` | expected a light file, got ${header.kind} |
| `client/src/world/assetCodec.js:229` | s files (worldAsset.fetchWorldAsset |
| `client/src/world/assetPreload.js:6` | s memory by then (as=fetch with CORS anonymous is the request worldAsset.js |
| `client/src/world/assetPreload.js:11` | s map is the server |
| `client/src/world/assetPreload.js:15` | storage key (core/settings.js SETTINGS_KEY) and the guest token |
| `client/src/world/assetPreload.js:30` | \|\| q.has( |
| `client/src/world/assetPreload.js:30` | ) \|\| q.has( |
| `client/src/world/assetPreload.js:43` | ) \|\| {}).quality \|\| |
| `client/src/world/backdrop.js:180` | backdrop: terrain |
| `client/src/world/backdrop.js:242` | backdrop: trees |
| `client/src/world/backdrop.js:257` | backdrop: set |
| `client/src/world/backdrop.js:292` | backdrop: meshes |
| `client/src/world/backdropCards.js:29` | rgba(${Math.max(0, Math.min(255, Math.round(r)))},${Math.max(0, Math.min(255, Math.round(g)))},${Math.max(0, Math.min(255, Math.round(b)))},${a}) |
| `client/src/world/backdropCards.js:392` | backdrop: trees (canvas) |
| `client/src/world/backdropCards.js:403` | backdrop: trees (portrait copy) |
| `client/src/world/backdropCards.js:413` | backdrop: trees (${painter}) |
| `client/src/world/backdropCards.js:434` | backdrop: trees (read back) |
| `client/src/world/backdropCards.js:437` | backdrop: trees (fringe) |
| `client/src/world/backdropCards.js:449` | backdrop: trees (texture) |
| `client/src/world/backdropParts.js:15` | px nx pz nz |
| `client/src/world/backdropParts.js:99` | pz px nx py ny |
| `client/src/world/backdropParts.js:154` | ${SIDES} py |
| `client/src/world/backdropParts.js:167` | pz ny |
| `client/src/world/backdropParts.js:167` | nz ny |
| `client/src/world/backdropParts.js:169` | ${SIDES} py |
| `client/src/world/backdropParts.js:182` | pz py ny px nx |
| `client/src/world/backdropParts.js:184` | pz px nx |
| `client/src/world/backdropParts.js:206` | ${SIDES} py |
| `client/src/world/backdropParts.js:222` | px nx py ny |
| `client/src/world/backdropParts.js:223` | px nx py ny |
| `client/src/world/backdropParts.js:224` | px nx py ny |
| `client/src/world/backdropParts.js:227` | px nx py ny |
| `client/src/world/backdropParts.js:228` | px nx py ny |
| `client/src/world/backdropParts.js:232` | px nx py ny |
| `client/src/world/backdropParts.js:233` | px nx py ny |
| `client/src/world/backdropParts.js:234` | px nx py ny |
| `client/src/world/backdropParts.js:235` | px nx py ny |
| `client/src/world/backdropParts.js:236` | px nx py ny |
| `client/src/world/backdropParts.js:237` | px nx py ny |
| `client/src/world/backdropParts.js:241` | pz py ny px nx |
| `client/src/world/backdropParts.js:251` | ${SIDES} py |
| `client/src/world/backdropParts.js:253` | ${SIDES} py |
| `client/src/world/backdropParts.js:254` | ${SIDES} py |
| `client/src/world/backdropParts.js:260` | ${SIDES} py |
| `client/src/world/backdropParts.js:266` | ${SIDES} py |
| `client/src/world/backdropParts.js:272` | ${SIDES} py |
| `client/src/world/backdropParts.js:277` | px nx py ny |
| `client/src/world/backdropParts.js:293` | ${SIDES} py |
| `client/src/world/backdropParts.js:294` | ${SIDES} py |
| `client/src/world/backdropParts.js:302` | s tenements (around the photo |
| `client/src/world/backdropParts.js:324` | py pz nz |
| `client/src/world/backdropParts.js:325` | py px nx |
| `client/src/world/backdropParts.js:335` | pz py |
| `client/src/world/backdropParts.js:336` | pz py ny |
| `client/src/world/backdropParts.js:345` | pz py |
| `client/src/world/backdropParts.js:355` | ${SIDES} py |
| `client/src/world/backdropParts.js:369` | px nx py ny |
| `client/src/world/backdropParts.js:415` | py pz nz |
| `client/src/world/backdropParts.js:416` | py px nx |
| `client/src/world/backdropParts.js:426` | pz py ny |
| `client/src/world/backdropParts.js:437` | pz py ny px nx |
| `client/src/world/backdropParts.js:438` | pz py px nx |
| `client/src/world/backdropParts.js:451` | pz px nx |
| `client/src/world/backdropParts.js:454` | pz py ny |
| `client/src/world/backdropParts.js:455` | pz py px nx |
| `client/src/world/backdropParts.js:465` | ${SIDES} py |
| `client/src/world/backdropParts.js:466` | ${SIDES} py |
| `client/src/world/backdropParts.js:470` | ${SIDES} py |
| `client/src/world/backdropParts.js:509` | px nx py ny |
| `client/src/world/backdropParts.js:531` | px nx py ny |
| `client/src/world/backdropParts.js:549` | px nx py ny |
| `client/src/world/backdropParts.js:550` | px nx py ny |
| `client/src/world/decalArt.js:14` | rgba(${rgb},${alpha * 0.55}) |
| `client/src/world/decalArt.js:96` | rgba(18,16,14,${0.75 - depth * 0.12}) |
| `client/src/world/decalArt.js:116` | rgba(12,12,12,${a * 0.8}) |
| `client/src/world/decalArt.js:147` | rgba(${tone},${a * 0.6}) |
| `client/src/world/decalArt.js:181` | rgba(140,84,40,${a * 0.5}) |
| `client/src/world/decalArt.js:262` | rgba(214,194,152,${0.1 + rng() * 0.16}) |
| `client/src/world/decalArt.js:381` | ), words.slice(Math.ceil(words.length / 2)).join( |
| `client/src/world/decalArt.js:381` | )] : [words.join( |
| `client/src/world/decalArt.js:383` | 700 ${px}px ${font} |
| `client/src/world/decalArt.js:387` | 700 ${px}px ${font} |
| `client/src/world/decalAtlas.js:12` | "Barlow Condensed", "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif |
| `client/src/world/decalAtlas.js:25` | 700 48px ${FONT} |
| `client/src/world/decalAtlas.js:37` | ${style === 'spray' ? 'italic ' : ''}700 ${px}px ${FONT} |
| `client/src/world/decalAtlas.js:108` | ${style === 'spray' ? 'italic ' : ''}700 ${px}px ${FONT} |
| `client/src/world/decalAtlas.js:109` | ${style === 'spray' ? 0 : px * 0.05}px |
| `client/src/world/decalAtlas.js:124` | text:${style}:${h}:${Math.round(aspect * 20)}:${text} |
| `client/src/world/decalAtlas.js:127` | poster:${seed % 5}:${text} |
| `client/src/world/decalAtlas.js:274` | ${stage}: atlas canvas |
| `client/src/world/decalAtlas.js:279` | ${stage}: atlas buffer |
| `client/src/world/decalAtlas.js:283` | ${stage}: paint ${c.key.split(':')[0]} |
| `client/src/world/decalAtlas.js:286` | ${stage}: read back |
| `client/src/world/decalAtlas.js:290` | ${stage}: texture |
| `client/src/world/decalPhotos.js:3` | s photos (by the decal |
| `client/src/world/decalPhotos.js:35` | HTTP ${res.status} |
| `client/src/world/decalPhotos.js:39` | environment: photo decal |
| `client/src/world/decalPhotos.js:39` | ${url}: ${(err && err.message) \|\| err} |
| `client/src/world/decals.js:71` | unknown decal kind "${kind}" |
| `client/src/world/fixtures.js:82` | , segs: 8, caps: |
| `client/src/world/index.js:176` | environment: onProgress |
| `client/src/world/index.js:234` | environment: precompile |
| `client/src/world/index.js:270` | environment: kit pack |
| `client/src/world/index.js:281` | Generating materials |
| `client/src/world/index.js:294` | s own surfaces (and the backdrop |
| `client/src/world/index.js:313` | Generating materials |
| `client/src/world/index.js:319` | environment: materials.warmup |
| `client/src/world/index.js:324` | materials (started) |
| `client/src/world/index.js:325` | s collision world when it is this map |
| `client/src/world/index.js:326` | collision world |
| `client/src/world/index.js:336` | prop files |
| `client/src/world/index.js:347` | ${inst.type}\|${meta.variantTint ? def.variants[0] : inst.variant}\|${shapes > 1 ? (inst.seed >>> 0) % shapes : 0} |
| `client/src/world/index.js:353` | s model is its pack |
| `client/src/world/index.js:354` | kit packs |
| `client/src/world/index.js:359` | environment: kit pack |
| `client/src/world/index.js:359` | not in after ${options.kitWaitMs ?? KIT_WAIT_MS} ms: stand-ins |
| `client/src/world/index.js:361` | kit packs |
| `client/src/world/index.js:368` | prop models: ${u.id} |
| `client/src/world/index.js:383` | prop models (asset wait) |
| `client/src/world/index.js:388` | Building geometry |
| `client/src/world/index.js:405` | Building geometry |
| `client/src/world/index.js:411` | Baking light |
| `client/src/world/index.js:419` | Baking light |
| `client/src/world/index.js:430` | world materials |
| `client/src/world/index.js:435` | world materials: ${batch.surface} |
| `client/src/world/index.js:439` | world meshes |
| `client/src/world/index.js:456` | world meshes |
| `client/src/world/index.js:459` | Placing props |
| `client/src/world/index.js:460` | prop models |
| `client/src/world/index.js:463` | prop models |
| `client/src/world/index.js:476` | Placing props |
| `client/src/world/index.js:484` | Dressing the set |
| `client/src/world/index.js:500` | Dressing the set |
| `client/src/world/index.js:513` | cables + fixtures |
| `client/src/world/index.js:530` | Dressing the set |
| `client/src/world/index.js:537` | environment: materials.warmup |
| `client/src/world/index.js:537` | cut at ${warmCap} ms |
| `client/src/world/index.js:554` | materials (waited) |
| `client/src/world/index.js:571` | map "${mapDef.id}" draws ${budgetTriangles} triangles, over the budget of ${TRIANGLE_BUDGET} (world ${worldTriangles}, props ${placed.stats.triangles}) |
| `client/src/world/index.js:581` | environment: precompile |
| `client/src/world/index.js:623` | Dressing the set |
| `client/src/world/index.js:645` | unknown prop "${propId}" |
| `client/src/world/index.js:678` | environment: subscribe |
| `client/src/world/kits/codec.js:1` | Kit packs |
| `client/src/world/kits/codec.js:47` | kit geometry: indices must introduce vertices in order (reorder the mesh first) |
| `client/src/world/kits/codec.js:84` | ${p.id}: ${vertices} vertices (the container holds 65,535 per prop) |
| `client/src/world/kits/codec.js:140` | kit geometry: not a kit container |
| `client/src/world/kits/codec.js:141` | kit geometry: format ${view.getUint32(4, true)}, this build reads ${KIT_FORMAT} |
| `client/src/world/kits/codec.js:143` | kit geometry: header runs past the end |
| `client/src/world/kits/codec.js:150` | kit geometry: ${h.id} runs past the end |
| `client/src/world/kits/codec.js:172` | kit geometry: ${h.id} has a triangle past its last vertex |
| `client/src/world/kits/pack.js:1` | Kit packs |
| `client/src/world/kits/pack.js:25` | bad kit id "${kit}" |
| `client/src/world/kits/pack.js:27` | kit ${kit}: no file list |
| `client/src/world/kits/pack.js:37` | ${url}: HTTP ${res.status} |
| `client/src/world/kits/pack.js:56` | ${url}: HTTP ${res.status} |
| `client/src/world/kits/pack.js:98` | kit ${kit} LOD ${lod}: the file holds ${geo.kit} LOD ${geo.lod} |
| `client/src/world/lightBake.js:27` | s version: part of a world asset |
| `client/src/world/lightBake.js:293` | ${VERSION}:${args.mapHash >>> 0}:${baker.rays}:${count}:${fingerprint(samples.position, samples.normal, count)} |
| `client/src/world/materialAccess.js:52` | #define BL_WORLD |
| `client/src/world/materialAccess.js:57` | #ifdef BL_WORLD |
| `client/src/world/materialAccess.js:65` | #define BL_WORLD |
| `client/src/world/materialAccess.js:66` | #include <common> |
| `client/src/world/materialAccess.js:66` | #include <begin_vertex> |
| `client/src/world/materialAccess.js:66` | #include <common> |
| `client/src/world/materialAccess.js:66` | #include <aomap_fragment> |
| `client/src/world/materialAccess.js:68` | #include <common> |
| `client/src/world/materialAccess.js:69` | #include <begin_vertex> |
| `client/src/world/materialAccess.js:70` | #include <common> |
| `client/src/world/materialAccess.js:124` | environment: materials.getMaterial |
| `client/src/world/materialAccess.js:128` | fb:s:${id}:${o.doubleSided ? 'd' : ''} |
| `client/src/world/materialAccess.js:152` | environment: materials.getFinish |
| `client/src/world/materialAccess.js:160` | fb:f:${id}:${vertexTint ? 'vc' : o.tint}:${o.roughness ?? ''}:${baked ? 'b' : ''} |
| `client/src/world/materialAccess.js:188` | pf:${id}:${vertexTint ? 'vc' : o.tint}:${o.wear ?? ''}:${o.roughness ?? ''}:${o.sway ? 1 : 0} |
| `client/src/world/meshBuilder.js:46` | more vertices (and |
| `client/src/world/meshBuilder.js:134` | s (or a raw geometry |
| `client/src/world/preview.js:20` | meshes (CONTRACT 9.7): every kit |
| `client/src/world/preview.js:21` | kit packs |
| `client/src/world/preview.js:57` | SECTOR 7 |
| `client/src/world/preview.js:93` | PROP ${spec} ${JSON.stringify(info)} |
| `client/src/world/preview.js:122` | MAP ${id} ${JSON.stringify(env.dev.stats())} |
| `client/src/world/propFit.js:3` | decals: true |
| `client/src/world/propFit.js:138` | ${side > 0 ? '+' : '-'}${AXES[axis]} |
| `client/src/world/propFit.js:162` | ${row.off} off the face by up to ${(row.worst * 100).toFixed(1)} cm |
| `client/src/world/propFit.js:163` | ${row.miss} with nothing there |
| `client/src/world/propFit.js:164` | decal box ${bi} face ${row.face}: of ${row.samples} samples ${what.join(', ')} |
| `client/src/world/propFit.js:201` | ${outside.count} of ${outside.vertices} solid vertices lie outside the collision, up to ${(outside.worst * 100).toFixed(1)} cm (at ${at.map((v) => v.toFixed(2)) |
| `client/src/world/propHold.js:6` | here is the solid |
| `client/src/world/propHold.js:8` | there are bugs where invisible edges of objects block the bullet |
| `client/src/world/propHold.js:96` | s fault (a vehicle |
| `client/src/world/propHold.js:104` | box ${bi} holds nothing: ${fmt(b)} |
| `client/src/world/propHold.js:108` | box ${bi} stands ${(over[worst] * 100).toFixed(1)} cm past the geometry it holds, on the ${AXES[worst]} side: ${fmt(b)} |
| `client/src/world/propHold.js:117` | ${b.min.map((v) => v.toFixed(2)).join(',')} .. ${b.max.map((v) => v.toFixed(2)).join(',')} |
| `client/src/world/propPlacer.js:134` | unknown prop "${inst.type}" |
| `client/src/world/propPlacer.js:141` | ${inst.type}\|${shared ? '*' : inst.variant}\|${shape} |
| `client/src/world/propPlacer.js:163` | ${access.resolve(part.desc).uuid}\|${casts(g) && part.shadow ? 1 : 0} |
| `client/src/world/propPlacer.js:276` | props:merged:${m.material.name \|\| m.material.type} |
| `client/src/world/propRegistry.js:67` | props/${id}.js exports no build(kit, opts) |
| `client/src/world/propRegistry.js:69` | environment: props/${id}.js |
| `client/src/world/propRegistry.js:81` | s builder: its pack |
| `client/src/world/propRegistry.js:124` | environment: prop builder "${id}" |
| `client/src/world/props/ac_unit.js:38` | px nx pz nz |
| `client/src/world/props/ac_unit.js:40` | px nx pz nz |
| `client/src/world/props/ac_unit.js:80` | , segs: 8, caps: |
| `client/src/world/props/ac_unit.js:90` | , segs: 8, caps: |
| `client/src/world/props/ac_unit.js:93` | , color: kit.vary(CASE, 0.03), grain: |
| `client/src/world/props/ac_unit.js:100` | py px nx pz nz |
| `client/src/world/props/ac_unit.js:101` | px nx pz nz |
| `client/src/world/props/ac_unit.js:110` | pz py |
| `client/src/world/props/ac_unit.js:111` | pz py ny |
| `client/src/world/props/ac_unit.js:117` | px pz nx nz |
| `client/src/world/props/ac_unit.js:117` | nx pz px |
| `client/src/world/props/ac_unit.js:117` | px nz pz |
| `client/src/world/props/ac_unit.js:123` | , color: tone(), grain: |
| `client/src/world/props/ac_unit.js:127` | pz px nx py ny |
| `client/src/world/props/ac_unit.js:128` | pz py px nx |
| `client/src/world/props/ac_unit.js:142` | CU-${24 + (inst.seed % 4) * 6} |
| `client/src/world/props/ac_unit.js:143` | SER ${10000 + (inst.seed % 89999)} |
| `client/src/world/props/ammo_crate.js:30` | px nx pz nz |
| `client/src/world/props/ammo_crate.js:32` | px nx pz nz |
| `client/src/world/props/ammo_crate.js:37` | ${s > 0 ? 'pz' : 'nz'} px nx py ny |
| `client/src/world/props/ammo_crate.js:39` | py px nx pz nz |
| `client/src/world/props/ammo_crate.js:44` | pz px nx py ny |
| `client/src/world/props/ammo_crate.js:45` | pz px nx py ny |
| `client/src/world/props/ammo_crate.js:46` | pz px nx py ny |
| `client/src/world/props/ammo_crate.js:52` | nz px nx py ny |
| `client/src/world/props/ammo_crate.js:53` | nz px nx py ny |
| `client/src/world/props/ammo_crate.js:60` | ${s > 0 ? 'px' : 'nx'} py ny pz nz |
| `client/src/world/props/ammo_crate.js:73` | CTG ${inst.seed % 2 ? 'BALL' : 'LINK'}  ${[420, 600, 840, 1000][(inst.seed >>> 3) % 4]} RDS |
| `client/src/world/props/ammo_crate.js:74` | LOT KV-${1000 + ((inst.seed >>> 5) % 8999)} |
| `client/src/world/props/ammo_crate.js:76` | ${14 + (inst.seed % 9)} KG |
| `client/src/world/props/antenna.js:33` | py px nx pz nz |
| `client/src/world/props/antenna.js:34` | py px nx pz nz |
| `client/src/world/props/antenna.js:89` | py px nx pz nz |
| `client/src/world/props/awning.js:67` | nz py ny px nx |
| `client/src/world/props/awning.js:70` | nz py |
| `client/src/world/props/awning.js:74` | nz px nx |
| `client/src/world/props/awning.js:75` | px nx py ny |
| `client/src/world/props/awning.js:76` | px nx py ny |
| `client/src/world/props/awning.js:77` | px nx pz nz |
| `client/src/world/props/awning.js:78` | px nx py ny |
| `client/src/world/props/awning.js:80` | , rot: [0, Math.PI, 0], segs: 5, caps: |
| `client/src/world/props/barrel.js:49` | GRADE ${10 + (inst.seed % 4) * 10}W / ${200} L |
| `client/src/world/props/barrel.js:50` | B-${100 + (inst.seed % 900)} |
| `client/src/world/props/bench.js:52` | , rot: s < 0 ? [0, Math.PI, 0] : undefined, r2: 0.028, segs: 8, caps: |
| `client/src/world/props/bench.js:64` | py px nx pz nz ny |
| `client/src/world/props/cable_spool.js:33` | , segs: 8, color: STEEL.dark, caps: s > 0 ? |
| `client/src/world/props/cable_spool.js:34` | , segs: 6, color: 0x141414, caps: s > 0 ? |
| `client/src/world/props/cable_spool.js:41` | , segs: 5, color: kit.vary(0x6a4a36, 0.1), caps: s > 0 ? |
| `client/src/world/props/cable_spool.js:76` | DRUM ${1000 + (inst.seed % 8999)} |
| `client/src/world/props/cable_spool.js:77` | 3 X 95  ${300 + 20 * ((inst.seed >>> 4) % 20)} M |
| `client/src/world/props/cardboard_boxes.js:18` | crush(sx, sy, sz) |
| `client/src/world/props/cardboard_boxes.js:148` | KV ${1000 + ((inst.seed >>> 3) % 8999)} |
| `client/src/world/props/cardboard_boxes.js:156` | THIS SIDE UP |
| `client/src/world/props/cardboard_boxes.js:158` | KEEP DRY |
| `client/src/world/props/cardboard_boxes.js:160` | QTY 24 |
| `client/src/world/props/cargo_truck.js:9` | decals: true |
| `client/src/world/props/cargo_truck.js:49` | NORD FREIGHT |
| `client/src/world/props/cargo_truck.js:49` | KESL HAULAGE |
| `client/src/world/props/cargo_truck.js:49` | HALS CARGO |
| `client/src/world/props/cargo_truck.js:49` | ORKA LINES |
| `client/src/world/props/cargo_truck.js:103` | px nx py ny |
| `client/src/world/props/cargo_truck.js:113` | py px nx pz nz |
| `client/src/world/props/cargo_truck.js:118` | pz py |
| `client/src/world/props/cargo_truck.js:119` | pz py ny px nx |
| `client/src/world/props/cargo_truck.js:120` | pz py ny px nx |
| `client/src/world/props/cargo_truck.js:126` | py ny px nx pz nz |
| `client/src/world/props/cargo_truck.js:137` | px nx ny |
| `client/src/world/props/cargo_truck.js:159` | ${sx > 0 ? 'px' : 'nx'} ${z > 0 ? 'pz' : 'nz'} py |
| `client/src/world/props/cargo_truck.js:160` | ${sx > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/cargo_truck.js:161` | ${sx > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/cargo_truck.js:177` | , caps: sx > 0 ? |
| `client/src/world/props/cargo_truck.js:190` | nz py ny |
| `client/src/world/props/cargo_truck.js:200` | pz ny |
| `client/src/world/props/cargo_truck.js:201` | pz py |
| `client/src/world/props/cargo_truck.js:203` | pz py ny px nx |
| `client/src/world/props/cargo_truck.js:209` | pz py ny px nx |
| `client/src/world/props/cargo_truck.js:212` | pz px nx |
| `client/src/world/props/cargo_truck.js:215` | pz px nx py ny |
| `client/src/world/props/cargo_truck.js:231` | , segs: 6, caps: |
| `client/src/world/props/cargo_truck.js:235` | TRANSPORT ${10 + (inst.seed % 80)} |
| `client/src/world/props/cargo_truck.js:236` | ${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)} |
| `client/src/world/props/cargo_truck.js:240` | GVW ${12 + (inst.seed % 3) * 2} T |
| `client/src/world/props/clothesline.js:33` | nx py ny pz nz |
| `client/src/world/props/clothesline.js:33` | px py ny pz nz |
| `client/src/world/props/clothesline.js:34` | py ny pz nz |
| `client/src/world/props/clothesline.js:44` | px nx pz nz py |
| `client/src/world/props/clothesline.js:94` | pz nz |
| `client/src/world/props/concrete_block.js:56` | px nx py pz nz |
| `client/src/world/props/concrete_block.js:76` | px py ny pz nz |
| `client/src/world/props/concrete_block.js:81` | , segs: 6, color: 0x4f4d48, caps: s > 0 ? |
| `client/src/world/props/concrete_block.js:109` | CB ${10 + (inst.seed % 89)} |
| `client/src/world/props/concrete_block.js:110` | 2400 KG |
| `client/src/world/props/crate_wood_l.js:32` | , 1], [ |
| `client/src/world/props/crate_wood_l.js:32` | , -1], [ |
| `client/src/world/props/crate_wood_l.js:32` | , 1], [ |
| `client/src/world/props/crate_wood_l.js:35` | ${sign > 0 ? 'p' : 'n'}${axis} |
| `client/src/world/props/crate_wood_l.js:37` | , color: sheath(), grain: |
| `client/src/world/props/crate_wood_l.js:46` | ${s > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/crate_wood_l.js:47` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/crate_wood_l.js:50` | ${s > 0 ? 'pz' : 'nz'} px nx |
| `client/src/world/props/crate_wood_l.js:51` | ${s > 0 ? 'px' : 'nx'} pz nz |
| `client/src/world/props/crate_wood_l.js:53` | py pz nz |
| `client/src/world/props/crate_wood_l.js:54` | py px nx |
| `client/src/world/props/crate_wood_l.js:56` | py px nx |
| `client/src/world/props/crate_wood_l.js:61` | ${s > 0 ? 'px' : 'nx'} pz nz |
| `client/src/world/props/crate_wood_l.js:62` | , faces: |
| `client/src/world/props/crate_wood_l.js:69` | THIS SIDE UP |
| `client/src/world/props/crate_wood_l.js:72` | GR WT ${380 + (inst.seed % 240)} KG |
| `client/src/world/props/crate_wood_l.js:73` | DEPOT ${1 + (inst.seed % 9)} / LOT ${2000 + ((inst.seed >>> 5) % 7000)} |
| `client/src/world/props/crate_wood_m.js:31` | px nx pz nz py |
| `client/src/world/props/crate_wood_m.js:39` | ${s > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/crate_wood_m.js:40` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/crate_wood_m.js:47` | py px nx pz nz |
| `client/src/world/props/crate_wood_m.js:49` | py px nx pz nz |
| `client/src/world/props/crate_wood_m.js:53` | px nx pz nz py |
| `client/src/world/props/crate_wood_m.js:61` | ${s > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/crate_wood_m.js:62` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/crate_wood_m.js:64` | ${s > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/crate_wood_m.js:65` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/crate_wood_m.js:69` | BAY ${String.fromCharCode(65 + (inst.seed % 6))}-${10 + ((inst.seed >>> 4) % 80)} |
| `client/src/world/props/crate_wood_s.js:21` | , 1], [ |
| `client/src/world/props/crate_wood_s.js:21` | , -1], [ |
| `client/src/world/props/crate_wood_s.js:21` | , 1], [ |
| `client/src/world/props/crate_wood_s.js:24` | ${sign > 0 ? 'p' : 'n'}${axis} |
| `client/src/world/props/crate_wood_s.js:26` | , color: pine(), grain: |
| `client/src/world/props/crate_wood_s.js:35` | ${s > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/crate_wood_s.js:36` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/crate_wood_s.js:41` | py pz nz |
| `client/src/world/props/crate_wood_s.js:42` | py px nx |
| `client/src/world/props/crate_wood_s.js:47` | LOT ${1000 + (inst.seed % 8999)} |
| `client/src/world/props/crate_wood_s.js:50` | ${18 + (inst.seed % 14)} KG |
| `client/src/world/props/desk.js:26` | , bevel: 0.005, faces: |
| `client/src/world/props/desk.js:27` | , bevel: 0.006, faces: |
| `client/src/world/props/desk.js:29` | , faces: |
| `client/src/world/props/desk.js:32` | , faces: |
| `client/src/world/props/desk.js:33` | , bevel: 0.006, faces: |
| `client/src/world/props/desk.js:44` | , faces: |
| `client/src/world/props/desk.js:45` | , faces: |
| `client/src/world/props/desk.js:47` | , bevel: 0.004, faces: |
| `client/src/world/props/desk.js:49` | , faces: |
| `client/src/world/props/desk.js:51` | , segs: 6, caps: |
| `client/src/world/props/desk.js:54` | px nx pz nz ny |
| `client/src/world/props/desk.js:69` | pz px nx py ny |
| `client/src/world/props/desk.js:77` | py px nx pz nz |
| `client/src/world/props/desk.js:80` | py pz |
| `client/src/world/props/desk.js:82` | py pz nx |
| `client/src/world/props/desk.js:92` | px nx pz nz |
| `client/src/world/props/desk.js:96` | py px nx pz nz |
| `client/src/world/props/dumpster.js:44` | px nx pz nz |
| `client/src/world/props/dumpster.js:57` | , color: WHITE, grain: |
| `client/src/world/props/dumpster.js:58` | , color: WHITE, grain: |
| `client/src/world/props/dumpster.js:73` | nz px nx |
| `client/src/world/props/dumpster.js:74` | pz px nx |
| `client/src/world/props/dumpster.js:79` | ${s > 0 ? 'px' : 'nx'} pz nz |
| `client/src/world/props/dumpster.js:86` | ${sx > 0 ? 'px' : 'nx'} ${sz > 0 ? 'pz' : 'nz'} |
| `client/src/world/props/dumpster.js:90` | px nx pz nz py |
| `client/src/world/props/dumpster.js:92` | nz py ny px nx |
| `client/src/world/props/dumpster.js:93` | pz py ny px nx |
| `client/src/world/props/dumpster.js:96` | ${s > 0 ? 'px' : 'nx'} py ny |
| `client/src/world/props/dumpster.js:98` | ${s > 0 ? 'px' : 'nx'} py ny pz nz |
| `client/src/world/props/dumpster.js:99` | , segs: 8, caps: s > 0 ? |
| `client/src/world/props/dumpster.js:111` | py px nx pz nz |
| `client/src/world/props/dumpster.js:115` | py pz nz px nx |
| `client/src/world/props/dumpster.js:117` | , segs: 5, caps: |
| `client/src/world/props/dumpster.js:120` | D-${100 + (inst.seed % 900)} |
| `client/src/world/props/dumpster.js:123` | KEEP LIDS CLOSED |
| `client/src/world/props/fence_chainlink.js:97` | ${spec.pattern}:${spec.pitch}:${spec.wire}:${spec.color}:${spec.size}:${spec.doubleSided ? 2 : 1}:${spec.offset ? 'o' : ''} |
| `client/src/world/props/fence_chainlink.js:163` | px nx pz nz |
| `client/src/world/props/fence_chainlink.js:166` | px nx py ny pz nz |
| `client/src/world/props/fence_chainlink.js:169` | , segs: 6, color: kit.scale(GALV, 0.86), caps: s > 0 ? |
| `client/src/world/props/fence_metal.js:42` | px nx pz nz |
| `client/src/world/props/fence_metal.js:43` | nz px nx |
| `client/src/world/props/fence_metal.js:44` | nz py ny |
| `client/src/world/props/fence_metal.js:46` | px nx py pz nz |
| `client/src/world/props/fence_metal.js:48` | py px nx pz nz |
| `client/src/world/props/fence_metal.js:51` | NO ENTRY |
| `client/src/world/props/fence_metal.js:52` | SITE ${1 + (inst.seed % 8)}  AUTHORISED ACCESS ONLY |
| `client/src/world/props/fence_metal.js:53` | H ${100 + (inst.seed % 899)} |
| `client/src/world/props/flag_pole.js:26` | px nx py pz nz |
| `client/src/world/props/forklift.js:36` | px nx pz nz py |
| `client/src/world/props/forklift.js:37` | ${s > 0 ? 'nx' : 'px'} nz py |
| `client/src/world/props/forklift.js:39` | nz px nx |
| `client/src/world/props/forklift.js:45` | pz nz py ny |
| `client/src/world/props/forklift.js:51` | nz py ny px nx |
| `client/src/world/props/forklift.js:52` | nz pz px nx py |
| `client/src/world/props/forklift.js:53` | nz pz py ny |
| `client/src/world/props/forklift.js:54` | nz px nx |
| `client/src/world/props/forklift.js:57` | nz px nx py |
| `client/src/world/props/forklift.js:62` | px nx pz nz |
| `client/src/world/props/forklift.js:66` | px nx pz nz py |
| `client/src/world/props/forklift.js:67` | pz py px nx |
| `client/src/world/props/forklift.js:76` | py ny |
| `client/src/world/props/forklift.js:79` | py px nx pz nz |
| `client/src/world/props/forklift.js:82` | py ny px nx pz nz |
| `client/src/world/props/forklift.js:84` | px nx pz nz py |
| `client/src/world/props/forklift.js:88` | px nx pz nz py |
| `client/src/world/props/forklift.js:89` | px nx py pz nz |
| `client/src/world/props/forklift.js:107` | py px nx pz nz |
| `client/src/world/props/forklift.js:110` | pz px nx py ny |
| `client/src/world/props/forklift.js:115` | , segs: 9, caps: |
| `client/src/world/props/forklift.js:124` | , segs: 6, caps: |
| `client/src/world/props/forklift.js:125` | , segs: 6, caps: |
| `client/src/world/props/forklift.js:127` | py ny pz nz |
| `client/src/world/props/forklift.js:144` | FL-${String(1 + (inst.seed % 24)).padStart(2, '0')} |
| `client/src/world/props/forklift.js:147` | 2500 KG |
| `client/src/world/props/fountain.js:89` | px pz nz py |
| `client/src/world/props/gantry_crane.js:41` | py px nx |
| `client/src/world/props/gantry_crane.js:45` | px nx pz nz py |
| `client/src/world/props/gantry_crane.js:53` | , color: kit.scale(YEL, 0.46), grain: |
| `client/src/world/props/gantry_crane.js:55` | pz ${s > 0 ? 'nx' : 'px'} |
| `client/src/world/props/gantry_crane.js:68` | px nx |
| `client/src/world/props/gantry_crane.js:70` | px nx py ny |
| `client/src/world/props/gantry_crane.js:74` | px nx py ny |
| `client/src/world/props/gantry_crane.js:76` | px nx pz nz ny |
| `client/src/world/props/gantry_crane.js:86` | nx pz nz |
| `client/src/world/props/gantry_crane.js:87` | nx py |
| `client/src/world/props/gantry_crane.js:96` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:103` | py px nx pz nz |
| `client/src/world/props/gantry_crane.js:104` | ny px nx pz nz |
| `client/src/world/props/gantry_crane.js:105` | ${sz > 0 ? 'pz' : 'nz'} px nx |
| `client/src/world/props/gantry_crane.js:106` | py pz nz |
| `client/src/world/props/gantry_crane.js:108` | px nx py pz nz |
| `client/src/world/props/gantry_crane.js:110` | px nx py ny |
| `client/src/world/props/gantry_crane.js:115` | py ny pz px nx |
| `client/src/world/props/gantry_crane.js:116` | pz nz py |
| `client/src/world/props/gantry_crane.js:118` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:119` | px nx ny |
| `client/src/world/props/gantry_crane.js:121` | py ny pz nz |
| `client/src/world/props/gantry_crane.js:125` | py ny nz |
| `client/src/world/props/gantry_crane.js:141` | px nx pz nz py |
| `client/src/world/props/gantry_crane.js:145` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:146` | py px nx pz nz ny |
| `client/src/world/props/gantry_crane.js:153` | py ny nz px nx |
| `client/src/world/props/gantry_crane.js:154` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:155` | py ny pz nz |
| `client/src/world/props/gantry_crane.js:162` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:170` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:172` | px nx py ny |
| `client/src/world/props/gantry_crane.js:175` | px nx pz nz ny |
| `client/src/world/props/gantry_crane.js:176` | px nx |
| `client/src/world/props/gantry_crane.js:186` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:187` | px py ny pz nz |
| `client/src/world/props/gantry_crane.js:191` | px nx |
| `client/src/world/props/gantry_crane.js:192` | pz nz nx |
| `client/src/world/props/gantry_crane.js:194` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:197` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:209` | px py ny pz nz |
| `client/src/world/props/gantry_crane.js:212` | px nx pz nz |
| `client/src/world/props/gantry_crane.js:221` | RMG ${String(1 + (inst.seed % 8)).padStart(2, '0')} |
| `client/src/world/props/gantry_crane.js:224` | SWL 40 T |
| `client/src/world/props/gantry_crane.js:239` | KEEP CLEAR OF RAILS |
| `client/src/world/props/generator.js:37` | px nx py ${s > 0 ? 'pz' : 'nz'} |
| `client/src/world/props/generator.js:43` | px py |
| `client/src/world/props/generator.js:43` | nx py |
| `client/src/world/props/generator.js:47` | px nx py pz nz |
| `client/src/world/props/generator.js:49` | px nx pz nz py |
| `client/src/world/props/generator.js:50` | px nx pz nz py |
| `client/src/world/props/generator.js:64` | , segs: 8, caps: |
| `client/src/world/props/generator.js:81` | , segs: 8, caps: |
| `client/src/world/props/generator.js:85` | pz py |
| `client/src/world/props/generator.js:87` | , segs: 8, caps: |
| `client/src/world/props/generator.js:94` | , segs: 6, caps: |
| `client/src/world/props/generator.js:101` | py px nx pz nz |
| `client/src/world/props/generator.js:102` | py px nx |
| `client/src/world/props/generator.js:115` | GEN ${String.fromCharCode(65 + (inst.seed % 4))}${10 + ((inst.seed >>> 3) % 80)} |
| `client/src/world/props/generator.js:119` | 60 KVA  400 V  50 HZ |
| `client/src/world/props/generator.js:120` | DIESEL ONLY |
| `client/src/world/props/generator.js:124` | DANGER  LIVE TERMINALS |
| `client/src/world/props/hesco.js:56` | pz nz py ny |
| `client/src/world/props/hesco.js:68` | py px nx |
| `client/src/world/props/hesco.js:74` | px nx py ny |
| `client/src/world/props/hesco.js:88` | px nx pz nz |
| `client/src/world/props/hesco.js:97` | GABION U${1 + (inst.seed % 9)}  FILL TO WIRE |
| `client/src/world/props/jersey_barrier.js:35` | , crease: 28, color: tone(), caps: i === 0 ? |
| `client/src/world/props/jersey_barrier.js:35` | : i === 2 ? |
| `client/src/world/props/jersey_barrier.js:38` | px nx pz nz |
| `client/src/world/props/jersey_barrier.js:50` | py pz nz |
| `client/src/world/props/jersey_barrier.js:51` | py pz nz |
| `client/src/world/props/jersey_barrier.js:55` | K-${100 + (inst.seed % 900)} |
| `client/src/world/props/lib/container.js:84` | ${sx > 0 ? 'px' : 'nx'} ${sz > 0 ? 'pz' : 'nz'} |
| `client/src/world/props/lib/container.js:85` | ${sz > 0 ? 'nz' : 'pz'} |
| `client/src/world/props/lib/container.js:90` | : ` ${y > 1 ? |
| `client/src/world/props/lib/container.js:91` | ${out} ${y > 1 ? 'py' : 'ny'}${inward}${jamb} |
| `client/src/world/props/lib/container.js:100` | ${sz > 0 ? 'pz' : 'nz'} py |
| `client/src/world/props/lib/container.js:101` | ${sz > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/lib/container.js:109` | nx py |
| `client/src/world/props/lib/container.js:110` | nx py ny |
| `client/src/world/props/lib/container.js:115` | px nx py |
| `client/src/world/props/lib/container.js:116` | px nx py ny |
| `client/src/world/props/lib/container.js:125` | , color: 0xe6e6e6, grain: |
| `client/src/world/props/lib/container.js:134` | $1 $2 |
| `client/src/world/props/lib/container.js:177` | px py ny pz nz |
| `client/src/world/props/lib/container.js:179` | px py ny |
| `client/src/world/props/lib/container.js:184` | px pz nz ${y > 1 ? 'ny' : 'py'} |
| `client/src/world/props/lib/container.js:185` | px pz nz |
| `client/src/world/props/lib/container.js:188` | px py ny |
| `client/src/world/props/lib/container.js:189` | px pz nz py |
| `client/src/world/props/lib/container.js:191` | px py ny ${s > 0 ? 'nz' : 'pz'} |
| `client/src/world/props/lib/container.js:198` | MAX GR ${30 + (inst.seed % 3)} 480 KG |
| `client/src/world/props/lib/container.js:199` | TARE ${2 + (inst.seed % 2)} ${200 + (inst.seed % 7) * 10} KG |
| `client/src/world/props/lib/container.js:200` | CU CAP 33.2 CBM |
| `client/src/world/props/lib/container.js:216` | py px |
| `client/src/world/props/lib/container.js:224` | , color: 0x7a7a7a, grain: |
| `client/src/world/props/lib/container.js:230` | ${s > 0 ? 'pz' : 'nz'} px nx py ny |
| `client/src/world/props/lib/container.js:233` | KEEP DOORS SECURED |
| `client/src/world/props/lib/machine.js:37` | pz px nx py ny |
| `client/src/world/props/lib/machine.js:62` | pz py ny |
| `client/src/world/props/lib/machine.js:63` | pz ny py |
| `client/src/world/props/lib/machine.js:64` | pz px nx |
| `client/src/world/props/lib/machine.js:82` | , segs: o.segs ?? 5, caps: |
| `client/src/world/props/lib/machine.js:98` | , segs: 5, caps: |
| `client/src/world/props/lib/machine.js:111` | , segs: 6, caps: |
| `client/src/world/props/lib/machine.js:116` | everything generated after this |
| `client/src/world/props/lib/machine.js:132` | fn(x, y, z, nx, ny, nz, rgb) |
| `client/src/world/props/lib/shade.js:85` | ${Math.round(px * 400)},${Math.round(py * 400)},${Math.round(pz * 400)},${Math.round(nx * 3)},${Math.round(ny * 3)},${Math.round(nz * 3)},${own} |
| `client/src/world/props/lib/shapes.js:19` | px nx py ny pz nz |
| `client/src/world/props/lib/shapes.js:24` | px nx py ny pz nz |
| `client/src/world/props/lib/shapes.js:25` | ), want.includes( |
| `client/src/world/props/lib/shapes.js:25` | ), want.includes( |
| `client/src/world/props/lib/shapes.js:25` | ), want.includes( |
| `client/src/world/props/lib/shapes.js:25` | ), want.includes( |
| `client/src/world/props/lib/shapes.js:25` | ), want.includes( |
| `client/src/world/props/lib/timber.js:29` | detail: 'stacked' |
| `client/src/world/props/lib/timber.js:31` | detail: 'top' |
| `client/src/world/props/lib/timber.js:49` | px nx pz nz py |
| `client/src/world/props/lib/timber.js:49` | px nx${i === 0 ? ' nz' : ''}${i === 2 ? ' pz' : ''} |
| `client/src/world/props/lib/timber.js:58` | px nx pz nz |
| `client/src/world/props/lib/timber.js:58` | ${i === 0 ? 'nx' : i === 2 ? 'px' : 'px nx'} ${j === 0 ? 'nz' : j === 2 ? 'pz' : 'pz nz'} |
| `client/src/world/props/lib/timber.js:64` | px nx pz nz ny |
| `client/src/world/props/lib/timber.js:64` | pz nz${i === 0 ? ' nx' : ''}${i === 2 ? ' px' : ''} |
| `client/src/world/props/lib/timber.js:73` | py px nx pz nz |
| `client/src/world/props/lib/timber.js:75` | py px nx pz nz |
| `client/src/world/props/lib/timber.js:77` | px nx${i === 0 ? ' nz' : ''}${i === 4 ? ' pz' : ''} |
| `client/src/world/props/lib/townCloth.js:28` | at(u, v) |
| `client/src/world/props/lib/townMesh.js:122` | tint(p, i, n) |
| `client/src/world/props/lib/townPlants.js:14` | centre -> point |
| `client/src/world/props/lib/townPlants.js:228` | #include <begin_vertex> |
| `client/src/world/props/lib/townPlants.js:232` | #include <common> |
| `client/src/world/props/lib/townPlants.js:232` | ).replace('#include <begin_vertex>', |
| `client/src/world/props/lib/vehicle.js:152` | } along |
| `client/src/world/props/locker_row.js:38` | , bevel: 0.006, faces: |
| `client/src/world/props/locker_row.js:40` | , faces: |
| `client/src/world/props/locker_row.js:42` | , faces: |
| `client/src/world/props/locker_row.js:44` | , bevel: 0.004, faces: |
| `client/src/world/props/locker_row.js:45` | , faces: |
| `client/src/world/props/locker_row.js:48` | ${1 + (inst.seed % 4)}${String(i + 1 + 10 * ((inst.seed >>> 3) % 9)).padStart(2, '0')} |
| `client/src/world/props/locker_row.js:57` | , bevel: 0.004, faces: open ? |
| `client/src/world/props/locker_row.js:61` | , rot: [0.6, 0, 0], faces: |
| `client/src/world/props/locker_row.js:62` | , faces: |
| `client/src/world/props/locker_row.js:66` | , faces: |
| `client/src/world/props/locker_row.js:71` | , faces: |
| `client/src/world/props/locker_row.js:72` | , faces: |
| `client/src/world/props/locker_row.js:73` | , faces: |
| `client/src/world/props/locker_row.js:77` | , faces: |
| `client/src/world/props/market_stall.js:53` | py px nx nz ny |
| `client/src/world/props/market_stall.js:53` | py px nx pz ny |
| `client/src/world/props/market_stall.js:53` | py px nx |
| `client/src/world/props/market_stall.js:61` | ], [CZ1 - 0.022, |
| `client/src/world/props/market_stall.js:62` | ? plank() : dark(), grain: |
| `client/src/world/props/market_stall.js:64` | ${f} py ny |
| `client/src/world/props/market_stall.js:67` | , color: plank(), grain: |
| `client/src/world/props/market_stall.js:68` | ${s > 0 ? 'px' : 'nx'} py ny pz nz |
| `client/src/world/props/market_stall.js:101` | nz pz py |
| `client/src/world/props/market_stall.js:102` | nz pz py |
| `client/src/world/props/market_stall.js:103` | px nx py |
| `client/src/world/props/market_stall.js:120` | pz nz px nx |
| `client/src/world/props/market_stall.js:141` | pz nz px nx |
| `client/src/world/props/market_stall.js:161` | px nx pz nz |
| `client/src/world/props/market_stall.js:163` | py ny pz nz |
| `client/src/world/props/market_stall.js:166` | px nx py ny |
| `client/src/world/props/market_stall.js:167` | px nx pz nz |
| `client/src/world/props/market_stall.js:173` | px nx py ny |
| `client/src/world/props/market_stall.js:176` | pz nz py ny px nx |
| `client/src/world/props/market_stall.js:177` | pz nz py ny px nx |
| `client/src/world/props/market_stall.js:240` | px nx pz nz |
| `client/src/world/props/market_stall.js:244` | nz pz py ny px nx |
| `client/src/world/props/market_stall.js:245` | px nx pz nz |
| `client/src/world/props/market_stall.js:246` | FRUIT & SPICE |
| `client/src/world/props/market_stall.js:246` | FRESH DAILY |
| `client/src/world/props/market_stall.js:246` | DATES - FIGS - TEA |
| `client/src/world/props/market_stall.js:246` | MELON 2 A KILO |
| `client/src/world/props/mooring_bollard.js:118` | py px nx pz nz |
| `client/src/world/props/pallet.js:13` | BL 4 |
| `client/src/world/props/pallet.js:14` | BL 4 |
| `client/src/world/props/pickup.js:98` | , color: inner, grain: |
| `client/src/world/props/pickup.js:99` | py px nx |
| `client/src/world/props/pickup.js:101` | , color: inner, grain: |
| `client/src/world/props/pickup.js:103` | ${s > 0 ? 'nx' : 'px'} py pz nz |
| `client/src/world/props/pickup.js:119` | , segs: 9, caps: |
| `client/src/world/props/pickup.js:126` | pz nz |
| `client/src/world/props/pickup.js:154` | px nx py ny |
| `client/src/world/props/pickup.js:164` | pz py |
| `client/src/world/props/pickup.js:166` | pz px nx py ny |
| `client/src/world/props/pickup.js:167` | , segs: 10, caps: |
| `client/src/world/props/pickup.js:168` | , segs: 10, caps: |
| `client/src/world/props/pickup.js:170` | px nx py |
| `client/src/world/props/pickup.js:172` | pz py ny px nx |
| `client/src/world/props/pickup.js:177` | pz px nx py ny |
| `client/src/world/props/pickup.js:178` | pz py ny px nx |
| `client/src/world/props/pickup.js:180` | pz px nx py ny |
| `client/src/world/props/pickup.js:182` | px nx py |
| `client/src/world/props/pickup.js:186` | pz py ny px nx |
| `client/src/world/props/pickup.js:188` | , segs: 6, caps: |
| `client/src/world/props/pickup.js:196` | pz nz px nx |
| `client/src/world/props/pickup.js:210` | ${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)} |
| `client/src/world/props/pickup.js:214` | UNIT ${10 + (inst.seed % 80)} |
| `client/src/world/props/pipe_run.js:40` | nz px nx py ny |
| `client/src/world/props/pipe_run.js:44` | px nx ny nz |
| `client/src/world/props/pipe_run.js:49` | , rot: [Math.PI, 0, 0], segs: 5, caps: |
| `client/src/world/props/pipe_run.js:54` | , segs: 8, caps: |
| `client/src/world/props/pipe_run.js:65` | py ny nz px nx |
| `client/src/world/props/pipe_run.js:66` | , rot: [Math.PI, 0, 0], segs: 6, caps: |
| `client/src/world/props/pipe_run.js:67` | , rot: [Math.PI, 0, 0], segs: 4, caps: |
| `client/src/world/props/pipe_run.js:73` | , rot: [Math.PI, 0, 0], segs: 5, caps: |
| `client/src/world/props/pipe_run.js:83` | CHW RETURN |
| `client/src/world/props/pipe_run.js:85` | FIRE MAIN  ${4 + (inst.seed % 3) * 2} BAR |
| `client/src/world/props/power_pole.js:80` | nz px nx py ny |
| `client/src/world/props/power_pole.js:81` | P ${100 + (inst.seed % 899)} |
| `client/src/world/props/power_pole.js:94` | py pz nz ${s > 0 ? 'px' : 'nx'} |
| `client/src/world/props/power_pole.js:117` | py ${sx ? 'pz nz' : 'px nx'} |
| `client/src/world/props/power_pole.js:131` | px py pz nz |
| `client/src/world/props/power_pole.js:136` | px py ny pz nz |
| `client/src/world/props/power_pole.js:137` | T ${100 + ((inst.seed >>> 4) % 899)} |
| `client/src/world/props/railing.js:27` | pz nz py |
| `client/src/world/props/railing.js:29` | py px nx pz nz |
| `client/src/world/props/rubble_pile.js:166` | brick${rng.int(0, 2)} |
| `client/src/world/props/rubble_pile.js:217` | brick${i % 3} |
| `client/src/world/props/sack_pile.js:18` | px nx pz nz py |
| `client/src/world/props/sack_pile.js:62` | MILL ${3 + (inst.seed % 6)}  50 KG |
| `client/src/world/props/sandbag_wall.js:19` | px nx pz nz py |
| `client/src/world/props/sedan.js:115` | px nx py ny |
| `client/src/world/props/sedan.js:132` | pz py ny px nx |
| `client/src/world/props/sedan.js:135` | pz py |
| `client/src/world/props/sedan.js:141` | px nx py ny |
| `client/src/world/props/sedan.js:146` | pz py ny px nx |
| `client/src/world/props/sedan.js:149` | pz px nx py ny |
| `client/src/world/props/sedan.js:154` | , segs: 6, caps: |
| `client/src/world/props/sedan.js:161` | py ny pz nz |
| `client/src/world/props/sedan.js:174` | ${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)} |
| `client/src/world/props/shelf_rack.js:34` | px nx ${sz > 0 ? 'pz' : 'nz'} ${sz > 0 ? 'nz' : 'pz'} |
| `client/src/world/props/shelf_rack.js:35` | py ${sx > 0 ? 'nx' : 'px'} ${sz > 0 ? 'pz' : 'nz'} |
| `client/src/world/props/shelf_rack.js:40` | px nx py ny |
| `client/src/world/props/shelf_rack.js:45` | px nx |
| `client/src/world/props/shelf_rack.js:54` | ${sz > 0 ? 'pz' : 'nz'} py ny |
| `client/src/world/props/shelf_rack.js:55` | ${sz > 0 ? 'pz' : 'nz'} |
| `client/src/world/props/shelf_rack.js:63` | px nx pz nz py |
| `client/src/world/props/shelf_rack.js:64` | pz nz |
| `client/src/world/props/shelf_rack.js:64` | pz nz ${dx > 0 ? 'px' : 'nx'} |
| `client/src/world/props/shelf_rack.js:68` | ) : at[0] > size[3] ? |
| `client/src/world/props/shelf_rack.js:78` | px nx pz nz py |
| `client/src/world/props/shelf_rack.js:93` | px nx pz nz py |
| `client/src/world/props/shelf_rack.js:104` | px nx pz nz py |
| `client/src/world/props/shelf_rack.js:127` | ${String.fromCharCode(65 + (inst.seed % 6))}${1 + ((inst.seed >>> 3) % 8)}-0${1 + ((inst.seed >>> 6) % 6)} |
| `client/src/world/props/shelf_rack.js:130` | MAX 1000 KG PER LEVEL |
| `client/src/world/props/sign_board.js:23` | ).trim() \|\| |
| `client/src/world/props/sign_board.js:31` | ).length - words.slice(i).join( |
| `client/src/world/props/sign_board.js:37` | ), words.slice(best).join( |
| `client/src/world/props/sign_board.js:48` | nz px nx py ny |
| `client/src/world/props/sign_board.js:55` | , segs: 5, color: 0x8b9093, caps: |
| `client/src/world/props/sign_board.js:60` | pz px nx py ny |
| `client/src/world/props/sign_board.js:61` | pz px nx py ny |
| `client/src/world/props/sign_board.js:67` | py px nx pz nz |
| `client/src/world/props/sign_board.js:89` | ZONE ${1 + (inst.seed % 9)}  /  REF ${1000 + ((inst.seed >>> 4) % 8999)} |
| `client/src/world/props/street_light.js:33` | px nx py pz nz |
| `client/src/world/props/street_light.js:35` | py px nx pz nz |
| `client/src/world/props/street_light.js:41` | pz px nx py ny |
| `client/src/world/props/street_light.js:44` | 400 V |
| `client/src/world/props/street_light.js:47` | nz px nx py ny |
| `client/src/world/props/street_light.js:48` | ${10 + (inst.seed % 89)} |
| `client/src/world/props/street_light.js:69` | , segs: 6, color: STEEL.dark, caps: |
| `client/src/world/props/table.js:34` | py px nx pz nz ny |
| `client/src/world/props/table.js:34` | py px nx pz nz |
| `client/src/world/props/table.js:45` | px nx pz nz |
| `client/src/world/props/table.js:51` | pz nz ny |
| `client/src/world/props/table.js:52` | px nx ny |
| `client/src/world/props/table.js:55` | px nx py ny |
| `client/src/world/props/table.js:57` | pz nz py ny |
| `client/src/world/props/table.js:68` | py px nx pz nz |
| `client/src/world/props/table.js:71` | WORK ORDER |
| `client/src/world/props/table.js:76` | py px nx pz nz |
| `client/src/world/props/toolkit.js:40` | s own centre, sway: weight or (x, y, z) => weight, grain: |
| `client/src/world/props/toolkit.js:44` | px nx py ny pz nz |
| `client/src/world/props/toolkit.js:49` | (default): (a, b) = (x, y);  axis |
| `client/src/world/props/toolkit.js:49` | : (a, b) = (-z, y);  axis |
| `client/src/world/props/toolkit.js:68` | export function* prepare() |
| `client/src/world/props/toolkit.js:112` | PROP <id> source= tris= fit= |
| `client/src/world/props/toolkit.js:212` | ${key}\|${o.tinted ? 't' : ''}${o.sway ? 's' : ''}${o.shadow === false ? 'n' : ''}${o.doubleSided ? 'd' : ''} |
| `client/src/world/props/toolkit.js:345` | finish:${id}:${fixed ? o.tint : 'vc'}:${o.wear ?? ''}:${o.roughness ?? ''} |
| `client/src/world/props/toolkit.js:375` | s girders, a tree |
| `client/src/world/props/tyre_stack.js:39` | SCRAP ${10 + (inst.seed % 80)} |
| `client/src/world/props/water_tank.js:28` | px nx pz nz |
| `client/src/world/props/water_tank.js:29` | py px nx pz nz |
| `client/src/world/props/water_tank.js:33` | pz nz ny px nx |
| `client/src/world/props/water_tank.js:34` | px nx ny |
| `client/src/world/props/water_tank.js:38` | pz nz py ny |
| `client/src/world/props/water_tank.js:39` | px nx py ny |
| `client/src/world/props/water_tank.js:66` | py pz px nx |
| `client/src/world/props/water_tank.js:85` | px pz nz py ny |
| `client/src/world/props/water_tank.js:97` | py px nx pz nz |
| `client/src/world/props/water_tank.js:98` | py px nx pz nz |
| `client/src/world/props/water_tank.js:104` | NON-POTABLE WATER |
| `client/src/world/props/water_tank.js:105` | T-${1 + (inst.seed % 9)}  ${5000} L |
| `client/src/world/props/water_tank.js:106` | T-${1 + (inst.seed % 9)} |
| `client/src/world/staticWorld.js:137` | ${axis}${sign > 0 ? '+' : '-'}${Math.round(c * 1000)} |
| `client/src/world/staticWorld.js:165` | ${stage}: cells |
| `client/src/world/staticWorld.js:308` | ${stage}: stitch lines |
| `client/src/world/staticWorld.js:323` | ${stage}: quads |
| `client/src/world/staticWorld.js:472` | ${stage}: bevels |
| `client/src/world/staticWorld.js:504` | s foot on the floor), a cap in that face |
| `client/src/world/staticWorld.js:665` | s plane (a block |
| `client/src/world/water.js:158` | #include <begin_vertex> |
| `client/src/world/water.js:158` | #include <normal_fragment_maps> |
| `client/src/world/water.js:158` | #include <roughnessmap_fragment> |
| `client/src/world/water.js:161` | #include <common> |
| `client/src/world/water.js:162` | #include <begin_vertex> |
| `client/src/world/water.js:164` | #include <common> |
| `client/src/world/water.js:165` | #include <roughnessmap_fragment> |
| `client/src/world/water.js:166` | #include <normal_fragment_maps> |
| `client/src/world/worldAsset.js:1` | World assets |
| `client/src/world/worldAsset.js:44` | the mesher could not load: ${(err && err.message) \|\| err} |
| `client/src/world/worldAsset.js:49` | s mesh: the mesher, then the ramps and rounds into its batches. buildMap |
| `client/src/world/worldAsset.js:70` | s bake lifts closed ceilings toward (createBaker |
| `client/src/world/worldAsset.js:105` | ) === |
| `client/src/world/worldAsset.js:113` | ${url}: HTTP ${res.status} |

## Appendix E. Build output census (measured `dist/`)

| bytes | file |
|---:|---|
| 8014420 | `dist/art/flyover/railyard.mp4` |
| 7741889 | `dist/art/flyover/drydock.mp4` |
| 938412 | `dist/assets/world-sandhaven-mesh-8e9ab45b78.gzbin` |
| 670884 | `dist/assets/cordon-color0-CrLwm2zC.webp` |
| 657759 | `dist/assets/three-BLSPK-o1.js` |
| 650550 | `dist/assets/world-railyard-mesh-2531af61ca.gzbin` |
| 616312 | `dist/assets/world-drydock-mesh-3d84204ee4.gzbin` |
| 558086 | `dist/assets/bluestone-color0-DHh6ztsm.webp` |
| 504280 | `dist/models/soldier/soldier.bin` |
| 476492 | `dist/assets/bluestone-geo0-BXobbfhO.gzbin` |
| 474931 | `dist/assets/cordon-geo0-Bj5UFvbZ.gzbin` |
| 473695 | `dist/music/final.ogg` |
| 449609 | `dist/models/soldier/lod0-color.jpg` |
| 445222 | `dist/assets/world-bluestone-mesh-0ffb287d5b.gzbin` |
| 440716 | `dist/assets/city_asphalt-1024-albedo-B7kJYe--.webp` |
| 418405 | `dist/assets/world-cordon-mesh-d4ee2a9b8c.gzbin` |
| 406332 | `dist/assets/cordon-normal0-D_9ZBfqE.webp` |
| 405216 | `dist/music/defeat.ogg` |
| 392196 | `dist/assets/bluestone-normal0-b3YYTJdu.webp` |
| 389539 | `dist/music/menu.ogg` |
| 381674 | `dist/assets/world-sandhaven-light24-8bfb3c8f3e.gzbin` |
| 369756 | `dist/assets/world-sandhaven-light12-b26aa67295.gzbin` |
| 368510 | `dist/assets/world-sandhaven-light16-b9226d4c05.gzbin` |
| 350228 | `dist/assets/granite_block-1024-albedo-CRDfJR9U.webp` |
| 344086 | `dist/music/lift.ogg` |
| 343129 | `dist/assets/world-sandhaven-light8-31a47fd659.gzbin` |
| 327496 | `dist/assets/city_brick-1024-albedo-Cu_3Ukty.webp` |
| 317541 | `dist/assets/world-B7tDthr_.js` |
| 316816 | `dist/assets/quarry_ground-1024-albedo-Cldw7ic8.webp` |
| 316216 | `dist/assets/quarry_gravel-1024-albedo-Bi2U2wrd.webp` |
| 287143 | `dist/models/soldier/soldier.bin.gz` |
| 286334 | `dist/assets/city_pavement-1024-albedo-BLq8ZdxL.webp` |
| 276112 | `dist/assets/world-railyard-light24-e893bd61ba.gzbin` |
| 269334 | `dist/assets/granite-1024-albedo-CRNkJLYx.webp` |
| 265219 | `dist/assets/world-foundry-mesh-0aae31780a.gzbin` |
| 263568 | `dist/music/calm.ogg` |
| 258612 | `dist/assets/world-railyard-light16-4e56d197b0.gzbin` |
| 257939 | `dist/assets/world-railyard-light12-9ccbd21ed4.gzbin` |
| 249595 | `dist/assets/cordon-geo1-CTILCu8F.gzbin` |
| 249274 | `dist/models/soldier/lod0-normal.jpg` |
| 243269 | `dist/assets/bluestone-geo1-DAOpURp3.gzbin` |
| 234860 | `dist/assets/cordon-color1-BsFVOGyc.webp` |
| 228029 | `dist/assets/world-railyard-light8-a989fcef68.gzbin` |
| 227630 | `dist/assets/world-drydock-light24-d2c81d9b95.gzbin` |
| 225200 | `dist/models/soldier/soldier.bin.br` |
| 219899 | `dist/assets/world-drydock-light16-575dbbaa9e.gzbin` |
| 219337 | `dist/assets/world-drydock-light12-249d1e9f0f.gzbin` |
| 208698 | `dist/assets/world-beacon-mesh-b5c70d13ed.gzbin` |
| 204382 | `dist/assets/world-drydock-light8-fe09fba9bd.gzbin` |
| 200908 | `dist/assets/world-bluestone-light24-fe17bca13d.gzbin` |
| 197104 | `dist/assets/bluestone-color1-DenCC8RK.webp` |
| 195308 | `dist/assets/world-bluestone-light12-80cbc3666b.gzbin` |
| 193892 | `dist/audio/bed-desert-1.mp3` |
| 193892 | `dist/audio/bed-harbour-1.mp3` |
| 193892 | `dist/audio/bed-range-1.mp3` |
| 193892 | `dist/audio/bed-room-1.mp3` |
| 193892 | `dist/audio/bed-wind-1.mp3` |
| 191852 | `dist/assets/world-bluestone-light16-a1812b0de0.gzbin` |
| 191401 | `dist/assets/shell-4AbeGUPQ.css` |
| 186042 | `dist/assets/three-BLSPK-o1.js.gz` |
| 183761 | `dist/assets/shared-DimjXA-c.js` |
| 179408 | `dist/assets/world-bluestone-light8-ad5c6ac199.gzbin` |
| 163021 | `dist/assets/weapon-models-krqb-x4T.js` |
| 161382 | `dist/art/defeat.webp` |
| 157658 | `dist/assets/materials-BxW-hs4X.js` |
| 157314 | `dist/assets/three-BLSPK-o1.js.br` |
| 156831 | `dist/assets/world-cordon-light24-3d2092a950.gzbin` |
| 149362 | `dist/assets/world-cordon-light12-fd0cfea817.gzbin` |
| 149338 | `dist/assets/world-cordon-light16-e1bbd5c917.gzbin` |
| 147200 | `dist/art/lobby.webp` |
| 140588 | `dist/keyart.webp` |
| 135724 | `dist/assets/steel_plate-1024-albedo-CAE75d3z.webp` |
| 134447 | `dist/assets/world-cordon-light8-59c7dba92c.gzbin` |
| 133364 | `dist/keyart/sandhaven.webp` |
| 132227 | `dist/assets/entities-BtuncHUD.js` |
| 124973 | `dist/models/soldier/lod1-color.jpg` |
| 124130 | `dist/keyart/bluestone.webp` |
| 122568 | `dist/assets/audio-DOAkuGVD.js` |
| 119885 | `dist/audio/bed-desert-1.webm` |
| 119521 | `dist/audio/bed-wind-1.webm` |
| 117403 | `dist/audio/bed-range-1.webm` |
| 117180 | `dist/assets/cordon-normal1-Bzy1PB1I.webp` |
| 116527 | `dist/audio/bed-harbour-1.webm` |
| 113481 | `dist/audio/bed-room-1.webm` |
| 112948 | `dist/assets/world-B7tDthr_.js.gz` |
| 110126 | `dist/assets/genWorker-L7Biy665.js` |
| 107756 | `dist/keyart/beacon.webp` |
| 107691 | `dist/assets/shell-BiKrkz_X.js` |
| 106666 | `dist/art/victory.webp` |
| 104436 | `dist/assets/bluestone-normal1-DwacLzqZ.webp` |
| 102700 | `dist/assets/cordon-orm0-xdqusjVW.webp` |
| 99444 | `dist/audio/LICENSES.md` |
| 99444 | `dist/licenses/sounds.txt` |
| 99356 | `dist/assets/city_asphalt-512-albedo-9KuF_Bng.webp` |
| 98168 | `dist/keyart/foundry.webp` |
| 97844 | `dist/audio/emit-fire-1.mp3` |
| 95822 | `dist/assets/city_concrete-1024-albedo-We7Oidp6.webp` |
| 94565 | `dist/assets/world-B7tDthr_.js.br` |
| 94198 | `dist/assets/view-D-aTzMGq.js` |
| 92467 | `dist/og-image.jpg` |
| 90244 | `dist/keyart/testrange.webp` |
| 90104 | `dist/assets/archivo-latin-wdth-wght-normal-DY7AcnAa.woff2` |
| 90037 | `dist/assets/world-testrange-mesh-54c4aca796.gzbin` |
| 87800 | `dist/assets/hud-CO61bu3r.js` |
| 87448 | `dist/assets/city_brick-512-albedo-9sqMFRok.webp` |
| 86240 | `dist/assets/archivo-latin-ext-wdth-wght-normal-7khWdh9v.woff2` |
| 85206 | `dist/assets/quarry_gravel-512-albedo-B6iDbKO4.webp` |
| 85198 | `dist/art/loadout.webp` |
| 84944 | `dist/assets/granite_block-512-albedo-fMD2K0Av.webp` |
| 84934 | `dist/keyart/drydock.webp` |
| 84738 | `dist/assets/bluestone-orm0-cn7CzykA.webp` |
| 84154 | `dist/assets/render-DkJ8RG9L.js` |
| 83958 | `dist/art/menu.webp` |
| 81876 | `dist/assets/world-foundry-light24-aef446ab4d.gzbin` |
| 79853 | `dist/assets/game-CoGBAJp5.js` |
| 78114 | `dist/assets/world-foundry-light12-5b059f77f8.gzbin` |
| 78004 | `dist/assets/world-foundry-light16-e9903e745c.gzbin` |
| 77406 | `dist/keyart/railyard.webp` |
| 77037 | `dist/models/soldier/lod1-normal.jpg` |
| 76906 | `dist/assets/city_brick-1024-normal-B46cW94f.webp` |
| 76755 | `dist/assets/fx-85uwmxTL.js` |
| 76558 | `dist/keyart/cordon.webp` |
| 74834 | `dist/assets/stone-512-Bsadp8OB.jpg` |
| 73796 | `dist/audio/emit-generator-1.mp3` |
| 73064 | `dist/assets/hud-DXx-oM3I.css` |
| 72896 | `dist/assets/steel_corrugated-1024-albedo-DsFu5fco.webp` |
| 72740 | `dist/assets/quarry_gravel-1024-normal-CtOM86d8.webp` |
| 71820 | `dist/assets/granular-512-DdyqiMQn.jpg` |
| 71373 | `dist/assets/world-foundry-light8-627ef57240.gzbin` |
| 69186 | `dist/assets/world-graveyard-mesh-6ec3603f33.gzbin` |
| 67391 | `dist/assets/shared-DimjXA-c.js.gz` |
| 66603 | `dist/assets/world-beacon-light24-10c66a21ba.gzbin` |
| 64308 | `dist/assets/granite-512-albedo-EX0oH6oc.webp` |
| 63936 | `dist/assets/quarry_ground-512-albedo-CD96pXfS.webp` |
| 63464 | `dist/audio/emit-fire-1.webm` |
| 63340 | `dist/assets/world-beacon-light12-facf7ec13e.gzbin` |
| 63276 | `dist/assets/world-beacon-light16-53e7aa75bb.gzbin` |
| 62612 | `dist/audio/sting-defeat-1.mp3` |
| 62250 | `dist/assets/main-WsFDRBDx.js` |
| 61988 | `dist/audio/emit-ac-1.mp3` |
| 59460 | `dist/assets/city_pavement-512-albedo-BWIVQZ4u.webp` |
| 58772 | `dist/audio/sting-victory-1.mp3` |
| 57907 | `dist/assets/world-beacon-light8-7f853e7a8f.gzbin` |
| 57060 | `dist/assets/materials-BxW-hs4X.js.gz` |
| 57055 | `dist/assets/shared-DimjXA-c.js.br` |
| 56802 | `dist/assets/city_asphalt-1024-normal-CWe_1Wzo.webp` |
| 55997 | `dist/audio/tinnitus-1.webm` |
| 53458 | `dist/assets/granite-1024-normal-C8u3hwG0.webp` |
| 53099 | `dist/assets/weapon-models-krqb-x4T.js.gz` |
| 53096 | `dist/assets/metal-512-BSu9ZHbn.jpg` |
| 52706 | `dist/assets/city_pavement-1024-normal-CNur7iK_.webp` |
| 50508 | `dist/assets/quarry_ground-1024-normal-HqK494O5.webp` |
| 48618 | `dist/assets/entities-BtuncHUD.js.gz` |
| 48504 | `dist/assets/materials-BxW-hs4X.js.br` |
| 48118 | `dist/audio/emit-generator-1.webm` |
| 47832 | `dist/music/victory.ogg` |
| 45468 | `dist/assets/weapon-models-krqb-x4T.js.br` |
| 44231 | `dist/audio/sting-victory-1.webm` |
| 42867 | `dist/assets/entities-BtuncHUD.js.br` |
| 42769 | `dist/audio/sting-defeat-1.webm` |
| 42548 | `dist/audio/tinnitus-1.mp3` |
| 42534 | `dist/audio/emit-ac-1.webm` |
| 42302 | `dist/assets/sandhaven-BHds7-lE.js` |
| 40461 | `dist/assets/shell-BiKrkz_X.js.gz` |
| 40112 | `dist/assets/genWorker-L7Biy665.js.gz` |
| 39572 | `dist/audio/sting-start-1.mp3` |
| 38147 | `dist/assets/audio-DOAkuGVD.js.gz` |
| 37140 | `dist/assets/world-testrange-light24-2c713c389b.gzbin` |
| 36783 | `dist/assets/world-testrange-light16-f1941de0ff.gzbin` |
| 36781 | `dist/assets/stone-256-CuZvWDiP.jpg` |
| 36602 | `dist/assets/world-testrange-light12-4632371108.gzbin` |
| 35807 | `dist/assets/view-D-aTzMGq.js.gz` |
| 35670 | `dist/assets/shell-BiKrkz_X.js.br` |
| 35468 | `dist/assets/granular-256-BwAMoRri.jpg` |
| 34597 | `dist/assets/world-testrange-light8-666b64feaa.gzbin` |
| 34464 | `dist/assets/archivo-vietnamese-wdth-wght-normal-rJmnGBSt.woff2` |
| 33979 | `dist/assets/genWorker-L7Biy665.js.br` |
| 33524 | `dist/assets/hud-CO61bu3r.js.gz` |
| 33009 | `dist/assets/drydock-C8sKcjYb.js` |
| 32787 | `dist/assets/components-HKp8t1H7.css` |
| 32744 | `dist/assets/steel_plate-512-albedo-DqrWxgYk.webp` |
| 32639 | `dist/assets/game-CoGBAJp5.js.gz` |
| 32533 | `dist/assets/audio-DOAkuGVD.js.br` |
| 31402 | `dist/assets/view-D-aTzMGq.js.br` |
| 31252 | `dist/assets/fx-85uwmxTL.js.gz` |
| 31250 | `dist/assets/render-DkJ8RG9L.js.gz` |
| 30627 | `dist/assets/killcam-DmNXjFR6.js` |
| 30164 | `dist/audio/frag-far-2.mp3` |
| 29948 | `dist/audio/amb-gust-1.mp3` |
| 29701 | `dist/assets/hud-CO61bu3r.js.br` |
| 29070 | `dist/assets/panelControls-m1ks0kIC.js` |
| 28815 | `dist/assets/panelSettings-CBzMSQ5w.js` |
| 28635 | `dist/assets/game-CoGBAJp5.js.br` |
| 27945 | `dist/assets/render-DkJ8RG9L.js.br` |
| 27929 | `dist/audio/sting-start-1.webm` |
| 27860 | `dist/audio/frag-far-1.mp3` |
| 27358 | `dist/keyart/graveyard.webp` |
| 27260 | `dist/assets/cordon-orm1-CcQFiqjm.webp` |
| 26968 | `dist/assets/fx-85uwmxTL.js.br` |
| 26944 | `dist/index.html` |
| 26590 | `dist/assets/shell-4AbeGUPQ.css.gz` |
| 26301 | `dist/assets/metal-256-BRiKkwmg.jpg` |
| 26215 | `dist/assets/world-graveyard-light24-9f618197b4.gzbin` |
| 25485 | `dist/assets/railyard-CY_YJbDJ.js` |
| 25154 | `dist/assets/world-graveyard-light16-91b319448d.gzbin` |
| 24496 | `dist/assets/world-graveyard-light12-c034900b7e.gzbin` |
| 24404 | `dist/audio/amb-gust-2.mp3` |
| 24404 | `dist/audio/amb-gust-3.mp3` |
| 23905 | `dist/assets/main-WsFDRBDx.js.gz` |
| 23444 | `dist/audio/ui-levelup-1.mp3` |
| 22581 | `dist/assets/world-graveyard-light8-6efefd2b0a.gzbin` |
| 22444 | `dist/assets/barlow-condensed-latin-700-normal-v1xN8_Wq.woff2` |
| 22110 | `dist/assets/shell-4AbeGUPQ.css.br` |
| 22079 | `dist/audio/frag-far-2.webm` |
| 21638 | `dist/assets/decal-photo_streaks-1-CpgT9lDg.webp` |
| 21536 | `dist/assets/main-WsFDRBDx.js.br` |
| 21468 | `dist/assets/decal-photo_streaks-0-DRuNd2Rl.webp` |
| 21386 | `dist/assets/cordon-C2uBHLIn.js` |
| 21332 | `dist/audio/frag-1.mp3` |
| 21332 | `dist/audio/smoke-1.mp3` |
| 20948 | `dist/audio/voice-streak20-1.mp3` |
| 20914 | `dist/assets/city_brick-512-normal-BV_FxyIk.webp` |
| 20782 | `dist/assets/bluestone-orm1-BMHvvYXg.webp` |
| 20545 | `dist/audio/frag-far-1.webm` |
| 20180 | `dist/audio/sting-medal-2.mp3` |
| 20180 | `dist/audio/voice-one-minute-1.mp3` |
| 20036 | `dist/audio/amb-buoy-2.mp3` |
| 18860 | `dist/audio/amb-buoy-1.mp3` |
| 18740 | `dist/audio/sting-medal-1.mp3` |
| 18465 | `dist/audio/amb-gust-1.webm` |
| 18278 | `dist/assets/beacon-CKirXAsC.js` |
| 18260 | `dist/audio/frag-2.mp3` |
| 18020 | `dist/audio/amb-buoy-3.mp3` |
| 17848 | `dist/licenses/sounds.txt.gz` |
| 17627 | `dist/audio/smoke-1.webm` |
| 17453 | `dist/audio/ui-levelup-1.webm` |
| 17300 | `dist/audio/sting-death-1.mp3` |
| 17119 | `dist/audio/amb-buoy-2.webm` |
| 17108 | `dist/audio/voice-streak7-1.mp3` |
| 16652 | `dist/audio/amb-buoy-3.webm` |
| 16570 | `dist/audio/amb-buoy-1.webm` |
| 16532 | `dist/audio/voice-tied-1.mp3` |
| 16340 | `dist/audio/voice-streak5-1.mp3` |
| 16264 | `dist/assets/bluestone-BRJPJnts.js` |
| 16148 | `dist/audio/voice-streak15-1.mp3` |
| 15941 | `dist/audio/frag-1.webm` |
| 15860 | `dist/audio/sting-death-2.mp3` |
| 15662 | `dist/assets/decal-photo_patch-0-DJovaQ3B.webp` |
| 15530 | `dist/assets/city_concrete-512-albedo-CqkThh7B.webp` |
| 15520 | `dist/audio/amb-gust-3.webm` |
| 15443 | `dist/audio/amb-gust-2.webm` |
| 15416 | `dist/assets/decal-photo_streaks-2-BFUZcfnQ.webp` |
| 15284 | `dist/audio/sting-draw-1.mp3` |
| 15284 | `dist/audio/sting-draw-2.mp3` |
| 15284 | `dist/audio/sting-draw-3.mp3` |
| 15187 | `dist/audio/voice-streak20-1.webm` |
| 14828 | `dist/audio/amb-dog-2.mp3` |
| 14660 | `dist/audio/medal-longshot-1.mp3` |
| 14554 | `dist/assets/granite-512-normal-DDcHKaAZ.webp` |
| 14492 | `dist/audio/amb-flap-1.mp3` |
| 14492 | `dist/audio/amb-flap-2.mp3` |
| 14492 | `dist/audio/amb-flap-3.mp3` |
| 14374 | `dist/assets/model-BNB-iOnM.js` |
| 14315 | `dist/licenses/sounds.txt.br` |
| 14228 | `dist/audio/voice-streak10-1.mp3` |
| 14216 | `dist/audio/frag-2.webm` |
| 14132 | `dist/audio/sting-medal-big-1.mp3` |
| 14132 | `dist/audio/sting-medal-big-2.mp3` |
| 14132 | `dist/audio/sting-medal-big-3.mp3` |
| 14073 | `dist/assets/zombies-CqhbD-fP.js` |
| 13844 | `dist/audio/dist-longbow-2.mp3` |
| 13844 | `dist/audio/dist-longbow-4.mp3` |
| 13744 | `dist/audio/sting-draw-1.webm` |
| 13609 | `dist/assets/sandhaven-BHds7-lE.js.gz` |
| 13597 | `dist/audio/voice-one-minute-1.webm` |
| 13489 | `dist/licenses/polyhaven-cordon-CC0.txt` |
| 13460 | `dist/audio/dist-longbow-1.mp3` |
| 13460 | `dist/audio/dist-longbow-3.mp3` |
| 13268 | `dist/audio/voice-streak6-1.mp3` |
| 12837 | `dist/assets/panelProfile-DjIus0Wf.js` |
| 12630 | `dist/assets/killcam-DmNXjFR6.js.gz` |
| 12544 | `dist/assets/steel_plate-1024-orm-CWbJXMzL.webp` |
| 12500 | `dist/audio/dist-meridian-2.mp3` |
| 12429 | `dist/assets/matchReport-BXAfYfv5.css` |
| 12428 | `dist/assets/quarry_gravel-512-normal-Rr-myLL4.webp` |
| 12404 | `dist/audio/shot-longbow-1.mp3` |
| 12404 | `dist/audio/shot-longbow-2.mp3` |
| 12404 | `dist/audio/shot-longbow-3.mp3` |
| 12312 | `dist/assets/staticWorld-BC4z0K5l.js` |
| 12308 | `dist/audio/dist-meridian-4.mp3` |
| 12280 | `dist/assets/foundry-DbfYMfDB.js` |
| 12153 | `dist/licenses/polyhaven-bluestone-CC0.txt` |
| 12140 | `dist/audio/amb-dog-1.mp3` |
| 12140 | `dist/audio/amb-dog-3.mp3` |
| 12140 | `dist/audio/amb-gull-2.mp3` |
| 11835 | `dist/audio/voice-streak5-1.webm` |
| 11828 | `dist/audio/sting-sweep-1.mp3` |
| 11828 | `dist/audio/sting-sweep-2.mp3` |
| 11828 | `dist/audio/sting-sweep-3.mp3` |
| 11828 | `dist/audio/sting-sweep-enemy-1.mp3` |
| 11828 | `dist/audio/sting-sweep-enemy-2.mp3` |
| 11828 | `dist/audio/sting-sweep-enemy-3.mp3` |
| 11804 | `dist/audio/amb-creak-1.mp3` |
| 11804 | `dist/audio/amb-creak-2.mp3` |
| 11804 | `dist/audio/amb-creak-3.mp3` |
| 11732 | `dist/audio/dist-meridian-1.mp3` |
| 11732 | `dist/audio/dist-meridian-3.mp3` |
| 11732 | `dist/audio/dist-warden-4.mp3` |
| 11654 | `dist/assets/sandhaven-BHds7-lE.js.br` |
| 11625 | `dist/audio/voice-streak7-1.webm` |
| 11540 | `dist/audio/dist-warden-2.mp3` |
| 11523 | `dist/assets/killcam-DmNXjFR6.js.br` |
| 11494 | `dist/audio/sting-draw-2.webm` |
| 11452 | `dist/assets/decal-photo_streak-0-0fbNbhPK.webp` |
| 11353 | `dist/assets/drydock-C8sKcjYb.js.gz` |
| 11230 | `dist/assets/steel_corrugated-512-albedo-C1JmxhH1.webp` |
| 11220 | `dist/audio/voice-tied-1.webm` |
| 11185 | `dist/assets/offline-j1fA0PUA.js` |
| 11167 | `dist/models/soldier/lod0-orm.jpg` |
| 11156 | `dist/assets/city_brick-1024-orm-ywIx-RoC.webp` |
| 11135 | `dist/assets/panelSettings-CBzMSQ5w.js.gz` |
| 11106 | `dist/audio/sting-medal-1.webm` |
| 10999 | `dist/audio/voice-streak15-1.webm` |
| 10982 | `dist/audio/sting-medal-2.webm` |
| 10964 | `dist/audio/dist-kr7-2.mp3` |
| 10964 | `dist/audio/dist-warden-1.mp3` |
| 10964 | `dist/audio/dist-warden-3.mp3` |
| 10945 | `dist/assets/sheetWorker-1w6imV0I.js` |
| 10629 | `dist/assets/panelControls-m1ks0kIC.js.gz` |
| 10628 | `dist/audio/amb-gull-3.mp3` |
| 10580 | `dist/audio/dist-kr7-1.mp3` |
| 10580 | `dist/audio/dist-kr7-3.mp3` |
| 10510 | `dist/assets/glyphs-q9LrCXaf.js` |
| 10460 | `dist/audio/amb-halyard-1.mp3` |
| 10460 | `dist/audio/amb-halyard-2.mp3` |
| 10460 | `dist/audio/amb-halyard-3.mp3` |
| 10388 | `dist/audio/dist-kr7-4.mp3` |
| 10356 | `dist/assets/matchReport-BMbIIRPy.js` |
| 10349 | `dist/audio/dist-longbow-4.webm` |
| 10302 | `dist/audio/dist-longbow-2.webm` |
| 10259 | `dist/assets/hud-DXx-oM3I.css.gz` |
| 10100 | `dist/audio/sting-death-3.mp3` |
| 10079 | `dist/audio/dist-longbow-3.webm` |
| 10057 | `dist/audio/voice-streak10-1.webm` |
| 10044 | `dist/audio/amb-flap-3.webm` |
| 10033 | `dist/icon-512.png` |
| 10011 | `dist/audio/dist-longbow-1.webm` |
| 10004 | `dist/audio/hit-kill-1.mp3` |
| 9932 | `dist/audio/amb-dog-2.webm` |
| 9908 | `dist/assets/panelSettings-CBzMSQ5w.js.br` |
| 9834 | `dist/assets/drydock-C8sKcjYb.js.br` |
| 9830 | `dist/audio/amb-flap-2.webm` |
| 9793 | `dist/audio/amb-flap-1.webm` |
| 9677 | `dist/assets/panelControls-m1ks0kIC.js.br` |
| 9620 | `dist/audio/dist-judge-4.mp3` |
| 9620 | `dist/audio/dist-mantis-1.mp3` |
| 9428 | `dist/audio/dist-judge-2.mp3` |
| 9428 | `dist/audio/flash-1.mp3` |
| 9428 | `dist/audio/flash-2.mp3` |
| 9284 | `dist/audio/amb-gull-1.mp3` |
| 9236 | `dist/audio/amb-creak-2.webm` |
| 9236 | `dist/audio/dist-judge-1.mp3` |
| 9236 | `dist/audio/sting-medal-3.mp3` |
| 9120 | `dist/audio/sting-sweep-2.webm` |
| 9118 | `dist/assets/hud-DXx-oM3I.css.br` |
| 9067 | `dist/audio/amb-gull-2.webm` |
| 9044 | `dist/audio/dist-judge-3.mp3` |
| 9010 | `dist/audio/voice-streak6-1.webm` |
| 8986 | `dist/audio/amb-gull-3.webm` |
| 8953 | `dist/audio/dist-warden-4.webm` |
| 8948 | `dist/audio/amb-crow-3.mp3` |
| 8882 | `dist/assets/knifeArc-BNfpPnOU.js` |
| 8823 | `dist/assets/railyard-CY_YJbDJ.js.gz` |
| 8716 | `dist/audio/dist-meridian-3.webm` |
| 8707 | `dist/audio/sting-death-1.webm` |
| 8705 | `dist/audio/dist-warden-2.webm` |
| 8660 | `dist/audio/dist-hammer-1.mp3` |
| 8660 | `dist/audio/dist-hammer-3.mp3` |
| 8660 | `dist/audio/shot-hammer-3.mp3` |
| 8660 | `dist/audio/shot-meridian-3.mp3` |
| 8653 | `dist/audio/sting-sweep-1.webm` |
| 8626 | `dist/audio/dist-meridian-2.webm` |
| 8612 | `dist/audio/amb-crow-1.mp3` |
| 8612 | `dist/audio/amb-crow-2.mp3` |
| 8486 | `dist/art/arsenal/longbow.webp` |
| 8445 | `dist/audio/amb-halyard-3.webm` |
| 8423 | `dist/audio/dist-warden-1.webm` |
| 8391 | `dist/audio/sting-draw-3.webm` |
| 8372 | `dist/audio/shot-cinder-3.mp3` |
| 8372 | `dist/audio/shot-hammer-1.mp3` |
| 8372 | `dist/audio/shot-meridian-1.mp3` |
| 8355 | `dist/audio/medal-longshot-1.webm` |
| 8295 | `dist/audio/dist-warden-3.webm` |
| 8276 | `dist/audio/dist-mantis-4.mp3` |
| 8276 | `dist/audio/slide-1.mp3` |
| 8276 | `dist/audio/slide-2.mp3` |
| 8220 | `dist/licenses/textures-CC0.txt` |
| 8205 | `dist/audio/dist-meridian-1.webm` |
| 8191 | `dist/audio/amb-dog-1.webm` |
| 8084 | `dist/audio/shot-cinder-1.mp3` |
| 8084 | `dist/audio/shot-hammer-2.mp3` |
| 8084 | `dist/audio/shot-meridian-2.mp3` |
| 8022 | `dist/audio/sting-sweep-3.webm` |
| 8006 | `dist/assets/city_asphalt-1024-orm-BWiqxBKj.webp` |
| 7975 | `dist/audio/amb-dog-3.webm` |
| 7940 | `dist/audio/streak-7-1.mp3` |
| 7919 | `dist/assets/killcam-B-5DkJFY.css` |
| 7892 | `dist/audio/body-fall-1.mp3` |
| 7892 | `dist/audio/body-fall-2.mp3` |
| 7872 | `dist/audio/sting-death-2.webm` |
| 7872 | `dist/audio/sting-medal-big-3.webm` |
| 7860 | `dist/audio/amb-creak-1.webm` |
| 7796 | `dist/audio/shot-cinder-2.mp3` |
| 7738 | `dist/audio/shot-longbow-2.webm` |
| 7727 | `dist/assets/net-Bl8QDn-x.js` |
| 7708 | `dist/audio/dist-kr7-2.webm` |
| 7708 | `dist/audio/dist-kr7-3.webm` |
| 7703 | `dist/assets/railyard-CY_YJbDJ.js.br` |
| 7700 | `dist/audio/dist-bulwark-2.mp3` |
| 7700 | `dist/audio/dist-mantis-3.mp3` |
| 7700 | `dist/audio/medal-longshot-2.mp3` |
| 7700 | `dist/audio/streak-7-2.mp3` |
| 7694 | `dist/audio/shot-longbow-3.webm` |
| 7691 | `dist/audio/dist-meridian-4.webm` |
| 7666 | `dist/assets/cordon-C2uBHLIn.js.gz` |
| 7601 | `dist/audio/shot-longbow-1.webm` |
| 7576 | `dist/audio/amb-creak-3.webm` |
| 7508 | `dist/audio/dist-bulwark-1.mp3` |
| 7508 | `dist/audio/dist-bulwark-4.mp3` |
| 7508 | `dist/audio/dist-cinder-1.mp3` |
| 7508 | `dist/audio/dist-cinder-2.mp3` |
| 7508 | `dist/audio/dist-cinder-3.mp3` |
| 7508 | `dist/audio/dist-kr7-4.webm` |
| 7508 | `dist/audio/ui-confirm-2.mp3` |
| 7488 | `dist/audio/dist-kr7-1.webm` |
| 7461 | `dist/audio/amb-halyard-2.webm` |
| 7411 | `dist/audio/hit-kill-1.webm` |
| 7346 | `dist/assets/testrange-BfJ3OySD.js` |
| 7327 | `dist/audio/sting-medal-big-1.webm` |
| 7316 | `dist/audio/dist-bulwark-3.mp3` |
| 7316 | `dist/audio/dist-cinder-4.mp3` |
| 7302 | `dist/art/arsenal/warden.webp` |
| 7288 | `dist/audio/sting-medal-big-2.webm` |
| 7220 | `dist/audio/medal-first-blood-2.mp3` |
| 7220 | `dist/audio/shot-judge-1.mp3` |
| 7220 | `dist/audio/shot-judge-2.mp3` |
| 7220 | `dist/audio/shot-judge-3.mp3` |
| 7220 | `dist/audio/sting-announce-good-1.mp3` |
| 7220 | `dist/audio/sting-announce-good-2.mp3` |
| 7220 | `dist/audio/sting-announce-good-3.mp3` |
| 7220 | `dist/audio/streak-5-1.mp3` |
| 7040 | `dist/audio/flash-2.webm` |
| 6974 | `dist/audio/flash-1.webm` |
| 6961 | `dist/audio/amb-halyard-1.webm` |
| 6932 | `dist/audio/breath-1.mp3` |
| 6932 | `dist/audio/breath-2.mp3` |
| 6932 | `dist/audio/breath-3.mp3` |
| 6932 | `dist/audio/breath-4.mp3` |
| 6932 | `dist/audio/dist-mantis-2.mp3` |
| 6932 | `dist/audio/dist-vesper-1.mp3` |
| 6932 | `dist/audio/dist-vesper-2.mp3` |
| 6932 | `dist/audio/dist-vesper-3.mp3` |
| 6892 | `dist/audio/amb-gull-1.webm` |
| 6778 | `dist/art/arsenal/bulwark.webp` |
| 6740 | `dist/audio/dist-vesper-4.mp3` |
| 6740 | `dist/audio/streak-5-3.mp3` |
| 6729 | `dist/audio/dist-judge-4.webm` |
| 6716 | `dist/art/arsenal/kr7.webp` |
| 6659 | `dist/assets/cordon-C2uBHLIn.js.br` |
| 6659 | `dist/audio/dist-hammer-3.webm` |
| 6647 | `dist/audio/sting-sweep-enemy-2.webm` |
| 6644 | `dist/audio/shot-warden-3.mp3` |
| 6644 | `dist/audio/sting-announce-bad-1.mp3` |
| 6644 | `dist/audio/sting-announce-bad-2.mp3` |
| 6644 | `dist/audio/sting-announce-bad-3.mp3` |
| 6644 | `dist/audio/ui-confirm-4.mp3` |
| 6612 | `dist/audio/bolt-cycle-2.webm` |
| 6584 | `dist/audio/dist-judge-2.webm` |
| 6582 | `dist/audio/dist-judge-1.webm` |
| 6548 | `dist/audio/bolt-cycle-1.mp3` |
| 6548 | `dist/audio/bolt-cycle-2.mp3` |
| 6518 | `dist/assets/killcam-D100yquw.js` |
| 6509 | `dist/assets/progressKit-z53vV1Gz.js` |
| 6504 | `dist/audio/slide-2.webm` |
| 6486 | `dist/assets/bluestone-BRJPJnts.js.gz` |
| 6471 | `dist/audio/slide-1.webm` |
| 6444 | `dist/audio/sting-sweep-enemy-3.webm` |
| 6428 | `dist/audio/amb-crow-3.webm` |
| 6395 | `dist/audio/dist-mantis-1.webm` |
| 6368 | `dist/audio/body-fall-2.webm` |
| 6356 | `dist/audio/dist-hammer-2.mp3` |
| 6356 | `dist/audio/shot-warden-1.mp3` |
| 6356 | `dist/audio/shot-warden-2.mp3` |
| 6346 | `dist/audio/amb-crow-2.webm` |
| 6264 | `dist/assets/model-BNB-iOnM.js.gz` |
| 6260 | `dist/audio/medal-first-blood-1.mp3` |
| 6260 | `dist/audio/medal-shutdown-3.mp3` |
| 6252 | `dist/audio/bolt-cycle-1.webm` |
| 6238 | `dist/audio/dist-hammer-1.webm` |
| 6234 | `dist/art/arsenal/judge.webp` |
| 6233 | `dist/audio/sting-sweep-enemy-1.webm` |
| 6210 | `dist/audio/amb-crow-1.webm` |
| 6167 | `dist/licenses/barlow-condensed-OFL.txt` |
| 6164 | `dist/audio/dist-hammer-4.mp3` |
| 6164 | `dist/audio/dist-p9-1.mp3` |
| 6164 | `dist/audio/dist-p9-2.mp3` |
| 6164 | `dist/audio/dist-p9-3.mp3` |
| 6164 | `dist/audio/voice-lead-lost-1.mp3` |
| 6092 | `dist/audio/amb-shutter-3.mp3` |
| 6089 | `dist/audio/body-fall-1.webm` |
| 6068 | `dist/audio/judge-eject-1.mp3` |
| 6068 | `dist/audio/knife-kill-1.mp3` |
| 6020 | `dist/audio/streak-4-1.mp3` |
| 6020 | `dist/audio/streak-4-2.mp3` |
| 6020 | `dist/audio/streak-5-2.mp3` |
| 6006 | `dist/audio/shot-hammer-1.webm` |
| 5980 | `dist/art/arsenal/meridian.webp` |
| 5972 | `dist/audio/dist-p9-4.mp3` |
| 5972 | `dist/audio/gasp-1.mp3` |
| 5972 | `dist/audio/gasp-2.mp3` |
| 5964 | `dist/assets/zombies-CqhbD-fP.js.gz` |
| 5946 | `dist/assets/phosphor-MmtevZmP.js` |
| 5946 | `dist/audio/dist-judge-3.webm` |
| 5892 | `dist/audio/dist-mantis-4.webm` |
| 5889 | `dist/audio/shot-hammer-2.webm` |
| 5844 | `dist/assets/reactiveMusic-CtqATVFW.js` |
| 5842 | `dist/art/arsenal/vesper.webp` |
| 5827 | `dist/audio/shot-hammer-3.webm` |
| 5826 | `dist/art/arsenal/hammer.webp` |
| 5780 | `dist/audio/heartbeat-1.mp3` |
| 5780 | `dist/audio/heartbeat-2.mp3` |
| 5780 | `dist/audio/heartbeat-3.mp3` |
| 5780 | `dist/audio/judge-eject-2.mp3` |
| 5780 | `dist/audio/respawn-1.mp3` |
| 5780 | `dist/audio/ui-error-2.mp3` |
| 5780 | `dist/audio/voice-near-victory-1.mp3` |
| 5749 | `dist/audio/dist-cinder-3.webm` |
| 5740 | `dist/audio/dist-bulwark-2.webm` |
| 5727 | `dist/assets/beacon-CKirXAsC.js.gz` |
| 5679 | `dist/assets/bluestone-BRJPJnts.js.br` |
| 5665 | `dist/audio/shell-rifle-metal-3.webm` |
| 5629 | `dist/assets/bombMarker-g7dTVXo6.js` |
| 5625 | `dist/assets/model-BNB-iOnM.js.br` |
| 5606 | `dist/audio/shell-rifle-metal-1.webm` |
| 5600 | `dist/audio/dist-cinder-1.webm` |
| 5594 | `dist/audio/dist-bulwark-1.webm` |
| 5588 | `dist/audio/amb-shutter-1.mp3` |
| 5588 | `dist/audio/amb-shutter-2.mp3` |
| 5588 | `dist/audio/vault-1.mp3` |
| 5588 | `dist/audio/vault-2.mp3` |
| 5575 | `dist/audio/ui-confirm-2.webm` |
| 5548 | `dist/audio/dist-cinder-4.webm` |
| 5540 | `dist/audio/medal-first-blood-3.mp3` |
| 5540 | `dist/audio/medal-headshot-1.mp3` |
| 5502 | `dist/assets/panelProfile-DjIus0Wf.js.gz` |
| 5491 | `dist/audio/shell-rifle-metal-2.webm` |
| 5481 | `dist/audio/dist-cinder-2.webm` |
| 5464 | `dist/art/arsenal/mantis.webp` |
| 5458 | `dist/audio/breath-2.webm` |
| 5456 | `dist/audio/shot-meridian-1.webm` |
| 5429 | `dist/assets/unlockReveal-CoPak5af.css` |
| 5422 | `dist/assets/zombies-CqhbD-fP.js.br` |
| 5369 | `dist/audio/breath-1.webm` |
| 5332 | `dist/assets/staticWorld-BC4z0K5l.js.gz` |
| 5317 | `dist/audio/ui-confirm-4.webm` |
| 5300 | `dist/audio/shell-rifle-metal-1.mp3` |
| 5300 | `dist/audio/shell-rifle-metal-2.mp3` |
| 5300 | `dist/audio/shell-rifle-metal-3.mp3` |
| 5263 | `dist/audio/shot-meridian-3.webm` |
| 5254 | `dist/audio/shot-meridian-2.webm` |
| 5222 | `dist/audio/judge-eject-1.webm` |
| 5204 | `dist/audio/hit-head-1.mp3` |
| 5204 | `dist/audio/hit-head-2.mp3` |
| 5204 | `dist/audio/shot-kr7-3.mp3` |
| 5202 | `dist/audio/shell-shotgun-wood-2.webm` |
| 5163 | `dist/audio/shell-pistol-metal-1.webm` |
| 5161 | `dist/audio/breath-3.webm` |
| 5144 | `dist/audio/sting-medal-3.webm` |
| 5132 | `dist/audio/shot-cinder-1.webm` |
| 5098 | `dist/audio/dist-vesper-1.webm` |
| 5080 | `dist/audio/dist-vesper-2.webm` |
| 5072 | `dist/audio/shell-pistol-metal-2.webm` |
| 5066 | `dist/art/arsenal/p9.webp` |
| 5060 | `dist/audio/medal-revenge-3.mp3` |
| 5060 | `dist/audio/shell-pistol-metal-1.mp3` |
| 5060 | `dist/audio/shell-pistol-metal-2.mp3` |
| 5060 | `dist/audio/shell-pistol-metal-3.mp3` |
| 5059 | `dist/audio/shell-pistol-metal-3.webm` |
| 5050 | `dist/assets/offline-j1fA0PUA.js.gz` |
| 5049 | `dist/audio/shell-rifle-hard-2.webm` |
| 5025 | `dist/audio/shot-cinder-2.webm` |
| 5022 | `dist/audio/shot-cinder-3.webm` |
| 5009 | `dist/audio/breath-4.webm` |
| 4997 | `dist/audio/sting-death-3.webm` |
| 4990 | `dist/assets/panelProfile-DjIus0Wf.js.br` |
| 4980 | `dist/assets/crazygames-DRVQTYNz.js` |
| 4964 | `dist/audio/dist-bulwark-4.webm` |
| 4962 | `dist/audio/dist-hammer-2.webm` |
| 4962 | `dist/audio/dist-mantis-3.webm` |
| 4916 | `dist/audio/knife-swing-1.mp3` |
| 4916 | `dist/audio/knife-swing-2.mp3` |
| 4916 | `dist/audio/knife-swing-3.mp3` |
| 4916 | `dist/audio/shot-kr7-1.mp3` |
| 4916 | `dist/audio/shot-kr7-2.mp3` |
| 4916 | `dist/audio/shot-mantis-3.mp3` |
| 4901 | `dist/audio/dist-vesper-3.webm` |
| 4899 | `dist/assets/beacon-CKirXAsC.js.br` |
| 4896 | `dist/audio/dist-bulwark-3.webm` |
| 4878 | `dist/assets/components-HKp8t1H7.css.gz` |
| 4845 | `dist/audio/dist-vesper-4.webm` |
| 4840 | `dist/audio/judge-eject-2.webm` |
| 4820 | `dist/audio/bounce-metal-1.mp3` |
| 4820 | `dist/audio/imp-glass-1.mp3` |
| 4820 | `dist/audio/medal-revenge-1.mp3` |
| 4820 | `dist/audio/shell-shotgun-hard-1.mp3` |
| 4820 | `dist/audio/shell-shotgun-hard-2.mp3` |
| 4820 | `dist/audio/shell-shotgun-hard-3.mp3` |
| 4820 | `dist/audio/shell-shotgun-metal-1.mp3` |
| 4820 | `dist/audio/shell-shotgun-metal-2.mp3` |
| 4820 | `dist/audio/shell-shotgun-wood-1.mp3` |
| 4820 | `dist/audio/shell-shotgun-wood-2.mp3` |
| 4820 | `dist/audio/shell-shotgun-wood-3.mp3` |
| 4815 | `dist/audio/imp-metal-1.webm` |
| 4813 | `dist/audio/dist-mantis-2.webm` |
| 4792 | `dist/art/arsenal/cinder.webp` |
| 4787 | `dist/assets/staticWorld-BC4z0K5l.js.br` |
| 4738 | `dist/licenses/polyhaven-cordon-CC0.txt.gz` |
| 4732 | `dist/assets/quarry_ground-1024-orm-BN8zDNkt.webp` |
| 4731 | `dist/assets/sheetWorker-1w6imV0I.js.gz` |
| 4721 | `dist/audio/shell-shotgun-wood-3.webm` |
| 4701 | `dist/audio/respawn-1.webm` |
| 4644 | `dist/audio/gasp-1.webm` |
| 4644 | `dist/audio/shot-judge-3.webm` |
| 4633 | `dist/assets/voiceChat-QpiFB_rv.js` |
| 4633 | `dist/assets/zombiesFx-BIAsiBSZ.js` |
| 4632 | `dist/audio/gasp-2.webm` |
| 4628 | `dist/audio/holster-1.mp3` |
| 4628 | `dist/audio/knife-miss-3.mp3` |
| 4628 | `dist/audio/p9-mag-out-2.mp3` |
| 4628 | `dist/audio/shot-bulwark-1.mp3` |
| 4628 | `dist/audio/shot-bulwark-2.mp3` |
| 4628 | `dist/audio/shot-bulwark-3.mp3` |
| 4628 | `dist/audio/shot-mantis-1.mp3` |
| 4628 | `dist/audio/shot-mantis-2.mp3` |
| 4628 | `dist/audio/ui-confirm-1.mp3` |
| 4598 | `dist/assets/offline-j1fA0PUA.js.br` |
| 4580 | `dist/audio/medal-headshot-2.mp3` |
| 4580 | `dist/audio/medal-revenge-2.mp3` |
| 4580 | `dist/audio/shell-rifle-hard-1.mp3` |
| 4580 | `dist/audio/shell-rifle-hard-2.mp3` |
| 4580 | `dist/audio/shell-rifle-hard-3.mp3` |
| 4580 | `dist/audio/shell-rifle-wood-1.mp3` |
| 4580 | `dist/audio/shell-rifle-wood-2.mp3` |
| 4580 | `dist/audio/shell-rifle-wood-3.mp3` |
| 4580 | `dist/audio/shell-shotgun-metal-3.mp3` |
| 4580 | `dist/audio/streak-4-3.mp3` |
| 4572 | `dist/audio/shot-judge-1.webm` |
| 4541 | `dist/audio/dist-p9-1.webm` |
| 4531 | `dist/audio/dist-p9-2.webm` |
| 4514 | `dist/art/arsenal/frag.webp` |
| 4513 | `dist/audio/dist-p9-3.webm` |
| 4504 | `dist/assets/steel_corrugated-1024-normal-kheNkAOA.webp` |
| 4503 | `dist/assets/knifeOld-BLM9hr5c.js` |
| 4503 | `dist/licenses/archivo-OFL.txt` |
| 4483 | `dist/audio/shot-judge-2.webm` |
| 4470 | `dist/audio/shell-shotgun-metal-1.webm` |
| 4467 | `dist/audio/shell-shotgun-wood-1.webm` |
| 4457 | `dist/audio/hit-confirm-1.webm` |
| 4451 | `dist/audio/shot-warden-1.webm` |
| 4441 | `dist/assets/glyphs-q9LrCXaf.js.gz` |
| 4436 | `dist/audio/holster-2.mp3` |
| 4436 | `dist/audio/pump-1.mp3` |
| 4436 | `dist/audio/pump-2.mp3` |
| 4436 | `dist/audio/pump-3.mp3` |
| 4425 | `dist/audio/medal-longshot-2.webm` |
| 4418 | `dist/audio/sting-announce-good-1.webm` |
| 4400 | `dist/audio/shell-rifle-hard-1.webm` |
| 4397 | `dist/licenses/polyhaven-bluestone-CC0.txt.gz` |
| 4387 | `dist/audio/dist-hammer-4.webm` |
| 4378 | `dist/audio/bounce-metal-2.webm` |
| 4376 | `dist/audio/imp-glass-1.webm` |
| 4370 | `dist/assets/components-HKp8t1H7.css.br` |
| 4370 | `dist/audio/shell-rifle-wood-3.webm` |
| 4367 | `dist/audio/shot-warden-3.webm` |
| 4365 | `dist/audio/vault-1.webm` |
| 4348 | `dist/audio/voice-lead-lost-1.webm` |
| 4347 | `dist/audio/dist-p9-4.webm` |
| 4340 | `dist/audio/bounce-metal-2.mp3` |
| 4340 | `dist/audio/knife-miss-1.mp3` |
| 4340 | `dist/audio/medal-shutdown-2.mp3` |
| 4340 | `dist/audio/shell-pistol-hard-1.mp3` |
| 4340 | `dist/audio/shell-pistol-hard-2.mp3` |
| 4340 | `dist/audio/shell-pistol-hard-3.mp3` |
| 4340 | `dist/audio/shell-pistol-wood-1.mp3` |
| 4340 | `dist/audio/shell-pistol-wood-2.mp3` |
| 4340 | `dist/audio/shell-pistol-wood-3.mp3` |
| 4340 | `dist/audio/shot-p9-1.mp3` |
| 4340 | `dist/audio/shot-p9-3.mp3` |
| 4340 | `dist/audio/ui-confirm-3.mp3` |
| 4318 | `dist/audio/ui-error-2.webm` |
| 4311 | `dist/audio/vault-2.webm` |
| 4291 | `dist/audio/shot-warden-2.webm` |
| 4264 | `dist/audio/p9-mag-out-2.webm` |
| 4244 | `dist/audio/draw-pistol-1.mp3` |
| 4244 | `dist/audio/draw-pistol-2.mp3` |
| 4244 | `dist/audio/land-gravel-1.mp3` |
| 4244 | `dist/audio/land-gravel-2.mp3` |
| 4244 | `dist/audio/shell-pistol-hard-3.webm` |
| 4232 | `dist/audio/knife-kill-1.webm` |
| 4229 | `dist/assets/assetCodec-DvR4JTLz.js` |
| 4219 | `dist/audio/shell-rifle-hard-3.webm` |
| 4217 | `dist/assets/graveyard-Df6cugrW.js` |
| 4210 | `dist/assets/granite_block-1024-orm-LEys6lrJ.webp` |
| 4209 | `dist/audio/imp-glass-2.webm` |
| 4201 | `dist/audio/hit-head-2.webm` |
| 4180 | `dist/audio/holster-2.webm` |
| 4142 | `dist/assets/matchReport-BMbIIRPy.js.gz` |
| 4138 | `dist/assets/pack-CVKhDRXa.js` |
| 4129 | `dist/assets/foundry-DbfYMfDB.js.gz` |
| 4126 | `dist/assets/sheetWorker-1w6imV0I.js.br` |
| 4118 | `dist/audio/ui-confirm-1.webm` |
| 4105 | `dist/audio/hit-head-1.webm` |
| 4103 | `dist/audio/streak-7-1.webm` |
| 4100 | `dist/audio/imp-metal-1.mp3` |
| 4100 | `dist/audio/imp-metal-2.mp3` |
| 4100 | `dist/audio/imp-metal-3.mp3` |
| 4100 | `dist/audio/imp-sand-2.mp3` |
| 4100 | `dist/audio/medal-shutdown-1.mp3` |
| 4097 | `dist/audio/voice-near-victory-1.webm` |
| 4088 | `dist/assets/siteMarker-CxzsAbz3.js` |
| 4072 | `dist/audio/pump-2.webm` |
| 4052 | `dist/audio/belt-close-1.mp3` |
| 4052 | `dist/audio/belt-lay-2.mp3` |
| 4052 | `dist/audio/hit-head-3.mp3` |
| 4052 | `dist/audio/knife-kill-2.mp3` |
| 4052 | `dist/audio/land-dirt-1.mp3` |
| 4052 | `dist/audio/land-sand-1.mp3` |
| 4052 | `dist/audio/land-sand-2.mp3` |
| 4052 | `dist/audio/land-sand-3.mp3` |
| 4052 | `dist/audio/lmg-charge-1.mp3` |
| 4052 | `dist/audio/lmg-charge-2.mp3` |
| 4052 | `dist/audio/p9-slide-2.mp3` |
| 4052 | `dist/audio/shot-p9-2.mp3` |
| 4052 | `dist/audio/sting-announce-1.mp3` |
| 4048 | `dist/audio/shell-rifle-wood-1.webm` |
| 4034 | `dist/audio/shell-pistol-hard-1.webm` |
| 4033 | `dist/audio/shell-rifle-wood-2.webm` |
| 4032 | `dist/assets/panelBuy-CHEWpEJD.css` |
| 3994 | `dist/assets/zombies-B9JYJ_rh.js` |
| 3989 | `dist/audio/shell-pistol-hard-2.webm` |
| 3987 | `dist/audio/knife-swing-2.webm` |
| 3970 | `dist/audio/amb-shutter-3.webm` |
| 3965 | `dist/audio/heartbeat-2.webm` |
| 3959 | `dist/assets/dom-CGpRw1a9.js` |
| 3924 | `dist/assets/city_asphalt-512-normal-CPMksAw8.webp` |
| 3916 | `dist/audio/streak-7-2.webm` |
| 3909 | `dist/audio/sting-announce-good-2.webm` |
| 3909 | `dist/audio/sting-announce-good-3.webm` |
| 3902 | `dist/models/soldier/lod1-orm.jpg` |
| 3899 | `dist/assets/knifeArc-BNfpPnOU.js.gz` |
| 3878 | `dist/audio/hit-head-3.webm` |
| 3878 | `dist/audio/imp-stone-3.webm` |
| 3876 | `dist/audio/draw-pistol-2.webm` |
| 3875 | `dist/audio/medal-headshot-1.webm` |
| 3871 | `dist/assets/glyphs-q9LrCXaf.js.br` |
| 3861 | `dist/audio/knife-swing-1.webm` |
| 3860 | `dist/audio/draw-rifle-1.mp3` |
| 3860 | `dist/audio/hit-taken-1.mp3` |
| 3860 | `dist/audio/hit-taken-2.mp3` |
| 3860 | `dist/audio/hit-taken-3.mp3` |
| 3860 | `dist/audio/imp-dirt-1.mp3` |
| 3860 | `dist/audio/imp-dirt-2.mp3` |
| 3860 | `dist/audio/imp-dirt-3.mp3` |
| 3860 | `dist/audio/imp-glass-2.mp3` |
| 3860 | `dist/audio/imp-glass-3.mp3` |
| 3860 | `dist/audio/imp-plaster-1.mp3` |
| 3860 | `dist/audio/imp-plaster-3.mp3` |
| 3860 | `dist/audio/imp-sand-1.mp3` |
| 3860 | `dist/audio/imp-sand-3.mp3` |
| 3860 | `dist/audio/land-dirt-2.mp3` |
| 3860 | `dist/audio/land-thud-1.mp3` |
| 3860 | `dist/audio/ricochet-1.mp3` |
| 3860 | `dist/audio/ricochet-2.mp3` |
| 3860 | `dist/audio/ricochet-3.mp3` |
| 3860 | `dist/audio/sting-countdown-1.mp3` |
| 3860 | `dist/audio/sting-countdown-2.mp3` |
| 3860 | `dist/audio/sting-countdown-3.mp3` |
| 3860 | `dist/audio/throw-1.mp3` |
| 3860 | `dist/audio/throw-2.mp3` |
| 3858 | `dist/audio/heartbeat-3.webm` |
| 3840 | `dist/audio/heartbeat-1.webm` |
| 3825 | `dist/assets/matchReport-BMbIIRPy.js.br` |
| 3822 | `dist/audio/medal-first-blood-2.webm` |
| 3806 | `dist/audio/shot-bulwark-1.webm` |
| 3802 | `dist/assets/unlockReveal-CcFyI4pO.js` |
| 3793 | `dist/assets/panelVending-B2ujT1R4.js` |
| 3788 | `dist/audio/shot-bulwark-2.webm` |
| 3784 | `dist/audio/pump-1.webm` |
| 3779 | `dist/licenses/polyhaven-cordon-CC0.txt.br` |
| 3772 | `dist/audio/shot-bulwark-3.webm` |
| 3764 | `dist/audio/hit-confirm-1.mp3` |
| 3764 | `dist/audio/judge-load-2.mp3` |
| 3764 | `dist/audio/shot-vesper-1.mp3` |
| 3764 | `dist/audio/shot-vesper-2.mp3` |
| 3764 | `dist/audio/shot-vesper-3.mp3` |
| 3764 | `dist/audio/sting-announce-2.mp3` |
| 3764 | `dist/audio/sting-announce-3.mp3` |
| 3764 | `dist/audio/ui-click-3.mp3` |
| 3764 | `dist/audio/ui-click-4.mp3` |
| 3762 | `dist/assets/decal-photo_line-0-DN1hRp7w.webp` |
| 3762 | `dist/audio/belt-lay-2.webm` |
| 3746 | `dist/art/arsenal/smoke.webp` |
| 3740 | `dist/art/arsenal/flash.webp` |
| 3735 | `dist/audio/shell-shotgun-hard-3.webm` |
| 3731 | `dist/audio/pump-3.webm` |
| 3726 | `dist/audio/imp-metal-2.webm` |
| 3717 | `dist/audio/amb-shutter-2.webm` |
| 3714 | `dist/audio/imp-stone-2.webm` |
| 3709 | `dist/audio/streak-5-1.webm` |
| 3703 | `dist/audio/imp-glass-3.webm` |
| 3691 | `dist/audio/sting-announce-bad-2.webm` |
| 3680 | `dist/audio/sting-announce-bad-3.webm` |
| 3678 | `dist/audio/bounce-metal-1.webm` |
| 3668 | `dist/audio/draw-rifle-2.mp3` |
| 3668 | `dist/audio/throw-3.mp3` |
| 3666 | `dist/audio/sting-announce-bad-1.webm` |
| 3664 | `dist/audio/bolt-open-1.webm` |
| 3660 | `dist/audio/amb-shutter-1.webm` |
| 3649 | `dist/assets/bomb-HF6666LF.js` |
| 3644 | `dist/audio/shell-shotgun-metal-3.webm` |
| 3642 | `dist/art/settings.webp` |
| 3635 | `dist/audio/shot-mantis-1.webm` |
| 3620 | `dist/audio/imp-plaster-2.mp3` |
| 3620 | `dist/audio/imp-stone-1.mp3` |
| 3620 | `dist/audio/imp-stone-2.mp3` |
| 3620 | `dist/audio/imp-stone-3.mp3` |
| 3620 | `dist/audio/medal-longshot-3.mp3` |
| 3620 | `dist/audio/ricochet-4.mp3` |
| 3612 | `dist/audio/imp-stone-1.webm` |
| 3600 | `dist/audio/belt-close-1.webm` |
| 3600 | `dist/audio/knife-swing-3.webm` |
| 3594 | `dist/assets/foundry-DbfYMfDB.js.br` |
| 3590 | `dist/audio/shot-mantis-3.webm` |
| 3589 | `dist/audio/shot-kr7-1.webm` |
| 3581 | `dist/audio/holster-1.webm` |
| 3577 | `dist/audio/shot-kr7-3.webm` |
| 3563 | `dist/assets/knifeArc-BNfpPnOU.js.br` |
| 3559 | `dist/assets/pingMarker-D41DO59Z.js` |
| 3558 | `dist/audio/streak-5-3.webm` |
| 3536 | `dist/audio/shell-pistol-wood-3.webm` |
| 3502 | `dist/audio/shell-shotgun-hard-2.webm` |
| 3495 | `dist/licenses/polyhaven-bluestone-CC0.txt.br` |
| 3494 | `dist/assets/quarry_ground-512-normal-Ccx6XWBC.webp` |
| 3478 | `dist/audio/shot-mantis-2.webm` |
| 3477 | `dist/audio/imp-metal-3.webm` |
| 3476 | `dist/audio/bolt-open-1.mp3` |
| 3476 | `dist/audio/bolt-open-2.mp3` |
| 3476 | `dist/audio/rifle-charge-1.mp3` |
| 3476 | `dist/audio/rifle-charge-2.mp3` |
| 3476 | `dist/audio/shell-pistol-wood-2.webm` |
| 3467 | `dist/audio/ui-confirm-3.webm` |
| 3458 | `dist/audio/judge-load-2.webm` |
| 3447 | `dist/audio/land-gravel-1.webm` |
| 3430 | `dist/audio/ricochet-1.webm` |
| 3424 | `dist/audio/land-gravel-2.webm` |
| 3396 | `dist/audio/draw-pistol-1.webm` |
| 3393 | `dist/audio/ricochet-3.webm` |
| 3391 | `dist/audio/shot-kr7-2.webm` |
| 3380 | `dist/audio/bounce-hard-1.mp3` |
| 3380 | `dist/audio/bounce-hard-2.mp3` |
| 3380 | `dist/audio/imp-rubber-1.mp3` |
| 3380 | `dist/audio/imp-rubber-2.mp3` |
| 3380 | `dist/audio/imp-rubber-3.mp3` |
| 3380 | `dist/audio/imp-wood-1.mp3` |
| 3380 | `dist/audio/imp-wood-3.mp3` |
| 3380 | `dist/audio/land-thud-2.mp3` |
| 3380 | `dist/audio/sting-countdown-final-1.mp3` |
| 3380 | `dist/audio/sting-countdown-final-2.mp3` |
| 3380 | `dist/audio/sting-countdown-final-3.mp3` |
| 3380 | `dist/audio/sting-score-2.mp3` |
| 3380 | `dist/audio/streak-7-3.mp3` |
| 3369 | `dist/audio/ricochet-2.webm` |
| 3361 | `dist/audio/shell-pistol-wood-1.webm` |
| 3360 | `dist/audio/land-dirt-1.webm` |
| 3360 | `dist/audio/land-sand-1.webm` |
| 3360 | `dist/audio/medal-first-blood-1.webm` |
| 3357 | `dist/audio/p9-slide-2.webm` |
| 3348 | `dist/audio/land-sand-3.webm` |
| 3346 | `dist/assets/steel_plate-512-orm-C6E2cepH.webp` |
| 3337 | `dist/audio/imp-rubber-1.webm` |
| 3336 | `dist/audio/imp-plaster-1.webm` |
| 3328 | `dist/audio/imp-dirt-1.webm` |
| 3321 | `dist/audio/imp-dirt-3.webm` |
| 3307 | `dist/audio/imp-sand-2.webm` |
| 3305 | `dist/audio/ricochet-4.webm` |
| 3299 | `dist/audio/imp-sand-1.webm` |
| 3298 | `dist/audio/ui-click-4.webm` |
| 3297 | `dist/audio/shell-shotgun-metal-2.webm` |
| 3296 | `dist/audio/ui-error-3.webm` |
| 3295 | `dist/audio/belt-lay-1.webm` |
| 3292 | `dist/audio/judge-open-1.webm` |
| 3290 | `dist/licenses/textures-CC0.txt.gz` |
| 3284 | `dist/audio/belt-close-2.mp3` |
| 3284 | `dist/audio/pin-pull-2.mp3` |
| 3280 | `dist/audio/medal-shutdown-3.webm` |
| 3271 | `dist/audio/imp-sand-3.webm` |
| 3268 | `dist/audio/shell-shotgun-hard-1.webm` |
| 3258 | `dist/audio/land-sand-2.webm` |
| 3250 | `dist/audio/lmg-charge-1.webm` |
| 3246 | `dist/assets/lane-C6pkYRmB.js` |
| 3241 | `dist/audio/imp-dirt-2.webm` |
| 3240 | `dist/audio/imp-soft-3.webm` |
| 3236 | `dist/audio/lmg-charge-2.webm` |
| 3233 | `dist/audio/ui-click-3.webm` |
| 3225 | `dist/audio/knife-kill-2.webm` |
| 3206 | `dist/audio/imp-plaster-3.webm` |
| 3188 | `dist/assets/steel_plate-1024-normal-CuCpYGaO.webp` |
| 3188 | `dist/audio/judge-open-1.mp3` |
| 3173 | `dist/audio/draw-rifle-1.webm` |
| 3169 | `dist/audio/streak-5-2.webm` |
| 3152 | `dist/audio/hit-taken-3.webm` |
| 3144 | `dist/assets/city_brick-512-orm-B23BomyQ.webp` |
| 3140 | `dist/audio/imp-flesh-1.mp3` |
| 3140 | `dist/audio/imp-flesh-2.mp3` |
| 3140 | `dist/audio/imp-flesh-3.mp3` |
| 3140 | `dist/audio/imp-soft-3.mp3` |
| 3140 | `dist/audio/imp-wood-2.mp3` |
| 3140 | `dist/audio/medal-headshot-3.mp3` |
| 3140 | `dist/audio/streak-2-2.mp3` |
| 3140 | `dist/audio/streak-3-1.mp3` |
| 3140 | `dist/audio/streak-3-2.mp3` |
| 3140 | `dist/audio/whizz-3.mp3` |
| 3130 | `dist/assets/panelRoom-BdBLM-2D.js` |
| 3126 | `dist/audio/knife-miss-3.webm` |
| 3117 | `dist/audio/smg-charge-2.webm` |
| 3105 | `dist/audio/throw-2.webm` |
| 3101 | `dist/audio/knife-world-1.webm` |
| 3099 | `dist/audio/ui-error-4.webm` |
| 3094 | `dist/audio/land-dirt-2.webm` |
| 3092 | `dist/audio/belt-box-off-2.mp3` |
| 3092 | `dist/audio/belt-lay-1.mp3` |
| 3092 | `dist/audio/bolt-close-1.mp3` |
| 3092 | `dist/audio/bolt-close-2.mp3` |
| 3092 | `dist/audio/gear-2.mp3` |
| 3092 | `dist/audio/jump-1.mp3` |
| 3092 | `dist/audio/knife-draw-1.mp3` |
| 3092 | `dist/audio/knife-draw-2.mp3` |
| 3092 | `dist/audio/knife-metal-2.mp3` |
| 3092 | `dist/audio/knife-metal-3.mp3` |
| 3092 | `dist/audio/knife-stab-2.mp3` |
| 3092 | `dist/audio/knife-stab-3.mp3` |
| 3092 | `dist/audio/pin-pull-1.mp3` |
| 3092 | `dist/audio/smg-charge-1.mp3` |
| 3092 | `dist/audio/smg-charge-2.mp3` |
| 3092 | `dist/audio/step-dirt-1.mp3` |
| 3092 | `dist/audio/step-dirt-2.mp3` |
| 3092 | `dist/audio/step-dirt-3.mp3` |
| 3092 | `dist/audio/step-dirt-4.mp3` |
| 3092 | `dist/audio/step-dirt-5.mp3` |
| 3092 | `dist/audio/step-dirt-6.mp3` |
| 3092 | `dist/audio/step-gravel-2.mp3` |
| 3092 | `dist/audio/step-gravel-4.mp3` |
| 3092 | `dist/audio/step-gravel-5.mp3` |
| 3092 | `dist/audio/step-sand-1.mp3` |
| 3092 | `dist/audio/step-sand-2.mp3` |
| 3092 | `dist/audio/step-sand-3.mp3` |
| 3092 | `dist/audio/step-sand-4.mp3` |
| 3092 | `dist/audio/step-sand-5.mp3` |
| 3092 | `dist/audio/step-sand-6.mp3` |
| 3090 | `dist/art/arsenal/knife.webp` |
| 3080 | `dist/audio/shot-p9-2.webm` |
| 3075 | `dist/assets/replayRoster-CBGtRLU8.js` |
| 3070 | `dist/audio/knife-metal-2.webm` |
| 3058 | `dist/audio/imp-plaster-2.webm` |
| 3048 | `dist/audio/imp-wood-2.webm` |
| 3042 | `dist/audio/knife-metal-3.webm` |
| 3039 | `dist/audio/shot-p9-3.webm` |
| 3026 | `dist/assets/shared-aeI9wqhP.css` |
| 3025 | `dist/audio/bolt-close-1.webm` |
| 3020 | `dist/audio/hit-taken-2.webm` |
| 3017 | `dist/audio/shot-p9-1.webm` |
| 3015 | `dist/audio/hit-taken-1.webm` |
| 3014 | `dist/audio/land-thud-1.webm` |
| 3008 | `dist/audio/knife-miss-1.webm` |
| 3008 | `dist/audio/throw-1.webm` |
| 3003 | `dist/assets/lane--cEq8c5M.css` |
| 2997 | `dist/audio/bolt-close-2.webm` |
| 2984 | `dist/audio/throw-3.webm` |
| 2983 | `dist/audio/medal-first-blood-3.webm` |
| 2971 | `dist/audio/bounce-hard-1.webm` |
| 2965 | `dist/audio/gear-3.webm` |
| 2936 | `dist/audio/judge-open-2.webm` |
| 2927 | `dist/audio/bounce-wood-2.webm` |
| 2926 | `dist/audio/draw-rifle-2.webm` |
| 2924 | `dist/audio/bounce-wood-1.webm` |
| 2921 | `dist/audio/whizz-3.webm` |
| 2906 | `dist/audio/imp-rubber-3.webm` |
| 2900 | `dist/audio/bounce-soft-2.mp3` |
| 2900 | `dist/audio/bounce-wood-1.mp3` |
| 2900 | `dist/audio/bounce-wood-2.mp3` |
| 2900 | `dist/audio/gear-1.mp3` |
| 2900 | `dist/audio/gear-3.mp3` |
| 2900 | `dist/audio/gear-4.mp3` |
| 2900 | `dist/audio/judge-close-1.mp3` |
| 2900 | `dist/audio/judge-close-2.mp3` |
| 2900 | `dist/audio/judge-open-2.mp3` |
| 2900 | `dist/audio/jump-2.mp3` |
| 2900 | `dist/audio/knife-world-1.mp3` |
| 2900 | `dist/audio/knife-world-2.mp3` |
| 2900 | `dist/audio/land-metal-2.mp3` |
| 2900 | `dist/audio/step-gravel-1.mp3` |
| 2900 | `dist/audio/streak-2-1.mp3` |
| 2900 | `dist/audio/streak-2-3.mp3` |
| 2900 | `dist/audio/streak-3-3.mp3` |
| 2900 | `dist/audio/ui-complete-1.mp3` |
| 2900 | `dist/audio/ui-complete-3.mp3` |
| 2900 | `dist/audio/ui-error-3.mp3` |
| 2900 | `dist/audio/ui-error-4.mp3` |
| 2900 | `dist/audio/whizz-2.mp3` |
| 2891 | `dist/licenses/music.txt` |
| 2891 | `dist/music/LICENSES.md` |
| 2883 | `dist/audio/knife-world-2.webm` |
| 2882 | `dist/art/arsenal/finish-ember.webp` |
| 2872 | `dist/audio/imp-wood-1.webm` |
| 2869 | `dist/audio/imp-flesh-1.webm` |
| 2848 | `dist/audio/imp-rubber-2.webm` |
| 2832 | `dist/audio/whizz-2.webm` |
| 2831 | `dist/audio/medal-revenge-2.webm` |
| 2824 | `dist/audio/streak-4-3.webm` |
| 2810 | `dist/audio/imp-flesh-2.webm` |
| 2800 | `dist/audio/bounce-hard-2.webm` |
| 2799 | `dist/audio/streak-4-1.webm` |
| 2781 | `dist/audio/imp-flesh-3.webm` |
| 2775 | `dist/assets/panelBuy-D8ExZoT-.js` |
| 2774 | `dist/audio/imp-wood-3.webm` |
| 2770 | `dist/audio/bolt-open-2.webm` |
| 2761 | `dist/audio/sting-announce-1.webm` |
| 2742 | `dist/audio/bounce-soft-1.webm` |
| 2740 | `dist/audio/shot-vesper-1.webm` |
| 2732 | `dist/audio/streak-4-2.webm` |
| 2729 | `dist/audio/shot-vesper-2.webm` |
| 2718 | `dist/audio/rifle-charge-1.webm` |
| 2715 | `dist/audio/bounce-soft-2.webm` |
| 2714 | `dist/assets/base-C5Swuvh_.css` |
| 2713 | `dist/audio/whizz-1.webm` |
| 2708 | `dist/audio/belt-open-1.mp3` |
| 2708 | `dist/audio/land-wood-2.mp3` |
| 2708 | `dist/audio/smg-mag-in-1.mp3` |
| 2708 | `dist/audio/smg-mag-out-1.mp3` |
| 2708 | `dist/audio/step-gravel-3.mp3` |
| 2708 | `dist/audio/step-gravel-6.mp3` |
| 2702 | `dist/audio/shot-vesper-3.webm` |
| 2700 | `dist/audio/medal-revenge-1.webm` |
| 2694 | `dist/audio/land-thud-2.webm` |
| 2688 | `dist/audio/medal-headshot-2.webm` |
| 2677 | `dist/audio/rifle-charge-2.webm` |
| 2660 | `dist/audio/bounce-soft-1.mp3` |
| 2660 | `dist/audio/imp-soft-2.mp3` |
| 2660 | `dist/audio/ui-unlock-1.mp3` |
| 2660 | `dist/audio/whizz-1.mp3` |
| 2659 | `dist/audio/knife-flesh-1.webm` |
| 2645 | `dist/audio/sting-countdown-3.webm` |
| 2643 | `dist/audio/imp-soft-2.webm` |
| 2634 | `dist/audio/belt-close-2.webm` |
| 2631 | `dist/audio/belt-box-off-2.webm` |
| 2616 | `dist/art/arsenal/finish-crimson.webp` |
| 2612 | `dist/assets/granite-1024-orm-C5El7u7H.webp` |
| 2612 | `dist/audio/judge-load-1.mp3` |
| 2612 | `dist/audio/knife-flesh-1.mp3` |
| 2612 | `dist/audio/knife-miss-2.mp3` |
| 2612 | `dist/audio/p9-mag-in-2.mp3` |
| 2612 | `dist/audio/p9-mag-out-1.mp3` |
| 2612 | `dist/audio/p9-slide-1.mp3` |
| 2606 | `dist/assets/objective-Dliriivc.js` |
| 2596 | `dist/assets/quarry_gravel-1024-orm-Df6NUqte.webp` |
| 2570 | `dist/audio/p9-slide-1.webm` |
| 2569 | `dist/audio/step-sand-2.webm` |
| 2567 | `dist/audio/step-sand-5.webm` |
| 2566 | `dist/audio/ui-error-1.webm` |
| 2565 | `dist/audio/step-sand-3.webm` |
| 2564 | `dist/art/arsenal/finish-cobalt.webp` |
| 2562 | `dist/audio/smg-mag-out-1.webm` |
| 2547 | `dist/audio/judge-close-1.webm` |
| 2547 | `dist/audio/step-sand-6.webm` |
| 2544 | `dist/assets/city_pavement-512-normal-BA8VYBJu.webp` |
| 2535 | `dist/audio/sting-countdown-1.webm` |
| 2534 | `dist/audio/pin-pull-2.webm` |
| 2530 | `dist/audio/step-sand-1.webm` |
| 2528 | `dist/audio/step-sand-4.webm` |
| 2523 | `dist/licenses/textures-CC0.txt.br` |
| 2516 | `dist/audio/ads-in-1.mp3` |
| 2516 | `dist/audio/belt-box-on-2.mp3` |
| 2516 | `dist/audio/knife-metal-1.mp3` |
| 2516 | `dist/audio/land-metal-1.mp3` |
| 2516 | `dist/audio/land-soft-1.mp3` |
| 2516 | `dist/audio/land-wood-1.mp3` |
| 2516 | `dist/audio/step-tile-6.mp3` |
| 2513 | `dist/audio/sting-countdown-2.webm` |
| 2507 | `dist/audio/smg-charge-1.webm` |
| 2506 | `dist/audio/land-wood-2.webm` |
| 2506 | `dist/audio/sting-countdown-final-1.webm` |
| 2504 | `dist/audio/gear-1.webm` |
| 2504 | `dist/audio/sting-countdown-final-2.webm` |
| 2503 | `dist/audio/knife-draw-2.webm` |
| 2503 | `dist/audio/medal-longshot-3.webm` |
| 2493 | `dist/audio/medal-revenge-3.webm` |
| 2490 | `dist/assets/previewStage-BfSsZzM3.js` |
| 2490 | `dist/audio/knife-stab-2.webm` |
| 2486 | `dist/audio/knife-draw-1.webm` |
| 2474 | `dist/audio/gear-2.webm` |
| 2468 | `dist/audio/knife-metal-1.webm` |
| 2467 | `dist/audio/jump-1.webm` |
| 2458 | `dist/audio/land-tile-1.webm` |
| 2456 | `dist/audio/gear-4.webm` |
| 2445 | `dist/audio/step-gravel-5.webm` |
| 2441 | `dist/audio/knife-stab-3.webm` |
| 2432 | `dist/audio/sting-countdown-final-3.webm` |
| 2430 | `dist/audio/step-gravel-4.webm` |
| 2425 | `dist/assets/flashlight-BLZmcwCJ.js` |
| 2418 | `dist/audio/judge-close-2.webm` |
| 2416 | `dist/audio/step-dirt-3.webm` |
| 2408 | `dist/audio/step-dirt-6.webm` |
| 2400 | `dist/audio/land-soft-2.webm` |
| 2399 | `dist/audio/ui-back-4.webm` |
| 2394 | `dist/art/arsenal/finish-jade.webp` |
| 2393 | `dist/audio/step-gravel-2.webm` |
| 2385 | `dist/audio/judge-load-1.webm` |
| 2382 | `dist/audio/step-dirt-2.webm` |
| 2379 | `dist/audio/step-dirt-5.webm` |
| 2378 | `dist/audio/step-gravel-1.webm` |
| 2356 | `dist/audio/step-dirt-4.webm` |
| 2352 | `dist/art/arsenal/finish-apex.webp` |
| 2350 | `dist/audio/step-dirt-1.webm` |
| 2349 | `dist/audio/pin-pull-1.webm` |
| 2343 | `dist/audio/p9-mag-in-2.webm` |
| 2326 | `dist/audio/medal-shutdown-2.webm` |
| 2324 | `dist/audio/ads-in-2.mp3` |
| 2324 | `dist/audio/ads-in-3.mp3` |
| 2324 | `dist/audio/ads-out-3.mp3` |
| 2324 | `dist/audio/belt-open-2.mp3` |
| 2324 | `dist/audio/hit-body-1.mp3` |
| 2324 | `dist/audio/hit-body-2.mp3` |
| 2324 | `dist/audio/hit-body-3.mp3` |
| 2324 | `dist/audio/hit-body-4.mp3` |
| 2324 | `dist/audio/knife-flesh-2.mp3` |
| 2324 | `dist/audio/knife-wood-1.mp3` |
| 2324 | `dist/audio/knife-wood-2.mp3` |
| 2324 | `dist/audio/land-soft-2.mp3` |
| 2324 | `dist/audio/land-tile-1.mp3` |
| 2324 | `dist/audio/land-tile-2.mp3` |
| 2324 | `dist/audio/p9-mag-in-1.mp3` |
| 2324 | `dist/audio/ui-toggle-1.mp3` |
| 2324 | `dist/audio/ui-toggle-2.mp3` |
| 2324 | `dist/audio/ui-toggle-3.mp3` |
| 2317 | `dist/assets/panelModes-uk_pWKZx.js` |
| 2308 | `dist/assets/matchReport-BXAfYfv5.css.gz` |
| 2301 | `dist/audio/hit-body-1.webm` |
| 2301 | `dist/audio/ui-toggle-1.webm` |
| 2300 | `dist/assets/city_concrete-1024-normal-B-hiiWDt.webp` |
| 2299 | `dist/audio/land-metal-2.webm` |
| 2297 | `dist/audio/hit-body-4.webm` |
| 2294 | `dist/audio/land-concrete-1.webm` |
| 2287 | `dist/audio/step-gravel-6.webm` |
| 2286 | `dist/audio/crack-3.webm` |
| 2283 | `dist/audio/knife-flesh-2.webm` |
| 2283 | `dist/audio/medal-shutdown-1.webm` |
| 2279 | `dist/audio/land-concrete-2.webm` |
| 2275 | `dist/audio/ui-complete-1.webm` |
| 2272 | `dist/audio/hit-body-3.webm` |
| 2262 | `dist/audio/p9-mag-in-1.webm` |
| 2258 | `dist/assets/panelChallenges-DCHVQ8h_.js` |
| 2238 | `dist/audio/knife-wood-1.webm` |
| 2233 | `dist/audio/ui-back-2.webm` |
| 2228 | `dist/audio/jump-2.webm` |
| 2224 | `dist/audio/crack-1.webm` |
| 2220 | `dist/audio/hit-body-2.webm` |
| 2211 | `dist/audio/ads-in-1.webm` |
| 2210 | `dist/audio/ui-toggle-2.webm` |
| 2208 | `dist/audio/rifle-mag-in-3.webm` |
| 2208 | `dist/audio/step-gravel-3.webm` |
| 2195 | `dist/audio/crack-2.webm` |
| 2190 | `dist/audio/knife-miss-2.webm` |
| 2182 | `dist/art/arsenal/finish-gilded.webp` |
| 2180 | `dist/audio/sting-announce-2.webm` |
| 2180 | `dist/audio/sting-score-1.mp3` |
| 2180 | `dist/audio/ui-xp-1.mp3` |
| 2157 | `dist/assets/zombieAudio-47Pfw0hr.js` |
| 2157 | `dist/audio/imp-soft-1.webm` |
| 2156 | `dist/audio/smg-mag-in-1.webm` |
| 2147 | `dist/audio/belt-open-1.webm` |
| 2140 | `dist/audio/ui-toggle-3.webm` |
| 2135 | `dist/audio/crack-4.webm` |
| 2134 | `dist/assets/bountyMarker-D61wLC2s.js` |
| 2132 | `dist/audio/ads-out-1.mp3` |
| 2132 | `dist/audio/bolt-mag-in-2.mp3` |
| 2132 | `dist/audio/knife-concrete-3.mp3` |
| 2132 | `dist/audio/knife-stab-1.mp3` |
| 2132 | `dist/audio/knife-wood-3.mp3` |
| 2132 | `dist/audio/pistol-charge-1.mp3` |
| 2132 | `dist/audio/pistol-charge-2.mp3` |
| 2132 | `dist/audio/rifle-mag-in-3.mp3` |
| 2132 | `dist/audio/rifle-release-1.mp3` |
| 2132 | `dist/audio/rifle-release-2.mp3` |
| 2132 | `dist/audio/shell-insert-3.mp3` |
| 2132 | `dist/audio/step-soft-5.mp3` |
| 2132 | `dist/audio/step-tile-1.mp3` |
| 2132 | `dist/audio/step-wood-1.mp3` |
| 2132 | `dist/audio/step-wood-3.mp3` |
| 2124 | `dist/audio/land-soft-1.webm` |
| 2124 | `dist/audio/shell-insert-1.webm` |
| 2120 | `dist/assets/genClient-BBMF1rc3.js` |
| 2120 | `dist/audio/knife-flesh-3.webm` |
| 2104 | `dist/audio/step-tile-6.webm` |
| 2090 | `dist/audio/land-wood-1.webm` |
| 2083 | `dist/audio/step-tile-1.webm` |
| 2082 | `dist/audio/ui-back-3.webm` |
| 2075 | `dist/audio/ui-back-1.webm` |
| 2072 | `dist/audio/land-metal-1.webm` |
| 2058 | `dist/assets/revive-DEPMuF-w.js` |
| 2043 | `dist/audio/step-tile-2.webm` |
| 2040 | `dist/audio/p9-mag-out-1.webm` |
| 2039 | `dist/audio/step-wood-1.webm` |
| 2037 | `dist/assets/gpuTimer-Pco_HASh.js` |
| 2036 | `dist/audio/knife-flesh-3.mp3` |
| 2036 | `dist/audio/ui-back-2.mp3` |
| 2036 | `dist/audio/ui-back-4.mp3` |
| 2036 | `dist/audio/ui-error-1.mp3` |
| 2009 | `dist/audio/belt-box-on-2.webm` |
| 2002 | `dist/audio/step-soft-5.webm` |
| 1999 | `dist/assets/onboarding-DiNEZ1s2.js` |
| 1999 | `dist/audio/belt-open-2.webm` |
| 1995 | `dist/assets/matchReport-BXAfYfv5.css.br` |
| 1993 | `dist/audio/ads-in-3.webm` |
| 1993 | `dist/audio/sting-announce-3.webm` |
| 1987 | `dist/audio/shell-insert-2.webm` |
| 1981 | `dist/assets/medals-DElE-iGU.js` |
| 1960 | `dist/audio/ads-out-3.webm` |
| 1940 | `dist/audio/ads-out-2.mp3` |
| 1940 | `dist/audio/belt-box-on-1.mp3` |
| 1940 | `dist/audio/crack-1.mp3` |
| 1940 | `dist/audio/crack-2.mp3` |
| 1940 | `dist/audio/crack-3.mp3` |
| 1940 | `dist/audio/crack-4.mp3` |
| 1940 | `dist/audio/imp-soft-1.mp3` |
| 1940 | `dist/audio/knife-concrete-2.mp3` |
| 1940 | `dist/audio/land-concrete-1.mp3` |
| 1940 | `dist/audio/land-concrete-2.mp3` |
| 1940 | `dist/audio/rifle-mag-in-2.mp3` |
| 1940 | `dist/audio/shell-insert-1.mp3` |
| 1940 | `dist/audio/shell-insert-4.mp3` |
| 1940 | `dist/audio/step-concrete-6.mp3` |
| 1940 | `dist/audio/step-metal-1.mp3` |
| 1940 | `dist/audio/step-metal-2.mp3` |
| 1940 | `dist/audio/step-metal-3.mp3` |
| 1940 | `dist/audio/step-metal-6.mp3` |
| 1940 | `dist/audio/step-soft-1.mp3` |
| 1940 | `dist/audio/step-soft-3.mp3` |
| 1940 | `dist/audio/step-soft-4.mp3` |
| 1940 | `dist/audio/step-soft-6.mp3` |
| 1940 | `dist/audio/step-tile-2.mp3` |
| 1940 | `dist/audio/step-tile-5.mp3` |
| 1940 | `dist/audio/step-wood-4.mp3` |
| 1940 | `dist/audio/step-wood-6.mp3` |
| 1929 | `dist/assets/panelVending-4RD4w7iq.css` |
| 1926 | `dist/audio/medal-headshot-3.webm` |
| 1914 | `dist/audio/ads-in-2.webm` |
| 1911 | `dist/audio/sting-score-2.webm` |
| 1894 | `dist/audio/land-tile-2.webm` |
| 1876 | `dist/audio/streak-3-1.webm` |
| 1855 | `dist/audio/knife-wood-2.webm` |
| 1829 | `dist/audio/bolt-mag-out-2.webm` |
| 1816 | `dist/audio/streak-3-2.webm` |
| 1812 | `dist/audio/knife-wood-3.webm` |
| 1808 | `dist/audio/knife-stab-1.webm` |
| 1792 | `dist/audio/ads-out-1.webm` |
| 1785 | `dist/audio/ui-toggle-4.webm` |
| 1783 | `dist/audio/knife-concrete-3.webm` |
| 1768 | `dist/art/arsenal/finish-arctic.webp` |
| 1767 | `dist/audio/streak-7-3.webm` |
| 1762 | `dist/assets/bounty-BbHgPxL2.js` |
| 1761 | `dist/audio/step-wood-3.webm` |
| 1752 | `dist/audio/pistol-charge-2.webm` |
| 1748 | `dist/audio/bolt-mag-in-1.mp3` |
| 1748 | `dist/audio/bolt-mag-out-2.mp3` |
| 1748 | `dist/audio/rifle-mag-in-1.mp3` |
| 1748 | `dist/audio/rifle-mag-out-1.mp3` |
| 1748 | `dist/audio/shell-insert-2.mp3` |
| 1748 | `dist/audio/smg-mag-in-2.mp3` |
| 1748 | `dist/audio/step-concrete-5.mp3` |
| 1748 | `dist/audio/step-metal-4.mp3` |
| 1748 | `dist/audio/step-metal-5.mp3` |
| 1748 | `dist/audio/step-soft-2.mp3` |
| 1748 | `dist/audio/step-tile-3.mp3` |
| 1748 | `dist/audio/step-tile-4.mp3` |
| 1748 | `dist/audio/step-wood-5.mp3` |
| 1748 | `dist/audio/ui-back-1.mp3` |
| 1748 | `dist/audio/ui-back-3.mp3` |
| 1748 | `dist/audio/ui-toggle-4.mp3` |
| 1738 | `dist/audio/dry-pistol-3.webm` |
| 1734 | `dist/audio/streak-2-2.webm` |
| 1729 | `dist/assets/medals-whlKYSyk.css` |
| 1725 | `dist/audio/pistol-charge-1.webm` |
| 1719 | `dist/audio/rifle-release-1.webm` |
| 1717 | `dist/assets/bomb-gQDjcByz.css` |
| 1711 | `dist/audio/ui-xp-1.webm` |
| 1707 | `dist/assets/zombies-CKUr5OyD.css` |
| 1700 | `dist/audio/sting-score-3.mp3` |
| 1700 | `dist/audio/ui-complete-2.mp3` |
| 1700 | `dist/audio/ui-complete-3.webm` |
| 1680 | `dist/audio/step-concrete-1.webm` |
| 1667 | `dist/audio/shell-insert-3.webm` |
| 1662 | `dist/art/arsenal/finish-sand.webp` |
| 1662 | `dist/audio/rifle-mag-out-1.webm` |
| 1661 | `dist/audio/rifle-release-2.webm` |
| 1660 | `dist/audio/ads-out-2.webm` |
| 1655 | `dist/icon-192.png` |
| 1654 | `dist/audio/knife-concrete-2.webm` |
| 1654 | `dist/audio/step-soft-4.webm` |
| 1650 | `dist/audio/rifle-mag-out-2.webm` |
| 1649 | `dist/audio/streak-3-3.webm` |
| 1638 | `dist/audio/step-metal-1.webm` |
| 1630 | `dist/audio/bolt-mag-in-2.webm` |
| 1629 | `dist/audio/bolt-mag-out-1.webm` |
| 1627 | `dist/audio/step-metal-3.webm` |
| 1626 | `dist/audio/rifle-mag-in-2.webm` |
| 1619 | `dist/audio/step-wood-6.webm` |
| 1615 | `dist/assets/preload-helper-7y9sWmk5.js` |
| 1615 | `dist/audio/step-soft-3.webm` |
| 1611 | `dist/audio/step-soft-1.webm` |
| 1611 | `dist/audio/step-wood-4.webm` |
| 1610 | `dist/art/arsenal/finish-olive.webp` |
| 1609 | `dist/audio/step-concrete-6.webm` |
| 1606 | `dist/audio/step-metal-2.webm` |
| 1605 | `dist/audio/step-tile-5.webm` |
| 1589 | `dist/audio/streak-2-3.webm` |
| 1573 | `dist/audio/step-soft-6.webm` |
| 1570 | `dist/art/arsenal/finish-slate.webp` |
| 1568 | `dist/audio/streak-2-1.webm` |
| 1562 | `dist/audio/belt-box-on-1.webm` |
| 1560 | `dist/audio/step-metal-6.webm` |
| 1556 | `dist/audio/belt-box-off-1.mp3` |
| 1556 | `dist/audio/bolt-mag-out-1.mp3` |
| 1556 | `dist/audio/dry-pistol-3.mp3` |
| 1556 | `dist/audio/knife-concrete-1.mp3` |
| 1556 | `dist/audio/rifle-mag-out-2.mp3` |
| 1556 | `dist/audio/smg-mag-out-2.mp3` |
| 1556 | `dist/audio/step-concrete-1.mp3` |
| 1556 | `dist/audio/step-concrete-2.mp3` |
| 1556 | `dist/audio/step-concrete-4.mp3` |
| 1556 | `dist/audio/step-wood-2.mp3` |
| 1541 | `dist/audio/step-metal-4.webm` |
| 1525 | `dist/audio/step-tile-3.webm` |
| 1522 | `dist/assets/steel_corrugated-512-normal-Dt7HtPn9.webp` |
| 1520 | `dist/audio/rifle-mag-in-1.webm` |
| 1516 | `dist/audio/bolt-mag-in-1.webm` |
| 1515 | `dist/audio/step-soft-2.webm` |
| 1514 | `dist/audio/step-metal-5.webm` |
| 1510 | `dist/assets/bounty-CZVx_8_y.css` |
| 1501 | `dist/audio/shell-insert-4.webm` |
| 1497 | `dist/audio/smg-mag-in-2.webm` |
| 1474 | `dist/audio/step-tile-4.webm` |
| 1466 | `dist/audio/ui-unlock-1.webm` |
| 1460 | `dist/audio/ui-click-1.mp3` |
| 1460 | `dist/audio/ui-click-2.mp3` |
| 1458 | `dist/audio/ui-hover-2.webm` |
| 1456 | `dist/audio/ui-tick-1.webm` |
| 1452 | `dist/audio/dry-rifle-3.webm` |
| 1451 | `dist/licenses/index.html` |
| 1424 | `dist/assets/steel_corrugated-1024-orm-ef5WHLdB.webp` |
| 1418 | `dist/audio/step-concrete-5.webm` |
| 1410 | `dist/audio/ui-tick-2.webm` |
| 1409 | `dist/audio/knife-concrete-1.webm` |
| 1409 | `dist/audio/ui-hover-3.webm` |
| 1402 | `dist/assets/city_pavement-1024-orm-CyXvylQB.webp` |
| 1395 | `dist/assets/objective-DbVUiv67.css` |
| 1395 | `dist/audio/dry-pistol-1.webm` |
| 1395 | `dist/audio/ui-click-2.webm` |
| 1393 | `dist/assets/main-DEoMD1uC.css` |
| 1389 | `dist/audio/step-wood-5.webm` |
| 1388 | `dist/audio/step-concrete-4.webm` |
| 1376 | `dist/assets/city_concrete-1024-orm-CXYaDFXz.webp` |
| 1364 | `dist/audio/step-concrete-3.mp3` |
| 1350 | `dist/licenses/phosphor.txt` |
| 1346 | `dist/audio/dry-rifle-2.webm` |
| 1344 | `dist/audio/ui-click-1.webm` |
| 1324 | `dist/audio/smg-mag-out-2.webm` |
| 1315 | `dist/audio/sting-score-1.webm` |
| 1307 | `dist/assets/controls-BwLUBjVI.js` |
| 1291 | `dist/audio/belt-box-off-1.webm` |
| 1291 | `dist/audio/dry-pistol-2.webm` |
| 1283 | `dist/audio/step-wood-2.webm` |
| 1274 | `dist/audio/step-concrete-2.webm` |
| 1250 | `dist/assets/site-tnWuN8nU.js` |
| 1250 | `dist/audio/step-concrete-3.webm` |
| 1211 | `dist/assets/revive-Dvzr_YHS.css` |
| 1198 | `dist/audio/dry-rifle-1.webm` |
| 1196 | `dist/apple-touch-icon.png` |
| 1172 | `dist/audio/dry-pistol-1.mp3` |
| 1172 | `dist/audio/dry-pistol-2.mp3` |
| 1172 | `dist/audio/dry-rifle-2.mp3` |
| 1172 | `dist/audio/ui-hover-1.mp3` |
| 1172 | `dist/audio/ui-hover-2.mp3` |
| 1172 | `dist/audio/ui-hover-3.mp3` |
| 1172 | `dist/audio/ui-tick-1.mp3` |
| 1172 | `dist/audio/ui-tick-2.mp3` |
| 1168 | `dist/audio/sting-score-3.webm` |
| 1127 | `dist/audio/ui-hover-1.webm` |
| 1097 | `dist/assets/outcomeMoment-Cy7gNWyM.js` |
| 1075 | `dist/audio/ui-complete-2.webm` |
| 980 | `dist/audio/dry-rifle-1.mp3` |
| 980 | `dist/audio/dry-rifle-3.mp3` |
| 964 | `dist/assets/steel_plate-512-normal-IUX8CPd3.webp` |
| 948 | `dist/art/arsenal/finish-stock.webp` |
| 922 | `dist/art/arsenal/finish-obsidian.webp` |
| 922 | `dist/assets/granite_block-1024-normal-Cij_cZSj.webp` |
| 897 | `dist/assets/botplay-BTXSvWl3.js` |
| 897 | `dist/brand/wordmark.svg` |
| 874 | `dist/assets/siteBeacon-ChHdICES.js` |
| 866 | `dist/assets/homeMode-BwAxLanv.js` |
| 842 | `dist/assets/granite_block-512-orm-CDsiKVX_.webp` |
| 831 | `dist/assets/killcam-DZE_Rpyg.js` |
| 812 | `dist/assets/city_asphalt-512-orm-CsVuhvk8.webp` |
| 790 | `dist/assets/site-D1Y3lWlZ.css` |
| 758 | `dist/models/soldier/LICENSE.txt` |
| 712 | `dist/assets/quarry_ground-512-orm-Cy0W4bTL.webp` |
| 676 | `dist/assets/granite-512-orm-DAAhMILi.webp` |
| 656 | `dist/site.webmanifest` |
| 644 | `dist/assets/bluestone-htG5M6iY.js` |
| 620 | `dist/assets/cordon-D1AJV0yJ.js` |
| 525 | `dist/brand/logo-mark.svg` |
| 525 | `dist/favicon.svg` |
| 518 | `dist/music/manifest.json` |
| 514 | `dist/assets/knifeLab-DcdE2yGl.js` |
| 384 | `dist/assets/city_concrete-512-normal-Bm47DemG.webp` |
| 346 | `dist/assets/city_concrete-512-orm-BwUH4HEu.webp` |
| 332 | `dist/assets/quarry_gravel-512-orm-D_qEikKl.webp` |
| 310 | `dist/assets/city_pavement-512-orm-CFtIMbuH.webp` |
| 282 | `dist/assets/knifeStyle-CHFWtYeQ.js` |
| 270 | `dist/assets/steel_corrugated-512-orm-ChV-Igll.webp` |
| 255 | `dist/assets/menuNav-BZ4e2D2_.js` |
| 248 | `dist/assets/granite_block-512-normal-8aN74N1K.webp` |
| 217 | `dist/assets/modeGoal-60N-r-lf.js` |
| 158 | `dist/assets/rolldown-runtime-DK3Fl9T5.js` |
| 146 | `dist/music/tempo.json` |

Totals: **1444 files, 52090106 bytes**.

---

## Appendix F. Every opening on every map (builder census, §3/§23 evidence)

Every `MapDef.openings` entry built this session. Coordinates per `shared/maps/shapes.js:70-81`: `y` is the opening **centre** (`y + (sill+head)/2`), `height = head − sill`, so sill = y − height/2 and head = y + height/2 (absolute metres). Player hull is 0.70 m wide; crouch height 1.2 m — a window whose clear height ≤ 1.2 m admits no crouched body (zero clearance at exactly 1.2). `clip` is a builder-time flag and is not retained on built openings, so clipped windows (§3.3) cannot be enumerated from MapDef — they appear here as ordinary windows.

| map | kind | x | centre y | z | width | height | sill | head | flag |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| drydock | window | -4 | 1.6 | -16.875 | 1.6 | 1.2 | 1 | 2.2 | at/below crouch clearance |
| drydock | door | 0 | 1.1 | -16.875 | 1.6 | 2.2 | 0 | 2.2 |  |
| drydock | window | 4 | 1.6 | -16.875 | 1.6 | 1.2 | 1 | 2.2 | at/below crouch clearance |
| drydock | door | -4 | 1.2 | -8.625 | 1.5 | 2.4 | 0 | 2.4 |  |
| drydock | window | 0 | 1.6 | -8.625 | 1.8 | 1.2 | 1 | 2.2 | at/below crouch clearance |
| drydock | door | 4 | 1.2 | -8.625 | 1.5 | 2.4 | 0 | 2.4 |  |
| drydock | door | -5 | 4.4 | -16.875 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| drydock | window | -1.6 | 4.7 | -16.875 | 2.2 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | window | 1.6 | 4.7 | -16.875 | 2.2 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | door | 5 | 4.4 | -16.875 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| drydock | window | -4.2 | 4.7 | -8.625 | 1.8 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | window | 4.2 | 4.7 | -8.625 | 1.8 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | window | -6.875 | 4.7 | -13.4 | 1.4 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | window | 6.875 | 4.7 | -13.4 | 1.4 | 1.2 | 4.1 | 5.3 | at/below crouch clearance |
| drydock | door | -21 | 1.45 | 15.1 | 4 | 2.9 | 0 | 2.9 |  |
| drydock | door | 0 | 1.45 | 15.1 | 4 | 2.9 | 0 | 2.9 |  |
| drydock | door | 21 | 1.45 | 15.1 | 4 | 2.9 | 0 | 2.9 |  |
| drydock | window | -27 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | -21 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | -9 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | -3 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | 3 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | 9 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | 21 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | window | 27 | 4.9 | 15.1 | 3 | 1.4 | 4.2 | 5.6 |  |
| drydock | door | -32.9 | 1.05 | 17.4 | 1.2 | 2.1 | 0 | 2.1 |  |
| drydock | window | -32.9 | 4.9 | 22.5 | 2.4 | 1.4 | 4.2 | 5.6 |  |
| drydock | door | -32.9 | 1.4 | 36 | 2.6 | 2.8 | 0 | 2.8 |  |
| drydock | window | -32.9 | 4.9 | 39.7 | 2.4 | 1.4 | 4.2 | 5.6 |  |
| drydock | door | -6 | 1.2 | 16.84 | 1.4 | 2.4 | 0 | 2.4 |  |
| drydock | door | -10.73 | 1.2 | 18.34 | 1.3 | 2.4 | 0 | 2.4 |  |
| drydock | window | -7.98 | 1.5 | 18.34 | 1.6 | 1 | 1 | 2 | at/below crouch clearance |
| drydock | door | -4.5 | 4.4 | -12.4 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| drydock | door | -2.2 | 4.4 | -9.575 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| drydock | door | 32.9 | 1.05 | 17.4 | 1.2 | 2.1 | 0 | 2.1 |  |
| drydock | window | 32.9 | 4.9 | 22.5 | 2.4 | 1.4 | 4.2 | 5.6 |  |
| drydock | door | 32.9 | 1.4 | 36 | 2.6 | 2.8 | 0 | 2.8 |  |
| drydock | window | 32.9 | 4.9 | 39.7 | 2.4 | 1.4 | 4.2 | 5.6 |  |
| drydock | door | 6 | 1.2 | 16.84 | 1.4 | 2.4 | 0 | 2.4 |  |
| drydock | door | 10.73 | 1.2 | 18.34 | 1.3 | 2.4 | 0 | 2.4 |  |
| drydock | window | 7.98 | 1.5 | 18.34 | 1.6 | 1 | 1 | 2 | at/below crouch clearance |
| drydock | door | 4.5 | 4.4 | -12.4 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| drydock | door | 2.2 | 4.4 | -9.575 | 1.4 | 2.4 | 3.2 | 5.6 |  |
| sandhaven | door | -39.25 | 1.25 | -27 | 2.4 | 2.5 | 0 | 2.5 |  |
| sandhaven | door | -39.25 | 1.6 | 0 | 3.5 | 3.2 | 0 | 3.2 |  |
| sandhaven | door | -39.25 | 1.65 | 27 | 3.5 | 3.3 | 0 | 3.3 |  |
| sandhaven | door | -39.25 | 1.2 | 36 | 2 | 2.4 | 0 | 2.4 |  |
| sandhaven | door | -46.8 | 1.7 | -18.25 | 2.6 | 3.4 | 0 | 3.4 |  |
| sandhaven | door | -42.7 | 1.7 | 18.25 | 2.6 | 3.4 | 0 | 3.4 |  |
| sandhaven | window | -33.5 | 1.55 | -32.375 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -28 | 1.05 | -32.375 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -27 | 1.55 | -19.125 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | window | -36.375 | 1.55 | -30.3 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -36.375 | 1.05 | -22.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | -25.125 | 1.05 | -29.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -25.125 | 1.55 | -22.5 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -31.25 | 1.05 | -26 | 1.3 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | -29.6 | 3.55 | -19.125 | 1.2 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | -25.125 | 3.55 | -27 | 1.3 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | -25.125 | 3.55 | -20.1 | 1.3 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | -12.75 | 1.05 | -28.875 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -8.5 | 1.55 | -19.125 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -5.75 | 1.05 | -19.125 | 1.4 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -14.375 | 1.55 | -23 | 1 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | window | -3.625 | 1.55 | -26 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -3.625 | 1.05 | -22.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | -12.75 | 4.25 | -24.875 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | door | -5.25 | 4.25 | -24.875 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | window | -12 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -9 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -6 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -14.375 | 4.75 | -22 | 1 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -3.625 | 4.75 | -22 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | door | -14.375 | 3.65 | -27 | 1.3 | 0.9 | 3.2 | 4.1 |  |
| sandhaven | window | -29 | 1.55 | -6.875 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -32.875 | 1.05 | -4 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -25.125 | 1.55 | -5.3 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -25.125 | 1.05 | -1 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | -29 | 4.75 | -6.875 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -26.5 | 4.75 | 4.875 | 1.2 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -25.125 | 4.75 | -4.5 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | -25.125 | 4.75 | -1.5 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | door | -25.125 | 4.25 | 2.6 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | door | -11 | 1.15 | 17.125 | 1.6 | 2.3 | 0 | 2.3 |  |
| sandhaven | window | -7.4 | 1.55 | 17.125 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | -7.8 | 1.2 | 22.875 | 1.8 | 2.4 | 0 | 2.4 |  |
| sandhaven | door | -5.125 | 1.05 | 19.2 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | -29 | 1.45 | 31.5 | 3.2 | 2.9 | 0 | 2.9 |  |
| sandhaven | door | 39.25 | 1.25 | -27 | 2.4 | 2.5 | 0 | 2.5 |  |
| sandhaven | door | 39.25 | 1.6 | 0 | 3.5 | 3.2 | 0 | 3.2 |  |
| sandhaven | door | 39.25 | 1.65 | 27 | 3.5 | 3.3 | 0 | 3.3 |  |
| sandhaven | door | 39.25 | 1.2 | 36 | 2 | 2.4 | 0 | 2.4 |  |
| sandhaven | door | 46.8 | 1.7 | -18.25 | 2.6 | 3.4 | 0 | 3.4 |  |
| sandhaven | door | 42.7 | 1.7 | 18.25 | 2.6 | 3.4 | 0 | 3.4 |  |
| sandhaven | window | 33.5 | 1.55 | -32.375 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 28 | 1.05 | -32.375 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 27 | 1.55 | -19.125 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | window | 36.375 | 1.55 | -30.3 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 36.375 | 1.05 | -22.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | 25.125 | 1.05 | -29.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 25.125 | 1.55 | -22.5 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 31.25 | 1.05 | -26 | 1.3 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | 29.6 | 3.55 | -19.125 | 1.2 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | 25.125 | 3.55 | -27 | 1.3 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | 25.125 | 3.55 | -20.1 | 1.3 | 0.7 | 3.2 | 3.9 |  |
| sandhaven | door | 12.75 | 1.05 | -28.875 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 8.5 | 1.55 | -19.125 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 5.75 | 1.05 | -19.125 | 1.4 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 14.375 | 1.55 | -23 | 1 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | window | 3.625 | 1.55 | -26 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 3.625 | 1.05 | -22.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | 12.75 | 4.25 | -24.875 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | door | 5.25 | 4.25 | -24.875 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | window | 12 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 9 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 6 | 4.75 | -19.125 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 14.375 | 4.75 | -22 | 1 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 3.625 | 4.75 | -22 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | door | 14.375 | 3.65 | -27 | 1.3 | 0.9 | 3.2 | 4.1 |  |
| sandhaven | window | 29 | 1.55 | -6.875 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 32.875 | 1.05 | -4 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 25.125 | 1.55 | -5.3 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 25.125 | 1.05 | -1 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | window | 29 | 4.75 | -6.875 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 26.5 | 4.75 | 4.875 | 1.2 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 25.125 | 4.75 | -4.5 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | window | 25.125 | 4.75 | -1.5 | 1.3 | 1.1 | 4.2 | 5.3 | at/below crouch clearance |
| sandhaven | door | 25.125 | 4.25 | 2.6 | 1.1 | 2.1 | 3.2 | 5.3 |  |
| sandhaven | door | 11 | 1.15 | 17.125 | 1.6 | 2.3 | 0 | 2.3 |  |
| sandhaven | window | 7.4 | 1.55 | 17.125 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| sandhaven | door | 7.8 | 1.2 | 22.875 | 1.8 | 2.4 | 0 | 2.4 |  |
| sandhaven | door | 5.125 | 1.05 | 19.2 | 1.2 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | 29 | 1.45 | 31.5 | 3.2 | 2.9 | 0 | 2.9 |  |
| sandhaven | door | 0 | 1.4 | 17.125 | 2.6 | 2.8 | 0 | 2.8 |  |
| sandhaven | door | -3.3 | 1.05 | 21.375 | 1.4 | 2.1 | 0 | 2.1 |  |
| sandhaven | door | 3.3 | 1.05 | 21.375 | 1.4 | 2.1 | 0 | 2.1 |  |
| railyard | door | -3.5 | 1.075 | -0.84 | 1.8 | 2.15 | 0 | 2.15 |  |
| railyard | window | 0 | 4.675 | -0.84 | 3.2 | 0.95 | 4.2 | 5.15 | at/below crouch clearance |
| railyard | door | 3.5 | 1.075 | -0.84 | 1.8 | 2.15 | 0 | 2.15 |  |
| railyard | door | -3.5 | 1.075 | 6.84 | 1.8 | 2.15 | 0 | 2.15 |  |
| railyard | window | 0 | 4.675 | 6.84 | 2.6 | 1.05 | 4.15 | 5.2 | at/below crouch clearance |
| railyard | door | 3.5 | 1.075 | 6.84 | 1.8 | 2.15 | 0 | 2.15 |  |
| railyard | door | -5.64 | 2.7 | 1.82 | 3 | 5.4 | 0 | 5.4 |  |
| railyard | door | 5.64 | 2.7 | 1.82 | 3 | 5.4 | 0 | 5.4 |  |
| railyard | door | -29.75 | 1.05 | 14.15 | 3.4 | 2.1 | 0 | 2.1 |  |
| railyard | door | -17.75 | 1.05 | 14.15 | 3.4 | 2.1 | 0 | 2.1 |  |
| railyard | door | 0 | 1.05 | 14.15 | 7 | 2.1 | 0 | 2.1 |  |
| railyard | door | 17.75 | 1.05 | 14.15 | 3.4 | 2.1 | 0 | 2.1 |  |
| railyard | door | 29.75 | 1.05 | 14.15 | 3.4 | 2.1 | 0 | 2.1 |  |
| railyard | door | -35.975 | 2.4 | 19.5 | 8.6 | 4.8 | 0 | 4.8 |  |
| railyard | door | 35.975 | 2.4 | 19.5 | 8.6 | 4.8 | 0 | 4.8 |  |
| railyard | door | -38 | 1.05 | -26 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | -38 | 1.05 | -2 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | -38 | 1.05 | 22 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | -45.2 | 1.05 | -32.8 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -45.2 | 1.05 | -9 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -45.2 | 1.05 | 15 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -45.2 | 1.05 | 19.2 | 2.8 | 2.1 | 0 | 2.1 |  |
| railyard | door | -45.2 | 1.05 | 30 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -36.95 | 1.05 | -14.3 | 1.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | -29.75 | 1.05 | -14.3 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -15.75 | 1.05 | -14.3 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -36.95 | 1.05 | 12.25 | 1.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | -29.75 | 1.05 | 12.25 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | -15.75 | 1.05 | 12.25 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 38 | 1.05 | -26 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | 38 | 1.05 | -2 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | 38 | 1.05 | 22 | 3.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | 45.2 | 1.05 | -32.8 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 45.2 | 1.05 | -9 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 45.2 | 1.05 | 15 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 45.2 | 1.05 | 19.2 | 2.8 | 2.1 | 0 | 2.1 |  |
| railyard | door | 45.2 | 1.05 | 30 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 36.95 | 1.05 | -14.3 | 1.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | 29.75 | 1.05 | -14.3 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 15.75 | 1.05 | -14.3 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 36.95 | 1.05 | 12.25 | 1.6 | 2.1 | 0 | 2.1 |  |
| railyard | door | 29.75 | 1.05 | 12.25 | 3.2 | 2.1 | 0 | 2.1 |  |
| railyard | door | 15.75 | 1.05 | 12.25 | 3.2 | 2.1 | 0 | 2.1 |  |
| bluestone | door | -5 | 1.2 | -19.8 | 1.6 | 2.4 | 0 | 2.4 |  |
| bluestone | door | 5 | 1.2 | -19.8 | 1.6 | 2.4 | 0 | 2.4 |  |
| bluestone | door | -6.6 | 1.2 | -6.2 | 1.6 | 2.4 | 0 | 2.4 |  |
| bluestone | door | 6.6 | 1.2 | -6.2 | 1.6 | 2.4 | 0 | 2.4 |  |
| bluestone | window | -7.8 | 4.8 | -17 | 2 | 1.2 | 4.2 | 5.4 | at/below crouch clearance |
| bluestone | door | -7.8 | 1.45 | -13 | 6 | 2.9 | 0 | 2.9 |  |
| bluestone | window | 7.8 | 4.8 | -17 | 2 | 1.2 | 4.2 | 5.4 | at/below crouch clearance |
| bluestone | door | 7.8 | 1.45 | -13 | 6 | 2.9 | 0 | 2.9 |  |
| foundry | door | -10 | 2.5 | -7 | 4 | 5 | 0 | 5 |  |
| foundry | door | -10 | 1.2 | 4 | 2 | 2.4 | 0 | 2.4 |  |
| foundry | door | 10 | 2.5 | -7 | 4 | 5 | 0 | 5 |  |
| foundry | door | 10 | 1.2 | 4 | 2 | 2.4 | 0 | 2.4 |  |
| foundry | door | -46 | 1.5 | -31 | 3 | 3 | 0 | 3 |  |
| foundry | door | -36 | 1.7 | 16 | 4 | 3.4 | 0 | 3.4 |  |
| foundry | door | -30 | 5.57 | 3 | 2 | 2.46 | 4.34 | 6.8 |  |
| foundry | door | -31.4 | 5.6 | 8 | 1.8 | 2.4 | 4.4 | 6.8 |  |
| foundry | door | 46 | 1.5 | -31 | 3 | 3 | 0 | 3 |  |
| foundry | door | 36 | 1.7 | 16 | 4 | 3.4 | 0 | 3.4 |  |
| foundry | door | 30 | 5.57 | 3 | 2 | 2.46 | 4.34 | 6.8 |  |
| foundry | door | 31.4 | 5.6 | 8 | 1.8 | 2.4 | 4.4 | 6.8 |  |
| beacon | door | -27 | 1.08 | -23.9 | 1.5 | 2.2 | -0.02 | 2.18 |  |
| beacon | door | -24.5 | 1.08 | -14.1 | 1.5 | 2.2 | -0.02 | 2.18 |  |
| beacon | window | -30.9 | 1.53 | -18 | 1.6 | 1.1 | 0.98 | 2.08 | at/below crouch clearance |
| beacon | window | -19.1 | 1.53 | -19 | 1.6 | 1.1 | 0.98 | 2.08 | at/below crouch clearance |
| beacon | window | -23 | 4.87 | -23.9 | 1.6 | 1.1 | 4.32 | 5.42 | at/below crouch clearance |
| beacon | window | -28 | 4.87 | -14.1 | 1.6 | 1.1 | 4.32 | 5.42 | at/below crouch clearance |
| beacon | window | -30.9 | 4.87 | -20 | 1.6 | 1.1 | 4.32 | 5.42 | at/below crouch clearance |
| beacon | door | -19.1 | 4.42 | -20 | 1.8 | 2.2 | 3.32 | 5.52 |  |
| beacon | door | 24 | -1.5 | 14 | 8 | 7 | -5 | 2 |  |
| beacon | door | -27 | 1.15 | -24.375 | 1.5 | 2.3 | 0 | 2.3 |  |
| beacon | door | -25.175 | 1.15 | -26.8 | 1.6 | 2.3 | 0 | 2.3 |  |
| graveyard | door | 0 | 1.3 | 6 | 2.8 | 2.6 | 0 | 2.6 |  |
| graveyard | window | -8 | 2.3 | -2 | 2.4 | 2.6 | 1 | 3.6 |  |
| graveyard | window | 8 | 2.3 | -2 | 2.4 | 2.6 | 1 | 3.6 |  |
| graveyard | door | 10 | 1.3 | -10 | 2.8 | 2.6 | 0 | 2.6 |  |
| graveyard | door | 10 | 1.3 | 10 | 2.8 | 2.6 | 0 | 2.6 |  |
| graveyard | door | 19 | 1.3 | 0 | 2.8 | 2.6 | 0 | 2.6 |  |
| graveyard | door | 28 | 1.3 | -10 | 2.8 | 2.6 | 0 | 2.6 |  |
| graveyard | door | 28 | 1.3 | 10 | 2.8 | 2.6 | 0 | 2.6 |  |
| testrange | door | 10 | 1.05 | -5.125 | 1.2 | 2.1 | 0 | 2.1 |  |
| testrange | window | 14.5 | 1.55 | -5.125 | 1.6 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| testrange | window | 8.125 | 1.55 | -11 | 1.2 | 1.1 | 1 | 2.1 | at/below crouch clearance |
| testrange | door | 8.125 | 1.05 | -7.5 | 1.2 | 2.1 | 0 | 2.1 |  |
| testrange | window | 10.5 | 4.65 | -5.125 | 1.6 | 1.1 | 4.1 | 5.2 | at/below crouch clearance |
| testrange | window | 15 | 4.65 | -5.125 | 1.6 | 1.1 | 4.1 | 5.2 | at/below crouch clearance |
| testrange | window | 8.125 | 4.65 | -8.5 | 1.8 | 1.1 | 4.1 | 5.2 | at/below crouch clearance |
| testrange | window | -11 | 1.55 | 12 | 1.4 | 1.1 | 1 | 2.1 | at/below crouch clearance |

Total openings: **226**; flagged (window clear height ≤ 1.2 m crouch hull): **64**. Cordon contributes zero rows (see §23.1).

## Appendix G. Weapons, unlocks and prices (computed tables)

### Weapons (`WEAPON_LIST`, read in full this audit)

| id | name | class | fire | mag | rpm | dmg near→far | reload (s) | ads (s) | loudness | soundClass | holdPose | action |
|---|---|---|---|---:|---:|---|---:|---:|---:|---|---|---|
| kr7 | KR-7 | ar | auto | 30 | 720 | 30→22 | 2.1 | 0.24 | 70 | ar | rifle | bolt |
| warden | Warden-H | br | semi | 20 | 380 | 55→44 | 2.4 | 0.3 | 80 | br | rifle | bolt |
| vesper | Vesper-9 | smg | auto | 32 | 920 | 24→14 | 1.9 | 0.17 | 55 | smg | smg | bolt |
| hammer | Hammer-12 | shotgun | pump | 6 | 70 | 17→5 | 0 | 0.26 | 75 | shotgun | shotgun | pump |
| longbow | Longbow .338 | sniper | bolt | 5 | 45 | 110→95 | 2.9 | 0.4 | 110 | sniper | sniper | bolt_manual |
| bulwark | Bulwark | lmg | auto | 75 | 640 | 32→26 | 4.6 | 0.42 | 80 | lmg | lmg | bolt |
| p9 | P9 | pistol | semi | 15 | 420 | 34→20 | 1.5 | 0.14 | 50 | pistol | pistol | slide |
| judge | Judge .44 | revolver | semi | 6 | 180 | 70→45 | 2.6 | 0.18 | 65 | revolver | pistol | cylinder |
| meridian | Meridian .300 | dmr | semi | 10 | 240 | 62→46 | 2.6 | 0.32 | 95 | dmr | rifle | bolt |
| cinder | Cinder-12 | shotgun | semi | 6 | 180 | 16→4 | 0 | 0.24 | 78 | shotgun | shotgun | bolt |
| mantis | Mantis .45 | pistol | auto | 20 | 900 | 22→16 | 1.9 | 0.17 | 58 | pistol | pistol | slide |
| hydra | Hydra RPG | launcher | semi | 1 | 60 | 260→60 | 2.1 | 0.35 | 80 | shotgun | rifle | bolt |

### Unlock catalogue (`UNLOCKS`, 47 entries)

| level | id | kind | name | cumulative XP to reach level |
|---:|---|---|---|---:|
| 1 | stock | camo | Stock | 0 |
| 3 | sand | camo | Sand | 1720 |
| 6 | olive | camo | Olive Drab | 5290 |
| 9 | slate | camo | Slate | 10190 |
| 12 | arctic | camo | Arctic | 16560 |
| 18 | crimson | camo | Crimson | 34420 |
| 24 | cobalt | camo | Cobalt | 60150 |
| 32 | ember | camo | Ember | 108980 |
| 40 | jade | camo | Jade | 177200 |
| 50 | obsidian | camo | Obsidian | 294420 |
| 75 | gilded | camo | Gilded | 780400 |
| 100 | apex | camo | Apex | 1617020 |
| 1 | card_basic | card | Field | 0 |
| 4 | card_grid | card | Grid | 2770 |
| 8 | card_stripes | card | Hazard Stripe | 8400 |
| 14 | card_dusk | card | Dusk | 21710 |
| 20 | card_topo | card | Topo | 42060 |
| 28 | card_carbon | card | Carbon | 82340 |
| 36 | card_aurora | card | Aurora | 140470 |
| 45 | card_blueprint | card | Blueprint | 231040 |
| 60 | card_ember | card | Ember | 452740 |
| 80 | card_gold | card | Gold Leaf | 916680 |
| 1 | t_recruit | title | Recruit | 0 |
| 2 | t_rifleman | title | Rifleman | 800 |
| 5 | t_operator | title | Operator | 3960 |
| 7 | t_pointman | title | Pointman | 6770 |
| 10 | t_breacher | title | Breacher | 12140 |
| 13 | t_marksman | title | Marksman | 19040 |
| 16 | t_vanguard | title | Vanguard | 27650 |
| 22 | t_specialist | title | Specialist | 50620 |
| 26 | t_veteran | title | Veteran | 70710 |
| 30 | t_ghost | title | Ghost | 95080 |
| 35 | t_warden | title | Warden | 132120 |
| 42 | t_commander | title | Commander | 197640 |
| 55 | t_legend | title | Legend | 368060 |
| 70 | t_mythic | title | Mythic | 658160 |
| 90 | t_apex | title | Apex | 1234300 |
| 100 | t_centurion | title | Centurion | 1617020 |
| 10 | badge_10 | badge | Tier I | 12140 |
| 20 | badge_20 | badge | Tier II | 42060 |
| 30 | badge_30 | badge | Tier III | 95080 |
| 40 | badge_40 | badge | Tier IV | 177200 |
| 50 | badge_50 | badge | Tier V | 294420 |
| 60 | badge_60 | badge | Tier VI | 452740 |
| 70 | badge_70 | badge | Tier VII | 658160 |
| 80 | badge_80 | badge | Tier VIII | 916680 |
| 90 | badge_90 | badge | Tier IX | 1234300 |
| 100 | badge_100 | badge | Tier X | 1617020 |
| 5 | slot_2 | slot | Loadout slot 2 | 3960 |
| 15 | slot_3 | slot | Loadout slot 3 | 24580 |

### Level cost highlights (`xpToNext`, computed)

| from→to | xp | cumulative |
|---|---:|---:|
| 1→2 | 800 | 800 |
| 2→3 | 920 | 1720 |
| 5→6 | 1330 | 5290 |
| 9→10 | 1950 | 12140 |
| 14→15 | 2870 | 24580 |
| 19→20 | 3930 | 42060 |
| 24→25 | 5150 | 65300 |
| 31→32 | 7100 | 108980 |
| 39→40 | 9690 | 177200 |
| 49→50 | 13470 | 294420 |
| 59→60 | 17850 | 452740 |
| 74→75 | 25550 | 780400 |
| 89→90 | 34590 | 1234300 |
| 94→95 | 37910 | 1417140 |
| 99→100 | 41370 | 1617020 |

Total XP to level 100: **1617020**.

### Demolition prices (`PRICES`, the only economy mode per §16.8)

| item | credits |
|---|---:|
| p9 | 0 |
| flash | 250 |
| smoke | 300 |
| defusekit | 400 |
| mantis | 1300 |
| judge | 1400 |
| vesper | 1600 |
| kr7 | 1700 |
| hammer | 1800 |
| cinder | 2000 |
| meridian | 2200 |
| warden | 2400 |
| longbow | 2700 |
| bulwark | 2900 |


---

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
- **REFUTED:** `window.__bl` ships on public hosts (dev/loopback only,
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
  conditional `client`; GameRoom lacks it but mints an ephemeral
  `.do` `guestToken` on the first hello and sends it once).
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
