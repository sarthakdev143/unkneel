// Camo swatches (client/src/ui/shell/camoSwatch.js): every camo previews its own pattern in its own
// palette, not a flat colour; stock and unknown ids have none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNLOCKS, CAMO_TINTS } from '../shared/progression.js';
import { camoSwatchSvg, camoSwatchStyle, paintCamoSwatch } from '../client/src/ui/shell/camoSwatch.js';

const CAMOS = UNLOCKS.filter((u) => u.kind === 'camo' && u.pattern);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

test('swatch picture: an SVG of the camo\'s pattern kind in its own palette, every colour used, the same every time, and different for every camo', () => {
  const seen = new Set();
  for (const u of CAMOS) {
    const svg = camoSwatchSvg(u);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 40 40"[^>]*>[\s\S]*<\/svg>$/, u.id);
    assert.ok(svg.includes(`data-pattern="${u.pattern}"`), `${u.id} draws its ${u.pattern}`);
    for (const c of u.palette) assert.ok(svg.includes(hex(c)), `${u.id}: ${hex(c)} is in the picture`);
    assert.equal(camoSwatchSvg(u), svg, 'deterministic');
    assert.ok(!seen.has(svg), `${u.id} has its own picture`);
    seen.add(svg);
    assert.ok(svg.length < 6000, `${u.id}: small (${svg.length} chars)`);
  }
  // Each kind has its own drawing vocabulary.
  const of = (id) => camoSwatchSvg(CAMOS.find((u) => u.id === id));
  assert.ok(/<rect [^>]*width="4"/.test(of('arctic')), 'digital is square pixels');
  assert.ok(/<polygon /.test(of('slate')), 'splinter is angular shards');
  assert.ok(/<path /.test(of('olive')), 'woodland is organic blotches');
  assert.ok(/<linearGradient /.test(of('gilded')) && /<polyline /.test(of('gilded')), 'metal is a sheen with veins');
});

test('swatch style: base = the mean colour, pattern = the SVG as a CSS url(); none for stock and unknown ids; painting sets both custom properties', () => {
  for (const u of CAMOS) {
    const s = camoSwatchStyle(u.id);
    assert.equal(s.base, hex(CAMO_TINTS[u.id]));
    assert.ok(s.pattern.startsWith('url("data:image/svg+xml,') && s.pattern.endsWith('")'), u.id);
    assert.ok(!/[<>"#\s]/.test(s.pattern.slice(5, -2)), 'the SVG is URL-encoded inside the url()');
    assert.equal(decodeURIComponent(s.pattern.slice(24, -2)), camoSwatchSvg(u));
  }
  for (const id of ['stock', 'nope', undefined, 'card_grid']) assert.equal(camoSwatchStyle(id), null, String(id));
  const props = {};
  const el = { style: { setProperty: (k, v) => (props[k] = v), removeProperty: (k) => delete props[k] } };
  paintCamoSwatch(el, 'olive');
  assert.deepEqual(props, { '--sh-swatch': camoSwatchStyle('olive').base, '--sh-swatch-pattern': camoSwatchStyle('olive').pattern });
  paintCamoSwatch(el, 'stock');
  assert.deepEqual(props, {}, 'stock clears them (its class draws it)');
});
