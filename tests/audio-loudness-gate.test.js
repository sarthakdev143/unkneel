// audio: the loudness gate over every sound measured.json holds (CONTRACT 9.11). The build levels each
// recorded take to its recipe's reference (RECIPES.lufs, else REFERENCE_LUFS, plus the recipe's lift) and
// writes what it measured per take. The foley (audio-foley) and the alert layer (audio-alert-palette) pin
// their own families against their own references; this file covers every measured family: each take
// against its target, each target against its recipe's reference, and each family's targets against the
// family's median — plus the bank-wide ceilings of CONTRACT 9.11: every take built to peak at -1 dBFS or
// lower, and its lossy copy decoding under -0.3 dBFS (the family tests pin the decoded half for their own
// families; this file pins both halves over the whole measured bank). Windows below are stated from the
// data of 2026-12-17 (157 sounds, 420 takes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { RECIPES, REFERENCE_LUFS } from '../tools/sfx/recipes.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));
const CATALOGUE = buildCatalogue();
const CAT_OF = new Map(CATALOGUE.map((e) => [e.id, e.cat]));
const RECIPE_OF = new Map(RECIPES.map((r) => [r.id, r]));
const IDS = Object.keys(MEASURED);
const categoryOf = (id) => CAT_OF.get(id) ?? 'foley';

/**
 * How far over its target a take may sit: none. The build normalises every take to its target and a peak
 * or decoded cap can only take it under; the largest overshoot measured is 0.0 LU across all 420 takes.
 * 0.5 leaves measured.json's 0.1 rounding and catches a mis-mastered take or a corrupted measurement.
 */
const OVER = 0.5;
/**
 * How far under its target a take may sit, by family: a take under its target was held there by a cap
 * (the limiter's maxLimit, the peak caps, a lossy copy decoded under -0.3 dBFS), never by levelling.
 * Each window is the deepest cap-held take measured in the family plus about 1 LU: mech 4.5
 * (belt:box_off at the limiter), foley 4.2 (slide), land 5.6 (land:sand v1 at the limiter's 10 dB cap),
 * impact 3.0 (impact:wood), zombie 3.2 (zmb:claw), step 2.4 (step:gravel), shell 1.5, distant 1.3,
 * alert 1.3, crack 0.8, explosion 1.9 (explosion:frag at its limiter; measured first in the
 * 2026-12-19 full regen); every other family is within 0.1 LU of its target. A take 3 LU or more
 * further under than its family has ever gone is a mis-mastered file.
 */
const UNDER = Object.freeze({
  mech: 5.5, foley: 5.5, land: 6.5, impact: 4, zombie: 4.5, step: 3.5, shell: 2.5, distant: 2.5, alert: 2.5, crack: 2, explosion: 3, DEFAULT: 1.5,
});
/**
 * How far a family's targets may sit from the family's median (families of three or more measured
 * sounds): the widest gap measured in the family plus about 1 LU. The mix keeps deliberate ladders:
 * ui:hover -33.5 against ui:levelup -16.2 (9.8), the alert layer's score -24 and countdown -26 against
 * its stings at -12 (9.9), mech's dry fire and ADS at -30 against a pump at -17.7 (7.8), foley's gear
 * -28.2 against a slide -13.4 (7.5), the beds' per-place levels (-22.3..-14.4 around -19.9, 5.5).
 * Those windows are wide by nature; the tight families (zombie 0.0,
 * impact 1.9, sting 2.4, distant 3.4, step 5.6) are where an outlier shows at once. Families of one or
 * two measured sounds (crack, smoke) have no median worth gating. Windows restated 2026-12-19 when
 * the full regen measured every family (bed/body/emitter/feedback/shell stated then; impact and
 * shot widened to their widest measured gaps + 1: impact 4.2 -> 5.2, shot 4.6 -> 5.6).
 */
const CLUSTER = Object.freeze({
  mech: 9, ambient: 5.5, foley: 8.5, distant: 4.5, impact: 5.2, land: 5.5, alert: 11, shot: 5.6, step: 7, sting: 3.5, ui: 11, zombie: 1, bed: 6.5, bounce: 4.7, body: 9.2, emitter: 2.3, feedback: 8.2, shell: 5.3,
});
const CLUSTER_MIN = 3;

/** The median of a list of numbers. */
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

test('loudness: measured.json measures catalogue sounds, a target and one or more takes each; its gaps are reported', (t) => {
  assert.ok(IDS.length > 0, 'measured.json holds sounds');
  assert.deepEqual(IDS.filter((id) => !CAT_OF.has(id)), [], 'every measured id is a catalogue id');
  for (const id of IDS) {
    const m = MEASURED[id];
    assert.equal(typeof m.target, 'number', `${id}: a frozen target`);
    assert.ok(Array.isArray(m.variants) && m.variants.length > 0, `${id}: at least one take`);
    for (const [i, v] of m.variants.entries()) assert.equal(typeof v.lufs, 'number', `${id} v${i}: a measured loudness`);
  }
  const takes = IDS.reduce((n, id) => n + MEASURED[id].variants.length, 0);
  const unmeasured = CATALOGUE.map((e) => e.id).filter((id) => !(id in MEASURED));
  t.diagnostic(`${IDS.length} sounds / ${takes} takes measured of ${CATALOGUE.length} catalogue ids`);
  t.diagnostic(`${unmeasured.length} catalogue ids unmeasured (the gate covers the measured set): ${unmeasured.join(', ')}`);
});

