// audio: the alert layer in one voice (wave 14, CONTRACT 9.11).
//
// The ten match-flow stings, the two medal stings, the five named medals, the reward screen's
// finishing sound and the five steps of the life-streak ladder are recordings from one family:
// the game's own metal and sub weight (Kenney's Impact Sounds and Sci-Fi Sounds, every take
// CC0 1.0). They replaced the board's orchestral takes and the glockenspiel, which the owner heard
// as "vibes as if it is a ninja name".
//
// What is pinned here: the ids and their files, the loudness each one sits at, the credits, the
// load order, and that none of them ever falls back to a synthesised sound - and that the
// glockenspiel is gone from the game for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { frontSampleIds } from '../client/src/audio/samples.js';
import { createBank } from '../client/src/audio/bank.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { KENNEY_RECIPES, KENNEY_REFERENCE_LUFS } from '../tools/sfx/kenney.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { RECIPES } from '../tools/sfx/recipes.mjs';
import * as dna from '../tools/sfx/dna.mjs';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));

/** The tick that marks a code span in the licence file. */
const TICK = String.fromCharCode(96);

/** Every id the alert layer owns. */
const ALERTS = Object.freeze([
  'sting:score', 'sting:sweep', 'sting:sweep_enemy', 'sting:announce', 'sting:announce_good',
  'sting:announce_bad', 'sting:death', 'sting:countdown', 'sting:countdown_final', 'sting:draw',
  'sting:medal', 'sting:medal_big',
  'medal:headshot', 'medal:longshot', 'medal:revenge', 'medal:first_blood',
  'medal:shutdown',
  'ui:complete',
  'streak:2', 'streak:3', 'streak:4', 'streak:5', 'streak:7',
]);

test('alert palette: the layer is exactly the ids it says it is', () => {
  const ids = KENNEY_RECIPES.map((r) => r.id);
  assert.equal(ids.length, ALERTS.length, 'every id has a recipe');
  assert.equal(new Set(ids).size, ids.length, 'no id twice');
  assert.deepEqual([...ids].sort(), [...ALERTS].sort(), 'and they are the ids of the contract');
  const catalogue = new Set(buildCatalogue().map((e) => e.id));
  for (const id of ids) assert.ok(catalogue.has(id), id + ' is a catalogue id');
});

test('alert palette: each has its files, in both formats, and they are the bytes the table names', () => {
  for (const r of KENNEY_RECIPES) {
    const e = SAMPLE_FILES[r.id];
    assert.ok(e, r.id + ' is built (node tools/sfx/build.mjs --set sting)');
    assert.equal(e.files.length, r.variants, r.id + ': one file per variant');
    const hash = createHash('sha1');
    let bytes = 0;
    for (const f of e.files) {
      for (const ext of ['webm', 'mp3']) {
        const p = join(AUDIO, f + '.' + ext);
        assert.ok(statSync(p).size > 0, f + '.' + ext + ' ships');
        const buf = readFileSync(p);
        hash.update(buf);
        bytes += buf.length;
      }
    }
    assert.equal(hash.digest('hex').slice(0, 10), e.v, r.id + ': its version stamp matches its bytes');
    assert.equal(bytes, e.bytes, r.id + ": the table's size is the files' size");
  }
});

test('alert palette: each sits at the loudness the moment already had', () => {
  for (const r of KENNEY_RECIPES) {
    const target = KENNEY_REFERENCE_LUFS[r.id];
    assert.equal(typeof target, 'number', r.id + ': its reference loudness is pinned');
    const m = MEASURED[r.id];
    assert.ok(m, r.id + ' was measured by the build');
    assert.equal(m.target, target, r.id + ': the frozen target');
    for (const [i, v] of m.variants.entries()) {
      assert.ok(v.lufs <= target + 0.5 && v.lufs >= target - 1.5, r.id + ' v' + i + ': ' + v.lufs + ' LUFS against ' + target);
      assert.ok(v.decodedDb <= -0.3, r.id + ' v' + i + ': its lossy copy decodes under -0.3 dBFS (' + v.decodedDb + ')');
    }
  }
});

test('alert palette: every recording is CC0, with its page and its author, and it is credited', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const keys = [...new Set(KENNEY_RECIPES.flatMap((r) => r.sources))];
  assert.ok(keys.length >= 8, "the layer's sources");
  for (const key of keys) {
    const s = SOURCES[key];
    assert.ok(s, key + ' is a source');
    assert.match(s.licence, /^CC0 1\.0 /, key + ': CC0');
    assert.match(s.url, /^https:\/\/kenney\.nl\/assets\/[a-z-]+$/, key + ': its page');
    assert.ok(s.author && s.note, key + ': its author and what it is for');
    const row = md.split('\n').find((l) => l.startsWith('| ' + key + ' |'));
    assert.ok(row, key + ' has a row in LICENSES.md');
    assert.ok(row.includes(s.url) && row.includes(s.author), key + ': its page and author are credited');
    assert.doesNotMatch(row, /CC[- ]BY|Attribution [34]|NonCommercial/i, key + ': its row says CC0');
  }
  for (const id of ALERTS) assert.ok(md.includes(TICK + id + TICK), id + ' is listed with its files');
});

test('alert palette: the recipes synthesise nothing: a take is a recording, cut and faded', () => {
  // Behavioural half of the old banned-words scan: a synthesised take would be a recipe that is
  // not recorded-only, or one with no recording (or an unknown one) behind it.
  for (const r of KENNEY_RECIPES) {
    assert.equal(r.recordedOnly, true, r.id + ': recorded only');
    assert.ok(r.sources.length > 0 && r.sources.every((k) => SOURCES[k]), r.id + ': its takes are recordings in the table');
  }
});

test('alert palette: the glockenspiel left the game, and nothing brings it back', () => {
  // The celesta was the family's carrier: the bells in D under the victory, the defeat, the rise,
  // the level-up, the drop confirm and every medal. It is gone, and no source is named for it:
  // no table entry, no recipe source in either catalogue, and no bell left in the DNA module.
  assert.equal(Object.keys(SOURCES).some((k) => k.includes('glock')), false, 'no source is named for the glockenspiel');
  for (const r of [...KENNEY_RECIPES, ...RECIPES]) {
    assert.equal((r.sources || []).some((k) => String(k).includes('glock')), false, r.id + ': no glockenspiel take');
  }
  assert.equal('bell' in dna, false, 'the DNA module has no bell left');
});

test('alert palette: they load with the first sounds, so the countdown is there when the match goes live', () => {
  const front = frontSampleIds();
  for (const id of ALERTS) assert.ok(front.includes(id), id + ' loads with the interface and the hits');
});

test('alert palette: the bank plays the recording, and never a synthesised stand-in', () => {
  const ac = new FakeAudioContext();
  // the game's own bank: the client holds no recipe, so a sound is its recording or nothing
  const bank = createBank({ recipes: null });
  for (const id of ALERTS) {
    const rec = bank.get(id);
    assert.ok(rec, id + ' is a sound of the game');
    assert.equal(bank.buffer(rec, 0, ac), null, id + ': without its file it is silence');
    const buffer = ac.createBuffer(1, 4800, 48000);
    assert.equal(bank.install(id, [buffer]), true, id + ': its recording takes the id over');
    assert.equal(rec.sampled, true);
    assert.ok(bank.buffer(rec, 0, ac), id + ': and it plays');
  }
  bank.dispose();
});
