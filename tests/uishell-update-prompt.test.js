// A stale tab (CONTRACT 4.5 `welcome.client`, 9.12): BUILD_ID hashes only the gameplay tables, so a
// ship that changes the client alone leaves it as it was and an open tab kept the old client with
// nothing to say so. The server now names the client bundle it serves (the hashed entry script of
// dist/index.html) in every welcome; a page running another one shows "Update available · Refresh"
// on Home and on the Debrief (never in a match), and a press reloads.
import { canStubCss } from './support/cssStub.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { entryAssetName, entryOfHtml, updateAvailable } from '../shared/clientBuild.js';
import { readClientBuild } from '../server/clientBuild.js';
import { startServer } from '../server/index.js';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { ownClientBuild, setOwnClientBuild, clientUpdateDue, pollClientUpdate, POLL_MS } from '../client/src/ui/shell/updateLine.js';
import { installDom, textOf } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      post: await import('../client/src/ui/shell/screenPostmatch.js'),
      menu: await import('../client/src/ui/shell/screenMenu.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
      line: await import('../client/src/ui/shell/updateLine.js'),
    }
  : null;

/** What vite writes (the real tag of a build, 2026-11-22). */
const VITE_HTML = `<!doctype html><html><head><script>window.boot=1</script><script type="application/ld+json">{}</script>
<script type="module" crossorigin src="/assets/main-CXNt22gP.js"></script>
<link rel="modulepreload" crossorigin href="/assets/shared-BJbnhKbG.js"></head><body></body></html>`;

