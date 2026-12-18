// tools/lib/argv.mjs: positionalAfter pins the perf-hitches scenario scan (space-form
// --slow consumes its value; the first non-flag, non-URL token wins; caller falls back).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionalAfter } from '../tools/lib/argv.mjs';

const accept = (t) => !t.startsWith('-') && !/^https?:/.test(t);

test('argv: positionalAfter skips flags and space-form value flags, takes the first accepted token', () => {
  assert.equal(positionalAfter(['--slow', '3', 'url'], ['--slow'], accept), 'url');
  assert.equal(positionalAfter(['--slow', '--out=x', 'url'], ['--slow'], accept), 'url', 'a following --flag is not --slow\'s value');
  assert.equal(positionalAfter(['url', '--slow', '3'], ['--slow'], accept), 'url');
  assert.equal(positionalAfter(['--slow=3', 'url'], ['--slow'], accept), 'url', 'equals form is one skipped flag token');
});

test('argv: positionalAfter returns undefined when nothing is accepted (caller applies its fallback)', () => {
  assert.equal(positionalAfter(['--slow'], ['--slow'], accept), undefined);
  assert.equal(positionalAfter(['--slow', '3'], ['--slow'], accept), undefined);
  assert.equal(positionalAfter([], ['--slow'], accept), undefined);
});

test('argv: positionalAfter honours accept (http tokens are not scenarios) and custom value flags', () => {
  assert.equal(positionalAfter(['http://localhost:3141', 'scenario'], ['--slow'], accept), 'scenario');
  assert.equal(positionalAfter(['http://localhost:3141'], ['--slow'], accept), undefined);
  assert.equal(positionalAfter(['--out', 'dir', 'scenario'], ['--out'], accept), 'scenario', 'value flag list is generic');
  assert.equal(positionalAfter(['-x', 'scenario'], ['--slow'], accept), 'scenario', 'single-dash tokens are rejected by accept');
});
