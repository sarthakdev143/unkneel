## Verification of §20 (protocol)

Adversarial re-check of `docs/critique/20-protocol-netcode.md` (= CRITIQUE.md
§20) against current code on `fix/m15-acceptance-tests`. Read: `shared/
protocol.js`, `wire.js`, `playerState.js`, `cmdQueue.js`, `constants.js`;
`server/snapshot.js`, `match.js`, `matchPlayers.js`, `combat.js`,
`connection.js`, `gateway.js`, `validate.js`, `voiceRelay.js`, `room.js`;
`client/src/net/{index,clockSync}.js`, `game/prediction.js`,
`game/localPlayer.js`. *Measured* = small `node --input-type=module`
scripts run this session on synthetic states (assumptions §bandwidth). No
code changed.

Headline: §20's direction (rt trusted, ack-relative deltas, silent drops,
portal list) survives, but its census header is wrong on both sides,
PROTOCOL moved 30 → 40, and Majors 3, 8, 9 are refuted by machinery §20
did not look at (`server/validate.js`, per-class rate buckets in
`server/connection.js`, serialise-once broadcasts). §20.12's bomb claim is
wrong: bomb state rides every snapshot.

### Verdicts

**Census — headers WRONG, member lists right.** Counted via
`Object.keys(C2S/S2C)` at PROTOCOL 40 (`shared/constants.js:88`): C2S =
**24 keys** (22 cold + `input`/`ping` hot); S2C = **25 keys** (23 cold +
`snapshot`/`pong` hot); HOT = **4** ✓ (`protocol.js:103`); cold total
**45**, not §20.13's "50". §20's table says "25 C2S cold / 25 S2C cold" —
the S2C 25 is the total *including* hot, the C2S 25 matches neither 22
nor 24 — while its member lists enumerate exactly 22 and 23. (The tasking
for this verify repeated a third variant, "27 S2C"; code says 25.) §20's
line anchors (`:71,:103,:108-111,:134-170`) still land on the same code.

**Transport / hot-only / portals — PASS.** One reliable ordered WS; cold
JSON objects, hot numeric-first arrays, snapshot one binary delta frame
per recipient vs newest-acked (`protocol.js:541-548`). Measured:
`decode({t:"input"})`, `decode({t:"ping"})`, `decode("[3,…]")` all null
(`:105,163-168`). `HELLO_PORTALS=['crazygames']` (`:71`), enforced by
`helloPortal()` (`server/validate.js:81-83`), sent only when genuinely
framed (`client/src/net/index.js:236-237`) — §20.7 stands.

**Quantisation — numbers PASS, scope WRONG.** cm (±5 mm) / mrad
(±0.0005 rad ≈ 0.029°) at `protocol.js:108-111` ✓ — but only for public
rows, projectiles, smokes, bomb, events. `self` is full-precision doubles
(below); input yaw/pitch are JSON at 1e-5 (`prediction.js:98-99`).
§20.14's "mrad for every field" is wrong for self/input.

**Blocker 1 (`cmd.rt` trusted) — STANDS with corrections.** `readCmd`
only rounds rt (`protocol.js:224`); server rewinds to
`clamp(cmd.rt, time-300, time)` (`server/matchPlayers.js:386`). Cheater
pins `time-300` forever; honest rt is interp render time (serverNow −
100–250 ms), so exploitable gap ≈ 300 ms − honest claim. Missed by §20:
(a) `rt<=0` is defined — rewind = `time`, no compensation. Before clock
sync `serverNow()` returns 0 (`clockSync.js:121-122`) → `cmd.rt=0`
(`prediction.js:100`); the sync gate distrusts RTT>350 ms until 4 samples
(`:113`) and the client bursts 5 pings/200 ms (`net/index.js:18-19`), so
the rt=0 window is ~the first 0.6–1 s: self-disadvantage, not a hole.
(b) A *trustworthy* RTT exists and is also unwired for rt: WS control
pings, random 8-byte payloads matched in `Connection.pong`
(`server/connection.js:265-277`) → `conn.rtt`, used only for displayed
ping. §20.5 stands and is understated: two RTT systems, the trustworthy
one unused where it matters.

