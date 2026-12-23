// audio: the folder's manifest (tools/sfx/manifest.mjs). What every clip ships as, how many bytes
// each format takes, and the ids that have one format but not the other: the numbers the
// single-format decision rests on. The pairs are symmetric today and that list is pinned, so a new
// asymmetry fails here instead of shipping (dropping a format is a later, measured decision).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AUDIO_FORMATS, scanAudio } from '../tools/sfx/manifest.mjs';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { SOUND_INDEX } from '../client/src/audio/soundIndex.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');

test('manifest: what the tool reports is a fresh readdir/stat scan of the folder', () => {
  const m = scanAudio(AUDIO);
  // the same folder, scanned independently: same ids, same bytes, same totals
  const ids = {};
  for (const f of readdirSync(AUDIO)) {
    const x = /^(.+)\.(webm|mp3)$/.exec(f);
    if (!x) continue;
    (ids[x[1]] ||= {})[x[2]] = statSync(join(AUDIO, f)).size;
  }
  assert.deepEqual(m.ids, ids, 'the manifest is the disk, not a remembered table');
  assert.deepEqual(m.formats, AUDIO_FORMATS);
  let files = 0;
  for (const x of AUDIO_FORMATS) {
    const sum = Object.values(ids).reduce((n, have) => n + (have[x] || 0), 0);
    assert.equal(m.total[x], sum, `${x}: the total is the files' bytes`);
    assert.ok(m.total[x] > 0, `${x}: the game ships it`);
  }
  for (const have of Object.values(ids)) files += Object.keys(have).length;
  assert.equal(files, readdirSync(AUDIO).filter((f) => /\.(webm|mp3)$/.test(f)).length, 'every file counted once');
});

test('manifest: every id in the table is a catalogue id and ships both formats', () => {
  const m = scanAudio(AUDIO);
  const catalogue = new Set(SOUND_INDEX.map((e) => e.id));
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    assert.ok(catalogue.has(id), `${id} is a sound id of the game (soundIndex.js)`);
    for (const f of e.files) {
      const have = m.ids[f];
      assert.ok(have, `${f} is in the folder`);
      for (const x of AUDIO_FORMATS) assert.ok(have[x] > 0, `${f}.${x} ships`);
    }
  }
});

test('manifest: one-shot census — single-variant one-shots are exactly the intentional set (CRITIQUE 1.13)', () => {
  // CRITIQUE §1.13 named hit:kill, hit:confirm, respawn, ui:levelup, ui:xp, ui:unlock, tinnitus and
  // the three outcome stings as single-variant; all ten now ship three takes, and CONTRACT's
  // "three takes each" claims (shots, alert layer, medals, board) hold against the table. What
  // remains single-variant plays the same file every time (bank.pickVariant returns 0), so the set
  // is pinned exactly: a new one-shot must bring siblings, or be added here deliberately. The eight
  // voice lines say one line per milestone; explosion:smoke is one flare hiss; the eight zmb cues
  // are one-variant catalogue cues (audio-zombies pins their variant counts). Loop beds/emitters
  // (the `loop` rows) are single-file by design and outside the one-shot census.
  const single = Object.entries(SAMPLE_FILES)
    .filter(([, e]) => !e.loop && !e.loops && e.files.length === 1)
    .map(([id]) => id)
    .sort();
  assert.deepEqual(single, [
    'explosion:smoke',
    'voice:near_victory', 'voice:one_minute',
    'voice:streak10', 'voice:streak15', 'voice:streak20', 'voice:streak5', 'voice:streak6', 'voice:streak7',
    'zmb:boss_slam', 'zmb:boss_slam_warn', 'zmb:boss_thunder', 'zmb:cryo', 'zmb:grave_warn',
    'zmb:nuke_blast', 'zmb:nuke_siren', 'zmb:screamer_sonic',
  ], 'every other one-shot has two or more takes (the bank never repeats the last one)');
  for (const id of ['hit:kill', 'hit:confirm', 'respawn', 'ui:levelup', 'ui:xp', 'ui:unlock', 'tinnitus', 'sting:victory', 'sting:defeat', 'sting:draw']) {
    assert.ok(SAMPLE_FILES[id].files.length >= 2, `${id}: multi-variant since CRITIQUE 1.13`);
  }
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    if (e.loop) assert.equal(e.files.length, 1, `${id}: a loop bed/emitter is one file`);
  }
  // DS295: the three prop emitters are multi-take loops (`loops`, one exact pair per file, aligned
  // with `files`): the shipped take first, then the ElevenLabs alternates. No other loop may grow
  // takes: it is added here deliberately, with its pairs pinned in audio-world.test.js.
  const MULTI_LOOP = { 'emit:ac': 3, 'emit:generator': 3, 'emit:fire': 2 };
  for (const [id, e] of Object.entries(SAMPLE_FILES)) {
    if (e.loops) {
      assert.ok(id in MULTI_LOOP, `${id}: a multi-take loop (only emit:ac/generator/fire)`);
      assert.equal(e.files.length, MULTI_LOOP[id], `${id}: ${MULTI_LOOP[id]} takes`);
      assert.equal(e.loops.length, e.files.length, `${id}: one loop pair per file`);
      for (const p of e.loops) assert.ok(p[1] > p[0] && p[0] >= 0.1, `${id}: sane pair [${p}]`);
    }
  }
  for (const id of Object.keys(MULTI_LOOP)) assert.ok(SAMPLE_FILES[id]?.loops, `${id} ships its takes`);
});

test('manifest: the format pairs are symmetric today; this is the pinned asymmetry list', () => {
  // Pinned: every clip in client/public/audio ships a .webm (Opus) and an .mp3 (587 pairs, none
  // asymmetric). A new entry here is a clip with one format only: add its pair, or record the
  // asymmetry here deliberately with the reason. Never replace this with an assert that any
  // asymmetry is fine: a lone copy is a 404 on the browsers that ask for the other format.
  assert.deepEqual(scanAudio(AUDIO).asymmetric, {});
});

test('manifest: it reads the folder it is given, live (a clip added, half-paired or completed shows up)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-audio-manifest-'));
  try {
    writeFileSync(join(dir, 'clip-1.webm'), Buffer.alloc(11));
    writeFileSync(join(dir, 'clip-1.mp3'), Buffer.alloc(7));
    writeFileSync(join(dir, 'LICENSES.md'), 'not audio');
    let m = scanAudio(dir);
    assert.deepEqual(m.ids, { 'clip-1': { webm: 11, mp3: 7 } });
    assert.deepEqual(m.total, { webm: 11, mp3: 7 });
    assert.deepEqual(m.asymmetric, {});
    // a second clip arrives with one format only: reported, not hidden
    writeFileSync(join(dir, 'clip-2.webm'), Buffer.alloc(5));
    m = scanAudio(dir);
    assert.deepEqual(m.asymmetric, { 'clip-2': ['webm'] });
    // and once its sibling lands the pair is whole again
    writeFileSync(join(dir, 'clip-2.mp3'), Buffer.alloc(3));
    m = scanAudio(dir);
    assert.deepEqual(m.asymmetric, {});
    assert.deepEqual(m.ids['clip-2'], { webm: 5, mp3: 3 });
    assert.deepEqual(m.total, { webm: 16, mp3: 10 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
