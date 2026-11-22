// The client bundle this server serves (CONTRACT 4.5 `welcome.client`, shared/clientBuild.js): the
// hashed entry script its dist/index.html loads, read once when the server starts ('' without a
// built index.html: tests, vite dev). A ship rebuilds dist/ and restarts the server, so the name
// follows every client change, even one that leaves BUILD_ID as it was.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { entryOfHtml } from '../shared/clientBuild.js';

/** @param {string} distDir @returns {string} e.g. 'main-CXNt22gP.js', '' for none */
export function readClientBuild(distDir) {
  try {
    return entryOfHtml(readFileSync(join(distDir, 'index.html'), 'utf8'));
  } catch {
    return '';
  }
}
