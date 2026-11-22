// The zoom step the player chose for each gun with lens steps (the Longbow's
// 4/6/8/10x; 3.3/7x in the Steady aim feel), kept for the page session: across
// deaths, respawns and weapon switches, and per aim feel, so flipping the feel
// and back finds each where it was. It is the client's view only (CONTRACT 9.3):
// it sets the aim FOV, and with it the sensitivity and the lens picture, and is
// never sent, never part of PlayerState and never read by the sim.

import { nextZoomStep } from '../../../shared/ballistics.js';
import { aimFeel, lensStepsFor } from '../../../shared/aimFeel.js';

/** @typedef {import('../../../shared/types.js').WeaponDef} WeaponDef */

/** @param {() => any} [getFeel] the aim feel setting now (the default, 'steady', when absent) */
export function createScopeZoom(getFeel = () => undefined) {
  /** @type {Map<string, number>} chosen step by feel and weapon id; a gun not in it is at its default step */
  const chosen = new Map();
  const keyOf = (feel, def) => `${feel.id}:${def.id}`;

  /** @param {WeaponDef} def @returns {number} the chosen step, else the feel's default for the gun (def.adsZoom) */
  function zoomFor(def) {
    const feel = aimFeel(getFeel());
    const zoom = chosen.get(keyOf(feel, def));
    return zoom === undefined ? lensStepsFor(def, feel).adsZoom : zoom;
  }

  /**
   * One step in (dir > 0) or out (dir < 0).
   * @param {WeaponDef} def @param {number} dir
   * @returns {boolean} true when the zoom changed (false at an end stop or without steps)
   */
  function step(def, dir) {
    const feel = aimFeel(getFeel());
    const from = zoomFor(def);
    const to = nextZoomStep(lensStepsFor(def, feel), from, dir);
    if (to === from) return false;
    chosen.set(keyOf(feel, def), to);
    return true;
  }

  return { zoomFor, step };
}
