// The frame Settings and Controls v3 share (CONTRACT 9.12, gentle.css): the Pause's language. A
// light veil over the scene, one short text column (kicker, title, a hairline, the level's lines),
// "[Esc] Back" at the foot. One level shows at a time; each line is one focus stop, so the arrows,
// the d-pad and Tab all walk the same lines (the pages handle their own arrows: no line sits in a
// keys.js data-nav group). Pad A clicks the focused line (core/input), so every line is a button.

import './gentle.css';
import { GAME_NAME } from '../../../../shared/constants.js';
import { h, setText, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createKeyArt } from './keyart.js';
import { createLivingPlate, flyoverFor, loopAllowed, readLoopEnv, MENU_FLYOVER_KEY } from './livingPlate.js';
import { groundMap } from './settingsModel.js';

/** How long the page shows the map's still before its flyover starts loading (the file is cached by then). */
const GROUND_LOOP_DELAY_MS = 250;

/**
 * What the page stands on outside a match: the map the screen under it was showing, its still and
 * its flyover (the screen's own loop pauses under the page: livingPlate COVERING_PANELS), so the
 * scene stays clearly visible to the right of the column whatever the screen's own shade is. In a
 * match it shows nothing: the match is the ground (gentle.css hides it under data-ground="match").
 */
function createGround() {
  const art = createKeyArt();
  const fly = h('div.sh-flyover');
  const living = createLivingPlate(fly, { delayMs: GROUND_LOOP_DELAY_MS });
  const el = h('div.sh-gentle__ground.sh-block', { 'aria-hidden': 'true' }, [art.el, fly]);
  let still = 0;
  return {
    el,
    /** @param {any} ctx */
    show(ctx) {
      let stored = null;
      try {
        stored = globalThis.localStorage?.getItem(MENU_FLYOVER_KEY) ?? null;
      } catch {
        stored = null;
      }
      const state = ctx.app?.getState?.() || 'menu';
      const map = groundMap({ state, roomMap: ctx.game?.getRoom?.()?.settings?.mapId || null, stored });
      const loop = flyoverFor(map);
      living.set(loop);
      living.setActive(!!map);
      // The flyover fades in from the dark ground. The map's key art stands in only where no loop
      // will play (no file, less motion or data asked for, or it has not come after a moment): a
      // still crossfading under the drone shot would show two pictures at once.
      clearTimeout(still);
      art.set(null);
      if (!map) return;
      if (!loop || !loopAllowed(readLoopEnv())) art.set(map);
      else
        still = setTimeout(() => {
          if (!fly.classList.contains('is-on')) art.set(map);
        }, 2500);
    },
    hide() {
      clearTimeout(still);
      living.setActive(false);
    },
    dispose() {
      clearTimeout(still);
      living.dispose();
    },
  };
}

// One paint per frame for the window's track (outside a browser: a timer).
const nextFrame = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));
const dropFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

/** A line the arrows walk: the page marks each one. */
export const LINE = 'data-line';

/**
 * @param {{name: string, label: string, onBack: () => void}} opts
 */
export function createGentlePage(opts) {
  const kicker = h('div.sh-gentle__kicker');
  const title = h('h2.sh-gentle__title');
  const head = h('header.sh-gentle__head', null, [kicker, title]);
  const body = h('div.sh-gentle__body');
  const column = h('section.sh-gentle.sh-block', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label, tabindex: -1 }, [head, body]);
  const foot = h('button.sh-gentle__foot.sh-block', { type: 'button', data: { sound: 'back' }, onclick: () => opts.onBack() }, [
    h('b', { text: '[Esc]' }),
    h('i.sh-gentle__chev', { 'aria-hidden': 'true' }),
    h('span', { text: 'Back' }),
  ]);
  const xp = h('div.sh-gentle__xp', { hidden: true, 'aria-hidden': 'true' });
  const hud = h('div.sh-gentle__hud', { hidden: true, 'aria-hidden': 'true' });
  const veil = h('div.sh-gentle__veil.sh-block', { 'aria-hidden': 'true' });
  const ground = createGround();
  const el = h(`div.sh-modal.sh-modal--gentle.sh-modal--${opts.name}`, null, [ground.el, veil, hud, xp, column, foot]);
  let headKey = '';
  return {
    el,
    ground,
    column,
    body,
    xp,
    hud,
    foot,
    /** The kicker over the title: the game's name, "Match in progress", or the page above. */
    setHead(kick, text) {
      const key = `${kick}|${text}`;
      if (key === headKey) return;
      const first = headKey === '';
      headKey = key;
      setText(kicker, kick);
      setText(title, text);
      column.setAttribute('aria-label', text);
      if (!first) {
        head.classList.remove('is-new');
        void head.offsetWidth;
        head.classList.add('is-new');
      }
    },
    /** Shows one level's content, fading it in. */
    setLevel(node) {
      node.classList.add('sh-gentle__level');
      body.replaceChildren(node);
    },
    /** The kicker of a page's first level. @param {boolean} inMatch */
    homeKicker: (inMatch) => (inMatch ? 'Match in progress' : GAME_NAME),
  };
}

