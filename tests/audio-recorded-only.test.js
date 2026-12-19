// audio: the ids that play a recording or nothing (CONTRACT 9.11, client/src/audio/recordedOnly.js).
// Where the recorded files can be fetched, their recipes never sound: silent until the file is decoded,
// silent when it cannot be had. They load after the guns (fight sounds) or for the map that is loaded
// (the place), and a looping bed or emitter loops between the loop points its table entry names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBank } from '../client/src/audio/bank.js';
import { createRecipeBank, recipes } from '../client/src/audio/synth/recipes.js';
import { createSamples, frontSampleIds, sampleOrder, mapSampleIds } from '../client/src/audio/samples.js';
import { RECORDED_ONLY, AFTER_GUNS, PER_MAP, CUT_IDS, WORLD_COMBAT_IDS, WORLD_AMBIENCE_IDS, FOLEY_IDS, GRAVEYARD_AUDIO_IDS } from '../client/src/audio/recordedOnly.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { EV, createEventBus } from '../shared/events.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { createAudio } from '../client/src/audio/index.js';

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const has = (rec) => rec.buffers.some(Boolean) || rec.data.some(Boolean);

function fakeAc() {
  return new FakeAudioContext();
}
function buf(ac, n = 4800, value = 0.3) {
  const b = ac.createBuffer(1, n, 48000);
  b.getChannelData(0).fill(value);
  return b;
}

test('recorded-only: the world block names its 68 ids once each, every one a catalogue id; the cut ones say why', () => {
  const ids = new Set(buildCatalogue().map((e) => e.id));
  const all = [...WORLD_COMBAT_IDS, ...WORLD_AMBIENCE_IDS];
  assert.equal(all.length, 68);
  assert.equal(new Set(all).size, 68, 'each once');
  for (const id of all) assert.ok(ids.has(id), `${id} is a catalogue id`);
  // the gate holds this block and the foley's (rec-foley), and nothing else; the two never share an id
  for (const id of FOLEY_IDS) assert.ok(!all.includes(id), id);
  assert.deepEqual([...RECORDED_ONLY].sort(), [...all, ...FOLEY_IDS].sort());
  assert.deepEqual([...AFTER_GUNS], [...WORLD_COMBAT_IDS]);
  // The place's sounds plus Graveyard's baked cues, which load only with the Graveyard map.
  assert.deepEqual([...PER_MAP].sort(), [...WORLD_AMBIENCE_IDS, ...GRAVEYARD_AUDIO_IDS].sort());
  assert.ok(GRAVEYARD_AUDIO_IDS.includes('amb:graveyard') && GRAVEYARD_AUDIO_IDS.includes('zmb:nuke_blast'));
  for (const [id, why] of Object.entries(CUT_IDS)) {
    assert.ok(RECORDED_ONLY.has(id), `${id}: a cut id is silent, never synthesised`);
    assert.ok(typeof why === 'string' && why.length >= 20, `${id}: the cut says why`);
  }
});

test('bank: a silent id never renders its recipe, on demand, forced, queued or released; installed files play', async () => {
  const ac = fakeAc();
  const bank = createRecipeBank({ deferred: ['impact:metal', 'amb:wind'], silent: ['impact:metal', 'amb:wind', 'tinnitus'] });
  const metal = bank.get('impact:metal');
  const wind = bank.get('amb:wind');
  const tinnitus = bank.get('tinnitus');
  assert.equal(bank.buffer(metal, 0, ac), null, 'a light sound is not rendered on demand');
  assert.equal(bank.buffer(metal, 0, ac, true), null, 'not even forced (the loops force their beds)');
  assert.equal(bank.buffer(tinnitus, 0, ac), null, 'a heavy one is not queued either');
  let told = 0;
  bank.whenReady('impact:metal', () => told++);
  bank.warm(true);
  bank.prioritise(['amb:wind', 'impact:metal', 'tinnitus', 'ui:click']);
  for (let i = 0; i < 40 && !has(bank.get('ui:click')); i++) await settle(25);
  assert.ok(has(bank.get('ui:click')), 'the queue ran');
  await settle(200);
  for (const r of [metal, wind, tinnitus]) assert.equal(has(r), false, `${r.id}: nothing rendered`);
  assert.equal(bank.readyVariant(metal), -1);
  bank.release('impact:metal');
  await settle(150);
  assert.equal(has(metal), false, 'a file that failed leaves it silent, not synthesised');
  assert.equal(bank.buffer(metal, bank.pickVariant(metal, 0.3), ac), null);
  assert.equal(told, 0);
  const files = [buf(ac), buf(ac, 2400)];
  assert.equal(bank.install('impact:metal', files), true);
  assert.equal(told, 1, 'whoever waited is told');
  assert.ok(files.includes(bank.buffer(metal, bank.pickVariant(metal, 0.7), ac)), 'the recording plays');
  bank.dispose();
});

