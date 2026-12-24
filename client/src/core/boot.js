// Boot waits and the fatal path (moved out of main.js so Node tests can drive them with stubs;
// importing this module touches no browser global).
//
// The faces of CONTRACT 10.3 the first frames use. Archivo is one variable file per subset, so these
// name the weights and widths the menu, the HUD and canvas text are set in (capitals at 62% and 75%,
// sentences at 100% in 400 and the selected 500, the thin Pause title) and resolve to that one
// download; Barlow Condensed 700 is the world's stencil lettering (world/decalAtlas.js). The HUD's
// compass tape and minimap bake their text once, in the face of the --bl-font-display token
// (ui/hud/util.js cssVar): a font swap changes that token AND this list, or they bake in a fallback.
export const FONT_FACES = [
  '600 extra-condensed 16px "Archivo"',
  '600 condensed 16px "Archivo"',
  '400 16px "Archivo"',
  '500 16px "Archivo"',
  '250 condensed 48px "Archivo"',
  '700 16px "Barlow Condensed"',
];
export const FONT_TIMEOUT_MS = 3000;

/**
 * Wait for the faces above (one per-face .catch(() => []), raced against the timeout),
 * or resolve at once where there is no FontFaceSet.
 * @param {any} [doc] the document (tests)
 * @param {number} [timeoutMs]
 * @returns {Promise<any>}
 */
export function loadFonts(doc = /** @type {any} */ (globalThis).document, timeoutMs = FONT_TIMEOUT_MS) {
  if (!doc || !doc.fonts || typeof doc.fonts.load !== 'function') return Promise.resolve();
  const all = Promise.all(FONT_FACES.map((face) => doc.fonts.load(face).catch(() => [])));
  const timeout = new Promise((resolve) => setTimeout(resolve, timeoutMs));
  return Promise.race([all, timeout]);
}

/**
 * The boot fatal path: log it, then the splash's Couldn't-load-and-RETRY surface (index.html's
 * __bootFail controller) — never an endless line.
 * @param {any} err
 * @param {any} [win] the window (tests)
 * @param {any} [log] the logger (tests)
 */
export function bootFailed(err, win = /** @type {any} */ (globalThis).window, log = console) {
  log.error('[boot] fatal', err);
  win?.__bootFail?.();
}
