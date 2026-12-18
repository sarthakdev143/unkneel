// The killcam's roster (CONTRACT 9.9, 7.5 "Killcam"), a chunk ctx.characters loads with an online match:
// a second RemotePlayers drawing the replay's views (game.getReplayViews) with the live soldiers borrowed
// by id, so the cut builds no soldier; a pool soldier only for one that is a corpse now (or the victim,
// you), spares made during the death's beat. If the pool is empty at the cut, a live soldier the replay
// does not draw stands in, and a body with none is left out: the cut never builds one. While it plays the
// live roster is suspended (nothing poses or updates it, its handlers find no borrowed soldier); at the end
// every body goes back to its owner, the rest to the pool. The replay's events reach the replay's bodies:
// a body it drew that its `kill` takes
// falls as a corpse of the replay's own (Play of the Match's multi-kill, a killer's earlier kill in a killcam), never
// one of the live match's; at the end the bodies stand again for their owners.
// What it needs comes from entities/index.js (no static import of the entities chunk).

import { heldWeaponFromWire } from '../../../shared/weapons.js';

/**
 * The equipment a soldier's hands may draw in the third person: the knife, the three grenades, and a
 * revolver's speed loader (the loader is the one brass in the third person: no soldier's gun carries it,
 * and it is made the first time a revolver reloads - inside the replay, if nothing has it ready).
 */
const HANDS = Object.freeze(['knife', 'frag', 'flash', 'smoke', 'speedloader_44']);

/**
 * @param {object} d
 * @param {any} d.ctx @param {any} d.env the characters' soldier env @param {any} d.players the live roster
 * @param {any} d.pool the soldier pool @param {(env: any, opts?: any) => any} d.createRemotePlayers
 * @param {(env: any, opts: any) => any} d.createSoldier @param {number} d.knifeFlinch
 * @param {(env: any) => any} [d.createCorpses] the corpses' module (its falls), for the replay's own
 */
