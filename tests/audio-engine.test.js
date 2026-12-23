// audio: the engine logic that needs no Web Audio: the sound bank, the player
// (mix decisions, cue queue, shot layering) against a recording fake graph,
// and the event wiring of CONTRACT 9.11 against the real event bus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { HIT_KIND, KNIFE_SLOT, MELEE_KIND, MULTIKILL_WINDOW, PHASE } from '../shared/constants.js';
import { MELEE, WEAPONS, meleeParams } from '../shared/weapons.js';
import { IMPACT_CLASSES, SURFACES, SURFACE_IDS } from '../shared/materials.js';
import { createShotEvent } from '../shared/simEvents.js';
import { createRecipeBank, recipes } from '../client/src/audio/synth/recipes.js';
import { createBank } from '../client/src/audio/bank.js';
import { SOUND_INDEX } from '../client/src/audio/soundIndex.js';
import { createPlayer, GROUP } from '../client/src/audio/player.js';
import { createScene } from '../client/src/audio/scene.js';
import { createWiring, KILL_STEPS, HEAD_KILL_DELAY, OUTCOME_STING_DELAY, KNIFE_FLESH_GAIN, KNIFE_KILL_GAIN, STANCE_FOLEY_GAIN, STANCE_FOLEY_GAP } from '../client/src/audio/wiring.js';
import { createVitals } from '../client/src/audio/vitals.js';
import { createAudio } from '../client/src/audio/index.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { HEAVY_STIFF } from '../shared/gunFeel.js';
import {
  HEAVY_LOW, THUMP_ATTACK, THUMP_DECAY, thumpSamples, weaponMix,
  CATEGORY, distanceGain, airAbsorptionHz, gunfireLayers, OCCLUSION_GAIN, OCCLUSION_HZ, OCCLUSION_TIERS, WEAPON_LEVEL, WEAPON_TAIL, tailFeed, knifeImpact, KNIFE_IMPACT, KNIFE_STAB_THRUST, KNIFE_SWING_CUT, pumpDelay, reloadTimeline,
} from '../client/src/audio/mix.js';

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
    release(idx, at, fade) {
      g.released.push({ idx, at, fade });
    },
    releaseGroup(group, at, fade, except) {
      g.released.push({ group, at, fade, except });
    },
    /** Like the graph's: a voice of the group not started by `at` never sounds. */
    dropPending(group, at) {
      for (const s of g.started) if (s.group === group && s.when > at) s.dropped = true;
    },
    releaseAll(fade) {
      g.released.push({ all: true, fade });
    },
  };
  return g;
}

const steady = () => 0.5; // no jitter: gains are exactly the mix table's

/**
 * A world that answers firstSolid with one solid (surface wire index and thickness), counting its
 * queries. lineOfSight throws: a world with firstSolid is asked that way, once.
 */
function solidWorld(hit) {
  const w = {
    queries: 0,
    firstSolid(ax, ay, az, bx, by, bz, out) {
      w.queries++;
      if (!hit) return false;
      out.solid = 1;
      out.surface = hit.surface;
      out.t = 0.5;
      out.x = ax;
      out.y = ay;
      out.z = az;
      out.thickness = hit.thickness;
      return true;
    },
    lineOfSight() {
      throw new Error('a world with firstSolid is asked that way');
    },
  };
  return w;
}

function rig(extra = {}) {
  const graph = fakeGraph();
  const bank = createRecipeBank();
  let running = true;
  const clock = { wall: 0 };
  // force: gunshots are rendered in the background in the game; here they are rendered when asked for
  const player = createPlayer({ graph, bank, isRunning: () => running, getWorld: () => extra.world || null, random: steady, force: extra.force !== false, wallClock: () => clock.wall });
  return { graph, bank, player, clock, setRunning: (v) => (running = v) };
}

test('bank: lookups, variants never repeat back to back, heavy sounds are never rendered inside a frame', () => {
  const bank = createRecipeBank();
  assert.ok(bank.ids().length > 150);
  assert.equal(bank.get('nope'), undefined);
  const rec = bank.get('shot:kr7');
  assert.equal(rec.cat, CATEGORY.shot);
  const seq = [];
  let r = 0.11;
  for (let i = 0; i < 60; i++) {
    r = (r * 7.31 + 0.137) % 1;
    seq.push(bank.pickVariant(rec, r));
  }
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], 'no immediate repeat');
  assert.equal(new Set(seq).size, rec.variants, 'every variant is used');
  const ac = fakeGraph().ac;
  const light = bank.get('ui:click');
  assert.equal(bank.readyVariant(light), -1);
  const buf = bank.buffer(light, 0, ac);
  assert.ok(buf && buf.sampleRate === 48000 && buf.length > 100);
  assert.equal(bank.buffer(light, 0, ac), buf, 'cached');
  assert.equal(bank.readyVariant(light), 0);
  assert.ok(light.fall[0] instanceof Float32Array && light.fall[0][9] > 0 && light.fall[0][9] >= light.fall[0][3], 'its fall table is filled with the buffer');
  for (const id of ['shot:kr7', 'distant:kr7', 'sting:death', 'sting:sweep_enemy']) assert.equal(bank.get(id).heavy, true, `${id} is never rendered inside a frame`);
  const heavy = bank.get('explosion:frag');
  assert.equal(heavy.heavy, true);
  assert.equal(bank.buffer(heavy, 0, ac), null, 'skipped until the background render delivers it');
  assert.ok(bank.buffer(heavy, 0, ac, true), 'forced (offline harness)');
  assert.ok(bank.stats().ready >= 2);
  bank.dispose();
});

test('player: nothing plays while the context is locked or muted', () => {
  const { graph, bank, player, setRunning } = rig();
  setRunning(false);
  assert.equal(player.flat(bank.get('ui:click')), -1);
  player.shotLocal('kr7', 0, false);
  assert.equal(graph.started.length, 0);
  assert.equal(player.queued(), 0);
});

test('player: onVoice hears every voice it starts, with its buffer, delay, gain, rate and bus (audio.trace, a preview\'s sound track)', () => {
  const graph = fakeGraph();
  const bank = createRecipeBank({ useWorker: false });
  const heard = [];
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => null, random: steady, force: true, onVoice: (...a) => heard.push(a) });
  player.flat(bank.get('ui:click'));
  assert.equal(heard.length, 1);
  const [id, buffer, delay, gain, rate, bus] = heard[0];
  const s = graph.started[0];
  assert.deepEqual([id, buffer, delay, gain, rate, bus], ['ui:click', s.buffer, 0, s.gain, s.rate, s.bus]);
  // A sound due a moment later (inside the direct window) says when: the trace places it where it is heard.
  player.flat(bank.get('ui:confirm'), 1, 1, 0.05);
  assert.equal(heard[1][0], 'ui:confirm');
  assert.equal(heard[1][2], 0.05);
  // Nothing started, nothing heard: a locked context stays silent in the trace too.
  const quiet = createPlayer({ graph: fakeGraph(), bank, isRunning: () => false, getWorld: () => null, random: steady, force: true, onVoice: (...a) => heard.push(a) });
  quiet.flat(bank.get('ui:click'));
  assert.equal(heard.length, 2);
});

test('player: positional sounds get distance gain, air absorption and occlusion from the mix table', () => {
  const blocked = { lineOfSight: () => false };
  const open = { lineOfSight: () => true };
  for (const [world, occluded] of [[open, false], [blocked, true], [null, false]]) {
    const { graph, bank, player } = rig({ world });
    const rec = bank.get('step:concrete');
    player.at(rec, 0, 1.6, -12);
    const s = graph.started[0];
    const c = CATEGORY.step;
    let g = c.gain * distanceGain(12, c.ref, c.max, c.rolloff);
    let hz = airAbsorptionHz(12, c.air);
    if (occluded) {
      g *= OCCLUSION_GAIN;
      hz = Math.min(hz, OCCLUSION_HZ);
    }
    assert.ok(Math.abs(s.gain - g) < 1e-9, `gain ${s.gain} vs ${g}`);
    assert.ok(Math.abs(s.lpHz - hz) < 1e-6);
    assert.equal(s.spatial, true);
    assert.equal(s.bus, 'foley');
    assert.equal(s.send, c.send);
    assert.deepEqual([s.x, s.y, s.z], [0, 1.6, -12]);
  }
  const { graph, bank, player } = rig();
  assert.equal(player.at(bank.get('step:concrete'), 0, 1.6, -200), -1, 'beyond its range a sound takes no voice');
  assert.equal(graph.started.length, 0);
  const flat = player.flat(bank.get('ui:click'));
  assert.ok(flat >= 0 && graph.started[0].spatial === false && graph.started[0].lpHz === 22000 && graph.started[0].bus === 'ui');
});

test('player: a solid in the way is graded by what it is and how thick (CONTRACT 9.11)', () => {
  const c = CATEGORY.step;
  const open = c.gain * distanceGain(12, c.ref, c.max, c.rolloff);
  const hz = airAbsorptionHz(12, c.air);
  const at = (hit) => {
    const world = solidWorld(hit);
    const r = rig({ world });
    r.player.at(r.bank.get('step:concrete'), 0, 1.6, -12);
    return { s: r.graph.started[0], world };
  };
  // thin glass: the light tier
  let { s, world } = at({ surface: SURFACE_IDS.indexOf('glass'), thickness: 0.1 });
  assert.equal(world.queries, 1, 'one query per cue');
  assert.ok(Math.abs(s.gain - open * OCCLUSION_TIERS[1].gain) < 1e-9, `thin gain ${s.gain}`);
  assert.ok(Math.abs(s.lpHz - Math.min(hz, OCCLUSION_TIERS[1].hz)) < 1e-6);
  // a concrete wall: the heavy tier, the wall the recorded chain is measured through
  ({ s, world } = at({ surface: SURFACE_IDS.indexOf('concrete'), thickness: 2 }));
  assert.ok(Math.abs(s.gain - open * OCCLUSION_GAIN) < 1e-9);
  assert.ok(Math.abs(s.lpHz - Math.min(hz, OCCLUSION_HZ)) < 1e-6);
  // glass too thick to be a pane is a wall
  ({ s } = at({ surface: SURFACE_IDS.indexOf('glass'), thickness: 0.6 }));
  assert.ok(Math.abs(s.gain - open * OCCLUSION_GAIN) < 1e-9);
  // nothing in the way: open, and the clear line costs its one query too
  ({ s, world } = at(null));
  assert.equal(world.queries, 1);
  assert.ok(Math.abs(s.gain - open) < 1e-9);
  assert.ok(Math.abs(s.lpHz - hz) < 1e-6);
  // A wall 2 m away still occludes (critique 13.4: the blanket 3 m bypass is gone).
  const near = solidWorld({ surface: SURFACE_IDS.indexOf('concrete'), thickness: 2 });
  const r = rig({ world: near });
  r.player.at(r.bank.get('step:concrete'), 0, 1.6, -2);
  assert.equal(near.queries, 1, 'the close line is tested like any other');
  assert.ok(Math.abs(r.graph.started[0].gain - c.gain * OCCLUSION_GAIN) < 1e-9, `the wall 2 m away takes its gain: ${r.graph.started[0].gain}`);
  assert.ok(r.graph.started[0].lpHz <= OCCLUSION_HZ + 1e-9, `and its cap: ${r.graph.started[0].lpHz}`);
  // A clear line 2 m away is open: the query, not the distance, decides.
  const nearOpen = solidWorld(null);
  const o = rig({ world: nearOpen });
  o.player.at(o.bank.get('step:concrete'), 0, 1.6, -2);
  assert.equal(nearOpen.queries, 1);
  assert.ok(Math.abs(o.graph.started[0].gain - c.gain) < 1e-9);
  assert.ok(Math.abs(o.graph.started[0].lpHz - airAbsorptionHz(2, c.air)) < 1e-6);
});

test('scene: a loop emitter behind a wall 2 m away takes the tier and its filter cap (CONTRACT 9.11)', () => {
  const world = solidWorld({ surface: SURFACE_IDS.indexOf('concrete'), thickness: 2 });
  const graph = fakeGraph();
  const loops = [];
  const filters = [];
  graph.setLoop = (slot, rec, buffer, gain, fade) => loops.push({ slot, rec, gain, fade });
  graph.setLoopGain = () => {};
  graph.setLoopFilter = (slot, hz, tc) => filters.push({ slot, hz, tc });
  graph.setLoopPos = () => {};
  graph.setReverbIndoor = () => {};
  const bank = createRecipeBank();
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => world, random: steady, force: true });
  const scene = createScene({ graph, bank, player, isRunning: () => true, getWorld: () => world, random: steady });
  bank.buffer(bank.get('emit:generator'), 0, graph.ac, true);
  scene.setWorld({ lighting: { ambience: 'harbour' }, props: [{ type: 'generator', x: 0, y: 0, z: -2 }] });
  scene.update(0.25);
  assert.equal(world.queries, 1, 'the emitter line is tested once');
  const d = Math.sqrt(0.8 ** 2 + 2 ** 2);
  const cat = CATEGORY.emitter;
  const loop = loops.find((l) => l.slot === 'emit0' && l.rec);
  assert.ok(loop, 'the emitter loops');
  assert.ok(Math.abs(loop.gain - cat.gain * distanceGain(d, cat.ref, cat.max, cat.rolloff) * OCCLUSION_GAIN) < 1e-9, `the tier gain: ${loop.gain}`);
  const filter = filters.find((f) => f.slot === 'emit0');
  assert.ok(filter, 'the emitter filter is set');
  assert.ok(Math.abs(filter.hz - Math.min(airAbsorptionHz(d, 1.5), OCCLUSION_HZ)) < 1e-6, `the tier cap: ${filter.hz}`);
});

