// Controls v3, "a gentle flow" (CONTRACT 9.12; gentle.js, gentle.css, settingsModel.js), after the
// 2026-11-21 friction pass: one level, one list. Every key, grouped (Combat first, so Reload is the
// third line; then Movement, Weapons, Interface), then Hold or toggle, then Reset to defaults. Each row
// is one action with its two key slots; a click on a key waits for the next one. Settings' own Controls
// category shows the same list (createKeyList).
//
// Rebinding: a click on a key (or Enter / pad A on the selected row: Left / Right pick its key, + is an
// open second slot), then a key, a mouse button or the wheel. Esc cancels, Backspace or Delete clears it
// (also on a selected key without waiting). A key that already serves another action is allowed: it
// turns brass on every row that has it, the tip says what else it does, and its groups carry a dot.
// Bindings live in the `bindings` setting and are applied by ctx.input at once. Hold or toggle writes
// its settings with UI_SET_SETTING. What a row does, and what just happened, is said in the page's
// tip (under the list), so no row ever grows.

import { EV } from '../../../../shared/events.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createGentlePage, stepLine, linesOf, createWindow, createSelection, LINE, synthetic, padPresent, watchPads, pickOpts } from './gentle.js';
import { CONTROL_GROUPS, HOLD_GROUP, controlRows, capsOf, conflictGroups, HOLD_ROWS, stepValue, cycleValue, rowNote, formatValue, padButton, touchButton } from './settingsModel.js';

const HINT_REBIND = 'Click a key to change it, or + to add a second one.';
const HINT_LISTEN = 'A key, a mouse button or the wheel. Esc cancels, Backspace clears.';

/**
 * The key list: the groups, hold or toggle and the reset line, in a window that scrolls. It writes its
 * lines into `page.say` (the page's tip) and handles its own keys (on its element).
 * @param {any} ctx
 * @param {any} shell
 * @param {{say: (parts: any) => void}} page
 */
