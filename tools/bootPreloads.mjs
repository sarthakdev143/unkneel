/**
 * The boot preload policy (vite.config.js's bootPreloads plugin, CONTRACT 9.4): the hrefs index.html
 * modulepreloads, as plain data so it is testable without a build (tests/boot-preloads.test.js).
 *
 * - the entry's own import()s: chunks >= MIN that are not entries themselves, plus their static
 *   imports at the same size (three with render). A chunk only a non-entry chunk import()s later
 *   (Training's offline authority, the knife lab) is left to load when it is wanted.
 * - the world assets' codec (CONTRACT 9.7): small, but every match's world waits for it to decode,
 *   and asked for at the environment's init it queued behind the asset downloads (up to 3.9 s late).
 * @param {Array<{fileName: string, code?: string, isEntry?: boolean, dynamicImports?: string[], imports?: string[], facadeModuleId?: string | null}>} chunks
 * @param {string} html the index.html so far, so an href it already names is not added twice
 * @param {number} [min] the size floor in bytes for a boot chunk
 * @returns {string[]} hrefs to modulepreload, in injection order
 */
export function bootPreloadHrefs(chunks, html, min = 8000) {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const dynamic = new Set();
  for (const chunk of chunks) if (chunk.isEntry) for (const name of chunk.dynamicImports || []) dynamic.add(name);
  const want = (chunk) => chunk && !chunk.isEntry && (chunk.code?.length || 0) >= min;
  const out = [];
  const seen = new Set();
  const add = (file) => {
    const href = `/${file}`;
    if (seen.has(href) || html.includes(`href="${href}"`) || html.includes(`href='${href}'`)) return;
    seen.add(href);
    out.push(href);
  };
  for (const chunk of chunks) {
    if (/[\\/]client[\\/]src[\\/]world[\\/]assetCodec\.js$/.test(chunk.facadeModuleId || '')) add(chunk.fileName);
  }
  for (const name of dynamic) {
    const chunk = byName.get(name);
    if (!want(chunk)) continue;
    for (const file of [chunk.fileName, ...(chunk.imports || [])]) if (want(byName.get(file))) add(file);
  }
  return out;
}
