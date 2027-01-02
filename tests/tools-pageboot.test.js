// tools/lib/chrome.mjs resolveHeadless (re-exported by pageBoot.mjs): the headless-resolution matrix
// every converted browser tool depends on (Tier 5.6). Imported from chrome.mjs (Playwright-free) so the
// matrix runs in the test job without browser deps; pageBoot.mjs imports and re-exports the same fn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveHeadless } from '../tools/lib/chrome.mjs';

test('opt-in (default): headless unless --headed, and --headed= forms count', () => {
  assert.equal(resolveHeadless({ argv: [] }), true);
  assert.equal(resolveHeadless({ argv: ['node', 'tool.mjs'] }), true);
  assert.equal(resolveHeadless({ argv: ['--headed'] }), false);
  assert.equal(resolveHeadless({ argv: ['--headed=1'] }), false);
  assert.equal(resolveHeadless({ argv: ['--headed', '--slow', '3'] }), false);
  // --headless does not turn the default mode headed: it is already the headless default.
  assert.equal(resolveHeadless({ argv: ['--headless'] }), true);
});

test('opt-out (the inverted tools): headed unless --headless — never flipped', () => {
  assert.equal(resolveHeadless({ argv: [], headedMode: 'opt-out' }), false);
  assert.equal(resolveHeadless({ argv: ['--slow', '3'], headedMode: 'opt-out' }), false);
  assert.equal(resolveHeadless({ argv: ['--headless'], headedMode: 'opt-out' }), true);
  // A bare --headed is not an opt-out tool's switch: still headed (the old HEADED=!includes('--headless')).
  assert.equal(resolveHeadless({ argv: ['--headed'], headedMode: 'opt-out' }), false);
});

test('always-headless and always-headed ignore argv', () => {
  assert.equal(resolveHeadless({ argv: ['--headed'], headedMode: 'always-headless' }), true);
  assert.equal(resolveHeadless({ argv: [], headedMode: 'always-headless' }), true);
  assert.equal(resolveHeadless({ argv: ['--headless'], headedMode: 'always-headed' }), false);
  assert.equal(resolveHeadless({ argv: [], headedMode: 'always-headed' }), false);
});

test('an explicit headless wins over every mode', () => {
  assert.equal(resolveHeadless({ argv: [], headless: false, headedMode: 'always-headless' }), false);
  assert.equal(resolveHeadless({ argv: ['--headed'], headless: true, headedMode: 'opt-in' }), true);
  assert.equal(resolveHeadless({ argv: [], headless: true, headedMode: 'opt-out' }), true);
});

test('an unknown headedMode throws instead of silently falling through to opt-in', () => {
  assert.throws(() => resolveHeadless({ argv: [], headedMode: 'opt-out ' }), /unknown headedMode/);
  assert.throws(() => resolveHeadless({ argv: [], headedMode: 'headed' }), /unknown headedMode/);
  // An explicit headless still answers before the mode is looked at (medals' --ci path).
  assert.equal(resolveHeadless({ argv: [], headless: true, headedMode: 'whatever' }), true);
});

// The conditional-glArgs tools (progression: glArgs only when headless; portal-qa: only when
// HEADLESS || UNKNEEL_GL) need bootPage to be able to emit NO glArgs at all - kept as a pin over
// pageBoot.mjs's arg assembly (the launch itself needs a browser, so no behavioural read exists).
test('bootPage can suppress glArgs (default on, so every converted tool is unchanged)', () => {
  const src = readFileSync(new URL('../tools/lib/pageBoot.mjs', import.meta.url), 'utf8');
  assert.match(src, /withGlArgs = true/, 'the option defaults on');
  assert.match(src, /\.\.\.\(withGlArgs \? glArgs\(\) : \[\]\)/, 'the spread is gated on the option');
  // The option must never be named glArgs itself: the boolean parameter would shadow the
  // imported glArgs() function and every launch would throw "glArgs is not a function"
  // (run 53202832848, 45 legs down in seconds).
  assert.doesNotMatch(src, /^\s*glArgs = true,/m, 'no glArgs boolean parameter shadowing the import');
});

// medals passes headless:!CI (false in --ci) with a MANUAL --headless=new arg: bootPage's auto
// literal keys off the resolved headless, so it emitted nothing and Chrome launched headed
// (run 53204824347: "Missing X server or $DISPLAY"). headlessArg:'always' emits the literal
// regardless of resolution, for exactly that shape.
test("headlessArg 'always' emits the literal even when resolved headed (the medals shape)", () => {
  const src = readFileSync(new URL('../tools/lib/pageBoot.mjs', import.meta.url), 'utf8');
  assert.match(src, /headlessArg === 'always'/, "the 'always' mode exists");
  assert.match(src, /\(headlessArg === 'auto' && isHeadless\) \|\| headlessArg === 'always'/, 'emission is auto-when-headless OR always');
});
