// Settings panel (CONTRACT 9.12): every persisted setting except the callsign
// and the loadout, which have their own places. Values are written only by
// emitting UI_SET_SETTING; the controls follow SETTINGS_CHANGED.

import { EV } from '../../../../shared/events.js';
import { h, icon, setText, setClass } from './dom.js';
import { deviceRowsNote } from './model.js';
import { button, slider, toggle, segmented, tabs, textField } from './controls.js';
import { dialog } from './frame.js';
import { SETTING_NOTES } from './copy.js';
import { CROSSHAIR_KEYS, CROSSHAIR_COLORS, readCrosshair, encodeCrosshair, crosshairColorHex } from '../../../../shared/crosshair.js';
import { createCrosshairPreview } from './crosshairPreview.js';
import { applyCrosshairCode, copyCrosshairCode } from './crosshairCode.js';
import { HUD_SIZES } from '../../../../shared/hudSize.js';

const percent = (n) => `${Math.round(n * 100)}%`;
const px = (n) => `${n} px`;
const COLOR_OPTIONS = Object.keys(CROSSHAIR_COLORS).map((name) => ({ value: name, label: name.charAt(0).toUpperCase() + name.slice(1) }));
const STYLE_OPTIONS = [
  ['auto', 'Auto'], ['dot', 'Dot'], ['plus', 'Plus'], ['plusdot', 'Plus + dot'], ['t', 'T'], ['x', 'X'],
  ['circle', 'Circle'], ['circledot', 'Circle + dot'], ['chevron', 'Chevron'], ['brackets', 'Brackets'],
].map(([value, label]) => ({ value, label }));
const HOLD_TOGGLE = [
  { value: false, label: 'Hold' },
  { value: true, label: 'Toggle' },
];

/** Sound check buttons: label and catalogue id, heard exactly as in a match (flat, through its bus). */
const SOUND_CHECK = [
  { label: 'Hit', id: 'hit:marker' },
  { label: 'Headshot', id: 'hit:head' },
  { label: 'Kill', id: 'hit:kill' },
  { label: 'Medal', id: 'sting:medal_big' },
  { label: 'Match start', id: 'sting:match_start' },
  { label: 'Victory', id: 'sting:victory' },
  { label: 'Defeat', id: 'sting:defeat' },
];

