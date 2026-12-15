## Verification of §15 (security)

Method: independent source review only — no live exploitation, no full test suite, no network probes. Read: `CRITIQUE.md` §15
(lines 1397-1595), `docs/critique/15-security.md`, `server/{matchPlayers,anticheat,room,roomManager,gateway,connection,address,static,validate}.js`,
`server/accounts/{index,http,tokens,support,google,referrals,store,migrations}.js`, `shared/{protocol,constants}.js`,
`fps-server/src/{index,GameRoom}.js`, plus targeted greps of `client/src` for DOM sinks. Verdicts: CONFIRMED = source matches §15;
OVERSTATED = kernel true, scope/impact wider than source supports; WRONG = source contradicts §15.

### Verdict table

| §15 | Claim | Verdict | Correction in one line |
|---|---|---|---|
| 1a | `cmd.rt` trusted; 300 ms rewind; no RTT bound | CONFIRMED | Clamp is `[time-300, time]` (`matchPlayers.js:386`); measured `conn.rtt` exists (`connection.js:97,275`) but is never read there. |
| 1b | Anti-cheat kick dead via `p.room` record | CONFIRMED, narrower | `log`/`removePlayer` no-op, but `conn.close(1008)` runs and the close handler removes the player; no bar/refusal, and 1008 is non-final for the client. |
| 2 | Anti-cheat thresholds cannot reach kick score | OVERSTATED | True for `statFlagged` alone (+50 once < 100); snap/spin paths add +35/+25 per event, uncapped. |
| 3 | `TRUST_PROXY=1 PROXY_HOPS=2` = single IP-spoofing failure | OVERSTATED | Direct remote peers cannot inject XFF (ignored unless loopback/listed); spoofing needs a trusted loopback proxy that fails to overwrite, or a chain shorter than `hops`. |
| 4 | Sanitisation is client's problem; possible `innerHTML` XSS | WRONG as stated | Server already allowlists names and caps/strips chat; no user-string `innerHTML` sink found (Q3). |
| 5 | HSTS conditional on proxy trust | CONFIRMED (mechanism) | `static.js:398` + `address.js:187-188`; on the intended HTTPS public path the condition holds, so the hole is misconfiguration-shaped. |
| 6 | No `X-Frame-Options`; `frame-ancestors` unverified | WRONG conditional | `PAGE_CSP` ends `frame-ancestors *` (`static.js:138`), deliberately for portal embeds (`:127-128`). |
| 7 | Epoch good; guest mechanism unknown | CONFIRMED; resolved | Epoch checked server-side, bumped on sign-out; guest token is a signed bearer in `localStorage` — strong signature, no expiry/revocation (Q2). |
| 8 | Referral/grant dedupe good; webhook maybe trusting if secret unset | OVERSTATED | BMC dedupe is `webhook_events`+`pending_support` (`grants` has no writer in `server/`); webhook is fail-closed (503/401); forged-signature test exists. |
| 9 | Workers: `rtt===0`, no heartbeat, copied constants | CONFIRMED | All confirmed (`GameRoom.js`); §15 missed the bigger divergence — Workers drops the Node security headers (N1). |
| 10 | No `npm audit` gate; two runtime deps | CONFIRMED | `package.json:21-29`, scripts `:11-20` have no audit. Not run by this verifier either. |
| 11 | Distinct join errors = oracle; `fail` vs `notAllowed` two shapes | OVERSTATED | Distinct messages confirmed but joins are rate-limited; both helpers build the same `{code,message}` (`room.js:40`, `accounts/index.js:56`). |
| 12 | No explicit dotfile deny in static server | WRONG | Dot/colon-segment deny, root check, `realpath` containment (`static.js:411-416,424-425,448-449`); test names `/.env` (`tests/server-static.test.js:299-315`). |
| 13 | `email` plaintext and indexed | CONFIRMED | `migrations.js:15,43`. The future-oracle half concerns a feature absent from source. |
| 14 | `held_xp` must never be client-echoed as authority | OVERSTATED | No endpoint accepts client XP; `heldXp` is server-computed, only sent read-only (`accounts/index.js:284-287,389`). |
| 15 | Quick-tunnel leftovers may linger in `tools/` | OVERSTATED | No localhost.run/serveo/pinggy strings; one opt-in `cloudflared` quick tunnel in the load tester (`tools/load-test.mjs:32,696-711`). |
| 16 | Guessable asset names | CONFIRMED, trivial | True; fine for public art, as §15 itself says. |

