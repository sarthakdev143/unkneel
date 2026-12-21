// tools/public-link.mjs: the parts that decide what goes public (the tunnel it finds, the VPC
// service and Worker it deploys, the static files its Pages deployment holds, the .env it reads).
// The generated Workers are executed here with fetch, env.ASSETS and env.GUEST stubbed (HTMLRewriter
// is stubbed too, to prove neither rewrites pages); the Cloudflare API is stubbed too. The live
// network side is exercised by hand (CONTRACT 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vpcWorkerSource, pagesWorkerSource, deployWorker, ensureVpcService, findNamedTunnel, parseEnv, createWatchdog, pagesDeployForm, deployPages, prepareAssets, distAction, retryDelay, createFrontDoor, parseArgs } from '../tools/public-link.mjs';
import { collectAssets } from '../tools/pages-assets.mjs';
import { MIME_TYPES } from '../server/static.js';

/** The workers.dev address Pages proxies to (the Worker deployWorker returns). */
const TARGET = 'https://unkneel.sarthak-fathom.workers.dev';

test('without static files the Pages deployment is the plain forwarder to the Worker', async () => {
  const form = pagesDeployForm(TARGET);
  assert.equal(form.get('manifest'), '{}', 'every request goes to _worker.js');
  assert.equal(form.get('branch'), 'main', 'the production branch, so unkneel.pages.dev serves it');
  assert.equal(await form.get('_worker.js').text(), pagesWorkerSource(TARGET));
  assert.throws(() => pagesDeployForm('https://evil.example.com'), /not a workers\.dev address/);
});

test('with static files the deployment carries their manifest and the Worker that serves them from the edge', async () => {
  const manifest = { '/assets/main-AAAA1111.js': '0123456789abcdef0123456789abcdef' };
  const form = pagesDeployForm(TARGET, { manifest, branch: 'cdn-preview' });
  assert.deepEqual(JSON.parse(String(form.get('manifest'))), manifest);
  assert.equal(form.get('branch'), 'cdn-preview');
  assert.equal(await form.get('_worker.js').text(), pagesWorkerSource(TARGET, { edge: true }));
  assert.notEqual(pagesWorkerSource(TARGET, { edge: true }), pagesWorkerSource(TARGET));
  assert.throws(() => pagesDeployForm(TARGET, { branch: 'bad branch!' }), /branch/);
});

/** Loads a generated Worker as a module. */
async function loadWorker(src) {
  return (await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`)).default;
}

/**
 * Runs one request through a generated Worker. `assets` answers env.ASSETS (omit when the source
 * has no edge), `origin` answers the Pages proxy's fetch to the Worker, `guest` answers the VPC
 * Worker's env.GUEST.fetch. Everything is recorded.
 */
async function run(worker, path, { method = 'GET', headers = {}, body, assets, origin, guest } = {}) {
  const seen = { assets: [], origin: [], guest: [], prepends: [] };
  const realFetch = globalThis.fetch;
  const realRewriter = globalThis.HTMLRewriter;
  globalThis.fetch = async (target, init) => {
    seen.origin.push({ url: String(target), init });
    return origin ? origin(String(target), init) : new Response('origin body', { headers: { 'Content-Type': 'application/octet-stream' } });
  };
  globalThis.HTMLRewriter = class {
    constructor() {
      this.rules = [];
    }
    on(selector, handlers) {
      this.rules.push([selector, handlers]);
      return this;
    }
    transform(res) {
      for (const [selector, handlers] of this.rules) if (selector === 'head') handlers.element({ prepend: (html) => seen.prepends.push(html) });
      return res;
    }
  };
  try {
    const env = {
      ...(assets ? { ASSETS: { fetch: async (req) => { seen.assets.push(req); return assets(req); } } } : {}),
      GUEST: { fetch: async (target, init) => { seen.guest.push({ url: String(target), init }); return guest ? guest(String(target), init) : new Response('guest body', { headers: { 'Content-Type': 'text/plain' } }); } },
    };
    const res = await worker.fetch(new Request(`https://unkneel.pages.dev${path}`, { method, headers: { 'CF-Connecting-IP': '203.0.113.7', ...headers }, body }), env);
    return { res, seen };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.HTMLRewriter = realRewriter;
  }
}

/** What Pages' ASSETS answers for a file it holds (its own headers included). */
const pagesHit = (body = 'edge body', extra = {}) => () => new Response(body, {
  status: 200,
  headers: { 'Content-Type': 'application/javascript', ETag: '"edge-etag"', 'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=0, must-revalidate', ...extra },
});
const pagesMiss = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });

