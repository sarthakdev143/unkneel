// tools/settings-nav-check.mjs (Tier 5.6 tail): the shared argv dialect with the old
// positional base and space-form --shots kept. Flags win; --boot leaves base null for
// the booted server; the space-form value token is not mistaken for the base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/settings-nav-check.mjs';

test('settings-nav argv: old positional form, new flags, space-form compat', () => {
  assert.deepEqual(resolveArgs(['http://localhost:3141']), { base: 'http://localhost:3141', headed: false, shots: null, boot: null }, 'positional base as before');
  assert.deepEqual(resolveArgs(['--boot=3141', '--headed', '--shots=.shots/s']), { base: null, headed: true, shots: '.shots/s', boot: 3141 }, 'flag form with a booted base');
  assert.equal(resolveArgs(['--boot']).boot, 0, 'a bare --boot is an ephemeral port');
  assert.equal(resolveArgs(['http://x', '--shots', 'dir']).shots, 'dir', 'the space-form --shots still reads');
  assert.equal(resolveArgs(['http://x', '--shots', 'dir']).base, 'http://x', '...and its value is not taken as the base');
  assert.equal(resolveArgs(['--boot=3178', '--chrome', '/usr/bin/google-chrome']).base, null, 'a space-form --chrome value is not taken as the base either');
  assert.equal(resolveArgs(['http://pos', '--url=http://flag']).base, 'http://flag', 'the flag wins over the positional');
  assert.equal(resolveArgs([]).base, null, 'no base and no boot: the caller supplies the default');
  assert.equal(resolveArgs(['--headed']).headed, true);
});

test('settings-nav argv: a value flag takes only a value, never the next flag', () => {
  assert.equal(resolveArgs(['--slow', '3', 'http://base']).base, 'http://base', '--slow N does not leak its N as the base');
  assert.equal(resolveArgs(['--chrome', '--slow', '3', 'http://base']).base, 'http://base', 'a bare --chrome before --slow: --slow keeps its 3');
  assert.equal(resolveArgs(['--shots', '--chrome', '/usr/bin/chrome', 'http://base']).base, 'http://base', 'a bare --shots before --chrome: the path is chrome, not the base');
  assert.equal(resolveArgs(['--shots', 'dir', '--slow', '3', 'http://base']).base, 'http://base', 'both space-form values stay off the base');
  assert.equal(resolveArgs(['--slow=3', 'http://base']).base, 'http://base', 'the = form leaves the base alone');
  assert.equal(resolveArgs(['--chrome']).base, null, 'a trailing bare --chrome consumes nothing');
});
