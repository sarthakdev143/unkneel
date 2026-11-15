// ctx.game.stage (CONTRACT 9.3): the lobby lineup and the post-match podium, stood in the live
// world. The soldiers are built through ctx.characters.buildSoldier (LOD 0: at most six, near the
// camera), placed on a layout's slots (stages.js), given an idle seeded per player, their camo
// and their team's uniform, and animated every frame from game.update. show(kind, roster) also
// takes the map's camera shot, lights and depth of field; it waits for the room's own world (the
// lobby keeps it loaded as the backdrop, app.js), stays until that world is actually replaced (a
// host's new pick does not take it down by itself), and leaves with it, the camera holding the
// shot through the next world's build.
//
// A body is reused: the same player keeps theirs through any roster change (a new gun or camo
// swaps only the gun), a newcomer takes a body someone left, and only clear() / hide() dispose.

import { EV } from '../../../shared/events.js';
import { PFLAG } from '../../../shared/constants.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { STAGES, LAYOUTS, KIND_LAYOUT, DEMO_ROSTERS, slotWorld, shotWorld } from './stages.js';

/** Name plates float this far over the head (anchors). */
export const STAGE_ANCHOR_UP = 0.32;
/** Free lineup slots float at this height over the ground (freeSlots): where a head would be, plus the plate gap. */
const FREE_SLOT_UP = 1.66 + STAGE_ANCHOR_UP;
/** Bodies kept for newcomers once their players left (beyond this they are freed). */
const SPARES_MAX = 6;
/** App states in which a stage stands (menu: only for the dev parameter ?stage=). */
const STAGE_STATES = new Set(['lobby', 'postmatch']);
const STANDING = PFLAG.ALIVE | PFLAG.ON_GROUND;

/**
 * A player's idle seed: a small integer from the id, the same every time, different per player.
 * @param {number|string} id
 */
