// tools/pages-assets.mjs: which paths Cloudflare's edge may answer for the public link (edgeRoute,
// also run inside the generated _worker.js), which files of dist/ the Pages deployment holds, and
// their upload. The network side is stubbed here; tests/tools-public-link.test.js runs the Worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { edgeRoute, EDGE_CACHE, assetKey, distVersion, collectAssets, planBuckets, uploadAssets } from '../tools/pages-assets.mjs';

test('hashed build files are immutable at the edge; other static files keep the origin\'s short cache', () => {
  assert.equal(edgeRoute('/assets/main-CIkSWdkj.js'), 'immutable');
  assert.equal(edgeRoute('/assets/shell-DWZV_xPY.css'), 'immutable');
  assert.equal(edgeRoute('/assets/archivo-latin-wdth-wght-normal-DY7AcnAa.woff2'), 'immutable');
  for (const p of ['/models/soldier/soldier.bin', '/models/soldier/lod0-color.jpg', '/art/menu.webp', '/art/flyover/drydock.mp4',
    '/art/arsenal/kr7.webp', '/audio/ui-click-1.webm', '/audio/LICENSES.md', '/brand/logo-mark.svg', '/keyart/drydock.webp',
    '/licenses/archivo-OFL.txt', '/music/track-1.mp3', '/favicon.svg', '/apple-touch-icon.png', '/icon-512.png', '/keyart.webp', '/og-image.jpg']) {
    assert.equal(edgeRoute(p), 'short', p);
  }
  assert.equal(EDGE_CACHE.immutable, 'public, max-age=31536000, immutable');
  // The origin's SHORT (server/static.js): tests/server-static.test.js holds the two equal.
  assert.equal(EDGE_CACHE.short, 'public, max-age=3600');
});

test('pages, filled-in files, config and everything dynamic always come from the game server', () => {
  for (const p of ['/', '/index.html', '/INDEX.HTML', '/licenses/', '/licenses/index.html', '/site.webmanifest', '/robots.txt', '/sitemap.xml',
    '/music/manifest.json', '/lan.json', '/healthz', '/ws', '/api/profile', '/api/auth/google', '/api/x.png', '/r/ABC123',
    '/assets/main-CIkSWdkj.js.br', '/assets/main-CIkSWdkj.js.gz', '/models/soldier/', '/assets/', '/some/page', '/room/abc.png']) {
    assert.equal(edgeRoute(p), null, p);
  }
});

test('odd paths are left to the game server, which rejects them its own way', () => {
  for (const p of ['/.env', '/assets/.hidden.js', '/assets/../index.html', '/assets//main.js', '//assets/main.js', '/assets/main.js.',
    '/assets/ma%20in.js', '/assets/main.JS', '/art/menu.webp::$DATA', '/art\\menu.webp', 'assets/main.js', '', null, undefined, 42]) {
    assert.equal(edgeRoute(/** @type {any} */ (p)), null, String(p));
  }
});

test('edgeRoute is self-contained, so the Worker can carry its source', () => {
  const copy = new Function(`return (${edgeRoute.toString()})`)();
  for (const p of ['/assets/a-1.js', '/art/menu.webp', '/index.html', '/ws', '/music/manifest.json']) assert.equal(copy(p), edgeRoute(p), p);
});

test('an asset key is 32 hex characters and changes with the bytes and the extension', () => {
  const a = assetKey(Buffer.from('soldier'), 'bin');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(assetKey(Buffer.from('soldier'), 'bin'), a);
  assert.notEqual(assetKey(Buffer.from('soldier!'), 'bin'), a);
  assert.notEqual(assetKey(Buffer.from('soldier'), 'jpg'), a);
});

function makeDist() {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-dist-'));
  const put = (rel, body) => {
    const file = join(dir, ...rel.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, body);
  };
  put('index.html', '<!doctype html><html><head></head></html>');
  put('site.webmanifest', '{"name":"__GAME_NAME__"}');
  put('assets/main-AAAA1111.js', 'console.log(1)');
  put('assets/main-AAAA1111.js.br', 'br');
  put('assets/main-AAAA1111.js.gz', 'gz');
  put('models/soldier/soldier.bin', Buffer.alloc(300, 7));
  put('art/menu.webp', 'webp');
  put('music/manifest.json', '{}');
  put('licenses/index.html', '<html></html>');
  put('licenses/archivo-OFL.txt', 'OFL');
  put('.hidden', 'x');
  put('favicon.svg', '<svg/>');
  return { dir, put };
}

