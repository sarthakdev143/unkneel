// Crosshair settings: the field table, cleaning, and the shareable "BL1-" code.
// Pure data and string work (no DOM, no three.js); the HUD and the Settings tab build on it.

export const CROSSHAIR_STYLES = Object.freeze(['auto', 'dot', 'plus', 'plusdot', 't', 'x', 'circle', 'circledot', 'chevron', 'brackets']);

/** Insertion order is the UI order; the code letters are w g y c p r. */
export const CROSSHAIR_COLORS = Object.freeze({
  white: '#ffffff', green: '#4dff6a', yellow: '#ffe44d', cyan: '#4de8ff', pink: '#ff6ad5', red: '#ff4d4d',
});
const COLOR_NAMES = Object.keys(CROSSHAIR_COLORS);
const COLOR_LETTER = Object.freeze({ white: 'w', green: 'g', yellow: 'y', cyan: 'c', pink: 'p', red: 'r' });
const LETTER_COLOR = Object.freeze(Object.fromEntries(Object.entries(COLOR_LETTER).map(([name, ch]) => [ch, name])));

/** @returns {CrosshairField} */
const style = (key) => ({ key, kind: 'style', def: 'auto' });
/** @returns {CrosshairField} */
const color = (key) => ({ key, kind: 'color', def: 'white' });
/** @returns {CrosshairField} */
const num = (key, def, min, max, step) => ({ key, kind: 'num', def, min, max, step });
/** @returns {CrosshairField} */
const bool = (key, def) => ({ key, kind: 'bool', def });

/**
 * One crosshair setting's definition: kind says which of the fields apply.
 * @typedef {{key: string, kind: 'style'|'color'|'num'|'bool', def: any, min?: number, max?: number, step?: number}} CrosshairField
 */
/** The Settings key order and the code's field order. @type {readonly Readonly<CrosshairField>[]} */
export const CROSSHAIR_FIELDS = Object.freeze([
  style('crosshairStyle'),
  color('crosshairColor'),
  num('crosshairSize', 9, 1, 20, 1),
  num('crosshairThickness', 2, 1, 6, 1),
  num('crosshairGap', 3, 0, 20, 1),
  bool('crosshairOutline', true),
  num('crosshairOutlineOpacity', 0.7, 0, 1, 0.05),
  bool('crosshairDot', false),
  num('crosshairDotSize', 2, 1, 8, 1),
  num('crosshairOpacity', 1, 0.1, 1, 0.05),
  bool('crosshairDynamic', true),
  color('crosshairHitColor'),
].map((f) => Object.freeze(f)));

export const CROSSHAIR_KEYS = Object.freeze(CROSSHAIR_FIELDS.map((f) => f.key));
const FIELD = Object.freeze(Object.fromEntries(CROSSHAIR_FIELDS.map((f) => [f.key, f])));

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const CODE_PREFIX = 'bl1-';
const CODE_MAX_LENGTH = 64;

/** The value at grid step `index` of a num field; the cleaner and the codec share it so values round-trip exactly. */
export function crosshairStepValue(field, index) {
  return Math.round((field.min + index * field.step) * 1e6) / 1e6;
}

function stepIndex(field, value) {
  const steps = Math.round((field.max - field.min) / field.step);
  return Math.min(steps, Math.max(0, Math.round((value - field.min) / field.step)));
}

/** A valid value for `key` from anything; the default when `value` does not fit. Unknown keys give undefined. */
export function cleanCrosshairValue(key, value) {
  const f = FIELD[key];
  if (!f) return undefined;
  switch (f.kind) {
    case 'num': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) return f.def;
      return crosshairStepValue(f, stepIndex(f, n));
    }
    case 'bool':
      return typeof value === 'boolean' ? value : f.def;
    case 'style':
      return CROSSHAIR_STYLES.includes(value) ? value : f.def;
    default: // color
      if (typeof value === 'string') {
        if (Object.prototype.hasOwnProperty.call(CROSSHAIR_COLORS, value)) return value;
        if (HEX_COLOR.test(value)) return value.toLowerCase();
      }
      return f.def;
  }
}

/** Every crosshair field, cleaned, read through `get(key)`; `undefined` gives the default. */
export function readCrosshair(get) {
  const out = {};
  for (const f of CROSSHAIR_FIELDS) out[f.key] = cleanCrosshairValue(f.key, get(f.key));
  return out;
}

/** A colour setting (preset name or '#rrggbb') as '#rrggbb'. */
export function crosshairColorHex(value) {
  const clean = cleanCrosshairValue('crosshairColor', value);
  return CROSSHAIR_COLORS[clean] || clean;
}

/** `'BL1-'` plus one token per field. Values are cleaned first, so any input encodes. */
export function encodeCrosshair(values) {
  let out = 'BL1-';
  for (const f of CROSSHAIR_FIELDS) {
    const v = cleanCrosshairValue(f.key, values ? values[f.key] : undefined);
    if (f.kind === 'style') out += CROSSHAIR_STYLES.indexOf(v).toString(36);
    else if (f.kind === 'color') out += COLOR_LETTER[v] || `x${v.slice(1)}`;
    else if (f.kind === 'num') out += stepIndex(f, v).toString(36);
    else out += v ? '1' : '0';
  }
  return out;
}

