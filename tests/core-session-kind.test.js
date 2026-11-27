// ctx.session (CONTRACT 7.2, training-inline): what kind of session the page runs now, the one source of
// truth for "is this Training". A `?offline=1…` deep link starts offline with the URL's options; Home's
// TRAINING makes a running page offline with TRAINING's; nothing reads the URL's offline flag or its
// options for that anywhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSessionKind, TRAINING } from '../client/src/core/sessionKind.js';
import { parseParams } from '../client/src/core/params.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('session kind: online by default; a deep link starts offline with its own options; begin and end change it at run time', () => {
  const online = createSessionKind(parseParams(''));
  assert.equal(online.kind, 'online');
  assert.equal(online.offline, false);
  assert.equal(online.options, null);
  online.begin(TRAINING);
  assert.equal(online.kind, 'offline');
  assert.equal(online.offline, true);
  assert.deepEqual(online.options, TRAINING);
  online.end();
  assert.deepEqual([online.kind, online.offline, online.options], ['online', false, null]);
  // Again: any number of times in one page.
  online.begin(TRAINING);
  assert.equal(online.offline, true);
  online.end();
  assert.equal(online.offline, false);

  const deep = createSessionKind(parseParams('?offline=1&map=drydock&dummies=4&moving=1'));
  assert.equal(deep.kind, 'offline');
  assert.deepEqual(deep.options, { map: 'drydock', dummies: 4, moving: true, hostile: false, knife: false });
  deep.end();
  assert.equal(deep.offline, false, 'a deep link\'s session ends like any other');
  assert.equal(createSessionKind(null).offline, false);
});

test('TRAINING is the range Home\'s tile reloaded into before (training-inline): the test range, five moving hostile targets and the knife targets', () => {
  const before = createSessionKind(parseParams('?offline=1&map=testrange&dummies=5&moving=1&hostile=1&knife=1'));
  assert.deepEqual(before.options, TRAINING);
  assert.deepEqual(TRAINING, { map: 'testrange', dummies: 5, moving: true, hostile: true, knife: true });
  assert.ok(Object.isFrozen(TRAINING));
  const s = createSessionKind(parseParams(''));
  s.begin(TRAINING);
  assert.ok(Object.isFrozen(s.options), 'nobody changes the running session\'s options');
});

/** Every client source file (not the dev tools and previews, which build their own ctx). */
function clientSources(dir = join(ROOT, 'client/src'), out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'dev') clientSources(p, out);
    } else if (/\.js$/.test(name) && !/preview\.js$/.test(name)) out.push(p);
  }
  return out;
}

test('one source of truth: no client module reads the URL\'s offline flag or Training\'s options; Home\'s tile reloads nothing', () => {
  const offenders = [];
  // `params.offline`, `params?.offline`, and the offline match's options off params.
  const read = /\bparams\s*\??\.\s*(offline|dummies|moving|hostile|knife)\b/;
  for (const file of clientSources()) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    if (rel === 'client/src/core/sessionKind.js' || rel === 'client/src/core/params.js') continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (read.test(code)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'read ctx.session instead');
  const menu = readFileSync(join(ROOT, 'client/src/ui/shell/screenMenu.js'), 'utf8');
  assert.doesNotMatch(menu, /location\.assign|offline=1/, 'TRAINING is an intent (UI_TRAINING), never a page load');
  const model = readFileSync(join(ROOT, 'client/src/ui/shell/model.js'), 'utf8');
  assert.doesNotMatch(model, /practiceUrl|offline=1/, 'no debug address for the range any more');
  const app = readFileSync(join(ROOT, 'client/src/app.js'), 'utf8');
  assert.doesNotMatch(app, /location\.assign/, 'leaving Training loads no page');
});
