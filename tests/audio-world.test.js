// audio: the world block, recorded (rec-world, CONTRACT 9.11): distant fire, impacts, the near miss,
// casings, bounces, explosions, the body and the ambience. Every id of the block has recorded files or is
// cut on purpose (and silent, never synthesised); every recording's licence is CC0, quoted from its page;
// the block fits its size budget; beds loop seamlessly with no repeat inside 30 s; the recipes synthesise
// nothing; and the measured sounds keep their jobs apart (a crack is a snap, glass is bright, a ricochet
// rings on, a far report has a tail).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { WORLD_COMBAT_IDS, WORLD_AMBIENCE_IDS, WORLD_CUT, RECORDED_ONLY } from '../client/src/audio/recordedOnly.js';
import { LICENSES } from '../client/src/ui/shell/licenses.js';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { WORLD_RECIPES, WORLD_REFERENCE } from '../tools/sfx/world.mjs';
import { circularBody, padLoop, SR } from '../tools/sfx/lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const WORLD = [...WORLD_COMBAT_IDS, ...WORLD_AMBIENCE_IDS];
/** What a browser downloads of the block (Opus in WebM), and both formats as shipped.
 *  Raised 1.8 -> 2.0 MiB (2026-12-19): measured 1,921,980 B after tinnitus grew 1 -> 3 variants
 *  and distant:hydra joined the block. Raised 2.0 -> 2.2 MiB webm and 4.6 -> 5.2 MiB both
 *  (2026-12-23, DS295): measured 2,147,484 B webm / 5,128,856 B both after the five ElevenLabs
 *  emitter takes (+570,868 B both formats) joined emit:ac, emit:generator and emit:fire.
 *  The five alternates were dropped again 2026-12-28 (portal cap, -570,868 B both): the caps
 *  above are ceilings, not re-measured baselines, so they do not move for a deletion. */
const BUDGET_WEBM = 2.2 * 1024 * 1024;
const BUDGET_BOTH = 5.2 * 1024 * 1024;
const BEDS = ['amb:wind', 'amb:desert', 'amb:range', 'amb:harbour', 'amb:room'];
const EMITTERS = ['emit:generator', 'emit:ac', 'emit:fire'];
const FS_QUOTE = 'You can copy, modify, distribute and perform the sound, even for commercial purposes, all without the need of asking permission to the author.';
const KENNEY_QUOTE = 'This content is free to use in personal, educational and commercial projects.';

test('world: every id of the block is recorded or cut on purpose, never both, and a cut says why', () => {
  for (const id of WORLD) {
    const has = !!SAMPLE_FILES[id];
    const cut = Object.prototype.hasOwnProperty.call(WORLD_CUT, id);
    assert.ok(has !== cut, `${id}: ${has ? 'recorded and cut' : 'neither recorded nor cut'}`);
    if (cut) assert.ok(WORLD_CUT[id].length >= 40, `${id}: the cut says why`);
  }
  for (const id of Object.keys(WORLD_CUT)) assert.ok(RECORDED_ONLY.has(id), `${id} is silent, not synthesised`);
  // every recipe of the block is in the block, built, and normalised to the sound it replaces
  for (const r of WORLD_RECIPES) {
    assert.ok(WORLD.includes(r.id), r.id);
    assert.equal(r.group, 'world');
    assert.equal(typeof WORLD_REFERENCE[r.id], 'number', `${r.id}: its reference loudness is pinned`);
    assert.ok(SAMPLE_FILES[r.id], `${r.id} is built (node tools/sfx/build.mjs)`);
  }
  assert.equal(WORLD_RECIPES.length + Object.keys(WORLD_CUT).length, 68); // +distant:hydra (the RPG launcher's far report, the launcher lane)
});

/** DS299 (2026-12-24): the distant reports ship three takes each, the Mantis four. The dropped
 *  second take of eleven ids was the second cut from a source recording already used by the
 *  first (in kr7/warden/bulwark the very same shot re-cut at another tape speed: shipped
 *  envelope correlations 0.987-0.999); the Mantis keeps four because its four takes are four
 *  distinct recordings. Saves 11 takes x 2 formats = 22 files against the portal cap. */
