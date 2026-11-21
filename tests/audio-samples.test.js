// audio: the recorded sounds (CONTRACT 9.11). The shipped files and their table
// (client/src/audio/sampleFiles.js, written by tools/sfx/build.mjs), their licences, the
// targets of the hit, headshot and kill sounds, and the loader that fetches, decodes and installs
// them into the sound bank with the synthesised recipe as the fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEAPON_LIST } from '../shared/weapons.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { createSamples, frontSampleIds, gunSampleIds, pickFormat, trimLead, LEAD_TRIM_SECONDS } from '../client/src/audio/samples.js';
import { createBank } from '../client/src/audio/bank.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { EV, createEventBus } from '../shared/events.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { createAudio } from '../client/src/audio/index.js';
import { CONFIRM_DELAY } from '../client/src/audio/wiring.js';
import { SOUND_CHECK } from '../client/src/ui/shell/settingsModel.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const GUNS = WEAPON_LIST.filter((w) => w.soundClass);
/** Both formats together, and what one browser downloads (one format). */
const BUDGET_ALL = 1.2 * 1024 * 1024;
const BUDGET_ONE = 512 * 1024;

test('samples: every gun, the hit feedback, the stingers and the interface have recorded files', () => {
  assert.equal(GUNS.length, 8);
  for (const w of GUNS) {
    const e = SAMPLE_FILES[`shot:${w.id}`];
    assert.ok(e, `${w.name} has its own recorded shot`);
    assert.ok(e.files.length >= 2, `${w.name}: at least two takes or variants`);
  }
  for (const id of ['hit:marker', 'hit:head', 'hit:kill', 'hit:confirm', 'sting:match_start', 'sting:victory', 'sting:defeat', 'ui:levelup', 'ui:hover', 'ui:click', 'ui:back', 'ui:error']) {
    assert.ok(SAMPLE_FILES[id], id);
  }
  const ids = new Set(buildCatalogue().map((e) => e.id));
  for (const id of Object.keys(SAMPLE_FILES)) assert.ok(ids.has(id), `${id} keeps a synthesised fallback`);
  // eight different firearms: no two guns share a source recording for their report
  const reports = GUNS.map((w) => SAMPLE_FILES[`shot:${w.id}`].sources[0]);
  assert.equal(new Set(reports).size, 8, 'one recording per gun');
});

test('samples: every listed file ships in both formats, stamped by its bytes, within the size budget', () => {
  let all = 0;
  let webm = 0;
  const listed = new Set();
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    const hash = createHash('sha1');
    let bytes = 0;
    for (const f of e.files) {
      for (const ext of ['webm', 'mp3']) {
        const p = join(AUDIO, `${f}.${ext}`);
        assert.ok(existsSync(p), `${f}.${ext}`);
        const buf = readFileSync(p);
        hash.update(buf);
        bytes += buf.length;
        if (ext === 'webm') {
          webm += buf.length;
          assert.equal(buf.readUInt32BE(0), 0x1a45dfa3, `${f}.webm is a WebM (EBML) file`);
        } else {
          assert.ok(buf.toString('latin1', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0), `${f}.mp3 is an MP3`);
        }
        listed.add(`${f}.${ext}`);
      }
    }
    assert.equal(bytes, e.bytes, `${id}: the table's size is the files' size`);
    assert.equal(hash.digest('hex').slice(0, 10), e.v, `${id}: its version stamp matches its bytes (rebuild with tools/sfx/build.mjs)`);
    all += bytes;
  }
  for (const f of readdirSync(AUDIO)) {
    if (/\.(webm|mp3|ogg|wav|opus|m4a)$/.test(f)) assert.ok(listed.has(f), `${f} is not in the table`);
  }
  assert.ok(all <= BUDGET_ALL, `all files ${all} B within ${BUDGET_ALL}`);
  assert.ok(webm <= BUDGET_ONE, `what a browser downloads (${webm} B) within ${BUDGET_ONE}`);
  for (const f of readdirSync(AUDIO)) assert.ok(statSync(join(AUDIO, f)).size > 0);
});

