// Build-time siblings for the static server: name.br (brotli quality 11) and
// name.gz (gzip level 9) next to each compressible file. index.html and
// site.webmanifest are rendered per request, so they stay uncompressed here
// and the server still compresses the filled-in bytes on the fly. A file that
// is a gzip stream already (the world assets) gets no siblings.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';
import { COMPRESSIBLE_EXTENSIONS, COMPRESS_MAX_BYTES } from './static.js';

/**
 * Build-time siblings only from 8 KiB up (the M15 dist file budget: every .br/.gz counts):
 * smaller files are compressed on the fly by the static server instead, at no measurable
 * cost for a few KiB. The serving threshold itself (COMPRESS_MIN_BYTES) is unchanged.
 */
export const PRECOMPRESS_MIN_BYTES = 8192;

const SKIP = new Set(['index.html', 'site.webmanifest']);

/**
 * Write `.br` and `.gz` siblings under `dir`. Returns how many files were compressed.
 * @param {string} dir
 * @returns {Promise<number>}
 */
export async function writePrecompressed(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  let count = 0;
  for (const ent of entries) {
    const file = join(dir, ent.name);
    if (ent.isDirectory()) {
      count += await writePrecompressed(file);
      continue;
    }
    if (!ent.isFile()) continue;
    const ext = extname(ent.name).toLowerCase();
    if (ext === '.br' || ext === '.gz' || SKIP.has(basename(ent.name).toLowerCase())) continue;
    if (!COMPRESSIBLE_EXTENSIONS.has(ext)) continue;
    const info = await stat(file);
    if (info.size < PRECOMPRESS_MIN_BYTES || info.size > COMPRESS_MAX_BYTES) continue;
    const raw = await readFile(file);
    // Gzip already (the world assets, CONTRACT 9.7): a sibling would only cost the build time.
    if (raw[0] === 0x1f && raw[1] === 0x8b) continue;
    const br = brotliCompressSync(raw, {
      params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length },
    });
    await writeFile(`${file}.br`, br);
    await writeFile(`${file}.gz`, gzipSync(raw, { level: 9 }));
    count += 1;
  }
  return count;
}
