// Fullscreen (the owner, 2026-12-07: "the game ui is not responsive, its not doing full screen
// automatically or atleast suggesting full screen for better experience"): the game asks the browser
// for the whole screen when a match starts, and the player is told once how to do it by hand when the
// browser would not grant it. Toggling by hand rides the bindable `fullscreen` action (INPUT_ACTION,
// default unbound — it used to hardcode F, tactical's key, so one press did both).
//
// Nothing here decides gameplay: it asks the browser, and says what it got.

import { EV } from '../../../shared/events.js';

/** Whether this browser can go fullscreen at all. */
export function canFullscreen(doc = globalThis.document) {
  const el = doc?.documentElement;
  return !!(el && (el.requestFullscreen || el.webkitRequestFullscreen));
}

/** Whether the page is fullscreen now. */
export function isFullscreen(doc = globalThis.document) {
  return !!(doc?.fullscreenElement || doc?.webkitFullscreenElement);
}

/** A portal that provides fullscreen itself (CrazyGames, 9.14): the game never asks there. */
const portalOwns = (ctx) => ctx.portal?.name === 'crazygames';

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
 * Wire fullscreen into the app: the `fullscreen` action toggles it (core/input routes the bound key
 * to INPUT_ACTION, like loadout; typing guards live there), a match start asks for it, and the player
 * is told once, when a match goes live without it.
 * @param {{settings?: any, events?: any, doc?: Document, portal?: any}} ctx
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

  const onAction = (p) => {
    if (!p || p.action !== 'fullscreen' || !p.down || portalOwns(ctx)) return;
    toggle();
  };
  // The browser grants fullscreen only from a gesture, so the automatic ask rides the click that
  // starts a match: Quick Play, or the room's start. A portal that owns fullscreen provides its own
  // ask (PORTALS: no game-requested fullscreen there), so the game never asks and never hints.
  const onStart = () => {
    if (!wanted() || portalOwns(ctx)) return;
    // Already the whole screen (the player asked for it, or the last match did): nothing to ask.
    if (isFullscreen(doc)) return;
    enter();
  };
  const onLive = (ev) => {
    if (ev?.state !== 'live' || hinted || isFullscreen(doc) || portalOwns(ctx)) return;
    hinted = true;
    events?.emit(EV.TOAST, { text: 'Fullscreen is off — bind Fullscreen in Controls or allow auto-fullscreen', kind: 'info' });
  };

  const offs = [
    events?.on?.(EV.INPUT_ACTION, onAction),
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
      for (const off of offs) off();
    },
  };
}
