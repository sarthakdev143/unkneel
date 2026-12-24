// The viewer's stand-in for ctx.game (CONTRACT 11.3): the full getter surface
// of 9.3 over a real PlayerState driven through the real shared sim by a small
// input script, so viewmodel / hud / fx / audio previews animate from real
// timers and real events. Local events go through shared/simEvents.js, never a
// private mapping.

import { EV } from '../../shared/events.js';
import { BUTTON, DT, PHASE, TEAM, PFLAG, EQUIP_PHASE, MAX_PLAYERS } from '../../shared/constants.js';
import { stepPlayer } from '../../shared/sim/playerSim.js';
import { currentSpread } from '../../shared/sim/weaponSim.js';
import { createProjectile, launchProjectile, createProjectileOut, stepProjectile } from '../../shared/sim/projectiles.js';
import { createPlayerState, copyPlayerState, heldGunDef, heldWeaponId, resetForSpawn, createInputCmd, createSimOut, resetSimOut } from '../../shared/playerState.js';
import { createSimEventEmitter } from '../../shared/simEvents.js';
import { WEAPONS, PRIMARY_IDS, EQUIPMENT, causeName } from '../../shared/weapons.js';
import { DEFAULT_LOADOUT, sanitizeLoadout } from '../../shared/loadouts.js';
import { defaultRoomSettings } from '../../shared/protocol.js';
import { verticalFov, adsFov } from '../../shared/ballistics.js';
import { eyeHeight, leanOffset } from '../../shared/pose.js';
import { lerp, dirFromAngles } from '../../shared/math.js';
import { scopeOverlayAmount } from '../../shared/scope.js';

export const MOCK_SCRIPTS = Object.freeze(['idle', 'walk', 'sprint', 'fire', 'reload', 'ads', 'switch', 'melee', 'throw', 'cycle', 'dead', 'leanleft', 'leanright', 'leanads']);

/** Input script: seconds since the script started -> buttons and wanted slot. */
function scriptInput(name, t, out) {
  out.buttons = 0;
  out.slot = 0;
  switch (name) {
    case 'walk':
      out.buttons = BUTTON.FORWARD;
      break;
    case 'sprint':
      out.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
      break;
    case 'fire':
      if (t % 1.6 < 1.0) out.buttons = BUTTON.FIRE;
      break;
    case 'reload': {
      const u = t % 5;
      if (u < 0.35) out.buttons = BUTTON.FIRE;
      else if (u > 0.6 && u < 0.7) out.buttons = BUTTON.RELOAD;
      break;
    }
    case 'ads':
      if (t % 2.5 < 1.5) out.buttons = BUTTON.ADS;
      break;
    case 'switch':
      out.slot = t % 4 < 2 ? 0 : 1;
      break;
    case 'melee':
      if (t % 1.5 < 0.05) out.buttons = BUTTON.MELEE;
      break;
    case 'throw':
      if (t % 3 > 0.3 && t % 3 < 1.2) out.buttons = BUTTON.LETHAL;
      break;
    case 'cycle':
      if (t % 1.8 < 0.05) out.buttons = BUTTON.FIRE;
      break;
    // Peek & fire: the lean held for 1.6 s, then upright for 1.0 s (leanads aims through it).
    case 'leanleft':
      if (t % 2.6 < 1.6) out.buttons = BUTTON.LEAN_LEFT;
      break;
    case 'leanright':
      if (t % 2.6 < 1.6) out.buttons = BUTTON.LEAN_RIGHT;
      break;
    case 'leanads':
      if (t % 2.6 < 1.6) out.buttons = BUTTON.LEAN_RIGHT | BUTTON.ADS;
      break;
    default:
  }
  return out;
}

/**
 * @param {any} ctx the stage ctx (events, settings, world, mapDef are read)
 * @param {{weapon?: string|null, script?: string|null}} [opts]
 */
/** The viewer's `&camo=` (dev only), 'stock' without one. */
function viewerCamo() {
  try {
    return new URLSearchParams(globalThis.location?.search || '').get('camo') || 'stock';
  } catch {
    return 'stock';
  }
}

