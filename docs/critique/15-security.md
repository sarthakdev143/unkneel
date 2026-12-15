## 15. Security, trust boundaries and the cheat surface

Method: source review of the server (Node `server/`, shared protocol,
accounts), the Workers port (`fps-server/`), client trust assumptions, and
the static server. Sections 11 and 13 already establish the headline items
(dead anti-cheat kick, `cmd.rt` backtrack, no reconnect, portal fullscreen).
This section goes field by field. Credit first, because it matters for what
follows: the runtime dependency surface is tiny (`three`, `ws` only —
`package.json`), the accounts schema has real constraints (§16), security
headers are set centrally (`server/static.js:392-398`: CSP, Referrer-Policy,
Permissions-Policy, conditional HSTS), and the wire protocol quantises and
range-checks its hot fields (§20). The findings below are the gaps that
remain *despite* that — which is why they're structural, not typos.

### Blocker

1. **The server trusts client-reported time for lag compensation, and the
   anti-cheat that should catch abuse is the dead code path of §11.1.**
   `server/matchPlayers.js:385-388` clamps `cmd.rt` to `[time-300, time]`
   (`LAG_COMP_MAX_MS = 300`) with no comparison to measured `conn.rtt`.
   A modified client on a 10 ms link sends `rt = serverTime - 300` on every
   shot and permanently rewinds every target 300 ms (§11.2, confirmed).
   The behavioural anti-cheat that exists to catch exactly this class of
   abuse cannot kick anyone: `p.room` is the `roomPlayer` record
   (`matchPlayers.js:69`), which has no `log` or `removePlayer`, so
   `shouldKick` at `:460-464` logs nothing, removes nobody, and closes with
   code 1008, which the client's reconnect logic treats as transient (§11.1,
   verified against `Room.addHuman`'s record shape this session).
   *Attack:* permanent 300 ms backtrack + rage aimbot; server detects, does
   nothing, cheater reconnects in 1 s.
   *Fix:* clamp `cmd.rt` against `conn.rtt` (e.g. no more than rtt + 50 ms of
   rewind), fix `p.room` to the room instance, use `WS_CLOSE.ABUSE` (4008),
   and add a test that a kicked player cannot rejoin with the same session.

2. **Behavioural anti-cheat thresholds cannot fire on the cheat they name.**
   `server/anticheat.js`: `SNAP_YAW_RAD = 1.4` (~80°/tick) and
   `SNAP_PITCH_RAD = 1.1` pass any aimbot slewing at 1.3 rad/tick; `statFlagged`
   fires once at +50 score (`:74-78`) against `ANTICHEAT_KICK_SCORE = 100`,
   so a 100%-headshot rage-hacker caps at a score that never kicks (§11.5).
   Even if finding 1 were fixed, the detector's ceiling is below the kick
   threshold by construction. This is the pattern of §2.5 generally: the
   assertion exists, the number is wrong, and a test pins the wrong number.
   *Fix:* score must be able to reach the kick threshold from stats alone;
   snap thresholds must be below human-feasible-but-aimbot-typical slews,
   or the detector should be deleted and honestly labelled telemetry-only.

3. **`TRUST_PROXY=1 PROXY_HOPS=2` is a single point of IP-spoofing failure for
   every rate limit.** The public path (§25) runs the Node server behind
   Cloudflare → Worker → VPC → named tunnel. Abuse limits (connection-per-
   address, per-address strikes, bans in `gateway.js`) key on the client IP
   derived from forwarded headers. With hops=2 hardcoded in the launch
   environment, any topology change — a hop added, a hop bypassed, a direct
   tunnel connection — silently shifts which header is trusted, and an
   attacker who can inject `X-Forwarded-For` gets a fresh identity per
   request. The Worker overwrites XFF with `CF-Connecting-IP` on the VPC
   path (per the hosting notes), which is correct *on that path only*.
   *Player sees:* nothing, until a griefing campaign that rate limits should
   have stopped drains the 12 slots of every room (§11.7: no team cap).
   *Fix:* fail closed — if the forwarded chain length doesn't match the
   expected hops, refuse to trust it and key limits on the socket peer.

