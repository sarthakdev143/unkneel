// Entry point: fonts and the page skeleton first, then the app.
// Everything a player sees before this file has run is the static boot splash
// in index.html.

import './ui/fonts.css';
import '../../shared/ui/tokens.css';
import '../../shared/ui/layers.css';
import { createApp } from './app.js';
import { openAudioContext } from './core/audioContext.js';

/**
 * The faces of CONTRACT 10.3 the first frames use. Archivo is one variable file per subset, so these
 * name the weights and widths the menu, the HUD and canvas text are set in (capitals at 62% and 75%,
 * sentences at 100% in 400 and the selected 500, the thin Pause title) and resolve to that one
 * download; Barlow Condensed 700 is the world's stencil lettering (world/decalAtlas.js). The HUD's
 * compass tape and minimap bake their text once, in the face of the --bl-font-display token
 * (ui/hud/util.js cssVar): a font swap changes that token AND this list, or they bake in a fallback.
 */
const FONT_FACES = [
  '600 extra-condensed 16px "Archivo"',
  '600 condensed 16px "Archivo"',
  '400 16px "Archivo"',
  '500 16px "Archivo"',
  '250 condensed 48px "Archivo"',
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
  // Before the boot keeps every core busy: opening it waits on the browser's audio service (core/audioContext.js).
  openAudioContext();
  const app = createApp();
  // The splash's first step: the fonts and sheets this file awaits (the app reports the rest).
  app.bootStep(0);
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
  // Couldn't load, and RETRY: never an endless line (index.html's controller).
  window.__bootFail?.();
});
