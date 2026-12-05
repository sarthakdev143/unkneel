// The killcam's roster (CONTRACT 9.9, 7.5 "Killcam"), a chunk ctx.characters loads with an online match:
// a second RemotePlayers drawing the replay's views (game.getReplayViews) with the live soldiers borrowed
// by id, so the cut builds no soldier; a pool soldier only for one that is a corpse now (or the victim,
// you), two spares made during the death's beat. While it plays the live roster is suspended (nothing
// poses or updates it, its handlers find no borrowed soldier); at the end every body goes back to its
// owner, the rest to the pool. The replay's events reach the replay's bodies: a body it drew that its `kill` takes
// falls as a corpse of the replay's own (Play of the Match's multi-kill, a killer's earlier kill in a killcam), never
// one of the live match's; at the end the bodies stand again for their owners.
// What it needs comes from entities/index.js (no static import of the entities chunk).

/**
 * @param {object} d
 * @param {any} d.ctx @param {any} d.env the characters' soldier env @param {any} d.players the live roster
 * @param {any} d.pool the soldier pool @param {(env: any, opts?: any) => any} d.createRemotePlayers
 * @param {(env: any, opts: any) => any} d.createSoldier @param {number} d.knifeFlinch
 * @param {(env: any) => any} [d.createCorpses] the corpses' module (its falls), for the replay's own
 */
export function createReplayRoster({ ctx, env, players, pool, createRemotePlayers, createSoldier, knifeFlinch, createCorpses = null }) {
  /** @type {Map<number, any>} */
  const lent = new Map();
  let active = false;
  let warmSpare = 0;
  /** How many soldiers the pool should hold for this replay (REPLAY_STATE `lead`'s `spares`), and its promise. */
  let warmWant = 2;
  let warmDone = null;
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
        const soldier = lend(id);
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
          if (!restore(id, soldier)) pool.release(soldier);
        } else pool.release(soldier);
      },
    },
  }, { views: () => ctx.game?.getReplayViews?.() || [], tags: false });
  const soldierOf = (id) => roster.get(id)?.soldier || null;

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
    if (!active) return;
    active = false;
    // The replay's corpses first (a borrowed one stands again below, for its owner).
    corpses?.clear();
    roster.clear();
    for (const [id, soldier] of lent) {
      soldier.setHighlight?.(0, 0, 0, 0, 0);
      soldier.animator.reset();
      if (!restore(id, soldier)) pool.release(soldier);
    }
    lent.clear();
    lentSoldiers.clear();
  }

  /** A body the replay drew is killed (its `kill`, as the replay shows it): it falls, as the live game's do. */
  function fall(p) {
    if (!corpses || p.held) return;
    const soldier = roster.take(p.victimId);
    if (!soldier) return;
    if (lent.get(p.victimId) === soldier) lentSoldiers.add(soldier);
    soldier.object.visible = true;
    corpses.add(soldier, p.dx || 0, p.dz || 0, !!p.headshot);
  }

  return {
    active: () => active,
    get: (id) => roster.get(id),
    soldierOf,
    end,
    /** REPLAY_STATE: `lead` gets spare soldiers ready; `play` suspends the live roster; `end` gives it all back. */
    state(p) {
      if (p.phase === 'lead') {
        // Spares for whoever the replay may draw without a live body (a corpse now, gone, the victim), one a frame.
        warmWant = Math.max(2, Math.min(8, p.spares | 0));
        warmSpare = warmWant;
        // Play of the Match's card waits for them (p.wait): resolved when the last is made.
        if (Array.isArray(p.wait)) p.wait.push(new Promise((resolve) => (warmDone = resolve)));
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
     * A frame: the spares made one a frame; while it plays, its roster drawn at the clock's rate.
     * @returns {boolean} it drew this frame (the live roster waits)
     */
    update(dt, lodBudget) {
      if (warmSpare > 0) {
        warmSpare--;
        if (pool.size() < warmWant) pool.release(createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' }));
        if (warmSpare === 0 && warmDone) {
          warmDone();
          warmDone = null;
        }
      }
      if (!active) return false;
      const step = dt * rate();
      roster.update(step, lodBudget);
      corpses?.update(step);
      return true;
    },
  };
}