test('the deployment holds exactly the files edgeRoute serves, keyed by content', async () => {
  const { dir } = makeDist();
  try {
    const set = await collectAssets(dir);
    assert.ok(set);
    assert.deepEqual(set.files.map((f) => f.path).sort(), ['/art/menu.webp', '/assets/main-AAAA1111.js', '/favicon.svg', '/licenses/archivo-OFL.txt', '/models/soldier/soldier.bin']);
    const bin = set.files.find((f) => f.path === '/models/soldier/soldier.bin');
    assert.equal(bin.size, 300);
    assert.equal(bin.contentType, 'application/octet-stream');
    assert.equal(set.files.find((f) => f.path === '/assets/main-AAAA1111.js').contentType, 'text/javascript; charset=utf-8');
    assert.equal(set.version, await distVersion(dir));
    for (const f of set.files) assert.match(f.hash, /^[0-9a-f]{32}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the dist version follows index.html; no build, no version and no file set', async () => {
  const { dir, put } = makeDist();
  try {
    const v1 = await distVersion(dir);
    assert.match(v1, /^\d+-\d+$/);
    put('index.html', '<!doctype html><html><head><script src="/assets/main-BBBB2222.js"></script></head></html>');
    utimesSync(join(dir, 'index.html'), new Date(), new Date(Date.now() + 5000));
    assert.notEqual(await distVersion(dir), v1);
    rmSync(join(dir, 'index.html'));
    assert.equal(await distVersion(dir), null);
    assert.equal(await collectAssets(dir), null);
    assert.equal(await distVersion(join(dir, 'missing')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a build that changes while it is read is refused, not deployed half old and half new', async () => {
  const { dir, put } = makeDist();
  try {
    await assert.rejects(collectAssets(dir, {
      onRead: () => {
        put('index.html', '<!doctype html><html><head><script src="/assets/main-CCCC3333.js"></script></head></html>');
        utimesSync(join(dir, 'index.html'), new Date(), new Date(Date.now() + 9000));
      },
    }), /changed while it was read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buckets stay under the byte limit, and a file bigger than it goes alone', () => {
  const files = [10, 20, 30, 100, 5].map((size, i) => ({ path: `/f${i}`, size }));
  const buckets = planBuckets(files, 40);
  for (const b of buckets) assert.ok(b.length === 1 || b.reduce((n, f) => n + f.size, 0) <= 40, JSON.stringify(b));
  assert.deepEqual(buckets.flat().map((f) => f.path).sort(), files.map((f) => f.path).sort());
  assert.ok(buckets.some((b) => b.length === 1 && b[0].size === 100));
});

/** A stand-in for the Cloudflare API: records every call, answers per route. */
function fakeApi({ missing = (hashes) => hashes, failUpload = 0 } = {}) {
  const calls = [];
  const jwt = `x.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')}.y`;
  let uploadFailures = failUpload;
  const ok = (result) => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    const path = String(url).replace('https://api.cloudflare.com/client/v4', '');
    const auth = new Headers(init.headers).get('Authorization');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ path, method: init.method || 'GET', auth, body });
    if (path.endsWith('/upload-token')) return ok({ jwt });
    if (path === '/pages/assets/check-missing') return ok(missing(body.hashes));
    if (path === '/pages/assets/upload') {
      if (uploadFailures-- > 0) return new Response(JSON.stringify({ success: false, errors: [{ code: 8000000, message: 'upload failed' }] }), { status: 500 });
      return ok(null);
    }
    if (path === '/pages/assets/upsert-hashes') return ok(true);
    return new Response('{}', { status: 404 });
  };
  return { calls, fetchImpl, jwt };
}

test('only the files the project lacks are uploaded, with the upload token, and the manifest names every file', async () => {
  const { dir } = makeDist();
  try {
    const set = await collectAssets(dir);
    const have = new Set(set.files.filter((f) => f.path !== '/art/menu.webp').map((f) => f.hash));
    const api = fakeApi({ missing: (hashes) => hashes.filter((h) => !have.has(h)) });
    const creds = { token: 'ACCOUNT-TOKEN-SECRET', account: 'acc1' };
    const lines = [];
    const out = await uploadAssets(creds, 'unkneel', set.files, { fetchImpl: api.fetchImpl, log: { log: (m) => lines.push(m), error: (m) => lines.push(m) } });
    assert.deepEqual(out.manifest, Object.fromEntries(set.files.map((f) => [f.path, f.hash])));
    assert.equal(out.uploaded, 1);
    const uploads = api.calls.filter((c) => c.path === '/pages/assets/upload');
    assert.equal(uploads.length, 1);
    assert.deepEqual(uploads[0].body.map((p) => p.key), [set.files.find((f) => f.path === '/art/menu.webp').hash]);
    assert.equal(Buffer.from(uploads[0].body[0].value, 'base64').toString(), 'webp');
    assert.equal(uploads[0].body[0].base64, true);
    assert.equal(uploads[0].body[0].metadata.contentType, 'image/webp');
    // The account token only fetches the upload token; the asset endpoints get the upload token.
    for (const c of api.calls) assert.equal(c.auth, c.path.endsWith('/upload-token') ? 'Bearer ACCOUNT-TOKEN-SECRET' : `Bearer ${api.jwt}`, c.path);
    assert.ok(api.calls.some((c) => c.path === '/pages/assets/upsert-hashes'));
    assert.ok(!lines.join('\n').includes('ACCOUNT-TOKEN-SECRET') && !lines.join('\n').includes(api.jwt), 'no secret is logged');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed bucket is retried, and an upload that keeps failing throws', async () => {
  const { dir } = makeDist();
  try {
    const set = await collectAssets(dir);
    const creds = { token: 't', account: 'a' };
    const flaky = fakeApi({ failUpload: 1 });
    await uploadAssets(creds, 'unkneel', set.files, { fetchImpl: flaky.fetchImpl, backoffMs: 1 });
    assert.equal(flaky.calls.filter((c) => c.path === '/pages/assets/upload').length, 2);
    const broken = fakeApi({ failUpload: 99 });
    await assert.rejects(uploadAssets(creds, 'unkneel', set.files, { fetchImpl: broken.fetchImpl, backoffMs: 1 }), /upload failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file that changed after it was read is never sent under the old key', async () => {
  const { dir, put } = makeDist();
  try {
    const set = await collectAssets(dir);
    put('art/menu.webp', 'a newer picture');
    const api = fakeApi();
    await assert.rejects(uploadAssets({ token: 't', account: 'a' }, 'unkneel', set.files, { fetchImpl: api.fetchImpl, backoffMs: 1 }), /\/art\/menu\.webp changed after it was read/);
    assert.equal(api.calls.filter((c) => c.path === '/pages/assets/upload').length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
