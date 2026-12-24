# UNKNEEL on Cloudflare Workers + Durable Objects (Free plan)

The multiplayer server on Cloudflare, for free, no credit card:

- `src/index.js` — the Worker: serves the built client (`../dist`) from Workers
  Static Assets and routes `/ws` upgrades to a GameRoom Durable Object. The
  client is unchanged and keeps using `wss://<same host>/ws`.
- `src/GameRoom.js` — one Durable Object per `?room=` name (default `main`).
  Inside it runs the production server stack unchanged: `RoomManager`,
  `Match`, bots and the deterministic `shared/sim` at 60 Hz, driven by
  `RoomManager.pump()` on an interval that exists only while at least one
  player is connected. Rate limits are the gateway's (`Connection.allow`
  classes, abuse strikes, per-address connection caps), with the socket
  surface adapted to a DO WebSocket (see below).

This is an *alternative* host for the same game, alongside the Node server
on the owner's PC (`npm run play` / `npm run public`). It is not wired into
the Node deployment in any way.

## Run locally

```sh
# from the repo root: the client build the Worker serves
npm run build

cd fps-server
npx wrangler dev --port 8787          # http://127.0.0.1:8787
```

Smoke test with the repo's bot client (two players, a full match):

```sh
node ../tools/botclient.mjs --url=ws://127.0.0.1:8787/ws --n=2 --seconds=17 --map=testrange --mode=tdm --bots=2
```

Pass = both probes reach `phase=live` with snapshots/acks flowing and the
botclient exits 0 (`botclient: OK, no protocol errors`). Benign informational
messages it never acts on (`spawnSwap`, `profile`, `progress`, the bomb
notices, … — the `IGNORED_S2C` set in `tools/botclient.mjs`) are accepted and
ignored; only an `error`/`kicked` message, an undecodable frame or an
unknown message type fails the run.

## Configuration

`process.env` inside the Durable Object is filled by the
`nodejs_compat_populate_process_env` compatibility flag in `wrangler.toml`, not by
a date bump: `compatibility_date = "2025-01-01"` predates the automatic
population, and moving the date would switch on every other 2025 default at once.
The flag is not optional, because the shared code reads the environment directly:

- `ENABLE_GRAVEYARD` is read through `process.env` by `server/roomManager.js:195`
  and `server/room.js:553,687`, while this host's `welcome()` advertises it from
  `this.env` (`src/GameRoom.js`). Without the flag the two disagree — the lobby
  offers Graveyard and the room refuses it. With it, `[vars]` and secrets land in
  `process.env` and both read the same value. Graveyard is enabled on this host
  via `ENABLE_GRAVEYARD = "1"` under `[vars]`.
- `PVS_CULL = "1"` is retained in `[vars]` (`wrangler.toml:39`), the value the
  Node host forces at start (`server/index.js:200`). The snapshot gate is
  `match.pvsCull || process.env.PVS_CULL === '1'` (`server/snapshot.js:418,470`),
  and `GameRoom` passes `pvsCull: this.env.PVS_CULL !== '0'` at construction
  (`src/GameRoom.js:140` via `server/roomManager.js:67` into each match,
  `server/room.js:704`): unset or junk values leave culling on here
  (fail-closed), and only an explicit `'0'` disables it.
- `GA_ID` / `CLARITY_ID` are read per request from `env` when `index.html` is
  filled (`src/index.js`), this host's version of `server/static.js:262`. Both are
  commented out in `[vars]`: with neither set, the page loads no third-party
  script.

## Deploy

```sh
# from the repo root: the client build the Worker uploads
npm run build

cd fps-server
npm install                 # once: installs wrangler (devDependency)
npm run deploy              # uploads ../dist as it stands at that moment
```

`npm run deploy` is `deploy.mjs`: it reads the hashed entry script the just-built
`../dist/index.html` loads (the same `server/clientBuild.js` helper the Node host
reads at boot) and passes it to `wrangler deploy` as `--var CLIENT_BUILD:<entry>`, so
`GameRoom.welcome()` sends it as `welcome.client`. It refuses to deploy without a
built entry — run `npm run build` first — rather than silently shipping with no
`client` field. A bare `npx wrangler deploy` still works, but sends no `client`
field (harmless: unset/empty omits it, and the page's once-a-minute self-poll still
prompts). Extra wrangler args pass through: `npm run deploy -- --dry-run`.

Checklist:

- **Redeploy this Worker after every client ship.** Static assets are uploaded and
  pinned at deploy time, so a deploy that predates a client change keeps serving
  the old `dist`. A client-only change is not refused by the protocol (`BUILD_ID`
  hashes the rules tables, `shared/build.js`), so the stale page simply plays; a
  change to constants or weapons changes `BUILD_ID`, and the stale page is then
  refused with `VERSION` until the redeploy.
