import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});

const { createEmoteWheel, EMOTES } = await import('../client/src/ui/hud/emoteWheel.js');

test('emote wheel toggles, picks by key or id, fires callback, and resets cleanly', (t) => {
  const dom = createFakeDom();
  const prev = globalThis.document;
  globalThis.document = dom.document;
  t.after(() => {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  });
  const fade = document.createElement('div');
  const picked = [];
  const wheel = createEmoteWheel({ fade }, (id) => picked.push(id));

  assert.equal(wheel.isOpen(), false);
  assert.equal(wheel.pickKey('1'), false, 'closed wheel ignores number keys');
  assert.equal(wheel.toggle(), true);
  assert.equal(wheel.pickKey('2'), true);
  assert.equal(wheel.isOpen(), false);
  assert.equal(wheel.active(), EMOTES[1].id);
  assert.deepEqual(picked, ['wave']);

  wheel.reset();
  assert.equal(wheel.active(), '');
  assert.equal(wheel.isOpen(), false);
});
