// Player movement step: stance, sprint, stamina, slide, jump, acceleration, gravity,
// collision through CollisionWorld.moveBox, landing / fall damage and
// footsteps. The exported signatures and the rules are the CONTRACT
// (docs/CONTRACT.md section 5.2); constants are MOVE.* in shared/constants.js.
// Deterministic, allocation-free, and independent of stepWeapons running in
// the same tick (the server calls it alone for the idle steps of a stalled
// player).

import { BUTTON, LEAN_BUTTONS, MOVE, RELOAD, EQUIP_PHASE, STEP_KIND, RAY, SOLID, DOWNED_SPEED } from '../constants.js';
import { heldGunDef } from '../playerState.js';
import { moveSpeed, fallDamage, speedScaleFor } from '../ballistics.js';
import { hullHeight, eyeHeight, leanOffset } from '../pose.js';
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
/** The lean's wall clamp (CONTRACT 5.2 rule 14): samples along the path, then halvings. */
const LEAN_SWEEP_STEPS = 8;
const LEAN_SWEEP_BISECT = 6;
const _leanOff = { x: 0, y: 0, z: 0 };

const MANTLE_PROBE_H = MOVE.MANTLE_PROBE_H;
const MANTLE_MIN_AIR = MOVE.MANTLE_MIN_AIR;
/** Stair steps are no ledge: the face probe looks past them (a flight is walked, not climbed). */
const FACE_MASK = RAY.PLAYER | SOLID.STEP;
const TOP_SLACK = MOVE.MANTLE_TOP_SLACK;
const AIR_MARGIN = MOVE.MANTLE_AIR_MARGIN;
const _probe = createMoveResult();

function endSlide(state, out) {
  state.sliding = false;
  state.slideTimer = 0;
  state.slideCooldown = MOVE.SLIDE_COOLDOWN;
  out.slideEnd = true;
}

const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Look for a ledge straight ahead along the cmd yaw and, when there is one the player can climb
 * onto (CONTRACT 5.2 rule 12), start the mantle: the whole path, up and then forward, is checked
 * here, so the per-tick motion needs no collision. Returns whether a mantle started.
 * @param {PlayerState} state @param {number} yaw @param {CollisionWorld} world
 * @param {number} minRise @param {number} maxRise metres above the feet
 */
function tryMantle(state, yaw, world, minRise, maxRise) {
  detSinCos(yaw, _sc);
  const fx = -_sc[0];
  const fz = -_sc[1];
  const h = MOVE.HULL_HALF - CLEARANCE_INSET;
  const x = state.x;
  const y = state.y;
  const z = state.z;
  // 1. A face right in front: the hull, moved MANTLE_PROBE ahead, runs into something above the knees.
  const px = x + fx * MOVE.MANTLE_PROBE;
  const pz = z + fz * MOVE.MANTLE_PROBE;
  if (!world.overlapBox(px - h, y + MANTLE_MIN_AIR, pz - h, px + h, y + maxRise, pz + h, FACE_MASK)) return false;
  // 2. Its top: probe down from just above the highest allowed ledge where the hull will stand.
  const tx = x + fx * MOVE.MANTLE_REACH;
  const tz = z + fz * MOVE.MANTLE_REACH;
  const limit = y + maxRise < MOVE.MANTLE_TOP ? y + maxRise : MOVE.MANTLE_TOP;
  const from = limit + MANTLE_PROBE_H;
  if (from - MANTLE_PROBE_H <= y + minRise) return false;
  // Something reaching above the limit there: too high, or not a ledge at all.
  if (world.overlapBox(tx - h, from, tz - h, tx + h, from + MANTLE_PROBE_H, tz + h)) return false;
  world.moveBox(tx, from, tz, MOVE.HULL_HALF, MANTLE_PROBE_H, 0, y + minRise - from, 0, 0, _probe);
  if (!_probe.onGround) return false;
  const top = _probe.y;
  const rise = top - y;
  if (rise < minRise || rise > maxRise || top > MOVE.MANTLE_TOP + TOP_SLACK) return false;
  // 3. Room: to stand on the ledge, to rise in place to its height, and to move across at it.
  const headTop = top + MOVE.HULL_STAND;
  if (world.overlapBox(tx - h, top + CLEARANCE_INSET, tz - h, tx + h, headTop, tz + h)) return false;
  const head = y + hullHeight(state.crouched);
  if (head < headTop && world.overlapBox(x - h, head, z - h, x + h, headTop, z + h)) return false;
  const minX = x < tx ? x : tx;
  const maxX = x < tx ? tx : x;
  const minZ = z < tz ? z : tz;
  const maxZ = z < tz ? tz : z;
  if (world.overlapBox(minX - h, top + CLEARANCE_INSET, minZ - h, maxX + h, headTop, maxZ + h)) return false;
  state.mantleTotal = MOVE.MANTLE_TIME + MOVE.MANTLE_TIME_PER_M * rise + MOVE.MANTLE_FORWARD_TIME;
  state.mantleTimer = state.mantleTotal;
  state.mantleX0 = x;
  state.mantleY0 = y;
  state.mantleZ0 = z;
  state.mantleX1 = tx;
  state.mantleY1 = top;
  state.mantleZ1 = tz;
  return true;
}