test('a static file the deployment holds comes from the edge, with the game server\'s headers', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  const js = await run(worker, '/assets/main-AAAA1111.js', { assets: pagesHit('console.log(1)') });
  assert.equal(js.seen.origin.length, 0, 'the tunnel is not used');
  assert.equal(js.seen.assets.length, 1);
  assert.equal(js.res.status, 200);
  assert.equal(await js.res.text(), 'console.log(1)');
  assert.equal(js.res.headers.get('Content-Type'), MIME_TYPES['.js']);
  assert.equal(js.res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(js.res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(js.res.headers.get('ETag'), '"edge-etag"');
  assert.equal(js.res.headers.get('X-Unkneel-Edge'), '1');
  assert.equal(js.res.headers.get('Access-Control-Allow-Origin'), null, 'no header the game server does not send');
  assert.equal(js.res.headers.get('Referrer-Policy'), null);

  const bin = await run(worker, '/models/soldier/soldier.bin', { assets: pagesHit('bin') });
  assert.equal(bin.seen.origin.length, 0);
  assert.equal(bin.res.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(bin.res.headers.get('Cache-Control'), 'public, max-age=3600', 'unhashed files keep the origin\'s short cache');
  const webm = await run(worker, '/audio/ui-click-1.webm', { assets: pagesHit('w', { 'Content-Type': 'video/webm' }) });
  assert.equal(webm.res.headers.get('Content-Type'), MIME_TYPES['.webm'], 'the game server\'s type, not Pages\' guess');
});

test('the Worker carries the game server\'s content types', () => {
  const src = pagesWorkerSource(TARGET, { edge: true });
  assert.ok(src.includes(`const MIME = ${JSON.stringify(MIME_TYPES)};`));
});

test('a byte range goes to the game server, except the whole file from the start', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  // Pages' ASSETS answers any Range with the whole file (200). That is a valid answer to "bytes=0-"
  // (how Chrome and Firefox open a <video>), but Safari's "bytes=0-1" probe needs a real 206: the
  // game server's, as before.
  const whole = await run(worker, '/art/flyover/drydock.mp4', { headers: { Range: 'bytes=0-' }, assets: pagesHit('mp4', { 'Content-Type': 'video/mp4' }) });
  assert.equal(whole.seen.assets.length, 1);
  assert.equal(whole.seen.origin.length, 0);
  assert.equal(whole.res.status, 200);
  assert.equal(whole.res.headers.get('Content-Type'), 'video/mp4');
  for (const range of ['bytes=0-1', 'bytes=0-99', 'bytes=100-', 'bytes=-500', 'bytes=0-1,5-9']) {
    const part = await run(worker, '/art/flyover/drydock.mp4', {
      headers: { Range: range },
      assets: pagesHit('mp4'),
      origin: () => new Response('x', { status: 206, headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-0/8228529' } }),
    });
    assert.equal(part.seen.assets.length, 0, range);
    assert.equal(part.seen.origin.length, 1, range);
    assert.equal(new Headers(part.seen.origin[0].init.headers).get('Range'), range, range);
    assert.equal(part.res.status, 206, range);
  }
});

test('revalidation answered by the edge passes through', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  const same = await run(worker, '/art/menu.webp', { headers: { 'If-None-Match': '"edge-etag"' }, assets: () => new Response(null, { status: 304, headers: { ETag: '"edge-etag"' } }) });
  assert.equal(same.res.status, 304);
  assert.equal(same.res.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(same.seen.origin.length, 0);
});

test('a miss at the edge goes through the tunnel exactly as before', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  const originRes = new Response('from the laptop', { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  for (const assets of [pagesMiss, () => { throw new Error('ASSETS down'); }, () => new Response('<html>spa</html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    () => new Response(null, { status: 308, headers: { Location: '/assets/x' } }), () => new Response('?', { status: 500 })]) {
    const { res, seen } = await run(worker, '/assets/main-NEW22222.js?v=1', { assets, origin: () => originRes });
    assert.equal(seen.assets.length, 1);
    assert.equal(seen.origin.length, 1);
    assert.equal(seen.origin[0].url, `${TARGET}/assets/main-NEW22222.js?v=1`);
    const h = new Headers(seen.origin[0].init.headers);
    assert.equal(h.get('X-Forwarded-Host'), 'unkneel.pages.dev');
    assert.equal(h.get('X-Forwarded-Proto'), 'https');
    assert.equal(h.get('X-Forwarded-For'), '203.0.113.7');
    assert.equal(res, originRes, 'the server\'s answer, untouched');
  }
});

test('pages, the API, the socket and the files the server makes never touch the edge', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  const html = () => new Response('<!doctype html><html><head></head></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"v-1"' } });
  for (const path of ['/', '/index.html', '/?room=ABC', '/licenses/', '/licenses/index.html']) {
    const { res, seen } = await run(worker, path, { assets: pagesHit(), origin: html });
    assert.equal(seen.assets.length, 0, path);
    assert.equal(seen.origin.length, 1, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', path);
    assert.equal(res.headers.get('ETag'), null, path);
    assert.deepEqual(seen.prepends, [], `${path}: the Worker names no tunnel in the page (no meta)`);
  }
  for (const path of ['/site.webmanifest', '/robots.txt', '/sitemap.xml', '/music/manifest.json', '/healthz', '/lan.json', '/api/profile', '/r/ABC123']) {
    const { seen } = await run(worker, path, { assets: pagesHit() });
    assert.equal(seen.assets.length, 0, path);
    assert.equal(seen.origin.length, 1, path);
  }
  const ws = await run(worker, '/ws', { headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'X-Forwarded-For': '198.51.100.99' }, assets: pagesHit() });
  assert.equal(ws.seen.assets.length, 0, 'an upgrade never touches ASSETS/static: it falls through to the forwarder');
  assert.equal(ws.seen.origin[0].url, `${TARGET}/ws`, 'the upgrade is proxied to the tunnel');
  assert.equal(ws.seen.origin[0].init.method, 'GET');
  assert.equal(new Headers(ws.seen.origin[0].init.headers).get('Upgrade'), 'websocket', 'the upgrade goes through');
  // A spoofed browser X-Forwarded-For is overwritten with the edge's CF-Connecting-IP, so
  // [clientIP, edgeIP] after the tunnel appends is what PROXY_HOPS=2 reads (CONTRACT 4).
  assert.equal(new Headers(ws.seen.origin[0].init.headers).get('X-Forwarded-For'), '203.0.113.7', 'the spoofed XFF is overwritten');
  const post = await run(worker, '/api/auth/google', { method: 'POST', body: '{"credential":"x"}', headers: { 'Content-Type': 'application/json' }, assets: pagesHit() });
  assert.equal(post.seen.assets.length, 0);
  assert.equal(post.seen.origin[0].init.method, 'POST');
  assert.ok(post.seen.origin[0].init.body, 'the body goes through');
  // Only GET and HEAD of a static path are asked of the edge; an upgrade never is.
  const odd = await run(worker, '/assets/main-AAAA1111.js', { method: 'POST', body: 'x', assets: pagesHit() });
  assert.equal(odd.seen.assets.length, 0);
  const up = await run(worker, '/assets/main-AAAA1111.js', { headers: { Upgrade: 'websocket' }, assets: pagesHit() });
  assert.equal(up.seen.assets.length, 0);
  const head = await run(worker, '/assets/main-AAAA1111.js', { method: 'HEAD', assets: () => new Response(null, { status: 200, headers: { 'Content-Type': 'application/javascript' } }) });
  assert.equal(head.seen.assets.length, 1);
  assert.equal(head.seen.origin.length, 0);
});

test('the plain Pages forwarder and the VPC Worker never ask the edge', async () => {
  const plain = await loadWorker(pagesWorkerSource(TARGET));
  const a = await run(plain, '/assets/main-AAAA1111.js', { assets: pagesHit() });
  assert.equal(a.seen.assets.length, 0);
  assert.equal(a.seen.origin.length, 1);
  assert.equal(a.seen.origin[0].url, `${TARGET}/assets/main-AAAA1111.js`);
  // The VPC Worker has no edge at all: everything goes through env.GUEST to the server.
  const vpc = await loadWorker(vpcWorkerSource());
  const b = await run(vpc, '/assets/main-AAAA1111.js', { assets: pagesHit() });
  assert.equal(b.seen.assets.length, 0);
  assert.equal(b.seen.guest.length, 1);
  assert.equal(b.seen.guest[0].url, 'http://guest.internal/assets/main-AAAA1111.js');
});

test('an unreachable origin still shows the restarting page, while the edge keeps serving files', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  const down = await run(worker, '/', { assets: pagesHit(), origin: () => new Response('', { status: 530 }) });
  assert.equal(down.res.status, 503);
  assert.match(await down.res.text(), /restarting/);
  const file = await run(worker, '/art/menu.webp', { assets: pagesHit('webp'), origin: () => new Response('', { status: 530 }) });
  assert.equal(file.res.status, 200);
  // The VPC Worker: a 52x from the tunnel side, or a failed binding fetch, is the same page.
  const vpc = await loadWorker(vpcWorkerSource());
  const vdown = await run(vpc, '/', { guest: () => new Response('', { status: 529 }) });
  assert.equal(vdown.res.status, 503);
  const vthrow = await run(vpc, '/', { guest: () => { throw new Error('target_not_found'); } });
  assert.equal(vthrow.res.status, 503);
  assert.match(await vthrow.res.text(), /restarting/);
});

/** A Cloudflare API stand-in for deployPages: projects, upload token, assets, deployments. */
function fakeCloudflare({ failUpload = false } = {}) {
  const calls = [];
  const deployments = [];
  const jwt = `x.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')}.y`;
  const ok = (result) => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    const path = String(url).replace('https://api.cloudflare.com/client/v4', '');
    calls.push({ path, method: init.method || 'GET' });
    if (path === '/accounts/acc1/pages/projects/unkneel') return ok({ name: 'unkneel', subdomain: 'unkneel.pages.dev' });
    if (path.endsWith('/upload-token')) return ok({ jwt });
    if (path === '/pages/assets/check-missing') return ok(JSON.parse(init.body).hashes);
    if (path === '/pages/assets/upload') return failUpload ? new Response(JSON.stringify({ success: false, errors: [{ code: 1, message: 'nope' }] }), { status: 500 }) : ok(null);
    if (path === '/pages/assets/upsert-hashes') return ok(true);
    if (path === '/accounts/acc1/pages/projects/unkneel/deployments') {
      deployments.push(init.body);
      return ok({ id: 'd1', url: 'https://d1.unkneel.pages.dev', aliases: ['https://cdn-preview.unkneel.pages.dev'] });
    }
    return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: 'no route' }] }), { status: 404 });
  };
  return { calls, deployments, fetchImpl };
}

