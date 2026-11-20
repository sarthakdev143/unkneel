// The server's scheduling priority (CONTRACT 6.1, lag pass): above normal on Windows (the laptop host),
// normal elsewhere, unless SERVER_PRIORITY says otherwise; a system that refuses never stops the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:os';
import { applyPriority, SERVER_PRIORITIES, defaultPriority } from '../server/priority.js';
import { raiseOwnPriority } from '../server/index.js';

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

test('priority: above normal by default on Windows, for this process', () => {
  assert.equal(defaultPriority('win32'), 'above');
  for (const value of [undefined, '', 'nonsense', 42]) {
    const r = recorder();
    const out = applyPriority(value, { ...r, platform: 'win32' });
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

test('priority: a refusal is reported with the system code, never thrown', () => {
  // os.setPriority throws a SystemError: code ERR_SYSTEM_ERROR, the real one in info.code.
  const err = Object.assign(new Error('A system error occurred: uv_os_setpriority returned EACCES'), { code: 'ERR_SYSTEM_ERROR', info: { code: 'EACCES' } });
  assert.deepEqual(applyPriority('high', recorder(err)), { level: 'high', applied: false, error: 'EACCES' });
  const plain = Object.assign(new Error('nope'), { code: 'EPERM' });
  assert.deepEqual(applyPriority('high', recorder(plain)), { level: 'high', applied: false, error: 'EPERM' });
});

test('priority: elsewhere (the Docker image runs as a plain user) the default is normal, so nothing is refused', () => {
  assert.equal(defaultPriority('linux'), 'normal');
  const r = recorder();
  assert.deepEqual(applyPriority(undefined, { ...r, platform: 'linux' }), { level: 'normal', applied: true, error: '' });
  assert.deepEqual(r.calls, [[0, constants.priority.PRIORITY_NORMAL]]);
});

test('priority: the server start applies SERVER_PRIORITY and warns with the code only when refused', () => {
  const lines = [];
  const log = { warn: (m) => lines.push(m), info: () => {} };
  const ok = recorder();
  assert.equal(raiseOwnPriority({ SERVER_PRIORITY: 'high' }, log, ok).applied, true);
  assert.deepEqual(ok.calls, [[0, constants.priority.PRIORITY_HIGH]]);
  assert.deepEqual(lines, []);
  const err = Object.assign(new Error('x'), { code: 'ERR_SYSTEM_ERROR', info: { code: 'EACCES' } });
  raiseOwnPriority({ SERVER_PRIORITY: 'above' }, log, recorder(err));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /EACCES/);
  assert.doesNotMatch(lines[0], /ERR_SYSTEM_ERROR/);
});
