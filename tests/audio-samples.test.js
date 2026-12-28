// audio: the recorded sounds (CONTRACT 9.11). The shipped files and their table
// (client/src/audio/sampleFiles.js, written by tools/sfx/build.mjs), their licences, the
// targets of the hit, headshot and kill sounds, and the loader that fetches, decodes and installs
// them into the sound bank: recorded or silent (the game holds no recipe; the tests and tools still do).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEAPON_LIST } from '../shared/weapons.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import {
  createSamples, frontSampleIds, gunSampleIds, sampleOrder, pickFormat, trimLead, LEAD_TRIM_SECONDS, LOAD_CONCURRENCY, REQUEST_TIMEOUT_MS, MAX_ATTEMPTS,
} from '../client/src/audio/samples.js';
import { createRecipeBank, recipes } from '../client/src/audio/synth/recipes.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { EV, createEventBus } from '../shared/events.js';
import { FakeAudioContext } from './support/fakeContext.mjs';
import { createAudio } from '../client/src/audio/index.js';
import { SOUND_CHECK } from '../client/src/ui/shell/settingsModel.js';
import { RECORDED_ONLY, PER_MAP } from '../client/src/audio/recordedOnly.js';
import { afterGunSampleIds } from '../client/src/audio/samples.js';
import { SOUND_INDEX } from '../client/src/audio/soundIndex.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
// Hydra (slotType 'special', the RPG launcher) has its own recording since the launcher lane:
// three firings of a real RPG (freesound 249298, tools/sfx/recipes.mjs GUNS.hydra), so it is
// counted with the other guns here - player.js no longer needs its Cinder fallback for it
// once the files are installed (the fallback covers a failed or still-loading file).
const GUNS = WEAPON_LIST.filter((w) => w.soundClass);
/**
 * Both formats together, and what one browser downloads (one format); the world block has its own
 * (audio-world). Both are the measured size plus 10%, as they have been since the budgets split.
 * Re-baselined for the stings of 2026-12-06 (the fifteen ids that had no recording at all: the
 * medals, the score popup, the recon sweep, the announcements, the death, the countdown, the draw and
 * the progression's three chimes): 1,238,328 B of both formats and 539,228 B of Opus, measured with the
 * files the build made. The stings are 62 KB of that (Opus), and they are the sounds the player had
 * never heard.
 * Re-baselined for the Cinder-12 (the tenth gun, 2026-12-07): 1,386,219 B of both formats and
 * 603,239 B of Opus, measured with the files the build made. The Cinder-12's own three recorded takes
 * are 39,431 B of that (both formats) and 15,179 B of it (Opus); its far report is in the world block,
 * which has its own budget (audio-world).
 * Re-baselined for the announcer's voice lines (2026-12-07): 1,634,890 B of both formats and
 * 705,214 B of Opus, measured with the files the build made. The eight lines are 248,671 B of that
 * (both formats) and 101,975 B of it (Opus): eight spoken words the player hears rarely, and they
 * are counted here with the rest of the sounds (the world block keeps its own budget).
 * Re-baselined for the board's own recordings (2026-12-07): the six medal sounds (three recorded
 * takes each) and the three interface sounds (one take each), all CC0, all cut and mastered by the
 * owner and levelled to the board's own mastering. 2,000,352 B of both formats and 837,836 B of
 * Opus, measured with the files the build made. The medals and the interface sounds are 422,441 B
 * of that (both formats) and 156,821 B of it (Opus): one sound for every medal the player earns,
 * and the three sounds the reward screen makes.
 * Re-baselined for the alert layer in one voice (wave 14, 2026-12-07): the twenty-four ids of the
 * match's moments (the stings, the medals, the streak ladder and the reward screen's sound) are
 * recordings from Kenney's CC0 packs now, each cut, faded and levelled to its place in the ladder.
 * 2,158,896 B of both formats and 874,360 B of Opus, measured with the files the build made:
 * 157 KB more than the board's takes, for twenty-four sounds the game plays at the moments that
 * matter (the clock, the score, the announcements, the medals and the streak ladder), and the
 * core palette re-mastered against its own families (wave 14: the impacts, the far reports, the
 * knife, the foley and the menus).
 * Re-baselined for the Mantis .45 (the eleventh gun, 2026-12-30): 2,183,771 B of both formats and
 * 885,063 B of Opus, measured with the files the build made. The Mantis's own three recorded takes
 * are 24,875 B of that (both formats) and 10,703 B of it (Opus): a .45 ACP machine pistol, one
 * recording (a Heckler & Koch USP fired once, close, outdoors) cut three ways. Its far report is
 * in the world block, which has its own budget (audio-world).
 * Re-baselined for the Graveyard's baked cues (2026-12-16): 2,971,303 B of both formats and
 * 1,241,451 B of Opus. The Graveyard group (19 ids, tools/sfx/graveyard.mjs) is 858,719 B of that
 * (385,303 B Opus); it loads only with the Graveyard map (recordedOnly.js PER_MAP), so a player
 * who never enters it downloads none of it.
 * Re-baselined for the recorded Hydra, the hit/sting/UI variant takes and the Graveyard recorded
 * cuts (2026-12-19): 3,657,832 B of both formats and 1,503,856 B of Opus, measured with the files
 * the build made. shot:hydra's three recorded firings are 48,636 B of that; the Graveyard group
 * (now 20 ids incl. zmb:hydra_hit, 10 families recorded over synth) is 848,993 B of that.
 */