function tinyDist() {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-pl-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<html><head></head></html>');
  writeFileSync(join(dir, 'assets', 'main-AAAA1111.js'), 'console.log(1)');
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
  return dir;
}

test('prepareAssets uploads the build; deployPages then deploys it with the edge Worker, uploading nothing', async () => {
  const dir = tinyDist();
  const cf = fakeCloudflare();
  try {
    const creds = { token: 'SECRET', account: 'acc1' };
    const set = await prepareAssets(creds, 'unkneel', dir, { fetchImpl: cf.fetchImpl, log: { log() {} } });
    assert.equal(set.files, 2);
    assert.equal(set.version, (await collectAssets(dir)).version);
    assert.deepEqual(Object.keys(set.manifest).sort(), ['/assets/main-AAAA1111.js', '/favicon.svg']);
    assert.equal(cf.deployments.length, 0, 'preparing deploys nothing');
    const before = cf.calls.length;
    const out = await deployPages(creds, 'unkneel', TARGET, { manifest: set.manifest, branch: 'cdn-preview', fetchImpl: cf.fetchImpl });
    assert.ok(!cf.calls.slice(before).some((c) => c.path.startsWith('/pages/assets') || c.path.endsWith('/upload-token')), 'a deployment never uploads');
    assert.equal(out.edge, true);
    assert.equal(out.files, 2);
    assert.equal(out.url, 'https://cdn-preview.unkneel.pages.dev', 'a preview names its own address, not production');
    assert.deepEqual(out.aliases, ['https://cdn-preview.unkneel.pages.dev']);
    const form = cf.deployments[0];
    assert.deepEqual(JSON.parse(form.get('manifest')), set.manifest);
    assert.equal(form.get('branch'), 'cdn-preview');
    assert.equal(await form.get('_worker.js').text(), pagesWorkerSource(TARGET, { edge: true }));
    const plain = await deployPages(creds, 'unkneel', TARGET, { fetchImpl: cf.fetchImpl });
    assert.equal(plain.edge, false);
    assert.equal(cf.deployments[1].get('manifest'), '{}');
    assert.equal(await cf.deployments[1].get('_worker.js').text(), pagesWorkerSource(TARGET));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed upload throws and deploys nothing; no build means nothing to upload', async () => {
  const dir = tinyDist();
  const cf = fakeCloudflare({ failUpload: true });
  try {
    await assert.rejects(prepareAssets({ token: 'SECRET', account: 'acc1' }, 'unkneel', dir, { fetchImpl: cf.fetchImpl, log: { log() {} }, upload: { backoffMs: 1 } }), /nope/);
    assert.equal(cf.deployments.length, 0);
    const none = fakeCloudflare();
    assert.equal(await prepareAssets({ token: 'SECRET', account: 'acc1' }, 'unkneel', join(dir, 'nothing'), { fetchImpl: none.fetchImpl }), null);
    assert.equal(none.calls.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the dist watcher turns the edge off as soon as the build changes, and back on once it is served', () => {
  const now = 1_000_000;
  const at = (deployed, seen, retryAt = 0, gaveUp = null) => ({ deployed, seen, retryAt, gaveUp });
  // Steady state: the edge holds the build the server serves.
  assert.equal(distAction(at('v1', 'v1'), { version: 'v1', healthy: true, now }), null);
  // A ship rewrites dist/: the edge copy no longer matches, so the plain forwarder goes out at once,
  // whether or not the server is up yet, and while the build is half written (no index.html).
  assert.equal(distAction(at('v1', 'v1'), { version: 'v2', healthy: false, now }), 'forwarder');
  assert.equal(distAction(at('v1', 'v1'), { version: null, healthy: false, now }), 'forwarder');
  // The new build is uploaded once it has held still for a poll and the server answers.
  assert.equal(distAction(at(null, null), { version: 'v2', healthy: true, now }), null, 'not before it has held still');
  assert.equal(distAction(at(null, 'v2'), { version: 'v2', healthy: false, now }), null, 'not while the server is down');
  assert.equal(distAction(at(null, 'v2'), { version: 'v2', healthy: true, now }), 'assets');
  // Backing off after a failure: nothing at all until the wait is over; a build given up stays so.
  assert.equal(distAction(at(null, 'v2', now + 1), { version: 'v2', healthy: true, now }), null);
  assert.equal(distAction(at('v1', 'v1', now + 1), { version: 'v2', healthy: true, now }), null);
  assert.equal(distAction(at(null, 'v2', now - 1), { version: 'v2', healthy: true, now }), 'assets');
  assert.equal(distAction(at(null, 'v2', 0, 'v2'), { version: 'v2', healthy: true, now }), null);
  assert.equal(distAction(at(null, 'v3', 0, 'v2'), { version: 'v3', healthy: true, now }), 'assets');
  assert.equal(distAction(at(null, null), { version: null, healthy: true, now }), null);
});

test('a failure waits 1 min, doubling, never more than 30 min', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map((n) => retryDelay(n) / 60_000), [1, 2, 4, 8, 16, 30, 30, 30]);
});

test('a project lookup that fails on a flaky network does not stop the deployment', async () => {
  const cf = fakeCloudflare();
  const flaky = async (url, init = {}) => {
    const path = String(url).replace('https://api.cloudflare.com/client/v4', '');
    if (path === '/accounts/acc1/pages/projects/unkneel') throw new TypeError('fetch failed');
    if (path === '/accounts/acc1/pages/projects' && init.method === 'POST') return new Response(JSON.stringify({ success: false, errors: [{ code: 8000002, message: 'A project with this name already exists.' }] }), { status: 409 });
    return cf.fetchImpl(url, init);
  };
  const out = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', TARGET, { fetchImpl: flaky });
  assert.equal(out.url, 'https://unkneel.pages.dev');
  assert.equal(cf.deployments.length, 1);
});

/** A promise and its resolve, to hold an upload open. */
function gate() {
  let open;
  const promise = new Promise((r) => (open = r));
  return { promise, open };
}

/** createFrontDoor with recorded, controllable uploads and deployments. */
function door({ version = 'v1', healthy = true } = {}) {
  const posts = [];
  const prepares = [];
  const world = { version, healthy, hold: null, failPost: false, failFilesPost: false, uploadFails: false, clock: 1_000_000 };
  const lines = [];
  const fd = createFrontDoor({
    prepare: async () => {
      const read = world.version; // the build as read, before a slow upload
      prepares.push(read);
      if (world.hold) await world.hold.promise;
      if (world.uploadFails) throw new Error('25 MiB file');
      return read === null ? null : { version: read, manifest: { '/x.js': read }, files: 1, uploaded: 1, uploadedBytes: 1 };
    },
    post: async (target, manifest) => {
      const ok = !world.failPost && !(manifest && world.failFilesPost);
      posts.push({ target, files: manifest ? manifest['/x.js'] : null, ok });
      if (!ok) throw new Error('Cloudflare API down');
      return { url: 'https://unkneel.pages.dev', edge: Boolean(manifest), files: manifest ? 1 : 0 };
    },
    version: async () => world.version,
    healthy: async () => world.healthy,
    now: () => world.clock,
    log: { log: (m) => lines.push(m), error: (m) => lines.push(m) },
  });
  const ok = () => posts.filter((p) => p.ok);
  return { fd, posts, ok, prepares, world, lines };
}
const NEWER = 'https://beta.sarthak-fathom.workers.dev';

test('going live gets the plain forwarder at once, and the served build\'s files from the next poll', async () => {
  const { fd, posts, prepares } = door();
  const out = await fd.up(TARGET);
  assert.equal(out.live, true);
  assert.deepEqual(posts, [{ target: TARGET, files: null, ok: true }], 'no upload before the link is live');
  assert.equal(prepares.length, 0);
  assert.equal(fd.state.live, TARGET);
  await fd.poll();
  assert.deepEqual(prepares, ['v1']);
  assert.deepEqual(posts.at(-1), { target: TARGET, files: 'v1', ok: true });
  assert.equal(fd.state.deployed, 'v1');
});

test('with the server down the files wait until it answers', async () => {
  const { fd, posts, world } = door({ healthy: false });
  await fd.up(TARGET);
  await fd.poll();
  assert.equal(posts.length, 1);
  world.healthy = true;
  await fd.poll();
  assert.deepEqual(posts.at(-1), { target: TARGET, files: 'v1', ok: true });
});

test('a ship: the edge copy is withdrawn as soon as dist/ changes, and the new build goes up once served', async () => {
  const { fd, posts, world } = door();
  await fd.up(TARGET);
  await fd.poll();
  world.version = null; // the build empties dist/
  world.healthy = false; // and the server is down
  await fd.poll();
  assert.deepEqual(posts.at(-1), { target: TARGET, files: null, ok: true }, 'the plain forwarder, at once');
  assert.equal(fd.state.deployed, null);
  world.version = 'v2';
  await fd.poll(); // first sight of v2: not yet
  world.healthy = true;
  await fd.poll(); // v2 held still, server up
  assert.deepEqual(posts.at(-1), { target: TARGET, files: 'v2', ok: true });
  assert.equal(fd.state.deployed, 'v2');
  const n = posts.length;
  await fd.poll();
  assert.equal(posts.length, n, 'nothing more while nothing changes');
});

test('a second up() during a slow upload goes out at once, and the files follow naming the new target', async () => {
  const { fd, posts, prepares, world } = door();
  await fd.up(TARGET);
  world.hold = gate();
  const uploading = fd.poll();
  await new Promise((r) => setImmediate(r));
  assert.equal(prepares.length, 1);
  await fd.poll();
  assert.equal(prepares.length, 1, 'no second upload while one is under way');
  await fd.up(NEWER); // resolves while the upload is still held
  assert.deepEqual(posts.at(-1), { target: NEWER, files: null, ok: true }, 'the new address went out without waiting for the upload');
  assert.equal(fd.state.live, NEWER);
  world.hold.open();
  await uploading;
  assert.deepEqual(posts.at(-1), { target: NEWER, files: 'v1', ok: true });
  assert.equal(fd.state.deployed, 'v1');
});

test('a second up() with an unchanged build redeploys its files from the manifest: no upload', async () => {
  const { fd, posts, prepares } = door();
  await fd.up(TARGET);
  await fd.poll();
  await fd.up(NEWER);
  assert.deepEqual(posts.at(-1), { target: NEWER, files: 'v1', ok: true });
  assert.equal(prepares.length, 1);
});

test('a second up() whose deployment with files fails falls back to the plain forwarder on the new target', async () => {
  const { fd, posts, world, lines } = door();
  await fd.up(TARGET);
  await fd.poll();
  world.failFilesPost = true;
  await fd.up(NEWER);
  assert.deepEqual(posts.slice(-2), [{ target: NEWER, files: 'v1', ok: false }, { target: NEWER, files: null, ok: true }]);
  assert.equal(fd.state.deployed, null);
  assert.equal(fd.state.live, NEWER);
  assert.ok(lines.some((l) => /plain forwarder goes out/.test(l)));
});

test('up() right after a ship (before the next poll) never redeploys the old files', async () => {
  const { fd, posts, world } = door();
  await fd.up(TARGET);
  await fd.poll();
  world.version = 'v2';
  await fd.up(NEWER);
  assert.deepEqual(posts.at(-1), { target: NEWER, files: null, ok: true });
  await fd.poll();
  assert.deepEqual(posts.at(-1), { target: NEWER, files: 'v2', ok: true });
});

test('a deployment just like the live one is skipped', async () => {
  const { fd, posts } = door();
  await fd.up(TARGET);
  await fd.up(TARGET);
  assert.equal(posts.length, 1);
  assert.equal(fd.state.live, TARGET);
});

test('a rejected withdrawal changes nothing and is tried again after the wait, which grows', async () => {
  const { fd, posts, world } = door();
  await fd.up(TARGET);
  await fd.poll();
  world.version = 'v2';
  world.failPost = true;
  await fd.poll();
  assert.equal(fd.state.deployed, 'v1', 'still the old deployment as far as anyone knows');
  assert.equal(fd.state.retryAt - world.clock, 60_000);
  const n = posts.length;
  await fd.poll();
  assert.equal(posts.length, n, 'nothing during the wait');
  world.clock += 60_000;
  await fd.poll();
  assert.equal(fd.state.retryAt - world.clock, 120_000, 'the wait doubles');
  world.failPost = false;
  world.clock += 120_000;
  await fd.poll();
  assert.deepEqual(posts.at(-1), { target: TARGET, files: null, ok: true });
  assert.equal(fd.state.deployed, null);
  assert.equal(fd.state.retryAt, 0);
});

test('an upload that keeps failing makes no deployment, backs off, and is given up after 6 tries', async () => {
  const { fd, ok, prepares, world, lines } = door();
  await fd.up(TARGET);
  world.uploadFails = true;
  const waits = [];
  for (let i = 0; i < 40; i++) {
    const before = prepares.length;
    await fd.poll();
    if (prepares.length > before && fd.state.retryAt) waits.push((fd.state.retryAt - world.clock) / 60_000);
    world.clock += 60_000;
  }
  assert.equal(prepares.length, 6, 'six tries');
  assert.deepEqual(waits, [1, 2, 4, 8, 16]);
  assert.equal(ok().length, 1, 'only the first plain forwarder was ever deployed: a failed upload deploys nothing');
  assert.equal(lines.filter((l) => /gave up uploading/.test(l)).length, 1, 'said once');
  world.clock += 24 * 3600_000;
  await fd.poll();
  assert.equal(prepares.length, 6, 'given up until the build changes');
  world.version = 'v2';
  world.uploadFails = false;
  await fd.poll(); // first sight of v2
  await fd.poll();
  assert.equal(prepares.length, 7);
  assert.equal(fd.state.deployed, 'v2');
});

test('a build that changes during its upload is not deployed; the next one is', async () => {
  const { fd, ok, world, lines } = door();
  await fd.up(TARGET);
  world.hold = gate();
  const uploading = fd.poll();
  await new Promise((r) => setImmediate(r));
  world.version = 'v2';
  world.hold.open();
  world.hold = null;
  await uploading;
  assert.equal(ok().length, 1, 'only the plain forwarder');
  assert.equal(fd.state.deployed, null);
  assert.ok(lines.some((l) => /changed during the upload/.test(l)));
  await fd.poll(); // sees v2
  await fd.poll();
  assert.deepEqual(ok().at(-1), { target: TARGET, files: 'v2', ok: true });
});

test('the one-shot deploy takes an explicit branch and build, never a default', () => {
  assert.deepEqual(parseArgs(['--deploy-pages', '--branch', 'main', '--dist', 'D:/x/dist']), { deployPages: true, branch: 'main', dist: 'D:/x/dist' });
  assert.deepEqual(parseArgs([]), { deployPages: false, branch: null, dist: null });
  assert.throws(() => parseArgs(['--deploy-pages', '--dist', 'D:/x/dist']), /--branch/);
  // Never this checkout's own dist/ by default: on main that would put a build the live server
  // does not serve on production.
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'cdn-preview']), /--dist/);
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'bad branch!', '--dist', 'D:/x/dist']), /not a branch name/);
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'x', '--origin', 'https://x.workers.dev', '--dist', 'D:/x/dist']), /unknown/);
  assert.throws(() => parseArgs(['--what']), /unknown/);
  // The --name=value spelling (Tier 5.6): same values, same refusals.
  assert.deepEqual(parseArgs(['--deploy-pages', '--branch=main', '--dist=D:/x/dist']), { deployPages: true, branch: 'main', dist: 'D:/x/dist' });
  assert.throws(() => parseArgs(['--deploy-pages', '--dist=D:/x/dist']), /--branch/);
  assert.throws(() => parseArgs(['--deploy-pages', '--branch=', '--dist=D:/x/dist']), /--branch/);
  assert.throws(() => parseArgs(['--origin=https://x.workers.dev']), /unknown/);
});

