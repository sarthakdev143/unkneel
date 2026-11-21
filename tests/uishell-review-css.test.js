// Locks the UI-review CSS the DOM tests cannot see: the mode line is never
// display:none, your name's track is the text (the kit shrinks), and both
// right-edge scrims are real gradients (no backdrop-filter).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const lobby = await read('../client/src/ui/shell/lobby.css');
const roster = await read('../client/src/ui/shell/lobbyRoster.css');
const post = await read('../client/src/ui/shell/postmatch.css');

function block(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}');
  const m = re.exec(css);
  assert.ok(m, `missing rule ${selector}`);
  return m[1];
}

test('the mode explainer is shown at every height (it used to appear only from 860px)', () => {
  for (const m of lobby.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].includes('.sh-lobby__brief')) {
      assert.doesNotMatch(m[2], /display:\s*none/, 'a rule hides the mode explainer');
    }
  }
  assert.doesNotMatch(lobby, /min-height:\s*860px/, 'the 860px gate is gone');
});

test('your row and the host\'s size the name to the text and let the kit shrink', () => {
  const cols = block(roster, '.sh-roster__row--self,\n.sh-roster__row--host');
  assert.match(cols, /max-content\s+minmax\(0,\s*1fr\)/, 'the name track is the callsign; the kit track gives way');
  const name = block(roster, '.sh-roster__row--self .sh-roster__nametext,\n.sh-roster__row--host .sh-roster__nametext');
  assert.match(name, /text-overflow:\s*clip/);
  assert.match(name, /overflow:\s*visible/);
  assert.match(block(roster, '.sh-roster__nametext'), /text-overflow:\s*ellipsis/, 'other players still truncate');
});

test('the lobby veil keeps the map a presence: dark behind the column and the teams, light between them', () => {
  // v3: the rows are hairlines on the veil, so the veil carries their legibility: dark on the left
  // (the column) and on the right (the teams), light over the middle where the map shows.
  const shade = block(lobby, '.sh-lobby__shade');
  assert.match(shade, /linear-gradient\(90deg,\s*rgba\(7,\s*8,\s*9,\s*0\.9\)\s*0,[^;]*0\.3\)\s*47%[^;]*rgba\(7,\s*8,\s*9,\s*0\.86\)\s*100%\)/);
  assert.doesNotMatch(lobby, /backdrop-filter/);
  assert.doesNotMatch(block(roster, '.sh-roster__row'), /background:/, 'no plates under the rows');
  assert.match(block(roster, '.sh-roster__row'), /border-bottom:\s*1px solid/, 'a hairline a row');
});

test('post-match XP lines are a vertical list, and the veil darkens the corner where the rewards are', () => {
  const lines = block(post, '.sh-rw__lines');
  assert.match(lines, /flex-direction:\s*column/);
  assert.doesNotMatch(lines, /flex-wrap:\s*wrap/, 'the old inline chips wrapped');
  // v3: one veil, dark behind the column and in the bottom right corner where the unlock and
  // challenge rows read over the plate's brightest smoke.
  const veil = block(post, '.sh-post__veil');
  assert.match(veil, /radial-gradient\(ellipse 60% 75% at 100% 100%,\s*rgba\(7,\s*8,\s*9,\s*0\.78\)/);
  assert.match(veil, /linear-gradient\(90deg,\s*rgba\(7,\s*8,\s*9,\s*0\.92\)/);
  assert.doesNotMatch(post, /backdrop-filter/);
});
