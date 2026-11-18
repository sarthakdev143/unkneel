import { h, svg } from '../ui/hud/util.js';
import { joystickVector } from './math.js';

const TOUCH_BUTTONS = [
  ['fire', 'Fire', 'fire-left'], ['fire', 'Fire', 'fire'],
  ['ads', 'Aim down sights', 'ads'], ['jump', 'Jump', 'jump'], ['crouch', 'Crouch', 'crouch'], ['reload', 'Reload', 'reload'],
  ['swap', 'Swap weapon', 'swap-target'], ['melee', 'Knife', 'melee'], ['tactical', 'Tactical grenade', 'tactical'], ['lethal', 'Lethal grenade', 'lethal'],
  ['leanLeft', 'Lean left', 'lean-left'], ['leanRight', 'Lean right', 'lean-right'], ['scoreboard', 'Scoreboard', 'scoreboard'], ['pause', 'Pause', 'pause'],
];

const TOUCH_GLYPHS = {
  fire: [
    ['circle', { cx: 12, cy: 12, r: 6 }],
    ['path', { d: 'M12 2v4m0 12v4M2 12h4m12 0h4' }],
    ['circle', { cx: 12, cy: 12, r: 1 }],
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
    ['path', { d: 'M9 7h6v2a6 6 0 1 1-6 0V7Z' }],
    ['path', { d: 'M10 7V4h4v3m-2-3V2h4l2 2' }],
  ],
  lethal: [
    ['path', { d: 'M9 7h6v2a6 6 0 1 1-6 0V7Z' }],
    ['path', { d: 'M10 7V4h4v3m-2-3V2h4l2 2' }],
    ['path', { d: 'M8 13h8' }],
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
};

function addGlyph(button, action) {
  if (action === 'swap') return;
  const icon = svg('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }, button);
  for (const [tag, attrs] of TOUCH_GLYPHS[action]) svg(tag, attrs, icon);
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
  for (const [action, label, position] of TOUCH_BUTTONS) {
    const button = h('button', `hud-touch__button hud-touch__button--${position}`, controls);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-touch-action', action);
    addGlyph(button, action);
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

  function onPointerDown(e) {
    if (!shown) return;
    e.preventDefault();
    requestImmersive();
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
        root.style.setProperty('--touch-scale', String(size / 64));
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
