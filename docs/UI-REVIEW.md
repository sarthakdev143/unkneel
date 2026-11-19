# UNKNEEL — UI/UX & Visual Review

**Date:** 2026-11-18; **re-baselined 2026-11-19** against `main` @ `cb48b2c` — the cinematic shell is merged and owner-approved (live at `:3000`), and main now also carries Gun Game, Kill Confirmed, Railyard (dusk), touch + gamepad, brotli/immutable-cache load work, portals and pages.dev hosting.
**Scope:** `main` @ `39ab8277` and `ui-cinematic` @ `882c83c` as played on 2026-11-18 (§1–9, Appendix A); wave-1 re-baseline of every prior finding against `cb48b2c`, plus the fixes landed in Appendix B.
**Method:** full flow played end-to-end (home → quick match → TDM/FFA on drydock + sandhaven → scoreboard, pause, loadout, settings, controls, profile → post-match), plus the private-room lobby, cold and warm loads, and the `ui-cinematic` branch run against its own server. Evidence: `docs/ui-review/*.jpg` (index at the bottom).
**Goal this review serves:** the owner's stated target — the #1 browser shooter. Every recommendation below is judged against that, not against taste.

---

## 0. Executive summary

There are two games in this repo right now:

1. **`main` is a functionally excellent prototype wearing a web-app skin.** Its HUD, loadout stats, crosshair lab, lobby settings and XP itemization are deeper than anything Krunker or Shell Shockers ship. But its first three screens — landing, lobby, loading — are dark panels and white rounded cards floating over a hazy engine flyover. That is exactly why it doesn't *feel* premium: the shell speaks "SaaS dashboard", the game speaks "tactical shooter", and the world speaks "unfinished prototype".
2. **`ui-cinematic` is the premium game, already built.** Full-bleed night-ops plates, thin tracked Barlow, hairline rules, dotted leaders, gold chevrons, outlined CTAs. Played side by side, it is not a marginal improvement — it is a different product class. The eight plates in `../unkneel-art/plates/` and the six concept screens in `../unkneel-art/ui-concepts/direction-2/` are genuinely cinematic.

**The gap to #1 is therefore not a redesign. It is: merge the cinematic shell, finish its last 10%, and do the world-art pass the shell can't fake.** The menu art sets a promise the match currently doesn't keep; closing that promise gap (grade, weathering, viewmodel) is the difference between "looks like a AAA game in menus" and "is the browser game people screenshot".

What follows: the three first-impression screens in depth (§1–3), the match itself (§4), shell systems (§5), the post-match comparison (§6), what "premium" means in this category (§7), and a prioritized plan (§8).

---

## 1. Landing / home

### main — `ui-review/home.jpg`

What's there: live 3D flyover of drydock, top nav (PROFILE / LOADOUT / SETTINGS / CONTROLS), player card top-right, white rounded PLAY card left, PRIVATE ROOM / JOIN WITH CODE / PRACTICE row, daily challenges bottom-right, status + key-hint footer.

Why it doesn't feel premium:

- **The background is your worst-looking frame.** Hazy daylight flyover, washed-out grade, dashed crane cables crossing the sky, popcorn rust visible at hero size. The first screen a portal player sees is a dev flyover, not key art. Compare `ui-review/plates-contact.jpg` — the same franchise mood you already own, unused on main.
- **The only confident element is a web template.** The white rounded PLAY slab (and its DONE/RESUME/SIGN IN siblings) is the visual language of a landing page, not a shooter. It also contradicts the owner-chosen direction ("no filled CTA slabs", `AGENTS.md`).
- **No compositional spine.** Three clusters (play left, challenges right, card top-right) compete; nothing leads the eye. Premium menus have one hero and one path.
- **Microtext below the contrast floor.** "NEXT ★ BREACHER TITLE 224 XP" is nearly invisible; nav and helper greys sit on a bright sky.
- Good, keep: the UNKNEEL split wordmark, the key-hint footer (TAB/ENTER/ESC), daily challenges as a retention surface, the callsign edit affordance.

### ui-cinematic — `ui-review/cin-home.jpg`

