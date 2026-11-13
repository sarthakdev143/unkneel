// Weapon, equipment and melee state machine.
//
// The exported signatures and the rules are the CONTRACT (docs/CONTRACT.md
// section 5.3); the order of evaluation inside one tick is the order of that
// rule list: timers, weapon switch, melee, equipment, ADS, reload, fire.
// Every timing the viewmodel, audio and HUD animate against comes from the
// weapon definitions in shared/weapons.js. Deterministic, allocation-free and
// independent of the collision world.

import { BUTTON, RELOAD, EQUIP_PHASE, EQUIP_KIND, MOVE, FIRE_BUFFER, THROW_WINDUP, THROW_RECOVER, PROJECTILE_RADIUS } from '../constants.js';
import { WEAPONS, MELEE, EQUIPMENT, LETHAL_ID } from '../weapons.js';
import { computeSpread, shotSeed, throwOrigin, throwVelocity } from '../ballistics.js';
import { getEyePos, hullHeight } from '../pose.js';

/** @typedef {import('../types.js').PlayerState} PlayerState */
/** @typedef {import('../types.js').InputCmd} InputCmd */
/** @typedef {import('../types.js').SimOut} SimOut */
/** @typedef {import('../types.js').WeaponDef} WeaponDef */
/** @typedef {import('../types.js').EquipmentDef} EquipmentDef */

/**
 * Timer tolerance. Count-down timers snap to 0 below it and count-up timers
 * reach their mark within it, so a 0.3 s holster is exactly 18 ticks instead
 * of 18 or 19 depending on float residue.
 */
const EPS = 1e-9;
/** meleeTimer value at which the knife connects. */
const MELEE_STRIKE_AT = MELEE.cooldown - MELEE.strikeDelay;
/**
 * A grenade leaves the hand inside the thrower's own hull (never inside the
 * wall the thrower is leaning on): the throw origin is kept this far from the
 * hull faces.
 */
const THROW_INSET = PROJECTILE_RADIUS + 0.01;

const _eye = { x: 0, y: 0, z: 0 };
const _vec = { x: 0, y: 0, z: 0 };

/** Count a timer down, never below 0. */
function countDown(t, dt) {
  const left = t - dt;
  return left > EPS ? left : 0;
}

function endReload(state) {
  state.reloadPhase = RELOAD.NONE;
  state.reloadTimer = 0;
  state.reloadInserted = false;
}

/** Abort a reload in progress (switch, melee, equipment). Nothing already inserted is lost. */
function cancelReload(state, out) {
  if (state.reloadPhase === RELOAD.NONE) return;
  endReload(state);
  out.reloadCancel = true;
}

/** Hands on a ledge (a mantle) are busy too: no reload, throw or shot starts mid-climb. */
function handsBusy(state) {
  return state.switchTimer > 0 || state.equipPhase !== EQUIP_PHASE.NONE || isMeleeSwinging(state) || state.mantleTimer > 0;
}

/**
 * Release the grenade in the hand: fills out.throwAction, spends one, starts
 * the recovery.
 * @param {PlayerState} state @param {InputCmd} cmd @param {SimOut} out
 * @param {boolean} inHand true: the fuse ran out while cooking (it goes off at the eye)
 */
function releaseThrow(state, cmd, out, inHand) {
  const lethal = state.equipKind === EQUIP_KIND.LETHAL;
  /** @type {EquipmentDef} */
  const eq = EQUIPMENT[lethal ? LETHAL_ID : state.tactical];
  const action = out.throwAction;
  getEyePos(_eye, state);
  action.kind = eq.id;
  if (inHand) {
    action.ox = _eye.x;
    action.oy = _eye.y;
    action.oz = _eye.z;
    action.vx = 0;
    action.vy = 0;
    action.vz = 0;
    action.fuse = 0;
  } else {
    throwOrigin(_vec, _eye.x, _eye.y, _eye.z, cmd.yaw);
    const reach = MOVE.HULL_HALF - THROW_INSET;
    const top = state.y + hullHeight(state.crouched) - THROW_INSET;
    action.ox = _vec.x < state.x - reach ? state.x - reach : _vec.x > state.x + reach ? state.x + reach : _vec.x;
    action.oy = _vec.y > top ? top : _vec.y;
    action.oz = _vec.z < state.z - reach ? state.z - reach : _vec.z > state.z + reach ? state.z + reach : _vec.z;
    throwVelocity(_vec, cmd.yaw, cmd.pitch, eq, state.vx, state.vz);
    action.vx = _vec.x;
    action.vy = _vec.y;
    action.vz = _vec.z;
    const left = lethal ? eq.fuse - state.cookTimer : eq.fuse;
    action.fuse = left > 0 ? left : 0;
  }
  if (lethal) state.lethalCount -= 1;
  else state.tacticalCount -= 1;
  out.thrown = true;
  state.equipPhase = EQUIP_PHASE.RECOVER;
  state.equipTimer = 0;
}

