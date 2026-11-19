// Small DOM toolkit for the shell: an element builder, inline SVG icons and
// the helpers every screen needs (text that only writes on change, focus
// queries). Vanilla DOM, no framework (CONTRACT 10.4).

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * @param {string} tag `div`, or `div.class-a.class-b`
 * @param {Record<string, any>|null} [props] `on*` = listener, `text`, `class`, `data` (object), anything else = property / attribute
 * @param {Array<Node|string|null|false|undefined>} [children]
 * @returns {any} the element
 */
export function h(tag, props, children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props) {
    for (const key of Object.keys(props)) {
      const value = props[key];
      if (value === undefined || value === null) continue;
      if (key.startsWith('aria-') || key === 'role' || key === 'for' || key === 'tabindex') el.setAttribute(key, String(value));
      else if (key.startsWith('on')) {
        if (typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'text') el.textContent = String(value);
      else if (key === 'class') {
        if (value) el.className = `${el.className} ${value}`.trim();
      } else if (key === 'data') for (const k of Object.keys(value)) el.dataset[k] = String(value[k]);
      else if (key in el) el[key] = value;
      else if (value !== false) el.setAttribute(key, String(value));
    }
  }
  if (children) for (const child of children) if (child || child === 0) el.append(child);
  return el;
}

/** Writes textContent only when it changed (screens call this every frame). */
export function setText(el, text) {
  const value = String(text);
  if (el.__text !== value) {
    el.__text = value;
    el.textContent = value;
  }
}

/** Toggles a class only when needed; returns the new state. */
export function setClass(el, name, on) {
  const want = !!on;
  if (el.classList.contains(name) !== want) el.classList.toggle(name, want);
  return want;
}

/** 16 x 16 line icons: square caps, 1.5 stroke, drawn on the pixel grid. */
const ICONS = {
  arrow: 'M2.5 8h10M9 4.5 12.5 8 9 11.5',
  chevron: 'M6 3.5 10.5 8 6 12.5',
  chevronLeft: 'M10 3.5 5.5 8 10 12.5',
  edit: 'M10.5 2.5l3 3-8 8h-3v-3zM8.5 4.5l3 3',
  back: 'M13.5 8h-10M7 4.5 3.5 8 7 11.5',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5 6.5 12 13 4.5',
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  copy: 'M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8z',
  link: 'M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8',
  lock: 'M4.5 7.5v-2a3.5 3.5 0 0 1 7 0v2M3.5 7.5h9v6h-9z',
  host: 'M3 12.5h10M3.5 10.5l-1-5.5 3.2 2.3L8 3.5l2.3 3.8 3.2-2.3-1 5.5z',
  bot: 'M5 5.5h6v6H5zM7 1.5v2M9 1.5v2M7 13.5v2M9 13.5v2M1.5 7.5h2M1.5 9.5h2M12.5 7.5h2M12.5 9.5h2',
  robot: 'M3 5.5h10v8H3zM8 5.5V2.5M6 9h.5M9.5 9h.5',
  user: 'M8 8.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM2.5 14c.6-2.6 2.8-4 5.5-4s4.9 1.4 5.5 4',
  swap: 'M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13',
  warn: 'M8 2 14.5 13.5h-13zM8 6.5v3.5M8 11.7v.3',
  signal: 'M2.5 13.5v-2M6 13.5v-4.5M9.5 13.5v-7.5M13 13.5v-11',
  gear: 'M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4',
  exit: 'M9.5 2.5h-7v11h7M6.5 8h8M11.5 5l3 3-3 3',
  send: 'M2.5 8h9M8 4.5 11.5 8 8 11.5M13.5 3v10',
  mouse: 'M4.5 6a3.5 3.5 0 0 1 7 0v4a3.5 3.5 0 0 1-7 0zM8 2.5v4',
  keyboard: 'M1.5 4h13v8h-13zM4 6.8h.5M6.5 6.8h.5M9 6.8h.5M11.5 6.8h.5M4.5 9.5h7',
  reload: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5',
  unlink: 'M6.5 4.5 7.7 3.3a2.6 2.6 0 0 1 3.7 3.7L10.2 8.2M9.5 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.8 7.8M2.5 2.5l11 11',
  // progression (accounts)
  flame: 'M8 14.5c-2.8 0-4.6-1.9-4.6-4.4 0-2.7 2.1-4 2.8-6.6 1.5 1 2.3 2.4 2.4 3.7.7-.6 1.1-1.5 1.2-2.5 1.6 1.4 2.8 3.3 2.8 5.4 0 2.5-1.8 4.4-4.6 4.4z',
  gift: 'M2.5 6h11v3h-11zM3.5 9v4.5h9V9M8 6v7.5M8 6C6.8 3.3 3.8 3.1 3.8 4.7 3.8 5.8 6 6 8 6zM8 6c1.2-2.7 4.2-2.9 4.2-1.3C12.2 5.8 10 6 8 6z',
  coffee: 'M3 6.5h8v4a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM11 7.5h1a1.8 1.8 0 0 1 0 3.6h-1.2M5.5 2v2.5M8 2v2.5',
  play: 'M5 3v10l8-5z',
  share: 'M11.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4.5 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM11.5 14.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.3 7l3.4-2M6.3 9l3.4 2',
  grid: 'M2.5 2.5h4.5V7H2.5zM9 2.5h4.5V7H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  star: 'M8 2l1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.4l-3.7 2.1.8-4.2L2 6.4l4.2-.5z',
};

/**
 * @param {keyof typeof ICONS} name
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `sh-icon${cls ? ` ${cls}` : ''}`);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name] || '');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.5');
  path.setAttribute('stroke-linecap', 'square');
  path.setAttribute('stroke-linejoin', 'miter');
  svg.append(path);
  return svg;
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Visible, enabled, tabbable elements inside `root`, in DOM order. */
export function focusables(root) {
  const out = [];
  for (const el of root.querySelectorAll(FOCUSABLE)) {
    if (el.getAttribute('tabindex') === '-1') continue;
    if (el.offsetParent === null && el.getClientRects().length === 0) continue;
    out.push(el);
  }
  return out;
}

/** Focuses without scrolling; never throws on detached nodes. */
export function focusEl(el) {
  try {
    el?.focus?.({ preventScroll: true });
  } catch {
    // A detached or hidden element cannot take focus; nothing to do.
  }
}

/** Two digits, for index labels and clocks. */
export const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
