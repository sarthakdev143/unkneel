// RemotePlayers (CONTRACT 9.9): one soldier per entry of
// ctx.game.getRemotePlayers(), posed from the interpolated view every frame.
// Visibility has one source, `view.alive`. Also here: distance LOD, name tags
// and the movement events derived for remote players (FOOTSTEP from the
// animated footfalls, JUMP / LAND / SLIDE from flag edges), within 40 m only.

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { PFLAG, STEP_KIND_NAMES, STEP_KIND } from '../../../shared/constants.js';
import { isHardLanding } from '../../../shared/ballistics.js';
import { SURFACE_IDS } from '../../../shared/materials.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { hudScaleFor, hudSizeScale, nameTagAngle } from '../../../shared/hudSize.js';
import { aimFeel } from '../../../shared/aimFeel.js';
import { layoutTags, projectTag } from './tagLayout.js';
import { SCOPE_LENS } from '../../../shared/scope.js';

const EVENT_RANGE = 40;
/** Beyond this the animation runs every other frame. */
const HALF_RATE_RANGE = 45;
const TAG_RANGE = 120;
/** Scope glint: an aiming enemy's glass flashes only inside this range and cone. */
const GLINT_RANGE = 70;
const GLINT_COS = Math.cos((12 * Math.PI) / 180);

/**
 * Whether an enemy is aiming a magnifying scope within range and 12° of the local eye's bearing.
 * Pure (the caller places the sprite), so the gating is unit-testable.
 * @param {{enemy: boolean, flags: number, x: number, z: number, yaw: number, weaponId: string}} view
 * @param {number} lx @param {number} lz local eye position (camera)
 * @returns {boolean}
 */
export function scopeGlintDue(view, lx, lz) {
  if (!view?.enemy || (view.flags & PFLAG.ADS) === 0) return false;
  if (!WEAPONS[view.weaponId]?.optic?.startsWith('scope')) return false;
  const dx = lx - view.x;
  const dz = lz - view.z;
  const d2 = dx * dx + dz * dz;
  if (d2 > GLINT_RANGE * GLINT_RANGE || d2 < 1e-6) return false;
  return (dx * -Math.sin(view.yaw) + dz * -Math.cos(view.yaw)) / Math.sqrt(d2) > GLINT_COS;
}
const _v = new THREE.Vector3();
const NO_VIEWS = Object.freeze([]);
/** The replay roster's entries have no name tag. */
const NO_TAG = Object.freeze({ sprite: null, hide() {}, dispose() {}, set() {}, update() {}, measure() {}, visibility: () => 0 });
/** Enemy highlight colour (linear light, a warm red) and the strength of each setting. */
/** Outline colours (settings.enemyColor): yellow and magenta for players who lose red against the maps' rust and brick. */
export const ENEMY_COLORS = Object.freeze({
  red: Object.freeze([1.0, 0.16, 0.1]),
  yellow: Object.freeze([1.0, 0.86, 0.12]),
  magenta: Object.freeze([1.0, 0.22, 0.86]),
});
const ENEMY_RIM = ENEMY_COLORS.red;
/** @param {string|undefined} name @returns {readonly number[]} */
export function enemyRimColor(name) {
  return ENEMY_COLORS[name] || ENEMY_COLORS.red;
}
const HIGHLIGHT_STRENGTH = Object.freeze({ off: 0, subtle: 0.5, strong: 1.1 });
/** Metres over which the enemy highlight takes its far shape (kitRimFar 0 -> 1): rimFar(). */
const RIM_NEAR = 8;
const RIM_FAR = 40;
/**
 * The enemy highlight's distance shape, 0 up to RIM_NEAR, 1 from RIM_FAR on: the contour widens
 * (kitMaterial.js ENEMY_GLOW) and its strength rises by half, where a silhouette is a few pixels tall. @param {number} dist metres from the camera
 */
