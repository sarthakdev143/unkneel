// The local player on the client (CONTRACT 7.5): mouse look and recoil on the
// view angles, the fixed step that builds a cmd and predicts with it, the one
// input message per frame, reconciliation against snapshots with a decaying
// render error, and the render-time LocalView. The rules themselves live in
// aim.js (view angles) and prediction.js (cmd ring, replay).

import { EV } from '../../../shared/events.js';
import { DT, PHASE, MAX_STEPS_PER_FRAME, MAX_CMDS_PER_MESSAGE, HIT_KIND } from '../../../shared/constants.js';
import { lerp, smoothstep } from '../../../shared/math.js';
import { currentSpread } from '../../../shared/sim/weaponSim.js';
import { copyPlayerState, heldGunDef, heldWeaponId } from '../../../shared/playerState.js';
import { createSimEventEmitter } from '../../../shared/simEvents.js';
import { encodeInput } from '../../../shared/protocol.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { recoilKick, verticalFov, adsFov } from '../../../shared/ballistics.js';
import { eyeHeight, leanOffset } from '../../../shared/pose.js';
import { scopeOverlayFor, scopeAlpha } from '../../../shared/aimFeel.js';
import { createPrediction, RECONCILE } from './prediction.js';
import { createAim, lookScale, recoveryDelay } from './aim.js';
import { clipShotOnPlayers, createClipResults } from './tracerClip.js';

/** Time constant of the reconciliation error (CONTRACT 7.5). */
const ERROR_TIME = 0.1;
/** Time constant of the eye offset that glides over steps and ramps. */
const STEP_SMOOTH_TIME = 0.09;
/** An error larger than this is a teleport: it is not smoothed. */
const ERROR_SNAP = 2;
/**
 * RISE: the camera's drop to the knees takes this long (an ease-out from wherever the eye was),
 * with a little give of KNEEL_DIP at its middle, so the knee meets the ground. The sim's own crouch
 * blend is faster (CROUCH_TIME); only the picture is slowed down.
 */
export const KNEEL_DROP_TIME = 0.25;
const KNEEL_DIP = 0.045;

