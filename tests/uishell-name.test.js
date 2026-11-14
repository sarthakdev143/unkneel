// The game's name comes from one constant (shared/constants.js GAME_NAME_PARTS,
// CONTRACT 6.1 / 9.12): no user-facing file spells it out, so a rename is one edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME_NAME, GAME_NAME_PARTS } from '../shared/constants.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Every .js file under dir, skipping dev/ folders (viewer and harness code is not user-facing). */
function jsFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'dev') jsFiles(path, out);
    } else if (name.endsWith('.js')) {
      out.push(path);
    }
  }
  return out;
}

/** A line that is only a comment (JS line / block comment, HTML comment). */
const isComment = (line) => /^\s*(\/\/|\/\*|\*|<!--)/.test(line);

/** Spellings of the name: the current one, its two halves as literals, and the former name. */
const SPELLINGS = [
  /BREACHLINE/, // (the lower-case storage keys are identifiers, not the name on screen)
  /UNKNEEL/,
  /['"`]BREACH['"`]/,
  /['"`]LINE['"`]/,
  /['"`]UN['"`]/,
  /['"`]KNEEL['"`]/, // (a bare KNEEL is the gait table in models/character)
];

test('name: no user-facing literal of the game name', () => {
  const files = [join(ROOT, 'client', 'index.html'), join(ROOT, 'client', 'public', 'site.webmanifest'), ...jsFiles(join(ROOT, 'client', 'src'))];
  const found = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (isComment(line)) return;
      for (const re of SPELLINGS) if (re.test(line)) found.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, [], 'the name comes from GAME_NAME / GAME_NAME_PARTS (or the server tokens)');
});

test('name: wordmark parts join to GAME_NAME', () => {
  assert.ok(Object.isFrozen(GAME_NAME_PARTS));
  assert.equal(GAME_NAME_PARTS.length, 2, 'two halves: the plain one and the accent one');
  assert.equal(GAME_NAME_PARTS.join(''), GAME_NAME);
  assert.deepEqual([...GAME_NAME_PARTS], ['UN', 'KNEEL']);
});
