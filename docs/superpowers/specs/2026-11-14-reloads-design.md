# A proper reload for every gun

Approved by the owner on 2026-11-14 ("build it all").

## Why
In the owner's words: "replace some good reload animations for the guns, initial ones makes no sense for some guns." Each gun must reload the way that gun really works, in first person and on other players.

## Today (recon 2026-11-14)
- **First person** (client/src/view/reloads.js, reloadsHand.js):
  - Per-style plans exist: pistol slide-lock; LMG box and cover; bolt-gun mag plus bolt cycle on empty; shotgun shell by shell with the pump; revolver with cylinder swing and speed loader.
  - The kr7 (AR), warden (marksman rifle) and vesper (SMG) share one generic rifle plan with different timings.
- **Third person** (client/src/models/character/gestures.js): ONE magazine-to-pouch gesture for every magazine gun. The revolver and the LMG box therefore do a rifle mag swap; there is no slide lock and no bolt.
- **Sync:** tracks are fractions of the sim's insert time (`reloadAmmoAt` / `shellAmmoAt`), so the visual seat lands on the tick the rounds go in. Keep that.

## Goals

### 1. A visual audit first
- Render first-person and third-person contact sheets of every gun's tactical and empty reload with the dev viewer.
- List what reads wrong, for example a hand passing through the gun, a mag that never leaves the well, or a bolt that never moves.
- Fix every item.

### 2. First-person manual of arms, per gun
| Gun | Tactical reload | Empty reload |
|---|---|---|
| **kr7** (AR) | Tilt the gun, strip the mag, the new mag slaps in with a short push and a tug test, back to ready. | Then the support hand slaps the bolt release (side of the receiver), with a small recoil of the gun. |
| **warden** (marksman) | A slower, deliberate mag change. | Then the charging handle is pulled with the firing hand off the grip, the head staying on the scope line. |
| **vesper** (SMG) | Quick mag swap. | Then the "HK slap": the support hand rakes the side charging handle back and slaps it down. This makes it visibly different from the kr7. |
| **longbow** (bolt sniper) | Mag swap, no bolt movement (a round is chambered). | Bolt up, back, mag swap, bolt forward and down, with a cant of the gun. Today's empty plan is checked against this. |
| **bulwark** (LMG) | Feed cover up, the old belt box drops, a new box hooks on, the belt is laid on the tray, cover slammed. | Plus the charging handle. Today's plan is audited against this. |
| **p9** (pistol) | Thumb release, mag drops free, new mag seated with the palm. | Then the slide stop is thumbed down or the slide racked. |
| **judge** (revolver) | Cylinder swings out, ejector rod slap, speed loader in, twist, cylinder closed with a flick. | Same. |
| **hammer** (pump shotgun) | Shells one by one through the loading port; can be interrupted to fire. | Plus a pump rack at the end. Today's plan is audited. |

### 3. Third person, by reload style
Other players must read the gun from 15 m:
- **Magazine** (rifle, SMG, marksman, pistol): mag out, to the pouch, new mag in. On empty, the bolt or slide is reached for.
- **Bolt sniper:** the bolt-hand motion on empty.
- **Box (LMG):** the support hand goes high to the cover, then to the box under the gun, then the cover slam.
- **Cylinder (revolver):** the gun tips muzzle-up, the cylinder swings out, a loader comes from the belt, the cylinder closes.
- **Shotgun:** shell loop, kept as is.

### 4. Sound sync
The reload sounds keep landing on the motion:
- mag out;
- mag in, on the insert tick;
- the bolt or slide on its beat.

## Non-goals
- No change to reload durations or insert timing in the sim. The sim stays authoritative and the animation fits its timings. A timing that cannot fit a believable motion gets a SIM_REVISION-bumped number change, called out in the plan.

## Tests
- tests/viewmodel-choreo.test.js pins each new plan:
  - its tracks exist;
  - the mag is seated at the insert fraction;
  - the bolt track appears only on empty where the manual of arms says so.
- tests/characters-animator.test.js pins the third-person style branches.
- Visual contact sheets are reviewed by the controller for every gun, tactical and empty, first and third person.
