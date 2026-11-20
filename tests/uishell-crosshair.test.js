// The Crosshair tab's two small modules (client/src/ui/shell/crosshairCode.js and crosshairPreview.js):
// applying and copying a crosshair code, and the live preview that draws the HUD's .bl-xhair figure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { CROSSHAIR_KEYS, crosshairMarkPath, readCrosshair } from '../shared/crosshair.js';
import { applyCrosshairCode, copyCrosshairCode } from '../client/src/ui/shell/crosshairCode.js';
import { createCrosshairPreview } from '../client/src/ui/shell/crosshairPreview.js';

const defaults = readCrosshair(() => undefined);

test('applyCrosshairCode: a valid code sets the twelve crosshair keys in field order, and nothing else', () => {
  const expected = {
    crosshairStyle: 'x', crosshairColor: '#ff8800', crosshairSize: 4, crosshairThickness: 1, crosshairGap: 0,
    crosshairOutline: false, crosshairOutlineOpacity: 0.5, crosshairDot: true, crosshairDotSize: 3,
    crosshairOpacity: 0.8, crosshairDynamic: false, crosshairHitColor: 'red',
  };
  const calls = [];
  assert.equal(applyCrosshairCode('BL1-5xff88003000a12e0r', (key, value) => calls.push([key, value])), true);
  assert.deepEqual(calls, CROSSHAIR_KEYS.map((k) => [k, expected[k]]));
});

test('applyCrosshairCode: garbage sets nothing and never throws', () => {
  for (const bad of [null, 7, 'BL1-', 'hello']) {
    const calls = [];
    assert.equal(applyCrosshairCode(bad, (k, v) => calls.push([k, v])), false);
    assert.equal(calls.length, 0, `${String(bad)} must set nothing`);
  }
});

test('applyCrosshairCode: a padded or upper-case code applies the same as the plain one', () => {
  const plain = [];
  applyCrosshairCode('BL1-5xff88003000a12e0r', (k, v) => plain.push([k, v]));
  for (const code of ['  BL1-5xff88003000a12e0r\n', 'BL1-5XFF88003000A12E0R', 'bl1-5xff88003000a12e0r']) {
    const calls = [];
    assert.equal(applyCrosshairCode(code, (k, v) => calls.push([k, v])), true, code);
    assert.deepEqual(calls, plain, code);
  }
});

test('copyCrosshairCode: true only when the clipboard took the code', async () => {
  assert.equal(await copyCrosshairCode('BL1-0w8131e01i1w', undefined), false);
  assert.equal(await copyCrosshairCode('BL1-0w8131e01i1w', { writeText: () => Promise.reject(new Error('denied')) }), false);
  const got = [];
  assert.equal(await copyCrosshairCode('BL1-0w8131e01i1w', { writeText: async (s) => void got.push(s) }), true);
  assert.deepEqual(got, ['BL1-0w8131e01i1w']);
});

function walk(node, match, out = []) {
  if (node.nodeType !== 1) return out;
  if (match(node)) out.push(node);
  for (const c of node.children) walk(c, match, out);
  return out;
}
const byClass = (root, name) => walk(root, (n) => n.classList.contains(name));

test("the settings preview builds the HUD's .bl-xhair figure once (it stands at the centre of the screen) and follows the values", () => {
  const saved = globalThis.document;
  globalThis.document = createFakeDom().document;
  try {
    const preview = createCrosshairPreview();
    assert.ok(preview.el.classList.contains('sh-xhair'));
    // v3: no bright and dark plates; one figure, drawn over the scene where the match draws it.
    assert.equal(byClass(preview.el, 'sh-xhair__plate').length, 0);
    const figures = byClass(preview.el, 'bl-xhair');
    assert.equal(figures.length, 1);
    for (const fig of figures) {
      assert.equal(walk(fig, (n) => n.tagName === 'I' && n.parentElement.classList.contains('bl-xhair__arm')).length, 4);
      assert.equal(byClass(fig, 'bl-xhair__dot').length, 1);
      assert.equal(walk(byClass(fig, 'bl-xhair__ring')[0], (n) => n.tagName === 'CIRCLE').length, 2);
      assert.equal(walk(byClass(fig, 'bl-xhair__mark')[0], (n) => n.tagName === 'PATH').length, 2);
    }
    preview.update(defaults);
    for (const fig of figures) {
      assert.ok(fig.classList.contains('is-cross') && fig.classList.contains('is-dotted'));
      assert.equal(fig.style.getPropertyValue('--xh-color'), '#ffffff');
    }
    const values = { ...defaults, crosshairStyle: 'brackets' };
    preview.update(values);
    for (const fig of figures) {
      assert.ok(fig.classList.contains('is-brackets') && !fig.classList.contains('is-cross'));
      assert.equal(byClass(fig, 'bl-xhair__markline')[0].getAttribute('d'), crosshairMarkPath('is-brackets', 3, values, 1));
    }
    preview.update({ ...defaults, crosshairColor: 'pink' });
    for (const fig of figures) assert.equal(fig.style.getPropertyValue('--xh-color'), '#ff6ad5');
  } finally {
    globalThis.document = saved;
  }
});
