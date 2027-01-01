// CrazyGames QA in a real browser (CONTRACT 9.14, docs/PORTALS.md). The build runs in a page made
// like a CrazyGames game page: a header, a sidebar and the game in a cross-origin iframe (the page on
// 127.0.0.1, the game on localhost, as CrazyGames frames a game from another site). The SDK script is
// replaced, through Playwright's routing (nothing in the game changes), by a mock that logs every
// call with the app state at that moment, takes settings and invite parameters from the frame's
// query as the real local SDK does, and throttles as the real v3 script does (a gameplayStart /
// gameplayStop within 1 s of the last is dropped; an updateRoom / leftRoom within 250 ms throws).
//
// The run: Home (time to it); PLAY into a public match with bots (time to gameplay, pointer lock,
// keyboard focus, the player moves); a pause and an immediate resume (inside the SDK's throttle);
// the match ended by the server; the Debrief; MAIN MENU; TRAINING in the page and out of it again
// (a start in the range, a stop out of it, its room never reported). Then instant multiplayer with chat off
// (a private lobby, joinable, no chat), chat turned on from the page, and a second player who
// follows the invite into that lobby with no clicks. Checks on the SDK call log: start / stop
// alternate, never a dropped or refused call, a start only while live, loading over before play,
// a stop for the pause and for the end, the room reported and left.
//
// The match the tool measures in is held open (its clock pushed away, its forfeit grace held): the room's
// bots wipe out one side within the first half-minute, and a match that ends under the tool would put its
// own gameplayStop in the log and fail a healthy adapter (wave 16, run 47907213524). The end of the match
// is still told by the clock.
//
//   npx vite build && node tools/portal-qa.mjs [--port 3190] [--frame 907x510] [--shots <dir>] [--chrome <chrome.exe>] [--headless] [--sdk real] [--portal poki] [--slow N]
//
// A headed run needs the whole page on the screen: a frame larger than the screen (1366x768 on a
// 1280x720 laptop) loses the window's focus and the pointer lock, so run such a size --headless.
// --timing [--runs N] [--tag name] times cold loads only (load to the first gameplayStart, the load's
// timeline printed; --profile-load adds the frame loop's cost behind the loading screen). Every run is
// truly cold: a new browser (a new profile: no HTTP cache, CacheStorage, IndexedDB or GPU program cache)
// and a new server (a fresh room with its pre-round, the map rotation from its start: Drydock). Each run
// waits while anyone plays on :3000. --spawn-shots saves the spawn view 2 s and 10 s into live play.
// --accounts runs the server with accounts on a temporary data folder (deleted after): a fresh profile is
// a newcomer, whose Quick Play is the guided first match (always the default map, Drydock); without it,
// the plain Quick Play. --returning (with --accounts) times a returning player instead: the browser keeps
// the guest token of a profile that has finished one match, so its Quick Play is the ordinary one, on the
// map --map sets the fresh server's rotation to. The timeline has the socket's own steps (ws<welcome,
// ws>quickPlay, ws<matchStart:<map>, ...), the world build's start and end, and each subsystem's init;
// each run prints how long after its matchStart the client said loaded (the server's LOAD_WAIT_MS clock)
// and the clock sync at the round's start, and says when :3000 had a connection at its end (discard it).
// --sdk-delay <ms> makes the mock SDK's init that slow (50 ms). --load-wait <ms> makes the server wait that
// long (not LOAD_WAIT_MS, nor a lone opener's QUICK_LOAD_WAIT_MS) for the browser's load before its room's
// pre-round begins without it.
// --timing-info (CI) reports the full run's 20 s time-to-gameplay line without failing on it (software
// WebGL on a runner is not a player's machine); every other check still fails the run.
// --sdk real loads CrazyGames' own script instead (its `local` environment on localhost: calls are
// logged by the SDK itself, ads are a text overlay) for one Home-to-match smoke run.
// --portal poki (or crazygames, the default; case-insensitive) picks the leg. The Poki leg is a touch
// player in a Poki page: gameLoadingFinished once, one gameplayStart on the first touch in live play,
// none later, and the pointer never locked. It takes --port, --shots, --chrome, --frame, --dist,
// --headless, --accounts and --slow; the other legs' flags are refused with it rather than silently ignored,
// and its report is qa-report-poki.json.
// The server runs in this process on --port (never 3000: the live game), with no accounts and no
// data directory unless --accounts (tools/portal-qa-server.mjs). Exits 1 on any failure.
import { bootPage } from './lib/pageBoot.mjs';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASE, LOAD_WAIT_MS } from '../shared/constants.js';
import { selectableMaps } from '../shared/maps/index.js';
import { startQaServer, waitForQuiet, playersOn, holdMatchOpen } from './portal-qa-server.mjs';
import { execFileSync } from 'node:child_process';
import WebSocket from 'ws';
import { C2S, S2C, encode, decode, PROTOCOL_VERSION } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { chromePath } from './lib/chrome.mjs';
import { endMatchNow } from './lib/endMatch.mjs';

import { parseFlags, flag as flagAfter } from './lib/argv.mjs';

