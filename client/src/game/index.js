// ctx.game (CONTRACT 9.3): the room and match mirror, local prediction and
// reconciliation, remote interpolation, the camera rig and every gameplay
// getter. This file wires the parts together and runs the frame (7.5 step 3);
// the rules live in the files next to it:
//   session.js       room / match state, UI intents, the leave sequence
//   serverEvents.js  authoritative events -> bus events
//   localPlayer.js   view angles, cmds, prediction, the local view (aim.js, prediction.js)
//   scopeZoom.js     the zoom step chosen per gun (client view only)
//   interp.js        snapshot buffer, adaptive delay, remote views
//   grenades.js      grenades in flight, including the predicted own one
//   cameraRig.js     the world camera (cameraFeel.js, cinematicPath.js)
//   offline.js       ?offline=1, the client as its own authority
//   account.js       profile / progress / challenge, sign-in and the account intents

import { EV } from '../../../shared/events.js';
import { TEAM, RAY, PFLAG } from '../../../shared/constants.js';
import { S2C } from '../../../shared/protocol.js';
import { sanitizeLoadout } from '../../../shared/loadouts.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { dirFromAngles } from '../../../shared/math.js';
import { segmentBlockedBySmoke } from '../../../shared/ballistics.js';
import { scopeOverlayAmount, scopeZoomActive } from '../../../shared/scope.js';
import { rayVsPlayer, createPlayerHit } from '../../../shared/sim/hitboxes.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { selectableMaps } from '../../../shared/maps/index.js';
import { createSession } from './session.js';
import { createLocalPlayer } from './localPlayer.js';
import { createScopeZoom } from './scopeZoom.js';
import { createInterpolation } from './interp.js';
import { createGrenades } from './grenades.js';
import { createCameraRig } from './cameraRig.js';
import { createMeleeFeel } from './meleeFeel.js';
import { createServerEvents } from './serverEvents.js';
import { createOfflineAuthority } from './offline.js';
import { createAccount } from './account.js';
import { createStage } from './stage.js';
import { STAGES } from './stages.js';

const CROSSHAIR_RANGE = 150;
const NO_SCORES = Object.freeze([0, 0]);
/** What the remote getters show while a stage stands in the world: nobody else. */
const NO_VIEWS = Object.freeze([]);

