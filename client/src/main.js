// Entry point: fonts and the page skeleton first, then the app.
// Everything a player sees before this file has run is the static boot splash
// in index.html.

import '@fontsource/barlow/200.css';
import '@fontsource/barlow/300.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '../../shared/ui/tokens.css';
import '../../shared/ui/layers.css';
import { createApp } from './app.js';

/** The six faces of CONTRACT 10.3; every init may rasterise text with them. */
const FONT_FACES = [
  '400 16px "Barlow"',
  '500 16px "Barlow"',
  '600 16px "Barlow"',
  '500 16px "Barlow Condensed"',
  '600 16px "Barlow Condensed"',
  '700 16px "Barlow Condensed"',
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
  const note = document.getElementById('boot-note');
  if (note) note.textContent = 'Could not start. Reload the page.';
});