test('bank: without a silent list every recipe still plays (Node, a browser that cannot fetch)', () => {
  const ac = fakeAc();
  const bank = createRecipeBank();
  assert.ok(bank.buffer(bank.get('impact:metal'), 0, ac), 'the synthesised impact');
  bank.dispose();
});

const TABLE = Object.freeze({
  'shot:kr7': { files: ['k1'], v: 'a' },
  'shot:p9': { files: ['p1'], v: 'a' },
  'ui:click': { files: ['c1'], v: 'a' },
  'hit:marker': { files: ['m1'], v: 'a' },
  crack: { files: ['cr1'], v: 'a' },
  'impact:metal': { files: ['im1'], v: 'a' },
  'amb:harbour': { files: ['h1'], v: 'a', loop: [0.1, 32.1] },
  'amb:wind': { files: ['w1'], v: 'a', loop: [0.1, 31.1] },
  'amb:desert': { files: ['d1'], v: 'a', loop: [0.1, 30.1] },
  'amb:gull': { files: ['g1'], v: 'a' },
});

test('samples: the loading tiers: the loadout\'s guns, the interface and hits, the other guns, the fight\'s world sounds; the place only per map', () => {
  const front = frontSampleIds(TABLE);
  assert.deepEqual(front, ['ui:click', 'hit:marker']);
  assert.deepEqual(sampleOrder(['p9'], TABLE), ['shot:p9', 'ui:click', 'hit:marker', 'shot:kr7', 'crack', 'impact:metal']);
  for (const id of sampleOrder([], TABLE)) assert.ok(!PER_MAP.has(id), `${id} waits for its map`);
  assert.deepEqual(mapSampleIds(['amb:harbour', 'amb:wind', 'amb:room', 'amb:gull', 'nope', 'amb:harbour'], TABLE), ['amb:harbour', 'amb:wind', 'amb:gull'], 'what the map wants and has, once');
});

test('samples: a file\'s loop points reach the bank', async () => {
  const ac = fakeAc();
  ac.decodeAudioData = () => Promise.resolve(buf(ac, 48000 * 33));
  const bank = createRecipeBank({ deferred: ['amb:wind'], silent: ['amb:wind'] });
  const s = createSamples({ ac, bank, table: TABLE, fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }), canPlayType: () => 'probably' });
  await s.load(['amb:wind']);
  assert.deepEqual(bank.get('amb:wind').loop, [0.1, 31.1]);
});

/** An engine on the fake context with recorded files from `fetchImpl` and the table given. */
function engine(fetchImpl, { table = TABLE, files = true, retryMs = 10 } = {}) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData() {
    return Promise.resolve(buf(this, 48000 * 33));
  };
  const events = createEventBus({ onError: (err) => { throw err; } });
  const commands = {};
  const errors = [];
  let appState = 'menu';
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: (name, fn) => (commands[name] = fn), reportError: (who, err) => errors.push(err) },
    app: { getState: () => appState, getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio(files ? { fetchImpl, canPlayType: () => 'probably', idleMs: 60000, table, retryMs } : { recipes: recipes() });
  audio.init(ctx);
  const ac = FakeAudioContext.last;
  const restore = () => {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  };
  return { audio, events, commands, errors, ac, restore, setAppState: (s) => { appState = s; } };
}
const harbourMap = { lighting: { ambience: 'harbour' }, props: [] };

test('engine: every id is silent until its file is decoded (a recorded-only one, a gun, a click alike), and one without a file for good', { timeout: 20000 }, async () => {
  /** @type {Array<() => void>} */
  const held = [];
  const urls = [];
  const e = engine((url) => {
    urls.push(url);
    return new Promise((resolve) => held.push(() => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
  });
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    await settle();
    e.ac.state = 'running';
    const before = e.ac.sources.length;
    e.audio.play('impact:metal', { x: 1, y: 1, z: -3 });
    e.audio.play('crack', { x: 1, y: 1, z: -2 });
    e.audio.play('amb:gull', { x: 60, y: 10, z: 0 });
    e.audio.play('tinnitus');
    await settle(200);
    e.audio.play('impact:metal', { x: 1, y: 1, z: -3 });
    e.audio.play('tinnitus');
    assert.equal(e.ac.sources.length, before, 'nothing synthesised sounded for them');
    e.audio.play('ui:click');
    e.audio.play('shot:kr7');
    assert.equal(e.ac.sources.length, before, 'nor did a click or a shot: the game has no recipe to fall back to');
    while (held.length) held.shift()();
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.loading > 0; i++) {
      await settle(10);
      while (held.length) held.shift()();
    }
    e.audio.play('impact:metal', { x: 1, y: 1, z: -3 });
    assert.equal(e.ac.sources.length, before + 1, 'the recording plays once decoded');
    assert.equal(e.ac.sources.at(-1).buffer.length, 48000 * 33);
    e.audio.play('tinnitus');
    assert.equal(e.ac.sources.length, before + 1, 'an id without a file (a cut, or not built) never sounds');
    assert.deepEqual(e.errors, []);
  } finally {
    e.restore();
  }
});

