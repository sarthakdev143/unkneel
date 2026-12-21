// audio: surface distinctness (CONTRACT 9.11, CRITIQUE 4.3). The recorded footsteps, landings and
// impacts are one recording per surface class; §27 refuted the "same template" reading of equal
// sizes, but nothing yet pinned the null case: no two surface classes may share a file (or its
// bytes), every class the surface table routes to must have its voices, and within each family the
// measured centroid, loudness and length keep every pair apart by the CONTRACT 9.11 floor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { SOUND_INDEX } from '../client/src/audio/soundIndex.js';
import { FOOTSTEP_CLASSES, IMPACT_CLASSES, SURFACE_LIST } from '../shared/materials.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO = join(ROOT, 'client', 'public', 'audio');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));

/** CONTRACT 9.11: within a family every pair of surface classes clears this signature distance. */
const DISTANCE_FLOOR = 0.25;
const CENTROID_SEPARATION = Math.log2(1.8); // CONTRACT 9.11: 1.8x centroid separation
const LEVEL_BAND = 6; // CONTRACT 9.11: 6 dB out of a family's reference

/** The cues the mix routes to: every surface's footstep, landing and impact class, plus flesh. */
function routedIds() {
  const ids = new Set(['impact:flesh']);
  for (const s of SURFACE_LIST) {
    ids.add(`step:${s.footstep}`);
    ids.add(`land:${s.footstep}`);
    ids.add(`impact:${IMPACT_CLASSES.includes(s.impact) ? s.impact : 'stone'}`);
  }
  return [...ids];
}

const FAMILIES = {
  step: FOOTSTEP_CLASSES.map((c) => `step:${c}`),
  land: FOOTSTEP_CLASSES.map((c) => `land:${c}`),
  impact: IMPACT_CLASSES.map((c) => `impact:${c}`),
};

test('distinct: every surface class the mix routes to has recorded voices in the bank', () => {
  const catalogue = new Set(SOUND_INDEX.map((e) => e.id));
  const routed = routedIds();
  for (const id of routed) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, `${id}: recorded files exist`);
    assert.ok(catalogue.has(id), `${id}: a catalogue id`);
    assert.ok(e.files.length >= 1, `${id}: at least one take`);
    for (const f of e.files) {
      assert.ok(existsSync(join(AUDIO, `${f}.webm`)) && existsSync(join(AUDIO, `${f}.mp3`)), `${id}: ${f} ships both formats`);
    }
  }
  for (const family of Object.values(FAMILIES)) for (const id of family) assert.ok(routed.includes(id), `${id} is routed`);
});

test('distinct: no two surface classes share a sample file or its bytes (the null case)', () => {
  const cues = Object.values(FAMILIES).flat();
  const byFile = new Map();
  const byHash = new Map();
  const byStamp = new Map();
  for (const id of cues) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, `${id}: recorded files exist`);
    for (const f of e.files) {
      assert.ok(!byFile.has(f), `${id} reuses ${f}, already ${byFile.get(f)}: two surfaces share a file`);
      byFile.set(f, id);
      for (const ext of ['webm', 'mp3']) {
        const h = createHash('sha1').update(readFileSync(join(AUDIO, `${f}.${ext}`))).digest('hex');
        assert.ok(!byHash.has(h), `${id}'s ${f}.${ext} is byte-identical to ${byHash.get(h)}: one recording under two names`);
        byHash.set(h, `${id}:${f}.${ext}`);
      }
    }
    assert.ok(!byStamp.has(e.v), `${id} and ${byStamp.get(e.v)} have the same version stamp ${e.v}: the same bytes`);
    byStamp.set(e.v, id);
  }
});

test('distinct: within each family every pair of surfaces clears the CONTRACT 9.11 measured floor', () => {
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const feature = (id) => {
    const e = SAMPLE_FILES[id];
    const m = MEASURED[id];
    assert.ok(e && m, `${id}: table and measured data exist`);
    assert.ok(e.hz > 0, `${id}: a spectral centroid`);
    assert.equal(m.variants.length, e.files.length, `${id}: every take is measured`);
    return { hz: e.hz, lufs: mean(m.variants.map((v) => v.lufs)), len: mean(m.variants.map((v) => v.lenMs)) };
  };
  // CONTRACT 9.11: d = sqrt((log2(hz ratio)/log2 1.8)^2 + (dLUFS/6)^2 + (log2(len ratio)/log2 1.8)^2)
  const distance = (a, b) => Math.hypot(
    Math.abs(Math.log2(a.hz / b.hz)) / CENTROID_SEPARATION,
    Math.abs(a.lufs - b.lufs) / LEVEL_BAND,
    Math.abs(Math.log2(a.len / b.len)) / CENTROID_SEPARATION,
  );
  for (const [family, ids] of Object.entries(FAMILIES)) {
    const f = Object.fromEntries(ids.map((id) => [id, feature(id)]));
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = f[ids[i]];
        const b = f[ids[j]];
        const d = distance(a, b);
        assert.ok(d >= DISTANCE_FLOOR,
          `${ids[i]} vs ${ids[j]} (${family}): distance ${d.toFixed(3)} under the ${DISTANCE_FLOOR} floor ` +
          `(centroid ${a.hz}/${b.hz} Hz, level ${a.lufs.toFixed(2)}/${b.lufs.toFixed(2)} LUFS, length ${a.len.toFixed(0)}/${b.len.toFixed(0)} ms)`);
      }
    }
  }
});