test('an API error names the endpoint but never the account', async () => {
  const account = 'c0ffee00c0ffee00c0ffee00c0ffee00';
  const refuse = async () => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 403 });
  const err = await deployPages({ token: 'SECRET', account }, 'unkneel', TARGET, { fetchImpl: refuse }).catch((e) => e);
  assert.ok(err instanceof Error);
  assert.match(err.message, /\/accounts\/…\/pages\/projects\/unkneel\/deployments: 10000: Authentication error/);
  assert.ok(!err.message.includes(account) && !err.message.includes('SECRET'), err.message);
  const lines = [];
  const dir = tinyDist();
  try {
    await prepareAssets({ token: 'SECRET', account }, 'unkneel', dir, { fetchImpl: refuse, log: { log() {} }, upload: { backoffMs: 1 } }).catch((e) => lines.push(e.message));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(lines.length > 0 && lines.every((l) => !l.includes(account)), lines.join('\n'));
});

test('the watchdog asks for a redeploy only after several failed checks in a row', () => {
  const dog = createWatchdog(3);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(true), false, 'a good check resets the count');
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), true, 'the third failure in a row asks for a redeploy');
  assert.equal(dog.record(false), false, 'the count starts over after asking');
  dog.reset();
  assert.equal(dog.record(false), false);
});

