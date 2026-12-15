## Verification of §19 (copy)

Scope: every finding in `docs/critique/19-copy.md` (= CRITIQUE.md §19, findings 1–16), the
task-named cross-referenced rows (fullscreen toast §10, plant stillness §3.7, lobby `[Enter]`
§1.11), a fresh hunt for other mechanic-describing strings, and Appendix D. Claim side cited as
`19-copy.md:<line>`; code side as current-tree `file:line` (branch `fix/m15-acceptance-tests`).
**CONFIRMED** = claim and code stand; **OVERSTATED** = core true, scope/reach/wording wrong;
**WRONG** = contradicted by source. No code changed, no live play: "player-visible" means wired
to a text/DOM sink in source, not seen on screen.

### Verdict summary

| §19 # | Short name | Verdict |
|---|---|---|
| 1 | Frag tooltip inverted | OVERSTATED (lie confirmed, surfaces wrong) |
| 2 | Currency named three ways | OVERSTATED |
| 3 | index.html stale meta | CONFIRMED (map count footnote) |
| 4 | Buy/loadout/arsenal/kit; `[L]` pad; "Click" header | OVERSTATED (no player-visible "Arsenal") |
| 5 | Mode names/ids; "PROTOCOL 30"; hill | OVERSTATED (protocol is 40) |
| 6 | Error strings leak taxonomy | OVERSTATED |
| 7 | Help vs bots/pad/touch teaching | OVERSTATED |
| 8 | Map blurbs; Graveyard "together" | OVERSTATED (Cordon inference unsupported) |
| 9 | Weapon names; stats reach nobody | WRONG (Judge misclassed; loadout shows stats) |
| 10 | Mystery-crate joke, button broken | WRONG (button works; joke misread) |
| 11 | Killcam Space/L every device | OVERSTATED |
| 12 | Icons substitute for words | OVERSTATED (no falsifiable pair cited) |
| 13 | "Warden" weapon + title | CONFIRMED (weapon displays "Warden-H") |
| 14 | Ad-hoc number formatting | OVERSTATED (XP separators exist) |
| 15 | Licences credit never-loaded Barlow | WRONG (Barlow is loaded) |
| 16 | Empty states vs newcomer override | CONFIRMED |
| — | Fullscreen toast on portal (§10) | CONFIRMED |
| — | Plant/defuse "stay still" (§3.7) | CONFIRMED; §19 missed HUD strings |
| — | Lobby `[Enter]` send button (§1.11) | CONFIRMED as wording |

### Per-row evidence (§19 findings 1–16)

**#1 Frag tooltip — OVERSTATED.** Claim (`19-copy.md:13-22`): `shared/weapons.js:840` "Hold to
cook, release to throw. 3.2 second fuse." vs `shared/sim/weaponSim.js:132-147`. Both exact.
`weaponSim.js:133` states the truth: "Hold LETHAL to aim without cooking; release to start
cooking; press LETHAL again to throw." Holding never increments `cookTimer` (lines 134–138
increment only after release sets `equipTimer`; lines 140–146 cook, auto-throw at fuse end, or
second press → WINDUP); no cancel branch exists in `stepEquipment` (114–161). The 3.2 figure is
true (`weapons.js:843`). Overstatement: "every surface (loadout, buy board, HUD hint) repeats
the lie." The frag `desc` renders almost nowhere — loadout shows it as a plain tile, not a card
(`panelLoadout.js:223,234-236`), and gear-note `present()` runs only for cards
(`:317-332,338-342`); buy board cannot show it, frag is never sold (`shared/economy.js:48-49`;
slots `panelBuy.js:47-66`); HUD guide says only "Throw a frag" (`hud/guide.js:38`). Reachable
lies are other strings §19 missed: loading tip and Controls note (N1/N2). Core CONFIRMED,
reach/"single most harmful" ranking OVERSTATED.