Preamble credit: deps CONFIRMED (`package.json:21-24`); "headers set centrally" OVERSTATED — true for Node static
(`static.js:391-398`), false for account API responses (N3) and the Workers port (N1); protocol quantisation/range-checks
CONFIRMED for seq/buttons/yaw/pitch/slot (`protocol.js:215-226`), with `rt` only rounded there (`:224`).

### Finding-by-finding evidence

**1a `cmd.rt` — CONFIRMED.** `matchPlayers.js:386`: `rewind = p.brain || cmd.rt <= 0 ? time : clamp(cmd.rt, time - LAG_COMP_MAX_MS, time)`,
`LAG_COMP_MAX_MS=300` (`constants.js:125`); same `rewind` feeds hitscan (`:429`) and melee (`:452`). RTT is smoothed from
random-payload pings, never peer times (`connection.js:233-277` esp. `:275`), and used only for display (`room.js:694`,
`snapshot.js:199`) — grep `.rtt` over `server/` returns no lag-comp use. Future `rt` clamps to `time`: abuse is backward-only, as §15 says.

**1b Dead kick — CONFIRMED, mechanics narrower than §15/§11.1.** `room: roomPlayer` (`matchPlayers.js:69`); the record from
`Room.addHuman` is `{id,name,team,isBot,loadout,conn,loaded,ready,onSummary,seat,quiet,activeAt,summaryAt}` (`room.js:259-262`) —
no `log`/`removePlayer`. At `:460-464` those two calls no-op, but `p.room?.conn?.close?.(1008,...)` executes (`conn` is present).
Close runs `gateway.onClose -> rooms.leave` (`gateway.js:193-206`) → `room.removePlayer(id,'left')` (`roomManager.js:413-422`):
the player leaves via the close handler, not the anti-cheat. What stands: no `BarList` bar (contrast host kick
`room.js:637-639`, `roomAccess.js:99-115`), no `refusedUntil` (only the gateway strike path sets it, `gateway.js:113-124`),
1008 is not final (`isFinalClose` = intentional/VERSION/ABUSE-4008 only, `client/src/net/reconnect.js:16-18`,
`constants.js:290`) so the client reconnects after 1 s (`reconnect.js:7`). Same dead-`log` recurs at `matchPlayers.js:394`
(fire-rate diagnostic) — missed by §15. Correct phrasing: "removes nobody synchronously and imposes no consequence beyond a retryable close."

**2 Thresholds — OVERSTATED.** Constants confirmed (`anticheat.js:6-10`: kick 100, snap yaw 1.4, pitch 1.1, spin 2.6).
`statFlagged` +50 once (`:74-78`) can never kick alone — §15 right that far. But snap-hit +35/event (`:44-46,69-73`) and
spin +25/event (`:39-43`) are uncapped; decay is 0.05/step, non-firing only (`:47-49`). Three snap-hits reach 100. True claim:
a *smooth* aimbot (never >1.4 rad/tick into a hit, never spins) evades both detectors, and stats alone never kick. §15 also
missed that `combat.js:290` always passes `_headshot=false` to `onShotOutcome`, killing that flavour while the cumulative
ratio path stays live.

**3 Proxy trust — OVERSTATED.** `TRUST_PROXY=1` believes XFF only from loopback peers; a comma list adds named proxies
(`address.js:49-61,68-71`). Direct remote XFF → `ignoredHeader`, counted under the real socket peer (`:100-102`), one-time
warning (`gateway.js:80-85`). Invalid `PROXY_HOPS` → 1 (`address.js:52`); index is hops-th-from-right (`:98-99`). Residuals:
(a) a chain *shorter* than hops is used whole — `list[max(0, len-hops)]` (`:98-99`) — so an append-only trusted proxy with a
short chain lets the attacker-written leftmost entry win; the documented Worker path overwrites XFF with `CF-Connecting-IP`
(`address.js:12-17`); (b) loopback is always trusted when on (`:70`), so local processes reaching the port via a loopback
proxy can mint identities. Opposite failure §15 omits: trust off behind a tunnel collapses everyone to `''` (exempt,
`:104-105`; hint logged `gateway.js:86-90`). "Any attacker who can inject XFF" is true only on a misconfigured trusted path.

**4 XSS boundary — WRONG as stated.** The mitigations §15 requests exist server-side: `sanitizeName` allowlist
letters/digits/space/`_-.[]`, ≤16, ≥2 (`protocol.js:1134-1137`, `constants.js:208-210`) applied on every join path
(`roomManager.js:187,203,284,387`); `sanitizeChat` strips controls, ≤120 (`protocol.js:1140-1144`) before relay
(`room.js:647-650`); raw-length refusals earlier (`validate.js:10-12,27-29,62`). Rendering is text-node based (Q3).
Fake-DOM limits are a fair methodology caveat, but "boundary is the client's problem / neither evidenced" is contradicted.