4. **Chat, names and lobby text reach other players' DOMs; the sanitisation
   boundary is the client's problem.** `NAME_MAX`, `CHAT_MAX` exist in
   `shared/constants.js` (imported by `protocol.js:15`), and the fake-DOM
   test layer (§4.10) means the suite cannot prove the real DOM path is safe.
   Every user string (callsign, chat, context pings) is rendered by code
   written by the same author that wrote the fakes. A single `innerHTML`
   assignment fed by a name is a stored-XSS that fires in every lobby screen.
   This audit did not find a confirmed sink (that requires the §19 string
   census joined to DOM sinks), but the structural risk is named here so it
   is not discovered by a player: *server-side*, names and chat should be
   length-capped, control-char stripped, and angle-bracketed values rejected
   — defence in depth that costs nothing — and the client should have a lint
   rule banning `innerHTML` with non-constant strings. Neither was evidenced
   in the tree sampled for this section.

### Major

5. **HSTS is conditional on proxy trust, so the "always HTTPS" promise has a
   config-shaped hole.** `server/static.js:398`: HSTS is set only when
   `secureRequest(req, proxyTrust)` is true. On any deploy where the proxy
   flag is wrong (finding 3's family), the site serves over HTTPS (via the
   tunnel/Worker) *without* HSTS, and a first-visit downgrade or
   SSL-strip on a hostile network has no defence. The header set is otherwise
   real work (CSP at `:397`, `nosniff` on JSON at `accounts/http.js:41`).
   *Fix:* set HSTS unconditionally on the public host; it is free.

6. **No `X-Frame-Options` was found in `server/`; framing policy therefore
   rests entirely on CSP `frame-ancestors` (unverified here).** The game
   *wants* to be framed (CrazyGames/Poki iframes, §13) but presumably not by
   arbitrary sites. If `PAGE_CSP` (static.js:397) omits `frame-ancestors`,
   any site can iframe UNKNEEL, overlay it, and run the portal-fullscreen
   confusion of §13.1 at scale — or worse, clickjack the Buy panel (§10.11)
   and Buy Me a Coffee flow. *Verify `PAGE_CSP`'s value; the grep proves the
   header is set, not what it says.*

7. **Session handling is good (epoch-based) but guest accounts are a soft
   underbelly.** `profiles.session_epoch` (`migrations.js:33`) supports
   global logout; `GUEST_MERGE_CAP = 3` and `GUEST_PRUNE_DAYS = 7`
   (`accounts/index.js:64-66`) bound guest-merge abuse and prune stale
   guests. But a guest identity is only as strong as its cookie/token, and
   `ACCOUNT_WRITES = [6, 3000]` (`index.js:58`) — writes throttled 6 per
   3000 ms — is a *throughput* limit, not an *authenticity* one. If guest
   binding is token-in-storage, any XSS (finding 4) or shared-machine
   browser steals the guest's progression; if it is IP-based anywhere in
   the chain, finding 3 applies. The schema cannot tell us; the auth code
   must be read with that question first. *Marked as a must-verify, not a
   confirmed hole.*

8. **Referrals and grants are the monetisation-shaped attack surface, and
   they are well-built — which is exactly why they need the same scrutiny as
   payments.** `referrals` (invitee PK, inviter index, `qualified_at`),
   `grants` with `UNIQUE(source, ref)`, `webhook_events` with
   `(provider, event_id)` PK, `pending_support` with unique `ref`
   (`migrations.js:58-87`) — dedupe is clearly designed in. The residual
   risks: referral farming (create guests, play shared matches, qualify —
   `qualified_at` logic is rules code, not schema), webhook signature
   verification for Buy Me a Coffee (`BMC_WEBHOOK_SECRET` is owner-config
   per AGENTS.md, not yet set — so today the webhook path is either off or
   trusting), and `pending_support` email-keyed grants racing the real
   payment. *Fix:* when the secret is set, add a test that a forged webhook
   with a valid ref but bad signature grants nothing.

