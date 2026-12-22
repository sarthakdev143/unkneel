// Settings rows' accessible names carry their current value (CRITIQUE 1.22): the row's aria-label
// replaces its contents for a screen reader, so each control kind names the value it shows.
import { canStubCss } from './support/cssStub.js';
import { installDom } from './support/v3dom.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus, EV } from '../shared/events.js';
import { createSettings } from '../client/src/core/settings.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const dom = installDom({ realTimers: true });
const key = dom.key;
const DEFAULTS = createSettings({}).defaults;
const shell = { closePanel() {}, toast() {} };

function makeCtx(over = {}) {
  const events = createEventBus();
  const values = { ...DEFAULTS, ...over.values };
  events.on(EV.UI_SET_SETTING, (p) => {
    values[p.key] = p.value;
    events.emit(EV.SETTINGS_CHANGED, { key: p.key, value: p.value });
  });
  const ctx = {
    events,
    settings: { get: (k) => values[k], defaults: DEFAULTS },
    app: { getState: () => 'menu' },
    input: { isTouchEnabled: () => false, getDevice: () => 'kbm', getBindings: () => [] },
    audio: { play() {} },
  };
  return { ctx, values, events };
}

const rowOf = (panel, k) => panel.el.querySelector(`[data-key="${k}"]`);
const nameOf = (panel, k) => rowOf(panel, k).getAttribute('aria-label');

test('settings: every row\'s accessible name names its current value, and follows it when it changes', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { ctx, values, events } = makeCtx({ values: { quality: 'auto', sensitivity: 1, muted: false, crosshairStyle: 'auto', crosshairColor: 'white', crosshairSize: 3 } });
  const panel = createSettingsPanel(ctx, shell);
  try {
    panel.show();

    // choice: options with words, stepped by the keyboard and by a click.
    panel.openCategory('graphics');
    assert.equal(nameOf(panel, 'quality'), 'Quality: Auto');
    rowOf(panel, 'quality').focus();
    key('ArrowRight');
    assert.equal(values.quality, 'low');
    assert.equal(nameOf(panel, 'quality'), 'Quality: Low', 'a choice updates its accessible name');

    // slider: the same formatted text the row shows.
    panel.openCategory('mouse');
    assert.equal(nameOf(panel, 'sensitivity'), 'Mouse sensitivity: 1.00');
    rowOf(panel, 'sensitivity').focus();
    key('ArrowRight');
    assert.equal(values.sensitivity, 1.05);
    assert.equal(nameOf(panel, 'sensitivity'), 'Mouse sensitivity: 1.05', 'a slider updates its accessible name');

    // choice Off / On.
    panel.openCategory('sound');
    assert.equal(nameOf(panel, 'muted'), 'Mute all sound: Off');
    rowOf(panel, 'muted').click();
    assert.equal(values.muted, true);
    assert.equal(nameOf(panel, 'muted'), 'Mute all sound: On');

    // action (Sound check): the sound's name, as the row shows it.
    assert.equal(nameOf(panel, 'soundCheck'), 'Sound check: Hit');
    rowOf(panel, 'soundCheck').focus();
    key('ArrowRight');
    assert.equal(nameOf(panel, 'soundCheck'), 'Sound check: Headshot', 'Sound check names the picked sound');

    // style: the style's name.
    panel.openCategory('crosshair');
    assert.equal(nameOf(panel, 'crosshairStyle'), 'Style: Auto');
    rowOf(panel, 'crosshairStyle').focus();
    key('ArrowRight');
    assert.equal(values.crosshairStyle, 'dot');
    assert.equal(nameOf(panel, 'crosshairStyle'), 'Style: Dot', 'a style row names the picked style');

    // color: the preset's name, then a custom hex.
    assert.equal(nameOf(panel, 'crosshairColor'), 'Colour: White');
    rowOf(panel, 'crosshairColor').focus();
    key('ArrowRight');
    assert.equal(values.crosshairColor, 'green');
    assert.equal(nameOf(panel, 'crosshairColor'), 'Colour: Green', 'a colour row names the picked preset');
    values.crosshairColor = '#123456';
    events.emit(EV.SETTINGS_CHANGED, { key: 'crosshairColor', value: '#123456' });
    assert.equal(nameOf(panel, 'crosshairColor'), 'Colour: Custom #123456', 'and a custom colour');

    // code: the code the row shows, following crosshair changes.
    const code = () => rowOf(panel, 'crosshairCode').querySelector('.sh-gentle__code').textContent;
    assert.ok(code().startsWith('BL1-'), 'the code row shows its code');
    assert.equal(nameOf(panel, 'crosshairCode'), `Crosshair code: ${code()}`);
    const before = nameOf(panel, 'crosshairCode');
    values.crosshairSize = 9;
    events.emit(EV.SETTINGS_CHANGED, { key: 'crosshairSize', value: 9 });
    assert.notEqual(code(), '', 'the code is still shown');
    assert.equal(nameOf(panel, 'crosshairCode'), `Crosshair code: ${code()}`, 'a code row names the code it shows');
    assert.notEqual(nameOf(panel, 'crosshairCode'), before, 'and the name changes with the code');
  } finally {
    panel.hide();
    panel.dispose();
  }
});
