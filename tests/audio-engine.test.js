// audio: the engine logic that needs no Web Audio: the sound bank, the player
// (mix decisions, cue queue, shot layering) against a recording fake graph,
// and the event wiring of CONTRACT 9.11 against the real event bus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { HIT_KIND, KNIFE_SLOT, MELEE_KIND, PHASE } from '../shared/constants.js';
import { MELEE, WEAPONS, meleeParams } from '../shared/weapons.js';
import { IMPACT_CLASSES, SURFACES, SURFACE_IDS } from '../shared/materials.js';
import { createShotEvent } from '../shared/simEvents.js';
import { createBank, warmRank } from '../client/src/audio/bank.js';
import { createPlayer, GROUP } from '../client/src/audio/player.js';
import { createWiring } from '../client/src/audio/wiring.js';
import { createVitals } from '../client/src/audio/vitals.js';
import { createAudio } from '../client/src/audio/index.js';
import {
  loadoutSounds, CATEGORY, distanceGain, airAbsorptionHz, OCCLUSION_GAIN, OCCLUSION_HZ, WEAPON_LEVEL, WEAPON_TAIL, PUNCH_LEVEL, tailFeed, knifeImpact, KNIFE_IMPACT, KNIFE_STAB_THRUST, KNIFE_SWING_CUT, pumpDelay, reloadTimeline,
} from '../client/src/audio/mix.js';

