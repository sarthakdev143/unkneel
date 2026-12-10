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

/**
 * The HUD's layout is drawn for 900 px of height and grows to 4K. It holds its drawn size down to a
 * 1024 x 600 viewport (a 1366 x 768 laptop browser window, chrome and all, is about 1366 x 650);
 * in a smaller window it shrinks with the window (to MIN_SCALE) so the minimap, the weapon panel
 * and the vitals never run into each other. (Here, not in ui/hud, so the name tags read it too.)
 */
const DESIGN_HEIGHT = 900;
const DESIGN_WIDTH = 1500;
const HOLD_HEIGHT = 600;
const HOLD_WIDTH = 1024;
const MIN_SCALE = 0.55;
const MAX_SCALE = 2.4;
/**
 * The floor on a coarse-pointer (touch) canvas: at the small heights a landscape phone gives
 * the 0.55 floor shrinks HUD labels to unreadable 7-8 px, so touch holds ~0.8 (desktop keeps
 * MIN_SCALE). The HUD's measure() passes it only under `(pointer: coarse)`.
 */
export const HUD_TOUCH_MIN_SCALE = 0.8;

/** The HUD scale for a canvas of w x h CSS pixels; `minScale` raises the small-window floor. */
export function hudScaleFor(w, h, minScale = MIN_SCALE) {
  const floor = Number.isFinite(minScale) ? Math.max(MIN_SCALE, minScale) : MIN_SCALE;
  const below = Math.min(h / HOLD_HEIGHT, w / HOLD_WIDTH);
  if (below < 1) return Math.max(floor, below);
  return Math.min(MAX_SCALE, Math.max(1, Math.min(h / DESIGN_HEIGHT, w / DESIGN_WIDTH)));
}

/**
 * A name tag's height on screen at HUD scale 1 (CSS px, the whole tag: its letters are about a third
 * of it, 10 px capitals at Medium on a 1366 x 768 laptop). Polish 1: the old fixed 0.03 rad made
 * letters of about 6 px there.
 */
export const NAME_TAG_PX = 34;

/**
 * The angle (radians) a name tag spans so it stands NAME_TAG_PX x `scale` CSS px tall on a view
 * `viewH` px high seen through a vertical FOV of `fovDeg` degrees: px = angle x focal, focal =
 * viewH / (2 tan(fov / 2)).
 * @param {number} viewH @param {number} fovDeg @param {number} scale the HUD scale (canvas x HUD size)
 */
export function nameTagAngle(viewH, fovDeg, scale) {
  const fov = Math.max(1, Math.min(179, Number(fovDeg) || 70));
  return (NAME_TAG_PX * scale * 2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, viewH);
}