**Blocker 2 (ack-relative deltas) — effect STANDS, defence claim WRONG.**
`baselineFor` (`server/snapshot.js:266-271`) already handles ack 0 /
future / evicted / foreign → full frame; §20 conflated this with the
client-side reader fallback (`protocol.js:143`). Always-ack-0 costs a
full frame per snapshot: measured 302 B vs ~103 B delta (~3× bytes, ~9.1
KB/s/socket) — but the "CPU amplifier → §17's 69 ms tick" link is
unproven: the full-frame path writes added rows against an empty
baseline (no id-matching search), and 12×302 B×30 Hz ≈ 109 KB/s egress
is trivial. Missed by §20: `p.snapAck` is adopted before cmds are
accepted and before entity exists (`server/match.js:271`); history is
zeroed on socket change (`snapshot.js:326-332`).

**Major 3 (no schema table) — REFUTED.** `validateClientMessage` +
per-type `CLIENT_CHECKS` (`protocol.js:1360`ff.) plus `server/validate.js`
`CHECKS` (length/range/size per type) run on every message except HOT
ping, pre-routing (`server/gateway.js:155`). Residual truths: extra keys
ignored (`validate.js:3`), settings ranges deferred to
`applyRoomSettings`, and the gateway discards the reason string
(`gateway.js:156`).

**Major 4 (decode null, no resync) — observability stands, "forever"
WRONG.** Null-silent drop confirmed (`net/index.js:136`, no counter).
But recovery is built in: a delta whose baseline the reader lacks
returns null **and resets ack to 0** (`protocol.js:918-922`) → next
input requests a whole frame. Measured: fresh reader + delta → null,
`ack()===0`; full frame then decodes. Hole: frames rejected as
*malformed* (unknown flags, `:925`) catch→null without ack reset
(`:1037-1041`); recovery waits for server eviction (~1.07 s) → full frame.

**Major 5 (PING/PONG untied) — STANDS.** See Blocker 1. Even correlation
is soft: client `pingTimes` falls back to the echoed value itself
(`net/index.js:125`).

**Major 6 (voice QoS) — REFUTED.** Voice *media* never crosses the
server: WebRTC P2P mesh, ≤6 humans/team (`constants.js:80-81`,
`server/voiceRelay.js:1-6`). Signalling shares the socket but per-class
buckets are enforced pre-routing (`gateway.js:144-149`): chat 4/3 s,
voice 100/s, contextPing 1-per-2 s burst 2, input 120/s burst 720,
other/control 20/s (`connection.js:28,34,53,58`). Residual contention is
narrower than §20 claims: `buy`/`kick`/… share the one `other` bucket —
starvation is same-socket-only and burns strikes toward close 4008.

**Major 8 (no serialise-once) — REFUTED.** `broadcastState` serialises
once + per-user `you` suffix (`server/room.js:708-715`); `broadcast(str)`
one string (`:703-704`); `matchStart` (`:621-622`) and `MATCH_END`
(`match.js:380`) encoded once; snapshot tables+events packed once
(`snapshot.js:305-321`). Only the intrinsically per-recipient delta frame
(+ its buffer copy, `:380-382`) is per-socket.

**Major 9 (no size ceiling) — HALF-WRONG.** `decode()` caps nothing, but
the gateway sets `maxPayload` = 8192 B (`gateway.js:54`,
`constants.js:279`) pre-decode; the snapshot reader caps rows ≤4096,
events ≤4096, varints ≤8 B (`protocol.js:571-573`, `wire.js:139-145`).
The Workers path proxies to this origin, so the origin cap governs.

