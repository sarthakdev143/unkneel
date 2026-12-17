// Canonical PlayerState / InputCmd / SimOut containers.
// PLAYER_STATE_FIELDS is the single source of truth for the field list: the
// factory, copy, and the wire packing in protocol.js all iterate it, so a
// field added here is automatically created, copied and networked.
// RULE: the sim never stores anything on a PlayerState that is not listed here.

import { BUTTON_MASK, HEALTH_MAX, SPAWN_PROTECTION, PFLAG, RELOAD, EQUIP_PHASE, EQUIP_KIND, KNIFE_SLOT, MELEE_KIND } from './constants.js';
import { WEAPONS, EQUIPMENT, LETHAL_ID, MELEE } from './weapons.js';
import { DEFAULT_LOADOUT } from './loadouts.js';

/** @typedef {import('./types.js').PlayerState} PlayerState */
/** @typedef {import('./types.js').InputCmd} InputCmd */
/** @typedef {import('./types.js').SimOut} SimOut */
/** @typedef {import('./types.js').Loadout} Loadout */

/**
 * [name, kind, default]. Kinds: n number, b boolean, n2 [number, number],
 * w2 [weaponId, weaponId], e equipment id.
 * The ORDER is the wire order of the `self` block of a snapshot.
 * @type {ReadonlyArray<readonly [string, 'n'|'b'|'n2'|'w2'|'e', any]>}
 */
export const PLAYER_STATE_FIELDS = Object.freeze([
  // identity / life
  ['id', 'n', 0],
  ['team', 'n', 0],
  ['alive', 'b', false],
  ['health', 'n', 0],
  ['spawnProt', 'n', 0],
  // transform
  ['x', 'n', 0],
  ['y', 'n', 0],
  ['z', 'n', 0],
  ['vx', 'n', 0],
  ['vy', 'n', 0],
  ['vz', 'n', 0],
  ['yaw', 'n', 0],
  ['pitch', 'n', 0],
  // movement
  ['onGround', 'b', true],
  ['crouched', 'b', false],
  ['crouchT', 'n', 0],
  // The lean (CONTRACT 5.2 rule 14): -1 left .. 1 right, blend progress after the wall clamp.
  ['lean', 'n', 0],
  ['sprinting', 'b', false],
  ['tacSprinting', 'b', false],
  // The stamina pool (CONTRACT 5.2 rule 13); the defaults are a full pool, so a spawn starts full.
  ['stamina', 'n', 1],
  ['staminaDelay', 'n', 0],
  ['winded', 'b', false],
  ['sliding', 'b', false],
  ['slideTimer', 'n', 0],
  ['slideCooldown', 'n', 0],
  ['slideDirX', 'n', 0],
  ['slideDirZ', 'n', 0],
  ['mantleTimer', 'n', 0],
  ['mantleTotal', 'n', 0],
  ['mantleX0', 'n', 0],
  ['mantleY0', 'n', 0],
  ['mantleZ0', 'n', 0],
  ['mantleX1', 'n', 0],
  ['mantleY1', 'n', 0],
  ['mantleZ1', 'n', 0],
  ['fallPeakY', 'n', 0],
  // Seconds airborne, for the landing slow-down (CONTRACT 5.2 rule 9).
  ['airTime', 'n', 0],
  ['stepDist', 'n', 0],
  ['groundSurface', 'n', -1],
  ['prevButtons', 'n', 0],
  ['lastSeq', 'n', 0],
  // weapons
  ['weapons', 'w2', null],
  ['tactical', 'e', 'flash'],
  ['slot', 'n', 0],
  ['nextSlot', 'n', -1],
  ['switchTimer', 'n', 0],
  ['ammo', 'n2', null],
  ['reserve', 'n2', null],
  ['fireCooldown', 'n', 0],
  ['fireBuffer', 'n', 0],
  ['sprintOutTimer', 'n', 0],
  ['adsProgress', 'n', 0],
  ['aiming', 'b', false],
  ['bloom', 'n', 0],
  ['burstShots', 'n', 0],
  ['burstTimer', 'n', 0],
  ['cycleTimer', 'n', 0],
  ['reloadPhase', 'n', RELOAD.NONE],
  ['reloadTimer', 'n', 0],
  ['reloadEmpty', 'b', false],
  ['reloadInserted', 'b', false],
  // equipment / melee
  ['lethalCount', 'n', 0],
  ['tacticalCount', 'n', 0],
  ['equipPhase', 'n', EQUIP_PHASE.NONE],
  ['equipKind', 'n', EQUIP_KIND.NONE],
  ['equipTimer', 'n', 0],
  ['cookTimer', 'n', 0],
  ['meleeTimer', 'n', 0],
  ['meleeKind', 'n', MELEE_KIND.QUICK],
  // A melee press made during the cooldown, after the strike: 0 none, else MELEE_KIND + 1 (CONTRACT 5.3 rule 3).
  ['meleeBuffer', 'n', 0],
  // Teammate revive (CONTRACT 6.4): on the knees with the sidearm. Only the server sets or clears it; the sim reads it (5.4 rule 2a).
  ['downed', 'b', false],
  ['perks', 'n', 0],
  // Hitbox-sync (9.9): the crouch began from a run (movement.js): the drawn head takes the hit
  // sphere's offset at once instead of waiting out a crouch-walk's ease. Latched while crouchT > 0.
  ['crouchDown', 'b', false],
]);