const BUDGET_ALL = 3657832;
const BUDGET_ONE = 1503856;

test('samples: every gun, the hit feedback, the stingers and the interface have recorded files', () => {
  assert.equal(GUNS.length, 12);
  for (const w of GUNS) {
    const e = SAMPLE_FILES[`shot:${w.id}`];
    assert.ok(e, `${w.name} has its own recorded shot`);
    assert.ok(e.files.length >= 2, `${w.name}: at least two takes or variants`);
  }
  for (const id of ['hit:marker', 'hit:head', 'hit:kill', 'hit:confirm', 'sting:match_start', 'sting:victory', 'sting:defeat', 'ui:levelup', 'ui:hover', 'ui:click', 'ui:back', 'ui:error']) {
    assert.ok(SAMPLE_FILES[id], id);
  }
  const ids = new Set(buildCatalogue().map((e) => e.id));
  for (const id of Object.keys(SAMPLE_FILES)) assert.ok(ids.has(id), `${id} is a sound id of the game`);
  // Twelve firearms, twelve reports. Each gun has its own recording, except the .30-calibre family:
  // the Warden-H and the Meridian .300 are one .308 take cut two ways (the Warden's bark, the
  // Meridian's crack), and the two cuts are pinned apart here so they never sound like one gun.
  const reports = GUNS.map((w) => SAMPLE_FILES[`shot:${w.id}`]);
  const bySource = new Map();
  for (const e of reports) {
    const key = e.sources[0];
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(e);
  }
  for (const [src, group] of bySource) {
    assert.ok(group.length <= 2, `${src}: at most two guns share one take`);
    if (group.length === 2) {
      const [a, b] = group;
      const apart = Math.max(a.hz, b.hz) / Math.min(a.hz, b.hz);
      assert.ok(apart >= 1.8, `${a.files[0]} and ${b.files[0]}: one take cut two ways, but the cuts are too close (${a.hz} Hz against ${b.hz} Hz)`);
    }
  }
});

test('samples: every listed file ships in its formats (both, unless its entry names fewer), stamped by its bytes, within the size budget', () => {
  let all = 0;
  let webm = 0;
  const listed = new Set();
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    const hash = createHash('sha1');
    let bytes = 0;
    for (const f of e.files) {
      for (const ext of e.formats ?? ['webm', 'mp3']) {
        const p = join(AUDIO, `${f}.${ext}`);
        assert.ok(existsSync(p), `${f}.${ext}`);
        const buf = readFileSync(p);
        hash.update(buf);
        bytes += buf.length;
        if (ext === 'webm') {
          if (!RECORDED_ONLY.has(id)) webm += buf.length;
          assert.equal(buf.readUInt32BE(0), 0x1a45dfa3, `${f}.webm is a WebM (EBML) file`);
        } else {
          assert.ok(buf.toString('latin1', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0), `${f}.mp3 is an MP3`);
        }
        listed.add(`${f}.${ext}`);
      }
    }
    assert.equal(bytes, e.bytes, `${id}: the table's size is the files' size`);
    assert.equal(hash.digest('hex').slice(0, 10), e.v, `${id}: its version stamp matches its bytes (rebuild with tools/sfx/build.mjs)`);
    if (RECORDED_ONLY.has(id)) continue;
    all += bytes;
  }
  for (const f of readdirSync(AUDIO)) {
    if (/\.(webm|mp3|ogg|wav|opus|m4a)$/.test(f)) assert.ok(listed.has(f), `${f} is not in the table`);
  }
  assert.ok(all <= BUDGET_ALL, `all files ${all} B within ${BUDGET_ALL}`);
  assert.ok(webm <= BUDGET_ONE, `what a browser downloads (${webm} B) within ${BUDGET_ONE}`);
  for (const f of readdirSync(AUDIO)) assert.ok(statSync(join(AUDIO, f)).size > 0);
});