test('samples: LICENSES.md names every source with its page, author and a CC0 licence', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const used = new Set(Object.values(SAMPLE_FILES).flatMap((e) => e.sources));
  for (const key of used) {
    const s = SOURCES[key];
    assert.ok(s, `source ${key} is described in tools/sfx/sources.mjs`);
    assert.match(s.url, /^https:\/\/(freesound\.org\/people\/[^/]+\/sounds\/\d+\/|kenney\.nl\/assets\/[a-z-]+)$/, key);
    assert.match(s.licence, /^CC0 1\.0 /, `${key}: CC0 only`);
    const row = md.split('\n').find((l) => l.startsWith(`| ${key} |`));
    assert.ok(row, `${key} has a row`);
    assert.ok(row.includes(s.url) && row.includes(s.author) && row.includes('CC0'), `${key}: page, author and licence`);
  }
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    assert.ok(md.includes(`\`${id}\``), `${id} is listed`);
    for (const f of e.files) assert.ok(md.includes(f), f);
  }
  assert.doesNotMatch(md, /CC[- ]BY|Attribution 3|Attribution 4|NonCommercial/i, 'nothing that needs attribution or forbids commercial use');
});

test('samples: the hit, the headshot and the kill meet their targets (docs: sound-targets)', () => {
  const body = SAMPLE_FILES['hit:marker'];
  const head = SAMPLE_FILES['hit:head'];
  const kill = SAMPLE_FILES['hit:kill'];
  const tone = SAMPLE_FILES['hit:confirm'];
  assert.ok(body.ms <= 160, `body hit ${body.ms} ms: short and dry`);
  assert.ok(body.hz >= 900 && body.hz <= 2600, `body hit centroid ${body.hz} Hz: low-mid`);
  assert.ok(head.ms >= 120 && head.ms <= 450, `headshot ${head.ms} ms: a ring`);
  assert.ok(head.hz >= 3500 && head.hz >= body.hz * 1.6, `headshot centroid ${head.hz} Hz: the brightest`);
  assert.ok(kill.ms >= 350 && kill.ms <= 1000, `kill ${kill.ms} ms: with a tail`);
  assert.ok(kill.hz <= 1500 && kill.hz < body.hz, `kill centroid ${kill.hz} Hz: deeper than the hit`);
  assert.ok(tone.ms >= 350, `the kill's tone rings ${tone.ms} ms`);
  // no shared layer: the three are made from different recordings
  const [b, hd, k] = [body, head, kill].map((e) => new Set(e.sources));
  for (const s of b) assert.ok(!hd.has(s) && !k.has(s), `${s} is in the body hit only`);
  for (const s of hd) assert.ok(!k.has(s), `${s} is in the headshot only`);
  for (const [id, lo, hi] of [['sting:match_start', 1000, 2600], ['sting:victory', 2000, 4000], ['sting:defeat', 2000, 4000], ['ui:levelup', 300, 1500]]) {
    const e = SAMPLE_FILES[id];
    assert.ok(e.ms >= lo && e.ms <= hi, `${id}: ${e.ms} ms within ${lo}..${hi}`);
  }
});

test('samples: nothing that matters lives only under 200 Hz (a laptop speaker would lose it)', () => {
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    assert.equal(typeof e.hp200, 'number', id);
    assert.ok(e.hp200 <= 6, `${id} loses ${e.hp200} dB through a 200 Hz high-pass`);
  }
});

test('samples: the front ids are everything but the guns; the guns load the loadout first', () => {
  const front = frontSampleIds();
  assert.ok(front.includes('ui:click') && front.includes('hit:head') && front.includes('sting:victory'));
  assert.ok(!front.some((id) => id.startsWith('shot:')));
  const guns = gunSampleIds(['bulwark', 'judge', 'nope']);
  assert.deepEqual(guns.slice(0, 2), ['shot:bulwark', 'shot:judge']);
  assert.equal(guns.length, 8);
  assert.equal(new Set(guns).size, 8);
});

test('samples: Opus in WebM where the browser plays it, else MP3', () => {
  assert.equal(pickFormat((t) => (t.includes('webm') ? 'probably' : '')), 'webm');
  assert.equal(pickFormat((t) => (t.includes('webm') ? 'maybe' : '')), 'webm');
  assert.equal(pickFormat(() => ''), 'mp3');
  assert.equal(pickFormat(null), 'mp3');
  assert.equal(pickFormat(() => {
    throw new Error('no media');
  }), 'mp3');
});

