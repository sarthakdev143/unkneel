// ctx.debug: the error log, frame timing, dev commands and window.__unkneel
// (CONTRACT 9.1, 11.2). Also owns the FrameInfo object of the main loop and
// the small dev overlay in #layer-dev (?debug=1).

import { EV } from '../../../shared/events.js';
import { DEG2RAD } from '../../../shared/math.js';

/** @typedef {import('../../../shared/types.js').FrameInfo} FrameInfo */

const MAX_ERRORS = 200;
const MAX_DT = 0.1;
const OVERLAY_INTERVAL_MS = 250;
// window.__unkneel hands any script on the page the whole ctx (teleport included), so it is published
// only by a dev build or on a loopback host: CI checks and local dev drive a production build on
// localhost, while a production build on any public or LAN host never installs it. A fake win
// with no location (the Node tests and harnesses) has no hostname and stays published, as they
// drive the app through it. Vite always defines the env in a browser build, so a present
// hostname is decided by the strict DEV flag alone.
const DEV_BUILD = !!import.meta.env?.DEV;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/** Whether this win may carry window.__unkneel: no hostname (a harness) publishes; else DEV or loopback. */
function shouldPublishBl(win) {
  const hostname = win?.location?.hostname;
  if (hostname === undefined || hostname === null) return true;
  const host = String(hostname).toLowerCase();
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  return DEV_BUILD || LOOPBACK_HOSTS.has(bare);
}

/**
 * @param {object} opts
 * @param {import('../../../shared/events.js').EventBus} opts.events
 * @param {import('../../../shared/types.js').Params} opts.params
 * @param {any} [opts.win] the global object window.__unkneel is installed on (null: not installed)
 */
