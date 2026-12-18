// tools/portal-qa.mjs argv (Tier 5.6 tail): the shared dialect over the tool's long-standing
// space-form flags. Values read both ways (--name value and --name=value); booleans are
// bare flags; tag defaults to 'run' as every call site assumed. (The tool's server half is
// pinned by tests/tools-portal-qa.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/portal-qa.mjs';

test('portal-qa argv: space forms, equals forms, booleans, defaults', () => {
  const spaced = resolveArgs(['--port', '3190', '--frame', '907x510', '--shots', 'out', '--chrome', 'C:\\chrome.exe', '--sdk', 'real', '--portal', 'poki', '--headless', '--timing-info']);
  assert.equal(spaced.port, '3190', 'space-form --port reads');
  assert.equal(spaced.frame, '907x510');
  assert.equal(spaced.shots, 'out');
  assert.equal(spaced.chrome, 'C:\\chrome.exe');
  assert.equal(spaced.sdk, 'real');
  assert.equal(spaced.portal, 'poki', 'space-form --portal poki reads');
  assert.equal(spaced.headless, true, 'bare --headless');
  assert.equal(spaced.timingInfo, true, 'bare --timing-info (the CI leg)');
  const eq = resolveArgs(['--port=3191', '--map=drydock', '--sdk-delay=80', '--accounts', '--returning', '--spawn-shots', '--press-play', '--portal=poki']);
  assert.equal(eq.port, '3191', 'equals form reads too');
  assert.equal(eq.map, 'drydock');
  assert.equal(eq.sdkDelay, '80');
  assert.equal(eq.accounts, true);
  assert.equal(eq.returning, true);
  assert.equal(eq.spawnShots, true);
  assert.equal(eq.pressPlay, true);
  assert.equal(eq.portal, 'poki', 'equals form --portal=poki reads');
  const bare = resolveArgs([]);
  assert.equal(bare.tag, 'run', 'tag defaults to run');
  assert.equal(bare.portal, 'crazygames', 'portal defaults to crazygames');
  assert.equal(bare.loadWait, undefined, 'loadWait keeps the undefined sentinel the patcher checks (critic HIGH: null ran it always)');
  assert.equal(resolveArgs(['--load-wait=250']).loadWait, '250');
  assert.equal(bare.port, null, 'absent values stay null for the const defaults to fill');
  assert.equal(bare.timing, false);
  assert.equal(bare.join, false);
  assert.equal(resolveArgs(['--port', '3190', '--port=3191']).port, '3191', 'equals form wins when both spellings appear');
});

test('portal-qa argv: --portal is validated and case-insensitive', () => {
  assert.equal(resolveArgs(['--portal', 'POKI']).portal, 'poki', 'the leg name is lowered');
  assert.equal(resolveArgs(['--portal=CrazyGames']).portal, 'crazygames', 'both spellings, and the default leg by name');
  assert.throws(() => resolveArgs(['--portal', 'crazygams']), /--portal must be crazygames or poki/, 'a typo is refused, never run as the CrazyGames leg');
  assert.throws(() => resolveArgs(['--portal=poki2']), /--portal must be crazygames or poki/, 'equals form validated too');
});
