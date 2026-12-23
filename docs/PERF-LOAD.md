# Load speed

Measured 2026-11-18 on this branch, headless system Chrome (`playwright-core`, `--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`), cache disabled, against `npm run play` with `PORT=3160`.

Time to the first menu frame is `performance.now()` when `.sh-menu` exists. Time to the first match frame is `performance.now()` when `.hud-root` is visible, after a full navigation to `/?offline=1&map=drydock&dummies=4`. Bytes are the sum of `Network.loadingFinished` `encodedDataLength` (what the browser transferred).

Fast 3G is the DevTools profile: 562.5 ms latency, download `(1.6e6/8)*0.9` bytes/s, upload `(750e3/8)*0.9` bytes/s. The 10 Mbps profile is 40 ms latency, 10 Mbps down, 2 Mbps up.

## Before and after

| Profile | Menu before | Menu after | Match before | Match after | Menu bytes before | Menu bytes after | Match bytes before | Match bytes after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Fast 3G | 40,704 ms | 22,553 ms | 50,226 ms | 38,110 ms | 2,399,904 | 2,185,924 | 2,574,861 | 2,361,165 |
| 10 Mbps | 7,942 ms | 5,468 ms | 17,965 ms | 15,218 ms | 2,477,677 | 2,263,981 | 2,575,469 | 2,361,773 |

Requests on the menu: 147 before, 42 after. On the match: 149 before (Fast 3G), 44 after. The 10 Mbps match also fetches `/favicon.svg` twice (342 bytes). That already happened before this work.

The initial download is about 2.2 MB, under the 20 MB portal target.

Gzip level 9 of the JS and CSS reachable from `dist/index.html` (the entry, its modulepreloads, and every chunk those files name): **780,190 bytes before, 783,007 bytes after**. `tests/build-size.test.js` now budgets the first load at 861,446 bytes measured (2026-12-16), failing past that plus 10% (947,591 bytes). The sum rose slightly because `three` now includes the addons in one chunk and the map modules sit in the `shared` chunk. The time win is fewer round trips on HTTP/1.1, not a smaller gzip total.

## What changed

The server already compressed on the fly (brotli quality 5, gzip 6). `npx vite build` now writes a `.br` (quality 11) next to each compressible file of at least 32,768 bytes, including `.bin`, and no `.gz` sibling (files of at least 1,024 bytes are compressed on the fly when no sibling is there; the sibling floor was 8,192 bytes with both siblings until 2026-12-23, when the stricter 32 KiB brotli-only floor was needed to stay under CrazyGames' 1,500-file cap). The static server sends that sibling when it is not older than the file, with `Content-Encoding` and `Vary: Accept-Encoding`. Hashed `/assets/*` stay `Cache-Control: public, max-age=31536000, immutable`. `index.html` and `site.webmanifest` stay rendered per request, `Cache-Control: no-cache`, and are never served from a sibling. The ETag is the uncompressed file, so `If-None-Match` still returns 304. A URL that ends in `.br` or `.gz` is a 404 while the plain file exists. The Docker build stage copies `server/` before `vite build`, because the Vite config loads `server/precompress.js`.

`createApp` starts every subsystem `load()` together, then initialises them in the same order as before. `index.html` modulepreloads the large boot chunks (`three`, `shared`, `materials`, `world`, `weapon-models`, and the other boot chunks over 8 KB). `index.html` also preloads `soldier.bin` and the three LOD0 soldier JPEGs unless `?classicsoldier=1` or Data Saver is on.

Fonts are woff2 only (`client/src/ui/fonts.css`), with the fontsource unicode-range subsets kept. The built `dist/` has 18 woff2 files (266,148 bytes) and no woff files. The woff copies were about 225 KB of the old build and are no longer packaged. (Since the Archivo type system of 2026-11-20 the build ships 4 woff2 files, 233,252 bytes: Archivo latin, latin-ext and vietnamese, and Barlow Condensed 700 for the world's lettering; a latin page fetches two, 112,548 bytes. tests/build-size checks the set.)

`dist/` after the build: 113 files, 6,608,838 bytes raw, of which 25 `.br` (919,748) and 25 `.gz` (1,096,232) are siblings the browser does not download together. The payload without those siblings is 4,592,858 bytes (the previous build was 4,827,347 bytes raw across 187 files). Largest payload files:

| File | Raw bytes | What the wire sends |
|---|---:|---|
| `assets/three-B4ExTkAH.js` | 650,627 | brotli, 156,111 |
| `models/soldier/soldier.bin` | 504,280 | brotli, 225,200 (was sent uncompressed, ~504,562 on the wire) |
| `models/soldier/lod0-color.jpg` | 449,609 | unchanged JPEG |
| `assets/world-Dgn8Z3RV.js` | 312,189 | brotli, 92,975 |
| `models/soldier/lod0-normal.jpg` | 249,274 | unchanged JPEG |
| `assets/shared-_qnBS31W.js` | 208,794 | brotli |

There was no music file to compress or to lazy-load then (music was synthesised); the six recorded `.ogg` beds under `client/public/music/` (menu, calm, victory, defeat, lift, final) now ship; five of them stream in play like the other audio (`final`'s file is unused since 2026-12-10). `og-image.jpg` (92,467) is not on the gameplay request list. The dev viewer is not a Vite input. The loadout 3D stage was already a dynamic import.

## Checked and left alone

Soldier textures were not recompressed. A WebP quality-90 re-encode of `lod0-color.jpg` moved pixels (max channel delta 34, mean about 1.7). The normal map moved more (mean about 8, max about 200). Lossless WebP was larger than the JPEG. The JPEGs stay as they are, so the match picture is the same file as before.

Latin woff2 files were not glyph-subset. Chrome already requested only the latin file per face (about 22 KB × 6 faces then; the Archivo/Barlow set now is Archivo latin + latin-ext + vietnamese and Barlow Condensed 700, two fetched per latin page — see the Fonts line above). latin-ext and vietnamese stay, because a callsign may be any letter.

`soldier.bin` shows up twice in the cache-disabled trace above (225,505 bytes each). That is the preload finishing, then `fetch` running after DevTools has disabled the cache. With the cache left on, the same page transfers it once: the preload is 225,500 bytes on the wire and the later `fetch` is `transferSize: 0` (`fromDiskCache`). The six JPEGs are not duplicated in either trace.

On 10 Mbps the match frame is still about 10 s after the menu frame. The bytes are already in by the menu. That gap is CPU and GPU after boot (world build, the scan soldier, shader warm-up), which this pass did not change.
