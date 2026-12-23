// audio: the Web Audio graph and the engine's run state, against a context
// that records what it is asked to do (client/src/audio/dev/fakeContext.mjs):
// voice stealing fades instead of cutting, a strip is freed when its sound
// can no longer be heard, bus volumes reach sounding strips, and muting
// leaves nothing behind to play when sound comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { createGraph } from '../client/src/audio/graph.js';
import { createBank } from '../client/src/audio/bank.js';
import { createAudio, RECORDED_OR_SILENT, UI_IDS } from '../client/src/audio/index.js';
import { recipes } from '../client/src/audio/synth/recipes.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { CATEGORY, ONE_SHOT_VOICES, HRTF_VOICES, MASK_RATIO, HEARD_FLOOR, HEAVY_BODY_HZ, HEAVY_BODY_Q, heardSeconds } from '../client/src/audio/mix.js';

function rig() {
  const ac = new FakeAudioContext();
  const graph = createGraph(ac, { reverb: false });
  const buffer = (seconds) => ac.createBuffer(1, Math.round(seconds * 48000), 48000);
  return { ac, graph, buffer };
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('graph: strips are built once and never rewired', () => {
  const { ac, graph, buffer } = rig();
  assert.equal(graph.voices.length, ONE_SHOT_VOICES);
  const nodes = ac.nodes.length;
  const wiring = () => ac.nodes.filter((n) => n.kind !== 'source').map((n) => n.outputs.length).join(',');
  const before = wiring();
  // flat on ui, then spatial on weapons, then flat on music, all on whichever strips are picked
  graph.start(buffer(0.1), 'ui', 0, 0.5, 1, 22000, 0, 5, false, 0, 0, 0, 0);
  graph.start(buffer(0.1), 'weapons', 0, 0.5, 1, 4000, 0.3, 9, true, 3, 1, -2, 0);
  ac.currentTime = 1;
  graph.start(buffer(0.1), 'music', 1, 0.5, 1, 22000, 0, 9, false, 0, 0, 0, 0);
  graph.start(buffer(0.1), 'foley', 1, 0.5, 1, 22000, 0, 4, true, 0, 0, -1, 0);
  assert.equal(wiring(), before, 'no node was connected or disconnected by playing');
  assert.equal(ac.nodes.length, nodes + 4, 'a play creates its source node and nothing else');
  assert.ok(graph.voices.slice(0, HRTF_VOICES).every((v) => v.hrtf) && !graph.voices[HRTF_VOICES].hrtf);
});

test('graph: a voice sink is a panned stream into the master chain, with its analyser tapped', () => {
  const { ac, graph } = rig();
  const stream = { id: 'remote-voice' };
  const sink = graph.createVoiceSink(stream);
  assert.ok(sink, 'a sink for the stream');
  const source = ac.nodes.find((n) => n.kind === 'media-source');
  assert.ok(source, 'the stream source node exists');
  assert.equal(source.stream, stream);
  assert.ok(source.outputs.includes(sink.analyser), 'the analyser taps the source for speaking detection');
  const panner = source.outputs.find((n) => n.kind === 'panner');
  assert.ok(panner, 'the audible path is panned');
  assert.equal(panner.panningModel, 'equalpower');
  assert.equal(panner.distanceModel, 'inverse');
  assert.equal(panner.rolloffFactor, 1);
  assert.equal(panner.refDistance, 2);
  // The audible path reaches the destination through the graph master (so game mute/volume govern it).
  const reaches = (from, target) => {
    const seen = new Set();
    const stack = [from];
    while (stack.length) {
      const n = stack.pop();
      if (n === target) return true;
      if (!n || seen.has(n)) continue;
      seen.add(n);
      stack.push(...(n.outputs || []));
    }
    return false;
  };
  assert.ok(reaches(panner, graph.master), 'the panner feeds the master chain');
  assert.ok(reaches(graph.master, ac.destination), 'and the master reaches the destination');
  ac.currentTime = 1;
  sink.setPosition(3, 1.5, -2);
  assert.ok(Math.abs(panner.positionX.valueAt(3) - 3) < 1e-6, `x ${panner.positionX.valueAt(3)}`);
  assert.ok(Math.abs(panner.positionY.valueAt(3) - 1.5) < 1e-6, `y ${panner.positionY.valueAt(3)}`);
  assert.ok(Math.abs(panner.positionZ.valueAt(3) + 2) < 1e-6, `z ${panner.positionZ.valueAt(3)}`);
  sink.disconnect();
  assert.ok(source.disconnects > 0 && panner.disconnects > 0, 'disconnect unhooks the sink');
});

test('graph: a loop strip keeps the world own speed, even when its sound is swapped (the slow-motion beat, 7.5)', () => {
  const { ac, graph, buffer } = rig();
  const rec = { loop: [0, 1], cat: { gain: 1 } };
  const other = { loop: [0, 1], cat: { gain: 1 } };
  graph.setLoop('bed', rec, buffer(2), 0.5, 0.1);
  const strip = ac.nodes.find((n) => n.kind === 'source' && n.loop);
  assert.ok(strip, 'the bed is looping');
  const target = (param, v) => param.calls.some((c) => c[0] === 'setTargetAtTime' && Math.abs(c[1] - v) < 1e-9);
  graph.setLoopRate('bed', 0.32);
  assert.ok(target(strip.playbackRate, 0.32), 'the strip runs slow with the picture');
  // a strip whose sound changes mid-beat keeps the rate (the emitters swap every few seconds)
  graph.setLoop('bed', other, buffer(2), 0.5, 0.1);
  const next = ac.nodes.filter((n) => n.kind === 'source' && n.loop).pop();
  assert.notEqual(next, strip, 'the old source is gone');
  assert.equal(next.playbackRate.value, 0.32, 'and the new one runs slow too');
  graph.setWorldRate(1);
  assert.ok(target(next.playbackRate, 1), 'the world runs on again');
});

test('graph: an emitter loop restarts after a few loops at a new place inside, so one take never cycles identically (CRITIQUE 14.9)', () => {
  const { ac, graph, buffer } = rig();
  const rec = { loop: [0, 2], cat: { gain: 1 } };
  const buf = buffer(4);
  const loopSources = (slot) => ac.nodes.filter((n) => n.kind === 'source' && n.loop && n.outputs[0] === graph.loops[slot].vol);
  graph.setLoop('emit0', rec, buf, 0.5, 0.1);
  graph.setLoop('bed', rec, buf, 0.5, 0.1);
  assert.equal(loopSources('emit0').length, 1, 'the emitter is looping');
  const first = loopSources('emit0')[0];
  // Re-asserting the same loop a moment later only moves its gain: no restart yet.
  ac.currentTime = 1;
  graph.setLoop('emit0', rec, buf, 0.6, 0.1);
  assert.equal(loopSources('emit0').length, 1, 'a few seconds in, the same source still plays');
  // After a few loop lengths the emitter fades and restarts at a new place inside the loop.
  ac.currentTime = 10;
  graph.setLoop('emit0', rec, buf, 0.6, 0.1);
  assert.equal(loopSources('emit0').length, 2, 'the emitter restarted');
  assert.ok(first.stoppedAt !== null, 'the old source was faded and stopped, not cut');
  const again = loopSources('emit0')[1];
  assert.ok(again.offset > 0.05 && again.offset < 2, `restarted inside the loop, not at its top (offset ${again.offset})`);
  assert.notEqual(again.offset, first.offset, 'a different place than the first visit');
  // A bed is not an emitter: it keeps cycling its one take (the gust curve modulates it instead).
  ac.currentTime = 60;
  graph.setLoop('bed', rec, buf, 0.5, 0.1);
  assert.equal(loopSources('bed').length, 1, 'the bed never restarts');
});

test('graph: a multi-take loop starts each variant buffer on its own loop pair, and an emitter restart advances the take (DS295)', () => {
  const { ac, graph, buffer } = rig();
  const bank = createBank();
  const rec = bank.get('emit:ac');
  const bufs = [buffer(1.5), buffer(2.5), buffer(3.5)];
  const pairs = [[0.1, 1.0], [0.2, 2.0], [0.3, 3.0]];
  assert.ok(bank.install('emit:ac', bufs, { loops: pairs }), 'the takes install');
  const onStrip = () => ac.nodes.filter((n) => n.kind === 'source' && n.loop && n.outputs[0] === graph.loops.emit0.vol);
  // The buffer actually started decides the pair: variant 1 loops on pair 1, offset inside it.
  graph.setLoop('emit0', rec, bufs[1], 0.5, 0.1);
  let src = onStrip().at(-1);
  assert.equal(src.buffer, bufs[1], 'variant 1 is sounding');
  assert.deepEqual([src.loopStart, src.loopEnd], pairs[1], 'variant 1 loops on its own pair');
  assert.ok(src.offset >= pairs[1][0] && src.offset < pairs[1][1], `offset ${src.offset} inside variant 1's pair`);
  // Inside the visit, re-asserting the loop only moves its gain.
  ac.currentTime = 1;
  graph.setLoop('emit0', rec, bufs[1], 0.6, 0.1);
  assert.equal(onStrip().length, 1, 'no restart yet');
  // Past the visit the scene re-asserts the first ready buffer (variant 0, as always): the strip
  // advances to the next take and starts inside THAT take's pair (the DS242 restart, per variant).
  ac.currentTime = 100;
  graph.setLoop('emit0', rec, bufs[0], 0.6, 0.1);
  assert.equal(onStrip().length, 2, 'the emitter restarted');
  src = onStrip().at(-1);
  assert.equal(src.buffer, bufs[2], 'the restart advances to the next take');
  assert.deepEqual([src.loopStart, src.loopEnd], pairs[2], 'variant 2 loops on its own pair');
  assert.ok(src.offset >= pairs[2][0] && src.offset < pairs[2][1], `offset ${src.offset} inside variant 2's pair`);
  // And wraps back to the first take on the next restart.
  ac.currentTime = 200;
  graph.setLoop('emit0', rec, bufs[0], 0.6, 0.1);
  src = onStrip().at(-1);
  assert.equal(src.buffer, bufs[0], 'the takes cycle');
  assert.deepEqual([src.loopStart, src.loopEnd], pairs[0], 'variant 0 loops on its own pair');
  assert.ok(src.offset >= pairs[0][0] && src.offset < pairs[0][1], `offset ${src.offset} inside variant 0's pair`);
});

test('graph: gun feel Heavy\'s low end is one peaking biquad on the shot and its thump on the same strip, made per shot, no strip rewired', () => {
  const { ac, graph, buffer } = rig();
  const wiring = () => ac.nodes.filter((n) => n.kind !== 'source' && !n.made).map((n) => n.outputs.length).join(',');
  for (const n of ac.nodes) n.made = false;
  const before = wiring();
  const nodes = ac.nodes.length;
  const sub = buffer(0.08);
  const idx = graph.start(buffer(0.3), 'weapons', 0.01, 0.5, 1.02, 22000, 0.4, 9, false, 0, 0, 0, 0, null, { sub, body: 7 });
  const made = ac.nodes.slice(nodes);
  assert.deepEqual(made.map((n) => n.kind).sort(), ['biquad', 'source', 'source'], 'the shot, its thump and one biquad: no oscillator, no gain node');
  for (const n of made) n.made = true;
  assert.equal(wiring(), before, 'the strip itself is not rewired');
  const v = graph.voices[idx];
  const [shot, thump] = made.filter((n) => n.kind === 'source').sort((a, b) => (a.buffer === sub ? 1 : b.buffer === sub ? -1 : 0));
  const eq = made.find((n) => n.kind === 'biquad');
  assert.equal(thump.buffer, sub);
  assert.deepEqual([eq.type, eq.frequency.value, eq.Q.value, eq.gain.value], ['peaking', HEAVY_BODY_HZ, HEAVY_BODY_Q, 7], 'the body boost');
  assert.deepEqual(shot.outputs, [eq], 'the shot goes through the boost');
  assert.deepEqual(eq.outputs, [v.vol], 'into its strip');
  assert.deepEqual(thump.outputs, [v.vol], 'the thump beside it on the same strip');
  assert.equal(thump.startedAt, shot.startedAt, 'at the same instant');
  assert.equal(thump.playbackRate.value, shot.playbackRate.value, 'and the same rate');
  assert.ok(HEAVY_BODY_HZ >= 120 && HEAVY_BODY_HZ <= 250, 'a boost in the 120-250 Hz band');
  // Stolen while it sounds: the thump stops with the shot.
  const long = buffer(2);
  for (let i = 0; i < ONE_SHOT_VOICES; i++) graph.start(long, 'ui', 0.01, 0.9, 1, 22000, 0, 10, false, 0, 0, 0, 0);
  assert.notEqual(shot.stoppedAt, null, 'the shot was stolen');
  assert.equal(thump.stoppedAt, shot.stoppedAt, 'its thump goes with it');
  // Current: a play still creates its source and nothing else.
  const fresh = rig();
  const n2 = fresh.ac.nodes.length;
  fresh.graph.start(fresh.buffer(0.3), 'weapons', 1, 0.5, 1, 22000, 0.4, 9, false, 0, 0, 0, 0, null, null);
  assert.deepEqual(fresh.ac.nodes.slice(n2).map((n) => n.kind), ['source']);
});

test('graph: the Heavy thump stops with its shot whenever the voice goes: released, cut below hearing, freed, stolen, disposed', () => {
  /** A Heavy shot of `seconds` with a long thump (2 s, so it would outlive the shot), on a fresh rig. */
  const heavy = (seconds, fall = null) => {
    const r = rig();
    const n = r.ac.nodes.length;
    const idx = r.graph.start(r.buffer(seconds), 'weapons', 0, 0.5, 1, 22000, 0.4, 9, false, 0, 0, 0, 0, fall, { sub: r.buffer(2), body: 6 });
    const [shot, thump] = r.ac.nodes.slice(n).filter((x) => x.kind === 'source');
    assert.equal(thump.buffer.duration, 2);
    return { ...r, idx, shot, thump };
  };
  // Released (a fade): stopped at the same instant as the shot.
  const a = heavy(1);
  a.graph.release(a.idx, 0.2, 0.05);
  assert.ok(a.shot.stoppedAt !== null && a.thump.stoppedAt === a.shot.stoppedAt, `release: ${a.thump.stoppedAt} vs ${a.shot.stoppedAt}`);
  // Below hearing early (the fall table): the strip is freed at the cut, the thump goes with it.
  const fall = Float32Array.from([0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.31, 0.325]);
  const b = heavy(2, fall);
  assert.ok(b.shot.stoppedAt !== null && b.shot.stoppedAt < 1, 'the shot is cut early');
  assert.equal(b.thump.stoppedAt, b.shot.stoppedAt, 'the early cut stops the thump too');
  // Freed when its time is up: a thump still running then is stopped.
  const c = heavy(0.1);
  c.ac.currentTime = 0.5;
  c.graph.refreshLevels(0.5);
  assert.equal(c.graph.voices[c.idx].active, false);
  assert.equal(c.thump.stoppedAt, 0.5, 'freed: the thump stops');
  assert.equal(c.graph.voices[c.idx].sub, null);
  // Stolen: stopped with the shot (and only once: the newcomer's start does not push it later).
  const d = heavy(1);
  const long = d.buffer(2);
  for (let i = 0; i < ONE_SHOT_VOICES; i++) d.graph.start(long, 'ui', 0, 0.9, 1, 22000, 0, 10, false, 0, 0, 0, 0);
  assert.ok(d.shot.stoppedAt !== null && d.thump.stoppedAt === d.shot.stoppedAt, 'stolen');
  // Disposed.
  const e = heavy(1);
  e.graph.dispose();
  assert.equal(e.thump.stoppedAt, 0, 'dispose');
});

test('graph: a sound is routed by scheduled gains: panned or flat, world / pre / direct, at the bus volume', () => {
  const { graph, buffer } = rig();
  graph.prime(1, { weapons: 0.9, foley: 0.9, impacts: 0.9, ambience: 0.5, music: 0.49, ui: 0.64, body: 0.9 }, 0);
  const at = (i, t) => {
    const v = graph.voices[i];
    return { flat: v.flat.gain.valueAt(t), pan: v.pan.gain.valueAt(t), world: v.to.world.gain.valueAt(t), pre: v.to.pre.gain.valueAt(t), direct: v.to.direct.gain.valueAt(t) };
  };
  const ui = graph.start(buffer(0.1), 'ui', 0, 1, 1, 22000, 0, 5, false, 0, 0, 0, 0);
  assert.deepEqual(at(ui, 0.01), { flat: 1, pan: 0, world: 0, pre: 0, direct: 0.64 });
  const shot = graph.start(buffer(0.1), 'weapons', 0, 1, 1, 22000, 0.5, 9, true, 4, 1, -3, 0);
  assert.deepEqual(at(shot, 0.01), { flat: 0, pan: 1, world: 0.9, pre: 0, direct: 0 });
  const p = graph.voices[shot].panner;
  assert.deepEqual([p.positionX.valueAt(0.01), p.positionY.valueAt(0.01), p.positionZ.valueAt(0.01)], [4, 1, -3]);
  assert.equal(graph.voices[shot].send.gain.valueAt(0.01), 0.5);
  const sting = graph.start(buffer(0.1), 'music', 0, 1, 1, 22000, 0, 9, false, 0, 0, 0, 0);
  assert.deepEqual(at(sting, 0.01), { flat: 1, pan: 0, world: 0, pre: 0.49, direct: 0 });
  const heart = graph.start(buffer(0.1), 'body', 0, 1, 1, 22000, 0, 9, false, 0, 0, 0, 0);
  assert.deepEqual(at(heart, 0.01), { flat: 1, pan: 0, world: 0, pre: 0.9, direct: 0 });
  // a volume slider moves while they sound: the strips follow, each on its own path
  graph.setBus('ui', 0.25);
  graph.setBus('weapons', 0.36);
  assert.ok(near(graph.voices[ui].to.direct.gain.valueAt(1), 0.25, 1e-6));
  assert.ok(near(graph.voices[shot].to.world.gain.valueAt(1), 0.36, 1e-6));
  assert.equal(graph.voices[shot].to.direct.gain.valueAt(1), 0, 'and only on that path');
});

test('graph: a stolen voice fades on its untouched strip; the newcomer takes the strip after the fade', () => {
  const { ac, graph, buffer } = rig();
  const long = buffer(2);
  for (let i = 0; i < ONE_SHOT_VOICES; i++) {
    assert.equal(graph.start(long, 'ui', 0, 0.02 + i * 0.001, 1, 22000, 0, 5, false, 0, 0, 0, 0), ONE_SHOT_VOICES - 1 - i, 'flat sounds fill from the far end');
  }
  assert.equal(graph.activeCount(), ONE_SHOT_VOICES);
  ac.currentTime = 0.5;
  // the 25th sound is everything the old one was not: spatial, another bus, filtered, with a reverb send
  const idx = graph.start(buffer(0.3), 'weapons', 0.5, 0.4, 1, 900, 0.6, 9, true, 3, 1.5, -2, 0);
  const v = graph.voices[idx];
  assert.equal(idx, ONE_SHOT_VOICES - 1, 'the quietest voice is the one taken');
  const victim = ac.sources[0];
  const fresh = ac.sources.at(-1);
  // the old sound: still connected, fading, stopped a few milliseconds later
  assert.equal(victim.disconnects, 0, 'the dying source is not cut off its strip');
  assert.equal(victim.outputs[0], v.vol);
  assert.ok(victim.stoppedAt > 0.5 + 0.004 && victim.stoppedAt < 0.5 + 0.012, `stopped after the fade (${victim.stoppedAt})`);
  const g = v.vol.gain;
  assert.ok(near(g.valueAt(0.5), 0.02, 1e-6), 'the fade starts from the level it had');
  assert.ok(g.valueAt(0.502) < 0.02 * 0.4 && g.valueAt(0.502) > 0, 'two milliseconds in it is fading, not gone');
  assert.ok(g.valueAt(victim.stoppedAt) < 0.02 * 0.03, 'more than 30 dB down when the source stops');
  // the new sound: after the fade, and nothing about the strip changes before that instant
  assert.ok(fresh.startedAt >= victim.stoppedAt && fresh.startedAt < 0.5 + 0.012, `starts once the old one has stopped (${fresh.startedAt})`);
  assert.equal(v.startTime, fresh.startedAt);
  const justBefore = fresh.startedAt - 1e-4;
  assert.equal(v.lp.frequency.valueAt(justBefore), 22000, 'the fading sound keeps its filter');
  assert.equal(v.send.gain.valueAt(justBefore), 0, 'its reverb send');
  assert.equal(v.pan.gain.valueAt(justBefore), 0, 'its place');
  assert.equal(v.flat.gain.valueAt(justBefore), 1);
  assert.equal(v.to.direct.gain.valueAt(justBefore), 1, 'and its bus');
  assert.equal(v.to.world.gain.valueAt(justBefore), 0);
  assert.equal(v.lp.frequency.valueAt(fresh.startedAt), 900);
  assert.equal(v.send.gain.valueAt(fresh.startedAt), 0.6);
  assert.equal(v.pan.gain.valueAt(fresh.startedAt), 1);
  assert.equal(v.flat.gain.valueAt(fresh.startedAt), 0);
  assert.equal(v.to.direct.gain.valueAt(fresh.startedAt), 0);
  assert.equal(v.to.world.gain.valueAt(fresh.startedAt), 1);
  assert.equal(v.panner.positionX.valueAt(fresh.startedAt), 3);
  assert.equal(g.valueAt(fresh.startedAt), 0.4);
  // no parameter of the strip was written directly (a direct write lands under the fading sound)
  for (const p of [v.lp.frequency, v.send.gain, v.pan.gain, v.flat.gain, v.to.world.gain, v.to.direct.gain]) {
    assert.ok(p.calls.filter((c) => c[0] === 'setValueAtTime').at(-1)[2] === fresh.startedAt, 'scheduled for the start, not for now');
  }
  // a finished source unhooks itself
  assert.equal(typeof victim.onended, 'function');
  victim.onended();
  assert.equal(victim.disconnects, 1);
  // a sound that is less important than everything playing is dropped, not stolen for
  assert.equal(graph.start(buffer(0.1), 'impacts', 0.5, 0.001, 1, 22000, 0, 1, true, 0, 0, -5, 0), -1);
});

test('graph: footsteps, enemy shots, hit markers, reloads and grenades are never dropped while casings or impacts sound', () => {
  const { ac, graph, buffer } = rig();
  const C = CATEGORY;
  // every strip busy: loud casings and impacts, and quiet footsteps far away
  for (let i = 0; i < ONE_SHOT_VOICES; i++) {
    const kind = i % 3;
    const prio = kind === 0 ? C.shell.prio : kind === 1 ? C.impact.prio : C.step.prio;
    assert.ok(graph.start(buffer(5), 'foley', 0, kind === 2 ? 0.02 : 0.5, 1, 22000, 0, prio, true, 0, 0, -5, 0) >= 0);
  }
  ac.currentTime = 0.01;
  const wanted = [['a footstep', C.step, true], ['an enemy shot', C.shot, true], ['a hit marker', C.feedback, false], ['a reload', C.mech, true], ['a grenade', C.bounce, true], ['another footstep', C.step, true]];
  for (const [name, cat, spatial] of wanted) {
    const before = graph.voices.map((v) => v.prio);
    const idx = graph.start(buffer(0.3), cat.bus, ac.currentTime, 0.01, 1, 22000, 0, cat.prio, spatial, 1, 0, -2, 0);
    assert.ok(idx >= 0, `${name} gets a strip`);
    assert.ok(before[idx] === C.shell.prio || before[idx] === C.impact.prio, `${name} took a casing's or an impact's strip (priority ${before[idx]})`);
  }
});

test('graph: a far enemy shot (its distant report) is never dropped for the impacts around it', () => {
  const { ac, graph, buffer } = rig();
  const C = CATEGORY;
  assert.ok(C.distant.prio > C.impact.prio && C.distant.prio > C.shell.prio, 'enemy fire outranks impacts and casings');
  for (let i = 0; i < ONE_SHOT_VOICES; i++) assert.ok(graph.start(buffer(5), 'impacts', 0, 0.5, 1, 22000, 0, C.impact.prio, true, 0, 0, -5, 0) >= 0);
  ac.currentTime = 0.01;
  const before = graph.voices.map((v) => v.prio);
  const idx = graph.start(buffer(0.5), C.distant.bus, ac.currentTime, 0.05, 1, 3000, 0, C.distant.prio, true, 80, 0, 0, 0);
  assert.ok(idx >= 0, 'a quiet report still gets a strip');
  assert.equal(before[idx], C.impact.prio, 'an impact gave it up');
});

test('graph: a strip is freed when its sound can no longer be heard', () => {
  // fall table: below 0, -6, ... -54 dB of full scale after these seconds
  const fall = Float32Array.from([0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.31, 0.325]);
  assert.equal(heardSeconds(null, 1, 0), 0, 'no table: the whole buffer');
  assert.equal(heardSeconds(fall, 2, 0), 0, 'louder than the table reaches: the whole buffer');
  assert.ok(near(heardSeconds(fall, 1, 0), fall[9] + 0.01), 'a loud sound in silence is heard until it is 54 dB down');
  assert.ok(near(heardSeconds(fall, HEARD_FLOOR * 3.9, 0), fall[2] + 0.01), 'a quiet one until it has fallen 12 dB');
  assert.ok(heardSeconds(fall, 0.05, 1) < heardSeconds(fall, 0.05, 0), 'a loud voice masks it sooner');
  assert.ok(near(heardSeconds(fall, MASK_RATIO * 1.9, 1), fall[1] + 0.01), 'under a voice at full level: until it has fallen 6 dB');
  assert.equal(heardSeconds(fall, HEARD_FLOOR / 2, 0), 0.02, 'below hearing from the start: a token');
  // masking lasts only as long as the masking voice: what would be heard again after it is left alone
  assert.ok(near(heardSeconds(fall, 0.05, 1, 0.3), heardSeconds(fall, 0.05, 1)), 'the mask outlasts the sound: cut');
  assert.equal(heardSeconds(fall, 0.05, 1, 0.01), heardSeconds(fall, 0.05, 0), 'the mask is over before the sound is masked: not cut');
  const long = Float32Array.from([0, 0.1, 0.3, 0.9, 1.6, 2.2, 2.8, 3.4, 4, 4.4]);
  assert.equal(heardSeconds(long, 0.1, 1, 0.5), heardSeconds(long, 0.1, 0), 'a long sound that re-emerges after the blast keeps its whole length');

  const { ac, graph, buffer } = rig();
  const buf = buffer(0.33);
  // in silence, at full level: plays out
  const a = graph.start(buf, 'impacts', 0, 0.5, 1, 22000, 0, 3, true, 0, 0, -3, 0, fall);
  assert.ok(near(graph.voices[a].endTime, 0.33 + 0.005, 1e-6));
  assert.equal(ac.sources.at(-1).stoppedAt, null);
  // far away under that voice: heard for a few tens of milliseconds, then faded and freed
  const b = graph.start(buf, 'impacts', 0, 0.02, 1, 22000, 0, 3, true, 0, 0, -30, 0, fall);
  const v = graph.voices[b];
  assert.ok(v.endTime < 0.12, `strip free after ${v.endTime.toFixed(3)} s instead of 0.33`);
  const src = ac.sources.at(-1);
  assert.ok(src.stoppedAt > 0 && src.stoppedAt <= v.endTime);
  assert.ok(v.vol.gain.valueAt(src.stoppedAt) < 0.02 * 0.03, 'faded out, not cut');
  ac.currentTime = v.endTime + 0.001;
  assert.equal(graph.activeCount(), 1, 'and it no longer counts as a voice');
});

test('graph: releasing fades, releaseAll silences every one-shot', () => {
  const { ac, graph, buffer } = rig();
  for (let i = 0; i < 5; i++) graph.start(buffer(3), 'foley', 0, 0.3, 1, 22000, 0, 4, false, 0, 0, 0, i < 2 ? 7 : 0);
  ac.currentTime = 1;
  graph.releaseGroup(7, 1, 0.06);
  ac.currentTime = 1.2;
  assert.equal(graph.activeCount(), 3);
  graph.releaseAll(0.05);
  for (const s of ac.sources) assert.ok(s.stoppedAt !== null && s.stoppedAt < 1.4);
  ac.currentTime = 1.4;
  assert.equal(graph.activeCount(), 0);
});

test('graph: dropping a group\'s pending voices stops what has not started, and leaves what sounds', () => {
  const { ac, graph, buffer } = rig();
  ac.currentTime = 1;
  const ringing = graph.start(buffer(0.6), 'foley', 1, 0.5, 1, 22000, 0, 4, false, 0, 0, 0, 7);
  const due = graph.start(buffer(0.3), 'foley', 1.04, 0.5, 1, 22000, 0.4, 4, false, 0, 0, 0, 7);
  const other = graph.start(buffer(0.3), 'foley', 1.04, 0.5, 1, 22000, 0, 4, false, 0, 0, 0, 9);
  const [sRinging, sDue, sOther] = ac.sources.slice(-3);
  const ringingStop = sRinging.stoppedAt;
  const otherStop = sOther.stoppedAt;
  ac.currentTime = 1.01;
  graph.dropPending(7, 1.01);
  assert.ok(sDue.stoppedAt !== null && sDue.stoppedAt < sDue.startedAt, `the pending voice stops before it starts: never heard (${sDue.stoppedAt} vs ${sDue.startedAt})`);
  assert.equal(sRinging.stoppedAt, ringingStop, 'the sounding one rings on');
  assert.equal(sOther.stoppedAt, otherStop, 'another group is untouched');
  assert.equal(graph.voices[ringing].active, true);
  assert.equal(graph.voices[due].active, false, 'its strip is free');
  assert.equal(graph.voices[other].active, true);
  // The shot that cut the reload takes that strip at once: none of the dropped sound's settings,
  // still scheduled for its old start, may land on it.
  const shot = graph.start(buffer(0.2), 'ui', 1.01, 0.3, 1, 900, 0, 4, false, 0, 0, 0, 0);
  assert.equal(shot, due, 'the freed strip is the one taken');
  const v = graph.voices[shot];
  const params = { vol: v.vol.gain, lp: v.lp.frequency, send: v.send.gain, flat: v.flat.gain, pan: v.pan.gain, world: v.to.world.gain, pre: v.to.pre.gain, direct: v.to.direct.gain };
  for (const [name, p] of Object.entries(params)) {
    assert.ok(near(p.valueAt(1.045), p.valueAt(1.015), 1e-9), `${name}: ${p.valueAt(1.015)} at the shot, ${p.valueAt(1.045)} past the dropped sound's start`);
  }
  assert.equal(v.lp.frequency.valueAt(1.045), 900);
  assert.equal(v.send.gain.valueAt(1.045), 0);
  assert.equal(v.vol.gain.valueAt(1.045), 0.3);
});

/** A minimal ctx around the real engine, on the fake context. */
function engine(store = {}) {
  const events = createEventBus({ onError: (err) => { throw err; } });
  const commands = {};
  const errors = [];
  const settings = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.7, volUi: 0.8, muted: false, ...store };
  const ctx = {
    events,
    settings: { get: (k) => settings[k] },
    debug: { registerCommand: (name, fn) => (commands[name] = fn), reportError: (who, err) => errors.push(err) },
    app: { getState: () => 'live', getLoadedMapId: () => null },
    engine: null, game: null, world: null, mapDef: null,
  };
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  // The window the game installs its own listeners on (the audio module asks the browser to resume
  // on a gesture), so a test can press one.
  const winListeners = new Map();
  const win = {
    AudioContext: FakeAudioContext,
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = winListeners.get(type) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
  };
  globalThis.window = win;
  const audio = createAudio({ recipes: recipes() });
  audio.init(ctx);
  const ac = FakeAudioContext.last;
  const restore = () => {
    audio.dispose();
    if (had) globalThis.window = before;
    else delete globalThis.window;
  };
  const set = (key, value) => {
    settings[key] = value;
    events.emit(EV.SETTINGS_CHANGED, { key, value });
  };
  return {
    audio, ac, events, commands, errors, settings, set, restore,
    stats: () => commands['audio.stats'](),
    /** A press, the way a player's mouse or key arrives: every listener the game put on the window. */
    press: (type = 'pointerdown') => { for (const fn of (winListeners.get(type) || []).slice()) fn({ type, preventDefault() {}, stopPropagation() {} }); },
  };
}

