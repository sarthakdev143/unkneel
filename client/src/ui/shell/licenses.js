// The licences of what the game bundles (CONTRACT 9.12, Settings, About), each once: a text already in
// client/public/licenses/ ships as it is (Phosphor's); the build copies the others from beside their
// source (the fonts' OFL) to licenses/<file> and writes licenses/index.html linking them all
// (vite.config.js, licencePages); Settings links that page. Paths are relative to the repo.

/** @type {ReadonlyArray<{name: string, licence: string, file: string, source: string}>} */
export const LICENSES = Object.freeze([
  { name: 'Phosphor Icons', licence: 'MIT', file: 'phosphor.txt', source: 'client/public/licenses/phosphor.txt' },
  { name: 'Archivo', licence: 'SIL Open Font License 1.1', file: 'archivo-OFL.txt', source: 'client/src/ui/fonts/OFL-archivo.txt' },
  { name: 'Barlow Condensed', licence: 'SIL Open Font License 1.1', file: 'barlow-condensed-OFL.txt', source: 'client/src/ui/fonts/OFL-barlow-condensed.txt' },
  // The close-range detail textures of walls, floors and containers (client/src/materials/detail.js).
  { name: 'ambientCG textures (Concrete040, Asphalt031, PaintedMetal004)', licence: 'CC0 1.0 Universal', file: 'textures-CC0.txt', source: 'client/src/materials/detail/LICENSE-CC0.txt' },
  // The recorded sounds (client/src/audio/sampleFiles.js): every recording, its page, author and
  // licence. Most are CC0; the announcer's voice lines are CC BY (3.0 and 4.0), credited in
  // full, and seven takes are ElevenLabs Sound Effects on the owner's commercial plan.
  { name: 'Recorded sounds (freesound.org, Kenney, VSCO 2: CE, OpenGameArt, the announcer voices, ElevenLabs Sound Effects)', licence: 'CC0 1.0, CC BY 3.0/4.0 (credited) and ElevenLabs Sound Effects (commercial plan, generated 2026-12-23)', file: 'sounds.txt', source: 'client/public/audio/LICENSES.md' },
  // The music (client/public/music/): Kevin MacLeod's tracks under the match (CC BY 4.0, credited)
  // and the Dark Sci-Fi Audio Pack's stings (CC0).
  { name: 'The music (Kevin MacLeod, incompetech.com; the Dark Sci-Fi Audio Pack by SRG774)', licence: 'CC BY 4.0 and CC0 1.0', file: 'music.txt', source: 'client/public/music/LICENSES.md' },
  // Cordon's kit: Poly Haven models and texture sets (client/src/world/kits/cordon/, client/src/materials/photo/).
  { name: 'Poly Haven models and textures (the Cordon kit)', licence: 'CC0 1.0 Universal', file: 'polyhaven-cordon-CC0.txt', source: 'client/src/world/kits/cordon/LICENSE-CC0.txt' },
  // Bluestone's kit: Poly Haven models and texture sets, ambientCG texture sets (client/src/world/kits/bluestone/, client/src/materials/photo/).
  { name: 'Poly Haven models and textures, ambientCG textures (the Bluestone kit)', licence: 'CC0 1.0 Universal', file: 'polyhaven-bluestone-CC0.txt', source: 'client/src/world/kits/bluestone/LICENSE-CC0.txt' },
]);

/** Settings' link: page-relative, since a portal serves the game under a path. */
export const LICENSES_PAGE = 'licenses/index.html';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The page that links the licences (plain, no script, no request but its own links). @param {string} gameName */
export function licencePage(gameName) {
  const items = LICENSES.map((l) => `<li><a href="${escapeHtml(l.file)}">${escapeHtml(l.name)}</a> · ${escapeHtml(l.licence)}</li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(gameName)} Licences</title>
<style>body{margin:0;padding:32px 16px;background:#07080a;color:#eceae6;font:16px/1.5 system-ui,sans-serif}main{max-width:640px;margin:0 auto}a{color:#c9a66b}li{margin:8px 0}</style>
</head>
<body>
<main>
<h1>${escapeHtml(gameName)}: Open-source Licences</h1>
<p>The game bundles these, each under its own licence:</p>
<ul>
${items}
</ul>
</main>
</body>
</html>
`;
}
