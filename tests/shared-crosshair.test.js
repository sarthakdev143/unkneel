// shared/crosshair.js: field cleaning and the shareable BL1- code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CROSSHAIR_STYLES, CROSSHAIR_COLORS, CROSSHAIR_FIELDS, CROSSHAIR_KEYS,
  crosshairStepValue, cleanCrosshairValue, readCrosshair, crosshairColorHex, encodeCrosshair, decodeCrosshair,
  crosshairFigure, crosshairVars, crosshairGap, crosshairRingRadius, crosshairMarkPath,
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

test('crosshair figures: Auto per class, every style, the knife', () => {
  const f = (figure, dot) => ({ figure, dot });
  assert.deepEqual(crosshairFigure('auto', 'ar', true), f('is-knife', true), 'the knife beats every style');
  assert.deepEqual(crosshairFigure('circle', 'ar', true), f('is-knife', true));
  const auto = {
    ar: f('is-cross', true), lmg: f('is-heavy', false), br: f('is-fine', false), sniper: f('is-fine', false),
    smg: f('is-tri', true), pistol: f('is-short', true), revolver: f('is-short', true), shotgun: f('is-ring', true),
  };
  for (const [cls, want] of Object.entries(auto)) assert.deepEqual(crosshairFigure('auto', cls, false), want, cls);
  assert.deepEqual(crosshairFigure('auto', 'laser', false), f('is-cross', true), 'an unknown class');
  assert.deepEqual(crosshairFigure('auto', undefined, false), f('is-cross', true), 'no class');
  const fixed = {
    dot: f('is-dot', true), plus: f('is-plus', false), plusdot: f('is-plus', true), t: f('is-t', false), x: f('is-x', false),
    circle: f('is-circle', false), circledot: f('is-circle', true), chevron: f('is-chevron', false), brackets: f('is-brackets', true),
  };
  for (const [style, want] of Object.entries(fixed)) assert.deepEqual(crosshairFigure(style, 'shotgun', false), want, style);
  assert.deepEqual(Object.keys(fixed), CROSSHAIR_STYLES.filter((s) => s !== 'auto'), 'every style but auto is covered');
});

test('crosshair vars, gap, ring and marks', () => {
  assert.deepEqual(crosshairVars(DEFAULTS), {
    '--xh-size': '9', '--xh-thick': '2', '--xh-dotsize': '2', '--xh-color': '#ffffff', '--xh-ink': 'rgba(6, 8, 10, 0.7)', '--xh-alpha': '1',
  });
  assert.deepEqual(Object.keys(crosshairVars(DEFAULTS)), ['--xh-size', '--xh-thick', '--xh-dotsize', '--xh-color', '--xh-ink', '--xh-alpha']);
  assert.equal(crosshairVars({ ...DEFAULTS, crosshairOutline: false })['--xh-ink'], 'transparent');
  assert.equal(crosshairVars({ ...DEFAULTS, crosshairColor: 'green', crosshairOpacity: 0.5 })['--xh-color'], '#4dff6a');
  assert.equal(crosshairVars({ ...DEFAULTS, crosshairOpacity: 0.5 })['--xh-alpha'], '0.5');

  assert.equal(crosshairGap(DEFAULTS, 40, 2), 40, 'dynamic: the spread opens the gap');
  assert.equal(crosshairGap(DEFAULTS, 1, 2), 6, 'dynamic: never under the base gap at scale k');
  assert.equal(crosshairGap({ ...DEFAULTS, crosshairDynamic: false }, 40, 2), 6, 'not dynamic: the base gap whatever the spread');

  const still = { ...DEFAULTS, crosshairDynamic: false };
  assert.equal(crosshairRingRadius('is-ring', 3, DEFAULTS, 1), 3);
  assert.equal(crosshairRingRadius('is-ring', 3, still, 1), 12);
  assert.equal(crosshairRingRadius('is-circle', 3, DEFAULTS, 1), 12);
  assert.equal(crosshairRingRadius('is-cross', 3, DEFAULTS, 1), 0);

  assert.equal(crosshairMarkPath('is-chevron', 3, DEFAULTS, 1), 'M-6.36 9.36L0 3L6.36 9.36');
  assert.equal(crosshairMarkPath('is-brackets', 3, DEFAULTS, 1), 'M7.71 -9.19A12 12 0 0 1 7.71 9.19M-7.71 9.19A12 12 0 0 1 -7.71 -9.19');
  assert.equal(crosshairMarkPath('is-plus', 3, DEFAULTS, 1), '');
  assert.equal(crosshairMarkPath('is-chevron', 0, DEFAULTS, 1).includes('-0'), false, 'no negative zero in a path');
});
