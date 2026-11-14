// Settings panel (CONTRACT 9.12): every persisted setting except the callsign
// and the loadout, which have their own places. Values are written only by
// emitting UI_SET_SETTING; the controls follow SETTINGS_CHANGED.

import { EV } from '../../../../shared/events.js';
import { h, setText } from './dom.js';
import { button, slider, toggle, segmented, tabs } from './controls.js';
import { dialog } from './frame.js';
import { SETTING_NOTES } from './copy.js';

const percent = (n) => `${Math.round(n * 100)}%`;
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
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
];
/** Every row: the Settings key, its label and the control that edits it. */
const ROWS = {
  controls: [
    { key: 'bindings', label: 'Key bindings', type: 'link', action: 'Customise keys' },
    { key: 'sensitivity', label: 'Mouse sensitivity', type: 'slider', min: 0.1, max: 10, step: 0.05, format: (n) => n.toFixed(2) },
    { key: 'adsSensitivity', label: 'Aim sensitivity', type: 'slider', min: 0.2, max: 2, step: 0.05, format: (n) => `${n.toFixed(2)}x` },
    { key: 'invertY', label: 'Invert vertical look', type: 'toggle' },
    { key: 'adsToggle', label: 'Aim', type: 'choice', options: HOLD_TOGGLE },
    { key: 'crouchToggle', label: 'Crouch', type: 'choice', options: HOLD_TOGGLE },
    { key: 'leanToggle', label: 'Lean', type: 'choice', options: HOLD_TOGGLE },
    { key: 'sprintToggle', label: 'Sprint', type: 'choice', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Tap' }] },
  ],
  video: [
    { key: 'quality', label: 'Graphics quality', type: 'choice', wide: true, options: ['auto', 'low', 'medium', 'high', 'ultra'].map((q) => ({ value: q, label: q })) },
    { key: 'fov', label: 'Field of view', type: 'slider', min: 70, max: 110, step: 1, format: (n) => `${Math.round(n)}°` },
    { key: 'enemyHighlight', label: 'Enemy highlight', type: 'choice', options: [{ value: 'off', label: 'Off' }, { value: 'subtle', label: 'Subtle' }, { value: 'strong', label: 'Strong' }] },
    { key: 'enemyColor', label: 'Highlight colour', type: 'choice', options: [{ value: 'red', label: 'Red' }, { value: 'yellow', label: 'Yellow' }, { value: 'magenta', label: 'Magenta' }] },
    { key: 'showFps', label: 'Frame rate counter', type: 'toggle' },
    { key: 'showPing', label: 'Latency read-out', type: 'toggle' },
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
    if (row.type === 'slider') {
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
    return h(`div.sh-settings__row${row.wide ? '.sh-settings__row--wide' : ''}`, null, [
      h('div.sh-settings__text', null, [h('span.sh-settings__label', { text: row.label }), h('span.sh-settings__note', { text: SETTING_NOTES[row.key] || '' })]),
      h('div.sh-settings__control', null, [control.el]),
    ]);
  }

  for (const tab of TABS) groups[tab.id] = h('div.sh-settings__group', { role: 'tabpanel', 'aria-label': tab.label, hidden: tab.id !== 'controls', data: { nav: 'v' } }, ROWS[tab.id].map(buildRow));
  const strip = tabs({
    items: TABS,
    value: 'controls',
    label: 'Settings sections',
    onChange: (id) => {
      for (const tab of TABS) groups[tab.id].hidden = tab.id !== id;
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
  }

  const view = dialog({
    name: 'settings',
    kicker: 'Options',
    title: 'Settings',
    width: 820,
    body: [strip.el, h('div.sh-settings__body', null, TABS.map((tab) => groups[tab.id]))],
    footNote: h('div.sh-settings__reset', null, [reset, h('span.sh-note.sh-note--faint', { text: 'Keeps your callsign and loadout.' })]),
    foot: [button('Done', { variant: 'primary', sound: 'back', onClick: () => shell.closePanel(true) })],
    onClose: () => shell.closePanel(true),
  });

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (controls[p.key]) controls[p.key].set(p.value);
  });

  return {
    el: view.el,
    focusTarget: () => view.box,
    /** Dev and previews: open on a given tab. */
    selectTab: (id) => strip.set(id),
    show() {
      disarm();
      sync();
    },
    hide: disarm,
    dispose: off,
  };
}
