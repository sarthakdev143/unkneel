// ctx.viewmodel (CONTRACT 9.8): the first-person rig. Arms and weapon live in
// engine.viewScene as children of engine.viewCamera and are drawn with their
// own FOV after the world, so they never clip into walls.
//
// Each frame: sample the predicted state (sample.js) -> continuous motion
// layers (layers.js) and recoil springs (recoil.js) -> the action in progress
// (actions.js, reloads.js) -> one gun frame in camera space -> parts, hands
// and props placed on it -> arms solved (arms.js). Whatever cannot be seen in
// a frame (a weapon lowered under the view, the rounds of a seated magazine)
// is not drawn: the rig stays inside its draw budget with a prop in the hand.
//
// With the knife in the hands (weapon 3) no gun is drawn: the knife's own
// choreography poses the right hand, the motion layers and stance move the
// knife as one transform, and the blade leaves a trail through a cut. A local
// strike confirmed to have landed (EV.MELEE) holds the view's animation clock
// for HIT_STOP_MS (hitStop.js), the blade quivering in the target; a kill with the knife adds the
// finisher. Consecutive slashes alternate forehand and backhand (the side is the game's,
// game.getKnifeSide, latched at each swing's start); after a forehand the knife waits in its
// finish, ready to cut back, then goes home (createKnifeRest).

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { HIT_KIND, MELEE_KIND } from '../../../shared/constants.js';
import { WEAPONS, meleeParams, heldWeaponFromWire } from '../../../shared/weapons.js';
import { aimFeel } from '../../../shared/aimFeel.js';
import { isHeavy, HEAVY_STIFF } from '../../../shared/gunFeel.js';
import { createArms, RIGHT, LEFT } from './arms.js';
import { createWeaponRig } from './weaponRig.js';
import { createSample, sampleState, ACT } from './sample.js';
import { createLayers } from './layers.js';
import { createRecoil } from './recoil.js';
import { createActions, knifeElbow, knifeBlade, knifeTrailWindow, KNIFE_CONTACT, KNIFE_PIVOT, INSPECT_TIME } from './actions.js';
import { createActionPose, resetActionPose, createCrossFade } from './choreo.js';
import { createSpentCases } from './spentCases.js';
import { createSwapBlend } from './swapBlend.js';
import { oldKnife, oldKnifeCode, newKnife, setNewKnife, setOldKnife } from '../core/knifeStyle.js';
import { createKnifeTrail, TRAIL_POINTS } from './knifeTrail.js';
import { frame, frameBlend, frameMul, quatFromYXZ, smooth, clamp01, lerp, DEG } from './mathx.js';
import { HIP_FOV, KNIFE_TUNE } from './tuning.js';

/** Depth at which first-person points are handed to the world scene (CONTRACT 9.8). */
const WORLD_DEPTH = 1.2;
const PROP_IDS = ['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44'];
/** Seconds of swing between two samples of the blade for the trail (between frames too). */
const TRAIL_STEP = 0.01;
/** A kill's finisher starts only from an answer at most this long after the strike; later ones are dropped. */
const FINISH_WINDOW = 0.2;
/** Seconds a finisher cut short by the next swing takes to fade out. */
const FINISH_CUT = 0.08;
/** The New knife takes over from the Old on a swing's first frame, if it is within this many seconds of its start (its motion still at rest), or at the hold. */
const KNIFE_HANDOVER = 0.02;
/** A knife chunk that failed is fetched again after this long (ms), then after twice as long, up to KNIFE_RETRY_MAX. */
const KNIFE_RETRY_FIRST = 2000;
const KNIFE_RETRY_MAX = 30000;
/** Seconds the knife takes to come out of the sprint pose (the sim's knife has no sprint-out). */
const KNIFE_SPRINT_OUT = 0.12;

/**
 * The app's call ahead of init, once the engine is up (CONTRACT 7.3 `prepare`, coldstart): both knives' chunks asked
 * for now. Asked for at this init, mid-boot, their requests were held in the page 3-5 s (the network saw them only
 * then, Chrome's net log), and a match load reached its warm-up first and waited up to KNIFE_WAIT_MAX_MS for them.
 * init's import()s are the same modules, fetched once.
 */
export function prepare() {
  import('./knifeOld.js').catch(() => {});
  import('./knifeArc.js').catch(() => {});
}

