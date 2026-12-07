// The Match report (CONTRACT 9.12, 2026-11-23; the owner: "show detailed analytics, but in a clean
// way"): the right side of the post-match screen (under the buttons on a narrow window), four tabs:
//   SUMMARY    your K / D / A big, then one quiet grid (score, accuracy, headshot %, longest streak;
//              damage dealt and taken, time alive; in Rise the times downed, finishes and rises), then
//              at most two honours;
//   MEDALS     the medal reel (streaks): every medal and streak step you earned, the commonest first and
//              the rarest last, each landing on its own beat with its sound (ResultRow.medals, PROTOCOL 19);
//   WEAPONS    one row per weapon you used: its render, kills, accuracy, headshot kills, damage;
//   SCOREBOARD the final table, with damage.
// Only what the server records in your result row (ResultRow, PROTOCOL 16). Pure: no DOM
// (tests/uishell-postmatch-report). Part of the report's own chunk: screenPostmatch import()s
// matchReport.js, which imports this, so none of it is in the first load.

import { WEAPONS } from '../../../../shared/weapons.js';
import { arsenalArt } from './arsenalModel.js';
import { formatClock, formatXp, matchHonours } from './model.js';
import { reelPlan } from '../../../../shared/medals.js';

/** The tabs, in order. SUMMARY opens. */
export const REPORT_TABS = Object.freeze([
  Object.freeze({ id: 'summary', label: 'Summary' }),
  Object.freeze({ id: 'medals', label: 'Medals' }),
  Object.freeze({ id: 'weapons', label: 'Weapons' }),
  Object.freeze({ id: 'board', label: 'Scoreboard' }),
]);

/**
 * The tab `dir` steps from `id` (Left / Right, a pad's bumpers), round the ends.
 * @param {string} id @param {number} dir -1 or 1 @returns {string}
 */
export function stepTab(id, dir) {
  const n = REPORT_TABS.length;
  const at = Math.max(0, REPORT_TABS.findIndex((t) => t.id === id));
  return REPORT_TABS[(((at + dir) % n) + n) % n].id;
}

/** The summary's entrance (ms from the moment the result is on the screen). */
export const REPORT_MOTION = Object.freeze({
  /** The K / D / A come in and count up from 0 over COUNT_MS. */
  FIRST_MS: 450,
  COUNT_MS: 1100,
  /** Then the grid, one cell after another, from half way through the count. */
  CELL_MS: 70,
  /** Then the honours, this far apart. */
  HONOUR_MS: 700,
  /** Inputs this soon after the screen shows do not skip it: a trigger finger from the match. */
  GUARD_MS: 600,
});

/** An honour asks for more than a token: never "Longest streak 1" or "Headshot ×1". */
const HONOUR_MIN = Object.freeze({ bestStreak: 3, headshots: 3, assists: 3 });

const whole = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** `part / of` in whole percent, or null with nothing to divide by. */
const percent = (part, of) => (whole(of) > 0 ? Math.round((Math.min(whole(part), whole(of)) / whole(of)) * 100) : null);
const pctText = (v) => (v === null ? '—' : `${v}%`);

/** @param {any} result @param {number} me */
function rowOf(result, me) {
  return result && Array.isArray(result.rows) ? result.rows.find((r) => r.id === me) || null : null;
}

/**
 * At most two honours, from the result alone: MVP; then the columns you led (model.js matchHonours,
 * ties to the higher-placed row): the match's longest streak, the most headshots, the most kills (when
 * not already the MVP), the most assists; each streak, headshot and assist honour at least 3.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {Array<{key: string, label: string}>}
 */