**#2 Currency — OVERSTATED.** Claim (`19-copy.md:24-32`): `$ ${scrap}`
(`panelVending.js:154,159`) vs "Scrap" label (`:188`), "Not enough scrap." (`:20`); §16 banks
use credits. Locations exact. Credits side exact too: `shared/economy.js:1,9-20`; buy board `$
${eco.credits}` under 'Balance' (`panelBuy.js:106,142`); HUD `${eco.credits} credits`
(`status.js:382`). Overstatement: "$" is a symbol, not a third name, and Graveyard HUD
disambiguates it as `$ <n> SCRAP` (`hud/zombies.js:98-101,169`); vending foot is label 'Scrap'
beside the `$` amount (`panelVending.js:79,188`). Two representations in-panel plus a second
currency word in another mode — cross-game confusion real, "three ways in one panel" not.

**#3 index.html meta — CONFIRMED, footnote.** Claim (`19-copy.md:34-40`):
`client/index.html:35,54,70,325-326` name only TDM/FFA, Drydock/Sandhaven, desktop,
keyboard+mouse. Lines exact (meta `:35`, og `:54`, JSON-LD `:70`, noscript `:325-326`).
Reality: five names (`shared/constants.js:184`), four competitive pools (`:183`); catalogue has
nine entries (`shared/maps/index.js:19-27`) but testrange is dev-only (`:27`) and Graveyard is
zombies-only, leaving seven competitive maps (`selectableMaps`, `index.js:135-140`). §19's "9
maps" counts the dev map; correction doesn't rescue copy naming 2 modes/2 maps. Touch/gamepad
support exists (`input/touchControls.js`; device branches `ui/hud/weapon.js:146`).

**#4 Buy/loadout/arsenal/kit — OVERSTATED.** Claim (`19-copy.md:44-52`): `kitPanelFor()`
`economy.js:90-92` 'buy'/'loadout'; pad `[L]` (§10.9); buy header "Click any card to buy or
swap." (§10.11). Confirmed: `kitPanelFor` exact (`shared/economy.js:90-92`), pause flip
(`panelPause.js:96-98`), weapon prompt checks only touch (`ui/hud/weapon.js:146`) so pad sees
keyboard label via `hud/util.js:16-19` (`status.js:396` same check; death card handles pad
correctly, `deathCard.js:134-136`, unmentioned by §19), header exact (`panelBuy.js:108`) but
rows are real buttons (`:56-64`) so tap/Enter/pad work — verb wrong, action not mouse-only.
Wrong: player-visible "Arsenal" does not exist (only comments/CSS classes, e.g. `weapon.js:150`
comment; panel title 'Loadout' `panelLoadout.js:117,250`). Two player names, not four.

**#5 Mode names/ids — OVERSTATED.** Claim (`19-copy.md:54-61`): ids `tdm/ffa/bomb/sitehold`
"(PROTOCOL 30)" → Classic/Deathmatch/Demolition/Stronghold; copy calls a 50×36 m rectangle a
"hill." Mapping exact (`shared/constants.js:184`); rotating hill real
(`server/modes/stronghold.js:1-2,20-22,152-163`). Wrong: PROTOCOL is 40
(`shared/constants.js:88`), §19 repeats stale AGENTS.md number its own §2.5 flags. "One place"
copy (`model.js:252,261`) is true one-hill-at-a-time, false as whole-match implication (N7) —
§19's rectangle point directionally right, stated too flatly.

**#6 Error strings — OVERSTATED.** Claim (`19-copy.md:63-70`): 'The server refused that
request', 'Rooms need a server.' stuck, 'Stale request — try again.' Fallback exact
(`model.js:603`; `shell/index.js:674`). 'Stale request' is a sane client rendering of server
code `stale` (`panelVending.js:25,166-173`), code word never shown — not taxonomy leak.
Stuck-string mechanism CONFIRMED: `panelRoom.js:133-134` clears only exact 'Waiting for the
server.'; offline 'Rooms need a server.' (`:133`) never cleared. Overstatement: generic refusal
is fallback only when `error.message` empty (`model.js:603`; `index.js:674` `p.message || …`);
server messages pass through.

