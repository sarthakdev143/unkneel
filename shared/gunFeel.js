// Gun feel (CONTRACT 7.6 "Gun feel"): what the local player sees and hears of their own gun when it
// fires. Heavy is the only feel (polish 5, 2026-11-26: in the owner's A/B Heavy and Current felt the
// same, so the choice went: no Settings row, no Training key, every stored record migrated to it):
//   heavy    what sets Bulwark and Longbow apart from the other six, on every gun: a tracer on every
//            local round (3 of the Hammer's pellets), low end on the local shot of KR-7, Vesper, P9,
//            Judge and Warden (audio/mix.js HEAVY_LOW), and their gun models on a softer spring at the
//            hip (HEAVY_STIFF; aimed, the gun's own: view/recoil.js).
// The old Current branch is still in fx, audio and the view behind isHeavy (the setting can only hold
// 'heavy', so nothing reaches it); it can go once nothing tests it.
// Display and sound only. No server, sim, wire or camera file imports this (tests/netplay-gunfeel):
// bullets, damage, timing, ammo and what anyone sees of other players' shots are the same either way.

/** The feels the setting may hold: Heavy alone. */
export const GUN_FEELS = Object.freeze(['heavy']);
export const GUN_FEEL_DEFAULT = 'heavy';
/** Heavy draws a tracer to this many of each local shot's pellets (every round of a one-pellet gun). */
export const HEAVY_TRACER_PELLETS = 3;
/** Heavy's gun model spring at the hip (view/recoil.js `stiff`, eased to the gun's own as it aims) by weapon id; a gun not named keeps its own. */
export const HEAVY_STIFF = Object.freeze({ kr7: 0.75, p9: 0.95, vesper: 0.9, warden: 0.7, judge: 0.75 });

/** Only 'heavy' is Heavy: anything else is the old Current branch, which the setting no longer reaches. */
export const isHeavy = (id) => id === 'heavy';
