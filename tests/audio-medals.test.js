// audio: the medal family (CONTRACT 6.4 Medals, 9.11): one stinger per medal and per life streak
// step, the announcer's words for the voiced ones only, the barks in two voices; the shipped files
// and their lazily loaded table (client/src/audio/medalFiles.js, written by tools/sfx/build.mjs
// --set medals), their licences and the voices' lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEDALS, STREAKS } from '../shared/constants.js';
import { medalTier, medalVoiced } from '../shared/medals.js';
import { MEDAL_FILES } from '../client/src/audio/medalFiles.js';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { MEDAL_RECIPES, MEDAL_LUFS, ANNOUNCER_LINES, BARK_LINES } from '../tools/sfx/medalRecipes.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'client', 'public', 'audio-medals');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
/** What one browser downloads of the family (one format): it loads after the match starts. */
const BUDGET_ONE = 448 * 1024;
const ALL_IDS = [...MEDALS.map((m) => m.id), ...STREAKS.map((s) => s.id)];

test('medal sounds: every medal and every streak step has a stinger of its own, of its tier', () => {
  for (const id of ALL_IDS) {
    const e = MEDAL_FILES[`medal:${id}`];
    assert.ok(e, `${id} has its stinger`);
    assert.equal(e.tier, medalTier(id), `${id}: the stinger's tier is the medal's`);
  }
  // no two share a file, and no stinger is another one's file at another rate: each recipe is its own build
  const files = Object.values(MEDAL_FILES).flatMap((e) => e.files);
  assert.equal(new Set(files).size, files.length);
  // the family escalates: common quieter than skill, skill than rare; UNKNEELED the loudest of all
  assert.ok(MEDAL_LUFS.common < MEDAL_LUFS.skill && MEDAL_LUFS.skill < MEDAL_LUFS.rare && MEDAL_LUFS.rare < MEDAL_LUFS.signature);
  const recipe = (id) => MEDAL_RECIPES.find((r) => r.id === id);
  for (const id of ALL_IDS) assert.equal(recipe(`medal:${id}`).lufs, id === 'unkneeled' ? MEDAL_LUFS.signature : MEDAL_LUFS[medalTier(id)], id);
  // ...and in length: a common tick is short, a rare stinger long
  for (const id of ALL_IDS) {
    const ms = MEDAL_FILES[`medal:${id}`].ms;
    const [lo, hi] = { common: [150, 600], skill: [500, 1200], rare: [800, 2600] }[medalTier(id)];
    assert.ok(ms >= lo && ms <= hi, `${id}: ${ms} ms to -40 dB for its tier (${lo}-${hi})`);
  }
  // nothing that matters lives only where laptop speakers stop (as the recorded samples: at most 6 dB under 200 Hz)
  for (const [id, e] of Object.entries(MEDAL_FILES)) assert.ok(e.hp200 <= 6, `${id}: ${e.hp200} dB lost under a 200 Hz high-pass`);
  // the ladder climbs: from 5 up each step at least as long as the one before it rings
  const rare = STREAKS.filter((s) => s.tier === 'rare').map((s) => MEDAL_FILES[`medal:${s.id}`].ms);
  assert.ok(rare[rare.length - 1] > rare[0], 'the top step outlasts UNSTOPPABLE');
});

test('medal sounds: the announcer speaks the voiced medals and streak words only; barks in two voices', () => {
  for (const id of ALL_IDS) assert.equal(!!MEDAL_FILES[`voice:${id}`], medalVoiced(id), `${id}: a voice line exactly when it is voiced`);
  assert.deepEqual(Object.keys(ANNOUNCER_LINES).sort(), ALL_IDS.filter((id) => medalVoiced(id)).sort());
  for (const m of MEDALS) if (m.tier === 'common') assert.ok(!MEDAL_FILES[`voice:${m.id}`], `${m.id}: never voiced`);
  for (const line of Object.keys(BARK_LINES)) for (const who of ['a', 'b']) assert.ok(MEDAL_FILES[`bark:${line}:${who}`], `${line} in voice ${who}`);
  assert.deepEqual(Object.keys(BARK_LINES).sort(), ['down', 'frag', 'kill', 'reload', 'rise']);
  // tools/sfx/voices.py synthesises the same words
  const py = readFileSync(join(ROOT, 'tools', 'sfx', 'voices.py'), 'utf8');
  for (const [id, text] of [...Object.entries(ANNOUNCER_LINES), ...Object.entries(BARK_LINES)]) {
    const quoted = text.includes("'") ? `"${text}"` : `'${text}'`;
    assert.ok(py.includes(`'${id}': (${quoted}, `), `voices.py speaks ${id} as "${text}"`);
  }
});

