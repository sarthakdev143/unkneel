// Phone and narrow-window layouts of the shell (CONTRACT 9.12): below 1000 px the lobby is one
// scrolling column with START on top of its menu; below 700 px the menu stacks brand, player and list,
// the settings categories become one row of tabs, and key hints (no keyboard on a phone) go.
// Checked visually at 390x844 and 900x650; these pin the rules so a desktop change cannot drop them.

import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEventBus } from '../shared/events.js';
import { installDom } from './support/v3dom.js';
import { emOf } from './support/archivo.js';
import { parseSheet, computed, sheetAt, rootVarsAt } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const css = (name) => sheetAt(new URL(`../client/src/ui/shell/${name}`, import.meta.url));
const componentsText = () => sheetAt(new URL('../client/src/ui/styles/components.css', import.meta.url));

// Declaration pins that a built element's cascaded value can judge are driven through the harness
// element + cssCascade (the DS339 hud-widgets / DS344 living-plate / DS352 touch-controls /
// DS358 loadout-board pattern): the element must stand in its real ancestors and state for the
// value to read, and a @media block's rules are sliced into a sheet of their own (after the base
// sheet, as the cascade resolves them) where the pin is about that layout. What stays a pin says
// so where it stands: :root token values, :root[data-input='touch'] floors and :disabled readings
// (the cascade helper never matches :root or pseudo-classes), the @media conditions themselves,
// and sheet-wide absences.
/** Ancestor chain (root first) of a harness node, as cssCascade nodes (data-* attrs included). */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
  }
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);
/** The base sheet plus the rules inside the first block whose header starts with `head` (a held screen). */
function mediaRules(text, head) {
  const body = block(text, head);
  const open = body.indexOf('{');
  return [...parseSheet(text), ...parseSheet(body.slice(open + 1))];
}

/** A lobby player as the room carries them (the roster renders on show, loadout and all). */
const lobbyPlayer = (id, team, isHost = false) => ({
  id, name: id === 1 ? 'Vik' : `P${id}`, team, isHost, isBot: false, ready: false, loaded: true,
  ping: 24, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false,
  loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' },
});

/** The lobby screen built and shown on a small DOM, as the first test below builds it. */
async function withLobby(players, fn) {
  const dom = installDom();
  try {
    const { createLobbyScreen } = await import('../client/src/ui/shell/screenLobby.js');
    const room = {
      code: 'K7M2Q', hostId: 1, phase: 'lobby', maxPlayers: 12,
      settings: { mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic: false },
      players,
    };
    const game = {
      getRoom: () => room, getLocalId: () => 1, getPlayerName: () => 'Vik', isHost: () => true, getMatch: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getProfile: () => null,
      getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock' }],
    };
    const screen = createLobbyScreen({
      events: createEventBus(), game, net: { getWelcome: () => ({}), getStatus: () => 'open' },
      settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) }, portal: null, session: { offline: false }, input: { getBindings: () => [] },
    }, { toast() {}, sound() {}, openPanel() {}, getPanel: () => null });
    try {
      screen.show?.();
      await fn(screen);
    } finally {
      screen.dispose?.();
    }
  } finally {
    dom.restore();
  }
}

/** The menu (home) screen on a small DOM, as the phone test below builds it. */
async function withMenu(fn) {
  const dom = installDom();
  try {
    const { createMenuScreen } = await import('../client/src/ui/shell/screenMenu.js');
    const screen = createMenuScreen({
      events: createEventBus(),
      settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
      params: {},
      session: { offline: false },
      net: { getStatus: () => 'open', getPing: () => 24 },
      input: { getBindings: () => [] },
      game: { getProfile: () => null, getAccountConfig: () => null, getAccountStatus: () => ({ status: 'guest' }) },
    }, { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false, getPanel: () => null });
    try {
      await fn(screen);
    } finally {
      screen.dispose?.();
    }
  } finally {
    dom.restore();
  }
}

/** The modes dialog on a small DOM, as the modes-title test below builds it. */
async function withModes(fn) {
  const dom = installDom();
  try {
    const { createModesPanel } = await import('../client/src/ui/shell/panelModes.js');
    const panel = createModesPanel({
      events: createEventBus(),
      net: { getStatus: () => 'open', getPing: () => 24, getWelcome: () => ({ graveyard: true }) },
      session: { offline: false },
      settings: { get: () => undefined },
    }, { closePanel() {}, sound() {}, toast() {} });
    try {
      await fn(panel);
    } finally {
      panel.dispose();
    }
  } finally {
    dom.restore();
  }
}

