import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOADOUT_PRESETS, DEFAULT_LOADOUT, LOADOUT_SLOT_DEFAULTS, validateLoadout, sanitizeLoadout, loadoutsEqual, matchPreset, getPreset, loadoutLabel, botLoadout, primaryRole } from '../shared/loadouts.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS } from '../shared/weapons.js';

test('the eight presets match the spec and are valid', () => {
  const expected = {
    assault: ['kr7', 'p9', 'flash'],
    cqb: ['vesper', 'p9', 'flash'],
    breacher: ['hammer', 'judge', 'flash'],
    marksman: ['warden', 'p9', 'smoke'],
    recon: ['longbow', 'judge', 'smoke'],
    precision: ['meridian', 'p9', 'flash'],
    sweeper: ['cinder', 'judge', 'flash'],
    support: ['bulwark', 'p9', 'smoke'],
  };
  assert.deepEqual(LOADOUT_PRESETS.map((p) => p.id), Object.keys(expected));
  for (const p of LOADOUT_PRESETS) {
    assert.deepEqual([p.loadout.primary, p.loadout.secondary, p.loadout.tactical], expected[p.id]);
    assert.ok(validateLoadout(p.loadout).ok);
    assert.ok(p.name && p.desc);
    assert.equal(matchPreset({ ...p.loadout }).id, p.id);
    assert.equal(getPreset(p.id), p);
  }
  assert.deepEqual({ ...DEFAULT_LOADOUT }, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  assert.equal(getPreset('nope'), null);
});

test('validateLoadout names the offending field', () => {
  assert.deepEqual(validateLoadout({ primary: 'kr7', secondary: 'p9', tactical: 'smoke' }), { ok: true, errors: [] });
  assert.equal(validateLoadout(null).ok, false);
  assert.equal(validateLoadout('kr7').ok, false);
  let r = validateLoadout({ primary: 'p9', secondary: 'kr7', tactical: 'frag' });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 3);
  assert.match(r.errors[0], /^primary/);
  assert.match(r.errors[1], /^secondary/);
  assert.match(r.errors[2], /^tactical/);
  r = validateLoadout({ primary: 'kr7', secondary: 'p9' });
  assert.deepEqual(r.errors.length, 1);
});

test('sanitizeLoadout always returns a valid, fresh loadout', () => {
  const junk = [undefined, null, 5, 'x', [], {}, { primary: 'p9' }, { primary: 'longbow', secondary: 'hammer', tactical: 'frag' }, { primary: '__proto__', secondary: 'constructor', tactical: 'toString' }];
  for (const j of junk) {
    const l = sanitizeLoadout(j);
    assert.ok(validateLoadout(l).ok, JSON.stringify(j));
    assert.notEqual(l, DEFAULT_LOADOUT);
  }
  assert.deepEqual(sanitizeLoadout({ primary: 'longbow', secondary: 'hammer', tactical: 'smoke', extra: 1 }), { primary: 'longbow', secondary: 'p9', tactical: 'smoke' });
  for (const p of PRIMARY_IDS) for (const s of SECONDARY_IDS) for (const t of TACTICAL_IDS) {
    const l = { primary: p, secondary: s, tactical: t };
    assert.deepEqual(sanitizeLoadout(l), l);
    assert.ok(loadoutsEqual(sanitizeLoadout(l), l));
  }
  assert.equal(loadoutsEqual(null, DEFAULT_LOADOUT), false);
  assert.equal(matchPreset({ primary: 'kr7', secondary: 'judge', tactical: 'smoke' }), null);
});

test('labels and bot loadouts', () => {
  assert.equal(loadoutLabel({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), `${WEAPONS.kr7.name} / ${WEAPONS.p9.name}`);
  const seen = new Set();
  for (let id = 1; id <= 12; id++) {
    const l = botLoadout(id);
    assert.ok(validateLoadout(l).ok);
    assert.deepEqual(botLoadout(id), l, 'deterministic');
    seen.add(l.primary);
  }
  assert.ok(seen.size >= 4, 'bots use a spread of primaries');
  // Every preset in turn: the stride walks the whole list whatever the count is.
  const walked = new Set();
  for (let id = 1; id <= LOADOUT_PRESETS.length; id++) walked.add(botLoadout(id).primary);
  assert.equal(walked.size, LOADOUT_PRESETS.length, 'one bot id per preset');
});

test('the three loadout slots start different: 1 Assault, 2 CQB, 3 Recon (the Arsenal Board, CONTRACT 9.12)', () => {
  assert.equal(LOADOUT_SLOT_DEFAULTS.length, 3);
  assert.deepEqual(LOADOUT_SLOT_DEFAULTS.map((l) => [l.primary, l.secondary, l.tactical]), [['kr7', 'p9', 'flash'], ['vesper', 'p9', 'flash'], ['longbow', 'judge', 'smoke']]);
  for (const l of LOADOUT_SLOT_DEFAULTS) {
    assert.ok(validateLoadout(l).ok);
    assert.ok(Object.isFrozen(l));
  }
  assert.ok(loadoutsEqual(LOADOUT_SLOT_DEFAULTS[0], DEFAULT_LOADOUT), 'slot 1 is the default loadout');
});

test('primaryRole: each primary carries the role of its preset (the subtitle of its card); anything else has none', () => {
  assert.deepEqual(PRIMARY_IDS.map(primaryRole), ['Assault', 'Marksman', 'CQB', 'Breacher', 'Recon', 'Support', 'Precision', 'Sweeper']);
  for (const id of [...SECONDARY_IDS, 'flash', '', null, undefined, '__proto__']) assert.equal(primaryRole(id), '');
});