test('player: a world without firstSolid falls back to lineOfSight, and anything in the way is the heavy tier', () => {
  const c = CATEGORY.step;
  const open = c.gain * distanceGain(12, c.ref, c.max, c.rolloff);
  for (const [world, tier] of [[{ lineOfSight: () => false }, 2], [{ lineOfSight: () => true }, 0], [null, 0]]) {
    const { graph, bank, player } = rig({ world });
    player.at(bank.get('step:concrete'), 0, 1.6, -12);
    const s = graph.started[0];
    const t = OCCLUSION_TIERS[tier];
    assert.ok(Math.abs(s.gain - open * t.gain) < 1e-9, `tier ${tier} gain ${s.gain}`);
    assert.ok(Math.abs(s.lpHz - Math.min(airAbsorptionHz(12, c.air), t.hz)) < 1e-6);
  }
});

test('player: a remote shot asks the world once and both its layers carry the tier (near direct, far through the queue)', () => {
  const w = weaponMix('kr7');
  for (const [hit, tier] of [
    [{ surface: SURFACE_IDS.indexOf('glass'), thickness: 0.1 }, 1],
    [{ surface: SURFACE_IDS.indexOf('concrete'), thickness: 2 }, 2],
  ]) {
    const world = solidWorld(hit);
    const { graph, player, clock } = rig({ world });
    const lay = gunfireLayers(70, { near: 0, far: 0, delay: 0 });
    assert.ok(lay.near > 0.01 && lay.far > 0.01, 'both layers play at 70 m');
    player.shotRemote('kr7', 3, 0, 1.6, -70, 0);
    assert.equal(world.queries, 1, 'one firstSolid query for both layers');
    const t = OCCLUSION_TIERS[tier];
    const near = graph.started[0];
    const nearGain = w.level * lay.near * CATEGORY.shot.gain * distanceGain(70, CATEGORY.shot.ref * w.reach, CATEGORY.shot.max * w.reach, CATEGORY.shot.rolloff) * t.gain;
    assert.ok(Math.abs(near.gain - nearGain) < 1e-9, `tier ${tier} near gain ${near.gain} vs ${nearGain}`);
    assert.ok(Math.abs(near.lpHz - Math.min(airAbsorptionHz(70, CATEGORY.shot.air), w.lp, t.hz)) < 1e-6, `tier ${tier} near lp ${near.lpHz}`);
    // the distant report waits in the queue (70 / 343 s) and keeps its tier: no second query
    assert.equal(player.queued(), 1);
    graph.ac.currentTime = 10.2;
    clock.wall = 0.2;
    player.update();
    assert.equal(world.queries, 1, 'a queued tier is not tested again');
    const far = graph.started[1];
    const farGain = w.level * lay.far * CATEGORY.distant.gain * distanceGain(70, CATEGORY.distant.ref * w.reach, CATEGORY.distant.max * w.reach, CATEGORY.distant.rolloff) * t.gain;
    assert.ok(Math.abs(far.gain - farGain) < 1e-9, `tier ${tier} far gain ${far.gain} vs ${farGain}`);
    assert.ok(Math.abs(far.lpHz - Math.min(airAbsorptionHz(70, CATEGORY.distant.air), w.lp, t.hz)) < 1e-6, `tier ${tier} far lp ${far.lpHz}`);
  }
});

test('player: a queued cue keeps its tier through the queue; an unknown one is tested when it is due', () => {
  const c = CATEGORY.step;
  for (const tier of [1, 2]) {
    const { graph, bank, player, clock } = rig();
    assert.equal(player.at(bank.get('step:concrete'), 0, 1.6, -12, 1, 1, 0.5, 0, 1, tier), -2, 'queued');
    graph.ac.currentTime = 10.45;
    clock.wall = 0.45;
    player.update();
    const s = graph.started[0];
    const t = OCCLUSION_TIERS[tier];
    assert.ok(Math.abs(s.gain - c.gain * distanceGain(12, c.ref, c.max, c.rolloff) * t.gain) < 1e-9, `tier ${tier} gain ${s.gain}`);
    assert.ok(Math.abs(s.lpHz - Math.min(airAbsorptionHz(12, c.air), t.hz)) < 1e-6);
  }
  // -1 (test it when it is due): one query, at the moment it sounds
  const world = solidWorld({ surface: SURFACE_IDS.indexOf('glass'), thickness: 0.1 });
  const r = rig({ world });
  assert.equal(r.player.at(r.bank.get('step:concrete'), 0, 1.6, -12, 1, 1, 0.5), -2);
  assert.equal(world.queries, 0, 'nothing tested while it waits');
  r.graph.ac.currentTime = 10.45;
  r.clock.wall = 0.45;
  r.player.update();
  assert.equal(world.queries, 1);
  assert.ok(Math.abs(r.graph.started[0].lpHz - Math.min(airAbsorptionHz(12, c.air), OCCLUSION_TIERS[1].hz)) < 1e-6);
});

test('player: late cues wait in the queue and can be cancelled as a group', () => {
  const { graph, bank, player } = rig();
  const rec = bank.get('mag_in:rifle');
  assert.equal(player.flat(rec, 1, 1, 0.05), 0, 'a short delay is scheduled directly');
  assert.ok(Math.abs(graph.started[0].when - 10.05) < 1e-9);
  assert.equal(player.flat(rec, 1, 1, 1.5, GROUP.RELOAD_LOCAL), -2, 'queued');
  assert.equal(player.flat(rec, 1, 1, 0.8, 7), -2);
  assert.equal(player.queued(), 2);
  player.update();
  assert.equal(graph.started.length, 1, 'not due yet');
  graph.ac.currentTime = 10.76;
  player.update();
  assert.equal(graph.started.length, 2);
  assert.ok(Math.abs(graph.started[1].when - 10.8) < 1e-9, 'starts at its exact time, not at the frame that noticed it');
  player.cancelGroup(GROUP.RELOAD_LOCAL, 0.05);
  assert.equal(player.queued(), 0);
  graph.ac.currentTime = 12;
  player.update();
  assert.equal(graph.started.length, 2, 'the cancelled cue never plays');
  player.flat(rec, 1, 1, 0.5);
  graph.ac.currentTime = 20;
  player.update();
  assert.equal(graph.started.length, 2, 'a cue that is seconds stale is dropped, not replayed');
});

test('player: a gunshot waits for the background render instead of costing a frame', () => {
  const { graph, bank, player } = rig({ force: false });
  player.shotLocal('kr7', 0);
  assert.equal(graph.started.length, 0, 'the first shot is skipped, not rendered inside the fire handler');
  assert.equal(bank.get('shot:kr7').asked, true, 'and moved to the front of the render queue');
  bank.dispose();
});

test('player: own shot is one voice; its tail is the reverb every round feeds', () => {
  const { graph, player } = rig();
  player.shotLocal('kr7', 0.004);
  assert.equal(graph.started.length, 1, 'no tail voice: the shot and nothing else');
  const shot = graph.started[0];
  assert.equal(shot.spatial, false);
  assert.equal(shot.bus, 'weapons');
  assert.ok(Math.abs(shot.when - 10.004) < 1e-9, 'ShotEvent.delay is applied');
  assert.ok(Math.abs(shot.gain - CATEGORY.shot.gain * weaponMix('kr7').level) < 1e-9, 'at the KR-7\'s own voice level (its class level ±1.5 dB)');
  assert.ok(Math.abs(shot.send - CATEGORY.shot.send * weaponMix('kr7').tail) < 1e-9, 'a single shot feeds the KR-7\'s tail in full');
  assert.ok(shot.send > 0.4, 'and the tail is heard');
  assert.ok(shot.fall instanceof Float32Array, 'the strip can be freed when the shot is no longer heard');
  assert.equal(graph.released.length, 0, 'nothing is released or restarted by a round');
  // hold the trigger: every round feeds the same tail, each a little less, towards a steady level
  const gap = WEAPONS.kr7.fireInterval;
  for (let i = 1; i <= 24; i++) {
    graph.ac.currentTime = 10 + i * gap;
    player.shotLocal('kr7', 0.004);
  }
  const sends = graph.started.map((x) => x.send);
  assert.equal(sends.length, 25);
  for (let i = 1; i < sends.length; i++) assert.ok(sends[i] <= sends[i - 1] + 1e-9, `round ${i} feeds no more than the one before`);
  assert.ok(sends[24] > sends[0] * 0.55 && sends[24] < sends[0] * 0.85, `sustained fire feeds ${((sends[24] / sends[0]) * 100).toFixed(0)}% per round`);
  assert.ok(Math.abs(sends[24] - sends[23]) < sends[0] * 0.01, 'and has settled');
  assert.ok(Math.abs(sends[1] / sends[0] - tailFeed(Math.exp(-gap / 0.5))) < 1e-6, 'by the rule of the mix table');
  // three seconds of silence later a shot is a single shot again
  graph.ac.currentTime += 3;
  player.shotLocal('kr7', 0);
  assert.ok(graph.started.at(-1).send > sends[0] * 0.98);
  // a long rifle wakes more of the place than a pistol
  graph.ac.currentTime += 5;
  player.shotLocal('longbow', 0);
  const rifle = graph.started.at(-1);
  graph.ac.currentTime += 5;
  player.shotLocal('p9', 0);
  assert.ok(rifle.send > graph.started.at(-1).send * 1.5);
});

test('player: each gun\'s own shot carries its signature rate, low-pass cap and tail (CONTRACT 9.11), near and far', () => {
  for (const id of Object.keys(WEAPONS)) {
    const mix = weaponMix(id);
    const { graph, player } = rig();
    player.shotLocal(id, 0);
    const local = graph.started[0];
    assert.equal(local.rate, mix.rate, `${id}: local rate`);
    assert.equal(local.lpHz, Math.min(22000, mix.lp), `${id}: local low-pass cap`);
    assert.ok(Math.abs(local.gain - CATEGORY.shot.gain * mix.level) < 1e-9, `${id}: local level`);
    assert.ok(Math.abs(local.send - CATEGORY.shot.send * mix.tail) < 1e-9, `${id}: local tail`);
    // Another player's shot near by: the same signature under the air absorption.
    const nearRig = rig();
    nearRig.player.shotRemote(id, 4, 0, 1.6, -30, 0);
    const near = nearRig.graph.started[0];
    assert.equal(near.rate, mix.rate, `${id}: remote rate`);
    assert.ok(near.lpHz <= mix.lp && near.lpHz <= airAbsorptionHz(30, CATEGORY.shot.air) + 1e-6, `${id}: remote lp capped by voice and air`);
    // Far: the distant report waits in the queue, and its signature rides with it.
    const farRig = rig();
    farRig.player.shotRemote(id, 4, 0, 1.6, -150, 0.01);
    farRig.graph.ac.currentTime = 10 + 0.01 + 150 / 343 - 0.03;
    farRig.player.update();
    const far = farRig.graph.started.at(-1);
    assert.ok(Math.abs(far.rate - mix.rate) < 1e-6, `${id}: distant rate survives the queue (Float32 cue)`);
    assert.ok(far.lpHz <= mix.lp, `${id}: distant low-pass cap survives the queue`);
  }
  // The signatures separate the guns that share a class, blind.
  const rateOf = (id) => { const r = rig(); r.player.shotLocal(id, 0); return r.graph.started[0].rate; };
  assert.notEqual(rateOf('p9'), rateOf('mantis'), 'the two pistols differ');
  assert.notEqual(rateOf('hammer'), rateOf('cinder'), 'the two shotguns differ');
});

// ------------------------------------------------ gun feel Heavy (CONTRACT 7.6) ---

