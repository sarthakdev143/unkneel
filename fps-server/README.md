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

Pass = both probes reach `phase=live` with snapshots/acks flowing. (The
botclient also prints two `spawnSwap` protocol errors and exits 1: that
harness predates those message types — known, unrelated to this port.)

## Deploy

```sh
cd fps-server
npm install                 # once: installs wrangler (devDependency)
npx wrangler deploy
```

With a token instead of interactive login, set `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` in the environment (the repo-root `.env` already
holds values for this account; the token must be allowed to edit Workers
Scripts and create Durable Object namespaces — if `wrangler deploy`
complains about permissions, use `npx wrangler login` once).

The deployed address is `https://fps-server.<account-subdomain>.workers.dev`;
players load it and the socket goes to the same host's `/ws`, as on Node.

## Free-plan budget (checked against the live Cloudflare docs)

Numbers below are from developers.cloudflare.com/durable-objects/platform/
{limits,pricing} and workers/platform/limits, read 2026-12-16.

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

Adapted, transport only:

- DO sockets have no `ping()`: the heartbeat/RTT measurement cannot run
  (the edge answers protocol pings itself, and the client answers no
  server-started probe). Liveness is the peer's own traffic, reaped after
  `WS_PING_MISSES` x `WS_PING_INTERVAL_MS` of silence (the gateway's own
  budget, sweep in `GameRoom.sweep`); `conn.rtt` stays 0 until the client
  echoes a server probe, so lag compensation keeps its 200 ms floor and
  lobby ping readouts are meaningless on this host.
- `run_worker_first = true` on assets, so the Worker (not the asset layer)
  answers `/` and fills the site tokens in `index.html` per request, like
  `server/static.js` does. Token filling is `shared/siteTokens.js`, shared.
- `?room=` in the socket URL picks the Durable Object. With no parameter
  (the real client) everyone shares the `main` object, which internally
  hosts the usual coded rooms exactly like one Node process.

Missing (deliberate, follow-ups):

- **Accounts**: no Google sign-in, progression or unlocks here. The socket
  plays as a degraded guest (the `accounts: null` server shape) and `/api/*`
  answers 404. Porting accounts means D1/KV storage — separate work.
- **Persistence**: rooms/matches are in-memory. A DO eviction or redeploy
  resets everything, exactly like restarting the Node server. Nothing is
  written to SQLite storage.
- Generated routes from the Node server that aren't assets (`/lan.json`,
  per-origin robots/sitemap) are not replicated; static files in `dist/`
  are served as built.
- `ENABLE_GRAVEYARD` off unless set as a var (zombies mode/map gating
  follows selectableMaps as on Node).

## Unsure / verify on first real deploy

- The account token's Durable Objects permission (see Deploy above).
- Whether `wrangler deploy` accepts the 1,455-file asset set under the
  account's Workers Static Assets file-count limit (dry-run read them
  fine locally; the deploy is the first real check).
- Long-match behaviour under DO eviction while sockets are open: with
  `accept()` sockets the object is resident and billed, so eviction should
  not occur mid-match; untested over hours.
