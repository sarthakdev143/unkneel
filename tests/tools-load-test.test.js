// tools/load-test.mjs: the parts that keep a capacity run from hurting real players. The run
// shares the laptop with the public server (:3000); it may only load the machine while nobody is
// playing there. The tunnel's health check opens one connection about once a minute that stays
// ESTABLISHED for a few seconds (the server's 5 s keep-alive); a player's WebSocket stays for minutes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEstablished, createGuard, GUARD_HOLD_MS, parseSteps } from '../tools/load-test.mjs';

test('a bare value flag refuses to run instead of silently reading a default', () => {
  for (const flag of ['--port', '--guard-port']) {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/load-test.mjs', import.meta.url)), flag], { encoding: 'utf8', timeout: 15000 });
    assert.notEqual(r.status, 0, `${flag}: exits non-zero`);
    assert.match(`${r.stdout}${r.stderr}`, /needs a value/, `${flag}: says what it needs`);
  }
});

test('Tier 5.6: the polish-era check scripts are gone (their passes are baseline behaviour now)', () => {
  for (const name of ['polish-2-check.mjs', 'polish-3-check.mjs', 'polish-4-check.mjs', 'ux-3-check.mjs']) {
    assert.equal(existsSync(new URL(`../tools/${name}`, import.meta.url)), false, `${name} deleted`);
  }
});

test('Tier 5.6: the duplicate loadtest.mjs is gone; load-test.mjs is the one capacity test', () => {
  assert.equal(existsSync(new URL('../tools/loadtest.mjs', import.meta.url)), false, 'tools/loadtest.mjs deleted');
  assert.equal(existsSync(new URL('../tools/load-test.mjs', import.meta.url)), true, 'tools/load-test.mjs stays');
  assert.equal(existsSync(new URL('../tools/botclient.mjs', import.meta.url)), true, 'botclient stays (the §12 gate drives it)');
});

const NETSTAT = [
  'Active Connections',
  '',
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       13420',
  '  TCP    0.0.0.0:30001          0.0.0.0:0              LISTENING       4242',
  '  TCP    127.0.0.1:3170         127.0.0.1:52011        ESTABLISHED     777',
  '  TCP    [::1]:3000             [::1]:8367             ESTABLISHED     13420',
  '  TCP    [::1]:8367             [::1]:3000             ESTABLISHED     10452',
  '  TCP    [::1]:3000             [::1]:8360             TIME_WAIT       0',
  '  TCP    192.168.1.5:30001      1.2.3.4:443            ESTABLISHED     4242',
  '  UDP    0.0.0.0:3000           *:*                                    13420',
].join('\r\n');

test('only the server side of ESTABLISHED sockets on the guarded port counts (not its listener, its peers, TIME_WAIT or a port that only starts with it)', () => {
  assert.deepEqual(parseEstablished(NETSTAT, 3000), ['[::1]:3000 [::1]:8367']);
  assert.deepEqual(parseEstablished(NETSTAT, 3170), ['127.0.0.1:3170 127.0.0.1:52011']);
  assert.deepEqual(parseEstablished('', 3000), []);
});

test('the tunnel health check (one connection for a few seconds) never stops a run', () => {
  const guard = createGuard();
  const hc = ['[::1]:3000 [::1]:8463'];
  let now = 0;
  for (const keys of [[], hc, hc, hc, hc, [], [], hc.map((k) => k.replace('8463', '8501')), []]) {
    now += 2000;
    assert.equal(guard.update(keys, now).busy, false, `at ${now} ms`);
  }
});

test('a player stops it: one connection held past the hold time, or two at once', () => {
  const ws = ['[::1]:3000 [::1]:9001'];
  const guard = createGuard();
  let now = 0;
  let verdict = guard.update(ws, now);
  assert.equal(verdict.busy, false, 'a new connection may still be the health check');
  while (now < GUARD_HOLD_MS) {
    now += 3000;
    verdict = guard.update(ws, now);
  }
  assert.equal(verdict.busy, true, 'held for the whole hold time: a player');
  assert.match(verdict.reason, /held/);

  const two = createGuard().update(['[::1]:3000 [::1]:9001', '[::1]:3000 [::1]:9002'], 0);
  assert.equal(two.busy, true, 'a page load and its WebSocket at once');
  assert.match(two.reason, /2 connections/);
});

test('a connection that comes back with the same ports after a gap counts from its return', () => {
  const guard = createGuard();
  const k = ['[::1]:3000 [::1]:9100'];
  assert.equal(guard.update(k, 0).busy, false);
  assert.equal(guard.update([], 5000).busy, false);
  assert.equal(guard.update(k, GUARD_HOLD_MS + 1000).busy, false);
  assert.equal(guard.update(k, 2 * GUARD_HOLD_MS + 1000).busy, true);
});

test('steps: returning players by number, guided newcomers as gK, both as gK+N; at most 2 guided rooms', () => {
  assert.deepEqual(parseSteps('0,2,g1,g2+24'), [
    { label: '0', returning: 0, fresh: 0 },
    { label: '2', returning: 2, fresh: 0 },
    { label: 'g1', returning: 0, fresh: 1 },
    { label: 'g2+24', returning: 24, fresh: 2 },
  ]);
  assert.throws(() => parseSteps('g3'), /at most 2/);
  assert.throws(() => parseSteps('abc'), /step/);
  assert.throws(() => parseSteps('500'), /step/);
});
