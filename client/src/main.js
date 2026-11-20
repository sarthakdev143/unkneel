// Entry point: fonts and the page skeleton first, then the app.
// Everything a player sees before this file has run is the static boot splash
// in index.html.

import './ui/fonts.css';
import '../../shared/ui/tokens.css';
import '../../shared/ui/layers.css';
import { createApp } from './app.js';

/**
 * The faces of CONTRACT 10.3 the first frames use: the six canvas text may rasterise with (every
 * init may), and the four display weights the menu opens with, so it never flashes a fallback face.
 * The HUD's compass tape and minimap bake their text once, in the face of the --bl-font-body token
 * (ui/hud/util.js cssVar): a font swap changes that token AND this list, or they bake in a fallback.
 */
const FONT_FACES = [
  '400 16px "Barlow"',
  '500 16px "Barlow"',
  '600 16px "Barlow"',
  '500 16px "Barlow Condensed"',
  '600 16px "Barlow Condensed"',
  '700 16px "Barlow Condensed"',
  '400 16px "Saira Semi Condensed"',
  '500 16px "Saira Semi Condensed"',
  '600 16px "Saira Semi Condensed"',
  '700 16px "Saira Semi Condensed"',
];
const FONT_TIMEOUT_MS = 3000;

function loadFonts() {
  if (!document.fonts || typeof document.fonts.load !== 'function') return Promise.resolve();
  const all = Promise.all(FONT_FACES.map((face) => document.fonts.load(face).catch(() => [])));
  const timeout = new Promise((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS));
  return Promise.race([all, timeout]);
}

async function main() {
  const app = createApp();
  // The splash's first step: the fonts and sheets this file awaits (the app reports the rest).
  app.bootStep('Loading interface', 0);
  const report = (path) => (err) => app.ctx.debug.reportError(`styles:${path}`, err);
  // The uishell sheets are optional at boot: a missing file leaves unstyled
  // components, never a blank page. (A glob, because a literal import of a
  // missing file would fail this whole module in the dev server.)
  const sheets = import.meta.glob(['./ui/styles/base.css', './ui/styles/components.css']);
  const styles = Promise.all(
    ['./ui/styles/base.css', './ui/styles/components.css'].map((path) => {
      if (!sheets[path]) return report(path)(new Error(`${path} is not present`));
      return sheets[path]().catch(report(path));
    }),
  );
  await Promise.all([loadFonts(), styles]);
  await app.boot();
}

main().catch((err) => {
  console.error('[boot] fatal', err);
  const note = document.getElementById('boot-stage');
  if (note) note.textContent = 'Could not start. Reload the page.';
});
