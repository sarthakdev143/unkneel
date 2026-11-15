// The only writer of the world camera (CONTRACT 7.6). Five modes: the menu
// cinematic (a spline through the map's shots), first person (the eye plus the
// cosmetic layers of cameraFeel.js), the death camera (eases out of the body
// to a third-person view, then turns to the killer), the stage (the lobby /
// post-match shot: its own FOV, a slow drift, eased changes) and the fixed
// free camera.

import { RAY, SOLID, PITCH_LIMIT } from '../../../shared/constants.js';
import { lerp, clamp, smoothstep, dampAngle, damp, wrapAngle, angleDiff, yawFromDir, pitchFromDir, forwardFromYaw } from '../../../shared/math.js';
import { verticalFov } from '../../../shared/ballistics.js';
import { scopeOverlayAmount } from '../../../shared/scope.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { leanRoll } from '../../../shared/pose.js';
import { createCameraFeel, cinematicSway } from './cameraFeel.js';
import { createCinematicPath } from './cinematicPath.js';

const CINEMATIC_FOV = 50;
const DEATH_FOV = 55;
/** Seconds the death camera takes to leave the body. */
const DEATH_EASE_S = 0.6;
/** Third-person offset from the body: metres behind it and above the ground it lies on. */
const DEATH_BACK = 3;
const DEATH_UP = 1.5;
/** Height above the feet the collision ray starts from. */
const DEATH_PIVOT_UP = 1.0;
const DEATH_WALL_GAP = 0.3;
/** Open air the death camera keeps on every side (a wall running beside the pull-back line, a window frame). */
const DEATH_ELBOW = 0.2;
/** It is pulled in by this much at a time until it has that room, never closer than DEATH_NEAR. */
const DEATH_PULL_STEP = 0.25;
const DEATH_NEAR = 0.4;
/** The camera settles for a direction that lets it pull back at least this far. */
const DEATH_ROOM = 2.4;
/** Directions tried around the body, as offsets from "straight behind": nearest first. */
const DEATH_SIDES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI];
/** Seconds after the ease over which the view turns from the body to the killer. */
const DEATH_TURN_S = 0.9;
const KILLER_AIM_UP = 1.3;
/** The camera may tip a little past the aim limit (punch at a steep angle), never over the pole. */
const CAMERA_PITCH_LIMIT = PITCH_LIMIT + 0.012;
/** Seconds a change of stage shot takes (smootherstep on position, yaw, pitch and FOV). */
export const STAGE_EASE_S = 1.2;
const TAU = Math.PI * 2;
const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * A stage shot as the rig keeps it, or null when it is not one (a missing or non-finite field).
 * The drift is optional: no drift, or one without a positive period, holds the camera still.
 * @param {any} shot { x, y, z, yaw, pitch (radians), fov (vertical degrees), drift?: { amp (m), period (s), yaw (rad) } }
 */
function stageShot(shot) {
  if (!shot || typeof shot !== 'object') return null;
  for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) if (!finite(shot[k])) return null;
  const d = shot.drift;
  const drift = d && finite(d.amp) && finite(d.period) && d.period > 0 ? { amp: d.amp, period: d.period, yaw: finite(d.yaw) ? d.yaw : 0 } : null;
  return { x: shot.x, y: shot.y, z: shot.z, yaw: shot.yaw, pitch: clamp(shot.pitch, -CAMERA_PITCH_LIMIT, CAMERA_PITCH_LIMIT), fov: clamp(shot.fov, 5, 120), drift };
}

function sameShot(a, b) {
  if (a.x !== b.x || a.y !== b.y || a.z !== b.z || a.yaw !== b.yaw || a.pitch !== b.pitch || a.fov !== b.fov) return false;
  if (!a.drift || !b.drift) return a.drift === b.drift;
  return a.drift.amp === b.drift.amp && a.drift.period === b.drift.period && a.drift.yaw === b.drift.yaw;
}

