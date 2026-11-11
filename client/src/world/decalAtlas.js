// One texture for every static decal, prop marking and piece of lettering of a
// map. Cells are requested first (so their sizes are known), packed on shelves,
// painted on a 2D canvas and uploaded as a mip-mapped sRGB texture. Texels
// that stay transparent take the mean colour of their cell, so mip-mapping and
// filtering never pull a dark fringe round light paint.

import * as THREE from 'three';
import { createRng, hashString } from './util.js';
import { paintPoster } from './decalArt.js';

const PAD = 3;
const FONT = '"Barlow Condensed", "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
/**
 * Stencil bridges: where along its width a glyph with a closed counter is cut
 * (round letters down the middle, letters with a stem just beside the stem).
 */
const BRIDGES = { O: 0.5, Q: 0.5, 0: 0.5, D: 0.36, B: 0.36, P: 0.36, R: 0.36 };

export const canPaint = () => typeof document !== 'undefined' && typeof document.createElement === 'function';

/** Wait (briefly) for the lettering face; canvas text falls back to a system narrow face without it. */
export async function loadDecalFont() {
  try {
    if (typeof document === 'undefined' || !document.fonts?.load) return;
    await Promise.race([document.fonts.load(`700 48px ${FONT}`), new Promise((resolve) => setTimeout(resolve, 1200))]);
  } catch {
    // The fallback face is fine.
  }
}

/**
 * Stencilled or painted lettering, drawn white.
 * @param {'stencil'|'plain'|'spray'} style
 */