const dirs = [];
function dist(html) {
  const d = mkdtempSync(join(tmpdir(), 'unkneel-dist-'));
  dirs.push(d);
  if (html !== null) writeFileSync(join(d, 'index.html'), html);
  return d;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('the bundle is the built entry script: its file name, nothing for vite dev or no build', () => {
  assert.equal(entryAssetName('/assets/main-CXNt22gP.js'), 'main-CXNt22gP.js');
  assert.equal(entryAssetName('https://unkneel.pages.dev/assets/main-CXNt22gP.js?v=1'), 'main-CXNt22gP.js', 'an absolute URL to the edge');
  assert.equal(entryAssetName('/src/main.js'), '', 'vite dev runs the source');
  assert.equal(entryAssetName(null), '');
  assert.equal(entryOfHtml(VITE_HTML), 'main-CXNt22gP.js');
  assert.equal(entryOfHtml('<script src="/assets/main-B.js" type="module"></script>'), 'main-B.js', 'src before type');
  assert.equal(entryOfHtml('<script type="module" src="/@vite/client"></script><script type="module" src="/src/main.js"></script>'), '', 'vite dev');
  assert.equal(entryOfHtml('<script src="/assets/legacy-A.js"></script>'), '', 'only a module script is the entry');
  assert.equal(entryOfHtml(''), '');
});

test('an update is due only when both sides name a bundle and they differ', () => {
  assert.equal(updateAvailable('main-NEW.js', 'main-OLD.js'), true);
  assert.equal(updateAvailable('main-OLD.js', 'main-OLD.js'), false, 'the same bundle');
  assert.equal(updateAvailable(undefined, 'main-OLD.js'), false, 'an older server names none');
  assert.equal(updateAvailable('', 'main-OLD.js'), false);
  assert.equal(updateAvailable('main-NEW.js', ''), false, 'vite dev: no bundle of its own, never a prompt');
  assert.equal(updateAvailable(42, 'main-OLD.js'), false);
});

/** A built index.html naming `entry`: what the page's own no-store fetch of itself gets. */
const pageNaming = (entry) => async () => `<!doctype html><script type="module" crossorigin src="/assets/${entry}"></script>`;
/** Let the page's fetch of itself answer (a few microtask turns). */
const settle = async () => {
  for (let i = 0; i < 10; i++) await null;
};

test('the page asks what a refresh would load once a minute: a tab left open across a ship learns of it without the socket', async () => {
  // The socket says nothing new (no reconnect since the ship), but the page a refresh would load
  // names another bundle: the line must still show (the owner, 2026-12-29: "i see no diff").
  const SAME = { getWelcome: () => ({ client: 'main-OLD.js' }) };
  let fetches = 0;
  setOwnClientBuild('main-OLD.js', () => {
    fetches++;
    return Promise.resolve(pageNaming('main-NEW.js')());
  });
  assert.equal(pollClientUpdate(0), true, 'the first ask goes out');
  assert.equal(pollClientUpdate(1000), false, 'not again straight away');
  await settle();
  assert.equal(clientUpdateDue(SAME), true, 'a refresh would load the newer bundle');
  assert.equal(fetches, 1);
  assert.equal(pollClientUpdate(POLL_MS + 1), true, 'and again after a minute');
  await settle();
  assert.equal(fetches, 2, 'one fetch a minute, never a flood');
  // A page that names the running bundle: nothing to clear with, no line.
  setOwnClientBuild('main-OLD.js', pageNaming('main-OLD.js'));
  pollClientUpdate(0);
  await settle();
  assert.equal(clientUpdateDue(SAME), false, 'its own page names the running entry: no prompt');
});

test('the page reads its own entry from its document; the welcome is the trigger, its own page fetched afresh the proof', async () => {
  const script = (src, type = 'module') => ({ getAttribute: (n) => (n === 'src' ? src : n === 'type' ? type : null) });
  assert.equal(ownClientBuild({ querySelectorAll: () => [script('/@vite/client'), script('/assets/main-OLD1.js')] }), 'main-OLD1.js');
  assert.equal(ownClientBuild({ querySelectorAll: () => [script('/src/main.js')] }), '');
  assert.equal(ownClientBuild(null), '');
  const NEW = { getWelcome: () => ({ client: 'main-NEW.js' }) };
  try {
    let fetches = 0;
    const counted = (entry) => {
      const page = pageNaming(entry);
      return () => {
        fetches++;
        return page();
      };
    };
    setOwnClientBuild('main-OLD.js', counted('main-NEW.js'));
    assert.equal(clientUpdateDue(NEW), false, 'not until its own page has answered');
    await settle();
    assert.equal(clientUpdateDue(NEW), true, 'a refresh would load main-NEW.js');
    assert.equal(fetches, 1, 'one fetch for the bundle the server names');
    assert.equal(clientUpdateDue({ getWelcome: () => ({ client: 'main-OLD.js' }) }), false, 'the same bundle: no fetch, nothing');
    assert.equal(clientUpdateDue({ getWelcome: () => null }), false, 'no welcome yet');
    assert.equal(clientUpdateDue(null), false, 'offline (Training): no server');
    // A copy hosted elsewhere (a portal), or a dist rebuilt under a running server: the server names
    // another bundle, but the page a refresh would load still runs this one. Nothing to clear it with.
    setOwnClientBuild('main-OLD.js', pageNaming('main-OLD.js'));
    clientUpdateDue(NEW);
    await settle();
    assert.equal(clientUpdateDue(NEW), false, 'its own page names the running entry: no prompt');
    // The fetch fails: nothing.
    setOwnClientBuild('main-OLD.js', async () => {
      throw new Error('offline');
    });
    clientUpdateDue(NEW);
    await settle();
    assert.equal(clientUpdateDue(NEW), false);
    // A later ship (another bundle named) asks again.
    fetches = 0;
    setOwnClientBuild('main-OLD.js', counted('main-NEWER.js'));
    clientUpdateDue(NEW);
    clientUpdateDue({ getWelcome: () => ({ client: 'main-NEWER.js' }) });
    assert.equal(fetches, 0, 'not before a turn');
    await settle();
    assert.equal(fetches, 2, 'one per bundle named');
  } finally {
    setOwnClientBuild(null);
  }
});

test('the server reads its bundle from dist/index.html when it starts; none without a build', () => {
  assert.equal(readClientBuild(dist(VITE_HTML)), 'main-CXNt22gP.js');
  assert.equal(readClientBuild(dist(null)), '', 'no index.html');
  assert.equal(readClientBuild(join(tmpdir(), 'no-such-dist-xyz')), '');
});

/** One hello to a fresh server on `distDir`: its welcome. */
async function welcomeFrom(distDir) {
  const server = await startServer({ port: 0, quiet: true, distDir, accounts: null, host: '127.0.0.1' });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  try {
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });
    const got = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no welcome')), 5000);
      ws.on('message', (data) => {
        const msg = decode(data.toString());
        if (msg && msg.t === S2C.WELCOME) {
          clearTimeout(timer);
          resolve(msg);
        }
      });
    });
    ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID }));
    return await got;
  } finally {
    ws.terminate();
    await server.close();
  }
}

