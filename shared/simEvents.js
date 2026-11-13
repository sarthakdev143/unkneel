// SimOut -> bus events: THE one translation of what one stepPlayer call
// produced into the local-predicted events of CONTRACT 8.4, plus the two ways
// a ShotEvent is filled (local prediction, and re-tracing a server `fire`).
// Used by the client game module (prediction, ?offline=1) and by the dev
// viewer's mockGame, so previews animate from exactly the events the real game
// emits. Pure: no DOM, no three.js; allocation-free after creation.

import { EV } from './events.js';
import { DT, EQUIP_KIND, EQUIP_PHASE, HIT_KIND, MOVE, STEP_KIND_NAMES, MAX_PENETRATIONS } from './constants.js';
import { WEAPONS, WEAPON_LIST, LETHAL_ID, getWeaponByIndex } from './weapons.js';
import { heldGunDef, heldWeaponId, slotWeaponId } from './playerState.js';
import { getSurfaceByIndex, DEFAULT_SURFACE_ID } from './materials.js';
import { spreadDirection } from './ballistics.js';
import { createBulletTrace } from './sim/world.js';

/** @typedef {import('./types.js').PlayerState} PlayerState */
/** @typedef {import('./types.js').SimOut} SimOut */
/** @typedef {import('./types.js').ShotAction} ShotAction */
/** @typedef {import('./types.js').ShotEvent} ShotEvent */
/** @typedef {import('./types.js').PelletTrace} PelletTrace */
/** @typedef {import('./types.js').FireEvent} FireEvent */
/** @typedef {import('./sim/world.js').CollisionWorld} CollisionWorld */

/** Most pellets any weapon fires in one shot. */
export const MAX_PELLETS = WEAPON_LIST.reduce((n, w) => Math.max(n, w.pellets), 1);

const surfaceId = (index) => {
  const s = getSurfaceByIndex(index);
  return s ? s.id : DEFAULT_SURFACE_ID;
};

/** @returns {PelletTrace} with preallocated impact records */
export function createPelletTrace() {
  const impacts = [];
  for (let i = 0; i < MAX_PENETRATIONS * 2 + 1; i++) {
    impacts.push({ t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0, exit: false, mul: 1 });
  }
  return { dx: 0, dy: 0, dz: -1, ex: 0, ey: 0, ez: 0, hit: HIT_KIND.NONE, count: 0, impacts };
}

/** @returns {ShotEvent} reusable payload with MAX_PELLETS preallocated pellets */
export function createShotEvent() {
  const pellets = [];
  for (let i = 0; i < MAX_PELLETS; i++) pellets.push(createPelletTrace());
  return { local: false, playerId: 0, weaponId: WEAPON_LIST[0].id, seq: 0, burstIndex: 0, ads: false, delay: 0, ox: 0, oy: 0, oz: 0, pelletCount: 0, pellets };
}

const _dir = { x: 0, y: 0, z: -1 };
const _trace = createBulletTrace();

function copyImpacts(pellet, trace, maxT) {
  let n = 0;
  for (let i = 0; i < trace.count && n < pellet.impacts.length; i++) {
    const src = trace.impacts[i];
    if (src.t > maxT) break;
    const dst = pellet.impacts[n++];
    dst.t = src.t;
    dst.x = src.x;
    dst.y = src.y;
    dst.z = src.z;
    dst.nx = src.nx;
    dst.ny = src.ny;
    dst.nz = src.nz;
    dst.solid = src.solid;
    dst.surface = src.surface;
    dst.exit = src.exit;
    dst.mul = src.mul;
  }
  pellet.count = n;
}

/**
 * Fill a ShotEvent for a shot the LOCAL sim just produced (prediction): every
 * pellet is traced through the world exactly as the server will trace it
 * (CONTRACT 5.7 "the one way to turn a shot into pellets"). Players are not
 * tested here; the game module clips pellets on interpolated enemies itself.
 * @param {ShotEvent} ev reused payload
 * @param {ShotAction} shot SimOut.shot
 * @param {PlayerState} state the shooter AFTER the step
 * @param {CollisionWorld} world
 * @returns {ShotEvent} ev
 */
export function fillLocalShot(ev, shot, state, world) {
  const def = WEAPONS[shot.weapon];
  ev.local = true;
  ev.playerId = state.id;
  ev.weaponId = def.id;
  ev.seq = shot.seq;
  ev.burstIndex = shot.burstIndex;
  ev.ads = state.adsProgress > 0.5;
  // The sim fires on the first tick at or after the exact instant the weapon was
  // ready; presenting the shot DT - subTick later puts every round of a burst
  // on the exact fireInterval grid (no 5-6-5-6 tick gallop in the sound).
  ev.delay = Math.min(DT, Math.max(0, DT - (shot.subTick || 0)));
  ev.ox = shot.ox;
  ev.oy = shot.oy;
  ev.oz = shot.oz;
  const n = Math.min(shot.pellets, ev.pellets.length);
  ev.pelletCount = n;
  for (let i = 0; i < n; i++) {
    const p = ev.pellets[i];
    spreadDirection(_dir, shot.yaw, shot.pitch, shot.spread, shot.seed, i);
    world.traceBullet(shot.ox, shot.oy, shot.oz, _dir.x, _dir.y, _dir.z, def.maxRange, def.penPower, _trace);
    p.dx = _dir.x;
    p.dy = _dir.y;
    p.dz = _dir.z;
    p.ex = shot.ox + _dir.x * _trace.endT;
    p.ey = shot.oy + _dir.y * _trace.endT;
    p.ez = shot.oz + _dir.z * _trace.endT;
    p.hit = _trace.stopped ? HIT_KIND.WORLD : HIT_KIND.NONE;
    copyImpacts(p, _trace, _trace.endT + 1e-6);
  }
  return ev;
}

