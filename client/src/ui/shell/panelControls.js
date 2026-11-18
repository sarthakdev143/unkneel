// Controls (CONTRACT 9.12): every action with its two key slots, rebindable.
// Click a slot, then press a key, a mouse button or turn the wheel; Esc
// cancels, Backspace / Delete clears the slot. A key that already serves
// another action is allowed: both rows warn, and each key cap has a remove
// button. Bindings live in the `bindings` setting and are applied by
// ctx.input at once.

import { EV } from '../../../../shared/events.js';
import { h } from './dom.js';
import { button } from './controls.js';
import { dialog, kicker } from './frame.js';

// Four columns, one section each (the Controls panel must fit 1366 x 657 without a scrollbar): the
// weapon-slot, cycling and zoom actions get a section of their own.
const WEAPON_ACTIONS = ['weapon1', 'weapon2', 'weapon3', 'nextWeapon', 'prevWeapon', 'zoomIn', 'zoomOut', 'swap'];
// Peek & fire's two keys would overflow the Movement column; the Combat column has the room.
const LEAN_ACTIONS = ['leanLeft', 'leanRight'];
const COLUMNS = [
  [['Movement', (r) => r.group === 'move' && !LEAN_ACTIONS.includes(r.action)]],
  [['Combat', (r) => LEAN_ACTIONS.includes(r.action) || (r.group === 'combat' && !WEAPON_ACTIONS.includes(r.action))]],
  [['Weapons', (r) => WEAPON_ACTIONS.includes(r.action)]],
  [['Interface', (r) => r.group === 'ui']],
];