/**
 * Rule 4: cook / wind up / throw / recover.
 * @param {PlayerState} state @param {InputCmd} cmd @param {number} pressed press edges
 * @param {number} dt @param {SimOut} out
 */
function stepEquipment(state, cmd, pressed, dt, out) {
  const phase = state.equipPhase;
  if (phase === EQUIP_PHASE.NONE) {
    if (handsBusy(state)) return;
    if ((pressed & BUTTON.LETHAL) !== 0 && state.lethalCount > 0) {
      state.equipPhase = EQUIP_PHASE.COOK;
      state.equipKind = EQUIP_KIND.LETHAL;
      state.equipTimer = 0;
      state.cookTimer = 0;
      out.equipStart = EQUIP_KIND.LETHAL;
      cancelReload(state, out);
    } else if ((pressed & BUTTON.TACTICAL) !== 0 && state.tacticalCount > 0) {
      state.equipPhase = EQUIP_PHASE.WINDUP;
      state.equipKind = EQUIP_KIND.TACTICAL;
      state.equipTimer = 0;
      out.equipStart = EQUIP_KIND.TACTICAL;
      cancelReload(state, out);
    }
  } else if (phase === EQUIP_PHASE.COOK) {
    state.cookTimer += dt;
    if (state.cookTimer >= EQUIPMENT[LETHAL_ID].fuse - EPS) {
      releaseThrow(state, cmd, out, true);
    } else if ((cmd.buttons & BUTTON.LETHAL) === 0) {
      state.equipPhase = EQUIP_PHASE.WINDUP;
      state.equipTimer = 0;
    }
  } else if (phase === EQUIP_PHASE.WINDUP) {
    state.equipTimer += dt;
    if (state.equipKind === EQUIP_KIND.LETHAL) state.cookTimer += dt;
    if (state.equipTimer >= THROW_WINDUP - EPS) releaseThrow(state, cmd, out, false);
  } else {
    state.equipTimer += dt;
    if (state.equipTimer >= THROW_RECOVER - EPS) {
      state.equipPhase = EQUIP_PHASE.NONE;
      state.equipKind = EQUIP_KIND.NONE;
      state.equipTimer = 0;
      state.cookTimer = 0;
    }
  }
}

/**
 * Rule 6, a reload already in progress: advance its phase.
 * @param {PlayerState} state @param {WeaponDef} def @param {number} dt
 * @param {boolean} firePress FIRE press edge this tick
 * @param {SimOut} out
 */
