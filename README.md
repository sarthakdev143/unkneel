# UNKNEEL

UNKNEEL is a multiplayer tactical first-person shooter that runs in a desktop browser. One
person starts the server, shares a link, and 2 to 12 players (optionally padded with bots) are in a
match a few seconds later: Classic, Deathmatch, Demolition and Stronghold (plus Graveyard, a
zombies mode the server enables with `ENABLE_GRAVEYARD=1`), twelve weapons (eleven guns and the
Graveyard-only Hydra RPG), a knife, grenades, loadouts, kill streaks and medals, a lobby with chat,
accounts with progression and unlocks, and an end-of-match scoreboard.

The game ships with its own art, models, textures, sounds and music (licences are listed in
Settings > Licences); maps are built in code. Guest play keeps progress in a SQLite database on
your server. Google sign-in is optional, analytics are off unless you set `GA_ID` or `CLARITY_ID`,
and the optional support link uses Buy Me a Coffee. Nothing else is requested from third parties.

## Requirements

- **To host:** Node.js 22.13 or newer (24 recommended; accounts use its built-in `node:sqlite`) and npm. Any OS. One TCP port (3000 by default).
- **To play:** a desktop browser with WebGL 2 (current Chrome, Edge or Firefox), keyboard and
  mouse. A discrete GPU is recommended; integrated graphics work on the `low` preset, and the
  quality adapts by itself when set to `auto`.

## Quick start

```sh
npm install
npm run play
```

Then open <http://localhost:3000>. `npm run play` builds the client into `dist/` and starts the
server; it is the same as:

```sh
npm run build   # build the client once
npm start       # start the server (node server/index.js)
```

The server prints one line when it is up, including the address other machines on your network
can use:

```
[server] 18:04:11 UNKNEEL 1.0.0+a8e3a05b listening on http://localhost:3000 (maps: ...; bots: on)
[server] 18:04:11 on your network: http://192.168.1.20:3000
```

Stop it with Ctrl+C: rooms are closed and every player is told the server is going away.

## Playing with friends

1. Optionally enter a callsign (Play never stops for one; without it a generated name is used),
   then press **Play** (it also reads *Quick match*): that drops you into a public match straight
   away, one already running if there is one, otherwise a new one with bots. The mode tag in the
   corner of the Play card opens the mode picker, where a card chooses the mode and its Play starts
   the search.
2. For a private match, choose **Private room** on the main menu. Pick a mode and press
   **Create room**; or type a five-character code under *Or join with a code* and press **Join**.
   In the lobby, press **Copy invite link** and send it. The link looks like
   `http://<host>:3000/?room=K7QXM`.
3. The host opens **Match setup** and picks the map, mode, score limit (or rounds), time limit,
   number of bots (0 to 11), bot skill and visibility, then presses **Start match**. Friends who
   arrive later join the running match.

**Training** (a tile on the main menu) opens the test range in-page, with no room and no server
needed: five targets to try weapons, recoil, mantling and tactical sprint on. Leaving it (pause
menu) returns to the main menu.

Room sizes include bots: Classic and Deathmatch hold 12, Demolition and Stronghold 10, and
Graveyard 4; no room seats more than 12 players. Bots make room when humans join and fill the seats
again when humans leave. If the host leaves, the player who has been in the room longest becomes
host. The host can remove a player from the lobby list; a removed player cannot rejoin that room for
ten minutes.

### Friends in another house: which way to host

Distance does not matter much; the path between the machines does. Pick one:

| Way | When | Ping your friends get |
| --- | --- | --- |
| **Tunnel** (below) | Quickest start: no router settings, works even when your internet provider puts you behind carrier-grade NAT (common on home and mobile connections) | Their ping to the tunnel provider's nearest city, plus yours: typically 20 to 60 ms in the same city |
| **VPS** (below) | Regular play, or a public game: nobody's PC has to stay on, and every player has a short path to a data centre near the group | Each player's ping to the data centre |
| **Port forwarding** | Only if your connection has a public IPv4 address: forward TCP 3000 on your router to the PC and share `http://<your public IP>:3000/?room=CODE` | Direct, the lowest of all |