Full-bleed squad plate, thin tracked wordmark + "TACTICAL SHOOTER | V1.0.0", left rail menu (PLAY / PRIVATE ROOM / JOIN WITH CODE / PRACTICE, then LOADOUT / PROFILE / SETTINGS / CONTROLS), gold chevron + one-line description for the selected item, challenges as hairline rows right, player card top-right. **This reads as a premium game menu.** Remaining nits, all cheap:

- **Mouse activation is inconsistent.** Clicking an *unselected* item only selects it (chevron moves); a second click or ENTER activates. PLAY (selected by default) launches on first click. A portal mouse-user clicks PRIVATE ROOM once, sees nothing happen, and leaves. Make first click select-and-activate, or activate on click always with selection following.
- **Callsign validation fires on navigation.** After merely clicking a menu item, the red helper "3 to 16 letters, digits, spaces or . - _ [ ]" appears under the empty callsign field. Validate on edit/submit, not on blur-from-nowhere.
- **Palette drift.** "PEEK & FIRE: 3 GUEST MATCHES LEFT" is green — a fourth accent outside the gold/blue/red system. Use gold or the muted step.
- **Text over the busiest art.** Daily-challenge rows and "Resets in 10h 51m" sit on soldiers/smoke midtones; the NEXT-title line is still dim. Add a local scrim or move the block into the plate's dark zone (plates 1/7 have large black areas made for this).
- **Primary-action emphasis is flat by design.** PLAY is the same size/weight as PRACTICE. The cinematic minimal direction accepts this, but consider one notch of weight or the gold chevron resting on PLAY at boot so the eye lands there first.

---

## 2. Lobby (private room)

### main — `ui-review/lobby.jpg`

Functionally the best lobby in the category: room-code hero + copy invite, roster with per-operator loadouts/ping/BOT tags/kick, open slots, join-other-team, map dropdown, 4 modes, score limit, time limit, bot count + skill, visibility, room chat, host badge. Keep every one of these features.

Visual/UX faults:

- **White-on-haze header.** Room code, PRIVATE tag, COPY INVITE LINK and the NEXT MATCH block sit on the pale flyover sky; several are barely legible.
- **Mode segment collision:** the selected "TEAM DEATHMATCH" chip overruns into "FREE-FOR-ALL" at 1366px — looks broken, not styled.
- **Your own callsign truncates to "sa…"** while YOU/HOST chips eat the row. The host's name is the one name that must never ellipsize.
- **Map selection is text-only** although per-map art exists (`client/public/keyart/*.webp`). A premium lobby shows the map plate in the picker.
- Grey filled radio chips + white START MATCH slab: same web-language clash as home.
- No mode explainer for newcomers (what is Kill Confirmed?). One line under the mode control, like the home description line.

### ui-cinematic — `ui-review/cin-lobby.jpg`

Direction-2 screen 6, realized: night-crane plate, tracked room code, mode hero, **dotted-leader settings rows**, underlined text segments instead of chips, hairline roster right with HOST/YOU/LVL tags and + INVITE slots, single-line SAY chat, gold-outlined START MATCH, key-hint footer. Premium: yes.

Remaining nits:

- Own operator still truncates ("OPER…") — same rule as main: never ellipsize your own name; drop or shrink the LVL tag first.
- Roster rows cross the plate's bright smoke/soldier zone; a right-edge scrim would settle them.
- Map/mode pickers still text-only — show the map plate thumbnail when open (assets exist).
- Mode rules/description absent here (present on home); carry the one-liner into the lobby.

---

## 3. Loading

Three different loaders exist across the two builds; only one is premium.

| Moment | main | ui-cinematic |
|---|---|---|
| Cold boot | `loading-cold.jpg`: black, old split wordmark, "PREPARING", hairline. No %, no map, no tip. | `cin-boot-loading.jpg`: **identical bare screen, old wordmark** — now inconsistent with the branch's own new thin wordmark on home. |
| Warm load (home → match) | Instant (assets cached). Good — don't add artificial delay. | Instant. Good. |
| Match load (cold/first match) | same bare PREPARING | `cin-match-loading.jpg`: **solved.** "DEPLOYING", map hero (DRYDOCK / sandhaven plate), mode + rules line, mode description, numbered TIP, progress hairline with stage label ("DRESSING THE SET") and honest %. This is direction-2 screen 5 and it works. |

Actions:

- **Unify the boot loader into the match-loader system** on ui-cinematic: new wordmark, a plate, stage label + %. The boot screen is the very first frame a portal iframe shows; today it's the weakest frame in the premium build.
- Keep the stage labels ("DRESSING THE SET") — they turn wait time into theatre. Tie them to real steps (sim, assets, `engine.precompile`) so the % never lies; precompile during this screen, never mid-frame (CONTRACT 9.x).
- Tips are a retention/teaching surface; keep them mode-aware (the assist tip shown is exactly right for TDM).

---

## 4. In-match: HUD and world

### HUD

main (`scoreboard.jpg`, `match-drydock.jpg`, `match-sandhaven.jpg`): score bar, compass, minimap, ammo block with weapon silhouette + grenade key hints, killfeed, hold-Tab scoreboard with K/D/A/score/ping and BOT/HOST tags — all solid, readable, conventional-good.

Faults (both builds unless noted):

- **Compass ticks and zone labels ("WEST GATE") are grey-on-pale-sky** in daylight maps. Raise to the muted-bright token or add a 1px shadow/scrim.
- **Minimap is a flat disc** whose base opacity shifts with the scene (near-black indoors, pale outdoors), so footprint contrast is inconsistent. Give it a constant dark base + hairline rim; keep rotation and dots.
- **Ammo warnings float mid-screen** ("LOW AMMO", "NO AMMO · X SWAP WEAPON") instead of anchoring to the ammo counter they describe.
- Crosshair default white: the settings lab previews light/dark correctly, but verify the in-game outline survives white walls at low quality.

ui-cinematic (`cin-hud.jpg`): lighter tracked numerals, "HP 78" instead of "+ 100", hairline score bars, no glass — the HUD now matches the shell's type system. Compass/minimap untouched (faults above carry over). **The world behind it is pixel-identical to main** — confirming the branch is UI-only.

### World (the actual premium gap) — `match-drydock.jpg`, `match-sandhaven.jpg`

- **Weathering decals are popcorn.** The same orange rust stamps scatter across containers, walls and trucks; on the green truck they read as blood splatter. Rust needs streak shapes, scale/rotation variance and edge-aware placement.
- **Dashed power lines** cross every sky like a rendering artifact. Continuous catenary curves; one material change, whole-frame payoff.
- **Flat light, empty sky.** No sun disc, no clouds, no grade/AO; horizon buildings are cardboard silhouettes; sandhaven brick/tile textures visibly tile.
- **Vehicles are paper props:** scribbled white windshields, unshaded salmon cranes.
- **The viewmodel is the least finished asset and the most looked-at:** single flat grey material, opaque holo-sight glass (no lens, no reticle dot), mitten hands. Edge wear, a real sight picture and glove detail buy more perceived quality than any map change.
- **Grade discontinuity:** `client/public/keyart/drydock.webp` proves the engine can render warm, composed dusk frames — the live match grade is flatter than your own marketing render, and the plates are night-ops. Pick one franchise grade (dusk/night leaning) and apply it to match, flyover and plates together. Menu art that overpromises match fidelity is the one risk of the cinematic shell; grading the match toward the plates is the mitigation.

Muzzle flash + shell ejection exist and read fine at this fidelity; add a light spill on the gun/world when firing if the budget allows.

---

## 5. Shell dialogs & systems (main, unless noted)

- **Systemic clipping bug.** Fixed-height dialogs with invisible internal scroll slice content at ordinary laptop heights (591px): pause menu's **LEAVE MATCH cut in half** (`pause-clipped.jpg`), profile weekly challenges cut mid-row (`profile.jpg`), controls' bottom descriptions cut mid-sentence, loadout sidearms below the fold (`loadout.jpg`), crosshair colour helper cut (`settings-crosshair.jpg`). Half-visible rows read as *broken*, not scrollable. One shared fix: viewport-fit dialog height + scroll-edge fade/affordance. This single change repairs five screens.
- **Sign-in dead ends.** This server has no Google auth and home says so — yet loadout slots/camos say "Sign in to keep" and profile's primary CTA is SIGN IN. Disabled locks pointing at an impossible action teach players to ignore locks. When auth is unconfigured: hide the sign-in locks or reword to local-progress/level terms.
- **Camo undersell.** Camos are ~20px circles in loadout and a small swatch in the post-match unlock card. The unlock economy is a retention pillar; show the camo **on a 3D weapon** in both places (preview stage already exists in the codebase).
- **Two keybind surfaces** (Settings→Controls tab and top-level Controls) and an ambiguous "—" chip beside every key while the header says hover-× to clear. One surface, one clear affordance.
- **Strengths to protect:** crosshair lab with light+dark previews and 10 styles; VIDEO tab's auto quality + resolution scaling and enemy-highlight option; loadout's bars *plus* real numbers (920 rpm, 10–28 m, 1.9 s reload); scoreboard layout; keyboard-first hints everywhere. These are category-leading empathy details — the cinematic reskin must not drop them (check `ui-cinematic-panels` against this list before merge).

