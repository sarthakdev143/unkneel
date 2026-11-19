// Controls (CONTRACT 9.12): one category at a time (a left rail: Movement, Combat, Weapons,
// Interface), each action with its two key slots, rebindable.
// Click a slot, then press a key, a mouse button or turn the wheel; Esc
// cancels, Backspace / Delete clears the slot. A key that already serves
// another action is allowed: both rows warn, and each key cap has a remove
// button. Bindings live in the `bindings` setting and are applied by
// ctx.input at once.

import { EV } from '../../../../shared/events.js';
import { h } from './dom.js';
import { button, tabs } from './controls.js';
import { dialog } from './frame.js';
import { controlCategories } from './model.js';

export function createControlsPanel(ctx, shell) {
  const page = h('div.sh-keys__page', { role: 'tabpanel' });
  let category = 'movement';
  const rail = tabs({
    label: 'Control categories',
    vertical: true,
    value: category,
    items: [{ id: 'movement', label: 'Movement' }, { id: 'combat', label: 'Combat' }, { id: 'weapons', label: 'Weapons' }, { id: 'interface', label: 'Interface' }],
    onChange: (id) => {
      stopCapture();
      category = id;
      render();
    },
  });
  const columns = h('div.sh-keys', null, [rail.el, page]);
  const status = h('p.sh-note.sh-keys__status', { 'aria-live': 'polite' });
  const done = button('Done', { variant: 'primary', kbd: 'Esc', sound: 'back', onClick: () => shell.closePanel(true) });
  // Reset asks in the page, never in a browser dialog: one line, Reset / Cancel.
  const confirmReset = button('Reset', { size: 'sm', variant: 'primary', sound: 'confirm', onClick: () => {
    closeConfirm();
    ctx.input?.resetBindings?.();
    say('Controls reset to the defaults.');
    render();
  } });
  const cancelReset = button('Cancel', { size: 'sm', variant: 'ghost', sound: 'back', onClick: () => closeConfirm() });
  const confirm = h('div.sh-keys__confirm.is-hidden', { role: 'alertdialog', 'aria-label': 'Reset all keys' }, [h('span', { text: 'Reset all keys?' }), confirmReset, cancelReset]);
  function closeConfirm(refocus = true) {
    confirm.classList.add('is-hidden');
    // The buttons that were focused are gone: the focus goes back to where the question was asked.
    if (refocus) reset.focus?.();
  }
  const reset = button('Reset to defaults', { variant: 'ghost', icon: 'reload', sound: 'click', onClick: () => {
    stopCapture();
    confirm.classList.remove('is-hidden');
    confirmReset.focus?.();
  } });
  const view = dialog({
    name: 'controls',
    kicker: 'Settings',
    title: 'Controls',
    sub: 'Pick a category, click a key, then press the new key, mouse button or wheel (Backspace clears it).',
    page: true,
    scroll: true,
    body: [columns, confirm, status],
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
      page.replaceChildren(h('p.sh-note', { text: 'Key bindings are not available right now.' }));
      return;
    }
    const cats = controlCategories(rows);
    // A duplicate key stays marked in whatever category it is in: its rail entry carries a dot.
    cats.forEach((c, i) => rail.el.children[i]?.classList.toggle('is-conflict', c.rows.some((r) => r.alsoOn && r.alsoOn.length > 0)));
    const shown = cats.find((c) => c.id === category) || cats[0];
    page.replaceChildren(h('div.sh-keys__list', null, shown.rows.map(rowEl)));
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
      closeConfirm(false);
    },
    /** Esc while waiting for a key cancels the wait instead of closing the panel. */
    onEscape() {
      if (!confirm.classList.contains('is-hidden')) {
        closeConfirm();
        return true;
      }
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
