// The Docker image builds the client with `npx vite build` inside its build stage, from only what
// the Dockerfile copies and .dockerignore lets through. Every local module vite.config.js loads must
// be both: a config that imports a file the image never receives breaks `docker build` (no Docker
// is needed to check that).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inContainer } from '../server/index.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

/** Local modules reachable from `entry` through relative imports, as repo-relative paths. */
function localImports(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = read(entry);
  for (const m of text.matchAll(/^\s*import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    const next = relative(ROOT, resolve(ROOT, dirname(entry), m[1])).split('\\').join('/');
    localImports(next, seen);
  }
  return seen;
}

/** .dockerignore as an ordered list of [negated, pattern] (the last matching line wins). */
function ignoreRules() {
  return read('.dockerignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => (l.startsWith('!') ? [true, l.slice(1)] : [false, l]));
}

function ignored(path, rules) {
  let out = false;
  for (const [negated, pattern] of rules) {
    const glob = pattern.replace(/^\*\*\//, '');
    const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}(/.*)?$`);
    if (re.test(path) || re.test(path.split('/').pop())) out = !negated;
  }
  return out;
}

test('docker: every local module vite.config.js loads reaches the build stage before vite build', () => {
  const files = [...localImports('vite.config.js')];
  const rules = ignoreRules();
  const dockerfile = read('Dockerfile');
  const build = dockerfile.slice(0, dockerfile.indexOf('RUN npx vite build'));
  assert.ok(build.length > 0, 'the build stage runs vite build');
  const copied = [...build.matchAll(/^COPY\s+(?!--from)(\S+)\s+\S+/gm)].map((m) => m[1].replace(/^\.\//, ''));
  for (const file of files) {
    assert.equal(ignored(file, rules), false, `${file} is not excluded by .dockerignore`);
    assert.ok(copied.some((c) => file === c || file.startsWith(`${c.replace(/\/$/, '')}/`)), `${file} is copied before vite build (copied: ${copied.join(', ')})`);
  }
});

test('docker: the runtime stage has a writable DATA_DIR volume owned by node', () => {
  const dockerfile = read('Dockerfile');
  const runtime = dockerfile.slice(dockerfile.lastIndexOf('FROM '));
  assert.match(runtime, /DATA_DIR=\/app\/data\b/, 'the runtime stage sets DATA_DIR=/app/data');
  const chown = runtime.search(/RUN mkdir -p \/app\/data && chown node:node \/app\/data/);
  const user = runtime.indexOf('USER node');
  assert.ok(chown >= 0, 'the data folder is made and given to node');
  assert.ok(user > chown, 'before the image drops to USER node');
  assert.match(runtime, /^VOLUME \["\/app\/data"\]$/m, 'and is a volume');
  assert.match(runtime, /^\s*UNKNEEL_CONTAINER=1$/m, 'the image marks itself a container with the new name');
  assert.ok(ignored('data/breachline.db', ignoreRules()), 'a local data/ folder never enters the build context');
  assert.ok(ignored('data/unkneel.db', ignoreRules()), 'and neither does the renamed database');
});

test('container detection: UNKNEEL_CONTAINER, and the pre-rename BREACHLINE_CONTAINER as fallback', () => {
  assert.equal(inContainer({ UNKNEEL_CONTAINER: '1' }), true);
  assert.equal(inContainer({ BREACHLINE_CONTAINER: '1' }), true);
  if (!existsSync('/.dockerenv') && !existsSync('/run/.containerenv')) {
    assert.equal(inContainer({ UNKNEEL_CONTAINER: '0', BREACHLINE_CONTAINER: '1' }), false, 'the new name wins when it is set');
  }
});
