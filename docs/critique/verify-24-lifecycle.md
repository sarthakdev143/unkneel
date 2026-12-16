## Verification of §24 (lifecycle)

Adversarial source verification of `CRITIQUE.md` §24 (identical text in
`docs/critique/24-lifecycle.md`) against the tree on `fix/m15-acceptance-tests`. Method:
direct reads and grep censuses only. No tests run, no browser launched, no soak measured, no
code changed. Verdicts: CONFIRMED, PARTLY (mechanism right, scope/symptom wrong), REFUTED,
UNPROVEN.

| # | Claim (short) | Verdict |
|---|---|---|
| 1 | 240-error disable-forever | CONFIRMED, narrower than stated |
| 2 | Blur leaves input stuck; no `visibilitychange` in input | PARTLY — list right, kbm symptom wrong |
| 3 | Asymmetric teardown; 100+ dispose sites; accumulation | PARTLY — exemplars right, 2 counterexamples wrong, accumulation UNPROVEN |
| 4 | Boot glob swallows missing module at `:48-50` | PARTLY — wrong locus, swallow real elsewhere |
| 5 | Knife `.catch(() => {})` hides stalls | PARTLY — prefetch only; real path reports/retries |
| 6 | Settings have no schema versioning | REFUTED — `_v` 10, eight migrations |
| 7 | Offline second lifecycle; stale knifeOld header | CONFIRMED (lines), inference UNPROVEN |
| 8 | Device switch re-decides pointer lock | UNPROVEN as stated; one residual found |
| 9 | Preview stages leak per panel open | PARTLY — dev/prod conflated; "each open builds" wrong in-match |
| 10 | Reconnect wipes match, no grace | CONFIRMED; "2-second hiccup" overstated |
| 11 | `window.__unkneel` shipped to production/iframes | REFUTED for public hosts |
| 12 | Boot preloads are build-config regexes | CONFIRMED (lines) |
| 13 | Suite logs accumulate at root | CONFIRMED (presence; sizes not re-measured) |
| 14 | `window.__envPreview` global | CONFIRMED, dev-viewer only |

### 1. `runStep` disable-forever — CONFIRMED, narrower

Constant `DISABLE_AFTER_FAILURES = 240` at `client/src/app.js:130`; §24's `:793-815` is off
by one (`runStep` ends `:816`). Consecutive, not cumulative: success zeroes failures
(`app.js:801`), failure increments (`:804`); pinned by `tests/core-app.test.js:668-684`.
What dies is one frame hook, not "a subsystem": steps are built once per `createApp` from
`FRAME_STEPS` (`app.js:74-85,228-229`) — `*.update` plus `engine.render`, plus separate
`inputStep`. Other methods (event handlers, `onMatchStart`) still run via
`guard`/`forEachSubsystem` (`app.js:347-363`), so "sound gone, HUD frozen" is per-subsystem,
not a property of the mechanism. Hidden nuance §24 missed, both ways: disable check gated
`!hidden` (`:811`) but hidden failures still increment (`:804`), so a hook failing only
while hidden is disabled on its first visible failure. No reset: grep finds
`.disabled`/`failures` writes only at `app.js:228-229,794,801,804,811-813`; app object
exposes no re-enable (`:1133-1152`); one app per page (`client/src/main.js:39`). "No log
player can see": half-wrong — failures go to `debug.reportError` (`app.js:809,813`; console
+ capped list + `EV.APP_ERROR`, `client/src/core/debug.js:57-72`), but the shell toasts
`APP_ERROR` only under `?debug` (`client/src/ui/shell/index.js:693-695`). Player-facing
silence stands; "disabled by the transition itself" examples are UNPROVEN.

### 2. Blur / visibility — PARTLY

