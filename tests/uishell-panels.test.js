// The panels in the cinematic direction: no glass on the sheets the panels and the shared
// controls own, the ground a full-screen page stands on (a plate over the menus, the match
// behind a scrim), and the plates the pages paint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { panelGround, panelBackdrop, PANEL_PLATES, OUTCOME_PLATES, stageQuality, createFrameGate, STAGE_FPS } from '../client/src/ui/shell/model.js';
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

test('no glass: the lobby and the post-match screen stand on their art, and no shared component blurs', () => {
  for (const path of ['shell/lobby.css', 'shell/lobbyRoster.css', 'shell/postmatch.css', 'styles/components.css']) {
    assert.deepEqual(glassRules(sheet(path)), [], path);
  }
});

test('no glass in the HUD: nothing over the running match blurs it (the death card counts every frame)', () => {
  for (const path of ['hud/hud.css', 'hud/hudVitals.css', 'hud/hudCombat.css', 'hud/hudStatus.css', 'hud/hudPanels.css', 'hud/hudBoard.css']) {
    assert.deepEqual(glassRules(sheet(path)), [], path);
  }
});

test('panelGround: a running match is behind the panels in preround and live; every other screen gets a plate', () => {
  for (const state of ['preround', 'live']) assert.equal(panelGround(state), 'match', state);
  for (const state of ['boot', 'menu', 'lobby', 'loading', 'postmatch', 'disconnected', '', undefined, null]) assert.equal(panelGround(state), 'plate', String(state));
});

test('panelBackdrop: the pause, Settings and Controls stand on the match itself (no shell scrim, no engine blur); every other panel keeps both', () => {
  assert.deepEqual(panelBackdrop('pause'), { scrim: false, blur: false }, 'the approved pause: the match fully visible under its own light veil');
  for (const name of ['settings', 'controls']) assert.deepEqual(panelBackdrop(name), { scrim: false, blur: false }, `${name}: v3, under its own veil`);
  for (const name of ['loadout', 'join', 'profile', 'signin']) assert.deepEqual(panelBackdrop(name), { scrim: true, blur: true }, name);
  for (const none of [null, undefined, '']) assert.deepEqual(panelBackdrop(none), { scrim: false, blur: false }, String(none));
  // The shell asks it for both: the scrim on every panel change, the blur with the post-match and disconnected screens.
  const src = readFileSync(new URL('../client/src/ui/shell/index.js', import.meta.url), 'utf8');
  assert.ok(src.includes("scrim.classList.toggle('is-active', panelBackdrop(name).scrim);"), 'the scrim follows the top panel');
  assert.ok(src.includes("const want = panelBackdrop(top()).blur || s === 'postmatch' || s === 'disconnected';"), 'so does the blur');
});

test('the post-match plates: victory, defeat, and the victory plate (greyed in CSS) for a draw, within the key-art budget', () => {
  assert.deepEqual(Object.keys(OUTCOME_PLATES).sort(), ['defeat', 'draw', 'victory']);
  assert.equal(OUTCOME_PLATES.victory, 'art/victory.webp');
  assert.equal(OUTCOME_PLATES.defeat, 'art/defeat.webp');
  assert.equal(OUTCOME_PLATES.draw, OUTCOME_PLATES.victory);
  for (const url of new Set(Object.values(OUTCOME_PLATES))) {
    const size = statSync(new URL(`../client/public/${url}`, import.meta.url)).size;
    assert.ok(size > 0 && size <= KEY_ART_MAX_BYTES, `${url}: ${size} bytes`);
  }
});

test('the plates the pages paint are in client/public and within the key-art budget', () => {
  assert.deepEqual(Object.keys(PANEL_PLATES).sort(), ['loadout', 'settings']);
  for (const [name, url] of Object.entries(PANEL_PLATES)) {
    assert.match(url, /^art\/[a-z]+\.webp$/, `${name}: a path relative to the public folder`);
    const size = statSync(new URL(`../client/public/${url}`, import.meta.url)).size;
    assert.ok(size > 0 && size <= KEY_ART_MAX_BYTES, `${name}: ${size} bytes`);
  }
});

