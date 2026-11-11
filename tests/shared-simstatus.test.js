import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simStatus } from '../shared/simStatus.js';

test('simStatus reports which sim files are real', () => {
  const st = simStatus();
  for (const k of ['world', 'hitboxes', 'movement', 'weapons', 'all']) assert.equal(typeof st[k], 'boolean', k);
  assert.equal(st.all, st.placeholders.length === 0);
  assert.equal(simStatus(), st, 'cached');
  for (const file of st.placeholders) assert.match(file, /^shared\/sim\/\w+\.js$/);
});

// Integration gate: BL_REQUIRE_SIM=1 npm test fails while any placeholder is left.
test('the shared simulation is fully implemented', { skip: process.env.BL_REQUIRE_SIM ? false : 'set BL_REQUIRE_SIM=1 (integration) to require it' }, () => {
  const st = simStatus();
  assert.deepEqual(st.placeholders, [], 'placeholder sim files remain');
});
