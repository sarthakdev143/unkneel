// Gun feel (CONTRACT 7.6 "Gun feel"): what the local player sees and hears of their own gun when it
// fires, one choice per player (setting `gunFeel`, Settings > Mouse & Aim; Training's F9).
//   current  the default: the game as it is.
//   heavy    the owner's A/B (2026-11-26) of what sets Bulwark and Longbow apart from the other six:
//            a tracer on every local round (3 of the Hammer's pellets), low end on the local shot of
//            KR-7, Vesper, P9, Judge and Warden (audio/mix.js HEAVY_LOW), and their gun models on a
//            softer spring at the hip (HEAVY_STIFF; aimed, the gun's own: view/recoil.js).
// Display and sound only. No server, sim, wire or camera file imports this (tests/netplay-gunfeel):
// bullets, damage, timing, ammo and what anyone sees of other players' shots are the same in both.

/** The feels, in the order the Settings row shows them. */
export const GUN_FEELS = Object.freeze(['current', 'heavy']);
export const GUN_FEEL_DEFAULT = 'current';
/** What the Settings row and the status line call each feel. */
export const GUN_FEEL_LABELS = Object.freeze({ current: 'Current', heavy: 'Heavy' });
/** Heavy draws a tracer to this many of each local shot's pellets (every round of a one-pellet gun). */
export const HEAVY_TRACER_PELLETS = 3;
/** Heavy's gun model spring at the hip (view/recoil.js `stiff`, eased to the gun's own as it aims) by weapon id; a gun not named keeps its own. */
export const HEAVY_STIFF = Object.freeze({ kr7: 0.75, p9: 0.95, vesper: 0.9, warden: 0.7, judge: 0.75 });

/** Only 'heavy' is Heavy: anything else (undefined included) is Current, the default. */
export const isHeavy = (id) => id === 'heavy';
/** @param {any} id */
export const gunFeelLabel = (id) => GUN_FEEL_LABELS[isHeavy(id) ? 'heavy' : 'current'];
/** The feel Training's F9 flips to. @param {any} id */
export const otherGunFeel = (id) => (isHeavy(id) ? 'current' : 'heavy');
