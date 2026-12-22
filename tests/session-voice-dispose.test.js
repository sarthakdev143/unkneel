// session voice dispose (CRITIQUE 24.3 residual): Team voice is a lazy import started by the
// voice setting inside wire(). A session.dispose() while that chunk is in flight must not create
// the voice chat (nor set its open mic / roster) afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus, EV } from '../shared/events.js';
import { createSession } from '../client/src/game/session.js';

function makeSession(voiceOn) {
  const events = createEventBus({ onError: (err) => { throw err; } });
  const errors = [];
  const ctx = {
    events,
    settings: { get: (key) => (key === 'voice' ? voiceOn : false), set() {} },
    app: { isInMatch: () => false },
    debug: { reportError: (where, err) => errors.push(`${where}: ${err?.message}`) },
  };
  const g = {
    ctx,
    events,
    offline: false,
    you: 1,
    room: { code: 'TEST', settings: { isPublic: false }, players: [{ id: 1, team: 1, isBot: false }, { id: 2, team: 1, isBot: false }] },
    spawnSwap: { reset() {} },
    local: { reset() {}, dropBacklog() {}, hasEntity: () => false },
    remotes: { reset() {} },
    grenades: { reset() {} },
  };
  const session = createSession(g);
  const seen = [];
  events.on(EV.VOICE_STATE, (s) => seen.push(s));
  return { session, events, errors, seen };
}

test('a dispose while the voice chunk is in flight creates no voice chat and emits no state', async () => {
  await import('../client/src/voice/voiceChat.js'); // warm the chunk so the import settles in the next microtask
  const { session, events, errors, seen } = makeSession(true);
  session.wire();
  session.dispose();
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(seen, [], 'no voice state from a late-created voice chat');
  assert.equal(events.listenerCount(EV.SETTINGS_CHANGED), 0, 'session subscriptions dropped');
  assert.deepEqual(errors, []);
});

test('control: without dispose the same setting wires voice and rosters the room', async () => {
  await import('../client/src/voice/voiceChat.js');
  const { session, seen } = makeSession(true);
  session.wire();
  for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(seen.length >= 1, 'the voice chat was created and reported its state');
  assert.equal(seen[0].scope, 'team');
  assert.deepEqual(Object.keys(seen[0].names), [], 'no peer speaking yet');
  assert.ok(seen[0].enabled === false, 'the node control has no microphone');
  session.dispose();
});