test('gun feel: the thump is a 60-80 Hz sine that rises in under 3 ms and falls 40 dB in 35-60 ms', () => {
  assert.ok(THUMP_ATTACK < 0.003, 'attack under 3 ms');
  assert.ok(THUMP_DECAY >= 0.035 && THUMP_DECAY <= 0.06, 'decay 35-60 ms');
  for (const id of Object.keys(HEAVY_LOW)) {
    const { hz, amp } = HEAVY_LOW[id];
    assert.ok(hz >= 60 && hz <= 80, `${id}: ${hz} Hz`);
    const sr = 48000;
    const x = thumpSamples(sr, hz, amp);
    assert.ok(x instanceof Float32Array);
    // The envelope, read on the crests (THUMP_ATTACK + n / hz): at its top by the end of the attack, then
    // 40 dB down for every THUMP_DECAY.
    const crest = (n) => x[Math.round((THUMP_ATTACK + n / hz) * sr)] / amp;
    let peak = 0;
    let peakAt = 0;
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i]) > peak) {
        peak = Math.abs(x[i]);
        peakAt = i / sr;
      }
    }
    // <= 1.3 (was 1): the Warden's measured point (CONTRACT 7.6, CI run 50453818669) needs amp 1.3 to clear 15% under 150 Hz at its trimmed level; measured output 0.326, far under the 0.85 safety knee.
    assert.ok(Math.abs(amp) >= 0.2 && Math.abs(amp) <= 1.3, `${id}: a thump of ${amp} of the shot's level`);
    assert.ok(Math.abs(peak - Math.abs(amp)) < Math.abs(amp) * 0.01, `${id}: peaks at its amp (${peak.toFixed(3)} of ${amp}; a negative amp is the other polarity)`);
    assert.ok(peakAt < THUMP_ATTACK + 0.5 / hz, `${id}: the first crest after the attack is the loudest (${(peakAt * 1000).toFixed(1)} ms)`);
    assert.ok(Math.abs(crest(0) - 1) < 1e-3, `${id}: the attack ends on a full crest`);
    const nd = Math.round(THUMP_DECAY * hz);
    const want = (-40 * nd) / hz / THUMP_DECAY;
    assert.ok(Math.abs(20 * Math.log10(crest(nd)) - want) < 0.3 && Math.abs(want + 40) < 8, `${id}: ${(20 * Math.log10(crest(nd))).toFixed(1)} dB ${((nd / hz) * 1000).toFixed(0)} ms after the attack`);
    assert.ok(Math.abs(x[x.length - 1]) < Math.abs(amp) * 0.002, `${id}: it ends at silence, no click`);
    // Its pitch: zero crossings over the first 30 ms.
    let crossings = 0;
    const n = Math.round(0.03 * sr);
    for (let i = 1; i < n; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) crossings++;
    assert.ok(Math.abs(crossings / 2 / 0.03 - hz) < 12, `${id}: about ${hz} Hz (${(crossings / 0.06).toFixed(0)})`);
  }
});

test('gun feel: Heavy adds the thump and the body boost to the local shot of the five, nothing to the other three or in Current', () => {
  assert.deepEqual(Object.keys(HEAVY_LOW).sort(), Object.keys(HEAVY_STIFF).sort(), 'the same five guns as the springs');
  for (const id of Object.keys(WEAPONS)) {
    for (const heavy of [false, true]) {
      const { graph, player } = rig();
      player.shotLocal(id, 0.004, heavy);
      assert.equal(graph.started.length, 1, `${id}: still one voice (the thump rides the shot's strip)`);
      const low = graph.started[0].low;
      if (!heavy || !HEAVY_LOW[id]) {
        assert.equal(low, null, `${id} ${heavy ? 'Heavy' : 'Current'}: the shot alone`);
        continue;
      }
      assert.equal(low.body, HEAVY_LOW[id].body, `${id}: its body boost`);
      // <= 15.75 (was 13): the Warden's measured tilt at its rate-1.0 voice (CONTRACT 7.6, CI run 50453818669: +3.29 dB in the band, momentary +0.71 dB, output 0.326).
      assert.ok(low.body >= 3 && low.body <= 15.75, `${id}: a boost of ${low.body} dB`);
      assert.ok(Math.abs(low.gain - 10 ** (HEAVY_LOW[id].trim / 20)) < 1e-12 && HEAVY_LOW[id].trim <= 0, `${id}: its trim (${HEAVY_LOW[id].trim} dB), never louder`);
      assert.ok(Math.abs(graph.started[0].gain / low.gain - CATEGORY.shot.gain * weaponMix(id).level) < 1e-9, `${id}: the shot at its level, trimmed`);
      const want = thumpSamples(48000, HEAVY_LOW[id].hz, HEAVY_LOW[id].amp);
      assert.equal(low.sub.length, want.length, `${id}: its thump, at the context's rate`);
      assert.equal(low.sub.sampleRate, 48000);
    }
  }
  // The same voice either way: Heavy draws nothing from the random source before the shot's own draws.
  const a = rig();
  const b = rig();
  a.player.shotLocal('kr7', 0, false);
  b.player.shotLocal('kr7', 0, true);
  const strip = (r, s) => ({ variant: r.bank.get('shot:kr7').buffers.indexOf(s.buffer), when: s.when, gain: s.gain / (s.low ? s.low.gain : 1), rate: s.rate, lpHz: s.lpHz, send: s.send, prio: s.prio, bus: s.bus, spatial: s.spatial });
  assert.deepEqual(strip(b, b.graph.started[0]), strip(a, a.graph.started[0]), 'level, jitter, variant, send: identical');
  // The thump is built once per gun.
  b.player.shotLocal('kr7', 0, true);
  assert.equal(b.graph.started[1].low.sub, b.graph.started[0].low.sub);
  // Another player's shot never has it.
  b.player.shotRemote('kr7', 2, 5, 1.6, -5, 0);
  assert.equal(b.graph.started.at(-1).low ?? null, null);
});

test('gun feel: the wiring asks for Heavy\'s low end on the local player\'s own shots only, by the setting at each round', () => {
  const w = wire();
  const values = {};
  w.ctx.settings = { get: (k) => values[k] };
  const ev = createShotEvent();
  Object.assign(ev, { local: true, playerId: 1, weaponId: 'kr7', delay: 0, ox: 0, oy: 1.6, oz: 0, pelletCount: 1 });
  ev.pellets[0].count = 0;
  const shots = () => w.graph.started.filter((s) => idOf(w.bank, s) === 'shot:kr7');
  w.events.emit(EV.LOCAL_FIRE, ev);
  values.gunFeel = 'heavy';
  w.events.emit(EV.LOCAL_FIRE, ev);
  values.gunFeel = 'Heavy';
  w.events.emit(EV.LOCAL_FIRE, ev);
  values.gunFeel = 'heavy';
  const remote = { ...ev, local: false, playerId: 3, ox: 4, oz: -4 };
  w.events.emit(EV.REMOTE_FIRE, remote);
  assert.deepEqual(shots().map((s) => !!s.low), [false, true, false, false], 'unset, Heavy, junk (Current), another player\'s');
});

test('player: another player\'s shot is positional up to 60 m and a late dull report beyond', () => {
  const near = rig();
  near.player.shotRemote('kr7', 4, 0, 1.6, -30, 0.01);
  assert.equal(near.graph.started.length, 1, 'one voice per round');
  const s = near.graph.started[0];
  assert.ok(s.spatial && s.z === -30);
  assert.equal(near.player.queued(), 0);
  assert.ok(s.lpHz < 13000, 'air absorption at 30 m');
  assert.ok(s.send > 0.4, 'its tail is the same reverb');
  // two shooters do not duck each other's tails; one shooter's burst does
  near.player.shotRemote('kr7', 5, 3, 1.6, -30, 0.01);
  assert.ok(Math.abs(near.graph.started[1].send - s.send) < 1e-9);
  near.player.shotRemote('kr7', 4, 0, 1.6, -30, 0.09);
  assert.ok(near.graph.started[2].send < s.send);

  const far = rig();
  far.player.shotRemote('kr7', 4, 0, 1.6, -150, 0.01);
  assert.equal(far.graph.started.length, 0, 'nothing is heard at once');
  assert.equal(far.player.queued(), 1, 'the report is on its way');
  far.graph.ac.currentTime = 10 + 0.01 + 150 / 343 - 0.03;
  far.player.update();
  assert.equal(far.graph.started.length, 1);
  const rep = far.graph.started[0];
  assert.ok(Math.abs(rep.when - (10.01 + 150 / 343)) < 0.005, `late by distance / 343 (${rep.when})`);
  assert.ok(rep.lpHz < 6000 && rep.gain > 0.01 && rep.gain < 0.2, 'quiet and dull');

  const mid = rig();
  mid.player.shotRemote('longbow', 4, 0, 1.6, -70, 0);
  assert.equal(mid.graph.started.length, 1, 'around the threshold the crack is heard first');
  assert.equal(mid.player.queued(), 1, 'and the report follows');
});

test('player: a queued cue keeps its bus and send, and is dropped when its moment has passed on either clock', () => {
  const { graph, bank, player, clock } = rig();
  const rec = bank.get('mag_in:rifle');
  assert.equal(player.emit(rec, false, 0, 0, 0, 1, 1, 0.5, 0, 1, 0, 'ui', 0.5), -2);
  graph.ac.currentTime = 10.46;
  clock.wall = 0.46;
  player.update();
  assert.equal(graph.started.length, 1);
  assert.equal(graph.started[0].bus, 'ui', 'the bus override survives the queue');
  assert.ok(Math.abs(graph.started[0].send - CATEGORY.mech.send * 0.5) < 1e-9, 'and so does the send');
  assert.ok(Math.abs(graph.started[0].when - 10.5) < 1e-9);
  // the context is suspended (muted, or held by the browser): its clock stands still while real time passes
  player.flat(rec, 1, 1, 0.5);
  player.flat(rec, 1, 1, 1.5);
  assert.equal(player.queued(), 2);
  clock.wall += 30;
  player.update();
  assert.equal(player.queued(), 0, 'both are stale by the wall clock');
  assert.equal(graph.started.length, 1, 'and neither plays, however long the context slept');
  // stopAll: nothing queued, everything sounding faded
  player.flat(rec, 1, 1, 0.5);
  player.stopAll(0.05);
  assert.equal(player.queued(), 0);
  assert.deepEqual(graph.released.at(-1), { all: true, fade: 0.05 });
});

/** A minimal ctx for the wiring: real bus, fake game. */
function wire(extra = {}) {
  const r = rig(extra ?? {});
  const events = createEventBus({ onError: (err) => { throw err; } });
  const calls = { muffle: [], tinnitus: [], ui: [] };
  const local = { reloadPhase: 0, reloadEmpty: false, slot: 0, weapons: ['hammer', 'p9'] };
  const ctx = { events, world: null, game: { getLocalView: () => ({ active: true, alive: true, x: 0, y: 1.6, z: 0, health: 100 }), getLocalState: () => local } };
  const vitals = { setMuffle: (a, s) => calls.muffle.push([a, s]), tinnitus: (a, s) => calls.tinnitus.push([a, s]), reset() {} };
  let clock = 100;
  const wiring = createWiring({ ctx, bank: r.bank, player: r.player, vitals, graph: r.graph, playUi: (id) => calls.ui.push(id), now: () => clock, random: extra.random || steady, music: extra.music });
  return { ...r, ctx, events, calls, wiring, local, tick: (s) => (clock += s) };
}
const idOf = (bank, started) => bank.records.find((rec) => rec.buffers.includes(started.buffer))?.id;

test('wiring: LOCAL_FIRE plays the shot ShotEvent.delay ahead, impacts by class and a casing', () => {
  const w = wire();
  const ev = createShotEvent();
  Object.assign(ev, { local: true, playerId: 1, weaponId: 'kr7', delay: 0.01, ox: 0, oy: 1.6, oz: 0, pelletCount: 1 });
  const im = ev.pellets[0].impacts[0];
  Object.assign(im, { x: 0, y: 1.2, z: -6, surface: SURFACES.metal_plate.index, exit: false, mul: 1 });
  ev.pellets[0].count = 1;
  w.events.emit(EV.LOCAL_FIRE, ev);
  const names = w.graph.started.map((s) => idOf(w.bank, s));
  assert.deepEqual(names.slice(0, 2), ['shot:kr7', 'impact:metal']);
  assert.ok(Math.abs(w.graph.started[0].when - 10.01) < 1e-9);
  assert.deepEqual([w.graph.started[1].x, w.graph.started[1].y, w.graph.started[1].z], [0, 1.2, -6]);
  assert.equal(w.player.queued(), 1, 'the casing lands half a second later');
  w.graph.ac.currentTime = 10.75;
  w.clock.wall = 0.75;
  w.player.update();
  assert.equal(idOf(w.bank, w.graph.started.at(-1)), 'shell:rifle:hard');
  // the revolver keeps its brass
  const before = w.player.queued();
  ev.weaponId = 'judge';
  ev.pellets[0].count = 0;
  w.events.emit(EV.LOCAL_FIRE, ev);
  assert.equal(w.player.queued(), before);
});

test('wiring: a jump is a jump, a mantle is a vault (hands on the ledge, kit against it)', () => {
  const w = wire();
  w.events.emit(EV.JUMP, { playerId: 1, local: true, x: 0, y: 0, z: 0, mantle: false });
  w.events.emit(EV.JUMP, { playerId: 1, local: true, x: 0, y: 0, z: 0, mantle: true });
  w.events.emit(EV.JUMP, { playerId: 2, local: false, x: 4, y: 0, z: 0, mantle: true });
  assert.deepEqual(w.graph.started.map((s) => idOf(w.bank, s)), ['jump', 'vault', 'vault']);
});

test('wiring: at most three impacts per shot, and at most four casings a second', () => {
  const w = wire();
  const ev = createShotEvent();
  Object.assign(ev, { local: true, weaponId: 'hammer', delay: 0, ox: 0, oy: 1.6, oz: 0, pelletCount: 8 });
  for (let i = 0; i < 8; i++) {
    ev.pellets[i].count = 1;
    Object.assign(ev.pellets[i].impacts[0], { x: i * 0.1, y: 1, z: -3, surface: SURFACES.wood_planks.index, mul: 1 });
  }
  w.events.emit(EV.LOCAL_FIRE, ev);
  assert.equal(w.graph.started.filter((s) => idOf(w.bank, s) === 'impact:wood').length, 3);
  const k = wire();
  const shot = createShotEvent();
  Object.assign(shot, { local: true, weaponId: 'vesper', delay: 0, pelletCount: 0, ox: 0, oy: 1.6, oz: 0 });
  for (let i = 0; i < 15; i++) {
    k.events.emit(EV.LOCAL_FIRE, shot); // 920 rpm for one second
    k.tick(60 / 920);
  }
  assert.ok(k.player.queued() <= 5 && k.player.queued() >= 3, `casings queued: ${k.player.queued()}`);
});