- If `wrangler` ever rejects `nodejs_compat_populate_process_env` on
  `compatibility_date = "2025-01-01"`, bump the date and re-audit the defaults it
  turns on; do not drop the flag (see Configuration).

With a token instead of interactive login, set `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` in the environment (the repo-root `.env` already
holds values for this account; the token must be allowed to edit Workers
Scripts and create Durable Object namespaces — if `wrangler deploy`
complains about permissions, use `npx wrangler login` once).

The deployed address is `https://fps-server.<account-subdomain>.workers.dev`;
players load it and the socket goes to the same host's `/ws`, as on Node.

## Free-plan budget (figures read 2026-12-16)

Numbers below are from developers.cloudflare.com/durable-objects/platform/
{limits,pricing} and workers/platform/limits, read 2026-12-16 and not re-verified
since: treat them as dated prose, not a live guarantee. The script-size figure is
a local dry-run measurement from the same date.

| Meter | Free allowance | This design's use |
|---|---|---|
| DO requests | 100,000/day billed requests. Incoming WS messages bill at **20:1** (100 messages = 5 requests); outgoing are free; alarms bill 1 each. | ~2M incoming messages/day before the cap. At the client's current 60 inputs/s/player: one full 12-player room burns ~46 min/day, 2 players ~4.6 h/day. At 30 Hz inputs, double. |
| DO duration | 13,000 GB-s/day (0.125 GB-s per resident second) | One room resident while connected: ~28.9 h/day of residency fits. The loop stops when the room empties, so mostly this is match hours, not wall-clock days. |
| SQLite rows written | 100,000/day (each `setAlarm` = 1 row) | ~0: nothing is persisted, and the tick is `setInterval` under `accept()`, not alarms (a 60 Hz alarm loop would burn 216k rows/hour and fail outright). |
| CPU | 30 s per incoming message, reset by each new message | Tick cost is ~0.35 ms (server-perf test, 12 humans); inputs arrive constantly, so the budget never binds. |
| Script size | small (Workers Free upload limit) | 307 KiB gzip total (dry-run measured). |

What does **not** fit, plainly: a busy always-full server. The binding
constraint is incoming-message billing — it is charged on receipt, so
dropping or coalescing inputs server-side saves CPU but not budget. The
real lever is the client sending inputs at ~30 Hz (server repeats the last
cmd on the off ticks, which the shared cmd queue already models): that
halves the burn. The client is unchanged in this port (per the brief), so
today's client at 60 Hz is the ~46 min/day full-room figure above. Treat
Free as "friends-and-testing scale", not production scale; Workers Paid
($5/mo) raises requests to 1M/month included and duration to 400k GB-s/mo,
which changes the math by ~10x per day-equivalent.

Durable Object placement follows the first connecting player, so an
India-first room lands near India — the latency profile players there get
from the PC host is preserved or improved.

## What is reused, what is adapted, what is missing

Reused unchanged: `shared/sim`, `shared/protocol` (formats, binary
snapshots), `RoomManager`, `Match` and modes, bots, `Connection` rate
limits, gateway message classification/strikes/hello/welcome flow.

Adapted (transport, and what the edge adds):

- DO sockets have no `ping()`: the heartbeat/RTT measurement cannot run
  (the edge answers protocol pings itself, and the client answers no
  server-started probe). Liveness is the peer's own traffic, reaped after
  `WS_PING_MISSES` x `WS_PING_INTERVAL_MS` of silence (the gateway's own
  budget, sweep in `GameRoom.sweep`); `conn.rtt` stays 0 until the client
  echoes a server probe, so lag compensation keeps its 200 ms floor and
  lobby ping readouts are meaningless on this host.
- The gateway's `ws` `maxPayload` has no DO socket equivalent, so `GameRoom`
  enforces the shared `MAX_CLIENT_FRAME_BYTES` (`shared/constants.js:325`)
  before decoding (`src/GameRoom.js:189-195`): an oversized frame is answered
  `ERR.BAD_MESSAGE` and struck as malformed.
- `run_worker_first = true` on assets, so the Worker (not the asset layer)
  answers page and manifest requests and fills the site tokens in both
  `index.html` and `site.webmanifest` per request, like `server/static.js` does.
  Token filling is `shared/siteTokens.js`, shared.
- `?room=` in the socket URL picks the Durable Object. With no parameter
  (the real client) everyone shares the `main` object, which internally
  hosts the usual coded rooms exactly like one Node process.