const DISTANT_TAKES = {
  'distant:bulwark': 3, 'distant:cinder': 3, 'distant:hammer': 3, 'distant:hydra': 3,
  'distant:judge': 3, 'distant:kr7': 3, 'distant:longbow': 3, 'distant:mantis': 4,
  'distant:meridian': 3, 'distant:p9': 3, 'distant:vesper': 3, 'distant:warden': 3,
};

test('world: distant reports ship their pinned take counts, recipe and files in step (ds299)', () => {
  const distant = WORLD.filter((x) => x.startsWith('distant:')).sort();
  assert.deepEqual(distant, Object.keys(DISTANT_TAKES).sort(), 'the twelve distant ids');
  for (const [id, takes] of Object.entries(DISTANT_TAKES)) {
    const r = WORLD_RECIPES.find((x) => x.id === id);
    assert.equal(r.variants, takes, `${id}: its recipe makes ${takes} takes`);
    assert.equal(SAMPLE_FILES[id].files.length, takes, `${id}: ${takes} files ship in each format`);
    assert.ok(SAMPLE_FILES[id].files.every((f) => existsSync(join(AUDIO, `${f}.webm`)) && existsSync(join(AUDIO, `${f}.mp3`))), `${id}: both formats present`);
  }
});

/** The emitters' shipped takes, one loop pair per file, pinned exactly. DS295's ElevenLabs
 *  alternates (further pairs, measured by DS293) were dropped 2026-12-28 (portal 1,500-file
 *  cap): each emitter keeps its original recording only, as a single `loop`. */
const EMIT_LOOPS = {
  'emit:ac': [[0.12, 10.1427]],
  'emit:generator': [[0.12, 12.1077]],
  'emit:fire': [[0.12, 16.12]],
};

test('world: beds loop for 30 s or more between their loop points, emitters loop, one-shots do not', () => {
  for (const id of WORLD) {
    const e = SAMPLE_FILES[id];
    if (!e) continue;
    const loops = BEDS.includes(id) || EMITTERS.includes(id);
    const pairs = e.loops || (e.loop ? [e.loop] : null);
    assert.equal(!!pairs, loops, `${id}: ${loops ? 'a loop' : 'a one-shot'}`);
    if (!loops) continue;
    assert.equal(e.files.length, pairs.length, `${id}: one loop pair per file`);
    if (EMITTERS.includes(id)) {
      assert.deepEqual(pairs, EMIT_LOOPS[id], `${id}: its shipped loop pair`);
      assert.equal(e.files.length, EMIT_LOOPS[id].length, `${id}: the original take only (the alternates were dropped)`);
      assert.ok(!e.loops, `${id}: a single \`loop\`, no multi-take \`loops\``);
    } else {
      assert.equal(e.files.length, 1, `${id}: a bed is one file`);
      assert.ok(!e.loops, `${id}: a bed keeps the single \`loop\` shape`);
    }
    for (const [a, b] of pairs) {
      assert.ok(a >= 0.1, `${id}: a margin before the loop (${a} s)`);
      if (BEDS.includes(id)) assert.ok(b - a >= 30, `${id}: ${(b - a).toFixed(1)} s loop: no repeat inside 30 s`);
      else assert.ok(b - a >= 8, `${id}: ${(b - a).toFixed(1)} s loop`);
    }
  }
});

test('world: a loop is seamless: its last sample runs on into its first as the recording ran on, at an even level', () => {
  // brown-ish noise: neighbouring samples close, so a seam would stand out against the steps around it
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const x = new Float32Array(SR * 5);
  let v = 0;
  for (let i = 0; i < x.length; i++) x[i] = v = v * 0.98 + rnd() * 0.1;
  const len = SR * 3;
  const [y] = circularBody([x], SR / 2, len, SR / 4);
  assert.equal(y.length, len);
  const steps = [];
  for (let i = 1; i < len; i++) steps.push(Math.abs(y[i] - y[i - 1]));
  steps.sort((a, b) => a - b);
  const seam = Math.abs(y[0] - y[len - 1]);
  assert.ok(seam <= steps[Math.floor(steps.length * 0.999)], `the seam (${seam.toFixed(4)}) is a step like the others`);
  // equal power across the crossfade: the level of the first quarter second within 1.5 dB of the rest
  const rms = (a, b) => Math.sqrt(y.slice(a, b).reduce((t, q) => t + q * q, 0) / (b - a));
  const db = 20 * Math.log10(rms(0, SR / 4) / rms(SR / 4, len));
  assert.ok(Math.abs(db) < 1.5, `crossfade level ${db.toFixed(2)} dB`);
  // the file carries the loop with itself either side, and the loop points name it
  const { chans, loop } = padLoop([y], 0.12 * SR);
  assert.deepEqual(loop, [0.12, 0.12 + 3]);
  const z = chans[0];
  for (const i of [0, 1, 100, len - 1]) assert.equal(z[0.12 * SR + i], y[i]);
  assert.equal(z[0], y[len - 0.12 * SR]);
  assert.equal(z[z.length - 1], y[0.12 * SR - 1]);
});

