// HUD pure logic: the glyph table covers every kill cause and every piece of
// equipment with well-formed silhouettes, and the string caches the HUD ticks
// through return what the screen should show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLYPHS, GLYPH_IDS } from '../client/src/ui/hud/glyphs.js';
import { intStr, clockStr, bearingStr, strCache, clamp01, smooth, translateX, rotateDeg } from '../client/src/ui/hud/util.js';
import { CAUSE_IDS, WEAPON_IDS, EQUIPMENT_IDS } from '../shared/weapons.js';

const BOX_H = 32;

/** Absolute bounding box of a path made of M/L/H/V/A/Q/C/S/Z commands (control points included: a safe over-estimate). */
function bounds(d) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
  let i = 0;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, closed: 0, subpaths: 0 };
  const num = () => {
    const v = Number(tokens[i++]);
    assert.ok(Number.isFinite(v), `number expected in path near token ${i} of "${d.slice(0, 40)}..."`);
    return v;
  };
  const mark = (px, py) => {
    box.minX = Math.min(box.minX, px);
    box.maxX = Math.max(box.maxX, px);
    box.minY = Math.min(box.minY, py);
    box.maxY = Math.max(box.maxY, py);
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const bx = rel ? x : 0;
    const by = rel ? y : 0;
    switch (cmd.toLowerCase()) {
      case 'm':
        x = bx + num();
        y = by + num();
        sx = x;
        sy = y;
        box.subpaths++;
        cmd = rel ? 'l' : 'L';
        break;
      case 'l':
        x = bx + num();
        y = by + num();
        break;
      case 'h':
        x = bx + num();
        break;
      case 'v':
        y = by + num();
        break;
      case 'a':
        num(); num(); num(); num(); num();
        x = bx + num();
        y = by + num();
        break;
      case 'q':
        mark(bx + num(), by + num());
        x = bx + num();
        y = by + num();
        break;
      case 's':
        mark(bx + num(), by + num());
        x = bx + num();
        y = by + num();
        break;
      case 'c':
        mark(bx + num(), by + num());
        mark(bx + num(), by + num());
        x = bx + num();
        y = by + num();
        break;
      case 'z':
        x = sx;
        y = sy;
        box.closed++;
        break;
      default:
        assert.fail(`unexpected path command "${cmd}"`);
    }
    mark(x, y);
  }
  return box;
}

test('every kill cause, weapon and grenade has a silhouette', () => {
  for (const id of [...CAUSE_IDS, ...WEAPON_IDS, ...EQUIPMENT_IDS]) assert.ok(GLYPHS[id], `no glyph for "${id}"`);
  for (const id of ['headshot', 'mouse', 'cross', 'shield']) assert.ok(GLYPHS[id], `no pictogram "${id}"`);
  assert.deepEqual([...GLYPH_IDS], Object.keys(GLYPHS));
});

test('glyph paths are closed, finite and stay inside their box', () => {
  for (const id of GLYPH_IDS) {
    const g = GLYPHS[id];
    assert.ok(g.w >= 16 && g.w <= 128, `${id}: width ${g.w}`);
    const b = bounds(g.d);
    assert.ok(b.subpaths >= 1, `${id}: empty path`);
    assert.equal(b.closed, b.subpaths, `${id}: every sub-path must be closed (a filled silhouette)`);
    // Circles drawn with arcs bulge half a unit past their end points at most; allow that much.
    assert.ok(b.minX >= -0.5 && b.maxX <= g.w + 0.5, `${id}: x ${b.minX}..${b.maxX} outside 0..${g.w}`);
    assert.ok(b.minY >= -0.5 && b.maxY <= BOX_H + 0.5, `${id}: y ${b.minY}..${b.maxY} outside 0..${BOX_H}`);
    // A silhouette that does not fill its box would look small next to the others: guns run
    // end to end, pictograms may keep a margin.
    const fill = WEAPON_IDS.includes(id) ? 0.85 : 0.55;
    assert.ok(b.maxX - b.minX >= g.w * fill, `${id}: uses only ${(b.maxX - b.minX).toFixed(1)} of ${g.w} units of width`);
    assert.ok(b.maxY - b.minY >= BOX_H * 0.2, `${id}: only ${(b.maxY - b.minY).toFixed(1)} units tall`);
  }
});

test('long guns are drawn longer than side arms, in a believable order', () => {
  const w = (id) => GLYPHS[id].w;
  assert.ok(w('longbow') > w('warden') && w('warden') > w('kr7') && w('kr7') > w('vesper'), 'sniper > battle rifle > assault rifle > SMG');
  assert.ok(w('vesper') > w('judge') && w('judge') > w('p9'), 'SMG > revolver > pistol');
  assert.ok(w('bulwark') > w('kr7') && w('hammer') > w('vesper'));
});

test('string caches return the text the HUD shows, and the same string every time', () => {
  assert.equal(intStr(0), '0');
  assert.equal(intStr(30), '30');
  assert.equal(intStr(9999), '9999');
  assert.equal(intStr(12345), '12345');
  assert.equal(intStr(-3), '-3');
  assert.equal(intStr(NaN), '0');
  assert.equal(clockStr(600000), '10:00');
  assert.equal(clockStr(599001), '10:00', 'rounded up to the whole second');
  assert.equal(clockStr(59000), '0:59');
  assert.equal(clockStr(1), '0:01');
  assert.equal(clockStr(0), '0:00');
  assert.equal(clockStr(-500), '0:00');
  assert.equal(bearingStr(0), '000');
  assert.equal(bearingStr(7), '007');
  assert.equal(bearingStr(90), '090');
  assert.equal(bearingStr(359), '359');
  assert.equal(translateX(48), 'translate3d(12px,0,0)');
  assert.equal(rotateDeg(180), 'rotate(90deg)');
  let made = 0;
  const cache = strCache((k) => `${++made}:${k}`);
  assert.equal(cache('a'), '1:a');
  assert.equal(cache('a'), '1:a');
  assert.equal(made, 1, 'built once per key');
});

test('clamp01 and smooth behave at and beyond their ends', () => {
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(0.25), 0.25);
  assert.equal(smooth(0.12, 0.5, 0), 0);
  assert.equal(smooth(0.12, 0.5, 1), 1);
  assert.ok(Math.abs(smooth(0, 1, 0.5) - 0.5) < 1e-12);
});
