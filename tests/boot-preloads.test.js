// The boot preload policy (tools/bootPreloads.mjs, used by vite.config.js bootPreloads, CONTRACT 9.4,
// 9.7): which chunks the built index.html modulepreloads. Unit-pinned here without a build; the built
// result stays the integration proof in tests/build-size.test.js (the codec preload and the lazy chunks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootPreloadHrefs } from '../tools/bootPreloads.mjs';

const big = (n = 8000) => 'x'.repeat(n);
/** @param {Partial<{fileName: string, code: string, isEntry: boolean, dynamicImports: string[], imports: string[], facadeModuleId: string}>} f */
const chunk = (f) => ({ fileName: 'assets/x.js', code: big(), isEntry: false, dynamicImports: [], imports: [], facadeModuleId: null, ...f });

test('the entry\'s import()s: chunks >= 8000 B are preloaded, with their static imports at that size; smaller ones and the entry are not', () => {
  const chunks = [
    chunk({ fileName: 'assets/main-A.js', isEntry: true, code: big(100), dynamicImports: ['assets/app-B.js', 'assets/small-C.js'] }),
    chunk({ fileName: 'assets/app-B.js', code: big(8000), dynamicImports: ['assets/offline-D.js'], imports: ['assets/three-E.js', 'assets/tiny-F.js'] }),
    chunk({ fileName: 'assets/three-E.js', code: big(9000) }),
    chunk({ fileName: 'assets/tiny-F.js', code: big(4000) }),
    chunk({ fileName: 'assets/small-C.js', code: big(7999) }),
    // Entry-imported only by a non-entry chunk (Training's offline authority): left to load when wanted.
    chunk({ fileName: 'assets/offline-D.js', code: big(50000), dynamicImports: [] }),
  ];
  chunks[4].imports = ['assets/lazy-G.js'];
  chunks.push(chunk({ fileName: 'assets/lazy-G.js', code: big(50000) }));
  assert.deepEqual(bootPreloadHrefs(chunks, ''), ['/assets/app-B.js', '/assets/three-E.js']);
  // The default threshold is MIN = 8000 bytes.
  assert.deepEqual(bootPreloadHrefs([chunk({ fileName: 'assets/main-A.js', isEntry: true, dynamicImports: ['assets/small-C.js'] }), chunk({ fileName: 'assets/small-C.js', code: big(7999) })], ''), []);
  assert.deepEqual(bootPreloadHrefs([chunk({ fileName: 'assets/main-A.js', isEntry: true, dynamicImports: ['assets/small-C.js'] }), chunk({ fileName: 'assets/small-C.js', code: big(8000) })], ''), ['/assets/small-C.js']);
});

test('a chunk only a non-entry chunk import()s is never preloaded, whatever its size', () => {
  const chunks = [
    chunk({ fileName: 'assets/main-A.js', isEntry: true, dynamicImports: ['assets/sub-B.js'] }),
    chunk({ fileName: 'assets/sub-B.js', code: big(20000), dynamicImports: ['assets/offline-C.js'] }),
    chunk({ fileName: 'assets/offline-C.js', code: big(80000) }),
  ];
  assert.deepEqual(bootPreloadHrefs(chunks, ''), ['/assets/sub-B.js']);
});

test('the world assets\' codec is preloaded although small, matching only client/src/world/assetCodec.js', () => {
  const codec = (fileName, size, facadeModuleId = 'D:/repo/client/src/world/assetCodec.js') => chunk({ fileName, code: big(size), facadeModuleId });
  // Below MIN, not entry-imported: the special case alone preloads it.
  assert.deepEqual(bootPreloadHrefs([codec('assets/assetCodec-A.js', 3000)], ''), ['/assets/assetCodec-A.js']);
  assert.deepEqual(bootPreloadHrefs([
    codec('assets/assetCodec-A.js', 3000),
    codec('assets/assetCodec-B.js', 3000, 'D:/repo/client/src/world/dev/assetCodec.js'),
    codec('assets/assetCodec-C.js', 3000, 'D:/repo/client/src/world/kits/assetCodec.js'),
    codec('assets/other-D.js', 3000, 'D:/repo/client/src/world/assetPreload.js'),
  ], ''), ['/assets/assetCodec-A.js']);
  // Listed once even when the entry also imports it and a copy is already in the html.
  const chunks = [
    chunk({ fileName: 'assets/main-A.js', isEntry: true, dynamicImports: ['assets/assetCodec-A.js'] }),
    codec('assets/assetCodec-A.js', 9000),
  ];
  assert.deepEqual(bootPreloadHrefs(chunks, ''), ['/assets/assetCodec-A.js']);
  assert.deepEqual(bootPreloadHrefs(chunks, '<link rel="modulepreload" crossorigin href="/assets/assetCodec-A.js">'), []);
  assert.deepEqual(bootPreloadHrefs([chunk({ fileName: 'assets/main-A.js', isEntry: true, dynamicImports: ['assets/app-B.js'] }), chunk({ fileName: 'assets/app-B.js', code: big(9000) })], '<link rel="modulepreload" href=\'/assets/app-B.js\'>'), []);
});