test('engine: without fetchable files the recorded-only ids play their recipes (Node and the dev tools hear them)', () => {
  const e = engine(null, { files: false });
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    e.ac.state = 'running';
    const before = e.ac.sources.length;
    e.audio.play('impact:metal', { x: 1, y: 1, z: -3 });
    assert.equal(e.ac.sources.length, before + 1);
  } finally {
    e.restore();
  }
});

test('engine: the map\'s ambience loads when its world does, after the rest, and only that map\'s; its bed loops between its loop points', async () => {
  const urls = [];
  const e = engine(async (u) => {
    urls.push(u.split('?')[0]);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  try {
    e.events.emit(EV.WORLD_LOADED, { mapDef: harbourMap });
    await settle();
    assert.equal(urls.length, 0, 'nothing before the first gesture');
    e.events.emit(EV.FIRST_GESTURE, {});
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.loading > 0; i++) await settle(10);
    await settle();
    const names = urls.map((u) => u.replace(/^audio\/|\.webm$/g, ''));
    assert.deepEqual(names, ['k1', 'p1', 'c1', 'm1', 'cr1', 'im1', 'h1', 'w1', 'g1'], 'the harbour\'s bed, wind and gull last; no desert');
    e.ac.state = 'running';
    e.events.emit(EV.APP_STATE, { state: 'live', prev: 'loading' });
    for (let i = 0; i < 12; i++) e.audio.update(0.25, { now: 1000 + i * 250 });
    const bed = e.ac.sources.find((s) => s.loop && s.buffer && s.loopEnd === 32.1);
    assert.ok(bed, 'the harbour bed loops');
    assert.equal(bed.loopStart, 0.1);
    assert.ok(bed.offset >= 0.1 && bed.offset < 32.1, `it starts inside its loop (${bed.offset})`);
    e.events.emit(EV.WORLD_UNLOADED, {});
    e.events.emit(EV.WORLD_LOADED, { mapDef: { lighting: { ambience: 'desert' }, props: [] } });
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.loading > 0; i++) await settle(10);
    await settle();
    assert.equal(urls.at(-1), 'audio/d1.webm', 'a new map loads its own');
    assert.deepEqual(e.errors, []);
  } finally {
    e.restore();
  }
});

const LOAD_FAILED_TEXT = "Some sounds couldn't load — they will be silent this session.";
const failingFetch = async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(8) });
const okFetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
/** One-id tables for the toast tests: the whole load is a single id's attempts. */
const ONE_ID = Object.freeze({ 'ui:click': { files: ['c1'], v: 'a' } });
const TWO_ID = Object.freeze({ 'ui:click': { files: ['c1'], v: 'a' }, 'ui:hover': { files: ['h1'], v: 'a' } });
const statsOf = (e) => e.commands['audio.stats']().samples;
async function pollUntil(pred, tries = 300) {
  for (let i = 0; i < tries; i++) {
    if (pred()) return true;
    await settle(10);
  }
  return pred();
}

test('engine: a load that settles with failures raises one player-facing toast for the session, never per failure', async () => {
  const e = engine(failingFetch, { retryMs: 150 });
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.ok(await pollUntil(() => statsOf(e).failed > 0), 'the first attempts did fail');
    assert.ok(statsOf(e).retrying > 0, 'a retry is still pending for the failed ids');
    assert.deepEqual(toasts, [], 'no toast while the loader\'s own retries may still recover them');
    assert.ok(await pollUntil(() => statsOf(e).failed > 0 && statsOf(e).retrying === 0), 'the retries did exhaust');
    await settle(50);
    assert.ok(e.commands['audio.stats']().samples.failed > 0, 'the fake load did fail');
    assert.ok(e.errors.length > 0, 'the debug reportError path still fires');
    assert.deepEqual(toasts, [{ text: LOAD_FAILED_TEXT, kind: 'warn', ms: 6000 }], 'one warn toast, not debug-gated');
    // A second failed settle (a match asking for its guns again) must not repeat it.
    e.events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.loading > 0; i++) await settle(10);
    await settle(50);
    assert.equal(toasts.length, 1, 'once per session, never per id or per settle');
  } finally {
    e.restore();
  }
});