test('findNamedTunnel picks the named healthy tunnel and says how to fix the rest', async () => {
  const creds = { token: 'T', account: 'acc1' };
  const okJson = (result) => () => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'Content-Type': 'application/json' } });
  const one = [{ id: '1', name: 'laptop', status: 'healthy' }, { id: '2', name: 'other', status: 'down' }];
  assert.equal((await findNamedTunnel(creds, null, okJson(one))).id, '1', 'the only healthy tunnel');
  assert.equal((await findNamedTunnel(creds, 'laptop', okJson(one))).id, '1', 'the named one');
  await assert.rejects(findNamedTunnel(creds, 'missing', okJson(one)), /cloudflared tunnel create missing/);
  await assert.rejects(findNamedTunnel(creds, null, okJson([])), /no healthy named tunnel/);
  const two = [{ id: '1', name: 'a', status: 'healthy' }, { id: '2', name: 'b', status: 'healthy' }];
  await assert.rejects(findNamedTunnel(creds, null, okJson(two)), /TUNNEL_NAME/);
  assert.equal((await findNamedTunnel(creds, 'b', okJson(two))).id, '2', 'a name disambiguates');
});

test('ensureVpcService reuses a matching service, creates a missing one, and refuses a stale one', async () => {
  const creds = { token: 'T', account: 'acc1' };
  const want = { name: 'unkneel-live', port: 3000, tunnelId: 'tun1' };
  const okJson = (result) => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'Content-Type': 'application/json' } });
  // Reuse: the matching service is returned and nothing is written.
  const reuseCalls = [];
  const reuse = async (url, init = {}) => { reuseCalls.push(init.method || 'GET'); return okJson([{ service_id: 'svc1', name: 'unkneel-live', type: 'http', http_port: 3000 }]); };
  assert.equal(await ensureVpcService(creds, want, reuse), 'svc1');
  assert.deepEqual(reuseCalls, ['GET'], 'no write when the service already points at the server');
  // A stale service (another program's port) is refused loudly, never silently reused.
  const stale = async () => okJson([{ service_id: 'svc9', name: 'unkneel-live', type: 'http', http_port: 8700 }]);
  await assert.rejects(ensureVpcService(creds, want, stale), /points at http port 8700, not http port 3000/);
  // Create: pinned to 127.0.0.1:port through the tunnel.
  let created = null;
  const create = async (url, init = {}) => {
    if (init.method === 'POST') { created = JSON.parse(init.body); return okJson({ service_id: 'svc2' }); }
    return okJson([]);
  };
  assert.equal(await ensureVpcService(creds, want, create), 'svc2');
  assert.deepEqual(created, { name: 'unkneel-live', type: 'http', http_port: 3000, host: { ipv4: '127.0.0.1', network: { tunnel_id: 'tun1' } } });
});

