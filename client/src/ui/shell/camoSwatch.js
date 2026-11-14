// Camo swatches: a small SVG picture of a camo's own pattern kind in its own palette (woodland
// blotches, digital pixels, tiger strokes, splinter shards, a metal sheen with veins), so the camo
// row, the unlock tiles and the next-unlock chip preview the gun rather than a flat colour. It goes
// into the --sh-swatch-pattern layer of .sh-camo / .sh-swatch (progress.css), over the camo's mean
// colour (--sh-swatch) and under the shared sheen; a locked swatch's dimming and lock badge are the
// element's own and apply unchanged. Pure: no DOM beyond style.setProperty.

import { camoSpec } from '../../../../shared/progression.js';

const S = 40;
const hex = (c) => `#${(c >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
const f1 = (v) => Math.round(v * 10) / 10;

/** A small seeded generator (mulberry32), from the camo id: the same picture every time. */
function rngOf(id) {
  let a = 2166136261;
  for (let i = 0; i < id.length; i++) a = Math.imul(a ^ id.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An organic blotch: a smooth closed curve through `n` points around (x, y). */
function blotch(rnd, x, y, r, color) {
  const n = 7;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.5;
    const k = r * (0.6 + rnd() * 0.65);
    pts.push([x + Math.cos(a) * k * 1.25, y + Math.sin(a) * k * 0.85]);
  }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  let d = `M${f1(m0[0])} ${f1(m0[1])}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % n]);
    d += `Q${f1(p[0])} ${f1(p[1])} ${f1(m[0])} ${f1(m[1])}`;
  }
  return `<path d="${d}Z" fill="${color}"/>`;
}

function woodland(rnd, c) {
  let out = '';
  const layer = (count, rMin, rMax, color) => {
    for (let i = 0; i < count; i++) out += blotch(rnd, rnd() * S, rnd() * S, rMin + rnd() * (rMax - rMin), color);
  };
  layer(5, 6, 10, c[1]);
  layer(5, 5, 8, c[2]);
  layer(5, 2.2, 4, c[3]);
  return out;
}

/** Square pixels, 4 to a side unit, in clusters: a cell takes a layer when it falls in one of its blobs. */
function digital(rnd, c) {
  const blobs = [1, 2, 3].map((layer) => Array.from({ length: layer === 3 ? 4 : 4 }, () => [rnd() * S, rnd() * S, (layer === 3 ? 3.5 : 6) + rnd() * 4]));
  let out = '';
  for (let y = 0; y < S; y += 4) {
    for (let x = 0; x < S; x += 4) {
      let pick = 0;
      for (let layer = 0; layer < 3; layer++) {
        const jitter = rnd() * 3;
        if (blobs[layer].some(([bx, by, r]) => Math.hypot(x + 2 - bx, y + 2 - by) < r + jitter - 1.5)) pick = layer + 1;
      }
      if (pick) out += `<rect x="${x}" y="${y}" width="4" height="4" fill="${c[pick]}"/>`;
    }
  }
  return out;
}

/** Long tapered strokes (lenses), nearly level, over a few broad patches. */
function tiger(rnd, c) {
  let out = '';
  for (let i = 0; i < 3; i++) out += blotch(rnd, rnd() * S, rnd() * S, 8 + rnd() * 4, c[1]);
  const stroke = (color, thick) => {
    const y = rnd() * S;
    const x0 = -6 + rnd() * 24;
    const len = 16 + rnd() * 18;
    const tilt = (rnd() - 0.5) * 6;
    const h = thick * (0.7 + rnd() * 0.6);
    const x1 = x0 + len;
    const xm = x0 + len * (0.35 + rnd() * 0.3);
    out += `<path d="M${f1(x0)} ${f1(y)}Q${f1(xm)} ${f1(y + tilt / 2 - h)} ${f1(x1)} ${f1(y + tilt)}Q${f1(xm)} ${f1(y + tilt / 2 + h)} ${f1(x0)} ${f1(y)}Z" fill="${color}"/>`;
  };
  for (let i = 0; i < 6; i++) stroke(c[2], 2.6);
  for (let i = 0; i < 3; i++) stroke(c[3], 1.8);
  return out;
}