What the game does with that ping: your own movement and shots never wait for the server (they
are predicted on your machine and confirmed afterwards), hits are judged where you saw the target
(lag compensation up to 300 ms), and the other players are drawn about 100 ms in the past so they
move smoothly, more when the connection is uneven (up to 250 ms). Under 100 ms it plays like a LAN
game; up to about 200 ms it stays playable. A dropped packet on the link holds the next updates
back for a moment (the game runs over WebSockets, which are TCP): the other players carry on along
their last motion for up to 100 ms, then hold still until the updates arrive. Measured in a
40-second bot match through 120 ms of added round trip, 30 ms of jitter and a stall on 2% of
messages (a rough mobile link): 231 ms ping, other players drawn 190 ms in the past and moving on
extrapolation for 3% of frames, and 34 small corrections to your own position, the largest 14 cm.

What a full room costs, measured with `node tools/load-test.mjs` (12 players, server
on a laptop CPU):

| | |
| --- | --- |
| Server CPU | 3 to 6% of one core (0.5 to 0.8 ms per 60 Hz tick; under 5 ms at p99) |
| Download per player | about 180 kbit/s |
| Upload per player | about 17 kbit/s |
| Host's upload | about 2 Mbit/s for 11 friends while the host also plays on that machine |
| World updates | 30 a second; on a Windows host 17 to 50 ms apart instead of an even 33 (the system timer ticks every 16 ms), which the 100 ms of interpolation absorbs |

So any connection that streams video can play, and a home connection can host a full room if its
upload is a few Mbit/s. On a weak laptop the game itself, not the server, is what needs the CPU.

### On the same network (LAN)

Start the server on one machine and give the others the "on your network" address it printed, for
example `http://192.168.1.20:3000/?room=K7QXM`. If they cannot connect, allow inbound TCP 3000 in
the host's firewall:

- Windows: accept the "Allow access" prompt the first time Node listens, or add an inbound rule
  for TCP 3000 in *Windows Defender Firewall*.
- Linux with ufw: `sudo ufw allow 3000/tcp`
- macOS: *System Settings > Network > Firewall*, allow incoming connections for `node`.

### On a VPS

Any small Linux server is enough (one match of 12 costs about 3% of a core; see the figures above).

```sh
# on the server, in the project folder
npm ci
npm run build
NODE_ENV=production PORT=3000 npm start
```

