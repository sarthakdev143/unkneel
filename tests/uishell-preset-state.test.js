// The Quality row's state while a preset is prepared (CONTRACT 9.12, ui/shell/presetState.js):
// "Preparing… 40%" from the engine's real progress, "Ready" for a moment once the picked preset is
// in force, nothing otherwise; a pick that replaces another follows the new one; the row is wired in
// Settings without touching any other row, and leaving Settings mid-prepare leaves a short note.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom } from './support/v3dom.js';
import { createPresetState, READY_MS } from '../client/src/ui/shell/presetState.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

const q = (preset, pending = null, progress = null) => ({ preset, pending, progress });

test('preset state: preparing with the engine\'s percentage, then Ready for a moment, then quiet', () => {
  const s = createPresetState();
  assert.equal(s.text(q('low'), 0), '', 'nothing preparing: nothing said');
  assert.equal(s.text(q('low', 'ultra', 0), 10), 'Preparing… 0%');
  assert.equal(s.busy(), true);
  assert.equal(s.text(q('low', 'ultra', 0.4), 20), 'Preparing… 40%');
  assert.equal(s.text(q('low', 'ultra', 0.999), 30), 'Preparing… 99%', 'never 100 % before it is in');
  assert.equal(s.text(q('ultra'), 1000), 'Ready', 'in force');
  assert.equal(s.busy(), false);
  assert.equal(s.text(q('ultra'), 1000 + READY_MS - 1), 'Ready');
  assert.equal(s.text(q('ultra'), 1000 + READY_MS), '', 'and then quiet');
});

test('preset state: a pick that replaces another follows the new one; going back to the preset in force says nothing', () => {
  const s = createPresetState();
  s.text(q('low', 'ultra', 0.6), 0);
  assert.equal(s.text(q('low', 'medium', 0.1), 10), 'Preparing… 10%', 'the new pick, from its own start');
  assert.equal(s.text(q('low'), 20), '', 'picked low again: the preparation was dropped, no "Ready"');
  assert.equal(s.text(null, 30), '', 'no engine: nothing');
});

test('Settings shows a preparation in the Quality row beside its options, refreshed from the engine every frame, and notes one left running', opts, async () => {
  const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
  const { createSettings } = await import('../client/src/core/settings.js');
  const dom = installDom();
  const events = createEventBus();
  const toasts = [];
  let quality = { preset: 'low', pending: 'ultra', progress: 0.4 };
  const ctx = {
    events,
    settings: createSettings({ storage: { getItem: () => null, setItem() {} }, events }),
    app: { getState: () => 'menu' },
    game: { getRoom: () => null, getMatch: () => null },
    input: { isTouchEnabled: () => false, getDevice: () => 'kbm' },
    audio: { play() {} },
    engine: { getQuality: () => quality },
  };
  const panel = createSettingsPanel(ctx, { closePanel() {}, toast: (text, kind) => toasts.push([text, kind]) });
  try {
    panel.show();
    panel.openCategory('graphics');
    const row = panel.el.querySelector('[data-key="quality"]');
    const state = row.querySelector('.sh-gentle__state');
    assert.ok(state, 'the Quality row carries the state');
    assert.equal(row.querySelector('.sh-gentle__ctl').children[0], state, 'in the control, before the options');
    assert.equal(panel.el.querySelectorAll('.sh-gentle__state').length, 1, 'in the Quality row only');
    panel.update(0, {});
    assert.equal(state.textContent, 'Preparing… 40%', 'the engine\'s progress');
    // Every frame the page is open: the engine advances, the row follows.
    quality = { preset: 'low', pending: 'ultra', progress: 0.8 };
    panel.update(0, {});
    assert.equal(state.textContent, 'Preparing… 80%');
    quality = { preset: 'ultra', pending: null, progress: null };
    panel.update(0, {});
    assert.equal(state.textContent, 'Ready', 'in force for a moment');
    dom.advance(READY_MS);
    panel.update(0, {});
    assert.equal(state.textContent, '', 'and then quiet');
    // Leaving Settings while a preset is still prepared says it goes on by itself.
    quality = { preset: 'low', pending: 'ultra', progress: 0.2 };
    panel.update(0, {});
    panel.hide();
    assert.equal(toasts.length, 1);
    assert.match(toasts[0][0], /still being prepared/);
    toasts.length = 0;
    quality = { preset: 'low', pending: null, progress: null };
    panel.show();
    panel.hide();
    assert.equal(toasts.length, 0, 'nothing to note with no preset being prepared');
  } finally {
    panel.dispose();
    dom.restore();
  }
});

test('gentle.css: the Quality state is a quiet ink', () => {
  const css = readFileSync(new URL('../client/src/ui/shell/gentle.css', import.meta.url), 'utf8');
  assert.match(css, /\.sh-gentle__state \{[^}]*color: var\(--g-ink-3\)/, 'a quiet ink');
});