**#7 Help vs bots/pad/touch — OVERSTATED.** Claim (`19-copy.md:72-79`): Controls alone teaches
lean/slide/tac-sprint; bots never use them; pad no aim-assist teaching; touch no Buy button so
touch buy-help teaches impossibility. Lean/slide CONFIRMED (`server/bots/brain.js:428-432`: no
lean bits, crouch/sprint exclusive). Tac-sprint bots *do*: idle-only (`brain.js:433-436`). Aim
assist: none exists to teach ("No aim assist is applied", `docs/CONTRACT.md:5646-5647`) — §19
frames absent feature as absent teaching. Touch Buy exists: pause kit line
(`panelPause.js:96-98`), death-card button for free cursor/touch (`deathCard.js:145-152`),
prompt fallback 'Buy from the pause menu' (`weapon.js:152-154`). In-match HUD entry is §10.3's
gap, not a copy impossibility.

**#8 Map blurbs / "together" — OVERSTATED.** Claim (`19-copy.md:81-90`): catalogue
`shared/maps/index.js:19-28`; Graveyard blurb entire = "Survive the night together."; Beacon
full sentence; Cordon "shuttered alley" bots use 4%. Blurblines exact: Graveyard
(`index.js:26`), Beacon (`:25`), Drydock quay (`:19`), Cordon alley (`:22`). Bots banned
CONFIRMED (`shared/protocol.js:1307`; cap 4 `shared/constants.js:198`), solo creation allowed,
so "together" as entire promise misleads default solo creator — stands. Unsupported: alley
exists in geometry regardless of bot traffic; §3.14's 4% makes blurb aspirational about play,
not false about map. §19 presents usage stat as copy falsity.

**#9 Weapon flavour/stats — WRONG.** Claim (`19-copy.md:92-99`): eleven weapons, "Judge
(shotgun) vs Hammer (shotgun)", buy panel stat-less, numbers "reach the player nowhere." Judge
is a revolver: `shared/weapons.js:492-494` (Judge .44, classLabel 'REVOLVER'); Hammer pump
shotgun (`:226-230`); Cinder semi shotgun (`:628-632`). Loadout shows stats: bars/numbers
(`panelLoadout.js:329-330`) + DETAILS Magazine/Falloff/Aim time/Reload/Recoil
(`arsenalModel.js:145-155`, fed `panelLoadout.js:314`). Only narrow buy-board claim true:
name+glyph+cost only (`panelBuy.js:60-62`). Gun `desc`s aren't even rendered for weapons
(`panelLoadout.js:332` gear note '' for weapons) — §19 treats dormant flavour text as
player-facing. Classification and stats-reach both WRONG.

**#10 Mystery-crate joke — WRONG.** Claim (`19-copy.md:101-106`): `panelVending.js:65` joke
punchline = "button doesn't work as described." Button works: server excludes both held guns
(`server/modes/zombies.js:525`), charges scrap (`:528-529`), grants random primary
(`:564-571`). Copy jokes that the *free* part is dreamt; it never promises free. §19 misreads
punchline as broken feature. Funniness is taste, not verifiable. Neighbouring vending descs
verified (checked list below).

**#11 Killcam Space/L — OVERSTATED.** Claim (`19-copy.md:108-112`): hardcoded 'Space'/'L'
`ui/hud/killcam.js:53,56`; touch told keys they lack to skip cam they can't. Citations are
initial values only; kind-change overwrites with bindings (`:181-182`) — still keyboard labels,
no device branch, core stands. Scope wrong: pad *can* skip regular cam via jump button
(`game/killcam.js:493`); tap-to-skip exists for potm/finale (`hud/killcam.js:144-146`;
`game/killcam.js:771-775`); touch+regular-cam cannot (buttons hide dead
`input/touchControls.js:439-442`, HUD tap potm-only) — that subclaim CONFIRMED via §10.6.
"Every device/cannot skip" true only for touch+regular.

