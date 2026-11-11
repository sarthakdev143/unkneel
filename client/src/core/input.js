// ctx.input: keyboard, mouse and pointer lock mapped to BUTTON bits and UI
// actions (CONTRACT 7.7, 9.1). The simulation only ever sees held bits: toggle
// options, the press latch and the input mode are all resolved here.

import { EV } from '../../../shared/events.js';
import { BUTTON } from '../../../shared/constants.js';

/** Physical key (KeyboardEvent.code) -> BUTTON bit. */
const KEY_BUTTONS = {
  KeyW: BUTTON.FORWARD,
  KeyS: BUTTON.BACK,
  KeyA: BUTTON.LEFT,
  KeyD: BUTTON.RIGHT,
  Space: BUTTON.JUMP,
  ControlLeft: BUTTON.CROUCH,
  ControlRight: BUTTON.CROUCH,
  KeyC: BUTTON.CROUCH,
  ShiftLeft: BUTTON.SPRINT,
  ShiftRight: BUTTON.SPRINT,
  KeyR: BUTTON.RELOAD,
  KeyV: BUTTON.MELEE,
  KeyG: BUTTON.LETHAL,
  KeyF: BUTTON.TACTICAL,
};
/** Physical key -> UI action carried by INPUT_ACTION. */
const KEY_ACTIONS = { Tab: 'scoreboard', Enter: 'chat_all', NumpadEnter: 'chat_all', KeyY: 'chat_team', KeyL: 'loadout', Escape: 'pause' };
const OTHER_BOUND = new Set(['Digit1', 'Digit2', 'KeyQ', 'KeyM']);
const MOUSE_FIRE = 0;
const MOUSE_ADS = 2;

/** Display order for the Controls screen. */
const BINDINGS = Object.freeze(
  [
    ['move', 'Move', ['W', 'A', 'S', 'D']],
    ['look', 'Look', ['Mouse']],
    ['fire', 'Fire', ['LMB']],
    ['ads', 'Aim', ['RMB']],
    ['sprint', 'Sprint', ['Shift']],
    ['crouch', 'Crouch / slide while sprinting', ['Ctrl', 'C']],
    ['jump', 'Jump', ['Space']],
    ['reload', 'Reload', ['R']],
    ['switch', 'Switch weapon', ['1', '2', 'Wheel']],
    ['last', 'Last weapon', ['Q']],
    ['lethal', 'Lethal (hold to cook)', ['G']],
    ['tactical', 'Tactical', ['F']],
    ['melee', 'Melee', ['V']],
    ['scoreboard', 'Scoreboard', ['Tab']],
    ['chat_all', 'Chat (all)', ['Enter']],
    ['chat_team', 'Chat (team)', ['Y']],
    ['loadout', 'Loadout (while dead or before the round)', ['L']],
    ['pause', 'Pause', ['Esc']],
    ['mute', 'Mute', ['M']],
  ].map(([action, label, keys]) => Object.freeze({ action, label, keys: Object.freeze(keys) })),
);

function isEditable(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
}

/**
 * @param {object} opts
 * @param {any} opts.ctx the app context (events, settings, params, dom, app are read)
 * @param {any} opts.win window-like event target
 * @param {any} opts.doc document-like object
 */