/**
 * Vault over a thin barrier or through a window sill on a double-Space press:
 * probes a face ahead, clearance above the obstacle, and an open landing spot on the far side.
 */
function tryVault(state, yaw, world) {
  if (state.mantleTimer > 0) return false;
  if (state.winded || state.stamina < MOVE.STAMINA_MANTLE - TIMER_EPS) return false;
  detSinCos(yaw, _sc);
  const fx = -_sc[0];
  const fz = -_sc[1];
  const h = MOVE.HULL_HALF - CLEARANCE_INSET;
  const x = state.x;
  const y = state.y;
  const z = state.z;
  const px = x + fx * (MOVE.MANTLE_PROBE + 0.5);
  const pz = z + fz * (MOVE.MANTLE_PROBE + 0.5);
  if (!world.overlapBox(px - h, y - 0.1, pz - h, px + h, y + MOVE.MANTLE_MAX_AIR, pz + h, FACE_MASK)) return false;
  const clearY = y + MOVE.MANTLE_MAX_AIR + 0.1;
  if (world.overlapBox(px - h, clearY, pz - h, px + h, clearY + MOVE.HULL_STAND, pz + h)) return false;
  const tx = x + fx * 1.2;
  const tz = z + fz * 1.2;
  world.moveBox(tx, clearY, tz, MOVE.HULL_HALF, 0.2, 0, -2.5, 0, 0, _probe);
  if (!_probe.onGround) return false;
  const landY = _probe.y;
  if (world.overlapBox(tx - h, landY + CLEARANCE_INSET, tz - h, tx + h, landY + MOVE.HULL_STAND, tz + h)) return false;
  state.mantleTotal = Math.max(0.32, MOVE.MANTLE_TIME + MOVE.MANTLE_FORWARD_TIME * 2.4);
  state.mantleTimer = state.mantleTotal;
  state.mantleX0 = x;
  state.mantleY0 = y;
  state.mantleZ0 = z;
  state.mantleX1 = tx;
  state.mantleY1 = landY;
  state.mantleZ1 = tz;
  return true;
}

/**
 * One tick of a mantle: rise to the ledge, then move onto it; on the last tick stand there,
 * walking on if FORWARD is held.
 * @param {PlayerState} state @param {InputCmd} cmd @param {CollisionWorld} world @param {number} dt @param {SimOut} out
 */