/**
 * The tool's argv (Tier 5.6: the shared dialect; the space-form --name value spellings this
 * tool has always taken still read, and --name=value now works too). Raw values (string or
 * null) and bare-flag booleans; defaults stay at the consts below, as they were.
 * @param {string[]} argv
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const str = (k) => (typeof flags[k] === 'string' && flags[k]) || flagAfter(argv, k, null) || null;
  const has = (k) => flags[k] === true || argv.includes(`--${k}`);
  // --portal: the leg to run. Lowercase, and only a leg that exists: `--portal POKI` or a typo must
  // never fall through to the CrazyGames leg and pass green for the wrong portal.
  const portal = (str('portal') || 'crazygames').toLowerCase();
  if (portal !== 'crazygames' && portal !== 'poki') throw new Error(`--portal must be crazygames or poki (got ${portal}): node tools/portal-qa.mjs [--portal crazygames|poki]`);
  return {
    port: str('port'),
    shots: str('shots'),
    dist: str('dist'),
    chrome: str('chrome'),
    sdk: str('sdk'),
    portal,
    sdkDelay: str('sdk-delay'),
    frame: str('frame'),
    map: str('map'),
    loadWait: str('load-wait') ?? undefined,
    tag: str('tag') || 'run',
    runs: str('runs'),
    target: str('target'),
    headless: has('headless'),
    accounts: has('accounts'),
    returning: has('returning'),
    timing: has('timing'),
    timingInfo: has('timing-info'),
    join: has('join'),
    pressPlay: has('press-play'),
    profileLoad: has('profile-load'),
    liveFrames: has('live-frames'),
    spawnShots: has('spawn-shots'),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { port: portArg, shots: shotsArg, dist: distArg, chrome: chromeArg, sdk, portal: portalArg, sdkDelay, frame, map, loadWait: loadWaitArg, tag, runs, target, headless: HEADLESS, accounts: ACCOUNTS, returning: RETURNING, timing, timingInfo, join: joinLive, pressPlay, profileLoad, liveFrames, spawnShots } = resolveArgs(process.argv.slice(2));
  const PORT = Number(portArg ?? 3190);
  if (PORT === 3000 || PORT + 1 === 3000) throw new Error('never port 3000: the live game runs there');
  const PAGE_PORT = PORT + 1;
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const SHOTS = resolve(shotsArg ?? resolve(process.env.USERPROFILE || process.env.HOME || ROOT, '.claude/unkneel-tools/crazygames'));
  const REAL_SDK = sdk === 'real';
  const POKI = portalArg === 'poki';
  // --returning (with --accounts): the browser keeps the guest token of a profile that has finished one
  // match, so its Quick Play is the ordinary one (the rotation's map, --map), not the guided first match.
  if (RETURNING && !ACCOUNTS) throw new Error('--returning needs --accounts');
  // --portal poki runs pokiLeg, which reads none of the other legs' flags: a flag taken and silently
  // ignored would leave a green run that measured nothing (the re-review's MED). Refuse each one set.
  if (POKI) {
    const unsupported = [
      ['--timing', timing], ['--sdk real', REAL_SDK], ['--returning', RETURNING], ['--join', joinLive],
      ['--press-play', pressPlay], ['--profile-load', profileLoad], ['--spawn-shots', spawnShots],
      ['--live-frames', liveFrames], ['--map', map], ['--load-wait', loadWaitArg !== undefined],
      ['--sdk-delay', sdkDelay !== null], ['--timing-info', timingInfo], ['--tag', tag !== 'run'],
      ['--runs', runs !== null], ['--target', target !== null],
    ].filter(([, set]) => set).map(([name]) => name);
    if (unsupported.length) throw new Error(`--portal poki does not support ${unsupported.join(', ')}`);
  }
  // --dist <dir>: another build (a before-and-after on the same tool).
  const DIST = resolve(distArg ?? resolve(ROOT, 'dist'));
  const executablePath = chromeArg ?? chromePath();
  const SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
  const POKI_SDK_URL = 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js';
  // --sdk-delay <ms>: the mock SDK's init answers after this long (50 ms by default): a slow SDK, as a real page may have.
  const SDK_DELAY_MS = Math.max(0, Number(sdkDelay ?? 50) || 0);
  // CrazyGames' desktop frame when not fullscreen (docs.crazygames.com/requirements/gameplay/: 907x510,
  // 1216x684, 1077x606, 821x462; fullscreen 1366x768 to 1920x1080).
  const [FRAME_W, FRAME_H] = String(frame ?? '907x510').split('x').map(Number);
  mkdirSync(SHOTS, { recursive: true });

  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok: !!ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  };
  /** A line reported but never failed (--timing-info): `met` says whether it would have passed. */
  const info = (name, met, detail = '') => {
    results.push({ name, ok: true, informational: true, met: !!met, detail });
    console.log(`INFO  ${name}${detail ? `  (${detail})` : ''}${met ? '' : '  [over target: informational]'}`);
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Software WebGL (a GPU-less CI runner draws through SwiftShader) spends seconds on a frame, and the
  // capture of the frame inside it waits on the same thread: Playwright's 30 s default then failed the
  // run as a screenshot timeout. A picture is evidence, not a game assertion, so it gets the time it
  // needs there only (GPU unchanged; the ux-audit rule, flat).
  // --slow N (software only; ci.yml passes 3, software defaults to 3) scales the frame-spanning waits
  // (boot, state changes, training-ready) via waitMs; measurements and input-event waits stay raw.
  const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
  const SLOW = Number(flagAfter(process.argv, 'slow', SOFTWARE ? '3' : '1')) || 1;
  const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
  const SHOT_MS = SOFTWARE ? 240000 : 30000;

  // ------------------------------------------------------------ the mock SDK ---
  /** Runs in the game's frame: window.CrazyGames.SDK, logging to window.__cg and to the page. */
  const MOCK_SDK = String.raw`(() => {
    const q = new URLSearchParams(location.search);
    const t0 = performance.now();
    const log = [];
    const state = () => { try { return window.__unkneel?.state?.() || null; } catch { return null; } };
    const note = (method, args, extra) => {
      const call = { t: Math.round(performance.now()), method, args: args === undefined ? null : JSON.parse(JSON.stringify(args)), state: state(), ...(extra || {}) };
      log.push(call);
      try { parent.postMessage({ type: 'cg-call', call }, '*'); } catch {}
      return call;
    };
    const last = {};
    const gate = (method, ms, throws, fn) => (...args) => {
      const now = Date.now();
      if (last[method] !== undefined && now - last[method] <= ms) {
        note(method, args[0], { dropped: true });
        if (throws) { const e = new Error(method + '() call throttled, delay ' + ms); e.code = 'rateLimited'; throw e; }
        return undefined;
      }
      last[method] = now;
      note(method, args[0]);
      return fn ? fn(...args) : undefined;
    };
    const listeners = { settings: [], join: [], auth: [] };
    const settings = { disableChat: q.get('disableChat') === 'true', muteAudio: q.get('muteAudio') === 'true' };
    const user = q.get('cgUser') ? { username: q.get('cgUser'), profilePictureUrl: '' } : null;
    const inviteParams = q.get('roomCode') ? { roomCode: q.get('roomCode') } : null;
    const game = {
      settings,
      isInstantMultiplayer: q.get('instantJoin') === 'true',
      inviteParams,
      getInviteParam: (k) => { note('getInviteParam', k); return q.get(k); },
      loadingStart: () => note('loadingStart'),
      loadingStop: () => note('loadingStop'),
      gameplayStart: gate('gameplayStart', 1000, false),
      gameplayStop: gate('gameplayStop', 1000, false),
      happytime: () => note('happytime'),
      updateRoom: gate('updateRoom', 250, true),
      leftRoom: gate('leftRoom', 250, true),
      inviteLink: (p) => { note('inviteLink', p); return 'https://www.crazygames.com/game/unkneel?' + new URLSearchParams(p).toString(); },
      addSettingsChangeListener: (fn) => { note('addSettingsChangeListener'); listeners.settings.push(fn); },
      removeSettingsChangeListener: () => {},
      addJoinRoomListener: (fn) => { note('addJoinRoomListener'); listeners.join.push(fn); },
      removeJoinRoomListener: () => {},
    };
    const sdk = {
      environment: 'crazygames',
      init: async () => { note('init'); await new Promise((r) => setTimeout(r, ${SDK_DELAY_MS})); at('sdk', 'ready'); },
      game,
      user: {
        isUserAccountAvailable: true,
        systemInfo: { device: { type: 'desktop' } },
        getUser: async () => { note('getUser'); return user; },
        addAuthListener: (fn) => { note('addAuthListener'); listeners.auth.push(fn); },
        showAuthPrompt: async () => { note('showAuthPrompt'); return null; },
      },
      // Basic Launch: ads are disabled, a request answers adError at once.
      ad: { requestAd: (type, cb) => { note('requestAd', type); setTimeout(() => cb?.adError?.({ code: 'other', message: 'Basic Launch: no ads' }), 0); } },
      data: { getItem: () => null, setItem() {}, removeItem() {}, clear() {} },
    };
    window.CrazyGames = { SDK: sdk };
    // Every shell panel from boot on (the SDK loads early): an invite must never flash the join prompt.
    const panels = [];
    // The load's own timeline (ms since the frame loaded): app states, worlds, the match's steps.
    const timeline = [];
    const at = (name, detail) => timeline.push({ t: Math.round(performance.now()), name, ...(detail === undefined ? {} : { detail }) });
    const watch = setInterval(() => {
      const events = window.__unkneel?.ctx?.events;
      if (!events) return;
      clearInterval(watch);
      events.on('ui:panelchanged', (p) => panels.push(p?.panel || null));
      events.on('app:state', (p) => at('state', p?.state));
      // The first 2 s of live play: every frame's time (a join in progress goes from loading to live).
      let liveSeen = false;
      events.on('app:state', (p) => {
        if (p?.state !== 'live' || liveSeen) return;
        liveSeen = true;
        const frames = [];
        let last = performance.now();
        const until = last + 2000;
        const tick = (t) => {
          frames.push(Math.round(t - last));
          last = t;
          if (t < until) requestAnimationFrame(tick);
          else window.__cg.liveFrames = frames;
        };
        requestAnimationFrame(tick);
      });
      for (const name of ['match:incoming', 'match:ready', 'world:loaded', 'world:unloaded']) events.on(name, (p) => at(name, p?.mapDef?.id || p?.match?.mapId));
      // The connection and the Quick Play's request: what the network part of the load waits on.
      events.on('net:status', (p) => at('net', p?.status));
      events.on('ui:quickplay', () => at('quickplay'));
      events.on('room:joined', (p) => at('room:joined', p?.room?.code));
      events.on('quality:changed', (p) => at('quality', p?.preset));
      // A world being built (app.isBuildingWorld: CrazyGames' early world held unannounced is not): its start and
      // end; and each subsystem as its init begins (the app sets ctx[key] just before it awaits init).
      let building = false;
      const keys = ['net', 'engine', 'materials', 'weaponModels', 'environment', 'characters', 'viewmodel', 'fx', 'audio', 'game', 'hud', 'shell'];
      const up = new Set();
      const poll = setInterval(() => {
        const ctx = window.__unkneel?.ctx;
        let b = false;
        try { b = !!ctx?.app?.isBuildingWorld?.(); } catch {}
        if (b !== building) at('build', (building = b) ? 'start' : 'end');
        for (const k of keys) if (!up.has(k) && ctx?.[k]) { up.add(k); at('init', k); }
        if (up.size === keys.length && window.__unkneel?.state?.() === 'live') clearInterval(poll);
      }, 10);
      let label = '';
      events.on('load:progress', (p) => {
        if (p?.label && p.label !== label) at('load', (label = p.label));
      });
    }, 10);
    window.__cg = { log, t0, settings, listeners, panels, timeline };
    addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type === 'cg-settings') {
        Object.assign(settings, m.settings || {});
        note('settingsChanged(platform)', { ...settings });
        for (const fn of listeners.settings) fn({ ...settings });
      } else if (m.type === 'cg-join') {
        note('joinRoom(platform)', m.inviteParams);
        for (const fn of listeners.join) fn(m.inviteParams);
      }
    });
  })();`;

  /** Runs in the game's frame: window.PokiSDK, logging to window.__poki (no commercialBreak). */
  const POKI_MOCK_SDK = String.raw`(() => {
    const q = new URLSearchParams(location.search);
    const log = [];
    const state = () => { try { return window.__unkneel?.state?.() || null; } catch { return null; } };
    const note = (method, args) => {
      const call = { t: Math.round(performance.now()), method, args: args === undefined ? null : JSON.parse(JSON.stringify(args)), state: state() };
      log.push(call);
      return call;
    };
    window.PokiSDK = {
      init: async () => { note('init'); },
      gameLoadingFinished: () => note('gameLoadingFinished'),
      gameplayStart: () => note('gameplayStart'),
      gameplayStop: () => note('gameplayStop'),
      getURLParam: (key) => { const value = q.get(key); note('getURLParam', key); return value; },
      shareableURL: async (p) => { note('shareableURL', p); return 'https://poki.com/game?gdroom=QA'; },
    };
    window.__poki = { log };
  })();`;

  /**
   * Runs first in every frame (Playwright's init script), acting only in the game's: the socket's own
   * timeline (window.__wire: the socket made and open, the first hello / quickPlay / loaded sent, the first
   * welcome / profile / roomState / matchStart received, with the map they name), as the frames cross the
   * socket, before the game reads them. With a guest token (--returning) the browser keeps it, as a
   * returning player's does.
   */
  const frameInit = (guest) => String.raw`(() => {
    if (location.hostname !== 'localhost' || location.port !== '${PORT}') return;
    ${guest ? `try { localStorage.setItem('unkneel.guest', ${JSON.stringify(guest)}); } catch {}` : ''}
    const wire = [];
    window.__wire = wire;
    const at = (name, detail) => wire.push({ t: Math.round(performance.now()), name, ...(detail === undefined || detail === null ? {} : { detail }) });
    const seen = new Set();
    const once = (key) => !seen.has(key) && !!seen.add(key);
    const Native = window.WebSocket;
    class Watched extends Native {
      constructor(...args) {
        super(...args);
        at('ws', 'new');
        this.addEventListener('open', () => at('ws', 'open'));
        this.addEventListener('message', (e) => {
          if (typeof e.data !== 'string') return;
          let msg = null;
          try { msg = JSON.parse(e.data); } catch { return; }
          const t = msg && msg.t;
          if (!['welcome', 'profile', 'roomState', 'matchStart'].includes(t) || !once('in:' + t)) return;
          at('ws<' + t, t === 'matchStart' ? msg.match && msg.match.mapId : t === 'roomState' ? msg.room && msg.room.settings && msg.room.settings.mapId : undefined);
        });
      }
      send(data) {
        if (typeof data === 'string') {
          try {
            const t = JSON.parse(data).t;
            if (['hello', 'quickPlay', 'loaded'].includes(t) && once('out:' + t)) at('ws>' + t);
          } catch {}
        }
        return super.send(data);
      }
    }
    window.WebSocket = Watched;
  })();`;

  // ---------------------------------------------------- the CrazyGames page ---
  /** A page laid out like a portal game page; the frame's query is the page's own (after ?). The portal
   * in the frame's src is the run's own (portalArg), so the page and the SDK route cannot disagree. */
  function portalPage(query) {
    const q = new URLSearchParams(query || '');
    q.delete('portal');
    const rest = q.toString();
    const src = `http://localhost:${PORT}/?portal=${portalArg}${rest ? `&${rest}` : ''}`;
    return `<!doctype html><html><head><meta charset="utf-8"><title>CrazyGames QA mock: UNKNEEL</title>
  <style>
    body { margin: 0; background: #0c0d14; color: #c9cbe0; font: 13px/1.4 system-ui, sans-serif; }
    header { height: 52px; display: flex; align-items: center; gap: 16px; padding: 0 18px; background: #161827; border-bottom: 1px solid #23263a; }
    header b { color: #6842ff; font-size: 18px; } header button { background: #2b2f4a; color: #fff; border: 0; padding: 6px 10px; border-radius: 6px; cursor: pointer; }
    main { display: grid; grid-template-columns: 160px max-content minmax(180px, 1fr); gap: 12px; padding: 12px; }
    nav, aside { background: #141625; border-radius: 8px; padding: 10px; height: calc(100vh - 100px); overflow: auto; }
    .frame { width: ${FRAME_W}px; height: ${FRAME_H}px; background: #000; border-radius: 8px; overflow: hidden; }
    iframe { width: 100%; height: 100%; border: 0; display: block; }
    aside div { font: 11px/1.35 ui-monospace, monospace; border-bottom: 1px solid #1f2236; padding: 2px 0; }
    aside div.bad { color: #ff6b6b; }
  </style></head><body>
  <header><b>crazygames</b><span>QA mock: the game in a cross-origin iframe, the SDK replaced by a logging mock</span>
    <button id="chat-on">chat on</button><button id="chat-off">chat off</button><button id="mute-on">mute</button><button id="mute-off">unmute</button></header>
  <main><nav>Games<br>Action<br>Shooting<br>Multiplayer</nav>
    <section><div class="frame"><iframe id="game-iframe" src="${src}" allow="autoplay; fullscreen; gamepad; clipboard-write; clipboard-read" allowfullscreen></iframe></div></section>
    <aside id="log"><b>SDK calls</b></aside></main>
  <script>
    const frame = document.getElementById('game-iframe');
    const send = (m) => frame.contentWindow.postMessage(m, '*');
    const settings = { disableChat: ${/disableChat=true/.test(query || '')}, muteAudio: ${/muteAudio=true/.test(query || '')} };
    const set = (k, v) => { settings[k] = v; send({ type: 'cg-settings', settings: { ...settings } }); };
    document.getElementById('chat-on').onclick = () => set('disableChat', false);
    document.getElementById('chat-off').onclick = () => set('disableChat', true);
    document.getElementById('mute-on').onclick = () => set('muteAudio', true);
    document.getElementById('mute-off').onclick = () => set('muteAudio', false);
    addEventListener('message', (e) => {
      if (e.data?.type !== 'cg-call') return;
      const c = e.data.call; const d = document.createElement('div');
      d.textContent = c.t + 'ms ' + c.method + (c.args ? ' ' + JSON.stringify(c.args) : '') + (c.state ? ' [' + c.state + ']' : '') + (c.dropped ? ' DROPPED' : '');
      if (c.dropped) d.className = 'bad';
      document.getElementById('log').append(d);
    });
  </script></body></html>`;
  }

  const pageServer = createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PAGE_PORT}`);
    if (url.pathname !== '/') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(portalPage(url.search.slice(1)));
  });
  await new Promise((r) => pageServer.listen(PAGE_PORT, '127.0.0.1', r));

  // ------------------------------------------------------------------- run ---
  let qa = await startQaServer({ port: PORT, accounts: ACCOUNTS, distDir: DIST });
  let rooms = qa.rooms;
  // launchOnly: bootPage emits glArgs() only when asked - here exactly when the gate is open, on
  // UNKNEEL_GL presence (not glChosen()) so a typo still reaches glArgs() and its warn-once fires.
  const launchBrowser = async () =>
    (await bootPage({
      executablePath,
      headless: HEADLESS,
      headlessArg: 'none',
      launchOnly: true,
      withGlArgs: !!(HEADLESS || process.env.UNKNEEL_GL),
      muteAudio: true,
      extraArgs: [`--window-size=${Math.max(1400, FRAME_W + 480)},${Math.max(860, FRAME_H + 200)}`],
    })).browser;
  let browser = timing ? null : await launchBrowser();
  const errors = [];

  async function openPortal(label, query = '', { guest = null, touch = false } = {}) {
    // The portal is the run's own (POKI): a portal= in the caller's query is dropped, so the SDK
    // route, the page's iframe src and the frame's own query all say the same thing.
    const q = new URLSearchParams(query);
    q.delete('portal');
    const qs = q.toString();
    const context = await browser.newContext({
      viewport: { width: Math.max(1366, FRAME_W + 440), height: Math.max(768, FRAME_H + 110) },
      ...(touch ? { hasTouch: true, isMobile: false } : {}),
    });
    await context.addInitScript(frameInit(guest));
    if (!REAL_SDK) {
      const sdkUrl = POKI ? POKI_SDK_URL : SDK_URL;
      const sdkBody = POKI ? POKI_MOCK_SDK : MOCK_SDK;
      await context.route(sdkUrl, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: sdkBody }));
    }
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${label} page: ${e.message}`));
    // CrazyGames' own script logs each call it gets (its local environment): kept for --sdk real.
    const sdkConsole = [];
    page.on('console', (m) => {
      const text = m.text();
      if (m.type() === 'error') errors.push(`${label} console: ${text}`);
      else if (/HTML5 SDK/.test(text)) sdkConsole.push(text.replace(/%c/g, '').replace(/background-color:[^;]*;\s*border-radius:[^;]*;\s*padding:[^;]*;\s*color:[^;]*;\s*/g, '').slice(0, 200));
    });
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${PAGE_PORT}/${qs ? `?${qs}` : ''}`);
    const frameEl = await page.waitForSelector('#game-iframe');
    const frame = await frameEl.contentFrame();
    // Booted and connected: Home, or already past it (instant multiplayer and invites leave Home at once).
    await frame.waitForFunction(() => {
      const s = window.__unkneel?.state?.();
      return !!s && s !== 'boot' && window.__unkneel.ctx.net?.getStatus?.() === 'open';
    }, null, { timeout: waitMs(180000), polling: 100 });
    return { context, page, frame, label, sdkConsole, menuMs: Date.now() - t0 };
  }
  const state = (frame) => frame.evaluate(() => window.__unkneel.state());
  const waitState = (frame, list, timeout = 120000) => frame.waitForFunction((l) => l.includes(window.__unkneel.state()), list, { timeout: waitMs(timeout), polling: 100 });
  const calls = (frame) => frame.evaluate(() => (window.__cg ? window.__cg.log.map((c) => ({ ...c })) : []));
  const shot = async (page, name) => (await page.$('#game-iframe')).screenshot({ path: resolve(SHOTS, `${name}-${FRAME_W}x${FRAME_H}.png`), timeout: SHOT_MS });
  const locked = (frame) => frame.evaluate(() => document.pointerLockElement === document.getElementById('gl'));

  /** The checks every log must pass. */
  function checkLog(label, log) {
    const play = log.filter((c) => !c.dropped && (c.method === 'gameplayStart' || c.method === 'gameplayStop'));
    let alternate = true;
    for (let i = 1; i < play.length; i++) if (play[i].method === play[i - 1].method) alternate = false;
    if (play[0] && play[0].method !== 'gameplayStart') alternate = false;
    check(`${label}: gameplayStart and gameplayStop alternate, starting with a start`, alternate, play.map((c) => (c.method === 'gameplayStart' ? '+' : '-')).join(''));
    const dropped = log.filter((c) => c.dropped);
    check(`${label}: no call was dropped or refused by the SDK's throttle`, dropped.length === 0, dropped.map((c) => `${c.method}@${c.t}`).join(', '));
    const outside = log.filter((c) => c.method === 'gameplayStart' && !c.dropped && c.state !== 'live');
    check(`${label}: every gameplayStart came while the match was live`, outside.length === 0, outside.map((c) => `${c.state}@${c.t}`).join(', '));
    const firstStart = log.find((c) => c.method === 'gameplayStart');
    const lastLoadingStop = log.filter((c) => c.method === 'loadingStop' && (!firstStart || c.t <= firstStart.t)).at(-1);
    if (firstStart) check(`${label}: loading was over before the first gameplayStart`, !!lastLoadingStop && log.indexOf(lastLoadingStop) < log.indexOf(firstStart));
  }

  const report = { when: new Date().toISOString(), portal: portalArg, port: PORT, sdk: REAL_SDK ? 'real (local environment)' : 'mock', accounts: ACCOUNTS, runs: {} };

  /** The load's timeline in one line: ms since the frame loaded. */
  const timelineLine = (tl) => tl.map((e) => `${e.t} ${e.name}${e.detail ? `:${e.detail}` : ''}`).join(' | ');

  /**
   * --timing: cold loads only, load to live play, the timeline printed. Each run is truly cold: a new
   * browser (a new profile) and a new server (a fresh room, the rotation from its start), after :3000 is
   * quiet. On CrazyGames the game goes into a match by itself (--press-play for a build that did not).
   */
  /** --join: a human on a WebSocket Quick Plays into a public match and loads; resolves once it is live. */
  async function hostLiveMatch(guest = null) {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    let code = null;
    ws.on('message', (data) => {
      const msg = decode(data);
      if (msg?.t === S2C.WELCOME) ws.send(encode(C2S.QUICK_PLAY, { name: 'Host' }));
      if (msg?.t === S2C.ROOM_STATE && msg.room?.code) code = msg.room.code;
      if (msg?.t === S2C.MATCH_START) ws.send(encode(C2S.LOADED));
    });
    await new Promise((done, fail) => {
      ws.once('open', () => {
        // A returning host (--returning): its Quick Play is an ordinary public match, which takes others.
        ws.send(encode(C2S.HELLO, guest ? { v: PROTOCOL_VERSION, build: BUILD_ID, guest } : { v: PROTOCOL_VERSION, build: BUILD_ID }));
        done();
      });
      ws.once('error', fail);
    });
    const end = Date.now() + 30000;
    while (Date.now() < end && !(code && rooms.get(code)?.match?.phase === PHASE.LIVE)) await sleep(100);
    if (!(code && rooms.get(code)?.match?.phase === PHASE.LIVE)) throw new Error('the host\'s match never went live');
    // Some seconds into the match, as a join in progress finds it.
    await sleep(3000);
    return { code, close: () => ws.close() };
  }

  async function timingRuns(count) {
    const runs = [];
    for (let i = 0; i < count; i++) {
      await waitForQuiet(3000);
      await qa.close();
      qa = await startQaServer({ port: PORT, accounts: ACCOUNTS, distDir: DIST });
      rooms = qa.rooms;
      // --map <id>: the plain Quick Play's fresh room on that map (the rotation set to it), as a returning
      // player gets any map; the guided match is always the default map.
      if (map) rooms._mapTurn = Math.max(0, selectableMaps().findIndex((m) => m.id === map));
      // --join: a host already plays a public match that is live (a human on a WebSocket, its bots), so this
      // player's Quick Play joins it in progress: loading goes straight to live (no pre-round).
      const host = joinLive ? await hostLiveMatch(RETURNING ? await qa.returningGuest() : null) : null;
      const guest = RETURNING ? await qa.returningGuest() : null;
      // --load-wait <ms>: the server waits this long (not LOAD_WAIT_MS) for the browser's load before its room's
      // pre-round begins without it: to see a load that ends inside the pre-round, or after it (a live join).
      const loadWait = loadWaitArg;
      const patched = new Set();
      const patcher = loadWait === undefined ? null : setInterval(() => {
        for (const room of rooms.rooms.values()) {
          const m = room.match;
          if (!m || patched.has(m)) continue;
          patched.add(m);
          m.loadDeadline += Number(loadWait) - LOAD_WAIT_MS;
          // (Not a lone opener's QUICK_LOAD_WAIT_MS either: this wait, whoever is seated.)
          m.sharedLoad = true;
        }
      }, 5);
      browser = await launchBrowser();
      const t0 = Date.now();
      const P = await openPortal(`timing${i}`, '', { guest });
      // --press-play: the build before the game went into Quick Play by itself.
      if (pressPlay && (await state(P.frame)) === 'menu') await P.frame.locator('[data-id="play"]').click({ position: { x: 20, y: 20 } }).catch(() => {});
      let frameCost = null;
      if (profileLoad) {
        // What the frame loop itself costs behind the loading screen (app.profile, ms per frame by step).
        await waitState(P.frame, ['loading'], 60000);
        await P.frame.evaluate(() => window.__unkneel.exec('app.profile', 'on'));
        await waitState(P.frame, ['preround', 'live'], 120000);
        frameCost = await P.frame.evaluate(() => window.__unkneel.exec('app.profile'));
        console.log('frame loop while loading:', JSON.stringify(frameCost));
      }
      // The clock sync as the round begins (load-3: the ping burst now lands during the boot's long tasks).
      await waitState(P.frame, ['preround', 'live'], 120000);
      const netStats = await P.frame.evaluate(() => {
        const n = window.__unkneel.exec('net.stats');
        return n ? { ping: n.ping, bestRtt: n.bestRtt, jitter: n.jitter, offset: n.offset, samples: n.samples } : null;
      });
      await waitState(P.frame, ['live'], 120000);
      let liveFrames = null;
      if (host || liveFrames) {
        await P.frame.waitForFunction(() => !!window.__cg.liveFrames, null, { timeout: 15000, polling: 100 }).catch(() => {});
        const f = await P.frame.evaluate(() => window.__cg.liveFrames || []);
        liveFrames = { max: Math.max(0, ...f), over50: f.filter((ms) => ms > 50).length, frames: f.length, long: f.filter((ms) => ms > 50) };
        console.log(`  first 2 s of live: ${liveFrames.frames} frames, longest ${liveFrames.max} ms, ${liveFrames.over50} over 50 ms (${liveFrames.long.join(', ')})`);
      }
      const wall = Date.now() - t0;
      // The app's timeline and the socket's, in one order.
      const tl = await P.frame.evaluate(() => [...window.__cg.timeline, ...(window.__wire || [])].sort((a, b) => a.t - b.t));
      const sdkLog = await calls(P.frame);
      const start = sdkLog.find((c) => c.method === 'gameplayStart');
      // The SDK's calls as the full run checks them, and the room reported (load-3: a returning browser's room
      // is joined at Home's first frame, perhaps before the CrazyGames chunk is in; its report waits for it).
      checkLog(`timing ${i + 1}`, sdkLog);
      const roomCode = await P.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
      check(`timing ${i + 1}: CrazyGames was told of the room`, !!roomCode && sdkLog.some((c) => c.method === 'updateRoom' && !c.dropped && c.args?.roomId === roomCode), roomCode);
      // When the chunk came in (its settings listener) against the first room joined: a roster drained before it
      // was not filtered (the next roomState is).
      const chunkAt = sdkLog.find((c) => c.method === 'addSettingsChangeListener')?.t ?? null;
      const firstJoin = (await P.frame.evaluate(() => window.__cg.timeline.find((e) => e.name === 'room:joined')?.t)) ?? null;
      console.log(`  CrazyGames chunk in at ${chunkAt} ms, the first room joined at ${firstJoin} ms`);
      const quality = await P.frame.evaluate(() => window.__unkneel.ctx.engine?.getQuality?.()?.preset || null);
      // The match it timed: its map, guided or not, and whether the room was fresh (a pre-round shown).
      const code = await P.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
      const room = code ? rooms.get(code) : null;
      const match = { map: room?.settings?.mapId ?? null, guided: !!room?.match?.guided, fresh: tl.some((e) => e.name === 'state' && e.detail === 'preround'), joined: !!host && code === host.code };
      // The world build's own profile (environment.stats): ms per step, and the slicer's busy time.
      const build = await P.frame.evaluate(() => {
        const b = window.__unkneel.exec('environment.stats');
        // What the world draws (the display rule: the same before and after), and its profile.
        return b ? { meshes: b.meshes, triangles: b.triangles, instances: b.instances, decals: b.decals, phases: b.phases, busyMs: b.busyMs, asset: b.asset, buildMs: b.buildMs, longestSliceMs: b.longestSliceMs } : null;
      });
      console.log(`cold load ${i + 1}: first gameplayStart at ${start?.t} ms of the frame (wall ${wall} ms), quality ${quality}, ${match.map}${match.guided ? ' (guided)' : ''}${match.fresh ? '' : ' (joined in progress)'}${match.joined ? ' [the host room]' : ''}
    ${timelineLine(tl)}`);
      // The server's load clock (LOAD_WAIT_MS from its matchStart): how long after it this client said loaded.
      const wireAt = (name) => tl.find((e) => e.name === name)?.t;
      const loadGap = wireAt('ws>loaded') !== undefined && wireAt('ws<matchStart') !== undefined ? wireAt('ws>loaded') - wireAt('ws<matchStart') : null;
      console.log(`  matchStart to loaded ${loadGap} ms (a lone opener is waited for 20 s, else 10 s); clock at the round's start ${JSON.stringify(netStats)}`);
      if (build) console.log(`  build ${build.buildMs} ms (asset ${build.asset}), ${build.meshes} meshes, ${build.triangles} triangles, ${build.instances} instances, decals ${JSON.stringify(build.decals)}: ${build.phases.map(([n, ms]) => `${n} ${ms}`).join(' | ')}`);
      // The textures the load made (materials.stats): how many, at what size, and their generation ms.
      const textures = await P.frame.evaluate(() => {
        const m = window.__unkneel.exec('materials.stats');
        if (!m) return null;
        const sum = (list) => list.reduce((t, r) => t + (r.ms || 0), 0);
        return { size: m.textureSize, surfaces: m.surfaces.length, surfaceMs: sum(m.surfaces), packs: m.packs.length, packMs: sum(m.packs), slowest: [...m.surfaces, ...m.packs].sort((x, y) => y.ms - x.ms).slice(0, 4).map((r) => `${r.id} ${r.ms}`) };
      });
      if (textures) console.log(`  textures ${textures.size} px: ${textures.surfaces} surfaces ${textures.surfaceMs} ms, ${textures.packs} packs ${textures.packMs} ms; slowest ${textures.slowest.join(', ')}`);
      // performance marks in the frame (a diagnostic build's boot steps), ms of the frame.
      const marks = await P.frame.evaluate(() => performance.getEntriesByType('mark').map((m) => `${Math.round(m.startTime)} ${m.name}`));
      if (marks.length) console.log(`  marks: ${marks.join(' | ')}`);
      let spawn = null;
      if (spawnShots) {
        // The spawn view 2 s and 10 s into live play (the display rule: no visible downgrade after the first second).
        const liveAt = Date.now();
        spawn = [];
        for (const s of [2, 10]) {
          await sleep(Math.max(0, liveAt + s * 1000 - Date.now()));
          const at = await P.frame.evaluate(() => {
            const p = window.__unkneel.ctx.game.getLocalState();
            // The input state too: a load quick enough to fall inside the browser's transient activation takes
            // the pointer lock by itself (core/input.js), a slower one shows "Click to play" and its veil.
            const input = window.__unkneel.ctx.input;
            const ua = navigator.userActivation;
            return p ? { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: +p.yaw.toFixed(3), alive: p.alive, mode: input?.getMode?.(), device: input?.getDevice?.(), locked: !!document.pointerLockElement, activated: !!ua?.hasBeenActive, focus: document.hasFocus() } : null;
          });
          const name = `spawn-${tag}-${i + 1}-${s}s`;
          await shot(P.page, name);
          spawn.push({ s, at, file: `${name}-${FRAME_W}x${FRAME_H}.png` });
        }
        console.log(`  spawn view: ${spawn.map((v) => `${v.s} s ${JSON.stringify(v.at)}`).join('; ')}`);
      }
      if (patcher) clearInterval(patcher);
      // Anyone on :3000 now (the guard only looks before a run): this run shared the machine with a player.
      let busy = [];
      try {
        busy = process.platform === 'win32' ? playersOn(execFileSync('netstat', ['-ano'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }).toString(), 3000) : [];
      } catch {
        busy = ['netstat failed'];
      }
      if (busy.length) console.log(`  :3000 had ${busy.length} connection(s) at the end of this run (${busy.join(', ')}): discard it`);
      runs.push({ gameplayStartMs: start?.t ?? null, wallMs: wall, quality, ...match, loadGap, netStats, busy, timeline: tl, build, textures, frameCost, spawn, liveFrames });
      await P.context.close();
      await browser.close();
      host?.close();
      browser = null;
    }
    return runs;
  }

  /**
   * --portal poki: a touch player in a Poki page. gameLoadingFinished once; no gameplayStart
   * before the first touch input in live play; that press sends one gameplayStart, later presses
   * and touch look send no more; the pointer is never locked.
   */
  async function pokiLeg() {
    const P = await openPortal('poki', 'touch=1', { touch: true });
    const pokiCalls = () => P.frame.evaluate(() => (window.__poki ? window.__poki.log.map((c) => ({ ...c })) : []));
    let liveHold = null;
    try {
      // No swallow: a PLAY that never comes up must fail as this wait, not as a later tap's error.
      await P.frame.waitForFunction(() => { const b = document.querySelector('[data-id="play"]'); return !!b && !b.disabled; }, null, { timeout: waitMs(60000), polling: 250 });
      await P.frame.locator('[data-id="play"]').tap();
      await waitState(P.frame, ['live'], 120000);
      const liveCode = await P.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
      const liveRoom = rooms.get(liveCode);
      liveHold = setInterval(() => holdMatchOpen(liveRoom?.match), 250);
      await sleep(2000);
      const portal = await P.frame.evaluate(() => ({ name: window.__unkneel.ctx.portal.name, touch: window.__unkneel.ctx.input.isTouchEnabled() }));
      check('Poki: the portal is Poki and the touch layer is on', portal.name === 'poki' && portal.touch === true, JSON.stringify(portal));
      const finishedSeen = await P.frame.waitForFunction(() => (window.__poki?.log.filter((c) => c.method === 'gameLoadingFinished').length || 0) >= 1, null, { timeout: waitMs(15000), polling: 100 }).then(() => true).catch(() => false);
      let plog = await pokiCalls();
      const finished = plog.filter((c) => c.method === 'gameLoadingFinished');
      check('Poki: gameLoadingFinished exactly once', finishedSeen && finished.length === 1, `${finished.length} call(s)`);
      const liveNow = (await state(P.frame)) === 'live';
      const preStarts = plog.filter((c) => c.method === 'gameplayStart');
      const preStops = plog.filter((c) => c.method === 'gameplayStop');
      check('Poki: no gameplayStart or gameplayStop before the first touch input, while live', liveNow && preStarts.length === 0 && preStops.length === 0, `live ${liveNow}, starts ${preStarts.length}, stops ${preStops.length}`);
      const pointerFree = await P.frame.evaluate(() => document.pointerLockElement === null);
      check('Poki: the pointer is not locked before any touch input', pointerFree);
      await P.frame.evaluate(() => window.__unkneel.ctx.input.setTouchButton('fire', true, 1));
      const started = await P.frame.waitForFunction(() => (window.__poki?.log.filter((c) => c.method === 'gameplayStart').length || 0) >= 1, null, { timeout: 15000, polling: 100 }).then(() => true).catch(() => false);
      await P.frame.evaluate(() => window.__unkneel.ctx.input.setTouchButton('fire', false, 1));
      plog = await pokiCalls();
      const starts = plog.filter((c) => c.method === 'gameplayStart');
      check('Poki: the first touch press sends gameplayStart once, while live', started && starts.length === 1 && starts[0].state === 'live', `${starts.length} start(s): ${starts.map((c) => `@${c.t}[${c.state}]`).join(' ')}`);
      const device = await P.frame.evaluate(() => window.__unkneel.ctx.input.getDevice());
      check('Poki: touch is the driving device', device === 'touch', device);
      await P.frame.evaluate(() => {
        const input = window.__unkneel.ctx.input;
        input.setTouchButton('fire', true, 2);
        input.setTouchButton('fire', false, 2);
        input.addTouchLook(12, 0);
      });
      await sleep(600);
      plog = await pokiCalls();
      const laterStarts = plog.filter((c) => c.method === 'gameplayStart');
      check('Poki: a second press and touch look send no second gameplayStart', laterStarts.length === 1, `${laterStarts.length} start(s)`);
      // Re-asserted after the press and look too, not only sampled before them: a lock taken by them
      // would show the mouse-look path where a touch player should keep the pointer free.
      check('Poki: the pointer is never locked (still null after a second press and touch look)', await P.frame.evaluate(() => document.pointerLockElement === null));
      await shot(P.page, '08-poki-live');
      report.runs.poki = { menuMs: P.menuMs, log: plog };
      clearInterval(liveHold);
      liveHold = null;
    } finally {
      if (liveHold) clearInterval(liveHold);
      await P.context.close();
    }
  }

  try {
    if (POKI) {
      await pokiLeg();
    } else if (timing) {
      report.timing = await timingRuns(Number(runs ?? 2));
      const times = report.timing.map((r) => r.gameplayStartMs ?? Infinity);
      const worst = Math.max(...times);
      const median = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
      check(`time to gameplay, cold, worst of ${report.timing.length}: load to the first gameplayStart`, worst <= Number(target ?? 20000), `worst ${worst} ms, median ${median} ms`);
      if (ACCOUNTS && !RETURNING) check('--accounts: every timed match was the guided first match on the default map', report.timing.every((r) => r.guided && r.map === 'drydock'), report.timing.map((r) => `${r.map}${r.guided ? ' guided' : ''}`).join(', '));
      if (RETURNING) check(`--returning: every timed match was an ordinary Quick Play${map ? ` on ${map}` : ''}`, report.timing.every((r) => !r.guided && (!map || r.map === map)), report.timing.map((r) => `${r.map}${r.guided ? ' guided' : ''}`).join(', '));
    } else if (REAL_SDK) {
      // ------------------------------------------------- the real SDK, smoke ---
      const A = await openPortal('real');
      const env = await A.frame.evaluate(() => window.CrazyGames?.SDK?.environment);
      check('real SDK: loaded from its CDN, local environment on localhost', env === 'local', env);
      // The game goes into a Quick Play by itself on CrazyGames: nothing to press.
      await waitState(A.frame, ['live'], 120000);
      await sleep(1500);
      await shot(A.page, 'real-sdk-live');
      check('real SDK: the game reached live play with it', (await state(A.frame)) === 'live');
      const sdkSaid = A.sdkConsole.join('\n');
      check('real SDK: it was told loading, gameplay start and the room', /loading start/i.test(sdkSaid) && /gameplay start/i.test(sdkSaid) && /room/i.test(sdkSaid), `${A.sdkConsole.length} SDK log lines`);
      report.runs.real = { menuMs: A.menuMs, sdkConsole: A.sdkConsole.slice(0, 60) };
      await A.context.close();
    } else {
      // ----------------------------------------------------- one public match ---
      // A plain launch: the game goes from load into a Quick Play by itself (no click: CrazyGames times
      // load to play). Home comes after the match.
      const A = await openPortal('A');
      await waitState(A.frame, ['live'], 120000);
      // The match is held open while this tool measures inside it. A Quick Play room's bots wipe out
      // one side within the first half-minute, and a match left with one side ends by forfeit after
      // its grace; the game's own gameplayStop then lands in the SDK log, and the burst check below
      // would read a stop it never asked for and fail a healthy adapter (wave 16, run 47907213524).
      // The room is this tool's, so for the length of the run the clock is pushed away and the forfeit
      // grace is held open; the end of the match is still told by the clock, as match-flow-check does.
      const liveCode = await A.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
      const liveRoom = rooms.get(liveCode);
      const liveHold = setInterval(() => holdMatchOpen(liveRoom?.match), 250);
      let log = await calls(A.frame);
      check('boot: init, loadingStart, loadingStop before any gameplay', ['init', 'loadingStart', 'loadingStop'].every((m) => log.some((c) => c.method === m)), log.slice(0, 6).map((c) => c.method).join(' '));
      const firstStart = log.find((c) => c.method === 'gameplayStart');
      const timeline = await A.frame.evaluate(() => window.__cg.timeline.slice());
      check('a plain launch goes into a match by itself: gameplayStart once it is live', !!firstStart && !timeline.some((e) => e.name === 'state' && e.detail === 'lobby'), firstStart ? `${firstStart.t} ms after the frame loaded` : 'none');
      // --timing-info (CI): the number is reported, never judged: a runner's speed (software WebGL) is not a player's.
      (timingInfo ? info : check)('time to gameplay (frame load to the first gameplayStart, no click) under CrazyGames\' 20 s', firstStart && firstStart.t < 20000, firstStart ? `${(firstStart.t / 1000).toFixed(1)} s on this ${timingInfo ? 'runner' : 'laptop'}` : '');
      console.log(`  timeline: ${timelineLine(timeline)}`);
      report.timeToGameplay = { firstGameplayMs: firstStart?.t ?? null, timeline };
      const firstRoom = log.find((c) => c.method === 'updateRoom');
      check('the match\'s room is reported (updateRoom with roomId and inviteParams.roomCode)', !!firstRoom && firstRoom.args?.roomId && firstRoom.args?.inviteParams?.roomCode === firstRoom.args.roomId, JSON.stringify(firstRoom?.args));

      // The pointer: the PLAY press may already have taken it; else the HUD's click-to-play does.
      await sleep(600);
      if (!(await locked(A.frame))) {
        const box = await (await A.page.$('#game-iframe')).boundingBox();
        await A.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await sleep(700);
      }
      check('pointer lock is granted inside the cross-origin frame', await locked(A.frame));
      check('keyboard focus is in the frame', await A.frame.evaluate(() => document.hasFocus()));
      const where = () => A.frame.evaluate(() => { const s = window.__unkneel.ctx.game.getLocalState(); return s ? { x: s.x, z: s.z, alive: s.alive } : null; });
      const before = await where();
      // The frames drawn while W is held: the sim steps at most MAX_STEPS_PER_FRAME a frame, so a machine
      // drawing a few frames a second (software WebGL on a CI runner) walks a fraction of the way in 1.2 s.
      await A.frame.evaluate(() => {
        window.__qaHold = { frames: 0, on: true };
        const tick = () => {
          if (!window.__qaHold.on) return;
          window.__qaHold.frames++;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const holdFrom = Date.now();
      await A.page.keyboard.down('KeyW');
      await sleep(1200);
      // Short of 0.5 m by then (a slow machine only: elsewhere it is metres past it), W stays down up to
      // 15 s more: the check is that keys reach the game, not how fast this machine draws.
      const movedSoFar = async () => {
        const at = await where();
        return before && at ? Math.hypot(at.x - before.x, at.z - before.z) : 0;
      };
      while (Date.now() - holdFrom < 16200 && before?.alive && (await movedSoFar()) <= 0.5) await sleep(250);
      await A.page.keyboard.up('KeyW');
      const holdMs = Date.now() - holdFrom;
      const holdFrames = await A.frame.evaluate(() => {
        window.__qaHold.on = false;
        return window.__qaHold.frames;
      });
      const after = await where();
      const moved = before && after ? Math.hypot(after.x - before.x, after.z - before.z) : 0;
      check('keys reach the game in the frame: W moves the player', moved > 0.5 || (before && !before.alive), `${moved.toFixed(2)} m, W held ${holdMs} ms over ${holdFrames} frames`);
      await shot(A.page, '02-live');

      // Pause, then resume at once: the resume falls inside the SDK's 1 s throttle of the last start.
      const startsBefore = (await calls(A.frame)).filter((c) => c.method === 'gameplayStart' && !c.dropped).length;
      await A.page.keyboard.press('Escape');
      await sleep(250);
      const escReleased = !(await locked(A.frame));
      if (!escReleased) await A.frame.evaluate(() => document.exitPointerLock());
      await A.frame.waitForFunction(() => window.__unkneel.ctx.shell?.getPanel?.() === 'pause', null, { timeout: waitMs(5000) });
      const paused = await A.frame.evaluate(() => window.__unkneel.ctx.shell?.getPanel?.());
      check('Esc (or a lost lock) opens the pause', paused === 'pause', `${paused}${escReleased ? '' : '; automation\'s Esc left the lock, released by script'}`);
      await sleep(150);
      await shot(A.page, '03-paused');
      await A.frame.getByRole('button', { name: /resume/i }).first().click();
      await sleep(2600);
      // Chrome may refuse the lock to that press (its cooldown after a lock is left): the menu then says
      // "Click to resume", and a second press does it, as a player's would.
      if (!(await locked(A.frame)) && (await A.frame.evaluate(() => window.__unkneel.ctx.shell?.getPanel?.())) === 'pause') {
        await A.frame.getByRole('button', { name: /resume/i }).first().click();
        await sleep(2000);
      }
      log = await calls(A.frame);
      const playCalls = log.filter((c) => (c.method === 'gameplayStart' || c.method === 'gameplayStop') && !c.dropped);
      const afterResume = await A.frame.evaluate(() => ({ panel: window.__unkneel.ctx.shell?.getPanel?.() || null, locked: !!document.pointerLockElement, focus: document.hasFocus(), resume: [...document.querySelectorAll('button')].find((b) => /resum/i.test(b.textContent))?.textContent?.trim() || null }));
      check('pause: a gameplayStop; resume: a gameplayStart after it, never dropped', playCalls.at(-1)?.method === 'gameplayStart' && playCalls.filter((c) => c.method === 'gameplayStart').length > startsBefore && playCalls.some((c) => c.method === 'gameplayStop'), `${playCalls.slice(-4).map((c) => `${c.method}@${c.t}[${c.state}]`).join(' ')} ${JSON.stringify(afterResume)}`);
      // Inside the SDK's 1 s throttle in a real page: the adapter is told stop, start, stop, start within
      // 0.6 s (a death and a respawn twice; told directly, so nothing else in the game reacts). The
      // platform must end on "playing" with no call dropped.
      await A.frame.evaluate(async () => {
        const portal = window.__unkneel.ctx.portal;
        for (const playing of [false, true, false, true]) {
          if (playing) portal.gameplayStart();
          else portal.gameplayStop();
          await new Promise((r) => setTimeout(r, 150));
        }
      });
      await sleep(2600);
      log = await calls(A.frame);
      const burst = log.filter((c) => (c.method === 'gameplayStart' || c.method === 'gameplayStop') && !c.dropped);
      check('a death and respawn twice in 0.6 s: the platform ends on gameplayStart, nothing dropped', burst.at(-1)?.method === 'gameplayStart' && !log.some((c) => c.dropped), burst.slice(-4).map((c) => `${c.method}@${c.t}`).join(' '));

      // The hold is over: the match may end now. (Cleared before the clock is set below, or the hold
      // would push that clock away again and the match would never end.)
      clearInterval(liveHold);
      // The match ends (the server's clock, as tools/match-flow-check.mjs does).
      const code = await A.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
      const room = rooms.get(code);
      if (room?.match && room.match.phase === PHASE.LIVE) endMatchNow(room.match);
      await waitState(A.frame, ['postmatch'], 60000);
      await sleep(3200);
      await shot(A.page, '04-debrief');
      log = await calls(A.frame);
      const lastPlay = log.filter((c) => (c.method === 'gameplayStart' || c.method === 'gameplayStop') && !c.dropped).at(-1);
      check('the end of the match: gameplayStop', lastPlay?.method === 'gameplayStop', `${lastPlay?.method}@${lastPlay?.t}[${lastPlay?.state}]`);
      const closed = log.filter((c) => c.method === 'updateRoom').at(-1);
      check('a finished public room is reported closed to friends', closed?.args?.isJoinable === false, JSON.stringify(closed?.args));
      await A.frame.locator('.sh-post__leave').click();
      await waitState(A.frame, ['menu'], 20000);
      await sleep(600);
      log = await calls(A.frame);
      check('MAIN MENU: leftRoom', log.at(-1)?.method === 'leftRoom' || log.some((c) => c.method === 'leftRoom'), log.slice(-3).map((c) => c.method).join(' '));
      await sleep(2500);
      check('Home after the match stays Home (one Quick Play per page)', (await state(A.frame)) === 'menu');
      const googleShown = await A.frame.evaluate(() => !![...document.querySelectorAll('.sh-gbtn, .sh-prof__signin, [data-id="signin"]')].find((el) => el.offsetParent !== null));
      check('Home: no Google sign-in offered', !googleShown);
      const playBox = await A.frame.evaluate(() => {
        const play = document.querySelector('[data-id="play"]').getBoundingClientRect();
        // The mode tag (the mode switcher, 2026-12-07): the mode PLAY plays, in the card's top corner. It
        // replaced the old mode row, so the check is the tag: it must never sit under PLAY's middle.
        const tag = document.querySelector('[data-id="modes"]').getBoundingClientRect();
        const cx = play.left + play.width / 2;
        const cy = play.top + play.height / 2;
        return { over: cx >= tag.left && cx <= tag.right && cy >= tag.top && cy <= tag.bottom, tagH: Math.round(tag.height), tagW: Math.round(tag.width) };
      });
      // A short frame (540 px tall or less) is a phone: the tag is a thumb's target then, 44 px tall.
      const compact = FRAME_H <= 540;
      check(`Home: the mode tag is never under PLAY's middle${compact ? ', and is a 44 px target' : ''}`, !playBox.over && (!compact || playBox.tagH >= 44), JSON.stringify(playBox));
      await shot(A.page, '01-home');
      // ------------------------------------------------ Training, in the page ---
      // Training counts as gameplay (CONTRACT 9.14): a start in the range, a stop out of it; its room is
      // never reported to CrazyGames; no page load either way.
      const trainingFrom = (await calls(A.frame)).length;
      await A.frame.evaluate(() => (window.__samePage = true));
      await sleep(1200);
      await A.frame.evaluate(() => document.querySelector('[data-id="training"]').click());
      await A.frame.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx.app.getState() === 'live' && window.__unkneel.ctx.session?.offline, null, { timeout: waitMs(120000) });
      await sleep(1800);
      let tlog = (await calls(A.frame)).slice(trainingFrom);
      check('Training: in the page, gameplayStart while in the range', (await A.frame.evaluate(() => window.__samePage === true)) && tlog.some((c) => c.method === 'gameplayStart' && !c.dropped && c.state === 'live'), tlog.map((c) => `${c.method}[${c.state}]`).join(' '));
      check('Training: its room is never reported (no invite to a room that does not exist)', !tlog.some((c) => c.method === 'updateRoom'), tlog.filter((c) => c.method === 'updateRoom').map((c) => JSON.stringify(c.args)).join(' '));
      await shot(A.page, '05-training');
      await A.frame.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
      await A.frame.waitForSelector('.sh-pause__item--leave');
      await A.frame.evaluate(() => document.querySelector('.sh-pause__item--leave').click());
      await A.frame.evaluate(() => document.querySelector('[data-id="leave-yes"]').click());
      await waitState(A.frame, ['menu'], 20000);
      await sleep(1800);
      tlog = (await calls(A.frame)).slice(trainingFrom);
      const lastTraining = tlog.filter((c) => (c.method === 'gameplayStart' || c.method === 'gameplayStop') && !c.dropped).at(-1);
      check('Training left: gameplayStop, Home in the same page, online', lastTraining?.method === 'gameplayStop' && (await A.frame.evaluate(() => window.__samePage === true && !window.__unkneel.ctx.session.offline)), `${lastTraining?.method}@${lastTraining?.t}[${lastTraining?.state}]`);
      log = await calls(A.frame);
      checkLog('public match', log);
      report.runs.publicMatch = { menuMs: A.menuMs, firstGameplayMs: firstStart?.t ?? null, log };
      await A.context.close();

      // ---------------------------------- instant multiplayer, then an invite ---
      const B = await openPortal('B', 'instantJoin=true&disableChat=true');
      await waitState(B.frame, ['lobby'], 30000);
      await sleep(800);
      let logB = await calls(B.frame);
      const instantRoom = logB.filter((c) => c.method === 'updateRoom').at(-1);
      check('instant multiplayer: straight into a private lobby, no click', (await state(B.frame)) === 'lobby' && !!instantRoom);
      check('instant multiplayer: the room is joinable at once', instantRoom?.args?.isJoinable === true, JSON.stringify(instantRoom?.args));
      const chatHidden = () => B.frame.evaluate(() => document.querySelector('.sh-lobby__chat')?.offsetParent === null);
      check('disableChat: the lobby shows no chat', await chatHidden());
      await shot(B.page, '05-lobby-chat-off');
      await B.page.click('#chat-on');
      await sleep(400);
      check('chat turned on from the platform: the lobby chat is back at once', !(await chatHidden()));
      const inviteCode = instantRoom?.args?.inviteParams?.roomCode;

      // The lobby in this frame: the teams beside the room, inside the frame, never over the column.
      const lobbyBox = await B.frame.evaluate(() => {
        const r = (el) => (el ? el.getBoundingClientRect() : null);
        const col = r(document.querySelector('.sh-lobby__col'));
        const rows = [...document.querySelectorAll('.sh-lobby .sh-roster__row')].filter((el) => el.offsetParent !== null).map(r);
        return { h: innerHeight, col, rows: rows.length, lastBottom: Math.max(0, ...rows.map((x) => x.bottom)), firstLeft: Math.min(...rows.map((x) => x.left)) };
      });
      check('the lobby fits the frame: every team row on screen, beside the room, not over it', lobbyBox.rows > 0 && lobbyBox.lastBottom <= lobbyBox.h && lobbyBox.firstLeft >= lobbyBox.col.right, JSON.stringify({ rows: lobbyBox.rows, lastBottom: Math.round(lobbyBox.lastBottom), height: lobbyBox.h, rowsLeft: Math.round(lobbyBox.firstLeft), columnRight: Math.round(lobbyBox.col.right) }));

      const C = await openPortal('C', `roomCode=${inviteCode}`);
      await waitState(C.frame, ['lobby', 'preround', 'live'], 30000);
      await sleep(800);
      const cRoom = await C.frame.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
      check('an invite link joins the friend\'s room with no click', cRoom === inviteCode, `${cRoom} / ${inviteCode}`);
      const humans = rooms.get(inviteCode)?.players ? [...rooms.get(inviteCode).players.values()].filter((p) => !p.isBot).length : -1;
      check('the room now holds both players', humans === 2, String(humans));
      await shot(C.page, '06-lobby-invited');
      logB = await calls(B.frame);
      checkLog('instant lobby', logB);
      checkLog('invited player', await calls(C.frame));
      report.runs.instant = { log: logB };
      const cPanels = await C.frame.evaluate(() => [...window.__cg.panels]);
      check('the invited player never saw the join prompt', !cPanels.includes('join'), cPanels.join(' > ') || 'no panel');
      report.runs.invited = { log: await calls(C.frame), panels: cPanels };
      await C.context.close();

      // An invite to a room that is gone: Home stays, says so, and PLAY still works.
      const D = await openPortal('D', 'roomCode=ZZZZZ');
      // Home is built when the net opens: wait for PLAY to be there and ready instead of for a fixed time,
      // or a slow runner measures a half-built Home (the button was not in the DOM yet).
      await D.frame.waitForFunction(() => { const b = document.querySelector('[data-id="play"]'); return !!b && !b.disabled; }, null, { timeout: waitMs(60000), polling: 250 }).catch(() => {});
      await sleep(600);
      const dState = await state(D.frame);
      // The notice lives 4 s and arrives a beat after Home is up: read it when it arrives, not at a
      // fixed moment (a slow runner used to read the empty container and call the notice missing).
      const notice = await D.frame.evaluate(async () => {
        const deadline = performance.now() + 15000;
        for (;;) {
          const text = document.querySelector('.sh-toasts')?.textContent || '';
          if (/no room/i.test(text)) return text;
          if (performance.now() > deadline) return text;
          await new Promise((r) => setTimeout(r, 150));
        }
      });
      const playable = await D.frame.evaluate(() => { const b = document.querySelector('[data-id="play"]'); return !!b && !b.disabled; });
      check('an invite to a room that is gone: Home stays, a notice says so, PLAY works', dState === 'menu' && /no room/i.test(notice) && playable, `${dState}; "${notice.trim().slice(0, 80)}"`);
      await shot(D.page, '07-invite-room-gone');
      // PLAY pressed, measured in the same turn (Home's "Finding match" comes at once, before any answer):
      // PLAY does not move when the mode tag steps aside, and the ✕ sits inside PLAY's card. Then the ✕ cancels.
      const finding = await D.frame.evaluate(() => {
        const rect = (sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        };
        const idle = rect('[data-id="play"]');
        document.querySelector('[data-id="play"]').click();
        const play = rect('[data-id="play"]');
        const cancel = rect('[data-id="cancel"]');
        const out = { finding: 'finding' in document.querySelector('.sh-menu').dataset, moved: Math.round(play.top - idle.top), cancelInPlay: cancel.top >= play.top - 1 && cancel.bottom <= play.bottom + 1 && cancel.left >= play.left - 1 && cancel.right <= play.right + 1 };
        document.querySelector('[data-id="cancel"]').click();
        return out;
      });
      check('finding a match: PLAY stays where it was and its ✕ is in its card', finding.finding && finding.moved === 0 && finding.cancelInPlay, JSON.stringify(finding));
      await sleep(1500);
      report.runs.inviteGone = { log: await calls(D.frame), notice };
      await D.context.close();
      await B.context.close();
    }
  } catch (err) {
    check('the run finished', false, String(err && err.message ? err.message.split('\n').slice(0, 12).join(' | ') : err));
  } finally {
    const ownErrors = errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/.test(e));
    check('no page errors in the frame or the page', ownErrors.length === 0, ownErrors.slice(0, 4).join(' || '));
    report.results = results;
    report.errors = errors;
    // The Poki leg writes its own report: it must never overwrite a CrazyGames run's qa-report.json.
    const reportFile = timing ? `qa-timing-${tag}.json` : REAL_SDK ? 'qa-report-real-sdk.json' : POKI ? 'qa-report-poki.json' : 'qa-report.json';
    writeFileSync(resolve(SHOTS, reportFile), JSON.stringify(report, null, 2));
    await browser?.close();
    await qa.close();
    pageServer.close();
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed; screenshots and ${reportFile} in ${SHOTS}`);
    process.exit(failed ? 1 : 0);
  }
}
