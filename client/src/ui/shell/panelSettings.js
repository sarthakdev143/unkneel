// Settings v3, "a gentle flow" (CONTRACT 9.12; gentle.js, gentle.css, settingsModel.js). Six
// categories first, like the Pause; a category opens on one or two essentials and keeps the rest
// behind "More options", opened in place. Only the selected row has its explanation line. The
// crosshair preview stands at the centre of the screen; the HUD size is drawn on the HUD's corners.
// Every persisted setting except the callsign, the loadout, the keys and hold or toggle (Controls)
// is here. Values are written only by emitting UI_SET_SETTING; the rows follow SETTINGS_CHANGED.
//
// Keys: Up / Down (d-pad) walk the lines, Left / Right step the selected row's value, Enter (pad A)
// opens a category or cycles a choice, Esc (pad B) steps back one level.

import { EV } from '../../../../shared/events.js';
import { TEAM_NAMES, isTeamMode, GAME_VERSION } from '../../../../shared/constants.js';
import { LICENSES_PAGE } from './licenses.js';
import { CROSSHAIR_KEYS, CROSSHAIR_COLORS, readCrosshair, encodeCrosshair, crosshairColorHex } from '../../../../shared/crosshair.js';
import { hudSizeScale } from '../../../../shared/hudSize.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createGentlePage, menuItem, stepLine, linesOf, createWindow, createSelection, LINE, padPresent, watchPads, keepInView } from './gentle.js';
import {
  SETTINGS_CATEGORIES, SETTING_ROWS, visibleRows, stepValue, cycleValue, rowNote, moreNote,
  STYLE_ORDER, STYLES_SHOWN, STYLE_NAMES, COLOR_PRESETS, SOUND_CHECK, sliderFraction, formatValue,
} from './settingsModel.js';
import { createCrosshairPreview } from './crosshairPreview.js';
import { applyCrosshairCode, copyCrosshairCode } from './crosshairCode.js';
import { weaponGlyph } from './glyphs.js';
import { formatClock } from './model.js';

const RESET_ARM_MS = 5000;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** A small drawing of a crosshair style for its tile (after the figures of shared/crosshair.js). */
function styleIcon(style) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k of Object.keys(attrs)) n.setAttribute(k, String(attrs[k]));
    svg.append(n);
  };
  const t = 1.5;
  const g = 2;
  const s = 5.5;
  const arm = (dir) => {
    if (dir === 'u') add('rect', { x: -t / 2, y: -g - s, width: t, height: s, fill: 'currentColor' });
    if (dir === 'd') add('rect', { x: -t / 2, y: g, width: t, height: s, fill: 'currentColor' });
    if (dir === 'l') add('rect', { x: -g - s, y: -t / 2, width: s, height: t, fill: 'currentColor' });
    if (dir === 'r') add('rect', { x: g, y: -t / 2, width: s, height: t, fill: 'currentColor' });
  };
  const dot = () => add('circle', { r: 1.3, fill: 'currentColor' });
  if (style === 'plus' || style === 'plusdot') ['u', 'd', 'l', 'r'].forEach(arm);
  if (style === 't') ['d', 'l', 'r'].forEach(arm);
  if (style === 'x') for (const a of [45, 135, 225, 315]) add('rect', { x: g, y: -t / 2, width: s, height: t, fill: 'currentColor', transform: `rotate(${a})` });
  if (style === 'circle' || style === 'circledot') add('circle', { r: 5.5, fill: 'none', stroke: 'currentColor', 'stroke-width': t });
  if (style === 'chevron') add('path', { d: 'M-5 4 0 -1 5 4', fill: 'none', stroke: 'currentColor', 'stroke-width': t });
  if (style === 'brackets') add('path', { d: 'M-3 -6H-6V6H-3M3 -6H6V6H3', fill: 'none', stroke: 'currentColor', 'stroke-width': t });
  if (style === 'dot' || style === 'plusdot' || style === 'circledot' || style === 'brackets') dot();
  return svg;
}

