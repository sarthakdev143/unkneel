// ctx.input: keyboard, mouse and pointer lock mapped to BUTTON bits and UI
// actions (CONTRACT 7.7, 9.1). The simulation only ever sees held bits: toggle
// options, the sprint latch, the press latch, the player's own key bindings
// (bindings.js, the `bindings` setting) and the input mode are all resolved
// here.

import { EV } from '../../../shared/events.js';
import { BUTTON, LEAN_BUTTONS, MOVE, KNIFE_SLOT } from '../../../shared/constants.js';
import { cmdSlot } from '../../../shared/protocol.js';
import { ACTIONS, actionDef, bindingConflicts, cleanBindings, cycleSlot, defaultBindings, keyLabel, isBindableCode, MAX_KEYS_PER_ACTION } from './bindings.js';
import { gamepadFrame, touchLookDelta } from '../input/math.js';
import { createPointerLock } from './pointerLock.js';

/** UI actions carried by INPUT_ACTION. */
const SLOT_ACTIONS = new Set(['weapon1', 'weapon2', 'weapon3', 'nextWeapon', 'prevWeapon', 'swap']);
const UI_ACTIONS = new Set(['scoreboard', 'chat_all', 'chat_team', 'ping', 'loadout', 'fullscreen', 'spectateNext', 'inspect', 'voice', 'interact', 'flashlight']);
/** A trackpad or a free-spinning wheel sends bursts: one weapon change per this many ms. */
const WHEEL_GAP_MS = 140;
/** Weapon slots next / previous cycle over: primary, sidearm, the knife (KNIFE_SLOT). */
const SLOT_COUNT = KNIFE_SLOT + 1;
/** Hold-to-sprint mode: two sprint presses this close make a tactical sprint. */
const DOUBLE_TAP_MS = 300;
/**
 * Raw stick magnitude that switches to the pad. Higher than the look deadzone (0.12),
 * so a resting stick cannot take the mouse back every frame.
 */
const PAD_ENGAGE = 0.5;
/** Browsers synthesize mouse events for about this long after a touch. */
const MOUSE_AFTER_TOUCH_MS = 800;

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
export { LOCK_ANSWER_MS, LOCK_COOLDOWN_MS, LOCK_SETTLE_MS } from './pointerLock.js';

