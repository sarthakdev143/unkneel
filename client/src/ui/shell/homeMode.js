// The mode Home plays (CONTRACT 9.12): one choice, shown in two places - the tag in PLAY's card and the
// mode picker (panelModes.js). The browser remembers it, like the rest of Home's bits, and whoever shows
// it is told when it changes.
//
// The Rise mark lives here too, because two places draw it: PLAY's card and the picker's Rise card.

import { phosphor } from './phosphor.js';

/**
 * The modes Home offers, in the picker's order (2026-12-06, CONTRACT 4.2): one Quick Play pool per mode,
 * so every mode the game has is one press from Home. Rise is first: it is the game's main mode.
 */
export const HOME_MODES = Object.freeze(['rise', 'laststanding', 'chamber', 'tdm', 'ffa', 'gungame', 'killconfirmed']);
/** The mode Home opens on, and the one a browser that has chosen none plays. */
export const DEFAULT_HOME_MODE = 'rise';
/** Where the chosen mode is remembered (the browser's own store, like the other bits of Home). */
const HOME_MODE_KEY = 'unkneel.homeMode';
/** @type {Set<(id: string) => void>} whoever shows the chosen mode. */
const listeners = new Set();

/**
 * The mode this browser chose, else Rise.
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

/** The Rise mark (brand/logo-mark.svg), drawn in the ink of the card that shows it (64 x 64). */
export const RISE_MARK = 'M32 4L52 24L52 36L32 16L12 36L12 24ZM12 48L28 32L28 44L12 60ZM36 32L52 48L52 60L36 44Z';

/** The glyph each mode's card draws: the Rise mark for Rise, a Phosphor icon for the rest. */
export const MODE_ICONS = Object.freeze({
  rise: 'rise',
  laststanding: 'flag-checkered',
  chamber: 'target',
  tdm: 'users-three',
  ffa: 'user',
  gungame: 'crosshair-simple',
  killconfirmed: 'trophy',
});

/**
 * A mode's glyph, drawn for the card that shows it.
 * @param {string} id the mode
 * @param {string} [cls]
 * @returns {SVGElement}
 */
export function modeGlyph(id, cls = '') {
  if (MODE_ICONS[id] !== 'rise') return phosphor(MODE_ICONS[id], cls);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `sh-ph${cls ? ` ${cls}` : ''}`);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', RISE_MARK);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}