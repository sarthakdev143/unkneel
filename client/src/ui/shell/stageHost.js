// The loadout panel's own 3D stage (previewStage.js), as the panel keeps it (CONTRACT 9.12):
// - made lazily, once the panel shows something (the three.js module loads on first use), and
//   never after the panel closed while that module was still loading;
// - made with the caps of the quality in use (model.stageQuality), and remade when they change;
// - kept on screen while the page fades out, then freed outside a match; over a match kept between
//   opens (its programs and environment stay ready) and freed when the match ends (release);
// - dropped at once when its WebGL context is lost, and made again on the next show.
// No three.js and no DOM of its own here: the stage module is passed in, so this runs under Node.

import { stageQuality } from './model.js';

/** A little longer than the page's fade (index.js LEAVE_MS = --bl-dur-base): the weapon fades with it. */
const LINGER_MS = 220;

/**
 * @param {{host: any, load: () => Promise<{createPreviewStage: (host: any, opts: any) => any}>,
 *   quality: () => any, inMatch: () => boolean, dpr?: () => number, onEmpty?: (empty: boolean) => void,
 *   report?: (err: any) => void, timers?: {set: (fn: () => void, ms: number) => any, clear: (handle: any) => void}}} opts
 */
export function createStageHost(opts) {
  const timers = opts.timers || { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle) };
  const dpr = opts.dpr || (() => globalThis.devicePixelRatio || 1);
  const report = (err) => opts.report?.(err);
  let stage = null;
  let stageKey = '';
  let loading = false;
  let shown = false;
  /** The context was lost while the panel was open: nothing is made again until the next show. */
  let lost = false;
  /** What the panel wants on the stage. */
  let object = null;
  let leaveTimer = null;

  function settings() {
    const q = stageQuality(opts.quality(), dpr(), !!opts.inMatch());
    return { q, key: `${q.pixelRatio}|${q.antialias}|${q.env}|${q.envSize}` };
  }

  function drop() {
    if (!stage) return;
    const old = stage;
    stage = null;
    stageKey = '';
    try {
      old.dispose();
    } catch (err) {
      report(err);
    }
  }

  function make() {
    if (stage || loading || lost || !object) return;
    loading = true;
    opts.load().then(
      (mod) => {
        loading = false;
        // Closed while the module loaded: nothing is made (it would hold a WebGL context for nothing).
        if (!shown || stage || lost) return;
        const { q, key } = settings();
        let made = null;
        try {
          made = mod.createPreviewStage(opts.host, {
            ...q,
            onLost: () => {
              if (stage !== made) return;
              drop();
              if (shown) lost = true;
            },
          });
        } catch (err) {
          opts.onEmpty?.(true);
          report(err);
          return;
        }
        stage = made;
        stageKey = key;
        stage.set(object);
      },
      (err) => {
        loading = false;
        opts.onEmpty?.(true);
        report(err);
      },
    );
  }

  return {
    /** The panel opens. */
    show() {
      shown = true;
      lost = false;
      if (leaveTimer !== null) {
        timers.clear(leaveTimer);
        leaveTimer = null;
      }
      if (stage && stageKey !== settings().key) drop();
    },
    /** What to show (null: nothing). */
    set(next) {
      object = next || null;
      if (!shown) return;
      if (stage) stage.set(object);
      else make();
    },
    /** @param {number} dt seconds @param {number} spin rad/s */
    render(dt, spin) {
      if (shown && stage) stage.render(dt, spin);
    },
    /** The panel closes: the weapon stays for the fade, then the stage goes (or, over a match, empties). */
    hide() {
      shown = false;
      if (leaveTimer !== null) timers.clear(leaveTimer);
      leaveTimer = timers.set(() => {
        leaveTimer = null;
        if (shown) return;
        object = null;
        if (opts.inMatch()) stage?.set(null);
        else drop();
      }, LINGER_MS);
    },
    /** The match is over: a stage kept for it is not needed until the panel opens again. */
    release() {
      if (shown) return;
      if (leaveTimer !== null) {
        timers.clear(leaveTimer);
        leaveTimer = null;
      }
      drop();
    },
    dispose() {
      shown = false;
      if (leaveTimer !== null) timers.clear(leaveTimer);
      leaveTimer = null;
      drop();
    },
  };
}
