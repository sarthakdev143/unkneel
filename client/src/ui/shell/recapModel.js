// The Debrief recap (CONTRACT 9.12, 2026-11-22): what the right side of the post-match screen plays
// for about 9 s before it turns into the scoreboard in the same place: your kills counting up, then
// your assists, headshots, longest streak and accuracy one by one, then at most two honours. Only what
// the server records in your result row (ResultRow: accuracy from its own count of shots and hits;
// damage dealt is not recorded, so it is never shown). Pure: no DOM, tests/uishell-postmatch-recap.

import { matchHonours } from './model.js';

/** The recap's clock, in ms from the moment the result is on the screen. */
export const RECAP = Object.freeze({
  /** The first stat (the plate fades in before it, with the column's entrance). */
  FIRST_MS: 750,
  /** Between two stats. */
  STEP_MS: 700,
  /** The kills count up from 0 over this. */
  COUNT_MS: 1100,
  /** From the last stat to the first honour, and between honours. */
  MEDAL_GAP_MS: 900,
  /** The recap steps aside this long before the scoreboard comes. */
  OUT_MS: 400,
  /** The scoreboard is up. */
  END_MS: 9000,
  /** Inputs this soon after the recap starts do not skip it: a trigger finger from the match. */
  GUARD_MS: 600,
});

/** An honour asks for more than a token: never "Longest streak 1" or "Headshot ×1". */
const HONOUR_MIN = Object.freeze({ bestStreak: 3, headshots: 3, assists: 3 });

/**
 * Your stats, in the order they come: kills (counted up), assists, headshots, longest streak, and
 * accuracy only when the server counted shots (hits / shots, rounded). In a Rise match the rises and
 * the finishes come right after the kills (ResultRow.rises / finishes). null without a row of yours.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {Array<{key: string, label: string, value: number, text: string}>|null}
 */
export function recapStats(result, me) {
  const row = result && Array.isArray(result.rows) ? result.rows.find((r) => r.id === me) : null;
  if (!row) return null;
  const n = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const stat = (key, label, value) => ({ key, label, value, text: String(value) });
  const out = [stat('kills', 'Kills', n(row.kills))];
  if (result.mode === 'rise') out.push(stat('rises', 'Rises', n(row.rises)), stat('finishes', 'Finishes', n(row.finishes)));
  out.push(
    stat('assists', 'Assists', n(row.assists)),
    stat('headshots', 'Headshots', n(row.headshots)),
    stat('bestStreak', 'Longest streak', n(row.bestStreak)),
  );
  if (Number.isFinite(row.shots) && row.shots > 0 && Number.isFinite(row.hits) && row.hits >= 0) {
    const pct = Math.round((Math.min(row.hits, row.shots) / row.shots) * 100);
    out.push({ key: 'accuracy', label: 'Accuracy', value: pct, text: `${pct}%` });
  }
  return out;
}

/**
 * At most two honours, from the result alone: MVP; then the columns you led (model.js matchHonours,
 * ties to the higher-placed row): the match's longest streak, the most headshots, the most kills (when
 * not already the MVP), the most assists; each streak, headshot and assist honour at least 3.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {Array<{key: string, label: string}>}
 */
export function recapMedals(result, me) {
  if (!result || !Array.isArray(result.rows) || !result.rows.some((r) => r.id === me)) return [];
  const out = [];
  const mvp = !!me && result.mvpId === me;
  if (mvp) out.push({ key: 'mvp', label: 'MVP' });
  const led = new Map(matchHonours(result.rows).filter((h) => h.id === me).map((h) => [h.key, h.value]));
  const lead = (key) => (led.has(key) && led.get(key) >= (HONOUR_MIN[key] || 1) ? led.get(key) : 0);
  if (lead('bestStreak')) out.push({ key: 'bestStreak', label: `Longest streak ${lead('bestStreak')}` });
  if (lead('headshots')) out.push({ key: 'headshots', label: `Headshot ×${lead('headshots')}` });
  if (lead('kills') && !mvp) out.push({ key: 'kills', label: 'Most kills' });
  if (lead('assists')) out.push({ key: 'assists', label: 'Most assists' });
  return out.slice(0, 2);
}

/**
 * When each stat and honour comes, when the recap steps aside and when the scoreboard is up.
 * @param {number} stats @param {number} medals
 */
export function recapPlan(stats, medals) {
  /** @type {Array<{kind: 'stat'|'medal', at: number}>} */
  const beats = [];
  let at = RECAP.FIRST_MS;
  for (let i = 0; i < stats; i++, at += RECAP.STEP_MS) beats.push({ kind: 'stat', at });
  at += RECAP.MEDAL_GAP_MS - RECAP.STEP_MS;
  for (let i = 0; i < medals; i++, at += RECAP.MEDAL_GAP_MS) beats.push({ kind: 'medal', at });
  return { beats, outAt: RECAP.END_MS - RECAP.OUT_MS, endAt: RECAP.END_MS };
}

const easeOutCubic = (x) => 1 - (1 - x) ** 3;

/**
 * Where the recap is at t ms: how many beats are up, how far the kills have counted (0..1), and its
 * phase ('play', 'out' while it steps aside, 'done' when the scoreboard is up).
 * @param {ReturnType<typeof recapPlan>} plan @param {number} t
 */
export function recapSample(plan, t) {
  let shown = 0;
  while (shown < plan.beats.length && plan.beats[shown].at <= t) shown++;
  const first = plan.beats.length > 0 ? plan.beats[0].at : 0;
  const p = Math.min(1, Math.max(0, (t - first) / RECAP.COUNT_MS));
  return { shown, count: p >= 1 ? 1 : easeOutCubic(p), phase: t >= plan.endAt ? 'done' : t >= plan.outAt ? 'out' : 'play' };
}

/**
 * The sounds of the beats the clock passed going from t0 to t1 (t0 exclusive): a tick a stat, the
 * complete chime an honour (the shell's UI sounds).
 * @param {ReturnType<typeof recapPlan>} plan @param {number} t0 @param {number} t1 @returns {string[]}
 */
export function recapSounds(plan, t0, t1) {
  const out = [];
  for (const b of plan.beats) if (b.at > t0 && b.at <= t1) out.push(b.kind === 'stat' ? 'tick' : 'complete');
  return out;
}
