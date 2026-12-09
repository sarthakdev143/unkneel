// The reactive in-match music (CONTRACT 9.11 "Reactive music"): calm, lift (a streak of 3+ or the bounty) and final
// (the last minute, or a side within 5 of the limit), bar-aligned crossfades with a BPM and 1.5 s without, the duck
// under gunfire and the kill and medal sounds, and the manifest: an empty one plays nothing and loads no engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  intensityFor, createIntensity, switchPlan, createDuck, trackFor, crossfadeCurves, cleanBpm,
  LIFT_STREAK, FINAL_MS, FINAL_KILLS, LIFT_HOLD_MS, DEFAULT_FADE_S, DUCKS, BAR_LEAD_S,
} from '../client/src/audio/musicIntensity.js';
import { parseManifest, parseTempo, createMusicFiles, MUSIC_SLOTS, REACTIVE_SLOTS } from '../client/src/audio/musicFiles.js';
import { createReactiveMusic } from '../client/src/audio/reactiveMusic.js';
import { createScene } from '../client/src/audio/scene.js';
import { EV } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';

const live = (extra = {}) => ({ phase: 'live', mode: 'tdm', timeLimitMs: 600000, timeLeftMs: 300000, scoreLimit: 50, teamScores: [10, 12], streak: 0, wanted: false, ...extra });

test('intensity: calm in normal play and the pre-round, lift on a streak of 3+ or the bounty, nothing outside a match', () => {
  assert.equal(LIFT_STREAK, 3);
  assert.equal(intensityFor(live()), 'calm');
  assert.equal(intensityFor(live({ streak: 2 })), 'calm');
  assert.equal(intensityFor(live({ streak: 3 })), 'lift');
  assert.equal(intensityFor(live({ wanted: true })), 'lift');
  assert.equal(intensityFor({ ...live(), phase: 'preround', streak: 0 }), 'calm');
  assert.equal(intensityFor({ ...live(), phase: 'other' }), null);
});

test('intensity: final in the last minute or a side within 5 kills of the limit, only while live; over lift', () => {
  assert.equal(FINAL_MS, 60000);
  assert.equal(FINAL_KILLS, 5);
  assert.equal(intensityFor(live({ timeLeftMs: 60000 })), 'final');
  assert.equal(intensityFor(live({ timeLeftMs: 60001 })), 'calm');
  assert.equal(intensityFor(live({ teamScores: [45, 30] })), 'final', 'either team: 45 of 50');
  assert.equal(intensityFor(live({ teamScores: [30, 45] })), 'final');
  assert.equal(intensityFor(live({ teamScores: [44, 30] })), 'calm');
  assert.equal(intensityFor(live({ timeLeftMs: 30000, streak: 5, wanted: true })), 'final', 'final over lift');
  assert.equal(intensityFor({ ...live({ timeLeftMs: 3000 }), phase: 'preround' }), 'calm', 'the pre-round countdown is no last minute');
  assert.equal(intensityFor(live({ timeLimitMs: 0, timeLeftMs: 0 })), 'calm', 'no time limit: no last minute');
  // FFA: the leader's kills (scoreAlpha) against the limit.
  assert.equal(intensityFor(live({ mode: 'ffa', scoreLimit: 25, teamScores: [20, 0] })), 'final');
  assert.equal(intensityFor(live({ mode: 'ffa', scoreLimit: 25, teamScores: [19, 0] })), 'calm', 'six kills from the limit is not the last minute');
  // The modes that do not count kills: the rounds won (Demolition) and the points held (Stronghold) are
  // not a number of kills, so the score's closeness is not their rule - the clock's is.
  assert.equal(intensityFor(live({ mode: 'bomb', scoreLimit: 3, teamScores: [2, 0] })), 'calm', 'Demolition counts the rounds won');
  assert.equal(intensityFor(live({ mode: 'sitehold', scoreLimit: 100, teamScores: [95, 0] })), 'calm', 'Stronghold counts the points held');
});

