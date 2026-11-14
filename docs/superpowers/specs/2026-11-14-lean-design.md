# Peek & fire (lean)

Approved by the owner on 2026-11-14 ("build it all"). Peek & fire is also the account bait: guests get it for their first 3 matches, signed-in players for their first 30 days, then through the battle pass, ads or referrals (see the accounts batch). This batch builds the mechanic plus a server-side access hook. The accounts batch fills that hook.

## Why
Players want to peek round a corner and fire without stepping out, as in Rainbow Six, PUBG and Tarkov. It makes corners tactical and gives a skilled player something to master.

## Goals

### 1. Lean left and right
- Bindable `leanLeft` / `leanRight`, default **Q / E**.
- Default `swap` (last weapon) moves from Q to **X**.
  - Migration: a stored profile whose `swap` is exactly the old default `['KeyQ']` gets `['KeyX']`, and the leans get Q/E.
  - A customised swap is kept. A lean whose default key is taken in the stored profile stays unbound (the weapon3 rule).
- Setting "Lean: Hold / Toggle", default Hold. Toggle uses the existing latch pattern: pressing the opposite side switches sides, and pressing the same side again returns to centre.

### 2. The motion
| | Value |
|---|---|
| Eye offset | 0.38 m sideways along the right vector of yaw, plus 0.04 m down |
| Camera roll | 11° |
| Blend | 0 → full in 0.16 s, eased; back to centre in 0.14 s |

Lean works:
- standing, crouched and while ADS: that is the point;
- while walking: movement speed × 0.85 while leaning.

Lean never works while sprinting, sliding, mantling or airborne. Starting any of these returns the lean to centre, and pressing lean blocks sprint.

### 3. The head never clips
- The sim clamps the lean with a deterministic probe: a box the size of the head swept from the unleaned eye to the leaned eye against the world (RAY.PLAYER).
- The stored lean is the clamped value, so a wall cuts the lean short smoothly.

### 4. Fair hits
- The shot origin (`getEyePos`) moves with the lean, on both server and client.
- The hitboxes follow the body: the head fully, the upper torso half. The pelvis and legs stay.
- The server's lag-compensation history records lean, and rewound shots see the leaned body.
- Client tracer clipping and the bot aim point use the same offset.

### 5. Everyone sees it
- The public player block gains a lean value, quantised to 1/100. This is protocol 5 or 6, after stamina.
- Third-person soldiers tilt the spine and head and offset the weapon chain.
- The first-person camera rolls and offsets exactly with the sim lean. The viewmodel tilts with the roll.

### 6. Access hook
- Server-side `leanAllowed(player)` returns true for everyone in this batch.
- When it is false, the lean bits in the player's cmds are cleared before the sim, so the server stays authoritative.
- A client that is not allowed shows a short "Peek & fire is locked" hint once per press, with a link to how to unlock. The copy comes with the accounts batch; the hook and hint exist now.
- The welcome or room state tells the client whether it may lean, so prediction does not lean when the server will not.

## Non-goals
- No lean while moving at sprint speed.
- No free-look.
- No lean for bots in this batch: they never press it.

## Anti-goals
- Leaning must never let a player see or shoot through a wall: the probe clamp plus the shared origin make that impossible.
- No desync: lean is a predicted sim field like crouch, so every replay is exact.

## Wire, sim and contract
- `BUTTON.LEAN_LEFT` 16384 and `BUTTON.LEAN_RIGHT` 32768; BUTTON_MASK 65535.
- PlayerState `lean` (−1..1, after the wall clamp), on the self wire.
- PROTOCOL bump; SIM_REVISION.
- CONTRACT 4.5, 5.2 (movement, lean rules), 5.5 (hitboxes) and 9.1 (bindings).
- The idle path relaxes the lean to 0: buttons = 0.

## Tests
- Sim:
  - the blend timing;
  - each gate (sprint, slide, mantle, air);
  - a wall clamp against a box;
  - determinism and replay;
  - walking speed while leaning.
- Combat:
  - a shot from a leaned eye hits a target only reachable from the lean;
  - a leaned head is hit where it is drawn;
  - a rewound leaned target.
- Wire round-trip; access hook masking; bindings migration (Q/E/X); the toggle latch.
- Visual: first-person lean left and right (camera roll, viewmodel); third-person lean from the front and the side.