/** A context that decodes "files" whose bytes say how many samples of leading silence they have. */
function fakeAc({ failExt = [] } = {}) {
  const made = [];
  const ac = {
    sampleRate: 48000,
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const b = { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src.subarray(0, length)) };
      made.push(b);
      return b;
    },
    decodeAudioData(data) {
      const view = new Uint8Array(data);
      const ext = String.fromCharCode(...view.slice(0, 4)).trim();
      if (failExt.includes(ext)) return Promise.reject(new Error(`cannot decode ${ext}`));
      const lead = view[4] * 256 + view[5];
      const buf = ac.createBuffer(1, lead + 4800, 48000);
      const ch = buf.getChannelData(0);
      for (let i = lead; i < ch.length; i++) ch[i] = Math.sin(i) * 0.5;
      return Promise.resolve(buf);
    },
  };
  return { ac, made };
}
const TABLE = Object.freeze({
  'ui:click': { files: ['ui-click-1', 'ui-click-2'], v: 'aaa' },
  'shot:kr7': { files: ['shot-kr7-1', 'shot-kr7-2', 'shot-kr7-3'], v: 'bbb' },
});
function fakeFetch({ lead = 0, missing = [] } = {}) {
  const urls = [];
  const fn = async (url) => {
    urls.push(url);
    if (missing.some((m) => url.includes(m))) return { ok: false, status: 404 };
    const ext = url.split('?')[0].split('.').pop().padEnd(4, ' ');
    const bytes = new Uint8Array([...ext].map((c) => c.charCodeAt(0)).concat([lead >> 8, lead & 255]));
    return { ok: true, arrayBuffer: async () => bytes.buffer };
  };
  return { fn, urls };
}

test('samples: files are fetched with their stamp, decoded and installed as the id\'s variants', async () => {
  const { ac } = fakeAc();
  const bank = createBank({ useWorker: false, deferred: Object.keys(TABLE) });
  const f = fakeFetch();
  const s = createSamples({ ac, bank, table: TABLE, fetchImpl: f.fn, canPlayType: () => 'probably' });
  assert.equal(s.format, 'webm');
  await s.load(['shot:kr7', 'ui:click', 'nope']);
  assert.deepEqual(f.urls, ['audio/shot-kr7-1.webm?v=bbb', 'audio/shot-kr7-2.webm?v=bbb', 'audio/shot-kr7-3.webm?v=bbb', 'audio/ui-click-1.webm?v=aaa', 'audio/ui-click-2.webm?v=aaa'], 'in order, one at a time');
  const rec = bank.get('shot:kr7');
  assert.equal(rec.sampled, true);
  assert.equal(rec.variants, 3);
  assert.equal(rec.deferred, false);
  assert.ok(rec.fall.every((t) => t instanceof Float32Array), 'each file has its fall table (the strip is freed when it is inaudible)');
  const seen = new Set();
  for (let i = 0; i < 12; i++) seen.add(bank.buffer(rec, bank.pickVariant(rec, (i * 0.37) % 1), ac));
  assert.equal(seen.size, 3, 'the three files are the variants');
  assert.equal(s.state('shot:kr7'), 'ready');
  await s.load(['shot:kr7']);
  assert.equal(f.urls.length, 5, 'loaded once');
  assert.deepEqual(s.stats(), { ready: 2, loading: 0, failed: 0, total: 2, format: 'webm' });
});

test('samples: a file Opus cannot give falls back to the MP3; with neither, the recipe takes over', async () => {
  const { ac } = fakeAc({ failExt: ['webm'] });
  const bank = createBank({ useWorker: false, deferred: Object.keys(TABLE) });
  const errors = [];
  const f = fakeFetch({ missing: ['ui-click-2.mp3'] });
  const s = createSamples({ ac, bank, table: TABLE, fetchImpl: f.fn, canPlayType: () => 'probably', onError: (e) => errors.push(e) });
  await s.load(['shot:kr7', 'ui:click']);
  assert.equal(s.state('shot:kr7'), 'ready', 'the MP3 copies decoded');
  assert.ok(f.urls.includes('audio/shot-kr7-1.mp3?v=bbb'));
  assert.equal(s.state('ui:click'), 'failed');
  const click = bank.get('ui:click');
  assert.equal(click.sampled, false);
  assert.equal(click.deferred, false, 'released: the synthesised click is rendered again');
  assert.equal(errors.length, 1, 'one report for the id that has nothing');
  // a browser that never plays WebM fetches only the MP3s
  const g = fakeFetch();
  const bank2 = createBank({ useWorker: false, deferred: Object.keys(TABLE) });
  const s2 = createSamples({ ac: fakeAc().ac, bank: bank2, table: TABLE, fetchImpl: g.fn, canPlayType: () => '' });
  await s2.load(['ui:click']);
  assert.deepEqual(g.urls, ['audio/ui-click-1.mp3?v=aaa', 'audio/ui-click-2.mp3?v=aaa']);
});