test('samples: LICENSES.md names every source with its page, author and its licence', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const used = new Set(Object.values(SAMPLE_FILES).flatMap((e) => e.sources));
  for (const key of used) {
    const s = SOURCES[key];
    assert.ok(s, `source ${key} is described in tools/sfx/sources.mjs`);
    // the two shipped ElevenLabs takes (DS294 ammo/Hydra; DS295's five emitter alternates were
    // dropped 2026-12-28) have no source page: their "url" names the generator and their licence
    // names the commercial account and date
    const elevenLabs = ['elAmmoLand', 'elHydraDistant'].includes(key);
    if (elevenLabs) assert.match(s.licence, /^ElevenLabs Sound Effects(?: \(commercial account\)|, commercial plan), generated 2026-12-23$/, `${key}: its licence`);
    else assert.match(s.url, /^https:\/\/(freesound\.org\/people\/[^/]+\/sounds\/\d+\/|kenney\.nl\/assets\/[a-z-]+|github\.com\/sgossner\/VSCO-2-CE\/blob\/master\/[A-Za-z0-9/_%-]+\.wav|opengameart\.org\/content\/[a-z0-9-]+)$/, key);
    // CC0 for every recording but the announcer's voice lines: their sources are CC BY and ask for the
    // credit, so their licence line carries it (the board's own wording, quoted from the source page)
    if (!elevenLabs) assert.match(s.licence, /^(CC0 |CC BY [34]\.0 )/, `${key}: its licence`);
    const row = md.split('\n').find((l) => l.startsWith(`| ${key} |`));
    assert.ok(row, `${key} has a row`);
    assert.ok(row.includes(s.url) && row.includes(s.author) && row.includes(s.licence.split(' (')[0]), `${key}: page, author and licence`);
    // a licence that asks for attribution is given it: the row carries the credit line
    if (/^CC BY/.test(s.licence)) assert.ok(row.includes('Credit: '), `${key}: the credit line its licence asks for`);
  }
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    assert.ok(md.includes(`\`${id}\``), `${id} is listed`);
    for (const f of e.files) assert.ok(md.includes(f), f);
  }
  assert.doesNotMatch(md, /NonCommercial/i, 'nothing that forbids commercial use');
});

test('samples: the in-game licences page names the ElevenLabs sounds it links (ds310)', async () => {
  const { LICENSES } = await import('../client/src/ui/shell/licenses.js');
  const shipped = new Set(Object.values(SAMPLE_FILES).flatMap((e) => e.sources));
  const elevenLabs = [...shipped].filter((k) => /^ElevenLabs /.test(SOURCES[k]?.licence || ''));
  assert.ok(elevenLabs.length > 0, 'an ElevenLabs take ships');
  const sounds = LICENSES.find((l) => l.file === 'sounds.txt');
  assert.ok(sounds, 'the sounds licence is listed');
  assert.match(`${sounds.name} · ${sounds.licence}`, /ElevenLabs/, 'the licences page summary names the ElevenLabs sounds, not only CC0/CC BY');
  assert.match(sounds.licence, /commercial/, 'and states their commercial provenance');
});

test('samples: footsteps and impacts are null-test distinct — no two surfaces share a waveform (CRITIQUE 14.3/14.5)', () => {
  // The critique's evidence was equal file sizes; §27 showed the sizes coincide but the bytes
  // differ. This is the null-test it asked for: hash every shipped file of every step:/impact:
  // surface and require pairwise distinctness, so a future bank rebuild that really does render
  // one template per surface fails here instead of shipping inaudible surfaces.
  const ids = Object.keys(SAMPLE_FILES).filter((id) => id.startsWith('step:') || id.startsWith('impact:'));
  assert.ok(ids.length >= 16, `the surface families are present (${ids.length} ids)`);
  const byHash = new Map();
  const byStamp = new Map();
  for (const id of ids) {
    const e = SAMPLE_FILES[id];
    assert.ok(!byStamp.has(e.v), `${id}: version stamp ${e.v} already used by ${byStamp.get(e.v)}`);
    byStamp.set(e.v, id);
    for (const f of e.files) {
      const h = createHash('sha1').update(readFileSync(join(AUDIO, `${f}.webm`))).digest('hex').slice(0, 10);
      assert.ok(!byHash.has(h), `${f} (${id}) is byte-identical to ${byHash.get(h)} — two surfaces, one waveform`);
      byHash.set(h, `${f} (${id})`);
    }
  }
});