function stepMantle(state, cmd, world, dt, out) {
  const left = state.mantleTimer - dt;
  state.mantleTimer = left > TIMER_EPS ? left : 0;
  // Rise for the first riseTime seconds, then move onto the ledge: sequential, so the hull never
  // cuts the ledge's edge. Both come from PlayerState fields alone (a replay needs nothing else).
  const t = state.mantleTotal - state.mantleTimer;
  const riseTime = state.mantleTotal - MOVE.MANTLE_FORWARD_TIME;
  const up = smooth01(t / riseTime);
  const on = smooth01((t - riseTime) / MOVE.MANTLE_FORWARD_TIME);
  const nx = state.mantleTimer > 0 ? state.mantleX0 + (state.mantleX1 - state.mantleX0) * on : state.mantleX1;
  const ny = state.mantleTimer > 0 ? state.mantleY0 + (state.mantleY1 - state.mantleY0) * up : state.mantleY1;
  const nz = state.mantleTimer > 0 ? state.mantleZ0 + (state.mantleZ1 - state.mantleZ0) * on : state.mantleZ1;
  state.vx = (nx - state.x) / dt;
  state.vy = (ny - state.y) / dt;
  state.vz = (nz - state.z) / dt;
  state.x = nx;
  state.y = ny;
  state.z = nz;
  state.crouched = false;
  state.sprinting = false;
  state.tacSprinting = false;
  state.fallPeakY = ny;
  state.airTime = 0; // a climb is not airtime: the mantle never lands slowed (rule 9)
  out.stepY = 0;
  if (state.mantleTimer > 0) {
    state.onGround = false;
    state.groundSurface = -1;
    return;
  }
  // On the ledge: settle onto it (for the surface underfoot) and walk on.
  world.moveBox(nx, ny, nz, MOVE.HULL_HALF, MOVE.HULL_STAND, 0, -MANTLE_PROBE_H, 0, 0, _move);
  state.y = _move.onGround ? _move.y : ny;
  const solid = world.solids[_move.groundSolid];
  state.groundSurface = _move.onGround && solid ? solid.surfaceIndex : 0;
  state.onGround = true;
  state.vy = 0;
  state.fallPeakY = state.y;
  const dx = state.mantleX1 - state.mantleX0;
  const dz = state.mantleZ1 - state.mantleZ0;
  const len = Math.sqrt(dx * dx + dz * dz);
  const exit = (cmd.buttons & BUTTON.FORWARD) !== 0 && len > 0 ? MOVE.MANTLE_EXIT_SPEED / len : 0;
  state.vx = dx * exit;
  state.vz = dz * exit;
  out.landed = true;
  out.landSpeed = 0;
  out.fallDamage = 0;
}

/**
 * Tactical sprint (CONTRACT 5.2 rule 2): a TAC_SPRINT press on a sprint starts one (it needs
 * STAMINA_TAC_MIN of stamina); it runs TAC_SPRINT_MULT faster while TAC_SPRINT stays held and the
 * player sprints, carries through a jump (FORWARD held), and once it ends only a fresh press starts
 * the next. Its drain is stepMovement's (STAMINA_TAC_DRAIN times the sprint's); the pool ends it in
 * one place, stepStamina, on the spend that takes it to STAMINA_TAC_END (a plain sprint goes on).
 * @param {PlayerState} state @param {number} b cmd buttons @param {number} pressed press edges
 * @param {boolean} wasGround
 */
function stepTacSprint(state, b, pressed, wasGround) {
  const held = (b & BUTTON.TAC_SPRINT) !== 0;
  if (state.tacSprinting) {
    const carried = !wasGround && (b & BUTTON.FORWARD) !== 0;
    state.tacSprinting = held && (state.sprinting || carried);
  } else {
    state.tacSprinting = (pressed & BUTTON.TAC_SPRINT) !== 0 && state.sprinting && state.stamina >= MOVE.STAMINA_TAC_MIN;
  }
}

/**
 * The stamina pool (CONTRACT 5.2 rule 13), run once at the end of every stepMovement path (so the
 * server's idle steps refill it too). A spend (the costs of this tick added up) lowers the pool,
 * clamped at 0, and restarts the STAMINA_DELAY pause; spent to STAMINA_TAC_END a tactical sprint
 * ends (the plain sprint goes on), spent to 0 the player is winded. Otherwise the pause runs down,
 * then the pool refills: in STAMINA_REST_TIME crouched or at most FOOTSTEP_MIN_SPEED (after this
 * tick's move), else in STAMINA_WALK_TIME. Winded ends once STAMINA_RESUME is back.
 * @param {PlayerState} state @param {number} spend @param {number} dt
 */