export function reportHonours(result, me) {
  if (!rowOf(result, me)) return [];
  const out = [];
  const mvp = !!me && result.mvpId === me;
  if (mvp) out.push({ key: 'mvp', label: 'MVP' });
  const led = new Map(matchHonours(result.rows).filter((x) => x.id === me).map((x) => [x.key, x.value]));
  const lead = (key) => (led.has(key) && led.get(key) >= (HONOUR_MIN[key] || 1) ? led.get(key) : 0);
  if (lead('bestStreak')) out.push({ key: 'bestStreak', label: `Longest streak ${lead('bestStreak')}` });
  if (lead('headshots')) out.push({ key: 'headshots', label: `Headshot ×${lead('headshots')}` });
  if (lead('kills') && !mvp) out.push({ key: 'kills', label: 'Most kills' });
  if (lead('assists')) out.push({ key: 'assists', label: 'Most assists' });
  return out.slice(0, 2);
}

/**
 * SUMMARY: the K / D / A (they count up), the grid in its rows (two; three in Rise), the honours.
 * A ratio with nothing to divide (no shots, no kills) reads "—", never a made-up 0%.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {{kda: Array<{key: string, label: string, value: number}>, grid: Array<Array<{key: string, label: string, text: string}>>, honours: Array<{key: string, label: string}>}|null}
 */
export function reportSummary(result, me) {
  const row = rowOf(result, me);
  if (!row) return null;
  const cell = (key, label, text) => ({ key, label, text: String(text) });
  const grid = [
    [
      cell('score', 'Score', formatXp(whole(row.score))),
      cell('accuracy', 'Accuracy', pctText(percent(row.hits, row.shots))),
      cell('headshots', 'Headshot %', pctText(percent(row.headshots, row.kills))),
      cell('bestStreak', 'Longest streak', whole(row.bestStreak)),
    ],
    [
      cell('damage', 'Damage dealt', formatXp(whole(row.damage))),
      cell('damageTaken', 'Damage taken', formatXp(whole(row.damageTaken))),
      cell('aliveMs', 'Time alive', formatClock(whole(row.aliveMs))),
    ],
  ];
  // Rise: what the knees did (the server's own words: downs are times you went down).
  if (result.mode === 'rise') grid.push([cell('downs', 'Times downed', whole(row.downs)), cell('finishes', 'Finishes', whole(row.finishes)), cell('rises', 'Rises', whole(row.rises))]);
  return {
    kda: [
      { key: 'kills', label: 'Kills', value: whole(row.kills) },
      { key: 'deaths', label: 'Deaths', value: whole(row.deaths) },
      { key: 'assists', label: 'Assists', value: whole(row.assists) },
    ],
    grid,
    honours: reportHonours(result, me),
  };
}

/** A weapon's name as the loadout says it; the knife and the frag by their gear names. */
function weaponName(id) {
  if (id === 'knife') return 'Knife';
  if (id === 'frag') return 'Frag';
  return WEAPONS[id]?.name || id;
}

/**
 * MEDALS: the reel of your row's medals and streak steps (shared/medals.js reelPlan: the commonest first,
 * the rarest last, every one landed within REEL_SPAN), with the count of each.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {{medals: Record<string, number>, plan: Array<{id: string, name: string, tier: string, count: number, at: number}>, total: number}}
 */
export function reportMedals(result, me) {
  const row = rowOf(result, me);
  const medals = (row && row.medals) || {};
  const plan = reelPlan(medals);
  return { medals, plan, total: plan.reduce((n, m) => n + m.count, 0) };
}

/**
 * WEAPONS: one row per weapon you used (the server sends only those), in its order (most kills, then
 * damage): the engine render, the name, kills, accuracy (hits / shots: "—" for the knife and the frag,
 * which fire no shots), headshot kills, damage.
 * @param {import('../../../../shared/types.js').MatchResult|null} result @param {number} me
 * @returns {Array<{id: string, name: string, art: string, kills: string, accuracy: string, headshots: string, damage: string}>}
 */
export function reportWeapons(result, me) {
  const row = rowOf(result, me);
  if (!row || !Array.isArray(row.weapons)) return [];
  const out = [];
  for (const w of row.weapons) {
    if (!w || typeof w.id !== 'string') continue;
    if (whole(w.kills) + whole(w.shots) + whole(w.hits) + whole(w.damage) === 0) continue;
    out.push({
      id: w.id,
      name: weaponName(w.id),
      art: arsenalArt(w.id),
      kills: String(whole(w.kills)),
      accuracy: pctText(percent(w.hits, w.shots)),
      headshots: String(whole(w.headshots)),
      damage: formatXp(whole(w.damage)),
    });
  }
  return out;
}

