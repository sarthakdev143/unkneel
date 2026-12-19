// ctx.session (CONTRACT 7.2, training-inline): what kind of session the page runs now, the one source of
// truth for "is this Training". A `?offline=1…` deep link starts offline with the URL's options; Home's
// TRAINING makes a running page offline with TRAINING's; nothing reads the URL's offline flag or its
// options for that anywhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSessionKind } from '../client/src/core/sessionKind.js';
import { TRAINING } from '../client/src/game/offline.js';
import { parseParams } from '../client/src/core/params.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The offline match's options a session carries (a deep link's are its URL's). */
const pick = (o) => ({ map: o.map, dummies: o.dummies, moving: o.moving, hostile: o.hostile, knife: o.knife });

test('session kind: online by default; a deep link starts offline with its own options; begin and end change it at run time', () => {
  const online = createSessionKind(parseParams(''));
  assert.equal(online.kind, 'online');
  assert.equal(online.offline, false);
  assert.equal(online.options, null);
  // Home's TRAINING (the app): Training's own options, resolved by the authority's chunk (TRAINING, offline.js).
  online.begin({ training: true });
  assert.equal(online.kind, 'offline');
  assert.equal(online.offline, true);
  assert.deepEqual(online.options, { training: true });
  online.end();
  assert.deepEqual([online.kind, online.offline, online.options], ['online', false, null]);
  // Again: any number of times in one page.
  online.begin({ training: true });
  assert.equal(online.offline, true);
  online.end();
  assert.equal(online.offline, false);

  const deep = createSessionKind(parseParams('?offline=1&map=drydock&dummies=4&moving=1'));
  assert.equal(deep.kind, 'offline');
  assert.deepEqual(pick(deep.options), { map: 'drydock', dummies: 4, moving: true, hostile: false, knife: false });
  deep.end();
  assert.equal(deep.offline, false, 'a deep link\'s session ends like any other');
  assert.equal(createSessionKind(null).offline, false);
});

test('TRAINING (offline.js, out of the first load) is the range Home\'s tile reloaded into before: the test range, five moving hostile targets and the knife targets', () => {
  const before = createSessionKind(parseParams('?offline=1&map=testrange&dummies=5&moving=1&hostile=1&knife=1'));
  assert.deepEqual(pick(before.options), TRAINING);
  assert.deepEqual(TRAINING, { map: 'testrange', dummies: 5, moving: true, hostile: true, knife: true });
  assert.ok(Object.isFrozen(TRAINING));
  const s = createSessionKind(parseParams(''));
  s.begin({ training: true });
  assert.ok(Object.isFrozen(s.options), 'nobody changes the running session\'s options');
  // Kept as a source pin: the first-load import graph cannot be driven from a module test (the session's
  // Training intent above carries no range options; core-app.test.js drives UI_TRAINING to a live range,
  // and tests/build-size.test.js pins the offline chunk out of the first load).
  const app = readFileSync(join(ROOT, 'client/src/app.js'), 'utf8') + readFileSync(join(ROOT, 'client/src/core/sessionKind.js'), 'utf8');
  assert.doesNotMatch(app, /testrange|dummies: 5/, 'TRAINING lives in game/offline.js');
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
  // Kept as a pin (the census below): proving a negative across every client module is a
  // source scan by construction; the session's own behaviour is driven in the tests above.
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
  // Kept as source pins: a removed debug URL / page load leaves no behaviour to drive from a module test.
  // The behaviour is driven where the harnesses live: screenMenu's Training tile emits UI_TRAINING and
  // never assigns a URL (tests/uishell-home-lobby-v3.test.js), and the app opens Training in the page
  // with no page load and no address (tests/core-app.test.js).
  const menu = readFileSync(join(ROOT, 'client/src/ui/shell/screenMenu.js'), 'utf8');
  assert.doesNotMatch(menu, /location\.assign|offline=1/, 'TRAINING is an intent (UI_TRAINING), never a page load');
  const model = readFileSync(join(ROOT, 'client/src/ui/shell/model.js'), 'utf8');
  assert.doesNotMatch(model, /practiceUrl|offline=1/, 'no debug address for the range any more');
  const app = readFileSync(join(ROOT, 'client/src/app.js'), 'utf8');
  assert.doesNotMatch(app, /location\.assign/, 'leaving Training loads no page');
});
