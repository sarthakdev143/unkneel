// Tier 5.7: the Durable Object host (fps-server) must not copy the gateway's constants —
// one source in server/gatewayConstants.js, imported by both gateway.js and GameRoom.js.
// (GameRoom itself cannot run under Node — it extends the Workers DurableObject global —
// so this pins the sharing structurally plus the values themselves.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HELLO_TIMEOUT_MS, CLOSE_POLICY, ABUSE_REFUSE_MS, CONNECTS_PER_ADDRESS,
  GATEWAY_MAX_CONNECTIONS, GATEWAY_MAX_PER_ADDRESS, NO_ACCOUNTS,
} from '../server/gatewayConstants.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Tier 5.7: the gateway constants live once in server/gatewayConstants.js, with the gateway values', () => {
  assert.equal(HELLO_TIMEOUT_MS, 10000);
  assert.equal(CLOSE_POLICY, 1008);
  assert.equal(ABUSE_REFUSE_MS, 30000);
  assert.deepEqual([...CONNECTS_PER_ADDRESS], [60, 60000]);
  assert.equal(GATEWAY_MAX_CONNECTIONS, 512);
  assert.equal(GATEWAY_MAX_PER_ADDRESS, 32);
  assert.deepEqual({ ...NO_ACCOUNTS }, { google: '', dev: false, support: '' });
});

test('Tier 5.7: GameRoom.js copies none of them and imports the shared module', () => {
  const room = src('fps-server/src/GameRoom.js');
  for (const name of ['HELLO_TIMEOUT_MS', 'MAX_CONNECTIONS', 'MAX_PER_ADDRESS', 'ABUSE_REFUSE_MS', 'CONNECTS_PER_ADDRESS', 'NO_ACCOUNTS']) {
    assert.doesNotMatch(room, new RegExp(`const ${name} =`), `GameRoom must not redefine ${name}`);
  }
  assert.match(room, /from '\.\.\/\.\.\/server\/gatewayConstants\.js'/, 'GameRoom imports the shared constants');
  assert.doesNotMatch(room, /conn\.close\(1008\)/, 'the policy close goes through CLOSE_POLICY, not a literal');
});

test('Tier 5.7: gateway.js takes the same constants (no second source)', () => {
  const gw = src('server/gateway.js');
  assert.match(gw, /from '\.\/gatewayConstants\.js'/, 'gateway imports its constants');
  for (const name of ['HELLO_TIMEOUT_MS', 'CLOSE_POLICY', 'ABUSE_REFUSE_MS', 'CONNECTS_PER_ADDRESS', 'NO_ACCOUNTS']) {
    assert.doesNotMatch(gw, new RegExp(`const ${name} =`), `gateway must not redefine ${name}`);
  }
});
