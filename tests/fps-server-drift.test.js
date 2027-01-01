// Drift guard: the Cloudflare Durable Object host (fps-server) against the Node
// server and shared/. The host reuses the production stack by import, so most of
// what it needs (protocol codes, tick rates, the gateway policy constants) is NOT
// a copy — there is nothing to compare. What IS written twice, by hand, in two
// files, and can drift without a single test failing:
//   1. the sweep cadence: gateway.js SWEEP_INTERVAL_MS (a literal) and GameRoom's
//      SWEEP_MS (WS_PING_INTERVAL_MS / 4) — the same 500 ms, two derivations;
//   2. the `welcome` payload: the same ten fields (plus the conditional guestToken and
//      client extras) built in server/gateway.js and fps-server/src/GameRoom.js;
//   3. the gateway's message-classification line (the Connection.allow buckets);
//   4. the config names both hosts read: ENABLE_GRAVEYARD, GA_ID, CLARITY_ID;
//   5. the /ws route (client endpoint, gateway, Worker, GameRoom) and the dist/
//      tree both hosts serve (vite outDir, wrangler assets + run_worker_first,
//      server DEFAULT_DIST).
// GameRoom.js IS importable under Node (fps-server-heartbeat.test.js already does
// it: the Workers globals are only touched inside fetch()), so its welcome payload
// is EXECUTED here. The gateway's welcome is a closure inside createGateway, and
// importing server/gateway.js would pull the Node-only `ws` package in (the reason
// server/gatewayConstants.js exists), so that side is pinned by source text, in
// the style of fps-server-constants.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { GameRoom } from '../fps-server/src/GameRoom.js';
import { initMaps, selectableMaps, defaultMapId } from '../shared/maps/index.js';
import { PROTOCOL_VERSION, TICK_RATE, SNAPSHOT_RATE, MAX_PLAYERS, WS_PING_INTERVAL_MS, GAME_NAME } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { NO_ACCOUNTS } from '../server/gatewayConstants.js';
import { createStaticHandler } from '../server/static.js';
import { RoomManager } from '../server/roomManager.js';
import { createHarness } from '../server/testkit.js';
import { socketUrl } from '../client/src/net/endpoint.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const root = fileURLToPath(new URL('../', import.meta.url));

// The DO builds the maps in its constructor (blockConcurrencyWhile); welcome names
// them, so build them once here, exactly as server/index.js's boot does.
await initMaps({ build: true });

/** A GameRoom with the Durable Object platform stubbed (maps already built above). */
function makeRoom(env = {}) {
  const state = { blockConcurrencyWhile() { /* maps: built above */ } };
  return new GameRoom(state, env, () => 0);
}

/** Run welcome() and keep what it sent. */
function captureWelcome(room, conn = {}) {
  let out = null;
  room.welcome({ sendMsg(type, fields) { out = { type, fields }; }, ...conn });
  assert.ok(out, 'welcome sent a message');
  return out;
}

/** The key -> value text of a source file's `S2C.WELCOME` object literal. */
function welcomeLiteral(file) {
  const text = src(file);
  const start = text.indexOf('S2C.WELCOME, {');
  assert.ok(start > 0, `${file} builds a welcome`);
  const block = text.slice(start, text.indexOf('\n    });', start));
  const out = new Map();
  for (const line of block.split('\n')) {
    const m = line.match(/^\s+([A-Za-z_$][\w$]*):\s*(.+)$/);
    if (m) out.set(m[1], m[2].replace(/,$/, '').trim());
  }
  return out;
}

