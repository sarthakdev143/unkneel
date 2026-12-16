// The Arsenal Board's pure logic (CONTRACT 9.12; client/src/ui/shell/arsenalModel.js): the four bars
// and their gain / loss against the equipped weapon, the class and range line, the Details numbers,
// what a finish swatch and a loadout tab say to this player, and the arrow walk over rows of unequal
// length.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, EQUIPMENT } from '../shared/weapons.js';
import { UNLOCKS, UNLOCK_BY_ID } from '../shared/progression.js';
import { LOADOUT_SLOT_DEFAULTS } from '../shared/loadouts.js';
import { computeDamage, recoilKick } from '../shared/ballistics.js';
import { ZONE } from '../shared/constants.js';
import {
  ARSENAL_STATS, statBars, statNumbers, rangeBand, classLine, detailRows, recoilTrace, recoilChartPoints, finishView, finishCaption, tabView, spatialNext, logicalRect,
  CARD_NOTES, SHORT_CLASS, arsenalArt, finishArt, ARSENAL_FINISHES, RECOIL_CHART,
} from '../client/src/ui/shell/arsenalModel.js';

const account = (level, o = {}) => ({ kind: 'account', name: 'Vik', level, loadoutSlots: level >= 15 ? 3 : level >= 5 ? 2 : 1, loadouts: [], owned: UNLOCKS.filter((u) => u.level <= level).map((u) => u.id), equipped: { camo: 'stock' }, ...o });
const guest = (level, o = {}) => ({ kind: 'guest', name: 'Vik', level, loadoutSlots: level >= 15 ? 3 : level >= 5 ? 2 : 1, loadouts: [], owned: UNLOCKS.filter((u) => u.level <= level).map((u) => u.id), equipped: { camo: 'stock' }, ...o });
const GOOGLE = { google: 'client-id', support: '' };
const NO_SIGN_IN = { google: '', support: '' };

test('four bars: Damage, Range, Fire rate, Mobility', () => {
  assert.deepEqual(ARSENAL_STATS.map(([, label]) => label), ['Damage', 'Range', 'Fire rate', 'Mobility']);
  const bars = statBars(WEAPONS.kr7, WEAPONS.kr7);
  assert.deepEqual(bars.map((b) => b.key), ['damage', 'range', 'fireRate', 'mobility']);
  for (const b of bars) {
    assert.equal(b.gain, 0);
    assert.equal(b.loss, 0);
    assert.equal(b.fill, WEAPONS.kr7.ui[b.key] / 100);
  }
  assert.deepEqual(statBars(WEAPONS.kr7, null), bars, 'nothing to compare with: the plain bars');
});

test('statBars: a previewed weapon shows its gain in green and its loss in red against the one equipped', () => {
  // The Longbow against the KR-7: more damage and range, less fire rate and mobility.
  const bars = Object.fromEntries(statBars(WEAPONS.longbow, WEAPONS.kr7).map((b) => [b.key, b]));
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(bars.damage.fill, 0.55);
  near(bars.damage.gain, 0.45);
  assert.equal(bars.damage.loss, 0);
  near(bars.fireRate.fill, 0.12);
  near(bars.fireRate.loss, 0.6);
  assert.equal(bars.fireRate.gain, 0);
  for (const b of Object.values(bars)) near(b.fill + b.gain + b.loss, Math.max(WEAPONS.longbow.ui[b.key], WEAPONS.kr7.ui[b.key]) / 100);
});

test('rangeBand and classLine: the class and its range in plain words', () => {
  const bands = Object.fromEntries([...PRIMARY_IDS, ...SECONDARY_IDS].map((id) => [id, rangeBand(WEAPONS[id])]));
  assert.deepEqual(bands, { kr7: 'Mid range', warden: 'Long range', vesper: 'Close range', hammer: 'Close range', longbow: 'Long range', bulwark: 'Mid range', meridian: 'Long range', cinder: 'Close range', p9: 'Close range', judge: 'Close range', mantis: 'Close range' });
  assert.equal(classLine(WEAPONS.longbow), 'Sniper rifle · Long range');
  assert.equal(classLine(WEAPONS.kr7), 'Assault rifle · Mid range');
  assert.equal(classLine(EQUIPMENT.flash), 'Tactical');
});