// The owner (2026-11-30): silence beats synth. A UI sound with no recorded file never plays its recipe.
test('engine: recorded or silent: xp, unlock and complete never render through synth; every synth-only UI id is in the set', () => {
  for (const id of UI_IDS) {
    if (!SAMPLE_FILES[`ui:${id}`]) assert.ok(RECORDED_OR_SILENT.has(`ui:${id}`), `ui:${id} has no recorded file: recorded or silent`);
  }
  assert.deepEqual([...RECORDED_OR_SILENT].sort(), ['ui:complete', 'ui:unlock', 'ui:xp']);
  const e = engine();
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    // In Node every sound is its recipe: the three stay silent, a recorded id's recipe still plays here.
    for (const id of ['xp', 'unlock', 'complete']) {
      e.audio.playUi(id);
      e.events.emit(EV.UI_SOUND, { id });
    }
    assert.equal(e.ac.sources.length, 0, 'not one synthesised voice');
    e.audio.playUi('levelup');
    assert.equal(e.ac.sources.length, 1);
    assert.deepEqual(e.errors, []);
  } finally {
    e.restore();
  }
});


test('engine: a gesture asks the browser again when it held the context back (the sound cannot stay silent)', () => {
  const e = engine();
  try {
    // The browser's autoplay rule can park a resume it is not allowed to grant yet: the context
    // stays suspended, the game is silent, and nothing in the game asks again on its own. The
    // next gesture must ask (the live check, 2026-12-07: the context was still suspended after
    // the click that started the match).
    let asks = 0;
    e.ac.resume = () => { asks++; return Promise.resolve(); };
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.equal(asks, 1, 'the first gesture asks');
    assert.equal(e.ac.state, 'suspended', 'the browser held the context back');
    e.press('pointerdown');
    assert.equal(asks, 2, 'the next press asks again');
    e.press('keydown');
    assert.equal(asks, 3, 'a key asks as well');
    // A context that is already running is not asked about again.
    e.ac.resume = () => { asks++; e.ac.state = 'running'; return Promise.resolve(); };
    e.press('pointerdown');
    assert.equal(asks, 4);
    e.press('pointerdown');
    assert.equal(asks, 4, 'a running context is left alone');
  } finally {
    e.restore();
  }
});
test('engine: a refused resume clears the unlock latch, and the next gesture wins it back', async () => {
  const e = engine();
  try {
    e.ac.resume = () => Promise.reject(new Error('autoplay policy'));
    e.events.emit(EV.FIRST_GESTURE, {});
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(e.audio.isUnlocked(), false, 'a refusal does not leave unlocked latched');
    let asks = 0;
    e.ac.resume = () => { asks++; e.ac.state = 'running'; return Promise.resolve(); };
    e.press('pointerdown');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(asks, 1, 'the next gesture asked again');
    assert.equal(e.audio.isUnlocked(), true, 'a granted retry unlocks again');
  } finally {
    e.restore();
  }
});

