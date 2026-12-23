// The Controls panel's key capture (client/src/ui/shell/panelControls.js) on the shared small
// DOM of tests/support/v3dom.js, as the other shell screens are tested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './support/v3dom.js';

test('tabs: a vertical strip (the pages’ category lists) also steps with Up / Down; a plain one does not', async () => {
  const dom = installDom();
  try {
    const { tabs } = await import('../client/src/ui/shell/controls.js');
    const items = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }];
    const picked = [];
    const sounds = [];
    const strip = tabs({ items, value: 'a', vertical: true, onChange: (id) => picked.push(id) });
    strip.el.dispatchEvent = (e) => sounds.push(e.detail);
    assert.ok(strip.el.classList.contains('bl-tabs--vertical'));
    assert.equal(strip.el.getAttribute('aria-orientation'), 'vertical');
    assert.equal(strip.el.fire('keydown', { key: 'ArrowDown' }).defaultPrevented, true);
    assert.equal(strip.value, 'b');
    strip.el.fire('keydown', { key: 'ArrowUp' });
    strip.el.fire('keydown', { key: 'ArrowUp' });
    assert.equal(strip.value, 'c', 'Up from the first wraps to the last, as Left does');
    strip.el.fire('keydown', { key: 'ArrowRight' });
    assert.equal(strip.value, 'a', 'Left / Right still step');
    assert.deepEqual(picked, ['b', 'a', 'c', 'a']);
    assert.deepEqual(sounds, ['toggle', 'toggle', 'toggle', 'toggle']);
    const plain = tabs({ items, value: 'a' });
    assert.equal(plain.el.classList.contains('bl-tabs--vertical'), false);
    assert.equal(plain.el.fire('keydown', { key: 'ArrowDown' }).defaultPrevented, false, 'Down is left to the shell (it walks the panel)');
    assert.equal(plain.value, 'a');
  } finally {
    dom.restore();
  }
});
// (The four-column layout test is gone: B12 made the page one category at a time; tests/uishell-ux-journey.test.js pins the grouping.)
