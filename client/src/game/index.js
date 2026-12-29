// ctx.game (CONTRACT 9.3): the room and match mirror, local prediction and
// reconciliation, remote interpolation, the camera rig and every gameplay
// getter. This file wires the parts together and runs the frame (7.5 step 3);
// the rules live in the files next to it:
//   session.js       room / match state, UI intents, the leave sequence
//   spawnSwap.js     the spawn swap window as shown here (the server's; closed early on the player's own shot)
//   serverEvents.js  authoritative events -> bus events
//   localPlayer.js   view angles, cmds, prediction, the local view (aim.js, prediction.js)
//   scopeZoom.js     the zoom step chosen per gun and aim feel (client view only)
//   interp.js        snapshot buffer, adaptive delay, remote views
//   grenades.js      grenades in flight, including the predicted own one
//   killcam.js       the killcam: the recorder and the replay of a death from the killer's eyes (a chunk, g.killcam)
//   cameraRig.js     the world camera (cameraFeel.js, cinematicPath.js)
//   offline.js       an offline session (Training, ?offline=1): the client as its own authority (a chunk of its own, imported only then)
//   account.js       profile / progress / challenge, sign-in and the account intents

import { EV } from '../../../shared/events.js';
import { TEAM, MODE, RAY, PFLAG, PING_MAX_M } from '../../../shared/constants.js';
import { S2C } from '../../../shared/protocol.js';
import { sanitizeLoadout } from '../../../shared/loadouts.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { dirFromAngles } from '../../../shared/math.js';
import { segmentBlockedBySmoke } from '../../../shared/ballistics.js';
import { aimFeel, scopeOverlayFor, scopeZoomActiveFor } from '../../../shared/aimFeel.js';
import { rayVsPlayer, createPlayerHit } from '../../../shared/sim/hitboxes.js';
import { postureOffset } from '../../../shared/sim/posture.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { selectableMaps } from '../../../shared/maps/index.js';
import { createSession } from './session.js';
import { createLocalPlayer } from './localPlayer.js';
import { createScopeZoom } from './scopeZoom.js';
import { createInterpolation } from './interp.js';
import { createGrenades } from './grenades.js';
import { createCameraRig } from './cameraRig.js';
import { createMeleeFeel } from './meleeFeel.js';
import { createReloadFeel } from './reloadFeel.js';
import { createServerEvents } from './serverEvents.js';
import { createAccount } from './account.js';
import { createSpawnSwap } from './spawnSwap.js';
import { TRAINING_FAILED } from '../core/sessionKind.js';

const CROSSHAIR_RANGE = 150;
const NO_SCORES = Object.freeze([0, 0]);
const NO_VIEWS = Object.freeze([]);

/**
 * @param {{loadOffline?: () => Promise<any>, loadPortal?: () => Promise<any>, loadBotplay?: () => Promise<any>, loadKillcam?: () => Promise<any>}} [opts] the lazy chunks (tests refuse them)
 */
/**
 * The app's call ahead of init, once the engine is up (CONTRACT 7.3 `prepare`, coldstart): on CrazyGames the
 * platform's chunk is asked for now, not at this init (the boot's last steps), so the launch's Quick Play from Home
 * never waits on its download (measured: queued 1.2 s behind the boot's other requests). init's import() of it is the
 * same module, fetched once.
 * @param {any} ctx
 */
export function prepare(ctx) {
  if (ctx?.portal?.name === 'crazygames' && typeof ctx.portal.install === 'function') import('../platform/crazygames.js').catch(() => {});
}

