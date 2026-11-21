// The identity slots (CONTRACT 7.1, 9.12): one logo mark and one wordmark, each one swappable SVG
// file in client/public/brand/. Three users read the same file:
//   - the boot splash: index.html names the mark with a comment, `<!--brand:logo-mark-->`, which this
//     plugin replaces with the file's markup (dev and build), so the first frame draws it inline: no
//     request, no font;
//   - Home: an <img> of brand/logo-mark.svg and brand/wordmark.svg (public files, the same bytes);
//   - the favicon: the build writes favicon.svg as a copy of the mark (and the dev server serves it).
// Replacing a file in client/public/brand/ is the whole swap.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const BRAND_DIR = resolve(import.meta.dirname, '..', 'client', 'public', 'brand');
export const BRAND_SLOTS = Object.freeze(['logo-mark', 'wordmark']);

/** The file's markup for inlining: no XML prolog, no comments, the outer whitespace trimmed. */
export function brandMarkup(slot, dir = BRAND_DIR) {
  if (!BRAND_SLOTS.includes(slot)) throw new Error(`no brand slot ${slot}`);
  return readFileSync(resolve(dir, `${slot}.svg`), 'utf8')
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}

/** Every `<!--brand:slot-->` in the page, replaced by that slot's markup. */
export function inlineBrand(html, dir = BRAND_DIR) {
  return html.replace(/<!--brand:([a-z-]+)-->/g, (_, slot) => brandMarkup(slot, dir));
}

/** The Vite plugin: the boot's inline mark, and favicon.svg from the mark. */
export function brandSlots(dir = BRAND_DIR) {
  return {
    name: 'brand-slots',
    transformIndexHtml: { order: 'pre', handler: (html) => inlineBrand(html, dir) },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/favicon.svg') return next();
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(readFileSync(resolve(dir, 'logo-mark.svg')));
        return undefined;
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: readFileSync(resolve(dir, 'logo-mark.svg')) });
    },
  };
}
