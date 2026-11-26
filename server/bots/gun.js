// Trigger, sights and magazines. Decides, tick by tick, whether the bot
// presses FIRE, holds ADS, reloads, swings the knife or changes weapon:
// bursts sized by range and weapon, semi-automatic and manual actions worked
// by separate presses at a human cadence, sights up when the range calls for
// them, the sidearm when the primary runs dry up close.
//
// Hard rule: FIRE and MELEE are only ever pressed on a tick in which
// BotMatchApi.canSee() said the target is in sight.

import { BUTTON, RELOAD, EQUIP_PHASE } from '../../shared/constants.js';
import { WEAPONS, MELEE } from '../../shared/weapons.js';
import { currentSpread, canFire } from '../../shared/sim/weaponSim.js';
import { heldGunDef } from '../../shared/playerState.js';
import { getRole } from './skill.js';

/** Half-width of what a bot treats as "the target" when judging its aim (metres). */
const TARGET_RADIUS = 0.27;
/** The weapon's own spread may be this many target radii before the bot stops trusting it. */
const SPREAD_TOLERANCE = 2.6;
/** RISE: a downed bot's taps come this much closer together (never under the gun's own interval). */
export const DOWNED_TAP = 0.6;

/** Why the trigger stayed up on a fight tick (Gun.why; read by the dev harness). */
export const WHY = Object.freeze({ FIRED: 0, NO_SIGHT: 1, PROTECTED: 2, BUSY: 3, RELOADING: 4, EMPTY: 5, RANGE: 6, UNSTEADY: 7, AIMING: 8, CADENCE: 9 });
export const WHY_NAMES = Object.freeze(['fired', 'no sight', 'protected', 'busy', 'reloading', 'empty', 'range', 'unsteady', 'aiming', 'cadence']);

export class Gun {
  /**
   * @param {import('../../shared/types.js').BotMatchApi} api
   * @param {import('./skill.js').Skill} skill
   */
  constructor(api, skill) {
    this.api = api;
    this.skill = skill;
    /** Weapon slot the bot wants in its hands. */
    this.slot = 0;
    this.burstLeft = 0;
    this.pauseUntil = 0;
    this.nextTapAt = 0;
    this.firedLast = false;
    this.offTarget = 0;
    this.meleeAt = 0;
    this.reloadTapAt = 0;
    /** True while the range (not the aim) is what keeps the weapon quiet: the brain closes in. */
    this.outranged = false;
    /** Seconds since the bot last had someone to shoot at. */
    this.quiet = 10;
    /** Shots fired (for the harness). */
    this.shots = 0;
    /** WHY.* of the last fight tick. */
    this.why = WHY.NO_SIGHT;
  }

  reset() {
    this.slot = 0;
    this.burstLeft = 0;
    this.pauseUntil = 0;
    this.nextTapAt = 0;
    this.firedLast = false;
    this.offTarget = 0;
    this.outranged = false;
    this.quiet = 10;
  }

  /** One of this bot's own shots left the barrel. */
  onShot(now, dist) {
    this.shots++;
    if (this.burstLeft > 0 && --this.burstLeft === 0) {
      const s = this.skill;
      // The further the target, the longer it takes to find it in the sights again.
      const far = dist > 30 ? 1.8 : dist > 14 ? 1.3 : 0.8;
      this.pauseUntil = now + (190 + this.api.random() * 260) * far * s.pauseScale;
    }
  }