**5 HSTS — CONFIRMED mechanism.** Set only if `secureRequest` = https Origin *or* https `requestOrigin`
(`static.js:398`, `address.js:187-188`); slightly wider than "proxy flag": an untrusted loopback proxy's https proto also
satisfies it (`address.js:148-154`). Value `max-age=31536000; includeSubDomains`, no `preload` (`static.js:139`). Browsers
ignore HSTS over plain HTTP, so on the intended path the header is present; the hole is misconfiguration, as §15 says.

**6 Framing — conditional resolved adversely-by-design.** No `X-Frame-Options` in `server/` (grep: CSP only). `PAGE_CSP`
ends `frame-ancestors *` (`static.js:138`); comment: portals embed by design, clickjacking protection delegated to the
portal frame (`:127-128`). Arbitrary sites *can* frame UNKNEEL — deliberately, not by omission.

**7 Session/guest constants — CONFIRMED; mechanism in Q2.** `session_epoch` (`migrations.js:33`); epoch in token, checked
against row (`tokens.js:83-101`, `accounts/index.js:618-625`); sign-out bumps it durably (`index.js:904-910`).
`GUEST_MERGE_CAP=3`, `GUEST_PRUNE_DAYS=7` (`index.js:63-66`, prune `:716-724`); `ACCOUNT_WRITES=[6,3000]` (`:58`) — all as cited.

**8 Referrals/grants/webhook — OVERSTATED both ways.** Schema as cited (`migrations.js:58-87`). Corrections: (a) `grants`
has no writer in `server/` (grep: schema-only); BMC dedupes via `webhook_events` key `bmc:<type>:<eventId>`
(`index.js:1128-1131`, `store.js:414-416`) + `pending_support` (`store.js:418-421`) — §15 credits the wrong table.
(b) Referrals earn nothing (`referrals.js:1-3`, `store.js:407-410`); `shared_matches`/`qualified_at` are never updated in
`server/` — §15's farming-via-qualification logic does not exist; self-attribution excluded (`index.js:557`).
(c) Webhook fail-closed: no secret/store → 503 (`index.js:1107`); empty secret → verify false (`support.js:21-22`);
HMAC compared with `timingSafeEqual` (`:31-34`); bad sig → 401 (`index.js:1108-1111`); forged-sig test exists
(`tests/server-accounts-support.test.js:70`). Real residual: BMC's contract is explicitly UNCONFIRMED (`support.js:3-7`) —
failure mode is legitimate donations refused (availability), not forged grants. (d) Held donations claimed by lowercased
*verified* Google email in the sign-in transaction (`index.js:580-581`, `store.js:424-430`, `google.js:140-143`).

**9 Workers divergence — CONFIRMED, worse than stated.** `rtt` stays 0: no DO `ping()`, `DosWs.ping()` no-op, heartbeat
sweep not run (`GameRoom.js:7-15,41-44,75`); `heartbeat` occurs only in comments; `pong` adapter (`:58`) never registered
(only message/close/error `:247-251`). Hello reap survives (`:203-216`); greeted-but-silent sockets rely on edge close,
unlike Node miss-count termination (`connection.js:233-253`). Tick = `setInterval(TICK_MS)` (`:192-195`). Copied constants
`:31-36`; `ABUSE_REFUSE_MS`/`CONNECTS_PER_ADDRESS` defined+used locally (`:102,186,234`) while `gateway.js:26,31` exports
them unimported (imports `GameRoom.js:19-29`). DO-budget exhaustion (§15.9) is plausible inference from residency comments
(`:12-15,239-242`), not source-provable quota behaviour.

**10 npm audit — CONFIRMED.** No audit script (`package.json:11-20`); deps two runtime + three dev (`:21-29`).

**11 Error oracle — OVERSTATED.** Distinct `joinError` messages confirmed (`room.js:185-193`), sent to the prober
(`roomManager.js:210-212`) — but every attempt burns join budget first (`:176-182,205-206`) and codes are short by design.
`fail`/`notAllowed` return identical `{code,message}` (`room.js:40`, `accounts/index.js:56`): one shape, two constructors.

