// tools/loadout-v4-check.mjs (Tier 5.6 tail): the shared argv dialect with the old
// positional pair and space-form value flags kept; port 3000 refused for base, boot and viewer.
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
  // The zero-padded spelling: new URL('http://localhost:03000').port is '3000', so it is the live game.
  assert.throws(() => resolveArgs([':03000']), /never port 3000/, 'the zero-padded :03000 spelling is refused too');
  assert.throws(() => resolveArgs(['--url=:03000']), /never port 3000/, '...and as a flag base');
  assert.equal(resolveArgs([':30000']).base, ':30000', ':30000 is a different port and is allowed');
  assert.equal(resolveArgs(['http://127.0.0.1:3196']).base, 'http://127.0.0.1:3196', ':3196 is not the live game and is allowed');
  // WHATWG URL drops tab/newline in the authority, so this parses to port 3000 while the text test
  // sees no ':3000': the parsed port must refuse it too.
  assert.throws(() => resolveArgs(['http://localhost:\t3000']), /never port 3000/, 'a tab before the port still parses to the live game');
  assert.throws(() => resolveArgs(['--url=http://localhost:\t3000']), /never port 3000/, '...and as a flag base');
  assert.throws(() => resolveArgs(['http://localhost:\n3000']), /never port 3000/, 'a newline before the port still parses to the live game');
  // The viewer gets the same refusal: --viewer only names the driver browser's target (startViewer runs
  // on the constructed default :3192), so the browser must not hit and drive the live :3000.
  assert.throws(() => resolveArgs(['--viewer=:3000']), /never port 3000/, 'the live-game port is refused for the viewer');
  assert.throws(() => resolveArgs(['--viewer=http://localhost:3000']), /never port 3000/, '...also in a full viewer URL');
  assert.throws(() => resolveArgs(['--viewer=http://localhost:\t3000']), /never port 3000/, '...and a tab before the viewer port still parses to the live game');
  assert.throws(() => resolveArgs(['--viewer=http://localhost:\n3000']), /never port 3000/, '...and a newline before the viewer port still parses to the live game');
  assert.equal(resolveArgs(['--viewer=:3194']).viewer, ':3194', ':3194 is not the live game and is allowed for the viewer');
  // --slow is a value flag: its space-form value must not leak into base/viewer and silently
  // override the booted server.
  const slowSpace = resolveArgs(['--slow', '3']);
  assert.equal(slowSpace.base, null, 'space-form --slow does not put its value in base');
  assert.equal(slowSpace.viewer, null, '...nor in viewer');
  assert.equal(resolveArgs(['--slow=3']).base, null, '--slow=3 leaves base unset too');
  const slowThenBoot = resolveArgs(['--slow', '3', '--boot=3193']);
  assert.equal(slowThenBoot.base, null, '--slow consumed; --boot still leaves base to the booted server');
  assert.equal(slowThenBoot.boot, 3193);
  const slowThenBase = resolveArgs(['http://127.0.0.1:3171', '--slow', '3']);
  assert.equal(slowThenBase.base, 'http://127.0.0.1:3171', 'explicit positional base preserved beside --slow');
  assert.equal(slowThenBase.viewer, null, '--slow value does not shift into viewer');
  const positionalAfterSlow = resolveArgs(['--slow', '3', 'http://127.0.0.1:3171']);
  assert.equal(positionalAfterSlow.base, 'http://127.0.0.1:3171', 'the positional after a consumed --slow lands in base');
  // A value flag followed by another flag consumes nothing (flag() semantics).
  const chromeThenSlow = resolveArgs(['--chrome', '--slow', '3', 'http://base']);
  assert.equal(chromeThenSlow.base, 'http://base', '--chrome before --slow does not consume --slow and leak 3 into base');
  assert.equal(chromeThenSlow.chrome, null, 'bare --chrome with a flag after it has no value');
  const slowThenChrome = resolveArgs(['--slow', '--chrome', '/bin/chrome']);
  assert.equal(slowThenChrome.base, null, '--slow before --chrome consumes nothing');
  assert.equal(slowThenChrome.chrome, '/bin/chrome', '--chrome still reads its value');
  const ciArgs = resolveArgs(['--boot=3193', '--chrome', '/usr/bin/google-chrome', '--slow', '3']);
  assert.equal(ciArgs.base, null, 'CI argv leaves base to the booted server');
  assert.equal(ciArgs.boot, 3193);
  assert.equal(ciArgs.chrome, '/usr/bin/google-chrome', 'CI argv reads --chrome');
});