test('welcome.client names the served bundle: an optional, additive field (PROTOCOL unchanged)', async () => {
  const w = await welcomeFrom(dist(VITE_HTML));
  assert.equal(w.client, 'main-CXNt22gP.js');
  assert.equal(w.build, BUILD_ID, 'BUILD_ID is as it was');
  assert.equal(w.v, PROTOCOL_VERSION);
  const none = await welcomeFrom(dist(null));
  assert.equal('client' in none, false, 'a server without a build sends no client field');
  // The CONTRACT's welcome row lists it.
  const contract = readFileSync(new URL('../docs/CONTRACT.md', import.meta.url), 'utf8');
  assert.match(contract, /\| `welcome` \(`S2C.WELCOME`\) \|[^\n]*`client\?: string`/);
});

// ------------------------------------------------------------- the screens ---
const find = (root, cls) => {
  if (root.nodeType === 1 && root.classList.contains(cls)) return root;
  for (const k of root.children || []) {
    const f = find(k, cls);
    if (f) return f;
  }
  return null;
};
const PROFILE = { kind: 'guest', degraded: false, stats: { matches: 4 }, name: 'Vik', level: 1, xp: 0, challenges: [], equipped: {}, owned: [], streak: { days: 1, bonusXp: 0 } };
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function home(net) {
  const ctx = {
    events: createEventBus(),
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    net,
    input: { getBindings: () => [] },
    game: { getProfile: () => PROFILE, getAccountConfig: () => ({ google: '', support: '' }), getAccountStatus: () => ({ status: 'guest' }), getLoadout: () => null },
  };
  return mod.menu.createMenuScreen(ctx, { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false, getPanel: () => null });
}
function debrief(net) {
  const rows = [
    { id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 5, deaths: 6, assists: 1, headshots: 0, score: 500, bestStreak: 1 },
    { id: 2, name: 'Rook', team: TEAM.BRAVO, kills: 7, deaths: 5, assists: 0, headshots: 0, score: 700, bestStreak: 2, isBot: true },
  ];
  const result = { matchId: 1, mode: 'tdm', mapId: 'drydock', reason: 'time', durationMs: 600000, teamScores: [30, 41], mvpId: 2, winnerTeam: TEAM.BRAVO, winnerId: 2, draw: false, rows };
  const ctx = {
    events: createEventBus(),
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    net,
    input: { getBindings: () => [] },
    game: {
      getResult: () => result, getLocalId: () => 1, getPlayer: () => null, getPlayerName: () => 'Vik', getRoom: () => ({ settings: { isPublic: true }, phase: 'match', players: [{ id: 1, onSummary: true }] }),
      getProgress: () => mod.fixtures.makeProgress({ counted: true }), getProfile: () => PROFILE, getAccountConfig: () => ({ google: '', support: '' }),
    },
    portal: null,
  };
  return mod.post.createPostmatchScreen(ctx, { sound() {}, openPanel() {} });
}

