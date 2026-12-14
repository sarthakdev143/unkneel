// Shared objective spatial helpers and bearing/range cue for Demolition (6.10) and Stronghold (6.11).
// Pure against S and mapDef; steady-state updates allocate nothing and write only on change.

import './hudObjective.css';
import { h, svg, flag, variant, textCell, intCell, styleCell, rotateDeg } from './util.js';

/** How far above or below a floor an objective action still counts as on the same floor. */
export const SAME_FLOOR_TOLERANCE = 2;

/**
 * Is the point inside the objective rectangle on the same floor?
 * Matches server/bomb.js inSite: falls back to the rectangle alone if no solid overlaps it.
 * @param {any} mapDef @param {number} x @param {number} z @param {number} [y] @param {any} [rect]
 * @returns {boolean}
 */
export function inSite(mapDef, x, z, y, rect) {
  const site = rect || mapDef?.sites?.[0];
  if (!site || !Array.isArray(site.min) || !Array.isArray(site.max)) return false;
  if (!(x >= site.min[0] && x <= site.max[0] && z >= site.min[1] && z <= site.max[1])) return false;
  if (y === undefined) return true;
  let hasFloor = false;
  for (const s of mapDef?.solids || []) {
    if (s.min[0] <= site.max[0] && s.max[0] >= site.min[0] && s.min[2] <= site.max[1] && s.max[2] >= site.min[1]) {
      hasFloor = true;
      if (Math.abs(y - s.max[1]) <= SAME_FLOOR_TOLERANCE) return true;
    }
  }
  return !hasFloor;
}

/**
 * Bearing to a target as degrees clockwise from straight ahead (the minimap's rotation:
 * u = dx·cos − dz·sin to the right, v = dx·sin + dz·cos down-screen).
 * @param {{x:number, z:number, yaw:number}} view @param {number} tx @param {number} tz
 * @returns {number} −180..180
 */
export function bearingDeg(view, tx, tz) {
  const dx = tx - view.x;
  const dz = tz - view.z;
  const u = dx * Math.cos(view.yaw) - dz * Math.sin(view.yaw);
  const v = dx * Math.sin(view.yaw) + dz * Math.cos(view.yaw);
  return (Math.atan2(u, -v) * 180) / Math.PI;
}

/**
 * Reusable bearing arrow + rounded metre distance widget.
 * @param {HTMLElement} parent
 */
export function createBearing(parent) {
  const el = h('span', 'hud-objective__bearing', parent);
  const arrowEl = h('span', 'hud-objective__arrow', el);
  const art = svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, arrowEl);
  svg('path', { d: 'M8 1 L14 14 L8 10.5 L2 14 Z' }, art);
  const rangeEl = h('span', 'hud-objective__range', el);

  const setOn = flag(el, 'is-on');
  const setArrowRot = styleCell(arrowEl, 'transform');
  const setRange = intCell(rangeEl);
  let lastArrow = '';

  return {
    update(show, view, tx, tz) {
      const visible = !!(show && view && Number.isFinite(tx) && Number.isFinite(tz));
      setOn(visible);
      if (!visible) return;
      const q = Math.round(bearingDeg(view, tx, tz) * 2);
      const rot = rotateDeg(q);
      if (rot !== lastArrow) {
        lastArrow = rot;
        setArrowRot(rot);
      }
      setRange(Math.round(Math.hypot(tx - view.x, tz - view.z)));
    },
    clear() {
      setOn(false);
    },
  };
}

/**
 * One radial action gauge (planting, defusing, reviving, bleed-out): a 64x64 SVG built
 * once — dark track, 12 fixed ticks, two semicircle arcs — with text below it. Progress
 * rotations come from a precomputed 201-step table; set() writes only what changed.
 * @param {HTMLElement} parent
 */
export function createActionGauge(parent) {
  const el = h('div', 'hud-action', parent);
  el.setAttribute('role', 'progressbar');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  const art = svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, el);
  svg('circle', { cx: 32, cy: 32, r: 26, fill: 'none', stroke: 'currentColor', 'stroke-width': 4, opacity: 0.25 }, art);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x1 = 32 + Math.cos(a) * 21;
    const y1 = 32 + Math.sin(a) * 21;
    const x2 = 32 + Math.cos(a) * 24;
    const y2 = 32 + Math.sin(a) * 24;
    svg('line', { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), stroke: 'currentColor', 'stroke-width': 1, opacity: 0.5 }, art);
  }
  const rightG = svg('g', {}, art);
  svg('path', { d: 'M32 6 A26 26 0 0 1 32 58', fill: 'none', stroke: 'currentColor', 'stroke-width': 4, 'stroke-linecap': 'round' }, rightG);
  const leftG = svg('g', {}, art);
  svg('path', { d: 'M32 6 A26 26 0 0 0 32 58', fill: 'none', stroke: 'currentColor', 'stroke-width': 4, 'stroke-linecap': 'round' }, leftG);
  const labelEl = h('div', 'hud-action__label', el);
  const timeEl = h('div', 'hud-action__time', el);
  const setOn = flag(el, 'is-on');
  const setPaused = flag(el, 'is-paused');
  const setLabel = textCell(labelEl);
  const setTime = textCell(timeEl);
  /** Precomputed rotate transforms for 0.5% progress steps (half arcs sweep 180°). */
  const rots = [];
  for (let i = 0; i <= 200; i++) rots.push(`rotate(${((i / 200) * 180).toFixed(1)} 32 32)`);
  let lastStep = -1;
  let lastTenths = -1;
  let lastAction = '';
  let lastAria = -1;

  return {
    /**
     * @param {string} action shown label, e.g. 'DEFUSING'
     * @param {number} progress 0..1 (server truth)
     * @param {number} remainingTenths seconds left in tenths, or -1 to hide the clock
     * @param {boolean} [paused] progress held (still shown, not counting)
     */
    set(action, progress, remainingTenths, paused = false) {
      setOn(true);
      setPaused(!!paused);
      if (action !== lastAction) {
        lastAction = action;
        setLabel(action);
        el.setAttribute('aria-label', action);
      }
      const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
      const step = Math.round(p * 200);
      if (step !== lastStep) {
        lastStep = step;
        const rightDeg = p >= 0.5 ? 200 : step;
        rightG.setAttribute('transform', rots[rightDeg]);
        const leftStep = p <= 0.5 ? 0 : step - 100;
        leftG.setAttribute('transform', rots[leftStep]);
        leftG.style.opacity = p > 0.5 ? '' : '0';
        const aria = Math.round(p * 100);
        if (aria !== lastAria) {
          lastAria = aria;
          el.setAttribute('aria-valuenow', String(aria));
        }
      }
      if (remainingTenths !== lastTenths) {
        lastTenths = remainingTenths;
        setTime(remainingTenths >= 0 ? `${(remainingTenths / 10).toFixed(1)}s` : '');
      }
    },
    reset() {
      setOn(false);
      setPaused(false);
      lastStep = -1;
      lastTenths = -1;
      lastAction = '';
      lastAria = -1;
    },
  };
}
