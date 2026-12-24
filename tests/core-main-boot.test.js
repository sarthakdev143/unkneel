// Boot fonts and the fatal path (main.js's old inline copies, now core/boot.js): the faces the first
// frames use wait (per-face failures swallowed, 3 s race) before boot, and a boot failure logs once and
// hands the splash its Couldn't-load-and-RETRY surface (index.html's __bootFail controller).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FONT_FACES, FONT_TIMEOUT_MS, loadFonts, bootFailed } from '../client/src/core/boot.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('boot: FONT_FACES is the CONTRACT 10.3 face list, in order, with the 3 s timeout', () => {
  assert.deepEqual(FONT_FACES, [
    '600 extra-condensed 16px "Archivo"',
    '600 condensed 16px "Archivo"',
    '400 16px "Archivo"',
    '500 16px "Archivo"',
    '250 condensed 48px "Archivo"',
    '700 16px "Barlow Condensed"',
  ]);
  assert.equal(FONT_TIMEOUT_MS, 3000);
});

test('boot: loadFonts asks document.fonts for every face and swallows a per-face rejection', async () => {
  const asked = [];
  const doc = {
    fonts: {
      load: (face) => {
        asked.push(face);
        return face.includes('Barlow') ? Promise.reject(new Error('no face')) : Promise.resolve([face]);
      },
    },
  };
  const out = await loadFonts(doc, 1000);
  assert.deepEqual(asked, FONT_FACES, 'every face asked for, in list order');
  assert.equal(out.length, FONT_FACES.length, 'the rejected face resolves to [], never rejects the boot wait');
  assert.deepEqual(out.at(-1), []);
});

test('boot: loadFonts with no FontFaceSet resolves at once, and a hung face loses the timeout race', async () => {
  assert.equal(await loadFonts(undefined, 1000), undefined);
  assert.equal(await loadFonts({}, 1000), undefined);
  assert.equal(await loadFonts({ fonts: {} }, 1000), undefined);
  const hung = { fonts: { load: () => new Promise(() => {}) } };
  assert.equal(await loadFonts(hung, 5), undefined, 'resolves on the injected timeout, not the hung loads');
});

test('boot: bootFailed logs [boot] fatal once and calls window.__bootFail when present', () => {
  const err = new Error('boom');
  const logged = [];
  let calls = 0;
  bootFailed(err, { __bootFail: () => calls++ }, { error: (...a) => logged.push(a) });
  assert.deepEqual(logged, [['[boot] fatal', err]]);
  assert.equal(calls, 1);
  // No splash controller (or no window at all): logs, never throws.
  bootFailed(err, {}, { error: () => {} });
  bootFailed(err, undefined, { error: () => {} });
});

// Kept as wiring pins: main.js boots the whole app and viewer.js the whole stage, so neither runs in
// Node; what can be pinned short of a browser is that both take the one list/function from core/boot.js
// and neither carries a second copy (the drift this lane closed).
test('wiring: main.js and viewer.js import the boot list/helpers; neither defines its own FONT_FACES', () => {
  const main = read('client/src/main.js');
  assert.match(main, /import \{ loadFonts, bootFailed \} from '\.\/core\/boot\.js';/);
  assert.match(main, /main\(\)\.catch\(bootFailed\);/);
  assert.doesNotMatch(main, /const FONT_FACES|function loadFonts/);
  const viewer = read('client/dev/viewer.js');
  assert.match(viewer, /import \{ FONT_FACES \} from '\.\.\/src\/core\/boot\.js';/);
  assert.doesNotMatch(viewer, /const FONT_FACES/);
});