export function createControlsPanel(ctx, shell) {
  const columns = h('div.sh-keys');
  const status = h('p.sh-note.sh-keys__status', { 'aria-live': 'polite' });
  const done = button('Done', { variant: 'primary', kbd: 'Esc', sound: 'back', onClick: () => shell.closePanel(true) });
  const reset = button('Reset to defaults', { variant: 'ghost', icon: 'reload', sound: 'click', onClick: () => {
    stopCapture();
    ctx.input?.resetBindings?.();
    say('Controls reset to the defaults.');
    render();
  } });
  const view = dialog({
    name: 'controls',
    kicker: 'Settings',
    title: 'Controls',
    sub: 'Click a key to change it, then press the new key, mouse button or wheel. × clears a key. Backspace clears it while you are choosing a new one.',
    page: true,
    scroll: true,
    body: [columns, status],
    foot: [reset, done],
    onClose: () => shell.closePanel(true),
  });

  /** @type {null | {action: string, index: number, el: HTMLElement}} */
  let capture = null;
  let captureFrom = 0;
  let statusTimer = 0;

  function say(text) {
    status.textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      status.textContent = '';
    }, 4000);
  }

  function labelOf(action) {
    const row = (ctx.input?.getBindings?.() || []).find((b) => b.action === action);
    return row ? row.label : action;
  }

  function bind(code) {
    if (!capture) return;
    const { action, index } = capture;
    stopCapture();
    if (!ctx.input?.isBindableCode?.(code)) {
      say('That key is reserved.');
      render();
      return;
    }
    const also = ctx.input.setBinding(action, index, code) || [];
    const key = ctx.input.keyLabel(code);
    if (also.length > 0) say(`${key} now also triggers ${also.map(labelOf).join(', ')}.`);
    else say(`${labelOf(action)}: ${key}.`);
    if (code === 'ControlLeft' || code === 'ControlRight') say(`${key} bound. Careful: Ctrl + W closes the browser tab.`);
    render();
  }

  function onKey(e) {
    if (!capture) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') {
      stopCapture();
      render();
      return;
    }
    if (e.code === 'Backspace' || e.code === 'Delete') {
      const { action, index } = capture;
      stopCapture();
      ctx.input?.clearBinding?.(action, index);
      say(`${labelOf(action)} cleared.`);
      render();
      return;
    }
    bind(e.code);
  }

  function onMouse(e) {
    if (!capture || performance.now() - captureFrom < 120) return;
    e.preventDefault();
    e.stopPropagation();
    bind(`Mouse${e.button | 0}`);
  }

  function onWheel(e) {
    if (!capture) return;
    e.preventDefault();
    // A horizontal tilt or a sideways swipe has no up or down: the game ignores it (input.js
    // onWheel), so binding it would give a key that never fires. Keep waiting instead.
    if (!e.deltaY) return;
    bind(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  }

  function onContext(e) {
    if (capture) e.preventDefault();
  }

  function startCapture(action, index, el) {
    stopCapture();
    capture = { action, index, el };
    captureFrom = performance.now();
    el.classList.add('is-capturing');
    el.textContent = 'Press a key';
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('contextmenu', onContext, true);
  }

  function stopCapture() {
    if (!capture) return;
    capture.el.classList.remove('is-capturing');
    capture = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('contextmenu', onContext, true);
  }

  function slot(row, index) {
    const code = row.codes[index];
    const text = code ? row.keys[index] : '—';
    // The wheel caps are short here: four columns leave little width (the title and the capture keep the full label).
    const shown = code === 'WheelUp' ? 'Wheel ▲' : code === 'WheelDown' ? 'Wheel ▼' : text;
    if (!row.rebindable) return h('span.bl-kbd.sh-keys__fixed', { text: row.keys[index] || '' });
    const affordance = code ? `Change ${row.label} (${text})` : index === 1 ? 'Add a second key' : `Add a key for ${row.label}`;
    const el = h(`button.sh-keys__slot${code ? '' : '.is-empty'}`, {
      type: 'button',
      title: affordance,
      'aria-label': affordance,
      text: shown,
      data: { sound: 'click' },
    });
    el.addEventListener('click', (e) => {
      e.preventDefault();
      startCapture(row.action, index, el);
    });
    if (!code) return el;
    const remove = h('button.sh-keys__remove', {
      type: 'button',
      'aria-label': `Remove ${text} from ${row.label}`,
      title: `Remove ${text} from ${row.label}`,
      text: '×',
      data: { sound: 'click' },
    });
    remove.addEventListener('click', (e) => {
      e.preventDefault();
      stopCapture();
      ctx.input?.clearBinding?.(row.action, index);
      say(`${text} removed from ${row.label}.`);
      render();
    });
    return h('span.sh-keys__cap', null, [el, remove]);
  }

  function rowEl(row) {
    return h('div.sh-keys__row', null, [
      h('div.sh-keys__label', null, [
        h('span.sh-keys__name', { text: row.label }),
        row.note ? h('span.sh-keys__note', { text: row.note }) : null,
        row.alsoOn && row.alsoOn.length > 0 ? h('span.sh-keys__warn', { text: `Also bound to ${row.alsoOn.join(', ')}` }) : null,
        row.rebindable && row.codes.length === 0 ? h('span.sh-keys__none', { text: 'Not bound' }) : null,
      ]),
      h('div.sh-keys__caps', null, row.rebindable ? [slot(row, 0), slot(row, 1)] : [slot(row, 0)]),
    ]);
  }

  function render() {
    const rows = ctx.input?.getBindings?.() || [];
    if (rows.length === 0) {
      columns.replaceChildren(h('p.sh-note', { text: 'Key bindings are not available right now.' }));
      return;
    }
    columns.replaceChildren(
      ...COLUMNS.map((sections) =>
        h('div.sh-keys__col', null, sections.map(([title, pick]) =>
          h('section.sh-keys__group', null, [kicker(title), h('div.sh-keys__list', null, rows.filter(pick).map(rowEl))]),
        )),
      ),
    );
  }

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'bindings' && view.el.isConnected && !capture) render();
  });

  return {
    el: view.el,
    focusTarget: () => done,
    show() {
      status.textContent = '';
      render();
    },
    hide() {
      stopCapture();
    },
    /** Esc while waiting for a key cancels the wait instead of closing the panel. */
    onEscape() {
      if (!capture) return false;
      stopCapture();
      render();
      return true;
    },
    dispose() {
      stopCapture();
      clearTimeout(statusTimer);
      off();
    },
  };
}
