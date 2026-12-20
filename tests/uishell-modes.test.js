// The mode picker (2026-12-07, CONTRACT 9.12): the mode switcher. PLAY's corner names the mode it plays
// lit, and its PLAY starts a Quick match in the chosen mode. On the small DOM of tests/support/v3dom.js.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { MODE_IDS, MODE_NAMES, MODE_TEAM_SIZE, DEFAULT_SCORE_LIMIT, DEFAULT_DEMOLITION_ROUNDS, MAX_PLAYERS } from '../shared/constants.js';
import { HOME_MODES, DEFAULT_HOME_MODE } from '../client/src/core/homeMode.js';
import { modeTagline, modeFacts } from '../client/src/ui/shell/model.js';
import { installDom, textOf } from './support/v3dom.js';
import { readFileSync } from 'node:fs';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

/** Lets the promise jobs queued so far (and those they queue) run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

/** The shell on Home (state 'menu'), online; `fn` may be async. `offline` makes the session an offline (Training) one. */
async function withShell(fn, { online = true, offline = false } = {}) {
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
    ...(offline ? { session: { offline: true } } : {}),
    net: online ? { getStatus: () => 'open', getPing: () => 20, getWelcome: () => ({ graveyard: true }) } : undefined,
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
    assert.deepEqual(list.map((c) => c.dataset.id), HOME_MODES.map((id) => `mode-${id}`), 'every mode the game has, one card each, in the order the picker walks');
    const chosen = card(list, `mode-${DEFAULT_HOME_MODE}`);
    assert.ok(chosen.classList.contains('is-sel'), 'the default mode is the chosen one to begin with');
    assert.equal(chosen.getAttribute('aria-checked'), 'true', 'and the card says so');
    for (const c of list) {
      if (c === chosen) continue;
      assert.equal(c.getAttribute('aria-checked'), 'false', 'the others do not');
    }
    // Each card says what the mode IS: its name, the shape of the match, what it is won by and how long it runs.
    for (const id of HOME_MODES) {
      const text = textOf(card(list, `mode-${id}`));
      const facts = modeFacts(id);
      assert.match(text, new RegExp(MODE_NAMES[id].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${id}: the card names its mode`);
      assert.match(text, new RegExp(facts.shape.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${id}: the card says the shape of the match`);
      assert.ok(text.includes(facts.condition), `${id}: the card says what it is won by (${facts.condition})`);
      assert.ok(text.includes(facts.length), `${id}: the card says how long it runs (${facts.length})`);
      assert.ok(text.includes(modeTagline(id)), `${id}: the card says the mode's rule`);
    }
    // The win condition is the mode's own, and it is never the rounds of another mode.
    assert.ok(textOf(card(list, 'mode-tdm')).includes(`FIRST TO ${DEFAULT_SCORE_LIMIT.tdm} KILLS`), 'Classic is won on kills');
    assert.ok(textOf(card(list, 'mode-bomb')).includes('PLANT OR DEFUSE'), 'Demolition is won by the bomb');
    assert.ok(textOf(card(list, 'mode-sitehold')).includes('HOLD THE SITE'), 'Stronghold is won by holding the site');
    assert.ok(textOf(card(list, 'mode-zombies')).includes('HOLD THE WAVES'), 'Graveyard is won by holding the waves');
    assert.ok(textOf(card(list, 'mode-bomb')).includes(`${DEFAULT_DEMOLITION_ROUNDS} ROUNDS`), 'Demolition says how many rounds');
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
    assert.ok(!card(list, 'mode-tdm').classList.contains('is-sel'), 'and the old one is not');
    assert.equal(ffa.getAttribute('aria-checked'), 'true');
    assert.match(textOf(shellLayer.querySelector('.sh-mode__note')), new RegExp(MODE_NAMES.ffa), 'the foot says what PLAY will play');
    assert.match(textOf(shellLayer.querySelector('[data-id="play-mode"]')), /Play/, 'the foot has a Play');
    // PLAY: the Quick match in the chosen mode, and the picker is gone.
    dom.tap(shellLayer.querySelector('[data-id="play-mode"]'));
    assert.deepEqual(sent.at(-1), { name: 'Vik', mode: 'ffa' }, 'the Deathmatch pool');
    assert.equal(shell.getPanel(), null, 'and the picker closed itself');
  });
});

test('the foot never promises a match with no server: PLAY is disabled and the note says why (CRITIQUE 1.10)', opts, async () => {
  // Disconnected: a normal session whose socket is not open.
  await withShell(async ({ shell, shellLayer }) => {
    await openPicker(shell);
    const note = textOf(shellLayer.querySelector('.sh-mode__note'));
    assert.match(note, /Waiting for the server/, 'the note waits for the server instead of promising a match');
    assert.ok(!note.includes('A quick match'), 'it does not promise a quick match');
    assert.equal(shellLayer.querySelector('[data-id="play-mode"]').disabled, true, 'PLAY is disabled');
  }, { online: false });
  // Offline session (Training): the note names the reason and the offline way to play.
  await withShell(async ({ shell, shellLayer }) => {
    await openPicker(shell);
    const note = textOf(shellLayer.querySelector('.sh-mode__note'));
    assert.match(note, /Quick match needs a server/, 'the note says why');
    assert.match(note, /Training plays offline/, 'and points at the offline alternative');
    assert.ok(!note.includes('A quick match'), 'it does not promise a quick match');
    assert.equal(shellLayer.querySelector('[data-id="play-mode"]').disabled, true, 'PLAY is disabled');
  }, { online: false, offline: true });
});