export function createSettingsPanel(ctx, shell) {
  const set = (key, value) => ctx.events.emit(EV.UI_SET_SETTING, { key, value });
  const get = (key) => ctx.settings?.get?.(key);
  const inMatch = () => {
    const s = ctx.app?.getState?.();
    return s === 'preround' || s === 'live';
  };

  /** 'menu', or the open category's id. */
  let level = 'menu';
  let lastCat = SETTINGS_CATEGORIES[0].id;
  let armedTimer = null;
  const devices = { touch: false, gamepad: false };

  const page = createGentlePage({ name: 'settings', label: 'Settings', onBack: back });

  // ------------------------------------------------------------ level 1 ---
  const items = SETTINGS_CATEGORIES.map((c) => {
    const item = menuItem(c.label, () => openCategory(c.id));
    item.dataset.id = c.id;
    item.addEventListener('pointermove', () => {
      if (document.activeElement !== item) focusEl(item);
    });
    return item;
  });
  const resetLabel = h('span', { text: 'Reset to defaults' });
  const resetItem = h('button.sh-gentle__item.sh-gentle__item--quiet', { type: 'button', [LINE]: '', data: { id: 'reset', sound: 'click' }, onclick: onReset }, [resetLabel]);
  resetItem.addEventListener('pointermove', () => {
    if (document.activeElement !== resetItem) focusEl(resetItem);
  });
  const resetWhy = h('span.sh-gentle__why.sh-gentle__why--item', { text: 'Resets settings and keys. Keeps your callsign and loadout.' });
  // Controls (the keys, hold or toggle) is a line of Settings: Home has one door, the gear (v4).
  const controlsItem = menuItem('Controls', () => shell.openPanel('controls'));
  controlsItem.dataset.id = 'controls';
  controlsItem.addEventListener('pointermove', () => {
    if (document.activeElement !== controlsItem) focusEl(controlsItem);
  });
  // The version lives here, not on Home: one quiet line at the foot of the list.
  // The licences of what the game bundles (the icons, the fonts): a page the build writes (licenses.js).
  const licences = h('a.sh-gentle__licences', { href: LICENSES_PAGE, target: '_blank', rel: 'noopener noreferrer', text: 'Licences' });
  const about = h('p.sh-gentle__about.sh-num', null, [`About · v${GAME_VERSION} · `, licences]);
  const menu = h('nav.sh-gentle__menu', { 'aria-label': 'Settings categories' }, [...items, controlsItem, h('hr.sh-gentle__rule'), resetItem, resetWhy, about]);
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
  /** key -> row view: { el, key, sync(), step?(dir), enter?() } */
  const rows = {};
  /** The open category's views, built once per category. */
  const cats = {};
  const win = createWindow();
  const selection = createSelection(win.list);
  const picker = h('input.sh-gentle__picker', { type: 'color', tabindex: -1, 'aria-hidden': 'true' });
  let pickerKey = '';
  picker.addEventListener('input', () => pickerKey && set(pickerKey, picker.value));

  function shell2(row, key, ctl, opts = {}) {
    const label = h('span.sh-gentle__label', { text: row.label });
    const why = h('span.sh-gentle__why');
    const el = h(`button.sh-gentle__row${opts.sub ? '.is-sub' : ''}`, { type: 'button', [LINE]: '', data: { key, sound: opts.sound || 'none' }, 'aria-label': row.label }, [
      h('span.sh-gentle__line', null, [label, h('span.sh-gentle__ctl', null, ctl)]),
      opts.extra || null,
      why,
    ]);
    el.addEventListener('pointerdown', () => {
      if (document.activeElement !== el) focusEl(el);
    });
    return { el, why };
  }

  /** Writes the explanation line of a row (only the selected one shows it). */
  function paintWhy(view) {
    if (view.paintWhy) return view.paintWhy();
    setText(view.why, rowNote(view.key, get));
  }

  function sliderRow(key, def, sub) {
    const fill = h('i');
    const knob = h('b');
    const track = h('span.sh-gentle__sl', { 'aria-hidden': 'true' }, [fill, knob]);
    const val = h('span.sh-gentle__val');
    const { el, why } = shell2(def, key, [track, val], { sub });
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-valuemin', String(def.min));
    el.setAttribute('aria-valuemax', String(def.max));
    let shown = NaN;
    const view = {
      el,
      why,
      key,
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
      },
      step(dir) {
        const next = stepValue(def, get(key), dir);
        if (next !== get(key)) {
          set(key, next);
          requestSound(el, 'tick');
        }
      },
    };
    // Drag or tap on the line: the value under the finger.
    let dragging = false;
    const fromX = (x) => {
      const r = track.getBoundingClientRect();
      if (!(r.width > 0)) return;
      const f = Math.min(1, Math.max(0, (x - r.left) / r.width));
      const raw = def.min + f * (def.max - def.min);
      const n = Math.round((Math.round((raw - def.min) / def.step) * def.step + def.min) * 1e6) / 1e6;
      if (n !== Number(get(key))) {
        set(key, n);
        requestSound(el, 'tick');
      }
    };
    track.addEventListener('pointerdown', (e) => {
      dragging = true;
      try {
        track.setPointerCapture(e.pointerId);
      } catch {
        /* a synthetic pointer */
      }
      fromX(e.clientX);
    });
    track.addEventListener('pointermove', (e) => dragging && fromX(e.clientX));
    const stop = () => {
      dragging = false;
    };
    track.addEventListener('pointerup', stop);
    track.addEventListener('pointercancel', stop);
    return view;
  }

  function choiceRow(key, def, sub) {
    const opts = def.options.map((o, i) => h('span.sh-gentle__opt', { text: o.label, data: { pick: i, sound: 'toggle' } }));
    const { el, why } = shell2(def, key, [h('span.sh-gentle__opts', null, opts)], { sub, sound: 'toggle' });
    el.setAttribute('role', 'radiogroup');
    let shown;
    return {
      el,
      why,
      key,
      sync() {
        const v = get(key);
        if (v === shown) return;
        shown = v;
        def.options.forEach((o, i) => setClass(opts[i], 'is-pick', o.value === v));
        el.setAttribute('aria-valuetext', formatValue(def, v));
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
    const tile = (style) => {
      const t = h(`span.sh-gentle__tile${style === 'auto' ? '.sh-gentle__tile--auto' : ''}`, { data: { style, sound: 'toggle' }, title: STYLE_NAMES[style] }, style === 'auto' ? [h('span', { text: 'Auto' })] : [styleIcon(style)]);
      return t;
    };
    const shownTiles = STYLE_ORDER.slice(0, STYLES_SHOWN).map(tile);
    const restTiles = STYLE_ORDER.slice(STYLES_SHOWN).map(tile);
    const door = h('span.sh-gentle__tile.sh-gentle__tile--door', { text: `+${restTiles.length}`, data: { door: '1', sound: 'click' }, title: 'More styles' });
    const more = h('span.sh-gentle__tiles.sh-gentle__tiles--more', { hidden: true }, restTiles);
    const { el, why } = shell2(def, key, [h('span.sh-gentle__tiles', null, [...shownTiles, door])], { sound: 'toggle', extra: more });
    el.setAttribute('role', 'radiogroup');
    let open = false;
    const all = [...shownTiles, ...restTiles];
    const view = {
      el,
      why,
      key,
      sync() {
        const v = get(key);
        for (const t of all) setClass(t, 'is-pick', t.dataset.style === v);
        if (STYLE_ORDER.indexOf(v) >= STYLES_SHOWN) open = true;
        more.hidden = !open;
        door.hidden = open;
        el.setAttribute('aria-valuetext', STYLE_NAMES[v] || '');
      },
      /** Back to the five figures (a new visit to the category). */
      fold() {
        open = false;
        view.sync();
      },
      step(dir) {
        const next = stepValue(def, get(key), dir);
        if (next !== get(key)) {
          set(key, next);
          requestSound(el, 'toggle');
        }
      },
      click(e) {
        const t = e.target instanceof Element ? e.target.closest('[data-style], [data-door]') : null;
        if (t && t.dataset.door) {
          open = true;
          view.sync();
          return;
        }
        if (t) set(key, t.dataset.style);
        else set(key, cycleValue(def, get(key)));
      },
    };
    return view;
  }

  function colorRow(key, def, sub) {
    const sw = COLOR_PRESETS.map((name) => {
      const i = h('i', { data: { color: name, sound: 'toggle' }, title: name.charAt(0).toUpperCase() + name.slice(1) });
      i.style.background = CROSSHAIR_COLORS[name];
      return i;
    });
    const custom = h('i.is-custom', { data: { custom: '1', sound: 'click' }, title: 'Any colour' });
    const { el, why } = shell2(def, key, [h('span.sh-gentle__sw', null, [...sw, custom])], { sub, sound: 'toggle' });
    el.setAttribute('role', 'radiogroup');
    let shown;
    /** Left / Right stand on the custom swatch (after the six presets): Enter then opens the dialog. */
    let onCustom = false;
    const isHex = (v) => typeof v === 'string' && v.startsWith('#');
    // A pad cannot drive the browser's colour dialog, nor close it: the presets are its colours.
    const padDrives = () => ctx.input?.getDevice?.() === 'gamepad';
    const paintCur = () => setClass(custom, 'is-cur', onCustom && !isHex(get(key)));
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
    return {
      el,
      why,
      key,
      sync() {
        const v = get(key);
        if (v === shown) return;
        shown = v;
        for (const i of sw) setClass(i, 'is-pick', i.dataset.color === v);
        setClass(custom, 'is-pick', typeof v === 'string' && v.startsWith('#'));
        if (typeof v === 'string' && v.startsWith('#')) custom.style.background = v;
        else custom.style.background = '';
        if (!isHex(v) && COLOR_PRESETS.includes(v)) onCustom = false;
        paintCur();
        setText(why, onCustom && !isHex(v) ? 'Any colour: Enter opens the colour picker.' : rowNote(key, get));
      },
      step(dir) {
        const v = get(key);
        const last = COLOR_PRESETS[COLOR_PRESETS.length - 1];
        // Right from the last preset stands on the custom swatch (not while a pad drives).
        if (dir > 0 && (v === last || isHex(v)) && !onCustom && !padDrives()) {
          onCustom = true;
          paintCur();
          setText(why, isHex(v) ? rowNote(key, get) : 'Any colour: Enter opens the colour picker.');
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
  }

  /** The crosshair code: copy yours, or paste a friend's (from the clipboard, else typed in a field). */
  let codeView = null;
  function codeRow(key, def) {
    const code = h('span.sh-gentle__code');
    const copy = h('span.sh-gentle__act', { text: 'Copy', data: { act: '0', sound: 'click' } });
    const paste = h('span.sh-gentle__act', { text: 'Paste', data: { act: '1', sound: 'click' } });
    const { el, why } = shell2(def, key, [code, copy, paste], { sound: 'click' });
    const field = h('input', { type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 64, 'aria-label': 'Paste a crosshair code' });
    field.setAttribute('autocorrect', 'off');
    field.setAttribute('autocapitalize', 'off');
    const fieldBox = h('div.sh-gentle__paste', { hidden: true }, [field]);
    let cur = 0;
    let mode = '';
    const acts = [copy, paste];
    const paintCur = () => acts.forEach((a, i) => setClass(a, 'is-cur', i === cur));
    function closeField(refocus) {
      if (fieldBox.hidden) return;
      fieldBox.hidden = true;
      field.classList.remove('is-invalid');
      mode = '';
      if (refocus) focusEl(el);
      win.sync();
    }
    function openField(m) {
      mode = m;
      fieldBox.hidden = false;
      field.readOnly = m === 'copy';
      field.placeholder = m === 'copy' ? '' : 'BL1-…  then Enter';
      field.value = m === 'copy' ? encodeCrosshair(readCrosshair(get)) : '';
      field.classList.remove('is-invalid');
      focusEl(field);
      if (m === 'copy') field.select();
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
        openField('copy');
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
      else openField('paste');
    }
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (mode === 'paste') {
          if (applyText(field.value)) closeField(true);
          else field.classList.add('is-invalid');
        } else closeField(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        closeField(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const lines = linesOf(win.list);
        const next = lines[lines.indexOf(el) + 1];
        closeField(false);
        focusEl(next || el);
      }
      // Keys typed here never reach the game (CONTRACT 10.4); Esc and Tab reach the shell first.
      if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
    });
    field.addEventListener('keyup', (e) => e.stopPropagation());
    field.addEventListener('input', () => field.classList.remove('is-invalid'));
    paintCur();
    codeView = {
      el,
      why,
      key,
      fieldBox,
      field,
      closeField,
      sync() {
        setText(code, encodeCrosshair(readCrosshair(get)));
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

  /** Sound check: plays, sets nothing. The selected row lists the sounds; Left / Right pick one. */
  function soundRow(key, def) {
    const acts = SOUND_CHECK.map((s, i) => h('span.sh-gentle__opt.sh-gentle__opt--sound', { text: s.label, data: { play: i, sound: 'none' } }));
    const { el, why } = shell2(def, key, [h('span.sh-gentle__note', { text: `${SOUND_CHECK.length} sounds` }), h('i.sh-gentle__chev.sh-gentle__chev--r', { 'aria-hidden': 'true' })], { sound: 'none' });
    why.classList.add('is-act');
    // Hit · Headshot · Kill …: the sounds as words, the one Left / Right stand on underlined.
    why.replaceChildren(...acts.flatMap((a, i) => (i ? [h('span.sh-gentle__dot', { text: '·', 'aria-hidden': 'true' }), a] : [a])));
    let cur = 0;
    const paintCur = () => acts.forEach((a, i) => setClass(a, 'is-pick', i === cur));
    paintCur();
    return {
      el,
      why,
      key,
      paintWhy() {},
      sync() {},
      step(dir) {
        const next = Math.min(acts.length - 1, Math.max(0, cur + dir));
        if (next !== cur) {
          cur = next;
          paintCur();
          requestSound(el, 'hover');
        }
      },
      click(e) {
        const t = e.target instanceof Element ? e.target.closest('[data-play]') : null;
        if (t) {
          cur = Number(t.dataset.play);
          paintCur();
        }
        // Heard exactly as in a match, at the current levels (no click on top of it).
        ctx.audio?.play?.(SOUND_CHECK[cur].id);
        for (const [id, delay] of SOUND_CHECK[cur].then || []) ctx.audio?.play?.(id, { delay });
      },
    };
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
    view.el.addEventListener('click', (e) => view.click?.(e));
    view.el.__view = view;
    rows[key] = view;
    return view;
  }

  function buildCategory(id) {
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
    const essentials = cat.essentials.map((k) => buildRow(k, false));
    const moreViews = cat.more.map((k) => buildRow(k, !!SETTING_ROWS[k].parent));
    const moreLabel = h('span', { text: 'More options' });
    const moreChev = h('i.sh-gentle__chev', { 'aria-hidden': 'true' });
    const moreWhy = h('span.sh-gentle__why');
    const more = cat.more.length
      ? h('button.sh-gentle__more', { type: 'button', [LINE]: '', 'aria-expanded': 'false', data: { sound: 'toggle', more: id } }, [moreLabel, moreChev, moreWhy])
      : null;
    const nodes = [...essentials.map((v) => v.el)];
    if (more) nodes.push(more);
    for (const v of moreViews) {
      nodes.push(v.el);
      if (v.fieldBox) nodes.push(v.fieldBox);
    }
    const state = { id, open: false, more, moreLabel, moreChev, moreWhy, views: [...essentials, ...moreViews], nodes };
    if (more) more.addEventListener('click', () => setMore(state, !state.open));
    cats[id] = state;
    return state;
  }

  /** Shows the rows the category has now (More options, devices, the switches of sub-rows). */
  function paintVisible(state) {
    const shown = new Set(visibleRows(state.id, { more: state.open, devices, get }).map((r) => r.key));
    for (const v of state.views) {
      const hide = !shown.has(v.key);
      if (v.el.hidden !== hide) v.el.hidden = hide;
      if (hide && v.closeField) v.closeField(false);
    }
    if (state.more) {
      setText(state.moreLabel, state.open ? 'Fewer options' : 'More options');
      state.moreChev.classList.toggle('sh-gentle__chev--up', state.open);
      state.more.setAttribute('aria-expanded', String(state.open));
      const note = moreNote(state.id, devices);
      setText(state.moreWhy, note);
      setClass(state.more, 'has-why', !!note);
    }
    win.sync();
  }

  function setMore(state, open) {
    if (state.open === open) return;
    state.open = open;
    paintVisible(state);
    // Closing with the focus on a row that just went: the focus goes to the line that closed it.
    const a = document.activeElement;
    if (a && win.list.contains(a) && a.closest('[hidden]')) focusEl(state.more);
    if (open) win.reveal(state.more);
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
      setText(hudLimit, match.scoreLimit ? `First to ${match.scoreLimit}` : '');
    } else if (!match) {
      setText(hudA, '34');
      setText(hudB, '29');
      setText(hudClock, '4:12');
      setText(hudLimit, 'First to 50');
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

  function showMenu(focus) {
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
    const state = cats[id] || buildCategory(id);
    level = id;
    lastCat = id;
    disarm();
    // Each visit opens on the essentials: what waits behind More options stays there until asked for.
    state.open = false;
    for (const v of state.views) {
      v.fold?.();
      v.sync();
      paintWhy(v);
    }
    win.list.replaceChildren(...state.nodes);
    paintVisible(state);
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
    page.setHead('Settings', cat.label);
    page.setLevel(level2);
    win.reset();
    page.xp.hidden = id !== 'crosshair';
    page.hud.hidden = id !== 'hud';
    if (id === 'crosshair') refreshCrosshair();
    if (id === 'hud') paintHud();
    const first = linesOf(win.list)[0];
    if (first) focusEl(first);
  }

  /** Esc, pad B and the foot: one level up; false at the top (the shell then closes the page). */
  function stepBack() {
    if (codeView && !codeView.fieldBox.hidden && codeView.fieldBox.contains(document.activeElement)) {
      codeView.closeField(true);
      return true;
    }
    if (level === 'menu') return false;
    showMenu(true);
    return true;
  }
  function back() {
    if (!stepBack()) shell.closePanel(true);
  }

  // --------------------------------------------------------------- keys ---
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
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
    }
  }
  page.el.addEventListener('keydown', onKey);

  // The selected row says what it does: its line is written when it takes the focus.
  win.list.addEventListener('focusin', (e) => {
    const view = e.target instanceof Element ? e.target.closest(`[${LINE}]`)?.__view : null;
    if (view) paintWhy(view);
  });

  // --------------------------------------------------------- the devices ---
  // Touch rows only where touch controls are on; gamepad rows only while a pad is present.
  const offPads = watchPads(() => paintDevices());
  function paintDevices() {
    devices.touch = ctx.input?.isTouchEnabled?.() === true;
    devices.gamepad = padPresent(ctx);
    const state = cats[level];
    if (state) paintVisible(state);
  }

  function syncAll() {
    for (const v of Object.values(rows)) {
      v.sync();
      paintWhy(v);
    }
    const state = cats[level];
    if (state) paintVisible(state);
    refreshCrosshair();
    if (level === 'hud') paintHud();
  }

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p) return;
    const view = rows[p.key];
    if (view) {
      view.sync();
      paintWhy(view);
    }
    if (CROSSHAIR_KEYS.includes(p.key)) refreshCrosshair();
    if (p.key === 'hudSize' && level === 'hud') paintHud();
    // A switch with a row under it (Outline, Centre dot): that row comes and goes with it.
    const state = cats[level];
    if (state && (p.key === 'crosshairOutline' || p.key === 'crosshairDot')) paintVisible(state);
  });

  return {
    el: page.el,
    focusTarget: () => (level === 'menu' ? items.find((i) => i.dataset.id === lastCat) || items[0] : linesOf(win.list)[0] || page.column),
    show() {
      page.ground.show(ctx);
      disarm();
      paintDevices();
      lastCat = SETTINGS_CATEGORIES[0].id;
      showMenu(false);
      syncAll();
    },
    hide() {
      page.ground.hide();
      disarm();
      codeView?.closeField(false);
    },
    update() {
      // In a match the HUD preview's clock follows the match, a few times a second.
      if (level !== 'hud' || !inMatch()) return;
      hudTick += 1;
      if (hudTick % 15 === 0) paintHud();
    },
    /** Esc (pad B): back one level, or close the field the code is pasted in. */
    onEscape() {
      if (!stepBack()) return false;
      requestSound(page.column, 'back');
      return true;
    },
    /** Dev and previews: open a category. */
    openCategory,
    dispose() {
      off();
      win.dispose();
      selection.dispose();
      page.ground.dispose();
      offPads();
    },
  };
}
