// The smoothed view inputs (animator.js, CONTRACT 9.9): the flags, velocity, stance and
// posture a view carries, eased toward the view's values each frame (or snapped to them on the
// first frame after a spawn or a heal), and the gesture flags the gestures layer reads. The
// animator passes the shared smoothed-inputs record, the locomotion (its landing) and the
// gesture flags it already holds; this module owns the fresh/wasGround memory and nothing else.

import { PFLAG, MOVE, DT, SNAPSHOT_EVERY } from '../../../../shared/constants.js';

const AIM_HOLD = 1.1; // seconds the weapon stays up after the last shot
/** hitbox-sync: ticks of crouchT the sim has done, on average, at the snapshot that first shows a new stance. */
const STANCE_LEAD = (1 + SNAPSHOT_EVERY) / 2;
/** hitbox-sync: seconds past a snapshot at which the sim, on average, has started toward the next one's stance. */
const STANCE_EARLY = ((SNAPSHOT_EVERY - 1) / 2) * DT;
/** Rate (1/s) at which the velocity the legs read follows the view's (exponential smoothing). */
const VELOCITY_RATE = 40;
const TAU = Math.PI * 2;

/**
 * @param {{S: any, loco: any, gestureFlags: any}} deps the animator's smoothed-inputs record, the locomotion (its landing) and the gesture flags
 */
