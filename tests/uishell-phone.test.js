// Phone and narrow-window layouts of the shell (CONTRACT 9.12): below 1000 px the lobby is one
// scrolling column with START kept in reach; below 700 px the menu stacks brand, player and list,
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

test('phone: the lobby is one scrolling column with START sticky at the foot', () => {
  const m = media(css('lobby.css'), 1000);
  assert.match(m, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(m, /overflow-y:\s*auto/);
  assert.match(m, /\.sh-lobby__go\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/);
  assert.match(m, /\.sh-hints\s*\{[^}]*display:\s*none/);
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

test('phone: the menu stacks brand, player and list, and drops the key hints', () => {
  const m = media(css('menu.css'), 700);
  assert.match(m, /\.sh-mid\s*\{[^}]*grid-row:\s*2/);
  assert.match(m, /\.sh-menu__main\s*\{[^}]*grid-row:\s*3/);
  assert.match(m, /\.sh-hints\s*\{[^}]*display:\s*none/);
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
