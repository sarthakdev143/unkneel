// tools/mutation.mjs (Tier 6.4): every mutation's anchor must exist exactly once in its
// sim file, so a refactor that moves the line fails here loudly instead of the harness
// silently mutating nothing. (Running the mutations themselves is the tool's job.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUTATIONS, resolveArgs } from '../tools/mutation.mjs';

test('mutation anchors: each finds exactly one line and changes it', () => {
  assert.ok(MUTATIONS.length >= 3, 'the core three (movement, weapons, hitboxes) are present');
  for (const m of MUTATIONS) {
    const src = readFileSync(new URL(`../${m.file}`, import.meta.url), 'utf8');
    assert.equal(src.split(m.find).length - 1, 1, `${m.name}: anchor in ${m.file}`);
    assert.notEqual(m.replace, m.find, `${m.name}: the mutation changes something`);
    assert.ok(m.tests.length > 0 && m.tests.every((t) => t.endsWith('.test.js')), `${m.name}: suites named`);
  }
});

test('mutation argv (Tier 5.6): --name wins over the positional, --list is bare', () => {
  assert.deepEqual(resolveArgs(['movement']), { name: 'movement', list: false }, 'the positional name as before');
  assert.deepEqual(resolveArgs(['--name=weapons']), { name: 'weapons', list: false }, 'the flag form');
  assert.deepEqual(resolveArgs(['pos', '--name=flag']), { name: 'flag', list: false }, 'the flag wins');
  assert.deepEqual(resolveArgs(['--list']), { name: null, list: true }, '--list');
  assert.deepEqual(resolveArgs([]), { name: null, list: false }, 'bare: run them all');
});
