// Which shell screens hide the 3D world (CONTRACT 9.4 setWorldVisible, 9.12). Shared by the
// shell, which says what is up, and the tests. Pure: no DOM, no three.js.

/**
 * Root screens that paint an opaque ground (key art or a plate on the dark ground) over the
 * whole canvas: while one is up the engine does not draw the world at all.
 */
export const OPAQUE_SCREENS = Object.freeze(['menu', 'lobby', 'loading', 'postmatch']);

/**
 * Whether the world must be drawn while `screen` is the shell's root screen (null: none, as in a
 * match). Panels never hide it: over a match they stand on a scrim the world shows through, and
 * outside one the screen under them already decides.
 * @param {string|null|undefined} screen
 */
export function worldVisibleUnder(screen) {
  return !OPAQUE_SCREENS.includes(/** @type {string} */ (screen));
}

/**
 * The same per app state: the shell shows the screen named after the state, and none in a match
 * (preround, live) or before the menu (boot).
 * @param {import('./types.js').AppState} state
 */
export function worldVisibleInState(state) {
  return worldVisibleUnder(state);
}
