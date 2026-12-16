// tools/lib/argv.mjs (Tier 5.6): the one --flag[=value] parser every tool shared by copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlags } from '../tools/lib/argv.mjs';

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
