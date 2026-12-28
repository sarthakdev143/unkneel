// Build-time siblings for the static server: name.br (brotli quality 11) next
// to each compressible file. There is no name.gz: every browser that asks for
// gzip and not brotli gets the server's on-the-fly gzip instead (readEncoded
// falls back when a sibling is absent), and each sibling is a file the portal
// cap counts. index.html and site.webmanifest are rendered per request, so
// they stay uncompressed here and the server still compresses the filled-in
// bytes on the fly. A file that is a gzip stream already (the world assets)
// gets no sibling.
import { open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { brotliCompress, constants as zlib } from 'node:zlib';
import { promisify } from 'node:util';
import { COMPRESSIBLE_EXTENSIONS, COMPRESS_MAX_BYTES } from './static.js';

const brotliAsync = promisify(brotliCompress);

/**
 * Build-time siblings only from 1 MiB up (the portal dist file budget: every .br counts
 * toward CrazyGames' 1,500-file cap). Raised from 32 KiB on 2026-12-26 with measurement: the
 * 32 KiB floor minted 21 siblings over a 1,498-file base (1,519 shipped vs the cap).
 * the build-size test — which skips precompress for CPU reasons — stayed green. A first raising to 192 KiB still predicted 3 siblings in CI
 * (run 51867393864: 1,498 + 3 = 1,501): three.js (657,759 B), soldier.bin (504,280 B),
 * world chunk (317,690 B); soldier.bin was the missed third file. At 512 KiB
 * only three.js kept a q11 sibling (1,499 predicted); soldier.bin and the world chunk are compressed
 * on the fly by the static server (brotli q5, cached in memory), at no measurable cost. The
 * build-size portal test now counts predicted siblings honestly (collectPrecompressible).
 * Raised to 1 MiB on 2026-12-28: three.js (657,759 B) is now served on the fly q5 like
 * soldier.bin and the world chunk, so no file keeps a q11 sibling (0 predicted) — the headroom
 * pays for the voice lines' MP3 files under the same 1,500 cap.
 * The serving threshold itself (COMPRESS_MIN_BYTES) is unchanged.
 */
const PRECOMPRESS_MIN_BYTES = 1024 * 1024;

const SKIP = new Set(['index.html', 'site.webmanifest']);

/** Files compressed at once: brotli-11 is the build's long pole (CRITIQUE 17.8/C8), and the
 *  async zlib calls run on the threadpool, so a few files in flight overlap without
 *  holding every file's bytes in memory at once. */
const BATCH = 4;

/**
 * Eligible files under `dir`, by the rules above.
 * @param {string} dir
 * @param {string[]} out
 * @returns {Promise<string[]>}
 */
async function collect(dir, out) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const file = join(dir, ent.name);
    if (ent.isDirectory()) {
      await collect(file, out);
      continue;
    }
    if (!ent.isFile()) continue;
    const ext = extname(ent.name).toLowerCase();
    if (ext === '.br' || ext === '.gz' || SKIP.has(basename(ent.name).toLowerCase())) continue;
    if (!COMPRESSIBLE_EXTENSIONS.has(ext)) continue;
    const info = await stat(file);
    if (info.size < PRECOMPRESS_MIN_BYTES || info.size > COMPRESS_MAX_BYTES) continue;
    // A gzip stream already (world assets) gets no sibling (compressOne skips it by magic);
    // peek here too so collectPrecompressible predicts the writer exactly: at the portal
    // file cap a prediction must not count files the writer skips.
    const fh = await open(file, 'r');
    try {
      const magic = Buffer.alloc(2);
      await fh.read(magic, 0, 2, 0);
      if (magic[0] === 0x1f && magic[1] === 0x8b) continue;
    } finally { await fh.close(); }
    out.push(file);
  }
  return out;
}

/**
 * Write the `.br` sibling for one file. Returns 1 when compressed, 0 for a gzip
 * stream already (the world assets, CONTRACT 9.7: a sibling would only cost build time).
 * @param {string} file
 * @returns {Promise<number>}
 */
async function compressOne(file) {
  const raw = await readFile(file);
  if (raw[0] === 0x1f && raw[1] === 0x8b) return 0;
  const br = await brotliAsync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } });
  await writeFile(`${file}.br`, br);
  return 1;
}

/**
 * Eligible files under `dir` without writing anything (the build-size portal test counts
 * predicted siblings this way, since its own build skips precompress). Same rules as the
 * writer, including the gzip-magic peek in collect() (a gzip-stream .bin over the floor
 * is skipped here exactly as compressOne skips it).
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
export async function collectPrecompressible(dir) {
  return collect(dir, []);
}

/**
 * Write `.br` siblings under `dir`. Returns how many files were compressed.
 * @param {string} dir
 * @returns {Promise<number>}
 */
export async function writePrecompressed(dir) {
  const files = await collect(dir, []);
  let count = 0;
  for (let i = 0; i < files.length; i += BATCH) {
    const batch = await Promise.all(files.slice(i, i + BATCH).map(compressOne));
    count += batch.reduce((a, b) => a + b, 0);
  }
  return count;
}