test('samples: the hit, the headshot and the kill meet their targets (docs: sound-targets); the kill is the owner\'s muted triangle', () => {
  const body = SAMPLE_FILES['hit:marker'];
  const head = SAMPLE_FILES['hit:head'];
  const kill = SAMPLE_FILES['hit:kill'];
  const tone = SAMPLE_FILES['hit:confirm'];
  assert.ok(body.ms <= 160, `body hit ${body.ms} ms: short and dry`);
  assert.ok(body.hz >= 900 && body.hz <= 2600, `body hit centroid ${body.hz} Hz: low-mid`);
  assert.ok(head.ms >= 120 && head.ms <= 450, `headshot ${head.ms} ms: a ring`);
  assert.ok(head.hz >= 3500 && head.hz >= body.hz * 1.6, `headshot centroid ${head.hz} Hz: the brightest`);
  // The kill (killsound, 2026-11-30): the owner's pick, one take of a fully muted triangle (VSCO 2: CE),
  // short: down 40 dB within 250 ms (the table's `ms` counts from the file's start, 3 ms before the strike).
  assert.deepEqual([...kill.sources], ['vscoTriangle', 'vscoTriangleRr2', 'vscoTriangleV1'], 'the kill is the VSCO 2: CE triangle, three strikes');
  assert.deepEqual([...kill.files], ['hit-kill-1', 'hit-kill-2', 'hit-kill-3'], 'three recorded takes of the one triangle');
  assert.ok(kill.ms <= 250, `kill ${kill.ms} ms to -40 dB: 250 at most`);
  assert.ok(kill.hz > body.hz, `kill centroid ${kill.hz} Hz: metal, brighter than the body hit`);
  // The celesta left the game with the board's takes (wave 14): the drop confirm is a metal ping now.
  assert.ok(!kill.sources.includes('glock') && !tone.sources.includes('glock'), 'no glockenspiel in the kill or in the drop confirm');
  assert.ok(tone.ms >= 80 && tone.ms <= 300, `the drop confirm's metal ping is short (${tone.ms} ms)`);
  // no shared layer: the three are made from different recordings
  const [b, hd, k] = [body, head, kill].map((e) => new Set(e.sources));
  for (const s of b) assert.ok(!hd.has(s) && !k.has(s), `${s} is in the body hit only`);
  for (const s of hd) assert.ok(!k.has(s), `${s} is in the headshot only`);
  for (const [id, lo, hi] of [['sting:match_start', 1000, 2600], ['sting:victory', 2000, 4000], ['sting:defeat', 2000, 4000], ['ui:levelup', 300, 1500]]) {
    const e = SAMPLE_FILES[id];
    assert.ok(e.ms >= lo && e.ms <= hi, `${id}: ${e.ms} ms within ${lo}..${hi}`);
  }
});

test('samples: the knife is recorded: a whoosh, a miss, a crisp flesh hit distinct from the guns\' hits, a kill\'s shing', () => {
  const [swing, miss, flesh, kill] = ['knife:swing', 'knife:miss', 'knife:flesh', 'knife:kill'].map((id) => SAMPLE_FILES[id]);
  for (const [id, e] of Object.entries({ swing, miss, flesh, kill })) assert.ok(e && e.files.length >= 2, `knife ${id}: recorded, with siblings`);
  // The flesh hit shares no recording with the gun hits, and sounds unlike them: short and wet,
  // brighter than the body thwack, nowhere near the headshot's ring.
  const gunHits = new Set(['hit:marker', 'hit:head', 'hit:kill', 'hit:confirm'].flatMap((id) => SAMPLE_FILES[id].sources));
  for (const src of [...flesh.sources, ...kill.sources]) assert.ok(!gunHits.has(src), `${src} is the knife's own`);
  assert.ok(flesh.ms <= 200, `flesh hit ${flesh.ms} ms: crisp`);
  assert.ok(flesh.hz > SAMPLE_FILES['hit:marker'].hz * 1.3 && flesh.hz < SAMPLE_FILES['hit:head'].hz, `flesh centroid ${flesh.hz} Hz: brighter than the body hit, under the headshot`);
  // A miss is air, not a hit: darker than the swing it follows and with nothing of the flesh in it.
  assert.ok(miss.hz < swing.hz, `miss ${miss.hz} Hz under the swing's ${swing.hz} Hz`);
  for (const src of miss.sources) assert.ok(!flesh.sources.includes(src));
  // The kill: steel, the brightest knife sound, and it rings a moment.
  assert.ok(kill.hz > flesh.hz * 1.5 && kill.ms >= 200, `kill ${kill.hz} Hz, ${kill.ms} ms`);
});

