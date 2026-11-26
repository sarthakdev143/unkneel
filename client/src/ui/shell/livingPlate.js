// Flyovers: a screen's still that comes alive. The still shows first (the screen's own
// background). Once the screen has held it a moment, a seamless video loop loads and, when it can
// play through, fades in over it: a drone flyover of a map, one lap of the menu flight rendered in
// the engine (tools/flyover). The menu flies a different map each visit; the lobby flies the
// room's map. While a flyover covers the still, the layer carries `is-on` and the screen's CSS
// stops drawing the still under it.
//
// Players who asked for less motion or less data keep the still (turning reduced motion on drops a
// playing flyover), as do a refused autoplay and a broken file (neither is retried; a broken file
// only for itself). A hidden tab or a full-screen panel over the screen pauses the flyover (and
// starts none); a hidden screen holds no video at all, so nothing decodes during a match.

const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

// Sandhaven and Test Range keep their stills: their menu flights still lift over props and graze
// walls, so they get a flyover once their shots are clean.
/** The flyover loop of each map that has one (paths under client/public; tools/flyover renders them). */
export const FLYOVERS = Object.freeze({
  drydock: 'art/flyover/drydock.mp4',
  railyard: 'art/flyover/railyard.mp4',
});

/** The maps the menu flies over, one per visit in turn: every map with a flyover. */
export const MENU_FLYOVER_MAPS = Object.freeze(Object.keys(FLYOVERS));

/** Where the menu remembers the flyover it showed last (the next visit shows the next map). */
export const MENU_FLYOVER_KEY = 'unkneel.menuFlyover';

/** How long a screen shows its still before its loop starts loading, in ms. */
export const LOOP_DELAY_MS = 1200;

/** Home holds its flyover while a world is built behind it, at most this long after it shows, in ms. */
export const FLYOVER_HOLD_MAX_MS = 10000;

/**
 * Whether a screen's flyover waits (polish 5): the app is building a world behind it (Home's backdrop,
 * 7.1), whose slices with a video's decoder start and first frame on top made Home's longest frames.
 * @param {boolean|undefined} building `ctx.app.isLoadingWorld()` @param {number} sinceShowMs
 */
export function heldByWorld(building, sinceShowMs) {
  return !!building && sinceShowMs < FLYOVER_HOLD_MAX_MS;
}

/** Budget per flyover file (tests/uishell-living-plate, tests/build-size). */
export const FLYOVER_MAX_BYTES = 8 * 1024 * 1024;

/** @param {string|null|undefined} mapId @returns {string|null} that map's flyover, if it has one */
export function flyoverFor(mapId) {
  return typeof mapId === 'string' && Object.hasOwn(FLYOVERS, mapId) ? FLYOVERS[mapId] : null;
}

/**
 * The menu's flyover for this visit: the map after the one shown last time (the first on a first
 * visit, or when storage is blocked or holds something else).
 * @param {{getItem(k: string): string|null, setItem(k: string, v: string): void}|null} [storage]
 * @returns {string} a FLYOVERS path
 */
export function menuFlyover(storage = pageStorage()) {
  const n = MENU_FLYOVER_MAPS.length;
  let last = -1;
  try {
    const raw = storage?.getItem(MENU_FLYOVER_KEY);
    last = raw === null || raw === undefined || raw === '' ? -1 : Number(raw);
  } catch {
    last = -1;
  }
  const next = Number.isInteger(last) && last >= 0 ? (last + 1) % n : 0;
  try {
    storage?.setItem(MENU_FLYOVER_KEY, String(next));
  } catch {
    /* blocked storage: the first map every visit */
  }
  return FLYOVERS[MENU_FLYOVER_MAPS[next]];
}

function pageStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * The panels that cover the whole screen on a plate of their own outside a match (frame.js
 * `page: true`: Settings, Controls, Profile; Loadout's ground): the flyover under them pauses.
 */
export const COVERING_PANELS = Object.freeze(['settings', 'controls', 'profile', 'loadout']);

/** @param {string|null|undefined} panel the shell's top panel @returns {boolean} it hides the flyover */
export function coversFlyover(panel) {
  return typeof panel === 'string' && COVERING_PANELS.includes(panel);
}

/** How long a dropped loop takes to fade before its element goes (matches .sh-living and the CSS that rests the still). */
const FADE_MS = 900;

/**
 * Whether a loop may play, from the player's motion and data preferences.
 * @param {{reducedMotion?: boolean, saveData?: boolean, effectiveType?: string}|null} env
 */
export function loopAllowed(env) {
  if (!env || env.reducedMotion || env.saveData) return false;
  return !/2g$/.test(env.effectiveType || '');
}

/** The browser's motion and data preferences, for loopAllowed. */
export function readLoopEnv(win = globalThis) {
  let reducedMotion = false;
  try {
    reducedMotion = !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch {
    reducedMotion = false;
  }
  const conn = win.navigator?.connection;
  return { reducedMotion, saveData: !!conn?.saveData, effectiveType: conn?.effectiveType || '' };
}

/**
 * @param {HTMLElement} host the plate element; the video fills it (.sh-living)
 * @param {{env?: object, win?: object, doc?: Document, delayMs?: number}} [opts] env: fixed
 *   preferences (tests); otherwise they are read from `win` and reduced motion is followed live
 * @returns {{set(src: string|null): void, setActive(on: boolean): void, hold(): void, setCovered(on: boolean): void, setHeld(on: boolean): void, dispose(): void}}
 */
export function createLivingPlate(host, opts = {}) {
  const doc = opts.doc || globalThis.document;
  const win = opts.win || globalThis;
  const envNow = () => (opts.env !== undefined ? opts.env : readLoopEnv(win));
  let allowed = loopAllowed(envNow());
  let motion = null;
  if (opts.env === undefined) {
    try {
      motion = win.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
    } catch {
      motion = null;
    }
  }
  const delay = opts.delayMs ?? LOOP_DELAY_MS;
  /** Loops that failed or were refused: never tried again this session. */
  const dead = new Set();
  let src = null;
  let active = false;
  let refused = false;
  let disposed = false;
  let covered = false;
  let held = false;
  let video = null;
  /** The current video's file (for `dead`). */
  let videoSrc = null;
  /** Marks the current video's play() as granted (and reveals it if it can play through). */
  let granted = null;
  let timer = 0;

  const showing = () => active && !disposed && !covered && !doc.hidden;

  function cancel() {
    if (timer) clearTimeout(timer);
    timer = 0;
  }

  /** Fades the current video out (the still comes back under it), then frees its decoder and removes it. */
  function drop() {
    cancel();
    const v = video;
    if (!v) return;
    video = null;
    videoSrc = null;
    granted = null;
    v.classList.remove('is-on');
    host.classList.remove('is-on');
    try {
      v.pause();
    } catch {
      /* already gone */
    }
    setTimeout(() => {
      v.removeAttribute('src');
      try {
        v.load();
      } catch {
        /* nothing to release */
      }
      v.remove();
    }, FADE_MS);
  }

  function start() {
    timer = 0;
    if (!showing() || !src || video || refused || dead.has(src)) return;
    const v = doc.createElement('video');
    const mine = src;
    // No media playback here (an old engine, a test DOM): the still is the plate.
    if (typeof v.play !== 'function') {
      refused = true;
      return;
    }
    v.className = 'sh-living';
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    for (const a of ['muted', 'loop', 'playsinline', 'disablepictureinpicture']) v.setAttribute(a, '');
    v.setAttribute('preload', 'auto');
    v.setAttribute('aria-hidden', 'true');
    // It fades in once it can play through (no stall on screen) and its play() was granted.
    let through = false;
    let playing = false;
    const reveal = () => {
      if (video !== v || !through || !playing) return;
      v.classList.add('is-on');
      host.classList.add('is-on');
    };
    v.addEventListener('canplaythrough', () => {
      through = true;
      reveal();
    });
    v.addEventListener('error', () => {
      dead.add(mine);
      if (video === v) drop();
    });
    v.src = BASE + mine;
    host.append(v);
    video = v;
    videoSrc = mine;
    granted = () => {
      playing = true;
      reveal();
    };
    play(v, mine, granted);
  }

  /**
   * play() of `file`, and `then` once it is granted. Only NotAllowedError is a refusal (a power
   * saver, a strict policy): it keeps the still for good, on every map. A file that cannot play
   * (NotSupportedError: a 404, a codec) is dead on its own. A play() that pause() cut short (a map
   * change, leaving, a hidden tab while it loaded) is an AbortError: nothing.
   */
  function play(v, file, then) {
    const p = v.play();
    if (!p || typeof p.then !== 'function') return then();
    p.then(then, (err) => {
      const name = err && err.name;
      if (name === 'AbortError') return;
      if (name === 'NotAllowedError') refused = true;
      else dead.add(file);
      if (video === v) drop();
    });
  }

  function schedule() {
    if (!allowed || !showing() || held || !src || video || timer || refused || dead.has(src)) return;
    timer = setTimeout(start, delay);
  }

  // A hidden tab or a full-screen panel pauses the flyover where it is (and holds back one not
  // started); shown again it plays on, without a reload or a second fade.
  function resume() {
    if (!showing()) {
      cancel();
      try {
        video?.pause();
      } catch {
        /* nothing playing */
      }
    } else if (video) {
      play(video, videoSrc, granted);
    } else {
      schedule();
    }
  }
  const onVisibility = () => resume();
  doc.addEventListener?.('visibilitychange', onVisibility);
  // Reduced motion turned on while a screen shows: back to the still at once; off again: it returns.
  function onMotion() {
    allowed = loopAllowed(envNow());
    if (allowed) resume();
    else drop();
  }
  motion?.addEventListener?.('change', onMotion);

  return {
    set(next) {
      const want = next || null;
      if (want === src) return;
      src = want;
      drop();
      schedule();
    },
    setActive(on) {
      active = !!on;
      if (active) schedule();
      else drop();
    },
    /** The screen is leaving under another's fade: what plays plays on, nothing new starts (start() asks showing()); setActive(false) frees it. */
    hold() {
      active = false;
    },
    /** A full-screen panel (coversFlyover) is over the screen: pause the flyover under it. */
    setCovered(on) {
      if (covered === !!on) return;
      covered = !!on;
      resume();
    },
    /** A world is being built behind the screen (heldByWorld): no flyover starts; one playing plays on. */
    setHeld(on) {
      if (held === !!on) return;
      held = !!on;
      if (held) cancel();
      else schedule();
    },
    dispose() {
      disposed = true;
      doc.removeEventListener?.('visibilitychange', onVisibility);
      motion?.removeEventListener?.('change', onMotion);
      drop();
    },
  };
}
