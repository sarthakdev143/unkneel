// tools/coverage-check.mjs (Tier 6.5): the ratchet parses Node's coverage report and
// gates on the all-files line percentage against the measured baseline floor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCoverage, coverageOk, resolveArgs, COVERAGE_BASELINE_LINE, COVERAGE_FLOOR_LINE } from '../tools/coverage-check.mjs';

const REPORT = [
  'ℹ start of coverage report',
  'ℹ file | line % | branch % | funcs % | uncovered lines',
  'ℹ  gateway.js | 32.98 | 55.56 | 26.67 | 27-33',
  'ℹ all files | 93.81 | 89.36 | 88.03 |',
  'ℹ end of coverage report',
].join('\n');

test('coverage ratchet: the all-files row parses, and the floor sits one point under the measured baseline', () => {
  assert.deepEqual(parseCoverage(REPORT), { line: 93.81, branch: 89.36, funcs: 88.03 });
  assert.equal(parseCoverage('no report here'), null);
  assert.ok(COVERAGE_FLOOR_LINE < COVERAGE_BASELINE_LINE, 'the floor sits under the baseline');
  assert.ok(COVERAGE_BASELINE_LINE - COVERAGE_FLOOR_LINE < 2, 'by about a point, not a chasm');
  assert.ok(coverageOk(93.81), 'the measured baseline passes');
  assert.ok(coverageOk(COVERAGE_FLOOR_LINE), 'exactly at the floor passes');
  assert.equal(coverageOk(COVERAGE_FLOOR_LINE - 0.01), false, 'below the floor fails');
});

test('coverage argv (Tier 5.6): --report wins over the positional path, bare is null', () => {
  assert.deepEqual(resolveArgs(['report.txt']), { report: 'report.txt' }, 'the positional path as before');
  assert.deepEqual(resolveArgs(['--report=flag.txt']), { report: 'flag.txt' }, 'the flag form');
  assert.deepEqual(resolveArgs(['pos.txt', '--report=flag.txt']), { report: 'flag.txt' }, 'the flag wins');
  assert.deepEqual(resolveArgs(['--report', 'spaced.txt']), { report: 'spaced.txt' }, 'space form reads');
  assert.deepEqual(resolveArgs([]), { report: null }, 'bare: the caller prints usage and exits 2');
});
