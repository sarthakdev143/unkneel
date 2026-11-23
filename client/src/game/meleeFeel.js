// The feel of the local player's knife strike (CONTRACT 7.6, 9.8). The
// server's answer (the `melee` event) arrives a round trip after the strike,
// too late for a hit-stop or a camera kick to land on the blow. So at the
// predicted strike the game makes its own guess with the server's rule (the
// shared meleeTarget) against the remote players as they are drawn, else the
// world along the aim, and kicks the camera at once; the guess rides on
// LOCAL_MELEE 'strike' as `hit` for the viewmodel's hit-stop. The answer
// stays the truth for damage, kills (the finisher) and the hit marker; it
// kicks the camera only when the guess did not, for that same swing, while
// it is still on. A wrong guess costs one cosmetic kick and hold, nothing else.
//
// The camera of the New knife (core/knifeStyle.js, the default): no kick and no nudge at all, hit
// or miss. Each swing only turns the head slightly with the blade's arc over the swing's own time
// (cameraFeel.js arc, knifeArcCamera): a curve, never a punch, no pitch. The side the blade goes is
// the chain's (knifeChain.js): consecutive slashes alternate forehand and backhand.
//
// The Old knife (Training's K): every swing, hit or miss, nudges the view a little the way the blade
// goes at its strike (knifeSwingNudge: mostly roll), and a strike that lands kicks it (above).

import { HIT_KIND, MELEE_KIND, PFLAG, RAY, MAX_PLAYERS, KNIFE_SLOT, PHASE } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';
import { meleeTarget } from '../../../shared/ballistics.js';
import { isMeleeSwinging } from '../../../shared/sim/weaponSim.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { getEyePos } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';
import { knifeOld } from '../core/knifeStyle.js';
import { createKnifeChain, KNIFE_BACKHAND } from './knifeChain.js';

/** The camera kick of a local knife strike that lands (degrees): up, and sideways with the blade. */
const KICK_PITCH = 1.2;
const KICK_YAW = 0.6;

/**
 * Which way the blade travels across the view: 1 right to left, -1 left to right, 0 straight in.
 * The forehand slash (and the quick melee with the knife in the hands on that side) runs right to
 * left, the backhand left to right; the quick melee from a gun swings left to right; a stab goes
 * straight in.
 * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands @param {number} side KNIFE_FOREHAND | KNIFE_BACKHAND
 */
function bladeTravel(kind, knifeInHands, side) {
  if (kind === MELEE_KIND.STAB) return 0;
  if (kind === MELEE_KIND.QUICK && !knifeInHands) return -1;
  return side === KNIFE_BACKHAND ? -1 : 1;
}

/**
 * Degrees of yaw (left positive) of the kick: the way the blade was travelling.
 * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands @param {number} side KNIFE_FOREHAND | KNIFE_BACKHAND
 */
export function knifeKickYaw(kind, knifeInHands, side) {
  return KICK_YAW * bladeTravel(kind, knifeInHands, side);
}

/** The nudge of every swing at its strike (degrees): roll toward the blade, a hair of yaw; a stab dips. */
const SWING_ROLL = 0.7;
const SWING_YAW = 0.18;
const STAB_DIP = 0.3;
/** No axis of a swing's nudge goes past this (degrees): calmer than a hit's kick. */
export const SWING_NUDGE_MAX = 0.8;

/**
 * The nudge of one swing: [roll, yaw, pitch] in degrees (left and up positive). Mostly roll, which
 * leaves the crosshair where it is (the camera's aim rule, cameraFeel.js); it has settled long
 * before the knife can strike again.
 * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands @param {number} side KNIFE_FOREHAND | KNIFE_BACKHAND
 * @returns {[number, number, number]}
 */
export function knifeSwingNudge(kind, knifeInHands, side) {
  const travel = bladeTravel(kind, knifeInHands, side);
  if (travel === 0) return [0, 0, -STAB_DIP];
  return [SWING_ROLL * travel, SWING_YAW * travel, 0];
}

/** The New knife's turn of the head with the blade's arc (degrees, left positive, at its most): a slash's, and the hook stab's. */
const ARC_ROLL = 0.35;
const ARC_YAW = 0.08;
const ARC_STAB_ROLL = 0.15;

/**
 * The New knife's turn of the head over one swing: [roll, yaw] in degrees (left positive) at the arc's
 * most, the way the blade crosses the view. The hook stab drives from the right to the middle.
 * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands @param {number} side KNIFE_FOREHAND | KNIFE_BACKHAND
 * @returns {[number, number]}
 */
export function knifeArcCamera(kind, knifeInHands, side) {
  if (kind === MELEE_KIND.STAB) return [ARC_STAB_ROLL, 0];
  const travel = bladeTravel(kind, knifeInHands, side);
  return [ARC_ROLL * travel, ARC_YAW * travel];
}

/**
 * @param {any} g shared game state: ctx.world, remotes.views, rig (feel, getMode), local (cur, hasEntity)
 */
