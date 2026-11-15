// Nameplates over the stage soldiers (lobby lineup, post-match podium): one DOM plate per
// soldier, placed every frame at the screen projection of its head anchor
// (ctx.game.stage.anchors), and ghost "+ INVITE" plates over the empty lineup slots.

import { h, icon, setText, setClass } from './dom.js';
import { levelBadge } from './progressKit.js';

/** An empty slot's stand-in reaches this high over its ground (metres): about a helmet's top. */
export const GHOST_TOP_M = 1.8;

/**
 * @typedef {object} PlateInfo
 * @property {number} id
 * @property {string} name
 * @property {number} [level]
 * @property {string} [title]
 * @property {string} [card]
 * @property {boolean} [you]
 * @property {boolean} [host]
 * @property {boolean} [bot]
 * @property {boolean|null} [ready] null: no ready state to show (the host, a bot)
 * @property {'ally'|'enemy'} [side]
 * @property {string} [rank] a podium rank line (`#1`), shown above the plate
 * @property {boolean} [mvp] the podium's first place: the gold rank
 * @property {string} [stat] a podium stat line, shown under the name
 */

/**
 * @param {any} ctx
 * @param {{onKick?: (id: number) => void, onInvite?: () => void, canKick?: (info: PlateInfo) => boolean}} [opts] `canKick`: does this plate offer the kick (none without it)
 */