**#12 Icons for words — OVERSTATED (unfalsifiable).** Claim (`19-copy.md:114-118`) cites no
string/code pair — colour state (§9.5) and 30px closes "no text alternative in sampled
strings." 30px is §1.9's fact; no concrete pair given to confirm/refute. Should not sit
unmarked beside verified tooltip lies.

**#13 "Warden" — CONFIRMED with nuance.** (`19-copy.md:122-124`) Title 'Warden' lvl35
(`shared/progression.js:168`); weapon displays 'Warden-H' (`shared/weapons.js:100-101`). Real
namespace smell, partial exact-string collision (id/root, not full label).

**#14 Number formatting — OVERSTATED.** (`19-copy.md:126-130`) `$ ${scrap}` exact
(`panelVending.js:154`). "XP no thousands separators" WRONG: `formatXp` commas
(`shell/model.js:524`, used `panelChallenges.js:40`), `toLocaleString` toast
(`hud/progressToast.js:28`), comma helper Graveyard (`hud/zombies.js:22,47`). Right subclaims:
credits raw (`panelBuy.js:106`; `status.js:382`); timers mixed (raw ceil `deathCard.js:198` vs
`clockStr` `hud/bomb.js:12,139`).

**#15 Barlow — WRONG.** (`19-copy.md:132-133`) Credit exists (`ui/shell/licenses.js:10`), but
font is loaded/used: `@font-face` (`ui/fonts.css:44-50`), entry awaits it
(`client/src/main.js:25`), world lettering uses it (`world/decalAtlas.js:12`). Only Archivo is
preloaded (`client/index.html:50`) ≠ never loaded. §19 repeats §13.11 stale premise unchecked.

**#16 Empty states/newcomer — CONFIRMED.** (`19-copy.md:135-138`) `server/roomManager.js:291`:
`pool = newcomer ? 'tdm' : requested`. Challenges empty string one-size
(`panelChallenges.js:24,28`), kicker=title 'Challenges' (`:29`), 'All three'/'2 to go'
(`:47-49`). No client string discloses Home-pick override.

### Cross-referenced rows named in the task

**Fullscreen toast (§10) — CONFIRMED.** `client/src/core/fullscreen.js`: `portalOwns` `:23`;
`onAction` honours it (`:70`); `onStart` (`:75-80`) and `onLive` (`:81-85`) don't. `onLive`
toasts 'Fullscreen is off — bind Fullscreen in Controls or allow auto-fullscreen' (`:84`) even
on CrazyGames where bind is refused; HUD repeats it (`status.js:309`). Binding path itself real
(default unbound `core/bindings.js:107`) — lie is portal-specific.

**Plant stillness (§3.7) — CONFIRMED; §19 missed the HUD strings.** §3.7 cited only header
comment (`server/bomb.js:3-4`). Player-facing: 'Stay still to plant at SITE A'
(`hud/bomb.js:112`), 'Stay still to defuse' (`:150`). Server has no stillness/speed gate:
`plant()` alive/not-downed/in-site only (`server/bomb.js:239-248`); `defuse()` radius
`DEFUSE_RADIUS` only (`:264-296`, test `:291`). Moving/firing carrier or defuser inside volume
progresses.

**Lobby `[Enter]` (§1.11) — CONFIRMED as wording.** `screenLobby.js:454` send-button text
'[Enter]' (aria/title 'Send message' same element; comment `:452-453` admits finger taps it).
Activatable by touch/pad; label is a key cap they may not have. Same class as killcam labels.

### New lies / missed mechanics