/** A line of the first level's menu (a category, Customise keys): a tracked capitals button. */
export function menuItem(label, onClick, cls = '') {
  return h(`button.sh-gentle__item${cls ? `.${cls}` : ''}`, { type: 'button', [LINE]: '', onclick: onClick }, [h('span', { text: label })]);
}

/** The lines the arrows walk inside `root`, in order: shown ones only. */
export function linesOf(root) {
  const out = [];
  for (const el of root.querySelectorAll(`[${LINE}]`)) {
    if (el.hidden || el.closest('[hidden]')) continue;
    out.push(el);
  }
  return out;
}

/**
 * Up / Down from `from` to the next shown line (stopping at the ends). Returns the line now focused.
 * @param {HTMLElement} root @param {Element|null} from @param {1|-1} dir
 */
export function stepLine(root, from, dir) {
  const lines = linesOf(root);
  if (lines.length === 0) return null;
  const at = from ? lines.indexOf(/** @type {HTMLElement} */ (from.closest(`[${LINE}]`))) : -1;
  const next = at < 0 ? lines[dir > 0 ? 0 : lines.length - 1] : lines[Math.min(lines.length - 1, Math.max(0, at + dir))];
  if (next && next !== from) {
    focusEl(next);
    requestSound(next, 'hover');
  }
  return next;
}

/**
 * The window the rows stand in: about six rows, scrolling, with a hairline track and fades at an edge
 * only while a row is cut there. It keeps the focused line in view (focus is moved without scrolling).
 */
export function createWindow() {
  const list = h('div.sh-gentle__list');
  const win = h('div.sh-gentle__win', null, [list]);
  const thumb = h('i');
  const track = h('div.sh-gentle__track.is-hidden', { 'aria-hidden': 'true' }, [thumb]);
  const el = h('div.sh-gentle__wrap', null, [win, track]);
  let frame = 0;

  function paint() {
    frame = 0;
    const full = win.scrollHeight;
    const view = win.clientHeight;
    const top = win.scrollTop;
    const clipped = full - view > 2;
    track.classList.toggle('is-hidden', !clipped);
    win.classList.toggle('is-clip-t', clipped && top > 2);
    win.classList.toggle('is-clip-b', clipped && top + view < full - 2);
    if (clipped) {
      const scale = view / full;
      thumb.style.transform = `translate3d(0, ${((top / full) * view).toFixed(1)}px, 0) scaleY(${scale.toFixed(4)})`;
    }
  }
  const schedule = () => {
    if (!frame) frame = nextFrame(paint);
  };
  win.addEventListener('scroll', schedule, { passive: true });
  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(schedule);
    ro.observe(win);
    ro.observe(list);
  }
  // A focused line is kept clear of the faded edges.
  win.addEventListener('focusin', (e) => {
    const line = e.target instanceof Element ? e.target.closest(`[${LINE}]`) : null;
    if (line) reveal(/** @type {HTMLElement} */ (line));
  });

  /** Scrolls so `line` (and the line under it, its explanation) stands inside the window. */
  function reveal(line) {
    if (!win.contains(line)) return;
    const view = win.clientHeight;
    if (!(view > 0) || win.scrollHeight <= view + 2) return;
    const top = line.offsetTop;
    const bottom = top + line.offsetHeight;
    const pad = Math.min(48, view / 5);
    let want = win.scrollTop;
    if (top - pad < want) want = top - pad;
    else if (bottom + pad > want + view) want = bottom + pad - view;
    want = Math.max(0, Math.min(win.scrollHeight - view, want));
    if (Math.abs(want - win.scrollTop) > 1) win.scrollTop = want;
    schedule();
  }

  return {
    el,
    list,
    win,
    sync: schedule,
    reveal,
    /** Back to the top (a new level). */
    reset() {
      win.scrollTop = 0;
      schedule();
    },
    dispose() {
      ro?.disconnect();
      if (frame) dropFrame(frame);
    },
  };
}

