// Flyovers: a screen's still that comes alive. The still shows first (the screen's own
// background). Once the screen has held it a moment, a seamless video loop loads and, when it can
// play through, fades in over it: a drone flyover of a map, one lap of the menu flight rendered in
// the engine (tools/flyover). The menu flies a different map each visit; the lobby flies the
// room's map. While a flyover covers the still, the layer carries `is-on` and the screen's CSS
// stops drawing the still under it.
//
// Players who asked for less motion or less data keep the still, as do a refused autoplay and a
// broken file (neither is retried). A tab that is hidden pauses the flyover (and starts none); a
// hidden screen holds no video at all, so nothing decodes during a match.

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
 * @param {{env?: object, doc?: Document, delayMs?: number}} [opts]
 * @returns {{set(src: string|null): void, setActive(on: boolean): void, dispose(): void}}
 */
export function createLivingPlate(host, opts = {}) {
  const doc = opts.doc || globalThis.document;
  const allowed = loopAllowed(opts.env !== undefined ? opts.env : readLoopEnv());
  const delay = opts.delayMs ?? LOOP_DELAY_MS;
  /** Loops that failed or were refused: never tried again this session. */
  const dead = new Set();
  let src = null;
  let active = false;
  let refused = false;
  let disposed = false;
  let video = null;
  /** Marks the current video's play() as granted (and reveals it if it can play through). */
  let granted = null;
  let timer = 0;

  const showing = () => active && !disposed && !doc.hidden;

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
    granted = () => {
      playing = true;
      reveal();
    };
    play(v, granted);
  }

  /**
   * play(), and `then` once it is granted. A refusal (a power saver, a strict policy) keeps the
   * still for good; a play() that pause() cut short (a map change, leaving, a hidden tab while it
   * loaded) is an AbortError, not a refusal.
   */
  function play(v, then) {
    const p = v.play();
    if (!p || typeof p.then !== 'function') return then();
    p.then(then, (err) => {
      if (err && err.name === 'AbortError') return;
      refused = true;
      if (video === v) drop();
    });
  }

  function schedule() {
    if (!allowed || !showing() || !src || video || timer || refused || dead.has(src)) return;
    timer = setTimeout(start, delay);
  }

  // A hidden tab pauses the flyover where it is (and holds back one not started); back in view it
  // plays on, without a reload or a second fade.
  function onVisibility() {
    if (doc.hidden) {
      cancel();
      try {
        video?.pause();
      } catch {
        /* nothing playing */
      }
    } else if (video && showing()) {
      play(video, granted);
    } else {
      schedule();
    }
  }
  doc.addEventListener?.('visibilitychange', onVisibility);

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
    dispose() {
      disposed = true;
      doc.removeEventListener?.('visibilitychange', onVisibility);
      drop();
    },
  };
}