test('wiring: a flesh hit is heard at the pellet end point', () => {
  const w = wire();
  const ev = createShotEvent();
  Object.assign(ev, { local: false, playerId: 3, weaponId: 'p9', delay: 0, ox: 4, oy: 1.6, oz: -4, pelletCount: 1 });
  Object.assign(ev.pellets[0], { ex: 1, ey: 1.4, ez: -1, hit: HIT_KIND.PLAYER, count: 0 });
  w.events.emit(EV.REMOTE_FIRE, ev);
  const flesh = w.graph.started.find((s) => idOf(w.bank, s) === 'impact:flesh');
  assert.ok(flesh && flesh.x === 1 && flesh.z === -1);
  assert.equal(idOf(w.bank, w.graph.started[0]), 'shot:p9');
  assert.equal(w.graph.started[0].spatial, true);
});

test('wiring: local reload follows the stage events; cancel silences what was queued', () => {
  const w = wire();
  const def = WEAPONS.kr7;
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'start', weaponId: 'kr7', empty: true, shell: false });
  assert.ok(w.player.queued() >= 1, 'magazine out is on its way');
  for (let t = 10; t <= 10 + def.reloadEmptyAmmoAt; t += 1 / 60) {
    w.graph.ac.currentTime = t;
    w.player.update();
  }
  const pre = w.graph.started.map((s) => idOf(w.bank, s));
  assert.ok(pre.includes('mag_out:rifle') && !pre.includes('mag_in:rifle'));
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'insert', weaponId: 'kr7', empty: true, shell: false });
  assert.equal(idOf(w.bank, w.graph.started.at(-1)), 'mag_in:rifle', 'the magazine seats on the insert event');
  assert.ok(Math.abs(w.graph.started.at(-1).when - w.graph.ac.currentTime) < 1e-9);
  assert.equal(w.player.queued(), 1, 'the bolt release follows');
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'end', weaponId: 'kr7', empty: true, shell: false });
  assert.equal(w.player.queued(), 0, 'ended early by the trigger: the handle is never heard');

  w.events.emit(EV.LOCAL_RELOAD, { stage: 'start', weaponId: 'kr7', empty: false, shell: false });
  assert.ok(w.player.queued() >= 1);
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'cancel', weaponId: 'kr7', empty: false, shell: false });
  assert.equal(w.player.queued(), 0);
});

/** Flush every queued cue up to `to` on the audio clock. */
function stepTo(w, to) {
  for (let t = w.graph.ac.currentTime; t <= to + 1e-9; t += 1 / 60) {
    w.graph.ac.currentTime = Math.min(t, to);
    w.player.update();
  }
  w.graph.ac.currentTime = to;
  w.player.update();
}
/** The cue's position matches `p` (the cue queue stores float32). */
function at(s, p, msg) {
  assert.ok(Math.abs(s.x - p[0]) < 1e-5 && Math.abs(s.y - p[1]) < 1e-5 && Math.abs(s.z - p[2]) < 1e-5, `${msg}: ${[s.x, s.y, s.z]}`);
}

test('wiring: remote reload cues sound at the remote soldier\'s gun anchor, not a fixed offset over the feet', () => {
  const w = wire();
  const anchors = [{ x: 3.25, y: 1.05, z: -2.5 }, { x: 3.1, y: 0.64, z: -2.2 }];
  let n = 0;
  const asked = [];
  w.ctx.characters = {
    getMuzzleWorld(id, out) {
      asked.push(id);
      Object.assign(out, anchors[Math.min(n++, anchors.length - 1)]);
      return out;
    },
  };
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: false, x: 3, y: 0, z: -2.5 });
  stepTo(w, w.graph.ac.currentTime + WEAPONS.kr7.reloadTime + 0.1);
  const tactical = w.graph.started.splice(0);
  assert.ok(tactical.length >= 2, `the tactical reload's cues sounded: ${tactical.length}`);
  for (const s of tactical) at(s, [anchors[0].x, anchors[0].y, anchors[0].z], 'at the gun');
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: true, x: 3, y: 0, z: -2.5 });
  stepTo(w, w.graph.ac.currentTime + WEAPONS.kr7.reloadEmptyTime + 0.1);
  const empty = w.graph.started.splice(0);
  assert.ok(empty.length >= 3, `the empty reload's cues sounded: ${empty.length}`);
  for (const s of empty) at(s, [anchors[1].x, anchors[1].y, anchors[1].z], 'at the gun');
  assert.equal(asked.length, 2, 'one anchor read per event');
  assert.ok(asked.every((id) => id === 4), 'asked for the actor that reloads');
});

test('wiring: remote reload without a gun anchor keeps the old point over the event\'s feet', () => {
  const w = wire();
  // no characters subsystem: the event's own feet plus the chest-height offset
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 5, weaponId: 'kr7', empty: true, x: 1, y: 0.5, z: -6 });
  stepTo(w, w.graph.ac.currentTime + WEAPONS.kr7.reloadEmptyTime + 0.1);
  let cues = w.graph.started.splice(0);
  assert.ok(cues.length >= 2);
  for (const s of cues) at(s, [1, 1.7, -6], 'chest height over the feet');
  // soldiers loaded, this actor not drawn: the same fallback
  w.ctx.characters = { getMuzzleWorld: () => null };
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 5, weaponId: 'kr7', empty: false, x: 1, y: 0.5, z: -6 });
  stepTo(w, w.graph.ac.currentTime + WEAPONS.kr7.reloadTime + 0.1);
  cues = w.graph.started.splice(0);
  assert.ok(cues.length >= 2);
  for (const s of cues) at(s, [1, 1.7, -6], 'chest height over the feet');
});

test('wiring: remote reload occlusion is tested from the gun anchor, not the feet', () => {
  const targets = [];
  const world = {
    firstSolid(ax, ay, az, bx, by, bz, out) {
      targets.push([bx, by, bz]);
      out.solid = 1;
      out.surface = SURFACES.metal_plate.index;
      out.t = 0.5;
      out.thickness = 2;
      out.x = bx;
      out.y = by;
      out.z = bz;
      return true;
    },
    lineOfSight() {
      throw new Error('a world with firstSolid is asked that way');
    },
  };
  const w = wire({ world });
  const gun = { x: 4, y: 1.1, z: -3 };
  w.ctx.characters = { getMuzzleWorld: (id, out) => Object.assign(out, gun) };
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: false, x: 4, y: 0, z: -3 });
  stepTo(w, w.graph.ac.currentTime + WEAPONS.kr7.reloadTime + 0.1);
  const cues = w.graph.started;
  assert.ok(cues.length >= 2 && targets.length >= 1, `wall queried: ${targets.length}, cues: ${cues.length}`);
  for (const t of targets) {
    assert.ok(Math.abs(t[0] - gun.x) < 1e-5 && Math.abs(t[1] - gun.y) < 1e-5 && Math.abs(t[2] - gun.z) < 1e-5, `from the gun: ${t}`);
  }
  for (const s of cues) assert.ok(s.lpHz <= OCCLUSION_HZ + 1e-9, `behind the wall, capped: ${s.lpHz}`);
});

test('wiring: a remote shell reload sounds one insert per shell the event names, at the def\'s shell timing, at the gun', () => {
  const def = WEAPONS.hammer;
  const w = wire();
  w.ctx.characters = { getMuzzleWorld: (id, out) => Object.assign(out, { x: 2, y: 1, z: -3 }) };
  const t0 = w.graph.ac.currentTime;
  // Empty and two shells: without the event's count an empty shell reload would assume a full magazine (6).
  w.events.emit(EV.REMOTE_RELOAD, { playerId: 6, weaponId: 'hammer', empty: true, shells: 2, x: 2, y: 0, z: -3 });
  stepTo(w, t0 + def.reloadStartTime + 2 * def.shellTime + def.reloadEndEmptyTime + 0.2);
  const inserts = w.graph.started.filter((s) => idOf(w.bank, s) === 'shell_insert');
  assert.equal(inserts.length, 2, `one insert per shell (${inserts.length})`);
  for (let i = 0; i < inserts.length; i++) {
    const want = t0 + def.reloadStartTime + i * def.shellTime + def.shellAmmoAt;
    assert.ok(Math.abs(inserts[i].when - want) < 1e-6, `shell ${i}: starts at ${inserts[i].when}, the def's beat ${want}`);
    at(inserts[i], [2, 1, -3], 'at the gun');
  }
  // A magazine gun's reload is the same single timeline whatever the count says.
  const mag = wire();
  mag.events.emit(EV.REMOTE_RELOAD, { playerId: 7, weaponId: 'kr7', empty: false, shells: 4, x: 1, y: 0, z: -2 });
  stepTo(mag, mag.graph.ac.currentTime + WEAPONS.kr7.reloadTime + 0.1);
  assert.equal(mag.graph.started.length, reloadTimeline(WEAPONS.kr7, false).length, 'the magazine gun keeps its own timeline');
  assert.ok(!mag.graph.started.some((s) => idOf(mag.bank, s) === 'shell_insert'), 'no shell inserts');
});

test('wiring: a positional impact behind a wall takes the occlusion tier, one query at the impact', () => {
  // The impact point is a real world position: the listener's line to it is tested, once, when it
  // sounds (critique 13.4: a known position is never declared clear).
  const world = solidWorld({ surface: SURFACES.concrete.index, thickness: 1 });
  const w = wire({ world });
  const shot = () => {
    const ev = createShotEvent();
    Object.assign(ev, { local: true, weaponId: 'kr7', delay: 0, ox: 0, oy: 1.6, oz: 0, pelletCount: 1 });
    Object.assign(ev.pellets[0].impacts[0], { x: 0, y: 1.2, z: -10, surface: SURFACES.metal_plate.index, mul: 1 });
    ev.pellets[0].count = 1;
    return ev;
  };
  w.events.emit(EV.LOCAL_FIRE, shot());
  const impact = w.graph.started.find((s) => idOf(w.bank, s) === 'impact:metal');
  assert.ok(impact, 'the impact sounds');
  assert.equal(world.queries, 1, 'one firstSolid query for the impact');
  assert.ok(impact.lpHz <= OCCLUSION_TIERS[2].hz + 1e-9, `behind the wall, capped: ${impact.lpHz}`);
  const open = wire();
  open.events.emit(EV.LOCAL_FIRE, shot());
  const clear = open.graph.started.find((s) => idOf(open.bank, s) === 'impact:metal');
  assert.ok(Math.abs(impact.gain - clear.gain * OCCLUSION_TIERS[2].gain) < 1e-9, `exactly the wall's gain: ${impact.gain} vs ${clear.gain}`);
});

test('wiring: the local player\'s own and the interface\'s flat cues are never tested against the world', () => {
  const world = solidWorld({ surface: SURFACES.concrete.index, thickness: 1 });
  const w = wire({ world });
  w.events.emit(EV.FOOTSTEP, { playerId: 1, local: true, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'sprint' });
  const step = w.graph.started.find((s) => idOf(w.bank, s) === 'step:concrete');
  assert.ok(step, 'the local step sounds');
  assert.equal(step.spatial, false, 'not positional');
  assert.equal(world.queries, 0, 'a flat cue is never tested');
  assert.ok(step.lpHz > OCCLUSION_TIERS[1].hz, `no occlusion cap: ${step.lpHz}`);
  w.events.emit(EV.RESUPPLY, {});
  const gear = w.graph.started.at(-1);
  assert.equal(idOf(w.bank, gear), 'gear', 'the resupply foley is the gear');
  assert.equal(gear.spatial, false);
  assert.equal(world.queries, 0, 'the interface\'s foley is never tested');
});

test('wiring: a near miss and another player\'s sprint gear are positional, and tested', () => {
  const world = solidWorld({ surface: SURFACES.concrete.index, thickness: 1 });
  const w = wire({ world, random: () => 0.4 });
  w.events.emit(EV.NEAR_MISS, { weaponId: 'kr7', distance: 1, x: 0, y: 1.5, z: -6 });
  const whizz = w.graph.started.find((s) => idOf(w.bank, s) === 'whizz');
  assert.ok(whizz && whizz.lpHz <= OCCLUSION_TIERS[2].hz + 1e-9, `the whizz behind the wall is capped: ${whizz && whizz.lpHz}`);
  assert.ok(world.queries >= 1, 'the near miss was tested');
  const before = world.queries;
  w.events.emit(EV.FOOTSTEP, { playerId: 2, local: false, x: 0, y: 0, z: -6, surface: 'concrete', kind: 'sprint' });
  const gear = w.graph.started.find((s) => idOf(w.bank, s) === 'gear');
  assert.ok(gear && gear.spatial === true, 'the gear is positional');
  assert.ok(gear.lpHz <= OCCLUSION_TIERS[2].hz + 1e-9, `the gear behind the wall is capped: ${gear && gear.lpHz}`);
  assert.ok(world.queries > before, 'the gear was tested');
});

