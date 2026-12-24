// The Settings panel's rows (panelSettings.js, CONTRACT 9.12): every row of a category — slider,
// choice, style tiles, colour, the crosshair code and the sound check — built once per category
// and synced from the settings getter. The panel owns the page, the window the rows stand in and
// the level flow; it hands this module those plus the settings accessors, and takes back the
// built rows, the typed-value field, the colour picker and the paint / reset helpers. The views
// that change as rows are built (the typed field's, the code row's) are read back through getters
// on the returned object, so they are always live, never a snapshot taken at construction.

import { CROSSHAIR_COLORS, readCrosshair, encodeCrosshair, crosshairColorHex } from '../../../../shared/crosshair.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { LINE, linesOf, pickOpts, stepLine, nextFrame, dropFrame } from './gentle.js';
import {
  SETTINGS_CATEGORIES, SETTING_ROWS, STYLE_ORDER, STYLE_NAMES, COLOR_PRESETS, SOUND_CHECK,
  sliderFraction, sliderValueAt, parseTyped, typedText, isDefault, formatValue,
  stepValue, cycleValue, rowNote,
} from './settingsModel.js';
import { styleIcon, resetIcon } from './settingsIcons.js';
import { applyCrosshairCode, copyCrosshairCode } from './crosshairCode.js';
import { createPresetState } from './presetState.js';

const copyValue = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

/**
 * @param {{ctx: any, shell: any, get: (key: string) => any, set: (key: string, value: any) => void, defaults: () => Record<string, any>, padDrives: () => boolean, page: any, win: any}} deps the panel ctx and shell, its settings accessors, the gentle page (the selected row tip) and the rows window (the typed field measure, the code field sync)
 * @returns {any} the built rows and categories, the typed-value field and colour picker, and the row helpers: say, paint-reset, reset, build-category, close-field, end-drags, the Quality preset state, plus live getters for the typed field and code row views
 */
