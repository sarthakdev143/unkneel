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

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const css = (name) => readFileSync(new URL(`../client/src/ui/shell/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The body of the first `@media (max-width: Npx)` block in a stylesheet. */
function media(text, px) {
  const at = text.indexOf(`@media (max-width: ${px}px)`);
  assert.ok(at >= 0, `an @media (max-width: ${px}px) block`);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed @media block');
}

test('phone: the lobby is one scrolling column, the room (START on top of its menu) before the teams and the chat', opts, async () => {
  const m = media(css('lobby.css'), 1000);
  assert.match(m, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(m, /overflow-y:\s*auto/);
  // The column and the right side flow in the page: the room first, so START is on the first screen.
  assert.match(m, /\.sh-lobby__col,\s*\.sh-lobby__side\s*\{[^}]*position:\s*relative/);
  assert.match(m, /\.sh-hints\s*\{[^}]*display:\s*none/);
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
    screen.dispose?.();
  } finally {
    dom.restore();
  }
});

test('phone: roster rows drop the loadout column so names keep their width', () => {
  const m = media(css('lobbyRoster.css'), 1000);
  assert.match(m, /\.sh-roster__kit\s*\{[^}]*display:\s*none/);
  // Your row and the host's keep the same four tracks as every other row (avatar, name, the
  // weapon's place, kick), and the name's track is never narrower than the callsign.
  const self = m.match(/\.sh-roster__row--self,\s*\.sh-roster__row--host\s*\{([^}]*)\}/);
  assert.ok(self, 'the self and host rows get their own phone grid');
  assert.match(self[1], /minmax\(max-content, 1fr\)/, 'the callsign is never cut');
  // Top-level tracks of the value (spaces inside calc() or minmax() do not split one).
  const value = self[1].slice(self[1].indexOf(':') + 1).trim().replace(/;$/, '');
  let depth = 0;
  let tracks = 1;
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ' ' && depth === 0) tracks++;
  }
  assert.equal(tracks, 4, 'four tracks: avatar, name, weapon, kick');
});

test('phone (v4): upright, the mark and the chip on top, PLAY and the grid at the foot; on its side, PLAY by the right thumb', opts, async () => {
  const text = css('menu.css');
  const at = text.indexOf('@media (max-width: 700px) and (orientation: portrait)');
  assert.ok(at >= 0, 'an upright-phone block');
  const upright = text.slice(at, text.indexOf('@media', at + 10));
  assert.match(upright, /\.sh-home__main\s*\{[^}]*right:\s*var\(--sh-m-edge\)[^}]*width:\s*auto/, 'PLAY and the grid take the width');
  assert.match(upright, /\.sh-home__logo \.sh-logo__word\s*\{[^}]*display:\s*none/, 'the mark alone, so the chip keeps its name');
  const side = text.slice(text.indexOf('@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)'));
  assert.match(side, /\.sh-home__playwrap\s*\{[^}]*grid-column:\s*2[^}]*justify-self:\s*end/, 'PLAY bottom right');
  assert.match(side, /\.sh-home__tiles\s*\{[^}]*grid-column:\s*1/, 'the grid bottom left');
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
    screen.dispose?.();
  } finally {
    dom.restore();
  }
});

test('phone: Settings and Controls (v3) are one column, a row folds its control under its label; no Esc key cap on buttons', () => {
  const g = css('gentle.css');
  const narrow = g.slice(g.indexOf('@media (max-width: 560px)'));
  assert.match(narrow, /\.sh-gentle\s*\{[^}]*width:\s*calc\(100% - 32 \* var\(--u\)\)/);
  assert.match(narrow, /\.sh-gentle__line\s*\{[^}]*flex-wrap:\s*wrap/);
  // A control too wide for the line folds under its label and stays on the right.
  assert.match(narrow, /\.sh-gentle__label\s*\{[^}]*min-width:\s*auto/);
  assert.match(narrow, /\.sh-gentle__ctl\s*\{[^}]*margin-left:\s*auto/);
  const m = media(css('panels.css'), 700);
  assert.match(m, /\.bl-btn \.bl-kbd\s*\{[^}]*display:\s*none/);
});

test('phone: a dialog title is the title role, condensed and lightly tracked, so it fits without shrinking', () => {
  // The Archivo title (48 px at 62%, +0.03em) sets SETTINGS or CONTROLS in about 200 px: a phone
  // never needs a smaller size, and a screen keeps its four sizes.
  const sheet = css('shell.css');
  const title = sheet.match(/\.sh-modal \.sh-dialog__title\s*\{([^}]*)\}/)[1];
  assert.match(title, /font-size:\s*var\(--bl-size-title\)/);
  assert.match(title, /font-stretch:\s*var\(--bl-width-title\)/);
  assert.match(title, /letter-spacing:\s*var\(--bl-track-title\)/);
  assert.doesNotMatch(sheet, /@media \(max-width: 700px\)[^@]*\.sh-dialog__title/, 'no phone size of its own');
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
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const shell = css('shell.css');
  const root = ruleDecls(read('../shared/ui/tokens.css'), ':root');
  const components = read('../client/src/ui/styles/components.css');
  // The dialog's own width and title, driven through the real panel (not read from its source):
  // the box carries --sh-dialog-w, the title element carries the words.
  const dom = installDom();
  let designW, titleFromPanel;
  try {
    const { createModesPanel } = await import('../client/src/ui/shell/panelModes.js');
    const panel = createModesPanel({
      events: createEventBus(),
      net: { getStatus: () => 'open', getPing: () => 24, getWelcome: () => ({ graveyard: true }) },
      session: { offline: false },
      settings: { get: () => undefined },
    }, { closePanel() {}, sound() {}, toast() {} });
    designW = Number(panel.el.querySelector('.sh-dialog').style.getPropertyValue('--sh-dialog-w'));
    titleFromPanel = panel.el.querySelector('.sh-dialog__title').textContent;
    panel.dispose();
  } finally {
    dom.restore();
  }

  // The title role and the type tokens it is built from.
  assert.equal(root.get('--bl-size-title'), '48px');
  assert.equal(root.get('--bl-track-title'), '0.03em');
  assert.equal(root.get('--bl-width-title'), '62%', 'the width the advance table is read at');
  assert.equal(root.get('--bl-space-5'), '24px');
  assert.equal(root.get('--bl-space-6'), '32px');
  const title = ruleDecls(shell, '.sh-modal .sh-dialog__title');
  assert.equal(title.get('font-size'), 'var(--bl-size-title)');
  assert.equal(title.get('font-stretch'), 'var(--bl-width-title)');
  assert.equal(title.get('letter-spacing'), 'var(--bl-track-title)');
  assert.notEqual(title.get('white-space'), 'nowrap', 'the base title is never held on one line');
  const narrow = block(shell, '@media (max-width: 540px)');
  const narrowTitle = ruleDecls(narrow, '.sh-modal .sh-dialog__title');
  assert.equal(narrowTitle.get('white-space'), 'normal', 'under 541 px the title breaks between words');
  const effectiveWhiteSpace = (viewport) => (viewport <= 540 ? narrowTitle.get('white-space') : title.get('white-space'));
  assert.equal(effectiveWhiteSpace(412), 'normal');
  assert.equal(effectiveWhiteSpace(907), undefined, 'no phone override on a desktop-sized dialog');
  assert.equal(effectiveWhiteSpace(1280), undefined);

  // The frame: the modal's padding, the dialog's cap, the head's padding, its gap, the close button.
  assert.equal(ruleDecls(shell, '.sh-modal').get('padding'), 'var(--bl-space-6)', 'the modal frames the dialog with space-6');
  assert.match(ruleDecls(shell, '.sh-modal .sh-dialog').get('width'), /min\(100%, calc\(var\(--sh-dialog-w, 560\) \* var\(--u\)\)\)/, 'the dialog is min(100%, its width token)');
  assert.equal(ruleDecls(shell, '.sh-dialog__titles').get('min-width'), '0', 'the titles shrink, so the head never widens the dialog');
  const headPad = uUnits(ruleDecls(shell, '.sh-dialog__head').get('padding'));
  assert.equal(headPad[1], 32);
  const gap = Number(/^(\d+)px$/.exec(root.get('--bl-space-5'))[1]);
  assert.equal(ruleDecls(components, '.bl-btn--icon.bl-btn--sm').get('width'), 'calc(30px * var(--bl-ui-scale, 1))');
  const close = 30 + uNum(parts(ruleDecls(shell, '.sh-dialog__close.bl-btn').get('margin'))[1]);
  assert.equal(designW, 720, 'the modes dialog asks for 720 u before falling back to the viewport');
  // The title's own negative margins buy back its tracking and the display face's left bearing.
  const margin = parts(title.get('margin'));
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

test('phone: the squad copy-link button under the grid is a thumb target (>= 44 px) on coarse pointers', () => {
  const m = block(css('mobile.css'), '@media (pointer: coarse)');
  const hit = [...m.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .find(([, sel]) => sel.split(',').some((part) => part.trim() === '.sh-home__squad'));
  assert.ok(hit, 'a coarse-pointer rule for .sh-home__squad');
  assert.match(hit[2], /min-height:\s*44px/, 'the squad line is at least 44 px tall on touch');
});

test('phone: the lobby host remove (×) is a thumb target (>= 44 px) on coarse pointers; desktop keeps 16 u', () => {
  const m = block(css('mobile.css'), '@media (pointer: coarse)');
  const hit = [...m.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .find(([, sel]) => sel.split(',').some((part) => part.trim() === '.sh-roster__kick'));
  assert.ok(hit, 'a coarse-pointer rule for .sh-roster__kick');
  assert.match(hit[2], /min-height:\s*44px/, 'the remove is at least 44 px tall on touch');
  assert.match(hit[2], /min-width:\s*44px/, 'and 44 px wide on touch');
  // Desktop density unchanged: the drawn button stays 16 u and carries no floor of its own.
  const base = css('lobbyRoster.css').match(/(?:^|\n)\.sh-roster__kick\s*\{([^}]*)\}/);
  assert.ok(base, 'the roster remove rule');
  assert.match(base[1], /width:\s*calc\(16 \* var\(--u\)\)/);
  assert.match(base[1], /height:\s*calc\(16 \* var\(--u\)\)/);
  assert.doesNotMatch(base[1], /min-width|min-height/);
});

// Every other button the roster mounts is undersized too at --sh-k 1 (join: the 12 px label line
// plus its hairline, ~15 px; invite: 10 u of padding over the label line plus its dashed rule, ~35 px).
// They share the coarse-pointer floor with the remove; desktop keeps the quiet head and row heights.
test('phone: the roster Join and Invite buttons are thumb targets (>= 44 px) on coarse pointers', () => {
  const m = block(css('mobile.css'), '@media (pointer: coarse)');
  for (const sel of ['.sh-roster__join', '.sh-roster__invite']) {
    const hit = [...m.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .find(([, s]) => s.split(',').some((part) => part.trim() === sel));
    assert.ok(hit, `a coarse-pointer rule for ${sel}`);
    assert.match(hit[2], /min-height:\s*44px/, `${sel} is at least 44 px tall on touch`);
    assert.match(hit[2], /min-width:\s*44px/, `${sel} is 44 px wide on touch`);
  }
  const base = css('lobbyRoster.css');
  assert.doesNotMatch(base.match(/(?:^|\n)\.sh-roster__join\s*\{([^}]*)\}/)[1], /min-width|min-height/, 'desktop Join keeps its natural height');
  assert.doesNotMatch(base.match(/(?:^|\n)\.sh-roster__invite\s*\{([^}]*)\}/)[1], /min-height/, 'desktop Invite keeps its natural height');
});

test('touch floors: the squad line and the dialog close button are >= 44 px when touch drives the shell, desktop unchanged', () => {
  const menu = css('menu.css');
  const components = readFileSync(new URL('../client/src/ui/styles/components.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const touchRule = (text, selector) => {
    const found = text.match(new RegExp(`:root\\[data-input='touch'\\] ${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
    assert.ok(found, `a touch rule for ${selector}`);
    return ruleDecls(found[0], `:root[data-input='touch'] ${selector}`);
  };
  // The squad line: ~17 px on desktop; touch raises its floor, never its desktop height.
  const squadBase = ruleDecls(menu, '.sh-home__squad');
  assert.equal(squadBase.get('height'), undefined, 'the desktop squad line has no fixed height');
  assert.equal(squadBase.get('min-height'), undefined, 'the desktop squad line keeps its natural height');
  assert.equal(touchRule(menu, '.sh-home__squad').get('min-height'), 'calc(44 * var(--u))');
  // The dialog close button: 30 x 30 on desktop; touch raises both floors.
  assert.equal(ruleDecls(components, '.bl-btn--sm').get('height'), 'calc(30px * var(--bl-ui-scale, 1))');
  assert.equal(ruleDecls(components, '.bl-btn--icon.bl-btn--sm').get('width'), 'calc(30px * var(--bl-ui-scale, 1))');
  const closeTouch = touchRule(components, '.bl-btn--sm.bl-btn--icon');
  assert.equal(closeTouch.get('min-width'), 'calc(44 * var(--u))');
  assert.equal(closeTouch.get('min-height'), 'calc(44 * var(--u))');
});

