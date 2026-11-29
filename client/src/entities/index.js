// ctx.characters (CONTRACT 9.9): third-person soldiers for every remote
// player, their corpses (and the local player's), name tags, Kill Confirmed
// dog tags and the grenades in flight; emits the derived movement events of
// remote players.
//
//   models/character/*   the soldier: skeleton, one skinned mesh, material, animator
//   remotePlayers.js     one soldier per interpolated view, LOD, tags, derived events (and the killcam's
//                        replay roster: the replay's views, the live soldiers borrowed by id)
//   corpses.js           death falls, linger, fade
//   grenades.js          pooled equipment models along getProjectiles()
//   nameTags.js          sprites, rasterised once per name
//   tagLayout.js         the tags on screen: clear of the crosshair, no overlaps (polish 2)

import * as THREE from 'three';
import { WEAPONS, causeIndex } from '../../../shared/weapons.js';
import { EV } from '../../../shared/events.js';
import { PFLAG } from '../../../shared/constants.js';
import { createSoldier } from '../models/character/soldier.js';
import { loadScanSoldier, clearScanSoldier, prepareScanTextures } from '../models/character/scanSoldier.js';
import { createKitMaterials } from '../models/character/kitMaterial.js';
import { createWeaponRack } from '../models/character/weaponRack.js';
import { disposeSoldierGeometry, soldierGeometry } from '../models/character/soldierMesh.js';
import { createRemotePlayers } from './remotePlayers.js';
import { createSoldierPool } from './pool.js';
import { createCorpses } from './corpses.js';
import { createGrenades } from './grenades.js';
import { createNameTags } from './nameTags.js';
import { createDogTags } from './dogtags.js';

/**
 * A knife hit that does not kill lands with weight (2026-11-24): the victim's flinch (its eased pitch and
 * roll springs, gestures.js) this much harder than a bullet's; a slash (55) is two hits, and the first
 * must read too.
 */
export const KNIFE_FLINCH = 1.8;
const KNIFE_CAUSE = causeIndex('knife');

/** Full-detail range in metres per quality preset, and how many soldiers may use it at once. */
/** The teams a match's soldiers are drawn for (0 in the free-for-all modes). */
const WARM_TEAMS = Object.freeze([0, 1, 2]);
const LOD_NEAR = Object.freeze({ low: 9, medium: 16, high: 24, ultra: 34 });
const LOD_MAX = Object.freeze({ low: 2, medium: 4, high: 6, ultra: 11 });
const _m = new THREE.Vector3();
/**
 * The lens never sits inside a body (firstrun-2): in the death camera a soldier, living or a corpse,
 * whose feet-to-head line passes this close to the camera is not drawn that frame: its body, shoulders
 * and gun about 0.7 m from the lens (a 0.7 m line left a finisher's chest filling half the frame).
 */
export const NEAR_LENS = 1;
/** Nothing starts further off across the ground than a body's length (under 2 m, feet to head) plus NEAR_LENS. */
const NEAR_REACH = (2 + NEAR_LENS) ** 2;

/** Is the line from the soldier's feet to its head within NEAR_LENS of the camera at `c`? */
function nearLens(s, c) {
  const o = s.object.position;
  const ax = o.x - c.x;
  const ay = o.y + 0.1 - c.y;
  const az = o.z - c.z;
  if (ax * ax + az * az > NEAR_REACH) return false;
  const head = s.anchors.head;
  head.updateWorldMatrix(true, false);
  _m.setFromMatrixPosition(head.matrixWorld);
  const bx = _m.x - o.x;
  const by = _m.y - o.y - 0.1;
  const bz = _m.z - o.z;
  const len = bx * bx + by * by + bz * bz;
  const k = len > 0 ? Math.max(0, Math.min(1, -(ax * bx + ay * by + az * bz) / len)) : 0;
  return (ax + bx * k) ** 2 + (ay + by * k) ** 2 + (az + bz * k) ** 2 < NEAR_LENS * NEAR_LENS;
}

