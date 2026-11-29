// The killcam's clip rules and clock (CONTRACT 7.5 "Killcam"): which stretch a death replays, from whose
// eyes, for every kind of death (gunfire, headshot, frag, knife, RISE's DROPPED / FINISHED two-shot, a
// bleed-out, suicide and falls, a killer who just joined or respawned), the wall clock of the replay
// (slow motion, the freeze, the cut between shots), the phases of a death and the skip rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KILLCAM, chooseClip, buildTimeline, sampleTimeline, killcamPhase, createSkipGate } from '../client/src/game/replayClip.js';
import { RESPAWN_DELAY, RISE } from '../shared/constants.js';

const T = 100_000;
const everywhere = () => (id, t0) => t0;
const death = (over = {}) => ({
  you: 1, killer: 5, cause: 'kr7', time: T, lag: 120, fin: 0, down: null,
  throwBefore: () => -1, availableFrom: everywhere(), ...over,
});
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('a gun kill: one shot from the killer\'s eyes, the 2.3 s before the kill, slowed into it and held on it', () => {
  const { shots, reason } = chooseClip(death());
  assert.equal(reason, 'kill');
  assert.equal(shots.length, 1);
  const s = shots[0];
  assert.equal(s.subject, 5);
  assert.equal(s.from, T - 2300);
  assert.equal(s.to, T);
  assert.equal(s.moment, T);
  assert.equal(s.lag, 120, 'everyone else is drawn as the killer saw them: kill.lag behind');
  assert.equal(s.slow, true);
  assert.equal(s.freeze, true);
  assert.equal(s.label, 'killed');
});

test('a headshot and a knife kill replay like a gun kill', () => {
  for (const cause of ['knife', 'longbow']) {
    const { shots } = chooseClip(death({ cause, lag: 0 }));
    assert.equal(shots.length, 1, cause);
    assert.equal(shots[0].subject, 5);
    assert.equal(shots[0].from, T - 2300);
  }
});

test('no killcam without a hand in it: a fall, the world, your own grenade or your own hand, a killer who left (0)', () => {
  assert.equal(chooseClip(death({ cause: 'fall', killer: 0 })).reason, 'world');
  assert.equal(chooseClip(death({ cause: 'world', killer: 0 })).reason, 'world');
  assert.equal(chooseClip(death({ cause: 'fall', killer: 5 })).reason, 'world', 'a fall off a ledge while being shot is still a fall');
  assert.equal(chooseClip(death({ cause: 'frag', killer: 1 })).reason, 'self');
  assert.equal(chooseClip(death({ killer: 0 })).shots.length, 0);
});

test('a frag kill: the window holds the throw (at 1x when the throw is further back than the usual window), lag 0', () => {
  const near1 = chooseClip(death({ cause: 'frag', lag: 0, throwBefore: (id) => (id === 5 ? T - 1500 : -1) }));
  assert.equal(near1.reason, 'frag');
  assert.equal(near1.shots[0].from, T - 2300, 'a throw inside the usual window: the usual window');
  assert.equal(near1.shots[0].slow, true);
  const far = chooseClip(death({ cause: 'frag', lag: 0, throwBefore: () => T - 2600 }));
  assert.equal(far.shots[0].from, T - 2730, 'the throw and 0.4 s before it, never more than FRAG_MAX');
  assert.equal(far.shots[0].slow, false, 'no slow motion then: the slot is the same');
  const cooked = chooseClip(death({ cause: 'frag', throwBefore: () => T - 3400 }));
  assert.equal(cooked.shots[0].from, T - KILLCAM.FRAG_MAX * 1000, 'a long cook: the blast and the flight, as far back as fits');
  const unseen = chooseClip(death({ cause: 'frag' }));
  assert.equal(unseen.shots[0].from, T - 2300, 'no throw on record: the last 2.3 s');
});

test('RISE, one fight: a down 1.5 s or less before the finish is one shot ending at the kill', () => {
  const { shots, reason } = chooseClip(death({ fin: 1, down: { time: T - 1400, by: 5, lag: 90 } }));
  assert.equal(reason, 'kill');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].from, T - 2300);
  assert.equal(shots[0].label, 'finished');
});