test('wiring: a trigger cut silences the reload sounds still to come, even those the graph already holds', () => {
  // The player hands a cue to the graph up to its look-ahead early, so a cut just before a beat
  // finds that beat's sound scheduled on a strip, not queued. The bulwark's belt:lay, cut 30 ms
  // before it sounds: it must not play. The seat that already sounds rings on.
  const w = wire();
  const def = WEAPONS.bulwark;
  const cues = reloadTimeline(def, false);
  const A = def.reloadAmmoAt;
  const lay = cues.find((c) => c.id === 'belt:lay');
  const t0 = w.graph.ac.currentTime;
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'start', weaponId: 'bulwark', empty: false, shell: false });
  const step = (to) => {
    for (let t = w.graph.ac.currentTime; t <= to + 1e-9; t += 1 / 60) {
      w.graph.ac.currentTime = Math.min(t, to);
      w.player.update();
    }
    w.graph.ac.currentTime = to;
    w.player.update();
  };
  step(t0 + A);
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'insert', weaponId: 'bulwark', empty: false, shell: false });
  const seat = w.graph.started.at(-1);
  assert.equal(idOf(w.bank, seat), 'belt:box_on', 'the box seats on the insert');
  step(t0 + lay.t - 0.03);
  const held = w.graph.started.find((s) => idOf(w.bank, s) === 'belt:lay');
  assert.ok(held && held.when > w.graph.ac.currentTime, 'belt:lay is already on the graph, due in 30 ms');
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'end', weaponId: 'bulwark', empty: false, shell: false });
  for (const s of w.graph.started) {
    if (s.group !== GROUP.RELOAD_LOCAL) continue;
    const name = idOf(w.bank, s);
    if (s.when > w.graph.ac.currentTime) assert.ok(s.dropped, `${name}, due after the cut, never sounds`);
    else assert.ok(!s.dropped, `${name}, sounding at the cut, rings on`);
  }
  assert.ok(!seat.dropped, 'the seat rings on');
  assert.equal(w.player.queued(), 0, 'and nothing is left queued');
});

test('wiring: shell reloads insert on every event and pump once when the tube was empty', () => {
  const w = wire();
  w.events.emit(EV.LOCAL_RELOAD, { stage: 'start', weaponId: 'hammer', empty: true, shell: true });
  for (let i = 0; i < 3; i++) w.events.emit(EV.LOCAL_RELOAD, { stage: 'insert', weaponId: 'hammer', empty: true, shell: true });
  assert.equal(w.graph.started.filter((s) => idOf(w.bank, s) === 'shell_insert').length, 3);
  w.wiring.update(0.016);
  assert.equal(w.player.queued(), 0);
  w.local.reloadPhase = 4; // RELOAD.SHELL_END
  w.local.reloadEmpty = true;
  const t0 = w.graph.ac.currentTime;
  w.wiring.update(0.016);
  w.wiring.update(0.016);
  assert.equal(w.player.queued(), 1, 'exactly one pump');
  // Timed so its slam lands on the rack's slam (pumpDelay), not a fixed 0.12 s in.
  const delay = pumpDelay(WEAPONS.hammer);
  w.graph.ac.currentTime = t0 + delay - 0.1;
  w.player.update();
  assert.equal(w.player.queued(), 1, 'still waiting 0.1 s before its start');
  for (let t = t0 + delay - 0.1; t <= t0 + delay + 0.04; t += 1 / 60) {
    w.graph.ac.currentTime = t;
    w.player.update();
  }
  const pump = w.graph.started.filter((s) => idOf(w.bank, s) === 'cycle:pump');
  assert.equal(pump.length, 1, 'the pump has started');
  assert.ok(Math.abs(pump[0].when - (t0 + delay)) < 1e-6, `it starts ${(pump[0].when - t0).toFixed(3)} s into the close, at pumpDelay ${delay.toFixed(3)} s`);
});

test('wiring: a knife hit picks its sound by surface; a miss whooshes; the stab has its own swing', () => {
  const w = wire();
  const ids = (list) => list.map((s) => idOf(w.bank, s));
  const last = () => w.graph.started.at(-1);
  const since = (n) => w.graph.started.slice(n);
  const at = (t) => {
    w.graph.ac.currentTime = 10 + t;
    w.clock.wall = t;
    w.player.update();
  };

  // weapon 3 comes out of its sheath; a gun still draws as a gun
  w.events.emit(EV.LOCAL_SWITCH, { stage: 'draw', fromId: 'hammer', toId: MELEE.id, slot: KNIFE_SLOT });
  assert.equal(idOf(w.bank, last()), 'knife:draw');
  w.events.emit(EV.LOCAL_SWITCH, { stage: 'draw', fromId: MELEE.id, toId: 'p9', slot: 1 });
  assert.equal(idOf(w.bank, last()), 'draw:pistol');

  // the slash and the quick melee swing at once; a strike that guesses a miss adds nothing yet
  for (const kind of [MELEE_KIND.SLASH, MELEE_KIND.QUICK]) {
    const n = w.graph.started.length;
    w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind, hit: HIT_KIND.NONE, surface: '' });
    w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind, hit: HIT_KIND.NONE, surface: '' });
    assert.deepEqual(ids(since(n)), ['knife:swing'], `kind ${kind}`);
  }
  // the stab: its own heavier thrust, held through the wind-up so that its peak meets the strike
  const lead = meleeParams(MELEE_KIND.STAB).strikeDelay - KNIFE_STAB_THRUST;
  assert.ok(lead > 0.1, 'the wind-up is longer than a direct cue');
  let n = w.graph.started.length;
  w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.STAB, hit: HIT_KIND.NONE });
  assert.equal(w.graph.started.length, n, 'silent wind-up');
  assert.equal(w.player.queued(), 1);
  at(lead - 0.03);
  assert.deepEqual(ids(since(n)), ['knife:stab']);
  assert.ok(Math.abs(last().when - (10 + lead)) < 1e-9, 'the thrust peaks on the strike');
  // a stab cut short by death is never heard
  w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.STAB, hit: HIT_KIND.NONE });
  assert.equal(w.player.queued(), 1);
  w.events.emit(EV.LOCAL_DIED, {});
  assert.equal(w.player.queued(), 0);
  // ... and so is one whose hands are put away (a holster)
  w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.STAB, hit: HIT_KIND.NONE });
  assert.equal(w.player.queued(), 1);
  w.events.emit(EV.LOCAL_SWITCH, { stage: 'holster', fromId: MELEE.id, toId: 'hammer', slot: 0 });
  assert.equal(w.player.queued(), 0, 'the holster cancels the waiting thrust');

  // the strike's guess: what the blade met, at once (with the hit-stop and the kick), never positional
  const strike = (hit, surface) => {
    w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
    const k = w.graph.started.length;
    w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind: MELEE_KIND.SLASH, hit, surface });
    return since(k);
  };
  for (const [surface, id] of [
    ['metal_plate', 'knife:metal'], ['metal_corrugated', 'knife:metal'], ['painted_metal', 'knife:metal'], ['glass', 'knife:glass'],
    ['wood_planks', 'knife:wood'], ['wood_crate', 'knife:wood'], ['sandbag', 'knife:soft'], ['dirt', 'knife:soft'],
    ['concrete', 'knife:concrete'], ['brick', 'knife:concrete'], ['plaster', 'knife:concrete'], ['tile', 'knife:concrete'],
  ]) {
    const s = strike(HIT_KIND.WORLD, surface);
    assert.deepEqual(ids(s), [id], surface);
    assert.equal(s[0].spatial, false, `${surface}: our own blade`);
  }
  // soft stuff takes the wood's thock deader and quieter than a crate
  const crate = strike(HIT_KIND.WORLD, 'wood_crate')[0];
  const bag = strike(HIT_KIND.WORLD, 'sandbag')[0];
  assert.ok(bag.rate < crate.rate && bag.gain < crate.gain, 'a sandbag is duller than a crate');
  // a surface this client does not know: the generic blade on something hard
  assert.deepEqual(ids(strike(HIT_KIND.WORLD, '')), ['knife:world']);
  assert.deepEqual(ids(strike(HIT_KIND.WORLD, undefined)), ['knife:world']);
  // a body is flesh; a miss waits for the answer (its tail follows the cut)
  assert.deepEqual(ids(strike(HIT_KIND.PLAYER, '')), ['knife:flesh']);
  assert.deepEqual(ids(strike(HIT_KIND.NONE, '')), []);

  // another player's strike: the swing of its kind where it stands, then what it met
  const remote = (kind, hit, surface, kill = false) => {
    const k = w.graph.started.length;
    w.events.emit(EV.MELEE, { playerId: 4, local: false, hit, x: 3, y: 1.5, z: -4, surface, victimId: hit === HIT_KIND.PLAYER ? 1 : 0, kill, kind });
    return since(k);
  };
  const stab = remote(MELEE_KIND.STAB, HIT_KIND.WORLD, 'metal_rust');
  assert.deepEqual(ids(stab), ['knife:stab', 'knife:metal']);
  assert.ok(stab.every((s) => s.spatial && s.x === 3 && s.z === -4), 'where it struck');
  assert.ok(Math.abs(stab[1].when - stab[0].when - KNIFE_STAB_THRUST) < 1e-9, 'its hit lands on the thrust');
  assert.deepEqual(ids(remote(MELEE_KIND.STAB, HIT_KIND.NONE, '')), ['knife:stab', 'knife:miss'], 'a stab into the air: the tail from the thrust');
  const whiff = remote(MELEE_KIND.SLASH, HIT_KIND.NONE, '');
  assert.deepEqual(ids(whiff), ['knife:swing']);
  assert.equal(w.player.queued(), 1, 'the tail waits for the cut');
  const t0 = w.graph.ac.currentTime - 10;
  at(t0 + KNIFE_SWING_CUT - 0.03);
  assert.equal(idOf(w.bank, last()), 'knife:miss');
  assert.ok(Math.abs(last().when - whiff[0].when - KNIFE_SWING_CUT) < 1e-9 && last().spatial && last().x === 3, 'from the cut, where it struck');
  assert.deepEqual(ids(remote(MELEE_KIND.QUICK, HIT_KIND.WORLD, 'wood_planks')), ['knife:swing', 'knife:wood']);
  assert.deepEqual(ids(remote(MELEE_KIND.SLASH, HIT_KIND.PLAYER, '', true)), ['knife:swing', 'knife:flesh'], 'no kill accent for someone else');
  assert.equal(w.player.queued(), 0);
});

