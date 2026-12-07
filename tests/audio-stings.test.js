// audio: the stings that had no recording (2026-12-06, CONTRACT 9.11). Twelve ids the game has
// always asked for and the player never heard: the medals, the score popup, the recon sweep, the
// announcements, the death, the countdown and the draw. Each is now a recording (the struck anvil,
// the glockenspiel in D, the cinematic hits, the struck pot, the Kenney impacts), loudness-matched
// to the synthesised sound it replaces, credited with its page and its author, and it plays that
// recording and never its recipe.
// (The progression's three chimes - the XP tick, the unlock and the completion - were the last of
// this block; they are the board's own recordings now: tests/audio-board-ui.test.js.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { frontSampleIds } from '../client/src/audio/samples.js';
import { createRecipeBank } from '../client/src/audio/synth/recipes.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { STING_RECIPES, STING_REFERENCE_LUFS } from '../tools/sfx/stingRecipes.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { RECORDED_OR_SILENT } from '../client/src/audio/index.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));
/** The twelve ids that had no recording: the stings of the match flow. */
const STINGS = STING_RECIPES.map((r) => r.id);

test('stings: the twelve ids that had no recording each have their files, in both formats', () => {
  assert.equal(STINGS.length, 12);
  assert.equal(new Set(STINGS).size, 12);
  const ids = new Set(buildCatalogue().map((e) => e.id));
  for (const id of STINGS) assert.ok(ids.has(id), id + ' is a catalogue id');
  for (const r of STING_RECIPES) {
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
    assert.equal(bytes, e.bytes, r.id + ': the table\'s size is the files\' size');
  }
});

test('stings: each sits at the loudness of the synthesised sound it replaces', () => {
  for (const id of STINGS) {
    const target = STING_REFERENCE_LUFS[id];
    assert.equal(typeof target, 'number', id + ': its reference loudness is pinned');
    const m = MEASURED[id];
    assert.ok(m, id + ' was measured by the build');
    assert.equal(m.target, target, id + ': the frozen target');
    for (const [i, v] of m.variants.entries()) {
      assert.ok(v.lufs <= target + 0.5 && v.lufs >= target - 1.5, id + ' v' + i + ': ' + v.lufs + ' LUFS against ' + target);
      assert.ok(v.decodedDb <= -0.3, id + ' v' + i + ': its lossy copy decodes under -0.3 dBFS (' + v.decodedDb + ')');
    }
  }
});

test('stings: every recording is CC0, with its page and its author, and it is credited', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const keys = [...new Set(STING_RECIPES.flatMap((r) => r.sources))];
  assert.ok(keys.length >= 9, 'the block\'s sources');
  for (const key of keys) {
    const s = SOURCES[key];
    assert.ok(s, key);
    assert.match(s.licence, /^CC0 1\.0 /, key + ': CC0');
    assert.match(s.url, /^https:\/\/(freesound\.org\/people\/[^/]+\/sounds\/\d+\/|kenney\.nl\/assets\/[a-z-]+)$/, key + ': its page');
    assert.ok(s.author && s.note, key + ': its author and what it is for');
    const row = md.split('\n').find((l) => l.startsWith('| ' + key + ' |'));
    assert.ok(row, key + ' has a row in LICENSES.md');
    assert.ok(row.includes(s.url) && row.includes(s.author), key + ': its page and author are credited');
    // Every one of the stings' rows says CC0. The announcer's voice lines are CC BY and are
    // credited in full, so the file as a whole is not CC0 any more.
    assert.doesNotMatch(row, /CC[- ]BY|Attribution [34]|NonCommercial/i, key + ': its row says CC0');
  }
  for (const id of STINGS) assert.ok(md.includes('`' + id + '`'), id + ' is listed with its files');
});

test('stings: the recipes synthesise nothing: a note is a recording played at another rate', () => {
  for (const file of ['tools/sfx/stingRecipes.mjs', 'tools/sfx/dna.mjs']) {
    const src = readFileSync(join(ROOT, file), 'utf8');
    // a word boundary, so a recording played at another rate (resample) is not a generator
    for (const banned of ['Math.random', 'makeRng', 'Math.sin', 'Math.cos', 'noise', 'osc', 'sample', 'OscillatorNode']) {
      assert.ok(!new RegExp('\\b' + banned + '\\b').test(src), file + ' uses no ' + banned);
    }
  }
});

test('stings: they load with the first sounds, so the countdown is there when the match goes live', () => {
  const front = frontSampleIds();
  for (const id of STINGS) assert.ok(front.includes(id), id + ' loads with the interface and the hits');
});

test('stings: the bank plays the recording, and the progression\'s chimes never fall back to synth', () => {
  const ac = new FakeAudioContext();
  const bank = createRecipeBank({ silent: RECORDED_OR_SILENT });
  const rec = bank.get('sting:medal');
  assert.ok(rec, 'the medal is a sound of the game');
  const buffer = ac.createBuffer(1, 4800, 48000);
  assert.equal(bank.install('sting:medal', [buffer]), true, 'the recording takes the id over');
  assert.equal(rec.sampled, true);
  assert.ok(bank.buffer(rec, 0, ac), 'and it plays');
  for (const id of ['ui:xp', 'ui:unlock', 'ui:complete']) {
    assert.ok(RECORDED_OR_SILENT.has(id), id + ' plays its recording or nothing');
    assert.equal(bank.buffer(bank.get(id), 0, ac), null, id + ': never its synthesised recipe');
  }
  bank.dispose();
});
