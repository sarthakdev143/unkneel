// Static hosting and process lifecycle: a temporary dist/ served by the real
// server (MIME types, cache policy, compression, conditional requests, path
// traversal), graceful shutdown in process and through SIGTERM on the CLI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request, createServer } from 'node:http';
import { cp, mkdtemp, mkdir, writeFile, symlink, rm, utimes, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, gzipSync, gunzipSync, constants as zlib } from 'node:zlib';
import WebSocket from 'ws';
import { connect } from 'node:net';
import { startServer, answerClientError } from '../server/index.js';
import { parseRange, createStaticHandler } from '../server/static.js';
import { edgeRoute, EDGE_CACHE } from '../tools/pages-assets.mjs';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { WS_CLOSE, GAME_NAME } from '../shared/constants.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const INDEX = '<!doctype html><html><head><title>BREACHLINE</title></head><body><div id="app"></div></body></html>\n';
const SCRIPT = `export const answer = 42;\n${'// padding so the file is worth compressing\n'.repeat(120)}`;
const SECRET = 'TOP SECRET: this file lives outside dist';

let dir;
let dist;
let server;
let base;
const children = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'unkneel-static-'));
  dist = join(dir, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), INDEX);
  await writeFile(join(dist, 'assets', 'main-C0ffee12.js'), SCRIPT);
  await writeFile(join(dist, 'assets', 'main-C0ffee12.css'), 'body{margin:0}');
  await writeFile(join(dist, 'assets', 'font-AbCd1234.woff2'), Buffer.alloc(2048, 7));
  await writeFile(join(dist, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await mkdir(join(dist, 'music'), { recursive: true });
  await writeFile(join(dist, 'music', 'menu.mp3'), Buffer.from(Array.from({ length: 4096 }, (_, i) => i & 255)));
  await mkdir(join(dist, 'art', 'flyover'), { recursive: true });
  await writeFile(join(dist, 'art', 'flyover', 'drydock.mp4'), Buffer.alloc(8192, 3));
  await mkdir(join(dist, 'models', 'soldier'), { recursive: true });
  await writeFile(join(dist, 'models', 'soldier', 'soldier.bin'), Buffer.alloc(4096, 5));
  await writeFile(join(dist, '.env'), 'HIDDEN=1');
  await writeFile(join(dir, 'secret.txt'), SECRET);
  try {
    await symlink(join(dir, 'secret.txt'), join(dist, 'leak.txt'));
  } catch (err) {
    // Windows refuses symlinks without admin rights or developer mode; the
    // /leak.txt probe then simply finds nothing, which is still the right answer.
    if (err.code !== 'EPERM') throw err;
  }
  server = await startServer({ port: 0, distDir: dist, quiet: true });
  base = `http://127.0.0.1:${server.port}`;
});
after(async () => {
  for (const child of children) child.kill('SIGKILL');
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

/** A request whose path goes out exactly as written (fetch would normalise dot segments). */
function raw(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: server.port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

test('the CSP hashes cover every executable inline script the page ships', async () => {
  const csp = (await raw('/')).headers['content-security-policy'];
  assert.ok(csp.includes("script-src 'self'"), 'script-src is pinned to self plus hashes and named origins');
  assert.ok(!csp.split(';').some((d) => d.trim().startsWith('script-src') && d.includes("'unsafe-inline'")), 'no unsafe-inline scripts: inline boot blocks ride their sha256 hashes');
  // Every executable inline <script> (no src; no non-JS type such as the ld+json data block) in the
  // shipped page must hash into script-src, computed here from the file itself: editing a boot
  // block without updating PAGE_CSP fails this test instead of silently breaking the boot.
  const hashesOf = (html) => {
    const out = [];
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
    let m;
    while ((m = re.exec(html))) {
      const attrs = m[1];
      if (/\bsrc\s*=/.test(attrs)) continue;
      const type = /type\s*=\s*"([^"]*)"/.exec(attrs)?.[1] || '';
      if (type && !/javascript|module|ecmascript/.test(type)) continue;
      out.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
    }
    return out;
  };
  // Served bytes, not source (Tier 6.1): a second temp dist carries the real client/index.html and
  // the real static handler answers GET / — hashes of what players download vs that answer's own CSP.
  const realDir = await mkdtemp(join(tmpdir(), 'unkneel-csp-'));
  const realDist = join(realDir, 'dist');
  const realServer = createServer(createStaticHandler(realDist));
  try {
    await mkdir(realDist, { recursive: true });
    await cp(join(ROOT, 'client', 'index.html'), join(realDist, 'index.html'));
    await new Promise((done) => realServer.listen(0, '127.0.0.1', done));
    const servedRes = await fetch(`http://127.0.0.1:${realServer.address().port}/`);
    const servedCsp = servedRes.headers.get('content-security-policy');
    const fromServed = hashesOf(await servedRes.text());
    assert.ok(fromServed.length >= 2, 'the boot inline scripts were found in the served page');
    for (const hash of fromServed) assert.ok(servedCsp.includes(hash), `${hash} (served index.html) is in its CSP`);
    // A build injects one more inline script (Vite's modulepreload polyfill): when dist/ exists its
    // hashes must be covered too.
    let built = null;
    try { built = await readFile(join(ROOT, 'dist', 'index.html'), 'utf8'); } catch { built = null; }
    if (built) for (const hash of hashesOf(built)) assert.ok(servedCsp.includes(hash), `${hash} (dist/index.html) is in the CSP`);
  } finally {
    await new Promise((done) => realServer.close(done));
    await rm(realDir, { recursive: true, force: true });
  }
});

test('index.html is revalidated, hashed assets are immutable, types are right', async () => {
  const page = await raw('/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  // Security headers: referrer and hardware policies ride every answer; HSTS only over https.
  assert.equal(page.headers['referrer-policy'], 'same-origin');
  assert.equal(page.headers['permissions-policy'], 'camera=(), microphone=(self), geolocation=()', 'microphone=(self): team voice (PROTOCOL 38) may ask same-origin; camera/geolocation stay off');
  assert.equal(page.headers['content-security-policy'], "default-src 'none'; script-src 'self' 'sha256-fP8kXXY2+eM+Dbosp0iHESUI1xjfIvW4G502siZ2zW8=' 'sha256-WD4zQU0h5vwbT5L98MlKJ5x13jJEiwynckhil/+AsM4=' 'sha256-rkaPBzCU7oztJ3ZAhoANVWJS1F5Pe35dqtiXQc+WmhM=' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.clarity.ms; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.google-analytics.com https://*.clarity.ms https://c.bing.com; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' wss://*.workers.dev wss://*.trycloudflare.com https://www.googleapis.com https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.clarity.ms https://c.bing.com; worker-src 'self' blob:; frame-src 'self' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com; manifest-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; frame-ancestors *", 'the full CSP, exactly (server/static.js PAGE_CSP)');
  assert.equal(page.headers['strict-transport-security'], undefined, 'no HSTS on a plain-http request');
  const secure = await raw('/', { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(secure.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains', 'HSTS when the browser used https');
  // CRITIQUE 15.5: on a public DNS host the pin rides even when no https signal survives the proxy
  // config; on loopback/LAN addresses it never would pin a scheme the server does not speak.
  const pub = await raw('/', { headers: { host: 'unkneel.pages.dev' } });
  assert.equal(pub.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains', 'HSTS on a public host even with no forwarded proto');
  for (const host of ['game.local', '192.168.1.5:3000', 'myhost']) {
    const local = await raw('/', { headers: { host } });
    assert.equal(local.headers['strict-transport-security'], undefined, `no HSTS pinning a local address (${host})`);
  }
  assert.equal(page.body.toString(), INDEX);
  assert.equal((await raw('/index.html')).headers['cache-control'], 'no-cache');

  const js = await raw('/assets/main-C0ffee12.js');
  assert.equal(js.status, 200);
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(js.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(js.headers['content-encoding'], undefined, 'no encoding unless the client asks');
  assert.equal(Number(js.headers['content-length']), Buffer.byteLength(SCRIPT));
  assert.equal(js.body.toString(), SCRIPT);
  assert.equal((await raw('/assets/main-C0ffee12.css')).headers['content-type'], 'text/css; charset=utf-8');
  const font = await raw('/assets/font-AbCd1234.woff2', { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(font.headers['content-type'], 'font/woff2');
  assert.equal(font.headers['content-encoding'], undefined, 'fonts are already compressed');
  assert.equal(font.body.length, 2048);
  const icon = await raw('/favicon.svg');
  assert.equal(icon.headers['content-type'], 'image/svg+xml');
  assert.equal(icon.headers['cache-control'], 'public, max-age=3600');
  // Only /assets/ is immutable; every other static file keeps the short cache.
  for (const path of ['/music/menu.mp3', '/art/flyover/drydock.mp4']) {
    const res = await raw(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers['cache-control'], 'public, max-age=3600', `${path} is not immutable`);
  }

  // Deep links and the invite link are the app; a missing asset is a real 404.
  for (const path of ['/?room=ABCDE', '/lobby/ABCDE', '/assets/']) {
    const res = await raw(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.body.toString(), INDEX);
    assert.equal(res.headers['cache-control'], 'no-cache');
  }
  const missing = await raw('/assets/main-0ldHash.js');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(missing.headers['cache-control'], 'no-store', 'an old hash must not be cached as missing');
});

test('the edge and the origin give the same URL the same cache class', async () => {
  const cache = async (path) => (await raw(path)).headers['cache-control'];
  // Hashed build files: one immutable value on both hosts.
  assert.equal(edgeRoute('/assets/main-C0ffee12.js'), 'immutable');
  assert.equal(await cache('/assets/main-C0ffee12.js'), EDGE_CACHE.immutable);
  // Unhashed statics: the same short cache through either public door. A model, a music track or a
  // picture replaced in place is then never fresher through pages.dev than through the Worker, and
  // the first load's ~1,000 media files stay cached for the hour the origin always allowed.
  for (const path of ['/favicon.svg', '/models/soldier/soldier.bin', '/music/menu.mp3', '/art/flyover/drydock.mp4']) {
    assert.equal(EDGE_CACHE[edgeRoute(path)], await cache(path), path);
  }
  // The page is never cached on either host: the edge does not hold it (edgeRoute null), so the
  // forwarder serves it no-store, while the origin revalidates it with its per-origin ETag.
  assert.equal(edgeRoute('/'), null);
  assert.equal(await cache('/'), 'no-cache');
});

test('text responses are compressed on request and decompress to the file', async () => {
  const br = await raw('/assets/main-C0ffee12.js', { headers: { 'accept-encoding': 'gzip, deflate, br' } });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.ok(br.body.length < Buffer.byteLength(SCRIPT) / 4, `brotli is much smaller (${br.body.length} of ${Buffer.byteLength(SCRIPT)} bytes)`);
  assert.equal(brotliDecompressSync(br.body).toString(), SCRIPT);
  const gz = await raw('/assets/main-C0ffee12.js', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(gz.body).toString(), SCRIPT);
  const refused = await raw('/assets/main-C0ffee12.js', { headers: { 'accept-encoding': 'br;q=0, gzip;q=0, identity' } });
  assert.equal(refused.headers['content-encoding'], undefined, 'q=0 means no');
  assert.equal(refused.body.toString(), SCRIPT);
  const tiny = await raw('/assets/main-C0ffee12.css', { headers: { 'accept-encoding': 'br' } });
  assert.equal(tiny.headers['content-encoding'], undefined, 'not worth it for a few bytes');
  // The second request is served from the cached copy and is identical.
  const again = await raw('/assets/main-C0ffee12.js', { headers: { 'accept-encoding': 'br' } });
  assert.ok(again.body.equals(br.body));
  assert.equal(again.headers.etag, br.headers.etag);
});

test('music streams in byte ranges with an audio type', async () => {
  const full = await raw('/music/menu.mp3');
  assert.equal(full.status, 200);
  assert.equal(full.headers['content-type'], 'audio/mpeg');
  assert.equal(full.headers['accept-ranges'], 'bytes');
  assert.equal(full.body.length, 4096);
  assert.equal(Number(full.headers['content-length']), full.body.length);
  const part = await raw('/music/menu.mp3', { headers: { Range: 'bytes=100-199' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-range'], 'bytes 100-199/4096');
  assert.equal(part.body.length, 100);
  assert.equal(Number(part.headers['content-length']), part.body.length);
  assert.equal(part.body[0], 100);
  assert.equal(part.body[99], 199);
  const tail = await raw('/music/menu.mp3', { headers: { Range: 'bytes=-10' } });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers['content-range'], 'bytes 4086-4095/4096');
  assert.equal(tail.body.length, 10);
  assert.equal(Number(tail.headers['content-length']), tail.body.length);
  const open = await raw('/music/menu.mp3', { headers: { Range: 'bytes=4000-' } });
  assert.equal(open.status, 206);
  assert.equal(open.body.length, 96);
  assert.equal(Number(open.headers['content-length']), open.body.length);
  const bad = await raw('/music/menu.mp3', { headers: { Range: 'bytes=5000-' } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers['content-range'], 'bytes */4096');
  // several ranges are not served piecemeal: the whole file goes out
  const multi = await raw('/music/menu.mp3', { headers: { Range: 'bytes=0-1,5-6' } });
  assert.equal(multi.status, 200);
  assert.equal(multi.body.length, 4096);
  assert.equal(Number(multi.headers['content-length']), multi.body.length);
  assert.deepEqual(parseRange('bytes=0-0', 10), { start: 0, end: 0 });
  assert.deepEqual(parseRange('bytes=8-100', 10), { start: 8, end: 9 });
  assert.equal(parseRange('bytes=-0', 10), 'bad');
  assert.equal(parseRange('items=0-1', 10), null);
});

test('a map flyover goes out as video/mp4, in byte ranges (Safari asks for them)', async () => {
  const part = await raw('/art/flyover/drydock.mp4', { headers: { Range: 'bytes=0-1' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-type'], 'video/mp4');
  assert.equal(part.headers['content-range'], 'bytes 0-1/8192');
  assert.equal(part.body.length, 2);
  assert.equal(Number(part.headers['content-length']), part.body.length);
  const full = await raw('/art/flyover/drydock.mp4', { headers: { 'accept-encoding': 'br, gzip' } });
  assert.equal(full.headers['content-encoding'], undefined, 'video is never recompressed');
  assert.equal(full.body.length, 8192);
  assert.equal(Number(full.headers['content-length']), full.body.length);
});

test('HEAD, conditional requests and other methods', async () => {
  const head = await raw('/assets/main-C0ffee12.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(SCRIPT));
  const page = await raw('/');
  assert.ok(page.headers.etag);
  const fresh = await raw('/', { headers: { 'if-none-match': page.headers.etag } });
  assert.equal(fresh.status, 304);
  assert.equal(fresh.body.length, 0);
  assert.equal(fresh.headers['cache-control'], 'no-cache');
  assert.equal((await raw('/', { headers: { 'if-none-match': '"something-else"' } })).status, 200);
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = await raw('/', { method });
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.allow, 'GET, HEAD');
  }
  const plainWs = await raw('/ws');
  assert.equal(plainWs.status, 426, 'the socket endpoint does not serve pages');
  assert.equal(plainWs.headers.upgrade, 'websocket');
  const health = await raw('/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.body.toString(), 'ok');
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal((await raw('/healthz', { method: 'HEAD' })).body.length, 0);
});

test('security and cache headers ride every static response path', async () => {
  const IMMUTABLE = 'public, max-age=31536000, immutable';
  const SHORT = 'public, max-age=3600';
  const page = await raw('/');
  const csp = page.headers['content-security-policy'];
  assert.ok(csp.startsWith("default-src 'none';"), 'fixture: the page CSP the other paths must match');
  const pinned = (res, label, cache) => {
    assert.equal(res.headers['referrer-policy'], 'same-origin', label);
    assert.equal(res.headers['permissions-policy'], 'camera=(), microphone=(self), geolocation=()', label);
    assert.equal(res.headers['content-security-policy'], csp, label);
    assert.equal(res.headers['strict-transport-security'], undefined, `${label}: no HSTS on plain http from loopback`);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', label);
    assert.equal(res.headers['cache-control'], cache, label);
  };

  // 200s: the page revalidates, hashed assets are immutable, everything else keeps the short cache.
  pinned(page, 'index 200', 'no-cache');
  const js = await raw('/assets/main-C0ffee12.js');
  assert.equal(js.status, 200);
  pinned(js, 'hashed asset 200', IMMUTABLE);
  const jsBr = await raw('/assets/main-C0ffee12.js', { headers: { 'accept-encoding': 'br' } });
  assert.equal(jsBr.headers['content-encoding'], 'br', 'fixture: the compressed path was taken');
  pinned(jsBr, 'hashed asset 200 (compressed)', IMMUTABLE);
  const icon = await raw('/favicon.svg');
  pinned(icon, 'regular asset 200', SHORT);

  // 304s keep the cache class and the security headers of their 200.
  for (const [label, path, original, cache] of [
    ['index 304', '/', page, 'no-cache'],
    ['hashed asset 304', '/assets/main-C0ffee12.js', js, IMMUTABLE],
    ['regular asset 304', '/favicon.svg', icon, SHORT],
  ]) {
    assert.ok(original.headers.etag, `${label}: fixture etag`);
    const res = await raw(path, { headers: { 'if-none-match': original.headers.etag } });
    assert.equal(res.status, 304, label);
    assert.equal(res.headers.etag, original.headers.etag, label);
    pinned(res, label, cache);
  }

  // 206s: a partial regular file keeps the short cache; a partial hashed asset stays immutable.
  const part = await raw('/music/menu.mp3', { headers: { Range: 'bytes=0-9' } });
  assert.equal(part.status, 206);
  pinned(part, 'regular asset 206', SHORT);
  const fontPart = await raw('/assets/font-AbCd1234.woff2', { headers: { Range: 'bytes=0-9' } });
  assert.equal(fontPart.status, 206);
  pinned(fontPart, 'hashed asset 206', IMMUTABLE);

  // Plain answers are never stored, and carry the same security headers.
  for (const [label, res, status] of [
    ['healthz 200', await raw('/healthz'), 200],
    ['bad request 400', await raw('/%E0%A4%A'), 400],
    ['method 405', await raw('/', { method: 'POST' }), 405],
    ['websocket 426', await raw('/ws'), 426],
    ['missing asset 404', await raw('/assets/main-0ldHash.js'), 404],
    ['bad range 416', await raw('/music/menu.mp3', { headers: { Range: 'bytes=5000-' } }), 416],
  ]) {
    assert.equal(res.status, status, label);
    pinned(res, label, 'no-store');
  }

  // HSTS joins the same headers whenever the request arrived over https, on every kind of answer.
  const hsts = 'max-age=31536000; includeSubDomains';
  const https = { 'x-forwarded-proto': 'https' };
  assert.equal((await raw('/assets/main-C0ffee12.js', { headers: { ...https, 'if-none-match': js.headers.etag } })).headers['strict-transport-security'], hsts, 'hashed asset 304 over https');
  assert.equal((await raw('/music/menu.mp3', { headers: { ...https, Range: 'bytes=0-9' } })).headers['strict-transport-security'], hsts, '206 over https');
  assert.equal((await raw('/assets/main-0ldHash.js', { headers: https })).headers['strict-transport-security'], hsts, 'plain 404 over https');
});

test('/healthz answers 503 degraded while the account store is failing, so a dead disk is not a green check (7.3)', async () => {
  let degraded = false;
  const srv = createServer(createStaticHandler(dist, { accountsDegraded: () => degraded }));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${srv.address().port}/healthz`;
    const ok = await fetch(url);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'ok');
    degraded = true;
    const bad = await fetch(url);
    assert.equal(bad.status, 503);
    assert.equal(await bad.text(), 'degraded');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('a spare connection left silent is closed without a status; a stalled request gets 408, garbage 400', async () => {
  const fake = (bytesRead, writable = true) => {
    const s = { bytesRead, writable, written: null, destroyed: false };
    s.end = (text) => {
      s.written = text;
    };
    s.destroy = () => {
      s.destroyed = true;
    };
    return s;
  };
  const err = (code) => Object.assign(new Error(code), { code });
  // Chrome's preconnected socket: a status written on it would answer the next page load (a reload showed "400").
  const spare = fake(0);
  answerClientError(err('ERR_HTTP_REQUEST_TIMEOUT'), spare);
  assert.equal(spare.written, null);
  assert.ok(spare.destroyed);
  const stalled = fake(120);
  answerClientError(err('ERR_HTTP_REQUEST_TIMEOUT'), stalled);
  assert.match(stalled.written, /^HTTP\/1\.1 408 /);
  const reset = fake(10);
  answerClientError(err('ECONNRESET'), reset);
  assert.ok(reset.destroyed && reset.written === null);
  const big = fake(9000);
  answerClientError(err('HPE_HEADER_OVERFLOW'), big);
  assert.match(big.written, /^HTTP\/1\.1 431 /);
  const bad = fake(20);
  answerClientError(err('HPE_INVALID_METHOD'), bad);
  assert.match(bad.written, /^HTTP\/1\.1 400 /);
  // And on the real server a malformed request line still gets its 400.
  const reply = await new Promise((done, fail) => {
    const s = connect(server.port, '127.0.0.1');
    let buf = '';
    s.on('data', (d) => (buf += d));
    s.on('close', () => done(buf));
    s.on('error', fail);
    s.write('NOT A REQUEST\r\n\r\n');
  });
  assert.match(reply, /^HTTP\/1\.1 400 /);
});

test('/lan.json tells a browser on this machine where the network reaches the game, and nobody else', async () => {
  const local = await raw('/lan.json', { headers: { host: `localhost:${server.port}` } });
  assert.equal(local.status, 200);
  assert.equal(local.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(local.headers['cache-control'], 'no-store');
  const { lan } = JSON.parse(local.body.toString());
  assert.ok(Array.isArray(lan));
  for (const link of lan) assert.match(link, new RegExp(`^http://[\\d.]+:${server.port}$`));
  // Through a proxy or tunnel (also from loopback), or asked for by another name: not answered.
  assert.equal((await raw('/lan.json', { headers: { host: `localhost:${server.port}`, 'x-forwarded-for': '203.0.113.9' } })).status, 404);
  assert.equal((await raw('/lan.json', { headers: { host: 'game.example.com' } })).status, 404);
});

test('nothing outside dist can be read: dot segments, encodings, dotfiles, symlinks', async () => {
  const attempts = [
    '/../secret.txt',
    '/assets/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2e%2e%2fsecret.txt',
    '/..%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/%2e%2e/%2e%2e/secret.txt',
    '/..%5csecret.txt',
    '/....//secret.txt',
    '/%252e%252e/secret.txt',
    '//secret.txt',
    `/${'../'.repeat(12)}etc/passwd`,
    '/assets/..%2f..%2f..%2f..%2f..%2f..%2fetc%2fpasswd',
    '/leak.txt',
    '/.env',
    '/assets/%00',
    '/secret.txt%00.js',
    '/%E0%A4%A',
  ];
  for (const path of attempts) {
    const res = await raw(path);
    const text = res.body.toString();
    assert.ok(!text.includes('TOP SECRET') && !text.includes('root:') && !text.includes('HIDDEN'), `${path} leaked a file`);
    assert.ok([400, 403, 404].includes(res.status), `${path} -> ${res.status}`);
  }
  // A request for something that is not a WebSocket endpoint cannot upgrade.
  const upgrade = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/assets/main-C0ffee12.js`);
    ws.on('unexpected-response', (req, res) => done(res.statusCode));
    ws.on('error', () => done(0));
    ws.on('open', () => done(101));
  });
  assert.equal(upgrade, 404);
});

test('a server without a built client says so and still serves the game socket', async () => {
  const empty = await startServer({ port: 0, distDir: join(dir, 'no-such-dist'), quiet: true });
  try {
    const res = await fetch(`http://127.0.0.1:${empty.port}/`);
    assert.equal(res.status, 503);
    assert.match(await res.text(), /npm run build/);
    assert.equal((await fetch(`http://127.0.0.1:${empty.port}/healthz`)).status, 200);
    const ws = new WebSocket(`ws://127.0.0.1:${empty.port}/ws`);
    const welcome = await new Promise((done, fail) => {
      ws.on('open', () => ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID })));
      ws.on('message', (data) => done(decode(data)));
      ws.on('error', fail);
    });
    assert.equal(welcome.t, S2C.WELCOME);
    ws.terminate();
  } finally {
    await empty.close();
  }
});

test('close() tells clients the server is going away (4009), ends their rooms and frees the port', async () => {
  const temp = await startServer({ port: 0, distDir: dist, quiet: true });
  const ws = new WebSocket(`ws://127.0.0.1:${temp.port}/ws`);
  const closed = new Promise((done) => ws.on('close', (code) => done(code)));
  await new Promise((done, fail) => {
    ws.on('open', done);
    ws.on('error', fail);
  });
  ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID }));
  ws.send(encode(C2S.CREATE_ROOM, { name: 'Last One', settings: { mapId: 'testrange', botCount: 3 } }));
  ws.send(encode(C2S.START_MATCH));
  await new Promise((done) => {
    ws.on('message', (data) => decode(data)?.t === S2C.MATCH_START && done(undefined));
  });
  assert.equal(temp.rooms.size, 1);
  const match = [...temp.rooms.rooms.values()][0].match;
  await temp.close();
  assert.equal(await closed, WS_CLOSE.SHUTDOWN);
  assert.equal(temp.rooms.size, 0);
  assert.equal(match.ended, true);
  await assert.rejects(fetch(`http://127.0.0.1:${temp.port}/healthz`), 'the port is closed');
  await temp.close(); // idempotent
});

/** Start `node server/index.js` on a free port; resolves once it is listening. */
function startCli(env) {
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const proc = { child, out: '', err: '', port: 0, exited: new Promise((done) => child.on('exit', (code, signal) => done({ code, signal }))) };
  child.stderr.on('data', (d) => {
    proc.err += d;
  });
  proc.listening = new Promise((done, fail) => {
    child.stdout.on('data', (d) => {
      proc.out += d;
      const m = /listening on http:\/\/localhost:(\d+)/.exec(proc.out);
      if (m && !proc.port) {
        proc.port = Number(m[1]);
        done(proc.port);
      }
    });
    child.on('exit', () => fail(new Error(`the server exited before listening: ${proc.err}`)));
  });
  return proc;
}

/** Bytes whose brotli quality 11 and gzip level 9 differ from the server's on-the-fly quality 5 / level 6. */
function variedPayload() {
  let text = '';
  for (let i = 0; i < 180; i++) text += `unkneel load ${i} ${'abc'.repeat(i % 7)} ${(i * 17).toString(36)}\n`;
  return Buffer.from(text);
}

function brotli(raw, quality) {
  return brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: quality, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } });
}

test('build-time brotli and gzip siblings are what the static server sends', async () => {
  const payload = variedPayload();
  const br11 = brotli(payload, 11);
  const br5 = brotli(payload, 5);
  const gz9 = gzipSync(payload, { level: 9 });
  const gz6 = gzipSync(payload, { level: 6 });
  assert.ok(!br11.equals(br5), 'fixture: quality 11 must not equal the on-the-fly quality 5');
  assert.ok(!gz9.equals(gz6), 'fixture: gzip 9 must not equal the on-the-fly level 6');
  const js = join(dist, 'assets', 'pre-Ab12cd34.js');
  await writeFile(js, payload);
  await writeFile(`${js}.br`, br11);
  await writeFile(`${js}.gz`, gz9);
  // A sibling written first, then the file touched, is stale and must not be served.
  const staleRaw = Buffer.concat([payload, Buffer.from('\n/* stale sibling must lose */\n')]);
  const staleName = join(dist, 'assets', 'stale-Ff00aa11.js');
  await writeFile(`${staleName}.br`, brotli(payload, 11));
  await writeFile(staleName, staleRaw);
  await utimes(`${staleName}.br`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));

  const br = await raw('/assets/pre-Ab12cd34.js', { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(br.status, 200);
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.equal(br.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(br.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.ok(br.body.equals(br11), 'the body is the build-time .br sibling, not an on-the-fly recompress');
  assert.ok(brotliDecompressSync(br.body).equals(payload));

  const gz = await raw('/assets/pre-Ab12cd34.js', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(gz.headers.vary, 'Accept-Encoding');
  assert.ok(gz.body.equals(gz9));
  assert.ok(gunzipSync(gz.body).equals(payload));

  const head = await raw('/assets/pre-Ab12cd34.js', { method: 'HEAD', headers: { 'accept-encoding': 'br' } });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(head.headers['content-encoding'], 'br');
  assert.equal(Number(head.headers['content-length']), br11.length);

  const fresh = await raw('/assets/pre-Ab12cd34.js', { headers: { 'if-none-match': br.headers.etag, 'accept-encoding': 'br' } });
  assert.equal(fresh.status, 304);
  assert.equal(fresh.body.length, 0);
  assert.equal(fresh.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(fresh.headers.etag, br.headers.etag);

  const sidecar = await raw('/assets/pre-Ab12cd34.js.br', { headers: { 'accept-encoding': 'br' } });
  assert.equal(sidecar.status, 404, 'a .br sibling is not its own URL while the plain file exists');
  const sidecarGz = await raw('/assets/pre-Ab12cd34.js.gz');
  assert.equal(sidecarGz.status, 404);

  // The rendered page ignores a precompressed template and stays revalidated.
  await writeFile(join(dist, 'index.html.br'), brotli(Buffer.from('NOT THE PAGE'), 11));
  const page = await raw('/', { headers: { 'accept-encoding': 'br' } });
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal(page.headers['content-encoding'], undefined, 'the test page is under the compress threshold');
  assert.equal(page.body.toString(), INDEX);

  const plainName = join(dist, 'assets', 'plain-Ee99ff00.js');
  await writeFile(plainName, payload);
  const onthefly = await raw('/assets/plain-Ee99ff00.js', { headers: { 'accept-encoding': 'br' } });
  assert.equal(onthefly.headers['content-encoding'], 'br');
  assert.ok(onthefly.body.equals(br5), 'no sibling: still the on-the-fly brotli');

  const bin = Buffer.from(payload);
  await mkdir(join(dist, 'models'), { recursive: true });
  await writeFile(join(dist, 'models', 'pack.bin'), bin);
  const packed = await raw('/models/pack.bin', { headers: { 'accept-encoding': 'br' } });
  assert.equal(packed.status, 200);
  assert.equal(packed.headers['content-encoding'], 'br');
  assert.equal(packed.headers.vary, 'Accept-Encoding');
  assert.ok(brotliDecompressSync(packed.body).equals(bin), '.bin is compressible');

  const stale = await raw('/assets/stale-Ff00aa11.js', { headers: { 'accept-encoding': 'br' } });
  assert.equal(stale.headers['content-encoding'], 'br');
  assert.ok(!stale.body.equals(brotli(payload, 11)), 'an older sibling is not the body');
  assert.ok(brotliDecompressSync(stale.body).equals(staleRaw));
});

test('writePrecompressed writes a q11 brotli sibling (never .gz) next to compressible files', async () => {
  const { writePrecompressed } = await import('../server/precompress.js');
  const root = await mkdtemp(join(tmpdir(), 'unkneel-pre-'));
  try {
    const payload = Buffer.concat(Array.from({ length: 210 }, variedPayload)); // ~1.13 MB, over the 1 MiB sibling floor (raised 2026-12-28 from 512 KiB, where three.js 657,759 B kept the last sibling)
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'models'), { recursive: true });
    await writeFile(join(root, 'assets', 'app.js'), payload);
    await writeFile(join(root, 'models', 'soldier.bin'), payload);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>x</title>');
    await writeFile(join(root, 'site.webmanifest'), '{"name":"x"}');
    await writeFile(join(root, 'assets', 'tiny.js'), 'export const n = 1;\n');
    // The build-time sibling floor is 1 MiB (docs/CONTRACT.md, server/precompress.js):
    // a file at the server's 1 KiB on-the-fly serving floor still gets no sibling.
    await writeFile(join(root, 'assets', 'mid.js'), payload.subarray(0, 1024));
    await writeFile(join(root, 'already.js.br'), Buffer.from('leave me'));
    // A file that is gzip already (the world assets, CONTRACT 9.7) gains nothing from siblings.
    await writeFile(join(root, 'assets', 'world-x-mesh.bin'), gzipSync(payload));
    const n = await writePrecompressed(root);
    assert.equal(n, 2);
    const fs = await import('node:fs/promises');
    const br = await fs.readFile(join(root, 'assets', 'app.js.br'));
    assert.ok(brotliDecompressSync(br).equals(payload));
    assert.ok(br.equals(brotli(payload, 11)), 'brotli quality 11');
    await assert.rejects(fs.stat(join(root, 'assets', 'app.js.gz')), 'no gzip sibling: the server compresses on the fly');
    assert.ok(brotliDecompressSync(await fs.readFile(join(root, 'models', 'soldier.bin.br'))).equals(payload));
    await assert.rejects(fs.stat(join(root, 'index.html.br')));
    await assert.rejects(fs.stat(join(root, 'site.webmanifest.gz')));
    await assert.rejects(fs.stat(join(root, 'assets', 'tiny.js.br')));
    await assert.rejects(fs.stat(join(root, 'assets', 'mid.js.br')), 'a 1 KiB file is below the 1 MiB sibling floor');
    assert.equal((await fs.readFile(join(root, 'already.js.br'))).toString(), 'leave me');
    await assert.rejects(fs.stat(join(root, 'assets', 'world-x-mesh.bin.br')));
    await assert.rejects(fs.stat(join(root, 'assets', 'world-x-mesh.bin.gz')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the CLI logs one line per lifecycle event, refuses a busy port and stops cleanly on SIGTERM', {
  skip: process.platform === 'win32' ? 'Windows delivers no SIGTERM: kill() ends the process outright' : false,
}, async () => {
  // A SESSION_SECRET at hand, so production (NODE_ENV unset is production since the security
  // hardening) does not warn on stderr that it generated one into the data folder
  // (server/accounts/tokens.js loadSecret): the `err === ''` assert below reads a clean
  // stderr, not that warning.
  const secretEnv = { SESSION_SECRET: 'unkneel-cli-test-session-secret-0123456789' };
  const proc = startCli({ PORT: '0', ...secretEnv });
  const port = await proc.listening;
  assert.match(proc.out, new RegExp(String.raw`^\[server\] \d\d:\d\d:\d\d ${GAME_NAME} \S+ listening on http://localhost:\d+ \(maps: .*testrange.*; bots: (on|off)\)$`, 'm'));

  const busy = startCli({ PORT: String(port), ...secretEnv });
  busy.listening.catch(() => {});
  const refused = await busy.exited;
  assert.equal(refused.code, 1);
  assert.match(busy.err, /already in use/);
  assert.ok(!/at .*\(.*:\d+:\d+\)/.test(busy.err), 'a readable message, not a stack trace');

  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const closed = new Promise((done) => ws.on('close', (code) => done(code)));
  await new Promise((done, fail) => {
    ws.on('open', done);
    ws.on('error', fail);
  });
  ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID }));
  ws.send(encode(C2S.CREATE_ROOM, { name: 'Operator', settings: { mapId: 'testrange', botCount: 2 } }));
  ws.send(encode(C2S.START_MATCH));
  await new Promise((done) => {
    ws.on('message', (data) => decode(data)?.t === S2C.MATCH_START && done(undefined));
  });
  await new Promise((done) => setTimeout(done, 400));
  proc.child.kill('SIGTERM');
  const exit = await proc.exited;
  assert.equal(exit.code, 0, `a clean exit (stderr: ${proc.err})`);
  assert.equal(await closed, WS_CLOSE.SHUTDOWN);
  const lines = proc.out.trim().split('\n');
  assert.ok(lines.every((l) => /^\[server\] \d\d:\d\d:\d\d \S/.test(l)), 'every line is tagged and stamped');
  assert.ok(lines.some((l) => /room [A-Z0-9]{5} opened by "Operator"/.test(l)));
  assert.ok(lines.some((l) => /match #\d+ started \(tdm on testrange, 1 human, 2 bots\)/.test(l)));
  assert.ok(lines.some((l) => /SIGTERM received, closing 1 room/.test(l)));
  assert.ok(lines.some((l) => /room [A-Z0-9]{5} closed/.test(l)));
  assert.match(lines[lines.length - 1], /stopped$/);
  assert.ok(lines.length <= 12, `lifecycle only, nothing per tick (${lines.length} lines for a match that ran 24 ticks or more)`);
  assert.equal(proc.err, '');
});