/** @param {any} g shared game state */
export function createCameraRig(g) {
  const ctx = g.ctx;
  const feel = createCameraFeel();
  const feelIn = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads: 0 };
  const hit = createRayHit();
  const fwd = { x: 0, y: 0, z: -1 };
  const arm = { x: 0, y: 0, z: 0 };
  const flight = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const sway = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
  /** The pose written last: where the camera IS (near-miss tests, explosion distance, audio fallbacks). */
  const pose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: CINEMATIC_FOV, valid: false };
  /** @type {{x:number, y:number, z:number, yaw:number, pitch:number}|null} */
  let free = null;
  /** @type {'cinematic'|'first'|'death'|'free'|'stage'} */
  let mode = 'cinematic';
  let path = null;
  let pathMap = null;
  const death = { time: 0, fromX: 0, fromY: 0, fromZ: 0, fromFov: DEATH_FOV, fromRoll: 0, yaw: 0, pitch: 0, backYaw: 0 };
  /** The stage shot (stageShot), or null. */
  let stage = null;
  /** Where the camera was when the shot last changed; `stageT` seconds of the ease have run. */
  const stageFrom = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: CINEMATIC_FOV };
  let stageT = STAGE_EASE_S;

  // Priority: the dev free camera, first person while alive in a match, the stage, the death
  // camera, the menu cinematic. The stage only exists in the lobby and after a match; in a match
  // it never takes the eye from a living player.
  function decideMode() {
    if (free) return 'free';
    const state = ctx.app.getState();
    const local = g.local;
    const inMatch = (state === 'preround' || state === 'live') && local.hasEntity();
    if (inMatch && local.cur.alive) return 'first';
    if (stage) return 'stage';
    if (inMatch) return 'death';
    return 'cinematic';
  }

  /** Pick the mode for this frame (before the local view is computed). */
  function decide() {
    const next = decideMode();
    if (next === mode) return mode;
    if (next === 'death') {
      death.time = 0;
      death.fromX = pose.x;
      death.fromY = pose.y;
      death.fromZ = pose.z;
      death.fromFov = pose.fov;
      death.fromRoll = pose.roll;
      death.yaw = pose.yaw;
      death.pitch = pose.pitch;
      death.backYaw = g.local.getYaw();
    } else if (next === 'first') {
      feel.reset();
    } else if (next === 'stage') {
      // Arriving on the stage from any other mode cuts to the shot: the line from a flight or an
      // eye to the stage is not known to be clear of the scenery.
      stageT = STAGE_EASE_S;
    }
    mode = next;
    return mode;
  }

  /** The stage shot, eased from where the camera was when it changed, with its drift (CONTRACT 7.6). */
  function stageCamera(dt, frame) {
    stageT = Math.min(STAGE_EASE_S, stageT + (dt > 0 ? dt : 0));
    let x = stage.x;
    let z = stage.z;
    let yaw = stage.yaw;
    const d = stage.drift;
    if (d) {
      // A lateral dolly along the shot's right vector and a tiny yaw that follows it, so the
      // subject stays near the centre: a function of the frame time only (?time= freezes it).
      const s = Math.sin((TAU * frame.time) / d.period);
      const off = d.amp * s;
      x += Math.cos(stage.yaw) * off;
      z -= Math.sin(stage.yaw) * off;
      yaw += d.yaw * s;
    }
    if (stageT >= STAGE_EASE_S) {
      pose.x = x;
      pose.y = stage.y;
      pose.z = z;
      pose.yaw = yaw;
      pose.pitch = stage.pitch;
      pose.fov = stage.fov;
    } else {
      const e = smootherstep(stageT / STAGE_EASE_S);
      pose.x = lerp(stageFrom.x, x, e);
      pose.y = lerp(stageFrom.y, stage.y, e);
      pose.z = lerp(stageFrom.z, z, e);
      pose.yaw = stageFrom.yaw + angleDiff(stageFrom.yaw, yaw) * e;
      pose.pitch = lerp(stageFrom.pitch, stage.pitch, e);
      pose.fov = lerp(stageFrom.fov, stage.fov, e);
    }
    pose.roll = 0;
  }

  function firstPerson(dt, frame) {
    const v = g.local.view;
    const r = g.local.render;
    feelIn.speed = v.speed;
    feelIn.strafe = r.strafe;
    feelIn.onGround = v.onGround;
    feelIn.sprinting = v.sprinting;
    feelIn.sliding = v.sliding;
    feelIn.crouchT = v.crouchT;
    feelIn.ads = v.adsProgress;
    const f = feel.update(dt, frame.time, feelIn);
    const cos = Math.cos(v.yaw);
    const sin = Math.sin(v.yaw);
    pose.x = v.x + cos * f.right;
    pose.y = v.y + f.up;
    pose.z = v.z - sin * f.right;
    pose.yaw = v.yaw + f.yaw;
    pose.pitch = clamp(v.pitch + f.pitch, -CAMERA_PITCH_LIMIT, CAMERA_PITCH_LIMIT);
    // Leaning rolls the head into the lean (CONTRACT 7.6); `|| 0`: a view without a lean reads 0.
    pose.roll = f.roll + leanRoll(v.lean || 0);
    // The world is drawn with the world FOV (CONTRACT 7.6: adsFov of the setting at the chosen
    // zoom; the hip FOV on a scope gun) times the cosmetic kick of sprint, slide and shot.
    // LocalView.fov reports what is drawn and LocalView.scopeFov what a scope lens shows, both
    // with that kick, so whoever turns an angle into pixels (crosshair gap, scope tube) is exact
    // while it is on.
    pose.fov = r.worldFov * f.fovMul;
    v.fov = pose.fov;
    v.scopeFov = r.aimFov * f.fovMul;
    // The scope picture is the engine's lens pass, armed for this frame only: no other camera
    // mode arms it, so leaving the scope any way at all (death, a switch, the free camera) ends it.
    const amount = v.alive ? scopeOverlayAmount(WEAPONS[v.weaponId], v.adsProgress) : 0;
    if (amount > 0) ctx.engine?.setScopeLens?.(amount, v.scopeFov);
  }

  /**
   * How far the death camera can pull back from the pivot along `yaw` (the direction the body
   * "faces"; the camera goes the other way). Fills `arm` with the unit direction.
   */
  function deathReach(px, py, pz, yaw) {
    forwardFromYaw(fwd, yaw);
    let ox = -fwd.x * DEATH_BACK;
    let oy = DEATH_UP - DEATH_PIVOT_UP;
    let oz = -fwd.z * DEATH_BACK;
    const dist = Math.sqrt(ox * ox + oy * oy + oz * oz);
    ox /= dist;
    oy /= dist;
    oz /= dist;
    arm.x = ox;
    arm.y = oy;
    arm.z = oz;
    const world = ctx.world;
    if (!world) return dist;
    let reach = world.raycast(px, py, pz, ox, oy, oz, dist + DEATH_WALL_GAP, RAY.OBJECT, hit) ? Math.max(0.2, hit.t - DEATH_WALL_GAP) : dist;
    // The ray only knows what lies ON the line. Whatever is beside it (and the trim only the eye
    // cannot pass) must not end up against the lens either.
    while (reach > DEATH_NEAR) {
      const x = px + ox * reach;
      const y = py + oy * reach;
      const z = pz + oz * reach;
      // Everything but player clips (invisible: the camera never bumps into them).
      if (!world.overlapBox(x - DEATH_ELBOW, y - DEATH_ELBOW, z - DEATH_ELBOW, x + DEATH_ELBOW, y + DEATH_ELBOW, z + DEATH_ELBOW, SOLID.CLIP)) break;
      reach = Math.max(DEATH_NEAR, reach - DEATH_PULL_STEP);
    }
    return reach;
  }

  function deathCamera(dt, frame) {
    const r = g.local.render;
    const px = r.feetX;
    const py = r.feetY + DEATH_PIVOT_UP;
    const pz = r.feetZ;
    if (death.time === 0) {
      // Straight behind the body if there is room; with a wall at the player's back, the nearest side that has it.
      let bestYaw = death.backYaw;
      let best = -1;
      for (let i = 0; i < DEATH_SIDES.length; i++) {
        const yaw = death.backYaw + DEATH_SIDES[i];
        const reach = deathReach(px, py, pz, yaw);
        if (reach > best + 0.01) {
          best = reach;
          bestYaw = yaw;
        }
        if (reach >= DEATH_ROOM) break;
      }
      death.backYaw = bestYaw;
    }
    death.time += dt;
    const e = smoothstep(0, 1, clamp(death.time / DEATH_EASE_S, 0, 1));
    // Pulled in when something comes between the body and the camera.
    const reach = deathReach(px, py, pz, death.backYaw);
    pose.x = lerp(death.fromX, px + arm.x * reach, e);
    pose.y = lerp(death.fromY, py + arm.y * reach, e);
    pose.z = lerp(death.fromZ, pz + arm.z * reach, e);
    // Look at the body first, then turn to whoever did it (and keep following them).
    let tx = r.feetX;
    let ty = r.feetY + 0.5;
    let tz = r.feetZ;
    const info = g.deathInfo;
    const killer = info && info.killerId && info.killerId !== g.you ? g.getRemoteView(info.killerId) : null;
    if (killer) {
      const w = smoothstep(0, 1, clamp((death.time - DEATH_EASE_S) / DEATH_TURN_S, 0, 1));
      tx = lerp(tx, killer.x, w);
      ty = lerp(ty, killer.y + KILLER_AIM_UP, w);
      tz = lerp(tz, killer.z, w);
    }
    const dx = tx - pose.x;
    const dy = ty - pose.y;
    const dz = tz - pose.z;
    if (dx * dx + dy * dy + dz * dz > 1e-4) {
      const rate = 4 + 6 * e;
      death.yaw = wrapAngle(dampAngle(death.yaw, yawFromDir(dx, dz), rate, dt));
      death.pitch = damp(death.pitch, clamp(pitchFromDir(dx, dy, dz), -1.3, 1.3), rate, dt);
    }
    // What is left of an explosion still shakes the camera on its way out.
    feel.shake.update(dt);
    feel.shake.sample(frame.time, sway);
    pose.yaw = death.yaw + sway.yaw * 0.6;
    pose.pitch = death.pitch + sway.pitch * 0.6;
    pose.roll = lerp(death.fromRoll, 0, e) + sway.roll * 0.6;
    pose.fov = lerp(death.fromFov, DEATH_FOV, e);
  }

  function cinematic(frame) {
    const mapDef = ctx.mapDef;
    if (mapDef !== pathMap) {
      pathMap = mapDef;
      // Built from the map's own solids: the flight is clear of the scenery whatever the legs cross.
      path = mapDef ? createCinematicPath(mapDef.cinematic, { solids: mapDef.solids, bounds: mapDef.bounds }) : null;
    }
    if (!path) return false;
    path.sample(frame.time / path.duration, flight);
    cinematicSway(frame.time, sway);
    pose.x = flight.x + sway.x;
    pose.y = flight.y + sway.y;
    pose.z = flight.z + sway.z;
    pose.yaw = flight.yaw + sway.yaw;
    pose.pitch = flight.pitch + sway.pitch;
    pose.roll = sway.roll;
    pose.fov = CINEMATIC_FOV;
    return true;
  }

  /** Write the world camera for this frame. */
  function apply(dt, frame) {
    let ok = true;
    if (mode === 'free') {
      pose.x = free.x;
      pose.y = free.y;
      pose.z = free.z;
      pose.yaw = free.yaw;
      pose.pitch = free.pitch;
      pose.roll = 0;
      pose.fov = verticalFov(ctx.settings.get('fov'));
    } else if (mode === 'first') {
      firstPerson(dt, frame);
    } else if (mode === 'death') {
      deathCamera(dt, frame);
    } else if (mode === 'stage') {
      stageCamera(dt, frame);
    } else {
      ok = cinematic(frame);
    }
    if (!ok) return;
    pose.valid = true;
    const camera = ctx.engine?.camera;
    if (!camera) return;
    camera.position.set(pose.x, pose.y, pose.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(pose.pitch, pose.yaw, pose.roll);
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  return {
    feel,
    pose,
    decide,
    apply,
    getMode: () => mode,
    setFree(next) {
      free = next ? { x: next.x, y: next.y, z: next.z, yaw: next.yaw || 0, pitch: next.pitch || 0 } : null;
    },
    /**
     * The stage shot (CONTRACT 7.6), or null to leave the stage. A new shot while the stage is on
     * screen eases there over STAGE_EASE_S from wherever the camera is; the first one cuts. The
     * same shot again changes nothing; a shot with a field that is not a finite number is null.
     */
    setStage(shot) {
      const next = stageShot(shot);
      if (!next) {
        stage = null;
        return;
      }
      if (stage && sameShot(stage, next)) return;
      if (mode === 'stage' && stage && pose.valid) {
        stageFrom.x = pose.x;
        stageFrom.y = pose.y;
        stageFrom.z = pose.z;
        stageFrom.yaw = pose.yaw;
        stageFrom.pitch = pose.pitch;
        stageFrom.fov = pose.fov;
        stageT = 0;
      } else {
        stageT = STAGE_EASE_S;
      }
      stage = next;
    },
    /** The stage shot the rig holds (a copy is not made: read-only). */
    getStage: () => stage,
    /** Signed side of a world point relative to the camera: +1 right, -1 left (0 straight ahead / behind). */
    sideOf(x, z) {
      const dx = x - pose.x;
      const dz = z - pose.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 1e-4) return 0;
      return (dx * Math.cos(pose.yaw) - dz * Math.sin(pose.yaw)) / len;
    },
    /** How far in front (+1) or behind (-1) a world point is. */
    frontOf(x, z) {
      const dx = x - pose.x;
      const dz = z - pose.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 1e-4) return 1;
      return (-dx * Math.sin(pose.yaw) - dz * Math.cos(pose.yaw)) / len;
    },
  };
}