export function rimFar(dist) {
  const t = (dist - RIM_NEAR) / (RIM_FAR - RIM_NEAR);
  return t > 0 ? (t < 1 ? t : 1) : 0;
}
const HALF_DEG = Math.PI / 360;
/**
 * The magnification of a raised scope lens over the world it sits in, by how far it is up
 * (getScopeOverlay: 0 at the hip, 1 fully up): tan(fov / 2) / tan(scopeFov / 2) blended from 1.
 * Name tags divide their size by it (nameTags.js `zoom`). 1 without a lens. `gain`: the aim feel's
 * scopeGain (shared/aimFeel.js), so the blend follows the lens as it is drawn (Steady: twice the overlay).
 * @param {any} game @param {number} [gain]
 */
export function lensZoom(game, gain = 1) {
  const up = (game.getScopeOverlay?.() || 0) * gain;
  if (!(up > 0)) return 1;
  const view = game.getLocalView?.();
  const fov = view?.fov;
  const scopeFov = view?.scopeFov;
  if (!(scopeFov > 0) || !(fov > scopeFov)) return 1;
  const mag = Math.tan(fov * HALF_DEG) / Math.tan(scopeFov * HALF_DEG);
  return 1 + (mag - 1) * (up < 1 ? up : 1);
}
/** The flash on a soldier we hit: peak strength and how fast it fades (1 / seconds). */
const FLASH_STRENGTH = 1.6;
const FLASH_DECAY = 9;
/** A teammate's head is checked for a wall in between every this many frames (staggered by id). */
const SIGHT_EVERY = 4;
/** How fast a tag takes a new answer (1 / seconds): behind a wall to in sight in about a fifth of a second. */
const SIGHT_RATE = 8;
/** A tag's sight point: this far below its anchor (about the middle of the head). */
const HEAD_BELOW_TAG = 0.28;

/**
 * @param {{ctx: any, pool: {acquire: (team: number, weaponId: string, lod: number, id?: number) => any, release: (soldier: any, id?: number) => void}, tags: ReturnType<import('./nameTags.js').createNameTags>}} env
 * @param {{views?: () => any[], tags?: boolean}} [opts] the killcam's replay roster (7.5): its own views, no name tags
 */
