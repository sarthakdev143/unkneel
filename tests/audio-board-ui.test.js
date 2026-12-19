// audio: the board's three interface sounds (rec-board-ui, 2026-12-07, CONTRACT 9.11). The
// reward screen's own voice - the XP counter's tick, the unlock and the completion - is the board's
// audio now: three recorded takes each since the variants wave (the XP tick's slices of one wooden
// button, the unlock's three shackles), cut by the owner, levelled to the board's own mastering,
// credited with its page and its author. Nothing is synthesised: each id plays its recording or
// nothing, and what the tools render in its place is a hush, never a stand-in.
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
import { UI_BOARD_IDS, UI_BOARD_LUFS, UI_BOARD_RATE, UI_BOARD_RECIPES, UI_BOARD_SOURCES } from '../tools/sfx/boardUi.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { RECORDED_OR_SILENT } from '../client/src/audio/index.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));

/** The loudest sample of a render. */
function peakOf(rendered) {
  let p = 0;
  for (const c of rendered.channels) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

test("board ui: the reward screen's two sounds of a real object are recorded, three takes each, and the game holds no recipe for them", () => {
  assert.deepEqual([...UI_BOARD_IDS], ['ui:xp', 'ui:unlock']);
  assert.equal(UI_BOARD_RECIPES.length, 2);
  const catalogue = new Map(buildCatalogue().map((e) => [e.id, e]));
  for (const id of UI_BOARD_IDS) {
    const entry = catalogue.get(id);
    assert.ok(entry, id + ' is a catalogue id');
    assert.equal(entry.variants, 1, id + ': one take, one variant');
    assert.equal(entry.cat, 'ui', id + ': an interface sound');
    const row = SAMPLE_FILES[id];
    assert.ok(row, id + ' has files (node tools/sfx/build.mjs --only ' + UI_BOARD_IDS.join(',') + ')');
    assert.equal(row.files.length, 3, id + ': three files (the variants wave: three slices / three takes)');
    assert.equal(row.synth, false, id + ': the table says it is recorded only');
    assert.ok(RECORDED_OR_SILENT.has(id), id + ' plays its recording or nothing');
    const hash = createHash('sha1');
    let bytes = 0;
    for (const f of row.files) {
      for (const ext of ['webm', 'mp3']) {
        const p = join(AUDIO, f + '.' + ext);
        assert.ok(statSync(p).size > 0, f + '.' + ext + ' ships');
        const buf = readFileSync(p);
        hash.update(buf);
        bytes += buf.length;
      }
    }
    assert.equal(hash.digest('hex').slice(0, 10), row.v, id + ': its version stamp matches its bytes');
    assert.equal(bytes, row.bytes, id + ": the table's size is the files' size");
  }
});

test('board ui: what the tools render in their place is a hush, never a synthesised stand-in', () => {
  const catalogue = new Map(buildCatalogue().map((e) => [e.id, e]));
  const renders = new Map();
  for (const id of UI_BOARD_IDS) {
    const entry = catalogue.get(id);
    const rendered = entry.render(0);
    const peak = peakOf(rendered);
    assert.ok(peak > 0.01, id + ': it marks the moment (' + peak + ')');
    assert.ok(peak <= 0.061, id + ': it is a mark in the silence, not a sound (' + peak + ')');
    assert.ok(rendered.channels[0].length / rendered.sampleRate <= 0.35, id + ': a quarter of a second');
    renders.set(id, rendered.channels[0].join(','));
  }
  // each has its own hush: the same mark for all three would be one sound wearing three names
  assert.equal(new Set(renders.values()).size, 2, 'each sound has its own');
});

test("board ui: the reward screen's sounds are as short as the screen can stand", () => {
  // The XP tick rides a count-up, so it stays tiny; the shackle is short; the bell that said "done" moved to the
  // metal family with wave 14.
  for (const [id, max] of [['ui:xp', 250], ['ui:unlock', 400]]) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, id + ' has its recorded file');
    assert.ok(e.ms <= max, id + ' sounds for ' + e.ms + ' ms (max ' + max + ')');
  }
});

test('board ui: the XP tick is broadband, nearly no pitch (the seat property)', () => {
  // The tick repeats many times a second on a count-up, so its defining property is no pitch:
  // a broadband dry tick. The table's hz is variant 0's centroid (build.mjs measures v0), and
  // the slices first cut for the variants wave measured 608-1196 Hz with flatness 0.00 - pure
  // sine pops that this pin exists to keep out. It targets the post-regen table shape (the
  // Troube strikes measure 3285 Hz and up); until the integration regen lands it reads the
  // outgoing wood click's 3717 Hz, which passes for the same reason.
  const e = SAMPLE_FILES['ui:xp'];
  assert.ok(e, 'ui:xp has its recorded file');
  assert.ok(e.hz >= 2500, `ui:xp centroid ${e.hz} Hz: a broadband tick, not a pitched pop (rebuild with tools/sfx/build.mjs)`);
  // every variant, not just v0: the build measures hz/flatness per take into measured.json
  for (const [i, v] of MEASURED['ui:xp'].variants.entries()) {
    assert.ok(v.hz >= 2500 && v.flatness >= 0.08, `ui:xp v${i}: centroid ${v.hz} Hz flatness ${v.flatness} — broadband, nearly no pitch`);
  }
  // per-variant half: measured.json carries every variant's centroid/flatness (build.mjs records
  // both since the xp repick) — a resampled or re-windowed variant drifting tonal must fail here,
  // not just v0 (review MED on eacf75ee: shipped 3389/3568/3380 Hz, flatness 0.15-0.17).
  for (const [i, v] of MEASURED['ui:xp'].variants.entries()) {
    assert.ok(v.hz >= 2500 && v.flatness >= 0.08, `ui:xp v${i}: ${v.hz} Hz, flatness ${v.flatness}: broadband tick, not a pitched pop`);
  }
  // source-side half of the same pin: the recipe cuts the wooden button, not the UI pack
  const r = UI_BOARD_RECIPES.find((x) => x.id === 'ui:xp');
  assert.deepEqual([...r.sources], ['uiXpTroube'], 'ui:xp slices the wooden button (686544), the broadband strikes');
});