// ------------------------------------------------------------ the loadout stage's costs ---
// A second WebGL canvas, drawn while a match may still be rendering behind the panel, on hardware
// as weak as an Intel HD 4000.

test('stageQuality: one pixel per CSS pixel (1.5 at most on high and ultra), following the preset in use', () => {
  assert.equal(stageQuality({ preset: 'low' }, 2).pixelRatio, 1);
  assert.equal(stageQuality({ preset: 'medium' }, 2).pixelRatio, 1);
  assert.equal(stageQuality({ preset: 'high' }, 2).pixelRatio, 1.5);
  assert.equal(stageQuality({ preset: 'ultra' }, 3).pixelRatio, 1.5);
  assert.equal(stageQuality({ preset: 'ultra' }, 1).pixelRatio, 1, 'never above the screen');
  assert.equal(stageQuality({ preset: 'medium' }, 0.8).pixelRatio, 0.8, 'a zoomed-out page keeps its ratio');
  assert.equal(stageQuality(null, 2).pixelRatio, 1, 'no engine: the cheapest');
});

test('stageQuality: no multisampling on low (auto resolved to low included); the PMREM studio only where no match runs', () => {
  assert.equal(stageQuality({ preset: 'low', auto: true }, 1).antialias, false);
  assert.equal(stageQuality({ preset: 'low' }, 1).env, 'fill', 'a cheap fixed environment on low');
  assert.equal(stageQuality(null, 1).antialias, false);
  for (const preset of ['medium', 'high', 'ultra']) {
    const q = stageQuality({ preset }, 1);
    assert.equal(q.antialias, true, preset);
    assert.equal(q.env, 'room', preset);
    assert.equal(stageQuality({ preset }, 1, true).env, 'fill', `${preset}: over a match no PMREM is generated on a live frame`);
  }
  assert.ok(stageQuality({ preset: 'medium' }, 1).envSize <= 128, 'a small cube on medium');
});

test('createFrameGate: at most STAGE_FPS frames a second while the weapon turns, whatever the display rate', () => {
  assert.equal(STAGE_FPS, 30);
  for (const hz of [60, 75, 144, 240]) {
    const gate = createFrameGate();
    let drawn = 0;
    for (let i = 0; i < hz * 4; i++) if (gate.tick(1 / hz, true)) drawn++;
    assert.ok(drawn <= STAGE_FPS * 4 + 1 && drawn >= STAGE_FPS * 4 - 6, `${hz} Hz: ${drawn} frames in 4 s`);
  }
  const slow = createFrameGate();
  let drawn = 0;
  for (let i = 0; i < 20 * 4; i++) if (slow.tick(1 / 20, true)) drawn++;
  assert.equal(drawn, 80, 'a slow display draws every frame it has');
});

test('createFrameGate: still and unchanged, nothing is drawn; a change draws once', () => {
  const gate = createFrameGate();
  assert.equal(gate.tick(1 / 60, false), true, 'the first frame is drawn');
  let drawn = 0;
  for (let i = 0; i < 600; i++) if (gate.tick(1 / 60, false)) drawn++;
  assert.equal(drawn, 0, 'ten seconds of a still weapon: no frame');
  gate.invalidate();
  assert.equal(gate.tick(1 / 60, false), true, 'a change is drawn at once (idle time is not owed)');
  assert.equal(gate.tick(1 / 60, false), false, 'and only once');
  for (let i = 0; i < 60; i++) gate.tick(1 / 60, false);
  gate.invalidate();
  gate.invalidate();
  let after = 0;
  for (let i = 0; i < 10; i++) if (gate.tick(1 / 60, false)) after++;
  assert.equal(after, 1, 'two changes in one frame are one frame');
});
