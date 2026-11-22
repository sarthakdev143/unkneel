// ctx.characters (CONTRACT 9.9): third-person soldiers for every remote
// player, their corpses (and the local player's), name tags, Kill Confirmed
// dog tags and the grenades in flight; emits the derived movement events of
// remote players.
//
//   models/character/*   the soldier: skeleton, one skinned mesh, material, animator
//   remotePlayers.js     one soldier per interpolated view, LOD, tags, derived events
//   corpses.js           death falls, linger, fade
//   grenades.js          pooled equipment models along getProjectiles()
//   nameTags.js          sprites, rasterised once per name
//   tagLayout.js         the tags on screen: clear of the crosshair, no overlaps (polish 2)

import * as THREE from 'three';
import { WEAPONS, MELEE } from '../../../shared/weapons.js';
import { knifeFeel } from '../../../shared/knifeVariants.js';

/** Seconds after a Training knife variant's hit that the rest of its flinch lands: as the hit flash (0.11 s) fades. */
const LATE_FLINCH = 0.11;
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

/** Full-detail range in metres per quality preset, and how many soldiers may use it at once. */
/** The teams a match's soldiers are drawn for (0 in the free-for-all modes). */
const WARM_TEAMS = Object.freeze([0, 1, 2]);
const LOD_NEAR = Object.freeze({ low: 9, medium: 16, high: 24, ultra: 34 });
const LOD_MAX = Object.freeze({ low: 2, medium: 4, high: 6, ultra: 11 });
const _m = new THREE.Vector3();

export function createCharacters() {
  /** @type {any} */
  let ctx = null;
  /** @type {any} */
  let env = null;
  /** @type {ReturnType<typeof createRemotePlayers>|null} */
  let players = null;
  /** @type {ReturnType<typeof createCorpses>|null} */
  let corpses = null;
  /** @type {ReturnType<typeof createGrenades>|null} */
  let grenades = null;
  /** @type {ReturnType<typeof createDogTags>|null} */
  let dogtags = null;
  const offs = [];
  const lodBudget = { budget: 6 };
  let lodMax = 6;
  /**
   * A Training knife variant's heavier blow (shared/knifeVariants.js `feel.flinch`): half its flinch
   * lands with the hit, the rest LATE_FLINCH seconds later, as the white hit flash fades, so the
   * target is still reeling when it can be seen again. One at a time (n 0: none).
   */
  const lateFlinch = { id: 0, dx: 0, dz: 0, n: 0, t: 0 };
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

  function anchorWorld(playerId, which, out) {
    const e = players?.get(playerId);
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
      env = { ctx, materials: createKitMaterials(ctx), weapons: createWeaponRack(ctx), pool, tags: createNameTags() };
      players = createRemotePlayers(env);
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
      /** The kind of the local player's last knife answer (its HIT follows it): a Training variant's flinch. */
      let knifeKind = -1;
      on(EV.MELEE, (p) => {
        // The strike of a swing (its `kind`: quick, slash or stab); the view's flags show its start.
        if (!p.local) soldierOf(p.playerId)?.animator.melee(p.kind);
        else knifeKind = p.kind;
      });
      on(EV.THROW, (p) => {
        if (!p.local) soldierOf(p.playerId)?.animator.throwEquip(p.kind);
      });
      on(EV.HIT, (p) => {
        if (!p.victimLocal && !p.fatal) {
          const animator = soldierOf(p.victimId)?.animator;
          // A Training knife variant's blow lands harder: `feel.flinch` hits' worth (shared/knifeVariants.js),
          // half now and half as the hit flash fades (lateFlinch).
          const feel = p.attackerLocal && p.cause === MELEE.id ? knifeFeel(knifeKind) : null;
          const now = feel ? Math.ceil(feel.flinch / 2) : 1;
          for (let i = now; animator && i > 0; i--) animator.flinch(p.x - p.sx, p.z - p.sz);
          if (feel && feel.flinch > now) Object.assign(lateFlinch, { id: p.victimId, dx: p.x - p.sx, dz: p.z - p.sz, n: feel.flinch - now, t: LATE_FLINCH });
        }
        if (p.attackerLocal && !p.victimLocal && !p.fatal) players?.flash(p.victimId);
      });
      on(EV.PLAYER_DIED, onDied);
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
      if (lateFlinch.n > 0 && (lateFlinch.t -= dt) <= 0) {
        const animator = players.get(lateFlinch.id)?.soldier?.animator;
        for (let i = lateFlinch.n; animator && i > 0; i--) animator.flinch(lateFlinch.dx, lateFlinch.dz);
        lateFlinch.n = 0;
      }
      lodBudget.budget = lodMax;
      players.update(dt, lodBudget);
      corpses.update(dt);
      grenades.update(dt);
      const you = ctx.game?.getLocalId?.() || 0;
      dogtags?.update(dt, ctx.game?.getTeamOf?.(you) || 0);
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