const TABS = [
  { id: 'controls', label: 'Controls' },
  { id: 'crosshair', label: 'Crosshair' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
];
/** Every row: the Settings key, its label and the control that edits it. */
const ROWS = {
  controls: [
    // B12: classified under small headings: Mouse, Key bindings, then what only some devices have.
    // `device` sections show only on a device that has the hardware (B7).
    { section: 'Mouse', key: 'sensitivity', label: 'Mouse sensitivity', type: 'slider', min: 0.1, max: 10, step: 0.05, format: (n) => n.toFixed(2) },
    { section: 'Mouse', key: 'adsSensitivity', label: 'Aim sensitivity', type: 'slider', min: 0.2, max: 2, step: 0.05, format: (n) => `${n.toFixed(2)}x` },
    { section: 'Mouse', key: 'invertY', label: 'Invert vertical look', type: 'toggle' },
    { section: 'Key bindings', key: 'bindings', label: 'Rebind keys', type: 'link', action: 'Customise keys' },
    { section: 'Hold or toggle', fold: true, key: 'adsToggle', label: 'Aim', type: 'choice', options: HOLD_TOGGLE },
    { section: 'Hold or toggle', fold: true, key: 'crouchToggle', label: 'Crouch', type: 'choice', options: HOLD_TOGGLE },
    { section: 'Hold or toggle', fold: true, key: 'leanToggle', label: 'Lean', type: 'choice', options: HOLD_TOGGLE },
    { section: 'Hold or toggle', fold: true, key: 'sprintToggle', label: 'Sprint', type: 'choice', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Tap' }] },
    { section: 'Touch', key: 'touchSensitivity', device: 'touch', label: 'Touch sensitivity', type: 'slider', min: 0.2, max: 4, step: 0.1, format: (n) => `${n.toFixed(1)}x` },
    { section: 'Touch', key: 'touchButtonOpacity', device: 'touch', label: 'Touch button opacity', type: 'slider', min: 0.2, max: 1, step: 0.05, format: percent },
    { section: 'Touch', key: 'touchButtonSize', device: 'touch', label: 'Touch button size', type: 'slider', min: 48, max: 88, step: 2, format: px },
    { section: 'Gamepad', key: 'gamepadSensitivity', device: 'gamepad', label: 'Gamepad sensitivity', type: 'slider', min: 0.2, max: 4, step: 0.1, format: (n) => `${n.toFixed(1)}x` },
  ],
  crosshair: [
    { key: 'crosshairPreview', label: 'Preview', type: 'xhair-preview' },
    { key: 'crosshairStyle', label: 'Style', type: 'choice', grid: true, options: STYLE_OPTIONS },
    { key: 'crosshairColor', label: 'Colour', type: 'color' },
    { key: 'crosshairSize', label: 'Size', type: 'slider', min: 1, max: 20, step: 1, format: px },
    { key: 'crosshairThickness', label: 'Thickness', type: 'slider', min: 1, max: 6, step: 1, format: px },
    { key: 'crosshairGap', label: 'Gap', type: 'slider', min: 0, max: 20, step: 1, format: px },
    { key: 'crosshairDynamic', label: 'Dynamic gap', type: 'toggle' },
    { key: 'crosshairOutline', label: 'Outline', type: 'toggle' },
    { key: 'crosshairOutlineOpacity', label: 'Outline opacity', type: 'slider', min: 0, max: 1, step: 0.05, format: percent },
    { key: 'crosshairDot', label: 'Centre dot', type: 'toggle' },
    { key: 'crosshairDotSize', label: 'Dot size', type: 'slider', min: 1, max: 8, step: 1, format: px },
    { key: 'crosshairOpacity', label: 'Opacity', type: 'slider', min: 0.1, max: 1, step: 0.05, format: percent },
    { key: 'crosshairHitColor', label: 'Hit marker colour', type: 'color' },
    { key: 'crosshairCode', label: 'Crosshair code', type: 'code' },
    { key: 'scopeSurround', label: 'Scope surround', type: 'slider', min: 0, max: 0.8, step: 0.05, format: percent },
  ],
  video: [
    { key: 'quality', label: 'Graphics quality', type: 'choice', wide: true, options: ['auto', 'low', 'medium', 'high', 'ultra'].map((q) => ({ value: q, label: q })) },
    { key: 'fov', label: 'Field of view', type: 'slider', min: 70, max: 110, step: 1, format: (n) => `${Math.round(n)}°` },
    { key: 'enemyHighlight', label: 'Enemy highlight', type: 'choice', options: [{ value: 'off', label: 'Off' }, { value: 'subtle', label: 'Subtle' }, { value: 'strong', label: 'Strong' }] },
    { key: 'enemyColor', label: 'Highlight colour', type: 'choice', options: [{ value: 'red', label: 'Red' }, { value: 'yellow', label: 'Yellow' }, { value: 'magenta', label: 'Magenta' }] },
    { key: 'showFps', label: 'Frame rate counter', type: 'toggle' },
    { key: 'showPing', label: 'Latency read-out', type: 'toggle' },
    { key: 'hudSize', label: 'HUD size', type: 'choice', options: HUD_SIZES.map((v) => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) })) },
  ],
  audio: [
    { key: 'volMaster', label: 'Master volume', type: 'slider', min: 0, max: 1, step: 0.01, format: percent },
    { key: 'volEffects', label: 'Effects', type: 'slider', min: 0, max: 1, step: 0.01, format: percent },
    { key: 'volAmbience', label: 'Ambience', type: 'slider', min: 0, max: 1, step: 0.01, format: percent },
    { key: 'volMusic', label: 'Music', type: 'slider', min: 0, max: 1, step: 0.01, format: percent },
    { key: 'volUi', label: 'Interface', type: 'slider', min: 0, max: 1, step: 0.01, format: percent },
    { key: 'muted', label: 'Mute all sound', type: 'toggle' },
    { key: 'soundCheck', label: 'Sound check', type: 'preview', sounds: SOUND_CHECK },
  ],
};
const RESET_ARM_MS = 5000;

