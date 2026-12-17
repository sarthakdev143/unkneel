// Settings-schema completeness guard (CONTRACT 9.1): a literal settings.get('key') must name a key
// that exists in core/settings.js SCHEMA defaults. A read of a missing key silently returns
// undefined forever (the reducedFlashes class of bug: the consumer looks configurable, the Settings
// page has no row for it, and no default was ever stored). A source scan is the right test here
// because the property under test is exactly that every read site matches the schema; the schema
// object itself is not exported, so createSettings().defaults is the source of truth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSettings } from '../client/src/core/settings.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_SRC = path.join(ROOT, 'client', 'src');

// `settings.get('key')`, `settings?.get?.('key')`, `ctx.settings.get("key")` — literal keys only.
const LITERAL_READ = /\bsettings\s*\??\.\s*get\s*\??\.?\s*\(\s*(['"])([^'"]*)\1/g;
// Any non-literal call argument, e.g. settings.get(key). Listed separately: these cannot be checked
// against the schema from source alone, so each known site is allowlisted with the domain it reads.
const DYNAMIC_READ = /\bsettings\s*\??\.\s*get\s*\??\.?\s*\(\s*([^'")][^)]*)\)/g;

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

export function scanSettingsReads(sources) {
  const literals = [];
  const dynamic = [];
  for (const { file, source } of sources) {
    for (const match of source.matchAll(LITERAL_READ)) {
      literals.push({ file, line: lineOf(source, match.index), key: match[2] });
    }
    for (const match of source.matchAll(DYNAMIC_READ)) {
      dynamic.push({ file, line: lineOf(source, match.index), arg: match[1].trim() });
    }
  }
  return { literals, dynamic };
}

function clientSources() {
  return sourceFiles(CLIENT_SRC).map((full) => ({
    file: path.relative(ROOT, full).replaceAll('\\', '/'),
    source: fs.readFileSync(full, 'utf8'),
  }));
}

// Dead reads with no schema default. Empty since reducedFlashes landed (schema default + panel row);
// a future dead read belongs here ONLY with the fixing change named, never as permanent cover.
const ALLOWED_DEAD_READS = [];

// Dynamic reads: key comes from a closed table, listed with where that table lives.
const ALLOWED_DYNAMIC_READS = new Map([
  ['client/src/ui/hud/crosshair.js', { calls: 1, reason: 'readCrosshair iterates CROSSHAIR_FIELDS (shared/crosshair.js); all 12 are schema keys' }],
  ['client/src/ui/shell/panelSettings.js', { calls: 1, reason: 'get(key) helper called with SETTING_ROWS/HOLD_ROWS keys (settingsModel.js), all schema keys' }],
  ['client/src/ui/shell/panelControls.js', { calls: 1, reason: 'get(key) helper passed to settingsModel row/parent checks, all schema keys' }],
]);

test('extractor finds plain, optional-chained and dynamic settings reads', () => {
  const { literals, dynamic } = scanSettingsReads([{
    file: 'probe.js',
    source: [
      "ctx.settings.get('callsign');",
      "ctx.settings?.get?.('reducedFlashes');",
      "base.settings.get(\"fov\");",
      'settings.get(key);',
      "room.settings.isPublic;",
    ].join('\n'),
  }]);
  assert.deepEqual(literals.map((r) => [r.line, r.key]), [[1, 'callsign'], [2, 'reducedFlashes'], [3, 'fov']]);
  assert.deepEqual(dynamic.map((r) => [r.line, r.arg]), [[4, 'key']]);
});

test('every literal settings.get key in client/src exists in schema defaults', () => {
  const defaults = new Set(Object.keys(createSettings().defaults));
  assert.ok(defaults.has('callsign') && defaults.has('loadout'), 'schema defaults loaded');
  const allowed = new Set(ALLOWED_DEAD_READS.map((a) => `${a.file}\0${a.key}`));
  const { literals } = scanSettingsReads(clientSources());
  assert.ok(literals.length > 20, `expected settings reads in client/src, found ${literals.length}`);
  const missing = literals.filter((r) => !defaults.has(r.key) && !allowed.has(`${r.file}\0${r.key}`));
  assert.deepEqual(
    missing.map((r) => `${r.file}:${r.line} reads "${r.key}", which has no schema default`),
    [],
  );
});

test('dynamic settings.get call sites are the known allowlisted ones', () => {
  const { dynamic } = scanSettingsReads(clientSources());
  const counts = new Map();
  for (const r of dynamic) counts.set(r.file, (counts.get(r.file) || 0) + 1);
  const unknown = dynamic
    .filter((r) => !ALLOWED_DYNAMIC_READS.has(r.file))
    .map((r) => `${r.file}:${r.line} settings.get(${r.arg}) is dynamic and not allowlisted`);
  assert.deepEqual(unknown, []);
  assert.deepEqual(
    [...counts].sort((a, b) => a[0].localeCompare(b[0])),
    [...ALLOWED_DYNAMIC_READS].map(([file, v]) => [file, v.calls]).sort((a, b) => a[0].localeCompare(b[0])),
  );
});
