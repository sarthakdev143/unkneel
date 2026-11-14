// The zoom step the player chose for each gun with lens steps (the Longbow's
// 4/6/8/10x), kept for the page session: across deaths, respawns and weapon
// switches. It is the client's view only (CONTRACT 9.3): it sets the aim FOV,
// and with it the sensitivity and the lens picture, and is never sent, never
// part of PlayerState and never read by the sim.

import { nextZoomStep } from '../../../shared/ballistics.js';

/** @typedef {import('../../../shared/types.js').WeaponDef} WeaponDef */

export function createScopeZoom() {
  /** @type {Map<string, number>} chosen step by weapon id; a gun not in it is at its adsZoom */
  const chosen = new Map();

  /** @param {WeaponDef} def @returns {number} the chosen step, else def.adsZoom */
  function zoomFor(def) {
    const zoom = chosen.get(def.id);
    return zoom === undefined ? def.adsZoom : zoom;
  }

  /**
   * One step in (dir > 0) or out (dir < 0).
   * @param {WeaponDef} def @param {number} dir
   * @returns {boolean} true when the zoom changed (false at an end stop or without steps)
   */
  function step(def, dir) {
    const from = zoomFor(def);
    const to = nextZoomStep(def, from, dir);
    if (to === from) return false;
    chosen.set(def.id, to);
    return true;
  }

  return { zoomFor, step };
}
