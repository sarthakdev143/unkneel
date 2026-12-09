// The mode Home plays (CONTRACT 9.12): the store is in `core` (core/homeMode.js - the boot path and the
// CrazyGames chunk read it too, so a Quick Play and a private room play the mode the player chose).
// This is the shell's half of it: the Rise mark and the glyph each mode's card draws, because two places
// draw them.

import { phosphor } from './phosphor.js';

export { HOME_MODES, DEFAULT_HOME_MODE, readHomeMode, writeHomeMode, onHomeMode } from '../../core/homeMode.js';

/** The Rise mark (brand/logo-mark.svg), drawn in the ink of the card that shows it (64 x 64). */
export const RISE_MARK = 'M32 4L52 24L52 36L32 16L12 36L12 24ZM12 48L28 32L28 44L12 60ZM36 32L52 48L52 60L36 44Z';

/** The bomb mark (Demolition): the body, the fuse and the spark, in the ink of the card that shows it. */
export const BOMB_MARK = 'M26 20a19 19 0 1 0 0 38a19 19 0 0 0 0-38Zm4 19a5 5 0 1 1-10 0a5 5 0 0 1 10 0ZM40 22c6-3 7-9 11-11l4 4c-4 2-5 8-11 11Z';
/** The hold mark (Stronghold): a flag on its pole, and the ground it stands on. */
export const HOLD_MARK = 'M12 8h5v44h-5zM17 10l28 8l-28 10zM6 52h52v5H6z';

/** The glyph each mode's card draws: a Phosphor icon, or one of the two marks above. */
export const MODE_ICONS = Object.freeze({
  tdm: 'users-three',
  ffa: 'crosshair-simple',
  bomb: 'bomb',
  sitehold: 'hold',
});

/**
 * A mode's glyph, drawn for the card that shows it.
 * @param {string} id the mode
 * @param {string} [cls]
 * @returns {SVGElement}
 */
export function modeGlyph(id, cls = '') {
  const mark = id === 'bomb' ? BOMB_MARK : id === 'sitehold' ? HOLD_MARK : '';
  if (!mark) return phosphor(MODE_ICONS[id], cls);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `sh-ph${cls ? ` ${cls}` : ''}`);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', mark);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}