test('phone: the lobby is one scrolling column, the room (START on top of its menu) before the teams and the chat', opts, async () => {
  const dom = installDom();
  try {
    const { createLobbyScreen } = await import('../client/src/ui/shell/screenLobby.js');
    const events = createEventBus();
    const room = {
      code: 'K7M2Q', hostId: 1, phase: 'lobby', maxPlayers: 12,
      settings: { mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic: false },
      players: [{ id: 1, name: 'Vik', team: 1, isHost: true, isBot: false, ready: false, loaded: true, ping: 24, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false }],
    };
    const game = {
      getRoom: () => room, getLocalId: () => 1, getPlayerName: () => 'Vik', isHost: () => true, getMatch: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getProfile: () => null,
      getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock' }],
    };
    const screen = createLobbyScreen({
      events, game, net: { getWelcome: () => ({}), getStatus: () => 'open' },
      settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) }, portal: null, session: { offline: false }, input: { getBindings: () => [] },
    }, { toast() {}, sound() {}, openPanel() {}, getPanel: () => null });
    const order = [...screen.el.children].filter((c) => c.nodeType === 1).map((c) => (
      c.classList.contains('sh-lobby__backdrop') ? 'backdrop' :
        c.classList.contains('sh-lobby__col') ? 'column' :
          c.classList.contains('sh-lobby__side') ? 'side' :
            c.classList.contains('sh-lobby__foot') ? 'foot' : c.className
    ));
    assert.deepEqual(order, ['backdrop', 'column', 'side', 'foot'], 'the column comes before the teams in the document');
    // The narrow layout itself, judged on the built screen: base sheet plus the 1000px block.
    const narrow = mediaRules(css('lobby.css'), '@media (max-width: 1000px)');
    const q = (s) => screen.el.querySelector(s);
    assert.equal(cssOn(narrow, screen.el, 'grid-template-columns'), 'minmax(0, 1fr)');
    assert.equal(cssOn(narrow, screen.el, 'overflow-y'), 'auto');
    // The column and the right side flow in the page: the room first, so START is on the first screen.
    assert.equal(cssOn(narrow, q('.sh-lobby__col'), 'position'), 'relative');
    assert.equal(cssOn(narrow, q('.sh-lobby__side'), 'position'), 'relative');
    const hints = q('.sh-hints');
    assert.ok(hints, 'the key hints are built');
    assert.equal(cssOn(narrow, hints, 'display'), 'none');
    // Positive control: the desktop sheet alone keeps the absolute column and the hints.
    const base = parseSheet(css('lobby.css'));
    assert.equal(cssOn(base, q('.sh-lobby__col'), 'position'), 'absolute');
    assert.notEqual(cssOn(base, hints, 'display'), 'none');
    screen.dispose?.();
  } finally {
    dom.restore();
  }
});

test('phone: roster rows drop the loadout column so names keep their width', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true)], async (screen) => {
    const q = (s) => screen.el.querySelector(s);
    // Roster rules sit at lobby.css's tail (Tier 5.5 merge); slice there so mediaRules' first
    // '@media (max-width: 1000px)' match still finds the lobby narrow block above (line 155).
    const narrow = mediaRules(css('lobby.css').slice(css('lobby.css').indexOf('.sh-roster {')), '@media (max-width: 1000px)');
    assert.equal(cssOn(narrow, q('.sh-roster__kit'), 'display'), 'none');
    // Your row and the host's keep the same four tracks as every other row (avatar, name, the
    // weapon's place, kick), and the name's track is never narrower than the callsign.
    const self = q('.sh-roster__row--self');
    assert.ok(self, 'the self and host rows get their own phone grid');
    const cols = cssOn(narrow, self, 'grid-template-columns');
    assert.match(cols, /minmax\(max-content, 1fr\)/, 'the callsign is never cut');
    // Top-level tracks of the value (spaces inside calc() or minmax() do not split one).
    let depth = 0;
    let tracks = 1;
    for (const ch of cols) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ' ' && depth === 0) tracks++;
    }
    assert.equal(tracks, 4, 'four tracks: avatar, name, weapon, kick');
  });
});

test('phone (v4): upright, the mark and the chip on top, PLAY and the grid at the foot; on its side, PLAY by the right thumb', opts, async () => {
  const dom = installDom();
  try {
    const { createMenuScreen } = await import('../client/src/ui/shell/screenMenu.js');
    const events = createEventBus();
    const screen = createMenuScreen({
      events,
      settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
      params: {},
      session: { offline: false },
      net: { getStatus: () => 'open', getPing: () => 24 },
      input: { getBindings: () => [] },
      game: { getProfile: () => null, getAccountConfig: () => null, getAccountStatus: () => ({ status: 'guest' }) },
    }, { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false, getPanel: () => null });
    const order = [...screen.el.children].filter((c) => c.nodeType === 1).map((c) => (
      c.classList.contains('sh-menu__backdrop') ? 'backdrop' :
        c.classList.contains('sh-menu__mark') ? 'mark' :
          c.classList.contains('sh-home__main') ? 'main' :
            c.classList.contains('sh-home__corner') ? 'corner' : c.className
    ));
    assert.deepEqual(order, ['backdrop', 'mark', 'main', 'corner'], 'PLAY first in the document (Tab starts at PLAY), the corner after');
    const q = (s) => screen.el.querySelector(s);
    const menuText = css('menu.css');
    const upright = mediaRules(menuText, '@media (max-width: 700px) and (orientation: portrait)');
    assert.equal(cssOn(upright, q('.sh-home__main'), 'right'), 'var(--sh-m-edge)', 'PLAY and the grid take the width');
    assert.equal(cssOn(upright, q('.sh-home__main'), 'width'), 'auto', 'PLAY and the grid take the width');
    assert.equal(cssOn(upright, q('.sh-home__logo .sh-logo__word'), 'display'), 'none', 'the mark alone, so the chip keeps its name');
    const side = mediaRules(menuText, '@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)');
    assert.equal(cssOn(side, q('.sh-home__playwrap'), 'grid-column'), '2', 'PLAY bottom right');
    assert.equal(cssOn(side, q('.sh-home__playwrap'), 'justify-self'), 'end', 'PLAY bottom right');
    assert.equal(cssOn(side, q('.sh-home__tiles'), 'grid-column'), '1', 'the grid bottom left');
    screen.dispose?.();
  } finally {
    dom.restore();
  }
});

