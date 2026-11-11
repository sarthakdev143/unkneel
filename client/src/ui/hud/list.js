// A fixed pool of rows that shows the newest few items of a stream (killfeed,
// score popups, medals). The DOM never grows: items live in a small ring of
// plain objects and are re-rendered into the same row elements when the list
// shifts, while a short slide on the container makes the shift read as motion.
// All work is event-rate; `update` only compares two numbers per frame.

import { h, pulse } from './util.js';

const LEAVE_MS = 200;

/**
 * @template T
 * @param {object} opts
 * @param {HTMLElement} opts.parent
 * @param {string} opts.className        class of the container; rows get `${className}__row`
 * @param {number} opts.size             rows in the pool
 * @param {number} opts.life             default milliseconds an item stays
 * @param {'end'|'start'} opts.insert    'end': newest last, the oldest (first) expires and the rest slide toward the start;
 *                                       'start': newest first, everything else slides away from the start
 * @param {string} opts.rowVar           CSS length of one row including the gap, e.g. 'var(--hud-feed-row)'
 * @param {1|-1} [opts.dir]              1: rows flow downward, -1: upward
 * @param {() => T} opts.createItem      a blank item object (reused for ever)
 * @param {(row: HTMLElement) => any} opts.createCells   build the row's children once; returns the handles `render` needs
 * @param {(cells: any, item: T) => void} opts.render
 * @param {Keyframe[]} [opts.enter]      entrance keyframes for a new row
 */
export function createList(opts) {
  const { size, insert } = opts;
  const dir = opts.dir || 1;
  const el = h('div', opts.className, opts.parent);
  const track = h('div', `${opts.className}__track`, el);
  const rows = [];
  const cells = [];
  const enters = [];
  /** @type {any[]} items in display order; the first `count` are live */
  const items = [];
  for (let i = 0; i < size; i++) {
    const row = h('div', `${opts.className}__row is-free`, track);
    rows.push(row);
    cells.push(opts.createCells(row));
    enters.push(
      pulse(row, opts.enter || [{ opacity: 0, transform: 'translate3d(12px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 180 }),
    );
    const item = opts.createItem();
    item.until = 0;
    items.push(item);
  }
  const slideFrom = `translate3d(0,calc(${opts.rowVar} * ${dir}),0)`;
  const slideBack = pulse(track, [{ transform: slideFrom }, { transform: 'translate3d(0,0,0)' }], { duration: 180 });
  const slideAway = pulse(track, [{ transform: `translate3d(0,calc(${opts.rowVar} * ${-dir}),0)` }, { transform: 'translate3d(0,0,0)' }], { duration: 180 });
  let count = 0;
  /** Index of the row that is fading out (-1: none) and when it is gone. */
  let leaving = -1;
  let leaveAt = 0;

  function renderAll() {
    for (let i = 0; i < size; i++) {
      const live = i < count;
      rows[i].classList.toggle('is-free', !live);
      if (live) opts.render(cells[i], items[i]);
    }
  }

  /** Drop item `index`, keeping the object for reuse at the far end. */
  function removeAt(index) {
    const item = items[index];
    for (let i = index; i < count - 1; i++) items[i] = items[i + 1];
    items[count - 1] = item;
    count -= 1;
  }

  function settleLeaving() {
    if (leaving < 0) return;
    rows[leaving].classList.remove('is-leaving');
    removeAt(leaving);
    leaving = -1;
  }

  return {
    el,
    /**
     * Add an item: `fill(item)` writes its fields.
     * @param {(item: T) => void} fill @param {number} now ms @param {number} [life] ms
     */
    push(fill, now, life) {
      settleLeaving();
      if (count === size) removeAt(insert === 'end' ? 0 : count - 1);
      let index = count;
      if (insert === 'start') {
        const item = items[count];
        for (let i = count; i > 0; i--) items[i] = items[i - 1];
        items[0] = item;
        index = 0;
      }
      const item = items[index];
      fill(item);
      item.until = now + (life || opts.life);
      count += 1;
      renderAll();
      enters[index].play();
      if (insert === 'start' && count > 1) slideAway.play();
    },
    /** Expire old items. Call once per frame. */
    update(now) {
      if (count === 0) return;
      if (leaving >= 0) {
        if (now < leaveAt) return;
        const shifted = insert === 'end';
        settleLeaving();
        renderAll();
        if (shifted && count > 0) slideBack.play();
        return;
      }
      // The oldest item sits first for 'end' lists and last for 'start' lists.
      const oldest = insert === 'end' ? 0 : count - 1;
      if (now >= items[oldest].until) {
        leaving = oldest;
        leaveAt = now + LEAVE_MS;
        rows[oldest].classList.add('is-leaving');
      }
    },
    clear() {
      if (leaving >= 0) rows[leaving].classList.remove('is-leaving');
      leaving = -1;
      count = 0;
      for (let i = 0; i < size; i++) rows[i].classList.add('is-free');
    },
    count: () => count,
  };
}
