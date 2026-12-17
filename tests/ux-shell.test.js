// UX journey, stream A, from the shell's side (docs/UX-JOURNEY.md B1 hook, A3): a screen change
// clears the toasts of the screen before it, except the ones raised in the same turn (a kick
// notice and the state change it causes arrive together), and a held Esc does not close the
// pause menu its first press opened. CONTRACT 9.12. The shell-level drive (a real shell changing
// screen and a held Esc over a panel) is tests/uishell-wiring.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNoticeGate } from '../client/src/ui/shell/notices.js';

function fakeToasts() {
  const shown = [];
  return {
    shown,
    push(text, kind, ms) {
      shown.push({ text, kind, ms });
    },
    clear() {
      shown.length = 0;
    },
  };
}

test('B1 hook: a screen change clears the toasts already up', async () => {
  const toasts = fakeToasts();
  const gate = createNoticeGate(toasts);
  gate.push('Invite link copied.', 'info', 4000);
  await Promise.resolve();
  gate.screenChanged();
  assert.deepEqual(toasts.shown, [], 'the lobby notice does not follow the player into the match');
});

test('B1 hook: a notice raised in the same turn as the screen change stays (the kick and its state change)', async () => {
  const toasts = fakeToasts();
  const gate = createNoticeGate(toasts);
  gate.push('Old news', 'info', 4000);
  await Promise.resolve();
  gate.push('You were removed from the room.', 'warn', 4000);
  gate.screenChanged();
  assert.deepEqual(toasts.shown.map((t) => t.text), ['You were removed from the room.']);
  // A second change in the same turn keeps it again; the next turn's change clears it.
  gate.screenChanged();
  assert.deepEqual(toasts.shown.map((t) => t.text), ['You were removed from the room.']);
  await Promise.resolve();
  gate.screenChanged();
  assert.deepEqual(toasts.shown, []);
});

test('B1 hook: toasts without clear() (before stream B lands) are left alone', () => {
  const shown = [];
  const gate = createNoticeGate({ push: (text) => shown.push(text) });
  gate.push('Hello', 'info', 4000);
  gate.screenChanged();
  assert.deepEqual(shown, ['Hello'], 'no clear, no re-push');
});
