// tools/lib/argv.mjs (Tier 5.6): the one --flag[=value] parser every tool shared by copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlags, flagEq, flag } from '../tools/lib/argv.mjs';

test('argv: --key and --key=value parse as the inline copies did; positionals are ignored', () => {
  assert.deepEqual(parseFlags(['--url=http://x', '--quiet', 'pos', '--n=4']), { url: 'http://x', quiet: true, n: '4' });
  assert.deepEqual(parseFlags([]), {});
  assert.deepEqual(parseFlags(['--empty=']), { empty: '' });
  assert.deepEqual(parseFlags(['--a=b=c']), { a: 'b=c' }, 'only the first = splits');
  assert.deepEqual(parseFlags(['-x', '--y']), { y: true }, 'single-dash args are positionals, not flags');
  assert.deepEqual(parseFlags(['--dup=1', '--dup=2']), { dup: '2' }, 'the last wins, as fromEntries did');
});

test('argv: an explicit argv is honoured (shot.mjs parses its own args array)', () => {
  assert.deepEqual(parseFlags(['--wait=5', 'http://x/y.png']), { wait: '5' });
});

test('argv: flagEq reads --name=value only, with the default when absent or bare', () => {
  assert.equal(flagEq(['--out=a', '--x=1'], 'out', 'd'), 'a');
  assert.equal(flagEq(['--out='], 'out', 'd'), '', 'an empty value is a value');
  assert.equal(flagEq(['--out'], 'out', 'd'), 'd', 'bare --out is not --out=');
  assert.equal(flagEq(['--outx=1'], 'out', 'd'), 'd', 'a longer flag does not match');
  assert.equal(flagEq([], 'out', 'd'), 'd');
});

test('argv: flag reads the space form --name value, with the fallback when absent', () => {
  assert.equal(flag(['--out', 'dir'], 'out', 'd'), 'dir');
  assert.equal(flag(['--outx', 'dir'], 'out', 'd'), 'd', 'a longer flag does not match');
  assert.equal(flag([], 'out', 'd'), 'd');
  assert.equal(flag(['--other', 'x'], 'out', 'd'), 'd');
  assert.equal(flag(['--out=dir'], 'out', 'd'), 'dir', 'the equals form reads too (critic MEDIUM: it silently yielded the fallback)');
  assert.equal(flag(['--out='], 'out', 'd'), '', 'an empty equals value is a value');
  assert.equal(flag(['--out', 'space', '--out=eq'], 'out', 'd'), 'eq', 'equals form wins when both spellings appear');
  assert.equal(flag(['--out'], 'out', 'd'), 'd', 'a trailing bare --out reads the fallback, never undefined');
  // A bare value flag followed by another flag must not swallow it: `--slow --out=x` read '--out=x'
  // as SLOW, Number() made it NaN, and 33 tools ran on the wrong pacing (medals/aimfeel guarded at
  // the call site only).
  assert.equal(flag(['--slow', '--out=x'], 'slow', '3'), '3', 'a following --flag is not a value');
  assert.equal(flag(['--out', '--slow'], 'out', 'd'), 'd', '...for any name');
  assert.equal(flag(['--slow', '3'], 'slow', '1'), '3', 'a real value still reads');
});