test('wiring: the knife\'s answer only corrects the strike\'s guess: every outcome heard once, offline or online', () => {
  const w = wire();
  const ids = (list) => list.map((s) => idOf(w.bank, s));
  const since = (n) => w.graph.started.slice(n);
  const start = (kind = MELEE_KIND.SLASH) => w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind, hit: HIT_KIND.NONE, surface: '' });
  const guess = (hit, surface = '', kind = MELEE_KIND.SLASH) => {
    const k = w.graph.started.length;
    w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind, hit, surface });
    return since(k);
  };
  const answer = (hit, surface = '', extra = {}) => {
    const k = w.graph.started.length;
    w.events.emit(EV.MELEE, {
      playerId: 1, local: true, hit, x: 0, y: 1.5, z: -1.5, surface, victimId: hit === HIT_KIND.PLAYER ? 2 : 0, kill: false, kind: MELEE_KIND.SLASH, ...extra,
    });
    return since(k);
  };

  // offline and LAN: the answer comes on the strike's own tick and agrees; the swing, then its hit, once
  for (const [hit, surface, id] of [[HIT_KIND.PLAYER, '', 'knife:flesh'], [HIT_KIND.WORLD, 'metal_plate', 'knife:metal'], [HIT_KIND.WORLD, 'wood_crate', 'knife:wood']]) {
    const k = w.graph.started.length;
    start();
    guess(hit, surface);
    answer(hit, surface);
    assert.deepEqual(ids(since(k)), ['knife:swing', id], `${id}: exactly once`);
  }
  // online: the guess sounds with the blow; an answer that agrees a round trip later adds nothing
  start();
  assert.deepEqual(ids(guess(HIT_KIND.WORLD, 'concrete')), ['knife:concrete']);
  w.tick(0.12);
  assert.deepEqual(ids(answer(HIT_KIND.WORLD, 'concrete')), [], 'a matching answer plays nothing');
  // a kill the guess saw coming: the answer adds only the kill's shing (the blade drawn back out), a beat later
  start();
  guess(HIT_KIND.PLAYER);
  const kill = answer(HIT_KIND.PLAYER, '', { kill: true });
  assert.deepEqual(ids(kill), ['knife:kill']);
  assert.ok(kill[0].when > w.graph.ac.currentTime, 'the shing, a beat after, not the hit again');

  // the guess was wrong: the answer is the correction
  start();
  assert.deepEqual(ids(guess(HIT_KIND.NONE)), []);
  assert.deepEqual(ids(answer(HIT_KIND.PLAYER)), ['knife:flesh'], 'a hit the guess missed is still heard');
  start();
  guess(HIT_KIND.PLAYER);
  assert.deepEqual(ids(answer(HIT_KIND.WORLD, 'concrete')), ['knife:concrete'], 'a wall, not the body it guessed');
  start();
  guess(HIT_KIND.WORLD, 'metal_plate');
  assert.deepEqual(ids(answer(HIT_KIND.WORLD, 'wood_planks')), ['knife:wood'], 'another surface');
  start();
  guess(HIT_KIND.WORLD, 'concrete');
  const killFix = answer(HIT_KIND.PLAYER, '', { kill: true });
  assert.deepEqual(ids(killFix), ['knife:flesh', 'knife:kill'], 'the body it met, and its kill');
  // a confirmed miss after a guessed hit adds only the tail
  start();
  guess(HIT_KIND.WORLD, 'concrete');
  w.tick(0.3);
  const whiff = answer(HIT_KIND.NONE);
  assert.deepEqual(ids(whiff), ['knife:miss']);
  assert.ok(Math.abs(whiff[0].when - w.graph.ac.currentTime) < 1e-9);

  // a guessed and confirmed miss: the tail takes over from the swing's cut, timed from the swing's
  // start: on time when the answer comes with the strike (offline, LAN), at once when it is later
  start();
  w.tick(meleeParams(MELEE_KIND.SLASH).strikeDelay);
  guess(HIT_KIND.NONE);
  const soon = answer(HIT_KIND.NONE);
  assert.deepEqual(ids(soon), ['knife:miss']);
  // (the slash's swing is held through its cock-back so that its cut is on the strike: 2026-11-24)
  const cutIn = Math.max(KNIFE_SWING_CUT, meleeParams(MELEE_KIND.SLASH).strikeDelay) - meleeParams(MELEE_KIND.SLASH).strikeDelay;
  assert.ok(cutIn >= 0 && Math.abs(soon[0].when - (w.graph.ac.currentTime + cutIn)) < 1e-6, 'from the cut, not before it');
  // the slash's swing itself: held so that its cut lands on the strike
  const k0 = w.graph.started.length;
  start();
  const sw = since(k0);
  assert.deepEqual(ids(sw), ['knife:swing']);
  assert.ok(Math.abs(sw[0].when - (w.graph.ac.currentTime + meleeParams(MELEE_KIND.SLASH).strikeDelay - KNIFE_SWING_CUT)) < 1e-6, 'the swing peaks on the strike');
  start();
  w.tick(0.3);
  guess(HIT_KIND.NONE);
  const lateMiss = answer(HIT_KIND.NONE);
  assert.deepEqual(ids(lateMiss), ['knife:miss']);
  assert.ok(Math.abs(lateMiss[0].when - w.graph.ac.currentTime) < 1e-9, 'a slow answer is not held back further');

  // an answer whose swing is over never meets the next swing's guess: answered twice, or late
  start();
  guess(HIT_KIND.PLAYER);
  assert.deepEqual(ids(answer(HIT_KIND.PLAYER)), []);
  assert.deepEqual(ids(answer(HIT_KIND.PLAYER)), [], 'a second answer finds no guess');
  start();
  guess(HIT_KIND.PLAYER); // its answer is still on the way when the next swing starts
  start();
  const stale = answer(HIT_KIND.PLAYER, '', { kill: true });
  assert.deepEqual(ids(stale), ['knife:kill'], 'the old swing\'s kill still has its shing, and nothing else');
  assert.deepEqual(ids(guess(HIT_KIND.WORLD, 'concrete')), ['knife:concrete'], 'the new swing guesses for itself');
  assert.deepEqual(ids(answer(HIT_KIND.WORLD, 'concrete')), [], 'and its own answer still matches');
  // an answer about another kind of swing is not this one's (its guess waits for its own answer)
  start(MELEE_KIND.STAB);
  guess(HIT_KIND.PLAYER, '', MELEE_KIND.STAB);
  assert.deepEqual(ids(answer(HIT_KIND.NONE, '', { kind: MELEE_KIND.SLASH })), []);
  assert.deepEqual(ids(answer(HIT_KIND.PLAYER, '', { kind: MELEE_KIND.STAB })), []);
});

test('wiring: FIRE held on the knife, slashes back to back are each a swing of their own, with their own hit or tail', () => {
  const w = wire();
  const ids = (list) => list.map((s) => idOf(w.bank, s));
  const since = (n) => w.graph.started.slice(n);
  const SL = meleeParams(MELEE_KIND.SLASH);
  const answer = (hit) => w.events.emit(EV.MELEE, { playerId: 1, local: true, hit, x: 0, y: 1.5, z: -1.5, surface: '', victimId: hit === HIT_KIND.PLAYER ? 2 : 0, kill: false, kind: MELEE_KIND.SLASH });
  /** One slash of the chain: its start, its strike's guess, the answer `late` seconds after the strike, the rest of its cooldown. */
  const slash = (hit, late) => {
    const k = w.graph.started.length;
    const q = w.player.queued();
    w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
    w.tick(SL.strikeDelay);
    w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind: MELEE_KIND.SLASH, hit, surface: '' });
    w.tick(late);
    answer(hit);
    w.tick(SL.cooldown - SL.strikeDelay - late);
    return [...ids(since(k)), ...Array(w.player.queued() - q).fill('queued')];
  };
  // Offline and online, hits and misses alike: one swing each, then its own outcome once.
  for (const late of [0, 0.12]) {
    for (let k = 0; k < 3; k++) assert.deepEqual(slash(HIT_KIND.PLAYER, late), ['knife:swing', 'knife:flesh'], `hit ${k}, answered ${late} s after the strike`);
    for (let k = 0; k < 3; k++) assert.deepEqual(slash(HIT_KIND.NONE, late), ['knife:swing', 'knife:miss'], `miss ${k}, answered ${late} s after the strike`);
  }
  // At a ping longer than the chain's beat the answer of one slash comes after the next has started:
  // it adds nothing to the new swing (no stale tail or hit on top of it).
  w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
  w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
  w.tick(SL.cooldown);
  const k = w.graph.started.length;
  const q = w.player.queued();
  w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
  assert.deepEqual(ids(since(k)), ['knife:swing']);
  // The last slash's answer, a kill (a correction for its guessed miss), arrives now, before this
  // swing has struck: no flesh on this swing, only the kill's shing, which always comes from the answer.
  const k2 = w.graph.started.length;
  w.events.emit(EV.MELEE, { playerId: 1, local: true, hit: HIT_KIND.PLAYER, x: 0, y: 1.5, z: -1.5, surface: '', victimId: 2, kill: true, kind: MELEE_KIND.SLASH });
  assert.deepEqual(ids(since(k2)), ['knife:kill'], 'the shing only, not a hit');
  // A second late answer, a miss: no tail now or queued for later.
  const k4 = w.graph.started.length;
  answer(HIT_KIND.NONE);
  assert.deepEqual(ids(since(k4)), [], 'the late answer is not this swing\'s');
  assert.equal(w.player.queued(), q, 'and nothing waits to play');
  // This swing then strikes and its own answer pairs with its own guess: one tail, once.
  w.tick(SL.strikeDelay);
  w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind: MELEE_KIND.SLASH, hit: HIT_KIND.NONE, surface: '' });
  const k3 = w.graph.started.length;
  answer(HIT_KIND.NONE);
  assert.deepEqual(ids(since(k3)), ['knife:miss'], 'its own answer: the tail');
  assert.deepEqual(ids((answer(HIT_KIND.NONE), since(k3 + 1))), [], 'and only once');
});

test('mix: every impact class has its own knife sound, and every surface gets its class\'s', () => {
  // The class a knife hit is chosen by, and the sound chosen for each (a missing class would fall
  // back to stone silently, so each is named here).
  const EXPECTED = {
    metal: 'knife:metal', glass: 'knife:glass', stone: 'knife:concrete', plaster: 'knife:concrete',
    wood: 'knife:wood', dirt: 'knife:soft', sand: 'knife:soft', rubber: 'knife:soft', soft: 'knife:soft',
  };
  const classes = IMPACT_CLASSES.filter((c) => c !== 'flesh');
  assert.deepEqual(Object.keys(EXPECTED).sort(), [...classes].sort(), 'every impact class but flesh is named');
  for (const cls of classes) {
    assert.ok(Object.hasOwn(KNIFE_IMPACT, cls), `${cls} has a knife sound of its own`);
    assert.equal(KNIFE_IMPACT[cls].id, EXPECTED[cls], cls);
    const k = KNIFE_IMPACT[cls];
    assert.ok(k.gain > 0 && k.gain <= 1 && k.rate > 0.5 && k.rate < 2, `${cls}: played as recorded or a shade off`);
  }
  for (const id of SURFACE_IDS) assert.equal(knifeImpact(id).id, EXPECTED[SURFACES[id].impact], id);
  assert.equal(new Set(SURFACE_IDS.map((id) => knifeImpact(id).id)).size, 5, 'the catalogue uses all five');
  assert.equal(knifeImpact('').id, 'knife:world');
  assert.equal(knifeImpact(undefined).id, 'knife:world');
});

test('vitals: heavy breathing below 35% stamina, faster as it falls, one gasp per winded spell', () => {
  const calls = [];
  const vitals = createVitals({
    graph: { ac: { currentTime: 0 }, setMuffleHz() {}, release() {} },
    bank: { get: (id) => ({ id }) },
    player: { emit: (rec) => (calls.push(rec.id), 0), cancelGroup() {} },
    isRunning: () => true,
  });
  const run = (n, hp, stamina, winded) => {
    calls.length = 0;
    for (let i = 0; i < n; i++) vitals.update(0.1, hp, stamina, winded);
    return { breaths: calls.filter((id) => id === 'breath').length, gasps: calls.filter((id) => id === 'gasp').length, beats: calls.filter((id) => id === 'heartbeat').length };
  };
  assert.deepEqual(run(60, 100, 1, false), { breaths: 0, gasps: 0, beats: 0 }, 'a full pool is silent');
  const n1 = run(60, 100, 0.3, false).breaths;
  assert.ok(n1 >= 3, `breathing under 35%: ${n1} breaths in 6 s`);
  const n2 = run(60, 100, 0.05, false).breaths;
  assert.ok(n2 > n1, `faster near empty: ${n2} against ${n1}`);
  assert.equal(run(1, 100, 0, true).gasps, 1, 'winded: one gasp');
  assert.equal(run(20, 100, 0, true).gasps, 0, 'and only one per spell');
  run(1, 100, 0.3, false);
  assert.equal(run(1, 100, 0, true).gasps, 1, 'the next spell gasps again');
  vitals.reset();
  assert.equal(run(1, 100, 0, true).gasps, 1, 'after a reset (a new life) a winded update gasps');
  assert.ok(run(20, 20, 1, false).beats >= 1, 'the heartbeat still plays at 20 hp');
  // Winded while the audio was suspended: the edge has passed, so no late gasp once it resumes.
  let running = false;
  const quiet = createVitals({
    graph: { ac: { currentTime: 0 }, setMuffleHz() {}, release() {} },
    bank: { get: (id) => ({ id }) },
    player: { emit: (rec) => (calls.push(rec.id), 0), cancelGroup() {} },
    isRunning: () => running,
  });
  calls.length = 0;
  quiet.update(0.1, 100, 0, true);
  running = true;
  quiet.update(0.1, 100, 0, true);
  assert.equal(calls.filter((id) => id === 'gasp').length, 0, 'no gasp for a spell that began while suspended');
});