test('RISE two-shot: DROPPED from the dropper\'s eyes (with the down\'s lag), then FINISHED from the finisher\'s', () => {
  const down = { time: T - 2000, by: 7, lag: 80 };
  const { shots, reason } = chooseClip(death({ fin: 1, down }));
  assert.equal(reason, 'two-shot');
  assert.equal(shots.length, 2);
  const [a, b] = shots;
  assert.deepEqual([a.label, a.subject, a.from, a.to, a.moment, a.lag, a.slow, a.freeze], ['dropped', 7, T - 2800, T - 1800, T - 2000, 80, false, false]);
  assert.deepEqual([b.label, b.subject, b.from, b.to, b.moment, b.lag, b.slow, b.freeze], ['finished', 5, T - 1100, T, T, 120, true, true]);
  // The whole of it fits the slot a single kill has: DROPPED 1.0 s, the cut, FINISHED 0.75 + 0.78 + 0.25.
  const single = buildTimeline(chooseClip(death()).shots).duration;
  const two = buildTimeline(shots).duration;
  assert.ok(near(two, 1.0 + KILLCAM.CUT + 0.75 + 0.35 / KILLCAM.SLOW + KILLCAM.FREEZE, 1e-9), `two-shot ${two}`);
  assert.ok(two <= single + 1e-9, `${two} <= ${single}`);
});

test('RISE two-shot: dropped by your own grenade, the finish plays alone and long', () => {
  const { shots } = chooseClip(death({ fin: 1, down: { time: T - 4000, by: 1, lag: 0 } }));
  assert.equal(shots.length, 1);
  assert.equal(shots[0].from, T - 2300);
  assert.equal(shots[0].label, 'finished');
});

test('RISE two-shot: a dropper not on record (left) leaves the finish alone, long', () => {
  const { shots } = chooseClip(death({ fin: 1, down: { time: T - 3000, by: 7, lag: 0 }, availableFrom: (id, t0) => (id === 7 ? -1 : t0) }));
  assert.equal(shots.length, 1);
  assert.equal(shots[0].subject, 5);
  assert.equal(shots[0].from, T - 2300);
});

test('a bleed-out replays the down from the dropper\'s eyes, even 9 s back with 300 ms of lag', () => {
  const gap = RISE.BLEED_OUT * 1000 + 20;
  const { shots, reason } = chooseClip(death({ fin: 2, killer: 7, lag: 300, down: { time: T - gap, by: 7, lag: 300 } }));
  assert.equal(reason, 'bled');
  assert.equal(shots.length, 1);
  const s = shots[0];
  assert.deepEqual([s.subject, s.from, s.to, s.moment, s.lag, s.slow, s.freeze, s.label], [7, T - gap - 2000, T - gap + 400, T - gap, 300, true, false, 'bled']);
  assert.equal(chooseClip(death({ fin: 2, down: null })).reason, 'bleed-unseen');
});

test('the killer respawned (or joined) inside the window: the shot starts at its spawn; too short a shot is none', () => {
  const late = chooseClip(death({ availableFrom: (id, t0) => (id === 5 ? T - 1200 : t0) }));
  assert.equal(late.shots[0].from, T - 1200, 'never a lerp across the teleport');
  const tooLate = chooseClip(death({ availableFrom: (id, t0) => (id === 5 ? T - 300 : t0) }));
  assert.equal(tooLate.shots.length, 0);
  assert.equal(tooLate.reason, 'missing');
  assert.equal(chooseClip(death({ availableFrom: () => -1 })).reason, 'missing', 'a killer never in the ring (just joined): none');
});

