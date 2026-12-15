// The only writer of the world camera (CONTRACT 7.6). Modes: the menu
// cinematic (a spline through the map's shots), first person (the eye plus the
// cosmetic layers of cameraFeel.js), the death camera (eases out of the body
// to a third-person view, then turns to the killer), spectating a living
// teammate (the remote eye of `ctx.spectateId`, chosen by the HUD while dead),
// the killcam's replay (the killer's eye, game/killcam.js; a sub-mode of the
// death) and the fixed free camera.

import { PITCH_LIMIT, RAY, SOLID, demolitionSite } from '../../../shared/constants.js';
import { eyeHeight, leanOffset } from '../../../shared/pose.js';
import { lerp, clamp, smoothstep, dampAngle, damp, wrapAngle, yawFromDir, pitchFromDir, forwardFromYaw } from '../../../shared/math.js';
import { verticalFov } from '../../../shared/ballistics.js';
import { aimFeel, scopeOverlayFor, scopeAlpha } from '../../../shared/aimFeel.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { leanRoll } from '../../../shared/pose.js';
import { createCameraFeel, cinematicSway, cinematicSwayLoop } from './cameraFeel.js';
import { createCinematicPath } from './cinematicPath.js';
import { createSpectatorCams } from './spectatorCams.js';
import { SLOWMO } from './slowmo.js';
import { FINALE_DRIFT } from './outcomeMoment.js';

const CINEMATIC_FOV = 50;
/** The outcome moment's push-in: the lens draws in while the time is bent (CONTRACT 7.5). */
const FINALE_FOV = 42;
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
/**
 * A clear view (firstrun-2): this much open air round the lens there (not half the frame a wall at
 * grazing range), and the ground DEATH_FRAME either side of the body in sight (no wall end across the frame).
 */
const DEATH_CLEAR = 0.6;
const DEATH_FRAME = 1;
/** Directions tried around the body, as offsets from "straight behind": nearest first. */
const DEATH_SIDES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI];
/**
 * The first frame is this far along the pull-back line (less where there is less room), never in the eye:
 * the corpse that takes the player's place has its head round the eye (firstrun-2).
 */
const DEATH_START = 1.2;
/** Seconds after the ease over which the view turns from the body to the killer. */
const DEATH_TURN_S = 0.9;
/** The turn holds only while the killer is in sight (checked every 4th frame), eased in and out at this rate. */
const DEATH_SIGHT_RATE = 3;
/** Nor while the killer stands this close to the lens (horizontally). */
const DEATH_KILLER_NEAR = 1.5;
const KILLER_AIM_UP = 1.3;
/** The camera may tip a little past the aim limit (punch at a steep angle), never over the pole. */
const CAMERA_PITCH_LIMIT = PITCH_LIMIT + 0.012;

/** @param {any} g shared game state */
export function createCameraRig(g) {
  const ctx = g.ctx;
  const feel = createCameraFeel();
  const specCams = createSpectatorCams();
  const feelIn = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads: 0 };
  const hit = createRayHit();
const floorHit = createRayHit();
const DEATH_FLOOR_CLEAR = 0.35;

