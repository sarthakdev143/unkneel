## Verification of §25 (build/deploy/CI)

Adversarial re-check of `docs/critique/25-build-deploy.md` (= `CRITIQUE.md:3025-3174`)
against `vite.config.js` (289 lines, read in full), `.github/workflows/ci.yml`
(204 lines) and `job.yml`, `fps-server/wrangler.toml` + `src/index.js` +
`src/GameRoom.js`, `server/precompress.js`, `server/static.js`,
`server/gateway.js`, `tools/worldAssets.mjs`, `tools/public-link.mjs`,
`tools/pages-assets.mjs`, `tools/music.mjs`, `tools/brandSlots.mjs`,
`Dockerfile`, `tests/build-size.test.js`, `fps-server/README.md`, and one
fresh `npx vite build` on branch `fix/m15-acceptance-tests` (exit 0).
No deploy, no wrangler, no `.env` values read for output.

Reproduced build evidence (quoted): `✓ 578 modules transformed`, the 4
warnings `frag.js … statically imported by flash.js, smoke.js`,
`mooring_bollard.js … ammo_crate.js`, `fence_chainlink.js … hesco.js`,
`hesco.js … hesco_row.js`, then `✓ built in 15.50s` and `[precompress] 43 files`.

### Confirmed

- **Dist census, exact.** Before and after my rebuild:
  `files 1444 bytes 52090106`. Two mp4s and no others:
  `8014420 dist\art\flyover\railyard.mp4`, `7741889 …\drydock.mp4`.
  Largest `.gzbin`: `938412 dist\assets\world-sandhaven-mesh-…`,
  then railyard mesh 650,550 B. Three chunk: `657759 dist\assets\three-….js`
  (+ `.gz` 186,042 B, `.br` 157,314 B siblings). Same hashes as §17/§25 cite.
- **4 ineffective dynamic imports, 4/4.** Reproduced verbatim above and
  statically: `flash.js`/`smoke.js` `import { fuze } from './frag.js'`;
  `ammo_crate.js` imports `ropeMaterial` from `mooring_bollard.js`;
  `hesco.js` imports from `fence_chainlink.js`; `hesco_row.js` imports
  `buildGabion` from `hesco.js` — each also lazy-loaded by its registry.
- **`chunkSizeWarningLimit: 2500`** at `vite.config.js:244`; three at
  657,759 B is 25.7% of 2500 KiB. §25's arithmetic ("26%") is right.
- **Precompress skip env var.** `BREACHLINE_SKIP_PRECOMPRESS === '1'`
  returns at `vite.config.js:222`; rationale comment at `:220-221` quoted
  correctly by §25. `UNKNEEL_WORLD_ASSETS === '0'` at `:167` also correct.
- **CI triggers/timeouts.** `branches-ignore: [main]` (`ci.yml:13-14`);
  `concurrency: group: ci-${{ github.ref }}, cancel-in-progress: true` (`:21-23`);
  test job 45 min (`:27`); browser job 90 (`:46`) with the `:43-45` comment
  ("bodies-high took 43 min; the killcam was killed … at exactly 45") quoted
  accurately. Software-WebGL comment (`:6-8`) is accurate: `UNKNEEL_GL:
  swiftshader` (`:132`) plus a WebGL2 probe exiting 1 without a context
  (`:159-177`) — a guard §25 never mentions.
- **`run_worker_first = true`** at `wrangler.toml:17`, comment `:15-16`.
  Load-bearing as claimed: `fps-server/src/index.js:36-42` only fills
  tokens into HTML responses from `env.ASSETS`; asset-first serving
  bypasses it and ships literal `__SITE_ORIGIN__`/`__GAME_NAME__` tokens
  (`shared/siteTokens.js:11-21`). No test reads the toml — confirmed by
  grep over `tests/` for `run_worker_first|wrangler.toml|fps-server`:
  no matches. Nuance §25 omits: `/ws` has no asset match, so it still
  reaches the Worker; only matched assets (the page) bypass token-fill.
- **`new_sqlite_classes = ["GameRoom"]`** (`wrangler.toml:24-27`), comment
  correct that SQLite DOs are the only kind Free can create. §25 never
  notes the corollary: GameRoom persists nothing (`fps-server/README.md:108-110`),
  so the sqlite class is a creation prerequisite, not storage in use.