function paintText(g, w, h, rng, text, style) {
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

/**
 * @param {{size: number, anisotropy: number}} opts size of the square atlas in pixels
 */
export function createDecalAtlas(opts) {
  /** @type {Map<string, any>} */
  const cells = new Map();
  let measure = null;
  let scale = 1;
  const size = opts.size;

  function cell(key, w, h, paint, seed) {
    let c = cells.get(key);
    if (!c) {
      c = { key, w: Math.max(4, Math.round(w)), h: Math.max(4, Math.round(h)), paint, seed: seed ?? hashString(key), x: 0, y: 0, pw: 0, ph: 0 };
      cells.set(key, c);
    }
    return c;
  }

  /** Width / height of a line of lettering in this face (so the quad can keep the glyph proportions). */
  function textAspect(text, style) {
    if (!canPaint()) return Math.max(1, text.length * 0.5);
    if (!measure) measure = document.createElement('canvas').getContext('2d');
    const px = 48 * 0.74;
    measure.font = `${style === 'spray' ? 'italic ' : ''}700 ${px}px ${FONT}`;
    if ('letterSpacing' in measure) measure.letterSpacing = `${style === 'spray' ? 0 : px * 0.05}px`;
    return (measure.measureText(text).width + PAD * 4) / 48;
  }

  return {
    cell,
    textAspect,
    /**
     * Lettering cell. `aspect` = width / height the quad will have; the text is fitted into it.
     * @param {string} text @param {'stencil'|'plain'|'spray'} style @param {number} aspect
     * @param {number} [metres] height of the quad in the world: tall lettering gets more texels
     */
    text(text, style, aspect, metres = 0.2) {
      const h = Math.max(40, Math.min(112, Math.round((metres * 220) / 8) * 8));
      const w = Math.min(1400, Math.max(24, h * aspect));
      return cell(`text:${style}:${h}:${Math.round(aspect * 20)}:${text}`, w, h, (g, cw, ch, rng) => paintText(g, cw, ch, rng, text, style));
    },
    poster(text, seed) {
      return cell(`poster:${seed % 5}:${text}`, 176, 248, (g, w, h, rng) => paintPoster(g, w, h, rng, text, FONT), hashString(text) ^ (seed % 5));
    },
    /** A few opaque white texels: solid-colour and gradient quads sample its middle. */
    white() {
      return cell('white', 12, 12, (g, w, h) => {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
      });
    },
    get count() {
      return cells.size;
    },
    /** [u0, vTop, u1, vBottom] of a cell after render(); `inset` pixels are kept clear of the neighbours. */
    uv(c, inset = 0.75) {
      return [(c.x + inset) / size, (c.y + inset) / size, (c.x + c.pw - inset) / size, (c.y + c.ph - inset) / size];
    },
    /**
     * Pack, paint and upload.
     * @param {ReturnType<import('./util.js').createSlicer>|null} slicer null = paint in one go
     * @returns {Promise<THREE.Texture|null>|THREE.Texture|null} null without a DOM or when cancelled
     */
    render(slicer) {
      if (!canPaint() || cells.size === 0) return null;
      const list = [...cells.values()].sort((a, b) => b.h - a.h);
      // Shrink everything together until the shelves fit.
      let area = 0;
      for (const c of list) area += (c.w + PAD * 2) * (c.h + PAD * 2);
      scale = Math.min(1, Math.sqrt((size * size * 0.86) / area));
      for (let attempt = 0; attempt < 12; attempt++) {
        let x = PAD;
        let y = PAD;
        let shelf = 0;
        let fits = true;
        for (const c of list) {
          c.pw = Math.max(4, Math.round(c.w * scale));
          c.ph = Math.max(4, Math.round(c.h * scale));
          if (x + c.pw + PAD > size) {
            x = PAD;
            y += shelf + PAD * 2;
            shelf = 0;
          }
          if (y + c.ph + PAD > size) {
            fits = false;
            break;
          }
          c.x = x;
          c.y = y;
          x += c.pw + PAD * 2;
          if (c.ph > shelf) shelf = c.ph;
        }
        if (fits) break;
        scale *= 0.9;
      }
      // Cells are painted one at a time on a scratch canvas just large enough for the biggest of
      // them (with its padding) and copied into the texture's pixel buffer: a canvas the size of
      // the atlas would be 16 MB that the browser allocates and clears in one uninterruptible step.
      let scratchW = 8;
      let scratchH = 8;
      for (const c of list) {
        if (c.pw + PAD * 2 > scratchW) scratchW = c.pw + PAD * 2;
        if (c.ph + PAD * 2 > scratchH) scratchH = c.ph + PAD * 2;
      }
      /** @type {any} */
      let g = null;
      /** @type {Uint8Array} */
      let data = /** @type {any} */ (null);
      const open = () => {
        const canvas = document.createElement('canvas');
        canvas.width = scratchW;
        canvas.height = scratchH;
        g = canvas.getContext('2d', { willReadFrequently: true });
        return !!g;
      };

      /** Paint one cell at (PAD, PAD) of the cleared scratch canvas. */
      const paintCell = (c) => {
        g.clearRect(0, 0, c.pw + PAD * 2, c.ph + PAD * 2);
        g.save();
        g.beginPath();
        g.rect(PAD, PAD, c.pw, c.ph);
        g.clip();
        g.translate(PAD, PAD);
        g.scale(c.pw / c.w, c.ph / c.h);
        try {
          c.paint(g, c.w, c.h, createRng(c.seed));
        } finally {
          g.restore();
        }
      };
      /** Copy the painted cell (with its padding) into the atlas; its transparent texels take the cell's mean colour. */
      const harvest = (c) => {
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
      };
      const finish = () => {
        const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.anisotropy = Math.max(1, opts.anisotropy || 1);
        texture.name = 'environment:decal-atlas';
        texture.needsUpdate = true;
        return texture;
      };
      if (!slicer) {
        if (!open()) return null;
        data = new Uint8Array(size * size * 4);
        for (const c of list) {
          paintCell(c);
          harvest(c);
        }
        return finish();
      }
      return (async () => {
        // Packing is one step, the scratch canvas with its first draw another, the texture's pixel
        // buffer a third; then two per cell.
        const stage = slicer.stage;
        if (await slicer.pause()) return null;
        slicer.stage = `${stage}: atlas canvas`;
        if (!open()) return null;
        if (await slicer.pause()) return null;
        g.clearRect(0, 0, 4, 4);
        if (await slicer.pause()) return null;
        slicer.stage = `${stage}: atlas buffer`;
        data = new Uint8Array(size * size * 4);
        if (await slicer.pause()) return null;
        for (const c of list) {
          slicer.stage = `${stage}: paint ${c.key.split(':')[0]}`;
          paintCell(c);
          if (slicer.due() && (await slicer.pause())) return null;
          slicer.stage = `${stage}: read back`;
          harvest(c);
          if (slicer.due() && (await slicer.pause())) return null;
        }
        slicer.stage = `${stage}: texture`;
        const texture = finish();
        slicer.stage = stage;
        return texture;
      })();
    },
  };
}