`NODE_ENV=production` is the safe setting for any server others can reach, and leaving `NODE_ENV`
unset behaves the same way: test sign-in stays off whatever else is set (see
[Accounts and sign-in](#accounts-and-sign-in-google)). Never set `DEV_LOGIN=1` on such a server.

Open the port (`sudo ufw allow 3000/tcp`) and share `http://<server-ip>:3000`. The same port
carries the web page and the game's WebSocket (`/ws`), so there is nothing else to open.

To keep it running after you log out, a systemd unit works well
(`/etc/systemd/system/unkneel.service`):

```ini
[Unit]
Description=UNKNEEL game server
After=network.target

[Service]
WorkingDirectory=/opt/unkneel
Environment=PORT=3000 NODE_ENV=production
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
User=unkneel

[Install]
WantedBy=multi-user.target
```

Installs from before the rename have `/etc/systemd/system/breachline.service`, `/opt/breachline`
and a `breachline` user: either keep those names, or stop and disable the old unit, move the
folder and rename the user before enabling `unkneel.service`.

#### Behind a reverse proxy, with HTTPS

Put a reverse proxy in front for a domain name and TLS. The proxy must pass WebSocket upgrades
for `/ws`; the client always connects to `ws(s)://<the page's host>/ws`, so it follows whatever
address and scheme the page was loaded from.

Caddy fetches and renews the certificate by itself. `Caddyfile`:

```
play.example.com {
	reverse_proxy localhost:3000
}
```

For a quick check without a config file: `caddy reverse-proxy --from :8080 --to localhost:3000`.

nginx:

```nginx
server {
    listen 443 ssl;
    server_name play.example.com;
    ssl_certificate     /etc/letsencrypt/live/play.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/play.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
    }
}
```

Notes:

- With the proxy on the same machine, close port 3000 to the outside:
  `HOST=127.0.0.1 TRUST_PROXY=1 npm start` binds the server to loopback only and lets it read
  the players' addresses from the proxy.
- Plain `http://` is fine for LAN play. Over the internet use HTTPS: an `https://` page can only
  open a secure WebSocket (the client does this automatically), and browsers offer the
  one-click **Copy invite link** only on `https://` or `localhost` (elsewhere, copy the address
  bar).
- `TRUST_PROXY` is what makes the per-address limits (connections, rooms, joins, a host's kick)
  apply to each player instead of to the proxy. The server believes `X-Forwarded-For` only from
  the proxies you name, and takes the entry the proxy itself appended (the last one), so a player
  cannot pick an address by sending the header:
  - `TRUST_PROXY=1`: a proxy or tunnel on the same machine. Caddy and the nginx block above set
    the header; so do cloudflared and ngrok.
  - `TRUST_PROXY=10.0.0.5` (comma-separated for several): a proxy on another machine, by the
    address it connects from. Keep port 3000 reachable from that proxy only.
  - `PROXY_HOPS=2`: two proxies in a row in front of the server (for example a CDN in front of
    your nginx). The default is 1.

  Without `TRUST_PROXY` the header is ignored: connections from the machine itself (a local proxy
  or tunnel) are then not counted per address at all, and everything else is counted by the
  address the socket comes from. The log says so once when players start arriving through a
  local proxy or tunnel that way.
- The page names its own address for link previews (the picture and title WhatsApp or Discord
  show under an invite link) and for search engines: the `Host` header, and `https://` when a
  proxy or tunnel on the same machine says so in `X-Forwarded-Proto`. A proxy may also set the
  host (`X-Forwarded-Host`), and a proxy on another machine the scheme, only under the same
  `TRUST_PROXY` rule.

### Through a tunnel

No port forwarding and no server of your own: run the game on your PC and let a tunnel give it a
public HTTPS address. Start the game (`npm run play`), then one of:

```sh
cloudflared tunnel --url http://localhost:3000     # Cloudflare quick tunnel
ngrok http 3000                                    # ngrok
tailscale funnel 3000                              # Tailscale Funnel
```

Each prints a public `https://...` address; share `https://<that address>/?room=CODE`. All three
carry WebSockets. Expect the extra hop to add some latency compared with a direct connection.
For a game that is open to strangers, start the server with `TRUST_PROXY=1` (see the notes above)
so the limits and kicks apply per player. Either way the invite link's preview (picture and
title in WhatsApp or Discord) points at the tunnel's `https://` address.

#### A link that never changes, free (Cloudflare + a named tunnel)

`npm run public` keeps one fixed address, `https://unkneel.pages.dev`, with no domain and no
cost. The path in is a **named** Cloudflare tunnel (created once, run by the `cloudflared`
connector service): players → Pages (`_worker.js` proxies to the Worker) → the workers.dev
Worker → a Workers VPC service pinned to `127.0.0.1:3000` through that tunnel → the game
server. The address never rotates, so a PC or tunnel restart needs no redeploy (an account-less
quick tunnel mints a new hostname per start, and a deployed Worker naming a dead one takes
everybody down — that is why this link does not use one).

1. Create the named tunnel once and run its connector: `cloudflared tunnel create unkneel`
   (or any name; `TUNNEL_NAME` to choose another), then install it as a service
   (`cloudflared service install`) so it starts with the PC.
2. In `.env` at the repo root: `CLOUDFLARE_API_TOKEN` (an account token with **Cloudflare Pages:
   Edit**, **Workers Scripts: Edit** and the tunnel/VPC permissions) and `CLOUDFLARE_ACCOUNT_ID`.
3. Start the game behind it: `TRUST_PROXY=1 PROXY_HOPS=2 npm run play`, and in a second terminal
   `npm run public`.

`npm run public` deploys the Worker (`WORKER_NAME`, default `unkneel`, at
`unkneel.<your-subdomain>.workers.dev`, so older links keep working) with its VPC service
binding (`VPC_SERVICE_NAME`, default `unkneel-live`) and a forwarding script (`_worker.js`) to a
Pages project (`PAGES_PROJECT`, default `unkneel`, created on first use). Both front doors are
named after the address players used, and the game's WebSocket rides the same path. The loop
retries until the tunnel connector is connected, redeploys the path if the public health check
fails three times while the local server answers (healing drift), and stops at "UNKNEEL is
restarting" while the PC or the server is down. The free plans allow 100,000 requests a day;
a WebSocket counts once, however long the match.

### Docker

```sh
docker build -t unkneel .
docker run --rm -p 3000:3000 unkneel
```

The image builds the client in one stage and ships only Node, the server, the shared rules and
the built client in the second. Use `-p 8080:3000` to publish it on another port, and
`docker stop` for a clean shutdown. The address to share is the one of the machine running
Docker with the published port (the left side of `-p`), for example `http://192.168.1.20:8080`:
a container cannot know either, so its log does not print an "on your network" line. Docker
Compose:

```yaml
services:
  unkneel:
    build: .
    ports: ["3000:3000"]
    env_file: .env
    volumes: ["./data:/app/data"]
    restart: unless-stopped
```

The image keeps accounts and progress in `/app/data` (a volume): mount a folder there, as above,
or progress is lost when the container is removed. See [Data and backups](#data-and-backups).

## Server options

Set through environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | TCP port for the page and the WebSocket. |
| `HOST` | all interfaces | Address to bind, e.g. `127.0.0.1` behind a local reverse proxy. |
| `MAX_CONNECTIONS` | `512` | Sockets accepted at once. |
| `TRUST_PROXY` | off | `1`: believe `X-Forwarded-For` (and `X-Forwarded-Proto`, `X-Forwarded-Host`) from a proxy or tunnel on this machine. A list of addresses: also from those proxies. See the reverse proxy notes. |
| `PROXY_HOPS` | `1` | How many proxies stand in front of the server (which entry of `X-Forwarded-For` is the player). |
| `DATA_DIR` | `data/` in the project | Where the accounts database (`unkneel.db`; a lone legacy `breachline.db` is honoured) and the generated session secret live. |
| `GOOGLE_CLIENT_ID` | not set | The Google OAuth client id for "Sign in with Google". Not set: the button says sign-in is not set up. |
| `SESSION_SECRET` | generated | Signs guest and session tokens; at least 32 characters. Not set: a random one is written to `DATA_DIR/session-secret` (with a warning in production). |
| `BMC_WEBHOOK_SECRET` | not set | The Buy Me a Coffee webhook secret. Not set: the webhook answers 503. |
| `BMC_PAGE_URL` | not set | Your Buy Me a Coffee page. The "Support the game" link shows only when this, `BMC_WEBHOOK_SECRET` and `GOOGLE_CLIENT_ID` are all set. |
| `DEV_LOGIN` | off | `1` with `NODE_ENV=development`: `?devlogin=<name>` test accounts, for local testing. Ignored in production (the default when `NODE_ENV` is unset). Never on a server others can reach. |
| `NODE_ENV` | unset (production behaviour) | Only `development` turns production behaviour off (it allows `DEV_LOGIN=1`). Production keeps test sign-in off even with `DEV_LOGIN=1`, and acknowledges BMC test events without giving the badge. |
| `SERVER_PRIORITY` | `above` on Windows, `normal` elsewhere | `normal`, `above` or `high`: the server process's scheduling priority. |
| `ENABLE_GRAVEYARD` | off | `1` enables the Graveyard zombies mode; without it the server refuses Graveyard rooms. |
| `PVS_CULL` | `1` (Node server) | `1` occlusion-culls snapshots. The server sets `1` at start if unset (before `.env` is read, so turn it off in the real environment, not in `.env`). |
| `GA_ID` | not set | Optional Google Analytics 4 measurement id (`G-...`) or Tag Manager container id (`GTM-...`). Empty: no analytics script is loaded (and never inside a CrazyGames or Poki iframe). |
| `CLARITY_ID` | not set | Optional Microsoft Clarity project id. Empty: not loaded. |
| `UNKNEEL_CONTAINER` | auto-detected | `1` marks the process as running in a container (it stops printing the "on your network" line); also detected from `/.dockerenv` and `/run/.containerenv`. The pre-rename `BREACHLINE_CONTAINER` still works. |
| `UNKNEEL_SKIP_PRECOMPRESS` | off | Build time: `1` skips writing the brotli/gzip siblings. The pre-rename `BREACHLINE_SKIP_PRECOMPRESS` still works. |
| `PAGES_BRANCH` | `main` | For `npm run public`: the Cloudflare Pages branch to deploy (another branch makes a preview deployment). |

All of them can live in a `.env` file in the folder you start the server from; variables already
set in the environment win. `.env.example` covers the common ones (some of the newer variables
above are not listed there yet).

The capture and check tools in `tools/` read a few environment variables of their own: `CHROME`
or `CHROME_BIN` (the browser executable), `FFMPEG` (the ffmpeg path) and `UNKNEEL_GL=swiftshader`
(draw WebGL in software on a machine with no GPU). `VITE_PORT` (default 5173) sets the Vite dev
server's port.

Fixed limits: 64 rooms; a room holds 12 players (Classic and Deathmatch), 10 (Demolition and
Stronghold) or 4 (Graveyard), including bots; per remote address 32 connections, 4 open rooms,
12 new rooms and 16 joins a minute (connections from the machine itself are not counted unless
`TRUST_PROXY` tells the server who is behind them). `GET /healthz` answers `200 ok` for
monitoring, or `503 degraded` when the accounts database could not be opened. `GET /lan.json`
lists the server's network addresses, and answers only a browser on
the server's own machine (at `localhost`, not through a proxy or tunnel): the lobby's invite
link uses it so a host playing at `localhost` hands out an address friends can open.
`GET /robots.txt` and `GET /sitemap.xml` are written for whatever address the server is reached
at (the page is open to crawlers, the endpoints that are not pages are not); to keep a server out
of search engines, put your own `robots.txt` (for example `User-agent: *` and `Disallow: /`) in
`client/public/` before building, or in `dist/`. The log has one line per event (rooms opening and closing, players joining and
leaving, matches starting and ending) and nothing per tick.

A player whose input has not changed for two minutes of live play gets a warning (`You'll be
removed for inactivity in 15 s. Move to stay.`) and is then removed from the room. A lobby nobody
has touched for fifteen minutes is closed; on a full server, a lobby that has been quiet for two
minutes makes way for a new room. After a match, a private room returns everyone to its lobby at
once (**Back to room**, **Scoreboard**, **Leave room**). A public room's summary stays up until
each player chooses (**Play again**, **Scoreboard**, **Main menu**): **Play again** moves only that
player on, and anyone left on the summary for ten minutes is sent back to the menu.

### Accounts and sign-in (Google)

Everyone can play as a guest, and every bit of gameplay is free for guests and accounts alike:
peek & fire and every other mechanic, from the first match on. The browser keeps a signed guest
token and the server keeps that guest's XP and stats. Guests unlock and equip camos, cards and
titles by level just as accounts do; signing in with Google carries your progress to any device
(the guest's progress moves into the account once).

1. In the Google Cloud console, create an OAuth client of type **Web application**.
2. Under **Authorised JavaScript origins** add your site's `https://` address, and
   `http://localhost:3000` and `http://localhost:5173` for development.
3. Set `GOOGLE_CLIENT_ID` to the client id. Restart the server.

`SESSION_SECRET` signs every guest token and every session. Set it (the output of
`openssl rand -hex 32`) **before the first public run**, or keep the file the server generates in
`DATA_DIR/session-secret`: changing the secret later signs everyone out and turns every guest
into a fresh one at level 1.

Behind a reverse proxy, sign-in compares the page's host with the host the request reached, so
the proxy must pass the `Host` header (Caddy does; nginx needs `proxy_set_header Host $host;`, as in
the block above). Set `TRUST_PROXY` too, so the session cookie also gets `Secure` from
`X-Forwarded-Proto`.

For local testing without Google, start the server with `NODE_ENV=development DEV_LOGIN=1` and
open the game with `?devlogin=<name>`: it signs in as a local test account `dev:<name>`. It is off
unless both `DEV_LOGIN=1` and `NODE_ENV=development` are set; production (the default when
`NODE_ENV` is unset, and the Docker image sets it) ignores `DEV_LOGIN=1`: anyone could sign in as
any test account, so never turn this on for a server others can reach.

If the database cannot be opened (a read-only folder, a Node without `node:sqlite`), the server
still runs: everyone plays as a guest, nothing is saved, and the log says why once.

### Support

Support is an optional donation, shown as a quiet line in the profile: "Support the game:
optional, gives a cosmetic Supporter badge. Everything in UNKNEEL is free." The link appears only
when `BMC_PAGE_URL`, `BMC_WEBHOOK_SECRET` and `GOOGLE_CLIENT_ID` are all set.

- **Buy Me a Coffee.** In your BMC dashboard, add a webhook to
  `https://<your host>/api/webhooks/bmc` and set its secret as `BMC_WEBHOOK_SECRET`; set
  `BMC_PAGE_URL` to your page. A supporter whose email matches a Google account gets the cosmetic
  Supporter badge and nothing else; an email without an account yet gets it when it first
  signs in. BMC does not document its signature header or every payload field: press
  **Send test** in the dashboard and read the server log line, which names the headers and fields
  it received (never the email).
- **Invite links.** Every account has an invite link `/r/<code>` (a guest shares the game's own
  address). It records who invited a new account and earns nothing.

### Data and backups

Accounts and progress live in `DATA_DIR/unkneel.db` (SQLite, WAL mode) plus its `-wal` and `-shm`
sidecars; the generated session secret is `DATA_DIR/session-secret` (or `SESSION_SECRET` if set).
A lone pre-rename `breachline.db` is opened only when no `unkneel.db` exists. With Docker, mount
the folder: `-v ./data:/app/data` (the Compose snippet above does).

**Backing up.** `npm run backup` (`node tools/backup.mjs`) writes one verified snapshot per run to
`backups/` (`--out=<dir>`, `--data-dir=<dir>`, `--keep=<n>`; `BACKUP_KEEP` defaults to 14, and
rotation keeps the newest N by write time). It uses `VACUUM INTO`, which reads through the live WAL
so uncheckpointed commits are included, then opens the copy and runs `PRAGMA integrity_check`;
a snapshot that fails the check is deleted. Snapshots are single consistent files named
`unkneel-YYYYMMDD-HHMMSS.db`; the `-wal` and `-shm` files are not part of them. The tool backs up
only the database: keep `DATA_DIR/session-secret` (or `SESSION_SECRET`) backed up separately, for
example have the scheduled task that runs the backup copy it alongside the snapshots — without it,
restoring signs everyone out and turns every guest into a fresh one.

**Restoring.** Stop the server first. Delete `unkneel.db` **and** its `-wal` and `-shm` sidecars
from `DATA_DIR`, then copy the snapshot in as `unkneel.db`. Leaving a stale `-wal` beside a restored
snapshot lets SQLite replay old transactions onto it and corrupts the database. Make sure exactly
the intended database file exists, too: the server prefers `unkneel.db` over legacy
`breachline.db` whenever `unkneel.db` exists, even an empty one (a failed start creates one), so a
snapshot restored as `breachline.db` beside an empty `unkneel.db` silently starts empty.

## Controls

| Action | Keys |
|---|---|
| Move | `W` `A` `S` `D` |
| Look | Mouse (cannot be rebound) |
| Fire (with the knife: slash, hold to keep slashing) | Left mouse button |
| Aim down sights (with the knife: stab, one hit kills) | Right mouse button |
| Sprint (press again while sprinting for a tactical sprint) | `Shift` |
| Crouch (slide while sprinting) | `C` |
| Jump (with `W` at waist- to chest-high cover: climb onto it) | `Space` |
| Lean left / right | `Q` / `E` |
| Reload | `R` |
| Primary / sidearm / knife | `1` / `2` / `3` |
| Last weapon | `X` |
| Next / previous weapon | Mouse wheel down / up |
| Scoped zoom in / out (sniper scope only) | Mouse wheel up / down |
| Frag grenade (hold to cook) | `G` |
| Tactical grenade (flash or smoke) | `F` |
| Quick melee (from any weapon) | `V` |
| Inspect weapon | `I` or `Y` |
| Scoreboard | `Tab` (hold) |
| Chat to everyone / to the team | `Enter` / `U` |
| Ping | Middle mouse button or `Z` |
| Interact | `H` |
| Flashlight | `J` |
| Loadout (while dead or before the round) | `L` |
| Team voice | `B` |
| Spectate next player | `N` |
| Mute sound / Fullscreen | unbound by default (bind in **Controls**; **Mute all sound** is in Settings > Sound, and **Fullscreen when a match starts** in Settings > Graphics) |
| Pause menu | `Esc` (cannot be rebound) |

The knife (weapon 3) slashes for 55 damage, so two hits kill, and stabs for 150, so one hit kills; a
stab or slash from behind always kills. Every action except Look and Pause can be rebound in the
**Controls** panel, with up to two keys per action; `Esc`, `F5`, `F11`, `F12`, the Meta keys, the
context menu key and the mouse wheel are reserved. A key can serve two actions: a warning shows on
both rows. The **×** on a key, shown when you hover it, removes that key.

Click the game to capture the mouse. Pressing `Esc` releases it and opens the pause menu; the
match keeps running.

## Settings

In **Settings** (main menu or pause menu), stored in the browser. Seven categories:

| Category | Settings |
|---|---|
| Graphics | Quality: auto, low, medium, high, ultra; Frame rate cap: Unlimited, 60 FPS, 30 FPS; Field of view: 70 to 110°; Fullscreen when a match starts: on / off |
| Sound | Master, effects, ambience, music and interface volume: 0 to 100% each; Mute all sound: on / off; Team voice: on / off (Open microphone: on / off); Sound check |
| Mouse & Aim | Mouse sensitivity: 0.1 to 10; Aim sensitivity: 0.2x to 2x; Invert vertical look: on / off; Aim feel: Classic or Steady; touch rows (Touch sensitivity 0.2x to 4x, Touch button opacity 20 to 100%, Touch button size 48 to 88 px) on touch devices; gamepad rows (Gamepad sensitivity 0.2x to 4x, Move/Look stick deadzone 0 to 40%) when a gamepad is present |
| Controls | Every key (see Controls above) and Hold or toggle: Aim (Hold/Toggle), Crouch (Hold/Toggle), Lean (Hold/Toggle), Sprint (Hold/Tap) |
| Crosshair | Style (Auto, Dot, Plus, Plus and dot, Circle and dot, Chevron, T, X, Circle, Brackets); Colour; Size 1 to 20 px; Thickness 1 to 6 px; Gap 0 to 20 px; Dynamic gap; Opacity 10 to 100%; Outline and outline opacity 0 to 100%; Centre dot and dot size 1 to 8 px; Hit marker colour; Crosshair code |
| HUD | HUD size: small, medium, large; Show FPS; Show ping; Killcam: on / off; Scope surround: 0 to 80% |
| Accessibility | Enemy highlight: off, subtle, strong; Highlight colour: red, yellow, magenta; Reduced flashes: on / off |

Room settings, chosen by the host in the lobby:

| Setting | Values |
|---|---|
| Map | every map the server offers |
| Mode | Classic, Deathmatch, Demolition, Stronghold, and Graveyard when the server enables it |
| Score limit | Classic 25, 50, 75, 100 kills; Deathmatch 15, 25, 35, 50 kills; Stronghold 60, 120, 180 points; Graveyard endless |
| Rounds | Demolition only: 5 or 11 (the score limit is the majority: 3 or 6 round wins) |
| Time limit | 5, 10, 15 or 20 minutes |
| Bots | 0 to 11; Bot skill: recruit, regular or veteran |
| Visibility | private (join by code or link) or public (also reachable through Play / Quick match) |

## Development

```sh
npm run dev                           # game server on :3000, Vite dev server with hot reload on :5173
PORT=3101 VITE_PORT=5201 npm run dev  # the same on other ports
npm test                              # the node:test suites (rules, simulation, protocol, server)
```

`tools/botclient.mjs` drives headless clients against a running server, which is handy for load
and protocol checks. It exits non-zero on any protocol error:

```sh
node tools/botclient.mjs --url=ws://localhost:3000/ws --n=8 --seconds=60 --bots=4
```

`tools/load-test.mjs` (the capacity test) starts its own fresh server per step, fills rooms with
synthetic players speaking the real protocol, and reports what each room costs: milliseconds per
tick against the 16.7 ms budget, server CPU, event-loop delay, memory and the bandwidth to and
from each player. It refuses to run while anyone is connected to the public server on :3000:

```sh
node tools/load-test.mjs --steps=2,12 --seconds=40
```

In a development build (`npm run dev`) the address parameters `&lag=<ms>&jitter=<ms>&loss=<pct>`
put an internet connection between the browser and the server: round-trip delay, random delay per
message and the chance of a retransmission stall.

Useful address parameters: `/?autoplay=1&map=<id>&mode=tdm&bots=5` skips the menus and starts a
private match, `&botplay=1` lets a script play for you, `&quality=low` and `&mute=1` do what they
say. In the browser console, `__unkneel.exec('app.profile', 'on')`, then a while later
`__unkneel.exec('app.profile')`, gives the average milliseconds per frame of each frame step (input,
game, characters, HUD, render...). `window.__unkneel` is published only in a development build or
when the page is served from a loopback host (`localhost`, `127.0.0.1`, `::1`); a production build
on any public or LAN host does not install it. Layout: `shared/` holds the rules and simulation used by both sides, `server/` the
authoritative game server, `client/` the browser game, `docs/` the specification.

## Troubleshooting

| Symptom | What to do |
|---|---|
| The page says the client has not been built | Run `npm run build` (or `npm run play`), then reload. |
| `port 3000 is already in use` at start | Another program has the port. Stop it, or start with `PORT=3001 npm start`. |
| "Update required" / "New build available" | The server was restarted with a newer build than this tab runs. Press **Reload page** (Ctrl+F5 if needed). |
| "Connection lost" / "Session ended" | The server stopped answering mid-match. **Return to menu** keeps your callsign, loadout and settings; reload the page to reconnect. |
| Friends cannot open the link | They need an address they can reach: the "on your network" address on a LAN, the public address or a tunnel otherwise. Check the firewall for TCP 3000. |
| The page loads but stays on "Connecting to the server…" behind a proxy | The proxy is not passing WebSocket upgrades for `/ws`. See the nginx block above. |
| "No room with that code" | The room closed when its last player left. Create a new one and share the new link. |
| "That room is full" | The room is at its mode's size (12 for Classic and Deathmatch, 10 for Demolition and Stronghold, 4 for Graveyard, bots included). Bots leave for humans, humans do not. |
| "The host removed you from this room. Try again in a few minutes." | A kick lasts ten minutes for that room. Any other room is open to you. |
| Removed for inactivity | Two minutes without any input during a live round (warned 15 seconds ahead), or a lobby left untouched for fifteen minutes. Join again with the same link, or open a new room. |
| Disconnected right after "Too many messages" | The server limits how fast a client may send (and how many rooms it may open or join per minute); a macro or a modified client trips it. Wait half a minute, then reload the page. |
| Everyone behind the proxy is refused together ("Too Many Requests") | The server sees the proxy's address for all of them. Start it with `TRUST_PROXY` (reverse proxy notes above). |
| Low frame rate | Settings > Quality > low, close other GPU-heavy tabs, and make sure the browser uses the discrete GPU. |
| No sound | Click the page once (browsers start audio only after a gesture) and check Settings > Sound > **Mute all sound** (the Mute key is unbound by default). |
| The mouse is not captured | Click the game view. Some browsers ask for a second click after `Esc`. |