test('medal sounds: the files on disk are the table\'s, within the download budget', () => {
  let webm = 0;
  const listed = new Set();
  for (const [id, e] of Object.entries(MEDAL_FILES)) {
    const hash = createHash('sha1');
    let bytes = 0;
    for (const f of e.files) {
      for (const ext of ['webm', 'mp3']) {
        const p = join(DIR, `${f}.${ext}`);
        assert.ok(existsSync(p), `${f}.${ext}`);
        const buf = readFileSync(p);
        hash.update(buf);
        bytes += buf.length;
        if (ext === 'webm') {
          webm += buf.length;
          assert.equal(buf.readUInt32BE(0), 0x1a45dfa3, `${f}.webm is a WebM (EBML) file`);
        }
        listed.add(`${f}.${ext}`);
      }
    }
    assert.equal(bytes, e.bytes, `${id}: the table's size is the files' size`);
    assert.equal(hash.digest('hex').slice(0, 10), e.v, `${id}: its version stamp matches its bytes`);
  }
  for (const f of readdirSync(DIR)) assert.ok(listed.has(f), `${f} is in the table`);
  assert.ok(webm <= BUDGET_ONE, `what a browser downloads (${webm} B) within ${BUDGET_ONE}`);
});

test('medal sounds: LICENSES.md names every source; recordings CC0, voices public domain, nothing else', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const used = new Set(Object.values(MEDAL_FILES).flatMap((e) => e.sources));
  for (const key of used) {
    const s = SOURCES[key];
    assert.ok(s, `source ${key} is described in tools/sfx/sources.mjs`);
    if (key.startsWith('piper')) {
      assert.match(s.url, /^https:\/\/huggingface\.co\/rhasspy\/piper-voices\/tree\/main\/en\/en_US\/(kristin|john|ljspeech)\//, key);
      assert.match(s.licence, /^Public domain/, `${key}: a public-domain voice`);
    } else {
      assert.match(s.licence, /^CC0 1\.0 /, `${key}: CC0 only`);
    }
    const row = md.split('\n').find((l) => l.startsWith(`| ${key} |`));
    assert.ok(row && row.includes(s.url) && row.includes(s.author), `${key}: its row, page and author`);
  }
  for (const [id, e] of Object.entries(MEDAL_FILES)) {
    assert.ok(md.includes(`\`${id}\``), `${id} is listed`);
    for (const f of e.files) assert.ok(md.includes(`../audio-medals/${f}`), f);
  }
  assert.doesNotMatch(md, /CC[- ]BY|Attribution 3|Attribution 4|NonCommercial|lessac/i, 'nothing that needs attribution, forbids commercial use or comes from a research-only corpus');
});

test('medal sounds: only the match\'s lazily loaded medal audio imports the table (never the first load)', () => {
  const importers = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(m?js)$/.test(f.name) && /(?:from\s*|import\s*\()\s*['"][^'"]*medalFiles\.js['"]/.test(readFileSync(p, 'utf8'))) importers.push(p.slice(ROOT.length + 1).replace(/\\/g, '/'));
    }
  };
  walk(join(ROOT, 'client', 'src'));
  for (const p of importers) assert.ok(['client/src/audio/medalFiles.js', 'client/src/audio/medals.js'].includes(p), `${p} must not import the medal table`);
});