test('the clock: 1x, then 0.45x over the last 0.35 s, then a 0.25 s hold on the kill; 2.98 s in all', () => {
  const tl = buildTimeline(chooseClip(death()).shots);
  assert.ok(near(tl.duration, 1.95 + 0.35 / 0.45 + 0.25, 1e-9), `${tl.duration}`);
  const at = { shot: 0, time: 0, held: false, done: false };
  sampleTimeline(tl, 0, at);
  assert.equal(at.time, T - 2300);
  sampleTimeline(tl, 1.0, at);
  assert.ok(near(at.time, T - 1300));
  sampleTimeline(tl, 1.95, at);
  assert.ok(near(at.time, T - 350, 1e-6));
  sampleTimeline(tl, 1.95 + 0.1, at);
  assert.ok(near(at.time, T - 350 + 45, 1e-6), `slowed: ${at.time}`);
  sampleTimeline(tl, tl.duration - 0.1, at);
  assert.equal(at.time, T);
  assert.equal(at.held, true, 'the freeze');
  assert.equal(at.done, false);
  sampleTimeline(tl, tl.duration + 0.01, at);
  assert.equal(at.done, true);
  assert.equal(at.time, T);
});

test('the clock of a two-shot: a held cut onto the second shot\'s first frame, then FINISHED', () => {
  const shots = chooseClip(death({ fin: 1, down: { time: T - 2000, by: 7, lag: 80 } })).shots;
  const tl = buildTimeline(shots);
  const at = { shot: 0, time: 0, held: false, done: false };
  sampleTimeline(tl, 0.5, at);
  assert.equal(at.shot, 0);
  assert.ok(near(at.time, T - 2300));
  sampleTimeline(tl, 1.05, at);
  assert.equal(at.shot, 1, 'in the cut');
  assert.equal(at.held, true);
  assert.equal(at.time, T - 1100);
  sampleTimeline(tl, 1.0 + KILLCAM.CUT + 0.5, at);
  assert.equal(at.shot, 1);
  assert.ok(near(at.time, T - 600, 1e-6));
});

test('a death\'s phases: the death camera, the cut, the replay, then the death camera until the spawn; it never runs past the respawn', () => {
  const d = buildTimeline(chooseClip(death()).shots).duration;
  assert.equal(killcamPhase(0.2, d), 'lead');
  assert.equal(killcamPhase(0.6, d), 'cut');
  assert.equal(killcamPhase(1.0, d), 'play');
  assert.equal(killcamPhase(KILLCAM.LEAD + KILLCAM.CUT + d + 0.01, d), 'done');
  // The respawn comes RESPAWN_DELAY after the kill; the client drains the kill a few tens of ms after it.
  assert.ok(KILLCAM.LEAD + KILLCAM.CUT + d < RESPAWN_DELAY - 0.2, `${KILLCAM.LEAD + KILLCAM.CUT + d} s`);
  const bleed = buildTimeline(chooseClip(death({ fin: 2, killer: 7, down: { time: T - 9000, by: 7, lag: 0 } })).shots).duration;
  assert.ok(KILLCAM.LEAD + KILLCAM.CUT + bleed < RESPAWN_DELAY - 0.2, `bleed ${bleed}`);
  const frag = buildTimeline(chooseClip(death({ cause: 'frag', throwBefore: () => T - 3000 })).shots).duration;
  assert.ok(KILLCAM.LEAD + KILLCAM.CUT + frag < RESPAWN_DELAY - 0.2, `frag ${frag}`);
});

test('skip: the jump key on a fresh press, never in the first 0.3 s, never a key held since the death', () => {
  const gate = createSkipGate();
  assert.equal(gate.update(true, 0.5), false, 'held from before the replay: no press');
  assert.equal(gate.update(true, 1.0), false);
  assert.equal(gate.update(false, 1.1), false);
  assert.equal(gate.update(true, 1.2), true, 'released, then pressed');
  gate.reset();
  assert.equal(gate.update(false, 0.05), false);
  assert.equal(gate.update(true, 0.1), false, 'too early');
  assert.equal(gate.update(true, 0.4), false, 'that early press, still held, is not a new one');
  assert.equal(gate.update(false, 0.45), false);
  assert.equal(gate.update(true, 0.5), true);
});
