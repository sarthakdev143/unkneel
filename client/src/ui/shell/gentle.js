// The frame Settings and Controls v3 share (CONTRACT 9.12, gentle.css): the Pause's language. A
// light veil over the scene, one short text column (kicker, title, a hairline, the level's lines, and
// under them the tip: the selected line's one explanation, in a place of its own so no row ever grows
// or moves when another is selected), "[Esc] Back" at the foot. One level shows at a time; each line
// is one focus stop, so the arrows, the d-pad and Tab all walk the same lines (the pages handle their own arrows: no line sits in a
// keys.js data-nav group). Pad A clicks the focused line (core/input), so every line is a button.

import './gentle.css';
import { GAME_NAME } from '../../../../shared/constants.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createKeyArt } from './keyart.js';
import { createLivingPlate, flyoverFor, loopAllowed, readLoopEnv, heldByWorld, MENU_FLYOVER_KEY } from './livingPlate.js';
import { groundMap } from './settingsModel.js';

/** How long the page shows the map's still before its flyover starts loading (the file is cached by then). */
const GROUND_LOOP_DELAY_MS = 250;

/** The widest frame the page holds of the screen's flyover (it is drawn once, as the page opens). */
const HOLD_MAX_W = 960;

/**
 * What the page stands on outside a match: the map the screen under it was showing, its still and
 * its flyover (the screen's own loop pauses under the page: livingPlate COVERING_PANELS), so the
 * scene stays clearly visible to the right of the column whatever the screen's own shade is. In a
 * match it shows nothing: the match is the ground (gentle.css hides it under data-ground="match").
 * Until its own flyover plays, it holds the frame the screen's flyover was showing as the page
 * opened, so opening the page never cuts to black (the flyover then fades in over that frame).
 */
function createGround() {
  const art = createKeyArt();
  const hold = h('canvas.sh-gentle__hold', { 'aria-hidden': 'true', hidden: true });
  const fly = h('div.sh-flyover');
  const living = createLivingPlate(fly, { delayMs: GROUND_LOOP_DELAY_MS });
  const el = h('div.sh-gentle__ground.sh-block', { 'aria-hidden': 'true' }, [art.el, hold, fly]);
  let still = 0;
  // Opened while a world is built behind Home (as Home's own flyover is, polish 5): its loop waits,
  // looked at again a few times a second while the page shows (Controls has no per-frame update).
  let pageCtx = null;
  let shownAt = 0;
  let holdTimer = 0;
  const holdNow = () => living.setHeld(heldByWorld(pageCtx?.app?.isBuildingWorld?.(), performance.now() - shownAt));
  /** Draws the screen's playing flyover into the hold; false when there is none to draw. */
  function holdFrame() {
    hold.hidden = true;
    const v = typeof document.querySelector === 'function' ? document.querySelector('.sh-screens .sh-flyover.is-on > video.is-on') : null;
    if (!v || !(v.videoWidth > 0) || !(v.videoHeight > 0) || typeof hold.getContext !== 'function') return false;
    try {
      const w = Math.min(v.videoWidth, HOLD_MAX_W);
      const hh = Math.round((w * v.videoHeight) / v.videoWidth);
      if (hold.width !== w) hold.width = w;
      if (hold.height !== hh) hold.height = hh;
      hold.getContext('2d')?.drawImage(v, 0, 0, w, hh);
      hold.hidden = false;
      return true;
    } catch {
      return false;
    }
  }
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
      pageCtx = ctx;
      shownAt = performance.now();
      holdNow();
      clearInterval(holdTimer);
      holdTimer = setInterval(holdNow, 250);
      living.setActive(!!map);
      // The flyover fades in over the frame the screen's own flyover was showing as the page opened
      // (the hold), so opening the page never cuts to black while its file starts; the hold goes once
      // the flyover covers it. With nothing held, the flyover fades in from the dark ground, and the
      // map's key art stands in only where no loop will play (no file, less motion or data asked for,
      // or it has not come after a moment).
      clearTimeout(still);
      art.set(null);
      if (!map) {
        hold.hidden = true;
        return;
      }
      const held = holdFrame();
      if (!loop || !loopAllowed(readLoopEnv())) art.set(map);
      else if (!held)
        still = setTimeout(() => {
          if (!fly.classList.contains('is-on')) art.set(map);
        }, 2500);
    },
    hide() {
      clearTimeout(still);
      clearInterval(holdTimer);
      living.setActive(false);
    },
    dispose() {
      clearTimeout(still);
      clearInterval(holdTimer);
      living.dispose();
    },
  };
}

// One paint per frame for the window's track, one value per frame for a dragged slider (outside a
// browser: a timer).
export const nextFrame = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));
export const dropFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

/**
 * Runs `steps` one at a time in idle time (requestIdleCallback; elsewhere a short timer), so work
 * that would otherwise land on a click (building a category's rows) never makes a long frame.
 * Returns the cancel.
 * @param {Array<() => void>} steps
 */
