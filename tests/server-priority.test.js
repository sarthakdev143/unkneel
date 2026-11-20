// The server's scheduling priority (CONTRACT 6.1, lag pass): above normal unless SERVER_PRIORITY
// says otherwise, and a system that refuses never stops the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:os';
import { applyPriority, SERVER_PRIORITIES, DEFAULT_SERVER_PRIORITY } from '../server/priority.js';

function recorder(fail = null) {
  const calls = [];
  return {
    calls,
    setPriority(pid, priority) {
      calls.push([pid, priority]);
      if (fail) throw fail;
    },
  };
}

test('priority: above normal by default, for this process', () => {
  assert.equal(DEFAULT_SERVER_PRIORITY, 'above');
  for (const value of [undefined, '', 'nonsense', 42]) {
    const r = recorder();
    const out = applyPriority(value, r);
    assert.deepEqual(out, { level: 'above', applied: true, error: '' }, String(value));
    assert.deepEqual(r.calls, [[0, constants.priority.PRIORITY_ABOVE_NORMAL]]);
  }
});

test('priority: SERVER_PRIORITY picks normal, above or high; another pid can be raised', () => {
  assert.deepEqual(SERVER_PRIORITIES, { normal: constants.priority.PRIORITY_NORMAL, above: constants.priority.PRIORITY_ABOVE_NORMAL, high: constants.priority.PRIORITY_HIGH });
  for (const [value, level] of [['normal', 'normal'], [' HIGH ', 'high'], ['Above', 'above']]) {
    const r = recorder();
    assert.equal(applyPriority(value, r).level, level);
    assert.deepEqual(r.calls, [[0, SERVER_PRIORITIES[level]]]);
  }
  const r = recorder();
  applyPriority('above', { ...r, pid: 4242 });
  assert.deepEqual(r.calls, [[4242, constants.priority.PRIORITY_ABOVE_NORMAL]], 'the tunnel process (tools/public-link.mjs)');
});

test('priority: a refusal is reported, never thrown', () => {
  const err = Object.assign(new Error('operation not permitted'), { code: 'EACCES' });
  const out = applyPriority('high', recorder(err));
  assert.deepEqual(out, { level: 'high', applied: false, error: 'EACCES' });
});