// The real numbers beside the bars (owner, 2026-11-22: "also show some number, so it hints how much
// damage it's actually hitting"). Each is worked out here from the shared weapon data and the damage
// model the server applies (shared/ballistics.js), never through the model's own helpers.
const MINUS = '−';
const signed = (n, unit) => (n > 0 ? `+${n}${unit}` : n < 0 ? `${MINUS}${-n}${unit}` : '');
function expected(def) {
  const body = Math.round(computeDamage(def, 0, ZONE.TORSO, 1));
  const head = Math.round(computeDamage(def, 0, ZONE.HEAD, 1));
  return {
    damage: def.pellets > 1 ? `${body} × ${def.pellets} pellets` : `Body ${body} · Head ${head}`,
    range: `${def.rangeNear} m`,
    fireRate: `${def.rpm} RPM`,
    mobility: `${Math.round(def.mobility * 100)}%`,
  };
}

test('statNumbers: every number beside a bar is the shared weapon data, for every gun', () => {
  for (const id of [...PRIMARY_IDS, ...SECONDARY_IDS]) {
    const def = WEAPONS[id];
    const got = Object.fromEntries(statNumbers(def, null).map((n) => [n.key, n.text]));
    assert.deepEqual(got, expected(def), id);
    assert.deepEqual(statNumbers(def, null).map((n) => n.key), ARSENAL_STATS.map(([key]) => key), 'one number a bar, in the order of the bars');
    for (const n of statNumbers(def, def)) assert.equal(n.delta, '', `${id}: no difference against itself`);
  }
  // Anchors: what a player reads.
  const kr7 = Object.fromEntries(statNumbers(WEAPONS.kr7, null).map((n) => [n.key, n.text]));
  assert.deepEqual(kr7, { damage: 'Body 30 · Head 45', range: '25 m', fireRate: '720 RPM', mobility: '100%' });
  assert.equal(statNumbers(WEAPONS.longbow, null)[0].text, 'Body 110 · Head 220', 'the Longbow head multiplier is 2');
  assert.equal(statNumbers(WEAPONS.hammer, null)[0].text, '17 × 8 pellets', 'the shotgun: per pellet × pellets');
});

test('statNumbers: a previewed gun shows the real difference against the one in its slot, never against its bar', () => {
  const by = (def, base) => Object.fromEntries(statNumbers(def, base).map((n) => [n.key, n]));
  const lb = by(WEAPONS.longbow, WEAPONS.kr7);
  assert.deepEqual(Object.fromEntries(Object.entries(lb).map(([k, n]) => [k, [n.delta, n.sign]])), {
    damage: ['+80', 'gain'], range: ['+35 m', 'gain'], fireRate: [`${MINUS}675 RPM`, 'loss'], mobility: [`${MINUS}8%`, 'loss'],
  });
  for (const ids of [PRIMARY_IDS, SECONDARY_IDS]) {
    for (const a of ids) {
      for (const b of ids) {
        const A = WEAPONS[a];
        const B = WEAPONS[b];
        const nums = by(A, B);
        const bars = Object.fromEntries(statBars(A, B).map((x) => [x.key, x]));
        const real = {
          damage: A.pellets === B.pellets ? Math.round(computeDamage(A, 0, ZONE.TORSO, 1)) - Math.round(computeDamage(B, 0, ZONE.TORSO, 1)) : null,
          range: A.rangeNear - B.rangeNear,
          fireRate: A.rpm - B.rpm,
          mobility: Math.round(A.mobility * 100) - Math.round(B.mobility * 100),
        };
        const units = { damage: '', range: ' m', fireRate: ' RPM', mobility: '%' };
        for (const key of Object.keys(real)) {
          const n = nums[key];
          if (real[key] === null) {
            // Per pellet against per bullet is no comparison: the bar's colour says it, no number.
            assert.deepEqual([n.delta, n.sign], ['', ''], `${a} vs ${b} ${key}`);
            continue;
          }
          assert.equal(n.delta, signed(real[key], units[key]), `${a} vs ${b} ${key}`);
          assert.equal(n.sign, real[key] > 0 ? 'gain' : real[key] < 0 ? 'loss' : '', `${a} vs ${b} ${key}`);
          // Green beside a green bar, red beside a red one.
          if (n.sign === 'gain') assert.ok(bars[key].gain > 0, `${a} vs ${b} ${key}: a gain on a bar that does not gain`);
          if (n.sign === 'loss') assert.ok(bars[key].loss > 0, `${a} vs ${b} ${key}: a loss on a bar that does not lose`);
        }
      }
    }
  }
  assert.deepEqual([by(WEAPONS.hammer, WEAPONS.kr7).damage.delta, by(WEAPONS.kr7, WEAPONS.hammer).damage.delta], ['', ''], 'the shotgun against a rifle: no damage number');
});