// Kept as a pin (the gateway literal): SWEEP_INTERVAL_MS is private to createGateway's closure
// and its setInterval is the only reader; the DO cadence is driven in fps-server-heartbeat.
test('the sweep cadence is the gateway\'s 500 ms on both hosts', () => {
  const gateway = src('server/gateway.js');
  const literal = gateway.match(/const SWEEP_INTERVAL_MS = (\d+);/);
  assert.ok(literal, 'gateway.js declares its sweep interval');
  const room = src('fps-server/src/GameRoom.js');
  assert.match(room, /const SWEEP_MS = WS_PING_INTERVAL_MS \/ 4;/,
    'the DO sweep is derived from the shared ping interval');
  assert.equal(Number(literal[1]), WS_PING_INTERVAL_MS / 4,
    'the gateway\'s literal and the DO\'s derivation are the same cadence');
});

test('the DO welcome is the gateway welcome, minus the accounts extras', () => {
  const gateway = welcomeLiteral('server/gateway.js');
  const room = welcomeLiteral('fps-server/src/GameRoom.js');
  // The conditional extras ride spread lines on both hosts, not literal keys: guestToken when
  // the hello minted a guest (Node accounts; the DO's degraded token) and client when the host
  // names the bundle it serves (Node: its dist's entry; the DO: the CLIENT_BUILD var).
  const extras = ['guestToken', 'client'];
  const shared = [...gateway.keys()].filter((k) => !extras.includes(k));
  assert.deepEqual([...room.keys()], shared, 'the two welcome payloads carry the same fields');
  // Same field, same value expression: a hard-coded tickRate on either host, or a
  // field added to one welcome only, fails here. The env reads normalize so
  // `process.env.X` (Node) and `this.env.X` (Workers var) compare as one.
  const norm = (v) => v.replace(/process\.env\.|this\.env\./g, 'ENV.');
  // The one field the DO host reduces: it ships no accounts service, so it always
  // sends what the gateway sends with accounts: null (pinned below, executed).
  const reduced = new Map([['accounts', 'NO_ACCOUNTS']]);
  for (const [key, value] of room) {
    if (reduced.has(key)) {
      assert.equal(norm(value), reduced.get(key), `welcome.${key} on the DO host`);
      assert.match(gateway.get(key), /NO_ACCOUNTS$/, `welcome.${key} falls back to the same constant on Node`);
      continue;
    }
    assert.equal(norm(value), norm(gateway.get(key)), `welcome.${key} says something else on the DO host`);
  }
});

test('the DO welcome, executed, sends the shared values and no literal of its own', () => {
  const room = makeRoom();
  const { type, fields } = captureWelcome(room);
  assert.equal(type, S2C.WELCOME);
  assert.deepEqual(Object.keys(fields), [...welcomeLiteral('fps-server/src/GameRoom.js').keys()],
    'the source-pinned field list is the one welcome() really sends');
  assert.equal(fields.v, PROTOCOL_VERSION);
  assert.equal(fields.build, BUILD_ID);
  assert.equal(typeof fields.serverTime, 'number');
  assert.equal(fields.tickRate, TICK_RATE);
  assert.equal(fields.snapshotRate, SNAPSHOT_RATE);
  assert.equal(fields.maxPlayers, MAX_PLAYERS);
  assert.deepEqual(fields.maps, selectableMaps().map((m) => ({ id: m.id, name: m.name, blurb: m.blurb })));
  assert.equal(fields.defaultMapId, defaultMapId());
  assert.equal(fields.accounts, NO_ACCOUNTS, 'no accounts service here, as on a Node server with accounts: null');
  assert.equal('client' in fields, false, 'no CLIENT_BUILD var: no client field, as Node sends none without a built dist');
  assert.equal(captureWelcome(makeRoom({ CLIENT_BUILD: 'main-CXNt22gP.js' })).fields.client, 'main-CXNt22gP.js',
    'the CLIENT_BUILD var is sent as welcome.client, naming the bundle the DO host serves');
  assert.equal('client' in captureWelcome(makeRoom({ CLIENT_BUILD: '' })).fields, false,
    'an empty CLIENT_BUILD names no bundle: no client field');
  assert.match(src('server/gateway.js'), /\.\.\.\(clientBuild \? \{ client: clientBuild \} : \{\}\)/,
    'Node welcome spreads client only when its dist named a bundle');
  assert.match(src('fps-server/src/GameRoom.js'), /\.\.\.\(this\.env\.CLIENT_BUILD \? \{ client: this\.env\.CLIENT_BUILD \} : \{\}\)/,
    'the DO welcome spreads client the same conditional way');
  assert.equal('guestToken' in fields, false, 'no minted guest token: no guestToken field');
  const token = `g.${'a'.repeat(32)}.do`;
  assert.equal(captureWelcome(makeRoom(), { mintedGuestToken: token }).fields.guestToken, token,
    'a hello that minted a guest sends its degraded token, as Node accounts sends the signed one');
  assert.match(src('server/gateway.js'), /\.\.\.\(extra\.guestToken \? \{ guestToken: extra\.guestToken \} : \{\}\)/,
    'Node welcome spreads guestToken only when bindHello minted one');
  assert.match(src('fps-server/src/GameRoom.js'), /\.\.\.\(conn\.mintedGuestToken \? \{ guestToken: conn\.mintedGuestToken \} : \{\}\)/,
    'the DO welcome spreads its degraded guestToken the same conditional way');

  assert.equal(fields.graveyard, false, 'off unless the var says otherwise');
  assert.equal(captureWelcome(makeRoom({ ENABLE_GRAVEYARD: '1' })).fields.graveyard, true,
    'the same ENABLE_GRAVEYARD=1 the Node server reads');
});