test('engine: a load with no failures raises no toast', async () => {
  const e = engine(okFetch);
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.loading > 0; i++) await settle(10);
    await settle(50);
    assert.equal(e.commands['audio.stats']().samples.failed, 0);
    assert.deepEqual(toasts, []);
  } finally {
    e.restore();
  }
});

test('engine: a failure settling while live is held to the next app state, then shown once', async () => {
  const e = engine(failingFetch, { retryMs: 150 });
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.setAppState('live');
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.ok(await pollUntil(() => statsOf(e).failed > 0 && statsOf(e).retrying === 0), 'the retries exhaust while live');
    await settle(50);
    assert.ok(e.commands['audio.stats']().samples.failed > 0);
    assert.deepEqual(toasts, [], 'nothing over a firefight');
    e.setAppState('postmatch');
    e.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
    await settle(10);
    assert.deepEqual(toasts, [{ text: LOAD_FAILED_TEXT, kind: 'warn', ms: 6000 }]);
  } finally {
    e.restore();
  }
});

test('engine: a failed first attempt that a retry recovers raises no toast', async () => {
  let calls = 0;
  // both formats of the first attempt fail (2 calls); the retry's first format lands it
  const flakyFetch = async () => (++calls <= 2 ? { ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(8) } : okFetch());
  const e = engine(flakyFetch, { table: ONE_ID, retryMs: 200 });
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.ok(await pollUntil(() => statsOf(e).failed > 0), 'the first attempt did fail');
    assert.ok(statsOf(e).retrying > 0, 'its retry is scheduled');
    assert.deepEqual(toasts, [], 'nothing promised while recovery is still scheduled');
    assert.ok(await pollUntil(() => statsOf(e).failed === 0 && statsOf(e).ready === 1), 'the retry recovered the id');
    await settle(50);
    assert.deepEqual(toasts, [], 'recovered: no session-silence toast was ever owed');
  } finally {
    e.restore();
  }
});

test('engine: a final failure behind a recovering retry is toasted when the retry lands, not lost', async () => {
  // c1 (id A) fails at once and exhausts (~2 retry gaps). h1 (id B) fails its first attempt
  // slowly (80 ms a format), so at A's exhaustion B is failed-with-retry-pending; B's timer
  // retry then succeeds with no caller-side load() promise left to re-check from.
  let h1Calls = 0;
  const mixedFetch = async (url) => {
    if (url.includes('c1.')) return failingFetch();
    h1Calls++;
    await settle(80);
    return h1Calls <= 2 ? { ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(8) } : okFetch();
  };
  const e = engine(mixedFetch, { table: TWO_ID, retryMs: 100 });
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.ok(await pollUntil(() => statsOf(e).failed === 2 && statsOf(e).retrying === 1), 'A final-failed while B still has its retry coming');
    assert.deepEqual(toasts, [], 'no toast while B may still recover');
    assert.ok(await pollUntil(() => statsOf(e).ready === 1), 'B recovered on its timer retry');
    await settle(50);
    assert.equal(statsOf(e).failed, 1, 'only A remains failed');
    assert.equal(statsOf(e).retrying, 0);
    assert.deepEqual(toasts, [{ text: LOAD_FAILED_TEXT, kind: 'warn', ms: 6000 }], 'exactly one toast, raised by the recovery settle');
  } finally {
    e.restore();
  }
});

test('engine: retries exhausted raises the toast exactly once', async () => {
  const e = engine(failingFetch, { table: ONE_ID, retryMs: 150 });
  const toasts = [];
  e.events.on(EV.TOAST, (p) => toasts.push(p));
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    assert.ok(await pollUntil(() => statsOf(e).failed > 0), 'the first attempt did fail');
    assert.deepEqual(toasts, [], 'still silent while retries remain');
    assert.ok(await pollUntil(() => statsOf(e).failed > 0 && statsOf(e).retrying === 0), 'no retry remains pending');
    await settle(50);
    assert.deepEqual(toasts, [{ text: LOAD_FAILED_TEXT, kind: 'warn', ms: 6000 }], 'one toast, only once the failure is final');
  } finally {
    e.restore();
  }
});