`onBlur` (`client/src/core/input.js:886-899`, registered `:1021`) clears lock-cooldown
timestamp (`:888`), `heldCodes` (`:889`), `pressLatch` (`:890`),
`sprintLatched`/`tacLatched` (`:891-892`), scoreboard/voice (`:893-894`), virtual sources
(`:895-897`), `touchAutoSprint` (`:898`). It does not directly clear `adsLatched` (`:82`),
`crouchLatched` (`:83`), `leanLatch` (`:97`), `lookX/Y` (`:106-107`), `swallowFire` (`:105`)
— §24's list is exact. But the deterministic kbm symptom ignores lock loss, which normally
fires first: `onLockChange` (`:854-884`) calls `dropMouseButtons` (`:864`; def `:821-823`)
and `refreshMode` (`:867`), whose game→ui transition calls `clearLatches` (`:215-217`; def
`:197-204` clears exactly ads/crouch/lean/swallowFire) and zeroes look (`:221-222`), then
emits `POINTER_LOCK` (`:879-882`) → shell pause (`ui/shell/index.js:634-637`). `swallowFire`
also self-clears once fire is released (`input.js:282`); look is zeroed by every
`consumeLook` (`:1151-1155`). Residual true paths are narrower: blur without lock loss, and
touch/gamepad (no lock; `devicePlays` keeps mode `game`, `:208-211`, so no
transition/clear). `visibilitychange` absence in `core/input.js` CONFIRMED (only
`visibilityState` read, `:859`), but "not first-class in the client" is too broad:
`app.js:982` listens, emits `EV.VISIBILITY`, runs hidden frames at 100 ms (`:863-871`);
session drops prediction backlog on return (`client/src/game/session.js:607-609` →
`localPlayer.js:318-320`, zeroes only local `acc`); audio re-applies volumes
(`client/src/audio/index.js:364-367`); `panelSettings.js:201-203` ends drags;
`livingPlate.js:271` pauses. §11.6 half directionally right: backlog drop does not discard
queued snapshots, `remotes.settle()` (exists `client/src/game/interp.js:197-202`) is called
only on leaving loading (`client/src/game/index.js:225`), and `drain` fires every queued
message (`:201-217`). Qualification omitted: hidden `game.update` still drains at 10 Hz
(`app.js:838-844,870`), so "unbounded" needs throttled timers or a dead game step (M2).

### 3. Teardown / dispose census — PARTLY

