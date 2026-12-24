// Pointer lock (CONTRACT 7.7): one press asks once, inside the browser's
// exit cooldown it waits and then sends that one request, and a refused
// press is never retried. Extracted from createInput (input.js) unchanged.

import { EV } from '../../../shared/events.js';

/**
 * Chrome refuses a new pointer lock for a while after the player leaves one ("Pointer lock cannot be
 * acquired immediately after the user has exited the lock.", a SecurityError). Measured headed with a
 * real OS-level Esc (2026-11-22, Chrome 158, 7 trials): refused up to 1235-1250 ms after the Esc, granted
 * from 1253-1283 ms (Chrome's fixed 1250); the page sees the lock go 2-22 ms after the Esc, so counted
 * from there the last refusal was at 1244. A press inside this time (from the page seeing the lock go)
 * sends nothing until it ends, then asks once (CONTRACT 7.7). ms, with a margin.
 */
export const LOCK_COOLDOWN_MS = 1300;
/** A mouse press this soon after a grant that answered a press is still that press (or its double), never a shot. */
export const LOCK_SETTLE_MS = 250;
/** The browser's answer to a lock request (its promise or, without one, an event); no answer this long is a refusal. */
export const LOCK_ANSWER_MS = 1500;
/**
 * A window blur this soon after the lock went means focus moved elsewhere (alt-tab, another window),
 * not the player's Esc: measured headed (2026-11-22), Chrome grants a new lock at once after such a loss.
 */
const BLUR_UNLOCK_MS = 100;

/**
 * @param {any} canvas the playfield element
 * @param {any} doc document-like object
 * @param {any} win window-like event target
 * @param {any} events ctx.events, for POINTER_LOCK
 * @param {() => number} clockNow the clock the lock waits on
 * @param {() => boolean} isBlocked input is blocked (ad, pause overlay)
 * @param {() => boolean} inMatch in preround or live
 * @param {() => boolean} isChatOpen chat is open
 * @param {() => boolean} isKbm keyboard and mouse is the active device
 * @param {() => string} getDevice the device as the shell shows it
 * @param {() => boolean} isPanelBlocking a blocking shell panel is up
 * @param {() => void} refreshMode re-derives the input mode after a lock change
 * @param {() => void} dropMouseButtons releases mouse buttons the browser swallow on unlock
 */
