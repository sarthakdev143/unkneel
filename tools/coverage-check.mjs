#!/usr/bin/env node
// The coverage ratchet (Tier 6.5): fail when the suite's line coverage falls below the
// measured baseline. Reads a saved --experimental-test-coverage report (CI redirects
// the coverage run there; the suite's own exit code under instrumentation is ignored —
// timing suites flake under coverage overhead, and the plain test job already gates).

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlags, flag as flagAfter } from './lib/argv.mjs';

/** Measured 2026-12-16 on the full suite (93.81% lines, with three timing suites flaking under instrumentation). */
export const COVERAGE_BASELINE_LINE = 93.81;
/** The ratchet floor: baseline minus 1.0 — real regressions trip it, measurement noise does not. */
export const COVERAGE_FLOOR_LINE = 92.8;

/**
 * The `all files` row of a Node coverage report: { line, branch, funcs } percentages.
 * @param {string} text @returns {{line: number, branch: number, funcs: number}|null}
 */
export function parseCoverage(text) {
  const m = text.match(/all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/);
  if (!m) return null;
  return { line: Number(m[1]), branch: Number(m[2]), funcs: Number(m[3]) };
}

/** @param {number} linePct @returns {boolean} */
export function coverageOk(linePct) {
  return linePct >= COVERAGE_FLOOR_LINE;
}

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional report path survives).
 * @param {string[]} argv @returns {{report: string | null}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const flagged = (typeof flags.report === 'string' && flags.report) || flagAfter(argv, 'report', null) || null;
  const pos = argv.filter((a) => !a.startsWith('--'));
  return { report: flagged || pos[0] || null };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { report: file } = resolveArgs(process.argv.slice(2));
  if (!file) {
    console.error('usage: node tools/coverage-check.mjs --report=<coverage-report.txt> (or positional <coverage-report.txt>)');
    process.exit(2);
  }
  const buf = readFileSync(file);
  let parsed = parseCoverage(buf.toString('utf8'));
  if (!parsed) parsed = parseCoverage(buf.toString('utf16le')); // a PowerShell-redirected report
  if (!parsed) {
    console.error('coverage: no all-files row in the report — the run produced no coverage');
    process.exit(1);
  }
  console.log(`coverage: lines ${parsed.line}% (floor ${COVERAGE_FLOOR_LINE}%, baseline ${COVERAGE_BASELINE_LINE}%), branches ${parsed.branch}%, funcs ${parsed.funcs}%`);
  process.exit(coverageOk(parsed.line) ? 0 : 1);
}
