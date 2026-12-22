// The music the game ships (CONTRACT 9.11, docs/MUSIC.md): two sources of recorded music, the
// files the build made from them, the manifest that lists them, their licences and the
// measurements.
//
// The measurements are the build's own (tools/music/build.mjs writes tools/music/measured.json
// from the encoded files), so the test compares the files against them: a file that was
// replaced by another take fails until the build is run again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { musicManifest, scanMusic } from '../tools/music.mjs';
import { parseManifest, parseTempo, MUSIC_SLOTS, REACTIVE_SLOTS } from '../client/src/audio/musicFiles.js';
import { SOURCES, TRACKS, SLOTS, sourceOf } from '../tools/music/sources.mjs';
import { LICENSES } from '../client/src/ui/shell/licenses.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MUSIC = join(ROOT, 'client', 'public', 'music');
const REPORT = JSON.parse(readFileSync(join(ROOT, 'tools', 'music', 'measured.json'), 'utf8'));

/**
 * The music is a player-facing payload like the flyovers: it is fetched when its moment comes, one
 * file at a time, and the total is what a player who plays everything downloads. The measured
 * total is 1,923,936 bytes, plus 10%, as the house's budgets have been since they split.
 */
const MUSIC_TOTAL_BYTES = 2116330;
/** The biggest file (the final bed, 46 s), plus 10%. */
const MUSIC_FILE_MAX_BYTES = 521065;
/** The house masters every track alike (BS.1770 integrated), so the slot gains set the mix. */
const MASTER_LUFS = -14;
/** How far a master may sit off the house's level. */
const MASTER_LUFS_TOLERANCE = 1.2;
/** The decoded file stays under this (the house's rule for the recorded sounds: -0.3 dBFS). */
const DECODED_PEAK_MAX = -0.3;