- **Gateway constant copy, values equal today, two exported.** Diffed:
  `GameRoom.js:31-36` = `HELLO_TIMEOUT_MS 10_000` (gateway `:21`, not
  exported), `MAX_CONNECTIONS 512` / `MAX_PER_ADDRESS 32` (gateway `:53`
  default parameters, not exported), `ABUSE_REFUSE_MS 30_000` (gateway
  `:26`, **exported**), `CONNECTS_PER_ADDRESS [60, 60_000]` (gateway
  `:31`, **exported**), `NO_ACCOUNTS` shape (gateway `:33`, not exported).
  §25's "six … including two the Node gateway exports at :26,31" is exact.
- **Tick/RTT divergence.** Workers `setInterval(…, TICK_MS)` (`GameRoom.js:194`;
  `TICK_MS = 1000/60`, `shared/constants.js:112`) = 16.67 ms vs Node
  `PUMP_INTERVAL_MS = 4` (`server/roomManager.js:42,612`). `DosWs.ping()` no-op
  (`GameRoom.js:75`), heartbeat never called, `conn.rtt` stays 0 (`:8-11`).
- **Licence/music/brand plugins; dev fs.** `licencePages()` (`vite.config.js:126-151`)
  reads `LICENSES` (`licenses.js:10` names Barlow Condensed); plugins at `:235`.
  Allow-repo-root + deny list (`:275-281`, comment `:272-274` as quoted);
  `cacheDir` per-port (`:239`), `strictPort: false` (`:271`) verbatim.

### Wrong or overstated in §25

1. **§25.7 precompress scope is false.** `server/precompress.js` *does*
   skip already-compressed material, three ways: extension must be in
   `COMPRESSIBLE_EXTENSIONS` (`server/static.js:98` — no png/jpg/webp/mp4/
   mp3/webm/ogg/woff2), gzip-magic files are skipped (`precompress.js:42`),
   and `.br`/`.gz`/`index.html`/`site.webmanifest` are skipped (`:18,36`).
   It also only touches files ≥8 KiB and ≤16 MiB (`:39`). My build printed
   `[precompress] 43 files` — siblings exist for 43+43 files, not "1,444".
   The census's 86 sibling files are inside the 1,444 count §25 treats as
   plain build files. Corollary error: "size/perf tests measure a build
   that production does not ship" — CI's production build (`ci.yml:36`,
   no skip env) *does* precompress; only `tests/build-size.test.js:44`
   sets the skip for its temp build, and that test gzips JS/CSS itself
   (`gzipTotal`, level 9), so content measured is identical; what differs
   is encoding quality (brotli-11 sibling vs on-the-fly brotli-5,
   `static.js:190-193,474-488`). Divergence real but misdescribed.
