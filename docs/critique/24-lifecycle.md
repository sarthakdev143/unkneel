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

11. **`window.__unkneel` (604 references, §4.18) is lifecycle plumbing by
    global**: tools and tests hang off a debug global that production
    ships. Anything that can be written by the console can be written
    by a malicious page embedding the game in an iframe (§13 portals)
    — cross-frame lifecycle interference is one `__unkneel` assignment away.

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
