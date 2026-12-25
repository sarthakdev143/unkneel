// The Quick Emote Wheel was built but nothing could open it (critique 10.4): removed, never to return dead.
// The registry absence is judged on the built HUD (the hud-dispose harness): registration mounted the
// wheel's element at init (the deleted createEmoteWheel built .hud-emote into hud.fade at once), so a
// resurrected registration shows in the live tree — the dead UI is the defect. A bare unused import
// mounts nothing and judges nothing. Kept as pins, with reasons where they stand: the two file absences
// (no built element can judge a file's existence) and mobile.css (entirely @media blocks, which
// cssCascade leaves out — a whole-sheet/@media census, not a cascaded value).
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { sheetAt } from './support/cssCascade.js';
import { createEventBus } from '../shared/events.js';
import { createFakeDom } from './support/fakeDom.js';
import { createPlainMockGame } from './support/plainMockGame.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createHud } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null };

test('the dead Quick Emote Wheel is gone: no files or CSS rules', () => {
  assert.equal(existsSync(new URL('../client/src/ui/hud/emoteWheel.js', import.meta.url)), false, 'emoteWheel.js deleted');
  assert.equal(existsSync(new URL('../client/src/ui/hud/hudEmote.css', import.meta.url)), false, 'hudEmote.css deleted');
  const mobile = sheetAt(new URL('../client/src/ui/shell/mobile.css', import.meta.url));
  assert.doesNotMatch(mobile, /hud-emote/, 'no dead touch-target rule');
});

test('the built HUD carries no emote wheel element', opts, () => {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.getComputedStyle = dom.getComputedStyle;
  globalThis.window = {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener: () => {}, removeEventListener: () => {},
  };
  const errors = [];
  const layer = dom.document.createElement('div');
  const hud = createHud();
  hud.init({
    events: createEventBus(),
    game: createPlainMockGame(),
    params: {},
    session: createSessionKind({}),
    debug: { frame: { now: 10000, dt: 0.016 }, reportError: (source, err) => errors.push(`${source}: ${err && err.stack ? err.stack : err}`), registerCommand: () => {} },
    dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => 'live' },
    input: { getMode: () => 'game', isPointerLocked: () => true },
    settings: { get: () => undefined, set: () => {} },
    net: { getPing: () => 31 },
    shell: { getPanel: () => null },
    viewmodel: { getSway: (out) => out },
    engine: null,
  });
  assert.deepEqual(errors, [], 'every registered widget built');
  const root = layer.children[0];
  assert.ok(root && root.children.length > 0, 'the HUD built its widgets');
  const emotes = [];
  const walk = (node) => {
    if (node.nodeType === 1 && /emote/i.test(node.className || '')) emotes.push(node.className);
    for (const c of node.children || []) walk(c);
  };
  walk(root);
  assert.deepEqual(emotes, [], 'no HUD registry entry mounts an emote wheel');
});