2. **§25.1 "two production servers" overstates production status.**
   The tunnel host is the only wired deployment: `AGENTS.md:97-101`
   describes only it; `tools/public-link.mjs` contains zero references
   to fps-server; `fps-server/README.md:16-18` calls itself "an
   alternative host … not wired into the Node deployment in any way" and
   `:120-122` says first real deploy is still the check for the asset-set
   limit. Correct framing: one production host, one complete but
   deploy-unverified second host in-repo. (§25's own audit-gap note
   admits no deploy was executed; the Blocker heading doesn't reflect it.)
3. **Welcome payload has already drifted** — missed by §25/§4.11.
   Node `welcome()` adds conditional `guestToken` and `client` fields
   (`gateway.js:107-109`) and reads `process.env.ENABLE_GRAVEYARD`;
   `GameRoom.js:108-119` has neither field and reads `env.ENABLE_GRAVEYARD`.
   The constants are equal today; the welcome message is not.
4. **§25.3 tunnel-upload cost overstated; arrow order reversed.**
   Player path is Pages → workers.dev Worker → VPC → tunnel → PC
   (`tools/public-link.mjs:3-5`), not "tunnel → VPC → Worker".
   Most bytes never touch the tunnel: Pages edge serves `/assets/`,
   models, art, audio, music, licenses (`tools/pages-assets.mjs:41-56`
   `edgeRoute`; `public-link.mjs:19-28`), uploaded once per build.
   Only HTML/manifest/json/xml/api/ws traverse Worker→tunnel (`:150-154`
   forces HTML `no-store`). Two 8 MB mp4s under `art/` are edge-served.
5. **§25.3 build-size blindness partly wrong.** `tests/build-size.test.js`
   *does* budget world assets per map and first-match (`:611-648`),
   each flyover ≤ `FLYOVER_MAX_BYTES = 8*1024*1024` with a lazy-load test
   (`:412-451`, `livingPlate.js:45`), kit packs (`:666-699`), and asserts
   every music slot ships (`:426-436`). Truly unbudgeted: total dist
   bytes, and the audio byte total (only file-set equality vs
   `SAMPLE_FILES` at `:405-410`). Also flyovers are menu plates
   (`livingPlate.js`), not "mp4s players wait for on map load".
6. **Audio count composition wrong.** Dist holds 517 `.mp3` + 517 `.webm`
   = 1,034 recorded files (517 distinct cues in `sampleFiles.js`, verified
   by import), plus 6 music `.ogg` = 1,040 audio files total. §25.3's
   "1,040 audio files (§14.1 dual-format)" reaches the right total by the
   wrong route; §14.1's "~520 cues × 2" is three cues over.
7. **§25.16 validation mechanism wrong, direction inverted.**
   `builder.finish()` throws on `validateMap` problems
   (`shared/maps/builder.js:957-958`); `buildEntry` catches and marks the
   map unavailable (`shared/maps/index.js:76-89`); `initMaps({build:true})`
   swallows per-map errors (`:104-112`); `buildWorldAssets` then uses
   `availableMapIds()` (`tools/worldAssets.mjs:107-109`). So an invalid
   map ships *no* assets and vanishes from the server too — consistent
   absence, green build — not "assets for a map the server will refuse".
   The `initMaps()` at `vite.config.js:186` (no build) only fetches
   `defaultMapId()` per `:182-187`; asset creation already ran built.
8. **§25.5 timeout scope wrong.** 90 min is per *job*; each of the 14
   matrix legs is its own job/runner with `fail-fast: false` (`ci.yml:48`).
   Only bodies-high (43 min) and killcam are cited at the edge; "both
   legs sit at the edge by design" misreads the matrix. The test job's
   own 45-min timeout (`:27`) is never mentioned in §25.
9. **§25.8 `UNKNEEL_WORLD_ASSETS=0` "silent hole" overstated.** With no
   meta tag the client builds the world by code (mesher chunk retained,
   `vite.config.js:156-157`; `staticWorld` lazy per `:257-260`) — degraded
   load path, not a broken game. And `tests/build-size.test.js:613-614`
   fails loudly if `index.html` names no world assets (when run in that env).
10. **§25.15 brandSlots half wrong.** Missing brand SVG makes
    `brandMarkup` throw (`tools/brandSlots.mjs:19` `readFileSync`) — build
    fails loud. Only `scanMusic` omits silently (`tools/music.mjs:26,30-44`),
    and the build-size music test asserts all slots + manifest (`:426-433`).
11. **§25.11 licence/font details off.** `fonts.css` is 51 lines (read),
    not 52. The Barlow credit is *correct*: `LICENSES` names Barlow
    Condensed (`licenses.js:10`) and the build ships
    `barlow-condensed-latin-700-….woff2` (build output). §25 missed that
    `tests/build-size.test.js:556-592` pins the exact licence file list
    and byte-equality with sources — drift fails the suite, it does not
    merely "faithfully publish".
12. **§25.12 CI sampling incomplete.** `npm ci` appears at `ci.yml:34`,
    `:155` and `job.yml:35`. `job.yml` (300-min timeout, arbitrary
    dispatch `command`, no concurrency) was never read by §25 despite
    being one of the two workflow files it cites.
13. **Build time 8.33 s not reproduced.** Mine: `✓ built in 15.50s` plus
    precompress `closeBundle` callback timed at 30.9 s by Vite's own
    `[PLUGIN_TIMINGS]` (wall-clock ≈46 s). 578 modules and 4 warnings
    reproduced exactly; the 8.33 s figure (§6) is machine/state-dependent
    and §25 repeats it as the build's cost without that caveat.
14. **§25.9 free-plan figures are second-hand and partly misweighted.**
    Every number matches `fps-server/README.md:57-79` (dated 2026-12-16
    doc read) verbatim — §25 labels them "summary's docs", fairly — but
    omits the Paid-plan lever (`README:77-79`) and that SQLite rows are
    ~0 *because nothing is persisted* (`:66`), not a budget pressure.
    "1,455 files" dry-run (`README:120-122`, unverified at deploy) sits
    unreconciled against §25's own 1,444-file census four findings earlier.
15. **§25.4 missed the other trigger gaps.** Correct that `main` push
    never runs CI, but `workflow_dispatch` *can* run on main
    (`ci.yml:15-20`, header `:10`), and there is no `pull_request` or
    `tags` trigger at all (grep: no matches) — fork PRs and tags get
    nothing, pushes to feature branches are the only pre-merge gate.
16. **§25.10 backup-dir example wrong.** `backups/` exists, but its
    `*.db` files match the `**/*.db` deny (`vite.config.js:279`);
    only `backup.log` is servable in dev. §25 also omits the loopback
    bind mitigation (`host: '127.0.0.1'`, `:269`).

### Missed major pipeline issues (not in §25)

- **A third host shape: the Dockerfile, never mentioned.** Stage 1 copies
  only `tools/music.mjs`, `tools/brandSlots.mjs`, `tools/worldAssets.mjs`
  (`Dockerfile:16-18`); a new tool import breaks Docker builds unless
  `Dockerfile`, `.dockerignore` (`:17-22`) and the pin test
  (`tests/server-docker.test.js:2,53`) change together. Runtime copies only
  `node_modules/ws` (`Dockerfile:39`) — a future runtime `three` import breaks
  at container boot. CONTRACT still lists it "Missing" (`CONTRACT.md:207`).
- **No deploy automation exists.** `.github/` holds only `ci.yml`+`job.yml`.
  Shipping is a human running `npm run play`/`run public` (`package.json:16,18`)
  or `wrangler deploy` by hand; `public-link.mjs` polls `dist/` every 5 s
  (`:57`) and uploads. CI-green never attests shipped bytes, and a laptop
  build made with `UNKNEEL_WORLD_ASSETS=0`/precompress-skip ships unchecked.
- **Broken maps vanish silently (the real §25.16).** `importMap` tolerates
  missing/syntax-broken map files (`shared/maps/index.js:61-74`, design
  note `:5-8`); the build-size test explicitly `continue`s past a
  `loadMap` throw (`tests/build-size.test.js:751-757`). A map that stops
  importing or validating produces a green build with the map absent
  from assets, manifest and server — no alarm anywhere in the pipeline.
- **World-asset cache invalidation holes.** `sourceHash` follows only relative
  literal imports via regex (`tools/worldAssets.mjs:44`); bare/variable-path
  and non-import data deps are missed (maps/surfaces sweep `:41-42` partly
  compensates). Cache at `node_modules/.cache/unkneel-world/<hash>` (`:106`),
  `index.json` written last (`:160`) but hits return bytes unchecked (`:111-122`).
  Coupling is wider than §25.8: `vite.config.js:6-15` imports world/materials
  code at startup, so a top-level throw breaks even `vite` dev.
- **Immutable-cache rule triplicated.** `/assets/` → 1-year immutable in
  `server/static.js:462`, `tools/pages-assets.mjs:49` (stringified into the
  Pages `_worker.js`, `public-link.mjs:82-84`), asserted per-file in tests
  (`build-size:647,693`) — but no test asserts every `/assets/` file is
  hash-named. One unhashed file there is cached a year by browser *and* edge;
  world `.gzbin` names are sha256-hashed today (`worldAssets.mjs:169-171`).
- **Workers host drops the Node security headers.** `server/static.js:395-398`
  sets CSP/Referrer/Permissions (+HSTS) on *every* response; `fps-server/src/index.js`
  sets only `Cache-Control` (`:47`) and passes assets through (`:36-38`) — no CSP
  on that host. It also inherits ASSETS' whole-file `Range` answer (Pages edge
  acknowledges this at `public-link.mjs:89-92`), breaking `static.js:493-509` streaming.