/**
 * SCOREBOARD's columns: [short, long, key]. Two tables side by side have room for K, D, A, damage and
 * score; one table (FFA, Gun Game) for headshots too.
 * @param {boolean} wide @returns {Array<[string, string, string]>}
 */
export function boardColumns(wide, mode) {
  const cols = [['K', 'Kills', 'kills'], ['D', 'Deaths', 'deaths'], ['A', 'Assists', 'assists']];
  if (wide) cols.push(['HS', 'Headshots', 'headshots']);
  // Kill Confirmed scores by confirms (the dog tags taken), not by kills: the team's number at the
  // head of the board is confirms, so the confirms get their own column and the head says so.
  if (mode === 'killconfirmed') cols.push(['C', 'Confirms', 'confirms']);
  cols.push(['DMG', 'Damage dealt', 'damage']);
  // The modes without sides that are played in rounds (6.8) score by rounds won, not by kill
  // points: the column says so. The team modes keep their points on the Pts column.
  cols.push(mode === 'laststanding' || mode === 'ffa' ? ['RND', 'Rounds won', 'score'] : ['Pts', 'Score', 'score']);
  return cols;
}

/**
 * When each beat of SUMMARY comes: the K / D / A row (beat 0, counting up), each grid cell, each honour.
 * @param {number} cells @param {number} honours
 */
export function summaryPlan(cells, honours) {
  /** @type {Array<{kind: 'kda'|'cell'|'honour', at: number}>} */
  const beats = [{ kind: 'kda', at: REPORT_MOTION.FIRST_MS }];
  let at = REPORT_MOTION.FIRST_MS + REPORT_MOTION.COUNT_MS / 2;
  for (let i = 0; i < cells; i++, at += REPORT_MOTION.CELL_MS) beats.push({ kind: 'cell', at });
  at = Math.max(at, REPORT_MOTION.FIRST_MS + REPORT_MOTION.COUNT_MS) + REPORT_MOTION.HONOUR_MS / 2;
  for (let i = 0; i < honours; i++, at += REPORT_MOTION.HONOUR_MS) beats.push({ kind: 'honour', at });
  const last = beats[beats.length - 1].at;
  return { beats, endAt: Math.max(last, REPORT_MOTION.FIRST_MS + REPORT_MOTION.COUNT_MS) + 320 };
}

const easeOutCubic = (x) => 1 - (1 - x) ** 3;

/**
 * Where SUMMARY's entrance is at t ms: how many beats are up, how far the K / D / A have counted (0..1),
 * and whether it is over (then everything simply stands, as under reduced motion).
 * @param {ReturnType<typeof summaryPlan>} plan @param {number} t
 */
export function summarySample(plan, t) {
  let shown = 0;
  while (shown < plan.beats.length && plan.beats[shown].at <= t) shown++;
  const p = Math.min(1, Math.max(0, (t - REPORT_MOTION.FIRST_MS) / REPORT_MOTION.COUNT_MS));
  return { shown, count: p >= 1 ? 1 : easeOutCubic(p), done: t >= plan.endAt };
}

/**
 * The sounds of the beats the clock passed from t0 to t1 (t0 exclusive): one tick for the K / D / A, one
 * for the grid as it starts (never one a cell: that would be a burst), the complete chime an honour.
 * @param {ReturnType<typeof summaryPlan>} plan @param {number} t0 @param {number} t1 @returns {string[]}
 */
export function summarySounds(plan, t0, t1) {
  const out = [];
  let firstCell = true;
  for (const b of plan.beats) {
    const passed = b.at > t0 && b.at <= t1;
    if (b.kind === 'cell') {
      if (passed && firstCell) out.push('tick');
      firstCell = false;
    } else if (passed) out.push(b.kind === 'kda' ? 'tick' : 'complete');
  }
  return out;
}