export function createMockGame(ctx, opts = {}) {
  const events = ctx.events;
  const cur = createPlayerState(1);
  const prev = createPlayerState(1);
  const cmd = createInputCmd();
  const out = createSimOut();
  const input = { buttons: 0, slot: 0 };
  const leanA = { x: 0, y: 0, z: 0 };
  const leanB = { x: 0, y: 0, z: 0 };
  const emitter = createSimEventEmitter((name, payload) => events.emit(name, payload));
  const projOut = createProjectileOut();
  /** @type {Array<import('../../shared/types.js').SimProjectile>} */
  const projectiles = [];
  const projectileViews = [];
  const smokes = [];
  const remotes = [];
  let loadout = sanitizeLoadout({ ...DEFAULT_LOADOUT });
  let script = 'idle';
  let scriptTime = 0;
  /** The camera's pitch: the mock's own script never looks up or down, a preview may ask it to. */
  let pitch = 0;
  let acc = 0;
  let seq = 0;
  let nextProjectileId = 1;
  let spawn = { x: 0, y: 0, z: 0, yaw: 0 };
  let death = null;
  let scores = [];
  let teamScores = [0, 0];
  let free = null;
  const room = {
    code: 'VIEWR', hostId: 1, phase: 'match', settings: defaultRoomSettings(ctx.mapDef?.id || 'testrange'), maxPlayers: MAX_PLAYERS,
    // &camo=<id> in the viewer URL: the local player's equipped camo (the viewmodel reads it).
    players: [{ id: 1, name: 'Operator', team: TEAM.ALPHA, isBot: false, isHost: true, loadout, ping: 24, loaded: true, camo: viewerCamo() }],
  };
  const match = {
    matchId: 1, mapId: room.settings.mapId, mapHash: ctx.mapDef?.hash || 0, mode: 'tdm', scoreLimit: 5, timeLimitMs: 600000, phase: PHASE.LIVE,
    phaseEndsAt: 0, serverTime: 0, tick: 0, teamScores, scores, sweeps: [],
    // The round in play (6.8): the preview stands in a match that is in its second round.
    round: 2,
  };
  /** @type {import('../../shared/types.js').LocalView} */
  const view = {
    active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 60, scopeFov: 60, speed: 0,
    adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: loadout.primary, health: 100, lean: 0,
  };

  const now = () => performance.now();

  function respawn() {
    const sp = ctx.mapDef?.spawns?.alpha?.[0];
    spawn = sp && ctx.mapDef.id !== 'viewer_pad' ? { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw } : { x: 0, y: 0, z: 0, yaw: 0 };
    cur.team = TEAM.ALPHA;
    resetForSpawn(cur, spawn.x, spawn.y, spawn.z, spawn.yaw, loadout);
    // Previews start with the weapon already up, not half way through its draw.
    cur.switchTimer = 0;
    cur.spawnProt = 0;
    copyPlayerState(prev, cur);
    room.players[0].loadout = loadout;
    death = null;
    events.emit(EV.PLAYER_SPAWNED, { playerId: 1, local: true, x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw, primary: loadout.primary, secondary: loadout.secondary, tactical: loadout.tactical });
    events.emit(EV.LOCAL_SPAWNED, { x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw, loadout });
  }

  function tick() {
    copyPlayerState(prev, cur);
    scriptInput(script, scriptTime, input);
    seq += 1;
    cmd.seq = seq;
    cmd.buttons = cur.alive ? input.buttons : 0;
    cmd.slot = cur.alive ? (heldSlot >= 0 ? heldSlot : input.slot) : 0;
    cmd.yaw = spawn.yaw;
    cmd.pitch = 0;
    cmd.rt = Math.round(now());
    resetSimOut(out);
    stepPlayer(cur, cmd, ctx.world, DT, out);
    emitter.emitStep(out, prev, cur, ctx.world);
    if (out.thrown) {
      projectiles.push(launchProjectile(createProjectile(), nextProjectileId++, 1, out.throwAction));
      const a = out.throwAction;
      events.emit(EV.THROW, { playerId: 1, local: true, kind: a.kind, projId: nextProjectileId - 1, x: a.ox, y: a.oy, z: a.oz, vx: a.vx, vy: a.vy, vz: a.vz, fuse: a.fuse });
    }
    // Treadmill: the body animates but stays on its mark, so screenshots are stable.
    cur.x = spawn.x;
    cur.z = spawn.z;
    prev.x = spawn.x;
    prev.z = spawn.z;
    // An endless supply keeps looping scripts going.
    const gun = heldGunDef(cur); // null with the knife out: no magazine to refill
    if (gun && cur.reserve[cur.slot] === 0 && cur.ammo[cur.slot] === 0) cur.reserve[cur.slot] = gun.reserve;
    if (cur.lethalCount === 0 && cur.equipPhase === EQUIP_PHASE.NONE) cur.lethalCount = EQUIPMENT.frag.count;
    if (cur.tacticalCount === 0 && cur.equipPhase === EQUIP_PHASE.NONE) cur.tacticalCount = EQUIPMENT[cur.tactical].count;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      stepProjectile(p, ctx.world, DT, projOut);
      if (projOut.bounced) events.emit(EV.PROJECTILE_BOUNCE, { projId: p.id, kind: p.kind, x: projOut.x, y: projOut.y, z: projOut.z, speed: projOut.speed, surface: 'concrete' });
      if (projOut.exploded) {
        projectiles.splice(i, 1);
        events.emit(EV.EXPLOSION, { kind: p.kind, x: p.x, y: p.y, z: p.z, ownerId: 1, projId: p.id, distance: Math.hypot(p.x - view.x, p.y - view.y, p.z - view.z) });
        if (p.kind === 'smoke') {
          const smoke = { id: p.id, x: p.x, y: p.y, z: p.z, radius: EQUIPMENT.smoke.radius, until: now() + EQUIPMENT.smoke.duration * 1000 };
          smokes.push(smoke);
          events.emit(EV.SMOKE_START, { ...smoke, age: 0 });
        }
      } else if (projOut.lost) {
        projectiles.splice(i, 1);
      }
    }
    scriptTime += DT;
    match.tick += 1;
  }

  function update(dt, frame) {
    if (ctx.world) {
      acc += dt;
      let n = 0;
      while (acc >= DT && n < 5) {
        tick();
        acc -= DT;
        n++;
      }
      if (acc > DT) acc %= DT;
    }
    for (let i = smokes.length - 1; i >= 0; i--) {
      if (smokes[i].until <= now()) {
        events.emit(EV.SMOKE_END, { id: smokes[i].id });
        smokes.splice(i, 1);
      }
    }
    const a = acc / DT;
    const def = heldGunDef(cur);
    const ads = cur.alive ? lerp(prev.adsProgress, cur.adsProgress, a) : 0;
    const crouchT = lerp(prev.crouchT, cur.crouchT, a);
    view.alive = cur.alive;
    view.firstPerson = cur.alive && !free;
    // The leaned eye, as localPlayer draws it: each state's own offset, lerped.
    leanOffset(leanA, prev.yaw, prev.lean);
    leanOffset(leanB, cur.yaw, cur.lean);
    view.lean = cur.alive ? lerp(prev.lean, cur.lean, a) : 0;
    view.x = cur.x + lerp(leanA.x, leanB.x, a);
    view.y = lerp(prev.y, cur.y, a) + eyeHeight(crouchT) + lerp(leanA.y, leanB.y, a);
    view.z = cur.z + lerp(leanA.z, leanB.z, a);
    view.yaw = spawn.yaw;
    view.pitch = pitch;
    view.fov = fovPin ?? (def ? adsFov(verticalFov(ctx.settings.get('fov')), def, ads) : verticalFov(ctx.settings.get('fov')));
    view.scopeFov = view.fov;
    view.speed = Math.hypot(cur.vx, cur.vz);
    view.adsProgress = ads;
    view.crouchT = crouchT;
    view.onGround = cur.onGround;
    view.sprinting = cur.sprinting;
    view.sliding = cur.sliding;
    view.weaponId = heldWeaponId(cur);
    view.health = cur.health;
    if (frame) {
      frame.alpha = a;
      frame.serverTime = now();
      frame.renderTime = now() - 100;
    }
    projectileViews.length = 0;
    for (const p of projectiles) projectileViews.push({ id: p.id, kind: p.kind, x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, owner: p.owner });
  }

  /** A slot the scene pins (the knife for hud:knife), over the script's own; -1 = the script decides. */
  let heldSlot = -1;
  /** A pinned view FOV (degrees) over the view's own, or null: the scope check's zoomed reference. */
  let fovPin = null;
  const dev = {
    /** Whether a preview may arm the stage's scope lens (the hud:scope pin); tools hold it off for a reference frame. */
    lens: true,
    /** The FOV a scene pinned for the lens (hud:scope's scopeFov), for tools that reference against it. */
    scopeFov: 0,
    setLens(on) {
      dev.lens = on !== false;
    },
    setFovPin(deg) {
      const v = Number(deg);
      fovPin = Number.isFinite(v) && v > 0 && v < 180 ? v : null;
    },
    holdSlot(slot) {
      heldSlot = slot;
      if (slot >= 0) {
        cur.slot = slot; // straight into the hands (the sim also keeps it there)
        copyPlayerState(prev, cur);
      }
    },
    /** Respawn the mock player with this weapon in hand. */
    setWeapon(id) {
      const def = WEAPONS[id];
      if (!def) return;
      loadout = def.slotType === 'primary' ? { ...loadout, primary: id } : { ...loadout, secondary: id };
      respawn();
      if (def.slotType === 'secondary') {
        // Put the secondary straight into the hands.
        cur.slot = 1;
        copyPlayerState(prev, cur);
      }
      view.weaponId = id;
    },
    /** The camera's pitch in radians: a preview that needs the view to look down (the scope check). */
    setPitch(value) {
      pitch = Number.isFinite(Number(value)) ? Number(value) : 0;
    },
    setScript(name) {
      script = MOCK_SCRIPTS.includes(name) ? name : 'idle';
      scriptTime = 0;
      if (script === 'dead') dev.setDead({ killerName: 'Marlow', cause: 'kr7', headshot: false, killerHp: 64, respawnIn: 4 });
      else if (!cur.alive) respawn();
      if (script === 'cycle' && WEAPONS[loadout.primary].cycleTime === 0) dev.setWeapon(PRIMARY_IDS.find((id) => WEAPONS[id].cycleTime > 0) || loadout.primary);
    },
    /** @param {{killerName: string, cause: string, headshot: boolean, killerHp: number, respawnIn: number}|null} info */
    setDead(info) {
      if (!info) {
        respawn();
        return;
      }
      cur.alive = false;
      cur.health = 0;
      death = {
        killerId: 2, killerName: info.killerName, cause: info.cause, causeName: causeName(info.cause), headshot: !!info.headshot,
        killerHp: info.killerHp, respawnAt: now() + (info.respawnIn || 4) * 1000,
      };
      events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 2, cause: info.cause, headshot: !!info.headshot, x: cur.x, y: cur.y, z: cur.z, dx: 0, dz: 1 });
      events.emit(EV.LOCAL_DIED, { killerId: 2, killerName: info.killerName, cause: info.cause, headshot: !!info.headshot, killerHp: info.killerHp, respawnAt: death.respawnAt });
    },
    setScores(rows, scoresByTeam) {
      scores = rows.slice().sort((x, y) => y.score - x.score || x.id - y.id);
      match.scores = scores;
      if (scoresByTeam) {
        teamScores = [scoresByTeam[0], scoresByTeam[1]];
        match.teamScores = teamScores;
      }
      events.emit(EV.SCORE_CHANGED, { teamScores, scores });
    },
    /** n static remote players in a ring around the origin, alternating teams. */
    setDummies(n) {
      remotes.length = 0;
      room.players.length = 1;
      const count = Math.max(0, Math.min(n | 0, MAX_PLAYERS - 1));
      for (let i = 0; i < count; i++) {
        const angle = (i / Math.max(count, 1)) * Math.PI * 2;
        const team = i % 2 === 0 ? TEAM.BRAVO : TEAM.ALPHA;
        const name = `Dummy ${i + 1}`;
        room.players.push({ id: i + 2, name, team, isBot: true, isHost: false, loadout, ping: 0, loaded: true });
        remotes.push({
          id: i + 2, name, team, isBot: true, enemy: team !== TEAM.ALPHA, alive: true, x: spawn.x + Math.sin(angle) * 5, y: spawn.y, z: spawn.z - Math.cos(angle) * 5,
          vx: 0, vy: 0, vz: 0, yaw: angle + Math.PI, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: loadout.primary, health: 100,
        });
      }
    },
    /** Inject any bus event (HUD / audio previews). */
    emit: (name, payload) => events.emit(name, payload),
  };

  const getPlayer = (id) => room.players.find((p) => p.id === id) || null;
  const game = {
    update,
    dev,
    // room
    getRoom: () => room,
    getLocalId: () => 1,
    isHost: () => true,
    getPlayer,
    getPlayerName: (id) => (id ? getPlayer(id)?.name || '' : ''),
    getTeamOf: (id) => getPlayer(id)?.team || TEAM.NONE,
    isEnemy: (id) => id !== 1 && (getPlayer(id)?.team || TEAM.NONE) !== TEAM.ALPHA,
    getSelectableMaps: () => [{ id: match.mapId, name: ctx.mapDef?.name || match.mapId, blurb: ctx.mapDef?.blurb || '' }],
    getLoadout: () => loadout,
    // match
    getMatch: () => match,
    getPhase: () => PHASE.LIVE,
    // The round's clock, not the match's (6.8): a live round is fought inside a minute and a half.
    getPhaseTimeLeft: () => Math.max(0, 90000 - scriptTime * 1000),
    getRound: () => match.round || 0,
    getTeamScores: () => teamScores,
    getScores: () => scores,
    getScore: (id) => scores.find((r) => r.id === id) || null,
    getResult: () => null,
    isSweepActive: () => false,
    getServerTime: now,
    // account (a viewer scene may set game.profile)
    getProfile: () => game.profile || null,
    getProgress: () => null,
    getAccountConfig: () => null,
    getAccountStatus: () => ({ status: game.profile ? game.profile.kind : 'offline', error: '' }),
    // local player
    getLocalState: () => cur,
    getLocalView: () => view,
    getSpread: () => (cur.alive ? currentSpread(cur) : 0),
    getScopeOverlay: () => (cur.alive && !free ? scopeOverlayAmount(WEAPONS[view.weaponId], view.adsProgress) : 0),
    // The mock keeps every gun at its adsZoom and takes no zoom press.
    getScopeZoom() {
      const def = heldGunDef(cur);
      return cur.alive && def ? def.adsZoom : 0;
    },
    stepScopeZoom: () => false,
    getCrosshairTarget: () => null,
    getAimRay(outOrigin, outDir) {
      outOrigin.x = view.x;
      outOrigin.y = view.y;
      outOrigin.z = view.z;
      dirFromAngles(outDir, view.yaw, view.pitch);
      return true;
    },
    getDeathInfo: () => death,
    getCameraMode: () => (free ? 'free' : cur.alive ? 'first' : 'death'),
    // remote entities
    getRemotePlayers: () => remotes,
    getRemotePlayer: (id) => remotes.find((r) => r.id === id) || null,
    getProjectiles: () => projectileViews,
    getSmokes: () => smokes,
    getInterpDelay: () => 100,
    // dev
    setFreeCamera(pose) {
      free = pose || null;
    },
    teleport(x, y, z) {
      spawn = { x, y, z, yaw: spawn.yaw };
      cur.x = x;
      cur.y = y;
      cur.z = z;
      copyPlayerState(prev, cur);
    },
  };

  if (opts.weapon && WEAPONS[opts.weapon]) dev.setWeapon(opts.weapon);
  else respawn();
  if (opts.script) dev.setScript(opts.script);
  return game;
}