test('deployWorker binds the VPC service and returns the workers.dev address', async () => {
  const calls = [];
  const okJson = (result) => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ path: String(url), method: init.method || 'GET', body: init.body });
    if (String(url).endsWith('/workers/subdomain') && (init.method || 'GET') === 'GET') return okJson({ subdomain: 'someone' });
    return okJson({});
  };
  const url = await deployWorker({ token: 'T', account: 'acc1' }, 'unkneel', 'svc9', fetchImpl);
  assert.equal(url, 'https://unkneel.someone.workers.dev');
  const put = calls.find((c) => c.method === 'PUT');
  assert.ok(put && put.path.endsWith('/workers/scripts/unkneel'), 'the Worker is uploaded');
  const metadata = JSON.parse(await put.body.get('metadata').text());
  assert.deepEqual(metadata.bindings, [{ type: 'vpc_service', name: 'GUEST', service_id: 'svc9' }], 'the VPC service is bound as env.GUEST');
  assert.match(await put.body.get('worker.js').text(), /env\.GUEST\.fetch/, 'the deployed code is the VPC forwarder');
  assert.ok(calls.some((c) => c.method === 'POST' && c.path.endsWith('/workers/scripts/unkneel/subdomain')), 'the workers.dev address is enabled');
});

test('both generated front doors forward exactly to the game server and name the address players used', () => {
  for (const src of [pagesWorkerSource(TARGET), pagesWorkerSource(TARGET, { edge: true }), vpcWorkerSource()]) {
    assert.match(src, /X-Forwarded-Host', url\.host/);
    assert.match(src, /X-Forwarded-Proto', 'https'/);
    assert.match(src, /X-Forwarded-For', ip/, 'the client IP overwrites any spoofed XFF');
    assert.match(src, /headers\.delete\('X-Forwarded-For'\)/, 'no CF-Connecting-IP: no client XFF survives');
    // The body and method go through untouched (WebSocket upgrades ride on the headers).
    assert.match(src, /method: request\.method, headers, body: request\.body/);
    assert.match(src, /if \(res\.status >= 520 && res\.status <= 530\) return down\(\);/);
    // No page ever names an internal address (no meta, no rewrite).
    assert.doesNotMatch(src, /unkneel-server/, 'no meta naming an origin');
    assert.doesNotMatch(src, /trycloudflare/, 'no rotating tunnel hostname anywhere');
    assert.doesNotMatch(src, /HTMLRewriter/, 'pages are not rewritten');
    assert.match(src, /page\.headers\.set\('Cache-Control', 'no-store'\)/);
    assert.match(src, /page\.headers\.delete\('ETag'\)/);
  }
  assert.match(pagesWorkerSource(TARGET), /"https:\/\/unkneel\.sarthak-fathom\.workers\.dev"/, 'Pages proxies to the Worker');
  assert.match(vpcWorkerSource(), /env\.GUEST\.fetch/, 'the Worker reaches the server through the VPC binding');
  assert.match(pagesWorkerSource(TARGET, { edge: true }), /request\.headers\.has\('Upgrade'\)/, 'the edge path falls through on an upgrade');
});

test('the Pages forwarder is never deployed pointing anywhere but the workers.dev Worker', () => {
  for (const bad of ['http://unkneel.sarthak-fathom.workers.dev', 'https://evil.example.com', 'https://unkneel.sarthak-fathom.workers.dev/path',
    'https://unkneel.sarthak-fathom.workers.dev";alert(1)//', 'https://workers.dev', 'https://unkneel.pages.dev', '']) {
    assert.throws(() => pagesWorkerSource(bad), /not a workers\.dev address/, bad);
  }
});

test('.env lines are read with either spelling of the keys and quotes dropped', () => {
  const env = parseEnv('CLOUDFARE_API_TOKEN="abc"\r\nCLOUDFLARE_ACCOUNT_ID=123\n# comment\nBAD LINE\n');
  assert.equal(env.CLOUDFARE_API_TOKEN, 'abc');
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, '123');
  assert.equal(Object.keys(env).length, 2);
});

/** Runs one request through the generated Pages Worker; every fetch it makes is recorded, not sent. */
async function forward(path, { method = 'GET', headers = {} } = {}) {
  const worker = (await import(`data:text/javascript;base64,${Buffer.from(pagesWorkerSource(TARGET)).toString('base64')}`)).default;
  const sent = [];
  const realFetch = globalThis.fetch;
  const realRewriter = globalThis.HTMLRewriter;
  globalThis.fetch = async (target, init) => {
    sent.push({ url: new URL(String(target)), init });
    return new Response('from the Worker', { headers: { 'Content-Type': 'text/plain' } });
  };
  globalThis.HTMLRewriter = class {
    on() {
      return this;
    }
    transform(res) {
      return res;
    }
  };
  try {
    const res = await worker.fetch(new Request(`https://unkneel.pages.dev${path}`, { method, headers: { Cookie: 'bl_session=secret', ...headers } }));
    return { res, sent, origin: TARGET };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.HTMLRewriter = realRewriter;
  }
}

test('no path sends a request (or the player\'s cookie) anywhere but the Worker', async () => {
  // "//host/x" is a protocol-relative reference: resolved against the Worker it named another host
  // (2026-11-22: https://unkneel.pages.dev//example.com/ served example.com). A backslash is a
  // slash to the URL parser, so "/\host" is the same request.
  for (const path of ['//evil.example/x', '//evil.example', '//evil.example/?q=1', '/\\evil.example', '/\\\\evil.example/x', '\\\\evil.example', '//127.0.0.1:3000/x']) {
    const { res, sent } = await forward(path);
    assert.equal(sent.length, 0, `${path} was forwarded to ${sent[0]?.url}`);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', path);
  }
  // Encoded slashes and a URL inside the path stay paths on the Worker (the game server 404s them).
  for (const [path, expected] of [['/%2F%2Fevil.example', '/%2F%2Fevil.example'], ['/https://evil.example/x', '/https://evil.example/x'],
    ['/assets/main-AAAA1111.js?v=1', '/assets/main-AAAA1111.js'], ['/', '/'], ['/r/ABCD2345', '/r/ABCD2345']]) {
    const { sent, origin } = await forward(path);
    assert.equal(sent.length, 1, path);
    assert.equal(sent[0].url.origin, origin, path);
    assert.equal(sent[0].url.pathname, expected, path);
  }
  const query = await forward('/?room=ABCD&x=//evil.example');
  assert.equal(query.sent[0].url.href, `${TARGET}/?room=ABCD&x=//evil.example`);
});

test('the VPC Worker refuses the same paths and forwards the rest to the binding only', async () => {
  const worker = await loadWorker(vpcWorkerSource());
  for (const path of ['//evil.example/x', '//evil.example', '/\\evil.example', '//127.0.0.1:3000/x']) {
    const { res, seen } = await run(worker, path);
    assert.equal(seen.guest.length, 0, `${path} reached the binding`);
    assert.equal(res.status, 404, path);
  }
  const ws = await run(worker, '/ws', { headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'X-Forwarded-For': '198.51.100.99' } });
  assert.equal(ws.seen.guest.length, 1);
  assert.equal(ws.seen.guest[0].url, 'http://guest.internal/ws', 'the binding routes to its configured host:port whatever the URL host');
  assert.equal(new Headers(ws.seen.guest[0].init.headers).get('Upgrade'), 'websocket', 'the upgrade goes through');
  assert.equal(new Headers(ws.seen.guest[0].init.headers).get('X-Forwarded-For'), '203.0.113.7', 'the spoofed XFF is overwritten with CF-Connecting-IP');
  const okPath = await run(worker, '/https://evil.example/x?y=1');
  assert.equal(okPath.seen.guest[0].url, 'http://guest.internal/https://evil.example/x?y=1', 'a URL inside the path stays a path');
});

test('the edge Worker refuses the same paths before it asks the edge or the Worker', async () => {
  const worker = await loadWorker(pagesWorkerSource(TARGET, { edge: true }));
  for (const path of ['//evil.example/x', '//evil.example/assets/main-AAAA1111.js']) {
    const { res, seen } = await run(worker, path, { assets: pagesHit() });
    assert.equal(seen.assets.length, 0, path);
    assert.equal(seen.origin.length, 0, path);
    assert.equal(res.status, 404, path);
  }
});

test('a boot deployment that fails is retried by the polls, backing off, and the files follow', async () => {
  const { fd, posts, world } = door();
  world.failPost = true;
  const out = await fd.up(TARGET);
  assert.equal(out.live, false);
  assert.equal(fd.state.live, null);
  await fd.poll(); // first retry fails too: wait 1 min
  assert.deepEqual(posts.at(-1), { target: TARGET, files: null, ok: false });
  assert.equal(fd.state.retryAt - world.clock, 60_000);
  const n = posts.length;
  await fd.poll();
  assert.equal(posts.length, n, 'nothing during the wait');
  world.clock += 60_000;
  await fd.poll(); // fails again: the wait doubles
  assert.equal(posts.length, n + 1);
  assert.equal(fd.state.retryAt - world.clock, 120_000);
  world.failPost = false;
  world.clock += 120_000;
  await fd.poll(); // the plain forwarder goes out
  assert.deepEqual(posts.at(-1), { target: TARGET, files: null, ok: true });
  assert.equal(fd.state.live, TARGET);
  await fd.poll(); // and the served build's files follow
  assert.deepEqual(posts.at(-1), { target: TARGET, files: 'v1', ok: true });
  assert.equal(fd.state.deployed, 'v1');
});

test('a new build drops the old build\'s wait: it is tried at once', async () => {
  const { fd, prepares, world } = door();
  await fd.up(TARGET);
  world.uploadFails = true;
  await fd.poll(); // v1 fails: wait 1 min
  world.clock += 60_000;
  await fd.poll(); // fails again: wait 2 min
  assert.equal(fd.state.retryAt - world.clock, 120_000);
  world.version = 'v2';
  world.uploadFails = false;
  await fd.poll(); // first sight of v2
  await fd.poll(); // v2 held still, no clock change
  assert.equal(prepares.at(-1), 'v2');
  assert.equal(fd.state.deployed, 'v2');
});
