## 20. Wire protocol and netcode

Read: `shared/protocol.js` header + type tables (`:1-11`, `:39-105`),
quantisation (`:107-112`), `decode()` (`:134-170`), and `shared/wire.js`
via its imports. PROTOCOL is 30 (AGENTS.md current state). Transport: one
WebSocket, reliable ordered; cold messages JSON objects `{"t": …}`, hot
messages numeric-first arrays, snapshot a **binary delta frame** against
the newest frame the recipient acked via its input (`:7-9`). Hot types
exist *only* in hot form — an object frame naming one is malformed and
rejected (`:11-12,105,168`).

### The census (counted, not sampled)

| Class | Count | Members |
|---|---:|---|
| C2S cold | 25 | hello, createRoom, joinRoom, quickPlay, leaveRoom, setTeam, setLoadout, buy, updateSettings, startMatch, kick, chat, loaded, equip, saveLoadout, setReady, playAgain, backToRoom, holdRespawn, contextPing, voice, vendingBuy (+ input/ping hot-only) |
| S2C cold | 25 | welcome, roomState, matchStart, matchEnd, chat, error, kicked, profile, progress, challenge, idleWarning, spawnSwap, economy, bombdrop/bombpickup/bombplant/bombplanted/bombdefuse/bombdefused/bombexplode (7), contextPing, voice, vendingResult (+ snapshot/pong hot-only) |
| HOT | 4 | INPUT=1, PING=2, SNAPSHOT=3, PONG=4 (`:103`) |
| Portals accepted in hello | 1 | `HELLO_PORTALS = ['crazygames']` (`:71`) |

Quantisation: positions to centimetres (`qPos = round(v*100)`, `:108` —
±5 mm error), angles to milliradians (`:110` — ±0.0005 rad ≈ 0.03°).
Entity wire indices for weapons/equipment (`weaponIndex`,
`heldWeaponWireIndex`, `:22`), knife at `WEAPON_IDS.length` (`weapons.js:
1010`).

### Blocker

1. **`cmd.rt` is trusted (§11.2/§15.1) — this section adds the protocol
   fact: nothing in the *hot input frame itself* binds `rt` to anything
   the server measured.** `decodeInput` accepts the client's clock claim;
   the server clamps its *range* (300 ms) but the protocol carries no
   server nonce, no echoed ping token, no monotonic tie to the PING/PONG
   exchange (`HOT.PING/PONG`, `:160-162`, are pure RTT probes the input
   path never consults). The protocol was designed for honesty and
   quantisation, not for adversarial clocks. Fix belongs in `readCmd`/
   server validation: bound `rt` by measured RTT + jitter, as §15 says.

2. **Snapshot deltas are ack-relative, and the ack rides in the client's
   input (`:7-9`): a client that stops acking (or lies about acking)
   forces full-frame rebuilds or delta bases it cannot decode.** The
   design is sound for honest clients (delta vs newest-acked is the right
   baseline) but has no evidenced defence against an ack that references
   a frame the server has already evicted — the reader fallback
   (`createSnapshotReader`, `:143`) covers "no reader" only. Under packet
   loss on the *reliable* transport this mostly self-heals (TCP ordering);
   under a malicious/buggy client it is a per-socket CPU amplifier:
   every snapshot for that socket becomes a full-frame encode. At 12
   sockets that is the 69 ms tick of §17 finding 2 with a name.

### Major

3. **25 C2S types, of which the hot path actually needs two.** The cold
   surface (rooms, teams, loadouts, buy, settings, kick, chat, voice,
   vending…) is JSON object traffic validated by hand per handler. §15's
   trust findings (chat into DOMs, name strings) live here: every cold
   field is a trust-boundary field, and the protocol module's job —
   evidenced at `:134-170` — is framing and hot-type exclusion, not
   schema validation. Validation is therefore per-handler, per-field,
   unaudited as a set. A `validateC2S(type, fields)` table would be the
   protocol's own CONTRACT §4.5 made executable; §2 already notes the
   wire tables are *pinned as text*, which is the same disease.

4. **`decode()` never throws and returns null — including for snapshots
   it cannot decode (`:144`).** Silent-drop is correct transport hygiene
   and §4.25's house style (20 `catch {}` in client/server/shared) at the
   protocol layer: a client whose snapshot reader desyncs drops frames
   forever with no counter, no log line the owner will see, and no
   re-sync request message in the census (there is no `resync` C2S).
   The recovery path is "the delta base eventually ages out" — if it
   does. (§11.6's unbounded queue + tab-background storm is the client
   twin of this finding.)