test('wiring: movement, hits, grenades and match flow', () => {
  const w = wire();
  const last = () => w.graph.started.at(-1);
  w.events.emit(EV.FOOTSTEP, { playerId: 1, local: true, x: 0, y: 0, z: 0, surface: 'wood_planks', kind: 'walk' });
  assert.equal(idOf(w.bank, last()), 'step:wood');
  assert.equal(last().spatial, false, 'own steps are not positional');
  const own = last().gain;
  w.events.emit(EV.FOOTSTEP, { playerId: 2, local: false, x: 0, y: 0, z: -2, surface: 'wood_planks', kind: 'walk' });
  assert.ok(last().spatial && Math.abs(own / last().gain - 0.5) < 1e-6, 'own steps play at half level');
  w.events.emit(EV.FOOTSTEP, { playerId: 2, local: false, x: 0, y: 0, z: -2, surface: 'wood_planks', kind: 'crouch' });
  assert.ok(last().gain < own * 2 * 0.6, 'crouched steps are quiet');
  // A real landing of the local player also lands the body: a low thud, flat; a step off a kerb or someone else's landing does not.
  w.events.emit(EV.LAND, { playerId: 1, local: true, x: 0, y: 0, z: 0, speed: 7.4, surface: 'concrete', hard: false });
  assert.equal(idOf(w.bank, w.graph.started.at(-2)), 'land:concrete');
  assert.equal(idOf(w.bank, last()), 'land_thud');
  assert.equal(last().spatial, false, 'own body, not positional');
  let before = w.graph.started.length;
  w.events.emit(EV.LAND, { playerId: 1, local: true, x: 0, y: 0, z: 0, speed: 2, surface: 'concrete', hard: false });
  assert.equal(w.graph.started.length, before + 1, 'a soft landing: the ground only');
  assert.equal(idOf(w.bank, last()), 'land:concrete');
  before = w.graph.started.length;
  w.events.emit(EV.LAND, { playerId: 2, local: false, x: 0, y: 0, z: -2, speed: 7.4, surface: 'concrete', hard: false });
  assert.equal(w.graph.started.length, before + 1, 'someone else: the ground only');
  assert.equal(idOf(w.bank, last()), 'land:concrete');

  w.events.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: false });
  assert.equal(idOf(w.bank, last()), 'hit:marker');
  assert.equal(last().bus, 'ui');
  w.events.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 0, headshot: true, fatal: false });
  assert.equal(idOf(w.bank, last()), 'hit:head');
  w.events.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: true });
  assert.equal(idOf(w.bank, last()), 'hit:kill', 'a kill: its one sound');
  assert.notEqual(idOf(w.bank, w.graph.started.at(-2)), 'hit:confirm', 'no drop-confirm ping with it');
  const n = w.graph.started.length;
  w.events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile' });
  assert.equal(w.graph.started.length, n, 'no second kill confirm for the same kill');

  w.events.emit(EV.PROJECTILE_BOUNCE, { projId: 1, kind: 'frag', x: 1, y: 0, z: -3, speed: 6, surface: 'metal_plate' });
  assert.equal(idOf(w.bank, last()), 'bounce:metal');
  w.events.emit(EV.FLASHED, { intensity: 0.8, duration: 3 });
  assert.deepEqual(w.calls.muffle.at(-1), [0.8, 3]);
  assert.equal(w.calls.tinnitus.length, 1);
  w.events.emit(EV.EXPLOSION, { kind: 'frag', x: 0, y: 0, z: -3, ownerId: 2, projId: 1, distance: 3 });
  assert.ok(w.calls.muffle.at(-1)[0] > 0.5, 'a frag three metres away is shell shock');
  w.events.emit(EV.EXPLOSION, { kind: 'frag', x: 0, y: 0, z: -40, ownerId: 2, projId: 2, distance: 40 });
  assert.equal(w.calls.muffle.length, 2, 'none at forty metres');

  w.events.emit(EV.UI_SOUND, { id: 'click' });
  assert.deepEqual(w.calls.ui, ['click']);
  // An equip on the Arsenal Board: the weapon's own bolt, at the interface volume; an item without one is the confirm.
  w.events.emit(EV.UI_SOUND, { id: 'equip', item: 'longbow' });
  assert.equal(idOf(w.bank, last()), 'bolt:close');
  assert.equal(last().bus, 'ui');
  w.events.emit(EV.UI_SOUND, { id: 'equip', item: 'nope' });
  assert.deepEqual(w.calls.ui, ['click', 'confirm']);
  w.events.emit(EV.COUNTDOWN, { seconds: 3, final: false });
  assert.equal(idOf(w.bank, last()), 'sting:countdown');
  assert.equal(last().bus, 'ui', 'the clock is information: interface volume, not music');
  w.events.emit(EV.SWEEP, { friendly: false });
  w.bank.buffer(w.bank.get('sting:sweep_enemy'), 0, w.graph.ac, true);
  w.events.emit(EV.SWEEP, { friendly: false });
  assert.equal(idOf(w.bank, last()), 'sting:sweep_enemy');
  assert.equal(last().bus, 'ui', 'so is the enemy recon sweep');
  w.bank.buffer(w.bank.get('sting:match_start'), 0, w.graph.ac, true); // long stings are rendered in the background
  w.events.emit(EV.APP_STATE, { state: 'live', prev: 'preround' });
  assert.equal(idOf(w.bank, last()), 'sting:match_start');
  assert.equal(last().bus, 'stings', 'a mood sting is a recorded effect on its own bus (never the Music slider)');
  w.wiring.dispose();
  const m = w.graph.started.length;
  w.events.emit(EV.COUNTDOWN, { seconds: 2, final: false });
  assert.equal(w.graph.started.length, m, 'disposed: unsubscribed');
});

test('wiring: the match-start stinger plays when the player enters play, once per match', () => {
  const w = wire();
  w.bank.buffer(w.bank.get('sting:match_start'), 0, w.graph.ac, true);
  const starts = () => w.graph.started.filter((x) => idOf(w.bank, x) === 'sting:match_start').length;
  // Quick Play into a match that is already live, or a load that outlasted the preround (the game
  // is silent while loading, so no PHASE_CHANGED is ever seen): the player enters play at once
  w.events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
  w.events.emit(EV.APP_STATE, { state: 'live', prev: 'loading' });
  assert.equal(starts(), 1, 'joined live: the match begins for this player now');
  w.events.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.equal(starts(), 1, 'once per match');
  // the results, then the next match with its preround running out in front of the player
  w.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
  w.events.emit(EV.APP_STATE, { state: 'loading', prev: 'postmatch' });
  w.events.emit(EV.APP_STATE, { state: 'preround', prev: 'loading' });
  assert.equal(starts(), 1, 'nothing while the preround counts down');
  w.events.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  w.events.emit(EV.APP_STATE, { state: 'live', prev: 'preround' });
  assert.equal(starts(), 2, 'the preround ran out: the next match begins');
  assert.equal(w.graph.started.at(-1).bus, 'stings');
});

test('wiring: the outcome\'s hit starts on the audio clock at once, never through the cue queue', () => {
  const w = wire();
  for (const id of ['sting:victory', 'sting:defeat', 'sting:draw']) w.bank.buffer(w.bank.get(id), 0, w.graph.ac, true);
  assert.ok(OUTCOME_STING_DELAY <= 0.1, 'short enough to be scheduled directly (player DIRECT_MAX)');
  for (const outcome of ['victory', 'defeat', 'draw']) {
    // The moment, not the Debrief: the result is known first (CONTRACT 7.5).
    w.events.emit(EV.MATCH_RESULT, { result: {}, outcome });
    // the queue drops a cue the frame loop reaches late (the results screen building): nothing may wait there
    assert.equal(w.player.queued(), 0, `${outcome}: not queued`);
    const s = w.graph.started.at(-1);
    assert.equal(idOf(w.bank, s), `sting:${outcome}`);
    assert.ok(Math.abs(s.when - (w.graph.ac.currentTime + OUTCOME_STING_DELAY)) < 1e-9, 'scheduled on the audio clock');
    assert.equal(s.bus, 'stings');
  }
});

test('wiring: the outcome\'s hit lands with the moment (MATCH_RESULT), once, and not again at the Debrief', () => {
  const w = wire();
  w.bank.buffer(w.bank.get('sting:victory'), 0, w.graph.ac, true);
  w.events.emit(EV.MATCH_RESULT, { result: {}, outcome: 'victory' });
  const s = w.graph.started.at(-1);
  assert.equal(idOf(w.bank, s), 'sting:victory', 'the hit at the win');
  assert.equal(s.bus, 'stings');
  const n = w.graph.started.length;
  w.events.emit(EV.MATCH_END, { result: {}, outcome: 'victory' });
  assert.equal(w.graph.started.length, n, 'not played again when the Debrief comes');
});

test('wiring: the win still lands when a victory track plays under it: the sting is the moment, the track is the bed', () => {
  const played = [];
  const music = { has: (slot) => slot === 'victory', play: (slot) => played.push(slot) };
  const w = wire({ music });
  w.bank.buffer(w.bank.get('sting:victory'), 0, w.graph.ac, true);
  w.events.emit(EV.MATCH_RESULT, { result: {}, outcome: 'victory' });
  const s = w.graph.started.at(-1);
  assert.equal(idOf(w.bank, s), 'sting:victory', 'the hit at the win is not silenced by a track');
  assert.equal(s.bus, 'stings');
});

test('wiring: KILL_STEPS are gentle: five steps up from the recorded pitch, 5 semitones at most in all', () => {
  assert.equal(KILL_STEPS.length, 5);
  assert.equal(KILL_STEPS[0], 0, 'the first kill of a life is the triangle as recorded');
  for (let k = 1; k < KILL_STEPS.length; k++) assert.ok(KILL_STEPS[k] > KILL_STEPS[k - 1], `step ${k} rises`);
  assert.ok(KILL_STEPS.at(-1) <= 5, `the top step ${KILL_STEPS.at(-1)} semitones: still the same recorded triangle`);
});

test('wiring: the hit, the headshot and the kill are three different sounds; the kill is one sound and rises with the life streak', () => {
  const w = wire();
  const t0 = w.graph.ac.currentTime;
  let n = 0;
  const since = () => {
    const out = w.graph.started.slice(n).map((x) => [idOf(w.bank, x), +x.rate.toFixed(5), +(x.when - t0).toFixed(4)]);
    n = w.graph.started.length;
    return out;
  };
  const step = (k) => +Math.pow(2, KILL_STEPS[k] / 12).toFixed(5);
  const dealt = (headshot, fatal) => w.events.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: headshot ? 0 : 1, headshot, fatal, x: 0, y: 0, z: 0 });
  dealt(false, false);
  assert.deepEqual(since(), [['hit:marker', 1, 0]]);
  dealt(true, false);
  assert.deepEqual(since(), [['hit:head', 1, 0]], 'the headshot alone, not on top of the body hit');
  dealt(false, true);
  assert.deepEqual(since(), [['hit:kill', step(0), 0]], 'a kill: its one sound (the muted triangle), never the hit, never the drop-confirm ping');
  w.tick(1.5);
  dealt(false, true);
  // a kill carries the life-streak ladder's own step as well (wave 13): the step is an accent
  // under the kill tone, and the bank picks one of its three takes
  assert.deepEqual(since(), [['hit:kill', step(1), 0], ['streak:2', 1, 0]], 'a second kill within the window: a step up, with the ladder\'s own sound');
  w.tick(1.5);
  dealt(true, true);
  assert.deepEqual(since(), [['hit:head', 1, 0], ['hit:kill', step(2), HEAD_KILL_DELAY], ['streak:3', 1, HEAD_KILL_DELAY]], 'a headshot kill: the ring, then the kill, then the ladder\'s step');
  // the ladder's own steps ride with the kills from the second on; the 6th replays step 5 a
  // semitone higher as a quiet bed under its announcer line
  const steps = ['streak:4', 'streak:5', 'streak:5'];
  let li = 0;
  for (const k of [3, 4, 4]) {
    w.tick(1);
    dealt(false, true);
    const played = since();
    assert.deepEqual(played.find((x) => x[0] === 'hit:kill')[1], step(k), `kill ${k + 1}`);
    const want = steps[li++];
    assert.ok(played.some((x) => x[0] === want), `kill ${k + 1}: the ladder's ${want} with it`);
    if (k === 4 && li === 3) {
      const six = played.find((x) => x[0] === 'streak:5');
      assert.ok(Math.abs(six[1] - Math.pow(2, 1 / 12)) < 1e-4, 'kill 6: step 5 replayed a semitone higher');
    }
  }
  w.tick(MULTIKILL_WINDOW + 0.5);
  dealt(false, true);
  assert.equal(since().find((x) => x[0] === 'hit:kill')[1], step(4), 'the multi-kill window ran out: the life goes on, so the tone stays at the top');
  w.tick(1);
  w.events.emit(EV.KILL, { killerId: 1, victimId: 3, killerRelation: 'self', victimRelation: 'hostile' });
  const frag = since();
  assert.deepEqual(frag.map((x) => x[0]), ['hit:kill', 'streak:7'], 'a kill with no hit event (a cooked frag) is confirmed the same way, with the ladder\'s step for the seventh');
  assert.ok(Number.isFinite(frag[0][1]) && frag[0][1] > 0, 'a kill event without a streak still plays at a real pitch');
  w.tick(1);
  w.events.emit(EV.LOCAL_DIED, { killerId: 3, killerName: 'X', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  since();
  dealt(false, true);
  assert.equal(since().find((x) => x[0] === 'hit:kill')[1], step(0), 'a death ends the streak');
});