function stepStamina(state, spend, dt) {
  if (spend > 0) {
    const left = state.stamina - spend;
    state.stamina = left > TIMER_EPS ? left : 0;
    state.staminaDelay = MOVE.STAMINA_DELAY;
    // Within TIMER_EPS: from full the 140th tactical tick lands on STAMINA_TAC_END give or take float residue.
    if (state.stamina <= MOVE.STAMINA_TAC_END + TIMER_EPS) state.tacSprinting = false;
    if (state.stamina <= 0) state.winded = true;
  } else if (state.staminaDelay > 0) {
    const left = state.staminaDelay - dt;
    state.staminaDelay = left > TIMER_EPS ? left : 0;
  } else if (state.stamina < 1) {
    const resting = state.crouched || state.vx * state.vx + state.vz * state.vz <= FOOTSTEP_MIN_SPEED * FOOTSTEP_MIN_SPEED;
    const full = state.stamina + dt / (resting ? MOVE.STAMINA_REST_TIME : MOVE.STAMINA_WALK_TIME);
    state.stamina = full < 1 - TIMER_EPS ? full : 1;
  }
  if (state.winded && state.stamina >= MOVE.STAMINA_RESUME - TIMER_EPS) state.winded = false;
}

/** crouchT moves toward the stance at 1 / CROUCH_TIME per second. */
function blendCrouch(state, dt) {
  const blend = dt / MOVE.CROUCH_TIME;
  if (state.crouched) {
    if (state.crouchT < 1) state.crouchT = state.crouchT + blend < 1 - TIMER_EPS ? state.crouchT + blend : 1;
  } else if (state.crouchT > 0) {
    state.crouchT = state.crouchT - blend > TIMER_EPS ? state.crouchT - blend : 0;
  }
  // The crouch-down latch (9.9 hitbox-sync) lasts exactly as long as the crouch blend runs.
  if (state.crouchT === 0) state.crouchDown = false;
}

/**
 * The lean (CONTRACT 5.2 rule 14), run at every exit of stepMovement after blendCrouch, so the
 * server's idle steps (buttons 0) relax it too. `dir` is the side the gates allow this tick (0: none).
 * Toward a held side (from the centre, or already on it) |lean| grows by dt / LEAN_IN_TIME, snapping
 * to 1; otherwise it shrinks by dt / LEAN_OUT_TIME and stops at exactly 0, never crossing it within a
 * tick (a side switch sits at 0 for one tick).
 * @param {PlayerState} state @param {number} dir -1 left, 0 none, 1 right
 * @param {CollisionWorld} world @param {number} dt
 */
function stepLean(state, dir, world, dt) {
  const lean = state.lean;
  const mag = lean < 0 ? -lean : lean;
  if (dir !== 0 && (lean === 0 || lean > 0 === dir > 0)) {
    const grown = mag + dt / MOVE.LEAN_IN_TIME;
    const m = grown < 1 - TIMER_EPS ? grown : 1;
    state.lean = dir > 0 ? m : -m;
  } else if (lean !== 0) {
    const shrunk = mag - dt / MOVE.LEAN_OUT_TIME;
    state.lean = shrunk > TIMER_EPS ? (lean > 0 ? shrunk : -shrunk) : 0;
  }
  // The wall clamp runs on every tick with a lean, every path included: turning, crouching or
  // walking into a wall shortens it on that very tick.
  if (state.lean !== 0) state.lean = clampLean(state, world, state.lean);
}

/** Is the head box at progress `p` along the lean path clear? Its centre is exactly getEyePos's. */
function headClear(state, world, eyeY, p) {
  leanOffset(_leanOff, state.yaw, p);
  const h = MOVE.LEAN_HEAD_HALF - CLEARANCE_INSET;
  const x = state.x + _leanOff.x;
  const y = eyeY + _leanOff.y;
  const z = state.z + _leanOff.z;
  return !world.overlapBox(x - h, y - h, z - h, x + h, y + h, z + h);
}

/**
 * The wall clamp of a lean (CONTRACT 5.2 rule 14): the largest progress p (same sign as `lean`,
 * |p| <= |lean|) whose head box (a cube of half LEAN_HEAD_HALF, centred on the eye that
 * getEyePos computes for p) was tested clear. A head box swept from the unleaned eye: when the
 * box enclosing both ends is clear the lean stands (open ground costs one overlapBox); else
 * LEAN_SWEEP_STEPS samples spaced in progress, and LEAN_SWEEP_BISECT halvings between the last
 * clear sample and the first blocked one. The stored value is always one that was tested.
 * @param {PlayerState} state @param {CollisionWorld} world @param {number} lean
 * @returns {number}
 */
