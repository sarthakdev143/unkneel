// The client bundle's identity (CONTRACT 4.5 `welcome.client`): the file name of the hashed entry
// script a built index.html loads, e.g. 'main-CXNt22gP.js'. BUILD_ID only hashes the gameplay tables,
// so a ship that changes the client alone (how the knife looks or sounds, a screen) leaves it as it
// was, and a tab left open across that ship would keep running the old client with nothing to say
// so. The server reads its bundle's name from dist/ when it starts (server/clientBuild.js) and sends
// it in every welcome; the page compares it with the entry script it is running itself
// (client/src/ui/shell/updateLine.js), and when the two differ Home and the Debrief offer a refresh
// (never a match). '' stands for "not a built bundle" (vite dev's /src/main.js, a server without
// dist/), and an empty side never asks for a refresh.

/**
 * The file name of a built entry script from its src (a path or URL under assets/), '' otherwise.
 * @param {string|null|undefined} src
 */
export function entryAssetName(src) {
  const m = /(?:^|\/)assets\/([\w.-]+\.js)(?:[?#]|$)/.exec(String(src || ''));
  return m ? m[1] : '';
}

/**
 * The entry of a built index.html: the first module script whose src is a built asset, '' for none.
 * @param {string} html
 */
export function entryOfHtml(html) {
  const tag = /<script\b([^>]*)>/gi;
  let m;
  while ((m = tag.exec(String(html || '')))) {
    const attrs = m[1];
    if (!/\btype\s*=\s*["']?module\b/i.test(attrs)) continue;
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const name = src ? entryAssetName(src[1]) : '';
    if (name) return name;
  }
  return '';
}

/**
 * Is there a newer client to load? Only when the server named a bundle, this page runs a built one,
 * and they differ.
 * @param {unknown} serverBuild welcome.client (absent from an older server)
 * @param {string} ownBuild the entry this page runs ('' in vite dev)
 */
export function updateAvailable(serverBuild, ownBuild) {
  return typeof serverBuild === 'string' && serverBuild !== '' && typeof ownBuild === 'string' && ownBuild !== '' && serverBuild !== ownBuild;
}
