# Stamina and movement weight

## Why
Approved by the owner on 2026-11-14 ("build it all").

The owner's words:
- "the player can't infinitely sprint, it should have some cool down time, that too should be real"
- "make the movement feel real, it slightly feels we are floating"

Success looks like this:
- Sprinting becomes a decision with a cost.
- Landing a jump feels like weight hitting the ground.
- Nobody feels the controls got sluggish.

## Facts from the code (recon 2026-11-14)
- Plain sprint is unlimited.
- Tactical sprint already spends a 3 s charge (`tacCharge`, refills in 4.5 s).
- Ground accel/decel (40 / 46 m/s²) is already snappier than CS. Gravity 20 m/s² equals CS. The jump apex is a discrete 1.0345 m, about 3 cm over 1.0 m cover; maps and bot nav depend on it.
- Likely sources of the floaty feel:
  - a symmetric jump arc, with no faster fall;
  - full horizontal speed kept through the whole jump and on landing;
  - a weak landing dip (max 0.16 m) and no footfall impact in the head bob;
  - a viewmodel that trails the camera (sway lag);
  - a 103° default FOV, plus the sprint FOV kick.

## Goals

### 1. One stamina pool
Stamina replaces `tacCharge`. It is a shared-sim field, predicted, and on the self wire (protocol 5).

| | Value |
|---|---|
| Plain sprint | full → empty in 8 s |
| Tactical sprint | 3× drain; ends at 12.5% (STAMINA_TAC_END), giving way to a plain sprint (≈ 2.33 s of tac sprint from full, then ≈ 1 s of plain sprint to 0; follow-up FU-SIM M1); needs ≥ 25% to start |
| Jump | 10% |
| Mantle | 8% |
| Slide start | 6% |
| Recovery delay | 0.9 s after the last spend |
| Recovery, standing/crouched | refills in 4.5 s |
| Recovery, walking | refills in 6.5 s |
| Spent | at 0 you cannot sprint ("winded") until 30% is back; jumping, sliding and mantling still work |

### 2. A heavier jump
- **Descent:** gravity × 1.3 while falling. The apex is unchanged, so every ledge and cover rule holds, and airtime drops from 0.66 s to about 0.6 s.
- **Landing from a jump or fall:** horizontal speed × 0.82 for one tick. This stops the glide and kills bunny-hop chains.
- **Landing feel:** the camera dip and a viewmodel dip scale with fall speed (max about 0.22 m), plus a landing thud.

### 3. Camera and gun weight (client only)
- The head bob gets a footfall impact synced to footsteps.
- Viewmodel sway lag is reduced about 35%, so the gun follows the head more tightly.
- The sprint FOV kick drops from 5% to 3%.

### 4. Being winded you can hear and see
- Breathing gets heavier below 35% and recovers audibly.
- At 0, a short gasp.
- The HUD gets a slim stamina bar under health. It shows only when not full and fades out when full.

### 5. Bots
Bots respect stamina, using the same sim rules.

## Non-goals
- Stamina never touches aim or bullets: no scope sway, no breath-hold yet. Breath-hold may come with the scope batch later, if wanted.
- No change to walk speed, sprint speed, crouch or jump height.

## Anti-goals
- Never sluggish: start, stop and strafe response stay exactly as snappy as today.
- The landing slow-down must not fire on stairs or step-ups. It applies only after real airtime, above 0.15 s.

## Approaches considered
- **Chosen:** stamina in the shared sim, so the server enforces it, prediction stays exact and bots obey it.
- **Rejected:** client-only stamina. It is trivially cheated, and the server would disagree.
- **Rejected:** keeping a separate tac charge. That means two meters for one body, which is confusing.

## Wire and contract
- PLAYER_STATE_FIELDS: `tacCharge` out, `stamina` and `staminaDelay` in.
- PROTOCOL_VERSION 4 → 5; CONTRACT 4.5 and 5.2.
- SIM_REVISION is bumped for the fall-gravity and landing formulas.
- Map reach tests, gap-jump tests and bot nav get a full re-run. The apex is unchanged, but the horizontal gap distance shrinks about 8%; any gap that only just worked is checked.

## Tuning loop
- The numbers above are a starting point.
- After merge, the owner plays it and says "more / less floaty" or "tired too fast / too slow". Each number is one constant.
