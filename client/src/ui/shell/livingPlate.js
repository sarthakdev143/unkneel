// Living plates: a key-art still that comes alive. The still shows first (the screen's own
// background). Once the screen has held it a moment, its seamless video loop (rendered by
// tools/living-plates: the people stay still, the smoke, embers, rain and light move) loads and
// fades in over it, inside the same element, so it keeps the still's framing and drift.
//
// Players who asked for less motion or less data keep the still, as do a refused autoplay and a
// broken file (neither is retried). A hidden screen or tab holds no video at all, so nothing
// decodes during a match.

const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** The loop of each plate that has one (paths under client/public). */
export const PLATE_LOOPS = Object.freeze({
  'art/menu.webp': 'art/loops/menu.mp4',
  'art/lobby.webp': 'art/loops/lobby.mp4',
  'art/victory.webp': 'art/loops/victory.mp4',
  'art/defeat.webp': 'art/loops/defeat.mp4',
});

/** How long a screen shows its still before its loop starts loading, in ms. */
export const LOOP_DELAY_MS = 1200;

/** Budget per loop file (tests/uishell-living-plate). */
export const LOOP_MAX_BYTES = 3.5 * 1024 * 1024;

/** How long a dropped loop takes to fade before its element goes (matches .sh-living). */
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
  let timer = 0;

  const showing = () => active && !disposed && !doc.hidden;

  function cancel() {
    if (timer) clearTimeout(timer);
    timer = 0;
  }

  /** Fades the current video out, then frees its decoder and removes it. */
  function drop() {
    cancel();
    const v = video;
    if (!v) return;
    video = null;
    v.classList.remove('is-on');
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
    v.addEventListener('playing', () => {
      if (video === v) v.classList.add('is-on');
    });
    v.addEventListener('error', () => {
      dead.add(mine);
      if (video === v) drop();
    });
    v.src = BASE + mine;
    host.append(v);
    video = v;
    const p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Autoplay refused (a power saver, a strict policy): the still stays, for good.
        refused = true;
        if (video === v) drop();
      });
    }
  }

  function schedule() {
    if (!allowed || !showing() || !src || video || timer || refused || dead.has(src)) return;
    timer = setTimeout(start, delay);
  }

  function onVisibility() {
    if (doc.hidden) drop();
    else schedule();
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
