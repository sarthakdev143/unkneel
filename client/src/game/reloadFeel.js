// The feel of the local player's reload (CONTRACT 7.6): on the beats of the P9's and the Judge's
// first-person reloads (the magazine dropping and seating, the slide going home; the cylinder
// out, the ejector rod, the loader's rounds going in, the cylinder shut) the drawn camera gets a
// small nudge: a roll of the head and a dip, never pitch or yaw. A reload ends when the trigger
// is pulled after the insert (CONTRACT 5.3), so a nudge may still be live when a shot leaves;
// roll and position leave the crosshair where it is (cameraFeel.js, the aim rule). Camera only:
// it reads the predicted state after each fixed step and never writes it.
//
// The beats are the view's (view/reloadPlans.js `beats`, view/reloadsHand.js `cylinderBeats`).
// The game may not import the view (CONTRACT I4), so this table keeps its own copy as shares of
// A (the insert time) and D (the time after it), as audio/mix.js does, and
// tests/netplay-reload-feel.test.js holds the copies together.

import { RELOAD } from '../../../shared/constants.js';

/** Rows: [beat id, share of A, share of D, roll in degrees (left positive), dip in metres]. */
const NUDGES = Object.freeze({
  pistol: Object.freeze({
    tactical: [['mag_out', 0.1, 0, 0.22, 0.002], ['mag_in', 1, 0, -0.45, 0.005]],
    empty: [['release', 1, 0.35, 0.4, 0.004]],
  }),
  cylinder: Object.freeze({
    tactical: [['cyl_open', 0.27 / 1.9, 0, -0.22, 0.0015], ['cyl_eject', 0.56 / 1.9, 0, 0.3, 0.003], ['cyl_load', 1, 0, 0.25, 0.003], ['cyl_close', 1, 0.31 / 0.7, -0.5, 0.004]],
    empty: [],
  }),
});
const KIND_BY_STYLE = Object.freeze({ mag_pistol: 'pistol', cylinder: 'cylinder' });
/** No beat's roll goes past this (degrees): calm, in the spirit of the Steady aim feel. */
export const RELOAD_NUDGE_MAX = 0.6;
/** The sim's own slack on a reload's timer (shared/sim/weaponSim.js advanceReload). */
const EPS = 1e-6;

/**
 * The nudges of one gun's reload, sorted: `t` seconds into it, `roll` degrees, `dip` metres.
 * Empty for a gun without a feel of its own (only the P9 and the Judge have one).
 * @param {import('../../../shared/types.js').WeaponDef} def @param {boolean} empty
 * @returns {Array<{id: string, t: number, roll: number, dip: number}>}
 */
export function reloadNudges(def, empty) {
  const kind = def && def.reloadType === 'mag' ? NUDGES[KIND_BY_STYLE[def.reloadStyle]] : null;
  if (!kind) return [];
  const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
  const D = (empty ? def.reloadEmptyTime : def.reloadTime) - A;
  const rows = empty ? [...kind.tactical, ...kind.empty] : kind.tactical;
  return rows.map(([id, a, d, roll, dip]) => ({ id, t: a * A + d * D, roll, dip })).sort((x, y) => x.t - y.t);
}

/**
 * @param {{rig: {feel: {reload(rollDeg: number, dip: number): void}, getMode(): string}}} g
 * @param {(id: string) => import('../../../shared/types.js').WeaponDef|null} weaponOf the def of a weapon id
 */
export function createReloadFeel(g, weaponOf) {
  /** Cached per gun and variant: [tactical, empty]. */
  const cache = new Map();
  function nudgesOf(def, empty) {
    let pair = cache.get(def.id);
    if (!pair) cache.set(def.id, (pair = [reloadNudges(def, false), reloadNudges(def, true)]));
    return pair[empty ? 1 : 0];
  }
  return {
    /**
     * After a predicted fixed step: every beat the reload's timer crossed in it nudges the camera.
     * @param {import('../../../shared/types.js').PlayerState} prev the state before the step
     * @param {import('../../../shared/types.js').PlayerState} cur and after it
     * @param {string} weaponId the gun in the hands
     */
    onStep(prev, cur, weaponId) {
      if (cur.reloadPhase !== RELOAD.MAG || !cur.alive) return;
      const def = weaponOf(weaponId);
      if (!def) return;
      const list = nudgesOf(def, cur.reloadEmpty);
      if (!list.length) return;
      // The same reload as on the step before (its timer runs on), else one that began in this step.
      const from = prev.reloadPhase === RELOAD.MAG && prev.slot === cur.slot && prev.reloadTimer <= cur.reloadTimer ? prev.reloadTimer + EPS : -1;
      const to = cur.reloadTimer + EPS;
      if (g.rig.getMode() !== 'first') return;
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (n.t > from && n.t <= to) g.rig.feel.reload(n.roll, n.dip);
      }
    },
  };
}
