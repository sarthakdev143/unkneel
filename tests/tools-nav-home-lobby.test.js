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

test('nav-check-home-lobby argv: a value flag takes only a value, never the next flag', () => {
  assert.equal(resolveArgs(['--slow', '3', 'http://base']).base, 'http://base', '--slow N does not leak its N as the base');
  const both = resolveArgs(['--chrome', '--slow', '3', 'http://base']);
  assert.equal(both.base, 'http://base', 'a bare --chrome before --slow: --slow still takes its 3');
  assert.equal(both.chrome, null, '...and --chrome takes no value from the next flag');
  const pad = resolveArgs(['--slow', '--chrome', 'C:\\chrome.exe', 'http://base']);
  assert.equal(pad.base, 'http://base', 'a bare --slow before --chrome: the path is chrome, not the base');
  assert.equal(pad.chrome, 'C:\\chrome.exe', '...and --chrome still reads it');
  assert.equal(resolveArgs(['--slow=3', 'http://base']).base, 'http://base', 'the = form leaves the base alone');
  assert.equal(resolveArgs(['--chrome']).base, null, 'a trailing bare --chrome consumes nothing');
});
