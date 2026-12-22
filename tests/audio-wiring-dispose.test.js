// audio wiring dispose (CRITIQUE 24.3 residual): the killcam chunk (killcam.js) is a lazy import
// triggered by MATCH_INCOMING. A wiring.dispose() while that import is in flight must not wire
// killcam subscriptions onto the already-disposed wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus, EV } from '../shared/events.js';
import { createRecipeBank } from '../client/src/audio/synth/recipes.js';
import { createPlayer } from '../client/src/audio/player.js';
import { createWiring } from '../client/src/audio/wiring.js';

function fakeGraph() {
  return {
    ac: { currentTime: 10, sampleRate: 48000, createBuffer: (ch, len, sr) => ({ numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, copyToChannel() {} }) },
    listenerPos: { x: 0, y: 1.6, z: 0 },
    start() { return 0; },
    release() {},
    releaseGroup() {},
    dropPending() {},
    releaseAll() {},
  };
}

function makeWiring() {
  const graph = fakeGraph();
  const bank = createRecipeBank();
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => null, random: () => 0.5, force: true, wallClock: () => 0 });
  const events = createEventBus({ onError: (err) => { throw err; } });
  const errors = [];
  const ctx = {
    events,
    world: null,
    session: { offline: false },
    debug: { reportError: (where, err) => errors.push(`${where}: ${err?.message}`) },
    game: { getLocalView: () => ({ active: true, alive: true, x: 0, y: 1.6, z: 0, health: 100 }), getLocalState: () => ({ reloadPhase: 0, reloadEmpty: false, slot: 0, weapons: ['hammer', 'p9'] }) },
  };
  const vitals = { setMuffle() {}, tinnitus() {}, reset() {} };
  const wiring = createWiring({ ctx, bank, player, vitals, graph, playUi: () => {}, now: () => 100, random: () => 0.5 });
  return { wiring, events, errors };
}

const KILLCAM_EVENTS = [EV.REPLAY_STATE, EV.REPLAY_EVENT];

test('a dispose while the killcam chunk is in flight leaves no killcam subscription', async () => {
  await import('../client/src/audio/killcam.js'); // warm the chunk so the import settles in the next microtask
  const { wiring, events, errors } = makeWiring();
  const before = Object.fromEntries(KILLCAM_EVENTS.map((name) => [name, events.listenerCount(name)]));
  events.emit(EV.MATCH_INCOMING, { match: null });
  wiring.dispose();
  await new Promise((r) => setTimeout(r, 25));
  for (const name of KILLCAM_EVENTS) assert.equal(events.listenerCount(name), before[name], `${name} not subscribed after dispose`);
  assert.deepEqual(errors, []);
});

test('control: the same MATCH_INCOMING without dispose wires the killcam, and dispose drops it again', async () => {
  await import('../client/src/audio/killcam.js');
  const { wiring, events, errors } = makeWiring();
  const before = Object.fromEntries(KILLCAM_EVENTS.map((name) => [name, events.listenerCount(name)]));
  events.emit(EV.MATCH_INCOMING, { match: null });
  for (let i = 0; i < 100 && events.listenerCount(EV.REPLAY_STATE) === before[EV.REPLAY_STATE]; i++) await new Promise((r) => setTimeout(r, 5));
  for (const name of KILLCAM_EVENTS) assert.equal(events.listenerCount(name), before[name] + 1, `${name} subscribed`);
  wiring.dispose();
  for (const name of KILLCAM_EVENTS) assert.equal(events.listenerCount(name), before[name], `${name} dropped on dispose`);
  assert.deepEqual(errors, []);
});
