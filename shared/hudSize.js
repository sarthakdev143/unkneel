// The HUD size setting (CONTRACT 9.1, 9.13), shared by the settings store, the Settings tab and the
// HUD. Pure: no DOM.

/** The sizes a player can pick, smallest first. */
export const HUD_SIZES = Object.freeze(['small', 'medium', 'large']);
/** Medium: readable at a glance mid-fight on a 15" laptop at 1366 x 768 and on a 1080p monitor. */
export const HUD_SIZE_DEFAULT = 'medium';
/**
 * What each size multiplies the HUD's own scale by (`--hud-size`). Medium is the drawn size; Small
 * is about the size the clean mockup was drawn at, Large a step up for a big screen across a room.
 */
export const HUD_SIZE_SCALE = Object.freeze({ small: 0.85, medium: 1, large: 1.2 });

/** The multiplier of a stored size; anything unknown is Medium. @param {any} size */
export function hudSizeScale(size) {
  return Object.prototype.hasOwnProperty.call(HUD_SIZE_SCALE, size) ? HUD_SIZE_SCALE[size] : 1;
}