/** Angular shards: triangles and quads at three sizes. */
function splinter(rnd, c) {
  let out = '';
  const shard = (r, color) => {
    const x = rnd() * S;
    const y = rnd() * S;
    const n = rnd() < 0.5 ? 3 : 4;
    const a0 = rnd() * Math.PI * 2;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.9;
      const k = r * (0.45 + rnd() * 0.8);
      pts.push(`${f1(x + Math.cos(a) * k)},${f1(y + Math.sin(a) * k)}`);
    }
    out += `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
  };
  for (let i = 0; i < 5; i++) shard(11, c[1]);
  for (let i = 0; i < 5; i++) shard(8, c[2]);
  for (let i = 0; i < 5; i++) shard(5, c[3]);
  return out;
}

/** A diagonal sheen of the first two colours, crossed by kinked veins of the third. */
function metal(rnd, c, id) {
  let out = `<defs><linearGradient id="g-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c[1]}"/><stop offset="0.45" stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient></defs>`;
  out += `<rect width="${S}" height="${S}" fill="url(#g-${id})"/>`;
  for (let i = 0; i < 3; i++) {
    let x = rnd() * S;
    let y = rnd() * 8;
    const pts = [`${f1(x)},${f1(y)}`];
    for (let k = 0; k < 6; k++) {
      x += (rnd() - 0.5) * 14;
      y += 4 + rnd() * 6;
      pts.push(`${f1(x)},${f1(y)}`);
    }
    out += `<polyline points="${pts.join(' ')}" fill="none" stroke="${c[2]}" stroke-width="${f1(0.8 + rnd() * 0.7)}" stroke-linejoin="round"/>`;
  }
  return out;
}

const DRAW = { woodland, digital, tiger, splinter, metal };

/**
 * The swatch picture of a camo Unlock (one with a pattern): an SVG on a 40 x 40 box that fills
 * whatever box it is drawn into.
 * @param {{id: string, pattern: string, palette: ReadonlyArray<number>}} camo
 * @returns {string}
 */
export function camoSwatchSvg(camo) {
  const pal = camo.palette;
  const c = [0, 1, 2, 3].map((i) => hex(pal[Math.min(i, pal.length - 1)]));
  const draw = DRAW[camo.pattern] || woodland;
  const body = draw(rngOf(camo.id), c, camo.id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" preserveAspectRatio="xMidYMid slice" data-pattern="${camo.pattern}"><rect width="${S}" height="${S}" fill="${c[0]}"/>${body}</svg>`;
}

/** @type {Map<string, {base: string, pattern: string}>} */
const styles = new Map();

/**
 * The swatch of a camo id as CSS values: `base` (its mean colour) and `pattern` (the picture as a
 * url()); null for stock, an unknown id or another kind of unlock.
 * @param {string|null|undefined} id
 */
export function camoSwatchStyle(id) {
  const camo = camoSpec(id);
  if (!camo) return null;
  let s = styles.get(camo.id);
  if (!s) {
    s = { base: hex(camo.tint), pattern: `url("data:image/svg+xml,${encodeURIComponent(camoSwatchSvg(camo))}")` };
    styles.set(camo.id, s);
  }
  return s;
}

/**
 * Put a camo's swatch on a .sh-camo / .sh-swatch element (stock: clears it; its --stock class draws it).
 * @param {{style: {setProperty: Function, removeProperty: Function}}} el @param {string|null|undefined} id
 */
export function paintCamoSwatch(el, id) {
  const s = camoSwatchStyle(id);
  if (!s) {
    el.style.removeProperty('--sh-swatch');
    el.style.removeProperty('--sh-swatch-pattern');
    return;
  }
  el.style.setProperty('--sh-swatch', s.base);
  el.style.setProperty('--sh-swatch-pattern', s.pattern);
}