export function inIdle(steps) {
  const queue = steps.slice();
  let id = 0;
  let timer = true;
  const idle = typeof requestIdleCallback === 'function';
  const run = () => {
    id = 0;
    const step = queue.shift();
    if (!step) return;
    try {
      step();
    } finally {
      if (queue.length) id = idle ? requestIdleCallback(run, { timeout: 1000 }) : setTimeout(run, 30);
    }
  };
  id = idle ? requestIdleCallback(run, { timeout: 1000 }) : setTimeout(run, 30);
  return () => {
    if (!timer) return;
    timer = false;
    queue.length = 0;
    if (id) {
      if (idle) cancelIdleCallback(id);
      else clearTimeout(id);
    }
  };
}

/**
 * Plays the level's fade-in on `el` again without a forced layout: it swaps between two classes whose
 * animations are the same keyframes under two names (a new name restarts the animation; reading
 * offsetWidth to restart it made the browser lay the new level out inside the click).
 */
function replayIn(el) {
  const next = el.classList.contains('is-new') ? 'is-new2' : 'is-new';
  el.classList.remove('is-new', 'is-new2');
  el.classList.add(next);
}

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
  // The tip keeps the focus where it is when pressed (a word in it, Cancel or a sound, is pressed, not focused).
  const tip = h('p.sh-gentle__tip');
  tip.addEventListener('pointerdown', (e) => e.preventDefault());
  tip.addEventListener('mousedown', (e) => e.preventDefault());
  const column = h('section.sh-gentle.sh-block', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label, tabindex: -1 }, [head, body, tip]);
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
    tip,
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
      if (!first) replayIn(head);
    },
    /** Shows one level's content, fading it in. The tip starts empty; no underline draws again. */
    setLevel(node) {
      node.classList.add('sh-gentle__level');
      for (const o of node.querySelectorAll('.is-draw')) o.classList.remove('is-draw');
      body.replaceChildren(node);
      tip.replaceChildren();
      tip.__plain = '';
      // The tip comes in with the level it belongs to (it moves with the level's height, never alone).
      replayIn(tip);
    },
    /**
     * Writes the tip: the selected line's one explanation (text, or parts: text and small pressable words).
     * @param {Array<string|Node>|string} parts
     */
    say(parts) {
      const list = (Array.isArray(parts) ? parts : [parts]).filter((p) => p !== '' && p !== null && p !== undefined);
      // Plain text that is already there is not written again (the tip follows every focus move).
      if (list.every((p) => typeof p === 'string') && tip.__plain === list.join('')) return;
      tip.__plain = list.every((p) => typeof p === 'string') ? list.join('') : null;
      tip.replaceChildren(...list.map((p) => (typeof p === 'string' ? document.createTextNode(p) : p)));
    },
    /** The kicker of a page's first level. @param {boolean} inMatch */
    homeKicker: (inMatch) => (inMatch ? 'Match in progress' : GAME_NAME),
  };
}

/**
 * Marks a row's picked option (`is-pick`, -1: none); `draw` (a change, never a first paint) draws its
 * underline on (`is-draw`, CONTRACT 9.12 polish 4; setLevel clears it, so a level shown again draws nothing).
 */
export function pickOpts(opts, at, draw) {
  opts.forEach((o, i) => {
    setClass(o, 'is-pick', i === at);
    setClass(o, 'is-draw', draw && i === at);
  });
}

/** A line of the first level's menu (a category): a tracked capitals button. */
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
  // A focused line is kept clear of the faded edges — except under a pointer press: the press
  // focuses its row between mousedown and mouseup, and scrolling then would move the row under
  // the pointer (createSelection's rule), so the browser drops or retargets the click (a key
  // near an edge, of a row low in the list). The reveal lands once the press is over, after its
  // click, as the selection's repaint does.
  let pressing = false;
  let pendingLine = null;
  let revealTimer = 0;
  const onDown = () => {
    pressing = true;
  };
  const onUp = () => {
    if (!pressing) return;
    pressing = false;
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      const line = pendingLine;
      pendingLine = null;
      if (line) reveal(line);
    }, 0);
  };
  win.addEventListener('pointerdown', onDown, true);
  const winTarget = typeof window !== 'undefined' ? window : null;
  winTarget?.addEventListener('pointerup', onUp, true);
  winTarget?.addEventListener('pointercancel', onUp, true);
  win.addEventListener('focusin', (e) => {
    const line = e.target instanceof Element ? e.target.closest(`[${LINE}]`) : null;
    if (!line) return;
    if (pressing) {
      pendingLine = /** @type {HTMLElement} */ (line);
      return;
    }
    reveal(/** @type {HTMLElement} */ (line));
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
      winTarget?.removeEventListener('pointerup', onUp, true);
      winTarget?.removeEventListener('pointercancel', onUp, true);
      if (revealTimer) clearTimeout(revealTimer);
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