**12 Static traversal — WRONG.** By construction: NUL/backslash→400 (`static.js:412`); segment starting `.`, containing `:`,
or trailing `.`/space→404 (`:413-416`) covering `/.env`, `/.git/config`, ADS, trailing-dot aliases; root-prefix→403
(`:424-425`); `realpath` symlink containment→403 (`:340-350,448-449`); case/short-name index spellings folded (`:450-454`).
§15's proposed test exists (`tests/server-static.test.js:299-334`, `.env` planted at `:46`). Residual: a *non-dot* sensitive
file copied *into* `dist/` would serve (only dot/colon segments denied) — the opposite move from §15's scenario. Ranges:
anchored single-range regex, clamp/`bad`→416 (`static.js:78-96,493-509`), refused for compressible/rendered-index.

**13 Email — CONFIRMED.** `migrations.js:15,43`. Maintenance deletes only never-played guests/old challenges
(`index.js:716-724`); no deletion path found in files read. Leaderboard omits ids/emails (`http.js:246-249`).

**14 held_xp — OVERSTATED.** Column `migrations.js:20`; updated only in server match recording (`index.js:284-287,342`),
merged server-side (`:923`), sent read-only (`:389`). No client-value endpoint in code read; §15's own framing (future risk) stands.

**15 Tunnel leftovers — OVERSTATED.** No `localhost.run`/`serveo`/`pinggy` under `tools/` (grep). `cloudflared` = production
named tunnel (`tools/public-link.mjs`) + opt-in load-test quick tunnel (`tools/load-test.mjs:32,651-654,696-711`).

**16 Assets — CONFIRMED trivial.** `data/` outside served root (`server/index.js:34-36`, `static.js:263`).

### Open questions resolved

**Q1 `PAGE_CSP` actual directives (`static.js:133-138`).** `default-src 'none'`; `script-src 'self'` + 3 sha256 hashes +
`accounts.google.com`, `sdk.crazygames.com`, `game-cdn.poki.com`, `*.googletagmanager.com`, `*.clarity.ms`;
`style-src 'self' 'unsafe-inline'` (deliberate, `:119-121`); img/font/media grants as in source; `connect-src 'self'
wss://*.workers.dev wss://*.trycloudflare.com` + Google/portal/analytics; `worker-src 'self' blob:`; `frame-src 'self'` +
3 embed hosts; `manifest-src 'self'`; `form-action 'self'`; `object-src 'none'`; `base-uri 'self'`; **`frame-ancestors *`**.
So the feared omission is absent — framing is anyone-may-embed by design. Missed trade-offs: deliberate `style-src
'unsafe-inline'`; wildcard wss hosts for portal-named servers (`static.js:124-126`; meta validated as bare origin,
`client/src/net/endpoint.js:19-33`). Credit §15 missed: no `'unsafe-inline'` in `script-src`, so even a hypothetical
HTML sink could not run inline script on the Node host.

**Q2 Guest token strength.** Strong signature, bearer storage, no expiry. 128-bit id (`randomBytes(16)`,
`tokens.js:65-68`); `g.<id>.<HMAC-SHA256 b64url>` (`:70-73`); strict regex + `timingSafeEqual` (`:24,31-35,76-81`), ≤200
chars (`:20`). Secret: `SESSION_SECRET` ≥32 chars, else `0600` file in `DATA_DIR`, else ephemeral (`:44-63`).
Storage `localStorage` `unkneel.guest` + memory fallback (`client/src/net/identity.js:7-34`); sent every hello and as
`guest` JSON to sign-in (`client/src/game/account.js:113-118`, `http.js:171-198`). Binding: valid session cookie on
upgrade wins (`index.js:651-664`); binds once at first hello (`gateway.js:165-177`). Weaknesses: (i) *no expiry/revocation*
(session tokens have iat+180d+epoch, `tokens.js:93-101`); merged guest's token re-mints (`index.js:640-644`), pruning rows
does not kill the stateless token — identity re-derived at `:659`, row recreated on earn (`:697-709`); (ii) *not HttpOnly*
(session cookie is `HttpOnly; SameSite=Lax`, Secure in prod/https — `tokens.js:130-135`, `http.js:116-118`); (iii) *no IP
binding* in `bindHello` (`index.js:633-665`) — §15.7's hypothesis resolved negative; (iv) token possession at Google
sign-in merges the guest (cap 3, `index.js:582-587,916-920`): theft = theft of mergeable progress. Mechanism confirmed;
exploitability still needs a token-theft vector (none found, Q3).

