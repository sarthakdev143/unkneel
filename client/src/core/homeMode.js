// The mode Home plays (CONTRACT 4.2): one choice, shown in two places - the tag in PLAY's card and the
// mode picker (panelModes.js). The browser remembers it, like the rest of Home's bits, and whoever shows
// it is told when it changes.
//
// This is the store itself, in `core` and free of imports: the boot path (app.js) and the CrazyGames
// chunk (platform/crazygames.js) both read the chosen mode - a Quick Play and a private room must play
// the mode the player chose, never a fixed one - and neither may pull the shell's lazy chunk (nor its
// phosphor icons) into the first load. The shell's homeMode.js re-exports this and adds the glyphs.

/**
 * The modes Home offers, in the picker's order (2026-12-09, CONTRACT 4.2): one Quick Play pool per mode,
 * so every mode the game has is one press from Home. There are five of them: Classic, Deathmatch,
 * Demolition, Stronghold and Graveyard.
 *
 * This one list is the order the player sees everywhere - the picker's cards, the private room's strip
 * and the lobby's strip all walk it. The wire's `MODE_IDS` (shared/constants.js) stays the canonical
 * *set* the server validates against, not an order: two orders would be one more thing to get wrong.
 * Graveyard is the one mode gated by the server (welcome flag, ENABLE_GRAVEYARD): strips that ask
 * the server (`roomModes`) hide it there, so it is never offered where it cannot be played.
 */
export const HOME_MODES = Object.freeze(['tdm', 'ffa', 'bomb', 'sitehold', 'zombies']);

/** The mode list a strip may offer: Graveyard only on a server that offers it (welcome flag). */
export const roomModes = (net) => (net?.getWelcome?.()?.graveyard ? HOME_MODES : HOME_MODES.filter((m) => m !== 'zombies'));

/** The mode Home opens on, and the one a browser that has chosen none plays. */
export const DEFAULT_HOME_MODE = 'tdm';

/** Where the chosen mode is remembered (the browser's own store, like the other bits of Home). */
const HOME_MODE_KEY = 'unkneel.homeMode';

/** @type {Set<(id: string) => void>} whoever shows the chosen mode. */
const listeners = new Set();

/**
 * The mode this browser chose, else Classic.
 * @returns {string}
 */
export function readHomeMode() {
  try {
    const v = localStorage.getItem(HOME_MODE_KEY);
    return HOME_MODES.includes(v) ? v : DEFAULT_HOME_MODE;
  } catch {
    return DEFAULT_HOME_MODE;
  }
}

/**
 * Remember the chosen mode and tell whoever shows it.
 * @param {string} id
 */
export function writeHomeMode(id) {
  if (!HOME_MODES.includes(id)) return;
  try {
    localStorage.setItem(HOME_MODE_KEY, id);
  } catch {
    // A browser that keeps nothing: the mode is chosen again next time.
  }
  for (const fn of listeners) fn(id);
}

/**
 * Tell `fn` when the chosen mode changes (the picker's cards, PLAY's card).
 * @param {(id: string) => void} fn
 * @returns {() => void} to stop telling
 */
export function onHomeMode(fn) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