9. **The Workers port is a second server with a different security posture,
   and nothing reconciles them.** §11.4: `conn.rtt === 0` forever, heartbeat
   never called, 16.67 ms interval tick. §4.11: abuse constants copy-pasted
   (`HELLO_TIMEOUT_MS`, `MAX_CONNECTIONS`, `MAX_PER_ADDRESS`, ...) with
   `// gateway default` comments, two of them (`ABUSE_REFUSE_MS`,
   `CONNECTS_PER_ADDRESS`) *exported* by `gateway.js:26,31` and not imported.
   A security limit that exists in two places will, eventually, exist in only
   one. The Durable Objects host also changes the DoS maths (§25): the
   free-plan request budget is a hard wall an attacker can exhaust on
   purpose by joining rooms, and the Node host's per-IP limits don't apply.
   *Attack:* low-cost room churn burns the owner's daily DO request budget
   and takes the public game down without touching the server.

10. **`npm audit` was not part of the visible gate.** Runtime deps are two
    packages, which is genuinely good. But `playwright-core` (devDep) pulls
    a browser-automation tree, and no audit script exists in `package.json`
    (scripts are dev/build/start/play/test/public/backup only — read this
    session). A supply-chain regression in Vite/esbuild would ship silently.
    *Fix:* `npm audit --audit-level=high` in CI; it costs a minute.

11. **Error messages are a fingerprinting and oracle surface.**
    `joinError` distinguishes barred / finished / guided-first-match /
    room-full / id-exhausted with distinct messages (`server/room.js`), and
    `fail()` vs `notAllowed()` (§4.16) are two error shapes for the same
    `{code, message}`. Distinct errors let an attacker enumerate room
    states (full? finished? new-player-guided?) without joining. Low
    severity individually; listed because §19 will show the same strings are
    player-facing copy, and copy written for players is copy written for
    attackers.

12. **Static hosting serves dotfile-adjacent risk by configuration, not by
    construction.** `server/static.js` sets immutable caching for
    `/assets/` (`:462`), revalidation elsewhere (`:306`), `no-store` on
    API-ish paths (`:161`). Nothing in the greps shows an explicit deny for
    `/.env`, `/data/`, `/.git/` — safety depends on the document root being
    `dist/` and nothing else. AGENTS.md's own rule ("never commit `.env`")
    is a *process* control. One `root` misconfiguration or one symlink in
    `dist/` and the owner's Cloudflare credentials (in `.env`, per AGENTS.md)
    are a GET request away. *Fix:* explicit deny-list test in
    `tests/server-static*` asserting 404 for `/.env`, `/data/accounts.db`,
    `/.git/config` — and note §2 already flags the static suite's flaky
    byte-range tests, so this file needs the attention anyway.

### Minor (compounding)

13. **`email` is stored plaintext and indexed** (`migrations.js:15,43`).
    Necessary for Google sign-in display, but it means the SQLite file is a
    PII database with (per §16) no documented backup encryption or retention
    DELETE path. The `profiles_email` index also means any future
    "find my account by email" feature is an enumeration oracle unless
    rate-limited from day one.

14. **`held_xp`** (`migrations.js:20`) — XP held (unbanked) is a server-side
    ledger concept the client must never echo back as authority. §16 covers
    the progression logic; noted here because any future "sync my XP"
    endpoint that accepts a client value breaks the authoritative rule
    (AGENTS.md rule 3) in the economy's most sensitive column.

15. **The quick-tunnel fallback era left operational habits behind.** The
    abandoned fallbacks (localhost.run, Serveo, pinggy) exposed the dev
    server through third-party relays. Any of those still scripted in
    `tools/` is a standing invitation to re-expose the accounts path.
    §25 inventories tools; this finding is the security half: audit
    `tools/*.mjs` for public-exposure scripts and delete them.

16. **Asset names are guessable** (`/audio/shot-kr7-1.mp3`), which is fine
    for public art but means *no* private file may ever live under
    `client/public`. The `data/` directory is outside it today; the rule
    should be a test, not a hope.

*Audit gaps (honest): source review only — no live penetration test, no
fuzzing of `decode()`/`readCmd()`, no OAuth flow executed, no `npm audit`
run this session (finding 10). CSP's actual value, guest-token mechanism,
and DOM-sink census are marked must-verify above rather than asserted.
Findings 1–3 are confirmed in code; 4 and 7 are structural risks, stated as
such.*
