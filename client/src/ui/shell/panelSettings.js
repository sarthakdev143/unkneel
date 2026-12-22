// Settings v3, "a gentle flow" (CONTRACT 9.12; gentle.js, gentle.css, settingsModel.js), after the
// 2026-11-21 friction pass. Seven categories first, like the Pause (each says what it holds as it is
// selected); a category opens on all its rows at once, its essentials first: no fold, two levels at
// most. Controls is one of them and shows the key list (panelControls.createKeyList). The selected
// row's one explanation stands in the page's tip under the rows, so no row grows. A slider's number
// can be clicked and typed; a row that is not at its default shows a reset mark. The crosshair preview
// stands at the centre of the screen; the HUD size is drawn on the HUD's corners. Every persisted
// setting except the callsign, the loadout, the keys and hold or toggle (Controls) is here. Values
// are written only by emitting UI_SET_SETTING; the rows follow SETTINGS_CHANGED.
//
// Keys: Up / Down (d-pad) walk the lines, Left / Right step the selected row's value, Enter (pad A)
// opens a category, cycles a choice or (a keyboard) types a slider's value, Backspace or Delete (pad
// Y) puts the selected row back to its default, Esc (pad B) steps back one level.

import { EV } from '../../../../shared/events.js';
import { TEAM_NAMES, isTeamMode, GAME_VERSION } from '../../../../shared/constants.js';
import { LICENSES_PAGE } from './licenses.js';
import { CROSSHAIR_KEYS, CROSSHAIR_COLORS, readCrosshair, encodeCrosshair, crosshairColorHex } from '../../../../shared/crosshair.js';
import { hudSizeScale } from '../../../../shared/hudSize.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createGentlePage, menuItem, stepLine, linesOf, createWindow, createSelection, LINE, padPresent, watchPads, keepInView, nextFrame, dropFrame, inIdle, pickOpts } from './gentle.js';
import { createKeyList } from './panelControls.js';
import {
  SETTINGS_CATEGORIES, SETTING_ROWS, categoryTip, visibleRows, stepValue, cycleValue, rowNote, STYLE_ORDER, STYLE_NAMES, COLOR_PRESETS, SOUND_CHECK,
  sliderFraction, sliderValueAt, parseTyped, typedText, isDefault, formatValue,
} from './settingsModel.js';
import { createCrosshairPreview } from './crosshairPreview.js';
import { applyCrosshairCode, copyCrosshairCode } from './crosshairCode.js';
import { weaponGlyph } from './glyphs.js';
import { formatClock, portalOwnsFullscreen } from './model.js';
import { goalLine } from '../modeGoal.js';
import { createPresetState } from './presetState.js';

const RESET_ARM_MS = 5000;
const SVG_NS = 'http://www.w3.org/2000/svg';
/** Pad Y (the standard mapping's button 3): puts the selected row back to its default. */
const PAD_RESET_BUTTON = 3;

/**
 * A small drawing of a crosshair style for its tile (after the figures of shared/crosshair.js), as an
 * image: ten inline SVGs of five shapes each cost the first open of Crosshair their style, layout and
 * path work on the click; one background image each is decoded off the main thread.
 */
