// tools/nav-check-home-lobby.mjs (Tier 5.6 tail): the shared argv dialect with the old
// positional base and space-form --chrome kept. Flags win; --chrome resolves through the
// shared chromePath() when absent (null here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/nav-check-home-lobby.mjs';

test('nav-check-home-lobby argv: positional form, flag form, chrome compat', () => {
  assert.deepEqual(resolveArgs(['http://localhost:3146']), { base: 'http://localhost:3146', chrome: null, boot: null }, 'positional base as before');
  assert.deepEqual(resolveArgs(['--boot=3146']), { base: null, chrome: null, boot: 3146 }, '--boot leaves the base for the booted server');
  assert.equal(resolveArgs(['--boot']).boot, 0, 'a bare --boot is an ephemeral port');
  assert.deepEqual(resolveArgs(['--url=http://x', '--chrome=C:\\chrome.exe']), { base: 'http://x', chrome: 'C:\\chrome.exe', boot: null }, 'flag form');
  const spaced = resolveArgs(['http://x', '--chrome', 'C:\\chrome.exe']);
  assert.equal(spaced.chrome, 'C:\\chrome.exe', 'the space-form --chrome still reads');
  assert.equal(spaced.base, 'http://x', '...and its value is not taken as the base');
  assert.equal(resolveArgs(['http://pos', '--url=http://flag']).base, 'http://flag', 'the flag wins over the positional');
  assert.equal(resolveArgs([]).base, null, 'no base and no boot: the caller supplies the default');
});