/**
 * Fill a ShotEvent from a server `fire` event (another player's shot): each
 * pellet is re-traced from the origin toward its authoritative end point with
 * maxDist = |end - origin| + 0.05, so the client derives the same world
 * impacts (entry / exit holes) the server computed without them being sent.
 * @param {ShotEvent} ev reused payload
 * @param {FireEvent} fire decoded event (`tick` stamped by unpackEvent)
 * @param {CollisionWorld} world
 * @param {boolean} ads the shooter was aiming (PFLAG.ADS of its view)
 * @param {number} delay seconds to hold the presentation back (CONTRACT 7.5 event timing)
 * @returns {ShotEvent} ev
 */
export function fillRemoteShot(ev, fire, world, ads, delay) {
  const def = getWeaponByIndex(fire.w) || WEAPON_LIST[0];
  ev.local = false;
  ev.playerId = fire.id;
  ev.weaponId = def.id;
  ev.seq = fire.seq;
  ev.burstIndex = 0;
  ev.ads = !!ads;
  ev.delay = delay > 0 ? delay : 0;
  ev.ox = fire.ox;
  ev.oy = fire.oy;
  ev.oz = fire.oz;
  const ends = fire.ends;
  const n = Math.min(Math.floor(ends.length / 4), ev.pellets.length);
  ev.pelletCount = n;
  for (let i = 0; i < n; i++) {
    const p = ev.pellets[i];
    const ex = ends[i * 4];
    const ey = ends[i * 4 + 1];
    const ez = ends[i * 4 + 2];
    let dx = ex - fire.ox;
    let dy = ey - fire.oy;
    let dz = ez - fire.oz;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > 1e-6) {
      dx /= dist;
      dy /= dist;
      dz /= dist;
    } else {
      dx = 0;
      dy = 0;
      dz = -1;
    }
    p.dx = dx;
    p.dy = dy;
    p.dz = dz;
    p.ex = ex;
    p.ey = ey;
    p.ez = ez;
    p.hit = ends[i * 4 + 3];
    world.traceBullet(fire.ox, fire.oy, fire.oz, dx, dy, dz, dist + 0.05, def.penPower, _trace);
    copyImpacts(p, _trace, dist + 0.05);
  }
  return ev;
}

/**
 * Create a translator bound to an `emit(name, payload)` function (normally
 * `ctx.events.emit`). Payload objects are pooled per translator and reused on
 * the next call (CONTRACT 2.5).
 * @param {(name: string, payload: any) => void} emit
 */
