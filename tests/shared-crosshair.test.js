// shared/crosshair.js: field cleaning and the shareable BL1- code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CROSSHAIR_STYLES, CROSSHAIR_COLORS, CROSSHAIR_FIELDS, CROSSHAIR_KEYS,
  crosshairStepValue, cleanCrosshairValue, readCrosshair, crosshairColorHex, encodeCrosshair, decodeCrosshair,
} from '../shared/crosshair.js';

const DEFAULTS = {
  crosshairStyle: 'auto', crosshairColor: 'white', crosshairSize: 9, crosshairThickness: 2, crosshairGap: 3,
  crosshairOutline: true, crosshairOutlineOpacity: 0.7, crosshairDot: false, crosshairDotSize: 2,
  crosshairOpacity: 1, crosshairDynamic: true, crosshairHitColor: 'white',
};

test('crosshair fields: defaults, cleaning and snapping', () => {
  assert.deepEqual(CROSSHAIR_KEYS, Object.keys(DEFAULTS));
  assert.deepEqual(readCrosshair(() => undefined), DEFAULTS);
  assert.ok(Object.isFrozen(CROSSHAIR_STYLES) && Object.isFrozen(CROSSHAIR_COLORS) && Object.isFrozen(CROSSHAIR_FIELDS));
  const cases = [
    ['crosshairSize', '7', 7], ['crosshairSize', 99, 20], ['crosshairOutlineOpacity', 0.72, 0.7],
    ['crosshairOpacity', 0, 0.1], ['crosshairDot', 'yes', false], ['crosshairStyle', 'goggles', 'auto'],
    ['crosshairColor', '#ABCDEF', '#abcdef'],
  ];
  for (const [key, input, want] of cases) assert.equal(cleanCrosshairValue(key, input), want, `${key} <- ${JSON.stringify(input)}`);
  for (const bad of ['#abc', 'abcdef', 'blue', 12]) assert.equal(cleanCrosshairValue('crosshairColor', bad), 'white');
  assert.equal(crosshairColorHex('cyan'), '#4de8ff');
  assert.equal(crosshairColorHex('#123456'), '#123456');
});

test('crosshair code: the defaults, a custom crosshair and every grid value round-trip', () => {
  assert.equal(encodeCrosshair(DEFAULTS), 'BL1-0w8131e01i1w');
  const custom = {
    crosshairStyle: 'x', crosshairColor: '#ff8800', crosshairSize: 4, crosshairThickness: 1, crosshairGap: 0,
    crosshairOutline: false, crosshairOutlineOpacity: 0.5, crosshairDot: true, crosshairDotSize: 3,
    crosshairOpacity: 0.8, crosshairDynamic: false, crosshairHitColor: 'red',
  };
  assert.equal(encodeCrosshair(custom), 'BL1-5xff88003000a12e0r');
  assert.deepEqual(decodeCrosshair('BL1-5xff88003000a12e0r'), custom);
  for (const field of CROSSHAIR_FIELDS.filter((f) => f.kind === 'num')) {
    const steps = Math.round((field.max - field.min) / field.step);
    for (let i = 0; i <= steps; i++) {
      const v = { ...DEFAULTS, [field.key]: crosshairStepValue(field, i) };
      assert.deepEqual(decodeCrosshair(encodeCrosshair(v)), v, `${field.key} step ${i}`);
    }
  }
  for (const style of CROSSHAIR_STYLES) {
    const v = { ...DEFAULTS, crosshairStyle: style };
    assert.deepEqual(decodeCrosshair(encodeCrosshair(v)), v, style);
  }
  for (const color of Object.keys(CROSSHAIR_COLORS)) {
    const v = { ...DEFAULTS, crosshairColor: color, crosshairHitColor: color };
    assert.deepEqual(decodeCrosshair(encodeCrosshair(v)), v, color);
  }
});

test('crosshair code: garbage is rejected without throwing', () => {
  const bad = [
    null, undefined, 42, {}, [], '', 'BL1-', 'BL2-0w8131e01i1w', 'BL1-0w8131e01i1w.', 'BL1-0w8131e01i1',
    'BL1-zw8131e01i1w', 'BL1-0q8131e01i1w', 'BL1-0xgg00008131e01i1w', 'x'.repeat(10000),
  ];
  for (const code of bad) assert.equal(decodeCrosshair(code), null, JSON.stringify(code)?.slice(0, 40));
  assert.deepEqual(decodeCrosshair('  bl1-0W8131E01I1W \n'), DEFAULTS);
});

test('crosshair code: decode edge cases (hex case, truncation, the 64 limit)', () => {
  // An upper-case custom hex token decodes to the lower-case hex.
  assert.equal(decodeCrosshair('BL1-0XABCDEF8131e01i1w').crosshairColor, '#abcdef');
  // A custom hex cut short at the end of the string.
  assert.equal(decodeCrosshair('BL1-0xabcde'), null);
  // The 64 limit applies to the raw string, before the trim (brief: "a string over 64 characters").
  const code = 'BL1-0w8131e01i1w';
  const pad64 = ' '.repeat(64 - code.length);
  assert.deepEqual(decodeCrosshair(code + pad64), DEFAULTS, 'exactly 64 raw characters is accepted');
  assert.equal(decodeCrosshair(code + pad64 + ' '), null, '65 raw characters is rejected');
  assert.equal(decodeCrosshair(' ' + code + pad64), null, 'padding over 64 in total is rejected even though the trimmed code is short');
  assert.equal(decodeCrosshair('BL1-' + '0'.repeat(60)), null, '64 characters that are not a whole code');
});