test('world: the recipes synthesise nothing: world.mjs imports filters and cut helpers only', () => {
  // Kept as a pin (the import list): a module's imports are a build-time graph with no runtime
  // seam. The banned-generator half is behavioural below: every recipe's takes are recordings.
  const src = readFileSync(join(ROOT, 'tools', 'sfx', 'world.mjs'), 'utf8');
  const imports = [...src.matchAll(/^import\s+\{([^}]*)\}\s+from\s+'([^']+)';/gm)].map((m) => [m[2], m[1].split(',').map((n) => n.trim()).filter(Boolean)]);
  const allowed = { '../../client/src/audio/synth/dspCore.js': ['biquad', 'hp1', 'lp1'], './lib.mjs': ['circularBody', 'alignedLength'] };
  assert.equal(imports.length, (src.match(/^import\s/gm) || []).length, 'every import is a named one');
  for (const [from, names] of imports) {
    assert.ok(allowed[from], `world.mjs imports ${from}`);
    for (const n of names) assert.ok(allowed[from].includes(n), `${n} from ${from}`);
  }
  for (const r of WORLD_RECIPES) {
    assert.ok(r.sources.length > 0 && r.sources.every((k) => SOURCES[k]), `${r.id}: its takes are recordings in the table`);
  }
});

test('world: every recording is CC0, its licence quoted from its page, with its page, author and download address', () => {
  const md = readFileSync(join(AUDIO, 'LICENSES.md'), 'utf8');
  const section = md.slice(md.indexOf('## The world, impacts, body and ambience'));
  assert.ok(section.length > 100, 'LICENSES.md has the block\'s section');
  const keys = new Set(WORLD.filter((id) => SAMPLE_FILES[id]).flatMap((id) => SAMPLE_FILES[id].sources));
  assert.ok(keys.size >= 40);
  // DS294: one shipped take is the owner's ElevenLabs generation (commercial account,
  // 2026-12-23; DS295's five emitter alternates were dropped 2026-12-28), not a freesound page:
  // its provenance is that account and date, and no page quote exists to carry.
  const ELEVENLABS = new Set(['elHydraDistant']);
  for (const key of keys) {
    const s = SOURCES[key];
    assert.ok(s, key);
    const row = section.split('\n').find((l) => l.startsWith(`| ${key} |`));
    assert.ok(row, `${key} has a row in the block's section`);
    if (ELEVENLABS.has(key)) {
      assert.match(s.licence, /^ElevenLabs Sound Effects(?: \(commercial account\)|, commercial plan), generated 2026-12-23$/, `${key}: provenance`);
      assert.ok(s.author && s.note, key);
      assert.ok(row.includes(s.author) && row.includes(s.licence), `${key}: its row names the account and date`);
      continue;
    }
    assert.match(s.licence, /^CC0 1\.0 /, `${key}: CC0`);
    const kenney = s.url.startsWith('https://kenney.nl/');
    assert.equal(s.quote, kenney ? KENNEY_QUOTE : FS_QUOTE, `${key}: the licence as its page words it`);
    assert.match(s.url, kenney ? /^https:\/\/kenney\.nl\/assets\/[a-z-]+$/ : /^https:\/\/freesound\.org\/people\/[^/]+\/sounds\/\d+\/$/, key);
    assert.ok(s.get && (kenney ? s.get.startsWith('kenney:') : s.get.startsWith('https://cdn.freesound.org/previews/')), `${key}: where fetch.mjs downloads it`);
    assert.ok(s.author && s.note, key);
    assert.ok(row.includes(s.url) && row.includes(s.author) && row.includes(s.quote), `${key}: page, author and the quoted licence`);
  }
  for (const key of ELEVENLABS) assert.ok(keys.has(key), `${key}: its take ships in the block`);
  for (const key of ['elAc2', 'elAc3', 'elGen2', 'elGen3', 'elFire3']) assert.ok(!keys.has(key), `${key}: its alternate take was dropped (2026-12-28)`);
  for (const id of WORLD) {
    if (SAMPLE_FILES[id]) assert.ok(section.includes(`\`${id}\``), `${id} is listed with its files`);
  }
  // The world's own block is CC0 but the one ElevenLabs take above. The announcer's voice lines are CC BY and credited.
  assert.doesNotMatch(section, /CC[- ]BY|Attribution 3|Attribution 4|NonCommercial/i, 'the world block is CC0');
});