test('detailRows: DETAILS holds what the bars do not say (no second rate of fire or damage per hit)', () => {
  const rows = detailRows(WEAPONS.kr7);
  assert.deepEqual(rows.map(([label]) => label), ['Magazine', 'Falloff', 'Aim time', 'Reload', 'Recoil']);
  assert.deepEqual(Object.fromEntries(rows), { Magazine: '30 / 120', Falloff: '30 → 22 by 60 m', 'Aim time': '240 ms', Reload: '2.1 s', Recoil: 'Low' });
  assert.equal(Object.fromEntries(detailRows(WEAPONS.longbow)).Recoil, 'Heavy');
  for (const id of [...PRIMARY_IDS, ...SECONDARY_IDS]) {
    const def = WEAPONS[id];
    assert.equal(Object.fromEntries(detailRows(def)).Falloff, `${def.dmgNear} → ${def.dmgFar} by ${def.rangeFar} m`, `${id}: where the damage ends up, and by how far`);
  }
  const flash = detailRows(EQUIPMENT.flash);
  assert.ok(flash.length >= 3 && flash.every(([l, v]) => typeof l === 'string' && typeof v === 'string'));
});

test('recoilTrace: the shared recoil data, shot by shot for one trigger pull', () => {
  for (const id of [...PRIMARY_IDS, ...SECONDARY_IDS]) {
    const def = WEAPONS[id];
    const trace = recoilTrace(def);
    const shots = def.fireMode === 'auto' ? Math.min(def.magSize, 16) : 1;
    assert.equal(trace.length, shots, `${id}: automatic burst or one shot, capped by the magazine`);
    // Fidelity to the real kick, not to a copied formula: each preview step is recoilKick's
    // nominal (jitter-free, hip, standing) kick, so a live recoilKick for the same burst index
    // must land inside its seeded jitter envelope around the preview step (±10% pitch,
    // ±15% yaw, never flipping the yaw's side). A joint edit that drifts recoilKick's climb
    // indexing, pattern walk or 1.4 factor breaks this even if both sides were edited together.
    const kick = { pitch: 0, yaw: 0 };
    let px = 0;
    let py = 0;
    trace.forEach((p, i) => {
      recoilKick(kick, def, i, 987654 + i, 0, false);
      const dy = p.y - py;
      const dx = p.x - px;
      assert.ok(dy > 0, `${id} shot ${i}: the preview climbs`);
      const pitchRatio = kick.pitch / dy;
      assert.ok(pitchRatio >= 0.89 && pitchRatio <= 1.11, `${id} shot ${i}: kick pitch ${kick.pitch} outside the jitter envelope of preview ${dy}`);
      if (Math.abs(dx) < 1e-12) {
        assert.equal(kick.yaw, 0, `${id} shot ${i}: no patterned drift, no kick yaw`);
      } else {
        const yawRatio = kick.yaw / dx;
        assert.ok(yawRatio >= 0.84 && yawRatio <= 1.16, `${id} shot ${i}: kick yaw ${kick.yaw} outside the jitter envelope of preview ${dx}`);
      }
      px = p.x;
      py = p.y;
    });
    assert.ok(trace.every((p, i) => i === 0 || p.y > trace[i - 1].y), `${id}: the aim climbs every shot`);
  }
  const kr7 = recoilTrace(WEAPONS.kr7);
  assert.deepEqual(recoilTrace({ ...WEAPONS.kr7, magSize: 1 }), kr7.slice(0, 1), 'a one-round weapon still kicks once');
  assert.deepEqual(recoilTrace(EQUIPMENT.flash), [], 'a tactical has no burst to preview');
  assert.deepEqual(recoilTrace(null), []);
});