test("wiring: the kill's pitch counts the life's streak (the kill event's), kills far apart too, until the local player dies", () => {
  const w = wire();
  const step = (k) => +Math.pow(2, KILL_STEPS[k] / 12).toFixed(5);
  const tone = () => +w.graph.started.filter((x) => idOf(w.bank, x) === 'hit:kill').at(-1).rate.toFixed(5);
  const tones = () => w.graph.started.filter((x) => idOf(w.bank, x) === 'hit:kill').length;
  const ping = () => w.graph.started.filter((x) => idOf(w.bank, x) === 'hit:confirm').length;
  let streak = 0;
  // As the server sends it: the fatal `hit`, then the `kill` with the killer's streak after it.
  const kill = (n = ++streak) => {
    w.events.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: true, x: 0, y: 0, z: 0 });
    w.events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', streak: n });
  };
  const slow = MULTIKILL_WINDOW + 3;
  for (const k of [0, 1, 2, 3, 4, 4, 4]) {
    w.tick(slow);
    const before = tones();
    kill();
    assert.equal(tones(), before + 1, 'one sound a kill');
    assert.equal(tone(), step(k), `kill ${streak} of the life, ${slow} s after the last: KILL_STEPS[${k}]`);
  }
  // Someone else's death, a teammate's kill, being hurt: the life and its count go on.
  w.events.emit(EV.PLAYER_DIED, { playerId: 5, local: false, killerId: 6, cause: 'kr7', headshot: false, x: 3, y: 0, z: 3, dx: 0, dz: 0 });
  w.events.emit(EV.KILL, { killerId: 6, victimId: 5, killerRelation: 'friendly', victimRelation: 'hostile', streak: 2 });
  w.events.emit(EV.LOCAL_DAMAGED, { attackerId: 3, damage: 40, health: 60, cause: 'kr7', zone: 1, sx: 5, sy: 1.5, sz: 0 });
  w.tick(30);
  kill();
  assert.equal(tone(), step(4), 'still the top step, half a minute later');

  // Only the local player's own death starts it again.
  w.events.emit(EV.LOCAL_DIED, { killerId: 3, killerName: 'X', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  w.events.emit(EV.LOCAL_SPAWNED, { x: 0, y: 0, z: 0, yaw: 0, loadout: {} });
  streak = 0;
  w.tick(1);
  kill();
  assert.equal(tone(), step(0), 'the first kill of the next life: the bottom step');
  w.tick(slow);
  kill();
  assert.equal(tone(), step(1), 'its second, however late');

  // A frag that lands after its thrower died is in no life (the server's streak 0): the next life
  // still starts at the bottom.
  w.events.emit(EV.LOCAL_DIED, { killerId: 3, killerName: 'X', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  w.tick(0.5);
  kill(0);
  assert.equal(tone(), step(0), 'a kill after the death: the bottom step');
  w.events.emit(EV.LOCAL_SPAWNED, { x: 0, y: 0, z: 0, yaw: 0, loadout: {} });
  streak = 0;
  w.tick(2);
  kill();
  assert.equal(tone(), step(0), 'the kill after the death counted in no life');

  // The server's count is the truth: a kill heard with no hit event plays the kill's own streak.
  w.tick(2);
  w.events.emit(EV.KILL, { killerId: 1, victimId: 4, killerRelation: 'self', victimRelation: 'hostile', streak: 4 });
  assert.equal(tone(), step(3), 'a kill with no hit event: its streak (4)');
  streak = 4;
  w.tick(slow);
  kill();
  assert.equal(tone(), step(4), 'and the count goes on from it');

  // A new match starts it again, with no death.
  w.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
  w.events.emit(EV.APP_STATE, { state: 'loading', prev: 'postmatch' });
  w.events.emit(EV.APP_STATE, { state: 'preround', prev: 'loading' });
  w.events.emit(EV.APP_STATE, { state: 'live', prev: 'preround' });
  streak = 0;
  w.tick(1);
  kill();
  assert.equal(tone(), step(0), 'the first kill of the next match: the bottom step');
  assert.equal(ping(), 0, 'no kill plays the drop-confirm ping');
});

test('ctx.audio keeps its public surface without Web Audio and never throws', () => {
  const audio = createAudio({ recipes: recipes() });
  for (const m of ['init', 'update', 'play', 'playUi', 'setMuffle', 'isUnlocked', 'getSoundIds', 'dispose']) assert.equal(typeof audio[m], 'function', m);
  assert.equal(audio.isUnlocked(), false);
  const ids = audio.getSoundIds();
  assert.ok(ids.includes('shot:kr7') && ids.includes('explosion:frag') && ids.includes('ui:click'));
  ids.length = 0;
  assert.ok(audio.getSoundIds().length > 150, 'callers get a copy');
  const events = createEventBus();
  audio.init({ events, settings: { get: () => undefined }, debug: { registerCommand() {}, reportError() {} } }); // Node: no AudioContext
  audio.play('shot:kr7', { x: 1, y: 2, z: 3, volume: 0.5, delay: 0.1 });
  audio.play('no:such:sound');
  audio.playUi('click');
  audio.playUi('nonsense');
  audio.setMuffle(0.7, 2);
  audio.update(0.016, { time: 1 });
  audio.onMatchStart({}, {});
  audio.onMatchEnd();
  events.emit(EV.FIRST_GESTURE, {});
  assert.equal(audio.isUnlocked(), false);
  audio.dispose();
});

test("wiring: the local knife's body hit and kill are feedback, as loud as the confirms that come with them", () => {
  // Measured as played (2026-11-22, LUFS momentary): knife:flesh -32 and knife:kill -34 as mech sounds on
  // the world bus, under the hit marker (-22) and the kill (-19) of the same blow and under every gun.
  // Now at these gains, on their own bus (foley: the Effects volume): -24 and -22.
  const mech = CATEGORY.mech.gain;
  assert.ok(Math.abs(20 * Math.log10(KNIFE_FLESH_GAIN * mech) - 20 * Math.log10(0.28) - 8) < 0.1, 'the flesh 8 dB up');
  assert.ok(KNIFE_KILL_GAIN * mech > 1 && KNIFE_KILL_GAIN * mech < 1.2, 'the shing about 11 dB up');
  const w = wire();
  const since = (n) => w.graph.started.slice(n);
  const strike = (kind = MELEE_KIND.SLASH) => {
    const k = w.graph.started.length;
    w.events.emit(EV.LOCAL_MELEE, { stage: 'start', kind, hit: HIT_KIND.NONE, surface: '' });
    w.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind, hit: HIT_KIND.PLAYER, surface: '' });
    w.events.emit(EV.MELEE, { playerId: 1, local: true, hit: HIT_KIND.PLAYER, x: 0, y: 1.5, z: -1.5, surface: '', victimId: 2, kill: true, kind });
    w.tick(0.2);
    w.graph.ac.currentTime += 0.2;
    w.clock.wall += 0.2;
    w.player.update();
    return since(k).filter((x) => idOf(w.bank, x) !== 'knife:swing' && idOf(w.bank, x) !== 'knife:stab');
  };
  const a = strike();
  assert.deepEqual(a.map((x) => idOf(w.bank, x)), ['knife:flesh', 'knife:kill']);
  assert.deepEqual(a.map((x) => x.bus), ['foley', 'foley'], 'their own bus: the Effects volume governs them');
  assert.ok(Math.abs(a[0].gain - KNIFE_FLESH_GAIN * mech) < 1e-9 && Math.abs(a[1].gain - KNIFE_KILL_GAIN * mech) < 1e-9);
  assert.equal(a[0].rate, 1, "the knife's own sound");
  // Another player's blade in a body: positional, at the category's own gain.
  const k = w.graph.started.length;
  w.events.emit(EV.MELEE, { playerId: 4, local: false, hit: HIT_KIND.PLAYER, x: 3, y: 1.5, z: -4, surface: '', victimId: 1, kill: false, kind: MELEE_KIND.SLASH });
  w.tick(0.2);
  w.graph.ac.currentTime += 0.2;
  w.clock.wall += 0.2;
  w.player.update();
  const remote = since(k).find((x) => idOf(w.bank, x) === 'knife:flesh');
  assert.equal(remote.bus, 'foley');
  assert.ok(remote.spatial, 'where it struck');
});



test('wiring (polish 3): crouch and lean are heard, quietly: gear at 0.3 on a stance change of the living, standing player, at most one per 0.25 s', () => {
  const w = wire();
  Object.assign(w.local, { alive: true, crouched: false, lean: 0, sliding: false });
  const gear = () => w.graph.started.filter((s) => idOf(w.bank, s) === 'gear');
  w.wiring.update();
  assert.equal(gear().length, 0, 'the first look is no change');
  w.player.flat(w.bank.get('gear'));
  const ref = w.graph.started.at(-1).gain;
  const base = gear().length;
  w.tick(0.5);
  w.local.crouched = true;
  w.wiring.update();
  assert.equal(gear().length, base + 1, 'crouch');
  assert.ok(Math.abs(gear().at(-1).gain / ref - STANCE_FOLEY_GAIN) < 1e-9 && STANCE_FOLEY_GAIN === 0.3, 'at 0.3: never over the footsteps');
  assert.equal(STANCE_FOLEY_GAP, 0.25, 'a quarter second apart at most (the review of polish 3)');
  assert.equal(gear().at(-1).rate, 0.9);
  assert.equal(gear().at(-1).spatial, false, 'the local player\'s own, flat');
  w.tick(0.05);
  w.local.crouched = false;
  w.wiring.update();
  assert.equal(gear().length, base + 1, 'within the gap: one sound');
  w.tick(STANCE_FOLEY_GAP);
  w.local.lean = 0.2;
  w.wiring.update();
  assert.equal(gear().length, base + 2, 'a lean leaving the centre');
  assert.equal(gear().at(-1).rate, 1.1);
  w.tick(0.5);
  w.local.lean = 1;
  w.wiring.update();
  assert.equal(gear().length, base + 2, 'the lean growing is the same side');
  w.tick(0.5);
  w.local.lean = 0;
  w.wiring.update();
  assert.equal(gear().length, base + 3, 'and back at the centre');
  // Never for the slide (its own sound) or the dead, or a spawn's reset.
  for (const [k, v] of [['sliding', true], ['alive', false]]) {
    w.tick(0.5);
    w.local[k] = v;
    w.local.crouched = !w.local.crouched;
    w.wiring.update();
    assert.equal(gear().length, base + 3, `${k}: no foley`);
    w.tick(0.5);
    w.local[k] = !v;
    w.wiring.update();
    assert.equal(gear().length, base + 3, `${k} over: what it left is no change`);
  }
});


test('coldstart: the bank\'s background render puts the menu theme last when the page is not on its way to Home (CrazyGames\' launch, a match): its 2 s of rendering went to the match load', async () => {
  // The bank renders the recipes; the client plays the recorded files (recorded or silent, never synth),
  // so the order is the bank\'s. Its queue runs on this thread in slices: the order is read from the renders.
  const order = async (opts) => {
    const rendered = [];
    const recipes = SOUND_INDEX.map((e) => ({
      ...e,
      render: (variant) => {
        if (variant === 0) rendered.push(e.id);
        return null;
      },
    }));
    const bank = createBank({ recipes });
    bank.warm(true, opts);
    for (let i = 0; i < 400 && rendered.length < recipes.length; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    bank.dispose?.();
    return rendered;
  };
  const home = await order();
  assert.ok(home.indexOf('music:menu') >= 0 && home.indexOf('music:menu') < home.findIndex((id) => id.startsWith('amb:')), 'for Home: right after the interface sounds, as before');
  const launch = await order({ menuLast: true });
  assert.equal(launch[launch.length - 1], 'music:menu', 'last of the first takes');
  assert.ok(launch.indexOf('hit:body') >= 0 || launch.some((id) => id.startsWith('hit:')));
  assert.ok(launch.findIndex((id) => id.startsWith('amb:')) < launch.indexOf('music:menu'));
});

test('coldstart wiring: the audio init asks for the menu theme last unless Home is what the page shows next (never through CrazyGames\' boot, never in a match)', async () => {
  // The real engine on the fake Web Audio context, with recipes that log their first-take render
  // order: the bank's warm() reads `menuLast` from the order the init asks it for.
  const firstTakes = async (appState, portal) => {
    const rendered = [];
    const logged = SOUND_INDEX.map((e) => ({
      ...e,
      render: (variant) => {
        if (variant === 0) rendered.push(e.id);
        return null;
      },
    }));
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const before = globalThis.window;
    globalThis.window = { AudioContext: FakeAudioContext };
    const events = createEventBus();
    const ctx = {
      events,
      settings: { get: () => undefined },
      debug: { registerCommand() {}, reportError() {} },
      app: appState === undefined ? undefined : { getState: () => appState },
      portal,
      game: { getLoadout: () => null, getLocalView: () => null, getLocalState: () => null },
      engine: null, world: null, mapDef: null,
    };
    const audio = createAudio({ recipes: logged });
    audio.init(ctx);
    try {
      events.emit(EV.FIRST_GESTURE, {});
      for (let i = 0; i < 400 && rendered.length < logged.length; i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
      return rendered;
    } finally {
      audio.dispose();
      if (had) globalThis.window = before;
      else delete globalThis.window;
    }
  };
  const menuLast = (order) => order[order.length - 1] === 'music:menu';
  for (const state of ['menu', 'lobby', undefined]) {
    const order = await firstTakes(state);
    assert.equal(menuLast(order), false, `Home is ahead (${state}): the menu theme early`);
    assert.ok(order.indexOf('music:menu') < order.findIndex((id) => id.startsWith('amb:')), `right after the interface sounds (${state})`);
  }
  for (const state of ['loading', 'preround', 'live', 'postmatch']) {
    assert.equal(menuLast(await firstTakes(state)), true, `not on the way to Home (${state}): the menu theme last`);
  }
  assert.equal(menuLast(await firstTakes('boot')), false, 'boot outside CrazyGames: Home next');
  assert.equal(menuLast(await firstTakes('boot', { name: 'crazygames' })), true, "CrazyGames' boot goes straight into a match");
});

test("wiring: a kill scored after the death (the player's frag in the air) is not heard over the killcam; without one it is", () => {
  const w = wire();
  let replay = { active: true };
  w.ctx.game.getReplay = () => replay;
  const kill = () => {
    w.graph.started.length = 0;
    w.events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', streak: 0 });
    return w.graph.started.map((s) => idOf(w.bank, s));
  };
  assert.deepEqual(kill(), [], 'nothing over the replay');
  replay = null;
  w.tick(1);
  assert.deepEqual(kill(), ['hit:kill'], 'heard without a killcam');
});