**Q3 `innerHTML` with user string? None found.** `innerHTML` grep over `client/src`: exactly one hit, constant Google-logo
SVG (`client/src/ui/shell/googleButton.js:49-50`, `.preview` lookalike `:47-52,72-75`). `insertAdjacentHTML`/`outerHTML`/
`document.write`/`DOMParser`/`createContextualFragment`: zero hits. User data flows via text APIs: HUD `textContent`
(`ui/hud/util.js:25-31`), `textCell` text-node data (`:45-55`); chat (`ui/hud/chat.js:34-36,155-156`), feed
(`ui/hud/feed.js:53-54`), lobby name `{text:p.name}`→`textContent` (`lobbyRoster.js:74`, `dom.js:24`); kick `title`/
`aria-label` via `setAttribute` (`lobbyRoster.js:50`, `dom.js:21`) — not parsed as HTML. With finding 4's server
allowlists, §15.4's stored-XSS has no evidenced sink in either layer.

### Missed findings (evidenced, absent from §15)

**N1 (Major) Workers port drops all Node security headers.** `fps-server/src/index.js:36-49` returns ASSETS responses
untouched and rewrites HTML with only `Cache-Control: no-cache`; no CSP/Referrer-Policy/Permissions-Policy/HSTS/nosniff
anywhere in `fps-server/src/` (grep), vs `static.js:391-398`. The script-hash CSP (Q1) applies to one host only.

**N2 (Major) Attacker-chosen DO names multiply every Workers cap.** `?room=` → `idFromName` with no allowlist/length/auth
(`fps-server/src/index.js:26-30`); all limits are per-instance state (`GameRoom.js:84-91,231-234`) — fresh names mint fresh
buckets and billed instances. Concrete mechanism behind §15.9's budget claim; Node has one process-wide set (`gateway.js:55-62`).

**N3 (Minor) Account API bypasses the "central" headers.** Routes precede static (`server/index.js:115-117`); `sendJson`
sets only type/`no-store`/`nosniff` (`http.js:41-46`); `/r/` redirect only Location/Cache/Set-Cookie (`:214-221`).
Low impact on JSON, but the credit in §15's preamble does not cover `/api/*`, `/r/*`, or Workers (N1).

**N4 (Minor) Shorter-than-hops XFF trusted whole** — `address.js:98-99` (see finding 3a). §15's fail-closed fix names this
line; §15 did not cite that current code does the opposite.

**N5 (Minor) Trust-off collapses auth limiting into one bucket.** All players share `'local'` 30/min (`http.js:94-109`)
while gateway per-address WS limits exempt `''` (`address.js:104-105`): one abusive tunneled client starves everyone's
sign-ins. Mirror image of finding 3, unmentioned there.

**N6 (Minor) Validation completeness.** Credit: `decode→validateMessage` (`gateway.js:155-158`, `validate.js:89-94`),
unknown types rejected (`protocol.js:1360-1365`), 8 KiB frame cap (`constants.js:279`), voice relay teammates-only
(`server/voiceRelay.js:34-53`). Gaps: no `BUY` entry in `validate.js` CHECKS and shape check (`protocol.js:1326`) doesn't
length-cap `id` (frame cap bounds it) before catalogue lookup (`room.js:400-418`); field-less types are no-ops by design
(`protocol.js:1323,1328,1331,1338`). Not exploitable past the frame cap on source read.

**N7 (Minor) Stale JWKS 24 h.** Expired Google keys serve while Google unreachable (`google.js:19-20,89-95`). Rest of
verifier is strong, more credit than §15 gave accounts generally: RS256-only, kid+rate-limited refetch, aud/iss/exp
(60 s skew)/`email_verified`/`sub` enforced (`:127-143`), 5 s timeout (`:61`).

### What §15 got right

Both blockers survive: claimed `rt` rewinds up to fixed 300 ms unrelated to measured RTT (`matchPlayers.js:386`), and the
kick path logs nothing, bars nobody, closes retryably (`:460-464`, `reconnect.js:16-18`). Cited constants/schema/emails
are accurate. Errors are mostly omission (§12's deny and §4's mitigations exist; §6's value is present-by-design) and scope
(§2's cap, §3's injectability, §8's `grants`/trusting-webhook branches).

*Gaps (honest): source review only — no live penetration test, no fuzzing of decode()/readCmd(), no OAuth/BMC flow executed,
no npm audit run, no browser DOM census beyond grep plus sampled hud/shell call sites, no read of generated Worker code in
tools/public-link.mjs beyond tunnel comments, no verification of Cloudflare edge behaviour (DO quotas, headers) beyond
in-repo comments. DO-budget exhaustion is labelled inference.*
