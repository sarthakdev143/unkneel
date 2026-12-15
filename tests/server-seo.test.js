// Search engines and link previews: the real client/index.html served by the real server names
// the origin it was opened at (canonical address, Open Graph / X card, structured data), per Host
// and, behind a trusted proxy, per X-Forwarded-Proto / -Host; robots.txt and sitemap.xml are made
// the same way; the share image, icons and web app manifest go out with the right types.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request, createServer } from 'node:http';
import { cp, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { startServer } from '../server/index.js';
import { SITE_ORIGIN_TOKEN, GAME_NAME_TOKEN, GAME_NAME_HEAD_TOKEN, GAME_NAME_TAIL_TOKEN, createStaticHandler, robotsTxt, sitemapXml } from '../server/static.js';
import { cleanHost, parseProxyTrust, requestOrigin } from '../server/address.js';
import { GAME_NAME, GAME_NAME_PARTS, MAX_PLAYERS } from '../shared/constants.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const HOST = 'play.example.com:8080';
const ORIGIN = `http://${HOST}`;

let dir;
let dist;
let ownDist;
let open; // TRUST_PROXY off
let trusting; // TRUST_PROXY=1 (the test client connects from loopback)
let own; // a dist/ that carries its own robots.txt

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'breachline-seo-'));
  dist = join(dir, 'dist');
  await cp(join(ROOT, 'client', 'public'), dist, { recursive: true });
  // The build writes favicon.svg from the logo-mark slot (tools/brandSlots.mjs); this dist does the same.
  await writeFile(join(dist, 'favicon.svg'), await readFile(join(ROOT, 'client', 'public', 'brand', 'logo-mark.svg')));
  await writeFile(join(dist, 'index.html'), await readFile(join(ROOT, 'client', 'index.html')));
  await writeFile(join(dist, 'feed.xml'), '<?xml version="1.0"?><feed/>\n');
  ownDist = join(dir, 'own');
  await mkdir(ownDist, { recursive: true });
  await writeFile(join(ownDist, 'index.html'), '<!doctype html><title>x</title>\n');
  await writeFile(join(ownDist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  open = await startServer({ port: 0, distDir: dist, quiet: true, trustProxy: '' });
  trusting = await startServer({ port: 0, distDir: dist, quiet: true, trustProxy: '1' });
  own = await startServer({ port: 0, distDir: ownDist, quiet: true, trustProxy: '' });
});
after(async () => {
  await Promise.all([open.close(), trusting.close(), own.close()]);
  await rm(dir, { recursive: true, force: true });
});

/** A request with exactly these headers (fetch would not let a test choose Host). */
function raw(server, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: server.port, path, method, headers: { host: HOST, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

/** Attributes of every `<tag ...>` in an HTML string. */
function tags(html, name) {
  const out = [];
  for (const m of html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))) {
    const attrs = {};
    for (const a of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1].toLowerCase()] = a[2];
    out.push(attrs);
  }
  return out;
}

/** The page's head as link previews and crawlers read it. */
function head(html) {
  const metas = tags(html, 'meta');
  const meta = (key) => metas.find((m) => m.property === key || m.name === key)?.content;
  const link = (rel) => tags(html, 'link').find((l) => l.rel === rel)?.href;
  const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  return { meta, link, title: /<title>([^<]*)<\/title>/.exec(html)?.[1], ld: ld ? JSON.parse(ld[1]) : null };
}