export function createPointerLock({ canvas, doc, win, events, clockNow, isBlocked, inMatch, isChatOpen, isKbm, getDevice, isPanelBlocking, refreshMode, dropMouseButtons }) {
  let locked = false;
  /** When the player last left a lock (not one the game released): the browser's cooldown runs from here. */
  let unlockedAt = -Infinity;
  /** exitPointerLock asked: the unlock that follows is the game's own, and starts no cooldown. */
  let releasing = false;
  /** Raw mouse counts (unadjustedMovement) until the browser says this platform has none. */
  let rawLock = true;
  /**
   * The browser answers requestPointerLock with a promise (Chromium). Only such a browser was measured
   * with the exit cooldown, and it honours a request made from a timer within the press's activation;
   * one without (Firefox, Safari) grants a lock only inside the input handler, so a press there is
   * never deferred. Learned on the first request (the click that first took the mouse, before any exit).
   */
  let lockPromises = false;
  /** When the lock last answered a press (LOCK_SETTLE_MS). */
  let lockedAt = -Infinity;
  /**
   * The one press whose lock is being asked for (requestPointerLock): waiting for the cooldown to end
   * (`timer`) or sent and not answered yet. `panel` is the panel it was asked over (the pause for RESUME).
   * @type {null | {timer: any, sent: boolean, done: boolean, panel: string|null, promise: Promise<boolean>, settle: (ok: boolean) => void}}
   */
  let lockAsk = null;
  /** The top shell panel (UI_PANEL_CHANGED), null when none. */
  let panelName = null;
  const lockPayload = { locked: false };

  /** Still worth the lock a press asked for: in a match, chat closed, keyboard and mouse, the same panel up, not locked. */
  function lockWanted(ask) {
    return !!canvas && !isBlocked() && inMatch() && !isChatOpen() && isKbm() && panelName === ask.panel && doc.pointerLockElement !== canvas;
  }

  /** The press is over: granted (true) or not (false). Its caller hears it once. */
  function endLockAsk(ask, ok) {
    if (lockAsk === ask) lockAsk = null;
    if (ask.timer) clearTimeout(ask.timer);
    ask.timer = 0;
    if (ask.done) return;
    ask.done = true;
    ask.settle(ok);
  }

  /** A press still waiting for the cooldown is dropped: nothing is sent for it. One already sent keeps its answer. */
  function dropLockAsk() {
    if (lockAsk && !lockAsk.sent) endLockAsk(lockAsk, false);
  }

  /**
   * The press's one request. Raw mouse counts (no OS acceleration) where supported. A platform with
   * no raw input refuses that form as NotSupportedError, which is no answer about the lock: the plain
   * form is then this press's one real request, and the only form from then on.
   */
  function sendLock(ask) {
    ask.sent = true;
    const raw = rawLock;
    let answer;
    try {
      answer = raw ? canvas.requestPointerLock({ unadjustedMovement: true }) : canvas.requestPointerLock();
    } catch {
      endLockAsk(ask, false);
      return;
    }
    lockPromises = !!(answer && typeof answer.then === 'function');
    // No answer at all is a refusal: the press is over (RESUME ready again) and the next asks anew.
    if (ask.timer) clearTimeout(ask.timer);
    ask.timer = setTimeout(() => endLockAsk(ask, false), LOCK_ANSWER_MS);
    ask.timer?.unref?.();
    if (lockPromises) {
      answer.then(
        // pointerlockchange may come after the promise: take the state now, once (onLockChange ends the press).
        () => (doc.pointerLockElement === canvas ? onLockChange() : endLockAsk(ask, false)),
        (err) => {
          if (doc.pointerLockElement === canvas) return onLockChange();
          if (raw && err && err.name === 'NotSupportedError') {
            rawLock = false;
            if (lockAsk === ask && lockWanted(ask)) return sendLock(ask);
          }
          endLockAsk(ask, false);
        },
      );
      return;
    }
    // No promise (an older browser): the next pointerlockchange or pointerlockerror answers (onLockChange),
    // or the silence does (the timer above).
    ask.byEvent = true;
  }

  /**
   * Ask for the pointer lock for one press (CONTRACT 7.7). Resolves true once it is held, false when
   * the browser refused it or the press was dropped. Inside the browser's cooldown after the player
   * left a lock, nothing is sent until it ends; then exactly one request goes, still carrying the
   * press's user activation (Chrome keeps it 5 s). Another press while one is waiting or unanswered
   * sends nothing and shares its answer. Never retried: a refused press is over.
   * @returns {Promise<boolean>}
   */
  function requestPointerLock() {
    if (!canvas || typeof canvas.requestPointerLock !== 'function') return Promise.resolve(false);
    if (doc.pointerLockElement === canvas) return Promise.resolve(true);
    if (lockAsk) return lockAsk.promise;
    let settle = (_ok) => {};
    const promise = new Promise((resolve) => (settle = resolve));
    const ask = { timer: 0, sent: false, byEvent: false, done: false, panel: panelName, promise, settle };
    lockAsk = ask;
    const wait = lockPromises && isChromium() ? unlockedAt + LOCK_COOLDOWN_MS - clockNow() : 0;
    if (wait > 0) {
      ask.timer = setTimeout(() => {
        ask.timer = 0;
        if (lockAsk !== ask) return;
        if (lockWanted(ask)) sendLock(ask);
        else endLockAsk(ask, false);
      }, wait);
    } else {
      sendLock(ask);
    }
    return promise;
  }

  /**
   * Chromium (Chrome, Edge, Opera, Brave): the one browser measured with the exit cooldown, and one that
   * honours a request from a timer within the press's activation. Its brands where the browser gives
   * them (secure pages), else its UA token; Safari (no "Chrome/") and iOS Chrome ("CriOS", WebKit) are not.
   */
  function isChromium() {
    const nav = win.navigator;
    const brands = nav?.userAgentData?.brands;
    if (Array.isArray(brands) && brands.some((b) => b && /Chromium/.test(b.brand))) return true;
    return /\bChrom(?:e|ium)\/\d/.test(String(nav?.userAgent || ''));
  }

  function exitPointerLock() {
    if (doc.pointerLockElement !== canvas) return;
    releasing = true;
    doc.exitPointerLock?.();
  }

  /**
   * pointerlockchange and pointerlockerror both end here. POINTER_LOCK is
   * emitted only when the lock state really changed: a refused request (the
   * pointer was not locked before and still is not) is not a lost lock, and
   * the shell must not answer it by opening the pause menu.
   */
  function onLockChange(e) {
    const now = doc.pointerLockElement === canvas;
    if (locked && !now) {
      // The browser's cooldown follows a lock the player left (Esc), not one the game released.
      // Nor one lost with the focus: the page unfocused or hidden as it goes (a blur just after: onBlur).
      const focusGone = doc.hasFocus?.() === false || doc.visibilityState === 'hidden';
      if (!releasing && !focusGone) unlockedAt = clockNow();
    }
    if (!now) releasing = false;
    // Browsers swallow the mouse-up of buttons held while the lock drops.
    if (!now) dropMouseButtons();
    const changed = now !== locked;
    locked = now;
    refreshMode();
    // Granted after its press stopped being wanted (the match was left, chat opened, input blocked,
    // another device took over, or a blocking panel it was not asked over opened meanwhile): the
    // screen keeps its cursor, and the game lets go.
    const unwanted = now && changed && (
      !inMatch() || isBlocked() || isChatOpen() || getDevice() !== 'kbm' ||
      (isPanelBlocking() && !(lockAsk && lockAsk.panel === panelName))
    );
    if (now && lockAsk) {
      // The grant answers a press: presses for LOCK_SETTLE_MS from now are that press's, not shots.
      if (!unwanted) lockedAt = clockNow();
      endLockAsk(lockAsk, !unwanted);
    }
    // The error event answers only a request made without a promise: with one, the promise answers (and a
    // stale event from the raw form's refusal must not end the plain request that followed it).
    else if (!now && e && e.type === 'pointerlockerror' && lockAsk && lockAsk.sent && lockAsk.byEvent) endLockAsk(lockAsk, false);
    if (changed) {
      lockPayload.locked = locked;
      events.emit(EV.POINTER_LOCK, lockPayload);
    }
    if (unwanted) exitPointerLock();
  }

  return {
    requestPointerLock,
    exitPointerLock,
    onLockChange,
    /** The top shell panel changed: a press asked over another panel is dropped (UI_PANEL_CHANGED). */
    setPanel(name) {
      panelName = name;
      if (lockAsk && lockAsk.panel !== panelName) dropLockAsk();
    },
    /** A press still waiting for its cooldown is dropped; one already sent keeps its answer. */
    dropAsk: dropLockAsk,
    /** Dispose: any pending press is over, answered or not. */
    cancelAsk() {
      if (lockAsk) endLockAsk(lockAsk, false);
    },
    isLocked: () => locked,
    isPending: () => lockAsk !== null,
    /** A press this soon after a grant that answered a press is still that press, never a shot. */
    isSettling: () => clockNow() - lockedAt < LOCK_SETTLE_MS,
    /** The lock went with the focus (a blur just after): no Esc, so no browser cooldown. */
    noteBlur() {
      if (clockNow() - unlockedAt < BLUR_UNLOCK_MS) unlockedAt = -Infinity;
    },
  };
}
