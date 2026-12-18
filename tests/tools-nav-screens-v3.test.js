// tools/nav-check-screens-v3.mjs (Tier 5.6 tail): the shared argv dialect with the old
// two-positional form (game base, viewer) and space-form --chrome kept. A base of "-"
// stays viewer-only; --boot leaves base null for the booted server; port 3000 is
// refused for base and boot (the live game), however it is spelled (:3000, :03000).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/nav-check-screens-v3.mjs';

test('nav-check-screens-v3 argv: positional pair, flags, viewer-only dash', () => {
  assert.deepEqual(resolveArgs(['http://game', 'http://viewer']), { base: 'http://game', viewer: 'http://viewer', chrome: null, boot: null }, 'the old positional pair as before');
  assert.deepEqual(resolveArgs(['--boot=3163', '--viewer=http://v']), { base: null, viewer: 'http://v', chrome: null, boot: 3163 }, '--boot leaves the game base to the booted server');
  assert.equal(resolveArgs(['--boot']).boot, 0, 'a bare --boot is an ephemeral port');
  assert.equal(resolveArgs(['-']).base, '-', 'the viewer-only dash survives');
  assert.equal(resolveArgs(['--url=-']).base, '-', '...also as a flag value');
  const spaced = resolveArgs(['http://g', 'http://v', '--chrome', 'C:\\chrome.exe']);
  assert.equal(spaced.chrome, 'C:\\chrome.exe', 'the space-form --chrome still reads');
  assert.deepEqual([spaced.base, spaced.viewer], ['http://g', 'http://v'], '...and its value is not taken as a positional');
  assert.equal(resolveArgs(['http://pos', '--url=http://flag']).base, 'http://flag', 'the flag wins over the positional');
  assert.equal(resolveArgs(['http://g', 'http://pos-v', '--viewer=http://flag-v']).viewer, 'http://flag-v', 'the viewer flag wins over the positional viewer');
  assert.equal(resolveArgs([]).viewer, null, 'no viewer anywhere: the caller supplies the default');
  assert.throws(() => resolveArgs(['http://localhost:3000']), /never port 3000/, 'the live-game port is refused as a positional base');
  assert.throws(() => resolveArgs(['--url=http://localhost:3000']), /never port 3000/, '...and as a flag base');
  assert.throws(() => resolveArgs(['--boot=3000']), /never port 3000/, '...and as a boot port');
  assert.throws(() => resolveArgs([':3000']), /never port 3000/, 'the bare :3000 spelling is refused as a positional base');
  assert.throws(() => resolveArgs(['--url=:3000']), /never port 3000/, '...and as a flag base');
  // The zero-padded spelling: new URL('http://localhost:03000').port is '3000', so it is the live game.
  assert.throws(() => resolveArgs([':03000']), /never port 3000/, 'the zero-padded :03000 spelling is refused too');
  assert.throws(() => resolveArgs(['--url=:03000']), /never port 3000/, '...and as a flag base');
  assert.equal(resolveArgs([':30000']).base, ':30000', ':30000 is a different port and is allowed');
  assert.equal(resolveArgs(['http://127.0.0.1:3196']).base, 'http://127.0.0.1:3196', ':3196 is not the live game and is allowed');
  assert.equal(resolveArgs(['--url=http://127.0.0.1:3196']).base, 'http://127.0.0.1:3196', '...as a flag base too');
  assert.equal(resolveArgs(['--boot=3196']).boot, 3196, '...and as a boot port');
});