test('board ui: each sits at the loudness the board mastered it to', () => {
  for (const id of UI_BOARD_IDS) {
    const target = UI_BOARD_LUFS[id];
    assert.equal(typeof target, 'number', id + ': the board\'s level is pinned');
    const m = MEASURED[id];
    assert.ok(m, id + ' was measured by the build');
    assert.equal(m.target, target, id + ': the frozen target');
    assert.equal(m.variants.length, 3, id + ': three variants');
    for (const [i, v] of m.variants.entries()) {
      assert.ok(v.lufs <= target + 0.5 && v.lufs >= target - 1.5, id + ' v' + i + ': ' + v.lufs + ' LUFS against ' + target);
      assert.ok(v.decodedDb <= -0.3, id + ' v' + i + ': its lossy copy decodes under -0.3 dBFS (' + v.decodedDb + ')');
    }
  }
});

test('board ui: every take is CC0, with its page and its author, and it is credited', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const keys = Object.keys(UI_BOARD_SOURCES);
  assert.equal(keys.length, 4, 'the wooden button, and three unlock takes');
  for (const key of keys) {
    const s = SOURCES[key];
    assert.ok(s, key + ' is in the sources table');
    assert.equal(s, UI_BOARD_SOURCES[key], key + ': the board module owns it');
    assert.match(s.licence, /^CC0 1\.0 /, key + ': CC0');
    assert.match(s.url, /^https:\/\/(freesound\.org\/people\/[^/]+\/sounds\/\d+\/|github\.com\/sgossner\/VSCO-2-CE\/blob\/master\/[A-Za-z0-9/_%-]+\.wav)$/, key + ': its page');
    assert.ok(s.author && s.note, key + ': its author and what it is for');
    const row = md.split('\n').find((l) => l.startsWith('| ' + key + ' |'));
    assert.ok(row, key + ' has a row in LICENSES.md');
    assert.ok(row.includes(s.url) && row.includes(s.author) && row.includes(s.licence.split(' (')[0]), key + ': page, author and licence');
    assert.doesNotMatch(row, /CC[- ]BY|Attribution [34]|NonCommercial/i, key + ': its row says CC0');
  }
  for (const id of UI_BOARD_IDS) assert.ok(md.includes('`' + id + '`'), id + ' is listed with its files');
});

test('board ui: the recipes synthesise nothing: each file is a take, cut and faded', () => {
  const src = readFileSync(join(ROOT, 'tools', 'sfx', 'boardUi.mjs'), 'utf8');
  for (const banned of ['Math.random', 'makeRng', 'Math.sin', 'Math.cos', 'noise', 'osc', 'OscillatorNode']) {
    assert.ok(!new RegExp('\\b' + banned + '\\b').test(src), 'boardUi.mjs uses no ' + banned);
  }
  for (const r of UI_BOARD_RECIPES) {
    assert.equal(r.recordedOnly, true, r.id + ': recorded only');
    assert.equal(r.rate.webm, UI_BOARD_RATE.webm, r.id + ': its Opus rate');
    assert.equal(r.rate.mp3, UI_BOARD_RATE.mp3, r.id + ': its MP3 rate');
    assert.equal(r.sources.length, r.id === 'ui:unlock' ? 3 : 1, r.id + ': its takes (three padlocks; the XP tick is three slices of one pack)');
    assert.ok(r.sources.every((k) => UI_BOARD_SOURCES[k]), r.id + ': its takes are described');
  }
});

test("board ui: they load with the first sounds, so the reward screen's tick is there when the match ends", () => {
  const front = frontSampleIds();
  for (const id of UI_BOARD_IDS) assert.ok(front.includes(id), id + ' loads with the interface and the hits');
});

test("board ui: the bank plays the recording, and the recipe is never a fallback", () => {
  const ac = new FakeAudioContext();
  const bank = createRecipeBank({ silent: RECORDED_OR_SILENT });
  for (const id of UI_BOARD_IDS) {
    const rec = bank.get(id);
    assert.ok(rec, id + ' is a sound of the game');
    assert.equal(bank.buffer(rec, 0, ac), null, id + ': never its synthesised recipe');
    const buffer = ac.createBuffer(1, 4800, 48000);
    assert.equal(bank.install(id, [buffer]), true, id + ': the recording takes the id over');
    assert.ok(bank.buffer(rec, 0, ac), id + ': and it plays');
  }
  bank.dispose();
});
