// UX journey, stream A, from the shell's side (docs/UX-JOURNEY.md B1 hook, A3): a screen change
// clears the toasts of the screen before it, except the ones raised in the same turn (a kick
// notice and the state change it causes arrive together), and a held Esc does not close the
// pause menu its first press opened. CONTRACT 9.12.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNoticeGate } from '../client/src/ui/shell/notices.js';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The body of the first block that starts with `head` (brace matched). */
function block(text, head) {
  const at = text.indexOf(head);
  assert.ok(at >= 0, `missing: ${head}`);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error(`unclosed block: ${head}`);
}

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

test('the shell clears toasts on a real screen change, and every notice goes through the gate', () => {
  const src = source('client/src/ui/shell/index.js');
  const show = block(src, 'function showScreen(name) {');
  const call = show.indexOf('notices.screenChanged();');
  assert.ok(call > 0, 'showScreen tells the gate');
  assert.ok(call > show.indexOf('if (next === screen) return;'), 'only when the screen really changed');
  assert.equal(/\btoasts\.push\(/.test(src), false, 'no toast skips the gate');
});

test('A3: a held Esc does not close the pause menu its first press opened', () => {
  const keys = source('client/src/ui/shell/keys.js');
  assert.match(keys, /opts\.onEscape\(e\)/, 'the key handler passes the event');
  const src = source('client/src/ui/shell/index.js');
  // The rule over an open panel lives in escapePanel (v4: the Profile test drives it too).
  const escape = block(src, 'export function escapePanel(panel, e, close) {');
  const repeat = escape.indexOf('if (e && e.repeat) return true;');
  assert.ok(repeat > 0, 'auto-repeat is consumed');
  assert.ok(repeat < escape.indexOf('close();'), 'before anything closes');
  assert.ok(repeat > escape.indexOf('panel?.onEscape?.()'), 'after a panel that takes Esc itself (a key being bound)');
  const onEscape = block(src, 'function onEscape(e) {');
  assert.match(onEscape, /return escapePanel\(panels\[top\(\)\], e, \(\) => \{[\s\S]*closePanel\(true\);/, 'the shell\'s Esc goes through it and closes the panel');
});
