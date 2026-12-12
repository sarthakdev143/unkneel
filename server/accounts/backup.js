// Backups of the accounts store. The live database runs in WAL mode, so its newest
// rows sit in the -wal file: copying breachline.db would lose them. VACUUM INTO reads
// the database through its WAL and writes one consistent, compact file; the copy is
// then opened and integrity-checked before old backups are rotated away. No account
// row is read, so nothing secret can be printed.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The names this module makes: anything else in the folder is not touched by the rotation. */
const NAME = /^breachline-\d{8}-\d{6}\.db$/;

/** UTC to the second: breachline-20261212-043000.db */
export function backupName(now) {
  const s = now.toISOString().replace(/[-:T]/g, '');
  return `breachline-${s.slice(0, 8)}-${s.slice(8, 14)}.db`;
}

/**
 * Write one verified snapshot and keep the newest `keep` of them.
 * @param {{source: string, out: string, keep?: number, now?: Date}} opts
 * @returns {{ok: true, file: string, size: number} | {ok: false, reason: string}}
 */
export function backupDatabase({ source, out, keep = 14, now = new Date() }) {
  if (!existsSync(source)) return { ok: false, reason: 'missing' };
  mkdirSync(out, { recursive: true });
  const file = join(out, backupName(now));
  const db = new DatabaseSync(source);
  try {
    // A live server may hold the write lock for a moment; wait rather than fail.
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`VACUUM INTO '${file.replaceAll('\\', '/').replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(file);
  let check = null;
  try {
    check = copy.prepare('PRAGMA integrity_check').get();
  } finally {
    copy.close();
  }
  if (!check || Object.values(check)[0] !== 'ok') {
    rmSync(file, { force: true });
    return { ok: false, reason: 'integrity' };
  }
  const all = readdirSync(out).filter((f) => NAME.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) rmSync(join(out, old), { force: true });
  return { ok: true, file, size: statSync(file).size };
}