export function createGame() {
  /** Shared by the files of this module. */
  const g = {
    ctx: null,
    events: null,
    offline: false,
    // room
    room: null,
    you: 0,
    /** May the local player lean (roomState.lean; offline always)? The fixed step masks the bits when not. */
    leanAllowed: true,
    // match (kept current from matchStart on, also while the app is loading)
    match: null,
    result: null,
    phase: -1,
    phaseEndsAt: 0,
    teamScores: [0, 0],
    scores: [],
    smokes: [],
    sweeps: [],
    deathInfo: null,
    localDead: false,
    localSpawned: false,
    /** Offline: MATCH_READY arrived, the local player is spawned on the next frame. */
    spawnPending: false,
    // parts
    local: null,
    remotes: null,
    grenades: null,
    rig: null,
    authority: null,
    /** The zoom step chosen per gun, for the page session (never on the wire). */
    scopeZoom: createScopeZoom(),
    /** Dev counters for `game.netstats`. */
    counters: { shots: 0, hitsDealt: 0, hitsTaken: 0, kills: 0, deaths: 0 },
    /** FLOW / PRED / SRV events are held back while the app is loading (CONTRACT 8). */
    emit(name, payload) {
      if (!silent()) g.events.emit(name, payload);
    },
    silent: () => silent(),
    now: () => now(),
    isEnemy,
    getPlayer,
    getPlayerName,
    getTeamOf,
    getLoadout,
    getRemoteView,
    handleServerEvent: (ev, snap) => serverEvents.handle(ev, snap, !silent()),
    applySmokes: (list, time) => session.applySmokes(list, time),
    setScores: (rows, teamScores) => session.setScores(rows, teamScores),
    beginOffline: (room, you, match) => session.beginOffline(room, you, match),
  };
  let ctx = null;
  let session = null;
  let serverEvents = null;
  let account = null;
  let offlinePending = false;
  let wasLoading = false;
  let crosshairFrame = -1;
  let crosshair = null;
  const crosshairOut = { id: 0, enemy: false, distance: 0 };
  const playerHit = createPlayerHit();
  const rayHit = createRayHit();
  const aim = { x: 0, y: 0, z: -1 };
  const offs = [];
  const batch = [];
  const EMPTY = [];
  /**
   * ctx.game.stage (CONTRACT 9.3): exists before init; every call is a no-op (and every list
   * empty) until the stage is built in init.
   */
  const stage = {
    show: (kind, roster) => g.stage?.show(kind, roster),
    hide: () => g.stage?.hide(),
    anchors: (out) => (g.stage ? g.stage.anchors(out) : clearOut(out)),
    slots: (kind) => (g.stage ? g.stage.slots(kind) : 0),
    freeSlots: (out) => (g.stage ? g.stage.freeSlots(out) : clearOut(out)),
    setRoster: (roster, layout) => g.stage?.setRoster(roster, layout),
    clear: () => g.stage?.clear(),
    isShown: () => !!g.stage?.isShown(),
    getKind: () => g.stage?.getKind() ?? null,
  };
  function clearOut(out) {
    const list = Array.isArray(out) ? out : EMPTY;
    list.length = 0;
    return list;
  }

  const silent = () => ctx.app.getState() === 'loading';
  // Offline the frame clock is the match clock, so stamps (smokes, respawns) keep working.
  const now = () => (g.offline ? ctx.debug.frame.now || performance.now() : ctx.net?.serverNow() || 0);

  /**
   * Server time this frame is drawn for. It is taken at the frame's own timestamp, so remote
   * motion advances in step with `frame.dt` even when the callback runs late (a busy main thread
   * would otherwise show up as jitter in every interpolated position).
   */
  function frameTime(frame) {
    if (g.offline) return frame.now || now();
    const net = ctx.net;
    if (!net) return 0;
    return (net.serverTimeAt ? net.serverTimeAt(frame.now) : net.serverNow()) || 0;
  }

  // ---------------------------------------------------------------- room ---
  function getPlayer(id) {
    const list = g.room ? g.room.players : null;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function getPlayerName(id) {
    return id ? getPlayer(id)?.name || '' : '';
  }
  function getTeamOf(id) {
    return getPlayer(id)?.team || TEAM.NONE;
  }
  function isEnemy(id) {
    if (!g.room || !id || id === g.you) return false;
    if (g.room.settings.mode === 'ffa') return true;
    return getTeamOf(id) !== getTeamOf(g.you);
  }
  function getLoadout() {
    return sanitizeLoadout(ctx.settings.get('loadout'));
  }

  // --------------------------------------------------------------- frame ---
  /** Everything the network delivered since the last frame, in arrival order. */
  function drain(net) {
    let msg;
    let newest = -1;
    batch.length = 0;
    while ((msg = net.poll())) {
      if (msg.t === S2C.SNAPSHOT) newest = batch.length;
      batch.push(msg);
    }
    for (let i = 0; i < batch.length; i++) {
      try {
        if (!account.handleMessage(batch[i])) session.handleMessage(batch[i], i === newest);
      } catch (err) {
        ctx.debug.reportError('game.message', err);
      }
    }
    batch.length = 0;
  }

  /** Frame step 3 (CONTRACT 7.5). */
  function update(dt, frame) {
    // a) the time base of this frame, then everything the network delivered
    const serverTime = frameTime(frame);
    const loading = silent();
    // Leaving the loading screen: the interpolation delay is taken afresh from what the link shows now.
    if (wasLoading && !loading) g.remotes.settle();
    wasLoading = loading;
    frame.serverTime = serverTime;
    frame.renderTime = serverTime > 0 ? serverTime - g.remotes.updateDelay(dt) : 0;
    if (ctx.net && !g.offline) drain(ctx.net);
    if (offlinePending) {
      offlinePending = false;
      g.authority.start().catch((err) => ctx.debug.reportError('game.offline', err));
    }
    if (g.spawnPending && g.match && ctx.world && !silent()) {
      g.spawnPending = false;
      g.authority.spawnLocal(false);
    }
    for (let i = g.sweeps.length - 1; i >= 0; i--) if (g.sweeps[i].until <= serverTime) g.sweeps.splice(i, 1);
    // Remote views of this frame first: local shots are clipped against exactly what is drawn.
    const views = g.remotes.update(frame.renderTime, dt);
    if (g.authority && g.match) for (let i = 0; i < g.authority.dummies.length; i++) views.push(g.authority.dummies[i]);
    // b) mouse look and recoil
    g.local.applyLook(dt);
    // c, d) fixed steps, one input message, alpha
    g.local.step(dt, frame);
    session.countdown();
    // The lobby / post-match stage: its soldiers, and its shot before the rig picks a mode.
    g.stage?.update(dt);
    // e) the local render state and the grenades
    g.rig.decide();
    g.local.updateView(dt, frame);
    g.grenades.update(g.remotes.bracket, frame.alpha);
    // f) the world camera
    g.rig.apply(dt, frame);
    crosshairFrame = -1;
  }

  function getRemoteView(id) {
    const views = g.remotes.views;
    for (let i = 0; i < views.length; i++) if (views[i].id === id) return views[i];
    return g.remotes.get(id) || (g.authority && g.match ? g.authority.getDummy(id) : null);
  }

  /** The gun in the local player's hands as drawn; null without an entity, while dead, or with the knife. */
  function heldGun() {
    const view = g.local.view;
    return view.active && view.alive ? WEAPONS[view.weaponId] || null : null;
  }

  function getCrosshairTarget() {
    const frame = ctx.debug.frame.frame;
    if (crosshairFrame === frame) return crosshair;
    crosshairFrame = frame;
    crosshair = null;
    const view = g.local.view;
    if (!view.active || !view.alive || !ctx.world) return null;
    dirFromAngles(aim, view.yaw, view.pitch);
    let best = CROSSHAIR_RANGE;
    let found = null;
    const views = g.remotes.views;
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      if (!v.alive) continue;
      if (rayVsPlayer(view.x, view.y, view.z, aim.x, aim.y, aim.z, best, v.x, v.y, v.z, v.flags & PFLAG.CROUCHED ? 1 : 0, playerHit, v.yaw, v.lean) && playerHit.t < best) {
        best = playerHit.t;
        found = v;
      }
    }
    if (!found) return null;
    if (ctx.world.raycast(view.x, view.y, view.z, aim.x, aim.y, aim.z, best, RAY.BULLET, rayHit) && rayHit.t < best) return null;
    if (segmentBlockedBySmoke(view.x, view.y, view.z, view.x + aim.x * best, view.y + aim.y * best, view.z + aim.z * best, g.smokes, now())) return null;
    crosshairOut.id = found.id;
    crosshairOut.enemy = found.enemy;
    crosshairOut.distance = best;
    crosshair = crosshairOut;
    return crosshair;
  }

  /** `game.netstats` (CONTRACT 7.5): the reconcile counters integration checks read, plus diagnostics. */
  function netstats() {
    const p = g.local.predStats;
    const r = g.remotes;
    return {
      reconciles: p.reconciles,
      corrections: p.corrections,
      fields: { ...p.fields },
      last: p.last,
      interpDelay: Math.round(r.getDelay()),
      ping: Math.round(ctx.net?.getPing() || 0),
      replays: p.replays,
      maxError: Math.round(g.local.stats.maxError * 1000) / 1000,
      errorSnaps: g.local.stats.snaps,
      cmds: g.local.stats.cmds,
      droppedSteps: g.local.stats.dropped,
      hitches: g.local.stats.hitches,
      snapshots: r.stats.snapshots,
      starves: r.stats.starves,
      starvedFrames: r.stats.starvedFrames,
      heldFrames: r.stats.heldFrames,
      lateSnapshots: r.stats.late,
      downLag: Math.round(r.getDownLag()),
      lagJitter: Math.round(r.getJitter() * 10) / 10,
      grenades: { ...g.grenades.stats },
      ...g.counters,
    };
  }

  function registerCommands() {
    const reg = (name, fn) => ctx.debug.registerCommand?.(name, fn);
    reg('game.netstats', netstats);
    reg('game.cam', () => ({ mode: g.rig.getMode(), ...g.rig.pose }));
    // Stage tuning (?stage=): the live STAGES table; edit an entry, then stage.show() again.
    reg('game.stagedata', () => STAGES);
    // Manual checks of the camera layers: game.shake 0.8, game.explode frag 4, game.flinch 40 1
    reg('game.shake', (amount = 0.6) => g.rig.feel.shake.add(Number(amount) || 0));
    reg('game.explode', (kind = 'frag', distance = 4) => g.rig.feel.onExplosion(String(kind), Number(distance) || 0));
    reg('game.flinch', (damage = 30, side = 1) => g.rig.feel.onDamage(Number(damage) || 0, Number(side) || 0, 1));
    // Offline only: poke the local player.
    reg('game.hurt', (amount = 25) => g.authority?.hurt(amount));
    reg('game.kill', () => g.authority?.hurt(1000));
    reg('game.respawn', () => g.authority?.respawn());
  }

  return {
    init(context) {
      ctx = context;
      g.ctx = ctx;
      g.events = ctx.events;
      g.offline = !!ctx.params.offline;
      g.remotes = createInterpolation({ isEnemy, getPlayerInfo: getPlayer });
      g.grenades = createGrenades(g);
      g.rig = createCameraRig(g);
      g.stage = createStage(g);
      g.melee = createMeleeFeel(g);
      g.local = createLocalPlayer(g);
      serverEvents = createServerEvents(g);
      session = createSession(g);
      session.wire();
      account = createAccount(g);
      account.wire();
      if (g.offline) {
        g.authority = createOfflineAuthority(g);
        // The first time the app reaches the menu, the local match begins.
        let started = false;
        offs.push(
          ctx.events.on(EV.APP_STATE, (p) => {
            if (p.state === 'menu' && !started) {
              started = true;
              offlinePending = true;
            }
          }),
        );
      }
      if (ctx.params.cam) g.rig.setFree(ctx.params.cam);
      registerCommands();
    },
    update,
    dispose() {
      g.stage?.dispose();
      session?.dispose();
      account?.dispose();
      for (const off of offs) off();
      offs.length = 0;
    },

    // room
    getRoom: () => g.room,
    getLocalId: () => g.you,
    isHost: () => !!g.room && g.room.hostId === g.you,
    getPlayer,
    getPlayerName,
    getTeamOf,
    isEnemy,
    getSelectableMaps: () => (g.offline ? selectableMaps().map((m) => ({ id: m.id, name: m.name, blurb: m.blurb })) : ctx.net?.getWelcome()?.maps || []),
    getLoadout,

    // match
    getMatch: () => g.match,
    getPhase: () => (g.match ? g.phase : -1),
    getPhaseTimeLeft: () => (g.match && g.phaseEndsAt > 0 ? Math.max(0, g.phaseEndsAt - now()) : 0),
    getTeamScores: () => (g.match ? g.teamScores : NO_SCORES),
    getScores: () => g.scores,
    getScore(id) {
      for (let i = 0; i < g.scores.length; i++) if (g.scores[i].id === id) return g.scores[i];
      return null;
    },
    getResult: () => g.result,
    isSweepActive() {
      const team = getTeamOf(g.you);
      for (let i = 0; i < g.sweeps.length; i++) {
        const s = g.sweeps[i];
        if (s.id === g.you || (s.team !== 0 && s.team === team)) return true;
      }
      return false;
    },
    getServerTime: now,

    // account (the server's progression; null / offline before it answers)
    getProfile: () => account?.getProfile() || null,
    getProgress: () => account?.getProgress() || null,
    getAccountConfig: () => account?.getAccountConfig() || null,
    getAccountStatus: () => account?.getAccountStatus() || { status: 'offline', error: '' },
    getAdState: () => account?.getAdState() || { phase: 'idle', endsAt: 0, error: '' },

    // local player
    getLocalState: () => (g.local.hasEntity() ? g.local.cur : null),
    /** Peek & fire access (roomState.lean): false while the server would clear the lean bits. */
    canLean: () => g.leanAllowed,
    getLocalView: () => g.local.view,
    getSpread: () => g.local.getSpread(),
    // Only the first-person rig arms the scope lens (7.6), so no other camera shows the scope picture.
    getScopeOverlay: () => (g.rig.getMode() === 'first' ? scopeOverlayAmount(heldGun(), g.local.view.adsProgress) : 0),
    getScopeZoom() {
      const def = heldGun();
      return def ? g.scopeZoom.zoomFor(def) : 0;
    },
    stepScopeZoom(dir) {
      const def = heldGun();
      if (!scopeZoomActive(def, g.local.view.adsProgress)) return false;
      // Taken even at an end stop, so the press is not passed on (the wheel would switch weapons).
      g.scopeZoom.step(def, dir);
      return true;
    },
    getCrosshairTarget,
    getAimRay(outOrigin, outDir) {
      const view = g.local.view;
      outOrigin.x = view.x;
      outOrigin.y = view.y;
      outOrigin.z = view.z;
      dirFromAngles(outDir, view.yaw, view.pitch);
      return view.active;
    },
    getDeathInfo: () => (g.localDead ? g.deathInfo : null),
    getCameraMode: () => g.rig.getMode(),

    // remote entities (nobody else stands in the world while a stage does)
    getRemotePlayers: () => (g.stage?.isShown() ? NO_VIEWS : g.remotes.views),
    getRemotePlayer: getRemoteView,
    getProjectiles: () => (g.stage?.isShown() ? NO_VIEWS : g.grenades.views),
    getSmokes: () => g.smokes,
    getInterpDelay: () => g.remotes.getDelay(),

    // stage (the lobby / post-match lineup, CONTRACT 7.6, 9.3)
    setStageCamera: (shot) => g.rig.setStage(shot),
    stage,

    // dev
    setFreeCamera: (pose) => g.rig.setFree(pose),
    teleport(x, y, z, yaw = 0, pitch = 0) {
      if (g.offline && g.local.hasEntity()) {
        const s = g.local.cur;
        s.x = x;
        s.y = y;
        s.z = z;
        s.vx = s.vy = s.vz = 0;
        s.fallPeakY = y;
        g.local.adopt(s);
        g.local.setAngles(yaw, pitch);
      } else {
        g.rig.setFree({ x, y, z, yaw, pitch });
      }
    },
  };
}
