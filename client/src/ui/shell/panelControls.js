// Controls v3, "a gentle flow" (CONTRACT 9.12; gentle.js, gentle.css, settingsModel.js). It opens on
// the eight keys most people need, at a glance (the gamepad's buttons beside them while a pad is
// present), then two quiet lines: Customise keys and Hold or toggle. Customise keys shows one
// category at a time, at most six rows; waiting for a key and a key that does two things are each one
// line under the row.
//
// Rebinding: select a key (Left / Right walk the selected row's keys, + is an open second slot), press
// Enter (pad A) or click it, then press a key, a mouse button or turn the wheel. Esc cancels,
// Backspace or Delete clears it (also on a selected key without waiting). A key that already serves
// another action is allowed: it turns brass on every row that has it, the selected row says what else
// it does, and its categories carry a dot. Bindings live in the `bindings` setting and are applied by
// ctx.input at once. Hold or toggle (moved here from Settings) writes its settings with UI_SET_SETTING.

import { EV } from '../../../../shared/events.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createGentlePage, menuItem, stepLine, linesOf, createWindow, createSelection, LINE, synthetic, padPresent, watchPads, keepInView } from './gentle.js';
import { CONTROL_TABS, controlRows, capsOf, conflictTabs, summaryRows, HOLD_ROWS, stepValue, cycleValue, rowNote, formatValue } from './settingsModel.js';

const HINT_REBIND = 'Select a key to change it, or + to add a second key.';
const HINT_LISTEN = 'A key, a mouse button or the wheel. Esc cancels, Backspace clears.';

