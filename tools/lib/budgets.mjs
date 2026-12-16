// CONTRACT 9.4's draw budgets (preset `high`) as data, shared by the bench that measures
// them (tools/bench-gpu.mjs) and its test. The numbers are the contract's:
// main colour pass ≤ 250 draw calls (median and per-view maximum) / ≤ 700k triangles;
// sun shadow pass ≤ 150 / ≤ 350k. drawCallsMax is the median over repeats of each run's
// per-view maximum: exact at the CI leg's repeat=1, a median-of-maxima above that.

/** @type {Readonly<Record<string, number>>} */
export const DRAW_BUDGETS = Object.freeze({
  drawCalls: 250,
  drawCallsMax: 250,
  triangles: 700000,
  shadowCalls: 150,
  shadowTriangles: 350000,
});

/**
 * Every budget breach in a bench-gpu summary table (`map|exp` -> stats), as strings.
 * A field with no finite measurement counts as a breach: unmeasured is not passed.
 * @param {Record<string, Record<string, number>>} table
 * @returns {string[]}
 */
export function budgetBreaches(table) {
  const out = [];
  for (const [key, s] of Object.entries(table)) {
    for (const [field, limit] of Object.entries(DRAW_BUDGETS)) {
      const v = s[field];
      if (!Number.isFinite(v)) out.push(`${key}: ${field} unmeasured`);
      else if (v > limit) out.push(`${key}: ${field} ${Math.round(v)} > ${limit}`);
    }
  }
  return out;
}