export function seedOf(id) {
  const text = String(id);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

/**
 * @param {any} g the game's shared state (ctx, room, rig)
 * @param {{stages?: Record<string, any>}} [opts] the stage data (tests)
 */
export function createStage(g, opts = {}) {
  const stages = opts.stages || STAGES;
  const ctx = g.ctx;
  /** The last show(): { kind, roster }, kept until hide() or the app leaves the stage states. */
  let request = null;
  /** What is on screen: the map, kind and layout applied, or null. */
  let shown = null;
  /** The roster's layout while setRoster drives it directly (no map data). */
  /** @type {Map<string|number, any>} id -> actor */
  const actors = new Map();
  /** Actors in slot order (the anchors' order). */
  const order = [];
  const spares = [];
  /** The free slots of the stand on screen (freeSlots), found for `freeFor` (a `shown`) with `freeFrom` soldiers. */
  const freeEntries = [];
  let freeFor = null;
  let freeFrom = -1;
  /** Compiled objects waiting for their frame to appear (compileThenShow). */
  const reveal = [];
  /** object -> the serial of its latest compileThenShow; an entry of an older one is dropped. */
  const waiting = new WeakMap();
  let revealSerial = 0;
  let layoutNow = null;
  /** The rig has a shot of ours: on screen, or held through a world load (unapply). */
  let shotHeld = false;
  /** ready() found the world it wants loaded, with no stage data for the kind. */
  let noStage = false;
  let warnedFor = '';
  const offs = [];
  const at = { x: 0, z: 0, yaw: 0 };
  const hit = createRayHit();

  function groundAt(x, z, fallback) {
    const world = ctx.world;
    if (!world || typeof world.groundAt !== 'function') return fallback;
    try {
      return world.groundAt(x, fallback + 1.5, z, 4, hit) ? hit.y : fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * Show `object` once the GPU has its programs (they are compiled off the frame), and then in a
   * frame of its own (update reveals one a frame): a body's first draw still uploads its gun and
   * makes the driver's first-draw work, and six of those in one frame were a 290 ms frame on the
   * HD 4000.
   */
  function compileThenShow(actor, object) {
    object.visible = false;
    // Each object keeps its own latest compile: a gun swapped while its body still waits never
    // cancels the body's reveal (they are separate objects, revealed separately).
    const gen = ++revealSerial;
    waiting.set(object, gen);
    const done = () => {
      if (waiting.get(object) === gen && !actor.gone) reveal.push({ actor, gen, object });
    };
    let pending = null;
    try {
      pending = ctx.engine?.precompile?.(object);
    } catch {
      pending = null;
    }
    if (pending && typeof pending.then === 'function') pending.then(done, done);
    else done();
  }

  function buildActor(entry) {
    const soldier = ctx.characters.buildSoldier({ team: entry.team | 0, lod: 0, weaponId: entry.weaponId || '' });
    return {
      id: entry.id,
      soldier,
      team: entry.team | 0,
      weaponId: entry.weaponId || '',
      camo: '',
      seed: -1,
      gone: false,
      headUp: 1.66,
      measured: false,
      view: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: STANDING, weaponId: entry.weaponId || '' },
      anchor: { id: entry.id, x: 0, y: 0, z: 0 },
    };
  }

  /** Dress a body for a player: team, gun, camo, idle seed. Only what changed is touched. */
  function dress(actor, entry, fresh) {
    const soldier = actor.soldier;
    const team = entry.team | 0;
    if (team !== actor.team) {
      actor.team = team;
      soldier.setTeam?.(team);
    }
    const weaponId = entry.weaponId || '';
    const camo = entry.camo || 'stock';
    let gunChanged = false;
    if (camo !== actor.camo) {
      actor.camo = camo;
      soldier.animator.setCamo?.(camo);
      gunChanged = true;
    }
    if (weaponId !== actor.weaponId) {
      actor.weaponId = weaponId;
      actor.view.weaponId = weaponId;
      soldier.animator.setWeapon(weaponId);
      gunChanged = true;
    }
    const seed = seedOf(entry.id);
    if (seed !== actor.seed) {
      actor.seed = seed;
      soldier.animator.setIdle?.(null, seed);
    }
    if (fresh) compileThenShow(actor, soldier.object);
    else if (gunChanged) {
      const gun = soldier.animator.getWeaponObject?.();
      if (gun) compileThenShow(actor, gun);
    }
  }

  function release(actor) {
    actor.gone = true;
    actor.soldier.object.removeFromParent();
    if (spares.length < SPARES_MAX) spares.push(actor);
    else actor.soldier.dispose();
  }

  function place(actor, origin, slot) {
    slotWorld(origin, slot, at);
    const y = groundAt(at.x, at.z, origin.y || 0);
    const v = actor.view;
    v.x = at.x;
    v.y = y;
    v.z = at.z;
    v.yaw = at.yaw;
    actor.anchor.x = at.x;
    actor.anchor.z = at.z;
    actor.anchor.y = y + actor.headUp + STAGE_ANCHOR_UP;
  }

  /** The head's height over the feet, measured once per body after its first pose. */
  function measureHead(actor) {
    if (actor.measured) return;
    const head = actor.soldier.anchors?.head;
    if (!head) return;
    const object = actor.soldier.object;
    object.updateMatrixWorld(true);
    head.updateWorldMatrix(true, false);
    const up = head.matrixWorld.elements[13] - object.position.y;
    if (Number.isFinite(up) && up > 0.5 && up < 2.5) actor.headUp = up;
    actor.measured = true;
    actor.anchor.y = actor.view.y + actor.headUp + STAGE_ANCHOR_UP;
  }

  /**
   * Stand `roster` on `layout` ({ origin: {x, z, yaw}, slots: [{x, z, yaw}] }, or a LAYOUTS name).
   * @param {Array<{id: number|string, team: number, weaponId: string, camo?: string}>} roster
   */
  function setRoster(roster, layout) {
    const lay = typeof layout === 'string' ? LAYOUTS[layout] : layout;
    if (!lay || !Array.isArray(lay.slots) || !ctx.characters?.buildSoldier || !ctx.engine?.scene) return;
    layoutNow = lay;
    const list = Array.isArray(roster) ? roster.slice(0, lay.slots.length) : [];
    const wanted = new Set();
    for (const entry of list) if (entry && entry.id !== undefined && entry.id !== null) wanted.add(entry.id);
    // Leavers first, so their bodies can go to newcomers.
    for (const [id, actor] of actors) {
      if (!wanted.has(id)) {
        actors.delete(id);
        release(actor);
      }
    }
    order.length = 0;
    const placed = new Set();
    for (const entry of list) {
      // (A duplicate id stands once.)
      if (!entry || !wanted.has(entry.id) || placed.has(entry.id)) continue;
      placed.add(entry.id);
      let actor = actors.get(entry.id);
      let fresh = false;
      if (!actor) {
        fresh = true;
        actor = spares.pop();
        if (actor) {
          // A body someone left: the newcomer's id, seed, gun and uniform (dress), a fresh pose.
          actor.gone = false;
          actor.id = entry.id;
          actor.anchor.id = entry.id;
          actor.seed = -1;
          actor.soldier.animator.reset?.();
          // A gun that was still waiting to appear when its player left: the body's own compile
          // (below) covers it, so it comes back shown with the body.
          const gun = actor.soldier.animator.getWeaponObject?.();
          if (gun) {
            waiting.delete(gun);
            gun.visible = true;
          }
        } else {
          // (buildSoldier already holds the entry's gun and uniform.)
          actor = buildActor(entry);
        }
        actors.set(entry.id, actor);
        ctx.engine.scene.add(actor.soldier.object);
      }
      dress(actor, entry, fresh);
      place(actor, lay.origin, lay.slots[order.length]);
      if (fresh) actor.soldier.animator.setPose(actor.view);
      order.push(actor);
    }
  }

  function disposeAll() {
    for (const actor of actors.values()) {
      actor.gone = true;
      actor.soldier.dispose();
    }
    for (const actor of spares) actor.soldier.dispose();
    actors.clear();
    spares.length = 0;
    order.length = 0;
    reveal.length = 0;
    layoutNow = null;
  }

  /** Free every body (on stage and spare). The camera, lights and focus are hide()'s. */
  function clear() {
    disposeAll();
  }

  /** The loaded world's map id, or null while none is (a build under way). */
  function loadedMap() {
    const mapId = ctx.app?.getLoadedMapId?.() ?? null;
    return mapId && ctx.mapDef?.id === mapId ? mapId : null;
  }

  /**
   * Does the stage on screen still stand? It stays as long as its own world is loaded: a host's
   * new pick in the lobby takes it down only when that pick's world replaces this one (CONTRACT 9.3).
   */
  function standing() {
    if (!request || !shown) return false;
    const state = ctx.app?.getState?.();
    if (!STAGE_STATES.has(state) && !(state === 'menu' && !!ctx.params?.stage)) return false;
    return loadedMap() === shown.mapId && !!stages[shown.mapId]?.[request.kind];
  }

  /** The world a stage first stands in: the room's map in the lobby, else whatever is loaded. */
  function ready() {
    noStage = false;
    if (!request) return null;
    const state = ctx.app?.getState?.();
    const dev = state === 'menu' && !!ctx.params?.stage;
    if (!STAGE_STATES.has(state) && !dev) return null;
    const mapId = ctx.app?.getLoadedMapId?.() ?? null;
    if (!mapId || ctx.mapDef?.id !== mapId) return null;
    if (state === 'lobby') {
      const want = g.room?.settings?.mapId;
      if (want && want !== mapId) return null;
    }
    const data = stages[mapId];
    if (!data || !data[request.kind]) {
      noStage = true;
      if (warnedFor !== mapId) {
        warnedFor = mapId;
        ctx.debug?.log?.(`stage: no stage data for ${mapId}`);
      }
      return null;
    }
    return mapId;
  }

  function apply(mapId) {
    const data = stages[mapId];
    const kind = request.kind;
    const spot = data[kind];
    const origin = spot.origin;
    const lay = LAYOUTS[KIND_LAYOUT[kind]];
    setRoster(request.roster, { origin, slots: lay.slots });
    const groundY = groundAt(origin.x, origin.z, origin.y || 0);
    // (The rig ignores the same shot again; a new one eases there.) A shot held through a world
    // load is let go first, so the new world's stage cuts in: the line from a spot on the old map
    // is not known to be clear of the new one's scenery.
    if (!shown && shotHeld) g.rig.setStage(null);
    g.rig.setStage(shotWorld(origin, spot.shot, groundY));
    shotHeld = true;
    // A kind's own lights and focus, else the map's; set only when they change, so a roster
    // change never restarts their fade.
    const lights = spot.lights || data.lights || null;
    const focus = spot.focus || data.focus || null;
    if (!shown || shown.lights !== lights) ctx.engine?.setStageLights?.(lights);
    if (!shown || shown.focus !== focus) ctx.engine?.setFocus?.(focus);
    shown = { mapId, kind, roster: request.roster, lights, focus };
  }

  /**
   * Take the stage off screen: bodies freed, lights and focus back, and the camera too unless
   * `hold`: its world is being replaced (a lobby backdrop build), so the camera keeps the shot
   * through the load (no flyover) until the next world's stage cuts in or the request is dropped.
   */
  function unapply(hold = false) {
    if (shown) {
      shown = null;
      disposeAll();
      ctx.engine?.setStageLights?.(null);
      ctx.engine?.setFocus?.(null);
    }
    if (!hold && shotHeld) {
      shotHeld = false;
      g.rig.setStage(null);
    }
  }

  /** The stage on screen no longer stands: why decides whether the camera holds its shot. */
  function takeDown() {
    unapply(!!request && loadedMap() !== shown.mapId);
  }

  // A stage belongs to the screen that asked for it: entering any state that has none drops it
  // (the lobby and the end screen each ask for their own when they mount).
  if (ctx.events) {
    offs.push(
      ctx.events.on(EV.APP_STATE, (p) => {
        if (STAGE_STATES.has(p?.state)) return;
        request = null;
        unapply();
        // Bodies a direct setRoster stood go too: left standing into a match, isShown() would
        // hide every remote player and grenade.
        disposeAll();
      }),
    );
  }

  return {
    /** @param {'lobby'|'podium'} kind @param {any[]} roster in display order ('lobby': "you" first; 'podium': ranks 1, 2, 3) */
    show(kind, roster) {
      if (!KIND_LAYOUT[kind]) return;
      request = { kind, roster: Array.isArray(roster) ? roster : [] };
      // Already up on its world: update in place (same bodies, new slots, new data if the kind
      // changed), even when the room has picked another map that is not loaded yet.
      if (shown) {
        if (standing()) apply(shown.mapId);
        else takeDown();
      }
    },

    hide() {
      request = null;
      unapply();
      // Bodies a direct setRoster stood go too.
      disposeAll();
    },

    setRoster,
    clear,

    /** Per frame (game.update, before the camera rig decides). */
    update(dt) {
      // ?stage= (dev): the menu stands that stage with a demo roster.
      const dev = ctx.params?.stage;
      if (!request && dev && DEMO_ROSTERS[dev] && ctx.app?.getState?.() === 'menu') request = { kind: dev, roster: DEMO_ROSTERS[dev] };
      if (shown && !standing()) takeDown();
      if (!shown) {
        const mapId = ready();
        if (mapId) apply(mapId);
        // A held shot waits for the next world's stage; a world without one lets it go (the rig
        // takes its own camera back rather than a still shot of a spot on the old map).
        else if (shotHeld && noStage) unapply();
      }
      // One compiled body (or swapped gun) appears a frame.
      while (reveal.length > 0) {
        const next = reveal.shift();
        if (waiting.get(next.object) !== next.gen || next.actor.gone) continue;
        waiting.delete(next.object);
        next.object.visible = true;
        break;
      }
      for (let i = 0; i < order.length; i++) {
        const actor = order[i];
        const animator = actor.soldier.animator;
        animator.setPose(actor.view);
        animator.update(dt);
        if (!actor.measured) measureHead(actor);
      }
    },

    /** Does a stage stand in the world (show() applied, or soldiers a direct setRoster stood)? */
    isShown: () => shown !== null || order.length > 0,
    getKind: () => (shown ? shown.kind : null),

    /**
     * Fills `out` with { id, x, y, z } per soldier shown, STAGE_ANCHOR_UP over its head (entries
     * owned here). A body still waiting for its compile has none, so no plate floats over nobody.
     */
    anchors(out) {
      const list = Array.isArray(out) ? out : [];
      list.length = 0;
      for (let i = 0; i < order.length; i++) if (order[i].soldier.object.visible) list.push(order[i].anchor);
      return list;
    },

    /** How many soldiers a kind of stage stands ('lobby' 6, 'podium' 3; anything else 0). */
    slots(kind) {
      const lay = LAYOUTS[KIND_LAYOUT[kind]];
      return lay ? lay.slots.length : 0;
    },

    /**
     * Fills `out` with { index, x, y, z, ground } over each empty slot of the stage on screen
     * (entries owned here; `ground`: the slot's ground height). Asked every frame by the plates:
     * the slots are found (a ray each) once per stand.
     */
    freeSlots(out) {
      const list = Array.isArray(out) ? out : [];
      list.length = 0;
      if (!shown || !layoutNow) return list;
      const data = stages[shown.mapId]?.[shown.kind];
      if (!data) return list;
      const slots = layoutNow.slots;
      if (freeFor !== shown || freeFrom !== order.length) {
        freeFor = shown;
        freeFrom = order.length;
        freeEntries.length = 0;
        for (let i = order.length; i < slots.length; i++) {
          slotWorld(data.origin, slots[i], at);
          const ground = groundAt(at.x, at.z, data.origin.y || 0);
          freeEntries.push({ index: i, x: at.x, y: ground + FREE_SLOT_UP, z: at.z, ground });
        }
      }
      for (let i = 0; i < freeEntries.length; i++) list.push(freeEntries[i]);
      return list;
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      request = null;
      unapply();
      disposeAll();
    },
  };
}