test('samples: a decoder\'s leading silence (MP3 priming) is cut; a file that starts on time is left alone', () => {
  const { ac } = fakeAc();
  const mk = (lead) => {
    const b = ac.createBuffer(2, lead + 1000, 48000);
    for (let c = 0; c < 2; c++) for (let i = lead; i < lead + 1000; i++) b.getChannelData(c)[i] = 0.5;
    return b;
  };
  const late = mk(1105);
  const cut = trimLead(ac, late);
  assert.notEqual(cut, late);
  assert.equal(cut.length, 1000 + 48, 'starts 1 ms before the attack');
  assert.equal(cut.getChannelData(1)[48], 0.5);
  const onTime = mk(Math.floor(LEAD_TRIM_SECONDS * 48000) - 10);
  assert.equal(trimLead(ac, onTime), onTime);
  // the build puts 3 ms of silence before every file (the codec's pre-echo goes there): it stays
  const padded = mk(Math.round(0.003 * 48000) + 30);
  assert.equal(trimLead(ac, padded), padded, 'the lead the build puts there is not priming');
  const silent = ac.createBuffer(1, 100, 48000);
  assert.equal(trimLead(ac, silent), silent);
});

test('bank: a deferred id is left out of the background render until it is released', async () => {
  const bank = createBank({ useWorker: false, deferred: ['shot:kr7', 'ui:click'] });
  const ac = fakeAc().ac;
  const kr7 = bank.get('shot:kr7');
  const p9 = bank.get('shot:p9');
  assert.equal(kr7.deferred, true);
  assert.equal(bank.buffer(p9, 0, ac), null, 'a heavy sound is never rendered inside a frame');
  assert.equal(bank.buffer(kr7, 0, ac), null, 'a heavy deferred sound waits for its file');
  // both asked for, kr7 last (the newest request goes first): the background render (here on the
  // main thread, in slices) takes only the one not deferred
  for (let i = 0; i < 40 && bank.readyVariant(p9) < 0; i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(bank.readyVariant(p9) >= 0, 'shot:p9 was rendered');
  assert.equal(bank.readyVariant(kr7), -1, 'shot:kr7 was not: its file is on the way');
  // a light one still plays its recipe on demand until the file arrives (the first click is never silent)
  assert.ok(bank.buffer(bank.get('ui:click'), 0, ac));
  bank.release('shot:kr7');
  assert.equal(kr7.deferred, false);
  assert.ok(bank.buffer(kr7, 0, ac, true), 'released: the recipe renders');
  bank.dispose();
});

test('engine: the front sounds load at the first gesture, the guns while a match loads (the loadout first)', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  };
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData() {
    const b = this.createBuffer(1, 4800, 48000);
    b.getChannelData(0).fill(0.3);
    return Promise.resolve(b);
  };
  const events = createEventBus({ onError: (err) => { throw err; } });
  const commands = {};
  const errors = [];
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: (name, fn) => (commands[name] = fn), reportError: (who, err) => errors.push(err) },
    app: { getState: () => 'menu', getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'longbow', secondary: 'judge' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably' });
  try {
    audio.init(ctx);
    await settle();
    assert.equal(urls.length, 0, 'nothing is fetched before a gesture');
    events.emit(EV.FIRST_GESTURE, {});
    await settle();
    const front = frontSampleIds().reduce((n, id) => n + SAMPLE_FILES[id].files.length, 0);
    assert.equal(urls.length, front, 'the interface, hit and stinger files');
    assert.ok(urls.every((u) => /^audio\/[a-z0-9-]+\.webm\?v=[0-9a-f]{10}$/.test(u) && !u.includes('shot-')), 'no gun before a match');
    events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    await settle();
    const guns = urls.slice(front);
    assert.deepEqual(guns.slice(0, 6).map((u) => u.split('?')[0]), ['longbow-1', 'longbow-2', 'longbow-3', 'judge-1', 'judge-2', 'judge-3'].map((f) => `audio/shot-${f}.webm`), 'the loadout first');
    assert.equal(guns.length, gunSampleIds().reduce((n, id) => n + SAMPLE_FILES[id].files.length, 0));
    const stats = commands['audio.stats']().samples;
    assert.equal(stats.ready, Object.keys(SAMPLE_FILES).length);
    assert.equal(stats.failed, 0);
    // a recorded sound plays its file
    const ac = FakeAudioContext.last;
    audio.play('shot:longbow');
    assert.equal(ac.sources.at(-1).buffer.length, 4800, 'the decoded file, not the recipe');
    assert.deepEqual(errors, []);
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
});

test('Sound check plays the kill as a match does: its body, then its tone', () => {
  const kill = SOUND_CHECK.find((x) => x.label === 'Kill');
  assert.equal(kill.id, 'hit:kill');
  assert.deepEqual(kill.then, [['hit:confirm', CONFIRM_DELAY]], 'the shell cannot import audio: the delay is copied, and must match');
  for (const x of SOUND_CHECK) for (const [id] of x.then || []) assert.ok(buildCatalogue().some((e) => e.id === id), id);
});
