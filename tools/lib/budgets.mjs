// CONTRACT 9.4's draw budgets as data, shared by the bench that measures them
// (tools/bench-gpu.mjs) and its test. The `high` numbers are the contract's:
// main colour pass ≤ 250 draw calls at rest (median) and ≤ 261 on the per-view
// maximum — the +11 is §9.9's reload carve-out (characters 50 at rest, +1 per
// reloading soldier, at most 11 remotes), which a bench frame can land on;
// ≤ 700k triangles; sun shadow pass ≤ 150 / ≤ 350k. drawCallsMax is the median
// over repeats of each run's per-view maximum: exact at the CI leg's repeat=1,
// a median-of-maxima above that.
//
// `low` and `medium` carry the SAME ceilings — derived, not measured (no lane
// can run the bench's Chrome/WebGL; the first CI budgets-low/medium legs are
// the measurement). The reuse is sound only because the authored preset
// construction bounds every gated metric at ≤ high:
// - decal/particle pools scale down: decalMax 64/128 < 256, particleScale
//   0.4/0.7 < 1.0 (render/quality.js; fx applies both as pool limits).
// - soldiers: full-detail range/count LOD_NEAR 9/16 < 24 m and LOD_MAX 2/4 < 6
//   (entities/index.js), so a soldier never draws more at low/medium.
// - kit packs: kitLodFor (world/index.js) puts low on LOD 1 (lighter meshes),
//   medium and high both on LOD 0 — kit triangles ≤ high either way.
// - shadow pass: castShadow is set by geometry/prop rules, never by preset;
//   shadowMapSize/shadowEvery change texel size and refresh cadence only, so
//   one shadow pass draws the same casters at every preset (the bench takes
//   the max over a heading's frames, catching a refresh frame at low).
// Post/AO/bloom passes differ by preset but are excluded from these counters
// by the engine's probe subtraction (render/index.js getStats), as CONTRACT
// 9.4 states, so they cannot break the bound either.
//
// Frame-time fields (fps, GPU ms per pass, renderMs) are deliberately absent
// for every preset: quality.js authors no per-preset ms ceiling, and on CI's
// SwiftShader a frame time measures the runner, not a player (ci.yml browser
// header: timing lines are reported only). The bench still prints them.

const HIGH_BUDGETS = Object.freeze({
  drawCalls: 250,
  // 250 at rest + §9.9's +1 per reloading soldier (≤11 remotes) = 261 transient ceiling.
  drawCallsMax: 261,
  triangles: 700000,
  shadowCalls: 150,
  shadowTriangles: 350000,
  // CONTRACT 9.8: the first-person rig (viewmodel) at rest draws ≤ 12 calls. Measured per
  // run as the max of ctx.viewmodel._dev.stats().calls (the rig's own counter, the same one
  // tests/viewmodel-rig.test.js asserts ≤12) — rig-exact, fx flash batch excluded. Same at
  // low/medium by the construction bounds above (preset changes pools/LOD, not the rig).
  viewCalls: 12,
});

/** CONTRACT 9.4's preset-`high` ceilings (the original, back-compatible name). */
export const DRAW_BUDGETS = HIGH_BUDGETS;

/** Presets bench-gpu asserts budgets for (ci.yml's budgets legs run exactly these). */
export const BUDGETED_PRESETS = Object.freeze(['low', 'medium', 'high']);

/** Per-preset draw ceilings: the high numbers, bound above for low/medium by construction (see header). */
export const PRESET_DRAW_BUDGETS = Object.freeze({
  low: Object.freeze({ ...HIGH_BUDGETS }),
  medium: Object.freeze({ ...HIGH_BUDGETS }),
  high: HIGH_BUDGETS,
});

/**
 * Every budget breach in a bench-gpu summary table (`map|exp` -> stats), as strings.
 * A field with no finite measurement counts as a breach: unmeasured is not passed.
 * @param {Record<string, Record<string, number>>} table
 * @param {string} [preset] budgeted preset whose ceilings apply (default `high`)
 * @returns {string[]}
 */
/**
 * The bench's full gate for one requested preset (Tier 6.1 conversion of the old source pin):
 * a budgeted preset asserts its ceilings on the measured table AND trusts the measured
 * preset, not the requested string — a page-side fallback to another preset would otherwise
 * pass vacuously. Unbudgeted presets assert nothing (ultra authors above high, auto settles).
 * @param {Record<string, Record<string, number>} & Record<string, {preset?: string}>} table bench summary table (`map|exp` -> stats incl. measured preset)
 * @param {string} preset the requested quality
 * @returns {string[]} every breach line (empty when the preset asserts nothing or all passes)
 */
export function presetBreaches(table, preset) {
  if (!BUDGETED_PRESETS.includes(preset)) return [];
  const out = budgetBreaches(table, preset);
  for (const [key, s] of Object.entries(table)) {
    if (s.preset !== preset) out.push(`${key}: preset ${s.preset} is not ${preset}`);
  }
  return out;
}

export function budgetBreaches(table, preset = 'high') {
  const limits = PRESET_DRAW_BUDGETS[preset];
  if (!limits) throw new RangeError(`no draw budgets for preset ${String(preset)} (budgeted: ${BUDGETED_PRESETS.join(', ')})`);
  const out = [];
  for (const [key, s] of Object.entries(table)) {
    for (const [field, limit] of Object.entries(limits)) {
      const v = s[field];
      if (!Number.isFinite(v)) out.push(`${key}: ${field} unmeasured`);
      else if (v > limit) out.push(`${key}: ${field} ${Math.round(v)} > ${limit}`);
    }
  }
  return out;
}