export function createMeleeFeel(g) {
  const knife = { index: -1, x: 0, y: 0, z: 0, dist: 0 };
  const xs = new Float64Array(MAX_PLAYERS);
  const ys = new Float64Array(MAX_PLAYERS);
  const zs = new Float64Array(MAX_PLAYERS);
  const crouch = new Float64Array(MAX_PLAYERS);
  const dir = { x: 0, y: 0, z: -1 };
  const eye = { x: 0, y: 0, z: 0 };
  const ray = createRayHit();
  /** This swing has kicked the camera already (its guess, or the server's answer). */
  let kicked = false;
  /** This swing has struck (onStrike): until then an answer is about an earlier swing. */
  let struck = false;
  /** The SurfaceId of the last guess's world hit ('' unless it was the world), as the answer names it. */
  let surface = '';
  /** Forehand or backhand: latched at each swing's start. */
  const chain = createKnifeChain();

  const firstPerson = () => g.local.hasEntity() && g.local.cur.alive && g.rig.getMode() === 'first';

  /** The Old knife's kick of a strike that lands. */
  function kick(state, kind) {
    kicked = true;
    if (firstPerson()) g.rig.feel.kick(KICK_PITCH, knifeKickYaw(kind, state.slot === KNIFE_SLOT, chain.side));
  }

  /**
   * What the strike of `state` (its meleeKind, eye and aim at the strike tick) meets, by the
   * server's rule: an enemy as drawn, else the world (its surface: `strikeSurface()`), else nothing.
   * @returns {number} HIT_KIND.*
   */
  function predict(state) {
    surface = '';
    const world = g.ctx.world;
    // As the server: once the match is over a strike meets nothing.
    if (!world || g.phase === PHASE.POST) return HIT_KIND.NONE;
    const kind = state.meleeKind;
    // The server's eye: getEyePos, the leaned eye (CONTRACT 5.2 rule 14).
    getEyePos(eye, state);
    const ex = eye.x;
    const ey = eye.y;
    const ez = eye.z;
    dirFromAngles(dir, state.yaw, state.pitch);
    const views = g.remotes.views;
    let n = 0;
    for (let i = 0; i < views.length && n < MAX_PLAYERS; i++) {
      const v = views[i];
      // As the server: a spawn-protected body cannot be hurt.
      if (!v.alive || !v.enemy || (v.flags & PFLAG.SPAWN_PROT) !== 0) continue;
      xs[n] = v.x;
      ys[n] = v.y;
      zs[n] = v.z;
      crouch[n] = v.flags & PFLAG.CROUCHED ? 1 : 0;
      n++;
    }
    if (meleeTarget(knife, world, kind, ex, ey, ez, dir.x, dir.y, dir.z, xs, ys, zs, crouch, n) >= 0) return HIT_KIND.PLAYER;
    if (world.raycast(ex, ey, ez, dir.x, dir.y, dir.z, meleeParams(kind).reach, RAY.BULLET, ray)) {
      // The id the answer will carry for this wire index (serverEvents.js surfaceId).
      surface = getSurfaceByIndex(ray.surface).id;
      return HIT_KIND.WORLD;
    }
    return HIT_KIND.NONE;
  }

  return {
    predict,
    /** The SurfaceId the last guess's blade met in the world, '' when it met a body or nothing. */
    strikeSurface() {
      return surface;
    },
    /** A swing of the local player began (LOCAL_MELEE 'start'): `state` as of that tick. */
    onStart(state = g.local.cur) {
      kicked = false;
      struck = false;
      chain.start(state.meleeKind, state.slot === KNIFE_SLOT, state.lastSeq);
      // The New knife: the head turns a little with the blade's arc, from the swing's start.
      if (!knifeOld() && firstPerson()) {
        const [roll, yaw] = knifeArcCamera(state.meleeKind, state.slot === KNIFE_SLOT, chain.side);
        g.rig.feel.arc(roll, yaw, state.meleeKind === MELEE_KIND.SLASH);
      }
    },
    /** The side of the running (or last) swing: KNIFE_FOREHAND or KNIFE_BACKHAND (knifeChain.js). */
    side() {
      return chain.side;
    },
    /**
     * The predicted strike (LOCAL_MELEE 'strike'): guess (the viewmodel's hit-stop and the sound
     * read it). The Old knife nudges the camera and kicks it at once on a hit; the New one moves
     * nothing here.
     * @returns {number} the guess, HIT_KIND.*
     */
    onStrike(state) {
      struck = true;
      const hit = predict(state);
      if (!knifeOld()) return hit;
      if (firstPerson()) {
        const [roll, yaw, pitch] = knifeSwingNudge(state.meleeKind, state.slot === KNIFE_SLOT, chain.side);
        g.rig.feel.swing(roll, yaw, pitch);
      }
      if (hit !== HIT_KIND.NONE && !kicked) kick(state, state.meleeKind);
      return hit;
    },
    /**
     * The server's answer about a strike of the local player (the Old knife; the New one never
     * kicks): it kicks only when the guess did
     * not, about this same swing (its kind, and only once the swing has struck: before that it is
     * an earlier swing's, as in a held chain of slashes), while the swing is still on.
     * @param {{local: boolean, hit: number, kind: number}} ev
     */
    onConfirmed(ev) {
      if (!knifeOld()) return;
      if (!ev.local || ev.hit === HIT_KIND.NONE || kicked || !struck) return;
      const state = g.local.cur;
      if (!g.local.hasEntity() || state.meleeKind !== ev.kind || !isMeleeSwinging(state)) return;
      kick(state, ev.kind);
    },
  };
}