  /** Which slot to hold, given the fight (or the lack of one). */
  _chooseSlot(me, fighting, dist) {
    // On the knees (RISE) the sidearm is all there is: asking for anything else would read as a
    // switch that never ends, and the trigger would never be pulled.
    if (me.downed) return 1;
    // Both slots are the same gun (Gun Game forces that). Asking for the sidearm
    // only makes the server clamp it back, and the mismatch keeps this bot "switching".
    if (me.weapons[0] === me.weapons[1]) return 0;
    const primary = WEAPONS[me.weapons[0]];
    const role = getRole(primary.id);
    const primaryLeft = me.ammo[0] + me.reserve[0];
    const sideLeft = me.ammo[1] + me.reserve[1];
    if (primaryLeft === 0 && sideLeft > 0) return 1;
    if (!fighting) {
      // After the fight: back to the primary once things have been quiet for a moment.
      return this.slot === 1 && this.quiet < 1.2 ? 1 : 0;
    }
    if (me.ammo[1] > 0) {
      // Dry primary with the enemy close: the sidearm is faster than any reload.
      if (me.ammo[0] === 0 && dist < 20) return 1;
      // A scoped rifle is no use at arm's length.
      if (role.sidearmBelow > 0 && dist < (this.slot === 1 ? role.sidearmBelow + 5 : role.sidearmBelow)) return 1;
    }
    if (this.slot === 1 && me.ammo[1] > 0 && me.ammo[0] === 0) return 1;
    return 0;
  }

