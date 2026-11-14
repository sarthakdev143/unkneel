// What the rig reads from the game each frame, in one reused record: the
// predicted PlayerState timers (moved to the instant being drawn with the
// frame's interpolation alpha, so a 60 Hz timer animates smoothly at any
// refresh rate) and the interpolated LocalView.

import { DT, MOVE, RELOAD, EQUIP_PHASE, EQUIP_KIND } from '../../../shared/constants.js';
import { WEAPONS, MELEE, LETHAL_ID } from '../../../shared/weapons.js';
import { heldWeaponId } from '../../../shared/playerState.js';

export const ACT = Object.freeze({ IDLE: 0, HOLSTER: 1, DRAW: 2, RELOAD: 3, CYCLE: 4, MELEE: 5, EQUIP: 6 });

export function createSample() {
  return {
    valid: false,
    weaponId: '',
    /** @type {import('../../../shared/types.js').WeaponDef|null} */
    def: null,
    team: 0,
    // view
    yaw: 0,
    pitch: 0,
    speed: 0,
    ads: 0,
    crouchT: 0,
    onGround: true,
    sprinting: false,
    /** Tactical sprint: the weapon is carried high. */
    tacSprint: false,
    sliding: false,
    // movement extras from the state
    vy: 0,
    forward: 0,
    strafe: 0,
    stepDist: 0,
    slideT: -1,
    sprintOut: 0,
    // weapon
    ammo: 0,
    reserve: 0,
    act: ACT.IDLE,
    /** 0..1 through the holster / draw. */
    switchU: 0,
    reloadPhase: RELOAD.NONE,
    /** Seconds into the current reload phase. */
    reloadT: 0,
    reloadEmpty: false,
    reloadInserted: false,
    /** Seconds since the shot that started a manual cycle (bolt / pump), -1 when none is running. */
    cycleT: -1,
    /** Seconds into the knife swing, -1 when not swinging. */
    meleeT: -1,
    equipPhase: EQUIP_PHASE.NONE,
    /** Seconds into the current equipment phase. */
    equipT: 0,
    cookT: 0,
    equipId: LETHAL_ID,
  };
}

/** A timer that counts up, as of the drawn instant. */
function up(timer, back) {
  const t = timer - back;
  return t > 0 ? t : 0;
}
/** A timer that counts down to 0, as of the drawn instant. */
function down(timer, back) {
  return timer > 0 ? timer + back : 0;
}

/**
 * @param {ReturnType<typeof createSample>} S
 * @param {import('../../../shared/types.js').PlayerState|null} st predicted state (latest tick)
 * @param {import('../../../shared/types.js').LocalView} view
 * @param {number} alpha position inside the current fixed step (FrameInfo.alpha)
 */
export function sampleState(S, st, view, alpha) {
  const id = view.weaponId;
  // Only a gun has a rig: with the knife in the hands ('knife' has no WeaponDef) nothing is drawn.
  const def = WEAPONS[id];
  S.valid = !!def;
  if (!def) return S;
  S.weaponId = id;
  S.def = def;
  S.yaw = view.yaw;
  S.pitch = view.pitch;
  S.speed = view.speed;
  S.ads = view.adsProgress;
  S.crouchT = view.crouchT;
  S.onGround = view.onGround;
  S.sprinting = view.sprinting;
  S.sliding = view.sliding;
  if (!st || !st.alive || heldWeaponId(st) !== id) {
    // No predicted state for this weapon (spectating a view, or a frame of disagreement): a plain idle hold.
    S.team = st ? st.team : 0;
    S.vy = 0;
    S.forward = 0;
    S.strafe = 0;
    S.slideT = -1;
    S.tacSprint = false;
    S.sprintOut = 0;
    S.ammo = def.magSize;
    S.reserve = def.reserve;
    S.act = ACT.IDLE;
    S.reloadPhase = RELOAD.NONE;
    S.cycleT = -1;
    S.meleeT = -1;
    S.equipPhase = EQUIP_PHASE.NONE;
    return S;
  }
  const back = (1 - Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1))) * DT;
  S.team = st.team;
  S.vy = st.onGround ? 0 : st.vy;
  // Velocity in the view's frame: forward (-Z at yaw 0) and to the right.
  const sin = Math.sin(st.yaw);
  const cos = Math.cos(st.yaw);
  S.forward = -st.vx * sin - st.vz * cos;
  S.strafe = st.vx * cos - st.vz * sin;
  S.stepDist = st.stepDist;
  S.slideT = st.sliding ? up(MOVE.SLIDE_TIME - st.slideTimer, back) : -1;
  // A mantle holds the weapon down like a sprint (the sim blocks fire and ADS) and it comes up
  // with the same sprint-out clock once the player is on the ledge.
  const climbing = st.mantleTimer > 0;
  if (climbing) S.sprinting = true;
  S.tacSprint = st.tacSprinting && !climbing;
  S.sprintOut = st.sprinting || climbing ? 1 : def.sprintOutTime > 0 ? Math.min(1, down(st.sprintOutTimer, back) / def.sprintOutTime) : 0;
  S.ammo = st.ammo[st.slot];
  S.reserve = st.reserve[st.slot];
  S.reloadPhase = st.reloadPhase;
  S.reloadT = up(st.reloadTimer, back);
  S.reloadEmpty = st.reloadEmpty;
  S.reloadInserted = st.reloadInserted;
  const cycle = down(st.cycleTimer, back);
  S.cycleT = cycle > 0 && def.cycleTime > 0 ? def.cycleDelay + def.cycleTime - cycle : -1;
  const melee = down(st.meleeTimer, back);
  const meleeT = MELEE.cooldown - melee;
  S.meleeT = melee > 0 && meleeT < MELEE.swingTime ? Math.max(0, meleeT) : -1;
  S.equipPhase = st.equipPhase;
  S.equipT = up(st.equipTimer, back);
  S.cookT = up(st.cookTimer, back);
  S.equipId = st.equipKind === EQUIP_KIND.TACTICAL ? st.tactical : LETHAL_ID;
  const sw = down(st.switchTimer, back);
  if (S.meleeT >= 0) S.act = ACT.MELEE;
  else if (st.equipPhase !== EQUIP_PHASE.NONE) S.act = ACT.EQUIP;
  else if (sw > 0 && st.nextSlot >= 0) {
    S.act = ACT.HOLSTER;
    S.switchU = Math.max(0, Math.min(1, 1 - sw / def.holsterTime));
  } else if (sw > 0) {
    S.act = ACT.DRAW;
    S.switchU = Math.max(0, Math.min(1, 1 - sw / def.drawTime));
  } else if (st.reloadPhase !== RELOAD.NONE) S.act = ACT.RELOAD;
  else if (S.cycleT >= 0) S.act = ACT.CYCLE;
  else S.act = ACT.IDLE;
  return S;
}
