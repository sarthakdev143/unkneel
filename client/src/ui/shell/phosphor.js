// The Arsenal Board's UI glyphs (CONTRACT 9.12) from an established open icon family: Phosphor Icons
// (https://phosphoricons.com, @phosphor-icons/core 2.1.1), one weight throughout (bold), MIT licence
// in client/public/licenses/phosphor.txt (shipped as /licenses/phosphor.txt). Only the five glyphs the board uses are bundled, as their path data, on
// Phosphor's 256 grid; filled in the text colour. The pictures of the gear are engine-baked renders
// (client/public/art/arsenal), never icons.

const SVG_NS = 'http://www.w3.org/2000/svg';

export const PHOSPHOR = Object.freeze({
  'caret-left': 'M168.49,199.51a12,12,0,0,1-17,17l-80-80a12,12,0,0,1,0-17l80-80a12,12,0,0,1,17,17L97,128Z',
  'caret-down': 'M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z',
  'lock-simple': 'M208,76H180V56A52,52,0,0,0,76,56V76H48A20,20,0,0,0,28,96V208a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V96A20,20,0,0,0,208,76ZM100,56a28,28,0,0,1,56,0V76H100ZM204,204H52V100H204Z',
  check: 'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z',
  user: 'M234.38,210a123.36,123.36,0,0,0-60.78-53.23,76,76,0,1,0-91.2,0A123.36,123.36,0,0,0,21.62,210a12,12,0,1,0,20.77,12c18.12-31.32,50.12-50,85.61-50s67.49,18.69,85.61,50a12,12,0,0,0,20.77-12ZM76,96a52,52,0,1,1,52,52A52.06,52.06,0,0,1,76,96Z',
});

/**
 * @param {keyof typeof PHOSPHOR} name
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function phosphor(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `sh-ph${cls ? ` ${cls}` : ''}`);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', PHOSPHOR[name] || '');
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}
