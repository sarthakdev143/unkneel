// The mode Home plays (CONTRACT 9.12): the store is in `core` (core/homeMode.js - the boot path and the
// CrazyGames chunk read it too, so a Quick Play and a private room play the mode the player chose).
// This is the shell's half of it: the Rise mark and the glyph each mode's card draws, because two places
// draw them.

import { phosphor } from './phosphor.js';

export { HOME_MODES, DEFAULT_HOME_MODE, readHomeMode, writeHomeMode, onHomeMode } from '../../core/homeMode.js';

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