export function createSettingsPanel(ctx, shell) {
  const set = (key, value) => ctx.events.emit(EV.UI_SET_SETTING, { key, value });
  /** @type {Record<string, {set(value: any): void}>} */
  const controls = {};
  const groups = {};
  let armedTimer = null;
  const preview = createCrosshairPreview();
  /** The read-only field of the crosshair code, once its row is built. */
  let codeOut = null;
  const readXhair = () => readCrosshair((key) => ctx.settings.get(key));
  /** The preview and the code follow the crosshair settings. */
  function refreshCrosshair() {
    const values = readXhair();
    preview.update(values);
    if (codeOut) codeOut.value = encodeCrosshair(values);
  }

  const textBlock = (row) => h('div.sh-settings__text', null, [h('span.sh-settings__label', { text: row.label }), h('span.sh-settings__note', { text: SETTING_NOTES[row.key] || '' })]);

  /** A crosshair colour: the six presets and a custom colour picker. */
  function colorControl(row) {
    const seg = segmented({ options: COLOR_OPTIONS, value: ctx.settings.get(row.key), label: row.label, onChange: (v) => set(row.key, v) });
    const input = h('input.sh-swatch', { type: 'color', 'aria-label': 'Custom', title: 'Custom colour' });
    input.value = crosshairColorHex(ctx.settings.get(row.key));
    input.addEventListener('input', () => set(row.key, input.value));
    return {
      el: h('div.sh-colorpick', null, [seg.el, input]),
      set(v) {
        seg.set(v);
        input.value = crosshairColorHex(v);
      },
    };
  }

  /** The crosshair code: copy yours, apply a friend's. */
  function codeRow(row) {
    codeOut = textField({ label: 'Your crosshair code', cls: 'sh-code__field' });
    codeOut.readOnly = true;
    codeOut.value = encodeCrosshair(readXhair());
    const copy = button('Copy', {
      cls: 'sh-code__btn',
      size: 'sm',
      icon: 'copy',
      sound: 'click',
      onClick: async () => {
        if (await copyCrosshairCode(codeOut.value, globalThis.navigator?.clipboard)) shell.toast('Crosshair code copied.', 'info');
        else {
          codeOut.focus();
          codeOut.select();
          shell.toast('Select the code and press Ctrl+C to copy it.', 'info');
        }
      },
    });
    const apply = () => {
      if (applyCrosshairCode(paste.value, set)) {
        paste.value = '';
        shell.toast('Crosshair applied.', 'info');
      } else {
        paste.classList.add('is-invalid');
        shell.toast('That is not a crosshair code.', 'error');
      }
    };
    const paste = textField({ label: 'Paste a crosshair code', placeholder: 'BL1-...', maxLength: 64, cls: 'sh-code__field', onEnter: apply });
    return h('div.sh-settings__row.sh-settings__row--stack', null, [
      textBlock(row),
      h('div.sh-settings__control.sh-code', null, [
        h('div.sh-code__line', null, [codeOut, copy]),
        h('div.sh-code__line', null, [paste, button('Apply', { size: 'sm', cls: 'sh-code__btn', sound: 'click', onClick: apply })]),
      ]),
    ]);
  }

  function buildRow(row) {
    let control;
    let state = null;
    if (row.type === 'link') {
      // Opens another panel on top of this one; Done there comes back here.
      const btn = button(row.action, { size: 'sm', iconEnd: 'chevron', sound: 'click', onClick: () => ctx.events.emit(EV.UI_OPEN_PANEL, { panel: 'controls' }) });
      return h('div.sh-settings__row', null, [
        h('div.sh-settings__text', null, [h('span.sh-settings__label', { text: row.label }), h('span.sh-settings__note', { text: SETTING_NOTES[row.key] || '' })]),
        h('div.sh-settings__control', null, [btn]),
      ]);
    }
    if (row.type === 'preview') {
      // Not a setting: buttons that play the sounds at the current levels (no click on top of them).
      const list = row.sounds.map((s) => button(s.label, { size: 'sm', sound: 'none', onClick: () => ctx.audio?.play?.(s.id) }));
      return h('div.sh-settings__row.sh-settings__row--stack', null, [
        h('div.sh-settings__text', null, [h('span.sh-settings__label', { text: row.label }), h('span.sh-settings__note', { text: SETTING_NOTES[row.key] || '' })]),
        h('div.sh-settings__control.sh-settings__previews', null, list),
      ]);
    }
    if (row.type === 'xhair-preview') {
      // Not a setting: the live crosshair. It stands under the category list (the aside), in
      // view while the tab's rows scroll.
      return null;
    }
    if (row.type === 'code') return codeRow(row);
    if (row.type === 'color') {
      control = colorControl(row);
    } else if (row.type === 'slider') {
      control = slider({ min: row.min, max: row.max, step: row.step, value: ctx.settings.get(row.key), label: row.label, format: row.format, onInput: (n) => set(row.key, n) });
    } else if (row.type === 'toggle') {
      state = h('span.sh-settings__state');
      const t = toggle({
        checked: !!ctx.settings.get(row.key),
        label: row.label,
        onChange: (on) => {
          setText(state, on ? 'On' : 'Off');
          set(row.key, on);
        },
      });
      control = {
        el: h('label.sh-settings__switch', null, [state, t.el]),
        set(on) {
          t.set(on);
          setText(state, on ? 'On' : 'Off');
        },
      };
      control.set(!!ctx.settings.get(row.key));
    } else {
      control = segmented({ options: row.options, value: ctx.settings.get(row.key), label: row.label, onChange: (v) => set(row.key, v) });
    }
    controls[row.key] = control;
    const mod = (row.type === 'color' ? '.sh-settings__row--color' : row.grid ? '.sh-settings__row--grid' : row.wide ? '.sh-settings__row--wide' : '') + (row.device ? `.sh-settings__row--${row.device}` : '');
    return h(`div.sh-settings__row${mod}`, null, [
      h('div.sh-settings__text', null, [h('span.sh-settings__label', { text: row.label }), h('span.sh-settings__note', { text: SETTING_NOTES[row.key] || '' })]),
      h('div.sh-settings__control', null, [control.el]),
    ]);
  }

  // B7: a one-line note under the controls rows says where the touch and gamepad rows went.
  const deviceNote = h('p.sh-note.sh-note--faint.sh-settings__devnote', { role: 'status' });
  /** A tab's rows, with a small tracked heading where the section changes. */
  function tabChildren(id) {
    const out = [];
    let section = '';
    /** @type {HTMLElement[]} */
    let folded = [];
    for (const row of ROWS[id]) {
      const built = buildRow(row);
      if (!built) continue;
      if (row.section && row.section !== section) {
        section = row.section;
        if (row.fold) {
          // A section a desktop player rarely needs: its heading opens and closes it, closed at first.
          const rows = (folded = []);
          const head = h('button.sh-settings__head.sh-settings__fold', { type: 'button', 'aria-expanded': 'false', data: { sound: 'toggle' } }, [h('span', { text: section }), icon('chevron', 'sh-settings__foldchev')]);
          head.addEventListener('click', () => {
            const open = head.getAttribute('aria-expanded') !== 'true';
            head.setAttribute('aria-expanded', String(open));
            for (const r of rows) setClass(r, 'is-folded', !open);
          });
          out.push(head);
        } else {
          folded = null;
          out.push(h(`h3.sh-settings__head${row.device ? `.sh-settings__head--${row.device}` : ''}`, { text: section }));
        }
      }
      if (row.fold && folded) {
        built.classList.add('is-folded');
        folded.push(built);
      }
      out.push(built);
    }
    return out;
  }
  for (const tab of TABS) groups[tab.id] = h('div.sh-settings__group', { role: 'tabpanel', 'aria-label': tab.label, hidden: tab.id !== 'controls', data: { nav: 'v' } }, [...tabChildren(tab.id), tab.id === 'controls' ? deviceNote : null]);
  // Touch rows: only where touch controls are on. Gamepad rows: only once a gamepad has been seen.
  let padSeen = false;
  const onPad = () => {
    padSeen = true;
    paintDevices();
  };
  window.addEventListener('gamepadconnected', onPad);
  function paintDevices() {
    if (!padSeen) padSeen = Array.from(globalThis.navigator?.getGamepads?.() || []).some((pad) => pad && pad.connected !== false);
    const seen = { touch: ctx.input?.isTouchEnabled?.() === true, gamepad: padSeen };
    for (const [device, on] of Object.entries(seen)) for (const row of groups.controls.children) if (row.classList.contains(`sh-settings__row--${device}`) || row.classList.contains(`sh-settings__head--${device}`)) setClass(row, 'is-hidden', !on);
    const note = deviceRowsNote(seen);
    setText(deviceNote, note);
    setClass(deviceNote, 'is-hidden', !note);
  }
  // The Crosshair tab's live preview, under the category list: always in view beside its rows.
  const previewRow = ROWS.crosshair.find((row) => row.type === 'xhair-preview');
  const aside = h('aside.sh-settings__aside', { hidden: true, 'aria-label': previewRow.label }, [
    h('span.sh-settings__label', { text: previewRow.label }),
    preview.el,
    h('span.sh-settings__note', { text: SETTING_NOTES[previewRow.key] || '' }),
  ]);
  const strip = tabs({
    items: TABS,
    value: 'controls',
    vertical: true,
    label: 'Settings sections',
    onChange: (id) => {
      for (const tab of TABS) groups[tab.id].hidden = tab.id !== id;
      aside.hidden = id !== 'crosshair';
    },
  });

  const resetLabel = h('span', { text: 'Reset to defaults' });
  const reset = h('button.bl-btn.bl-btn--ghost', { type: 'button', data: { sound: 'click' }, onclick: onReset }, [resetLabel]);
  function disarm() {
    clearTimeout(armedTimer);
    armedTimer = null;
    setText(resetLabel, 'Reset to defaults');
    reset.classList.remove('bl-btn--danger');
    reset.classList.add('bl-btn--ghost');
  }
  function onReset() {
    if (!armedTimer) {
      // Two presses: the first one only arms the button.
      setText(resetLabel, 'Press again to reset');
      reset.classList.add('bl-btn--danger');
      reset.classList.remove('bl-btn--ghost');
      armedTimer = setTimeout(disarm, RESET_ARM_MS);
      return;
    }
    disarm();
    // The shell reads data-sound once this handler returns: this press is the confirmation.
    reset.dataset.sound = 'confirm';
    setTimeout(() => {
      reset.dataset.sound = 'click';
    }, 0);
    ctx.events.emit(EV.UI_RESET_SETTINGS, {});
    sync();
    shell.toast('Settings are back to their defaults. Callsign and loadout were kept.', 'info');
  }

  function sync() {
    for (const key of Object.keys(controls)) controls[key].set(ctx.settings.get(key));
    refreshCrosshair();
  }

  const settingsBody = h('div.sh-settings__body', null, TABS.map((tab) => groups[tab.id]));
  const view = dialog({
    name: 'settings',
    kicker: 'Options',
    title: 'Settings',
    page: true,
    scroll: settingsBody,
    body: [strip.el, aside, settingsBody],
    footNote: h('div.sh-settings__reset', null, [reset, h('span.sh-note.sh-note--faint', { text: 'Keeps your callsign and loadout.' })]),
    foot: [button('Done', { variant: 'primary', kbd: 'Esc', sound: 'back', onClick: () => shell.closePanel(true) })],
    onClose: () => shell.closePanel(true),
  });

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (controls[p.key]) controls[p.key].set(p.value);
    if (CROSSHAIR_KEYS.includes(p.key)) refreshCrosshair();
  });

  return {
    el: view.el,
    focusTarget: () => view.box,
    /** Dev and previews: open on a given tab. */
    selectTab: (id) => strip.set(id),
    show() {
      disarm();
      sync();
      paintDevices();
    },
    hide: disarm,
    dispose() {
      off();
      window.removeEventListener('gamepadconnected', onPad);
    },
  };
}