test('the state machine: final stays to the end of the match; lift waits LIFT_HOLD_MS before going back to calm', () => {
  const m = createIntensity();
  assert.equal(m.update(0, live()), 'calm');
  assert.equal(m.changed, true);
  assert.equal(m.update(10, live()), 'calm');
  assert.equal(m.changed, false);
  assert.equal(m.update(20, live({ streak: 3 })), 'lift');
  // The streak ends (a death): lift holds, then calm.
  assert.equal(m.update(1000, live({ streak: 0 })), 'lift');
  assert.equal(m.update(20 + LIFT_HOLD_MS - 1, live()), 'lift');
  assert.equal(m.update(20 + LIFT_HOLD_MS, live()), 'calm');
  // Final, then the scores no longer say so (they cannot fall, but the clock may be paused): it stays.
  assert.equal(m.update(9000, live({ timeLeftMs: 50000 })), 'final');
  assert.equal(m.update(9100, live()), 'final');
  assert.equal(m.update(9200, { ...live(), phase: 'other' }), null, 'the match is over');
  assert.equal(m.update(9300, live()), 'calm', 'a new match starts calm');
});

test('a switch with a BPM waits for the playing track\'s next bar line and lasts one bar; same-tempo stems pick up at the same bar', () => {
  // 120 BPM in 4: a bar is 2 s.
  assert.deepEqual(switchPlan(0.5, 120, 4, 120), { delay: 1.5, fade: 2, offset: 2, aligned: true });
  assert.deepEqual(switchPlan(0.5, 120, 4, 90), { delay: 1.5, fade: 2, offset: 0, aligned: true }, 'another tempo starts at its top');
  const close = switchPlan(2 - BAR_LEAD_S / 2, 120, 4, 120);
  assert.ok(Math.abs(close.delay - (2 + BAR_LEAD_S / 2)) < 1e-9, 'a bar line too close: the next one');
  assert.ok(Math.abs(close.offset - 4) < 1e-9);
  // 3/4 at 90: a bar is 2 s too.
  assert.ok(Math.abs(switchPlan(0, 90, 3).delay - 2) < 1e-9);
  // No BPM (or nothing playing): 1.5 s from now.
  assert.deepEqual(switchPlan(12.3, 0), { delay: 0, fade: DEFAULT_FADE_S, offset: 0, aligned: false });
  assert.deepEqual(switchPlan(-1, 120), { delay: 0, fade: 1.5, offset: 0, aligned: false });
  assert.equal(DEFAULT_FADE_S, 1.5);
  assert.equal(cleanBpm(300), 0);
  assert.equal(cleanBpm('96'), 96);
  const [up, down] = crossfadeCurves(5);
  assert.equal(up[0], 0);
  assert.equal(down[4] < 1e-9, true);
  for (let i = 0; i < 5; i++) assert.ok(Math.abs(up[i] * up[i] + down[i] * down[i] - 1) < 1e-6, 'equal power');
});

test('the duck: a shot, a kill, a medal each dip the music and let it back; the lowest wins', () => {
  const d = createDuck();
  assert.equal(d.level(0), 1);
  d.hit('fire', 10);
  assert.equal(d.level(10.1), DUCKS.fire.level);
  assert.ok(d.level(10 + DUCKS.fire.hold + DUCKS.fire.release / 2) > DUCKS.fire.level);
  assert.equal(d.level(10 + DUCKS.fire.hold + DUCKS.fire.release + 0.01), 1);
  d.hit('fire', 20);
  d.hit('kill', 20);
  assert.equal(d.level(20.1), DUCKS.kill.level, 'the kill is deeper');
  d.hit('medal', 30);
  assert.equal(d.level(30.2), DUCKS.medal.level);
  assert.ok(DUCKS.kill.level < DUCKS.fire.level);
});

test('each state plays its own track, else the one under it; calm has none under it', () => {
  const calm = { url: 'c' };
  const lift = { url: 'l' };
  assert.equal(trackFor({ calm, lift }, 'final'), lift);
  assert.equal(trackFor({ calm }, 'final'), calm);
  assert.equal(trackFor({ calm }, 'lift'), calm);
  assert.equal(trackFor({ lift }, 'calm'), null);
  assert.equal(trackFor({}, 'lift'), null);
  assert.equal(trackFor({ calm }, null), null);
});