test('the gateway\'s rate-limit classification is the same on both hosts', () => {
  const line = (text) => {
    const m = text.match(/const kind = msg\.t === C2S\.INPUT[^;]*;/);
    assert.ok(m, 'the classification line exists');
    return m[0];
  };
  assert.equal(line(src('fps-server/src/GameRoom.js')), line(src('server/gateway.js')),
    'the Connection.allow buckets must not be extended on one host only');
  // C2S.PING has no bucket of its own: it must reach the 'other' fallback on both hosts,
  // even if a future edit changed the line identically on both.
  for (const file of ['server/gateway.js', 'fps-server/src/GameRoom.js']) {
    assert.match(line(src(file)), /: 'other';$/, `C2S.PING falls in the 'other' bucket (${file})`);
    assert.doesNotMatch(line(src(file)), /C2S\.PING/, `C2S.PING must not gain its own bucket branch (${file})`);
  }
});

// Kept as a pin: a census of env names read across two hosts — absence/presence across whole
// trees is a source scan by construction (the names' effects are driven where they are read).
test('the config names both hosts read are the same names', () => {
  const node = new Set([...src('server/gateway.js').matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]));
  for (const file of readdirSync(new URL('../server/', import.meta.url))) {
    if (!file.endsWith('.js')) continue;
    for (const m of src(`server/${file}`).matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) node.add(m[1]);
  }
  const cf = new Set();
  for (const file of ['GameRoom.js', 'index.js']) {
    for (const m of src(`fps-server/src/${file}`).matchAll(/(?<![\w$])env\.([A-Z][A-Z0-9_]*)/g)) cf.add(m[1]);
  }
  // A shared setting: a rename on either host leaves the other reading the old name.
  for (const name of ['ENABLE_GRAVEYARD', 'GA_ID', 'CLARITY_ID']) {
    assert.ok(node.has(name), `server/ reads ${name}`);
    assert.ok(cf.has(name), `fps-server/src/ reads ${name}`);
  }
});

