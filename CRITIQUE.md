# UNKNEEL — Adversarial Critique

*Written 2026-12-16 from full-repo read-only audits (code, UI/UX, gameplay/maps,
tests/contract), the measured `tools/ux-audit.mjs --strict` run, and live
verification. Angry on purpose: the standard is AAA, and this game calls itself
a tactical FPS. Severity: **blocker** = player cannot do the thing the screen
promises; **major** = visibly unfinished or misleading; **minor** = polish debt
that compounds. File:line is evidence, not decoration.*

> Status: complete — all four audits (UI/UX, tests/contract, gameplay/maps,
> code) are in below. Severity ordering is each audit's own.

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