test('phone: Settings and Controls (v3) are one column, a row folds its control under its label; no Esc key cap on buttons', opts, async () => {
  const dom = installDom();
  try {
    const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
    const { createSettings } = await import('../client/src/core/settings.js');
    const defaults = createSettings({}).defaults;
    const panel = createSettingsPanel({
      events: createEventBus(),
      settings: { get: (k) => defaults[k], defaults },
      app: { getState: () => 'menu' },
      input: { isTouchEnabled: () => false, getDevice: () => 'kbm', getBindings: () => [] },
      audio: { play() {} },
    }, { closePanel() {}, toast() {} });
    try {
      panel.show();
      panel.el.querySelector('.sh-gentle__item')?.click();
      const q = (s) => panel.el.querySelector(s);
      assert.ok(q('.sh-gentle__line'), 'a built settings row stands in the panel');
      const narrow = mediaRules(css('gentle.css'), '@media (max-width: 560px)');
      assert.equal(cssOn(narrow, q('.sh-gentle'), 'width'), 'calc(100% - 32 * var(--u))');
      assert.equal(cssOn(narrow, q('.sh-gentle__line'), 'flex-wrap'), 'wrap');
      // A control too wide for the line folds under its label and stays on the right.
      assert.equal(cssOn(narrow, q('.sh-gentle__label'), 'min-width'), 'auto');
      assert.equal(cssOn(narrow, q('.sh-gentle__ctl'), 'margin-left'), 'auto');
    } finally {
      panel.hide?.();
      panel.dispose?.();
    }
    // No Esc key cap on buttons: the cap the shell's own button factory builds, in a modal.
    const { button } = await import('../client/src/ui/shell/controls.js');
    const modal = document.createElement('div');
    modal.className = 'sh-modal';
    const btn = button('Back', { kbd: 'Esc' });
    modal.append(btn);
    const kbd = btn.querySelector('.bl-kbd');
    assert.ok(kbd, 'the factory button carries its key cap');
    const components = parseSheet(componentsText());
    const panels = css('panels.css');
    assert.equal(cssOn([...components, ...parseSheet(panels)], kbd, 'display'), 'inline-flex', 'the cap shows on a wide window');
    assert.equal(cssOn([...components, ...mediaRules(panels, '@media (max-width: 700px)')], kbd, 'display'), 'none', 'no Esc key cap on buttons on a phone');
  } finally {
    dom.restore();
  }
});

test('phone: a dialog title is the title role, condensed and lightly tracked, so it fits without shrinking', opts, async () => {
  // The Archivo title (48 px at 62%, +0.03em) sets SETTINGS or CONTROLS in about 200 px: a phone
  // never needs a smaller size, and a screen keeps its four sizes.
  await withModes(async (panel) => {
    const title = panel.el.querySelector('.sh-dialog__title');
    assert.ok(title, 'the built dialog carries its title');
    const rules = parseSheet(css('shell.css'));
    assert.equal(cssOn(rules, title, 'font-size'), 'var(--bl-size-title)');
    assert.equal(cssOn(rules, title, 'font-stretch'), 'var(--bl-width-title)');
    assert.equal(cssOn(rules, title, 'letter-spacing'), 'var(--bl-track-title)');
  });
  // Kept as a pin: "no phone size of its own" is the absence of a title rule in any @media block;
  // a cascaded read can only judge rules that exist.
  assert.doesNotMatch(css('shell.css'), /@media \(max-width: 700px\)[^@]*\.sh-dialog__title/, 'no phone size of its own');
});

