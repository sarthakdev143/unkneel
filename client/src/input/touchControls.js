import { h } from '../ui/hud/util.js';
import { joystickVector } from './math.js';

const TOUCH_BUTTONS = [
  ['fire', 'FIRE'], ['ads', 'ADS'], ['jump', 'JUMP'], ['reload', 'RELOAD'], ['crouch', 'CROUCH'],
  ['swap', 'SWAP'], ['melee', 'KNIFE'], ['tactical', 'TACT'], ['lethal', 'LETHAL'],
  ['leanLeft', 'LEAN L'], ['leanRight', 'LEAN R'], ['scoreboard', 'SCORE'], ['pause', 'PAUSE'],
];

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
  const buttons = new Map();
  for (const [action, label] of TOUCH_BUTTONS) {
    const button = h('button', 'hud-touch__button', controls, label);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-touch-action', action);
    buttons.set(action, button);
  }
  const rotate = h('div', 'hud-touch__rotate', root, 'ROTATE YOUR DEVICE');
  rotate.setAttribute('aria-live', 'polite');

  /** @type {Map<number, any>} */
  const pointers = new Map();
  let movePointer = null;
  let shown = false;
  let immersiveRequested = false;
  let lastSize = 0;
  let lastOpacity = -1;

  function requestImmersive() {
    if (immersiveRequested) return;
    immersiveRequested = true;
    try {
      const result = ctx.dom.app?.requestFullscreen?.();
      result?.catch?.(() => {});
    } catch {
      // Fullscreen is optional and can be refused by the browser.
    }
    try {
      const result = ctx.dom.app?.ownerDocument?.defaultView?.screen?.orientation?.lock?.('landscape');
      result?.catch?.(() => {});
    } catch {
      // Orientation locking is not supported on every mobile browser.
    }
  }

  function stopPointers() {
    for (const [id, pointer] of pointers) {
      if (pointer.action) {
        input.setTouchButton?.(pointer.action, false, id);
        const button = buttons.get(pointer.action);
        button?.classList.remove('is-down');
        button?.setAttribute('aria-pressed', 'false');
      }
    }
    pointers.clear();
    movePointer = null;
    joystick.classList.add('is-hidden');
    input.setTouchMove?.(0, 0, false);
  }

  function onPointerDown(e) {
    if (!shown) return;
    e.preventDefault();
    requestImmersive();
    const button = e.target.closest?.('[data-touch-action]');
    const id = e.pointerId;
    if (button) {
      const action = button.getAttribute('data-touch-action');
      pointers.set(id, { type: 'button', action, lastX: e.clientX, lastY: e.clientY });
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

  function onPointerEnd(e) {
    const pointer = pointers.get(e.pointerId);
    if (!pointer) return;
    e.preventDefault();
    pointers.delete(e.pointerId);
    if (pointer.action) {
      input.setTouchButton?.(pointer.action, false, e.pointerId);
      const button = buttons.get(pointer.action);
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
  root.addEventListener('pointerup', onPointerEnd, { passive: false });
  root.addEventListener('pointercancel', onPointerEnd, { passive: false });
  root.addEventListener('lostpointercapture', onPointerEnd);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  win.addEventListener?.('blur', stopPointers);

  return {
    update() {
      const next = input.isTouchEnabled?.() === true && input.getMode?.() === 'game' &&
        (ctx.app.getState() === 'preround' || ctx.app.getState() === 'live');
      if (next !== shown) {
        shown = next;
        hud.root.classList.toggle('is-touch', shown);
        root.classList.toggle('is-hidden', !shown);
        if (!shown) stopPointers();
      }
      const size = ctx.settings.get('touchButtonSize') ?? 64;
      const opacity = ctx.settings.get('touchButtonOpacity') ?? 0.72;
      if (size !== lastSize) {
        lastSize = size;
        root.style.setProperty('--touch-size', `${size}px`);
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
      root.removeEventListener('pointerup', onPointerEnd);
      root.removeEventListener('pointercancel', onPointerEnd);
      root.removeEventListener('lostpointercapture', onPointerEnd);
      win.removeEventListener?.('blur', stopPointers);
      root.remove();
    },
  };
}