export function createDebug({ events, params, win = null }) {
  /** @type {Array<{time:number, source:string, message:string, stack:string}>} */
  const errors = [];
  /** @type {Map<string, (...args: any[]) => any>} */
  const commands = new Map();
  /** @type {FrameInfo} */
  const frame = { now: 0, dt: 0, time: 0, frame: 0, alpha: 0, serverTime: 0, renderTime: 0, state: 'boot' };
  let ctx = null;
  let lastNow = -1;
  let startNow = -1;
  let frameStart = 0;
  let frameMs = 0;
  let fps = 0;
  let fpsFrames = 0;
  let fpsSince = 0;
  let emittingError = false;
  let overlayEl = null;
  let overlayAt = 0;
  const bl = { app: null, ctx: null, ready: false, errors };

  function reportError(source, err) {
    const message = err && err.message ? String(err.message) : String(err);
    const entry = { time: Date.now(), source: String(source), message, stack: (err && err.stack) || '' };
    errors.push(entry);
    if (errors.length > MAX_ERRORS) errors.shift();
    console.error(`[${entry.source}]`, err);
    // A subscriber that throws while handling APP_ERROR must not recurse.
    if (!emittingError) {
      emittingError = true;
      try {
        events.emit(EV.APP_ERROR, { source: entry.source, message });
      } finally {
        emittingError = false;
      }
    }
  }

  function log(...args) {
    if (params.debug) console.log('[bl]', ...args);
    else console.debug('[bl]', ...args);
  }

  function stats() {
    const engine = ctx?.engine?.getStats?.() || null;
    const game = ctx?.game || null;
    let players = 0;
    if (game) {
      players = (game.getRemotePlayers?.().length || 0) + (game.getLocalView?.().active ? 1 : 0);
    }
    return {
      fps: Math.round(fps * 10) / 10,
      frameMs: Math.round(frameMs * 100) / 100,
      drawCalls: engine ? engine.drawCalls : 0,
      triangles: engine ? engine.triangles : 0,
      textures: engine ? engine.textures : 0,
      geometries: engine ? engine.geometries : 0,
      ping: Math.round(ctx?.net?.getPing?.() || 0),
      players,
      // The scope lens's world pass, on top of drawCalls (0 unless a scope is up).
      lensCalls: (engine && engine.lensCalls) || 0,
    };
  }

  function registerCommand(name, fn) {
    if (typeof name !== 'string' || typeof fn !== 'function') throw new TypeError('registerCommand(name, fn)');
    commands.set(name, fn);
  }

  function exec(name, ...args) {
    const fn = commands.get(name);
    if (!fn) throw new Error(`unknown command "${name}" (see window.__unkneel.commands())`);
    return fn(...args);
  }

  /**
   * Step 1 of the frame: timing and the shared FrameInfo.
   * @param {number} now performance.now()
   * @param {import('../../../shared/types.js').AppState} state
   * @returns {FrameInfo} the one reused object every update receives
   */
  function beginFrame(now, state) {
    if (startNow < 0) startNow = now;
    frame.dt = lastNow < 0 ? 0 : Math.min(Math.max(now - lastNow, 0) / 1000, MAX_DT);
    lastNow = now;
    frame.now = now;
    // ?time= pins animation time so screenshots are reproducible.
    frame.time = params.time !== null && params.time !== undefined ? params.time : (now - startNow) / 1000;
    frame.frame += 1;
    frame.state = state;
    // The world's time factor (the slow-motion beat, 7.5): real speed until the game says otherwise.
    frame.scale = 1;
    frameStart = typeof performance !== 'undefined' ? performance.now() : now;
    return frame;
  }

  /** Step 13: close the timing sample and refresh the dev overlay. */
  function endFrame() {
    const end = typeof performance !== 'undefined' ? performance.now() : frame.now;
    frameMs += (end - frameStart - frameMs) * 0.1;
    fpsFrames += 1;
    if (frame.now - fpsSince >= 500) {
      fps = (fpsFrames * 1000) / (frame.now - fpsSince);
      fpsFrames = 0;
      fpsSince = frame.now;
    }
    if (overlayEl && frame.now - overlayAt >= OVERLAY_INTERVAL_MS) {
      overlayAt = frame.now;
      const s = stats();
      const last = errors.length > 0 ? errors[errors.length - 1] : null;
      overlayEl.textContent =
        `${frame.state}  ${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms  ${s.drawCalls} calls${s.lensCalls > 0 ? ` +${s.lensCalls} lens` : ''}  ${(s.triangles / 1000).toFixed(0)}k tris  ` +
        `${s.ping} ms ping  ${s.players} players` +
        (last ? `\n${errors.length} error${errors.length === 1 ? '' : 's'}  last: ${last.source}: ${last.message}` : '');
    }
  }

  /** `ready` (CONTRACT 11.2): the app is live and a frame of it has been rendered. */
  function setReady(ready) {
    bl.ready = ready;
  }

  /**
   * Publish window.__unkneel and hook the global error events. Called once the
   * ctx object exists.
   * @param {any} context ctx
   */
  function install(context) {
    ctx = context;
    bl.app = ctx.app;
    bl.ctx = ctx;
    Object.assign(bl, {
      state: () => ctx.app.getState(),
      stats,
      teleport(x, y, z, yawDeg = 0, pitchDeg = 0) {
        ctx.game?.teleport?.(Number(x) || 0, Number(y) || 0, Number(z) || 0, (Number(yawDeg) || 0) * DEG2RAD, (Number(pitchDeg) || 0) * DEG2RAD);
      },
      setQuality(preset) {
        ctx.engine?.setQuality?.(preset);
      },
      exec,
      commands: () => [...commands.keys()].sort(),
    });
    if (!win) return;
    // The global error hooks stay in every build (APP_ERROR reaches the shell's error toast);
    // only the __unkneel surface and the dev overlay are dev-build-or-loopback only.
    const publishBl = shouldPublishBl(win);
    if (publishBl) win.__unkneel = bl;
    win.addEventListener?.('error', (e) => reportError('window', e.error || new Error(e.message || 'script error')));
    win.addEventListener?.('unhandledrejection', (e) => reportError('promise', e.reason instanceof Error ? e.reason : new Error(String(e.reason))));
    if (publishBl && params.debug && ctx.dom?.dev && ctx.dom.dev.ownerDocument) {
      overlayEl = ctx.dom.dev.ownerDocument.createElement('pre');
      overlayEl.className = 'dev-overlay';
      // Inline: core owns no style sheet and this is the only thing it draws.
      overlayEl.style.cssText =
        'position:absolute;left:8px;bottom:8px;margin:0;padding:6px 8px;background:rgba(6,8,10,0.6);color:#e6e8ea;' +
        'font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;max-width:70vw;';
      ctx.dom.dev.appendChild(overlayEl);
    }
  }

  return { errors, reportError, stats, registerCommand, log, exec, beginFrame, endFrame, setReady, install, frame, bl };
}