/** Prevent death/killcam cameras from dipping below the floor on slopes, stairs or low replays. */
function clampAboveGround(pose, world) {
  if (world && world.groundAt(pose.x, pose.y + 1.5, pose.z, 4.0, floorHit, RAY.OBJECT)) {
    // A hit at the ray's own start (t 0) is the solid the camera is inside or under, never the floor
    // below it: lifting to it put a killcam 1.85 m up, a hull over the scene (killcam-check, 12).
    if (floorHit.t <= 1e-3) return;
    const minY = floorHit.y + DEATH_FLOOR_CLEAR;
    if (pose.y < minY) pose.y = minY;
  }
}
  const fwd = { x: 0, y: 0, z: -1 };
  const arm = { x: 0, y: 0, z: 0 };
  const flight = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const sway = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
  /** The pose written last: where the camera IS (near-miss tests, explosion distance, audio fallbacks). */
  const pose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: CINEMATIC_FOV, valid: false };
  /** @type {{x:number, y:number, z:number, yaw:number, pitch:number}|null} */
  let free = null;
  /** @type {'cinematic'|'first'|'death'|'spectate'|'replay'|'finale'|'free'} */
  let mode = 'cinematic';
  let path = null;
  let pathMap = null;
  /** A flyover render (tools/flyover) pins the cinematic to this phase of a lap this long; null: the clock flies it. */
  let pinnedPhase = null;
  let pinnedLap = 0;
  const death = { time: 0, fromX: 0, fromY: 0, fromZ: 0, fromFov: DEATH_FOV, fromRoll: 0, yaw: 0, pitch: 0, backYaw: 0, sight: 0, seen: false, frame: 0 };
  /** The outcome moment's camera (CONTRACT 7.5): where on the map's flight it is, and whether it is set. */
  const finale = { phase: 0, ready: false, clock: 0 };

  /**
   * The living teammate the HUD is spectating (`ctx.spectateId`, set by the HUD's spectate widget
   * and cleared on respawn), as its interpolated remote view; null when there is none to ride:
   * no target, the target is the local player, dead or gone, or not a teammate. Deathmatch has no
   * teammates (both teams 0), so nobody is spectated there.
   * @returns {any|null}
   */
  function spectateView() {
    const id = ctx.spectateId | 0;
    if (!id || id === g.you || typeof g.getRemoteView !== 'function') return null;
    const v = g.getRemoteView(id);
    if (!v || !v.alive) return null;
    if (typeof g.getTeamOf === 'function') {
      const mine = g.getTeamOf(g.you) || 0;
      const theirs = g.getTeamOf(id) || 0;
      if (mine && theirs) return mine === theirs ? v : null;
      return v.enemy === false ? v : null;
    }
    return v;
  }

  function decideMode() {
    if (free) return 'free';
    const state = ctx.app.getState();
    const local = g.local;
    // The outcome moment (CONTRACT 7.5): the map's own flight over the frozen battlefield.
    if (g.killcam?.finaleActive?.()) return 'finale';
    if ((state === 'preround' || state === 'live') && g.killcam?.viewing()) return 'replay';
    // Dead and spectating a living teammate (Demolition elimination, or between deathcam and
    // respawn): their eye replaces the corpse view; the killcam above still plays first.
    if ((state === 'preround' || state === 'live') && local.hasEntity() && !local.cur.alive && spectateView()) return 'spectate';
    if ((state === 'preround' || state === 'live') && local.hasEntity()) return local.cur.alive ? 'first' : 'death';
    return 'cinematic';
  }

  /** Pick the mode for this frame (before the local view is computed). */
  function decide() {
    const next = decideMode();
    if (next === mode) return mode;
    // The outcome moment starts its flight afresh (a cut to the map's own shot near the player).
    if (next === 'finale') finale.ready = false;
    // Back from the replay the death camera goes on where it was (a hard cut, never an ease out of the killer's eye).
    if (next === 'death' && mode !== 'replay') {
      death.time = 0;
      death.fromX = pose.x;
      death.fromY = pose.y;
      death.fromZ = pose.z;
      death.fromFov = pose.fov;
      death.fromRoll = pose.roll;
      death.yaw = pose.yaw;
      death.pitch = pose.pitch;
      death.backYaw = g.local.getYaw();
      death.sight = 0;
      death.frame = 0;
    } else if (next === 'first') {
      feel.reset();
    }
    mode = next;
    return mode;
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
    // The player's aim feel, every frame: a change in Settings applies to the next shot.
    const look = aimFeel(ctx.settings?.get?.('aimFeel'));
    feel.setAimFeel(look);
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
    // Its strength is the aim feel's: the overlay itself in Classic, twice it (opaque from 0.5) in Steady.
    const amount = v.alive ? scopeAlpha(scopeOverlayFor(WEAPONS[v.weaponId], v.adsProgress, look), look) : 0;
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
      // Straight behind the body if there is room and a clear view (open air round the lens); else the
      // nearest side that has both; else the nearest with room; with none, the longest reach.
      let bestYaw = death.backYaw;
      let best = -1;
      let roomYaw = NaN;
      const world = ctx.world;
      for (let i = 0; i < DEATH_SIDES.length; i++) {
        const yaw = death.backYaw + DEATH_SIDES[i];
        const reach = deathReach(px, py, pz, yaw);
        if (reach >= DEATH_ROOM) {
          const x = px + arm.x * reach;
          const y = py + arm.y * reach;
          const z = pz + arm.z * reach;
          const sx = Math.cos(yaw) * DEATH_FRAME;
          const sz = -Math.sin(yaw) * DEATH_FRAME;
          if (!world || (!world.overlapBox(x - DEATH_CLEAR, y - DEATH_CLEAR, z - DEATH_CLEAR, x + DEATH_CLEAR, y + DEATH_CLEAR, z + DEATH_CLEAR, SOLID.CLIP) && world.sightLine(x, y, z, px + sx, py, pz + sz) && world.sightLine(x, y, z, px - sx, py, pz - sz))) {
            roomYaw = NaN;
            bestYaw = yaw;
            break;
          }
          if (roomYaw !== roomYaw) roomYaw = yaw;
        }
        if (reach > best + 0.01) {
          best = reach;
          bestYaw = yaw;
        }
      }
      death.backYaw = roomYaw === roomYaw ? roomYaw : bestYaw;
      const start = Math.min(deathReach(px, py, pz, death.backYaw), DEATH_START);
      death.fromX = px + arm.x * start;
      death.fromY = py + arm.y * start;
      death.fromZ = pz + arm.z * start;
    }
    death.time += dt;
    const e = smoothstep(0, 1, clamp(death.time / DEATH_EASE_S, 0, 1));
    // Pulled in when something comes between the body and the camera.
    const reach = deathReach(px, py, pz, death.backYaw);
    pose.x = lerp(death.fromX, px + arm.x * reach, e);
    pose.y = lerp(death.fromY, py + arm.y * reach, e);
    pose.z = lerp(death.fromZ, pz + arm.z * reach, e);
    clampAboveGround(pose, ctx.world);
    // Look at the body first, then turn to whoever did it (and keep following them).
    let tx = r.feetX;
    let ty = r.feetY + 0.5;
    let tz = r.feetZ;
    const info = g.deathInfo;
    const killer = info && info.killerId && info.killerId !== g.you ? g.getRemoteView(info.killerId) : null;
    if (killer) {
      // Only a killer the camera can see: one behind a wall leaves it on the body, never on the wall; one
      // at the lens (not drawn there, 9.9) too, or a killer who walks through it would whip it round.
      if ((death.frame++ & 3) === 0) {
        death.seen = Math.hypot(killer.x - pose.x, killer.z - pose.z) > DEATH_KILLER_NEAR && (!ctx.world || ctx.world.sightLine(pose.x, pose.y, pose.z, killer.x, killer.y + KILLER_AIM_UP, killer.z));
      }
      death.sight = damp(death.sight, death.seen ? 1 : 0, DEATH_SIGHT_RATE, dt);
      const w = smoothstep(0, 1, clamp((death.time - DEATH_EASE_S) / DEATH_TURN_S, 0, 1)) * death.sight;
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

  /** The spectated teammate's eye or director cam (first, orbit, free, objective). */
  function spectateCamera() {
    const v = spectateView();
    if (!v && specCams.getMode() === 'first') return false;
    if (specCams.getMode() === 'first' && v) {
      leanOffset(arm, v.yaw || 0, v.lean || 0);
      pose.x = v.x + arm.x;
      pose.y = v.y + eyeHeight(v.crouchT || 0);
      pose.z = v.z + arm.z;
      pose.yaw = v.yaw || 0;
      pose.pitch = clamp(v.pitch || 0, -CAMERA_PITCH_LIMIT, CAMERA_PITCH_LIMIT);
      pose.roll = leanRoll(v.lean || 0);
      pose.fov = verticalFov(ctx.settings?.get?.('fov') || 90);
      return true;
    }
    const bomb = ctx.game?.getBombState?.();
    const site = ctx.game?.getSiteState?.() || demolitionSite(ctx.mapDef, ctx.game?.getRound?.() || 1);
    const objective = bomb?.state === 'planted'
      ? { x: bomb.x, y: bomb.y || 0, z: bomb.z }
      : site && Array.isArray(site.min)
        ? { x: (site.min[0] + site.max[0]) / 2, y: 0, z: (site.min[1] + site.max[1]) / 2 }
        : null;
    const eyeTarget = v ? { ...v, y: v.y + eyeHeight(v.crouchT || 0), feetY: v.y } : null;
    specCams.applyPose(pose, { target: eyeTarget, objective, world: ctx.world });
    clampAboveGround(pose, ctx.world);
    pose.fov = verticalFov(ctx.settings?.get?.('fov') || 90);
    return true;
  }

  /** The flight through the loaded map's shots (built once per map). */
  function currentPath() {
    const mapDef = ctx.mapDef;
    if (mapDef !== pathMap) {
      pathMap = mapDef;
      // Built from the map's own solids: the flight is clear of the scenery whatever the legs cross.
      path = mapDef ? createCinematicPath(mapDef.cinematic, { solids: mapDef.solids, bounds: mapDef.bounds }) : null;
    }
    return path;
  }

  function cinematic(frame) {
    if (!currentPath()) return false;
    if (pinnedPhase !== null) {
      // A flyover render: the phase of the lap, and a sway that closes over the lap with it.
      path.sample(pinnedPhase, flight);
      cinematicSwayLoop(pinnedPhase, pinnedLap, sway);
    } else {
      path.sample(frame.time / path.duration, flight);
      cinematicSway(frame.time, sway);
    }
    pose.x = flight.x + sway.x;
    pose.y = flight.y + sway.y;
    pose.z = flight.z + sway.z;
    pose.yaw = flight.yaw + sway.yaw;
    pose.pitch = flight.pitch + sway.pitch;
    pose.roll = sway.roll;
    pose.fov = CINEMATIC_FOV;
    return true;
  }


  /**
   * The outcome moment's camera (CONTRACT 7.5): the map's own flight, cut to the shot nearest the
   * player and drifting slowly over the frozen battlefield. It is the flight the menu flies, so the
   * shot is one the map was drawn for and nothing stands in the lens.
   */
  function finaleCamera(dt, frame) {
    const path = currentPath();
    if (!path) return false;
    if (!finale.ready) {
      finale.ready = true;
      finale.phase = finalePhase();
      finale.clock = 0;
    }
    // The slow-motion beat (CONTRACT 7.5): the world's own clock, which the outcome moment bends.
    const scale = frame && Number.isFinite(frame.scale) ? frame.scale : 1;
    const step = dt * scale;
    finale.clock += step;
    // The drift: a slow crane (FINALE_DRIFT metres a second), not the menu's lap.
    finale.phase = (finale.phase + (step * FINALE_DRIFT) / Math.max(1, path.length)) % 1;
    path.sample(finale.phase, flight);
    cinematicSway(finale.clock, sway);
    pose.x = flight.x + sway.x;
    pose.y = flight.y + sway.y;
    pose.z = flight.z + sway.z;
    pose.yaw = flight.yaw + sway.yaw;
    pose.pitch = flight.pitch + sway.pitch;
    pose.roll = sway.roll;
    // The lens draws in as the time comes down, and opens as it comes back.
    const bend = scale >= 1 ? 0 : Math.min(1, (1 - scale) / (1 - SLOWMO.RATE));
    pose.fov = lerp(CINEMATIC_FOV, FINALE_FOV, bend);
    return true;
  }

  /** The point of the flight nearest the player: the moment cuts there and drifts on. */
  function finalePhase() {
    const path = currentPath();
    if (!path) return 0;
    const v = g.local?.view;
    const px = v ? v.x : 0;
    const pz = v ? v.z : 0;
    let best = 0;
    let bestD = Infinity;
    const probe = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
    for (let i = 0; i < 48; i++) {
      const phase = i / 48;
      if (!path.sample(phase, probe)) continue;
      const dx = probe.x - px;
      const dz = probe.z - pz;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = phase;
      }
    }
    return best;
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
    } else if (mode === 'spectate') {
      ok = spectateCamera();
    } else if (mode === 'replay') {
      g.killcam.cameraPose(pose);
      clampAboveGround(pose, ctx.world);
    } else if (mode === 'finale') {
      ok = finaleCamera(dt, frame);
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
     * Flyover renders (tools/flyover, `game.flyover`): pin the cinematic camera to `phase` (0..1, wraps)
     * of its lap, swaying as if the lap took `lapSeconds`; null hands it back to the clock.
     * @param {number|null} phase @param {number} [lapSeconds]
     */
    setCinematicPhase(phase, lapSeconds) {
      const p = Number(phase);
      pinnedPhase = phase === null || phase === undefined || !Number.isFinite(p) ? null : p;
      pinnedLap = Number(lapSeconds) > 0 ? Number(lapSeconds) : currentPath()?.duration || 40;
    },
    /** The loaded map's flight: seconds per lap at the menu's pace, path length, cuts (null without a map). */
    cinematicLap() {
      const p = currentPath();
      return p ? { duration: p.duration, length: p.length, cuts: p.cuts } : null;
    },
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
    /** Cycle spectator camera mode ('first' | 'orbit' | 'free' | 'objective'). */
    cycleSpectateCam: () => specCams.cycleMode(),
    getSpectateCamMode: () => specCams.getMode(),
  };
}
