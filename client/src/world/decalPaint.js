// The decal atlas's painting (CONTRACT 9.7), shared by the page (decalAtlas.js) and its paint worker
// (decalWorker.js): one cell is painted by the same code on either side, so the atlas is the same
// wherever it was painted. No three.js and no DOM: a 2D context is handed in.

import { createRng } from './util.js';
import { DECAL_ART, paintPoster } from './decalArt.js';

/** Clear texels round every cell, so filtering never reads a neighbour. */
export const PAD = 3;
/** The lettering face's family (Barlow Condensed 700, ui/fonts.css). */
export const FONT_FAMILY_NAME = 'Barlow Condensed';
/** The lettering face, with narrow system faces after it. */
export const FONT = '"Barlow Condensed", "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
/**
 * Stencil bridges: where along its width a glyph with a closed counter is cut
 * (round letters down the middle, letters with a stem just beside the stem).
 */
const BRIDGES = { O: 0.5, Q: 0.5, 0: 0.5, D: 0.36, B: 0.36, P: 0.36, R: 0.36 };

/**
 * Stencilled or painted lettering, drawn white.
 * @param {'stencil'|'plain'|'spray'} style
 */
export function paintText(g, w, h, rng, text, style) {
  const px = h * 0.74;
  g.font = `${style === 'spray' ? 'italic ' : ''}700 ${px}px ${FONT}`;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  const spacing = style === 'spray' ? 0 : px * 0.05;
  if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  const width = g.measureText(text).width;
  const sx = Math.min(1, (w - PAD * 2) / Math.max(1, width));
  const x0 = (w - width * sx) / 2;
  const base = h * 0.5 + px * 0.36;
  g.save();
  g.translate(x0, 0);
  g.scale(sx, 1);
  g.fillStyle = '#fff';
  if (style !== 'plain') {
    // Overspray round the stencil.
    g.save();
    g.filter = 'blur(2px)';
    g.globalAlpha = 0.3;
    g.fillText(text, 0, base);
    g.restore();
  }
  g.fillText(text, 0, base);
  if (style === 'stencil') {
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < text.length; i++) {
      const at = BRIDGES[text[i]];
      if (!at) continue;
      const a = g.measureText(text.slice(0, i)).width;
      const b = g.measureText(text.slice(0, i + 1)).width - spacing;
      g.fillRect(a + (b - a) * at - px * 0.028, base - px * 0.82, px * 0.056, px * 0.95);
    }
  }
  g.restore();
  // Thin, uneven coverage.
  g.save();
  g.globalCompositeOperation = 'destination-out';
  const specks = Math.round((w * h * (style === 'plain' ? 0.05 : 0.14)) / 30);
  for (let i = 0; i < specks; i++) {
    g.globalAlpha = 0.25 + rng() * 0.6;
    const r = 0.5 + rng() * rng() * 2.6;
    g.beginPath();
    g.arc(rng() * w, rng() * h, r, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

function paintWhite(g, w, h) {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
}

/**
 * The painter of a cell from its description, a plain object that crosses to the worker:
 * `{k: 'art', kind}` (decalArt.js), `{k: 'text', text, style}`, `{k: 'poster', text}`, `{k: 'white'}`.
 * @returns {((g: any, w: number, h: number, rng: any) => void)|null}
 */
export function painterOf(desc) {
  if (!desc) return null;
  if (desc.k === 'art') return DECAL_ART[desc.kind]?.paint || null;
  if (desc.k === 'text') return (g, w, h, rng) => paintText(g, w, h, rng, desc.text, desc.style);
  if (desc.k === 'poster') return (g, w, h, rng) => paintPoster(g, w, h, rng, desc.text, FONT);
  if (desc.k === 'white') return paintWhite;
  return null;
}

/** Paint cell `c` with `paint` at (PAD, PAD) of the cleared scratch canvas. */
export function paintCell(g, c, paint) {
  g.clearRect(0, 0, c.pw + PAD * 2, c.ph + PAD * 2);
  g.save();
  g.beginPath();
  g.rect(PAD, PAD, c.pw, c.ph);
  g.clip();
  g.translate(PAD, PAD);
  g.scale(c.pw / c.w, c.ph / c.h);
  try {
    paint(g, c.w, c.h, createRng(c.seed));
  } finally {
    g.restore();
  }
}

/**
 * Copy the painted cell (with its padding) into the atlas's pixels (`size` square, RGBA); its
 * transparent texels take the cell's mean colour.
 */
export function harvest(g, c, data, size) {
  const x0 = c.x - PAD;
  const y0 = c.y - PAD;
  const w = c.pw + PAD * 2;
  const h = c.ph + PAD * 2;
  const d = g.getImageData(0, 0, w, h).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  let n = 0;
  for (let o = 0; o < d.length; o += 4) {
    if (d[o + 3] > 40) {
      r += d[o];
      gg += d[o + 1];
      b += d[o + 2];
      n++;
    }
  }
  if (n > 0) {
    r = Math.round(r / n);
    gg = Math.round(gg / n);
    b = Math.round(b / n);
    for (let o = 0; o < d.length; o += 4) {
      if (d[o + 3] < 6) {
        d[o] = r;
        d[o + 1] = gg;
        d[o + 2] = b;
      }
    }
  }
  for (let y = 0; y < h; y++) data.set(d.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * size + x0) * 4);
}

/**
 * Every cell (packed: x, y, pw, ph; its description in `desc`) painted on `g` (a scratch canvas as
 * large as the largest cell with its padding) and copied into a new `size` square RGBA buffer, in order.
 * @returns {Uint8Array}
 */
export function paintAtlas(g, cells, size) {
  const data = new Uint8Array(size * size * 4);
  // The scratch canvas's first draw, as the page's sliced path makes it.
  g.clearRect(0, 0, 4, 4);
  for (const c of cells) {
    const paint = painterOf(c.desc);
    if (!paint) throw new Error(`no painter for ${c.key}`);
    paintCell(g, c, paint);
    harvest(g, c, data, size);
  }
  return data;
}
