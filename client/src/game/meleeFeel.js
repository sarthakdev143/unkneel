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

import { HIT_KIND, MELEE_KIND, PFLAG, RAY, MAX_PLAYERS, KNIFE_SLOT, PHASE } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';
import { meleeTarget } from '../../../shared/ballistics.js';
import { isMeleeSwinging } from '../../../shared/sim/weaponSim.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { getSurfaceByIndex } from '../../../shared/materials.js';
import { getEyePos } from '../../../shared/pose.js';
import { dirFromAngles } from '../../../shared/math.js';

/** The camera kick of a local knife strike that lands (degrees): up, and sideways with the blade. */
const KICK_PITCH = 1.2;
const KICK_YAW = 0.6;

/**
 * Degrees of yaw (left positive) of the kick: the way the blade was travelling. The slash runs
 * right to left, and so does the quick melee with the knife in the hands; the quick melee from a
 * gun swings the other way; a stab goes straight in.
 * @param {number} kind MELEE_KIND.* @param {boolean} knifeInHands
 */
export function knifeKickYaw(kind, knifeInHands) {
  if (kind === MELEE_KIND.STAB) return 0;
  return kind === MELEE_KIND.SLASH || knifeInHands ? KICK_YAW : -KICK_YAW;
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

  const firstPerson = () => g.local.hasEntity() && g.local.cur.alive && g.rig.getMode() === 'first';

  function kick(state, kind) {
    kicked = true;
    if (firstPerson()) g.rig.feel.kick(KICK_PITCH, knifeKickYaw(kind, state.slot === KNIFE_SLOT));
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
    /** A swing of the local player began (LOCAL_MELEE 'start'). */
    onStart() {
      kicked = false;
      struck = false;
    },
    /**
     * The predicted strike (LOCAL_MELEE 'strike'): guess, and kick at once on a hit.
     * @returns {number} the guess, HIT_KIND.*
     */
    onStrike(state) {
      struck = true;
      const hit = predict(state);
      if (hit !== HIT_KIND.NONE && !kicked) kick(state, state.meleeKind);
      return hit;
    },
    /**
     * The server's answer about a strike of the local player: it kicks only when the guess did
     * not, about this same swing (its kind, and only once the swing has struck: before that it is
     * an earlier swing's, as in a held chain of slashes), while the swing is still on.
     * @param {{local: boolean, hit: number, kind: number}} ev
     */
    onConfirmed(ev) {
      if (!ev.local || ev.hit === HIT_KIND.NONE || kicked || !struck) return;
      const state = g.local.cur;
      if (!g.local.hasEntity() || state.meleeKind !== ev.kind || !isMeleeSwinging(state)) return;
      kick(state, ev.kind);
    },
  };
}