function advanceReload(state, def, dt, firePress, out) {
  const slot = state.slot;
  state.reloadTimer += dt;
  const t = state.reloadTimer + EPS;
  const phase = state.reloadPhase;
  if (phase === RELOAD.MAG) {
    if (!state.reloadInserted && t >= (state.reloadEmpty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt)) {
      const need = def.magSize - state.ammo[slot];
      const moved = need < state.reserve[slot] ? need : state.reserve[slot];
      state.ammo[slot] += moved;
      state.reserve[slot] -= moved;
      state.reloadInserted = true;
      out.reloadInsert = true;
    }
    // Once the rounds are in, a trigger press skips the rest of the animation.
    if (t >= (state.reloadEmpty ? def.reloadEmptyTime : def.reloadTime) || (firePress && state.reloadInserted)) {
      endReload(state);
      out.reloadEnd = true;
    }
  } else if (phase === RELOAD.SHELL_END) {
    if (t >= (state.reloadEmpty ? def.reloadEndEmptyTime : def.reloadEndTime)) {
      endReload(state);
      out.reloadEnd = true;
    }
  } else {
    if (phase === RELOAD.SHELL_LOOP && !state.reloadInserted && t >= def.shellAmmoAt && state.reserve[slot] > 0) {
      state.ammo[slot] += 1;
      state.reserve[slot] -= 1;
      state.reloadInserted = true;
      out.reloadInsert = true;
    }
    if (firePress && state.ammo[slot] > 0) {
      // Interrupted to shoot: close the action; the buffered press fires when it is done.
      state.reloadPhase = RELOAD.SHELL_END;
      state.reloadTimer = 0;
      out.reloadCancel = true;
    } else if (t >= (phase === RELOAD.SHELL_START ? def.reloadStartTime : def.shellTime)) {
      const more = phase === RELOAD.SHELL_START || (state.ammo[slot] < def.magSize && state.reserve[slot] > 0);
      state.reloadPhase = more ? RELOAD.SHELL_LOOP : RELOAD.SHELL_END;
      state.reloadTimer = 0;
      state.reloadInserted = false;
    }
  }
}

/**
 * Rule 7, the shot itself.
 * @param {PlayerState} state @param {InputCmd} cmd @param {WeaponDef} def
 * @param {number} dt @param {SimOut} out
 */
function fireShot(state, cmd, def, dt, out) {
  const slot = state.slot;
  const shot = out.shot;
  getEyePos(_eye, state);
  shot.weapon = def.id;
  shot.weaponIndex = def.index;
  shot.seq = cmd.seq;
  shot.seed = shotSeed(state.id, cmd.seq);
  shot.ox = _eye.x;
  shot.oy = _eye.y;
  shot.oz = _eye.z;
  shot.yaw = cmd.yaw;
  shot.pitch = cmd.pitch;
  shot.spread = currentSpread(state);
  shot.pellets = def.pellets;
  shot.burstIndex = state.burstShots;
  // How long the weapon had been ready when this tick fired it (0 .. dt).
  const ready = -state.fireCooldown;
  shot.subTick = ready > 0 ? (ready < dt ? ready : dt) : 0;
  out.fired = true;

  state.ammo[slot] -= 1;
  // Adding to the (slightly negative) cooldown instead of resetting it carries
  // the fraction of a tick over, so the average rate is exactly the rpm.
  state.fireCooldown += def.fireInterval;
  const bloom = state.bloom + def.bloomPerShot;
  state.bloom = bloom < def.bloomMax ? bloom : def.bloomMax;
  state.burstShots += 1;
  state.burstTimer = def.recoil.resetTime;
  state.fireBuffer = 0;
  if (def.cycleTime > 0 && state.ammo[slot] > 0) state.cycleTimer = def.cycleDelay + def.cycleTime;
}

/**
 * Advance one player's weapon state by one tick, AFTER stepMovement of the
 * same tick. Reads cmd.buttons / cmd.slot / cmd.seq / cmd.yaw / cmd.pitch and
 * state.prevButtons; writes every weapon / equipment / melee field of the
 * state (including `aiming` and `fireBuffer`). Fills out.fired + out.shot
 * (with shot.subTick), dryFire, cycleStart, reload*, switch*, adsIn / adsOut
 * (always paired through state.aiming), meleeStart / meleeStrike, equipStart,
 * thrown + throwAction.
 * Deterministic; never allocates; needs no world access.
 * @param {PlayerState} state
 * @param {InputCmd} cmd
 * @param {number} dt seconds (always DT)
 * @param {SimOut} out
 */
