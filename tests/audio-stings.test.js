// audio: the game's own stings (CONTRACT 9.11): the match start, the win, the loss and the rise.
//
// These four are constructions of real recordings (the cinematic hits, the riser, the low brass,
// the struck metal) - a recording played at another rate, a room is a filter, an envelope is a
// fade: none of them is generated. The glockenspiel that used to carry them (the bells in D under
// the victory's arpeggio, the defeat's falling third and the rise's two bells) left the game in
// wave 14: the owner heard it as "vibes as if it is a ninja name".
//
// The ten match-flow stings, the medal stings, the medals and the life-streak ladder are
// recordings of their own now; tests/audio-alert-palette.test.js pins them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { RECIPES, REFERENCE_LUFS } from '../tools/sfx/recipes.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));

/** The stings the game keeps for itself: the match's own moments. */
const OWN = Object.freeze(['sting:match_start', 'sting:victory', 'sting:defeat', 'sting:rise']);

test('stings: the four are the game own, built, in both formats', () => {
  for (const id of OWN) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, id + ' is built');
    for (const f of e.files) {
      for (const ext of ['webm', 'mp3']) {
        assert.ok(statSync(join(AUDIO, f + '.' + ext)).size > 0, f + '.' + ext + ' ships');
      }
    }
  }
});

/** The level a sting is built at: the loudness of the sound it replaces, plus the recipe's own lift. */
function targetOf(id) {
  const r = RECIPES.find((x) => x.id === id);
  const base = typeof r.lufs === 'number' ? r.lufs : REFERENCE_LUFS[r.ref || id];
  return base + (r.lift || 0);
}

test('stings: each sits at the loudness the moment had', () => {
  for (const id of OWN) {
    const r = RECIPES.find((x) => x.id === id);
    const base = typeof r.lufs === 'number' ? r.lufs : REFERENCE_LUFS[r.ref || id];
    assert.equal(typeof base, 'number', id + ': its reference loudness is pinned');
    const target = targetOf(id);
    const m = MEASURED[id];
    assert.ok(m, id + ' was measured by the build');
    assert.equal(m.target, Math.round(target * 10) / 10, id + ': the build built it at that level');
    for (const [i, v] of m.variants.entries()) {
      assert.ok(v.lufs <= target + 0.5 && v.lufs >= target - 1.5, id + ' v' + i + ': ' + v.lufs + ' LUFS against ' + target);
      assert.ok(v.decodedDb <= -0.3, id + ' v' + i + ': its lossy copy decodes under -0.3 dBFS');
    }
  }
});

test('stings: none of them reaches for the glockenspiel any more', () => {
  for (const r of RECIPES) {
    if (!OWN.includes(r.id)) continue;
    for (const key of r.sources) {
      assert.notEqual(key, 'glock', r.id + ': no glockenspiel');
      const s = SOURCES[key];
      assert.ok(s, key + ' is a source');
    }
  }
  // and the source table has no glockenspiel at all
  const table = readFileSync(join(ROOT, 'tools', 'sfx', 'sources.mjs'), 'utf8');
  assert.doesNotMatch(table, /['"]glock['"]/, 'no source is named for the glockenspiel');
});