/** @param {number} [id] @returns {PlayerState} a dead, zeroed state with the default loadout */
export function createPlayerState(id = 0) {
  /** @type {any} */
  const s = {};
  for (const [name, kind, def] of PLAYER_STATE_FIELDS) {
    if (kind === 'n2') s[name] = [0, 0];
    else if (kind === 'w2') s[name] = [DEFAULT_LOADOUT.primary, DEFAULT_LOADOUT.secondary];
    else s[name] = def;
  }
  s.id = id;
  s.tactical = DEFAULT_LOADOUT.tactical;
  // An object filled through computed keys stays in V8 dictionary mode (every
  // field access a hash lookup, every float store an allocation). The spread
  // copy has fast properties, and all copies share one hidden class: measured
  // 3x faster stepPlayer and about 150 bytes less garbage per step.
  return { ...s };
}

/** Copy every field of `src` into `dst` without allocating. @returns {PlayerState} dst */
export function copyPlayerState(dst, src) {
  for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
    const f = PLAYER_STATE_FIELDS[i];
    const name = f[0];
    const kind = f[1];
    if (kind === 'n2' || kind === 'w2') {
      dst[name][0] = src[name][0];
      dst[name][1] = src[name][1];
    } else {
      dst[name] = src[name];
    }
  }
  return dst;
}

/** @param {PlayerState} src @returns {PlayerState} */
export function clonePlayerState(src) {
  return copyPlayerState(createPlayerState(src.id), src);
}

/**
 * True when two states are identical field by field (exact comparison; used
 * by tests and by the client to skip a replay when nothing diverged).
 */
export function playerStatesEqual(a, b) {
  for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
    const f = PLAYER_STATE_FIELDS[i];
    const name = f[0];
    const kind = f[1];
    if (kind === 'n2' || kind === 'w2') {
      if (a[name][0] !== b[name][0] || a[name][1] !== b[name][1]) return false;
    } else if (a[name] !== b[name]) {
      return false;
    }
  }
  return true;
}

/**
 * Put a player into the world: full health, full ammo for `loadout`, primary
 * being drawn (never the knife, whatever was held at death), spawn protection
 * running. Keeps id, team and lastSeq.
 * `loadout` must already be sanitised (see loadouts.js).
 * @param {PlayerState} s @param {number} x @param {number} y @param {number} z
 * @param {number} yaw @param {Loadout} loadout
 * @returns {PlayerState} s
 */