const ICON_INK = '#eceae6'; // --bl-color-text (CONTRACT 10.2): an image cannot read currentColor
const iconCache = new Map();
export function styleIconSvg(style) {
  const t = 1.5;
  const g = 2;
  const s = 5.5;
  const out = [];
  const rect = (x, y, w, hh, extra = '') => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${ICON_INK}"${extra}/>`);
  const arm = (dir) => {
    if (dir === 'u') rect(-t / 2, -g - s, t, s);
    if (dir === 'd') rect(-t / 2, g, t, s);
    if (dir === 'l') rect(-g - s, -t / 2, s, t);
    if (dir === 'r') rect(g, -t / 2, s, t);
  };
  const line = (d) => out.push(`<path d="${d}" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/>`);
  if (style === 'plus' || style === 'plusdot') ['u', 'd', 'l', 'r'].forEach(arm);
  if (style === 't') ['d', 'l', 'r'].forEach(arm);
  if (style === 'x') for (const a of [45, 135, 225, 315]) rect(g, -t / 2, s, t, ` transform="rotate(${a})"`);
  if (style === 'circle' || style === 'circledot') out.push(`<circle r="5.5" fill="none" stroke="${ICON_INK}" stroke-width="${t}"/>`);
  if (style === 'chevron') line('M-5 4 0 -1 5 4');
  if (style === 'brackets') line('M-3 -6H-6V6H-3M3 -6H6V6H3');
  if (style === 'dot' || style === 'plusdot' || style === 'circledot' || style === 'brackets') out.push(`<circle r="1.3" fill="${ICON_INK}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24">${out.join('')}</svg>`;
}
function styleIcon(style) {
  if (!iconCache.has(style)) iconCache.set(style, `url("data:image/svg+xml,${encodeURIComponent(styleIconSvg(style))}")`);
  const el = h('i.sh-gentle__ico', { 'aria-hidden': 'true' });
  el.style.backgroundImage = iconCache.get(style);
  return el;
}

/** The reset mark: a hairline turn-back arrow. */
function resetIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.6h2.6');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.3');
  svg.append(p);
  return svg;
}

const copyValue = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

