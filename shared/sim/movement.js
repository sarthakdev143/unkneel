// Player movement step: stance, sprint, slide, jump, acceleration, gravity,
// collision through CollisionWorld.moveBox, landing / fall damage and
// footsteps. The exported signatures and the rules are the CONTRACT
// (docs/CONTRACT.md section 5.2); constants are MOVE.* in shared/constants.js.
// Deterministic, allocation-free, and independent of stepWeapons running in
// the same tick (the server calls it alone for the idle steps of a stalled
// player).

import { BUTTON, MOVE, RELOAD, EQUIP_PHASE, STEP_KIND } from '../constants.js';
import { WEAPONS } from '../weapons.js';
import { moveSpeed, fallDamage } from '../ballistics.js';
import { hullHeight } from '../pose.js';
import { detSinCos } from '../math.js';
import { createMoveResult } from './world.js';
import { isMeleeSwinging } from './weaponSim.js';

/** @typedef {import('../types.js').PlayerState} PlayerState */
/** @typedef {import('../types.js').InputCmd} InputCmd */
/** @typedef {import('../types.js').SimOut} SimOut */
/** @typedef {import('./world.js').CollisionWorld} CollisionWorld */

const _move = createMoveResult();
/** [sin, cos] of the cmd yaw. */
const _sc = new Float64Array(2);

/**
 * Float tolerance: count-down timers snap to 0 below it (a 0.75 s slide is
 * exactly 45 ticks) and a velocity within it of its target lands on the
 * target (a stop ends at exactly 0, not at 1e-16 m/s).
 */
const TIMER_EPS = 1e-9;
/** A slide that is blocked below this horizontal speed ends. */
const SLIDE_STOP_SPEED = 1;
/** Footsteps need at least this horizontal speed. */
const FOOTSTEP_MIN_SPEED = 1;
/** Sideways inset of the head-clearance test: absorbs float noise on a hull that touches a wall. */
const CLEARANCE_INSET = 1e-9;

function endSlide(state, out) {
  state.sliding = false;
  state.slideTimer = 0;
  state.slideCooldown = MOVE.SLIDE_COOLDOWN;
  out.slideEnd = true;
}

/**
 * Advance one player's movement by one tick. Reads cmd.buttons / cmd.yaw and
 * state.prevButtons (edges); writes position, velocity, onGround, crouched,
 * crouchT, sprinting, sliding + slide fields, fallPeakY, stepDist,
 * groundSurface. Sets out.jumped / landed / landSpeed / fallDamage /
 * slideStart / slideEnd / footstep / footstepSurface / footstepKind / stepY
 * (= MoveResult.stepped of this tick's moveBox call).
 * Must not touch weapon fields other than reading them (ADS, reload, equip,
 * melee state and a pending fireBuffer gate sprinting). Never allocates.
 * The server also calls this function ALONE (without stepWeapons) for its
 * idle steps of a stalled player (CONTRACT 6.3), so it must not rely on
 * stepWeapons running in the same tick.
 * @param {PlayerState} state
 * @param {InputCmd} cmd
 * @param {CollisionWorld} world
 * @param {number} dt seconds (always DT)
 * @param {SimOut} out
 */