/** The declarations of the first rule for a selector, as a Map. */
function ruleDecls(text, selector) {
  const at = text.indexOf(`${selector} {`);
  assert.ok(at >= 0, `${selector} has a rule`);
  const open = text.indexOf('{', at);
  const body = text.slice(open + 1, text.indexOf('}', open));
  return new Map(body.split(';').map((d) => d.split(':')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
}
/** The numbers of a shorthand's `n * var(--u)` parts, in order. */
const uUnits = (v) => [...v.matchAll(/calc\((\d+) \* var\(--u\)\)/g)].map((m) => Number(m[1]));
/** One signed `n * var(--u)` part. */
const uNum = (v) => Number(/calc\((-?\d+) \* var\(--u\)\)/.exec(v)[1]);
/** A shorthand's parts, split on the spaces outside calc(). */
function parts(value) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ' ' && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

// The modes dialog's title (CONTRACT 9.12) is the longest title in the shell: "CHOOSE YOUR MODE" is
// 7.265 em of Archivo at 62% / 600, 349 px at 48 px before its 0.03 em of tracking (372 px with it).
// The dialog is min(100%, 720 u), the head gives the title what the close button leaves, and the
// dialog clips its overflow: the title must therefore wrap inside that box rather than run under
// the edge. At 412 x 915 the dialog is 348 px and the title's box 243 px, so it takes two lines; the
// narrow media keeps white-space normal there, and from 541 px up one line fits (907 and 1280 are
// the capped 720 u dialog, one line, unchanged).
test('phone: the modes title wraps inside its dialog at 412 and is one line, unchanged, from a compact window up', opts, async () => {
  const shell = css('shell.css');
  // Kept as a pin: the token values live on :root, which the cascade helper never matches; the
  // numbers below are read off the parsed :root declarations (the tokens themselves are contract
  // pins in shared-contract, section 10.2). Everything they feed is judged on the built dialog.
  const root = rootVarsAt(new URL('../shared/ui/tokens.css', import.meta.url));
  // The dialog's own width and title, driven through the real panel (not read from its source):
  // the box carries --sh-dialog-w, the title element carries the words — and every declaration
  // the box arithmetic needs is the cascaded value on that panel's elements.
  let designW, titleFromPanel, seen;
  await withModes(async (panel) => {
    const q = (s) => panel.el.querySelector(s);
    designW = Number(panel.el.querySelector('.sh-dialog').style.getPropertyValue('--sh-dialog-w'));
    titleFromPanel = panel.el.querySelector('.sh-dialog__title').textContent;
    const titleEl = q('.sh-dialog__title');
    const shellRules = parseSheet(shell);
    const components = parseSheet(componentsText());
    seen = {
      fontSize: cssOn(shellRules, titleEl, 'font-size'),
      fontStretch: cssOn(shellRules, titleEl, 'font-stretch'),
      letterSpacing: cssOn(shellRules, titleEl, 'letter-spacing'),
      margin: cssOn(shellRules, titleEl, 'margin'),
      whiteSpaceBase: cssOn(shellRules, titleEl, 'white-space'),
      whiteSpaceNarrow: cssOn(mediaRules(shell, '@media (max-width: 540px)'), titleEl, 'white-space'),
      modalPadding: cssOn(shellRules, panel.el, 'padding'),
      dialogWidth: cssOn(shellRules, q('.sh-dialog'), 'width'),
      titlesMinWidth: cssOn(shellRules, q('.sh-dialog__titles'), 'min-width'),
      headPadding: cssOn(shellRules, q('.sh-dialog__head'), 'padding'),
      closeWidth: cssOn(components, q('.sh-dialog__close'), 'width'),
      closeMargin: cssOn(shellRules, q('.sh-dialog__close'), 'margin'),
    };
  });

  // The title role and the type tokens it is built from.
  assert.equal(root.get('--bl-size-title'), '48px');
  assert.equal(root.get('--bl-track-title'), '0.03em');
  assert.equal(root.get('--bl-width-title'), '62%', 'the width the advance table is read at');
  assert.equal(root.get('--bl-space-5'), '24px');
  assert.equal(root.get('--bl-space-6'), '32px');
  assert.equal(seen.fontSize, 'var(--bl-size-title)');
  assert.equal(seen.fontStretch, 'var(--bl-width-title)');
  assert.equal(seen.letterSpacing, 'var(--bl-track-title)');
  assert.equal(seen.whiteSpaceBase, '', 'the base title sets no white-space: never held on one line');
  assert.equal(seen.whiteSpaceNarrow, 'normal', 'under 541 px the title breaks between words');
  const effectiveWhiteSpace = (viewport) => (viewport <= 540 ? seen.whiteSpaceNarrow : seen.whiteSpaceBase);
  assert.equal(effectiveWhiteSpace(412), 'normal');
  assert.equal(effectiveWhiteSpace(907), '', 'no phone override on a desktop-sized dialog');
  assert.equal(effectiveWhiteSpace(1280), '');

  // The frame: the modal's padding, the dialog's cap, the head's padding, its gap, the close button.
  assert.equal(seen.modalPadding, 'var(--bl-space-6)', 'the modal frames the dialog with space-6');
  assert.match(seen.dialogWidth, /min\(100%, calc\(var\(--sh-dialog-w, 560\) \* var\(--u\)\)\)/, 'the dialog is min(100%, its width token)');
  assert.equal(seen.titlesMinWidth, '0', 'the titles shrink, so the head never widens the dialog');
  const headPad = uUnits(seen.headPadding);
  assert.equal(headPad[1], 32);
  const gap = Number(/^(\d+)px$/.exec(root.get('--bl-space-5'))[1]);
  assert.equal(seen.closeWidth, 'calc(30px * var(--bl-ui-scale, 1))');
  const close = 30 + uNum(parts(seen.closeMargin)[1]);
  assert.equal(designW, 720, 'the modes dialog asks for 720 u before falling back to the viewport');
  // The title's own negative margins buy back its tracking and the display face's left bearing.
  const margin = parts(seen.margin);
  assert.match(margin[1], /var\(--bl-track-title\) \* -1/, 'the trailing tracking is taken back');
  const marginRight = -0.03 * 48;
  const marginLeft = uNum(margin[3]);
  assert.equal(marginLeft, -2);

  // The ink of a run at 48 px, tracking counted after every character: the layout width, not the
  // narrower glyph box, so the check errs on the side of the dialog.
  const ink = (s) => emOf(s) * 48 + [...s].length * 0.03 * 48;
  // The box the title has to itself, in px, at a viewport width.
  const box = (viewport) => Math.min(viewport - 2 * 32, designW) - 2 * headPad[1] - gap - close - marginLeft - marginRight;
  // A browser's greedy line breaking: with wrapping a word joins the line only while it still fits;
  // nowrap keeps the whole title on one line, as the reported clipping did.
  const lines = (text, width, wrap) => {
    if (!wrap) return [text];
    const out = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && ink(next) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
    return out;
  };

  const titleText = titleFromPanel.toUpperCase();
  assert.equal(titleText, 'CHOOSE YOUR MODE');
  const at412 = box(412);
  assert.equal(Math.round(at412 * 100) / 100, 243.44, 'a 348 px dialog, 240 px of head left by the close button, 3.44 px of negative margin');
  const wrap412 = effectiveWhiteSpace(412) !== 'nowrap';
  assert.deepEqual(lines(titleText, at412, wrap412), ['CHOOSE', 'YOUR MODE'], 'at 412 the title takes two lines');
  for (const line of lines(titleText, at412, wrap412)) assert.ok(ink(line) <= at412, `${line} (${ink(line).toFixed(1)} px) fits ${at412.toFixed(1)} px`);
  // The same dialog from a compact window up: one line, and 907 and 1280 draw it identically.
  for (const viewport of [907, 1280]) {
    const width = box(viewport);
    assert.deepEqual(lines(titleText, width, effectiveWhiteSpace(viewport) !== 'nowrap'), [titleText], `${viewport}: the title is one line`);
    assert.ok(ink(titleText) <= width, `${viewport}: ${ink(titleText).toFixed(1)} px of title fits ${width.toFixed(1)} px`);
  }
  assert.equal(box(907), box(1280), 'above 784 px the dialog is capped at its 720 u, so the title is unchanged');
});

/** The body of the block whose header starts with `head`. */
function block(text, head) {
  const at = text.indexOf(head);
  assert.ok(at >= 0, head);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed block');
}

test('phone: the squad copy-link button under the grid is a thumb target (>= 44 px) on coarse pointers', opts, async () => {
  await withMenu(async (screen) => {
    const squad = screen.el.querySelector('.sh-home__squad');
    assert.ok(squad, 'the squad line is built');
    const coarse = mediaRules(css('mobile.css'), '@media (pointer: coarse)');
    assert.equal(cssOn(coarse, squad, 'min-height'), '44px', 'the squad line is at least 44 px tall on touch');
  });
});

test('phone: the lobby host remove (×) is a thumb target (>= 44 px) on coarse pointers; desktop keeps 16 u', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true), lobbyPlayer(2, 2)], async (screen) => {
    const kick = screen.el.querySelector('.sh-roster__kick');
    assert.ok(kick, "the host's roster carries the remove for the other player");
    const coarse = mediaRules(css('mobile.css'), '@media (pointer: coarse)');
    assert.equal(cssOn(coarse, kick, 'min-height'), '44px', 'the remove is at least 44 px tall on touch');
    assert.equal(cssOn(coarse, kick, 'min-width'), '44px', 'and 44 px wide on touch');
    // Desktop density unchanged: the drawn button stays 16 u and carries no floor of its own.
    const base = parseSheet(css('lobby.css').slice(css('lobby.css').indexOf('.sh-roster {'))); // Tier 5.5 tail slice
    assert.equal(cssOn(base, kick, 'width'), 'calc(16 * var(--u))');
    assert.equal(cssOn(base, kick, 'height'), 'calc(16 * var(--u))');
    assert.equal(cssOn(base, kick, 'min-width'), '');
    assert.equal(cssOn(base, kick, 'min-height'), '');
  });
});