function clampLean(state, world, lean) {
  const h = MOVE.LEAN_HEAD_HALF - CLEARANCE_INSET;
  const eyeY = state.y + eyeHeight(state.crouchT, state.downed);
  leanOffset(_leanOff, state.yaw, lean);
  const ox = _leanOff.x;
  const oy = _leanOff.y;
  const oz = _leanOff.z;
  const x0 = state.x + (ox < 0 ? ox : 0) - h;
  const x1 = state.x + (ox > 0 ? ox : 0) + h;
  const y0 = eyeY + (oy < 0 ? oy : 0) - h;
  const y1 = eyeY + (oy > 0 ? oy : 0) + h;
  const z0 = state.z + (oz < 0 ? oz : 0) - h;
  const z1 = state.z + (oz > 0 ? oz : 0) + h;
  if (!world.overlapBox(x0, y0, z0, x1, y1, z1)) return lean;
  if (!headClear(state, world, eyeY, 0)) return 0;
  let lo = 0;
  for (let k = 1; k <= LEAN_SWEEP_STEPS; k++) {
    let p = (lean * k) / LEAN_SWEEP_STEPS;
    if (!headClear(state, world, eyeY, p)) {
      for (let i = 0; i < LEAN_SWEEP_BISECT; i++) {
        const mid = (lo + p) / 2;
        if (headClear(state, world, eyeY, mid)) lo = mid;
        else p = mid;
      }
      return lo;
    }
    lo = p;
  }
  return lean;
}