export function stepMovement(state, cmd, world, dt, out) {
  const b = cmd.buttons;
  const pressed = b & ~state.prevButtons;
  const crouchHeld = (b & BUTTON.CROUCH) !== 0;
  const wasGround = state.onGround;
  const def = WEAPONS[state.weapons[state.slot]];

  if (state.slideCooldown > 0) {
    const left = state.slideCooldown - dt;
    state.slideCooldown = left > TIMER_EPS ? left : 0;
  }

  // Everything sprinting needs except the stance: the keys, the ground, free hands.
  const sprintReady =
    (b & BUTTON.SPRINT) !== 0 &&
    (b & BUTTON.FORWARD) !== 0 &&
    (b & (BUTTON.BACK | BUTTON.FIRE | BUTTON.ADS)) === 0 &&
    wasGround &&
    state.fireBuffer <= 0 &&
    state.reloadPhase === RELOAD.NONE &&
    state.equipPhase === EQUIP_PHASE.NONE &&
    !isMeleeSwinging(state);

  // ---- slide: run down the timer, or start one --------------------------
  if (state.sliding) {
    const left = state.slideTimer - dt;
    state.slideTimer = left > TIMER_EPS ? left : 0;
    if (state.slideTimer <= 0) endSlide(state, out);
  } else if ((pressed & BUTTON.CROUCH) !== 0 && sprintReady && !state.crouched && state.slideCooldown <= 0) {
    // "While sprinting" is judged on this tick's sprint conditions, not on last
    // tick's flag, so a slide also works on the first grounded tick after a
    // sprint-jump lands (the flag itself is down while airborne).
    const speed = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
    if (speed >= MOVE.SLIDE_MIN_SPEED) {
      state.sliding = true;
      state.slideTimer = MOVE.SLIDE_TIME;
      state.slideDirX = state.vx / speed;
      state.slideDirZ = state.vz / speed;
      out.slideStart = true;
    }
  }

  // ---- stance -------------------------------------------------------------
  // canStand is asked at most once per tick (0 = unknown, 1 = yes, 2 = no).
  let standRoom = 0;
  if (state.sliding || crouchHeld) {
    state.crouched = true;
  } else if (state.crouched) {
    standRoom = canStand(state, world) ? 1 : 2;
    if (standRoom === 1) state.crouched = false;
  }

  // ---- jump ---------------------------------------------------------------
  let jumped = false;
  let slideJump = false;
  if ((pressed & BUTTON.JUMP) !== 0 && wasGround) {
    if (state.crouched && standRoom === 0) standRoom = canStand(state, world) ? 1 : 2;
    if (!state.crouched || standRoom === 1) {
      jumped = true;
      out.jumped = true;
      if (state.sliding) {
        // A jump out of a slide carries the slide's velocity into the air; the
        // hull follows the crouch key.
        endSlide(state, out);
        state.crouched = crouchHeld;
        slideJump = true;
      }
    }
  }

  // ---- sprint -------------------------------------------------------------
  state.sprinting = sprintReady && !state.crouched && !state.sliding;

  // ---- horizontal velocity ---------------------------------------------------
  if (state.sliding) {
    const speed = MOVE.SLIDE_END_SPEED + (MOVE.SLIDE_SPEED - MOVE.SLIDE_END_SPEED) * (state.slideTimer / MOVE.SLIDE_TIME);
    state.vx = state.slideDirX * speed;
    state.vz = state.slideDirZ * speed;
  } else if (!slideJump) {
    const f = (b & BUTTON.FORWARD ? 1 : 0) - (b & BUTTON.BACK ? 1 : 0);
    const r = (b & BUTTON.RIGHT ? 1 : 0) - (b & BUTTON.LEFT ? 1 : 0);
    const hasInput = f !== 0 || r !== 0;
    let wx = 0;
    let wz = 0;
    let target = 0;
    if (hasInput) {
      // detSinCos, never Math.sin / Math.cos: those differ in the last bit
      // between engines, and the server must reproduce this velocity exactly.
      detSinCos(cmd.yaw, _sc);
      const sy = _sc[0];
      const cy = _sc[1];
      const norm = f !== 0 && r !== 0 ? Math.SQRT1_2 : 1;
      // forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
      wx = (-sy * f + cy * r) * norm;
      wz = (-cy * f - sy * r) * norm;
      target = moveSpeed(def, state.sprinting, state.crouched, state.adsProgress);
      if (f < 0) target *= MOVE.BACK_MULT;
      else if (f === 0) target *= MOVE.STRAFE_MULT;
    }
    if (wasGround) {
      // Straight-line approach to the wish velocity: crisp starts, stops and strafe changes.
      const tx = wx * target;
      const tz = wz * target;
      const ex = tx - state.vx;
      const ez = tz - state.vz;
      const dist = Math.sqrt(ex * ex + ez * ez);
      const reversing = state.vx * tx + state.vz * tz < 0;
      const maxDelta = (hasInput && !reversing ? MOVE.ACCEL_GROUND : MOVE.DECEL_GROUND) * dt;
      if (dist <= maxDelta + TIMER_EPS) {
        state.vx = tx;
        state.vz = tz;
      } else {
        const k = maxDelta / dist;
        state.vx += ex * k;
        state.vz += ez * k;
      }
    } else if (hasInput) {
      // Air control: a weak push along the wish direction that can turn or brake
      // the jump but never adds speed beyond what the player already carries.
      const before = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
      const cap = before > target ? before : target;
      state.vx += wx * MOVE.ACCEL_AIR * dt;
      state.vz += wz * MOVE.ACCEL_AIR * dt;
      const after = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
      if (after > cap) {
        const k = cap / after;
        state.vx *= k;
        state.vz *= k;
      }
    }
  }

  // ---- vertical velocity -----------------------------------------------------
  if (jumped) state.vy = MOVE.JUMP_VELOCITY;
  state.vy -= MOVE.GRAVITY * dt;
  if (state.vy < -MOVE.TERMINAL_VELOCITY) state.vy = -MOVE.TERMINAL_VELOCITY;

  // ---- collision -------------------------------------------------------------
  const fromX = state.x;
  const fromZ = state.z;
  const fallSpeed = state.vy < 0 ? -state.vy : 0;
  // Step-up and the ground snap only act on a walking player.
  const stepUp = wasGround && !jumped ? MOVE.STEP_UP : 0;
  world.moveBox(state.x, state.y, state.z, MOVE.HULL_HALF, hullHeight(state.crouched), state.vx * dt, state.vy * dt, state.vz * dt, stepUp, _move);
  state.x = _move.x;
  state.y = _move.y;
  state.z = _move.z;
  if (_move.hitX) state.vx = 0;
  if (_move.hitZ) state.vz = 0;
  out.stepY = _move.stepped;

  if (_move.onGround) {
    state.vy = 0;
    if (!wasGround) {
      out.landed = true;
      out.landSpeed = fallSpeed;
      out.fallDamage = fallDamage(state.fallPeakY - state.y);
    }
    state.fallPeakY = state.y;
    const solid = world.solids[_move.groundSolid];
    state.groundSurface = solid ? solid.surfaceIndex : 0;
  } else {
    if (_move.hitY) state.vy = 0;
    if (state.y > state.fallPeakY) state.fallPeakY = state.y;
    state.groundSurface = -1;
  }
  state.onGround = _move.onGround;
  // Sprint is a ground state: the tick that leaves the ground (jump, ledge) ends it.
  if (!state.onGround) state.sprinting = false;

  const speedSq = state.vx * state.vx + state.vz * state.vz;
  if (state.sliding && (!state.onGround || speedSq < SLIDE_STOP_SPEED * SLIDE_STOP_SPEED)) endSlide(state, out);

  // ---- footsteps ---------------------------------------------------------------
  if (state.onGround && !state.sliding && speedSq > FOOTSTEP_MIN_SPEED * FOOTSTEP_MIN_SPEED) {
    const mx = state.x - fromX;
    const mz = state.z - fromZ;
    state.stepDist += Math.sqrt(mx * mx + mz * mz);
    const kind = state.sprinting ? STEP_KIND.SPRINT : state.crouched ? STEP_KIND.CROUCH : STEP_KIND.WALK;
    const stride = kind === STEP_KIND.SPRINT ? MOVE.STRIDE_SPRINT : kind === STEP_KIND.CROUCH ? MOVE.STRIDE_CROUCH : MOVE.STRIDE_WALK;
    if (state.stepDist >= stride) {
      state.stepDist -= stride;
      if (state.stepDist >= stride) state.stepDist = 0;
      out.footstep = true;
      out.footstepSurface = state.groundSurface;
      out.footstepKind = kind;
    }
  }

  // ---- crouch blend (eye height, hit zones) ---------------------------------------
  const blend = dt / MOVE.CROUCH_TIME;
  if (state.crouched) {
    if (state.crouchT < 1) state.crouchT = state.crouchT + blend < 1 - TIMER_EPS ? state.crouchT + blend : 1;
  } else if (state.crouchT > 0) {
    state.crouchT = state.crouchT - blend > TIMER_EPS ? state.crouchT - blend : 0;
  }
}

/**
 * Could the player stand up right here (is there head clearance for the
 * standing hull)?
 * @param {PlayerState} state @param {CollisionWorld} world
 * @returns {boolean}
 */
export function canStand(state, world) {
  const h = MOVE.HULL_HALF - CLEARANCE_INSET;
  return !world.overlapBox(state.x - h, state.y + MOVE.HULL_CROUCH, state.z - h, state.x + h, state.y + MOVE.HULL_STAND, state.z + h);
}
