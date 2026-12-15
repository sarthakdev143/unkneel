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
