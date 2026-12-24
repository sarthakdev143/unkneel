// The Settings panel's two small drawings (panelSettings.js): a crosshair style's tile figure and
// the reset mark on a row away from its default. Neither reads the panel's state: they are built
// from a style id alone, so the panel only delegates to them where a row is built.

import { h } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * A small drawing of a crosshair style for its tile (after the figures of shared/crosshair.js), as an
 * image: ten inline SVGs of five shapes each cost the first open of Crosshair their style, layout and
 * path work on the click; one background image each is decoded off the main thread.
 */
const ICON_INK = '#eceae6'; // --bl-color-text (CONTRACT 10.2): an image cannot read currentColor
const iconCache = new Map();
export function styleIconSvg(style) {
  const t = 1.5;
  const g = 2;
  const s = 5.5;
  const out = [];
  const rect = (x, y, w, hh, extra = '') => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${ICON_INK}"${extra}/>`);
  const arm = (dir) => {
    if (dir === 'u') rect(-t / 2, -g - s, t, s);
    if (dir === 'd') rect(-t / 2, g, t, s);
    if (dir === 'l') rect(-g - s, -t / 2, s, t);
    if (dir === 'r') rect(g, -t / 2, s, t);
  };
  const line = (d) => out.push(`<path d="${d}" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/>`);
  if (style === 'plus' || style === 'plusdot') ['u', 'd', 'l', 'r'].forEach(arm);
  if (style === 't') ['d', 'l', 'r'].forEach(arm);
  if (style === 'x') for (const a of [45, 135, 225, 315]) rect(g, -t / 2, s, t, ` transform="rotate(${a})"`);
  if (style === 'circle' || style === 'circledot') out.push(`<circle r="5.5" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/>`);
  if (style === 'chevron') line('M-5 4 0 -1 5 4');
  if (style === 'brackets') line('M-3 -6H-6V6H-3M3 -6H6V6H3');
  if (style === 'dot' || style === 'plusdot' || style === 'circledot' || style === 'brackets') out.push(`<circle r="1.3" fill="${ICON_INK}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24">${out.join('')}</svg>`;
}
export function styleIcon(style) {
  if (!iconCache.has(style)) iconCache.set(style, `url("data:image/svg+xml,${encodeURIComponent(styleIconSvg(style))}")`);
  const el = h('i.sh-gentle__ico', { 'aria-hidden': 'true' });
  el.style.backgroundImage = iconCache.get(style);
  return el;
}

/** The reset mark: a hairline turn-back arrow. */
export function resetIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.6h2.6');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.3');
  svg.append(p);
  return svg;
}
