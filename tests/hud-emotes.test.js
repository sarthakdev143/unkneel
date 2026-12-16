import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

// The Quick Emote Wheel was built but nothing could open it (critique 10.4): removed, never to return dead.
test('the dead Quick Emote Wheel is gone: no files, CSS rules or HUD registry entry', () => {
  assert.equal(existsSync(new URL('../client/src/ui/hud/emoteWheel.js', import.meta.url)), false, 'emoteWheel.js deleted');
  assert.equal(existsSync(new URL('../client/src/ui/hud/hudEmote.css', import.meta.url)), false, 'hudEmote.css deleted');
  const hud = readFileSync(new URL('../client/src/ui/hud/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(hud, /emoteWheel|createEmoteWheel/, 'no HUD import or widget registration');
  const mobile = readFileSync(new URL('../client/src/ui/shell/mobile.css', import.meta.url), 'utf8');
  assert.doesNotMatch(mobile, /hud-emote/, 'no dead touch-target rule');
});
