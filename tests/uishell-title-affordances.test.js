// CRITIQUE 1.24: affordances whose only name or explanation was a `title` tooltip must
// carry the same words as an accessible name, so touch and pad players are not left without it.
import { canStubCss } from './support/cssStub.js';
import { installDom } from './support/v3dom.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus, EV } from '../shared/events.js';
import { createSettings } from '../client/src/core/settings.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
installDom({ realTimers: true });
const DEFAULTS = createSettings({}).defaults;

function makeCtx() {
  const events = createEventBus();
  const values = {
    quality: 'auto', fov: 103, volMaster: 0.8, sensitivity: 1, adsSensitivity: 1, invertY: false, gamepadSensitivity: 1, touchSensitivity: 1,
    crosshairStyle: 'auto', crosshairColor: 'white', crosshairOutline: true, crosshairDot: false, hudSize: 'medium', adsToggle: false,
    crouchToggle: false, leanToggle: false, sprintToggle: true, loadout: { primary: 'kr7' },
  };
  events.on(EV.UI_SET_SETTING, (p) => {
    values[p.key] = p.value;
    events.emit(EV.SETTINGS_CHANGED, { key: p.key, value: p.value });
  });
  return { events, settings: { get: (k) => values[k], defaults: DEFAULTS }, app: { getState: () => 'live' }, input: { isTouchEnabled: () => false, getDevice: () => 'kbm' }, audio: { play() {} } };
}
const shell = { closePanel() {}, toast() {} };

test('settings: title-only affordances keep their title tooltip and carry the same words as aria-label', opts, async (t) => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const panel = createSettingsPanel(makeCtx(), shell);
  t.after(() => { panel.hide(); panel.dispose(); });
  panel.show();
  panel.openCategory('crosshair');

  const val = panel.el.querySelector('.sh-gentle__val');
  assert.equal(val.title, 'Click to type a value');
  assert.equal(val.getAttribute('aria-label'), 'Click to type a value', 'the typed-value affordance is named, not just tooltipped');

  const tiles = panel.el.querySelectorAll('.sh-gentle__tile');
  assert.ok(tiles.length > 0);
  for (const tile of tiles) {
    assert.equal(tile.getAttribute('aria-label'), tile.title, `style tile ${tile.dataset.style}`);
  }

  const swatches = panel.el.querySelectorAll('.sh-gentle__sw i');
  assert.ok(swatches.length > 0);
  for (const swatch of swatches) {
    assert.equal(swatch.getAttribute('aria-label'), swatch.title, `colour swatch ${swatch.dataset.color || swatch.dataset.custom}`);
  }
  const custom = panel.el.querySelector('.sh-gentle__sw i.is-custom');
  assert.equal(custom.getAttribute('aria-label'), 'Any colour');
  assert.equal(custom.title, 'Any colour', 'the mouse tooltip stays');

  panel.hide();
  panel.dispose();
});
