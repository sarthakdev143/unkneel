// Fullscreen (the owner, 2026-12-07: "the game ui is not responsive, its not doing full screen
// automatically or atleast suggesting full screen for better experience"): the game asks the browser
// for the whole screen when a match starts, the F key toggles it, and the player is told once how to
// do it by hand when the browser would not grant it.
//
// Nothing here decides gameplay: it asks the browser, and says what it got.

import { EV } from '../../../shared/events.js';

/** The key that toggles fullscreen (F, on its own). */
export const FULLSCREEN_KEY = 'KeyF';

/** Whether this browser can go fullscreen at all. */
export function canFullscreen(doc = globalThis.document) {
  const el = doc?.documentElement;
  return !!(el && (el.requestFullscreen || el.webkitRequestFullscreen));
}

/** Whether the page is fullscreen now. */
export function isFullscreen(doc = globalThis.document) {
  return !!(doc?.fullscreenElement || doc?.webkitFullscreenElement);
}

/** Is this the F key, on its own (no Ctrl, Alt or Meta)? */
export function isFullscreenKey(ev) {
  return !!ev && ev.code === FULLSCREEN_KEY && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
}

/** Is the player typing into a field (the chat, a name box)? Then F is a letter, not a command. */
export function isTyping(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
}

/**
 * Ask for fullscreen, or leave it. The browser may refuse (no gesture left, or the player said no),
 * and that is not an error: the answer says what the page ended up as.
 * @param {boolean} on @param {Document} doc @returns {Promise<boolean>}
 */
export async function setFullscreen(on, doc = globalThis.document) {
  const el = doc?.documentElement;
  if (!el) return false;
  try {
    if (on) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    } else if (doc.exitFullscreen) await doc.exitFullscreen();
    else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
  } catch {
    // The browser said no: the page stays as it is.
  }
  return isFullscreen(doc);
}

/**
 * Wire fullscreen into the app: the F key toggles it anywhere, a match start asks for it, and the
 * player is told once, when a match goes live without it.
 * @param {{settings?: any, events?: any, doc?: Document}} ctx
 */
export function wireFullscreen(ctx = {}) {
  const doc = ctx.doc || globalThis.document;
  const events = ctx.events;
  const settings = ctx.settings;
  const wanted = () => settings?.get?.('fullscreen') !== false;
  let hinted = false;

  async function enter() {
    if (!canFullscreen(doc)) return false;
    return setFullscreen(true, doc);
  }
  async function exit() {
    return setFullscreen(false, doc);
  }
  async function toggle() {
    return isFullscreen(doc) ? exit() : enter();
  }

  const onKey = (ev) => {
    if (!isFullscreenKey(ev)) return;
    if (isTyping(doc?.activeElement)) return;
    ev.preventDefault();
    toggle();
  };
  // The browser grants fullscreen only from a gesture, so the automatic ask rides the click that
  // starts a match: Quick Play, or the room's start.
  const onStart = () => {
    if (!wanted()) return;
    // Already the whole screen (the player asked for it, or the last match did): nothing to ask.
    if (isFullscreen(doc)) return;
    enter();
  };
  const onLive = (ev) => {
    if (ev?.state !== 'live' || hinted || isFullscreen(doc)) return;
    hinted = true;
    events?.emit(EV.TOAST, { text: 'Press F for fullscreen', kind: 'info' });
  };

  doc?.addEventListener?.('keydown', onKey);
  const offs = [
    events?.on?.(EV.UI_QUICK_PLAY, onStart),
    events?.on?.(EV.UI_START_MATCH, onStart),
    events?.on?.(EV.APP_STATE, onLive),
  ].filter((f) => typeof f === 'function');

  return {
    enter,
    exit,
    toggle,
    isOn: () => isFullscreen(doc),
    can: () => canFullscreen(doc),
    dispose() {
      doc?.removeEventListener?.('keydown', onKey);
      for (const off of offs) off();
    },
  };
}