export function createCharacters() {
  /** @type {any} */
  let ctx = null;
  /** @type {any} */
  let env = null;
  /** @type {ReturnType<typeof createRemotePlayers>|null} */
  let players = null;
  /**
   * The killcam's roster (7.5): the replay's views (game.getReplayViews), drawn with the live soldiers
   * borrowed by id (`lent`), a pool soldier only for one that is a corpse now (or the victim, you).
   * While it plays the live roster is suspended: nothing poses or updates it.
   * @type {ReturnType<typeof createRemotePlayers>|null}
   */
  let replay = null;
  let replaying = false;
  /** @type {Map<number, any>} */
  const lent = new Map();
  /** Spare soldiers to have in the pool before the cut (built one a frame during the death's beat). */
  let warmSpare = 0;
  /** @type {ReturnType<typeof createCorpses>|null} */
  let corpses = null;
  /** @type {ReturnType<typeof createGrenades>|null} */
  let grenades = null;
  /** @type {ReturnType<typeof createDogTags>|null} */
  let dogtags = null;
  const offs = [];
  const lodBudget = { budget: 6 };
  let lodMax = 6;
  /** A view-shaped object for building the local player's corpse. */
  const localPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: 0, weaponId: 'kr7' };
  const pool = createSoldierPool(() => env);

  /** Set once init has compiled the programs below; a preset change compiles them again. */
  let warmed = false;

  /**
   * Compile the soldier's program and every camo's held-gun program for the world as it is lit now,
   * so neither an enemy nor a camo compiles at first sight in a match. Run at init and after each
   * preset change (the number of lights in the world, which every program holds, follows the preset).
   * The camo part is one plain mesh per pattern kind (weaponModels.buildCamoWarmup): a held gun is plain
   * meshes, and a stock gun carries no camo code.
   */
  async function warmPrograms() {
    try {
      const first = createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' });
      await ctx.engine?.precompile?.(first.object);
      pool.release(first);
      const camos = ctx.weaponModels?.buildCamoWarmup?.() || null;
      if (camos) await ctx.engine?.precompile?.(camos);
    } catch (err) {
      ctx.debug?.reportError?.('characters', err);
    }
  }

  /**
   * A soldier holding the player's own primary, hidden in the world while a match loads (onMatchStart
   * to MATCH_READY), for the app's warm-up behind the loading screen (engine.prepareScenes, CONTRACT
   * 7.1): its programs, its held gun's and its shadow's are made and drawn once before the first
   * enemy shows, not in the match's first frames (players spawn after MATCH_READY).
   */
  /** @type {any[]} */
  let matchWarm = [];
  /** @type {THREE.Sprite | null} */
  let warmTag = null;
  /**
   * The first frames of a match drew every spawned player for the first time: a soldier built per
   * player (skeleton, material), its bone texture, the buffers of its level of detail, its name tag's
   * program (481-803 ms on an Intel HD 4000). So while it loads, one soldier per team and level of
   * detail stands hidden in the world for the warm-up (each drawn once, offscreen, under the real
   * lights), and a name tag beside them; at MATCH_READY the soldiers go into the pool, so the
   * players who spawn take them as they are, and the tag goes.
   */
  function warmSoldier(weaponId) {
    if (matchWarm.length > 0 || !ctx?.engine?.scene) return;
    try {
      for (const team of WARM_TEAMS) {
        for (const lod of [0, 1]) {
          const soldier = createSoldier(env, { team, lod, weaponId });
          soldier.object.visible = false;
          ctx.engine.scene.add(soldier.object);
          matchWarm.push(soldier);
        }
      }
      const tag = new THREE.CanvasTexture(typeof document !== 'undefined' ? document.createElement('canvas') : { width: 1, height: 1 });
      tag.colorSpace = THREE.SRGBColorSpace;
      tag.generateMipmaps = true;
      tag.minFilter = THREE.LinearMipmapLinearFilter;
      warmTag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tag, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, opacity: 0 }));
      warmTag.name = 'warm-name-tag';
      warmTag.visible = false;
      ctx.engine.scene.add(warmTag);
    } catch (err) {
      ctx.debug?.reportError?.('characters', err);
    }
  }
  function dropWarmSoldier() {
    for (const soldier of matchWarm.splice(0)) pool.release(soldier);
    if (warmTag) {
      warmTag.removeFromParent();
      warmTag.material.map?.dispose();
      warmTag.material.dispose();
      warmTag = null;
    }
  }

  function applyQuality() {
    const preset = ctx.engine?.getQuality?.()?.preset || 'high';
    players?.setLodNear(LOD_NEAR[preset] || LOD_NEAR.high);
    lodMax = LOD_MAX[preset] || LOD_MAX.high;
    env?.materials.sync();
    prepareScan();
  }

  /** The scan soldier's maps: the preset's anisotropy (held to the GPU), uploaded now rather than at first sight. */
  function prepareScan() {
    const engine = ctx?.engine;
    let want = 1;
    let max = 1;
    try {
      want = engine?.getQuality?.()?.params?.anisotropy ?? 1;
      max = engine?.getMaxAnisotropy?.() ?? 1;
    } catch {
      want = max = 1;
    }
    try {
      prepareScanTextures(Math.min(want, max || 1), engine?.renderer ?? null);
    } catch (err) {
      ctx?.debug?.reportError?.('characters', err);
    }
  }

  function onQualityChanged() {
    applyQuality();
    if (warmed) warmPrograms();
  }

  function clearWorld() {
    endReplay();
    players?.clear();
    corpses?.clear();
    grenades?.clear();
    dogtags?.clear();
  }

  /** A dog tag appeared, was taken, or expired. Take and end both drop the plate. */
  function onDogTag(ev) {
    if (!dogtags) return;
    if (ev.action === 'spawn') dogtags.spawn(ev);
    else dogtags.remove(ev.id);
  }

  /** The killcam's clock rate (slowed into the moment, 0 on the freeze): the replay's bodies move with it. */
  function replayRate() {
    const r = ctx.game?.getReplay?.()?.rate;
    return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 1;
  }

  /** PLAYER_DIED: the soldier becomes the corpse; the local player gets one built from the predicted state. */
  function onDied(p) {
    if (!players || !corpses || !ctx.engine?.scene) return;
    let soldier = null;
    if (p.local) {
      const game = ctx.game;
      const state = game?.getLocalState?.();
      const view = game?.getLocalView?.();
      localPose.x = state ? state.x : p.x;
      localPose.y = state ? state.y : p.y;
      localPose.z = state ? state.z : p.z;
      localPose.yaw = view ? view.yaw : state ? state.yaw : 0;
      localPose.pitch = view ? view.pitch : 0;
      localPose.vx = state ? state.vx : 0;
      localPose.vy = state ? state.vy : 0;
      localPose.vz = state ? state.vz : 0;
      const crouched = state ? state.crouchT > 0.5 : false;
      localPose.flags = PFLAG.ALIVE | (!state || state.onGround ? PFLAG.ON_GROUND : 0) | (crouched ? PFLAG.CROUCHED : 0) | (state && state.sliding ? PFLAG.SLIDING : 0);
      localPose.weaponId = view?.weaponId || 'kr7';
      soldier = pool.acquire(game?.getTeamOf?.(p.playerId) || 0, localPose.weaponId, 0);
      soldier.animator.setPose(localPose);
      soldier.animator.reset();
      ctx.engine.scene.add(soldier.object);
    } else {
      const view = ctx.game?.getRemotePlayer?.(p.playerId);
      soldier = players.take(p.playerId);
      if (!soldier || !soldier.userData) {
        // Never drawn (just joined, hidden since its last life): pose one from the frozen view.
        if (!view) {
          if (soldier) pool.release(soldier);
          return;
        }
        if (!soldier) soldier = pool.acquire(view.team, view.weaponId, 1);
        soldier.animator.setPose(view);
        soldier.animator.reset();
        ctx.engine.scene.add(soldier.object);
      }
    }
    soldier.object.visible = true;
    corpses.add(soldier, p.dx || 0, p.dz || 0, !!p.headshot);
  }

  /** The killcam's replay ends: every borrowed soldier back to its owner, the rest to the pool. */
  function endReplay() {
    if (!replaying) return;
    replaying = false;
    replay?.clear();
    for (const [id, soldier] of lent) if (!players?.restore(id, soldier)) pool.release(soldier);
    lent.clear();
    if (dogtags) dogtags.object.visible = true;
  }
  /** REPLAY_STATE: `lead` gets spare soldiers ready; `play` suspends the live roster; `end` gives it all back. */
  function onReplayState(p) {
    if (p.phase === 'lead') warmSpare = 2;
    else if (p.active) {
      if (!replaying) players?.hideAll();
      replaying = true;
    } else endReplay();
  }
  const replaySoldierOf = (id) => replay?.get(id)?.soldier || null;
  /** A replay event to the replay's bodies (7.5): the live handlers find no borrowed soldier. */
  function onReplayEvent(p) {
    if (!replaying) return;
    switch (p.type) {
      case 'fire':
        replaySoldierOf(p.playerId)?.animator.fire();
        return;
      case 'reload':
        replaySoldierOf(p.playerId)?.animator.reload(!!p.empty);
        return;
      case 'melee':
        replaySoldierOf(p.playerId)?.animator.melee(p.kind);
        return;
      case 'throw':
        replaySoldierOf(p.playerId)?.animator.throwEquip(p.kind);
        return;
      case 'hit':
        if (!p.fatal && !p.victimSubject) replaySoldierOf(p.victimId)?.animator.flinch(p.x - p.sx, p.z - p.sz, p.cause === 'knife' ? KNIFE_FLINCH : 1);
        // The subject's hit: its confirmation on the body, as it saw it.
        if (p.subject) replay?.flash(p.victimId);
        return;
      default:
    }
  }

  function anchorWorld(playerId, which, out) {
    const e = (replaying ? replay : players)?.get(playerId);
    if (!e || !e.soldier || !e.shown) return null;
    const node = which === 'muzzle' ? e.soldier.animator.getMuzzle() : e.soldier.anchors.head;
    node.updateWorldMatrix(true, false);
    _m.setFromMatrixPosition(node.matrixWorld);
    out.x = _m.x;
    out.y = _m.y;
    out.z = _m.z;
    return out;
  }

  return {
    async init(context) {
      ctx = context;
      // Training (an offline session: every soldier a practice target) draws its tags small and calm (9.9).
      env = { ctx, materials: createKitMaterials(ctx), weapons: createWeaponRack(ctx), pool, tags: createNameTags({ practice: !!ctx?.session?.offline }) };
      players = createRemotePlayers(env);
      replay = createRemotePlayers({
        ...env,
        pool: {
          acquire(team, weaponId, lod, id) {
            const soldier = players?.lend(id) || null;
            if (!soldier) return pool.acquire(team, weaponId, lod);
            lent.set(id, soldier);
            soldier.setTeam(team);
            soldier.setLod(lod);
            soldier.animator.setWeapon(weaponId || '');
            return soldier;
          },
          release(soldier, id) {
            if (lent.get(id) === soldier) {
              lent.delete(id);
              if (!players?.restore(id, soldier)) pool.release(soldier);
            } else pool.release(soldier);
          },
        },
      }, { views: () => ctx.game?.getReplayViews?.() || [], tags: false });
      corpses = createCorpses(env);
      grenades = createGrenades(env);
      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      const soldierOf = (id) => players?.get(id)?.soldier || null;
      on(EV.PLAYER_LEFT, (p) => players?.remove(p.id));
      // The name tags' size on screen follows the view (a canvas read before layout is 300 x 150: RESIZE follows at boot).
      on(EV.RESIZE, (p) => players?.setView(p.width, p.height));
      on(EV.WORLD_UNLOADED, clearWorld);
      on(EV.MATCH_CLOSED, clearWorld);
      on(EV.MATCH_READY, dropWarmSoldier);
      on(EV.MATCH_CLOSED, dropWarmSoldier);
      on(EV.DOG_TAG, onDogTag);
      on(EV.WORLD_LOADED, () => env.materials.sync());
      on(EV.QUALITY_CHANGED, onQualityChanged);
      on(EV.REMOTE_FIRE, (p) => soldierOf(p.playerId)?.animator.fire());
      on(EV.REMOTE_RELOAD, (p) => soldierOf(p.playerId)?.animator.reload(!!p.empty));
      on(EV.MELEE, (p) => {
        // The strike of a swing (its `kind`: quick, slash or stab); the view's flags show its start.
        if (!p.local) soldierOf(p.playerId)?.animator.melee(p.kind);
      });
      on(EV.THROW, (p) => {
        if (!p.local) soldierOf(p.playerId)?.animator.throwEquip(p.kind);
      });
      on(EV.HIT, (p) => {
        if (!p.victimLocal && !p.fatal) soldierOf(p.victimId)?.animator.flinch(p.x - p.sx, p.z - p.sz, p.cause === KNIFE_CAUSE ? KNIFE_FLINCH : 1);
        if (p.attackerLocal && !p.victimLocal && !p.fatal) players?.flash(p.victimId);
      });
      on(EV.PLAYER_DIED, onDied);
      on(EV.REPLAY_STATE, onReplayState);
      on(EV.REPLAY_EVENT, onReplayEvent);
      on(EV.PLAYER_SPAWNED, (p) => {
        if (!p.local) players?.respawn(p.playerId, p.primary);
      });
      applyQuality();
      // The realistic soldier (scanSoldier.js); the procedural one stays if it does not load.
      if (!ctx.params?.classicSoldier) {
        const scan = await loadScanSoldier();
        if (!scan && typeof window !== 'undefined') ctx.debug?.log?.('characters: the scan soldier did not load, using the procedural one');
      }
      // Its maps go up behind the loading screen, at the preset's anisotropy.
      prepareScan();
      // Generate the cloth finish, build both meshes and compile the soldier's shader now,
      // not when the first enemy comes into view.
      await env.materials.warmup();
      for (const lod of [0, 1]) soldierGeometry(lod, 0);
      await warmPrograms();
      // Two shared plates. Compile both tints now, then hide them until a tag drops.
      dogtags = createDogTags();
      if (ctx.engine?.scene) ctx.engine.scene.add(dogtags.object);
      dogtags.prime();
      try {
        await ctx.engine?.precompile?.(dogtags.object);
      } catch (err) {
        ctx.debug?.reportError?.('characters', err);
      }
      dogtags.clear();
      warmed = true;
    },
    onMatchStart(match) {
      players?.clear();
      corpses?.clear();
      grenades?.clear();
      // The page goes in and out of Training: its tags' style is the session's, each match.
      env?.tags.setPractice(!!ctx?.session?.offline);
      const loadout = ctx.settings?.get?.('loadout');
      warmSoldier(loadout && WEAPONS[loadout.primary] ? loadout.primary : 'kr7');
      const tags = match && match.tags;
      if (dogtags && Array.isArray(tags)) {
        for (let i = 0; i < tags.length; i++) dogtags.spawn(tags[i]);
      }
      applyQuality();
    },
    onMatchEnd() {
      clearWorld();
    },
    update(dt) {
      if (!players) return;
      lodBudget.budget = lodMax;
      // The killcam: its roster instead of the live one (its clock's rate: slowed, held), the corpses hidden.
      if (replaying) replay.update(dt * replayRate(), lodBudget);
      else players.update(dt, lodBudget);
      corpses.update(dt);
      if (warmSpare > 0) {
        warmSpare--;
        if (pool.size() < 2) pool.release(createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' }));
      }
      const cam = ctx.engine?.camera?.position;
      const cull = !!cam && ctx.game?.getCameraMode?.() === 'death';
      // Corpses are shown here every frame; a living soldier hidden here keeps its place in the game (its
      // anchors, its events), its name tag goes with it.
      const dead = corpses.list;
      for (let i = 0; i < dead.length; i++) dead[i].soldier.object.visible = !replaying && (!cull || !nearLens(dead[i].soldier, cam));
      if (dogtags) dogtags.object.visible = !replaying;
      const live = players.list;
      for (let i = 0; cull && i < live.length; i++) {
        const e = live[i];
        if (e.shown && e.soldier && nearLens(e.soldier, cam)) {
          e.soldier.object.visible = false;
          e.tag.hide();
        }
      }
      grenades.update(dt);
      const you = ctx.game?.getLocalId?.() || 0;
      dogtags?.update(dt, ctx.game?.getTeamOf?.(you) || 0);
    },
    /** Dev and tests: the soldiers of the live and the replay roster, the corpses. */
    _dev: {
      liveSoldier: (id) => players?.get(id)?.soldier || null,
      replaySoldier: (id) => replaySoldierOf(id),
      corpses: () => (corpses ? corpses.list.map((c) => c.soldier) : []),
    },
    getMuzzleWorld: (playerId, out) => anchorWorld(playerId, 'muzzle', out),
    getHeadWorld: (playerId, out) => anchorWorld(playerId, 'head', out),
    /**
     * @param {{team: 0|1|2, lod?: 0|1, weaponId?: string}} opts
     * @returns {{object: THREE.Group, animator: any}}
     */
    buildSoldier(opts) {
      if (!env) env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null), pool, tags: createNameTags() };
      env.materials.sync();
      const soldier = createSoldier(env, opts || { team: 0 });
      return { object: soldier.object, animator: soldier.animator };
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      clearWorld();
      grenades?.dispose();
      if (dogtags) {
        dogtags.object.removeFromParent();
        dogtags.dispose();
        dogtags = null;
      }
      pool.dispose();
      env?.tags.dispose();
      env?.materials.dispose();
      env?.weapons.dispose();
      disposeSoldierGeometry();
      clearScanSoldier();
      players = null;
      corpses = null;
      grenades = null;
      env = null;
    },
  };
}