test('recoilChartPoints: the trace mapped into its box at one scale, origin first, inside the padding', () => {
  const { width: W, height: H } = RECOIL_CHART;
  const PAD = 5;
  for (const id of [...PRIMARY_IDS, ...SECONDARY_IDS]) {
    const pts = recoilChartPoints(WEAPONS[id]);
    const trace = recoilTrace(WEAPONS[id]);
    assert.equal(pts.length, trace.length + 1, `${id}: origin plus one point a shot`);
    for (const p of pts) assert.ok(p.x >= PAD - 1e-9 && p.x <= W - PAD + 1e-9 && p.y >= PAD - 1e-9 && p.y <= H - PAD + 1e-9, `${id}: ${JSON.stringify(p)} outside its box`);
    assert.ok(pts.every((p, i) => i === 0 || p.y < pts[i - 1].y), `${id}: up the page is up the climb`);
    const scale = (pts[0].y - pts[1].y) / trace[0].y;
    for (const [i, p] of trace.entries()) {
      assert.ok(Math.abs(pts[0].x - pts[i + 1].x - p.x * scale) < 1e-9, `${id}: horizontal drift uses the vertical scale`);
      assert.ok(Math.abs(pts[0].y - pts[i + 1].y - p.y * scale) < 1e-9, `${id}: vertical climb uses the same scale on each step`);
    }
  }
  // The KR-7's first burst step: pattern[0] is positive, and positive yaw is left, so the chart moves left.
  const pts = recoilChartPoints(WEAPONS.kr7);
  assert.ok(pts[1].x < pts[0].x, 'the first kick drifts left on the page');
  assert.equal(pts[0].x, W / 2, 'the origin is on the guide');
  assert.deepEqual(recoilChartPoints(EQUIPMENT.flash), []);
});

test('finishView: an owned finish is wearable; a locked one carries a lock and its level under the swatch, and says so on a press', () => {
  const p = account(10, { equipped: { camo: 'olive' } });
  assert.deepEqual(finishView(UNLOCK_BY_ID.olive, p, GOOGLE), { id: 'olive', name: 'Olive Drab', state: 'equipped', wearable: true, mark: 'check', tag: '', note: '' });
  assert.deepEqual(finishView(UNLOCK_BY_ID.sand, p, GOOGLE), { id: 'sand', name: 'Sand', state: 'owned', wearable: true, mark: '', tag: '', note: '' });
  assert.deepEqual(finishView(UNLOCK_BY_ID.cobalt, p, GOOGLE), { id: 'cobalt', name: 'Cobalt', state: 'locked', wearable: false, mark: 'lock', tag: '24', note: 'Unlocks at level 24' });
  assert.equal(finishView(UNLOCK_BY_ID.cobalt, p, NO_SIGN_IN).note, 'Unlocks at level 24', 'the same words with or without sign-in');
});

test('finishView: a level-1 player wears Stock; every other finish is honestly locked with its level, never shown as wearable', () => {
  for (const p of [guest(1), account(1), null]) {
    const views = ARSENAL_FINISHES.map((id) => finishView(UNLOCK_BY_ID[id], p, NO_SIGN_IN));
    assert.equal(views[0].state, 'equipped', 'Stock is worn (no profile yet too)');
    assert.equal(views[0].mark, 'check');
    for (const v of views.slice(1)) {
      assert.equal(v.wearable, false, v.id);
      assert.equal(v.mark, 'lock', v.id);
      assert.equal(v.tag, String(UNLOCK_BY_ID[v.id].level), v.id);
    }
  }
});

