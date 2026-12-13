import { EV } from '../../../shared/events.js';
import { VENDING_MACHINES } from '../../../shared/constants.js';
import { h, svg } from '../ui/hud/util.js';
import { joystickVector } from './math.js';

const TOUCH_BUTTONS = [
  ['fire', 'Fire (left hand)', 'fire-left'], ['fire', 'Fire', 'fire'],
  ['ads', 'Aim down sights', 'ads'], ['jump', 'Jump', 'jump'], ['crouch', 'Crouch', 'crouch'], ['reload', 'Reload', 'reload'],
  ['melee', 'Knife', 'melee'], ['tactical', 'Tactical', 'tactical'], ['lethal', 'Frag', 'lethal'],
  ['leanLeft', 'Lean left', 'lean-left'], ['leanRight', 'Lean right', 'lean-right'], ['scoreboard', 'Scoreboard', 'scoreboard'], ['pause', 'Pause', 'pause'],
  // Chat on touch (core/input press() already routes chat_all to INPUT_ACTION; the layer hides while chat is open).
  ['chat_all', 'Chat', 'chat'],
  // The contextual ping (same INPUT_ACTION routing): one slot left of chat in the top cluster.
  ['ping', 'Ping', 'ping'],
  // Graveyard vending (M14): the contextual Interact, shown only within hint range of a machine.
  ['interact', 'Vending', 'interact'],
];

/**
 * One icon per action, drawn on a 24-unit grid (CONTRACT 7.8). Fire is a round and aim is the
 * sight, so the two never read as the same crosshair; the left Fire draws the same round (it is
 * the same action) and its name says which hand. The tactical is a canister with its flash, the
 * lethal a frag.
 */
export const TOUCH_GLYPHS = {
  fire: [
    ['path', { d: 'M12 2.5c1.9 1.5 2.9 3.8 2.9 6.6V13H9.1V9.1c0-2.8 1-5.1 2.9-6.6Z' }],
    ['path', { d: 'M8.6 13h6.8v6.4H8.6Z' }],
    ['path', { d: 'M7.6 21.6h8.8' }],
  ],
  ads: [
    ['circle', { cx: 12, cy: 12, r: 8 }],
    ['circle', { cx: 12, cy: 12, r: 3 }],
    ['path', { d: 'M12 1v4m0 14v4M1 12h4m14 0h4' }],
  ],
  jump: [['path', { d: 'M5 14l7-7 7 7M12 7v11' }]],
  crouch: [['path', { d: 'M5 10l7 7 7-7M12 17V6' }]],
  reload: [
    ['path', { d: 'M20 11a8 8 0 1 0 1 4' }],
    ['path', { d: 'M20 4v7h-7' }],
  ],
  melee: [['path', { d: 'M5 19 18 6l3-1-1 3L7 21l-2-2Zm7-7 3 3' }]],
  tactical: [
    ['path', { d: 'M9 10h6v11.5H9Z' }],
    ['path', { d: 'M10.3 10V8h3.4v2M9 14h6M9 17.5h6' }],
    ['path', { d: 'M12 1.6v3M6.4 3.4l1.8 2.1M17.6 3.4l-1.8 2.1' }],
  ],
  lethal: [
    ['path', { d: 'M12 8.4c3.5 0 5.9 2.9 5.9 6.6s-2.4 6.6-5.9 6.6-5.9-2.9-5.9-6.6 2.4-6.6 5.9-6.6Z' }],
    ['path', { d: 'M6.4 13.2h11.2M6.4 16.8h11.2M12 8.4v13.2' }],
    ['path', { d: 'M10.4 8.6V6.4h3.2v2.2M13.6 6.6l3.3-2.4' }],
  ],
  leanLeft: [['path', { d: 'm19 5-11 7 11 7M9 12H4m0 0 4-4m-4 4 4 4' }]],
  leanRight: [['path', { d: 'm5 5 11 7-11 7m6-7h9m0 0-4-4m4 4-4 4' }]],
  scoreboard: [
    ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ['path', { d: 'M8 8h9M8 12h9M8 16h9' }],
    ['circle', { cx: 6, cy: 8, r: 0.5 }],
    ['circle', { cx: 6, cy: 12, r: 0.5 }],
    ['circle', { cx: 6, cy: 16, r: 0.5 }],
  ],
  pause: [['path', { d: 'M8 5v14M16 5v14' }]],
  // Chat is a speech bubble with its tail and two lines; swap is two opposed arrows (the legend
  // glyph the controls card no longer lists; kept so touchGlyph('swap') still draws).
  chat_all: [
    ['path', { d: 'M4 4h16v11H9.5L4 19V4Z' }],
    ['path', { d: 'M8 8.5h8M8 12h5' }],
  ],
  swap: [['path', { d: 'M7 8h10M14.5 4.5 18 8l-3.5 3.5M17 16H7M9.5 12.5 6 16l3.5 3.5' }]],
  // Ping is the world marker's diamond with its heart: where you look is where it lands.
  ping: [
    ['path', { d: 'M12 2.8 19 10l-7 7.2L5 10Z' }],
    ['circle', { cx: 12, cy: 10, r: 2.2 }],
    ['path', { d: 'M12 17.2V21' }],
  ],
  // Interact is the vending cabinet: a box, its lit window and its delivery slot.
  interact: [
    ['rect', { x: 6, y: 3, width: 12, height: 18, rx: 1.5 }],
    ['path', { d: 'M9.5 6.5h5v3.5h-5zM9.5 14h5M12 17.5h.01' }],
  ],
};

