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
  // Your row and the host's have no level cell: five tracks, so ping, ready and kick stay in
  // the same columns as every other row's.
  const self = m.match(/\.sh-roster__row--self,\s*\.sh-roster__row--host\s*\{([^}]*)\}/);
  assert.ok(self, 'the self and host rows get their own phone grid');
  assert.equal((self[1].match(/calc\(|minmax\(/g) || []).length, 5, 'five tracks: strip, name, ping, ready, kick');
});

test('phone: the menu stacks brand, player and list, and drops the key hints', () => {
  const m = media(css('menu.css'), 700);
  assert.match(m, /\.sh-mid\s*\{[^}]*grid-row:\s*2/);
  assert.match(m, /\.sh-menu__main\s*\{[^}]*grid-row:\s*3/);
  assert.match(m, /\.sh-hints\s*\{[^}]*display:\s*none/);
});

test('phone: settings categories become one row of tabs; no Esc key cap on buttons', () => {
  const m = media(css('panels.css'), 700);
  assert.match(m, /\.bl-tabs--vertical\s*\{[^}]*flex-direction:\s*row/);
  assert.match(m, /\.bl-tabs--vertical \.bl-tabs__tab\[aria-selected='true'\]::after\s*\{[^}]*scaleX\(1\)/);
  assert.match(m, /\.sh-settings__row\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(m, /\.bl-btn \.bl-kbd\s*\{[^}]*display:\s*none/);
});

test('phone: dialog titles shrink so wide tracking never runs off the screen', () => {
  const m = media(css('shell.css'), 700);
  assert.match(m, /\.sh-dialog__title[^{]*\{[^}]*font-size:\s*calc\(30 \* var\(--u\)\)/);
});
