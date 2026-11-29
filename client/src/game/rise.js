// RISE on the client's game side (CONTRACT 6.4, 8.5): the `down`, `finish` and `rise` events into
// the bus, the local player's down (getDownInfo) and the camera's drop to the knees. A chunk of its
// own: serverEvents.js loads it with the first Rise match (g.rise), so nothing of it is on the first
// screen; until then a Rise event is simply not presented. The rise's beat (firstmin-2): the camera's
// lift off the knee and its field-of-view punch, inside RISE_BEAT_MS, presentation only.

import { EV } from '../../../shared/events.js';
import { CAUSE_IDS } from '../../../shared/weapons.js';
import { RISE_BEAT_MS } from '../../../shared/riseBeat.js';
import { MOVE } from '../../../shared/constants.js';

/**
 * The camera's drop to the knees takes this long (an ease-out from wherever the eye was), with a
 * little give of KNEEL_DIP at its middle, so the knee meets the ground. The sim's own crouch blend
 * is faster (CROUCH_TIME); only the picture is slowed down.
 */
export const KNEEL_DROP_TIME = 0.25;
export const KNEEL_DIP = 0.045;
/**
 * The rise's beat (firstmin-2), presentation only: the sim stands at its own pace and nothing waits.
 * The eye lifts off the knee over RISE_LIFT of RISE_BEAT_MS on an ease-in-out, and the field of view punches
 * in by RISE_FOV_PUNCH at the rise and eases back out over the whole beat (the screen's centre stays where
 * the shots go: cameraFeel.js's aim rule). Shots leave from the sim's eye, so the drawn eye never trails it
 * by more than RISE_EYE_LAG, main's own crouch easing (the review: a 0.42 s lift trailed the sim's 0.16 s
 * stand by up to 43 cm, and the first shot after a rise landed 10-35 cm over the crosshair).
 */
export const RISE_LIFT = 0.28;
export const RISE_FOV_PUNCH = 0.06;
export const RISE_EYE_LAG = 0.055;
const BEAT_S = RISE_BEAT_MS / 1000;
/** RISE_EYE_LAG in crouch amount (eyeHeight is linear in it). */
const LAG_CROUCH = RISE_EYE_LAG / (MOVE.EYE_STAND - MOVE.EYE_CROUCH);

