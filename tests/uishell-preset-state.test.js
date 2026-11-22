// The Quality row's state while a preset is prepared (CONTRACT 9.12, ui/shell/presetState.js):
// "Preparing… 40%" from the engine's real progress, "Ready" for a moment once the picked preset is
// in force, nothing otherwise; a pick that replaces another follows the new one; the row is wired in
// Settings without touching any other row, and leaving Settings mid-prepare leaves a short note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPresetState, READY_MS } from '../client/src/ui/shell/presetState.js';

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

test('Settings wires the state into the Quality row only, beside its options, and notes a preparation left running', () => {
  const src = readFileSync(new URL('../client/src/ui/shell/panelSettings.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ createPresetState \} from '\.\/presetState\.js';/);
  assert.match(src, /key === 'quality' \? \[prepState\]/, 'the state stands in the Quality row\'s control, before the options');
  assert.match(src, /update\(\) \{\s*if \(rows\.quality\) prepText\(\);/, 'refreshed from the engine every frame the page is open');
  assert.match(src, /hide\(\) \{[\s\S]*?presetNote\(\)/, 'leaving Settings mid-prepare leaves a note');
  const css = readFileSync(new URL('../client/src/ui/shell/gentle.css', import.meta.url), 'utf8');
  assert.match(css, /\.sh-gentle__state \{[^}]*color: var\(--g-ink-3\)/, 'a quiet ink');
});