export function stepWeapons(state, cmd, dt, out) {
  const b = cmd.buttons;
  const pressed = b & ~state.prevButtons;
  let def = WEAPONS[state.weapons[state.slot]];

  // ---- 1. timers ------------------------------------------------------------
  state.fireCooldown = state.fireCooldown - dt > -dt ? state.fireCooldown - dt : -dt;
  if (state.cycleTimer > 0) {
    const before = state.cycleTimer;
    state.cycleTimer = countDown(before, dt);
    if (def.cycleTime > 0 && before > def.cycleTime + EPS && state.cycleTimer <= def.cycleTime + EPS) out.cycleStart = true;
  }
  if (state.burstTimer > 0) {
    state.burstTimer = countDown(state.burstTimer, dt);
    if (state.burstTimer <= 0) state.burstShots = 0;
  }
  const meleeBefore = state.meleeTimer;
  if (meleeBefore > 0) state.meleeTimer = countDown(meleeBefore, dt);
  const switchBefore = state.switchTimer;
  if (switchBefore > 0) state.switchTimer = countDown(switchBefore, dt);
  // Bloom is the spread of SUSTAINED fire: it holds while the burst is alive
  // (burstTimer) and bleeds off once the trigger has rested for resetTime.
  // Decaying it between the shots of a burst would erase it before the next
  // round on every weapon in the catalogue (decay per interval > bloomPerShot).
  if (state.bloom > 0 && state.burstTimer <= 0) {
    const bloom = state.bloom - def.bloomDecay * dt;
    state.bloom = bloom > EPS ? bloom : 0;
  }
  // A mantle lowers the weapon like a sprint: it fires again sprintOutTime after the climb.
  if (state.sprinting || state.mantleTimer > 0) state.sprintOutTimer = def.sprintOutTime * (state.tacSprinting ? MOVE.TAC_SPRINT_OUT_MULT : 1);
  else if (state.sprintOutTimer > 0) state.sprintOutTimer = countDown(state.sprintOutTimer, dt);
  // A buffered trigger press outlives the two delays that always end in its shot.
  if (state.fireBuffer > 0 && state.sprintOutTimer <= 0 && state.reloadPhase !== RELOAD.SHELL_END) {
    state.fireBuffer = countDown(state.fireBuffer, dt);
  }

  // ---- 2. weapon switch -----------------------------------------------------------
  if (state.nextSlot >= 0) {
    if (state.switchTimer <= 0) {
      // Holster finished: the other weapon comes up.
      state.slot = state.nextSlot;
      state.nextSlot = -1;
      def = WEAPONS[state.weapons[state.slot]];
      state.switchTimer = def.drawTime;
      state.fireCooldown = 0;
      state.cycleTimer = 0;
      state.bloom = 0;
      state.burstShots = 0;
      state.adsProgress = 0;
      state.fireBuffer = 0;
    }
  } else if (switchBefore > 0 && state.switchTimer <= 0) {
    out.switchEnd = true;
  }
  if (
    state.nextSlot < 0 &&
    cmd.slot !== state.slot &&
    (cmd.slot === 0 || cmd.slot === 1) &&
    state.equipPhase === EQUIP_PHASE.NONE &&
    !isMeleeSwinging(state)
  ) {
    cancelReload(state, out);
    state.nextSlot = cmd.slot;
    state.switchTimer = def.holsterTime;
    out.switchStart = true;
    out.switchTo = cmd.slot;
  }

  // ---- 3. melee -----------------------------------------------------------------
  if ((pressed & BUTTON.MELEE) !== 0 && state.meleeTimer <= 0 && state.equipPhase === EQUIP_PHASE.NONE && state.nextSlot < 0 && state.mantleTimer <= 0) {
    state.meleeTimer = MELEE.cooldown;
    out.meleeStart = true;
    cancelReload(state, out);
  } else if (meleeBefore > MELEE_STRIKE_AT + EPS && state.meleeTimer <= MELEE_STRIKE_AT + EPS) {
    out.meleeStrike = true;
  }

  // ---- 4. equipment ---------------------------------------------------------------
  stepEquipment(state, cmd, pressed, dt, out);

  // ---- 5. ADS -------------------------------------------------------------------
  const busy = handsBusy(state);
  const wantAds = (b & BUTTON.ADS) !== 0 && !busy && !state.sprinting && state.mantleTimer <= 0 && state.reloadPhase === RELOAD.NONE;
  if (wantAds !== state.aiming) {
    if (wantAds) out.adsIn = true;
    else out.adsOut = true;
    state.aiming = wantAds;
  }
  const adsStep = dt / def.adsTime;
  if (wantAds) {
    if (state.adsProgress < 1) state.adsProgress = state.adsProgress + adsStep < 1 - EPS ? state.adsProgress + adsStep : 1;
  } else if (state.adsProgress > 0) {
    state.adsProgress = state.adsProgress - adsStep > EPS ? state.adsProgress - adsStep : 0;
  }

  // ---- 6. reload ------------------------------------------------------------------
  const slot = state.slot;
  const firePress = (pressed & BUTTON.FIRE) !== 0;
  const fireHeld = (b & BUTTON.FIRE) !== 0;
  // A trigger pull on an empty, idle weapon clicks (and starts the reload below if it can).
  if (firePress && state.ammo[slot] === 0 && !busy && state.reloadPhase === RELOAD.NONE) out.dryFire = true;
  if (state.reloadPhase !== RELOAD.NONE) {
    advanceReload(state, def, dt, firePress, out);
  } else if (!busy && state.cycleTimer <= 0 && state.ammo[slot] < def.magSize && state.reserve[slot] > 0) {
    const empty = state.ammo[slot] === 0;
    if ((pressed & BUTTON.RELOAD) !== 0 || (empty && (!fireHeld || firePress))) {
      state.reloadEmpty = empty;
      state.reloadTimer = 0;
      state.reloadInserted = false;
      state.reloadPhase = def.reloadType === 'shell' ? RELOAD.SHELL_START : RELOAD.MAG;
      out.reloadStart = true;
    }
  }

  // ---- 7. fire ------------------------------------------------------------------
  if (firePress || state.fireBuffer > 0 || (fireHeld && def.fireMode === 'auto')) {
    if (
      state.ammo[slot] > 0 &&
      !busy &&
      state.reloadPhase === RELOAD.NONE &&
      !state.sprinting &&
      state.sprintOutTimer <= 0 &&
      state.fireCooldown <= EPS &&
      state.cycleTimer <= 0
    ) {
      fireShot(state, cmd, def, dt, out);
    } else if (firePress && state.ammo[slot] > 0) {
      // Not possible yet (an empty magazine is the one case that is not buffered).
      state.fireBuffer = FIRE_BUFFER;
    }
  }
}

