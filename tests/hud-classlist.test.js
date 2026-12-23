// The shared classList double (client/src/ui/hud/dev/classList.js, Tier 5.4) must match the real
// DOMTokenList on token validity: an empty or whitespace-bearing token is a SyntaxError in a
// browser, so a widget that adds one must fail here too, not pass the test and throw on the page.
// DS265 §5 audit: both fake DOMs (hud/dev/fakeDom.js, tests/support/v3dom.js) delegate here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClassList } from '../client/src/ui/hud/dev/classList.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';

const syntaxError = (fn, label) =>
  assert.throws(fn, (e) => e.name === 'SyntaxError', label);

test('empty and whitespace tokens throw SyntaxError, like DOMTokenList', () => {
  const set = new Set();
  const list = makeClassList(set);
  syntaxError(() => list.add(''), 'add("")');
  syntaxError(() => list.add('a b'), 'add("a b")');
  syntaxError(() => list.add(' '), 'add(" ")');
  syntaxError(() => list.toggle(''), 'toggle("")');
  syntaxError(() => list.toggle('a b'), 'toggle("a b")');
  syntaxError(() => list.remove(''), 'remove("")');
  syntaxError(() => list.contains(''), 'contains("")');
  syntaxError(() => list.contains('a b'), 'contains("a b")');
  assert.deepEqual([...set], [], 'no invalid token entered the set');
});

test('a multi-token add is atomic: one bad token rejects the whole call', () => {
  const set = new Set();
  const list = makeClassList(set);
  syntaxError(() => list.add('ok', ''), 'add("ok", "")');
  assert.equal(list.contains('ok'), false, 'the valid token was not added either');
});

test('valid tokens behave as before: add/remove/toggle/contains, idempotent', () => {
  const set = new Set();
  const seen = [];
  const list = makeClassList(set, (name, on) => seen.push([name, on]));
  list.add('is-on', 'is-on');
  assert.equal(list.contains('is-on'), true);
  assert.equal(list.toggle('is-on'), false);
  assert.equal(list.toggle('is-on'), true);
  assert.equal(list.toggle('is-on', true), true, 'forced toggle on an on class stays on');
  list.remove('is-on', 'never-there');
  assert.equal(list.contains('is-on'), false);
  assert.deepEqual(seen, [['is-on', true], ['is-on', false], ['is-on', true], ['is-on', false]],
    'changed fires once per real change, never for a rejected or no-op call');
});

test('the counting fake DOM inherits it: a bad token throws and counts no write', () => {
  const dom = createFakeDom();
  const el = dom.document.createElement('div');
  syntaxError(() => el.classList.add('a b'), 'fakeDom add("a b")');
  assert.equal(dom.writes.cls, 0, 'no class write counted for the rejected token');
  assert.equal(el.className, '');
});
