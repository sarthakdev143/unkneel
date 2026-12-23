// audio: the announcer's voice (the recorded lines, 2026-12-07): the life-streak ladder speaks
// at 5, 6, 7, 10, 15 and 20 kills of a life, and the match's own moments speak the two lines
// below. Every line is a real recorded voice: the table marks them `synth: false`, so a line
// without its file is silence, never a tone. `TIED` and `LEAD_LOST` keep the alert stings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EV, createEventBus } from '../shared/events.js';
import { ANNOUNCE } from '../shared/constants.js';
import { createRecipeBank } from '../client/src/audio/synth/recipes.js';
import { createPlayer } from '../client/src/audio/player.js';
import { createWiring, VOICE_STREAKS, VOICE_ANNOUNCES, VOICE_NEUTRAL, VOICE_DELAY } from '../client/src/audio/wiring.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { VOICE_RECIPES } from '../tools/sfx/voice.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');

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
  // One clock for all three: the wiring's, the audio context's and the wall clock's.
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
    // The player's cues are played when their moment comes: a line that waits a beat is queued,
    // and a cue late on either clock is dropped rather than replayed.
    flush: (at = VOICE_DELAY) => { now += at; sync(); player.update(); },
    ids: () => graph.started.map(idOf),
    since: (n) => graph.started.slice(n).map(idOf),
    count: () => graph.started.length,
  };
}

test('voice: the life-streak ladder speaks at 5, 6, 7, 10, 15 and 20 kills, and at no other count', () => {
  const w = wire();
  const ladder = [5, 6, 7, 10, 15, 20];
  for (let streak = 1; streak <= 20; streak++) {
    const before = w.count();
    w.tick(0.4);
    w.events.emit(EV.KILL, { killerRelation: 'self', victimRelation: 'enemy', streak });
    w.flush();
    const voices = w.since(before).filter((id) => id && id.startsWith('voice:'));
    if (ladder.includes(streak)) assert.deepEqual(voices, [VOICE_STREAKS[streak]], `streak ${streak}: its own line`);
    else assert.deepEqual(voices, [], `streak ${streak}: the announcer says nothing`);
  }
});

test('voice: a step is spoken once, and the next life speaks it again', () => {
  const w = wire();
  const kill = (streak) => { w.tick(0.4); w.events.emit(EV.KILL, { killerRelation: 'self', victimRelation: 'enemy', streak }); w.flush(); };
  const spoken = () => w.ids().filter((id) => id && id.startsWith('voice:'));
  kill(5);
  assert.deepEqual(spoken(), ['voice:streak5'], 'the fifth kill speaks');
  kill(5);
  assert.equal(spoken().length, 1, 'the same step is not spoken twice');
  w.events.emit(EV.LOCAL_DIED, {});
  kill(5);
  assert.equal(spoken().length, 2, 'the next life speaks its five again');
});

test('voice: the line comes a beat after the kill tone, never on it', () => {
  const w = wire();
  w.events.emit(EV.KILL, { killerRelation: 'self', victimRelation: 'enemy', streak: 5 });
  w.flush();
  const ids = w.ids();
  const tone = w.graph.started[ids.indexOf('hit:kill')];
  const line = w.graph.started[ids.indexOf('voice:streak5')];
  assert.ok(tone && line, 'the kill tone and the line');
  assert.ok(line.when > tone.when, 'the line comes after the tone');
  assert.ok(Math.abs(line.when - tone.when - VOICE_DELAY) < 1e-9, `a beat later (${line.when - tone.when} s)`);
});