test('the /ws route is the same path on the client, the gateway and the Worker', async () => {
  assert.equal(socketUrl({ protocol: 'http:', host: 'game.test' }, null), 'ws://game.test/ws', 'the client connects to /ws');
  assert.equal(socketUrl({ protocol: 'https:', host: 'game.test' }, null), 'wss://game.test/ws', 'over https too');
  // Kept as a pin: the gateway's upgrade gate sits inside createGateway's http handler (the
  // `ws` package), with no exported predicate to drive; the other three hops are executed here.
  assert.match(src('server/gateway.js'), /pathname !== '\/ws'/, 'the gateway upgrades /ws');
  const { default: worker } = await import('../fps-server/src/index.js');
  const routed = [];
  const res = await worker.fetch(new Request('https://game.test/ws?room=lagoon'), {
    GAME_ROOM: {
      idFromName: (name) => { routed.push(name); return name; },
      get: (id) => ({ fetch: async () => new Response(`do:${id}`) }),
    },
  });
  assert.equal(await res.text(), 'do:lagoon', 'the Worker routes /ws to the named room DO');
  assert.deepEqual(routed, ['lagoon']);
  const room = makeRoom();
  for (const url of ['https://game.test/other', 'https://game.test/ws']) {
    const rejected = await room.fetch(new Request(url));
    assert.equal(rejected.status, 426, `the DO accepts only a /ws upgrade (${url})`);
  }
});

// Kept as pins: wrangler.toml, vite.config.js and server/index.js's DEFAULT_DIST are deploy
// configuration — the text is the artefact (the Node distDir default is private to startServer).
test('both hosts serve the one dist/ vite writes', () => {
  const wrangler = src('fps-server/wrangler.toml').match(/^directory = "(.+)"$/m);
  assert.ok(wrangler, 'wrangler.toml names the assets directory');
  // The Worker must run first (for /ws routing and index token filling); without this the
  // asset layer answers matching paths and the Worker never sees them.
  assert.match(src('fps-server/wrangler.toml'), /^\[assets\][\s\S]*^run_worker_first = true$/m,
    'the Worker, not the asset layer, answers first');
  const viteRoot = src('vite.config.js').match(/^\s+root: '([^']+)'/m);
  const viteOut = src('vite.config.js').match(/^\s+outDir: '([^']+)'/m);
  assert.ok(viteRoot && viteOut, 'vite.config.js names its root and outDir');
  const served = resolve(root, 'fps-server', wrangler[1]);
  assert.equal(served, resolve(root, viteRoot[1], viteOut[1]), 'the Worker serves the tree vite builds');
  assert.match(src('server/index.js'), /const DEFAULT_DIST = resolve\(REPO_ROOT, 'dist'\)/);
  assert.equal(served, resolve(root, 'dist'), 'and the Node server serves the same tree');
});

// Deployment config (2026-12-17 audit: M1 process.env, M2 PVS_CULL, M4 headers).
/** The header values server/static.js sends on a Node page answer, driven through its real
 *  handler on a scratch dist (an https Origin, so HSTS rides along as a secure page sees it). */