test('music manifest: a broken tempo file fails the build, an empty music dir does not', () => {
  // Music is drop-in and every slot is optional (musicFiles.js falls back silently), so absent
  // tracks must keep building. A tempo.json that is there but unusable is not absent: it would
  // quietly turn bar-line switches into plain crossfades.
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-music-'));
  try {
    const plugin = musicManifest(dir);
    const emitted = [];
    plugin.generateBundle.call({ emitFile: (file) => emitted.push(file) });
    assert.equal(emitted.length, 1, 'no music at all still builds a (empty) manifest');
    writeFileSync(join(dir, 'tempo.json'), '{ "calm": ');
    assert.throws(
      () => plugin.generateBundle.call({ emitFile: () => {} }),
      /tempo\.json/,
      'a tempo file the build cannot use is named in the error',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('music: the manifest lists the six shipped moments, and no "match"', () => {
  const found = scanMusic(MUSIC);
  const shipped = Object.keys(SLOTS).sort();
  assert.deepEqual(Object.keys(found).filter((k) => k !== 'v' && k !== 'tempo').sort(), shipped, 'every slot the build made is listed');
  assert.equal(found.match, undefined, 'no "match" bed: the reactive slots play in a match instead (scene.js)');
  for (const slot of shipped) {
    assert.ok(found[slot].endsWith('.ogg'), `${slot} is an Ogg file`);
    assert.ok(found.v[slot], `${slot} carries a version stamp, so a new take is fetched fresh`);
  }
  const parsed = parseManifest(found);
  for (const slot of shipped) assert.ok(parsed[slot], `${slot} survives the manifest's own validation`);
});

test('music: the beds under a match ship the tempo of their own recording, so a switch lands on a bar line', () => {
  // The tempo is the track's own: the recording carries it in its tempo tag and the track's page
  // names it (tools/music/fetch.mjs checks the two against each other). It is not guessed, and it
  // is not the build's own measurement: on a dense electronic mix the measured grid is a
  // subdivision of it (the report keeps what the measurement found, for the record).
  const file = join(MUSIC, 'tempo.json');
  assert.ok(existsSync(file), 'tempo.json ships beside the beds');
  const onDisk = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(onDisk).sort(), REACTIVE_SLOTS.slice().sort(), 'a tempo for every reactive slot, and for nothing else');
  const tempo = parseTempo(scanMusic(MUSIC));
  assert.deepEqual(Object.keys(tempo).sort(), REACTIVE_SLOTS.slice().sort(), 'the manifest carries them');
  for (const slot of REACTIVE_SLOTS) {
    const plan = SLOTS[slot];
    const track = TRACKS[plan.track];
    assert.ok(plan.tempo, `${slot} declares a tempo`);
    assert.equal(plan.tempo.bpm, track.bpm, `${slot}: the tempo is the recording's own`);
    assert.equal(tempo[slot].bpm, track.bpm, `${slot}: the manifest's tempo`);
    assert.equal(tempo[slot].beats, plan.tempo.beats, `${slot}: the beats a bar has`);
    assert.equal(REPORT[slot].hasTempo, true, `${slot} ships with a tempo`);
    assert.equal(REPORT[slot].tempoBpm, track.bpm, `${slot}: the report's tempo`);
    assert.ok(tempo[slot].bpm >= 40 && tempo[slot].bpm <= 240, `${slot}: a tempo the engine can use`);
  }
});

test('music: every file is an Ogg of the size the build measured, within the budget', () => {
  let total = 0;
  for (const [slot, plan] of Object.entries(SLOTS)) {
    const file = join(MUSIC, slot + '.ogg');
    assert.ok(existsSync(file), `${slot}.ogg ships`);
    const buf = readFileSync(file);
    assert.equal(buf.toString('latin1', 0, 4), 'OggS', `${slot}.ogg is an Ogg file`);
    assert.equal(buf.length, REPORT[slot].bytes, `${slot}: the file is the one the build measured (rebuild with tools/music/build.mjs)`);
    assert.ok(buf.length <= MUSIC_FILE_MAX_BYTES, `${slot}.ogg is ${buf.length} B; the budget is ${MUSIC_FILE_MAX_BYTES}`);
    assert.equal(REPORT[slot].source, TRACKS[plan.track].file, `${slot}: the recording it was cut from`);
    assert.equal(REPORT[slot].licence, sourceOf(TRACKS[plan.track]).licence, `${slot}: the licence it carries`);
    assert.ok(REPORT[slot].seconds > 3, `${slot}: a loop of ${REPORT[slot].seconds} s`);
    total += buf.length;
  }
  assert.ok(total <= MUSIC_TOTAL_BYTES, `all the music is ${total} B; the budget is ${MUSIC_TOTAL_BYTES}`);
});

test('music: every master is alike, and no file decodes over full scale', () => {
  for (const [slot, plan] of Object.entries(SLOTS)) {
    const m = REPORT[slot];
    assert.ok(Math.abs(m.lufs - MASTER_LUFS) <= MASTER_LUFS_TOLERANCE, `${slot} is ${m.lufs} LUFS, the house masters at ${MASTER_LUFS}`);
    assert.ok(m.peak <= DECODED_PEAK_MAX, `${slot} decodes to ${m.peak} dBFS, over ${DECODED_PEAK_MAX}`);
    assert.equal(m.lufs, Math.round(m.lufs * 10) / 10, `${slot}: the measurement is written to a tenth`);
  }
});

test('music: the licences name every source, its author, and the credit each licence asks for', () => {
  const md = readFileSync(join(MUSIC, 'LICENSES.md'), 'utf8');
  for (const source of Object.values(SOURCES)) {
    assert.ok(md.includes(source.title), `${source.title} is named`);
    assert.ok(md.includes(source.author), 'its author is named');
    assert.ok(md.includes(source.page), 'its page is linked');
    assert.ok(md.includes(source.licence), 'its licence is named');
  }
  for (const [slot, plan] of Object.entries(SLOTS)) {
    const track = TRACKS[plan.track];
    const source = sourceOf(track);
    const row = md.split('\n').find((l) => l.startsWith('| ' + slot + ' |'));
    assert.ok(row, `${slot} has a row`);
    assert.ok(row.includes(track.title) && row.includes(track.file), `${slot}: its track and the file it was cut from`);
    assert.ok(row.includes(source.licence), `${slot}: the licence it carries`);
    if (track.credit) {
      // CC BY asks for a credit: the line, in full, and the track's own page to find it on.
      assert.ok(md.includes(track.credit), `${slot}: the credit line the licence asks for, in full`);
      assert.ok(md.includes(track.page), `${slot}: the track's own page`);
    }
  }
  // Nothing in the music forbids the use a player ships with.
  assert.doesNotMatch(md, /Non-?Commercial|NoDerivatives|ShareAlike|\bND\b|\bNC\b/i, 'no term that forbids commercial use or asks for share-alike');
});

test('music: the game\'s own licence page lists the music, with the licence it carries', () => {
  const entry = LICENSES.find((l) => l.source.startsWith('client/public/music/'));
  assert.ok(entry, 'the music is in the licence list (Settings, About)');
  assert.match(entry.licence, /CC BY 4\.0/, 'the beds under the match are CC BY 4.0');
  assert.match(entry.licence, /CC0/, 'and the end-of-match stings are CC0');
  assert.ok(existsSync(join(ROOT, entry.source)), 'the licence text the build copies is there');
});