export function createViewmodel() {
  /** @type {any} */
  let ctx = null;
  const rig = new THREE.Group();
  rig.name = 'viewmodel';
  /** @type {ReturnType<typeof createArms>|null} */
  let arms = null;
  /** @type {Map<string, ReturnType<typeof createWeaponRig>>} */
  const rigs = new Map();
  /** @type {Map<string, THREE.Object3D|null>} */
  const props = new Map();
  /** Each prop's own compile: the promise that settles when its programs are linked. */
  /** @type {Map<string, Promise<void>>} */
  const propReady = new Map();
  /** @type {ReturnType<typeof createWeaponRig>|null} */
  let cur = null;
  /**
   * The killcam's subject (game.getViewSubject: { id, view, state, team, camo }) whose hands are drawn this
   * frame, else null (the local player's). Its guns are their own rigs, by weapon and camo (a killer with
   * your gun in another camo never rebuilds yours), the last few kept.
   */
  let subjectNow = null;
  let subjectId = 0;
  /** The killcam's guns made in the death's beat, drawn once as specks so the cut uploads nothing (their buffers, their maps). */
  const warmList = [];
  let warmFrames = 0;
  /** The death's beat the warm draw belongs to: a new beat, its cut or its end makes an older link's warm stale. */
  let warmBeat = 0;
  /** @type {Map<string, ReturnType<typeof createWeaponRig>>} */
  const subjectRigs = new Map();
  let visible = false;
  let clock = 0;
  let sky = -1;
  let fovDirty = true;
  const offs = [];

  const S = createSample();
  const layers = createLayers();
  const recoil = createRecoil();
  const actions = createActions();
  const ap = createActionPose();
  const fade = createCrossFade();
  /** An in-place re-equip (the spawn swap) played as a switch: the old gun down, the new one up (swapBlend.js). */
  const swapBlend = createSwapBlend();
  const gun = frame();
  const cylinder = frame();
  /** @type {ReturnType<typeof createSpentCases>|null} */
  let cases = null;
  const pivot = new THREE.Vector3();
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const sway = { x: 0, y: 0 };
  /** Private dev overrides (preview.js): a hip pose to try, and drawing everything even where the rig would cull it. */
  const dev = { hip: null, noCull: false };

  // ---- the knife (weapon 3) and the feel of a strike that lands ----
  /** The rig is showing the knife (no gun): crossing between the two never cross-fades. */
  let knifeMode = false;
  /**
   * The hit-stop of the running swing, and a hit waiting for the next frame to hold it: the
   * strike's own guess (LOCAL_MELEE 'strike' `hit`), which lands on the strike frame.
   */
  /**
   * The Old knife's (knifeOld.js: Training's K, and the fallback of a match whose New knife has not
   * come in): its hit-stop and the clock of its forehand's finish, made the first time it is drawn.
   * Which knife this frame draws is S.oldKnife (chooseKnife): null the New one.
   */
  let oldParts = null;
  const old = () => {
    const O = S.oldKnife;
    if (O && !oldParts) oldParts = { stop: O.createHitStop(), rest: O.createKnifeRest() };
    return O;
  };
  /**
   * The New knife (knifeArc.js, a chunk imported as the page boots): its hit-stop (the swing's clock
   * slows through the contact and eases back), the tail of the last attack (S.arcRestT) and the
   * inertial blend of the hands across a cut; made once the chunk is in.
   */
  let arcParts = null;
  let arcLoading = null;
  let oldLoading = null;
  /** The next try after a failed fetch of a knife chunk (ms), doubling up to KNIFE_RETRY_MAX. */
  let retryIn = KNIFE_RETRY_FIRST;
  let retryTimer = null;
  let disposed = false;
  /** Fetch a knife chunk not in yet; a failure is said and tried again in the background (backing off). */
  function fetchKnife(load, done) {
    return load().then(done, (err) => {
      ctx?.debug?.reportError?.('viewmodel', err);
      if (!disposed && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          loadKnives();
        }, retryIn);
        retryIn = Math.min(KNIFE_RETRY_MAX, retryIn * 2);
      }
    });
  }
  /**
   * Bring the knife's chunks in, both fetched as the page boots (and again at a match start, a spawn,
   * or a retry, if one failed): the New knife (knifeArc.js), and the Old one (knifeOld.js), which a
   * match falls back to while the New one is not in. Resolves true once the New knife is in.
   */
  function loadKnives() {
    if (!oldKnifeCode() && !oldLoading) {
      oldLoading = fetchKnife(
        () => import('./knifeOld.js'),
        (m) => setOldKnife(m.createOldKnife),
      ).finally(() => {
        oldLoading = null;
      });
    }
    if (newKnife()) return Promise.resolve(true);
    if (!arcLoading) {
      arcLoading = fetchKnife(
        () => import('./knifeArc.js'),
        (m) => setNewKnife(m),
      ).finally(() => {
        arcLoading = null;
      });
    }
    return arcLoading.then(() => !!newKnife());
  }
  /**
   * For the match load (app.js, the Deploying step): resolves true once the New knife is in, or
   * false after `maxMs` (the match then draws the Old knife until the New one comes, a swing at a time).
   */
  function whenKnifeReady(maxMs) {
    if (newKnife()) return Promise.resolve(true);
    return Promise.race([loadKnives(), new Promise((r) => setTimeout(() => r(!!newKnife()), maxMs))]);
  }
  /** The New knife's parts, made the first time they are needed once its chunk is in; null before. */
  const arc = () => {
    const N = newKnife();
    if (N && !arcParts) arcParts = { soft: N.createSoftStop(), rest: N.createArcRest(), inertia: [N.createKnifeInertia(), N.createKnifeInertia()] };
    return N ? arcParts : null;
  };
  /** A knife drawn with neither knife's chunk in has been said once (it draws the hold). */
  let arcMissed = false;
  /** Frames the New knife's inertia has watched the hands: it takes over (from the Old fallback) only once it can blend. */
  let arcSeen = 0;
  /** Whether the last knife frame drew the Old knife: a change of knife is a cut to blend. */
  let lastOld = false;
  /**
   * Which knife this frame draws (S.oldKnife: the Old knife's code, or null for the New one).
   * Training's K puts the Old one on (the lab waits for a swing to end). Otherwise, while the New
   * knife's chunk is not in, the Old one is the fallback, chosen outside a swing; once the New one is
   * in (and its blend has watched a few frames), it takes over only where its own motion is at rest,
   * the first frames of a swing or the hold, so the hand-over is blended without a step and never
   * falls half way through a swing.
   */
  function chooseKnife() {
    const forced = oldKnife();
    if (forced) {
      S.oldKnife = forced;
      return;
    }
    if (!newKnife() || arcSeen < 3) {
      if (!(S.act === ACT.MELEE && !S.oldKnife)) S.oldKnife = oldKnifeCode();
      return;
    }
    if (!S.oldKnife) return;
    // The first frame of a swing (the Old knife has drawn none of it), or both knives in the hold,
    // seen on an idle frame after an idle frame (their rest clocks are the last frame's).
    const fresh = lastKnifeAct !== ACT.MELEE;
    const swingStart = fresh && S.act === ACT.MELEE && S.meleeT >= 0 && S.meleeT < KNIFE_HANDOVER;
    const atHold = fresh && S.act !== ACT.MELEE && S.arcRestT < 0 && S.restT < 0;
    if (swingStart || atHold) S.oldKnife = null;
  }
  let stopPending = false;
  /** The act the knife showed on the last frame: a swing running on into its own tail is no cut. */
  let lastKnifeAct = -1;
  /**
   * The server's answer (EV.MELEE) waiting for the next frame, where it is checked against the
   * swing then showing: the same kind, and at or past its strike (a stale answer is dropped).
   */
  const answer = { pending: false, kind: 0, kill: false };
  /**
   * The swing on show has struck (its LOCAL_MELEE 'strike'). Until it has, an answer is about an
   * earlier swing: in a held chain of slashes every swing is the same kind, so the kind cannot tell.
   */
  let struck = false;
  /** Seconds the drawn swing (and the view's clock) are behind the sim's, as of the last frame. */
  let lag = 0;
  /** The view's animation clock: the frame clock, held back by a hit-stop. */
  let viewClock = 0;
  /** The finisher of a knife kill: view clock it began at (-1: none), and when a new swing cut it short (-1: not cut). */
  let finStart = -1;
  let finCut = -1;
  let finPending = false;
  /** The knife's own way out of a sprint, view only (the sim's knife has none): 1 sprinting, 0 out. */
  let knifeSprint = 0;
  /**
   * The weapon inspect flourish (9.8), view only: the view clock it started at (-1: none) and the
   * weapon it started on. It runs only in the idle hold and is cancelled by firing, aiming, a
   * switch, a sprint, a reload or any other action, a weapon change, death (hide) or the clock
   * running out; core/input reads isInspecting() to keep FIRE off the wire meanwhile.
   */
  let inspectStart = -1;
  let inspectWeapon = '';
  /** The motion layers and stance as one camera-space transform of the knife. */
  const knifeXf = frame();
  const identity = frame();
  /** 0..1 how much of the stance (sprint, slide) is on the knife: only in the hold. */
  let stance = 1;
  /** @type {ReturnType<typeof createKnifeTrail>|null} */
  let trail = null;
  /** Swing time of the last blade sample the trail took this swing (-1: none yet). */
  let trailT = -1;
  const tip = new THREE.Vector3();
  const inner = new THREE.Vector3();
  const pv = new THREE.Vector3();

  /** The local player's equipped camo (LobbyPlayer.camo, from ROOM_STATE). */
  function localCamo() {
    const game = ctx.game;
    return game?.getPlayer?.(game.getLocalId?.())?.camo || 'stock';
  }

  /** A reload is in progress: the gun in the hands is not swapped under it. */
  const reloading = () => ctx.game?.getLocalState?.()?.reloadPhase > 0;

  /** The killcam subject's gun in its camo, built (and compiled) once; the local player's own when it is the same. */
  function subjectRig(id, camo) {
    const own = rigs.get(id);
    if (own && own.camo === camo) return own;
    const key = `${id}|${camo}`;
    let w = subjectRigs.get(key);
    if (!w && WEAPONS[id]) {
      w = createWeaponRig(ctx, id, camo);
      w.camo = camo;
      w.model.visible = false;
      rig.add(w.model);
      subjectRigs.set(key, w);
      // Linked through the engine's queue; the beat's warm draw waits for it (a draw before would link it then).
      w.ready = Promise.resolve(ctx.engine?.precompile?.(w.model)).catch(() => {});
      // The last six kept: the oldest goes (never the one in the hands, nor one this beat asked for,
      // nor one made for a replay still to come).
      for (const [k, old] of subjectRigs) {
        if (subjectRigs.size <= 6) break;
        if (old === cur || old === w || old.beat === warmBeat || old.prepared) continue;
        rig.remove(old.model);
        old.dispose();
        subjectRigs.delete(k);
      }
    }
    if (w) w.beat = warmBeat;
    return w || null;
  }

  /** The guns made for a replay still to come: they may go when that replay is over. */
  function releasePrepared() {
    for (const w of subjectRigs.values()) w.prepared = false;
  }

  function weaponRig(id) {
    let w = rigs.get(id);
    // A new camo rebuilds the gun on its next draw, never in the middle of a reload.
    if (w && w.camo !== localCamo() && !reloading()) {
      rig.remove(w.model);
      w.dispose();
      rigs.delete(id);
      // The held gun goes with it: the next show() takes the rebuilt one.
      if (cur === w) cur = null;
      w = null;
    }
    if (!w && WEAPONS[id]) {
      const camo = localCamo();
      w = createWeaponRig(ctx, id, camo);
      w.camo = camo;
      w.model.visible = false;
      rig.add(w.model);
      rigs.set(id, w);
      ctx.engine?.precompile?.(w.model)?.catch?.(() => {});
    }
    return w || null;
  }

  function prop(id) {
    if (props.has(id)) return props.get(id);
    let model = null;
    try {
      model = ctx.weaponModels?.buildEquipmentModel?.(id, { lod: 0 }) || null;
    } catch (err) {
      ctx.debug?.reportError?.('viewmodel', err);
    }
    if (model) {
      model.visible = false;
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      rig.add(model);
      // Its programs are compiled as soon as it is made (the queue, a few a frame): a prop first
      // drawn in a replay must never link a program on a frame of it.
      const pending = ctx.engine?.precompile?.(model);
      if (pending && typeof pending.then === 'function') propReady.set(id, Promise.resolve(pending).catch(() => {}));
    }
    props.set(id, model);
    return model;
  }

  /** Everything a life with `loadout` can put in the hands, built before it is needed. */
  function prebuild(loadout) {
    weaponRig(loadout.primary);
    weaponRig(loadout.secondary);
    prop('knife');
    prop('frag');
    prop(loadout.tactical);
    if (WEAPONS[loadout.primary]?.reloadType === 'shell') prop('shell_12g');
    if (WEAPONS[loadout.secondary]?.reloadStyle === 'cylinder') {
      prop('speedloader_44');
      cases?.prepare(weaponRig(loadout.secondary));
    }
  }

  function show(id) {
    const camo = subjectNow ? subjectNow.camo : localCamo();
    if (cur && cur.id === id && (cur.camo === camo || (!subjectNow && reloading()))) {
      // A revolver's empty cases are made with the gun, never in the ejector stroke: a mesh and a
      // material built on the frame the player shoots on is a hitch on the worst possible frame.
      if (cur.parts?.cylinder) cases?.prepare(cur);
      return;
    }
    if (cur) cur.model.visible = false;
    cur = subjectNow ? subjectRig(id, camo) : weaponRig(id);
    if (cur?.parts?.cylinder) cases?.prepare(cur);
    if (cur) cur.model.visible = true;
  }

  function hide() {
    swapBlend.reset();
    if (visible) {
      layers.reset();
      recoil.reset();
      fade.reset();
    }
    visible = false;
    rig.visible = false;
    sway.x = 0;
    sway.y = 0;
    resetStrike();
    lag = 0;
    trail?.clear();
  }

  /** Start the inspect flourish from the idle hold (the sampled state of the last frame). */
  function startInspect() {
    if (!S.valid || inspectStart >= 0 || subjectNow) return;
    if (S.act !== ACT.IDLE || S.ads > 0.05 || S.sprinting) return;
    inspectStart = clock;
    inspectWeapon = S.weaponId;
  }

  /** End the inspect at once (input's fire/ADS press, a cancel from dev tools): the fade covers the seam. */
  function cancelInspect() {
    inspectStart = -1;
    S.inspectT = -1;
  }

  /** The inspect clock for this frame, or its end: out of the idle hold, aimed, sprinting, switched or done. */
  function updateInspect() {
    if (inspectStart < 0) {
      S.inspectT = -1;
      return;
    }
    const t = viewClock - inspectStart;
    if (!S.valid || S.weaponId !== inspectWeapon || S.act !== ACT.IDLE || S.ads > 0.08 || S.sprinting || t < 0 || t >= INSPECT_TIME) cancelInspect();
    else S.inspectT = t;
  }

  /** Forget the hit-stop, the finisher and the trail of the swing (a new life, the rig hidden). */
  function resetStrike() {
    cancelInspect();
    newSwing();
    finStart = -1;
    finCut = -1;
    oldParts?.rest.reset();
    if (arcParts) {
      arcParts.rest.reset();
      for (const i of arcParts.inertia) i.reset();
    }
    lastKnifeAct = -1;
    S.side = 0;
    S.restT = -1;
    S.arcRestT = -1;
    S.bite = 0;
  }

  /** A new swing: its own hit-stop and trail; a finisher still playing fades out rather than jump. */
  function newSwing() {
    oldParts?.stop.reset();
    arcParts?.soft.reset();
    stopPending = false;
    answer.pending = false;
    struck = false;
    finPending = false;
    trailT = -1;
    if (finStart >= 0 && finCut < 0) finCut = viewClock;
  }

  /**
   * Hold the drawn swing for a hit and keep the view's clock in step with it: the clock stands
   * still while the swing is held and runs a little fast while it catches up. The hold comes from
   * the strike's own guess, else from the server's answer about this same swing at or past its
   * strike (which is also what starts a kill's finisher, early enough in the swing to play).
   * @returns {number} seconds of the view's clock this frame
   */
  function holdSwing(dt) {
    const before = lag;
    lag = 0;
    if (S.act === ACT.MELEE && S.meleeT >= 0) {
      const attack = meleeParams(S.meleeKind);
      if (answer.pending) {
        if (answer.kind !== S.meleeKind) answer.pending = false;
        else if (S.meleeT >= attack.strikeDelay - 1e-6) {
          // The drawn swing has reached its strike: the answer is about it.
          stopPending = true;
          if (answer.kill && S.meleeT <= attack.strikeDelay + FINISH_WINDOW) finPending = true;
          answer.pending = false;
        }
        // Else it stays parked: offline the answer comes on the strike tick itself, which a frame
        // drawn early in the next step still shows (back-dated by 1 - alpha ticks) just short of it.
      }
      const O = old();
      if (!O) {
        // The New knife: the swing's clock slows through the contact and eases back; nothing quivers.
        const soft = arc()?.soft;
        if (soft && stopPending) soft.trigger(S.meleeT, attack.swingTime, S.meleeKind, KNIFE_CONTACT[S.meleeKind] ?? 0);
        lag = soft ? soft.lag(S.meleeT, attack.swingTime) : 0;
        S.bite = 0;
      } else {
        const stop = oldParts.stop;
        if (stopPending) stop.trigger(S.meleeT, attack.swingTime, O.hitStopFor(S.meleeKind), KNIFE_CONTACT[S.meleeKind] ?? 0);
        lag = stop.lag(S.meleeT, attack.swingTime);
        // The knife in the hands quivers in the target while it is held (the quick melee from a gun is the left hand's).
        S.bite = S.knife ? stop.bite(S.meleeT) : 0;
      }
      S.meleeT -= lag;
    } else {
      answer.pending = false; // No swing on: the answer is about one that is over.
      S.bite = 0;
    }
    stopPending = false;
    viewClock = clock - lag;
    return Math.max(0, dt - (lag - before));
  }

  /** Rotate the gun frame by `dq` (camera space) about a camera-space point. */
  function rotateAbout(point, dq) {
    gun.p.sub(point).applyQuaternion(dq).add(point);
    gun.q.premultiply(dq);
  }

  /** The gun's frame in camera space: stance and action pose, ADS, motion layers, recoil. */
  function composeGun(w) {
    const tune = w.tune;
    const hip = dev.hip ? { p: dev.hip, r: dev.hip.slice(3) } : tune.hip;
    const adsT = smooth(S.ads);
    const sp = layers.sprint * (1 - adsT);
    const sl = layers.slide * (1 - adsT);
    const tc = layers.tac * sp;
    const tac = tune.tacSprint;
    gun.p.set(
      hip.p[0] + tune.sprint.p[0] * sp + tac.p[0] * tc + tune.slide.p[0] * sl,
      hip.p[1] + tune.sprint.p[1] * sp + tac.p[1] * tc + tune.slide.p[1] * sl,
      hip.p[2] + tune.sprint.p[2] * sp + tac.p[2] * tc + tune.slide.p[2] * sl,
    );
    quatFromYXZ(
      gun.q,
      (hip.r[0] + tune.sprint.r[0] * sp + tac.r[0] * tc + tune.slide.r[0] * sl) * DEG,
      (hip.r[1] + tune.sprint.r[1] * sp + tac.r[1] * tc + tune.slide.r[1] * sl) * DEG,
      (hip.r[2] + tune.sprint.r[2] * sp + tac.r[2] * tc + tune.slide.r[2] * sl) * DEG,
    );
    if (adsT > 0) {
      // Onto the sight line: the sight anchor ends exactly on the eye, looking down -Z.
      // The gun dips and rolls through the middle of the move, more for heavy weapons.
      frameBlend(gun, gun, w.ads, adsT);
      const mid = Math.sin(Math.PI * clamp01(S.ads));
      gun.p.y -= tune.adsArc.dip * mid;
      gun.q.premultiply(q.setFromAxisAngle(v.set(0, 0, 1), tune.adsArc.roll * DEG * mid));
    }
    // The action's own pose, about the grip (most actions lower the sights anyway).
    const keep = 1 - adsT * (1 - ap.adsKeep);
    const g = ap.gun;
    gun.p.x += g[0] * keep;
    gun.p.y += g[1] * keep;
    gun.p.z += g[2] * keep;
    gun.q.premultiply(quatFromYXZ(q, g[3] * keep * DEG, g[4] * keep * DEG, g[5] * keep * DEG));
    // Motion layers: at the hip the gun turns about the grip, aimed it turns about the eye.
    gun.p.add(layers.pos);
    pivot.copy(gun.p).multiplyScalar(1 - adsT);
    quatFromYXZ(q, layers.rot.x, layers.rot.y, layers.rot.z);
    rotateAbout(pivot, q);
    // Recoil: back along the bore, rise / yaw / roll about the shoulder (or the eye when aimed).
    v.set(0, recoil.hop, recoil.back).applyQuaternion(gun.q);
    gun.p.add(v);
    pivot.fromArray(tune.pivot).applyQuaternion(gun.q).add(gun.p).multiplyScalar(1 - adsT);
    quatFromYXZ(q, recoil.pitch, recoil.yaw, recoil.roll);
    q2.copy(gun.q).invert();
    q.premultiply(gun.q).multiply(q2);
    rotateAbout(pivot, q);
    sway.x = layers.swayYaw + recoil.yaw * 0.5;
    sway.y = layers.swayPitch + recoil.pitch * 0.5;
    return adsT;
  }

  /** The loose prop of the action: rigid in the hand that holds it, wherever the fade has that hand. */
  function placeProp(gunShown) {
    const held = ap.prop;
    if (held.visible && held.hand >= 0) frameMul(held.frame, ap.hands[held.hand], held.local);
    for (const id of PROP_IDS) {
      const want = held.visible && held.id === id && (dev.noCull || !held.solo || !gunShown);
      const model = want ? prop(id) : props.get(id);
      if (!model) continue;
      model.visible = want;
      if (!want) continue;
      model.position.copy(held.frame.p);
      model.quaternion.copy(held.frame.q);
      if (id === 'speedloader_44') {
        // Once the rounds are in the cylinder only the empty loader comes away.
        for (const child of model.children) if (child.name.includes('brass')) child.visible = !ap.prop.bare;
      }
    }
  }

  /** The motion layers and the stance (sprint, slide) as one transform of the knife, about the hold's grip. */
  function composeKnifeXf(dt) {
    const t = KNIFE_TUNE;
    // The stance poses are for the hold: an attack, a throw or the holster takes the knife out of them.
    const want = S.act === ACT.IDLE || S.act === ACT.DRAW ? 1 : 0;
    stance += (want - stance) * (1 - Math.exp(-dt * 14));
    const sp = layers.sprint * stance;
    const sl = layers.slide * stance;
    const tc = layers.tac * sp;
    quatFromYXZ(
      q2,
      (t.sprint.r[0] * sp + t.tacSprint.r[0] * tc + t.slide.r[0] * sl) * DEG,
      (t.sprint.r[1] * sp + t.tacSprint.r[1] * tc + t.slide.r[1] * sl) * DEG,
      (t.sprint.r[2] * sp + t.tacSprint.r[2] * tc + t.slide.r[2] * sl) * DEG,
    );
    quatFromYXZ(knifeXf.q, layers.rot.x, layers.rot.y, layers.rot.z).multiply(q2);
    // x -> q (x - pivot) + pivot + offsets
    pv.fromArray(KNIFE_PIVOT);
    knifeXf.p.copy(pv).applyQuaternion(knifeXf.q).negate().add(pv).add(layers.pos);
    knifeXf.p.x += t.sprint.p[0] * sp + t.tacSprint.p[0] * tc + t.slide.p[0] * sl;
    knifeXf.p.y += t.sprint.p[1] * sp + t.tacSprint.p[1] * tc + t.slide.p[1] * sl;
    knifeXf.p.z += t.sprint.p[2] * sp + t.tacSprint.p[2] * tc + t.slide.p[2] * sl;
  }

  /**
   * The trail of the blade: samples TRAIL_STEP apart along the swing since the last frame (taken
   * from the knife's pure pose, so a 6-frame cut is still a curve), then the blade as drawn.
   */
  function updateTrail() {
    // Not while a kill's finisher takes the knife over: the blade going to the wound is no cut.
    if (S.act === ACT.MELEE && S.meleeT >= 0 && S.finT < 0) {
      const from = knifeTrailWindow(S.meleeKind, 0, S.oldKnife);
      const to = knifeTrailWindow(S.meleeKind, 1, S.oldKnife);
      if (trailT > S.meleeT + 1e-9) trailT = -1;
      if (S.meleeT >= from && (trailT < 0 || trailT < to)) {
        const now = Math.min(S.meleeT, to);
        let t = trailT < 0 ? from : trailT + TRAIL_STEP;
        for (let n = 0; t < now - 1e-6 && n < TRAIL_POINTS; t += TRAIL_STEP, n++) {
          knifeBlade(S, t, knifeXf, tip, inner);
          trail.push(tip, viewClock - (S.meleeT - t), inner);
          trailT = t;
        }
        knifeBlade(S, now, knifeXf, tip, inner);
        trail.push(tip, viewClock - (S.meleeT - now), inner);
        if (now >= to) trailT = to;
      }
    }
    trail.update(viewClock);
  }

  /** The rig's own FOV and light, the last step of every frame. */
  function finishFrame(view, fov, dt) {
    const engine = ctx.engine;
    const cam = engine?.viewCamera;
    if (cam && (fovDirty || Math.abs(cam.fov - fov) > 1e-4)) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
      fovDirty = false;
    }
    const open = ctx.environment?.getSkyVisibility?.(view.x, view.y, view.z);
    const target = Number.isFinite(open) ? clamp01(open) : 1;
    sky = sky < 0 ? target : sky + (target - sky) * (1 - Math.exp(-dt * 6));
    // Graphics audit: the indoor floor rises 0.35 -> 0.55 (sky term 0.55 + 0.45·sky, still 1.0 in the
    // open), so the gun's finishes keep separating indoors instead of going muddy in a dark room.
    engine?.setViewLight?.(sky, 0.55 + 0.45 * sky);
    rig.updateMatrixWorld(true);
  }

  /** Weapon 3: the knife in the right hand, no gun. */
  function updateKnife(dt, view) {
    if (!knifeMode) {
      knifeMode = true;
      fade.reset();
      trail.clear();
    }
    // The gun is holstered.
    if (cur) {
      cur.model.visible = false;
      cur = null;
    }
    visible = true;
    rig.visible = true;
    arms.setTeam(S.team);
    const O = old();
    // The New knife has no finisher: a kill bites like a hit (its sound and the marker say the rest).
    if (!O) {
      finPending = false;
      finStart = -1;
      finCut = -1;
    }
    // The finisher of a kill runs on the view's clock: it waits out the hit-stop, then plays; cut
    // short by the next swing, it fades out over FINISH_CUT.
    if (finPending) {
      finStart = viewClock;
      finCut = -1;
      finPending = false;
    }
    S.finT = finStart >= 0 ? viewClock - finStart : -1;
    S.finAmp = finCut >= 0 ? 1 - smooth((viewClock - finCut) / FINISH_CUT) : 1;
    if ((O && S.finT >= O.KNIFE_FINISH_TIME) || S.finAmp <= 0) {
      finStart = -1;
      finCut = -1;
      S.finT = -1;
    }
    const finishBefore = S.restT;
    if (O) oldParts.rest.update(S, viewClock);
    else S.restT = -1;
    // The New knife's clock runs whichever knife is drawn, so that it takes over in its own pose.
    const parts = arc();
    if (parts) parts.rest.update(S, viewClock);
    else S.arcRestT = -1;
    const A = O ? null : parts;
    if (!O && !A && !arcMissed) {
      // Never quietly: the knife's chunks should be in long before any match draws a knife.
      arcMissed = true;
      ctx.debug?.reportError?.('viewmodel', new Error('the knife is drawn before its choreography (knifeArc.js, knifeOld.js) is in'));
      loadKnives();
    }
    composeKnifeXf(dt);
    resetActionPose(ap);
    actions.knife(S, ap, knifeXf);
    const key = actions.key(S) * 2 + (O ? 1 : 0);
    if (O) {
      fade.mark(actions.key(S), actions.atRest(S));
      // A backhand that starts while the knife still waits in the forehand's finish starts from it.
      if (S.act === ACT.MELEE && S.side === 1 && finishBefore >= 0 && finishBefore <= O.KNIFE_REST_HOLD) fade.settle();
      fade.fadeHands(ap, fade.weight(dt), identity);
    } else {
      // The New knife never freezes a pose to fade from: a cut from one motion into another is
      // blended by inertia (knifeArc.js), and a swing running on into its own tail is no cut.
      fade.mark(actions.key(S), true);
      fade.fadeHands(ap, 0, identity);
    }
    // A change of knife (the Old fallback handing over to the New) is a cut too, wherever it falls.
    const cut = !!O !== lastOld || !(lastKnifeAct === ACT.MELEE && S.act === ACT.IDLE);
    if (A) for (let side = RIGHT; side <= LEFT; side++) A.inertia[side].apply(ap.hands[side], key, cut, dt, true);
    else if (arcParts) for (let side = RIGHT; side <= LEFT; side++) arcParts.inertia[side].apply(ap.hands[side], key, cut, dt, false);
    if (arcParts) arcSeen++;
    lastKnifeAct = S.act;
    lastOld = !!O;
    for (let side = RIGHT; side <= LEFT; side++) {
      const h = ap.hands[side];
      arms.hands[side].p.copy(h.p);
      arms.hands[side].q.copy(h.q);
      arms.fingers[side].set(h.pose);
      arms.shoulders[side].fromArray(KNIFE_TUNE.shoulders[side]);
    }
    knifeElbow(ap.hands[RIGHT], arms.elbows[RIGHT]);
    arms.elbows[LEFT].fromArray(KNIFE_TUNE.elbows[LEFT]);
    arms.solve();
    placeProp(false);
    cases?.update(-1, null, cylinder, 0);
    updateTrail();
    sway.x = layers.swayYaw;
    sway.y = layers.swayPitch;
    finishFrame(view, HIP_FOV, dt);
  }

  /** One frame of the beat: the killcam's guns drawn a speck in the view (a thousandth of their size), the arms not. */
  function warmDraw() {
    warmFrames--;
    if (warmFrames <= 0) {
      endWarm();
      rig.visible = false;
      return;
    }
    rig.visible = true;
    if (arms) arms.object.visible = false;
    if (cur) cur.model.visible = false;
    for (const w of warmList) {
      w.model.visible = true;
      w.model.position.set(0, 0, -1);
      w.model.scale.setScalar(1e-3);
    }
    rig.updateMatrixWorld(true);
  }
  /** The warm draw over, whenever it stops: every gun at its size and hidden, the arms back. */
  function endWarm() {
    warmFrames = 0;
    for (const w of warmList) {
      w.model.scale.setScalar(1);
      w.model.visible = false;
    }
    warmList.length = 0;
    if (arms) arms.object.visible = true;
  }

  function update(dt, frameInfo) {
    const game = ctx.game;
    if (warmFrames > 0) {
      // The cut came in the middle of it: over at once (the killcam draws its hands whole).
      if (game?.getViewSubject?.()) endWarm();
      else {
        warmDraw();
        return;
      }
    }
    // The killcam (7.5): its subject's hands, from its ghost state (its timers are at the drawn instant already).
    const subject = game?.getViewSubject?.() || null;
    if (subject !== subjectNow || (subject && subject.id !== subjectId)) {
      subjectNow = subject;
      subjectId = subject ? subject.id : 0;
      if (visible) hide();
    }
    const view = subject ? subject.view : game?.getLocalView?.();
    if (!arms || !view || !view.active || !view.firstPerson || view.alive === false) {
      hide();
      return;
    }
    sampleState(S, subject ? subject.state : game.getLocalState?.() || null, view, subject ? 1 : frameInfo ? frameInfo.alpha : 1);
    S.frame = (S.frame + 1) | 0;
    if (!S.valid) {
      hide();
      return;
    }
    clock = frameInfo && Number.isFinite(frameInfo.time) ? frameInfo.time : clock + dt;
    if (S.knife) chooseKnife();
    const dtView = holdSwing(dt);
    updateInspect();
    if (S.knife) {
      // The sim's knife leaves a sprint at once (it attacks straight out of one); the picture
      // takes KNIFE_SPRINT_OUT to bring it out of the sprint pose instead of snapping.
      knifeSprint = S.sprinting ? 1 : Math.max(0, knifeSprint - dtView / KNIFE_SPRINT_OUT);
      S.sprintOut = knifeSprint;
    } else knifeSprint = 0;
    layers.update(dtView, S, viewClock, S.knife ? KNIFE_TUNE.weight : S.def.weight);
    recoil.update(dt);
    if (S.knife) {
      swapBlend.reset();
      updateKnife(dt, view);
      return;
    }
    if (knifeMode) {
      knifeMode = false;
      fade.reset();
      trail.clear();
    }
    // The finisher is the knife's: a quick melee from a gun has none.
    finPending = false;
    finStart = -1;
    finCut = -1;
    S.finT = -1;
    if ((game.getScopeOverlay?.() || 0) > 0.5) {
      // Behind the scope overlay the rig is not drawn, but its sway still moves the scope image (CONTRACT 9.13).
      visible = false;
      rig.visible = false;
      sway.x = layers.swayYaw + recoil.yaw * 0.5;
      sway.y = layers.swayPitch + recoil.pitch * 0.5;
      return;
    }
    swapBlend.apply(S, performance.now());
    show(S.weaponId);
    const w = cur;
    if (!w) {
      hide();
      return;
    }
    visible = true;
    rig.visible = true;
    arms.setTeam(S.team);

    // ---- the action in progress ----
    resetActionPose(ap);
    w.resetParts();
    actions.autoParts(S, recoil, ap);
    actions.pre(S, w, ap);
    fade.mark(actions.key(S), actions.atRest(S));
    const mix = fade.weight(dt);
    fade.fadeGun(ap, mix);
    const adsT = composeGun(w);
    w.model.position.copy(gun.p);
    w.model.quaternion.copy(gun.q);
    w.applyParts(ap.parts);
    w.syncMaterials();
    actions.post(S, w, gun, ap, recoil);
    if (w.parts.mag) w.parts.mag.visible = ap.mag.visible;
    fade.fadeHands(ap, mix, gun);
    // A weapon held down under the frame is not drawn (nor is anything of it that cannot be seen).
    const gunShown = dev.noCull || !(ap.gunHidden && mix < 0.3);
    w.model.visible = gunShown;
    if (dev.noCull) w.uncull();
    else w.cull(ap.mag, ap.chambered, adsT);

    // ---- arms and props ----
    const tune = w.tune;
    for (let side = RIGHT; side <= LEFT; side++) {
      const h = ap.hands[side];
      arms.hands[side].p.copy(h.p);
      arms.hands[side].q.copy(h.q);
      arms.fingers[side].set(h.pose);
      arms.elbows[side].fromArray(tune.elbows[side]);
      arms.shoulders[side].fromArray(tune.shoulders[side]);
    }
    arms.solve();
    placeProp(gunShown);
    if (w.parts.cylinder && cases) {
      w.nodeFrame('cylinder', gun, cylinder);
      cases.setEmpty(w, ap.bores);
      cases.update(ap.ejectT, w, cylinder, S.pitch);
    } else cases?.update(-1, null, cylinder, 0);

    // ---- own FOV and light ----
    finishFrame(view, lerp(HIP_FOV, tune.adsFov, adsT), dt);
  }

  /** A point of the first-person layer -> the world-scene point that coincides on screen. */
  function toWorldScene(node, out) {
    const engine = ctx.engine;
    if (!engine?.viewCamera || !engine.camera) return null;
    v.setFromMatrixPosition(node.matrixWorld);
    v.project(engine.viewCamera);
    v.z = 0.5;
    v.unproject(engine.camera);
    v.sub(engine.camera.position).normalize().multiplyScalar(WORLD_DEPTH).add(engine.camera.position);
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
    return out;
  }

  /** World-space direction of a local axis of an anchor. */
  function axisOf(node, x, y, z, out) {
    v.set(x, y, z).transformDirection(node.matrixWorld);
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
  }

  const anchor = (name) => (visible && cur ? cur.anchors[name] || null : null);

  return {
    /**
     * Behind the loading screen (CONTRACT 7.1): the guns of the loadout this player brings, built
     * hidden in the rig, so the app's warm-up (engine.prepareScenes) compiles and draws them before
     * the match's first frame; the spawn then finds them built.
     */
    onMatchStart() {
      loadKnives();
      // A new match: the guns made for the last one's replay may go.
      releasePrepared();
      const loadout = ctx?.settings?.get?.('loadout');
      if (!loadout) return;
      try {
        weaponRig(loadout.primary);
        weaponRig(loadout.secondary);
      } catch (err) {
        ctx.debug?.reportError?.('viewmodel', err);
      }
    },
    init(context) {
      ctx = context;
      // The New knife's choreography: its own chunk, fetched now, after the first load.
      loadKnives();
      const engine = ctx.engine;
      arms = createArms(ctx);
      rig.add(arms.object);
      cases = createSpentCases(ctx, rig);
      trail = createKnifeTrail(rig);
      rig.visible = false;
      if (engine?.viewCamera) {
        engine.viewCamera.add(rig);
        engine.viewCamera.fov = HIP_FOV;
        engine.viewCamera.updateProjectionMatrix();
        engine.precompile?.(arms.object)?.catch?.(() => {});
        // The knife's trail has a material of its own: it is compiled here too, so that a swing in
        // a replay never links it on a frame of the replay.
        engine.precompile?.(trail.mesh)?.catch?.(() => {});
        // Every camo's programs, at load: a stock gun carries no camo code, so a camo equipped
        // mid-match must find its programs ready. One plain and one skinned mesh per pattern kind
        // (weaponModels.buildCamoWarmup; a rig draws a finish shared by several meshes skinned),
        // compiled hidden in the first-person scene and dropped. The engine's lighting, environment
        // and the five view lights exist from its init on, so these are the match's programs.
        const camos = ctx.weaponModels?.buildCamoWarmup?.({ skinned: true, lens: true }) || null;
        if (camos && engine.precompile) {
          rig.add(camos);
          const drop = () => camos.removeFromParent();
          Promise.resolve()
            .then(() => engine.precompile(camos))
            .then(drop, drop);
        }
      }
      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      // The first-person scene keeps its lights when the preset drops, so a light-count compile
      // never rebuilds this rig's camo programs. Low uses a different camo shader (a baked map):
      // compile it here, before the next frame, on the way into and out of that preset.
      let camoProgramsLow = false;
      try {
        camoProgramsLow = engine?.getQuality?.()?.preset === 'low';
      } catch {
        camoProgramsLow = false;
      }
      on(EV.QUALITY_CHANGED, (payload) => {
        const low = payload?.preset === 'low';
        if (low === camoProgramsLow || !engine?.precompile) return;
        camoProgramsLow = low;
        const next = ctx.weaponModels?.buildCamoWarmup?.({ skinned: true, lens: true }) || null;
        if (!next) return;
        rig.add(next);
        const drop = () => next.removeFromParent();
        Promise.resolve().then(() => engine.precompile(next)).then(drop, drop);
      });
      on(EV.LOCAL_FIRE, (shot) => {
        const w = rigs.get(shot.weaponId);
        // The aim feel decides how much the gun bounces on the sights (Steady: about 40% less); the gun
        // feel, how soft its spring is (Heavy: HEAVY_STIFF for five guns, the same peak, a slower settle).
        if (w) recoil.fire(w.def, w.tune.kick, shot, S.ads, aimFeel(ctx.settings?.get?.('aimFeel')).gunAds, isHeavy(ctx.settings?.get?.('gunFeel')) ? HEAVY_STIFF[shot.weaponId] : undefined);
      });
      on(EV.LOCAL_DRY_FIRE, () => recoil.dry());
      // The killcam: its subject's gun built during the death's beat; its shots kick it; its strikes hold the knife.
      on(EV.REPLAY_STATE, (p) => {
        if (p.phase !== 'lead') {
          // Its cut or its end: the beat is over, and a link still to come warms nothing.
          warmBeat++;
          if (warmFrames > 0) endWarm();
          // The replay is over: the guns made for it may go (a new one is made when one is needed).
          if (p.phase === 'end') releasePrepared();
          return;
        }
        const beat = ++warmBeat;
        const built = [];
        const list = p.weapons || [];
        for (let i = 0; i < list.length; i++) {
          // Each gun in its holder's camo: a two-shot's dropper and finisher can differ.
          const id = heldWeaponFromWire(list[i]);
          const rigOf = WEAPONS[id] ? subjectRig(id, p.camos?.[i] || 'stock') : null;
          if (rigOf && !built.includes(rigOf)) built.push(rigOf);
        }
        // Drawn once their programs are linked (never before: that would link them on the frame), for a few frames
        // (the last puts them back), if the beat is still on.
        const linked = Promise.all(built.map((b) => b.ready)).then(() => {
          if (beat !== warmBeat || subjectNow || built.length === 0) return;
          warmList.length = 0;
          warmList.push(...built);
          warmFrames = 3;
        });
        // The equipment the subject's hands may draw in the replay: the knife, the three grenades,
        // a revolver's speed loader, a shotgun's shells, and the revolver's empty cases (their own
        // brass program). They are made under the card and compiled before the cut, so that no program
        // links on a frame of it.
        const waits = [];
        try {
          for (const id of ['knife', 'frag', 'flash', 'smoke']) prop(id);
          for (const w of built) {
            const def = w.def || WEAPONS[w.id];
            if (def?.reloadStyle === 'cylinder') prop('speedloader_44');
            if (def?.reloadType === 'shell') prop('shell_12g');
            if (w.parts?.cylinder) {
              // A revolver's empty cases are made with the gun, never in the ejector stroke.
              const ready = cases?.prepare(w);
              if (ready) waits.push(ready);
            }
          }
        } catch (err) {
          // A piece of equipment that cannot be made is said out loud: the replay still plays.
          ctx.debug?.reportError?.('viewmodel', err);
        }
        for (const id of ['knife', 'frag', 'flash', 'smoke', 'speedloader_44', 'shell_12g']) {
          const ready = propReady.get(id);
          if (ready) waits.push(ready);
        }
        // Play of the Match's card waits for the links (and its few frames after, the warm draw's) and for
        // the equipment's own programs: the cut happens with every program of the replay already linked.
        if (Array.isArray(p.wait)) p.wait.push(Promise.all([linked, ...waits]).then(() => {}, () => {}));
      });
      on(EV.REPLAY_EVENT, (p) => {
        if (!subjectNow || !p.subject) return;
        if (p.type === 'fire') {
          const w = subjectRig(p.weaponId, subjectNow.camo);
          if (w) recoil.fire(w.def, w.tune.kick, p.shot, S.ads, aimFeel(ctx.settings?.get?.('aimFeel')).gunAds, isHeavy(ctx.settings?.get?.('gunFeel')) ? HEAVY_STIFF[p.weaponId] : undefined);
        } else if (p.type === 'melee' && p.hit !== HIT_KIND.NONE) {
          // The server's answer about the swing on show: its hold, and a kill's finisher.
          newSwing();
          struck = true;
          answer.pending = true;
          answer.kind = p.kind;
          answer.kill = p.kill === true;
        }
      });
      on(EV.JUMP, (p) => {
        if (p.local) layers.onJump();
      });
      on(EV.LAND, (p) => {
        if (p.local) layers.onLand(p.speed);
      });
      on(EV.SLIDE, (p) => {
        if (p.local && p.stage === 'start') layers.onLand(3);
      });
      on(EV.LOCAL_ADS, (p) => layers.onAds(p.on));
      // The inspect flourish is the viewmodel's alone: input routes the rebindable 'inspect' action
      // here like loadout (9.1) and nothing of it reaches the sim or the wire.
      on(EV.INPUT_ACTION, (p) => {
        if (p && p.action === 'inspect' && p.down) startInspect();
      });
      on(EV.LOCAL_MELEE, (p) => {
        if (p.stage === 'start') {
          prop('knife');
          // A new swing: its own hit-stop and trail; a finisher still playing fades out. Its side
          // (forehand or backhand) is the game's, which has latched it for this swing already.
          newSwing();
          S.side = p.kind === MELEE_KIND.STAB ? 0 : ctx.game?.getKnifeSide?.() || 0;
        } else {
          // From now on an answer can be about this swing.
          struck = true;
          // The strike's own guess (game, meleeFeel.js) says the blade met something: hold the
          // frame now, a round trip before the server's answer.
          if (p.hit !== undefined && p.hit !== HIT_KIND.NONE) stopPending = true;
        }
      });
      on(EV.MELEE, (p) => {
        // The server's answer (the truth) about the local player's strike: a hit holds the frame
        // if the guess did not already; a kill with the knife in the hands plays the finisher.
        // Checked on the next frame against the swing then showing (holdSwing). A miss follows through.
        // One that comes before the swing on show has struck is an earlier swing's (a held chain's
        // slash N answered after slash N + 1 began): it holds and finishes nothing.
        if (!p.local || p.hit === HIT_KIND.NONE || !struck) return;
        answer.pending = true;
        answer.kind = p.kind;
        answer.kill = p.kill === true;
      });
      on(EV.LOCAL_EQUIP, (p) => prop(p.kind));
      on(EV.LOCAL_SWITCH, (p) => {
        if (p.stage === 'holster') weaponRig(p.toId);
      });
      on(EV.LOCAL_SPAWNED, (p) => {
        loadKnives();
        prebuild(p.loadout);
        layers.reset();
        recoil.reset();
        fade.reset();
        resetStrike();
        trail.clear();
      });
      on(EV.LOCAL_DIED, () => hide());
      // A change that applies at once to the living player (the spawn swap, 4.3): its guns are built and
      // compiled now, a round trip before the server's re-equip puts them in the hands.
      on(EV.LOADOUT_CHANGED, (p) => {
        if (!p || p.pending || !p.loadout) return;
        // Its re-equip is played as a switch when it lands (swapBlend.js): nothing else in-place is.
        swapBlend.arm(performance.now());
        if (visible) prebuild(p.loadout);
      });
      on(EV.RESIZE, () => {
        fovDirty = true;
      });
    },
    /**
     * A replay subject's gun, made before its replay (Play of the Match, 7.5): the same rig the
     * replay draws (subjectRig), built and linked during the match, so the card's lead finds it
     * ready and nothing is compiled inside the replay. It is a hidden rig of its own: the live
     * first-person view draws what it always drew. An id that is not a weapon makes nothing.
     * @param {string} id a weapon id @param {string} [camo] its holder's camo
     * @returns {Promise<void>} settled when its program is linked (at once when it already is)
     */
    prepareSubject(id, camo) {
      try {
        const w = subjectRig(id, camo || 'stock');
        if (!w) return Promise.resolve();
        // Kept until the replay that wants it is over: it is never thrown away under the card.
        w.prepared = true;
        return Promise.resolve(w.ready).then(() => {}, () => {});
      } catch (err) {
        ctx?.debug?.reportError?.('viewmodel', err);
        return Promise.resolve();
      }
    },
    update,
    /**
     * The match load (app.js, Deploying) waits on this: true once the New knife's chunk is in, false
     * after maxMs (the match then draws the Old knife until it comes, a swing at a time).
     */
    whenKnifeReady,
    getMuzzleView(outPos, outDir) {
      const node = anchor('muzzle');
      if (!node) return false;
      v.setFromMatrixPosition(node.matrixWorld);
      outPos.x = v.x;
      outPos.y = v.y;
      outPos.z = v.z;
      axisOf(node, 0, 0, -1, outDir);
      return true;
    },
    getMuzzleWorld(out) {
      const node = anchor('muzzle');
      return node ? toWorldScene(node, out) : null;
    },
    getEjectionWorld(outPos, outDir) {
      const node = anchor('ejection');
      if (!node || !toWorldScene(node, outPos)) return false;
      axisOf(node, 1, 0, 0, outDir);
      return true;
    },
    getSway(out) {
      out.x = sway.x;
      out.y = sway.y;
      return out;
    },
    isVisible: () => visible,
    /** The inspect flourish is playing (core/input keeps FIRE off the wire while it is). */
    isInspecting: () => inspectStart >= 0,
    /** End the inspect now (input calls this on a fire or ADS press; the cross-fade covers the seam). */
    cancelInspect,
    /** Private (preview only): the dev overrides and internals the harness reads. */
    _dev: {
      rig,
      recoil,
      overrides: dev,
      /** The sample of the last frame (dev/knifeTrace.js reads the drawn swing clock from it). */
      sample: S,
      /** Resolves once the New knife's chunk is in (tests and dev tools). */
      knifeReady: () => loadKnives(),
      /** Look at the rig from an orbiting dev camera instead of through the eyes (degrees, metres). */
      inspect(yawDeg, pitchDeg, dist, tx, ty, tz) {
        const yaw = yawDeg * DEG;
        const pitch = pitchDeg * DEG;
        const eye = new THREE.Vector3(tx + Math.sin(yaw) * Math.cos(pitch) * dist, ty + Math.sin(pitch) * dist, tz + Math.cos(yaw) * Math.cos(pitch) * dist);
        const m = new THREE.Matrix4().lookAt(eye, new THREE.Vector3(tx, ty, tz), new THREE.Vector3(0, 1, 0));
        m.setPosition(eye);
        m.invert();
        m.decompose(rig.position, rig.quaternion, rig.scale);
      },
      /** What the rig draws right now: draw calls (one per visible mesh and material) and triangles. */
      stats() {
        let calls = 0;
        let triangles = 0;
        if (rig.visible) {
          // three draws a transparent double-sided material in two passes unless forced into one.
          const passes = (m) => (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass ? 2 : 1);
          rig.traverseVisible((o) => {
            if (!o.isMesh) return;
            if (Array.isArray(o.material)) for (const m of o.material) calls += passes(m);
            else calls += passes(o.material);
            const g = o.geometry;
            triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1);
          });
        }
        return { calls, triangles, armTriangles: arms ? arms.triangles : 0, weapon: cur ? cur.id : '' };
      },
    },
    dispose() {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      for (const off of offs) off();
      offs.length = 0;
      for (const w of rigs.values()) w.dispose();
      rigs.clear();
      for (const w of subjectRigs.values()) w.dispose();
      subjectRigs.clear();
      for (const model of props.values()) model?.removeFromParent();
      props.clear();
      cases?.dispose();
      cases = null;
      trail?.dispose();
      trail = null;
      arms?.dispose();
      arms = null;
      rig.removeFromParent();
      visible = false;
    },
  };
}