**Minors.** 11 (snapshot-as-array = generic null) PASS, measured. 10
(comments-as-spec) PASS today — `protocol.js:4-12,541-548` still accurate.
12 (bomb fragility) WRONG: bomb state is a 12-number block in *every*
snapshot (`SNAP_BOMB`, `protocol.js:846-848`; ~19 B measured), correcting
any missed event within 33 ms. Bonus miss: the 7 cold S2C `bomb*` types
are dead definitions — no `sendMsg(S2C.BOMB_*)` in `server/`; live path
is snapshot events 24–31 (`protocol.js:403-410`). 13 accretion: direction
right, count wrong (45 cold); growth since §20 went to snapshot flags
(revives/control/zombies) + one `self` field. 14: see quantisation.

### Computed: field widths + bandwidth (the part §20 skipped)

Primitives (`shared/wire.js`): `u8`=1 B; `uv`=ULEB128 (1 B <128, 2 B
<16384, 3 B <2^21); `sv`=zigzag-uv (|v|≤63→1 B); `num`=`uv(zigzag·4+tag)`,
tag 0 int / 1 exact-hundredths / 2 exact-1e-5 / 3 float64 (9 B). Measured
`num`: 0,±1→1 B; 17,100,1000→2 B; 5000,±3142→3 B; 3600000→4 B; 0.5→2 B;
1.23456→3 B; 0.0166667 (1/60, inexact)→**9 B**.

Frame (`protocol.js:541-548,833-888`): `u8` type, `uv` seq, `uv` back,
`u8` flags, 8 header `num`s (diffs vs baseline if `SNAP_HEAD_DELTA`),
[self], 4 tables, [bomb|revives|control|zombies], events.

`self` accounting (exact): 72 `PLAYER_STATE_FIELDS` → **75 wire
elements** (`PLAYER_STATE_WIRE_LENGTH`): 57 `n`, 11 `b`, 2 `n2`
(ammo/reserve → 4), 1 `w2` (weapons → 2), 1 `e`. Full = 75 `num`s
(measured 80 B, mostly 0/1). Delta = `uv` count + per changed field
`uv` gap + `num`(**absolute** value: no diff, no quantisation). Tables
send 1-byte `sv` diffs; self sends 9-byte float64s for every changed
timer/velocity/position — the asymmetry §20's missing table hid.
Synth: 10/75 elements changed → self-delta 32–66 B.

Measured snapshots (12 players all moving ~4 m/s, yaw turning, no
projectiles/smokes/events, baseline = previous frame ≈ honest 1-frame ack lag):

| Kind | Bytes | Notes |
|---|---:|---|
| Full | 302 | header 19, self 80, players 199 (11 rows ×~18 B) |
| Delta, all moving | 87–121 (~103) | header 13, self 32–66, players 38 (11×~3.5 B) |
| Delta, idle | 19 | header + 1 B/empty section |
| Delta vs 5-back baseline | 125 | ~167 ms ack lag ≈ +15–20 % |
| +fresh scores (12 pings±1) | +24 | mask+`sv` per row, ~1×/s |
| +bomb block | +19/frame | Demolition: +0.57 KB/s |

Events (`encodeEvents`, per recipient frame): empty 1 B; `fire` 1 pellet
21 B; shotgun `fire` 9 pellets 85 B; `hit` 24 B; `kill` 30 B. Encoded
once server-side, paid by every recipient.

Input (`encodeInput`, JSON text): `[1,450,[36000,129,1.23456,-0.12345,
0,3600000]]` = **46 B/1 cmd**, ~39 B per additional cmd. rt is
process-start ms (`server/clock.js:5`), gaining a digit every ~3 days;
seq likewise. ~60 msgs/s (one per stepped frame, `localPlayer.js:227-239`).

