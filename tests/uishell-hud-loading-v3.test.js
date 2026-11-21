// The v3 "gentle" Loading screen, in-match scoreboard and death card (owner-approved 2026-11-20;
// CONTRACT 9.12, 9.13): no plates, type on hairlines over the picture. What the HUD's two show is
// pinned in tests/hud-widgets.test.js (their text, their states); this file pins how they stand on
// the match (the scrims, the HUD stepping back) and what the loading screen says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the rule whose selector is exactly `selector`. */
function rule(sheet, selector) {
  for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].trim().replace(/\s+/g, ' ') === selector) return m[2];
  assert.fail(`no rule ${selector}`);
}

test('loading v3: "Deploying", the map at title size, the mode and its rules in one line, the mode in a sentence, one tip, one hairline', opts, async () => {
  const dom = installDom();
  try {
    const { createLoadingScreen } = await import('../client/src/ui/shell/screenLoading.js');
    const ctx = { events: createEventBus(), game: { getMatch: () => ({ mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000 }) } };
    const screen = createLoadingScreen(ctx);
    screen.show();
    const q = (sel) => screen.el.querySelector(sel);
    assert.equal(textOf(q('.sh-loading__brief-block .sh-v3__kicker')), 'Deploying');
    assert.equal(textOf(q('.sh-loading__map')), 'Drydock');
    assert.equal(textOf(q('.sh-loading__rules')), 'Team Deathmatch · First to 50 kills / 10 minute limit');
    assert.match(textOf(q('.sh-loading__brief')), /^Alpha against Bravo\./);
    assert.match(textOf(q('.sh-loading__tipindex')), /^Tip \d\d$/);
    assert.equal(textOf(q('.sh-loading__stage')), 'Preparing the map');
    assert.equal(textOf(q('.sh-loading__percent')), '00%');
    assert.equal(screen.el.querySelectorAll('button').length, 0, 'nothing to press');
    screen.dispose();
  } finally {
    dom.restore();
  }
  const sheet = css('client/src/ui/shell/loading.css');
  assert.doesNotMatch(sheet, /backdrop-filter|--bl-color-(accent|tile|cta)\b/);
  assert.match(rule(sheet, '.sh-loading__fill'), /transform:\s*scaleX\(0\)/, 'the build fills by transform');
});

test('scoreboard v3: one even scrim over the match, the rest of the HUD steps back, your row has the one brass tick', () => {
  const sheet = css('client/src/ui/hud/hudBoard.css');
  assert.match(rule(sheet, '.hud-board'), /background:\s*rgba\(7, 8, 9, 0\.74\)/);
  assert.match(rule(sheet, '.hud-root.is-board .hud-fade'), /visibility:\s*hidden/);
  assert.doesNotMatch(rule(sheet, '.hud-board__panel'), /background|box-shadow/, 'no plate');
  assert.match(rule(sheet, '.hud-board__row.is-self::before'), /background:\s*var\(--hud-accent\)/);
  assert.match(rule(sheet, '.hud-board__teamscore'), /display:\s*none/, 'the totals are said once, in the score line');
  // The touch layer (its scoreboard button lets a finger put the board away) is not in the layer that steps back.
  const touch = readFileSync(new URL('../client/src/input/touchControls.js', import.meta.url), 'utf8');
  assert.ok(touch.includes("h('div', 'hud-touch is-hidden', hud.root)"), 'the touch layer is mounted on the HUD root, outside .hud-fade');
  assert.doesNotMatch(sheet, /backdrop-filter/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0', 'no rounded plates');
});

test('death card v3: no plate, a low scrim rising from the foot, three columns over a hairline', () => {
  const sheet = css('client/src/ui/hud/hudPanels.css');
  assert.match(rule(sheet, '.hud-death'), /inset:\s*0/);
  assert.match(rule(sheet, '.hud-death'), /linear-gradient\(0deg, rgba\(7, 8, 9, 0\.88\) 0%, rgba\(7, 8, 9, 0\.62\) 22%, rgba\(7, 8, 9, 0\) 46%\)/);
  const panel = rule(sheet, '.hud-death__panel');
  assert.match(panel, /background:\s*none/);
  assert.match(panel, /grid-template-areas:\s*'who hp spawn' 'foot foot foot'/);
  assert.match(rule(sheet, '.hud-death__foot'), /border-top:\s*1px solid/);
  assert.match(rule(sheet, '.hud-death__name'), /color:\s*var\(--hud-foe\)/, 'the killer is the one colour');
  assert.match(rule(sheet, '.hud-death__loadout .hud-key::before'), /content:\s*'\['/, '[L] Change loadout');
});