/**
 * The weapon-slot hit areas: one invisible target per weapon card (primary, secondary, knife),
 * laid over the card by placeSlots(). Their actions are the keyboard's own weapon1/2/3, so a tap
 * reaches input.setTouchButton -> press() -> setSlot exactly as the Digit1/2/3 keys do.
 */
const SLOT_BUTTONS = [
  ['weapon1', 'Primary weapon'], ['weapon2', 'Secondary weapon'], ['weapon3', 'Knife'],
];

/** A new <svg> drawing the icon of a touch action (the buttons, and the controls card's legend). */
export function touchGlyph(action, parent = null) {
  const icon = svg('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }, parent);
  for (const [tag, attrs] of TOUCH_GLYPHS[action] || []) svg(tag, attrs, icon);
  return icon;
}

function addGlyph(button, action) {
  touchGlyph(action, button);
}

/** A phone held upright, a turning arrow, the phone on its side. */
const ROTATE_ICON = [
  ['rect', { x: 5, y: 12, width: 13, height: 22, rx: 2, opacity: '0.45' }],
  ['rect', { x: 17, y: 25, width: 26, height: 14, rx: 2 }],
  ['path', { d: 'M38.5 29.5v4' }],
  ['path', { d: 'M13 7.5c7-4 16-2.6 21.5 4.2' }],
  ['path', { d: 'm35.8 6.6-1.2 5.2-5.1-1.4' }],
];

function rotateIcon(parent) {
  const icon = svg('svg', {
    class: 'hud-touch__rotate-icon',
    viewBox: '0 0 48 44',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.4',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }, parent);
  for (const [tag, attrs] of ROTATE_ICON) svg(tag, attrs, icon);
  return icon;
}

export function createTouchControls(hud) {
  const { ctx } = hud;
  const input = ctx.input;
  const win = ctx.dom.app?.ownerDocument?.defaultView || globalThis.window;
  const root = h('div', 'hud-touch is-hidden', hud.root);
  const moveZone = h('div', 'hud-touch__zone hud-touch__move-zone', root);
  const lookZone = h('div', 'hud-touch__zone hud-touch__look-zone', root);
  const joystick = h('div', 'hud-touch__joystick is-hidden', root);
  h('i', 'hud-touch__ring', joystick);
  const knob = h('i', 'hud-touch__knob', joystick);
  const controls = h('div', 'hud-touch__controls', root);
  let interactBtn = null;
  for (const [action, label, position] of TOUCH_BUTTONS) {
    const button = h('button', `hud-touch__button hud-touch__button--${position}`, controls);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-touch-action', action);
    addGlyph(button, action);
    if (action === 'interact') interactBtn = button;
  }
  // The weapon-slot hit areas carry no glyph: the card under each one draws the weapon.
  const slotButtons = SLOT_BUTTONS.map(([action, label]) => {
    const button = h('button', 'hud-touch__button hud-touch__button--weapon-slot', controls);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-touch-action', action);
    return button;
  });
  // Portrait (hudTouch.css): a cover over the whole match, the turn-the-phone icon and one line.
  // A tap on it is a touch like any other, so its pointerup asks for fullscreen and the landscape
  // lock (which turns an Android phone by itself). Its pause button is the way out for a phone
  // whose rotation is locked.
  const rotate = h('div', 'hud-touch__rotate', root);
  rotate.setAttribute('aria-live', 'polite');
  rotateIcon(rotate);
  h('div', 'hud-touch__rotate-line', rotate, 'Turn your phone sideways to play');
  // A phone whose rotation is locked (or a player who simply prefers portrait): "Play anyway"
  // sets the session flag (is-portrait-ok, on this layer and the document) that hudTouch.css
  // reads to lift the cover. Handled in onPointerDown below, before any look/move zone.
  const playAnyway = h('button', 'hud-touch__rotate-anyway', rotate, 'Play anyway');
  playAnyway.type = 'button';
  const coverPause = h('button', 'hud-touch__button hud-touch__button--pause hud-touch__rotate-pause', rotate);
  coverPause.type = 'button';
  coverPause.setAttribute('aria-label', 'Pause');
  coverPause.setAttribute('aria-pressed', 'false');
  coverPause.setAttribute('data-touch-action', 'pause');
  addGlyph(coverPause, 'pause');

  /** @type {Map<number, any>} */
  const pointers = new Map();
  let movePointer = null;
  let shown = false;
  let panelBlocking = false;
  let chatOpen = false;
  /** The player chose "Play anyway" in portrait: the cover stays lifted for this session. */
  let portraitOk = false;
  /** placeSlots() is work (the card rects): it runs only when one of these says the weapon panel moved. */
  let slotsDirty = true;
  let lastHudSizeVars = '';
  let slotsObserver = null;
  // Set only after fullscreen succeeds. A refusal leaves it clear so the next gesture retries.
  let immersiveRequested = false;
  let fullscreenPending = false;
  let lastSize = 0;
  let lastOpacity = -1;
  /** The last placed rect of each slot target (width, height, left, top), per SLOT_BUTTONS order. */
  const slotPlaced = SLOT_BUTTONS.map(() => ({ w: -1, h: -1, l: -1, t: -1 }));
  const fullscreenDoc = ctx.dom.app?.ownerDocument || null;

  hud.on?.(EV.UI_PANEL_CHANGED, (p) => {
    panelBlocking = !!(p && p.blocking);
  });
  hud.on?.(EV.UI_CHAT_OPEN, (p) => {
    chatOpen = !!(p && p.open);
  });

  function lockLandscape() {
    try {
      const result = fullscreenDoc?.defaultView?.screen?.orientation?.lock?.('landscape');
      result?.catch?.(() => {});
    } catch {
      // Orientation locking is not supported on every mobile browser.
    }
  }

  function onFullscreenChange() {
    if (fullscreenDoc?.fullscreenElement) {
      immersiveRequested = true;
      fullscreenPending = false;
      lockLandscape();
    } else {
      immersiveRequested = false;
      fullscreenPending = false;
    }
  }

  function requestImmersive() {
    // CrazyGames provides fullscreen itself and prohibits a game's own (9.14).
    if (immersiveRequested || fullscreenPending || ctx.portal?.name === 'crazygames') return;
    const ask = ctx.dom.app?.requestFullscreen;
    if (typeof ask !== 'function') return;
    let result;
    try {
      result = ask.call(ctx.dom.app);
    } catch {
      return;
    }
    if (result && typeof result.then === 'function') {
      fullscreenPending = true;
      result.then(() => {
        fullscreenPending = false;
        immersiveRequested = true;
      }, () => {
        fullscreenPending = false;
      });
      return;
    }
    if (fullscreenDoc?.fullscreenElement) immersiveRequested = true;
  }

  function stopPointers() {
    for (const [id, pointer] of pointers) {
      if (pointer.action) {
        input.setTouchButton?.(pointer.action, false, id);
        const button = pointer.button;
        button?.classList.remove('is-down');
        button?.setAttribute('aria-pressed', 'false');
      }
    }
    pointers.clear();
    movePointer = null;
    joystick.classList.add('is-hidden');
    input.setTouchMove?.(0, 0, false);
  }

  // A mouse on a tablet or a touchscreen laptop must reach the canvas. Touch and pen stay here.
  function mousePointer(e) {
    return e.pointerType === 'mouse';
  }

  function playAnywayNow() {
    if (portraitOk) return;
    portraitOk = true;
    root.classList.add('is-portrait-ok');
    hud.root.classList?.add?.('is-portrait-ok');
    const doc = ctx.dom.app?.ownerDocument;
    try {
      doc?.body?.classList?.add?.('is-portrait-ok');
    } catch {
      // A document without a body (a test fake): the layer's own class above is the gate.
    }
  }
  playAnyway.addEventListener?.('click', playAnywayNow);

  function onPointerDown(e) {
    if (!shown || mousePointer(e)) return;
    e.preventDefault();
    if (e.target.closest?.('.hud-touch__rotate-anyway')) {
      playAnywayNow();
      return;
    }
    const button = e.target.closest?.('[data-touch-action]');
    const id = e.pointerId;
    if (button) {
      const action = button.getAttribute('data-touch-action');
      pointers.set(id, { type: 'button', action, button, lastX: e.clientX, lastY: e.clientY });
      button.classList.add('is-down');
      button.setAttribute('aria-pressed', 'true');
      input.setTouchButton?.(action, true, id);
      button.setPointerCapture?.(id);
      return;
    }
    if (e.target.closest?.('.hud-touch__move-zone') && movePointer === null) {
      const size = lastSize || 64;
      const radius = size * 0.68;
      const visualRadius = size * 0.85;
      const centerX = Math.max(visualRadius + 8, Math.min(e.clientX, win.innerWidth / 2 - visualRadius - 8));
      const centerY = Math.max(visualRadius + 8, Math.min(e.clientY, win.innerHeight - visualRadius - 8));
      movePointer = id;
      pointers.set(id, { type: 'move', x: e.clientX, y: e.clientY, radius });
      joystick.style.transform = `translate3d(${centerX}px,${centerY}px,0) translate(-50%,-50%)`;
      knob.style.transform = 'translate(-50%,-50%)';
      joystick.classList.remove('is-hidden');
      e.target.setPointerCapture?.(id);
      return;
    }
    if (e.target.closest?.('.hud-touch__look-zone')) {
      pointers.set(id, { type: 'look', lastX: e.clientX, lastY: e.clientY });
      e.target.setPointerCapture?.(id);
    }
  }

  function onPointerMove(e) {
    if (mousePointer(e)) return;
    const pointer = pointers.get(e.pointerId);
    if (!pointer) return;
    e.preventDefault();
    if (pointer.type === 'move') {
      const vector = joystickVector(e.clientX - pointer.x, e.clientY - pointer.y, pointer.radius);
      knob.style.transform = `translate(-50%,-50%) translate3d(${vector.x * pointer.radius}px,${vector.y * pointer.radius}px,0)`;
      input.setTouchMove?.(vector.x, vector.y, vector.sprint);
    } else if (pointer.type === 'look' || pointer.action === 'fire') {
      input.addTouchLook?.(e.clientX - pointer.lastX, e.clientY - pointer.lastY);
    }
    pointer.lastX = e.clientX;
    pointer.lastY = e.clientY;
  }

  function onPointerUp(e) {
    if (mousePointer(e)) return;
    requestImmersive();
    onPointerEnd(e);
  }

  function onTouchEnd() {
    requestImmersive();
  }

  function onPointerEnd(e) {
    if (mousePointer(e)) return;
    const pointer = pointers.get(e.pointerId);
    if (!pointer) return;
    e.preventDefault();
    pointers.delete(e.pointerId);
    if (pointer.action) {
      input.setTouchButton?.(pointer.action, false, e.pointerId);
      const button = pointer.button;
      button?.classList.remove('is-down');
      button?.setAttribute('aria-pressed', 'false');
    }
    if (pointer.type === 'move') {
      movePointer = null;
      joystick.classList.add('is-hidden');
      knob.style.transform = 'translate(-50%,-50%)';
      input.setTouchMove?.(0, 0, false);
    }
  }

  root.addEventListener('pointerdown', onPointerDown, { passive: false });
  root.addEventListener('pointermove', onPointerMove, { passive: false });
  root.addEventListener('pointerup', onPointerUp, { passive: false });
  root.addEventListener('pointercancel', onPointerEnd, { passive: false });
  root.addEventListener('lostpointercapture', onPointerEnd);
  root.addEventListener('touchend', onTouchEnd, { passive: false });
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  win.addEventListener?.('blur', stopPointers);
  fullscreenDoc?.addEventListener?.('fullscreenchange', onFullscreenChange);

  function onResize() {
    slotsDirty = true;
  }
  win.addEventListener?.('resize', onResize);

  /**
   * Place each weapon-slot target over its card. Costs the cards' rects, so update() calls it
   * only when slotsDirty (shown again, the touch size or a HUD size var changed, a resize, or
   * the weapon panel itself resized under a ResizeObserver on the panel — the anchor this file
   * has always read). Returns false while there are no cards to measure yet, which keeps the
   * dirty flag set for the next frame. Each target is its card plus 6 px on every side.
   */
  function placeSlots() {
    const weapon = hud.root.querySelector?.('.hud-weapon');
    if (!weapon) return false;
    if (typeof hud.root.getBoundingClientRect !== 'function') return false;
    if (!slotsObserver && typeof ResizeObserver === 'function') {
      try {
        slotsObserver = new ResizeObserver(() => {
          slotsDirty = true;
        });
        slotsObserver.observe(weapon);
      } catch {
        slotsObserver = null;
      }
    }
    const cards = hud.root.querySelectorAll?.('.hud-weapon__card');
    if (!cards || cards.length !== slotButtons.length) return false;
    const rootRect = hud.root.getBoundingClientRect();
    if (!rootRect) return false;
    for (let i = 0; i < slotButtons.length; i++) {
      const card = [...cards].find((c) => c.getAttribute?.('data-slot') === String(i)) || cards[i];
      if (typeof card.getBoundingClientRect !== 'function') return false;
      const rect = card.getBoundingClientRect();
      if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
      const width = Math.round(rect.width + 12);
      const height = Math.round(rect.height + 12);
      const left = Math.round((rect.left - (rootRect.left || 0)) + rect.width / 2);
      const top = Math.round((rect.top - (rootRect.top || 0)) + rect.height / 2);
      const placed = slotPlaced[i];
      if (width === placed.w && height === placed.h && left === placed.l && top === placed.t) continue;
      placed.w = width;
      placed.h = height;
      placed.l = left;
      placed.t = top;
      const button = slotButtons[i];
      button.style.width = `${width}px`;
      button.style.height = `${height}px`;
      button.style.left = `${left}px`;
      button.style.top = `${top}px`;
      button.style.bottom = 'auto';
      button.style.transform = 'translate(-50%, -50%)';
    }
    return true;
  }

  return {
    update() {
      const state = ctx.app.getState();
      const inMatch = state === 'preround' || state === 'live';
      const dead = hud.root.classList.contains('is-dead');
      // Shown before the first touch, so that touch can become the last-used device.
      // Hidden while dead so the death card's buttons stay clickable.
      const next = input.isTouchEnabled?.() === true && inMatch && !dead && !panelBlocking && !chatOpen;
      if (next !== shown) {
        shown = next;
        hud.root.classList.toggle('is-touch', shown);
        root.classList.toggle('is-hidden', !shown);
        if (!shown) stopPointers();
        else slotsDirty = true;
      }
      // The Interact button exists only at a Graveyard machine (hint range 3.2 m); there is
      // deliberately no touch revive button — reviving is the automatic proximity channel.
      if (interactBtn) {
        const st = ctx.game?.getLocalState?.();
        let near = false;
        if (st && st.alive && ctx.game?.getZombiesState?.()) {
          for (const m of VENDING_MACHINES) {
            const [ax, ay, az] = m.anchor;
            if ((st.x - ax) ** 2 + (st.y - ay) ** 2 + (st.z - az) ** 2 <= 3.2 * 3.2) { near = true; break; }
          }
        }
        interactBtn.classList.toggle('is-hidden', !near);
      }
      const size = ctx.settings.get('touchButtonSize') ?? 64;
      const opacity = ctx.settings.get('touchButtonOpacity') ?? 0.72;
      // The HUD size vars move the weapon panel without any touch setting changing: reading the
      // two custom properties costs no layout, unlike the rects placeSlots() would spend.
      const hudSizeVars = `${hud.root.style?.getPropertyValue?.('--hud-size') || ''}|${hud.root.style?.getPropertyValue?.('--hud-k') || ''}`;
      if (hudSizeVars !== lastHudSizeVars) {
        lastHudSizeVars = hudSizeVars;
        slotsDirty = true;
      }
      if (size !== lastSize) slotsDirty = true;
      if (shown && slotsDirty && placeSlots()) slotsDirty = false;
      if (size !== lastSize) {
        lastSize = size;
        root.style.setProperty('--touch-size', `${size}px`);
        root.style.setProperty('--touch-scale', String(size / 64));
        // The HUD's top-right corner (the kill feed) steps around the buttons by the same factor.
        hud.root.style.setProperty('--touch-scale', String(size / 64));
      }
      if (opacity !== lastOpacity) {
        lastOpacity = opacity;
        root.style.setProperty('--touch-opacity', String(opacity));
      }
    },
    dispose() {
      stopPointers();
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', onPointerUp);
      root.removeEventListener('pointercancel', onPointerEnd);
      root.removeEventListener('lostpointercapture', onPointerEnd);
      root.removeEventListener('touchend', onTouchEnd);
      win.removeEventListener?.('blur', stopPointers);
      win.removeEventListener?.('resize', onResize);
      slotsObserver?.disconnect?.();
      slotsObserver = null;
      fullscreenDoc?.removeEventListener?.('fullscreenchange', onFullscreenChange);
      root.remove();
    },
  };
}
