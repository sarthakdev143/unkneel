// tools/mutation.mjs (Tier 6.4): every mutation's anchor must exist exactly once in its
// sim file, so a refactor that moves the line fails here loudly instead of the harness
// silently mutating nothing. (Running the mutations themselves is the tool's job.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUTATIONS, resolveArgs, classifyRun } from '../tools/mutation.mjs';

test('mutation anchors: each finds exactly one line and changes it', () => {
  assert.ok(MUTATIONS.length >= 8, 'the core three plus bomb, revive, combat and economy are present');
  for (const m of MUTATIONS) {
    const src = readFileSync(new URL(`../${m.file}`, import.meta.url), 'utf8');
    assert.equal(src.split(m.find).length - 1, 1, `${m.name}: anchor in ${m.file}`);
    assert.notEqual(m.replace, m.find, `${m.name}: the mutation changes something`);
    assert.ok(m.tests.length > 0 && m.tests.every((t) => t.endsWith('.test.js')), `${m.name}: suites named`);
  }
});

test('mutation kill evidence (critic MEDIUM): exit 1 with a failing count kills; timeouts, spawn errors and bare non-zero exits do not', () => {
  assert.equal(classifyRun({ status: 1 }, 'ℹ fail 3').killed, true, 'failing tests are a kill');
  assert.equal(classifyRun({ status: 1 }, 'ℹ pass 5\nℹ fail 0').killed, false, 'a zero fail count is not a kill');
  assert.equal(classifyRun({ status: 1 }, 'SyntaxError: Unexpected token').killed, false, 'a suite that cannot load is not a kill');
  assert.equal(classifyRun({ status: 1 }, 'ℹ fail 1\nSyntaxError: Unexpected token').killed, false, 'node --test prints a fail count even for a syntax-broken suite (critic LOW) — still not a kill');
  assert.equal(classifyRun({ status: null, error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) }, '').killed, false, 'a timeout is not a kill');
  assert.equal(classifyRun({ status: 0 }, 'ℹ fail 0').killed, false, 'green is green');
  assert.match(classifyRun({ status: null, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }, '').detail, /runner error/, 'runner errors say so');
});

test('mutation argv (Tier 5.6): --name wins over the positional, --list is bare', () => {
  assert.deepEqual(resolveArgs(['movement']), { name: 'movement', list: false }, 'the positional name as before');
  assert.deepEqual(resolveArgs(['--name=weapons']), { name: 'weapons', list: false }, 'the flag form');
  assert.deepEqual(resolveArgs(['pos', '--name=flag']), { name: 'flag', list: false }, 'the flag wins');
  assert.deepEqual(resolveArgs(['--list']), { name: null, list: true }, '--list');
  assert.deepEqual(resolveArgs([]), { name: null, list: false }, 'bare: run them all');
});
