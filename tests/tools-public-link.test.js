// tools/public-link.mjs: the parts that decide what goes public (the tunnel address it trusts,
// the Worker it deploys and runs, the static files its Pages deployment holds, the .env it reads).
// The generated Worker is executed here with fetch, env.ASSETS and HTMLRewriter stubbed; the
// Cloudflare API is stubbed too. The live network side is exercised by hand (CONTRACT 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:os';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTunnelUrl, workerSource, parseEnv, createWatchdog, pagesDeployForm, deployPages, distAction, createFrontDoor, raiseTunnelPriority, parseArgs } from '../tools/public-link.mjs';
import { collectAssets } from '../tools/pages-assets.mjs';
import { MIME_TYPES } from '../server/static.js';

const ORIGIN = 'https://brave-otter-nine.trycloudflare.com';

test('without static files the Pages deployment is the plain forwarder, the same code as the Worker', async () => {
  const form = pagesDeployForm(ORIGIN);
  assert.equal(form.get('manifest'), '{}', 'every request goes to _worker.js');
  assert.equal(form.get('branch'), 'main', 'the production branch, so unkneel.pages.dev serves it');
  assert.equal(await form.get('_worker.js').text(), workerSource(ORIGIN));
  assert.throws(() => pagesDeployForm('https://evil.example.com'), /not a quick tunnel address/);
});

test('with static files the deployment carries their manifest and the Worker that serves them from the edge', async () => {
  const manifest = { '/assets/main-AAAA1111.js': '0123456789abcdef0123456789abcdef' };
  const form = pagesDeployForm(ORIGIN, { manifest, branch: 'cdn-preview' });
  assert.deepEqual(JSON.parse(String(form.get('manifest'))), manifest);
  assert.equal(form.get('branch'), 'cdn-preview');
  assert.equal(await form.get('_worker.js').text(), workerSource(ORIGIN, { edge: true }));
  assert.notEqual(workerSource(ORIGIN, { edge: true }), workerSource(ORIGIN));
  assert.throws(() => pagesDeployForm(ORIGIN, { branch: 'bad branch!' }), /branch/);
});

