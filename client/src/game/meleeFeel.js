// The feel of the local player's knife strike (CONTRACT 7.6, 9.8). The
// server's answer (the `melee` event) arrives a round trip after the strike,
// too late for a hit-stop to land on the blow. So at the predicted strike the
// game makes its own guess with the server's rule (the shared meleeTarget)
// against the remote players as they are drawn, else the world along the aim;
// the guess rides on LOCAL_MELEE 'strike' as `hit` for the viewmodel's
// hit-stop. The answer stays the truth for damage, kills and the hit marker.
// A wrong guess costs one cosmetic hold, nothing else.
//
// The camera: no kick and no nudge at all, hit or miss. Each swing only turns
// the head slightly with the blade's arc over the swing's own time
// (cameraFeel.js arc, knifeArcCamera): a curve, never a punch, no pitch. The
// side the blade goes is the chain's (knifeChain.js): consecutive slashes
// alternate forehand and backhand.

import { HIT_KIND, MELEE_KIND, PFLAG, RAY, MAX_PLAYERS, KNIFE_SLOT, PHASE } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';
import { meleeTarget } from '../../../shared/ballistics.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { getEyePos } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';
import { createKnifeChain, KNIFE_BACKHAND } from './knifeChain.js';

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

/** The knife's turn of the head with the blade's arc (degrees, left positive, at its most): a slash's, and the hook stab's. */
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
  /** The SurfaceId of the last guess's world hit ('' unless it was the world), as the answer names it. */
  let surface = '';
  /** Forehand or backhand: latched at each swing's start. */
  const chain = createKnifeChain();

  const firstPerson = () => g.local.hasEntity() && g.local.cur.alive && g.rig.getMode() === 'first';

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
      chain.start(state.meleeKind, state.slot === KNIFE_SLOT, state.lastSeq);
      // The head turns a little with the blade's arc, from the swing's start.
      if (firstPerson()) {
        const [roll, yaw] = knifeArcCamera(state.meleeKind, state.slot === KNIFE_SLOT, chain.side);
        g.rig.feel.arc(roll, yaw, state.meleeKind === MELEE_KIND.SLASH);
      }
    },
    /** The side of the running (or last) swing: KNIFE_FOREHAND or KNIFE_BACKHAND (knifeChain.js). */
    side() {
      return chain.side;
    },
    /**
     * The predicted strike (LOCAL_MELEE 'strike'): the guess (the viewmodel's hit-stop and the
     * sound read it). Moves nothing on the camera.
     * @returns {number} the guess, HIT_KIND.*
     */
    onStrike(state) {
      return predict(state);
    },
    /**
     * The server's answer about a strike of the local player: the truth for damage and the hit
     * marker; the camera is never kicked by it.
     * @param {{local: boolean, hit: number, kind: number}} ev
     */
    onConfirmed() {},
  };
}