  /**
   * Buttons for a tick with a target in the sights' general direction.
   * @param {import('../../shared/types.js').PlayerState} me
   * @param {number} dist metres to the target
   * @param {number} aimError radians between the view and the believed aim point
   * @param {boolean} sees BotMatchApi.canSee(me, target) THIS tick
   * @param {boolean} shootable the target is not spawn-protected
   * @param {number} now server ms @param {number} dt
   * @param {number} [burstCap] most rounds in a burst of an automatic weapon (0 = the role's own; RISE finishes)
   * @param {number} [aimUp] radians the hand's aim is above the aim point (skill.triggerHigh holds the trigger on it)
   * @returns {number} BUTTON bits out of FIRE, ADS, RELOAD, MELEE
   */
  fight(me, dist, aimError, sees, shootable, now, dt, burstCap = 0, aimUp = 0) {
    const s = this.skill;
    this.quiet = 0;
    this.slot = this._chooseSlot(me, true, dist);
    /** The gun in the hands; null while the knife is out (never chosen: only until the gun is back up). */
    const def = heldGunDef(me);
    let buttons = 0;
    // A knife already in the hands (Gun Game's last rung, or a tick before the gun is back)
    // is not a weapon switch: the bot still asks for a gun slot, and that mismatch must not
    // block the swing. FIRE stays up; a slash is the sim's reading of FIRE with the knife out.
    const knifeOut = def === null;
    const switching = me.switchTimer > 0 || me.nextSlot >= 0 || (!knifeOut && me.slot !== this.slot);
    const reloading = me.reloadPhase !== RELOAD.NONE;
    const busy = switching || me.equipPhase !== EQUIP_PHASE.NONE;

    // Knife: in reach and in front. BUTTON.MELEE is always the quick melee (V, from any weapon,
    // the knife included), so its reach and cooldown are the quick melee's: MELEE's own numbers.
    if (!me.downed && sees && shootable && dist < MELEE.reach - 0.25 && aimError < 0.35 && now >= this.meleeAt && !busy) {
      this.meleeAt = now + MELEE.cooldown * 1000 + 150;
      this.firedLast = false;
      this.outranged = false;
      return BUTTON.MELEE;
    }
    // The knife in the hands: FIRE would be a slash and ADS a stab, and there is nothing to reload.
    // Out of reach the brain has to close; a holstered rifle's range must not keep it standing.
    if (knifeOut) {
      this.firedLast = false;
      this.burstLeft = 0;
      this.outranged = dist > MELEE.reach;
      this.why = WHY.RANGE;
      return 0;
    }
    const role = getRole(def.id);
    const far = role.far;

    if (!busy && !reloading && dist >= role.adsFrom) buttons |= BUTTON.ADS;

    const targetAngle = Math.atan2(TARGET_RADIUS, dist);
    const steady = currentSpread(me) <= targetAngle * SPREAD_TOLERANCE || dist < 5;
    // Too far for this weapon to group on a man even with its sights up.
    const sighted = (buttons & BUTTON.ADS) === 0 || me.adsProgress > 0.9;
    this.outranged = dist > far || (!steady && sighted && me.onGround && dist > 8);
    // A recruit's sights come down onto a man from eye level, over his head: it waits until they are on him (triggerHigh).
    const aimed = aimError < Math.max(0.0045, targetAngle * s.trigger) && !(s.triggerHigh > 0 && aimUp > targetAngle * s.triggerHigh);
    if (aimed) this.offTarget = 0;
    else this.offTarget += dt;
    const ready = sees && shootable && aimed && steady && !busy && me.ammo[me.slot] > 0 && !reloading && dist <= far * 1.15;

    let fire = false;
    if (ready) {
      if (def.fireMode === 'auto') {
        if (this.burstLeft <= 0 && now >= this.pauseUntil) {
          const len = role.burst[dist < 10 ? 0 : dist < 28 ? 1 : 2];
          this.burstLeft = Math.max(1, Math.round(len * s.burstScale * (0.75 + this.api.random() * 0.5)));
          if (burstCap > 0 && this.burstLeft > burstCap) this.burstLeft = burstCap;
        }
        fire = this.burstLeft > 0 && now >= this.pauseUntil;
      } else if (!this.firedLast && now >= this.nextTapAt && (def.cycleTime === 0 || canFire(me))) {
        // One press per shot; the gap grows with range (a far target is re-aimed, not hammered).
        fire = true;
        // On the knees (RISE) the taps come quicker: the next second may be the last.
        const gap = (0.13 + dist / 160 + this.api.random() * 0.12) * s.tapScale * (me.downed ? DOWNED_TAP : 1);
        this.nextTapAt = now + Math.max(def.fireInterval, gap) * 1000;
      }
    } else if (this.offTarget > 0.3 && this.burstLeft > 0) {
      // Lost the picture mid-burst: let go and start over.
      this.burstLeft = 0;
      this.pauseUntil = now + 120;
    }
    if (fire) buttons |= BUTTON.FIRE;
    this.firedLast = fire;
    this.why = fire ? WHY.FIRED
      : !sees ? WHY.NO_SIGHT
        : !shootable ? WHY.PROTECTED
          : busy ? WHY.BUSY
            : reloading ? WHY.RELOADING
              : me.ammo[me.slot] <= 0 ? WHY.EMPTY
                : dist > far * 1.15 ? WHY.RANGE
                  : !steady ? WHY.UNSTEADY
                    : !aimed ? WHY.AIMING : WHY.CADENCE;

    // An empty magazine reloads by itself once FIRE is up (the sim's rule); tap RELOAD for a
    // shotgun that was interrupted with shells still missing and nobody to shoot.
    if (!fire && !reloading && !busy && me.ammo[me.slot] === 0 && me.reserve[me.slot] > 0 && now >= this.reloadTapAt) {
      buttons |= BUTTON.RELOAD;
      this.reloadTapAt = now + 400;
    }
    return buttons;
  }

  /**
   * Buttons for a tick with nobody to shoot: reload when the magazine is low,
   * go back to the primary.
   * @param {import('../../shared/types.js').PlayerState} me
   * @param {number} now @param {number} dt
   * @param {boolean} wary a lost enemy is still being hunted: reload only when nearly dry
   */
  idle(me, now, dt, wary) {
    this.quiet += dt;
    this.firedLast = false;
    this.burstLeft = 0;
    this.outranged = false;
    this.slot = this._chooseSlot(me, false, 99);
    if (me.slot !== this.slot || me.switchTimer > 0 || me.nextSlot >= 0) return 0;
    if (me.reloadPhase !== RELOAD.NONE || me.equipPhase !== EQUIP_PHASE.NONE) return 0;
    const def = heldGunDef(me);
    if (def === null) return 0; // the knife: nothing to reload
    const low = me.ammo[me.slot] <= def.magSize * (wary ? 0.25 : 0.6);
    if (low && me.ammo[me.slot] < def.magSize && me.reserve[me.slot] > 0 && this.quiet > (wary ? 0.5 : 1.1) && now >= this.reloadTapAt) {
      this.reloadTapAt = now + 500;
      return BUTTON.RELOAD;
    }
    return 0;
  }
}