export function resetForSpawn(s, x, y, z, yaw, loadout) {
  const id = s.id;
  const team = s.team;
  const lastSeq = s.lastSeq;
  for (const [name, kind, def] of PLAYER_STATE_FIELDS) {
    if (kind === 'n2') {
      s[name][0] = 0;
      s[name][1] = 0;
    } else if (kind !== 'w2') {
      s[name] = def;
    }
  }
  s.id = id;
  s.team = team;
  s.lastSeq = lastSeq;
  // Held buttons at spawn must not count as fresh presses.
  s.prevButtons = BUTTON_MASK;
  s.alive = true;
  s.health = HEALTH_MAX;
  s.spawnProt = SPAWN_PROTECTION;
  s.x = x;
  s.y = y;
  s.z = z;
  s.yaw = yaw;
  s.fallPeakY = y;
  const primary = WEAPONS[loadout.primary];
  const secondary = WEAPONS[loadout.secondary];
  s.weapons[0] = primary.id;
  s.weapons[1] = secondary.id;
  s.tactical = loadout.tactical;
  s.ammo[0] = primary.magSize;
  s.ammo[1] = secondary.magSize;
  s.reserve[0] = primary.reserve;
  s.reserve[1] = secondary.reserve;
  s.slot = 0;
  s.nextSlot = -1;
  s.switchTimer = primary.drawTime;
  s.lethalCount = EQUIPMENT[LETHAL_ID].count;
  s.tacticalCount = EQUIPMENT[loadout.tactical].count;
  return s;
}

/**
 * The spawn swap (CONTRACT 4.2 `setLoadout`): a living player's kit replaced where it stands. Only the
 * weapon side changes: the new guns with their spawn ammo, the tactical and both grenade counts as at a
 * spawn, every weapon action (shot, burst, cycle, reload, cook, throw, swing) stopped, the gun in the
 * hands drawn. Position, movement, health, the spawn protection, the ADS blend and the slot in the hands
 * stay: cmds already on their way name that slot, so changing it would start a switch back. A switch
 * under way lands on its target; the knife, if up, stays up (the guns change in their holsters).
 * `loadout` must already be sanitised.
 * @param {PlayerState} s @param {Loadout} loadout @returns {PlayerState} s
 */
export function reequipInPlace(s, loadout) {
  const primary = WEAPONS[loadout.primary];
  const secondary = WEAPONS[loadout.secondary];
  s.weapons[0] = primary.id;
  s.weapons[1] = secondary.id;
  s.tactical = loadout.tactical;
  s.ammo[0] = primary.magSize;
  s.ammo[1] = secondary.magSize;
  s.reserve[0] = primary.reserve;
  s.reserve[1] = secondary.reserve;
  const switching = s.nextSlot >= 0;
  if (switching) {
    s.slot = /** @type {0|1|2} */ (s.nextSlot);
    s.nextSlot = -1;
  }
  if (s.slot !== KNIFE_SLOT) s.switchTimer = WEAPONS[s.weapons[s.slot]].drawTime;
  else if (switching) s.switchTimer = MELEE.drawTime;
  s.fireCooldown = 0;
  s.fireBuffer = 0;
  s.bloom = 0;
  s.burstShots = 0;
  s.burstTimer = 0;
  s.cycleTimer = 0;
  s.reloadPhase = RELOAD.NONE;
  s.reloadTimer = 0;
  s.reloadEmpty = false;
  s.reloadInserted = false;
  s.lethalCount = EQUIPMENT[LETHAL_ID].count;
  s.tacticalCount = EQUIPMENT[loadout.tactical].count;
  s.equipPhase = EQUIP_PHASE.NONE;
  s.equipKind = EQUIP_KIND.NONE;
  s.equipTimer = 0;
  s.cookTimer = 0;
  s.meleeTimer = 0;
  s.meleeKind = MELEE_KIND.QUICK;
  s.meleeBuffer = 0;
  return s;
}

/** Mark a player dead and stop every running action. Position is kept (corpse / death cam). */
export function killPlayerState(s) {
  s.alive = false;
  s.downed = false;
  s.health = 0;
  s.spawnProt = 0;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.sprinting = false;
  s.sliding = false;
  s.slideTimer = 0;
  s.tacSprinting = false;
  s.mantleTimer = 0;
  s.lean = 0;
  s.fireCooldown = 0;
  s.fireBuffer = 0;
  s.sprintOutTimer = 0;
  s.adsProgress = 0;
  s.aiming = false;
  s.bloom = 0;
  s.burstShots = 0;
  s.burstTimer = 0;
  s.cycleTimer = 0;
  s.nextSlot = -1;
  s.switchTimer = 0;
  s.reloadPhase = RELOAD.NONE;
  s.reloadTimer = 0;
  s.reloadEmpty = false;
  s.reloadInserted = false;
  s.equipPhase = EQUIP_PHASE.NONE;
  s.equipKind = EQUIP_KIND.NONE;
  s.equipTimer = 0;
  s.cookTimer = 0;
  s.meleeTimer = 0;
  s.meleeKind = MELEE_KIND.QUICK;
  s.meleeBuffer = 0;
  return s;
}

