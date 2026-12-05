// The engine's environment captures share one PMREMGenerator per renderer (render/pmrem.js, coldstart): a
// generator made and disposed per capture released its GGX and integration programs, so every setLighting
// linked them again, twice (the lighting sky and the first-person studio), on the main thread.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { pmremFor, releasePmrem } from '../client/src/render/pmrem.js';

const source = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('pmremFor: one generator per renderer, kept until released; released with dispose it is disposed, without (a lost context) only dropped', () => {
  const a = {};
  const b = {};
  const first = pmremFor(a);
  assert.ok(first instanceof THREE.PMREMGenerator);
  assert.equal(pmremFor(a), first, 'the same generator for the same renderer');
  assert.notEqual(pmremFor(b), first, 'another renderer has its own');
  let disposed = 0;
  first.dispose = () => disposed++;
  releasePmrem(a);
  assert.equal(disposed, 0, 'a lost context: dropped, not disposed');
  const second = pmremFor(a);
  assert.notEqual(second, first, 'the next capture makes a new one');
  second.dispose = () => disposed++;
  releasePmrem(a, true);
  assert.equal(disposed, 1);
  releasePmrem(a, true);
  assert.equal(disposed, 1, 'releasing nothing is a no-op');
});

test('the sky and the first-person studio capture through the shared generator and never dispose it after a capture; the sky releases it on forget and dispose', () => {
  for (const file of ['../client/src/render/sky.js', '../client/src/render/viewProbe.js']) {
    const text = source(file);
    assert.doesNotMatch(text, /new THREE\.PMREMGenerator\(/, `${file}: no generator per capture`);
    assert.doesNotMatch(text, /pmrem\.dispose\(\)/, `${file}: no dispose after a capture`);
    assert.match(text, /pmremFor\(renderer\)\.fromScene\(/, `${file}: captures through pmremFor`);
  }
  const sky = source('../client/src/render/sky.js');
  assert.match(sky, /forget\(\) \{[^}]*releasePmrem\(renderer\);/, 'a lost context drops it');
  assert.match(sky, /dispose\(\) \{[^}]*releasePmrem\(renderer, true\);/, 'the sky\'s dispose frees it');
});