// Every other button the roster mounts is undersized too at --sh-k 1 (join: the 12 px label line
// plus its hairline, ~15 px; invite: 10 u of padding over the label line plus its dashed rule, ~35 px).
// They share the coarse-pointer floor with the remove; desktop keeps the quiet head and row heights.
test('phone: the roster Join and Invite buttons are thumb targets (>= 44 px) on coarse pointers', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true)], async (screen) => {
    const coarse = mediaRules(css('mobile.css'), '@media (pointer: coarse)');
    const base = parseSheet(css('lobby.css').slice(css('lobby.css').indexOf('.sh-roster {'))); // Tier 5.5 tail slice
    for (const sel of ['.sh-roster__join', '.sh-roster__invite']) {
      const el = screen.el.querySelector(sel);
      assert.ok(el, `the roster builds ${sel}`);
      assert.equal(cssOn(coarse, el, 'min-height'), '44px', `${sel} is at least 44 px tall on touch`);
      assert.equal(cssOn(coarse, el, 'min-width'), '44px', `${sel} is 44 px wide on touch`);
      assert.equal(cssOn(base, el, 'min-height'), '', `${sel} keeps its natural height on desktop`);
      assert.equal(cssOn(base, el, 'min-width'), '', `${sel} keeps its natural width on desktop`);
    }
  });
});