export function createInput({ ctx, win, doc }) {
  const { events, params } = ctx;
  const canvas = ctx.dom.canvas;
  /** @type {Set<string>} */
  const heldKeys = new Set();
  let mouseFire = false;
  let mouseAds = false;
  let adsLatched = false;
  let crouchLatched = false;
  let pressLatch = 0;
  let lookX = 0;
  let lookY = 0;
  let desiredSlot = 0;
  let locked = false;
  let panelBlocking = false;
  let chatOpen = false;
  let gestureSeen = false;
  let scoreboardDown = false;
  /** @type {'game'|'ui'|'chat'} */
  let mode = 'ui';
  /** @type {null|((frame: any) => {buttons:number, dx:number, dy:number, slot:number})} */
  let override = null;
  let overrideButtons = 0;
  const actionPayload = { action: 'pause', down: false };
  const lockPayload = { locked: false };

  const inMatchState = () => {
    const state = ctx.app?.getState?.();
    return state === 'preround' || state === 'live';
  };

  function clearLatches() {
    adsLatched = false;
    crouchLatched = false;
    // A toggle press that no cmd has read yet goes with its latch.
    pressLatch &= ~(BUTTON.ADS | BUTTON.CROUCH);
  }

  function refreshMode() {
    let next = 'ui';
    if (chatOpen) next = 'chat';
    else if (inMatchState() && !panelBlocking && (locked || params.autoplay || override !== null)) next = 'game';
    if (next !== mode) {
      const wasGame = mode === 'game';
      mode = /** @type {any} */ (next);
      if (wasGame) {
        // Nothing pressed for the game may leak into (or back out of) the UI.
        clearLatches();
        pressLatch = 0;
        lookX = 0;
        lookY = 0;
      }
    }
    return mode;
  }

  function heldBits() {
    let bits = 0;
    for (const code of heldKeys) bits |= KEY_BUTTONS[code] || 0;
    if (mouseFire) bits |= BUTTON.FIRE;
    const adsToggle = ctx.settings.get('adsToggle');
    const crouchToggle = ctx.settings.get('crouchToggle');
    if (adsToggle ? adsLatched : mouseAds) bits |= BUTTON.ADS;
    if (crouchToggle) bits = crouchLatched ? bits | BUTTON.CROUCH : bits & ~BUTTON.CROUCH;
    return bits;
  }

  function pressBit(bit) {
    if (bit === BUTTON.SPRINT) clearLatches(); // a toggled aim or crouch must never block sprinting
    if (bit === BUTTON.CROUCH && ctx.settings.get('crouchToggle')) {
      crouchLatched = !crouchLatched;
      if (!crouchLatched) return;
    }
    if (bit === BUTTON.ADS && ctx.settings.get('adsToggle')) {
      adsLatched = !adsLatched;
      if (!adsLatched) return;
    }
    pressLatch |= bit;
  }

  function emitAction(action, down) {
    actionPayload.action = action;
    actionPayload.down = down;
    events.emit(EV.INPUT_ACTION, actionPayload);
  }

  function gesture() {
    if (gestureSeen) return;
    gestureSeen = true;
    events.emit(EV.FIRST_GESTURE, {});
  }

  function onKeyDown(e) {
    gesture();
    if (e.defaultPrevented || isEditable(e.target)) return;
    const code = e.code;
    const bit = KEY_BUTTONS[code] || 0;
    const fresh = !e.repeat && !heldKeys.has(code);
    if (bit) heldKeys.add(code);
    if (refreshMode() !== 'game') return;
    const action = KEY_ACTIONS[code];
    if (bit || action || OTHER_BOUND.has(code)) e.preventDefault?.();
    if (!fresh) return;
    if (bit) pressBit(bit);
    else if (code === 'Digit1') desiredSlot = 0;
    else if (code === 'Digit2') desiredSlot = 1;
    else if (code === 'KeyQ') desiredSlot = desiredSlot === 0 ? 1 : 0;
    else if (code === 'KeyM') ctx.settings.set('muted', !ctx.settings.get('muted'));
    else if (action === 'pause') {
      // With the pointer locked the browser consumes Esc and drops the lock;
      // POINTER_LOCK then opens the pause menu. Only the unlocked case is ours.
      if (!locked) emitAction('pause', true);
    } else if (action) {
      if (action === 'scoreboard') scoreboardDown = true;
      emitAction(action, true);
    }
  }

  function onKeyUp(e) {
    const code = e.code;
    heldKeys.delete(code);
    // The release of the scoreboard is always delivered so it can never stick.
    if (code === 'Tab' && scoreboardDown) {
      scoreboardDown = false;
      emitAction('scoreboard', false);
    }
  }

  function onMouseDown(e) {
    gesture();
    if (e.target !== canvas) return;
    if (refreshMode() !== 'game') {
      // The click that captures the mouse is not also a shot.
      if (inMatchState() && !panelBlocking && !chatOpen && !locked) requestPointerLock();
      return;
    }
    e.preventDefault?.();
    if (e.button === MOUSE_FIRE) {
      mouseFire = true;
      pressBit(BUTTON.FIRE);
    } else if (e.button === MOUSE_ADS) {
      mouseAds = true;
      pressBit(BUTTON.ADS);
    }
  }

  function onMouseUp(e) {
    if (e.button === MOUSE_FIRE) mouseFire = false;
    else if (e.button === MOUSE_ADS) mouseAds = false;
  }

  function onMouseMove(e) {
    if (!locked || mode !== 'game') return;
    lookX += e.movementX || 0;
    lookY += e.movementY || 0;
  }

  function onWheel(e) {
    if (mode !== 'game' || e.target !== canvas) return;
    e.preventDefault?.();
    if (e.deltaY > 0) desiredSlot = 1;
    else if (e.deltaY < 0) desiredSlot = 0;
  }

  function onContextMenu(e) {
    e.preventDefault?.();
  }

  /**
   * pointerlockchange and pointerlockerror both end here. POINTER_LOCK is
   * emitted only when the lock state really changed: a refused request (the
   * pointer was not locked before and still is not) is not a lost lock, and
   * the shell must not answer it by opening the pause menu.
   */
  function onLockChange() {
    const now = doc.pointerLockElement === canvas;
    if (!now) {
      // Browsers swallow the mouse-up of buttons held while the lock drops.
      mouseFire = false;
      mouseAds = false;
    }
    const changed = now !== locked;
    locked = now;
    refreshMode();
    if (!changed) return;
    lockPayload.locked = locked;
    events.emit(EV.POINTER_LOCK, lockPayload);
  }

  function onBlur() {
    heldKeys.clear();
    mouseFire = false;
    mouseAds = false;
    pressLatch = 0;
    if (scoreboardDown) {
      scoreboardDown = false;
      emitAction('scoreboard', false);
    }
  }

  function requestPointerLock() {
    if (!canvas || typeof canvas.requestPointerLock !== 'function' || doc.pointerLockElement === canvas) return;
    try {
      // Raw mouse counts (no OS acceleration) where supported; plain lock otherwise.
      const attempt = canvas.requestPointerLock({ unadjustedMovement: true });
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(() => {
          try {
            const plain = canvas.requestPointerLock();
            if (plain && typeof plain.catch === 'function') plain.catch(() => {});
          } catch {
            // refused: the HUD keeps showing its click-to-resume prompt
          }
        });
      }
    } catch {
      // refused outside a user gesture; nothing to do
    }
  }

  function exitPointerLock() {
    if (doc.pointerLockElement === canvas) doc.exitPointerLock?.();
  }

  win.addEventListener('keydown', onKeyDown);
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('mousedown', onMouseDown);
  win.addEventListener('mouseup', onMouseUp);
  win.addEventListener('blur', onBlur);
  doc.addEventListener('mousemove', onMouseMove);
  doc.addEventListener('pointerlockchange', onLockChange);
  doc.addEventListener('pointerlockerror', onLockChange);
  canvas?.addEventListener?.('wheel', onWheel, { passive: false });
  canvas?.addEventListener?.('contextmenu', onContextMenu);

  const offs = [
    events.on(EV.UI_PANEL_CHANGED, (p) => {
      panelBlocking = !!(p && p.blocking);
      if (panelBlocking) exitPointerLock();
      refreshMode();
    }),
    events.on(EV.UI_CHAT_OPEN, (p) => {
      chatOpen = !!(p && p.open);
      refreshMode();
    }),
    events.on(EV.UI_REQUEST_POINTER_LOCK, () => {
      if (inMatchState()) requestPointerLock();
    }),
    events.on(EV.LOCAL_DIED, clearLatches),
    events.on(EV.LOCAL_SPAWNED, clearLatches),
    events.on(EV.APP_STATE, () => {
      refreshMode();
    }),
  ];

  return {
    /** Step 2 of the frame: settle the mode and run the dev override, if any. */
    update(frame) {
      refreshMode();
      if (override) {
        const o = override(frame) || null;
        overrideButtons = o ? o.buttons | 0 : 0;
        if (o && mode === 'game') {
          lookX += o.dx || 0;
          lookY += o.dy || 0;
          desiredSlot = o.slot === 1 ? 1 : 0;
        }
      }
    },
    getMode: () => mode,
    /** Bits held now OR pressed since the previous call; 0 outside 'game' mode. */
    getButtons() {
      if (mode !== 'game') {
        pressLatch = 0;
        return 0;
      }
      if (override) return overrideButtons;
      const bits = heldBits() | pressLatch;
      pressLatch = 0;
      return bits;
    },
    /** @param {{dx:number, dy:number}} out mouse counts since the last call (dy > 0 = moved down) */
    consumeLook(out) {
      out.dx = mode === 'game' ? lookX : 0;
      out.dy = mode === 'game' ? lookY : 0;
      lookX = 0;
      lookY = 0;
      return out;
    },
    getDesiredSlot: () => desiredSlot,
    setDesiredSlot(slot) {
      desiredSlot = slot === 1 ? 1 : 0;
    },
    isPointerLocked: () => locked,
    requestPointerLock,
    exitPointerLock,
    isDown: (action) => (action === 'scoreboard' ? scoreboardDown : false),
    getBindings: () => BINDINGS,
    /** Dev: fn(frame) -> { buttons, dx, dy, slot } replaces the devices (botplay). */
    setOverride(fn) {
      override = typeof fn === 'function' ? fn : null;
      overrideButtons = 0;
      refreshMode();
    },
    dispose() {
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('mousedown', onMouseDown);
      win.removeEventListener('mouseup', onMouseUp);
      win.removeEventListener('blur', onBlur);
      doc.removeEventListener('mousemove', onMouseMove);
      doc.removeEventListener('pointerlockchange', onLockChange);
      doc.removeEventListener('pointerlockerror', onLockChange);
      canvas?.removeEventListener?.('wheel', onWheel);
      canvas?.removeEventListener?.('contextmenu', onContextMenu);
      for (const off of offs) off();
    },
  };
}
