// The mode picker (2026-12-07, CONTRACT 9.12): the mode switcher. PLAY's corner names the mode it plays
// and opens this picker; the picker holds a big card per mode, the chosen one lit, and its PLAY starts a
// Quick match in the chosen mode. On the small DOM of tests/support/v3dom.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { MODE_IDS } from '../shared/constants.js';
import { HOME_MODES } from '../client/src/core/homeMode.js';
import { installDom, textOf, focusName } from './support/v3dom.js';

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
const mod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

/** Lets the promise jobs queued so far (and those they queue) run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

/** The shell on Home (state 'menu'), online; `fn` may be async. */
async function withShell(fn, { online = true } = {}) {
  const dom = installDom();
  const events = createEventBus();
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined), set() {} },
    app: { getState: () => 'menu', getPrevState: () => 'menu', isInMatch: () => false },
    game: { getProfile: () => null, getAccountConfig: () => null, getLoadout: () => null, getLocalView: () => ({ alive: true }) },
    engine: null,
    net: online ? { getStatus: () => 'open', getPing: () => 20 } : undefined,
  };
  const sent = [];
  events.on(EV.UI_QUICK_PLAY, (p) => sent.push(p));
  const shell = mod.createShell();
  shell.init(ctx);
  try {
    await fn({ dom, ctx, shell, overlay, shellLayer, errors, sent });
  } finally {
    shell.dispose();
    dom.restore();
  };
}

/** Opens the picker and waits for its chunk (it is a chunk of its own, like the other Home panels). */
async function openPicker(shell) {
  shell.openPanel('modes');
  await shell.panelReady('modes');
  await settle();
}

/** The cards of the picker, in the picker's order. */
const cards = (shellLayer) => [...shellLayer.querySelectorAll('.sh-mode__card')];
/** The card of a mode, by its id: the picker's order may change, a mode's card cannot. */
const card = (list, id) => list.find((c) => c.dataset.id === id);

test('the picker: a card per mode, the chosen one lit, and each card says the mode, its numbers and its rule', opts, async () => {
  await withShell(async ({ shell, shellLayer, sent }) => {
    await openPicker(shell);
    assert.equal(shell.getPanel(), 'modes', 'the picker is up');
    const list = cards(shellLayer);
    assert.deepEqual(list.map((c) => c.dataset.id), ['mode-rise', 'mode-laststanding', 'mode-chamber', 'mode-tdm', 'mode-ffa', 'mode-gungame', 'mode-killconfirmed'], 'every mode the game has, one card each');
    assert.ok(list[0].classList.contains('is-sel'), 'Rise is the chosen one to begin with');
    assert.equal(list[0].getAttribute('aria-checked'), 'true', 'and the card says so');
    assert.equal(list[1].getAttribute('aria-checked'), 'false', 'the others do not');
    const tdm = card(list, 'mode-tdm');
    assert.match(textOf(tdm), /Team Deathmatch/, 'the card names the mode');
    assert.match(textOf(tdm), /First to \d+ rounds/, 'its numbers: the limit counts the rounds won (6.8)');
    assert.match(textOf(tdm), /Crown against Unbowed/, 'and its rule');
    const last = card(list, 'mode-laststanding');
    assert.match(textOf(last), /Last Standing/, 'the Last Standing card names its mode');
    assert.match(textOf(last), /First to 3 rounds/, 'and says what wins it');
    assert.match(textOf(last), /round/i, 'and what a round is');
    assert.match(textOf(card(list, 'mode-gungame')), /Climb the ladder/, 'Gun Game says its own rule');
    assert.deepEqual(sent, [], 'nothing asked for yet: a picker is not a match request');
  });
});

test('a card chooses the mode: it lights, the foot says what PLAY will play, and PLAY plays it', opts, async () => {
  await withShell(async ({ shell, shellLayer, sent, dom }) => {
    await openPicker(shell);
    const list = cards(shellLayer);
    const ffa = card(list, 'mode-ffa');
    dom.tap(ffa);
    assert.ok(ffa.classList.contains('is-sel'), 'the pressed card is the chosen one');
    assert.ok(!list[0].classList.contains('is-sel'), 'and the old one is not');
    assert.equal(ffa.getAttribute('aria-checked'), 'true');
    assert.match(textOf(shellLayer.querySelector('.sh-mode__note')), /Free-For-All/, 'the foot says what PLAY will play');
    assert.match(textOf(shellLayer.querySelector('[data-id="play-mode"]')), /Play/, 'the foot has a Play');
    // PLAY: the Quick match in the chosen mode, and the picker is gone.
    dom.tap(shellLayer.querySelector('[data-id="play-mode"]'));
    assert.deepEqual(sent.at(-1), { name: 'Vik', mode: 'ffa' }, 'the Free-For-All pool');
    assert.equal(shell.getPanel(), null, 'and the picker closed itself');
  });
});

test('the mode is remembered: PLAY\'s corner follows the choice, and the next Home opens on it', opts, async () => {
  const saved = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  try {
    await withShell(async ({ shell, shellLayer, dom }) => {
      await openPicker(shell);
      const list = cards(shellLayer);
      dom.tap(card(list, 'mode-gungame'));
      // PLAY's corner, behind the picker, follows at once.
      const tag = shellLayer.querySelector('[data-id="modes"]');
      assert.match(textOf(tag), /Gun Game/, "PLAY's corner follows the choice");
      assert.equal(store.get('unkneel.homeMode'), 'gungame', 'the browser remembers it');
    });
    // The next Home opens on it.
    await withShell(async ({ shell, shellLayer }) => {
      await openPicker(shell);
      const list = cards(shellLayer);
      assert.ok(card(list, 'mode-gungame').classList.contains('is-sel'), 'Gun Game is the chosen one to begin with');
      assert.match(textOf(shellLayer.querySelector('[data-id="modes"]')), /Gun Game/, "and PLAY's corner names it");
    });
  } finally {
    globalThis.localStorage = saved;
  }
});

test('the keys walk the cards: Up and Down move the choice with them, and PLAY follows', opts, async () => {
  await withShell(async ({ shell, shellLayer, sent, dom }) => {
    await openPicker(shell);
    const list = cards(shellLayer);
    list[0].focus();
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, list[1], 'Down: the next card');
    assert.ok(list[1].classList.contains('is-sel'), 'and the choice followed it');
    dom.press('ArrowUp');
    assert.equal(dom.doc.activeElement, list[0], 'Up: the card before');
    assert.ok(list[0].classList.contains('is-sel'), 'the choice came back');
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, card(list, 'mode-tdm'), 'and on');
    assert.match(textOf(shellLayer.querySelector('.sh-mode__note')), /Team Deathmatch/, 'the foot follows the choice');
  });
});

test('without a server there is no match to find: the picker\'s PLAY waits', opts, async () => {
  await withShell(async ({ shell, shellLayer }) => {
    await openPicker(shell);
    const play = shellLayer.querySelector('[data-id="play-mode"]');
    assert.equal(play.disabled, true, 'waiting for the server');
  }, { online: false });
});
test('the picker offers every mode the wire has, and only those (one list, one order)', opts, () => {
  // A mode added to the wire (MODE_IDS) and forgotten in the picker (HOME_MODES) would be a mode
  // nobody can choose: the two lists are the same set, and the picker walks HOME_MODES' order.
  assert.deepEqual([...HOME_MODES].sort(), [...MODE_IDS].sort(), 'the picker and the wire hold the same modes');
  assert.equal(new Set(HOME_MODES).size, HOME_MODES.length, 'no mode twice');
});
