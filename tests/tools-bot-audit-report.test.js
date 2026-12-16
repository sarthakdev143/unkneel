// tools/bot-audit-report.mjs (Tier 5.6 tail): --dirs=a,b over the positional dirs;
// an empty resolution is the caller's usage error (exit 2), preserved here as [].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/bot-audit-report.mjs';

test('bot-audit-report argv: positional dirs, --dirs list, precedence', () => {
  assert.deepEqual(resolveArgs(['a']), { dirs: ['a'] }, 'one positional dir');
  assert.deepEqual(resolveArgs(['a', 'b']), { dirs: ['a', 'b'] }, 'two positional dirs (before, after)');
  assert.deepEqual(resolveArgs(['--dirs=a,b']), { dirs: ['a', 'b'] }, 'the comma list');
  assert.deepEqual(resolveArgs(['--dirs', 'a']), { dirs: ['a'] }, 'space form reads too');
  assert.deepEqual(resolveArgs(['pos1', 'pos2', '--dirs=flag1']), { dirs: ['flag1'] }, 'the flag wins over positionals');
  assert.deepEqual(resolveArgs(['--dirs=a,,b,']), { dirs: ['a', 'b'] }, 'empty segments drop out');
  assert.deepEqual(resolveArgs([]), { dirs: [] }, 'bare: the caller prints usage and exits 2');
});