/** @param {any} g shared game state (see game/index.js) */
export function createLocalPlayer(g) {
  const ctx = g.ctx;
  const pred = createPrediction();
  const aim = createAim();
  const cur = pred.cur;
  const prev = pred.prev;
  const sendList = [];
  const look = { dx: 0, dy: 0 };
  const kick = { pitch: 0, yaw: 0 };
  const clip = createClipResults();
  let acc = 0;
  let errX = 0;
  let errY = 0;
  let errZ = 0;
  let stepOffset = 0;
  /** The FOV the aim maths uses: hip to the chosen zoom, without cosmetic kicks. */
  let aimFov = 60;
  let frameNow = 0;
  /** @type {import('../../../shared/types.js').LocalView} */
  const view = {
    active: false, alive: false, firstPerson: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60, scopeFov: 60, speed: 0,
    adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: 'kr7', health: 0, lean: 0, downed: false,
  };
  /** RISE: seconds since the drop to the knees (-1: not down), and the eye's crouch amount at the drop. */
  let kneelAge = -1;
  let kneelFrom = 0;
  /**
   * Render-time values only the camera rig needs: `worldFov` is the FOV the world is drawn with
   * (the hip FOV on a scopeOverlay gun, else the aim FOV), `aimFov` the one a scope lens shows
   * (both before the cosmetic kicks).
   */
  const render = { feetX: 0, feetY: 0, feetZ: 0, strafe: 0, worldFov: 60, aimFov: 60 };
  /** The lean eye offsets of the two states updateView blends. */
  const _leanA = { x: 0, y: 0, z: 0 };
  const _leanB = { x: 0, y: 0, z: 0 };
  /**
   * Dev counters next to the predictor's own (`game.netstats`). `hitches` counts frames so long
   * that fixed steps had to be dropped: each one starves the server of cmds and is the usual
   * cause of a correction that is not a join, a death or a respawn. `corrSizes` counts the
   * corrections the player can see, by how far they moved the picture: under 1 cm, 10 cm, 50 cm,
   * 2 m, and the snaps above that.
   */
  const stats = { maxError: 0, snaps: 0, cmds: 0, dropped: 0, hitches: 0, corrSizes: [0, 0, 0, 0, 0] };

  /** PRED events on their way to the bus: local shots are clipped on enemies first. */
  function emitLocal(name, payload) {
    if (name === EV.LOCAL_FIRE) {
      clipShotOnPlayers(payload, g.remotes.views, clip);
      g.counters.shots += 1;
    } else if (name === EV.FOOTSTEP) {
      g.rig.feel.onFootstep(payload.kind);
    } else if (name === EV.LOCAL_MELEE) {
      // The strike guesses what it meets (meleeFeel.js): the kick lands now, and the viewmodel's
      // hit-stop reads the guess as `hit` (audio: `hit` and `surface`), a round trip before the
      // server's answer.
      payload.kind = cur.meleeKind;
      if (payload.stage === 'start') {
        g.melee.onStart(cur);
        payload.hit = HIT_KIND.NONE;
        payload.surface = '';
      } else {
        payload.hit = g.melee.onStrike(cur);
        payload.surface = g.melee.strikeSurface();
      }
    }
    g.emit(name, payload);
  }
  const emitter = createSimEventEmitter(emitLocal);

  // Gun Game's slot is the rung the server has told us (prediction.setGunRung), never the
  // predicted `cur.slot`. A reconcile that holsters back to the old gun would otherwise
  // keep asking for it. The rung event arrives after that snapshot's reconcile.
  g.events.on(EV.MATCH_INCOMING, (p) => {
    pred.setGunRung(p && p.match && p.match.mode === 'gungame' ? 1 : 0);
  });
  g.events.on(EV.GUN_RUNG, (p) => {
    if (p && p.playerId === g.you) pred.setGunRung(p.rung);
  });
  g.events.on(EV.MATCH_CLOSED, () => {
    pred.setGunRung(0);
  });

  /**
   * The gun the aim maths reads (recoil recovery, the ADS zoom): the one in the hands, or with the
   * knife out the last one held, whose kick is still being recovered (the knife never aims, so its
   * ADS progress is 0 and the zoom is the hip FOV).
   */
  let aimGun = WEAPONS.kr7;
  const aimDef = () => {
    const def = heldGunDef(cur);
    if (def) aimGun = def;
    return aimGun;
  };
  const hipFov = () => verticalFov(ctx.settings.get('fov'));
  /** The aim FOV at an ADS progress: hip to the zoom step chosen for the gun (scopeZoom.js). */
  function aimFovAt(ads) {
    const def = aimDef();
    return adsFov(hipFov(), def, ads, g.scopeZoom.zoomFor(def));
  }

  /** Forget interpolation and smoothing: the next frame draws exactly `cur`. */
  function resetRender() {
    copyPlayerState(prev, cur);
    errX = errY = errZ = 0;
    stepOffset = 0;
  }

  function reset() {
    pred.drop();
    acc = 0;
    resetRender();
    view.active = false;
    view.alive = false;
    view.downed = false;
    kneelAge = -1;
    view.firstPerson = false;
  }

  /** Take a full state as the truth (offline spawn, teleport). */
  function adopt(state) {
    pred.adopt(state);
    resetRender();
  }

  /** Snapshot `self` at `ack` (CONTRACT 7.5, reconciliation). */
  function reconcile(self, ack) {
    const state = ctx.app.getState();
    const predicting = state === 'preround' || state === 'live';
    const result = pred.reconcile(self, ack, ctx.world, predicting);
    if (result === RECONCILE.ADOPTED) {
      resetRender();
    } else if (result === RECONCILE.CORRECTED) {
      const c = pred.correction;
      if (c.respawned || !predicting) {
        resetRender();
        return;
      }
      const moved = Math.hypot(c.dx, c.dy, c.dz);
      stats.corrSizes[moved < 0.01 ? 0 : moved < 0.1 ? 1 : moved < 0.5 ? 2 : moved <= ERROR_SNAP ? 3 : 4] += 1;
      // Keep the picture where it was and let the difference bleed away.
      errX += c.dx;
      errY += c.dy;
      errZ += c.dz;
      const size = Math.hypot(errX, errY, errZ);
      if (size > stats.maxError) stats.maxError = size;
      if (size > ERROR_SNAP) {
        errX = errY = errZ = 0;
        stats.snaps += 1;
      }
    }
  }

  /** Frame step b: mouse look and recoil on the view angles. */
  function applyLook(dt) {
    ctx.input.consumeLook(look);
    const settings = ctx.settings;
    const alive = pred.hasEntity() && cur.alive;
    const ads = alive ? view.adsProgress : 0;
    // Taken afresh: a zoom step chosen since the last frame applies to this look.
    aimFov = aimFovAt(ads);
    const def = aimDef();
    // A scope gun's world stays at the hip FOV until the lens fades in, so the mouse follows the lens
    // as it is drawn (the aim feel's), not the ADS progress.
    const feel = g.feel();
    const blend = def.scopeOverlay ? scopeAlpha(scopeOverlayFor(def, ads, feel), feel) : ads;
    const scale = lookScale(settings.get('sensitivity'), settings.get('adsSensitivity'), hipFov(), aimFov, blend);
    aim.look(look.dx, look.dy, scale, !!settings.get('invertY'));
    aim.update(dt, def.recoil.recovery, recoveryDelay(def.fireInterval));
  }

  function fixedStep(frame) {
    // Always read the devices, so a press made while input is gated cannot fire later.
    const buttons = ctx.input.getButtons();
    // Gun Game's ladder slot is applied inside the predictor from the authoritative rung.
    const slot = ctx.input.getDesiredSlot();
    const cmd = pred.step(ctx.world, aim.getYaw(), aim.getPitch(), frame.renderTime, buttons, slot, g.phase === PHASE.LIVE);
    const out = pred.out;
    stepOffset -= out.stepY;
    if (out.fired) {
      const def = WEAPONS[out.shot.weapon];
      recoilKick(kick, def, out.shot.burstIndex, out.shot.seed, cur.adsProgress, cur.crouched);
      aim.kick(kick.pitch, kick.yaw);
      // Drawn only: the aim feel shapes the camera's punch, never the kick above.
      g.rig.feel.setAimFeel(g.feel());
      g.rig.feel.onShot(def.recoil.punch, cur.adsProgress, out.shot.seed, def.fireInterval);
    }
    if (out.landed) g.rig.feel.onLand(out.landSpeed);
    emitter.emitStep(out, prev, cur, ctx.world);
    // The beats of a reload nudge the drawn camera (reloadFeel.js): read only.
    g.reloadFeel?.onStep(prev, cur, heldWeaponId(cur));
    if (g.authority) {
      g.authority.afterStep(out, clip, frameNow);
    } else {
      if (out.thrown) g.grenades.launchPredicted(out.throwAction, cur.id, frameNow);
      g.grenades.step(ctx.world, frameNow, null);
    }
    stats.cmds += 1;
    if (sendList.length < MAX_CMDS_PER_MESSAGE) sendList.push(cmd);
  }

  /** Frame steps c and d: fixed steps, one input message, alpha. */
  function step(dt, frame) {
    const state = frame.state;
    if (!pred.hasEntity() || !ctx.world || (state !== 'preround' && state !== 'live')) {
      acc = 0;
      frame.alpha = 1;
      return;
    }
    frameNow = frame.now;
    acc += dt;
    sendList.length = 0;
    let n = 0;
    while (acc >= DT && n < MAX_STEPS_PER_FRAME) {
      fixedStep(frame);
      acc -= DT;
      n++;
    }
    if (acc > DT) {
      // More than a tick still owed after the cap: drop the backlog.
      stats.dropped += Math.floor(acc / DT);
      stats.hitches += 1;
      acc %= DT;
    }
    if (sendList.length > 0 && !g.offline) ctx.net?.send(encodeInput(sendList, sendList.length));
    frame.alpha = acc / DT;
  }

  /** Frame step e: the render-time view of the local player. */
  function updateView(dt, frame) {
    const has = pred.hasEntity();
    view.active = has;
    view.yaw = aim.getYaw();
    view.pitch = aim.getPitch();
    if (!has) {
      view.alive = false;
      view.downed = false;
      view.firstPerson = false;
      return view;
    }
    const decay = Math.exp(-dt / ERROR_TIME);
    errX *= decay;
    errY *= decay;
    errZ *= decay;
    stepOffset *= Math.exp(-dt / STEP_SMOOTH_TIME);
    const a = frame.alpha;
    const crouchT = lerp(prev.crouchT, cur.crouchT, a);
    const ads = cur.alive ? lerp(prev.adsProgress, cur.adsProgress, a) : 0;
    aimFov = aimFovAt(ads);
    const vx = lerp(prev.vx, cur.vx, a);
    const vz = lerp(prev.vz, cur.vz, a);
    render.feetX = lerp(prev.x, cur.x, a) + errX;
    render.feetY = lerp(prev.y, cur.y, a) + errY;
    render.feetZ = lerp(prev.z, cur.z, a) + errZ;
    render.strafe = vx * Math.cos(view.yaw) - vz * Math.sin(view.yaw);
    render.aimFov = aimFov;
    // A scope gun's zoom is the lens's alone (engine.setScopeLens): its world never zooms, so
    // nothing has to zoom back out when the scope comes down.
    render.worldFov = aimDef().scopeOverlay ? hipFov() : aimFov;
    view.alive = cur.alive;
    view.firstPerson = cur.alive && g.rig.getMode() === 'first';
    // The lean (CONTRACT 5.2 rule 14): each state's own eye offset, from its own yaw, lerped, so at
    // alpha 1 the camera eye is getEyePos(cur) (plus the crouch easing and step smoothing below).
    leanOffset(_leanA, prev.yaw, prev.lean);
    leanOffset(_leanB, cur.yaw, cur.lean);
    view.lean = cur.alive ? lerp(prev.lean, cur.lean, a) : 0;
    view.x = render.feetX + lerp(_leanA.x, _leanB.x, a);
    // The eye eases in and out of a crouch instead of moving at the sim's constant rate.
    let crouchEye = smoothstep(0, 1, crouchT);
    let dip = 0;
    const downed = cur.alive && cur.downed;
    if (downed) {
      // RISE: the drop to the knees, over KNEEL_DROP_TIME from wherever the eye was.
      if (kneelAge < 0) {
        kneelAge = 0;
        kneelFrom = view.downed ? 1 : smoothstep(0, 1, prev.crouchT);
      } else kneelAge += dt;
      const k = Math.min(1, kneelAge / KNEEL_DROP_TIME);
      const ease = 1 - (1 - k) * (1 - k) * (1 - k);
      crouchEye = kneelFrom + (1 - kneelFrom) * ease;
      dip = KNEEL_DIP * Math.sin(Math.PI * k) * (1 - kneelFrom);
    } else {
      kneelAge = -1;
    }
    view.downed = downed;
    view.y = render.feetY + eyeHeight(crouchEye) - dip + stepOffset + lerp(_leanA.y, _leanB.y, a);
    view.z = render.feetZ + lerp(_leanA.z, _leanB.z, a);
    view.fov = render.worldFov;
    view.scopeFov = aimFov;
    view.speed = Math.sqrt(vx * vx + vz * vz);
    view.adsProgress = ads;
    view.crouchT = crouchT;
    view.onGround = cur.onGround;
    view.sprinting = cur.sprinting;
    view.sliding = cur.sliding;
    view.weaponId = heldWeaponId(cur);
    view.health = cur.health;
    return view;
  }

  return {
    cur,
    view,
    render,
    stats,
    predStats: pred.stats,
    reset,
    adopt,
    resetRender,
    reconcile,
    applyLook,
    step,
    updateView,
    hasEntity: () => pred.hasEntity(),
    getSeq: () => pred.getSeq(),
    getSpread: () => (pred.hasEntity() && cur.alive ? currentSpread(cur) : 0),
    getYaw: () => aim.getYaw(),
    getPitch: () => aim.getPitch(),
    setAngles: (yaw, pitch) => aim.setAngles(yaw, pitch),
    /** A tab that was hidden owes no fixed steps. */
    dropBacklog() {
      acc = 0;
    },
  };
}
