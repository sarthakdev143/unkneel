// HUD plumbing: DOM helpers whose writes only happen when a value changes,
// string caches (so the steady state allocates nothing) and persistent
// Web Animations that restart without forcing a layout.

export const SVG_NS = 'http://www.w3.org/2000/svg';

const REDUCED_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The key label a HUD hint shows for `action`: the player's own binding, '' when the action has no
 * key (no key cap then: `.hud-key.is-unbound`), and `fallback` only where there are no bindings to
 * ask (previews and mocks without ctx.input.keyFor).
 * @param {any} ctx @param {string} action @param {string} fallback
 * @returns {string}
 */
export function boundKey(ctx, action, fallback) {
  const input = ctx?.input;
  return typeof input?.keyFor === 'function' ? input.keyFor(action) : fallback;
}

/**
 * @param {string} tag @param {string} [className] @param {Element|null} [parent] @param {string} [text]
 * @returns {HTMLElement}
 */
export function h(tag, className, parent, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  if (parent) parent.append(node);
  return node;
}

/** @returns {SVGElement} */
export function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const key in attrs) node.setAttribute(key, attrs[key]);
  if (parent) parent.append(node);
  return node;
}

/**
 * A text node appended to `parent`; the returned setter writes only on change.
 * @returns {(value: string) => void}
 */
export function textCell(parent, initial = '') {
  const node = document.createTextNode(initial);
  parent.append(node);
  let last = initial;
  return (value) => {
    if (value !== last) {
      last = value;
      node.data = value;
    }
  };
}

const INT_STR = [];
/** String(n) for a small non-negative integer, without allocating after the first call. */
export function intStr(n) {
  if (!(n >= 0 && n < 10000)) return String(Math.round(n) || 0);
  const i = n | 0;
  let s = INT_STR[i];
  if (s === undefined) s = INT_STR[i] = String(i);
  return s;
}

/**
 * An integer text node: compares numbers, writes a cached string.
 * @returns {(value: number) => boolean} true when the shown number changed
 */
export function intCell(parent, initial = -1) {
  const node = document.createTextNode(initial < 0 ? '' : intStr(initial));
  parent.append(node);
  let last = initial;
  return (value) => {
    const v = value | 0;
    if (v === last) return false;
    last = v;
    node.data = v < 0 ? '' : intStr(v);
    return true;
  };
}

/**
 * A cached class toggle.
 * @returns {(on: boolean) => boolean} true when the state changed
 */
export function flag(node, className, initial = false) {
  let last = !!initial;
  if (last) node.classList.add(className);
  return (on) => {
    const next = !!on;
    if (next === last) return false;
    last = next;
    node.classList.toggle(className, next);
    return true;
  };
}

/** One of a set of exclusive classes on a node (`''` = none). */
export function variant(node) {
  let last = '';
  return (className) => {
    if (className === last) return false;
    if (last) node.classList.remove(last);
    if (className) node.classList.add(className);
    last = className;
    return true;
  };
}

/** A string table filled on demand: the same key always returns the same string. */
export function strCache(make) {
  const map = new Map();
  return (key) => {
    let s = map.get(key);
    if (s === undefined) {
      s = make(key);
      map.set(key, s);
    }
    return s;
  };
}

/** Shared tables, keyed by a quantised integer. */
export const translateX = strCache((q) => `translate3d(${q / 4}px,0,0)`);
export const translateY = strCache((q) => `translate3d(0,${q / 4}px,0)`);
export const scaleX = strCache((q) => `scaleX(${q / 1000})`);
export const rotateDeg = strCache((q) => `rotate(${q / 2}deg)`);
export const opacityStr = strCache((q) => String(q / 100));

/** A cached inline style property. @returns {(value: string) => void} */
export function styleCell(node, prop) {
  let last = '';
  return (value) => {
    if (value !== last) {
      last = value;
      node.style[prop] = value;
    }
  };
}

/** Opacity quantised to 1%: at most a hundred distinct writes for any fade. */
export function opacityCell(node, initial = 1) {
  let last = Math.round(initial * 100);
  return (value) => {
    const q = value <= 0 ? 0 : value >= 1 ? 100 : Math.round(value * 100);
    if (q === last) return false;
    last = q;
    node.style.opacity = opacityStr(q);
    return true;
  };
}

/** `transform: scaleX(v)` quantised to 0.1%. */
export function scaleCell(node) {
  let last = -1;
  return (value) => {
    const q = value <= 0 ? 0 : value >= 1 ? 1000 : Math.round(value * 1000);
    if (q === last) return false;
    last = q;
    node.style.transform = scaleX(q);
    return true;
  };
}

/**
 * A persistent animation on `node` that can be restarted any number of times
 * without touching layout or allocating (the keyframe effect is built once).
 * The element's resting style is whatever CSS says; the animation only
 * applies while it runs (fill none), so a finished pulse leaves no residue.
 * @param {Element} node
 * @param {Keyframe[]} keyframes
 * @param {KeyframeAnimationOptions & {duration: number}} options
 */
export function pulse(node, keyframes, options) {
  if (typeof node.animate !== 'function') return { play() {}, stop() {}, running: () => false };
  let frames = keyframes;
  if (REDUCED_MOTION) frames = keyframes.map(({ transform, ...rest }) => rest);
  const anim = node.animate(frames, { fill: 'none', easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', ...options });
  anim.cancel();
  return {
    play() {
      anim.cancel();
      anim.play();
    },
    stop() {
      anim.cancel();
    },
    running: () => anim.playState === 'running',
  };
}

/** m:ss for a millisecond count (rounded up to whole seconds). */
const CLOCK = strCache((s) => `${Math.floor(s / 60)}:${s % 60 < 10 ? '0' : ''}${s % 60}`);
export function clockStr(ms) {
  const s = ms <= 0 ? 0 : Math.ceil(ms / 1000);
  return CLOCK(s > 5999 ? 5999 : s);
}

/** Three digit bearing, 000..359. */
export const bearingStr = strCache((d) => (d < 10 ? `00${d}` : d < 100 ? `0${d}` : String(d)));

/** Upper-case a player-supplied name once (names are short; callers cache the result per row). */
export function upper(text) {
  return String(text || '').toUpperCase();
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smooth(a, b, v) {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/**
 * A CSS custom property as the element sees it (a design token or one of the HUD's own), for the
 * canvases that bake text and colour once: the fallback where there is no style engine (tests) or
 * the property is unset. Never per frame: it asks for the computed style.
 * @param {Element|null} el @param {string} name @param {string} fallback
 */
export function cssVar(el, name, fallback) {
  try {
    const value = el && typeof getComputedStyle === 'function' ? getComputedStyle(el).getPropertyValue(name).trim() : '';
    return value || fallback;
  } catch {
    return fallback;
  }
}