export function createSimEventEmitter(emit) {
  const shotEvent = createShotEvent();
  const pDry = { weaponId: '' };
  const pReload = { stage: 'start', weaponId: '', empty: false, shell: false };
  const pAds = { on: false, weaponId: '' };
  const pSwitch = { stage: 'holster', fromId: '', toId: '', slot: 0 };
  const pCycle = { weaponId: '', action: 'pump' };
  const pMelee = { stage: 'start' };
  const pEquip = { stage: 'cook', kind: LETHAL_ID };
  const pStep = { playerId: 0, local: true, x: 0, y: 0, z: 0, surface: DEFAULT_SURFACE_ID, kind: 'walk' };
  const pJump = { playerId: 0, local: true, x: 0, y: 0, z: 0, mantle: false };
  const pLand = { playerId: 0, local: true, x: 0, y: 0, z: 0, speed: 0, hard: false, surface: DEFAULT_SURFACE_ID };
  const pSlide = { playerId: 0, local: true, stage: 'start', x: 0, y: 0, z: 0 };

  const at = (p, state) => {
    p.playerId = state.id;
    p.x = state.x;
    p.y = state.y;
    p.z = state.z;
    return p;
  };
  const reload = (stage, state, def) => {
    pReload.stage = stage;
    pReload.weaponId = def.id;
    pReload.empty = state.reloadEmpty;
    pReload.shell = def.reloadType === 'shell';
    emit(EV.LOCAL_RELOAD, pReload);
  };
  const equip = (stage, kind) => {
    pEquip.stage = stage;
    pEquip.kind = kind;
    emit(EV.LOCAL_EQUIP, pEquip);
  };

  return {
    /** The pooled LOCAL_FIRE payload (valid until the next emitStep that fires). */
    shotEvent,
    /**
     * Emit every local-predicted event of one tick, in a fixed order: movement
     * (JUMP, LAND, SLIDE, FOOTSTEP), then weapon events in the rule order of
     * CONTRACT 5.3 (switch, melee, equipment, ADS, reload, fire, dry fire,
     * cycle). Call it right after stepPlayer, never during a reconciliation
     * replay.
     * @param {SimOut} out what the step produced
     * @param {PlayerState} prev the state BEFORE the step (only slot, weapons and equipPhase are read)
     * @param {PlayerState} state the state AFTER the step
     * @param {CollisionWorld} world used to trace the pellets of a shot
     */
    emitStep(out, prev, state, world) {
      // The gun in the hands after the step; null while the knife is out (it
      // has no reload, dry fire or cycle events; switch and ADS name it 'knife').
      const def = heldGunDef(state);
      const heldId = heldWeaponId(state);
      // ---- movement -------------------------------------------------------
      if (out.jumped) {
        // A jump press that became a mantle (CONTRACT 5.2 rule 12): heard as a vault.
        at(pJump, state).mantle = state.mantleTimer > 0;
        emit(EV.JUMP, pJump);
      }
      if (out.landed) {
        at(pLand, state);
        pLand.speed = out.landSpeed;
        pLand.hard = out.landSpeed > MOVE.HARD_LANDING_SPEED;
        pLand.surface = surfaceId(state.groundSurface);
        emit(EV.LAND, pLand);
      }
      if (out.slideStart) {
        at(pSlide, state).stage = 'start';
        emit(EV.SLIDE, pSlide);
      }
      if (out.slideEnd) {
        at(pSlide, state).stage = 'end';
        emit(EV.SLIDE, pSlide);
      }
      if (out.footstep) {
        at(pStep, state);
        pStep.surface = surfaceId(out.footstepSurface);
        pStep.kind = STEP_KIND_NAMES[out.footstepKind] || 'walk';
        emit(EV.FOOTSTEP, pStep);
      }
      // ---- weapon switch --------------------------------------------------
      if (out.switchStart) {
        pSwitch.stage = 'holster';
        pSwitch.fromId = heldWeaponId(prev);
        pSwitch.toId = slotWeaponId(state, out.switchTo);
        pSwitch.slot = out.switchTo;
        emit(EV.LOCAL_SWITCH, pSwitch);
      }
      if (prev.slot !== state.slot) {
        pSwitch.stage = 'draw';
        pSwitch.fromId = heldWeaponId(prev);
        pSwitch.toId = heldId;
        pSwitch.slot = state.slot;
        emit(EV.LOCAL_SWITCH, pSwitch);
      }
      if (out.switchEnd) {
        pSwitch.stage = 'ready';
        pSwitch.fromId = heldId;
        pSwitch.toId = heldId;
        pSwitch.slot = state.slot;
        emit(EV.LOCAL_SWITCH, pSwitch);
      }
      // ---- melee ----------------------------------------------------------
      if (out.meleeStart) {
        pMelee.stage = 'start';
        emit(EV.LOCAL_MELEE, pMelee);
      }
      if (out.meleeStrike) {
        pMelee.stage = 'strike';
        emit(EV.LOCAL_MELEE, pMelee);
      }
      // ---- equipment ------------------------------------------------------
      if (out.equipStart === EQUIP_KIND.LETHAL) equip('cook', LETHAL_ID);
      else if (out.equipStart === EQUIP_KIND.TACTICAL) equip('windup', state.tactical);
      if (prev.equipPhase === EQUIP_PHASE.COOK && state.equipPhase === EQUIP_PHASE.WINDUP) equip('windup', LETHAL_ID);
      if (out.thrown) equip('throw', out.throwAction.kind);
      // ---- ADS ------------------------------------------------------------
      if (out.adsIn || out.adsOut) {
        pAds.on = out.adsIn;
        pAds.weaponId = heldId;
        emit(EV.LOCAL_ADS, pAds);
      }
      // ---- reload ---------------------------------------------------------
      if (def !== null) {
        if (out.reloadCancel) reload('cancel', state, def);
        if (out.reloadStart) reload('start', state, def);
        if (out.reloadInsert) reload('insert', state, def);
        if (out.reloadEnd) reload('end', state, def);
      }
      // ---- fire -----------------------------------------------------------
      if (out.fired) emit(EV.LOCAL_FIRE, fillLocalShot(shotEvent, out.shot, state, world));
      if (out.dryFire && def !== null) {
        pDry.weaponId = def.id;
        emit(EV.LOCAL_DRY_FIRE, pDry);
      }
      // The cycle belongs to the gun held when the tick began (the timers rule
      // runs before the switch rule, so it can end on the tick the knife comes up).
      const cycled = out.cycleStart ? heldGunDef(prev) : null;
      if (cycled !== null) {
        pCycle.weaponId = cycled.id;
        pCycle.action = cycled.action;
        emit(EV.LOCAL_CYCLE, pCycle);
      }
    },
  };
}