test('compact windows (540 px tall or less, 760 wide or more: a portal frame such as 907x510): the lobby keeps its two sides', () => {
  const lobby = css('lobby.css');
  // The one-column layout is for narrow windows that are not compact ones.
  assert.match(lobby, /@media \(max-width: 1000px\) and \(min-height: 541px\), \(max-width: 759px\) \{/);
  const m = block(lobby, '@media (max-height: 540px) and (min-width: 760px)');
  assert.doesNotMatch(m, /position:\s*relative/, 'the column and the teams stay where the wide layout puts them');
  assert.match(m, /\.sh-lobby__side\s*\{[^}]*top:[^}]*overflow-y:\s*auto/, 'the teams start near the top and scroll inside themselves if they must');
  assert.match(m, /\.sh-lobby__col\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(m, /\.sh-lobby__foot\s*\{[^}]*display:\s*none/, 'no key hints under the column');
});

// firstmin-1: in PLAY's corner TEAM DEATHMATCH read as the mode of PLAY, which is Rise. The corner carries
// PLAY's own mode (the tag), and it is a button of its own (the mode picker, 2026-12-07): it sits in the
// card's top corner at every size, and it is a thumb's target on a phone.
test('the mode tag is in PLAY\'s corner at every size, and it is a button of its own', () => {
  // Where PLAY lands while a match is found (it must not move) is measured in a browser: tools/portal-qa.mjs,
  // "finding a match: PLAY stays where it was and its ✕ is in its card".
  const sheet = css('menu.css');
  let top = sheet;
  for (let at = top.indexOf('@media'); at >= 0; at = top.indexOf('@media')) top = top.slice(0, at) + top.slice(at + block(top, top.slice(at, top.indexOf('{', at))).length + 1);
  assert.match(top, /\.sh-home__playwrap\s*\{[^}]*--sh-home-slot:\s*0px[^}]*padding-bottom:\s*var\(--sh-home-slot\)/, 'PLAY\'s wrapper holds the card alone now, at every size');
  assert.doesNotMatch(top, /\.sh-home__modes\s*\{/, 'and no mode row under it any more');
  const tag = top.match(/\n\.sh-home__mode\s*\{([^}]*)\}/);
  assert.ok(tag, 'the mode tag');
  assert.match(tag[1], /top:\s*calc\(14 \* var\(--u\)\)/, 'in the card\'s top corner');
  assert.match(tag[1], /right:\s*calc\(14 \* var\(--u\)\)/);
  assert.match(tag[1], /pointer-events:\s*auto/, 'a button of its own: it opens the picker');
  assert.match(tag[1], /cursor:\s*pointer/);
  for (const head of ['@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)', '@media (max-width: 700px) and (orientation: portrait)']) {
    const b = block(sheet, head);
    assert.match(b, /\.sh-home__mode\s*\{[^}]*height:\s*44px/, `${head}: the tag is a thumb's target`);
  }
});