5. **PING/PONG carry no sequence tying to input.** `HOT.PING` echoes
   `clientTime` (`:160`); the RTT estimate exists, but per finding 1 it
   is not consulted where it matters. The protocol *has* the measurement
   and *doesn't* use it for the one decision (lag-compensation bound)
   that needs it. This is not missing machinery; it is unwired machinery,
   which is worse — it looks defended in a code review.

6. **Voice and contextPing are cold JSON** (`VOICE_KINDS` imported at
   `:18`; contextPing relay §4.5 comment `:61-63,97`). Voice signalling
   over the game socket shares fate with chat floods: there is no
   evidenced per-type rate budget in the protocol layer, so a chat/voice
   flood competes at the JSON layer with `buy`/`kick` — the game's money
   and moderation messages share a queue with emote spam. §15's DoS
   surface, at protocol level.

7. **`HELLO_PORTALS` lists CrazyGames only (§15.9)** — Poki traffic is
   unattributable, and any *future* portal string is a code change to a
   frozen export. The funnel the owner reads (`tools/stats.mjs`, §16.6)
   undercounts the second launch channel to zero, permanently, by
   construction.

8. **Binary snapshot is the only binary message; everything else is
   JSON text (`:4`).** A 12-player room-state broadcast (`roomState`,
   lobby roster, progress) is JSON per recipient per change. At match
   start that's 12 serialisations of the same roster; the protocol has
   no broadcast-serialise-once discipline evidenced in the module —
   `encode()` (`:120-122`) is per-call `JSON.stringify` of a fresh
   object, allocation per recipient per message. §17 finding 8's churn,
   at the exact moment (match start) the tick can least afford it.

9. **No message-size or field-count ceiling is evidenced in `decode()`**
   (`:149-169`): `JSON.parse` of an unbounded text frame, then shape
   checks. `ws` has its own limits server-side, but the protocol module
   itself — the layer both hosts share, including the Workers port whose
   limits differ (§15.9) — imposes none that this audit could find. The
   two hosts' effective ceilings therefore differ by transport default,
   not by decision.

### Minor (compounding)

10. **Comments carry the spec**: `:4-12` is a better protocol description
    than CONTRACT §4.5's pinned tables in one respect — it says *why*.
    But comments are §4.13's rotting asset: the day the delta strategy
    changes, `:7-9` lies with confidence. The pin test (§2) will catch
    the table drift and miss the prose drift, because prose is unpinned
    by design.

11. **`SNAPSHOT` as an array code returns null (`:163-165`)** — correct
    (binary only), but the error is the same null as every other malform.
    Debugability of "client sent snapshot as JSON" vs "client sent
    garbage" is zero; §4.25 again.

12. **Bomb events are seven discrete S2C types (`:90-96`)** for one state
    machine — the type-level echo of §3.23 (three modes sharing 90% code,
    here one feature spread over seven wire names). A client that misses
    `bombplanted` has no snapshot field to fall back on in the sampled
    surface; discrete-event fragility for the mode's central object.

13. **`IDLE_WARNING`, `SPAWN_SWAP`, `ECONOMY`, `VENDING_RESULT` are
    single-purpose cold types grafted over time** — the census itself is
    the evidence of accretion (§4.12 at wire level): 50 cold types, one
    hot path. PROTOCOL_VERSION bumps (now 30) are the only discipline.

14. **`qPos` centimetre quantisation for snapshots** means remote-player
    interpolation works from 1 cm-grid positions; at sprint speed
    (7 m/s) that's a 1.4 ms position quantum — fine. Recorded as a pass
    with its number, because §20's job is to state precision, and
    ±5 mm / ±0.03° is honestly sufficient. The waste is elsewhere:
    angles at milliradian resolution for *every* field, including ones
    (yaw of a corpse) nobody can perceive at 0.03°.

*Audit gaps (honest): `decodeInput`/`readCmd` field lists and the snapshot
binary layout were not re-derived line-by-line this audit (CONTRACT §4.5
tables + §2's executed pin findings stand as the reference); bandwidth
per-player-per-second was not recomputed from the binary layout. Findings
are confined to what the module header, type tables and decode path prove.*

---