export function createKeyList(ctx, shell, page) {
  const get = (key) => ctx.settings?.get?.(key);
  const status = h('p.sh-gentle__sr', { 'aria-live': 'polite' });
  let statusTimer = 0;
  function announce(text) {
    status.textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      status.textContent = '';
    }, 4000);
  }

  const win = createWindow();
  const emptyNote = h('p.sh-gentle__empty', { text: "Key bindings couldn't load. Reopen Controls to try again.", hidden: true });

  // ------------------------------------------------------------- groups ---
  const groupHead = (label) => {
    const dot = h('i', { hidden: true });
    return { el: h('div.sh-gentle__group', { 'aria-hidden': 'true' }, [h('span', { text: label }), dot]), dot };
  };
  const heads = Object.fromEntries(CONTROL_GROUPS.map((g) => [g.id, groupHead(g.label)]));
  const holdHead = groupHead(HOLD_GROUP.label);

  // Reset asks in the page, never in a browser dialog: the quiet line becomes "Reset all keys? Reset / Cancel".
  const resetText = h('span', { text: 'Reset keys to defaults' });
  const resetYes = h('span.sh-gentle__act', { text: 'Reset', data: { answer: 'yes', sound: 'confirm' }, hidden: true });
  const resetNo = h('span.sh-gentle__act', { text: 'Cancel', data: { answer: 'no', sound: 'back' }, hidden: true });
  const resetLine = h('button.sh-gentle__item.sh-gentle__item--quiet.sh-gentle__item--ask', { type: 'button', [LINE]: '', data: { id: 'reset', sound: 'click' } }, [resetText, resetYes, resetNo]);
  let asking = false;
  let answer = 0;
  const paintAnswer = () => {
    setClass(resetYes, 'is-cur', answer === 0);
    setClass(resetNo, 'is-cur', answer === 1);
  };
  function ask(on) {
    asking = on;
    answer = 0;
    setText(resetText, on ? 'Reset all keys?' : 'Reset keys to defaults');
    resetYes.hidden = !on;
    resetNo.hidden = !on;
    resetLine.setAttribute('role', on ? 'alertdialog' : 'button');
    resetLine.setAttribute('aria-label', on ? 'Reset all keys? Reset or Cancel' : 'Reset keys to defaults');
    paintAnswer();
  }
  resetLine.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[data-answer]') : null;
    if (!asking) {
      stopCapture();
      ask(true);
      page.say('Your keys go back to the defaults. Hold or toggle is kept.');
      return;
    }
    const yes = t ? t.dataset.answer === 'yes' : answer === 0;
    ask(false);
    if (yes) {
      ctx.input?.resetBindings?.();
      announce('Controls reset to the defaults.');
      shell.toast('Keys are back to their defaults.', 'info');
      render();
    }
    page.say('');
  });
  resetLine.__step = (dir) => {
    if (!asking) return;
    const next = Math.min(1, Math.max(0, answer + dir));
    if (next !== answer) {
      answer = next;
      paintAnswer();
      requestSound(resetLine, 'hover');
    }
  };
  resetLine.addEventListener('focusin', () => {
    if (!asking) page.say('Every key back to the game’s defaults.');
  });
  ask(false);
  const el = h('div.sh-gentle__keylist', { data: { level: 'keys' } }, [win.el, emptyNote, h('hr.sh-gentle__rule'), resetLine, status]);

  // --------------------------------------------------------------- rows ---
  /** Row views by row id (the key rows; rebuilt when the actions change). */
  let views = {};
  /** The key row with the focus. */
  let selected = null;
  /** @type {null | {row: string, action: string, slot: number}} */
  let capture = null;
  let captureFrom = 0;
  /** The tip after something happened to a row: {row, parts}. */
  let message = null;
  let data = { groups: {}, all: [] };

  function rowView(row) {
    const label = h('span.sh-gentle__label', { text: row.label });
    const keys = h('span.sh-gentle__keys');
    // The pad's fixed button, then the touch button, in quiet words before the keys (each while
    // its device is there: a pad present, touch enabled).
    const pad = h('span.sh-gentle__pad');
    const touch = h('span.sh-gentle__touch');
    const el = h('button.sh-gentle__row.sh-gentle__row--key', { type: 'button', [LINE]: '', data: { row: row.id, sound: 'click' }, 'aria-label': row.label }, [
      h('span.sh-gentle__line', null, [label, h('span.sh-gentle__ctl', null, [pad, touch, keys])]),
    ]);
    const view = { el, keys, pad, touch, row, cur: 0, caps: [], pointerCap: -1 };
    el.__view = view;
    // The key under the pointer is remembered before the row takes the focus.
    el.addEventListener('pointerdown', (e) => {
      const capEl = e.target instanceof Element ? e.target.closest('[data-cap]') : null;
      view.pointerCap = capEl ? Number(capEl.dataset.cap) : -1;
      if (document.activeElement !== el) focusEl(el);
    });
    el.addEventListener('click', (e) => onRowClick(view, e));
    el.__step = (dir) => moveCursor(view, dir);
    return view;
  }

  function paintRow(view) {
    const { row } = view;
    const isSel = selected === view;
    setText(view.pad, padShown ? padButton(row) : '');
    setText(view.touch, touchShown ? touchButton(row) : '');
    if (row.fixed) {
      view.keys.replaceChildren(h('span.sh-gentle__key.sh-gentle__key--fixed', { text: row.fixed }));
      view.caps = [];
      return;
    }
    const caps = capsOf(row, { all: data.all });
    view.caps = caps;
    view.cur = Math.min(view.cur, Math.max(0, caps.length - 1));
    view.keys.replaceChildren(
      ...caps.map((c, i) => {
        const listening = capture && capture.row === row.id && capture.action === c.action && capture.slot === c.slot;
        const cls = listening ? '.sh-gentle__key--listen' : !c.code ? (c.slot === 1 ? '.sh-gentle__key--open' : '.sh-gentle__key--empty') : c.warn ? '.sh-gentle__key--warn' : '';
        const text = listening ? 'Press a key…' : c.code ? c.key : c.slot === 1 ? '+' : '—';
        return h(`span.sh-gentle__key${cls}${isSel && i === view.cur ? '.is-cur' : ''}`, { text, data: { cap: i }, title: capTitle(c) });
      }),
    );
    view.el.setAttribute('aria-description', caps.filter((c) => c.code).map((c) => `${c.label}: ${c.key}`).join(', ') || `${row.label}: no key`);
  }

  function capTitle(c) {
    if (c.code) return `Change ${c.label} (${c.key})`;
    return c.slot === 1 ? `Add a second key for ${c.label}` : `Add a key for ${c.label}`;
  }

  /** The tip for the selected key row: waiting, what just happened, a duplicate, or what the row does. */
  function sayRow(view) {
    if (!view) return;
    const { row } = view;
    if (capture && capture.row === row.id) {
      page.say([
        `${HINT_LISTEN} `,
        h('span.sh-gentle__act.sh-gentle__capact', { text: 'Cancel', data: { capact: 'cancel', sound: 'back' }, onclick: () => { stopCapture(); render(); } }),
        h('span.sh-gentle__act.sh-gentle__capact', { text: 'Clear', data: { capact: 'clear', sound: 'click' }, onclick: () => clearCapture() }),
      ]);
      return;
    }
    if (message && message.row === row.id) {
      page.say(message.parts.map((p) => (typeof p === 'string' ? p : h('span.is-warn', { text: p.warn }))));
      return;
    }
    const warnCap = view.caps.find((c) => c.warn);
    if (warnCap) {
      const a = row.actions.find((x) => x.action === warnCap.action);
      page.say([h('span.is-warn', { text: warnCap.key }), ` also triggers ${(a.alsoOn || []).join(', ')}.`]);
      return;
    }
    page.say(row.note || (row.fixed ? '' : HINT_REBIND));
  }

  /** Whether the pad's buttons show beside the keys (a pad connected, or driving). */
  let padShown = false;
  /** Whether the touch buttons show beside the keys (touch enabled, as Settings' device rows read it). */
  let touchShown = false;
  function render() {
    padShown = padPresent(ctx);
    el.classList.toggle('has-pad', padShown);
    touchShown = ctx.input?.isTouchEnabled?.() === true;
    el.classList.toggle('has-touch', touchShown);
    const bindings = ctx.input?.getBindings?.() || [];
    data = { groups: controlRows(bindings), all: bindings };
    const none = bindings.length === 0;
    emptyNote.hidden = !none;
    win.el.hidden = none;
    const dots = conflictGroups(data.groups);
    for (const g of CONTROL_GROUPS) heads[g.id].dot.hidden = !dots.has(g.id);
    const rows = CONTROL_GROUPS.flatMap((g) => data.groups[g.id] || []);
    const ids = rows.map((r) => r.id).join('|');
    if (ids !== Object.keys(views).join('|')) {
      const keep = selected ? selected.row.id : null;
      views = {};
      for (const r of rows) views[r.id] = rowView(r);
      const nodes = [];
      for (const g of CONTROL_GROUPS) {
        nodes.push(heads[g.id].el);
        for (const r of data.groups[g.id] || []) nodes.push(views[r.id].el);
      }
      nodes.push(holdHead.el, ...holdViews.map((v) => v.el));
      win.list.replaceChildren(...nodes);
      selected = keep && views[keep] ? views[keep] : null;
    }
    for (const r of rows) {
      const v = views[r.id];
      v.row = r;
      paintRow(v);
    }
    for (const v of holdViews) v.sync();
    win.sync();
    if (selected) sayRow(selected);
  }

  function moveCursor(view, dir) {
    if (!view.caps.length) return;
    const next = Math.min(view.caps.length - 1, Math.max(0, view.cur + dir));
    if (next !== view.cur) {
      view.cur = next;
      paintRow(view);
      requestSound(view.el, 'hover');
    }
  }

  function onRowClick(view, e) {
    if (view.row.fixed) return;
    const capEl = e.target instanceof Element ? e.target.closest('[data-cap]') : null;
    // A pointer picks the key it is on (a press beside the keys only selects the row); Enter and
    // pad A (a click with no detail) take the key the arrows stand on.
    if (e.detail > 0) {
      const at = capEl ? Number(capEl.dataset.cap) : view.pointerCap;
      view.pointerCap = -1;
      if (!(at >= 0)) {
        if (capture) {
          stopCapture();
          render();
        }
        return;
      }
      view.cur = at;
    } else if (capture) {
      // Pad A while waiting: stop waiting.
      stopCapture();
      render();
      return;
    }
    const c = view.caps[view.cur];
    if (c) startCapture(view, c);
  }

  // -------------------------------------------------------------- capture ---
  function labelOf(action) {
    return data.all.find((b) => b.action === action)?.label || action;
  }
  function said(row, parts, aria) {
    message = { row, parts };
    announce(aria || parts.map((p) => (typeof p === 'string' ? p : p.warn)).join(''));
  }

  function bind(code) {
    if (!capture) return;
    const { row, action, slot } = capture;
    stopCapture();
    if (!ctx.input?.isBindableCode?.(code, action)) {
      said(row, [action === 'voice' && code.startsWith('Wheel') ? 'Hold a key or mouse button to talk.' : 'That key is reserved.']);
      render();
      requestSound(el, 'error');
      return;
    }
    const also = ctx.input.setBinding(action, slot, code) || [];
    const key = ctx.input.keyLabel(code);
    if (code === 'ControlLeft' || code === 'ControlRight') said(row, [`${key} bound. Careful: Ctrl + W closes the browser tab.`]);
    else if (also.length > 0) said(row, [{ warn: key }, ` now also triggers ${also.map(labelOf).join(', ')}.`]);
    else said(row, [`${labelOf(action)}: ${key}.`]);
    render();
    requestSound(el, 'confirm');
    // The new cap settles in, once: the next paint makes it a fresh node.
    const v = views[row];
    v?.keys.children[v.caps.findIndex((c) => c.action === action && c.code === code)]?.classList.add('is-set');
  }

  function clearCapture() {
    if (!capture) return;
    const { row, action, slot } = capture;
    stopCapture();
    ctx.input?.clearBinding?.(action, slot);
    said(row, [`${labelOf(action)} cleared.`]);
    render();
  }

  function onCaptureKey(e) {
    if (!capture) return;
    // A pad's d-pad or B (core/input sends them as keys): never bound, it navigates instead.
    if (synthetic(e)) {
      if (e.key !== 'Escape') {
        stopCapture();
        render();
      }
      return;
    }
    if (e.defaultPrevented && e.key === 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') {
      stopCapture();
      render();
      return;
    }
    if (e.code === 'Backspace' || e.code === 'Delete') {
      clearCapture();
      requestSound(el, 'click');
      return;
    }
    bind(e.code);
  }
  function onMouse(e) {
    if (!capture || performance.now() - captureFrom < 120) return;
    // Cancel and Clear in the tip are pressed, not bound.
    if (e.target instanceof Element && e.target.closest('[data-capact]')) return;
    e.preventDefault();
    e.stopPropagation();
    bind(`Mouse${e.button | 0}`);
    guard(true);
  }
  /**
   * A mouse button just bound: the rest of its press (the click, an auxclick, the context menu Chrome on
   * Windows opens after a right button's release, once the wait's own guard is gone) is not the page's,
   * until the next key or button press (its pointerdown: the tip cancels pointerdown, and a browser then
   * sends no mousedown). A pad's A (an untrusted click, detail 0) is never swallowed.
   */
  function swallow(e) {
    if (e.type === 'click' && !e.detail) return;
    e.preventDefault();
    e.stopPropagation();
  }
  function guard(on) {
    const f = on ? 'addEventListener' : 'removeEventListener';
    for (const t of ['click', 'auxclick', 'contextmenu']) window[f](t, swallow, true);
    for (const t of ['pointerdown', 'mousedown', 'keydown']) window[f](t, unguard, true);
  }
  function unguard() {
    guard(false);
  }
  function onWheel(e) {
    if (!capture) return;
    e.preventDefault();
    // A horizontal tilt has no up or down: the game ignores it (input.js onWheel). Keep waiting.
    if (!e.deltaY) return;
    bind(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  }
  function onContext(e) {
    if (capture) e.preventDefault();
  }
  function startCapture(view, c) {
    stopCapture();
    message = null;
    capture = { row: view.row.id, action: c.action, slot: c.slot };
    captureFrom = performance.now();
    window.addEventListener('keydown', onCaptureKey, true);
    window.addEventListener('mousedown', onMouse, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('contextmenu', onContext, true);
    paintRow(view);
    sayRow(view);
    announce(`${c.label}: press a key.`);
  }
  function stopCapture() {
    if (!capture) return;
    capture = null;
    window.removeEventListener('keydown', onCaptureKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('contextmenu', onContext, true);
  }

  // The selected row (the focus) says what it does in the tip at once. Its key cursor is painted when
  // createSelection says so: at once for keys and the pad, after the press for a pointer (redrawing
  // the keys under a press would move the key pressed, and the browser would drop its click).
  win.list.addEventListener('focusin', (e) => {
    const line = e.target instanceof Element ? e.target.closest(`[${LINE}]`) : null;
    const view = line?.__view;
    if (!view) {
      if (line?.__say) line.__say();
      return;
    }
    if (view === selected) return;
    selected = view;
    view.cur = view.pointerCap >= 0 ? view.pointerCap : 0;
    if (message && message.row !== view.row.id) message = null;
    sayRow(view);
  });
  win.list.addEventListener('focusout', (e) => {
    const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
    if (to && win.list.contains(to)) return;
    selected = null;
  });
  const selection = createSelection(win.list, (now, before) => {
    for (const line of [before, now]) {
      const view = line?.__view;
      if (view && views[view.row.id] === view) {
        view.pointerCap = -1;
        paintRow(view);
      }
    }
  });

  // ------------------------------------------------------- hold or toggle ---
  const holdViews = HOLD_ROWS.map((def) => {
    const opts = def.options.map((o, i) => h('span.sh-gentle__opt', { text: o.label, data: { pick: i, sound: 'toggle' } }));
    const row = h('button.sh-gentle__row', { type: 'button', [LINE]: '', role: 'radiogroup', 'aria-label': def.label, data: { key: def.key, sound: 'toggle' } }, [
      h('span.sh-gentle__line', null, [h('span.sh-gentle__label', { text: def.label }), h('span.sh-gentle__ctl', null, [h('span.sh-gentle__opts', null, opts)])]),
    ]);
    let shown;
    const view = {
      key: def.key,
      el: row,
      sync() {
        const v = get(def.key);
        if (v !== shown) pickOpts(opts, def.options.findIndex((o) => o.value === v), shown !== undefined);
        shown = v;
        row.setAttribute('aria-valuetext', formatValue(def, v));
        if (document.activeElement === row) page.say(rowNote(def.key, get));
      },
    };
    row.__say = () => page.say(rowNote(def.key, get));
    row.__step = (dir) => {
      const next = stepValue(def, get(def.key), dir);
      if (next !== get(def.key)) {
        ctx.events.emit(EV.UI_SET_SETTING, { key: def.key, value: next });
        requestSound(row, 'toggle');
      }
    };
    row.addEventListener('pointerdown', () => {
      if (document.activeElement !== row) focusEl(row);
    });
    row.addEventListener('click', (e) => {
      const pick = e.target instanceof Element ? e.target.closest('[data-pick]') : null;
      const value = pick ? def.options[Number(pick.dataset.pick)].value : cycleValue(def, get(def.key));
      ctx.events.emit(EV.UI_SET_SETTING, { key: def.key, value });
    });
    return view;
  });

  // ----------------------------------------------------------------- keys ---
  el.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target instanceof Element ? e.target : null;
    const line = t && el.contains(t) ? t.closest(`[${LINE}]`) : null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (asking && line === resetLine) {
        ask(false);
        page.say('');
      }
      stepLine(el, line, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!line?.__step) return;
      e.preventDefault();
      e.stopPropagation();
      line.__step(e.key === 'ArrowRight' ? 1 : -1);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && line?.__view?.caps && !capture) {
      // Backspace on a selected key clears it, without waiting for a key first.
      const view = line.__view;
      const c = view.caps[view.cur];
      if (!c || !c.code) return;
      e.preventDefault();
      e.stopPropagation();
      ctx.input?.clearBinding?.(c.action, c.slot);
      said(view.row.id, [`${c.key} removed from ${c.label}.`]);
      render();
      requestSound(el, 'click');
    }
  });

  // The pad's buttons come and go with the pad.
  const offPads = watchPads(() => el.isConnected && !capture && render());

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p || !el.isConnected) return;
    if (p.key === 'bindings' && !capture) render();
    const hv = holdViews.find((v) => v.key === p.key);
    if (hv) hv.sync();
  });

  return {
    el,
    /** The first line: Fire, at the top of Combat. */
    first: () => linesOf(win.list)[0] || resetLine,
    /** Builds the rows ahead of a visit (in idle time), so showing the list only repaints them. */
    prepare() {
      if (Object.keys(views).length === 0) render();
    },
    /** A visit: the rows as the keys are now (built if they are not yet), the list at its top. */
    show() {
      stopCapture();
      ask(false);
      message = null;
      status.textContent = '';
      selected = null;
      render();
      win.reset();
    },
    hide() {
      stopCapture();
      unguard();
      ask(false);
    },
    /** Esc (pad B): stop waiting for a key or close the reset question; false when there is neither. */
    onEscape() {
      if (asking) {
        ask(false);
        page.say('');
        focusEl(resetLine);
        return true;
      }
      if (capture) {
        stopCapture();
        render();
        return true;
      }
      return false;
    },
    /** Dev and tests: the row of an action. */
    row: (id) => views[id]?.el || null,
    dispose() {
      stopCapture();
      unguard();
      clearTimeout(statusTimer);
      off();
      offPads();
      win.dispose();
      selection.dispose();
    },
  };
}

export function createControlsPanel(ctx, shell) {
  const inMatch = () => {
    const s = ctx.app?.getState?.();
    return s === 'preround' || s === 'live';
  };
  const page = createGentlePage({ name: 'controls', label: 'Controls', onBack: back });
  const list = createKeyList(ctx, shell, page);

  /** Esc, pad B and the foot: stop waiting or close the question first; false at the top. */
  function stepBack() {
    return list.onEscape();
  }
  function back() {
    if (!stepBack()) shell.closePanel(true);
  }

  return {
    el: page.el,
    focusTarget: () => list.first(),
    show() {
      page.ground.show(ctx);
      page.setHead(page.homeKicker(inMatch()), 'Controls');
      page.setLevel(list.el);
      list.show();
    },
    hide() {
      page.ground.hide();
      list.hide();
    },
    /** Esc (pad B): stop waiting for a key or close the reset question; else the shell closes the page. */
    onEscape() {
      if (!stepBack()) return false;
      requestSound(page.column, 'back');
      return true;
    },
    dispose() {
      list.dispose();
      page.ground.dispose();
    },
  };
}