Recount (method): regex `\.dispose\(` over all `*.js` in `client/src` (520 files) = **334
occurrences on 334 lines in 87 files**; line-anchored `^\s*dispose\s*\(` = **117 `dispose()`
definitions**. "100+ floor" is true but ~3× understated and proves little: it mixes
per-object calls, loop bodies over collections, optional chains, dev/viewer fixtures, and
comments. Exemplars verified: world owned-set (`client/src/world/index.js:213-225`),
adoption (`:237-244`), `MapHandle.dispose` (`:590-593`), abort in `finally` (`:625-633`),
prior build disposed (`:208-209`), cables cancel (`:504-506`, complete — returns only
geometries, `client/src/world/cables.js:94`), backdrop cancel (`world/index.js:522-526`),
env dispose (`:704-712`). Viewmodel disposes rigs/subjectRigs/cases/trail/arms
(`client/src/view/index.js:1242-1253`) but props are only `removeFromParent()` (`:1246`) —
§24 missed that. Two named counterexamples are wrong: viewProbe disposes its target on
re-capture (`client/src/render/viewProbe.js:156-159`) and in `dispose` (`:172-177`); audio
`dispose` tears down wiring/samples/scene/graph/bank and closes the context
(`client/src/audio/index.js:549-572`). Cutting the other way: `app.dispose()`
(`app.js:1108-1131`) is never called by production entry (`main.js:39-55`) — it is
test/viewer lifecycle; production match cycling is `onMatchEnd` (`app.js:401`), which §24
never audited. Real leak §24 missed: cancelled water build returns `null` without disposing
its part (`world/index.js:515-517`; part shape `client/src/world/water.js:175`), and
never-adopted parts are unreachable by the owned-set `finally`. Panel model cache is dropped
by bare `built.clear()` (`client/src/ui/shell/panelLoadout.js:643-645`), mitigated outside a
match by context loss. Accumulation overall UNPROVEN (conceded in §24's gaps).

### 4. Boot glob — PARTLY (wrong locus)

Catch at `app.js:48-50` guards only synchronous `import.meta.glob` construction (empty under
Node); a missing file never reaches it. Actual swallow: `load()` rejects when glob has no
entry (`:52-54`); loads start at construction, errors stored (`:339-344`); boot loop
rethrows into its catch, nulls `ctx[key]`, reports `${key}.init`, continues (`:950-962`),
then unconditionally enters `menu` (`:988`). Conclusion CONFIRMED, mechanism/lines wrong.
Dev-vs-prod chunking is §25's; not verified here.

### 5. Knife imports — PARTLY

Lines exact (`client/src/view/index.js:64-67`), but `prepare()` is prefetch only (comment
`:58-63`). The load-bearing path `fetchKnife` reports via `debug.reportError` and retries 2
s doubling to 30 s (`:52-54,156-167`), via `loadKnives` (`:173-192`), awaited by
`whenKnifeReady` (`:197-200`), with old-knife fallback. §24 cited the one non-load-bearing
call site.

### 6. Settings versioning — REFUTED

`client/src/core/settings.js`: key `unkneel.settings.v1` (`:17`), legacy
`breachline.settings.v1` migrated (`:19,142-146,187`), `SETTINGS_VERSION = 10` (`:39`), `_v`
written (`:179`), per-key cleaning (`:151-154`), migrations v2 FOV 90→103, v3 scope
surround, v4 aim feel, v5 mute unbind, v6 gun feel, v7 ping default, v8 music volume, v10
bindings (`:156-164`), rewritten immediately so each runs once (`:165-166,187`). Finding 6
should be deleted/inverted. Real residuals: newer-build record (`_v>10`) matches no
migration, drops unknown keys (only `SETTING_KEYS` read, `:151-153`), rewritten as `_v:10` —
downgrade loss; corrupt JSON → defaults (`:148-150`), overwritten at next save; v9
undocumented in chain (`:22-37` jumps 8→10). Other localStorage keys scalar/unversioned (low
shape risk): `unkneel.guest` (`client/src/net/identity.js:8`), `unkneel.squad`
(`core/squad.js:9`), `unkneel.homeMode` (`core/homeMode.js:28`), `unkneel.menuFlyover`,
`unkneel.tips/readyShown/trainingHint/playPulsed`, `unkneel.matchesLoaded`,
`unkneel.controlsSeen`, legacy `bl.refreshHintShown`
(`client/src/ui/shell/screenMenu.js:60`). Server profile JSON not examined.

### 7. Offline/Training — CONFIRMED (lines)

`client/src/game/offline.js:130` imports `knifeLab.js` dynamically (declared `:94-95`).
`knifeLab.js:4`: Training's K gone (2026-11-24). `client/src/view/knifeOld.js:1-6` still
claims Training's K uses it — stale, as §24 says. The two-lifecycles-through-`ctx` risk to
HUD mocks is unevidenced inference: UNPROVEN.

### 8. Pointer lock per device — UNPROVEN as stated

Lock loss is handled elaborately: `onLockChange` (`input.js:854-884`) separates
game-released/Esc/focus-lost cooldowns (`:856-861`), drops mouse buttons, settles pending
asks, emits only on real change; shell pauses on loss (`ui/shell/index.js:634-637`); pending
asks dropped when device leaves kbm (`setDevice`, `input.js:512-518`); `lockWanted` requires
kbm (`:905-907`). §24's wheel-action scenario cites no such line. Missed residual:
`setDevice('gamepad'|'touch')` never exits a held lock — mode stays `game` via `devicePlays`
(`:211`) with stale lock until mouse movement switches back (`:827`). Code-reading only.

### 9. Preview stages — PARTLY (dev/prod conflation)

`shell/preview.js:266-268` is dev-viewer teardown (`ui/shell/preview.js:1-9`), not
production panel close. Production uses `stageHost` (`client/src/ui/shell/stageHost.js`):
lazy once (`:51-85`, closed-while-loading guard `:58`), emptied not dropped in-match on hide
(`:109-119`, LINGER 220 ms), dropped after linger outside match, on quality-key change
(`:96`), on context loss (`:64-68`), released at match end (`:121-129`); panel wires
show/hide/release/dispose (`panelLoadout.js:631,646,657-665`); stage `dispose` force-loses
context (`ui/shell/previewStage.js:191-201`; PMREM RT `:197`, generator `:51-52` — §24's
credit correct). "Each open builds a stage" false in-match/fast-reopen, true after 220 ms
outside match by design. Render-side stage owns no renderer — uses main renderer
(`client/src/render/previewStage.js:22`), owns RT+PMREM (`:40-43,53-61`), disposed by engine
(`:178-186`; sole caller found is dev harness `render/dev/harness.js:156`). Leak UNPROVEN
beyond §3's `built.clear()`.

### 10. Reconnect wipe — CONFIRMED, timing corrected

`session.js:600-606` → `leave('disconnected')` (`:184-199`) nulls `g.room/g.you`
(`:193-194`), suppresses `MATCH_CLOSED` (`:197`). Server `gateway.js:193-206` `onClose` →
`rooms.leave` at `:202` → `roomManager.js:412-422` immediate `removePlayer`; no
grace/reservation. Client reconnect (`net/index.js:285-304`; `net/reconnect.js:7,16-24`)
only reopens socket — its comment admits server let the room go (`:293-295`). Correction:
not any 2 s hiccup — silence tolerance 9 s plus late-wake guard (`net/index.js:23,181-196`);
wipe requires an actual close, then is immediate/final.

### 11–14. Minors

11. REFUTED for public hosts: `window.__unkneel` only dev/loopback/host-less
(`client/src/core/debug.js:19-29,182-183`; rationale `:180-181`). Iframe claim fails. ("604
references" not recounted.)
12. CONFIRMED: `bootPreloads` MIN=8000 (`vite.config.js:75-76`), assetCodec scan
(`:96-102`), 3.9 s comment (`:93-95`).
13. CONFIRMED presence: five `suite*.log` at root (globbed); sizes/untracked not re-measured
(git out of scope).
14. CONFIRMED: `__envPreview` at `client/src/world/preview.js:25-27`, viewer-only module
(`:1-9`).

### Missed major findings

- **M1. Partial-init orphans.** Boot assigns `ctx[key]` before `await init(ctx)`; on throw
nulls slot without `instance.dispose()` (`app.js:956-962`). Subscriptions/timers from
half-finished init and `prepareAhead` (`:1037-1044`) live forever on the shared bus;
`app.dispose` only reaches non-null slots (`:1126-1130`). Failed subsystem may be
half-present, not just absent — compounds §4.
- **M2. Disabled game step ⇒ unbounded net queue.** Queue uncapped (`net/index.js:160`),
drained only by `game.update` (`client/src/game/index.js:230`), compacted only when empty
(`net/index.js:379-385`). If `runStep` disables it (finding 1), queue grows for page life —
§24.1 and §11.6 composed, which §24 never did.
- **M3. Cross-tab settings clobber / forward-version downgrade.** No `storage`-event
listener in `client/src` (grep zero); read once at construction (`settings.js:141-166`),
whole-record debounced writes (`:179,188-192`). Two tabs silently overwrite; newer `_v`
loses unknown keys (§6).
- **M4. Wrong teardown audited.** §3 counts `dispose()` sites, but production never calls
`app.dispose()`; match cycling runs `onMatchEnd` (`app.js:401`;
shell/hud/fx/entities/audio), never read by §24. Accumulation claims must be re-founded
there, plus the water cancel leak in §3.

*Gaps (honest): no soak/heap measurement done and no browser session run, so all
accumulation/leak verdicts rest on static reading; server-side profile JSON versioning, §25
dev/prod chunking, `__unkneel` counts, suite-log sizes, and `onMatchEnd` bodies were not
audited.*
