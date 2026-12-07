// audio: the six medals that have their own sound (the board's, 2026-12-07): HEADSHOT, LONGSHOT,
// REVENGE, FIRST BLOOD, UNKNEELED and SHUTDOWN each play their own recorded sound (three takes
// each, the bank choosing the one) in the medal's own place of the stamp's shared ping; every
// other medal keeps the ping, and a rare one keeps the heavy sting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createRecipeBank } from '../client/src/audio/synth/recipes.js';
import { createPlayer } from '../client/src/audio/player.js';
import { createWiring, MEDAL_SOUNDS } from '../client/src/audio/wiring.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { SOUND_INDEX } from '../client/src/audio/soundIndex.js';

/** A graph that records what it is asked to start instead of making sound. */
function fakeGraph() {
  const g = {
    ac: { currentTime: 10, sampleRate: 48000, createBuffer: (ch, len, sr) => ({ numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, copyToChannel() {} }) },
    listenerPos: { x: 0, y: 1.6, z: 0 },
    started: [],
    released: [],
    start(buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall, low = null) {
      g.started.push({ buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall, low });
      return g.started.length - 1;
    },
    release() {},
    releaseGroup() {},
    dropPending() {},
    releaseAll() {},
  };
  return g;
}

const steady = () => 0.5;

/** The wiring against the real event bus, with the sound bank and the player. */
function wire() {
  const graph = fakeGraph();
  const bank = createRecipeBank();
  const clock = { wall: 0 };
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => null, random: steady, force: true, wallClock: () => clock.wall });
  const events = createEventBus({ onError: (err) => { throw err; } });
  const local = { reloadPhase: 0, reloadEmpty: false, slot: 0, weapons: ['hammer', 'p9'] };
  const ctx = { events, world: null, game: { getLocalView: () => ({ active: true, alive: true, x: 0, y: 1.6, z: 0, health: 100 }), getLocalState: () => local } };
  const vitals = { setMuffle: () => {}, tinnitus: () => {}, reset() {} };
  let now = 100;
  const sync = () => { graph.ac.currentTime = 10 + (now - 100); clock.wall = now - 100; };
  sync();
  const wiring = createWiring({ ctx, bank, player, vitals, graph, playUi: () => {}, now: () => now, random: steady });
  const idOf = (s) => bank.records.find((rec) => rec.buffers.includes(s.buffer))?.id;
  return {
    graph,
    bank,
    events,
    tick: (s) => { now += s; sync(); },
    // A medal's own sound waits a quarter of a second after its kill: the cue is queued, and the
    // player is stepped on the same clock.
    flush: (at = 0.3) => { now += at; sync(); player.update(); },
    ids: () => graph.started.map(idOf),
    since: (n) => graph.started.slice(n).map(idOf),
    count: () => graph.started.length,
  };
}

test('medals: the six have their own sound in the catalogue, three recorded takes each', () => {
  const ids = new Set(buildCatalogue().map((e) => e.id));
  const index = new Map(SOUND_INDEX.map((e) => [e.id, e]));
  assert.equal(Object.keys(MEDAL_SOUNDS).length, 6, 'six medals');
  for (const [medal, sound] of Object.entries(MEDAL_SOUNDS)) {
    assert.ok(ids.has(sound), `${medal}: ${sound} is a catalogue id`);
    const entry = index.get(sound);
    assert.ok(entry, `${medal}: ${sound} is in the sound index`);
    assert.equal(entry.variants, 3, `${medal}: three takes`);
    assert.equal(entry.cat, 'alert', `${medal}: on the interface's own category`);
  }
});

test('medals: each of the six plays its own sound, and no other medal does', () => {
  const w = wire();
  for (const [medal, sound] of Object.entries(MEDAL_SOUNDS)) {
    const before = w.count();
    w.tick(0.5);
    w.events.emit(EV.MEDAL, { id: medal });
    w.flush();
    const played = w.since(before).filter(Boolean);
    assert.deepEqual(played, [sound], `${medal}: its own sound, not the stamp's ping`);
  }
});

test('medals: a medal without its own sound keeps the stamp\'s ping, and a rare one the heavy sting', () => {
  const w = wire();
  const say = (id) => { const before = w.count(); w.tick(0.5); w.events.emit(EV.MEDAL, { id }); w.flush(); return w.since(before).filter(Boolean); };
  assert.deepEqual(say('point_blank'), ['sting:medal'], 'an ordinary medal keeps the ping');
  assert.deepEqual(say('quad_kill'), ['sting:medal_big'], 'a rare medal keeps the heavy sting');
});

test('medals: the sound comes at least a quarter of a second after the kill', () => {
  const w = wire();
  w.events.emit(EV.MEDAL, { id: 'headshot' });
  w.flush();
  const sound = w.graph.started[w.ids().indexOf('medal:headshot')];
  assert.ok(sound, 'the medal sounded');
  assert.ok(sound.when >= 10 + 0.25 - 1e-9, `a quarter of a second later (${sound.when - 10} s)`);
});
