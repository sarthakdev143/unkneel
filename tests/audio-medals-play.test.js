// audio: the medal family in play (CONTRACT 6.4 Medals, 9.11): what one kill of yours plays (one
// stinger, the best of its medals and its life streak step), the announcer only on a voiced id, the kill
// tone climbing with the LIFE streak, UNKNEELED landing on the rise stinger's hit, the barks and their
// audibility and rate, the duck of the music and the ambience (never the gunfire), and the medal reel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { MEDAL } from '../shared/constants.js';
import { createBank } from '../client/src/audio/bank.js';
import { createPlayer } from '../client/src/audio/player.js';
import { createGraph } from '../client/src/audio/graph.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { createWiring, KILL_STEPS, killStep, CONFIRM_DELAY } from '../client/src/audio/wiring.js';
import { wireMedals, MEDAL_GROUP, medalLoadOrder } from '../client/src/audio/medals.js';
import { MEDAL_FILES } from '../client/src/audio/medalFiles.js';
import {
  killMedals, barkHeard, killBarks, barkVoice, reelPlan, MEDAL_RISE_LAG, RISE_WORD_AFTER, ANNOUNCE_AFTER, DUCK, BARK_GAP, BARK_ENEMY_RANGE, REEL_SPAN,
} from '../client/src/audio/medalMix.js';

/** A graph that records what it starts, what it releases and every duck. */
function fakeGraph() {
  const g = {
    ac: { currentTime: 10, sampleRate: 48000, createBuffer: (ch, len, sr) => fakeBuffer(len, sr) },
    listenerPos: { x: 0, y: 1.6, z: 0 },
    started: [],
    released: [],
    ducks: [],
    start(buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group) {
      g.started.push({ buffer, bus, when, gain, rate, spatial, x, y, z, group });
      return g.started.length - 1;
    },
    release(idx, at, fade) {
      g.released.push({ idx, at, fade });
    },
    releaseGroup(group, at, fade) {
      g.released.push({ group, at, fade });
    },
    dropPending() {},
    releaseAll(fade) {
      g.released.push({ all: true, fade });
    },
    duck(level, hold) {
      g.ducks.push({ level, hold });
    },
  };
  return g;
}
function fakeBuffer(len = 4800, sr = 48000) {
  const data = new Float32Array(len).fill(0.1);
  return { numberOfChannels: 1, length: len, sampleRate: sr, duration: len / sr, getChannelData: () => data, copyToChannel() {} };
}

