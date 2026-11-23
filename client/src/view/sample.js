// What the rig reads from the game each frame, in one reused record: the
// predicted PlayerState timers (moved to the instant being drawn with the
// frame's interpolation alpha, so a 60 Hz timer animates smoothly at any
// refresh rate) and the interpolated LocalView.

import { DT, MOVE, RELOAD, EQUIP_PHASE, EQUIP_KIND, MELEE_KIND } from '../../../shared/constants.js';
import { WEAPONS, MELEE, LETHAL_ID, meleeParams } from '../../../shared/weapons.js';
import { heldWeaponId } from '../../../shared/playerState.js';

export const ACT = Object.freeze({ IDLE: 0, HOLSTER: 1, DRAW: 2, RELOAD: 3, CYCLE: 4, MELEE: 5, EQUIP: 6 });

export function createSample() {
  return {
    valid: false,
    /** What is in the hands: a WeaponId, or 'knife' (weapon 3). */
    weaponId: '',
    /** The knife is in the hands (weapon 3): `def` is null and the rig draws the knife and no gun. */
    knife: false,
    /** The gun in the hands; null with the knife. @type {import('../../../shared/types.js').WeaponDef|null} */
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
    /** LocalView.lean: the interpolated lean blend, −1 left .. 1 right (peek & fire). */
    lean: 0,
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
    /** Seconds into the knife swing, -1 when not swinging (as drawn: a hit-stop holds it back, index.js). */
    meleeT: -1,
    /** MELEE_KIND.* of the running (or last) swing: quick, slash or stab. */
    meleeKind: MELEE_KIND.QUICK,
    /** View only (index.js): seconds into the finisher of a knife kill, -1 when none is playing. */
    finT: -1,
    /** View only (index.js): 0..1 strength of that finisher (it fades out when the next swing cuts it short). */
    finAmp: 1,
    /** View only (index.js): the side of the running (or last) slash, 0 the forehand, 1 the backhand (game.getKnifeSide). */
    side: 0,
    /** View only (actions.js createKnifeRest): seconds since a forehand ended while the knife waits in its finish or goes home, -1 when not. */
    restT: -1,
    /** View only (knifeArc.js createArcRest, the New knife): seconds since the last attack ended while its tail plays (and a forehand's way home), -1 when not. */
    arcRestT: -1,
    /** View only: the kind and the side of that attack. */
    arcRestKind: MELEE_KIND.SLASH,
    arcRestSide: 0,
    /** View only (index.js chooseKnife): the Old knife's code when this frame draws it (Training's K, or the fallback while the New knife is not in), else null. */
    oldKnife: null,
    /** View only (index.js chooseKnife): the slash style this frame draws: 'new', or a Training style ('A', 'B', 'C'). */
    slashStyle: 'new',
    /** View only (index.js): a slash style's forehand begun near the last one's finish starts from it (latched for the swing and its tail). */
    fromFinish: false,
    /** View only (index.js): how far the knife is turned in the fist about its own X (radians; a reverse grip's: Training's B Reverse), 0 the forward grip. */
    gripTurn: 0,
    /** View only (knifeArc.js latchStab): a turned style's knife as it really was when its stab began, {p, q} camera space; null: its hold. */
    stabFrom: null,
    /**
     * View only (index.js): a count of the rig's frames. A dropped magazine or speed loader latches
     * where it was let go on one frame and keeps it only while the next frame follows straight on.
     */
    frame: 0,
    /** View only (index.js): the quiver of a hit-stop, -1..1 (0: none). */
    bite: 0,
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
  // A gun (its WeaponDef), or the knife, which has no WeaponDef and its own choreography.
  const def = WEAPONS[id] || null;
  const knife = id === MELEE.id;
  S.valid = !!def || knife;
  if (!S.valid) return S;
  S.weaponId = id;
  S.def = def;
  S.knife = knife;
  S.yaw = view.yaw;
  S.pitch = view.pitch;
  S.speed = view.speed;
  S.ads = view.adsProgress;
  S.crouchT = view.crouchT;
  S.onGround = view.onGround;
  S.sprinting = view.sprinting;
  S.sliding = view.sliding;
  S.lean = view.lean || 0;
  if (!st || !st.alive || heldWeaponId(st) !== id) {
    // No predicted state for this weapon (spectating a view, or a frame of disagreement): a plain idle hold.
    S.team = st ? st.team : 0;
    S.vy = 0;
    S.forward = 0;
    S.strafe = 0;
    S.slideT = -1;
    S.tacSprint = false;
    S.sprintOut = 0;
    S.ammo = def ? def.magSize : 0;
    S.reserve = def ? def.reserve : 0;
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
  // The knife has no sprint-out (it attacks straight out of a sprint), no magazine and no cycle.
  const sprintOutTime = def ? def.sprintOutTime : 0;
  S.sprintOut = st.sprinting || climbing ? 1 : sprintOutTime > 0 ? Math.min(1, down(st.sprintOutTimer, back) / sprintOutTime) : 0;
  S.ammo = def ? st.ammo[st.slot] : 0;
  S.reserve = def ? st.reserve[st.slot] : 0;
  S.reloadPhase = st.reloadPhase;
  S.reloadT = up(st.reloadTimer, back);
  S.reloadEmpty = st.reloadEmpty;
  S.reloadInserted = st.reloadInserted;
  const cycle = down(st.cycleTimer, back);
  S.cycleT = def && cycle > 0 && def.cycleTime > 0 ? def.cycleDelay + def.cycleTime - cycle : -1;
  // Each attack on its own clock: the timer starts at its cooldown and the swing is its first swingTime.
  const attack = meleeParams(st.meleeKind);
  const melee = down(st.meleeTimer, back);
  const meleeT = attack.cooldown - melee;
  S.meleeKind = st.meleeKind;
  S.meleeT = melee > 0 && meleeT < attack.swingTime ? Math.max(0, meleeT) : -1;
  S.equipPhase = st.equipPhase;
  S.equipT = up(st.equipTimer, back);
  S.cookT = up(st.cookTimer, back);
  S.equipId = st.equipKind === EQUIP_KIND.TACTICAL ? st.tactical : LETHAL_ID;
  const sw = down(st.switchTimer, back);
  if (S.meleeT >= 0) S.act = ACT.MELEE;
  else if (st.equipPhase !== EQUIP_PHASE.NONE) S.act = ACT.EQUIP;
  else if (sw > 0 && st.nextSlot >= 0) {
    S.act = ACT.HOLSTER;
    S.switchU = Math.max(0, Math.min(1, 1 - sw / (def ? def.holsterTime : MELEE.holsterTime)));
  } else if (sw > 0) {
    S.act = ACT.DRAW;
    S.switchU = Math.max(0, Math.min(1, 1 - sw / (def ? def.drawTime : MELEE.drawTime)));
  } else if (st.reloadPhase !== RELOAD.NONE) S.act = ACT.RELOAD;
  else if (S.cycleT >= 0) S.act = ACT.CYCLE;
  else S.act = ACT.IDLE;
  return S;
}