export function createGame({
  loadOffline = () => import('./offline.js'),
  loadPortal = () => import('../platform/crazygames.js'),
  loadBotplay = () => import('../core/botplay.js'),
  loadKillcam,
} = {}) {
  /** Shared by the files of this module. */
  const g = {
    ctx: null,
    events: null,
    /** An offline session now (ctx.session, CONTRACT 7.2): read at use time, the page goes in and out of Training. */
    get offline() {
      return !!ctx?.session?.offline;
    },
    // room
    room: null,
    you: 0,
    // match (kept current from matchStart on, also while the app is loading)
    match: null,
    result: null,
    phase: -1,
    phaseEndsAt: 0,
    /** The round in play (6.8): 0 in a mode that is not played in rounds. */
    round: 0,
    teamScores: [0, 0],
    scores: [],
    smokes: [],
    sweeps: [],
    /** MOST WANTED (6.4 "Bounty"): who holds the bounty, 0 = nobody (MatchInfo.bounty, then each `bounty` event). */
    bounty: 0,
    /** The bomb (Demolition, 6.10): its state, kept by the server's events (game/serverEvents.js). */
    bomb: null,
    /** Stronghold's hill (6.11): its state, kept by the server's events (game/serverEvents.js). */
    site: null,
    /** The contextual pings relayed to this client (4.5 `contextPing`), newest last; the marker, minimap and line poll these. */
    contextPings: [],
    deathInfo: null,
    /** The economy (6.9): the balance, the loss streak, the kit and what was paid for each slot. */
    economy: null,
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
    /** The spawn swap window (spawnSwap.js): the server's word, shown here. */
    spawnSwap: null,
    /** The zoom step chosen per gun and aim feel, for the page session (never on the wire). */
    scopeZoom: createScopeZoom(() => g.ctx?.settings?.get?.('aimFeel')),
    /** The player's aim feel now (shared/aimFeel.js; display only), read at use time so a change applies at once. */
    feel: () => aimFeel(g.ctx?.settings?.get?.('aimFeel')),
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
    getPingPoint,
    handleServerEvent: (ev, snap) => serverEvents.handle(ev, snap, !silent()),
    /** The snapshot's/MatchInfo's bomb (protocol 32), copied in wholesale: the truth each tick. */
    applyBomb: (info, round) => serverEvents?.applyBomb(info, round),
    /** MatchInfo's site (protocol 33), copied in wholesale: the truth for a joiner. */
    applySite: (info) => serverEvents?.applySite(info),
    /** The snapshot's revive rows (protocol 39): the truth for the channel gauges. */
    applyRevives: (rows) => serverEvents?.applyRevives(rows),
    /** Stronghold control (protocol 39): merged into the site state. */
    applyControl: (c) => serverEvents?.applyControl(c),
    applyZombies: (state, emit) => serverEvents?.applyZombies(state, emit),
    applySmokes: (list, time) => session.applySmokes(list, time),
    setScores: (rows, teamScores) => session.setScores(rows, teamScores),
    beginOffline: (room, you, match) => session.beginOffline(room, you, match),
  };
  let ctx = null;
  let session = null;
  let serverEvents = null;
  let account = null;
  /** The authority's chunk, once a page (dropped if it was refused: the next start asks again). */
  let authorityChunk = null;
  /** Offline sessions started: a start of an older one (its chunk, its map still on their way) never lands. */
  let offlineRun = 0;
  let offlineOn = false;
  let disposed = false;
  let wasLoading = false;
  let crosshairFrame = -1;
  let crosshair = null;
  const crosshairOut = { id: 0, enemy: false, distance: 0 };
  const playerHit = createPlayerHit();
  const _poseOff = { x: 0, y: 0, z: 0 };
  const rayHit = createRayHit();
  const aim = { x: 0, y: 0, z: -1 };
  const offs = [];
  const batch = [];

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
    // Deathmatch (6.4) has no sides: everyone else is an enemy. The other three play with sides.
    if (g.room.settings.mode === MODE.DEATHMATCH) return true;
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
    // Drained in Training too (its socket stays up): the session drops the server's room frames then.
    if (ctx.net) drain(ctx.net);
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
    // The killcam's clock (7.5), before the rig picks its mode.
    g.killcam?.update(dt, frame);
    // The slow-motion beat (7.5): the factor the presentation layer runs on (1, or less while the
    // time is bent). The simulation above never sees it: the server's clock is the real one.
    frame.scale = g.killcam?.timeScale?.() || 1;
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

  /** The killcam's subject's scope (overlay amount, or with `zoom` its zoom step). */
  function replayScope(zoom) {
    const s = g.killcam?.getSubject();
    const def = s ? WEAPONS[s.view.weaponId] || null : null;
    if (!def) return 0;
    return zoom ? g.scopeZoom.zoomFor(def) : scopeOverlayFor(def, s.view.adsProgress, g.feel());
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
      // hitbox-pose: the head where its posture has it (the view's offset)
      postureOffset(_poseOff, v.poseAhead || 0, v.poseRight || 0, v.poseUp || 0, v.yaw);
      if (rayVsPlayer(view.x, view.y, view.z, aim.x, aim.y, aim.z, best, v.x, v.y, v.z, v.flags & PFLAG.CROUCHED ? 1 : 0, playerHit, v.yaw, v.lean, _poseOff.x, _poseOff.y, _poseOff.z, (v.flags & PFLAG.DOWNED) !== 0) && playerHit.t < best) {
        best = playerHit.t;
        found = v;
      }
    }
    if (!found) return null;
    if (ctx.world.raycast(view.x, view.y, view.z, aim.x, aim.y, aim.z, best, RAY.BULLET, rayHit) && rayHit.t < best) return null;
    // Behind a bush, a sign panel or an awning: drawn, so hidden, though a bullet would get there.
    if (ctx.world.sightBlocked(view.x, view.y, view.z, view.x + aim.x * best, view.y + aim.y * best, view.z + aim.z * best)) return null;
    if (segmentBlockedBySmoke(view.x, view.y, view.z, view.x + aim.x * best, view.y + aim.y * best, view.z + aim.z * best, g.smokes, now())) return null;
    crosshairOut.id = found.id;
    crosshairOut.enemy = found.enemy;
    crosshairOut.distance = best;
    crosshair = crosshairOut;
    return crosshair;
  }

  /**
   * The crosshair point a ping sends (4.5 `contextPing`): the crosshair target's distance when one
   * is under the crosshair, else the world raycast's hit, else PING_MAX_M along the aim (a ping at
   * the sky). Written into `out`, or null without a living local view or a world.
   */
  function getPingPoint(out) {
    const view = g.local.view;
    if (!view.active || !view.alive || !ctx.world || !out) return null;
    dirFromAngles(aim, view.yaw, view.pitch);
    let dist = PING_MAX_M;
    const target = getCrosshairTarget();
    if (target) dist = Math.min(dist, target.distance);
    else if (ctx.world.raycast(view.x, view.y, view.z, aim.x, aim.y, aim.z, PING_MAX_M, RAY.BULLET, rayHit)) dist = rayHit.t;
    out.x = view.x + aim.x * dist;
    out.y = view.y + aim.y * dist;
    out.z = view.z + aim.z * dist;
    return out;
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
      corrSizes: g.local.stats.corrSizes.slice(),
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
    // Manual checks of the camera layers: game.shake 0.8, game.explode frag 4, game.flinch 40 1
    reg('game.shake', (amount = 0.6) => g.rig.feel.shake.add(Number(amount) || 0));
    reg('game.explode', (kind = 'frag', distance = 4) => g.rig.feel.onExplosion(String(kind), Number(distance) || 0));
    reg('game.flinch', (damage = 30, side = 1) => g.rig.feel.onDamage(Number(damage) || 0, Number(side) || 0, 1));
    // Flyover renders (tools/flyover): `game.flyover` -> the menu flight's lap; `game.flyover 0.25 45` pins
    // the cinematic camera to that phase of a 45 s lap; `game.flyover off` hands it back to the clock.
    reg('game.flyover', (phase, lapSeconds) => {
      if (phase === 'off') g.rig.setCinematicPhase(null);
      else if (phase !== undefined) g.rig.setCinematicPhase(Number(phase), Number(lapSeconds));
      return g.rig.cinematicLap();
    });
    // Offline only: poke the local player.
    reg('game.hurt', (amount = 25) => g.authority?.hurt(amount));
    reg('game.kill', () => g.authority?.hurt(1000));
    reg('game.respawn', () => g.authority?.respawn());
  }

  /**
   * An offline session's match begins (CONTRACT 9.3): a new authority from its chunk fabricates the room and
   * the LIVE match of ctx.session.options. A no-op online or while one runs.
   */
  function startOffline() {
    if (disposed || !g.offline || offlineOn) return;
    offlineOn = true;
    const run = ++offlineRun;
    // A room request still unanswered is cancelled first (Home's CANCEL): Training is not its room.
    session.cancelRequests();
    (authorityChunk ||= loadOffline())
      .then(({ createOfflineAuthority }) => {
        if (disposed || run !== offlineRun) return undefined;
        g.authority = createOfflineAuthority(g);
        return g.authority.start();
      })
      .catch((err) => {
        // A disposed page hears nothing of this (reportError reaches the shell's error toast too);
        // a superseded start is still reported above, but neither toasts nor leaves (CRITIQUE 24.3).
        if (disposed) return;
        ctx.debug.reportError('game.offline', err);
        if (run !== offlineRun) return;
        // A refused chunk is asked for again on the next press.
        authorityChunk = null;
        // It did not open: the session ends again (the app's LEAVE TRAINING), and says so.
        g.events.emit(EV.TOAST, { text: TRAINING_FAILED, kind: 'warn' });
        g.events.emit(EV.UI_LEAVE_ROOM, {});
      });
  }

  /** The offline session ends: its authority torn down and dropped, a start on its way never lands, its room left (8.6). */
  function stopOffline() {
    offlineRun++;
    offlineOn = false;
    const a = g.authority;
    g.authority = null;
    g.spawnPending = false;
    a?.dispose();
    if (g.room) session.leave('left');
  }

  return {
    init(context) {
      ctx = context;
      g.ctx = ctx;
      g.events = ctx.events;
      g.remotes = createInterpolation({ isEnemy, getPlayerInfo: getPlayer });
      g.grenades = createGrenades(g);
      g.rig = createCameraRig(g);
      g.melee = createMeleeFeel(g);
      g.reloadFeel = createReloadFeel(g, (id) => WEAPONS[id] || null);
      g.local = createLocalPlayer(g);
      g.spawnSwap = createSpawnSwap(g);
      serverEvents = createServerEvents(g, loadKillcam);
      session = createSession(g);
      session.wire();
      account = createAccount(g);
      account.wire();
      // CrazyGames' features are a chunk of their own (CONTRACT 9.14): only its players download it.
      if (ctx.portal?.name === 'crazygames' && typeof ctx.portal.install === 'function') {
        loadPortal()
          .then((mod) => {
            if (!disposed) ctx.portal.install(mod, ctx);
          })
          // A disposed page hears nothing of a refused chunk either (CRITIQUE 24.3).
          .catch((err) => {
            if (!disposed) ctx.debug.reportError('game.portal', err);
          });
      }
      if (g.offline) {
        // A ?offline=1 deep link: the authority's chunk (no online player downloads it) is fetched now,
        // in long before the menu, and the first time the app reaches the menu its match begins.
        authorityChunk = loadOffline();
        authorityChunk.catch(() => {});
        const off = ctx.events.on(EV.APP_STATE, (p) => {
          if (p.state !== 'menu') return;
          off();
          startOffline();
        });
        offs.push(off);
      }
      if (ctx.params.cam) g.rig.setFree(ctx.params.cam);
      registerCommands();
      if (ctx.params.botplay) {
        // A refusal after dispose reports nothing, as the portal chunk above (CRITIQUE 24.3).
        return loadBotplay().then((m) => {
          if (!disposed) ctx.input.setOverride(m.createBotplay(ctx));
        }).catch((err) => {
          if (!disposed) ctx.debug.reportError('game.botplay', err);
        });
      }
    },
    update,
    dispose() {
      disposed = true;
      session?.dispose();
      account?.dispose();
      serverEvents?.dispose();
      g.killcam?.dispose?.();
      g.authority?.dispose?.();
      for (const off of offs) off();
      offs.length = 0;
    },

    startOffline,
    stopOffline,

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
    /** The economy (6.9): the server's ledger for this player, null outside an economy match. */
    getEconomy: () => g.economy,

    // match
    getMatch: () => g.match,
    getPhase: () => (g.match ? g.phase : -1),
    getPhaseTimeLeft: () => (g.match && g.phaseEndsAt > 0 ? Math.max(0, g.phaseEndsAt - now()) : 0),
    getTeamScores: () => (g.match ? g.teamScores : NO_SCORES),
    getRound: () => (g.match ? g.round : 0),
    getScores: () => g.scores,
    getScore(id) {
      for (let i = 0; i < g.scores.length; i++) if (g.scores[i].id === id) return g.scores[i];
      return null;
    },
    getResult: () => g.result,
    /** MOST WANTED: the bounty's holder (the local player's id when it is the local player), 0 = nobody. */
    getMostWanted: () => (g.match ? g.bounty : 0),
    /** The bomb state (6.10), or null when Demolition is not being played. */
    getBombState: () => g.bomb,
    /** Stronghold's hill (6.11): the server's site state, null outside Stronghold; read it, never write it. */
    getSiteState: () => (g.site && g.site.id ? g.site : null),
    /** Teammate revive (6.4): a downed player's { by, bleedEndsAt } by id, or null; read it, never write it. */
    getDownState: (id) => (g.downs && g.downs[id]) || null,
    /** The latest per-recipient Graveyard snapshot block, or null outside the match. */
    getZombiesState: () => g.zombiesState || null,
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
    setProfile: (p) => account?.setProfile(p),
    getProgress: () => account?.getProgress() || null,
    getAccountConfig: () => account?.getAccountConfig() || null,
    /** Room requests (create, join, Quick Play) this page has sent. */
    getRoomRequestCount: () => session?.getRequestCount() || 0,
    getAccountStatus: () => account?.getAccountStatus() || { status: 'offline', error: '' },

    // local player
    getLocalState: () => (g.local.hasEntity() ? g.local.cur : null),
    getLocalView: () => g.local.view,
    getSpread: () => g.local.getSpread(),
    // Only the first-person rig arms the scope lens (7.6), so no other camera shows the scope picture; the
    // killcam's replay (7.5) answers for its subject.
    getScopeOverlay() {
      const mode = g.rig.getMode();
      if (mode === 'replay') return replayScope(false);
      return mode === 'first' ? scopeOverlayFor(heldGun(), g.local.view.adsProgress, g.feel()) : 0;
    },
    getScopeZoom() {
      if (g.rig.getMode() === 'replay') return replayScope(true);
      const def = heldGun();
      return def ? g.scopeZoom.zoomFor(def) : 0;
    },
    // Forehand or backhand of the local player's running (or last) knife swing: view and camera only (knifeChain.js).
    getKnifeSide: () => (g.melee ? g.melee.side() : 0),
    stepScopeZoom(dir) {
      const def = heldGun();
      if (!scopeZoomActiveFor(def, g.local.view.adsProgress, g.feel())) return false;
      // Taken even at an end stop, so the press is not passed on (the wheel would switch weapons).
      g.scopeZoom.step(def, dir);
      return true;
    },
    getCrosshairTarget,
    getPingPoint,
    /** The contextual pings relayed to this client (4.5), newest last; polled by the marker and HUD. */
    getContextPings: () => g.contextPings,
    getAimRay(outOrigin, outDir) {
      const view = g.local.view;
      outOrigin.x = view.x;
      outOrigin.y = view.y;
      outOrigin.z = view.z;
      dirFromAngles(outDir, view.yaw, view.pitch);
      return view.active;
    },
    getDeathInfo: () => (g.localDead ? g.deathInfo : null),
    /** ms left of the local player's spawn swap window (a loadout change applies at once), 0 when closed (4.3). */
    getSpawnSwap: () => g.spawnSwap?.left() || 0,
    getCameraMode: () => g.rig.getMode(),
    cycleSpectateCam: () => g.rig.cycleSpectateCam(),
    getSpectateCamMode: () => g.rig.getSpectateCamMode(),
    /** The killcam while it plays (7.5): the HUD's record of it, else null. */
    getReplay: () => (g.killcam?.hud.active ? g.killcam.hud : null),
    /** The slow-motion beat (CONTRACT 7.5): null when the world runs at its own speed. */
    getSlowMo: () => g.killcam?.slowMo?.() || null,
    /** The killcam's views of everyone but its subject (characters' replay roster); empty when none plays. */
    getReplayViews: () => g.killcam?.getViews() || NO_VIEWS,
    /** Whose hands the viewmodel draws while the killcam plays ({ id, view, state, team, camo }), else null: the local player's. */
    getViewSubject: () => g.killcam?.getSubject() || null,

    // remote entities
    getRemotePlayers: () => g.remotes.views,
    getRemotePlayer: getRemoteView,
    getProjectiles: () => (g.killcam?.viewing() ? g.killcam.getProjectiles() : g.grenades.views),
    getSmokes: () => g.smokes,
    getInterpDelay: () => g.remotes.getDelay(),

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
