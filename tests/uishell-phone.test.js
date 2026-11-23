// Phone and narrow-window layouts of the shell (CONTRACT 9.12): below 1000 px the lobby is one
// scrolling column with START on top of its menu; below 700 px the menu stacks brand, player and list,
// the settings categories become one row of tabs, and key hints (no keyboard on a phone) go.
// Checked visually at 390x844 and 900x650; these pin the rules so a desktop change cannot drop them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

test('phone: the lobby is one scrolling column, the room (START on top of its menu) before the teams and the chat', () => {
  const m = media(css('lobby.css'), 1000);
  assert.match(m, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(m, /overflow-y:\s*auto/);
  // The column and the right side flow in the page: the room first, so START is on the first screen.
  assert.match(m, /\.sh-lobby__col,\s*\.sh-lobby__side\s*\{[^}]*position:\s*relative/);
  assert.match(m, /\.sh-hints\s*\{[^}]*display:\s*none/);
  const js = readFileSync(new URL('../client/src/ui/shell/screenLobby.js', import.meta.url), 'utf8');
  assert.match(js, /\[h\('div\.sh-lobby__backdrop'[^\n]*column, side, foot\]/, 'the column comes before the teams in the document');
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

test('phone (v4): upright, the mark and the chip on top, PLAY and the grid at the foot; on its side, PLAY by the right thumb', () => {
  const text = css('menu.css');
  const at = text.indexOf('@media (max-width: 700px) and (orientation: portrait)');
  assert.ok(at >= 0, 'an upright-phone block');
  const upright = text.slice(at, text.indexOf('@media', at + 10));
  assert.match(upright, /\.sh-home__main\s*\{[^}]*right:\s*var\(--sh-m-edge\)[^}]*width:\s*auto/, 'PLAY and the grid take the width');
  assert.match(upright, /\.sh-home__logo \.sh-logo__word\s*\{[^}]*display:\s*none/, 'the mark alone, so the chip keeps its name');
  const side = text.slice(text.indexOf('@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)'));
  assert.match(side, /\.sh-home__playwrap\s*\{[^}]*grid-column:\s*2[^}]*justify-self:\s*end/, 'PLAY bottom right');
  assert.match(side, /\.sh-home__tiles\s*\{[^}]*grid-column:\s*1/, 'the grid bottom left');
  const js = readFileSync(new URL('../client/src/ui/shell/screenMenu.js', import.meta.url), 'utf8');
  assert.match(js, /\[backdrop, mark, main, corner\]/, 'PLAY first in the document (Tab starts at PLAY), the corner after');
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

test('compact windows: RISE · NEW MODE is under PLAY with a 44 px target of its own, its place kept while a match is found', () => {
  const sheet = css('menu.css');
  // Only a short window: a tablet on its side (coarse pointer, taller) keeps the corner button.
  const tablet = block(sheet, '@media (orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse)');
  assert.doesNotMatch(tablet.match(/\.sh-home__rise\s*\{([^}]*)\}/)[1], /position:\s*static/, 'the corner, not the row, under a coarse pointer');
  const m = block(sheet, '@media (orientation: landscape) and (max-height: 560px) {');
  const rise = m.match(/\.sh-home__rise\s*\{([^}]*)\}/);
  assert.ok(rise, 'the short window moves it');
  assert.match(rise[1], /position:\s*static/, 'in the flow under PLAY, not laid over the card');
  assert.match(rise[1], /height:\s*44px/);
  assert.match(rise[1], /margin-top:/);
  // Hidden while a match is found, its row keeps its height: PLAY and its ✕ do not move.
  const hidden = m.match(/\.sh-menu \.sh-home__rise\.is-hidden\s*\{([^}]*)\}/);
  assert.ok(hidden, 'its own rule when hidden');
  assert.match(hidden[1], /visibility:\s*hidden/);
  assert.doesNotMatch(hidden[1], /display:\s*none/);
});

test('compact windows: the lobby column starts at its top, so a column taller than a phone on its side scrolls from its first line', () => {
  const m = block(css('lobby.css'), '@media (max-height: 540px) and (min-width: 760px)');
  assert.match(m, /\.sh-lobby__col\s*\{[^}]*justify-content:\s*flex-start/);
});