test('the manifest: the reactive slots and their tempo; an empty manifest lists none (and nothing plays)', async () => {
  assert.deepEqual(REACTIVE_SLOTS, ['calm', 'lift', 'final']);
  for (const s of REACTIVE_SLOTS) assert.ok(MUSIC_SLOTS.includes(s));
  assert.deepEqual(parseManifest({ calm: 'calm.ogg', lift: 'lift.mp3', final: 'x.exe', v: { calm: 'ab12' } }), { calm: 'calm.ogg?v=ab12', lift: 'lift.mp3' });
  assert.deepEqual(parseTempo({ tempo: { calm: 96, lift: { bpm: 104, beats: 3 }, final: { bpm: 999 } } }), { calm: { bpm: 96, beats: 4 }, lift: { bpm: 104, beats: 3 } });
  assert.deepEqual(parseTempo({}), {});
  const ac = { currentTime: 0, createMediaElementSource() {}, createGain: () => ({ gain: { value: 0 }, connect() {} }) };
  const files = createMusicFiles({ ac, bus: {}, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  files.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(files.known(), true);
  assert.equal(files.reactive(), false, 'an empty manifest: no reactive music');
  assert.deepEqual(files.reactiveTracks(), {});
  const full = createMusicFiles({ ac, bus: {}, fetchImpl: async () => ({ ok: true, json: async () => ({ calm: 'calm.ogg', tempo: { calm: 96 } }) }) });
  full.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(full.reactive(), true);
  assert.deepEqual(full.reactiveTracks(), { calm: { url: 'music/calm.ogg', bpm: 96, beats: 4 } });
  // A missing manifest (404, a network error) is no music either: silent.
  const gone = createMusicFiles({ ac, bus: {}, fetchImpl: async () => { throw new Error('offline'); } });
  gone.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(gone.reactive(), false);
});

test('the scene hands the match to the reactive engine only when the manifest lists a reactive slot', () => {
  const calls = [];
  const graph = { ac: {}, listenerPos: { x: 0, y: 0, z: 0 }, setLoop() {} };
  const bank = { get: () => null };
  const files = (reactive) => ({ known: () => true, onKnown() {}, has: () => false, reactive: () => reactive, play() {}, stop() {} });
  for (const reactive of [false, true]) {
    calls.length = 0;
    const scene = createScene({ graph, bank, player: {}, isRunning: () => true, getWorld: () => null, music: files(reactive), reactive: (on) => calls.push(on), random: () => 0.5 });
    scene.setInMatch(true);
    scene.update(0.3);
    assert.equal(calls.at(-1), reactive, `reactive slots listed: ${reactive}`);
    scene.setInMatch(false);
    scene.setMenu(true);
    scene.update(0.3);
    assert.equal(calls.at(-1), false, 'out of the match it is off');
  }
});

// ---- the engine, on a fake context ---------------------------------------------------------------

function fakeAudio() {
  const made = [];
  const param = () => ({ value: 0, events: [], setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; }, setTargetAtTime(v, t, tc) { this.events.push(['target', v, t, tc]); }, cancelScheduledValues() {}, setValueCurveAtTime(c, t, d) { this.events.push(['curve', c[c.length - 1], t, d]); this.value = c[c.length - 1]; } });
  const node = () => ({ gain: param(), connect() {}, disconnect() {} });
  const ac = { currentTime: 0, createGain: node, createMediaElementSource: () => node() };
  const createElement = () => {
    const el = { src: '', loop: false, currentTime: 0, duration: 120, readyState: 1, paused: true, listeners: {}, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, load() {}, removeAttribute() {}, addEventListener(n, fn) { this.listeners[n] = fn; } };
    made.push(el);
    return el;
  };
  return { ac, made, createElement };
}

function fakeCtx(state) {
  const handlers = {};
  return {
    handlers,
    events: { on(name, fn) { (handlers[name] ||= []).push(fn); return () => {}; }, emit(name, p) { for (const fn of handlers[name] || []) fn(p); } },
    game: {
      getPhase: () => state.phase, getMatch: () => ({ mode: 'tdm', timeLimitMs: 600000, scoreLimit: 50 }), getLocalId: () => 1,
      getScore: () => ({ streak: state.streak }), getPhaseTimeLeft: () => state.left, getTeamScores: () => state.scores, getMostWanted: () => state.wanted,
      getLocalView: () => ({ active: true, x: 0, z: 0 }),
    },
  };
}

test('the engine: an empty track list plays nothing, fails silent, and makes no element', () => {
  const { ac, made, createElement } = fakeAudio();
  const ctx = fakeCtx({ phase: PHASE.LIVE, streak: 5, left: 300000, scores: [0, 0], wanted: 0 });
  const r = createReactiveMusic({ ac, bus: {}, ctx, tracks: {}, createElement });
  r.setActive(true);
  r.update();
  r.update();
  assert.equal(made.length, 0);
  assert.equal(r.state().state, null);
});

test('the engine plays the state\'s track, crosses to lift on a streak, and ducks under the local player\'s shot', () => {
  const { ac, made, createElement } = fakeAudio();
  const st = { phase: PHASE.LIVE, streak: 0, left: 300000, scores: [0, 0], wanted: 0 };
  const ctx = fakeCtx(st);
  const r = createReactiveMusic({ ac, bus: {}, ctx, tracks: { calm: { url: 'music/calm.ogg', bpm: 0, beats: 4 }, lift: { url: 'music/lift.ogg', bpm: 0, beats: 4 } }, createElement });
  r.update();
  assert.equal(made.length, 0, 'inactive: nothing');
  r.setActive(true);
  r.update();
  assert.equal(made.length, 1);
  assert.equal(made[0].src, 'music/calm.ogg');
  assert.equal(made[0].paused, false);
  assert.equal(r.state().state, 'calm');
  st.streak = 3;
  r.update();
  assert.equal(made.length, 2, 'no BPM: the crossfade starts now');
  assert.equal(made[1].src, 'music/lift.ogg');
  assert.equal(r.state().state, 'lift');
  ac.currentTime = 1;
  ctx.events.emit(EV.LOCAL_FIRE, {});
  r.update();
  assert.ok(r.state().duck < 1, 'ducked under the shot');
  r.setActive(false);
  assert.equal(r.state().state, null);
});

test('the engine with a BPM: the switch waits for the bar line', async () => {
  const { ac, made, createElement } = fakeAudio();
  const st = { phase: PHASE.LIVE, streak: 0, left: 300000, scores: [0, 0], wanted: 0 };
  const ctx = fakeCtx(st);
  // 240 BPM in 4: a bar is 1 s; the calm track is 0.9 s in, so the bar line is 0.1 s away (under the lead: the next, 1.1 s).
  const r = createReactiveMusic({ ac, bus: {}, ctx, tracks: { calm: { url: 'c', bpm: 240, beats: 4 }, lift: { url: 'l', bpm: 240, beats: 4 } }, createElement });
  r.setActive(true);
  r.update();
  made[0].currentTime = 0.5;
  st.wanted = 1;
  r.update();
  assert.equal(made.length, 1, 'waits for the bar line, half a bar away');
  await new Promise((res) => setTimeout(res, 650));
  assert.equal(made.length, 2, 'then crosses');
  assert.equal(made[1].src, 'l');
  r.dispose();
});

test('the dev hook plays any file as a slot\'s track and holds its state; a bad slot is refused', async () => {
  const { ac, made, createElement } = fakeAudio();
  const ctx = fakeCtx({ phase: -1, streak: 0, left: 0, scores: [0, 0], wanted: 0 });
  const r = createReactiveMusic({ ac, bus: {}, ctx, tracks: {}, createElement });
  const st = await r.tryTrack('lift', 'blob:local-take', 96);
  assert.deepEqual([st.active, st.forced], [true, 'lift']);
  r.update();
  assert.equal(made.at(-1).src, 'blob:local-take', 'outside a match too');
  assert.equal(r.state().state, 'lift');
  await assert.rejects(r.tryTrack('boss', 'x.ogg'));
  r.force(null);
  r.dispose();
});
