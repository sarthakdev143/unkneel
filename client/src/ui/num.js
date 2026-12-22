// The one player-facing integer format (CRITIQUE 19.14): thousands separated, nothing else changed.
// Shared by the shell and the HUD (like ui/modeGoal.js) so XP, Scrap, scores and boss health read
// the same everywhere. The name is the shell's; it is the formatter, not XP's alone.

/**
 * `1200` -> `'1,200'`. Negative and non-numeric read as `0`.
 * @param {number} n
 * @returns {string}
 */
export function formatXp(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