---

## 6. Post-match: combine the two builds

- **main** (`postmatch.jpg`): best *information* design — vertical itemized XP list with multipliers, MVP card, level-up bar, unlock card, completed challenges, one dominant PLAY AGAIN.
- **ui-cinematic** (`cin-postmatch.jpg`): best *mood* — squad-into-smoke plate, thin VICTORY, hairline scoreboard and unlock/challenge rows, outlined PLAY AGAIN, LOBBY IN countdown.

Faults of the cinematic version: XP itemization becomes inline two-column chips (harder to scan than main's vertical list); right-column rows sit on the plate's brightest smoke without a scrim. **Recommendation: cinematic skin + main's vertical itemized XP list + a right-edge scrim.** That combination is the strongest post-match screen in browser gaming, full stop.

---

## 7. What "premium" means in this category, and the #1 path

The current bar: Krunker (instant load, confident blocky identity, skin culture), Shell Shockers (total cartoon cohesion), venge.io (slick neon menus). Portal players (Poki/CrazyGames, much of it mobile) decide in ~3 seconds from a thumbnail and a first frame. None of them wins on fidelity; they win on **cohesion and confidence**: every screen same grade, same type, same accent; one hero per screen; zero web-template elements; motion that feels authored.

UNKNEEL's moat is the opposite axis: **depth** — progression, camos, titles, challenges, four modes, full lobby, crosshair lab — which those games lack at launch. The #1 path is therefore:

1. **Ship the cinematic shell** (merge `ui-cinematic`, `ui-cinematic-match`, `ui-cinematic-panels` after review) so first impression matches depth.
2. **Keep the promise** with the world-art pass (§4) so minute two matches minute zero.
3. **Sell the depth** with 3D camo previews and the combined post-match (§6).
4. Then the existing backlog: mobile/touch (portal traffic), portal QA + store covers, production hardening.

A reusable acceptance checklist for any future screen: one hero; one accent (gold) + team blue/red only; hairlines and tracked caps, no filled slabs, no glass; plate or graded 3D behind, never a raw flyover; contrast floor on all microtext; scroll affordance when content overflows; keyboard *and* mouse parity; transform/opacity motion only; precompiled shaders; HD 4000 low-quality budget.

Repo hygiene notes found during review: `AGENTS.md` references `../unkneel-art/ART-PROMPTS.md`, which no longer exists (plates are already generated in `../unkneel-art/plates/`); `client/public/art/` exists on `ui-cinematic` but not on `main`. Also verified live: the `ui-cinematic` client **refuses the main server** ("Client and server builds differ") — the BUILD_ID lockstep rule works; the branch must ship client+server together.

---

## 8. Prioritized plan

**P0 — polish, CSS/copy only, no new art (days).**
1. Dialog viewport-fit + scroll affordance (fixes pause/profile/controls/loadout/crosshair clipping). Evidence: `pause-clipped.jpg`, `profile.jpg`, `loadout.jpg`.
2. Contrast floor: NEXT-title line, compass/zone labels, lobby header on haze, challenge reset timer. Token change ⇒ update CONTRACT 10.2 + `tests/shared-contract.test.js` in the same commit.
3. Main lobby: mode-segment collision; never ellipsize own callsign (both builds).
4. Anchor LOW/NO AMMO to the ammo block.
5. Sign-in locks adapt when auth unconfigured.
6. Continuous cables instead of dashed (one material).
7. Cinematic home: first-click activation, validation-on-edit, green line → gold, scrim under challenge rows.

**P1 — ship the premium shell (the big win, already built).**
8. Review + merge `ui-cinematic` / `ui-cinematic-match` / `ui-cinematic-panels` together with their server; verify §5 strengths survive the panels reskin.
9. Unify boot loader into the DEPLOYING system (new wordmark, plate, stage + %).
10. Post-match: cinematic skin + main's vertical XP list + right scrim.
11. Map plate thumbnails in lobby/loadout map pickers (assets exist).
12. Screenshot-verify every merged screen at 1366×591 and 1366×647 (repo rule 8) before calling done.

**P2 — world-art pass (keeps the menu's promise).**
13. Weathering decal rework (streaks, variance, edge-aware).
14. One franchise grade (dusk/night) across match + flyover + plates; sky sun/clouds; horizon silhouettes replaced or graded out.
15. Viewmodel: materials/edge wear, transparent sight lens + reticle, glove detail; muzzle light spill if budget allows.
16. Vehicle glass/metal response; sandhaven tiling breakup.

**P3 — sell the depth.**
17. 3D weapon preview with camo applied in loadout + post-match unlock card.
18. Podium/stage polish (corpse-near-podium and focus-bleed bugs from the backlog).

Each item: write the failing test first where behaviour changes (repo rule 5), respect CONTRACT 9.x draw-call budgets and the no-mid-frame-compile rule, and judge the screenshot yourself before merge.

---

## 9. Evidence index (`docs/ui-review/`)

| File | Screen | Key point |
|---|---|---|
| home.jpg | main landing | white slab + hazy flyover; dim NEXT line |
| lobby.jpg | main lobby | feature-complete; header contrast, mode chip collision, "sa…" |
| loading-cold.jpg | main cold boot | bare PREPARING, no %/map/tip |
| match-drydock.jpg | main TDM | muzzle flash/casings good; rust popcorn, dashed cables |
| match-sandhaven.jpg | main FFA | tiling, paper truck, flat sky; FFA leader bar good |
| scoreboard.jpg | main hold-Tab | clean table; LOW AMMO floats mid-screen |
| pause-clipped.jpg | main pause | LEAVE MATCH sliced at 591px |
| loadout.jpg | main loadout | great stats; camo circles, sign-in locks, sidearms below fold |
| settings-crosshair.jpg | main settings | crosshair lab strength; helper text clipped |
| profile.jpg | main profile | stat cards good; weekly row clipped; SIGN IN dead end |
| postmatch.jpg | main post-match | best XP itemization; white slab |
| concept-direction-2.jpg | chosen concept | the target language, six screens |
| plates-contact.jpg | generated plates | eight cinematic plates, ready to use |
| cin-home.jpg | branch landing | premium; click-select tax, green line, validation on nav |
| cin-lobby.jpg | branch lobby | dotted leaders, hairline roster; "OPER…", no map plate |
| cin-boot-loading.jpg | branch cold boot | still bare + old wordmark |
| cin-match-loading.jpg | branch match load | solved: map hero, tip, %, stage label |
| cin-hud.jpg | branch HUD | type system unified; world unchanged |
| cin-postmatch.jpg | branch post-match | mood win; XP chips less scannable; rows on bright art |

## 10. Not checked / limits

Audio design, in-match chat UX, touch/gamepad, portal SDK behaviour, mobile viewports, real Intel HD 4000 performance, and the death/respawn card (one offline+hostile tab froze while two game tabs were open; did not reproduce solo — watch-item, not a verdict). `ui-cinematic-panels` and `ui-cinematic-match` were not run live; their state is inferred from commits and must be screenshot-verified at merge. Critique is from ~25 frames at two desktop viewport sizes; motion/feel (easing, hitstop, camera shake) was not judged frame-by-frame.

---

## Appendix A — the human pass (2026-11-18, second session)

A second playthrough, first person, covering every screen including the ones §1–9 missed: join-with-code, all four settings tabs, all four profile tabs, the death card, scope picture, flashbang, chat, and the `ui-cinematic-panels` dialogs (run live headlessly against their own server). Evidence added: `join-badcode.jpg`, `profile-unlocks.jpg`, `profile-peek.jpg`, `profile-invite.jpg`, `hud-death.jpg`, `hud-scope.jpg`, `cin-loadout.jpg`, `cin-settings.jpg`, `cin-profile.jpg`.

**Arrival.** Cold boot is a black void with a wordmark and "PREPARING". I don't know what's loading, how far along it is, or what I'm about to play. On a slow machine this is the whole first impression. Then home: I understand it instantly (PLAY is unmistakable) but I don't *feel* anything — it looks like a dashboard over a screenshot. And before I've typed a single character, the callsign field already shows a red validation helper ("3 to 16 letters…"). The game scolds me for a name I haven't chosen yet. Fresh-guest load, reproduced headlessly: `join-badcode.jpg`.

**Joining a friend.** I type a code that doesn't exist and press JOIN. Nothing happens. No error, no shake, no toast at 0.4 s or 1.5 s after the click; the field just sits there. The client code *intends* a toast (`shell/index.js` NET_ERROR → "No room with that code." path, `panelJoin.js` invalid marking), so this is a bug to verify, not a design choice — but as a player I concluded the button was broken.

**Menus.** Loadout: I love the numbers (rpm, metres, seconds) and hate that camos are postage stamps; the weapon "preview" is a grey icon, so I can't want what I can't see. Settings: all four tabs are complete and plainly worded (AUDIO even separates ambience from music from interface — someone cared). Crosshair lab with light/dark previews is the moment I trust the devs. Controls: readable, but the "—" chip beside every key never explains itself. Profile: CAREER stats are a nice dossier; UNLOCKS' camo spheres are tactile and pretty (better than loadout's circles) but the PLAYER CARDS row is sliced by the fold; PEEK & FIRE is a monetization ladder where every rung is locked on this server (sign-in impossible, ads need sign-in, battle pass "SOON", half-clipped); INVITE is an entire tab of empty space ending in a SIGN IN button that cannot work here. Four doors, all painted shut.

**Lobby.** Main: I feel like a host — code hero, roster, full settings — but the header floats unreadable on haze, the selected mode chip collides with its neighbour, and my own name is "sa…". Cinematic: same features, dotted leaders and hairlines; I feel like I'm in a war room. My name is still "OPER…".

**Dropping in.** Main's match load is the same void. Cinematic's DEPLOYING screen is the best loading screen I've seen in a browser game: map hero, mode rules in plain English, a numbered tip that actually teaches (cover penetration, slide-clears-doorways, headshot bonus), honest % with stage names ("BUILDING GEOMETRY", "DRESSING THE SET"). I stopped minding the wait.

**The match.** HUD reads clean; I never hunt for ammo or health. The sniper scope is a real scope picture (mil-dots, red centre, vignette) — which makes the opaque holo-sight glass on rifles feel unfinished by comparison. Flashbang bleaches the whole screen and dims the HUD: unmistakable. Chat is a compact bottom-left strip with ENTER/TAB/ESC hints; team colour tags read well. Death card is excellent: KILLED BY MARLOW, weapon + HEADSHOT tag, *their* remaining health (46 — I almost had him), respawn countdown, and next life's loadout. I died informed, not punished. Scoreboard and pause are solid; pause still slices LEAVE MATCH at laptop height. The world itself: I keep noticing the popcorn rust and the dashed cables; they pull me out of the fight.

**Ending.** Main post-match: the XP itemization made me want one more match (+5,740 with reasons). Cinematic post-match: the squad walking into smoke made me feel like the match mattered. Combine them.

**The cinematic dialogs (panels branch).** Loadout is the standout: numbered weapon rack, 3D revolver floating over the armory plate, spec row, stat deltas — this is an armory I'd browse for fun. The deltas (+34, −20…) need a "vs equipped" label or they're noise. Settings is calm and premium but *still* clips its last row mid-sentence at 647 px — the clipping disease survived the reskin. Controls fits fully. Profile is a quiet dossier with sign-in demoted to a text button: the right instinct.

**Gut verdict.** Main is a tool I respect; the cinematic build is a game I want to stay in. Neither yet looks like the world I'm fighting in. Ship the shell, then keep its promise with the world pass.

**Limits of this pass.** Headless Chrome (real GPU, d3d11) for the new captures; cinematic pause could not be opened headlessly (Escape during autoplay re-entered matchmaking in my runs) — unverified, assume panel language. Join-rejection silence observed at two timings; root cause not proven. Audio heard only as settings, not judged by ear.

---

## Appendix B — wave-1 re-baseline & fixes (2026-11-19, `main` @ `cb48b2c`)

**Locked owner decisions (2026-11-19):** (1) `:3000` is the approved cinematic build; (2) dusk/night franchise grade committed across maps; (3) assets = generated candidates **and** the owner's Flow finals; (4) scope = everything, including gameplay feel, perf and assets.

**Method, and what actually happened.** Nine parallel domain agents were launched; every one of them died on a provider balance error and produced no report. The pass was therefore run serially by the assistant, and it is stronger for it in one respect: every claim below was re-checked against the running build and the code, not taken from an agent.

Two operational facts changed the baseline and are part of the findings:

- **`main` moved twice after the last review.** `39d127c` ("dialogs fit the viewport, sign-in dead ends, first-click menu, join feedback") and `19014c1` ("compass and zone hold on a pale sky, minimap stays one dark disc, ammo warnings sit on the counter") already fix most of the shell/HUD list below, with tests (`tests/uishell-shell-fixes.test.js`).
- **`:3000` was serving a `dist/` two hours older than `main`.** The first screenshots of this pass showed bugs that were already fixed in source. **Operational rule from here: `npx vite build` after every merge before judging the live build** — otherwise the review fights code that no longer exists.

**Verification rig.** Headless Chrome (real GPU, `--use-angle=d3d11 --enable-gpu`) at 1366×647 and 1366×591 via the repo's `playwright-core`; element measurement in-page (scroll overflow, `scrollWidth`/`clientWidth`, `document.activeElement`); focused `node --test`; and the material dump tool for textures. The full suite was run green first (the only two reds were the documented CPU-load flakes — `materials-toolkit` and `weaponmodels-models`, both pass alone; a leftover `bench-gpu` process from the dead agents was the load).

**Prior-finding re-baseline.** "Fixed" means verified in the built client, not assumed.

| ID | Prior finding | Status @ `cb48b2c` |
|---|---|---|
| P0-1 | Dialogs clip at laptop heights | **fixed** — settings/profile/loadout/controls fit 1366×591 with zero scroll overflow; pause fits 1366×647 (measured) |
| P0-2 | Microtext contrast floor | **mostly fixed** — compass/zone now hold on pale sky (`19014c1`); NEXT line raised by `39d127c`; XP fraction, reset clock and callsign hint raised from faint to dim in this pass |
| P0-3 | Lobby mode-chip collision; own callsign ellipsized | **fixed** — mode chip row measured collision-free; own name no longer ellipsizes (see B-2) |
| P0-4 | LOW/NO AMMO floats mid-screen | **fixed** — the warning now sits under the ammo counter (verified in-match) |
| P0-5 | Sign-in dead-ends when auth unconfigured | **fixed** — `39d127c`; profile says "Playing as a guest: progress is kept on this browser" |
| P0-6 | Dashed sky cables | **open, unverified this pass** — no sky-facing frame captured; presumed unchanged |
| P0-7 | Home: click-select tax, validation on nav, green line, challenge rows on art | **fixed** — first click activates (`armClick`), peek line is gold, challenge block has a local scrim, NEXT is legible |
| P1-8 | Merge cinematic trio | **done** |
| P1-9 | Boot loader bare + old split wordmark | **fixed in this pass** — see B-3 |
| P1-10 | Postmatch: cinematic mood + vertical XP list | **open, unverified this pass** — not captured; unchanged |
| P1-11 | Map plate thumbnails in pickers | **open** — lobby map row is still text-only; plates exist in `client/public/keyart/` |
| P2-13 | Weathering "popcorn" decals | **fixed in this pass** — see B-4 |
| P2-14 | Franchise grade + sky | **committed, not started** — Railyard's loading plate is still an engine render; drydock/sandhaven stay daylight |
| P2-15 | Viewmodel materials / opaque sight lens / hands | **open, fresh evidence** — see B-5 |
| P2-16 | Vehicle glass; sandhaven tiling | **unverified this pass** |
| P3-17 | 3D camo preview + unlock card | **partly** — loadout 3D preview present; unlock card not re-checked |
| A-1 | Join rejection silent | **fixed** — bad code marks the field, prints "No room with that code." inline and toasts it |
| A-2 | Callsign red validation on fresh load | **fixed** — validates on commit only; autofocus bug found and fixed instead (B-1) |
| A-3 | Peek & fire ladder all-locked; invite tab empty | **unverified this pass** |
| A-4 | Settings clips last row | **fixed** — fits 591 |
| A-5 | Loadout delta chips unlabeled | **fixed in source** (`39d127c`, "vs equipped"); not re-shot |

**Landed in this pass** (uncommitted at time of writing; branch `ui-review-wave1`).

- **B-1 (S2) Focus parked in the callsign field after the handshake.** On cold load the menu shows before the server answers, so PLAY is disabled and `show()` had to focus the callsign; when the server answered, focus never moved back. Result: no default selection, no chevron, arrow keys type into the name field. Verified with an in-page probe (`activeClass: "bl-input sh-mid__callsign"`, `playHasFocus: false`) and by screenshot. Fix: `focusFallback` flag in `screenMenu.js`, released on the first ready `syncEnabled`, cleared by any pointer/key input in the field. Re-probed: `activeClass: "sh-mi sh-mi--play"`, `playHasFocus: true`.
- **B-2 (S2) Your own name ellipsized in the lobby roster.** Measured `clientWidth 55 / scrollWidth 111` → "OPER…". Fix in `lobbyRoster.css`: the self row grows, the name cell wraps, marks (`HOST`/`YOU`) drop to a second line and the name itself wraps rather than clipping. Re-measured `111/111`, `ellipsis: false`.
- **B-3 (S3, first impression) Boot splash used the old brand.** `client/index.html` painted `UN` white + `KNEEL` gold at weight 700 with 0.24em tracking, while the home wordmark is one colour at weight 300 with 0.32em tracking — the first second of the game contradicted the second. Now one colour, weight 300, 0.30em; `.noscript` matched. Screenshot confirms it reads as the same mark.
- **B-4 (S2) Rust read as popcorn.** `client/src/materials/surfaces/metal_corrugated.js` seeded rust from a high-frequency noise field, so the sheet was covered in evenly spaced round scabs with short drips — visible at hero size on Railyard. Now rust is seeded by the sheet's own features (rib arris, horizontal laps, sheet laps, whole-region fields), fasteners and fresh scrapes seed their own scab, the scab cap is lower and streaks are longer. Verified with the material dump before/after; `materials-toolkit` still passes at 9.2 reference units (limit 16).
- **B-5 (S3) Bad room code left focus nowhere.** After the refusal, `document.activeElement` was the body. `menuJoin.js` now focuses and selects the code field so the next code types over the old one.
- **B-6 (S3) Faint text over the plate.** `.sh-mid__xp`, `.sh-mid__hint`, `.sh-side__resets` moved from `text-faint` to `text-dim` in `menu.css`.

**Still open, with the evidence that matters**

| ID | Finding | Severity | Evidence | Smallest next step |
|---|---|---|---|---|
| B-7 | Holo-sight lens is opaque and the viewmodel is much brighter than the world it stands in | S2 | in-match frame: no reticle visible through the optic; gun reads as a separate asset | `render/scopeLens.js` + `models/weapons/lib/optics.js`: transparent lens, emissive reticle dot, one viewmodel grade pass |
| B-8 | Franchise grade not started; Railyard's loading plate is an engine render | S1 for "premium" claim | loading screen + keyart folder | grade table for `render/look.js` + `sky.js`; Flow plate for Railyard |
| B-9 | Map pickers are text-only | S3 | lobby screenshot | plate thumbnail in the map row, existing `keyart/*.webp` |
| B-10 | Dashed sky cables | S3 | not re-shot | `world/cables.js` — segmented lines to remove |
| B-11 | Postmatch not re-reviewed since the cinematic rebuild | unknown | none | capture `?asset=ui:postmatch` and one real match end |
| B-12 | Unverified domains | — | none | touch/gamepad, portal `?portal=`, audio by ear, HD 4000 frame times |

**Exit criterion for "nothing left to complain about":** zero open S1/S2 findings with evidence; the remainder is either fixed or an explicit owner decision (grade scope, plate production, portal assets). B-7 and B-8 are the only S1/S2 art items left in this pass.

**Owner decisions needed:** approve the B-1…B-6 diffs; confirm whether drydock/sandhaven stay daylight for variety while Railyard leads the dusk grade; and whether to generate the Railyard loading plate now or wait for the Flow finals.