test("samples: the sidearms' reloads are recorded, one sound per step, short and crisp", () => {
  const steps = ['mag_out:pistol', 'mag_in:pistol', 'release:pistol', 'cyl:open', 'cyl:eject', 'cyl:load', 'cyl:close'];
  for (const id of steps) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, `${id} is recorded`);
    assert.ok(e.files.length >= 2, `${id}: two takes`);
    // The brass falling out takes its time; every other step is a click and a short tail.
    assert.ok(e.ms <= (id === 'cyl:eject' ? 400 : 220), `${id}: ${e.ms} ms`);
  }
  assert.equal(new Set(steps.map((id) => SAMPLE_FILES[id].files[0])).size, steps.length, 'each step its own file');
  assert.ok(SAMPLE_FILES['mag_in:pistol'].hz < SAMPLE_FILES['mag_out:pistol'].hz, 'the seat has more weight than the release');
});

test('samples: nothing that matters lives only under 200 Hz (a laptop speaker would lose it)', () => {
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    assert.equal(typeof e.hp200, 'number', id);
    assert.ok(e.hp200 <= 6, `${id} loses ${e.hp200} dB through a 200 Hz high-pass`);
  }
});

test('samples: the loading order: the loadout\'s guns, then the interface, hits and stingers, then the other guns', () => {
  const front = frontSampleIds();
  assert.ok(front.includes('ui:click') && front.includes('hit:head') && front.includes('sting:victory'));
  assert.ok(!front.some((id) => id.startsWith('shot:')));
  const guns = gunSampleIds(['bulwark', 'judge', 'nope']);
  assert.deepEqual(guns.slice(0, 2), ['shot:bulwark', 'shot:judge']);
  assert.equal(guns.length, 12);
  assert.equal(new Set(guns).size, 12);
  const order = sampleOrder(['bulwark', 'judge']);
  assert.deepEqual(order.slice(0, 2), ['shot:bulwark', 'shot:judge']);
  assert.deepEqual(order.slice(2, 2 + front.length), front);
  assert.deepEqual(order.slice(2 + front.length, 2 + front.length + 10), guns.slice(2));
  assert.deepEqual(order.slice(2 + front.length + 10), afterGunSampleIds(), "then the world's sounds of a fight");
  assert.equal(new Set(order).size, Object.keys(SAMPLE_FILES).filter((id) => !PER_MAP.has(id)).length, "every id but a place's, once");
  assert.ok(REQUEST_TIMEOUT_MS >= 3000 && REQUEST_TIMEOUT_MS <= 15000, 'a stalled request gives up in seconds');
  assert.ok(LOAD_CONCURRENCY >= 2 && LOAD_CONCURRENCY <= 4, 'a few at a time');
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

test('samples: a per-entry formats override fetches only those formats, even where WebM plays (the voice lines ship MP3 only)', async () => {
  const table = Object.freeze({
    'voice:streak5': { files: ['voice-streak5-1'], v: 'aaa', formats: Object.freeze(['mp3']) },
    'ui:click': { files: ['ui-click-1'], v: 'bbb' },
  });
  const { ac } = fakeAc();
  const bank = createRecipeBank({ deferred: Object.keys(table) });
  const f = fakeFetch();
  const s = createSamples({ ac, bank, table, fetchImpl: f.fn, canPlayType: () => 'probably' });
  await s.load(['voice:streak5', 'ui:click']);
  assert.deepEqual(f.urls, ['audio/voice-streak5-1.mp3?v=aaa', 'audio/ui-click-1.webm?v=bbb'], 'the override entry takes MP3 only; an entry without one keeps the global WebM-first behaviour');
  assert.equal(s.state('voice:streak5'), 'ready');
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
  const bank = createRecipeBank({ deferred: Object.keys(TABLE) });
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
  assert.deepEqual(s.stats(), { ready: 2, loading: 0, late: 0, failed: 0, retrying: 0, total: 2, format: 'webm' });
});

test('samples: a file Opus cannot give falls back to the MP3; with neither, it is asked for again (MAX_ATTEMPTS in all), silent meanwhile (a bank with recipes renders its recipe)', async () => {
  const { ac } = fakeAc({ failExt: ['webm'] });
  const bank = createRecipeBank({ deferred: Object.keys(TABLE) });
  const errors = [];
  const f = fakeFetch({ missing: ['ui-click-2.mp3'] });
  const s = createSamples({ ac, bank, table: TABLE, fetchImpl: f.fn, canPlayType: () => 'probably', onError: (e) => errors.push(e), retryMs: 5 });
  await s.load(['shot:kr7', 'ui:click']);
  assert.equal(s.state('shot:kr7'), 'ready', 'the MP3 copies decoded');
  assert.ok(f.urls.includes('audio/shot-kr7-1.mp3?v=bbb'));
  assert.equal(s.stats().format, 'webm', 'stats records the preferred format even after an id falls back to the MP3');
  assert.equal(s.state('ui:click'), 'failed');
  const click = bank.get('ui:click');
  assert.equal(click.sampled, false);
  assert.equal(click.deferred, false, 'released: a bank with recipes renders the click\'s');
  for (let i = 0; i < 40 && f.urls.filter((u) => u.startsWith('audio/ui-click-2.mp3')).length < MAX_ATTEMPTS; i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(f.urls.filter((u) => u.startsWith('audio/ui-click-2.mp3')).length, MAX_ATTEMPTS, 'asked for again, a bounded number of times');
  assert.equal(errors.length, MAX_ATTEMPTS, 'one report per attempt');
  s.dispose();
  // a browser that never plays WebM fetches only the MP3s
  const g = fakeFetch();
  const bank2 = createRecipeBank({ deferred: Object.keys(TABLE) });
  const s2 = createSamples({ ac: fakeAc().ac, bank: bank2, table: TABLE, fetchImpl: g.fn, canPlayType: () => '' });
  await s2.load(['ui:click']);
  assert.deepEqual(g.urls, ['audio/ui-click-1.mp3?v=aaa', 'audio/ui-click-2.mp3?v=aaa']);
  assert.equal(s2.stats().format, 'mp3', 'stats records MP3 on a browser without WebM');
});

/** A fetch whose answers take `ms` (or never come for the files named in `stall`), counting what is in flight. */
function slowFetch(ms, { stall = [] } = {}) {
  const out = { urls: [], inFlight: 0, maxInFlight: 0 };
  out.fn = (url, init) => {
    out.urls.push(url);
    out.inFlight++;
    out.maxInFlight = Math.max(out.maxInFlight, out.inFlight);
    return new Promise((resolve, reject) => {
      if (stall.some((m) => url.includes(m))) {
        // never answers: only an abort ends it
        init?.signal?.addEventListener?.('abort', () => {
          out.inFlight--;
          reject(new Error('aborted'));
        });
        return;
      }
      setTimeout(() => {
        out.inFlight--;
        const ext = url.split('?')[0].split('.').pop().padEnd(4, ' ');
        const bytes = new Uint8Array([...ext].map((c) => c.charCodeAt(0)).concat([0, 0]));
        resolve({ ok: true, arrayBuffer: async () => bytes.buffer });
      }, ms);
    });
  };
  return out;
}
const BIG = Object.freeze({
  'shot:kr7': { files: ['k1', 'k2', 'k3'], v: 'a' },
  'shot:warden': { files: ['w1', 'w2', 'w3'], v: 'a' },
  'shot:vesper': { files: ['v1', 'v2', 'v3'], v: 'a' },
  'shot:hammer': { files: ['h1', 'h2', 'h3'], v: 'a' },
  'shot:judge': { files: ['j1', 'j2', 'j3'], v: 'a' },
});

test('samples: on a slow network the files come in parallel (a few ids at a time), and an urgent id jumps the queue', async () => {
  const { ac } = fakeAc();
  const bank = createRecipeBank({ deferred: Object.keys(BIG) });
  const f = slowFetch(30);
  const installed = [];
  const install = bank.install.bind(bank);
  bank.install = (id, b) => {
    installed.push(id);
    return install(id, b);
  };
  const s = createSamples({ ac, bank, table: BIG, fetchImpl: f.fn, canPlayType: () => 'probably' });
  const all = s.load(['shot:kr7', 'shot:warden', 'shot:vesper', 'shot:hammer']);
  const urgent = s.load(['shot:judge'], { urgent: true });
  await all;
  await urgent;
  assert.ok(f.maxInFlight > 3, `requests overlap (${f.maxInFlight} at once)`);
  assert.ok(f.maxInFlight <= LOAD_CONCURRENCY * 3, `but only ${LOAD_CONCURRENCY} ids at a time (${f.maxInFlight} at once)`);
  assert.ok(installed.indexOf('shot:judge') < installed.indexOf('shot:hammer'), `the urgent id went ahead of the queued one (${installed.join(', ')})`);
  assert.equal(s.stats().ready, 5);
});

test('samples: a request that never answers holds its place only for its patience: the others still load; it is never abandoned before GIVE_UP_MS (a late file is installed when it lands)', { timeout: 20000 }, async () => {
  const { ac } = fakeAc();
  const bank = createRecipeBank({ deferred: Object.keys(BIG) });
  const f = slowFetch(5, { stall: ['k2.'] });
  const errors = [];
  // one id at a time: the others can only load once the stalled one has given its place up
  const s = createSamples({ ac, bank, table: BIG, fetchImpl: f.fn, canPlayType: () => 'probably', timeoutMs: 60, giveUpMs: 400, concurrency: 1, onError: (e) => errors.push(e) });
  s.load(['shot:kr7', 'shot:warden', 'shot:vesper', 'shot:hammer', 'shot:judge']);
  for (let i = 0; i < 100 && s.stats().ready < 4; i++) await new Promise((r) => setTimeout(r, 10));
  for (const id of ['shot:warden', 'shot:vesper', 'shot:hammer', 'shot:judge']) assert.equal(s.state(id), 'ready', `${id} was not held up`);
  assert.equal(s.state('shot:kr7'), 'late', 'past its patience, still on its way');
  assert.equal(f.inFlight, 1, 'its stalled request is still open');
  assert.equal(bank.get('shot:kr7').deferred, true, 'nothing given up');
  assert.equal(errors.length, 0);
  // a dead connection: given up (aborted) after GIVE_UP_MS, and counted a failure
  for (let i = 0; i < 200 && errors.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(errors.length, 1, 'both copies given up: one failure reported');
  assert.equal(s.state('shot:kr7'), 'failed');
  assert.ok(f.urls.some((u) => u.includes('k2.mp3')), 'given up on the WebM copy, the MP3 was asked for');
  s.dispose();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(f.inFlight, 0, 'disposing aborts what is still open');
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

test('bank: a deferred id still renders its first variant (a gun is never silent); its siblings wait for the file', async () => {
  const bank = createRecipeBank({ deferred: ['shot:kr7', 'ui:click'] });
  const ac = fakeAc().ac;
  const kr7 = bank.get('shot:kr7');
  const has = (v) => !!(kr7.buffers[v] || kr7.data[v]);
  assert.equal(kr7.deferred, true);
  assert.equal(bank.buffer(kr7, 0, ac), null, 'a heavy sound is never rendered inside a frame');
  // asked for: the background render (here on the main thread, in slices) makes its first variant
  for (let i = 0; i < 80 && !has(0); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(has(0), 'the recipe\'s first variant is there while the file is on its way');
  for (const r of [0.9, 0.1, 0.5, 0.7]) assert.ok(bank.buffer(kr7, bank.pickVariant(kr7, r), ac), `so the gun plays, every round (${r})`);
  await new Promise((r) => setTimeout(r, 150));
  for (let v = 1; v < kr7.variants; v++) assert.equal(has(v), false, `variant ${v} waits for the file`);
  // a light one plays its recipe on demand until the file arrives (the first click is never silent)
  assert.ok(bank.buffer(bank.get('ui:click'), 0, ac));
  bank.release('shot:kr7');
  assert.equal(kr7.deferred, false);
  for (let i = 0; i < 120 && !has(1); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(has(1), 'released: the siblings render too');
  bank.dispose();
});

/** An engine on the fake context whose recorded files come from `fetchImpl`. */
function engineWithFiles(fetchImpl, extra = {}) {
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
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000, ...extra });
  audio.init(ctx);
  const restore = () => {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  };
  return { audio, events, commands, errors, ac: FakeAudioContext.last, restore };
}
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
/** Every file but a place's (PER_MAP: those load with their map) and every such id. */
const LOADED = Object.keys(SAMPLE_FILES).filter((id) => !PER_MAP.has(id));
const ALL_FILES = LOADED.reduce((n, id) => n + SAMPLE_FILES[id].files.length, 0);

test('engine: everything loads from the first gesture: the loadout\'s guns first, then the interface, hits and stingers, then the other guns, then the world\'s fight sounds (a place\'s wait for its map)', async () => {
  const urls = [];
  const e = engineWithFiles(async (u) => {
    urls.push(u);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  try {
    await settle();
    assert.equal(urls.length, 0, 'nothing is fetched before a gesture (or the menu going idle)');
    e.events.emit(EV.FIRST_GESTURE, {});
    const first = ['longbow-1', 'longbow-2', 'longbow-3', 'judge-1', 'judge-2', 'judge-3'].map((f) => `audio/shot-${f}.webm`);
    assert.deepEqual(urls.slice(0, 6).map((u) => u.split('?')[0]), first, 'the loadout first, at once');
    for (let i = 0; i < 60 && e.commands['audio.stats']().samples.ready < LOADED.length; i++) await settle(10);
    assert.ok(urls.every((u) => /^audio\/[a-z0-9-]+\.(?:webm|mp3)\?v=[0-9a-f]{10}$/.test(u)));
    assert.ok(urls.filter((u) => u.includes('.mp3')).every((u) => u.includes('voice-')), 'only the voice lines (formats: [\'mp3\']) fetch MP3 on a WebM browser');
    assert.ok(urls.some((u) => u.includes('voice-streak5-1.mp3')), 'and the voice lines do fetch their MP3');
    assert.equal(urls.length, ALL_FILES, 'every file, each once');
    e.events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    await settle();
    assert.equal(urls.length, ALL_FILES, 'a match load asks again: nothing is fetched twice');
    const stats = e.commands['audio.stats']().samples;
    assert.equal(stats.ready, LOADED.length);
    assert.equal(stats.failed, 0);
    e.audio.play('shot:longbow');
    assert.equal(e.ac.sources.at(-1).buffer.length, 4800, 'the decoded file, not the recipe');
    assert.deepEqual(e.errors, []);
  } finally {
    e.restore();
  }
});

test('engine: a few seconds idle on the menu start the loading without a gesture', async () => {
  const urls = [];
  const e = engineWithFiles(async (u) => {
    urls.push(u);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  }, { idleMs: 40 });
  try {
    await settle(10);
    assert.equal(urls.length, 0);
    await settle(120);
    assert.ok(urls.length > 0 && urls[0].startsWith('audio/shot-longbow-1.webm'), 'the menu went idle: the loadout first');
    assert.equal(e.audio.isUnlocked(), false, 'nothing is unlocked or played by it');
  } finally {
    e.restore();
  }
});

test('engine: with every request stalled, no id sounds (the game has no recipe), and the requests are late, not abandoned', { timeout: 30000 }, async () => {
  // every download hangs but the loadout's first gun's (asked for first): it is the proof that a played id does sound
  const stalled = (url, init) => (url.startsWith('audio/shot-longbow-')
    ? Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })
    : new Promise((resolve, reject) => init?.signal?.addEventListener?.('abort', () => reject(new Error('aborted')))));
  const e = engineWithFiles(stalled, { timeoutMs: 80 });
  try {
    e.events.emit(EV.FIRST_GESTURE, {});
    for (let i = 0; i < 40 && e.commands['audio.stats']().samples.ready < 1; i++) await settle(10);
    e.ac.state = 'running';
    const ids = SOUND_INDEX.map((x) => x.id).filter((id) => id !== 'shot:longbow');
    assert.ok(ids.length > 100, `every id of the game (${ids.length})`);
    const at = { x: 1, y: 1, z: -3 };
    for (let round = 0; round < 3; round++) {
      const n = e.ac.sources.length;
      for (const id of ids) e.audio.play(id, at);
      assert.equal(e.ac.sources.length, n, `no id sounds without its file (round ${round + 1})`);
      e.audio.play('shot:longbow', at);
      assert.equal(e.ac.sources.length, n + 1, 'the gun whose files came does');
      await settle(40);
    }
    const stats = e.commands['audio.stats']().samples;
    assert.ok(stats.late > 0 && stats.failed === 0 && stats.ready === 1, `late, still coming: ${JSON.stringify(stats)}`);
  } finally {
    e.restore();
  }
});

test('Sound check plays the kill as a match does: its one sound', () => {
  const kill = SOUND_CHECK.find((x) => x.label === 'Kill');
  assert.equal(kill.id, 'hit:kill');
  assert.equal((kill.then || []).length, 0, 'nothing after it: a kill is one sound');
  for (const x of SOUND_CHECK) for (const [id] of x.then || []) assert.ok(buildCatalogue().some((e) => e.id === id), id);
});