test('engine: created suspended, runs from the first gesture, and the public API of 9.11 plays', () => {
  const e = engine();
  try {
    assert.equal(e.ac.state, 'suspended');
    assert.equal(e.audio.isUnlocked(), false);
    e.audio.playUi('click');
    assert.equal(e.ac.sources.length, 0, 'nothing before a gesture');
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.equal(e.ac.state, 'running');
    assert.equal(e.audio.isUnlocked(), true);
    e.audio.playUi('click');
    assert.equal(e.ac.sources.length, 1);
    e.audio.play('step:concrete', { x: 2, y: 0, z: -3, volume: 0.5, pitch: 1.1 });
    assert.equal(e.ac.sources.length, 2);
    assert.ok(near(e.ac.sources[1].playbackRate.value, 1.1, 0.07));
    assert.deepEqual(e.errors, []);
  } finally {
    e.restore();
  }
});

test('engine: play() keeps its bus override when the sound is delayed past the cue queue', () => {
  const e = engine();
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    e.audio.play('step:concrete', { delay: 0.6, bus: 'ui' });
    assert.equal(e.stats().queued, 1);
    assert.equal(e.ac.sources.length, 0);
    e.ac.currentTime = 0.57;
    e.audio.update(0.016, { now: 570 });
    assert.equal(e.ac.sources.length, 1);
    const sounding = e.commands['audio.voices']();
    assert.equal(sounding.length, 1);
    assert.equal(sounding[0].bus, 'ui', 'the override survived the queue');
    assert.ok(near(e.ac.sources[0].startedAt, 0.6, 1e-6), 'and it starts at its exact time');
  } finally {
    e.restore();
  }
});