test('finding a match (the owner, 2026-11-23: "the count down overlapping with other elements"): one line in PLAY\'s title row, the ✕ centred on it, the mode tag kept and disabled', () => {
  // Every overlap is measured in a browser at eight sizes: tools/finding-check.mjs. These pin the rules.
  const sheet = css('menu.css');
  // The sheet outside its @media blocks.
  let top = sheet;
  for (let at = top.indexOf('@media'); at >= 0; at = top.indexOf('@media')) top = top.slice(0, at) + top.slice(at + block(top, top.slice(at, top.indexOf('{', at))).length + 1);
  const rules =(text, sel) => [...text.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((r) => r[1]).join(';');
  // The title's row is reserved (48 u, the title's line), so the line that replaces PLAY moves nothing.
  assert.match(rules(top, '.sh-home__playline'), /min-height:\s*calc\(48 \* var\(--u\)\)/);
  // FINDING MATCH · 0:07: the item role, one line, never wrapped out of the card (it wrapped in a 300 u card).
  const line = rules(top, '.sh-menu[data-finding] .sh-home__play .sh-fill__label');
  assert.match(line, /font-size:\s*var\(--bl-size-item\)/);
  assert.match(line, /font-stretch:\s*var\(--bl-width-item\)/);
  assert.match(line, /white-space:\s*nowrap/);
  // The ✕ is centred on that row whatever the card's height (116 u, 100 u, 104 px): the card's middle
  // (the wrapper less RISE's row), up by half the sub-line and its gap. Never its old bottom corner.
  const x = rules(top, '.sh-home__cancel');
  assert.match(x, /top:\s*calc\(\(100% - var\(--sh-home-slot, 0px\)\) \/ 2 - /);
  assert.match(x, /transform:\s*translateY\(-50%\)/);
  assert.match(x, /bottom:\s*auto/);
  // The mode tag in the card's corner gives the corner to the ✕ by visibility (never display: nothing reflows).
  assert.match(rules(top, '.sh-menu[data-finding] .sh-home__mode'), /visibility:\s*hidden/);
  // A disabled mode tag reads as one: dimmed, no hand.
  const off = rules(top, '.sh-home__mode:disabled');
  assert.match(off, /opacity:\s*0\.4\b/);
  assert.match(off, /cursor:\s*default/);
  // It keeps its place while a match is found: hidden by visibility only, so nothing reflows.
  assert.doesNotMatch(rules(top, '.sh-menu[data-finding] .sh-home__mode'), /display:\s*none/);
  assert.doesNotMatch(sheet, /\.sh-home__cancel\s*\{[^}]*bottom:\s*0/, 'the ✕ needs no second place of its own');
  // On a phone the ✕ is a thumb's target, as RISE is.
  for (const head of ['@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse) {', '@media (max-width: 700px) and (orientation: portrait) {']) {
    const x2 = rules(block(sheet, head), '  .sh-home__cancel');
    assert.match(x2, /width:\s*44px/, head);
    assert.match(x2, /height:\s*44px/, head);
  }
});

test('compact windows: the lobby column starts at its top, so a column taller than a phone on its side scrolls from its first line', () => {
  const m = block(css('lobby.css'), '@media (max-height: 540px) and (min-width: 760px)');
  assert.match(m, /\.sh-lobby__col\s*\{[^}]*justify-content:\s*flex-start/);
});