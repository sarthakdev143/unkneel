// CRITIQUE §1.18: loading tips rotate for every player, on keyboard/mouse, gamepad and touch.
// The loading screen shows one flat TIPS table and never branches on device, so every tip must
// read the same for all three device classes: an action word ("crouch", "lean", "hold to aim"),
// never a keyboard key, mouse control or pad/touch-only control.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TIPS } from '../client/src/ui/shell/copy.js';

const DEVICE_CLASSES = ['kbm', 'gamepad', 'touch'];

/** Words or controls that would only make sense to one device class. */
const DEVICE_ONLY = {
  kbm: /\b(keyboard|mouse|click|scroll|wheel|WASD|Tab|Shift|Ctrl|Alt|Space|Enter|Esc|Q|E|G|C|L)\b/,
  gamepad: /\b(gamepad|pad|stick|trigger|bumper|LB|RB|LT|RT|d-pad)\b/i,
  touch: /\b(swipe|pinch|joystick|touchscreen|touch screen|on-screen)\b/i,
};

test('loading tips: no tip instructs a keyboard-only (or any single-device) control (CRITIQUE §1.18)', () => {
  assert.ok(TIPS.length >= 12, 'the rotating tip set is still whole');
  for (const device of DEVICE_CLASSES) {
    for (const tip of TIPS) {
      assert.doesNotMatch(tip, /\bkeys?\b/i, `${device}: a tip names a key: ${tip}`);
      assert.doesNotMatch(tip, DEVICE_ONLY[device], `${device}: a tip names a ${device}-only control: ${tip}`);
      assert.doesNotMatch(tip, /\b(?:hold|press|tap)\s+[A-Z][A-Za-z]*\b/, `${device}: a tip tells the player to press a key: ${tip}`);
    }
  }
  // The regressions §1.18 quoted: "Hold Q or E to lean", "tap G to ready", "L changes your loadout".
  const loadout = TIPS.find((t) => /loadout/i.test(t));
  assert.equal(loadout, 'Change loadout while dead, before the match, or just after you spawn.');
  assert.ok(TIPS.includes('Lean out from cover without stepping into the open.'), 'lean is an action, not a key');
  const frag = TIPS.find((t) => /^Frag:/.test(t));
  assert.match(frag, /^Frag: tap to ready, hold to aim, release to throw\. Crouch cooks\./, 'the frag gesture is named by its action');
});
