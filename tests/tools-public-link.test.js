// tools/public-link.mjs: the parts that decide what goes public (the tunnel address it trusts,
// the Worker it deploys, the .env it reads). The network side is exercised by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:os';
import { parseTunnelUrl, workerSource, parseEnv, createWatchdog, pagesDeployForm, raiseTunnelPriority } from '../tools/public-link.mjs';

test('the Pages deployment is the same forwarding code as the Worker, with no static files', async () => {
  const origin = 'https://brave-otter-nine.trycloudflare.com';
  const form = pagesDeployForm(origin);
  assert.equal(form.get('manifest'), '{}', 'every request goes to _worker.js');
  assert.equal(form.get('branch'), 'main', 'the production branch, so unkneel.pages.dev serves it');
  assert.equal(await form.get('_worker.js').text(), workerSource(origin));
  assert.throws(() => pagesDeployForm('https://evil.example.com'), /not a quick tunnel address/);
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
  for (const bad of ['http://brave-otter-nine.trycloudflare.com', 'https://evil.example.com', 'https://x.trycloudflare.com/path', 'https://a.trycloudflare.com";alert(1)//']) {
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