| # | String | Code side | Verdict |
|---|---|---|---|
| N1 | Tip 'Hold G to cook a frag. The 3.2 second fuse starts when the pin is out.' `shell/copy.js:14` (loading screen) | `weaponSim.js:133-147` hold=aim, release=cook; G default `bindings.js:90` | CONFIRMED lie; §19 #1 missed reachable surface |
| N2 | Controls Frag note 'hold to cook' `core/bindings.js:41` | `weaponSim.js:133-147` | CONFIRMED lie; missed by §19 |
| N3 | 'Silences the game. M toggles this at any time.' `shell/copy.js:57` | `mute: []` no key, M deliberately removed `bindings.js:101-103` | CONFIRMED lie |
| N4 | Meridian 'One round to the head at any range.' `weapons.js:560` (dormant: gun descs unrendered `panelLoadout.js:332`) | dmgFar46×head2.0=92<100 flat >140m (`weapons.js:566-571`; `ballistics.js:97-106`); 1-shot head only ≲117m | CONFIRMED in data, not player-visible |
| N5 | Longbow 'One round, chest or higher.' `weapons.js:303` (dormant) | dmgFar95×chest1.0=95<100 past ≲100m (`weapons.js:309-312`; `ballistics.js:99,103-107`) | CONFIRMED in data, dormant |
| N6 | Knife 'Silent, instant, and only two metres long.' `weapons.js:951` (dormant: tile `panelLoadout.js:236`) | stab reach 2.4 (`weapons.js:980` vs `:952`); strikeDelay .14–.24s (`:957,977,980`); loudness 6 (`:958`) | OVERSTATED in data, dormant |
| N7 | Stronghold 'one place' tagline/brief `shell/model.js:252,261` | rotating hills `stronghold.js:1-2,20-22`, switch `:152-163` | CONFIRMED misleading |
| N8 | Zombies brief 'Four survivors…' `model.js:258` | 4 is cap (`constants.js:189,198`); solo private is default path | OVERSTATED |
| N9 | Nuke 'Ends every infected standing. Once.' `panelVending.js:66` | kills active+alive only at settle+3s (`zombies.js:194-206,572-573`); reserves spawn on; rebuyable later waves (lock only while `nukeAt>0` `panelVending.js:158`) | OVERSTATED |
| N10 | Tips hardcode Q/E (`copy.js:12`), L (`:13`), G (`:14`), Tab (`:21`) | all rebindable, defaults `bindings.js:90-100,94`; rebound players taught wrong keys; Demolition L=Buy (`economy.js:90-92`) | CONFIRMED for rebound players |