/**
 * Advance one player's movement by one tick. Reads cmd.buttons / cmd.yaw and
 * state.prevButtons (edges); writes position, velocity, onGround, crouched,
 * crouchT, crouchDown (9.9 hitbox-sync), lean, sprinting, tacSprinting, sliding + slide fields, mantle fields,
 * the stamina pool (stamina, staminaDelay, winded), fallPeakY, airTime, stepDist,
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
  // The airtime of the landing the last tick made (rule 9): read on the first grounded tick, then reset.
  const landedFrom = wasGround ? state.airTime : 0;
  if (wasGround) state.airTime = 0;
  // The gun in the hands, null for the knife: moveSpeed then uses MELEE.speedMult.
  const def = heldGunDef(state);

  if (state.slideCooldown > 0) {
    const left = state.slideCooldown - dt;
    state.slideCooldown = left > TIMER_EPS ? left : 0;
  }
  // ---- mantle in progress: it owns the tick ------------------------------------
  if (state.mantleTimer > 0) {
    stepMantle(state, cmd, world, dt, out);
    stepStamina(state, 0, dt);
    blendCrouch(state, dt);
    stepLean(state, 0, world, dt);
    return;
  }
  // Stamina spent this tick (CONTRACT 5.2 rule 13): the costs add up and are taken at the end.
  let spend = 0;

  // The held lean side (rule 14): both keys cancel. Either key still blocks sprint, as ADS does.
  const leanDir = (b & BUTTON.LEAN_RIGHT ? 1 : 0) - (b & BUTTON.LEAN_LEFT ? 1 : 0);

  // Everything sprinting needs except the stance: the keys, the ground, free hands.
  const sprintReady =
    (b & BUTTON.SPRINT) !== 0 &&
    (b & BUTTON.FORWARD) !== 0 &&
    (b & (BUTTON.BACK | BUTTON.FIRE | BUTTON.ADS | LEAN_BUTTONS)) === 0 &&
    wasGround &&
    state.fireBuffer <= 0 &&
    state.reloadPhase === RELOAD.NONE &&
    state.equipPhase === EQUIP_PHASE.NONE &&
    !isMeleeSwinging(state);

  // ---- slide in progress: run down the timer -------------------------------
  const wasSliding = state.sliding;
  if (wasSliding) {
    const left = state.slideTimer - dt;
    state.slideTimer = left > TIMER_EPS ? left : 0;
    if (state.slideTimer <= 0) endSlide(state, out);
  }

  // ---- mantle: JUMP + FORWARD at a ledge, on a press from the ground or held in the air ------
  // Judged before a slide start (the mantle reads nothing a start would change): CROUCH + JUMP at a
  // ledge while sprinting is a mantle and no slide at all (rule 5: no cost, no event, no cooldown).
  const forwardOnly = !state.downed && (b & BUTTON.FORWARD) !== 0 && (b & BUTTON.BACK) === 0;
  if (forwardOnly) {
    const grounded = (pressed & BUTTON.JUMP) !== 0 && wasGround;
    // In the air: near the top of a jump or early in a fall, and only for a ledge above where the
    // jump carries the feet anyway (holding JUMP through a jump that clears the cover keeps it a jump).
    const airborne = !wasGround && (b & BUTTON.JUMP) !== 0 && state.vy < MOVE.MANTLE_AIR_VY && state.vy > -MOVE.MANTLE_CATCH_VY;
    const doubleJump = !wasGround && (pressed & BUTTON.JUMP) !== 0 && state.airTime > 0 && state.airTime < 0.45;
    const stillRising = state.vy > 0 ? (state.vy * state.vy) / (2 * MOVE.GRAVITY) + AIR_MARGIN : 0;
    const airMin = stillRising > MANTLE_MIN_AIR ? stillRising : MANTLE_MIN_AIR;
    if (
      (grounded && tryMantle(state, cmd.yaw, world, MOVE.MANTLE_MIN, MOVE.MANTLE_MAX)) ||
      (airborne && tryMantle(state, cmd.yaw, world, airMin, MOVE.MANTLE_MAX_AIR)) ||
      (doubleJump && tryVault(state, cmd.yaw, world))
    ) {
      if (state.sliding) endSlide(state, out);
      if (grounded) out.jumped = true;
      stepMantle(state, cmd, world, dt, out);
      // A mantle costs STAMINA_MANTLE instead of a jump's cost.
      stepStamina(state, spend + MOVE.STAMINA_MANTLE, dt);
      blendCrouch(state, dt);
      stepLean(state, 0, world, dt);
      return;
    }
  }

  // ---- slide start ---------------------------------------------------------------
  if (!state.downed && !wasSliding && (pressed & BUTTON.CROUCH) !== 0 && sprintReady && !state.crouched && state.slideCooldown <= 0) {
    // "While sprinting" is judged on this tick's sprint conditions, not on last
    // tick's flag, so a slide also works on the first grounded tick after a
    // sprint-jump lands (the flag itself is down while airborne). That landing kept only
    // LAND_SPEED_MULT of the speed (rule 9), so on that tick the minimum takes the same cut.
    const speed = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
    const minSpeed = landedFrom > MOVE.LAND_SLOW_AIRTIME + TIMER_EPS ? MOVE.SLIDE_MIN_SPEED * MOVE.LAND_SPEED_MULT : MOVE.SLIDE_MIN_SPEED;
    if (speed >= minSpeed) {
      state.sliding = true;
      state.slideTimer = MOVE.SLIDE_TIME;
      state.slideDirX = state.vx / speed;
      state.slideDirZ = state.vz / speed;
      out.slideStart = true;
      spend += MOVE.STAMINA_SLIDE;
    }
  }

  // ---- stance -------------------------------------------------------------
  const wasCrouched = state.crouched;
  // canStand is asked at most once per tick (0 = unknown, 1 = yes, 2 = no).
  let standRoom = 0;
  if (state.downed) state.crouched = true;
  else if (state.sliding || crouchHeld) {
    state.crouched = true;
  } else if (state.crouched) {
    standRoom = canStand(state, world) ? 1 : 2;
    if (standRoom === 1) state.crouched = false;
  }
  // Crouch down (9.9 hitbox-sync): a crouch begun from a run — pressed with no move button held,
  // at a ground speed of at least CROUCH_SPEED (a run at the crouch-walk's own speed is still a run;
  // a crouch-walk has a move button held). Latched in crouchDown while crouchT > 0 (blendCrouch
  // clears it): the wire's PFLAG.CROUCH_DOWN tells the drawn head to take the hit sphere's offset
  // at once rather than wait out the crouch-walk's ease.
  if (
    state.crouched && !wasCrouched && wasGround && !state.sliding && !state.downed &&
    (b & (BUTTON.FORWARD | BUTTON.BACK | BUTTON.LEFT | BUTTON.RIGHT)) === 0 &&
    state.vx * state.vx + state.vz * state.vz >= MOVE.CROUCH_SPEED * MOVE.CROUCH_SPEED
  ) state.crouchDown = true;

  // ---- jump ---------------------------------------------------------------
  let jumped = false;
  let slideJump = false;
  if (!state.downed && (pressed & BUTTON.JUMP) !== 0 && wasGround) {
    if (state.crouched && standRoom === 0) standRoom = canStand(state, world) ? 1 : 2;
    if (!state.crouched || standRoom === 1) {
      jumped = true;
      out.jumped = true;
      spend += MOVE.STAMINA_JUMP;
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
  // A winded player walks (rule 13); sprintReady itself stays stamina-free, it also gates slides.
  state.sprinting = !state.downed && sprintReady && !state.winded && !state.crouched && !state.sliding;
  stepTacSprint(state, b, pressed, wasGround);
  // The drain is judged here, before the end of the tick takes the flag down in the air: a tactical
  // sprint (its airborne carry included) STAMINA_TAC_DRAIN times as fast as a sprint.
  if (state.tacSprinting) spend += (dt * MOVE.STAMINA_TAC_DRAIN) / MOVE.STAMINA_SPRINT_TIME;
  else if (state.sprinting) spend += dt / MOVE.STAMINA_SPRINT_TIME;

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
      if (state.tacSprinting && state.sprinting) target *= MOVE.TAC_SPRINT_MULT;
      if (f < 0) target *= MOVE.BACK_MULT;
      else if (f === 0) target *= MOVE.STRAFE_MULT;
      if (leanDir !== 0 && wasGround) target *= MOVE.LEAN_SPEED_MULT;
      target *= speedScaleFor(state.perks || 0, state.downed);
      if (state.downed) target = DOWNED_SPEED;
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
  // Falling (vy < 0 before this tick's gravity) is heavier; the rise, and so the apex, is not.
  state.vy -= MOVE.GRAVITY * (state.vy < 0 ? MOVE.FALL_GRAVITY_MULT : 1) * dt;
  if (state.vy < -MOVE.TERMINAL_VELOCITY) state.vy = -MOVE.TERMINAL_VELOCITY;

  // ---- collision -------------------------------------------------------------
  const fromX = state.x;
  const fromZ = state.z;
  const fallSpeed = state.vy < 0 ? -state.vy : 0;
  // Step-up and the ground snap only act on a walking player.
  const stepUp = wasGround && !jumped ? MOVE.STEP_UP : 0;
  world.moveBox(state.x, state.y, state.z, MOVE.HULL_HALF, hullHeight(state.crouched, state.downed), state.vx * dt, state.vy * dt, state.vz * dt, stepUp, _move);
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
      // Weight: after real airtime the landing bites, once (step-ups and snaps never land).
      if (state.airTime > MOVE.LAND_SLOW_AIRTIME + TIMER_EPS) {
        state.vx *= MOVE.LAND_SPEED_MULT;
        state.vz *= MOVE.LAND_SPEED_MULT;
      }
    }
    state.fallPeakY = state.y;
    const solid = world.solids[_move.groundSolid];
    state.groundSurface = solid ? solid.surfaceIndex : 0;
  } else {
    if (_move.hitY) state.vy = 0;
    if (state.y > state.fallPeakY) state.fallPeakY = state.y;
    state.groundSurface = -1;
    state.airTime += dt;
  }
  state.onGround = _move.onGround;
  // Sprint is a ground state: the tick that leaves the ground (jump, ledge) ends it. A tactical
  // sprint carries through the air (stepTacSprint) and goes on after the landing.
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

  // ---- stamina ------------------------------------------------------------------------
  stepStamina(state, spend, dt);

  // ---- crouch blend (eye height, hit zones) ---------------------------------------
  blendCrouch(state, dt);

  // ---- lean (rule 14): judged after the move; none in the air, in a slide or a sprint ---------
  stepLean(state, state.onGround && !state.sliding && !state.sprinting ? leanDir : 0, world, dt);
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
