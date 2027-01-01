// Tier 6.1 guard: source-pin tests (reading a client/shared/server/tools source
// path and asserting on its text) are a measured debt, not a style — the critique
// counted 77 such files and the population GREW to 85 files / 151 calls before this
// ratchet. This guard does not convert them (that is the ongoing behaviour-test
// campaign); it freezes the population: any NEW pin line fails here until it is
// converted to behaviour or added to the baseline below WITH a reason in the same
// commit. Conversions so far (v1 era): world-asset-preload's vite.config pin ->
// tools/worldAssetTags.mjs, render-warmdraw's engine source pin -> createEngine
// pre-init behaviour, shared-builder's glob-literal pin -> initMaps-loaded catalogue
// behaviour, six map-validity placeholder pins -> one census in shared-determinism,
// hud-widgets/client-economy/hud-emotes/touch-controls/core-session-kind/engine-render/
// hud-guide/environment-kits reads -> cssCascade seams (rootVarsAt/sheetAt/rulesAt/
// textAt/flatAt/bytesAt).
//
// v2 (2026-12-26): v1's "0 lines in 0 files" was a metric artifact — its regex only
// saw lines carrying BOTH readFileSync( and a literal path prefix, missing every
// helper-wrapped read (a local `const read = (p) => readFileSync(...)` then
// read('client/src/...') call sites), segment-form join(ROOT,...) reads, and whole
// prefixes (fps-server/, client/index.html, client/public/). The census below counts
// a line once when (A) a readFile/readFileSync line names a literal SRC path (quoted,
// template, or join/resolve segments), or (B) a single-line helper arrow wrapping a
// read is called with a literal SRC path. SRC = client/ shared/ server/ tools/
// fps-server/ vite.config after stripping leading ../. Exclusions: template tails
// (literal continues with ${ after the prefix — directory/asset censuses), generated
// -data JSON (measured.json, *.lock.json, kits/*.json), and cssCascade seam calls
// (the converted bucket, not pins). Known blind spots, deliberate: second-order
// helpers (a helper calling a helper), prefix-template helpers, variable-path walks.
// Measured 2026-12-26: 104 pin lines in 31 files. The ratchet only ever shrinks:
// convert a pin, decrement here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = join(ROOT, 'tests');
const SRC_PREFIXES = ['client/', 'shared/', 'server/', 'tools/', 'fps-server/', 'vite.config'];
const GENERATED_JSON = /(measured\.json|\.lock\.json|\/kits\/[^/]*\.json)/;

function isSrc(lit) {
  const s = lit.replace(/^(\.\.\/)+/, '');
  return SRC_PREFIXES.some((p) => s.startsWith(p));
}

function isExcluded(lit) {
  if (lit.includes('${') && isSrc(lit.split('${')[0])) return true; // template tail: census/walk
  return GENERATED_JSON.test(lit);
}

function helperNames(lines) {
  const names = new Set();
  const re = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:readFile|readFileSync)\b/;
  for (const l of lines) {
    const m = re.exec(l);
    if (m) names.add(m[1]);
  }
  return names;
}

function pinLines(file) {
  const text = readFileSync(join(TESTS, file), 'utf8');
  const lines = text.split(/\r?\n/);
  const helpers = helperNames(lines);
  let n = 0;
  for (const l of lines) {
    let counted = false;
    if (/\breadFile(?:Sync)?\s*\(/.test(l)) {
      const lits = [...l.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
      const segs = /(?:join|resolve)\s*\(([^)]*)\)/.exec(l);
      if (segs) {
        const parts = [...segs[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
        if (parts.length) lits.push(parts.join('/'));
      }
      for (const lit of lits) {
        if (isSrc(lit) && !isExcluded(lit)) { counted = true; break; }
      }
    }
    if (!counted) {
      for (const h of helpers) {
        const m = new RegExp('\\b' + h + '\\s*\\(\\s*[\'"`]([^\'"`]+)[\'"`]').exec(l);
        if (m && isSrc(m[1]) && !isExcluded(m[1])) { counted = true; break; }
      }
    }
    if (counted) n++;
  }
  return n;
}

/**
 * Measured under the v2 census. pin61 batch (2026-12-27): boot-splash (served fetch), server-seo
 * (source-token asserts deleted), server-static (CSP hashes over served bytes), menu-interactions
 * (DRAW_MS driven) and review-css (rulesAt decls) converted — their entries are gone (was 1/1/1/1/3,
 * -7 lines, -5 files). Baseline now equals the measured census: 93 lines / 26 files; that includes
 * correcting profile-panel 9 -> 4 (pre-existing slack: the file measured 4 while the baseline said 9).
 */
const BASELINE = Object.freeze({
  'audio-early-context.test.js': 1,
  'audio-foley.test.js': 2,
  'audio-world.test.js': 1,
  'build-size.test.js': 2,
  'characters-scan.test.js': 1,
  'core-main-boot.test.js': 2,
  'fps-server-constants.test.js': 2,
  'fps-server-drift.test.js': 26,
  'fps-server-heartbeat.test.js': 1,
  'netplay-knife-style.test.js': 1,
  'render-sky-standin.test.js': 1,
  'render-viewprobe.test.js': 2,
  'render-worldgate.test.js': 3,
  'shared-contract.test.js': 7,
  'type-system.test.js': 1,
  'uishell-first-session.test.js': 5,
  'uishell-home-dialogs.test.js': 3,
  'uishell-home-lobby.test.js': 2,
  // +1 (2026-12-27): the column merge (Tier 5.5) repointed this file's column.css read to
  // gentle.css's shared-column tail; the tail-slice helper reads gentle.css raw (once, to
  // find the banner the stripped-css readers cannot see). Same pins, moved sheets — not new
  // pin debt. (match-end-notices briefly +2 for a dead helper, removed same day: back to 6.)
  'uishell-loadout-board.test.js': 2,
  'uishell-match-end-notices.test.js': 6,
  'uishell-postmatch-debrief.test.js': 1,
  'uishell-postmatch-report.test.js': 3,
  'uishell-profile-panel.test.js': 4,
  'uishell-redesign.test.js': 6,
  'uishell-ux-journey.test.js': 5,
  'ux-pause.test.js': 3,
  // +2 (2027-01-02): the bootPage option pins (withGlArgs gating, headlessArg 'always') read
  // pageBoot.mjs's arg assembly text because the launch itself needs a browser (no behavioural
  // read exists without one); reasoned in tools-pageboot.test.js. Remove when a launch-stub seam
  // lets the tests observe args behaviourally.
  'tools-pageboot.test.js': 2,
});

test('source-pin population never grows past the measured baseline (Tier 6.1 ratchet v2)', () => {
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