/** Loads a generated Worker as a module. */
async function loadWorker(src) {
  return (await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`)).default;
}

/**
 * Runs one request through a Worker. `assets` answers env.ASSETS (omit it for the plain Worker,
 * which has no ASSETS binding); `origin` answers fetch to the tunnel. Both are recorded.
 */
async function run(worker, path, { method = 'GET', headers = {}, body, assets, origin } = {}) {
  const seen = { assets: [], origin: [], prepends: [] };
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
    const env = assets ? { ASSETS: { fetch: async (req) => { seen.assets.push(req); return assets(req); } } } : {};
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
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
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
  assert.equal(bin.res.headers.get('Cache-Control'), 'no-cache', 'unhashed files are revalidated, never kept stale');
  const webm = await run(worker, '/audio/ui-click-1.webm', { assets: pagesHit('w', { 'Content-Type': 'video/webm' }) });
  assert.equal(webm.res.headers.get('Content-Type'), MIME_TYPES['.webm'], 'the game server\'s type, not Pages\' guess');
});

test('the Worker carries the game server\'s content types', () => {
  const src = workerSource(ORIGIN, { edge: true });
  assert.ok(src.includes(`const MIME = ${JSON.stringify(MIME_TYPES)};`));
});

test('a byte range goes to the game server, except the whole file from the start', async () => {
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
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
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
  const same = await run(worker, '/art/menu.webp', { headers: { 'If-None-Match': '"edge-etag"' }, assets: () => new Response(null, { status: 304, headers: { ETag: '"edge-etag"' } }) });
  assert.equal(same.res.status, 304);
  assert.equal(same.res.headers.get('Cache-Control'), 'no-cache');
  assert.equal(same.seen.origin.length, 0);
});

test('a miss at the edge goes through the tunnel exactly as before', async () => {
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
  const originRes = new Response('from the laptop', { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  for (const assets of [pagesMiss, () => { throw new Error('ASSETS down'); }, () => new Response('<html>spa</html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    () => new Response(null, { status: 308, headers: { Location: '/assets/x' } }), () => new Response('?', { status: 500 })]) {
    const { res, seen } = await run(worker, '/assets/main-NEW22222.js?v=1', { assets, origin: () => originRes });
    assert.equal(seen.assets.length, 1);
    assert.equal(seen.origin.length, 1);
    assert.equal(seen.origin[0].url, `${ORIGIN}/assets/main-NEW22222.js?v=1`);
    const h = new Headers(seen.origin[0].init.headers);
    assert.equal(h.get('X-Forwarded-Host'), 'unkneel.pages.dev');
    assert.equal(h.get('X-Forwarded-Proto'), 'https');
    assert.equal(h.get('X-Forwarded-For'), '203.0.113.7');
    assert.equal(res, originRes, 'the server\'s answer, untouched');
  }
});

test('pages, the API, the socket and the files the server makes never touch the edge', async () => {
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
  const html = () => new Response('<!doctype html><html><head></head></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"v-1"' } });
  for (const path of ['/', '/index.html', '/?room=ABC', '/licenses/', '/licenses/index.html']) {
    const { res, seen } = await run(worker, path, { assets: pagesHit(), origin: html });
    assert.equal(seen.assets.length, 0, path);
    assert.equal(seen.origin.length, 1, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', path);
    assert.equal(res.headers.get('ETag'), null, path);
    assert.deepEqual(seen.prepends, ['<meta name="unkneel-server" content="wss://brave-otter-nine.trycloudflare.com">'], path);
  }
  for (const path of ['/site.webmanifest', '/robots.txt', '/sitemap.xml', '/music/manifest.json', '/healthz', '/lan.json', '/api/profile', '/r/ABC123']) {
    const { seen } = await run(worker, path, { assets: pagesHit() });
    assert.equal(seen.assets.length, 0, path);
    assert.equal(seen.origin.length, 1, path);
  }
  const ws = await run(worker, '/ws', { headers: { Upgrade: 'websocket', Connection: 'Upgrade' }, assets: pagesHit() });
  assert.equal(ws.seen.assets.length, 0);
  assert.equal(new Headers(ws.seen.origin[0].init.headers).get('Upgrade'), 'websocket', 'the upgrade goes through');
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

test('the plain forwarder and the workers.dev Worker never ask the edge', async () => {
  const plain = await loadWorker(workerSource(ORIGIN));
  const a = await run(plain, '/assets/main-AAAA1111.js', { assets: pagesHit() });
  assert.equal(a.seen.assets.length, 0);
  assert.equal(a.seen.origin.length, 1);
  // The edge Worker without an ASSETS binding (a Worker, not Pages) forwards too.
  const edge = await loadWorker(workerSource(ORIGIN, { edge: true }));
  const b = await run(edge, '/assets/main-AAAA1111.js');
  assert.equal(b.seen.origin.length, 1);
});

test('a tunnel that is down still shows the restarting page, while the edge keeps serving files', async () => {
  const worker = await loadWorker(workerSource(ORIGIN, { edge: true }));
  const down = await run(worker, '/', { assets: pagesHit(), origin: () => new Response('', { status: 530 }) });
  assert.equal(down.res.status, 503);
  assert.match(await down.res.text(), /restarting/);
  const file = await run(worker, '/art/menu.webp', { assets: pagesHit('webp'), origin: () => new Response('', { status: 530 }) });
  assert.equal(file.res.status, 200);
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

test('deployPages uploads the build and deploys it with the edge Worker', async () => {
  const dir = tinyDist();
  const cf = fakeCloudflare();
  try {
    const out = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', ORIGIN, { distDir: dir, branch: 'cdn-preview', fetchImpl: cf.fetchImpl, log: { log() {}, error() {} } });
    assert.equal(out.edge, true);
    assert.equal(out.files, 2);
    assert.equal(out.version, (await collectAssets(dir)).version);
    assert.equal(cf.deployments.length, 1);
    const form = cf.deployments[0];
    assert.deepEqual(Object.keys(JSON.parse(form.get('manifest'))).sort(), ['/assets/main-AAAA1111.js', '/favicon.svg']);
    assert.equal(form.get('branch'), 'cdn-preview');
    assert.equal(await form.get('_worker.js').text(), workerSource(ORIGIN, { edge: true }));
    assert.deepEqual(out.aliases, ['https://cdn-preview.unkneel.pages.dev']);
    assert.equal(out.url, 'https://cdn-preview.unkneel.pages.dev', 'a preview names its own address, not production');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed upload still deploys: the plain forwarder, so every request goes through the tunnel', async () => {
  const dir = tinyDist();
  const cf = fakeCloudflare({ failUpload: true });
  const errors = [];
  try {
    const out = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', ORIGIN, { distDir: dir, fetchImpl: cf.fetchImpl, log: { log() {}, error: (m) => errors.push(m) }, upload: { backoffMs: 1 } });
    assert.equal(out.edge, false);
    assert.equal(cf.deployments.length, 1);
    assert.equal(cf.deployments[0].get('manifest'), '{}');
    assert.equal(await cf.deployments[0].get('_worker.js').text(), workerSource(ORIGIN));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /through the tunnel/);
    assert.ok(!errors[0].includes('SECRET'));
    // No build at all: the forwarder, without trying an upload.
    const none = fakeCloudflare();
    const bare = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', ORIGIN, { distDir: join(dir, 'nothing'), fetchImpl: none.fetchImpl, log: { log() {}, error() {} } });
    assert.equal(bare.edge, false);
    assert.ok(!none.calls.some((c) => c.path.startsWith('/pages/assets')));
    assert.equal(none.deployments[0].get('manifest'), '{}');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the dist watcher turns the edge off as soon as the build changes, and back on once it is served', () => {
  const now = 1_000_000;
  const at = (deployed, seen, retryAt = 0) => ({ deployed, seen, retryAt });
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
  // After a failed upload it waits before trying again; with no build there is nothing to do.
  assert.equal(distAction(at(null, 'v2', now + 1), { version: 'v2', healthy: true, now }), null);
  assert.equal(distAction(at(null, 'v2', now - 1), { version: 'v2', healthy: true, now }), 'assets');
  assert.equal(distAction(at(null, null), { version: null, healthy: true, now }), null);
});

test('an unchanged build is redeployed from its manifest: no reading, no upload, one deployment', async () => {
  const cf = fakeCloudflare();
  const manifest = { '/assets/main-AAAA1111.js': '0123456789abcdef0123456789abcdef' };
  const out = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', ORIGIN, { distDir: 'Z:/nowhere', reuse: { version: 'v1', manifest }, fetchImpl: cf.fetchImpl, log: { log() {}, error() {} } });
  assert.equal(out.edge, true);
  assert.equal(out.version, 'v1');
  assert.deepEqual(out.manifest, manifest);
  assert.ok(!cf.calls.some((c) => c.path.startsWith('/pages/assets') || c.path.endsWith('/upload-token')));
  assert.deepEqual(JSON.parse(cf.deployments[0].get('manifest')), manifest);
  assert.equal(await cf.deployments[0].get('_worker.js').text(), workerSource(ORIGIN, { edge: true }));
});

test('a project lookup that fails on a flaky network does not stop the deployment', async () => {
  const cf = fakeCloudflare();
  const flaky = async (url, init = {}) => {
    const path = String(url).replace('https://api.cloudflare.com/client/v4', '');
    if (path === '/accounts/acc1/pages/projects/unkneel') throw new TypeError('fetch failed');
    if (path === '/accounts/acc1/pages/projects' && init.method === 'POST') return new Response(JSON.stringify({ success: false, errors: [{ code: 8000002, message: 'A project with this name already exists.' }] }), { status: 409 });
    return cf.fetchImpl(url, init);
  };
  const out = await deployPages({ token: 'SECRET', account: 'acc1' }, 'unkneel', ORIGIN, { fetchImpl: flaky, log: { log() {}, error() {} } });
  assert.equal(out.url, 'https://unkneel.pages.dev');
  assert.equal(cf.deployments.length, 1);
});

/** A promise and its resolve, to hold a deployment open. */
function gate() {
  let open;
  const promise = new Promise((r) => (open = r));
  return { promise, open };
}

/** createFrontDoor with recorded, controllable deployments. */
function door({ version = 'v1', healthy = true } = {}) {
  const calls = [];
  const world = { version, healthy, hold: null, failFront: false, uploadFails: false, clock: 1_000_000 };
  const lines = [];
  const fd = createFrontDoor({
    deployFront: async (origin, { withFiles, reuse }) => {
      const call = { origin, withFiles, reuse, namedAtStart: origin() };
      calls.push(call);
      if (world.hold) await world.hold.promise;
      call.named = origin();
      if (world.failFront) throw new Error('Cloudflare API down');
      const edge = withFiles && !world.uploadFails;
      return { url: 'https://unkneel.pages.dev', edge, version: edge ? world.version : null, manifest: edge ? { '/x.js': world.version } : null, files: edge ? 1 : 0, uploaded: 0, uploadedBytes: 0 };
    },
    deployWorker: async () => 'https://unkneel.x.workers.dev',
    version: async () => world.version,
    healthy: async () => world.healthy,
    now: () => world.clock,
    log: { log: (m) => lines.push(m), error: (m) => lines.push(m) },
  });
  return { fd, calls, world, lines };
}

test('a tunnel that comes up with the server running gets the build\'s files at once', async () => {
  const { fd, calls } = door();
  const out = await fd.tunnelUp(ORIGIN);
  assert.equal(out.live, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].withFiles, true);
  assert.equal(calls[0].named, ORIGIN);
  assert.equal(fd.state.deployed, 'v1');
  assert.equal(fd.state.live, ORIGIN);
});

test('a tunnel that comes up before the server gets the plain forwarder, then the files once the server answers', async () => {
  const { fd, calls, world } = door({ healthy: false });
  await fd.tunnelUp(ORIGIN);
  assert.equal(calls[0].withFiles, false);
  assert.equal(fd.state.deployed, null);
  await fd.poll();
  assert.equal(calls.length, 1, 'nothing while the server is down');
  world.healthy = true;
  await fd.poll();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].withFiles, true);
  assert.equal(fd.state.deployed, 'v1');
});

test('a ship: the edge copy is withdrawn as soon as dist/ changes, and the new build goes up once served', async () => {
  const { fd, calls, world } = door();
  await fd.tunnelUp(ORIGIN);
  world.version = null; // the build empties dist/
  world.healthy = false; // and the server is down
  await fd.poll();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].withFiles, false, 'the plain forwarder, at once');
  assert.equal(fd.state.deployed, null);
  world.version = 'v2';
  await fd.poll(); // first sight of v2: not yet
  world.healthy = true;
  await fd.poll(); // v2 held still, server up
  assert.equal(calls.length, 3);
  assert.equal(calls[2].withFiles, true);
  assert.equal(calls[2].reuse, null, 'a new build is read and uploaded, not reused');
  assert.equal(fd.state.deployed, 'v2');
  await fd.poll();
  assert.equal(calls.length, 3, 'nothing more while nothing changes');
});

test('a tunnel restart during a slow upload: the last deployment names the newest tunnel', async () => {
  const NEWER = 'https://quiet-river-moon.trycloudflare.com';
  const { fd, calls, world } = door({ healthy: false });
  await fd.tunnelUp(ORIGIN);
  world.healthy = true;
  world.hold = gate();
  const upload = fd.poll(); // the files go up, slowly
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 2);
  assert.equal(fd.poll(), null, 'no second job is queued behind a deployment under way');
  const restart = fd.tunnelUp(NEWER);
  world.hold.open();
  world.hold = null;
  await Promise.all([upload, restart]);
  assert.equal(calls[1].named, NEWER, 'the slow deployment, made after the restart, already names the new tunnel');
  assert.equal(calls.at(-1).named, NEWER);
  assert.equal(fd.state.live, NEWER);
  assert.ok(calls.at(-1).reuse, 'the unchanged build is redeployed from its manifest');
});

test('a tunnel restart with an unchanged build redeploys from the manifest it has', async () => {
  const { fd, calls } = door();
  await fd.tunnelUp(ORIGIN);
  await fd.tunnelUp('https://quiet-river-moon.trycloudflare.com');
  assert.deepEqual(calls[1].reuse, { version: 'v1', manifest: { '/x.js': 'v1' } });
});

test('a tunnel restart right after a ship (before the next poll) uploads the new build, never the old manifest', async () => {
  const { fd, calls, world } = door();
  await fd.tunnelUp(ORIGIN);
  world.version = 'v2';
  await fd.tunnelUp('https://quiet-river-moon.trycloudflare.com');
  assert.equal(calls[1].withFiles, true);
  assert.equal(calls[1].reuse, null);
  assert.equal(fd.state.deployed, 'v2');
});

test('a rejected deployment changes nothing, and the next poll tries again', async () => {
  const { fd, calls, world, lines } = door();
  await fd.tunnelUp(ORIGIN);
  world.version = 'v2';
  world.failFront = true;
  await fd.poll();
  assert.equal(fd.state.deployed, 'v1', 'still the old deployment as far as anyone knows');
  assert.ok(lines.some((l) => /could not redeploy/.test(l)));
  world.failFront = false;
  await fd.poll();
  assert.equal(calls.at(-1).withFiles, false, 'the forwarder again');
  assert.equal(fd.state.deployed, null);
});

test('after a failed upload the files are not tried again until the wait is over', async () => {
  const { fd, calls, world } = door({ healthy: false });
  await fd.tunnelUp(ORIGIN);
  world.healthy = true;
  world.uploadFails = true;
  await fd.poll();
  assert.equal(calls.length, 2);
  assert.equal(fd.state.deployed, null);
  await fd.poll();
  assert.equal(calls.length, 2, 'waiting');
  world.uploadFails = false;
  world.clock += 61_000;
  await fd.poll();
  assert.equal(calls.length, 3);
  assert.equal(fd.state.deployed, 'v1');
});

test('the one-shot deploy takes an explicit branch, tunnel and build, never a default', () => {
  assert.deepEqual(parseArgs(['--deploy-pages', '--branch', 'main', '--origin', ORIGIN, '--dist', 'D:/x/dist']), { deployPages: true, branch: 'main', origin: ORIGIN, dist: 'D:/x/dist' });
  assert.deepEqual(parseArgs([]), { deployPages: false, branch: null, origin: null, dist: null });
  assert.throws(() => parseArgs(['--deploy-pages', '--origin', ORIGIN, '--dist', 'D:/x/dist']), /--branch/);
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'x', '--dist', 'D:/x/dist']), /--origin/);
  // Never this checkout's own dist/ by default: on main that would put a build the live server
  // does not serve on production.
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'cdn-preview', '--origin', ORIGIN]), /--dist/);
  assert.throws(() => parseArgs(['--deploy-pages', '--branch', 'x', '--origin', 'https://evil.example.com', '--dist', 'D:/x/dist']), /quick tunnel/);
  assert.throws(() => parseArgs(['--what']), /unknown/);
});

test('an API error names the endpoint but never the account', async () => {
  const account = 'c0ffee00c0ffee00c0ffee00c0ffee00';
  const refuse = async () => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 403 });
  const err = await deployPages({ token: 'SECRET', account }, 'unkneel', ORIGIN, { fetchImpl: refuse, log: { log() {}, error() {} } }).catch((e) => e);
  assert.ok(err instanceof Error);
  assert.match(err.message, /\/accounts\/…\/pages\/projects\/unkneel\/deployments: 10000: Authentication error/);
  assert.ok(!err.message.includes(account) && !err.message.includes('SECRET'), err.message);
  const lines = [];
  const dir = tinyDist();
  try {
    await deployPages({ token: 'SECRET', account }, 'unkneel', ORIGIN, { distDir: dir, fetchImpl: refuse, log: { log() {}, error: (m) => lines.push(m) }, upload: { backoffMs: 1 } }).catch(() => {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(lines.length > 0 && lines.every((l) => !l.includes(account)), lines.join('\n'));
});

test('the watchdog restarts a tunnel only after several failed checks in a row', () => {
  const dog = createWatchdog(3);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(true), false, 'a good check resets the count');
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), false);
  assert.equal(dog.record(false), true, 'the third failure in a row asks for a restart');
  assert.equal(dog.record(false), false, 'the count starts over after asking');
  dog.reset();
  assert.equal(dog.record(false), false);
});

test('the tunnel address is read from cloudflared log lines, and nothing else is taken for it', () => {
  assert.equal(parseTunnelUrl('2026-11-18T10:00:00Z INF |  https://brave-otter-nine.trycloudflare.com  |'), 'https://brave-otter-nine.trycloudflare.com');
  assert.equal(parseTunnelUrl('INF Requesting new quick Tunnel on trycloudflare.com...'), null);
  assert.equal(parseTunnelUrl('see https://developers.cloudflare.com/cloudflare-one/'), null);
  assert.equal(parseTunnelUrl(''), null);
  // A failed request for a tunnel names the API it asked (seen live, 2026-11-22): never a tunnel.
  assert.equal(parseTunnelUrl('ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": EOF'), null);
  assert.equal(parseTunnelUrl('ERR Error unmarshaling QuickTunnel response from https://api.trycloudflare.com/tunnel'), null);
  assert.equal(parseTunnelUrl('INF |  https://keep-baker-imposed-friends.trycloudflare.com  |'), 'https://keep-baker-imposed-friends.trycloudflare.com');
});

test('the Worker forwards to exactly the tunnel and names the address players used', () => {
  const src = workerSource('https://brave-otter-nine.trycloudflare.com');
  assert.match(src, /const ORIGIN = "https:\/\/brave-otter-nine\.trycloudflare\.com";/);
  assert.match(src, /X-Forwarded-Host', url\.host/);
  assert.match(src, /X-Forwarded-Proto', 'https'/);
  assert.match(src, /X-Forwarded-For', ip/);
  // The body and method go through untouched (WebSocket upgrades ride on the headers).
  assert.match(src, /method: request\.method, headers, body: request\.body/);
  // A tunnel that is down shows a plain "restarting" page, not Cloudflare's error page.
  assert.match(src, /if \(res\.status >= 520 && res\.status <= 530\) return down\(\);/);
  // Pages name the tunnel as the game server (wss), uncached, so play skips the Worker's hop.
  assert.match(src, /meta name="unkneel-server" content="' \+ ORIGIN\.replace\('https:\/\/', 'wss:\/\/'\)/);
  assert.match(src, /page\.headers\.set\('Cache-Control', 'no-store'\)/);
  assert.match(src, /page\.headers\.delete\('ETag'\)/);
});

test('the Worker is never deployed pointing anywhere but a quick tunnel', () => {
  for (const bad of ['http://brave-otter-nine.trycloudflare.com', 'https://evil.example.com', 'https://x.trycloudflare.com/path', 'https://a.trycloudflare.com";alert(1)//',
    'https://api.trycloudflare.com', 'https://brave-.trycloudflare.com', 'https://-otter.trycloudflare.com']) {
    assert.throws(() => workerSource(bad), /not a quick tunnel address/, bad);
  }
});

test('.env lines are read with either spelling of the keys and quotes dropped', () => {
  const env = parseEnv('CLOUDFARE_API_TOKEN="abc"\r\nCLOUDFLARE_ACCOUNT_ID=123\n# comment\nBAD LINE\n');
  assert.equal(env.CLOUDFARE_API_TOKEN, 'abc');
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, '123');
  assert.equal(Object.keys(env).length, 2);
});

test('the tunnel process gets the server priority; a refusal is said once, not at every restart', () => {
  const calls = [];
  const lines = [];
  const log = { warn: (m) => lines.push(m) };
  const ok = { setPriority: (pid, p) => calls.push([pid, p]), platform: 'win32' };
  assert.equal(raiseTunnelPriority(4321, {}, log, ok).applied, true);
  assert.deepEqual(calls, [[4321, constants.priority.PRIORITY_ABOVE_NORMAL]]);
  const refuse = { setPriority: () => { throw Object.assign(new Error('x'), { code: 'ERR_SYSTEM_ERROR', info: { code: 'EPERM' } }); }, platform: 'win32' };
  raiseTunnelPriority(1, { SERVER_PRIORITY: 'high' }, log, refuse);
  raiseTunnelPriority(2, { SERVER_PRIORITY: 'high' }, log, refuse);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /EPERM/);
});

/** Runs one request through the generated Worker; every fetch it makes is recorded, not sent. */
async function forward(path, { method = 'GET', headers = {} } = {}) {
  const origin = 'https://brave-otter-nine.trycloudflare.com';
  const worker = (await import(`data:text/javascript;base64,${Buffer.from(workerSource(origin)).toString('base64')}`)).default;
  const sent = [];
  const realFetch = globalThis.fetch;
  const realRewriter = globalThis.HTMLRewriter;
  globalThis.fetch = async (target, init) => {
    sent.push({ url: new URL(String(target)), init });
    return new Response('from the tunnel', { headers: { 'Content-Type': 'text/plain' } });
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
    return { res, sent, origin };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.HTMLRewriter = realRewriter;
  }
}

test('no path sends a request (or the player\'s cookie) anywhere but the tunnel', async () => {
  // "//host/x" is a protocol-relative reference: resolved against the tunnel it named another host
  // (2026-11-22: https://unkneel.pages.dev//example.com/ served example.com). A backslash is a
  // slash to the URL parser, so "/\host" is the same request.
  for (const path of ['//evil.example/x', '//evil.example', '//evil.example/?q=1', '/\\evil.example', '/\\\\evil.example/x', '\\\\evil.example', '//127.0.0.1:3000/x']) {
    const { res, sent } = await forward(path);
    assert.equal(sent.length, 0, `${path} was forwarded to ${sent[0]?.url}`);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', path);
  }
  // Encoded slashes and a URL inside the path stay paths on the tunnel (the game server 404s them).
  for (const [path, expected] of [['/%2F%2Fevil.example', '/%2F%2Fevil.example'], ['/https://evil.example/x', '/https://evil.example/x'],
    ['/assets/main-AAAA1111.js?v=1', '/assets/main-AAAA1111.js'], ['/', '/'], ['/r/ABCD2345', '/r/ABCD2345']]) {
    const { sent, origin } = await forward(path);
    assert.equal(sent.length, 1, path);
    assert.equal(sent[0].url.origin, origin, path);
    assert.equal(sent[0].url.pathname, expected, path);
  }
  const query = await forward('/?room=ABCD&x=//evil.example');
  assert.equal(query.sent[0].url.href, 'https://brave-otter-nine.trycloudflare.com/?room=ABCD&x=//evil.example');
});