- **Gateway-copy divergences beyond constants.** No control-frame counting
  (Node `gateway.js:127-131,236-239`), no `MAX_CLIENT_FRAME_BYTES` cap (`:54`),
  IP from `CF-Connecting-IP` only (`GameRoom.js:229`) vs Node proxy-trust chain
  (`gateway.js:80-92`) — abuse caps count a different identity per host. A
  seventh copied literal: hello close code 1008 (`GameRoom.js:209` vs `:24`).
- **CI build multiplication and cancellation.** Test job builds
  (`ci.yml:36`), build-size test rebuilds into temp, and *each selected
  browser leg's job rebuilds again* (`:158`) — up to 14 precompress
  passes (30.9 s each locally) testing throwaway dists that are then
  discarded. `cancel-in-progress: true` per ref (`:21-23`) means a
  dispatch re-run cancels an in-flight push run mid-browser-legs.
  Actions are mutable `@v4` tags and neither workflow sets `permissions:`
  (grep: no matches) — supply-chain surface §25.12 gestures at but misses.
- **`job.yml` is an unaudited privileged runner.** Dispatch-only,
  300-minute timeout, runs an arbitrary input shell command after
  `npm ci` (`job.yml:28,38-41`), gated only by repo write access
  (comment `:6`), no concurrency limit. §25 never read it.