export function createReplayRoster({ ctx, env, players, pool, createRemotePlayers, createSoldier, knifeFlinch, createCorpses = null }) {
  /** @type {Map<number, { soldier: any, owner: number }>} what each replay body was borrowed from: its live entry's id. */
  const lent = new Map();
  let active = false;
  /** How many soldiers the pool should hold for this replay (REPLAY_STATE `lead`'s `spares`), and its promise. */
  let warmWant = 0;
  let warmDone = null;
  /** This frame's body for each view that needs one: the live entry it is borrowed from, or null for a pooled spare. */
  let plan = new Map();
  /** The replay's corpses: a borrowed body goes back to its owner at the end (the end restores it), a pooled one to the pool. */
  const lentSoldiers = new Set();
  const corpses = createCorpses
    ? createCorpses({
      ctx,
      pool: {
        release(soldier) {
          if (!lentSoldiers.has(soldier)) pool.release(soldier);
        },
      },
    })
    : null;
  const roster = createRemotePlayers({
    ...env,
    pool: {
      acquire(team, weaponId, lod, id) {
        /** @type {number | null | undefined} */
        let owner;
        let soldier;
        if (plan.has(id)) {
          // Only a body `replayViews` promised this frame reaches here: a live entry's soldier, or a pool spare (never built).
          owner = plan.get(id);
          soldier = owner === null ? pool.acquire(team, weaponId, lod) : lend(owner);
        } else {
          // Nothing was warmed for this replay (no lead): its own live soldier, else the pool as before.
          if (players.get(id)?.soldier) owner = id;
          soldier = owner !== undefined ? lend(owner) : pool.acquire(team, weaponId, lod);
        }
        if (owner !== undefined) lent.set(id, { soldier, owner });
        soldier.setTeam(team);
        soldier.setLod(lod);
        soldier.animator.setWeapon(weaponId || '');
        return soldier;
      },
      release(soldier, id) {
        const b = lent.get(id);
        if (b && b.soldier === soldier) {
          lent.delete(id);
          if (!restore(b.owner, soldier)) pool.release(soldier);
        } else pool.release(soldier);
      },
    },
  }, { views: () => replayViews(), tags: false });
  const soldierOf = (id) => roster.get(id)?.soldier || null;

  /**
   * The replay's views this frame, with a body planned for each that needs one: borrowed from its own live
   * entry, else a pooled spare, else a live soldier the replay does not draw; a body with none of those is
   * left out (the cut builds no soldier). Bodies an earlier frame already made keep their entry.
   * @returns {any[]}
   */
  function replayViews() {
    const raw = ctx.game?.getReplayViews?.() || [];
    if (warmWant === 0) {
      plan = new Map();
      return raw;
    }
    const own = new Set();
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      if (v.alive && !roster.get(v.id)?.soldier && players.get(v.id)?.soldier) own.add(v.id);
    }
    const next = new Map();
    const taken = new Set();
    let free = pool.size();
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      if (!v.alive || roster.get(v.id)?.soldier) {
        out.push(v);
        continue;
      }
      if (own.has(v.id)) {
        next.set(v.id, v.id);
        taken.add(v.id);
      } else if (free > 0) {
        free--;
        next.set(v.id, null);
      } else {
        let spare = -1;
        for (const e of players.list) {
          if (e.soldier && !taken.has(e.id) && !own.has(e.id)) {
            spare = e.id;
            break;
          }
        }
        if (spare < 0) continue;
        taken.add(spare);
        next.set(v.id, spare);
      }
      out.push(v);
    }
    plan = next;
    return out;
  }

  /** `id`'s living soldier from the live roster (its entry poses nothing until it is back), else null. */
  function lend(id) {
    const e = players.get(id);
    if (!e || !e.soldier) return null;
    const soldier = e.soldier;
    e.soldier = null;
    e.shown = false;
    e.tag.hide();
    return soldier;
  }
  /** A borrowed soldier back to `id`'s live entry (posed afresh on its next frame); false when the entry is gone or has one. */
  function restore(id, soldier) {
    const e = players.get(id);
    if (!e || e.soldier) return false;
    e.soldier = soldier;
    e.shown = false;
    soldier.object.visible = false;
    soldier.animator.setCamo?.(ctx.game?.getPlayer?.(id)?.camo || 'stock');
    return true;
  }
  /** Every live soldier and tag out of sight (the replay has the screen). */
  function hideLive() {
    for (const e of players.list) {
      if (e.soldier) e.soldier.object.visible = false;
      e.shown = false;
      e.tag.hide();
    }
  }

  /** The killcam's clock rate (slowed into the moment, 0 on the freeze): the replay's bodies move with it. */
  function rate() {
    const r = ctx.game?.getReplay?.()?.rate;
    return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 1;
  }

  function end() {
    // The spares are the next replay's: this warm is over, and its promise settles.
    warmWant = 0;
    if (warmDone) {
      warmDone();
      warmDone = null;
    }
    if (!active) return;
    active = false;
    // The replay's corpses first (a borrowed one stands again below, for its owner).
    corpses?.clear();
    roster.clear();
    for (const [, b] of lent) {
      b.soldier.setHighlight?.(0, 0, 0, 0, 0);
      b.soldier.animator.reset();
      if (!restore(b.owner, b.soldier)) pool.release(b.soldier);
    }
    lent.clear();
    lentSoldiers.clear();
  }

  /** A body the replay drew is killed (its `kill`, as the replay shows it): it falls, as the live game's do. */
  function fall(p) {
    if (!corpses || p.held) return;
    const soldier = roster.take(p.victimId);
    if (!soldier) return;
    if (lent.get(p.victimId)?.soldier === soldier) lentSoldiers.add(soldier);
    soldier.object.visible = true;
    corpses.add(soldier, p.dx || 0, p.dz || 0, !!p.headshot);
  }

  /**
   * The guns the replay will draw, made and compiled under the card: the third-person model of every
   * (weapon, camo) pair the lead names (the wire indices it carries, in the holder's camo), and the
   * equipment a soldier's hands may draw in the replay. They are compiled in the world, where they are
   * drawn, so that no program links on a frame of the replay; a camo's own materials and a revolver's
   * loader are the ones that would otherwise link there.
   *
   * The models are made once and dropped: their geometry and their materials belong to the weapon
   * models, which keep them (the soldier's own gun is an instance of the same model).
   * @param {any} p the lead's REPLAY_STATE
   * @returns {Promise<void>} settled when they are compiled
   */
  async function prepareGuns(p) {
    const made = [];
    const seen = new Set();
    const list = Array.isArray(p.weapons) ? p.weapons : [];
    for (let i = 0; i < list.length; i++) {
      const id = heldWeaponFromWire(list[i]);
      const camo = p.camos?.[i] || 'stock';
      const key = `${id}|${camo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const gun = env.weapons?.buildWeapon?.(id, camo);
        if (gun?.object) made.push(gun.object);
      } catch (err) {
        ctx.debug?.reportError?.('characters', err);
      }
    }
    for (const kind of HANDS) {
      try {
        const prop = env.weapons?.buildEquipment?.(kind);
        if (prop) made.push(prop);
      } catch (err) {
        ctx.debug?.reportError?.('characters', err);
      }
    }
    try {
      await Promise.all(made.map((o) => ctx.engine?.precompile?.(o)));
    } catch (err) {
      ctx.debug?.reportError?.('characters', err);
    } finally {
      for (const o of made) o.removeFromParent();
    }
  }

  return {
    active: () => active,
    get: (id) => roster.get(id),
    soldierOf,
    end,
    /** REPLAY_STATE: `lead` gets spare soldiers ready; `play` suspends the live roster; `end` gives it all back. */
    state(p) {
      if (p.phase === 'lead') {
        // Spares for whoever the replay may draw without a live body (a corpse now, gone, the victim).
        warmWant = Math.max(2, Math.min(8, p.spares | 0));
        // A lead that replaces another: the old promise settles (its beat is over).
        if (warmDone) {
          warmDone();
          warmDone = null;
        }
        // Play of the Match's card waits for them (p.wait): the pool really holds them, and the guns the
        // replay will draw are made and compiled (the soldiers' third-person models and the equipment their
        // hands may draw), so that no program links on a frame of the replay.
        if (Array.isArray(p.wait)) {
          const spares = new Promise((resolve) => (warmDone = resolve));
          p.wait.push(Promise.all([spares, prepareGuns(p)]).then(() => {}, () => {}));
        }
      } else if (p.active) {
        if (!active) hideLive();
        active = true;
      } else end();
    },
    /** REPLAY_EVENT to the replay's bodies. */
    event(p) {
      if (!active) return;
      switch (p.type) {
        case 'fire':
          soldierOf(p.playerId)?.animator.fire();
          return;
        case 'reload':
          soldierOf(p.playerId)?.animator.reload(!!p.empty);
          return;
        case 'melee':
          soldierOf(p.playerId)?.animator.melee(p.kind);
          return;
        case 'throw':
          soldierOf(p.playerId)?.animator.throwEquip(p.kind);
          return;
        case 'hit':
          if (p.absorbed) return;
          if (!p.fatal && !p.victimSubject) soldierOf(p.victimId)?.animator.flinch(p.x - p.sx, p.z - p.sz, p.cause === 'knife' ? knifeFlinch : 1);
          // The subject's hit: its confirmation on the body, as it saw it.
          if (p.subject) roster.flash(p.victimId);
          return;
        case 'kill':
          fall(p);
          return;
        default:
      }
    },
    /**
     * The spares, once a frame, after the live roster has had its turn (a live player may take one out of
     * the pool): one soldier a frame until the pool holds them, and not one more while the replay plays (the
     * cut builds no soldier). The card's promise settles when the pool really holds them, not when a count
     * of frames has passed (the spares are there, or they are not).
     */
    warm() {
      if (!active && warmWant > 0 && pool.size() < warmWant) {
        pool.release(createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' }));
      }
      if (warmDone && pool.size() >= warmWant) {
        warmDone();
        warmDone = null;
      }
    },
    /**
     * A frame: while it plays, its roster drawn at the clock's rate.
     * @returns {boolean} it drew this frame (the live roster waits)
     */
    update(dt, lodBudget) {
      if (!active) return false;
      const step = dt * rate();
      roster.update(step, lodBudget);
      corpses?.update(step);
      return true;
    },
  };
}
