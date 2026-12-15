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