/** @param {any} g shared game state (game/index.js) */
export function createRiseGame(g) {
  const ctx = g.ctx;
  /** The local player's down: { at, until, byId, byName } (server ms), or null. */
  let down = null;
  /** Victim id -> 1 finished by hand, 2 bled out: from a `finish` until the `kill` right behind it. */
  const finishes = new Map();
  /** Seconds since the drop to the knees (-1: not down), and the eye's crouch amount at the drop. */
  let kneelAge = -1;
  let kneelFrom = 0;
  /** The rise's lift: a local `rise` arms it, the first frame off the knees starts it (seconds; -1: none). */
  let armed = false;
  let liftAge = -1;
  let liftFrom = 0;
  /** The eye's crouch amount the last frame showed. */
  let eyeNow = 0;
  const relation = (id) => (id === g.you ? 'self' : g.isEnemy(id) ? 'hostile' : 'friendly');

  const rise = {
    /** The give of the knee this frame (metres under the eye), set by kneelEye. */
    dip: 0,
    /** The rise beat's multiplier of the world's field of view this frame (1 outside it), set by kneelEye. */
    fov: 1,

    /**
     * A Rise event of a snapshot (serverEvents.js): state always, bus events unless `emit` is false.
     * @returns {boolean} whether it was one
     */
    handle(ev, snap, emit) {
      const you = g.you;
      const bus = g.events;
      if (ev.type === 'down') {
        const local = ev.id === you;
        // The local player's drop made on its own knees (its `rise` comes right behind): the rise's.
        const fromKnees = ev.by === you && !local && down !== null;
        if (local) {
          down = { at: ev.time, until: ev.time + ev.ms, byId: ev.by, byName: g.getPlayerName(ev.by) };
          // The sidearm is in the hands: the primary is what comes back up after a rise.
          ctx.input?.resetSlots();
        }
        if (!emit) return true;
        const at = local ? g.local.view : g.getRemoteView(ev.id);
        const name = g.getPlayerName(ev.id);
        bus.emit(EV.PLAYER_DOWNED, {
          playerId: ev.id, local, byId: ev.by, cause: CAUSE_IDS[ev.cause] || 'world', until: ev.time + ev.ms, ms: ev.ms,
          name, byName: g.getPlayerName(ev.by), relation: relation(ev.id), byRelation: relation(ev.by), fromKnees,
          x: at ? at.x : 0, y: at ? at.y - (local ? 1 : 0) : 0, z: at ? at.z : 0,
        });
        // A drop scores nothing (only eliminations do): the line names it, the total does not move.
        if (ev.by === you && !local) bus.emit(EV.SCORE_POPUP, { points: 0, label: `Dropped ${name}`, medals: [] });
        return true;
      }
      if (ev.type === 'finish') {
        finishes.set(ev.id, ev.bleed === true ? 2 : 1);
        return true;
      }
      if (ev.type === 'rise') {
        const local = ev.id === you;
        if (local) {
          down = null;
          armed = true;
          // On the feet with the primary in the hands (the server drew it): a slot pressed on the knees is forgotten.
          ctx.input?.resetSlots();
        }
        if (emit) bus.emit(EV.PLAYER_ROSE, { playerId: ev.id, local, byId: ev.by, hp: ev.hp, name: g.getPlayerName(ev.id), relation: relation(ev.id) });
        return true;
      }
      return false;
    },

    /** How the `kill` of `victimId` came about: 0 a plain kill, 1 a finish by hand, 2 a bleed-out. */
    takeFinish(victimId) {
      const f = finishes.get(victimId) || 0;
      finishes.delete(victimId);
      return f;
    },

    /** The local player's down while it lasts. */
    downInfo: () => down,

    /** The local player died, respawned, or the match went: no down. */
    clear() {
      down = null;
      finishes.clear();
      armed = false;
      liftAge = -1;
      rise.fov = 1;
    },

    /**
     * The crouch amount the camera's eye shows this frame (localPlayer.updateView): on the knees the
     * drop eases over KNEEL_DROP_TIME from wherever the eye was, with its give (`dip`).
     * @param {boolean} downed @param {number} crouchEye the eye's crouch amount otherwise @param {number} dt
     * @param {number} [simCrouch] the sim's own crouch amount (the shots' eye): the lift never trails it by more
     *   than RISE_EYE_LAG
     */
    kneelEye(downed, crouchEye, dt, simCrouch = crouchEye) {
      rise.dip = 0;
      rise.fov = 1;
      if (!downed) {
        // Off the knees by a rise (not a death: clear() disarms it): the beat starts where the eye was.
        if (kneelAge >= 0 && armed) {
          liftAge = 0;
          liftFrom = eyeNow;
        } else if (liftAge >= 0) liftAge += dt;
        kneelAge = -1;
        armed = false;
        if (liftAge < 0) return (eyeNow = crouchEye);
        const k = Math.min(1, liftAge / BEAT_S);
        rise.fov = 1 - RISE_FOV_PUNCH * (1 - k) * (1 - k) * (1 - k);
        const u = Math.min(1, liftAge / (BEAT_S * RISE_LIFT));
        const e = u * u * u * (u * (u * 6 - 15) + 10);
        if (k >= 1) liftAge = -1;
        return (eyeNow = Math.min(liftFrom + (crouchEye - liftFrom) * e, Math.max(crouchEye, simCrouch + LAG_CROUCH)));
      }
      liftAge = -1;
      if (kneelAge < 0) {
        kneelAge = 0;
        kneelFrom = crouchEye;
      } else kneelAge += dt;
      const k = Math.min(1, kneelAge / KNEEL_DROP_TIME);
      const ease = 1 - (1 - k) * (1 - k) * (1 - k);
      rise.dip = KNEEL_DIP * Math.sin(Math.PI * k) * (1 - kneelFrom);
      return (eyeNow = kneelFrom + (1 - kneelFrom) * ease);
    },
  };
  return rise;
}