test('world: the in-game licences list links the recorded sounds\' credits', () => {
  const l = LICENSES.find((x) => x.source === 'client/public/audio/LICENSES.md');
  assert.ok(l, 'Settings > Licences lists the recorded sounds');
  assert.match(l.licence, /CC0/);
  assert.match(l.name, /sound/i);
});

test('world: the block fits its budget: 1.8 MB of Opus for a browser (MP3 copies apart)', () => {
  let webm = 0;
  let mp3 = 0;
  for (const id of WORLD) {
    const e = SAMPLE_FILES[id];
    if (!e) continue;
    for (const f of e.files) {
      webm += statSync(join(AUDIO, `${f}.webm`)).size;
      mp3 += statSync(join(AUDIO, `${f}.mp3`)).size;
    }
  }
  assert.ok(webm <= BUDGET_WEBM, `the block's Opus files: ${(webm / 1024).toFixed(0)} KB, within ${BUDGET_WEBM / 1024} KB`);
  assert.ok(webm + mp3 <= BUDGET_BOTH, `both formats: ${((webm + mp3) / 1024).toFixed(0)} KB`);
  // the place is per map: one map's beds, emitters and one-shots are a fraction of it
  const harbour = ['amb:harbour', 'amb:wind', 'amb:room', 'amb:gull', 'amb:creak', 'amb:buoy', 'amb:halyard', 'amb:gust'];
  let map = 0;
  for (const id of harbour) for (const f of SAMPLE_FILES[id]?.files || []) map += statSync(join(AUDIO, `${f}.webm`)).size;
  assert.ok(map <= 700 * 1024, `a map's place: ${(map / 1024).toFixed(0)} KB`);
});

test('world: the sounds keep their jobs apart (measured by the build: length to -40 dB, centroid)', () => {
  const e = (id) => SAMPLE_FILES[id];
  // the near miss: a crack is a snap, short and bright; the whizz is the bullet's own pitch, longer
  assert.ok(e('crack').ms <= 150 && e('crack').hz >= 3000, `crack ${e('crack').ms} ms, ${e('crack').hz} Hz`);
  assert.ok(e('whizz').ms <= 400, `whizz ${e('whizz').ms} ms`);
  // impacts say what was hit: short; glass and metal ring brighter than earth, rubber and flesh
  for (const id of WORLD.filter((x) => x.startsWith('impact:'))) assert.ok(e(id).ms <= 450, `${id} ${e(id).ms} ms`);
  for (const bright of ['impact:glass', 'impact:metal']) {
    for (const dull of ['impact:dirt', 'impact:rubber', 'impact:flesh', 'impact:soft']) assert.ok(e(bright).hz > e(dull).hz, `${bright} (${e(bright).hz} Hz) over ${dull} (${e(dull).hz} Hz)`);
  }
  // a ricochet rings on past an impact
  assert.ok(e('ricochet').ms >= 150, `ricochet ${e('ricochet').ms} ms`);
  // distant reports carry a tail: the place answering
  for (const id of WORLD.filter((x) => x.startsWith('distant:'))) assert.ok(e(id).ms >= 250, `${id} ${e(id).ms} ms`);
  // the near frag rolls on; the flashbang is a bang, shorter
  assert.ok(e('explosion:frag').ms >= 800 && e('explosion:flash').ms < e('explosion:frag').ms);
  // the heartbeat carries on a laptop speaker: its weight is above 150 Hz (hp200 is checked for every file)
  assert.ok(e('heartbeat').hp200 <= 6);
});