test('finishView: a guest wears what its level unlocked, as an account does (the server keeps its row and its level); only sign-in configured adds a quiet line', () => {
  const g = guest(6);
  for (const config of [GOOGLE, NO_SIGN_IN]) {
    const sand = finishView(UNLOCK_BY_ID.sand, g, config);
    assert.equal(sand.state, 'owned');
    assert.equal(sand.wearable, true);
    assert.equal(sand.mark, '');
    assert.equal(finishView(UNLOCK_BY_ID.slate, g, config).tag, '9', 'one not reached keeps its level');
  }
  // A guest with no row yet (it has earned nothing, I1) owns only what it wears: a level it reached
  // without a row to keep a pick in (held) is not wearable until its first match.
  const held = finishView(UNLOCK_BY_ID.sand, { ...g, owned: [] }, GOOGLE);
  assert.equal(held.state, 'held');
  assert.equal(held.wearable, false);
  assert.equal(held.note, 'Play a match to wear it');
  assert.equal(finishCaption(g, GOOGLE), 'Sign in to keep your progress on any device');
  assert.equal(finishCaption(g, NO_SIGN_IN), '', 'no sign-in to offer: nothing said');
  assert.equal(finishCaption(g, null), '');
  assert.equal(finishCaption(account(20), GOOGLE), '');
  for (const config of [GOOGLE, NO_SIGN_IN]) for (const id of ARSENAL_FINISHES) assert.doesNotMatch(JSON.stringify(finishView(UNLOCK_BY_ID[id], g, config)), /need an account/);
});

test('arsenal pictures: one per weapon and finish, under the public folder', () => {
  assert.deepEqual(ARSENAL_FINISHES, UNLOCKS.filter((u) => u.kind === 'camo').map((u) => u.id));
  assert.equal(arsenalArt('longbow'), 'art/arsenal/longbow.webp');
  assert.equal(finishArt('apex'), 'art/arsenal/finish-apex.webp');
  for (const id of [...SECONDARY_IDS, ...TACTICAL_IDS]) assert.ok(CARD_NOTES[id], `${id} has a one-line subtitle`);
  // A phone's narrow card names the class the way shooters do.
  assert.deepEqual([...PRIMARY_IDS, ...SECONDARY_IDS].map((id) => SHORT_CLASS[id]), ['AR', 'BR', 'SMG', 'Shotgun', 'Sniper', 'LMG', 'DMR', 'Shotgun', 'Pistol', 'Revolver', 'Machine pistol']);
});

test('tabView: each tab is its number and its primary\'s name (never a role); a locked one says Locked and "Level N"; a press on it says when it opens', () => {
  const inUse = { primary: 'hammer', secondary: 'judge', tactical: 'flash' };
  const fresh = [0, 1, 2].map((i) => tabView(i, { profile: guest(1), config: NO_SIGN_IN, inUse, selected: 0 }));
  assert.deepEqual(fresh.map((t) => [t.state, t.primary, t.name, t.tag, t.label]), [
    ['open', 'hammer', 'Hammer-12', '', '1 · Hammer-12'],
    ['locked', 'vesper', 'Locked', 'Level 5', '2 · Locked'],
    ['locked', 'longbow', 'Locked', 'Level 15', '3 · Locked'],
  ]);
  for (const t of fresh) assert.equal('role' in t, false, 'no role names: a role read as a second "Recon" tab');
  // The cold-eyes case: the Longbow on tab 1 of a fresh player. No two tabs read the same, and the
  // shut third tab (whose default is the Longbow too) does not name it.
  const recon = [0, 1, 2].map((i) => tabView(i, { profile: guest(1), config: NO_SIGN_IN, inUse: { ...inUse, primary: 'longbow' }, selected: 0 }).label);
  assert.deepEqual(recon, ['1 · Longbow .338', '2 · Locked', '3 · Locked']);
  assert.equal(new Set(recon).size, 3);
  assert.equal(fresh[1].note, 'Unlocks at level 5');
  assert.equal(fresh[2].note, 'Unlocks at level 15');
  // An account at level 16 with slot 2 saved and slot 3 empty: slot 3 shows its default.
  const p = account(16, { loadouts: [LOADOUT_SLOT_DEFAULTS[0], { primary: 'warden', secondary: 'p9', tactical: 'smoke' }] });
  const tabs = [0, 1, 2].map((i) => tabView(i, { profile: p, config: GOOGLE, inUse, selected: 0 }));
  assert.deepEqual(tabs.map((t) => [t.state, t.primary, t.label]), [['open', 'hammer', '1 · Hammer-12'], ['open', 'warden', '2 · Warden-H'], ['open', 'longbow', '3 · Longbow .338']]);
  // Two tabs may hold the same primary: their numbers still tell them apart.
  const twin = account(16, { loadouts: [LOADOUT_SLOT_DEFAULTS[0], { primary: 'hammer', secondary: 'p9', tactical: 'smoke' }] });
  assert.deepEqual([0, 1].map((i) => tabView(i, { profile: twin, config: GOOGLE, inUse, selected: 0 }).label), ['1 · Hammer-12', '2 · Hammer-12']);
  // A guest at level 6 has its second slot open, as an account would: its default until it changes it.
  for (const config of [GOOGLE, NO_SIGN_IN]) {
    const two = tabView(1, { profile: guest(6), config, inUse, selected: 0 });
    assert.deepEqual([two.state, two.primary, two.name, two.tag, two.note], ['open', 'vesper', 'Vesper-9', '', '']);
  }
});

