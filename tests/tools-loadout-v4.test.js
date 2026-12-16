// tools/loadout-v4-check.mjs (Tier 5.6 tail): the shared argv dialect with the old
// positional pair and space-form value flags kept; port 3000 refused for base and boot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/loadout-v4-check.mjs';

test('loadout-v4 argv: positional pair, flags, space forms, the 3000 guard', () => {
  const old = resolveArgs(['http://localhost:3171', 'http://127.0.0.1:3172', '--shots', 'out', '--death']);
  assert.equal(old.base, 'http://localhost:3171', 'positional base as before');
  assert.equal(old.viewer, 'http://127.0.0.1:3172', 'positional viewer as before');
  assert.equal(old.shots, 'out', 'space-form --shots still reads');
  assert.equal(old.death, true, 'bare --death still reads');
  const flags = resolveArgs(['--boot=3171', '--viewer=http://v', '--shots=o', '--paths-only', '--death-tries=3']);
  assert.equal(flags.base, null, '--boot leaves the base for the booted server');
  assert.equal(flags.boot, 3171);
  assert.equal(flags.viewer, 'http://v');
  assert.equal(flags.pathsOnly, true);
  assert.equal(flags.deathTries, '3');
  assert.equal(resolveArgs(['--boot']).boot, 0, 'a bare --boot is an ephemeral port');
  assert.equal(resolveArgs(['--url=http://flag', 'http://pos']).base, 'http://flag', 'the flag wins over the positional');
  assert.equal(resolveArgs(['http://g', 'http://pos-v', '--viewer=http://flag-v']).viewer, 'http://flag-v', 'the viewer flag wins');
  assert.equal(resolveArgs(['--chrome', 'C:\\chrome.exe']).chrome, 'C:\\chrome.exe', 'space-form --chrome reads and is not a positional');
  assert.throws(() => resolveArgs(['http://localhost:3000']), /never port 3000/, 'the live-game port is refused as a positional base');
  assert.throws(() => resolveArgs(['--url=http://localhost:3000']), /never port 3000/, '...and as a flag base');
  assert.throws(() => resolveArgs(['--boot=3000']), /never port 3000/, '...and as a boot port');
});
