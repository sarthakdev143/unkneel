// The panels in the cinematic direction: no glass on the sheets the panels and the shared
// controls own, the ground a full-screen page stands on (a plate over the menus, the match
// behind a scrim), and the plates the pages paint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { panelGround, PANEL_PLATES } from '../client/src/ui/shell/model.js';
import { KEY_ART_MAX_BYTES } from '../client/src/ui/shell/keyart.js';

const sheet = (path) => readFileSync(new URL(`../client/src/ui/${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The selectors of every rule whose backdrop-filter is something other than none. */
function glassRules(css) {
  const out = new Set();
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const decl of rule[2].matchAll(/(?:^|;)\s*(?:-webkit-)?backdrop-filter\s*:\s*([^;]+)/g)) {
      // (An @import before the first rule ends with a semicolon: the selector is what follows it.)
      if (decl[1].trim() !== 'none') out.add(rule[1].split(';').pop().trim());
    }
  }
  return [...out];
}

test('no glass: the panel sheets and the form controls never blur what is behind them', () => {
  for (const path of ['styles/controls.css', 'shell/shell.css', 'shell/panels.css', 'shell/loadout.css', 'shell/profile.css']) {
    assert.deepEqual(glassRules(sheet(path)), [], path);
  }
});

test('no glass: of the shared components only .bl-panel (the lobby and post-match panels) still blurs', () => {
  assert.deepEqual(glassRules(sheet('styles/components.css')), ['.bl-panel']);
});

test('panelGround: a running match is behind the panels in preround and live; every other screen gets a plate', () => {
  for (const state of ['preround', 'live']) assert.equal(panelGround(state), 'match', state);
  for (const state of ['boot', 'menu', 'lobby', 'loading', 'postmatch', 'disconnected', '', undefined, null]) assert.equal(panelGround(state), 'plate', String(state));
});

test('the plates the pages paint are in client/public and within the key-art budget', () => {
  assert.deepEqual(Object.keys(PANEL_PLATES).sort(), ['loadout', 'settings']);
  for (const [name, url] of Object.entries(PANEL_PLATES)) {
    assert.match(url, /^art\/[a-z]+\.webp$/, `${name}: a path relative to the public folder`);
    const size = statSync(new URL(`../client/public/${url}`, import.meta.url)).size;
    assert.ok(size > 0 && size <= KEY_ART_MAX_BYTES, `${name}: ${size} bytes`);
  }
});