export function createInput({ ctx, win, doc }) {
  const { events, params } = ctx;
  const canvas = ctx.dom.canvas;
  let coarsePointer = false;
  try {
    coarsePointer = !!win.matchMedia?.('(pointer: coarse)').matches;
  } catch {
    // Older browsers have no matchMedia.
  }
  const touchEnabled = params.touch === true || (params.touch !== false && coarsePointer);
  /** Codes held right now: keyboard codes and 'Mouse0'..'Mouse4'. */
  /** @type {Set<string>} */
  const heldCodes = new Set();
  /** Virtual device actions are source-counted so one finger releasing cannot cancel another. */
  const virtualSources = new Map();
  /** Action names in insertion order, so heldBits does not allocate a Map entry pair per cmd. */
  const virtualActions = [];
  /** @type {Record<string, string[]>} */
  let bindings = defaultBindings();
  /** @type {Map<string, string[]>} code -> actions bound to it */
  let byCode = new Map();
  let adsLatched = false;
  let crouchLatched = false;
  let sprintLatched = false;
  /**
   * Tactical sprint (CONTRACT 5.2 rule 2). The sim starts one on a BUTTON.TAC_SPRINT press made on a
   * sprinting tick, so the request is held here and checked against the predicted state
   * (ctx.game.getLocalState): tacLatched = asked for during this sprint, tacSeen = the sim started
   * it, tacSent = the last cmd carried the bit, tacGap = let go of it for one cmd (a fresh press).
   */
  let tacLatched = false;
  let tacSeen = false;
  let tacSent = false;
  let tacGap = false;
  let lastSprintPress = -Infinity;
  /** Toggle lean (leanToggle): 0, BUTTON.LEAN_LEFT or BUTTON.LEAN_RIGHT, standing in for the held lean keys. */
  let leanLatch = 0;
  let pressLatch = 0;
  /**
   * The fire press that cancelled a weapon inspect (CONTRACT 9.8) is swallowed whole: until fire is
   * released, no FIRE bit goes out, so the click that ends the flourish is never also a shot. The
   * viewmodel owns the inspect itself (ctx.viewmodel.isInspecting / cancelInspect); this only keeps
   * its cost off the wire.
   */
  let swallowFire = false;
  let lookX = 0;
  let lookY = 0;
  // The mouse-sourced part of the pending look: the mouse sensitivity setting scales this part
  // only, never a touch drag or a right stick (CONTRACT 9.3; consumeLook tags it).
  let lookMouseX = 0;
  let lookMouseY = 0;
  let desiredSlot = 0;
  /** The slot held before the current one: what 'swap' goes back to. */
  let lastSlot = 1;
  let panelBlocking = false;
  let inputBlocked = false;
  let chatOpen = false;
  let gestureSeen = false;
  let scoreboardDown = false;
  /** Push-to-talk (`voice`, PROTOCOL 38) is held, not tapped: its release is delivered like the scoreboard's. */
  let voiceDown = false;
  let lastWheelAt = -1e9;
  /** @type {'kbm'|'gamepad'|'touch'} whichever device was used last. Pointer lock follows kbm. */
  let activeDevice = 'kbm';
  /**
   * A touch screen nobody has used yet is presumed to be driven by touch (getDevice): no lock
   * prompt and no key caps. It does not start play (getMode): the first real touch does that. A
   * key or a real mouse event ends the presumption.
   */
  let presumeTouch = touchEnabled;
  const docRoot = doc.documentElement || null;
  let gamepadIndex = null;
  const previousGamepad = { buttons: 0, swap: false, scoreboard: false, pause: false, spectateNext: false, ping: false, interact: false, loadout: false, chat_all: false, chat_team: false, voice: false, zoomIn: false, zoomOut: false };
  const dpadWasDown = [false, false, false, false];
  /** A button held through a menu action stays quiet in the game until it is released. */
  const needsRelease = new Set();
  let gamepadEngaged = false;
  /** Buttons held across an ad stay quiet until they are released. */
  let discardHeldPad = false;
  let touchAutoSprint = false;
  /** performance.now() of the last touch or pen pointer. Compatibility mouse events follow it. */
  let lastTouchAt = -1e9;
  /** @type {'game'|'ui'|'chat'} */
  let mode = 'ui';
  /** @type {null|((frame: any) => {buttons:number, dx:number, dy:number, slot:number})} */
  let override = null;
  let overrideButtons = 0;
  const actionPayload = { action: 'pause', down: false };

  function rebuild() {
    releaseVoice();
    bindings = cleanBindings(ctx.settings?.get?.('bindings'));
    byCode = new Map();
    for (const def of ACTIONS) {
      for (const code of bindings[def.action] || []) {
        const list = byCode.get(code);
        if (list) list.push(def.action);
        else byCode.set(code, [def.action]);
      }
    }
  }
  rebuild();

  const actionsOf = (code) => byCode.get(code) || null;
  const isHeld = (action) => {
    for (const code of bindings[action] || []) if (heldCodes.has(code)) return true;
    return (virtualSources.get(action)?.size || 0) > 0;
  };
  const sprintToggle = () => ctx.settings.get('sprintToggle') !== false;

  const inMatchState = () => {
    const state = ctx.app?.getState?.();
    return state === 'preround' || state === 'live';
  };

  const pointerLock = createPointerLock({
    canvas, doc, win, events, clockNow,
    isBlocked: () => inputBlocked,
    inMatch: inMatchState,
    isChatOpen: () => chatOpen,
    isKbm: () => activeDevice === 'kbm',
    getDevice,
    isPanelBlocking: () => panelBlocking,
    refreshMode: () => refreshMode(),
    dropMouseButtons,
  });

  function clearLatches() {
    adsLatched = false;
    crouchLatched = false;
    leanLatch = 0;
    swallowFire = false;
    // A toggle press that no cmd has read yet goes with its latch.
    pressLatch &= ~(BUTTON.ADS | BUTTON.CROUCH | LEAN_BUTTONS);
  }

  function refreshMode() {
    let next = 'ui';
    const devicePlays = activeDevice === 'touch' || activeDevice === 'gamepad';
    if (inputBlocked) next = 'ui';
    else if (chatOpen) next = 'chat';
    else if (inMatchState() && !panelBlocking && (pointerLock.isLocked() || params.autoplay || override !== null || devicePlays)) next = 'game';
    if (next !== mode) {
      const wasGame = mode === 'game';
      mode = /** @type {any} */ (next);
      if (wasGame) {
        // Nothing pressed for the game may leak into (or back out of) the UI.
        clearLatches();
        sprintLatched = false;
        tacLatched = false;
        pressLatch = 0;
        lookX = 0;
        lookY = 0;
        lookMouseX = 0;
        lookMouseY = 0;
        releaseScoreboard();
        releaseVoice();
      }
    }
    return mode;
  }

  function heldBits() {
    let bits = 0;
    for (const code of heldCodes) {
      const list = byCode.get(code);
      if (!list) continue;
      for (const action of list) bits |= actionDef(action)?.bit || 0;
    }
    for (let i = 0; i < virtualActions.length; i++) {
      const action = virtualActions[i];
      const sources = virtualSources.get(action);
      if (!sources || !sources.size) continue;
      bits |= actionDef(action)?.bit || 0;
    }
    const adsToggle = ctx.settings.get('adsToggle');
    const crouchToggle = ctx.settings.get('crouchToggle');
    bits &= ~BUTTON.ADS;
    // The knife has no sights: its ADS button is the stab, a press edge, so it never latches (pressBit).
    if (adsToggle && desiredSlot !== KNIFE_SLOT ? adsLatched : isHeld('ads')) bits |= BUTTON.ADS;
    if (crouchToggle) bits = crouchLatched ? bits | BUTTON.CROUCH : bits & ~BUTTON.CROUCH;
    // Toggle lean: the latched side stands in for the held keys.
    if (ctx.settings.get('leanToggle')) bits = (bits & ~LEAN_BUTTONS) | leanLatch;
    // Tap-to-sprint: one press keeps the sprint going for as long as the
    // player keeps moving forward; stopping, aiming or firing ends it.
    if (sprintLatched) {
      if ((bits & BUTTON.FORWARD) === 0) sprintLatched = false;
      else bits |= BUTTON.SPRINT;
    }
    // Tactical sprint lasts at most as long as the sprint it was started on.
    if (tacLatched && ((bits & BUTTON.SPRINT) === 0 || (bits & BUTTON.FORWARD) === 0)) tacLatched = false;
    if (tacLatched) {
      const s = localState();
      if (s) {
        if (s.tacSprinting) tacSeen = true;
        // Winded (rule 13): refused outright, never kept to fire by itself when the wind comes back.
        else if (s.winded) tacLatched = false;
        // It ran its course (the pool, a climb, a stall): the next one takes a new request.
        else if (tacSeen) tacLatched = false;
        else if (tacSent && s.sprinting) {
          // Asked for off a sprinting tick (in the air, at the end of a reload): the press was lost, so
          // it is made again. Refused on a sprinting tick (too little stamina): the request is dropped.
          if (s.stamina >= MOVE.STAMINA_TAC_MIN) tacGap = true;
          else tacLatched = false;
        }
      }
    }
    if (tacLatched) {
      if (tacGap) tacGap = false;
      else bits |= BUTTON.TAC_SPRINT;
    }
    if (touchAutoSprint) bits |= BUTTON.SPRINT;
    // Inspect (9.8) is not fireable: while the viewmodel plays it (or while the press that cancelled
    // it is still held) the FIRE bit never reaches a cmd. Melee / lethal / tactical are untouched.
    if (swallowFire && !isHeld('fire')) swallowFire = false;
    if ((swallowFire || ctx.viewmodel?.isInspecting?.()) && (bits & BUTTON.FIRE) !== 0) bits &= ~BUTTON.FIRE;
    return bits;
  }

  /** The predicted local player, when there is one. */
  function localState() {
    return ctx.game?.getLocalState?.() || null;
  }

  /** The sim starts a tactical sprint on a TAC_SPRINT press edge only (CONTRACT 5.2 rule 2). */
  function requestTac() {
    // One already running: a press changes nothing (letting go of the bit would cut it).
    if (tacLatched && localState()?.tacSprinting) return;
    tacLatched = true;
    tacSeen = false;
    // The bit is still being sent: let go of it for one cmd so the sim sees a press.
    tacGap = tacSent;
  }

  /** A lean key press (CONTRACT 9.1): it ends tap-sprint and toggles. */
  function pressLean(bit) {
    // As ADS and FIRE: a lean blocks sprint in the sim, so the tap-sprint and a tactical request end.
    sprintLatched = false;
    tacLatched = false;
    if (ctx.settings.get('leanToggle')) {
      leanLatch = leanLatch === bit ? 0 : bit;
      if (leanLatch === 0) {
        pressLatch &= ~LEAN_BUTTONS;
        return;
      }
    }
    pressLatch = (pressLatch & ~LEAN_BUTTONS) | bit;
  }

  function pressBit(bit) {
    if (bit === BUTTON.LEAN_LEFT || bit === BUTTON.LEAN_RIGHT) {
      pressLean(bit);
      return;
    }
    // Inspect (9.8): a fire press ends the flourish and is swallowed with it; an ADS press ends it
    // and aims. Neither is a shot fired out of the inspect pose.
    if (bit === BUTTON.FIRE && ctx.viewmodel?.isInspecting?.()) {
      ctx.viewmodel.cancelInspect();
      swallowFire = true;
      return;
    }
    if (bit === BUTTON.ADS) ctx.viewmodel?.cancelInspect?.();
    if (bit === BUTTON.SPRINT) {
      clearLatches(); // a toggled aim or crouch must never block sprinting
      const now = performance.now();
      if (sprintToggle()) {
        // Tap mode: a press while the sprint is already on makes it tactical.
        if (sprintLatched) requestTac();
        sprintLatched = true;
      } else if (now - lastSprintPress < DOUBLE_TAP_MS) {
        // Hold mode: a double tap, held.
        requestTac();
      }
      lastSprintPress = now;
    }
    if (bit === BUTTON.ADS || bit === BUTTON.FIRE) {
      sprintLatched = false;
      tacLatched = false;
    }
    if (bit === BUTTON.CROUCH && ctx.settings.get('crouchToggle')) {
      crouchLatched = !crouchLatched;
      if (!crouchLatched) return;
    }
    // Toggle aim is for sights. With the knife the ADS button is momentary whatever the setting:
    // every right-click is one stab (a rising edge for one cmd), never a click that only unlatches.
    if (bit === BUTTON.ADS && ctx.settings.get('adsToggle') && desiredSlot !== KNIFE_SLOT) {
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

  function setSlot(slot) {
    if (slot !== desiredSlot) lastSlot = desiredSlot;
    // An aim toggled on with a gun is let go of when the knife is chosen: the next cmd carries no
    // ADS, so the first right-click is a stab edge, and the gun after the knife comes up unaimed.
    // (Gun to gun keeps the latch.)
    if (slot === KNIFE_SLOT) adsLatched = false;
    desiredSlot = slot;
  }

  /** A fresh press of an action in game mode. */
  function press(action) {
    events.emit(EV.GAME_INPUT, {});
    const def = actionDef(action);
    if (def?.bit) {
      pressBit(def.bit);
      return;
    }
    switch (action) {
      case 'weapon1':
        setSlot(0);
        break;
      case 'weapon2':
        setSlot(1);
        break;
      case 'weapon3':
        setSlot(KNIFE_SLOT);
        break;
      case 'nextWeapon':
        setSlot(cycleSlot(desiredSlot, 1, SLOT_COUNT));
        break;
      case 'prevWeapon':
        setSlot(cycleSlot(desiredSlot, -1, SLOT_COUNT));
        break;
      case 'swap':
        setSlot(lastSlot);
        break;
      case 'mute':
        ctx.settings.set('muted', !ctx.settings.get('muted'));
        break;
      default:
        if (UI_ACTIONS.has(action)) {
          if (action === 'scoreboard') scoreboardDown = true;
          if (action === 'voice') voiceDown = true;
          emitAction(action, true);
        }
    }
  }

  function sourcesFor(action) {
    let sources = virtualSources.get(action);
    if (sources) return sources;
    sources = new Set();
    virtualSources.set(action, sources);
    virtualActions.push(action);
    return sources;
  }

  function setVirtualAction(source, action, down) {
    const sources = sourcesFor(action);
    const wasDown = sources.size > 0;
    if (down) sources.add(source);
    else sources.delete(source);
    const isDown = sources.size > 0;
    if (wasDown === isDown) return;
    if (isDown) {
      if (action === 'pause') {
        if (source === 'gamepad' || refreshMode() === 'game') emitAction('pause', true);
      } else if (refreshMode() === 'game') {
        press(action);
      }
    } else if (action === 'scoreboard' && !isHeld(action)) releaseScoreboard();
    else if (action === 'voice' && !isHeld(action)) releaseVoice();
  }

  const GAMEPAD_BITS = [
    'forward', 'back', 'left', 'right', 'jump', 'crouch', 'sprint', 'fire', 'ads', 'reload',
    'melee', 'lethal', 'tactical', 'leanLeft', 'leanRight',
  ];
  const GAMEPAD_HELD = GAMEPAD_BITS.concat(['swap', 'scoreboard', 'pause', 'spectateNext', 'ping', 'interact', 'loadout', 'chat_all', 'chat_team', 'voice']);
  const DPAD_MENU = [
    { index: 12, key: 'ArrowUp' },
    { index: 13, key: 'ArrowDown' },
    { index: 14, key: 'ArrowLeft' },
    { index: 15, key: 'ArrowRight' },
  ];
  /** D-pad left/right: a zoom while scoped, else the action each already had (CONTRACT 7.8). */
  const PAD_ZOOM = [['zoomIn', 'spectateNext'], ['zoomOut', 'ping']];
  /** A D-pad press the scope took: its other action stays quiet until the button is released. */
  const padZoomTaken = { zoomIn: false, zoomOut: false };

  function dispatchMenuKey(key) {
    const target = doc.activeElement || win;
    if (typeof win.KeyboardEvent !== 'function' || typeof target.dispatchEvent !== 'function') return;
    target.dispatchEvent(new win.KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  }

  function padButtonDown(buttons, index) {
    const button = buttons?.[index];
    return !!button && (button.pressed === true || (Number(button.value) || 0) >= 0.5);
  }

  function gamepadActionDown(mapped, action) {
    const direct = mapped.actions[action];
    if (direct !== undefined) return direct;
    const bit = actionDef(action)?.bit || 0;
    return bit !== 0 && (mapped.buttons & bit) !== 0;
  }

  function releaseGamepadSources() {
    if (gamepadEngaged) {
      for (let i = 0; i < GAMEPAD_HELD.length; i++) setVirtualAction('gamepad', GAMEPAD_HELD[i], false);
      gamepadEngaged = false;
    }
    previousGamepad.buttons = 0;
    for (const k in previousGamepad) if (k !== 'buttons') previousGamepad[k] = false;
    dpadWasDown[0] = false;
    dpadWasDown[1] = false;
    dpadWasDown[2] = false;
    dpadWasDown[3] = false;
  }

  function releaseTouchSources() {
    for (const [action, sources] of virtualSources) {
      const drop = [];
      for (const source of sources) {
        if (typeof source === 'string' && source.startsWith('touch:')) drop.push(source);
      }
      for (let i = 0; i < drop.length; i++) setVirtualAction(drop[i], action, false);
    }
    touchAutoSprint = false;
  }

  /** The device the player is driving with, as the HUD and the shell show it (CONTRACT 7.7). */
  function getDevice() {
    return activeDevice === 'kbm' && presumeTouch ? 'touch' : activeDevice;
  }

  /** `<html data-input>`: the stylesheets hide key caps and hints while touch drives. Written only on a change. */
  function markDevice() {
    const dataset = docRoot && docRoot.dataset;
    if (!dataset) return;
    const device = getDevice();
    if (dataset.input !== device) dataset.input = device;
  }

  function setDevice(next) {
    if (next !== 'touch') presumeTouch = false;
    activeDevice = next;
    markDevice();
    // A pad or a finger took over: a lock still waiting for the browser's cooldown is not wanted any more.
    if (next !== 'kbm') pointerLock.dropAsk();
  }

  /** Keyboard, mouse movement or a click: pointer-lock behaviour comes back. */
  function useKeyboardMouse() {
    if (presumeTouch) {
      presumeTouch = false;
      markDevice();
    }
    if (activeDevice === 'kbm') return;
    setDevice('kbm');
    releaseGamepadSources();
    releaseTouchSources();
  }

  /** A finger or a pen anywhere on the page (a tap with no drag included) makes touch the device. */
  function useTouch() {
    if (!touchEnabled || inputBlocked || activeDevice === 'touch') return;
    setDevice('touch');
    releaseGamepadSources();
    refreshMode();
  }

  function usablePad(pad) {
    return !!pad && pad.connected !== false && pad.mapping === 'standard';
  }

  function onPadGone() {
    const was = gamepadIndex !== null || activeDevice === 'gamepad' || gamepadEngaged || needsRelease.size > 0;
    gamepadIndex = null;
    if (!was) return;
    if (activeDevice === 'gamepad') setDevice('kbm');
    needsRelease.clear();
    releaseGamepadSources();
    refreshMode();
  }

  function selectPad(pads) {
    const n = pads.length | 0;
    if (gamepadIndex !== null) {
      const current = pads[gamepadIndex];
      if (usablePad(current)) return current;
    }
    for (let i = 0; i < n; i++) {
      const candidate = pads[i];
      if (!usablePad(candidate)) continue;
      gamepadIndex = Number.isInteger(candidate.index) ? candidate.index : i;
      return candidate;
    }
    return null;
  }

  function stickPastEngage(x, y) {
    const ax = Number.isFinite(x) ? x : 0;
    const ay = Number.isFinite(y) ? y : 0;
    return Math.hypot(ax, ay) > PAD_ENGAGE;
  }

  /** A button, or either stick past PAD_ENGAGE on the raw axes. Drift inside that does not switch. */
  function padEngaged(pad) {
    const buttons = pad.buttons;
    const n = buttons ? buttons.length | 0 : 0;
    for (let i = 0; i < n; i++) if (padButtonDown(buttons, i)) return true;
    const axes = pad.axes;
    if (!axes) return false;
    return stickPastEngage(axes[0], axes[1]) || stickPastEngage(axes[2], axes[3]);
  }

  function rememberPad(mapped, buttons) {
    previousGamepad.buttons = mapped.buttons;
    for (const k in mapped.actions) previousGamepad[k] = mapped.actions[k];
    for (let i = 0; i < DPAD_MENU.length; i++) dpadWasDown[i] = padButtonDown(buttons, DPAD_MENU[i].index);
  }

  function armMenuButtons(mapped) {
    for (let i = 0; i < GAMEPAD_HELD.length; i++) {
      const action = GAMEPAD_HELD[i];
      if (gamepadActionDown(mapped, action)) needsRelease.add(action);
      else needsRelease.delete(action);
    }
  }

  function applyGamepad(mapped, inGame) {
    for (let i = 0; i < GAMEPAD_HELD.length; i++) {
      const action = GAMEPAD_HELD[i];
      const down = gamepadActionDown(mapped, action);
      if (needsRelease.has(action)) {
        if (!down) needsRelease.delete(action);
        setVirtualAction('gamepad', action, false);
      } else if (!inGame && action !== 'pause') {
        setVirtualAction('gamepad', action, false);
      } else {
        setVirtualAction('gamepad', action, down);
      }
    }
    gamepadEngaged = true;
  }

  function pollGamepad(frame) {
    if (inputBlocked) {
      releaseGamepadSources();
      return;
    }
    let pads = null;
    try {
      pads = win.navigator?.getGamepads?.() || null;
    } catch {
      return;
    }
    if (!pads) {
      onPadGone();
      discardHeldPad = false;
      return;
    }
    const pad = selectPad(pads);
    if (!pad) {
      onPadGone();
      discardHeldPad = false;
      return;
    }
    const mapped = gamepadFrame(pad, { move: ctx.settings.get('gamepadDeadzoneMove'), look: ctx.settings.get('gamepadDeadzoneLook') });
    const buttons = pad.buttons;
    if (discardHeldPad) {
      discardHeldPad = false;
      armMenuButtons(mapped);
      rememberPad(mapped, buttons);
    }
    if (padEngaged(pad) && activeDevice !== 'gamepad') {
      setDevice('gamepad');
      releaseTouchSources();
    }
    const inGame = activeDevice === 'gamepad' && refreshMode() === 'game';
    if (activeDevice !== 'gamepad') {
      releaseGamepadSources();
      return;
    }
    if (!inGame) {
      const pressed = mapped.buttons & ~previousGamepad.buttons;
      applyGamepad(mapped, false);
      if ((pressed & BUTTON.JUMP) !== 0 && doc.activeElement?.matches?.('button')) doc.activeElement.click();
      if ((pressed & BUTTON.CROUCH) !== 0) dispatchMenuKey('Escape');
      // The bumpers page (the post-match report's tabs): LB PageUp, RB PageDown, once a press.
      if ((pressed & BUTTON.LEAN_LEFT) !== 0) dispatchMenuKey('PageUp');
      if ((pressed & BUTTON.LEAN_RIGHT) !== 0) dispatchMenuKey('PageDown');
      for (let i = 0; i < DPAD_MENU.length; i++) {
        const down = padButtonDown(buttons, DPAD_MENU[i].index);
        if (down && !dpadWasDown[i]) dispatchMenuKey(DPAD_MENU[i].key);
        dpadWasDown[i] = down;
      }
      armMenuButtons(mapped);
    } else {
      // Scoped, the D-pad's left/right zoom the scope (as the wheel does, 9.1) and the spectate or
      // ping they would also have sent is dropped for that press.
      for (let i = 0; i < PAD_ZOOM.length; i++) {
        const zoom = PAD_ZOOM[i][0];
        if (!mapped.actions[zoom]) padZoomTaken[zoom] = false;
        else if (!previousGamepad[zoom]) padZoomTaken[zoom] = ctx.game?.stepScopeZoom?.(zoom === 'zoomIn' ? 1 : -1) === true;
        if (padZoomTaken[zoom]) mapped.actions[PAD_ZOOM[i][1]] = false;
      }
      applyGamepad(mapped, true);
      const dt = Math.max(0, Math.min(0.1, Number(frame?.dt) || 0));
      const sensitivity = ctx.settings.get('gamepadSensitivity') || 1;
      lookX += mapped.lookX * dt * 900 * sensitivity;
      lookY += mapped.lookY * dt * 900 * sensitivity;
      if (mapped.lookX || mapped.lookY) events.emit(EV.GAME_INPUT, {});
      for (let i = 0; i < DPAD_MENU.length; i++) dpadWasDown[i] = padButtonDown(buttons, DPAD_MENU[i].index);
    }
    rememberPad(mapped, buttons);
  }

  function onGamepadConnected(e) {
    const pad = e.gamepad;
    if (!pad || pad.mapping !== 'standard') return;
    if (gamepadIndex === null && Number.isInteger(pad.index)) gamepadIndex = pad.index;
  }

  function onGamepadDisconnected(e) {
    if (gamepadIndex !== null && e.gamepad && e.gamepad.index !== gamepadIndex) return;
    gamepadIndex = null;
    releaseGamepadSources();
  }

  /**
   * A fresh press of one code: the actions bound to it. A zoom action goes first, and when the
   * scope takes it (scoped on a zoom gun), the weapon-slot actions on the same code are skipped:
   * a wheel tick then zooms and never switches weapons.
   */
  function pressCode(list) {
    let zoomed = false;
    for (const action of list) {
      if (action !== 'zoomIn' && action !== 'zoomOut') continue;
      if (ctx.game?.stepScopeZoom?.(action === 'zoomIn' ? 1 : -1) === true) zoomed = true;
    }
    for (const action of list) {
      if (action === 'zoomIn' || action === 'zoomOut') continue;
      if (zoomed && SLOT_ACTIONS.has(action)) continue;
      press(action);
    }
  }

  function onKeyDown(e) {
    if (inputBlocked) return;
    gesture();
    if (e.defaultPrevented || isEditable(e.target)) return;
    const code = e.code;
    useKeyboardMouse();
    const list = actionsOf(code);
    const fresh = !e.repeat && !heldCodes.has(code);
    if (list) heldCodes.add(code);
    if (refreshMode() !== 'game') {
      // Esc in a match with nothing open opens pause without a lock: before the first click, and
      // after a gamepad or a touch played. Locked, the browser takes the Esc (POINTER_LOCK below).
      if (code === 'Escape' && !e.repeat && !pointerLock.isLocked() && inMatchState() && !panelBlocking && !chatOpen) emitAction('pause', true);
      return;
    }
    if (list || code === 'Escape') e.preventDefault?.();
    if (!fresh) return;
    if (code === 'Escape') {
      // With the pointer locked the browser consumes Esc and drops the lock;
      // POINTER_LOCK then opens the pause menu. Only the unlocked case is ours.
      if (!pointerLock.isLocked()) emitAction('pause', true);
      return;
    }
    if (list) pressCode(list);
  }

  function releaseScoreboard() {
    if (!scoreboardDown) return;
    scoreboardDown = false;
    emitAction('scoreboard', false);
  }

  function releaseVoice() {
    if (!voiceDown) return;
    voiceDown = false;
    emitAction('voice', false);
  }

  function releaseCode(code) {
    heldCodes.delete(code);
    if (scoreboardDown && !isHeld('scoreboard')) releaseScoreboard();
    if (voiceDown && !isHeld('voice')) releaseVoice();
  }

  function onKeyUp(e) {
    releaseCode(e.code);
  }

  function nowMs() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  function noteTouch(e) {
    const kind = e && e.pointerType;
    const type = e && e.type;
    if (kind === 'touch' || kind === 'pen' || (typeof type === 'string' && type.startsWith('touch'))) {
      // A touch is a user gesture like a key or a click: it must unlock audio (FIRST_GESTURE),
      // or a phone that never touches a key or mouse stays silent for the whole match.
      gesture();
      lastTouchAt = nowMs();
      useTouch();
    }
  }

  /** A mouse event synthesized from a touch: it must not take the device or ask for the lock. */
  function compatibilityMouse(e) {
    if (e?.sourceCapabilities?.firesTouchEvents) return true;
    return nowMs() - lastTouchAt < MOUSE_AFTER_TOUCH_MS;
  }

  /**
   * A mouse click that counts as a canvas click: the canvas itself, or the touch layer covering it
   * (its zones and its buttons). Not the resume prompt: its own click handler asks for the lock, and
   * asking here too would send a second request while the first is pending.
   */
  function isPlayfieldClick(target) {
    if (target === canvas) return true;
    let node = target;
    while (node) {
      const list = node.classList;
      if (list && typeof list.contains === 'function' && (list.contains('hud-touch__zone') || list.contains('hud-touch__button'))) return true;
      node = node.parentElement || null;
    }
    return false;
  }

  function onMouseDown(e) {
    if (inputBlocked) return;
    gesture();
    if (compatibilityMouse(e)) return;
    useKeyboardMouse();
    if (!isPlayfieldClick(e.target)) return;
    if (refreshMode() !== 'game') {
      // The click that captures the mouse is not also a shot.
      if (inMatchState() && !panelBlocking && !chatOpen && !pointerLock.isLocked()) pointerLock.requestPointerLock();
      return;
    }
    e.preventDefault?.();
    // A press as the lock lands (a double click on the canvas or on RESUME, a click on "Resuming…" as the
    // cooldown ends): still the click that took the mouse, never a shot (7.7).
    if (pointerLock.isSettling()) return;
    const code = `Mouse${e.button | 0}`;
    const list = actionsOf(code);
    if (!list) return;
    const fresh = !heldCodes.has(code);
    heldCodes.add(code);
    if (fresh) pressCode(list);
  }

  function onMouseUp(e) {
    releaseCode(`Mouse${e.button | 0}`);
  }

  function dropMouseButtons() {
    for (const code of [...heldCodes]) if (code.startsWith('Mouse')) releaseCode(code);
  }

  function onMouseMove(e) {
    if (inputBlocked || compatibilityMouse(e)) return;
    if ((e.movementX || e.movementY) && (activeDevice !== 'kbm' || presumeTouch)) useKeyboardMouse();
    if (!pointerLock.isLocked() || mode !== 'game') return;
    const dx = e.movementX || 0;
    const dy = e.movementY || 0;
    lookX += dx;
    lookY += dy;
    lookMouseX += dx;
    lookMouseY += dy;
    if (dx || dy) events.emit(EV.GAME_INPUT, {});
  }

  function onWheel(e) {
    if (inputBlocked || refreshMode() !== 'game' || e.target !== canvas) return;
    e.preventDefault?.();
    if (!e.deltaY) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastWheelAt < WHEEL_GAP_MS) return;
    lastWheelAt = now;
    const list = actionsOf(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
    if (list) pressCode(list);
  }

  function onContextMenu(e) {
    e.preventDefault?.();
  }

  function onBlur() {
    // The lock went with the focus (it went just before this blur): no Esc, so no browser cooldown.
    pointerLock.noteBlur();
    heldCodes.clear();
    pressLatch = 0;
    sprintLatched = false;
    tacLatched = false;
    // No toggle latch, swallowed fire or un-consumed look survives the focus (CRITIQUE 13.7): a
    // press whose cmd was lost with the blur must not leave ADS/crouch/lean stuck on, FIRE swallowed,
    // or a look delta waiting, into the next focus.
    clearLatches();
    lookX = 0;
    lookY = 0;
    lookMouseX = 0;
    lookMouseY = 0;
    releaseScoreboard();
    releaseVoice();
    for (const [action, sources] of virtualSources) {
      for (const source of sources) setVirtualAction(source, action, false);
    }
    touchAutoSprint = false;
    // A pad button still held when focus returns stays quiet until released, as after an ad block.
    discardHeldPad = true;
  }

  // The page hidden without a blur (a phone's home switch, an OS overlay over the game): the same
  // cleanup, so nothing carries into the next focus (CRITIQUE 13.7).
  function onVisibility() {
    if (doc.visibilityState === 'hidden') onBlur();
  }

  function clockNow() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }
  win.addEventListener('keydown', onKeyDown);
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('mousedown', onMouseDown);
  win.addEventListener('mouseup', onMouseUp);
  win.addEventListener('pointerdown', noteTouch);
  win.addEventListener('pointerup', noteTouch);
  win.addEventListener('pointermove', noteTouch);
  win.addEventListener('touchstart', noteTouch);
  win.addEventListener('touchend', noteTouch);
  win.addEventListener('blur', onBlur);
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('gamepadconnected', onGamepadConnected);
  win.addEventListener('gamepaddisconnected', onGamepadDisconnected);
  doc.addEventListener('mousemove', onMouseMove);
  doc.addEventListener('pointerlockchange', pointerLock.onLockChange);
  doc.addEventListener('pointerlockerror', pointerLock.onLockChange);
  canvas?.addEventListener?.('wheel', onWheel, { passive: false });
  canvas?.addEventListener?.('contextmenu', onContextMenu);

  markDevice();

  const offs = [
    events.on(EV.UI_PANEL_CHANGED, (p) => {
      panelBlocking = !!(p && p.blocking);
      // A press waiting for the cooldown belongs to the panel it was made over (RESUME: the pause).
      pointerLock.setPanel((p && p.panel) || null);
      if (panelBlocking) pointerLock.exitPointerLock();
      refreshMode();
    }),
    events.on(EV.UI_CHAT_OPEN, (p) => {
      chatOpen = !!(p && p.open);
      if (chatOpen) pointerLock.dropAsk();
      refreshMode();
    }),
    events.on(EV.UI_REQUEST_POINTER_LOCK, () => {
      if (!inputBlocked && inMatchState() && activeDevice === 'kbm') pointerLock.requestPointerLock();
    }),
    events.on(EV.LOCAL_DIED, () => {
      clearLatches();
      sprintLatched = false;
      tacLatched = false;
    }),
    events.on(EV.LOCAL_SPAWNED, () => {
      clearLatches();
      sprintLatched = false;
      tacLatched = false;
    }),
    events.on(EV.APP_STATE, (p) => {
      refreshMode();
      if (!inMatchState()) pointerLock.dropAsk();
      // Into a match (from the loading screen): the press of PLAY or PLAY AGAIN is still a fresh user
      // activation when the load was quick, so the match takes the pointer by itself (one click from
      // Home to control). A stale one leaves the HUD's click-to-play for the round going live.
      const entering = (p?.state === 'preround' || p?.state === 'live') && p?.prev !== 'preround' && p?.prev !== 'live';
      if (entering && getDevice() === 'kbm' && !panelBlocking && !inputBlocked && win.navigator?.userActivation?.isActive) pointerLock.requestPointerLock();
    }),
    events.on(EV.SETTINGS_CHANGED, (p) => {
      if (p && p.key === 'bindings') {
        rebuild();
        heldCodes.clear();
      }
    }),
  ];

  /** Write a new bindings object through the settings (validated, persisted, announced). */
  function commit(next) {
    ctx.settings.set('bindings', next);
    rebuild();
  }

  return {
    /** Step 2 of the frame: settle the mode and run the dev override, if any. */
    update(frame) {
      pollGamepad(frame);
      refreshMode();
      if (inputBlocked) {
        overrideButtons = 0;
        lookX = 0;
        lookY = 0;
        lookMouseX = 0;
        lookMouseY = 0;
        return;
      }
      if (override) {
        const o = override(frame) || null;
        overrideButtons = o ? o.buttons | 0 : 0;
        if (o && mode === 'game') {
          lookX += o.dx || 0;
          lookY += o.dy || 0;
          lookMouseX += o.dx || 0;
          lookMouseY += o.dy || 0;
          setSlot(cmdSlot(o.slot));
        }
      }
    },
    getMode: () => mode,
    /** 'kbm' | 'touch' | 'gamepad': the device driving now (a touch screen nobody has used yet is 'touch'). */
    getDevice,
    isTouchEnabled: () => touchEnabled,
    setTouchMove(x, y, sprint) {
      if (!touchEnabled || inputBlocked) return;
      const live = x < -0.18 || x > 0.18 || y < -0.18 || y > 0.18 || !!sprint;
      if (live) useTouch();
      setVirtualAction('touch:move', 'forward', y < -0.18);
      setVirtualAction('touch:move', 'back', y > 0.18);
      setVirtualAction('touch:move', 'left', x < -0.18);
      setVirtualAction('touch:move', 'right', x > 0.18);
      touchAutoSprint = !!sprint;
    },
    addTouchLook(dx, dy) {
      if (!touchEnabled || inputBlocked) return;
      if (dx || dy) useTouch();
      if (activeDevice !== 'touch') return;
      const delta = touchLookDelta(dx, dy, ctx.settings.get('touchSensitivity') || 1);
      lookX += delta.dx;
      lookY += delta.dy;
      if ((dx || dy) && mode === 'game') events.emit(EV.GAME_INPUT, {});
    },
    setTouchButton(action, down, pointerId = 'button') {
      if (!touchEnabled || inputBlocked) return;
      if (down) useTouch();
      setVirtualAction(`touch:${pointerId}`, action, !!down);
    },
    /** Bits held now OR pressed since the previous call; 0 outside 'game' mode. */
    getButtons() {
      if (inputBlocked) {
        pressLatch = 0;
        return 0;
      }
      if (mode !== 'game') {
        pressLatch = 0;
        tacSent = false;
        return 0;
      }
      if (override) {
        tacSent = (overrideButtons & BUTTON.TAC_SPRINT) !== 0;
        return overrideButtons;
      }
      const bits = heldBits() | pressLatch;
      pressLatch = 0;
      tacSent = (bits & BUTTON.TAC_SPRINT) !== 0;
      return bits;
    },
    /**
     * @param {{dx:number, dy:number}} out look counts since the last call (dy > 0 = moved down);
     * `mouseDx`/`mouseDy` are the mouse-sourced part of them, so the mouse sensitivity setting
     * scales that part only, never a touch drag or a right stick (9.3; CRITIQUE 10.1).
     */
    consumeLook(out) {
      out.dx = !inputBlocked && mode === 'game' ? lookX : 0;
      out.dy = !inputBlocked && mode === 'game' ? lookY : 0;
      out.mouseDx = !inputBlocked && mode === 'game' ? lookMouseX : 0;
      out.mouseDy = !inputBlocked && mode === 'game' ? lookMouseY : 0;
      lookX = 0;
      lookY = 0;
      lookMouseX = 0;
      lookMouseY = 0;
      return out;
    },
    getDesiredSlot: () => desiredSlot,
    /** 0, 1 or KNIFE_SLOT; anything else is the primary (cmdSlot). */
    setDesiredSlot(slot) {
      setSlot(cmdSlot(slot));
    },
    /**
     * Death and spawn (game code): the primary in the hands and the sidearm behind `swap`, as on a
     * fresh spawn, whatever was held before (a knife held at death must not come back on Q).
     */
    resetSlots() {
      desiredSlot = 0;
      lastSlot = 1;
    },
    isPointerLocked: () => pointerLock.isLocked(),
    setBlocked(blocked) {
      inputBlocked = !!blocked;
      if (inputBlocked) {
        pointerLock.dropAsk();
        heldCodes.clear();
        clearLatches();
        sprintLatched = false;
        tacLatched = false;
        pressLatch = 0;
        lookX = 0;
        lookY = 0;
        lookMouseX = 0;
        lookMouseY = 0;
        touchAutoSprint = false;
        releaseGamepadSources();
        releaseTouchSources();
        releaseScoreboard();
        discardHeldPad = true;
      }
      refreshMode();
    },
    requestPointerLock: pointerLock.requestPointerLock,
    exitPointerLock: pointerLock.exitPointerLock,
    /** A press's lock is waiting for the browser's cooldown or for the browser's answer (7.7). */
    isLockPending: () => pointerLock.isPending(),
    /** The held scoreboard; any other action: held in play ('game' mode), by a key, a pad or touch. */
    isDown: (action) => (action === 'scoreboard' ? scoreboardDown : mode === 'game' && isHeld(action)),
    /**
     * Every action with its current keys, in display order, plus the two
     * fixed ones (look, pause). `keys` are labels, `codes` the raw codes.
     */
    getBindings() {
      const conflicts = bindingConflicts(bindings);
      const rows = ACTIONS.map((def) => ({
        action: def.action,
        label: def.label,
        note: def.note || '',
        group: def.group,
        rebindable: true,
        codes: (bindings[def.action] || []).slice(),
        keys: (bindings[def.action] || []).map(keyLabel),
        alsoOn: (conflicts[def.action] || []).map((id) => actionDef(id).label),
      }));
      rows.splice(4, 0, { action: 'look', label: 'Look', note: '', group: 'move', rebindable: false, codes: [], keys: ['Mouse'], alsoOn: [] });
      rows.push({ action: 'pause', label: 'Pause', note: '', group: 'ui', rebindable: false, codes: ['Escape'], keys: ['Esc'], alsoOn: [] });
      return rows;
    },
    /** Label of the first key bound to an action ('' when unbound): HUD hints. */
    keyFor(action) {
      if (action === 'pause') return 'Esc';
      const code = (bindings[action] || [])[0];
      return code ? keyLabel(code) : '';
    },
    keyLabel,
    isBindableCode,
    /**
     * Bind `code` to `action` in slot `index` (0 or 1). Other actions keep
     * the code: one key may serve two actions (the panel warns about it).
     * @returns {string[]} the other actions that also have the code
     */
    setBinding(action, index, code) {
      if (!actionDef(action) || !isBindableCode(code, action)) return [];
      const next = cleanBindings(bindings);
      const alsoOn = Object.keys(next).filter((id) => id !== action && next[id].includes(code));
      const list = next[action].filter((c) => c !== code);
      const slot = Math.max(0, Math.min(MAX_KEYS_PER_ACTION - 1, index | 0));
      if (slot < list.length) list[slot] = code;
      else list.push(code);
      next[action] = list.slice(0, MAX_KEYS_PER_ACTION);
      commit(next);
      return alsoOn;
    },
    clearBinding(action, index) {
      if (!actionDef(action)) return;
      const next = cleanBindings(bindings);
      next[action].splice(index | 0, 1);
      commit(next);
    },
    resetBindings() {
      commit(defaultBindings());
    },
    /** Dev: fn(frame) -> { buttons, dx, dy, slot } replaces the devices (botplay). */
    setOverride(fn) {
      override = typeof fn === 'function' ? fn : null;
      overrideButtons = 0;
      refreshMode();
    },
    dispose() {
      releaseVoice();
      pointerLock.cancelAsk();
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('mousedown', onMouseDown);
      win.removeEventListener('mouseup', onMouseUp);
      win.removeEventListener('pointerdown', noteTouch);
      win.removeEventListener('pointerup', noteTouch);
      win.removeEventListener('pointermove', noteTouch);
      win.removeEventListener('touchstart', noteTouch);
      win.removeEventListener('touchend', noteTouch);
      win.removeEventListener('blur', onBlur);
      doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('gamepadconnected', onGamepadConnected);
      win.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
      doc.removeEventListener('mousemove', onMouseMove);
      doc.removeEventListener('pointerlockchange', pointerLock.onLockChange);
      doc.removeEventListener('pointerlockerror', pointerLock.onLockChange);
      canvas?.removeEventListener?.('wheel', onWheel);
      canvas?.removeEventListener?.('contextmenu', onContextMenu);
      for (const off of offs) off();
      if (docRoot && docRoot.dataset) delete docRoot.dataset.input;
    },
  };
}
