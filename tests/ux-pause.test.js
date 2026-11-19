// UX journey A2: the pause card on a short screen (a phone held sideways, 844 x 390 and smaller).
// RESUME and LEAVE MATCH must both be on the first screen, so below 500 px of height the card
// turns into two columns (titles and the match state on the left, the menu on the right), and a
// finger sees no "[ESC] RESUME". Checked in a browser at 844 x 390, 667 x 375 and 568 x 320; these
// pin the rules. CONTRACT 9.12.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('client/src/ui/shell/pause.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first @media block whose query starts with `query`. */
function media(text, query) {
  const at = text.indexOf(`@media ${query}`);
  assert.ok(at >= 0, `an @media ${query} block`);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed @media block');
}

const rule = (text, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = text.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `a rule for ${selector}`);
  return m[1];
};

test('the pause panel brings its own sheet', () => {
  assert.match(read('client/src/ui/shell/panelPause.js'), /import '\.\/pause\.css';/);
});

test('A2: under 500 px tall and 560 px wide, two columns: titles and state left, the whole menu right', () => {
  const m = media(css, '(max-height: 500px) and (min-width: 560px)');
  const box = rule(m, '.sh-modal .sh-dialog.sh-dialog--pause');
  assert.match(box, /display:\s*grid/);
  assert.match(box, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(box, /width:\s*min\(100%, calc\(\d+ \* var\(--u\)\)\)/, 'wider than the 400 u card: it has the width, not the height');
  assert.match(rule(m, '.sh-dialog--pause > .sh-dialog__body'), /display:\s*contents/, 'the body\'s parts become the grid\'s');
  const menu = rule(m, '.sh-dialog--pause .sh-pause__menu');
  assert.match(menu, /grid-column:\s*2/);
  assert.match(menu, /grid-row:\s*1 \/ 3/, 'the menu takes the full height of the right column');
  assert.match(rule(m, '.sh-dialog--pause .sh-pause__info'), /grid-column:\s*1/);
  assert.match(rule(m, '.sh-dialog--pause > .sh-dialog__head'), /grid-column:\s*1/);
});

test('A2: under 500 px tall the card is compact at any width', () => {
  const m = media(css, '(max-height: 500px) {');
  assert.match(rule(m, '.sh-modal.sh-modal--pause'), /padding:/, 'less room around the card');
  assert.match(rule(m, '.sh-dialog--pause .sh-pause__menu > .bl-btn--ghost,\n  .sh-dialog--pause .sh-pause__menu > .bl-btn--danger'), /height:\s*calc\(\d+ \* var\(--u\)\)/);
});

test('A2: a finger has no Esc: the key hint (and its foot) goes while touch drives', () => {
  assert.match(rule(css, ":root[data-input='touch'] .sh-dialog--pause .sh-dialog__foot"), /display:\s*none/);
});