export function createSettingsRows(deps) {
  const { ctx, shell, get, set, defaults, padDrives, page, win } = deps;
  /** key -> row view: { el, key, reset, sync(), step?(dir), click?(e), note?() } */
  const rows = {};
  /** The open category's views, built once per category. */
  const cats = {};
  const picker = h('input.sh-gentle__picker', { type: 'color', tabindex: -1, 'aria-hidden': 'true' });
  let pickerKey = '';
  picker.addEventListener('input', () => pickerKey && set(pickerKey, picker.value));

  /** Every slider's "end the drag": a drag never outlives the press, the level, the page or a hidden tab. */
  const dragEnds = new Set();
  const endDrags = () => {
    for (const end of dragEnds) end();
  };
  const onHidden = () => {
    if (document.hidden) endDrags();
  };
  document.addEventListener?.('visibilitychange', onHidden);

  /** A row: its label, its control and (for a value with a default) the reset mark, always in place. */
  function rowShell(def, key, ctl, opts = {}) {
    const label = h('span.sh-gentle__label', { text: def.label });
    const reset = opts.reset === false ? h('span.sh-gentle__reset.is-none', { 'aria-hidden': 'true' }) : h('span.sh-gentle__reset.is-default', { data: { reset: '1', sound: 'none' }, 'aria-hidden': 'true' }, [resetIcon()]);
    const el = h(`button.sh-gentle__row${opts.sub ? '.is-sub' : ''}`, { type: 'button', [LINE]: '', data: { key, sound: opts.sound || 'none' }, 'aria-label': def.label }, [
      h('span.sh-gentle__line', null, [label, h('span.sh-gentle__ctl', null, ctl), reset]),
      opts.extra || null,
    ]);
    // The label replaces the row's contents for a screen reader, so the name names the current value.
    const setName = (value) => el.setAttribute('aria-label', value ? `${def.label}: ${value}` : def.label);
    el.addEventListener('pointerdown', () => {
      if (document.activeElement !== el) focusEl(el);
    });
    return { el, reset, setName };
  }

  /** The selected row's line, in the tip. */
  function sayRow(view) {
    if (view.note) page.say(view.note());
    else page.say(rowNote(view.key, get));
  }

  /** The reset mark shows on a row away from its default. */
  function paintReset(view) {
    if (!view.reset || view.reset.classList.contains('is-none')) return;
    const def = defaults()[view.key];
    const at = def === undefined || isDefault(get(view.key), def);
    setClass(view.reset, 'is-default', at);
    const row = SETTING_ROWS[view.key];
    const shown = row.kind === 'slider' ? formatValue(row, def) : row.kind === 'choice' ? formatValue(row, def) : row.kind === 'style' ? STYLE_NAMES[def] : typeof def === 'string' ? def.charAt(0).toUpperCase() + def.slice(1) : '';
    const tip = shown ? `Back to the default: ${shown}` : 'Back to the default';
    if (view.reset.title !== tip) view.reset.title = tip;
  }

  /** Puts a row back to its default (the reset mark, Backspace or Delete, pad Y). */
  function resetRow(view) {
    if (!view || !view.reset || view.reset.classList.contains('is-none')) return false;
    const def = defaults()[view.key];
    if (def === undefined || isDefault(get(view.key), def)) return false;
    set(view.key, copyValue(def));
    requestSound(view.el, 'click');
    return true;
  }

  // The typed value of a slider: one field, over the number it replaces (no row moves). It is a
  // sibling of the rows (an input inside a row button would be invalid), and keys typed in it never
  // reach the game.
  const field = h('input.sh-gentle__valfield', { type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 8, hidden: true });
  field.setAttribute('inputmode', 'decimal');
  field.setAttribute('autocorrect', 'off');
  let fieldView = null;
  function openField(view, def) {
    if (padDrives()) return;
    const lr = win.list.getBoundingClientRect();
    const vr = view.val.getBoundingClientRect();
    field.style.left = `${(vr.left - lr.left).toFixed(1)}px`;
    field.style.top = `${(vr.top - lr.top).toFixed(1)}px`;
    field.style.width = `${Math.max(vr.width, 40).toFixed(1)}px`;
    field.style.height = `${Math.max(vr.height, 20).toFixed(1)}px`;
    field.value = typedText(def, get(view.key));
    field.classList.remove('is-invalid');
    field.setAttribute('aria-label', `Type ${def.label}`);
    fieldView = { view, def };
    field.hidden = false;
    view.val.classList.add('is-typing');
    focusEl(field);
    field.select?.();
    page.say(`Type a value from ${def.format(def.min)} to ${def.format(def.max)}, then Enter. Esc cancels.`);
  }
  /** @param {boolean} commit @param {boolean} refocus */
  function closeField(commit, refocus) {
    if (!fieldView) return;
    const { view, def } = fieldView;
    fieldView = null;
    if (commit) {
      const n = parseTyped(def, field.value);
      if (n !== null && n !== Number(get(view.key))) {
        set(view.key, n);
        requestSound(view.el, 'tick');
      }
    }
    field.hidden = true;
    field.classList.remove('is-invalid');
    view.val.classList.remove('is-typing');
    if (refocus) focusEl(view.el);
    sayRow(view);
  }
  field.addEventListener('keydown', (e) => {
    const at = fieldView;
    if (e.key === 'Enter' && !e.isComposing && at) {
      e.preventDefault();
      if (parseTyped(at.def, field.value) === null) field.classList.add('is-invalid');
      else closeField(true, true);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && at) {
      e.preventDefault();
      closeField(true, true);
      stepLine(win.list, at.view.el, e.key === 'ArrowDown' ? 1 : -1);
    }
    // Keys typed here never reach the game (CONTRACT 10.4); Esc and Tab reach the shell first.
    if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
  });
  field.addEventListener('keyup', (e) => e.stopPropagation());
  field.addEventListener('input', () => field.classList.remove('is-invalid'));
  field.addEventListener('blur', () => closeField(true, false));

  function sliderRow(key, def, sub) {
    const fill = h('i');
    const knob = h('b');
    const track = h('span.sh-gentle__sl', { 'aria-hidden': 'true' }, [fill, knob]);
    const val = h('span.sh-gentle__val', { data: { type: '1' }, title: 'Click to type a value', 'aria-label': 'Click to type a value' });
    const { el, reset, setName } = rowShell(def, key, [track, val], { sub });
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-valuemin', String(def.min));
    el.setAttribute('aria-valuemax', String(def.max));
    let shown = NaN;
    const view = {
      el,
      reset,
      key,
      val,
      sync() {
        const v = Number(get(key));
        if (v === shown) return;
        shown = v;
        const f = sliderFraction(def, v);
        fill.style.transform = `scaleX(${f.toFixed(4)})`;
        knob.style.transform = `translate3d(${(f * 100).toFixed(2)}%, 0, 0)`;
        setText(val, formatValue(def, v));
        el.setAttribute('aria-valuenow', String(v));
        el.setAttribute('aria-valuetext', formatValue(def, v));
        setName(formatValue(def, v));
      },
      step(dir) {
        const next = stepValue(def, get(key), dir);
        if (next !== get(key)) {
          set(key, next);
          requestSound(el, 'tick');
        }
      },
      click(e) {
        // The number (or Enter on the row): type a value. Pad A (also a click with no detail) opens
        // nothing: openField refuses while a pad drives.
        const onNumber = e.target instanceof Element && !!e.target.closest('[data-type]');
        if (onNumber || e.detail === 0) openField(view, def);
      },
    };
    // Drag or tap on the line: the value under the pointer, on the row's curve and step. The line is
    // measured once per press (no layout read while the value redraws it), and a drag applies at most
    // one value a frame, the latest (a mouse moves 125-1000 times a second; each value is applied live
    // and saved by core/settings).
    let dragging = false;
    let rect = null;
    let pendingX = NaN;
    let frame = 0;
    const fromX = (x) => {
      if (!rect || !(rect.width > 0)) return;
      const n = sliderValueAt(def, (x - rect.left) / rect.width);
      if (n !== Number(get(key))) {
        set(key, n);
        requestSound(el, 'tick');
      }
    };
    const flush = () => {
      frame = 0;
      if (Number.isFinite(pendingX)) fromX(pendingX);
      pendingX = NaN;
    };
    track.addEventListener('pointerdown', (e) => {
      dragging = true;
      rect = track.getBoundingClientRect();
      try {
        track.setPointerCapture(e.pointerId);
      } catch {
        /* a synthetic pointer */
      }
      fromX(e.clientX);
    });
    track.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      // No button held: the press ended where this line never heard it. The drag ends, setting nothing.
      if (e.buttons === 0) {
        end();
        return;
      }
      pendingX = e.clientX;
      if (!frame) frame = nextFrame(flush);
    });
    const stop = () => {
      // The last position counts, then the press is over.
      if (frame) {
        dropFrame(frame);
        flush();
      }
      dragging = false;
      rect = null;
    };
    /** Ends a drag without applying a pending move (Esc, the page closing or hidden, the capture lost). */
    const end = () => {
      if (frame) dropFrame(frame);
      frame = 0;
      pendingX = NaN;
      dragging = false;
      rect = null;
    };
    track.addEventListener('pointerup', stop);
    track.addEventListener('pointercancel', end);
    track.addEventListener('lostpointercapture', end);
    dragEnds.add(end);
    return view;
  }

  // The Quality row's state while a picked preset is prepared (presetState.js): before the options,
  // in the control, so the options keep their place.
  const prepState = h('span.sh-gentle__state', { 'aria-hidden': 'true' });
  const prep = createPresetState();
  const quality = () => {
    try {
      return ctx.engine?.getQuality?.() || null;
    } catch {
      return null;
    }
  };
  /** Refresh the Quality row's state from the engine (every frame the page is open). */
  function prepText() {
    const text = prep.text(quality(), performance.now());
    if (prepState.textContent !== text) prepState.textContent = text;
  }
  /** Leaving Settings while a preset is prepared: a word that it goes on, and that nothing waits for it. */
  function presetNote() {
    const q = quality();
    if (q?.pending) shell.toast?.('The new graphics preset is still being prepared. It switches on by itself when ready.', 'info');
  }

  function choiceRow(key, def, sub) {
    const opts = def.options.map((o, i) => h('span.sh-gentle__opt', { text: o.label, data: { pick: i, sound: 'toggle' } }));
    const { el, reset, setName } = rowShell(def, key, [...(key === 'quality' ? [prepState] : []), h('span.sh-gentle__opts', null, opts)], { sub, sound: 'toggle' });
    el.setAttribute('role', 'radiogroup');
    let shown;
    return {
      el,
      reset,
      key,
      sync() {
        const v = get(key);
        if (v === shown) return;
        pickOpts(opts, def.options.findIndex((o) => o.value === v), shown !== undefined);
        shown = v;
        el.setAttribute('aria-valuetext', formatValue(def, v));
        setName(formatValue(def, v));
      },
      step(dir) {
        const next = stepValue(def, get(key), dir);
        if (next !== get(key)) {
          set(key, next);
          requestSound(el, 'toggle');
        }
      },
      click(e) {
        const pick = e.target instanceof Element ? e.target.closest('[data-pick]') : null;
        if (pick) set(key, def.options[Number(pick.dataset.pick)].value);
        else set(key, cycleValue(def, get(key)));
      },
    };
  }

  function styleRow(key, def) {
    const tiles = STYLE_ORDER.map((style) =>
      h(`span.sh-gentle__tile${style === 'auto' ? '.sh-gentle__tile--auto' : ''}`, { data: { style, sound: 'toggle' }, title: STYLE_NAMES[style], 'aria-label': STYLE_NAMES[style] }, style === 'auto' ? [h('span', { text: 'Auto' })] : [styleIcon(style)]),
    );
    const { el, reset, setName } = rowShell(def, key, [h('span.sh-gentle__tiles', null, tiles)], { sound: 'toggle' });
    el.classList.add('sh-gentle__row--tiles');
    el.setAttribute('role', 'radiogroup');
    return {
      el,
      reset,
      key,
      sync() {
        const v = get(key);
        for (const t of tiles) setClass(t, 'is-pick', t.dataset.style === v);
        el.setAttribute('aria-valuetext', STYLE_NAMES[v] || '');
        setName(STYLE_NAMES[v] || '');
      },
      step(dir) {
        const next = stepValue(def, get(key), dir);
        if (next !== get(key)) {
          set(key, next);
          requestSound(el, 'toggle');
        }
      },
      click(e) {
        const t = e.target instanceof Element ? e.target.closest('[data-style]') : null;
        if (t) set(key, t.dataset.style);
        else set(key, cycleValue(def, get(key)));
      },
    };
  }

  function colorRow(key, def, sub) {
    const sw = COLOR_PRESETS.map((name) => {
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      const i = h('i', { data: { color: name, sound: 'toggle' }, title: label, 'aria-label': label });
      i.style.background = CROSSHAIR_COLORS[name];
      return i;
    });
    const custom = h('i.is-custom', { data: { custom: '1', sound: 'click' }, title: 'Any colour', 'aria-label': 'Any colour' });
    const { el, reset, setName } = rowShell(def, key, [h('span.sh-gentle__sw', null, [...sw, custom])], { sub, sound: 'toggle' });
    el.setAttribute('role', 'radiogroup');
    let shown;
    /** Left / Right stand on the custom swatch (after the six presets): Enter then opens the dialog. */
    let onCustom = false;
    const isHex = (v) => typeof v === 'string' && v.startsWith('#');
    const paintCur = () => setClass(custom, 'is-cur', onCustom && !isHex(get(key)));
    const ANY = 'Any colour: Enter opens the colour picker.';
    el.addEventListener('focusin', () => {
      onCustom = isHex(get(key));
      paintCur();
    });
    const openPicker = () => {
      if (padDrives()) return;
      pickerKey = key;
      picker.value = crosshairColorHex(get(key));
      try {
        if (typeof picker.showPicker === 'function') picker.showPicker();
        else picker.click();
      } catch {
        picker.click();
      }
    };
    const view = {
      el,
      reset,
      key,
      note: () => (onCustom && !isHex(get(key)) ? ANY : rowNote(key, get)),
      sync() {
        const v = get(key);
        if (v === shown) return;
        shown = v;
        for (const i of sw) setClass(i, 'is-pick', i.dataset.color === v);
        setClass(custom, 'is-pick', isHex(v));
        custom.style.background = isHex(v) ? v : '';
        if (!isHex(v) && COLOR_PRESETS.includes(v)) onCustom = false;
        paintCur();
        setName(COLOR_PRESETS.includes(v) ? v.charAt(0).toUpperCase() + v.slice(1) : isHex(v) ? `Custom ${v}` : '');
      },
      step(dir) {
        const v = get(key);
        const last = COLOR_PRESETS[COLOR_PRESETS.length - 1];
        // Right from the last preset stands on the custom swatch (not while a pad drives).
        if (dir > 0 && (v === last || isHex(v)) && !onCustom && !padDrives()) {
          onCustom = true;
          paintCur();
          if (document.activeElement === el) sayRow(view);
          requestSound(el, 'hover');
          return;
        }
        if (dir < 0 && (onCustom || isHex(v))) {
          onCustom = false;
          set(key, last);
          paintCur();
          requestSound(el, 'toggle');
          return;
        }
        if (dir > 0 && isHex(v)) return;
        const next = stepValue(def, v, dir);
        if (next !== v) {
          set(key, next);
          requestSound(el, 'toggle');
        }
      },
      click(e) {
        const t = e.target instanceof Element ? e.target.closest('[data-color], [data-custom]') : null;
        if (t && t.dataset.custom) openPicker();
        else if (t) set(key, t.dataset.color);
        else if (onCustom || isHex(get(key))) openPicker();
        else set(key, cycleValue(def, get(key)));
      },
    };
    return view;
  }

  /** The crosshair code: copy yours, or paste a friend's (from the clipboard, else typed in a field). */
  let codeView = null;
  function codeRow(key, def) {
    const code = h('span.sh-gentle__code');
    const copy = h('span.sh-gentle__act', { text: 'Copy', data: { act: '0', sound: 'click' } });
    const paste = h('span.sh-gentle__act', { text: 'Paste', data: { act: '1', sound: 'click' } });
    const { el, reset, setName } = rowShell(def, key, [code, copy, paste], { sound: 'click', reset: false });
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 64, 'aria-label': 'Paste a crosshair code' });
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    const fieldBox = h('div.sh-gentle__paste', { hidden: true }, [input]);
    let cur = 0;
    let mode = '';
    const acts = [copy, paste];
    const paintCur = () => acts.forEach((a, i) => setClass(a, 'is-cur', i === cur));
    function closeCode(refocus) {
      if (fieldBox.hidden) return;
      fieldBox.hidden = true;
      input.classList.remove('is-invalid');
      mode = '';
      if (refocus) focusEl(el);
      win.sync();
    }
    function openCode(m) {
      mode = m;
      fieldBox.hidden = false;
      input.readOnly = m === 'copy';
      input.placeholder = m === 'copy' ? '' : 'BL1-…  then Enter';
      input.value = m === 'copy' ? encodeCrosshair(readCrosshair(get)) : '';
      input.classList.remove('is-invalid');
      focusEl(input);
      if (m === 'copy') input.select();
      win.sync();
    }
    const applyText = (text) => {
      if (applyCrosshairCode(text, set)) {
        shell.toast('Crosshair applied.', 'info');
        return true;
      }
      shell.toast('That is not a crosshair code.', 'error');
      return false;
    };
    async function doCopy() {
      if (await copyCrosshairCode(encodeCrosshair(readCrosshair(get)), globalThis.navigator?.clipboard)) shell.toast('Crosshair code copied.', 'info');
      else {
        openCode('copy');
        shell.toast('Select the code and press Ctrl+C to copy it.', 'info');
      }
    }
    async function doPaste() {
      let text = null;
      try {
        text = typeof globalThis.navigator?.clipboard?.readText === 'function' ? await globalThis.navigator.clipboard.readText() : null;
      } catch {
        text = null;
      }
      if (typeof text === 'string' && text.trim()) applyText(text.trim());
      else openCode('paste');
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (mode === 'paste') {
          if (applyText(input.value)) closeCode(true);
          else input.classList.add('is-invalid');
        } else closeCode(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        closeCode(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const lines = linesOf(win.list);
        const next = lines[lines.indexOf(el) + 1];
        closeCode(false);
        focusEl(next || el);
      }
      // Keys typed here never reach the game (CONTRACT 10.4); Esc and Tab reach the shell first.
      if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('input', () => input.classList.remove('is-invalid'));
    paintCur();
    codeView = {
      el,
      reset,
      key,
      fieldBox,
      field: input,
      closeField: closeCode,
      sync() {
        const text = encodeCrosshair(readCrosshair(get));
        setText(code, text);
        setName(text);
      },
      step(dir) {
        const next = Math.min(1, Math.max(0, cur + dir));
        if (next !== cur) {
          cur = next;
          paintCur();
          requestSound(el, 'hover');
        }
      },
      click(e) {
        const t = e.target instanceof Element ? e.target.closest('[data-act]') : null;
        if (t) {
          cur = Number(t.dataset.act);
          paintCur();
        }
        if (cur === 0) doCopy();
        else doPaste();
      },
    };
    return codeView;
  }

  /** Sound check: plays, sets nothing. The tip lists the sounds; Left / Right pick one; a click plays it. */
  function soundRow(key, def) {
    const name = h('span.sh-gentle__opt.sh-gentle__opt--sound.is-pick', { text: SOUND_CHECK[0].label });
    const { el, reset, setName } = rowShell(def, key, [name, h('i.sh-gentle__chev.sh-gentle__chev--r', { 'aria-hidden': 'true' })], { sound: 'none', reset: false });
    let cur = 0;
    // Heard as in a match: with what a match plays after it (SOUND_CHECK `then`).
    const play = () => {
      ctx.audio?.play?.(SOUND_CHECK[cur].id);
      for (const [id, delay] of SOUND_CHECK[cur].then || []) ctx.audio?.play?.(id, { delay });
    };
    const words = SOUND_CHECK.map((s, i) =>
      h('span.sh-gentle__act.sh-gentle__act--word', { text: s.label, data: { play: i, sound: 'none' }, onclick: () => { cur = i; paint(); play(); } }),
    );
    const paint = () => {
      setText(name, SOUND_CHECK[cur].label);
      setName(SOUND_CHECK[cur].label);
      words.forEach((w, i) => setClass(w, 'is-cur', i === cur));
    };
    paint();
    const view = {
      el,
      reset,
      key,
      // Hit · Headshot · Kill …: the sounds as words in the tip, the one Left / Right stand on underlined.
      note: () => words.flatMap((w, i) => (i ? [h('span.sh-gentle__dot', { text: '·', 'aria-hidden': 'true' }), w] : [w])),
      sync() {},
      step(dir) {
        const next = Math.min(words.length - 1, Math.max(0, cur + dir));
        if (next !== cur) {
          cur = next;
          paint();
          requestSound(el, 'hover');
        }
      },
      // Heard exactly as in a match, at the current levels (no click on top of it).
      click: () => play(),
    };
    return view;
  }

  function buildRow(key, sub) {
    const def = SETTING_ROWS[key];
    let view;
    if (def.kind === 'slider') view = sliderRow(key, def, sub);
    else if (def.kind === 'choice') view = choiceRow(key, def, sub);
    else if (def.kind === 'style') view = styleRow(key, def);
    else if (def.kind === 'color') view = colorRow(key, def, sub);
    else if (def.kind === 'code') view = codeRow(key, def);
    else view = soundRow(key, def);
    view.el.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('[data-reset]')) {
        resetRow(view);
        return;
      }
      view.click?.(e);
    });
    view.el.__view = view;
    rows[key] = view;
    return view;
  }

  function buildCategory(id) {
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
    const views = cat.rows.map((k) => buildRow(k, !!SETTING_ROWS[k].parent));
    const nodes = [];
    for (const v of views) {
      nodes.push(v.el);
      if (v.fieldBox) nodes.push(v.fieldBox);
    }
    const state = { id, views, nodes };
    cats[id] = state;
    return state;
  }
  return {
    rows, cats, field, picker, sayRow, paintReset, resetRow, buildCategory, closeField, endDrags, prepText, presetNote,
    get fieldView() { return fieldView; },
    get codeView() { return codeView; },
    dispose() { document.removeEventListener?.('visibilitychange', onHidden); },
  };
}