export function createInputSmoothing(deps) {
  const { S, loco, gestureFlags } = deps;
  let fresh = true;
  let wasGround = true;

  function smoothInputs(dt) {
    const flags = S.flags;
    const c = Math.cos(S.yaw);
    const s = Math.sin(S.yaw);
    const tx = S.vx * c - S.vz * s;
    const tz = S.vx * s + S.vz * c;
    const onGround = (flags & PFLAG.ON_GROUND) !== 0;
    const sliding = (flags & PFLAG.SLIDING) !== 0;
    // A step or a kerb clears ON_GROUND for a frame or two; that is not a jump.
    S.airTime = onGround ? 0 : S.airTime + dt;
    S.sliding = sliding;
    // (A jump or a real drop is not a kerb: it shows in the vertical speed at once.)
    const airborne = !onGround && !sliding && (S.airTime > 0.07 || S.vy > 2.5 || S.vy < -3.5);
    S.airborne = airborne;
    if (!onGround) S.fallSpeed = Math.max(0, -S.vy);
    if (onGround && !wasGround && S.fallSpeed > 1.5) loco.land(S.fallSpeed);
    if (onGround) S.fallSpeed = 0;
    wasGround = onGround || !airborne;
    S.fireClock += dt;
    const downed = (flags & PFLAG.DOWNED) !== 0;
    // On the knees the sidearm is always up: there is nothing else left to do.
    const aiming = (flags & (PFLAG.ADS | PFLAG.FIRING)) !== 0 || S.fireClock < AIM_HOLD || downed;
    if (fresh) {
      S.down = downed ? 1 : 0;
      S.reviving = S.revivingTo;
      S.mvx = tx;
      S.mvz = tz;
      S.crouch = flags & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      S.crouchIn = S.crouch;
      S.crouchTo = S.crouch;
      S.sprint = flags & PFLAG.SPRINTING ? 1 : 0;
      S.slide = sliding ? 1 : 0;
      S.slideIn = S.slide;
      S.air = airborne ? 1 : 0;
      S.aim = aiming ? 1 : 0;
      S.dyaw = 0;
    } else {
      // Exponential smoothing written out (no helper calls: nothing here may box a float).
      const fast = Math.exp(-16 * dt);
      const mid = Math.exp(-13 * dt);
      const vel = Math.exp(-VELOCITY_RATE * dt);
      S.mvx = tx + (S.mvx - tx) * vel;
      S.mvz = tz + (S.mvz - tz) * vel;
      // hitbox-sync: the stance follows the sim's crouchT exactly (movement.js blendCrouch: 1 / CROUCH_TIME
      // per second toward the flag), so the drawn body goes down and up with the server's hit zones.
      const stage = Math.exp(-24 * dt);
      // The sim's crouchT starts moving on the tick the stance changes, somewhere in the SNAPSHOT_EVERY ticks before
      // the snapshot that first shows it. Drawn from the older snapshot of the pair, the stance would start 1 to 2
      // ticks late; so once the drawn moment is STANCE_EARLY past the older snapshot and the next one shows another
      // stance, the ramp starts toward it from where the sim is on average (flagsAge - STANCE_EARLY along). A flip
      // seen only in `flags` (no next snapshot) starts STANCE_LEAD ticks along (the sim's average by then). A view
      // without snapshot timing (the preview, the local body: no hit spheres to meet) ramps from its flip, no lead.
      const now = flags & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      const next = S.flagsNext & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      const timed = S.flagsAge !== undefined;
      const age = !timed ? 0 : S.flagsAge < SNAPSHOT_EVERY * DT ? S.flagsAge : SNAPSHOT_EVERY * DT;
      const ahead = timed && next !== now && age > STANCE_EARLY;
      const crouch = ahead ? next : now;
      let step = dt;
      if (timed && crouch !== S.crouchTo) step = ahead ? age - STANCE_EARLY : STANCE_LEAD * DT + age;
      const ramp = step / MOVE.CROUCH_TIME;
      S.crouchTo = crouch;
      S.crouch = crouch > S.crouch ? (S.crouch + ramp < crouch ? S.crouch + ramp : crouch) : S.crouch - ramp > crouch ? S.crouch - ramp : crouch;
      S.crouchIn = S.crouch;
      const sprint = flags & PFLAG.SPRINTING ? 1 : 0;
      S.sprint = sprint + (S.sprint - sprint) * Math.exp(-9 * dt);
      const slide = sliding ? 1 : 0;
      S.slideIn = slide + (S.slideIn - slide) * stage;
      S.slide = S.slideIn + (S.slide - S.slideIn) * stage;
      const air = airborne ? 1 : 0;
      S.air = air + (S.air - air) * Math.exp((airborne ? -12 : -22) * dt);
      const aim = aiming ? 1 : 0;
      S.aim = aim + (S.aim - aim) * (aiming ? fast : Math.exp(-7 * dt));
      const down = downed ? 1 : 0;
      // Going down is instant (the server hitbox is prone from the down tick; easing it left
      // the drawn head up to 21.8 cm off its sphere — hitbox-sync). Getting up eases out.
      S.down = downed ? 1 : down + (S.down - down) * Math.exp(-14 * dt);
      const revive = S.revivingTo;
      S.reviving = revive + (S.reviving - revive) * Math.exp(-(revive > S.reviving ? 10 : 14) * dt);
      let turned = (S.yaw - S.prevYaw) % TAU;
      if (turned > Math.PI) turned -= TAU;
      else if (turned < -Math.PI) turned += TAU;
      S.dyaw = turned;
    }
    S.prevYaw = S.yaw;
    // (Math.hypot is a generic builtin: it boxes its arguments and its result.)
    S.speed = Math.sqrt(S.mvx * S.mvx + S.mvz * S.mvz);
    S.switching = (flags & PFLAG.SWITCHING) !== 0;
    gestureFlags.reloading = (flags & PFLAG.RELOADING) !== 0;
    gestureFlags.equip = (flags & PFLAG.EQUIP) !== 0;
    gestureFlags.melee = (flags & PFLAG.MELEE) !== 0;
    gestureFlags.reviving = S.revivingTo > 0.5;
  }

  return {
    smoothInputs,
    /** The next update snaps the smoothed inputs to the view (a spawn, a respawn, a heal). */
    get fresh() { return fresh; },
    set fresh(v) { fresh = v; },
    /** Whether the last smoothed frame was on the ground (the landing). */
    get wasGround() { return wasGround; },
    set wasGround(v) { wasGround = v; },
  };
}