export function createStagePlates(ctx, opts = {}) {
  const layer = h('div.st-plates');
  /**
   * `placed`: the update() it was last placed in; `x`, `y`: where its transform puts it.
   * @type {Map<number, {el: HTMLElement, badge: ReturnType<typeof levelBadge>, name: HTMLElement, sub: HTMLElement, status: HTMLElement, rank: HTMLElement, kick: HTMLElement, sig: string, seen: boolean, placed: number, x: number, y: number}>}
   */
  const plates = new Map();
  /** @type {Array<{el: HTMLElement, x: number, y: number, h: number}>} */
  const ghosts = [];
  const anchors = [];
  const free = [];
  const at = { x: 0, y: 0, behind: false };
  let order = 0;
  let frame = 0;

  function makePlate(id) {
    const badge = levelBadge();
    badge.el.classList.add('st-plate__badge');
    const name = h('span.st-plate__name');
    const sub = h('span.st-plate__sub');
    const status = h('span.st-plate__status');
    const rank = h('span.st-plate__rank');
    const kick = h('button.st-plate__kick', { type: 'button', title: 'Remove from the room', 'aria-label': 'Remove from the room', data: { sound: 'back' }, onclick: () => opts.onKick?.(id) }, [icon('close')]);
    const card = h('span.st-plate__card');
    const el = h('div.st-plate', null, [rank, h('div.st-plate__body', null, [card, badge.el, h('span.st-plate__id', null, [name, sub]), status, kick])]);
    const plate = { el, badge, name, sub, status, rank, kick, card, sig: '', seen: false, placed: 0, x: NaN, y: NaN };
    plates.set(id, plate);
    layer.append(el);
    return plate;
  }

  /** @param {any} p @param {PlateInfo} info */
  function paint(p, info) {
    const sig = JSON.stringify(info);
    if (sig === p.sig) return;
    p.sig = sig;
    setText(p.name, info.name);
    setText(p.sub, info.stat || (info.bot ? 'Bot' : info.title || (info.you ? 'You' : '')));
    if (!info.bot) p.badge.update(Math.max(1, info.level || 1));
    setClass(p.badge.el, 'is-hidden', !!info.bot);
    p.card.className = `st-plate__card sh-card--${info.bot ? 'card_basic' : info.card || 'card_basic'}`;
    setText(p.rank, info.rank || '');
    setClass(p.el, 'st-plate--you', !!info.you);
    setClass(p.el, 'st-plate--bot', !!info.bot);
    setClass(p.el, 'st-plate--enemy', info.side === 'enemy');
    setClass(p.el, 'st-plate--ranked', !!info.rank);
    setClass(p.el, 'st-plate--mvp', !!info.mvp);
    p.status.replaceChildren();
    if (info.host) p.status.append(h('span.st-plate__host', { title: 'Host' }, [icon('host')]));
    if (info.ready === true) p.status.append(h('span.st-plate__ready', { title: 'Ready', 'aria-label': 'Ready' }, [icon('check')]));
    else if (info.ready === false) p.status.append(h('span.st-plate__wait', { title: 'Not ready', 'aria-label': 'Not ready' }, [h('i'), h('i'), h('i')]));
  }

  function ghost(i) {
    if (!ghosts[i]) {
      const el = h('button.st-ghost', { type: 'button', data: { sound: 'confirm' }, onclick: () => opts.onInvite?.() }, [icon('plus'), h('span', { text: 'Invite' })]);
      layer.append(el);
      ghosts[i] = { el, x: NaN, y: NaN, h: NaN };
    }
    return ghosts[i];
  }

  /** Place `item` ({el, x, y}) at the projection `at`, to a tenth of a pixel; no write when it did not move. */
  function moveTo(item, at, anchor) {
    const x = Math.round(at.x * 10) / 10;
    const y = Math.round(at.y * 10) / 10;
    if (x === item.x && y === item.y) return;
    item.x = x;
    item.y = y;
    item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) ${anchor}`;
  }

  return {
    el: layer,

    /** @param {PlateInfo[]} list */
    set(list) {
      const keep = new Set();
      for (const info of list) {
        keep.add(info.id);
        const p = plates.get(info.id) || makePlate(info.id);
        paint(p, info);
        // Whether *you* may kick is not in the plate's info (you can inherit host with no plate
        // changing): checked on every set, a class toggle only when it flips.
        setClass(p.kick, 'is-hidden', !opts.canKick?.(info));
      }
      for (const [id, p] of plates) {
        if (keep.has(id)) continue;
        p.el.remove();
        plates.delete(id);
      }
    },

    /** Every frame while shown: follow the soldiers. A frame where nothing moved writes nothing. */
    update() {
      const stage = ctx.game?.stage;
      const engine = ctx.engine;
      const live = !!(stage?.anchors && engine?.project);
      if (live) stage.anchors(anchors);
      const stamp = ++frame;
      if (live) {
        for (let i = 0; i < anchors.length; i++) {
          const a = anchors[i];
          const p = plates.get(a.id);
          if (!p) continue;
          engine.project(a.x, a.y, a.z, at);
          if (at.behind) continue;
          p.placed = stamp;
          moveTo(p, at, 'translate(-50%, -100%)');
          if (!p.seen) {
            p.seen = true;
            p.el.style.setProperty('--st-i', String(order++ % 8));
            p.el.classList.add('is-in');
          }
        }
      }
      for (const p of plates.values()) setClass(p.el, 'is-off', p.placed !== stamp);
      let shown = 0;
      if (live && stage.freeSlots && opts.onInvite) {
        stage.freeSlots(free);
        for (let i = 0; i < free.length; i++) {
          const f = free[i];
          const sized = typeof f.ground === 'number';
          // A soldier's height at that slot: from a helmet's top down to its ground, projected (a
          // fixed CSS height only fits one screen size). Without a ground, hung from the head mark.
          engine.project(f.x, sized ? f.ground + GHOST_TOP_M : f.y, f.z, at);
          if (at.behind) continue;
          const g = ghost(shown++);
          moveTo(g, at, 'translate(-50%, 0)');
          if (sized) {
            const top = at.y;
            engine.project(f.x, f.ground, f.z, at);
            const height = Math.max(0, Math.round((at.y - top) * 10) / 10);
            if (height !== g.h) {
              g.h = height;
              g.el.style.height = `${height.toFixed(1)}px`;
            }
          }
          setClass(g.el, 'is-sized', sized);
          setClass(g.el, 'is-off', false);
        }
      }
      for (let i = shown; i < ghosts.length; i++) setClass(ghosts[i].el, 'is-off', true);
    },

    clear() {
      for (const p of plates.values()) p.el.remove();
      plates.clear();
      for (const g of ghosts) g.el.remove();
      ghosts.length = 0;
      order = 0;
    },
  };
}
