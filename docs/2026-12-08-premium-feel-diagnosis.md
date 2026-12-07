# Why it does not feel like a premium shooter yet (2026-12-08)

The owner played the game and wrote: *"i was playing the app, and it didn't gave me feel of
playing a premium game like valorant or call of duty or pubg or anything similar ones, why is
that"*. This is the answer, with the evidence behind every claim, and the plan that follows it.

It is not a rendering problem and it is not a gun-feel problem. It is a **shape** problem: the
game has the parts of a premium shooter but not the *ritual* around them, and the ritual is what
premium shooters actually sell.

## What is already premium-grade

This matters, because the plan must build on what is there rather than replace it:

- **The simulation.** A deterministic, authoritative 60 Hz shared sim, with client prediction
  and interpolation, no `Math.random` in `shared/sim`, and a wire protocol at version 27. Most
  indie shooters do not have this. Valorant and CS2 do; a browser shooter at this fidelity is
  rare.
- **The gun feel.** `shared/aimFeel.js` and `shared/gunFeel.js` — a real aim curve, real recoil,
  real bloom, and a shot seed both sides derive from, so the server and the client agree on where
  every pellet went.
- **The audio.** A recorded-only bank (house rule: recorded or silent, never synthesised),
  measured and normalised, with HRTF panners, distance attenuation, air absorption and occlusion.
  There is a music bank of six recorded tracks and its credits printed in the game.
- **The killcam.** The replay, the slow-motion outcome, the Play of the Match, the medal catalogue
  with tiers and voiced announcements, the streaks, the bounty.
- **The breadth.** Eleven guns (eight primaries, three secondarms), seven modes, eight maps
  (seven in the lobby picker, plus the Proving Ground), one soldier rig with camos and cards.

None of that is what the owner felt missing. It is all underneath the thing that was missing.

## The five real reasons

### 1. There is no economy, so nothing before the fight has weight

A grep across `shared/` for `buyPhase|economy|credits|armoury|armory|loadoutPoints|spendPoints|upgrade`
returns **no matches**. There is no currency, no price list, no buy phase, no loss-streak
compensation, no refund.

This is the single biggest gap, and it is structural rather than cosmetic. In Valorant the buy
menu is not a shop: it is the moment where a player says *"this round I will play for the long
gun, or I will save and buy the pistol plus a shield and a smoke"*. Every decision there is a
bet about the round ahead.

UNKNEEL has the menu but not the bet. The Arsenal Board (the L key, and the loadout page in
the shell) lets a player equip **any** of the eight primaries, any of the three secondarms and
either tactical, at any moment, with no cost and nothing at stake — and the unlocks are camos,
cards, titles, badges and loadout slots, never guns. So the strongest gun in the game is
always one keystroke away from every player, in every round, for free. There is no decision with
a downside, so the pre-round has no decision in it at all, and the fight that follows has no
stakes beyond the scoreboard.

### 2. The match has no shape

`shared/constants.js` has `PHASE = { LOADING, PREROUND, LIVE, POST }`. There is no round phase
in that enum, and the house's own copy says it plainly: *"never speaks of rounds (a match is one
long round)"*.

So a match is: load → ten-second pre-round → one continuous live phase until someone reaches a
kill number → summary. There is no round break, no halftime, no "second half", no reset of the
teams, no *round 7*. Valorant has thirteen rounds with a buy before each and a swap at the
break; PUBG has circles that force movement. A match with no phases has no momentum curve, no
"one more round" feeling, and no story to tell.

### 3. All seven modes are re-skins of one verb

`server/modes/` holds `tdm, ffa, gungame, killconfirmed, rise, laststanding, chamber`. Read their
own headers and every one of them is a variation on **"first to N kills"**:

| Mode | What it actually is |
|---|---|
| Team Deathmatch | kills, counted per team |
| Free-For-All | kills, counted for one person |
| Gun Game | kills, on a weapon ladder |
| Kill Confirmed | kills, but the *team* must pick up the dog tag |
| Rise | kills, but you get back up once |
| Last Standing | kills, but you are out until the next round |
| One in the Chamber | kills, but with one round |

Kill Confirmed is the most interesting of them and it is still gunplay with a fetch quest. There
is **no objective mode** — nothing to plant, defuse, escort or capture. That means the only way to
play with a team is to shoot at your team's enemies, and the only skill that matters is aim.
Every premium shooter's flagship mode is won by *doing something to the map*, not only to each
other. This is also why the dog-tag machinery is worth reusing later: it is already a
world-object objective with a carrier, a pickup rule and a deny rule.

### 4. The maps are unevenly dressed

Measured from the built map (not the source), the prop counts are:

| Map | Solids | Props |
|---|---|---|
| Cordon | 1500 | 612 |
| Sandhaven | 1844 | 358 |
| Drydock | 1209 | 347 |
| Bluestone | 1269 | 306 |
| Railyard | 1781 | 123 |
| Foundry | 513 | 114 |
| Beacon | 439 | 111 |
| Proving Ground (the training map) | 199 | 67 |

The geometry is good everywhere — every map is fully built, sight lines are deliberate, and the
collision is mirrored so both teams travel the same distance. The *dressing* is what is thin in
places: **Railyard has 123 props against Cordon's 612**, and Foundry and Beacon sit at about a
third of Cordon's density. Those two read as blockouts beside a dressed map, which is exactly
the "premium" impression the owner is describing — a world with nothing in it.

### 5. The 1% polish has cracks, and the cracks are visible

The owner reported it: *"table ui is broke, the rows aren't aligned"*. The Debrief's scoreboard
had seven figures to show and a grid with five tracks, so the numbers wrapped onto a second line
under every name. Worse, the C column read **0** against a real server, because the server never
sent the confirms and the denies in the result row at all (`PROTOCOL_VERSION` 26 → 27).

This is the part worth dwelling on: the most-looked-at screen in the game could not hold its own
columns, and its arithmetic was wrong. A premium feel is not a ceiling on the art; it is the
floor on the details. When the details are broken, no amount of good gun feel rescues it.

## The ceiling this plan is written against

The hardware target is an Intel HD 4000. The budgets in CONTRACT §9.4 are real: the main colour
pass is ≤ 250 draw calls and ≤ 700k triangles, a first-person weapon is ≤ 14k triangles, and no
shader may compile mid-frame. Realism is off the table — **premium has to come from art
direction, animation, sound and ritual, not from polygons.** That is not a limitation to apologise
for; it is the reason the plan below spends its effort where it does.

## The plan

Each wave is small enough to finish and verify on its own, and each one is judged by playing it,
not by reading the diff.

**Wave 17 — the pre-match beat. (shipped 2026-12-08)** A ten-second pre-round that counts down from ten
and names your kit. The kit is chosen here, so the game now says what you are about to play with
before you play with it. Cheap, and it is the first step from "a match starts" to "a match begins".

**Wave 18 — rounds. (in flight)** The match becomes a series of rounds: a round ends, the teams reset, a
break buys time, and the score carries over. This is the shape work, and it is the prerequisite
for everything below. Until rounds exist, an economy has nothing to anchor to — credits would be
won and lost across one long match, with no stakes to hold them.

*What wave 18 lands (CONTRACT 6.8):* TDM, Free-For-All, Kill Confirmed, RISE and Last Standing are
played in rounds of ninety seconds. A round ends on a wipe (a side that was actually there and is
all dead) or on the clock (the side with more kills — or, in Kill Confirmed, more tags — inside
the round takes it; a level round is drawn and nobody scores it). The score a side holds is the
rounds it has won, and the limit counts them (first to 3, 5, 7 or 9 rounds). Everyone is back in
the world for the break, the round's number is on the header, and the deciding round ends the match
at once — no break after the last point. Gun Game and One in the Chamber keep their own rules and
their own flow.

**Wave 19 — the economy.** Credits per round, a buy phase in the pre-round, prices per gun and
item, a refund rule, and a loss-streak bonus. The pre-round stops being a wait and becomes a
decision. This is the change that will do the most for the feeling, and it is the change that
needs the round structure first.

**Wave 20 — an objective mode.** A new mode on the dog-tag machinery: a capture mode where a
team takes and holds a point. The objective, the plant-and-defuse timer, the score and the
match-result row all have to be built, and the round structure gives it the frame to live in.

**Wave 21 — the map dressing pass.** Railyard and Foundry and Beacon brought up to Cordon and
Sandhaven density: props, decals, signage, clutter, set dressing. Measured, not guessed — the
prop count per map is the number that gets reported, and it is the number that has to rise.

**Wave 22 — the 1% sweep.** Every screen, every animation, every transition, every sound cue,
walked end to end and judged against the picture. The scoreboard is fixed; this wave is the rest
of that floor.

## What I will not do

- **Spend the performance budget on polygons.** The HD 4000 ceiling is the constraint that makes
  the art direction matter; spending it on geometry would buy detail that the target machine
  cannot draw.
- **Add a mode that is a re-skin.** A seventh "first to N kills" would make the mode list longer
  and the game no better. The next mode has to be an objective.
- **Ship the 1% before the 10%.** The broken table is fixed because it was reported, not because
  a sweep was convenient — but a sweep over a game with no rounds and no economy would be
  polishing an empty room.

## How this is judged

Not by a checklist. By the owner playing a match and saying, without prompting, that it feels
like a premium shooter — and by the next report of the kind *"the rows aren't aligned"* being
about something new.