test('voice: the match moments speak for our side, and the enemy keeps their sting', () => {
  const w = wire();
  const say = (code, relation) => { const before = w.count(); w.events.emit(EV.ANNOUNCE, { code, relation }); w.flush(); return w.since(before); };
  assert.deepEqual(say(ANNOUNCE.ONE_MINUTE, 'neutral'), ['voice:one_minute'], 'the last minute is named');
  // The neutral codes are the ones that reach the announcer's lookup without a side: the tie is
  // one of them, so a tied line speaks the moment one is recorded. Today both the tie and a
  // round taken miss the lookup (no line recorded yet) and keep their alert stings below.
  assert.ok(VOICE_NEUTRAL.includes(ANNOUNCE.ONE_MINUTE), 'the last minute is a neutral moment');
  assert.ok(VOICE_NEUTRAL.includes(ANNOUNCE.TIED), 'the tie is a neutral moment: its line reaches the lookup');
  assert.deepEqual(say(ANNOUNCE.TIED, 'neutral'), ['sting:announce'], 'the tie keeps the alert sting (its line was cut)');
  assert.deepEqual(say(ANNOUNCE.ROUND_WON, 'friendly'), ['sting:announce_good'], 'a round taken keeps its sting today (no round line yet: the friendly lookup misses and falls back)');
  assert.deepEqual(say(ANNOUNCE.ROUND_WON, 'hostile'), ['sting:announce_bad'], 'a round lost keeps its sting');
  assert.deepEqual(say(ANNOUNCE.ROUND_WON, 'neutral'), ['sting:announce'], 'a drawn round keeps its sting');
  assert.deepEqual(say(ANNOUNCE.NEAR_VICTORY, 'friendly'), ['voice:near_victory'], 'our side is near the win');
  assert.deepEqual(say(ANNOUNCE.LEAD_LOST, 'friendly'), ['sting:announce_bad'], 'our side lost the lead keeps the sting (its line was cut)');
  assert.deepEqual(say(ANNOUNCE.NEAR_VICTORY, 'hostile'), ['sting:announce_bad'], 'the enemy near the win keeps the sting');
  assert.deepEqual(say(ANNOUNCE.LEAD_LOST, 'hostile'), ['sting:announce_good'], 'and the enemy losing the lead is good news');
  assert.deepEqual(say(ANNOUNCE.LEAD_TAKEN, 'friendly'), ['sting:announce_good'], 'our side taking the lead keeps the sting');
  // MATCH_LIVE is design-silent here: APP_STATE 'live' plays sting:match_start once per match (late joiners included).
  assert.deepEqual(say(ANNOUNCE.MATCH_LIVE, 'neutral'), [], 'MATCH_LIVE plays no voice or sting from ANNOUNCE (neutral)');
  assert.deepEqual(say(ANNOUNCE.MATCH_LIVE, 'friendly'), [], 'MATCH_LIVE plays no voice or sting from ANNOUNCE (friendly)');
  assert.deepEqual(say(ANNOUNCE.MATCH_LIVE, 'hostile'), [], 'MATCH_LIVE plays no voice or sting from ANNOUNCE (hostile)');
});

test('voice: a line measured dull or over-bright carries the channel compensation its measurement calls for', () => {
  // The shared channel lifts presence by 3 dB for every line (voice.mjs BAND); loudness is
  // already one level (-16 LUFS) for all eight, so what can still differ is the spectrum: a
  // line whose shipped take sits far under the family's centroid, or loses far more to a
  // 200 Hz high-pass (what a laptop speaker throws away), needs a stronger lift and a higher
  // corner before it is levelled; the over-bright outlier needs a weaker one. The recipe
  // fields are what the next build of that line runs through.
  const SHARED_PRESENCE_DB = 3;
  const ids = [...Object.values(VOICE_STREAKS), ...Object.values(VOICE_ANNOUNCES)];
  const sorted = (pick) => ids.map(pick).sort((a, b) => a - b);
  const hz = sorted((id) => SAMPLE_FILES[id].hz);
  const hp = sorted((id) => SAMPLE_FILES[id].hp200);
  const medHz = (hz[3] + hz[4]) / 2;
  const medHp = (hp[3] + hp[4]) / 2;
  const recipes = new Map(VOICE_RECIPES.map((r) => [r.id, r]));
  for (const id of ids) {
    const r = recipes.get(id);
    const e = SAMPLE_FILES[id];
    assert.ok(r, `${id}: a recipe`);
    assert.ok(r.presenceDb >= 0 && r.presenceDb <= 6, `${id}: presence ${r.presenceDb} dB in bounds`);
    assert.ok(r.hp >= 0 && r.hp <= 260, `${id}: extra high-pass corner ${r.hp} Hz in bounds`);
    if (e.hz < medHz * 0.75 || e.hp200 > medHp + 0.7) {
      assert.ok(r.presenceDb > SHARED_PRESENCE_DB && r.hp > 180,
        `${id}: dull (centroid ${e.hz} Hz, hp200 ${e.hp200} dB) but no extra presence/high-pass in its recipe`);
    }
    if (e.hz > medHz * 1.6) {
      assert.ok(r.presenceDb < SHARED_PRESENCE_DB,
        `${id}: over-bright (centroid ${e.hz} Hz) but takes the full shared presence lift`);
    }
  }
});

test('voice: every line is a recorded file, never a tone', () => {
  for (const id of [...Object.values(VOICE_STREAKS), ...Object.values(VOICE_ANNOUNCES)]) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, `${id} is in the table`);
    assert.equal(e.synth, false, `${id} plays its recording only`);
    for (const f of e.files) {
      assert.ok(existsSync(join(AUDIO, f + '.webm')), `${id}: ${f}.webm ships`);
      assert.ok(existsSync(join(AUDIO, f + '.mp3')), `${id}: ${f}.mp3 ships`);
    }
  }
});