- **Licence public-dir hole.** Sources under `client/public/licenses/`
  are skipped by the plugin (`vite.config.js:132`) on the assumption
  Vite's public copy carries them; delete `phosphor.txt` there and the
  built index links a 404 with a green build — only the build-size test
  (`:561`) catches it. Two mechanisms (public copy vs plugin copy, the
  latter for `client/public/audio/LICENSES.md`) feed one output dir.
- **Edge vs origin cache divergence.** Edge serves non-`/assets/`
  statics as `no-cache` revalidate (`pages-assets.mjs:52`) while Node
  serves the same files `max-age=3600` (`static.js:107,462`) — freshness
  depends on which door served the file. The watcher's build version is
  `index.html` size+mtime (`pages-assets.mjs:72-79`); a same-size,
  same-mtime-tick rebuild is invisible to it (narrow, noted honestly).

### §25 verdict summary

| §25 item | Verdict |
|---|---|
| 1 two hosts | Overstated (2nd host not production-wired); constants/tick/RTT exact; welcome drift missed |
| 2 run_worker_first | Confirmed; no-test claim confirmed by grep |
| 3 52 MB / budgets blind | Census exact; upload + blindness claims overstated (edge, world/flyover budgets) |
| 4 branches-ignore main | Confirmed core; dispatch/PR/tags gaps missed |
| 5 browser timeouts | Quote exact; per-leg scope wrong; WebGL guard missed |
| 6 chunk limit 2500 | Number confirmed; intent speculative |
| 7 precompress skip | Env confirmed; scope/sibling claims false (43 files) |
| 8 world assets in bundler | True; `=0` consequence overstated |
| 9 free-plan maths | Verbatim from fps README (2026-12-16); Paid lever + rows≈0 omitted |
| 10 dev fs deny | List confirmed; backups example wrong; loopback bind missed |
| 11 licences plugin | Mechanism confirmed; test pin missed; Barlow credit correct |
| 12 no audit/dependabot | Confirmed absent; job.yml + action pinning missed |
| 13 cacheDir per-port | Confirmed as fact |
| 14 strictPort/proxy | Confirmed; `/api`+`/r/` proxies unmentioned |
| 15 music/brand silent | Half wrong (brand throws; music test-pinned) |
| 16 validation passes | Mechanism wrong — invalid maps vanish, build green |

*Gaps (honest): Free-plan figures are `fps-server/README.md`'s 2026-12-16
doc reads, not re-verified against live Cloudflare docs this session;
no deploy, wrangler or tunnel was executed, so Workers/Pages behaviour
(run_worker_first asset bypass, ASSETS Range answers, file-count limits)
is verified from source only. CI run 49629036841 / 20m26s was not
re-queried (no `gh` evidence in-repo); the 8.33 s build time was not
reproduced (15.50 s + 30.9 s precompress callback here). Vite's built-in
default deny list was taken from the config comment, not Vite internals.*
