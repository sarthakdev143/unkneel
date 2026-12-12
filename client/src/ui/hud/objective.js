// Shared objective spatial helpers and bearing/range cue for Demolition (6.10) and Stronghold (6.11).
// Pure against S and mapDef; steady-state updates allocate nothing and write only on change.

import './hudObjective.css';
import { h, svg, flag, intCell, styleCell, rotateDeg } from './util.js';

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
