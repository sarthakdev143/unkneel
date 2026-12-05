// The music the game ships (CONTRACT 9.11, docs/MUSIC.md): the pack's recordings, the files the
// build made from them, the manifest that lists them, their licences and the measurements.
//
// The measurements are the build's own (tools/music/build.mjs writes tools/music/measured.json from
// the encoded files), so the test compares the files against them: a file that was replaced by
// another take fails until the build is run again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanMusic } from '../tools/music.mjs';
import { parseManifest, parseTempo, MUSIC_SLOTS, REACTIVE_SLOTS } from '../client/src/audio/musicFiles.js';
import { PACK, TRACKS, SLOTS } from '../tools/music/sources.mjs';
import { LICENSES } from '../client/src/ui/shell/licenses.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MUSIC = join(ROOT, 'client', 'public', 'music');
const REPORT = JSON.parse(readFileSync(join(ROOT, 'tools', 'music', 'measured.json'), 'utf8'));

/**
 * The music is a player-facing payload like the flyovers: it is fetched when its moment comes, one
 * file at a time, and the total is what a player who plays everything downloads. The measured
 * total is 3,026,677 bytes, plus 10%, as the house's budgets have been since they split.
 */
const MUSIC_TOTAL_BYTES = 3330000;
/** The biggest file (the menu's 120 s loop), plus 10%. */
const MUSIC_FILE_MAX_BYTES = 1300000;
/** The house masters every track alike (BS.1770 integrated), so the slot gains set the mix. */
const MASTER_LUFS = -14;
/** How far a master may sit off the house's level. */
const MASTER_LUFS_TOLERANCE = 1.2;
/** The decoded file stays under this (the house's rule for the recorded sounds: -0.3 dBFS). */
const DECODED_PEAK_MAX = -0.3;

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

test('music: the reactive slots have no tempo, so a switch crossfades over 1.5 s', () => {
  // The pack's ambient beds have no beat a grid explains (the measured share of onsets a grid
  // catches is below half on all three), so no tempo ships: the engine crossfades from now over
  // DEFAULT_FADE_S (1.5 s) instead of on a bar line (CONTRACT 9.11).
  const found = scanMusic(MUSIC);
  assert.deepEqual(parseTempo(found), {}, 'no tempo in the manifest');
  for (const slot of REACTIVE_SLOTS) {
    assert.ok(SLOTS[slot], `${slot} is one of the shipped slots`);
    assert.ok(REPORT[slot].tempoConfidence < 0.55, `${slot}: the measurement says there is no beat to time`);
    assert.equal(REPORT[slot].hasTempo, false, `${slot} ships without a tempo`);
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
    assert.equal(REPORT[slot].source, TRACKS[plan.track].file, `${slot}: the pack's own file`);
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

test('music: the licences name the pack, its author, and every track it ships', () => {
  const md = readFileSync(join(MUSIC, 'LICENSES.md'), 'utf8');
  assert.ok(md.includes(PACK.title), 'the pack is named');
  assert.ok(md.includes(PACK.author), 'its author is named');
  assert.ok(md.includes(PACK.page), 'its page is linked');
  assert.ok(md.includes('CC0'), 'its licence is CC0');
  for (const [slot, plan] of Object.entries(SLOTS)) {
    const track = TRACKS[plan.track];
    const row = md.split('\n').find((l) => l.startsWith('| ' + slot + ' |'));
    assert.ok(row, `${slot} has a row`);
    assert.ok(row.includes(track.file) && row.includes('CC0'), `${slot}: its file and the licence`);
  }
  assert.doesNotMatch(md, /CC[- ]BY|Attribution 3|Attribution 4|NonCommercial|\bNC\b/i, 'nothing that needs attribution or forbids commercial use');
});

test('music: the game\'s own licence page lists the music', () => {
  const entry = LICENSES.find((l) => l.source.startsWith('client/public/music/'));
  assert.ok(entry, 'the music is in the licence list (Settings, About)');
  assert.match(entry.licence, /CC0/, 'CC0');
  assert.ok(existsSync(join(ROOT, entry.source)), 'the licence text the build copies is there');
});
