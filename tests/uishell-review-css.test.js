// Locks the UI-review CSS the DOM tests cannot see: the mode line is never
// display:none, your name's track is the text (the kit shrinks), and both
// right-edge scrims are real gradients (no backdrop-filter).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesAt, sheetAt } from './support/cssCascade.js';

const lobbyUrl = new URL('../client/src/ui/shell/lobby.css', import.meta.url);
const postUrl = new URL('../client/src/ui/shell/postmatch.css', import.meta.url);
const lobbyRules = rulesAt(lobbyUrl);
const postRules = rulesAt(postUrl);
// Kept pins (Tier 6.1): whole-sheet censuses on sheetAt text, because parseSheet skips @media
// blocks — the brief census must see the @media-nested .sh-lobby__brief rule, and a
// backdrop-filter absence must cover every block, media included.
const lobby = sheetAt(lobbyUrl);
const post = sheetAt(postUrl);

/** Declarations of the first rule whose selector list holds `selector` exactly (@media rules invisible). */
function declOf(rules, selector) {
  const rule = rules.find((r) => r.selectors.includes(selector));
  assert.ok(rule, `missing rule ${selector}`);
  return Object.fromEntries([...rule.decls].map(([k, v]) => [k, v.value]));
}

test('the mode explainer is shown at every height (it used to appear only from 860px)', () => {
  // Kept census (see above): this walks media-nested blocks too, which rulesAt cannot see.
  for (const m of lobby.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].includes('.sh-lobby__brief')) {
      assert.doesNotMatch(m[2], /display:\s*none/, 'a rule hides the mode explainer');
    }
  }
  assert.doesNotMatch(lobby, /min-height:\s*860px/, 'the 860px gate is gone');
});

test('your row and the host\'s size the name to the text and let the kit shrink', () => {
  const cols = declOf(lobbyRules, '.sh-roster__row--self');
  assert.match(cols['grid-template-columns'], /max-content\s+minmax\(0,\s*1fr\)/, 'the name track is the callsign; the kit track gives way');
  const name = declOf(lobbyRules, '.sh-roster__row--self .sh-roster__nametext');
  assert.equal(name['text-overflow'], 'clip');
  assert.equal(name.overflow, 'visible');
  assert.equal(declOf(lobbyRules, '.sh-roster__nametext')['text-overflow'], 'ellipsis', 'other players still truncate');
});

test('the lobby veil keeps the map a presence: dark behind the column and the teams, light between them', () => {
  // v3: the rows are hairlines on the veil, so the veil carries their legibility: dark on the left
  // (the column) and on the right (the teams), light over the middle where the map shows.
  // declOf sees the plain .sh-lobby__shade rule; the @media (narrow) 180deg shade is a different
  // layout and stays unseen here (the backdrop-filter census below still covers the whole sheet).
  const shade = declOf(lobbyRules, '.sh-lobby__shade');
  assert.match(shade.background, /linear-gradient\(90deg,\s*rgba\(7,\s*8,\s*9,\s*0\.94\)\s*0,[^;]*0\.36\)\s*50%[^;]*rgba\(7,\s*8,\s*9,\s*0\.92\)\s*100%\)/);
  assert.doesNotMatch(lobby, /backdrop-filter/);
  const row = declOf(lobbyRules, '.sh-roster__row');
  assert.equal(row.background, undefined, 'no plates under the rows');
  assert.match(row['border-bottom'], /^1px solid/, 'a hairline a row');
});

test('post-match XP breakdown lines are a vertical list, and the veil darkens the left where the Debrief stands', () => {
  const lines = declOf(postRules, '.sh-post__src');
  assert.equal(lines['justify-content'], 'space-between');
  assert.match(lines['border-bottom'], /^1px solid/);
  const veil = declOf(postRules, '.sh-post__veil');
  assert.match(veil.background, /linear-gradient\(90deg,\s*rgba\(7,\s*8,\s*9,\s*0\.92\)/);
  assert.doesNotMatch(post, /backdrop-filter/);
});