/** The values a code stands for, or null for anything that is not a whole, in-range version 1 code. Never throws. */
export function decodeCrosshair(code) {
  if (typeof code !== 'string' || code.length > CODE_MAX_LENGTH) return null;
  const s = code.trim().toLowerCase();
  if (!s.startsWith(CODE_PREFIX)) return null;
  let pos = CODE_PREFIX.length;
  const out = {};
  for (const f of CROSSHAIR_FIELDS) {
    if (pos >= s.length) return null;
    if (f.kind === 'color') {
      if (s[pos] === 'x') {
        const hex = s.slice(pos + 1, pos + 7);
        if (hex.length !== 6 || !HEX_COLOR.test(`#${hex}`)) return null;
        out[f.key] = `#${hex}`;
        pos += 7;
      } else {
        const name = LETTER_COLOR[s[pos]];
        if (!name) return null;
        out[f.key] = name;
        pos += 1;
      }
      continue;
    }
    const ch = s[pos++];
    if (f.kind === 'bool') {
      if (ch !== '0' && ch !== '1') return null;
      out[f.key] = ch === '1';
      continue;
    }
    if (!/^[0-9a-z]$/.test(ch)) return null;
    const idx = parseInt(ch, 36);
    if (f.kind === 'style') {
      if (idx >= CROSSHAIR_STYLES.length) return null;
      out[f.key] = CROSSHAIR_STYLES[idx];
    } else {
      if (idx > Math.round((f.max - f.min) / f.step)) return null;
      out[f.key] = crosshairStepValue(f, idx);
    }
  }
  return pos === s.length ? out : null;
}

// ------------------------------------------------------------------ figure maths ---
// What the HUD and the Settings preview share: which figure a style draws, the CSS vars of the
// `.bl-xhair` component, and the gap, ring and mark geometry (all in CSS px from the aim point).

const fig = (figure, dot) => Object.freeze({ figure, dot });
/** Auto: the figure of the weapon's class (CONTRACT 9.13). */
const AUTO_FIGURE = Object.freeze({
  ar: fig('is-cross', true), lmg: fig('is-heavy', false), br: fig('is-fine', false), sniper: fig('is-fine', false),
  smg: fig('is-tri', true), pistol: fig('is-short', true), revolver: fig('is-short', true), shotgun: fig('is-ring', true),
});
const AUTO_FALLBACK = fig('is-cross', true);
const KNIFE_FIGURE = fig('is-knife', true);
const STYLE_FIGURE = Object.freeze({
  dot: fig('is-dot', true), plus: fig('is-plus', false), plusdot: fig('is-plus', true), t: fig('is-t', false), x: fig('is-x', false),
  circle: fig('is-circle', false), circledot: fig('is-circle', true), chevron: fig('is-chevron', false), brackets: fig('is-brackets', true),
});
const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);

/** The figure class a style draws and whether it carries its own centre dot. The knife is always a dot. Returns shared frozen objects. */
export function crosshairFigure(style, weaponClass, knife) {
  if (knife) return KNIFE_FIGURE;
  if (has(STYLE_FIGURE, style)) return STYLE_FIGURE[style];
  return (has(AUTO_FIGURE, weaponClass) && AUTO_FIGURE[weaponClass]) || AUTO_FALLBACK;
}

/** The inline CSS custom properties of a `.bl-xhair` for these (cleaned) values. */
export function crosshairVars(values) {
  return {
    '--xh-size': String(values.crosshairSize),
    '--xh-thick': String(values.crosshairThickness),
    '--xh-dotsize': String(values.crosshairDotSize),
    '--xh-color': crosshairColorHex(values.crosshairColor),
    '--xh-ink': values.crosshairOutline ? `rgba(6, 8, 10, ${values.crosshairOutlineOpacity})` : 'transparent',
    '--xh-alpha': String(values.crosshairOpacity),
  };
}

/** The gap in px at HUD scale `k`: the base gap, opened by the projected spread when dynamic. */
export function crosshairGap(values, spreadPx, k) {
  const base = values.crosshairGap * k;
  return values.crosshairDynamic ? Math.max(base, spreadPx) : base;
}

/** The ring's radius in px (0 for a figure without a ring). */
export function crosshairRingRadius(figure, gapPx, values, k) {
  if (figure === 'is-ring') return values.crosshairDynamic ? gapPx : gapPx + values.crosshairSize * k;
  if (figure === 'is-circle') return gapPx + values.crosshairSize * k;
  return 0;
}

const px2 = (n) => String(Math.round(n * 100) / 100 || 0);

/** The SVG path (CSS px from the aim point, y down) of the chevron and the brackets; '' for any other figure. */
export function crosshairMarkPath(figure, gapPx, values, k) {
  const s = values.crosshairSize * k;
  if (figure === 'is-chevron') {
    const c = Math.SQRT1_2;
    return `M${px2(-s * c)} ${px2(gapPx + s * c)}L0 ${px2(gapPx)}L${px2(s * c)} ${px2(gapPx + s * c)}`;
  }
  if (figure === 'is-brackets') {
    const r = gapPx + s;
    const x = r * Math.cos((50 * Math.PI) / 180);
    const y = r * Math.sin((50 * Math.PI) / 180);
    const R = px2(r);
    return `M${px2(x)} ${px2(-y)}A${R} ${R} 0 0 1 ${px2(x)} ${px2(y)}M${px2(-x)} ${px2(y)}A${R} ${R} 0 0 1 ${px2(-x)} ${px2(-y)}`;
  }
  return '';
}
