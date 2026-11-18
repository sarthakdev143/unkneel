// The JS and CSS the first screen can reach from dist/index.html (the entry, its
// modulepreloads, and every chunk those files name). Gzip of that set must stay
// within 10% of the size measured after the load-speed work. Run `npx vite build`
// first: this test does not build (a Vite build inside the parallel suite blows
// the CPU budgets of other tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = resolve(fileURLToPath(new URL('../dist/', import.meta.url)));

/**
 * Gzip size (level 9) of the JS and CSS reachable from the built index.html,
 * measured after the load-speed pass (2026-11-18). The test fails above this plus 10%.
 */
const INITIAL_JS_CSS_GZIP = 783007;

const ASSET = /["']([^"']+\.(?:js|css))(?:\?[^"']*)?["']/g;

/**
 * Dist paths a quoted reference might mean. Vite's dep map stores `assets/x.js`
 * from the dist root, while static imports are relative to the chunk (`./x.js`).
 * @returns {string[]}
 */
function candidateRefs(fromFile, ref) {
  const clean = ref.split('?')[0].split('#')[0];
  if (!clean || /^(?:[a-z]+:|\/\/)/i.test(clean)) return [];
  const raw = clean.startsWith('/')
    ? [join(DIST, clean.slice(1))]
    : [resolve(dirname(fromFile), clean), join(DIST, clean)];
  const out = [];
  for (const abs of raw) {
    const rel = relative(DIST, abs);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue;
    out.push(abs);
  }
  return out;
}

/** JS and CSS files linked, directly or through another reached file, from index.html. */
async function initialAssets() {
  const index = join(DIST, 'index.html');
  try {
    await stat(index);
  } catch {
    assert.fail('run npx vite build');
  }
  const seen = new Set();
  const queue = [index];
  /** @type {string[]} */
  const files = [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (file.endsWith('.js') || file.endsWith('.css')) files.push(file);
    for (const match of text.matchAll(ASSET)) {
      for (const abs of candidateRefs(file, match[1])) {
        if (seen.has(abs)) continue;
        if (!abs.endsWith('.js') && !abs.endsWith('.css') && !abs.endsWith('.html')) continue;
        try {
          if (!(await stat(abs)).isFile()) continue;
        } catch {
          continue;
        }
        queue.push(abs);
        break;
      }
    }
  }
  return files;
}

test('initial JS and CSS stay within 10% of the measured gzip size', async () => {
  const files = await initialAssets();
  assert.ok(files.length > 0, 'index.html linked no JS or CSS');
  let actual = 0;
  for (const file of files) actual += gzipSync(await readFile(file), { level: 9 }).length;
  const limit = Math.ceil(INITIAL_JS_CSS_GZIP * 1.1);
  assert.ok(actual <= limit, `initial JS+CSS gzip is ${actual} bytes; budget is ${limit} (${INITIAL_JS_CSS_GZIP} + 10%)`);
});