test('the mode is remembered: PLAY\'s corner follows the choice, and the next Home opens on it', opts, async () => {
  const saved = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  try {
    await withShell(async ({ shell, shellLayer, dom }) => {
      await openPicker(shell);
      const list = cards(shellLayer);
      dom.tap(card(list, 'mode-bomb'));
      // PLAY's corner, behind the picker, follows at once.
      const tag = shellLayer.querySelector('[data-id="modes"]');
      assert.match(textOf(tag), new RegExp(MODE_NAMES.bomb), "PLAY's corner follows the choice");
      assert.equal(store.get('unkneel.homeMode'), 'bomb', 'the browser remembers it');
    });
    // The next Home opens on it.
    await withShell(async ({ shell, shellLayer }) => {
      await openPicker(shell);
      const list = cards(shellLayer);
      assert.ok(card(list, 'mode-bomb').classList.contains('is-sel'), 'Demolition is the chosen one to begin with');
      assert.match(textOf(shellLayer.querySelector('[data-id="modes"]')), new RegExp(MODE_NAMES.bomb), "and PLAY's corner names it");
    });
  } finally {
    globalThis.localStorage = saved;
  }
});

test('the keys walk the cards: left and right are one plate, up and down step the laid-out row', opts, async () => {
  await withShell(async ({ shell, shellLayer, sent, dom }) => {
    await openPicker(shell);
    const list = cards(shellLayer);
    /** Lay the plates out `cols` to a row, as the CSS grid does (the fake DOM has no layout of its own). */
    const layOut = (cols) => list.forEach((c, i) => { c.offsetTop = Math.floor(i / cols) * 100; });
    layOut(3); // five plates on a desktop: three a row (modes.css, the :has nth-child(5) rule)
    list[0].focus();
    dom.press('ArrowRight');
    assert.equal(dom.doc.activeElement, list[1], 'Right: the plate beside it');
    assert.ok(list[1].classList.contains('is-sel'), 'and the choice followed it');
    dom.press('ArrowLeft');
    assert.equal(dom.doc.activeElement, list[0], 'Left: the plate before it');
    assert.ok(list[0].classList.contains('is-sel'), 'the choice came back');
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, list[3], 'Down: the plate below it in a three-column layout (a hardcoded step of two landed on the top-right plate)');
    assert.ok(list[3].classList.contains('is-sel'), 'and the choice followed it');
    dom.press('ArrowUp');
    assert.equal(dom.doc.activeElement, list[0], 'Up: the row above');
    dom.press('ArrowRight');
    dom.press('ArrowRight');
    assert.equal(dom.doc.activeElement, list[2], 'Right twice in three columns stays on the top row');
    assert.match(textOf(shellLayer.querySelector('.sh-mode__note')), new RegExp(MODE_NAMES[HOME_MODES[2]]), 'the foot follows the choice');
    layOut(1); // under 700px the plates stack in one column (modes.css phone block)
    list[0].focus();
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, list[1], 'Down on a phone: the next plate, not a row skipped');
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, list[2], 'and again: the plate below');
    dom.press('ArrowUp');
    assert.equal(dom.doc.activeElement, list[1], 'Up on a phone: the plate above');
    layOut(2); // a four-plate server keeps two a row
    list[0].focus();
    dom.press('ArrowDown');
    assert.equal(dom.doc.activeElement, list[2], 'Down in two columns: a row down, as before');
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
  // Graveyard is in the set now; the chooser's `modes` parameter (roomModes) hides it on servers
  // whose welcome does not offer it, so it is never chosen where it cannot be played.
  assert.deepEqual([...HOME_MODES].sort(), [...MODE_IDS].sort(), 'HOME_MODES is the wire set, Graveyard included');
  assert.equal(new Set(HOME_MODES).size, HOME_MODES.length, 'no mode twice');
  assert.ok(HOME_MODES.includes(DEFAULT_HOME_MODE), 'the default mode is one of them');
});

test('the phone block stacks five plates too: its one-column rule carries the :has selector', () => {
  // The desktop five-plate rule (.sh-mode__grid:has(> .sh-mode__card:nth-child(5)), 0-3-0) outranks a
  // plain .sh-mode__grid (0-1-0) inside the ≤700px block, so without the :has selector there the phone
  // layout stays three a row. The fake DOM above cannot cascade, so the rule itself is pinned here.
  const text = readFileSync(new URL('../client/src/ui/shell/modes.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const at = text.indexOf('@media (max-width: 700px)');
  assert.ok(at >= 0, 'a phone block in modes.css');
  let depth = 0;
  let end = -1;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) { end = i; break; }
  }
  assert.ok(end > at, 'the phone block closes');
  const block = text.slice(at, end);
  assert.match(block, /\.sh-mode__grid:has\(> \.sh-mode__card:nth-child\(5\)\)[^}]*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/, 'the one-column rule matches five plates at phone width');
  assert.ok(at > text.indexOf(':has(> .sh-mode__card:nth-child(5))'), 'the phone block follows the desktop :has rule, so the equal-specificity tie breaks to stacking');
});
