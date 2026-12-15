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