test('Home: "Update available · Refresh" appears when the server serves a newer client, also when a reconnect brings it', opts, async () => {
  const d = installDom();
  globalThis.localStorage = fakeStorage();
  setOwnClientBuild('main-OLD.js', pageNaming('main-NEW.js'));
  try {
    let client = 'main-OLD.js';
    const screen = home({ getStatus: () => 'open', getPing: () => 20, getWelcome: () => ({ client }) });
    d.doc.body.append(screen.el);
    screen.show();
    const line = find(screen.el, 'sh-update');
    assert.ok(line, 'Home carries the line');
    assert.equal(line.hidden, true, 'the same bundle: nothing');
    // The server restarted on a new build and the tab reconnected while Home shows.
    client = 'main-NEW.js';
    screen.update();
    assert.equal(line.hidden, true, 'read about once a second, not every frame');
    d.advance(1100);
    screen.update();
    await settle();
    d.advance(1100);
    screen.update();
    assert.equal(line.hidden, false, 'Home picks the new welcome up while it shows (its own page confirms it)');
    assert.equal(textOf(line), mod.line.UPDATE_LINE);
    assert.equal(line.tagName, 'BUTTON', 'a press is a refresh');
    screen.dispose();
  } finally {
    setOwnClientBuild(null);
    d.restore();
  }
});

test('the Debrief shows it too; a press reloads the page', opts, async () => {
  const d = installDom();
  globalThis.localStorage = fakeStorage();
  setOwnClientBuild('main-OLD.js', pageNaming('main-NEW.js'));
  try {
    const screen = debrief({ getStatus: () => 'open', getWelcome: () => ({ client: 'main-NEW.js' }) });
    d.doc.body.append(screen.el);
    screen.show();
    await settle();
    screen.update();
    const line = find(screen.el, 'sh-update');
    assert.equal(line.hidden, false);
    assert.equal(textOf(line), 'Update available · Refresh');
    let client = 'main-OLD.js';
    const same = debrief({ getStatus: () => 'open', getWelcome: () => ({ client }) });
    same.show();
    same.update();
    assert.equal(find(same.el, 'sh-update').hidden, true, 'the same bundle: nothing');
    // The server restarts on a new build while the Debrief shows; the tab reconnects.
    setOwnClientBuild('main-OLD.js', pageNaming('main-NEW.js'));
    client = 'main-NEW.js';
    same.update();
    await settle();
    same.update();
    assert.equal(find(same.el, 'sh-update').hidden, false, 'the Debrief picks the new welcome up');
    // The button reloads.
    let reloads = 0;
    const own = mod.line.createUpdateLine({ net: null }, 'x', { due: () => true, reload: () => reloads++ });
    own.sync();
    own.el.click();
    assert.equal(reloads, 1);
  } finally {
    setOwnClientBuild(null);
    d.restore();
  }
});

test('never in a match: only Home and the Debrief build the line', opts, async () => {
  const d = installDom();
  globalThis.localStorage = fakeStorage();
  try {
    const menu = home({ getStatus: () => 'open', getPing: () => 20, getWelcome: () => null });
    assert.ok(find(menu.el, 'sh-update'), 'Home carries the line');
    menu.dispose();
    const over = debrief({ getStatus: () => 'open', getWelcome: () => null });
    assert.ok(find(over.el, 'sh-update'), 'the Debrief carries the line');
    over.dispose();
    const { createLoadingScreen } = await import('../client/src/ui/shell/screenLoading.js');
    const loading = createLoadingScreen({ events: createEventBus(), params: {}, session: null, game: { getMatch: () => null, getLocalId: () => 1 } });
    d.doc.body.append(loading.el);
    loading.show();
    assert.equal(find(loading.el, 'sh-update'), null, 'the loading screen in a match never shows it');
    loading.dispose();
  } finally {
    d.restore();
  }
});

test('never in a match or lobby: the pause panel, lobby, HUD and shell entry build no update line', () => {
  // Negative-space pins: these screens need a live room or a full session to render here, so pin
  // the import/copy that would add the line instead of driving them.
  for (const file of [
    'client/src/ui/shell/panelPause.js',
    'client/src/ui/shell/screenLobby.js',
    'client/src/ui/hud/index.js',
    'client/src/ui/shell/index.js',
  ]) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.equal(/createUpdateLine|updateLine/.test(src), false, `${file} carries no update line`);
  }
});