export function createRemotePlayers(env, { views: viewsOf = null, tags: tagsOn = true } = {}) {
  const ctx = env.ctx;
  /** A remote player's equipped camo (LobbyPlayer.camo; 'stock' when unknown). */
  const camoOf = (id) => ctx?.game?.getPlayer?.(id)?.camo || 'stock';
  /** @type {Map<number, any>} */
  const entries = new Map();
  /** The same entries as an array: iterated every frame without allocating. */
  const list = [];
  const hit = createRayHit();
  let frameNo = 0;
  /** Strength of the enemy highlight from the setting (read once a frame). */
  let highlightNow = HIGHLIGHT_STRENGTH.subtle;
  let rimColor = ENEMY_COLORS.red;
  const highlight = () => highlightNow;
  /** Distance below which the full-detail mesh is used (set from the quality preset). */
  let lodNear = 22;
  /** The view's size in CSS px (RESIZE, through setView): the name tags' size on screen follows it. */
  let viewW = 1280;
  let viewH = 720;
  /** The frame's name tags in range (tagLayout.js places them together), and its scratch. */
  const tagList = [];
  let tagCount = 0;
  const tagOrder = [];
  /** The same tags, as the layout takes them. */
  const tagLayoutItems = [];
  /** The camera as the layout reads it (projectTag). */
  const tagCam = { px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1, tanHalfFov: 1, aspect: 16 / 9, w: 1280, h: 720, zoom: 1, lensR: 0 };
  // Pooled payloads (CONTRACT 2.5: consumers copy what they need).
  const stepEv = { playerId: 0, local: false, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'walk' };
  const jumpEv = { playerId: 0, local: false, x: 0, y: 0, z: 0 };
  const landEv = { playerId: 0, local: false, x: 0, y: 0, z: 0, speed: 0, hard: false, surface: 'concrete' };
  const slideEv = { playerId: 0, local: false, stage: 'start', x: 0, y: 0, z: 0 };

  function surfaceAt(x, y, z) {
    try {
      if (ctx.world && ctx.world.groundAt(x, y + 0.4, z, 2, hit)) return SURFACE_IDS[hit.surface] || 'concrete';
    } catch (err) {
      ctx.debug?.reportError?.('characters', err);
    }
    return 'concrete';
  }

  function makeEntry(id) {
    const tag = tagsOn ? env.tags.create() : NO_TAG;
    return {
      id,
      /** @type {any} */
      soldier: null,
      tag,
      seen: 0,
      shown: false,
      // Motion tracking for the derived events.
      plants: 0,
      ground: true,
      sliding: false,
      airTime: 0,
      fall: 0,
      // Half-rate animation accumulates the skipped time.
      owed: 0,
      /** The primary weapon announced by PLAYER_SPAWNED, applied when the soldier appears. */
      spawnWeapon: '',
      /** 1 when we just hit this soldier, fading to 0 (the hit flash). */
      flash: 0,
      /** Under the local crosshair this frame (its tag's enemy rule). */
      targeted: false,
      /** The frame its head was last checked for a wall in between (0: never), and the answer. */
      sightAt: 0,
      inSight: true,
      /** The frame its tag was last placed over the helmet (the MOST WANTED marker stands on it). */
      tagAt: 0,
      x: 0,
      y: 0,
      z: 0,
    };
  }

  function hide(e) {
    if (e.soldier) e.soldier.object.visible = false;
    e.shown = false;
    e.tag.hide();
  }

  /** Drop the frame's tag refs from the layout scratch: a removed entry's tag keeps its material, map and canvas alive through them. */
  function dropTagScratch() {
    tagList.length = 0;
    tagLayoutItems.length = 0;
  }

  function remove(id) {
    const e = entries.get(id);
    if (!e) return;
    if (e.soldier) env.pool.release(e.soldier, id);
    e.tag.dispose();
    entries.delete(id);
    const at = list.indexOf(e);
    if (at >= 0) list.splice(at, 1);
    dropTagScratch();
  }

  function motionEvents(e, view, dt, near) {
    const flags = view.flags;
    const onGround = (flags & PFLAG.ON_GROUND) !== 0;
    const sliding = (flags & PFLAG.SLIDING) !== 0;
    const loco = e.soldier.animator.loco;
    if (!e.shown) {
      // First frame on screen: no edges from stale state.
      e.plants = loco.plants;
      e.ground = onGround;
      e.sliding = sliding;
      e.airTime = 0;
      e.fall = 0;
      return;
    }
    if (!onGround) {
      e.airTime += dt;
      if (-view.vy > e.fall) e.fall = -view.vy;
    }
    if (near) {
      if (loco.plants !== e.plants && onGround && !sliding) {
        const crouched = (flags & PFLAG.CROUCHED) !== 0;
        // Crouched, the legs take two short steps per footstep of the simulation's stride.
        if (!crouched || (loco.plants & 1) === 0) {
          stepEv.playerId = e.id;
          stepEv.x = view.x;
          stepEv.y = view.y;
          stepEv.z = view.z;
          stepEv.surface = surfaceAt(view.x, view.y, view.z);
          stepEv.kind = STEP_KIND_NAMES[crouched ? STEP_KIND.CROUCH : flags & PFLAG.SPRINTING ? STEP_KIND.SPRINT : STEP_KIND.WALK];
          ctx.events.emit(EV.FOOTSTEP, stepEv);
        }
      }
      if (e.ground && !onGround && view.vy > 2 && !sliding) {
        jumpEv.playerId = e.id;
        jumpEv.x = view.x;
        jumpEv.y = view.y;
        jumpEv.z = view.z;
        ctx.events.emit(EV.JUMP, jumpEv);
      }
      if (!e.ground && onGround && e.airTime > 0.14) {
        landEv.playerId = e.id;
        landEv.x = view.x;
        landEv.y = view.y;
        landEv.z = view.z;
        landEv.speed = e.fall;
        landEv.hard = isHardLanding(e.fall);
        landEv.surface = surfaceAt(view.x, view.y, view.z);
        ctx.events.emit(EV.LAND, landEv);
      }
      if (sliding !== e.sliding) {
        slideEv.playerId = e.id;
        slideEv.stage = sliding ? 'start' : 'end';
        slideEv.x = view.x;
        slideEv.y = view.y;
        slideEv.z = view.z;
        ctx.events.emit(EV.SLIDE, slideEv);
      }
    }
    e.plants = loco.plants;
    if (onGround) {
      e.airTime = 0;
      e.fall = 0;
    }
    e.ground = onGround;
    e.sliding = sliding;
  }

  /**
   * @param {number} dt
   * @param {{budget: number}} lodBudget how many more soldiers may use the detailed mesh this frame
   */
  function update(dt, lodBudget) {
    const game = ctx.game;
    const scene = ctx.engine?.scene;
    if (!game || !scene) return;
    frameNo++;
    const setting = ctx.settings?.get?.('enemyHighlight');
    highlightNow = HIGHLIGHT_STRENGTH[setting] ?? HIGHLIGHT_STRENGTH.subtle;
    rimColor = enemyRimColor(ctx.settings?.get?.('enemyColor'));
    const views = (viewsOf ? viewsOf() : game.getRemotePlayers?.()) || NO_VIEWS;
    const cam = ctx.engine.camera?.position;
    const target = game.getCrosshairTarget?.() || null;
    const targetId = target ? target.id : 0;
    const tagZoom = lensZoom(game, aimFeel(ctx.settings?.get?.('aimFeel')).scopeGain);
    // One readable size on screen, scaled with the HUD (polish 1): the angle for this frame's FOV.
    const tagAngle = nameTagAngle(viewH, ctx.engine.camera?.fov || 70, hudScaleFor(viewW, viewH) * hudSizeScale(ctx.settings?.get?.('hudSize')));
    tagCount = 0;
    for (let i = 0; i < views.length; i++) {
      const view = views[i];
      let e = entries.get(view.id);
      if (!e) {
        e = makeEntry(view.id);
        entries.set(view.id, e);
        list.push(e);
        if (tagsOn) scene.add(e.tag.sprite);
      }
      e.seen = frameNo;
      if (!view.alive) {
        // Dead: the corpse (if any) is its own object; the living soldier waits for the respawn.
        hide(e);
        continue;
      }
      let dist = 0;
      if (cam) {
        const dx = view.x - cam.x;
        const dy = view.y + 1 - cam.y;
        const dz = view.z - cam.z;
        dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      // Detail by distance, with hysteresis, and never more detailed meshes than the budget allows.
      const wantNear = dist < (e.soldier && e.soldier.lod === 0 ? lodNear * 1.15 : lodNear) && lodBudget.budget > 0;
      if (wantNear) lodBudget.budget--;
      const lod = wantNear ? 0 : 1;
      if (!e.soldier) {
        // What the player holds now (the gun, or the knife), the spawn weapon only when the view has none.
        e.soldier = env.pool.acquire(view.team, view.weaponId || e.spawnWeapon, lod, view.id);
        e.soldier.animator.setCamo?.(camoOf(view.id));
        e.soldier.object.visible = false;
        e.shown = false;
        scene.add(e.soldier.object);
      }
      const soldier = e.soldier;
      if (soldier.team !== view.team) soldier.setTeam(view.team);
      if (soldier.lod !== lod) soldier.setLod(lod);
      // Enemy highlight: stronger, wider and fuller far away, where the silhouette is a few pixels tall.
      const hi = view.enemy ? highlight() : 0;
      const far = hi > 0 ? rimFar(dist) : 0;
      let rim = hi > 0 ? hi * (0.7 + 0.5 * far) : 0;
      // Hit by us: a white flash over the highlight for a tenth of a second (shot confirmation you can see).
      if (e.flash > 0) {
        const f = e.flash;
        e.flash = Math.max(0, f - dt * FLASH_DECAY);
        rim = Math.max(rim, FLASH_STRENGTH * f);
        soldier.setHighlight(rimColor[0] + (1 - rimColor[0]) * f, rimColor[1] + (1 - rimColor[1]) * f, rimColor[2] + (1 - rimColor[2]) * f, rim, far);
      } else {
        soldier.setHighlight(rimColor[0], rimColor[1], rimColor[2], rim, far);
      }
      const animator = soldier.animator;
      animator.setPose(view);
      if (!e.shown) {
        // (Re)appearing: start from the view, not from where the animation was left.
        animator.reset();
        e.owed = 0;
      }
      // Far away, pose every other frame (staggered by id) with the time of both; through a lens,
      // the distance that counts is divided by its magnification, so a scoped target poses in full.
      if (dist / (tagZoom > 1 ? tagZoom : 1) >= HALF_RATE_RANGE && e.shown && ((frameNo + view.id) & 1) !== 0) e.owed += dt;
      else if (e.owed > 0) {
        animator.update(dt + e.owed);
        e.owed = 0;
      } else animator.update(dt);
      // Scope glint: an enemy aiming at the local eye flashes its scope glass (fx.glint).
      e.glintCool = (e.glintCool || 0) - dt;
      if (e.glintCool <= 0 && cam && scopeGlintDue(view, cam.x, cam.z)) {
        animator.headModel(_v);
        const c = Math.cos(view.yaw);
        const s = Math.sin(view.yaw);
        ctx.fx?.glint?.(view.x + _v.x * c + (_v.z - 0.38) * s, view.y + _v.y + 0.02, view.z - _v.x * s + (_v.z - 0.38) * c);
        e.glintCool = 0.12;
      }
      motionEvents(e, view, dt, dist < EVENT_RANGE);
      const hideFirstSpectate = game.getCameraMode?.() === 'spectate' && game.getSpectateCamMode?.() === 'first' && view.id === ctx.spectateId;
      soldier.object.visible = !hideFirstSpectate;
      e.shown = true;
      e.x = view.x;
      e.y = view.y;
      e.z = view.z;

      // Name tag above the helmet.
      if (tagsOn && dist < TAG_RANGE) {
        e.tag.set(view.name || game.getPlayerName?.(view.id) || '', !view.enemy);
        animator.headModel(_v);
        const c = Math.cos(view.yaw);
        const s = Math.sin(view.yaw);
        const tag = e.tag;
        tag.x = view.x + _v.x * c + _v.z * s;
        tag.y = view.y + _v.y + 0.16;
        tag.z = view.z - _v.x * s + _v.z * c;
        tag.dist = dist;
        tag.zoom = tagZoom;
        tag.angle = tagAngle;
        e.targeted = view.id === targetId;
        e.tagAt = frameNo;
        tagList[tagCount++] = e;
      } else e.tag.hide();
    }
    if (tagsOn) placeTags(dt, tagZoom);
    for (let i = list.length - 1; i >= 0; i--) if (list[i].seen !== frameNo) remove(list[i].id);
  }

  /**
   * The frame's name tags together (polish 2): a teammate's head checked for a wall in between (a few
   * times a second, smoothed), every tag projected to the screen, the layout (tagLayout.js: none over
   * the crosshair, none over a nearer one), then each tag fades to what it was given.
   * @param {number} dt @param {number} zoom the lens's magnification of the frame
   */
  function placeTags(dt, zoom) {
    const camera = ctx.engine.camera;
    const cam = camera?.position;
    const q = camera?.quaternion;
    const world = ctx.world;
    if (q) {
      tagCam.px = cam.x;
      tagCam.py = cam.y;
      tagCam.pz = cam.z;
      tagCam.qx = q.x;
      tagCam.qy = q.y;
      tagCam.qz = q.z;
      tagCam.qw = q.w;
      tagCam.tanHalfFov = Math.tan((camera.fov || 70) * HALF_DEG);
      tagCam.aspect = viewW / viewH;
      tagCam.w = viewW;
      tagCam.h = viewH;
      tagCam.zoom = zoom;
      // The lens's circle on screen (scopeLens.js: round(h x SCOPE_LENS) about the centre).
      tagCam.lensR = viewH * SCOPE_LENS;
    }
    const rate = dt * SIGHT_RATE;
    for (let i = 0; i < tagCount; i++) {
      const e = tagList[i];
      const tag = e.tag;
      if (tag.friendly && world && cam) {
        if (e.sightAt === 0 || ((frameNo + e.id) % SIGHT_EVERY) === 0) {
          e.inSight = world.sightLine(cam.x, cam.y, cam.z, tag.x, tag.y - HEAD_BELOW_TAG, tag.z);
          if (e.sightAt === 0) tag.occl = e.inSight ? 0 : 1;
          e.sightAt = frameNo;
        }
        tag.occl += ((e.inSight ? 0 : 1) - tag.occl) * (rate > 1 ? 1 : rate);
      } else tag.occl = 0;
      tag.onScreen = false;
      // A tag that would not show anyway (an enemy off the crosshair, a teammate faded out) takes no part.
      if (!q || !(tag.visibility(e.targeted) > 0.05)) continue;
      tag.measure();
      projectTag(tag, tag.x, tag.wy, tag.z, tagCam);
      // Its size divides by the zoom (measure()): in the lens that is its usual size, in the plain view around it smaller.
      if (tag.onScreen) tag.hpx = (tag.wh * (tag.lensed ? tagCam.zoom : 1) * viewH) / (2 * tag.depth * tagCam.tanHalfFov);
    }
    for (let i = 0; i < tagCount; i++) tagLayoutItems[i] = tagList[i].tag;
    layoutTags(tagLayoutItems, tagCount, viewW, viewH, tagOrder);
    for (let i = 0; i < tagCount; i++) tagList[i].tag.update(dt, tagList[i].targeted, true);
  }

  return {
    update,
    get: (id) => entries.get(id) || null,
    /** A living, drawn soldier whose name tag was placed over its helmet this frame (its tag), else null (bountyMarker.js). */
    placedTag(id) {
      const e = entries.get(id);
      return e && e.shown && e.tagAt === frameNo && e.soldier && e.soldier.object.visible ? e.tag : null;
    },
    remove,
    /** Hand the living soldier of `id` over (to become its corpse); the entry builds a new one on respawn. */
    take(id) {
      const e = entries.get(id);
      if (!e || !e.soldier) return null;
      const soldier = e.soldier;
      // A soldier that was not on screen has no pose worth keeping: the caller poses it from the view.
      soldier.userData = e.shown;
      e.soldier = null;
      e.shown = false;
      e.tag.hide();
      return soldier;
    },
    /** PLAYER_SPAWNED: restart the animation on the next visible frame with the announced weapon. */
    respawn(id, weaponId) {
      const e = entries.get(id);
      if (!e) return;
      e.spawnWeapon = weaponId || '';
      e.shown = false;
      if (e.soldier) {
        e.soldier.object.visible = false;
        // The owner's camo is read at each spawn (LobbyPlayer.camo).
        e.soldier.animator.setCamo?.(camoOf(id));
        if (weaponId) e.soldier.animator.setWeapon(weaponId);
      }
    },
    setLodNear(metres) {
      lodNear = metres;
    },
    /** The view's size (RESIZE): the name tags keep their size on screen. @param {number} w @param {number} h CSS px */
    setView(w, h) {
      if (w > 0 && h > 0) {
        viewW = w;
        viewH = h;
      }
    },
    clear() {
      for (const id of [...entries.keys()]) remove(id);
      dropTagScratch();
    },
    /** We hit this player: flash its soldier (the shooter's visual hit confirmation). */
    flash(id) {
      const e = entries.get(id);
      if (e) e.flash = 1;
    },
    count: () => entries.size,
    list,
    /** The frame's tag layout scratch (the entries and their tags); the heap checks read it. */
    tagScratch: () => [tagList, tagLayoutItems],
  };
}