Checked, not lies: KR-7/Warden/Vesper/Hammer/Bulwark/P9/Judge/Cinder/Mantis descs match
mags/pellets/optics/damage bands (`weapons.js:43,105,168,230,372,434,496,632,707` vs stat
blocks, §#9/N4–N5). Flash desc (`weapons.js:868`) matches LOS/<16m/behindMult 0.3
(`ballistics.js:388-396`). Smoke radius5/duration14 (`weapons.js:896,900,910`;
`ballistics.js:404-409`) — "five metre" = radius, width-ambiguous, not counted. Vending:
Overclock ×0.68 fire, reload dt×2 (`ballistics.js:463`; `weaponSim.js:413`); Phantom ×1.25
(`ballistics.js:468`); Titan +50→150 ceiling (`zombies.js:543`; `ballistics.js:473`); Overkill
sidearm-slot primary (`zombies.js:545-551`); ammo reserve-only (`:560-562`); Hellfire burn
(`combat.js:265-280`); Cryo reload slow ≤4m (`matchPlayers.js:437-449`); UV
(`snapshot.js:109`). Tips headshot/assist/regen (`constants.js:437-439,393`), tac-sprint note
(`bindings.js:25` vs `movement.js:203-217`), flashlight Graveyard note (`bindings.js:51` vs
`entities/index.js:131`), show-ping note (`copy.js:48` vs `hud/netstat.js:11,80`) all verify.

### Appendix D extraction quality

Header (CRITIQUE.md:4763) honestly disclaims heuristic extraction (presence ≠ visibility). §19
method (`19-copy.md:3-5`) overclaims: "client/src UI/HUD/shell modules and client/index.html."
Measured on appendix lines 4767–8367: **0** `client/index.html` rows; **153** `dev/` rows
(fixtures/harnesses, not shipped UI). §19 gaps say "~2,000 strings" (`19-copy.md:145`) vs
header "3600 occurrences" — internal disagreement. Sample = every 180th row from 4767 (20 rows,
fixed stride over file-ordered census):

| Row | Source truth | Visible? |
|---|---|---|
| `app.js:30` '() => import(path)' | JSDoc comment (`app.js:30`) | No |
| `bindings.js:39` 'sniper scope only' | Controls note (`bindings.js:39`) | Yes, fragment |
| `game/dev/harness.js:432` 'Test Range' | dev mock welcome (`:432`) | No, dev |
| `touchControls.js:45` 'M12 1.6v3…' | SVG path data (`:45`) | No |
| `poseCheck.js:111` ', footHip:' | dev object (`:111`) | No, dev |
| `solids.js:294` '[x, y]' | JSDoc (`:294`) | No |
| `crosshair.js:50` 'rotate(45deg)…' | WAAPI transform (`:50`) | No, CSS |
| `objective.js:102` 'M32 6 A26…' | SVG arc data (`:102`) | No |
| `zombies.js:45` 'WAVE … REMAINING' | Graveyard HUD (`:45`) | Yes, template |
| `shell/dev/fixtures.js:28` '], true,' | fixture punctuation (`:28`) | No |
| `keyart.js:83` 's (the boot splash…' | comment (`:83`) | No |
| `model.js:565` 'Operator-…' | generated callsign (`model.js:565`) | Yes |
| `panelModes.js:83` 'A quick match in…' | Modes caption (`:83`) | Yes, template |
| `panelVending.js:201` '? note :' | ternary punctuation (`:201`) | No |
| `screenLobby.js:531` 'Everyone is ready…' | lobby summary (`:531`) | Yes, template |
| `settingsModel.js:340` 'Sniper scope only.' | group note (`:340`) | Yes |
| `assetPreload.js:30` '\|\| q.has(' | boolean expr (`:30`) | No |
| `propFit.js:164` 'decal box…' | internal diagnostic (`:164`) | No |
| `dumpster.js:120` 'D-${…}' | stencil decal on props (`dumpster.js:120-124`) | Yes, trivial decal |
| `locker_row.js:45` ', faces:' | faces spec string (`:45`) | No |

**7/20 visible** (incl. trivial stencil + note fragments), 13/20 comment/code/CSS/SVG/dev
noise. Quoted-string grep captures comments/JSDoc/path-data/CSS/dev systematically and shreds
templates into fragments. Appendix D works as a locator, exactly as its own header says; §19's
method scope and "~2,000" count do not match it. Future census: filter to text sinks, exclude
comments/dev, or rename it "source string literals."

### Net assessment

§19's flagship frag lie is real but pinned to dormant data; reachable instances are N1/N2. Two
findings WRONG on current source (#9 Judge/stats, #15 Barlow), one misreads its joke (#10 crate
works). Missed same-class lies: both HUD "stay still" strings (§3.7 row), mute note (N3),
rotating-hill tagline (N7), rebound-key tips (N10). Confirmed core: #3, #8-core, #13, #16,
fullscreen, plant, `[Enter]`, with scope corrections above. Do not quote §19 for PROTOCOL (40),
Judge's class, Barlow loading, or crate function without this file.

*Gaps (honest): no live play/screenshots — "visible" = wired to a sink in source; §3/§9/§10 re-verified only where they touch copy; flash "deafens" audio leg and crosshair-kill-colour note (copy.js:73) not traced to sink; N4–N6 dormancy checked for client/src renders — a dev-viewer-only path would make them visible without changing truth values; Appendix D sample is fixed-stride, fragments classified by sink fed.*