export function createControlsPanel(ctx, shell) {
  const get = (key) => ctx.settings?.get?.(key);
  const inMatch = () => {
    const s = ctx.app?.getState?.();
    return s === 'preround' || s === 'live';
  };
  /** 'summary', 'custom' or 'hold'. */
  let level = 'summary';
  let tab = CONTROL_TABS[0].id;

  const page = createGentlePage({ name: 'controls', label: 'Controls', onBack: back });
  const status = h('p.sh-gentle__sr', { 'aria-live': 'polite' });
  page.column.append(status);
  let statusTimer = 0;
  function announce(text) {
    status.textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      status.textContent = '';
    }, 4000);
  }

  // ------------------------------------------------------------ summary ---
  const sumHead = h('span.sh-gentle__cap', { text: 'Default keys' });
  const sumKeyCap = h('span.sh-gentle__cap.sh-gentle__cap--col', { text: 'Keyboard' });
  const sumPadCap = h('span.sh-gentle__cap.sh-gentle__cap--col.sh-gentle__cap--pad', { text: 'Gamepad' });
  const sumRows = h('div');
  const sum = h('div.sh-gentle__sum', null, [h('div.sh-gentle__krow.sh-gentle__krow--head', null, [sumHead, sumKeyCap, sumPadCap]), sumRows]);
  const customItem = menuItem('Customise keys', () => openCustom());
  const holdItem = menuItem('Hold or toggle', () => openHold());
  customItem.dataset.id = 'custom';
  holdItem.dataset.id = 'hold';
  for (const item of [customItem, holdItem]) {
    item.addEventListener('pointermove', () => {
      if (document.activeElement !== item) focusEl(item);
    });
  }
  const sumMenu = h('nav.sh-gentle__menu.sh-gentle__menu--after', { 'aria-label': 'Controls' }, [customItem, holdItem]);
  const summaryLevel = h('div.sh-gentle__level--scroll', { data: { level: 'summary' } }, [sum, h('hr.sh-gentle__rule.sh-gentle__sumrule'), sumMenu]);
  // On a short screen the summary scrolls: the line with the focus stays in view.
  keepInView(summaryLevel);

  function paintSummary() {
    const bindings = ctx.input?.getBindings?.() || [];
    const pad = padPresent(ctx);
    sumKeyCap.hidden = !pad;
    sumPadCap.hidden = !pad;
    if (bindings.length === 0) {
      setText(sumHead, 'Key bindings are not available right now.');
      sumRows.replaceChildren();
      return;
    }
    const s = summaryRows(bindings);
    setText(sumHead, s.isDefault ? 'Default keys' : 'Your keys');
    sumRows.replaceChildren(
      ...s.rows.map((r) =>
        h('div.sh-gentle__krow', null, [
          h('span.sh-gentle__label', { text: r.label }),
          h('span.sh-gentle__kcol', null, [h('span.sh-gentle__keys', null, r.keys.map((k) => h('span.sh-gentle__key', { text: k })))]),
          pad ? h('span.sh-gentle__pad', { text: r.pad }) : null,
        ]),
      ),
    );
  }

  // ------------------------------------------------------- customise keys ---
  const tabEls = CONTROL_TABS.map((t) => h('span.sh-gentle__tab', { data: { tab: t.id, sound: 'toggle' } }, [h('span', { text: t.label })]));
  const tabDots = CONTROL_TABS.map(() => h('i', { hidden: true }));
  tabEls.forEach((el, i) => el.append(tabDots[i]));
  const tabsLine = h('button.sh-gentle__tabs', { type: 'button', [LINE]: '', role: 'tablist', 'aria-label': 'Control categories', data: { sound: 'toggle' } }, tabEls);
  tabsLine.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[data-tab]') : null;
    if (t) setTab(t.dataset.tab);
    else setTab(CONTROL_TABS[(CONTROL_TABS.findIndex((c) => c.id === tab) + 1) % CONTROL_TABS.length].id);
  });
  tabsLine.__step = (dir) => {
    const at = CONTROL_TABS.findIndex((c) => c.id === tab);
    const next = CONTROL_TABS[Math.min(CONTROL_TABS.length - 1, Math.max(0, at + dir))].id;
    if (next !== tab) {
      setTab(next);
      requestSound(tabsLine, 'toggle');
    }
  };
  const win = createWindow();
  const emptyNote = h('p.sh-gentle__empty', { text: 'Key bindings are not available right now.', hidden: true });

  // Reset asks in the page, never in a browser dialog: the quiet line becomes "Reset all keys? Reset / Cancel".
  const resetText = h('span', { text: 'Reset to defaults' });
  const resetYes = h('span.sh-gentle__act', { text: 'Reset', data: { answer: 'yes', sound: 'confirm' }, hidden: true });
  const resetNo = h('span.sh-gentle__act', { text: 'Cancel', data: { answer: 'no', sound: 'back' }, hidden: true });
  const resetLine = h('button.sh-gentle__item.sh-gentle__item--quiet', { type: 'button', [LINE]: '', data: { id: 'reset', sound: 'click' } }, [resetText, h('span', { text: ' ' }), resetYes, resetNo]);
  resetLine.style.gap = 'calc(16 * var(--u))';
  let asking = false;
  let answer = 0;
  const paintAnswer = () => {
    setClass(resetYes, 'is-cur', answer === 0);
    setClass(resetNo, 'is-cur', answer === 1);
  };
  function ask(on) {
    asking = on;
    answer = 0;
    setText(resetText, on ? 'Reset all keys?' : 'Reset to defaults');
    resetYes.hidden = !on;
    resetNo.hidden = !on;
    resetLine.setAttribute('role', on ? 'alertdialog' : 'button');
    resetLine.setAttribute('aria-label', on ? 'Reset all keys? Reset or Cancel' : 'Reset to defaults');
    paintAnswer();
  }
  resetLine.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[data-answer]') : null;
    if (!asking) {
      stopCapture();
      ask(true);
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
  ask(false);
  const customLevel = h('div', { data: { level: 'custom' } }, [tabsLine, h('div.sh-gentle__gap'), win.el, emptyNote, h('hr.sh-gentle__rule'), resetLine]);

  /** Row views of the shown category, by row id. */
  let views = {};
  /** The row with the focus (its open slots show). */
  let selected = null;
  /** @type {null | {row: string, action: string, slot: number}} */
  let capture = null;
  let captureFrom = 0;
  /** A line under a row after something happened to it: {row, html parts}. */
  let message = null;
  let data = { tabs: {}, all: [] };

  function rowView(row) {
    const label = h('span.sh-gentle__label', { text: row.label });
    const keys = h('span.sh-gentle__keys');
    const why = h('span.sh-gentle__why');
    const el = h('button.sh-gentle__row', { type: 'button', [LINE]: '', data: { row: row.id, sound: 'click' }, 'aria-label': row.label }, [
      h('span.sh-gentle__line', null, [label, h('span.sh-gentle__ctl', null, [keys])]),
      why,
    ]);
    const view = { el, keys, why, row, cur: 0, caps: [], pointerCap: -1 };
    el.__view = view;
    // The key under the pointer is remembered before the row takes the focus (which redraws its keys).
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
    if (row.fixed) {
      view.keys.replaceChildren(h('span.sh-gentle__key.sh-gentle__key--fixed', { text: row.fixed }));
      view.caps = [];
      setText(view.why, row.note);
      return;
    }
    // While it waits for a key, the row shows that slot and the keys it has, not its other open slots.
    const waiting = capture && capture.row === row.id;
    const caps = capsOf(row, { open: isSel }).filter((c) => !waiting || c.code || (c.action === capture.action && c.slot === capture.slot));
    view.caps = caps;
    view.cur = Math.min(view.cur, Math.max(0, caps.length - 1));
    const pair = row.actions.length > 1;
    view.keys.className = `sh-gentle__keys${pair ? ' sh-gentle__keys--grid' : ''}`;
    setClass(view.el, 'is-pair', pair && caps.some((c) => c.line > 0));
    if (pair) view.keys.style.gridTemplateColumns = `repeat(${row.actions.length}, auto)`;
    else view.keys.style.gridTemplateColumns = '';
    view.keys.replaceChildren(
      ...caps.map((c, i) => {
        const listening = capture && capture.row === row.id && capture.action === c.action && capture.slot === c.slot;
        const cls = listening ? '.sh-gentle__key--listen' : !c.code ? '.sh-gentle__key--empty' : c.warn ? '.sh-gentle__key--warn' : '';
        const text = listening ? 'Press a key…' : c.code ? c.key : c.slot === 0 && row.actions.find((a) => a.action === c.action).codes.length === 0 ? '—' : '+';
        const cap = h(`span.sh-gentle__key${cls}${isSel && i === view.cur ? '.is-cur' : ''}`, { text, data: { cap: i }, title: capTitle(row, c) });
        if (pair) cap.style.gridArea = `${c.line + 1} / ${c.col + 1}`;
        return cap;
      }),
    );
    // The one line under it.
    if (capture && capture.row === row.id) {
      view.why.replaceChildren(h('span', { text: `${HINT_LISTEN} ` }), h('span.sh-gentle__act.sh-gentle__capact', { text: 'Cancel', data: { capact: 'cancel', sound: 'back' } }), h('span.sh-gentle__act.sh-gentle__capact', { text: 'Clear', data: { capact: 'clear', sound: 'click' } }));
    } else if (message && message.row === row.id) {
      view.why.replaceChildren(...message.parts.map((p) => (typeof p === 'string' ? document.createTextNode(p) : h('span.is-warn', { text: p.warn }))));
    } else {
      const warnCap = caps.find((c) => c.warn);
      if (warnCap) {
        const a = row.actions.find((x) => x.action === warnCap.action);
        view.why.replaceChildren(h('span.is-warn', { text: warnCap.key }), document.createTextNode(` also triggers ${(a.alsoOn || []).join(', ')}.`));
      } else setText(view.why, row.note || HINT_REBIND);
    }
    view.el.setAttribute('aria-description', caps.map((c) => `${c.label}: ${c.code ? c.key : 'none'}`).join(', '));
  }

  function capTitle(row, c) {
    if (c.code) return `Change ${c.label} (${c.key})`;
    return c.slot === 1 ? `Add a second key for ${c.label}` : `Add a key for ${c.label}`;
  }

  function render() {
    const bindings = ctx.input?.getBindings?.() || [];
    data = { tabs: controlRows(bindings), all: bindings };
    const none = bindings.length === 0;
    emptyNote.hidden = !none;
    win.el.hidden = none;
    const dots = conflictTabs(data.tabs);
    CONTROL_TABS.forEach((t, i) => {
      setClass(tabEls[i], 'is-pick', t.id === tab);
      tabEls[i].setAttribute('aria-selected', String(t.id === tab));
      tabDots[i].hidden = !dots.has(t.id);
    });
    const rows = data.tabs[tab] || [];
    const ids = rows.map((r) => r.id).join('|');
    if (ids !== Object.keys(views).join('|')) {
      const keep = selected ? selected.row.id : null;
      views = {};
      for (const r of rows) views[r.id] = rowView(r);
      win.list.replaceChildren(...rows.map((r) => views[r.id].el));
      selected = keep && views[keep] ? views[keep] : null;
    }
    for (const r of rows) {
      const v = views[r.id];
      v.row = r;
      paintRow(v);
    }
    win.sync();
    paintSummary();
  }

  function setTab(id) {
    if (id === tab) return;
    stopCapture();
    message = null;
    tab = id;
    views = {};
    selected = null;
    render();
    win.reset();
  }

  function moveCursor(view, dir) {
    if (!view.caps.length) return;
    const c = view.caps[view.cur];
    // Left / Right stay on the cap's line.
    const same = view.caps.map((x, i) => [x, i]).filter(([x]) => x.line === c.line);
    const at = same.findIndex(([, i]) => i === view.cur);
    const next = same[Math.min(same.length - 1, Math.max(0, at + dir))];
    if (next && next[1] !== view.cur) {
      view.cur = next[1];
      paintRow(view);
      requestSound(view.el, 'hover');
    }
  }
  /** Up / Down inside a row of two lines of keys; false when the row has no line that way. */
  function moveLine(view, dir) {
    if (!view.caps.length) return false;
    const c = view.caps[view.cur];
    const target = view.caps.findIndex((x) => x.line === c.line + dir && x.col === c.col);
    if (target < 0) return false;
    view.cur = target;
    paintRow(view);
    requestSound(view.el, 'hover');
    return true;
  }

  function onRowClick(view, e) {
    const capEl = e.target instanceof Element ? e.target.closest('[data-cap]') : null;
    const act = e.target instanceof Element ? e.target.closest('[data-capact]') : null;
    if (act && capture) {
      if (act.dataset.capact === 'clear') clearCapture();
      else {
        stopCapture();
        render();
      }
      return;
    }
    if (view.row.fixed) return;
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
  function say(row, parts, aria) {
    message = { row, parts };
    announce(aria || parts.map((p) => (typeof p === 'string' ? p : p.warn)).join(''));
  }

  function bind(code) {
    if (!capture) return;
    const { row, action, slot } = capture;
    stopCapture();
    if (!ctx.input?.isBindableCode?.(code)) {
      say(row, ['That key is reserved.']);
      render();
      return;
    }
    const also = ctx.input.setBinding(action, slot, code) || [];
    const key = ctx.input.keyLabel(code);
    if (code === 'ControlLeft' || code === 'ControlRight') say(row, [`${key} bound. Careful: Ctrl + W closes the browser tab.`]);
    else if (also.length > 0) say(row, [{ warn: key }, ` now also triggers ${also.map(labelOf).join(', ')}.`]);
    else say(row, [`${labelOf(action)}: ${key}.`]);
    render();
  }

  function clearCapture() {
    if (!capture) return;
    const { row, action, slot } = capture;
    stopCapture();
    ctx.input?.clearBinding?.(action, slot);
    say(row, [`${labelOf(action)} cleared.`]);
    render();
  }

  function onKey(e) {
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
      return;
    }
    bind(e.code);
  }
  function onMouse(e) {
    if (!capture || performance.now() - captureFrom < 120) return;
    // Cancel and Clear under the row are pressed, not bound.
    if (e.target instanceof Element && e.target.closest('[data-capact]')) return;
    e.preventDefault();
    e.stopPropagation();
    bind(`Mouse${e.button | 0}`);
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
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('contextmenu', onContext, true);
    paintRow(view);
    announce(`${c.label}: press a key.`);
  }
  function stopCapture() {
    if (!capture) return;
    capture = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('contextmenu', onContext, true);
  }

  // The selected row (the focus) is known at once; it shows its open slots and its line when
  // createSelection says so: at once for keys and the pad, after the press for a pointer (adding a
  // + slot would move the key under it before its click).
  win.list.addEventListener('focusin', (e) => {
    const view = e.target instanceof Element ? e.target.closest(`[${LINE}]`)?.__view : null;
    if (!view || view === selected) return;
    selected = view;
    view.cur = view.pointerCap >= 0 ? view.pointerCap : 0;
    if (message && message.row !== view.row.id) message = null;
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
    const why = h('span.sh-gentle__why');
    const row = h('button.sh-gentle__row', { type: 'button', [LINE]: '', role: 'radiogroup', 'aria-label': def.label, data: { key: def.key, sound: 'toggle' } }, [
      h('span.sh-gentle__line', null, [h('span.sh-gentle__label', { text: def.label }), h('span.sh-gentle__ctl', null, [h('span.sh-gentle__opts', null, opts)])]),
      why,
    ]);
    const view = {
      key: def.key,
      el: row,
      sync() {
        const v = get(def.key);
        def.options.forEach((o, i) => setClass(opts[i], 'is-pick', o.value === v));
        row.setAttribute('aria-valuetext', formatValue(def, v));
        setText(why, rowNote(def.key, get));
      },
    };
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
  const holdList = h('div', null, holdViews.map((v) => v.el));
  const holdSelection = createSelection(holdList);
  const holdLevel = h('div.sh-gentle__level--scroll', { data: { level: 'hold' } }, [holdList]);
  keepInView(holdLevel);

  // --------------------------------------------------------------- levels ---
  function showSummary(focusOn) {
    stopCapture();
    ask(false);
    message = null;
    level = 'summary';
    page.setHead(page.homeKicker(inMatch()), 'Controls');
    paintSummary();
    page.setLevel(summaryLevel);
    for (const i of [customItem, holdItem]) delete i.dataset.navFirst;
    const item = focusOn === 'hold' ? holdItem : customItem;
    item.dataset.navFirst = '';
    if (focusOn) focusEl(item);
  }
  function openCustom() {
    level = 'custom';
    page.setHead('Controls', 'Customise keys');
    page.setLevel(customLevel);
    render();
    win.reset();
    const first = linesOf(win.list)[0] || tabsLine;
    focusEl(first);
  }
  function openHold() {
    level = 'hold';
    page.setHead('Controls', 'Hold or toggle');
    for (const v of holdViews) v.sync();
    page.setLevel(holdLevel);
    focusEl(holdViews[0].el);
  }

  /** Esc, pad B and the foot: stop waiting, close the question, or one level up; false at the top. */
  function stepBack() {
    if (asking) {
      ask(false);
      focusEl(resetLine);
      return true;
    }
    if (capture) {
      stopCapture();
      render();
      return true;
    }
    if (level === 'summary') return false;
    showSummary(level === 'hold' ? 'hold' : 'custom');
    return true;
  }
  function back() {
    if (!stepBack()) shell.closePanel(true);
  }

  // ----------------------------------------------------------------- keys ---
  function rootOf() {
    return level === 'summary' ? sumMenu : level === 'hold' ? holdList : customLevel;
  }
  page.el.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target instanceof Element ? e.target : null;
    const root = rootOf();
    const line = t && root.contains(t) ? t.closest(`[${LINE}]`) : null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      if (line?.__view && line.__view.caps && moveLine(line.__view, dir)) return;
      if (asking && line === resetLine) ask(false);
      stepLine(root, line, dir);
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
      ctx.input?.clearBinding?.(c.action, c.slot);
      say(view.row.id, [`${c.key} removed from ${c.label}.`]);
      render();
    }
  });

  // ------------------------------------------------------------- devices ---
  // The gamepad column comes and goes with the pad.
  const offPads = watchPads(() => level === 'summary' && paintSummary());

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p || !page.el.isConnected) return;
    if (p.key === 'bindings' && !capture) render();
    const hv = holdViews.find((v) => v.key === p.key);
    if (hv) hv.sync();
  });

  return {
    el: page.el,
    focusTarget: () => (level === 'summary' ? customItem : linesOf(rootOf())[0] || page.column),
    show() {
      page.ground.show(ctx);
      status.textContent = '';
      tab = CONTROL_TABS[0].id;
      views = {};
      selected = null;
      showSummary(null);
    },
    hide() {
      page.ground.hide();
      stopCapture();
      ask(false);
    },
    /** Esc (pad B): stop waiting for a key, close the reset question, or back one level. */
    onEscape() {
      if (!stepBack()) return false;
      requestSound(page.column, 'back');
      return true;
    },
    /** Dev and previews: open a level. */
    openCustom,
    openHold,
    setTab,
    dispose() {
      stopCapture();
      clearTimeout(statusTimer);
      off();
      win.dispose();
      selection.dispose();
      holdSelection.dispose();
      page.ground.dispose();
      offPads();
    },
  };
}