test('loudness: no measured take peaks over -1 dBFS, and no lossy copy decodes over -0.3 dBFS', (t) => {
  // CONTRACT 9.11: every recorded file is built to peak at -1 dBFS or lower; measured 2026-12-19 the
  // bank's hottest take peaks at exactly -1.0 and its hottest decoded copy at -0.31. The 0.05 on the peak
  // is measured.json's rounding, as on the targets below. A take over either ceiling is a mis-mastered
  // file (or a stale measurement: audio-samples pins the files' bytes, so this fails fresh either way).
  const offenders = [];
  let peakMax = -Infinity;
  let decodedMax = -Infinity;
  for (const id of IDS) {
    for (const [i, v] of MEASURED[id].variants.entries()) {
      peakMax = Math.max(peakMax, v.peakDb);
      decodedMax = Math.max(decodedMax, v.decodedDb);
      if (v.peakDb > -1 + 0.05) offenders.push(`${id} v${i}: peaks at ${v.peakDb} dBFS (ceiling -1)`);
      if (v.decodedDb > -0.3) offenders.push(`${id} v${i}: decodes to ${v.decodedDb} dBFS (ceiling -0.3)`);
    }
  }
  t.diagnostic(`bank hottest take peaks at ${peakMax} dBFS; hottest decoded copy ${decodedMax} dBFS`);
  assert.deepEqual(offenders, [], `${offenders.length} take(s) over a peak ceiling:\n${offenders.slice(0, 8).join('\n')}`);
});

test('loudness: every measured take sits within its target\'s window for its family', (t) => {
  const offenders = [];
  for (const id of IDS) {
    const m = MEASURED[id];
    const family = categoryOf(id);
    const under = UNDER[family] ?? UNDER.DEFAULT;
    for (const [i, v] of m.variants.entries()) {
      const dev = Math.round((v.lufs - m.target) * 10) / 10;
      if (dev > OVER || dev < -under) offenders.push({ id, take: i, family, lufs: v.lufs, target: m.target, dev, window: `${-under}..+${OVER}` });
    }
  }
  offenders.sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));
  const worst = offenders.slice(0, 8).map((o) => `${o.id} v${o.take} ${o.lufs} against ${o.target} (${o.dev > 0 ? '+' : ''}${o.dev} LU, ${o.family} window ${o.window})`);
  t.diagnostic(`${IDS.reduce((n, id) => n + MEASURED[id].variants.length, 0)} takes checked; ${offenders.length} outside their window`);
  assert.deepEqual(offenders, [], `${offenders.length} take(s) outside their target's window:\n${worst.join('\n')}`);
});

test('loudness: every measured target is the reference its recipe names', (t) => {
  const offenders = [];
  let checked = 0;
  for (const id of IDS) {
    const r = RECIPE_OF.get(id);
    if (!r) continue;
    const base = typeof r.lufs === 'number' ? r.lufs : REFERENCE_LUFS[r.ref || r.id];
    if (base === undefined) continue;
    checked++;
    const ref = base + (r.lift || 0);
    if (Math.abs(MEASURED[id].target - ref) > 0.05) offenders.push(`${id}: measured target ${MEASURED[id].target}, reference ${ref}`);
  }
  t.diagnostic(`${checked} targets checked against their recipe's reference; ${IDS.length - checked} have none (rendered at build time)`);
  assert.deepEqual(offenders, [], `measured targets off their references:\n${offenders.join('\n')}`);
});

test('loudness: each family\'s targets cluster around the family median', (t) => {
  const byFamily = new Map();
  for (const id of IDS) {
    const family = categoryOf(id);
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family).push({ id, target: MEASURED[id].target });
  }
  const offenders = [];
  const lines = [];
  for (const [family, rows] of byFamily) {
    if (rows.length < CLUSTER_MIN) continue;
    const win = CLUSTER[family];
    assert.equal(typeof win, 'number', `${family}: a cluster window is stated`);
    const med = median(rows.map((r) => r.target));
    lines.push(`${family} n=${rows.length} median ${med} within ${win}`);
    for (const r of rows) {
      const dev = Math.round(Math.abs(r.target - med) * 10) / 10;
      if (dev > win) offenders.push({ family, id: r.id, target: r.target, median: med, dev, window: win });
    }
  }
  offenders.sort((a, b) => b.dev - a.dev);
  const worst = offenders.slice(0, 8).map((o) => `${o.id} ${o.target} against ${o.family} median ${o.median} (${o.dev} LU, window ${o.window})`);
  t.diagnostic(lines.join('; '));
  assert.deepEqual(offenders, [], `${offenders.length} target(s) outside their family's cluster:\n${worst.join('\n')}`);
});
