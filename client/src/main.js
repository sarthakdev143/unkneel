// Entry point: fonts and the page skeleton first, then the app.
// Everything a player sees before this file has run is the static boot splash
// in index.html.

import './ui/fonts.css';
import '../../shared/ui/tokens.css';
import '../../shared/ui/layers.css';
import { createApp } from './app.js';
import { loadFonts, bootFailed } from './core/boot.js';
import { openAudioContext } from './core/audioContext.js';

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

main().catch(bootFailed);