test('engine: muting forgets what is queued and fades what sounds; nothing stale plays after unmute', () => {
  const e = engine();
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    // another player reloads: a timeline of cues is queued; a long sound is playing
    e.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: true, x: 2, y: 0, z: -4 });
    e.audio.play('sting:medal', {});
    assert.ok(e.stats().queued >= 3, `cues queued: ${e.stats().queued}`);
    const sounding = e.ac.sources.length;
    assert.ok(sounding >= 1);
    e.set('muted', true);
    assert.equal(e.stats().queued, 0, 'the queue is dropped at the moment of muting');
    assert.ok(e.ac.sources.every((s) => s.stoppedAt !== null && s.stoppedAt < 0.2), 'and every sounding voice is faded out');
    e.audio.play('step:concrete', {});
    e.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: true, x: 2, y: 0, z: -4 });
    assert.equal(e.ac.sources.length, sounding, 'nothing starts while muted');
    assert.equal(e.stats().queued, 0, 'and nothing is queued');
    // the player waits longer than the reload, then unmutes
    e.set('muted', false);
    e.ac.currentTime = 0.1;
    e.audio.update(0.016, { now: 5000 });
    assert.equal(e.ac.sources.length, sounding, 'no phantom reload');
    assert.equal(e.stats().running, true);
  } finally {
    e.restore();
  }
});

test('engine: transient mute gates the master without changing the saved mute setting', () => {
  const e = engine();
  const master = e.ac.nodes.find((node) => node.kind === 'gain' && node.outputs.some((out) => out.kind === 'shaper'));
  try {
    e.audio.setTransientMute(true);
    assert.equal(master.gain.calls.at(-1)[1], 0);
    assert.equal(e.settings.muted, false);
    e.audio.setTransientMute(false);
    assert.equal(master.gain.calls.at(-1)[1], e.settings.volMaster ** 2);
    assert.equal(e.settings.muted, false);
  } finally {
    e.restore();
  }
});

test('engine: starting muted renders nothing on the main thread and plays nothing', async () => {
  const e = engine({ muted: true });
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    await new Promise((r) => setTimeout(r, 40));
    // no Worker in Node: while muted the bank may not fall back to rendering on this thread
    assert.equal(e.stats().bank.ready, 0);
    e.audio.playUi('click');
    assert.equal(e.ac.sources.length, 0);
    e.set('muted', false);
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(e.stats().bank.ready > 0, 'once sound is wanted the bank renders in slices');
  } finally {
    e.restore();
  }
});