export function createSettingsPanel(ctx, shell) {
  const set = (key, value) => ctx.events.emit(EV.UI_SET_SETTING, { key, value });
  const get = (key) => ctx.settings?.get?.(key);
  const defaults = () => ctx.settings?.defaults || {};
  const inMatch = () => {
    const s = ctx.app?.getState?.();
    return s === 'preround' || s === 'live';
  };
  // A pad cannot type, nor drive the browser's colour dialog.
  const padDrives = () => ctx.input?.getDevice?.() === 'gamepad';

  /** 'menu', or the open category's id. */
  let level = 'menu';
  let lastCat = SETTINGS_CATEGORIES[0].id;
  let armedTimer = null;
  const devices = { touch: false, gamepad: false };
  // What the platform provides itself here: a portal that gives fullscreen does not let the game
  // ask for it (9.14), so the Settings row for it is not shown.
  const platformProvides = portalOwnsFullscreen(ctx.portal) ? 'fullscreen' : null;

  const page = createGentlePage({ name: 'settings', label: 'Settings', onBack: back });

  // ------------------------------------------------------------ level 1 ---
  const sayCategory = (id) => page.say(categoryTip(id, devices, platformProvides));
  const items = SETTINGS_CATEGORIES.map((c) => {
    const item = menuItem(c.label, () => openCategory(c.id));
    item.dataset.id = c.id;
    item.addEventListener('pointermove', () => {
      if (document.activeElement !== item) focusEl(item);
    });
    item.addEventListener('focus', () => sayCategory(c.id));
    return item;
  });
  const resetLabel = h('span', { text: 'Reset to defaults' });
  const resetItem = h('button.sh-gentle__item.sh-gentle__item--quiet', { type: 'button', [LINE]: '', data: { id: 'reset', sound: 'click' }, onclick: onReset }, [resetLabel]);
  resetItem.addEventListener('pointermove', () => {
    if (document.activeElement !== resetItem) focusEl(resetItem);
  });
  const RESET_WHY = 'Resets settings and keys. Keeps your callsign and loadout.';
  resetItem.addEventListener('focus', () => page.say(RESET_WHY));
  // About and the version (moved off Home, v4), one quiet line at the foot of the list. LICENCES is a
  // line of the menu like the rest: the arrows and the d-pad reach it, Enter, a click or pad A open
  // the licences of what the game bundles (a page the build writes, licenses.js) in a new tab. A tab
  // asked for by a pad alone may be refused (a pad press is no user activation): the tip gives the address.
  const LICENCES_WHY = 'The licences of the fonts and icons the game ships. Opens in a new tab.';
  const licences = h('button.sh-gentle__licences', { type: 'button', [LINE]: '', data: { id: 'licences', sound: 'click', href: LICENSES_PAGE }, text: 'Licences' });
  licences.addEventListener('click', () => {
    let tab = null;
    try {
      // (With 'noopener' open() returns null even when the tab opens: the opener is cut by hand.)
      tab = globalThis.window?.open?.(LICENSES_PAGE, '_blank') ?? null;
      if (tab) tab.opener = null;
    } catch {
      tab = null;
    }
    if (!tab) page.say(`The licences: ${new URL(LICENSES_PAGE, globalThis.location?.href || 'http://localhost/').href}`);
  });
  licences.addEventListener('pointermove', () => {
    if (document.activeElement !== licences) focusEl(licences);
  });
  licences.addEventListener('focus', () => page.say(LICENCES_WHY));
  const about = h('p.sh-gentle__about.sh-num', null, [`About · v${GAME_VERSION} · `, licences]);
  const menu = h('nav.sh-gentle__menu', { 'aria-label': 'Settings categories' }, [...items, h('hr.sh-gentle__rule'), resetItem, about]);
  const menuLevel = h('div.sh-gentle__level--scroll', { data: { level: 'menu' } }, [menu]);
  keepInView(menuLevel);

  function disarm() {
    clearTimeout(armedTimer);
    armedTimer = null;
    setText(resetLabel, 'Reset to defaults');
    resetItem.classList.remove('is-armed');
    resetItem.dataset.sound = 'click';
  }
  function onReset() {
    if (!armedTimer) {
      // Two presses: the first one only arms it (and sounds a click).
      setText(resetLabel, 'Press again to reset');
      resetItem.classList.add('is-armed');
      armedTimer = setTimeout(disarm, RESET_ARM_MS);
      return;
    }
    // The shell reads data-sound once this handler returns: this press is the confirmation.
    clearTimeout(armedTimer);
    armedTimer = null;
    resetItem.dataset.sound = 'confirm';
    setTimeout(disarm, 0);
    ctx.events.emit(EV.UI_RESET_SETTINGS, {});
    syncAll();
    shell.toast('Settings and keys are back to their defaults. Callsign and loadout were kept.', 'info');
  }

  // ------------------------------------------------------------- rows ---
  /** key -> row view: { el, key, reset, sync(), step?(dir), click?(e), note?() } */
  const rows = {};
  /** The open category's views, built once per category. */
  const cats = {};
  const win = createWindow();
  const selection = createSelection(win.list);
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

  /** Shows the rows the category has now (devices, the switches of sub-rows). */
  function paintVisible(state) {
    const shown = new Set(visibleRows(state.id, { devices, get, platformProvides }).map((r) => r.key));
    for (const v of state.views) {
      const hide = !shown.has(v.key);
      if (v.el.hidden !== hide) v.el.hidden = hide;
      if (hide && v.closeField) v.closeField(false);
    }
    win.sync();
  }

  // ------------------------------------------------------------ previews ---
  const xhair = createCrosshairPreview();
  page.xp.append(xhair.el, h('span.sh-gentle__xpk', { text: 'Preview' }));
  const refreshCrosshair = () => {
    xhair.update(readCrosshair(get));
    codeView?.sync();
  };

  // The HUD corners the player knows, at the chosen size: in a match from the match itself.
  const hudA = h('span.sh-gentle__hud-m');
  const hudB = h('span.sh-gentle__hud-m');
  const hudClock = h('span.sh-gentle__hud-m');
  const hudLimit = h('span.sh-gentle__hudcap');
  const hudTop = h('div.sh-gentle__hudtop', null, [
    h('span.sh-gentle__hudcap.sh-gentle__hudcap--alpha', { text: TEAM_NAMES[1] }),
    hudA,
    h('span.sh-gentle__hudclock', null, [hudClock, hudLimit]),
    hudB,
    h('span.sh-gentle__hudcap.sh-gentle__hudcap--bravo', { text: TEAM_NAMES[2] }),
  ]);
  const gunGlyph = h('span');
  const gunName = h('span.sh-gentle__hudname');
  const gunMode = h('span.sh-gentle__hudcap');
  const gunMag = h('span.sh-gentle__hud-l');
  const gunReserve = h('span.sh-gentle__hudsmall');
  const lethalN = h('span.sh-gentle__hudsmall', { text: '1' });
  const tacticalN = h('span.sh-gentle__hudsmall', { text: '2' });
  const lethalK = h('span.sh-gentle__hudcap', { text: 'G' });
  const tacticalK = h('span.sh-gentle__hudcap', { text: 'F' });
  const kit = (n, k) => h('span.sh-gentle__hudline', null, [n, k]);
  const hudGun = h('div.sh-gentle__hudgun', null, [
    h('div.sh-gentle__hudline', null, [gunGlyph, gunName, gunMode]),
    h('div.sh-gentle__hudline.sh-gentle__hudline--ammo', null, [gunMag, gunReserve]),
    h('div.sh-gentle__hudline.sh-gentle__hudline--kit', null, [kit(lethalN, lethalK), kit(tacticalN, tacticalK)]),
  ]);
  page.hud.append(hudTop, hudGun);
  let hudWeapon = '';
  let hudTick = 0;
  function paintHud() {
    page.hud.style.setProperty('--g-hud', String(hudSizeScale(get('hudSize'))));
    const match = inMatch() ? ctx.game?.getMatch?.() : null;
    const teams = match ? isTeamMode(match.mode) : true;
    hudTop.hidden = !teams;
    if (match && teams) {
      const s = ctx.game.getTeamScores?.() || [0, 0];
      setText(hudA, String(s[0]));
      setText(hudB, String(s[1]));
      const left = ctx.game.getPhaseTimeLeft?.() || 0;
      setText(hudClock, left > 0 ? formatClock(left) : '');
      setText(hudLimit, match.scoreLimit ? goalLine(match.mode, match.scoreLimit) : '');
    } else if (!match) {
      setText(hudA, '3');
      setText(hudB, '2');
      setText(hudClock, '4:12');
      setText(hudLimit, 'First to 5 rounds');
    }
    // The gun: in a match the one in the hands with its live ammo and kit (getLocalState), else the
    // loadout's primary, full.
    const st = match ? ctx.game?.getLocalState?.() : null;
    // (The knife has no ammo: with it out, the primary's count shows, as the HUD keeps it.)
    const gunSlot = st ? (st.slot === 1 ? 1 : 0) : -1;
    const held = gunSlot >= 0 ? st.weapons?.[gunSlot] : match ? ctx.game?.getLocalView?.()?.weaponId : null;
    const id = held && WEAPONS[held] ? held : ctx.game?.getLoadout?.()?.primary || get('loadout')?.primary || 'kr7';
    const w = WEAPONS[id] || WEAPONS.kr7;
    if (id !== hudWeapon) {
      hudWeapon = id;
      gunGlyph.replaceChildren(weaponGlyph(w.id) || '');
      setText(gunName, w.name);
      setText(gunMode, w.fireMode === 'auto' ? 'Auto' : w.fireMode === 'semi' ? 'Semi' : w.fireMode || '');
    }
    const live = gunSlot >= 0 && Array.isArray(st.ammo);
    setText(gunMag, String(live ? st.ammo[gunSlot] : w.magSize || 30));
    setText(gunReserve, `/ ${live ? st.reserve?.[gunSlot] ?? 0 : w.reserve || 90}`);
    setText(lethalN, String(st && Number.isFinite(st.lethalCount) ? st.lethalCount : 1));
    setText(tacticalN, String(st && Number.isFinite(st.tacticalCount) ? st.tacticalCount : 2));
    setText(lethalK, ctx.input?.keyFor?.('lethal') || 'G');
    setText(tacticalK, ctx.input?.keyFor?.('tactical') || 'F');
  }

  // ------------------------------------------------------------- levels ---
  const level2 = h('div', { data: { level: 'category' } }, [win.el, picker]);
  let previewFrame = 0;
  /** The key list of the Controls category, built on its first visit (or in idle time before it). */
  let keyList = null;
  // After the page opens, every category's rows are built in idle time, one category a step, so a
  // click on one only shows it (building Crosshair's thirteen rows on the click made a long frame).
  let cancelPrebuild = () => {};
  function prebuild() {
    cancelPrebuild();
    const steps = SETTINGS_CATEGORIES.filter((c) => !(c.keys ? keyList : cats[c.id])).map((c) => () => {
      if (c.keys) {
        keyList = keyList || createKeyList(ctx, shell, page);
        keyList.prepare();
      }
      else if (!cats[c.id]) buildCategory(c.id);
    });
    cancelPrebuild = inIdle(steps);
  }

  function showMenu(focus) {
    endDrags();
    closeField(false, false);
    keyList?.hide();
    level = 'menu';
    page.setHead(page.homeKicker(inMatch()), 'Settings');
    page.setLevel(menuLevel);
    page.xp.hidden = true;
    page.hud.hidden = true;
    for (const i of items) delete i.dataset.navFirst;
    const item = items.find((i) => i.dataset.id === lastCat) || items[0];
    item.dataset.navFirst = '';
    if (focus) focusEl(item);
  }

  function openCategory(id) {
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
    if (!cat) return;
    endDrags();
    level = id;
    lastCat = id;
    disarm();
    page.setHead('Settings', cat.label);
    // A preview comes in one frame after its rows (it fades in over 220 ms anyway), so the first open
    // of Crosshair or HUD never lays out and draws both in one frame.
    page.xp.hidden = true;
    page.hud.hidden = true;
    if (id === 'crosshair' || id === 'hud') {
      dropFrame(previewFrame);
      previewFrame = nextFrame(() => {
        previewFrame = 0;
        if (level !== id) return;
        page.xp.hidden = id !== 'crosshair';
        page.hud.hidden = id !== 'hud';
      });
    }
    if (cat.keys) {
      keyList = keyList || createKeyList(ctx, shell, page);
      page.setLevel(keyList.el);
      keyList.show();
      focusEl(keyList.first());
      return;
    }
    const state = cats[id] || buildCategory(id);
    for (const v of state.views) {
      v.sync();
      paintReset(v);
    }
    win.list.replaceChildren(...state.nodes, field);
    paintVisible(state);
    page.setLevel(level2);
    win.reset();
    if (id === 'crosshair') refreshCrosshair();
    if (id === 'hud') paintHud();
    const first = linesOf(win.list)[0];
    if (first) focusEl(first);
  }

  /** Esc, pad B and the foot: one level up; false at the top (the shell then closes the page). */
  function stepBack() {
    if (fieldView) {
      closeField(false, true);
      return true;
    }
    if (codeView && !codeView.fieldBox.hidden && codeView.fieldBox.contains(document.activeElement)) {
      codeView.closeField(true);
      return true;
    }
    if (level === 'controls' && keyList?.onEscape()) return true;
    if (level === 'menu') return false;
    showMenu(true);
    return true;
  }
  function back() {
    if (!stepBack()) shell.closePanel(true);
  }

  // --------------------------------------------------------------- keys ---
  const focusedView = () => {
    const a = document.activeElement;
    return a && win.list.contains(a) ? a.closest?.(`[${LINE}]`)?.__view || null : null;
  };
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    // The key list handles its own keys.
    if (level === 'controls') return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.tagName === 'INPUT') return;
    const root = level === 'menu' ? menu : win.list;
    const line = t && root.contains(t) ? t.closest(`[${LINE}]`) : null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      stepLine(root, line, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const view = line?.__view;
      if (!view?.step) return;
      e.preventDefault();
      e.stopPropagation();
      view.step(e.key === 'ArrowRight' ? 1 : -1);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && line?.__view) {
      e.preventDefault();
      e.stopPropagation();
      resetRow(line.__view);
    }
  }
  page.el.addEventListener('keydown', onKey);

  // The selected row says what it does, in the tip, as it takes the focus.
  win.list.addEventListener('focusin', (e) => {
    const view = e.target instanceof Element ? e.target.closest(`[${LINE}]`)?.__view : null;
    if (view) sayRow(view);
  });

  // --------------------------------------------------------- the devices ---
  // Touch rows only where touch controls are on; gamepad rows only while a pad is present.
  const offPads = watchPads(() => paintDevices());
  function paintDevices() {
    devices.touch = ctx.input?.isTouchEnabled?.() === true;
    devices.gamepad = padPresent(ctx);
    if (level === 'menu' && items.some((item) => item.dataset.id === 'mouse' && item === document.activeElement)) sayCategory('mouse');
    const state = cats[level];
    if (state) paintVisible(state);
  }

  function syncAll() {
    for (const v of Object.values(rows)) {
      v.sync();
      paintReset(v);
    }
    const state = cats[level];
    if (state) paintVisible(state);
    refreshCrosshair();
    if (level === 'hud') paintHud();
    const fv = focusedView();
    if (fv) sayRow(fv);
  }

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p) return;
    const view = rows[p.key];
    if (view) {
      view.sync();
      paintReset(view);
      if (focusedView() === view) sayRow(view);
    }
    if (CROSSHAIR_KEYS.includes(p.key)) refreshCrosshair();
    if (p.key === 'hudSize' && level === 'hud') paintHud();
    // A switch with a row under it (Outline, Centre dot, Team voice): that row comes and goes with it.
    const state = cats[level];
    if (state && (p.key === 'crosshairOutline' || p.key === 'crosshairDot' || p.key === 'voice')) paintVisible(state);
  });

  // Pad Y puts the selected row back to its default (polled: core/input sends only the d-pad, A and B to menus).
  let padResetDown = true;
  function pollPadReset() {
    let down = false;
    try {
      for (const p of globalThis.navigator?.getGamepads?.() || []) if (p?.buttons?.[PAD_RESET_BUTTON]?.pressed) down = true;
    } catch {
      down = false;
    }
    if (down && !padResetDown && level !== 'menu' && level !== 'controls') resetRow(focusedView());
    padResetDown = down;
  }

  return {
    el: page.el,
    focusTarget: () => (level === 'menu' ? items.find((i) => i.dataset.id === lastCat) || items[0] : level === 'controls' && keyList ? keyList.first() : linesOf(win.list)[0] || page.column),
    show() {
      page.ground.show(ctx);
      disarm();
      paintDevices();
      lastCat = SETTINGS_CATEGORIES[0].id;
      padResetDown = true;
      showMenu(false);
      syncAll();
      prebuild();
    },
    hide() {
      presetNote();
      endDrags();
      cancelPrebuild();
      page.ground.hide();
      disarm();
      closeField(false, false);
      codeView?.closeField(false);
      keyList?.hide();
    },
    update() {
      if (rows.quality) prepText();
      // Pad Y is read only while a pad is known to be there (no getGamepads() call every frame otherwise).
      if (devices.gamepad || ctx.input?.getDevice?.() === 'gamepad') pollPadReset();
      // In a match the HUD preview's clock follows the match, a few times a second.
      if (level !== 'hud' || !inMatch()) return;
      hudTick += 1;
      if (hudTick % 15 === 0) paintHud();
    },
    /** Esc (pad B): back one level, or close the field a value or the code is typed in. */
    onEscape() {
      if (!stepBack()) return false;
      requestSound(page.column, 'back');
      return true;
    },
    /** Dev and previews: open a category. */
    openCategory,
    dispose() {
      endDrags();
      document.removeEventListener?.('visibilitychange', onHidden);
      cancelPrebuild();
      off();
      win.dispose();
      selection.dispose();
      keyList?.dispose();
      page.ground.dispose();
      offPads();
    },
  };
}