test('spatialNext: Left / Right walk a row and stop at its ends; Up / Down go to the nearest card of the next row', () => {
  // Desktop: three tabs, six primaries, then two sidearms + two tacticals (four cards under six).
  const rects = [
    ...[0, 1, 2].map((i) => ({ x: 800 + i * 180, y: 20, w: 170, h: 50 })),
    ...[0, 1, 2, 3, 4, 5].map((i) => ({ x: 72 + i * 205, y: 500, w: 195, h: 120 })),
    ...[0, 1, 2, 3].map((i) => ({ x: 72 + i * 160 + (i >= 2 ? 40 : 0), y: 660, w: 150, h: 80 })),
  ];
  const at = (i) => rects[i];
  assert.equal(spatialNext(rects, 3, 'left'), -1, 'the first primary stops at the edge');
  assert.equal(spatialNext(rects, 3, 'right'), 4);
  assert.equal(spatialNext(rects, 8, 'right'), -1, 'the last primary stops at the edge');
  assert.equal(spatialNext(rects, 8, 'down'), 12, 'from the Bulwark down to the nearest card under it');
  assert.equal(spatialNext(rects, 4, 'down'), 10);
  assert.equal(spatialNext(rects, 10, 'up'), 4);
  assert.equal(spatialNext(rects, 3, 'up'), 0, 'up from the primaries reaches the tabs');
  assert.equal(spatialNext(rects, 0, 'up'), -1);
  assert.equal(spatialNext(rects, 12, 'down'), -1);
  assert.ok(at(0));
  // A phone held sideways: the primaries a 3 x 2 grid.
  const grid = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 430 + (i % 3) * 135, y: 60 + Math.floor(i / 3) * 110, w: 125, h: 100 }));
  assert.equal(spatialNext(grid, 1, 'down'), 4, 'down the column');
  assert.equal(spatialNext(grid, 2, 'right'), -1, 'the row ends');
  assert.equal(spatialNext(grid, 4, 'up'), 1);
});

test('logicalRect: without a layout (no rects) the rows still line up by proportion', () => {
  const rects = [
    ...[0, 1, 2].map((c) => logicalRect(0, c, 3)),
    ...[0, 1, 2, 3, 4, 5].map((c) => logicalRect(1, c, 6)),
  ];
  assert.equal(spatialNext(rects, 2, 'down'), 7, 'the third tab is over the fifth primary (proportionally)');
  assert.equal(spatialNext(rects, 3, 'up'), 0);
  assert.equal(spatialNext(rects, 8, 'up'), 2);
});

test('arsenal pictures: every weapon, the gear and every finish is baked (tools/bake-arsenal.mjs), WebP, nothing stray, within the byte budget', async () => {
  const { readdirSync, readFileSync: read } = await import('node:fs');
  const dir = new URL('../client/public/art/arsenal/', import.meta.url);
  const want = [...[...PRIMARY_IDS, ...SECONDARY_IDS, ...TACTICAL_IDS, 'frag', 'knife'].map(arsenalArt), ...ARSENAL_FINISHES.map(finishArt)].map((p) => p.replace('art/arsenal/', '')).sort();
  assert.deepEqual(readdirSync(dir).sort(), want, 'one picture each, and no other file');
  let total = 0;
  for (const file of want) {
    const bytes = read(new URL(file, dir));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${file} is a RIFF file`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${file} is WebP`);
    const cap = file.startsWith('finish-') ? 6 * 1024 : 16 * 1024;
    assert.ok(bytes.length <= cap, `${file}: ${bytes.length} bytes, the cap is ${cap}`);
    total += bytes.length;
  }
  assert.ok(total <= 110 * 1024, `all ${want.length} pictures: ${total} bytes, the budget is ${110 * 1024}`);
});