async function nodeHeaders() {
  const dir = await mkdtemp(join(tmpdir(), 'unkneel-drift-'));
  try {
    await writeFile(join(dir, 'index.html'), '<html lang="en"></html>');
    const server = createServer(createStaticHandler(dir, { analytics: { ga: '', clarity: '' } }));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { origin: 'https://game.test' } });
      const headers = Object.fromEntries(['content-security-policy', 'referrer-policy', 'permissions-policy', 'strict-transport-security', 'x-content-type-options'].map((n) => [n, res.headers.get(n)]));
      await res.text();
      return headers;
    } finally {
      server.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Kept as pins (the wrangler.toml reads): compatibility flags and [vars] take effect only in
// the Workers runtime — there is no Node seam that observes them; their effects are pinned
// executed in the PVS test below. The shared gates' env reads are the pins that follow.
test('M1: the DO host populates process.env, so the shared gates see Node\'s config', () => {
  const wrangler = src('fps-server/wrangler.toml');
  const flags = wrangler.match(/^compatibility_flags = \[(.+)\]$/m);
  assert.ok(flags, 'wrangler.toml lists compatibility_flags');
  const list = [...flags[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(list.includes('nodejs_compat'), 'node built-ins stay available');
  // Without this flag process.env is EMPTY in the DO: welcome() advertises graveyard
  // from this.env while the shared gates read process.env and refuse it.
  assert.ok(list.includes('nodejs_compat_populate_process_env'), 'process.env is filled from [vars] and secrets');
  // A date bump would enable every other 2025 default at once: it must be a deliberate edit.
  assert.match(wrangler, /^compatibility_date = "2025-01-01"$/m, 'compatibility_date is unchanged');
  // What depends on the flag (why it is not optional): the shared graveyard gates.
  assert.match(src('server/roomManager.js'), /process\.env\.ENABLE_GRAVEYARD !== '1'/, 'roomManager gates on process.env');
  assert.match(src('server/room.js'), /process\.env\.ENABLE_GRAVEYARD !== '1'/, 'room gates on process.env');
  assert.match(wrangler, /^\[vars\][\s\S]*^ENABLE_GRAVEYARD = "1"$/m, 'Graveyard is on in the DO deployment');
});

test('M2: PVS_CULL is on in the DO deployment, under the name snapshot.js reads', () => {
  const wrangler = src('fps-server/wrangler.toml');
  assert.match(wrangler, /^\[vars\][\s\S]*^PVS_CULL = "1"$/m, 'the DO host culls snapshots by default');
  // The var name must be the one the shared snapshot builder reads...
  assert.match(src('server/snapshot.js'), /process\.env\.PVS_CULL === '1'/, 'snapshot.js reads PVS_CULL');
  // ...with the value the Node host forces on live servers.
  assert.match(src('server/index.js'), /process\.env\.PVS_CULL \?\?= '1'/, 'Node forces the same value');
});

test('M2: the DO host hands PVS_CULL to every match at construction, not through the tick loop', () => {
  // Executed: GameRoom -> RoomManager. Node default on; only an explicit '0' disables here
  // (junk values fail closed here, off on Node where the read is === '1'), so this does not
  // depend on the shell running it.
  assert.equal(makeRoom().manager.pvsCull, true, 'no var: on, as Node forces it');
  assert.equal(makeRoom({ PVS_CULL: '1' }).manager.pvsCull, true, 'the same value the [vars] entry holds');
  assert.equal(makeRoom({ PVS_CULL: '0' }).manager.pvsCull, false, 'the explicit value wins over the process env');
  assert.equal(makeRoom({ PVS_CULL: 'yes' }).manager.pvsCull, true,
    'junk fails on here: the DO check is !== \'0\', so only an explicit 0 turns it off');
  // Executed: Node reads the env once, at RoomManager construction, and the room hands that
  // value to the match it builds (the harness runs the real Room -> Match path on testrange).
  const hadPvs = Object.prototype.hasOwnProperty.call(process.env, 'PVS_CULL');
  const wasPvs = process.env.PVS_CULL;
  try {
    process.env.PVS_CULL = '1';
    assert.equal(new RoomManager({}).pvsCull, true, 'Node reads the env once, at boot');
    assert.equal(createHarness().match.pvsCull, true, 'the room hands it to the match, and the match stores it');
    process.env.PVS_CULL = 'yes';
    assert.equal(new RoomManager({}).pvsCull, false, 'junk fails off on Node: the read is === \'1\'');
    assert.equal(createHarness().match.pvsCull, false, 'and the match agrees');
    delete process.env.PVS_CULL;
    assert.equal(new RoomManager({}).pvsCull, false, 'no var: off, where the shell did not force it');
    assert.equal(createHarness().match.pvsCull, false, 'and the match agrees');
  } finally {
    if (hadPvs) process.env.PVS_CULL = wasPvs; else delete process.env.PVS_CULL;
  }
  // Kept as a pin: the snapshot gate's match-first/env-second order lives inside the snapshot
  // builder, which needs a ticked live match to observe — no lighter seam reads it.
  assert.match(src('server/snapshot.js'), /if \(match\.pvsCull \|\| process\.env\.PVS_CULL === '1'\)/,
    'the gate reads the match first, the env second');
});

test('M4: the Worker page carries the Node host\'s security headers', async () => {
  const { default: worker } = await import('../fps-server/src/index.js');
  const expected = await nodeHeaders();
  const page = (url) => worker.fetch(new Request(url), {
    ASSETS: { fetch: async () => new Response('<html lang="en"></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) },
  });
  const https = await page('https://game.test/');
  assert.equal(https.headers.get('content-type'), 'text/html; charset=utf-8', 'the page is still the filled html');
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(https.headers.get(name), value, `${name} is the value server/static.js sends`);
  }
  const http = await page('http://127.0.0.1:8787/');
  assert.equal(http.headers.get('strict-transport-security'), null,
    'no HSTS on a plain-http request, as secureRequest decides on Node');
  for (const [name, value] of Object.entries(expected)) {
    if (name === 'strict-transport-security') continue;
    assert.equal(http.headers.get(name), value, `${name} on http too`);
  }
});

test('M4: the Worker fills the manifest tokens and keeps its type', async () => {
  const { default: worker } = await import('../fps-server/src/index.js');
  const res = await worker.fetch(new Request('https://game.test/site.webmanifest'), {
    ASSETS: { fetch: async () => new Response('{"name":"__GAME_NAME__"}', { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } }) },
  });
  assert.equal(res.headers.get('content-type'), 'application/manifest+json; charset=utf-8', 'the manifest keeps its type');
  assert.equal((await res.json()).name, GAME_NAME, 'the manifest gets the same game name the Node host fills');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff', 'and the Node host\'s security headers');
});

test('M4: the Worker keeps the assets\' cache headers and never lets the page or manifest be cached', async () => {
  const { default: worker } = await import('../fps-server/src/index.js');
  const immutable = 'public, max-age=31536000, immutable';
  const assets = (body, headers) => ({ fetch: async () => new Response(body, { status: 200, headers }) });
  // Hashed build asset: the Assets binding's immutable header and encoding ride through untouched
  // (re-wrapping the response to add headers would drop them).
  const asset = await worker.fetch(new Request('https://game.test/assets/main-C0ffee12.js'), {
    ASSETS: assets('console.log(1)', { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': immutable, 'Content-Encoding': 'br' }),
  });
  assert.equal(await asset.text(), 'console.log(1)');
  assert.equal(asset.headers.get('cache-control'), immutable);
  assert.equal(asset.headers.get('content-encoding'), 'br');
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
  // An unhashed static file is not turned immutable by the Worker: the binding's own policy stands.
  const bin = await worker.fetch(new Request('https://game.test/models/soldier/soldier.bin'), {
    ASSETS: assets('bin', { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache' }),
  });
  assert.equal(await bin.text(), 'bin');
  assert.equal(bin.headers.get('cache-control'), 'no-cache');
  // Page and manifest are filled per request: no-cache wins even if the binding marked them immutable.
  for (const [path, type, body] of [
    ['/', 'text/html; charset=utf-8', '<html lang="en"></html>'],
    ['/site.webmanifest', 'application/manifest+json; charset=utf-8', '{"name":"__GAME_NAME__"}'],
  ]) {
    const res = await worker.fetch(new Request(`https://game.test${path}`), {
      ASSETS: assets(body, { 'Content-Type': type, 'Cache-Control': immutable }),
    });
    assert.equal(res.headers.get('cache-control'), 'no-cache', path);
  }
});

// Kept as pins: single-source import structure (a same-valued copy is behaviourally
// indistinguishable); the imported values are driven in the welcome/heartbeat tests.
test('the shared tables are imported, never redefined on the DO host', () => {
  const room = src('fps-server/src/GameRoom.js');
  const worker = src('fps-server/src/index.js');
  const shared = [
    // shared/constants.js
    'PROTOCOL_VERSION', 'TICK_RATE', 'SNAPSHOT_RATE', 'MAX_PLAYERS', 'TICK_MS', 'ERR', 'WS_CLOSE',
    'WS_PING_INTERVAL_MS', 'WS_PING_MISSES',
    // shared/protocol.js (the wire tables), shared/build.js
    'C2S', 'S2C', 'decode', 'encodePong', 'BUILD_ID',
  ];
  for (const name of shared) {
    assert.doesNotMatch(room, new RegExp(`const ${name} =`), `GameRoom must not redefine ${name}`);
    assert.doesNotMatch(worker, new RegExp(`const ${name} =`), `the Worker must not redefine ${name}`);
  }
  assert.match(room, /from '\.\.\/\.\.\/shared\/protocol\.js'/, 'the wire tables come from shared/protocol.js');
  assert.match(room, /from '\.\.\/\.\.\/shared\/constants\.js'/, 'the constants come from shared/constants.js');
});

// Divergence-audit additions (file-end cases, disjoint from the M1 pin above).

// Kept as pins, for the same single-source reason as the test above; both values are driven
// behaviourally in tests/fps-server-heartbeat.test.js (frame cap, skill seed).
test('the frame cap and the skill start are imported from shared/server, never redefined on the DO host', () => {
  const room = src('fps-server/src/GameRoom.js');
  assert.doesNotMatch(room, /const MAX_CLIENT_FRAME_BYTES =/, 'the cap is the shared constant, as the gateway\'s maxPayload reads it');
  assert.match(room, /MAX_CLIENT_FRAME_BYTES/, 'GameRoom enforces the cap itself (a DO socket has no maxPayload)');
  assert.doesNotMatch(room, /const RATING =/, 'the newcomer start rating is RATING.START from server/accounts/rating.js');
  assert.match(room, /RATING\.START/, 'the ephemeral skill seed starts where a row-less guest\'s does');
});

test('the fps-server deploy sets CLIENT_BUILD from the built dist entry', async () => {
  // The mechanism (GameRoom's env read) is pinned in the welcome test above; what was missing
  // is the value: nothing set it, so a normal deploy still sent no welcome.client. The deploy
  // script is the wiring now — pin that it stays the wrapper, and execute its argv builder.
  const pkg = JSON.parse(src('fps-server/package.json'));
  assert.equal(pkg.scripts.deploy, 'node deploy.mjs', 'npm run deploy must go through deploy.mjs, which sets CLIENT_BUILD');
  const { deployArgs } = await import('../fps-server/deploy.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'unkneel-deploy-'));
  try {
    await writeFile(join(dir, 'index.html'), '<script type="module" crossorigin src="/assets/main-AbC12345.js"></script>');
    assert.deepEqual(deployArgs(dir), ['deploy', '--var', 'CLIENT_BUILD:main-AbC12345.js'],
      'the entry the served index.html loads rides along as --var CLIENT_BUILD:<entry>');
    assert.deepEqual(deployArgs(dir, ['--dry-run']), ['deploy', '--var', 'CLIENT_BUILD:main-AbC12345.js', '--dry-run'],
      'extra wrangler args pass through');
    await rm(join(dir, 'index.html'));
    assert.throws(() => deployArgs(dir), /npm run build/, 'no built entry: refuse, never deploy silently without welcome.client');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.doesNotMatch(src('fps-server/wrangler.toml'), /^CLIENT_BUILD = /m,
    'the hashed value changes every build: deploy.mjs sets it per deploy, never pin it in wrangler.toml');
});

test('the Worker /api answer is the plain 404 shape', async () => {
  const { default: worker } = await import('../fps-server/src/index.js');
  const res = await worker.fetch(new Request('https://game.test/api/auth/me'), {});
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not found' });
  // Bare /api is the same 404 as on Node (server/accounts/http.js), not an asset/SPA fallthrough.
  const bare = await worker.fetch(new Request('https://game.test/api'), {});
  assert.equal(bare.status, 404);
  assert.deepEqual(await bare.json(), { error: 'not found' });
});