/** A graph that records what it is asked to start instead of making sound. */
function fakeGraph() {
  const g = {
    ac: { currentTime: 10, createBuffer: (ch, len, sr) => ({ numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, copyToChannel() {} }) },
    listenerPos: { x: 0, y: 1.6, z: 0 },
    started: [],
    released: [],
    start(buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall) {
      g.started.push({ buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall });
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

function rig(extra = {}) {
  const graph = fakeGraph();
  const bank = createBank({ useWorker: false });
  let running = true;
  const clock = { wall: 0 };
  // force: gunshots are rendered in the background in the game; here they are rendered when asked for
  const player = createPlayer({ graph, bank, isRunning: () => running, getWorld: () => extra.world || null, random: steady, force: extra.force !== false, wallClock: () => clock.wall });
  return { graph, bank, player, clock, setRunning: (v) => (running = v) };
}

test('bank: lookups, variants never repeat back to back, heavy sounds are never rendered inside a frame', () => {
  const bank = createBank({ useWorker: false });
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
  assert.equal(graph.started.length, 0, 'the first shot is skipped, not rendered inside the fire handler (and its punch with it: never a punch without its shot)');
  assert.equal(bank.get('shot:kr7').asked, true, 'and moved to the front of the render queue');
  bank.dispose();
});

test('player: own shot is the shot and the punch of the stock; its tail is the reverb every round feeds', () => {
  const { graph, player } = rig();
  player.shotLocal('kr7', 0.004);
  assert.equal(graph.started.length, 2, 'no tail voice: the shot and the punch');
  const [shot, punch] = graph.started;
  // The punch: the round felt through the stock (Call of Duty's first-person low layer), in the body, at the same moment.
  assert.equal(punch.spatial, false);
  assert.equal(punch.bus, 'body', 'felt, not heard from the room: never muffled');
  assert.equal(punch.send, 0, 'no reverb');
  assert.ok(Math.abs(punch.when - shot.when) < 1e-9, 'with the shot');
  assert.ok(Math.abs(punch.gain - CATEGORY.punch.gain * PUNCH_LEVEL.ar) < 1e-9, 'at the class level');
  assert.ok(punch.prio < CATEGORY.impact.prio && punch.prio < shot.prio, 'and in a full mix it gives way: it never takes a strip from what is heard');
  assert.equal(punch.group, GROUP.PUNCH_LOCAL);
  // Held trigger: each round's punch takes over from the last (one strip at most), a few milliseconds after it starts.
  const held = rig();
  held.player.shotLocal('kr7', 0);
  held.graph.released.length = 0;
  held.graph.ac.currentTime += WEAPONS.kr7.fireInterval;
  held.player.shotLocal('kr7', 0.004);
  const handover = held.graph.released.find((r) => r.group === GROUP.PUNCH_LOCAL);
  assert.ok(handover && handover.except === 3 && Math.abs(handover.at - held.graph.ac.currentTime - 0.004) < 1e-9 && handover.fade <= 0.02, `the last punch is let go: ${JSON.stringify(held.graph.released)}`);
  graph.released.length = 0;
  assert.ok(PUNCH_LEVEL.sniper > PUNCH_LEVEL.ar && PUNCH_LEVEL.ar > PUNCH_LEVEL.pistol, 'the long rifle hits hardest, a pistol least');
  graph.started.splice(1, 1);
  assert.equal(shot.spatial, false);
  assert.equal(shot.bus, 'weapons');
  assert.ok(Math.abs(shot.when - 10.004) < 1e-9, 'ShotEvent.delay is applied');
  assert.ok(Math.abs(shot.gain - CATEGORY.shot.gain * WEAPON_LEVEL.ar) < 1e-9);
  assert.ok(Math.abs(shot.send - CATEGORY.shot.send * WEAPON_TAIL.ar) < 1e-9, 'a single shot feeds the tail in full');
  assert.ok(shot.send > 0.4, 'and the tail is heard');
  assert.ok(shot.fall instanceof Float32Array, 'the strip can be freed when the shot is no longer heard');
  assert.equal(graph.released.length, 0, 'nothing is released or restarted by a round');
  // hold the trigger: every round feeds the same tail, each a little less, towards a steady level
  const gap = WEAPONS.kr7.fireInterval;
  for (let i = 1; i <= 24; i++) {
    graph.ac.currentTime = 10 + i * gap;
    player.shotLocal('kr7', 0.004);
  }
  const sends = graph.started.filter((x) => x.bus === 'weapons').map((x) => x.send);
  assert.equal(sends.length, 25);
  for (let i = 1; i < sends.length; i++) assert.ok(sends[i] <= sends[i - 1] + 1e-9, `round ${i} feeds no more than the one before`);
  assert.ok(sends[24] > sends[0] * 0.55 && sends[24] < sends[0] * 0.85, `sustained fire feeds ${((sends[24] / sends[0]) * 100).toFixed(0)}% per round`);
  assert.ok(Math.abs(sends[24] - sends[23]) < sends[0] * 0.01, 'and has settled');
  assert.ok(Math.abs(sends[1] / sends[0] - tailFeed(Math.exp(-gap / 0.5))) < 1e-6, 'by the rule of the mix table');
  // three seconds of silence later a shot is a single shot again
  const shots = () => graph.started.filter((x) => x.bus === 'weapons');
  graph.ac.currentTime += 3;
  player.shotLocal('kr7', 0);
  assert.ok(shots().at(-1).send > sends[0] * 0.98);
  // a long rifle wakes more of the place than a pistol
  graph.ac.currentTime += 5;
  player.shotLocal('longbow', 0);
  const rifle = shots().at(-1);
  graph.ac.currentTime += 5;
  player.shotLocal('p9', 0);
  assert.ok(rifle.send > shots().at(-1).send * 1.5);
  // Another player's shot has no punch: it is not your shoulder.
  graph.started.length = 0;
  player.shotRemote('kr7', 4, 0, 1.6, -10, 0);
  assert.ok(graph.started.every((x) => x.bus !== 'body'));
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
function wire() {
  const r = rig();
  const events = createEventBus({ onError: (err) => { throw err; } });
  const calls = { muffle: [], tinnitus: [], ui: [] };
  const local = { reloadPhase: 0, reloadEmpty: false, slot: 0, weapons: ['hammer', 'p9'] };
  const ctx = { events, world: null, game: { getLocalView: () => ({ active: true, alive: true, x: 0, y: 1.6, z: 0, health: 100 }), getLocalState: () => local } };
  const vitals = { setMuffle: (a, s) => calls.muffle.push([a, s]), tinnitus: (a, s) => calls.tinnitus.push([a, s]), reset() {} };
  let clock = 100;
  const wiring = createWiring({ ctx, bank: r.bank, player: r.player, vitals, graph: r.graph, playUi: (id) => calls.ui.push(id), now: () => clock, random: steady });
  return { ...r, events, calls, wiring, local, tick: (s) => (clock += s) };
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
  assert.deepEqual(names.slice(0, 3), ['shot:kr7', 'punch:ar', 'impact:metal']);
  assert.ok(Math.abs(w.graph.started[0].when - 10.01) < 1e-9);
  assert.ok(Math.abs(w.graph.started[1].when - 10.01) < 1e-9, 'the punch with the shot');
  assert.deepEqual([w.graph.started[2].x, w.graph.started[2].y, w.graph.started[2].z], [0, 1.2, -6]);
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
    ['metal_plate', 'knife:metal'], ['metal_corrugated', 'knife:metal'], ['painted_metal', 'knife:metal'], ['glass', 'knife:metal'],
    ['wood_planks', 'knife:wood'], ['wood_crate', 'knife:wood'], ['sandbag', 'knife:wood'], ['dirt', 'knife:wood'],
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
  // a kill the guess saw coming: the answer adds only the accent, lower, quieter and a beat later
  start();
  const blow = guess(HIT_KIND.PLAYER);
  const kill = answer(HIT_KIND.PLAYER, '', { kill: true });
  assert.deepEqual(ids(kill), ['knife:flesh']);
  assert.ok(kill[0].rate < 0.8 && kill[0].gain < blow[0].gain * 0.7 && kill[0].when > w.graph.ac.currentTime, 'the accent, not the hit again');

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
  assert.deepEqual(ids(killFix), ['knife:flesh', 'knife:flesh'], 'the body it met, and its kill');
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
  const cutIn = KNIFE_SWING_CUT - meleeParams(MELEE_KIND.SLASH).strikeDelay;
  assert.ok(cutIn > 0 && Math.abs(soon[0].when - (w.graph.ac.currentTime + cutIn)) < 1e-6, 'from the cut, not on top of it');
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
  assert.deepEqual(ids(stale), ['knife:flesh'], 'the old swing\'s kill still has its accent');
  assert.ok(stale[0].rate < 0.8, 'and nothing else');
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
  // swing has struck: no flesh on this swing, only the kill's accent, which always comes from the answer.
  const k2 = w.graph.started.length;
  w.events.emit(EV.MELEE, { playerId: 1, local: true, hit: HIT_KIND.PLAYER, x: 0, y: 1.5, z: -1.5, surface: '', victimId: 2, kill: true, kind: MELEE_KIND.SLASH });
  const accent = since(k2);
  assert.deepEqual(ids(accent), ['knife:flesh'], 'the accent only');
  assert.ok(accent[0].rate < 0.8, 'the lower, quieter accent, not a hit');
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
    metal: 'knife:metal', glass: 'knife:metal', stone: 'knife:concrete', plaster: 'knife:concrete',
    wood: 'knife:wood', dirt: 'knife:wood', sand: 'knife:wood', rubber: 'knife:wood', soft: 'knife:wood',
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
  assert.equal(new Set(SURFACE_IDS.map((id) => knifeImpact(id).id)).size, 3, 'the catalogue uses all three');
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
  assert.equal(idOf(w.bank, last()), 'hit:kill');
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
  w.events.emit(EV.COUNTDOWN, { seconds: 3, final: false });
  assert.equal(idOf(w.bank, last()), 'sting:countdown');
  assert.equal(last().bus, 'ui', 'the clock is information: interface volume, not music');
  w.events.emit(EV.SWEEP, { friendly: false });
  w.bank.buffer(w.bank.get('sting:sweep_enemy'), 0, w.graph.ac, true);
  w.events.emit(EV.SWEEP, { friendly: false });
  assert.equal(idOf(w.bank, last()), 'sting:sweep_enemy');
  assert.equal(last().bus, 'ui', 'so is the enemy recon sweep');
  w.bank.buffer(w.bank.get('sting:match_start'), 0, w.graph.ac, true); // long stings are rendered in the background
  w.events.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.equal(idOf(w.bank, last()), 'sting:match_start');
  assert.equal(last().bus, 'music', 'mood stays with the music volume');
  w.wiring.dispose();
  const m = w.graph.started.length;
  w.events.emit(EV.COUNTDOWN, { seconds: 2, final: false });
  assert.equal(w.graph.started.length, m, 'disposed: unsubscribed');
});

test('ctx.audio keeps its public surface without Web Audio and never throws', () => {
  const audio = createAudio();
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

test('bank: every own-shot punch is rendered in the background with the shots, never in a frame mid-match', () => {
  // The background queue's order: the punches right after the shots, ahead of impacts and the rest.
  assert.equal(warmRank('punch:ar'), warmRank('shot:kr7') + 1);
  assert.ok(warmRank('punch:sniper') < warmRank('impact:stone') && warmRank('punch:pistol') < warmRank('distant:kr7'));
  // A match start asks for the loadout's shots and their punches ahead of everything.
  assert.deepEqual(loadoutSounds({ primary: 'longbow', secondary: 'p9' }), ['shot:longbow', 'punch:sniper', 'shot:p9', 'punch:pistol']);
  assert.deepEqual(loadoutSounds({ primary: 'kr7', secondary: 'nope' }), ['shot:kr7', 'punch:ar']);
  assert.deepEqual(loadoutSounds(null), []);
  const bank = createBank({ useWorker: false });
  for (const id of loadoutSounds({ primary: 'hammer', secondary: 'judge' })) assert.ok(bank.get(id), `${id} is in the catalogue`);
  bank.dispose();
});