/**
 * The selected line (`is-on`: its explanation line, a Controls row's open slots) follows the focus,
 * at once for keys and the pad. Under a pointer it changes only once the press is over (after its
 * click): a row that grew or shrank between mousedown and mouseup would move what was pressed, and
 * the browser would drop the click.
 * @param {HTMLElement} root the lines' container
 * @param {(now: HTMLElement|null, before: HTMLElement|null) => void} [onChange] after the classes moved
 */
export function createSelection(root, onChange = () => {}) {
  let current = null;
  let shown = null;
  let pressing = false;
  const show = () => {
    if (shown === current) return;
    const before = shown;
    before?.classList.remove('is-on');
    shown = current;
    shown?.classList.add('is-on');
    onChange(shown, before);
  };
  const onDown = () => {
    pressing = true;
  };
  const onUp = () => {
    if (!pressing) return;
    pressing = false;
    setTimeout(show, 0);
  };
  root.addEventListener('pointerdown', onDown, true);
  const win = typeof window !== 'undefined' ? window : null;
  win?.addEventListener('pointerup', onUp, true);
  win?.addEventListener('pointercancel', onUp, true);
  root.addEventListener('focusin', (e) => {
    const line = e.target instanceof Element ? e.target.closest(`[${LINE}]`) : null;
    if (!line || !root.contains(line)) return;
    current = line;
    if (!pressing) show();
  });
  root.addEventListener('focusout', (e) => {
    const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
    if (to && root.contains(to)) return;
    current = null;
    if (!pressing) show();
  });
  return {
    dispose() {
      win?.removeEventListener('pointerup', onUp, true);
      win?.removeEventListener('pointercancel', onUp, true);
    },
  };
}

/**
 * A level that scrolls itself on a short screen keeps the focused line in view (focus is moved
 * without scrolling, and scrollIntoView could move the page layers too).
 * @param {HTMLElement} box a .sh-gentle__level--scroll
 */
export function keepInView(box) {
  box.addEventListener('focusin', (e) => {
    const line = e.target instanceof Element ? e.target : null;
    if (!line || !(box.clientHeight > 0) || box.scrollHeight <= box.clientHeight + 2) return;
    let top = 0;
    for (let n = line; n && n !== box; n = n.offsetParent) top += n.offsetTop;
    const bottom = top + line.offsetHeight;
    if (top < box.scrollTop) box.scrollTop = Math.max(0, top - 8);
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
  });
}

/** True for a key event from a pad or a script (core/input's dispatchMenuKey), not a real key. */
export const synthetic = (e) => e.isTrusted === false;

// The pads connected now, followed from the moment the shell loads (a page is built the first time it
// opens, often after the pad was plugged in).
const pads = new Set();
const padWatchers = new Set();
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('gamepadconnected', (e) => {
    pads.add(e?.gamepad?.index ?? 0);
    for (const fn of padWatchers) fn();
  });
  window.addEventListener('gamepaddisconnected', (e) => {
    pads.delete(e?.gamepad?.index ?? 0);
    for (const fn of padWatchers) fn();
  });
}

/** A gamepad is present: one connected, or one driving the menus (core/input). @param {any} ctx */
export function padPresent(ctx) {
  if (pads.size > 0) return true;
  if (ctx?.input?.getDevice?.() === 'gamepad') return true;
  try {
    return Array.from(globalThis.navigator?.getGamepads?.() || []).some((p) => p && p.connected !== false);
  } catch {
    return false;
  }
}

/** Calls `fn` when a pad comes or goes; returns the unsubscribe. */
export function watchPads(fn) {
  padWatchers.add(fn);
  return () => padWatchers.delete(fn);
}
