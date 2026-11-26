// Polish pass 5 (a cold-eyes playtest of a newcomer's first session, 2026-11-26): the things that
// looked cheap at first glance. The top-centre HUD stands on no soft ovals; Training's target names
// are small and calm; the Debrief's art keeps its heads clear of the Match report. Home's flyover is
// in tests/uishell-living-plate, Drydock's West Gate spawn in tests/map-spawn-facing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule whose selector list includes exactly `selector`. */
function rule(css, selector) {
  const out = [];
  for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim().split(/\s*,\s*/).includes(selector)) out.push(m[2]);
  }
  return out.join(';');
}

test('HUD top centre: no soft dark ovals behind the score, the team names or the bearing (they read as smudges on a bright sky)', () => {
  const hud = read('client/src/ui/hud/hud.css');
  // No radial gradient anywhere in the top stack: the score, its names and the compass.
  for (const m of strip(hud).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\.hud-(score|compass|top)\b/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /radial-gradient/, `${m[1].trim()}: a soft oval`);
  }
  assert.doesNotMatch(read('client/src/ui/hud/index.js'), /hud-scrim--tc/, 'no shading behind the score');
});

test('HUD top centre: the score reads on a noon sky by a tight outline on its letters, no halo wider than 2 px', () => {
  const hud = read('client/src/ui/hud/hud.css');
  const root = rule(hud, '.hud-root');
  const outline = /--hud-outline:\s*([^;]+)/.exec(root)?.[1];
  assert.ok(outline, '--hud-outline is a HUD property');
  const layers = outline.split(/,(?![^(]*\))/).map((s) => s.trim());
  assert.ok(layers.length >= 2, 'an edge drawn more than once is an outline, not a glow');
  for (const layer of layers) {
    const px = layer.replace(/rgba\([^)]*\)/, '').trim().split(/\s+/).map((v) => Math.abs(parseFloat(v)));
    assert.equal(px.length, 3, layer);
    const [x, y, blur] = px;
    assert.ok(x <= 1 && y <= 1 && blur <= 2, `tight: ${layer}`);
    assert.match(layer, /rgba\(0, 0, 0, (1|0\.[5-9]\d*)\)/, `dark: ${layer}`);
  }
  for (const sel of ['.hud-score__num', '.hud-score__time', '.hud-score__limit']) {
    assert.match(rule(hud, sel), /text-shadow:\s*var\(--hud-outline\)/, `${sel} carries the outline`);
  }
  // The team names stand on a chip like the bearing's (tests/uishell-polish-1): no shadow needed on it.
  assert.equal(/background:\s*([^;]+)/.exec(rule(hud, '.hud-score__label'))?.[1], /background:\s*([^;]+)/.exec(rule(hud, '.hud-compass::before'))?.[1], 'the names\' chip is the bearing\'s');
});

test('HUD top centre: the bearing (it ticks: no text shadow) stands on a small sharp chip that hugs its three figures', () => {
  const hud = read('client/src/ui/hud/hud.css');
  const chip = rule(hud, '.hud-compass::before');
  const len = (prop) => Number(new RegExp(`(?:^|;|\\s)${prop}:\\s*calc\\(var\\(--hud-px\\) \\* ([\\d.]+)\\)`).exec(chip)?.[1]);
  assert.ok(len('width') <= 36 && len('width') >= 28, `as wide as "307" and a little (${len('width')})`);
  assert.ok(len('height') <= 18 && len('height') >= 13, `as tall as the figures and a little (${len('height')})`);
  assert.match(chip, /background:\s*rgba\(\d+, \d+, \d+, 0\.[4-7]\d*\)/, 'one flat dark fill: no soft edge');
  assert.doesNotMatch(chip, /gradient|blur|box-shadow|filter/);
  assert.match(chip, /margin-left:\s*calc\(var\(--hud-px\) \* -([\d.]+)\)/);
  assert.equal(Number(/margin-left:\s*calc\(var\(--hud-px\) \* -([\d.]+)\)/.exec(chip)[1]) * 2, len('width'), 'centred under the pin');
  // The readout sits inside the chip: its line box (the label size) starts at or below the chip's top.
  const read_ = rule(hud, '.hud-compass__read');
  const top = (body) => Number(/top:\s*calc\(var\(--hud-px\) \* ([\d.]+)\)/.exec(body)?.[1]);
  assert.ok(top(read_) >= top(chip) && top(read_) + 12 <= top(chip) + len('height'), `the figures inside the chip (${top(read_)} in ${top(chip)}..${top(chip) + len('height')})`);
  assert.doesNotMatch(read_, /text-shadow/, 'the ticking figures carry no shadow');
});