/** Width and height of a baseline or progressive JPEG (its first SOF segment). */
function jpegSize(buf) {
  assert.ok(buf[0] === 0xff && buf[1] === 0xd8, 'a JPEG');
  for (let i = 2; i + 9 < buf.length;) {
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('no SOF segment');
}

test('the page names the origin it was opened at: canonical address, link preview, structured data', async () => {
  const res = await raw(open, '/');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-cache');
  const html = res.body.toString();
  assert.ok(!html.includes(SITE_ORIGIN_TOKEN), 'every placeholder is filled in');
  assert.ok(!html.includes('__GAME_NAME'), 'every name token is filled in');
  assert.ok(html.includes(`>${GAME_NAME_PARTS[0]}<span>${GAME_NAME_PARTS[1]}</span><`), 'the splash wordmark: the accent on the second half');
  assert.match(html, /<html lang="en">/);
  const page = head(html);

  assert.ok(page.title.startsWith(GAME_NAME) && page.title.length <= 60, `title "${page.title}" (${page.title.length} chars)`);
  const description = page.meta('description');
  assert.ok(description.length >= 120 && description.length <= 160, `description is ${description.length} chars`);
  assert.equal(page.link('canonical'), `${ORIGIN}/`);
  assert.equal(page.link('icon'), '/favicon.svg');
  assert.equal(page.link('manifest'), '/site.webmanifest');
  assert.equal(page.link('apple-touch-icon'), '/apple-touch-icon.png');
  assert.equal(page.meta('theme-color'), '#07080a');

  assert.equal(page.meta('og:type'), 'website');
  assert.equal(page.meta('og:site_name'), GAME_NAME);
  assert.equal(page.meta('og:title'), page.title);
  assert.equal(page.meta('og:description'), description);
  assert.equal(page.meta('og:url'), undefined, 'no og:url: a card must link to the invite it was made from');
  assert.equal(page.meta('og:image'), `${ORIGIN}/og-image.jpg`);
  assert.equal(page.meta('og:image:type'), 'image/jpeg');
  assert.equal(page.meta('og:image:width'), '1200');
  assert.equal(page.meta('og:image:height'), '630');
  assert.ok(page.meta('og:image:alt'));
  assert.equal(page.meta('twitter:card'), 'summary_large_image');

  assert.equal(page.ld['@context'], 'https://schema.org');
  assert.equal(page.ld['@type'], 'VideoGame');
  assert.equal(page.ld.name, GAME_NAME);
  assert.equal(page.ld.url, `${ORIGIN}/`);
  assert.equal(page.ld.image, `${ORIGIN}/og-image.jpg`);
  assert.equal(page.ld.numberOfPlayers.maxValue, MAX_PLAYERS);
  assert.equal(page.ld.offers.price, '0');
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one h1 (in the no-JavaScript notice)');
});

test('the page under another spelling of its name never goes out raw (a case-insensitive disk)', async () => {
  for (const path of ['/INDEX.HTML', '/Index.html', '/INDEX~1.HTM', '/index.html.', '/index.html%20', '/index.html::$DATA']) {
    const res = await raw(open, path);
    const body = res.body.toString('utf8');
    for (const token of ['__SITE_ORIGIN__', '__GA_ID__', '__CLARITY_ID__']) {
      assert.ok(!body.includes(token), `${path}: no raw ${token} (status ${res.status})`);
    }
    if (res.status === 200) assert.equal(head(body).link('canonical'), `${ORIGIN}/`, `${path}: the filled-in page`);
    else assert.equal(res.status, 404, path);
  }
});

test('an invite link and a deep link carry the root canonical address; the query never reaches the page', async () => {
  for (const path of ['/?room=K7QXM', '/lobby/K7QXM', '/index.html?room=K7QXM']) {
    const res = await raw(open, path);
    assert.equal(res.status, 200, path);
    const html = res.body.toString();
    assert.equal(head(html).link('canonical'), `${ORIGIN}/`, path);
    assert.ok(!html.includes('K7QXM'), path);
  }
});

test('ETag and Vary follow the origin: one host\'s copy is never revalidated for another', async () => {
  const a = await raw(open, '/');
  const b = await raw(open, '/', { headers: { host: '192.168.1.20:3000' } });
  assert.ok(a.headers.etag && b.headers.etag);
  assert.notEqual(a.headers.etag, b.headers.etag);
  for (const name of ['Accept-Encoding', 'Host', 'X-Forwarded-Host', 'X-Forwarded-Proto']) assert.ok(a.headers.vary.split(/,\s*/).includes(name), `Vary names ${name}`);
  const cross = await raw(open, '/', { headers: { host: '192.168.1.20:3000', 'if-none-match': a.headers.etag } });
  assert.equal(cross.status, 200);
  assert.equal(head(cross.body.toString()).link('canonical'), 'http://192.168.1.20:3000/');
  const same = await raw(open, '/', { headers: { 'if-none-match': a.headers.etag } });
  assert.equal(same.status, 304);
  assert.equal(same.body.length, 0);
  assert.equal(same.headers.etag, a.headers.etag);
  assert.equal(same.headers.vary, a.headers.vary);
  assert.equal(same.headers['cache-control'], 'no-cache');
});

test('the filled-in page is compressed on request, and HEAD gives its length', async () => {
  const plainPage = await raw(open, '/');
  assert.equal(plainPage.headers['content-encoding'], undefined);
  assert.equal(Number(plainPage.headers['content-length']), plainPage.body.length);
  assert.ok(plainPage.body.length > 1024, 'big enough to be worth compressing');
  const br = await raw(open, '/', { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.ok(brotliDecompressSync(br.body).equals(plainPage.body));
  const gz = await raw(open, '/', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.ok(gunzipSync(gz.body).equals(plainPage.body));
  const again = await raw(open, '/', { headers: { 'accept-encoding': 'br' } });
  assert.ok(again.body.equals(br.body), 'the same copy for the same origin');
  const other = await raw(open, '/', { headers: { 'accept-encoding': 'br', host: 'other.example' } });
  assert.match(brotliDecompressSync(other.body).toString(), /<link rel="canonical" href="http:\/\/other\.example\/"/);
  const headReq = await raw(open, '/', { method: 'HEAD' });
  assert.equal(headReq.status, 200);
  assert.equal(headReq.body.length, 0);
  assert.equal(Number(headReq.headers['content-length']), plainPage.body.length);
  // A byte range of the page is not served: the whole page goes out.
  const ranged = await raw(open, '/', { headers: { range: 'bytes=0-9' } });
  assert.equal(ranged.status, 200);
  assert.ok(ranged.body.equals(plainPage.body));
});

test('a Host header that is not a plain host name is never printed into the page', async () => {
  const hostile = [
    'evil.example"><script>alert(1)</script>',
    "evil.example'onload='x",
    'evil.example/<b>',
    'two words.example',
    'evil.example:99999',
    'evil.example:0',
    'evil.example:80:80',
    '[::1',
    'evil.example\\x',
    'evil.example@other',
    `${'a'.repeat(300)}.example`,
  ];
  for (const host of hostile) {
    const res = await raw(open, '/', { headers: { host } });
    assert.equal(res.status, 200, host);
    const html = res.body.toString();
    assert.ok(!html.includes('evil') && !html.includes('alert(1)') && !html.includes('aaaa'), `${host} reached the page`);
    const page = head(html);
    assert.equal(page.link('canonical'), '/', `${host}: root-relative fallback`);
    assert.equal(page.meta('og:image'), '/og-image.jpg', host);
    assert.equal(page.ld.url, '/', host);
  }
  // Ordinary names are kept, lowercased: a LAN address, IPv6, a tunnel name, a plain name.
  for (const [host, origin] of [
    ['192.168.1.20:3000', 'http://192.168.1.20:3000'],
    ['[::1]:3000', 'http://[::1]:3000'],
    ['Quiet-Fox-12.TryCloudflare.com', 'http://quiet-fox-12.trycloudflare.com'],
    ['gamebox', 'http://gamebox'],
  ]) {
    const res = await raw(open, '/', { headers: { host } });
    assert.equal(head(res.body.toString()).link('canonical'), `${origin}/`, host);
  }
});

test('X-Forwarded-Proto and -Host count only from a proxy the server trusts (TRUST_PROXY)', async () => {
  const forwarded = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'play.example.org', 'x-forwarded-for': '203.0.113.9' };
  const ignored = await raw(open, '/?room=K7QXM', { headers: forwarded });
  // TRUST_PROXY off: a tunnel on this machine (cloudflared, ngrok) still names the scheme players
  // used, so previews of a shared tunnel link say https; its host is not believed.
  assert.equal(head(ignored.body.toString()).link('canonical'), `https://${HOST}/`, 'TRUST_PROXY off: a local proxy names the scheme only');
  const believed = await raw(trusting, '/?room=K7QXM', { headers: forwarded });
  const page = head(believed.body.toString());
  assert.equal(page.link('canonical'), 'https://play.example.org/');
  assert.equal(page.meta('og:image'), 'https://play.example.org/og-image.jpg');
  // A proxy that sets only the scheme (cloudflared, Caddy, nginx with X-Forwarded-Proto): Host stays.
  const schemeOnly = await raw(trusting, '/', { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(head(schemeOnly.body.toString()).link('canonical'), `https://${HOST}/`);
  // Nonsense from a trusted proxy is not printed either.
  const junk = await raw(trusting, '/', { headers: { 'x-forwarded-proto': 'javascript', 'x-forwarded-host': 'x"><script>' } });
  const junkHtml = junk.body.toString();
  assert.equal(head(junkHtml).link('canonical'), `${ORIGIN}/`);
  assert.ok(!junkHtml.includes('javascript:') && !junkHtml.includes('x"><script>'));
  // The same origin is the same copy; another scheme is another copy.
  assert.notEqual(believed.headers.etag, ignored.headers.etag);
});

test('requestOrigin: which proxy is believed and which list entry it wrote', () => {
  const req = (peer, headers) => ({ socket: { remoteAddress: peer }, headers });
  const off = parseProxyTrust('');
  const local = parseProxyTrust('1');
  const remote = parseProxyTrust('10.0.0.5', '2');
  const headers = { host: 'internal:3000', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'play.example.com' };
  assert.equal(requestOrigin(req('127.0.0.1', headers), off), 'https://internal:3000', 'TRUST_PROXY off, a local tunnel: its scheme, never its host');
  assert.equal(requestOrigin(req('203.0.113.7', headers), off), 'http://internal:3000', 'TRUST_PROXY off, a remote client: nothing');
  assert.equal(requestOrigin(req('127.0.0.1', { ...headers, 'x-forwarded-proto': 'ftp' }), off), 'http://internal:3000', 'only http or https');
  assert.equal(requestOrigin(req('::ffff:127.0.0.1', headers), local), 'https://play.example.com');
  assert.equal(requestOrigin(req('10.0.0.5', headers), local), 'http://internal:3000', 'not a named proxy');
  assert.equal(requestOrigin(req('203.0.113.7', headers), remote), 'http://internal:3000', 'a client straight to the port');
  // Two proxies in front: the entry the outer one wrote is the second from the right; a client-made one is left of it.
  const listed = { host: 'internal:3000', 'x-forwarded-proto': 'http, https, http', 'x-forwarded-host': 'spoof.example, play.example.com, internal' };
  assert.equal(requestOrigin(req('10.0.0.5', listed), remote), 'https://play.example.com');
  assert.equal(requestOrigin(req('10.0.0.5', { host: 'h' }), remote), 'http://h', 'a proxy that sends none of them');
  assert.equal(requestOrigin(req('127.0.0.1', {}), off), '', 'no Host at all');
  assert.equal(cleanHost('Example.COM:443'), 'example.com:443');
  assert.equal(cleanHost('example.com:65536'), '');
  assert.equal(cleanHost(' example.com '), 'example.com');
  assert.equal(cleanHost('ex"ample.com'), '');
});

test('robots.txt and sitemap.xml are made per origin, and a robots.txt in dist/ wins', async () => {
  const robots = await raw(open, '/robots.txt');
  assert.equal(robots.status, 200);
  assert.equal(robots.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(robots.headers['cache-control'], 'public, max-age=3600');
  assert.match(robots.headers.vary, /Host/);
  const text = robots.body.toString();
  assert.match(text, /^User-agent: \*$/m);
  assert.match(text, /^Disallow: \/ws$/m);
  assert.match(text, /^Disallow: \/api\/$/m);
  assert.match(text, /^Disallow: \/r\/$/m);
  assert.ok(!/^Disallow: \/\s*$/m.test(text), 'the page itself may be crawled');
  assert.match(text, new RegExp(`^Sitemap: ${ORIGIN}/sitemap\\.xml$`, 'm'));
  assert.equal(text, robotsTxt(ORIGIN));
  const viaProxy = await raw(trusting, '/robots.txt', { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(viaProxy.body.toString(), new RegExp(`^Sitemap: https://${HOST}/sitemap\\.xml$`, 'm'));
  const noHost = await raw(open, '/robots.txt', { headers: { host: 'bad host' } });
  assert.equal(noHost.status, 200);
  assert.ok(!noHost.body.toString().includes('Sitemap'), 'no sitemap without an absolute address');
  assert.equal((await raw(open, '/robots.txt', { method: 'HEAD' })).body.length, 0);

  const sitemap = await raw(open, '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.equal(sitemap.headers['content-type'], 'application/xml; charset=utf-8');
  assert.match(sitemap.headers.vary, /Host/);
  const xml = sitemap.body.toString();
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal((xml.match(/<loc>/g) || []).length, 1, 'the game is one page');
  assert.match(xml, new RegExp(`<loc>${ORIGIN}/</loc>`));
  const built = await stat(join(dist, 'index.html'));
  assert.match(xml, new RegExp(`<lastmod>${new Date(built.mtimeMs).toISOString().slice(0, 10)}</lastmod>`));
  assert.equal(xml, sitemapXml(ORIGIN, built.mtimeMs));
  assert.equal((await raw(open, '/sitemap.xml', { headers: { host: 'bad host' } })).status, 404);

  const ownRobots = await raw(own, '/robots.txt');
  assert.equal(ownRobots.status, 200);
  assert.equal(ownRobots.body.toString(), 'User-agent: *\nDisallow: /\n');
  assert.equal(ownRobots.headers['content-type'], 'text/plain; charset=utf-8');
});

test('the share image, icons and web app manifest exist and go out with their types', async () => {
  const image = await raw(open, '/og-image.jpg');
  assert.equal(image.status, 200);
  assert.equal(image.headers['content-type'], 'image/jpeg');
  assert.deepEqual(jpegSize(image.body), { width: 1200, height: 630 }, 'the size the page announces');
  assert.ok(image.body.length < 300 * 1024, `small enough for every preview crawler (${image.body.length} bytes)`);

  const manifestRes = await raw(open, '/site.webmanifest');
  assert.equal(manifestRes.status, 200);
  assert.equal(manifestRes.headers['content-type'], 'application/manifest+json; charset=utf-8');
  assert.equal(manifestRes.headers['cache-control'], 'no-cache', 'filled in per request, like the page');
  assert.ok(manifestRes.headers.etag);
  assert.ok(!manifestRes.body.toString().includes('__GAME_NAME'), 'no token left');
  const manifest = JSON.parse(manifestRes.body.toString());
  assert.equal(manifest.name, GAME_NAME);
  assert.equal(manifest.short_name, GAME_NAME);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.theme_color, '#07080a');
  for (const icon of manifest.icons) {
    const res = await raw(open, icon.src);
    assert.equal(res.status, 200, icon.src);
    assert.equal(res.headers['content-type'], icon.type, icon.src);
    if (icon.type === 'image/png') {
      const [w, h] = icon.sizes.split('x').map(Number);
      assert.deepEqual([res.body.readUInt32BE(16), res.body.readUInt32BE(20)], [w, h], `${icon.src} is ${icon.sizes}`);
    }
  }
  const touch = await raw(open, '/apple-touch-icon.png');
  assert.equal(touch.headers['content-type'], 'image/png');
  assert.deepEqual([touch.body.readUInt32BE(16), touch.body.readUInt32BE(20)], [180, 180]);
  const feed = await raw(open, '/feed.xml');
  assert.equal(feed.headers['content-type'], 'application/xml; charset=utf-8');
});

test('the name tokens: one constant fills the page and the manifest; another name changes both', async () => {
  assert.deepEqual([GAME_NAME_TOKEN, GAME_NAME_HEAD_TOKEN, GAME_NAME_TAIL_TOKEN], ['__GAME_NAME__', '__GAME_NAME_HEAD__', '__GAME_NAME_TAIL__']);
  const source = await readFile(join(ROOT, 'client', 'index.html'), 'utf8');
  assert.ok(source.includes(GAME_NAME_TOKEN) && source.includes(GAME_NAME_HEAD_TOKEN) && source.includes(GAME_NAME_TAIL_TOKEN), 'the page names itself only through the tokens');
  const handler = createStaticHandler(dist, { gameName: ['TEST', 'NAME'] });
  const server = createServer((req, res) => handler(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const at = { port: server.address().port };
    const page = head((await raw(at, '/')).body.toString());
    assert.ok(page.title.startsWith('TESTNAME:'), page.title);
    assert.equal(page.meta('og:site_name'), 'TESTNAME');
    assert.equal(page.ld.name, 'TESTNAME');
    const manifest = JSON.parse((await raw(at, '/site.webmanifest')).body.toString());
    assert.equal(manifest.name, 'TESTNAME');
  } finally {
    await new Promise((done) => server.close(done));
  }
});
