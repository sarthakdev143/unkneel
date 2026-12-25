// Tier 6.1 guard: source-pin tests (readFileSync of a client/shared/server/tools source
// path, asserting on its text) are a measured debt, not a style — the critique counted 77
// such files and the population GREW to 85 files / 151 calls before this ratchet. This
// guard does not convert them (that is the ongoing behaviour-test campaign); it freezes the
// population: any NEW pin line fails here until it is converted to behaviour or added to
// the baseline below WITH a reason in the same commit. Baseline measured 2026-12-25 at
// HEAD ff52adb4 (before 3e844253): 56 pin lines in 32 files (19 JS-source, 23 CSS, 2 asset,
// 12 other-regex; the census regex keys on the call line naming the path, so helper-wrapped
// reads like uishell-report-board's cssText() count once). Conversions so far: world-asset-
// preload's vite.config pin -> tools/worldAssetTags.mjs (1 line), render-warmdraw's engine
// source pin -> createEngine pre-init behaviour (2 lines), shared-builder's glob-literal pin
// -> initMaps-loaded catalogue behaviour (1 line), six map-validity placeholder pins ->
// one census in shared-determinism (6 lines), hud-widgets' two tokens.css reads ->
// cssCascade.rootVarsAt seam (2 lines), client-economy/hud-emotes/touch-controls sheet
// reads -> cssCascade.sheetAt/rulesAt (6 lines), hud-widgets' remaining sheet/JS reads ->
// sheetAt/rulesAt/textAt (11 lines; the file now names no source path), thirteen uishell-*
// suites' sheet/JS reads -> sheetAt/rulesAt/textAt/flatAt (17 lines; uishell-model keeps its
// public-asset byte reads, which name no source path), core-session-kind/engine-render/
// hud-guide reads -> textAt/rulesAt (6 lines), environment-kits/materials-photo licence and
// binary reads -> textAt/bytesAt (3 lines). The ratchet only ever shrinks: delete a pin,
// decrement here. Baseline now 0 lines in 0 files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = join(ROOT, 'tests');
const SRC_PREFIXES = ['client/src', 'shared/', 'server/', 'tools/', 'vite.config'];

/** Measured 2026-12-25: pin LINES per file (readFileSync call lines naming a source path). */
const BASELINE = Object.freeze({});

function pinLines(file) {
  const text = readFileSync(join(TESTS, file), 'utf8');
  return text.split(/\r?\n/).filter((l) => /readFileSync\(/.test(l) && SRC_PREFIXES.some((p) => l.includes(p))).length;
}

test('source-pin population never grows past the measured baseline (Tier 6.1 ratchet)', () => {
  const files = readdirSync(TESTS).filter((f) => f.endsWith('.test.js') && f !== 'tools-source-pin-ratchet.test.js');
  const offenders = [];
  for (const f of files) {
    const n = pinLines(f);
    const allowed = BASELINE[f] || 0;
    if (n > allowed) offenders.push(`${f}: ${n} pin lines > baseline ${allowed} — convert to behaviour, or raise BASELINE here with a reason in the same commit`);
  }
  assert.deepEqual(offenders, []);
  // A file deleted from the tree must leave the baseline too (the ratchet only shrinks).
  for (const f of Object.keys(BASELINE)) {
    assert.ok(files.includes(f), `${f} is in BASELINE but no longer exists — remove it`);
  }
});
