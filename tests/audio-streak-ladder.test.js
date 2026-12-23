// audio: the life-streak ladder's own sound (the board's five steps, 2026-12-07). Every kill of
// a life from the 2nd on carries the step's own recorded sound: the ladder is heard before it is
// read. The steps rise in weight and in level (the board's mass family); the 6th kill replays
// step 5 a semitone higher as a quiet bed under its announcer line, so the beat still rises into
// the voice; every kill from the 7th on carries the 7th step's sound. Where the announcer's line
// speaks at a step, the line is the loudest thing at that kill: the ladder's other sounds drop under it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createRecipeBank } from '../client/src/audio/synth/recipes.js';
import { createPlayer } from '../client/src/audio/player.js';
import { createWiring, STREAK_SOUNDS, STREAK_STEP_LEVEL, LADDER_BED, STREAK_SIX_BUMP_SEMITONES, STREAK_SIX_LEVEL } from '../client/src/audio/wiring.js';
import { CATEGORY } from '../client/src/audio/mix.js';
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
    // the clock moves in small steps, so a queued cue (a medal, a quarter of a second out) is
    // never stale when the player looks at it
    tick: (s) => {
      for (let t = 0; t < s; t += 0.05) { now += Math.min(0.05, s - t); sync(); player.update(); }
    },
    // A kill of the local player: the fatal hit that ends it, and the cue queue stepped with it.
    kill: (streak) => {
      now += 0.5;
      sync();
      events.emit(EV.HIT_DEALT, { fatal: true, headshot: false, damage: 100 });
      if (streak !== undefined) events.emit(EV.KILL, { streak, killerRelation: 'self', victimRelation: 'enemy' });
      now += 0.4;
      sync();
      player.update();
    },
    ids: () => graph.started.map(idOf),
    started: () => graph.started,
  };
}

test("the ladder's five steps are catalogue ids, three takes each, on the interface's category", () => {
  const ids = new Set(buildCatalogue().map((e) => e.id));
  const index = new Map(SOUND_INDEX.map((e) => [e.id, e]));
  assert.deepEqual(Object.keys(STREAK_SOUNDS), ['2', '3', '4', '5', '7'], 'the board cut five steps');
  for (const [step, sound] of Object.entries(STREAK_SOUNDS)) {
    assert.ok(ids.has(sound), `${sound} is a catalogue id`);
    const entry = index.get(sound);
    assert.ok(entry, `${sound} is in the sound index`);
    assert.equal(entry.variants, 3, `${sound}: three takes, so a run never repeats itself`);
    assert.equal(entry.cat, 'alert', `${sound}: information, not music`);
  }
});

test("the ladder: the second kill of a life carries its step's sound, and the first carries none", () => {
  const w = wire();
  w.kill();
  assert.deepEqual(w.ids().filter(Boolean), ['hit:kill'], 'the first kill is the tone alone');
  const before = w.ids().length;
  w.kill();
  const played = w.started().slice(before).map((s) => w.ids()[w.started().indexOf(s)]);
  assert.ok(played.includes('hit:kill'), 'the tone');
  assert.ok(played.includes('streak:2'), `the ladder's second step (${played.join(', ')})`);
});

test("the ladder: the 6th kill replays step 5 a semitone higher as a bed, and every kill from the 7th on carries the 7th", () => {
  const w = wire();
  for (let i = 0; i < 5; i++) w.kill(); // five kills: steps 2, 3, 4, 5
  const before = w.ids().length;
  w.kill(); // the 6th
  const sixthStarted = w.started().slice(before);
  const sixth = sixthStarted.map((s) => w.ids()[w.started().indexOf(s)]);
  assert.ok(sixth.includes('hit:kill'), 'the tone');
  assert.ok(sixth.includes('streak:5'), `step 5 replayed (${sixth.join(', ')})`);
  assert.ok(sixth.includes('voice:streak6'), `under the announcer line (${sixth.join(', ')})`);
  const step = sixthStarted[sixth.indexOf('streak:5')];
  assert.ok(Math.abs(step.rate - Math.pow(2, STREAK_SIX_BUMP_SEMITONES / 12)) < 1e-9, 'a semitone higher');
  assert.ok(Math.abs(step.gain - Math.min(LADDER_BED, STREAK_SIX_LEVEL) * CATEGORY.alert.gain) < 1e-6, 'a bed under the line');
  const before7 = w.ids().length;
  w.kill(); // the 7th
  const seventh = w.started().slice(before7).map((s) => w.ids()[w.started().indexOf(s)]);
  assert.ok(seventh.includes('streak:7'), `the 7th step (${seventh.join(', ')})`);
  const before8 = w.ids().length;
  w.kill(); // the 8th
  const eighth = w.started().slice(before8).map((s) => w.ids()[w.started().indexOf(s)]);
  assert.ok(eighth.includes('streak:7'), `and every kill after it (${eighth.join(', ')})`);
});

test('the ladder: where the announcer speaks, its line is the loudest thing and the step is a bed', () => {
  const w = wire();
  for (let i = 0; i < 4; i++) w.kill(); // four kills: steps 2, 3, 4
  const before = w.ids().length;
  w.kill(); // the 5th: the announcer speaks here
  const started = w.started().slice(before);
  const ids = started.map((s) => w.ids()[w.started().indexOf(s)]);
  assert.ok(ids.includes('voice:streak5'), `the line (${ids.join(', ')})`);
  const line = started[ids.indexOf('voice:streak5')];
  const step = started[ids.indexOf('streak:5')];
  assert.ok(step, 'the step sounds too');
  // the graph hears the bed and the interface's own gain on top of it (mix.js CATEGORY)
  assert.ok(Math.abs(step.gain - LADDER_BED * CATEGORY.alert.gain) < 1e-6, 'the step is a bed under the line');
  assert.ok(line.gain > step.gain, 'the line is the loudest thing there');
});

test('the ladder: a medal at the same kill is a bed too', () => {
  const w = wire();
  // the medal is queued a quarter of a second after the kill, so the first one is the queue's own
  w.events.emit(EV.MEDAL, { id: 'headshot', streak: 5 });
  w.tick(1);
  w.graph.started.length = 0;
  w.events.emit(EV.MEDAL, { id: 'headshot', streak: 5 });
  w.tick(1);
  const bed = w.graph.started.find((s) => w.ids()[w.started().indexOf(s)] === 'medal:headshot');
  assert.ok(bed, 'the medal sounded');
  assert.ok(Math.abs(bed.gain - LADDER_BED * CATEGORY.alert.gain) < 1e-6, 'a bed where the line speaks');
  w.graph.started.length = 0;
  w.events.emit(EV.MEDAL, { id: 'headshot', streak: 2 });
  w.tick(1);
  const alone = w.graph.started.find((s) => w.ids()[w.started().indexOf(s)] === 'medal:headshot');
  assert.ok(alone, 'the medal sounded');
  assert.ok(Math.abs(alone.gain - CATEGORY.alert.gain) < 1e-6, 'and its own level where no line speaks');
});