test('touch floors: the squad line and the dialog close button are >= 44 px when touch drives the shell, desktop unchanged', opts, async () => {
  let squadHeight, squadMinHeight, closeHeight, closeWidth;
  await withMenu(async (screen) => {
    const squad = screen.el.querySelector('.sh-home__squad');
    assert.ok(squad, 'the squad line is built');
    const menuRules = parseSheet(css('menu.css'));
    squadHeight = cssOn(menuRules, squad, 'height');
    squadMinHeight = cssOn(menuRules, squad, 'min-height');
  });
  await withModes(async (panel) => {
    const close = panel.el.querySelector('.sh-dialog__close');
    assert.ok(close, 'the built dialog carries its close button');
    const components = parseSheet(componentsText());
    closeHeight = cssOn(components, close, 'height');
    closeWidth = cssOn(components, close, 'width');
  });
  // The squad line: ~17 px on desktop; touch raises its floor, never its desktop height.
  assert.equal(squadHeight, '', 'the desktop squad line has no fixed height');
  assert.equal(squadMinHeight, '', 'the desktop squad line keeps its natural height');
  // The dialog close button: 30 x 30 on desktop; touch raises both floors.
  assert.equal(closeHeight, 'calc(30px * var(--bl-ui-scale, 1))');
  assert.equal(closeWidth, 'calc(30px * var(--bl-ui-scale, 1))');
  // Kept as pins: the touch floors live under :root[data-input='touch'], which the cascade helper
  // never matches (DS352/DS358 keep the same rules as pins).
  const menu = css('menu.css');
  const components = componentsText();
  const touchRule = (text, selector) => {
    const found = text.match(new RegExp(`:root\\[data-input='touch'\\] ${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
    assert.ok(found, `a touch rule for ${selector}`);
    return ruleDecls(found[0], `:root[data-input='touch'] ${selector}`);
  };
  assert.equal(touchRule(menu, '.sh-home__squad').get('min-height'), 'calc(44 * var(--u))');
  const closeTouch = touchRule(components, '.bl-btn--sm.bl-btn--icon');
  assert.equal(closeTouch.get('min-width'), 'calc(44 * var(--u))');
  assert.equal(closeTouch.get('min-height'), 'calc(44 * var(--u))');
});

test('compact windows (540 px tall or less, 760 wide or more: a portal frame such as 907x510): the lobby keeps its two sides', opts, async () => {
  const lobby = css('lobby.css');
  // Kept as a pin: the condition itself (the one-column layout is for narrow windows that are not
  // compact ones) is @media text; the cascade helper leaves conditions out, so no cascaded read
  // can judge which screens a block holds for.
  assert.match(lobby, /@media \(max-width: 1000px\) and \(min-height: 541px\), \(max-width: 759px\) \{/);
  await withLobby([lobbyPlayer(1, 1, true)], async (screen) => {
    const q = (s) => screen.el.querySelector(s);
    const compact = mediaRules(lobby, '@media (max-height: 540px) and (min-width: 760px)');
    const base = parseSheet(lobby);
    // The column and the teams stay where the wide layout puts them: the compact block
    // repositions neither (a position:relative there would read here, and fail).
    assert.equal(cssOn(compact, q('.sh-lobby__col'), 'position'), cssOn(base, q('.sh-lobby__col'), 'position'));
    assert.equal(cssOn(compact, q('.sh-lobby__side'), 'position'), cssOn(base, q('.sh-lobby__side'), 'position'));
    assert.equal(cssOn(compact, q('.sh-lobby__side'), 'top'), 'calc(20 * var(--u))', 'the teams start near the top');
    assert.equal(cssOn(compact, q('.sh-lobby__side'), 'overflow-y'), 'auto', 'and scroll inside themselves if they must');
    assert.equal(cssOn(compact, q('.sh-lobby__col'), 'overflow-y'), 'auto');
    assert.equal(cssOn(compact, q('.sh-lobby__foot'), 'display'), 'none', 'no key hints under the column');
  });
});

test('lobby team heads wrap inside their column instead of clipping at the frame edge (compact windows)', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true), lobbyPlayer(2, 2)], async (screen) => {
    const base = parseSheet(css('lobby.css'));
    const head = screen.el.querySelector('.sh-roster__grouphead');
    assert.ok(head, 'the roster builds a team head');
    assert.equal(cssOn(base, head, 'flex-wrap'), 'wrap', 'Join and the count wrap to a second line when the column is too narrow');
    assert.equal(cssOn(base, head, 'height'), '', 'no fixed height: the head grows with its wrapped lines');
    assert.equal(cssOn(base, head, 'min-height'), 'calc(30 * var(--u))', 'a one-line desktop head keeps its 30 u');
  });
});

// firstmin-1: in PLAY's corner TEAM DEATHMATCH read as the mode of PLAY, which is Rise. The corner carries
// PLAY's own mode (the tag), and it is a button of its own (the mode picker, 2026-12-07): it sits in the
// card's top corner at every size, and it is a thumb's target on a phone.
test('the mode tag is in PLAY\'s corner at every size, and it is a button of its own', opts, async () => {
  // Where PLAY lands while a match is found (it must not move) is measured in a browser: tools/portal-qa.mjs,
  // "finding a match: PLAY stays where it was and its ✕ is in its card".
  const sheet = css('menu.css');
  await withMenu(async (screen) => {
    const q = (s) => screen.el.querySelector(s);
    const base = parseSheet(sheet);
    const wrap = q('.sh-home__playwrap');
    assert.ok(wrap, 'PLAY\'s wrapper is built');
    assert.equal(cssOn(base, wrap, '--sh-home-slot'), '0px', 'PLAY\'s wrapper holds the card alone now, at every size');
    assert.equal(cssOn(base, wrap, 'padding-bottom'), 'var(--sh-home-slot)');
    assert.equal(q('.sh-home__modes'), null, 'and no mode row is built under it any more');
    const tag = q('.sh-home__mode');
    assert.ok(tag, 'the mode tag is built');
    assert.equal(cssOn(base, tag, 'top'), 'calc(14 * var(--u))', 'in the card\'s top corner');
    assert.equal(cssOn(base, tag, 'right'), 'calc(14 * var(--u))');
    assert.equal(cssOn(base, tag, 'pointer-events'), 'auto', 'a button of its own: it opens the picker');
    assert.equal(cssOn(base, tag, 'cursor'), 'pointer');
    for (const head of ['@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)', '@media (max-width: 700px) and (orientation: portrait)']) {
      assert.equal(cssOn(mediaRules(sheet, head), tag, 'height'), '44px', `${head}: the tag is a thumb's target`);
    }
  });
  // Kept as a pin: the absence of a top-level .sh-home__modes rule is a sheet census; no built
  // element exists for a cascaded read to judge it on (the built menu above carries none either).
  let top = sheet;
  for (let at = top.indexOf('@media'); at >= 0; at = top.indexOf('@media')) top = top.slice(0, at) + top.slice(at + block(top, top.slice(at, top.indexOf('{', at))).length + 1);
  assert.doesNotMatch(top, /\.sh-home__modes\s*\{/, 'and no mode row under it any more');
});

test('finding a match (the owner, 2026-11-23: "the count down overlapping with other elements"): one line in PLAY\'s title row, the ✕ centred on it, the mode tag kept and disabled', opts, async () => {
  // Every overlap is measured in a browser at eight sizes: tools/finding-check.mjs. These pin the rules.
  const sheet = css('menu.css');
  const base = parseSheet(sheet);
  await withMenu(async (screen) => {
    const q = (s) => screen.el.querySelector(s);
    // The title's row is reserved (48 u, the title's line), so the line that replaces PLAY moves nothing.
    assert.equal(cssOn(base, q('.sh-home__playline'), 'min-height'), 'calc(48 * var(--u))');
    // FINDING MATCH · 0:07: the item role, one line, never wrapped out of the card (it wrapped in a 300 u card).
    const label = q('.sh-home__play .sh-fill__label');
    assert.ok(label, 'PLAY\'s label is built');
    assert.equal(cssOn(base, label, 'white-space'), '', 'before finding, the label carries no finding rule');
    screen.el.dataset.finding = '';
    assert.equal(cssOn(base, label, 'font-size'), 'var(--bl-size-item)');
    assert.equal(cssOn(base, label, 'font-stretch'), 'var(--bl-width-item)');
    assert.equal(cssOn(base, label, 'white-space'), 'nowrap');
    // The ✕ is centred on that row whatever the card's height (116 u, 100 u, 104 px): the card's middle
    // (the wrapper less RISE's row), up by half the sub-line and its gap. Never its old bottom corner.
    const x = q('.sh-home__cancel');
    assert.ok(x, 'the cancel button is built');
    assert.match(cssOn(base, x, 'top'), /^calc\(\(100% - var\(--sh-home-slot, 0px\)\) \/ 2 - /);
    assert.equal(cssOn(base, x, 'transform'), 'translateY(-50%)');
    assert.equal(cssOn(base, x, 'bottom'), 'auto');
    // The mode tag in the card's corner gives the corner to the ✕ by visibility (never display: nothing reflows).
    const mode = q('.sh-home__mode');
    assert.equal(cssOn(base, mode, 'visibility'), 'hidden', 'hidden by visibility only, so nothing reflows');
    assert.equal(cssOn(base, mode, 'display'), 'flex', 'it keeps its place while a match is found');
    // On a phone the ✕ is a thumb's target, as RISE is.
    for (const head of ['@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)', '@media (max-width: 700px) and (orientation: portrait)']) {
      const sliced = mediaRules(sheet, head);
      assert.equal(cssOn(sliced, x, 'width'), '44px', head);
      assert.equal(cssOn(sliced, x, 'height'), '44px', head);
    }
  });
  // Kept as pins: the cascade helper never matches :disabled, so a disabled tag reading dimmed
  // with no hand is read off the parsed declarations; and "the ✕ needs no second place" is a
  // sheet-wide absence no cascaded read can judge.
  let top = sheet;
  for (let at = top.indexOf('@media'); at >= 0; at = top.indexOf('@media')) top = top.slice(0, at) + top.slice(at + block(top, top.slice(at, top.indexOf('{', at))).length + 1);
  const rules = (text, sel) => [...text.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((r) => r[1]).join(';');
  const off = rules(top, '.sh-home__mode:disabled');
  assert.match(off, /opacity:\s*0\.4\b/, 'a disabled mode tag reads as one: dimmed, no hand');
  assert.match(off, /cursor:\s*default/);
  assert.doesNotMatch(sheet, /\.sh-home__cancel\s*\{[^}]*bottom:\s*0/, 'the ✕ needs no second place of its own');
});

// The coarse-pointer audit (08-touch-targets): shell controls sat below 44px on a coarse pointer
// (lobby rows 32/24px landscape, mode plates 40, pause 32, settings inline 14-28, inputs 40,
// debrief sign-in ~14, reward EQUIP 32) and the :root[data-input='touch'] floors vanished after any
// keyboard/mouse event. The floor therefore lives in mobile.css's raw @media (pointer: coarse)
// block, judged on the built lobby; the wider selector census is a pin over that block (no built
// element exists in this harness for pause/settings/reward rows, and the cascade helper slices one
// sheet at a time).
test('touch floors: lobby rows are >= 44 px on coarse pointers (not only while data-input is touch), desktop unchanged', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true)], async (screen) => {
    const coarse = mediaRules(css('mobile.css'), '@media (pointer: coarse)');
    for (const sel of ['.sh-lobby__item', '.sh-lobby__item--quiet']) {
      const el = screen.el.querySelector(sel === '.sh-lobby__item' ? '.sh-lobby__item' : '.sh-lobby__item--quiet') || screen.el.querySelector('.sh-lobby__item');
      assert.ok(el, `${sel} is built`);
      assert.equal(cssOn(coarse, el, 'min-height'), '44px', `${sel} is at least 44 px tall on a coarse pointer`);
    }
    const base = parseSheet(css('lobby.css'));
    const item = screen.el.querySelector('.sh-lobby__item');
    assert.equal(cssOn(base, item, 'min-height'), '', 'desktop lobby rows keep their natural height');
  });
  // Census pin: every audited sub-44 control group carries a 44px floor inside the coarse block.
  const mobile = css('mobile.css');
  const coarseBlock = block(mobile, '@media (pointer: coarse)');
  for (const sel of [
    '.sh-modesel__plate', '.sh-pause__item', '.sh-set', '.sh-set__step',
    '.sh-gentle__sl', '.sh-gentle__val', '.sh-gentle__valfield', '.sh-gentle__reset',
    '.sh-gentle__opt', '.sh-gentle__act', '.sh-gentle__capact', '.sh-gentle__key',
    '.sh-gentle__tile', '.sh-gentle__sw > i', '.sh-gentle__paste > input',
    '.sh-gentle__item--quiet', '.sh-gentle__licences', '.sh-gentle__foot', '.sh-v3__foot',
    '.sh-vi', '.sh-prof__kind', '.sh-prof__act', '.sh-prof__support', '.sh-prof__nextreward',
    '.sh-arsenal__back', '.sh-arsenal__detailsbtn', '.sh-arsenal__browse', '.sh-sw',
    '.bl-input', '.sh-chat__field', '.sh-chat__send', '.sh-lobby__copy', '.sh-lobby__voicebtn',
    '.sh-post__signin', '.sh-post__xpclose', '.sh-rp__tab', '.sh-rv__equip', '.sh-update',
    '.hud-watch__next', '.hud-watch__cam', '.hud-chat__form', '.hud-chat__input',
    '.hud-kc__save', '.hud-weapon__card',
  ]) {
    const at = coarseBlock.indexOf(sel);
    assert.ok(at >= 0, `${sel} has a coarse floor`);
    const body = coarseBlock.slice(coarseBlock.indexOf('{', at), coarseBlock.indexOf('}', at));
    if (sel === '.hud-chat__input') {
      // The input itself grows via the form's 44px floor; its own coarse rule is the 16px zoom guard.
      assert.match(body, /font-size: var\(--bl-size-item\)/, 'the HUD chat input keeps the coarse 16px zoom guard as the item role size');
    } else if (sel === '.sh-gentle__sw > i') {
      // The swatch cell is built, not declared: the base 14u chip under 15px of padding each side
      // (content-box) is a 44px cell at --u 1px, the rings riding a centred pseudo.
      assert.match(body, /content-box/, 'the swatch chip keeps its drawn size under padding');
      assert.match(body, /padding: 15px/, '15px of padding each side makes the 44px cell');
    } else {
      assert.match(body, /44px/, `${sel} floor is 44px`);
    }
  }
  // Specificity/clip/wrap pins (fresh-review defects): these judge rule forms the census cannot.
  assert.match(coarseBlock, /:root\[data-input='touch'\] \.sh-set__step/, 'the stepper floor outranks the data-input display:inline tie');
  assert.match(coarseBlock, /:root\[data-input='touch'\] \.sh-gentle__capact/, 'the capture buttons floor outranks the data-input display:inline tie');
  assert.match(coarseBlock, /background-clip: content-box !important/, 'the swatch clip beats the inline background shorthand reset');
  assert.match(coarseBlock, /\.sh-gentle__sw > i\.is-pick,[\s\S]*?box-shadow: none/, 'picked/cur swatches keep only the pseudo ring');
  assert.match(coarseBlock, /\.sh-gentle__tiles \{[^}]*flex-wrap: wrap/, 'the ten coarse tiles wrap instead of clipping off the panel');
  assert.match(coarseBlock, /\.sh-gentle__reset \{[^}]*min-width: 44px/, 'the reset mark is 44 wide, not only 44 tall');
});

test('compact windows: the lobby column starts at its top, so a column taller than a phone on its side scrolls from its first line', opts, async () => {
  await withLobby([lobbyPlayer(1, 1, true)], async (screen) => {
    const compact = mediaRules(css('lobby.css'), '@media (max-height: 540px) and (min-width: 760px)');
    assert.equal(cssOn(compact, screen.el.querySelector('.sh-lobby__col'), 'justify-content'), 'flex-start');
  });
});