/**
 * Spread half-angle (radians) a shot fired right now would use. The HUD
 * crosshair and bots read this.
 * @param {PlayerState} state
 * @returns {number}
 */
export function currentSpread(state) {
  const def = WEAPONS[state.weapons[state.slot]];
  const speed = Math.sqrt(state.vx * state.vx + state.vz * state.vz) / (MOVE.WALK_SPEED * def.mobility);
  return computeSpread(def, state.adsProgress, speed, state.onGround, state.crouched, state.bloom);
}

/** True while the knife swing occupies the hands. @param {PlayerState} state */
export function isMeleeSwinging(state) {
  return state.meleeTimer > MELEE.cooldown - MELEE.swingTime;
}

/**
 * True when a trigger pull this tick would fire a round (weapon up, loaded,
 * not reloading / sprinting / throwing / swinging, cooldowns elapsed).
 * @param {PlayerState} state
 */
export function canFire(state) {
  return (
    state.alive &&
    state.switchTimer <= 0 &&
    state.reloadPhase === RELOAD.NONE &&
    state.equipPhase === EQUIP_PHASE.NONE &&
    !isMeleeSwinging(state) &&
    !state.sprinting &&
    state.sprintOutTimer <= 0 &&
    state.fireCooldown <= 0 &&
    state.cycleTimer <= 0 &&
    state.ammo[state.slot] > 0
  );
}

/**
 * Progress 0..1 of the reload in progress (0 when not reloading). For a shell
 * reload this is loaded shells / magazine size.
 * @param {PlayerState} state
 */
export function reloadProgress(state) {
  if (state.reloadPhase === RELOAD.NONE) return 0;
  const def = WEAPONS[state.weapons[state.slot]];
  if (state.reloadPhase === RELOAD.MAG) {
    const total = state.reloadEmpty ? def.reloadEmptyTime : def.reloadTime;
    return Math.min(1, state.reloadTimer / total);
  }
  return state.ammo[state.slot] / def.magSize;
}
