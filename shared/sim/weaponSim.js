// Weapon, equipment and melee state machine.
//
// The exported signatures and the rules are the CONTRACT (docs/CONTRACT.md
// section 5.3); the order of evaluation inside one tick is the order of that
// rule list: timers, weapon switch, melee, equipment, ADS, reload, fire.
// Every timing the viewmodel, audio and HUD animate against comes from the
// weapon definitions in shared/weapons.js. Deterministic, allocation-free and
// independent of the collision world.
//
// Three weapon slots: the two guns of `state.weapons` (0, 1) and the knife
// (KNIFE_SLOT). With the knife out there is no gun (`def` is null): fire is a
// slash (repeated while held), the ADS button a stab, and the ADS, reload and
// fire rules do nothing.

import { BUTTON, RELOAD, EQUIP_PHASE, EQUIP_KIND, MOVE, FIRE_BUFFER, AUTO_RELOAD_WAIT, THROW_WINDUP, THROW_RECOVER, PROJECTILE_RADIUS, KNIFE_SLOT, MELEE_KIND, PERK_BIT } from '../constants.js';
import { MELEE, EQUIPMENT, LETHAL_ID, meleeParams } from '../weapons.js';
import { heldGunDef } from '../playerState.js';
import { computeSpread, shotSeed, throwOrigin, throwVelocity, fireIntervalFor } from '../ballistics.js';
import { getEyePos, hullHeight, leanAmount } from '../pose.js';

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
/**
 * A grenade leaves the hand inside the thrower's own hull (never inside the
 * wall the thrower is leaning on): the throw origin is kept this far from the
 * hull faces.
 */