**Estimate — 12 players, 30 Hz snapshots, no PVS cull (opt-in only,
`snapshot.js:352`), zombies block excluded (mode-gated):**
downstream ≈103 B×30 ≈ **3.1 KB/s/client** payload (idle floor 0.6;
firefight events +0.2–1.5 KB/s; ack=0 abuse 9.1 KB/s). Upstream input
≈ **2.8 KB/s/client**. Framing (WS 2–10 B + TCP/IP ≥40 B + TLS ~29 B on
wss ≈ 45–75 B/frame) adds ~1.4–2.3 KB/s down and ~2.7–4.5 KB/s up —
**overhead exceeds upstream payload**. Wire totals ≈5 KB/s down,
6–7 KB/s up per client; 12-player server ≈55–65 KB/s down, 66–88 KB/s
up. Bytes are trivial; cost is frame count (360 snapshot writes + 720
input parses/s at 12 humans).

### Missed findings

1. **(`MAX_CMDS_PER_MESSAGE=8` semantics, MAJOR)** `decodeInput`
   (`protocol.js:231`) nulls the *whole* message — ack included —
   outside [1,8]; gateway counts it malformed/strike (5/10 s → 4008),
   harsher than the seq-gap path and indistinguishable from garbage.
   Ack-only messages are impossible (empty send list sends nothing,
   `localPlayer.js:239`): a non-stepping client can't refresh its ack,
   baseline evicts in ~1.07 s → full frames (bounded, self-inflicted).
   Honest client never trips it (≤5 steps/frame + explicit `<8` guard,
   `localPlayer.js:212,227`); a stall-flushing custom client does.
2. **Sequence law (MAJOR)** — stricter than §20 states.
   `pushCmds` (`shared/cmdQueue.js:75-95`): first cmd sets base at any
   seq; then only `last+1` queues, duplicates ignored, gap drops the
   message tail and **never re-bases**; 5 gaps/10 s → close
   (`gateway.js:188-189`). PRE-gap cmds in the same message are kept.
   Overflow (queue 30) drops *oldest* unsimulated while staying
   seq-continuous (stepped ack jumps unrun cmds; client replays).
   seq >2^31−1 nulls the message — ~414 days at 60 Hz, unreachable;
   recorded for exactness.
3. **Ack eviction asymmetry is load-bearing** (minor). Server 32 vs
   reader 64; shared-table ring = history+1 (`snapshot.js:32`) so a
   ≤32-back baseline can't be overwritten. Holds by construction, lives
   in comments; breaking it degrades (reader rejects → ack 0 → full
   frames), never corrupts silently.
4. **Voice QoS inverted** — see Major 6. Extra evidence: relay is
   1-to-1, `leave` always lands (`voiceRelay.js:41`), stale targets
   drop silently (`:36-38`); worst-case signalling churn ≤800 KB/s
   JSON to one peer, bucket- and strike-bounded.
5. **`self` is the wire's outlier** (MAJOR, the real §20.14 waste, not
   corpse yaw): absolute full-precision values where tables use 1-byte
   diffs; a running player (pos/vel/stamina/timers ticking) should sit
   at/above my synth's 66 B/snap — self alone rivaling all 11 remote
   rows (38 B). Quantise/diff self = cheapest large saving.
6. **Input still JSON** (minor-major): ~39 B/cmd vs ~15 B binary;
   per-cmd object allocation in `decodeInput` (`:232-236`) at up to
   720 msgs/s. Churn, not bytes.
7. **Binary/text asymmetry** (minor): shared `decode()` accepts
   binary-wrapped JSON (`protocol.js:146-151`); the server strikes it
   (`gateway.js:138` rejects all binary). Shared code accepts what the
   server punishes.
8. **No default interest management** (minor): PVS cull is opt-in
   (`snapshot.js:352`); default = all rows to all — the bandwidth
   assumption above.

*Gaps (honest): knife-index line (`weapons.js:1010`) and CONTRACT §4.5 pin status not re-verified; §17's 69 ms tick not reproduced — synthetic frames only, real-sim float repr may exceed my self-delta range; Workers limits taken from AGENTS.md proxying, Worker code not read; hidden-tab queue growth (§11.6) not re-measured.*
