#!/usr/bin/env node
// The owner's view of the funnel counters (CONTRACT 6.7 "Funnel counters"): anonymous daily numbers
// from the accounts database, opened READ-ONLY (never migrated, never written; safe while the server
// runs). There is no route for them on purpose: only someone on this machine can read them.
//
//   node tools/stats.mjs [--days=14] [--data=<folder>] [--db=<file>] [--json]
//
// The database is <folder>/breachline.db: --data, else DATA_DIR (also from a .env in this folder),
// else the repo's data/ folder.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FUNNEL, FUNNEL_METRICS } from '../server/accounts/funnel.js';
import { utcDay } from '../server/accounts/rules.js';

const DAY_MS = 86400000;
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const COLUMNS = [
  [FUNNEL.FIRST_STARTED, 'first started'],
  [FUNNEL.FIRST_FINISHED, 'first finished'],
  [FUNNEL.SECOND_STARTED, 'second started'],
  [FUNNEL.RETURNED, 'returned'],
  [FUNNEL.MATCHES_FINISHED, 'matches finished'],
  [FUNNEL.PEAK_PLAYERS, 'peak players'],
];

const isoDay = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** node:sqlite without its one ExperimentalWarning line (as server/accounts/store.js does). */
async function sqlite() {
  const original = process.emitWarning;
  process.emitWarning = function filtered(warning, ...args) {
    const text = typeof warning === 'string' ? warning : warning && warning.message;
    if (/^SQLite\b/.test(String(text))) return undefined;
    return original.call(this, warning, ...args);
  };
  try {
    return await import('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}
const { DatabaseSync } = await sqlite();

/**
 * Every counter of the last `days` UTC days up to `toDay`, read-only.
 * @param {string} file @param {{days?: number, toDay?: number}} [opts]
 * @returns {{migrated: boolean, version: number, days: Array<Record<string, number>>}} one entry per day
 *   (`day` plus every metric, 0 when the day has no row), oldest first; migrated false = no table yet
 */
export function readFunnel(file, { days = 3650, toDay = utcDay(Date.now()) } = {}) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const version = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'migrations'").get()
      ? Number(db.prepare('SELECT MAX(version) AS v FROM migrations').get().v || 0)
      : 0;
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'daily_counts'").get();
    if (!table) return { migrated: false, version, days: [] };
    const from = toDay - days + 1;
    const byDay = new Map();
    for (const r of db.prepare('SELECT day, metric, value FROM daily_counts WHERE day BETWEEN ? AND ? ORDER BY day').all(from, toDay)) {
      if (!byDay.has(r.day)) byDay.set(r.day, Object.fromEntries([['day', r.day], ...FUNNEL_METRICS.map((m) => [m, 0])]));
      if (FUNNEL_METRICS.includes(r.metric)) byDay.get(r.day)[r.metric] = Number(r.value);
    }
    return { migrated: true, version, days: [...byDay.values()] };
  } finally {
    db.close();
  }
}

const pct = (a, b) => (b > 0 ? `${Math.round((100 * a) / b)}%` : '-');

/** The table the owner reads. */
export function formatFunnel(file, result) {
  const lines = [`UNKNEEL funnel: ${file} (UTC days; anonymous counts, nobody is listed)`];
  if (!result.migrated) {
    lines.push(`Not yet: this database is at migration ${result.version} and has no counters. The server adds them (migration 3) the next time it starts on a build that has them.`);
    return lines.join('\n');
  }
  if (result.days.length === 0) {
    lines.push('No counts in this period yet.');
    return lines.join('\n');
  }
  const widths = COLUMNS.map(([, title]) => Math.max(title.length, 6));
  lines.push(['day       ', ...COLUMNS.map(([, title], i) => title.padStart(widths[i]))].join('  '));
  const total = Object.fromEntries(FUNNEL_METRICS.map((m) => [m, 0]));
  for (const d of result.days) {
    lines.push([isoDay(d.day), ...COLUMNS.map(([m], i) => String(d[m]).padStart(widths[i]))].join('  '));
    for (const m of FUNNEL_METRICS) total[m] = m === FUNNEL.PEAK_PLAYERS ? Math.max(total[m], d[m]) : total[m] + d[m];
  }
  lines.push([`${result.days.length} day${result.days.length === 1 ? ' ' : 's'}    `.slice(0, 10), ...COLUMNS.map(([m], i) => String(total[m]).padStart(widths[i]))].join('  '));
  lines.push('');
  lines.push(`first match finished / started: ${pct(total[FUNNEL.FIRST_FINISHED], total[FUNNEL.FIRST_STARTED])}; second match started / first finished: ${pct(total[FUNNEL.SECOND_STARTED], total[FUNNEL.FIRST_FINISHED])}`);
  lines.push('Started counts are once per person per day (a server restart can count someone twice); "returned" = a profile seen on an earlier day came back; the last line\'s peak is the highest day.');
  return lines.join('\n');
}

function main() {
  const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }));
  if (!flags.data && !flags.db && !process.env.DATA_DIR && existsSync('.env')) {
    try {
      process.loadEnvFile('.env');
    } catch {
      // unreadable: the default folder
    }
  }
  const dir = typeof flags.data === 'string' ? flags.data : process.env.DATA_DIR || join(REPO_ROOT, 'data');
  const file = resolve(typeof flags.db === 'string' ? flags.db : join(dir, 'breachline.db'));
  if (!existsSync(file)) {
    console.error(`stats: no database at ${file} (--data=<folder> or --db=<file>)`);
    process.exit(1);
  }
  const days = Math.max(1, Math.min(3650, Number(flags.days) || 14));
  const result = readFunnel(file, { days });
  console.log(flags.json ? JSON.stringify(result, null, 2) : formatFunnel(file, result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
