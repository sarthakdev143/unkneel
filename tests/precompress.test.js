// Build-time precompression siblings (CRITIQUE 17.8/C8): writePrecompressed
// compresses in parallel batches off the main thread, so every eligible file
// must still get a byte-identical q11 brotli sibling (brotli-only since the
// portal file cap; gzip clients get on-the-fly gzip), including files past
// the first batch. Standalone on purpose: builtins only, no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';
import { writePrecompressed, collectPrecompressible } from '../server/precompress.js';

/** Bytes whose brotli quality 11 and gzip level 9 differ from on-the-fly quality 5 / level 6. */
function payload() {
  // One copy is 43,020 bytes; 32 copies (1,376,640 B) put the payload over the 1 MiB sibling
  // floor (raised 2026-12-28 from 512 KiB: at 512 KiB three.js 657,759 B still kept the last
  // predicted sibling; at 192 KiB CI in Dec predicted three.js + soldier.bin + world = 1,501).
  let text = '';
  for (let i = 0; i < 700; i++) text += `unkneel load ${i} ${'abc'.repeat(i % 7)} ${(i * 17).toString(36)}\n`;
  return Buffer.concat(Array.from({ length: 32 }, () => Buffer.from(text + text)));
}

const brotli11 = (raw) => brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } });

test('writePrecompressed: only eligible files gain a q11 brotli sibling (never a .gz)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'unkneel-pre-'));
  try {
    const raw = payload();
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'app.js'), raw);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>x</title>');
    await writeFile(join(root, 'assets', 'tiny.js'), 'export const n = 1;\n');
    // 128 KiB: over the old 32 KiB floor, under the portal-budget 1 MiB floor — no sibling.
    // (A 512 KiB file sits here too now: three.js at 657,759 B gets no sibling either.)
    await writeFile(join(root, 'assets', 'mid.js'), Buffer.alloc(128 * 1024, 97));
    // 640 KiB: over the old 512 KiB floor (three.js's size class), under the 1 MiB floor.
    await writeFile(join(root, 'assets', 'threeish.js'), Buffer.alloc(640 * 1024, 98));
    await writeFile(join(root, 'assets', 'song.mp3'), raw);
    await writeFile(join(root, 'assets', 'world-x-mesh.bin'), gzipSync(raw));
    const n = await writePrecompressed(root);
    assert.equal(n, 1);
    assert.ok((await readFile(join(root, 'assets', 'app.js.br'))).equals(brotli11(raw)), 'brotli quality 11');
    await assert.rejects(readFile(join(root, 'assets', 'app.js.gz')), 'no gzip sibling: the server compresses on the fly');
    await assert.rejects(readFile(join(root, 'index.html.br')), 'rendered page gets no sibling');
    await assert.rejects(readFile(join(root, 'assets', 'tiny.js.br')), 'below the 1 MiB sibling floor');
    await assert.rejects(readFile(join(root, 'assets', 'mid.js.br')), '128 KiB is below the 1 MiB sibling floor');
    await assert.rejects(readFile(join(root, 'assets', 'threeish.js.br')), '640 KiB is below the 1 MiB sibling floor (it kept a sibling at 512 KiB)');
    await assert.rejects(readFile(join(root, 'assets', 'song.mp3.br')), 'audio gets no sibling');
    await assert.rejects(readFile(join(root, 'assets', 'world-x-mesh.bin.br')), 'gzip streams get no sibling');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('collectPrecompressible: prediction matches the writer — a gzip-stream .bin over the floor is not counted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'unkneel-pre-count-'));
  try {
    const raw = payload();
    const gz = Buffer.alloc(1152 * 1024, 97);
    gz[0] = 0x1f; gz[1] = 0x8b; // gzip magic, over the 1 MiB floor: compressOne skips it
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'app.js'), raw);
    await writeFile(join(root, 'assets', 'world-big.bin'), gz);
    assert.deepEqual((await collectPrecompressible(root)).map((f) => f.split(/[\\/]/).pop()), ['app.js']);
    assert.equal(await writePrecompressed(root), 1, 'writer agrees: one sibling');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('writePrecompressed: every eligible file across parallel batches gets its siblings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'unkneel-pre-many-'));
  try {
    const raw = payload();
    const dirs = ['assets', 'assets/nested', 'models'];
    const written = [];
    // More eligible files than one parallel batch holds, spread over nested dirs:
    // a skipped or half-written file at a batch boundary must fail here.
    for (let i = 0; i < 9; i++) {
      const rel = `${dirs[i % dirs.length]}/f${i}.js`;
      await mkdir(join(root, dirs[i % dirs.length]), { recursive: true });
      await writeFile(join(root, rel), raw);
      written.push(rel);
    }
    const n = await writePrecompressed(root);
    assert.equal(n, written.length);
    for (const rel of written) {
      assert.ok((await readFile(join(root, `${rel}.br`))).equals(brotli11(raw)), `${rel}.br is brotli quality 11`);
      await assert.rejects(readFile(join(root, `${rel}.gz`)), `${rel}.gz is never written`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