const THROW_INSET = PROJECTILE_RADIUS + 0.01;
/** A tap (shorter hold) latches the frag in hand; a longer hold aims, and releasing throws. */
const EQUIP_TAP_WINDOW = 0.25;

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
    // Tap LETHAL to ready the frag (latched in hand, pin in); hold to aim;
    // release after a hold to throw. A fresh LETHAL press from the ready
    // latch — or CROUCH (C) pressed while aiming — pulls the pin: the fuse
    // burns while held or latched, and the next release (after a hold) or
    // press from the cooking latch throws the cooked frag.
    const held = (cmd.buttons & BUTTON.LETHAL) !== 0;
    const edge = (pressed & BUTTON.LETHAL) !== 0;
    const wasCooking = state.cookTimer > 0;
    const cooking = wasCooking
      || (held && (pressed & BUTTON.CROUCH) !== 0)
      || (held && edge && state.equipTimer === 0);
    if (held && wasCooking && edge && state.equipTimer === 0) {
      state.equipPhase = EQUIP_PHASE.WINDUP;
      state.equipTimer = 0;
    } else if (held) {
      state.equipTimer += dt;
      if (cooking) {
        state.cookTimer += dt;
        if (state.cookTimer >= EQUIPMENT[LETHAL_ID].fuse - EPS) releaseThrow(state, cmd, out, true);
      }
    } else if (cooking) {
      state.cookTimer += dt;
      if (state.cookTimer >= EQUIPMENT[LETHAL_ID].fuse - EPS) releaseThrow(state, cmd, out, true);
      else if (state.equipTimer < EQUIP_TAP_WINDOW) state.equipTimer = 0;
      else {
        state.equipPhase = EQUIP_PHASE.WINDUP;
        state.equipTimer = 0;
      }
    } else if (state.equipTimer < EQUIP_TAP_WINDOW) {
      state.equipTimer = 0;
    } else {
      state.equipPhase = EQUIP_PHASE.WINDUP;
      state.equipTimer = 0;
    }
  } else if (phase === EQUIP_PHASE.WINDUP) {
    state.equipTimer += dt;
    if (state.equipKind === EQUIP_KIND.LETHAL && state.cookTimer > 0) state.cookTimer += dt;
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
  const slot = /** @type {0|1} */ (state.slot);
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
    // A trigger press never shortens the reload: the post-insert bolt/slide rack runs its full time.
    if (t >= (state.reloadEmpty ? def.reloadEmptyTime : def.reloadTime)) {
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
  const slot = /** @type {0|1} */ (state.slot);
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
  state.fireCooldown += fireIntervalFor(def, state.perks || 0);
  const bloom = state.bloom + def.bloomPerShot;
  state.bloom = bloom < def.bloomMax ? bloom : def.bloomMax;
  state.burstShots += 1;
  state.burstTimer = def.recoil.resetTime;
  state.fireBuffer = 0;
  if (def.cycleTime > 0 && state.ammo[slot] > 0) state.cycleTimer = def.cycleDelay + def.cycleTime;
}

/**
 * Advance one player's weapon state by one tick, AFTER stepMovement of the
 * same tick. Reads cmd.buttons / cmd.slot (0, 1 or KNIFE_SLOT) / cmd.seq /
 * cmd.yaw / cmd.pitch and state.prevButtons; writes every weapon / equipment /
 * melee field of the state (including `aiming`, `fireBuffer`, `meleeKind` and `meleeBuffer`).
 * Fills out.fired + out.shot (with shot.subTick), dryFire, cycleStart,
 * reload*, switch*, adsIn / adsOut (always paired through state.aiming),
 * meleeStart / meleeStrike (the attack is state.meleeKind), equipStart,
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
  // The gun in the hands; null while the knife is out.
  let def = heldGunDef(state);

  // ---- 1. timers ------------------------------------------------------------
  state.fireCooldown = state.fireCooldown - dt > -dt ? state.fireCooldown - dt : -dt;
  if (state.cycleTimer > 0) {
    const before = state.cycleTimer;
    state.cycleTimer = countDown(before, dt);
    if (def !== null && def.cycleTime > 0 && before > def.cycleTime + EPS && state.cycleTimer <= def.cycleTime + EPS) out.cycleStart = true;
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
  if (def !== null && state.bloom > 0 && state.burstTimer <= 0) {
    const bloom = state.bloom - def.bloomDecay * dt;
    state.bloom = bloom > EPS ? bloom : 0;
  }
  // A mantle lowers the weapon like a sprint: it fires again sprintOutTime after the climb.
  // The knife has no sprint-out: like the quick melee, it attacks straight out of a sprint.
  const sprintOutTime = def !== null ? def.sprintOutTime : 0;
  if (state.sprinting || state.mantleTimer > 0) state.sprintOutTimer = sprintOutTime * (state.tacSprinting ? MOVE.TAC_SPRINT_OUT_MULT : 1);
  else if (state.sprintOutTimer > 0) state.sprintOutTimer = countDown(state.sprintOutTimer, dt);
  // A buffered trigger press outlives the two delays that always end in its shot.
  if (state.fireBuffer > 0 && state.sprintOutTimer <= 0 && state.reloadPhase !== RELOAD.SHELL_END) {
    state.fireBuffer = countDown(state.fireBuffer, dt);
  }

  // ---- 2. weapon switch -----------------------------------------------------------
  if (state.nextSlot >= 0) {
    if (state.switchTimer <= 0) {
      // Holster finished: the other weapon comes up.
      state.slot = /** @type {0|1|2} */ (state.nextSlot);
      state.nextSlot = -1;
      def = heldGunDef(state);
      state.switchTimer = def !== null ? def.drawTime : MELEE.drawTime;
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
  // A pin-in ready frag (latched or being aimed, cookTimer 0) can be put back by switching away;
  // once the pin is pulled (cookTimer > 0) the throw is committed and no switch starts.
  const putAwayFrag = state.equipPhase === EQUIP_PHASE.COOK && state.equipKind === EQUIP_KIND.LETHAL && state.cookTimer === 0;
  if (
    state.nextSlot < 0 &&
    cmd.slot !== state.slot &&
    (cmd.slot === 0 || cmd.slot === 1 || cmd.slot === KNIFE_SLOT) &&
    (state.equipPhase === EQUIP_PHASE.NONE || putAwayFrag) &&
    !isMeleeSwinging(state)
  ) {
    if (putAwayFrag) {
      state.equipPhase = EQUIP_PHASE.NONE;
      state.equipKind = EQUIP_KIND.NONE;
      state.equipTimer = 0;
    }
    cancelReload(state, out);
    state.nextSlot = cmd.slot;
    state.switchTimer = def !== null ? def.holsterTime : MELEE.holsterTime;
    out.switchStart = true;
    out.switchTo = cmd.slot;
  }
  // A switch forgets a remembered melee press, and none is remembered while the holster runs (rule 3).
  if (state.nextSlot >= 0) state.meleeBuffer = 0;

  // ---- 3. melee -----------------------------------------------------------------
  // The kind comes from a press: V is the quick melee from any weapon (even
  // during a draw); with the knife up, fire is the slash and ADS the stab.
  // A press made during the cooldown, after the running attack's strike tick,
  // is remembered (meleeBuffer, the latest press wins) and starts on the tick
  // the cooldown ends, as that press would have there; it is consumed on that
  // tick whether or not it can start. Last of all a held FIRE is the slash
  // again (hold-to-repeat), like the trigger of an automatic. V and the stab
  // never repeat. On the tick the cooldown ends: a press on it, then the
  // remembered press, then the held FIRE.
  const knifeUp = def === null && state.switchTimer <= 0;
  let press = -1;
  if ((pressed & BUTTON.MELEE) !== 0) press = MELEE_KIND.QUICK;
  else if (knifeUp) {
    if ((pressed & BUTTON.FIRE) !== 0) press = MELEE_KIND.SLASH;
    else if ((pressed & BUTTON.ADS) !== 0) press = MELEE_KIND.STAB;
  }
  let buffered = -1;
  if (state.meleeBuffer > 0 && state.meleeTimer <= 0) {
    buffered = state.meleeBuffer - 1;
    state.meleeBuffer = 0;
    // The rules a press of that kind would meet now: the slash and the stab need the knife up.
    if (buffered !== MELEE_KIND.QUICK && !knifeUp) buffered = -1;
  }
  const kind = press >= 0 ? press : buffered >= 0 ? buffered : knifeUp && (b & BUTTON.FIRE) !== 0 ? MELEE_KIND.SLASH : -1;
  if (kind >= 0 && state.meleeTimer <= 0 && state.equipPhase === EQUIP_PHASE.NONE && state.nextSlot < 0 && state.mantleTimer <= 0) {
    state.meleeKind = kind;
    state.meleeTimer = meleeParams(kind).cooldown;
    out.meleeStart = true;
    cancelReload(state, out);
  } else {
    // The attack connects strikeDelay after its start: meleeTimer crosses cooldown - strikeDelay.
    const attack = meleeParams(state.meleeKind);
    const strikeAt = attack.cooldown - attack.strikeDelay;
    if (meleeBefore > strikeAt + EPS && state.meleeTimer <= strikeAt + EPS) out.meleeStrike = true;
    // Remembered: a press on a tick after the strike tick (the timer was already past the strike
    // before this tick) while the cooldown still runs. One during the wind-up, on the strike tick
    // or during a holster is dropped.
    if (press >= 0 && state.meleeTimer > 0 && meleeBefore <= strikeAt + EPS && state.nextSlot < 0) state.meleeBuffer = press + 1;
  }

  // ---- 4. equipment ---------------------------------------------------------------
  stepEquipment(state, cmd, pressed, dt, out);

  // ---- 5. ADS -------------------------------------------------------------------
  const busy = handsBusy(state);
  // The knife has no sights: its ADS button is the stab (rule 3).
  const canAim = def !== null;
  const wantAds = canAim && (b & BUTTON.ADS) !== 0 && !busy && !state.sprinting && state.mantleTimer <= 0 && state.reloadPhase === RELOAD.NONE;
  if (wantAds !== state.aiming) {
    if (wantAds) out.adsIn = true;
    else out.adsOut = true;
    state.aiming = wantAds;
  }
  if (def !== null) {
    const adsStep = dt / def.adsTime;
    if (wantAds) {
      if (state.adsProgress < 1) state.adsProgress = state.adsProgress + adsStep < 1 - EPS ? state.adsProgress + adsStep : 1;
    } else if (state.adsProgress > 0) {
      state.adsProgress = state.adsProgress - adsStep > EPS ? state.adsProgress - adsStep : 0;
    }
  }
  // The knife has no magazine and no trigger: rules 6 and 7 are the guns' only.
  if (def === null) return;

  // ---- 6. reload ------------------------------------------------------------------
  const slot = /** @type {0|1} */ (state.slot);
  const firePress = (pressed & BUTTON.FIRE) !== 0;
  const fireHeld = (b & BUTTON.FIRE) !== 0;
  // A trigger pull on an empty, idle weapon clicks (and starts the reload below if it can).
  if (firePress && state.ammo[slot] === 0 && !busy && state.reloadPhase === RELOAD.NONE) out.dryFire = true;
  if (state.reloadPhase !== RELOAD.NONE) {
    // Overclock doubles the reload clock only (advanceReload's phases are in base seconds).
    advanceReload(state, def, (state.perks & PERK_BIT.OVERCLOCK) !== 0 ? dt * 2 : dt, firePress, out);
  } else if (!busy && state.cycleTimer <= 0 && state.ammo[slot] < def.magSize && state.reserve[slot] > 0) {
    const empty = state.ammo[slot] === 0;
    // An empty magazine reloads by itself: at once on a release or a pull, and with the trigger
    // still held once min(fireInterval, AUTO_RELOAD_WAIT) has passed since the last round, on the
    // fire clock (fireCooldown counts the interval down): an automatic on the tick its next round
    // would have fired, a slow gun 0.2 s after its round.
    const effInterval = fireIntervalFor(def, state.perks || 0);
    const heldDone = effInterval > AUTO_RELOAD_WAIT ? effInterval - AUTO_RELOAD_WAIT : 0;
    if ((pressed & BUTTON.RELOAD) !== 0 || (empty && (!fireHeld || firePress || state.fireCooldown <= heldDone + EPS))) {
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
  const def = heldGunDef(state);
  if (def === null) return 0; // the knife fires nothing
  const speed = Math.sqrt(state.vx * state.vx + state.vz * state.vz) / (MOVE.WALK_SPEED * def.mobility);
  const lean = leanAmount(state.lean);
  return computeSpread(def, state.adsProgress, speed, state.onGround, state.crouched, state.bloom, lean < 0 ? -lean : lean);
}

/**
 * True while a melee swing occupies the hands: the first swingTime of the
 * attack's cooldown, each kind (state.meleeKind) with its own.
 * @param {PlayerState} state
 */
export function isMeleeSwinging(state) {
  const attack = meleeParams(state.meleeKind);
  return state.meleeTimer > attack.cooldown - attack.swingTime + EPS;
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
    state.slot !== KNIFE_SLOT &&
    state.ammo[state.slot] > 0
  );
}

/**
 * Progress 0..1 of the reload in progress (0 when not reloading). For a shell
 * reload this is loaded shells / magazine size.
 * @param {PlayerState} state
 */
export function reloadProgress(state) {
  const def = heldGunDef(state);
  if (state.reloadPhase === RELOAD.NONE || def === null) return 0;
  if (state.reloadPhase === RELOAD.MAG) {
    const total = state.reloadEmpty ? def.reloadEmptyTime : def.reloadTime;
    return Math.min(1, state.reloadTimer / total);
  }
  return state.ammo[/** @type {0|1} */ (state.slot)] / def.magSize;
}