/**
 * Stop the hands: no reload, throw, swing, switch, burst or ADS under way (a drop, a rise).
 * @param {PlayerState} s
 */
function stopHands(s) {
  s.fireBuffer = 0;
  s.sprintOutTimer = 0;
  s.adsProgress = 0;
  s.aiming = false;
  s.bloom = 0;
  s.burstShots = 0;
  s.burstTimer = 0;
  s.cycleTimer = 0;
  s.fireCooldown = 0;
  s.nextSlot = -1;
  s.reloadPhase = RELOAD.NONE;
  s.reloadTimer = 0;
  s.reloadEmpty = false;
  s.reloadInserted = false;
  s.equipPhase = EQUIP_PHASE.NONE;
  s.equipKind = EQUIP_KIND.NONE;
  s.equipTimer = 0;
  s.cookTimer = 0;
  s.meleeTimer = 0;
  s.meleeKind = MELEE_KIND.QUICK;
  s.meleeBuffer = 0;
}

/**
 * Dropped onto the knees (CONTRACT 6.4 Revive): the down health, the sidearm coming up in the
 * hands (already up: it stays), every other action stopped. Only the server calls this.
 * @param {PlayerState} s @param {number} health
 * @returns {PlayerState} s
 */
export function downPlayerState(s, health) {
  const drawn = s.slot === 1 && s.nextSlot < 0 && s.switchTimer <= 0;
  stopHands(s);
  s.downed = true;
  s.health = health;
  s.vx = 0;
  s.vz = 0;
  s.spawnProt = 0;
  s.sprinting = false;
  s.tacSprinting = false;
  s.sliding = false;
  s.slideTimer = 0;
  s.mantleTimer = 0;
  s.lean = 0;
  s.crouched = true;
  if (!drawn) {
    s.slot = 1;
    s.switchTimer = WEAPONS[s.weapons[1]].drawTime;
  }
  return s;
}

/**
 * Back on the feet after a teammate's revive (CONTRACT 6.4): the given health, the primary coming
 * up in the hands, and NO spawn protection. Only the server calls this.
 * @param {PlayerState} s @param {number} health
 * @returns {PlayerState} s
 */
export function undownPlayerState(s, health) {
  stopHands(s);
  s.downed = false;
  s.health = health;
  s.spawnProt = 0;
  s.slot = 0;
  s.switchTimer = WEAPONS[s.weapons[0]].drawTime;
  return s;
}

// ------------------------------------------------------- held weapon ----
// Slots 0 and 1 are the guns of `weapons`; KNIFE_SLOT (2) is the knife, which
// has no entry in the gun arrays. Every reader of "the weapon in the hands"
// goes through these instead of indexing `weapons[slot]`.

/**
 * @param {PlayerState} s @param {number} slot 0, 1 or KNIFE_SLOT
 * @returns {string} weapon id in that slot: a WeaponId, or 'knife'
 */
export function slotWeaponId(s, slot) {
  return slot === KNIFE_SLOT ? MELEE.id : s.weapons[slot];
}
/** @param {PlayerState} s @returns {string} id of the weapon in the hands: a WeaponId, or 'knife' */
export function heldWeaponId(s) {
  return s.slot === KNIFE_SLOT ? MELEE.id : s.weapons[s.slot];
}
/**
 * @param {PlayerState} s
 * @returns {import('./types.js').WeaponDef|null} the gun in the hands, null while the knife is out
 */
export function heldGunDef(s) {
  return s.slot === KNIFE_SLOT ? null : WEAPONS[s.weapons[s.slot]];
}
/** @deprecated use heldWeaponId (kept for one release) */
export const activeWeaponId = heldWeaponId;
/** @deprecated use heldGunDef, which is null for the knife (kept for one release) */
export const activeWeapon = heldGunDef;

/**
 * PublicPlayerState.flags for a full state.
 * @param {PlayerState} s
 * @param {boolean} firing the player fired within FIRING_FLAG_MS (tracked by the caller)
 * @returns {number} PFLAG bits
 */
