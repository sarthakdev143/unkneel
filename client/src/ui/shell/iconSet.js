// The icon set (CONTRACT 9.12): one module, one grid, one stroke. Every icon on Home's tiles, the
// gear, the profile chip and the panels they open is drawn from here, on a 24 x 24 grid with a
// 1.75 stroke, square caps and mitred joins. The set is a slot: a designer's icons replace the path
// data below (same names), and nothing else changes.

const SVG_NS = 'http://www.w3.org/2000/svg';

/** name -> path data on the 24 x 24 grid (stroked, never filled). */
export const ICON_SET = Object.freeze({
  /** Loadout: a reticle. */
  loadout: 'M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5M12 11.2v1.6',
  /** Challenges: a pennant on its pole. */
  challenges: 'M5.5 22V2.5M5.5 3.5h13l-3 4.5 3 4.5h-13',
  /** Private room: a door ajar. */
  room: 'M5.5 21.5V2.5h11v19M2.5 21.5h17M16.5 4.5l3.5 1.5v15.5M13 12h.5',
  /** Training: a target. */
  training: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 11.5v1',
  /** Settings: a gear. */
  settings: 'M10 4.9L10.3 2.1L13.7 2.1L14 4.9L15.6 5.6L17.8 3.8L20.2 6.2L18.4 8.4L19.1 10L21.9 10.3L21.9 13.7L19.1 14L18.4 15.6L20.2 17.8L17.8 20.2L15.6 18.4L14 19.1L13.7 21.9L10.3 21.9L10 19.1L8.4 18.4L6.2 20.2L3.8 17.8L5.6 15.6L4.9 14L2.1 13.7L2.1 10.3L4.9 10L5.6 8.4L3.8 6.2L6.2 3.8L8.4 5.6zM12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z',
  /** Profile: head and shoulders. */
  profile: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM3.5 21.5c.9-4 4.2-6.5 8.5-6.5s7.6 2.5 8.5 6.5',
  lock: 'M7 10.5V7.5a5 5 0 0 1 10 0v3M5 10.5h14v10.5H5zM12 14.5v3',
  close: 'M5 5l14 14M19 5 5 19',
  check: 'M4.5 12.5 9.5 17.5 19.5 6.5',
  chevron: 'M9 4.5 16.5 12 9 19.5',
  link: 'M10 14l4-4M10.5 6.5l1.8-1.8a4 4 0 0 1 5.7 5.7l-1.8 1.8M13.5 17.5l-1.8 1.8a4 4 0 0 1-5.7-5.7l1.8-1.8',
  plus: 'M12 4v16M4 12h16',
});

/**
 * @param {keyof typeof ICON_SET} name
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function uiIcon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `sh-ui-icon${cls ? ` ${cls}` : ''}`);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICON_SET[name] || '');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'square');
  path.setAttribute('stroke-linejoin', 'miter');
  svg.append(path);
  return svg;
}