- Security headers on the page and manifest: `src/index.js` copies
  `server/static.js`'s `Referrer-Policy`, `Permissions-Policy`,
  `Content-Security-Policy` and `X-Content-Type-Options: nosniff` literals (that
  module imports `node:fs`, so it cannot be bundled) and adds
  `Strict-Transport-Security` only when the request arrived over https, the rule
  `secureRequest` applies on Node. Both `text/html` and
  `application/manifest+json` responses are rebuilt with filled tokens, these
  headers and `Cache-Control: no-cache`; `tests/fps-server-drift.test.js` keeps
  the copies equal to the source.

Missing (deliberate, follow-ups):

- **Headers on everything but the page and manifest.** Other assets, `/healthz`
  and `/api/*` go out bare, where Node sets `Referrer-Policy`,
  `Permissions-Policy` and `Content-Security-Policy` (plus
  `Strict-Transport-Security` over https) on every answer
  (`server/static.js:396-399`) and `X-Content-Type-Options: nosniff` on its
  responses (`server/static.js:162,310,466`). The page's own CSP and
  Referrer-Policy govern the assets it loads, and rebuilding an asset response to
  add headers would sit next to its content-encoding and immutable cache headers
  for no gain; `/healthz` and the JSON 404 are the honest remainder of the gap.
- **A health check that means something.** `/healthz` here never touches a Durable
  Object, so it is green while no room is resident, a room's pump is wedged, or
  every DO request is failing. The Node host answers `503 degraded` when the
  account store is failing; there is no equivalent. Proposed, not implemented:
  route the probe into the room DO (`/healthz?room=` →
  `GAME_ROOM.get(idFromName(room)).fetch('/healthz')`) and answer `ok` only when
  the object reports its loop alive and its last tick recent, accepting one billed
  DO request per probe. Until then, read this host's `/healthz` as "the Worker
  deployed", not "the game is playable".
- **Room name validation.** `?room=` goes straight into `idFromName` with no check
  (`src/index.js`). Node only ever sees a room code as a validated message field —
  five characters from `ROOM_CODE_ALPHABET` (`shared/constants.js`), shape-checked
  in `server/validate.js` — while here any string of any length mints its own
  object, and every connection cap and rate limit is per object, so fresh names
  mint fresh buckets and fresh billed instances (CRITIQUE §15.9, verify-15 N2).
  The fix is a length/alphabet allowlist before `idFromName`; not done.
- **Accounts**: no Google sign-in, progression or unlocks here. The socket
  plays as a degraded guest (the `accounts: null` server shape) and `/api/*`
  answers 404. On a hello with no (or a malformed) guest token, `GameRoom`
  mints an ephemeral degraded token `g.<32 hex>.do` and sends it as
  `welcome.guestToken`; the client stores it and presents it on reconnect so
  the same guest id can rebind a seat held after a drop. A well-shaped token
  `g.<32 hex>.*` is taken as-is (its id extracted, signature unchecked), so the
  stored token re-derives the same guestId after a DO eviction or redeploy; only
  a malformed token mints a new id. It carries no Node signature (Node's
  `verifyGuest` refuses the `.do` form) and no stored data, and in-memory rooms
  and seats are lost on eviction (see Persistence). Porting accounts means D1/KV
  storage — separate work.
- **The welcome `client` field**: conditional, as on Node. `GameRoom.welcome()`
  sends `client` only when the `CLIENT_BUILD` var names the hashed entry script
  the served `dist/index.html` loads (`deploy.mjs` sets it at deploy from that
  file — see Deploy; unset or empty sends no field, as Node sends none without a
  build). The page's once-a-minute self-poll still prompts either way.
  `tests/fps-server-drift.test.js` pins both cases and the deploy wiring.
- **Persistence**: rooms/matches are in-memory. A DO eviction or redeploy
  resets everything, exactly like restarting the Node server. Nothing is
  written to SQLite storage.
- Generated routes from the Node server that aren't assets (`/lan.json`,
  per-origin robots/sitemap) are not replicated; static files in `dist/`
  are served as built.

## Unsure / verify on first real deploy

- The account token's Durable Objects permission (see Deploy above).
- Whether `wrangler deploy` accepts the 1,455-file asset set under the
  account's Workers Static Assets file-count limit (dry-run read them
  fine locally; the deploy is the first real check).
- Long-match behaviour under DO eviction while sockets are open: with
  `accept()` sockets the object is resident and billed, so eviction should
  not occur mid-match; untested over hours.
- Graveyard horde/wave smoke on the real DO: still unverified (wave load under
  the DO budget is untested).