export function playerFlags(s, firing) {
  let f = 0;
  if (s.alive) f |= PFLAG.ALIVE;
  if (s.crouched) f |= PFLAG.CROUCHED;
  if (s.sprinting) f |= PFLAG.SPRINTING;
  if (s.sliding) f |= PFLAG.SLIDING;
  if (s.adsProgress > 0.5) f |= PFLAG.ADS;
  if (s.reloadPhase !== RELOAD.NONE) f |= PFLAG.RELOADING;
  if (firing) f |= PFLAG.FIRING;
  if (s.onGround) f |= PFLAG.ON_GROUND;
  if (s.spawnProt > 0) f |= PFLAG.SPAWN_PROT;
  if (s.switchTimer > 0) f |= PFLAG.SWITCHING;
  if (s.equipPhase === EQUIP_PHASE.COOK || s.equipPhase === EQUIP_PHASE.WINDUP) f |= PFLAG.EQUIP;
  if (s.meleeTimer > 0) f |= s.meleeKind === MELEE_KIND.STAB ? PFLAG.MELEE | PFLAG.STAB : PFLAG.MELEE;
  if (s.downed) f |= PFLAG.DOWNED;
  if (s.crouchDown) f |= PFLAG.CROUCH_DOWN;
  return f;
}

// --------------------------------------------------------------- input ----
/** @returns {InputCmd} */
export function createInputCmd() {
  return { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
}
/** @returns {InputCmd} dst */
export function copyInputCmd(dst, src) {
  dst.seq = src.seq;
  dst.buttons = src.buttons;
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
  dst.slot = src.slot;
  dst.rt = src.rt;
  return dst;
}

// -------------------------------------------------------------- SimOut ----
/** @returns {SimOut} a reusable action collector; call resetSimOut before every stepPlayer */
export function createSimOut() {
  return {
    jumped: false,
    landed: false,
    landSpeed: 0,
    fallDamage: 0,
    slideStart: false,
    slideEnd: false,
    footstep: false,
    footstepSurface: -1,
    footstepKind: 0,
    stepY: 0,
    fired: false,
    shot: { weapon: /** @type {any} */ (''), weaponIndex: 0, seq: 0, seed: 0, ox: 0, oy: 0, oz: 0, yaw: 0, pitch: 0, spread: 0, pellets: 0, burstIndex: 0, subTick: 0 },
    dryFire: false,
    cycleStart: false,
    reloadStart: false,
    reloadInsert: false,
    reloadEnd: false,
    reloadCancel: false,
    switchStart: false,
    switchTo: 0,
    switchEnd: false,
    adsIn: false,
    adsOut: false,
    meleeStart: false,
    meleeStrike: false,
    equipStart: 0,
    thrown: false,
    throwAction: { kind: /** @type {any} */ (''), ox: 0, oy: 0, oz: 0, vx: 0, vy: 0, vz: 0, fuse: 0 },
  };
}

/** Clear every flag (the nested `shot` / `throwAction` objects are kept and overwritten on use). */
export function resetSimOut(out) {
  out.jumped = false;
  out.landed = false;
  out.landSpeed = 0;
  out.fallDamage = 0;
  out.slideStart = false;
  out.slideEnd = false;
  out.footstep = false;
  out.footstepSurface = -1;
  out.footstepKind = 0;
  out.stepY = 0;
  out.fired = false;
  out.dryFire = false;
  out.cycleStart = false;
  out.reloadStart = false;
  out.reloadInsert = false;
  out.reloadEnd = false;
  out.reloadCancel = false;
  out.switchStart = false;
  out.switchTo = 0;
  out.switchEnd = false;
  out.adsIn = false;
  out.adsOut = false;
  out.meleeStart = false;
  out.meleeStrike = false;
  out.equipStart = 0;
  out.thrown = false;
  return out;
}

/** Equipment def for an EQUIP_KIND value of a player. */
export function equipmentForKind(s, kind) {
  if (kind === EQUIP_KIND.LETHAL) return EQUIPMENT[LETHAL_ID];
  if (kind === EQUIP_KIND.TACTICAL) return EQUIPMENT[s.tactical];
  return null;
}