/** The family wired on a real bank and player over the fake graph; `files`: install every file at once. */
function rig({ files = true, local = 1, enemies = new Set([2, 3]), remotes = {} } = {}) {
  const graph = fakeGraph();
  const bank = createBank({ useWorker: false });
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => null, random: () => 0.5, force: true, wallClock: () => 0 });
  const events = createEventBus({ onError: (e) => { throw e; } });
  let clock = 100;
  const settings = { volVoice: 0.8, volAnnouncer: 0.8 };
  const ctx = {
    events,
    game: {
      getLocalId: () => local,
      getLocalView: () => ({ x: 0, y: 1.6, z: 0 }),
      getRemotePlayer: (id) => remotes[id] || null,
      isEnemy: (id) => enemies.has(id),
      getMatch: () => null,
    },
  };
  const on = (name, fn) => events.on(name, fn);
  const fallback = { common: bank.get('sting:score'), skill: bank.get('sting:medal'), rare: bank.get('sting:medal_big') };
  const medals = wireMedals({ on, ctx, bank, player, graph, now: () => clock, settings: () => settings, fallback, samples: { load: () => Promise.resolve() } });
  if (files) for (const id of Object.keys(MEDAL_FILES)) bank.install(id, [fakeBuffer()]);
  const idOf = (s) => {
    for (const id of Object.keys(MEDAL_FILES)) if (bank.get(id).buffers.includes(s.buffer)) return id;
    for (const id of ['sting:score', 'sting:medal', 'sting:medal_big']) if (bank.get(id).buffers.includes(s.buffer)) return id;
    return '?';
  };
  const played = () => graph.started.map(idOf);
  return { graph, bank, player, events, medals, settings, tick: (s) => (clock += s), idOf, played, stingers: () => played().filter((id) => !id.startsWith('bark:')) };
}
const myKill = (bits, streak, over = {}) => ({ killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', medals: bits, streak, ...over });

test('one kill, one stinger: the best of its medals and its streak step; the announcer only on a voiced one', () => {
  assert.deepEqual(killMedals(MEDAL.HEADSHOT | MEDAL.LONGSHOT, 1), { ids: ['longshot', 'headshot'], best: 'longshot', tier: 'common', voice: null, unkneeled: false });
  const k = killMedals(MEDAL.TRIPLE_KILL | MEDAL.HEADSHOT, 3);
  assert.equal(k.best, 'triple_kill');
  assert.equal(k.voice, 'triple_kill');
  assert.equal(killMedals(MEDAL.DOUBLE_KILL, 2).voice, null, 'DOUBLE KILL is rare but not voiced');
  assert.equal(killMedals(0, 2).best, 'streak_2');
  assert.equal(killMedals(0, 2).voice, null, 'BACK TO BACK: a stinger, no word');
  assert.equal(killMedals(0, 5).voice, 'streak_5', 'UNSTOPPABLE is spoken');
  assert.equal(killMedals(MEDAL.SHUTDOWN, 6).voice, 'shutdown', 'the best voiced word');
  assert.equal(killMedals(0, 1).best, null, 'a plain kill: nothing');

  const r = rig();
  r.events.emit(EV.KILL, myKill(MEDAL.HEADSHOT | MEDAL.LONGSHOT, 1));
  assert.deepEqual(r.played(), ['medal:longshot'], 'one stinger, no word');
  assert.deepEqual(r.graph.ducks, [], 'a common tick ducks nothing');
  r.tick(5);
  r.events.emit(EV.KILL, myKill(MEDAL.TRIPLE_KILL, 3));
  assert.deepEqual(r.played().slice(1), ['medal:triple_kill', 'voice:triple_kill']);
  const voice = r.graph.started.at(-1);
  assert.ok(Math.abs(voice.when - (r.graph.ac.currentTime + ANNOUNCE_AFTER.rare)) < 1e-9, 'the word after the stinger\'s hit, on the audio clock');
  assert.equal(r.player.queued(), 0, 'nothing waits in the queue');
  assert.deepEqual(r.graph.ducks.map((d) => d.level), [DUCK.rare.level, DUCK.announcer.level]);
  // someone else's kill, a plain one of mine: nothing of the family
  const n = r.graph.started.length;
  r.tick(5);
  r.events.emit(EV.KILL, myKill(MEDAL.TRIPLE_KILL, 3, { killerId: 3, killerRelation: 'hostile', victimId: 1, victimRelation: 'self' }));
  r.events.emit(EV.KILL, myKill(0, 1));
  assert.equal(r.graph.started.length, n);
});

test('a stinger of a higher tier replaces one still sounding; a lower one never cuts it', () => {
  const r = rig();
  r.events.emit(EV.KILL, myKill(MEDAL.HEADSHOT, 1));
  r.tick(0.08);
  r.events.emit(EV.KILL, myKill(MEDAL.DOUBLE_KILL, 2));
  assert.deepEqual(r.stingers(), ['medal:headshot', 'medal:double_kill']);
  assert.ok(r.graph.released.some((x) => x.group === MEDAL_GROUP.STINGER), 'the tick is cut for the double');
  const released = r.graph.released.length;
  r.tick(0.08);
  r.events.emit(EV.KILL, myKill(MEDAL.POINT_BLANK, 3));
  assert.ok(!r.stingers().includes('medal:point_blank'), 'a common tick never cuts the rare one');
  assert.equal(r.graph.released.length, released);
  r.tick(3);
  r.events.emit(EV.KILL, myKill(MEDAL.POINT_BLANK, 1));
  assert.equal(r.stingers().at(-1), 'medal:point_blank', 'once it has rung out the tick plays');
});

test('UNKNEELED lands on the rise stinger\'s hit, on the audio clock, with no duck of its own; its word after the beat', () => {
  const r = rig();
  const t0 = r.graph.ac.currentTime;
  r.events.emit(EV.KILL, myKill(MEDAL.UNKNEELED | MEDAL.HEADSHOT, 1));
  assert.deepEqual(r.played(), ['medal:unkneeled', 'voice:unkneeled']);
  assert.ok(Math.abs(r.graph.started[0].when - (t0 + MEDAL_RISE_LAG)) < 1e-9, 'MEDAL_RISE_LAG after now: the rise stinger plays now');
  assert.ok(Math.abs(r.graph.started[1].when - (t0 + RISE_WORD_AFTER)) < 1e-9, 'the word once the beat is over');
  assert.equal(r.player.queued(), 0, 'nothing in the queue that a late frame could drop');
  assert.ok(!r.graph.ducks.some((d) => d.level === DUCK.rare.level), 'no stinger duck: the rise holds the world itself');
  assert.equal(MEDAL_RISE_LAG, 0.3, 'sting:rise lands its hit 0.3 s in (tools/sfx/recipes.mjs)');
});

test('before the files are in, a stinger is the synthesised sting of its tier; a word stays silent', () => {
  const r = rig({ files: false });
  r.events.emit(EV.KILL, myKill(MEDAL.TRIPLE_KILL, 3));
  assert.deepEqual(r.played(), ['sting:medal_big'], 'no voice without its file');
  r.tick(5);
  r.events.emit(EV.KILL, myKill(MEDAL.REVENGE, 1));
  assert.equal(r.played().at(-1), 'sting:medal');
  assert.deepEqual(medalLoadOrder().slice(0, 1)[0].startsWith('medal:'), true, 'the stingers load first');
  assert.ok(medalLoadOrder().at(-1).startsWith('bark:'), 'the barks last');
});

test('the kill tone climbs with the LIFE streak: six kills 10 s apart keep climbing; only a death starts it again', () => {
  const graph = fakeGraph();
  const bank = createBank({ useWorker: false });
  const player = createPlayer({ graph, bank, isRunning: () => true, getWorld: () => null, random: () => 0.5, force: true, wallClock: () => 0 });
  const events = createEventBus({ onError: (e) => { throw e; } });
  let clock = 100;
  const ctx = { events, world: null, game: { getLocalView: () => ({ active: true, alive: true, x: 0, y: 1.6, z: 0, health: 100 }), getLocalState: () => ({ reloadPhase: 0, slot: 0, weapons: ['kr7', 'p9'] }) } };
  createWiring({ ctx, bank, player, vitals: { setMuffle() {}, tinnitus() {}, reset() {} }, graph, playUi() {}, now: () => clock, random: () => 0.5 });
  const confirm = bank.get('hit:confirm');
  const tones = () => graph.started.filter((s) => confirm.buffers.includes(s.buffer)).map((s) => +s.rate.toFixed(5));
  const rate = (n) => +Math.pow(2, killStep(n) / 12).toFixed(5);
  for (let n = 1; n <= 6; n++) {
    clock += 10;
    events.emit(EV.HIT_DEALT, { victimId: 2, damage: 100, zone: 1, headshot: false, fatal: true, x: 0, y: 0, z: 0 });
    events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', medals: 0, streak: n });
  }
  assert.deepEqual(tones(), [1, 2, 3, 4, 5, 6].map(rate), 'every kill of the life a step up, 10 s apart or not');
  assert.ok(tones().every((t, i, a) => i === 0 || t > a[i - 1]), 'climbing');
  assert.equal(killStep(40), KILL_STEPS.at(-1), 'capped at the top step');
  events.emit(EV.LOCAL_DIED, { killerId: 3, killerName: 'X', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  clock += 10;
  events.emit(EV.HIT_DEALT, { victimId: 2, damage: 100, zone: 1, headshot: false, fatal: true, x: 0, y: 0, z: 0 });
  assert.equal(tones().at(-1), rate(1), 'a death: from the bottom again');
  // the server's count wins: a kill whose KILL says streak 4 sets the next prediction to 5
  events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', medals: 0, streak: 4 });
  clock += 10;
  events.emit(EV.HIT_DEALT, { victimId: 2, damage: 100, zone: 1, headshot: false, fatal: true, x: 0, y: 0, z: 0 });
  assert.equal(tones().at(-1), rate(5));
  // a kill with no hit event (a cooked frag) is confirmed with its own streak
  clock += 10;
  events.emit(EV.KILL, { killerId: 1, victimId: 2, killerRelation: 'self', victimRelation: 'hostile', medals: 0, streak: 7 });
  assert.equal(tones().at(-1), rate(7));
  assert.ok(CONFIRM_DELAY > 0);
});

test('barks: your side hears every line, an enemy only a frag or a reload within 15 m; one a player per BARK_GAP', () => {
  assert.equal(barkHeard('down', 'friendly', 80), true);
  assert.equal(barkHeard('kill', 'self', 0), true);
  assert.equal(barkHeard('down', 'hostile', 3), false, 'an enemy\'s "I\'m down!" is not for you');
  assert.equal(barkHeard('frag', 'hostile', BARK_ENEMY_RANGE - 1), true);
  assert.equal(barkHeard('frag', 'hostile', BARK_ENEMY_RANGE + 1), false);
  assert.equal(barkHeard('reload', 'hostile', 10), true);
  assert.deepEqual([barkVoice(1), barkVoice(2), barkVoice(3)], ['a', 'b', 'a']);
  // "Got one!" on about one kill in three, the same on every client
  let n = 0;
  for (let k = 1; k <= 300; k++) if (killBarks(5, k)) n++;
  assert.equal(n, 100);
  assert.equal(killBarks(5, 7), killBarks(5, 7));

  const r = rig({ remotes: { 4: { x: 5, y: 0, z: 0 }, 2: { x: 30, y: 0, z: 0 } }, enemies: new Set([2]) });
  const barks = () => r.played().filter((id) => id.startsWith('bark:'));
  r.events.emit(EV.PLAYER_DOWNED, { playerId: 4, local: false, x: 5, y: 0, z: 0 });
  assert.deepEqual(barks(), ['bark:down:b'], 'a teammate goes down: heard where it is');
  assert.equal(r.graph.started.at(-1).spatial, true);
  r.tick(1);
  r.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: false, x: 5, y: 0, z: 0 });
  assert.deepEqual(barks(), ['bark:down:b'], 'the same player again inside BARK_GAP: nothing');
  r.tick(BARK_GAP);
  r.events.emit(EV.REMOTE_RELOAD, { playerId: 4, weaponId: 'kr7', empty: false, x: 5, y: 0, z: 0 });
  assert.equal(barks().at(-1), 'bark:reload:b');
  r.events.emit(EV.THROW, { playerId: 2, local: false, kind: 'frag', x: 30, y: 1, z: 0 });
  assert.equal(barks().length, 2, 'an enemy\'s frag 30 m away: not heard');
  r.events.emit(EV.THROW, { playerId: 2, local: false, kind: 'smoke', x: 3, y: 1, z: 0 });
  r.events.emit(EV.PLAYER_ROSE, { playerId: 2, local: false });
  assert.equal(barks().length, 2, 'nor its smoke, nor its rise');
  r.tick(BARK_GAP);
  r.events.emit(EV.THROW, { playerId: 2, local: false, kind: 'frag', x: 10, y: 1, z: 0 });
  assert.equal(barks().at(-1), 'bark:frag:b', 'an enemy\'s frag 10 m off: heard, information');
  // your own, flat
  r.events.emit(EV.LOCAL_RELOAD, { stage: 'start', weaponId: 'kr7', empty: false });
  assert.equal(barks().at(-1), 'bark:reload:a');
  assert.equal(r.graph.started.at(-1).spatial, false);
  assert.ok(r.graph.ducks.some((d) => d.level === DUCK.bark.level));
  // the tally (tools/bark-rate.mjs): what played, by line and by whose, and why the rest did not
  assert.deepEqual(r.medals.stats(), { barks: { down: 1, reload: 2, frag: 1 }, by: { self: 1, friendly: 2, hostile: 1 }, hushed: 0, gap: 1, unheard: 2 });
});

test('the announcer beats the barks: none starts while it speaks', () => {
  const r = rig({ remotes: { 4: { x: 5, y: 0, z: 0 } }, enemies: new Set([2]) });
  r.events.emit(EV.KILL, myKill(MEDAL.QUAD_KILL, 4));
  r.tick(0.2);
  r.events.emit(EV.PLAYER_DOWNED, { playerId: 4, local: false, x: 5, y: 0, z: 0 });
  assert.ok(!r.played().some((id) => id.startsWith('bark:')), 'hushed under the word');
  r.tick(3);
  r.events.emit(EV.PLAYER_DOWNED, { playerId: 4, local: false, x: 5, y: 0, z: 0 });
  assert.ok(r.played().some((id) => id.startsWith('bark:')));
});

test('the volume sliders: the announcer at volAnnouncer, the barks at volVoice', () => {
  const r = rig({ remotes: { 4: { x: 0, y: 0, z: 0 } } });
  r.settings.volAnnouncer = 0;
  r.events.emit(EV.KILL, myKill(MEDAL.SHUTDOWN, 1));
  assert.ok(!r.played().includes('voice:shutdown'), 'Announcer at 0: no word at all');
  assert.ok(r.played().includes('medal:shutdown'), 'the stinger still plays');
  r.settings.volAnnouncer = 0.5;
  r.tick(5);
  r.events.emit(EV.KILL, myKill(MEDAL.SHUTDOWN, 1));
  const half = r.graph.started.filter((s) => r.idOf(s) === 'voice:shutdown').at(-1);
  r.settings.volAnnouncer = 1;
  r.tick(5);
  r.events.emit(EV.KILL, myKill(MEDAL.SHUTDOWN, 1));
  const full = r.graph.started.filter((s) => r.idOf(s) === 'voice:shutdown').at(-1);
  assert.ok(Math.abs(half.gain / full.gain - 0.25) < 1e-6, 'Announcer at half: a quarter of the level');
  r.settings.volVoice = 0.5;
  r.tick(5);
  r.events.emit(EV.PLAYER_DOWNED, { playerId: 4, local: false, x: 0, y: 1.6, z: 0 });
  const bark = r.graph.started.find((s) => r.idOf(s).startsWith('bark:'));
  r.settings.volVoice = 1;
  r.tick(5);
  r.events.emit(EV.PLAYER_DOWNED, { playerId: 4, local: false, x: 0, y: 1.6, z: 0 });
  const loud = r.graph.started.filter((s) => r.idOf(s).startsWith('bark:')).at(-1);
  assert.ok(Math.abs(bark.gain / loud.gain - 0.25) < 1e-6, 'Voice at half: a quarter of the level (the square law)');
});

test('the duck: the music and the ambience pass a gain of their own; the weapons do not', () => {
  const ac = new FakeAudioContext();
  const graph = createGraph(ac, { reverb: false });
  assert.deepEqual(graph.duckState().buses.sort(), ['ambience', 'music']);
  graph.duck(0.5, 1);
  assert.equal(graph.duckState().level, 0.5);
  graph.duck(0.8, 0.2);
  assert.equal(graph.duckState().level, 0.5, 'a shallower, shorter duck keeps the deeper one');
  assert.ok(graph.duckState().until >= ac.currentTime + 1 - 1e-9);
});

test('the medal reel: the commonest first, the rarest last, every one within REEL_SPAN, each on the audio clock', () => {
  const medals = { headshot: 12, longshot: 2, revenge: 1, streak_2: 3, streak_5: 1, triple_kill: 1, unkneeled: 1, first_blood: 1 };
  const plan = reelPlan(medals);
  assert.equal(plan.length, 8);
  assert.equal(plan[0].id, 'headshot');
  assert.equal(plan.at(-1).id, 'unkneeled', 'the rarest lands last');
  assert.ok(plan.at(-1).at <= REEL_SPAN, `all landed by ${plan.at(-1).at} s`);
  assert.equal(plan[0].count, 12);
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i].at > plan[i - 1].at);
  const many = {};
  for (const id of ['headshot', 'point_blank', 'longshot', 'quick_draw', 'boom', 'first_blood', 'revenge', 'savior', 'blindside', 'no_scope', 'humiliation', 'comeback', 'buzzer_beater', 'double_kill', 'triple_kill', 'quad_kill', 'massacre', 'shutdown', 'unkneeled', 'streak_2', 'streak_3', 'streak_4', 'streak_5']) many[id] = 1;
  assert.ok(reelPlan(many).at(-1).at <= REEL_SPAN, 'twenty-three of them still inside the span');
  assert.deepEqual(reelPlan({}), []);

  const r = rig();
  const t0 = r.graph.ac.currentTime;
  const last = r.medals.playReel(medals);
  assert.equal(last, plan.at(-1).at);
  assert.equal(r.player.queued(), 0, 'nothing in the queue');
  assert.deepEqual(r.played(), plan.map((p) => `medal:${p.id}`));
  assert.ok(Math.abs(r.graph.started.at(-1).when - (t0 + plan.at(-1).at)) < 1e-9);
  assert.equal(r.graph.started.at(-1).group, MEDAL_GROUP.REEL + 1, 'the last rings out on its own group');
  r.medals.stopReel();
  assert.ok(r.graph.released.some((x) => x.group === MEDAL_GROUP.REEL), 'skipped: what sounds is let go');
});
